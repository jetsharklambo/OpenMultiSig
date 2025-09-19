const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");

describe("MultisigWallet", function () {
  async function deployWalletFixture() {
    const [deployer, admin, signer1, signer2, signer3, recipient, attacker] = await ethers.getSigners();

    // Deploy test tokens
    const TestToken = await ethers.getContractFactory("TestToken");
    const usdc = await TestToken.deploy("USD Coin", "USDC");
    const pyusd = await TestToken.deploy("PayPal USD", "PYUSD");

    // Deploy MultisigWallet directly for testing
    const MultisigWallet = await ethers.getContractFactory("MultisigWallet");
    const signerAddresses = [signer1.address, signer2.address, signer3.address];
    const wallet = await MultisigWallet.deploy(
      admin.address,
      signerAddresses,
      2, // threshold of 2
      "https://api.crowdwallet.app/metadata/1",
      usdc.target,
      pyusd.target,
      { value: ethers.parseEther("10") } // Send 10 ETH to wallet
    );

    // Mint tokens to wallet and test accounts
    await usdc.mint(wallet.target, ethers.parseUnits("10000", 6)); // 10k USDC
    await pyusd.mint(wallet.target, ethers.parseUnits("5000", 6)); // 5k PYUSD
    await usdc.mint(signer1.address, ethers.parseUnits("1000", 6));
    await pyusd.mint(signer2.address, ethers.parseUnits("1000", 6));

    return {
      wallet,
      usdc,
      pyusd,
      admin,
      signers: [signer1, signer2, signer3],
      recipient,
      attacker
    };
  }

  describe("Deployment", function () {
    it("Should deploy with correct parameters", async function () {
      const { wallet, admin, signers, usdc, pyusd } = await loadFixture(deployWalletFixture);

      expect(await wallet.admin()).to.equal(admin.address);
      expect(await wallet.getThreshold()).to.equal(2);
      expect(await wallet.usdc()).to.equal(usdc.target);
      expect(await wallet.pyusd()).to.equal(pyusd.target);
      expect(await wallet.offChainURI()).to.equal("https://api.crowdwallet.app/metadata/1");

      const walletSigners = await wallet.getSigners();
      expect(walletSigners).to.have.members(signers.map(s => s.address));
    });

    it("Should revert with zero admin address", async function () {
      const { usdc, pyusd, signers } = await loadFixture(deployWalletFixture);
      const MultisigWallet = await ethers.getContractFactory("MultisigWallet");

      await expect(
        MultisigWallet.deploy(
          ethers.ZeroAddress,
          [signers[0].address],
          1,
          "test",
          usdc.target,
          pyusd.target
        )
      ).to.be.revertedWith("No admin");
    });

    it("Should revert with empty signers array", async function () {
      const { admin, usdc, pyusd } = await loadFixture(deployWalletFixture);
      const MultisigWallet = await ethers.getContractFactory("MultisigWallet");

      await expect(
        MultisigWallet.deploy(
          admin.address,
          [],
          1,
          "test",
          usdc.target,
          pyusd.target
        )
      ).to.be.revertedWith("!signers");
    });

    it("Should revert with threshold greater than signers", async function () {
      const { admin, signers, usdc, pyusd } = await loadFixture(deployWalletFixture);
      const MultisigWallet = await ethers.getContractFactory("MultisigWallet");

      await expect(
        MultisigWallet.deploy(
          admin.address,
          [signers[0].address],
          2, // threshold > signers length
          "test",
          usdc.target,
          pyusd.target
        )
      ).to.be.revertedWith("bad threshold");
    });

    it("Should revert with zero threshold", async function () {
      const { admin, signers, usdc, pyusd } = await loadFixture(deployWalletFixture);
      const MultisigWallet = await ethers.getContractFactory("MultisigWallet");

      await expect(
        MultisigWallet.deploy(
          admin.address,
          [signers[0].address],
          0,
          "test",
          usdc.target,
          pyusd.target
        )
      ).to.be.revertedWith("bad threshold");
    });
  });

  describe("Transaction Proposals", function () {
    it("Should allow signer to propose ETH transfer", async function () {
      const { wallet, signers, recipient } = await loadFixture(deployWalletFixture);

      await expect(
        wallet.connect(signers[0]).proposeTransaction(
          0, // TxType.Transfer
          recipient.address,
          ethers.parseEther("1"),
          ethers.ZeroAddress, // ETH
          "0x"
        )
      ).to.emit(wallet, "TransactionProposed")
        .withArgs(0, signers[0].address, 0, recipient.address, ethers.parseEther("1"), ethers.ZeroAddress, "0x");
    });

    it("Should allow signer to propose USDC transfer", async function () {
      const { wallet, signers, recipient, usdc } = await loadFixture(deployWalletFixture);

      await expect(
        wallet.connect(signers[0]).proposeTransaction(
          0, // TxType.Transfer
          recipient.address,
          ethers.parseUnits("100", 6),
          usdc.target,
          "0x"
        )
      ).to.emit(wallet, "TransactionProposed")
        .withArgs(0, signers[0].address, 0, recipient.address, ethers.parseUnits("100", 6), usdc.target, "0x");
    });

    it("Should auto-approve transaction by proposer", async function () {
      const { wallet, signers, recipient } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeTransaction(
        0, // TxType.Transfer
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        "0x"
      );

      const [, , , , , , approvals] = await wallet.getTransaction(0);
      expect(approvals).to.equal(1);
      expect(await wallet.isApproved(0, signers[0].address)).to.be.true;
    });

    it("Should revert when non-signer proposes transaction", async function () {
      const { wallet, recipient, attacker } = await loadFixture(deployWalletFixture);

      await expect(
        wallet.connect(attacker).proposeTransaction(
          0, // TxType.Transfer
          recipient.address,
          ethers.parseEther("1"),
          ethers.ZeroAddress,
          "0x"
        )
      ).to.be.revertedWith("Not signer");
    });

    it("Should revert with invalid token address", async function () {
      const { wallet, signers, recipient, attacker } = await loadFixture(deployWalletFixture);

      await expect(
        wallet.connect(signers[0]).proposeTransaction(
          0, // TxType.Transfer
          recipient.address,
          ethers.parseUnits("100", 6),
          attacker.address, // Invalid token
          "0x"
        )
      ).to.be.revertedWith("Invalid type or asset");
    });
  });

  describe("Transaction Approvals", function () {
    it("Should allow signer to approve transaction", async function () {
      const { wallet, signers, recipient } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeTransaction(
        0, // TxType.Transfer
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        "0x"
      );

      await expect(
        wallet.connect(signers[1]).approveTransaction(0)
      ).to.emit(wallet, "Approved").withArgs(0, signers[1].address);

      const [, , , , , , approvals] = await wallet.getTransaction(0);
      expect(approvals).to.equal(2);
    });

    it("Should prevent double approval by same signer", async function () {
      const { wallet, signers, recipient } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeTransaction(
        0, // TxType.Transfer
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        "0x"
      );

      await expect(
        wallet.connect(signers[0]).approveTransaction(0)
      ).to.be.revertedWith("already approved");
    });

    it("Should revert when non-signer tries to approve", async function () {
      const { wallet, signers, recipient, attacker } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeTransaction(
        0, // TxType.Transfer
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        "0x"
      );

      await expect(
        wallet.connect(attacker).approveTransaction(0)
      ).to.be.revertedWith("Not signer");
    });

    it("Should revert approval of nonexistent transaction", async function () {
      const { wallet, signers } = await loadFixture(deployWalletFixture);

      await expect(
        wallet.connect(signers[0]).approveTransaction(999)
      ).to.be.revertedWith("Nonexistent tx");
    });
  });

  describe("Transaction Execution", function () {
    it("Should execute ETH transfer with enough approvals", async function () {
      const { wallet, signers, recipient } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeTransaction(
        0, // TxType.Transfer
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        "0x"
      );

      await wallet.connect(signers[1]).approveTransaction(0);

      const recipientBalanceBefore = await ethers.provider.getBalance(recipient.address);

      await expect(
        wallet.connect(signers[0]).executeTransaction(0)
      ).to.emit(wallet, "Executed").withArgs(0, signers[0].address, true);

      const recipientBalanceAfter = await ethers.provider.getBalance(recipient.address);
      expect(recipientBalanceAfter - recipientBalanceBefore).to.equal(ethers.parseEther("1"));
    });

    it("Should execute USDC transfer with enough approvals", async function () {
      const { wallet, signers, recipient, usdc } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeTransaction(
        0, // TxType.Transfer
        recipient.address,
        ethers.parseUnits("100", 6),
        usdc.target,
        "0x"
      );

      await wallet.connect(signers[1]).approveTransaction(0);

      await expect(
        wallet.connect(signers[0]).executeTransaction(0)
      ).to.emit(wallet, "Executed").withArgs(0, signers[0].address, true);

      expect(await usdc.balanceOf(recipient.address)).to.equal(ethers.parseUnits("100", 6));
    });

    it("Should revert execution without enough approvals", async function () {
      const { wallet, signers, recipient } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeTransaction(
        0, // TxType.Transfer
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        "0x"
      );

      await expect(
        wallet.connect(signers[0]).executeTransaction(0)
      ).to.be.revertedWith("not enough approvals");
    });

    it("Should prevent double execution", async function () {
      const { wallet, signers, recipient } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeTransaction(
        0, // TxType.Transfer
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        "0x"
      );

      await wallet.connect(signers[1]).approveTransaction(0);
      await wallet.connect(signers[0]).executeTransaction(0);

      await expect(
        wallet.connect(signers[0]).executeTransaction(0)
      ).to.be.revertedWith("executed");
    });

    it("Should mark transaction as executed", async function () {
      const { wallet, signers, recipient } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeTransaction(
        0, // TxType.Transfer
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        "0x"
      );

      await wallet.connect(signers[1]).approveTransaction(0);
      await wallet.connect(signers[0]).executeTransaction(0);

      const [, , , , , executed] = await wallet.getTransaction(0);
      expect(executed).to.be.true;
    });
  });

  describe("Config Changes", function () {
    it("Should allow admin to propose config change", async function () {
      const { wallet, admin, signers } = await loadFixture(deployWalletFixture);

      const data = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [0, signers[0].address, 0] // Add signer operation
      );

      await expect(
        wallet.connect(admin).proposeConfigChange(data)
      ).to.emit(wallet, "TransactionProposed")
        .withArgs(0, admin.address, 1, ethers.ZeroAddress, 0, ethers.ZeroAddress, data);
    });

    it("Should auto-approve config change by admin", async function () {
      const { wallet, admin, signers } = await loadFixture(deployWalletFixture);

      const data = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [0, signers[0].address, 0]
      );

      await wallet.connect(admin).proposeConfigChange(data);

      const [, , , , , , approvals] = await wallet.getTransaction(0);
      expect(approvals).to.equal(1);
      expect(await wallet.isApproved(0, admin.address)).to.be.true;
    });

    it("Should revert when non-admin proposes config change", async function () {
      const { wallet, signers } = await loadFixture(deployWalletFixture);

      const data = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [0, signers[0].address, 0]
      );

      await expect(
        wallet.connect(signers[0]).proposeConfigChange(data)
      ).to.be.revertedWith("Not admin");
    });

    it("Should add new signer via config change", async function () {
      const { wallet, admin, attacker } = await loadFixture(deployWalletFixture);

      const data = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [0, attacker.address, 0] // Add signer operation
      );

      await wallet.connect(admin).proposeConfigChange(data);
      await wallet.connect(admin).executeTransaction(0);

      const signers = await wallet.getSigners();
      expect(signers).to.include(attacker.address);
    });

    it("Should remove signer via config change", async function () {
      const { wallet, admin, signers } = await loadFixture(deployWalletFixture);

      const data = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [1, signers[2].address, 0] // Remove signer operation
      );

      await wallet.connect(admin).proposeConfigChange(data);
      await wallet.connect(admin).executeTransaction(0);

      const remainingSigners = await wallet.getSigners();
      expect(remainingSigners).to.not.include(signers[2].address);
    });

    it("Should update threshold via config change", async function () {
      const { wallet, admin } = await loadFixture(deployWalletFixture);

      const data = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "address", "uint256"],
        [2, ethers.ZeroAddress, 3] // Update threshold operation
      );

      await wallet.connect(admin).proposeConfigChange(data);
      await wallet.connect(admin).executeTransaction(0);

      expect(await wallet.getThreshold()).to.equal(3);
    });
  });

  describe("Recurring Expenses", function () {
    it("Should allow signer to propose recurring expense", async function () {
      const { wallet, signers, recipient, usdc } = await loadFixture(deployWalletFixture);

      const frequency = 86400; // 1 day

      await expect(
        wallet.connect(signers[0]).proposeRecurringExpense(
          recipient.address,
          ethers.parseUnits("100", 6),
          usdc.target,
          frequency
        )
      ).to.emit(wallet, "RecurringProposed")
        .withArgs(0, signers[0].address, recipient.address, ethers.parseUnits("100", 6), usdc.target, frequency);
    });

    it("Should auto-approve recurring expense by proposer", async function () {
      const { wallet, signers, recipient } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeRecurringExpense(
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        86400
      );

      expect(await wallet.isActiveParticipant(0, signers[0].address)).to.be.true;
    });

    it("Should allow signers to approve recurring expense", async function () {
      const { wallet, signers, recipient } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeRecurringExpense(
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        86400
      );

      await wallet.connect(signers[1]).approveRecurringExpense(0);
      await wallet.connect(signers[2]).approveRecurringExpense(0);

      expect(await wallet.isActiveParticipant(0, signers[1].address)).to.be.true;
      expect(await wallet.isActiveParticipant(0, signers[2].address)).to.be.true;
    });

    it("Should execute recurring expense when due", async function () {
      const { wallet, signers, recipient } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeRecurringExpense(
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        86400
      );

      await wallet.connect(signers[1]).approveRecurringExpense(0);
      await wallet.connect(signers[2]).approveRecurringExpense(0);

      // Fast forward time to make expense due
      await time.increase(86400);

      const recipientBalanceBefore = await ethers.provider.getBalance(recipient.address);

      await wallet.connect(signers[0]).executeRecurringExpense(0);

      const recipientBalanceAfter = await ethers.provider.getBalance(recipient.address);
      expect(recipientBalanceAfter - recipientBalanceBefore).to.equal(ethers.parseEther("1"));
    });

    it("Should revert execution of recurring expense before due", async function () {
      const { wallet, signers, recipient } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeRecurringExpense(
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        86400
      );

      await wallet.connect(signers[1]).approveRecurringExpense(0);
      await wallet.connect(signers[2]).approveRecurringExpense(0);

      await expect(
        wallet.connect(signers[0]).executeRecurringExpense(0)
      ).to.be.revertedWith("Not due yet");
    });

    it("Should allow admin to cancel recurring expense", async function () {
      const { wallet, admin, signers, recipient } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeRecurringExpense(
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        86400
      );

      await expect(
        wallet.connect(admin).cancelRecurringExpense(0)
      ).to.emit(wallet, "RecurringCanceled").withArgs(0, admin.address);
    });

    it("Should allow participants to opt out", async function () {
      const { wallet, signers, recipient } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeRecurringExpense(
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        86400
      );

      await expect(
        wallet.connect(signers[1]).optOutOfRecurring(0)
      ).to.emit(wallet, "RecurringOptedOut").withArgs(0, signers[1].address);

      expect(await wallet.isActiveParticipant(0, signers[1].address)).to.be.false;
    });

    it("Should allow participants to opt back in", async function () {
      const { wallet, signers, recipient } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeRecurringExpense(
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        86400
      );

      await wallet.connect(signers[1]).optOutOfRecurring(0);

      await expect(
        wallet.connect(signers[1]).optInToRecurring(0)
      ).to.emit(wallet, "RecurringOptedIn").withArgs(0, signers[1].address);

      expect(await wallet.isActiveParticipant(0, signers[1].address)).to.be.true;
    });
  });

  describe("View Functions", function () {
    it("Should return correct signers", async function () {
      const { wallet, signers } = await loadFixture(deployWalletFixture);

      const walletSigners = await wallet.getSigners();
      expect(walletSigners).to.have.members(signers.map(s => s.address));
    });

    it("Should return correct threshold", async function () {
      const { wallet } = await loadFixture(deployWalletFixture);

      expect(await wallet.getThreshold()).to.equal(2);
    });

    it("Should return transaction details", async function () {
      const { wallet, signers, recipient } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeTransaction(
        0, // TxType.Transfer
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        "0x"
      );

      const [txType, to, amount, token, data, executed, approvals] = await wallet.getTransaction(0);

      expect(txType).to.equal(0);
      expect(to).to.equal(recipient.address);
      expect(amount).to.equal(ethers.parseEther("1"));
      expect(token).to.equal(ethers.ZeroAddress);
      expect(data).to.equal("0x");
      expect(executed).to.be.false;
      expect(approvals).to.equal(1);
    });

    it("Should return approval status", async function () {
      const { wallet, signers, recipient } = await loadFixture(deployWalletFixture);

      await wallet.connect(signers[0]).proposeTransaction(
        0, // TxType.Transfer
        recipient.address,
        ethers.parseEther("1"),
        ethers.ZeroAddress,
        "0x"
      );

      expect(await wallet.isApproved(0, signers[0].address)).to.be.true;
      expect(await wallet.isApproved(0, signers[1].address)).to.be.false;
    });
  });

  describe("Receive Function", function () {
    it("Should accept ETH transfers", async function () {
      const { wallet, signers } = await loadFixture(deployWalletFixture);

      const balanceBefore = await ethers.provider.getBalance(wallet.target);

      await signers[0].sendTransaction({
        to: wallet.target,
        value: ethers.parseEther("5")
      });

      const balanceAfter = await ethers.provider.getBalance(wallet.target);
      expect(balanceAfter - balanceBefore).to.equal(ethers.parseEther("5"));
    });
  });
});