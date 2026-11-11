// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title 身分註冊表（ERC-3643 IdentityRegistry 的最小實作，合併 ClaimTopicsRegistry 與 TrustedIssuersRegistry）
/// @notice 位址 → ME ID（雜湊）＋ 聲明（claim）。聲明主題 1＝ME ID KYC 等級，由 oracle 依 ME 鏈上 didInfo 寫入；
///         主題 2＝專業投資人資格。多家發行方共用同一份註冊表（對應「ME ID 一次驗證、各機構共用」）。
/// @dev 與 T-REX 的差異：T-REX 用 ONCHAINID 合約存聲明並驗簽；這裡把聲明直接存在註冊表、只收信任發行方寫入，
///      以縮小示範範圍（T-REX 每位投資人要一份 ONCHAINID 合約＋聲明簽章、另有工廠與代理合約，超出本次可投入時數）。
contract IdentityRegistry {
    uint256 public constant TOPIC_KYC_LEVEL = 1;
    uint256 public constant TOPIC_PROFESSIONAL = 2;

    struct Identity {
        bytes32 did; // ME ID 號碼的雜湊（不放明碼）
        uint16 country;
        bool exists;
    }

    address public owner;
    mapping(address => bool) public isAgent;
    mapping(address => Identity) private _ids;
    mapping(address => mapping(uint256 => uint256)) public claim;
    /// 主題 → 信任的聲明發行方
    mapping(uint256 => mapping(address => bool)) public isTrustedIssuer;
    /// 必要聲明主題與最低值（isVerified 用）；預設：KYC 等級 ≥ 2
    uint256[] public requiredTopics;
    mapping(uint256 => uint256) public minValue;

    event AgentSet(address indexed agent, bool enabled);
    event IdentityRegistered(address indexed wallet, bytes32 indexed did, uint16 country);
    event IdentityRemoved(address indexed wallet, bytes32 indexed did);
    event ClaimSet(address indexed wallet, uint256 indexed topic, uint256 value, address indexed issuer);
    event TrustedIssuerSet(uint256 indexed topic, address indexed issuer, bool trusted);
    event RequiredTopicSet(uint256 indexed topic, uint256 minValue);

    error NotOwner();
    error NotAgent();
    error NotTrustedIssuer();
    error NotRegistered();

    constructor() {
        owner = msg.sender;
        requiredTopics.push(TOPIC_KYC_LEVEL);
        minValue[TOPIC_KYC_LEVEL] = 2;
        emit RequiredTopicSet(TOPIC_KYC_LEVEL, 2);
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    function setAgent(address agent, bool enabled) external onlyOwner {
        isAgent[agent] = enabled;
        emit AgentSet(agent, enabled);
    }

    function setTrustedIssuer(uint256 topic, address issuer, bool trusted) external onlyOwner {
        isTrustedIssuer[topic][issuer] = trusted;
        emit TrustedIssuerSet(topic, issuer, trusted);
    }

    function setMinValue(uint256 topic, uint256 value) external onlyOwner {
        minValue[topic] = value;
        emit RequiredTopicSet(topic, value);
    }

    function registerIdentity(address wallet, bytes32 did, uint16 country) external {
        if (!isAgent[msg.sender]) revert NotAgent();
        _ids[wallet] = Identity(did, country, true);
        emit IdentityRegistered(wallet, did, country);
    }

    function deleteIdentity(address wallet) external {
        if (!isAgent[msg.sender]) revert NotAgent();
        emit IdentityRemoved(wallet, _ids[wallet].did);
        delete _ids[wallet];
    }

    /// oracle（ME ID KYC 等級）或專業投資人認定機構寫入
    function setClaim(address wallet, uint256 topic, uint256 value) external {
        if (!isTrustedIssuer[topic][msg.sender]) revert NotTrustedIssuer();
        if (!_ids[wallet].exists) revert NotRegistered();
        claim[wallet][topic] = value;
        emit ClaimSet(wallet, topic, value, msg.sender);
    }

    function contains(address wallet) external view returns (bool) {
        return _ids[wallet].exists;
    }

    function identity(address wallet) external view returns (bytes32) {
        return _ids[wallet].did;
    }

    function investorCountry(address wallet) external view returns (uint16) {
        return _ids[wallet].country;
    }

    /// ERC-3643：收款方必須 isVerified 才能收代幣（含 forcedTransfer）
    function isVerified(address wallet) public view returns (bool) {
        if (!_ids[wallet].exists) return false;
        for (uint256 i = 0; i < requiredTopics.length; i++) {
            uint256 t = requiredTopics[i];
            if (claim[wallet][t] < minValue[t]) return false;
        }
        return true;
    }
}
