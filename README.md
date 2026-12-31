# AJ Portal — GitHub + Vercel + Supabase

Apply supabase/migrations/0038_portal_branding.sql after 0037 and deploy this release. Full administrators can then open Admin → Portal settings → Company branding.

See OPERATIONS.md for migration 0037, new editing permissions and the staff guide.

A customizable Forex portal with independent Client, Back Office, and Admin workspaces. There is no public marketing website. Users sign in and register with Supabase Auth, and all portal data is persisted in Supabase PostgreSQL. This replaces the previous local SQLite backend. No real trading or payments are connected. Platform, payment and analytics integrations are saved configuration only. V9 sends transactional emails over SMTP once configured and explicitly enabled.

## Version 10.20 — Referral program and configurable commissions

Apply `supabase/migrations/0027_referral_program.sql` after 0026, followed by `0028_introducing_brokers.sql`, then deploy. Clients must first apply via Introducing Broker and receive Back Office approval. Only approved, active, registration-verified IB clients can copy their personal registration link and share it. Opening the link opens the signup form with the referral code filled in; the server validates the code and creates a permanent one-level referral relation. Existing referral relationships are preserved, but old unapproved client codes are disabled; new codes are issued only after IB approval. The Introducing Broker page shows direct referred clients (first name and reference only, no contact details), registration/KYC/live-account progress, commission status and amounts. Referral earnings are separate from trading and wallet funds.

In **Admin → Referral commissions**, enable rewards, choose a fixed USD amount and one of three qualification milestones: approved registration; registration and KYC approval; or KYC and first approved Live Account. The program starts paused with no monetary reward configured. Sharing still works while paused. Qualifying events automatically create one Pending commission per referred client, recording the applicable amount and milestone. Admin can explicitly generate eligible rewards for earlier attributed clients, review pending commissions, approve or reject with a reason. Each decision creates private in-app notifications and is audited. Repeated triggers and stale decisions cannot credit twice; prior amounts are not changed by later settings. Only approved, active IB clients with verified registration may refer users. Staff need the separate Admin Referral commissions permission. No payout, affiliate trading-volume integration or real money transfer is connected; Approved is a ledger decision, not paid cash. The dashboard shows the latest 5,000 records; totals include all records.

Back Office → **Introducing Broker**: review pending applications, approve to issue a unique new code and link, or reject with a required reason. Clients receive in-app decision notifications and can reapply after rejection; an approved or pending request cannot be duplicated. New applications require email and registration verification (KYC approval is not required for applying). Grant the dedicated **Introducing Broker review** permission to staff as needed. Ordinary clients have no referral code or referral dashboard in their profile. Only the optional signup field accepts an approved IB's code. Existing limited staff and admins do not automatically receive new permissions. Full Admin can switch to Back Office to process IB applications.

## Version 10.19 — Workspace request fix and detailed client profile

Apply `supabase/migrations/0026_client_profile_details.sql` after 0025, then deploy. Authenticated requests now explicitly identify their currently displayed workspace, including the Client Portal opened by Admin or Back Office users. This prevents a role change or ambiguous automatic workspace selection from sending trading-account applications and other client actions to the staff API. Unauthorized operations remain denied; the rejected request is not automatically retried. Navigation clears unrelated old error banners.

The Profile page now has editable name, country, phone, city, state/province, ZIP/postal code and street address, and shows the verified email, client ID, registration source/date, account status, registration verification, KYC status, trading-account approval status, and demo/live account counts. These verification and trading facts are read-only and computed from the actual records, independently of the chosen Demo or Live mode. Live trading is still not connected. A unique referral code is generated for each portal account. Clients can record a valid code from another active portal account once; this is only referral attribution, not a commission or affiliate payment system. All existing users receive a profile details row with blank optional fields. Sensitive contact details are kept in a separate RLS-protected table, readable by the account owner and staff assigned the Client directory & preview permission. Authorized client previews show the profile read-only. No roles or verification statuses can be edited by a profile save.

## Version 10.18 — Registration decisions with rejection reasons

Apply `supabase/migrations/0025_registration_decisions.sql` after 0024, then deploy. All invited and self-registered clients appear together in one Back Office **New Registration** list, with Invited or Self tags and source filters. The old Client by Invited menu is removed, and Create new client now appears in New Registration. Self-registrations have Approve and Reject buttons, with Pending, Approved and Rejected status filters. Approval requires confirmed email. Rejection requires a nonblank reason (up to 500 characters), stores the reason in the client's account, and sends a persisted in-portal notification. Rejected users can sign in, read the notice and contact support; KYC upload stays locked. A reviewer can reconsider a rejected registration and explicitly approve it once eligibility is restored. Approval and rejection are restricted to the Registration verification permission; previous approvals and invited auto-verification are preserved. Concurrent decisions from a stale screen are rejected, and actions are audited. Notification content is shown only to the affected client and contains no reviewer identity.

### Optional: create 50 test registrations

Do not seed a production or live-money environment. In a dedicated development/staging Supabase project, apply all outstanding migrations through 0025 and disable SMTP delivery. After extracting the ZIP, run `npm install` (or `npm ci`). Preview the fifty fictional names and reserved `.invalid` emails with `npm run seed:registrations -- --dry-run`.

Set the following values **locally only** (do not commit them or put them in client-side/Vercel public variables):

```dotenv
AJ_SEED_SUPABASE_URL=https://YOUR_TEST_PROJECT.supabase.co
AJ_SEED_SUPABASE_SECRET_KEY=YOUR_TEST_PROJECT_SERVER_SECRET_KEY
```

