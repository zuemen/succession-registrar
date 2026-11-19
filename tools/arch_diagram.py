"""圍爐 Hearthround 架構圖（2026-11-17 版，11-19 更新：ME 錢包體驗改 heir-consent v0.2 code 24；matplotlib，微軟正黑體）。

用法：python tools/arch_diagram.py docs/架構圖_2026-11-17.png
內容以 docs/架構_2026-11-17.md 的元件表為準；改元件請兩邊一起改。
"""
import sys
from pathlib import Path
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.patches import FancyBboxPatch, FancyArrowPatch

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "docs/架構圖_2026-11-17.png")
for f in ("msjh.ttc", "msjhbd.ttc"):
    p = Path(rf"C:\Windows\Fonts\{f}")
    if p.exists():
        font_manager.fontManager.addfont(str(p))
plt.rcParams["font.family"] = "Microsoft JhengHei"
plt.rcParams["axes.unicode_minus"] = False

INK = "#1f2933"
C_ROLE = ("#fff4e5", "#c77700")
C_WAL = ("#fdf2f8", "#b83280")
C_OFF = ("#e8f1fb", "#2b6cb0")
C_CHAIN = ("#e9f7ef", "#2f855a")
C_ME = ("#f3ecfb", "#6b46c1")
C_GRAY = ("#f4f4f5", "#71717a")
F1, F2, F3 = "#1d4ed8", "#7e22ce", "#15803d"  # 三條資料流：① EVM 主線 ② ME 錢包 CosmWasm ③ ME ID 中繼
NL = "\n"


def box(ax, x, y, w, h, title, body, col, tsize=12, bsize=9.2, dashed=False, tag=""):
    fc, ec = col
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.02,rounding_size=0.12",
                                fc=fc, ec=ec, lw=1.6, linestyle="--" if dashed else "-"))
    ax.text(x + w / 2, y + h - 0.18, title, ha="center", va="top", fontsize=tsize, fontweight="bold", color=INK)
    if body:
        ty = y + h - 0.18 - 0.5 * (title.count(NL) + 1) - 0.1
        ax.text(x + w / 2, ty, body, ha="center", va="top", fontsize=bsize, color="#334155", linespacing=1.38)
    if tag:
        ax.text(x + w - 0.1, y + 0.1, tag, ha="right", va="bottom", fontsize=8.2, color=ec, fontweight="bold")


def arrow(ax, p1, p2, label="", col="#475569", rad=0.0, lsize=9, loff=(0, 0), lw=2.0, ls="-"):
    ax.add_patch(FancyArrowPatch(p1, p2, arrowstyle="-|>", mutation_scale=15, color=col, lw=lw,
                                 linestyle=ls, connectionstyle=f"arc3,rad={rad}"))
    if label:
        mx, my = (p1[0] + p2[0]) / 2 + loff[0], (p1[1] + p2[1]) / 2 + loff[1]
        ax.text(mx, my, label, ha="center", va="center", fontsize=lsize, color=col, fontweight="bold",
                bbox=dict(fc="white", ec="none", pad=1.0, alpha=0.95))


def band(ax, x, y, w, h, label, col):
    fc, ec = col
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.02,rounding_size=0.2",
                                fc=fc, ec=ec, lw=1.2, alpha=0.3, linestyle="--"))
    ax.text(x + 0.15, y + h - 0.1, label, ha="left", va="top", fontsize=12, fontweight="bold", color=ec)


def L(*parts):
    return NL.join(parts)


def path(ax, pts, col, label="", lpos=None, ls="-", lw=2.0):
    """折線箭頭：沿通道走，不穿過方框。"""
    xs_, ys_ = zip(*pts[:-1])
    ax.plot(xs_, ys_, color=col, lw=lw, linestyle=ls, solid_capstyle="round")
    ax.add_patch(FancyArrowPatch(pts[-2], pts[-1], arrowstyle="-|>", mutation_scale=15, color=col, lw=lw, linestyle=ls))
    if label:
        ax.text(lpos[0], lpos[1], label, ha="center", va="center", fontsize=9, color=col, fontweight="bold",
                bbox=dict(fc="white", ec="none", pad=1.0, alpha=0.95))


