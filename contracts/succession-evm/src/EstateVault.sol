// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {CredentialAnchor} from "./CredentialAnchor.sol";
import {IdentityRegistry} from "./IdentityRegistry.sol";
import {SecurityToken} from "./SecurityToken.sol";
import {SuccessionModule} from "./SuccessionModule.sol";

interface IERC20Min {
    function balanceOf(address) external view returns (uint256);
    function allowance(address, address) external view returns (uint256);
}

interface IERC721Min {
    function ownerOf(uint256) external view returns (address);
    function getApproved(uint256) external view returns (address);
    function isApprovedForAll(address, address) external view returns (bool);
    function transferFrom(address, address, uint256) external;
}

/// @title 整份遺產金庫 EstateVault（W-C／W-D 合約部分）
/// @notice 「一份遺產、所有資產，少一人簽，一樣都不動。」
///   股份（ERC-3643）照舊由 SuccessionModule 的共有帳處理；本金庫收同一位被繼承人的其他鏈上資產：
///   原生 MEC、ERC-20、ERC-721。資產進金庫後只有四條出路，沒有任何管理者提領路徑（本合約沒有 owner／admin）：
///   1. 生前撤回（withdraw*）：只有設定者本人、而且「未鎖定」時。
///   2. 分割撥付（distribute）：只在綁定案件於模組裡已分割（Executed）之後；MEC 與 ERC-20 依模組裡全體簽過（或法院裁判書綁定）的
///      同一份份數 bps 撥付；NFT 依「NFT 歸屬表」撥付，歸屬表另有每位繼承人的 EIP-712 同意（或法院裁判書）。
///   3. 撤件退回（refund）：綁定的案件在模組裡被撤件（Cancelled），而且死亡證明錨點已失效、也沒有新案件 → 全部退回設定者本人地址。
///   4. 託管領回（claimEscrow）：分割時資格不足（沒有可驗證錢包）的份額進託管，由「該 ME ID 目前綁定的錢包」領回（重用註冊表）。
///
///   鎖定（isLocked）＝死亡證明錨點有效（lockOnDeath 或綁定案件時記下）或模組裡該被繼承人有進行中的案件。動態計算：
///   死亡錨點被發行方撤銷（例如誤報死亡）而且沒有進行中的案件時自動解鎖，本人可撤回。
///
///   撤件退給誰：退回設定者本人地址（＝資產原本的所有人）。理由：金庫從頭到尾沒有改變過所有權，只在分割時依全體同意改變；
///   案件撤銷代表改變所有權的依據不存在，回到原狀最中性，與模組撤件時「股份留在被繼承人地址、只解凍」一致。
///   但只要死亡錨點仍有效就不退：把資產退到確定死亡者的地址等於交給「持有他私鑰的人」，所以留在金庫等重新受理的案件綁定。
///
///   NFT 為什麼另簽：模組的 PartitionConsent 只涵蓋 planHash＝keccak256(heirDids, bps, wallets)，沒有欄位可放 NFT 歸屬，
///   不改模組（位元組碼已 22,229／24,576、而且已部署給前端用）就只能在金庫另簽一份：EstateConsent 的 allocationHash
///   綁定案號、模組提案序號、模組 planHash、NFT 清單與每一枚的歸屬，任何一項變了舊簽章全部作廢。
///   金庫裡沒有 NFT 時，不需要第二份簽章（MEC／ERC-20 照模組那份 bps，模組那份已經是全體同意）。
contract EstateVault {
    struct Nft {
        address token;
        uint256 id;
    }

    struct Plan {
        address owner; // 設定者＝被繼承人本人
        address token; // 模組案件的證券型代幣（案件以「代幣＋被繼承人」為鍵）
        bytes32 ownerDid; // 設定者的 ME ID 雜湊（註冊表讀出；沒有時 0，綁定時再讀）
        uint8 status; // 1 有效｜2 已分割撥付｜3 已退回
        uint256 caseId; // 綁定的模組案號（0＝尚未綁定）
        bytes32 deathVc; // 死亡證明錨點（lockOnDeath 或綁定案件時記下）
        uint256 mec; // 未分配 MEC（wei，GRANULARITY 的倍數）
        address[] erc20s; // 登記過的 ERC-20（存入或授權）
        Nft[] nfts; // 金庫持有的 NFT
        bytes32[] heirHints; // 生前填的繼承人 ME ID 雜湊（僅供比對與顯示；法定繼承人以繼承系統表為準）
    }

    struct Allocation {
        uint32 proposalNonce;
        bytes32 planHash;
        bytes32 hash; // allocationHash；0＝未設
        uint8[] heirIdx; // nfts[k] 歸 heirIdx[k]
    }

    uint256 public constant GRANULARITY = 1e10; // 與模組相同：ME EVM 原生幣最小可轉單位
    uint256 public constant MAX_ERC20 = 8;
    uint256 public constant MAX_NFT = 16;
    uint8 private constant ACTIVE = 1;
    uint8 private constant DISTRIBUTED = 2;
    uint8 private constant REFUNDED = 3;
    bytes32 public constant ESTATE_CONSENT_TYPEHASH =
        keccak256("EstateConsent(uint256 planId,uint256 caseId,bytes32 heirDid,bytes32 allocationHash)");
    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    uint256 private constant SECP256K1_HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    SuccessionModule public immutable module;
    CredentialAnchor public immutable anchors;

    uint256 public planCount;
    mapping(uint256 => Plan) private _plans;
    mapping(address => mapping(address => uint256)) public planOf; // 設定者 → 代幣 → 有效計畫
    mapping(uint256 => mapping(address => uint256)) public erc20Of; // 計畫 → ERC-20 → 未分配數量
    mapping(uint256 => Allocation) private _alloc;
    mapping(bytes32 => mapping(uint256 => bool)) public estateConsented; // allocationHash → 繼承人序號
    mapping(bytes32 => uint256) public estateConsentCount;

    // 託管（資格不足的繼承人）：計畫 → ME ID → …
    mapping(uint256 => mapping(bytes32 => uint256)) public escrowMec;
    mapping(uint256 => mapping(bytes32 => mapping(address => uint256))) public escrowErc20;
    mapping(uint256 => mapping(bytes32 => uint256[])) private _escrowNft; // plan.nfts 的索引
    // 撥付失敗（收款方拒收）→ 待領
    mapping(address => uint256) public unpaidMec;
    mapping(address => mapping(address => uint256)) public unpaidErc20;

    // 全域帳：不變量 address(this).balance == mecHeld、balanceOf(this) == erc20Held[t]
    uint256 public mecHeld;
    mapping(address => uint256) public erc20Held;
    uint256 private _lock = 1;

    event PlanSet(uint256 indexed planId, address indexed owner, address indexed token, bytes32 ownerDid, bytes32[] heirHints);
    /// kind：0 MEC｜1 ERC-20｜2 ERC-721；amountOrId：MEC／ERC-20 是數量，NFT 是 tokenId
    event Deposited(uint256 indexed planId, uint8 kind, address asset, uint256 amountOrId, address from);
    event Withdrawn(uint256 indexed planId, uint8 kind, address asset, uint256 amountOrId);
    event Locked(uint256 indexed planId, bytes32 deathVc);
    event CaseBound(uint256 indexed planId, uint256 indexed caseId, bytes32 deathVc);
    event NftAllocationSet(uint256 indexed planId, uint256 indexed caseId, uint32 proposalNonce, bytes32 allocationHash, uint8[] heirIdx);
    event EstateConsentGiven(uint256 indexed planId, bytes32 indexed allocationHash, bytes32 indexed heirDid, address signer);
    event Distributed(
        uint256 indexed planId, uint256 indexed caseId, bytes32 indexed heirDid, address wallet, uint8 kind, address asset, uint256 amountOrId
    );
    event DistributionDone(uint256 indexed planId, uint256 indexed caseId, uint256 mec, uint256 erc20Kinds, uint256 nfts, bool nftByCourt);
    event Escrowed(uint256 indexed planId, bytes32 indexed heirDid, uint8 kind, address asset, uint256 amountOrId);
    event Claimed(uint256 indexed planId, bytes32 indexed heirDid, address wallet, uint8 kind, address asset, uint256 amountOrId);
    event Unpaid(address indexed wallet, uint8 kind, address asset, uint256 amount);
    event Refunded(uint256 indexed planId, address indexed owner, uint8 kind, address asset, uint256 amountOrId);

    error Reentrancy();
    error NotOwner();
    error BadToken();
    error PlanExists();
    error BadPlan();
    error IsLocked();
    error NotLocked();
    error NotGranular();
    error TooMany();
    error TransferFailed();
    error InvalidDeath();
    error NoCase();
    error WrongCaseStatus();
    error NotOperator();
    error BadAllocation();
    error BadSignature();
    error AlreadyConsented();
    error ConsentsIncomplete(uint256 have, uint256 need);
    error NothingToClaim();
    error NotHeirWallet();

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(SuccessionModule module_) {
        module = module_;
        anchors = module_.anchors();
    }

    // ================= 生前設定（設定者本人的錢包） =================

    /// 用自己的錢包建立遺產計畫：token＝自己持股、已綁定本模組的證券型代幣（案件以它為鍵）；heirHints 可空。
    function setupPlan(address token, bytes32[] calldata heirHints) external returns (uint256 planId) {
        if (SecurityToken(token).successionModule() != address(module)) revert BadToken();
        if (planOf[msg.sender][token] != 0) revert PlanExists();
        if (heirHints.length > 32) revert TooMany();
        if (module.activeCase(token, msg.sender) != 0) revert IsLocked();
        planId = ++planCount;
        Plan storage p = _plans[planId];
        p.owner = msg.sender;
        p.token = token;
        p.ownerDid = _registry(p).identity(msg.sender);
        p.status = ACTIVE;
        p.heirHints = heirHints;
        planOf[msg.sender][token] = planId;
        emit PlanSet(planId, msg.sender, token, p.ownerDid, heirHints);
    }

    function depositMEC(uint256 planId) external payable nonReentrant {
        Plan storage p = _ownerUnlocked(planId);
        if (msg.value == 0 || msg.value % GRANULARITY != 0) revert NotGranular();
        p.mec += msg.value;
        mecHeld += msg.value;
        emit Deposited(planId, 0, address(0), msg.value, msg.sender);
    }

    /// 存入 ERC-20（先 approve 本金庫）。以餘額差入帳（手續費型代幣也帳實相符）。
    function depositERC20(uint256 planId, address t, uint256 amount) external nonReentrant {
        Plan storage p = _ownerUnlocked(planId);
        _addErc20(p, t);
        uint256 got = _pull20(t, msg.sender, amount);
        if (got == 0) revert TransferFailed();
        erc20Of[planId][t] += got;
        erc20Held[t] += got;
        emit Deposited(planId, 1, t, got, msg.sender);
    }

    /// 存入 NFT（先 approve 本金庫）。NFT 不可分割，分割時依 NFT 歸屬表整枚撥給一位繼承人。
    function depositNFT(uint256 planId, address t, uint256 id) external nonReentrant {
        Plan storage p = _ownerUnlocked(planId);
        if (p.nfts.length >= MAX_NFT) revert TooMany();
        IERC721Min(t).transferFrom(msg.sender, address(this), id);
        if (IERC721Min(t).ownerOf(id) != address(this)) revert TransferFailed();
        p.nfts.push(Nft(t, id));
        emit Deposited(planId, 2, t, id, msg.sender);
    }

    /// 只授權不存入（ERC-20）：資產留在本人錢包（生前照常使用），鎖定後任何人可 collect 把仍在本人錢包、仍授權的部分拉進金庫。
    /// NFT 只支援存入（授權式 NFT 拉取為了位元組碼上限沒做）。
    function registerERC20Approval(uint256 planId, address t) external {
        _addErc20(_ownerUnlocked(planId), t);
    }

    /// 生前撤回（本人、未鎖定）。kind 0 MEC（amountOrId＝wei）｜1 ERC-20｜2 NFT（amountOrId＝tokenId）
    function withdraw(uint256 planId, uint8 kind, address asset, uint256 amountOrId) external nonReentrant {
        Plan storage p = _ownerUnlocked(planId);
        if (kind == 0) {
            if (amountOrId > p.mec || amountOrId % GRANULARITY != 0) revert BadPlan();
            p.mec -= amountOrId;
            mecHeld -= amountOrId;
            (bool ok,) = msg.sender.call{value: amountOrId}("");
            if (!ok) revert TransferFailed();
        } else if (kind == 1) {
            if (amountOrId > erc20Of[planId][asset]) revert BadPlan();
            erc20Of[planId][asset] -= amountOrId;
            erc20Held[asset] -= amountOrId;
            if (!_send20(asset, msg.sender, amountOrId)) revert TransferFailed();
        } else {
            _removeNft(p, asset, amountOrId);
            IERC721Min(asset).transferFrom(address(this), msg.sender, amountOrId);
        }
        emit Withdrawn(planId, kind, asset, amountOrId);
    }

    // ================= 鎖定與綁定（任何人） =================

    /// 死亡證明錨點有效 → 記下並鎖定（不必等案件受理）。錨點日後被撤銷而且沒有進行中案件時自動解鎖。
    function lockOnDeath(uint256 planId, bytes32 deathVc) external {
        Plan storage p = _active(planId);
        bytes32 did = _ownerDid(p);
        (bool ok,) = anchors.isValid(deathVc, anchors.DEATH(), did);
        if (did == bytes32(0) || !ok) revert InvalidDeath();
        p.deathVc = deathVc;
        emit Locked(planId, deathVc);
    }

    /// 綁定模組裡該被繼承人目前的案件（同一個案號）。案件撤銷後可再綁新受理的案件。
    function bindCase(uint256 planId) public {
        Plan storage p = _active(planId);
        if (p.caseId != 0 && _caseStatus(p.caseId) != 5) revert WrongCaseStatus();
        uint256 id = module.activeCase(p.token, p.owner);
        if (id == 0) revert NoCase();
        SuccessionModule.Case memory c = module.getCase(id);
        _ownerDid(p);
        p.caseId = id;
        p.deathVc = c.deathVc;
        emit CaseBound(planId, id, c.deathVc);
    }

    /// 鎖定後把生前「只授權」的 ERC-20 拉進金庫（任何人可呼叫；拉不到的略過）。
    function collect(uint256 planId) external nonReentrant {
        Plan storage p = _active(planId);
        if (!isLocked(planId)) revert NotLocked();
        address o = p.owner;
        for (uint256 i = 0; i < p.erc20s.length; i++) {
            address t = p.erc20s[i];
            uint256 a = IERC20Min(t).allowance(o, address(this));
            uint256 b = IERC20Min(t).balanceOf(o);
            uint256 amt = a < b ? a : b;
            if (amt == 0) continue;
            uint256 got = _pull20(t, o, amt);
            if (got == 0) continue;
            erc20Of[planId][t] += got;
            erc20Held[t] += got;
            emit Deposited(planId, 1, t, got, o);
        }
    }

    // ================= NFT 歸屬表與逐人同意 =================

    /// 案件經辦（模組裡受理當時的經辦）登記 NFT 歸屬：nfts[k] 歸 heirIdx[k]。綁定模組目前的提案序號與 planHash；
    /// 模組換提案、NFT 清單變動或歸屬改變，allocationHash 都會變，舊的同意全部作廢。
    /// 模組已分割（Executed）後仍可登記（綁定最終提案），否則忘了登記的 NFT 會永遠卡住；撥付照樣要全體 EstateConsent 或法院裁判書。
    function setNftAllocation(uint256 planId, uint8[] calldata heirIdx) external {
        Plan storage p = _active(planId);
        if (p.caseId == 0) bindCase(planId);
        SuccessionModule.Case memory c = module.getCase(p.caseId);
        if (msg.sender != c.operator) revert NotOperator();
        if (c.status == SuccessionModule.Status.Cancelled) revert WrongCaseStatus();
        if (c.planHash == bytes32(0) || heirIdx.length != p.nfts.length) revert BadAllocation();
        for (uint256 k = 0; k < heirIdx.length; k++) {
            if (heirIdx[k] >= c.heirDids.length) revert BadAllocation();
        }
        Allocation storage a = _alloc[planId];
        a.proposalNonce = c.proposalNonce;
        a.planHash = c.planHash;
        a.heirIdx = heirIdx;
        a.hash = _allocHash(planId, p, a);
        emit NftAllocationSet(planId, p.caseId, c.proposalNonce, a.hash, heirIdx);
    }

    function domainSeparator() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256("HeirScanEstateVault"), keccak256("1"), block.chainid, address(this)));
    }

    function estateConsentDigest(uint256 planId, uint256 heirIdx) public view returns (bytes32) {
        Plan storage p = _plans[planId];
        bytes32 did = module.getCase(p.caseId).heirDids[heirIdx];
        bytes32 sh = keccak256(abi.encode(ESTATE_CONSENT_TYPEHASH, planId, p.caseId, did, _alloc[planId].hash));
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(), sh));
    }

    /// 任何人可代送；簽章人必須是模組案件裡該繼承人登記的錢包，而且註冊表裡這個錢包對應同一個 ME ID（與模組同規則）。
    function submitEstateConsent(uint256 planId, uint256 heirIdx, bytes calldata sig) external {
        Plan storage p = _active(planId);
        bytes32 h = _alloc[planId].hash;
        if (h == bytes32(0)) revert BadAllocation();
        SuccessionModule.Case memory c = module.getCase(p.caseId);
        if (heirIdx >= c.heirDids.length) revert BadSignature();
        if (estateConsented[h][heirIdx]) revert AlreadyConsented();
        address signer = _recover(estateConsentDigest(planId, heirIdx), sig);
        if (signer == address(0) || signer != c.wallets[heirIdx] || _registry(p).identity(signer) != c.heirDids[heirIdx]) {
            revert BadSignature();
        }
        estateConsented[h][heirIdx] = true;
        estateConsentCount[h] += 1;
        emit EstateConsentGiven(planId, h, c.heirDids[heirIdx], signer);
    }

    // ================= 分割撥付（任何人可呼叫，沒有裁量） =================

    /// 模組裡案件已分割（Executed）→ 一筆把金庫裡這份遺產全部分出：MEC、ERC-20 依模組的 bps（全體簽過的同一份），
    /// NFT 依歸屬表（全體 EstateConsent，或 nftCourtVc：法院裁判書錨點，內容＝sha256(abi.encode(planId, allocationHash))）。
    /// 少任何一人：模組不會進 Executed，或 NFT 同意不齊 → 整筆 revert，金庫一樣都不動。
    function distribute(uint256 planId, bytes32 nftCourtVc) external nonReentrant {
        Plan storage p = _active(planId);
        if (p.caseId == 0) bindCase(planId);
        SuccessionModule.Case memory c = module.getCase(p.caseId);
        if (c.status != SuccessionModule.Status.Executed) revert WrongCaseStatus();
        bool byCourt = _checkNfts(planId, p, c, nftCourtVc);
        p.status = DISTRIBUTED;
        planOf[p.owner][p.token] = 0;
        uint256 mec = p.mec;
        _payout(planId, p, c);
        emit DistributionDone(planId, p.caseId, mec, p.erc20s.length, p.nfts.length, byCourt);
    }

    function _checkNfts(uint256 planId, Plan storage p, SuccessionModule.Case memory c, bytes32 nftCourtVc)
        internal
        view
        returns (bool byCourt)
    {
        if (p.nfts.length == 0) return false;
        Allocation storage a = _alloc[planId];
        if (
            a.hash == bytes32(0) || a.proposalNonce != c.proposalNonce || a.planHash != c.planHash
                || a.heirIdx.length != p.nfts.length || a.hash != _allocHash(planId, p, a)
        ) revert BadAllocation();
        if (nftCourtVc != bytes32(0)) {
            (bool ok, bytes32 ch) = anchors.isValid(nftCourtVc, anchors.COURT_RULING(), c.deceasedDid);
            if (!ok || ch != sha256(abi.encode(planId, a.hash))) revert BadAllocation();
            return true;
        }
        uint256 have = estateConsentCount[a.hash];
        if (have != c.heirDids.length) revert ConsentsIncomplete(have, c.heirDids.length);
    }

    struct Split {
        uint256 den;
        uint256 last;
        bool[] ok;
    }

    /// 份數：與模組 _distribute 相同（份數 0 不拿；除不盡的餘數給最後一位份數不是 0 的人；MEC 每份先捨到 1e10 的倍數）
    function _payout(uint256 planId, Plan storage p, SuccessionModule.Case memory c) internal {
        uint256 n = c.heirDids.length;
        Split memory sp;
        sp.ok = new bool[](n);
        for (uint256 i = 0; i < n; i++) {
            if (c.bps[i] != 0) {
                sp.den += c.bps[i];
                sp.last = i;
            }
            sp.ok[i] = _eligible(p, c.wallets[i], c.heirDids[i]);
        }
        uint256 mec = p.mec;
        p.mec = 0;
        mecHeld -= mec;
        _splitMec(planId, c, sp, mec);
        for (uint256 j = 0; j < p.erc20s.length; j++) {
            address t = p.erc20s[j];
            uint256 amt = erc20Of[planId][t];
            if (amt == 0) continue;
            erc20Of[planId][t] = 0;
            erc20Held[t] -= amt;
            _splitErc20(planId, c, sp, t, amt);
        }
        Allocation storage a = _alloc[planId];
        for (uint256 k = 0; k < p.nfts.length; k++) {
            uint256 i = a.heirIdx[k];
            _giveNft(planId, c, sp.ok[i], i, k, p.nfts[k]);
        }
    }

    /// 案件撤銷（Cancelled）而且已不鎖定（死亡錨點失效、沒有新案件）→ 全部退回設定者本人地址。任何人可呼叫。
    function refund(uint256 planId) external nonReentrant {
        Plan storage p = _active(planId);
        if (p.caseId == 0 || _caseStatus(p.caseId) != 5) revert WrongCaseStatus();
        if (isLocked(planId)) revert IsLocked();
        p.status = REFUNDED;
        planOf[p.owner][p.token] = 0;
        address o = p.owner;
        uint256 mec = p.mec;
        if (mec > 0) {
            p.mec = 0;
            mecHeld -= mec;
            _sendMec(o, mec);
            emit Refunded(planId, o, 0, address(0), mec);
        }
        for (uint256 j = 0; j < p.erc20s.length; j++) {
            address t = p.erc20s[j];
            uint256 amt = erc20Of[planId][t];
            if (amt == 0) continue;
            erc20Of[planId][t] = 0;
            erc20Held[t] -= amt;
            _payErc20(o, t, amt);
            emit Refunded(planId, o, 1, t, amt);
        }
        for (uint256 k = 0; k < p.nfts.length; k++) {
            Nft memory x = p.nfts[k];
            IERC721Min(x.token).transferFrom(address(this), o, x.id);
            emit Refunded(planId, o, 2, x.token, x.id);
        }
        delete p.nfts;
    }

    // ================= 託管領回、待領 =================

    /// 由「該 ME ID 目前綁定的錢包」領回：註冊表 identity(msg.sender)＝heirDid 且 isVerified；
    /// 若註冊表有 ME 原生錢包（walletOf，規則 2b），還必須就是那個錢包。
    function claimEscrow(uint256 planId, bytes32 heirDid) external nonReentrant {
        Plan storage p = _plans[planId];
        if (p.status != DISTRIBUTED) revert NothingToClaim();
        IdentityRegistry r = _registry(p);
        (address bound,) = r.walletOf(heirDid);
        if (heirDid == bytes32(0) || r.identity(msg.sender) != heirDid || !r.isVerified(msg.sender)) revert NotHeirWallet();
        if (bound != address(0) && bound != msg.sender) revert NotHeirWallet();
        bool any;
        uint256 m = escrowMec[planId][heirDid];
        if (m > 0) {
            escrowMec[planId][heirDid] = 0;
            mecHeld -= m;
            any = true;
            emit Claimed(planId, heirDid, msg.sender, 0, address(0), m);
            _sendMec(msg.sender, m);
        }
        for (uint256 j = 0; j < p.erc20s.length; j++) {
            address t = p.erc20s[j];
            uint256 amt = escrowErc20[planId][heirDid][t];
            if (amt == 0) continue;
            escrowErc20[planId][heirDid][t] = 0;
            erc20Held[t] -= amt;
            any = true;
            emit Claimed(planId, heirDid, msg.sender, 1, t, amt);
            _payErc20(msg.sender, t, amt);
        }
        uint256[] memory ks = _escrowNft[planId][heirDid];
        delete _escrowNft[planId][heirDid];
        for (uint256 q = 0; q < ks.length; q++) {
            Nft memory x = p.nfts[ks[q]];
            any = true;
            emit Claimed(planId, heirDid, msg.sender, 2, x.token, x.id);
            IERC721Min(x.token).transferFrom(address(this), msg.sender, x.id);
        }
        if (!any) revert NothingToClaim();
    }

    /// 撥付時收款方拒收的 MEC（asset＝0）或 ERC-20，自己來領
    function withdrawUnpaid(address asset) external nonReentrant {
        uint256 amt;
        if (asset == address(0)) {
            amt = unpaidMec[msg.sender];
            if (amt == 0) revert NothingToClaim();
            unpaidMec[msg.sender] = 0;
            mecHeld -= amt;
            (bool ok,) = msg.sender.call{value: amt}("");
            if (!ok) revert TransferFailed();
        } else {
            amt = unpaidErc20[msg.sender][asset];
            if (amt == 0) revert NothingToClaim();
            unpaidErc20[msg.sender][asset] = 0;
            erc20Held[asset] -= amt;
            if (!_send20(asset, msg.sender, amt)) revert TransferFailed();
        }
    }

    // ================= 查詢 =================

    function isLocked(uint256 planId) public view returns (bool) {
        Plan storage p = _plans[planId];
        if (p.owner == address(0)) return false;
        if (module.activeCase(p.token, p.owner) != 0) return true;
        if (p.deathVc == bytes32(0)) return false;
        bytes32 did = p.ownerDid != bytes32(0) ? p.ownerDid : _registry(p).identity(p.owner);
        (bool ok,) = anchors.isValid(p.deathVc, anchors.DEATH(), did);
        return ok;
    }

    /// 扁平查詢：status 1 有效｜2 已分割撥付｜3 已退回
    function planInfo(uint256 planId)
        external
        view
        returns (address owner, address token, bytes32 ownerDid, uint8 status, uint256 caseId, bytes32 deathVc, uint256 mec)
    {
        Plan storage p = _plans[planId];
        return (p.owner, p.token, p.ownerDid, p.status, p.caseId, p.deathVc, p.mec);
    }

    function planAssets(uint256 planId) external view returns (address[] memory erc20s, Nft[] memory nfts, bytes32[] memory heirHints) {
        Plan storage p = _plans[planId];
        return (p.erc20s, p.nfts, p.heirHints);
    }

    /// NFT 歸屬表（歸屬內容見 NftAllocationSet 事件）
    function allocationOf(uint256 planId) external view returns (uint32 proposalNonce, bytes32 planHash, bytes32 allocationHash) {
        Allocation storage a = _alloc[planId];
        return (a.proposalNonce, a.planHash, a.hash);
    }

    function escrowedNftCount(uint256 planId, bytes32 heirDid) external view returns (uint256) {
        return _escrowNft[planId][heirDid].length;
    }

    // ================= 內部 =================

    function _splitMec(uint256 planId, SuccessionModule.Case memory c, Split memory sp, uint256 mec) internal {
        (uint256 den, uint256 last) = (sp.den, sp.last);
        if (mec == 0) return;
        uint256 given;
        for (uint256 i = 0; i <= last; i++) {
            uint256 d = i == last ? mec - given : ((mec * c.bps[i]) / den / GRANULARITY) * GRANULARITY;
            given += d;
            if (d == 0) continue;
            if (sp.ok[i]) {
                emit Distributed(planId, _plans[planId].caseId, c.heirDids[i], c.wallets[i], 0, address(0), d);
                _sendMec(c.wallets[i], d);
            } else {
                escrowMec[planId][c.heirDids[i]] += d;
                mecHeld += d;
                emit Escrowed(planId, c.heirDids[i], 0, address(0), d);
            }
        }
    }

    function _splitErc20(
        uint256 planId,
        SuccessionModule.Case memory c,
        Split memory sp,
        address t,
        uint256 amt
    ) internal {
        (uint256 den, uint256 last) = (sp.den, sp.last);
        uint256 given;
        for (uint256 i = 0; i <= last; i++) {
            uint256 s = i == last ? amt - given : (amt * c.bps[i]) / den;
            given += s;
            if (s == 0) continue;
            if (sp.ok[i]) {
                emit Distributed(planId, _plans[planId].caseId, c.heirDids[i], c.wallets[i], 1, t, s);
                _payErc20(c.wallets[i], t, s);
            } else {
                escrowErc20[planId][c.heirDids[i]][t] += s;
                erc20Held[t] += s;
                emit Escrowed(planId, c.heirDids[i], 1, t, s);
            }
        }
    }

    function _giveNft(uint256 planId, SuccessionModule.Case memory c, bool ok, uint256 i, uint256 k, Nft memory x) internal {
        if (ok) {
            try IERC721Min(x.token).transferFrom(address(this), c.wallets[i], x.id) {
                emit Distributed(planId, _plans[planId].caseId, c.heirDids[i], c.wallets[i], 2, x.token, x.id);
                return;
            } catch {}
        }
        _escrowNft[planId][c.heirDids[i]].push(k);
        emit Escrowed(planId, c.heirDids[i], 2, x.token, x.id);
    }

    /// 呼叫前 mecHeld 已扣掉 d；拒收時記成待領並加回
    function _sendMec(address w, uint256 d) internal {
        (bool ok,) = w.call{value: d, gas: 50_000}("");
        if (!ok) {
            unpaidMec[w] += d;
            mecHeld += d;
            emit Unpaid(w, 0, address(0), d);
        }
    }

    /// 呼叫前 erc20Held 已扣掉；轉帳失敗時記成待領並加回
    function _payErc20(address w, address t, uint256 amt) internal {
        if (!_send20(t, w, amt)) {
            unpaidErc20[w][t] += amt;
            erc20Held[t] += amt;
            emit Unpaid(w, 1, t, amt);
        }
    }

    function _send20(address t, address to, uint256 amt) internal returns (bool) {
        (bool ok, bytes memory ret) = t.call(abi.encodeWithSelector(0xa9059cbb, to, amt));
        return ok && (ret.length == 0 || abi.decode(ret, (bool))) && t.code.length > 0;
    }

    function _pull20(address t, address from, uint256 amt) internal returns (uint256 got) {
        uint256 before = IERC20Min(t).balanceOf(address(this));
        (bool ok, bytes memory ret) = t.call(abi.encodeWithSelector(0x23b872dd, from, address(this), amt));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) return 0;
        got = IERC20Min(t).balanceOf(address(this)) - before;
    }

    function _addErc20(Plan storage p, address t) internal {
        if (t.code.length == 0 || t == p.token) revert BadToken(); // 股份走模組共有帳，不進金庫
        for (uint256 i = 0; i < p.erc20s.length; i++) {
            if (p.erc20s[i] == t) return;
        }
        if (p.erc20s.length >= MAX_ERC20) revert TooMany();
        p.erc20s.push(t);
    }

    function _removeNft(Plan storage p, address t, uint256 id) internal {
        uint256 n = p.nfts.length;
        for (uint256 k = 0; k < n; k++) {
            if (p.nfts[k].token == t && p.nfts[k].id == id) {
                p.nfts[k] = p.nfts[n - 1];
                p.nfts.pop();
                return;
            }
        }
        revert BadPlan();
    }

    function _allocHash(uint256 planId, Plan storage p, Allocation storage a) internal view returns (bytes32) {
        return keccak256(abi.encode(planId, p.caseId, a.proposalNonce, a.planHash, p.nfts, a.heirIdx));
    }

    function _eligible(Plan storage p, address w, bytes32 did) internal view returns (bool) {
        IdentityRegistry r = _registry(p);
        return w != address(0) && r.identity(w) == did && r.isVerified(w);
    }

    function _ownerDid(Plan storage p) internal returns (bytes32 did) {
        did = p.ownerDid;
        if (did == bytes32(0)) {
            did = _registry(p).identity(p.owner);
            p.ownerDid = did;
        }
    }

    function _caseStatus(uint256 id) internal view returns (uint8 s) {
        (s,,,,,) = module.caseStatus(id);
    }

    function _registry(Plan storage p) internal view returns (IdentityRegistry) {
        return SecurityToken(p.token).identityRegistry();
    }

    function _active(uint256 planId) internal view returns (Plan storage p) {
        p = _plans[planId];
        if (p.status != ACTIVE) revert BadPlan();
    }

    function _ownerUnlocked(uint256 planId) internal view returns (Plan storage p) {
        p = _active(planId);
        if (msg.sender != p.owner) revert NotOwner();
        if (isLocked(planId)) revert IsLocked();
    }

    function _recover(bytes32 digest, bytes calldata sig) internal pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r = bytes32(sig[0:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        if (v < 27) v += 27;
        if (v != 27 && v != 28) return address(0);
        if (uint256(s) > SECP256K1_HALF_N) return address(0);
        return ecrecover(digest, v, r, s);
    }
}
