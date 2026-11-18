# 給 Windows 工作排程器用的啟動器：用 pythonw 跑（沒有主控台），再以 CREATE_NO_WINDOW 啟動 node tools/healthcheck.mjs --notify，
# 整個過程不跳任何視窗（作法同 competition-kb tools/progress_watch.py）。結果追加到 tools/_healthcheck.log（不進版控）。
import shutil, subprocess, sys
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
LOG = HERE / "_healthcheck.log"
node = shutil.which("node") or "node"
try:
    done = subprocess.run([node, str(HERE / "healthcheck.mjs"), "--notify"], cwd=HERE.parent, capture_output=True, text=True,
                          encoding="utf-8", errors="replace", timeout=240, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    out = done.stdout.strip().splitlines()
    head = out[1] if len(out) > 1 else "(沒有輸出)"
    bad = [l for l in out if l.startswith("[警告]") or l.startswith("[故障]")]
    line = f"{datetime.now():%Y-%m-%d %H:%M} 結束碼 {done.returncode} {head}" + ("".join("\n    " + b for b in bad))
except Exception as e:  # noqa: BLE001
    line = f"{datetime.now():%Y-%m-%d %H:%M} 執行失敗：{e}"
try:
    old = LOG.read_text(encoding="utf-8").splitlines()[-2000:] if LOG.exists() else []
    LOG.write_text("\n".join(old + [line]) + "\n", encoding="utf-8")
except OSError:
    pass
sys.exit(0)
