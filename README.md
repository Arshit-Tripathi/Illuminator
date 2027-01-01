# Illuminator

Illuminator is a Chrome extension for viewing your Physics Wallah JEE test results with AI-assisted analysis.

It brings your Physics Wallah JEE test results into one place so you can see how you are doing over time and what to work on.

## Features

- **Dashboard:** graph your score, rank, percentile, correct, wrong, skipped or time taken, in total or for Physics, Chemistry or Maths
- **Test history:** every test you attempted, numbered in date order, with overall and subject-wise results
- **Filters:** JEE Mains, JEE Advanced or all tests
- **AI analysis and chat:** get an analysis of a test and ask follow-up questions

Built with React, TypeScript, Vite, Tailwind CSS and Supabase.

## How each person uses it

Enter your email and a password and press **Get started**; a new email creates an account. Log into Physics Wallah in Chrome, tick your batches in the **Batches** menu and press **Show selected**. Illuminator downloads the result and questions of every test you attempted in them; **Sync** refreshes the ticked batches. There are no batch or category IDs to type. PW session tokens are used only for sync requests and are not saved in the app database.

The first sync of a large account takes a few minutes; later syncs only download new attempts. AI analysis starts when you open a test or ask the AI about it.

## Shared AI service

The app calls the configured Supabase Edge Functions for AI analysis and chat. AI provider keys stay in the Supabase project’s server-side Edge Function secrets; do not put them in this repository or in the extension. If you host the backend, users of your configured deployment share your provider quota. Configure only provider keys you want the app to use (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`). Never commit service-role keys.

## Set up your own deployment

1. Copy `.env.example` to `.env.local` and enter your Supabase project URL and public anon key.
2. Create a Supabase project, apply all SQL migrations, and deploy the Edge Functions in `supabase/functions/`.
3. Set Edge Function secrets for `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and the AI provider keys you choose.
4. Confirm the user-isolation migration is applied before allowing multiple accounts.
5. Install Node.js and run:

```sh
npm ci
npm run build:extension
```

6. In Chrome, open `chrome://extensions`, enable Developer mode, click **Load unpacked**, and select the `extension` folder.

The published source has no compiled extension bundle or personal backend settings. `.env.local` and other local environment files are ignored by Git. The Supabase anon key is intended to be public client configuration; the service-role key and AI provider keys must remain server-side.
