const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");
const { TestHelpers } = require("./utils/helpers");

describe("Integration Tests", function () {
  async function deployIntegrationFixture() {
    return await TestHelpers.deployTestEnvironment();
  }

  describe("Complete User Journeys", function () {
    it("Should support complete trip savings workflow", async function () {
      const { factory, admin, signers, usdc } = await loadFixture(deployIntegrationFixture);

      // 1. Create a trip fund
      const wallet = await TestHelpers.createDefaultWallet(factory, admin, signers, usdc, usdc);

      // 2. Verify initial state
      const initialState = await TestHelpers.getWalletState(wallet);
      expect(initialState.signers).to.have.length(3);
      expect(initialState.threshold).to.equal(2);

      // 3. Propose a trip expense (hotel booking)
      const txId = await TestHelpers.proposeAndApprove(
        wallet,
        signers,
        0, // Transfer
        signers[4].address, // Hotel address
        ethers.parseUnits("500", 6), // $500 USDC
        usdc.target
      );

      // 4. Execute the transaction
      await expect(
        wallet.connect(signers[0]).executeTransaction(txId)
      ).to.emit(wallet, "Executed").withArgs(txId, signers[0].address, true);

      // 5. Verify funds were transferred
      expect(await usdc.balanceOf(signers[4].address)).to.equal(ethers.parseUnits("500", 6));

      // 6. Check transaction is marked as executed
      await TestHelpers.assertTransactionState(wallet, txId, {
        executed: true,
        amount: ethers.parseUnits("500", 6)
      });
    });

    it("Should support recurring expense management", async function () {
      const { factory, admin, signers, usdc } = await loadFixture(deployIntegrationFixture);

      const wallet = await TestHelpers.createDefaultWallet(factory, admin, signers, usdc, usdc);

      // 1. Create monthly rent expense
      const expenseId = await TestHelpers.createRecurringExpense(
        wallet,
        signers,
        signers[5].address, // Landlord
        ethers.parseUnits("1200", 6), // $1200 monthly
        usdc.target,
        TestHelpers.getTestData().frequencies.monthly
      );

      // 2. Verify all participants are active
      for (let i = 0; i < 3; i++) {
        expect(await wallet.isActiveParticipant(expenseId, signers[i].address)).to.be.true;
      }

      // 3. Fast forward to due date
      await TestHelpers.simulateTimePassage(TestHelpers.getTestData().frequencies.monthly);

      // 4. Execute recurring expense
      const landlordBalanceBefore = await usdc.balanceOf(signers[5].address);

      await wallet.connect(signers[0]).executeRecurringExpense(expenseId);

      const landlordBalanceAfter = await usdc.balanceOf(signers[5].address);
      expect(landlordBalanceAfter - landlordBalanceBefore).to.equal(ethers.parseUnits("1200", 6));

      // 5. One participant opts out
      await expect(
        wallet.connect(signers[1]).optOutOfRecurring(expenseId)
      ).to.emit(wallet, "RecurringOptedOut").withArgs(expenseId, signers[1].address);

      // 6. Fast forward again and verify execution still works
      await TestHelpers.simulateTimePassage(TestHelpers.getTestData().frequencies.monthly);

      const balanceBefore2 = await usdc.balanceOf(signers[5].address);
      await wallet.connect(signers[0]).executeRecurringExpense(expenseId);
      const balanceAfter2 = await usdc.balanceOf(signers[5].address);

      expect(balanceAfter2 - balanceBefore2).to.equal(ethers.parseUnits("1200", 6));
    });

    it("Should support multi-currency operations", async function () {
      const { factory, admin, signers, usdc, pyusd } = await loadFixture(deployIntegrationFixture);

      const wallet = await TestHelpers.createDefaultWallet(factory, admin, signers, usdc, pyusd);

      // 1. Propose USDC transfer
      const usdcTxId = await TestHelpers.proposeAndApprove(
        wallet,
        signers,
        0,
        signers[4].address,
        ethers.parseUnits("100", 6),
        usdc.target
      );

      // 2. Propose PYUSD transfer
      const pyusdTxId = await TestHelpers.proposeAndApprove(
        wallet,
        signers,
        0,
        signers[5].address,
        ethers.parseUnits("200", 6),
        pyusd.target
      );

      // 3. Propose ETH transfer
      const ethTxId = await TestHelpers.proposeAndApprove(
        wallet,
        signers,
        0,
        signers[6].address,
        ethers.parseEther("1"),
        ethers.ZeroAddress
      );

      // 4. Execute all transactions
      await wallet.connect(signers[0]).executeTransaction(usdcTxId);
      await wallet.connect(signers[1]).executeTransaction(pyusdTxId);
      await wallet.connect(signers[2]).executeTransaction(ethTxId);

      // 5. Verify all transfers
      expect(await usdc.balanceOf(signers[4].address)).to.equal(ethers.parseUnits("100", 6));
      expect(await pyusd.balanceOf(signers[5].address)).to.equal(ethers.parseUnits("200", 6));
      expect(await ethers.provider.getBalance(signers[6].address)).to.be.above(ethers.parseEther("10000")); // Default balance + 1 ETH
    });
  });

  describe("Complex Configuration Management", function () {
    it("Should handle dynamic signer management", async function () {
      const { factory, admin, signers, usdc } = await loadFixture(deployIntegrationFixture);

      const wallet = await TestHelpers.createDefaultWallet(factory, admin, signers, usdc, usdc);

      // 1. Add new signers
      const newSigner1 = signers[6];
      const newSigner2 = signers[7];

      const addData1 = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [TestHelpers.getTestData().configOps.addSigner, newSigner1.address, 0]
      );

      await wallet.connect(admin).proposeConfigChange(addData1);
      await wallet.connect(admin).executeTransaction(0);

      const addData2 = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [TestHelpers.getTestData().configOps.addSigner, newSigner2.address, 0]
      );

      await wallet.connect(admin).proposeConfigChange(addData2);
      await wallet.connect(admin).executeTransaction(1);

      // 2. Verify new signers are added
      const updatedSigners = await wallet.getSigners();
      expect(updatedSigners).to.include(newSigner1.address);
      expect(updatedSigners).to.include(newSigner2.address);
      expect(updatedSigners).to.have.length(5);

      // 3. Update threshold to accommodate new signers
      const thresholdData = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [TestHelpers.getTestData().configOps.updateThreshold, ethers.ZeroAddress, 3]
      );

      await wallet.connect(admin).proposeConfigChange(thresholdData);
      await wallet.connect(admin).executeTransaction(2);

      expect(await wallet.getThreshold()).to.equal(3);

      // 4. Test transaction with new threshold
      const txId = await wallet.connect(signers[0]).proposeTransaction(
        0,
        signers[8].address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        "0x"
      );

      // Need 3 approvals now (proposer + 2 more)
      await wallet.connect(signers[1]).approveTransaction(txId);
      await wallet.connect(newSigner1).approveTransaction(txId);

      const [, , , , , , approvals] = await wallet.getTransaction(txId);
      expect(approvals).to.equal(3);

      await wallet.connect(signers[0]).executeTransaction(txId);
    });

    it("Should handle emergency admin operations", async function () {
      const { factory, admin, signers, usdc } = await loadFixture(deployIntegrationFixture);

      const wallet = await TestHelpers.createDefaultWallet(factory, admin, signers, usdc, usdc);

      // 1. Admin cancels a recurring expense in emergency
      const expenseId = await TestHelpers.createRecurringExpense(
        wallet,
        signers,
        signers[4].address,
        ethers.parseUnits("1000", 6),
        usdc.target,
        86400
      );

      await expect(
        wallet.connect(admin).cancelRecurringExpense(expenseId)
      ).to.emit(wallet, "RecurringCanceled").withArgs(expenseId, admin.address);

      // 2. Admin can remove problematic signers
      const removeData = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [TestHelpers.getTestData().configOps.removeSigner, signers[2].address, 0]
      );

      await wallet.connect(admin).proposeConfigChange(removeData);
      await wallet.connect(admin).executeTransaction(0);

      const updatedSigners = await wallet.getSigners();
      expect(updatedSigners).to.not.include(signers[2].address);
    });
  });

  describe("Stress Testing", function () {
    it("Should handle multiple concurrent transactions", async function () {
      const { factory, admin, signers, usdc } = await loadFixture(deployIntegrationFixture);

      const wallet = await TestHelpers.createDefaultWallet(factory, admin, signers, usdc, usdc);

      // 1. Create multiple transactions simultaneously
      const recipients = [signers[4], signers[5], signers[6], signers[7], signers[8]];
      const amounts = recipients.map(() => ethers.parseUnits("100", 6));

      const transactions = await TestHelpers.createTransactionBatch(
        wallet,
        signers[0],
        recipients.map(r => r.address),
        amounts
      );

      // 2. Approve all transactions
      for (let i = 0; i < transactions.length; i++) {
        await wallet.connect(signers[1]).approveTransaction(i);
      }

      // 3. Execute all transactions
      for (let i = 0; i < transactions.length; i++) {
        await wallet.connect(signers[0]).executeTransaction(i);
      }

      // 4. Verify all executed correctly
      for (let i = 0; i < recipients.length; i++) {
        expect(await usdc.balanceOf(recipients[i].address)).to.equal(ethers.parseUnits("100", 6));
      }
    });

    it("Should handle high-frequency recurring expenses", async function () {
      const { factory, admin, signers, usdc } = await loadFixture(deployIntegrationFixture);

      const wallet = await TestHelpers.createDefaultWallet(factory, admin, signers, usdc, usdc);

      // 1. Create daily recurring expense
      const expenseId = await TestHelpers.createRecurringExpense(
        wallet,
        signers,
        signers[4].address,
        ethers.parseUnits("10", 6),
        usdc.target,
        86400 // Daily
      );

      const initialBalance = await usdc.balanceOf(signers[4].address);

      // 2. Execute for a week
      for (let day = 0; day < 7; day++) {
        await TestHelpers.simulateTimePassage(86400);
        await wallet.connect(signers[0]).executeRecurringExpense(expenseId);
      }

      // 3. Verify total amount transferred
      const finalBalance = await usdc.balanceOf(signers[4].address);
      expect(finalBalance - initialBalance).to.equal(ethers.parseUnits("70", 6)); // 7 days * $10
    });
  });

  describe("Gas Optimization", function () {
    it("Should have reasonable gas costs for common operations", async function () {
      const { factory, admin, signers, usdc } = await loadFixture(deployIntegrationFixture);

      // 1. Measure wallet creation cost
      const createTx = await factory.createWallet(
        admin.address,
        [signers[0].address, signers[1].address],
        2,
        "test"
      );
      const createCost = await TestHelpers.calculateGasCost(createTx);

      // 2. Measure transaction proposal cost
      const receipt = await createTx.wait();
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

      const proposeTx = await wallet.connect(signers[0]).proposeTransaction(
        0,
        signers[2].address,
        ethers.parseUnits("100", 6),
        usdc.target,
        "0x"
      );
      const proposeCost = await TestHelpers.calculateGasCost(proposeTx);

      // 3. Measure approval cost
      const approveTx = await wallet.connect(signers[1]).approveTransaction(0);
      const approveCost = await TestHelpers.calculateGasCost(approveTx);

      // 4. Fund wallet and measure execution cost
      await usdc.mint(walletAddress, ethers.parseUnits("1000", 6));
      const executeTx = await wallet.connect(signers[0]).executeTransaction(0);
      const executeCost = await TestHelpers.calculateGasCost(executeTx);

      // Log gas costs for analysis
      console.log("\n=== Gas Cost Analysis ===");
      console.log(`Wallet Creation: ${ethers.formatEther(createCost)} ETH`);
      console.log(`Transaction Proposal: ${ethers.formatEther(proposeCost)} ETH`);
      console.log(`Transaction Approval: ${ethers.formatEther(approveCost)} ETH`);
      console.log(`Transaction Execution: ${ethers.formatEther(executeCost)} ETH`);

      // Assert reasonable gas usage (these are rough estimates)
      expect(createCost).to.be.below(ethers.parseEther("0.01")); // < 0.01 ETH
      expect(proposeCost).to.be.below(ethers.parseEther("0.001")); // < 0.001 ETH
      expect(approveCost).to.be.below(ethers.parseEther("0.0005")); // < 0.0005 ETH
      expect(executeCost).to.be.below(ethers.parseEther("0.001")); // < 0.001 ETH
    });
  });

  describe("Error Recovery", function () {
    it("Should handle failed transactions gracefully", async function () {
      const { factory, admin, signers, usdc } = await loadFixture(deployIntegrationFixture);

      const wallet = await TestHelpers.createDefaultWallet(factory, admin, signers, usdc, usdc);

      // 1. Propose transaction with insufficient funds
      const txId = await TestHelpers.proposeAndApprove(
        wallet,
        signers,
        0,
        signers[4].address,
        ethers.parseUnits("100000", 6), // More than wallet has
        usdc.target
      );

      // 2. Execution should emit Executed event with success = false
      await expect(
        wallet.connect(signers[0]).executeTransaction(txId)
      ).to.emit(wallet, "Executed").withArgs(txId, signers[0].address, false);

      // 3. Transaction should be marked as executed but recipient gets nothing
      await TestHelpers.assertTransactionState(wallet, txId, { executed: true });
      expect(await usdc.balanceOf(signers[4].address)).to.equal(0);
    });

    it("Should handle invalid configuration changes", async function () {
      const { factory, admin, signers, usdc } = await loadFixture(deployIntegrationFixture);

      const wallet = await TestHelpers.createDefaultWallet(factory, admin, signers, usdc, usdc);

      // 1. Try to set invalid threshold
      const invalidData = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [TestHelpers.getTestData().configOps.updateThreshold, ethers.ZeroAddress, 0]
      );

      await wallet.connect(admin).proposeConfigChange(invalidData);

      // 2. Execution should fail
      await expect(
        wallet.connect(admin).executeTransaction(0)
      ).to.be.reverted;

      // 3. Threshold should remain unchanged
      expect(await wallet.getThreshold()).to.equal(2);
    });
  });
});