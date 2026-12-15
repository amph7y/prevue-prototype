import { postToServer } from './serverApi.js';

export async function callGeminiAPI(prompt) {
    const response = await postToServer(import.meta.env.VITE_GEMINI_FB_URL, { prompt });
    return await response.json();
}
