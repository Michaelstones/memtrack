"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";

let lastAnnouncement = "";

export function CopyAddressButton({
  value,
  label,
}: {
  value: string;
  label: string;
}) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const [liveText, setLiveText] = useState("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  async function handleCopy() {
    if (timerRef.current) clearTimeout(timerRef.current);

    let ok = false;
    try {
      await navigator.clipboard.writeText(value);
      ok = true;
    } catch {
      ok = false;
    }

    setStatus(ok ? "copied" : "failed");
    let msg = ok ? "Copied" : "Copy failed";
    if (msg === lastAnnouncement) {
      msg += "\u00A0";
    }
    lastAnnouncement = msg;
    setLiveText(msg);

    timerRef.current = setTimeout(() => {
      setStatus("idle");
      setLiveText("");
    }, 1800);
  }

  return (
    <span className="relative inline-flex items-center">
      <button
        type="button"
        onClick={handleCopy}
        aria-label={`Copy ${label} contract address`}
        title={value}
        className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-md border border-zinc-700/80 bg-zinc-800/80 px-1.5 py-0.5 font-mono text-xs text-zinc-300 transition hover:border-emerald-500/60 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
      >
        <span className="mr-1 hidden sm:inline">
          {value.slice(0, 4)}…{value.slice(-4)}
        </span>
        {status === "copied" ? (
          <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
        ) : (
          <Copy className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
        )}
      </button>
      <span
        role="status"
        className={`pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-zinc-950 px-1.5 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-zinc-700 transition-opacity ${
          liveText ? "opacity-100" : "opacity-0"
        }`}
      >
        {liveText}
      </span>
    </span>
  );
}
