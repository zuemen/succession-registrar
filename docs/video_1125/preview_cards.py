# 解說卡靜態預覽：把每張卡的關鍵時間點截成一張對照圖（_work/cards_preview.jpg），改卡片時先看這張。
from playwright.sync_api import sync_playwright
from PIL import Image
import io
from common import *
pts = [("title", 4), ("problem", 8.5), ("problem", 18), ("problem", 27), ("how", 23), ("me", 13), ("numbers", 17), ("end", 8)]
ims = []
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": W, "height": CH})
    for n, t in pts:
        pg.goto((HERE / "cards.html").as_uri() + f"?c={n}&t={t}")
        ims.append(Image.open(io.BytesIO(pg.screenshot())).resize((960, 456)))
    b.close()
sheet = Image.new("RGB", (1920, 456 * 4), "white")
for i, im in enumerate(ims):
    sheet.paste(im, ((i % 2) * 960, (i // 2) * 456))
sheet.save(WORK / "cards_preview.jpg", quality=88)
