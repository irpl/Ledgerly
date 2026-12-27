# Ledgerly — App Guide & Technical Reference

A complete guide to what this app does, how to use every feature, and how it's
built. It's a **self-hosted personal finance tracker** where each user sees only
their own money (an admin creates the users): track
accounts across currencies, record transactions and transfers, plan a budget,
watch dashboards, and auto-ingest bank-alert emails into a review queue.

> The app is **"Ledgerly"** everywhere — repository and domain
> (`github.com/irpl/Ledgerly`, `ledgerly.philliplogan.com`) as well as the
> in-app brand (sidebar title, login heading, PWA manifest, browser tab title).

---

## 1. Core concepts (read this first)

These conventions run through every screen and every table.

- **Money is stored as signed integer minor units (cents), as `BigInt`.**
  `4,512.35` JMD is stored as `451235`. `BigInt` (not `Int`) is used so
  mortgage-sized balances don't overflow 32-bit cents.
- **Sign encodes direction: money *out* is negative, money *in* is positive.**
  Expenses, purchases, and amounts owed are negative; income and deposits are
  positive. The UI colors negative red and positive green.
- **You always type a positive number.** A "Money out / Money in" toggle (on
  transactions) or the account being a liability (opening balance) decides the
  stored sign. Liability "amount owed" is entered positive, stored negative.
- **Every account has its own currency; there is no FX conversion.** Totals,
  charts, and net worth are always **grouped by currency** (JMD and USD shown
  side by side). Amounts render `en-JM`, e.g. `-$312.98 JMD`.
- **Balances are cached and recomputed server-side.** `Account.currentBalance`
  = `openingBalance + Σ(confirmed transaction amounts)`. It's recalculated after
  every create/edit/delete/confirm/transfer.
- **`pending_review` transactions never affect a balance until confirmed.**
  Email-parsed transactions arrive as `pending_review`; only confirming them in
  the Review page flips them to `confirmed` and moves the balance.
- **A transfer is two linked transactions** sharing a `transferGroupId` (out on
  the source, in on the destination). Transfers are **excluded from all
  income/expense/category rollups**. Editing or deleting one side always changes
  both.
- **DTOs convert `BigInt → Number` at the API boundary.** The database holds
  `BigInt`; API responses and the UI use plain numbers. CSV export renders major
  units (`4512.35`).

---

## 2. Technology stack

| Layer | Technology | Notes |
|---|---|---|
| Framework | **Next.js 16.5.3** (App Router, RSC) | `next dev` / `next build` / `next start` |
| UI runtime | **React 19.2.4** | Server + client components |
| Language | **TypeScript 5** | `strict`, path alias `@/* → src/*` |
| Auth | **NextAuth v5** (`next-auth@5.0.0-beta.32`) | Credentials provider, JWT sessions |
| Password hashing | **bcryptjs 3** | Cost factor 12 |
| ORM | **Prisma 7.10** | Client generated to `src/generated/prisma` |
| DB driver | **@prisma/adapter-pg 7.10** (`PrismaPg` over `pg`) | Postgres driver adapter |
| Database | **PostgreSQL** | Prod: Coolify Postgres; dev: `prisma dev` (PGlite) |
| Validation | **Zod 4** | All input schemas in `src/lib/validation.ts` |
| Charts | **Recharts 3** | Donut, income/expense bars, running-balance area |
| Icons | **lucide-react 1** | Icons-only rule (no emoji in UI chrome) |
| Styling | **Tailwind CSS v4** (CSS-first, `@utility` tokens) | Dark-only OLED theme |
| Email parsing | **postal-mime 2** | Server-side raw-MIME decode |
| Fonts | **Fira Sans** (body) / **Fira Code** (amounts) | files in `src/app/fonts`, via `next/font/local` |
| Icon gen | **sharp 0.35** | `scripts/generate-icons.mjs` (manual) |
| Testing | **Vitest 4** | Unit + integration + live webhook |
| Seed runner | **tsx 4** | `tsx prisma/seed.ts` |
| Deploy | **Docker** on **Coolify**; email via **Cloudflare Email Routing** | Auto-deploy on push (GitHub App) |

**npm scripts:** `dev`, `build`, `start`, `lint` (eslint), `test` (`vitest run`),
`test:watch`.

---

## 3. Architecture

- **App Router route groups.** Authenticated screens live under
  `src/app/(app)/` (wrapped by a layout with sidebar + mobile nav + FAB).
  `/login` and `/offline` sit outside it. API routes are `src/app/api/**/route.ts`.
