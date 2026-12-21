"use client";

import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ExternalLink,
  Info,
  ShieldAlert,
  ShieldCheck,
  Star,
} from "lucide-react";
import type { RiskLevel, Token } from "../type/token.type";
import { getQuickTradeLinks } from "../utils/referrals";
import { CopyAddressButton } from "./copy-address-button";

export type TokenSortKey =
  | "pairCreatedAt"
  | "marketCap"
  | "liquidityUsd"
  | "volume24h"
  | "priceChange5m";
export type TokenSortDirection = "ascending" | "descending";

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
  return `${Math.floor(diffHr / 24)}d ago`;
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

function SortHeader({
  columnKey,
  label,
  sortKey,
  sortDir,
  onSort,
}: {
  columnKey: TokenSortKey;
  label: string;
  sortKey: TokenSortKey;
  sortDir: TokenSortDirection;
  onSort: (key: TokenSortKey, label: string) => void;
}) {
  const isSorted = sortKey === columnKey;
  return (
    <th
      scope="col"
      aria-sort={isSorted ? sortDir : undefined}
      className="whitespace-nowrap px-3 py-3 text-right text-xs font-semibold uppercase tracking-wider text-zinc-400"
    >
      <button
        type="button"
        onClick={() => onSort(columnKey, label)}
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

export function TokenTable({
  tokens,
  watchlist,
  nowMs,
  captionId,
  sortKey,
  sortDir,
  sortAnnouncement,
  onSort,
  onToggleWatchlist,
  onSelectToken,
}: {
  tokens: Token[];
  watchlist: Set<string>;
  nowMs: number;
  captionId: string;
  sortKey: TokenSortKey;
  sortDir: TokenSortDirection;
  sortAnnouncement: string;
  onSort: (key: TokenSortKey, label: string) => void;
  onToggleWatchlist: (address: string) => void;
  onSelectToken: (token: Token) => void;
}) {
  return (
    <div
      tabIndex={0}
      role="region"
      aria-labelledby={captionId}
      className="overflow-x-auto focus:outline-none"
    >
      <div role="status" className="sr-only">
        {sortAnnouncement}
      </div>
      <table className="min-w-235 w-full border-collapse text-left">
        <caption id={captionId} className="sr-only">
          Live Solana meme tokens with market cap, liquidity, RugCheck safety
          score, and quick trade links
        </caption>
        <thead className="border-b border-zinc-800 bg-zinc-900/95">
          <tr>
            <th
              scope="col"
              className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-zinc-400"
            >
              Token / Mint
            </th>
            <SortHeader
              columnKey="marketCap"
              label="Market Cap"
              sortKey={sortKey}
              sortDir={sortDir}
              onSort={onSort}
            />
            <SortHeader
              columnKey="liquidityUsd"
              label="Liquidity"
              sortKey={sortKey}
              sortDir={sortDir}
              onSort={onSort}
            />
            <SortHeader
              columnKey="volume24h"
              label="24h Vol"
              sortKey={sortKey}
              sortDir={sortDir}
              onSort={onSort}
            />
            <SortHeader
              columnKey="priceChange5m"
              label="5m %"
              sortKey={sortKey}
              sortDir={sortDir}
              onSort={onSort}
            />
            <th
              scope="col"
              className="px-3 py-3 text-xs font-semibold uppercase tracking-wider text-zinc-400"
            >
              Safety (RugCheck)
            </th>
            <SortHeader
              columnKey="pairCreatedAt"
              label="Age"
              sortKey={sortKey}
              sortDir={sortDir}
              onSort={onSort}
            />
            <th
              scope="col"
              className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-zinc-400"
            >
              Quick Trade &amp; Intel
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800/80 text-sm">
          {tokens.map((token) => {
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
                        <span className="max-w-37.5 truncate font-semibold text-white">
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
                          onClick={() => onToggleWatchlist(token.address)}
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
                        <button
                          type="button"
                          onClick={() => onSelectToken(token)}
                          aria-label={`View details for ${token.name} (${token.symbol})`}
                          className="inline-flex min-h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-zinc-400 transition hover:bg-zinc-800 hover:text-emerald-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
                        >
                          <Info className="h-3.5 w-3.5" aria-hidden="true" />
                          Details
                        </button>
                        <span className="text-[11px] uppercase text-zinc-500">
                          {token.dexId}
                        </span>
                      </div>
                    </div>
                  </div>
                </th>
                <td className="whitespace-nowrap px-3 py-3.5 text-right font-mono font-semibold text-white">
                  <div>
                    {token.marketCap > 0
                      ? formatUsd(token.marketCap)
                      : "Not indexed"}
                  </div>
                  <div className="text-[11px] font-normal text-zinc-500">
                    {token.priceUsd > 0
                      ? formatUsd(token.priceUsd)
                      : "Price not indexed"}
                  </div>
                </td>
                <td
                  className="whitespace-nowrap px-3 py-3.5 text-right font-mono text-zinc-200"
                  title={
                    token.pairAddress
                      ? undefined
                      : "Pump.fun bonding-curve liquidity is not indexed as DEX pool liquidity."
                  }
                >
                  {token.pairAddress
                    ? formatUsd(token.liquidityUsd)
                    : <span className="text-xs text-amber-300">No DEX pool</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-3.5 text-right font-mono text-zinc-200">
                  {token.pairAddress
                    ? formatUsd(token.volume24h)
                    : "Not indexed"}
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
  );
}
