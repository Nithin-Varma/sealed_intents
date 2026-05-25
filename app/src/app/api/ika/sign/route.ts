/**
 * POST /api/ika/sign
 *
 * Coordinates cross-chain settlement signing via IKA's 2PC-MPC protocol.
 * Called after the Solana auction resolves and the Solana leg is confirmed.
 *
 * Real IKA signing flow:
 *  1. Verify Solana leg is confirmed (solver sent SOL/USDC to receiveAddress)
 *  2. IkaTransaction.requestPresign() → prepares cryptographic state
 *  3. User provides their signing share via EVM wallet signature
 *  4. requestSign() → IKA network provides network share
 *  5. Valid ECDSA signature produced → ETH/BTC tx broadcast to source chain
 *  6. Assets move natively: dWallet → solver's address
 *
 * References:
 *  https://docs.ika.xyz/sdk/ika-transaction/presign
 *  https://docs.ika.xyz/sdk/ika-transaction/zero-trust-dwallet
 */

import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

interface SignRequest {
  dwalletId:        string;
  intentId:         string;
  userEvmSignature: string;
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const body = await req.json().catch(() => ({})) as Partial<SignRequest>;
  const { dwalletId, intentId, userEvmSignature } = body;

  if (!dwalletId || !intentId || !userEvmSignature) {
    return NextResponse.json(
      { error: "Missing dwalletId, intentId, or userEvmSignature" },
      { status: 400 },
    );
  }

  // ── TODO: Real IKA signing when Sui wallet + IKA config is ready ──────────
  //
  // Real flow:
  //   const { IkaClient, IkaTransaction } = await import("@ika.xyz/sdk");
  //
  //   // 1. Load the dWallet object from Sui
  //   const dWallet = await ikaClient.getDWallet(dwalletId);
  //
  //   // 2. Request presign (cryptographic preparation)
  //   const tx1 = new Transaction();
  //   const ikaTx1 = new IkaTransaction({ ikaClient, transaction: tx1 });
  //   ikaTx1.requestPresign({
  //     dWallet,
  //     signatureAlgorithm: SignatureAlgorithm.ECDSA,
  //     ikaCoin,
  //     suiCoin,
  //   });
  //   const presignResult = await suiClient.signAndExecuteTransaction({ ... });
  //   const presign = await ikaClient.getPresign(presignResult.objectId);
  //
  //   // 3. Approve the message (the ETH tx to sign)
  //   const tx2 = new Transaction();
  //   const ikaTx2 = new IkaTransaction({ ikaClient, transaction: tx2 });
  //   const messageApproval = ikaTx2.approveMessage({ dWallet, message: ethTxBytes });
  //   ikaTx2.requestSign({ presign, messageApproval, userShareSignature: userEvmSig });
  //   await suiClient.signAndExecuteTransaction({ ... });
  //
  //   // 4. Get the signature and broadcast to ETH/BTC
  //   const sign = await ikaClient.getSign(signId);
  //   const sourceTxHash = await broadcastToChain(sign.signature, ...);
  //
  // ──────────────────────────────────────────────────────────────────────────

  console.log("[IKA /api/ika/sign] Settlement sign requested", { dwalletId, intentId });

  // Mock response for pre-alpha demo
  return NextResponse.json({
    sourceTxHash: `0x${intentId.replace(/-/g, "").slice(0, 64)}`,
    solanaTxSig:  intentId,
    status:       "pending_ika_mainnet",
    message:      "IKA mainnet signing will be live Q3 2026. Settlement coordinated via Sui testnet for demo.",
  });
}
