const { ethers } = require("hardhat");

/**
 * Helper utilities for testing CrowdWallet smart contracts
 */

class TestHelpers {
  /**
   * Deploy a complete testing environment
   */
  static async deployTestEnvironment() {
    const [deployer, admin, ...signers] = await ethers.getSigners();

    // Deploy test tokens
    const TestToken = await ethers.getContractFactory("TestToken");
    const usdc = await TestToken.deploy("USD Coin", "USDC");
    const pyusd = await TestToken.deploy("PayPal USD", "PYUSD");

    // Deploy factory
    const MultisigWalletFactory = await ethers.getContractFactory("MultisigWalletFactory");
    const factory = await MultisigWalletFactory.deploy(usdc.target, pyusd.target);

    return {
      deployer,
      admin,
      signers,
      usdc,
      pyusd,
      factory
    };
  }

  /**
   * Create a multisig wallet with default parameters
   */
  static async createDefaultWallet(factory, admin, signers, usdc, pyusd) {
    const signerAddresses = signers.slice(0, 3).map(s => s.address);

    const tx = await factory.createWallet(
      admin.address,
      signerAddresses,
      2, // threshold
      "https://api.crowdwallet.app/metadata/test"
    );

    const receipt = await tx.wait();
    const event = receipt.logs.find(log => {
      try {
        return factory.interface.parseLog(log).name === "WalletCreated";
      } catch {
        return false;
      }
    });

    const walletAddress = factory.interface.parseLog(event).args.wallet;
    const MultisigWallet = await ethers.getContractFactory("MultisigWallet");
    const wallet = MultisigWallet.attach(walletAddress);

    // Fund the wallet
    await admin.sendTransaction({
      to: walletAddress,
      value: ethers.parseEther("50")
    });

    await usdc.mint(walletAddress, ethers.parseUnits("10000", 6));
    await pyusd.mint(walletAddress, ethers.parseUnits("5000", 6));

    return wallet;
  }

  /**
   * Propose and approve a transaction to execution threshold
   */
  static async proposeAndApprove(wallet, signers, txType, to, amount, token, data = "0x") {
    // Propose transaction
    const tx = await wallet.connect(signers[0]).proposeTransaction(
      txType,
      to,
      amount,
      token,
      data
    );

    const receipt = await tx.wait();
    const event = receipt.logs.find(log => {
      try {
        return wallet.interface.parseLog(log).name === "TransactionProposed";
      } catch {
        return false;
      }
    });

    const txId = wallet.interface.parseLog(event).args.id;

    // Get threshold and approve
    const threshold = await wallet.getThreshold();

    // Approve by additional signers (proposer already auto-approved)
    for (let i = 1; i < threshold; i++) {
      await wallet.connect(signers[i]).approveTransaction(txId);
    }

    return txId;
  }

  /**
   * Create and fully approve a recurring expense
   */
  static async createRecurringExpense(wallet, signers, to, amount, token, frequency) {
    const tx = await wallet.connect(signers[0]).proposeRecurringExpense(
      to,
      amount,
      token,
      frequency
    );

    const receipt = await tx.wait();
    const event = receipt.logs.find(log => {
      try {
        return wallet.interface.parseLog(log).name === "RecurringProposed";
      } catch {
        return false;
      }
    });

    const expenseId = wallet.interface.parseLog(event).args.expenseId;

    // Approve by all signers
    for (let i = 1; i < signers.length; i++) {
      await wallet.connect(signers[i]).approveRecurringExpense(expenseId);
    }

    return expenseId;
  }

  /**
   * Generate test data for various scenarios
   */
  static getTestData() {
    return {
      // Standard amounts in different denominations
      amounts: {
        eth: ethers.parseEther("1"),
        usdc: ethers.parseUnits("100", 6),
        large: ethers.parseEther("1000")
      },

      // Time periods for recurring expenses
      frequencies: {
        daily: 86400,       // 1 day
        weekly: 604800,     // 1 week
        monthly: 2592000,   // 30 days
        yearly: 31536000    // 365 days
      },

      // Config change operations
      configOps: {
        addSigner: 0,
        removeSigner: 1,
        updateThreshold: 2
      },

      // Transaction types
      txTypes: {
        transfer: 0,
        configChange: 1,
        recurring: 2
      }
    };
  }

