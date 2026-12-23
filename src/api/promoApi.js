// Redeems a promo code for the signed-in user. The server checks the code and applies it.
import { postToServer } from './serverApi.js';

const BASE_URL = import.meta.env.VITE_ADMIN_FB_URL;

export const redeemPromoCode = async (code) => {
    const response = await postToServer(`${BASE_URL}/redeemPromoCode`, { code });
    return response.json();
};
