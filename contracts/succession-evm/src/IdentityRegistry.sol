// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title 身分註冊表（ERC-3643 IdentityRegistry 的最小實作，合併 ClaimTopicsRegistry 與 TrustedIssuersRegistry）
/// @notice 位址 → ME ID（雜湊）＋ 聲明（claim）。聲明主題 1＝ME ID KYC 等級；主題 2＝專業投資人資格。
///         多家發行方共用同一份註冊表（對應「ME ID 一次驗證、各機構共用」）。
///   v4 ME 原生閘門（relayDidInfo）：中繼只能照 ME 鏈上 /metaearth/did/didInfo 的回傳寫入 kycLevel、狀態與 sub_account，
///   並記下查詢當時的 ME 區塊高度；能收股的錢包「就是」該 ME ID 的 sub_account（不收中繼另填的錢包）。
///   sub_account 是同一把私鑰的 ethsecp256k1 位址（me-hub x/kyc msg_server_sub_account.go），bech32 解碼後的 20 bytes 就是 EVM 位址。
///   manualIdentityAllowed＝false 的註冊表只接受 relayDidInfo（正式路徑）；＝true 只給沒有真 ME ID 的示範角色用，結果要標「模擬」。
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

    /// false＝只接受 ME 鏈上 DidInfo 中繼（registerIdentity 與主題 1 手動寫入一律擋）
    bool public immutable manualIdentityAllowed;

    struct MeDid {
        uint8 kycLevel; // KYC_LEVEL_TWO→2、KYC_LEVEL_ONE→1、其他→0；狀態不是 ACTIVE 時寫 0
        bool active;
        address subAccount; // 0＝該 ME ID 沒有子帳戶
        uint64 meHeight; // 中繼查詢時 ME 鏈的區塊高度（REST 回應標頭 x-cosmos-block-height）
    }

    /// ME ID 雜湊 → 最近一次中繼的 DidInfo
    mapping(bytes32 => MeDid) public meDid;
    /// 系統託管帳戶（過戶模組本身），不是自然人、沒有 ME ID
    mapping(address => bool) public isCustodian;

    event AgentSet(address indexed agent, bool enabled);
    event IdentityRegistered(address indexed wallet, bytes32 indexed did, uint16 country);
    event IdentityRemoved(address indexed wallet, bytes32 indexed did);
    event ClaimSet(address indexed wallet, uint256 indexed topic, uint256 value, address indexed issuer);
    event TrustedIssuerSet(uint256 indexed topic, address indexed issuer, bool trusted);
    event RequiredTopicSet(uint256 indexed topic, uint256 minValue);
    event MeDidInfoRelayed(bytes32 indexed did, uint8 kycLevel, bool active, address indexed subAccount, uint64 meHeight, address relayer);
    event CustodianSet(address indexed wallet, bool enabled);

    error NotOwner();
    error NotAgent();
    error NotTrustedIssuer();
    error NotRegistered();
    error ManualIdentityDisabled();
    error StaleMeHeight();
    error SubAccountTaken();

    constructor(bool manualIdentityAllowed_) {
        owner = msg.sender;
        manualIdentityAllowed = manualIdentityAllowed_;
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

    /// 系統託管帳戶（過戶模組）：只有註冊表 owner 能設
    function setCustodian(address wallet, bool enabled) external onlyOwner {
        isCustodian[wallet] = enabled;
        emit CustodianSet(wallet, enabled);
    }

    /// ME 原生閘門：中繼（主題 1 的信任發行方）照 ME 鏈上 DidInfo 寫入。錢包＝sub_account，不另收錢包參數。
    /// meHeight 必須比上一次大（不能用舊查詢覆蓋新狀態）。sub_account 已被別的 ME ID 綁走時拒絕。
    function relayDidInfo(bytes32 did, uint8 kycLevel, bool active, address subAccount, uint64 meHeight) external {
        if (!isTrustedIssuer[TOPIC_KYC_LEVEL][msg.sender]) revert NotTrustedIssuer();
        MeDid storage m = meDid[did];
        if (meHeight <= m.meHeight) revert StaleMeHeight();
        if (subAccount != address(0) && _ids[subAccount].exists && _ids[subAccount].did != did) revert SubAccountTaken();
        if (m.subAccount != address(0) && m.subAccount != subAccount) {
            emit IdentityRemoved(m.subAccount, did);
            delete _ids[m.subAccount];
            claim[m.subAccount][TOPIC_KYC_LEVEL] = 0;
        }
        uint8 lvl = active ? kycLevel : 0;
        meDid[did] = MeDid(lvl, active, subAccount, meHeight);
        if (subAccount != address(0)) {
            _ids[subAccount] = Identity(did, 0, true);
            claim[subAccount][TOPIC_KYC_LEVEL] = lvl;
            emit IdentityRegistered(subAccount, did, 0);
            emit ClaimSet(subAccount, TOPIC_KYC_LEVEL, lvl, msg.sender);
        }
        emit MeDidInfoRelayed(did, lvl, active, subAccount, meHeight, msg.sender);
    }

    /// 手動登記（只限 manualIdentityAllowed 的示範註冊表）
    function registerIdentity(address wallet, bytes32 did, uint16 country) external {
        if (!manualIdentityAllowed) revert ManualIdentityDisabled();
        if (!isAgent[msg.sender]) revert NotAgent();
        _ids[wallet] = Identity(did, country, true);
        emit IdentityRegistered(wallet, did, country);
    }

    function deleteIdentity(address wallet) external {
        if (!manualIdentityAllowed) revert ManualIdentityDisabled();
        if (!isAgent[msg.sender]) revert NotAgent();
        emit IdentityRemoved(wallet, _ids[wallet].did);
        delete _ids[wallet];
    }

    /// 專業投資人認定機構寫入主題 2；主題 1（KYC 等級）在正式註冊表只能走 relayDidInfo
    function setClaim(address wallet, uint256 topic, uint256 value) external {
        if (topic == TOPIC_KYC_LEVEL && !manualIdentityAllowed) revert ManualIdentityDisabled();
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
        if (isCustodian[wallet]) return true;
        if (!_ids[wallet].exists) return false;
        for (uint256 i = 0; i < requiredTopics.length; i++) {
            uint256 t = requiredTopics[i];
            if (claim[wallet][t] < minValue[t]) return false;
        }
        return true;
    }
}
