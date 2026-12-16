# Witness Backend & Alerts (Role 4)

Supabase backend for Witness: PostgreSQL schema, Row-Level Security (RLS), private TUS media storage, emergency SMS alerts, and the 2-minute Dead-Man's Switch.

## Structure

```text
backend/
  README.md
  supabase/
    migrations/
      001_initial_schema.sql              # 9 tables, indexes, RLS, and incident-media bucket policies
    functions/
      send-alert/index.ts                 # Sends Twilio SMS (or logs dry-run) and records alertes
      dead-mans-switch/index.ts           # Triggers send-alert if severe crash + 2 min without heartbeat
```

## Setup

1. Run `supabase/migrations/001_initial_schema.sql` in the Supabase **SQL Editor**.
2. Deploy both Edge Functions (`send-alert` and `dead-mans-switch`).
3. Schedule `dead-mans-switch` every minute using `pg_cron` + `pg_net` (with your project URL and `anon` key in the `Authorization` header).
4. *(Optional for live SMS)* Add `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_PHONE_NUMBER` in **Supabase Edge Functions → Secrets**. Without these secrets, `send-alert` runs in dry-run mode and still records rows in `alertes`.

## Notes for Team Integration

- **TUS Storage Endpoint (Role 1)**: `https://<PROJECT_REF>.supabase.co/storage/v1/upload/resumable` (bucket: `incident-media`, object path: `<user_id>/<incident_id>/<camera>.mp4`).
- **Testing Rule (RG08)**: Never test with real emergency numbers; only use verified teammate phone numbers in Twilio.
