"""把比賽資料夾裡給隊友看的文件同步到程式庫 docs/團隊/，讓隊友在 GitHub 上就能看。

來源（比賽資料夾，本人電腦）：01_繳交檔案、02_表單填寫內容、04_說明書（docx 轉成 md，原檔也一起放）、00_發想\\剩餘計畫_至交件.md。
刻意不同步：00_發想\\團隊.md（含個人錢包位址與隊友資料）、任何 .secrets。
用法：在 heirscan 根目錄執行 `python tools/sync_team_docs.py`，再 git add docs/團隊 並 commit。
程式庫不在比賽資料夾底下（例如 git worktree 開在別處）時，用 `--comp <比賽資料夾>` 或環境變數 BEACON_COMP_DIR 指定。
"""
from __future__ import annotations

import argparse
import os
import shutil
from pathlib import Path

import docx  # python-docx

ROOT = Path(__file__).resolve().parents[1]
COMP = ROOT.parents[1]  # 比賽資料夾（預設：程式庫在 <比賽資料夾>/05_程式碼/heirscan）
OUT = ROOT / "docs" / "團隊"


def docx_to_md(src: Path) -> str:
    """把 docx 轉成簡單的 Markdown：標題樣式轉成 #，表格轉成 | 表格，其餘段落照抄。"""
    document = docx.Document(str(src))
    lines: list[str] = [f"<!-- 由 {src.name} 自動轉出，請改原檔後重跑 tools/sync_team_docs.py -->", ""]
    for block in document.element.body.iterchildren():
        tag = block.tag.rsplit("}", 1)[-1]
        if tag == "p":
            para = docx.text.paragraph.Paragraph(block, document)
            text = para.text.strip()
            if not text:
                continue
            style = (para.style.name or "").lower()
            if style.startswith("list"):
                lines.append("- " + text)
            elif style == "title":
                lines.append("# " + text)
            elif style.startswith("heading") or style.startswith("標題"):
                level = "".join(ch for ch in style if ch.isdigit()) or "2"
                lines.append("#" * min(int(level) + 1, 6) + " " + text)
            else:
                lines.append(text)
            lines.append("")
        elif tag == "tbl":
            table = docx.table.Table(block, document)
            rows = [[cell.text.replace("\n", " ").strip() for cell in row.cells] for row in table.rows]
            if rows:
                lines.append("| " + " | ".join(rows[0]) + " |")
                lines.append("|" + "---|" * len(rows[0]))
                for row in rows[1:]:
                    lines.append("| " + " | ".join(row) + " |")
                lines.append("")
    return "\n".join(lines)


def main() -> None:
    """清空 docs/團隊 後重新複製與轉檔，印出同步了哪些檔。"""
    global COMP
    ap = argparse.ArgumentParser()
    ap.add_argument("--comp", default=os.environ.get("BEACON_COMP_DIR"), help="比賽資料夾（預設由腳本位置推）")
    args = ap.parse_args()
    if args.comp:
        COMP = Path(args.comp)
    if not (COMP / "01_繳交檔案").is_dir() or not (COMP / "04_說明書").is_dir():
        raise SystemExit(f"找不到比賽資料夾（{COMP} 底下沒有 01_繳交檔案／04_說明書）；請用 --comp 指定")
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    copied: list[str] = []
    for folder in ("01_繳交檔案", "02_表單填寫內容"):
        for src in sorted(p for p in (COMP / folder).iterdir() if p.suffix in (".md", ".docx", ".pdf")):
            dst = OUT / folder / src.name
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
            copied.append(f"{folder}/{src.name}")
    manual_dir = OUT / "04_說明書"
    manual_dir.mkdir(parents=True, exist_ok=True)
    for src in sorted((COMP / "04_說明書").glob("*.docx")):
        shutil.copy2(src, manual_dir / src.name)
        hand_md = src.with_suffix(".md")
        if hand_md.exists():  # 比賽資料夾有手寫的同名 md（例：法律輔佐需求單）就直接用
            shutil.copy2(hand_md, manual_dir / hand_md.name)
        else:
            (manual_dir / (src.stem + ".md")).write_text(docx_to_md(src), encoding="utf-8")
        copied.append(f"04_說明書/{src.name}（＋.md）")
    plan = COMP / "00_發想" / "剩餘計畫_至交件.md"
    if plan.exists():
        shutil.copy2(plan, OUT / plan.name)
        copied.append(plan.name)
    for name in copied:
        print("同步：", name)


if __name__ == "__main__":
    main()
