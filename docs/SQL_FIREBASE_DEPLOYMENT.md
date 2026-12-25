# SQL and Firebase deployment notes

The current mainline uses Firebase Authentication for identity and PostgreSQL for tenant-isolated application state.

## Firebase

- The browser client configuration lives in `firebase-applet-config.json`. Firebase web configuration is public application metadata; it is not a server credential.
- Enable the required sign-in provider (currently Google) in Firebase Authentication and configure the production host under Authorized domains.
- The server verifies Firebase ID tokens through `firebase-admin`. In Google Cloud Run, grant the runtime service account the required Firebase Authentication permissions and use Application Default Credentials. Do not commit service-account JSON keys or private keys.
- The server maps verified Firebase UIDs to PostgreSQL users and tenant workspaces. Tenant IDs and roles are resolved server-side, never accepted from client request bodies.

## PostgreSQL / Cloud SQL

The runtime pool reads these environment variables:

- `SQL_HOST`, `SQL_PORT`
- `SQL_USER`, `SQL_PASSWORD`
- `SQL_DB_NAME`

`SQL_HOST` and `SQL_PORT` should point to the private TCP endpoint exposed by the Cloud SQL Auth Proxy or the approved Cloud SQL connector deployment. The application currently configures a plain PostgreSQL pool; do not expose the database publicly. Restrict network access to the application/proxy and use least-privilege database credentials.

Schema management may use the optional `SQL_ADMIN_USER` and `SQL_ADMIN_PASSWORD` values through Drizzle Kit. Use a separate schema-management identity rather than granting DDL privileges to the runtime user. Keep all credentials in the hosting platform's secret manager, never in the repository or browser environment.

## Verification before production

1. Generate reviewed migrations with `bun run db:generate`, then apply them with `bun run db:migrate`; do this in a controlled release step, not automatically on each web-server boot. Test against a disposable database first and review the generated SQL.
2. Confirm all required tables and indexes exist in the target SQL instance.
3. Run the database integration suite with an explicitly provisioned test database; the default CI workflow does not connect to a private Cloud SQL instance.
4. Verify Firebase Authorized domains, provider settings, server service-account permissions, and expired-token behavior.
5. Test tenant isolation, row-lock concurrency, audit records, backups, point-in-time recovery and restore drills.
6. Confirm runtime credentials cannot perform schema DDL and that client bundles contain no SQL credentials or server-side API keys.

A successful TypeScript/test/build workflow does not prove that the Firebase project or private PostgreSQL instance is configured or reachable.

## Weekly market-update emails

The app provides opt-in weekly market emails through Resend. The subscription is off by default, is scoped to the signed-in Firebase user, and can only be enabled for a Firebase-verified email address. Every message contains a one-click unsubscribe link and List-Unsubscribe headers. The PostgreSQL delivery ledger enforces one successful send per user per ISO week and records failed attempts for bounded retries.

### Required secrets

Configure these as server-side Cloud Run environment variables. Store credentials and signing keys in Secret Manager; `EMAIL_FROM` and `APP_URL` are non-secret configuration values. Never expose any of these through Vite-prefixed variables or commit real credentials:

- `RESEND_API_KEY`: Resend API key with permission to send from the verified domain.
- `EMAIL_FROM`: a sender identity on a domain verified in Resend, e.g. `Meridian Research <market-updates@your-domain.com>`.
- `EMAIL_UNSUBSCRIBE_SECRET`: independent random secret, at least 32 characters, used to sign unsubscribe links.
- `CRON_SECRET`: independent random secret, at least 32 characters, used to authenticate the scheduled job.
- `APP_URL`: public HTTPS base URL of this application.

The scheduled job sends to active users who explicitly opted in and have a verified Firebase email. It refreshes the available equity/index snapshot, then emails a source-labelled summary of the market regime, indices, sector rotation, research watchlist, upcoming catalysts and selected news. If the feed is simulated, stale or incomplete, the email says so; the report never silently labels reference data as live. Research scores are diagnostics, not trade instructions.

### Database migration

Apply `sql/migrations/0001_weekly_market_email.sql` with the SQL migration identity before enabling the email settings page or scheduler. For a Cloud SQL Auth Proxy tunnel, run:

```bash
PGPASSWORD="$SQL_ADMIN_PASSWORD" psql \\
  "host=$SQL_HOST port=$SQL_PORT dbname=$SQL_DB_NAME user=$SQL_ADMIN_USER" \\
  -v ON_ERROR_STOP=1 -f sql/migrations/0001_weekly_market_email.sql
```

This adds the verified-email flag, opt-in preferences and an idempotent delivery ledger. Existing users become verified only after their next successful Firebase sign-in refreshes the verified-email claim.

### Weekly schedule

A GitHub Actions workflow is included at `.github/workflows/weekly-market-email.yml`. It triggers every Sunday at 09:00 UTC (18:00 Asia/Tokyo) and also supports a manual `workflow_dispatch` run. Scheduled GitHub Actions workflows run only from the repository's default branch, so this schedule becomes active after the pull request is merged to `main`.

Add these two GitHub repository Actions secrets under **Settings → Secrets and variables → Actions**:

- `APP_URL`: public HTTPS base URL of the deployed application.
- `CRON_SECRET`: the same random secret configured on the Cloud Run service; at least 32 characters.

The workflow sends the secret in the `X-Cron-Secret` header. It does not print the secret in logs. Failed requests are retried, and the PostgreSQL user/week ledger prevents duplicate successful sends. You can test the workflow using **Actions → Weekly Market Email → Run workflow** after the application and secrets are configured.

Cloud Scheduler may be used instead of GitHub Actions if you prefer a Google Cloud-managed schedule. Do not create both recurring schedules unless you intentionally want redundant triggers; the delivery ledger still protects against duplicate sends.

### Operational checks

1. Verify the sender domain and send a test email using a controlled test account.
2. Apply the SQL migration and confirm the two email tables and `users.email_verified` column exist.
3. Sign in with a verified Firebase account, open **Email Updates**, and explicitly opt in.
4. Invoke the scheduler endpoint manually once with the secret header; inspect the response counts and `email_delivery_logs`.
5. Confirm unsubscribe works from both the link and the email client's one-click unsubscribe action.
6. Confirm Cloud Scheduler is enabled and its latest execution succeeded. CI passing alone does not send email or create a Cloud Scheduler job.

The default email schedule is a deployment setting, not an in-process timer: this avoids duplicate jobs when Cloud Run scales to multiple instances.


## Point-in-time quantitative research archive

After applying the weekly-email migration, apply `sql/migrations/0002_pit_research_archive.sql` using the same controlled SQL migration identity. This creates the historical universe, valuation, estimate-revision, guidance, catalyst and versioned research-price archives, and adds availability / ingestion / permanent-ID fields to point-in-time fundamentals.

Existing fundamental rows are assigned `LEGACY:<ticker>` identifiers during migration. These are compatibility placeholders, not verified permanent identifiers. Reconcile them with the licensed data vendor's security master before using them in historical ticker-change or delisted-security studies. New archive ingestion must populate vendor record IDs and publication, availability and ingestion timestamps; do not default those timestamps to the current time during a historical backfill.

The composite backtest API currently accepts a bounded caller-supplied archive payload. The SQL schema is ready for server-side ingestion and query integration, but this PR does not claim that vendor archives have been populated or that the API already loads a production historical universe from PostgreSQL.
