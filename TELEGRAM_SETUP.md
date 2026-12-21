# Telegram Bot Setup

Configure these Vercel environment variables:

- `TELEGRAM_BOT_TOKEN` — the bot token from BotFather.
- `TELEGRAM_WEBHOOK_SECRET` — a random 1-256 character value using only letters, numbers, `_`, or `-`. Keep it separate from `HELIUS_WEBHOOK_SECRET`.
- `TELEGRAM_WEBHOOK_URL` — the public HTTPS endpoint, for example `https://memtrack.vercel.app/api/telegram`.
- `NEXT_PUBLIC_TELEGRAM_BOT_URL` — the public bot link, `https://t.me/MeMeAltBot`.
- `DATABASE_URL` — required for durable subscriber storage in production.
- `TELEGRAM_CHAT_ID` — optional admin destination; active subscribers receive alerts as well.

Add the bot token, webhook secret, and URL to `.env.local`, then configure Telegram's webhook from the project directory:

```bash
npm run telegram:webhook
```

The script loads local Next.js environment files and never prints the bot token or webhook secret. Deploy the app with the same `TELEGRAM_WEBHOOK_SECRET` configured in Vercel. Users subscribe by opening the bot and sending `/start`; `/stop` opts them out. This is separate from the Helius webhook at `/api/webhook`. Paid subscriptions are not enabled yet.
