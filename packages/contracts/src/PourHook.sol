// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {SafeCast} from "@uniswap/v4-core/src/libraries/SafeCast.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency, CurrencyLibrary} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, toBeforeSwapDelta, BeforeSwapDeltaLibrary} from
    "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";

import {PoolConfig, PourConstants} from "./libraries/PourTypes.sol";

/// @title PourHook
/// @notice A single, shared Uniswap v4 hook used by every Pour pool. Per-pool config
///         (buy/sell fee, creator reward splits) is registered by the factory before the
///         pool is initialized. The hook:
///           - charges the buy/sell fee on exact-input swaps and skims it from the input,
///           - splits each fee into an immutable 0.10% protocol cut + the creator portion,
///           - accrues fees for later pull-based distribution,
///           - permanently locks liquidity (removes always revert; only the factory adds).
/// @dev The deployed address must encode the permission bits below (mined via CREATE2).
contract PourHook is IHooks {
    using SafeCast for uint256;
    using CurrencyLibrary for Currency;

    IPoolManager public immutable poolManager;
    address public immutable factory;
    address public immutable protocolTreasury;

    /// @notice Per-pool immutable config, keyed by pool id.
    mapping(PoolId => PoolConfig) internal _config;

    /// @notice Accrued protocol fees per currency (global), pending distribution.
    mapping(Currency => uint256) public protocolFees;

    /// @notice Accrued creator fees per pool per currency, pending distribution.
    mapping(PoolId => mapping(Currency => uint256)) public creatorFees;

    event PoolRegistered(PoolId indexed id, Currency token, uint24 buyFeeBps, uint24 sellFeeBps);
    event SwapFeeCharged(PoolId indexed id, Currency currency, uint256 protocolAmount, uint256 creatorAmount);
    event ProtocolFeesDistributed(Currency indexed currency, uint256 amount);
    event CreatorFeesDistributed(PoolId indexed id, Currency indexed currency, uint256 amount);

    error NotPoolManager();
    error NotFactory();
    error PoolNotRegistered();
    error PoolAlreadyRegistered();
    error LiquidityLocked();
    error HookNotImplemented();
    error InvalidRewards();
    error FeeOutOfRange();

    modifier onlyPoolManager() {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        _;
    }

    constructor(IPoolManager poolManager_, address factory_, address protocolTreasury_) {
        poolManager = poolManager_;
        factory = factory_;
        protocolTreasury = protocolTreasury_;
        Hooks.validateHookPermissions(IHooks(address(this)), getHookPermissions());
    }

    /// @notice Receives native currency skimmed via PoolManager.take during swaps.
    receive() external payable {}

    // -------------------------------------------------------------------------
    // Permissions
    // -------------------------------------------------------------------------

    function getHookPermissions() public pure returns (Hooks.Permissions memory) {
        return Hooks.Permissions({
            beforeInitialize: true,
            afterInitialize: false,
            beforeAddLiquidity: true,
            afterAddLiquidity: false,
            beforeRemoveLiquidity: true,
            afterRemoveLiquidity: false,
            beforeSwap: true,
            afterSwap: false,
            beforeDonate: false,
            afterDonate: false,
            beforeSwapReturnDelta: true,
            afterSwapReturnDelta: false,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }

    // -------------------------------------------------------------------------
    // Factory registration
    // -------------------------------------------------------------------------

    /// @notice Registers a pool's fee + reward config. Callable once per pool, by the factory,
    ///         before the pool is initialized.
    function registerPool(PoolKey calldata key, PoolConfig calldata cfg) external {
        if (msg.sender != factory) revert NotFactory();

        PoolId id = key.toId();
        if (_config[id].set) revert PoolAlreadyRegistered();

        if (cfg.buyFeeBps < PourConstants.PROTOCOL_FEE_BPS || cfg.buyFeeBps > PourConstants.MAX_SWAP_FEE_BPS) {
            revert FeeOutOfRange();
        }
        if (cfg.sellFeeBps < PourConstants.PROTOCOL_FEE_BPS || cfg.sellFeeBps > PourConstants.MAX_SWAP_FEE_BPS) {
            revert FeeOutOfRange();
        }
        _validateRewards(cfg.rewardWallets, cfg.rewardShareBps);

        _config[id] = cfg;
        _config[id].set = true;

        emit PoolRegistered(id, cfg.token, cfg.buyFeeBps, cfg.sellFeeBps);
    }

    function poolConfig(PoolId id) external view returns (PoolConfig memory) {
        return _config[id];
    }

    // -------------------------------------------------------------------------
    // Hook callbacks (only the permissioned ones are ever invoked)
    // -------------------------------------------------------------------------

    function beforeInitialize(address, PoolKey calldata key, uint160) external view onlyPoolManager returns (bytes4) {
        if (!_config[key.toId()].set) revert PoolNotRegistered();
        return IHooks.beforeInitialize.selector;
    }

    function beforeAddLiquidity(address sender, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        view
        onlyPoolManager
        returns (bytes4)
    {
        // Only the factory ever seeds liquidity; everyone else is blocked.
        if (sender != factory) revert NotFactory();
        return IHooks.beforeAddLiquidity.selector;
    }

    function beforeRemoveLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        view
        onlyPoolManager
        returns (bytes4)
    {
        // Liquidity is permanently locked.
        revert LiquidityLocked();
    }

    /// @notice Charges the buy/sell fee on exact-input swaps, skims it from the input currency,
    ///         and accrues the protocol + creator portions for later distribution.
    function beforeSwap(address, PoolKey calldata key, SwapParams calldata params, bytes calldata)
        external
        onlyPoolManager
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        PoolId id = key.toId();
        PoolConfig storage cfg = _config[id];

        bool exactInput = params.amountSpecified < 0;
        uint256 specifiedAmount =
            exactInput ? uint256(-params.amountSpecified) : uint256(params.amountSpecified);

        // "Buy" == the swapper is acquiring the launched token.
        Currency outputCurrency = params.zeroForOne ? key.currency1 : key.currency0;
        bool isBuy = Currency.unwrap(outputCurrency) == Currency.unwrap(cfg.token);
        uint24 feeBps = isBuy ? cfg.buyFeeBps : cfg.sellFeeBps;

        // Fee is charged on the SPECIFIED currency: the input for exact-input swaps, the
        // output for exact-output swaps. The positive specified delta returned below makes
        // the swapper cover it, netting the hook's `take` to zero.
        Currency feeCurrency = exactInput
            ? (params.zeroForOne ? key.currency0 : key.currency1)
            : (params.zeroForOne ? key.currency1 : key.currency0);

        uint256 feeAmount = (specifiedAmount * feeBps) / PourConstants.BPS_DENOM;
        if (feeAmount == 0) {
            return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
        }

        poolManager.take(feeCurrency, address(this), feeAmount);

        uint256 protocolAmount = (specifiedAmount * PourConstants.PROTOCOL_FEE_BPS) / PourConstants.BPS_DENOM;
        uint256 creatorAmount = feeAmount - protocolAmount;

        protocolFees[feeCurrency] += protocolAmount;
        creatorFees[id][feeCurrency] += creatorAmount;

        emit SwapFeeCharged(id, feeCurrency, protocolAmount, creatorAmount);

        return (IHooks.beforeSwap.selector, toBeforeSwapDelta(feeAmount.toInt128(), 0), 0);
    }

    // -------------------------------------------------------------------------
    // Fee distribution (pull-based, reentrancy-safe via zero-before-transfer)
    // -------------------------------------------------------------------------

    /// @notice Pushes accrued protocol fees for a currency to the protocol treasury.
    function distributeProtocol(Currency currency) external {
        uint256 amount = protocolFees[currency];
        if (amount == 0) return;
        protocolFees[currency] = 0;
        currency.transfer(protocolTreasury, amount);
        emit ProtocolFeesDistributed(currency, amount);
    }

    /// @notice Splits accrued creator fees for a pool+currency across its reward wallets.
    function distributeCreator(PoolKey calldata key, Currency currency) external {
        PoolId id = key.toId();
        uint256 amount = creatorFees[id][currency];
        if (amount == 0) return;
        creatorFees[id][currency] = 0;

        PoolConfig storage cfg = _config[id];
        uint256 n = cfg.rewardWallets.length;
        uint256 distributed;
        for (uint256 i = 0; i < n; i++) {
            // Last recipient absorbs the rounding dust so the full amount is paid out.
            uint256 share = (i == n - 1)
                ? amount - distributed
                : (amount * cfg.rewardShareBps[i]) / PourConstants.REWARD_SHARE_TOTAL_BPS;
            distributed += share;
            if (share > 0) currency.transfer(cfg.rewardWallets[i], share);
        }

        emit CreatorFeesDistributed(id, currency, amount);
    }

    // -------------------------------------------------------------------------
    // Unused callbacks — never invoked (permissions above are false)
    // -------------------------------------------------------------------------

    function afterInitialize(address, PoolKey calldata, uint160, int24) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterAddLiquidity(
        address,
        PoolKey calldata,
        ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function afterRemoveLiquidity(
        address,
        PoolKey calldata,
        ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function afterSwap(address, PoolKey calldata, SwapParams calldata, BalanceDelta, bytes calldata)
        external
        pure
        returns (bytes4, int128)
    {
        revert HookNotImplemented();
    }

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    // -------------------------------------------------------------------------
    // Internal
    // -------------------------------------------------------------------------

    function _validateRewards(address[] calldata wallets, uint16[] calldata shares) internal pure {
        uint256 n = wallets.length;
        if (n == 0 || n > PourConstants.MAX_REWARD_RECIPIENTS || n != shares.length) revert InvalidRewards();
        uint256 total;
        for (uint256 i = 0; i < n; i++) {
            if (wallets[i] == address(0) || shares[i] == 0) revert InvalidRewards();
            total += shares[i];
        }
        if (total != PourConstants.REWARD_SHARE_TOTAL_BPS) revert InvalidRewards();
    }
}
