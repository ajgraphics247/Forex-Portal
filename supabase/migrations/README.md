# AJ Portal — GitHub + Vercel + Supabase

A white-and-blue Forex portal with independent Client, Back Office, and Admin workspaces. There is no public marketing website. Users sign in and register with Supabase Auth, and all portal data is persisted in Supabase PostgreSQL. This replaces the previous local SQLite backend. No real trading or payments are connected.

## Upgrade an existing AJ Portal installation to v4

1. Back up your AJ Portal database before upgrading.
2. In the existing Supabase project, open SQL Editor. If you are already on v3, run only the new `supabase/migrations/0003_live_accounts.sql`. If you are on v2, run migration 0002 first and then 0003. Do not rerun earlier migrations or the admin setup script if already applied.
3. Update the existing GitHub repository with this version’s source files, retaining your existing Vercel environment variables, and redeploy.
4. Existing clients continue signing in at the root URL. The existing administrator now signs in at `/admin`. Existing accounts and records are preserved and classified as Demo.

### Three workspaces

| URL | Role | Controls |
| --- | --- | --- |
| `/` | Client | Live account applications, demo accounts, separate funding and support records, signals and profile |
| `/back-office` | Back Office | Client records, live application review, funding request/inquiry review, support replies, demo signals |
| `/admin` | Administrator | Client/staff account status, Back Office role assignments and audit log |

There is no Admin button or staff workspace selector on the Client dashboard. Each workspace independently verifies the authenticated user's role; database policies enforce the same separation. Admins cannot operate client funding or support, and Back Office staff cannot grant roles or manage account status. The audit log records staff/admin operations from migration 0002 onward, including live application reviews after 0003.

## 1. Create your Supabase project (new installation)

1. Sign in at https://supabase.com/dashboard and create a dedicated project for AJ Portal.
2. Open **SQL Editor → New query**.
3. Open the included file `supabase/migrations/0001_aj_portal.sql`. Copy its complete contents into the editor and click **Run** once. Next run `supabase/migrations/0002_separate_workspaces.sql`, then `supabase/migrations/0003_live_accounts.sql`, each once in a new SQL query.
4. In the project's **Connect** dialog or **Settings → API Keys**, copy the Project URL and **publishable** key (or the legacy anon key). Do not use secret or service_role keys. The app does not need elevated database credentials.
5. Under Authentication, enable email/password sign-ups and email confirmation. Supabase Auth creates each ordinary client profile automatically through the included database trigger.

The first migration creates five namespaced tables (`aj_profiles`, `aj_accounts`, `aj_requests`, `aj_tickets`, and `aj_signals`), indexes, role checks, RLS policies, and a constrained RPC. It does not alter or delete unrelated data. The second migration adds Back Office roles, role-specific access policies and the audit log. The third migration adds separate Live and Demo account types and preserves existing Demo records. All migrations are transactional and intended to be run once; do not rerun previously applied migrations. The earlier SQLite demo dataset is not automatically migrated.

## 2. Upload the source to GitHub

1. Extract the ZIP. Open the inner **AJ-Portal** folder (the folder containing package.json).
2. Create an empty **private** repository named e.g. aj-portal at https://github.com/new.
3. In the extracted folder open a terminal and run:

```bash
git init
git add .
git commit -m "Initial AJ Portal"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/aj-portal.git
git push -u origin main
```

Replace the example remote with your actual GitHub repository URL. Do not upload .env.local, node_modules, .next, database files, or credentials. The existing .gitignore already excludes these.

## 3. Deploy on Vercel

1. Go to https://vercel.com/new; connect your GitHub account and import aj-portal.
2. Select the **Next.js** framework preset. Root directory should be the folder containing package.json (usually the repository root).
3. Add environment variables before deployment:

| Name | Value |
| --- | --- |
| NEXT_PUBLIC_SUPABASE_URL | Your exact Supabase project URL, e.g. https://your-project.supabase.co |
| NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY | Your project's Supabase publishable key |
| Optional: AJ_PORTAL_ORIGIN | Exact final portal origin, e.g. https://aj-portal.vercel.app (only for matching environment) |

For a legacy Supabase project, supply `NEXT_PUBLIC_SUPABASE_ANON_KEY` instead of the publishable key. Do not supply both unless they refer to the same project. Never put a service role key or database password in a NEXT_PUBLIC variable. Use the same project for URL and key. Leave install/build commands at defaults (npm ci or npm install, then npm run build). Redeploy after changing variables. Use Node.js 24.x or another supported version satisfying package.json.

## 4. Configure authentication URLs and emails

After Vercel gives you a deployment URL, open the Supabase project's Authentication → URL Configuration.

