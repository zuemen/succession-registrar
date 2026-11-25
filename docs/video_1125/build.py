# 合成：原始片段（真實錄影＋解說卡）＋字幕帶＋標註框 → 分段 mp4 → 成片、.srt、旁白稿、腳本分段表。
# 用法：
#   python build.py seg [段 id ...]   合成指定分段（不給＝全部；一次別跑太多，記憶體吃緊時分批）
#   python build.py final             接成成片（加靜音音軌）＋產生 .srt、旁白稿_時間碼.md、_work/分段表.md
#   python build.py table             只重算時間碼與文字檔（不動影片）
# 版面：1920×1080＝上方 1920×912 內容＋下方 168px 字幕帶。標註框與字幕都是後製疊上，原始片段不改。
import html, json, re, shutil, subprocess, sys
from playwright.sync_api import sync_playwright
from common import *
from spec import segments, REAL, REAL_R, ANIM

SEG = WORK / "seg"
OVL = WORK / "ovl"
SEG.mkdir(exist_ok=True)
OVL.mkdir(exist_ok=True)
BAND = H - CH
ACC = "#f59e0b"

CSS = """
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1920px;height:1080px;background:transparent;font-family:Inter,"Segoe UI Variable Text","Segoe UI","Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif;overflow:hidden}
.band{position:absolute;left:0;top:%dpx;width:1920px;height:%dpx;background:#101828;color:#fff}
.meta{position:absolute;left:36px;right:36px;top:9px;display:flex;justify-content:space-between;font-size:23px;font-weight:600;color:#98a2b3;letter-spacing:.02em}
.meta .dot{display:inline-block;width:12px;height:12px;border-radius:50%%;margin-right:10px;vertical-align:1px}
.sub{position:absolute;left:40px;right:40px;top:40px;bottom:6px;display:flex;align-items:center;justify-content:center;text-align:center;font-size:45px;line-height:1.3;font-weight:700;white-space:pre-line;letter-spacing:.01em}
.hl{position:absolute;border:5px solid %s;border-radius:14px;box-shadow:0 0 0 3px rgba(16,24,40,.55)}
.lb{position:absolute;background:%s;color:#101828;font-size:30px;font-weight:800;padding:7px 18px;border-radius:10px;white-space:nowrap;box-shadow:0 0 0 3px rgba(16,24,40,.55)}
.chip{position:absolute;right:36px;top:820px;background:#101828;color:#fff;font-size:30px;font-weight:700;padding:10px 22px;border-radius:12px;border:3px solid %s}
""" % (CH, BAND, ACC, ACC, ACC)


def cue_html(seg, text, boxes, chip, cue=None):
    cue = cue or {}
    real = seg["kind"] == "real"
    left = f'<span class="dot" style="background:{"#12b76a" if real else "#98a2b3"}"></span>{html.escape(seg.get("left") or (REAL if real else ANIM))}'
    right = html.escape((REAL_R + "　｜　" if real else "") + seg["chapter"])
    parts = [f'<div class="band"><div class="meta"><span>{left}</span><span>{right}</span></div><div class="sub">{html.escape(text)}</div></div>']
    if cue.get("dim") and boxes:      # 聚光：只亮標註框，其餘壓暗
        holes = "".join(f'<rect x="{max(4, b["x"])}" y="{max(4, b["y"])}" width="{b["w"]}" height="{b["h"]}" rx="12" fill="black"/>' for b in boxes)
        parts.append(f'<svg width="{W}" height="{CH}" style="position:absolute;left:0;top:0"><defs><mask id="m"><rect width="{W}" height="{CH}" fill="white"/>{holes}</mask></defs>'
                     f'<rect width="{W}" height="{CH}" fill="rgba(16,24,40,{cue.get("dim_a", 0.66)})" mask="url(#m)"/></svg>')
    for m in cue.get("masks", []):      # 隱私遮蔽：不透明色塊
        parts.append(f'<div style="position:absolute;left:{m[0]}px;top:{m[1]}px;width:{m[2]}px;height:{m[3]}px;background:{m[4] if len(m) > 4 else "#98a2b3"};border-radius:{0 if len(m) > 4 else 6}px"></div>')
    for b in boxes:
        x, y, w, h = max(4, b["x"]), max(4, b["y"]), b["w"], b["h"]
        w = min(w, W - 4 - x); h = min(h, CH - 6 - y)
        parts.append(f'<div class="hl" style="left:{x}px;top:{y}px;width:{w}px;height:{h}px"></div>')
        if b.get("label"):
            ly = y - 56 if b.get("pos", "top") == "top" else y + h + 10
            ly = min(max(100, ly), CH - 56)
            parts.append(f'<div class="lb" style="left:{x}px;top:{ly}px">{html.escape(b["label"])}</div>')
    for nt in cue.get("notes", []):      # 大字結果標籤（後製疊上，內容與畫面上的鏈上資料一致）
        parts.append(f'<div style="position:absolute;left:{nt[0]}px;top:{nt[1]}px;background:#101828;color:#fff;font-size:{nt[3] if len(nt) > 3 else 50}px;font-weight:800;padding:14px 26px;border-radius:14px;border:4px solid {ACC};white-space:nowrap">{html.escape(nt[2])}</div>')
    if chip:
        parts.append(f'<div class="chip">{html.escape(chip)}</div>')
    return f"<!doctype html><meta charset=utf-8><style>{CSS}</style><body>{''.join(parts)}</body>"


