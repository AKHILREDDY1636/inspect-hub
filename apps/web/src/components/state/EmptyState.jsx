/** What an empty list says, instead of an empty table (EC-REV-11). */
export function EmptyState({ children = 'Nothing to show.' }) {
  return <p className="empty">{children}</p>;
}
