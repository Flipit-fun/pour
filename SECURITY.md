# Pour — Security Review Checklist & Soak Plan

The factory + hook custody user funds (seed ETH / stock tokens and, in the current model, all
launched-token liquidity). Do not take real value through them until this checklist is worked
through. Internal review is the minimum bar; an external audit is strongly recommended before
mainnet.

Scope: `packages/contracts/src/{PourToken,PourHook,PourLaunchFactory}.sol` and
`libraries/PourTypes.sol`, plus the deploy script.

---

## Contract-specific review items

### Hook permission-bit mining (highest priority)
- The hook's address must encode exactly the enabled permission flags
  (`BEFORE_INITIALIZE | BEFORE_ADD_LIQUIDITY | BEFORE_REMOVE_LIQUIDITY | BEFORE_SWAP |
  BEFORE_SWAP_RETURNS_DELTA`). Wrong bits fail silently (hook simply isn't called), not with a
  revert — verify on-chain after deploy that `uint160(hook) & flags == flags`.
- `PourHook` constructor calls `Hooks.validateHookPermissions` — confirm it reverts if the
  mined salt/address is wrong, and that the deploy script asserts `address(hook) == mined`.
- Re-mine and re-verify if the hook bytecode or constructor args change (salt is bytecode-
  and deployer-dependent).

### Fee accounting (beforeSwap return-delta)
- Confirm the skimmed fee nets out: hook `take`s `feeAmount` and returns a positive specified
  delta so the swapper pays it and the hook's manager delta returns to zero (no
  `CurrencyNotSettled`). Covered by tests; re-check after any change.
- Confirm exact-input-only charging is intentional (exact-output pays no hook fee — see
  PENDING.md) and cannot be abused to dodge fees at scale.
- Rounding: `protocolAmount = amount * PROTOCOL_FEE_BPS / BPS_DENOM`, creator = fee − protocol.
  Verify no underflow when `feeBps == PROTOCOL_FEE_BPS` and that `feeBps >= PROTOCOL_FEE_BPS`
  is enforced at registration.

### Decimal handling across RWA tokens
- `launchWithToken` pairs a funding asset that may NOT be 18 decimals (test covers 8). The
  seeding price is a raw-amount ratio (decimals-agnostic for seeding) — confirm this is
  acceptable and that the frontend uses each token's real `decimals` for `parseUnits`.
- Verify fee accrual/distribution is correct for non-18-decimal funding assets.

### Re-entrancy on funding / approval / distribution
- `launchWithToken` does `transferFrom` before `unlock`; distribution functions transfer out.
  Confirm checks-effects-interactions: `distributeProtocol`/`distributeCreator` zero the
  accrued balance BEFORE transferring (they do) — re-verify. Native `.transfer` via
  CurrencyLibrary uses a raw call, so a malicious reward wallet could re-enter; state is
  already zeroed, but review for griefing (one bad recipient reverting the whole payout —
  consider pull-per-recipient if needed).
- Confirm the factory's `unlockCallback` only accepts calls from the PoolManager (it checks
  `msg.sender`).

### Access control
- `registerPool` is factory-only; `beforeAddLiquidity` is factory-only; `beforeRemoveLiquidity`
  always reverts (locked liquidity). Verify no path lets a third party register a pool on the
  shared hook or add/remove liquidity.
- `setHook` is owner-only and one-time. Confirm ownership is transferred/renounced as intended
  post-deploy.
- `PourToken` mint happens once in the constructor; confirm no other mint path exists.

### Token transfer tax
- Exemptions cover PoolManager + hook + factory + tax recipient so swaps/liquidity aren't
  taxed. Verify no taxable path breaks pool accounting, and confirm the tax recipient policy
  (currently the creator — see PENDING.md).

### v1 economic caveats (confirm intended before mainnet)
- Seed ETH/asset + full supply become permanently-locked liquidity; no creator initial-buy
  swap yet; `custodyMode` unused. Make sure product intent matches before real launches.

---

## Testnet soak plan (Robinhood testnet, chainId 46630)

1. Deploy via `DeployPour.s.sol`; verify source on Blockscout.
2. Launch multiple tokens (ETH path) with different fee tiers and reward splits (single +
   multi-wallet). Verify pool init, liquidity, and that removes revert.
3. Execute buys and sells from several wallets; verify fee accrual and that
   `distributeProtocol` / `distributeCreator` pay the exact expected split.
4. Stock path: launch with a non-18-decimal test asset; verify approve → launch, seeding, and
   fee math.
5. Adversarial inputs: zero amounts, max amounts, below-min seed, invalid reward shares,
   mid-transaction wallet disconnects, duplicate pool registration.
6. Load: burst of simultaneous launches; confirm `/api/coins` degrades gracefully and the hook
   handles many pools.

Exit criterion: you'd be comfortable pointing a stranger's wallet at it unsupervised.
