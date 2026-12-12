import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/api.js';
import { cursorPages } from '../api/cursorPages.js';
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
 * and the lists and history that show it are refetched. On a 409, the report and the queue are
 * refetched so the screen shows what changed, such as someone else claiming it (EC-REV-1).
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
      if (error.status !== 409) return;
      queryClient.invalidateQueries({ queryKey: queryKeys.report(id) });
      queryClient.invalidateQueries({ queryKey: ['reviewQueue'] });
    },
  });
}

export const useSaveAnswers = (id) =>
  useReportMutation(id, (body) => api.put(`/reports/${id}/answers`, body));

export const useSubmitReport = (id) =>
  useReportMutation(id, (version) => api.post(`/reports/${id}/submit`, { version }));

/** A reviewer assigns themselves with no input; an admin sends { assigneeId, expectedAssigneeId }. */
export const useAssign = (id) =>
  useReportMutation(id, (input) => api.post(`/reports/${id}/assign`, input ?? {}));

export const useDecide = (id) =>
  useReportMutation(id, (body) => api.post(`/reports/${id}/decision`, body));

export const useSendBack = (id) =>
  useReportMutation(id, (reason) => api.post(`/reports/${id}/send-back`, reason ? { reason } : {}));
