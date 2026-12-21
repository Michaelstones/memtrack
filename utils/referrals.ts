export interface QuickTradeLink {
  label: string;
  href: string;
  kind: "terminal" | "analytics";
}

/**
 * Builds monetization-ready terminal & analytics links for a Solana token mint.
 * Drop referral codes into NEXT_PUBLIC_*_REF env vars to earn fee-share revenue.
 */
export function getQuickTradeLinks(mint: string, dexscreenerUrl?: string): QuickTradeLink[] {
  const photonRef = process.env.NEXT_PUBLIC_PHOTON_REF?.trim();
  const axiomRef = process.env.NEXT_PUBLIC_AXIOM_REF?.trim();
  const trojanRef = process.env.NEXT_PUBLIC_TROJAN_REF?.trim();

  const axiomUrl = axiomRef
    ? `https://axiom.trade/t/${mint}/@${encodeURIComponent(axiomRef)}`
    : `https://axiom.trade/t/${mint}`;

  const photonUrl = photonRef
    ? `https://photon-sol.tinyastro.io/en/r/@${encodeURIComponent(photonRef)}/${mint}`
    : `https://photon-sol.tinyastro.io/en/lp/${mint}`;

  const trojanUrl = trojanRef
    ? `https://t.me/solana_trojanbot?start=r-${encodeURIComponent(trojanRef)}-${mint}`
    : `https://jup.ag/swap/SOL-${mint}`;

  return [
    { label: "Axiom", href: axiomUrl, kind: "terminal" },
    { label: "Photon", href: photonUrl, kind: "terminal" },
    { label: trojanRef ? "Trojan" : "Jupiter", href: trojanUrl, kind: "terminal" },
    {
      label: "DEXScreener",
      href: dexscreenerUrl || `https://dexscreener.com/solana/${mint}`,
      kind: "analytics",
    },
    {
      label: "RugCheck",
      href: `https://rugcheck.xyz/tokens/${mint}`,
      kind: "analytics",
    },
  ];
}
