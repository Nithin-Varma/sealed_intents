// Adapted from @ika.xyz/pre-alpha-solana-client/src/grpc.ts
// Changes: local imports (no node_modules TS source), Secp256k1 curve for ETH/BTC.

import { sha256 }       from '@noble/hashes/sha256';
import * as grpc        from '@grpc/grpc-js';
import { bcs }          from '@mysten/bcs';
import { keccak_256 }   from '@noble/hashes/sha3';
import { secp256k1 }    from '@noble/curves/secp256k1';
import { DWalletServiceClient }            from './ika_dwallet';
import { defineBcsTypes }                  from './bcs-types';

const {
  SignedRequestData, TransactionResponseData,
  UserSignature, VersionedDWalletDataAttestation, VersionedPresignDataAttestation,
} = defineBcsTypes();

export interface DKGResult {
  dwalletAddr:      Uint8Array;
  publicKey:        Uint8Array;
  publicOutput:     Uint8Array;
  attestationData:  Uint8Array;
  networkSignature: Uint8Array;
  networkPubkey:    Uint8Array;
}

export interface IkaDWalletClient {
  requestDKG(senderPubkey: Uint8Array): Promise<DKGResult>;
  requestPresign(senderPubkey: Uint8Array, dwalletAddr: Uint8Array): Promise<Uint8Array>;
  requestSign(
    senderPubkey: Uint8Array, dwalletAddr: Uint8Array,
    message: Uint8Array, presignId: Uint8Array, txSignature: Uint8Array,
  ): Promise<Uint8Array>;
  close(): void;
}

