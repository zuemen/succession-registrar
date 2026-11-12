// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {CredentialAnchor} from "../src/CredentialAnchor.sol";
import {IdentityRegistry} from "../src/IdentityRegistry.sol";
import {Compliance} from "../src/Compliance.sol";
import {SecurityToken} from "../src/SecurityToken.sol";
import {SuccessionModule} from "../src/SuccessionModule.sol";

/// 共用場景：兩家發行公司（一般股、限專業投資人）各委任一家股務代理；被繼承人持有兩檔；三位繼承人。
abstract contract Base is Test {
    CredentialAnchor anchors;
    IdentityRegistry reg;
    SuccessionModule mod;
    SecurityToken tokA; // 一般股：KYC ≥ 2 即可持有
    SecurityToken tokB; // 限專業投資人
    Compliance compA;
    Compliance compB;

    address issuerA = makeAddr("issuerA"); // 發行公司 A
    address issuerB = makeAddr("issuerB");
    address opA = makeAddr("taA_operator"); // 股務代理 A 經辦
    address apA = makeAddr("taA_approver"); // 覆核
    address opB = makeAddr("taB_operator");
    address apB = makeAddr("taB_approver");
    address oracle = makeAddr("oracle"); // 寫 ME ID KYC 等級
    address household = makeAddr("household"); // 模擬戶政：死亡證明、繼承系統表
    address taxOffice = makeAddr("taxOffice"); // 模擬國稅局：完稅／免稅證明
    address notary = makeAddr("notary"); // 模擬公證：全體繼承人股份分配同意書
    address court = makeAddr("court");

    address deceased = makeAddr("deceased");
    address spouse;
    address child1;
    address child2; // KYC 只有 1 級 → 不合格
    uint256 spouseKey;
    uint256 child1Key;
    uint256 child2Key;

    bytes32 dDid = keccak256("did:me:deceased");
    bytes32 sDid = keccak256("did:me:spouse");
    bytes32 c1Did = keccak256("did:me:child1");
    bytes32 c2Did = keccak256("did:me:child2");

    bytes32 constant DEATH_VC = keccak256("vc:death");
    bytes32 constant HEIR_VC = keccak256("vc:heirship");
    bytes32 constant TAX_VC = keccak256("vc:tax");
    bytes32 constant PART_VC = keccak256("vc:partition");

    bytes32[] heirs;
    uint16[] bps;
    address[] wallets;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        (spouse, spouseKey) = makeAddrAndKey("spouse");
        (child1, child1Key) = makeAddrAndKey("child1");
        (child2, child2Key) = makeAddrAndKey("child2");
        anchors = new CredentialAnchor();
        anchors.setIssuer(household, (1 << 1) | (1 << 2));
        anchors.setIssuer(taxOffice, 1 << 3);
        anchors.setIssuer(notary, 1 << 4);
        anchors.setIssuer(court, 1 << 5);

        reg = new IdentityRegistry(true); // 示範註冊表（手動登記）；ME 原生路徑另見 MeGate.t.sol
        reg.setAgent(oracle, true);
        reg.setTrustedIssuer(1, oracle, true);
        reg.setTrustedIssuer(2, oracle, true);
        mod = new SuccessionModule(anchors);

        _kyc(deceased, dDid, 2, 1);
        _kyc(spouse, sDid, 2, 1);
        _kyc(child1, c1Did, 2, 0);
        _kyc(child2, c2Did, 1, 0);
        reg.setCustodian(address(mod), true);

        vm.startPrank(issuerA);
        compA = new Compliance(reg, false);
        tokA = new SecurityToken(unicode"示範甲公司普通股", "DEMO-A", reg, compA);
        compA.bindToken(address(tokA));
        tokA.addAgent(issuerA);
        tokA.setSuccessionModule(address(mod)); // 繼承鎖：設一次、模組同時成為 agent
        tokA.mint(deceased, 10_000);
        tokA.mint(child1, 100);
        mod.appointRegistrar(address(tokA), opA, apA);
        vm.stopPrank();

        vm.startPrank(issuerB);
        compB = new Compliance(reg, true);
        tokB = new SecurityToken(unicode"示範乙公司特別股", "DEMO-B", reg, compB);
        compB.bindToken(address(tokB));
        tokB.addAgent(issuerB);
        tokB.setSuccessionModule(address(mod));
        tokB.mint(deceased, 3_001);
        mod.appointRegistrar(address(tokB), opB, apB);
        vm.stopPrank();

        heirs = [sDid, c1Did, c2Did];
        bps = [uint16(3334), 3333, 3333];
        wallets = [spouse, child1, child2];
    }

    // 注意：sha256 是預編譯合約呼叫，會吃掉 vm.prank，所以先算好再 prank
    function _heirHash() internal view returns (bytes32) {
        return sha256(abi.encode(heirs));
    }

    function _courtHash() internal view returns (bytes32) {
        return sha256(abi.encode(heirs, bps, wallets));
    }

    function _kyc(address w, bytes32 did, uint256 level, uint256 pro) internal {
        vm.startPrank(oracle);
        reg.registerIdentity(w, did, 158);
        reg.setClaim(w, 1, level);
        reg.setClaim(w, 2, pro);
        vm.stopPrank();
    }

    function _anchorAll(bool withTax) internal {
        vm.prank(household);
        anchors.anchor(DEATH_VC, 1, dDid, bytes32(0));
        bytes32 hh = _heirHash();
        vm.prank(household);
        anchors.anchor(HEIR_VC, 2, dDid, hh);
        if (withTax) {
            vm.prank(taxOffice);
            anchors.anchor(TAX_VC, 3, dDid, keccak256("cleared"));
        }
    }

    function _open(SecurityToken t, address op) internal returns (uint256 id) {
        vm.prank(op);
        id = mod.openCase(address(t), deceased, DEATH_VC);
    }

    function _plan(uint256 id, address op) internal {
        vm.prank(op);
        mod.submitPlan(id, HEIR_VC, heirs, wallets);
    }

    function _tax(uint256 id, address op) internal {
        vm.prank(op);
        mod.attachTaxClearance(id, TAX_VC);
    }

    /// 受理 → 送件 → 補完稅 → 覆核登記公同共有
    function _toCommon(SecurityToken t, address op, address ap) internal returns (uint256 id) {
        id = _open(t, op);
        _plan(id, op);
        _tax(id, op);
        vm.prank(ap);
        mod.holdInCommon(id);
    }

    /// 撤件要兩個人：經辦提出、覆核核准
    function _cancel(uint256 id, address op, address ap) internal {
        vm.prank(op);
        mod.requestCancel(id);
        vm.prank(ap);
        mod.cancelCase(id);
    }

    function _propose(uint256 id, address op) internal {
        uint16[] memory b = bps;
        vm.prank(op);
        mod.proposePartition(id, b);
    }

    function _sign(uint256 key, uint256 id, uint256 idx) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s_) = vm.sign(key, mod.consentDigest(id, idx));
        return abi.encodePacked(r, s_, v);
    }

    function _consentAll(uint256 id) internal {
        mod.submitConsent(id, 0, _sign(spouseKey, id, 0));
        mod.submitConsent(id, 1, _sign(child1Key, id, 1));
        mod.submitConsent(id, 2, _sign(child2Key, id, 2));
    }

    /// 完整分割：登記共有 → 提案 → 全體簽 → 覆核分割
    function _fullPartition(SecurityToken t, address op, address ap) internal returns (uint256 id) {
        id = _toCommon(t, op, ap);
        _propose(id, op);
        _consentAll(id);
        vm.prank(ap);
        mod.executePartition(id, bytes32(0));
    }
}
