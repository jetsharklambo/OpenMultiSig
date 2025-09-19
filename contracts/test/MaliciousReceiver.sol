// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IMultisigWallet {
    function executeTransaction(uint256 id) external;
    function proposeTransaction(
        uint8 txType,
        address to,
        uint256 amount,
        address token,
        bytes calldata data
    ) external returns (uint256);
}

contract MaliciousReceiver {
    IMultisigWallet public immutable wallet;
    bool public attacked = false;

    constructor(address _wallet) {
        wallet = IMultisigWallet(_wallet);
    }

    receive() external payable {
        if (!attacked) {
            attacked = true;
            // Try to reenter the wallet
            try wallet.executeTransaction(0) {
                // This should fail due to reentrancy guard
            } catch {
                // Expected to fail
            }
        }
    }

    fallback() external payable {
        if (!attacked) {
            attacked = true;
            // Try to reenter with different function
            try wallet.proposeTransaction(0, address(this), 1 ether, address(0), "") {
                // This should fail due to reentrancy guard
            } catch {
                // Expected to fail
            }
        }
    }
}