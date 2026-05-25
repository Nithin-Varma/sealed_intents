/**
 * POST /api/ika/dwallet
 *
 * Returns a deterministic IKA dWallet deposit address for a given EVM address.
 * Real gRPC DKG wiring lives in src/lib/ika/grpc-client.ts — enabled once
 * IKA grants pre-alpha endpoint access.
 *
 * IKA Pre-Alpha:
 *   gRPC:       pre-alpha-dev-1.ika.ika-network.net:443
 *   Program ID: 87W54kGYFQ1rgWqMeu4XTPHWXWmXSQCcjm8vCTfiq1oY
 *   Solana RPC: https://api.devnet.solana.com
 */

import { NextRequest, NextResponse } from "next/server";
import { createHash }                from "node:crypto";

export const runtime = "nodejs";

export const IKA_GRPC_ENDPOINT = "pre-alpha-dev-1.ika.ika-network.net:443";
export const IKA_PROGRAM_ID    = "87W54kGYFQ1rgWqMeu4XTPHWXWmXSQCcjm8vCTfiq1oY";
export const IKA_SOLANA_RPC    = "https://api.devnet.solana.com";

type IkaChain = "ethereum" | "bitcoin";

interface DWalletRequest {
  evmAddress: string;
  chain:      IkaChain;
}

export interface DWalletResponse {
  dwalletId:       string;
  depositAddress:  string;
  chain:           IkaChain;
  ownerEvmAddress: string;
  network:         "mock" | "pre-alpha" | "mainnet";
  ikaGrpcEndpoint: string;
  ikaProgramId:    string;
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const body = await req.json().catch(() => ({})) as Partial<DWalletRequest>;
  const { evmAddress, chain } = body;

  if (!evmAddress || !chain || !["ethereum", "bitcoin"].includes(chain)) {
    return NextResponse.json(
      { error: "Missing or invalid evmAddress / chain (ethereum | bitcoin)" },
      { status: 400 },
    );
  }

  // Deterministic seed from EVM address — stable across requests for same user.
  const seed    = createHash("sha256")
    .update(`ika-sender-${evmAddress.toLowerCase()}`)
    .digest();
  const seedHex = seed.toString("hex");

  // Deposit address derivation:
  // ETH  → keccak256(seed)[12:]  (mirrors secp256k1 pubkey → ETH address)
  // BTC  → bech32-like from sha256 (placeholder until RIPEMD160 is wired)
  let depositAddress: string;
  if (chain === "ethereum") {
    // Node.js doesn't ship keccak256 — use double-sha256 as a stand-in for the
    // mock path. The real path (grpc-client.ts) uses @noble/hashes keccak_256.
    const h2 = createHash("sha256").update(seed).digest();
    depositAddress = `0x${h2.slice(12).toString("hex")}`;
  } else {
    const b32  = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
    const body = seedHex.slice(0, 38)
      .split("").map((c) => b32[parseInt(c, 16)] ?? c).join("");
    depositAddress = `bc1q${body}`;
  }

  // dWallet PDA — deterministic from IKA program + sender.
  const dwalletId = createHash("sha256")
    .update(`ika-pda-${IKA_PROGRAM_ID}-${evmAddress.toLowerCase()}-${chain}`)
    .digest("hex");

  return NextResponse.json({
    dwalletId,
    depositAddress,
    chain,
    ownerEvmAddress: evmAddress,
    network:         "mock",
    ikaGrpcEndpoint: IKA_GRPC_ENDPOINT,
    ikaProgramId:    IKA_PROGRAM_ID,
  } satisfies DWalletResponse);
}