With these environment variables set, run `npm run seed:registrations -- --confirm-test-project`. If you saved the values to a local ignored `.env.local` file, run `node --env-file=.env.local scripts/seed-registrations.mjs --confirm-test-project` instead. The script uses the Auth Admin API rather than inserting into Supabase Auth tables. It creates fifty self-registered, email-confirmed Pending clients named TEST Client 001–050, ready for approval/rejection. No real identities or real email addresses are used, and random passwords are never printed. The portal may queue welcome messages for the invalid test addresses; keep SMTP disabled in the test project. Running again skips existing fixture users and does not reset their review decisions. The script does not create KYC documents, trading accounts or funding records.

## Version 10.17 — Registration verification, invited clients and trading accounts

Apply both outstanding migrations in numerical order: `0023_account_funding.sql`, then `0024_registration_verification.sql` (skip 0023 if previously applied), then deploy this version. Back Office now has **Client by Invited**, **New Registration**, and **Trading Account**. The invited list is populated using Supabase Auth's trusted invitation metadata; self-registrations appear in New Registration with separate email and account verification status. Invited clients become automatically verified when they confirm the invitation and set a password. Self-registrations require confirmed email and an explicit Verify account decision by a full admin or staff assigned the new Registration verification permission. Assign this permission in Admin → Back Office access; existing limited roles are not granted it automatically. The decision is audited and creates a client notification. Until verified, self-registered clients cannot submit KYC files (enforced by the database and API). KYC identity review and live trading-account approval remain separate decisions. Existing confirmed clients who previously submitted KYC retain upload access; other self-registrations await review. Existing staff can continue to use their own client portal.

## Version 10.16 — Account-linked deposits and withdrawals

Run `supabase/migrations/0023_account_funding.sql` after 0022, then deploy. Select a trading account when submitting a deposit or withdrawal; the selector lists eligible accounts and their virtual balances. Both the client's history and approval queue identify the selected account. Upon approval, the selected demo account's balance updates transactionally, as does the overall wallet; rejected and pending requests do not change it. A withdrawal cannot exceed the selected account balance or total available virtual wallet funds. The server validates the owner, type, status and amount, including when approving. Existing notifications identify the account for new demo funding decisions. Real/live funding remains an inquiry only and live balances remain zero.

Historical requests submitted before account selection remain unassigned. Their approved net amount stays included in the wallet, but is not arbitrarily transferred into any individual trading account. Existing pending legacy requests remain unassigned on review. The wallet shows any nonzero net legacy adjustment separately for reconciliation. No existing records are deleted or re-posted.

## Version 10.15 — Client notifications and demo funding

Apply `supabase/migrations/0022_client_notifications_and_demo_wallet.sql` after 0021, then deploy. A client-only Notifications page and unread bell display KYC document approval/rejection (including completed KYC), Live Account approval/rejection, and demo funding decisions. Notices are private, persisted with the review transaction, and can be marked individually or all at once. The latest 100 notices are shown; notices begin with decisions made after installation. The active client portal checks for updates every 15 seconds and when it regains focus.

Demo Account Balance is the sum of all virtual demo account starting balances plus all approved demo deposits minus approved demo withdrawals. Existing approved requests are included automatically, including records from previous releases; the same record cannot credit twice. New withdrawal approvals cannot exceed the available virtual balance. Individual practice account balances and live balances remain unchanged; funding adjusts the virtual wallet, not an external trading account. No real money or payments are enabled.

## Version 10.14 — Neutral client verification messages

The client KYC status now reads “Verification pending”. KYC instructions, consent and live account application messages use neutral language without naming internal teams or reviewers. No new database migration is required.

## Version 10.13 — Independent permission selection

The Staff access editor shows matching Admin and Back Office permission groups, each with its own Select all checkbox, selection count, and permission cards. Full Admin access is granted only when every permission in both groups is selected. Limited admins can grant Back Office permissions only; the server and database continue to enforce the existing access rules. Existing assignments are preserved when editing, and the staff table shows both selected Admin and Back Office controls.

Apply `supabase/migrations/0021_multiple_admins.sql` once after 0020. It removes the original single-admin index so further Admin assignments can succeed. If upgrading from an older version, apply missing migrations in numeric order through 0021 before deploying.

## Version 10.12 — Selectable Admin access

Run `supabase/migrations/0020_admin_sections.sql` once after 0019, then deploy. Staff access now lists Admin controls and Back Office controls separately, each with Select all. Existing admins keep full access. Only a full admin can give, edit or remove Admin access.

## Version 10.11 — Add payment methods

Run `supabase/migrations/0019_add_payment_method.sql` once after 0018, then deploy. Admin → Payment integration has a New Payment button. New methods appear in the client Wallet when enabled. The page now adapts to phone screens.

## Version 10.10 — Admin access from the portal

Run `supabase/migrations/0018_admin_access.sql` once after 0017, then deploy. Admin → Back Office access can now grant or remove Admin access, select all Back Office permissions, and assign staff access to accounts that already have client activity. Admins cannot change their own access.

## Version 10.9 — Client Portal for staff

Run `supabase/migrations/0017_staff_client_portal.sql` once after 0016, then deploy. Back Office and Admin users get a Client Portal button that opens their own client area under the same login. Nobody can review their own submissions, so a second staff member is needed. Client notification emails are not sent for staff accounts. Client preview is no longer listed in the sidebar.

## Version 10.8 — Rejection comments

Run `supabase/migrations/0016_rejection_reasons.sql` once in the Supabase SQL Editor after 0015, then deploy. Rejecting a live application or funding request now requires a comment, which the client sees under the Rejected status.

## Version 10.7 — Funding methods and page restore

If migrations through 0014 are installed, run only `supabase/migrations/0015_payment_methods.sql` once in the Supabase SQL Editor, then deploy this release. For earlier versions, install missing migrations in numeric order first. Reload any open portal tabs. Old requests retain their original data with a blank method.

