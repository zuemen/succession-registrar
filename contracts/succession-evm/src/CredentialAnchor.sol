// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title 繼承憑證錨點（EVM 版）
/// @notice 鏈上只放憑證雜湊、種類、發行方、主體代碼（被繼承人 ME ID 的雜湊）與內容綁定雜湊；不放姓名、日期、證號、憑證本體。
/// @dev 憑證本體是 SD-JWT VC（engine/src/vc.ts），由發證機關簽發、股務代理機構存檔，鏈上只錨雜湊。
///      為什麼在 EVM 另做錨點、不沿用 CosmWasm 錨點：過戶模組要在同一筆交易裡同步讀錨點，
///      ME 測試網 EVM 參數 extra_eips 為空，本次沒有找到 EVM 合約呼叫 CosmWasm 合約的預編譯（推論，未見文件）。
contract CredentialAnchor {
    /// 1 死亡證明（對應股務準則 §24②(二) 戶口名簿詳細記事的死亡事實）｜2 繼承系統表（法定繼承人清單）｜3 遺產稅繳清、免稅、不計入遺產總額或同意移轉證明（遺贈稅法 §41）｜4 股份分配同意書（全體繼承人）｜5 法院裁判書
    uint8 public constant DEATH = 1;
    uint8 public constant HEIRSHIP = 2;
    uint8 public constant TAX_CLEARANCE = 3;
    uint8 public constant PARTITION = 4;
    uint8 public constant COURT_RULING = 5;

    struct Anchor {
        uint8 kind;
        address issuer;
        bytes32 subject; // 被繼承人 ME ID 的雜湊
        bytes32 claimHash; // 內容綁定：繼承系統表＝sha256(abi.encode(繼承人清單))；分配同意書＝sha256(abi.encode(清單, 比例, 受領錢包))
        uint64 anchoredAt;
        bool revoked;
    }

    address public owner;
    /// 發行方位址 → 可發的種類（bit mask，第 kind 位）
    mapping(address => uint256) public issuerKinds;
    mapping(bytes32 => Anchor) private _anchors;

    event IssuerSet(address indexed issuer, uint256 kindsMask);
    event Anchored(bytes32 indexed vcHash, uint8 indexed kind, address indexed issuer, bytes32 subject, bytes32 claimHash);
    event Revoked(bytes32 indexed vcHash, address indexed issuer);

    error NotOwner();
    error NotTrustedIssuer();
    error AlreadyAnchored();
    error NotAnchorIssuer();
    error BadKind();

    constructor() {
        owner = msg.sender;
    }

    function setIssuer(address issuer, uint256 kindsMask) external {
        if (msg.sender != owner) revert NotOwner();
        issuerKinds[issuer] = kindsMask;
        emit IssuerSet(issuer, kindsMask);
    }

    /// 發行方自己送出（oracle 或股務代理不能代發）
    function anchor(bytes32 vcHash, uint8 kind, bytes32 subject, bytes32 claimHash) external {
        if (kind == 0 || kind > COURT_RULING) revert BadKind();
        if (issuerKinds[msg.sender] & (1 << kind) == 0) revert NotTrustedIssuer();
        if (_anchors[vcHash].issuer != address(0)) revert AlreadyAnchored();
        _anchors[vcHash] = Anchor(kind, msg.sender, subject, claimHash, uint64(block.timestamp), false);
        emit Anchored(vcHash, kind, msg.sender, subject, claimHash);
    }

    /// 只有原發行方可撤銷（例如繼承系統表錯誤、更正後重發）
    function revoke(bytes32 vcHash) external {
        if (_anchors[vcHash].issuer != msg.sender) revert NotAnchorIssuer();
        _anchors[vcHash].revoked = true;
        emit Revoked(vcHash, msg.sender);
    }

    function get(bytes32 vcHash) external view returns (Anchor memory) {
        return _anchors[vcHash];
    }

    /// 有效＝已錨定、種類相符、主體相符、未撤銷，而且發行方目前仍在信任清單（被移出信任清單後一律失效）
    function isValid(bytes32 vcHash, uint8 kind, bytes32 subject) public view returns (bool ok, bytes32 claimHash) {
        Anchor memory a = _anchors[vcHash];
        ok = a.issuer != address(0) && a.kind == kind && a.subject == subject && !a.revoked
            && (issuerKinds[a.issuer] & (1 << kind)) != 0;
        claimHash = a.claimHash;
    }
}