- **Server/client split for DB safety.** Modules that touch Postgres are
  server-only (`src/lib/prisma.ts`, `accounts.ts`, `transactions.ts`,
  `analytics.ts`, `liabilities.ts`, `email-parser.ts`, …). Their **client-safe
  counterparts** hold pure logic + types (`account-shared.ts`,
  `transaction-shared.ts`, `budget-shared.ts`, `category-shared.ts`,
  `money.ts`). Client components import only the `*-shared` modules — importing a
  server module into the browser bundle breaks on `pg`/Node built-ins.
- **Session check first, credentials at the server.** `src/lib/auth.config.ts` is a
  DB-free config (JWT strategy, callbacks). `src/lib/auth.ts` adds the
  Credentials provider (needs Prisma + bcrypt). `src/proxy.ts` (the Next 16
  proxy/middleware) does a JWT-only check with no DB call.
- **Request flow.** Browser → `proxy.ts` (with no session, a page redirects to
  `/login` and an `/api/` call gets a JSON 401, except on public paths) → RSC page or API route → server lib → Prisma →
  Postgres. Writes recompute the affected account balance(s) in the same
  transaction path.
- **Money boundary.** DB `BigInt` (minor units) → DTO mappers `Number(...)` →
  UI. Inbound writes convert major → minor via `BigInt(majorToMinor(x))`.

---

## 4. Data model

Generated Prisma client outputs to `src/generated/prisma`. All money fields are
signed `BigInt` minor units; non-money decimals use Postgres `Decimal`.

The full list of fields is in `prisma/schema.prisma`. What each table is for:

| Table | Holds |
|---|---|
| `User` | Login (email in lower case), role (`admin` or `user`), budget start day, inbound email key, `sessionVersion` (raising it logs out other devices) |
| `ForwardAddress` | Mailboxes a user forwards bank alerts from |
| `ApiToken` | MCP tokens, stored as a SHA-256 hash |
| `Account`, `LoanDetails` | Accounts with their cached balance; a loan's terms |
| `Category`, `Vendor` | Categories; vendor names with the category last used |
| `Transaction` | Money in and out, transfer legs (`transferGroupId`) and loan payments copied from spending (`loanSourceId`) |
| `BudgetLine` | Planned expenses, optionally paying down a loan or due as a bill |
| `BudgetLineSplit` | One account's share of every payment on a line that pays down a loan |
| `BudgetLineRevision` | Each line as it was from a given period on, so past months keep their budget; `scheduled` ones are still to come |
| `BillMark` | Due dates ticked off by hand |
| `BudgetPeriodActual` | A past period's budget for a category, set by hand |
| `IncomePlan` | Planned monthly income |
| `RawEmail`, `ParserRule` | Bank-alert emails as received; the rules that read them |
| `FxRate` | Rates for estimating a bank alert in another currency; nothing fills it in yet, so rows go in by hand |

### Seed (`prisma/seed.ts`, idempotent)

1. **Admin user** from `ADMIN_EMAIL` / `ADMIN_PASSWORD` (bcrypt cost 12; throws
   if unset). Runs on every deploy, so it never touches an existing admin's
   password or adds a second admin; set `ADMIN_PASSWORD_RESET=1` for one deploy
   to put `ADMIN_PASSWORD` back after a lock-out.
2. **Default categories** (`isDefault: true`): expense — Housing, Food,
   Transportation, Loans, Insurance, Health and Beauty, Personal Spending,
   Savings and Investments, Miscellaneous, Entertainment, Credit Card; income —
   Salary, Other Income; and a `both` category **Transfer**.

---

## 5. Feature guide (how to use each)

### 5.1 Signing in
Log in at `/login`. Enter **Email** and **Password** →
**Sign in**. The email's case doesn't matter. Bad credentials show "Invalid email
or password.", and after 20 tries for one email in 15 minutes it asks you to
wait. On success you
land on the Dashboard (or the `callbackUrl` you were redirected from). Sign out
from the desktop sidebar ("Sign out").

### 5.2 Navigation
**Dashboard** (`/`), **Accounts** (`/accounts`), **Transactions**
(`/transactions`), **Budget** (`/budget`), **Loans & credit** (`/liabilities`),
**Categories** (`/categories`), **Review** (`/review`), **Settings**
(`/settings`) and **Sign out**.

