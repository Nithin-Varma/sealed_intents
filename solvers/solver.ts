// Solver bot: event-driven — bids on new intents, races to trigger MPC, executes swap if it wins.
// Run: ANCHOR_WALLET=~/.config/solana/id.json ANCHOR_PROVIDER_URL=https://api.devnet.solana.com npx ts-node solvers/solver.ts

import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
} from "@solana/spl-token";
import {
  getArciumEnv,
  getCompDefAccOffset,
  getMXEAccAddress,
  getMempoolAccAddress,
  getCompDefAccAddress,
  getExecutingPoolAccAddress,
  getComputationAccAddress,
  getClusterAccAddress,
  getMXEPublicKey,
  RescueCipher,
  deserializeLE,
  x25519,
} from "@arcium-hq/client";
import { randomBytes } from "crypto";
import * as fs from "fs";
import * as os from "os";
import { SealedBidAuction } from "../intents/target/types/sealed_bid_auction";

// fill rate: offer this fraction of amount_in as token_out (e.g. 0.9 = 10% margin)
const SOLVER_FILL_RATE = 0.9;

function log(...args: unknown[]) {
  console.log(new Date().toISOString(), "[solver]", ...args);
}

// splits a 32-byte pubkey into two little-endian u128s for Arcium encryption
function splitPubkey(pubkey: Uint8Array): { lo: bigint; hi: bigint } {
  const buf = Buffer.from(pubkey);
  let lo = BigInt(0), hi = BigInt(0);
  for (let i = 0; i < 16; i++) lo |= BigInt(buf[i]) << BigInt(8 * i);
  for (let i = 0; i < 16; i++) hi |= BigInt(buf[i + 16]) << BigInt(8 * i);
  return { lo, hi };
}

function deriveBidPDA(programId: PublicKey, intentPDA: PublicKey, bidIndex: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("bid"), intentPDA.toBuffer(), Buffer.from([bidIndex])],
    programId
  )[0];
}

function deriveSolverBidMarkerPDA(
  programId: PublicKey,
  intentPDA: PublicKey,
  solver: PublicKey,
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("solver_bid"), intentPDA.toBuffer(), solver.toBuffer()],
    programId
  )[0];
}

async function main() {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program  = anchor.workspace.SealedBidAuction as Program<SealedBidAuction>;

  const walletPath = process.env.SOLVER_WALLET ?? `${os.homedir()}/.config/solana/id.json`;
  const solver = anchor.web3.Keypair.fromSecretKey(
    new Uint8Array(JSON.parse(fs.readFileSync(walletPath).toString()))
  );

  const arciumEnv     = getArciumEnv();
  const clusterAccount = getClusterAccAddress(arciumEnv.arciumClusterOffset);

  const mxePublicKey = await getMXEPublicKey(provider, program.programId);
  if (!mxePublicKey) throw new Error("could not fetch MXE public key");

  log("Started. Pubkey:", solver.publicKey.toBase58());

  // intent key → bid index we submitted
  const myBids   = new Map<string, number>();
  // intents where we've already queued determine_winner
  const inFlight = new Set<string>();

  type Event = anchor.IdlEvents<(typeof program)["idl"]>;

  // new intent seen → compute fill amount and submit an encrypted bid
  program.addEventListener("intentCreatedEvent", async (ev: Event["intentCreatedEvent"]) => {
    const intentKey = ev.intent.toBase58();
    const fillAmount = BigInt(Math.floor(ev.amountIn.toNumber() * SOLVER_FILL_RATE));
    if (fillAmount === BigInt(0)) return;

    log(`[${intentKey.slice(0, 8)}] new intent ${ev.amountIn} token_in → bidding ${fillAmount}`);
    try {
      const bidIndex = await submitBid(program, solver, mxePublicKey, ev.intent, fillAmount);
      myBids.set(intentKey, bidIndex);
      log(`[${intentKey.slice(0, 8)}] ✓ bid submitted (index ${bidIndex})`);
    } catch (e: any) {
      log(`[${intentKey.slice(0, 8)}] bid failed:`, e.message ?? e);
    }
  });

  // bidding closed → race to call determine_winner (only one MPC fires; others fail cheaply)
  program.addEventListener("biddingClosedEvent", async (ev: Event["biddingClosedEvent"]) => {
    const intentKey = ev.intent.toBase58();
    if (!myBids.has(intentKey) || inFlight.has(intentKey)) return;

    inFlight.add(intentKey);
    log(`[${intentKey.slice(0, 8)}] bidding closed, racing for MPC...`);

    try {
      await triggerDetermineWinner(program, solver, arciumEnv, clusterAccount, ev.intent, ev.bidCount);
      log(`[${intentKey.slice(0, 8)}] determine_winner queued`);
    } catch (e: any) {
      inFlight.delete(intentKey);
      // another solver won the race — that's fine, we still wait for the result event
      if (!e.message?.includes("BiddingNotClosed") && !e.message?.includes("AlreadyDetermining")) {
        log(`[${intentKey.slice(0, 8)}] determine_winner failed:`, e.message ?? e);
      }
    }
  });

  // MPC result in → execute swap if we won, clean up either way
  program.addEventListener("winnerRevealedEvent", async (ev: Event["winnerRevealedEvent"]) => {
    const winnerEvent = ev as any;
    const intentKey = ev.intent.toBase58();
    const myBidIndex = myBids.get(intentKey);
    inFlight.delete(intentKey);
    myBids.delete(intentKey);

    const won = myBidIndex !== undefined && winnerEvent.winningBidIndex === myBidIndex;
    if (!won) {
      log(`[${intentKey.slice(0, 8)}] did not win`);
      return;
    }

    log(`[${intentKey.slice(0, 8)}] 🏆 won! executing swap (fill=${ev.fillAmount})...`);
    try {
      const intent = await program.account.intentAccount.fetch(ev.intent);
      await executeSwap(program, provider, solver, ev.intent, intent, winnerEvent.winningBidIndex);
      log(`[${intentKey.slice(0, 8)}] ✅ swap executed`);
    } catch (e: any) {
      log(`[${intentKey.slice(0, 8)}] execute_swap failed:`, e.message ?? e);
    }
  });

  log("Listening for events...");
  await new Promise(() => {}); // keep alive
}

