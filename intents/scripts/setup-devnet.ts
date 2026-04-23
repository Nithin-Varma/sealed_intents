/**
 * One-time devnet setup script.
 * Run AFTER `arcium deploy --cluster-offset 456 ...` or another deploy flow
 * that initializes the program's MXE account on devnet.
 *
 * Does one thing:
 *   1. Calls init_determine_winner_comp_def on-chain with an offchain circuit URL
 *
 * Safe to re-run — comp-def init is idempotent (skip if already exists).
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
  getMXEAccAddress,
  getLookupTableAddress,
  getArciumProgram,
} from "@arcium-hq/client";
import * as fs from "fs";
import * as os from "os";
import { SealedBidAuction } from "../target/types/sealed_bid_auction";

// Initializes the offchain computation definition against an already deployed MXE.
async function main() {
  const providerUrl = requireEnv("ANCHOR_PROVIDER_URL");
  const walletPath = process.env.ANCHOR_WALLET ?? `${os.homedir()}/.config/solana/id.json`;
  const raw = fs.readFileSync(walletPath);
  const payer = anchor.web3.Keypair.fromSecretKey(new Uint8Array(JSON.parse(raw.toString())));
  process.env.ANCHOR_PROVIDER_URL = providerUrl;
  process.env.ANCHOR_WALLET = walletPath;

  const provider = new anchor.AnchorProvider(
    new anchor.web3.Connection(providerUrl, "confirmed"),
    new anchor.Wallet(payer),
    { commitment: "confirmed", preflightCommitment: "confirmed" }
  );
  anchor.setProvider(provider);
  const program = anchor.workspace.SealedBidAuction as Program<SealedBidAuction>;

  console.log("Payer:      ", payer.publicKey.toBase58());
  console.log("Program ID: ", program.programId.toBase58());
  console.log("Cluster:    ", provider.connection.rpcEndpoint);
  console.log();

  // ── Step 1: Initialize computation definition on-chain ──────────────────────
  console.log("Step 1: Initializing computation definition...");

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
    await arciumProgram.account.computationDefinitionAccount.fetch(compDefPDA);
    console.log("  ✓ Comp def already initialized — skipping");
    printComplete(program.programId, compDefPDA);
    return;
  } catch (_) {
    // Missing comp-def means this fresh program needs one on-chain init.
  }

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

  printComplete(program.programId, compDefPDA);
}

main().catch((err) => {
  console.error("Setup failed:", err);
  process.exit(1);
});

// Fails fast when a required environment variable is missing.
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

// Prints the stable addresses needed by clients after setup completes.
function printComplete(programId: PublicKey, compDefPDA: PublicKey) {
  console.log("\n✅ Devnet setup complete. Program is ready to use.");
  console.log(`   Program: ${programId.toBase58()}`);
  console.log(`   Comp def: ${compDefPDA.toBase58()}`);
}
