// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title 身分註冊表（ERC-3643 IdentityRegistry 的最小實作，合併 ClaimTopicsRegistry 與 TrustedIssuersRegistry）
/// @notice 位址 → ME ID（雜湊）＋ 聲明（claim）。聲明主題 1＝ME ID KYC 等級；主題 2＝專業投資人資格。
///         多家發行方共用同一份註冊表（對應「ME ID 一次驗證、各機構共用」）。
///   v4 ME 原生閘門（relayDidInfo）：中繼只能照 ME 鏈上 /metaearth/did/didInfo 與 /cosmos/auth/v1beta1/accounts 的回傳，
///   寫入 kycLevel、狀態、sub_account、主帳戶與主帳戶公鑰型別，並記下查詢當時的 ME 區塊高度。
///   收股錢包由合約依規則 2b 算出，不收中繼另填的錢包：
///     1. 有 sub_account → 用 sub_account（同一把私鑰的 ethsecp256k1 位址，bech32 解碼後的 20 bytes 就是 EVM 位址）。
///     2. 沒有 sub_account、主帳戶鏈上公鑰是 ethsecp256k1（Keccak 型）→ 主帳戶的 20 bytes 就是 EVM 位址，直接用。
///     3. 主帳戶公鑰還沒上鏈（沒送過交易）→ 主帳戶自己送一筆 EVM 交易 proveMainAccount 自證後才用。
///     其餘（Cosmos secp256k1 主帳戶、沒有子帳戶）→ 沒有錢包。Cosmos 型位址是 RIPEMD160(SHA256(公鑰))，
///     沒有對應的 EVM 私鑰，股份撥過去會永遠動不了，所以「證明不了就不撥」。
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
        address mainAccount; // DidInfo.address（主帳戶 me1…）的 20 bytes
        uint8 mainKeyType; // 主帳戶鏈上公鑰型別：0 未登記（pub_key null）｜1 Cosmos secp256k1｜2 ethsecp256k1
        address wallet; // 收股錢包（合約依規則算，0＝沒有）
        uint8 walletSource; // 0 無｜1 sub_account｜2 主帳戶且鏈上公鑰為 ethsecp256k1｜3 主帳戶自己送 EVM 交易自證
    }

    uint8 public constant KEY_UNKNOWN = 0;
    uint8 public constant KEY_COSMOS = 1;
    uint8 public constant KEY_ETH = 2;
    uint8 public constant SRC_NONE = 0;
    uint8 public constant SRC_SUB_ACCOUNT = 1;
    uint8 public constant SRC_MAIN_ETH_KEY = 2;
    uint8 public constant SRC_MAIN_PROVEN = 3;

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
    event MeDidInfoRelayed(
        bytes32 indexed did,
        uint8 kycLevel,
        bool active,
        address indexed subAccount,
        address mainAccount,
        uint8 mainKeyType,
        address indexed wallet,
        uint8 walletSource,
        uint64 meHeight,
        address relayer
    );
    event MainAccountProven(bytes32 indexed did, address indexed mainAccount, uint8 kycLevel);
    event CustodianSet(address indexed wallet, bool enabled);

    error NotOwner();
    error NotAgent();
    error NotTrustedIssuer();
    error NotRegistered();
    error ManualIdentityDisabled();
    error StaleMeHeight();
    error WalletTaken();
    error InconsistentDidInfo();
    error NotMainAccount();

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

    /// ME 原生閘門：中繼（主題 1 的信任發行方）照 ME 鏈上 DidInfo＋主帳戶 auth 帳戶寫入。收股錢包由合約算（見合約說明），不另收錢包參數。
    /// meHeight 必須比上一次大（不能用舊查詢覆蓋新狀態）。錢包已被別的 ME ID 綁走時拒絕。
    /// mainKeyType：0 主帳戶公鑰未上鏈｜1 /cosmos.crypto.secp256k1.PubKey｜2 /ethermint.crypto.v1.ethsecp256k1.PubKey（中繼須驗過公鑰推得出主帳戶位址）。
    function relayDidInfo(
        bytes32 did,
        uint8 kycLevel,
        bool active,
        address subAccount,
        address mainAccount,
        uint8 mainKeyType,
        uint64 meHeight
    ) external {
        if (!isTrustedIssuer[TOPIC_KYC_LEVEL][msg.sender]) revert NotTrustedIssuer();
        MeDid memory prev = meDid[did];
        if (meHeight <= prev.meHeight) revert StaleMeHeight();
        // 鏈規則（me-hub x/kyc 錯誤 108）：Keccak（ethsecp256k1）主帳戶建不了子帳戶，兩者同時出現代表中繼讀錯
        if (mainKeyType > KEY_ETH || (subAccount != address(0) && mainKeyType == KEY_ETH)) revert InconsistentDidInfo();

        (address w, uint8 src) = _walletRule(prev, subAccount, mainAccount, mainKeyType);
        if (w != address(0) && _ids[w].exists && _ids[w].did != did) revert WalletTaken();
        if (prev.wallet != address(0) && prev.wallet != w) _unbind(prev.wallet, did);

        uint8 lvl = active ? kycLevel : 0;
        meDid[did] = MeDid(lvl, active, subAccount, meHeight, mainAccount, mainKeyType, w, src);
        if (w != address(0)) _bind(w, did, lvl);
        emit MeDidInfoRelayed(did, lvl, active, subAccount, mainAccount, mainKeyType, w, src, meHeight, msg.sender);
    }

    /// 規則 2b：有子帳戶用子帳戶；否則主帳戶鏈上公鑰是 ethsecp256k1 用主帳戶；否則先前已自證且主帳戶沒變就保留；其餘沒有錢包
    function _walletRule(MeDid memory prev, address subAccount, address mainAccount, uint8 mainKeyType)
        internal
        pure
        returns (address, uint8)
    {
        if (subAccount != address(0)) return (subAccount, SRC_SUB_ACCOUNT);
        if (mainKeyType == KEY_ETH && mainAccount != address(0)) return (mainAccount, SRC_MAIN_ETH_KEY);
        if (prev.walletSource == SRC_MAIN_PROVEN && mainAccount != address(0) && prev.mainAccount == mainAccount) {
            return (mainAccount, SRC_MAIN_PROVEN);
        }
        return (address(0), SRC_NONE);
    }

    /// 主帳戶自證：主帳戶公鑰還沒上鏈（鏈上看不出型別）時，由主帳戶自己送一筆 EVM 交易呼叫。
    /// 理由：EVM 交易的寄件位址是簽章公鑰的 Keccak 位址，送得出這筆交易就證明主帳戶是 Keccak 型、而且有人持有它的私鑰；
    /// Cosmos 型主帳戶的位址是 RIPEMD160(SHA256(公鑰))，找不到能讓 Keccak 位址等於它的私鑰，做不到這一步。
    /// 只限：msg.sender＝該 ME ID 的主帳戶、沒有子帳戶（有子帳戶就用子帳戶）、DID 為 ACTIVE。
    function proveMainAccount(bytes32 did) external {
        MeDid storage m = meDid[did];
        if (m.mainAccount == address(0) || msg.sender != m.mainAccount || m.subAccount != address(0) || !m.active) {
            revert NotMainAccount();
        }
        if (_ids[msg.sender].exists && _ids[msg.sender].did != did) revert WalletTaken();
        if (m.wallet != address(0) && m.wallet != msg.sender) _unbind(m.wallet, did);
        m.wallet = msg.sender;
        m.walletSource = SRC_MAIN_PROVEN;
        _bind(msg.sender, did, m.kycLevel);
        emit MainAccountProven(did, msg.sender, m.kycLevel);
    }

    /// ME ID 雜湊 → 收股錢包與來源（0 無｜1 sub_account｜2 主帳戶 ethsecp256k1｜3 主帳戶自證）
    function walletOf(bytes32 did) external view returns (address wallet, uint8 source) {
        MeDid storage m = meDid[did];
        return (m.wallet, m.walletSource);
    }

    function _bind(address w, bytes32 did, uint8 lvl) internal {
        _ids[w] = Identity(did, 0, true);
        claim[w][TOPIC_KYC_LEVEL] = lvl;
        emit IdentityRegistered(w, did, 0);
        emit ClaimSet(w, TOPIC_KYC_LEVEL, lvl, msg.sender);
    }

    function _unbind(address w, bytes32 did) internal {
        emit IdentityRemoved(w, did);
        delete _ids[w];
        claim[w][TOPIC_KYC_LEVEL] = 0;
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
