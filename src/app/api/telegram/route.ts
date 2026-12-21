import { NextRequest, NextResponse } from "next/server";
import {
  addTelegramWalletMonitor,
  getTelegramPremiumStatus,
  getTelegramSubscriberSettings,
  hasActiveTelegramPremium,
  listTelegramWalletMonitors,
  listTokens,
  recordTelegramStarPayment,
  removeTelegramWalletMonitor,
  setTelegramAlertProfile,
  setTelegramSubscription,
  setTelegramSubscriptionCancelled,
} from "../../../../utils/store";
import { ensureMysqlSchema, isMysqlConfigured } from "../../../../utils/db";
import {
  answerTelegramCallback,
  answerTelegramPreCheckout,
  cancelTelegramStarRenewal,
  createTelegramStarsInvoiceLink,
  sendTelegramMessage,
} from "../../../../utils/telegram";
import {
  ALERT_PROFILES,
  escapeTelegramHtml,
  getAlertProfileKeyboard,
  getMainMenuKeyboard,
  getPremiumKeyboard,
  PREMIUM_STARS_PRICE,
} from "../../../../utils/telegram-bot";

export const dynamic = "force-dynamic";

const SOLANA_ADDRESS_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const PREMIUM_PAYLOAD_PATTERN = /^memtrack-premium:(\d{1,32}):([0-9a-f-]{36})$/i;

type TelegramRecord = Record<string, unknown>;

function isRecord(value: unknown): value is TelegramRecord {
  return typeof value === "object" && value !== null;
}

function formatUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "$0";
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(2)}`;
}

function isAuthorized(request: NextRequest): boolean {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!expectedSecret) return process.env.NODE_ENV !== "production";
  return (
    request.headers.get("x-telegram-bot-api-secret-token") === expectedSecret
  );
}

function privateChatId(message: TelegramRecord): string | null {
  const chat = isRecord(message.chat) ? message.chat : null;
  if (
    !chat ||
    chat.type !== "private" ||
    typeof chat.id !== "number" ||
    !Number.isSafeInteger(chat.id)
  ) {
    return null;
  }
  return String(chat.id);
}

function isPremiumPayloadForChat(payload: string, chatId: string): boolean {
  const match = PREMIUM_PAYLOAD_PATTERN.exec(payload);
  return Boolean(match && match[1] === chatId);
}

function billingIsConfigured(): boolean {
  return Boolean(
    process.env.TELEGRAM_BOT_TOKEN?.trim() &&
      process.env.TELEGRAM_CHAT_ID?.trim() &&
      process.env.DATABASE_URL?.trim(),
  );
}

function billingIsEnabled(): boolean {
  return (
    process.env.TELEGRAM_PREMIUM_ENABLED === "true" &&
    billingIsConfigured()
  );
}

function menuMarkup(premiumActive: boolean) {
  const keyboard = getMainMenuKeyboard(premiumActive);
  const appUrl = process.env.TELEGRAM_WEBHOOK_URL?.trim();
  if (appUrl) {
    try {
      keyboard.inline_keyboard.push([
        {
          text: "🌐 Open MemTrack Terminal",
          url: new URL("/", appUrl).toString(),
        },
      ]);
    } catch {
      console.error("TELEGRAM_WEBHOOK_URL is not a valid URL");
    }
  }
  return keyboard;
}

async function showMainMenu(
  chatId: string,
  firstName?: string,
  intro = false,
): Promise<void> {
  const premiumActive = await hasActiveTelegramPremium(chatId);
  const name = firstName?.trim();
  const greeting = name ? `, ${escapeTelegramHtml(name)}` : "";
  const text = intro
    ? `👋 <b>Welcome${greeting} to MemeCoinWatcher.</b>\n\nFresh Solana launches, clear risk context, and execution links—without the noise.\n\nChoose what you want to do:`
    : "<b>MemeCoinWatcher menu</b>\nChoose a section:";
  await sendTelegramMessage(chatId, text, "HTML", menuMarkup(premiumActive));
}

async function showPremiumMenu(chatId: string): Promise<void> {
  const status = await getTelegramPremiumStatus(chatId);
  const active = Boolean(
    status && status.expiresAt > Math.floor(Date.now() / 1000),
  );
  let invoiceUrl: string | null = null;
  let text: string;

  if (active && status) {
    const expires = new Date(status.expiresAt * 1000).toLocaleDateString(
      "en-US",
      { dateStyle: "medium", timeZone: "UTC" },
    );
    text = [
      "💎 <b>MemeCoinWatcher Premium</b>",
      `Status: active until ${expires} UTC.`,
      status.isCancelled
        ? "Renewal is cancelled; access remains until the expiry date."
        : "Your subscription renews every 30 days. Use /cancel to stop renewal.",
      "",
      "Includes custom launch-alert profiles and Pump.fun deployer launch monitoring.",
    ].join("\n");
  } else {
    text = [
      "💎 <b>MemeCoinWatcher Premium</b>",
      "<b>350 Telegram Stars every 30 days</b>",
      "",
      "• Choose Early, Balanced, or Conservative launch filters.",
      "• Monitor up to five wallets for Pump.fun token-launch activity.",
      "• Manage alerts and wallet monitors from this bot.",
      "",
      "Alerts are informational, not investment advice. Cancel renewal anytime with /cancel.",
    ].join("\n");

    if (billingIsEnabled()) {
      const payload = `memtrack-premium:${chatId}:${crypto.randomUUID()}`;
      invoiceUrl = await createTelegramStarsInvoiceLink(
        payload,
        PREMIUM_STARS_PRICE,
      );
    } else {
      text += billingIsConfigured()
        ? "\n\nPremium checkout is not open yet. Follow /menu for updates."
        : "\n\nCheckout is temporarily unavailable while billing or support configuration is incomplete.";
    }
  }

  await sendTelegramMessage(
    chatId,
    text,
    "HTML",
    getPremiumKeyboard(invoiceUrl, active && !status?.isCancelled),
  );
}

async function showAlertProfiles(chatId: string): Promise<void> {
  const [premiumActive, settings] = await Promise.all([
    hasActiveTelegramPremium(chatId),
    getTelegramSubscriberSettings(),
  ]);
  const profile =
    settings.find((subscriber) => subscriber.chatId === chatId)?.profile ??
    "early";
  const profileText = ALERT_PROFILES[profile];

  const text = premiumActive
    ? `⚙️ <b>Your alert profile: ${profileText.label}</b>\n${profileText.description}\n\nChoose the launch range that suits your workflow.`
    : `📡 <b>Free launch alerts</b>\nCurrent baseline: ${ALERT_PROFILES.early.description}.\n\nPremium unlocks personalized alert profiles for 350 Stars every 30 days.`;

  await sendTelegramMessage(
    chatId,
    text,
    "HTML",
    premiumActive
      ? getAlertProfileKeyboard(profile)
      : getPremiumKeyboard(
          billingIsEnabled()
            ? await createTelegramStarsInvoiceLink(
                `memtrack-premium:${chatId}:${crypto.randomUUID()}`,
                PREMIUM_STARS_PRICE,
              )
            : null,
          false,
        ),
  );
}

async function processPreCheckout(query: TelegramRecord): Promise<void> {
  const from = isRecord(query.from) ? query.from : null;
  const id = typeof query.id === "string" ? query.id : "";
  const payload =
    typeof query.invoice_payload === "string" ? query.invoice_payload : "";
  const chatId =
    from && typeof from.id === "number" && Number.isSafeInteger(from.id)
      ? String(from.id)
      : "";
  if (!id) return;
  const valid =
    Boolean(id && chatId && isPremiumPayloadForChat(payload, chatId)) &&
    query.currency === "XTR" &&
    query.total_amount === PREMIUM_STARS_PRICE &&
    billingIsEnabled();

  if (valid) {
    try {
      if (!isMysqlConfigured()) {
        await answerTelegramPreCheckout(id, false);
        return;
      }
      await ensureMysqlSchema();
    } catch (error) {
      console.error("Premium checkout storage is unavailable", error);
      await answerTelegramPreCheckout(id, false);
      return;
    }
  }

  await answerTelegramPreCheckout(id, valid);
}

async function processSuccessfulPayment(
  message: TelegramRecord,
  chatId: string,
): Promise<void> {
  const payment = isRecord(message.successful_payment)
    ? message.successful_payment
    : null;
  const sender = isRecord(message.from) ? message.from : null;
  if (
    !payment ||
    !sender ||
    typeof sender.id !== "number" ||
    String(sender.id) !== chatId
  ) {
    return;
  }

  const payload =
    typeof payment.invoice_payload === "string"
      ? payment.invoice_payload
      : "";
  const expiresAt = payment.subscription_expiration_date;
  const chargeId = payment.telegram_payment_charge_id;
  if (
    payment.currency !== "XTR" ||
    payment.total_amount !== PREMIUM_STARS_PRICE ||
    payment.is_recurring !== true ||
    !isPremiumPayloadForChat(payload, chatId) ||
    typeof expiresAt !== "number" ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= Math.floor(Date.now() / 1000) ||
    typeof chargeId !== "string" ||
    !chargeId
  ) {
    throw new Error("Telegram sent an invalid Premium payment update");
  }

  await recordTelegramStarPayment({
    chatId,
    chargeId,
    amount: payment.total_amount,
    invoicePayload: payload,
    subscriptionExpiresAt: expiresAt,
  });
  await setTelegramSubscription(chatId, true);
  await sendTelegramMessage(
    chatId,
    "🎉 <b>Premium is active.</b>\nYour custom alert profiles and Pump.fun deployer monitor are now unlocked for the current 30-day period.\n\nUse /menu to get started. Use /cancel anytime to stop renewal.",
    "HTML",
    menuMarkup(true),
  );
}

async function handleCallback(query: TelegramRecord): Promise<void> {
  const from = isRecord(query.from) ? query.from : null;
  const message = isRecord(query.message) ? query.message : null;
  const chatId = message ? privateChatId(message) : null;
  const queryId = typeof query.id === "string" ? query.id : "";
  if (
    !from ||
    typeof from.id !== "number" ||
    !Number.isSafeInteger(from.id) ||
    !chatId ||
    String(from.id) !== chatId ||
    !queryId
  ) {
    if (queryId) await answerTelegramCallback(queryId, "Open the bot in a private chat.");
    return;
  }

  await answerTelegramCallback(queryId);
  const data = typeof query.data === "string" ? query.data : "";
  if (data === "menu:main") {
    await showMainMenu(chatId);
  } else if (data === "menu:premium") {
    await showPremiumMenu(chatId);
  } else if (data === "menu:alerts") {
    await showAlertProfiles(chatId);
  } else if (data === "menu:latest") {
    await sendLatestLaunches(chatId);
  } else if (data === "menu:safety") {
    await sendTelegramMessage(
      chatId,
      "🛡️ <b>Reading token safety</b>\nRugCheck scores are indicators, not guarantees. Verify mint/freeze authority, liquidity, holder concentration, and the token contract yourself before trading.\n\nA low-risk score does not mean a token is safe or profitable.",
      "HTML",
      menuMarkup(await hasActiveTelegramPremium(chatId)),
    );
  } else if (data === "menu:help") {
    await sendHelp(chatId);
  } else if (data === "menu:support") {
    await sendTelegramMessage(
      chatId,
      "For billing help, send <code>/paysupport</code> followed by a short description. Never send seed phrases or private keys.",
      "HTML",
    );
  } else if (data === "premium:cancel") {
    await cancelPremium(chatId, from.id);
  } else if (data.startsWith("profile:")) {
    const profile = data.slice("profile:".length);
    if (
      profile !== "early" &&
      profile !== "balanced" &&
      profile !== "conservative"
    ) {
      return;
    }
    try {
      await setTelegramAlertProfile(chatId, profile);
      await showAlertProfiles(chatId);
    } catch (error) {
      if (error instanceof Error && error.message.includes("Premium is required")) {
        await showPremiumMenu(chatId);
      } else {
        throw error;
      }
    }
  }
}

async function sendLatestLaunches(chatId: string): Promise<void> {
  const { tokens } = await listTokens({ limit: 5 });
  if (tokens.length === 0) {
    await sendTelegramMessage(
      chatId,
      "No indexed launches yet. I’ll show recent signals here when data is available.",
      "HTML",
      menuMarkup(await hasActiveTelegramPremium(chatId)),
    );
    return;
  }

  const lines = tokens.map((token, index) => {
    const metrics =
      token.marketCap > 0
        ? `MC ${formatUsd(token.marketCap)} · Liquidity ${
            token.liquidityUsd > 0 ? formatUsd(token.liquidityUsd) : "not indexed"
          }`
        : "Market data not indexed yet";
    return `${index + 1}. <b>${escapeTelegramHtml(token.name)}</b> ($${escapeTelegramHtml(token.symbol)})\n${metrics}\n<code>${token.address}</code>`;
  });
  await sendTelegramMessage(
    chatId,
    `📡 <b>Latest tracked launches</b>\n\n${lines.join("\n\n")}`,
    "HTML",
    menuMarkup(await hasActiveTelegramPremium(chatId)),
  );
}

async function sendHelp(chatId: string): Promise<void> {
  await sendTelegramMessage(
    chatId,
    [
      "📖 <b>MemeCoinWatcher commands</b>",
      "/menu — open the interactive menu",
      "/alerts — view your launch-alert profile",
      "/premium — view or subscribe to Premium",
      "/watch &lt;wallet&gt; — monitor a Pump.fun deployer (Premium)",
      "/wallets — list monitored addresses",
      "/unwatch &lt;wallet&gt; — stop monitoring an address",
      "/cancel — cancel Premium renewal",
      "/terms — subscription terms",
      "/paysupport &lt;message&gt; — contact billing support",
      "/stop — pause all Telegram alerts",
      "",
      "Wallet monitoring in this plan covers Pump.fun token-launch events, not every transaction or balance change.",
    ].join("\n"),
    "HTML",
    menuMarkup(await hasActiveTelegramPremium(chatId)),
  );
}

async function cancelPremium(chatId: string, userId: number): Promise<void> {
  const status = await getTelegramPremiumStatus(chatId);
  if (!status || status.expiresAt <= Math.floor(Date.now() / 1000)) {
    await sendTelegramMessage(chatId, "There is no active Premium renewal to cancel.");
    return;
  }
  if (status.isCancelled) {
    await sendTelegramMessage(
      chatId,
      `Renewal is already cancelled. Premium remains active until ${new Date(status.expiresAt * 1000).toUTCString()}.`,
    );
    return;
  }

  await cancelTelegramStarRenewal(userId, status.chargeId);
  await setTelegramSubscriptionCancelled(chatId, true);
  await sendTelegramMessage(
    chatId,
    `Renewal cancelled. Your Premium access remains active until ${new Date(status.expiresAt * 1000).toUTCString()}.`,
  );
}

async function handleCommand(
  message: TelegramRecord,
  chatId: string,
  command: string,
  args: string,
): Promise<void> {
  const sender = isRecord(message.from) ? message.from : null;
  const firstName =
    sender && typeof sender.first_name === "string" ? sender.first_name : "";

  if (command === "/start" || command === "/menu") {
    if (command === "/start") await setTelegramSubscription(chatId, true);
    await showMainMenu(chatId, firstName, command === "/start");
  } else if (command === "/help") {
    await sendHelp(chatId);
  } else if (command === "/premium") {
    await showPremiumMenu(chatId);
  } else if (command === "/alerts") {
    await showAlertProfiles(chatId);
  } else if (command === "/latest") {
    await sendLatestLaunches(chatId);
  } else if (command === "/watch") {
    const walletAddress = args.trim();
    if (!SOLANA_ADDRESS_PATTERN.test(walletAddress)) {
      await sendTelegramMessage(
        chatId,
        "Send a valid Solana address after the command, for example: <code>/watch ADDRESS</code>.",
        "HTML",
      );
      return;
    }
    await addTelegramWalletMonitor(chatId, walletAddress);
    await sendTelegramMessage(
      chatId,
      `✅ Monitoring Pump.fun launches involving <code>${walletAddress}</code>.\nYou can track up to five addresses. Use /wallets to review them.`,
      "HTML",
    );
  } else if (command === "/wallets") {
    const wallets = await listTelegramWalletMonitors(chatId);
    await sendTelegramMessage(
      chatId,
      wallets.length > 0
        ? `🛰️ <b>Monitored deployers</b>\n${wallets.map((wallet) => `• <code>${wallet}</code>`).join("\n")}\n\nRemove one with <code>/unwatch ADDRESS</code>.`
        : "No deployer wallets are being monitored. Premium members can add one with /watch ADDRESS.",
      "HTML",
    );
  } else if (command === "/unwatch") {
    const walletAddress = args.trim();
    if (!SOLANA_ADDRESS_PATTERN.test(walletAddress)) {
      await sendTelegramMessage(chatId, "Use /unwatch followed by the Solana wallet address.");
      return;
    }
    await removeTelegramWalletMonitor(chatId, walletAddress);
    await sendTelegramMessage(chatId, "Wallet monitoring stopped for that address.");
  } else if (command === "/cancel") {
    if (!sender || typeof sender.id !== "number") return;
    await cancelPremium(chatId, sender.id);
  } else if (command === "/terms") {
    await sendTelegramMessage(
      chatId,
      [
        "<b>MemeCoinWatcher Premium terms</b>",
        "Premium is a digital subscription billed in Telegram Stars. The subscription renews every 30 days until you cancel with /cancel. Cancellation stops future renewal; access remains until the current period expires.",
        "Premium includes custom alert profiles and Pump.fun deployer launch monitoring for up to five addresses. It does not monitor every transaction or guarantee token safety, performance, or profit.",
        "Use /paysupport followed by a message for billing questions or refund requests. Token alerts are informational and are not financial advice.",
      ].join("\n\n"),
      "HTML",
    );
  } else if (command === "/paysupport") {
    const supportChatId = process.env.TELEGRAM_CHAT_ID?.trim();
    if (!supportChatId) {
      await sendTelegramMessage(chatId, "Billing support is not configured yet. Please try again later.");
      return;
    }
    if (!args.trim()) {
      await sendTelegramMessage(
        chatId,
        "Send <code>/paysupport your question</code> to forward a billing request to the support team. Never include a seed phrase or private key.",
        "HTML",
      );
      return;
    }
    await sendTelegramMessage(
      supportChatId,
      `Premium support request from Telegram chat <code>${chatId}</code>:\n${escapeTelegramHtml(args.slice(0, 2500))}`,
      "HTML",
    );
    await sendTelegramMessage(chatId, "Your support request has been sent to the MemeCoinWatcher team.");
  } else if (command === "/stop") {
    await setTelegramSubscription(chatId, false);
    await sendTelegramMessage(
      chatId,
      "Telegram alerts are paused. Use /start to resume. This does not cancel Premium renewal; use /cancel for that.",
    );
  } else {
    await showMainMenu(chatId, firstName);
  }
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

  try {
    if (isRecord(update) && isRecord(update.pre_checkout_query)) {
      await processPreCheckout(update.pre_checkout_query);
      return NextResponse.json({ ok: true });
    }

    if (isRecord(update) && isRecord(update.callback_query)) {
      await handleCallback(update.callback_query);
      return NextResponse.json({ ok: true });
    }

    const message = isRecord(update) && isRecord(update.message)
      ? update.message
      : null;
    if (!message) return NextResponse.json({ ok: true });

    const chatId = privateChatId(message);
    if (!chatId) return NextResponse.json({ ok: true });

    if (isRecord(message.successful_payment)) {
      await processSuccessfulPayment(message, chatId);
      return NextResponse.json({ ok: true });
    }

    if (typeof message.text !== "string") {
      return NextResponse.json({ ok: true });
    }
    const [rawCommand = "", ...args] = message.text.trim().split(/\s+/);
    const command = rawCommand.split("@", 1)[0].toLowerCase();
    await handleCommand(message, chatId, command, args.join(" "));
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Telegram update processing failed", error);
    return NextResponse.json({ error: "Telegram update could not be processed" }, { status: 500 });
  }
}
