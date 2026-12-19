# Meridian Wealth — Telegram Mini App Crypto Portfolio & Investment Dashboard

A full-stack FinTech Telegram Mini App for cryptocurrency portfolio management, blockchain-verified deposits, transparent accounting-based profit tracking, withdrawal requests, referral attribution, and role-based administration.

## Architecture

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Recharts, Lucide Icons, `@twa-dev/sdk`, `qrcode`
- **Backend**: Node.js, Express (`server.ts`), Drizzle ORM (`src/db/`), PostgreSQL (Cloud SQL)
- **Authentication**:
  - Telegram Mini App `initData` cryptographic HMAC-SHA256 verification (`POST /api/auth/telegram`)
  - Firebase Authentication (`signInWithPopup` + server-side `firebase-admin` `verifyIdToken`)
- **Blockchain Verification**:
  - EVM networks (`ERC20`, `BEP20`, `ARBITRUM`, `BASE`) via `viem` ERC-20 `Transfer` log inspection
  - TRON (`TRC20`) via TronGrid REST API `/v1/transactions/:hash/events` and `/wallet/gettransactioninfobyid`

## Environment Variables

Configure the variables listed in `.env.example`:

- `TELEGRAM_BOT_TOKEN`: Bot token from `@BotFather` used on the server to validate `window.Telegram.WebApp.initData`.
- `ADMIN_EMAILS`: Comma-separated list of admin email addresses.
- `TELEGRAM_ADMIN_IDS`: Comma-separated list of Telegram numeric user IDs granted admin privileges.
- `ETH_RPC_URL`, `BSC_RPC_URL`, `ARBITRUM_RPC_URL`, `BASE_RPC_URL`: Dedicated JSON-RPC endpoints for reliable EVM deposit verification.
- `TRONGRID_API_URL`, `TRONGRID_API_KEY`: TronGrid endpoint and optional API key for TRC20 transaction verification.
- `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`: PostgreSQL Cloud SQL connection parameters (automatically injected in AI Studio Cloud SQL runtime).

## Installation & Local Development

```bash
npm install
npx drizzle-kit push --config=src/db/drizzle.config.ts --force
npm run dev
```

## Production Build & Deployment

```bash
npm run build
npm run start
```

### Telegram Mini App Setup

1. Create a bot via `@BotFather` and copy the `TELEGRAM_BOT_TOKEN` into your server secrets.
2. Configure your Mini App URL in `@BotFather` (`/newapp` or Menu Button) pointing to your deployed HTTPS URL.
3. Sign in as an Admin, open **Admin Console → Wallets & Assets**, and configure your official receiving wallet addresses for each active network (`TRC20`, `BEP20`, `ERC20`, `BASE`) before accepting live user deposits.
