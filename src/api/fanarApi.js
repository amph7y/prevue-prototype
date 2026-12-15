import { postToServer } from './serverApi.js';

// Step 1 AI tasks: 'analyzeQuestion', 'conceptsFromAnswer' and 'generateKeywords'.
// The server writes the AI instructions and checks the AI's reply; the browser only sends data.
export async function runConceptTask(task, payload = {}) {
    const response = await postToServer(import.meta.env.VITE_FANAR_FB_URL, { ...payload, task });

    const result = await response.json().catch(() => null);
    if (!result || typeof result.data !== "object" || result.data === null) {
        throw new Error("The AI returned an unexpected response.");
    }
    return result.data;
}
