"use client";

/**
 * Umbra Privacy integration for ParleySwap.
 *
 * Architecture:
 *  - The DERIVED signer (deterministic from wallet signMessage) handles all Umbra SDK
 *    operations (registration, signing kit-format transactions). It works because
 *    createSignerFromPrivateKeyBytes signs the raw messageBytes directly — no format
 *    conversion needed.
 *
 *  - SHIELD (2-step):
 *      1. SPL token transfer: main wallet ATA → derived address ATA  (anchorWallet signs)
 *      2. Umbra deposit: derived address ATA → derived address ETA    (derived signer signs)
 *
 *  - UNSHIELD (direct):
 *      Umbra withdrawal: derived address ETA → main wallet ATA
 *      (pass main wallet pubkey as destinationAddress)
 *
 * Why not main wallet as Umbra signer?
 *   The Umbra SDK uses @solana/kit transaction format internally.
 *   Bridging to @solana/web3.js VersionedTransaction for Phantom signing causes
 *   a serialization round-trip that corrupts the signed bytes, producing
 *   "Transaction did not pass signature verification".
 */

import {
  getUmbraClient,
  getUserRegistrationFunction,
  getPublicBalanceToEncryptedBalanceDirectDepositorFunction,
  getEncryptedBalanceToPublicBalanceDirectWithdrawerFunction,
  createSignerFromPrivateKeyBytes,
} from "@umbra-privacy/sdk";
import { getUserRegistrationProver } from "@umbra-privacy/web-zk-prover";
import { ed25519 } from "@noble/curves/ed25519";
import {
  PublicKey,
  Transaction,
  SystemProgram,
  Keypair,
} from "@solana/web3.js";
import {
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountInstruction,
  createSyncNativeInstruction,
  NATIVE_MINT,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { WSOL_MINT } from "./tokens";
import type { AnchorWallet } from "@solana/wallet-adapter-react";
import type { Connection } from "@solana/web3.js";

// ─── constants ────────────────────────────────────────────────────────────────

export const UMBRA_NETWORK   = "devnet" as const;
export const UMBRA_RPC_URL   = "https://api.devnet.solana.com";
export const UMBRA_RPC_WS    = "wss://api.devnet.solana.com";
export const UMBRA_INDEXER   = "https://utxo-indexer.api-devnet.umbraprivacy.com";

/**
 * Fixed message the wallet signs to derive the Umbra signer.
 * Changing this string invalidates all existing Umbra accounts.
 */
export const UMBRA_SEED_MSG = "ParleySwap:Umbra:devnet:v1";

// ─── derived signer ───────────────────────────────────────────────────────────

/**
 * Creates a deterministic Umbra IUmbraSigner from the connected wallet.
 *
 * The wallet signs a fixed domain-separated message once → those 64 bytes
 * seed an ed25519 keypair → same wallet = same Umbra identity every time.
 * The in-memory keypair signs kit-format transactions directly (no format
 * conversion), so signature verification always passes.
 */
export async function createUmbraSignerFromWallet(
  signMessage: (msg: Uint8Array) => Promise<Uint8Array>,
) {
  const msg       = new TextEncoder().encode(UMBRA_SEED_MSG);
  const signature = await signMessage(msg);          // 64-byte ed25519 sig

  const seed      = signature.slice(0, 32);
  const publicKey = ed25519.getPublicKey(seed);      // valid public key for this seed
  const fullKey   = new Uint8Array(64);
  fullKey.set(seed,      0);
  fullKey.set(publicKey, 32);

  const signer  = await createSignerFromPrivateKeyBytes(fullKey);
  // Also create a web3.js Keypair (from the same seed) for signing legacy SPL transactions
  const keypair = Keypair.fromSeed(seed);
  return { signer, keypair };
}

// ─── client factory ──────────────────────────────────────────────────────────

export async function createUmbraClient(
  signMessage: (msg: Uint8Array) => Promise<Uint8Array>,
) {
  const { signer, keypair } = await createUmbraSignerFromWallet(signMessage);
  const client = await getUmbraClient({
    signer,
    network:             UMBRA_NETWORK,
    rpcUrl:              UMBRA_RPC_URL,
    rpcSubscriptionsUrl: UMBRA_RPC_WS,
    indexerApiEndpoint:  UMBRA_INDEXER,
  });
  return { client, signer, keypair };
}

// ─── helpers ──────────────────────────────────────────────────────────────────

/**
 * Ensure the derived Umbra signer has enough SOL for registration + tx fees.
 * If balance < 0.05 SOL, transfers 0.1 SOL from the main wallet automatically.
 * The main wallet (anchorWallet) signs this top-up transaction.
 */
const MIN_BALANCE = 50_000_000;   // 0.05 SOL
const FUND_AMOUNT = 100_000_000;  // 0.10 SOL

export async function ensureDerivedSignerFunded(
  umbraAddress: string,
  wallet:       AnchorWallet,
  connection:   Connection,
) {
  const umbraPk = new PublicKey(umbraAddress);
  const balance = await connection.getBalance(umbraPk, "confirmed");
  console.log(`[umbra] derived signer balance: ${balance / 1e9} SOL`);

  if (balance >= MIN_BALANCE) {
    console.log("[umbra] derived signer already funded, skipping top-up");
    return;
  }

  console.log("[umbra] topping up derived signer with 0.1 SOL from main wallet…");
  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");

  const tx = new Transaction({ recentBlockhash: blockhash, feePayer: wallet.publicKey });
  tx.add(
    SystemProgram.transfer({
      fromPubkey: wallet.publicKey,
      toPubkey:   umbraPk,
      lamports:   FUND_AMOUNT,
    }),
  );

  const signed = await wallet.signTransaction(tx);
  const sig    = await connection.sendRawTransaction(signed.serialize());
  await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  console.log("[umbra] derived signer topped up:", sig);
}

/** Register the wallet with Umbra (one-time, creates ETA + X25519 key). */
export async function umbraRegister(client: any) {
  const zkProver = getUserRegistrationProver();
  const register = getUserRegistrationFunction({ client }, { zkProver });
  await register({
    confidential: true,
    anonymous: true,
    callbacks: {
      userAccountInitialisation: {
        pre:  async ()       => console.log("[umbra] step 1/2 — creating encrypted account…"),
        post: async (_, sig) => console.log("[umbra] step 1/2 done:", sig),
      },
      registerX25519PublicKey: {
        pre:  async ()       => console.log("[umbra] step 2/2 — registering X25519 key…"),
        post: async (_, sig) => console.log("[umbra] step 2/2 done:", sig),
      },
    },
  });
}

/**
 * Shield tokens: 2-step.
 *   Step 1 – Transfer tokens from main wallet ATA → derived Umbra address ATA.
 *             (main wallet / anchorWallet signs this SPL transfer)
 *   Step 2 – Umbra deposit: derived ATA → derived ETA.
 *             (derived signer signs this via the Umbra SDK)
 *
 * @param client       - Umbra client (derived signer)
 * @param umbraAddress - Derived signer's Solana address (base58)
 * @param mint         - SPL token mint (base58)
 * @param decimals     - Token decimals (needed for TransferChecked)
 * @param amount       - Amount in base units (bigint)
 * @param wallet       - Main wallet (AnchorWallet) — signs the SPL transfer
 * @param connection   - Solana connection for tx submission
 */
export async function umbraShield(
  client:      any,
  umbraAddress: string,
  mint:         string,
  decimals:     number,
  amount:       bigint,
  wallet:       AnchorWallet,
  connection:   Connection,
  onStep?:      (step: string) => void,
) {
  const mintPk     = new PublicKey(mint);
  const walletPk   = wallet.publicKey;
  const umbraPk    = new PublicKey(umbraAddress);

  const srcAta  = getAssociatedTokenAddressSync(mintPk, walletPk);
  const destAta = getAssociatedTokenAddressSync(mintPk, umbraPk);

  // ── Step 1: build instruction list ───────────────────────────────────────
  const ixs: Parameters<typeof Transaction.prototype.add>[0][] = [];

  // If shielding native SOL, wrap it into wSOL first
  if (mint === WSOL_MINT) {
    const srcAtaInfo = await connection.getAccountInfo(srcAta);
    if (!srcAtaInfo) {
      ixs.push(
        createAssociatedTokenAccountInstruction(walletPk, srcAta, walletPk, mintPk),
      );
    }
    // Transfer native lamports into the wSOL ATA and sync
    ixs.push(
      SystemProgram.transfer({ fromPubkey: walletPk, toPubkey: srcAta, lamports: amount }),
    );
    ixs.push(createSyncNativeInstruction(srcAta));
  }

  // Ensure destination (derived) ATA exists
  const destAtaInfo = await connection.getAccountInfo(destAta);
  if (!destAtaInfo) {
    ixs.push(
      createAssociatedTokenAccountInstruction(walletPk, destAta, umbraPk, mintPk),
    );
  }

  ixs.push(
    createTransferCheckedInstruction(
      srcAta, mintPk, destAta, walletPk,
      amount,
      decimals,
      [],
      TOKEN_PROGRAM_ID,
    ),
  );

  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");

  const tx = new Transaction({ recentBlockhash: blockhash, feePayer: walletPk });
  ixs.forEach((ix) => tx.add(ix));

  console.log("[umbra] shield step 1 — signing with main wallet…");
  const signed = await wallet.signTransaction(tx);
  console.log("[umbra] shield step 1 — broadcasting transfer tx…");
  const sig    = await connection.sendRawTransaction(signed.serialize());
  console.log("[umbra] shield step 1 — confirming…", sig);
  await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  console.log("[umbra] shield step 1 DONE — tokens at derived ATA. Explorer:", `https://explorer.solana.com/tx/${sig}?cluster=devnet`);

  // ── Step 2: ensure derived signer still has SOL for fees ────────────────
  onStep?.("step2");
  console.log("[umbra] shield step 2 — checking derived signer SOL balance…");
  await ensureDerivedSignerFunded(umbraAddress, wallet, connection);

  // ── Step 2: Umbra deposit derived ATA → derived ETA ───────────────────────
  console.log("[umbra] shield step 2 — Umbra/Arcium MPC deposit to ETA…", { umbraAddress, mint, amount: amount.toString() });
  const deposit = getPublicBalanceToEncryptedBalanceDirectDepositorFunction({ client });
  const result  = await deposit(umbraAddress as any, mint as any, amount as any);
  console.log("[umbra] shield step 2 DONE — tokens now in ETA (encrypted):", result);
  return result;
}

/**
 * Shield tokens that are ALREADY at the derived address's ATA (e.g. received from a private swap).
 * Skips step 1 (no SPL transfer from main wallet needed — tokens already there).
 * Only calls step 2: derived ATA → derived ETA (Arcium-encrypted).
 *
 * @param wallet     - Main wallet (AnchorWallet) — used ONLY for topping up derived signer SOL if needed
 * @param connection - Solana connection
 */
export async function umbraShieldFromDerived(
  client:      any,
  umbraAddress: string,
  mint:         string,
  amount:       bigint,
  wallet:       AnchorWallet,
  connection:   Connection,
) {
  console.log("[umbra] shieldFromDerived — checking derived signer SOL balance…");
  await ensureDerivedSignerFunded(umbraAddress, wallet, connection);
  console.log("[umbra] shieldFromDerived — Umbra/Arcium MPC deposit to ETA…", { umbraAddress, mint, amount: amount.toString() });
  const deposit = getPublicBalanceToEncryptedBalanceDirectDepositorFunction({ client });
  const result  = await deposit(umbraAddress as any, mint as any, amount as any);
  console.log("[umbra] shieldFromDerived DONE — tokens now in ETA:", result);
  return result;
}

/**
 * Unshield tokens: ETA → main wallet ATA (2-step).
 *
 * The Umbra SDK's withdraw function always outputs to the SIGNER's own public ATA
 * (the derived address's ATA), NOT an arbitrary destination. So we do:
 *   Step 1: SDK withdraw — ETA → derived address ATA   (derived signer)
 *   Step 2: SPL transfer — derived ATA → main wallet ATA (derived keypair signs)
 *
 * @param client          - Umbra client (derived signer)
 * @param umbraAddress    - Derived address (CEhkuMEQ...) — ETA owner, step 1 destination
 * @param mainWalletAddr  - Main wallet (HXmUYZat...) — final step 2 destination
 * @param mint            - SPL token mint (base58)
 * @param decimals        - Token decimals (for TransferChecked)
 * @param amount          - Amount in base units (bigint)
 * @param derivedKeypair  - web3.js Keypair for the derived signer (signs step 2 SPL transfer)
 * @param connection      - Solana connection
 */
export async function umbraUnshield(
  client:         any,
  umbraAddress:   string,
  mainWalletAddr: string,
  mint:           string,
  decimals:       number,
  amount:         bigint,
  derivedKeypair: Keypair,
  connection:     Connection,
) {
  // ── Step 1: SDK withdraw — ETA → derived ATA ─────────────────────────────
  console.log("[umbra] unshield step 1 — ETA → derived ATA via Umbra SDK…");
  const withdraw = getEncryptedBalanceToPublicBalanceDirectWithdrawerFunction({ client });
  await withdraw(umbraAddress as any, mint as any, amount as any);
  console.log("[umbra] unshield step 1 DONE — tokens now at derived ATA");

  // ── Step 2: SPL transfer — derived ATA → main wallet ATA ─────────────────
  console.log("[umbra] unshield step 2 — derived ATA → main wallet ATA…");
  const mintPk   = new PublicKey(mint);
  const umbraPk  = new PublicKey(umbraAddress);
  const mainPk   = new PublicKey(mainWalletAddr);
  const srcAta   = getAssociatedTokenAddressSync(mintPk, umbraPk);
  const destAta  = getAssociatedTokenAddressSync(mintPk, mainPk);

  const ixs: Parameters<typeof Transaction.prototype.add>[0][] = [];

  // Create main wallet ATA if it doesn't exist
  const destAtaInfo = await connection.getAccountInfo(destAta);
  if (!destAtaInfo) {
    ixs.push(
      createAssociatedTokenAccountInstruction(umbraPk, destAta, mainPk, mintPk),
    );
  }

  ixs.push(
    createTransferCheckedInstruction(
      srcAta, mintPk, destAta, umbraPk,
      amount, decimals, [], TOKEN_PROGRAM_ID,
    ),
  );

  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");

  const tx = new Transaction({ recentBlockhash: blockhash, feePayer: umbraPk });
  ixs.forEach((ix) => tx.add(ix));
  tx.sign(derivedKeypair);   // derived signer owns the source ATA + pays fees

  const sig = await connection.sendRawTransaction(tx.serialize());
  await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  console.log("[umbra] unshield step 2 DONE — tokens at main wallet. Explorer:",
    `https://explorer.solana.com/tx/${sig}?cluster=devnet`);
}

/**
 * Withdraw from ETA → derived address's own ATA only (no step 2 transfer).
 * Used for private-to-private swaps where we need tokens at derived ATA
 * to be used as token_in for a new intent, without touching the main wallet.
 */
export async function umbraWithdrawFromEta(
  client:      any,
  umbraAddress: string,
  mint:         string,
  amount:       bigint,
) {
  console.log("[umbra] withdrawFromEta — ETA → derived ATA…", { umbraAddress, mint, amount: amount.toString() });
  const withdraw = getEncryptedBalanceToPublicBalanceDirectWithdrawerFunction({ client });
  await withdraw(umbraAddress as any, mint as any, amount as any);
  console.log("[umbra] withdrawFromEta DONE — tokens at derived ATA, ready for private swap");
}