- Admin → Payment integration lets you enable deposits and withdrawals independently for bank transfer, Visa / Mastercard, Skrill, Neteller and USDT (TRC20). Save methods separately from provider settings. The Wallet offers enabled choices only. Demo requests are simulated. Live inquiries still require an approved account and KYC. No gateway, card data collection or funds transfer is enabled.
- Refresh restores the authorized workspace, navigation page and client mode in the same browser tab. Signing out clears that selection. Form drafts, dialogs and unsaved settings are discarded on refresh.

## Version 10.6 — Email template categories

On V10.5 or V10.5.2 with 0013 installed, back up the database and run only `supabase/migrations/0014_template_categories.sql` once in Supabase SQL Editor. Then deploy the updated project. Earlier databases require the missing numbered migrations in order.

In V10.6.2, open Admin → Email templates to search or expand a category in the compact sidebar. Add category creates an empty category. Use Manage email categories to rename a category or move its templates before removing it. Existing names and assignments are preserved. No additional SQL is needed after 0014.

Select any template and use Move template to change its category immediately. This leaves the subject, design, status, event and unsaved message edits alone. New templates have a Category selector separate from Send when. Categories organize the list only. They never change delivery or trigger mail. Changes are restricted to active admins and logged.

## Version 10.5 — Blue and white email designs

1. Back up the database. On V10.4 with 0012 installed, deploy the new project first so queued messages can resolve the portal address. Keep existing SMTP settings. Use AJ_PORTAL_ORIGIN for your own HTTPS domain, or the existing Vercel production origin. Older versions need any missing numbered migrations in order.
2. Run only `supabase/migrations/0013_branded_emails.sql` once in Supabase SQL Editor after 0012. The result lists updated factory codes. No mail is sent by this migration. On a fresh V10.4 template set, 35 rows update. Any changed subject or body preserves the entire existing pair. Enabled flags, custom templates and outbox snapshots are untouched.
3. For a preserved entry, open Admin → Email templates, select the message and click **Load AJ Portal design**. Review or edit its subject and message, use **Send Test Email**, then save. Reset changes restores the saved version before you commit. You can also start a custom template from the design matching its event.
4. Before enabling automatic delivery, check an actual test inbox. The four investor and trading password drafts remain test only. Existing opt-in and delivery rules are unchanged.

The logo reproduces the portal's AJ monogram and wordmark as styled text. The chart motif uses HTML cells, so no external images, web fonts or remote stylesheets are necessary. Each body is an editable fragment with table layout, inline CSS, and a plain-text delivery alternative. Buttons for verification, recovery and invitations use the matching one-time link. Other buttons use `{{portal_link}}`, resolved to the portal home at send time. Sign in and follow the instructions for the relevant section. Generated links in draft tests are inactive.

## Version 10.4 — Draft email testing and notification library

If migration 0011 is installed, back up your database and run only `supabase/migrations/0012_template_library.sql` once in Supabase SQL Editor. Earlier versions require the missing migrations in numeric order. Deploy the full source and lockfile. No SMTP changes are needed. The migration preserves prior templates and settings. It adds 20 disabled templates for a total of 35 built-ins. It sends no historical email.

### Send a test before saving

Open Admin → Email templates. Select a template or create a draft and choose its event. Enter a subject and message in Visual or Code. Select **Send Test Email**, enter one recipient address, and click **Send test**. The suggested address is your administrator email. Close the dialog to continue editing. Save only when satisfied.

The configured Admin SMTP connection sends the current draft directly with a [TEST] subject prefix. Placeholder values are illustrative. System-generated links use example.invalid. Links you write yourself and hosted images remain in the message. The test works with disabled templates or paused automatic delivery. It neither saves nor enables the template, creates a client, issues a token, nor writes the message to the client outbox. Verified admins may request up to 30 tests per ten minutes. The audit log records a test request without the recipient or draft. Provider acceptance does not confirm inbox placement.

### Event behavior

- KYC Document Submitted and KYC Document Approved apply per document. Existing KYC Verified covers full verification. Live Account Ready for Review applies when verification completes with a pending live application.
- Portal Password Set applies when an invited client finishes setup. Password Reset and Password Changed remain the portal recovery emails. Investor and trading password request and change messages are editable, test-only drafts until an external trading platform provides these events. No passwords or access tokens are sent in tests.
- Ticket Resolved takes priority over Support Reply on the first resolution. Later replies use Support Reply.
- Deposit and withdrawal received messages apply to both live and demo requests. Approved is demo only, reviewed is live only, and rejected covers both. These emails report request states only. No money moves.
- Specific enabled deposit or withdrawal templates take priority over Demo Funding Update and then the general funding templates. The first event with enabled templates wins. Each enabled template for that winning event sends one email.
- Profile Updated covers name or country changes. Account Reactivated applies to restored client access. Demo Funding Update complements the existing demo account creation message.
- All new automatic notifications are opt-in. Enable individual messages after review. Existing account access mail settings are unchanged.

## Version 10.3 — Editable account, support and funding emails

Back up the database. If you have V10.2 or V10.2.1 with 0010 installed, run only `supabase/migrations/0011_message_templates.sql` once in the Supabase SQL Editor. For older databases run missing numbered migrations in order. Deploy the updated code and lockfile. Existing SMTP settings and templates are preserved. The migration sends no mail for past activity.

In Admin → Email templates, choose the message and edit the subject and HTML. Select text in Visual and click Insert variable to turn it into a link, or place the cursor to insert a new link. In Code use the variable as the full href, for example `<a href="{{password_reset_link}}">Choose a new password</a>`. A variable on its own in the body also becomes clickable. Save and test with a dedicated test account. Previews use sample addresses.

