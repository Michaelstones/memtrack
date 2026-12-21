import type { TelegramAlertProfile } from "./store";
import type { TelegramInlineKeyboard } from "./telegram";

export const PREMIUM_STARS_PRICE = 350;
export const PREMIUM_SUBSCRIPTION_PERIOD_SECONDS = 2_592_000;

export const ALERT_PROFILES: Record<
  TelegramAlertProfile,
  { label: string; description: string; maxMarketCap: number; minLiquidity: number }
> = {
  early: {
    label: "Early",
    description: "Up to $250K market cap · $3K+ liquidity",
    maxMarketCap: 250_000,
    minLiquidity: 3_000,
  },
  balanced: {
    label: "Balanced",
    description: "Up to $100K market cap · $5K+ liquidity",
    maxMarketCap: 100_000,
    minLiquidity: 5_000,
  },
  conservative: {
    label: "Conservative",
    description: "Up to $50K market cap · $10K+ liquidity",
    maxMarketCap: 50_000,
    minLiquidity: 10_000,
  },
};

export function escapeTelegramHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function getMainMenuKeyboard(
  premiumActive: boolean,
): TelegramInlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: "📡 Latest launches", callback_data: "menu:latest" },
        { text: "⚙️ Alert profile", callback_data: "menu:alerts" },
      ],
      [
        {
          text: premiumActive ? "💎 Premium status" : "⭐ Premium · 350 Stars/mo",
          callback_data: "menu:premium",
        },
        { text: "🛡️ Safety guide", callback_data: "menu:safety" },
      ],
      [
        { text: "📖 Help & commands", callback_data: "menu:help" },
        { text: "💬 Support", callback_data: "menu:support" },
      ],
    ],
  };
}

export function getAlertProfileKeyboard(
  current: TelegramAlertProfile,
): TelegramInlineKeyboard {
  const profiles: TelegramAlertProfile[] = [
    "early",
    "balanced",
    "conservative",
  ];
  return {
    inline_keyboard: [
      ...profiles.map((profile) => [
        {
          text: `${profile === current ? "✓ " : ""}${ALERT_PROFILES[profile].label}`,
          callback_data: `profile:${profile}`,
        },
      ]),
      [{ text: "⬅️ Main menu", callback_data: "menu:main" }],
    ],
  };
}

export function getPremiumKeyboard(
  invoiceUrl: string | null,
  premiumActive: boolean,
): TelegramInlineKeyboard {
  const buttons = [];
  if (!premiumActive && invoiceUrl) {
    buttons.push([{ text: "⭐ Subscribe · 350 Stars / 30 days", url: invoiceUrl }]);
  }
  if (premiumActive) {
    buttons.push([{ text: "❌ Cancel renewal", callback_data: "premium:cancel" }]);
  }
  buttons.push([{ text: "⬅️ Main menu", callback_data: "menu:main" }]);
  return { inline_keyboard: buttons };
}
