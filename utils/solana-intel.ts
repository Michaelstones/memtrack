import type { RiskLevel } from "../type/token.type";
import { getQuickTradeLinks } from "./referrals";
import {
  getTelegramSubscriberSettings,
  type UpsertTokenInput,
} from "./store";
import { sendTelegramMessage } from "./telegram";
import { ALERT_PROFILES, escapeTelegramHtml } from "./telegram-bot";

export const PUMP_FUN_PROGRAM_ID = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
export const PUMP_SWAP_PROGRAM_ID = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";

const TRACKED_PROGRAMS = new Set([PUMP_FUN_PROGRAM_ID, PUMP_SWAP_PROGRAM_ID]);

const IGNORED_MINTS = new Set([
  "So11111111111111111111111111111111111111112", // Wrapped SOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
]);

export interface DexScreenerPair {
  chainId?: string;
  dexId?: string;
  url?: string;
  pairAddress?: string;
  baseToken?: {
    address?: string;
    name?: string;
    symbol?: string;
  };
  priceUsd?: string;
  liquidity?: { usd?: number };
  volume?: { h24?: number };
  priceChange?: { m5?: number; h1?: number };
  fdv?: number;
  marketCap?: number;
  pairCreatedAt?: number;
  info?: { imageUrl?: string };
}

interface RugCheckReportSummary {
  score?: number;
  score_normalised?: number;
  rugged?: boolean;
  risks?: Array<{
    name?: string;
    description?: string;
    level?: string;
    score?: number;
  }>;
}

export interface HeliusAssetMetadata {
  name: string | null;
  symbol: string | null;
  imageUrl: string | null;
  mintAuthorityActive: boolean;
  freezeAuthorityActive: boolean;
}

export interface HeliusWebhookEvent {
  type?: string;
  source?: string;
  signature?: string;
  feePayer?: string;
  timestamp?: number;
  accountData?: Array<{
    account?: string;
    mint?: string;
    tokenBalanceChanges?: Array<{ mint?: string }>;
  }>;
  tokenTransfers?: Array<{
    mint?: string;
    fromUserAccount?: string;
    toUserAccount?: string;
  }>;
  instructions?: Array<{
    programId?: string;
    accounts?: string[];
    innerInstructions?: Array<{ programId?: string; accounts?: string[] }>;
  }>;
  events?: {
    swap?: {
      tokenInputs?: Array<{ mint?: string }>;
      tokenOutputs?: Array<{ mint?: string }>;
    };
  };
  transaction?: {
    message?: {
      accountKeys?: Array<string | { pubkey?: string }>;
    };
    meta?: {
      programIds?: string[];
    };
  };
}

function collectProgramIds(event: HeliusWebhookEvent): Set<string> {
  const ids = new Set<string>();

  for (const id of event.transaction?.meta?.programIds ?? []) {
    if (id) ids.add(id);
  }
  for (const ix of event.instructions ?? []) {
    if (ix.programId) ids.add(ix.programId);
    for (const acc of ix.accounts ?? []) {
      if (acc) ids.add(acc);
    }
    for (const inner of ix.innerInstructions ?? []) {
      if (inner.programId) ids.add(inner.programId);
      for (const acc of inner.accounts ?? []) {
        if (acc) ids.add(acc);
      }
    }
  }
  for (const key of event.transaction?.message?.accountKeys ?? []) {
    const pubkey = typeof key === "string" ? key : key?.pubkey;
    if (pubkey) ids.add(pubkey);
  }
  for (const acct of event.accountData ?? []) {
    if (acct.account) ids.add(acct.account);
  }

  return ids;
}

/**
 * Extracts candidate non-base Solana mints and event timestamp from Helius Enhanced or Raw payloads.
 */
