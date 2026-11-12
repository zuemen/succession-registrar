// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Base} from "./Base.t.sol";
import {EstateVault} from "../src/EstateVault.sol";
import {DemoERC20, DemoERC721} from "../src/DemoAssets.sol";
import {SuccessionModule} from "../src/SuccessionModule.sol";
import {SecurityToken} from "../src/SecurityToken.sol";

/// 轉帳時試圖重入金庫的 ERC-20（測防重入）
contract ReentrantERC20 is DemoERC20 {
    EstateVault public vault;
    uint256 public planId;
    bool public armed;
    bool public reentryBlocked;

    constructor() DemoERC20("Evil", "EVIL") {}

    function arm(EstateVault v, uint256 id) external {
        vault = v;
        planId = id;
        armed = true;
    }

    function transfer(address to, uint256 v) external override returns (bool) {
        if (armed) {
            try vault.distribute(planId, bytes32(0)) {} catch (bytes memory err) {
                if (bytes4(err) == EstateVault.Reentrancy.selector) reentryBlocked = true;
            }
        }
        _move(msg.sender, to, v);
        return true;
    }
}

/// 收 MEC 時試圖重入的錢包
contract ReentrantWallet {
    EstateVault public vault;
    bool public tried;

    function set(EstateVault v) external {
        vault = v;
    }

    receive() external payable {
        tried = true;
        vault.withdrawUnpaid(address(0)); // 會因 nonReentrant 失敗 → 整個 receive revert → 金庫記成待領
    }
}

abstract contract VaultBase is Base {
    EstateVault vault;
    DemoERC20 usd;
    DemoERC721 art;
    uint256 planId;
    uint256 constant G = 1e10;
    uint256 constant MEC_IN = 1_000_000 * G; // 0.01 ETH 等級，整數 umec
    uint256 constant USD_IN = 1_000 ether + 1; // 刻意除不盡
    bytes32 constant NFT_COURT_VC = keccak256("vc:nft-court");

    function setUp() public virtual override {
        super.setUp();
        vault = new EstateVault(mod);
        usd = new DemoERC20("Demo USD", "dUSD");
        art = new DemoERC721("Demo Art", "dART");
        usd.mint(deceased, 10_000 ether);
        art.mint(deceased, 1);
        art.mint(deceased, 2);
        vm.deal(deceased, 10 ether);
        // 模組的 bps 改成好算的份數 [2,1,1]：配偶 1/2、子女各 1/4
        bps = [uint16(2), 1, 1];
        bytes32[] memory hints = new bytes32[](3);
        (hints[0], hints[1], hints[2]) = (sDid, c1Did, c2Did);
        vm.prank(deceased);
        planId = vault.setupPlan(address(tokA), hints);
    }

    function _depositAll() internal {
        vm.startPrank(deceased);
        vault.depositMEC{value: MEC_IN}(planId);
        usd.approve(address(vault), USD_IN);
        vault.depositERC20(planId, address(usd), USD_IN);
        art.approve(address(vault), 1);
        vault.depositNFT(planId, address(art), 1);
        art.approve(address(vault), 2);
        vault.depositNFT(planId, address(art), 2);
        vm.stopPrank();
    }

    /// 案件到「已提案」：受理、送件、完稅、共有、提案 [2,1,1]
    function _toProposed() internal returns (uint256 id) {
        _anchorAll(true);
        id = _toCommon(tokA, opA, apA);
        _propose(id, opA);
    }

    function _alloc(uint8 a, uint8 b) internal {
        uint8[] memory idx = new uint8[](2);
        (idx[0], idx[1]) = (a, b);
        vm.prank(opA);
        vault.setNftAllocation(planId, idx);
    }

    function _vsign(uint256 key, uint256 idx) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s_) = vm.sign(key, vault.estateConsentDigest(planId, idx));
        return abi.encodePacked(r, s_, v);
    }

    function _vconsentAll() internal {
        vault.submitEstateConsent(planId, 0, _vsign(spouseKey, 0));
        vault.submitEstateConsent(planId, 1, _vsign(child1Key, 1));
        vault.submitEstateConsent(planId, 2, _vsign(child2Key, 2));
    }

    function _snap() internal view returns (uint256 m, uint256 u, address o1, address o2) {
        return (address(vault).balance, usd.balanceOf(address(vault)), art.ownerOf(1), art.ownerOf(2));
    }

    function _assertBooks() internal view {
        assertEq(address(vault).balance, vault.mecHeld(), "MEC books");
        assertEq(usd.balanceOf(address(vault)), vault.erc20Held(address(usd)), "ERC20 books");
    }
}

