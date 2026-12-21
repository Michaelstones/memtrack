import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd());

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
            allowed_updates: JSON.stringify([
              "message",
              "callback_query",
              "pre_checkout_query",
            ]),
          }),
        },
      );
      const result = await response.json();
      if (!response.ok || result?.ok !== true) {
        throw new Error(`Telegram rejected setWebhook (${response.status})`);
      }
      const commandsResponse = await fetch(
        `https://api.telegram.org/bot${botToken}/setMyCommands`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            commands: [
              { command: "start", description: "Open the MemecoinWatcher menu" },
              { command: "menu", description: "Show the main menu" },
              { command: "help", description: "Show bot commands and limits" },
              { command: "alerts", description: "Manage launch-alert filters" },
              { command: "watch", description: "Monitor a deployer wallet" },
              { command: "wallets", description: "List monitored wallets" },
              { command: "unwatch", description: "Stop monitoring a wallet" },
              { command: "latest", description: "Show recent launches" },
              { command: "premium", description: "View Premium membership" },
              { command: "cancel", description: "Cancel Premium renewal" },
              { command: "terms", description: "Read subscription terms" },
              { command: "paysupport", description: "Get payment support" },
              { command: "stop", description: "Pause all Telegram alerts" },
            ],
          }),
        },
      );
      const commandsResult = await commandsResponse.json();
      if (!commandsResponse.ok || commandsResult?.ok !== true) {
        throw new Error(
          `Telegram rejected setMyCommands (${commandsResponse.status})`,
        );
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
