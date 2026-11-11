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
    address spouse = makeAddr("spouse");
    address child1 = makeAddr("child1");
    address child2 = makeAddr("child2"); // KYC 只有 1 級 → 不合格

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
        anchors = new CredentialAnchor();
        anchors.setIssuer(household, (1 << 1) | (1 << 2));
        anchors.setIssuer(taxOffice, 1 << 3);
        anchors.setIssuer(notary, 1 << 4);
        anchors.setIssuer(court, 1 << 5);

        reg = new IdentityRegistry();
        reg.setAgent(oracle, true);
        reg.setTrustedIssuer(1, oracle, true);
        reg.setTrustedIssuer(2, oracle, true);
        mod = new SuccessionModule(anchors);

        _kyc(deceased, dDid, 2, 1);
        _kyc(spouse, sDid, 2, 1);
        _kyc(child1, c1Did, 2, 0);
        _kyc(child2, c2Did, 1, 0);
        _kyc(address(mod), keccak256("escrow:succession-registrar"), 2, 1);

        vm.startPrank(issuerA);
        compA = new Compliance(reg, false);
        tokA = new SecurityToken(unicode"示範甲公司普通股", "DEMO-A", reg, compA);
        compA.bindToken(address(tokA));
        tokA.addAgent(issuerA);
        tokA.addAgent(address(mod));
        tokA.mint(deceased, 10_000);
        tokA.mint(child1, 100);
        mod.appointRegistrar(address(tokA), opA, apA);
        vm.stopPrank();

        vm.startPrank(issuerB);
        compB = new Compliance(reg, true);
        tokB = new SecurityToken(unicode"示範乙公司特別股", "DEMO-B", reg, compB);
        compB.bindToken(address(tokB));
        tokB.addAgent(issuerB);
        tokB.addAgent(address(mod));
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

    function _partHash() internal view returns (bytes32) {
        return sha256(abi.encode(heirs, bps, wallets));
    }

    function _kyc(address w, bytes32 did, uint256 level, uint256 pro) internal {
        vm.startPrank(oracle);
        reg.registerIdentity(w, did, 158);
        reg.setClaim(w, 1, level);
        reg.setClaim(w, 2, pro);
        vm.stopPrank();
    }

    function _anchorAll(bool withTax, bool withPartition) internal {
        vm.prank(household);
        anchors.anchor(DEATH_VC, 1, dDid, bytes32(0));
        bytes32 hh = _heirHash();
        vm.prank(household);
        anchors.anchor(HEIR_VC, 2, dDid, hh);
        if (withTax) {
            vm.prank(taxOffice);
            anchors.anchor(TAX_VC, 3, dDid, keccak256("cleared"));
        }
        if (withPartition) {
            bytes32 ph = _partHash();
            vm.prank(notary);
            anchors.anchor(PART_VC, 4, dDid, ph);
        }
    }

    function _open(SecurityToken t, address op) internal returns (uint256 id) {
        vm.prank(op);
        id = mod.openCase(address(t), deceased, DEATH_VC);
    }

    function _plan(uint256 id, address op, bytes32 tax, bytes32 part) internal {
        uint16[] memory b = part == bytes32(0) ? new uint16[](0) : bps;
        vm.prank(op);
        mod.submitPlan(id, HEIR_VC, tax, part, heirs, b, wallets);
    }
}
