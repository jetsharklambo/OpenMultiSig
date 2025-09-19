// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./MultisigWallet.sol";

contract MultisigWalletFactory {
    event WalletCreated(address indexed wallet, address indexed admin, address[] signers, uint256 threshold, string offChainURI);

    address public immutable usdc;
    address public immutable pyusd;

    constructor(address _usdc, address _pyusd) {
        require(_usdc != address(0) && _pyusd != address(0), "Invalid token addresses");
        usdc = _usdc;
        pyusd = _pyusd;
    }

    function createWallet(
        address admin,
        address[] calldata signers,
        uint256 threshold,
        string calldata offChainURI
    ) external returns (address) {
        require(admin != address(0), "Admin required");
        MultisigWallet wallet = new MultisigWallet(admin, signers, threshold, offChainURI, usdc, pyusd);
        emit WalletCreated(address(wallet), admin, signers, threshold, offChainURI);
        return address(wallet);
    }
}