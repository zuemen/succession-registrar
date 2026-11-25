# 圍爐 Hearthround Demo 影片 v19 分段規格（v18 留在 spec_v18.py、v17 留在 spec_v17.py）
# v19（2026-11-25，只改解說卡與字幕；真實錄影段不重錄、不重算）：問題卡 kicker 改「背景／問題 1／2／問題 2／2」；做法字幕補「在世時隨時可撤回」；
# 問答卡加第三格「沒放進金庫的呢？」（13.5→19.5 秒）；ME ID 段第一句改成「資格資料直接讀 ME 鏈」；誰付錢卡改標題、加對 MEC 的意義與官方 850 萬（6.5→9.5 秒）。
# v18 依第二次冷看意見修隱私遮蔽、取景與字幕。
# 以下 v17 說明仍適用：（單一來源）：片段、聚焦裁切、字幕、聚光框、遮蔽、旁白都在這裡。
# build.py 讀這份＋原始片段的 marks_*.json，算出每段秒數、合成影片、產生 .srt、旁白稿與腳本分段表。（v16 的規格留在 spec_v16.py）
# v17（2026-11-25，依冷看評審意見重剪）：開場加情境、真實畫面「一個鏡頭只看一處」（裁切放大＋其餘壓暗）、刪雜湊牆、
# ME ID 段改成鏈上實例、加兩個必問題與誰付錢、數字卡只留三個、外部簽名 0 只在收尾講一次。
# 數字只用 repo docs/數字出處.md 已登記的現行值（16.8／9.1 秒、93／103 筆、一件 19 筆與 16～23 筆推論）。
import json
from common import RAW, W, CH

# 解說卡長度（秒）；畫面在 cards.html
CARDS = {"scene": 7.5, "title": 4.5, "problem": 19, "how": 17, "me": 9.8, "qa": 19.5, "who": 9.5, "numbers": 7.5, "end": 10.5}

REAL = "真實錄影｜正式站 succession-registrar.pages.dev"
REAL_R = "ME 測試網・人物與機構為模擬"
ANIM = "解說動畫"
AR = W / CH


def marks(name):
    return json.loads((RAW / f"marks_{name}.json").read_text(encoding="utf-8"))


def focus_on(r, pad=30):
    """包住 r 的最小 16:7.6 視窗（版面座標），夾在畫面內"""
    w, h = r[2] + 2 * pad, r[3] + 2 * pad
    if w / h < AR:
        w = h * AR
    else:
        h = w / AR
    w, h = min(w, W), min(h, CH)
    x = min(max(0, r[0] + r[2] / 2 - w / 2), W - w)
    y = min(max(0, r[1] + r[3] / 2 - h / 2), CH - h)
    return [round(x), round(y), round(w), round(h)]


def tr(b, f):
    """版面座標的框 → 聚焦放大後的畫面座標（超出畫面的部分裁掉）"""
    if f is None:
        return list(b)
    k = W / f[2]
    x0, y0 = (b[0] - f[0]) * k, (b[1] - f[1]) * k
    x1, y1 = x0 + b[2] * k, y0 + b[3] * k
    x0, y0, x1, y1 = max(8, x0), max(8, y0), min(W - 8, x1), min(CH - 8, y1)
    return [round(x0), round(y0), round(x1 - x0), round(y1 - y0)]


def box(b, f=None, label=None, pos="top", pad=8):
    x, y, w, h = tr(b, f)
    return {"x": x - pad, "y": y - pad, "w": w + 2 * pad, "h": h + 2 * pad, "label": label, "pos": pos}


def union(*bs):
    x0 = min(b[0] for b in bs); y0 = min(b[1] for b in bs)
    x1 = max(b[0] + b[2] for b in bs); y1 = max(b[1] + b[3] for b in bs)
    return [x0, y0, x1 - x0, y1 - y0]


def card(sid, name, chapter, weight, cues, vo, left=None, **kw):
    d = dict(id=sid, chapter=chapter, kind="card", weight=weight, src=f"解說卡 {name}", shots=[(f"card_{name}", 0, CARDS[name])], cues=cues, vo=vo)
    if left:
        d["left"] = left
    d.update(kw)
    return d


