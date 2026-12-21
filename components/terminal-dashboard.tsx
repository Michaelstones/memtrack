"use client";

import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Database,
  ExternalLink,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Send,
  Webhook,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type {
  RecentTokensResponse,
  RiskLevel,
  Token,
} from "../type/token.type";
import { getQuickTradeLinks } from "../utils/referrals";
import { CopyAddressButton } from "./copy-address-button";
import { Skeleton } from "./skeleton";

type SortKey =
  | "pairCreatedAt"
  | "marketCap"
  | "liquidityUsd"
  | "volume24h"
  | "priceChange5m";
type SortDir = "ascending" | "descending";

const WATCHLIST_STORAGE_KEY = "memtrack.watchlist.v1";
const MAX_WATCHLIST_SIZE = 200;
const WATCHLIST_CHANGE_EVENT = "memtrack:watchlist-change";
const WATCHLIST_READ_ERROR = "memtrack:watchlist-read-error";

function subscribeToWatchlist(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(WATCHLIST_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(WATCHLIST_CHANGE_EVENT, onChange);
  };
}

function getWatchlistSnapshot(): string {
  try {
    return window.localStorage.getItem(WATCHLIST_STORAGE_KEY) ?? "[]";
  } catch {
    return WATCHLIST_READ_ERROR;
  }
}

function getServerWatchlistSnapshot(): string {
  return "[]";
}

function parseWatchlistSnapshot(snapshot: string): {
  addresses: Set<string>;
  error: string | null;
} {
  if (snapshot === WATCHLIST_READ_ERROR) {
    return {
      addresses: new Set(),
      error: "Saved watchlist could not be read in this browser.",
    };
  }

  try {
    const parsed: unknown = JSON.parse(snapshot);
    if (
      !Array.isArray(parsed) ||
      parsed.some(
        (address) =>
          typeof address !== "string" ||
          address.length === 0 ||
          address.length > 64,
      )
    ) {
      throw new Error("Saved watchlist has an invalid format");
    }
    return {
      addresses: new Set(parsed.slice(0, MAX_WATCHLIST_SIZE)),
      error: null,
    };
  } catch (err) {
    console.error("Could not parse saved watchlist:", err);
    return {
      addresses: new Set(),
      error: "Saved watchlist could not be loaded in this browser.",
    };
  }
}

function formatUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "$0";
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  if (value >= 1) return `$${value.toFixed(2)}`;
  if (value >= 0.0001) return `$${value.toFixed(5)}`;
  return `$${value.toExponential(2)}`;
}

