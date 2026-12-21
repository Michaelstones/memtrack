import { desc, eq, inArray } from "drizzle-orm";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { RiskLevel, Token } from "../type/token.type";
import { ensureMysqlSchema, getDb, isMysqlConfigured } from "./db";
import { memeTokens, telegramSubscribers } from "./schema";

const LOCAL_DATA_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), "memtrack-data")
  : path.join(process.cwd(), ".data");
const LOCAL_DATA_FILE = path.join(LOCAL_DATA_DIR, "tokens.json");
const MAX_LOCAL_TOKENS = 250;
const LOCAL_SUBSCRIBERS_FILE = path.join(LOCAL_DATA_DIR, "telegram-subscribers.json");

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
