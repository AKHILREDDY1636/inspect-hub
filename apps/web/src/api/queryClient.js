import { QueryClient } from '@tanstack/react-query';

// Defaults for every query (docs/STRUCTURE.md §5.4): data counts as fresh for 10 s, everything
// refetches when the window regains focus, and a failed request is retried once, unless the server
// answered with a 4xx, which a retry wouldn't change. Mutations never retry.
export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        refetchOnWindowFocus: true,
        retry: (failures, error) => failures < 1 && !(error?.status >= 400 && error?.status < 500),
      },
      mutations: { retry: false },
    },
  });
}
