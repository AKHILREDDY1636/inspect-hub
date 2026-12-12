import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '../api/api.js';
import { cursorPages } from '../api/cursorPages.js';
import { queryKeys } from '../api/queryKeys.js';

/** The tenant's audit log, newest first, for an admin (FR-AUD-7). Refetched on focus. */
export function useAuditLog(filters) {
  return useInfiniteQuery({
    queryKey: queryKeys.auditLog(filters),
    queryFn: ({ pageParam }) => api.get('/audit', { ...filters, cursor: pageParam }),
    ...cursorPages,
  });
}
