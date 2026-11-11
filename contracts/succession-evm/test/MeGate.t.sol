// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {CredentialAnchor} from "../src/CredentialAnchor.sol";
import {IdentityRegistry} from "../src/IdentityRegistry.sol";
import {Compliance} from "../src/Compliance.sol";
import {SecurityToken} from "../src/SecurityToken.sol";
import {SuccessionModule} from "../src/SuccessionModule.sol";

/// ME 原生閘門：正式註冊表只收「照 ME 鏈上 DidInfo」的中繼；受領錢包＝該 ME ID 的 sub_account。
contract MeGateTest is Test {
    IdentityRegistry reg;
    address relayer = makeAddr("relayer");
    address agent = makeAddr("agent");
    bytes32 did = keccak256("did:me:1788228745702");
    address sub = makeAddr("sub_account");

    function setUp() public {
        reg = new IdentityRegistry(false);
        reg.setAgent(agent, true);
        reg.setTrustedIssuer(1, relayer, true);
        reg.setTrustedIssuer(2, relayer, true);
    }

    function test_relay_bindsSubAccount_andRecordsHeight() public {
        vm.expectEmit(true, true, true, true, address(reg));
        emit IdentityRegistry.MeDidInfoRelayed(did, 2, true, sub, 5_263_237, relayer);
        vm.prank(relayer);
        reg.relayDidInfo(did, 2, true, sub, 5_263_237);
        assertEq(reg.identity(sub), did);
        assertTrue(reg.isVerified(sub));
        (uint8 lvl, bool active, address s, uint64 h) = reg.meDid(did);
        assertEq(lvl, 2);
        assertTrue(active);
        assertEq(s, sub);
        assertEq(h, 5_263_237);
    }

    function test_manualPathsDisabled() public {
        vm.prank(agent);
        vm.expectRevert(IdentityRegistry.ManualIdentityDisabled.selector);
        reg.registerIdentity(makeAddr("other"), did, 158); // 不能把任意錢包綁到 ME ID
        vm.prank(relayer);
        reg.relayDidInfo(did, 1, true, sub, 10);
        vm.prank(relayer);
        vm.expectRevert(IdentityRegistry.ManualIdentityDisabled.selector);
        reg.setClaim(sub, 1, 2); // KYC 等級不能手填
        vm.prank(relayer);
        reg.setClaim(sub, 2, 1); // 專業投資人資格（主題 2）不是 ME 欄位，仍由認定機構寫
    }

    function test_onlyTrustedRelayer_andNoStaleHeight() public {
        vm.prank(agent);
        vm.expectRevert(IdentityRegistry.NotTrustedIssuer.selector);
        reg.relayDidInfo(did, 2, true, sub, 10);
        vm.prank(relayer);
        reg.relayDidInfo(did, 1, true, sub, 10);
        vm.prank(relayer);
        vm.expectRevert(IdentityRegistry.StaleMeHeight.selector);
        reg.relayDidInfo(did, 2, true, sub, 10); // 同高度或更舊的查詢不能覆蓋
        vm.prank(relayer);
        reg.relayDidInfo(did, 2, true, sub, 11); // 鏈上升級後重查
        assertTrue(reg.isVerified(sub));
    }

    function test_inactiveOrNoSubAccount_notVerified() public {
        vm.prank(relayer);
        reg.relayDidInfo(did, 2, false, sub, 10); // DID 不是 ACTIVE → 等級記 0
        assertFalse(reg.isVerified(sub));
        bytes32 noSub = keccak256("did:me:2611110746176");
        vm.prank(relayer);
        reg.relayDidInfo(noSub, 2, true, address(0), 10); // 沒有子帳戶 → 沒有可收股的錢包
        (uint8 lvl,, address s,) = reg.meDid(noSub);
        assertEq(lvl, 2);
        assertEq(s, address(0));
    }

    function test_subAccountCannotBeTakenByAnotherDid() public {
        vm.prank(relayer);
        reg.relayDidInfo(did, 2, true, sub, 10);
        vm.prank(relayer);
        vm.expectRevert(IdentityRegistry.SubAccountTaken.selector);
        reg.relayDidInfo(keccak256("did:me:other"), 2, true, sub, 11);
    }

    // 端到端用的狀態（放 storage 避免 stack too deep）
    CredentialAnchor anchors;
    SuccessionModule mod;
    SecurityToken tok;
    address household = makeAddr("household");
    address taxOffice = makeAddr("taxOffice");
    address court = makeAddr("court");
    address op = makeAddr("op");
    address ap = makeAddr("ap");
    bytes32 dDid = keccak256("did:me:1788228745701");
    address dSub = makeAddr("deceased_sub");
    bytes32 hDid = keccak256("did:me:1788228745703");
    address hSub = makeAddr("heir2_sub");
    bytes32[] heirs;
    address[] wallets;
    uint16[] bps;

    function _deployCase() internal {
        anchors = new CredentialAnchor();
        anchors.setIssuer(household, (1 << 1) | (1 << 2));
        anchors.setIssuer(taxOffice, 1 << 3);
        anchors.setIssuer(court, 1 << 5);
        mod = new SuccessionModule(anchors);
        reg.setCustodian(address(mod), true);
        vm.startPrank(relayer);
        reg.relayDidInfo(dDid, 2, true, dSub, 100);
        reg.relayDidInfo(did, 2, true, sub, 100);
        reg.relayDidInfo(hDid, 2, true, hSub, 100);
        vm.stopPrank();
        address issuer = makeAddr("issuer");
        vm.startPrank(issuer);
        Compliance comp = new Compliance(reg, false);
        tok = new SecurityToken("T", "T", reg, comp);
        comp.bindToken(address(tok));
        tok.addAgent(issuer);
        tok.addAgent(address(mod));
        tok.mint(dSub, 1000);
        tok.removeAgent(issuer);
        mod.appointRegistrar(address(tok), op, ap);
        vm.stopPrank();
    }

    /// 端到端：正式註冊表下，分配給「不是 sub_account 的錢包」一律進託管
    function test_module_paysOnlySubAccount() public {
        _deployCase();
        heirs = [did, hDid];
        wallets = [sub, makeAddr("not_the_sub_account")]; // 經辦登打錯（或被換掉）的錢包
        bps = [uint16(5000), 5000];
        bytes32 hh = sha256(abi.encode(heirs));
        bytes32 ch = sha256(abi.encode(heirs, bps, wallets));
        vm.startPrank(household);
        anchors.anchor(keccak256("death"), 1, dDid, bytes32(0));
        anchors.anchor(keccak256("heirs"), 2, dDid, hh);
        vm.stopPrank();
        vm.prank(taxOffice);
        anchors.anchor(keccak256("tax"), 3, dDid, bytes32(0));
        vm.prank(court);
        anchors.anchor(keccak256("court"), 5, dDid, ch);

        vm.startPrank(op);
        uint256 id = mod.openCase(address(tok), dSub, keccak256("death"));
        mod.submitPlan(id, keccak256("heirs"), heirs, wallets);
        mod.attachTaxClearance(id, keccak256("tax"));
        vm.stopPrank();
        vm.prank(ap);
        mod.holdInCommon(id);
        vm.prank(op);
        mod.proposePartition(id, bps);
        vm.prank(ap);
        mod.executePartition(id, keccak256("court"));
        assertEq(tok.balanceOf(sub), 500);
        assertEq(tok.balanceOf(wallets[1]), 0);
        assertEq(mod.escrowed(id, hDid), 500, unicode"不是 sub_account 的錢包不撥，記在該 ME ID 名下託管");
    }
}