contract EstateVaultTest is VaultBase {
    // ---------------- 生前設定 ----------------

    function test_setupRecordsMeIdAndHints() public view {
        (address o, address t, bytes32 did, uint8 st,,,) = vault.planInfo(planId);
        assertEq(o, deceased);
        assertEq(t, address(tokA));
        assertEq(did, dDid, "ME ID recorded");
        assertEq(st, 1);
        (,, bytes32[] memory hints) = vault.planAssets(planId);
        assertEq(hints.length, 3);
        assertEq(vault.planOf(deceased, address(tokA)), planId);
    }

    function test_setupRejects() public {
        vm.prank(deceased);
        vm.expectRevert(EstateVault.PlanExists.selector);
        vault.setupPlan(address(tokA), new bytes32[](0));
        vm.prank(spouse);
        vm.expectRevert();
        vault.setupPlan(address(usd), new bytes32[](0)); // 不是綁本模組的證券型代幣
    }

    function test_depositAndWithdrawWhileAlive() public {
        _depositAll();
        _assertBooks();
        assertEq(address(vault).balance, MEC_IN);
        assertEq(art.ownerOf(1), address(vault));
        vm.startPrank(deceased);
        vault.withdraw(planId, 0, address(0), 100 * G);
        vault.withdraw(planId, 1, address(usd), 1 ether);
        vault.withdraw(planId, 2, address(art), 2);
        vm.stopPrank();
        assertEq(address(vault).balance, MEC_IN - 100 * G);
        assertEq(usd.balanceOf(address(vault)), USD_IN - 1 ether);
        assertEq(art.ownerOf(2), deceased);
        _assertBooks();
    }

    function test_depositRejects() public {
        vm.prank(deceased);
        vm.expectRevert(EstateVault.NotGranular.selector);
        vault.depositMEC{value: G + 1}(planId);
        vm.deal(spouse, 1 ether);
        vm.prank(spouse);
        vm.expectRevert(EstateVault.NotOwner.selector);
        vault.depositMEC{value: G}(planId);
        vm.prank(deceased);
        vm.expectRevert(EstateVault.BadToken.selector);
        vault.depositERC20(planId, address(tokA), 1); // 股份走模組，不進金庫
        // 直接轉 MEC 給金庫不收（沒有 receive）
        vm.prank(deceased);
        (bool ok,) = address(vault).call{value: G}("");
        assertFalse(ok);
    }

    function test_nonOwnerCannotWithdraw() public {
        _depositAll();
        address[5] memory who = [opA, apA, issuerA, address(this), spouse];
        for (uint256 i = 0; i < who.length; i++) {
            vm.prank(who[i]);
            vm.expectRevert(EstateVault.NotOwner.selector);
            vault.withdraw(planId, 0, address(0), G);
        }
    }

    // ---------------- 鎖定 ----------------

    function test_lockOnDeathBlocksOwnerWithdraw() public {
        _depositAll();
        vm.expectRevert(EstateVault.InvalidDeath.selector);
        vault.lockOnDeath(planId, DEATH_VC); // 還沒錨定
        _anchorAll(false);
        vault.lockOnDeath(planId, DEATH_VC);
        assertTrue(vault.isLocked(planId));
        vm.prank(deceased);
        vm.expectRevert(EstateVault.IsLocked.selector);
        vault.withdraw(planId, 0, address(0), G);
        vm.prank(deceased);
        vm.expectRevert(EstateVault.IsLocked.selector);
        vault.depositMEC{value: G}(planId);
        // 誤報死亡：戶政撤銷錨點、沒有案件 → 自動解鎖，本人可撤回
        vm.prank(household);
        anchors.revoke(DEATH_VC);
        assertFalse(vault.isLocked(planId));
        vm.prank(deceased);
        vault.withdraw(planId, 0, address(0), G);
    }

    function test_openCaseLocksEvenWithoutLockCall() public {
        _depositAll();
        _anchorAll(true);
        _open(tokA, opA);
        assertTrue(vault.isLocked(planId));
        vm.prank(deceased);
        vm.expectRevert(EstateVault.IsLocked.selector);
        vault.withdraw(planId, 2, address(art), 1);
    }

    // ---------------- 主線：全體簽 → 分割 → 一筆分出 ----------------

    function test_fullFlow_allSign_distributeOnce() public {
        _depositAll();
        uint256 id = _toProposed();
        _alloc(1, 2); // NFT#1 → 子女1、NFT#2 → 子女2（資格不足 → 託管）
        _vconsentAll();
        _consentAll(id);
        vm.prank(apA);
        mod.executePartition(id, bytes32(0));

        uint256 sBefore = spouse.balance;
        uint256 c1Before = child1.balance;
        vm.prank(makeAddr("anyone"));
        vault.distribute(planId, bytes32(0));

        // MEC [2,1,1]：配偶 500,000 umec、子女1 250,000、子女2（不合格）250,000 進託管
        assertEq(spouse.balance - sBefore, MEC_IN / 2);
        assertEq(child1.balance - c1Before, MEC_IN / 4);
        assertEq(vault.escrowMec(planId, c2Did), MEC_IN / 4);
        // ERC-20：除不盡的 1 wei 給最後一位（子女2，託管）
        assertEq(usd.balanceOf(spouse), USD_IN / 2);
        assertEq(usd.balanceOf(child1), USD_IN / 4);
        assertEq(vault.escrowErc20(planId, c2Did, address(usd)), USD_IN - USD_IN / 2 - USD_IN / 4);
        assertEq(art.ownerOf(1), child1);
        assertEq(art.ownerOf(2), address(vault));
        assertEq(vault.escrowedNftCount(planId, c2Did), 1);
        // 股份由模組同一份 bps 分出
        assertEq(tokA.balanceOf(spouse), 5_000);
        assertEq(vault.mecHeld(), MEC_IN / 4);
        _assertBooks();
        (,,, uint8 st,,,) = vault.planInfo(planId);
        assertEq(st, 2);
        // 不能再分一次
        vm.expectRevert(EstateVault.BadPlan.selector);
        vault.distribute(planId, bytes32(0));
    }

    function test_missingOneModuleConsent_nothingMoves() public {
        _depositAll();
        uint256 id = _toProposed();
        _alloc(0, 1);
        _vconsentAll();
        mod.submitConsent(id, 0, _sign(spouseKey, id, 0));
        mod.submitConsent(id, 1, _sign(child1Key, id, 1));
        (uint256 m, uint256 u, address o1, address o2) = _snap();
        vm.prank(apA);
        vm.expectRevert(abi.encodeWithSelector(SuccessionModule.ConsentsIncomplete.selector, 2, 3));
        mod.executePartition(id, bytes32(0));
        vm.expectRevert(EstateVault.WrongCaseStatus.selector);
        vault.distribute(planId, bytes32(0));
        (uint256 m2, uint256 u2, address p1, address p2) = _snap();
        assertEq(m2, m);
        assertEq(u2, u);
        assertEq(p1, o1);
        assertEq(p2, o2);
        assertEq(tokA.balanceOf(address(mod)), 10_000); // 股份也還在共有帳
    }

    function test_missingOneEstateConsent_vaultDoesNotMove() public {
        _depositAll();
        uint256 id = _toProposed();
        _alloc(0, 1);
        vault.submitEstateConsent(planId, 0, _vsign(spouseKey, 0));
        vault.submitEstateConsent(planId, 1, _vsign(child1Key, 1));
        _consentAll(id);
        vm.prank(apA);
        mod.executePartition(id, bytes32(0));
        (uint256 m, uint256 u,,) = _snap();
        vm.expectRevert(abi.encodeWithSelector(EstateVault.ConsentsIncomplete.selector, 2, 3));
        vault.distribute(planId, bytes32(0));
        (uint256 m2, uint256 u2, address p1, address p2) = _snap();
        assertEq(m2, m);
        assertEq(u2, u);
        assertEq(p1, address(vault));
        assertEq(p2, address(vault));
        // 第三人補簽 → 分出
        vault.submitEstateConsent(planId, 2, _vsign(child2Key, 2));
        vault.distribute(planId, bytes32(0));
        assertEq(art.ownerOf(1), spouse);
    }

    function test_noNfts_onlyModuleConsentNeeded() public {
        vm.startPrank(deceased);
        vault.depositMEC{value: MEC_IN}(planId);
        vm.stopPrank();
        uint256 id = _toProposed();
        _consentAll(id);
        vm.prank(apA);
        mod.executePartition(id, bytes32(0));
        vault.distribute(planId, bytes32(0));
        assertEq(vault.escrowMec(planId, c2Did), MEC_IN / 4);
        _assertBooks();
    }

    function test_allocationStaleAfterNewProposal() public {
        _depositAll();
        uint256 id = _toProposed();
        _alloc(0, 1);
        _vconsentAll();
        _propose(id, opA); // 換提案：序號 2
        _consentAll(id);
        vm.prank(apA);
        mod.executePartition(id, bytes32(0));
        vm.expectRevert(EstateVault.BadAllocation.selector);
        vault.distribute(planId, bytes32(0));
        // 分割後重新登記（綁最終提案）→ 舊同意不算，要全體重簽
        _alloc(0, 1);
        vm.expectRevert(abi.encodeWithSelector(EstateVault.ConsentsIncomplete.selector, 0, 3));
        vault.distribute(planId, bytes32(0));
        _vconsentAll();
        vault.distribute(planId, bytes32(0));
        assertEq(art.ownerOf(1), spouse);
        assertEq(art.ownerOf(2), child1);
    }

    function test_allocationOnlyCaseOperator() public {
        _depositAll();
        _toProposed();
        uint8[] memory idx = new uint8[](2);
        address[3] memory who = [apA, issuerA, deceased];
        for (uint256 i = 0; i < 3; i++) {
            vm.prank(who[i]);
            vm.expectRevert(EstateVault.NotOperator.selector);
            vault.setNftAllocation(planId, idx);
        }
        idx = new uint8[](1);
        vm.prank(opA);
        vm.expectRevert(EstateVault.BadAllocation.selector);
        vault.setNftAllocation(planId, idx); // 數量不符
    }

    function test_estateConsentBadSigner() public {
        _depositAll();
        _toProposed();
        _alloc(0, 1);
        bytes memory wrong = _vsign(child1Key, 0);
        bytes memory right = _vsign(spouseKey, 0);
        vm.expectRevert(EstateVault.BadSignature.selector);
        vault.submitEstateConsent(planId, 0, wrong);
        vault.submitEstateConsent(planId, 0, right);
        vm.expectRevert(EstateVault.AlreadyConsented.selector);
        vault.submitEstateConsent(planId, 0, right);
        // 改歸屬 → 舊簽章作廢（hash 變了，計數從 0 開始）
        (,, bytes32 h1) = vault.allocationOf(planId);
        _alloc(1, 0);
        (,, bytes32 h2) = vault.allocationOf(planId);
        assertTrue(h1 != h2);
        assertEq(vault.estateConsentCount(h2), 0);
    }

    function test_nftByCourtRuling() public {
        _depositAll();
        uint256 id = _toProposed();
        _alloc(0, 0);
        _consentAll(id);
        vm.prank(apA);
        mod.executePartition(id, bytes32(0));
        (,, bytes32 h) = vault.allocationOf(planId);
        bytes32 ch = sha256(abi.encode(planId, h));
        vm.prank(court);
        anchors.anchor(NFT_COURT_VC, 5, dDid, ch);
        vault.distribute(planId, NFT_COURT_VC);
        assertEq(art.ownerOf(1), spouse);
        assertEq(art.ownerOf(2), spouse);
    }

    // ---------------- 託管領回 ----------------

    function test_escrowClaimByBoundWallet() public {
        test_fullFlow_allSign_distributeOnce();
        vm.prank(child2);
        vm.expectRevert(EstateVault.NotHeirWallet.selector); // KYC 1，未驗證
        vault.claimEscrow(planId, c2Did);
        vm.prank(child1);
        vm.expectRevert(EstateVault.NotHeirWallet.selector); // 別人的 ME ID
        vault.claimEscrow(planId, c2Did);
        vm.prank(oracle);
        reg.setClaim(child2, 1, 2); // 取得資格
        uint256 b = child2.balance;
        vm.prank(child2);
        vault.claimEscrow(planId, c2Did);
        assertEq(child2.balance - b, MEC_IN / 4);
        assertEq(usd.balanceOf(child2), USD_IN - USD_IN / 2 - USD_IN / 4);
        assertEq(art.ownerOf(2), child2);
        assertEq(vault.mecHeld(), 0);
        assertEq(address(vault).balance, 0);
        assertEq(usd.balanceOf(address(vault)), 0);
        vm.prank(child2);
        vm.expectRevert(EstateVault.NothingToClaim.selector);
        vault.claimEscrow(planId, c2Did);
    }

    // ---------------- 撤件退回 ----------------

    function test_cancelRefund_onlyAfterDeathRevoked() public {
        _depositAll();
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        vault.bindCase(planId);
        _cancel(id, opA, apA);
        // 死亡錨點仍有效 → 不退（不把資產交給持有死者私鑰的人）
        assertTrue(vault.isLocked(planId));
        vm.expectRevert(EstateVault.IsLocked.selector);
        vault.refund(planId);
        vm.prank(household);
        anchors.revoke(DEATH_VC);
        uint256 b = deceased.balance;
        vault.refund(planId);
        assertEq(deceased.balance - b, MEC_IN);
        assertEq(usd.balanceOf(deceased), 10_000 ether);
        assertEq(art.ownerOf(1), deceased);
        assertEq(address(vault).balance, 0);
        _assertBooks();
    }

    function test_cancelThenRebindNewCase() public {
        _depositAll();
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        vault.bindCase(planId);
        vm.expectRevert(EstateVault.WrongCaseStatus.selector);
        vault.bindCase(planId); // 進行中不能換綁
        _cancel(id, opA, apA);
        uint256 id2 = _open(tokA, opA);
        vault.bindCase(planId);
        (,,,, uint256 bound,,) = vault.planInfo(planId);
        assertEq(bound, id2);
        vm.expectRevert(EstateVault.WrongCaseStatus.selector);
        vault.refund(planId); // 新案件不是撤件狀態
    }

    function test_refundRequiresCancelledCase() public {
        _depositAll();
        vm.expectRevert(EstateVault.WrongCaseStatus.selector);
        vault.refund(planId);
    }

    // ---------------- 授權式（只 approve 不存入） ----------------

    function test_collectApprovedAfterLock() public {
        vm.startPrank(deceased);
        vault.registerERC20Approval(planId, address(usd));
        usd.approve(address(vault), 3_000 ether);
        vm.stopPrank();
        vm.expectRevert(EstateVault.NotLocked.selector);
        vault.collect(planId);
        _anchorAll(false);
        vault.lockOnDeath(planId, DEATH_VC);
        vault.collect(planId);
        assertEq(vault.erc20Of(planId, address(usd)), 3_000 ether);
        assertEq(usd.balanceOf(deceased), 7_000 ether);
        _assertBooks();
    }

    // ---------------- 防重入 ----------------

    function test_reentrantTokenBlocked() public {
        ReentrantERC20 evil = new ReentrantERC20();
        evil.mint(deceased, 100);
        vm.startPrank(deceased);
        vault.depositMEC{value: MEC_IN}(planId);
        evil.approve(address(vault), 100);
        vault.depositERC20(planId, address(evil), 100);
        vm.stopPrank();
        evil.arm(vault, planId);
        uint256 id = _toProposed();
        _consentAll(id);
        vm.prank(apA);
        mod.executePartition(id, bytes32(0));
        vault.distribute(planId, bytes32(0));
        assertTrue(evil.reentryBlocked(), "reentry should hit nonReentrant");
        assertEq(address(vault).balance, vault.mecHeld());
    }

    function test_reentrantWalletGetsUnpaid() public {
        ReentrantWallet w = new ReentrantWallet();
        w.set(vault);
        // 換一個情境：配偶的錢包是會重入的合約
        vm.prank(oracle);
        reg.registerIdentity(address(w), sDid, 158);
        vm.prank(oracle);
        reg.setClaim(address(w), 1, 2);
        wallets = [address(w), child1, child2];
        vm.prank(deceased);
        vault.depositMEC{value: MEC_IN}(planId);
        uint256 id = _toProposed();
        // 配偶的同意由合約錢包給不出 EIP-712 → 改走法院裁判書
        bytes32 ch = _courtHash();
        vm.prank(court);
        anchors.anchor(PART_VC, 5, dDid, ch);
        vm.prank(apA);
        mod.executePartition(id, PART_VC);
        vault.distribute(planId, bytes32(0));
        assertTrue(address(w).balance == 0);
        assertEq(vault.unpaidMec(address(w)), MEC_IN / 2);
        _assertBooks();
    }

    // ---------------- 模糊：份數與金額守恆、1e10 粒度 ----------------

    function testFuzz_splitConservesAndGranular(uint64 umec, uint96 usdAmt, uint16 a, uint16 b, uint16 c) public {
        umec = uint64(bound(umec, 1, 1e12));
        usdAmt = uint96(bound(usdAmt, 1, 10_000 ether));
        a = uint16(bound(a, 0, 10_000));
        b = uint16(bound(b, 0, 10_000));
        c = uint16(bound(c, 1, 10_000));
        bps = [a, b, c];
        uint256 mecIn = uint256(umec) * G;
        vm.deal(deceased, mecIn);
        vm.startPrank(deceased);
        vault.depositMEC{value: mecIn}(planId);
        usd.approve(address(vault), usdAmt);
        vault.depositERC20(planId, address(usd), usdAmt);
        vm.stopPrank();
        uint256 id = _toProposed();
        _consentAll(id);
        uint256 s0 = spouse.balance;
        uint256 c0 = child1.balance;
        vm.prank(apA);
        mod.executePartition(id, bytes32(0));
        // 模組股利 0 → 只有金庫的 MEC 進帳
        vault.distribute(planId, bytes32(0));
        uint256 gotS = spouse.balance - s0;
        uint256 gotC1 = child1.balance - c0;
        uint256 esc = vault.escrowMec(planId, c2Did);
        assertEq(gotS + gotC1 + esc, mecIn, "MEC conserved");
        assertEq(gotS % G, 0);
        assertEq(gotC1 % G, 0);
        assertEq(esc % G, 0);
        assertEq(usd.balanceOf(spouse) + usd.balanceOf(child1) + vault.escrowErc20(planId, c2Did, address(usd)), usdAmt);
        _assertBooks();
    }

    function testFuzz_strangerCannotExtractBeforePartition(address who, uint8 kind) public {
        vm.assume(who != deceased);
        _depositAll();
        _toProposed();
        (uint256 m, uint256 u, address o1, address o2) = _snap();
        vm.startPrank(who);
        try vault.withdraw(planId, kind % 3, kind % 3 == 1 ? address(usd) : address(art), kind % 3 == 0 ? G : 1) {} catch {}
        try vault.distribute(planId, bytes32(0)) {} catch {}
        try vault.refund(planId) {} catch {}
        try vault.claimEscrow(planId, sDid) {} catch {}
        try vault.withdrawUnpaid(address(0)) {} catch {}
        try vault.withdrawUnpaid(address(usd)) {} catch {}
        try vault.collect(planId) {} catch {}
        vm.stopPrank();
        // 本人自己也提不出（已鎖定）
        vm.prank(deceased);
        try vault.withdraw(planId, 0, address(0), G) {} catch {}
        (uint256 m2, uint256 u2, address p1, address p2) = _snap();
        assertEq(m2, m);
        assertEq(u2, u);
        assertEq(p1, o1);
        assertEq(p2, o2);
    }
}

