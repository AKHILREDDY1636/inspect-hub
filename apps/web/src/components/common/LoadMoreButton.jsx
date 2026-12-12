/** "Load more" for an infinite query: the next page by its cursor, while there is one. */
export function LoadMoreButton({ query }) {
  if (!query.hasNextPage) return null;
  return (
    <button
      type="button"
      onClick={() => query.fetchNextPage()}
      disabled={query.isFetchingNextPage}
    >
      {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
    </button>
  );
}
