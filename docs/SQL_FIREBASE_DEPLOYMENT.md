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

Apply the research migrations in order after the weekly-email migration:

1. `sql/migrations/0002_pit_research_archive.sql` — point-in-time fundamentals metadata, bitemporal universe membership, valuation / revision / guidance / catalyst archives and versioned research OHLCV bars.
2. `sql/migrations/0003_live_research_pipeline.sql` — idempotent adjusted-bar vintage key and durable live research signal snapshots.
3. `sql/migrations/0004_model_intelligence_feature_store.sql` — immutable versioned ML feature snapshots, separately matured outcome labels and tenant-scoped model-validation reports.

Existing fundamental rows are assigned `LEGACY:<ticker>` identifiers during migration. These are compatibility placeholders, not verified permanent identifiers. Reconcile them with a vendor's security master before historical ticker-change or delisted-security studies. New historical backfills must preserve the actual publication, availability and ingestion timestamps; do not replace them with today's date.

### Live research data pipeline

The Live Research page scans only current securities whose Yahoo Finance daily history refreshed successfully and aligns them to a live SPY benchmark. The server applies the provider adjusted-close factor, then stores versioned OHLCV bars and score snapshots in PostgreSQL. It exposes `GET /api/research/archive/:ticker` for bounded, as-of archive reads. The server creates an initial scan after boot. `.github/workflows/live-research-refresh.yml` then refreshes the universe every 15 minutes, while the page polls every five minutes and supports manual refresh. The workflow runs only after it is merged to the repository's default branch.

To enable SEC-filed fundamental context, set `SEC_EDGAR_USER_AGENT` to an application identifier plus a real, monitored contact address (for example, `MeridianTerminal/1.0 research@your-domain.com`). Do not leave the example address unchanged. With PostgreSQL configured, the server ingests complete 10-K / 10-Q XBRL fact groups from the public SEC CompanyFacts API after boot and daily thereafter. It skips incomplete groups, retains accession / filing / availability timestamps, and records later comparative revisions. No SEC ingestion occurs without the configured user-agent or a reachable database.

The dashboard may still operate as a live technical screen when PostgreSQL is unavailable, but then it cannot persist OHLCV / signal history or display SEC fundamentals. Yahoo public chart data is not a substitute for licensed point-in-time fundamentals, analyst revisions, historical guidance, catalyst archives or a survivorship-free security master. The composite backtest endpoint remains a bounded caller-supplied-data API; it does not yet load an institutionally complete historical universe from SQL.


### Tree-ensemble model archive

Migration 0004 is required for the model intelligence endpoints. The live research refresh appends one `live-tech-v2` model feature snapshot per completed session for CIK-reconciled securities. The shared feature builder is used for both archived training rows and current inference rows; the model contract excludes the scanner's own score, confidence and price-level metadata. A separate label-maturation query creates a versioned 20-session security-versus-SPY excess-return label only after all 20 subsequent sessions are present. Feature and label availability/ingestion timestamps are stored separately; do not manually fabricate historical timestamps or overwrite existing source records.

The model endpoints are authenticated under `/api/research`; expensive walk-forward execution is restricted to analyst and administrator roles:
- `POST /model-feature-archive/features` and `POST /model-feature-archive/labels` are restricted to admin roles for controlled archive ingestion.
- `POST /tree-ensembles/archive-walk-forward` loads one named feature-schema / target-definition pair, runs repeated purged walk-forward comparison and stores a tenant-scoped report.
- `GET /tree-ensembles/runs` and `GET /tree-ensembles/runs/:id` retrieve the authenticated tenant's run history.

The archive is forward-built, not historically backfilled. With a 20-session target, 120 usable training dates after purging, two 20-date OOS windows and the final 20-session label-maturation delay, allow roughly 200 completed sessions before expecting a meaningful first comparison. Actual readiness also depends on CIK-reconciled coverage, enough examples of both classes, and the configured Python runtime. Install the optional worker with `python3 -m pip install -r requirements-ml.txt`.

The authenticated live scanner now consumes the same archive for asynchronous Random Forest, XGBoost and CatBoost inference; model inference and automatic validation are restricted to analyst and administrator roles. It requires at least 500 labelled observations, 180 UTC dates and 40 examples of each class. Training loads the latest 180 UTC dates and deterministically caps the sample at 55 securities per date (up to 9,900 rows) to preserve date coverage within the worker limit. It automatically creates or refreshes a tenant-scoped repeated purged walk-forward validation report when none exists or the latest report is older than 14 days. Live probabilities are gated by that report's combined OOS discrimination, calibration, date-block uncertainty and fold-stability metrics; a single passing model is diagnostic only. Both walk-forward validation and live inference run in the background so the technical scanner remains responsive. The blended research rank uses 80% technical score and 20% validated model consensus only within the existing technical-priority bucket. The tenant-specific result is attached after cloning the shared technical scan, preventing cross-tenant leakage. The probability target is positive 20-session excess return versus SPY, not positive absolute return or profit.

The repeated walk-forward model report uses raw/calibrated metrics, fold stability, date-block confidence intervals and Holm-adjusted paired Brier-score comparisons. Neither synthetic CI results nor model integration are evidence of predictive efficacy until a sufficiently large real archive has accumulated and the results have been independently reviewed.


### Quantitative governance and scheduled monitoring migrations

Continue the SQL migration sequence after 0004:

5. `sql/migrations/0005_quantitative_platform_governance.sql` — tenant-scoped model registry and immutable OOS monitoring observations.
6. `sql/migrations/0006_quality_governance_and_audit.sql` — point-in-time quality audit history, independent governance reviews, drift-alert lifecycle and registry submitter provenance.
7. `sql/migrations/0007_model_monitoring_evaluations.sql` — immutable per-observation monitoring evaluation ledger with composite tenant-consistent foreign keys.

Apply 0001–0007 in numeric order using the dedicated SQL migration identity. CI applies the chain twice against a disposable PostgreSQL 16 database; this does not replace a backup, staging rehearsal, production schema comparison or restore drill.

The `.github/workflows/model-drift-monitor.yml` schedule evaluates all unprocessed monitoring observations every four hours. Model registrations must include explicit `monitoringThresholds` for metrics they intend to alert on. The scheduler evaluates recorded metrics only; the upstream producer must compute matured-label performance and feature-drift measurements. Configure the server-side `CRON_SECRET` and GitHub Actions `APP_URL` / `CRON_SECRET` secrets before activation. The endpoint is cron-credential-only and does not fall back to normal user authentication.
