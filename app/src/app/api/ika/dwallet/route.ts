/**
 * POST /api/ika/dwallet
 *
 * Gets an IKA dWallet deposit address for a given EVM address.
 *
 * The route first attempts a real Secp256k1 DKG request against IKA pre-alpha
 * gRPC. If the pre-alpha endpoint is unavailable, it falls back to a
 * deterministic demo address so the UI can still be used locally.
 *
 * IKA Pre-Alpha:
 *   gRPC:       pre-alpha-dev-1.ika.ika-network.net:443
 *   Program ID: 87W54kGYFQ1rgWqMeu4XTPHWXWmXSQCcjm8vCTfiq1oY
 *   Solana RPC: https://api.devnet.solana.com
 */

import { NextRequest, NextResponse } from "next/server";
import { sha256 }                    from "@noble/hashes/sha2";
import { keccak_256 }                from "@noble/hashes/sha3.js";
import {
  createIkaClient,
  ethAddressFromPublicKey,
  senderPubkeyFromEvmAddress,
} from "@/lib/ika/grpc-client";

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
  publicKey?:       string;
  fallbackReason?:  string;
}

const DKG_TIMEOUT_MS = 12_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => reject(new Error(`IKA DKG timed out after ${ms}ms`)), ms);
    promise.then(
      (value) => { clearTimeout(id); resolve(value); },
      (error) => { clearTimeout(id); reject(error); },
    );
  });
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

  const senderSeed = senderPubkeyFromEvmAddress(evmAddress);
  const seedHex    = Buffer.from(senderSeed).toString("hex");

  if (chain === "ethereum") {
    const client = createIkaClient(IKA_GRPC_ENDPOINT);
    try {
      const dkg = await withTimeout(client.requestDKG(senderSeed), DKG_TIMEOUT_MS);
      const publicKey = Buffer.from(dkg.publicKey).toString("hex");
      return NextResponse.json({
        dwalletId:       Buffer.from(dkg.dwalletAddr).toString("hex"),
        depositAddress:  ethAddressFromPublicKey(dkg.publicKey),
        chain,
        ownerEvmAddress: evmAddress,
        network:         "pre-alpha",
        ikaGrpcEndpoint: IKA_GRPC_ENDPOINT,
        ikaProgramId:    IKA_PROGRAM_ID,
        publicKey,
      } satisfies DWalletResponse);
    } catch (error) {
      console.warn("[IKA /api/ika/dwallet] Falling back to deterministic demo dWallet", error);
    } finally {
      client.close();
    }
  }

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
    fallbackReason:  chain === "bitcoin"
      ? "Bitcoin address derivation is not wired for pre-alpha DKG yet."
      : "IKA pre-alpha gRPC was unavailable, so a deterministic demo dWallet was returned.",
  } satisfies DWalletResponse);
}
