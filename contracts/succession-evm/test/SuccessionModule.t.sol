// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Base} from "./Base.t.sol";
import {SuccessionModule} from "../src/SuccessionModule.sol";
import {SecurityToken} from "../src/SecurityToken.sol";
import {CredentialAnchor} from "../src/CredentialAnchor.sol";

contract Rejecter {
// 拒收 MEC 的錢包（測試股利撥付失敗改待領）
}

contract SuccessionModuleTest is Base {
    // ---------- 主線：死亡 → 共有 → 全體簽 → 分割 ----------

    function test_fullFlow_commonThenUnanimousPartition() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        assertTrue(tokA.isFrozen(deceased), unicode"受理後被繼承人地址凍結");
        _plan(id, opA);
        _tax(id, opA);
        vm.prank(apA);
        mod.holdInCommon(id);
        assertEq(tokA.balanceOf(address(mod)), 10_000, unicode"整筆登記在共有帳");
        assertEq(tokA.balanceOf(spouse), 0, unicode"未分割前任何繼承人都拿不到");

        _propose(id, opA);
        _consentAll(id);
        vm.prank(apA);
        mod.executePartition(id, bytes32(0));

        assertEq(tokA.balanceOf(deceased), 0);
        assertEq(tokA.balanceOf(spouse), 3334);
        assertEq(tokA.balanceOf(child1), 100 + 3333);
        assertEq(tokA.balanceOf(child2), 0, unicode"不合格者不收");
        assertEq(mod.escrowed(id, c2Did), 3333);
        assertEq(tokA.balanceOf(address(mod)), mod.heldFor(address(tokA)));
        assertEq(tokA.totalSupply(), 10_100);
        assertEq(uint8(mod.getCase(id).status), uint8(SuccessionModule.Status.Executed));
    }

    function test_crossInstitution_sameCredentials_twoRegistrars() public {
        _anchorAll(true);
        _fullPartition(tokA, opA, apA);
        uint256 b = _fullPartition(tokB, opB, apB);
        // 乙檔限專業投資人：child1 沒有專業資格 → 託管；spouse 有 → 收到
        assertEq(tokB.balanceOf(spouse), 1000);
        assertEq(tokB.balanceOf(child1), 0);
        assertEq(mod.escrowed(b, c1Did), 1000);
        assertEq(mod.escrowed(b, c2Did), 1001); // 最後一位拿餘數
        assertEq(tokB.balanceOf(address(mod)), 2001);
    }

    // ---------- (a) 逐人簽 EIP-712 ----------

    function test_missingOneSignature_staysInCommon() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        _propose(id, opA);
        mod.submitConsent(id, 0, _sign(spouseKey, id, 0));
        mod.submitConsent(id, 1, _sign(child1Key, id, 1));
        vm.prank(apA);
        vm.expectRevert(abi.encodeWithSelector(SuccessionModule.ConsentsIncomplete.selector, 2, 3));
        mod.executePartition(id, bytes32(0));
        assertEq(tokA.balanceOf(address(mod)), 10_000, unicode"缺簽就留在共有");
    }

    function test_signatureReplay_blocked() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        _propose(id, opA);
        bytes memory sig = _sign(spouseKey, id, 0);
        mod.submitConsent(id, 0, sig);
        vm.expectRevert(SuccessionModule.AlreadyConsented.selector);
        mod.submitConsent(id, 0, sig); // 同提案重送
        // 同一張簽章拿去冒充別的繼承人
        vm.expectRevert(SuccessionModule.BadSignature.selector);
        mod.submitConsent(id, 1, sig);
    }

    function test_signatureForOtherCase_rejected() public {
        _anchorAll(true);
        uint256 a = _toCommon(tokA, opA, apA);
        uint256 b = _toCommon(tokB, opB, apB);
        _propose(a, opA);
        _propose(b, opB);
        bytes memory sigA = _sign(spouseKey, a, 0);
        vm.expectRevert(SuccessionModule.BadSignature.selector);
        mod.submitConsent(b, 0, sigA); // 案號不同（摘要含案號與代幣）
    }

    function test_newProposal_invalidatesOldSignatures() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        _propose(id, opA);
        bytes memory old = _sign(spouseKey, id, 0);
        mod.submitConsent(id, 0, old);
        bps = [uint16(5000), 2500, 2500];
        _propose(id, opA); // 換提案
        vm.expectRevert(SuccessionModule.BadSignature.selector);
        mod.submitConsent(id, 0, old);
        assertEq(mod.getCase(id).consentCount, 0);
    }

    function test_signatureBoundToChainId() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        _propose(id, opA);
        bytes memory sig = _sign(spouseKey, id, 0);
        vm.chainId(1); // 同一張簽章換鏈就失效
        vm.expectRevert(SuccessionModule.BadSignature.selector);
        mod.submitConsent(id, 0, sig);
    }

    function test_strangerOrOperatorSignature_rejected() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        _propose(id, opA);
        (, uint256 strangerKey) = makeAddrAndKey("stranger");
        bytes memory bad = _sign(strangerKey, id, 0); // 先算好：expectRevert 會套到下一個外部呼叫
        vm.expectRevert(SuccessionModule.BadSignature.selector);
        mod.submitConsent(id, 0, bad);
        // 錢包對應的 ME ID 被改綁 → 簽章不算
        vm.prank(oracle);
        reg.registerIdentity(child1, keccak256("did:me:someone-else"), 158);
        bytes memory c1sig = _sign(child1Key, id, 1);
        vm.expectRevert(SuccessionModule.BadSignature.selector);
        mod.submitConsent(id, 1, c1sig);
    }

    function test_malleableSignature_rejected() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        _propose(id, opA);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(spouseKey, mod.consentDigest(id, 0));
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes memory flipped = abi.encodePacked(r, bytes32(n - uint256(s)), v == 27 ? uint8(28) : uint8(27));
        vm.expectRevert(SuccessionModule.BadSignature.selector);
        mod.submitConsent(id, 0, flipped);
    }

    function test_courtRuling_replacesConsents() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        _propose(id, opA);
        bytes32 ch = _courtHash();
        vm.prank(court);
        anchors.anchor(keccak256("vc:court"), 5, dDid, ch);
        vm.prank(apA);
        mod.executePartition(id, keccak256("vc:court"));
        assertEq(tokA.balanceOf(spouse), 3334);
    }

    function test_courtRuling_mustMatchProposal() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        _propose(id, opA);
        vm.prank(court);
        anchors.anchor(keccak256("vc:court"), 5, dDid, keccak256("other split"));
        vm.prank(apA);
        vm.expectRevert(abi.encodeWithSelector(SuccessionModule.ContentMismatch.selector, uint8(5)));
        mod.executePartition(id, keccak256("vc:court"));
        // 公證人的分割書錨點不能當裁判書用（v4 起分割同意改為逐人簽）
        bytes32 ch = _courtHash();
        vm.prank(notary);
        anchors.anchor(PART_VC, 4, dDid, ch);
        vm.prank(apA);
        vm.expectRevert(abi.encodeWithSelector(SuccessionModule.InvalidCredential.selector, uint8(5)));
        mod.executePartition(id, PART_VC);
    }

    // ---------- (b) 推派代表：只能表決，不能動股份 ----------

    function test_representative_unanimousByDefault_andVotes() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        vm.prank(spouse);
        mod.nominateRepresentative(id, 0);
        vm.prank(child1);
        mod.nominateRepresentative(id, 0);
        assertEq(mod.getCase(id).repIdx, 0, unicode"預設全體同意：2/3 還不夠");
        vm.prank(spouse);
        vm.expectRevert(SuccessionModule.NotRepresentative.selector);
        mod.castVote(id, keccak256("AGM-2027-1"), 1);
        vm.prank(child2);
        mod.nominateRepresentative(id, 0);
        assertEq(mod.getCase(id).repIdx, 1);

        vm.expectEmit(true, true, true, true, address(mod));
        emit SuccessionModule.RepresentativeVoted(id, address(tokA), keccak256("AGM-2027-1"), sDid, spouse, 10_000, 1);
        vm.prank(spouse);
        mod.castVote(id, keccak256("AGM-2027-1"), 1);
        vm.prank(spouse);
        vm.expectRevert(SuccessionModule.AlreadyVoted.selector);
        mod.castVote(id, keccak256("AGM-2027-1"), 0);
        vm.prank(child1); // 非代表不能投
        vm.expectRevert(SuccessionModule.NotRepresentative.selector);
        mod.castVote(id, keccak256("AGM-2027-2"), 1);
    }

    function test_representative_cannotMoveShares() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        vm.prank(spouse);
        mod.nominateRepresentative(id, 0);
        vm.prank(child1);
        mod.nominateRepresentative(id, 0);
        vm.prank(child2);
        mod.nominateRepresentative(id, 0);
        _propose(id, opA);
        vm.startPrank(spouse);
        vm.expectRevert(SuccessionModule.NotApprover.selector);
        mod.executePartition(id, bytes32(0));
        vm.expectRevert(SuccessionModule.NotOperator.selector);
        mod.proposePartition(id, bps);
        vm.expectRevert(SuccessionModule.NothingEscrowed.selector);
        mod.claimEscrow(id);
        vm.expectRevert(SecurityToken.NotAgent.selector);
        tokA.forcedTransfer(address(mod), spouse, 1);
        vm.expectRevert(SecurityToken.Insufficient.selector);
        tokA.transferFrom(address(mod), spouse, 1);
        vm.stopPrank();
        assertEq(tokA.balanceOf(address(mod)), 10_000);
    }

    function test_representative_quorumParam_majority() public {
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.NotIssuerOwner.selector);
        mod.setRepresentativeQuorum(address(tokA), 6000);
        vm.prank(issuerA);
        vm.expectRevert(SuccessionModule.BadQuorum.selector);
        mod.setRepresentativeQuorum(address(tokA), 5000); // 必須過半
        vm.prank(issuerA);
        mod.setRepresentativeQuorum(address(tokA), 6000);
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        vm.prank(spouse);
        mod.nominateRepresentative(id, 1);
        vm.prank(child1);
        mod.nominateRepresentative(id, 1);
        assertEq(mod.getCase(id).repIdx, 2, unicode"2/3 ≥ 60%");
        vm.prank(spouse); // 改投 → 支持掉到 1/3，代表解除
        mod.nominateRepresentative(id, 0);
        assertEq(mod.getCase(id).repIdx, 0);
    }

    function test_nominate_onlyHeirsOwnWallet() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.NotHeir.selector);
        mod.nominateRepresentative(id, 0);
    }

    // ---------- (c) 共有期間股利：進共有帳，分割時同一筆撥付 ----------

    function test_dividend_paidWithSharesInSameTx_unqualifiedEscrowed() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        vm.deal(issuerA, 10 ether);
        vm.prank(issuerA);
        mod.depositDividend{value: 1 ether}(id);
        vm.prank(issuerA);
        mod.depositDividend{value: 0.5 ether}(id);
        assertEq(mod.getCase(id).commonDividend, 1.5 ether);
        _propose(id, opA);
        _consentAll(id);
        uint256 s0 = spouse.balance;
        uint256 c0 = child1.balance;
        vm.prank(apA);
        mod.executePartition(id, bytes32(0));
        assertEq(spouse.balance - s0, 1.5 ether * 3334 / 10_000);
        assertEq(child1.balance - c0, 1.5 ether * 3333 / 10_000);
        uint256 c2div = mod.escrowedDividend(id, c2Did);
        assertEq(c2div, 1.5 ether - 1.5 ether * 3334 / 10_000 - 1.5 ether * 3333 / 10_000);
        assertEq(address(mod).balance, c2div);
        assertEq(mod.dividendHeld(), c2div);

        // 次子取得資格後，股份與股利一起領回
        vm.prank(oracle);
        reg.setClaim(child2, 1, 2);
        uint256 k0 = child2.balance;
        vm.prank(child2);
        mod.claimEscrow(id);
        assertEq(tokA.balanceOf(child2), 3333);
        assertEq(child2.balance - k0, c2div);
        assertEq(address(mod).balance, 0);
        assertEq(mod.dividendHeld(), 0);
    }

    function test_dividend_onlyIssuer_onlyUndivided() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        vm.deal(opA, 1 ether);
        vm.deal(issuerA, 1 ether);
        vm.prank(issuerA);
        vm.expectRevert(SuccessionModule.WrongStatus.selector);
        mod.depositDividend{value: 0.1 ether}(id); // 繼承人清單還沒到齊
        _plan(id, opA);
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.NotIssuerOwner.selector);
        mod.depositDividend{value: 0.1 ether}(id);
        vm.prank(issuerA);
        mod.depositDividend{value: 0.1 ether}(id); // 完稅前（Planned）也可以存，分割時一起撥
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.WrongStatus.selector);
        mod.cancelCase(id); // 已有股利就不能撤件
    }

    function test_dividend_rejectingWallet_becomesUnpaid() public {
        // 配偶的受領錢包是拒收 MEC 的合約：股份照撥，股利改成待領，不會卡住整筆分割
        Rejecter rj = new Rejecter();
        address rjw = address(rj);
        vm.prank(oracle);
        reg.registerIdentity(spouse, keccak256("old"), 158); // 原錢包改綁別人
        _kyc(rjw, sDid, 2, 1);
        wallets = [rjw, child1, child2];
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        vm.deal(issuerA, 1 ether);
        vm.prank(issuerA);
        mod.depositDividend{value: 1 ether}(id);
        bps = [uint16(10_000), 0, 0];
        _propose(id, opA);
        // 配偶這一席由法院裁判書處理（合約錢包不能簽 EIP-712）
        bytes32 ch = _courtHash();
        vm.prank(court);
        anchors.anchor(keccak256("vc:court"), 5, dDid, ch);
        vm.prank(apA);
        mod.executePartition(id, keccak256("vc:court"));
        assertEq(tokA.balanceOf(rjw), 10_000);
        assertEq(mod.unpaidDividend(rjw), 1 ether);
        assertEq(mod.dividendHeld(), 1 ether);
        assertEq(address(mod).balance, 1 ether);
    }

    // ---------- 閘門 ----------

    function test_untaxed_cannotHoldInCommon() public {
        _anchorAll(false);
        uint256 id = _open(tokA, opA);
        _plan(id, opA);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.TaxClearanceMissing.selector);
        mod.holdInCommon(id);
        assertEq(tokA.balanceOf(deceased), 10_000, unicode"稅沒繳清一股不動");
    }

    function test_revokedTax_blocksPartition() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        _propose(id, opA);
        _consentAll(id);
        vm.prank(taxOffice);
        anchors.revoke(TAX_VC);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.TaxClearanceMissing.selector);
        mod.executePartition(id, bytes32(0));
    }

    function test_closurePeriod_blocksPartition_thenAllows() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        _propose(id, opA);
        _consentAll(id);
        vm.prank(issuerA);
        mod.setClosurePeriod(address(tokA), uint64(block.timestamp), uint64(block.timestamp + 60 days));
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.InClosurePeriod.selector);
        mod.executePartition(id, bytes32(0));
        vm.warp(block.timestamp + 60 days);
        vm.prank(apA);
        mod.executePartition(id, bytes32(0));
        assertEq(tokA.balanceOf(spouse), 3334);
    }

    function test_closurePeriod_onlyIssuer() public {
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.NotIssuerOwner.selector);
        mod.setClosurePeriod(address(tokA), uint64(block.timestamp), uint64(block.timestamp + 1 days));
    }

    function test_claimEscrow_onlyHeirWallet_andOnlyWhenQualified() public {
        _anchorAll(true);
        uint256 id = _fullPartition(tokA, opA, apA);
        vm.prank(spouse);
        vm.expectRevert(SuccessionModule.NothingEscrowed.selector);
        mod.claimEscrow(id);
        vm.prank(child2);
        vm.expectRevert(SuccessionModule.NotEligible.selector);
        mod.claimEscrow(id);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.NothingEscrowed.selector);
        mod.claimEscrow(id);
    }

    function test_duplicateCase_blocked_andCancelReopens() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.CaseAlreadyOpen.selector);
        mod.openCase(address(tokA), deceased, DEATH_VC);
        vm.prank(opA);
        mod.cancelCase(id);
        assertFalse(tokA.isFrozen(deceased));
        _open(tokA, opA);
    }

    function test_cannotCancelAfterCommon() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.WrongStatus.selector);
        mod.cancelCase(id);
    }

    function test_frozenDeceased_cannotTransferNormally() public {
        _anchorAll(true);
        _open(tokA, opA);
        vm.prank(deceased);
        vm.expectRevert(SecurityToken.Frozen.selector);
        tokA.transfer(spouse, 1);
    }

    function test_makerChecker() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA);
        _tax(id, opA);
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.NotApprover.selector);
        mod.holdInCommon(id);
        vm.prank(apB);
        vm.expectRevert(SuccessionModule.NotApprover.selector);
        mod.holdInCommon(id);
    }

    function test_onlyIssuerAppoints_andRolesMustDiffer() public {
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.NotIssuerOwner.selector);
        mod.appointRegistrar(address(tokA), opA, apA);
        vm.prank(issuerA);
        vm.expectRevert(SuccessionModule.SameOperatorApprover.selector);
        mod.appointRegistrar(address(tokA), opA, opA);
    }

    function test_deathVc_required_andSubjectBound() public {
        vm.prank(opA);
        vm.expectRevert(abi.encodeWithSelector(SuccessionModule.InvalidCredential.selector, uint8(1)));
        mod.openCase(address(tokA), deceased, DEATH_VC);
        vm.prank(household);
        anchors.anchor(DEATH_VC, 1, sDid, bytes32(0));
        vm.prank(opA);
        vm.expectRevert(abi.encodeWithSelector(SuccessionModule.InvalidCredential.selector, uint8(1)));
        mod.openCase(address(tokA), deceased, DEATH_VC);
    }

    function test_heirListMustMatchHeirship() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        bytes32[] memory h = new bytes32[](2);
        h[0] = sDid;
        h[1] = c1Did;
        address[] memory w = new address[](2);
        w[0] = spouse;
        w[1] = child1;
        vm.prank(opA);
        vm.expectRevert(abi.encodeWithSelector(SuccessionModule.ContentMismatch.selector, uint8(2)));
        mod.submitPlan(id, HEIR_VC, h, w); // 漏掉一位繼承人
    }

    /// 比例用份數寫，分母＝全部相加；全部是 0 才不合法
    function test_proposalShares_zeroSumRejected_anyDenominatorAccepted() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        uint16[] memory b = new uint16[](3);
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.BadPlan.selector);
        mod.proposePartition(id, b); // 0、0、0
        uint16[] memory two = new uint16[](2);
        two[0] = 1;
        two[1] = 1;
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.BadPlan.selector);
        mod.proposePartition(id, two); // 人數不對
        b[0] = 2;
        b[1] = 1;
        b[2] = 1;
        vm.prank(opA);
        mod.proposePartition(id, b); // 配偶 1/2、其餘各 1/4
        assertEq(mod.getCase(id).proposalNonce, 1);
    }

    /// 應繼分各 1/3、9,000 股：每人剛好 3,000 股，股利也三等分（獨立審查 v4：萬分比會分成 3000／2999／3001）
    function test_equalShares_divideEvenly() public {
        vm.prank(issuerA);
        tokA.forcedTransfer(deceased, child1, 1_000); // 被繼承人剩 9,000 股
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        vm.deal(issuerA, 1 ether);
        vm.prank(issuerA);
        mod.depositDividend{value: 0.0006 ether}(id);
        bps = [uint16(1), 1, 1];
        _propose(id, opA);
        _consentAll(id);
        uint256 s0 = spouse.balance;
        uint256 c0 = child1.balance;
        vm.prank(apA);
        mod.executePartition(id, bytes32(0));
        assertEq(tokA.balanceOf(spouse), 3_000);
        assertEq(tokA.balanceOf(child1), 100 + 1_000 + 3_000);
        assertEq(mod.escrowed(id, c2Did), 3_000, unicode"不合格者那份也是整 3,000 股");
        assertEq(spouse.balance - s0, 0.0002 ether);
        assertEq(child1.balance - c0, 0.0002 ether);
        assertEq(mod.escrowedDividend(id, c2Did), 0.0002 ether);
    }

    /// 份數 0 的繼承人什麼都不拿；除不盡的餘數給最後一位份數不是 0 的人
    function test_zeroShareHeir_getsNothing_remainderToLastNonZero() public {
        vm.prank(issuerA);
        tokA.mint(deceased, 1); // 10,001 股
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        vm.deal(issuerA, 1 ether);
        vm.prank(issuerA);
        mod.depositDividend{value: 3}(id);
        bps = [uint16(1), 1, 0];
        _propose(id, opA);
        _consentAll(id);
        uint256 s0 = spouse.balance;
        uint256 c0 = child1.balance;
        vm.prank(apA);
        mod.executePartition(id, bytes32(0));
        assertEq(tokA.balanceOf(spouse), 5_000);
        assertEq(tokA.balanceOf(child1), 100 + 5_001);
        assertEq(spouse.balance - s0, 1);
        assertEq(child1.balance - c0, 2);
        assertEq(mod.escrowed(id, c2Did), 0);
        assertEq(mod.escrowedDividend(id, c2Did), 0);
        assertEq(tokA.balanceOf(address(mod)), 0);
        assertEq(address(mod).balance, 0);
    }

    /// 撤件後重開的新案：繼承人、錢包、比例、提案序號都一樣，舊案的簽章仍不能用（摘要含案號）
    function test_signatureFromCancelledCase_cannotBeReplayed() public {
        _anchorAll(true);
        uint256 a = _open(tokA, opA);
        _plan(a, opA);
        _propose(a, opA);
        bytes memory oldSig = _sign(spouseKey, a, 0);
        vm.prank(opA);
        mod.cancelCase(a);
        uint256 b = _open(tokA, opA);
        _plan(b, opA);
        _propose(b, opA);
        assertEq(mod.getCase(b).planHash, mod.getCase(a).planHash);
        assertEq(uint256(mod.getCase(b).proposalNonce), uint256(mod.getCase(a).proposalNonce));
        vm.expectRevert(SuccessionModule.BadSignature.selector);
        mod.submitConsent(b, 0, oldSig);
        mod.submitConsent(b, 0, _sign(spouseKey, b, 0));
    }

    function test_walletReboundAfterConsent_escrowedNotPaid() public {
        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        _propose(id, opA);
        _consentAll(id);
        vm.prank(oracle);
        reg.registerIdentity(spouse, keccak256("did:me:someone-else"), 158);
        vm.prank(apA);
        mod.executePartition(id, bytes32(0));
        assertEq(tokA.balanceOf(spouse), 0, unicode"對不到 ME ID 的錢包不撥");
        assertEq(mod.escrowed(id, sDid), 3334);
    }

    function test_untrustedIssuer_cannotAnchor() public {
        vm.prank(opA);
        vm.expectRevert(CredentialAnchor.NotTrustedIssuer.selector);
        anchors.anchor(TAX_VC, 3, dDid, bytes32(0));
    }

    function test_issuerRemovedFromTrust_invalidates() public {
        _anchorAll(true);
        uint256 id = _open(tokA, opA);
        _plan(id, opA);
        _tax(id, opA);
        anchors.setIssuer(taxOffice, 0);
        vm.prank(apA);
        vm.expectRevert(SuccessionModule.TaxClearanceMissing.selector);
        mod.holdInCommon(id);
    }

    function test_moduleMustBeAgent() public {
        vm.prank(issuerA);
        tokA.removeAgent(address(mod));
        _anchorAll(true);
        vm.prank(opA);
        vm.expectRevert(SuccessionModule.NotAgentOfToken.selector);
        mod.openCase(address(tokA), deceased, DEATH_VC);
    }

    // ---------- 模糊測試：股份與股利守恆 ----------

    function testFuzz_conservation(uint256 balance, uint96 div, uint16 s, uint16 c1, bool c2Qualified) public {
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
        tokA.forcedTransfer(deceased, child1, 10_000);
        tokA.mint(deceased, balance);
        vm.stopPrank();
        uint256 supply = tokA.totalSupply();
        uint256 before = tokA.balanceOf(spouse) + tokA.balanceOf(child1) + tokA.balanceOf(child2);
        uint256 nb = spouse.balance + child1.balance + child2.balance;

        _anchorAll(true);
        uint256 id = _toCommon(tokA, opA, apA);
        if (div > 0) {
            vm.deal(issuerA, div);
            vm.prank(issuerA);
            mod.depositDividend{value: div}(id);
        }
        _propose(id, opA);
        _consentAll(id);
        vm.prank(apA);
        mod.executePartition(id, bytes32(0));

        uint256 afterSum = tokA.balanceOf(spouse) + tokA.balanceOf(child1) + tokA.balanceOf(child2) + tokA.balanceOf(address(mod));
        assertEq(afterSum, before + balance, unicode"股份守恆");
        assertEq(spouse.balance + child1.balance + child2.balance + address(mod).balance, nb + div, unicode"股利守恆");
        assertEq(address(mod).balance, mod.dividendHeld());
        assertEq(tokA.balanceOf(deceased), 0);
        assertEq(tokA.totalSupply(), supply);
        assertEq(tokA.balanceOf(address(mod)), mod.heldFor(address(tokA)));
        if (!c2Qualified) assertEq(tokA.balanceOf(child2), 0);
    }
}
