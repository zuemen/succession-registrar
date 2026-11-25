# 圍爐 Hearthround Demo 影片 v16 分段規格（單一來源）：片段、字幕、標註框、旁白都在這裡。
# build.py 讀這份＋原始片段的 marks_*.json，算出每段秒數、合成影片、產生 .srt、旁白稿與腳本分段表。
# 數字只用 repo docs/數字出處.md 已登記的現行值（16.8／9.1 秒、93／103 筆、28 項、113／51／74、外部簽名 0）。
import json
from common import RAW

# 解說卡長度（秒）；畫面在 cards.html
CARDS = {"title": 6, "problem": 25.5, "how": 21, "me": 14, "numbers": 18, "end": 9}

REAL = "真實錄影｜正式站 succession-registrar.pages.dev"
REAL_R = "ME 測試網・人物與機構為模擬"
ANIM = "解說動畫"


def marks(name):
    f = RAW / f"marks_{name}.json"
    return json.loads(f.read_text(encoding="utf-8")) if f.exists() else None


def box(b, label=None, pos="top", pad=10):
    """b＝[x, y, w, h]（內容區 1920×912 座標）→ 標註框"""
    return {"x": b[0] - pad, "y": b[1] - pad, "w": b[2] + 2 * pad, "h": b[3] + 2 * pad, "label": label, "pos": pos}


def union(*bs):
    x0 = min(b[0] for b in bs); y0 = min(b[1] for b in bs)
    x1 = max(b[0] + b[2] for b in bs); y1 = max(b[1] + b[3] for b in bs)
    return [x0, y0, x1 - x0, y1 - y0]


