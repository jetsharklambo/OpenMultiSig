// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract FailingToken is ERC20 {
    bool public shouldFail = true;

    constructor() ERC20("Failing Token", "FAIL") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function transfer(address to, uint256 amount) public override returns (bool) {
        if (shouldFail) {
            return false; // Simulate transfer failure
        }
        return super.transfer(to, amount);
    }

    function transferFrom(address from, address to, uint256 amount) public override returns (bool) {
        if (shouldFail) {
            return false; // Simulate transfer failure
        }
        return super.transferFrom(from, to, amount);
    }

    function setShouldFail(bool _shouldFail) external {
        shouldFail = _shouldFail;
    }

    // Simulate a token that reverts on transfer
    function forceRevert() external pure {
        revert("Forced revert");
    }
}