  /**
   * Assert transaction state
   */
  static async assertTransactionState(wallet, txId, expectedState) {
    const [txType, to, amount, token, data, executed, approvals] = await wallet.getTransaction(txId);

    if (expectedState.txType !== undefined) {
      expect(txType).to.equal(expectedState.txType);
    }
    if (expectedState.to !== undefined) {
      expect(to).to.equal(expectedState.to);
    }
    if (expectedState.amount !== undefined) {
      expect(amount).to.equal(expectedState.amount);
    }
    if (expectedState.token !== undefined) {
      expect(token).to.equal(expectedState.token);
    }
    if (expectedState.executed !== undefined) {
      expect(executed).to.equal(expectedState.executed);
    }
    if (expectedState.approvals !== undefined) {
      expect(approvals).to.equal(expectedState.approvals);
    }
  }

  /**
   * Calculate gas cost for transactions
   */
  static async calculateGasCost(tx) {
    const receipt = await tx.wait();
    const gasPrice = tx.gasPrice || ethers.parseUnits("20", "gwei");
    return receipt.gasUsed * gasPrice;
  }

  /**
   * Generate random wallet configuration
   */
  static generateRandomConfig(maxSigners = 10) {
    const signerCount = Math.floor(Math.random() * maxSigners) + 2; // Min 2 signers
    const threshold = Math.floor(Math.random() * signerCount) + 1; // Min 1 threshold

    return {
      signerCount,
      threshold,
      uri: `https://api.crowdwallet.app/metadata/${Math.random().toString(36).substr(2, 9)}`
    };
  }

  /**
   * Wait for multiple transactions to complete
   */
  static async waitForTransactions(transactions) {
    const receipts = await Promise.all(transactions.map(tx => tx.wait()));
    return receipts;
  }

  /**
   * Get contract deployment cost
   */
  static async getDeploymentCost(contract) {
    const deployTx = contract.deploymentTransaction();
    const receipt = await deployTx.wait();
    return receipt.gasUsed * deployTx.gasPrice;
  }

  /**
   * Simulate time-based scenarios
   */
  static async simulateTimePassage(seconds) {
    await ethers.provider.send("evm_increaseTime", [seconds]);
    await ethers.provider.send("evm_mine");
  }

  /**
   * Create a batch of test transactions
   */
  static async createTransactionBatch(wallet, signer, recipients, amounts) {
    const transactions = [];

    for (let i = 0; i < recipients.length; i++) {
      const tx = await wallet.connect(signer).proposeTransaction(
        0, // Transfer
        recipients[i],
        amounts[i] || ethers.parseEther("1"),
        ethers.ZeroAddress,
        "0x"
      );
      transactions.push(tx);
    }

    return transactions;
  }

  /**
   * Verify event emission with specific parameters
   */
  static async expectEvent(tx, contract, eventName, expectedArgs) {
    const receipt = await tx.wait();
    const event = receipt.logs.find(log => {
      try {
        const parsed = contract.interface.parseLog(log);
        return parsed.name === eventName;
      } catch {
        return false;
      }
    });

    expect(event).to.not.be.undefined;

    if (expectedArgs) {
      const parsedEvent = contract.interface.parseLog(event);
      Object.keys(expectedArgs).forEach(key => {
        expect(parsedEvent.args[key]).to.equal(expectedArgs[key]);
      });
    }

    return event;
  }

  /**
   * Get comprehensive wallet state
   */
  static async getWalletState(wallet) {
    const [signers, threshold, txCount, recurringCount] = await Promise.all([
      wallet.getSigners(),
      wallet.getThreshold(),
      wallet.txCount(),
      wallet.recurringCount()
    ]);

    const ethBalance = await ethers.provider.getBalance(wallet.target);

    return {
      signers,
      threshold,
      txCount,
      recurringCount,
      ethBalance,
      address: wallet.target
    };
  }
}

module.exports = {
  TestHelpers
};