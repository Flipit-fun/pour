// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {PourConstants} from "./libraries/PourTypes.sol";

/// @title PourToken
/// @notice Fixed-supply ERC-20 launched by the Pour factory. The entire supply is
///         minted once to the deployer (the factory); the token can never mint more.
///         Supports an optional, immutable transfer tax with an exemption set so that
///         the pool manager / hook / factory transfers (i.e. swaps and liquidity) are
///         never taxed and pool accounting stays exact.
contract PourToken is ERC20 {
    /// @notice Creator recorded on-chain.
    address public immutable creator;

    /// @notice Immutable transfer tax in bps (0 = disabled).
    uint24 public immutable transferTaxBps;

    /// @notice Recipient of any transfer tax collected.
    address public immutable taxRecipient;

    /// @notice ipfs:// metadata URI (image, description, website, social).
    string public metadataURI;

    /// @notice Addresses exempt from the transfer tax (pool manager, hook, factory, ...).
    mapping(address => bool) public isTaxExempt;

    error TransferTaxTooHigh();

    constructor(
        string memory name_,
        string memory symbol_,
        string memory metadataURI_,
        uint256 totalSupply_,
        uint24 transferTaxBps_,
        address creator_,
        address taxRecipient_,
        address[] memory taxExempt_
    ) ERC20(name_, symbol_) {
        if (transferTaxBps_ > PourConstants.MAX_TRANSFER_TAX_BPS) revert TransferTaxTooHigh();

        creator = creator_;
        transferTaxBps = transferTaxBps_;
        taxRecipient = taxRecipient_;
        metadataURI = metadataURI_;

        // Deployer (factory), tax recipient, and caller-supplied infra are exempt.
        isTaxExempt[msg.sender] = true;
        isTaxExempt[taxRecipient_] = true;
        for (uint256 i = 0; i < taxExempt_.length; i++) {
            isTaxExempt[taxExempt_[i]] = true;
        }

        // Fixed supply: minted once, here, and never again.
        _mint(msg.sender, totalSupply_);
    }

    /// @dev Applies the transfer tax on regular transfers. Mints/burns and any transfer
    ///      touching an exempt address (pool manager, hook, factory) are untaxed.
    function _update(address from, address to, uint256 value) internal override {
        if (
            transferTaxBps == 0 || from == address(0) || to == address(0) || isTaxExempt[from] || isTaxExempt[to]
        ) {
            super._update(from, to, value);
            return;
        }

        uint256 tax = (value * transferTaxBps) / PourConstants.BPS_DENOM;
        if (tax > 0) {
            super._update(from, taxRecipient, tax);
        }
        super._update(from, to, value - tax);
    }
}
