import { useQuery } from '@tanstack/react-query';
import { api } from '../api/api.js';
import { queryKeys } from '../api/queryKeys.js';

export function useTemplates() {
  return useQuery({ queryKey: queryKeys.templates(), queryFn: () => api.get('/templates') });
}

/** A template with its latest definition: the queue's field filter lists its fields. */
export function useTemplate(id) {
  return useQuery({
    queryKey: queryKeys.template(id),
    queryFn: () => api.get(`/templates/${id}`),
    enabled: Boolean(id),
  });
}

/** One version's definition. A version never changes, so it is fetched once (EC-TPL-4). */
export function useTemplateVersion(id, version) {
  return useQuery({
    queryKey: queryKeys.templateVersion(id, version),
    queryFn: () => api.get(`/templates/${id}/versions/${version}`),
    staleTime: Infinity,
  });
}
