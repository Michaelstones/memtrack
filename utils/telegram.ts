import { PREMIUM_SUBSCRIPTION_PERIOD_SECONDS } from "./telegram-bot";

export interface TelegramInlineKeyboardButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface TelegramInlineKeyboard {
  inline_keyboard: TelegramInlineKeyboardButton[][];
}

async function callTelegramApi<T>(
  method: string,
  payload: Record<string, unknown>,
): Promise<T> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) {
    throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  }

  const response = await fetch(
    `https://api.telegram.org/bot${botToken}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    },
  );
  const result: unknown = await response.json();
  if (
    !response.ok ||
    typeof result !== "object" ||
    result === null ||
    !("ok" in result) ||
    result.ok !== true ||
    !("result" in result)
  ) {
    throw new Error(`Telegram ${method} request failed (${response.status})`);
  }
  return result.result as T;
}

export async function sendTelegramMessage(
  chatId: string,
  text: string,
  parseMode?: "HTML",
  replyMarkup?: TelegramInlineKeyboard,
): Promise<void> {
  await callTelegramApi("sendMessage", {
    chat_id: chatId,
    text,
    ...(parseMode ? { parse_mode: parseMode } : {}),
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    disable_web_page_preview: true,
  });
}

export async function createTelegramStarsInvoiceLink(
  payload: string,
  price: number,
): Promise<string> {
  return callTelegramApi<string>("createInvoiceLink", {
    title: "MemeCoinWatcher Premium",
    description:
      "30 days of custom launch-alert profiles and Pump.fun deployer monitoring.",
    payload,
    provider_token: "",
    currency: "XTR",
    prices: [{ label: "Premium · 30 days", amount: price }],
    subscription_period: PREMIUM_SUBSCRIPTION_PERIOD_SECONDS,
  });
}

export async function answerTelegramPreCheckout(
  queryId: string,
  ok: boolean,
): Promise<void> {
  await callTelegramApi("answerPreCheckoutQuery", {
    pre_checkout_query_id: queryId,
    ok,
    ...(!ok
      ? { error_message: "This Premium subscription invoice is no longer valid." }
      : {}),
  });
}

export async function answerTelegramCallback(
  queryId: string,
  text?: string,
): Promise<void> {
  await callTelegramApi("answerCallbackQuery", {
    callback_query_id: queryId,
    ...(text ? { text } : {}),
  });
}

export async function cancelTelegramStarRenewal(
  userId: number,
  chargeId: string,
): Promise<void> {
  await callTelegramApi("editUserStarSubscription", {
    user_id: userId,
    telegram_payment_charge_id: chargeId,
    is_canceled: true,
  });
}
