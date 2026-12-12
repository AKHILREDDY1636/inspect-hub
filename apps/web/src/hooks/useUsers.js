import { useQuery } from '@tanstack/react-query';
import { api } from '../api/api.js';
import { queryKeys } from '../api/queryKeys.js';

/** Every user's name and role, removed ones included, for filters and assignment. */
export function useDirectory() {
  return useQuery({
    queryKey: queryKeys.directory(),
    queryFn: () => api.get('/users/directory'),
  });
}
