/**
 * One-time devnet setup script.
 * Run AFTER `anchor deploy --provider.cluster devnet`.
 *
 * Does two things:
 *   1. Uploads the compiled determine_winner.arcis circuit to the Arcium MXE
 *   2. Calls init_determine_winner_comp_def on-chain (registers the circuit)
 *
 * Safe to re-run — both steps are idempotent (skip if already exists).
 *
 * Usage:
 *   ANCHOR_PROVIDER_URL=https://api.devnet.solana.com \
 *   ANCHOR_WALLET=~/.config/solana/id.json \
 *   npx ts-node scripts/setup-devnet.ts
 */

import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import {
  getArciumAccountBaseSeed,
  getCompDefAccOffset,
  getArciumProgramId,
  uploadCircuit,
  getMXEAccAddress,
  getLookupTableAddress,
  getArciumProgram,
} from "@arcium-hq/client";
import * as fs from "fs";
import * as os from "os";
import { SealedBidAuction } from "../target/types/sealed_bid_auction";

async function main() {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.SealedBidAuction as Program<SealedBidAuction>;

  const walletPath = process.env.ANCHOR_WALLET ?? `${os.homedir()}/.config/solana/id.json`;
  const raw = fs.readFileSync(walletPath);
  const payer = anchor.web3.Keypair.fromSecretKey(new Uint8Array(JSON.parse(raw.toString())));

  console.log("Payer:      ", payer.publicKey.toBase58());
  console.log("Program ID: ", program.programId.toBase58());
  console.log("Cluster:    ", provider.connection.rpcEndpoint);
  console.log();

  // ── Step 1: Upload circuit to Arcium MXE ────────────────────────────────────
  console.log("Step 1: Uploading determine_winner circuit...");
  const rawCircuit = fs.readFileSync("build/determine_winner.arcis");
  await uploadCircuit(provider, "determine_winner", program.programId, rawCircuit, true);
  console.log("  ✓ Circuit uploaded (or already exists)\n");

  // ── Step 2: Initialize computation definition on-chain ──────────────────────
  console.log("Step 2: Initializing computation definition...");

  const baseSeed    = getArciumAccountBaseSeed("ComputationDefinitionAccount");
  const offset      = getCompDefAccOffset("determine_winner");
  const compDefPDA  = PublicKey.findProgramAddressSync(
    [baseSeed, program.programId.toBuffer(), offset],
    getArciumProgramId()
  )[0];

  const arciumProgram = getArciumProgram(provider);
  const mxeAccount    = getMXEAccAddress(program.programId);
  const mxeAcc        = await arciumProgram.account.mxeAccount.fetch(mxeAccount);
  const lutAddress    = getLookupTableAddress(program.programId, mxeAcc.lutOffsetSlot);

  try {
    const sig = await program.methods
      .initDetermineWinnerCompDef()
      .accounts({
        compDefAccount:     compDefPDA,
        payer:              payer.publicKey,
        mxeAccount,
        addressLookupTable: lutAddress,
      })
      .signers([payer])
      .rpc({ commitment: "confirmed" });
    console.log("  ✓ Comp def initialized:", sig);
  } catch (e: any) {
    if (e.message?.includes("already in use") || e.logs?.some((l: string) => l.includes("already in use"))) {
      console.log("  ✓ Comp def already initialized — skipping");
    } else {
      throw e;
    }
  }

  console.log("\n✅ Devnet setup complete. Program is ready to use.");
  console.log(`   Program: ${program.programId.toBase58()}`);
  console.log(`   Comp def: ${compDefPDA.toBase58()}`);
}

main().catch((err) => {
  console.error("Setup failed:", err);
  process.exit(1);
});
