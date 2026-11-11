// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {CredentialAnchor} from "./CredentialAnchor.sol";
import {IdentityRegistry} from "./IdentityRegistry.sol";
import {Compliance} from "./Compliance.sol";
import {SecurityToken} from "./SecurityToken.sol";

/// @title 繼承過戶模組 Succession Registrar
/// @notice 股務代理機構（發行公司依股務準則 §3 委任）在鏈上辦理繼承過戶（股務準則 §24）的模組：
///         受理 → 凍結被繼承人地址 → 驗繼承憑證錨點 → 檢查各繼承人身分與資格 → 依分配同意書批次 forcedTransfer
///         → 不合格者份額進託管 → 發出股東名簿異動事件。
///   合約規則（對應條文，說明見計畫文件）：
///   - 遺贈稅法 §8、§42：沒有有效的完稅／免稅／同意移轉證明錨點，一律不撥轉（只能受理與凍結）。
///   - 股務準則 §41：停止過戶期間只受理、不撥轉。
///   - 民法 §1151：沒有分配同意書或法院裁判書前，股份整筆轉入「共有託管」，記在全體繼承人名下，不能單獨撥出。
///   - 股務準則 §24②(四)：分配比例要有全體繼承人股份分配同意書或法院裁判書（錨點內容綁定繼承人清單＋比例）。
///   - 角色控管（四眼原則）：每檔代幣的股務代理設「經辦」與「覆核」兩個不同位址；經辦受理與送件，覆核才能撥轉。
/// @dev 本模組必須是代幣的 agent，而且本身要在身分註冊表登記為託管帳戶（forcedTransfer 要求收款方已驗證）。
contract SuccessionModule {
    enum Status {
        None,
        Opened, // 已受理、已凍結
        Planned, // 已送齊繼承人清單（與分配書，若有）
        HeldInCommon, // 未分割：整筆在共有託管（§1151）
        Executed, // 已依比例過戶完成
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
        bool fromCommon; // 這次分配的來源是共有託管
        uint64 openedAt;
        address openedBy;
        bytes32 deathVc;
        bytes32 heirshipVc;
        bytes32 taxVc;
        bytes32 partitionVc; // 0＝尚未提出分配同意書／裁判書
        uint256 commonPool;
        bytes32[] heirDids;
        uint16[] bps;
        address[] wallets;
    }

    uint256 public constant BPS = 10_000;

    CredentialAnchor public immutable anchors;
    mapping(address => Registrar) public registrarOf;
    mapping(address => Period[]) private _closures;
    mapping(uint256 => Case) private _cases;
    uint256 public caseCount;
    /// 代幣 → 被繼承人地址 → 進行中的案號（防重複申請）
    mapping(address => mapping(address => uint256)) public activeCase;
    /// 案號 → 繼承人 ME ID 雜湊 → 託管中的股數（不合格者）
    mapping(uint256 => mapping(bytes32 => uint256)) public escrowed;
    /// 代幣 → 本模組代管總數（共有託管＋不合格託管）；不變量：= 代幣在本模組地址的餘額
    mapping(address => uint256) public heldFor;

    event RegistrarAppointed(address indexed token, address operator, address approver);
    event ClosurePeriodSet(address indexed token, uint64 start, uint64 end);
    event CaseOpened(uint256 indexed caseId, address indexed token, address indexed deceased, bytes32 deathVc, address registrar);
    event PlanSubmitted(uint256 indexed caseId, bytes32 heirshipVc, bytes32 taxVc, bytes32 partitionVc, uint256 heirs);
    /// 跨機構共用：同一張憑證在每一檔、每一家股務代理被使用時都留一筆
    event CredentialUsed(bytes32 indexed vcHash, uint256 indexed caseId, address indexed token, address registrar);
    /// 鏈上股東名簿異動（reason：1 依分配書過戶給繼承人｜2 轉入共有託管 §1151｜3 不合格轉入託管｜4 託管撥付）
    event RegisterChanged(
        uint256 indexed caseId, address indexed token, address from, address to, uint256 amount, bytes32 heirDid, uint8 reason
    );
    event Escrowed(uint256 indexed caseId, bytes32 indexed heirDid, uint256 amount);
    event EscrowReleased(uint256 indexed caseId, bytes32 indexed heirDid, address wallet, uint256 amount);
    event CaseExecuted(uint256 indexed caseId, address indexed token, address approver, uint256 total, Status status);
    event CaseCancelled(uint256 indexed caseId, address by);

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

    constructor(CredentialAnchor anchors_) {
        anchors = anchors_;
    }

    // ---------------- 發行公司委任股務代理、設定停止過戶期間 ----------------

    /// 只有代幣的發行公司（owner）可以委任；經辦與覆核必須是不同位址
    function appointRegistrar(address token, address operator, address approver) external {
        if (msg.sender != SecurityToken(token).owner()) revert NotIssuerOwner();
        if (operator == approver || operator == address(0) || approver == address(0)) revert SameOperatorApprover();
        registrarOf[token] = Registrar(operator, approver);
        emit RegistrarAppointed(token, operator, approver);
    }

    /// 股務準則 §41：「公司」於股東常會前 60 日、臨時會前 30 日、分派基準日前 5 日停止過戶。
    /// 只有發行公司（代幣 owner）能設定；設定後不能清除，期間到了自然結束（審查 v3 P0-2：股務代理不能自己解除閘門）。
    /// 期間內「仍可受理、不可撥轉」是本作品的設計（§41 只規定停止過戶）。
    function setClosurePeriod(address token, uint64 start, uint64 end) external {
        if (msg.sender != SecurityToken(token).owner()) revert NotIssuerOwner();
        if (end <= start) revert BadPlan();
        _closures[token].push(Period(start, end));
        emit ClosurePeriodSet(token, start, end);
    }

    function inClosure(address token) public view returns (bool) {
        Period[] storage p = _closures[token];
        for (uint256 i = 0; i < p.length; i++) {
            if (block.timestamp >= p[i].start && block.timestamp < p[i].end) return true;
        }
        return false;
    }

    // ---------------- 受理（經辦） ----------------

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
        c.deathVc = deathVc;
        activeCase[token][deceased] = caseId;

        SecurityToken(token).setAddressFrozen(deceased, true);
        emit CaseOpened(caseId, token, deceased, deathVc, msg.sender);
        emit CredentialUsed(deathVc, caseId, token, msg.sender);
    }

    /// 送件：繼承系統表（必）、完稅證明（可後補，但撥轉前必須有）、分配同意書或裁判書（可無：無則轉入共有託管）。
    /// heirDids 的順序與內容必須和繼承系統表錨點綁定的清單完全相同；bps 與 wallets 必須和分配書綁定的比例、受領錢包完全相同（sha256(abi.encode(heirDids, bps, wallets))）。
    function submitPlan(
        uint256 caseId,
        bytes32 heirshipVc,
        bytes32 taxVc,
        bytes32 partitionVc,
        bytes32[] calldata heirDids,
        uint16[] calldata bps,
        address[] calldata wallets
    ) external {
        Case storage c = _cases[caseId];
        _onlyOperator(c.token);
        if (c.status != Status.Opened && c.status != Status.HeldInCommon && c.status != Status.Planned) revert WrongStatus();
        // 已在共有託管的案件，重送一定要附分配書（否則沒有意義）
        if (c.status == Status.HeldInCommon && partitionVc == bytes32(0)) revert BadPlan();
        // 已在共有託管後重送時，若之前就是 Planned（來自共有）也維持來源
        bool fromCommon = c.status == Status.HeldInCommon || (c.status == Status.Planned && c.fromCommon);
        uint256 n = heirDids.length;
        if (n == 0 || n != wallets.length || n > 32) revert BadPlan();
        if (fromCommon) {
            // 繼承人清單已在進入共有託管時固定，不能換
            if (keccak256(abi.encode(heirDids)) != keccak256(abi.encode(c.heirDids))) revert BadPlan();
        }
        bytes32 h = _requireValid(heirshipVc, anchors.HEIRSHIP(), c.deceasedDid);
        if (h != sha256(abi.encode(heirDids))) revert ContentMismatch(anchors.HEIRSHIP());
        if (partitionVc != bytes32(0)) {
            if (bps.length != n) revert BadPlan();
            uint256 sum;
            for (uint256 i = 0; i < n; i++) sum += bps[i];
            if (sum != BPS) revert BadPlan();
            bytes32 p = _requirePartition(partitionVc, c.deceasedDid);
            if (p != sha256(abi.encode(heirDids, bps, wallets))) revert ContentMismatch(anchors.PARTITION());
        } else if (bps.length != 0) {
            revert BadPlan(); // 沒有分配書就不能自填比例
        }
        if (taxVc != bytes32(0)) _requireValid(taxVc, anchors.TAX_CLEARANCE(), c.deceasedDid);

        c.heirshipVc = heirshipVc;
        c.taxVc = taxVc;
        c.partitionVc = partitionVc;
        c.heirDids = heirDids;
        c.bps = bps;
        c.wallets = wallets;
        c.fromCommon = fromCommon;
        c.status = Status.Planned;
        emit PlanSubmitted(caseId, heirshipVc, taxVc, partitionVc, n);
        emit CredentialUsed(heirshipVc, caseId, c.token, msg.sender);
        if (taxVc != bytes32(0)) emit CredentialUsed(taxVc, caseId, c.token, msg.sender);
        if (partitionVc != bytes32(0)) emit CredentialUsed(partitionVc, caseId, c.token, msg.sender);
    }

    /// 撤件（未撥轉前）：解除凍結、釋放防重複鎖。共有託管後不能撤（股份已在託管）。
    function cancelCase(uint256 caseId) external {
        Case storage c = _cases[caseId];
        _onlyRegistrarAny(c.token);
        if (c.status != Status.Opened && !(c.status == Status.Planned && !c.fromCommon)) revert WrongStatus();
        c.status = Status.Cancelled;
        activeCase[c.token][c.deceased] = 0;
        SecurityToken(c.token).setAddressFrozen(c.deceased, false);
        emit CaseCancelled(caseId, msg.sender);
    }

    // ---------------- 覆核撥轉 ----------------

    function execute(uint256 caseId) external {
        Case storage c = _cases[caseId];
        _onlyApprover(c.token);
        if (c.status != Status.Planned) revert WrongStatus();
        address token = c.token;
        if (inClosure(token)) revert InClosurePeriod();
        // 撥轉前重新檢查所有錨點（期間被撤銷就擋）
        _requireValid(c.deathVc, anchors.DEATH(), c.deceasedDid);
        _requireValid(c.heirshipVc, anchors.HEIRSHIP(), c.deceasedDid);
        if (c.taxVc == bytes32(0)) revert TaxClearanceMissing();
        (bool taxOk,) = anchors.isValid(c.taxVc, anchors.TAX_CLEARANCE(), c.deceasedDid);
        if (!taxOk) revert TaxClearanceMissing();

        SecurityToken t = SecurityToken(token);
        if (c.partitionVc == bytes32(0)) {
            // §1151：未分割 → 整筆進共有託管
            uint256 bal = t.balanceOf(c.deceased);
            c.commonPool = bal;
            heldFor[token] += bal;
            if (bal > 0) t.forcedTransfer(c.deceased, address(this), bal);
            c.status = Status.HeldInCommon;
            emit RegisterChanged(caseId, token, c.deceased, address(this), bal, bytes32(0), 2);
            emit CaseExecuted(caseId, token, msg.sender, bal, Status.HeldInCommon);
            return;
        }
        _requirePartition(c.partitionVc, c.deceasedDid);

        address source = c.fromCommon ? address(this) : c.deceased;
        uint256 total = c.fromCommon ? c.commonPool : t.balanceOf(c.deceased);
        if (c.fromCommon) {
            heldFor[token] -= total;
            c.commonPool = 0;
        }
        _distribute(caseId, c, t, source, total);
        c.status = Status.Executed;
        emit CaseExecuted(caseId, token, msg.sender, total, Status.Executed);
    }

    function _distribute(uint256 caseId, Case storage c, SecurityToken t, address source, uint256 total) internal {
        uint256 n = c.heirDids.length;
        uint256 given;
        for (uint256 i = 0; i < n; i++) {
            // 最後一位拿餘數，總數守恆
            uint256 amt = i == n - 1 ? total - given : (total * c.bps[i]) / BPS;
            given += amt;
            if (amt > 0) _payOne(caseId, t, source, c.heirDids[i], c.wallets[i], amt);
        }
    }

    function _eligible(SecurityToken t, address w, bytes32 did) internal view returns (bool) {
        return w != address(0) && t.identityRegistry().identity(w) == did && t.identityRegistry().isVerified(w)
            && t.compliance().isEligible(w);
    }

    function _payOne(uint256 caseId, SecurityToken t, address source, bytes32 did, address w, uint256 amt) internal {
        if (_eligible(t, w, did)) {
            t.forcedTransfer(source, w, amt);
            emit RegisterChanged(caseId, address(t), source, w, amt, did, 1);
        } else {
            if (source != address(this)) t.forcedTransfer(source, address(this), amt);
            escrowed[caseId][did] += amt;
            heldFor[address(t)] += amt;
            emit Escrowed(caseId, did, amt);
            emit RegisterChanged(caseId, address(t), source, address(this), amt, did, 3);
        }
    }

    /// 不合格繼承人取得資格後，由繼承人自己的錢包領回託管份額（審查 v3 P1-2、P2-5：錢包由本人簽交易證明控制權，
    /// 不由股務代理或 oracle 指定）。錢包必須對應同一個 ME ID、通過身分與本檔合規；停止過戶期間不可領。
    function claimEscrow(uint256 caseId) external {
        Case storage c = _cases[caseId];
        if (inClosure(c.token)) revert InClosurePeriod();
        SecurityToken t = SecurityToken(c.token);
        bytes32 heirDid = t.identityRegistry().identity(msg.sender);
        uint256 amt = escrowed[caseId][heirDid];
        if (heirDid == bytes32(0) || amt == 0) revert NothingEscrowed();
        if (!_eligible(t, msg.sender, heirDid)) revert NotEligible();
        escrowed[caseId][heirDid] = 0;
        heldFor[c.token] -= amt;
        t.forcedTransfer(address(this), msg.sender, amt);
        emit EscrowReleased(caseId, heirDid, msg.sender, amt);
        emit RegisterChanged(caseId, c.token, address(this), msg.sender, amt, heirDid, 4);
    }

    // ---------------- 查詢 ----------------

    function getCase(uint256 caseId)
        external
        view
        returns (
            address token,
            address deceased,
            Status status,
            bytes32[4] memory vcs,
            uint256 commonPool,
            bytes32[] memory heirDids,
            uint16[] memory bps,
            address[] memory wallets
        )
    {
        Case storage c = _cases[caseId];
        return (
            c.token,
            c.deceased,
            c.status,
            [c.deathVc, c.heirshipVc, c.taxVc, c.partitionVc],
            c.commonPool,
            c.heirDids,
            c.bps,
            c.wallets
        );
    }

    function closurePeriods(address token) external view returns (Period[] memory) {
        return _closures[token];
    }

    // ---------------- 內部 ----------------

    function _requireValid(bytes32 vc, uint8 kind, bytes32 subject) internal view returns (bytes32 claimHash) {
        bool ok;
        (ok, claimHash) = anchors.isValid(vc, kind, subject);
        if (!ok) revert InvalidCredential(kind);
    }

    /// 分配同意書或法院裁判書擇一
    function _requirePartition(bytes32 vc, bytes32 subject) internal view returns (bytes32 claimHash) {
        bool ok;
        (ok, claimHash) = anchors.isValid(vc, anchors.PARTITION(), subject);
        if (!ok) (ok, claimHash) = anchors.isValid(vc, anchors.COURT_RULING(), subject);
        if (!ok) revert InvalidCredential(anchors.PARTITION());
    }

    function _onlyOperator(address token) internal view {
        if (msg.sender != registrarOf[token].operator) revert NotOperator();
    }

    function _onlyApprover(address token) internal view {
        if (msg.sender != registrarOf[token].approver) revert NotApprover();
    }

    function _onlyRegistrarAny(address token) internal view {
        Registrar memory r = registrarOf[token];
        if (msg.sender != r.operator && msg.sender != r.approver) revert NotOperator();
    }
}