| Template | Variables specific to the message | Delivery |
| --- | --- | --- |
| Email Verification | `{{verification_link}}` | Registration |
| Password Reset | `{{password_reset_link}}` | Forgot password |
| Client Invitation | `{{invitation_link}}` | New or resent Back Office invitation |
| Password Changed | `{{portal_link}}` | After a successful portal password reset |
| Support Ticket Received and Support Reply | `{{ticket_subject}}`, `{{ticket_id}}`, `{{account_type}}` | Ticket creation or a changed reply |
| Funding Request Received and Funding Status Update | `{{request_type}}`, `{{request_amount}}`, `{{request_status}}`, `{{account_type}}` | Request creation or a changed status |

The first three messages require their own single-use link. All four account messages also support the public portal link. Their enabled state is locked to prevent accidental lockouts and duplicate sends. Keep automatic delivery enabled in Mail server. The application uses its built-in fallback if account templates cannot be loaded. It sends actual links directly, outside the shared outbox. Password Changed is a best-effort notification and cannot undo a successful reset. Access templates only apply to flows initiated through this portal.

The four new support and funding templates start disabled. Enable each after reviewing it. The defaults keep support replies inside the portal and distinguish funding requests from real transfers. These messages use the existing queue and verified-recipient rules.

## Version 10.2.0 — Shared SMTP for account emails

### Existing V10.1 installation

1. Back up your database. If migration 0009 is already installed, run only `supabase/migrations/0010_auth_mail.sql` once in Supabase SQL Editor. For earlier versions, run the missing numbered migrations in order. The new table contains rate limits only.
2. Deploy the complete source and lockfile, retaining the existing server-only Supabase secret and any SMTP_SETTINGS_KEY. Keep Supabase email login and email confirmation enabled.
3. The portal builds links from AJ_PORTAL_ORIGIN or Vercel's production domain, falling back to VERCEL_URL. For a custom domain, set AJ_PORTAL_ORIGIN to your exact HTTPS portal origin. Set a separate trusted origin for any preview using a separate database. For local development use http://localhost:3000.
4. In Admin → Mail server, test your existing connection and enable automatic delivery. Pausing delivery also pauses new access emails. No separate Supabase SMTP credentials or Auth email hook are needed for these portal flows. Never remove credentials used by other apps.
5. Verify with a new test registration, Forgot password? on an existing verified account, and a Back Office invitation. Check the domain on each email and ensure click tracking preserves the full link, including its fragment. Disable provider link rewriting if it breaks links.

### How it works

Supabase Auth generates and validates one-time links. AJ Portal sends them directly using the Admin connection. Real access links stay out of the shared outbox and previews. Existing welcome, account and KYC emails still use the queue. Messages initiated outside this application, such as direct Supabase Dashboard invitations, use that system's own configuration.

Opening an email link displays a confirmation or password form. Submit the form to consume the link. For expired verification links, repeat registration with the same details. For expired invitations, staff can submit the same pending address again without duplicating trading accounts. For a reset, request another email. The password reset form uses an isolated session and returns to sign-in.

Requests are limited per address and flow to once per minute, six total per address per hour, and 30 per Vercel client IP per ten minutes. When trusted IP information is unavailable the network limit is shared. For public deployments configure abuse protection for the registration and reset endpoints. This portal uses privileged link generation after its own registration checks. Restrict the registration route separately if you intend to close registration.

On a brand-new installation without an administrator, create a confirmed account for yourself through the Supabase dashboard and follow section 5 starting at step 3. Alternatively configure the environment fallback for the first registration. Existing administrators do not need this step.

## Version 10.1.0 — Admin mail server

Back up the database. On V10 with migration 0008 applied, run only `supabase/migrations/0009_admin_smtp.sql` once in Supabase SQL Editor. Earlier versions need the missing numbered migrations in order. Deploy the updated source and lockfile with the existing server-only SUPABASE_SECRET_KEY (or legacy SUPABASE_SERVICE_ROLE_KEY). Keep CRON_SECRET for scheduled retries.

In Admin → Mail server, set the provider hostname, TLS port, sender and credentials. Save with automatic delivery paused, send a test to your verified admin address, then enable automatic delivery and save. Queued messages become eligible for the next worker run. Back Office accounts cannot edit or retrieve this connection.

Existing SMTP environment settings are the fallback until the first panel save. After that, change delivery settings in the panel. Leave both login fields blank to retain credentials on the same host and port. Saved credentials are encrypted on the server. An optional dedicated random SMTP_SETTINGS_KEY can be set before first save. Without it, the server derives a key from the existing service secret. Rotating the selected key or changing project URL requires re-entering SMTP details. The worker pauses if it cannot decrypt the settings.

## Version 10.0.0 — Email templates

For V9 databases with migration 0007 installed, back up the database and run only `supabase/migrations/0008_email_editor.sql` once in Supabase SQL Editor. Deploy this project with its updated package-lock.json. Keep existing Supabase and SMTP settings. Older databases require the missing numbered migrations in order.

In Admin → Email templates, choose an existing template or Add new template. Choose the event and enter a unique name for a custom template. New templates start disabled. Each enabled template sends its own message for that event. Disable the original if the new message replaces it. Disabling a template also prevents pending messages for that template from sending. Changing its event only affects future queue entries.

Visual supports formatting, colors, lists, alignment and links on selected text. Code accepts HTML fragments with inline CSS up to 60,000 characters. Use absolute HTTPS image URLs. Scripts, unsupported markup and unsafe styles are filtered. Remote images are blocked in the editor and preview. SMTP sends HTML plus a text alternative. Existing plain-text templates remain plain text until edited and saved. Existing queued bodies retain their original format.

In V10.2.1, place the cursor in the subject, Visual editor or Code editor. Click Insert variable and choose from the popup. Press Escape or use the close button to cancel. This interface update requires no additional SQL after V10.2. The sample preview uses illustrative data. Dates and times use UTC at queue creation. Account name and type apply only to account events. First name uses the first word and last name uses the remaining words. Verify a test client's message in Email outbox before enabling additional templates for production.

