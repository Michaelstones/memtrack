export type RiskLevel = "low" | "medium" | "high" | "unknown";

export interface Token {
  id: string;
  address: string;
  name: string;
  symbol: string;
  priceUsd: number;
  marketCap: number;
  fdv: number;
  liquidityUsd: number;
  volume24h: number;
  priceChange5m: number | null;
  priceChange1h: number | null;
  dexId: string;
  pairAddress: string;
  dexscreenerUrl: string;
  imageUrl: string | null;
  pairCreatedAt: number;
  riskLevel: RiskLevel;
  riskScore: number | null;
  riskFlags: string[];
  source: "webhook" | "sync";
  alertsSent: number;
  createdAt: string;
  updatedAt: string;
}

export interface RecentTokensResponse {
  tokens: Token[];
  storage: "mysql" | "local";
  total: number;
  telegramConfigured: boolean;
  webhookProtected: boolean;
}
