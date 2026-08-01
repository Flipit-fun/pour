// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {IERC20Minimal} from "@uniswap/v4-core/src/interfaces/external/IERC20Minimal.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency, CurrencyLibrary} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta, BalanceDeltaLibrary} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {LiquidityAmounts} from "@uniswap/v4-periphery/src/libraries/LiquidityAmounts.sol";

import {PourToken} from "./PourToken.sol";
import {PourHook} from "./PourHook.sol";
import {LaunchParams, PoolConfig, PourConstants, CustodyMode} from "./libraries/PourTypes.sol";

/// @title PourLaunchFactory
/// @notice One-transaction token launch: deploys a fixed-supply PourToken, registers the
///         pool's fee/reward config on the shared hook, initializes a Uniswap v4 pool at a
///         price implied by (supply, seed ETH), and seeds it with the full supply + the seed
///         ETH as permanently-locked full-range liquidity.
/// @dev The committed amount is split: a `LIQUIDITY_SEED_BPS` slice seeds permanently-locked
///      full-range liquidity (paired with the full supply), and the remainder executes the
///      creator's initial buy — a real swap whose output tokens are sent to the creator. The
///      hook blocks all future liquidity removals. The pool is real and swappable from block
///      one. Custody of the creator's bought tokens is Unlocked in this version (Locked/vesting
///      is tracked in PENDING.md).
contract PourLaunchFactory is Ownable, IUnlockCallback {
    using CurrencyLibrary for Currency;
    using BalanceDeltaLibrary for BalanceDelta;

    /// @notice Portion of the committed amount used to seed locked liquidity; the rest is the
    ///         creator's initial buy. 2000 bps = 20% seeds liquidity, 80% buys.
    uint256 public constant LIQUIDITY_SEED_BPS = 2000;

    /// @notice Cliff duration for `CustodyMode.Locked` initial-buy tokens.
    uint64 public constant LOCK_DURATION = 30 days;

    IPoolManager public immutable poolManager;

    /// @notice The shared hook, set once after deploy (mined CREATE2 address).
    PourHook public hook;

    /// @notice A time-locked allocation of a creator's initial-buy tokens.
    struct Lock {
        address token;
        address beneficiary;
        uint256 amount;
        uint64 unlockAt;
        bool claimed;
    }

    mapping(uint256 => Lock) public locks;
    uint256 public nextLockId;

    event HookSet(address indexed hook);
    event LockCreated(uint256 indexed lockId, address indexed beneficiary, address token, uint256 amount, uint64 unlockAt);
    event LockClaimed(uint256 indexed lockId, address indexed beneficiary, uint256 amount);
    event TokenLaunched(
        address indexed token,
        address indexed creator,
        PoolId indexed poolId,
        uint256 totalSupply,
        uint256 seedEthWei,
        uint160 sqrtPriceX96
    );

    error HookNotSet();
    error HookAlreadySet();
    error InitialBuyTooSmall();
    error FundingAmountZero();
    error FeeOutOfRange();
    error NotPoolManager();
    error NotBeneficiary();
    error StillLocked();
    error AlreadyClaimed();
    error NothingToClaim();

    constructor(IPoolManager poolManager_) Ownable(msg.sender) {
        poolManager = poolManager_;
    }

    /// @notice Wires up the mined hook. Callable once, by the owner.
    function setHook(PourHook hook_) external onlyOwner {
        if (address(hook) != address(0)) revert HookAlreadySet();
        hook = hook_;
        emit HookSet(address(hook_));
    }

    // -------------------------------------------------------------------------
    // Launch
    // -------------------------------------------------------------------------

    /// @notice Launches a token funded with ETH, in one transaction.
    /// @param p Launch parameters (metadata, supply, fees, reward splits, custody).
    /// @return token The deployed PourToken address.
    /// @return poolId The initialized v4 pool id.
    function launchWithEth(LaunchParams calldata p) external payable returns (address token, PoolId poolId) {
        if (address(hook) == address(0)) revert HookNotSet();
        if (msg.value < PourConstants.MIN_INITIAL_BUY_WEI) revert InitialBuyTooSmall();
        _checkFee(p.buyFeeBps);
        _checkFee(p.sellFeeBps);

        // 1. Deploy the fixed-supply token; entire supply is minted to this factory.
        address[] memory exempt = new address[](2);
        exempt[0] = address(poolManager);
        exempt[1] = address(hook);
        PourToken pourToken = new PourToken(
            p.name,
            p.symbol,
            p.metadataURI,
            p.totalSupply,
            p.transferTaxBps,
            msg.sender, // creator
            msg.sender, // transfer-tax recipient
            exempt
        );
        token = address(pourToken);

        // 2. Build the pool key. Native ETH (address(0)) always sorts as currency0.
        Currency tokenCurrency = Currency.wrap(token);
        PoolKey memory key = PoolKey({
            currency0: CurrencyLibrary.ADDRESS_ZERO,
            currency1: tokenCurrency,
            fee: PourConstants.LP_FEE,
            tickSpacing: PourConstants.TICK_SPACING,
            hooks: IHooks(address(hook))
        });
        poolId = key.toId();

        // 3. Register the immutable fee/reward config on the hook (before initialize).
        PoolConfig memory cfg = PoolConfig({
            set: false,
            token: tokenCurrency,
            buyFeeBps: p.buyFeeBps,
            sellFeeBps: p.sellFeeBps,
            rewardWallets: p.rewardWallets,
            rewardShareBps: p.rewardShareBps
        });
        hook.registerPool(key, cfg);

        // 4. Split the ETH: seed locked liquidity with part, buy tokens with the rest.
        //    currency0 = ETH (seed), currency1 = token (full supply). Buy is ETH->token (0->1).
        uint256 seedEth = (msg.value * LIQUIDITY_SEED_BPS) / PourConstants.BPS_DENOM;
        uint256 buyEth = msg.value - seedEth;
        uint160 sqrtPriceX96 = _computeSqrtPriceX96(seedEth, p.totalSupply);
        poolManager.unlock(abi.encode(key, seedEth, p.totalSupply, sqrtPriceX96, buyEth, true));

        // 5. Deliver the creator's bought tokens (+ any dust) per custody mode.
        _deliverDevTokens(pourToken, msg.sender, p.custodyMode);

        emit TokenLaunched(token, msg.sender, poolId, p.totalSupply, msg.value, sqrtPriceX96);
    }

    /// @notice Launches a token funded with an ERC-20 (e.g. a tokenized stock). The creator
    ///         must approve this factory for `fundingAmount` first. The funding asset is paired
    ///         against the full token supply as permanently-locked liquidity.
    /// @return token The deployed PourToken address.
    /// @return poolId The initialized v4 pool id.
    function launchWithToken(LaunchParams calldata p, address fundingAsset, uint256 fundingAmount)
        external
        returns (address token, PoolId poolId)
    {
        if (address(hook) == address(0)) revert HookNotSet();
        if (fundingAmount == 0) revert FundingAmountZero();
        _checkFee(p.buyFeeBps);
        _checkFee(p.sellFeeBps);

        address[] memory exempt = new address[](2);
        exempt[0] = address(poolManager);
        exempt[1] = address(hook);
        PourToken pourToken = new PourToken(
            p.name, p.symbol, p.metadataURI, p.totalSupply, p.transferTaxBps, msg.sender, msg.sender, exempt
        );
        token = address(pourToken);

        // Sort currencies by address; neither side is native here.
        Currency tokenCurrency = Currency.wrap(token);
        Currency fundingCurrency = Currency.wrap(fundingAsset);
        (Currency c0, Currency c1) =
            tokenCurrency < fundingCurrency ? (tokenCurrency, fundingCurrency) : (fundingCurrency, tokenCurrency);
        uint256 amount0 = Currency.unwrap(c0) == token ? p.totalSupply : fundingAmount;
        uint256 amount1 = Currency.unwrap(c1) == token ? p.totalSupply : fundingAmount;

        PoolKey memory key = PoolKey({
            currency0: c0,
            currency1: c1,
            fee: PourConstants.LP_FEE,
            tickSpacing: PourConstants.TICK_SPACING,
            hooks: IHooks(address(hook))
        });
        poolId = key.toId();

        PoolConfig memory cfg = PoolConfig({
            set: false,
            token: tokenCurrency,
            buyFeeBps: p.buyFeeBps,
            sellFeeBps: p.sellFeeBps,
            rewardWallets: p.rewardWallets,
            rewardShareBps: p.rewardShareBps
        });
        hook.registerPool(key, cfg);

        // Pull the funding asset from the creator (requires prior approval).
        IERC20Minimal(fundingAsset).transferFrom(msg.sender, address(this), fundingAmount);

        // Split funding: seed slice pairs with the full supply; the rest is the creator's buy.
        uint256 seedFunding = (fundingAmount * LIQUIDITY_SEED_BPS) / PourConstants.BPS_DENOM;
        uint256 buyFunding = fundingAmount - seedFunding;
        bool fundingIsC0 = Currency.unwrap(c0) == fundingAsset;
        // Reassign the funding side of the seed amounts to the seed slice only.
        if (fundingIsC0) amount0 = seedFunding;
        else amount1 = seedFunding;

        uint160 sqrtPriceX96 = _computeSqrtPriceX96(amount0, amount1);
        // Buy is funding->token; zeroForOne when the funding asset is currency0.
        poolManager.unlock(abi.encode(key, amount0, amount1, sqrtPriceX96, buyFunding, fundingIsC0));

        // Deliver bought launched-tokens per custody mode; return funding dust to the creator.
        _deliverDevTokens(pourToken, msg.sender, p.custodyMode);
        uint256 dustFunding = IERC20Minimal(fundingAsset).balanceOf(address(this));
        if (dustFunding > 0) IERC20Minimal(fundingAsset).transfer(msg.sender, dustFunding);

        emit TokenLaunched(token, msg.sender, poolId, p.totalSupply, fundingAmount, sqrtPriceX96);
    }

    // -------------------------------------------------------------------------
    // Custody of the creator's initial-buy tokens
    // -------------------------------------------------------------------------

    /// @notice Claims a matured time-locked allocation.
    function claimLock(uint256 lockId) external {
        Lock storage l = locks[lockId];
        if (msg.sender != l.beneficiary) revert NotBeneficiary();
        if (l.claimed) revert AlreadyClaimed();
        if (l.amount == 0) revert NothingToClaim();
        if (block.timestamp < l.unlockAt) revert StillLocked();
        l.claimed = true;
        IERC20Minimal(l.token).transfer(l.beneficiary, l.amount);
        emit LockClaimed(lockId, l.beneficiary, l.amount);
    }

    /// @dev Sends the factory's launched-token balance (the creator's bought tokens + dust)
    ///      to the creator immediately (Unlocked) or into a cliff lock (Locked).
    function _deliverDevTokens(PourToken pourToken, address creator, CustodyMode mode) internal {
        uint256 amount = pourToken.balanceOf(address(this));
        if (amount == 0) return;
        if (mode == CustodyMode.Locked) {
            uint256 lockId = nextLockId++;
            uint64 unlockAt = uint64(block.timestamp) + LOCK_DURATION;
            locks[lockId] = Lock({
                token: address(pourToken),
                beneficiary: creator,
                amount: amount,
                unlockAt: unlockAt,
                claimed: false
            });
            emit LockCreated(lockId, creator, address(pourToken), amount, unlockAt);
        } else {
            pourToken.transfer(creator, amount);
        }
    }

    // -------------------------------------------------------------------------
    // Unlock callback — pool init + liquidity seeding
    // -------------------------------------------------------------------------

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();

        (
            PoolKey memory key,
            uint256 amount0,
            uint256 amount1,
            uint160 sqrtPriceX96,
            uint256 buyAmount,
            bool buyZeroForOne
        ) = abi.decode(data, (PoolKey, uint256, uint256, uint160, uint256, bool));

        poolManager.initialize(key, sqrtPriceX96);

        int24 tickLower = _minUsableTick(PourConstants.TICK_SPACING);
        int24 tickUpper = _maxUsableTick(PourConstants.TICK_SPACING);

        uint128 liquidity = LiquidityAmounts.getLiquidityForAmounts(
            sqrtPriceX96,
            TickMath.getSqrtPriceAtTick(tickLower),
            TickMath.getSqrtPriceAtTick(tickUpper),
            amount0,
            amount1
        );

        (BalanceDelta delta,) = poolManager.modifyLiquidity(
            key,
            ModifyLiquidityParams({
                tickLower: tickLower,
                tickUpper: tickUpper,
                liquidityDelta: int256(uint256(liquidity)),
                salt: bytes32(0)
            }),
            ""
        );

        // Pay whatever the position requires (deltas are negative = owed by us).
        _settle(key.currency0, delta.amount0());
        _settle(key.currency1, delta.amount1());

        // Creator's initial buy: swap the remaining committed amount into the token.
        // Output tokens land in this factory and are forwarded to the creator afterwards.
        if (buyAmount > 0) {
            BalanceDelta swapDelta = poolManager.swap(
                key,
                SwapParams({
                    zeroForOne: buyZeroForOne,
                    amountSpecified: -int256(buyAmount),
                    sqrtPriceLimitX96: buyZeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
                }),
                ""
            );
            _settle(key.currency0, swapDelta.amount0());
            _settle(key.currency1, swapDelta.amount1());
        }

        return "";
    }

    // -------------------------------------------------------------------------
    // Internal
    // -------------------------------------------------------------------------

    function _settle(Currency currency, int128 amount) internal {
        if (amount < 0) {
            uint256 owed = uint256(uint128(-amount));
            if (currency.isAddressZero()) {
                poolManager.settle{value: owed}();
            } else {
                poolManager.sync(currency);
                IERC20Minimal(Currency.unwrap(currency)).transfer(address(poolManager), owed);
                poolManager.settle();
            }
        } else if (amount > 0) {
            poolManager.take(currency, address(this), uint256(uint128(amount)));
        }
    }

    /// @dev sqrtPriceX96 = sqrt(amount1/amount0) * 2^96. Price is derived from the seed
    ///      amounts so the full-range position consumes approximately all of both sides.
    function _computeSqrtPriceX96(uint256 amount0, uint256 amount1) internal pure returns (uint160) {
        uint256 ratioX192 = FullMath.mulDiv(amount1, 1 << 192, amount0);
        uint256 sqrtPrice = Math.sqrt(ratioX192);
        if (sqrtPrice < TickMath.MIN_SQRT_PRICE) sqrtPrice = TickMath.MIN_SQRT_PRICE;
        if (sqrtPrice >= TickMath.MAX_SQRT_PRICE) sqrtPrice = TickMath.MAX_SQRT_PRICE - 1;
        return uint160(sqrtPrice);
    }

    function _minUsableTick(int24 tickSpacing) internal pure returns (int24) {
        return (TickMath.MIN_TICK / tickSpacing) * tickSpacing;
    }

    function _maxUsableTick(int24 tickSpacing) internal pure returns (int24) {
        return (TickMath.MAX_TICK / tickSpacing) * tickSpacing;
    }

    function _checkFee(uint24 feeBps) internal pure {
        if (feeBps < PourConstants.PROTOCOL_FEE_BPS || feeBps > PourConstants.MAX_SWAP_FEE_BPS) revert FeeOutOfRange();
    }

    receive() external payable {}
}
