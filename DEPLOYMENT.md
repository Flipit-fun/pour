# Pour — Deployment Runbook

Covers contract deploy (testnet → mainnet), wiring the frontend, smoke testing, and the
rollback/pause plan. Robinhood Chain: testnet chainId `46630`, mainnet chainId `4663`.

---

## 0. Prerequisites

- Foundry installed (`forge`, `cast`).
- A deployer key funded with ETH on the target chain (testnet faucet, or bridged for mainnet).
- Uniswap v4 `PoolManager` address for the chain — canonical singleton
  `0x000000000004444c5dc75cB358380D2e3dE08A90` (confirm on the official v4 Robinhood
  deployments page).

---

## 1. Deploy contracts

```bash
cd packages/contracts
cp .env.example .env        # fill PRIVATE_KEY, POOL_MANAGER, optional PROTOCOL_TREASURY

# Testnet
forge script script/DeployPour.s.sol:DeployPour \
  --rpc-url https://rpc.testnet.chain.robinhood.com/ \
  --broadcast -vvvv

# Mainnet (only after testnet soak + review)
forge script script/DeployPour.s.sol:DeployPour \
  --rpc-url https://rpc.mainnet.chain.robinhood.com/ \
  --broadcast -vvvv
```

The script deploys the factory, mines the hook salt, deploys the hook via the canonical CREATE2
deployer, and calls `setHook`. It prints `PourLaunchFactory` and `PourHook` addresses.

Verify the hook address encodes the permission bits (see SECURITY.md) and that the printed
`hook == mined` assertion passed.

## 2. Verify source

Blockscout verification (testnet explorer `explorer.testnet.chain.robinhood.com`, mainnet
`robinhoodchain.blockscout.com`):

```bash
forge verify-contract <FACTORY_ADDR> src/PourLaunchFactory.sol:PourLaunchFactory \
  --verifier blockscout \
  --verifier-url https://robinhoodchain.blockscout.com/api/ \
  --chain-id 4663
# repeat for PourHook (include constructor args)
```

## 3. Wire the frontend

In `config/contracts.ts`, paste the deployed addresses into the correct chain's `pour` block:

```ts
pour: {
  launchFactory: "0x…",
  hookImplementation: "0x…",
},
```

Also confirm the v4 periphery addresses (`positionManager`, `universalRouter`, `quoter`,
`stateView`, `permit2`) for the chain — the swap widget on the coin page enables itself once
`universalRouter` + `quoter` are set.

Env (`.env.local`):
- `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` — wallet modal.
- `NEXT_PUBLIC_USE_MAINNET=true` — switch the app to mainnet (chainId 4663). Leave unset for
  testnet.
- `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` — block the factory was deployed at (bounds `/api/coins`
  log scanning).
- Real IPFS pinning provider key (replaces the stub in `app/api/ipfs`).

## 4. Smoke test

- Testnet: run the full soak plan in SECURITY.md.
- Mainnet: do ONE small real launch + a buy + a sell before announcing. Confirm the coin shows
  in the grid and the detail page loads.

---

## 5. Rollback / pause plan

The contracts are intentionally immutable (fixed supply, locked liquidity, immutable fees), so
there is no on-chain pause. Mitigations:

- **Frontend kill switch.** Clearing `launchFactory` in `config/contracts.ts` (or setting an
  env flag) disables the launch button and swap widget immediately on redeploy — the UI falls
  back to its "not deployed yet" state. Keep this the first response to any incident.
- **Redeploy path.** Because the hook + factory are immutable, "fixing" a bug means deploying a
  new factory/hook and pointing the frontend at the new addresses; existing pools remain as-is.
- **Treasury.** The protocol treasury is set at hook deploy; if it must rotate, that requires a
  new hook (see PENDING.md for the optional owner-gated setter trade-off).
- **Comms.** Document the incident, the affected pools, and the migration address before
  flipping the frontend back on.

Keep a short incident log here as launches go live.

---

## Frontend on Vercel

The Next app lives at the repo root. `packages/` (Foundry) is excluded from the Vercel upload
via `.vercelignore` (the app uses the committed ABIs in `lib/abis`, not the contracts package).

### One-time setup
1. Import the repo in Vercel. Framework auto-detects as **Next.js**; root directory = repo root.
2. Build command `next build`, output handled by Vercel automatically. Node ≥ 20 (pinned via
   `package.json` `engines`).
3. **Environment variables** — Project → Settings → Environment Variables. Bulk-paste the
   contents of the generated `.env.vercel` (see `.env.vercel.example` for the shape). Set scope
   to **Production** (and Preview if you want PR builds):
   - `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID`, `NEXT_PUBLIC_USE_MAINNET=true`,
     `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=24889107` — public/build-time.
   - `PINATA_JWT`, `PINATA_API_KEY`, `PINATA_API_SECRET` — mark **Sensitive** (server-only,
     used by `/api/ipfs`).
4. Deploy. The `/api/coins` + `/api/ipfs` routes run as serverless functions.

Note: `/api/coins` uses an in-memory cache that resets per cold start on serverless. Fine for
now; a dedicated indexer + Redis is the scale path (PENDING.md).

### Contract verification (Blockscout) — run when convenient
The public Blockscout endpoint rate-limits unauthenticated requests; retry later or use an API
key. Commands (from `packages/contracts`):

```bash
V=https://robinhoodchain.blockscout.com/api/
# Factory
forge verify-contract 0x4d8227dbccF6d413ae41Aae7291e1FB1b25Cd7de \
  src/PourLaunchFactory.sol:PourLaunchFactory --chain-id 4663 --verifier blockscout \
  --verifier-url $V --constructor-args $(cast abi-encode "constructor(address)" 0x8366a39CC670B4001A1121B8F6A443A643e40951)
# Hook
forge verify-contract 0x73F97eF19327A72f39F1677aA1470881e875EA88 \
  src/PourHook.sol:PourHook --chain-id 4663 --verifier blockscout --verifier-url $V \
  --constructor-args $(cast abi-encode "constructor(address,address,address)" \
    0x8366a39CC670B4001A1121B8F6A443A643e40951 0x4d8227dbccF6d413ae41Aae7291e1FB1b25Cd7de 0x648568A48Cd410d1438E7285C95fA074A70Eb392)
# Swap router
forge verify-contract 0xBA6e661222cA757e52F0e609FfA7923ae174D694 \
  src/PourSwapRouter.sol:PourSwapRouter --chain-id 4663 --verifier blockscout --verifier-url $V \
  --constructor-args $(cast abi-encode "constructor(address)" 0x8366a39CC670B4001A1121B8F6A443A643e40951)
```
