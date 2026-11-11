// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IdentityRegistry} from "./IdentityRegistry.sol";

/// @title 每檔代幣自己的合規規則（ERC-3643 ModularCompliance 的最小版）
/// @notice 規則：professionalOnly＝只限專業投資人持有（對照台灣 STO 3,000 萬元以下案件限專業投資人）。
///         ERC-3643 的 forcedTransfer 不跑合規規則，所以過戶模組在撥給繼承人前會自己呼叫 isEligible 補檢；不合格就進託管。
contract Compliance {
    IdentityRegistry public immutable registry;
    address public owner;
    address public token;
    bool public professionalOnly;

    event TokenBound(address indexed token);
    event ProfessionalOnlySet(bool enabled);

    error NotOwner();
    error AlreadyBound();

    constructor(IdentityRegistry registry_, bool professionalOnly_) {
        registry = registry_;
        owner = msg.sender;
        professionalOnly = professionalOnly_;
        emit ProfessionalOnlySet(professionalOnly_);
    }

    function bindToken(address token_) external {
        if (msg.sender != owner) revert NotOwner();
        if (token != address(0)) revert AlreadyBound();
        token = token_;
        emit TokenBound(token_);
    }

    function setProfessionalOnly(bool enabled) external {
        if (msg.sender != owner) revert NotOwner();
        professionalOnly = enabled;
        emit ProfessionalOnlySet(enabled);
    }

    /// 這位投資人能不能持有本檔（身分驗證之外的發行方規則）
    function isEligible(address wallet) public view returns (bool) {
        if (professionalOnly && registry.claim(wallet, registry.TOPIC_PROFESSIONAL()) != 1) return false;
        return true;
    }

    /// 一般轉讓用
    function canTransfer(address, address to, uint256) external view returns (bool) {
        return isEligible(to);
    }
}
