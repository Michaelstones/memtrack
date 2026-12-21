import {
  mysqlTable,
  varchar,
  double,
  bigint,
  int,
  json,
  timestamp,
  boolean,
  primaryKey,
} from "drizzle-orm/mysql-core";

export const memeTokens = mysqlTable("meme_tokens", {
  id: varchar("id", { length: 36 }).primaryKey(),
  address: varchar("address", { length: 64 }).notNull().unique(),
  name: varchar("name", { length: 120 }).notNull(),
  symbol: varchar("symbol", { length: 32 }).notNull(),
  priceUsd: double("price_usd").notNull().default(0),
  marketCap: double("market_cap").notNull().default(0),
  fdv: double("fdv").notNull().default(0),
  liquidityUsd: double("liquidity_usd").notNull().default(0),
  volume24h: double("volume_24h").notNull().default(0),
  priceChange5m: double("price_change_5m"),
  priceChange1h: double("price_change_1h"),
  dexId: varchar("dex_id", { length: 48 }).notNull().default("unknown"),
  pairAddress: varchar("pair_address", { length: 64 }).notNull().default(""),
  dexscreenerUrl: varchar("dexscreener_url", { length: 2048 }).notNull().default(""),
  imageUrl: varchar("image_url", { length: 2048 }),
  pairCreatedAt: bigint("pair_created_at", { mode: "number" }).notNull().default(0),
  riskLevel: varchar("risk_level", { length: 16 }).notNull().default("unknown"),
  riskScore: int("risk_score"),
  riskFlags: json("risk_flags").$type<string[]>().notNull(),
  source: varchar("source", { length: 16 }).notNull().default("sync"),
  alertsSent: int("alerts_sent").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export const telegramSubscribers = mysqlTable("telegram_subscribers", {
  chatId: varchar("chat_id", { length: 32 }).primaryKey(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export const telegramPremiumSubscriptions = mysqlTable(
  "telegram_premium_subscriptions",
  {
    chatId: varchar("chat_id", { length: 32 }).primaryKey(),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
    chargeId: varchar("charge_id", { length: 128 }).notNull(),
    isCancelled: boolean("is_cancelled").notNull().default(false),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
);

export const telegramStarPayments = mysqlTable("telegram_star_payments", {
  chargeId: varchar("charge_id", { length: 128 }).primaryKey(),
  chatId: varchar("chat_id", { length: 32 }).notNull(),
  amount: int("amount").notNull(),
  invoicePayload: varchar("invoice_payload", { length: 128 }).notNull(),
  subscriptionExpiresAt: bigint("subscription_expires_at", {
    mode: "number",
  }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const telegramAlertPreferences = mysqlTable(
  "telegram_alert_preferences",
  {
    chatId: varchar("chat_id", { length: 32 }).primaryKey(),
    profile: varchar("profile", { length: 16 }).notNull().default("balanced"),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
);

export const telegramWalletMonitors = mysqlTable(
  "telegram_wallet_monitors",
  {
    chatId: varchar("chat_id", { length: 32 }).notNull(),
    walletAddress: varchar("wallet_address", { length: 64 }).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.chatId, table.walletAddress] }),
  }),
);

export const telegramWalletLaunchDeliveries = mysqlTable(
  "telegram_wallet_launch_deliveries",
  {
    chatId: varchar("chat_id", { length: 32 }).notNull(),
    signature: varchar("signature", { length: 128 }).notNull(),
    mintAddress: varchar("mint_address", { length: 64 }).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({
      columns: [table.chatId, table.signature, table.mintAddress],
    }),
  }),
);
