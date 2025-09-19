const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");

describe("MultisigWalletFactory", function () {
  async function deployFixture() {
    const [deployer, admin, signer1, signer2, signer3, user1] = await ethers.getSigners();

    // Deploy test tokens
    const TestToken = await ethers.getContractFactory("TestToken");
    const usdc = await TestToken.deploy("USD Coin", "USDC");
    const pyusd = await TestToken.deploy("PayPal USD", "PYUSD");

    // Deploy factory
    const MultisigWalletFactory = await ethers.getContractFactory("MultisigWalletFactory");
    const factory = await MultisigWalletFactory.deploy(usdc.target, pyusd.target);

    return {
      factory,
      usdc,
      pyusd,
      deployer,
      admin,
      signers: [signer1, signer2, signer3],
      user1
    };
  }

  describe("Deployment", function () {
    it("Should deploy with correct token addresses", async function () {
      const { factory, usdc, pyusd } = await loadFixture(deployFixture);

      expect(await factory.usdc()).to.equal(usdc.target);
      expect(await factory.pyusd()).to.equal(pyusd.target);
    });

    it("Should revert deployment with zero USDC address", async function () {
      const { pyusd } = await loadFixture(deployFixture);
      const MultisigWalletFactory = await ethers.getContractFactory("MultisigWalletFactory");

      await expect(
        MultisigWalletFactory.deploy(ethers.ZeroAddress, pyusd.target)
      ).to.be.revertedWith("Invalid token addresses");
    });

    it("Should revert deployment with zero PYUSD address", async function () {
      const { usdc } = await loadFixture(deployFixture);
      const MultisigWalletFactory = await ethers.getContractFactory("MultisigWalletFactory");

      await expect(
        MultisigWalletFactory.deploy(usdc.target, ethers.ZeroAddress)
      ).to.be.revertedWith("Invalid token addresses");
    });

    it("Should revert deployment with both token addresses as zero", async function () {
      const MultisigWalletFactory = await ethers.getContractFactory("MultisigWalletFactory");

      await expect(
        MultisigWalletFactory.deploy(ethers.ZeroAddress, ethers.ZeroAddress)
      ).to.be.revertedWith("Invalid token addresses");
    });
  });

  describe("Wallet Creation", function () {
    it("Should create wallet with valid parameters", async function () {
      const { factory, admin, signers } = await loadFixture(deployFixture);
      const signerAddresses = signers.map(s => s.address);
      const threshold = 2;
      const offChainURI = "https://api.crowdwallet.app/metadata/1";

      const tx = await factory.createWallet(
        admin.address,
        signerAddresses,
        threshold,
        offChainURI
      );

      const receipt = await tx.wait();
      const event = receipt.logs.find(log => {
        try {
          return factory.interface.parseLog(log).name === "WalletCreated";
        } catch {
          return false;
        }
      });

      expect(event).to.not.be.undefined;

      const parsedEvent = factory.interface.parseLog(event);
      expect(parsedEvent.args.admin).to.equal(admin.address);
      expect(parsedEvent.args.signers).to.deep.equal(signerAddresses);
      expect(parsedEvent.args.threshold).to.equal(threshold);
      expect(parsedEvent.args.offChainURI).to.equal(offChainURI);

      // Verify wallet was created at returned address
      const walletAddress = parsedEvent.args.wallet;
      expect(walletAddress).to.be.properAddress;
      expect(await ethers.provider.getCode(walletAddress)).to.not.equal("0x");
    });

    it("Should create multiple wallets with different parameters", async function () {
      const { factory, admin, signers, user1 } = await loadFixture(deployFixture);

      // Create first wallet
      const tx1 = await factory.createWallet(
        admin.address,
        [signers[0].address, signers[1].address],
        1,
        "wallet1"
      );
      const receipt1 = await tx1.wait();
      const event1 = receipt1.logs.find(log => {
        try {
          return factory.interface.parseLog(log).name === "WalletCreated";
        } catch {
          return false;
        }
      });
      const wallet1Address = factory.interface.parseLog(event1).args.wallet;

      // Create second wallet
      const tx2 = await factory.createWallet(
        user1.address,
        [signers[1].address, signers[2].address, admin.address],
        2,
        "wallet2"
      );
      const receipt2 = await tx2.wait();
      const event2 = receipt2.logs.find(log => {
        try {
          return factory.interface.parseLog(log).name === "WalletCreated";
        } catch {
          return false;
        }
      });
      const wallet2Address = factory.interface.parseLog(event2).args.wallet;

      // Verify different addresses
      expect(wallet1Address).to.not.equal(wallet2Address);
      expect(wallet1Address).to.be.properAddress;
      expect(wallet2Address).to.be.properAddress;
    });

    it("Should revert wallet creation with zero admin address", async function () {
      const { factory, signers } = await loadFixture(deployFixture);

      await expect(
        factory.createWallet(
          ethers.ZeroAddress,
          [signers[0].address],
          1,
          "test"
        )
      ).to.be.revertedWith("Admin required");
    });

    it("Should handle wallet creation with empty URI", async function () {
      const { factory, admin, signers } = await loadFixture(deployFixture);

      const tx = await factory.createWallet(
        admin.address,
        [signers[0].address],
        1,
        ""
      );

      const receipt = await tx.wait();
      const event = receipt.logs.find(log => {
        try {
          return factory.interface.parseLog(log).name === "WalletCreated";
        } catch {
          return false;
        }
      });

      const parsedEvent = factory.interface.parseLog(event);
      expect(parsedEvent.args.offChainURI).to.equal("");
    });

    it("Should handle wallet creation with long URI", async function () {
      const { factory, admin, signers } = await loadFixture(deployFixture);
      const longURI = "https://api.crowdwallet.app/metadata/" + "a".repeat(1000);

      const tx = await factory.createWallet(
        admin.address,
        [signers[0].address],
        1,
        longURI
      );

      const receipt = await tx.wait();
      const event = receipt.logs.find(log => {
        try {
          return factory.interface.parseLog(log).name === "WalletCreated";
        } catch {
          return false;
        }
      });

      const parsedEvent = factory.interface.parseLog(event);
      expect(parsedEvent.args.offChainURI).to.equal(longURI);
    });
  });

  describe("Created Wallet Verification", function () {
    it("Should create wallet with correct admin", async function () {
      const { factory, admin, signers } = await loadFixture(deployFixture);

      const tx = await factory.createWallet(
        admin.address,
        [signers[0].address, signers[1].address],
        2,
        "test"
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

      expect(await wallet.admin()).to.equal(admin.address);
    });

    it("Should create wallet with correct signers", async function () {
      const { factory, admin, signers } = await loadFixture(deployFixture);
      const signerAddresses = [signers[0].address, signers[1].address, signers[2].address];

      const tx = await factory.createWallet(
        admin.address,
        signerAddresses,
        2,
        "test"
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

      const actualSigners = await wallet.getSigners();
      expect(actualSigners).to.have.members(signerAddresses);
    });

    it("Should create wallet with correct threshold", async function () {
      const { factory, admin, signers } = await loadFixture(deployFixture);
      const threshold = 3;

      const tx = await factory.createWallet(
        admin.address,
        [signers[0].address, signers[1].address, signers[2].address],
        threshold,
        "test"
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

      expect(await wallet.getThreshold()).to.equal(threshold);
    });

    it("Should create wallet with correct token addresses", async function () {
      const { factory, usdc, pyusd, admin, signers } = await loadFixture(deployFixture);

      const tx = await factory.createWallet(
        admin.address,
        [signers[0].address],
        1,
        "test"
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

      expect(await wallet.usdc()).to.equal(usdc.target);
      expect(await wallet.pyusd()).to.equal(pyusd.target);
    });
  });

  describe("Gas Optimization", function () {
    it("Should create wallet within reasonable gas limits", async function () {
      const { factory, admin, signers } = await loadFixture(deployFixture);

      const tx = await factory.createWallet(
        admin.address,
        [signers[0].address, signers[1].address],
        2,
        "test"
      );

      const receipt = await tx.wait();

      // Gas limit check - wallet creation should be under 3M gas
      expect(receipt.gasUsed).to.be.below(3000000);
    });

    it("Should emit events efficiently", async function () {
      const { factory, admin, signers } = await loadFixture(deployFixture);

      const tx = await factory.createWallet(
        admin.address,
        [signers[0].address],
        1,
        "test"
      );

      const receipt = await tx.wait();

      // Should emit exactly one WalletCreated event
      const walletCreatedEvents = receipt.logs.filter(log => {
        try {
          return factory.interface.parseLog(log).name === "WalletCreated";
        } catch {
          return false;
        }
      });

      expect(walletCreatedEvents).to.have.length(1);
    });
  });
});