/// 不變量：隨機動作（含不合法）之後，金庫帳實相符；分割前（少一人簽）金庫一樣都不動。
contract VaultHandler is Test {
    EstateVault vault;
    SuccessionModule mod;
    DemoERC20 usd;
    address[] actors;
    uint256 planId;
    uint256 caseId;
    uint256 public calls;

    constructor(EstateVault v, SuccessionModule m, DemoERC20 u, address[] memory a, uint256 p, uint256 c) {
        vault = v;
        mod = m;
        usd = u;
        actors = a;
        planId = p;
        caseId = c;
    }

    function _who(uint256 s) internal view returns (address) {
        return actors[s % actors.length];
    }

    function withdraw(uint256 s, uint8 kind, uint256 amt) external {
        calls++;
        vm.prank(_who(s));
        try vault.withdraw(planId, kind % 3, kind % 3 == 1 ? address(usd) : address(0), (amt % 100) * 1e10) {} catch {}
    }

    function distribute(uint256 s) external {
        calls++;
        vm.prank(_who(s));
        try vault.distribute(planId, bytes32(0)) {} catch {}
    }

    function refund(uint256 s) external {
        calls++;
        vm.prank(_who(s));
        try vault.refund(planId) {} catch {}
    }

    function claim(uint256 s, bytes32 did) external {
        calls++;
        vm.prank(_who(s));
        try vault.claimEscrow(planId, did) {} catch {}
    }

    function unpaid(uint256 s) external {
        calls++;
        vm.prank(_who(s));
        try vault.withdrawUnpaid(address(0)) {} catch {}
    }

    function execute(uint256 s) external {
        calls++;
        vm.prank(_who(s));
        try mod.executePartition(caseId, bytes32(0)) {} catch {}
    }

    function collect(uint256 s) external {
        calls++;
        vm.prank(_who(s));
        try vault.collect(planId) {} catch {}
    }
}