fig, ax = plt.subplots(figsize=(19, 14.8))
ax.set_xlim(0, 34)
ax.set_ylim(-1.6, 25.5)
ax.axis("off")
ax.text(17, 25.3, "圍爐 Hearthround 架構（2026-11-19）：三條路、兩種錢包、一個 ME Network",
        ha="center", va="top", fontsize=19, fontweight="bold", color=INK)

# ① 角色
band(ax, 0.3, 20.75, 33.4, 3.75, "① 角色（人）", C_ROLE)
roles = [
    ("ME ID 用戶（生前）", L("用自己的錢包設定遺產計畫", "存入 MEC／代幣／NFT")),
    ("戶政／國稅局／法院", L("死亡、繼承系統表、完稅、", "裁判書：只上雜湊錨點", "（本作品為模擬發行方）")),
    ("發行公司", L("委任股務代理、設停止過戶", "存共有期間股利（MEC）")),
    ("股務代理 經辦／覆核", L("受理、送件、提分割案／", "登記共有、分割", "（受理時綁定這兩人）")),
    ("繼承人", L("推派代表、逐人簽同意、", "領回託管份額")),
    ("評審／任何人", L("自己簽一次（EVM 或 ME 錢包）", "或不用金鑰重查鏈上紀錄")),
]
for i, (t, b) in enumerate(roles):
    box(ax, 0.55 + i * 5.53, 20.95, 5.2, 2.75, t, b, C_ROLE, tsize=11.5, bsize=8.9)

# ② 錢包
band(ax, 0.3, 17.6, 33.4, 2.9, "② 錢包（使用者端）", C_WAL)
box(ax, 0.55, 17.75, 6.6, 2.05, "MetaMask 等 EVM 錢包", L("簽 EIP-712 同意", "ME 測試網 EVM 鏈 400"), C_WAL, tsize=11, bsize=8.8)
box(ax, 7.45, 17.75, 6.6, 2.05, "一次性測試錢包", L("瀏覽器當場產生（只在分頁記憶體）", "簽名同樣上鏈（EVM）"), C_WAL, tsize=11, bsize=8.8)
box(ax, 19.6, 17.75, 7.4, 2.05, "Meta Earth Wallet（Chrome 擴充）", L("window.meWallet（無官方文件）", "簽 CosmWasm 交易：heir-consent「同意」"), C_WAL, tsize=11, bsize=8.6)
box(ax, 27.3, 17.75, 6.15, 2.05, "ME Pass App", L("沒有網頁連線（無 EIP-1193／WC）", "小程式 sendAuthSign 要審核：未做"), C_GRAY, tsize=11, bsize=8.4, dashed=True)

# ③ 鏈下
band(ax, 0.3, 11.95, 33.4, 5.4, "③ 鏈下元件（我們架的；結果都回到鏈上查得到）", C_OFF)
box(ax, 0.55, 12.15, 6.1, 4.4, "網站（Cloudflare Pages）", L("看案例／整份遺產／", "生前設定／自己簽一次", "（錢包三選一）／", "用 ME ID 參加／交易查詢"), C_OFF, tsize=11, bsize=8.7, tag="正式站")
box(ax, 6.95, 12.15, 6.1, 4.4, "Pages Functions", L("/api/evm、/api/me：唯讀代理", "（送交易一律 403；", "連不到裸 IP 轉 Vercel）", "/api/try/*：白名單", "原樣轉送 Vercel"), C_OFF, tsize=11, bsize=8.7, tag="正式站")
box(ax, 13.35, 12.15, 9.0, 4.4, "Vercel 體驗 API＋備援代理", L("try/start、sign、info、stats、faucet：", "評審只簽名，拋棄式測試鑰代付 gas", "try/meid*：用真 ME ID 參加", "try/me-consent：ME 錢包迷你案件", "（heir-consent v0.2，code 24）"), C_OFF, tsize=11, bsize=8.7, tag="正式站；me-consent 已開放")
box(ax, 24.65, 12.15, 8.8, 4.4, "DidInfo 中繼（engine）", L("engine/src/relay.ts", "同一高度讀 didInfo 與主帳戶公鑰型別", "→ relayDidInfo 寫進正式註冊表", "附 ME 高度，任何人可複核"), C_OFF, tsize=11, bsize=8.7, tag="測試網實測")