export function extractHeliusCandidates(
  event: HeliusWebhookEvent,
  requirePumpProgram = true
): Array<{ mint: string; timestampMs: number }> {
  if (requirePumpProgram) {
    const programs = collectProgramIds(event);
    const matchesTracked =
      event.source === "PUMP_FUN" ||
      event.source === "PUMP_AMM" ||
      Array.from(TRACKED_PROGRAMS).some((p) => programs.has(p));

    if (!matchesTracked) return [];
  }

  const rawTs = Number(event.timestamp ?? 0);
  const timestampMs =
    rawTs > 0 ? (rawTs < 1e12 ? rawTs * 1000 : rawTs) : Date.now();

  const mints = new Set<string>();

  for (const transfer of event.tokenTransfers ?? []) {
    if (transfer.mint && !IGNORED_MINTS.has(transfer.mint)) {
      mints.add(transfer.mint);
    }
  }
  for (const acct of event.accountData ?? []) {
    if (acct.mint && !IGNORED_MINTS.has(acct.mint)) {
      mints.add(acct.mint);
    }
    for (const change of acct.tokenBalanceChanges ?? []) {
      if (change.mint && !IGNORED_MINTS.has(change.mint)) {
        mints.add(change.mint);
      }
    }
  }
  for (const input of event.events?.swap?.tokenInputs ?? []) {
    if (input.mint && !IGNORED_MINTS.has(input.mint)) mints.add(input.mint);
  }
  for (const output of event.events?.swap?.tokenOutputs ?? []) {
    if (output.mint && !IGNORED_MINTS.has(output.mint)) mints.add(output.mint);
  }

  return Array.from(mints).map((mint) => ({ mint, timestampMs }));
}

export function extractHeliusMints(
  event: HeliusWebhookEvent,
  requirePumpProgram = true
): string[] {
  return extractHeliusCandidates(event, requirePumpProgram).map((c) => c.mint);
}

export function extractHeliusAccountAddresses(
  event: HeliusWebhookEvent,
): string[] {
  const accounts = new Set<string>();
  if (event.feePayer) accounts.add(event.feePayer);
  for (const account of event.accountData ?? []) {
    if (account.account) accounts.add(account.account);
  }
  for (const key of event.transaction?.message?.accountKeys ?? []) {
    const address = typeof key === "string" ? key : key?.pubkey;
    if (address) accounts.add(address);
  }
  for (const transfer of event.tokenTransfers ?? []) {
    if (transfer.fromUserAccount) accounts.add(transfer.fromUserAccount);
    if (transfer.toUserAccount) accounts.add(transfer.toUserAccount);
  }
  return Array.from(accounts);
}

/**
 * Fetches on-chain token metadata and authority state via Helius DAS `getAsset`.
 */
export async function fetchHeliusAsset(
  mint: string
): Promise<HeliusAssetMetadata | null> {
  const apiKey = process.env.HELIUS_API_KEY?.trim();
  if (!apiKey) return null;

  try {
    const res = await fetch(
      `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "memtrack-asset",
          method: "getAsset",
          params: { id: mint },
        }),
        signal: AbortSignal.timeout(4500),
        cache: "no-store",
      }
    );
    if (!res.ok) return null;

    const payload = (await res.json()) as {
      result?: {
        content?: {
          metadata?: { name?: string; symbol?: string };
          links?: { image?: string };
          files?: Array<{ uri?: string }>;
        };
        token_info?: {
          symbol?: string;
          mint_authority?: string | null;
          freeze_authority?: string | null;
        };
      };
    };

    const asset = payload.result;
    if (!asset) return null;

    return {
      name: asset.content?.metadata?.name?.trim() || null,
      symbol:
        asset.content?.metadata?.symbol?.trim() ||
        asset.token_info?.symbol?.trim() ||
        null,
      imageUrl:
        asset.content?.links?.image ||
        asset.content?.files?.[0]?.uri ||
        null,
      mintAuthorityActive: Boolean(asset.token_info?.mint_authority),
      freezeAuthorityActive: Boolean(asset.token_info?.freeze_authority),
    };
  } catch {
    return null;
  }
}

/**
 * Queries DEXScreener in batches (up to 30 mints/call) and keeps the highest-liquidity Solana pair per mint.
 */
export async function fetchBestSolanaPairs(
  mints: string[]
): Promise<Map<string, DexScreenerPair>> {
  const bestByMint = new Map<string, DexScreenerPair>();
  const unique = Array.from(new Set(mints.filter((m) => m && !IGNORED_MINTS.has(m))));

  for (let i = 0; i < unique.length; i += 30) {
    const chunk = unique.slice(i, i + 30);
    try {
      const res = await fetch(
        `https://api.dexscreener.com/latest/dex/tokens/${chunk.join(",")}`,
        { signal: AbortSignal.timeout(6000), cache: "no-store" }
      );
      if (!res.ok) continue;

      const data = (await res.json()) as { pairs?: DexScreenerPair[] | null };
      for (const pair of data.pairs ?? []) {
        if (pair.chainId !== "solana") continue;
        const baseAddr = pair.baseToken?.address;
        if (!baseAddr || IGNORED_MINTS.has(baseAddr)) continue;

        const existing = bestByMint.get(baseAddr);
        const currentLiq = pair.liquidity?.usd ?? 0;
        const existingLiq = existing?.liquidity?.usd ?? -1;
        if (!existing || currentLiq > existingLiq) {
          bestByMint.set(baseAddr, pair);
        }
      }
    } catch {
      // Skip timed-out/failed batch without aborting remaining chunks
    }
  }

  return bestByMint;
}

