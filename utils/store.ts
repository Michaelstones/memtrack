import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { RiskLevel, Token } from "../type/token.type";
import {
  ensureMysqlSchema,
  getDb,
  getPool,
  isMysqlConfigured,
} from "./db";
import {
  memeTokens,
  telegramAlertPreferences,
  telegramPremiumSubscriptions,
  telegramSubscribers,
  telegramWalletLaunchDeliveries,
  telegramWalletMonitors,
} from "./schema";

const LOCAL_DATA_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), "memtrack-data")
  : path.join(process.cwd(), ".data");
const LOCAL_DATA_FILE = path.join(LOCAL_DATA_DIR, "tokens.json");
const MAX_LOCAL_TOKENS = 250;
const LOCAL_SUBSCRIBERS_FILE = path.join(LOCAL_DATA_DIR, "telegram-subscribers.json");
const LOCAL_PREMIUM_FILE = path.join(LOCAL_DATA_DIR, "telegram-premium.json");
const LOCAL_ALERT_PREFERENCES_FILE = path.join(
  LOCAL_DATA_DIR,
  "telegram-alert-preferences.json",
);
const LOCAL_WALLET_MONITORS_FILE = path.join(
  LOCAL_DATA_DIR,
  "telegram-wallet-monitors.json",
);
const LOCAL_WALLET_DELIVERIES_FILE = path.join(
  LOCAL_DATA_DIR,
  "telegram-wallet-deliveries.json",
);

export type UpsertTokenInput = Omit<Token, "id" | "alertsSent" | "createdAt" | "updatedAt"> & {
  alertsSentDelta?: number;
};

export interface TokenListQuery {
  limit?: number;
  search?: string;
  maxMarketCap?: number;
  minLiquidity?: number;
  risk?: RiskLevel | "all";
}

interface LocalTelegramSubscriber {
  chatId: string;
  isActive: boolean;
}

export type TelegramAlertProfile = "balanced" | "early" | "conservative";

export interface TelegramSubscriberSettings {
  chatId: string;
  profile: TelegramAlertProfile;
  premiumExpiresAt: number | null;
  premiumActive: boolean;
}

export interface TelegramPremiumStatus {
  expiresAt: number;
  chargeId: string;
  isCancelled: boolean;
}

export interface TelegramStarPayment {
  chatId: string;
  chargeId: string;
  amount: number;
  invoicePayload: string;
  subscriptionExpiresAt: number;
}

interface LocalWalletMonitor {
  chatId: string;
  walletAddress: string;
}

interface LocalWalletLaunchDelivery {
  chatId: string;
  signature: string;
  mintAddress: string;
}

function normalizeRiskLevel(value: string): RiskLevel {
  if (value === "low" || value === "medium" || value === "high") return value;
  return "unknown";
}

function mapRowToToken(row: typeof memeTokens.$inferSelect): Token {
  return {
    id: row.id,
    address: row.address,
    name: row.name,
    symbol: row.symbol,
    priceUsd: Number(row.priceUsd ?? 0),
    marketCap: Number(row.marketCap ?? 0),
    fdv: Number(row.fdv ?? 0),
    liquidityUsd: Number(row.liquidityUsd ?? 0),
    volume24h: Number(row.volume24h ?? 0),
    priceChange5m: row.priceChange5m !== null ? Number(row.priceChange5m) : null,
    priceChange1h: row.priceChange1h !== null ? Number(row.priceChange1h) : null,
    dexId: row.dexId,
    pairAddress: row.pairAddress,
    dexscreenerUrl: row.dexscreenerUrl,
    imageUrl: row.imageUrl ?? null,
    pairCreatedAt: Number(row.pairCreatedAt ?? 0),
    riskLevel: normalizeRiskLevel(row.riskLevel),
    riskScore: row.riskScore !== null ? Number(row.riskScore) : null,
    riskFlags: Array.isArray(row.riskFlags) ? row.riskFlags : [],
    source: row.source === "webhook" ? "webhook" : "sync",
    alertsSent: Number(row.alertsSent ?? 0),
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
  };
}

