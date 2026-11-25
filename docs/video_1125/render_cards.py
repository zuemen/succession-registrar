# 解說卡 → mp4（1920×912、30fps）。逐幀呼叫 cards.html 的 window.render(t) 再截圖，直接餵給 ffmpeg。
# 用法：python render_cards.py [卡名 ...]   不給卡名＝全部。卡片長度在 spec.py 的 CARDS。
import subprocess, sys
from playwright.sync_api import sync_playwright
from common import *
from spec import CARDS

names = sys.argv[1:] or list(CARDS)
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": W, "height": CH})
    for n in names:
        dur = CARDS[n]
        pg.goto((HERE / "cards.html").as_uri() + f"?c={n}&t=0")
        pg.wait_for_timeout(300)
        dst = RAW / f"card_{n}.mp4"
        proc = subprocess.Popen([ffmpeg_exe(), "-y", "-hide_banner", "-loglevel", "error", "-f", "image2pipe", "-framerate", str(FPS), "-c:v", "mjpeg", "-i", "-",
                                 "-vf", "format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "15", "-an", str(dst)], stdin=subprocess.PIPE)
        nf = int(round(dur * FPS))
        last_t, last_img = None, None
        for i in range(nf):
            t = i / FPS
            # 沒有元素在變化的時段不必重截（每個元素只在 data-in／data-out 後 0.5 秒內變化）
            moving = pg.evaluate("t => window.__edges ? window.__edges.some(e => t >= e - 0.05 && t <= e + 0.55) : true", t) if i else True
            if i == 0:
                pg.evaluate("() => { window.__edges = [...document.querySelectorAll('.card.on [data-in], .card.on [data-out]')].flatMap(e => [e.dataset.in, e.dataset.out]).filter(x => x !== undefined).map(Number); }")
            if moving or last_img is None:
                pg.evaluate("t => window.render(t)", t)
                last_img = pg.screenshot(type="jpeg", quality=95)
            proc.stdin.write(last_img)
        proc.stdin.close()
        proc.wait(timeout=300)
        print("card", n, dur, "s ->", dst.name, flush=True)
    b.close()
