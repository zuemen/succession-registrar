# 圍爐 Hearthround Demo 影片 v17 分段規格（單一來源）：片段、聚焦裁切、字幕、聚光框、遮蔽、旁白都在這裡。
# build.py 讀這份＋原始片段的 marks_*.json，算出每段秒數、合成影片、產生 .srt、旁白稿與腳本分段表。（v16 的規格留在 spec_v16.py）
# v17（2026-11-25，依冷看評審意見重剪）：開場加情境、真實畫面「一個鏡頭只看一處」（裁切放大＋其餘壓暗）、刪雜湊牆、
# ME ID 段改成鏈上實例、加兩個必問題與誰付錢、數字卡只留三個、外部簽名 0 只在收尾講一次。
# 數字只用 repo docs/數字出處.md 已登記的現行值（16.8／9.1 秒、93／103 筆、一件 19 筆與 16～23 筆推論）。
import json
from common import RAW, W, CH

# 解說卡長度（秒）；畫面在 cards.html
CARDS = {"scene": 8, "title": 4.5, "problem": 19, "how": 17, "me": 9, "qa": 13.5, "who": 9.5, "numbers": 8, "end": 10.5}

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


def card(sid, name, chapter, weight, cues, vo, left=None):
    d = dict(id=sid, chapter=chapter, kind="card", weight=weight, src=f"解說卡 {name}", shots=[(f"card_{name}", 0, CARDS[name])], cues=cues, vo=vo)
    if left:
        d["left"] = left
    return d


