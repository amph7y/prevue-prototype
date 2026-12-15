// Calls PreVue's own server functions with the user's sign-in token (guests send none).
import { auth } from '../config/firebase.js';
import { createServerPost } from '../utils/serverRequest.js';

export const postToServer = createServerPost({
    getToken: async (forceRefresh) => (auth?.currentUser ? auth.currentUser.getIdToken(forceRefresh) : null),
});
