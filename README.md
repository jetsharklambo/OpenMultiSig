# OpenMultiSig

A secure and flexible multi-signature wallet smart contract system built on Ethereum. OpenMultiSig enables groups to collaboratively manage digital assets with customizable approval thresholds and comprehensive security features.

## Features

### 🔐 Core Multi-Signature Functionality
- **Configurable Thresholds**: Set custom approval requirements (e.g., 2-of-3, 3-of-5 signatures)
- **Role-Based Access**: Separate admin and signer roles with distinct permissions
- **Multiple Transaction Types**: Support for ETH transfers, token transfers, and contract interactions
- **Configuration Management**: Admin-controlled signer addition/removal and threshold updates

### 💰 Token Support
- **Native ETH**: Direct Ethereum transfers
- **USDC Integration**: Built-in support for USD Coin
- **PYUSD Integration**: Built-in support for PayPal USD
- **Safe Transfers**: Utilizes OpenZeppelin's SafeERC20 for secure token operations

### 🔄 Advanced Features
- **Recurring Expenses**: Automated periodic payments with participant opt-in/opt-out
- **Factory Deployment**: Standardized wallet creation through MultisigWalletFactory
- **Comprehensive Events**: Full transaction and configuration change logging
- **Security First**: Reentrancy protection and access control throughout

## Smart Contracts

### MultisigWallet.sol
The core multi-signature wallet contract supporting:
- Transaction proposal, approval, and execution
- Configuration changes (add/remove signers, change threshold)
- Recurring expense management
- Multi-token support

### MultisigWalletFactory.sol
Factory contract for deploying new MultisigWallet instances with:
- Standardized wallet creation
- Token address configuration (USDC/PYUSD)
- Event logging for deployed wallets

### TestToken.sol
ERC20 token implementation for testing and development.

## Installation

```bash
# Clone the repository
git clone https://github.com/yourusername/OpenMultiSig.git
cd OpenMultiSig

# Install dependencies
npm install

# Compile contracts
npm run compile
```

## Testing

```bash
# Run all tests
npm test

# Run tests with gas reporting
npm run test:gas

# Generate coverage report
npm run coverage

# Run tests with verbose output
npm run test:verbose
```

## Deployment

### Local Development
```bash
# Start local Hardhat node
npm run node

# Deploy to local network (in another terminal)
npm run deploy:local
```

### Mainnet/Testnet Deployment
1. Configure your network in `hardhat.config.js`
2. Set environment variables:
   ```bash
   export PRIVATE_KEY="your-private-key"
   export ETHERSCAN_API_KEY="your-etherscan-key"
   ```
3. Deploy using Hardhat scripts

## Usage Examples

### Creating a Wallet
```solidity
// Deploy via factory
MultisigWalletFactory factory = MultisigWalletFactory(factoryAddress);
address[] memory signers = [address1, address2, address3];
address newWallet = factory.createWallet(
    adminAddress,
    signers,
    2, // threshold
    "ipfs://metadata-uri"
);
```

### Proposing a Transaction
```solidity
MultisigWallet wallet = MultisigWallet(walletAddress);
uint256 txId = wallet.proposeTransaction(
    recipientAddress,
    amount,
    "" // empty data for ETH transfer
);
```

### Approving and Executing
```solidity
// Approve transaction
wallet.approveTransaction(txId);

// Execute when threshold is met
wallet.executeTransaction(txId);
```

## Architecture

### Transaction Flow
1. **Propose**: Any signer can propose a transaction
2. **Approve**: Required number of signers approve the transaction
3. **Execute**: Once threshold is met, anyone can execute
4. **Events**: All actions are logged for transparency

### Security Features
- **Access Control**: Role-based permissions for all operations
- **Reentrancy Protection**: Guards against reentrancy attacks
- **Safe Math**: Overflow protection through Solidity 0.8+
- **Input Validation**: Comprehensive parameter checking

## Configuration

### Hardhat Configuration
The project uses Hardhat with the following plugins:
- `@nomicfoundation/hardhat-ethers` - Ethers.js integration
- `@nomicfoundation/hardhat-chai-matchers` - Enhanced testing
- `hardhat-gas-reporter` - Gas usage analysis
- `solidity-coverage` - Code coverage reporting

### Compiler Settings
- **Solidity Version**: 0.8.20
- **Optimizer**: Enabled with 200 runs
- **Gas Reporting**: Available via environment variable

## Testing

The project includes comprehensive testing with 82+ test cases covering:
- **Core Functionality**: Transaction proposal, approval, execution
- **Security**: Reentrancy protection, access control
- **Edge Cases**: Invalid inputs, threshold breaches
- **Integration**: End-to-end workflows

### Test Categories
- `MultisigWallet.test.js` - Core wallet functionality
- `MultisigWalletFactory.test.js` - Factory deployment tests
- `Security.test.js` - Security and access control tests
- `Integration.test.js` - End-to-end integration tests

## Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Make your changes
4. Add tests for new functionality
5. Ensure all tests pass (`npm test`)
6. Commit your changes (`git commit -m 'Add amazing feature'`)
7. Push to the branch (`git push origin feature/amazing-feature`)
8. Open a Pull Request

## Gas Costs

Estimated gas costs on Ethereum mainnet:
- **Wallet Deployment**: ~3,600,000 gas
- **Transaction Proposal**: ~260,000 gas
- **Transaction Approval**: ~80,000 gas
- **Transaction Execution**: ~130,000 gas

*Actual costs vary based on network conditions and transaction complexity.*

## Security Considerations

- **Admin Key Security**: Protect admin private keys as they can modify wallet configuration
- **Threshold Planning**: Choose appropriate thresholds balancing security and usability
- **Signer Verification**: Verify all signer addresses before wallet deployment
- **Regular Audits**: Consider professional audits for production deployments

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Acknowledgments

- Built with [OpenZeppelin](https://openzeppelin.com/) contracts for security
- Developed using [Hardhat](https://hardhat.org/) development environment
- Inspired by collaborative finance and DeFi innovations

---

**⚠️ Disclaimer**: This software is provided as-is. Always perform thorough testing and consider professional audits before deploying to mainnet with real funds.