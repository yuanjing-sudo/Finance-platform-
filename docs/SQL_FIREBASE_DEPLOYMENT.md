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
