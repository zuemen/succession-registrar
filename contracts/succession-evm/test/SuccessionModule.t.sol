// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Base} from "./Base.t.sol";
import {SuccessionModule} from "../src/SuccessionModule.sol";
import {SecurityToken} from "../src/SecurityToken.sol";
import {CredentialAnchor} from "../src/CredentialAnchor.sol";

contract SuccessionModuleTest is Base {
    // ---------- 主線 ----------

    function test_fullFlow_splitsAndEscrowsUnqualified() public {
        _anchorAll(true, true);
        uint256 id = _open(tokA, opA);
        assertTrue(tokA.isFrozen(deceased), unicode"受理後被繼承人地址凍結");
        _plan(id, opA, TAX_VC, PART_VC);
        vm.prank(apA);
        mod.execute(id);

        assertEq(tokA.balanceOf(deceased), 0);
        assertEq(tokA.balanceOf(spouse), 3334);
        assertEq(tokA.balanceOf(child1), 100 + 3333);
        assertEq(tokA.balanceOf(child2), 0, unicode"不合格者不收");
        assertEq(mod.escrowed(id, c2Did), 3333);
        assertEq(tokA.balanceOf(address(mod)), mod.heldFor(address(tokA)));
        assertEq(tokA.totalSupply(), 10_100);
    }

    function test_crossInstitution_sameCredentials_twoRegistrars() public {
        _anchorAll(true, true);
        uint256 a = _open(tokA, opA);
        uint256 b = _open(tokB, opB);
        _plan(a, opA, TAX_VC, PART_VC);
        _plan(b, opB, TAX_VC, PART_VC);
        vm.prank(apA);
        mod.execute(a);
        vm.prank(apB);
        mod.execute(b);
        // 乙檔限專業投資人：child1 沒有專業資格 → 託管；spouse 有 → 收到
        assertEq(tokB.balanceOf(spouse), 1000);
        assertEq(tokB.balanceOf(child1), 0);
        assertEq(mod.escrowed(b, c1Did), 1000);
        assertEq(mod.escrowed(b, c2Did), 1001); // 最後一位拿餘數
        assertEq(tokB.balanceOf(address(mod)), 2001);
    }

    function test_releaseEscrow_afterHeirQualifies() public {
        _anchorAll(true, true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA, TAX_VC, PART_VC);
        vm.prank(apA);
        mod.execute(id);
        // child2 升到 KYC 2 級
        vm.prank(oracle);
        reg.setClaim(child2, 1, 2);
        vm.prank(child2); // 繼承人自己的錢包領回
        mod.claimEscrow(id);
        assertEq(tokA.balanceOf(child2), 3333);
        assertEq(mod.heldFor(address(tokA)), 0);
        assertEq(tokA.balanceOf(address(mod)), 0);
    }

    function test_claimEscrow_onlyHeirWallet_andOnlyWhenQualified() public {
        _anchorAll(true, true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA, TAX_VC, PART_VC);
        vm.prank(apA);
        mod.execute(id);
        vm.prank(spouse); // 別人的錢包領不到 child2 的份額（spouse 名下沒有託管）
        vm.expectRevert(SuccessionModule.NothingEscrowed.selector);
        mod.claimEscrow(id);
        vm.prank(child2); // 還沒合格
        vm.expectRevert(SuccessionModule.NotEligible.selector);
        mod.claimEscrow(id);
        vm.prank(apA); // 股務代理不能替人領
        vm.expectRevert(SuccessionModule.NothingEscrowed.selector);
        mod.claimEscrow(id);
    }

    function test_walletsBoundByPartition() public {
        _anchorAll(true, true);
        uint256 id = _open(tokA, opA);
        address[] memory w = new address[](3);
        w[0] = child1; // 經辦把配偶的受領錢包換成別人
        w[1] = child1;
        w[2] = child2;
        vm.prank(opA);
        vm.expectRevert(abi.encodeWithSelector(SuccessionModule.ContentMismatch.selector, uint8(4)));
        mod.submitPlan(id, HEIR_VC, TAX_VC, PART_VC, heirs, bps, w);
    }

    function test_closurePeriod_onlyIssuer() public {
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.NotIssuerOwner.selector);
        mod.setClosurePeriod(address(tokA), uint64(block.timestamp), uint64(block.timestamp + 1 days));
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.NotIssuerOwner.selector);
        mod.setClosurePeriod(address(tokA), uint64(block.timestamp), uint64(block.timestamp + 1 days));
    }

    // ---------- §1151 公同共有：沒有分配書 → 共有託管，之後補分配書再分 ----------

    function test_noPartition_holdsInCommon_thenPartition() public {
        _anchorAll(true, false);
        uint256 id = _open(tokA, opA);
        _plan(id, opA, TAX_VC, bytes32(0));
        vm.prank(apA);
        mod.execute(id);
        (,, SuccessionModule.Status st,, uint256 pool,,,) = mod.getCase(id);
        assertEq(uint8(st), uint8(SuccessionModule.Status.HeldInCommon));
        assertEq(pool, 10_000);
        assertEq(tokA.balanceOf(address(mod)), 10_000);
        assertEq(tokA.balanceOf(spouse), 0, unicode"未分割前任何繼承人都拿不到");

        bytes32 ph = _partHash();
        vm.prank(notary);
        anchors.anchor(PART_VC, 4, dDid, ph);
        _plan(id, opA, TAX_VC, PART_VC);
        vm.prank(apA);
        mod.execute(id);
        assertEq(tokA.balanceOf(spouse), 3334);
        assertEq(mod.escrowed(id, c2Did), 3333);
        assertEq(tokA.balanceOf(address(mod)), mod.heldFor(address(tokA)));
    }

    function test_courtRuling_acceptedInsteadOfPartition() public {
        _anchorAll(true, false);
        bytes32 ph = _partHash();
        vm.prank(court);
        anchors.anchor(keccak256("vc:court"), 5, dDid, ph);
        uint256 id = _open(tokA, opA);
        _plan(id, opA, TAX_VC, keccak256("vc:court"));
        vm.prank(apA);
        mod.execute(id);
        assertEq(tokA.balanceOf(spouse), 3334);
    }

    // ---------- 閘門 ----------

    function test_untaxed_cannotTransfer() public {
        _anchorAll(false, true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA, bytes32(0), PART_VC);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.TaxClearanceMissing.selector);
        mod.execute(id);
        assertEq(tokA.balanceOf(deceased), 10_000);
    }

    function test_revokedTax_blocksExecute() public {
        _anchorAll(true, true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA, TAX_VC, PART_VC);
        vm.prank(taxOffice);
        anchors.revoke(TAX_VC);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.TaxClearanceMissing.selector);
        mod.execute(id);
    }

    function test_closurePeriod_acceptsButBlocksTransfer() public {
        _anchorAll(true, true);
        vm.prank(issuerA); // 發行公司設定（§41 主體是公司）
        mod.setClosurePeriod(address(tokA), uint64(block.timestamp), uint64(block.timestamp + 60 days));
        uint256 id = _open(tokA, opA); // 停止過戶期間仍可受理
        _plan(id, opA, TAX_VC, PART_VC);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.InClosurePeriod.selector);
        mod.execute(id);
        vm.warp(block.timestamp + 60 days);
        vm.prank(apA);
        mod.execute(id);
        assertEq(tokA.balanceOf(deceased), 0);
    }

    function test_duplicateCase_blocked() public {
        _anchorAll(true, true);
        _open(tokA, opA);
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.CaseAlreadyOpen.selector);
        mod.openCase(address(tokA), deceased, DEATH_VC);
    }

    function test_duplicateAfterExecute_blocked() public {
        _anchorAll(true, true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA, TAX_VC, PART_VC);
        vm.prank(apA);
        mod.execute(id);
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.CaseAlreadyOpen.selector);
        mod.openCase(address(tokA), deceased, DEATH_VC);
    }

    function test_cancel_unfreezes_andAllowsReopen() public {
        _anchorAll(true, true);
        uint256 id = _open(tokA, opA);
        vm.prank(opA);
        mod.cancelCase(id);
        assertFalse(tokA.isFrozen(deceased));
        _open(tokA, opA);
    }

    function test_frozenDeceased_cannotTransferNormally() public {
        _anchorAll(true, true);
        _open(tokA, opA);
        vm.prank(deceased);
        vm.expectRevert(SecurityToken.Frozen.selector);
        tokA.transfer(spouse, 1);
    }

    function test_makerChecker_operatorCannotExecute() public {
        _anchorAll(true, true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA, TAX_VC, PART_VC);
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.NotApprover.selector);
        mod.execute(id);
        // 別家股務代理不能動這一檔
        vm.prank(apB);
        vm.expectRevert(SuccessionModule.NotApprover.selector);
        mod.execute(id);
    }

    function test_onlyIssuerAppoints_andRolesMustDiffer() public {
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.NotIssuerOwner.selector);
        mod.appointRegistrar(address(tokA), opA, opA);
        vm.prank(issuerA);
        vm.expectRevert(SuccessionModule.SameOperatorApprover.selector);
        mod.appointRegistrar(address(tokA), opA, opA);
    }

    function test_deathVc_required_andSubjectBound() public {
        vm.prank(opA);
        vm.expectRevert(abi.encodeWithSelector(SuccessionModule.InvalidCredential.selector, uint8(1)));
        mod.openCase(address(tokA), deceased, DEATH_VC);
        // 錨在別人身上的死亡證明不能用
        vm.prank(household);
        anchors.anchor(DEATH_VC, 1, sDid, bytes32(0));
        vm.prank(opA);
        vm.expectRevert(abi.encodeWithSelector(SuccessionModule.InvalidCredential.selector, uint8(1)));
        mod.openCase(address(tokA), deceased, DEATH_VC);
    }

    function test_heirListMustMatchHeirship() public {
        _anchorAll(true, true);
        uint256 id = _open(tokA, opA);
        bytes32[] memory h = new bytes32[](2);
        h[0] = sDid;
        h[1] = c1Did;
        uint16[] memory b = new uint16[](2);
        b[0] = 5000;
        b[1] = 5000;
        address[] memory w = new address[](2);
        w[0] = spouse;
        w[1] = child1;
        vm.prank(opA);
        vm.expectRevert(abi.encodeWithSelector(SuccessionModule.ContentMismatch.selector, uint8(2)));
        mod.submitPlan(id, HEIR_VC, TAX_VC, PART_VC, h, b, w); // 漏掉一位繼承人
    }

    function test_ratiosMustMatchPartition() public {
        _anchorAll(true, true);
        uint256 id = _open(tokA, opA);
        uint16[] memory b = new uint16[](3);
        b[0] = 8000;
        b[1] = 1000;
        b[2] = 1000;
        vm.prank(opA);
        vm.expectRevert(abi.encodeWithSelector(SuccessionModule.ContentMismatch.selector, uint8(4)));
        mod.submitPlan(id, HEIR_VC, TAX_VC, PART_VC, heirs, b, wallets);
    }

    function test_walletMustMatchHeirDid() public {
        // 同意書綁定的錢包，若身分註冊表對不到同一個 ME ID（例如事後被改綁），撥轉時改進託管
        _anchorAll(true, true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA, TAX_VC, PART_VC);
        vm.prank(oracle);
        reg.registerIdentity(spouse, keccak256("did:me:someone-else"), 158);
        vm.prank(apA);
        mod.execute(id);
        assertEq(tokA.balanceOf(spouse), 0, unicode"對不到 ME ID 的錢包不撥");
        assertEq(mod.escrowed(id, sDid), 3334);
    }

    function test_untrustedIssuer_cannotAnchor() public {
        vm.prank(opA);
        vm.expectRevert(CredentialAnchor.NotTrustedIssuer.selector);
        anchors.anchor(TAX_VC, 3, dDid, bytes32(0));
    }

    function test_issuerRemovedFromTrust_invalidates() public {
        _anchorAll(true, true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA, TAX_VC, PART_VC);
        anchors.setIssuer(taxOffice, 0);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.TaxClearanceMissing.selector);
        mod.execute(id);
    }

    function test_moduleMustBeAgent() public {
        vm.prank(issuerA);
        tokA.removeAgent(address(mod));
        _anchorAll(true, true);
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.NotAgentOfToken.selector);
        mod.openCase(address(tokA), deceased, DEATH_VC);
    }

    // ---------- 模糊測試：守恆 ----------

    function testFuzz_conservation(uint256 balance, uint16 s, uint16 c1, bool c2Qualified) public {
        balance = bound(balance, 0, 1e15);
        s = uint16(bound(s, 0, 10_000));
        c1 = uint16(bound(c1, 0, 10_000 - s));
        uint16 c2 = 10_000 - s - c1;
        bps = [s, c1, c2];
        if (c2Qualified) {
            vm.prank(oracle);
            reg.setClaim(child2, 1, 3);
        }
        vm.startPrank(issuerA);
        tokA.forcedTransfer(deceased, child1, 10_000); // 先清掉預設餘額
        tokA.mint(deceased, balance);
        vm.stopPrank();
        uint256 supply = tokA.totalSupply();
        uint256 before = tokA.balanceOf(spouse) + tokA.balanceOf(child1) + tokA.balanceOf(child2);

        _anchorAll(true, true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA, TAX_VC, PART_VC);
        vm.prank(apA);
        mod.execute(id);

        uint256 afterSum = tokA.balanceOf(spouse) + tokA.balanceOf(child1) + tokA.balanceOf(child2) + tokA.balanceOf(address(mod));
        assertEq(afterSum, before + balance, unicode"過戶總量守恆");
        assertEq(tokA.balanceOf(deceased), 0);
        assertEq(tokA.totalSupply(), supply);
        assertEq(tokA.balanceOf(address(mod)), mod.heldFor(address(tokA)));
        if (!c2Qualified) assertEq(tokA.balanceOf(child2), 0);
    }
}