- **Desktop:** all of them in the sidebar.
- **Mobile:** the first four and Review in the bottom bar; the rest under **More**.
- Counts show on Dashboard (bills due) and Review (transactions to confirm and unmatched emails).
- **Add transaction** is a button at the top of the sidebar; on phones it is a floating **+**
  (hidden on the form itself).

### 5.3 Dashboard (`/`)
A **period selector** (This month / Last month / This year — the only three
presets) drives the charts and totals. Sections:

0. **Bills** (only if a budget line has a due date): a month calendar with a dot per
   bill, beside the bills that need paying, or the bills of the day you pick. **Mark
   paid** ticks off a date no transaction can; its **Undo** is on that day.
1. **Net worth by currency** — one card per currency (liabilities already
   negative, so they subtract).
2. **Planned KPIs** (only if you have income or budget lines): **Planned surplus
   / deficit per month** (income − JMD expenses), **Cash vs credit per month**,
   and **Budget used** (% with progress bar; over the user's own budget periods; This
   year adds up every period so far).
3. **Income vs expenses** — a bar chart per currency (last 6 or 12 months).
4. **Spending by category** — a donut per currency.
5. **Accounts** and **Liabilities** — grids of account cards. Credit cards show a
   utilization bar; loans show a payoff-progress bar. Cards link to the account
   detail page.

### 5.4 Accounts
**List (`/accounts`):** grouped by currency with a signed total per group;
toggle **Show/Hide archived**; **+ Account** to create.

**Create/edit (`account-form.tsx`):**
- **Name**, **Type** (the 9 account types), **Currency** (3-letter, upper-cased;
  suggests JMD/USD), **Opening balance** (labeled **"Amount owed"** for
  liabilities — enter positive, stored negative), **Icon** (emoji, optional).
- **Credit card** reveals **Credit limit** (required, > 0) and **Monthly budget**.
- **Loan** reveals a **Loan details** fieldset: Kind, Lender?, Original
  principal, Interest rate %, Term (months), Start date, Monthly payment,
  Monthly budget?, Next payment date?.

**Detail (`/accounts/{id}`):** KPI cards (current balance; cards → available
credit + utilization %; loans → payoff % + monthly payment), a running-balance
area chart (90 days), income-vs-expenses bars (6 months), a category donut, and
the last 20 transactions. **Record payment** (liabilities) deep-links to a
prefilled transfer.

**Archive, not delete:** accounts are **never deleted**; archiving keeps the history. Toggle Archive/Unarchive (no confirm
dialog). Changing type away from loan/credit-card drops the loan details /
limit.

### 5.5 Transactions
**List (`/transactions`):** 50 a page, grouped by day. Search vendor, description
and notes; **Filters** narrow by account (archived ones included), category (or
"No category"), direction, status and dates. With a filter on, in/out totals show
per currency, leaving out transfers and pending items. Filters live in the URL,
and saving or deleting a transaction returns to the same filtered page. Category
charts and account pages link here. Chips mark **Transfer** legs and **Pending**
items. Buttons: **Transfer** and **+ Transaction**.

**Create/edit (`transaction-form.tsx`):**
- **Direction toggle:** **Money out** (red) / **Money in** (green) — sets the
  stored sign.
