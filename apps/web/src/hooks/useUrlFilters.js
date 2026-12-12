import { useSearchParams } from 'react-router';

/**
 * A list's applied filters, kept in the address so Back and reload return to the same list.
 * @param empty every filter's name with '' as its value
 * @returns [filters (every name, '' when unset), the filters to send (unset ones left out), apply]
 */
export function useUrlFilters(empty) {
  const [params, setParams] = useSearchParams();
  const filters = Object.fromEntries(
    Object.keys(empty).map((name) => [name, params.get(name) ?? '']),
  );
  const applied = Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== ''));
  const apply = (next) =>
    setParams(Object.fromEntries(Object.entries(next).filter(([, value]) => value !== '')));
  return [filters, applied, apply];
}

/** A 422's problems by filter name, to show under each filter (EC-REV-10). */
export const filterErrors = (error) =>
  Object.fromEntries((error?.details?.fields ?? []).map((p) => [p.field, p.message]));
