# Ledgerly

A self-hosted personal finance tracker: accounts, transactions, transfers, budgets, bills,
loans and credit cards, each in its own currency. Bank-alert emails become transactions you
confirm, and Claude can read and manage the ledger over MCP.

Built with Next.js 16, Prisma 7, PostgreSQL and Tailwind 4.

## Run it locally

1. `npm install`
2. Copy `.env.example` to `.env` and fill it in.
3. `npx prisma dev --detach` starts a local database. Put its URL in `DATABASE_URL`.
4. `npx prisma db push`
5. `npx prisma db seed` creates the login from `ADMIN_EMAIL` and `ADMIN_PASSWORD`.
6. `npm run dev`, then open http://localhost:3000.

## Check a change

```bash
npx tsc --noEmit
npm run lint
npm test          # needs a jan_test database, or TEST_DATABASE_URL
npm run build
```

## Docs

- [App guide](docs/APP-GUIDE.md): every feature, the data model and the API
- [Deploying on Coolify](docs/deploy-coolify.md)
- [Email ingestion](docs/email-ingestion.md)
- [MCP server](docs/mcp-server.md)
- [AGENTS.md](AGENTS.md): conventions to follow when changing the code