def segments():
    S = []

    # ---------- 1 冷開場：首頁（真實錄影） ----------
    m = marks("home"); k = m["marks"]; bx = m["boxes"]
    t0 = k["a"]; tb = k["b"] - t0; end = k["end"] - 1.5 - t0
    S.append(dict(id="s01_open", chapter="開場", kind="real", weight="Demo 第一印象", src="首頁（唯讀）",
        shots=[("take_home", t0, end)],
        cues=[
            dict(t=(0, 5), text="人過世了，錢包的私鑰還在。\n握著私鑰的人，一筆交易就能把遺產轉走。", boxes=[box(bx["problem"])]),
            dict(t=(5, tb - 1.7), text="圍爐：全體繼承人簽完之前，\n整份遺產一樣都不動。", boxes=[box(bx["standing"], "即時從 ME 測試網讀回：只簽 2/3，四種資產都沒動", "bottom", 6)]),
            dict(t=(tb - 1.7, end), text="測試網實測對照：沒鎖，握私鑰 1 筆交易就撤走；\n圍爐鎖定後，同一把私鑰撤不回。", boxes=[box(bx["duel"])], box_from=tb),
        ],
        vo="人過世了，錢包的私鑰還在。握著私鑰的人，一筆交易就能把遺產轉走。圍爐讓整份遺產，在全體繼承人簽完之前，一樣都不動。"))

    # ---------- 2 片名卡 ----------
    S.append(dict(id="s02_title", chapter="圍爐 Hearthround", kind="card", weight="—", src="片名卡", shots=[("card_title", 0, CARDS["title"])],
        cues=[dict(t=(0, CARDS["title"]), text="圍爐 Hearthround：替 ME ID 持有人，\n守住過世到分割之間的這一段。")],
        vo="我們是圍爐。"))

    # ---------- 3 問題（解說動畫）：場景真實、能落地 ----------
    S.append(dict(id="s03_problem", chapter="問題", kind="card", weight="場景真實、能落地 25%", src="問題卡三幕", shots=[("card_problem", 0, CARDS["problem"])],
        cues=[
            dict(t=(0, 8.4), text="ME ID 是 Meta Earth 的實名數位身分：一人一號，\n綁一個錢包地址；私鑰存在自己的手機裡。"),
            dict(t=(8.4, 17.1), text="持有人過世，手機還在。家人只要解得開，\n一個人、一筆交易，就能把資產全部轉走。"),
            dict(t=(17.1, 25.5), text="法律說：遺產分割前屬全體繼承人共有，要全體同意才能動。\n鏈上卻只認私鑰——圍爐補的就是這一步。"),
        ],
        vo="ME ID 是一人一號的實名身分，綁一個錢包，私鑰在自己的手機裡。持有人過世後，家人只要解得開手機，一個人就能把資產全部轉走。可是法律說，遺產分割前屬於全體繼承人，要全體同意才能動。"))

    # ---------- 4 怎麼運作（解說動畫） ----------
    S.append(dict(id="s04_how", chapter="做法", kind="card", weight="場景真實、能落地 25%", src="運作卡四步", shots=[("card_how", 0, CARDS["how"])],
        cues=[
            dict(t=(0, 9.3), text="生前：把 MEC、代幣、NFT 放進遺產金庫（一支智能合約）。\n過世：死亡證明一上鏈，金庫立刻鎖定。"),
            dict(t=(9.3, 21), text="每位繼承人用自己的錢包簽同意。少一人，一樣都不動；\n全簽完，合約一筆依應繼分分給每個人。"),
        ],
        vo="做法是四步。生前把資產放進遺產金庫；死亡證明一上鏈，金庫立刻鎖定。每位繼承人用自己的錢包簽同意，少一人就一樣都不動；全部簽完，合約一筆分給每個人。"))

    # ---------- 5 證明一：整份遺產頁（真實錄影） ----------
    m = marks("estate"); k = m["marks"]; bx = m["boxes"]
    a = k["a"] + 1.0; b = k["b"]; c = k["c"]; d = k["d"]
    d1 = (b + 12.0) - a                      # 第一鏡：頁首 → 常駐案件
    d2 = (d + 0.1) - (c - 1.75)              # 第二鏡：案件 E
    tb = b - a
    S.append(dict(id="s05_estate", chapter="證明一：少一人簽，一樣都不動", kind="real", weight="錢真的在動 20%", src="案例→整份遺產（唯讀）",
        shots=[("take_estate", a, d1), ("take_estate", c - 1.75, d2)],
        cues=[
            dict(t=(0, tb - 1.6), text="證明一：這是正式站，\n數字是剛剛從 ME 測試網讀回來的。", boxes=[box(bx["stamp"], "即時讀鏈：區塊高度與讀取時間", "top")]),
            dict(t=(tb - 1.6, tb + 5.8), text="一件常駐案件：金庫裡有 MEC、穩定幣、NFT，\n加上 9,000 股，金庫已鎖定。", box_from=tb,
                 boxes=[box(union(bx["row-mec"], bx["row-shares"]), None, "top", 8), box([1606, 232, 180, 50], None, "top", 4)]),
            dict(t=(tb + 5.8, d1), text="三位繼承人只簽了兩位——\n少 1 人簽，四種資產一樣都沒動。",
                 boxes=[box([154, 574, 1612, 124], None, "top", 8), box(bx["estate-line"], None, "top", 4)]),
            dict(t=(d1, d1 + d2), text="另一件案件全體簽完：股份與金庫資產各一筆交易分出；\n資格不足的那份先託管，本人再用自己的錢包領回。", chip="每一筆都附交易雜湊，可點開查"),
        ],
        vo="先看證明。這是正式站，數字是剛剛從鏈上讀回來的。這件常駐案件，金庫裡有 MEC、穩定幣、NFT，加上九千股。三位繼承人只簽了兩位，四種資產一樣都沒動。另一件案件全體簽完，資產才一筆分出。"))

    # ---------- 6 證明二：親自簽（真實錄影，開 1 件體驗案件） ----------
    m = marks("try")
    if m:
        k = m["marks"]; bx = m["boxes"]
        CUT = 2.0                                               # 錢包卡靜止畫面剪掉 2 秒（畫面沒有變化）
        s1 = k["a"] + 0.8; l1a = (k["b"] + 6.5) - s1; l1 = (k["open"] + 3.6) - s1 - CUT          # 鏡 1：連錢包 → 按開案
        s2 = k["ready"] - 1.2; l2 = (k["sign"] + 0.45) - s2      # 鏡 2：2/3 就差你 → 按簽名
        s3 = k["done"] + 0.05; l3 = (k["done2"] + 9.0) - s3      # 鏡 3：3/3、3,000 股
        s4 = k["txlink"] - 0.3; l4 = (k["tx"] + 5.5) - s4       # 鏡 4：點交易雜湊 → 交易查詢頁
        tb = k["b"] - s1; tconn = k["conn"] - s1 - 1.3 - CUT; topen = k["open"] - s1 - 1.3 - CUT
        r2 = l1 + (k["ready2"] - s2); r3 = l1 + (k["ready3"] - s2); sg = l1 + (k["sign"] - s2)
        T2 = l1 + l2; d2 = T2 + (k["done2"] - s3); T3 = T2 + l3; tx = T3 + (k["tx"] - s4)
        S.append(dict(id="s06_try", chapter="證明二：親自簽最後一個名", kind="real", weight="Demo 好上手 20%＋錢真的在動 20%", src="親自試→自己簽一次（開 1 件體驗案件）",
            shots=[("take_try", s1, l1a), ("take_try", s1 + l1a + CUT, l1 - l1a), ("take_try", s2, l2), ("take_try", s3, l3), ("take_try", s4, l4)],
            cues=[
                dict(t=(0, tb), text="證明二：評審可以親自簽。\n不用登入、不用準備任何幣。"),
                dict(t=(tb, tb + 6.3), text="連錢包以 ME ID／ME 錢包優先；\n沒有 ME ID 的人，用一次性測試錢包也能試。", box_from=tb,
                     boxes=[box(bx["me"], "第一張卡：ME ID／ME 錢包", "bottom", 4)]),
                dict(t=(tb + 6.3, topen), text="這次示範用「一次性測試錢包」：\n瀏覽器當場產生，簽名與交易都是真的。", boxes=[box(bx["bbtn"], "示範用一次性測試錢包", "bottom", 8)], box_to=tconn),
                dict(t=(topen, l1), text="按「開案」：你是第 3 位繼承人。\n（開案，11/22 實測 16.8 秒）"),
                dict(t=(l1, r3 - 1.5), text="前兩位已簽，停在 2/3，就差你。\n現在，一股都還沒動。", chip="等待上鏈（已剪）・這次實際 %.1f 秒" % m["open_seconds"], chip_to=l1 + 3.4,
                     boxes=[box(bx["ready"], None, "top", 8)], box_from=r2 + 0.2),
                dict(t=(r3 - 1.5, T2), text="按下「用錢包簽名」——\n只是簽名，不花錢；手續費由圍爐以 MEC 代付。", boxes=[box(bx["signbtn"], None, "top", 10)], box_from=r3, box_to=sg - 1.0),
                dict(t=(T2, T3 - 4.4), text="全體簽完：3/3，案件已分割，\n3,000 股示範股份進了這個錢包（11/22 實測 9.1 秒）。", chip="等待上鏈（已剪）・這次實際 %.1f 秒" % m["sign_seconds"], chip_to=T2 + 3.4,
                     boxes=[box(bx["done"], None, "top", 8)], box_from=d2 + 0.2),
                dict(t=(T3 - 4.4, T3), text="不是網頁自己說的：\n持股是剛剛從 ME 測試網讀回來的。", boxes=[box(bx["chain"], None, "bottom", 8)]),
                dict(t=(T3, T3 + l4), text="每一筆交易都能點開：交易查詢頁直接從 ME 測試網\n讀回收據與事件。", boxes=[box([150, 572, 640, 46], "狀態、區塊、時間：從鏈上讀回", "top", 8)], box_from=tx + 0.8),
            ],
            vo="再來，評審可以親自簽。打開網站，不用登入、不用準備任何幣。連錢包以 ME ID 優先，沒有的人用一次性測試錢包也能試。按開案，你是第三位繼承人，前兩位已經簽了，一股都還沒動。按下簽名，只是簽名、不花錢。全體簽完，三千股示範股份真的進了這個錢包，持股是從鏈上讀回來的。"))

    # ---------- 7 ME 使用：解說卡＋ME ID 讀鏈＋原理頁（真實錄影） ----------
    S.append(dict(id="s07_me_card", chapter="ME 使用：ME 鏈、MEC、ME ID", kind="card", weight="ME 原生能力當主角 25%", src="ME 使用卡", shots=[("card_me", 0, CARDS["me"])],
        cues=[
            dict(t=(0, 6.2), text="圍爐三處用到 ME：\n合約跑在 ME 鏈上，遺產與手續費用 MEC。"),
            dict(t=(6.2, 14), text="繼承人的資格看 ME ID：\nKYC 等級（實名驗證等級）從 ME 鏈上讀，不能手填。"),
        ],
        vo="圍爐三處用到 ME：合約跑在 ME 鏈上，遺產和手續費用 MEC，繼承人的資格看 ME ID。"))

    m = marks("meid"); k = m["marks"]; bx = m["boxes"]
    s = k["a"] + 1.2; L = (k["r"] + 7.2) - s; tr = k["r"] - s; tread = k["read"] - s
    S.append(dict(id="s08_meid", chapter="ME 使用：ME ID 讀鏈", kind="real", weight="ME 原生能力當主角 25%", src="親自試→用你的 ME ID 參加（測試帳號，資料一致不寫鏈）",
        shots=[("take_meid", s, L)],
        cues=[
            dict(t=(0, tread + 0.4), text="輸入一個 ME ID 號碼（這裡用 ME 測試網的測試帳號），\n網站直接從 ME 鏈上讀它的公開身分資料。", boxes=[box(bx["input"], "ME ID 號碼（測試網測試帳號）", "top", 6)], box_to=tread - 1.2),
            dict(t=(tread + 0.4, L), text="讀回 KYC 二級：資格夠，分到的資產直接撥到它綁定的錢包。\n等級不夠的人，他那一份先託管。", box_from=tr,
                 boxes=[box(bx["row1"], None, "top", 2), box(bx["row5"], None, "bottom", 2)]),
        ],
        vo="輸入一個 ME ID 號碼，這裡用測試網的測試帳號，網站直接從 ME 鏈上讀回它的驗證等級。等級夠，資產直接撥到它綁定的錢包；不夠，那一份先託管。"))

    m = marks("how"); k = m["marks"]; bx = m["boxes"]
    s = k["b"] + 1.5; L = (k["c"] + 6.5) - s; tc = k["c"] - s
    S.append(dict(id="s09_how_page", chapter="ME 使用：三條路接上 ME", kind="real", weight="ME 原生能力當主角 25%", src="原理頁（唯讀）",
        shots=[("take_how", s, L)],
        cues=[
            dict(t=(0, tc - 1.7), text="ME 鏈原生合約這條路：簽同意時，合約當場查簽名人\nME ID 的 KYC 等級，不夠就整筆拒絕（有鏈上實例）。", box_from=0,
                 boxes=[box([116, 352, 1290, 96], None, "top", 4)]),
            dict(t=(tc - 1.7, L), text="隊員本人真實的 ME ID 也走過一次：\n自證之後，自己領回託管的 2,500 股與 0.0075 MEC。", box_from=tc,
                 boxes=[box([116, 552, 920, 88], None, "top", 4)]),
        ],
        vo="在 ME 鏈的原生合約上，簽同意時，合約直接查簽名人的 KYC 等級，不夠就拒絕。隊員本人真實的 ME ID 也走過一次，領回了託管的股份和 MEC。"))

    # ---------- 10 延伸：股份常駐案件（真實錄影，唯讀試算） ----------
    m = marks("cases"); k = m["marks"]; bx = m["boxes"]
    s = k["a"] + 1.0; L = (k["end"] - 1.8) - s; t1 = k["c1"] - s; t2 = k["c2"] - s; t3 = k["c3"] - s
    S.append(dict(id="s10_cases", chapter="延伸：公司股份也一樣", kind="real", weight="洞察與證據 10%＋錢真的在動 20%", src="案例→股份案例（延伸）（三顆按鈕只做唯讀試算）",
        shots=[("take_cases", s, L)],
        cues=[
            dict(t=(0, t1 - 1.2), text="延伸到公司股份（證券型代幣）：一般做法，\n發行方 1 筆交易就能轉走 9,000 股（對照組實測）。", boxes=[box([126, 232, 830, 174], None, "top", 0), box([966, 232, 828, 174], None, "top", 0)]),
            dict(t=(t1 - 1.2, t2 - 1.2), text="這件常駐案件永遠少一人簽。現場按「分割」——\n被合約擋下，0 股移動。", box_from=t1 + 0.9, boxes=[box([126, 682, 1668, 144], None, "bottom", 2)]),
            dict(t=(t2 - 1.2, L), text="發行公司想硬轉 9,000 股，也被擋下。\n這些按鈕只做唯讀試算，任何人都能自己重查。", boxes=[box([126, 386, 1668, 146], None, "top", 2)], box_from=t3 + 0.2),
        ],
        vo="延伸到公司股份也一樣。一般的證券型代幣，發行方一筆交易就能轉走九千股。圍爐這件常駐案件永遠少一個人簽，現場按分割，被合約擋下，零股移動；發行公司想硬轉，也被擋。"))

    # ---------- 11 數字與誠實界線（解說卡） ----------
    S.append(dict(id="s11_numbers", chapter="實測數字與界線", kind="card", weight="洞察與證據 10%", src="數字卡", shots=[("card_numbers", 0, CARDS["numbers"])],
        cues=[
            dict(t=(0, 8.4), text="實測：開案 16.8 秒、簽名到分割 9.1 秒；\n股份主線 93 筆、金庫 103 筆測試網交易，失敗 0。"),
            dict(t=(8.4, 18), text="照實說：這是測試網示範，人物與機構是模擬；\n目前外部真實簽名 0 次，還沒有外部使用者。"),
        ],
        vo="實測：開案十六點八秒，簽名到分割九點一秒，測試網交易失敗零。照實說，這是測試網示範，人物與機構是模擬，目前還沒有外部使用者。"))

    # ---------- 12 收尾卡 ----------
    S.append(dict(id="s12_end", chapter="圍爐 Hearthround", kind="card", weight="Demo 第一印象", src="收尾卡", shots=[("card_end", 0, CARDS["end"])],
        cues=[dict(t=(0, CARDS["end"]), text="一份遺產、所有資產，少一人簽，一樣都不動。\nsuccession-registrar.pages.dev")],
        vo="一份遺產、所有資產，少一人簽，一樣都不動。打開網站，親自簽一次。圍爐。"))
    return S
