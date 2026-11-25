# 圍爐 Hearthround Demo 影片製作：共用設定
import os, subprocess
from pathlib import Path

# 正本在比賽資料夾「03_參考資料／影片／製作腳本」；程式倉庫 docs/video_1125/ 是同一份的存檔。
# 從別的位置執行時，用環境變數 BV_VID 指到比賽資料夾的「03_參考資料／影片」。
HERE = Path(__file__).resolve().parent
VID = Path(os.environ["BV_VID"]) if os.environ.get("BV_VID") else HERE.parent
RAW = VID / "原始片段"                 # 錄影原始片段（take_*.mp4、marks_*.json）、解說卡片段
WORK = Path(os.environ.get("BV_WORK", VID / "_work"))   # 中間檔（可刪）
B = VID.parents[1]                     # 比賽資料夾
OUT_DIR = B / "01_繳交檔案" / "交件包_上傳用"
BASE = "https://succession-registrar.pages.dev"
W, H = 1920, 1080
CH = 912                               # 上方內容區高度；下方 168px 是字幕帶
ZOOM = 1.5                             # 網站以 150% 縮放錄（等同 1280×608 版面），手機上字才夠大
FPS = 30
for d in (RAW, WORK):
    d.mkdir(parents=True, exist_ok=True)


def ffmpeg_exe():
    e = os.environ.get("FFMPEG")
    if e:
        return e
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def ff(args, timeout=500):
    return subprocess.run([ffmpeg_exe(), "-y", "-hide_banner", "-loglevel", "error", *args], check=True, timeout=timeout)