## V9 — automatic SMTP delivery (upgrade from V8/V7)

1. Back up the existing database. In Supabase SQL Editor run only `supabase/migrations/0007_smtp_delivery.sql` if migration 0006 is already installed. Otherwise run the missing migrations in numeric order. This is an incremental migration; existing clients/accounts/settings remain.
2. Upload this complete source to the existing GitHub repository and redeploy on Vercel. Keep existing Supabase environment variables.
3. Configure the mail variables in the next section. Send a test from Admin → Mail server before enabling delivery.
4. Historical unsent notifications from V7/V8 are marked **Held**. Review and individually release them from Admin → Email outbox if appropriate; no surprise bulk sends to old recipients.

### Legacy SMTP environment fallback before the first panel save

Use a transactional SMTP provider that permits your use case, with a verified sending address/domain. In Vercel → Project → Settings → Environment Variables add the following to **Production** (use separate test credentials and a separate database in Preview):

| Variable | Value |
| --- | --- |
| SMTP_HOST | Your provider's SMTP hostname, without a URL scheme |
| SMTP_PORT | 587 (required STARTTLS) or 465 (implicit TLS) |
| SMTP_USER | Provider SMTP username |
| SMTP_PASSWORD | Provider SMTP or application password; use a sensitive/secret variable |
| SMTP_FROM_EMAIL | Verified sender email, e.g. notifications@yourdomain.com |
| SMTP_FROM_NAME | AJ Portal |
| SUPABASE_SECRET_KEY | Existing server-only Supabase secret key (legacy SUPABASE_SERVICE_ROLE_KEY also supported) |
| CRON_SECRET | Generate a strong random secret of at least 32 characters; keep private |
| SMTP_ENABLED | false until the test succeeds, then change to true |

Never use NEXT_PUBLIC_ for these credentials, commit secrets to GitHub, or share them in chat. Redeploy after changing variables. SMTP connections use TLS with certificate verification and authenticated Nodemailer, only ports 465/587, not port 25. Set your provider's domain verification/DNS records (SPF, DKIM and DMARC policy as appropriate).

Sign in as Admin, open **Mail server**, verify the displayed nonsecret settings and click **Send test to my email**. The test is sent only to the administrator's own verified email, even while automatic delivery is paused. Check your inbox/spam. Enable automatic delivery in the panel and save.

New client welcome messages wait until email verification and invitation password setup (if applicable) are complete. Live/Demo creation, Live approval/rejection and KYC decision events use the existing editable templates. The database atomically claims messages, prevents concurrent double claims, and stores Sent (SMTP acceptance, not guaranteed inbox delivery), Failed, Queued, Held, Skipped, or Needs review. Known temporary failures retry with backoff up to five attempts; expired or ambiguous SMTP outcomes require manual review to avoid duplicate delivery. A disabled template or changed/ineligible recipient will not be sent.

Event handlers trigger prompt background processing after the API response; the included protected Vercel cron runs daily at 03:00 UTC (Hobby-compatible). It processes due messages in bounded batches, including messages missed by event processing. For quicker automatic recovery on a plan with frequent cron support, change the expression in `vercel.json` to `*/5 * * * *`, redeploy and verify cron is enabled. Admin → Email outbox → Process queue also processes due messages immediately. A high-volume brokerage needs a dedicated durable worker/scheduler with appropriate sending limits; SMTP acceptance cannot guarantee delivery, and SMTP cannot guarantee exactly-once sends.

### Previous settings layout fix (V8)

The V8 update fixed the styling of Email Templates, the integration pages, Back Office permission controls, and the client workspace. V8 had no new database changes; V9 requires the new 0007 migration. Commit the complete extracted source to your existing repository, including the new `app/components/admin-settings.css` file, the updated `app/components/AdminSettings.tsx`, `app/components/PortalWorkspace.tsx`, and `app/globals.css` (the settings styles moved out of globals.css). Allow Vercel to finish the new production deployment, then reload the portal. Provider connections other than configured SMTP remain inactive.

## Upgrade an installation older than V7

1. Back up your AJ Portal database before upgrading.
2. In the existing Supabase project, open SQL Editor. If you already applied migration 0005 for v6, run migrations 0006 and 0007 in order. If on an older version, apply only missing migrations in numeric order, ending with 0007. Do not rerun earlier migrations or the admin setup script if already applied.
3. Update the existing GitHub repository with this version’s source files, retaining your existing Vercel environment variables, and redeploy.
4. All users, including existing clients, staff, and the administrator, sign in at the same root URL. The portal automatically selects the correct workspace using the verified database role. Previous /admin and /back-office bookmarks redirect to the root. Existing accounts and records are preserved; Live records remain Live. Previously Reviewed live applications must be KYC-verified and explicitly Approved before new funding inquiries. Existing staff receive their previous review permissions; Admin may assign the new client/account creation controls.

### Three workspaces

| URL | Role | Controls |
| --- | --- | --- |
| `/` | Client | KYC document submissions, Live applications, demo accounts, funding and support, signals and profile |
| `/` | Back Office | Selected permissions: editable client records, client invitations, linked accounts, KYC and operational reviews |
| `/` | Administrator | Granular staff access, client/staff status, email templates/outbox, integration settings and audit log |

There is one sign-in page and one portal URL for all roles. There is no Admin button or staff workspace selector on the Client dashboard. The administrator can use **Switch to Back Office** and **Switch to Admin** in the sidebar without signing out or changing the URL. The administrator retains their identity, with separate operational and administrative API controls. Regular Back Office staff cannot enter Admin or grant roles/manage account access. Clients see only their own workspace and records. The audit log records staff/admin operations and KYC decisions from the corresponding migrations onward, including live application reviews after 0003. Migration 0004 records both the actual actor role and the operational workspace in the audit log, including Admin-performed Back Office actions.