function formatRelativeTime(timestampMs: number, nowMs: number): string {
  if (!timestampMs || !Number.isFinite(timestampMs)) return "Unknown";
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

function RiskBadge({
  level,
  score,
  flags,
}: {
  level: RiskLevel;
  score: number | null;
  flags: string[];
}) {
  const styles: Record<RiskLevel, string> = {
    low: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    medium: "border-amber-500/30 bg-amber-500/10 text-amber-300",
    high: "border-rose-500/30 bg-rose-500/10 text-rose-300",
    unknown: "border-zinc-700 bg-zinc-800/60 text-zinc-400",
  };

  const label =
    level === "low"
      ? "Low Risk"
      : level === "medium"
        ? "Caution"
        : level === "high"
          ? "High Risk"
          : "Unscored";

  return (
    <div className="flex flex-col gap-1">
      <span
        className={`inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${styles[level]}`}
      >
        {level === "low" ? (
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
        ) : level === "high" ? (
          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>{label}</span>
        {score !== null && <span className="opacity-75">({score})</span>}
      </span>
      {flags.length > 0 && (
        <span
          className="max-w-47.5 truncate text-[11px] text-zinc-400"
          title={flags.join(" · ")}
        >
          {flags.join(" · ")}
        </span>
      )}
    </div>
  );
}

export function TerminalDashboard() {
  const captionId = useId();
  const [tokens, setTokens] = useState<Token[]>([]);
  const [meta, setMeta] = useState<Omit<RecentTokensResponse, "tokens">>({
    storage: "local",
    total: 0,
    telegramConfigured: false,
    webhookProtected: false,
  });

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [testNotice, setTestNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showWatchlist, setShowWatchlist] = useState(false);
  const [watchlistActionError, setWatchlistActionError] = useState<
    string | null
  >(null);

  const [search, setSearch] = useState("");
  const [maxMc, setMaxMc] = useState<string>("0");
  const [minLiq, setMinLiq] = useState<string>("0");
  const [riskFilter, setRiskFilter] = useState<string>("all");

  const [sortKey, setSortKey] = useState<SortKey>("pairCreatedAt");
  const [sortDir, setSortDir] = useState<SortDir>("descending");
  const [sortAnnouncement, setSortAnnouncement] = useState("");

  const autoSyncedOnce = useRef(false);
  const telegramBotUrl =
    process.env.NEXT_PUBLIC_TELEGRAM_BOT_URL?.trim() ||
    "https://t.me/MeMeAltBot";
  const watchlistSnapshot = useSyncExternalStore(
    subscribeToWatchlist,
    getWatchlistSnapshot,
    getServerWatchlistSnapshot,
  );
  const { addresses: watchlist, error: watchlistLoadError } = useMemo(
    () => parseWatchlistSnapshot(watchlistSnapshot),
    [watchlistSnapshot],
  );
  const watchlistError = watchlistActionError ?? watchlistLoadError;

  const fetchTokens = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        limit: showWatchlist ? "200" : "60",
      });
      if (!showWatchlist) {
        if (search.trim()) params.set("search", search.trim());
        if (maxMc !== "0") params.set("maxMc", maxMc);
        if (minLiq !== "0") params.set("minLiq", minLiq);
        if (riskFilter !== "all") params.set("risk", riskFilter);
      }

      const res = await fetch(`/api/recent?${params.toString()}`, {
        cache: "no-store",
      });
      const data = (await res.json()) as RecentTokensResponse & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }

      setTokens(Array.isArray(data.tokens) ? data.tokens : []);
      setMeta({
        storage: data.storage ?? "local",
        total: data.total ?? 0,
        telegramConfigured: Boolean(data.telegramConfigured),
        webhookProtected: Boolean(data.webhookProtected),
      });
      setError(null);
      return data.total ?? 0;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load tokens");
      return -1;
    } finally {
      setLoading(false);
    }
  }, [search, maxMc, minLiq, riskFilter, showWatchlist]);

  const handleSyncLive = useCallback(async () => {
    setSyncing(true);
    setError(null);
    try {
      const res = await fetch("/api/recent", { method: "POST" });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Live Solana sync failed");
      }
      await fetchTokens();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Live sync failed");
    } finally {
      setSyncing(false);
    }
  }, [fetchTokens]);

  const handleTestWebhook = useCallback(async () => {
    setTestingWebhook(true);
    setTestNotice(null);
    setError(null);
    try {
      const res = await fetch("/api/webhook/test", { method: "POST" });
      const data = (await res.json()) as {
        error?: string;
        token?: { name: string; symbol: string };
        telegramSent?: boolean;
        telegramConfigured?: boolean;
      };
      if (!res.ok) {
        throw new Error(data.error || "Webhook test failed");
      }
      setTestNotice(
        `Simulated Helius event for ${data.token?.name ?? "token"} ($${data.token?.symbol ?? ""}) — Telegram: ${
          data.telegramSent
            ? "Sent!"
            : data.telegramConfigured
              ? "Failed (check bot/chat)"
              : "Not configured"
        }`,
      );
      await fetchTokens();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Webhook test failed");
    } finally {
      setTestingWebhook(false);
    }
  }, [fetchTokens]);

  useEffect(() => {
    let active = true;
    (async () => {
      const total = await fetchTokens();
      if (active && total === 0 && !autoSyncedOnce.current) {
        autoSyncedOnce.current = true;
        await handleSyncLive();
      }
    })();
    return () => {
      active = false;
    };
  }, [fetchTokens, handleSyncLive]);

  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 5000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(() => {
      fetchTokens();
    }, 20_000);
    return () => clearInterval(interval);
  }, [autoRefresh, fetchTokens]);

  const sortedTokens = useMemo(() => {
    const factor = sortDir === "ascending" ? 1 : -1;
    return [...tokens].sort((a, b) => {
      const av = a[sortKey] ?? -Infinity;
      const bv = b[sortKey] ?? -Infinity;
      return factor * (Number(av) - Number(bv));
    });
  }, [tokens, sortKey, sortDir]);

  const visibleTokens = useMemo(
    () =>
      showWatchlist
        ? sortedTokens.filter((token) => watchlist.has(token.address))
        : sortedTokens,
    [sortedTokens, showWatchlist, watchlist],
  );

  const stats = useMemo(() => {
    const lowRiskCount = tokens.filter((t) => t.riskLevel === "low").length;
    const totalVol = tokens.reduce((acc, t) => acc + (t.volume24h || 0), 0);
    const avgLiq =
      tokens.length > 0
        ? tokens.reduce((acc, t) => acc + (t.liquidityUsd || 0), 0) /
          tokens.length
        : 0;
    return { lowRiskCount, totalVol, avgLiq };
  }, [tokens]);

  function toggleSort(nextKey: SortKey, label: string) {
    const nextDir: SortDir =
      sortKey === nextKey && sortDir === "descending"
        ? "ascending"
        : "descending";
    setSortKey(nextKey);
    setSortDir(nextDir);
    setSortAnnouncement(
      `Sorted by ${label}, ${nextDir}, ${visibleTokens.length} tokens`,
    );
  }

  function toggleWatchlist(address: string) {
    const next = new Set(watchlist);
    if (next.has(address)) {
      next.delete(address);
    } else {
      if (next.size >= MAX_WATCHLIST_SIZE) {
        setWatchlistActionError(
          `Watchlist is limited to ${MAX_WATCHLIST_SIZE} tokens.`,
        );
        return;
      }
      next.add(address);
    }

    try {
      window.localStorage.setItem(
        WATCHLIST_STORAGE_KEY,
        JSON.stringify(Array.from(next)),
      );
      setWatchlistActionError(null);
      window.dispatchEvent(new Event(WATCHLIST_CHANGE_EVENT));
    } catch (err) {
      console.error("Could not save watchlist:", err);
      setWatchlistActionError(
        "Watchlist could not be saved in this browser. Check storage settings and try again.",
      );
    }
  }

  function clearWatchlist() {
    try {
      window.localStorage.removeItem(WATCHLIST_STORAGE_KEY);
      setWatchlistActionError(null);
      window.dispatchEvent(new Event(WATCHLIST_CHANGE_EVENT));
    } catch (err) {
      console.error("Could not clear saved watchlist:", err);
      setWatchlistActionError(
        "Could not clear the saved watchlist in this browser.",
      );
    }
  }

  function renderSortHeader(
    columnKey: SortKey,
    label: string,
    align: "left" | "right" = "right",
  ) {
    const isSorted = sortKey === columnKey;
    return (
      <th
        scope="col"
        aria-sort={isSorted ? sortDir : undefined}
        className={`whitespace-nowrap px-3 py-3 text-xs font-semibold uppercase tracking-wider text-zinc-400 ${
          align === "right" ? "text-right" : "text-left"
        }`}
      >
        <button
          type="button"
          onClick={() => toggleSort(columnKey, label)}
          title={`Sort by ${label}`}
          className={`inline-flex min-h-6 items-center gap-1 rounded px-1 py-0.5 transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
            isSorted ? "text-emerald-300" : ""
          }`}
        >
          <span>{label}</span>
          {isSorted ? (
            sortDir === "ascending" ? (
              <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
            )
          ) : (
            <ArrowUpDown className="h-3 w-3 opacity-50" aria-hidden="true" />
          )}
        </button>
      </th>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        {/* Top Header */}
        <header className="mb-6 flex flex-col gap-4 border-b border-zinc-800/80 pb-6 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
                <Activity className="h-5 w-5" aria-hidden="true" />
              </span>
              <h1 className="text-2xl font-bold tracking-tight text-white">
                MemTrack Terminal
              </h1>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                Solana Live
              </span>
            </div>
            <p className="mt-1.5 text-sm text-zinc-400">
              Deduplicated Pump.fun &amp; Solana token radar with RugCheck
              safety scoring and instant terminal execution links.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {telegramBotUrl?.startsWith("https://t.me/") && (
              <a
                href={telegramBotUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/20"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                MemeCoinWatcher on Telegram
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300">
              <Database
                className="h-3.5 w-3.5 text-sky-400"
                aria-hidden="true"
              />
              {meta.storage === "mysql"
                ? "MySQL Connected"
                : "Local JSON Store"}
            </span>

            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              aria-pressed={autoRefresh}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                autoRefresh
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                  : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  autoRefresh ? "animate-pulse bg-emerald-400" : "bg-zinc-600"
                }`}
              />
              Auto-Refresh {autoRefresh ? "ON" : "OFF"}
            </button>

            <button
              type="button"
              onClick={handleSyncLive}
              disabled={syncing}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              {syncing ? "Syncing Solana..." : "Sync Live Tokens"}
            </button>
          </div>
        </header>

        {/* KPI Cards */}
        <section
          aria-label="Market summary"
          className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4"
        >
          <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/70 p-4">
            <p className="text-xs font-medium text-zinc-400">Tracked Tokens</p>
            <p className="mt-1 text-2xl font-bold text-white">
              {tokens.length}
            </p>
            <p className="mt-0.5 text-xs text-zinc-500">
              {meta.total} total stored
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/70 p-4">
            <p className="text-xs font-medium text-zinc-400">
              Low-Risk Signals
            </p>
            <p className="mt-1 text-2xl font-bold text-emerald-400">
              {stats.lowRiskCount}
            </p>
            <p className="mt-0.5 text-xs text-zinc-500">Scored via RugCheck</p>
          </div>
          <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/70 p-4">
            <p className="text-xs font-medium text-zinc-400">
              Avg Pool Liquidity
            </p>
            <p className="mt-1 text-2xl font-bold text-white">
              {formatUsd(stats.avgLiq)}
            </p>
            <p className="mt-0.5 text-xs text-zinc-500">
              Highest-liq Solana pair
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/70 p-4">
            <p className="text-xs font-medium text-zinc-400">
              Combined 24h Vol
            </p>
            <p className="mt-1 text-2xl font-bold text-sky-400">
              {formatUsd(stats.totalVol)}
            </p>
            <p className="mt-0.5 text-xs text-zinc-500">
              Across displayed tokens
            </p>
          </div>
        </section>

        <section className="mb-5 flex flex-col gap-4 rounded-xl border border-emerald-500/20 bg-gradient-to-r from-emerald-500/10 via-zinc-900/80 to-sky-500/10 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-300">
              Free launch radar
            </p>
            <h2 className="mt-1 text-base font-semibold text-white">
              Save tokens to your watchlist and come back to the signals that matter.
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Your list stays in this browser (up to 200 tokens). Start the bot
              and send /start for free launch alerts. Planned Premium: $5/month
              for custom alerts and wallet/deployer monitoring; subscriptions
              are not available yet.
            </p>
          </div>
          {telegramBotUrl?.startsWith("https://t.me/") ? (
            <a
              href={telegramBotUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-emerald-400 px-4 py-2 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-300"
            >
              Start free Telegram alerts
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          ) : (
            <span className="shrink-0 text-xs text-zinc-500">
              Telegram invite link coming soon
            </span>
          )}
        </section>

        {/* Pipeline Status & Filters */}
        <section className="mb-5 flex flex-col gap-3 rounded-xl border border-zinc-800/90 bg-zinc-900/60 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-500"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, ticker, or mint address..."
              aria-label="Search tokens"
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 py-2 pr-3 pl-9 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="group"
              aria-label="Token list view"
              className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-1"
            >
              <button
                type="button"
                aria-pressed={!showWatchlist}
                onClick={() => setShowWatchlist(false)}
                className={`min-h-8 rounded-md px-2.5 text-xs font-medium transition ${
                  !showWatchlist
                    ? "bg-zinc-800 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                All tokens
              </button>
              <button
                type="button"
                aria-pressed={showWatchlist}
                onClick={() => setShowWatchlist(true)}
                className={`min-h-8 rounded-md px-2.5 text-xs font-medium transition ${
                  showWatchlist
                    ? "bg-emerald-500/20 text-emerald-200"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Watchlist ({watchlist.size})
              </button>
            </div>
            <label className="flex items-center gap-1.5 text-xs text-zinc-400">
              <span>Max MC</span>
              <select
                value={maxMc}
                onChange={(e) => setMaxMc(e.target.value)}
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
              >
                <option value="0">Any</option>
                <option value="50000">&lt; $50K</option>
                <option value="250000">&lt; $250K</option>
                <option value="1000000">&lt; $1M</option>
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-xs text-zinc-400">
              <span>Min Liq</span>
              <select
                value={minLiq}
                onChange={(e) => setMinLiq(e.target.value)}
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
              >
                <option value="0">Any</option>
                <option value="3000">&gt; $3K</option>
                <option value="10000">&gt; $10K</option>
                <option value="50000">&gt; $50K</option>
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-xs text-zinc-400">
              <span>Safety</span>
              <select
                value={riskFilter}
                onChange={(e) => setRiskFilter(e.target.value)}
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
              >
                <option value="all">All Levels</option>
                <option value="low">Low Risk Only</option>
                <option value="medium">Caution</option>
                <option value="high">High Risk</option>
              </select>
            </label>
          </div>
        </section>

        {error && (
          <div
            role="alert"
            className="mb-5 flex items-center justify-between rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={fetchTokens}
              className="rounded-md bg-rose-500/20 px-2.5 py-1 text-xs font-medium hover:bg-rose-500/30"
            >
              Retry
            </button>
          </div>
        )}

        {watchlistError && (
          <div
            role="alert"
            className="mb-5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"
          >
            {watchlistError}
          </div>
        )}

        {showWatchlist && (watchlist.size > 0 || watchlistLoadError) && (
          <div className="mb-3 flex justify-end">
            <button
              type="button"
              onClick={clearWatchlist}
              className="rounded-md px-2.5 py-1.5 text-xs text-zinc-400 transition hover:bg-zinc-800 hover:text-white"
            >
              Clear watchlist
            </button>
          </div>
        )}

        {/* Accessible Sortable Data Table */}
        <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/50 shadow-xl">
          <div role="status" className="sr-only">
            {sortAnnouncement}
          </div>

          {loading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton
                  key={i}
                  className="h-14 w-full rounded-xl bg-zinc-800/80"
                />
              ))}
            </div>
          ) : visibleTokens.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
              <Sparkles
                className="mb-3 h-8 w-8 text-emerald-400"
                aria-hidden="true"
              />
              <p className="text-base font-medium text-zinc-200">
                {showWatchlist
                  ? watchlist.size === 0
                    ? "Your watchlist is empty"
                    : "No saved tokens are in the current data set"
                  : "No tokens match the current filters"}
              </p>
              <p className="mt-1 text-sm text-zinc-400">
                {showWatchlist
                  ? watchlist.size === 0
                    ? "Star tokens to keep them handy in this browser."
                    : "The saved addresses may be outside the latest 200 stored tokens. Clear the watchlist or return to all tokens."
                  : "Click “Sync Live Tokens” to pull active Solana pairs or loosen your filters."}
              </p>
            </div>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby={captionId}
              className="overflow-x-auto focus:outline-none"
            >
              <table className="min-w-[940px] w-full border-collapse text-left">
                <caption id={captionId} className="sr-only">
                  Live Solana meme tokens with market cap, liquidity, RugCheck
                  safety score, and quick trade links
                </caption>
                <thead className="border-b border-zinc-800 bg-zinc-900/95">
                  <tr>
                    <th
                      scope="col"
                      className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-zinc-400"
                    >
                      Token / Mint
                    </th>
                    {renderSortHeader("marketCap", "Market Cap")}
                    {renderSortHeader("liquidityUsd", "Liquidity")}
                    {renderSortHeader("volume24h", "24h Vol")}
                    {renderSortHeader("priceChange5m", "5m %")}
                    <th
                      scope="col"
                      className="px-3 py-3 text-xs font-semibold uppercase tracking-wider text-zinc-400"
                    >
                      Safety (RugCheck)
                    </th>
                    {renderSortHeader("pairCreatedAt", "Age")}
                    <th
                      scope="col"
                      className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-zinc-400"
                    >
                      Quick Trade &amp; Intel
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/80 text-sm">
                  {visibleTokens.map((token) => {
                    const links = getQuickTradeLinks(
                      token.address,
                      token.dexscreenerUrl,
                    );
                    const isWatched = watchlist.has(token.address);
                    const createdIso = token.pairCreatedAt
                      ? new Date(token.pairCreatedAt).toISOString()
                      : token.createdAt;

                    return (
                      <tr
                        key={token.address}
                        className="transition-colors hover:bg-zinc-800/40"
                      >
                        <th scope="row" className="px-4 py-3.5 font-normal">
                          <div className="flex items-center gap-3">
                            {token.imageUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={token.imageUrl}
                                alt=""
                                width={36}
                                height={36}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                className="h-9 w-9 shrink-0 rounded-full border border-zinc-700 object-cover"
                              />
                            ) : (
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-800 text-xs font-bold text-emerald-300">
                                {token.symbol.slice(0, 3)}
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="max-w-[150px] truncate font-semibold text-white">
                                  {token.name}
                                </span>
                                <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[11px] font-medium text-emerald-300">
                                  ${token.symbol}
                                </span>
                              </div>
                              <div className="mt-1 flex items-center gap-2">
                                <CopyAddressButton
                                  value={token.address}
                                  label={token.symbol}
                                />
                                <button
                                  type="button"
                                  onClick={() => toggleWatchlist(token.address)}
                                  aria-label={
                                    isWatched
                                      ? `Remove ${token.symbol} from watchlist`
                                      : `Add ${token.symbol} to watchlist`
                                  }
                                  aria-pressed={isWatched}
                                  title={
                                    isWatched
                                      ? "Remove from watchlist"
                                      : "Save to watchlist"
                                  }
                                  className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-md border border-zinc-700/80 bg-zinc-800/80 p-1 text-zinc-400 transition hover:border-amber-400/60 hover:text-amber-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
                                >
                                  <Star
                                    className={`h-3.5 w-3.5 ${
                                      isWatched
                                        ? "fill-amber-300 text-amber-300"
                                        : ""
                                    }`}
                                    aria-hidden="true"
                                  />
                                </button>
                                <span className="text-[11px] uppercase text-zinc-500">
                                  {token.dexId}
                                </span>
                              </div>
                            </div>
                          </div>
                        </th>

                        <td className="whitespace-nowrap px-3 py-3.5 text-right font-mono font-semibold text-white">
                          <div>{formatUsd(token.marketCap)}</div>
                          <div className="text-[11px] font-normal text-zinc-500">
                            {formatUsd(token.priceUsd)}
                          </div>
                        </td>

                        <td className="whitespace-nowrap px-3 py-3.5 text-right font-mono text-zinc-200">
                          {token.dexId === "pumpfun" &&
                          token.liquidityUsd === 0 ? (
                            <span className="text-xs text-amber-300">
                              Bonding
                            </span>
                          ) : (
                            formatUsd(token.liquidityUsd)
                          )}
                        </td>

                        <td className="whitespace-nowrap px-3 py-3.5 text-right font-mono text-zinc-200">
                          {formatUsd(token.volume24h)}
                        </td>

                        <td className="whitespace-nowrap px-3 py-3.5 text-right font-mono text-xs font-semibold">
                          {token.priceChange5m === null ? (
                            <span className="text-zinc-500">—</span>
                          ) : (
                            <span
                              className={
                                token.priceChange5m >= 0
                                  ? "text-emerald-400"
                                  : "text-rose-400"
                              }
                            >
                              {token.priceChange5m >= 0 ? "+" : ""}
                              {token.priceChange5m.toFixed(1)}%
                            </span>
                          )}
                        </td>

                        <td className="px-3 py-3.5">
                          <RiskBadge
                            level={token.riskLevel}
                            score={token.riskScore}
                            flags={token.riskFlags}
                          />
                        </td>

                        <td className="whitespace-nowrap px-3 py-3.5 text-right text-xs text-zinc-400">
                          <time dateTime={createdIso}>
                            {formatRelativeTime(token.pairCreatedAt, nowMs)}
                          </time>
                        </td>

                        <td className="px-4 py-3.5 text-right">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {links.map((link) => (
                              <a
                                key={link.label}
                                href={link.href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={`inline-flex min-h-6 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition ${
                                  link.kind === "terminal"
                                    ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                                    : "border border-zinc-700 bg-zinc-800/80 text-zinc-300 hover:bg-zinc-700/80 hover:text-white"
                                }`}
                              >
                                {link.label}
                                <ExternalLink
                                  className="h-3 w-3 opacity-75"
                                  aria-hidden="true"
                                />
                              </a>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Collapsible Setup & Webhook Diagnostics */}
        <details className="mt-6 rounded-xl border border-zinc-800/90 bg-zinc-900/50 p-4 text-sm text-zinc-300">
          <summary className="flex cursor-pointer items-center gap-2 font-medium text-zinc-200">
            <Webhook className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            Webhook, Telegram &amp; Monetization Setup Status
          </summary>
          <div className="mt-3 grid gap-3 border-t border-zinc-800 pt-3 text-xs text-zinc-400 sm:grid-cols-3">
            <div>
              <p className="font-semibold text-zinc-200">
                1. Helius Webhook Endpoint
              </p>
              <p className="mt-1">
                POST to{" "}
                <code className="rounded bg-zinc-800 px-1 py-0.5 text-zinc-200">
                  /api/webhook
                </code>
                . Auth secret:{" "}
                <span
                  className={
                    meta.webhookProtected
                      ? "text-emerald-400"
                      : "text-amber-300"
                  }
                >
                  {meta.webhookProtected
                    ? "Configured"
                    : "Not configured (production requests rejected)"}
                </span>
              </p>
            </div>
            <div>
              <p className="font-semibold text-zinc-200">2. Telegram Alerts</p>
              <p className="mt-1">
                Status:{" "}
                <span
                  className={
                    meta.telegramConfigured
                      ? "text-emerald-400"
                      : "text-zinc-400"
                  }
                >
                  {meta.telegramConfigured
                    ? "Active"
                    : "Not configured (set TELEGRAM_BOT_TOKEN)"}
                </span>
              </p>
              <p className="mt-1">
                Users subscribe with /start. Set Telegram&apos;s webhook to{" "}
                <code className="rounded bg-zinc-800 px-1 py-0.5 text-zinc-200">
                  /api/telegram
                </code>
                ; this secret is separate from Helius.
              </p>
              {process.env.NODE_ENV !== "production" && (
                <>
                  <button
                    type="button"
                    onClick={handleTestWebhook}
                    disabled={testingWebhook}
                    className="mt-2 inline-flex min-h-7 items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-60"
                  >
                    {testingWebhook
                      ? "Testing..."
                      : "Send Test Webhook + Telegram"}
                  </button>
                  {testNotice && (
                    <p className="mt-1.5 text-[11px] text-emerald-300">
                      {testNotice}
                    </p>
                  )}
                </>
              )}
            </div>
            <div>
              <p className="font-semibold text-zinc-200">
                3. Referral Monetization
              </p>
              <p className="mt-1">
                Set{" "}
                <code className="rounded bg-zinc-800 px-1 py-0.5 text-zinc-200">
                  NEXT_PUBLIC_AXIOM_REF
                </code>
                ,{" "}
                <code className="rounded bg-zinc-800 px-1 py-0.5 text-zinc-200">
                  NEXT_PUBLIC_PHOTON_REF
                </code>
                , or{" "}
                <code className="rounded bg-zinc-800 px-1 py-0.5 text-zinc-200">
                  NEXT_PUBLIC_TROJAN_REF
                </code>{" "}
                in{" "}
                <code className="rounded bg-zinc-800 px-1 py-0.5 text-zinc-200">
                  .env.local
                </code>
                .
              </p>
            </div>
          </div>
        </details>
      </div>
    </div>
  );
}
