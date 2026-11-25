# 自我驗收：量成片長度與格式，每 5 秒抽一幀，6 張一組拼成對照圖（_work/qa/sheet_NN.jpg），角落印時間碼。
import re, subprocess, sys
from PIL import Image, ImageDraw
from common import *
src = OUT_DIR / "Demo影片.mp4"
qa = WORK / "qa"; qa.mkdir(exist_ok=True)
for f in qa.glob("*.jpg"):
    f.unlink()
info = subprocess.run([ffmpeg_exe(), "-hide_banner", "-i", str(src)], capture_output=True, text=True, encoding="utf-8", errors="replace").stderr
dur = re.search(r"Duration: (\d+):(\d+):([\d.]+)", info); d = int(dur[1]) * 3600 + int(dur[2]) * 60 + float(dur[3])
print("duration %.2fs (%d:%02d)" % (d, d // 60, d % 60), "| size %.1f MB" % (src.stat().st_size / 1e6))
for l in info.splitlines():
    if "Stream #" in l:
        print(l.strip())
assert 180 <= d <= 300, "長度不在 3:00～5:00"
step = float(sys.argv[1]) if len(sys.argv) > 1 else 5
ff(["-i", str(src), "-vf", f"select='not(mod(n\,{int(step * FPS)}))',scale=960:540", "-vsync", "vfr", "-q:v", "3", str(qa / "f_%03d.jpg")], timeout=300)
fs = sorted(qa.glob("f_*.jpg"))
for i in range(0, len(fs), 6):
    sheet = Image.new("RGB", (1920, 1620), "white")
    for j, f in enumerate(fs[i:i + 6]):
        im = Image.open(f); dr = ImageDraw.Draw(im); t = (i + j) * step
        dr.rectangle([0, 0, 92, 30], fill="black"); dr.text((8, 8), "%d:%02d" % (t // 60, t % 60), fill="white")
        sheet.paste(im, ((j % 2) * 960, (j // 2) * 540))
    sheet.save(qa / f"sheet_{i // 6:02d}.jpg", quality=86)
print(len(fs), "frames ->", len(list(qa.glob('sheet_*.jpg'))), "sheets")
