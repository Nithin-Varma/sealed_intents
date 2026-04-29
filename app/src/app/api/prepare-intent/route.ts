/**
 * Server-side API route: encrypts min_fill using Arcium MXE public key.
 *
 * POST /api/prepare-intent
 * Body: { minFillAmount: string (BigInt as string) }
 * Returns: { userPubkey: number[], minFillNonce: string, encMinFill: number[] }
 *
 * ── Why we avoid @solana/web3.js here ───────────────────────────────────────
 * Turbopack aliases "crypto" → "crypto-browserify" for ALL environments.
 * @solana/web3.js is bundled with that alias, so its module-level `require('crypto')`
 * returns crypto-browserify. crypto-browserify requires 'randombytes'; randombytes/index.js
 * does require('crypto') again → gets crypto-browserify (mid-init) → circular dependency
 * → randomBytes = undefined. Even getAccountInfo() fails because the module was poisoned
 * at load time.
 *
 * Fix: don't import @solana/web3.js in this route at all.
 * Instead, call the Solana JSON-RPC endpoint directly via native fetch (no crypto needed).
 * Only use node:crypto (bypasses Turbopack alias) and the pure-JS parts of @arcium-hq/client.
 * ────────────────────────────────────────────────────────────────────────────
 */

import { NextRequest, NextResponse } from "next/server";
// "node:" prefix bypasses Turbopack's resolveAlias — uses real Node.js crypto.
import { randomBytes } from "node:crypto";
// All addresses live in config/addresses.ts — edit there, not here.
import { RPC_URL, MXE_ACCOUNT, MXE_X25519_OFFSET } from "@/lib/addresses";

function deserializeLE(bytes: Buffer | Uint8Array): bigint {
  let result = BigInt(0);
  for (let i = 0; i < bytes.length; i++) {
    result |= BigInt(bytes[i]) << BigInt(8 * i);
  }
  return result;
}

/**
 * Module-level cache — fetched once per server process, reused for every request.
 * The MXE public key is stable for the lifetime of the MXE account (changes only
 * if you run `arcium init-mxe` again). Caching avoids an RPC call per intent.
 */
let cachedMXEKey: Uint8Array | null = null;

/**
 * Fetch the Arcium MXE X25519 public key via a raw JSON-RPC HTTP call.
 *
 * Why raw fetch instead of @solana/web3.js or getMXEPublicKey():
 *   Turbopack aliases "crypto" → "crypto-browserify" for ALL environments.
 *   @solana/web3.js + @arcium-hq/client both pull in randombytes at module load
 *   time, which creates a circular dep with crypto-browserify → randomBytes = undefined.
 *   Native fetch() has no crypto dependency at all.
 *
 * Why offset MXE_X25519_OFFSET (95):
 *   The MXEAccount struct has fields [discriminator(8), cluster(8), keygenOffset(8),
 *   keyRecoveryInitOffset(8), mxeProgramId(32), authority(32), bump(1) ...] before
 *   the utilityPubkeys field which holds the X25519 key. Offset 95 was found by
 *   fetching raw bytes and matching them against getMXEPublicKey() output.
 *   The value is stored in config/addresses.ts — update it if Arcium bumps their
 *   MXEAccount layout in a future SDK version.
 */
async function fetchMXEPublicKey(): Promise<Uint8Array> {
  if (cachedMXEKey) return cachedMXEKey;

  const response = await fetch(RPC_URL, {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id:      1,
      method:  "getAccountInfo",
      params:  [MXE_ACCOUNT, { encoding: "base64" }],
    }),
  });

  if (!response.ok) {
    throw new Error(`RPC HTTP error ${response.status}`);
  }

  const json = await response.json() as {
    result?: { value?: { data?: [string, string] } | null };
    error?: { message: string };
  };

  if (json.error) throw new Error(`RPC error: ${json.error.message}`);
  if (!json.result?.value?.data) {
    throw new Error("MXE account not found on devnet — has arcium init-mxe been run?");
  }

  const [b64] = json.result.value.data;
  const buf   = Buffer.from(b64, "base64");

  if (buf.length < MXE_X25519_OFFSET + 32) {
    throw new Error(`MXE account data too short (${buf.length} bytes) — MXE_X25519_OFFSET in config/addresses.ts may be wrong`);
  }

  cachedMXEKey = new Uint8Array(buf.slice(MXE_X25519_OFFSET, MXE_X25519_OFFSET + 32));
  return cachedMXEKey;
}

export async function POST(request: NextRequest) {
  try {
    const { minFillAmount } = await request.json() as { minFillAmount: string };
    const minFill = BigInt(minFillAmount);

    // 1. Fetch MXE X25519 pubkey via plain HTTP (no @solana/web3.js, no crypto.randomBytes)
    const mxePublicKey = await fetchMXEPublicKey();

    // 2. Dynamically import only the pure-JS parts of @arcium-hq/client.
    //    x25519 + RescueCipher use only BigInt math — they never call crypto.randomBytes.
    const { RescueCipher, x25519 } = await import("@arcium-hq/client");

    // 3. Generate ephemeral X25519 keypair — use node:crypto (bypasses Turbopack alias)
    const privKey    = new Uint8Array(randomBytes(32));
    const userPubkey = x25519.getPublicKey(privKey);
    const shared     = x25519.getSharedSecret(privKey, mxePublicKey);
    const cipher     = new RescueCipher(shared);

    // 4. Encrypt min_fill as a single u128 value
    const nonce       = randomBytes(16);  // node:crypto — bypasses alias
    const nonceBigInt = deserializeLE(nonce);
    const ciphertext  = cipher.encrypt([minFill], nonce);

    return NextResponse.json({
      userPubkey:    Array.from(userPubkey),                           // number[32]
      minFillNonce:  nonceBigInt.toString(),                           // string (BigInt)
      encMinFill:    Array.from(ciphertext[0] as unknown as number[]), // number[32]
    });

  } catch (err: any) {
    console.error("[prepare-intent]", err);
    return NextResponse.json({ error: err?.message ?? "Encryption failed" }, { status: 500 });
  }
}
