# AJ Portal · Staff guide

## One-time deployment

For projects already on 0036, apply supabase/migrations/0037_portal_operations.sql once before applying 0038. The migration adds one settings record, a public country-list reader and permission-checked edit actions. No manual seed data or new environment variables are needed. Existing account, payment and user IDs are preserved.

**Access change:** All staff with the existing client_view permission gain profile correction and account label editing. Review the assignment under Admin → Back Office access before deployment. Revoke Client records from staff who should not have this access. No separate read-only client permission remains. Full administrators can switch into Back Office. Limited administrators need the corresponding Back Office controls.

## Company branding

After migration 0037, run supabase/migrations/0038_portal_branding.sql once and deploy the updated app. No new environment variables or storage bucket are needed.

1. Sign in as a full administrator and open Admin → Portal settings → Company branding.
2. Enter the company name and pick a theme color or paste its hex code. Light colors may be darkened for text and buttons to maintain contrast.
3. Upload a horizontal logo up to 2 MB and a square favicon up to 1 MB. Use still PNG, JPG or WebP files up to 16 megapixels. These images are public. A logo replaces the header name, so include the name in the artwork if desired.
4. Check the preview and click Save branding. Refresh other open tabs to see the change. To switch back, remove an image or choose Restore defaults and save again.

Future changes need no SQL or deployment. Review saved email templates and the SMTP sender name separately when renaming the company.

## Routine data changes

| Where | What to do |
|---|---|
| Admin → Portal settings | Full administrators can set a dashboard announcement, Support email and phone, country choices and separate identity/address instructions. Save once. Clear optional fields to remove them or restore built-in KYC guidance. Country choices appear at registration, invitation and profile editing. They do not enforce geographic eligibility. |
| Admin → Payment integration | Add payment methods, enable deposits or withdrawals, and use Rename or reorder to change labels and order. Names appear on historical requests too. For a different service, add a new method and disable the previous one. Save each form before leaving. |
| Admin → Email templates | Create, edit, test or move templates. Manage email categories allows renaming and removing a category after choosing where its templates go. Save any message edits first. |
| Admin → Back Office access | Assign or revoke permissions for registered, verified users. Client records, new accounts, IB reviews, registration, KYC, funding, signals and support use separate permissions. |
| Admin → Mail server / Email outbox | Configure SMTP, test delivery and retry eligible messages. |
| Admin → Market data | Configure, test and enable independent quote and calendar connections. Compatible provider responses are required. |
| Admin → Platform integration / Payment integration / Analytics integration | Store provider identifiers and public configuration. Saving settings alone does not implement a new provider or enable transactions. |
| Admin → Referral commissions | Configure the reward and qualification milestone. Review eligible commissions. |
| Back Office → New Registration | Invite a client and manage registration decisions. Click Edit details for eligible clients. |
| Back Office → Client records | Choose a client. Open Edit details or Profile to correct name, country, phone, city, state, postal code or address. Pending or approved KYC locks name and country for these staff edits. Clients must finish invitation setup first. |
| Back Office → Trading Account | Rename account display labels. Create accounts from Client records with the separate creation permission. Existing requests keep their original account label snapshot. |
| Back Office → Manage signals | Create, edit or remove educational demo signals. |
| Back Office → Introducing Broker / Promotional Banner | Review IB applications and maintain banners using IB review permission. |
| Back Office → KYC verification / Account approvals / Funding requests / Support tickets | Use assigned review or reply actions. Financial decisions and KYC checks remain separate from record editing. |
| Admin → Audit log | Review staff activity. Record corrections log the actor and target ID without copying private address or phone values into the log. |

Changes appear on the next portal refresh. If another user has already edited a record, reload and check the current values before trying again.

## Technical access

Keep first administrator setup, database migrations, backups, system secrets, authentication configuration and provider development with the developer. The portal does not provide arbitrary SQL execution, password lookup, direct balance edits, altered referral history or unrestricted access to private documents.

## Personal Information & Bio

Apply migration 0039 after 0038 and deploy the updated portal once. In Back Office, click a client name or select Client details in Client records. Open Personal Information & Bio.

- Client Records staff can use Edit details for the name, phone with international prefix and residence. Existing KYC restrictions still apply. Registered email comes from the existing account and Last Login shows Supabase's last sign-in in the viewer's time zone.
- Edit bio updates birth date, optional gender, nationality, occupation, experience and risk. Risk is manually classified. No existing clients receive an automatic risk rating.
- Use Assign or Change manager to choose an active Back Office or Admin staff member. Assignment does not grant additional access.
- Admins with User Management and Client Records can change client status through Edit bio. Only Active permits portal access. Reactivate inactive or blocked clients before promotion to staff.

## Trading History and Performance

Run migration 0040 after 0039 and deploy the new build. In Back Office, open a client's details and select Trading History and Performance. Staff with Client Records access can filter the report. Full administrators can use Import CSV in this tab. Imported trades are private reporting data. They never execute orders, update balances or feed the Overview cards.

1. Choose Import CSV and download the template. Prepare one file per approved live or ready demo account. Use plain comma-separated UTF-8 text with these headings in order.

       ticket,symbol,type,volume,open_price,sl,tp,pnl_usd,opened_utc,closed_utc

2. Use unique ticket numbers within an account, Buy or Sell, decimal volume, prices and signed USD P/L with up to two decimal places. Omit currency symbols and grouping commas. S/L and T/P can be blank. Enter UTC dates as YYYY-MM-DD HH:MM. Leave closed_utc empty for open positions. Limit each file to 250 trades and 200 KB.
3. Choose the destination account, review the account and row count, and confirm. Reimport the same ticket to update P/L or close a position. A report with an open row cannot reopen a closed ticket. Missing tickets are unchanged. Include closing rows explicitly. No automatic MT4 or MT5 synchronization is active.
4. Filters use the UTC closing date for closed trades and opening date for open trades, inclusive of both endpoints. Open P/L is a snapshot. The table shows only the four latest matching trades. Charts and metrics use all matching closed trades. Flat trades count in the win rate denominator. The chart ends at the latest matching close month and includes the five preceding calendar months. Hover or focus a bar to inspect its value.
