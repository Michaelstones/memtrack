# Telegram Bot Setup

Configure these Vercel environment variables:

- `TELEGRAM_BOT_TOKEN` — the bot token from BotFather.
- `TELEGRAM_WEBHOOK_SECRET` — a random 1-256 character value using only letters, numbers, `_`, or `-`. Keep it separate from `HELIUS_WEBHOOK_SECRET`.
- `TELEGRAM_WEBHOOK_URL` — the public HTTPS endpoint, for example `https://memtrack.vercel.app/api/telegram`.
- `NEXT_PUBLIC_TELEGRAM_BOT_URL` — the public bot link, `https://t.me/MeMeAltBot`.
- `DATABASE_URL` — required for durable subscriber storage in production.
- `TELEGRAM_CHAT_ID` — admin/support destination; active subscribers receive alerts as well.
- `TELEGRAM_PREMIUM_ENABLED` — leave unset or `false` until Premium features, payment handling, and support are ready. Set to `true` to expose Telegram Stars checkout after deployment verification.

Add the bot token, webhook secret, and URL to `.env.local`, then configure Telegram's webhook from the project directory:

```bash
npm run telegram:webhook
```

The script loads local Next.js environment files and never prints the bot token or webhook secret. Deploy the app with the same `TELEGRAM_WEBHOOK_SECRET` configured in Vercel. Users subscribe by opening the bot and sending `/start`; `/stop` pauses all Telegram alerts without cancelling a Premium renewal. Premium costs 350 Telegram Stars per 30 days and is gated by `TELEGRAM_PREMIUM_ENABLED`; keep that flag off until the complete feature bundle and payment/support path have been verified. This is separate from the Helius webhook at `/api/webhook`.

Premium includes custom alert profiles and up to five Pump.fun deployer launch monitors. Wallet monitoring depends on the existing Helius webhook delivering `TOKEN_MINT` events containing the monitored address; it does not track arbitrary wallet transactions or balances. Use `/terms` and `/paysupport` in the bot for subscription information and help.
