// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";

/// @notice Protocol-wide constants shared by the token, hook and factory.
library PourConstants {
    /// @dev Basis-point denominator. 10_000 bps = 100%.
    uint256 internal constant BPS_DENOM = 10_000;

    /// @dev Protocol's cut, taken OUT of the creator-chosen swap fee (never on top).
    ///      At a 1.00% (100 bps) fee: 0.10% protocol + 0.90% creator.
    uint24 internal constant PROTOCOL_FEE_BPS = 10; // 0.10%

    /// @dev Bounds enforced on the buy/sell fees a creator can pick.
    uint24 internal constant MAX_SWAP_FEE_BPS = 1_000; // 10.00%

    /// @dev Transfer-tax ceiling.
    uint24 internal constant MAX_TRANSFER_TAX_BPS = 500; // 5.00%

    /// @dev Reward shares must sum to exactly this (100% of the creator portion).
    uint16 internal constant REWARD_SHARE_TOTAL_BPS = 10_000;

    /// @dev Max reward recipients per launch.
    uint256 internal constant MAX_REWARD_RECIPIENTS = 8;

    /// @dev Protocol minimum for the creator's seed (0.0006 ETH).
    uint256 internal constant MIN_INITIAL_BUY_WEI = 600_000_000_000_000;

    /// @dev Fixed tick spacing for every Pour pool (lets the frontend derive pool IDs).
    int24 internal constant TICK_SPACING = 60;

    /// @dev Static LP fee is 0 — all fee logic lives in the hook, not the LP curve.
    uint24 internal constant LP_FEE = 0;
}

/// @notice Custody of the tokens a creator receives from their initial buy.
/// @dev Reserved for the economic iteration that mints creator-side tokens at launch.
enum CustodyMode {
    Unlocked,
    Locked
}

/// @notice Per-pool config stored in the hook. Set once by the factory, immutable after.
struct PoolConfig {
    bool set;
    /// @dev The launched-token side of the pool (the non-ETH currency).
    Currency token;
    uint24 buyFeeBps;
    uint24 sellFeeBps;
    address[] rewardWallets;
    uint16[] rewardShareBps;
}

/// @notice Everything the factory needs for a one-transaction ETH launch.
struct LaunchParams {
    string name;
    string symbol;
    /// @dev ipfs:// URI of the metadata JSON (image, description, website, social).
    string metadataURI;
    /// @dev Fixed total supply, already scaled by 10**18.
    uint256 totalSupply;
    uint24 buyFeeBps;
    uint24 sellFeeBps;
    uint24 transferTaxBps;
    address[] rewardWallets;
    uint16[] rewardShareBps;
    CustodyMode custodyMode;
}
