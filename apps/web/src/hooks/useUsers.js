import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/api.js';
import { queryKeys } from '../api/queryKeys.js';

/** Every user's name and role, removed ones included, for filters and assignment. */
export function useDirectory() {
  return useQuery({
    queryKey: queryKeys.directory(),
    queryFn: () => api.get('/users/directory'),
  });
}

/** The tenant's users with their emails, for an admin. Not paged: at most about 1,000. */
export function useUsers() {
  return useQuery({ queryKey: queryKeys.users(), queryFn: () => api.get('/users') });
}

// A change to a user refetches the user list and the directory, which share the 'users' prefix.
function useUserMutation(mutationFn) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.users() }),
  });
}

export const useAddUser = () => useUserMutation((user) => api.post('/users', user));

export const useChangeRole = () =>
  useUserMutation(({ id, role }) => api.patch(`/users/${id}/role`, { role }));

export const useRemoveUser = () => useUserMutation((id) => api.delete(`/users/${id}`));
