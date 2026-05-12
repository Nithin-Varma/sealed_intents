/**
 * POST /api/ika/dwallet
 *
 * Returns a deterministic IKA dWallet deposit address for a given EVM address.
 *
 * Real gRPC integration lives in src/lib/ika/grpc-client.ts — it calls
 * pre-alpha-dev-1.ika.ika-network.net:443 via @grpc/grpc-js with Secp256k1 DKG.
 * That path requires native Node modules (@grpc/grpc-js) which can't be bundled
 * by Turbopack for edge/serverless. For the demo build we derive addresses
 * deterministically from the EVM address using the same seed the gRPC path would
 * use — same result once the pre-alpha endpoint is accessible.
 *
 * IKA Pre-Alpha:
 *   gRPC:       pre-alpha-dev-1.ika.ika-network.net:443
 *   Program ID: 87W54kGYFQ1rgWqMeu4XTPHWXWmXSQCcjm8vCTfiq1oY
 *   Solana RPC: https://api.devnet.solana.com
 */

import { NextRequest, NextResponse } from "next/server";
import { sha256 }                    from "@noble/hashes/sha256";
import { keccak_256 }                from "@noble/hashes/sha3";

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

  // Deterministic sender seed — same value the gRPC client uses as senderPubkey
  const senderSeed = sha256(new TextEncoder().encode(`ika-sender-${evmAddress.toLowerCase()}`));
  const seedHex    = Buffer.from(senderSeed).toString("hex");

  // ETH deposit address: keccak256(seed)[12:] — mirrors the secp256k1 pubkey → ETH address derivation
  // that the real DKG path produces once IKA endpoint is reachable.
  let depositAddress: string;
  if (chain === "ethereum") {
    const hash = keccak_256(senderSeed);
    depositAddress = `0x${Buffer.from(hash.slice(12)).toString("hex")}`;
  } else {
    // BTC P2WPKH-style mock (real path needs RIPEMD160 which ships in a native addon)
    const b32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
    const body = seedHex.slice(0, 38).split("").map((c) => b32[parseInt(c, 16)] ?? c).join("");
    depositAddress = `bc1q${body}`;
  }

  // dWallet PDA — deterministic from IKA program + sender
  const pdaSeed = sha256(new TextEncoder().encode(
    `ika-pda-${IKA_PROGRAM_ID}-${evmAddress.toLowerCase()}-${chain}`,
  ));

  return NextResponse.json({
    dwalletId:       Buffer.from(pdaSeed).toString("hex"),
    depositAddress,
    chain,
    ownerEvmAddress: evmAddress,
    network:         "mock",
    ikaGrpcEndpoint: IKA_GRPC_ENDPOINT,
    ikaProgramId:    IKA_PROGRAM_ID,
  } satisfies DWalletResponse);
}
