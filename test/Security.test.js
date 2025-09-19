const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");

describe("Security Tests", function () {
  async function deploySecurityFixture() {
    const [deployer, admin, signer1, signer2, signer3, attacker, recipient] = await ethers.getSigners();

    // Deploy test tokens
    const TestToken = await ethers.getContractFactory("TestToken");
    const usdc = await TestToken.deploy("USD Coin", "USDC");
    const maliciousToken = await TestToken.deploy("Malicious Token", "MAL");

    // Deploy factory and wallet
    const MultisigWalletFactory = await ethers.getContractFactory("MultisigWalletFactory");
    const factory = await MultisigWalletFactory.deploy(usdc.target, usdc.target);

    const MultisigWallet = await ethers.getContractFactory("MultisigWallet");
    const signerAddresses = [signer1.address, signer2.address, signer3.address];
    const wallet = await MultisigWallet.deploy(
      admin.address,
      signerAddresses,
      2,
      "test",
      usdc.target,
      usdc.target,
      { value: ethers.parseEther("100") }
    );

    // Fund wallet with tokens
    await usdc.mint(wallet.target, ethers.parseUnits("100000", 6));
    await maliciousToken.mint(wallet.target, ethers.parseUnits("50000", 6));

    return {
      factory,
      wallet,
      usdc,
      maliciousToken,
      admin,
      signers: [signer1, signer2, signer3],
      attacker,
      recipient
    };
  }

  describe("Access Control", function () {
    it("Should prevent non-signers from proposing transactions", async function () {
      const { wallet, attacker, recipient } = await loadFixture(deploySecurityFixture);

      await expect(
        wallet.connect(attacker).proposeTransaction(
          0, // Transfer
          recipient.address,
          ethers.parseEther("1"),
          ethers.ZeroAddress,
          "0x"
        )
      ).to.be.revertedWith("Not signer");
    });

    it("Should prevent non-admin from proposing config changes", async function () {
      const { wallet, signers, attacker } = await loadFixture(deploySecurityFixture);

      const data = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [0, attacker.address, 0]
      );

      await expect(
        wallet.connect(signers[0]).proposeConfigChange(data)
      ).to.be.revertedWith("Not admin");
    });

    it("Should prevent non-signers from approving transactions", async function () {
      const { wallet, signers, attacker, recipient } = await loadFixture(deploySecurityFixture);

      await wallet.connect(signers[0]).proposeTransaction(
        0,
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        "0x"
      );

      await expect(
        wallet.connect(attacker).approveTransaction(0)
      ).to.be.revertedWith("Not signer");
    });

    it("Should prevent non-signers from executing transactions", async function () {
      const { wallet, signers, attacker, recipient } = await loadFixture(deploySecurityFixture);

      await wallet.connect(signers[0]).proposeTransaction(
        0,
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        "0x"
      );

      await wallet.connect(signers[1]).approveTransaction(0);

      await expect(
        wallet.connect(attacker).executeTransaction(0)
      ).to.be.revertedWith("Not signer");
    });
  });

  describe("Reentrancy Protection", function () {
    it("Should prevent reentrancy during transaction execution", async function () {
      const { wallet, signers } = await loadFixture(deploySecurityFixture);

      // Deploy a malicious contract that tries to reenter
      const MaliciousReceiver = await ethers.getContractFactory("contracts/test/MaliciousReceiver.sol:MaliciousReceiver");
      const maliciousReceiver = await MaliciousReceiver.deploy(wallet.target);

      // Propose transaction to malicious contract
      await wallet.connect(signers[0]).proposeTransaction(
        0,
        maliciousReceiver.target,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        "0x"
      );

      await wallet.connect(signers[1]).approveTransaction(0);

      // Execute should succeed but reentrancy should fail
      await expect(
        wallet.connect(signers[0]).executeTransaction(0)
      ).to.emit(wallet, "Executed").withArgs(0, signers[0].address, false);
    });

    it("Should prevent reentrancy during recurring expense execution", async function () {
      const { wallet, signers } = await loadFixture(deploySecurityFixture);

      const MaliciousReceiver = await ethers.getContractFactory("contracts/test/MaliciousReceiver.sol:MaliciousReceiver");
      const maliciousReceiver = await MaliciousReceiver.deploy(wallet.target);

      // Create recurring expense to malicious contract
      await wallet.connect(signers[0]).proposeRecurringExpense(
        maliciousReceiver.target,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        86400
      );

      await wallet.connect(signers[1]).approveRecurringExpense(0);
      await wallet.connect(signers[2]).approveRecurringExpense(0);

      await time.increase(86400);

      // Should fail due to reentrancy protection
      await expect(
        wallet.connect(signers[0]).executeRecurringExpense(0)
      ).to.be.revertedWith("ETH send failed");
    });
  });

  describe("Token Security", function () {
    it("Should only allow approved tokens for transfers", async function () {
      const { wallet, signers, recipient, maliciousToken } = await loadFixture(deploySecurityFixture);

      await expect(
        wallet.connect(signers[0]).proposeTransaction(
          0, // Transfer
          recipient.address,
          ethers.parseUnits("100", 6),
          maliciousToken.target, // Unapproved token
          "0x"
        )
      ).to.be.revertedWith("Invalid type or asset");
    });

    it("Should handle token transfer failures gracefully", async function () {
      const { wallet, signers, recipient } = await loadFixture(deploySecurityFixture);

      // Deploy a failing token
      const FailingToken = await ethers.getContractFactory("contracts/test/FailingToken.sol:FailingToken");
      const failingToken = await FailingToken.deploy();

      // Create wallet with failing token as approved
      const MultisigWallet = await ethers.getContractFactory("MultisigWallet");
      const testWallet = await MultisigWallet.deploy(
        signers[0].address,
        [signers[0].address, signers[1].address],
        2,
        "test",
        failingToken.target,
        failingToken.target,
        { value: ethers.parseEther("10") }
      );

      await failingToken.mint(testWallet.target, ethers.parseUnits("1000", 18));

      await testWallet.connect(signers[0]).proposeTransaction(
        0,
        recipient.address,
        ethers.parseUnits("100", 18),
        failingToken.target,
        "0x"
      );

      await testWallet.connect(signers[1]).approveTransaction(0);

      // Should emit Executed with success = false
      await expect(
        testWallet.connect(signers[0]).executeTransaction(0)
      ).to.emit(testWallet, "Executed").withArgs(0, signers[0].address, false);
    });
  });

  describe("Configuration Security", function () {
    it("Should prevent adding zero address as signer", async function () {
      const { wallet, admin } = await loadFixture(deploySecurityFixture);

      const data = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [0, ethers.ZeroAddress, 0] // Add zero address
      );

      await wallet.connect(admin).proposeConfigChange(data);

      await expect(
        wallet.connect(admin).executeTransaction(0)
      ).to.be.reverted;
    });

    it("Should prevent adding duplicate signers", async function () {
      const { wallet, admin, signers } = await loadFixture(deploySecurityFixture);

      const data = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [0, signers[0].address, 0] // Add existing signer
      );

      await wallet.connect(admin).proposeConfigChange(data);

      await expect(
        wallet.connect(admin).executeTransaction(0)
      ).to.be.reverted;
    });

    it("Should prevent removing signers that would breach threshold", async function () {
      const { wallet, admin, signers } = await loadFixture(deploySecurityFixture);

      // First remove one signer (should work)
      const data1 = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [1, signers[2].address, 0]
      );

      await wallet.connect(admin).proposeConfigChange(data1);
      await wallet.connect(admin).executeTransaction(0);

      // Now try to remove another which would breach threshold
      const data2 = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [1, signers[1].address, 0]
      );

      await wallet.connect(admin).proposeConfigChange(data2);

      await expect(
        wallet.connect(admin).executeTransaction(1)
      ).to.be.reverted;
    });

    it("Should prevent setting threshold to zero", async function () {
      const { wallet, admin } = await loadFixture(deploySecurityFixture);

      const data = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [2, ethers.ZeroAddress, 0] // Set threshold to 0
      );

      await wallet.connect(admin).proposeConfigChange(data);

      await expect(
        wallet.connect(admin).executeTransaction(0)
      ).to.be.reverted;
    });

    it("Should prevent setting threshold higher than signer count", async function () {
      const { wallet, admin } = await loadFixture(deploySecurityFixture);

      const data = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [2, ethers.ZeroAddress, 10] // Set threshold higher than signers
      );

      await wallet.connect(admin).proposeConfigChange(data);

      await expect(
        wallet.connect(admin).executeTransaction(0)
      ).to.be.reverted;
    });
  });

  describe("Recurring Expense Security", function () {
    it("Should prevent execution without enough active participants", async function () {
      const { wallet, signers, recipient } = await loadFixture(deploySecurityFixture);

      await wallet.connect(signers[0]).proposeRecurringExpense(
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        86400
      );

      // Only proposer approves, others opt out
      await wallet.connect(signers[1]).optOutOfRecurring(0);
      await wallet.connect(signers[2]).optOutOfRecurring(0);

      await time.increase(86400);

      await expect(
        wallet.connect(signers[0]).executeRecurringExpense(0)
      ).to.be.revertedWith("Not enough active approvals");
    });

    it("Should prevent double approval of recurring expenses", async function () {
      const { wallet, signers, recipient } = await loadFixture(deploySecurityFixture);

      await wallet.connect(signers[0]).proposeRecurringExpense(
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        86400
      );

      await expect(
        wallet.connect(signers[0]).approveRecurringExpense(0)
      ).to.be.revertedWith("Already approved");
    });

    it("Should prevent non-participants from approving", async function () {
      const { wallet, signers, recipient, attacker } = await loadFixture(deploySecurityFixture);

      await wallet.connect(signers[0]).proposeRecurringExpense(
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        86400
      );

      await expect(
        wallet.connect(attacker).approveRecurringExpense(0)
      ).to.be.revertedWith("Not signer");
    });

    it("Should prevent execution of cancelled recurring expenses", async function () {
      const { wallet, admin, signers, recipient } = await loadFixture(deploySecurityFixture);

      await wallet.connect(signers[0]).proposeRecurringExpense(
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        86400
      );

      await wallet.connect(signers[1]).approveRecurringExpense(0);
      await wallet.connect(signers[2]).approveRecurringExpense(0);

      await wallet.connect(admin).cancelRecurringExpense(0);

      await time.increase(86400);

      await expect(
        wallet.connect(signers[0]).executeRecurringExpense(0)
      ).to.be.revertedWith("Expense not active");
    });
  });

  describe("Integer Overflow/Underflow Protection", function () {
    it("Should handle large amounts safely", async function () {
      const { wallet, signers, recipient } = await loadFixture(deploySecurityFixture);

      const largeAmount = ethers.MaxUint256;

      // Should not revert due to overflow (will revert due to insufficient balance)
      await wallet.connect(signers[0]).proposeTransaction(
        0,
        recipient.address,
        largeAmount,
        ethers.ZeroAddress,
        "0x"
      );

      await wallet.connect(signers[1]).approveTransaction(0);

      // Execution will fail due to insufficient balance, not overflow
      await expect(
        wallet.connect(signers[0]).executeTransaction(0)
      ).to.emit(wallet, "Executed").withArgs(0, signers[0].address, false);
    });

    it("Should handle maximum threshold values", async function () {
      const { usdc } = await loadFixture(deploySecurityFixture);
      const [admin, ...signers] = await ethers.getSigners();

      const MultisigWallet = await ethers.getContractFactory("MultisigWallet");

      // Create wallet with maximum possible signers and threshold
      const maxSigners = signers.slice(0, 15).map(s => s.address); // Use 15 signers
      const wallet = await MultisigWallet.deploy(
        admin.address,
        maxSigners,
        15, // Maximum threshold
        "test",
        usdc.target,
        usdc.target
      );

      expect(await wallet.getThreshold()).to.equal(15);
      expect((await wallet.getSigners()).length).to.equal(15);
    });
  });

  describe("Gas Limit Attacks", function () {
    it("Should handle transactions with large data payloads", async function () {
      const { wallet, signers, recipient } = await loadFixture(deploySecurityFixture);

      // Create large data payload
      const largeData = "0x" + "ff".repeat(10000); // 20KB of data

      const tx = await wallet.connect(signers[0]).proposeTransaction(
        0,
        recipient.address,
        0,
        ethers.ZeroAddress,
        largeData
      );

      // Should not run out of gas during proposal
      const receipt = await tx.wait();
      expect(receipt.status).to.equal(1);
    });

    it("Should handle execution with reasonable gas usage", async function () {
      const { wallet, signers, recipient, usdc } = await loadFixture(deploySecurityFixture);

      await wallet.connect(signers[0]).proposeTransaction(
        0,
        recipient.address,
        ethers.parseUnits("100", 6),
        usdc.target,
        "0x"
      );

      await wallet.connect(signers[1]).approveTransaction(0);

      const tx = await wallet.connect(signers[0]).executeTransaction(0);
      const receipt = await tx.wait();

      // Should use reasonable amount of gas (under 200k)
      expect(receipt.gasUsed).to.be.below(200000);
    });
  });
});

// Helper contracts for security testing
describe("Helper Contracts", function () {
  it("Should deploy malicious receiver contract", async function () {
    const [deployer] = await ethers.getSigners();
    const testAddress = ethers.ZeroAddress;

    await expect(
      ethers.deployContract("contracts/test/MaliciousReceiver.sol:MaliciousReceiver", [testAddress])
    ).to.not.be.reverted;
  });

  it("Should deploy failing token contract", async function () {
    await expect(
      ethers.deployContract("contracts/test/FailingToken.sol:FailingToken")
    ).to.not.be.reverted;
  });
});