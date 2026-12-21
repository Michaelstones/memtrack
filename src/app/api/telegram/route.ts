import { NextRequest, NextResponse } from "next/server";
import { setTelegramSubscription } from "../../../../utils/store";
import { sendTelegramMessage } from "../../../../utils/telegram";

export const dynamic = "force-dynamic";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isAuthorized(request: NextRequest): boolean {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!expectedSecret) return process.env.NODE_ENV !== "production";
  return (
    request.headers.get("x-telegram-bot-api-secret-token") === expectedSecret
  );
}

export async function POST(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let update: unknown;
  try {
    update = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const message =
    isRecord(update) && isRecord(update.message) ? update.message : null;
  const chat = message && isRecord(message.chat) ? message.chat : null;
  if (
    !message ||
    !chat ||
    chat.type !== "private" ||
    typeof chat.id !== "number" ||
    !Number.isSafeInteger(chat.id) ||
    typeof message.text !== "string"
  ) {
    return NextResponse.json({ ok: true });
  }

  const commandText = message.text.trim().split(/\s+/, 1)[0] ?? "";
  const command = commandText.split("@", 1)[0].toLowerCase();
  const chatId = String(chat.id);
  let reply: string;

  if (command === "/start") {
    try {
      await setTelegramSubscription(chatId, true);
    } catch (error) {
      console.error("Could not save Telegram subscription", error);
      return NextResponse.json(
        { error: "Could not save subscription" },
        { status: 503 },
      );
    }
    reply =
      "You're subscribed to MemeCoinWatcher launch alerts. Use /stop anytime to unsubscribe.";
  } else if (command === "/stop") {
    try {
      await setTelegramSubscription(chatId, false);
    } catch (error) {
      console.error("Could not update Telegram subscription", error);
      return NextResponse.json(
        { error: "Could not update subscription" },
        { status: 503 },
      );
    }
    reply =
      "You've unsubscribed from MemeCoinWatcher alerts. Use /start to subscribe again.";
  } else {
    reply =
      "MemeCoinWatcher alerts: send /start to subscribe or /stop to unsubscribe.";
  }

  try {
    await sendTelegramMessage(chatId, reply);
  } catch (error) {
    console.error("Telegram bot reply failed", error);
    return NextResponse.json(
      { error: "Could not send Telegram reply" },
      { status: 502 },
    );
  }

  return NextResponse.json({ ok: true });
}
