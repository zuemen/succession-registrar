// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Base} from "./Base.t.sol";
import {SuccessionModule} from "../src/SuccessionModule.sol";
import {SecurityToken} from "../src/SecurityToken.sol";

/// 第 5b 輪補洞（審查 P1-1）：登記公同共有之前，
///   (1) 發行公司改派股務代理後，新經辦／新覆核動不了進行中的案件（案件綁定受理當時的經辦與覆核）；
///   (2) 撤件要經辦提出、覆核核准兩個人，一個人撤不了。
/// 補洞前這兩條路都走得通：改派 → 新經辦一人撤件 → 發行公司 forcedTransfer 轉走被繼承人 10,000 股。
contract CaseBoundRegistrarTest is Base {
    address evilOp = makeAddr("newTA_operator");
    address evilAp = makeAddr("newTA_approver");

    function _reappoint() internal {
        vm.prank(issuerA);
        mod.appointRegistrar(address(tokA), evilOp, evilAp);
    }

    function _expectLocked() internal {
        vm.prank(issuerA);
        vm.expectRevert(SecurityToken.SuccessionLocked.selector);
        tokA.forcedTransfer(deceased, child1, 10_000);
    }

    /// 審查 PoC test_P1_1_issuerReappointCancelSteal 的步驟照搬：現在停在新經辦撤件那一步
    function test_P1_1_reappointThenCancel_blockedAtCancel() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA);
        _reappoint();
        vm.prank(evilOp);
        vm.expectRevert(SuccessionModule.NotApprover.selector);
        mod.cancelCase(id);
        _expectLocked();
        assertEq(tokA.balanceOf(deceased), 10_000);
    }

    /// 審查 PoC test_singleOperatorCancel_noFourEyes 的步驟照搬：原經辦一人撤件被擋
    function test_singleOperatorCancel_blocked() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA);
        _tax(id, opA);
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.NotApprover.selector);
        mod.cancelCase(id);
        _expectLocked();
        assertEq(tokA.balanceOf(child1), 100);
    }

    /// 改派後：新經辦、新覆核對進行中案件的每一個動作都被擋；發行公司強制過戶被繼承鎖擋；原股務代理把案件辦到分割完成
    function test_reappoint_newRegistrarCannotTouchOpenCase_originalFinishes() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA);
        _tax(id, opA);
        _reappoint();

        uint16[] memory b = bps;
        vm.startPrank(evilOp);
        vm.expectRevert(SuccessionModule.NotOperator.selector);
        mod.requestCancel(id);
        vm.expectRevert(SuccessionModule.NotApprover.selector);
        mod.cancelCase(id);
        vm.expectRevert(SuccessionModule.NotOperator.selector);
        mod.attachTaxClearance(id, TAX_VC);
        vm.expectRevert(SuccessionModule.NotOperator.selector);
        mod.proposePartition(id, b);
        vm.expectRevert(SuccessionModule.CaseAlreadyOpen.selector);
        mod.openCase(address(tokA), deceased, DEATH_VC); // 也不能對同一位被繼承人另開新案
        vm.stopPrank();

        vm.startPrank(evilAp);
        vm.expectRevert(SuccessionModule.NotOperator.selector);
        mod.requestCancel(id);
        vm.expectRevert(SuccessionModule.NotApprover.selector);
        mod.cancelCase(id);
        vm.expectRevert(SuccessionModule.NotApprover.selector);
        mod.holdInCommon(id);
        vm.stopPrank();

        _expectLocked();

        // 原股務代理照常辦完
        vm.prank(apA);
        mod.holdInCommon(id);
        vm.prank(evilAp);
        vm.expectRevert(SuccessionModule.NotApprover.selector);
        mod.executePartition(id, bytes32(0));
        _propose(id, opA);
        _consentAll(id);
        vm.prank(apA);
        mod.executePartition(id, bytes32(0));
        assertEq(uint8(mod.getCase(id).status), uint8(SuccessionModule.Status.Executed));
        assertEq(tokA.balanceOf(deceased), 0);
        assertEq(tokA.balanceOf(spouse) + tokA.balanceOf(child1) - 100 + mod.escrowed(id, c2Did), 10_000);
    }

    /// 發行公司把自己指成經辦也一樣：進行中的案件不認
    function test_reappoint_issuerAsOperator_stillBlocked() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        vm.prank(issuerA);
        mod.appointRegistrar(address(tokA), issuerA, evilAp);
        vm.prank(issuerA);
        vm.expectRevert(SuccessionModule.NotOperator.selector);
        mod.requestCancel(id);
        vm.prank(issuerA);
        vm.expectRevert(SuccessionModule.NotApprover.selector);
        mod.cancelCase(id);
        _expectLocked();
    }

    /// 覆核沒有經辦的申請就撤不了；覆核不能自己提申請
    function test_approverAlone_cannotCancel() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.CancelNotRequested.selector);
        mod.cancelCase(id);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.NotOperator.selector);
        mod.requestCancel(id);
        _plan(id, opA);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.CancelNotRequested.selector);
        mod.cancelCase(id);
        assertTrue(mod.isLocked(address(tokA), deceased));
    }

    /// 經辦提出＋覆核核准：撤件、解凍、解鎖（回到一般證券型代幣的規則）
    function test_twoStepCancel_unlocks() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA);
        vm.expectEmit(true, false, false, true, address(mod));
        emit SuccessionModule.CancelRequested(id, opA);
        vm.prank(opA);
        mod.requestCancel(id);
        assertTrue(mod.getCase(id).cancelRequested);
        assertTrue(mod.isLocked(address(tokA), deceased), unicode"只有申請還不解鎖");
        _expectLocked();
        vm.prank(apA);
        mod.cancelCase(id);
        assertEq(uint8(mod.getCase(id).status), uint8(SuccessionModule.Status.Cancelled));
        assertFalse(mod.getCase(id).cancelRequested);
        assertFalse(mod.isLocked(address(tokA), deceased));
        assertFalse(tokA.isFrozen(deceased));
        assertEq(mod.activeCase(address(tokA), deceased), 0);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.WrongStatus.selector);
        mod.cancelCase(id); // 不能重複撤
    }

    /// 申請之後經辦又推進案件（送件、補完稅、提分割案）→ 舊申請失效，覆核核准不了
    function test_cancelRequest_invalidatedByOperatorProgress() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);

        vm.prank(opA);
        mod.requestCancel(id);
        _plan(id, opA);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.CancelNotRequested.selector);
        mod.cancelCase(id);

        vm.prank(opA);
        mod.requestCancel(id);
        _tax(id, opA);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.CancelNotRequested.selector);
        mod.cancelCase(id);

        vm.prank(opA);
        mod.requestCancel(id);
        _propose(id, opA);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.CancelNotRequested.selector);
        mod.cancelCase(id);

        // 重提就可以
        _cancel(id, opA, apA);
        assertEq(uint8(mod.getCase(id).status), uint8(SuccessionModule.Status.Cancelled));
    }

    /// 申請之後才收到股利 → 覆核也核准不了（已有股利不能撤）；登記共有之後申請不再有用
    function test_cancelRequest_thenDividendOrCommon_cannotCancel() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA);
        _tax(id, opA);
        vm.prank(opA);
        mod.requestCancel(id);
        vm.deal(issuerA, 1 ether);
        vm.prank(issuerA);
        mod.depositDividend{value: 0.1 ether}(id);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.WrongStatus.selector);
        mod.cancelCase(id);
        vm.prank(apA);
        mod.holdInCommon(id);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.WrongStatus.selector);
        mod.cancelCase(id);
        assertTrue(mod.isLocked(address(tokA), deceased));
    }

    /// 改派只影響新案：新經辦能受理別的被繼承人的新案（案件記的是新股務代理），舊經辦不能再受理新案
    function test_reappoint_newRegistrarHandlesNewCasesOnly() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);

        address deceased2 = makeAddr("deceased2");
        bytes32 d2Did = keccak256("did:me:deceased2");
        bytes32 death2 = keccak256("vc:death2");
        _kyc(deceased2, d2Did, 2, 0);
        vm.prank(issuerA);
        tokA.mint(deceased2, 500);
        vm.prank(household);
        anchors.anchor(death2, 1, d2Did, bytes32(0));

        _reappoint();
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.NotOperator.selector);
        mod.openCase(address(tokA), deceased2, death2);
        vm.prank(evilOp);
        uint256 id2 = mod.openCase(address(tokA), deceased2, death2);

        SuccessionModule.Case memory c1 = mod.getCase(id);
        SuccessionModule.Case memory c2 = mod.getCase(id2);
        assertEq(c1.operator, opA);
        assertEq(c1.approver, apA);
        assertEq(c2.operator, evilOp);
        assertEq(c2.approver, evilAp);

        // 新案由新股務代理兩個人撤；舊股務代理碰不到新案
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.NotOperator.selector);
        mod.requestCancel(id2);
        vm.prank(evilOp);
        mod.requestCancel(id2);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.NotApprover.selector);
        mod.cancelCase(id2);
        vm.prank(evilAp);
        mod.cancelCase(id2);
        assertFalse(mod.isLocked(address(tokA), deceased2));
        assertTrue(mod.isLocked(address(tokA), deceased), unicode"舊案不受影響");
    }

    /// 模糊：不是本案經辦的人提不了撤件；經辦提出之後，不是本案覆核的人核准不了（不論發行公司有沒有把他改派成股務代理）
    function testFuzz_onlyCaseRegistrarCanCancel(address who, bool reappointToWho) public {
        vm.assume(who != opA && who != apA && who != address(0));
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA);
        if (reappointToWho) {
            address other = who == evilAp ? evilOp : evilAp;
            vm.prank(issuerA);
            mod.appointRegistrar(address(tokA), who, other);
        }
        vm.prank(who);
        vm.expectRevert(SuccessionModule.NotOperator.selector);
        mod.requestCancel(id);
        vm.prank(opA);
        mod.requestCancel(id);
        vm.prank(who);
        vm.expectRevert(SuccessionModule.NotApprover.selector);
        mod.cancelCase(id);
        assertTrue(mod.isLocked(address(tokA), deceased));
    }
}
