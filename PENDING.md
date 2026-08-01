# Pour — Pending / Deferred Items

Living checklist. Status: 🔴 blocked on external input · 🟡 needs work · 🟢 nice-to-have · ✅ done.

Related docs: `SECURITY.md` · `DEPLOYMENT.md`. Contracts in `packages/contracts`; web app at repo root.

## Live mainnet deployment (Robinhood Chain, 4663)
- **PourLaunchFactory** `0x4d8227dbccF6d413ae41Aae7291e1FB1b25Cd7de`
- **PourHook** `0x73F97eF19327A72f39F1677aA1470881e875EA88`
- **PourSwapRouter** `0xBA6e661222cA757e52F0e609FfA7923ae174D694`
- **PoolManager** (Uniswap v4) `0x8366a39CC670B4001A1121B8F6A443A643e40951`
- Owner / treasury `0x648568A48Cd410d1438E7285C95fA074A70Eb392` · deploy block `24889107`
- App targets mainnet (`NEXT_PUBLIC_USE_MAINNET=true`); v4 is mainnet-only on Robinhood Chain.

---

## Done this pass
- ✅ WalletConnect/Reown ID, protocol treasury, Pinata key wired.
- ✅ Fee input is a free 0.1%–10% text box; protocol takes 0.10% out of the chosen fee.
- ✅ Developer initial buy (20% of the committed amount seeds locked liquidity, 80% buys).
- ✅ **Locked custody** — `CustodyMode.Locked` puts the dev's bought tokens in a 30-day cliff
  lock (`PourLaunchFactory.claimLock`). Unlocked delivers immediately.
- ✅ **Exact-output swap fee** — hook charges on the specified currency for exact-in AND exact-out.
- ✅ Deployed factory + hook + swap router to mainnet; wired into `config/contracts.ts`.
- ✅ Coin grid shows **only real coins** (no mock data), with a Newest / Market-cap sort.
- ✅ `/api/coins` computes a **live ETH-denominated market cap** from pool `slot0` for ETH pools.
- ✅ **In-app trading** — coin-page swap widget buys/sells ETH-paired coins via PourSwapRouter,
  with a spot-price estimate and slippage guard.
- ✅ **ABI export pipeline** — `npm run gen:abis` regenerates `lib/abis/*` from artifacts.
- ✅ 13/13 Foundry tests + web build green.

## Resolved design decisions
- **Transfer-tax recipient = creator** (`PourToken`). Change here if it should go to the
  rewards splitter/protocol instead.
- **Protocol treasury is immutable** (set at hook deploy) — kept immutable by design for the
  trust guarantee. Rotating it requires deploying a new hook.

---

## Remaining

### Blocked on external input
- ✅ **Pinata pinning live.** JWT + secret set in `.env.local`; API auth verified. Real
  image/metadata pinning is active.
- 🔴 **Security review / audit before real volume.** Includes the self-authored
  `PourSwapRouter` + factory/hook. See `SECURITY.md`. (v4 is mainnet-only, so there's no free
  testnet soak — extra reason to review before promoting.)
- 🟢 **Verify contracts on Blockscout** (factory/hook/router). Attempted — the public
  endpoint rate-limited ("Too many requests"). Ready-to-run commands are in `DEPLOYMENT.md`;
  retry later or use a Blockscout API key.
- ✅ **Vercel deploy configured.** `.vercelignore` (excludes `packages/`), `engines` pinned to
  Node ≥ 20, and a copy-paste `.env.vercel` generated (gitignored) + `.env.vercel.example`.
  See `DEPLOYMENT.md` → "Frontend on Vercel".

### Frontend / product
- ✅ **Locked-allocation claim UI.** Coin page lists the connected creator's locks and claims
  matured ones (`CoinClaims`).
- ✅ **Creator rewards distribution UI.** Coin page shows accrued creator fees and a
  "Distribute rewards" button (permissionless push to the reward wallets).
- ✅ **Exact swap quotes.** Buys use router simulation; sells/RWA use the v4 Quoter
  (`0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94`, verified bound to our PoolManager), spot only
  as a last-resort fallback. Not yet validated against a live pool (none launched).
- ✅ **RWA-coin in-app trading.** Swap widget + rewards/claims are now pool-agnostic (shared
  `lib/pool.ts`). Stock-backed coins trade in-app (buy with the paired asset, sell to it, with
  an approve step); `/api/coins` returns each coin's paired asset + a market cap denominated in
  it. Assumes 18-decimal sides (true for our tokens + AAPL + ETH).
- ✅ **Live price chart.** Coin page renders a TradingView `lightweight-charts` graph fed by the
  pool's on-chain Swap events (`/api/swaps`), polling every 15s. No cron/KV needed.
- 🟡 **24h change on grid cards** is not shown. The cron/KV snapshot stack was removed as
  unnecessary; a 24h figure can be derived from Swap events later if wanted.
- 🟢 **Image cropping/progress** in the launch form.

### Contracts (enhancements, not blocking)
- 🟡 **Single-sided bonding-curve seed.** The 20/80 two-sided split is a pragmatic bridge;
  a single-sided full-supply curve is cleaner but needs careful v4 tick/magnitude math.
- 🟡 **Configurable `LIQUIDITY_SEED_BPS`.** Currently a fixed 20%.

### Indexer / infra
- **Cron/KV snapshot stack removed** (was only powering the grid 24h figure). Reads are on
  demand: `/api/coins` (log scan + `slot0`, 15s in-memory cache) and `/api/swaps` (Swap events
  for the chart). A dedicated indexer + datastore is still the path for scale, pagination, and
  a persisted 24h/price history — build when needed with a provided Postgres/Redis or subgraph.
- 🟡 **Dedicated RPC.** `lib/indexer.ts` honors `RPC_URL`/`NEXT_PUBLIC_RPC_URL` for server-side
  reads; the wallet/client still uses the chain's public RPC. Set a dedicated RPC before traffic.
- 🟢 **Monorepo consolidation** (`apps/web` + `apps/indexer` + `packages/contracts`).
  Intentionally deferred — high churn, low functional value; do it alongside the indexer.
- 🟡 **npm audit** transitive advisories in the web3 dep tree — review before scale (none in
  first-party code).