async function submitBid(
  program: Program<SealedBidAuction>,
  solver: anchor.web3.Keypair,
  mxePublicKey: Uint8Array,
  intentPDA: PublicKey,
  fillAmount: bigint,
): Promise<number> {
  const intent   = await program.account.intentAccount.fetch(intentPDA);
  const bidIndex = intent.bidCount;
  const { lo, hi } = splitPubkey(solver.publicKey.toBytes());

  // fresh X25519 ephemeral keypair per bid — private key discarded after ECDH
  const privKey     = x25519.utils.randomSecretKey();
  const pubKey      = x25519.getPublicKey(privKey);
  const shared      = x25519.getSharedSecret(privKey, mxePublicKey);
  const cipher      = new RescueCipher(shared);
  const nonce       = randomBytes(16);
  const ciphertext  = cipher.encrypt([lo, hi, fillAmount], nonce);

  const bidPDA = deriveBidPDA(program.programId, intentPDA, bidIndex);
  const solverBidMarker = deriveSolverBidMarkerPDA(
    program.programId,
    intentPDA,
    solver.publicKey
  );

  await program.methods
    .submitBid(
      Array.from(ciphertext[0]),
      Array.from(ciphertext[1]),
      Array.from(ciphertext[2]),
      Array.from(pubKey),
      new BN(deserializeLE(nonce).toString()),
    )
    .accountsPartial({
      solver: solver.publicKey,
      intent: intentPDA,
      bid: bidPDA,
      solverBidMarker,
    } as any)
    .signers([solver])
    .rpc({ skipPreflight: true, commitment: "confirmed" });

  return bidIndex;
}

async function triggerDetermineWinner(
  program: Program<SealedBidAuction>,
  caller: anchor.web3.Keypair,
  arciumEnv: ReturnType<typeof getArciumEnv>,
  clusterAccount: PublicKey,
  intentPDA: PublicKey,
  bidCount: number,
) {
  const bidPDAs = Array.from({ length: bidCount }, (_, i) =>
    deriveBidPDA(program.programId, intentPDA, i)
  );
  const compOffset = new BN(randomBytes(8));

  // signPdaAccount: Arcium signer PDA derived from our program — IDL omits `program` field
  // so Anchor 0.32 can't auto-resolve it; compute and pass explicitly.
  const [signPdaAccount] = PublicKey.findProgramAddressSync(
    [Buffer.from("ArciumSignerAccount")],
    program.programId
  );

  await program.methods
    .determineWinner(compOffset)
    .accountsPartial({
      caller:             caller.publicKey,
      intent:             intentPDA,
      signPdaAccount,
      computationAccount: getComputationAccAddress(arciumEnv.arciumClusterOffset, compOffset),
      clusterAccount,
      mxeAccount:         getMXEAccAddress(program.programId),
      mempoolAccount:     getMempoolAccAddress(arciumEnv.arciumClusterOffset),
      executingPool:      getExecutingPoolAccAddress(arciumEnv.arciumClusterOffset),
      compDefAccount:     getCompDefAccAddress(
        program.programId,
        Buffer.from(getCompDefAccOffset("determine_winner")).readUInt32LE()
      ),
    } as any)
    .remainingAccounts(bidPDAs.map(pubkey => ({ pubkey, isWritable: false, isSigner: false })))
    .signers([caller])
    .rpc({ skipPreflight: true, commitment: "confirmed" });
}

async function executeSwap(
  program: Program<SealedBidAuction>,
  provider: anchor.AnchorProvider,
  solver: anchor.web3.Keypair,
  intentPDA: PublicKey,
  intent: Awaited<ReturnType<typeof program.account.intentAccount.fetch>>,
  winningBidIndex: number,
) {
  const [vaultPDA] = PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), intentPDA.toBuffer()],
    program.programId
  );
  const bidPDA = deriveBidPDA(program.programId, intentPDA, winningBidIndex);

  // ensure solver ATAs exist for both token sides before attempting transfer
  await getOrCreateAssociatedTokenAccount(provider.connection, solver, intent.tokenInMint,  solver.publicKey);
  await getOrCreateAssociatedTokenAccount(provider.connection, solver, intent.tokenOutMint, solver.publicKey);

  await program.methods
    .executeSwap()
    .accountsPartial({
      winner:                 solver.publicKey,
      intent:                 intentPDA,
      bid:                    bidPDA,
      user:                   intent.user,
      tokenInMint:            intent.tokenInMint,
      tokenOutMint:           intent.tokenOutMint,
      vault:                  vaultPDA,
      winnerTokenIn:          getAssociatedTokenAddressSync(intent.tokenInMint,  solver.publicKey),
      winnerTokenOut:         getAssociatedTokenAddressSync(intent.tokenOutMint, solver.publicKey),
      userTokenOut:           getAssociatedTokenAddressSync(intent.tokenOutMint, intent.user),
      tokenProgram:           TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    } as any)
    .signers([solver])
    .rpc({ skipPreflight: true, commitment: "confirmed" });
}

main().catch(err => { console.error("solver fatal:", err); process.exit(1); });
