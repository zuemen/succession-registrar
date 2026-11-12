// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Base} from "./Base.t.sol";
import {SuccessionModule} from "../src/SuccessionModule.sol";
import {SecurityToken} from "../src/SecurityToken.sol";
import {Compliance} from "../src/Compliance.sol";

/// 繼承鎖：守住唯一主打——案件進行中，發行公司也不能單方過戶。
contract SuccessionLockTest is Base {
    /// 發行公司把自己移除後再加回 agent（攻擊者能做的最強動作），然後試著強轉
    function _issuerReAddsAgent() internal {
        vm.startPrank(issuerA);
        tokA.removeAgent(issuerA);
        tokA.addAgent(issuerA);
        vm.stopPrank();
    }

    function _expectLockedForced(address from, uint256 amt) internal {
        vm.prank(issuerA);
        vm.expectRevert(SecurityToken.SuccessionLocked.selector);
        tokA.forcedTransfer(from, child1, amt);
    }

    function test_lock_opened_issuerForcedTransferBlocked() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        assertTrue(mod.isLocked(address(tokA), deceased));
        _issuerReAddsAgent();
        _expectLockedForced(deceased, 10_000);
        (uint8 st,,,,,) = mod.caseStatus(id);
        assertEq(st, uint8(SuccessionModule.Status.Opened));
        assertEq(tokA.balanceOf(deceased), 10_000);
    }

    function test_lock_planned_issuerForcedTransferBlocked() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA);
        _issuerReAddsAgent();
        _expectLockedForced(deceased, 1);
        (uint8 st,, uint256 n,,,) = mod.caseStatus(id);
        assertEq(st, uint8(SuccessionModule.Status.Planned));
        assertEq(n, 3);
    }

    /// 被繼承人地址即使被發行公司解凍，一般轉讓也轉不出
    function test_lock_unfrozenDeceased_cannotTransfer() public {
        _anchorAll(true);
        _open(tokA, opA);
        vm.prank(issuerA);
        tokA.setAddressFrozen(deceased, false);
        vm.prank(deceased);
        vm.expectRevert(SecurityToken.SuccessionLocked.selector);
        tokA.transfer(spouse, 1);
        vm.prank(deceased);
        tokA.approve(issuerA, type(uint256).max);
        vm.prank(issuerA);
        vm.expectRevert(SecurityToken.SuccessionLocked.selector);
        tokA.transferFrom(deceased, issuerA, 1);
    }

    /// 共有期間：從模組（共有帳）強轉被擋；從被繼承人也被擋
    function test_lock_heldInCommon_fromModuleAndDeceasedBlocked() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        _issuerReAddsAgent();
        _expectLockedForced(address(mod), 10_000);
        _expectLockedForced(deceased, 0);
        (uint8 st,,, uint256 pool,,) = mod.caseStatus(id);
        assertEq(st, uint8(SuccessionModule.Status.HeldInCommon));
        assertEq(pool, 10_000);
        assertEq(tokA.balanceOf(address(mod)), 10_000);
    }

    /// 分割後：被繼承人解鎖，但不合格者的託管股份（在模組地址）仍鎖
    function test_lock_escrowAfterPartition_stillLocked() public {
        _anchorAll(true);
        uint256 id = _fullPartition(tokA, opA, apA);
        assertGt(mod.escrowed(id, c2Did), 0);
        assertFalse(mod.isLocked(address(tokA), deceased));
        assertTrue(mod.isLocked(address(tokA), address(mod)));
        _issuerReAddsAgent();
        _expectLockedForced(address(mod), 1);
        (uint8 st, uint32 cc,,,, uint32 nonce) = mod.caseStatus(id);
        assertEq(st, uint8(SuccessionModule.Status.Executed));
        assertEq(cc, 3);
        assertEq(nonce, 1);
    }

    /// 撤件後解鎖：發行公司（agent）可以再動被繼承人地址
    function test_lock_cancelCase_unlocks() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA);
        vm.prank(opA);
        mod.cancelCase(id);
        assertFalse(mod.isLocked(address(tokA), deceased));
        vm.prank(issuerA);
        tokA.forcedTransfer(deceased, child1, 10);
        assertEq(tokA.balanceOf(child1), 110);
    }

    /// (11) 對照組：沒設繼承模組的同一份代幣，agent 一筆 forcedTransfer 就把 9,000 股轉給 1 人
    function test_control_noModule_agentForcedTransfersAll() public {
        vm.startPrank(issuerA);
        Compliance comp = new Compliance(reg, false);
        SecurityToken plain = new SecurityToken(unicode"示範甲公司普通股（對照組）", "DEMO-A0", reg, comp);
        comp.bindToken(address(plain));
        plain.addAgent(issuerA);
        plain.addAgent(address(mod)); // 模組是 agent、但沒綁繼承鎖
        plain.mint(deceased, 9_000);
        mod.appointRegistrar(address(plain), opA, apA);
        vm.stopPrank();
        _anchorAll(true);
        vm.prank(opA);
        mod.openCase(address(plain), deceased, DEATH_VC); // 案件進行中
        assertEq(plain.successionModule(), address(0));
        vm.prank(issuerA);
        plain.forcedTransfer(deceased, child1, 9_000);
        assertEq(plain.balanceOf(child1), 9_000);
        assertEq(plain.balanceOf(deceased), 0);
    }

    /// (12) setSuccessionModule 只能設一次、只有 owner；removeAgent(模組) revert
    function test_setSuccessionModule_onceOnly_cannotRemove() public {
        assertEq(tokA.successionModule(), address(mod));
        assertTrue(tokA.isAgent(address(mod)));
        vm.prank(issuerA);
        vm.expectRevert(SecurityToken.SuccessionModuleAlreadySet.selector);
        tokA.setSuccessionModule(makeAddr("evil_module"));
        vm.prank(issuerA);
        vm.expectRevert(SecurityToken.CannotRemoveSuccessionModule.selector);
        tokA.removeAgent(address(mod));
        vm.prank(opA);
        vm.expectRevert(SecurityToken.NotOwner.selector);
        tokA.setSuccessionModule(makeAddr("x"));
        vm.prank(issuerA);
        tokA.removeAgent(issuerA); // 其他 agent 照常可移除
        assertFalse(tokA.isAgent(issuerA));
    }

    /// 沒有案件的持有人不鎖；模組自己的強轉（撥付）不受鎖影響
    function test_isLocked_views() public view {
        assertFalse(mod.isLocked(address(tokA), deceased));
        assertFalse(mod.isLocked(address(tokA), spouse));
        assertTrue(mod.isLocked(address(tokA), address(mod)));
        (uint8 st,,,,,) = mod.caseStatus(999);
        assertEq(st, 0);
    }
}
