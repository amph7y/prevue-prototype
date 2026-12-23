// The landing page's "Join the list" form. Saved on the server (works signed in or not).
import { postToServer } from './serverApi.js';

const BASE_URL = import.meta.env.VITE_ADMIN_FB_URL;

export const joinWaitlist = async (entry) => {
    const response = await postToServer(`${BASE_URL}/joinWaitlist`, entry);
    return response.json();
};

// A message to show the visitor: the server's own wording for limits and bad input
export const waitlistErrorMessage = (error) => {
    if (error?.userMessage) return error.userMessage;
    if (error?.status === 400 && error.message) return error.message;
    return 'Something went wrong. Please try again.';
};
