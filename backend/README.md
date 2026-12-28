# Witness Backend & Alerts (Role 4)

Supabase backend for Witness: PostgreSQL schema, Row-Level Security (RLS), private TUS media storage, emergency SMS alerts, and the server-side countdown (Dead-Man's Switch).

The server decides when an alert goes out (RG04/RG05). A severe incident gets a 30-second deadline when it is reported. If the driver does not press "Je vais bien" before the deadline, the scheduled job sends the SMS, even if the phone has been destroyed or lost its connection. The AI observation "occupant sans réaction" can only shorten the deadline to 10 seconds (RG01). Drivers cannot write incidents, alerts or claims directly: the app goes through the functions in `003_incident_lifecycle.sql`.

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
    functions/
      send-alert/index.ts                 # Sends Twilio SMS (or logs dry-run) and records alertes; server-only
      dead-mans-switch/index.ts           # Claims incidents whose deadline passed and calls send-alert
  tests/
    run.sh                                # 27 checks of the lifecycle and security rules on a local Postgres
```

## Setup

1. In the Supabase **SQL Editor**, run the migrations in order: `001`, `002`, `003`.
2. **Authentication → Sign In / Providers**: enable **Anonymous sign-ins** (each phone gets its own driver account without a password).
3. Deploy both Edge Functions **with JWT verification turned off** (they check the caller themselves): `supabase functions deploy send-alert --no-verify-jwt` and `supabase functions deploy dead-mans-switch --no-verify-jwt`, or create them in the dashboard and turn off "Verify JWT" in each function's settings.
4. *(Optional for live SMS)* **Edge Functions → Secrets**: add `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`. Without Twilio, `send-alert` runs in dry-run mode and still records rows in `alertes`.
5. Open `004_schedule.sql`, replace `<PROJECT_REF>` (not a secret), then run it. The database generates the job's secret code itself and keeps it in the Vault, so there is nothing to copy. Check **Integrations → Cron**: the job `witness-dead-mans-switch` runs every 5 seconds.
6. Give the app the project address and the public `anon` key: in `.env` for local builds, and as GitHub **Actions variables** `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` for the APK. Never put the `service_role` key in the app or the dashboard.

To check the SQL rules locally: `PGHOST=... PGUSER=... backend/tests/run.sh` (needs PostgreSQL 15+).

## Notes for Team Integration

- **TUS Storage Endpoint (Role 1)**: `https://<PROJECT_REF>.supabase.co/storage/v1/upload/resumable` (bucket: `incident-media`, object path: `<user_id>/<incident_id>/<camera>.mp4`).
- **Testing Rule (RG08)**: Never test with real emergency numbers; only use verified teammate phone numbers in Twilio.