export async function fetchRugCheckSummary(mint: string): Promise<{
  riskLevel: RiskLevel;
  riskScore: number | null;
  riskFlags: string[];
}> {
  try {
    const res = await fetch(
      `https://api.rugcheck.xyz/v1/tokens/${encodeURIComponent(mint)}/report/summary`,
      { signal: AbortSignal.timeout(4500), cache: "no-store" }
    );
    if (!res.ok) {
      return { riskLevel: "unknown", riskScore: null, riskFlags: [] };
    }

    const summary = (await res.json()) as RugCheckReportSummary;
    const rawScore =
      typeof summary.score_normalised === "number"
        ? summary.score_normalised
        : typeof summary.score === "number"
          ? summary.score
          : null;

    const risks = summary.risks ?? [];
    const hasDanger = Boolean(summary.rugged) || risks.some((r) => r.level === "danger");
    const hasWarn = risks.some((r) => r.level === "warn");

    let riskLevel: RiskLevel = "low";
    if (hasDanger || (rawScore !== null && rawScore >= 60)) {
      riskLevel = "high";
    } else if (hasWarn || (rawScore !== null && rawScore >= 25)) {
      riskLevel = "medium";
    }

    const riskFlags = risks
      .map((r) => r.name?.trim())
      .filter((name): name is string => Boolean(name))
      .slice(0, 4);

    return {
      riskLevel,
      riskScore: rawScore,
      riskFlags,
    };
  } catch {
    return { riskLevel: "unknown", riskScore: null, riskFlags: [] };
  }
}

export async function buildTokenInput(
  mint: string,
  pair: DexScreenerPair | undefined,
  source: "webhook" | "sync",
  fallbackTimestampMs?: number
): Promise<UpsertTokenInput | null> {
  const [safety, heliusAsset] = await Promise.all([
    fetchRugCheckSummary(mint),
    fetchHeliusAsset(mint),
  ]);

  if (!pair && !heliusAsset) return null;

  const extraFlags = [...safety.riskFlags];
  if (heliusAsset?.mintAuthorityActive && !extraFlags.some((f) => /mint/i.test(f))) {
    extraFlags.push("Mint Auth Active");
  }
  if (heliusAsset?.freezeAuthorityActive && !extraFlags.some((f) => /freeze/i.test(f))) {
    extraFlags.push("Freeze Auth Active");
  }

  let riskLevel = safety.riskLevel;
  if (
    riskLevel === "unknown" &&
    (heliusAsset?.mintAuthorityActive || heliusAsset?.freezeAuthorityActive)
  ) {
    riskLevel = "medium";
  }

  return {
    address: mint,
    name:
      pair?.baseToken?.name?.trim() ||
      heliusAsset?.name ||
      "Unknown Token",
    symbol:
      pair?.baseToken?.symbol?.trim() ||
      heliusAsset?.symbol ||
      "???",
    priceUsd: pair ? Number.parseFloat(pair.priceUsd ?? "0") || 0 : 0,
    marketCap: pair ? Number(pair.marketCap ?? pair.fdv ?? 0) || 0 : 0,
    fdv: pair ? Number(pair.fdv ?? pair.marketCap ?? 0) || 0 : 0,
    liquidityUsd: pair ? Number(pair.liquidity?.usd ?? 0) || 0 : 0,
    volume24h: pair ? Number(pair.volume?.h24 ?? 0) || 0 : 0,
    priceChange5m:
      typeof pair?.priceChange?.m5 === "number" ? pair.priceChange.m5 : null,
    priceChange1h:
      typeof pair?.priceChange?.h1 === "number" ? pair.priceChange.h1 : null,
    dexId: pair?.dexId || "pumpfun",
    pairAddress: pair?.pairAddress || "",
    dexscreenerUrl: pair?.url || `https://dexscreener.com/solana/${mint}`,
    imageUrl: pair?.info?.imageUrl || heliusAsset?.imageUrl || null,
    pairCreatedAt:
      Number(pair?.pairCreatedAt ?? fallbackTimestampMs ?? Date.now()) ||
      Date.now(),
    riskLevel,
    riskScore: safety.riskScore,
    riskFlags: extraFlags.slice(0, 4),
    source,
  };
}

