// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {Base} from "./Base.t.sol";
import {SuccessionModule} from "../src/SuccessionModule.sol";
import {SecurityToken} from "../src/SecurityToken.sol";
import {CredentialAnchor} from "../src/CredentialAnchor.sol";

/// 隨機打各種動作（含不合法的），每一步之後檢查不變量。
contract Handler is Test {
    struct Cfg {
        SuccessionModule mod;
        CredentialAnchor anchors;
        SecurityToken tok;
        address issuer;
        address op;
        address ap;
        address taxOffice;
        address deceased;
        address stranger;
        bytes32 deathVc;
        bytes32 heirVc;
        bytes32 taxVc;
    }

    Cfg cfg;
    bytes32[] heirs;
    address[] wallets;
    uint256[] keys;
    uint256 public caseId;
    bool public taxValid = true;
    bool public movedWithoutTax; // 完稅證明無效時登記共有或分割成功 → 不變量失敗
    bool public partitionedInClosure;
    bool public partitionedWithoutAllConsents;
    bool public repMovedShares;
    uint256 public deposited; // 發行公司累計存入的股利
    uint256 public constant G = 1e10; // ME EVM 1 umec
    bool public acceptedNonGranular; // 不是 1e10 倍數的存入被收下 → 不變量失敗
    bool public movedNonGranular; // 撥出或託管的股利不是 1e10 倍數 → 不變量失敗
    uint256 public meLoss; // 照 ME 規則（付款方扣款進位到 1e10）模組會多被扣的 wei
    uint256 public holds; // 登記共有成功次數
    uint256 public partitions; // 分割成功次數
    uint256 public partitionsBlocked; // 已登記共有、已有提案，覆核按分割卻被擋的次數
    bool public lockBypassed; // 繼承鎖鎖住時發行公司強轉成功 → 不變量失敗
    uint256 public issuerForceTries; // 鎖住時發行公司試圖強轉的次數

    constructor(Cfg memory c, bytes32[] memory h, address[] memory w, uint256[] memory k) {
        cfg = c;
        heirs = h;
        wallets = w;
        keys = k;
        vm.deal(c.issuer, 1_000 ether);
    }

    function open() external {
        vm.prank(cfg.op);
        try cfg.mod.openCase(address(cfg.tok), cfg.deceased, cfg.deathVc) returns (uint256 id) {
            caseId = id;
        } catch {}
    }

    function plan() external {
        if (caseId == 0) return;
        vm.prank(cfg.op);
        try cfg.mod.submitPlan(caseId, cfg.heirVc, heirs, wallets) {} catch {}
    }

    function attachTax() external {
        if (caseId == 0) return;
        vm.prank(cfg.op);
        try cfg.mod.attachTaxClearance(caseId, cfg.taxVc) {} catch {}
    }

    function revokeTax() external {
        if (!taxValid) return;
        vm.prank(cfg.taxOffice);
        cfg.anchors.revoke(cfg.taxVc);
        taxValid = false;
    }

    function holdInCommon() external {
        if (caseId == 0) return;
        vm.prank(cfg.ap);
        try cfg.mod.holdInCommon(caseId) {
            holds++;
            if (!taxValid) movedWithoutTax = true;
        } catch {}
    }

    /// 一口氣推到「已登記共有、已有分割提案」。純隨機很難照順序走完六步，
    /// 沒有這一步，後面三個「不能分割」的不變量幾乎打不到分割閘門（獨立審查 v4 用變異測試發現）。
    function driveToProposal(uint16 a, uint16 b) external {
        this.open();
        this.plan();
        this.attachTax();
        this.holdInCommon();
        this.propose(a, b);
    }

    function consentAll() external {
        for (uint8 i = 0; i < 3; i++) this.consent(i);
    }

    function deposit(uint64 amt) external {
        if (caseId == 0) return;
        uint256 v = bound(amt, 1, 1e8) * G; // 整數 umec（最多 1 MEC＝1e16 wei 的 100 倍）
        vm.prank(cfg.issuer);
        try cfg.mod.depositDividend{value: v}(caseId) {
            deposited += v;
        } catch {}
    }

    /// 發行公司送不是 1e10 倍數的股利：必須被拒收
    function depositOdd(uint64 amt) external {
        if (caseId == 0) return;
        uint256 v = bound(amt, 1, 1e8) * G + bound(amt, 1, G - 1);
        vm.prank(cfg.issuer);
        try cfg.mod.depositDividend{value: v}(caseId) {
            deposited += v;
            acceptedNonGranular = true;
        } catch {}
    }

    function _scanPayouts() internal {
        bytes32 paidSig = keccak256("DividendPaid(uint256,bytes32,address,uint256)");
        bytes32 escSig = keccak256("Escrowed(uint256,bytes32,uint256,uint256)");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].emitter != address(cfg.mod) || logs[i].topics.length == 0) continue;
            if (logs[i].topics[0] == paidSig) {
                (, uint256 x) = abi.decode(logs[i].data, (address, uint256));
                if (x % G != 0) movedNonGranular = true;
                meLoss += ((x + G - 1) / G) * G - x;
            } else if (logs[i].topics[0] == escSig) {
                (, uint256 d) = abi.decode(logs[i].data, (uint256, uint256));
                if (d % G != 0) movedNonGranular = true;
            }
        }
    }

    function propose(uint16 a, uint16 b) external {
        if (caseId == 0) return;
        uint16 x = uint16(bound(a, 0, 10_000));
        uint16 y = uint16(bound(b, 0, 10_000 - x));
        uint16[] memory p = new uint16[](3);
        p[0] = x;
        p[1] = y;
        p[2] = 10_000 - x - y;
        vm.prank(cfg.op);
        try cfg.mod.proposePartition(caseId, p) {} catch {}
    }

    function consent(uint8 who) external {
        if (caseId == 0) return;
        uint256 i = bound(who, 0, 2);
        try cfg.mod.consentDigest(caseId, i) returns (bytes32 d) {
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(keys[i], d);
            try cfg.mod.submitConsent(caseId, i, abi.encodePacked(r, s, v)) {} catch {}
        } catch {}
    }

    function nominate(uint8 who, uint8 cand) external {
        if (caseId == 0) return;
        vm.prank(wallets[bound(who, 0, 2)]);
        try cfg.mod.nominateRepresentative(caseId, bound(cand, 0, 2)) {} catch {}
    }

    /// 代表（或任何繼承人）試圖直接動共有股份
    function repTriesToMove(uint8 who) external {
        address w = wallets[bound(who, 0, 2)];
        uint256 before = cfg.tok.balanceOf(w);
        vm.startPrank(w);
        try cfg.tok.forcedTransfer(address(cfg.mod), w, 1) {} catch {}
        try cfg.tok.transferFrom(address(cfg.mod), w, 1) {} catch {}
        if (caseId != 0) {
            try cfg.mod.executePartition(caseId, bytes32(0)) {} catch {}
        }
        vm.stopPrank();
        if (cfg.tok.balanceOf(w) != before) repMovedShares = true;
    }

    function executePartition() external {
        if (caseId == 0) return;
        bool closed = cfg.mod.inClosure(address(cfg.tok));
        SuccessionModule.Case memory c = cfg.mod.getCase(caseId);
        bool allSigned = c.consentCount == c.heirDids.length && c.heirDids.length > 0;
        bool atGate = c.status == SuccessionModule.Status.HeldInCommon && c.planHash != bytes32(0);
        vm.recordLogs();
        vm.prank(cfg.ap);
        try cfg.mod.executePartition(caseId, bytes32(0)) {
            _scanPayouts();
            partitions++;
            if (!taxValid) movedWithoutTax = true;
            if (closed) partitionedInClosure = true;
            if (!allSigned) partitionedWithoutAllConsents = true;
        } catch {
            if (atGate) partitionsBlocked++;
        }
    }

    /// 發行公司把自己移除再加回 agent，然後強轉被繼承人或模組（共有帳＋託管）的股份。
    /// 鎖住時必須失敗；沒鎖（沒有案件、已撤件、已分割）時對被繼承人地址照 EIP-3643 原樣可轉。
    function issuerForce(bool fromModule, uint16 amt) external {
        address from = fromModule ? address(cfg.mod) : cfg.deceased;
        uint256 bal = cfg.tok.balanceOf(from);
        if (bal == 0) return;
        uint256 a = bound(amt, 1, bal);
        bool locked = cfg.mod.isLocked(address(cfg.tok), from);
        if (locked) issuerForceTries++;
        vm.startPrank(cfg.issuer);
        cfg.tok.removeAgent(cfg.issuer);
        cfg.tok.addAgent(cfg.issuer);
        try cfg.tok.forcedTransfer(from, cfg.stranger, a) {
            if (locked) lockBypassed = true;
        } catch {}
        vm.stopPrank();
    }

    function strayTransfer(uint8 amt) external {
        uint256 bal = cfg.tok.balanceOf(cfg.stranger);
        if (bal == 0) return;
        vm.prank(cfg.stranger);
        try cfg.tok.transfer(address(cfg.mod), bound(amt, 1, bal)) {} catch {}
    }

    function closure(uint32 len) external {
        vm.prank(cfg.issuer);
        try cfg.mod.setClosurePeriod(
            address(cfg.tok), uint64(block.timestamp), uint64(block.timestamp) + uint64(bound(len, 1, 30 days))
        ) {} catch {}
    }

    function warp(uint32 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 40 days));
    }

    function cancel() external {
        if (caseId == 0) return;
        vm.prank(cfg.op);
        try cfg.mod.requestCancel(caseId) {} catch {}
        vm.prank(cfg.ap);
        try cfg.mod.cancelCase(caseId) {} catch {}
    }
}

