<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# AGENTS.md — Kodernet One

Version 7 · Last updated 2026-12-07 · Fresh start on the new Next.js app. Database: self-hosted PostgreSQL (production D35). Driver approved and sheet linked (Q7, Q8).

This file is the complete instruction set for every AI agent (Claude Code or any other tool) and every human working in this repository. Read Sections 0 to 7 and Section 11 before you change anything. Tools that read `CLAUDE.md` load this file through `@AGENTS.md`.

How to use this file:

- Section 0: rules that always apply.
- Sections 1 to 3: what the product is, what exists now, and how to set up.
- Section 4: decisions. Section 5: engineering rules. Section 6: how to work alongside other agents. Section 7: when a task is done.
- Section 8: the task backlog. Section 10: questions the owner must answer. Section 11: the work ledger.
- Section 12: lessons from earlier work. Read the parts that match your task.

This file is living. When you finish a task, update your row in Section 11 and add any non-obvious lesson to Section 12.

## 0. Rules at a glance

1. Read Sections 0 to 7 and 11 first. Claim your task in Section 11 before you write code.
2. Build only decisions marked `decided` or `proposed` in Section 4. If your task needs an `open` decision or an unanswered question, set it to `blocked`, add a row to Section 10, and pick another task.
3. Money is integer cents in code (`bigint`), `NUMERIC(14,2)` in the database, and a string when PostgreSQL returns it, as node-postgres does by default. Never use floats for money (5.1).
4. Database access is raw SQL to the owner's self-hosted PostgreSQL, through the `pg` driver (D30). Pass every value as a parameter. Never build SQL by joining strings. Migrations are idempotent. The database is production (D35) and holds real customer data: test handlers inside a transaction you roll back, and leave no test rows behind (5.2).
5. The six POS endpoints are a frozen contract. Additive changes only (5.3).
6. Every route except the six POS endpoints checks `isAuthorized(req)` first and returns 401 when it fails. Compare secrets only with `isValidAdminSecret`, never with `===` (5.4).
7. Never put secrets into code, logs, commits, or this file. That covers `.env*` files, `DATABASE_URL`, `ADMIN_SECRET`, the Google service account JSON, and licence keys (5.8).
8. Do not change the Kodernet POS desktop app, the mobile POS app, or the live pos-license-server repository (Section 2).
9. Do not add a runtime dependency without owner approval recorded in Section 10. Prefer Node's built-in `node:crypto` and `fetch` (5.9).
10. Do not push, deploy, or merge into `main`. The owner does those (6.4).
11. Before you finish: run the checks in Section 7, update your ledger row, and record any non-obvious lesson in Section 12.

## 1. What Kodernet One is

Kodernet One is the all-in-one platform for Kodernet's own business. It replaces the separate pos-license-server web app and adds the rest of the business.

Modules, in build order:

- **Price catalog** (Phase 1). The editions (Basic, Pro Offline, Pro Online, Pro Max), the Mobile package, and hardware. Imported from the Google Sheet "Kodernet POS Prices".
- **Licence server and fleet admin** (Phase 1 port, then Phase 2). Issues and checks licence keys for the desktop POS, receives telemetry, and sends remote commands. Merged from pos-license-server.
- **Licence sales** (Phase 6). One-time payments, and 12-month instalment plans. An unpaid charge gets one week of warnings, then the device locks (D4, D5).
- **Quotations** (Phase 4), **hardware procurement and stock** (Phase 5), **invoices** (Phase 6), **expenses and profit** (Phase 7).

Users are Kodernet staff. The owner builds and runs Kodernet One on their own computer for now, and will host it later (D20).

Out of scope: the Kodernet POS desktop app, the mobile POS app, shop websites, the restaurant ordering site, and hosting (Section 2).

## 2. Starting point

Check this table when you start, and again when you claim a task.

