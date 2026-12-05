# Kodernet One

Kodernet's own business platform: the licence server and fleet admin for Kodernet POS,
the price catalog, and the first parts of quotations, hardware, invoices and finance.

Built with Next.js 16, TypeScript and raw SQL (`pg`) to PostgreSQL on Aiven.
It runs on the owner's computer for now; it is not hosted yet.

`AGENTS.md` holds the rules, decisions, task list and work history. Read it before changing anything.

## Setup

You need Node.js 22.18 or newer, npm, Git, an Aiven PostgreSQL **development** database
and its CA certificate.

```bash
npm install
cp .env.example .env.local     # PowerShell: Copy-Item .env.example .env.local
npm test                       # no database or environment needed
npm run dev                    # http://localhost:3000
```

Then create the tables, with the dev server running:

```bash
curl -X POST http://localhost:3000/api/setup -H "x-admin-secret: $ADMIN_SECRET"
```

It applies only the migrations that have not run yet, so running it again changes nothing.
Run it again after pulling changes that add migrations.

## Environment

Set these in `.env.local`, which is never committed.

| Variable | Used for |
|---|---|
| `DATABASE_URL` | The development database. Leave out any `sslmode=` parameter. |
| `DATABASE_CA_CERT` | The Aiven CA certificate, PEM text on one line with `\n` for line breaks. |
| `ADMIN_SECRET` | Break-glass sign in, the `x-admin-secret` header, and signing sessions. Changing it signs everyone out. |
| `GOOGLE_SHEETS_SPREADSHEET_ID` | The price sheet. |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | The service account key file's JSON itself, on one line in single quotes. Not a path. |

For the price import, the Google Sheets API must be enabled for the service account's
Google Cloud project, and the account's `client_email` must be able to view the sheet.

## Signing in

- **First time:** use "Sign in with the admin secret" on `/login`, then add accounts on `/staff`.
- **Staff:** username, password and a 6-digit code from an authenticator app. The setup key is
  shown once, when the account is created or its sign in is reset. Five failed tries lock the
  account for 15 minutes.
- **Roles:** `owner`, `admin`, `staff`. Only owners and admins manage accounts and approve or
  reverse expenses. Other permissions are an open question (AGENTS.md Q12).

## Admin pages

| Page | Shows |
|---|---|
| `/` | Fleet dashboard |
| `/installations`, `/installations/[machineId]` | POS devices, their users, branches, sales, logs and remote control |
| `/licenses` | Licence keys |
| `/catalog` | Selling prices imported from the sheet, their history, and import problems |
| `/logs`, `/commands` | Remote logs and queued commands |
| `/staff` | Staff accounts |

Suppliers, invoices, expenses and accounts have API routes but no pages yet.
Quotations have tables and an issue function only.

## API

### POS endpoints (frozen)

Installed desktop POS builds call these without signing in. Their paths, fields and status
codes must not change (AGENTS.md 5.3); `tests/contract.test.ts` checks them against the old server.

`POST /api/register`, `/api/activate`, `/api/validate`, `/api/heartbeat`, `/api/logs`, `/api/commands/ack`

### Admin endpoints

All need a session cookie or the `x-admin-secret` header, except sign in and sign out.
Money is sent and returned as text, such as `"15000.00"`; dates as `YYYY-MM-DD`.

| Route | Methods | Does |
|---|---|---|
| `/api/setup` | POST | Applies new migrations |
| `/api/admin/login`, `/api/admin/logout` | POST | `{ secret }` or `{ username, password, code }` |
| `/api/admin/overview` | GET | Dashboard figures |
| `/api/admin/installations` | GET | Devices |
| `/api/admin/installations/[machineId]` | GET, PATCH | One device |
| `/api/admin/logs` | GET | Remote logs |
| `/api/admin/commands` | GET, POST | List and queue device commands |
| `/api/keys/list` | GET | Licence keys |
| `/api/keys/{generate,update,extend,deactivate,reactivate,unbind,delete}` | POST | Licence changes |
| `/api/installations` | GET | Older device list, kept for outside callers |
| `/api/admin/staff`, `/api/admin/staff/[id]` | GET, POST; PATCH | Accounts; disable or reset sign in |
| `/api/admin/catalog` | GET | Items and price history (`?item=<id>`) |
| `/api/admin/catalog/import` | POST | Dry run of the sheet import; `{ "commit": true }` writes |
| `/api/admin/suppliers` | GET, POST | Suppliers |
| `/api/admin/suppliers/prices` | GET (`?item=<id>`), POST | What a supplier charges, by date: `{ supplierId, itemId, price, pricedOn }` |
| `/api/admin/invoices`, `/api/admin/invoices/[id]` | GET, POST; GET | `{ customerName, lines: [{ description, unitPrice, quantity }] }` |
| `/api/admin/invoices/[id]/payments` | POST | `{ amount, method, paidOn }` |
| `/api/admin/expenses` | GET, POST | `{ categoryId, description, amount, spentOn }` |
| `/api/admin/expenses/categories` | POST | `{ name }` |
| `/api/admin/expenses/[id]` | PATCH | `{ action: "edit" }` with the fields, `"approve"`, or `"reverse"` with `reason` |
| `/api/admin/accounts` | GET, POST | Accounts with balances; `{ name }` |
| `/api/admin/accounts/[id]/transactions` | GET, POST | `{ direction: "in" or "out", amount, description, occurredOn }` |

Invoices cannot be changed or deleted, which keeps their numbers (`KN-2026-0001`) without gaps.
No tax is calculated yet.

## Working on it

```bash
npm run check     # tests, lint and typecheck
npm run build     # production build
```

- On a fresh clone, run `npx next typegen` once before `npm run check`.
- Work in this folder on `main`. Claim a task in AGENTS.md Section 11 first.
- Money is `bigint` cents in code and `NUMERIC(14,2)` in the database (AGENTS.md 5.1).
- A schema change is a new entry in `lib/db/migrations.ts` and the same statement in `db/*.sql`.
  Never edit an entry that has run.
- `.github/workflows/ci.yml` runs only when started by hand until the repository is hosted.
