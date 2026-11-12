// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {CredentialAnchor} from "./CredentialAnchor.sol";
import {IdentityRegistry} from "./IdentityRegistry.sol";
import {SecurityToken} from "./SecurityToken.sol";

/// @title 繼承過戶所 Succession Registrar（v4：證券型代幣的未分割遺產狀態機）
/// @notice 從死亡到遺產分割之間的「公同共有」做成狀態機：
///   Opened（受理、凍結）→ Planned（繼承系統表到齊；共有期間開始）→ HeldInCommon（完稅後登記為公同共有）→ Executed（分割）
///   合約規則（對應條文；股務準則對證券型代幣是類推設計，不是法規要求）：
///   - 遺贈稅法 §8、§42：沒有有效完稅／免稅／同意移轉證明錨點，一股不動（不能登記共有、不能分割）。
///   - 民法 §1151、§828Ⅲ：分割要全體繼承人同意 → 每位繼承人用自己的錢包簽 EIP-712 分割同意（綁案號、鏈 ID、本合約、分割內容、提案序號），
///     全體到齊才可分割；法院裁判書錨點可替代。沒到齊就留在共有。
///   - 公司法 §160Ⅰ、民法 §1152：共有期間由繼承人推派一人行使股東權 → nominateRepresentative（門檻是參數，預設全體同意），
///     代表只能表決（castVote），不能動股份（本合約沒有任何讓代表移轉股份的路徑）。
///   - 共有期間發行公司發的 MEC 股利進共有帳，分割時和股份同一筆依比例撥付；不合格繼承人的股份與股利一起託管、取得資格後由本人錢包一起領回。
///   - 股務準則 §41（類推）：停止過戶期間只有發行公司能設，期間內不撥轉。
///   - 四眼原則：經辦（operator）受理、送件、提分割案、提出撤件申請；覆核（approver）登記共有、分割、核准撤件。
///     案件綁定受理當時的經辦與覆核（Case.operator／Case.approver）：之後每一步都只認這兩個人。
///     發行公司照樣可以 appointRegistrar 改派股務代理，但只影響之後受理的新案件，新股務代理動不了進行中的案件。
///   - 繼承鎖：代幣用 setSuccessionModule 綁定本模組後，案件 Opened／Planned／HeldInCommon 期間被繼承人地址、以及本模組代管的
///     股份（共有帳、託管）只有本模組能動（isLocked）——發行公司也不能單方過戶。
///     撤件要兩個人：案件經辦 requestCancel、案件覆核 cancelCase，只在登記公同共有之前、還沒收股利時可撤；撤件後解鎖。
///     所以登記共有之前要繞過繼承人，得經辦、覆核、發行公司三方一起；登記共有之後沒有撤件路徑。
///     代價：進行中案件的股務代理不能更換（股務代理失聯時的移交機制尚未實作）。
/// @dev 本模組必須是代幣的 agent（正式做法：代幣 setSuccessionModule，設一次、不能移除），且在身分註冊表是系統託管帳戶
///      （forcedTransfer 要求收款方已驗證）。
contract SuccessionModule {
    enum Status {
        None,
        Opened, // 已受理、已凍結被繼承人地址
        Planned, // 繼承系統表到齊（未分割；可推派代表、可收股利、可收分割同意）
        HeldInCommon, // 完稅後，股份整筆登記在共有帳（§1151）
        Executed, // 已分割
        Cancelled
    }

    struct Registrar {
        address operator; // 經辦
        address approver; // 覆核
    }

    struct Period {
        uint64 start;
        uint64 end;
    }

    struct Case {
        address token;
        address deceased;
        bytes32 deceasedDid;
        Status status;
        uint64 openedAt;
        address openedBy;
        bytes32 deathVc;
        bytes32 heirshipVc;
        bytes32 taxVc; // 0＝尚未附完稅證明
        bytes32 courtVc; // 分割時若用法院裁判書，記在這裡
        uint256 commonPool; // 共有帳股數
        uint256 commonDividend; // 共有帳 MEC 股利（wei）
        bytes32[] heirDids; // 繼承人 ME ID 雜湊（與繼承系統表綁定）
        address[] wallets; // 各繼承人自己的錢包（簽同意、推派、受領都用這個）
        uint16[] bps; // 目前分割提案的比例：各繼承人的份數（分子），分母＝全部相加。應繼分各 1/3 寫 [1,1,1]，萬分比也可以
        uint32 proposalNonce; // 分割提案序號（換提案，舊簽章全部作廢）
        bytes32 planHash; // keccak256(abi.encode(heirDids, bps, wallets))
        uint32 consentCount;
        uint8 repIdx; // 代表＝heirDids[repIdx-1]；0＝尚未推派
        address operator; // 受理當時的經辦：本案之後的經辦動作只認他（改派股務代理不影響進行中的案件）
        address approver; // 受理當時的覆核：本案的登記共有、分割、核准撤件只認他
        bool cancelRequested; // 經辦已提出撤件申請、等覆核核准；經辦再推進案件就失效
    }

    uint256 public constant BPS = 10_000;
    uint16 public constant DEFAULT_REP_QUORUM = 10_000; // 推派代表預設全體同意
    /// ME EVM 原生幣最小可轉單位：1 umec＝1e10 wei（第 4 輪實測：不足 1e10 的尾數轉帳時被捨去）。
    /// 存入、撥付、託管、待領的每一筆 MEC 都是它的整數倍，帳上數字才會等於鏈上真的轉得動的數字。
    uint256 public constant GRANULARITY = 1e10;
    bytes32 public constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 public constant CONSENT_TYPEHASH = keccak256(
        "PartitionConsent(uint256 caseId,address token,bytes32 deceasedDid,bytes32 heirDid,bytes32 planHash,uint32 proposalNonce)"
    );
    bytes32 private constant NAME_HASH = keccak256("SuccessionRegistrar");
    bytes32 private constant VERSION_HASH = keccak256("4");
    uint256 private constant SECP256K1_HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    CredentialAnchor public immutable anchors;
    mapping(address => Registrar) public registrarOf;
    mapping(address => Period[]) private _closures;
    /// 代幣 → 推派代表門檻（萬分比，以人數計；0＝預設全體同意）
    mapping(address => uint16) public repQuorumBps;
    mapping(uint256 => Case) private _cases;
    uint256 public caseCount;
    mapping(address => mapping(address => uint256)) public activeCase;
    /// 案號 → 提案序號 → 繼承人序號 → 是否已簽
    mapping(uint256 => mapping(uint32 => mapping(uint256 => bool))) public consented;
    /// 案號 → 繼承人序號 → 推派給誰（候選人序號＋1；0＝未表態）
    mapping(uint256 => mapping(uint256 => uint256)) public repVoteOf;
    /// 案號 → 股東會議案 → 代表的表決（support＋1；0＝未表決）
    mapping(uint256 => mapping(bytes32 => uint8)) public voteOf;
    /// 不合格繼承人託管：股數與 MEC 股利
    mapping(uint256 => mapping(bytes32 => uint256)) public escrowed;
    mapping(uint256 => mapping(bytes32 => uint256)) public escrowedDividend;
    /// 代幣 → 本模組代管股數（共有帳＋託管）；不變量：≤ 代幣在本模組地址的餘額
    mapping(address => uint256) public heldFor;
    /// 本模組欠的 MEC 總額（共有帳＋託管＋撥付失敗待領）；不變量：≤ address(this).balance
    uint256 public dividendHeld;
    /// 撥付失敗（收款方拒收）時改為待領
    mapping(address => uint256) public unpaidDividend;
    uint256 private _lock = 1;

    event RegistrarAppointed(address indexed token, address operator, address approver);
    event ClosurePeriodSet(address indexed token, uint64 start, uint64 end);
    event RepQuorumSet(address indexed token, uint16 quorumBps);
    event CaseOpened(uint256 indexed caseId, address indexed token, address indexed deceased, bytes32 deathVc, address registrar);
    event PlanSubmitted(uint256 indexed caseId, bytes32 heirshipVc, uint256 heirs);
    event TaxClearanceAttached(uint256 indexed caseId, bytes32 taxVc);
    event CredentialUsed(bytes32 indexed vcHash, uint256 indexed caseId, address indexed token, address registrar);
    /// 鏈上股東名簿異動（reason：1 分割撥給繼承人｜2 登記公同共有 §1151｜3 不合格轉入託管｜4 託管領回）
    event RegisterChanged(
        uint256 indexed caseId, address indexed token, address from, address to, uint256 amount, bytes32 heirDid, uint8 reason
    );
    event RepresentativeNominated(uint256 indexed caseId, bytes32 indexed voterDid, bytes32 candidateDid);
    event RepresentativeChanged(uint256 indexed caseId, bytes32 repDid, address repWallet, uint256 support, uint256 heirs);
    /// 代表行使表決權：shares＝這一票代表的共有股數
    event RepresentativeVoted(
        uint256 indexed caseId, address indexed token, bytes32 indexed proposal, bytes32 repDid, address voter, uint256 shares, uint8 support
    );
    event DividendDeposited(uint256 indexed caseId, address indexed token, address from, uint256 amount, uint256 commonDividend);
    event PartitionProposed(uint256 indexed caseId, uint32 proposalNonce, bytes32 planHash, uint16[] bps);
    event ConsentGiven(uint256 indexed caseId, uint32 indexed proposalNonce, bytes32 indexed heirDid, address signer);
    event DividendPaid(uint256 indexed caseId, bytes32 indexed heirDid, address wallet, uint256 amount);
    event DividendUnpaid(uint256 indexed caseId, bytes32 indexed heirDid, address wallet, uint256 amount);
    event Escrowed(uint256 indexed caseId, bytes32 indexed heirDid, uint256 amount, uint256 dividend);
    event EscrowReleased(uint256 indexed caseId, bytes32 indexed heirDid, address wallet, uint256 amount, uint256 dividend);
    event HeldInCommon(uint256 indexed caseId, address indexed token, address approver, uint256 shares);
    event Partitioned(uint256 indexed caseId, address indexed token, address approver, uint256 shares, uint256 dividend, bool byCourt);
    event CaseCancelled(uint256 indexed caseId, address by);
    event CancelRequested(uint256 indexed caseId, address by);

    error NotIssuerOwner();
    error SameOperatorApprover();
    error NotOperator();
    error NotApprover();
    error NotAgentOfToken();
    error CaseAlreadyOpen();
    error UnknownDeceased();
    error InvalidCredential(uint8 kind);
    error ContentMismatch(uint8 kind);
    error BadPlan();
    error WrongStatus();
    error InClosurePeriod();
    error TaxClearanceMissing();
    error NothingEscrowed();
    error NotEligible();
    error NotHeir();
    error NotRepresentative();
    error AlreadyVoted();
    error NoProposal();
    error BadSignature();
    error AlreadyConsented();
    error ConsentsIncomplete(uint256 have, uint256 need);
    error BadQuorum();
    error Reentrancy();
    error NothingToWithdraw();
    error DividendNotGranular(uint256 amount, uint256 granularity);
    error CancelNotRequested();

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(CredentialAnchor anchors_) {
        anchors = anchors_;
    }

    // ---------------- 發行公司：委任股務代理、停止過戶期間、推派代表門檻 ----------------

    /// 委任或改派股務代理。只影響之後受理的新案件：進行中的案件綁定受理當時的經辦與覆核，改派後新股務代理動不了。
    function appointRegistrar(address token, address operator, address approver) external {
        _onlyIssuer(token);
        if (operator == approver || operator == address(0) || approver == address(0)) revert SameOperatorApprover();
        registrarOf[token] = Registrar(operator, approver);
        emit RegistrarAppointed(token, operator, approver);
    }

    /// 股務準則 §41（類推）：只有發行公司能設定，設定後不能清除，期間到了自然結束。期間內可受理、不可撥轉。
    function setClosurePeriod(address token, uint64 start, uint64 end) external {
        _onlyIssuer(token);
        if (end <= start) revert BadPlan();
        _closures[token].push(Period(start, end));
        emit ClosurePeriodSet(token, start, end);
    }

    /// 推派代表門檻（以人數計，萬分比）。實務對全體同意或多數決見解分歧，所以做成參數；必須過半，避免同時有兩位代表。
    function setRepresentativeQuorum(address token, uint16 quorumBps) external {
        _onlyIssuer(token);
        if (quorumBps <= BPS / 2 || quorumBps > BPS) revert BadQuorum();
        repQuorumBps[token] = quorumBps;
        emit RepQuorumSet(token, quorumBps);
    }

    function inClosure(address token) public view returns (bool) {
        Period[] storage p = _closures[token];
        for (uint256 i = 0; i < p.length; i++) {
            if (block.timestamp >= p[i].start && block.timestamp < p[i].end) return true;
        }
        return false;
    }

    // ---------------- 受理、送件（經辦） ----------------

    /// 受理：驗死亡證明錨點 → 凍結被繼承人地址。停止過戶期間也可受理。
    function openCase(address token, address deceased, bytes32 deathVc) external returns (uint256 caseId) {
        _onlyOperator(token);
        if (!SecurityToken(token).isAgent(address(this))) revert NotAgentOfToken();
        if (activeCase[token][deceased] != 0) revert CaseAlreadyOpen();
        bytes32 did = SecurityToken(token).identityRegistry().identity(deceased);
        if (did == bytes32(0)) revert UnknownDeceased();
        _requireValid(deathVc, anchors.DEATH(), did);

        caseId = ++caseCount;
        Case storage c = _cases[caseId];
        c.token = token;
        c.deceased = deceased;
        c.deceasedDid = did;
        c.status = Status.Opened;
        c.openedAt = uint64(block.timestamp);
        c.openedBy = msg.sender;
        c.operator = msg.sender;
        c.approver = registrarOf[token].approver;
        c.deathVc = deathVc;
        activeCase[token][deceased] = caseId;

        SecurityToken(token).setAddressFrozen(deceased, true);
        emit CaseOpened(caseId, token, deceased, deathVc, msg.sender);
        emit CredentialUsed(deathVc, caseId, token, msg.sender);
    }

    /// 送件：繼承系統表（必）＋各繼承人自己的錢包。heirDids 必須與繼承系統表錨點綁定的清單完全相同（sha256(abi.encode(heirDids))）。
    /// 錢包由經辦登打，但之後每一步（推派、同意、受領）都要該錢包本人簽，而且註冊表裡這個錢包必須對應同一個 ME ID。
    /// wallets 由經辦照註冊表（IdentityRegistry.walletOf／meDid）填：有錢包填錢包；沒有錢包但主帳戶型別未登記（mainKeyType 0）
    /// 填主帳戶 0x（分割時進託管，主帳戶 proveMainAccount 自證後自己 claimEscrow）；Cosmos 型主帳戶且沒有子帳戶填零位址
    /// （該份進託管，等本人綁定子帳戶）。
    function submitPlan(uint256 caseId, bytes32 heirshipVc, bytes32[] calldata heirDids, address[] calldata wallets) external {
        Case storage c = _cases[caseId];
        _onlyCaseOperator(c);
        if (c.status != Status.Opened) revert WrongStatus();
        uint256 n = heirDids.length;
        if (n == 0 || n != wallets.length || n > 32) revert BadPlan();
        bytes32 h = _requireValid(heirshipVc, anchors.HEIRSHIP(), c.deceasedDid);
        if (h != sha256(abi.encode(heirDids))) revert ContentMismatch(anchors.HEIRSHIP());
        c.heirshipVc = heirshipVc;
        c.heirDids = heirDids;
        c.wallets = wallets;
        c.status = Status.Planned;
        c.cancelRequested = false;
        emit PlanSubmitted(caseId, heirshipVc, n);
        emit CredentialUsed(heirshipVc, caseId, c.token, msg.sender);
    }

    /// 補完稅／免稅／同意移轉證明（遺贈稅法 §8、§42）。可在未分割期間任何時候補。
    function attachTaxClearance(uint256 caseId, bytes32 taxVc) external {
        Case storage c = _cases[caseId];
        _onlyCaseOperator(c);
        if (c.status != Status.Planned && c.status != Status.HeldInCommon) revert WrongStatus();
        _requireValid(taxVc, anchors.TAX_CLEARANCE(), c.deceasedDid);
        c.taxVc = taxVc;
        c.cancelRequested = false;
        emit TaxClearanceAttached(caseId, taxVc);
        emit CredentialUsed(taxVc, caseId, c.token, msg.sender);
    }

    /// 撤件第一步（案件經辦）：提出撤件申請。只在股份還沒動（Opened／Planned）、也還沒收股利時可提。
    /// 經辦之後再推進案件（送件、補完稅、提分割案）申請就失效，要重提。
    function requestCancel(uint256 caseId) external {
        Case storage c = _cases[caseId];
        _onlyCaseOperator(c);
        if (c.status != Status.Opened && c.status != Status.Planned) revert WrongStatus();
        if (c.commonDividend != 0) revert WrongStatus();
        c.cancelRequested = true;
        emit CancelRequested(caseId, msg.sender);
    }

    /// 撤件第二步（案件覆核）：核准經辦的撤件申請（解除凍結、釋放防重複鎖）。
    /// 一個人撤不了件：經辦不能核准，覆核不能自己提。條件同申請：股份還沒動、也還沒收股利。
    function cancelCase(uint256 caseId) external {
        Case storage c = _cases[caseId];
        _onlyCaseApprover(c);
        if (c.status != Status.Opened && c.status != Status.Planned) revert WrongStatus();
        if (c.commonDividend != 0) revert WrongStatus();
        if (!c.cancelRequested) revert CancelNotRequested();
        c.cancelRequested = false;
        c.status = Status.Cancelled;
        activeCase[c.token][c.deceased] = 0;
        SecurityToken(c.token).setAddressFrozen(c.deceased, false);
        emit CaseCancelled(caseId, msg.sender);
    }

    // ---------------- 覆核：完稅後登記為公同共有 ----------------

    function holdInCommon(uint256 caseId) external nonReentrant {
        Case storage c = _cases[caseId];
        _onlyCaseApprover(c);
        if (c.status != Status.Planned) revert WrongStatus();
        if (inClosure(c.token)) revert InClosurePeriod();
        _recheck(c);
        SecurityToken t = SecurityToken(c.token);
        uint256 bal = t.balanceOf(c.deceased);
        c.commonPool = bal;
        heldFor[c.token] += bal;
        c.status = Status.HeldInCommon;
        if (bal > 0) t.forcedTransfer(c.deceased, address(this), bal);
        emit RegisterChanged(caseId, c.token, c.deceased, address(this), bal, bytes32(0), 2);
        emit HeldInCommon(caseId, c.token, msg.sender, bal);
    }

    // ---------------- 共有期間：推派代表、代表表決、股利入共有帳 ----------------

    /// 繼承人用自己的錢包推派代表（公司法 §160Ⅰ、民法 §1152）。達門檻（預設全體）即成為代表；改投使支持不足時代表解除。
    function nominateRepresentative(uint256 caseId, uint256 candidateIdx) external {
        Case storage c = _cases[caseId];
        if (c.status != Status.Planned && c.status != Status.HeldInCommon) revert WrongStatus();
        uint256 n = c.heirDids.length;
        if (candidateIdx >= n) revert BadPlan();
        uint256 voter = _heirIndexOf(c, msg.sender);
        repVoteOf[caseId][voter] = candidateIdx + 1;
        emit RepresentativeNominated(caseId, c.heirDids[voter], c.heirDids[candidateIdx]);

        uint16 q = repQuorumBps[c.token];
        if (q == 0) q = DEFAULT_REP_QUORUM;
        // 重新計算：候選人與現任代表的支持數
        uint256 support = _supportOf(caseId, n, candidateIdx + 1);
        if (support * BPS >= uint256(q) * n) {
            if (c.repIdx != candidateIdx + 1) {
                c.repIdx = uint8(candidateIdx + 1);
                emit RepresentativeChanged(caseId, c.heirDids[candidateIdx], c.wallets[candidateIdx], support, n);
            }
        } else if (c.repIdx != 0) {
            uint256 cur = _supportOf(caseId, n, c.repIdx);
            if (cur * BPS < uint256(q) * n) {
                c.repIdx = 0;
                emit RepresentativeChanged(caseId, bytes32(0), address(0), cur, n);
            }
        }
    }

    /// 代表行使表決權（最小介面：每個議案一票，事件帶這一票代表的共有股數）。代表不能移轉、領取或分割股份。
    function castVote(uint256 caseId, bytes32 proposal, uint8 support) external {
        Case storage c = _cases[caseId];
        if (c.status != Status.Planned && c.status != Status.HeldInCommon) revert WrongStatus();
        if (c.repIdx == 0) revert NotRepresentative();
        uint256 r = c.repIdx - 1;
        if (msg.sender != c.wallets[r] || _registry(c).identity(msg.sender) != c.heirDids[r]) revert NotRepresentative();
        if (support > 2) revert BadPlan(); // 0 反對｜1 贊成｜2 棄權
        if (voteOf[caseId][proposal] != 0) revert AlreadyVoted();
        voteOf[caseId][proposal] = support + 1;
        uint256 shares = c.status == Status.HeldInCommon ? c.commonPool : SecurityToken(c.token).balanceOf(c.deceased);
        emit RepresentativeVoted(caseId, c.token, proposal, c.heirDids[r], msg.sender, shares, support);
    }

    /// 發行公司把共有股份的 MEC 股利存進共有帳（ME EVM 原生幣）
    /// 金額必須是 GRANULARITY（1e10 wei＝1 umec）的整數倍，否則整筆拒收：
    /// 不足 1e10 的尾數在 ME 鏈上本來就轉不動（退回尾數這筆轉帳自己也會被捨去），入帳後捨去再退會讓帳實不符，
    /// 所以直接拒收，發行公司改送整數 umec 即可。
    function depositDividend(uint256 caseId) external payable {
        Case storage c = _cases[caseId];
        _onlyIssuer(c.token);
        if (c.status != Status.Planned && c.status != Status.HeldInCommon) revert WrongStatus();
        if (msg.value == 0) revert BadPlan();
        if (msg.value % GRANULARITY != 0) revert DividendNotGranular(msg.value, GRANULARITY);
        c.commonDividend += msg.value;
        dividendHeld += msg.value;
        emit DividendDeposited(caseId, c.token, msg.sender, msg.value, c.commonDividend);
    }

    // ---------------- 分割：提案 → 全體逐人簽 EIP-712（或法院裁判書）→ 覆核撥轉 ----------------

    /// 經辦提出分割案（比例）。換提案時序號加 1，之前的簽章全部作廢。
    /// 比例用「份數」寫：每人拿 份數／全部份數相加。這樣應繼分 1/3、1/2、1/4 都能整除時就整除，
    /// 不會因為換算成萬分比而多一股少一股（獨立審查 v4：9,000 股三人均分曾分成 3000／2999／3001）。
    function proposePartition(uint256 caseId, uint16[] calldata bps) external {
        Case storage c = _cases[caseId];
        _onlyCaseOperator(c);
        if (c.status != Status.Planned && c.status != Status.HeldInCommon) revert WrongStatus();
        uint256 n = c.heirDids.length;
        if (bps.length != n) revert BadPlan();
        uint256 sum;
        for (uint256 i = 0; i < n; i++) sum += bps[i];
        if (sum == 0) revert BadPlan();
        c.bps = bps;
        c.proposalNonce += 1;
        c.planHash = keccak256(abi.encode(c.heirDids, bps, c.wallets));
        c.consentCount = 0;
        c.cancelRequested = false;
        emit PartitionProposed(caseId, c.proposalNonce, c.planHash, bps);
    }

    function domainSeparator() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, block.chainid, address(this)));
    }

    /// 給前端與測試：某位繼承人要簽的 EIP-712 摘要
    function consentDigest(uint256 caseId, uint256 heirIdx) public view returns (bytes32) {
        Case storage c = _cases[caseId];
        bytes32 structHash = keccak256(
            abi.encode(CONSENT_TYPEHASH, caseId, c.token, c.deceasedDid, c.heirDids[heirIdx], c.planHash, c.proposalNonce)
        );
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(), structHash));
    }

    /// 任何人都可以代送簽章，但簽章人必須是該繼承人登記的錢包，而且註冊表裡這個錢包對應同一個 ME ID。
    function submitConsent(uint256 caseId, uint256 heirIdx, bytes calldata sig) external {
        Case storage c = _cases[caseId];
        if (c.status != Status.Planned && c.status != Status.HeldInCommon) revert WrongStatus();
        if (c.planHash == bytes32(0)) revert NoProposal();
        if (heirIdx >= c.heirDids.length) revert NotHeir();
        uint32 nonce = c.proposalNonce;
        if (consented[caseId][nonce][heirIdx]) revert AlreadyConsented();
        address signer = _recover(consentDigest(caseId, heirIdx), sig);
        if (signer == address(0) || signer != c.wallets[heirIdx] || _registry(c).identity(signer) != c.heirDids[heirIdx]) {
            revert BadSignature();
        }
        consented[caseId][nonce][heirIdx] = true;
        c.consentCount += 1;
        emit ConsentGiven(caseId, nonce, c.heirDids[heirIdx], signer);
    }

    /// 覆核分割：全體同意到齊（或 courtVc 為有效法院裁判書，內容綁定 sha256(abi.encode(heirDids, bps, wallets))）。
    /// 股份與共有帳股利同一筆依比例撥付；不合格者兩者一起進託管。
    function executePartition(uint256 caseId, bytes32 courtVc) external nonReentrant {
        Case storage c = _cases[caseId];
        _onlyCaseApprover(c);
        if (c.status != Status.HeldInCommon) revert WrongStatus();
        if (inClosure(c.token)) revert InClosurePeriod();
        if (c.planHash == bytes32(0)) revert NoProposal();
        _recheck(c);
        uint256 n = c.heirDids.length;
        bool byCourt = courtVc != bytes32(0);
        if (byCourt) {
            (bool ok, bytes32 ch) = anchors.isValid(courtVc, anchors.COURT_RULING(), c.deceasedDid);
            if (!ok) revert InvalidCredential(anchors.COURT_RULING());
            if (ch != sha256(abi.encode(c.heirDids, c.bps, c.wallets))) revert ContentMismatch(anchors.COURT_RULING());
            c.courtVc = courtVc;
            emit CredentialUsed(courtVc, caseId, c.token, msg.sender);
        } else if (c.consentCount != n) {
            revert ConsentsIncomplete(c.consentCount, n);
        }

        uint256 total = c.commonPool;
        uint256 div = c.commonDividend;
        c.commonPool = 0;
        c.commonDividend = 0;
        heldFor[c.token] -= total;
        dividendHeld -= div;
        c.status = Status.Executed;

        _distribute(caseId, c, total, div);
        emit Partitioned(caseId, c.token, msg.sender, total, div, byCourt);
    }

    /// 不合格繼承人取得資格後，由本人錢包把託管的股份與股利一起領回（股務代理不能代領）。停止過戶期間不可領。
    function claimEscrow(uint256 caseId) external nonReentrant {
        Case storage c = _cases[caseId];
        if (inClosure(c.token)) revert InClosurePeriod();
        SecurityToken t = SecurityToken(c.token);
        bytes32 heirDid = t.identityRegistry().identity(msg.sender);
        uint256 amt = escrowed[caseId][heirDid];
        uint256 d = escrowedDividend[caseId][heirDid];
        if (heirDid == bytes32(0) || (amt == 0 && d == 0)) revert NothingEscrowed();
        if (!_eligible(t, msg.sender, heirDid)) revert NotEligible();
        escrowed[caseId][heirDid] = 0;
        escrowedDividend[caseId][heirDid] = 0;
        heldFor[c.token] -= amt;
        dividendHeld -= d;
        if (amt > 0) {
            t.forcedTransfer(address(this), msg.sender, amt);
            emit RegisterChanged(caseId, c.token, address(this), msg.sender, amt, heirDid, 4);
        }
        emit EscrowReleased(caseId, heirDid, msg.sender, amt, d);
        if (d > 0) _sendDividend(caseId, heirDid, msg.sender, d);
    }

    /// 股利撥付時收款方拒收 → 之後自己來領
    function withdrawUnpaidDividend() external nonReentrant {
        uint256 d = unpaidDividend[msg.sender];
        if (d == 0) revert NothingToWithdraw();
        unpaidDividend[msg.sender] = 0;
        dividendHeld -= d;
        (bool ok,) = msg.sender.call{value: d}("");
        if (!ok) revert NothingToWithdraw();
    }

    // ---------------- 查詢 ----------------

    /// 繼承鎖（代幣的 _checkSuccessionLock 呼叫）：本模組自己的地址（共有帳與託管）永遠鎖；
    /// 被繼承人地址在案件 Opened／Planned／HeldInCommon 期間鎖；撤件（Cancelled）或分割完成（Executed）後解鎖。
    function isLocked(address token, address holder) external view returns (bool) {
        if (holder == address(this)) return true;
        uint256 id = activeCase[token][holder];
        if (id == 0) return false;
        Status s = _cases[id].status;
        return s == Status.Opened || s == Status.Planned || s == Status.HeldInCommon;
    }

    /// 扁平查詢（給前端與 cast 直接讀）：status 是 Status 的序號（0 None｜1 Opened｜2 Planned｜3 HeldInCommon｜4 Executed｜5 Cancelled）
    function caseStatus(uint256 caseId)
        external
        view
        returns (
            uint8 status,
            uint32 consentCount,
            uint256 heirs,
            uint256 commonPool,
            uint256 commonDividend,
            uint32 proposalNonce
        )
    {
        Case storage c = _cases[caseId];
        return (uint8(c.status), c.consentCount, c.heirDids.length, c.commonPool, c.commonDividend, c.proposalNonce);
    }

    function getCase(uint256 caseId) external view returns (Case memory) {
        return _cases[caseId];
    }

    function closurePeriods(address token) external view returns (Period[] memory) {
        return _closures[token];
    }

    // ---------------- 內部 ----------------

    /// 依份數撥付：每人拿 total × 份數 ÷ 全部份數；除不盡的餘數給最後一位份數不是 0 的繼承人（順序是全體簽過的分割內容的一部分）。
    /// 股利每份先往下捨到 GRANULARITY 的整數倍，尾數（加總差額）同樣給最後一位（那位不合格就連尾數一起託管）。
    /// 存入時已保證 div 是 GRANULARITY 的倍數，所以最後一位那份也是倍數：每一筆撥出與託管的 MEC 都轉得動。
    /// 份數 0 的人什麼都不拿。股數與股利都守恆。
    function _distribute(uint256 caseId, Case storage c, uint256 total, uint256 div) internal {
        uint256 n = c.heirDids.length;
        uint256 den;
        uint256 last;
        for (uint256 i = 0; i < n; i++) {
            if (c.bps[i] != 0) {
                den += c.bps[i];
                last = i;
            }
        }
        SecurityToken t = SecurityToken(c.token);
        uint256 givenS;
        uint256 givenD;
        for (uint256 i = 0; i <= last; i++) {
            uint256 s = i == last ? total - givenS : (total * c.bps[i]) / den;
            uint256 d = i == last ? div - givenD : ((div * c.bps[i]) / den / GRANULARITY) * GRANULARITY;
            givenS += s;
            givenD += d;
            _payOne(caseId, t, c.heirDids[i], c.wallets[i], s, d);
        }
    }

    function _payOne(uint256 caseId, SecurityToken t, bytes32 did, address w, uint256 s, uint256 d) internal {
        if (_eligible(t, w, did)) {
            if (s > 0) {
                t.forcedTransfer(address(this), w, s);
                emit RegisterChanged(caseId, address(t), address(this), w, s, did, 1);
            }
            if (d > 0) _sendDividend(caseId, did, w, d);
        } else {
            escrowed[caseId][did] += s;
            escrowedDividend[caseId][did] += d;
            heldFor[address(t)] += s;
            dividendHeld += d;
            emit Escrowed(caseId, did, s, d);
            emit RegisterChanged(caseId, address(t), address(this), address(this), s, did, 3);
        }
    }

    /// 呼叫前 dividendHeld 已扣掉 d；失敗時記成待領並加回
    function _sendDividend(uint256 caseId, bytes32 did, address w, uint256 d) internal {
        (bool ok,) = w.call{value: d, gas: 50_000}("");
        if (ok) {
            emit DividendPaid(caseId, did, w, d);
        } else {
            unpaidDividend[w] += d;
            dividendHeld += d;
            emit DividendUnpaid(caseId, did, w, d);
        }
    }

    function _recheck(Case storage c) internal view {
        _requireValid(c.deathVc, anchors.DEATH(), c.deceasedDid);
        _requireValid(c.heirshipVc, anchors.HEIRSHIP(), c.deceasedDid);
        if (c.taxVc == bytes32(0)) revert TaxClearanceMissing();
        (bool taxOk,) = anchors.isValid(c.taxVc, anchors.TAX_CLEARANCE(), c.deceasedDid);
        if (!taxOk) revert TaxClearanceMissing();
    }

    function _supportOf(uint256 caseId, uint256 n, uint256 candPlus1) internal view returns (uint256 s) {
        for (uint256 i = 0; i < n; i++) {
            if (repVoteOf[caseId][i] == candPlus1) s++;
        }
    }

    function _heirIndexOf(Case storage c, address w) internal view returns (uint256) {
        bytes32 did = _registry(c).identity(w);
        uint256 n = c.heirDids.length;
        for (uint256 i = 0; i < n; i++) {
            if (c.wallets[i] == w && c.heirDids[i] == did && did != bytes32(0)) return i;
        }
        revert NotHeir();
    }

    function _registry(Case storage c) internal view returns (IdentityRegistry) {
        return SecurityToken(c.token).identityRegistry();
    }

    function _eligible(SecurityToken t, address w, bytes32 did) internal view returns (bool) {
        return w != address(0) && t.identityRegistry().identity(w) == did && t.identityRegistry().isVerified(w)
            && t.compliance().isEligible(w);
    }

    function _recover(bytes32 digest, bytes calldata sig) internal pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r = bytes32(sig[0:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        if (v < 27) v += 27;
        if (v != 27 && v != 28) return address(0);
        if (uint256(s) > SECP256K1_HALF_N) return address(0); // 擋可塑簽章
        return ecrecover(digest, v, r, s);
    }

    function _requireValid(bytes32 vc, uint8 kind, bytes32 subject) internal view returns (bytes32 claimHash) {
        bool ok;
        (ok, claimHash) = anchors.isValid(vc, kind, subject);
        if (!ok) revert InvalidCredential(kind);
    }

    function _onlyIssuer(address token) internal view {
        if (msg.sender != SecurityToken(token).owner()) revert NotIssuerOwner();
    }

    function _onlyOperator(address token) internal view {
        if (msg.sender != registrarOf[token].operator) revert NotOperator();
    }

    /// 案件動作只認受理當時的經辦（不存在的案件 operator 是零位址，一律擋）
    function _onlyCaseOperator(Case storage c) internal view {
        if (msg.sender != c.operator) revert NotOperator();
    }

    /// 案件動作只認受理當時的覆核
    function _onlyCaseApprover(Case storage c) internal view {
        if (msg.sender != c.approver) revert NotApprover();
    }
}
