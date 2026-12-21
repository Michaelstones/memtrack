import { after, NextRequest, NextResponse } from "next/server";
import {
  buildTokenInput,
  evaluateAlertEligibility,
  extractHeliusAccountAddresses,
  extractHeliusCandidates,
  fetchBestSolanaPairs,
  sendTelegramWalletLaunchAlert,
  sendTelegramTokenAlert,
  type HeliusWebhookEvent,
} from "../../../../utils/solana-intel";
import {
  getTokensByAddresses,
  claimTelegramWalletLaunchDelivery,
  findTelegramWalletMonitorOwners,
  releaseTelegramWalletLaunchDelivery,
  upsertTokens,
  type UpsertTokenInput,
} from "../../../../utils/store";

function isAuthorized(req: NextRequest): boolean {
  const expected = process.env.HELIUS_WEBHOOK_SECRET?.trim();
  if (!expected) return process.env.NODE_ENV !== "production";

  const authHeader = req.headers.get("authorization")?.trim() ?? "";
  return authHeader === expected || authHeader === `Bearer ${expected}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function processMints(
  candidates: Map<string, number>,
  allowAlert: boolean,
  walletLaunchRecipients: Map<
    string,
    Array<{ chatId: string; walletAddress: string; signature: string }>
  > = new Map(),
): Promise<{
  storage: "mysql" | "local";
  matched: number;
  inserted: number;
  updated: number;
  alertsSent: number;
  pendingMints: string[];
}> {
  const mintList = Array.from(candidates.keys());
  const pairsByMint = await fetchBestSolanaPairs(mintList);
  const existingMap = await getTokensByAddresses(mintList);

  const built = await Promise.all(
    mintList.map((mint) =>
      buildTokenInput(
        mint,
        pairsByMint.get(mint),
        "webhook",
        candidates.get(mint)
      )
    )
  );

  const toUpsert = built.filter((t): t is UpsertTokenInput => Boolean(t));
  const { storage, inserted, updated } = await upsertTokens(toUpsert);

  let alertsSent = 0;
  const pendingMints: string[] = [];

  for (const token of toUpsert) {
    if (allowAlert) {
      for (const recipient of walletLaunchRecipients.get(token.address) ?? []) {
        const claimed = await claimTelegramWalletLaunchDelivery(
          recipient.chatId,
          recipient.signature,
          token.address,
        );
        if (!claimed) continue;

        try {
          await sendTelegramWalletLaunchAlert(
            recipient.chatId,
            recipient.walletAddress,
            token,
          );
        } catch (error) {
          await releaseTelegramWalletLaunchDelivery(
            recipient.chatId,
            recipient.signature,
            token.address,
          );
          console.error("Could not send tracked deployer alert", error);
        }
      }
    }

    const existing = existingMap.get(token.address);
    const alreadyAlerted = (existing?.alertsSent ?? 0) > 0;
    if (alreadyAlerted) continue;

    const check = evaluateAlertEligibility(token);
    if (!check.eligible) {
      // If pool wasn't indexed yet on DEXScreener, mark for deferred retry
      if (token.priceUsd <= 0 || token.marketCap <= 0) {
        pendingMints.push(token.address);
      }
      continue;
    }

    if (allowAlert) {
      const sent = await sendTelegramTokenAlert(token);
      if (sent) {
        alertsSent += 1;
        await upsertTokens([{ ...token, alertsSentDelta: 1 }]);
      }
    }
  }

  return {
    storage,
    matched: toUpsert.length,
    inserted: inserted.length,
    updated: updated.length,
    alertsSent,
    pendingMints,
  };
}

export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const events: HeliusWebhookEvent[] = Array.isArray(body)
    ? body
    : body && typeof body === "object"
      ? [body as HeliusWebhookEvent]
      : [];

  if (events.length === 0) {
    return NextResponse.json({ ok: true, processed: 0, matched: 0, inserted: 0 });
  }

  const candidates = new Map<string, number>();
  const walletLaunchRecipients = new Map<
    string,
    Array<{ chatId: string; walletAddress: string; signature: string }>
  >();
  for (const event of events) {
    const eventCandidates = extractHeliusCandidates(event, true);
    for (const { mint, timestampMs } of eventCandidates) {
      if (!candidates.has(mint)) {
        candidates.set(mint, timestampMs);
      }
    }

    if (
      event.type === "TOKEN_MINT" &&
      event.signature &&
      eventCandidates.length > 0
    ) {
      const owners = await findTelegramWalletMonitorOwners(
        extractHeliusAccountAddresses(event),
      );
      for (const { mint } of eventCandidates) {
        const recipients = walletLaunchRecipients.get(mint) ?? [];
        for (const owner of owners) {
          recipients.push({
            chatId: owner.chatId,
            walletAddress: owner.walletAddress,
            signature: event.signature,
          });
        }
        if (recipients.length > 0) walletLaunchRecipients.set(mint, recipients);
      }
    }
  }

  if (candidates.size === 0) {
    return NextResponse.json({
      ok: true,
      processed: events.length,
      matched: 0,
      inserted: 0,
      alertsSent: 0,
    });
  }

  try {
    const result = await processMints(candidates, true, walletLaunchRecipients);

    // For brand-new Pump.fun mints whose DEXScreener pool isn't live yet at T+0s,
    // re-check after returning 200 OK so Helius never times out and alerts fire once ready.
    if (result.pendingMints.length > 0) {
      const pendingCandidates = new Map<string, number>(
        result.pendingMints.map((m) => [m, candidates.get(m) ?? Date.now()])
      );

      after(async () => {
        for (const delayMs of [10_000, 15_000]) {
          if (pendingCandidates.size === 0) break;
          await sleep(delayMs);
          try {
            const retry = await processMints(pendingCandidates, true);
            const stillPending = new Set(retry.pendingMints);
            for (const mint of Array.from(pendingCandidates.keys())) {
              if (!stillPending.has(mint)) {
                pendingCandidates.delete(mint);
              }
            }
          } catch (retryErr) {
            console.error("Deferred webhook enrichment error:", retryErr);
          }
        }
      });
    }

    return NextResponse.json({
      ok: true,
      storage: result.storage,
      processed: events.length,
      matched: result.matched,
      inserted: result.inserted,
      updated: result.updated,
      alertsSent: result.alertsSent,
      deferredRetries: result.pendingMints.length,
    });
  } catch (error) {
    console.error("Webhook handler error:", error);
    return NextResponse.json(
      { error: "Failed to process webhook events" },
      { status: 500 }
    );
  }
}
