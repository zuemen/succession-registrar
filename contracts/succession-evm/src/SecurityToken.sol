// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IdentityRegistry} from "./IdentityRegistry.sol";
import {Compliance} from "./Compliance.sol";

/// 繼承過戶模組對代幣公開的唯一查詢：這個持有人的股份是否在繼承程序中鎖住
interface ISuccessionLock {
    function isLocked(address token, address holder) external view returns (bool);
}

/// @title 示範證券型代幣（ERC-3643 Token 介面的最小可用實作）
/// @notice 有 ERC-3643 的 agent 角色、凍結地址、部分凍結、暫停、forcedTransfer；收款方一律要在身分註冊表 isVerified。
/// @dev 自寫最小版而不部署完整 T-REX：T-REX 一套要 ONCHAINID、工廠、代理合約，超出本次時數；
///      函式名稱與語意對齊 EIP-3643 原文（forcedTransfer 不跑合規、只要求收款方已驗證）。
///      繼承鎖（與 EIP-3643 的差異）：設了 successionModule 之後，被繼承人地址與模組代管的股份（共有帳、託管）
///      在案件 Opened／Planned／HeldInCommon 期間只有模組自己能動——發行公司就算把自己加回 agent、解凍地址，
///      forcedTransfer 或一般轉讓都會 revert SuccessionLocked。successionModule 只能設一次，模組也不能被移除 agent。
///      沒設 successionModule 的代幣行為與原本完全相同（對照組：agent 一筆 forcedTransfer 就能單方過戶）。
contract SecurityToken {
    string public name;
    string public symbol;
    uint8 public constant decimals = 0; // 一股一單位
    uint256 public totalSupply;

    address public owner; // 發行公司
    IdentityRegistry public identityRegistry;
    Compliance public compliance;
    bool public paused;
    /// 繼承過戶模組（只能設一次；0＝未設，代幣行為照 EIP-3643 原樣）
    address public successionModule;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => bool) public isAgent;
    mapping(address => bool) public isFrozen;
    mapping(address => uint256) public getFrozenTokens;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event AgentAdded(address indexed agent);
    event AgentRemoved(address indexed agent);
    event AddressFrozen(address indexed userAddress, bool indexed isFrozen, address indexed by);
    event TokensFrozen(address indexed userAddress, uint256 amount);
    event TokensUnfrozen(address indexed userAddress, uint256 amount);
    event Paused(address by);
    event Unpaused(address by);
    event SuccessionModuleSet(address indexed module);

    error NotOwner();
    error NotAgent();
    error IsPaused();
    error Frozen();
    error NotVerified();
    error NotCompliant();
    error Insufficient();
    error SuccessionLocked();
    error SuccessionModuleAlreadySet();
    error CannotRemoveSuccessionModule();

    constructor(string memory name_, string memory symbol_, IdentityRegistry registry_, Compliance compliance_) {
        name = name_;
        symbol = symbol_;
        owner = msg.sender;
        identityRegistry = registry_;
        compliance = compliance_;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyAgent() {
        if (!isAgent[msg.sender]) revert NotAgent();
        _;
    }

    function addAgent(address a) external onlyOwner {
        isAgent[a] = true;
        emit AgentAdded(a);
    }

    /// 設定繼承過戶模組（只能設一次，之後不能改）；同時讓模組成為 agent。
    function setSuccessionModule(address m) external onlyOwner {
        if (successionModule != address(0)) revert SuccessionModuleAlreadySet();
        if (m == address(0)) revert NotAgent();
        successionModule = m;
        isAgent[m] = true;
        emit SuccessionModuleSet(m);
        emit AgentAdded(m);
    }

    function removeAgent(address a) external onlyOwner {
        if (a != address(0) && a == successionModule) revert CannotRemoveSuccessionModule();
        isAgent[a] = false;
        emit AgentRemoved(a);
    }

    function pause() external onlyAgent {
        paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyAgent {
        paused = false;
        emit Unpaused(msg.sender);
    }

    function setAddressFrozen(address user, bool freeze) external onlyAgent {
        isFrozen[user] = freeze;
        emit AddressFrozen(user, freeze, msg.sender);
    }

    function freezePartialTokens(address user, uint256 amount) external onlyAgent {
        if (balanceOf[user] < getFrozenTokens[user] + amount) revert Insufficient();
        getFrozenTokens[user] += amount;
        emit TokensFrozen(user, amount);
    }

    function unfreezePartialTokens(address user, uint256 amount) external onlyAgent {
        if (getFrozenTokens[user] < amount) revert Insufficient();
        getFrozenTokens[user] -= amount;
        emit TokensUnfrozen(user, amount);
    }

    function mint(address to, uint256 amount) external onlyAgent {
        if (!identityRegistry.isVerified(to)) revert NotVerified();
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    // ---- 一般轉讓：暫停、凍結、身分、合規全部要過 ----

    function transfer(address to, uint256 amount) external returns (bool) {
        _checkedTransfer(msg.sender, to, amount);
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        if (a < amount) revert Insufficient();
        if (a != type(uint256).max) allowance[from][msg.sender] = a - amount;
        _checkedTransfer(from, to, amount);
        return true;
    }

    function _checkedTransfer(address from, address to, uint256 amount) internal {
        if (paused) revert IsPaused();
        if (isFrozen[from] || isFrozen[to]) revert Frozen();
        _checkSuccessionLock(from); // 凍結之外再一道：發行公司解凍被繼承人地址也轉不出
        if (balanceOf[from] - getFrozenTokens[from] < amount) revert Insufficient();
        if (!identityRegistry.isVerified(to)) revert NotVerified();
        if (!compliance.canTransfer(from, to, amount)) revert NotCompliant();
        _move(from, to, amount);
    }

    // ---- ERC-3643 forcedTransfer：只限 agent，不檢查凍結地址與合規規則，只要求收款方已驗證 ----

    function forcedTransfer(address from, address to, uint256 amount) external onlyAgent returns (bool) {
        _checkSuccessionLock(from);
        if (balanceOf[from] < amount) revert Insufficient();
        uint256 free = balanceOf[from] - getFrozenTokens[from];
        if (amount > free) {
            uint256 need = amount - free;
            getFrozenTokens[from] -= need;
            emit TokensUnfrozen(from, need);
        }
        if (!identityRegistry.isVerified(to)) revert NotVerified();
        _move(from, to, amount);
        return true;
    }

    /// 繼承鎖：已設模組、呼叫者不是模組、而且模組說 from 在繼承程序中 → 擋
    function _checkSuccessionLock(address from) internal view {
        address m = successionModule;
        if (m != address(0) && msg.sender != m && ISuccessionLock(m).isLocked(address(this), from)) {
            revert SuccessionLocked();
        }
    }

    function _move(address from, address to, uint256 amount) internal {
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }
}
