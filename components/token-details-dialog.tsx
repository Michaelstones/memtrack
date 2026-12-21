"use client";

import { useEffect, useRef } from "react";
import { ExternalLink, X } from "lucide-react";
import type { Token } from "../type/token.type";
import { CopyAddressButton } from "./copy-address-button";

function formatUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "Not indexed";
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  if (value >= 1) return `$${value.toFixed(2)}`;
  if (value >= 0.0001) return `$${value.toFixed(5)}`;
  return `$${value.toExponential(2)}`;
}

function safeExternalUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function formatChange(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "Not indexed";
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function formatAge(timestamp: number): string {
  if (!timestamp || !Number.isFinite(timestamp)) return "Not indexed";
  return new Date(timestamp).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }) + " UTC";
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3">
      <dt className="text-xs uppercase tracking-wide text-zinc-500">{label}</dt>
      <dd className="mt-1 break-words font-mono text-sm text-zinc-100">
        {value}
      </dd>
    </div>
  );
}

export function TokenDetailsDialog({
  token,
  onClose,
}: {
  token: Token | null;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (token && !dialog.open) dialog.showModal();
    if (!token && dialog.open) dialog.close();
  }, [token]);

  const pairUrl = token ? safeExternalUrl(token.dexscreenerUrl) : null;
  const explorerUrl = token
    ? `https://solscan.io/token/${encodeURIComponent(token.address)}`
    : null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="token-details-title"
      aria-describedby="token-details-description"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="m-auto max-h-[90vh] w-[min(94vw,48rem)] overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-900 p-0 text-zinc-100 shadow-2xl backdrop:bg-black/75"
    >
      {token && (
        <div className="p-5 sm:p-7">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3">
              {token.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={token.imageUrl}
                  alt=""
                  width={48}
                  height={48}
                  referrerPolicy="no-referrer"
                  className="h-12 w-12 shrink-0 rounded-full border border-zinc-700 object-cover"
                />
              ) : (
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-800 font-bold text-emerald-300">
                  {token.symbol.slice(0, 3)}
                </span>
              )}
              <div className="min-w-0">
                <h2
                  id="token-details-title"
                  className="truncate text-xl font-semibold text-white"
                >
                  {token.name} <span className="text-emerald-300">${token.symbol}</span>
                </h2>
                <p id="token-details-description" className="mt-1 text-xs text-zinc-400">
                  Token data and safety signals currently indexed by MemTrack.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close token details"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zinc-700 text-zinc-300 transition hover:bg-zinc-800 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <dl className="mt-6 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <Metric label="Market cap" value={formatUsd(token.marketCap)} />
            <Metric label="FDV" value={formatUsd(token.fdv)} />
            <Metric label="Price" value={formatUsd(token.priceUsd)} />
            <Metric
              label="DEX liquidity"
              value={
                token.pairAddress
                  ? formatUsd(token.liquidityUsd)
                  : "No indexed DEX pool"
              }
            />
            <Metric label="24h volume" value={formatUsd(token.volume24h)} />
            <Metric label="DEX" value={token.dexId || "Not indexed"} />
            <Metric label="5m change" value={formatChange(token.priceChange5m)} />
            <Metric label="1h change" value={formatChange(token.priceChange1h)} />
            <Metric label="Pair age (UTC)" value={formatAge(token.pairCreatedAt)} />
          </dl>

          {!token.pairAddress && (
            <p className="mt-3 rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs leading-relaxed text-amber-200">
              No DEX pair is indexed for this token yet. Pump.fun bonding-curve
              activity is not represented as DEX pool liquidity here.
            </p>
          )}

          <div className="mt-5 rounded-lg border border-zinc-800 bg-zinc-950/70 p-4">
            <h3 className="text-sm font-semibold text-zinc-100">
              RugCheck safety signal
            </h3>
            <p className="mt-1 text-sm text-zinc-300">
              {token.riskLevel === "unknown"
                ? "Not scored"
                : `${token.riskLevel[0].toUpperCase()}${token.riskLevel.slice(1)} risk`}
              {token.riskScore !== null ? ` · score ${token.riskScore}` : ""}
            </p>
            {token.riskFlags.length > 0 ? (
              <ul className="mt-2 list-inside list-disc space-y-1 text-xs text-zinc-400">
                {token.riskFlags.map((flag) => (
                  <li key={flag}>{flag}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-zinc-500">
                No risk flags are currently indexed. This is not a guarantee of
                safety.
              </p>
            )}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-zinc-800 pt-4">
            <span className="text-xs text-zinc-500">Mint</span>
            <CopyAddressButton value={token.address} label={token.symbol} />
            {pairUrl && (
              <a
                href={pairUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-zinc-700 px-2.5 text-xs text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
              >
                DexScreener <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            )}
            {explorerUrl && (
              <a
                href={explorerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-zinc-700 px-2.5 text-xs text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
              >
                Solscan <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}