def segments():
    S = []

    # ---------- 1 情境（解說卡，標「情境示意」） ----------
    S.append(card("s01_scene", "scene", "開場", "Demo 第一印象",
        [dict(t=(0, 7.5), text="爸爸走了。他的手機還解得開——\n手機裡那個錢包，誰解開，誰就能把東西轉走。")],
        "爸爸走了，手機還解得開。誰解開，誰就能把錢包裡的東西轉走。", left="情境示意（解說動畫）"))

    # ---------- 2 首頁（真實錄影）：主張＋撤走／撤不回 ----------
    m = marks("home2"); k = m["marks"]; bx = m["boxes"]
    f1 = focus_on(bx["standing"], 30)
    f2 = [86, 150, 1748, 830]
    d1, d2 = 7.0, 6.5
    S.append(dict(id="s02_home", chapter="圍爐的主張", kind="real", weight="Demo 第一印象", src="首頁（唯讀；裁切放大）",
        shots=[("take_home2", k["a"] + 0.5, d1, f1), ("take_home2", k["b"] + 0.4, d2, f2)],
        cues=[
            dict(t=(0, d1), text="圍爐：全體繼承人簽完之前，整份遺產一樣都不動。\n（正式站即時讀鏈：三人只簽了兩人）", dim=True, dim_a=0.93, boxes=[box(bx["standing"], f1, pad=14)]),
            dict(t=(d1, d1 + d2), text="測試網實測：沒鎖，握著私鑰 1 筆交易就撤走；\n圍爐鎖定後，同樣的撤回被合約退回。", dim=True, dim_a=0.93,
                 boxes=[box([116, 280, 420, 108], f2), box([1000, 280, 510, 108], f2)]),
        ],
        vo="圍爐讓整份遺產，在全體繼承人簽完之前一樣都不動。實測：沒鎖，一筆交易就被撤走；鎖定之後，撤不回。"))

    # ---------- 3 片名 ----------
    S.append(card("s03_title", "title", "圍爐 Hearthround", "—",
        [dict(t=(0, 4.5), text="圍爐 Hearthround：\n守住「過世到分割」這一段")], "我們是圍爐。"))

    # ---------- 4 問題 ----------
    S.append(card("s04_problem", "problem", "問題", "場景真實、能落地 25%", [
            dict(t=(0, 5.6), text="ME ID 一人一號，綁一個錢包地址；\n私鑰在自己的手機裡。"),
            dict(t=(5.6, 12.6), text="持有人過世，手機還在。家人只要解得開，\n一個人、一筆交易，就能全部轉走。"),
            dict(t=(12.6, 19), text="法律說要全體繼承人同意才能動；鏈上只認私鑰。\n圍爐補的就是這一步。"),
        ], "ME ID 一人一號，綁一個錢包，私鑰在自己的手機裡。持有人過世後，家人只要解得開，一個人就能全部轉走。可是法律說，要全體繼承人同意才能動。"))

    # ---------- 5 做法 ----------
    S.append(card("s05_how", "how", "做法", "場景真實、能落地 25%", [
            dict(t=(0, 8), text="生前：把 MEC、代幣、NFT 放進遺產金庫（在世時隨時可撤回）。\n過世：死亡證明一上鏈，金庫立刻鎖定。"),
            dict(t=(8, 17), text="每位繼承人用自己的錢包簽同意。少一人，一樣都不動；\n全簽完，合約一筆依應繼分分給每個人。"),
        ], "做法四步：生前放進遺產金庫；死亡證明一上鏈就鎖定；每位繼承人用自己的錢包簽，少一人就不動；全簽完，一筆分給每個人。", vo_extra="沒放進金庫的資產，圍爐管不到；留在原地址的，還是只認私鑰。"))

    # ---------- 6 證明一：整份遺產（真實錄影，三個聚光） ----------
    m = marks("estate2"); k = m["marks"]; bx = m["boxes"]
    L = 14.4
    S.append(dict(id="s06_estate", chapter="證明一：少一人簽，一樣都不動", kind="real", weight="錢真的在動 20%", src="案例→整份遺產（唯讀）",
        shots=[("take_estate2", k["a"] + 0.3, L, None)],
        cues=[
            dict(t=(0, 5.2), text="證明一：正式站上一件常駐的遺產案，\n數字是剛剛從 ME 測試網讀回來的。", dim=True, boxes=[box(bx["estate-stamp"])], masks=[[0, 880, 1920, 32, "#101828"]]),
            dict(t=(5.2, 9.8), text="金庫裡有 MEC、穩定幣、NFT，加上 9,000 股；\n金庫已鎖定。", dim=True, boxes=[box(union(bx["row-mec"], bx["row-shares"])), box([1606, 232, 180, 50], pad=4)], masks=[[0, 880, 1920, 32, "#101828"]]),
            dict(t=(9.8, L), text="三位繼承人只簽了兩位——\n少 1 人簽，四種資產一樣都沒動。", dim=True, boxes=[box([154, 574, 1612, 124]), box(bx["estate-line"], pad=4)], masks=[[0, 880, 1920, 32, "#101828"]]),
        ],
        vo="先看證明。這件遺產案，金庫裡有 MEC、穩定幣、NFT，加上九千股。三位繼承人只簽了兩位，四種資產一樣都沒動。", vo_extra="為什麼有兩排簽名？一排是股份的分割同意，一排是金庫資產的歸屬同意。這件常駐案件是故意停在三分之二，給大家隨時查的。"))

    # ---------- 7 證明二：親自簽（真實錄影；沿用 11/25 上午那次開案的片段，裁切放大；v18 只亮標題與按鈕、不亮長文） ----------
    m = marks("try"); k = m["marks"]; bx = m["boxes"]
    fw = [150, 150, 1324, 629]
    f3 = [150, 120, 1324, 629]
    f4 = [126, 283, 1324, 629]
    f5 = [150, 110, 1324, 629]
    a1 = 5.6; s1b = k["b"] + 5.9; b1 = (k["conn"] - 0.75) - s1b      # 鏡 1b 停在按下去的那一下（頁面還沒換）
    c1 = 5.4; d1_ = 3.9; e1 = 5.05; g1 = 9.0
    T = [0, a1, a1 + b1, a1 + b1 + c1, a1 + b1 + c1 + 2 * d1_, a1 + b1 + c1 + 2 * d1_ + e1, a1 + b1 + c1 + 2 * d1_ + e1 + g1]
    S.append(dict(id="s07_try", chapter="證明二：親自簽最後一個名", kind="real", weight="Demo 好上手 20%＋錢真的在動 20%", src="親自試→自己簽一次（11/25 上午開的那 1 件；裁切放大）",
        shots=[("take_try", k["b"] + 0.3, a1, fw), ("take_try", s1b, b1, fw), ("take_try", k["open"] - 2.2, c1, fw),
               ("take_try", k["ready2"] + 0.2, d1_, f3), ("take_try", k["ready2"] + 0.2, d1_, f3),      # 同一個靜止畫面接兩次，讓字幕讀得完
               ("take_try", k["sign"] - 4.6, e1, f4), ("take_try", k["done2"] + 0.3, g1, f5)],
        cues=[
            dict(t=(T[0], T[1]), text="證明二：評審可以親自簽，不用登入、不用準備任何幣。\n有 ME ID 的人，走第一張卡。", dim=True, dim_a=0.9,
                 boxes=[box([232, 212, 420, 52], fw, pad=4), box([248, 556, 454, 78], fw, pad=4)]),
            dict(t=(T[1], T[2]), text="這支影片用一次性測試錢包示範，\n讓沒有 ME ID 的評審也能照做。", dim=True, dim_a=0.9,
                 boxes=[box([752, 212, 470, 52], fw, pad=4), box(bx["bbtn"], fw, pad=8)]),
            dict(t=(T[2], T[3]), text="按「開案」。這個體驗案不設身分門檻；\nME ID 把關在下一段示範。", dim=True, dim_a=0.85, boxes=[box([130, 294, 1660, 164], fw, pad=0)]),
            dict(t=(T[3], T[4]), text="停在 2/3，就差你。前兩位是預先代簽的示範繼承人；\n真實情況是三個人各自用自己的錢包簽。", dim=True, dim_a=0.88, boxes=[box([223, 200, 420, 38], f3, pad=6)],
                 chip="等待上鏈（已剪）", chip_to=T[3] + 3.2),
            dict(t=(T[4], T[5]), text="按下「用錢包簽名」——只是簽名，不花錢；\n手續費由圍爐以 MEC 代付。", dim=True, dim_a=0.85, boxes=[box([130, 436, 1660, 208], f4, pad=0)]),
            dict(t=(T[5], T[5] + 4.6), text="全體簽完：3/3，案件已分割，\n3,000 股示範股份進了這個錢包。", dim=True, dim_a=0.85, boxes=[box(bx["done"], f5, pad=6)],
                 chip="等待上鏈（已剪）", chip_to=T[5] + 3.2),
            dict(t=(T[5] + 4.6, T[6]), text="不是網頁自己說的：\n持股是剛剛從 ME 測試網讀回來的。", dim=True, dim_a=0.85, boxes=[box(bx["chain"], f5, pad=6)]),
        ],
        vo="再來，評審可以親自簽。有 ME ID 的人走第一張卡；這支影片用一次性測試錢包示範。按開案，你是第三位繼承人，前兩位是預先代簽的示範繼承人。按下簽名，三千股示範股份就進了這個錢包。",
        vo_extra="真實情況是三個人各自用自己的錢包簽；這個體驗案不設身分門檻，ME ID 的把關在下一段。"))

    # ---------- 8 ME 使用（解說卡） ----------
    S.append(card("s08_me", "me", "ME 使用：ME 鏈、MEC、ME ID", "ME 原生能力當主角 25%",
        [dict(t=(0, 9.8), text="剛才的體驗不查身分。接下來是查身分的版本：\n資格夠的、資格不夠被拒的、隊員用真實 ME ID 走完的。")],
        "圍爐三處用到 ME。剛才的體驗不查身分，接下來是查身分的三關。"))

    # ---------- 9 ME ID 讀鏈（真實錄影） ----------
    # 入鏡的 1788228745704 是 ME 測試網既有的測試帳號（README 體驗方式第 8 點、體驗方式說明第 7 點、網站輸入框提示都這樣寫），不是隊員的 ME ID
    m = marks("meid2"); k = m["marks"]; bx = m["boxes"]
    fa = [130, 200, 1180, 560]
    fb = [130, 196, 1180, 560]
    l0, la, lb = 4.6, 4.2, 7.5
    S.append(dict(id="s09_meid", chapter="ME ID 把關（一）：資格夠的", kind="real", weight="ME 原生能力當主角 25%", src="親自試→用你的 ME ID 參加（測試網測試帳號；資料一致，沒有寫鏈）",
        shots=[("take_meid2", k["a"] + 0.1, l0, None), ("take_meid2", k["read"] - 3.8, la, fa), ("take_meid2", k["r"] + 0.3, lb, fb)],
        cues=[
            dict(t=(0, l0), text="資格資料直接讀 ME 鏈，\n不是我們自己填的（含測試網測試帳號）。", dim=True, dim_a=0.88, boxes=[box([126, 176, 1668, 172], pad=0)]),
            dict(t=(l0, l0 + la), text="輸入一個 ME ID 號碼\n（這裡用 ME 測試網的測試帳號）——", dim=True, dim_a=0.88, boxes=[box(union(bx["input"], bx["btn"]), fa)]),
            dict(t=(l0 + la, l0 + la + lb), text="網站從 ME 鏈上讀回：KYC（實名驗證）二級，夠資格；\n分到的資產，直接撥到它綁定的錢包。", dim=True, dim_a=0.9,
                 boxes=[box([160, 238, 1140, 57], fb, pad=2), box([160, 471, 1140, 59], fb, pad=2)]),
        ],
        vo="第一關，資格夠的：輸入一個 ME ID 號碼，網站從 ME 鏈上讀回實名驗證二級，資產直接撥到它綁定的錢包。"))

    # ---------- 10 KYC 不足被拒（真實畫面：ME 測試網節點回覆；v18 其餘 JSON 壓到看不清） ----------
    m = marks("kyc"); k = m["marks"]; bx = m["boxes"]
    L = 8.5
    S.append(dict(id="s10_kyc", chapter="ME ID 把關（二）：資格不夠，合約拒絕", kind="real", weight="ME 原生能力當主角 25%", src="ME 測試網節點對交易 0BC761E9… 的原始回覆（網站原理頁連到的同一筆）",
        left="真實畫面｜ME 測試網節點的原始回覆（只加換行與放大字級）",
        shots=[("take_kyc", k["a"] + 0.5, L, None)],
        cues=[dict(t=(0, L), text="KYC 等級不夠的人來簽，ME 鏈上的合約直接拒絕——\n這是那筆交易：要求至少 2 級，簽名人是 0。", dim=True, dim_a=0.965,
                   boxes=[box(bx["raw"], None, "交易 0BC761E9…・區塊 5,382,988・鏈上回覆原文", "top", 10)])],
        vo="第二關，資格不夠：等級不夠的人來簽，ME 鏈上的合約直接拒絕。"))

    # ---------- 11 隊員真實 ME ID 領回（真實錄影：交易查詢頁的事件；位址、ME ID 雜湊已遮，交易雜湊不入鏡） ----------
    # 機制依 README 第三章「隊員本人真實的 ME ID 自證並領回」：KYC 2、沒有子帳戶，帳戶型別證明不了 → 2,500 股＋0.0075 MEC 先託管；本人主帳戶送自證交易後自己領回
    m = marks("txm"); k = m["marks"]; bx = m["boxes"]
    fb = [150, 150, 1500, 712]
    kk = W / fb[2]
    mk = lambda ms: [[max(0, round((x[0] - fb[0]) * kk) - 10), round((x[1] - fb[1]) * kk) - 6, (W if (x[0] + x[2] - fb[0]) * kk > W - 60 else round(x[2] * kk) + 22), round(x[3] * kk) + 12] for x in ms if (x[1] - fb[1]) * kk > -40]
    lb = 7.0
    notes1 = [[96, 668, "真實 ME ID・KYC 2 級", 52]]
    notes2 = [[96, 668, "真實 ME ID・KYC 2 級", 52], [690, 668, "領回 2,500 股", 52], [1100, 668, "股利 0.0075 MEC", 52], [716, 358, "＝ 0.0075 MEC", 28]]
    S.append(dict(id="s11_member", chapter="ME ID 把關（三）：真實 ME ID 走完一次", kind="real", weight="ME 原生能力當主角 25%", src="交易查詢頁：隊員本人真實 ME ID 領回託管那筆交易的事件（隊員位址與 ME ID 雜湊已遮；交易雜湊不入鏡）",
        shots=[("take_txm", k["ev"] + 0.4, lb, fb), ("take_txm", k["ev"] + 0.4, lb, fb)],
        cues=[
            dict(t=(0, lb), text="隊員本人真實的 ME ID 也走完一次：KYC 2 級，但當時\n錢包證明不了是本人的，所以他那一份先託管。", dim=True, dim_a=0.6,
                 boxes=[box(bx["ev"], fb, pad=2)], masks=mk(m["masks_ev"]), notes=notes1),
            dict(t=(lb, 2 * lb), text="本人用主帳戶送交易自證之後，自己領回：\n2,500 股，和 0.0075 MEC 股利。（位址已遮）", dim=True, dim_a=0.6,
                 boxes=[box(bx["ev"], fb, pad=2), box(bx["div"], fb, pad=2)], masks=mk(m["masks_ev"]), notes=notes2),
        ],
        vo="第三關，隊員本人真實的 ME ID：當時證明不了錢包是他的，先託管；自證之後，領回兩千五百股和 MEC 股利。"))

    # ---------- 12 延伸：股份（真實錄影，唯讀試算；v18 併成一個鏡頭） ----------
    m = marks("cases2"); k = m["marks"]
    L = 8.6
    S.append(dict(id="s12_cases", chapter="延伸：公司股份也一樣", kind="real", weight="洞察與證據 10%", src="案例→股份案例（延伸）（按鈕只做唯讀試算）",
        shots=[("take_cases2", k["c1"] - 2.4, L, None)],
        cues=[
            dict(t=(0, 3.4), text="公司股份也一樣：一般做法 1 筆轉走 9,000 股；\n圍爐少 1 人簽，現場按「分割」被合約擋下。", dim=True, dim_a=0.85, boxes=[box([126, 232, 830, 174], pad=0), box([966, 232, 828, 174], pad=0)]),
            dict(t=(3.4, L), text="公司股份也一樣：一般做法 1 筆轉走 9,000 股；\n圍爐少 1 人簽，現場按「分割」被合約擋下。", dim=True, dim_a=0.85, boxes=[box([126, 232, 830, 174], pad=0), box([966, 232, 828, 174], pad=0), box([126, 682, 1668, 144], pad=2)], _cont=True),
        ],
        vo="公司股份也一樣：一般做法一筆轉走九千股；圍爐少一人簽，就被擋下。"))

    # ---------- 13 三個必問題（v19 加第三題；依專案說明第 55、158 行「只鎖得住放進金庫的資產」） ----------
    S.append(card("s13_qa", "qa", "三個一定會被問的問題", "場景真實、能落地 25%", [
            dict(t=(0, 6.6), text="死亡證明誰上鏈？現在由模擬的戶政簽發；\n正式上線要換成真正戶政機關的簽章，這一步還沒做。"),
            dict(t=(6.6, 13.5), text="有人不簽、或私鑰遺失？改走法院裁判書，不需要全體簽名——\n測試網已用模擬法院跑過一件。"),
            dict(t=(13.5, 19.5), text="沒放進金庫的呢？擋不住，圍爐只保護放進金庫的資產；\n所以金庫在世時隨時可以撤回，先放不影響使用。"),
        ], "死亡證明現在由模擬的戶政簽發，正式上線要換成真正戶政的簽章，還沒做。有人不簽，就改走法院裁判書。沒放進金庫的擋不住，所以金庫在世時隨時可撤回。", vo_extra="正式上線時，戶政與法院都要先被加進合約的信任清單，它們簽發的證明才算數。"))

    # ---------- 14 誰需要、對 MEC 的意義（v19；850 萬是官方公告原句，見 00_發想/奪冠研究_2026-11-12.md 第 21 行；不加任何估算母體） ----------
    S.append(card("s14_who", "who", "誰需要、對 MEC 的意義", "場景真實、能落地 25%",
        [dict(t=(0, 9.5), text="誰需要：每個 ME ID 持有人的繼承人。\n每件案約 16～23 筆 MEC 交易（推論）；量與價還沒有訪談數字。")],
        "誰需要？每個 ME ID 持有人的繼承人；每件案都要用 MEC 付手續費。", vo_extra="收費方式還是推論，量和價要等訪談，我們不編數字。"))

    # ---------- 15 三個數字 ----------
    S.append(card("s15_numbers", "numbers", "實測數字", "洞察與證據 10%",
        [dict(t=(0, 7.5), text="實測：開案 16.8 秒、簽名到分割 9.1 秒；\n測試網交易 93＋103 筆，失敗 0。")],
        "實測：開案十六點八秒，簽名到分割九點一秒，交易失敗零。"))

    # ---------- 16 收尾 ----------
    S.append(card("s16_end", "end", "圍爐 Hearthround", "Demo 第一印象", [
            dict(t=(0, 2.4), text="一份遺產、所有資產，少一人簽，一樣都不動。"),
            dict(t=(2.4, 10.5), text="這是測試網示範，人物與機構是模擬。\n第一個外部簽名，可以是你。succession-registrar.pages.dev"),
        ], "一份遺產、所有資產，少一人簽，一樣都不動。這是測試網示範，第一個外部簽名，可以是你。"))
    return S