/**
 * Ensures Telegram alerts only fire once for fresh tokens with real pool pricing & liquidity.
 */
export function evaluateAlertEligibility(token: UpsertTokenInput): {
  eligible: boolean;
  reason?: string;
} {
  const maxMc = Number(process.env.ALERT_MAX_MARKET_CAP ?? "250000") || 250000;
  const minLiq = Number(process.env.ALERT_MIN_LIQUIDITY ?? "3000") || 3000;
  const maxAgeMin = Number(process.env.ALERT_MAX_AGE_MINUTES ?? "60") || 60;

  if (token.priceUsd <= 0 || token.marketCap <= 0) {
    return { eligible: false, reason: "Pool metrics not indexed yet" };
  }
  const isBondingCurve =
    token.dexId === "pumpfun" && token.liquidityUsd === 0;
  if (isBondingCurve) {
    if (token.marketCap < minLiq) {
      return {
        eligible: false,
        reason: `Bonding curve MC below $${minLiq}`,
      };
    }
  } else if (token.liquidityUsd < minLiq) {
    return { eligible: false, reason: `Liquidity below $${minLiq}` };
  }
  if (token.marketCap > maxMc) {
    return { eligible: false, reason: `Market cap above $${maxMc}` };
  }

  const ageMs = Date.now() - token.pairCreatedAt;
  if (maxAgeMin > 0 && ageMs > maxAgeMin * 60_000) {
    return { eligible: false, reason: `Token older than ${maxAgeMin}m` };
  }

  return { eligible: true };
}

/**
 * Pulls latest active Solana tokens from DEXScreener profiles & boosts so the dashboard
 * has live real-world token intelligence even before a Helius webhook fires.
 */
export async function discoverLiveSolanaTokens(
  limit = 15
): Promise<UpsertTokenInput[]> {
  const candidateMints: string[] = [];

  const feedUrls = [
    "https://api.dexscreener.com/token-profiles/latest/v1",
    "https://api.dexscreener.com/token-boosts/latest/v1",
  ];

  const feedResults = await Promise.allSettled(
    feedUrls.map(async (url) => {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      });
      if (!res.ok) return [];
      const items = (await res.json()) as Array<{
        chainId?: string;
        tokenAddress?: string;
      }>;
      return Array.isArray(items) ? items : [];
    })
  );

  for (const result of feedResults) {
    if (result.status !== "fulfilled") continue;
    for (const item of result.value) {
      if (
        item.chainId === "solana" &&
        item.tokenAddress &&
        !IGNORED_MINTS.has(item.tokenAddress)
      ) {
        candidateMints.push(item.tokenAddress);
      }
    }
  }

  const uniqueMints = Array.from(new Set(candidateMints)).slice(0, limit * 2);
  if (uniqueMints.length === 0) return [];

  const pairsByMint = await fetchBestSolanaPairs(uniqueMints);
  const matched = uniqueMints
    .map((mint) => ({ mint, pair: pairsByMint.get(mint) }))
    .filter((entry): entry is { mint: string; pair: DexScreenerPair } =>
      Boolean(entry.pair)
    )
    .slice(0, limit);

  const built = await Promise.all(
    matched.map(({ mint, pair }) => buildTokenInput(mint, pair, "sync"))
  );
  return built.filter((t): t is UpsertTokenInput => Boolean(t));
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeTelegramHref(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url
      .toString()
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;");
  } catch {
    return null;
  }
}

export function isTelegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim());
}

