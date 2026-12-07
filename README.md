# VoiceDesk AI

VoiceDesk uses Next.js and Supabase for authentication, CRM records and reporting. One main admin manages sub-accounts, each with its own login and one voice agent. OmniDimension call ingestion is read only.

## Setup

1. Install dependencies with `npm ci`.
2. Apply the SQL files under `supabase/migrations` in filename order. With a linked CLI project, inspect `supabase db push --dry-run` before `supabase db push`.
3. In `.env`, set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SERVICE_ROLE_KEY` (server only). Run `npm run setup:local` to create the encryption key, or provide a stable 32-byte hex `VOICEDESK_ENCRYPTION_KEY` from your secret manager. Back it up, because it encrypts the provider key.
4. Create the single admin with `npm run create:admin -- you@example.com`. For an account that does not exist yet, also set `ADMIN_PASSWORD` in the environment for that one command.
5. In the Supabase dashboard, turn off public sign-ups under Authentication.
6. Run `npm run dev` (or `npm run build && npm start`) and sign in as the admin.

## Using it

- **Settings (admin):** connect OmniDimension once. Leave the key blank to use the server's `OMNI_API_KEY`.
- **Control center:** create a sub-account with a business name, login and voice agent. An agent can belong to one sub-account at a time.
- **Sync:** pulls up to ten pages of call history for a sub-account. For automatic updates, see the webhook below.
- **Manage:** reassign the agent, reset passwords, add logins, or suspend the sub-account. Calls from a previously assigned agent stay in that sub-account's history.
- **Sub-account users** see only their own analytics, calls, leads, appointments and tasks.

## Validation and limits

`npm run build` checks the application build and types. The database excludes overlapping confirmed appointments on the same resource and scopes records by workspace and membership. It links provider calls to leads only for unambiguous phone matches. The legacy public provider route has been removed.

After building, run `npm run check:omnidim` to check the existing API key, agent filter, encrypted connection setup, and live call details against the provider. The check uses a temporary app and simulated Supabase session and leaves hosted Supabase unchanged.

To enable post-call ingestion, set the legacy Supabase `SUPABASE_SERVICE_ROLE_KEY` and an independent random `VOICEDESK_WORKER_KEY` server-side. Add the webhook URL shown in Settings to enabled OmniDimension agents. Schedule an authenticated `POST /api/jobs/process` every minute with `Authorization: Bearer <worker key>`. Only deploy over HTTPS. Store the worker key in the scheduler's secrets and redact webhook URLs from request logs. The worker imports data verified through the provider API and can fall back to the manual sync flow if the provider detail cannot prove the mapped agent identity.

The database regression script at `supabase/tests/tenant_isolation.sql` rolls back its fixture data. Run it against a development database after applying the migrations.

The admin and sub-account users can load live call details for calls they are allowed to see. Provider prompts, internal URLs, and raw tool inputs and outputs are excluded. No recordings are copied or made playable. Outbound dispatch, campaigns, calendar integrations, self-service password recovery, retention automation and billing are not built.

The scripts in `supabase/tests` roll back their fixture data. Run them against a development database after applying the migrations.

Provider contracts and database policy references are available in the [OmniDimension call-log API](https://docs.omnidim.io/docs/api-reference/calls/listCallLogs) and [Supabase RLS documentation](https://supabase.com/docs/guides/database/postgres/row-level-security).
