// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {CredentialAnchor} from "../src/CredentialAnchor.sol";
import {IdentityRegistry} from "../src/IdentityRegistry.sol";
import {Compliance} from "../src/Compliance.sol";
import {SecurityToken} from "../src/SecurityToken.sol";
import {SuccessionModule} from "../src/SuccessionModule.sol";

/// ME 原生閘門：正式註冊表只收「照 ME 鏈上 DidInfo＋主帳戶 auth 帳戶」的中繼；收股錢包由合約依規則 2b 算。
contract MeGateTest is Test {
    uint8 constant K0 = 0; // 主帳戶公鑰未上鏈
    uint8 constant K_COSMOS = 1;
    uint8 constant K_ETH = 2;
    uint256 constant G = 1e10;

    IdentityRegistry reg;
    address relayer = makeAddr("relayer");
    address agent = makeAddr("agent");
    bytes32 did = keccak256("did:me:1788228745702");
    address sub = makeAddr("sub_account");
    address mainC = makeAddr("main_cosmos"); // 有子帳戶的主帳戶（一定是 Cosmos 型）

    function setUp() public {
        reg = new IdentityRegistry(false);
        reg.setAgent(agent, true);
        reg.setTrustedIssuer(1, relayer, true);
        reg.setTrustedIssuer(2, relayer, true);
    }

    function _relay(bytes32 d, uint8 lvl, bool active, address s, address main, uint8 kt, uint64 h) internal {
        vm.prank(relayer);
        reg.relayDidInfo(d, lvl, active, s, main, kt, h);
    }

    function test_relay_bindsSubAccount_andRecordsHeight() public {
        vm.expectEmit(true, true, true, true, address(reg));
        emit IdentityRegistry.MeDidInfoRelayed(did, 2, true, sub, mainC, K_COSMOS, sub, 1, 5_263_237, relayer);
        _relay(did, 2, true, sub, mainC, K_COSMOS, 5_263_237);
        assertEq(reg.identity(sub), did);
        assertTrue(reg.isVerified(sub));
        (uint8 lvl, bool active, address s, uint64 h, address main, uint8 kt, address w, uint8 src) = reg.meDid(did);
        assertEq(lvl, 2);
        assertTrue(active);
        assertEq(s, sub);
        assertEq(h, 5_263_237);
        assertEq(main, mainC);
        assertEq(kt, K_COSMOS);
        assertEq(w, sub);
        assertEq(src, 1);
    }

    function test_manualPathsDisabled() public {
        vm.prank(agent);
        vm.expectRevert(IdentityRegistry.ManualIdentityDisabled.selector);
        reg.registerIdentity(makeAddr("other"), did, 158); // 不能把任意錢包綁到 ME ID
        _relay(did, 1, true, sub, mainC, K_COSMOS, 10);
        vm.prank(relayer);
        vm.expectRevert(IdentityRegistry.ManualIdentityDisabled.selector);
        reg.setClaim(sub, 1, 2); // KYC 等級不能手填
        vm.prank(relayer);
        reg.setClaim(sub, 2, 1); // 專業投資人資格（主題 2）不是 ME 欄位，仍由認定機構寫
    }

    function test_onlyTrustedRelayer_andNoStaleHeight() public {
        vm.prank(agent);
        vm.expectRevert(IdentityRegistry.NotTrustedIssuer.selector);
        reg.relayDidInfo(did, 2, true, sub, mainC, K_COSMOS, 10);
        _relay(did, 1, true, sub, mainC, K_COSMOS, 10);
        vm.prank(relayer);
        vm.expectRevert(IdentityRegistry.StaleMeHeight.selector);
        reg.relayDidInfo(did, 2, true, sub, mainC, K_COSMOS, 10); // 同高度或更舊的查詢不能覆蓋
        _relay(did, 2, true, sub, mainC, K_COSMOS, 11); // 鏈上升級後重查
        assertTrue(reg.isVerified(sub));
    }

    function test_inactiveOrNoSubAccount_notVerified() public {
        _relay(did, 2, false, sub, mainC, K_COSMOS, 10); // DID 不是 ACTIVE → 等級記 0
        assertFalse(reg.isVerified(sub));
        bytes32 noSub = keccak256("did:me:1788228745799");
        _relay(noSub, 2, true, address(0), makeAddr("cosmos_main_no_sub"), K_COSMOS, 10); // Cosmos 型、沒有子帳戶 → 沒有錢包
        (uint8 lvl,, address s,,,,,) = reg.meDid(noSub);
        assertEq(lvl, 2);
        assertEq(s, address(0));
    }

    // ---------------- 規則 2b：收股錢包 ----------------

    /// (1) 有 sub_account → 錢包＝sub_account、來源 1
    function test_rule2b_subAccount_source1() public {
        _relay(did, 2, true, sub, mainC, K_COSMOS, 10);
        (address w, uint8 src) = reg.walletOf(did);
        assertEq(w, sub);
        assertEq(src, 1);
        assertFalse(reg.contains(mainC), unicode"有子帳戶時主帳戶不登記");
    }

    /// (4) 沒有 sub、主帳戶鏈上公鑰是 Cosmos secp256k1 → 沒有錢包（主帳戶 20 bytes 沒有 EVM 私鑰）
    function test_rule2b_mainCosmosKey_noWallet() public {
        _relay(did, 2, true, address(0), mainC, K_COSMOS, 10);
        (address w, uint8 src) = reg.walletOf(did);
        assertEq(w, address(0));
        assertEq(src, 0);
        assertFalse(reg.contains(mainC));
        assertFalse(reg.isVerified(mainC));
        vm.prank(mainC);
        reg.proveMainAccount(did); // 測試裡 prank 能冒用；真鏈上 Cosmos 型位址送不出 EVM 交易（見合約註解）
        (w, src) = reg.walletOf(did);
        assertEq(src, 3);
    }

    /// (6) sub≠0 而主帳戶是 ethsecp256k1 → 不可能（鏈規則 108），拒收；型別 > 2 也拒收
    function test_inconsistentDidInfo_reverts() public {
        vm.prank(relayer);
        vm.expectRevert(IdentityRegistry.InconsistentDidInfo.selector);
        reg.relayDidInfo(did, 2, true, sub, makeAddr("eth_main"), K_ETH, 10);
        vm.prank(relayer);
        vm.expectRevert(IdentityRegistry.InconsistentDidInfo.selector);
        reg.relayDidInfo(did, 2, true, address(0), makeAddr("eth_main"), 3, 10);
    }

    /// (7) 錢包已被別的 ME ID 佔用 → WalletTaken（子帳戶、Keccak 主帳戶、自證都擋）
    function test_walletTaken() public {
        _relay(did, 2, true, sub, mainC, K_COSMOS, 10);
        vm.prank(relayer);
        vm.expectRevert(IdentityRegistry.WalletTaken.selector);
        reg.relayDidInfo(keccak256("did:me:other"), 2, true, sub, makeAddr("m2"), K_COSMOS, 11);
        vm.prank(relayer);
        vm.expectRevert(IdentityRegistry.WalletTaken.selector);
        reg.relayDidInfo(keccak256("did:me:other"), 2, true, address(0), sub, K_ETH, 11); // 別人的主帳戶剛好是這個子帳戶位址
        bytes32 d3 = keccak256("did:me:third");
        _relay(d3, 2, true, address(0), sub, K0, 11);
        vm.prank(sub);
        vm.expectRevert(IdentityRegistry.WalletTaken.selector);
        reg.proveMainAccount(d3);
    }

    /// (5) 只有主帳戶本人、沒有子帳戶、ACTIVE 才能自證
    function test_proveMainAccount_onlyMainAccount() public {
        address mainU = makeAddr("main_unknown");
        _relay(did, 2, true, address(0), mainU, K0, 10);
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(IdentityRegistry.NotMainAccount.selector);
        reg.proveMainAccount(did);
        vm.prank(relayer);
        vm.expectRevert(IdentityRegistry.NotMainAccount.selector);
        reg.proveMainAccount(did);
        vm.prank(mainU);
        vm.expectRevert(IdentityRegistry.NotMainAccount.selector);
        reg.proveMainAccount(keccak256("did:me:never_relayed"));
        // 有子帳戶 → 不能自證（用子帳戶）
        bytes32 d2 = keccak256("did:me:with_sub");
        _relay(d2, 2, true, sub, mainC, K_COSMOS, 10);
        vm.prank(mainC);
        vm.expectRevert(IdentityRegistry.NotMainAccount.selector);
        reg.proveMainAccount(d2);
        // 停用 → 不能自證
        bytes32 d4 = keccak256("did:me:inactive");
        address mainI = makeAddr("main_inactive");
        _relay(d4, 2, false, address(0), mainI, K0, 10);
        vm.prank(mainI);
        vm.expectRevert(IdentityRegistry.NotMainAccount.selector);
        reg.proveMainAccount(d4);
        // 本人 → 成功
        vm.expectEmit(true, true, true, true, address(reg));
        emit IdentityRegistry.MainAccountProven(did, mainU, 2);
        vm.prank(mainU);
        reg.proveMainAccount(did);
        (address w, uint8 src) = reg.walletOf(did);
        assertEq(w, mainU);
        assertEq(src, 3);
        assertTrue(reg.isVerified(mainU));
    }

    /// (8) 自證後再中繼（型別仍 0）保留錢包；停用或降級時聲明歸零；主帳戶變了就不再保留
    function test_proven_retainedOnRelay_claimFollowsKyc() public {
        address mainU = makeAddr("main_unknown");
        _relay(did, 2, true, address(0), mainU, K0, 10);
        vm.prank(mainU);
        reg.proveMainAccount(did);
        _relay(did, 2, true, address(0), mainU, K0, 11);
        (address w, uint8 src) = reg.walletOf(did);
        assertEq(w, mainU);
        assertEq(src, 3);
        assertTrue(reg.isVerified(mainU));
        _relay(did, 2, false, address(0), mainU, K0, 12); // 停用
        assertEq(reg.claim(mainU, 1), 0);
        assertFalse(reg.isVerified(mainU));
        _relay(did, 1, true, address(0), mainU, K0, 13); // 降級為 KYC 一級
        assertEq(reg.claim(mainU, 1), 1);
        assertFalse(reg.isVerified(mainU));
        _relay(did, 2, true, address(0), mainU, K_ETH, 14); // 公鑰上鏈後是 ethsecp256k1 → 來源 2
        (w, src) = reg.walletOf(did);
        assertEq(w, mainU);
        assertEq(src, 2);
        assertTrue(reg.isVerified(mainU));
        address other = makeAddr("main_changed");
        _relay(did, 2, true, address(0), other, K0, 15); // 主帳戶換了、型別未登記 → 沒有錢包、舊身分刪除
        (w, src) = reg.walletOf(did);
        assertEq(w, address(0));
        assertEq(src, 0);
        assertFalse(reg.contains(mainU));
        assertEq(reg.claim(mainU, 1), 0);
    }

    /// 自證過的主帳戶，之後鏈上出現子帳戶 → 改用子帳戶、主帳戶身分刪除
    function test_proven_thenSubAccount_switches() public {
        address mainU = makeAddr("main_unknown");
        _relay(did, 2, true, address(0), mainU, K0, 10);
        vm.prank(mainU);
        reg.proveMainAccount(did);
        _relay(did, 2, true, sub, mainU, K_COSMOS, 11);
        (address w, uint8 src) = reg.walletOf(did);
        assertEq(w, sub);
        assertEq(src, 1);
        assertFalse(reg.contains(mainU));
    }

    // ---------------- 端到端（放 storage 避免 stack too deep） ----------------
    CredentialAnchor anchors;
    SuccessionModule mod;
    SecurityToken tok;
    address issuer = makeAddr("issuer");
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
        reg.relayDidInfo(dDid, 2, true, dSub, makeAddr("d_main"), K_COSMOS, 100);
        reg.relayDidInfo(did, 2, true, sub, mainC, K_COSMOS, 100);
        reg.relayDidInfo(hDid, 2, true, hSub, makeAddr("h_main"), K_COSMOS, 100);
        vm.stopPrank();
        vm.startPrank(issuer);
        Compliance comp = new Compliance(reg, false);
        tok = new SecurityToken("T", "T", reg, comp);
        comp.bindToken(address(tok));
        tok.addAgent(issuer);
        tok.setSuccessionModule(address(mod));
        tok.mint(dSub, 1000);
        tok.removeAgent(issuer);
        mod.appointRegistrar(address(tok), op, ap);
        vm.stopPrank();
        vm.deal(issuer, 100 ether);
    }

    /// 錨點、受理、送件、完稅、登記共有、提案；withCourt 時同時錨法院裁判書（綁分割內容）
    function _toProposal(bool withCourt) internal returns (uint256 id) {
        bytes32 hh = sha256(abi.encode(heirs));
        bytes32 ch = sha256(abi.encode(heirs, bps, wallets));
        vm.startPrank(household);
        anchors.anchor(keccak256("death"), 1, dDid, bytes32(0));
        anchors.anchor(keccak256("heirs"), 2, dDid, hh);
        vm.stopPrank();
        vm.prank(taxOffice);
        anchors.anchor(keccak256("tax"), 3, dDid, bytes32(0));
        if (withCourt) {
            vm.prank(court);
            anchors.anchor(keccak256("court"), 5, dDid, ch);
        }
        vm.startPrank(op);
        id = mod.openCase(address(tok), dSub, keccak256("death"));
        mod.submitPlan(id, keccak256("heirs"), heirs, wallets);
        mod.attachTaxClearance(id, keccak256("tax"));
        vm.stopPrank();
        vm.prank(ap);
        mod.holdInCommon(id);
        vm.prank(op);
        mod.proposePartition(id, bps);
    }

    /// 端到端：正式註冊表下，分配給「不是註冊錢包」的位址一律進託管
    function test_module_paysOnlySubAccount() public {
        _deployCase();
        heirs = [did, hDid];
        wallets = [sub, makeAddr("not_the_sub_account")]; // 經辦登打錯（或被換掉）的錢包
        bps = [uint16(5000), 5000];
        uint256 id = _toProposal(true);
        vm.prank(ap);
        mod.executePartition(id, keccak256("court"));
        assertEq(tok.balanceOf(sub), 500);
        assertEq(tok.balanceOf(wallets[1]), 0);
        assertEq(mod.escrowed(id, hDid), 500, unicode"不是註冊錢包不撥，記在該 ME ID 名下託管");
    }

    /// (2) 無 sub、主帳戶 ethsecp256k1 → 錢包＝主帳戶、isVerified；法院裁判書案分割時直接收到股份＋股利
    function test_rule2b_mainEthKey_courtPartition_paysMainDirectly() public {
        _deployCase();
        bytes32 eDid = keccak256("did:me:1788228745704");
        address mainE = makeAddr("main_eth");
        _relay(eDid, 2, true, address(0), mainE, K_ETH, 101);
        (address w, uint8 src) = reg.walletOf(eDid);
        assertEq(w, mainE);
        assertEq(src, 2);
        assertTrue(reg.isVerified(mainE));
        heirs = [did, eDid];
        wallets = [sub, mainE];
        bps = [uint16(1), 2];
        uint256 id = _toProposal(true);
        vm.prank(issuer);
        mod.depositDividend{value: 3e16}(id);
        vm.prank(ap);
        mod.executePartition(id, keccak256("court"));
        assertEq(tok.balanceOf(mainE), 667); // 1000×2/3 的餘數給最後一位
        assertEq(tok.balanceOf(sub), 333);
        assertEq(mainE.balance, 2e16);
        assertEq(sub.balance, 1e16);
        assertEq(mod.escrowed(id, eDid), 0);
    }

    /// (3) 無 sub、主帳戶型別未登記 → 沒有錢包；submitPlan 填主帳戶 → 分割進託管；主帳戶自證後 claimEscrow 領回股份＋股利
    function test_rule2b_mainUnknownKey_escrow_thenProveAndClaim() public {
        _deployCase();
        bytes32 uDid = keccak256("did:me:1788228745705");
        address mainU = makeAddr("main_unknown");
        _relay(uDid, 2, true, address(0), mainU, K0, 101);
        (address w, uint8 src) = reg.walletOf(uDid);
        assertEq(w, address(0));
        assertEq(src, 0);
        assertFalse(reg.isVerified(mainU));
        heirs = [did, uDid];
        wallets = [sub, mainU]; // 經辦照註冊表：型別未登記填主帳戶
        bps = [uint16(1), 2];
        uint256 id = _toProposal(true);
        vm.prank(issuer);
        mod.depositDividend{value: 3e16 + 2 * G}(id);
        vm.prank(ap);
        mod.executePartition(id, keccak256("court"));
        assertEq(tok.balanceOf(mainU), 0, unicode"證明不了就不撥");
        assertEq(mod.escrowed(id, uDid), 667);
        uint256 escD = mod.escrowedDividend(id, uDid);
        assertEq(escD % G, 0);
        assertEq(mainU.balance, 0);

        vm.prank(mainU);
        vm.expectRevert(SuccessionModule.NothingEscrowed.selector);
        mod.claimEscrow(id); // 自證前：註冊表不認得這個位址
        vm.prank(mainU);
        reg.proveMainAccount(uDid);
        vm.prank(mainU);
        mod.claimEscrow(id);
        assertEq(tok.balanceOf(mainU), 667);
        assertEq(mainU.balance, escD);
        assertEq(mainU.balance % G, 0);
        assertEq(sub.balance % G, 0);
        assertEq(sub.balance + mainU.balance, 3e16 + 2 * G);
        assertEq(mod.heldFor(address(tok)), 0);
        assertEq(mod.dividendHeld(), 0);
    }

    /// (9) 型別未登記的主帳戶：自證前簽的 EIP-712 同意不算，自證後才算
    function test_consent_onlyAfterProveMainAccount() public {
        _deployCase();
        bytes32 uDid = keccak256("did:me:1788228745706");
        (address mainU, uint256 key) = makeAddrAndKey("main_unknown_signer");
        _relay(uDid, 2, true, address(0), mainU, K0, 101);
        heirs = [did, uDid];
        wallets = [sub, mainU];
        bps = [uint16(1), 1];
        uint256 id = _toProposal(false);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, mod.consentDigest(id, 1));
        bytes memory sig = abi.encodePacked(r, s, v);
        vm.expectRevert(SuccessionModule.BadSignature.selector);
        mod.submitConsent(id, 1, sig);
        vm.prank(mainU);
        reg.proveMainAccount(uDid);
        mod.submitConsent(id, 1, sig);
        assertTrue(mod.consented(id, 1, 1));
    }
}
