# ParleySwap

ParleySwap is a private intent-based swap app for Solana and cross-chain assets. It combines **Umbra ETAs** for private Solana swaps with **Ika dWallets** for bridgeless native ETH/BTC settlement.

## Core Flow

1. User creates a swap intent.
2. Umbra shields Solana-side funds into encrypted token accounts.
3. Solvers compete to satisfy the intent.
4. For cross-chain swaps, Ika creates a dWallet deposit address for native ETH/BTC.
5. User deposits source-chain funds into the Ika dWallet.
6. Solver delivers the requested asset to the user.
7. Ika co-signs settlement and releases the source-chain funds.

## Umbra Usage

Umbra is used for privacy on the Solana side of ParleySwap.

- Shields SPL token balances into ETAs, or Encrypted Token Accounts.
- Keeps user balances and swap-side funds private.
- Supports private intent creation and settlement flows.
- Helps users receive or manage assets without exposing every balance publicly.

## Ika Usage

Ika is used for bridgeless cross-chain settlement.

- Creates dWallet deposit addresses for native ETH/BTC.
- Uses 2PC-MPC signing for source-chain fund control.
- Lets ParleySwap settle cross-chain swaps without bridges or wrapped assets.
- Coordinates release of source-chain funds after solver delivery.

## Architecture

```mermaid
sequenceDiagram
    actor User as User (Rabby + Phantom)
    participant UI as Next.js Frontend
    participant IKA as IKA gRPC pre-alpha
    participant ARC as Arcium MPC
    participant PROG as Anchor Program Solana devnet
    participant SOL as Solvers
    participant UMBRA as Umbra ETAs

    Note over User,UMBRA: Cross-Chain Entry (ETH to SOL)

    User->>UI: Connect Rabby + paste Solana address
    UI->>IKA: Create dWallet for EVM address
    IKA-->>UI: dWallet deposit address (Secp256k1 DKG)
    UI-->>User: Show native ETH deposit address
    User->>IKA: Send ETH to dWallet (native, no bridge)

    Note over User,UMBRA: Sealed Intent Creation

    User->>UI: Enter amount + min fill
    UI->>ARC: Encrypt min fill (Arcis MPC program)
    ARC-->>UI: Encrypted envelope (ciphertext)
    UI->>PROG: Submit sealed intent on-chain
    PROG-->>UI: Intent PDA created

    Note over User,UMBRA: Blind Solver Auction

    PROG-->>SOL: Auction open (pair + amount visible, min fill sealed)
    SOL->>PROG: Solver A bids blind
    SOL->>PROG: Solver B bids blind
    SOL->>PROG: Solver N bids blind
    Note over PROG: Bidding window closes

    Note over User,UMBRA: Atomic MPC Settlement

    PROG->>ARC: Decrypt min fill + evaluate bids
    ARC-->>PROG: Winner selected
    PROG->>PROG: Atomic settle - winner fills or reverts
    PROG->>IKA: Confirm SOL leg complete
    IKA->>IKA: 2PC-MPC co-sign ETH release
    IKA-->>User: ETH released to solver (native)

    Note over User,UMBRA: Privacy Shield

    PROG-->>UMBRA: SOL / USDC delivered to receive address
    UMBRA-->>User: Balance shielded in ETA (invisible on-chain)
```

## Tech Stack

- Next.js
- React
- TypeScript
- Solana Web3.js
- Anchor
- Umbra SDK
- Ika pre-alpha Solana client
- Ika dWallet gRPC client
- EVM wallet support through MetaMask/Rabby
- Solver-based swap routing

## Repository Structure

- `app/` - frontend and API routes
- `app/src/components/SwapCard.tsx` - main swap interface
- `app/src/lib/umbra.ts` - Umbra shield/private balance logic
- `app/src/lib/ika/` - Ika gRPC and dWallet utilities
- `app/src/app/api/ika/` - Ika API routes
- `intents/` - Anchor intent program
- `solvers/` - solver execution logic

## Run

```bash
cd app
pnpm install
pnpm dev
```