def fr(t):
    return int(round(t * FPS))


def plan():
    """每段：frames（總幀數）、shots（幀對齊）、overlays [(f0, f1, text, boxes, chip)]"""
    out = []
    for s in segments():
        shots = [(x[0], x[1], fr(x[2]), x[3] if len(x) > 3 else None) for x in s["shots"]]
        n = sum(x[2] for x in shots)
        ov = []
        cues = s["cues"]
        for i, c in enumerate(cues):
            f0 = fr(c["t"][0]) if i else 0
            f1 = n if i == len(cues) - 1 else fr(c["t"][1])
            c["_f"] = (f0, f1)
            bf = fr(c.get("box_from", c["t"][0])); bt = fr(c.get("box_to", 1e6)); ct = fr(c.get("chip_to", 1e6))
            pts = sorted({f0, f1, *[p for p in (bf, bt, ct) if f0 < p < f1]})
            for a, b in zip(pts, pts[1:]):
                boxes = c.get("boxes", []) if bf <= a < bt else []
                chip = c.get("chip") if a < ct else None
                ov.append((a, b, c["text"], boxes, chip, c))
        for (a, b, *_), (a2, *_r) in zip(ov, ov[1:]):
            assert b == a2, (s["id"], a, b, a2)
        assert ov[0][0] == 0 and ov[-1][1] == n, (s["id"], ov[0][0], ov[-1][1], n)
        out.append(dict(seg=s, shots=shots, frames=n, ov=ov))
    return out


def build_seg(pl, page):
    s = pl["seg"]; sid = s["id"]
    pngs = []
    for i, (a, b, text, boxes, chip, cue) in enumerate(pl["ov"]):
        png = OVL / f"{sid}_{i:02d}.png"
        page.set_content(cue_html(s, text, boxes, chip, cue))
        page.screenshot(path=str(png), omit_background=True)
        pngs.append(png)
    args = []
    for src, st, nf, focus in pl["shots"]:
        args += ["-ss", f"{st:.3f}", "-t", f"{nf / FPS + 0.5:.3f}", "-i", str(RAW / f"{src}.mp4")]
    for p in pngs:
        args += ["-i", str(p)]
    ns = len(pl["shots"])
    fc = []
    for i, (src, st, nf, focus) in enumerate(pl["shots"]):
        mf = RAW / ("marks_" + src.replace("take_", "") + ".json")
        sc = json.loads(mf.read_text(encoding="utf-8")).get("scale", 1) if mf.exists() else 1
        fx, fy, fw, fh = focus or (0, 0, W, CH)      # 聚焦：裁出這一塊（版面座標）再放大到整個內容區
        crop = f"crop={round(fw * sc)}:{round(fh * sc)}:{round(fx * sc)}:{round(fy * sc)},scale={W}:{CH}:flags=lanczos,setsar=1," if (focus or sc != 1) else ""
        fc.append(f"[{i}:v]fps={FPS},trim=end_frame={nf},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=1,trim=end_frame={nf},setpts=PTS-STARTPTS,{crop}null[s{i}]")
    fc.append("".join(f"[s{i}]" for i in range(ns)) + f"concat=n={ns}:v=1:a=0,pad={W}:{H}:0:0:color=0x101828[b0]")
    for i, (a, b, *_r) in enumerate(pl["ov"]):
        fc.append(f"[b{i}][{ns + i}:v]overlay=0:0:enable='between(n,{a},{b - 1})'[b{i + 1}]")
    fc.append(f"[b{len(pl['ov'])}]scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p[out]")
    dst = SEG / f"{sid}.mp4"
    ff([*args, "-filter_complex", ";".join(fc), "-map", "[out]", "-frames:v", str(pl["frames"]), "-r", str(FPS),
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-g", "60", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-video_track_timescale", "15360", "-an", str(dst)], timeout=500)
    print("seg", sid, pl["frames"], "frames", f"{pl['frames'] / FPS:.2f}s", flush=True)


def tc(t, sep=","):
    ms = int(round(t * 1000))
    return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d}{sep}{ms % 1000:03d}"