contract SuccessionInvariantTest is Base {
    Handler h;
    address[] holders;

    function setUp() public override {
        super.setUp();
        _anchorAll(true);
        uint256[] memory k = new uint256[](3);
        k[0] = spouseKey;
        k[1] = child1Key;
        k[2] = child2Key;
        h = new Handler(
            Handler.Cfg(mod, anchors, tokA, issuerA, opA, apA, taxOffice, deceased, child1, DEATH_VC, HEIR_VC, TAX_VC),
            heirs,
            wallets,
            k
        );
        holders = [deceased, spouse, child1, child2, address(mod)];
        targetContract(address(h));
    }

    function invariant_supplyConserved() public view {
        uint256 s;
        for (uint256 i = 0; i < holders.length; i++) s += tokA.balanceOf(holders[i]);
        assertEq(s, tokA.totalSupply());
        assertEq(tokA.totalSupply(), 10_100);
    }

    function invariant_escrowAccounting() public view {
        assertGe(tokA.balanceOf(address(mod)), mod.heldFor(address(tokA)));
    }

    /// 股利守恆：存進來的 MEC ＝ 模組餘額＋已撥給繼承人；模組欠的錢永遠付得出來
    function invariant_dividendConserved() public view {
        assertEq(address(mod).balance + spouse.balance + child1.balance + child2.balance, h.deposited());
        assertEq(address(mod).balance, mod.dividendHeld());
    }

    /// ME 精度（1 umec＝1e10 wei）：不是倍數的存入一律拒收；撥出、託管都是倍數；
    /// 用 ME 規則模擬扣款後，模組原生餘額 ≥ 帳上未撥股利＋託管股利（＝dividendHeld），託管者日後整筆領回不會因餘額不足失敗。
    function invariant_meGranularity_balanceCoversLedger() public view {
        assertFalse(h.acceptedNonGranular());
        assertFalse(h.movedNonGranular());
        assertEq(mod.dividendHeld() % 1e10, 0);
        assertEq(h.meLoss(), 0);
        assertGe(address(mod).balance - h.meLoss(), mod.dividendHeld());
    }

    function invariant_unqualifiedNeverReceives() public view {
        assertEq(tokA.balanceOf(child2), 0);
        assertEq(child2.balance, 0);
    }

    function invariant_noMoveWithoutTax() public view {
        assertFalse(h.movedWithoutTax());
    }

    function invariant_noPartitionInClosure() public view {
        assertFalse(h.partitionedInClosure());
    }

    function invariant_noPartitionWithoutAllSignatures() public view {
        assertFalse(h.partitionedWithoutAllConsents());
    }

    function invariant_representativeCannotMoveShares() public view {
        assertFalse(h.repMovedShares());
    }

    /// 繼承鎖：案件進行中與託管股份，發行公司（就算加回 agent）也強轉不動
    function invariant_issuerCannotBypassSuccessionLock() public view {
        assertFalse(h.lockBypassed());
    }
}