export async function sendTelegramTokenAlert(
  token: UpsertTokenInput
): Promise<boolean> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) return false;

  const riskBadge =
    token.riskLevel === "low"
      ? "🟢 Low Risk"
      : token.riskLevel === "medium"
        ? "🟡 Medium Risk"
        : token.riskLevel === "high"
          ? "🔴 High Risk"
          : "⚪ Unscored";

  const ageSec = Math.max(0, Math.floor((Date.now() - token.pairCreatedAt) / 1000));
  const ageText =
    ageSec < 60
      ? `${ageSec}s ago`
      : ageSec < 3600
        ? `${Math.floor(ageSec / 60)}m ago`
        : `${Math.floor(ageSec / 3600)}h ago`;

  const links = getQuickTradeLinks(token.address, token.dexscreenerUrl);
  const linkRow = links
    .slice(0, 4)
    .map((link) => {
      const href = escapeTelegramHref(link.href);
      return href ? `<a href="${href}">${escapeHtml(link.label)}</a>` : null;
    })
    .filter((link): link is string => link !== null)
    .join(" · ");

  const flagsText =
    token.riskFlags.length > 0
      ? `\n⚠️ Flags: ${escapeHtml(token.riskFlags.join(", "))}`
      : "";

  const marketCapDisplay =
    token.marketCap > 0
      ? `$${Math.round(token.marketCap).toLocaleString("en-US")}`
      : "Not indexed";
  const liquidityDisplay = token.pairAddress
    ? `$${Math.round(token.liquidityUsd).toLocaleString("en-US")}`
    : "No DEX pool";
  const priceDisplay =
    token.priceUsd > 0 ? `$${token.priceUsd.toFixed(6)}` : "Not indexed";
  const volumeDisplay = token.pairAddress
    ? `$${Math.round(token.volume24h).toLocaleString("en-US")}`
    : "Not indexed";

  const text = [
    `🚨 <b>${escapeHtml(token.name)}</b> ($${escapeHtml(token.symbol)})`,
    `<code>${escapeHtml(token.address)}</code>`,
    `💰 MC: <b>${marketCapDisplay}</b> · Liq: <b>${liquidityDisplay}</b>`,
    `💵 Price: ${priceDisplay} · 24h Vol: ${volumeDisplay}`,
    `⏱️ Age: ${ageText} · DEX: ${escapeHtml(token.dexId)}`,
    `🛡️ Safety: ${riskBadge}${flagsText}`,
    `🔗 ${linkRow}`,
  ].join("\n");

  const subscriberSettings = await getTelegramSubscriberSettings();
  const recipients = new Set(
    subscriberSettings
      .filter((subscriber) => {
        const profile = subscriber.premiumActive
          ? ALERT_PROFILES[subscriber.profile]
          : ALERT_PROFILES.early;
        if (
          token.marketCap > profile.maxMarketCap ||
          token.liquidityUsd < profile.minLiquidity
        ) {
          return false;
        }
        return (
          subscriber.profile !== "conservative" ||
          !subscriber.premiumActive ||
          token.riskLevel === "low"
        );
      })
      .map((subscriber) => subscriber.chatId),
  );
  const adminChatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (adminChatId) recipients.add(adminChatId);
  if (recipients.size === 0) return false;

  const deliveries = await Promise.allSettled(
    Array.from(recipients, (chatId) =>
      sendTelegramMessage(chatId, text, "HTML"),
    ),
  );
  const sentCount = deliveries.filter(
    (delivery) => delivery.status === "fulfilled",
  ).length;
  const failedCount = deliveries.length - sentCount;
  if (failedCount > 0) {
    console.error(`Telegram alert failed for ${failedCount} recipient(s)`);
  }
  return sentCount > 0;
}

export async function sendTelegramWalletLaunchAlert(
  chatId: string,
  walletAddress: string,
  token: UpsertTokenInput,
): Promise<void> {
  const detailsHref =
    escapeTelegramHref(token.dexscreenerUrl) ??
    `https://dexscreener.com/solana/${token.address}`;
  const text = [
    "🛰️ <b>Tracked deployer launch</b>",
    `Wallet: <code>${escapeTelegramHtml(walletAddress)}</code>`,
    `Token: <b>${escapeTelegramHtml(token.name)}</b> ($${escapeTelegramHtml(token.symbol)})`,
    `<code>${escapeTelegramHtml(token.address)}</code>`,
    token.marketCap > 0
      ? `Market cap: <b>$${Math.round(token.marketCap).toLocaleString("en-US")}</b>`
      : "Market data: not indexed yet",
    token.riskFlags.length > 0
      ? `Risk flags: ${escapeTelegramHtml(token.riskFlags.join(", "))}`
      : `RugCheck: ${token.riskLevel}`,
    `<a href="${detailsHref}">Open token details</a>`,
  ].join("\n");
  await sendTelegramMessage(chatId, text, "HTML");
}
