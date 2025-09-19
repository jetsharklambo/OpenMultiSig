// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/security/ReentrancyGuard.sol";

contract MultisigWallet is ReentrancyGuard {
    using EnumerableSet for EnumerableSet.AddressSet;
    using SafeERC20 for IERC20;

    event TransactionProposed(uint256 indexed id, address indexed proposer, TxType txType, address to, uint256 amount, address token, bytes data);
    event Approved(uint256 indexed id, address indexed signer);
    event Executed(uint256 indexed id, address indexed executor, bool success);
    event SignerAdded(address indexed newSigner);
    event SignerRemoved(address indexed oldSigner);
    event ThresholdUpdated(uint256 newThreshold);
    event RecurringProposed(uint256 indexed expenseId, address indexed proposer, address to, uint256 amount, address token, uint256 frequency);
    event RecurringOptedOut(uint256 indexed expenseId, address indexed participant);
    event RecurringOptedIn(uint256 indexed expenseId, address indexed participant);
    event RecurringCanceled(uint256 indexed expenseId, address indexed by);

    enum TxType { Transfer, ConfigChange, Recurring }

    struct Transaction {
        TxType txType;
        address to;
        uint256 amount;
        address token;
        bytes data;
        bool executed;
        uint256 approvals;
        mapping(address => bool) approvedBy;
    }

    struct RecurringExpense {
        address to;
        uint256 amount;
        address token;
        uint256 frequency;
        uint256 nextDue;
        bool active;
        address proposer;
        uint256 approvals;
        mapping(address => bool) approvedBy;
        mapping(address => bool) isActiveParticipant;
    }

    uint256 public txCount;
    mapping(uint256 => Transaction) private transactions;

    uint256 public recurringCount;
    mapping(uint256 => RecurringExpense) private recurringExpenses;

    EnumerableSet.AddressSet private signers;
    uint256 public threshold;
    string public offChainURI;
    address public immutable usdc;
    address public immutable pyusd;
    address public immutable admin;

    modifier onlySigner() {
        require(_isSigner(msg.sender), "Not signer");
        _;
    }
    modifier onlyAdmin() {
        require(_isAdmin(msg.sender), "Not admin");
        _;
    }
    modifier txExists(uint256 id) {
        require(id < txCount, "Nonexistent tx");
        _;
    }
    modifier recurringExists(uint256 expenseId) {
        require(expenseId < recurringCount, "Nonexistent recurring");
        _;
    }
    function _isSigner(address x) internal view returns (bool) {
        return signers.contains(x) || x == address(this);
    }
    function _isAdmin(address x) internal view returns (bool) {
        return x == admin || x == address(this);
    }

    constructor(
        address _admin,
        address[] memory _signers,
        uint256 _threshold,
        string memory _offChainURI,
        address _usdc,
        address _pyusd
    ) payable {
        require(_admin != address(0), "No admin");
        require(_signers.length > 0, "!signers");
        require(_threshold > 0 && _threshold <= _signers.length, "bad threshold");
        require(_usdc != address(0) && _pyusd != address(0), "token zero addr");
        admin = _admin;
        for (uint i = 0; i < _signers.length; ++i) signers.add(_signers[i]);
        threshold = _threshold;
        offChainURI = _offChainURI;
        usdc = _usdc;
        pyusd = _pyusd;
    }

    function proposeTransaction(
        TxType txType,
        address to,
        uint256 amount,
        address token,
        bytes calldata data
    ) external onlySigner returns (uint256) {
        require(
            (txType == TxType.Transfer && (token == address(0) || token == usdc || token == pyusd)) ||
            (txType == TxType.Recurring),
            "Invalid type or asset"
        );
        uint256 id = txCount++;
        Transaction storage txn = transactions[id];
        txn.txType = txType;
        txn.to = to;
        txn.amount = amount;
        txn.token = token;
        txn.data = data;
        emit TransactionProposed(id, msg.sender, txType, to, amount, token, data);
        approveTransaction(id);
        return id;
    }

    function proposeConfigChange(bytes calldata data) external onlyAdmin returns (uint256) {
        uint256 id = txCount++;
        Transaction storage txn = transactions[id];
        txn.txType = TxType.ConfigChange;
        txn.to = address(0);
        txn.amount = 0;
        txn.token = address(0);
        txn.data = data;
        emit TransactionProposed(id, msg.sender, TxType.ConfigChange, address(0), 0, address(0), data);
        txn.approvedBy[admin] = true;
        txn.approvals = 1;
        return id;
    }

    function approveTransaction(uint256 id) public onlySigner txExists(id) {
        Transaction storage txn = transactions[id];
        require(!txn.executed, "already executed");
        require(!txn.approvedBy[msg.sender], "already approved");
        if (txn.txType == TxType.ConfigChange) {
            require(_isAdmin(msg.sender), "Only admin can approve config changes");
        }
        txn.approvedBy[msg.sender] = true;
        txn.approvals += 1;
        emit Approved(id, msg.sender);
    }

    function executeTransaction(uint256 id) external onlySigner txExists(id) nonReentrant {
        Transaction storage txn = transactions[id];
        require(!txn.executed, "executed");
        if (txn.txType == TxType.ConfigChange) {
            require(txn.approvals >= 1 && txn.approvedBy[admin], "Config change needs admin approval");
        } else {
            require(txn.approvals >= threshold, "not enough approvals");
        }
        txn.executed = true;
        bool success = false;
        if (txn.txType == TxType.Transfer || txn.txType == TxType.Recurring) {
            if (txn.token == address(0)) {
                (success, ) = txn.to.call{value: txn.amount}("");
            } else {
                IERC20(txn.token).safeTransfer(txn.to, txn.amount);
                success = true;
            }
        } else if (txn.txType == TxType.ConfigChange) {
            _applyConfigChange(txn.data);
            success = true;
        }
        emit Executed(id, msg.sender, success);
    }

    function _applyConfigChange(bytes memory data) internal {
        (uint8 op, address target, uint256 newThreshold) = abi.decode(data, (uint8, address, uint256));
        if (op == 0) {
            require(!signers.contains(target), "already signer");
            require(target != address(0), "zero address");
            signers.add(target);
            emit SignerAdded(target);
        } else if (op == 1) {
            require(signers.contains(target), "not signer");
            require(signers.length() - 1 >= threshold, "breach threshold");
            signers.remove(target);
            emit SignerRemoved(target);
        } else if (op == 2) {
            require(newThreshold > 0 && newThreshold <= signers.length(), "bad threshold");
            threshold = newThreshold;
            emit ThresholdUpdated(newThreshold);
        }
    }

    function proposeRecurringExpense(
        address to,
        uint256 amount,
        address token,
        uint256 frequency
    ) external onlySigner returns (uint256) {
        uint256 expenseId = recurringCount++;
        RecurringExpense storage exp = recurringExpenses[expenseId];
        exp.to = to;
        exp.amount = amount;
        exp.token = token;
        exp.frequency = frequency;
        exp.nextDue = block.timestamp + frequency;
        exp.active = true;
        exp.proposer = msg.sender;
        exp.approvals = 0;
        for (uint256 i = 0; i < signers.length(); i++) {
            address signer = signers.at(i);
            exp.isActiveParticipant[signer] = true;
        }
        emit RecurringProposed(expenseId, msg.sender, to, amount, token, frequency);
        approveRecurringExpense(expenseId);
        return expenseId;
    }

    function approveRecurringExpense(uint256 expenseId) public recurringExists(expenseId) {
        RecurringExpense storage exp = recurringExpenses[expenseId];
        require(exp.active, "Not active");
        require(exp.isActiveParticipant[msg.sender] || msg.sender == address(this), "Not a participant");
        require(!exp.approvedBy[msg.sender], "Already approved");
        exp.approvedBy[msg.sender] = true;
        exp.approvals += 1;
    }

    function executeRecurringExpense(uint256 expenseId) external recurringExists(expenseId) nonReentrant {
        RecurringExpense storage exp = recurringExpenses[expenseId];
        require(exp.active, "Expense not active");
        require(block.timestamp >= exp.nextDue, "Not due yet");
        uint256 currThreshold = 0;
        for (uint256 i = 0; i < signers.length(); i++) {
            address signer = signers.at(i);
            if (exp.isActiveParticipant[signer]) currThreshold++;
        }
        require(currThreshold > 0, "No active participants");
        require(exp.approvals >= currThreshold, "Not enough active approvals");
        exp.nextDue = block.timestamp + exp.frequency;
        if (exp.token == address(0)) {
            (bool success, ) = exp.to.call{value: exp.amount}("");
            require(success, "ETH send failed");
        } else {
            IERC20(exp.token).safeTransfer(exp.to, exp.amount);
        }
    }

    function cancelRecurringExpense(uint256 expenseId) external onlyAdmin recurringExists(expenseId) {
        recurringExpenses[expenseId].active = false;
        emit RecurringCanceled(expenseId, msg.sender);
    }

    function optOutOfRecurring(uint256 expenseId) external recurringExists(expenseId) {
        RecurringExpense storage exp = recurringExpenses[expenseId];
        require(exp.isActiveParticipant[msg.sender], "Not active");
        exp.isActiveParticipant[msg.sender] = false;
        emit RecurringOptedOut(expenseId, msg.sender);
    }

    function optInToRecurring(uint256 expenseId) external recurringExists(expenseId) {
        RecurringExpense storage exp = recurringExpenses[expenseId];
        require(!exp.isActiveParticipant[msg.sender], "Already active");
        exp.isActiveParticipant[msg.sender] = true;
        emit RecurringOptedIn(expenseId, msg.sender);
    }

    function getSigners() external view returns (address[] memory sigs) {
        sigs = new address[](signers.length());
        for (uint i = 0; i < signers.length(); i++) {
            sigs[i] = signers.at(i);
        }
    }

    function getThreshold() external view returns (uint256) {
        return threshold;
    }

    function getTransaction(uint256 id) external view txExists(id) returns (
        TxType, address, uint256, address, bytes memory, bool, uint256
    ) {
        Transaction storage txn = transactions[id];
        return (txn.txType, txn.to, txn.amount, txn.token, txn.data, txn.executed, txn.approvals);
    }

    function isApproved(uint256 id, address signer_) external view txExists(id) returns (bool) {
        return transactions[id].approvedBy[signer_];
    }

    function isActiveParticipant(uint256 expenseId, address user) external view recurringExists(expenseId) returns (bool) {
        return recurringExpenses[expenseId].isActiveParticipant[user];
    }

    receive() external payable {}
}