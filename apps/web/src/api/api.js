import { createClient } from './client.js';
import { queryKeys } from './queryKeys.js';
import { createQueryClient } from './queryClient.js';

export const queryClient = createQueryClient();

// A 401 after the user was signed in means the session ended (expired, or the user was removed):
// forget everything cached and go to sign-in with a message. Before sign-in, the app's own
// "who am I" check shows the sign-in page instead.
export const api = createClient({
  onUnauthenticated: () => {
    if (!queryClient.getQueryData(queryKeys.me())) return;
    queryClient.clear();
    window.location.assign('/login?expired=1');
  },
  // A 403 may mean the user's role changed: re-read it so the navigation matches (EC-USR-2).
  onForbidden: () => queryClient.invalidateQueries({ queryKey: queryKeys.me() }),
});
