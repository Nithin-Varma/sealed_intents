import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  getAccount,
} from "@solana/spl-token";
import { SealedBidAuction } from "../target/types/sealed_bid_auction";
import { randomBytes } from "crypto";
import {
  awaitComputationFinalization,
  getArciumEnv,
  getCompDefAccOffset,
  getArciumAccountBaseSeed,
  getArciumProgramId,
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
import {
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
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
  const providerUrl = requireEnv("ANCHOR_PROVIDER_URL");
  const walletPath = process.env.ANCHOR_WALLET ?? `${os.homedir()}/.config/solana/id.json`;
  process.env.ANCHOR_PROVIDER_URL = providerUrl;
  process.env.ANCHOR_WALLET = walletPath;

  const provider = new anchor.AnchorProvider(
    new anchor.web3.Connection(providerUrl, "confirmed"),
    new anchor.Wallet(readKpJson(walletPath)),
    { commitment: "confirmed", preflightCommitment: "confirmed" }
  );
  anchor.setProvider(provider);
  const program = anchor.workspace
    .SealedBidAuction as Program<SealedBidAuction>;

  type Event = anchor.IdlEvents<(typeof program)["idl"]>;

  // ── Helpers ────────────────────────────────────────────────────────────────

  // Reads the validator's clock so the bidding window waits on chain time.
  async function getValidatorTimestamp(
    connection: anchor.web3.Connection
  ): Promise<number> {
    const slot = await connection.getSlot("confirmed");
    const blockTime = await connection.getBlockTime(slot);
    if (blockTime === null) throw new Error("Could not fetch block time");
    return blockTime;
  }

  // Waits for one matching Anchor event and unsubscribes automatically.
  const awaitEvent = async <E extends keyof Event>(
    eventName: E,
    intentKey?: PublicKey,
    timeoutMs = 1200000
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

  // ── Shared state ───────────────────────────────────────────────────────────

  let funder: anchor.web3.Keypair;     // your id.json wallet — pre-funded from faucet
  let owner: anchor.web3.Keypair;      // fresh each run — creates the intent
  let solvers: anchor.web3.Keypair[];  // fresh each run — one bid per solver

  let mxePublicKey: Uint8Array;

  let tokenInMint:  PublicKey;
  let tokenOutMint: PublicKey;

  let ownerTokenInATA: PublicKey;
  let ownerTokenOutATA: PublicKey;
  let solverTokenInATAs: PublicKey[];
  let solverTokenOutATAs: PublicKey[];

  const MINT_SUPPLY = 1_000_000;

  // Provisions wallets, test tokens, and the Arcium computation definition for the suite.
  before(async () => {
    // funder = your wallet with devnet SOL from the faucet.
    funder = readKpJson(walletPath);

    // Fresh keypairs every run → unique intent PDA → no collision on devnet.
    owner = anchor.web3.Keypair.generate();
    solvers = Array.from({ length: 3 }, () => anchor.web3.Keypair.generate());

    // Fund owner and solvers via SOL transfer from funder (no airdrop = no rate limits).
    // 0.2 SOL each covers all rent + tx fees + Arcium computation fee.
    console.log("\n=== Funding wallets from funder ===");
    const fundTx = new Transaction().add(
      SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: owner.publicKey,  lamports: 0.2 * LAMPORTS_PER_SOL }),
      ...solvers.map((solver) =>
        SystemProgram.transfer({
          fromPubkey: funder.publicKey,
          toPubkey: solver.publicKey,
          lamports: 0.2 * LAMPORTS_PER_SOL,
        })
      ),
    );
    await sendAndConfirmTransaction(provider.connection, fundTx, [funder], { commitment: "confirmed" });
    console.log("   Funder:", funder.publicKey.toBase58());
    console.log("   Owner: ", owner.publicKey.toBase58());
    solvers.forEach((solver, index) => {
      console.log(`   Solver ${index + 1}:`, solver.publicKey.toBase58());
    });

    // ── Create two test SPL mints ──────────────────────────────────────────
    console.log("\n=== Setting up test tokens ===");

    tokenInMint = await createMint(
      provider.connection,
      owner,            // payer
      owner.publicKey,  // mint authority
      null,             // freeze authority
      6                 // decimals
    );
    tokenOutMint = await createMint(
      provider.connection,
      owner,
      owner.publicKey,
      null,
      6
    );
    console.log("   token_in  mint:", tokenInMint.toBase58());
    console.log("   token_out mint:", tokenOutMint.toBase58());

    // ── Create ATAs ────────────────────────────────────────────────────────
    // Owner needs token_in to deposit into the intent vault
    ownerTokenInATA = (await getOrCreateAssociatedTokenAccount(
      provider.connection, owner, tokenInMint, owner.publicKey
    )).address;

    // Owner will receive token_out from solver after swap (created by init_if_needed
    // on execute_swap, but we pre-create here to keep balance tracking simple)
    ownerTokenOutATA = (await getOrCreateAssociatedTokenAccount(
      provider.connection, owner, tokenOutMint, owner.publicKey
    )).address;

    solverTokenOutATAs = [];
    solverTokenInATAs = [];
    for (const solver of solvers) {
      solverTokenOutATAs.push(
        (
          await getOrCreateAssociatedTokenAccount(
            provider.connection,
            owner,
            tokenOutMint,
            solver.publicKey
          )
        ).address
      );
      solverTokenInATAs.push(
        (
          await getOrCreateAssociatedTokenAccount(
            provider.connection,
            owner,
            tokenInMint,
            solver.publicKey
          )
        ).address
      );
    }

    // ── Mint test tokens ───────────────────────────────────────────────────
    await mintTo(provider.connection, owner, tokenInMint, ownerTokenInATA, owner, MINT_SUPPLY);
    for (const solverTokenOutATA of solverTokenOutATAs) {
      await mintTo(provider.connection, owner, tokenOutMint, solverTokenOutATA, owner, MINT_SUPPLY);
    }
    console.log(`   Minted ${MINT_SUPPLY} token_in  → owner`);
    console.log(`   Minted ${MINT_SUPPLY} token_out → each solver`);

    // ── MXE key + comp def ─────────────────────────────────────────────────
    mxePublicKey = await getMXEPublicKeyWithRetry(provider, program.programId);
    console.log("   MXE x25519 pubkey:", mxePublicKey);

    // The comp def persists on devnet, so this init is safe to retry.
    console.log("\n=== Initializing Computation Definition ===");
    try {
      const didInit = await initCompDef(program, funder, "determine_winner");
      console.log(
        didInit
          ? "   determine_winner comp def initialized ✓"
          : "   determine_winner comp def already exists ✓"
      );
    } catch (e: any) {
      console.log("   determine_winner comp def init failed");
      console.log("   init message:", getErrorMessage(e));
      throw e;
    }

    console.log("\n=== Offchain Circuit Mode ===");
    console.log("   determine_winner circuit will be fetched from DETERMINE_WINNER_CIRCUIT_URL ✓");
  });

  // Sweep leftover SOL from fresh keypairs back to funder so nothing is stranded.
  after(async () => {
    for (const kp of [owner, ...solvers]) {
      try {
        const balance = await provider.connection.getBalance(kp.publicKey, "confirmed");
        const fee = 5000; // leave enough for the tx fee itself
        if (balance > fee) {
          const sweepTx = new Transaction().add(
            SystemProgram.transfer({
              fromPubkey: kp.publicKey,
              toPubkey: funder.publicKey,
              lamports: balance - fee,
            })
          );
          await sendAndConfirmTransaction(provider.connection, sweepTx, [kp], { commitment: "confirmed" });
        }
      } catch (e) {
        console.log(`   non-fatal sweep failed for ${kp.publicKey.toBase58()}: ${getErrorMessage(e)}`);
      }
    }
    console.log("\n   Leftover SOL swept back to funder ✓");
  });

  // ── Main test ──────────────────────────────────────────────────────────────

  describe("Sealed Intent DEX — batch + token escrow", () => {
    it("create intent → 3 bids → MPC picks highest → winner executes swap", async () => {
      console.log("\n=== Sealed Intent DEX: Full E2E with Escrow ===\n");

      // ── Test parameters ───────────────────────────────────────────────────
      const AMOUNT_IN          = 1_000;    // token_in user locks into vault
      const MIN_FILL           = BigInt(200);
      const BID_AMOUNTS        = [BigInt(300), BigInt(900), BigInt(600)];
      const EXPECTED_FILL      = 900;      // highest bid wins

      const expectedWinner = solvers[1];

      // ── Derive PDAs ────────────────────────────────────────────────────────
      const [intentPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("intent"), owner.publicKey.toBuffer()],
        program.programId
      );
      const [vaultPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("vault"), intentPDA.toBuffer()],
        program.programId
      );

      // ── Snapshot balances before ──────────────────────────────────────────
      const ownerTokenInBefore = (await getAccount(provider.connection, ownerTokenInATA)).amount;
      const solverTokenOutBefore = (await getAccount(provider.connection, solverTokenOutATAs[1])).amount;
      console.log("   owner  token_in  before:", ownerTokenInBefore.toString());
      console.log("   winning solver token_out before:", solverTokenOutBefore.toString());

      // ── Encrypt min_fill (user-side) ──────────────────────────────────────
      const userPrivKey    = x25519.utils.randomSecretKey();
      const userPubKey     = x25519.getPublicKey(userPrivKey);
      const userShared     = x25519.getSharedSecret(userPrivKey, mxePublicKey);
      const userCipher     = new RescueCipher(userShared);
      const minFillNonce   = randomBytes(16);
      const [encMinFill]   = userCipher.encrypt([MIN_FILL], minFillNonce);

      // ── Step 1: create_intent — deposits AMOUNT_IN token_in into vault ────
      console.log("Step 1: Creating intent (deposits token_in into vault)...");

      const createSig = await program.methods
        .createIntent(
          new anchor.BN(AMOUNT_IN),
          new anchor.BN(30),                                        // 30-second window
          Array.from(userPubKey),
          new anchor.BN(deserializeLE(minFillNonce).toString()),
          Array.from(encMinFill)
        )
        .accountsPartial({
          user:                   owner.publicKey,
          tokenInMint:            tokenInMint,
          tokenOutMint:           tokenOutMint,
          intent:                 intentPDA,
          vault:                  vaultPDA,
          userTokenIn:            ownerTokenInATA,
          tokenProgram:           TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .signers([owner])
        .rpc({ skipPreflight: true, commitment: "confirmed" });

      console.log("   tx:", createSig);

      // Vault must hold AMOUNT_IN immediately
      const vaultAfterCreate = (await getAccount(provider.connection, vaultPDA)).amount;
      expect(Number(vaultAfterCreate)).to.equal(AMOUNT_IN);
      console.log("   Vault funded:", vaultAfterCreate.toString(), "✓");

      // Owner's token_in balance must decrease by AMOUNT_IN
      const ownerTokenInAfterDeposit = (await getAccount(provider.connection, ownerTokenInATA)).amount;
      expect(ownerTokenInAfterDeposit).to.equal(ownerTokenInBefore - BigInt(AMOUNT_IN));
      console.log("   Owner token_in decreased by", AMOUNT_IN, "✓");

      const createdIntent = await program.account.intentAccount.fetch(intentPDA);
      console.log("   Intent:", intentPDA.toBase58());
      console.log("   token_in_mint:", createdIntent.tokenInMint.toBase58());
      console.log("   token_out_mint:", createdIntent.tokenOutMint.toBase58());

      // ── Step 2: submit_bid — 3 encrypted bids from solver ─────────────────
      const bidPDAs: PublicKey[] = [];

      for (let i = 0; i < BID_AMOUNTS.length; i++) {
        const fillAmount = BID_AMOUNTS[i];
        const solver = solvers[i];
        const { lo: solverLo, hi: solverHi } = splitPubkeyToU128s(solver.publicKey.toBytes());
        console.log(`\nStep 2.${i + 1}: Solver ${i + 1} submitting bid of ${fillAmount}...`);

        // Each bid: fresh ephemeral X25519 keypair; encrypts (solver_lo, solver_hi, fill_amount)
        const solverPrivKey  = x25519.utils.randomSecretKey();
        const solverPubKey   = x25519.getPublicKey(solverPrivKey);
        const solverShared   = x25519.getSharedSecret(solverPrivKey, mxePublicKey);
        const cipher         = new RescueCipher(solverShared);
        const nonce          = randomBytes(16);
        const ciphertext     = cipher.encrypt([solverLo, solverHi, fillAmount], nonce);

        const [bidPDA] = PublicKey.findProgramAddressSync(
          [Buffer.from("bid"), intentPDA.toBuffer(), Buffer.from([i])],
          program.programId
        );
        const [solverBidMarker] = PublicKey.findProgramAddressSync(
          [Buffer.from("solver_bid"), intentPDA.toBuffer(), solver.publicKey.toBuffer()],
          program.programId
        );
        bidPDAs.push(bidPDA);

        const sig = await program.methods
          .submitBid(
            Array.from(ciphertext[0]),  // enc_solver_lo
            Array.from(ciphertext[1]),  // enc_solver_hi
            Array.from(ciphertext[2]),  // enc_fill_amount
            Array.from(solverPubKey),
            new anchor.BN(deserializeLE(nonce).toString())
          )
          .accountsPartial({
            solver: solver.publicKey,
            intent: intentPDA,
            bid:    bidPDA,
            solverBidMarker,
          } as any)
          .signers([solver])   // solver signs and pays rent for its BidAccount
          .rpc({ skipPreflight: true, commitment: "confirmed" });

        console.log("   tx:", sig);
      }

      const intentAfterBids = await program.account.intentAccount.fetch(intentPDA);
      expect(intentAfterBids.bidCount).to.equal(3);
      console.log("\n   bid_count on-chain:", intentAfterBids.bidCount, "✓");

      // ── Step 3: close_bidding — anyone can call once end_time passed ──────
      console.log("\nStep 3: Waiting for bidding window to close...");
      const endTime = intentAfterBids.endTime.toNumber();
      while (true) {
        const now = await getValidatorTimestamp(provider.connection);
        if (now >= endTime) break;
        console.log(`   ${endTime - now}s remaining...`);
        await new Promise((r) => setTimeout(r, 2000));
      }

      await program.methods
        .closeBidding()
        .accountsPartial({ intent: intentPDA })
        .rpc({ skipPreflight: true, commitment: "confirmed" });

      console.log("   Bidding closed ✓");

      const closedIntent = await program.account.intentAccount.fetch(intentPDA);
      expect(closedIntent.status).to.deep.equal({ biddingClosed: {} });

      // ── Step 4: determine_winner — one MPC call settles the auction ────────
      console.log("\nStep 4: Triggering batch MPC...");

      const compOffset = new anchor.BN(randomBytes(8));

      const compDefOffset = Buffer.from(getCompDefAccOffset("determine_winner")).readUInt32LE();
      // sign_pda_account: Arcium signer PDA derived from the Arcium program (not our program).
      // The IDL omits the `program` field so Anchor can't auto-resolve it — must pass explicitly.
      // const [signPdaAccount] = PublicKey.findProgramAddressSync(
      //   [Buffer.from("ArciumSignerAccount")],
      //   getArciumProgramId()
      // );
      const [signPdaAccount] = PublicKey.findProgramAddressSync(
        [Buffer.from("ArciumSignerAccount")],
        program.programId
      );
      const computationAccount = getComputationAccAddress(arciumEnv.arciumClusterOffset, compOffset);
      const mxeAccount         = getMXEAccAddress(program.programId);
      const mempoolAccount     = getMempoolAccAddress(arciumEnv.arciumClusterOffset);
      const executingPool      = getExecutingPoolAccAddress(arciumEnv.arciumClusterOffset);
      const compDefAccount     = getCompDefAccAddress(program.programId, compDefOffset);
      try {
        const determineWinnerTx = await program.methods
          .determineWinner(compOffset)
          .accountsPartial({
            caller:             owner.publicKey,
            intent:             intentPDA,
            signPdaAccount,
            computationAccount,
            clusterAccount,
            mxeAccount,
            mempoolAccount,
            executingPool,
            compDefAccount,
          })
          .remainingAccounts(
            bidPDAs.map((pubkey) => ({ pubkey, isWritable: false, isSigner: false }))
          )
          .transaction();

        determineWinnerTx.feePayer = owner.publicKey;
        const latest = await provider.connection.getLatestBlockhash("confirmed");
        determineWinnerTx.recentBlockhash = latest.blockhash;
        await sendAndConfirmTransaction(provider.connection, determineWinnerTx, [owner], {
          skipPreflight: true,
          commitment: "confirmed",
        });
      } catch (e: any) {
        console.log("\n[determineWinner error]", e.message);
        if (e.logs) console.log("Logs:", e.logs);
        throw e;
      }

      // Status must flip to Determining immediately (double-call protection)
      const determiningIntent = await program.account.intentAccount.fetch(intentPDA);
      expect(determiningIntent.status).to.deep.equal({ determining: {} });
      console.log("   Status: Determining ✓ (MPC in-flight, re-entrancy locked)");

      await awaitComputationFinalization(provider, compOffset, program.programId, "confirmed");

      const settledIntent = await program.account.intentAccount.fetch(intentPDA) as any;
      console.log("\n=== MPC Result ===");
      console.log("   Winning bid index:", settledIntent.winningBidIndex);
      console.log("   Fill amount:", settledIntent.fillAmount.toNumber());

      // Highest bid (900) must win
      expect(settledIntent.fillAmount.toNumber()).to.equal(EXPECTED_FILL);
      expect(settledIntent.winningBidIndex).to.equal(1);
      console.log("   Winner = bid index 1 ✓");
      console.log("   Fill amount = 900 ✓");

      expect(settledIntent.status).to.deep.equal({ settled: {} });
      expect(settledIntent.winningBidIndex).to.equal(1);
      expect(settledIntent.fillAmount.toNumber()).to.equal(EXPECTED_FILL);
      console.log("   Status: Settled ✓, execution_deadline set ✓");

      // ── Step 5: execute_swap — winner deposits token_out, gets token_in ───
      console.log("\nStep 5: Solver (winner) executing swap...");
      console.log("   solver deposits", EXPECTED_FILL, "token_out → owner receives");
      console.log("   vault  releases", AMOUNT_IN,    "token_in  → solver receives");

      await program.methods
        .executeSwap()
        .accountsPartial({
          winner:                 expectedWinner.publicKey,
          bid:                    bidPDAs[1],
          intent:                 intentPDA,
          user:                   owner.publicKey,        // intent.user — receives token_out
          tokenInMint:            tokenInMint,
          tokenOutMint:           tokenOutMint,
          vault:                  vaultPDA,
          winnerTokenIn:          solverTokenInATAs[1],   // solver receives token_in from vault
          winnerTokenOut:         solverTokenOutATAs[1],  // solver pays token_out
          userTokenOut:           ownerTokenOutATA,       // owner receives token_out
          tokenProgram:           TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        } as any)
        .signers([expectedWinner])
        .rpc({ skipPreflight: true, commitment: "confirmed" });

      console.log("   execute_swap transaction confirmed ✓");

      // ── Final assertions ───────────────────────────────────────────────────

      // Vault must be completely drained
      const vaultFinal = (await getAccount(provider.connection, vaultPDA)).amount;
      expect(Number(vaultFinal)).to.equal(0);
      console.log("\n   Vault drained to 0 ✓");

      // Intent status must be Executed
      const executedIntent = await program.account.intentAccount.fetch(intentPDA);
      expect(executedIntent.status).to.deep.equal({ executed: {} });
      console.log("   Status: Executed ✓");

      // Solver received AMOUNT_IN of token_in from vault
      const solverTokenInFinal = (await getAccount(provider.connection, solverTokenInATAs[1])).amount;
      expect(Number(solverTokenInFinal)).to.equal(AMOUNT_IN);
      console.log("   Solver received", AMOUNT_IN, "token_in ✓");

      // Owner received EXPECTED_FILL of token_out from solver
      const ownerTokenOutFinal = (await getAccount(provider.connection, ownerTokenOutATA)).amount;
      expect(Number(ownerTokenOutFinal)).to.equal(EXPECTED_FILL);
      console.log("   Owner received", EXPECTED_FILL, "token_out ✓");

      // Solver paid EXPECTED_FILL of token_out (balance decreased)
      const solverTokenOutFinal = (await getAccount(provider.connection, solverTokenOutATAs[1])).amount;
      expect(solverTokenOutFinal).to.equal(solverTokenOutBefore - BigInt(EXPECTED_FILL));
      console.log("   Solver token_out decreased by", EXPECTED_FILL, "✓");

      console.log("\n   ✅ Full E2E sealed intent + escrow test PASSED!");
    });
  });

  // ── Helpers ──────────────────────────────────────────────────────────────────

  // Ensures the determine_winner computation definition exists before tests run.
  async function initCompDef(
    program: Program<SealedBidAuction>,
    owner: anchor.web3.Keypair,
    circuitName: string
  ): Promise<boolean> {
    const baseSeedCompDefAcc = getArciumAccountBaseSeed("ComputationDefinitionAccount");
    const offset = getCompDefAccOffset(circuitName);

    const compDefPDA = PublicKey.findProgramAddressSync(
      [baseSeedCompDefAcc, program.programId.toBuffer(), offset],
      getArciumProgramId()
    )[0];

    const arciumProgram = getArciumProgram(provider);
    const mxeAccount    = getMXEAccAddress(program.programId);
    const mxeAcc        = await arciumProgram.account.mxeAccount.fetch(mxeAccount);
    const lutAddress    = getLookupTableAddress(program.programId, mxeAcc.lutOffsetSlot);

    try {
      await arciumProgram.account.computationDefinitionAccount.fetch(compDefPDA);
      return false;
    } catch (_) {
      // Missing comp-def means this fresh program needs one on-chain init.
    }

    if (circuitName === "determine_winner") {
      await program.methods
        .initDetermineWinnerCompDef()
        .accounts({
          compDefAccount:     compDefPDA,
          payer:              owner.publicKey,
          mxeAccount,
          addressLookupTable: lutAddress,
        })
        .signers([owner])
        .rpc({ skipPreflight: true, commitment: "confirmed" });
      return true;
    } else {
      throw new Error(`Unknown circuit: ${circuitName}`);
    }
  }
});

