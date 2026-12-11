import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/api.js';
import { queryKeys } from '../api/queryKeys.js';

export function useReport(id) {
  return useQuery({ queryKey: queryKeys.report(id), queryFn: () => api.get(`/reports/${id}`) });
}

export function useReportHistory(id) {
  return useQuery({
    queryKey: queryKeys.reportHistory(id),
    queryFn: () => api.get(`/reports/${id}/history`),
  });
}

/** Pages of a cursor list; changing the filters changes the key, so paging starts over. */
export const cursorPages = {
  initialPageParam: undefined,
  getNextPageParam: (page) => page.nextCursor ?? undefined,
};

export function useMyReports(filters) {
  return useInfiniteQuery({
    queryKey: queryKeys.myReports(filters),
    queryFn: ({ pageParam }) => api.get('/reports/mine', { ...filters, cursor: pageParam }),
    ...cursorPages,
  });
}

export function useCreateReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (templateId) => api.post('/reports', { templateId }),
    onSuccess: (report) => {
      queryClient.setQueryData(queryKeys.report(report.id), report);
      queryClient.invalidateQueries({ queryKey: ['reports', 'mine'] });
    },
  });
}

/**
 * A change to one report. On success the report the server returned goes straight into the cache,
 * and the lists and history that show it are refetched. On a 409, the report is refetched so the
 * screen can show what changed.
 */
function useReportMutation(id, mutationFn) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (result) => {
      queryClient.setQueryData(queryKeys.report(id), result.report ?? result);
      queryClient.invalidateQueries({ queryKey: queryKeys.reportHistory(id) });
      queryClient.invalidateQueries({ queryKey: ['reports', 'mine'] });
      queryClient.invalidateQueries({ queryKey: ['reviewQueue'] });
    },
    onError: (error) => {
      if (error.status === 409) queryClient.invalidateQueries({ queryKey: queryKeys.report(id) });
    },
  });
}

export const useSaveAnswers = (id) =>
  useReportMutation(id, (body) => api.put(`/reports/${id}/answers`, body));

export const useSubmitReport = (id) =>
  useReportMutation(id, (version) => api.post(`/reports/${id}/submit`, { version }));

export const useAssign = (id) =>
  useReportMutation(id, (assigneeId) =>
    api.post(`/reports/${id}/assign`, assigneeId ? { assigneeId } : {}),
  );

export const useDecide = (id) =>
  useReportMutation(id, (body) => api.post(`/reports/${id}/decision`, body));

export const useSendBack = (id) =>
  useReportMutation(id, (reason) => api.post(`/reports/${id}/send-back`, reason ? { reason } : {}));