## 1. Create your Supabase project (new installation)

1. Sign in at https://supabase.com/dashboard and create a dedicated project for AJ Portal.
2. Open **SQL Editor → New query**.
3. Open the included file `supabase/migrations/0001_aj_portal.sql`. Copy its complete contents into the editor and click **Run** once. Next run `supabase/migrations/0002_separate_workspaces.sql`, then `supabase/migrations/0003_live_accounts.sql`, then `supabase/migrations/0004_admin_workspace_switch.sql`, then `supabase/migrations/0005_kyc_verification.sql`, then `supabase/migrations/0006_staff_permissions_and_settings.sql`, then `supabase/migrations/0007_smtp_delivery.sql`, then `supabase/migrations/0008_email_editor.sql`, then `supabase/migrations/0009_admin_smtp.sql`, then `supabase/migrations/0010_auth_mail.sql`, then `supabase/migrations/0011_message_templates.sql`, then `supabase/migrations/0012_template_library.sql`, then `supabase/migrations/0013_branded_emails.sql`, then `supabase/migrations/0014_template_categories.sql`, then `supabase/migrations/0015_payment_methods.sql`, and all remaining numbered migrations through `0028_introducing_brokers.sql`, each once in a new SQL query.
4. In the project's **Connect** dialog or **Settings → API Keys**, copy the Project URL and **publishable** key (or the legacy anon key). Do not use secret or service_role keys. Ordinary sign-in and portal operations use the publishable key; only the optional staff client invitation endpoint requires a separate server-only secret key (see section 9).
5. Under Authentication, enable email/password sign-ups and email confirmation. Supabase Auth creates each ordinary client profile automatically through the included database trigger.

The first migration creates five namespaced tables (`aj_profiles`, `aj_accounts`, `aj_requests`, `aj_tickets`, and `aj_signals`), indexes, role checks, RLS policies, and a constrained RPC. It does not alter or delete unrelated data. The second migration adds Back Office roles, role-specific access policies and the audit log. The third migration adds separate Live and Demo account types and preserves existing Demo records. The fourth adds Admin-only workspace switching and audit workspace tracking. The fifth creates the KYC tables, private Storage bucket, access policies, and account approval gate. The sixth adds granular staff grants, invitation setup, read-only previews, email templates/outbox and nonsecret integration configuration, preserving previous records. The seventh adds the secure SMTP claim, retry and test functions and delivery state. All migrations are transactional and intended to be run once; do not rerun previously applied migrations. The earlier SQLite demo dataset is not automatically migrated.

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

For a legacy Supabase project, supply `NEXT_PUBLIC_SUPABASE_ANON_KEY` instead of the publishable key. Do not supply both unless they refer to the same project. Never put a service role key, secret key or database password in a NEXT_PUBLIC variable. Use the same project for URL and key. Leave install/build commands at defaults (npm ci or npm install, then npm run build). Redeploy after changing variables. Use Node.js 24.x or another supported version satisfying package.json.

## 4. Configure authentication URLs and emails

After Vercel gives you a deployment URL, open the Supabase project's Authentication → URL Configuration.

- Site URL: your real production Vercel URL, e.g. https://aj-portal.vercel.app
- Redirect URLs: add exactly https://YOUR-DEPLOYMENT/auth/callback
- For local testing add http://localhost:3000/auth/callback and use http://localhost:3000 as needed. Do not allow arbitrary third-party redirect URLs.
- The app includes a PKCE callback and email-token confirmation handler.
- Account emails use the Admin SMTP connection and the /auth/access page.
- Keep email confirmation enabled for any internet-facing portal. Do not disable authentication protection to work around email deliverability.

## 5. Create your administrator

1. Open the deployed AJ Portal and create your own client account through its registration screen.
2. Verify your email. New registrations are always clients; no one becomes an administrator automatically.
3. Open Supabase's SQL Editor, then open the included `supabase/admin-setup.sql`.
4. Run the first SELECT statement, identify your exact confirmed email and copy its UUID.
5. Replace the all-zero UUID inside the UPDATE statement with your verified user's UUID, then run only that UPDATE statement. It will return your role if successful. The original migration allows one administrator until 0021 is applied; additional admins can then be assigned through the portal.
6. Sign out and sign in again at your existing portal URL. The Admin workspace opens automatically. The role is validated inside the database, not selected on a registration form.

## 6. Provision Back Office staff

1. Register a dedicated staff email via the normal Client registration screen; confirm its email. Do not create trading accounts, funding requests or support tickets under that identity.
2. Sign in at the shared portal URL as the administrator.
3. Open **Back Office access**, find the verified staff account, click **Assign permissions**, select the required controls, and save.
4. The staff member signs in at the exact same portal URL with their own credentials; the Back Office workspace opens automatically. They no longer have Client access. Admin may remove staff access or suspend/reactivate accounts. Use dedicated staff identities; do not reuse a customer's account.

## 7. Live Account workflow

- Clients use the **Live Account / Demo mode** selector in the top bar. A single sign-in can access both account types; their accounts, funding records, and support tickets are separated by type.
- In Demo mode, clients still create $10,000 virtual accounts and submit simulated funding requests.
- In Live Account mode, an email-confirmed client may submit a named live account application. It starts Pending with a zero balance. Back Office → Account approvals can approve or reject pending Live applications. Approval requires both KYC documents to be approved. Approved or previously Reviewed describes an onboarding decision, **not** an activated brokerage account.
- After KYC and Live Account approval, the client can submit deposit/withdrawal inquiries with an amount. Back Office can mark them Reviewed or Rejected, never Approved or paid. The database prevents any nonzero live balances or completed live payment states.
- Market Watch and Economic Calendar use native portal components. Trading signals remain educational. Funding and broker execution remain disconnected.
- The administrator can switch to Back Office for live account/funding operations, then switch to Admin for access control and audit. Back Office staff cannot enter Admin.

