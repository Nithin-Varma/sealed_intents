/**
 * AI Agent: suggests a minimum fill amount based on historical on-chain swap data.
 *
 * POST /api/suggest-fill
 * Body: { tokenInSymbol, tokenOutSymbol, amountIn, routeRates, globalRates }
 *   routeRates  — fill_amount/amount_in ratios for the same token pair (empty if new route)
 *   globalRates — ratios for ALL executed intents across every pair
 *
 * Returns: { suggestion, explanation, suggestedRate, dataPoints, confidence, routeDataPoints }
 *   suggestion — human-readable suggested min fill (e.g. "9.68"), or null if no data
 *
 * Note: No @solana/web3.js imports — Turbopack aliases "crypto" → "crypto-browserify"
 * for all environments, which breaks anything that calls randomBytes at module load.
 * The frontend fetches and processes intent data using Anchor (browser-safe), then
 * sends pre-computed rates here. This route only needs Anthropic SDK + Next.js.
 */

import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";

interface SuggestFillRequest {
  tokenInSymbol:  string;
  tokenOutSymbol: string;
  amountIn:       string;    // human-readable, e.g. "10.5"
  routeRates:     number[];  // fill_amount/amount_in for same pair, e.g. [0.991, 0.989]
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

    const hasRouteData   = routeRates.length >= 1;
    const routeMedianPct = routeRates.length > 0 ? (median(routeRates) * 100) : null;
    const globalMedianPct = (median(globalRates) * 100);

    // Describe recent trend (last 3 vs earlier)
    let trendNote = "";
    if (routeRates.length >= 4) {
      const recent   = median(routeRates.slice(-3)) * 100;
      const earlier  = median(routeRates.slice(0, -3)) * 100;
      const delta    = recent - earlier;
      trendNote = delta >  0.3 ? "trending up"
               : delta < -0.3 ? "trending down"
               : "stable";
    }

    const prompt = `You are a DeFi pricing agent for a sealed-bid swap protocol on Solana.
Your job: recommend a minimum fill rate (as a % of amount_in) that maximizes the chance of getting filled while protecting against slippage.

Swap details:
  Route:       ${tokenInSymbol} → ${tokenOutSymbol}
  Amount in:   ${amountIn} ${tokenInSymbol}

Historical fill rates (fill_amount ÷ amount_in, from real on-chain executed swaps):
  Same-route swaps (${tokenInSymbol}→${tokenOutSymbol}): ${routeRates.length > 0 ? routeRates.map(r => (r * 100).toFixed(2) + "%").join(", ") : "none yet"}
  Same-route median: ${routeMedianPct != null ? routeMedianPct.toFixed(2) + "%" : "N/A"}
  ${trendNote ? "Recent trend: " + trendNote : ""}

  Global (all routes, ${globalRates.length} swaps): median ${globalMedianPct.toFixed(2)}%
  Data confidence: ${hasRouteData && routeRates.length >= 5 ? "high" : hasRouteData ? "medium (few route swaps)" : "low (new route — using global)"}

Rules:
- Apply exactly ~1% buffer below the relevant median (e.g. if median is 99%, suggest 98%)
- If data is sparse (< 3 same-route swaps), apply slightly more buffer (~1.5% max)
- If trend is down, add 0.5% extra buffer at most
- Keep suggested_rate between 85 and 99.9
- explanation must be under 80 characters, plain English, no technical jargon
- Do NOT mention the buffer or percentages in the explanation — just describe what the data shows

Respond with ONLY a raw JSON object (no markdown, no code fences):
{"suggested_rate": <number with 2 decimals>, "explanation": "<string under 80 chars>"}`;

    const message = await anthropic.messages.create({
      model:      "claude-haiku-4-5",
      max_tokens: 150,
      temperature: 0,
      system: "You are a JSON-only API. Always respond with a single raw JSON object. Never use markdown, code fences, or any text outside the JSON object.",
      messages: [{ role: "user", content: prompt }],
    });

    const rawText = message.content[0].type === "text" ? message.content[0].text.trim() : "{}";
    // Strip markdown code fences if the model wraps the JSON despite instructions
    const raw = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
    const parsed = JSON.parse(raw) as { suggested_rate: number; explanation: string };

    // Compute the actual token amount from the suggested rate
    const rate            = Math.min(Math.max(parsed.suggested_rate, 0), 100);
    const suggestedAmount = (parseFloat(amountIn) * rate / 100);
    // Format: show up to 6 decimals, strip trailing zeros
    const suggestion = suggestedAmount.toFixed(6).replace(/\.?0+$/, "");

    const dataPoints      = hasRouteData ? routeRates.length : globalRates.length;
    const confidence      = hasRouteData && routeRates.length >= 5 ? "high"
                          : hasRouteData ? "medium"
                          : "low";

    return NextResponse.json({
      suggestion,
      explanation:     parsed.explanation,
      suggestedRate:   rate,
      dataPoints,
      confidence,
      routeDataPoints: routeRates.length,
    });

  } catch (err: any) {
    console.error("[suggest-fill]", err);
    // Return 200 so the frontend can handle it gracefully without throwing
    return NextResponse.json({
      suggestion:      null,
      explanation:     "AI analysis temporarily unavailable",
      confidence:      "none",
      dataPoints:      0,
      routeDataPoints: 0,
    });
  }
}
