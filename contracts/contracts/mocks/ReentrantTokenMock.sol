// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev TEST ONLY. Attempts a configured callback during transferFrom.
contract ReentrantTokenMock is ERC20 {
    address public attackTarget;
    bytes public attackData;
    bool public attackEnabled;
    bool public lastReentrySucceeded;
    bool private _insideAttack;

    constructor(address initialHolder) ERC20("Reentrant Test Token", "RTT") {
        _mint(initialHolder, 1_000_000 ether);
    }

    function configureAttack(
        address target,
        bytes calldata data,
        bool enabled
    ) external {
        attackTarget = target;
        attackData = data;
        attackEnabled = enabled;
    }

    function transferFrom(
        address from,
        address to,
        uint256 value
    ) public override returns (bool) {
        if (attackEnabled && !_insideAttack) {
            _insideAttack = true;
            (lastReentrySucceeded, ) = attackTarget.call(attackData);
            _insideAttack = false;
        }
        return super.transferFrom(from, to, value);
    }
}