- Site URL: your real production Vercel URL, e.g. https://aj-portal.vercel.app
- Redirect URLs: add exactly https://YOUR-DEPLOYMENT/auth/callback
- For local testing add http://localhost:3000/auth/callback and use http://localhost:3000 as needed. Do not allow arbitrary third-party redirect URLs.
- The app includes a PKCE callback and email-token confirmation handler.
- Recommended: In Authentication → Email templates → Confirm signup, use a confirmation link like:

```html
<a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email">
  Confirm your AJ Portal account
</a>
```

- For real customers, configure a custom SMTP email provider under Authentication before opening registration. Supabase's default SMTP service is restricted to authorized test addresses and has tight rate limits.
- Keep email confirmation enabled for any internet-facing portal. Do not disable authentication protection to work around email deliverability.

## 5. Create your administrator

1. Open the deployed AJ Portal and create your own client account through its registration screen.
2. Verify your email. New registrations are always clients; no one becomes an administrator automatically.
3. Open Supabase's SQL Editor, then open the included `supabase/admin-setup.sql`.
4. Run the first SELECT statement, identify your exact confirmed email and copy its UUID.
5. Replace the all-zero UUID inside the UPDATE statement with your verified user's UUID, then run only that UPDATE statement. It will return your role if successful. The migration currently allows one administrator.
6. Sign out and open `https://YOUR-DEPLOYMENT/admin` to sign in as administrator. The role is validated inside the database, not selected on a registration form.

## 6. Provision Back Office staff

1. Register a dedicated staff email via the normal Client registration screen; confirm its email. Do not create trading accounts, funding requests or support tickets under that identity.
2. Sign in at `/admin` as the administrator.
3. Open **Back Office access**, find the verified staff account, click **Grant Back Office access** and confirm.
4. The staff member signs in at `/back-office` with their own credentials. They no longer have Client access. Admin may remove staff access or suspend/reactivate accounts. Use dedicated staff identities; do not reuse a customer's account.

## 7. Live Account workflow

- Clients use the **Live Account / Demo mode** selector in the top bar. A single sign-in can access both account types; their accounts, funding records, and support tickets are separated by type.
- In Demo mode, clients still create $10,000 virtual accounts and submit simulated funding requests.
- In Live Account mode, an email-confirmed client may submit a named live account application. It starts Pending with a zero balance. Back Office → All accounts can filter Live accounts and mark the application Reviewed or Rejected. Reviewed is an administrative review status, **not** an activated brokerage account.
- After review, the client can submit deposit/withdrawal inquiries with an amount. Back Office can mark them Reviewed or Rejected, never Approved or paid. The database prevents any nonzero live balances or completed live payment states.
- All market prices and signals are sample content. Identity verification, affiliate commissions, real funding, trade execution and live pricing remain disconnected. Do not collect financial details or identity documents before approved integrations are in place.
- The administrator retains access control and the audit log, but not live account/funding operations.

## Local development

Install Node.js 24, extract the source, create `.env.local` from `.env.example`, then:

```bash
npm ci
npm run dev
```

Open http://localhost:3000. Use a development Supabase project to avoid accidentally modifying a production database. `npm test` executes the access-control SQL in an isolated PostgreSQL-compatible PGlite database with mocked Supabase identity functions; it does not connect to your project. `npm run build` builds the Next.js application without requiring real credentials. After building, `npm run test:route` exercises the Next.js HTTP routes and SDK cookie integration against a local mock Auth/Data API. To test the actual service, configure a Supabase development project and exercise registration, email confirmation, and sign-in and permissions for all three roles.

## Features / limits

- Registration, email confirmation, login, logout, client accounts, virtual USD balances, funding requests, support and profile editing.
- Supabase manages authentication, session rotation and password storage. Session cookies are HTTP-only. Verified server identity and RLS enforce per-user access; role-restricted RPC operations check the acting user.
- Database permission tests cover migration preservation, anonymous denial, user isolation, role escalation denial, role assignment/revocation, demo funding approvals, live application review, live inquiry status and balance restrictions, support, audit access and suspension.
- Signals, prices and charts are demonstration examples. There are no real money transfers, actual trading, MT4/MT5 connection, commissions, live KYC or real financial advice.
- Password-reset email UI and live trading/payments remain future work. For production, complete email delivery, abuse protection, monitoring, security review, backups, and applicable financial regulatory obligations.
- The current dashboard loads up to 5,000 rows per record list (and 100 recent signals); add server-side pagination before a larger production rollout.
- User records from the earlier local SQLite demonstration are not transferred. Add a separate migration only if you have real existing records to move.
- This package is ready to import and configure. It has not been deployed to your Vercel account or tested against your live Supabase project, because no project or account access has been supplied.

Official documentation:
- https://supabase.com/docs/guides/getting-started/tutorials/with-nextjs
- https://supabase.com/docs/guides/auth/auth-smtp
- https://vercel.com/docs/git
- https://vercel.com/docs/environment-variables/managing-environment-variables