## 8. Manual KYC document workflow

1. Clients sign in → **KYC verification** and submit an identity document and proof of address. Each category accepts one JPEG, PNG, or PDF up to 3 MiB at a time. Combine multiple pages (e.g. front/back) into one PDF. No original filename or ID number is stored as a separate data field.
2. The client can see Pending/Approved/Rejected states, reasons for rejection, download their own documents, and resubmit rejected files. For interrupted uploads, use **Discard unfinished upload**.
3. Authorized Back Office staff (or the administrator in the Back Office workspace) use **KYC verification** to filter, download and manually inspect pending documents. Approve or reject with a reason. Review decisions are audited; both required categories must be approved to show Verified.
4. Open **Account approvals** to approve or reject pending or previously Reviewed live account applications. The database refuses approval until the required KYC documents are approved. A reviewed or approved account still cannot execute trading or payments.
5. The migration creates a private Storage bucket named `aj-portal-kyc-private` with a 3 MiB limit and MIME allowlist. It adds restrictive Storage RLS guards, immutable uploads, and access control bound to authenticated client/staff identities. The app uses user sessions, not public URLs or a service-role key. Downloads are attachments with no-store headers. Verify the bucket remains private in Supabase → Storage, and do not add policies that bypass these safeguards.

**Before accepting real documents:** This is a manual KYC workflow, not a certified identity-verification or regulatory compliance service. Use only synthetic test files until you have completed a production security/privacy review, established a lawful data-processing and retention/deletion policy, configured staff MFA and monitoring, set up backups for file objects as well as database metadata, and added malware scanning and operational rate limits. The file-type signature checks are not malware detection. Submitted and rejected documents are retained for review history; no automatic retention/purge or approved-document revocation/expiry workflow is included. Account deletion with documents is intentionally restricted to avoid orphaning sensitive files; implement authorized deletion using the Storage API and an audited retention process before production. Do not download sensitive documents to unmanaged devices.

## 9. Granular Back Office permissions and client invitations

In Admin → Back Office access, assign or edit permissions for a dedicated, active, email-confirmed registered account. Existing clients with accounts, requests, tickets or KYC documents cannot be promoted. The database checks these permissions independently of the UI.

- Client records: edit contact details and account names, inspect balances, requests, support and KYC status; never impersonates the client. KYC file access requires the separate KYC review grant.
- Create clients: invite a new email address to join AJ Portal.
- Create trading accounts: link a Demo or Pending Live account to an existing active client. No real broker account or balance is created.
- Account review, KYC review, funding review, support management and demo signals are separately assignable.
- Admin has all Back Office controls when switching into that workspace. Regular staff cannot change roles, templates or integrations.

### Enable client invitation delivery
1. In Vercel → Project → Settings → Environment Variables add **SUPABASE_SECRET_KEY** with your project's server-only secret key (or legacy **SUPABASE_SERVICE_ROLE_KEY**). Do NOT use a NEXT_PUBLIC_ prefix. This credential supports server-side account links and delivery. Never commit it to GitHub or enter it into the portal.
2. Enable automatic delivery in Admin → Mail server.
3. Back Office → Client records → Create new client. Enter their name, email and country. If the staff member also has account creation permission, optionally create an initial Live or Demo account.
4. The recipient opens the invitation and sets their own password. The invite-pending flag prevents ordinary client actions until setup completes. Later, use **Create account** on the client record to link more accounts.
5. An Auth invitation may succeed even if optional initial account creation/audit recording fails; the portal reports that partial result without silently retrying the email. The staff member can create the account later.

## 10. Admin email templates and integration settings

Admin can edit, enable or disable the built-in notification templates and additional custom templates (welcome, live/demo account created, live approved/rejected, KYC verified/rejected). Events generate **Queued** messages in the Admin Email outbox using placeholders `{{client_name}}`, `{{account_name}}`, `{{account_type}}`, `{{portal_name}}`. The outbox delivers automatically via the configured SMTP sender when automatic delivery is enabled; prior held messages require Admin release. Portal authentication messages use the same connection with dedicated email content.

The Admin panel includes independently saved platform, payment and analytics configuration screens. They store only nonsecret configuration values in Supabase and do not activate trading, process payments or transmit analytics events. The separate Mail server page manages the shared SMTP connection, provides a test and processes the transactional outbox. Actual trading, payments and analytics connectors remain to be implemented.

## Local development

Install Node.js 24, extract the source, create `.env.local` from `.env.example`, then:

```bash
npm ci
npm run dev
```

Open http://localhost:3000. Use a development Supabase project to avoid accidentally modifying a production database. `npm test` executes the access-control SQL in an isolated PostgreSQL-compatible PGlite database with mocked Supabase identity functions; it does not connect to your project. `npm run build` builds the Next.js application without requiring real credentials. After building, `npm run test:route` exercises the Next.js HTTP routes and SDK cookie integration against a local mock Auth/Data API. Use synthetic client/document data for testing. To test the actual service, configure a Supabase development project and exercise registration, email confirmation, document submission and manual review with synthetic files, and same-URL sign-in and permissions for all three roles, staff invitations, password setup and Admin settings, including Admin switching workspaces without signing out.

## Features / limits

