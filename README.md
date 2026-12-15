# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Babel](https://babeljs.io/) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.


# PreVue Prototype

This is a React-based application for streamlining the systematic review and literature search process, powered by the Google Gemini API.

## Setup

1.  Ensure you have Node.js installed.
2.  Add your API keys and Firebase configuration to the `.env` file.

## Running the Application

1.  Install dependencies:
    ```bash
    npm install
    ```

2.  Run the development server:
    ```bash
d    ```

## Secrets
To update firebase secrets, cd to functions/ folder and use the following commands (firebase CLI needs to be installed):

1. firebase login

2. firebase functions:secrets:set GEMINI_API_KEY

3. firebase deploy --only functions

## Access and usage limits
`functions/functions/access.js` decides who may call the AI and search functions, and how many times a day and a minute. A request is refused if these checks can't be completed.

- **Plans and limits:** edit `SERVICES`, `LIMITS` and `SHARED_LIMITS`, then deploy the functions.
- **Off switch (no deploy needed):** in Firestore, create the document `server_settings/access` and set `aiEnabled` or `searchEnabled` to `false`.
- **Allowed websites:** the list is `DEFAULT_ORIGINS`. To replace it, set `ALLOWED_ORIGINS` (comma-separated) in `functions/functions/.env`.
- **Clean-up:** in Firestore, add a time-to-live policy on the field `expireAt` of the collection `usage_counters`. Without it, old counters are never deleted.

Deploy the website before the functions. The older website sends no sign-in token, so the new functions refuse it for everything except guest features.
