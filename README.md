# AJ Portal — GitHub + Vercel + Supabase

A white-and-blue Forex client and admin portal. There is no public marketing website. Users sign in and register with Supabase Auth, and all portal data is persisted in Supabase PostgreSQL. This replaces the previous local SQLite backend. No real trading or payments are connected.

## 1. Create your Supabase project

1. Sign in at https://supabase.com/dashboard and create a dedicated project for AJ Portal.
2. Open **SQL Editor → New query**.
3. Open the included file `supabase/migrations/0001_aj_portal.sql`. Copy its complete contents into the editor and click **Run** once.
4. In the project's **Connect** dialog or **Settings → API Keys**, copy the Project URL and **publishable** key (or the legacy anon key). Do not use secret or service_role keys. The app does not need elevated database credentials.
5. Under Authentication, enable email/password sign-ups and email confirmation. Supabase Auth creates each ordinary client profile automatically through the included database trigger.

The migration creates five namespaced tables (`aj_profiles`, `aj_accounts`, `aj_requests`, `aj_tickets`, and `aj_signals`), indexes, role checks, RLS policies, and a constrained RPC. It does not alter or delete unrelated data. The migration is intentionally one-time and transactional, so do not blindly rerun it on an already initialized project. The earlier SQLite demo dataset is not automatically migrated.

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
6. Sign out and sign back in. In the client dashboard you can open the Admin panel. The admin role is validated inside the database, not selected on a registration form.

## Local development

Install Node.js 24, extract the source, create `.env.local` from `.env.example`, then:

```bash
npm ci
npm run dev
```

Open http://localhost:3000. Use a development Supabase project to avoid accidentally modifying a production database. `npm test` executes the access-control SQL in an isolated PostgreSQL-compatible PGlite database with mocked Supabase identity functions; it does not connect to your project. `npm run build` builds the Next.js application without requiring real credentials. After building, `npm run test:route` exercises the Next.js HTTP routes and SDK cookie integration against a local mock Auth/Data API. To test the actual service, configure a Supabase development project and exercise registration, email confirmation, login, and admin permissions.

## Features / limits

- Registration, email confirmation, login, logout, client accounts, virtual USD balances, funding requests, support and profile editing.
- Supabase manages authentication, session rotation and password storage. Session cookies are HTTP-only. Verified server identity and RLS enforce per-user access; admin-only RPC operations check the acting user.
- Database permission tests cover anonymous denial, user isolation, admin escalation denial, demo balance integrity, funding requests, support, suspension, and email sync.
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