# ④ ME Network
band(ax, 0.3, -0.05, 33.4, 11.75, "④ ME Network 測試網（mechain_400-1，me-hub v2.0.18-1）", C_ME)
ax.add_patch(FancyBboxPatch((0.55, 0.15), 21.9, 9.95, boxstyle="round,pad=0.02,rounding_size=0.15", fc="white", ec=C_CHAIN[1], lw=1.4, alpha=0.6))
ax.text(0.75, 9.95, "ME 測試網 EVM（chain id 400）上的合約", fontsize=11.5, fontweight="bold", color=C_CHAIN[1], va="top")
cw, ch = 7.0, 3.95
xs = [0.8, 8.0, 15.2]
box(ax, xs[0], 4.85, cw, ch, "IdentityRegistry", L("正式：只收中繼 relayDidInfo", "（手填一律擋）", "示範：模擬身分（案例、體驗）", "收股錢包規則 2b"), C_CHAIN, tsize=11.5, bsize=8.8)
box(ax, xs[1], 4.85, cw, ch, "SuccessionModule", L("繼承過戶狀態機：受理→", "完稅→共有→代表／股利→", "分割案→逐人簽（EIP-712）", "→分割／託管→領回"), C_CHAIN, tsize=11.5, bsize=8.8)
box(ax, xs[2], 4.85, cw, ch, "EstateVault 整份遺產金庫", L("同一案號收 MEC、ERC-20、NFT", "死亡錨點有效即鎖（IsLocked）", "沒有管理員；全體簽完", "任何人送 1 筆依份數分出"), C_CHAIN, tsize=11.5, bsize=8.8)
box(ax, xs[0], 0.4, cw, ch, "CredentialAnchor", L("死亡、繼承系統表、完稅、", "裁判書的雜湊錨點", "可撤銷；每次被用留紀錄", "發行方信任清單"), C_CHAIN, tsize=11.5, bsize=8.8)
box(ax, xs[1], 0.4, cw, ch, "SecurityToken（ERC-3643 最小）", L("代幣化股份（示範股）", "設繼承模組後案件中", "只有模組能動", "（發行公司強制過戶也擋）"), C_CHAIN, tsize=11.5, bsize=8.8)
box(ax, xs[2], 0.4, cw, ch, "MEC＋示範資產", L("MEC：股利、遺產本身、手續費", "（EVM 端 1 MEC＝1e16 wei）", "示範 ERC-20／ERC-721：", "金庫與生前設定體驗用"), C_CHAIN, tsize=11.5, bsize=8.8)
arrow(ax, (7.8, 6.8), (8.0, 6.8), "", C_CHAIN[1])
arrow(ax, (15.0, 6.8), (15.2, 6.8), "", C_CHAIN[1])
arrow(ax, (11.5, 4.85), (11.5, 4.35), "", C_CHAIN[1])

