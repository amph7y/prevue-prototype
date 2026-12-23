// The signed-in user's plan and when premium ends, from the server.
// The server decides what each user may do; this is only for showing it.
import { postToServer } from './serverApi.js';

const BASE_URL = import.meta.env.VITE_ADMIN_FB_URL;

export const getMyPlan = async () => {
    const response = await postToServer(`${BASE_URL}/getMyPlan`, {});
    return response.json();
};
