// Lists with a cursor (docs/API.md §7) are infinite queries: each page's nextCursor fetches the
// next one, and changing the filters changes the query key, so paging starts over.
export const cursorPages = {
  initialPageParam: undefined,
  getNextPageParam: (page) => page.nextCursor ?? undefined,
};

/** Every item loaded so far, across the pages of an infinite query. */
export const allItems = (query) => query.data?.pages.flatMap((page) => page.items) ?? [];