ax.add_patch(FancyBboxPatch((24.0, 0.15), 9.45, 9.95, boxstyle="round,pad=0.02,rounding_size=0.15", fc="white", ec=C_ME[1], lw=1.4, alpha=0.6))
ax.text(24.2, 9.95, "ME 鏈本體（Cosmos SDK＋CosmWasm）", fontsize=11, fontweight="bold", color=C_ME[1], va="top")
box(ax, 24.25, 6.25, 8.95, 3.0, "ME ID（DidInfo）＋auth 帳戶", L("didInfo：KYC 等級、狀態、sub_account", "auth：主帳戶公鑰型別", "EVM 合約仍讀不到；CosmWasm 可直接查"), C_ME, tsize=10.8, bsize=8.5)
box(ax, 24.25, 3.2, 8.95, 2.8, "heir-consent v0.2（CosmWasm，code 24）", L("誰同意＝交易簽名人；合約直接查 KYC", "全體齊了合約當場撥付", "少一人一樣都不動（v0.1 code 23 已停用）"), C_ME, tsize=10.8, bsize=8.5, tag="測試網；正式站體驗使用")
box(ax, 24.25, 0.35, 8.95, 2.6, "heir-vault（CosmWasm，code 15）", L("v2 生前指定：authz 代轉 MEC", "附錄路線；主線與網站未使用"), C_GRAY, tsize=10.8, bsize=8.5, dashed=True, tag="測試網／附錄")

# ① EVM 主線
arrow(ax, (3.85, 17.75), (3.85, 16.55), "", F1)
arrow(ax, (10.75, 17.75), (14.6, 16.55), "", F1)
ax.text(12.6, 17.15, "① 只簽名", fontsize=9, color=F1, fontweight="bold", ha="center", bbox=dict(fc="white", ec="none", pad=1.0))
arrow(ax, (6.65, 14.3), (6.95, 14.3), "", F1)
arrow(ax, (13.05, 14.3), (13.35, 14.3), "", F1)
arrow(ax, (15.5, 12.15), (11.5, 8.8), "", F1)
ax.text(17.1, 11.62, "① 代付 gas 送交易", fontsize=9, color=F1, fontweight="bold", ha="center", va="center", bbox=dict(fc="white", ec="none", pad=1.0))
arrow(ax, (18.5, 12.15), (18.7, 8.8), "", F1)
ax.text(11.2, 10.65, "① 經辦、覆核、發行公司、繼承人：自己的錢包直接送交易到合約（不經我們的伺服器）",
        fontsize=8.8, color=F1, ha="center", va="center", bbox=dict(fc="white", ec="none", pad=1.0, alpha=0.9))

# ② ME 錢包路線（走 x≈23.1／23.6 的通道）
path(ax, [(23.6, 17.75), (23.6, 4.9), (24.25, 4.9)], F2, "② 錢包親簽 Consent", (23.6, 7.2))
path(ax, [(22.35, 13.0), (23.1, 13.0), (23.1, 3.7), (24.25, 3.7)], F2, "② 開案＋模擬兩位先同意", (23.1, 2.5), ls="--", lw=1.7)

# ③ ME ID 中繼
arrow(ax, (30.5, 12.15), (30.5, 9.25), "③ 讀 didInfo＋公鑰型別", F3, loff=(0, 0.2))
path(ax, [(25.6, 12.15), (25.6, 11.15), (4.3, 11.15), (4.3, 8.8)], F3, "③ relayDidInfo 寫入正式註冊表", (14.0, 11.15))

# 圖例
ly = -0.75
for i, (c, t) in enumerate([(F1, "① EVM 主線：股份過戶／整份遺產金庫（EIP-712 逐人簽）"),
                             (F2, "② ME 錢包路線：heir-consent v0.2（code 24，正式站已開放）"),
                             (F3, "③ ME ID 中繼：ME 鏈本體資料原樣轉寫進 EVM")]):
    x0 = 0.6 + i * 11.3
    ax.plot([x0, x0 + 0.9], [ly, ly], color=c, lw=3)
    ax.text(x0 + 1.1, ly, t, va="center", fontsize=9.2, color=INK)
ax.text(17, -1.35, "虛線框＝未在主線使用或未做；方框右下小字＝部署狀態；位址與鏈上實測證據見 docs/架構_2026-11-17.md",
        ha="center", va="center", fontsize=9, color="#52525b")

OUT.parent.mkdir(parents=True, exist_ok=True)
fig.savefig(OUT, dpi=150, bbox_inches="tight", facecolor="white")
print("ok", OUT)