def mmss(t):
    t = int(round(t))
    return f"{t // 60}:{t % 60:02d}"


def nchar(s):
    return len(re.sub(r"[\s，。、；：？！「」（）／・—\-,.:;!?()\"'｜/]", "", s))


def write_texts(P):
    total = sum(p["frames"] for p in P) / FPS
    srt, rows, vo = [], [], []
    t = 0.0
    n = 0
    vo_total = 0
    for p in P:
        s = p["seg"]; d = p["frames"] / FPS
        subs = []
        ents = []                       # 連續同一句（只換聚光位置）併成一條字幕
        for c in s["cues"]:
            a, b = c["_f"]
            if c.get("_cont") and ents:
                ents[-1][1] = b
            else:
                ents.append([a, b, c["text"]])
        for a, b, text in ents:
            n += 1
            srt.append(f"{n}\n{tc(t + a / FPS)} --> {tc(t + b / FPS)}\n{text}\n")
            subs.append(f"〔{mmss(t + a / FPS)}〕" + text.replace("\n", " "))
        k = nchar(s["vo"]); vo_total += k
        kind = "真實錄影" if s["kind"] == "real" else "解說動畫"
        rows.append(f"| {mmss(t)}–{mmss(t + d)}（{d:.1f} 秒） | {kind}：{s['src']}｜{s['chapter']} | {'<br>'.join(subs)} | {s['vo']}（{k} 字） | {s['weight']} |")
        vo.append(f"## {mmss(t)}–{mmss(t + d)}　{s['chapter']}（{kind}，{d:.1f} 秒；旁白 {k} 字，上限 {int(d * 200 / 60)} 字）\n\n{s['vo']}\n")
        if s.get("vo_extra"):
            vo.append("> 補充句（選錄；加錄會超過這一段的秒數，要放慢畫面或另外拉長，先跟剪輯確認）：" + s["vo_extra"] + "\n")
        assert k <= d * 200 / 60 + 0.5, (s["id"], k, d)
        t += d
    (OUT_DIR / "Demo影片.srt").write_text("\n".join(srt), encoding="utf-8")
    head = (f"# 旁白稿（時間碼）：圍爐 Hearthround Demo 影片 v19\n\n"
            f"> 成片 `Demo影片.mp4` 總長 {mmss(total)}（{total:.1f} 秒），目前無旁白、靠字幕與解說卡就看得懂；這份給本人日後錄音用（不用 AI 語音）。\n"
            f"> 每段旁白字數都壓在每分鐘 200 字以內（合計 {vo_total} 字，全片上限 {int(total * 200 / 60)} 字）。照時間碼一段一段錄，錄好疊上去即可，畫面與字幕不用改。\n"
            f"> 數字出處：程式倉庫 `docs/數字出處.md`（16.8／9.1 秒、93／103 筆、外部簽名 0）。不念人名；示範人物與機構都是模擬。\n\n")
    (OUT_DIR / "旁白稿_時間碼.md").write_text(head + "\n".join(vo), encoding="utf-8")
    table = ("| 時間 | 畫面 | 字幕（畫面下方大字，逐句時間碼） | （選配）旁白：本人錄 | 對應評分項目 |\n|---|---|---|---|---|\n" + "\n".join(rows)
             + f"\n\n合計 {mmss(total)}（{total:.1f} 秒，由 `build.py` 依各段幀數加總；規定 3:00～5:00）。旁白合計 {vo_total} 字。\n")
    (WORK / "分段表.md").write_text(table, encoding="utf-8")
    real = sum(p["frames"] for p in P if p["seg"]["kind"] == "real") / FPS
    print(f"total {total:.2f}s ({mmss(total)}); real {real:.1f}s, card {total - real:.1f}s; vo {vo_total} chars")
    return total


if __name__ == "__main__":
    cmd = sys.argv[1]
    P = plan()
    if cmd == "seg":
        want = set(sys.argv[2:])
        with sync_playwright() as p:
            b = p.chromium.launch()
            page = b.new_page(viewport={"width": W, "height": H})
            for pl in P:
                if not want or pl["seg"]["id"] in want or pl["seg"]["id"].split("_")[0] in want:
                    build_seg(pl, page)
            b.close()
    elif cmd == "table":
        write_texts(P)
    elif cmd == "final":
        lst = WORK / "final.txt"
        lst.write_text("".join(f"file 'seg/{p['seg']['id']}.mp4'\n" for p in P), encoding="utf-8")
        total = sum(p["frames"] for p in P) / FPS
        dst = OUT_DIR / "Demo影片.mp4"
        ff(["-f", "concat", "-safe", "0", "-i", str(lst), "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", f"{total:.3f}",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", str(dst)], timeout=300)
        write_texts(P)
        print("->", dst, f"{dst.stat().st_size / 1e6:.1f} MB")
