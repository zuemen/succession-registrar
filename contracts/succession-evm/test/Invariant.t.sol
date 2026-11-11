// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Base} from "./Base.t.sol";
import {SuccessionModule} from "../src/SuccessionModule.sol";
import {SecurityToken} from "../src/SecurityToken.sol";
import {CredentialAnchor} from "../src/CredentialAnchor.sol";

/// 隨機打各種動作（含不合法的），每一步之後檢查不變量。
contract Handler is Test {
    SuccessionModule mod;
    CredentialAnchor anchors;
    SecurityToken tok;
    address op;
    address ap;
    address taxOffice;
    bytes32 taxVc;
    bytes32[] heirs;
    uint16[] bps;
    address[] wallets;
    address deceased;
    bytes32 deathVc;
    bytes32 heirVc;
    bytes32 partVc;
    uint256 public caseId;
    bool public taxValid = true;
    bool public executedWithoutTax; // 若曾在完稅證明無效時撥轉成功 → 不變量失敗
    bool public executedInClosure;

    constructor(
        SuccessionModule m,
        CredentialAnchor a,
        SecurityToken t,
        address op_,
        address ap_,
        address tax_,
        address deceased_,
        bytes32[4] memory vcs,
        bytes32[] memory h,
        uint16[] memory b,
        address[] memory w
    ) {
        mod = m;
        anchors = a;
        tok = t;
        op = op_;
        ap = ap_;
        taxOffice = tax_;
        deceased = deceased_;
        deathVc = vcs[0];
        heirVc = vcs[1];
        taxVc = vcs[2];
        partVc = vcs[3];
        heirs = h;
        bps = b;
        wallets = w;
    }

    function open() external {
        vm.prank(op);
        try mod.openCase(address(tok), deceased, deathVc) returns (uint256 id) {
            caseId = id;
        } catch {}
    }

    function plan(bool withPartition) external {
        if (caseId == 0) return;
        uint16[] memory b = withPartition ? bps : new uint16[](0);
        vm.prank(op);
        try mod.submitPlan(caseId, heirVc, taxVc, withPartition ? partVc : bytes32(0), heirs, b, wallets) {} catch {}
    }

    function revokeTax() external {
        if (!taxValid) return;
        vm.prank(taxOffice);
        anchors.revoke(taxVc);
        taxValid = false;
    }

    address issuer;
    address stranger;

    function setActors(address issuer_, address stranger_) external {
        issuer = issuer_;
        stranger = stranger_;
    }

    /// 有人直接把股份轉進模組地址（不經案件）：模組帳目不能因此被弄亂
    function strayTransfer(uint8 amt) external {
        uint256 bal = tok.balanceOf(stranger);
        if (bal == 0) return;
        vm.prank(stranger);
        try tok.transfer(address(mod), bound(amt, 1, bal)) {} catch {}
    }

    function closure(uint32 len) external {
        vm.prank(issuer);
        try mod.setClosurePeriod(address(tok), uint64(block.timestamp), uint64(block.timestamp) + uint64(bound(len, 1, 30 days))) {} catch {}
    }

    function warp(uint32 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 40 days));
    }

    function execute() external {
        if (caseId == 0) return;
        bool closed = mod.inClosure(address(tok));
        vm.prank(ap);
        try mod.execute(caseId) {
            if (!taxValid) executedWithoutTax = true;
            if (closed) executedInClosure = true;
        } catch {}
    }

    function cancel() external {
        if (caseId == 0) return;
        vm.prank(op);
        try mod.cancelCase(caseId) {} catch {}
    }
}

contract SuccessionInvariantTest is Base {
    Handler h;
    address[] holders;

    function setUp() public override {
        super.setUp();
        _anchorAll(true, true);
        h = new Handler(mod, anchors, tokA, opA, apA, taxOffice, deceased, [DEATH_VC, HEIR_VC, TAX_VC, PART_VC], heirs, bps, wallets);
        holders = [deceased, spouse, child1, child2, address(mod)];
        h.setActors(issuerA, child1);
        targetContract(address(h));
    }

    function invariant_supplyConserved() public view {
        uint256 s;
        for (uint256 i = 0; i < holders.length; i++) s += tokA.balanceOf(holders[i]);
        assertEq(s, tokA.totalSupply());
        assertEq(tokA.totalSupply(), 10_100);
    }

    /// 模組持有量 ≥ 帳上託管總數（外人直接轉入只會多、不會少；託管份額永遠領得出來）
    function invariant_escrowAccounting() public view {
        assertGe(tokA.balanceOf(address(mod)), mod.heldFor(address(tokA)));
    }

    function invariant_unqualifiedNeverReceives() public view {
        assertEq(tokA.balanceOf(child2), 0);
    }

    function invariant_noTransferWithoutTax() public view {
        assertFalse(h.executedWithoutTax());
    }

    function invariant_noTransferInClosure() public view {
        assertFalse(h.executedInClosure());
    }
}
