import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '../api/api.js';
import { cursorPages } from '../api/cursorPages.js';
import { queryKeys } from '../api/queryKeys.js';

/**
 * The review queue with its filters (docs/API.md §7), polled every 15 s and on focus, so a report
 * submitted in another window shows up. New filters change the key and start from page one.
 */
export function useReviewQueue(filters) {
  return useInfiniteQuery({
    queryKey: queryKeys.reviewQueue(filters),
    queryFn: ({ pageParam }) => api.get('/review-queue', { ...filters, cursor: pageParam }),
    refetchInterval: 15_000,
    ...cursorPages,
  });
}
