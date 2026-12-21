import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
const webhookUrl = process.env.TELEGRAM_WEBHOOK_URL?.trim();

if (!botToken || !webhookSecret || !webhookUrl) {
  console.error(
    "Set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, and TELEGRAM_WEBHOOK_URL before configuring the bot.",
  );
  process.exitCode = 1;
} else if (!/^[A-Za-z0-9_-]{1,256}$/.test(webhookSecret)) {
  console.error(
    "TELEGRAM_WEBHOOK_SECRET must be 1-256 letters, numbers, underscores, or hyphens.",
  );
  process.exitCode = 1;
} else {
  let parsedUrl;
  try {
    parsedUrl = new URL(webhookUrl);
  } catch {
    console.error("TELEGRAM_WEBHOOK_URL must be a valid HTTPS URL.");
    process.exitCode = 1;
  }

  if (parsedUrl && parsedUrl.protocol !== "https:") {
    console.error("TELEGRAM_WEBHOOK_URL must use HTTPS.");
    process.exitCode = 1;
  } else if (parsedUrl) {
    try {
      const response = await fetch(
        `https://api.telegram.org/bot${botToken}/setWebhook`,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            url: parsedUrl.href,
            secret_token: webhookSecret,
            allowed_updates: JSON.stringify(["message"]),
          }),
        },
      );
      const result = await response.json();
      if (!response.ok || result?.ok !== true) {
        throw new Error(`Telegram rejected setWebhook (${response.status})`);
      }
      console.log(`Telegram webhook configured: ${parsedUrl.href}`);
    } catch (error) {
      console.error(
        error instanceof Error ? error.message : "Telegram webhook setup failed.",
      );
      process.exitCode = 1;
    }
  }
}
