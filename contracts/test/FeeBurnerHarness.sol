// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "../YseloFeeBurner.sol";

/// @dev Simulation only: runs one buy-and-burn in the constructor and reverts with the results,
///      so it can be executed with eth_call against live Robinhood Chain state.
contract FeeBurnerHarness is FeeBurnerCore {
    error Result(uint256 spent, uint256 burned, uint256 supplyBefore, uint256 supplyAfter);

    constructor(address token_, uint24 poolFee_, int24 tickSpacing_, address hook_) payable {
        token = IERC20Burnable(token_);
        poolFee = poolFee_;
        tickSpacing = tickSpacing_;
        hook = hook_;
        uint256 supplyBefore = token.totalSupply();
        (uint256 spent, uint256 burned) = _buyAndBurn(msg.value);
        revert Result(spent, burned, supplyBefore, token.totalSupply());
    }
}
