import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { SealedBidAuction } from "../target/types/sealed_bid_auction";
import { randomBytes } from "crypto";
import {
  awaitComputationFinalization,
  getArciumEnv,
  getCompDefAccOffset,
  getArciumAccountBaseSeed,
  getArciumProgramId,
  uploadCircuit,
  RescueCipher,
  deserializeLE,
  getMXEPublicKey,
  getMXEAccAddress,
  getMempoolAccAddress,
  getCompDefAccAddress,
  getExecutingPoolAccAddress,
  getComputationAccAddress,
  getClusterAccAddress,
  getLookupTableAddress,
  getArciumProgram,
  x25519,
} from "@arcium-hq/client";
import * as fs from "fs";
import * as os from "os";
import { expect } from "chai";

/** Split a 32-byte Solana pubkey into two 128-bit halves (little-endian). */
function splitPubkeyToU128s(pubkey: Uint8Array): { lo: bigint; hi: bigint } {
  return {
    lo: deserializeLE(pubkey.slice(0, 16)),
    hi: deserializeLE(pubkey.slice(16, 32)),
  };
}

describe("SealedIntents", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const program = anchor.workspace
    .SealedBidAuction as Program<SealedBidAuction>;
  const provider = anchor.getProvider();

  type Event = anchor.IdlEvents<(typeof program)["idl"]>;

  async function getValidatorTimestamp(
    connection: anchor.web3.Connection
  ): Promise<number> {
    const slot = await connection.getSlot("confirmed");
    const blockTime = await connection.getBlockTime(slot);
    if (blockTime === null) throw new Error("Could not fetch block time");
    return blockTime;
  }

  const awaitEvent = async <E extends keyof Event>(
    eventName: E,
    intentKey?: PublicKey,
    timeoutMs = 120000
  ): Promise<Event[E]> => {
    let listenerId: number;
    let timeoutId: NodeJS.Timeout;
    const event = await new Promise<Event[E]>((res, rej) => {
      listenerId = program.addEventListener(
        eventName,
        (event: Record<string, unknown>) => {
          if (
            intentKey &&
            event.intent instanceof PublicKey &&
            !event.intent.equals(intentKey)
          )
            return;
          clearTimeout(timeoutId);
          res(event as Event[E]);
        }
      );
      timeoutId = setTimeout(() => {
        program.removeEventListener(listenerId);
        rej(new Error(`Event ${eventName} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    });
    await program.removeEventListener(listenerId);
    return event;
  };

  const arciumEnv = getArciumEnv();
  const clusterAccount = getClusterAccAddress(arciumEnv.arciumClusterOffset);

  let owner: anchor.web3.Keypair;
  let mxePublicKey: Uint8Array;
  let compDefsInitialized = false;

  before(async () => {
    owner = readKpJson(`${os.homedir()}/.config/solana/id.json`);

    mxePublicKey = await getMXEPublicKeyWithRetry(
      provider as anchor.AnchorProvider,
      program.programId
    );
    console.log("MXE x25519 pubkey:", mxePublicKey);

    if (!compDefsInitialized) {
      console.log("\n=== Initializing Computation Definition ===\n");
      console.log("1. determine_winner...");
      await initCompDef(program, owner, "determine_winner");
      console.log("   Done.\n");
      compDefsInitialized = true;
    }
  });

  describe("Sealed Intent DEX — batch", () => {
    it("creates intent with private min_fill, collects 3 bids, MPC picks highest", async () => {
      console.log("\n=== Sealed Intent DEX (Batch) Test ===\n");

      // ── Keys & shared cipher setup ─────────────────────────────────────────
      // All three bids come from the same keypair in this test (owner acts as
      // every solver). Real deployments use separate solver wallets.
      const solver = owner;
      const solverPubkey = solver.publicKey.toBytes();
      const { lo: solverLo, hi: solverHi } = splitPubkeyToU128s(solverPubkey);

      // ── User encrypts min_fill before creating intent ───────────────────────
      const MIN_FILL = BigInt(200); // bids of 300, 900, 600 all pass the floor
      const userPrivateKey = x25519.utils.randomSecretKey();
      const userPublicKey = x25519.getPublicKey(userPrivateKey);
      const userSharedSecret = x25519.getSharedSecret(userPrivateKey, mxePublicKey);
      const userCipher = new RescueCipher(userSharedSecret);
      const minFillNonce = randomBytes(16);
      const [encMinFill] = userCipher.encrypt([MIN_FILL], minFillNonce);

      // ── Step 1: Create intent (no MPC, instant) ────────────────────────────
      console.log("Step 1: Creating intent (instant, no MPC)...");

      const [intentPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("intent"), owner.publicKey.toBuffer()],
        program.programId
      );

      const intentCreatedPromise = awaitEvent("intentCreatedEvent", intentPDA);

      const createSig = await program.methods
        .createIntent(
          new anchor.BN(1000),                                     // amount_in (public)
          new anchor.BN(30),                                       // duration (seconds)
          Array.from(userPublicKey),                               // user_pubkey (X25519)
          new anchor.BN(deserializeLE(minFillNonce).toString()),   // min_fill_nonce
          Array.from(encMinFill)                                   // enc_min_fill
        )
        .accountsPartial({
          user: owner.publicKey,
          intent: intentPDA,
        })
        .rpc({ commitment: "confirmed" });

      console.log("   Create intent tx:", createSig);
      const intentCreatedEvent = await intentCreatedPromise;
      console.log("   Intent:", intentCreatedEvent.intent.toBase58());
      console.log("   amount_in:", intentCreatedEvent.amountIn.toString());

      // ── Step 2: Submit 3 bids ──────────────────────────────────────────────
      // Amounts: 300, 900, 600. Winner should be bid[1] = 900.
      const BID_AMOUNTS = [BigInt(300), BigInt(900), BigInt(600)];
      const bidPDAs: PublicKey[] = [];

      for (let i = 0; i < BID_AMOUNTS.length; i++) {
        const fillAmount = BID_AMOUNTS[i];
        console.log(`\nStep 2.${i + 1}: Submitting bid of ${fillAmount}...`);

        // Each bid uses a fresh ephemeral X25519 keypair
        const solverPrivateKey = x25519.utils.randomSecretKey();
        const solverPublicKey = x25519.getPublicKey(solverPrivateKey);
        const sharedSecret = x25519.getSharedSecret(solverPrivateKey, mxePublicKey);
        const cipher = new RescueCipher(sharedSecret);

        const nonce = randomBytes(16);
        const ciphertext = cipher.encrypt([solverLo, solverHi, fillAmount], nonce);

        const [bidPDA] = PublicKey.findProgramAddressSync(
          [Buffer.from("bid"), intentPDA.toBuffer(), Buffer.from([i])],
          program.programId
        );
        bidPDAs.push(bidPDA);

        const sig = await program.methods
          .submitBid(
            Array.from(ciphertext[0]), // enc_solver_lo
            Array.from(ciphertext[1]), // enc_solver_hi
            Array.from(ciphertext[2]), // enc_fill_amount
            Array.from(solverPublicKey),
            new anchor.BN(deserializeLE(nonce).toString())
          )
          .accountsPartial({
            solver: solver.publicKey,
            intent: intentPDA,
            bid: bidPDA,
          })
          .rpc({ commitment: "confirmed" });

        console.log(`   Bid ${i} tx:`, sig);
      }

      // Verify bid_count on-chain
      const intentAccount = await program.account.intentAccount.fetch(intentPDA);
      expect(intentAccount.bidCount).to.equal(3);
      console.log("\n   All 3 bids submitted. bid_count:", intentAccount.bidCount);

      // ── Step 3: Wait for bidding window to close ───────────────────────────
      console.log("\nStep 3: Waiting for bidding window to close...");
      const endTime = intentAccount.endTime.toNumber();
      while (true) {
        const currentTime = await getValidatorTimestamp(provider.connection);
        if (currentTime >= endTime) break;
        const remaining = endTime - currentTime;
        console.log(`   ${remaining}s remaining...`);
        await new Promise((r) => setTimeout(r, 2000));
      }

      const biddingClosedPromise = awaitEvent("biddingClosedEvent", intentPDA);
      const closeSig = await program.methods
        .closeBidding()
        .accountsPartial({ intent: intentPDA })
        .rpc({ preflightCommitment: "confirmed", commitment: "confirmed" });

      console.log("   Close bidding tx:", closeSig);
      const biddingClosedEvent = await biddingClosedPromise;
      console.log("   Bidding closed, bid count:", biddingClosedEvent.bidCount);

      // ── Step 4: Determine winner via batch MPC ─────────────────────────────
      console.log("\nStep 4: Determining winner via batch MPC...");
      const winnerRevealedPromise = awaitEvent("winnerRevealedEvent", intentPDA);
      const resolveComputationOffset = new anchor.BN(randomBytes(8), "hex");

      const resolveSig = await program.methods
        .determineWinner(resolveComputationOffset)
        .accountsPartial({
          user: owner.publicKey,
          intent: intentPDA,
          computationAccount: getComputationAccAddress(
            arciumEnv.arciumClusterOffset,
            resolveComputationOffset
          ),
          clusterAccount,
          mxeAccount: getMXEAccAddress(program.programId),
          mempoolAccount: getMempoolAccAddress(arciumEnv.arciumClusterOffset),
          executingPool: getExecutingPoolAccAddress(arciumEnv.arciumClusterOffset),
          compDefAccount: getCompDefAccAddress(
            program.programId,
            Buffer.from(getCompDefAccOffset("determine_winner")).readUInt32LE()
          ),
        })
        .remainingAccounts(
          bidPDAs.map((pubkey) => ({
            pubkey,
            isWritable: false,
            isSigner: false,
          }))
        )
        .rpc({ skipPreflight: true, commitment: "confirmed" });

      console.log("   Determine winner tx:", resolveSig);

      await awaitComputationFinalization(
        provider as anchor.AnchorProvider,
        resolveComputationOffset,
        program.programId,
        "confirmed"
      );

      const winnerRevealedEvent = await winnerRevealedPromise;

      // ── Results ────────────────────────────────────────────────────────────
      console.log("\n=== Results ===");
      console.log(
        "   Winner:",
        Buffer.from(winnerRevealedEvent.winner).toString("hex")
      );
      console.log(
        "   Fill amount:",
        winnerRevealedEvent.fillAmount.toNumber()
      );

      // Highest bid (900) should win
      expect(winnerRevealedEvent.fillAmount.toNumber()).to.equal(900);

      // Winner bytes should match solver's Solana pubkey
      const expectedWinner = Buffer.from(solverPubkey).toString("hex");
      const actualWinner = Buffer.from(winnerRevealedEvent.winner).toString("hex");
      expect(actualWinner).to.equal(expectedWinner);

      console.log("\n   Sealed intent batch test PASSED!");
    });
  });

  // ── Helpers ──────────────────────────────────────────────────────────────────

  async function initCompDef(
    program: Program<SealedBidAuction>,
    owner: anchor.web3.Keypair,
    circuitName: string
  ): Promise<string> {
    const baseSeedCompDefAcc = getArciumAccountBaseSeed(
      "ComputationDefinitionAccount"
    );
    const offset = getCompDefAccOffset(circuitName);

    const compDefPDA = PublicKey.findProgramAddressSync(
      [baseSeedCompDefAcc, program.programId.toBuffer(), offset],
      getArciumProgramId()
    )[0];

    const arciumProgram = getArciumProgram(provider as anchor.AnchorProvider);
    const mxeAccount = getMXEAccAddress(program.programId);
    const mxeAcc = await arciumProgram.account.mxeAccount.fetch(mxeAccount);
    const lutAddress = getLookupTableAddress(
      program.programId,
      mxeAcc.lutOffsetSlot
    );

    let sig: string;
    if (circuitName === "determine_winner") {
      sig = await program.methods
        .initDetermineWinnerCompDef()
        .accounts({
          compDefAccount: compDefPDA,
          payer: owner.publicKey,
          mxeAccount,
          addressLookupTable: lutAddress,
        })
        .signers([owner])
        .rpc({ preflightCommitment: "confirmed", commitment: "confirmed" });
    } else {
      throw new Error(`Unknown circuit: ${circuitName}`);
    }

    const rawCircuit = fs.readFileSync(`build/${circuitName}.arcis`);
    await uploadCircuit(
      provider as anchor.AnchorProvider,
      circuitName,
      program.programId,
      rawCircuit,
      true
    );

    return sig;
  }
});

async function getMXEPublicKeyWithRetry(
  provider: anchor.AnchorProvider,
  programId: PublicKey,
  maxRetries = 20,
  retryDelayMs = 500
): Promise<Uint8Array> {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const key = await getMXEPublicKey(provider, programId);
      if (key) return key;
    } catch (e) {
      console.log(`Attempt ${attempt} failed:`, e);
    }
    if (attempt < maxRetries)
      await new Promise((r) => setTimeout(r, retryDelayMs));
  }
  throw new Error(`Failed to fetch MXE public key after ${maxRetries} attempts`);
}

function readKpJson(path: string): anchor.web3.Keypair {
  const file = fs.readFileSync(path);
  return anchor.web3.Keypair.fromSecretKey(
    new Uint8Array(JSON.parse(file.toString()))
  );
}
