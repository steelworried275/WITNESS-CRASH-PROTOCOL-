# Witness Backend & Alerts (Role 4)

Supabase backend for Witness: PostgreSQL schema, Row-Level Security (RLS), private TUS media storage, emergency SMS alerts, and the server-side countdown (Dead-Man's Switch).

The server can send SMS after a reported crash even if the phone loses its connection. Each dispatch reserves the incident temporarily and records only the recipients accepted by Twilio or confirmed as sent by the phone. The job retries temporary failures up to three attempts and skips recipients already confirmed. The mobile app also uses the SIM for SOS and for crash alerts without a confirmed submission. A confirmation means that Twilio or the mobile network has taken the message for sending. Recipients can still receive a duplicate if the two channels act during a network interruption before they can share a confirmation.

## Structure

```text
backend/
  README.md
  supabase/
    migrations/
      001_initial_schema.sql              # 9 tables, indexes, RLS, and incident-media bucket policies
      002_dashboard_permissions.sql       # Insurer access for the web dashboard
      003_incident_lifecycle.sql          # Countdown, report/cancel/escalate/claim functions, locked-down RLS
      004_schedule.sql                    # Runs dead-mans-switch every 5 seconds (pg_cron + pg_net + Vault)
      005_alert_dispatch.sql              # SMS reservation, retries and per-recipient confirmations
    functions/
      send-alert/index.ts                 # Reserves a due SMS dispatch and records confirmed submissions
      dead-mans-switch/index.ts           # Finds due incidents and calls send-alert
  tests/
    run.sh                                # Tests the lifecycle and SMS dispatch on a local PostgreSQL instance
```

## Setup

1. In the Supabase **SQL Editor**, run `001`, `002`, `003`, then `005` before deploying the updated Edge Functions. Configure `004` as described below if the scheduled job is not already installed.
2. **Authentication → Sign In / Providers**: enable **Anonymous sign-ins** (each phone gets its own driver account without a password).
3. Deploy both Edge Functions **with JWT verification turned off** (they check the caller themselves): `supabase functions deploy send-alert --no-verify-jwt` and `supabase functions deploy dead-mans-switch --no-verify-jwt`, or create them in the dashboard and turn off "Verify JWT" in each function's settings.
4. In **Edge Functions → Secrets**, set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_PHONE_NUMBER` for live server SMS. Without credentials, the server records a failed dispatch if the SIM has not confirmed any recipient.
5. Open `004_schedule.sql`, replace `<PROJECT_REF>` (not a secret), then run it. The database generates the job's secret code itself and keeps it in the Vault, so there is nothing to copy. Check **Integrations → Cron**: the job `witness-dead-mans-switch` runs every 5 seconds.
6. Give the app the project address and the public `anon` key: in `.env` for local builds, and as GitHub **Actions variables** `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` for the APK. Never put the `service_role` key in the app or the dashboard.

To check the SQL rules locally: `PGHOST=... PGUSER=... backend/tests/run.sh` (needs PostgreSQL 15+).

## Notes for Team Integration

- **TUS Storage Endpoint (Role 1)**: `https://<PROJECT_REF>.supabase.co/storage/v1/upload/resumable` (bucket: `incident-media`, object path: `<user_id>/<incident_id>/<camera>.mp4`).
- **Testing Rule (RG08)**: Never test with real emergency numbers; only use verified teammate phone numbers in Twilio.