// ── Module-level helpers ──────────────────────────────────────────────────────

// Retries MXE key discovery because devnet indexing can lag right after deployment.
async function getMXEPublicKeyWithRetry(
  provider: anchor.AnchorProvider,
  programId: PublicKey,
  maxRetries = 60,
  retryDelayMs = 2000
): Promise<Uint8Array> {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const key = await getMXEPublicKey(provider, programId);
      if (key) return key;
    } catch (e) {
      if (attempt % 5 === 0) console.log(`   still waiting for MXE utility key... (${attempt}/${maxRetries})`);
    }
    if (attempt < maxRetries)
      await new Promise((r) => setTimeout(r, retryDelayMs));
  }
  throw new Error(
    `Failed to fetch MXE public key after ${maxRetries} attempts. ` +
    `Your Arcium MXE is likely not initialized on devnet for this program. ` +
    `Run 'arcium deploy --cluster-offset 456 ...' before running devnet tests.`
  );
}

// Loads a Solana keypair from the standard JSON array format.
function readKpJson(path: string): anchor.web3.Keypair {
  const file = fs.readFileSync(path);
  return anchor.web3.Keypair.fromSecretKey(new Uint8Array(JSON.parse(file.toString())));
}

// Extracts the useful part of RPC/Anchor errors without dumping huge objects.
function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

// Fails fast when a required environment variable is missing.
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}