contract EstateVaultInvariant is VaultBase {
    VaultHandler h;
    uint256 m0;
    uint256 u0;

    function setUp() public override {
        super.setUp();
        _depositAll();
        uint256 id = _toProposed();
        _alloc(1, 2);
        _vconsentAll(); // 金庫那份全簽了
        // 模組那份只簽 2/3：少一人
        mod.submitConsent(id, 0, _sign(spouseKey, id, 0));
        mod.submitConsent(id, 1, _sign(child1Key, id, 1));
        address[] memory a = new address[](8);
        (a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7]) =
            (deceased, opA, apA, issuerA, spouse, child1, child2, address(this));
        h = new VaultHandler(vault, mod, usd, a, planId, id);
        targetContract(address(h));
        m0 = address(vault).balance;
        u0 = usd.balanceOf(address(vault));
    }

    function invariant_booksMatch() public view {
        _assertBooks();
    }

    function invariant_missingOneSignature_nothingMoves() public view {
        assertEq(address(vault).balance, m0);
        assertEq(usd.balanceOf(address(vault)), u0);
        assertEq(art.ownerOf(1), address(vault));
        assertEq(art.ownerOf(2), address(vault));
        assertEq(vault.mecHeld(), MEC_IN);
        assertEq(vault.erc20Of(planId, address(usd)), USD_IN);
        assertEq(tokA.balanceOf(address(mod)), 10_000);
    }
}