| Item | Where | Status |
|---|---|---|
| Kodernet One app (fresh Next.js app) | GitHub `Koder-net/kodernet-one` (https://github.com/Koder-net/kodernet-one.git), cloned on the owner's computer | Owner-provided. Check `package.json` and the folder layout at Step 0. |
| License-server app code | https://github.com/Koder-net/pos-license-server.git, at commit `645fd12` or later | Ported (F19). Read it for reference. Do not change the live repo. |
| Database | The owner's self-hosted PostgreSQL 18 database `kodernetone` on their VPS (Dokploy). The connection string goes in `.env.local` | **Production** (D35). Copied from Aiven on 2026-12-07. Vercel stays on Aiven until the owner changes its variables (F30). There is no separate database for development. |
| Hosting | Vercel, `https://kodernetone.vercel.app`; `one.kodernet.com` later (D31) | Live. Installed POS builds still call the old server until L8 ships. |
| Price sheet | Google Sheet "Kodernet POS Prices": https://docs.google.com/spreadsheets/d/1_Sn0hVoYInDBjPbBTYrezpkhfy6ajYY230HO2nIVtq4/edit?usp=sharing. Its spreadsheet ID goes in `.env.local` as `GOOGLE_SHEETS_SPREADSHEET_ID`. | Source of selling prices (D8). The app reads it through the Sheets API with a service account (Q1, F13). A snapshot is in 2.1. |
| Kodernet POS desktop app (Electron, SQLite) | https://github.com/Koder-net/kodernet-pos2.0-techshop.git (private, `Koder-net`) | Do not change (D18). |
| Kodernet POS mobile app (Flutter, SQLite) | https://github.com/Koder-net/pos-mobile-offline-1.git (private, `Koder-net`) | Do not change (D17). It has no AGENTS.md or CLAUDE.md, and no licence code. |

This repository is the only context a coding agent gets. The business plan (cited as "Plan §n") and the owner's notes live in the owner's Claude project, not here, so ask the owner to paste a section when you need one. Every repository and sheet an agent must read is linked in the table above.

### 2.1 Price sheet snapshot (2026-12-05)

The live sheet is the source of truth. This snapshot is for tests and for checking the importer's output. The importer reads the live sheet (F13). The sheet writes prices in more than one style: `15,000`, `Rs. 15,000` and `50,000.00`.

Software packages (tab "Software Packages"):

| Package | Price (Rs.) | Included (from the sheet) |
|---|---|---|
| Kodernet POS Mobile | 15,000 | Mobile POS, inventory, orders, customers, suppliers and reporting. |
| Kodernet POS Basic | 40,000 | Six Manager permissions and offline sales counter. |
| Kodernet POS Pro Offline | 80,000 | Basic plus full local shop management. |
| Kodernet POS Pro Online | 92,500 | Pro Offline plus cloud sync and WhatsApp integration. |
| Kodernet POS Pro Max | 125,000 | Pro Online plus a connected e-commerce website and WhatsApp. |

Step-ups: Basic to Pro Offline is +40,000. Pro Offline to Pro Online is +12,500. Pro Online to Pro Max is +32,500. The Pro Online step equals the Pro Online yearly fee (D1), but these are separate amounts. Do not link them in code. D2 is still open.

Hardware (tab "Hardware"):

| Item | Condition | Price (Rs.) |
|---|---|---|
| i5 Full Set PC | Used | 50,000.00 |
| i5 POS Touch Machine | Brand New | 135,000.00 |
| Xprinter 80T Thermal Receipt Printer | Brand New | 12,500.00 |
| Desktop Barcode Scanner | Brand New | 15,500.00 |
| Handheld Barcode Scanner | Brand New | 11,500.00 |
| Cash Drawer | Brand New | 12,500.00 |
| x printer 4Inch DIRECT thermal barcode usb printer (XP-T451B) | Brand New | 50,000.00 |
| Xprinter XP-365B 2-in-1 Barcode & Label Printer | Brand New | 20,000.00 |
| Mobile 2-in-1 Receipt and Sticker Printer | Brand New | 20,000.00 |
| ABD90 – 30kg Electronic Barcode Label Printing Scale | Brand New | 155,000.00 |
| ABD86 – 15kg Electronic Barcode Label Printing Scale | Brand New | 169,000.00 |

The five feature tabs (Mobile, Basic, Pro Offline, Pro Online, Pro Max) list what each edition includes. F13 does not import them. They are for the entitlement map (L5). Read them from the live sheet when you need them.

## 3. Setup on a computer

Prerequisites:

- Node.js 22.18 or newer. Tests use Node's built-in TypeScript type stripping.
- npm and Git.
- The owner's production PostgreSQL connection string.
- Claude Code or another coding agent, opened in this folder. `CLAUDE.md` imports this file, so the rules load automatically.

### Step 0: check the starting point (every new agent does this once)

1. Run `git status`. If there are changes you did not make, do not touch them. Add a question to Section 10 and stop.
2. Check `package.json` for `next`, `pg` and `@types/pg`. `pg` (runtime) and `@types/pg` (dev) are approved (Q7). If either is missing, run `npm audit`, then install it: `npm install pg` and `npm install --save-dev @types/pg`. Record the audit result and the installed versions in your ledger row.
3. Check whether the app uses `app/` or `src/app/` at the root. Record the answer in Section 9.
4. Make sure these config entries exist, and add any that are missing. Record what you changed in your ledger row.
   - `tsconfig.json`: `"allowImportingTsExtensions": true` under `compilerOptions`.
   - `package.json` `scripts`: `"test": "node --experimental-strip-types --test \"tests/*.test.ts\""` and `"check": "npm test && npm run lint && tsc --noEmit"`.
   - `.gitignore`: `!.env.example` after `.env*`.

### Setup commands

On macOS or Linux. On Windows PowerShell, use `Copy-Item` instead of `cp`.

```bash
npm install
cp .env.example .env.local     # then fill in the values below
npm test                       # needs no env vars and no database; all tests must pass
npm run dev                    # http://localhost:3000
```

Environment variables, in `.env.local` only. This file is never committed.

| Variable | Needed for | Value |
|---|---|---|
| `DATABASE_URL` | Any database work | The connection string for the self-hosted `kodernetone` database. URL-encode special characters in the password (`@` is `%40`). No `sslmode=` parameter; the code sets TLS itself (5.2). This database is production (D35): never write test rows into it. |
| `DATABASE_CA_CERT` | Only a server with TLS | Optional. The server's CA certificate as PEM text on one line, with `\n` for line breaks. When set, TLS is on and the certificate is checked; when empty, the connection is not encrypted (D35). |
| `ADMIN_SECRET` | Admin login, `/api/setup`, `x-admin-secret` callers | A random value you generate, for example with `openssl rand -hex 32`. Changing it signs everyone out. |
| `GOOGLE_SHEETS_SPREADSHEET_ID` | Price import (F13) | `1_Sn0hVoYInDBjPbBTYrezpkhfy6ajYY230HO2nIVtq4` (the ID in the sheet link in Section 2). |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Price import (F13) | The service account key file's JSON on one line, not a path (Q1). |

Database setup (F6). With the dev server running:

```bash
curl -X POST http://localhost:3000/api/setup -H "x-admin-secret: $ADMIN_SECRET"
```

Run it twice. The second run must apply nothing.

## 4. Decisions register

Status meanings:

- **decided**: binding. Build it.
- **proposed**: you may build it. Note in your ledger row that you used a proposed decision.
- **open**: do not build it. Any task that needs it is `blocked`.

"Plan §n" refers to `claude/kodernet-all-in-one-plan.md` in the Kodernet Claude project. If you need a section, ask the owner to paste it.

| ID | Decision | Status | Source |
|---|---|---|---|
| D1 | Pro Online carries a Rs. 12,500 yearly fee. Offline software does not. | decided | Owner, 2026-12-05 |
| D2 | Pro Max also carries the Rs. 12,500 yearly fee. Pro Online's Rs. 92,500 already covers its first year. | decided | Owner, chat 2026-12-05 |
| D3 | The one-week warn-then-lock rule applies to every unpaid charge. | decided | Owner, chat 2026-12-05 |
| D4 | One-time payment is preferred. A "1 year" plan is paid in 12 monthly instalments within the year. It is not a subscription. | decided | Owner, 2026-12-05 |
| D5 | An unpaid charge gets one week after its due date to be paid. Warnings show during that week. The device locks at the end of it. | decided | Owner, 2026-12-05 |
| D6 | The yearly fee is due on a fixed date from activation. | decided | Owner, chat 2026-12-05 |
| D7 | Retire `6month` for new sales (no instalment sales happened yet). Keep `lifetime` (one-time) and `1year` (12 monthly instalments, D4); `6month` stays readable only for any legacy keys. | decided | Owner, chat 2026-12-05 |
| D8 | Selling prices are edited in the Google Sheet, and Kodernet One imports them. | decided | Owner, chat 2026-12-05 (answer to plan §10 #5, option A) |
| D9 | Selling prices are typed by hand. `applyMarkup` exists but is not applied automatically. | proposed | Plan §10 #6 |
| D10 | Hardware costing: FIFO (per goods receipt batch). | decided | Owner, chat 2026-12-05 |
| D11 | Revenue recognition: cash-collected basis (as each payment arrives) for Profit (FN3); invoiced totals stay tracked separately as receivables. | decided | Owner, chat 2026-12-05 |
| D12 | Kodernet is currently unregistered for VAT and SSCL (0% default, no tax shown on quotes or invoices). Quote calculation (QT1) still accepts `taxRate` as a parameter. | decided | Owner, chat 2026-12-05 |
| D13 | Channel for quotes, invoices and reminders: both WhatsApp and email supported, with WhatsApp as primary and email secondary when an address exists. | decided | Owner, chat 2026-12-05 |
| D14 | What stays usable on a locked device: block operations (sales, edits, inventory/PO changes, bill printing), while allowing read-only data export / complete backup plus activation, offline unlock, and recheck. | decided | Owner, chat 2026-12-05 |
| D15 | Offline unlock code: short-lived Ed25519-signed unlock token/code issued by Kodernet One (reusing L4 keypair), bound to `machine_id` and expiry/unlock state. | decided | Owner, chat 2026-12-05 |
| D16 | Kodernet One repository: `Koder-net/kodernet-one`, the fresh Next.js app the owner named for continued implementation. | decided | Owner, chat 2026-12-05 |
| D17 | The mobile POS does not need a licence. It stays as it is. | decided | Owner, 2026-12-05 |
| D18 | The Kodernet POS desktop app is not changed for now. Its fixes come later. | decided | Owner, 2026-12-05 |
| D19 | Priority: build and finish Kodernet One first. | decided | Owner, 2026-12-05 |
| D20 | The owner builds and runs Kodernet One on their own computer now. Hosting comes later. | decided | Owner, 2026-12-05 |
| D21 | Database provider: Aiven for PostgreSQL. Superseded by D35. | decided | Owner, chat 2026-12-05 |
| D22 | Staff roles: `owner`, `admin`, `staff`. | proposed | Plan §6 (People) |
| D23 | Kodernet One users: Kodernet staff only (`owner`, `admin`, `staff`; D22); no reseller or partner portal. | decided | Owner, chat 2026-12-05 |
| D24 | Existing licence migration mapping: store `edition` (`basic`, `pro_offline`, `pro_online`, `pro_max`) separately from payment plan (`lifetime`, `1year`, `6month`). Default legacy keys to `pro_offline` unless tagged otherwise. | decided | Owner, chat 2026-12-05 |
| D25 | Kodernet One invoice numbers: keep `KN-2026-0001` format (prefix `KN`), issued only by Kodernet One. | decided | Owner, answer to Q13, 2026-12-07 |
| D26 | Shop storefronts: Kodernet hosts standard Pro Max sites on its Dokploy/VPS under the Rs. 12,500/yr fee (shop pays/owns domain); self-hosted `ecom_url` stays supported. Website hosting stays out of scope of Kodernet One. | decided | Owner, chat 2026-12-05 |
| D27 | Mobile app: only `D:\KODERNET\pos-mobile-offline-1` exists; there is no second mobile app sharing the Google Cloud project. | decided | Owner, chat 2026-12-05 |
| D28 | Keep the Android package ID `com.zors.pos.zors_pos_mobile` (and iOS `com.zors.pos.zorsPosMobile`) for Google OAuth and Drive backup continuity. | decided | Owner, chat 2026-12-05 |
| D29 | Ed25519 signing key custody: owner holds the master keypair; private key lives only in `LICENSE_SIGNING_PRIVATE_KEY` (`.env.local` / host secret, never in DB, git, or POS); public verification key + `kid` go in POS builds. | decided | Owner, chat 2026-12-05 |
| D30 | Database access is raw SQL to PostgreSQL (Aiven), through the `pg` (node-postgres) driver. Driver approved (Q7, 2026-12-05). | decided | Owner, chat 2026-12-05 |
| D31 | Kodernet One is hosted on Vercel at `kodernetone.vercel.app`, moving to `one.kodernet.com` later. This supersedes D20 (own computer only). | decided | Owner, chat 2026-12-06 |
| D32 | The Aiven database `kodernetone` is the live production database. The live licence data was moved into it on 2026-12-06 (L7). There is no separate development database: treat every row in it as a customer's. | decided | Owner, chat 2026-12-06 (answer to Q17) |
| D33 | Desktop POS builds point at `https://kodernetone.vercel.app`, accept a replacement address sent back by the server, and keep `https://pos-license-server-ten.vercel.app` as a fallback when the new server cannot be reached. So the address can change without another forced update. | decided | Owner, chat 2026-12-06 (answer to Q18) |
| D34 | The Kodernet POS desktop app is now changed, for the licence client only (L8). This supersedes D18 for that work; its other fixes still wait. | decided | Owner, chat 2026-12-06 |
| D35 | The self-hosted PostgreSQL database on the owner's VPS (Dokploy) is the main production database, replacing Aiven (supersedes D21, and D32 as to where the data lives). The server offers no TLS and the owner chose to connect without it, so `DATABASE_CA_CERT` is optional. | decided | Owner, chat 2026-12-07 |
| D37 | Editions: Basic = the desktop POS Manager role's pages (Dashboard, Billing, Cashier Session, Sales History, Returns, Profit/Loss and Product Sell reports, Session Reports, Products, Categories, Suppliers, Notifications, Employees, and the Business, Receipt, Printers, Customer Display and System settings). Pro Offline = everything except Website Management, Cloud Sync and WhatsApp. Pro Online = everything except Website Management. Pro Max = everything. Modules stays admin-only. New plan `1year_free`: free for 365 days from activation, then switched to `1year` or `lifetime`. A `1year_free` install sets itself up: its first manager is created on the device and admin sign-in is turned off there. | decided | Owner, chat 2026-12-17 |
| D36 | The Licences page shows full licence keys, so they are stored in readable form in `licenses.key_plain`. Keys made earlier are filled in when their POS next validates or activates. Replaces the hash-only storage of L2. | decided | Owner, chat 2026-12-14 |

## 5. Engineering rules

### 5.1 Money

- In code, amounts are `Cents`, a `bigint` count of cents, from `lib/money.ts`.
- In the database, amounts are `NUMERIC(14,2)`. The `pg` driver returns them as strings.
- Read input with `parseRupees`. Read database values with `fromDbNumeric`. Write database values with `toDbNumeric`. Display with `formatRs`.
- Never use `::float`, `Number(...)`, `parseFloat`, or `toFixed` on money.
- Write `BigInt(100)`, not literals such as `100n`. `tsconfig` targets ES2017.
- Rounding is `percentOf` (half away from zero). Any other rounding needs a ledger note and a test.

### 5.2 Database (raw SQL, D30)

Driver: `pg` (node-postgres), connecting to the owner's self-hosted PostgreSQL (D35). The driver is approved (Q7). Use this helper, `lib/db.ts`:

```ts
// lib/db.ts
import { Pool, type QueryResultRow } from "pg";

declare global {
  var kodernetPool: Pool | undefined;
}

export function getPool(): Pool {
  if (!globalThis.kodernetPool) {
    const url = process.env.DATABASE_URL;
    const ca = process.env.DATABASE_CA_CERT;
    if (!url) throw new Error("DATABASE_URL is not set");
    globalThis.kodernetPool = new Pool({
      connectionString: url,
      ssl: ca ? { ca: ca.replace(/\\n/g, "\n"), rejectUnauthorized: true } : false,
      max: 5,
    });
  }
  return globalThis.kodernetPool;
}

// Tagged template: every interpolated value becomes a $n parameter.
export async function sql<T extends QueryResultRow = QueryResultRow>(
  strings: TemplateStringsArray,
  ...values: unknown[]
): Promise<T[]> {
  const text = strings.reduce((acc, part, i) => (i === 0 ? part : `${acc}$${i}${part}`), "");
  const result = await getPool().query<T>(text, values);
  return result.rows;
}

// usage
const rows = await sql<{ id: string; code: string }>`SELECT id, code FROM catalog_items WHERE code = ${code}`;
```

Rules:

- Never write the connection string or the CA certificate into an error message or a log.
- With a CA certificate, TLS is on and checked. Never set `rejectUnauthorized` to `false`. Leaving the certificate out turns TLS off, which only D35 allows, for the self-hosted server.
- Never join strings to build SQL. Dynamic table or column names come only from a fixed allow-list in code.
- Migrations: one ordered list in `lib/db/migrations.ts`, with entries shaped `{ id: string, sql: string }`. Use one DDL statement per entry. The matching `db/*.sql` file is the readable copy. A unit test (F6) fails if the two differ.
- Applied migrations are recorded in `schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`. `POST /api/setup` creates that table if it is missing, runs each unapplied entry in order, records it, and returns the ids it applied. A second run returns an empty list.
- Write idempotent DDL: `CREATE ... IF NOT EXISTS`, and guarded `ALTER`.
- No `DROP`, `TRUNCATE`, or destructive `ALTER` without an owner decision in Section 4.
- New tables use `TEXT` primary keys holding `crypto.randomUUID()` values.
- Timestamps are `TIMESTAMPTZ`, stored in UTC and displayed in `Asia/Colombo`.
- The database is production (D32). Migrations run against the production database through `POST /api/setup`, and each run is recorded in your ledger row. Real shops depend on `licenses`, `installations` and `commands`, so a migration that rewrites or drops data needs an owner decision in Section 4 first.
- To try a route handler, run it on one connection inside a transaction you roll back (Section 12). Never leave a test licence, installation or command behind.

### 5.3 POS contract (frozen)

These six endpoints are called by installed desktop POS builds. They are unauthenticated, and scoped by `machine_id`:

`POST /api/register`, `POST /api/activate`, `POST /api/validate`, `POST /api/heartbeat`, `POST /api/logs`, `POST /api/commands/ack`

- Keep their paths, request fields, response fields, and status codes. You may add response fields. Never remove or rename one.
- Do not add auth to them. Do not add them to the `proxy.ts` matcher.
- Heartbeat ingest runs inside a `try/catch`. Command delivery runs after it, always (5.7).
- Any change to these endpoints needs the L1 contract tests updated, and a ledger note.

### 5.4 Security

- Every route except the six POS endpoints handles `OPTIONS`, then calls `isAuthorized(req)`, and returns 401 when it fails.
- `isValidAdminSecret` compares SHA-256 digests of the two values with `crypto.timingSafeEqual`, so the secret's length does not leak. Never use `===` on secrets.
- Staff passwords (F8): `scrypt` from `node:crypto`, with a random salt per user. Never store plain text. Never use plain SHA-256.
- TOTP (F9): implement it with `node:crypto` HMAC. Do not add a library without approval.
- `proxy.ts` only redirects browsers. It is not the security boundary.
- Licence keys: look them up by hash. The plain key is also kept in `licenses.key_plain` so the Licences page can show it (D36). Never log it or write it to `admin_audit`.
- Do not echo environment values, stack traces, or SQL text in responses or logs.

### 5.5 Code structure

- Pure modules (`lib/money.ts`, `lib/catalog/*`, `lib/licensing/*`) must not import `next`, the database driver, or any server-only API. They must run under `npm test` with no environment.
- Route handlers stay thin: parse input, validate, call a pure function or a database helper, return the response.
- Exported functions have explicit return types. No `any`.
- For errors caused by user input, return a result object such as `{ ok: false, reason }` instead of throwing. The price importer is the model.
- Admin changes are logged with `logAdminAction` (`lib/audit.ts`).
- Imports between `.ts` files use the `.ts` extension. `tsconfig` has `allowImportingTsExtensions`.

### 5.6 Next.js 16

- Read the guide for your task in `node_modules/next/dist/docs/` before you write a new page or route. Heed its deprecation notices.
- `middleware.ts` is now `proxy.ts`, at the root, exporting `proxy`.
- Route handler `params` is a Promise. Write `await ctx.params`, and type it as `{ params: Promise<{...}> }`.
- `cookies()` is async. Write `await cookies()`.
- Paths in this file assume the router is at `app/`. If the owner's installation uses `src/app/`, put every `app/` path under `src/`. Record the answer in Section 9.

### 5.7 Known gotchas (from the license server; these have caused real bugs)

- **PostgreSQL returns `NUMERIC` as a string.** The `pg` driver does this by default. TypeScript types can still say `number`, so the compiler does not catch it. Use `fromDbNumeric` for money.
- **Heartbeat upserts use `COALESCE`** for health and stats fields. A failed client probe (null) keeps the last known value. A real `0` still overwrites. Do not switch these back to bare `EXCLUDED.x`.
- **Telemetry ingest must never gate command delivery.** Ingest in `/api/heartbeat` runs in a `try/catch`, and commands are delivered after it. An earlier bug left every command `pending` forever, because unexpected client data threw during ingest.
- **POS row ids are `TEXT`.** Real installs store UUID strings in columns declared as `INTEGER`. Normalise them with `rowId()`, and cast prunes with `::text[]`. Never narrow them back to INT.
- **`NOT (x = ANY('{}'))` is TRUE for every row.** Skip any prune driven by a client-supplied id list when the list is empty. Otherwise it deletes all of that machine's rows.
- **Command types:** `lock`, `unlock`, `message`, `deactivate_license`, `reset_trial`, `extend_trial`, `force_sync`, `request_logs`. Lock and unlock also set `installations.is_locked`, which is the source of truth.

### 5.8 Personal data and secrets

- Store only what a feature needs. Say what each new personal field is for, in your ledger row.
- Staff names, phone numbers, and IP addresses are personal data under Sri Lanka's Personal Data Protection Act (No. 9 of 2022). Do not log them.
- Never commit `.env.local`, service account JSON, database URLs, or licence keys.

### 5.9 Dependencies

- A new runtime dependency needs owner approval, recorded as an answered row in Section 10 and copied into your ledger row.
- Run `npm audit` before you add an approved dependency, and record the result.
- Development tools are allowed if you record them in your ledger row.
- Approved so far (Q7, 2026-12-05): `pg` as a runtime dependency and `@types/pg` as a development dependency. Nothing else is approved.
- Before you add any package, check whether `node:crypto` or `fetch` already does the job.

## 6. Working method

### 6.1 Roles

- **Owner**: sets decisions (Section 4), answers questions (Section 10), reviews and merges finished work, and deploys later.
- **Builder agent**: claims one task at a time and finishes it.
- **Reviewer agent** (optional): reads the diff of a `ready` task, runs the checks, and writes its verdict in the ledger. It does not merge.

### 6.2 Starting a task

1. Read Sections 0 to 7 and Section 11. Read the Section 4 decisions your task depends on, and the Section 12 lessons for its area.
2. Run Step 0 (Section 3) if you have not done it in this clone.
3. Run `git status`. Confirm you are on `main`. If there are changes you did not make, stop and add a question to Section 10.
4. Pick one task from Section 8 where:
   - it has no row in Section 11, or its row is `reopened`,
   - every task in its `Needs` column is `done`,
   - no decision in its `Blocked by` column is `open`, and no question in that column is unanswered.
5. Claim it. Add a row to Section 11 with status `claimed`, your agent id, and the current UTC time. A claimed row is the lock. Do not work on a task someone else has claimed. A claim older than 24 hours, with no commits or uncommitted changes for that task, may be taken over. Set the row to `reopened` and note the takeover.
6. Work in the repository folder itself, `D:\KODERNET\kodernet-one` on the owner's computer, on the `main` branch (Q9). Do not create git worktrees, other folders or other branches. All agents share this one folder, so only one task is worked on at a time. Run `npm install` if `node_modules` is missing.

Agent ids use the tool name, the date, and a letter, for example `claude-code-2026-12-06-a`.

### 6.3 While working

- Stay inside your task's files. If you must change another file, list it in your ledger row.
- For pure logic, write the tests first, or at least in the same change.
- Do not edit Sections 0 to 7 or Section 4. Propose a change in Section 10 instead.
- Do not add a runtime dependency without approval (5.9).
- Do not run destructive commands against any database.

### 6.4 Finishing a task

1. Run the checks in Section 7.
2. Update your row in Section 11: status `ready`, the files you changed, the exact commands you ran with their results, and notes.
3. Add any non-obvious lesson to Section 12.
4. If you found new work, add it to Section 8 with the next free ID for its phase, for example `F20` or `L7`. Never renumber an existing ID.
5. Leave your changes uncommitted and ask the owner to approve them. After approval, commit on `main` with a clear message that includes the task ID. Stage only the files for your task. Do not push.
6. The owner reviews the work, runs `npm run check`, and then changes your row to `done`. The owner does any push.

### 6.5 When you are blocked

Set your row to `blocked`, name the decision ID or question ID that stops you, and add a row to Section 10. Then pick another task. Do not wait for an answer.

### 6.6 Ledger hygiene

- Edit only your own row. If a merge conflicts in Section 11, keep both sides' rows.
- When Section 11.1 has more than 40 rows, move `done` rows older than 14 days to Section 11.2, one line per task.

## 7. Definition of done and checks

A task is done when all of these are true:

- Its acceptance criteria in Section 8 are met.
- `npm test` passes, and any new pure logic has tests.
- `npm run lint` and `npx tsc --noEmit` report no new errors in the files you touched.
- For a route or page change, `npm run build` passes, or your ledger row says why it could not run.
- For a migration change, the migration test passes. `POST /api/setup` ran twice against the production database, with both results recorded.
- Money follows 5.1. No secrets were added. Personal data follows 5.8.
- For a change to a POS endpoint, the L1 contract tests pass, or your row says why they do not exist yet.
- Your ledger row is updated.

Commands:

```bash
npm test          # unit tests (no database, no env vars)
npm run lint      # ESLint with the Next.js config
npx tsc --noEmit  # typecheck
npm run build     # production build (for route or page changes)
npm run check     # test, lint and typecheck together
```

## 8. Backlog

Work in this table stays `todo` until a claimed row exists in Section 11. Columns: `Needs` lists tasks that must be `done` first. `Blocked by` lists open decisions or unanswered questions that stop the task.

### Phase 1: foundation

| ID | Task | Needs | Blocked by | Done when |
|---|---|---|---|---|
| F6 | Split `db/catalog.sql` into one migration entry per statement in `lib/db/migrations.ts`. Add `schema_migrations`. Wire `POST /api/setup` to apply unapplied migrations. | F18, F19 | — | The migration list matches `db/catalog.sql` (unit test). Setup applies the catalog tables once. A second run applies nothing. |
| F7 | First full check with dependencies installed. Fix errors in the existing code. | F18, F19 | — | `npm run check` and `npm run build` pass. Each fix is listed in Section 12. |
| F8 | Staff accounts: table, and admin create, list, disable. | F6 | — | Passwords are salted and hashed with `scrypt`, never stored in plain text. Hashing has unit tests. |
| F9 | Admin login with password and TOTP 2FA. `ADMIN_SECRET` stays as break-glass. | F8 | — | Login needs the password and a valid TOTP code. The TOTP window logic has unit tests. Break-glass logins are audited (F10). |
| F10 | Audit every admin change with the acting user. | F8 | — | `logAdminAction` records the actor ID. Break-glass actions are recorded as `break-glass`. |
| F11 | Fix `GET /api/installations`: check `isAuthorized` first, and compare secrets with `isValidAdminSecret`. | F19 | — | No `===` on secrets. Auth works with a cookie or a header. The response shape is unchanged. Callers are confirmed first (Section 12). |
| F12 | Stop writing plaintext licence keys to `admin_audit` in `keys/generate`. | F19 | — | The audit row stores only a key ID or hash prefix. Existing rows are noted in Section 12. |
| F13 | Read the price sheet on the server through the Google Sheets API. Sign the service account JWT with `node:crypto`. | F18 | — | Returns `SheetRow[]` for the Software Packages and Hardware tabs. Credentials come from env only and are never logged. Unit test with a mocked `fetch`. |
| F14 | Catalog import: dry run, then commit. | F6, F13 | — | A dry run returns items and issues, with no writes. A commit upserts `catalog_items`, appends `catalog_price_history` when a price changes, and writes `catalog_import_runs`. |
| F15 | Catalog admin page: items, prices, history, and the last import's issues. | F14 | — | Renders from the database. Amounts use `formatRs`. No float arithmetic on money. |
| F16 | CI workflow that runs `npm run check`. | F7 | — | `.github/workflows/ci.yml` exists. It is switched on only when the owner hosts the repo (D20). |
| F17 | Update `README.md` for Kodernet One: routes, environment, setup, workflow. | F8 | — | README matches the code. Old license-server text stays only where it is still true. |
| F18 | Pure modules, written fresh: `lib/money.ts` (5.1), `lib/catalog/price-import.ts` (imports the sheet tabs, reports issues, writes nothing), `db/catalog.sql`, and `.env.example` with the variables in Section 3. Each module has a test file under `tests/`. | — | — | `npm test` passes. Each parse rule in Section 12 has a test. |
| F19 | Port the license-server app into this repo: `app/api/*` (including the six POS endpoints), `app/(admin)/*`, `components/`, `proxy.ts`, and `lib/auth.ts`, `lib/db.ts`, `lib/audit.ts`, `lib/format.ts`, `lib/http.ts`, `lib/keygen.ts`. Source: pos-license-server at `645fd12`. Keep its raw SQL. Its database calls go through the `sql` tag in `lib/db.ts` (5.2). | F18 | — | `npm run build` passes after the F7 checks. All six POS paths exist with the same fields and status codes. No secret appears in code. The source commit is recorded in your ledger row. Do not fix F11 or F12 inside F19. |
| F20 | Make the ported fleet admin follow 5.1 for money: the admin queries cast revenue `NUMERIC` to `::float`, and `fmtMoney` in `lib/format.ts` uses `parseFloat`. | F19 | — | Revenue is read with `fromDbNumeric` and shown with `formatRs`. Charts still render. |
| F21 | The login page sends the user to whatever the `next` URL parameter holds. Accept only paths inside this app. | F19 | — | A `next` value that points to another site goes to `/`. The check has a unit test. |
| F22 | `/api/register` sends each installation's IP address to `ip-api.com` over plain HTTP to find its country and city. Apply the owner's answer to Q11. | F19 | — | The lookup does what Q11 says. L1 still passes. |
| F23 | Show fleet admin dates in `Asia/Colombo` (5.2). `fmtDate` and `fmtDateTime` use the browser's zone. | F19 | — | Owner to write. |
| F24 | Admin UI redesign: a new shell (sidebar, top bar, mobile tab bar), light and dark themes, the Kodernet logos, and every admin page restyled on shared theme tokens. Design taken from the Fernly dashboard the owner supplied. | F19 | — | Every admin page and the login page use the theme tokens, no hard-coded gray or blue classes remain, both themes render, the layout works on a phone, and `npm run check` and `npm run build` pass. |
| F30 | Move the production database from Aiven to the owner's self-hosted PostgreSQL (Dokploy). | F6 | — | Every table, row and sequence is copied and verified, the copy can be run again at cutover, `DATABASE_CA_CERT` is optional, and the owner switches Vercel. |
| F31 | Product images matched by name across catalog, quotation builder, suppliers, purchases, and invoices, with lazy loading and mobile-first responsive layouts. | F15, HW5, QT6, S4 | — | Pure name-to-image matcher + unit tests pass, product images render lazily in all product views, mobile layouts work without horizontal overflow, and `npm run check` + `npm run build` pass. |
| F32 | Catalog packages (`kind = 'package'`) built from catalog items, and downloadable Price List PDF with letterhead, product images, and generated timestamp. | F15, F31 | — | Packages are stored in `catalog_packages`/`catalog_package_items`, returned with `kind = 'package'` in catalog, creatable from `/catalog`, usable in builders, and `/api/admin/catalog/price-list-pdf` outputs a letterhead A4 PDF with images and Asia/Colombo timestamp. |
| F33 | Import software package Features & Includes from the five Google Sheet feature tabs (`Mobile`, `Basic`, `Pro Offline`, `Pro Online`, `Pro Max`), show them when clicking any software item on `/catalog`, and render them under every software package in the downloaded Price List PDF. | F14, F15, F32 | — | Feature tabs import cleanly into `catalog_items.features` (`catalog-08-item-features`), clicking any software package in `/catalog` shows its Features & What it includes, the Price List PDF lists those features and includes under every software package, and `npm run check` + `npm run build` pass. |
| F34 | Mobile POS telemetry: the Flutter app sends a daily summary, Kodernet One stores it, and a Mobile devices page shows the shops. | F6 | — | The app sends one summary on start when 24 hours have passed; `POST /api/mobile/heartbeat` stores counts and totals only; `/mobile-devices` lists them; `npm run check` and `npm run build` pass. |
| F36 | Installations show full licence keys (D36) and store each customer's contact number and AnyDesk ID. | F19 | — | Both installation pages show the full key, the two fields save like the nickname, and `POST /api/setup` has added their columns. |
| F37 | Edition feature lists per D37 and the `1year_free` plan (generate, edit, expiry). | L5 | — | `featuresForEdition` matches D37, `1year_free` keys expire 365 days after activation, the POS limits pages by those features (kodernet-pos2.0-techshop, same day). |

### Phase 2: licensing and fleet merge

| ID | Task | Needs | Blocked by | Done when |
|---|---|---|---|---|
| L1 | Contract tests for the six POS endpoints, using golden request and response fixtures captured from pos-license-server. | F6, F19 | — | The same inputs give the same status codes and field names. Fixtures live in `tests/contract/`. |
| L2 | Licence keys stored as hashes. New keys use a new prefix. Existing `BAKE-` keys still validate. | F6, F19 | — | The plain key is shown once. Only the hash is stored. Old and new keys both validate. Tests cover both. |
| L3 | Payment schedule (pure): warning start, lock time, and state at a given time. | — | — | `lib/licensing/schedule.ts`. Tests cover: before due, warning week, locked, paid during the warning week, and paid after lock. |
| L4 | Signed licence token (Ed25519 via `node:crypto`), with shared test vectors for the later Dart port. | L3 | — | Signing and verifying both work. A tampered token fails. Vectors live in `tests/vectors/`. |
| L5 | Activation and token refresh in Kodernet One. The old endpoints keep their fields. | L2, L4 | — | New fields are additive. L1 still passes. |
| L6 | Fleet admin pages work on the Kodernet One schema. | F6, F19 | — | Each admin page renders against the migrated schema. Checklist result in Section 12. |
| L7 | Move the live pos-license-server data into Kodernet One: licences (keys hashed on the way in), installations, their stats, POS users and branches, daily figures, logs, commands and the old admin history. | L2, F6 | — | Done 2026-12-06. Re-runnable, so it can be run again at cutover. A dry run writes nothing. Every migrated licence still validates. No plaintext key reaches the new database. |
| L9 | Server half of D33: `/api/validate` and `/api/heartbeat` tell the POS which address to use from now on. | L7 | — | Done 2026-12-06. `POS_SERVER_URL`, an HTTPS origin, appears as `server_url` on every validate answer and on heartbeat. Absent when the variable is unset, so the L1 fixtures are untouched. |
| L8 | Desktop POS licence client: point it at Kodernet One (D33), verify the Ed25519 token offline (L4), honour `edition`/`features` and `locked_capabilities` (D14), take an offline unlock code (D15), show the warning week (D5), and stop wiping `license.json` when the server does not recognise a key. | L5, L7 | — | Runs in the `kodernet-pos2.0-techshop` repository, not here (D34). Owner to confirm on a real machine before any build ships. |
| L10 | Accept `KN-XXXX-XXXX-XXXX-XXXX` keys chunked into 4-char groups (`KNXX-XXXX-XXXX-XXXX-XX`) by older desktop POS UI inputs, and fix the POS UI formatter for `KN-` and `BAKE-` keys. | L2, L5 | — | Un-updated POS builds and updated POS builds both activate and validate `KN-` keys; L1 and L2 tests pass. |

### Phase 4: quotations

| ID | Task | Needs | Blocked by | Done when |
|---|---|---|---|---|
| QT1 | Quote calculation (pure): lines, discounts, tax passed in as a parameter, rounding. | — | — | Tests cover line rounding and totals. The tax rate is a parameter, never hard-coded. |
| QT2 | Quote tables with price snapshots. | F6 | — | `quotation_lines` store the unit price at issue. Re-pricing never changes an issued quote. |
| QT3 | Quote admin UI: create, edit, status. | QT1, QT2, F15 | — | Lines are picked from the catalog. Totals match QT1 output. |
| QT4 | Quote PDF. | QT3 | — | PDF totals equal QT1 output. File names use only letters, digits, spaces, `.`, `_`, `-`. |
| QT5 | Send a quote through the chosen channel. | QT4 | — | Each send is logged. Failures retry up to a documented limit. |
| QT6 | Quotation entry as a POS-style screen: catalog tiles, tap to add, tap again to add one more. Delivery charge, advance payment and business type on a quotation. | QT3 | — | A quotation can be built by tapping tiles. The new amounts are stored, validated and included in the QT1 totals, with tests. |
| QT7 | Quotations in the Kodernet letterhead format, created as Google Docs in the owner's Drive. PDF and Word use the same wording and rows. | QT4, QT6 | — | The document matches the owner's sample (header, details table, payment details, terms, signature). Google credentials come from env only and are never logged. |
| QT8 | Convert a quotation into an invoice. The converted quotation moves to Invoices. | QT6, S4 | — | One live invoice per quotation, with the same lines, discount and delivery. An advance already received can be recorded as a payment in the same transaction. |

### Phase 5: hardware

| ID | Task | Needs | Blocked by | Done when |
|---|---|---|---|---|
| HW1 | Suppliers and dated price history. | F6 | — | A price change adds a row with its date. History returns in date order. |
| HW2 | Purchase orders and goods receipt. | HW1 | — | A receipt increases stock. Cost calculation waits for D10. |
| HW3 | Stock movement ledger. | HW2 | — | Every change is a row. The balance equals the sum of movements. |
| HW4 | Selling price rule. | F14 | — | The price is typed or computed with `applyMarkup`, as the decision in force says (D8 and D9 are proposed). |
| HW5 | Suppliers and supplier prices admin page. | HW1 | — | Owner to write. |

### Phase 6: sales and receivables

| ID | Task | Needs | Blocked by | Done when |
|---|---|---|---|---|
| S1 | Invoices, payments, and invoice numbers. | F6 | — | Numbers are unique and gap-free per year. The sequence lives in the database, not in app memory. Tests cover formatting. |
| S2 | Licence charges and instalment plans. | L3, S1 | — | A 12-month plan creates 12 charges with due dates. A payment sets `paid_at`. |
| S3 | Reminders before the due date and during the warning week. | S2, QT5 | — | One reminder per charge per stage. No duplicates on retry. |
| S4 | Invoices admin page, and a logged way to void an invoice or reverse a payment. | S1 | — | Owner to write. |
| S5 | Invoices in the same letterhead format as quotations (PDF, Word, Google Doc), with contact number, business type, delivery charge and discount. | S4, QT7 | — | An invoice document matches the owner's sample, and its balance counts the discount everywhere an invoice total is used. |

### Phase 7: finance

| ID | Task | Needs | Blocked by | Done when |
|---|---|---|---|---|
| FN1 | Expenses with categories and approval. | F6 | — | Create, edit, approve. An approved expense changes only through a logged reversal. |
| FN2 | Accounts and transactions. | FN1 | — | An account balance equals the sum of its transactions. |
| FN3 | Profit calculation (pure). | S2, HW2, FN1 | — | Matches the formula in Plan §7.4. Tests use fixed inputs. |
| FN4 | Dashboard: profit by product line for a chosen month. | FN3 | — | Renders from FN3. |
| FN5 | Expenses and accounts admin pages. Decide whether approving an expense or taking a payment moves an account. | FN1, FN2 | — | Owner to write. |

### Deferred, low priority (owner, 2026-12-07)

| ID | Task | Needs | Blocked by | Done when |
|---|---|---|---|---|
| F25 | Replace `ADMIN_SECRET` with a random value of at least 64 characters. The owner does this in Vercel and `.env.local` together, because it signs everyone out. | — | Q19 | The owner confirms the change. |
| F26 | `/api/register` sends customer IP addresses to `ip-api.com` over plain HTTP. Fix it when the owner picks an option: a provider over HTTPS, or no lookup. | F22 | Q11 | The chosen option is implemented and L1 contract tests pass (or updated with owner approval). |
| F27 | Staff roles are not enforced. Any signed-in account can delete licences, send device commands and run setup. This must be fixed before any staff account is created (F8). | F8 | Q12 | Role enforcement is implemented across admin routes before any staff account is created, with tests. |

Not scheduled: desktop POS fixes (D18), mobile sync (D17 means no licence work; sync needs its own decision), shop website management (D26).

## 9. Architecture and file map

Target layout. Paths are relative to the repo root. If the owner's installation uses `src/app/`, put `app/` under `src/` (5.6).

```
AGENTS.md            this file
CLAUDE.md            imports AGENTS.md, for Claude Code
README.md            app readme (F17)
proxy.ts             redirects browsers away from admin pages; not security (F19)
app/
  (admin)/           admin pages: fleet, installations, licences, logs, commands (F19), catalog (F15), staff (F8), suppliers (HW5), purchases (HW2/HW3), quotations (QT3–QT5), invoices (S4), expenses, accounts (FN5)
  login/             sign-in page: staff, or the admin secret (F19, F9)
  api/
    register, activate, validate, heartbeat, logs, commands/ack   POS-facing, frozen (5.3)
    admin/*, keys/*, installations, setup                         admin-facing, check the caller
      admin/catalog, admin/staff                                   F14, F15, F8
      admin/suppliers, admin/purchase-orders, admin/stock          HW1/HW5, HW2, HW3
      admin/quotations, admin/reminders                            QT3–QT5, S3
      admin/invoices, admin/expenses, admin/accounts, admin/profit S1/S4, FN1/FN2/FN5, FN4
components/          shared UI pieces
lib/
  money.ts           PURE: cents, parsing, formatting, rounding (F18)
  input.ts           PURE: reads request values: text, amounts, quantities, dates
  catalog/           PURE: price-sheet importer (F18), sheet reader (F13), import plan (F14)
  comms/             PURE apart from fetch: D13 WhatsApp/Email messaging and retry cap (QT5, S3)
  hardware/          PURE: supplier prices (HW1), purchase orders & FIFO allocation (HW2), stock ledger (HW3)
  sales/             PURE: quotations (QT1–QT3), invoices and numbers (S1), charge reminders (S3), PDF and Word documents (QT4, QT7, S5)
  documents/         PURE: ZIP writer for Word files (QT7)
  google/            Google Docs in the owner's Drive, over `fetch` (QT7, S5)
  finance/           PURE: expenses (FN1), account transactions (FN2), monthly profit (FN3)
  password.ts, totp.ts, session.ts, staff.ts   PURE apart from node:crypto (F8, F9)
  db.ts              PostgreSQL pool and `sql` tag (pg, D30, D35)
  db/                migrations, the runner, `inTransaction`, and the multi-statement writes
  auth.ts            who is calling (F19; F8, F9)
  audit.ts           logAdminAction with the actor (F19; F10)
  format.ts          display helpers
  http.ts            HTTP helpers
  redirect.ts        PURE: safe `next` path (F21)
  keygen.ts          licence key generation (hashes, L2)
  licensing/         PURE: schedule.ts (L3), token.ts (L4), entitlements.ts & issue.ts (L5)
db/                  readable DDL, one file per migration id prefix:
                     fleet, catalog, staff, hardware, sales, finance
tests/
  *.test.ts          node:test unit tests (npm test)
  fixtures/          sample sheet rows
  contract/          L1 golden fixtures
  vectors/           planned, L4 signing vectors
.github/workflows/ci.yml   CI, started by hand until the repo is hosted (F16)
```

Layout answer (Step 0, 5.6): the app uses `app/` at the repo root. There is no `src/` folder (checked 2026-12-05).

## 10. Questions for the owner

Agents add a row when they are blocked. The owner writes the answer in the Answer column. The owner then moves the answer into Section 4 as a decision.

Open:

| ID | Question | Answer |
|---|---|---|
| Q19 | `ADMIN_SECRET` is 8 characters long. Section 3 asks for a random value such as `openssl rand -hex 32` (64 characters). It is now the break-glass sign-in, the `x-admin-secret` header and the session signing key on a public Vercel site that can lock and unlock customer machines, so a short value can be guessed. Replace it with a 64-character one? Changing it signs everyone out and must be updated in Vercel and in `.env.local` together. Priority: low (owner, 2026-12-07): fix later | |
Answered:

| ID | Question | Answer |
|---|---|---|
| Q1 | Google Sheets access: a service account (recommended), or the owner's own Google login? | Owner, chat 2026-12-05: use a Google service account. |
| Q2 | Lint and typecheck baseline: fix errors in the existing code as part of F7, or as separate tasks? | Owner, chat 2026-12-05: fix existing lint/typecheck baseline (`1` warning in `components/ui.tsx`) inside F7. |
| Q6 | Database layer: raw SQL or an ORM? | Raw SQL to Aiven PostgreSQL (D21). Recorded as D30. |
| Q7 | Approve `pg` (node-postgres) as a runtime dependency, with `@types/pg` as a development dependency, for raw SQL to Aiven. | Approved 2026-12-05. See 5.9 and D30. |
| Q8 | Link to the Google Sheet "Kodernet POS Prices". | https://docs.google.com/spreadsheets/d/1_Sn0hVoYInDBjPbBTYrezpkhfy6ajYY230HO2nIVtq4/edit?usp=sharing (Section 2). The ID goes in `.env.local`. |
| Q9 | Where should agents work? | Owner, chat 2026-12-05: everything stays inside `D:\KODERNET\kodernet-one`, on the `main` branch only. No separate folders (git worktrees) and no other branches. Sections 6.2 and 6.4 were rewritten to match, with the owner's approval. |
| Q11 | `/api/register` (ported from the license server) sends each customer machine's IP address to `ip-api.com` over unencrypted HTTP. Keep it, replace it, or remove it? IP addresses are personal data (5.8). Priority: low (owner, 2026-12-07): fix later | Owner, chat 2026-12-05: Option C — keep as-is (`http://ip-api.com` unchanged). |
| Q12 | What may each staff role (D22) do? Built so far: only owners and admins manage accounts, and only an owner touches an owner account. Every signed-in role can use the rest, including deleting licences, sending device commands and running setup. Since FN1, only owners, admins and `ADMIN_SECRET` approve or reverse an expense. Priority: low (owner, 2026-12-07): fix later | Owner, chat 2026-12-05: implement staff permissions later; currently no staff (just owner and friend). |
| Q13 | Invoice numbers (D25): S1 issues `KN-2026-0001`. Is `KN` the prefix you want? Answer before the first real invoice: issued numbers do not change. | Owner, chat 2026-12-05: keep `KN-2026-0001` format (prefix `KN`). |
| Q14 | Approve `motion` and `lucide-react` as runtime dependencies for the admin UI redesign (F24)? | Owner, chat 2026-12-05: yes, install `motion` and `lucide-react`. |
| Q15 | FN5: Should approving an expense or recording an invoice payment automatically post a transaction to a selected account, or keep them manual/separate? Currently accounts move only through manual transactions (FN2). | Owner, chat 2026-12-05: yes — approving an expense or recording an invoice payment automatically posts a transaction to a selected account. |
| Q16 | QT4: Approve `jspdf` as a runtime dependency for Quote PDF generation (already used in `D:\KODERNET\kodernet`). Run `npm audit` before installing. | Owner, chat 2026-12-05 ("Accept all recommended decisions"). Installed `jspdf` `^4.2.1`; `npm audit` returned 0 vulnerabilities before and after install. |
| Q17 | L7: which database receives the live customer data — the existing `kodernetone`, or a new production database kept apart from development? | Owner, chat 2026-12-06: `kodernetone` on Aiven. Recorded as D32. |
| Q18 | L8: which address goes into desktop POS builds, given that changing it again needs an update on every customer machine? | Owner, chat 2026-12-06: `kodernetone.vercel.app`, plus an address the server can send back, and keep the old server as a fallback. Recorded as D33. |
| Q20 | QT6, QT7, QT8, S5: how should quotations and invoices be entered and produced? | Owner, chat 2026-12-07: enter quotations like a POS (tap items, tap again for one more); make them Google Docs on the existing Kodernet invoice template, with the title changed to QUOTATION; invoices follow the same format; a quotation can be converted to an invoice and then moves to Invoices. |
| Q21 | The mobile heartbeat endpoint is public: a phone cannot keep a secret. Accept counts and totals with no auth (as built), or add a shared per-shop key, or a one-time shop code entered at setup? | Owner, chat 2026-12-10: accept counts and totals with no auth, as built. |

Open:

| ID | Question | Answer |
|---|---|---|
| Q22 | F38 WhatsApp agent deployment inputs: (1) add and approve the `FAQ` (or `FAQ & Sales Facts`) Google Sheet tab with columns Code, Topic, Question, Answer, Language, Enabled and confirm the final tab name; (2) alert WhatsApp number for hot-lead/handoff/failure alerts; (3) confirm working hours; (4) Evolution API base URL and `EVOLUTION_API_KEY` for instance `kodernet-whatsapp-bot`; (5) which AI provider keys to add (Groq, Gemini, NVIDIA NIM, OpenRouter) and permission to run the sales benchmark; (6) a public HTTPS worker URL and where to deploy the worker service; (7) set the same `WHATSAPP_AGENT_SECRET` (32+ characters) on Kodernet One and the worker; (8) approval to set the Evolution webhook (`MESSAGES_UPSERT`), commit, push and deploy. The worker DB credentials are at `/home/chathushka/Kodernet/backups/whatsapp-agent-worker.env` on this machine (not in git). | |

## 11. Work ledger

Agents update only their own row. Keep each cell short. Tasks appear here once claimed. Unclaimed work lives in Section 8. Statuses: `claimed`, `blocked`, `ready`, `done`, `reopened`.

### 11.1 Active

| ID | Status | Agent | Updated (UTC) | Files | Verified | Notes |
|---|---|---|---|---|---|---|
| F34 | ready | buffy-2026-12-10-a | 2026-12-10 04:13 | `lib/db/migrations.ts`, `db/fleet.sql`, `lib/mobile/telemetry.ts`, `app/api/mobile/heartbeat/route.ts`, `app/api/admin/mobile-devices/route.ts`, `app/(admin)/mobile-devices/page.tsx`, `components/Shell.tsx`, `tests/mobile-telemetry.test.ts`, `AGENTS.md`; in `pos-mobile-offline-1`: `lib/services/telemetry_service.dart`, `lib/main.dart` | `npm run check`: exit 0 (253 tests, lint and tsc clean). `npm run build`: exit 0; `/api/mobile/heartbeat` and `/mobile-devices` are in the route list. `flutter analyze` on `lib/main.dart` and `lib/services/telemetry_service.dart`: no issue in the new file, one existing deprecation notice at `main.dart:2`. Neither route was run against a database. | Telemetry only: no licence, no lock, no commands (D17). Sends a random device id, shop name, platform, app version, counts and totals; no customer names or phone numbers. Override the server with `--dart-define=KODERNET_ONE_URL=...`. The new tables are not created in the production database until `POST /api/setup` runs (owner). Q21 answered 2026-12-10: the endpoint stays unauthenticated, counts and totals only. |
| Step 0 | done | claude-code-2026-12-05-a | 2026-12-05 11:42 | `package.json`, `package-lock.json`, `tsconfig.json`, `.gitignore`, `AGENTS.md` | `npm audit`: 0 vulnerabilities before and after install. `npm test` (0 tests), `npm run lint`, `npx tsc --noEmit`: exit 0. | Installed `pg` 8.23.1 and `@types/pg` 8.23.1 (Q7). Added `allowImportingTsExtensions`, `test` and `check` scripts, `!.env.example`. Committed on `main` in `ba81986`. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| F18 | done | claude-code-2026-12-05-a | 2026-12-05 10:04 | `lib/money.ts`, `lib/catalog/price-import.ts`, `db/catalog.sql`, `.env.example`, `tests/*.test.ts` (4), `tests/fixtures/*.csv` (2), `AGENTS.md` | `npm run check` (25 tests, lint, tsc) and `npm run build`: exit 0. `db/catalog.sql` not run against PostgreSQL (F6 does that). | Used proposed D9 (`applyMarkup`, applied nowhere). Fixtures follow the live sheet read on 2026-12-05, notes shortened. No new dependency. Moved into the main folder (Q9). Committed on `main` with owner approval, not pushed by the agent. Also rewrote 6.2 and 6.4 as the owner asked. Marked `done` at the owner's request. |
| F19 | done | claude-code-2026-12-05-a | 2026-12-05 10:09 | `app/api/*`, `app/(admin)/*`, `app/login/`, `app/layout.tsx` (title), `app/page.tsx` (removed, stock page), `components/`, `proxy.ts`, `lib/{auth,db,audit,format,http,keygen}.ts`, `tests/db.test.ts`, `AGENTS.md` | `npm run build`: exit 0. `npm test` (28 tests), `npx tsc --noEmit`: exit 0. `npm run lint`: 0 errors, 1 warning (`components/ui.tsx`). Smoke test of the built app: 58 checks passed. POS handlers differ from the source only in imports and database plumbing. No endpoint was run against a database. The F7 part of "Done when" has not run. | Source: pos-license-server `645fd12`. `getDb()` (Neon) replaced by `sql` (pg). Changed beyond the move: `safeEqual` compares SHA-256 digests (5.4); `Suspense` added in `Shell.tsx` and the installation page (`cacheComponents`). F11 and F12 not fixed. No new dependency. `next dev` re-added its upgrade block to this file. Committed on `main` in `014b7f1`. Marked `done` at the owner's request. |
| F11 | done | antigravity-2026-12-05-a | 2026-12-05 10:23 | `app/api/installations/route.ts`, `AGENTS.md` | `npm run check` (28 tests, 0 lint errors, 1 pre-existing warning in `components/ui.tsx`, tsc exit 0) and `npm run build`: exit 0. Not run against DB (`ADMIN_SECRET` not set). | Replaced `!== process.env.ADMIN_SECRET` with `isAuthorized(req)` (checks `isValidAdminSecret` header or session cookie). Confirmed zero internal/sibling-repo callers of `/api/installations` (admin UI uses `/api/admin/installations`). Response shape and CORS unchanged. Marked `done` at the owner's request. |
| F12 | done | antigravity-2026-12-05-a | 2026-12-05 10:25 | `app/api/keys/generate/route.ts`, `lib/keygen.ts`, `tests/keygen.test.ts`, `AGENTS.md` | `npm run check` (30 tests, 0 lint errors, 1 pre-existing warning in `components/ui.tsx`, tsc exit 0) and `npm run build`: exit 0. Not run against DB (`DATABASE_CA_CERT` / `ADMIN_SECRET` not set). | `keys/generate` now inserts with `RETURNING id` and logs `{ count, type, key_ids, key_hashes }` via `keyHashPrefix` (12-char SHA-256 hex prefix) instead of plaintext `keys`; HTTP response still returns `keys` once at creation. Existing `admin_audit` rows noted in Section 12. Marked `done` at the owner's request. |
| F21 | done | antigravity-2026-12-05-a | 2026-12-05 10:28 | `lib/redirect.ts`, `app/login/page.tsx`, `tests/redirect.test.ts`, `AGENTS.md` | `npm run check` (34 tests, 0 lint errors, 1 pre-existing warning in `components/ui.tsx`, tsc exit 0) and `npm run build`: exit 0. | Added pure `safeNextPath` in `lib/redirect.ts` rejecting non-app origins, protocol-relative `//`, backslashes, control chars, and dot-segment double slashes; wired into `app/login/page.tsx`. Marked `done` at the owner's request. |
| F20 | done | antigravity-2026-12-05-a | 2026-12-05 10:42 | `app/api/admin/{overview,installations,installations/[machineId]}/route.ts`, `app/(admin)/{page,installations/page,installations/[machineId]/page}.tsx`, `lib/format.ts`, `components/Chart.tsx`, `tests/format.test.ts`, `AGENTS.md` | `npm run check` (38 tests, 0 lint errors, 1 pre-existing warning in `components/ui.tsx`, tsc exit 0) and `npm run build`: exit 0. Not rendered in browser (`DATABASE_CA_CERT` / `ADMIN_SECRET` not set during build check). | Removed `::float` on revenue columns in admin API queries; normalized with `fromDbNumeric` / `toDbNumeric`. Rewrote `fmtMoney` to use `fromDbNumeric` and `formatRs`; added `MoneyTrend` in `components/Chart.tsx` using `niceMaxCents` and `fmtCompactRs` (exact `Cents` tooltips, `bigint` axis scaling). Non-money telemetry (`db_size_mb`, `disk_*_gb`, `total_ram_gb`) left as `::float`. Also updated Section 8 (`F6`, `F7`, `F13`, `F22`) and Section 10 (`Q1`, `Q2`, `Q11`) per owner. Marked `done` at the owner's request. |
| F6 | done | claude-code-2026-12-05-a | 2026-12-05 11:11 | `lib/db/{migrations,migrate}.ts`, `db/fleet.sql`, `app/api/setup/route.ts`, `lib/db.ts` (pool `error` listener), `tests/{migrations,migrate}.test.ts`, `AGENTS.md` | `npm run check` (46 tests, 0 lint errors, 1 known warning, tsc) and `npm run build`: exit 0. Development database, new and empty (0 tables before; TLS, PostgreSQL 18.7), `next dev`, 2026-12-05 10:55 UTC. `POST /api/setup` run 1: 200, applied 26. Run 2: 200, applied 0. After: 13 tables, 4 `idx_` indexes, 26 `schema_migrations` rows, one `schema_migrate` audit row. GET `keys/list`, `installations`, `admin/{overview,installations,logs,commands}`: 200. | The owner created the empty database for this (chat, 2026-12-05); the earlier one was not written to. The 22 license-server statements from `/api/setup` are now migrations, with the 4 catalog ones. `/api/setup` also returns `applied` and audits a run that applied something. No new dependency. Committed on `main` with the owner's approval (chat, 2026-12-05); not pushed. Marked `done` under the owner's instruction to complete everything without asking (chat, 2026-12-05), after re-running `npm run check`: exit 0. |
| F13 | done | claude-code-2026-12-05-a | 2026-12-05 11:12 | `lib/catalog/sheets.ts`, `tests/sheets.test.ts`, `.env.example`, `.gitignore`, `AGENTS.md` | `npm run check`: exit 0 (52 tests, 0 lint errors, 1 known warning, tsc). Live read, 2026-12-05: sign-in worked; the sheet read was refused (403, `SERVICE_DISABLED`). After the owner enabled the API, 12:10 UTC: the live read gave 16 items with no issues. | Q1 service account; JWT signed with `node:crypto`; no new dependency. `serviceaccount*.json` is now ignored; the owner's key file was never committed, and its JSON was moved into `.env.local` (the setting held a file path). The owner has enabled the Google Sheets API. Marked `done` under the owner's instruction (chat, 2026-12-05); "Done when" uses a mocked `fetch`. |
| F7 | done | claude-code-2026-12-05-a | 2026-12-05 11:12 | `components/ui.tsx`, `AGENTS.md` | `npm run check`: exit 0 (52 tests, lint with no errors and no warnings, tsc). `npm run build`: exit 0. | One fix (Q2), listed in Section 12. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| L1 | done | claude-code-2026-12-05-a | 2026-12-05 11:15 | `tests/contract.test.ts`, `tests/contract/` (harness and 6 fixtures), `AGENTS.md` | `npm run check`: exit 0 (95 tests, 43 of them contract cases; lint and tsc clean). No database: the handlers run against a scripted one. | Fixtures were captured by running copies of the six pos-license-server handlers (`645fd12`, copied to a temp folder; nothing ran in that repository) through the same harness the test uses. No POS handler changed. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| F22 | done | claude-code-2026-12-05-a | 2026-12-05 11:15 | `AGENTS.md` only | L1 passes. Its `register` fixtures assert the lookup URL (`http://ip-api.com/json/<ip>?fields=status,country,city`) and that private addresses are not looked up. | Q11 answer: keep as is, so no code change. The handler matches the old server. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| F14 | done | claude-code-2026-12-05-a | 2026-12-05 11:17 | `lib/catalog/{import-plan,price-import}.ts`, `lib/db/catalog-import.ts`, `app/api/admin/catalog/import/route.ts`, `tests/catalog-import.test.ts`, `AGENTS.md` | `npm run check` (100 tests) and `npm run build`: exit 0. Development database, fixture rows, inside a rolled-back transaction: dry run wrote nothing; commit added 16 items and 16 history rows; a repeat added none; one price change added one history row. Route: 401 without auth; with auth 502 `SERVICE_DISABLED`. | `POST /api/admin/catalog/import`; body `{"commit": true}` writes, anything else is a dry run. A new item gets a history row with no old price. Items missing from the sheet are reported, never deleted. Run end to end with the live sheet on 2026-12-05 12:10 UTC (development database): dry run wrote nothing; commit added 16 items (5 software, 11 hardware) and 16 history rows; a repeat added none. Prices match the 2.1 snapshot. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| F15 | done | claude-code-2026-12-05-a | 2026-12-05 11:19 | `app/(admin)/catalog/page.tsx`, `app/api/admin/catalog/route.ts`, `components/Shell.tsx`, `proxy.ts`, `lib/format.ts` (`fmtColombo`), `AGENTS.md` | `npm run check` and `npm run build`: exit 0. Built app with a test secret: page renders from the development database (empty). With stubbed API answers: items, history, last import's issues and the dry-run dialog render, amounts through `formatRs`, times in Asia/Colombo, no console errors. | Prices stay strings until `formatRs`; no float arithmetic. Seen with the 16 imported rows on 2026-12-05 12:11 UTC: items, history and a dry run from the page, no console errors. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| F8 | done | claude-code-2026-12-05-a | 2026-12-05 11:22 | `db/staff.sql`, `lib/db/migrations.ts`, `lib/{password,staff,auth}.ts`, `app/api/admin/staff/{route.ts,[id]/route.ts}`, `app/(admin)/staff/page.tsx`, `components/Shell.tsx`, `proxy.ts`, `tests/{staff,migrations}.test.ts`, `AGENTS.md` | `npm run check` (105 tests) and `npm run build`: exit 0. Development database 2026-12-05 11:21 UTC: `POST /api/setup` run 1 applied `staff-01-users`, run 2 applied nothing. Handlers run against it in a rolled-back transaction: create 201, duplicate 409, short password 400, list without hashes, disable and enable, audit rows by id. Staff page renders. | Used proposed D22 (roles). Only owners and admins (and `ADMIN_SECRET`) manage accounts, and only an owner touches an owner account (see Q12). Personal data: `username` to sign in, `name` to show who an account belongs to; neither is logged. No new dependency. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| F9 | done | claude-code-2026-12-05-a | 2026-12-05 11:26 | `lib/{totp,session,auth}.ts`, `lib/db/{staff-login,migrations}.ts`, `db/staff.sql`, `app/api/admin/{login,staff}`, `app/login/page.tsx`, `app/(admin)/staff/page.tsx`, `tests/login.test.ts`, `AGENTS.md` | `npm run check` (113 tests, TOTP against RFC 6238 vectors) and `npm run build`: exit 0. Development database 2026-12-05 11:24 UTC: setup run 1 applied 5 `staff-0x` columns, run 2 applied nothing. Handlers in a rolled-back transaction: password without code, wrong code, wrong password, reused code and disabled account refused; password plus code signs in; reset ends old sessions; 5 failures lock the account; `ADMIN_SECRET` still signs in. | Staff sign in needs password and TOTP; a code works once; 5 failed tries lock for 15 minutes. The TOTP secret is shown once at create or reset (no QR code: that needs a library). Secrets are stored unencrypted in the database. Staff sessions are checked against the account on every request. No new dependency. No staff account was left in the database. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| F10 | done | claude-code-2026-12-05-a | 2026-12-05 11:27 | `lib/audit.ts`, every admin route that records a change (`app/api/{setup,keys/*,admin/*}`), `db/fleet.sql`, `lib/db/migrations.ts`, `tests/audit-coverage.test.ts`, `AGENTS.md` | `npm run check` (114 tests) and `npm run build`: exit 0. Development database 2026-12-05 11:27 UTC: setup run 1 applied `fleet-23-admin-audit-actor-id`, run 2 applied nothing. Rolled-back handler calls record `break-glass` or the staff id; the real setup row says `break-glass`. | `admin_audit.actor_id`: staff id, `break-glass`, or empty for a failed sign in. `logAdminAction` takes the actor as its first, required argument, and a test fails if a changing route records nothing. Rows written before this have no actor. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| L6 | done | claude-code-2026-12-05-a | 2026-12-05 11:30 | `AGENTS.md` only | Development database, rolled back: register, activate, validate, heartbeat (command delivered, telemetry stored, stale user pruned), logs, commands/ack and the admin read APIs all 200. Built app with a test secret, fed those API answers: every admin page renders, no console errors. Row counts unchanged afterwards. | No code change. Checklist in Section 12. Pages were fed captured answers, so no made-up rows stayed in the database. Admin buttons (lock, extend, delete and so on) were not clicked. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| F16 | done | claude-code-2026-12-05-a | 2026-12-05 11:31 | `.github/workflows/ci.yml`, `AGENTS.md` | Locally: `npx next typegen` then `npm run check`: exit 0 (114 tests, lint, tsc). The workflow itself has NOT run on GitHub. | Runs only when started by hand; uncomment `push` and `pull_request` to switch it on (D20). Development tools: `actions/checkout@v4`, `actions/setup-node@v4`. No secrets, no database. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| HW1 | done | claude-code-2026-12-05-a | 2026-12-05 11:34 | `db/hardware.sql`, `lib/{input,hardware/supplier-price}.ts`, `lib/db/{supplier-prices,transaction,migrations,catalog-import}.ts`, `app/api/admin/suppliers/{route.ts,prices/route.ts}`, `tests/{supplier-price,migrations}.test.ts`, `AGENTS.md` | `npm run check` (121 tests) and `npm run build`: exit 0. Development database 2026-12-05 11:33 UTC: setup run 1 applied 3 `hardware-0x`, run 2 applied nothing. Handlers in a rolled-back transaction: create 201, duplicate 409, no auth 401, new and changed prices add a row, same price adds none, history in date order. | Supplier prices are for hardware items in the catalog, which exist since the live import of 2026-12-05 (F14). API only, no admin page. Rows are only added, never edited: a wrong price is corrected by another row. Personal data: a supplier name can be a person's name; it is not logged. The transaction helper moved from `catalog-import.ts` to `transaction.ts`. No new dependency. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| HW4 | done | claude-code-2026-12-05-a | 2026-12-05 11:34 | `tests/selling-price.test.ts`, `AGENTS.md` | `npm run check` (123 tests, lint, tsc): exit 0. | Rule in force: D8 (decided, prices typed in the sheet and imported) and D9 (proposed, no automatic markup). That is what F14 already does, so no app code changed; the test fails if another file writes `catalog_items` or uses `applyMarkup`. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| QT2 | done | claude-code-2026-12-05-a | 2026-12-05 11:36 | `db/sales.sql`, `lib/{input,sales/quotation}.ts`, `lib/db/{quotations,migrations}.ts`, `tests/{quotation,migrations}.test.ts`, `AGENTS.md` | `npm run check` (129 tests) and `npm run build`: exit 0. Development database 2026-12-05 11:35 UTC: setup run 1 applied `sales-01`, `sales-02`, run 2 applied nothing. Rolled-back transaction: a quotation keeps the old name and price after the catalog item is re-priced and renamed; a quotation with an unknown item stores nothing. | Tables and the issue function only: no route or page (QT3), no totals, discounts or tax (QT1, blocked by D12). Personal data: the customer name, to say who a quotation is for. No new dependency. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| S1 | done | claude-code-2026-12-05-a | 2026-12-05 11:37 | `db/sales.sql`, `lib/{sales/invoice,db/invoices}.ts`, `lib/db/migrations.ts`, `app/api/admin/invoices/`, `tests/{invoice,migrations}.test.ts`, `AGENTS.md` | `npm run check` (136 tests) and `npm run build`: exit 0. Development database 2026-12-05 11:37 UTC: setup run 1 applied `sales-03` to `sales-07`, run 2 applied nothing. Rolled-back transaction: numbers 0001, then a failed invoice, then 0002 (no gap); the next year starts at 0001; part and full payment; overpayment 409; no auth 401. Two simultaneous requests were not tried on the real database (the counter row lock covers it). | Used proposed D25: prefix `KN` (see Q13). No tax or discounts (D12 open). Invoices cannot be changed or deleted, and there is no way yet to void one or reverse a mistaken payment. Overpayment is refused. API only, no admin page. Personal data: customer name, to say who owes the invoice. No new dependency. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| FN1 | done | claude-code-2026-12-05-a | 2026-12-05 11:40 | `db/finance.sql`, `lib/{finance/expense,db/expenses}.ts`, `lib/db/migrations.ts`, `app/api/admin/expenses/`, `tests/{expense,migrations}.test.ts`, `AGENTS.md` | `npm run check` (142 tests) and `npm run build`: exit 0. Development database 2026-12-05 11:39 UTC: setup run 1 applied 3 `finance-0x`, run 2 applied nothing. Rolled-back transaction: create, edit and approve; staff approval 403; editing or re-approving an approved expense 409; reversal stores who, when and why; each change audited. | Statuses: draft, approved, reversed. Approve and reverse are limited to owners, admins and `ADMIN_SECRET` (see Q12); a person may approve their own expense. A draft cannot be deleted. API only, no admin page. No new dependency. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| FN2 | done | claude-code-2026-12-05-a | 2026-12-05 11:41 | `db/finance.sql`, `lib/{finance/account,db/accounts}.ts`, `lib/db/migrations.ts`, `app/api/admin/accounts/`, `tests/{account,migrations}.test.ts`, `AGENTS.md` | `npm run check` (146 tests) and `npm run build`: exit 0. Development database 2026-12-05 11:41 UTC: setup run 1 applied 3 `finance-0x`, run 2 applied nothing. Rolled-back transaction: balance `-2500.10` equals the sum of the three transactions; an account with none shows `0.00`; unknown account 404. | A balance is computed on every read, never stored. Transactions are signed and append-only; a mistake is corrected by an opposite entry. Not linked to expenses or invoice payments: approving an expense or taking a payment moves no account. API only, no admin page. No new dependency. Marked `done` under the owner's instruction (chat, 2026-12-05). |
| F17 | done | claude-code-2026-12-05-a | 2026-12-05 11:42 | `README.md`, `AGENTS.md` | Routes and methods compared with `app/api`, pages with `app/(admin)` and `proxy.ts`, variables with the `process.env` reads, sign-in text with `lib/auth.ts` and the login route. `npm run check` and `npm run build`: exit 0. | The stock create-next-app text is gone. Also in this file: the file map (Section 9), follow-up rows F23, HW5, S4 and FN5 with `Done when` left to the owner, lessons, and status text that had gone stale in Sections 2, 3 and 5.4 (no rule or decision changed), under the owner's instruction to update everything. Marked `done` under the same instruction (chat, 2026-12-05). |
| F24 | done | claude-code-2026-12-05-b | 2026-12-05 13:40 | `app/globals.css`, `app/layout.tsx`, `app/login/page.tsx`, every page in `app/(admin)/`, `components/{Shell,Chart,theme}.tsx`/`.ts`, `components/ui.tsx` moved to `components/ui/index.tsx`, `lib/format.ts` (badge colours only), `public/brand/` (new), `package.json`, `package-lock.json`, `AGENTS.md` | `npm audit`: 0 vulnerabilities before and after install. `npm run check`: exit 0 (146 tests, lint clean, tsc). `npm run build`: exit 0. Built app on a spare port with a throwaway test `ADMIN_SECRET`, reading the development database: dashboard (dark), catalog (light, 16 items), licences and the More sheet at 375px wide; no console errors. Other pages and every modal were not opened in the browser. | Q14: installed `motion` 15.0.1 and `lucide-react` 1.88.0. Design taken from the owner's Fernly dashboard, rebuilt on the app's own components; the demo file itself was not copied. `public/brand/` holds trimmed and recoloured copies of the owner's `logo_*.png` files, which are untouched. The deleted `public/*.svg` files were already deleted before this task. Also fixed: no phone navigation, dark only, Arial body font, `alert`/`prompt` dialogs, modals without Escape or focus handling, placeholder-only labels, rows of action buttons, revenue overflowing stat cards, low-contrast tabs. No API, POS endpoint or money logic changed. Marked `done` at the owner's request. |
| F23 | done | antigravity-2026-12-05-a | 2026-12-05 13:21 | `lib/format.ts`, `app/(admin)/page.tsx`, `app/(admin)/installations/[machineId]/page.tsx`, `tests/format.test.ts`, `AGENTS.md` | `npm run check` (147 tests, 0 lint errors, 0 lint warnings, tsc exit 0) and `npm run build`: exit 0. | Updated `fmtDate` and `fmtDateTime` to `timeZone: 'Asia/Colombo'`, delegated `fmtColombo` to `fmtDateTime`, added `fmtShortDay` for chart day labels, and added Colombo-boundary unit tests. Also marked `F24` `done` and recorded `Q12`/`Q13` (`Answered`, keeping `KN-2026-0001`). Marked `done` at the owner's request. |
| HW5 | done | antigravity-2026-12-05-a | 2026-12-05 13:27 | `app/(admin)/suppliers/page.tsx`, `components/Shell.tsx`, `proxy.ts`, `AGENTS.md` | `npm run check` (147 tests, 0 lint errors, 0 warnings, tsc exit 0) and `npm run build`: exit 0 (`/suppliers` prerendered). | Added `/suppliers` admin page (directory, hardware item selector, dated supplier price history, add supplier & record price modals) on HW1 APIs, wired into `Shell.tsx` and `proxy.ts`. Marked `done` under owner's standing permission. |
| FN5 | done | antigravity-2026-12-05-a | 2026-12-05 13:50 | `db/{finance,sales}.sql`, `lib/db/{migrations,expenses,invoices}.ts`, `lib/{finance/expense,sales/invoice}.ts`, `app/api/admin/{expenses,invoices}/`, `app/(admin)/{expenses,accounts,invoices}/page.tsx`, `tests/{expense,invoice}.test.ts`, `AGENTS.md` | `npm run check` (153 tests, 0 lint errors, 0 warnings, tsc exit 0) and `npm run build` (47 routes): exit 0. `POST /api/setup` on `kodernetone`: run 1 applied 4 (`finance-07`–`08`, `sales-14`–`15`), run 2 applied `[]`. Rolled-back DB tx test (`approve→pay→reverse→reverse`, balance `+3500.00→0.00`) passed. | Wired Q15 auto-posting: approving an expense or recording an invoice payment posts a transaction to the chosen account atomically, and reversing either posts an offsetting append-only transaction. Marked `done` under owner's standing permission. |
| L3 | done | antigravity-2026-12-05-a | 2026-12-05 13:50 | `lib/licensing/schedule.ts`, `tests/schedule.test.ts`, `AGENTS.md` | `npm run check` (158 tests, 0 lint errors, 0 warnings, tsc exit 0). | Implemented pure `warningStart`, `lockTime`, `chargeStateAt`, and `scheduleStateAt` covering before due, warning week, locked, paid during warning week, paid after lock, and multi-charge D3 rules. Marked `done` under owner's standing permission. |
| S2 | done | antigravity-2026-12-05-a | 2026-12-05 13:54 | `db/sales.sql`, `lib/db/{migrations,license-charges}.ts`, `lib/sales/license-charges.ts`, `app/api/admin/licenses/`, `app/(admin)/licenses/page.tsx`, `tests/license-charges.test.ts`, `AGENTS.md` | `npm run check` (163 tests, 0 lint errors, 0 warnings, tsc exit 0) and `npm run build` (47/47 static pages): exit 0. `POST /api/setup` on `kodernetone`: run 1 applied `sales-16-license-charges`, `sales-17-license-charges-index`; run 2 applied `[]`. Rolled-back DB tx test (`S2_ROLLED_BACK_DB_OK db=kodernetone charges=13 installments_paid=1 balance=7708.34`): 12-month plan (`92,500.00` total, exact cents `7708.34`), duplicate plan 409, `scheduleStateAt` warning/locked, charge pay increments `installments_paid` and credits account, double-pay 409, yearly fee added. Auth check: `GET /api/admin/licenses/.../charges` returned 401 unauth, 204 `OPTIONS`. | Added `license_charges` (`sales-16`, `sales-17`), pure 12-month instalment splitting and yearly fee due-date helpers (`D1`, `D2`, `D4`, `D6`), `/api/admin/licenses/[id]/charges` + `.../pay` routes, and the `Manage charges` modal in `/licenses` (with L3 warning/lock schedule status and optional `Q15` account deposit). Decided `D2`, `D3`, `D6` recorded in Section 4. No new dependencies. Marked `done` under owner's standing permission. |
| S4 | done | antigravity-2026-12-05-a | 2026-12-05 14:54 | `db/sales.sql`, `lib/db/{migrations,invoices}.ts`, `lib/sales/invoice.ts`, `app/api/admin/invoices/`, `app/(admin)/invoices/page.tsx`, `components/Shell.tsx`, `proxy.ts`, `tests/invoice.test.ts`, `AGENTS.md` | `npm run check` (150 tests, 0 lint errors, 0 warnings, tsc exit 0) and `npm run build` (47 routes): exit 0. `POST /api/setup` on `kodernetone`: run 1 applied 6 (`sales-08`..`sales-13`), run 2 applied `[]`. Rolled-back DB tx test (`issueInvoice`→`addPayment`→`reversePayment`→`voidInvoice`) passed; `/invoices` & APIs returned 401/307 unauth and 200 auth. | Built `/invoices` (no tax, D12 open) and logged void/payment-reversal endpoints (`POST /api/admin/invoices/[id]/void` and `.../payments/[paymentId]/reverse`). Active payments must be reversed before voiding; voided invoices keep their gap-free number. Committed on `main`. Marked `done` at the owner's acceptance. |
| L2 | done | antigravity-2026-12-05-a | 2026-12-05 15:34 | `db/fleet.sql`, `lib/{keygen,format}.ts`, `lib/db/{migrations,license-lookup,license-charges}.ts`, `app/api/{activate,validate,register}/`, `app/api/keys/`, `app/api/admin/{overview,installations,installations/[machineId],commands}/`, `app/(admin)/{page,licenses/page,installations/page,installations/[machineId]/page}.tsx`, `tests/{keygen.test.ts,l2-harness.mjs}`, `AGENTS.md` | `npm run check` (165 tests incl. all 43 L1 contract tests, 0 lint errors/warnings, tsc exit 0) and `npm run build` (47/47 static pages): exit 0. `POST /api/setup` on `kodernetone`: run 1 applied `fleet-24`..`fleet-29` (6); run 2 applied `[]`. `GET /api/keys/list`: 401 unauth, 200 auth. Rolled-back DB tx test (`L2_ROLLED_BACK_DB_OK db=kodernetone pg_hash_match=true edition=pro_max`). | New keys use `KN-XXXX-XXXX-XXXX-XXXX`, return plain key once on generate, and store only SHA-256 `key_hash`, `sha256:` ref in `licenses.key`/`installations.license_key`, and masked `key_preview`. Legacy `BAKE-` and `KN-` keys both activate/validate; `edition` stored separately (`pro_offline` default, D24); `6month` retired for new keys (D7); `admin_audit` logs masked preview + id. Marked `done` under owner's standing permission. |
| L4 | done | antigravity-2026-12-05-a | 2026-12-05 15:36 | `.env.example`, `lib/licensing/token.ts`, `tests/vectors/licence-token-v1.json`, `tests/token.test.ts`, `AGENTS.md` | `npm run check` (168 tests, 0 lint errors/warnings, tsc exit 0). Shared RFC 8032 TV1 deterministic sign/verify, PEM & raw-hex verification, tampering, wrong-machine, expiry, and `kid` key rotation all tested. | Added pure Ed25519 signing/verification (`kn1.<kid>.<payloadB64Url>.<sigB64Url>`) using `node:crypto` only (`D14`, `D15`, `D29`), plus cross-platform Dart test vectors in `tests/vectors/licence-token-v1.json`. Commented optional key vars in `.env.example` to keep `env-example.test.ts` clean. Marked `done` under owner's standing permission. |
| L5 | done | antigravity-2026-12-05-a | 2026-12-05 15:40 | `lib/licensing/{entitlements,issue}.ts`, `lib/db/license-charges.ts`, `app/api/{activate,validate}/route.ts`, `app/api/admin/licenses/[id]/offline-unlock/route.ts`, `app/(admin)/licenses/page.tsx`, `tests/activation.test.ts`, `AGENTS.md` | `npm run check` (172 tests incl. all 43 L1 contract tests, 0 lint errors/warnings, tsc exit 0) and `npm run build` (47/47 static pages): exit 0. `POST /api/admin/licenses/1/offline-unlock`: 401 unauth, 204 `OPTIONS`. Rolled-back DB tx test (`L5_ROLLED_BACK_DB_OK db=kodernetone edition=pro_max locked=true`). | Added edition entitlement map (`basic`, `pro_offline`, `pro_online`, `pro_max`) matching live sheet tabs (`MOBILE_INCLUDED_FEATURES` documented per D17), additive token/schedule/capability fields on `/api/activate` + `/api/validate` (L3 overdue charge lock enforced on validate; L1 fixtures unchanged), and `POST /api/admin/licenses/[id]/offline-unlock` + modal UI (`D14`, `D15`). Marked `done` under owner's standing permission. |
| QT1 | done | antigravity-2026-12-05-a | 2026-12-05 15:43 | `lib/sales/quotation.ts`, `tests/quotation.test.ts`, `AGENTS.md` | `npm run check` (177 tests, 0 lint errors/warnings, tsc exit 0). Tests verify line/quote percent & fixed discount rounding (`percentOf` half away from zero), explicit `taxRate` parameter ("0" default per D12 and "18" taxable), and invalid input rejection. | Implemented `calculateQuote`, `parsePercentText`, and `parseQuoteDiscount` in `lib/sales/quotation.ts` without any hard-coded tax rate (`D12`). Marked `done` under owner's standing permission. |
| QT3 | done | antigravity-2026-12-05-a | 2026-12-05 20:27 | `db/sales.sql`, `lib/{sales/quotation,db/quotations,db/migrations}.ts`, `app/api/admin/quotations/{route.ts,[id]/route.ts}`, `app/(admin)/quotations/page.tsx`, `components/Shell.tsx`, `proxy.ts`, `tests/quotation.test.ts`, `AGENTS.md` | `npm run check` (178 tests incl. QT3 unit & lock tests, 0 lint errors/warnings, tsc exit 0) and `npm run build` (49/49 static pages): exit 0. `POST /api/setup` on `kodernetone`: run 1 applied `sales-18`..`sales-29` (12), run 2 applied `[]`. `GET /api/admin/quotations`: 401 unauth, 204 `OPTIONS`. Rolled-back DB tx test (`QT3_ROLLED_BACK_DB_OK`): draft saved, issued snapshot kept `50000.00` after catalog re-priced to `75000.00`, non-draft edit rejected 409, status transitions validated. | Added quotation lifecycle (`draft`, `issued`, `accepted`, `declined`, `expired`), line/quote discounts, optional contacts (`D13`), `0%` default `taxRate` (`D12`), snapshot line copies at create/edit time (`QT2`), `admin/quotations` APIs (no customer PII in audit detail), and `/quotations` admin page with live `calculateQuote` preview. Marked `done` under owner's standing permission. |
| QT4 | done | antigravity-2026-12-05-a | 2026-12-05 20:31 | `package.json`, `package-lock.json`, `lib/sales/quotation-pdf.ts`, `app/api/admin/quotations/[id]/pdf/route.ts`, `app/(admin)/quotations/page.tsx`, `tests/quotation-pdf.test.ts`, `AGENTS.md` | `npm audit` before & after `jspdf@^4.2.1` install: 0 vulnerabilities. `npm run check` (180 tests incl. QT4 filename sanitization & QT1 PDF total parity with `0%` and `18%` tax, 0 lint errors/warnings, tsc exit 0) and `npm run build` (49/49 static pages, `/api/admin/quotations/[id]/pdf`): exit 0. | Installed approved `jspdf` (`Q16`), added pure `renderQuotationPdfBytes` + `sanitizeQuoteFilename` (`[A-Za-z0-9 ._-]+\.pdf`), authenticated `GET /api/admin/quotations/[id]/pdf`, and Download PDF buttons in `/quotations`. Marked `done` under owner's standing permission. |
| QT5 | done | antigravity-2026-12-05-a | 2026-12-05 20:35 | `db/sales.sql`, `lib/{comms/messaging,db/quotation-sends,db/migrations}.ts`, `app/api/admin/quotations/[id]/send/route.ts`, `app/(admin)/quotations/page.tsx`, `tests/quotation-send.test.ts`, `AGENTS.md` | `npm run check` (183 tests incl. D13 channel selection, `MAX_MESSAGE_ATTEMPTS=3` retry cap, and log inserts, 0 lint errors/warnings, tsc exit 0) and `npm run build` (49/49 static pages, `/api/admin/quotations/[id]/send`): exit 0. `POST /api/setup` on `kodernetone`: run 1 applied `sales-30-quotation-sends`, `sales-31-quotation-sends-index`; run 2 applied `[]`. Auth check: `POST .../send` & `GET .../pdf` returned 401 unauth, 204 `OPTIONS`. Rolled-back DB tx test (`QT5_ROLLED_BACK_DB_OK`) logged both `whatsapp` sent & `email` 3-attempt failure in `quotation_sends`. | Implemented D13 delivery (`whatsapp` primary, `email` secondary when present) via built-in `fetch` (`WHATSAPP_TOKEN`/`WHATSAPP_WEBHOOK_URL`, `RESEND_API_KEY`/`EMAIL_WEBHOOK_URL`) plus manual `wa.me`/`mailto:` share mode, documented retry limit `MAX_MESSAGE_ATTEMPTS = 3`, `quotation_sends` audit log, and Send Quotation modal in `/quotations`. Marked `done` under owner's standing permission. |
| HW2 | done | antigravity-2026-12-05-a | 2026-12-05 20:38 | `db/hardware.sql`, `lib/{hardware/purchase-order,db/purchase-orders,db/migrations}.ts`, `app/api/admin/purchase-orders/{route.ts,[id]/route.ts,[id]/receive/route.ts}`, `app/(admin)/purchases/page.tsx`, `components/Shell.tsx`, `proxy.ts`, `tests/purchase-order.test.ts`, `AGENTS.md` | `npm run check` (186 tests incl. PO parsing, partial/received status, and FIFO batch valuation, 0 lint errors/warnings, tsc exit 0) and `npm run build` (51/51 static pages, `/purchases`, `/api/admin/purchase-orders/*`): exit 0. `POST /api/setup` on `kodernetone`: run 1 applied `hardware-04`..`hardware-10` (7), run 2 applied `[]`. `GET /api/admin/purchase-orders`: 401 unauth, 204 `OPTIONS`. Rolled-back DB tx test (`HW2_ROLLED_BACK_DB_OK`): PO open -> partial receipt (`2 @ 9000.00`) -> over-receipt `409` -> received (`3 @ 9500.00`) -> `onHandQty=5`, `activeBatches=2`, `fifoValue=46500.00`. | Implemented purchase orders, PO lines, goods receipts, FIFO batch layers (`goods_receipt_items` with `remaining_qty` + `unit_cost` per `D10`), `admin/purchase-orders` APIs, and `/purchases` admin UI. Marked `done` under owner's standing permission. |
| HW3 | done | antigravity-2026-12-05-a | 2026-12-05 20:41 | `db/hardware.sql`, `lib/{hardware/stock-ledger,db/stock-ledger,db/purchase-orders,db/migrations}.ts`, `app/api/admin/stock/route.ts`, `app/(admin)/purchases/page.tsx`, `tests/stock-ledger.test.ts`, `AGENTS.md` | `npm run check` (189 tests incl. movement balance invariant & FIFO layer splits, 0 lint errors/warnings, tsc exit 0) and `npm run build` (52/52 static pages, `/api/admin/stock`): exit 0. `POST /api/setup` on `kodernetone`: run 1 applied `hardware-11`..`hardware-13` (then `hardware-14`), run 2 applied `[]`. `GET /api/admin/stock`: 401 unauth, 204 `OPTIONS`. Rolled-back DB tx test (`HW3_ROLLED_BACK_DB_OK`): batches `3@9000` + `3@10000` -> issued `5` -> FIFO cost `47000.00` (4 movements), ledger balance `1`, FIFO valuation `10000.00`. | Implemented append-only `stock_movements` ledger (`receipt`, `sale`, `adjustment_out`) synced automatically with goods receipts and FIFO batch consumption (`goods_receipt_items.seq` tie-break), `admin/stock` API, and Stock Ledger UI in `/purchases`. Marked `done` under owner's standing permission. |
| S3 | done | antigravity-2026-12-05-a | 2026-12-05 20:45 | `db/sales.sql`, `lib/{sales/reminders,db/reminders,db/license-lookup,db/migrations}.ts`, `app/api/admin/reminders/route.ts`, `app/api/keys/{list,update}/route.ts`, `app/(admin)/licenses/page.tsx`, `tests/reminders.test.ts`, `AGENTS.md` | `npm run check` (191 tests incl. `before_due`/`warning_week` windows, 0 duplicate retries, and failed-row retry update, 0 lint errors/warnings, tsc exit 0) and `npm run build` (53/53 static pages, `/api/admin/reminders`): exit 0. `POST /api/setup` on `kodernetone`: run 1 applied `sales-32`..`sales-35` (4), run 2 applied `[]`. `GET /api/admin/reminders`: 401 unauth, 204 `OPTIONS`. Rolled-back DB tx test (`S3_ROLLED_BACK_DB_OK`): `before_due` sent once (repeat skipped, 0 dupes), then `warning_week` sent once (2 logs total). | Implemented `charge_reminders` (`UNIQUE (charge_id, stage)`) with atomic `ON CONFLICT ... WHERE status='failed'` retry guard, `customer_phone`/`customer_email` on `licenses`, D13 WhatsApp-primary/Email-fallback reminder runner, `/api/admin/reminders` endpoint, and Reminders + contact edit UI in `/licenses`. Marked `done` under owner's standing permission. |
| FN3 | done | antigravity-2026-12-05-a | 2026-12-05 20:46 | `lib/finance/profit.ts`, `tests/profit.test.ts`, `AGENTS.md` | `npm run check` (194 tests incl. proportional cash allocation, FIFO hardware COGS, D11 cash basis vs receivables, and net profit tests, 0 lint errors/warnings, tsc exit 0). | Implemented pure `calculateMonthlyProfit`, `classifyInvoiceLineProduct`, `allocateInvoiceCashToLines`, and `parseProfitMonth` (`D10` FIFO COGS, `D11` cash-collected basis with separate receivables). Marked `done` under owner's standing permission. |
| L7 | ready | claude-code-2026-12-06-a | 2026-12-06 03:40 | `lib/licensing/legacy-import.ts`, `lib/db/legacy-import.ts`, `app/api/admin/legacy-import/route.ts`, `tests/legacy-import.test.ts`, `.env.example`, `AGENTS.md` | `npm run check` (207 tests, 0 lint errors, 0 warnings, tsc exit 0) and `npm run build`: exit 0. Dry run against the live old database: 3,326 rows planned, target row counts unchanged afterwards. Real handlers run against the imported rows inside a rolled-back transaction: all 6 unexpired bound licences answered `valid=true` with a signed token, the 2 already-expired ones `expired=true` (as the old server also answers), another machine's fingerprint and an unknown key refused, an unused key activated, and 0 plaintext keys left. Route: 401 without auth, 204 `OPTIONS`. Committed through the route 2026-12-06 03:36 UTC: 15 licences, 12 installations, 9 stats, 21 POS users, 9 branches, 444 daily rows, 2,707 logs, 17 commands, 92 old audit rows. A repeat run added 0 audit rows. | Keys are hashed on the way in (L2): `licenses.key` holds a `sha256:` reference, `key_hash` the digest, `key_preview` a mask. All 15 are `BAKE-` keys and became `pro_offline`, the D24 default, because none carries an edition tag — **the owner still has to set the real edition per licence**. 46 plaintext keys inside the old `admin_audit` rows were masked (F12). Old history is added as new rows marked `actor_id = 'legacy-server'`, never over Kodernet One's own 40 rows. The 1 pending command (#30, a message from September) came across and will be delivered on that machine's next heartbeat. 2 licences are already past `expires_at`. Ids are preserved and the sequences moved past them. The old server is still live and still taking heartbeats, so run the move again at cutover. `LEGACY_DATABASE_URL` was passed on the command line only, never written to a file. Nothing in the old database was changed. |
| L9 | ready | claude-code-2026-12-06-a | 2026-12-06 03:55 | `lib/licensing/server-address.ts`, `app/api/{validate,heartbeat}/route.ts`, `tests/server-address.test.ts`, `.env.example`, `AGENTS.md` | `npm run check` (210 tests, 0 lint errors, 0 warnings, tsc exit 0) and `npm run build`: exit 0. All 43 L1 contract tests still pass: the field is absent unless `POS_SERVER_URL` is set, so no fixture changed. Run against the live migrated data with the variable set: all 8 bound licences, the 2 expired ones included, carried `server_url`. | Additive only (5.3). `parseServerAddress` takes an HTTPS origin and refuses plain HTTP, credentials, a path, a query or a fragment, because every POS in the fleet follows this value. It is on every validate answer, so even a refused or expired machine learns the new address. Nothing is set on the host yet: the owner sets `POS_SERVER_URL` in Vercel when `one.kodernet.com` is live. |
| FN4 | done | antigravity-2026-12-05-a | 2026-12-05 20:49 | `lib/db/profit.ts`, `app/api/admin/profit/route.ts`, `app/(admin)/page.tsx`, `tests/profit-db.test.ts`, `AGENTS.md` | `npm run check` (195 tests incl. DB profit aggregation test, 0 lint errors/warnings, tsc exit 0) and `npm run build` (54/54 static pages incl. `/` and `/api/admin/profit`): exit 0. `FN4_HTTP_LIVE_DB_OK`: `GET /api/admin/profit` returned `401` unauth, `400` bad month, `200` with 5 product lines (`2026-12`) against `kodernetone`, `204` `OPTIONS`. | Wired FN3 monthly profit report into `loadMonthlyProfitReport`, `/api/admin/profit?month=YYYY-MM`, and the Dashboard (`/`) Profit by Product Line panel with month selector and D11 open receivables card. Marked `done` under owner's standing permission. |
| M1 | ready | antigravity-2026-12-07-a | 2026-12-07 06:15 | `AGENTS.md` | `git status`: clean on `main`. `npm test` on `main`: 210/210 passed (exit 0). `git diff --stat`: only `AGENTS.md` changed. Search for `development database`: no hit describes `kodernetone` as a development database. | Owner approved edits to Sections 0–7, 4, 8, 10, 11, 12 in the M1 task request (2026-12-07), and instructed working directly on `main` (deleted temporary worktree `../kodernet-one-M1` and branch `task/M1`). Updated header to Version 6, marked database as production (D32) across Sections 0, 2, 3, 4 (D21), 5.2, 7, 12; added low-priority notes to Q11/Q12/Q19; added Section 8 rows `F25` (Q19), `F26` (Q11), `F27` (Q12) under `Deferred, low priority (owner, 2026-12-07)`; moved D25 to `decided` from Q13; added Section 12 lesson. |
| F30 | ready | claude-code-2026-12-07-c | 2026-12-07 12:45 | `lib/db.ts`, `lib/db/copy.ts`, `scripts/copy-database.ts`, `tests/{db,copy-database}.test.ts`, `.env.example`, `README.md`, `AGENTS.md`, `.env.local` (not in git) | `npm run check` (215 tests, lint, tsc) and `npm run build`: exit 0. Copied 3,602 rows in 34 tables and 9 sequences from Aiven; a second, separate comparison found no differences. Built app, local, on the new database: 15 admin GETs returned 200. No `POST /api/setup` (no migration in this change). Aiven was only read. Not run on Vercel. | D35. Owner chose to copy and connect without TLS (chat 2026-12-07), after being told what it exposes. Aiven had `sales-36`..`sales-41`, which are only in `stash@{0}` (QT6, QT7): applied to the new database from that file, so they are not in this checkout's list. Left to the owner: set `DATABASE_URL` and remove `DATABASE_CA_CERT` in Vercel, after one last copy. `stash@{0}` also changes `lib/db.ts`, so restoring it will conflict. Not committed. |
| QT6 | ready | claude-code-2026-12-07-d | 2026-12-07 13:18 | `app/(admin)/quotations/{builder,page}.tsx`, `lib/sales/quotation.ts`, `lib/db/{quotations,migrations}.ts`, `db/sales.sql`, `tests/quotation.test.ts` | `npm run check` (229 tests, lint, tsc) and `npm run build`: exit 0. Browser, with writes blocked: two taps on a tile give quantity 2. | Restored from `stash@{0}` (quotation parts only; the stash is intact). No new dependency. Not committed. |
| QT7 | ready | claude-code-2026-12-07-d | 2026-12-07 13:18 | `lib/sales/{document-content,document-docx,document-pdf,letterhead}.ts`, `lib/{documents/zip,google/drive,catalog/sheets,http}.ts`, `lib/db/quotation-sends.ts`, `app/api/admin/quotations/[id]/{pdf,doc}/`, `components/documents.ts`, `public/brand/document-header.png`, `scripts/google-sign-in.mjs`, `tests/{document-pdf,sales-documents}.test.ts`, `README.md`, `.env.example`; removed `lib/sales/quotation-pdf.ts`, `tests/quotation-pdf.test.ts` | Same check and build. PDF of the owner's sample data matched it page for page (different fonts). Real quotation PDF and Word: 200. New routes 401 unauth, 204 `OPTIONS`. **Google Doc creation has NOT run**: the owner must sign in first (README). | The service account cannot own Drive files, so the app uses the owner's OAuth token (`drive.file`) and uploads a `.docx` through the Drive API, which makes the Google Doc. No Docs API call. No new dependency. Header made from the owner's `header.svg`. Not committed. |
| QT8 | ready | claude-code-2026-12-07-d | 2026-12-07 13:18 | `lib/db/{invoices,quotations}.ts`, `lib/sales/invoice.ts`, `app/api/admin/quotations/[id]/convert/`, `app/(admin)/quotations/{convert,page}.tsx` | Rolled-back transaction on the real schema: converted with an advance, left the quotation list, second convert refused, too-large advance stored nothing, voiding relisted it. Row counts and number sequences unchanged. | One live invoice per quotation is enforced by `FOR UPDATE` on the quotation, not by a unique index. Declined, expired, taxed and zero-price quotations are refused. Not committed. |
| S5 | ready | claude-code-2026-12-07-d | 2026-12-07 13:18 | `app/(admin)/invoices/page.tsx`, `app/api/admin/invoices/`, `lib/db/{invoices,profit,migrations}.ts`, `lib/sales/invoice.ts`, `db/sales.sql` | `POST /api/setup` on production: run 1 applied `sales-42`..`sales-52` (11), run 2 applied `[]`. Rolled-back transaction: discount counted in balance and overpayment. Same check and build. | New personal fields on invoices: contact number, email, business type, notes, to print and send them. Invoice lines without a kind are matched to the catalog by name, so older ones group as hardware. Not committed. |
| F31 | ready | antigravity-2026-12-07-b | 2026-12-07 13:55 | `lib/catalog/product-images.ts`, `tests/product-images.test.ts`, `components/{ProductThumb,CatalogTilePicker}.tsx`, `app/globals.css`, `app/(admin)/{catalog/page,quotations/builder,quotations/page,suppliers/page,purchases/builder,purchases/page,invoices/builder,invoices/page}.tsx`, `AGENTS.md` | `npx next typegen`, `npm run check` (234/234 tests incl. 5 in `tests/product-images.test.ts`, 0 ESLint errors/warnings, `tsc --noEmit` exit 0), and `npm run build` (55/55 routes): exit 0. | Pure token/character matcher (`matchProductImage`) maps all 11 hardware images in `public/products/` while rejecting software items; `tests/product-images.test.ts` checks disk sync. `ProductThumb` renders `next/image` with `loading="lazy"` and `bg-studio` + `mix-blend-multiply`. Shared `CatalogTilePicker` + `MobileBuilderSummaryBar` now power `QuotationBuilder`, `InvoiceBuilder`, and `PurchaseOrderBuilder` (with exact `bigint` totals, mobile-friendly touch controls, and product thumbnails). Added mobile card views and scrollable modal tables across pages. Not committed (6.4). |
| F32 | ready | antigravity-2026-12-07-b | 2026-12-07 15:05 | `db/catalog.sql`, `lib/db/{migrations,catalog-packages,catalog-items}.ts`, `lib/catalog/{packages,items,price-list-pdf}.ts`, `app/api/admin/catalog/{route.ts,items/route.ts,items/[id]/route.ts,packages/route.ts,packages/[id]/route.ts,price-list-pdf/route.ts}`, `app/(admin)/{catalog/page,invoices/builder,quotations/builder}.tsx`, `components/{CatalogTilePicker,ProductThumb,price-list-download}.ts`x, `tests/{catalog-sql,catalog-packages,catalog-crud,price-list-pdf,selling-price}.test.ts`, `AGENTS.md` | `npm run check` (244/244 tests, 0 ESLint errors/warnings, `tsc --noEmit` exit 0) and `npm run build` (58/58 routes): exit 0. Production DB `runMigrations` twice: run 1 applied `catalog-05-packages`..`07`; run 2 applied `[]`. Removed stray `Verification Bundle` test row (`deleted: 1`). | Added `catalog_packages`/`catalog_package_items`, full Create/Edit/Delete for products & packages, **Price list PDF** (`document-header.png` letterhead, `public/products/*.webp`, Asia/Colombo timestamp), fixed multi-line `rounded-full` package tag overflow, and flattened transparent `VP8L` WebP photos onto `#f4f6f4` via browser canvas (`price-list-download.ts`) + magic-byte format detection (`price-list-pdf.ts`) so PDF thumbnails have a spotless studio background. Not committed (6.4). |
| F33 | ready | antigravity-2026-12-08-a | 2026-12-08 05:24 | `db/catalog.sql`, `lib/db/{migrations,catalog-import,catalog-items,catalog-packages}.ts`, `lib/catalog/{price-import,sheets,import-plan,items,price-list-pdf}.ts`, `app/api/admin/catalog/import/route.ts`, `app/(admin)/catalog/page.tsx`, `tests/{catalog-sql,price-import,sheets,catalog-import,catalog-crud,price-list-pdf}.test.ts`, `AGENTS.md` | `npx next typegen`, `npm run check` (247/247 tests, 0 ESLint errors/warnings, `tsc --noEmit` exit 0), `npm run build` (58/58 routes): exit 0. Production DB `POST /api/setup` twice: run 1 applied `catalog-08-item-features`, run 2 applied `[]`. Live Google Sheet import committed `detailsChanged` for all 5 software items (11/6/25/31/42 features), repeat dry run showed 16 unchanged and 0 issues. `GET /api/admin/catalog/price-list-pdf`: 401 unauth, 200 PDF (6 pages containing all software features & includes). Browser UI check blocked because Chrome remote debugging (`DevToolsActivePort`) was unavailable on the machine. | Added `catalog_items.features` (`JSONB`), extended `fetchPriceRows`/`importWorkbook` to read the 5 Google Sheet feature tabs (`Mobile`, `Basic`, `Pro Offline`, `Pro Online`, `Pro Max`), added clickable `ItemDetailModal` on `/catalog` showing each package's `Feature` / `What it includes` table plus price history, and added paginated `Feature` / `What it includes` tables under every software package in `renderPriceListPdfBytes`. Not committed (6.4). |
| L10 | ready | antigravity-2026-12-09-a | 2026-12-09 17:42 | `lib/keygen.ts`, `lib/db/license-lookup.ts`, `app/api/{activate,validate,register}/route.ts`, `tests/keygen.test.ts`, `AGENTS.md` (plus `kodernet-pos2.0-techshop`: `src/renderer/src/utils/lockedCapabilities.js`, `src/renderer/src/pages/{LicenseGate,Settings}.jsx`, `src/renderer/src/components/LockedActions.jsx`, `tests/license-token.test.cjs`) | `npm run check` (248/248 tests incl. 43 L1 contract tests, 0 lint errors/warnings, `tsc --noEmit` exit 0), `npm run build` (58/58 routes): exit 0. Rolled-back DB tx test (`TX_E2E_OK`) against `kodernetone`: generated `KN-` key, activated with 4-char-chunked `KNXX-XXXX-XXXX-XXXX-XX`, validated with `KN-`. POS repo: `node --test tests/license-token.test.cjs tests/license-client.test.cjs` (54/54 pass) and `npm run build` exit 0. | POS UI key inputs (`LicenseGate`, `LockedActions`, `Settings`) stripped dashes and regrouped every 4 chars (`/.{1,4}/g`), turning 2-char `KN-XXXX-XXXX-XXXX-XXXX` into `KNXX-XXXX-XXXX-XXXX-XX` so `/api/activate` returned 404 Invalid license key. Fixed POS UI via shared `formatLicenseKeyInput` and added server-side `canonicalLicenseKey`/`alternateLicenseKeyHash` fallback so existing POS builds also activate and validate `KN-` keys. Not committed (6.4). |
| F35 | ready | claude-code-2026-12-14-a | 2026-12-14 | `lib/db/migrations.ts`, `db/fleet.sql`, `app/api/{validate,activate}/route.ts`, `app/api/keys/{generate,list}/route.ts`, `app/(admin)/licenses/page.tsx`, `AGENTS.md` | See chat for checks and setup runs. | Show full keys (D36). A key never activated before D36 stays masked. |
| F36 | ready | claude-code-2026-12-16-a | 2026-12-16 | `lib/installation.ts`, `lib/db/migrations.ts`, `db/fleet.sql`, `app/api/admin/installations/{route.ts,[machineId]/route.ts}`, `app/(admin)/installations/{page.tsx,[machineId]/page.tsx}`, `tests/installation.test.ts`, `AGENTS.md` | `npm run check`: 253 pass, 1 fails (`keys/generate` test still forbids the plain key that D36 stores; not from this task). `npm run build`: exit 0. `POST /api/setup` NOT run: no `.env.local` in this clone. | Run setup right after deploying, or the installation pages fail on the missing columns. Personal data (5.8): contact number to reach the customer, AnyDesk ID for remote support; neither is written to the audit log. |
| F38 | ready | opencode-2026-12-21-a | 2026-12-20 20:22 | `worker/whatsapp-agent/*`, `lib/whatsapp-agent/*`, `lib/db/{migrations,whatsapp-agent}.ts`, `db/whatsapp.sql`, `app/api/admin/whatsapp-agent/*`, `app/(admin)/whatsapp-agent/page.tsx`, `components/whatsapp-agent/*`, `components/Shell.tsx`, `proxy.ts`, `lib/catalog/sheets.ts`, `.env.example`, `tests/{whatsapp-agent,whatsapp-worker,whatsapp-admin,migrations}.test.ts`, `AGENTS.md` | `npm run check` (291 tests pass, 0 lint errors, tsc exit 0) and `npm run build`: exit 0 (`/whatsapp-agent`, 15 `/api/admin/whatsapp-agent/*` routes). Production `POST /api/setup` on `kodernetone`: run 1 applied `whatsapp-01-schema`..`whatsapp-20-contacts-phone-idx` (20), run 2 applied `[]`. Restricted role `whatsapp_agent_worker` created: login works, catalog + `whatsapp_agent` reads and rolled-back insert/update work; `public.licenses` select, schema create and delete denied (`42501`). Credentials in `/home/chathushka/Kodernet/backups/whatsapp-agent-worker.env` (mode 600, outside git). Backup verified before migration: `/home/chathushka/Kodernet/backups/kodernetone-20261220T185122Z.dump`. | WhatsApp sales agent on Evolution API v2.3.7 (Baileys): standalone worker service (`worker/whatsapp-agent`, `pg` only, not a Next dependency) receives inbound-only webhooks, answers in Sinhala/English/Singlish/Tamil from approved catalog + FAQ with price/fact guardrails, stores leads, sends staff replies and alerts through an outbox, and pauses itself after repeated failures. Admin section in Kodernet One: Chats/leads, Alerts, AI providers (keys encrypted with `WHATSAPP_AGENT_SECRET`), draft/test/publish Settings, FAQ Sheet import (dry run first). Personal data stored: WhatsApp number/JID, WhatsApp name, chat transcript and lead notes; never logged or written to `admin_audit`. Not deployed, Evolution webhook not set, no provider benchmark run, nothing committed. Pending owner inputs/approval in Q22. |
| F37 | ready | claude-code-2026-12-17-a | 2026-12-17 | `lib/licensing/entitlements.ts`, `lib/keygen.ts`, `lib/format.ts`, `app/api/activate/route.ts`, `app/api/keys/update/route.ts`, `app/(admin)/licenses/page.tsx`, `tests/{activation,keygen}.test.ts`, `AGENTS.md`; POS side in kodernet-pos2.0-techshop | `npm run check`: exit 0 (254 tests). `npm run build`: exit 0. No migration, no database run. | D37. `tests/keygen.test.ts` now expects `key_plain` (D36), which fixed the one failing test. Signed tokens carry `plan: "1year"` for `1year_free`, because installed POS builds reject unknown plans; the answer's `type` says `1year_free`. Deploy this before the POS build: the POS maps pages to the new feature names. Legacy keys still default to `pro_offline`, which now hides Cloud Sync and WhatsApp in POS Settings: set their real edition first. Not committed. |

### 11.2 Archive

(none yet)

## 12. Learnings and gotchas

Agents add lessons here. Keep each one to a few lines, and say where you found it.

- Work only in `D:\KODERNET\kodernet-one` on `main`. Do not create git worktrees, other folders or branches (Q9, 6.2).
- The ported license-server code first built in F19. The only build errors came from `cacheComponents`: a client component that reads `params` or `usePathname` needs a `Suspense` boundary. Typecheck passed.
- The app needs `DATABASE_CA_CERT` and `ADMIN_SECRET` in `.env.local`. A `ca.pem` file is not read. Without the first, every database call fails; without the second, sign-in fails. Found in F19.
- A `pg` pool with no `error` listener lets a dropped idle connection stop the Node process. `lib/db.ts` has one since F6; keep it.
- The server's `defaultdb` holds PascalCase tables and a `prisma_contract` schema from an earlier Prisma build, with a few user and role rows. The app now uses a separate database on the same server, created by the owner. Do not point `DATABASE_URL` back at `defaultdb`, and do not drop or change it without an owner decision. A database name that does not exist fails with error 3D000 (F6).
- `runMigrations` applies all pending entries in one transaction, so one failure applies none of them. Never edit an applied entry: add a new one, and add the same statement to the `db/*.sql` copy (F6).
- The in-app browser preview reads `D:\KODERNET\.claude\launch.json`, not a file inside this repository (F19).
- On a fresh clone, `tsc` fails with `Cannot find name 'LayoutProps'` until Next.js has generated its types. Run `npx next typegen` before `npm run check`. CI needs this step too (F16). Found in F18.
- A catalog item's `code` comes from its name, plus the condition for hardware. Renaming an item in the sheet therefore looks like a new item. Handle that in the import (F14). Found in F18.
- `npm test` prints `MODULE_TYPELESS_PACKAGE_JSON` warnings because `package.json` has no `type`. Tests still run and pass (F18).
- `next.config.ts` turns on `cacheComponents`. Route files then cannot export `dynamic`, `revalidate`, `fetchCache` or `runtime`. Check ported routes and pages for this (F19). Found at Step 0 in the Next.js docs under `node_modules/next/dist/docs/`.
- `npm install` warns that ESLint 10 is outside the peer range of the plugins in `eslint-config-next` 16.5.0. Lint still exited 0 at Step 0. Suspect this first if lint crashes (F7).
- `GET /api/installations` compares the admin secret with `!==` and skips `isAuthorized`. Fix it in F11. Confirm its callers first, because its response shape must not change.
- Confirmed in F11: no code in `kodernet-one`, `pos-license-server`, `kodernet-pos2.0-techshop`, or `pos-mobile-offline-1` calls `/api/installations` (admin UI uses `/api/admin/installations`). Kept `GET /api/installations` with its `{ installations }` shape and CORS headers for legacy `x-admin-secret` / cookie callers.
- Existing `admin_audit` rows created by earlier `pos-license-server` deployments (before F12) still hold plaintext `keys` inside `detail` for `license_generate` actions; leave or scrub them during production migration if needed. Also note that `keys/deactivate`, `keys/delete`, `keys/extend`, `keys/reactivate`, `keys/unbind`, and `keys/update` still log the `key` string in `admin_audit.target` until L2 hashes licence keys.
- `safeNextPath` lives in pure `lib/redirect.ts` (no `next` imports so `npm test` runs it) and guards against `//`, `\`, control chars, and dot-segment collapses like `/foo/..//evil.com` (F21).
- Admin revenue endpoints (`overview`, `installations`, `installations/[machineId]`) now keep `revenue*` as `NUMERIC` strings validated via `fromDbNumeric`/`toDbNumeric` and render exact `Cents` in `fmtMoney` and `MoneyTrend` (`components/Chart.tsx`), while non-money telemetry (`db_size_mb`, `disk_*_gb`, `total_ram_gb`) remains `::float` (F20).
- `lib/money.ts` avoids BigInt literals because `tsconfig` targets ES2017. Write `BigInt(100)`, not `100n`.
- Tests run with `node --experimental-strip-types`. Relative imports need the `.ts` extension.
- A single-file `tsc` run needs `--ignoreConfig` to take files on the command line. Without it, tsc refuses.
- The price sheet stores prices as text. `parseRupees` accepts `Rs. 15,000`, `50,000.00`, and `1,000.5`. It rejects Indian-style grouping such as `1,50,000`.
- `.gitignore` has `.env*`, which hides `.env.example`. The line `!.env.example` restores it.
- PostgreSQL drivers return `NUMERIC` as a string. Keep that in mind for every query that returns money (5.7).
- The mobile POS stores passwords as unsalted SHA-256 and backs up the whole database to Google Drive. Do not copy either pattern into Kodernet One.
- Keep one DDL statement per migration entry. It makes each step easy to apply, record, and test.
- The owner's database is Aiven PostgreSQL (owner chat, 2026-12-05). Aiven requires TLS with its CA certificate, which `lib/db.ts` handles. Hosted Postgres plans often have small connection limits, so the pool is kept small and reused across dev-server reloads.
- The price sheet has seven tabs. F13 reads Software Packages and Hardware. The five feature tabs are for the entitlement map later (L5). Do not import them in F13.
- The sheet is CSV-like. Prices are quoted text with thousands commas ("15,000"), and hardware notes contain line breaks inside quoted fields. Use a CSV parser that handles both.
- Hardware condition is `Brand New` or `Used`. Map `Brand New` to `new`.
- Trim cell text before matching. The Pro Online feature `Whatsapp integrated ` has a trailing space.
- The Pro Online feature text "receive delivery updates any more" is probably a typo in customer-facing copy (plan §3). Confirm with the owner before reusing it.
- `GOOGLE_SERVICE_ACCOUNT_JSON` holds the key file's JSON on one line in single quotes, not a path. Key files in the repo folder are ignored by name (`serviceaccount*.json` and similar); check `git status` after adding one (F13).
- A Google 403 with `SERVICE_DISABLED` means the Sheets API is off for the service account's Google Cloud project. It is not a code or sharing fault (F13).
- F7 fix 1: lint warned on `window.location.href = '/login'` in `adminFetch` (`components/ui.tsx`). The full page load is wanted, because it drops the signed-in pages' data, so the rule is disabled on that line only. No other lint, type or build error remained (F7).
- `tests/contract/*.json` hold the responses of the OLD server. If the contract test fails, fix the handler. Never rewrite a fixture from the new code (L1).
- `/api/register` also looks up the address `unknown` when a request has no proxy header, as the old server did. Kept as is (Q11, F22).
- Import the database module as `@/lib/db.ts` in routes. A relative import of it also works at run time, but test hooks that replace the module must match the resolved file, not the specifier (F9).
- L6 checklist (2026-12-05), all render against the migrated schema: dashboard, installations, installation detail (overview, users, branches, sales, logs, control), licences, live logs, commands, catalog (empty), staff (empty). At 1024px wide, large revenue figures overflow their stat cards (L6).
- The `pg` driver reads a `DATE` column as local midnight, which can show the day before. Select it as `column::text` (HW1).
- Statements that must succeed together take a client from `getPool()` and use `inTransaction` (`lib/db/transaction.ts`). The `sql` tag may use a different connection for each call (HW1, S1).
- Invoice numbers have no gaps only because the counter and the invoice share a transaction and no invoice is ever deleted. Keep both true (S1).
- Route handlers can be tried against the production database without leaving rows: run them on one connection inside a transaction that is rolled back (turn inner BEGIN and COMMIT into savepoints), replacing `lib/db.ts` and `next/headers` with a module hook.
- `components/ui` is a folder since F24 (`components/ui/index.tsx`), so `@/components/ui` imports still work. Shared pieces (Page, Card, StatCard, Button, Field, Modal, Segmented, RowMenu, Toast, `tableCls`) live there; use them before writing new markup (F24).
- Colours come only from the theme tokens in `app/globals.css` (`bg-card`, `text-muted-foreground`, `text-ok`, `bg-bad/12` and so on), defined for light (`:root`) and `.dark`. Do not use raw `gray-*`, `blue-*` or hex classes, or one theme breaks. Charts read `var(--chart-n)` (F24).
- The theme is a `dark` class on `<html>`, set before paint by the script in `app/layout.tsx` from `localStorage` key `kn-theme`, else the system setting (F24).
- Row menus render through a portal with fixed position, because the table wrapper's `overflow` clips anything inside it. They close on scroll and resize (F24).
- A client page that reads the pathname still needs a `Suspense` boundary under `cacheComponents`; the shell keeps it in `ActiveFrame` (F24).
- `fmtDate`, `fmtDateTime`, `fmtShortDay`, and `fmtColombo` in `lib/format.ts` all format in `Asia/Colombo` and return `—` on invalid/empty dates; `fmtColombo` delegates to `fmtDateTime` (F23).
- Voiding an invoice preserves its gap-free `KN` number and requires all active payments to be reversed first; reversed payments remain in `invoice_payments` with `reversed_at IS NOT NULL` and are excluded from `paid` and `balance` sums (S4).
- Approving an expense or recording an invoice payment posts an append-only `account_transactions` entry to the chosen account inside the same transaction, and reversing either posts an offsetting entry using Sri Lanka's current date (Q15, FN5).
- `eslint-config-next` 16.5.0 enforces `react-hooks/set-state-in-effect`: derive fallback dropdown values (such as a default loaded `accountId`) inline during render rather than synchronizing state inside a `useEffect` (S2).
- Paying an `instalment` row in `license_charges` sets `paid_at`, increments `licenses.installments_paid` in the same transaction, and posts an `'in'` account transaction when an account is supplied (S2).
- Licence keys now store only SHA-256 `key_hash`, a non-secret `sha256:` unique ref in `licenses.key`, masked `key_preview`, and separate `edition` (`pro_offline` default, D24); `/api/keys/*` accept `{ id }` or `{ key }` via `findLicenseByBody` and audit `auditTargetForLicense` instead of plaintext keys (L2).
- Ed25519 tokens use `kn1.<kid>.<payloadB64Url>.<sigB64Url>` signing the exact UTF-8 bytes of `kn1.<kid>.<payloadB64Url>` (supporting PEM or 32-byte raw keys, shared test vectors in `tests/vectors/licence-token-v1.json`), and `tests/env-example.test.ts` checks uncommented `.env.example` keys strictly against Section 3 (L4).
- Section 5.3 POS contract note: `POST /api/activate` and `POST /api/validate` emit additive `edition`, `features`, `locked_capabilities`, `schedule`, and `token` (and enforce L3 overdue-charge locks on validate) whenever `licenses.edition` is present or `include_token: true` is sent, keeping existing L1 fixtures passing without rewriting fixtures (L5).
- PostgreSQL `now()` / `DEFAULT now()` is constant across statements within one transaction: FIFO `goods_receipt_items` consumption must tie-break by monotonic `seq BIGSERIAL` (`hardware-14`) after `received_on ASC`, never `created_at` + random UUID (HW3).
- The database is live since 2026-12-06 (D32, L7). Twelve real shops' installations and fifteen real licences are in it. Never insert a test row to see whether something works: open a transaction, do the work, and roll it back (the recipe is a few lines above).
- The old licence server is still deployed and still receiving heartbeats, so its data drifts. `POST /api/admin/legacy-import` is re-runnable for exactly that reason: it updates rows it already carried over, so run it once more at cutover. It only ever reads the old database (L7).
- The move keeps the old row ids and then moves each `*_id_seq` past them, which is what stops a new installation from taking an imported id. Keep that step in any later copy (L7).
- `admin_audit` is the one table the move cannot key on id: Kodernet One had already written rows 1 to 40 of its own. Legacy history goes in as new rows marked `actor_id = 'legacy-server'`, skipped on a repeat by matching action, time and target (L7).
- A parameter used both as an inserted value and in a comparison needs an explicit cast (`$1::text`), or PostgreSQL refuses with 42P08 `inconsistent types deduced for parameter` (L7).
- Something unrelated was already listening on port 3100 on the owner's machine, and a dev server that fails with `EADDRINUSE` leaves `curl` talking to that other server, which answers 404 for new routes. Wait for the route's own 401 before trusting a local run (L7).
- Under Next.js 16 `cacheComponents`, Client Components must not call `new Date()` in initial render/`useState` initializers (fails `next build` prerender on `/`); default empty state on mount and resolve Colombo current month/date on the server API instead (FN4).
- The Aiven database `kodernetone` was production from 2026-12-06 to the move to the self-hosted server (D35). There is no development database (M1).
- `scripts/copy-database.ts` copies `SOURCE_DATABASE_URL` into `DATABASE_URL`. `--replace` refuses a target changed since the last copy (recorded in the target's `copy_meta` schema). Do not run `stash@{0}`'s `scripts/backup/copy-to-vps.sh` now: it was written to overwrite the VPS database from Aiven (F30).
- In the Git Bash tool, a heredoc can turn `\\` into `\`, which broke a `\\n` replacement of the CA certificate. Write such files with the editor (F30).
- A Google service account has no Drive storage: `documents.create` answers 403 `PERMISSION_DENIED` even with the Docs and Drive APIs enabled. Files the app creates need a real user's OAuth token (QT7).
- Quotation and invoice documents share one layout in `lib/sales/document-content.ts`; change wording there so PDF, Word and Google Doc stay the same (S5).
- `lib/catalog/product-images.ts` keeps `PRODUCT_IMAGE_FILES` pure so client components and `npm test` can match `public/products/` images by name; `tests/product-images.test.ts` fails if files on disk and the manifest diverge. Use the `--studio` / `bg-studio` token (`app/globals.css`) with `mix-blend-multiply` for white-background studio product photos in both light and dark themes (F31).
- All five software feature tabs in the Google Sheet (`Mobile`, `Basic`, `Pro Offline`, `Pro Online`, `Pro Max`) place a package title row (`["Kodernet POS ...", "Rs. ..."]`) before the `["Feature", "What it includes"]` header row, so `parseFeatureTab` scans for the `Feature` header row rather than assuming row 1 is headers; in `app/(admin)/catalog/page.tsx`, `RowMenu` portals render via React synthetic bubbling, so stopping click propagation on the `RowMenu` container prevents row clicks from opening the detail modal underneath (F33).
- `kodernet-one` issues 2-char-prefix `KN-XXXX-XXXX-XXXX-XXXX` keys (18 alnum chars), whereas the legacy `BAKE-XXXX-XXXX-XXXX-XXXX` POS UI inputs regrouped all alphanumeric characters in chunks of 4 (`/.{1,4}/g`), silently turning `KN-ABCD-EFGH-JKLM-NPQR` into `KNAB-CDEF-GHJK-LMNP-QR` before calling `/api/activate`; keep `alternateLicenseKeyHash` in `lib/keygen.ts` so older POS builds still work, and format `KN-` keys in the POS UI via `formatLicenseKeyInput` (L10).
- The mobile POS heartbeat (`app/api/mobile/heartbeat`) is the one route outside the six POS endpoints that does not call `isAuthorized`: the phone cannot keep a secret, so it is scoped by a random `device_id` and accepts counts and totals only (F34, Q21). Keep it write-only and validate every field in `lib/mobile/telemetry.ts` before SQL runs.
- The WhatsApp agent (F38) lives in its own `whatsapp_agent` schema and the worker logs in as `whatsapp_agent_worker`: `USAGE` on the schema, `SELECT, INSERT, UPDATE` on its tables (no `DELETE`, no `CREATE`), and `SELECT` only on `catalog_items`, `catalog_packages`, `catalog_package_items`. Its credentials file is outside git at `/home/chathushka/Kodernet/backups/whatsapp-agent-worker.env` (mode 600). When creating roles with `format()`, cast parameters (`$1::text`) or PostgreSQL raises `42P18`, as seen during this setup.

<!-- BEGIN:nextjs-agent-upgrade -->
- Feature names in `lib/licensing/entitlements.ts` are what the desktop POS maps each page, report and Settings section to (`ROUTE_FEATURE` in its `src/renderer/src/permissions.js`). Renaming one here hides that page on every installation of that edition until the POS map changes too (F37).

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
