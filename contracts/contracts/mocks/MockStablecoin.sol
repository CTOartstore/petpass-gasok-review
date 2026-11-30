// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev TEST ONLY. This token has a privileged faucet and must never be deployed
///      or represented as a production stablecoin.
contract MockStablecoin is ERC20 {
    address public immutable faucetAdmin;

    error UnauthorizedFaucet(address caller);
    error ZeroAddress();

    constructor(address initialHolder) ERC20("FDM Test USD", "tFDMUSD") {
        if (initialHolder == address(0)) revert ZeroAddress();
        faucetAdmin = initialHolder;
        _mint(initialHolder, 1_000_000 * 10 ** decimals());
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address recipient, uint256 amount) external {
        if (msg.sender != faucetAdmin) revert UnauthorizedFaucet(msg.sender);
        _mint(recipient, amount);
    }
}