async function readLocalTokens(): Promise<Token[]> {
  try {
    const raw = await readFile(LOCAL_DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeLocalTokens(tokens: Token[]): Promise<void> {
  await mkdir(LOCAL_DATA_DIR, { recursive: true });
  const trimmed = tokens.slice(0, MAX_LOCAL_TOKENS);
  await writeFile(LOCAL_DATA_FILE, JSON.stringify(trimmed, null, 2), "utf8");
}

function applyTokenFilters(tokens: Token[], query: TokenListQuery): Token[] {
  const search = query.search?.trim().toLowerCase() ?? "";
  const maxMc = query.maxMarketCap;
  const minLiq = query.minLiquidity;
  const risk = query.risk && query.risk !== "all" ? query.risk : null;

  return tokens
    .filter((token) => {
      if (search) {
        const hay = `${token.name} ${token.symbol} ${token.address}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      if (typeof maxMc === "number" && maxMc > 0 && token.marketCap > maxMc) {
        return false;
      }
      if (typeof minLiq === "number" && minLiq > 0 && token.liquidityUsd < minLiq) {
        return false;
      }
      if (risk && token.riskLevel !== risk) {
        return false;
      }
      return true;
    })
    .slice(0, query.limit ?? 50);
}

export async function listTokens(query: TokenListQuery = {}): Promise<{
  storage: "mysql" | "local";
  tokens: Token[];
  total: number;
}> {
  if (isMysqlConfigured()) {
    const db = getDb()!;
    await ensureMysqlSchema();
    const rows = await db
      .select()
      .from(memeTokens)
      .orderBy(desc(memeTokens.pairCreatedAt), desc(memeTokens.updatedAt))
      .limit(200);
    const all = rows.map(mapRowToToken);
    return {
      storage: "mysql",
      tokens: applyTokenFilters(all, query),
      total: all.length,
    };
  }

  const all = await readLocalTokens();
  all.sort((a, b) => (b.pairCreatedAt || 0) - (a.pairCreatedAt || 0));
  return {
    storage: "local",
    tokens: applyTokenFilters(all, query),
    total: all.length,
  };
}

export async function getTokensByAddresses(
  addresses: string[]
): Promise<Map<string, Token>> {
  const unique = Array.from(new Set(addresses.filter(Boolean)));
  const map = new Map<string, Token>();
  if (unique.length === 0) return map;

  if (isMysqlConfigured()) {
    const db = getDb()!;
    await ensureMysqlSchema();
    const rows = await db
      .select()
      .from(memeTokens)
      .where(inArray(memeTokens.address, unique));
    for (const row of rows) {
      map.set(row.address, mapRowToToken(row));
    }
    return map;
  }

  const all = await readLocalTokens();
  const wanted = new Set(unique);
  for (const token of all) {
    if (wanted.has(token.address)) {
      map.set(token.address, token);
    }
  }
  return map;
}

export async function upsertTokens(inputs: UpsertTokenInput[]): Promise<{
  storage: "mysql" | "local";
  inserted: Token[];
  updated: Token[];
}> {
  if (inputs.length === 0) {
    return {
      storage: isMysqlConfigured() ? "mysql" : "local",
      inserted: [],
      updated: [],
    };
  }

  const nowIso = new Date().toISOString();

  if (isMysqlConfigured()) {
    const db = getDb()!;
    await ensureMysqlSchema();
    const addresses = inputs.map((i) => i.address);
    const existingRows = await db
      .select()
      .from(memeTokens)
      .where(inArray(memeTokens.address, addresses));
    const existingMap = new Map(existingRows.map((r) => [r.address, r]));

    const inserted: Token[] = [];
    const updated: Token[] = [];

    for (const input of inputs) {
      const existing = existingMap.get(input.address);
      const id = existing?.id ?? crypto.randomUUID();
      const alertsSent = (existing?.alertsSent ?? 0) + (input.alertsSentDelta ?? 0);

      await db
        .insert(memeTokens)
        .values({
          id,
          address: input.address,
          name: input.name.slice(0, 120),
          symbol: input.symbol.slice(0, 32),
          priceUsd: input.priceUsd,
          marketCap: input.marketCap,
          fdv: input.fdv,
          liquidityUsd: input.liquidityUsd,
          volume24h: input.volume24h,
          priceChange5m: input.priceChange5m,
          priceChange1h: input.priceChange1h,
          dexId: input.dexId.slice(0, 48),
          pairAddress: input.pairAddress.slice(0, 64),
          dexscreenerUrl: input.dexscreenerUrl.slice(0, 2048),
          imageUrl: input.imageUrl ? input.imageUrl.slice(0, 2048) : null,
          pairCreatedAt: input.pairCreatedAt,
          riskLevel: input.riskLevel,
          riskScore: input.riskScore,
          riskFlags: input.riskFlags,
          source: input.source,
          alertsSent,
        })
        .onDuplicateKeyUpdate({
          set: {
            name: input.name.slice(0, 120),
            symbol: input.symbol.slice(0, 32),
            priceUsd: input.priceUsd,
            marketCap: input.marketCap,
            fdv: input.fdv,
            liquidityUsd: input.liquidityUsd,
            volume24h: input.volume24h,
            priceChange5m: input.priceChange5m,
            priceChange1h: input.priceChange1h,
            dexId: input.dexId.slice(0, 48),
            pairAddress: input.pairAddress.slice(0, 64),
            dexscreenerUrl: input.dexscreenerUrl.slice(0, 2048),
            imageUrl: input.imageUrl ? input.imageUrl.slice(0, 2048) : null,
            pairCreatedAt: input.pairCreatedAt,
            riskLevel: input.riskLevel,
            riskScore: input.riskScore,
            riskFlags: input.riskFlags,
            alertsSent,
          },
        });

      const [saved] = await db
        .select()
        .from(memeTokens)
        .where(eq(memeTokens.address, input.address))
        .limit(1);

      if (saved) {
        const mapped = mapRowToToken(saved);
        if (existing) updated.push(mapped);
        else inserted.push(mapped);
      }
    }

    return { storage: "mysql", inserted, updated };
  }

  const existingList = await readLocalTokens();
  const byAddress = new Map(existingList.map((t) => [t.address, t]));
  const inserted: Token[] = [];
  const updated: Token[] = [];

  for (const input of inputs) {
    const existing = byAddress.get(input.address);
    const next: Token = {
      id: existing?.id ?? crypto.randomUUID(),
      address: input.address,
      name: input.name,
      symbol: input.symbol,
      priceUsd: input.priceUsd,
      marketCap: input.marketCap,
      fdv: input.fdv,
      liquidityUsd: input.liquidityUsd,
      volume24h: input.volume24h,
      priceChange5m: input.priceChange5m,
      priceChange1h: input.priceChange1h,
      dexId: input.dexId,
      pairAddress: input.pairAddress,
      dexscreenerUrl: input.dexscreenerUrl,
      imageUrl: input.imageUrl,
      pairCreatedAt: input.pairCreatedAt,
      riskLevel: input.riskLevel,
      riskScore: input.riskScore,
      riskFlags: input.riskFlags,
      source: existing ? existing.source : input.source,
      alertsSent: (existing?.alertsSent ?? 0) + (input.alertsSentDelta ?? 0),
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };
    byAddress.set(input.address, next);
    if (existing) updated.push(next);
    else inserted.push(next);
  }

  const merged = Array.from(byAddress.values()).sort(
    (a, b) => (b.pairCreatedAt || 0) - (a.pairCreatedAt || 0)
  );
  await writeLocalTokens(merged);

  return { storage: "local", inserted, updated };
}

async function readLocalTelegramSubscribers(): Promise<LocalTelegramSubscriber[]> {
  let raw: string;
  try {
    raw = await readFile(LOCAL_SUBSCRIBERS_FILE, "utf8");
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return [];
    }
    throw error;
  }

  const parsed: unknown = JSON.parse(raw);
  if (
    !Array.isArray(parsed) ||
    parsed.some(
      (row) =>
        typeof row !== "object" ||
        row === null ||
        typeof row.chatId !== "string" ||
        typeof row.isActive !== "boolean"
    )
  ) {
    throw new Error("Local Telegram subscriber store has an invalid format");
  }
  return parsed as LocalTelegramSubscriber[];
}

async function writeLocalTelegramSubscribers(
  subscribers: LocalTelegramSubscriber[],
): Promise<void> {
  await mkdir(LOCAL_DATA_DIR, { recursive: true });
  await writeFile(
    LOCAL_SUBSCRIBERS_FILE,
    JSON.stringify(subscribers, null, 2),
    "utf8",
  );
}

export async function setTelegramSubscription(
  chatId: string,
  isActive: boolean,
): Promise<void> {
  if (!isMysqlConfigured() && process.env.NODE_ENV === "production") {
    throw new Error("DATABASE_URL is required for Telegram subscriptions in production");
  }

  if (isMysqlConfigured()) {
    const db = getDb()!;
    await ensureMysqlSchema();
    await db
      .insert(telegramSubscribers)
      .values({ chatId, isActive })
      .onDuplicateKeyUpdate({ set: { isActive } });
    return;
  }

  const subscribers = await readLocalTelegramSubscribers();
  const existing = subscribers.find((subscriber) => subscriber.chatId === chatId);
  if (existing) {
    existing.isActive = isActive;
  } else {
    subscribers.push({ chatId, isActive });
  }
  await writeLocalTelegramSubscribers(subscribers);
}

export async function getTelegramSubscriberChatIds(): Promise<string[]> {
  if (isMysqlConfigured()) {
    const db = getDb()!;
    await ensureMysqlSchema();
    const rows = await db
      .select({ chatId: telegramSubscribers.chatId })
      .from(telegramSubscribers)
      .where(eq(telegramSubscribers.isActive, true));
    return rows.map((row) => row.chatId);
  }

  const subscribers = await readLocalTelegramSubscribers();
  return subscribers
    .filter((subscriber) => subscriber.isActive)
    .map((subscriber) => subscriber.chatId);
}

function normalizeAlertProfile(value: string | null | undefined): TelegramAlertProfile {
  if (value === "early" || value === "conservative") return value;
  return "balanced";
}

async function readLocalJson<T>(filePath: string, defaultValue: T): Promise<T> {
  try {
    return JSON.parse(await readFile(filePath, "utf8")) as T;
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return defaultValue;
    }
    throw error;
  }
}

async function writeLocalJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(LOCAL_DATA_DIR, { recursive: true });
  await writeFile(filePath, JSON.stringify(value, null, 2), "utf8");
}

export async function getTelegramPremiumStatus(
  chatId: string,
): Promise<TelegramPremiumStatus | null> {
  if (isMysqlConfigured()) {
    const db = getDb()!;
    await ensureMysqlSchema();
    const [row] = await db
      .select({
        expiresAt: telegramPremiumSubscriptions.expiresAt,
        chargeId: telegramPremiumSubscriptions.chargeId,
        isCancelled: telegramPremiumSubscriptions.isCancelled,
      })
      .from(telegramPremiumSubscriptions)
      .where(eq(telegramPremiumSubscriptions.chatId, chatId))
      .limit(1);
    return row ?? null;
  }

  const statuses = await readLocalJson<Record<string, TelegramPremiumStatus>>(
    LOCAL_PREMIUM_FILE,
    {},
  );
  return statuses[chatId] ?? null;
}

export async function hasActiveTelegramPremium(chatId: string): Promise<boolean> {
  const status = await getTelegramPremiumStatus(chatId);
  return Boolean(status && status.expiresAt > Math.floor(Date.now() / 1000));
}

export async function recordTelegramStarPayment(
  payment: TelegramStarPayment,
): Promise<boolean> {
  if (isMysqlConfigured()) {
    const pool = getPool()!;
    await ensureMysqlSchema();
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [insertResult] = await connection.execute(
        `INSERT IGNORE INTO telegram_star_payments
          (charge_id, chat_id, amount, invoice_payload, subscription_expires_at)
         VALUES (?, ?, ?, ?, ?)`,
        [
          payment.chargeId,
          payment.chatId,
          payment.amount,
          payment.invoicePayload,
          payment.subscriptionExpiresAt,
        ],
      );
      if (!("affectedRows" in insertResult) || insertResult.affectedRows !== 1) {
        await connection.rollback();
        return false;
      }

      await connection.execute(
        `INSERT INTO telegram_premium_subscriptions
          (chat_id, expires_at, charge_id, is_cancelled)
         VALUES (?, ?, ?, FALSE)
         ON DUPLICATE KEY UPDATE
          expires_at = GREATEST(expires_at, VALUES(expires_at)),
          charge_id = VALUES(charge_id),
          is_cancelled = FALSE`,
        [payment.chatId, payment.subscriptionExpiresAt, payment.chargeId],
      );
      await connection.commit();
      return true;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("DATABASE_URL is required for Telegram Stars payments in production");
  }

  const payments = await readLocalJson<TelegramStarPayment[]>(
    path.join(LOCAL_DATA_DIR, "telegram-star-payments.json"),
    [],
  );
  if (payments.some((saved) => saved.chargeId === payment.chargeId)) return false;
  payments.push(payment);
  await writeLocalJson(
    path.join(LOCAL_DATA_DIR, "telegram-star-payments.json"),
    payments,
  );
  const statuses = await readLocalJson<Record<string, TelegramPremiumStatus>>(
    LOCAL_PREMIUM_FILE,
    {},
  );
  const existing = statuses[payment.chatId];
  statuses[payment.chatId] = {
    expiresAt: Math.max(existing?.expiresAt ?? 0, payment.subscriptionExpiresAt),
    chargeId: payment.chargeId,
    isCancelled: false,
  };
  await writeLocalJson(LOCAL_PREMIUM_FILE, statuses);
  return true;
}

export async function setTelegramSubscriptionCancelled(
  chatId: string,
  isCancelled: boolean,
): Promise<void> {
  if (isMysqlConfigured()) {
    const db = getDb()!;
    await ensureMysqlSchema();
    await db
      .update(telegramPremiumSubscriptions)
      .set({ isCancelled })
      .where(eq(telegramPremiumSubscriptions.chatId, chatId));
    return;
  }

  const statuses = await readLocalJson<Record<string, TelegramPremiumStatus>>(
    LOCAL_PREMIUM_FILE,
    {},
  );
  const status = statuses[chatId];
  if (!status) throw new Error("No Telegram Premium subscription exists");
  status.isCancelled = isCancelled;
  await writeLocalJson(LOCAL_PREMIUM_FILE, statuses);
}

export async function getTelegramSubscriberSettings(): Promise<
  TelegramSubscriberSettings[]
> {
  if (isMysqlConfigured()) {
    const db = getDb()!;
    await ensureMysqlSchema();
    const rows = await db
      .select({
        chatId: telegramSubscribers.chatId,
        profile: telegramAlertPreferences.profile,
        premiumExpiresAt: telegramPremiumSubscriptions.expiresAt,
      })
      .from(telegramSubscribers)
      .leftJoin(
        telegramAlertPreferences,
        eq(telegramAlertPreferences.chatId, telegramSubscribers.chatId),
      )
      .leftJoin(
        telegramPremiumSubscriptions,
        eq(telegramPremiumSubscriptions.chatId, telegramSubscribers.chatId),
      )
      .where(eq(telegramSubscribers.isActive, true));

    const now = Math.floor(Date.now() / 1000);
    return rows.map((row) => ({
      chatId: row.chatId,
      profile: normalizeAlertProfile(row.profile),
      premiumExpiresAt: row.premiumExpiresAt,
      premiumActive: Boolean(row.premiumExpiresAt && row.premiumExpiresAt > now),
    }));
  }

  const [subscribers, profiles, statuses] = await Promise.all([
    readLocalTelegramSubscribers(),
    readLocalJson<Record<string, string>>(LOCAL_ALERT_PREFERENCES_FILE, {}),
    readLocalJson<Record<string, TelegramPremiumStatus>>(LOCAL_PREMIUM_FILE, {}),
  ]);
  const now = Math.floor(Date.now() / 1000);
  return subscribers
    .filter((subscriber) => subscriber.isActive)
    .map((subscriber) => {
      const premiumExpiresAt = statuses[subscriber.chatId]?.expiresAt ?? null;
      return {
        chatId: subscriber.chatId,
        profile: normalizeAlertProfile(profiles[subscriber.chatId]),
        premiumExpiresAt,
        premiumActive: Boolean(premiumExpiresAt && premiumExpiresAt > now),
      };
    });
}

export async function setTelegramAlertProfile(
  chatId: string,
  profile: TelegramAlertProfile,
): Promise<void> {
  if (!await hasActiveTelegramPremium(chatId)) {
    throw new Error("Premium is required to customize alert profiles");
  }

  if (isMysqlConfigured()) {
    const db = getDb()!;
    await ensureMysqlSchema();
    await db
      .insert(telegramAlertPreferences)
      .values({ chatId, profile })
      .onDuplicateKeyUpdate({ set: { profile } });
    return;
  }

  const profiles = await readLocalJson<Record<string, string>>(
    LOCAL_ALERT_PREFERENCES_FILE,
    {},
  );
  profiles[chatId] = profile;
  await writeLocalJson(LOCAL_ALERT_PREFERENCES_FILE, profiles);
}

export async function listTelegramWalletMonitors(
  chatId: string,
): Promise<string[]> {
  if (isMysqlConfigured()) {
    const db = getDb()!;
    await ensureMysqlSchema();
    const rows = await db
      .select({ address: telegramWalletMonitors.walletAddress })
      .from(telegramWalletMonitors)
      .where(eq(telegramWalletMonitors.chatId, chatId));
    return rows.map((row) => row.address);
  }

  const monitors = await readLocalJson<LocalWalletMonitor[]>(
    LOCAL_WALLET_MONITORS_FILE,
    [],
  );
  return monitors
    .filter((monitor) => monitor.chatId === chatId)
    .map((monitor) => monitor.walletAddress);
}

export async function addTelegramWalletMonitor(
  chatId: string,
  walletAddress: string,
): Promise<void> {
  if (!await hasActiveTelegramPremium(chatId)) {
    throw new Error("Premium is required to monitor wallets");
  }

  const current = await listTelegramWalletMonitors(chatId);
  if (current.includes(walletAddress)) return;
  if (current.length >= 5) throw new Error("You can monitor up to five wallets");

  if (isMysqlConfigured()) {
    const db = getDb()!;
    await ensureMysqlSchema();
    await db.insert(telegramWalletMonitors).values({ chatId, walletAddress });
    return;
  }

  const monitors = await readLocalJson<LocalWalletMonitor[]>(
    LOCAL_WALLET_MONITORS_FILE,
    [],
  );
  monitors.push({ chatId, walletAddress });
  await writeLocalJson(LOCAL_WALLET_MONITORS_FILE, monitors);
}

export async function removeTelegramWalletMonitor(
  chatId: string,
  walletAddress: string,
): Promise<void> {
  if (isMysqlConfigured()) {
    const db = getDb()!;
    await ensureMysqlSchema();
    await db
      .delete(telegramWalletMonitors)
      .where(
        and(
          eq(telegramWalletMonitors.chatId, chatId),
          eq(telegramWalletMonitors.walletAddress, walletAddress),
        ),
      );
    return;
  }

  const monitors = await readLocalJson<LocalWalletMonitor[]>(
    LOCAL_WALLET_MONITORS_FILE,
    [],
  );
  await writeLocalJson(
    LOCAL_WALLET_MONITORS_FILE,
    monitors.filter(
      (monitor) =>
        monitor.chatId !== chatId || monitor.walletAddress !== walletAddress,
    ),
  );
}

export async function findTelegramWalletMonitorOwners(
  walletAddresses: string[],
): Promise<Array<{ chatId: string; walletAddress: string }>> {
  const unique = Array.from(new Set(walletAddresses));
  if (unique.length === 0) return [];

  if (isMysqlConfigured()) {
    const db = getDb()!;
    await ensureMysqlSchema();
    const rows = await db
      .select({
        chatId: telegramWalletMonitors.chatId,
        walletAddress: telegramWalletMonitors.walletAddress,
      })
      .from(telegramWalletMonitors)
      .innerJoin(
        telegramSubscribers,
        eq(telegramSubscribers.chatId, telegramWalletMonitors.chatId),
      )
      .innerJoin(
        telegramPremiumSubscriptions,
        eq(
          telegramPremiumSubscriptions.chatId,
          telegramWalletMonitors.chatId,
        ),
      )
      .where(
        and(
          eq(telegramSubscribers.isActive, true),
          gt(telegramPremiumSubscriptions.expiresAt, Math.floor(Date.now() / 1000)),
          inArray(telegramWalletMonitors.walletAddress, unique),
        ),
      );
    return rows;
  }

  const [monitors, subscribers, statuses] = await Promise.all([
    readLocalJson<LocalWalletMonitor[]>(LOCAL_WALLET_MONITORS_FILE, []),
    readLocalTelegramSubscribers(),
    readLocalJson<Record<string, TelegramPremiumStatus>>(LOCAL_PREMIUM_FILE, {}),
  ]);
  const activeChatIds = new Set(
    subscribers
      .filter(
        (subscriber) =>
          subscriber.isActive &&
          (statuses[subscriber.chatId]?.expiresAt ?? 0) >
            Math.floor(Date.now() / 1000),
      )
      .map((subscriber) => subscriber.chatId),
  );
  const wanted = new Set(unique);
  return monitors.filter(
    (monitor) =>
      activeChatIds.has(monitor.chatId) && wanted.has(monitor.walletAddress),
  );
}

export async function claimTelegramWalletLaunchDelivery(
  chatId: string,
  signature: string,
  mintAddress: string,
): Promise<boolean> {
  if (isMysqlConfigured()) {
    const pool = getPool()!;
    await ensureMysqlSchema();
    const [result] = await pool.execute(
      `INSERT IGNORE INTO telegram_wallet_launch_deliveries
        (chat_id, signature, mint_address)
       VALUES (?, ?, ?)`,
      [chatId, signature, mintAddress],
    );
    return "affectedRows" in result && result.affectedRows === 1;
  }

  const deliveries = await readLocalJson<LocalWalletLaunchDelivery[]>(
    LOCAL_WALLET_DELIVERIES_FILE,
    [],
  );
  if (
    deliveries.some(
      (delivery) =>
        delivery.chatId === chatId &&
        delivery.signature === signature &&
        delivery.mintAddress === mintAddress,
    )
  ) {
    return false;
  }
  deliveries.push({ chatId, signature, mintAddress });
  await writeLocalJson(LOCAL_WALLET_DELIVERIES_FILE, deliveries);
  return true;
}

export async function releaseTelegramWalletLaunchDelivery(
  chatId: string,
  signature: string,
  mintAddress: string,
): Promise<void> {
  if (isMysqlConfigured()) {
    const db = getDb()!;
    await ensureMysqlSchema();
    await db
      .delete(telegramWalletLaunchDeliveries)
      .where(
        and(
          eq(telegramWalletLaunchDeliveries.chatId, chatId),
          eq(telegramWalletLaunchDeliveries.signature, signature),
          eq(telegramWalletLaunchDeliveries.mintAddress, mintAddress),
        ),
      );
    return;
  }

  const deliveries = await readLocalJson<LocalWalletLaunchDelivery[]>(
    LOCAL_WALLET_DELIVERIES_FILE,
    [],
  );
  await writeLocalJson(
    LOCAL_WALLET_DELIVERIES_FILE,
    deliveries.filter(
      (delivery) =>
        delivery.chatId !== chatId ||
        delivery.signature !== signature ||
        delivery.mintAddress !== mintAddress,
    ),
  );
}