// Strip https:// if caller includes it — grpc-js wants host:port only.
function normalizeUrl(url: string): string {
  return url.replace(/^https?:\/\//, '');
}

export function createIkaClient(grpcUrl?: string): IkaDWalletClient {
  const rawUrl = grpcUrl ?? '127.0.0.1:50051';
  const url    = normalizeUrl(rawUrl);
  const creds  = url.startsWith('localhost') || url.startsWith('127.0.0.1')
    ? grpc.credentials.createInsecure()
    : grpc.credentials.createSsl();
  const client = new DWalletServiceClient(url, creds, {
    'grpc.keepalive_time_ms':              10_000,
    'grpc.keepalive_timeout_ms':           5_000,
    'grpc.keepalive_permit_without_calls': 1,
    'grpc.initial_reconnect_backoff_ms':   1_000,
    'grpc.max_reconnect_backoff_ms':       5_000,
  });

  function submit(userSig: Uint8Array, signedData: Uint8Array): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      client.submitTransaction(
        { userSignature: Buffer.from(userSig), signedRequestData: Buffer.from(signedData) },
        (err, resp) => { if (err) reject(err); else resolve(new Uint8Array(resp!.responseData)); },
      );
    });
  }

  // Ed25519 with empty sig bytes — pre-alpha mock doesn't verify signatures.
  function buildSig(pubkey: Uint8Array): Uint8Array {
    return UserSignature.serialize({
      Ed25519: { signature: Array.from(new Uint8Array(64)), public_key: Array.from(pubkey) },
    }).toBytes();
  }

  return {
    async requestDKG(senderPubkey) {
      const data = SignedRequestData.serialize({
        session_identifier_preimage: Array.from(new Uint8Array(32)),
        epoch: 1n, chain_id: { Solana: true },
        intended_chain_sender: Array.from(senderPubkey),
        request: { DKG: {
          dwallet_network_encryption_public_key: Array.from(new Uint8Array(32)),
          curve: { Secp256k1: true },   // ETH/BTC use secp256k1
          centralized_public_key_share_and_proof: Array.from(new Uint8Array(32)),
          user_secret_key_share: { Encrypted: {
            encrypted_centralized_secret_share_and_proof: Array.from(new Uint8Array(32)),
            encryption_key: Array.from(new Uint8Array(32)),
            signer_public_key: Array.from(senderPubkey),
          }},
          user_public_output: Array.from(new Uint8Array(32)),
          sign_during_dkg_request: null,
        }},
      }).toBytes();

      const respBytes = await submit(buildSig(senderPubkey), data);
      const resp = TransactionResponseData.parse(new Uint8Array(respBytes));
      if (!resp.Attestation) throw new Error(`DKG failed: ${JSON.stringify(resp)}`);
      const att = resp.Attestation;
      const payload = VersionedDWalletDataAttestation.parse(new Uint8Array(att.attestation_data));
      if (!payload.V1) throw new Error(`Unexpected DKG payload: ${JSON.stringify(payload)}`);
      const created = payload.V1;
      return {
        dwalletAddr:     new Uint8Array(created.session_identifier),
        publicKey:       new Uint8Array(created.public_key),
        publicOutput:    new Uint8Array(created.public_output),
        attestationData: new Uint8Array(att.attestation_data),
        networkSignature: new Uint8Array(att.network_signature),
        networkPubkey:   new Uint8Array(att.network_pubkey),
      };
    },

    async requestPresign(senderPubkey, dwalletAddr) {
      const data = SignedRequestData.serialize({
        session_identifier_preimage: Array.from(dwalletAddr),
        epoch: 1n, chain_id: { Solana: true },
        intended_chain_sender: Array.from(senderPubkey),
        request: { PresignForDWallet: {
          dwallet_network_encryption_public_key: Array.from(new Uint8Array(32)),
          dwallet_public_key: Array.from(dwalletAddr),
          dwallet_attestation: {
            attestation_data: Array.from(new Uint8Array(32)),
            network_signature: Array.from(new Uint8Array(64)),
            network_pubkey: Array.from(new Uint8Array(32)),
            epoch: 1n,
          },
          curve: { Secp256k1: true },
          signature_algorithm: { ECDSASecp256k1: true },
        }},
      }).toBytes();

      const respBytes = await submit(buildSig(senderPubkey), data);
      const resp = TransactionResponseData.parse(new Uint8Array(respBytes));
      if (!resp.Attestation) throw new Error(`Presign failed: ${JSON.stringify(resp)}`);
      const payload = VersionedPresignDataAttestation.parse(new Uint8Array(resp.Attestation.attestation_data));
      if (!payload.V1) throw new Error(`Unexpected presign payload: ${JSON.stringify(payload)}`);
      return new Uint8Array(payload.V1.presign_session_identifier);
    },

    async requestSign(senderPubkey, dwalletAddr, message, presignId, txSignature) {
      const data = SignedRequestData.serialize({
        session_identifier_preimage: Array.from(dwalletAddr),
        epoch: 1n, chain_id: { Solana: true },
        intended_chain_sender: Array.from(senderPubkey),
        request: { Sign: {
          message: Array.from(message), message_metadata: [],
          presign_session_identifier: Array.from(presignId),
          message_centralized_signature: Array.from(new Uint8Array(64)),
          dwallet_attestation: {
            attestation_data: Array.from(new Uint8Array(32)),
            network_signature: Array.from(new Uint8Array(64)),
            network_pubkey: Array.from(new Uint8Array(32)),
            epoch: 1n,
          },
          approval_proof: { Solana: { transaction_signature: Array.from(txSignature), slot: 0n } },
        }},
      }).toBytes();

      const respBytes = await submit(buildSig(senderPubkey), data);
      const resp = TransactionResponseData.parse(new Uint8Array(respBytes));
      if (resp.Signature) return new Uint8Array(resp.Signature.signature);
      if (resp.Error) throw new Error(resp.Error.message);
      throw new Error(`Unexpected sign response: ${JSON.stringify(resp)}`);
    },

    close() { client.close(); },
  };
}

// ─── ETH address derivation from secp256k1 public key ────────────────────────
// publicKey may be 33 bytes (compressed) or 65 bytes (uncompressed).
// ETH address = keccak256(uncompressed[1:])[12:]

export function ethAddressFromPublicKey(publicKey: Uint8Array): string {
  let uncompressed: Uint8Array;
  if (publicKey.length === 33) {
    const hex = Buffer.from(publicKey).toString('hex');
    uncompressed = secp256k1.ProjectivePoint.fromHex(hex).toRawBytes(false);
  } else if (publicKey.length === 65) {
    uncompressed = publicKey;
  } else {
    throw new Error(`Invalid secp256k1 public key length: ${publicKey.length}`);
  }

  // Drop the 0x04 prefix, hash the 64 raw bytes, take last 20 bytes
  const hash = keccak_256(uncompressed.slice(1));
  return '0x' + Buffer.from(hash.slice(12)).toString('hex');
}

// Derive a deterministic 32-byte "sender pubkey" from an EVM address.
// Pre-alpha mock doesn't verify signatures, so any consistent bytes work.
export function senderPubkeyFromEvmAddress(evmAddress: string): Uint8Array {
  return sha256(new TextEncoder().encode(`ika-sender-${evmAddress.toLowerCase()}`));
}
