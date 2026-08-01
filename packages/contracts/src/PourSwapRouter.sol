// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {IERC20Minimal} from "@uniswap/v4-core/src/interfaces/external/IERC20Minimal.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency, CurrencyLibrary} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta, BalanceDeltaLibrary} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

/// @title PourSwapRouter
/// @notice Minimal exact-input swap router for Pour pools — a thin, stateless wrapper over the
///         audited v4 PoolManager. Handles native ETH and ERC-20 on both sides, enforces a
///         caller-supplied `minAmountOut` (slippage protection), and refunds leftover ETH.
/// @dev No admin, no storage, no token custody between calls. ERC-20 inputs require the caller
///      to approve this router first.
contract PourSwapRouter is IUnlockCallback {
    using CurrencyLibrary for Currency;
    using BalanceDeltaLibrary for BalanceDelta;

    IPoolManager public immutable poolManager;

    error NotPoolManager();
    error TooLittleReceived();

    struct SwapCallback {
        PoolKey key;
        bool zeroForOne;
        int256 amountSpecified;
        uint160 sqrtPriceLimitX96;
        address payer;
        address recipient;
        uint256 minAmountOut;
    }

    constructor(IPoolManager poolManager_) {
        poolManager = poolManager_;
    }

    receive() external payable {}

    /// @notice Swaps an exact `amountIn` of the input side for the output side.
    /// @param key The Pour pool key.
    /// @param zeroForOne True to swap currency0 -> currency1 (buy when the token is currency1).
    /// @param amountIn Exact input amount.
    /// @param minAmountOut Revert if the output is below this (slippage guard).
    /// @param recipient Who receives the output.
    /// @return amountOut The output amount delivered to `recipient`.
    function swapExactIn(
        PoolKey calldata key,
        bool zeroForOne,
        uint256 amountIn,
        uint256 minAmountOut,
        address recipient
    ) external payable returns (uint256 amountOut) {
        uint160 limit = zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;

        bytes memory res = poolManager.unlock(
            abi.encode(
                SwapCallback({
                    key: key,
                    zeroForOne: zeroForOne,
                    amountSpecified: -int256(amountIn),
                    sqrtPriceLimitX96: limit,
                    payer: msg.sender,
                    recipient: recipient,
                    minAmountOut: minAmountOut
                })
            )
        );
        amountOut = abi.decode(res, (uint256));

        // Refund any unused native value to the caller.
        uint256 leftover = address(this).balance;
        if (leftover > 0) CurrencyLibrary.ADDRESS_ZERO.transfer(msg.sender, leftover);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        SwapCallback memory c = abi.decode(data, (SwapCallback));

        BalanceDelta delta = poolManager.swap(
            c.key,
            SwapParams({
                zeroForOne: c.zeroForOne,
                amountSpecified: c.amountSpecified,
                sqrtPriceLimitX96: c.sqrtPriceLimitX96
            }),
            ""
        );

        (Currency inputCurrency, Currency outputCurrency, int128 inputDelta, int128 outputDelta) = c.zeroForOne
            ? (c.key.currency0, c.key.currency1, delta.amount0(), delta.amount1())
            : (c.key.currency1, c.key.currency0, delta.amount1(), delta.amount0());

        // Pay the input we owe the pool.
        uint256 owed = uint256(uint128(-inputDelta));
        if (inputCurrency.isAddressZero()) {
            poolManager.settle{value: owed}();
        } else {
            poolManager.sync(inputCurrency);
            IERC20Minimal(Currency.unwrap(inputCurrency)).transferFrom(c.payer, address(poolManager), owed);
            poolManager.settle();
        }

        // Take the output to the recipient, enforcing slippage.
        uint256 out = uint256(uint128(outputDelta));
        if (out < c.minAmountOut) revert TooLittleReceived();
        poolManager.take(outputCurrency, c.recipient, out);

        return abi.encode(out);
    }
}
