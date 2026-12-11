# Frequency STEM Engine Setup

The STEM page uses the fal.ai Demucs four-stem model through a Supabase Edge Function. The fal API key must remain in Supabase secrets and must never be placed in browser JavaScript.

## One-time setup

### 1. Create a fal.ai API key

1. Sign in at https://fal.ai/dashboard/keys
2. Create an API key.
3. Keep the key private. Do not paste it into GitHub or any file in this repository.

### 2. Create the isolated temporary upload bucket

1. Open the Frequency Supabase project: https://supabase.com/dashboard/project/nmiodppvxqpzfrideduv
2. Open **SQL Editor → New query**.
3. Copy and run the complete SQL from `supabase/stem-temp.sql` in this repository.

This creates a private `stem-temp` bucket with per-user upload access, separate from the Library audio bucket.

### 3. Add the key to Supabase

1. Open the Frequency Supabase project: https://supabase.com/dashboard/project/nmiodppvxqpzfrideduv
2. Open **Edge Functions → Secrets**.
3. Add a secret named `FAL_KEY`.
4. Paste the fal.ai API key as its value and save.

Supabase automatically provides the function with the project's URL and server-side database key.

### 4. Deploy the Edge Function

1. In the Supabase project, open **Edge Functions**.
2. Choose **Deploy a new function → Via Editor**.
3. Name the function exactly `stem-separate`.
4. Open `supabase/functions/stem-separate/index.ts` in this repository and copy its complete contents into the Supabase editor.
5. Keep JWT verification enabled, then deploy the function.

The deployed endpoint should be:

`https://nmiodppvxqpzfrideduv.supabase.co/functions/v1/stem-separate`

The function checks the signed-in Frequency user, submits audio to fal.ai, checks queue progress, returns the four stem URLs, and deletes temporary local uploads from the separate private `stem-temp` bucket when processing completes, fails, or is cancelled.

## Privacy and Library separation

- A device upload is temporarily placed in the separate private `stem-temp` bucket under the signed-in user's folder.
- The upload is not placed in the Library `audio` bucket or inserted into the `tracks` table, so it never appears in the Frequency Library.
- The Edge Function deletes the temporary storage object after the job completes, fails, or is cancelled. Clearing the source or leaving the page also attempts cleanup.
- fal request/response payload history is disabled for the inference request.
- fal input/output file retention is requested for one hour. Download separated stems before the temporary result URLs expire.
- The fal API key is only read by the Edge Function and is never exposed to the browser.

## Run it

After the Edge Function is deployed and `FAL_KEY` is saved, sign in to Frequency, open STEM, select a Library track or upload a local audio file, then press **DECONSTRUCT AUDIO**.
