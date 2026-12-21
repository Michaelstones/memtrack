import { NextResponse } from "next/server";
import {
  discoverLiveSolanaTokens,
  extractHeliusCandidates,
  isTelegramConfigured,
  PUMP_FUN_PROGRAM_ID,
  sendTelegramTokenAlert,
  type HeliusWebhookEvent,
} from "../../../../../utils/solana-intel";
import { upsertTokens } from "../../../../../utils/store";

export const dynamic = "force-dynamic";

/**
 * Simulates a real Helius Enhanced TOKEN_MINT webhook payload using a live Solana token,
 * verifies extraction + DB persistence + Telegram delivery, and reports the exact result.
 */
export async function POST() {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  try {
    const liveTokens = await discoverLiveSolanaTokens(8);
    if (liveTokens.length === 0) {
      return NextResponse.json(
        { error: "Could not fetch a live Solana token to simulate webhook" },
        { status: 502 }
      );
    }

    const sample =
      liveTokens.find((t) => t.liquidityUsd >= 3000 && t.marketCap > 0) ??
      liveTokens[0];

    const simulatedHeliusEvent: HeliusWebhookEvent = {
      type: "TOKEN_MINT",
      source: "PUMP_FUN",
      timestamp: Math.floor(Date.now() / 1000),
      instructions: [{ programId: PUMP_FUN_PROGRAM_ID }],
      tokenTransfers: [{ mint: sample.address }],
    };

    const extracted = extractHeliusCandidates(simulatedHeliusEvent, true);
    if (extracted.length === 0) {
      return NextResponse.json(
        { error: "Helius extractor failed on simulated Pump.fun event" },
        { status: 500 }
      );
    }

    const telegramConfigured = isTelegramConfigured();
    const telegramSent = telegramConfigured
      ? await sendTelegramTokenAlert(sample)
      : false;

    const { storage } = await upsertTokens([
      {
        ...sample,
        source: "webhook",
        alertsSentDelta: telegramSent ? 1 : 0,
      },
    ]);

    return NextResponse.json({
      ok: true,
      storage,
      extractedMint: extracted[0].mint,
      token: {
        name: sample.name,
        symbol: sample.symbol,
        address: sample.address,
        marketCap: sample.marketCap,
        liquidityUsd: sample.liquidityUsd,
        riskLevel: sample.riskLevel,
      },
      telegramConfigured,
      telegramSent,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Test failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