- Registration, email confirmation, login, logout, client accounts, virtual USD balances, funding requests, support and profile editing.
- Supabase manages authentication, session rotation and password storage. Session cookies are HTTP-only. Verified server identity and RLS enforce per-user access; role-restricted RPC operations check the acting user.
- Database permission tests cover migration preservation, anonymous denial, user isolation, role escalation denial, role assignment/revocation, demo funding approvals, live inquiry status and balance restrictions, KYC Storage RLS, immutable submitted files, identity/address review, KYC-gated live approval, support, audit access and suspension.
- Signals, prices and charts are demonstration examples. There are no real money transfers, actual trading, MT4/MT5 connection, automatic commission payouts, automated KYC or real financial advice.
- Live trading and payment processing remain future work. For production, configure and test SMTP delivery, abuse protection, monitoring, security review, backups, and applicable financial regulatory obligations.
- The current dashboard loads up to 5,000 rows per record list (and 100 recent signals); add server-side pagination before a larger production rollout.
- User records from the earlier local SQLite demonstration are not transferred. Add a separate migration only if you have real existing records to move.
- This package is ready to import and configure. It has not been deployed to your Vercel account or tested against your live Supabase project, because no project or account access has been supplied.

Official documentation:
- https://supabase.com/docs/guides/getting-started/tutorials/with-nextjs
- https://supabase.com/docs/guides/auth/auth-smtp
- https://vercel.com/docs/git
- https://vercel.com/docs/environment-variables/managing-environment-variables

- https://supabase.com/docs/guides/storage/security/access-control
- https://supabase.com/docs/guides/storage/buckets/creating-buckets
- https://vercel.com/docs/functions/limitations

- https://supabase.com/docs/reference/javascript/auth-admin-generatelink
- https://supabase.com/docs/guides/auth/auth-smtp

- https://vercel.com/kb/guide/sending-emails-from-an-application-on-vercel
- https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs
- https://nodemailer.com/smtp.html

### Promotional Banner
Apply `supabase/migrations/0032_promotional_banners.sql` after 0031 before deploying. Admins with Referral commissions access can manage banner titles, HTTPS image URLs and visibility. Approved IBs with a shareable referral link can copy personalized HTML embeds or their referral link. Images must be hosted separately. Existing referral attribution is unchanged.

Apply migration 0033 after 0032 to move banner management to Back Office staff with IB review permission.

### Client market data

1. Run migration 0035 after 0034 if missing, then run supabase/migrations/0036_market_api_settings.sql once in the Supabase SQL editor. Deploy this project to Vercel. No new keys are needed for free data.
2. Open the dashboard, Market watch and Economic calendar. Check the date on each price. The calendar defaults to the next 30 days in the browser time zone.
3. Open Admin → Market data with Platform integration permission to manage the two feeds independently.

Free data uses Frankfurter v2 blended daily rates for nine instruments. Gold and Bitcoin can lag forex. There is no free NAS100 quote in this setup. Prices invert USD-base quotes where needed. Change compares the last two observations and the chart covers up to 15 calendar dates. The calendar merges BLS and BEA US release schedules. It does not supply forecasts or actual figures. There are no broker trading actions.

Upstreams are fetched server-side. See https://frankfurter.dev/ and the schedules at https://www.bls.gov/schedule/news_release/ and https://www.bea.gov/news/schedule. Free results are cached for 15 minutes per warm server instance. Clients check every five minutes. Refresh requests the latest cached data. No synthetic data replaces a failed request.

#### Optional live connection

Use an HTTPS data provider authorized for client display, or a server adapter that returns the JSON below. For APIs with other formats or authentication, translate them on the server before connecting. Do not place API keys in the URL, public environment variables, or frontend code.

1. Open Admin → Market data with Platform integration permission. Choose Market Watch or Economic Calendar, enter a public HTTPS API URL (standard port 443), and choose Bearer token, X-API-Key header or No authentication. Put the raw token in API key without a Bearer prefix. Never include credentials in the URL. Private network addresses, IP literals and redirects are unsupported.
2. Test connection checks the current form without saving it. Save settings stores a connection without switching away from free data. When already enabled, saving tests the new connection first. Save & enable tests and activates in one step. Failed tests keep the prior settings. Use free data turns off the external feed and retains its saved credentials. Remove clears the portal connection and switches to free data.
3. Leave the key blank to keep the current one for the same saved URL and authentication method. To rotate it, enter a replacement. The settings use the existing server-only Supabase secret (SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY) for service access and encryption. Rotating that secret requires re-entry of both saved connections. The browser receives a saved-key indicator, never the stored key. Audit entries record the operation and feed. No separate market environment variables or redeployment are needed when changing providers.
4. Previous environment-based feeds continue working while enabled until you replace them here. Existing environment credentials are never copied into the form. After moving to Admin, you may remove old market variables. Each configured endpoint receives an HTTPS GET. Return JSON directly without redirects, within 8.5 seconds and 3 MB. Limit each array to 2,000 items. Examples below illustrate the schema only. Use current, timezone-qualified timestamps.

Quotes example

    {"quotes":[{"symbol":"EUR/USD","name":"Euro / US Dollar","price":1.08,"previous":1.07,"asOf":"2026-12-31T11:05:00Z","history":[1.07,1.08]}]}

Send positive numeric prices, optional previous close and optional chronological numeric history. Quotes more than five days old or more than one minute ahead fail validation. The external source replaces the whole list. Include NAS100 here if licensed. Clients poll every 20 seconds with a 15-second per-instance cache. This is polling, not tick streaming.

Calendar example

    {"calendar":[{"time":"2027-01-12T13:30:00Z","country":"US","currency":"USD","title":"Economic release"}]}

Send at least one upcoming release with UTC or offset timestamps and uppercase two-letter country and three-letter currency codes. Polling and cache interval are five minutes. An unavailable or invalid external feed triggers a visibly labeled fallback to the free feed. On total failure the client labels previously loaded data or shows a retry message. Review your provider quotas for multiple Vercel instances.
