/**
 * AI Agent: suggests a minimum fill amount based on historical on-chain swap data.
 *
 * POST /api/suggest-fill
 * Body: { tokenInSymbol, tokenOutSymbol, amountIn, routeRates, globalRates }
 *   routeRates  — fill_amount/amount_in ratios for the same token pair (empty if new route)
 *   globalRates — ratios for ALL executed intents across every pair
 *
 * Returns: { suggestion, explanation, suggestedRate, dataPoints, confidence, routeDataPoints }
 *   suggestion — human-readable suggested min fill (e.g. "499955"), or null if no data
 *
 * Design: The NUMBER is computed deterministically here (no LLM math).
 *         Claude is only used to write the human-readable explanation.
 */

import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";

interface SuggestFillRequest {
  tokenInSymbol:  string;
  tokenOutSymbol: string;
  amountIn:       string;    // human-readable, e.g. "500000"
  routeRates:     number[];  // fill_amount/amount_in for same pair, e.g. [0.99991, 0.99991]
  globalRates:    number[];  // same ratio for ALL executed intents
}

function median(arr: number[]): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid    = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

// Module-level client — one instance per server process
const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as SuggestFillRequest;
    const { tokenInSymbol, tokenOutSymbol, amountIn, routeRates, globalRates } = body;

    // No data at all — tell the user honestly, don't guess
    if (routeRates.length === 0 && globalRates.length === 0) {
      return NextResponse.json({
        suggestion:      null,
        explanation:     "No completed swaps yet — set your min fill manually",
        confidence:      "none",
        dataPoints:      0,
        routeDataPoints: 0,
      });
    }

    const hasRouteData    = routeRates.length >= 1;
    const relevantRates   = hasRouteData ? routeRates : globalRates;
    const baseRate        = median(relevantRates); // e.g. 0.99991

    // ── Compute suggestion deterministically (no LLM arithmetic) ────────────
    // Apply a tiny safety buffer — smaller when we have more data:
    //   5+ data points → 0.01% buffer  (high confidence in the rate)
    //   2-4 data points → 0.05% buffer
    //   1 data point    → 0.1%  buffer
    const n = relevantRates.length;
    const bufferPct = n >= 5 ? 0.0001 : n >= 2 ? 0.0005 : 0.001;
    const adjustedRate    = Math.max(baseRate * (1 - bufferPct), 0.5); // floor 50%
    const suggestedAmount = parseFloat(amountIn) * adjustedRate;

    // Format: strip trailing zeros but keep up to 6 decimal places
    const suggestion    = suggestedAmount.toFixed(6).replace(/\.?0+$/, "");
    const ratePct       = adjustedRate * 100;
    const baseRatePct   = baseRate * 100;

    // ── Confidence label ─────────────────────────────────────────────────────
    const confidence = hasRouteData && routeRates.length >= 5 ? "high"
                     : hasRouteData ? "medium"
                     : "low";

    // ── Ask Claude ONLY for a friendly one-liner explanation ─────────────────
    const explainPrompt = `A user is swapping ${amountIn} ${tokenInSymbol} → ${tokenOutSymbol} on a sealed-bid DEX.

Historical fill data (${relevantRates.length} ${hasRouteData ? "same-route" : "cross-route"} swaps):
  Median fill rate: ${baseRatePct.toFixed(3)}%
  All rates: ${relevantRates.map(r => (r * 100).toFixed(3) + "%").join(", ")}

We are suggesting a min fill of ${suggestion} ${tokenOutSymbol} (${ratePct.toFixed(3)}% of input).

Write ONE sentence under 80 characters explaining this to the user. Rules:
- Plain English, like texting a friend
- No percentages, no math, no jargon
- Mention they might actually get MORE (solvers compete)
- Do NOT say "based on data" or "historically"
Respond with ONLY the explanation string, no JSON, no quotes.`;

    const message = await anthropic.messages.create({
      model:       "claude-haiku-4-5",
      max_tokens:  100,
      temperature: 0,
      system:      "You write a single short English sentence. No JSON. No quotes. Just the sentence.",
      messages:    [{ role: "user", content: explainPrompt }],
    });

    const explanation = message.content[0].type === "text"
      ? message.content[0].text.trim().replace(/^["']|["']$/g, "")
      : "Solvers bid blind — you may receive more than this";

    return NextResponse.json({
      suggestion,
      explanation,
      suggestedRate:   ratePct,
      dataPoints:      n,
      confidence,
      routeDataPoints: routeRates.length,
    });

  } catch (err: any) {
    console.error("[suggest-fill]", err);
    return NextResponse.json({
      suggestion:      null,
      explanation:     "AI analysis temporarily unavailable",
      confidence:      "none",
      dataPoints:      0,
      routeDataPoints: 0,
    });
  }
}