- **Account**, **Amount** (positive, in the account's currency), **Date** +
  **Time** (combined into `occurredAt`).
- **Vendor** — autocomplete (the browser's own list, filled with the page). Picking a
  suggestion fills the name and, if no category is chosen yet, auto-fills the
  vendor's remembered category (if valid for the current direction).
- **Category** — filtered by direction (money-out hides income categories,
  money-in hides expense; `both` always shown). First option is "— none —".
- **Description**, **Notes**.

**Delete:** on the edit page (non-transfer), a red Delete with a confirm; the
balance recomputes, and if the transaction came from an email, that email is
marked **ignored** (not deleted), so it won't resurface in Review.

### 5.6 Transfers
**Create (`/transfers/new`, optional `?from=&to=`):** pick **From** and **To**
accounts, **Amount**, and — **only when the two accounts differ in currency** —
a **Received** amount in the destination currency. Add Date/Time/Description.
Source and destination must differ.

- Creates two transactions sharing a `transferGroupId` (source negative, dest
  positive), both `confirmed`, both tagged the seeded **Transfer** category if it
  exists; both balances recompute.
- **Editing** either leg opens the whole transfer, and saving rewrites both sides
  together (`PUT /api/transfers/[groupId]`). The API refuses PATCH on one leg
  (`409`).
- **Delete** removes **both** legs and recomputes every affected account.
- The **Pay / Record payment** buttons on account-detail and liabilities pages
  deep-link here with `?to={liabilityId}`.

### 5.7 Categories (`/categories`)
Kinds: **Expense / Income / Both**. Create with a name, kind, and a color (10
preset swatches). The list is grouped by kind; each row shows a transaction
count, Edit (inline; name + color), and Delete.

- **Delete is blocked (`409`)** if any **budget line** references the category
  ("Reassign them first"). Otherwise deleting keeps the transactions but nulls
  their category.
- Parent/child (`parentId`) exists in the model but the manager shows a flat,
  kind-grouped list.

### 5.8 Vendors
No dedicated page. Vendors are the **autocomplete memory** behind the
transaction Vendor field. On save the vendor is upserted (case-insensitive
unique name), `usageCount`/`lastUsedAt` bumped, and its category remembered.
Exportable as CSV from Settings.

### 5.9 Loans & credit (`/liabilities`)
A table of every credit-card and loan account: **Name, Limit, Balance,
Available, Budget, Spent, Remaining**, plus a **Pay** action per row.

- **Available** = `limit + balance` (cards only).
- **Budget** = card's `monthlyBudget`; for loans the loan's `monthlyBudget`,
  falling back to the scheduled `monthlyPayment`.
- **Spent (this calendar month, shown positive):** for **cards** = purchases
  less refunds (confirmed, transfers left out); for **loans** = payments received
  (positive confirmed txns).
- **Remaining** = `budget − spent`.

### 5.10 Budget (`/budget`)
**Summary KPIs:** Planned income / mo, Planned expenses / mo per currency (with a
Cash / Credit split), and **Surplus / Deficit / mo** (planned income − JMD
planned expenses).

**Budget period (per user):** `User.budgetStartDay` (1–31, set on Settings →
Budget period) anchors the period. `1` = calendar months, the default and the
historical behaviour. Day 25 gives 25 Jul – 24 Aug, and so on. Anchors are
clamped in short months (31 → 28 in February), which keeps consecutive periods
gapless and non-overlapping. A period is still labelled `YYYY-MM` — the calendar
month its **start** falls in — so saved budgets and the
`?month=` URL are unchanged. Helpers live in `src/lib/period.ts`
(`resolveBudgetPeriod`, `parseBudgetPeriodLabel`, `shiftBudgetPeriod`,
`formatBudgetPeriod`). The dashboard's This month / Last month presets still
follow calendar months.

Budget vs actual shows one table per currency (a line belongs to its funding
account's currency) and never adds them together. Spending without a category is
listed under the table with a link to sort it.

**Refunds:** money in under an expense category (a refund, a friend paying their share)
lowers that category's spending everywhere and is not income.

**Budget vs actual:** a period navigator (`?month=YYYY-MM`, up to 12 periods ahead; the
literal date range is shown underneath when the anchor day isn't 1) with one meter per
category — `spent of budgeted`, with an explicit "over by {amount}" label (accessible;
never color-only). It is worked out on every read and never stored, so the page and the
CSV export agree. A past period keeps the budget it had at the time; the pencil adjusts
one category for that period, and the reset button puts the saved figure back. Adjusted
to 0 means a budget of 0, so any spending is over it; "no budget" is spending in a
category without a budget line.

**Budget lines (CRUD):** Name, Category (expense/both), Amount, **Frequency**,
**Paid by** (Cash/Credit), **Funding account**, and optionally **Pays down loan**
(spending in the category also counts as a payment on that loan) and **First due
date** (makes it a bill with reminders). A live "≈ {amount}/mo" preview
shows the normalized monthly. Rows can be **Paused/Resumed**, edited, or deleted.

**Split loan payments:** a line that pays down a loan can share each payment between
several accounts, such as the loan and a savings account. Every confirmed payment then
adds the set amounts, whatever its own size, and charges each loan with a rate one
month's interest on what it owed before. Without a split the whole payment comes off
the loan and no interest is charged.

**Scheduled changes:** **Starts** can name one of the next 12 periods, for an edit, a
pause or a new line. The row shows what is coming, with **Cancel**. An edit made now
also reaches the changes still to come, except where they set the same field. Loan and
due-date settings can't be scheduled, and the income plan has no future periods.

Frequency → occurrences/year (used in normalization):

| Frequency | Label | Occurrences/yr |
|---|---|---|
| weekly | Weekly | 52 |
| biweekly | Every 2 weeks | 26 |
| monthly | Monthly | 12 |
| bimonthly | Every 2 months | 6 |
| quarterly | Quarterly | 4 |
| semiannual | Twice a year | 2 |
| annual | Annual | 1 |

**Planned income (CRUD):** Label + Monthly amount. The surplus/deficit figure
updates from the sum.

### 5.11 Review & email ingestion (`/review`)
Three sections:

- **Pending transactions** — email-parsed `pending_review` items, counted on the
  Review nav item. The category last used with the vendor is filled in and can be
  changed right there. A warning shows when another transaction on the account has
  the same amount within three days (adding one by hand asks first, too). An alert in
  another currency is estimated at the latest `FxRate`, or left unconverted, with a
  note saying so. **Confirm**
  (flips to confirmed and *now* moves the balance), **Edit first**, or
  **Discard** (marks the email ignored).
- **Unmatched emails** — RawEmails that no rule matched (`unparsed`) or that
  failed extraction (`failed`). Actions: **Record it** (or **Add the amount** when the
  bank left it out: a new transaction filled in from the email), **Create rule from this** (opens the
  rule form prefilled with the sender and this body as the test sample),
  **Re-parse** (after adding/fixing a rule), **Ignore**, **Delete**.
- **Parser rules** — list, add, edit, delete. Each rule shows sender → account and
  its body pattern.
- **Unrouted emails** (admins only) — emails no user's key or address matched, to
  assign by hand.

**Parser rule form** has a **live regex tester**: paste a sample body and it
shows "Pattern matches ✓" with the extracted **amount / date / merchant /
direction** named-group values, or an "Invalid regex" / "does not match"
message — all client-side, before you save.

### 5.12 Settings (`/settings`)
- **Profile** — display name and login email. **Password** — changing it logs out
  other devices.
- **Theme** — Default, Bisexual, Pink or Monokai Studio (all dark), for this device only.
- **Budget period** — the day of the month a budget period starts on.
- **Email ingestion** — the user's inbound address, and the mailboxes they forward from.
- **Claude / MCP access** — create and revoke tokens (`docs/mcp-server.md`).
- **Sessions** — log out other devices.
- **Export data** — a CSV per entity, in major units: transactions, accounts, loan
  details, categories, vendors, budget lines, income plan, budget vs actual history,
  parser rules, raw emails.
- **Users** (admins only) — add a user or reset a password, which also revokes that
  user's sessions and tokens.

### 5.13 PWA / offline / install
- **Manifest** (`/manifest.webmanifest`): name "Ledgerly", standalone
  display, theme `#0f172a`, 192/512/maskable icons. iOS `appleWebApp` metadata
  included.
- **Service worker** (`public/sw.js`): registered **in production only**.
  Network-first for navigations with an `/offline` fallback; cache-first for
  `/_next/static/` and `/icons/`; **never caches `/api/`** — data always needs
  the network. Its caches are named after the app version, so a release replaces them,
  once every tab of the app has been closed.
- **Install:** Android Chrome → "Install app"; iOS Safari → Share → "Add to Home
  Screen". Launches standalone.
- **Offline page** (`/offline`): "You're offline — Ledgerly needs a
  connection to load your data", with a "Try again" link to the page that failed.

---

## 6. Business rules & formulas

- **Balance recompute** (`recomputeBalances`): `currentBalance = openingBalance +
  Σ amount WHERE status = 'confirmed'`. `pending_review` is excluded, so parsed
  emails don't move balances until confirmed.
- **Signed amount** (`ledger.ts`): stored in minor units, negated when direction
  is "out".
- **Budget normalization** (`normalizedMonthly`): `round(amountMinor ×
  occurrencesPerYear ÷ 12)`. Stored on write, recomputed on amount/frequency
  edits. (E.g. 65,000/yr annual → 5,416.67/mo; weekly ×52 ÷ 12.)
- **Cash-vs-credit split**: active budget lines' normalized monthly grouped by
  `paymentMethod`, per funding-account currency.
- **Surplus / deficit**: planned income − reporting-currency (JMD) planned
  expenses. (Non-JMD budget lines show as their own currency card but don't fold
  into this figure — a known limitation.)
- **Liability "spent this month"**: cards = confirmed non-transfer purchases less
  refunds this month; loans = Σ positive confirmed txns this month. `remaining =
  budget − spent`.
- **Period ranges** (`resolvePeriod`): half-open `[start, end)`. This-month =
  1st this month → 1st next month (6 chart months); last-month adjacency;
  this-year = Jan 1 → Jan 1 next year (12 chart months). Junk → this-month.
- **Dashboard rollups** (`analytics.ts`): all filtered to `status = 'confirmed'`
  **and `transferGroupId = null`** (transfers excluded), grouped by account
  currency.
- **Vendor memory** (`upsertVendor`): normalize lowercase, upsert by
  `nameNormalized`; on hit bump `usageCount`/`lastUsedAt` and update
  `defaultCategoryId` only if a category was supplied; blank name → no vendor.

---

## 7. API reference

All routes are session-authenticated **except** the three inbound-email webhooks
(shared secret). Amounts in request bodies are **major units**; responses are
`Number` minor units unless noted.

### Session-authenticated

| Method | Path | Purpose |
|---|---|---|
| GET/POST | `/api/auth/[...nextauth]` | NextAuth login/logout/session |
| POST | `/api/accounts` | Create (201; type `loan` needs `loanDetails`) |
| PATCH | `/api/accounts/[id]` | Update (re-derives the balance); `archived: true` archives |
| POST | `/api/transactions` | Create (201); 409 on a likely duplicate unless `allowDuplicate`; `rawEmailId` records an alert |
| PATCH, DELETE | `/api/transactions/[id]` | Update (transfer leg → 409) / delete (transfer → deletes both legs) |
| POST | `/api/transactions/[id]/confirm` | Confirm a `pending_review` txn (then recompute) |
| POST | `/api/transfers` | Create a two-leg transfer (cross-currency needs `toAmount`) |
| PUT | `/api/transfers/[groupId]` | Replace both legs |
| POST | `/api/categories` | Create (409 on dup name+kind) |
| PATCH, DELETE | `/api/categories/[id]` | Update / delete (409 if a budget line uses it, now or in a past month) |
| POST | `/api/budget-lines` | Create, now or from `effectivePeriod` (stores `normalizedMonthly`) |
| PATCH, DELETE | `/api/budget-lines/[id]` | Update, now or from `effectivePeriod` (recomputes normalized) / delete |
| DELETE | `/api/budget-lines/[id]/scheduled` | Cancel the change that starts in `period` |
| POST, DELETE | `/api/budget-lines/[id]/paid` | Tick a bill's due date off by hand / undo |
| POST | `/api/income-plan` | Create |
| PATCH, DELETE | `/api/income-plan/[id]` | Update / delete |
| PATCH | `/api/budget/actuals` | Override a past period's budget for one category (null resets it) |
| POST | `/api/parser-rules` | Create (body regex must contain `(?<amount>…)`) |
| PATCH, DELETE | `/api/parser-rules/[id]` | Update / delete |
| PATCH, DELETE | `/api/raw-emails/[id]` | Set `parseStatus` (ignored/unparsed) / delete (409 if it made a txn) |
| POST | `/api/raw-emails/[id]/reparse` | Re-run rules on a stored email (409 if already parsed) |
| GET | `/api/export?entity=…` | CSV download for 10 entities |
| PATCH | `/api/me` | Display name, email, budget start day |
| PUT | `/api/me/theme` | This device's colour theme (a cookie) |
| POST | `/api/me/password` | Change password (logs out other devices) |
| DELETE | `/api/me/sessions` | Log out every other device |
| POST, DELETE | `/api/me/forward-addresses`, `…/[id]` | Addresses the user forwards alerts from |
| POST, DELETE | `/api/me/tokens`, `…/[id]` | Create (shown once) / revoke an MCP token |
| POST | `/api/admin/users`, `…/[id]/password` | Admin: create a user / reset a password |
| POST | `/api/admin/raw-emails/[id]/assign` | Admin: give an unrouted email to a user |

The screens read the database directly, so there are no GET endpoints for them.
An outside client that needs to read should use MCP (`docs/mcp-server.md`).

### Inbound email (shared secret, rate-limited 300 req / 60 s → 429)

| Path | Auth | Body |
|---|---|---|
| `POST /api/inbound-email` | header `x-inbound-email-secret` or `Bearer` | JSON `{from?, subject?, text?, html?, raw?, receivedAt?}` — `raw` MIME (≤5 MB) is parsed and wins |
| `POST /api/inbound-email/sendgrid?key=…` | `?key=` query | `multipart/form-data` (`from, subject, text, html`) |
| `POST /api/inbound-email/postmark?key=…` | `?key=` query | JSON PascalCase (`From, Subject, TextBody, HtmlBody, Date`) |

All three return `{ id, outcome }` (201). `outcome.status` ∈ `parsed | failed |
unparsed`.

---

## 8. Email ingestion pipeline (deep dive)

**Flow:** bank → your inbox → forwarding rule → catch address → provider →
`POST /api/inbound-email*` → **RawEmail** created → `applyParserRules` → (maybe)
a `pending_review` **Transaction** → **Review** page → you confirm.

**`applyParserRules`** iterates rules by `priority` (lower first; ties by name):
1. Match sender via case-insensitive `from.includes(senderMatch)`; if
   `subjectPattern` is set it must also match. Rules that fail this check are
   never tried — the sender is the safety gate.
2. Every rule that passes is a **candidate**. Candidates are tried in order: the
   `bodyPattern` (a regex with a **required `(?<amount>…)` group** and optional
   `direction`, `date`, `merchant`) runs against the body, and the **first
   candidate that extracts an amount wins** — one email never yields two
   transactions. A candidate whose regex is invalid, doesn't match, or whose
   amount can't be parsed is skipped. Only when **every** candidate fails is the
   email marked **`failed`**, with `RawEmail.parseError` naming each rule tried
   and why. So one sender can have several rules that tell its alert types apart
   by body.
3. On success: direction = parsed `direction` group, else the rule's
   `defaultDirection`; date = parsed `date`, else `receivedAt`; merchant → vendor
   (upserted). A Transaction is created `source: email`, **`status:
   pending_review`**, linked to the email. Balance is untouched until you confirm.
4. No rule matches → email marked **`unparsed`**.

**Helpers:** `parseRawMime` (postal-mime; decodes multipart/quoted-printable/
base64, strips envelope headers), `htmlToText`, `parseAmount` (first number
→ minor), `parseEmailDate` (dd-MMM-yyyy, ISO, dd/mm/yyyy, dd-mm-yyyy or dd.mm.yy,
**day-first** unless that isn't a date; with no year, the email's own date is used),
`parseDirection` (keyword match: debit/purchase/withdrawal → out;
credit/deposit/refund → in).

**Provider options** (see `docs/email-ingestion.md`): **A** Cloudflare Email
Routing (Worker forwards raw MIME to the generic endpoint — *this is what's
deployed*), **B** SendGrid Inbound Parse, **C** Postmark inbound. B and C pass
the secret via `?key=` because they can't send custom headers.

---

## 9. Design system

- **Tailwind v4, CSS-first** (`src/app/globals.css`): `@import "tailwindcss"`,
  tokens in `@theme inline`, no `tailwind.config.js`. Dark-only (the `<html>`
  carries a hardcoded `dark` class); each theme is a `[data-theme]` block of variables.
- **Palette:** background `#0F172A`, surface `#101A34`, primary (trust blue)
  `#1E40AF`, accent (profit green) `#059669`, destructive `#DC2626`, positive
  `#34D399`, negative `#F87171`, muted text `#8BA0BF`.
- **Fonts:** Fira Sans (body), Fira Code (amounts, `tabular-nums`).
- **`@utility` token classes:** `card`, `input`, `label`, `btn` + `btn-primary`
  (green), `btn-secondary` (blue), `btn-ghost`, `btn-danger`, `amount`; plus
  `.amount-negative/-positive/-zero` for sign→color. `prefers-reduced-motion`
  respected.
- **Icons:** lucide-react only (no emoji in chrome).
- **Chart colors** (`src/lib/chart-colors.ts`): 8 fixed-order CVD-safe
  categorical slots + income/expense pair, validated against surface `#101A34`.
  Re-run the dataviz validator before changing them.

---

## 10. Local development

**Use the Prisma Postgres local server, not Docker** (`docker-compose.yml` is the
alternative, once Docker Desktop is started):

```bash
npx prisma dev --detach          # starts the local DB (PGlite); ports vary per run
npx prisma dev ls                # read the current ports
# update DATABASE_URL (+ SHADOW_DATABASE_URL) in .env to match
npx prisma db push               # sync schema (migrate dev fails P1017 on PGlite)
npx prisma db seed               # create admin user + default categories
npm run dev                      # http://localhost:3000
```

Schema changes: edit `prisma/schema.prisma` → `db push` → **restart the dev
server** (it caches the generated client). For deployable migrations, generate
SQL offline with `prisma migrate diff` into `prisma/migrations/`.

Key files: `next.config.ts` (security headers), `prisma.config.ts` (schema,
migrations, seed, optional shadow DB), `tsconfig.json` (alias `@/*`),
`postcss.config.mjs` (Tailwind v4), `eslint.config.mjs` (flat, next config).

---

## 11. Testing

`npm test` (Vitest). Integration tests share one `jan_test` database, so vitest
runs files **serially** (`fileParallelism: false`).

- **Unit** (`tests/unit/`, no DB): money math, budget normalization, period
  ranges, Zod validation, email parsing (incl. `parseRawMime`), account-shared
  helpers.
- **Integration** (`tests/integration/`, real `jan_test` DB synced by
  `tests/global-setup.ts` via `prisma db push`): balance recompute, vendor
  upsert memory, the email pipeline (`applyParserRules`), budget-vs-actual +
  monthly rollups.
- **Signing in** (`tests/integration/auth.test.ts`): the real sign-in, session,
  admin and proxy code; only the browser's cookies are simulated.
- **Web API** (`tests/integration/web-api.test.ts`): calls every route handler
  directly with a faked session. Covers 401/403 on every route, that one user
  can't reach another's rows, and all three inbound endpoints (401/400/201, incl.
  raw MIME, SendGrid multipart, Postmark JSON).

---

## 12. Deployment & operations

**Docker (`Dockerfile`):** single-stage `node:22-alpine`; `npm ci` → `prisma
generate` → `next build`. **Boot:** `prisma migrate deploy && prisma db seed &&
next start` on port 3000 (Prisma CLI + tsx kept in the image so migrations/seed
run on boot; seed is idempotent).

**Coolify (`docs/deploy-coolify.md`):** Postgres resource → internal
`DATABASE_URL`; deploy this repo (auto-detects the Dockerfile); set env vars;
assign domain → Let's Encrypt + force HTTPS; enable scheduled Postgres backups.

**Live setup:** `ledgerly.philliplogan.com` on Coolify (Oracle Cloud), DNS on
Cloudflare, email via Cloudflare Email Routing → Worker → `/api/inbound-email`.
**Auto-deploy** is on: the Coolify Git Source uses the **GitHub App**
(`coolify-github-irpl`), so every `git push` to `main` triggers a webhook build.
(The pull-only "Public GitHub" source method does **not** auto-deploy — that was
the original misconfiguration.)

### Environment variables

| Var | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (required) |
| `AUTH_SECRET` | NextAuth JWT signing secret, 32+ bytes (required) |
| `AUTH_TRUST_HOST` | `true` in prod (Auth.js behind Coolify's proxy) |
| `APP_BASE_URL` | Public base URL (`https://ledgerly.philliplogan.com`) |
| `REPORTING_CURRENCY` | Base reporting currency (`JMD`) |
| `INBOUND_EMAIL_SECRET` | Shared secret for the email webhook (header, or `?key=`) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | First admin login (the seed creates it once) |
| `ADMIN_PASSWORD_RESET` | `1` for one deploy sets the admin's password back to `ADMIN_PASSWORD` |
| `SHADOW_DATABASE_URL` | Optional — shadow DB for `prisma dev`/migrations |
| `FX_API_URL` / `FX_API_KEY` | Only for the (unbuilt) combined-currency view |

---

## 13. What's intentionally not built

- **Combined-currency / FX view** (spec §3.1): the `FxRate` table exists,
  but the toggle, daily rate fetch, and single JMD-converted net-worth figure do
  not. Totals stay per-currency.
- **Custom dashboard date range**: only This month / Last month / This year.
- **Non-JMD budget lines in surplus/deficit**: they show as their own currency
  card but don't fold into the JMD surplus figure.
- **Category parent/child UI**: the tree exists in the model; the manager shows a
  flat, kind-grouped list.
- **Other spec §12 ideas**: receipt uploads,
  rule-based auto-categorization, scheduled report digests.
- The inbound-email and sign-in rate limiters are in memory (fine for the
  single-container deploy).

---

*Related docs: `docs/finance-app-plan.md` (the v2 build spec), `AGENTS.md`
(conventions & dev quirks), `docs/NEXT-STEPS.md` (status/hand-off),
`docs/deploy-coolify.md`, `docs/email-ingestion.md`.*
