import { NextRequest, NextResponse } from "next/server";
import type { RiskLevel } from "../../../../type/token.type";
import {
  discoverLiveSolanaTokens,
  isTelegramConfigured,
} from "../../../../utils/solana-intel";
import { listTokens, upsertTokens } from "../../../../utils/store";

export const dynamic = "force-dynamic";

function parseRisk(value: string | null): RiskLevel | "all" {
  if (value === "low" || value === "medium" || value === "high" || value === "unknown") {
    return value;
  }
  return "all";
}

export async function GET(req: NextRequest) {
  try {
    const params = req.nextUrl.searchParams;
    const search = params.get("search") ?? undefined;
    const maxMcRaw = Number(params.get("maxMc") ?? "");
    const minLiqRaw = Number(params.get("minLiq") ?? "");
    const limitRaw = Number(params.get("limit") ?? "50");

    const { storage, tokens, total } = await listTokens({
      search,
      maxMarketCap: Number.isFinite(maxMcRaw) && maxMcRaw > 0 ? maxMcRaw : undefined,
      minLiquidity: Number.isFinite(minLiqRaw) && minLiqRaw > 0 ? minLiqRaw : undefined,
      risk: parseRisk(params.get("risk")),
      limit: Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 50,
    });

    return NextResponse.json({
      tokens,
      storage,
      total,
      telegramConfigured: isTelegramConfigured(),
      webhookProtected: Boolean(process.env.HELIUS_WEBHOOK_SECRET?.trim()),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    console.error("GET /api/recent error:", error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST() {
  try {
    const discovered = await discoverLiveSolanaTokens(15);
    if (discovered.length === 0) {
      return NextResponse.json(
        { error: "No live Solana tokens returned by upstream feeds" },
        { status: 502 }
      );
    }

    const { storage, inserted, updated } = await upsertTokens(discovered);
    return NextResponse.json({
      ok: true,
      storage,
      synced: discovered.length,
      inserted: inserted.length,
      updated: updated.length,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Live sync failed";
    console.error("POST /api/recent error:", error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