def segments():
    S = []

    # ---------- 1 情境（解說卡，標「情境示意」） ----------
    S.append(card("s01_scene", "scene", "開場", "Demo 第一印象",
        [dict(t=(0, 8), text="爸爸走了。他的手機還解得開——\n手機裡那個錢包，誰解開，誰就能把東西轉走。")],
        "爸爸走了，手機還解得開。誰解開，誰就能把錢包裡的東西轉走。", left="情境示意（解說動畫）"))

    # ---------- 2 首頁（真實錄影）：主張＋撤走／撤不回 ----------
    m = marks("home2"); k = m["marks"]; bx = m["boxes"]
    f1 = focus_on(bx["standing"], 30)
    f2 = [86, 150, 1748, 830]
    d1, d2 = 7.0, 6.5
    S.append(dict(id="s02_home", chapter="圍爐的主張", kind="real", weight="Demo 第一印象", src="首頁（唯讀；裁切放大）",
        shots=[("take_home2", k["a"] + 0.5, d1, f1), ("take_home2", k["b"] + 0.4, d2, f2)],
        cues=[
            dict(t=(0, d1), text="圍爐：全體繼承人簽完之前，整份遺產一樣都不動。\n（正式站即時讀鏈：三人只簽了兩人）"),
            dict(t=(d1, d1 + d2), text="測試網實測：沒鎖，握著私鑰 1 筆交易就撤走；\n圍爐鎖定後，同一把私鑰撤不回。", dim=True, dim_a=0.74,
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
            dict(t=(0, 8), text="生前：把 MEC、代幣、NFT 放進遺產金庫（一支智能合約）。\n過世：死亡證明一上鏈，金庫立刻鎖定。"),
            dict(t=(8, 17), text="每位繼承人用自己的錢包簽同意。少一人，一樣都不動；\n全簽完，合約一筆依應繼分分給每個人。"),
        ], "做法四步：生前放進遺產金庫；死亡證明一上鏈就鎖定；每位繼承人用自己的錢包簽，少一人就不動；全簽完，一筆分給每個人。"))

    # ---------- 6 證明一：整份遺產（真實錄影，三個聚光） ----------
    m = marks("estate2"); k = m["marks"]; bx = m["boxes"]
    L = 14.4
    S.append(dict(id="s06_estate", chapter="證明一：少一人簽，一樣都不動", kind="real", weight="錢真的在動 20%", src="案例→整份遺產（唯讀）",
        shots=[("take_estate2", k["a"] + 0.3, L, None)],
        cues=[
            dict(t=(0, 5.2), text="證明一：正式站上一件常駐的遺產案，\n數字是剛剛從 ME 測試網讀回來的。", dim=True, boxes=[box(bx["estate-stamp"])]),
            dict(t=(5.2, 9.8), text="金庫裡有 MEC、穩定幣、NFT，加上 9,000 股；\n金庫已鎖定。", dim=True, boxes=[box(union(bx["row-mec"], bx["row-shares"])), box([1606, 232, 180, 50], pad=4)]),
            dict(t=(9.8, L), text="三位繼承人只簽了兩位——\n少 1 人簽，四種資產一樣都沒動。", dim=True, boxes=[box([154, 574, 1612, 124]), box(bx["estate-line"], pad=4)]),
        ],
        vo="先看證明。這件遺產案，金庫裡有 MEC、穩定幣、NFT，加上九千股。三位繼承人只簽了兩位，四種資產一樣都沒動。"))

    # ---------- 7 證明二：親自簽（真實錄影；沿用 11/25 那次開案的片段，裁切放大） ----------
    m = marks("try"); k = m["marks"]; bx = m["boxes"]
    fw = [150, 150, 1324, 629]
    f3 = [150, 120, 1324, 629]
    f4 = [126, 283, 1324, 629]
    f5 = [150, 110, 1324, 629]
    a1 = 6.0; s1b = k["b"] + 6.3; b1 = (k["conn"] + 0.4) - s1b
    c1 = 4.4; d1_ = 5.0; e1 = 5.05; g1 = 9.0
    T = [0, a1, a1 + b1, a1 + b1 + c1, a1 + b1 + c1 + d1_, a1 + b1 + c1 + d1_ + e1, a1 + b1 + c1 + d1_ + e1 + g1]
    S.append(dict(id="s07_try", chapter="證明二：親自簽最後一個名", kind="real", weight="Demo 好上手 20%＋錢真的在動 20%", src="親自試→自己簽一次（11/25 開的那 1 件；裁切放大）",
        shots=[("take_try", k["b"] + 0.3, a1, fw), ("take_try", s1b, b1, fw), ("take_try", k["open"] - 2.2, c1, fw), ("take_try", k["ready2"] + 0.2, d1_, f3),
               ("take_try", k["sign"] - 4.6, e1, f4), ("take_try", k["done2"] + 0.3, g1, f5)],
        cues=[
            dict(t=(T[0], T[1]), text="證明二：評審可以親自簽，不用登入、不用準備任何幣。\n有 ME ID 的人，走第一張卡。", dim=True, boxes=[box(bx["me"], fw, pad=4)]),
            dict(t=(T[1], T[2]), text="這支影片用一次性測試錢包示範，\n讓沒有 ME ID 的評審也能照做。", dim=True, boxes=[box([742, 203, 503, 446], fw, pad=4)], box_to=T[2] - 0.5),
            dict(t=(T[2], T[3]), text="按「開案」：你當第 3 位繼承人，\n伺服器把案件送上 ME 測試網。", dim=True, boxes=[box([130, 294, 1660, 164], fw, pad=0)]),
            dict(t=(T[3], T[4]), text="前兩位已簽，停在 2/3，就差你。\n現在，一股都還沒動。", dim=True, boxes=[box(bx["ready"], f3, pad=6)],
                 chip="等待上鏈（已剪）・這次實際 %.1f 秒" % m["open_seconds"], chip_to=T[3] + 3.2),
            dict(t=(T[4], T[5]), text="按下「用錢包簽名」——只是簽名，不花錢；\n手續費由圍爐以 MEC 代付。", dim=True, boxes=[box([130, 436, 1660, 208], f4, pad=0)]),
            dict(t=(T[5], T[5] + 4.6), text="全體簽完：3/3，案件已分割，\n3,000 股示範股份進了這個錢包。", dim=True, boxes=[box(bx["done"], f5, pad=6)],
                 chip="等待上鏈（已剪）・這次實際 %.1f 秒" % m["sign_seconds"], chip_to=T[5] + 3.2),
            dict(t=(T[5] + 4.6, T[6]), text="不是網頁自己說的：\n持股是剛剛從 ME 測試網讀回來的。", dim=True, boxes=[box(bx["chain"], f5, pad=6)]),
        ],
        vo="再來，評審可以親自簽。有 ME ID 的人走第一張卡；這支影片用一次性測試錢包示範。按開案，你是第三位繼承人，前兩位已經簽了，一股都還沒動。按下簽名，三千股示範股份就進了這個錢包。"))

    # ---------- 8 ME 使用（解說卡） ----------
    S.append(card("s08_me", "me", "ME 使用：ME 鏈、MEC、ME ID", "ME 原生能力當主角 25%",
        [dict(t=(0, 9), text="圍爐三處用到 ME：合約跑在 ME 鏈上、\n遺產與手續費用 MEC、繼承人的資格看 ME ID。")],
        "圍爐三處用到 ME：合約在 ME 鏈上，遺產用 MEC，資格看 ME ID。"))

    # ---------- 9 ME ID 讀鏈（真實錄影，放大只留兩行） ----------
    m = marks("meid2"); k = m["marks"]; bx = m["boxes"]
    fa = [130, 200, 1180, 560]
    fb = [130, 196, 1180, 560]
    la, lb = 5.0, 7.5
    S.append(dict(id="s09_meid", chapter="ME ID 把關（一）：等級從鏈上讀", kind="real", weight="ME 原生能力當主角 25%", src="親自試→用你的 ME ID 參加（測試網測試帳號；資料一致，沒有寫鏈）",
        shots=[("take_meid2", k["read"] - 4.6, la, fa), ("take_meid2", k["r"] + 0.3, lb, fb)],
        cues=[
            dict(t=(0, la), text="輸入一個 ME ID 號碼\n（這裡用 ME 測試網的測試帳號）——", dim=True, boxes=[box(union(bx["input"], bx["btn"]), fa)]),
            dict(t=(la, la + lb), text="網站從 ME 鏈上讀回：KYC（實名驗證）二級，夠資格；\n分到的資產，直接撥到它綁定的錢包。", dim=True,
                 boxes=[box([160, 238, 1140, 57], fb, pad=2), box([160, 471, 1140, 59], fb, pad=2)]),
        ],
        vo="輸入一個 ME ID 號碼，網站從 ME 鏈上讀回：實名驗證二級，夠資格，資產直接撥到它綁定的錢包。"))

    # ---------- 10 KYC 不足被拒（真實畫面：ME 測試網節點回覆） ----------
    m = marks("kyc"); k = m["marks"]; bx = m["boxes"]
    L = 8.5
    S.append(dict(id="s10_kyc", chapter="ME ID 把關（二）：等級不夠，合約拒絕", kind="real", weight="ME 原生能力當主角 25%", src="ME 測試網節點對交易 0BC761E9… 的原始回覆（網站原理頁連到的同一筆）",
        left="真實畫面｜ME 測試網節點的原始回覆（只加換行與放大字級）",
        shots=[("take_kyc", k["a"] + 0.5, L, None)],
        cues=[dict(t=(0, L), text="KYC 等級不夠的人來簽，ME 鏈上的合約直接拒絕——\n這是那筆交易：要求至少 2 級，簽名人是 0。", dim=True, dim_a=0.8,
                   boxes=[box(bx["raw"], None, "交易 0BC761E9…・區塊 5,382,988・鏈上回覆原文", "top", 10)])],
        vo="等級不夠的人來簽，ME 鏈上的合約直接拒絕。這是那筆交易。"))

    # ---------- 11 隊員真實 ME ID 領回（真實錄影：交易查詢頁；位址已遮） ----------
    m = marks("txm"); k = m["marks"]; bx = m["boxes"]
    fa = [126, 199, 1500, 712]
    fb = [150, 150, 1500, 712]
    la1 = 1.9; la2 = 3.4; lb = 6.5
    mk = lambda ms, f: [tr(x, f) for x in ms if tr(x, f)[2] > 4 and tr(x, f)[3] > 4]
    S.append(dict(id="s11_member", chapter="ME ID 把關（三）：真實 ME ID 走過一次", kind="real", weight="ME 原生能力當主角 25%", src="交易查詢頁：隊員本人真實 ME ID 領回託管的那筆交易（隊員位址與 ME ID 雜湊已遮）",
        shots=[("take_txm", k["q"] - 1.6, la1, fa), ("take_txm", k["got"] + 0.2, la2, fa), ("take_txm", k["ev"] + 0.4, lb, fb)],
        cues=[
            dict(t=(0, la1), text="隊員本人真實的 ME ID 也走過一次。\n把那筆交易貼進查詢頁——", dim=True, boxes=[box(bx["input"], fa)]),
            dict(t=(la1, la1 + la2), text="隊員本人真實的 ME ID 也走過一次。\n把那筆交易貼進查詢頁——", dim=True, boxes=[box([150, 570, 700, 50], fa)], masks=mk(m["masks_top"], fa), _cont=True),
            dict(t=(la1 + la2, la1 + la2 + lb), text="鏈上讀回：本人自己領回託管的 2,500 股，\n和 0.0075 MEC 股利。（隊員的位址已遮）", dim=True, dim_a=0.6,
                 boxes=[box(bx["ev"], fb, pad=2), box(bx["div"], fb, pad=2)], masks=mk(m["masks_ev"], fb)),
        ],
        vo="隊員本人真實的 ME ID 也走過一次：本人自己領回託管的兩千五百股和 MEC 股利。"))

    # ---------- 12 延伸：股份（真實錄影，唯讀試算） ----------
    m = marks("cases2"); k = m["marks"]
    L = 12.3
    S.append(dict(id="s12_cases", chapter="延伸：公司股份也一樣", kind="real", weight="洞察與證據 10%", src="案例→股份案例（延伸）（按鈕只做唯讀試算）",
        shots=[("take_cases2", k["c1"] - 6.0, L, None)],
        cues=[
            dict(t=(0, 5.8), text="公司股份也一樣：一般做法，1 筆交易轉走 9,000 股；\n圍爐少 1 人簽，0 股移動。", dim=True, boxes=[box([126, 232, 830, 174], pad=0), box([966, 232, 828, 174], pad=0)]),
            dict(t=(5.8, L), text="現場按「分割」——\n被合約擋下：少一位繼承人的簽名。", dim=True, boxes=[box([126, 682, 1668, 144], pad=2)], box_from=7.1),
        ],
        vo="公司股份也一樣：一般做法，一筆交易就能轉走九千股。圍爐少一人簽，現場按分割，被合約擋下。"))

    # ---------- 13 兩個必問題 ----------
    S.append(card("s13_qa", "qa", "兩個一定會被問的問題", "場景真實、能落地 25%", [
            dict(t=(0, 6.6), text="死亡證明誰上鏈？現在由模擬的戶政簽發；\n正式上線要換成真正戶政機關的簽章，這一步還沒做。"),
            dict(t=(6.6, 13.5), text="有人不簽、或私鑰遺失？改走法院裁判書，不需要全體簽名——\n測試網已用模擬法院跑過一件。"),
        ], "死亡證明現在由模擬的戶政簽發，正式上線要換成真正戶政的簽章，還沒做。有人不簽，就改走法院裁判書。"))

    # ---------- 14 誰需要、誰付錢 ----------
    S.append(card("s14_who", "who", "誰需要、誰付錢", "場景真實、能落地 25%",
        [dict(t=(0, 9.5), text="誰需要：過世持有人的繼承人；延伸到股務代理與代幣平台。\n收費方式是推論，量與價待訪談，我們不編數字。")],
        "誰需要？過世持有人的繼承人。收費方式還是推論，量和價等訪談，不編數字。"))

    # ---------- 15 三個數字 ----------
    S.append(card("s15_numbers", "numbers", "實測數字", "洞察與證據 10%",
        [dict(t=(0, 8), text="實測：開案 16.8 秒、簽名到分割 9.1 秒；\n測試網交易 93＋103 筆，失敗 0。")],
        "實測：開案十六點八秒，簽名到分割九點一秒，測試網交易失敗零。"))

    # ---------- 16 收尾 ----------
    S.append(card("s16_end", "end", "圍爐 Hearthround", "Demo 第一印象", [
            dict(t=(0, 3.8), text="一份遺產、所有資產，少一人簽，一樣都不動。"),
            dict(t=(3.8, 10.5), text="這是測試網示範，人物與機構是模擬。\n第一個外部簽名，可以是你。succession-registrar.pages.dev"),
        ], "一份遺產、所有資產，少一人簽，一樣都不動。這是測試網示範，第一個外部簽名，可以是你。"))
    return S
