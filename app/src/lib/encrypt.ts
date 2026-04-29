/**
 * Browser-safe min_fill encryption.
 *
 * @arcium-hq/client is Node.js-only (imports `fs`).
 * We call our Next.js API route /api/prepare-intent which does the
 * encryption server-side and returns the result.
 */

export interface EncryptedMinFill {
  /** X25519 ephemeral pubkey, 32 bytes */
  userPubkey: number[];
  /** Nonce as BigInt */
  minFillNonce: bigint;
  /** Rescue-encrypted min_fill, 32 bytes */
  encMinFill: number[];
}

export async function encryptMinFill(minFillAmount: bigint): Promise<EncryptedMinFill> {
  const response = await fetch("/api/prepare-intent", {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify({ minFillAmount: minFillAmount.toString() }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error((err as any).error ?? `Encryption API error ${response.status}`);
  }

  const data = await response.json() as {
    userPubkey:   number[];
    minFillNonce: string;
    encMinFill:   number[];
  };

  return {
    userPubkey:   data.userPubkey,
    minFillNonce: BigInt(data.minFillNonce),
    encMinFill:   data.encMinFill,
  };
}
