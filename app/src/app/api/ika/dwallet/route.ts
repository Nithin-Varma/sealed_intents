/**
 * POST /api/ika/dwallet
 *
 * Creates (or retrieves) a dWallet for the given EVM address on a target chain.
 * Attempts IKA's gRPC DKG on Solana pre-alpha devnet; falls back to deterministic
 * mock if the endpoint is unreachable (IP allowlist, maintenance, etc.).
 *
 * IKA Pre-Alpha Environment:
 *   gRPC:       pre-alpha-dev-1.ika.ika-network.net:443
 *   Solana RPC: https://api.devnet.solana.com
 *   Program ID: 87W54kGYFQ1rgWqMeu4XTPHWXWmXSQCcjm8vCTfiq1oY
 */

import { NextRequest, NextResponse }                                             from "next/server";
import { sha256 }                                                                from "@noble/hashes/sha256";
import { createIkaClient, ethAddressFromPublicKey, senderPubkeyFromEvmAddress } from "@/lib/ika/grpc-client";

export const runtime = "nodejs";

export const IKA_GRPC_ENDPOINT = "pre-alpha-dev-1.ika.ika-network.net:443";
export const IKA_PROGRAM_ID    = "87W54kGYFQ1rgWqMeu4XTPHWXWmXSQCcjm8vCTfiq1oY";
export const IKA_SOLANA_RPC    = "https://api.devnet.solana.com";

const GRPC_TIMEOUT_MS = 12_000;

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

  // ── Try real IKA gRPC DKG ─────────────────────────────────────────────────
  const ikaClient = createIkaClient(IKA_GRPC_ENDPOINT);
  try {
    const senderPubkey = senderPubkeyFromEvmAddress(evmAddress);
    console.log(`[IKA] requestDKG for ${evmAddress} on ${chain}…`);

    const dkg = await Promise.race([
      ikaClient.requestDKG(senderPubkey),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`DKG timeout after ${GRPC_TIMEOUT_MS}ms`)), GRPC_TIMEOUT_MS),
      ),
    ]);

    let depositAddress: string;
    if (chain === "ethereum") {
      depositAddress = ethAddressFromPublicKey(dkg.publicKey);
    } else {
      const pubkeyHash = sha256(dkg.publicKey);
      const b32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
      const body = Buffer.from(pubkeyHash).toString("hex").slice(0, 38)
        .split("").map((c) => b32[parseInt(c, 16)] ?? c).join("");
      depositAddress = `bc1q${body}`;
    }

    const dwalletId = Buffer.from(dkg.dwalletAddr).toString("hex");
    console.log(`[IKA] DKG OK — dwalletId=${dwalletId.slice(0, 16)}… deposit=${depositAddress}`);

    return NextResponse.json({
      dwalletId, depositAddress, chain,
      ownerEvmAddress: evmAddress,
      network: "pre-alpha",
      ikaGrpcEndpoint: IKA_GRPC_ENDPOINT,
      ikaProgramId:    IKA_PROGRAM_ID,
    } satisfies DWalletResponse);

  } catch (err: unknown) {
    const msg = (err as Error).message ?? String(err);
    console.warn(`[IKA] gRPC unavailable (${msg}), using deterministic mock`);

  } finally {
    ikaClient.close();
  }

  // ── Deterministic mock fallback (IKA endpoint unreachable) ────────────────
  const senderSeed = senderPubkeyFromEvmAddress(evmAddress);
  const seedHex    = Buffer.from(senderSeed).toString("hex");

  let depositAddress: string;
  if (chain === "ethereum") {
    depositAddress = `0x${seedHex.slice(0, 40)}`;
  } else {
    const b32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
    const body = seedHex.slice(0, 38).split("").map((c) => b32[parseInt(c, 16)] ?? c).join("");
    depositAddress = `bc1q${body}`;
  }

  const dwalletId = sha256(new TextEncoder().encode(
    `ika-pda-${IKA_PROGRAM_ID}-${evmAddress.toLowerCase()}-${chain}`,
  ));

  return NextResponse.json({
    dwalletId:       Buffer.from(dwalletId).toString("hex"),
    depositAddress,
    chain,
    ownerEvmAddress: evmAddress,
    network:         "mock",
    ikaGrpcEndpoint: IKA_GRPC_ENDPOINT,
    ikaProgramId:    IKA_PROGRAM_ID,
  } satisfies DWalletResponse);
}
