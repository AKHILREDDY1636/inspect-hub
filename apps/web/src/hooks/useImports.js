import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/api.js';
import { cursorPages } from '../api/cursorPages.js';
import { queryKeys } from '../api/queryKeys.js';

export const importFinished = (status) => status === 'completed' || status === 'failed';

/** The user's imports (an admin's: every import in the tenant), newest first. */
export function useImports() {
  return useInfiniteQuery({
    queryKey: queryKeys.imports(),
    queryFn: ({ pageParam }) => api.get('/imports', { cursor: pageParam }),
    ...cursorPages,
  });
}

/**
 * One import, polled every 1.5 s until it finishes. The progress is read from the server, so a
 * reload or coming back later carries on where it is (EC-BLK-16, EC-UI-6).
 */
export function useImport(id) {
  return useQuery({
    queryKey: queryKeys.import(id),
    queryFn: () => api.get(`/imports/${id}`),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status && !importFinished(status) ? 1500 : false;
    },
  });
}

/** An import's rows with one outcome; the page asks only once the import has finished. */
export function useImportRows(id, outcome) {
  return useInfiniteQuery({
    queryKey: queryKeys.importRows(id, outcome),
    queryFn: ({ pageParam }) => api.get(`/imports/${id}/rows`, { outcome, cursor: pageParam }),
    ...cursorPages,
  });
}

export function useUpload() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ templateId, file }) => {
      const form = new FormData();
      form.append('templateId', templateId);
      form.append('file', file);
      return api.upload('/imports', form);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.imports() }),
  });
}
