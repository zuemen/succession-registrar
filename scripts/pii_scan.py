#!/usr/bin/env python3
"""個資掃描（competition-review A3）：找公開 repo 裡可能的自然人個資，只回報檔案、類型與筆數，不印出內容。

用法：python scripts/pii_scan.py [資料夾，預設目前資料夾]
有命中時結束碼 1（CI 會失敗），沒有命中結束碼 0。
台灣身分證、手機、Email、生日字樣、中文全名清單（同一檔出現大量 2～4 字姓名）都會檢查；
壓縮檔與 SQLite 只提醒「要人工確認」，不解開。
"""
import re
import sys
from pathlib import Path

# 要檢查的規則：名稱 → 正規表示式
RULES = {
    "台灣身分證字號": re.compile(r"\b[A-Z][12]\d{8}\b"),
    "台灣手機": re.compile(r"\b09\d{2}-?\d{3}-?\d{3}\b"),
    "Email": re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.-]+\b"),
    "生日欄位": re.compile(r"(生日|出生日期|birth(day|date))\s*[:：=]", re.I),
}
# 常見姓氏開頭的 2～4 字中文姓名（用來估計「姓名清單」）
SURNAMES = "陳林黃張李王吳劉蔡楊許鄭謝郭洪曾邱廖賴周徐蘇葉莊呂江何蕭羅高潘簡朱鍾彭游詹胡施沈余趙盧梁顏柯孫魏翁戴范宋方鄧杜傅侯曹薛丁卓阮馬董溫唐藍石蔣古紀姚連馮歐程湯黃田康姜白汪鄒尤巫鐘黎涂龔嚴韓袁金童陸夏柳凃邵錢伍倪溫"
NAME = re.compile(rf"(?<![一-鿿])[{SURNAMES}][一-鿿]{{1,2}}(?![一-鿿])")
BINARY_HINT = {".sqlite", ".db", ".gz", ".zip", ".7z", ".xlsx", ".parquet"}
SKIP_DIRS = {".git", "node_modules", ".venv", "dist", "__pycache__"}


def main() -> int:
    """掃描資料夾，回報命中摘要；有命中回傳 1。"""
    root = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    hits, review = [], []
    for path in root.rglob("*"):
        if not path.is_file() or any(part in SKIP_DIRS for part in path.parts):
            continue
        if path.suffix.lower() in BINARY_HINT:
            review.append(str(path))
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        for label, rule in RULES.items():
            count = len(rule.findall(text))
            # Email 在作者欄、授權檔很常見，超過 3 筆才算可疑
            if count and (label != "Email" or count > 3):
                hits.append(f"{path}：{label} {count} 筆")
        names = len(NAME.findall(text))
        if names >= 30:
            hits.append(f"{path}：疑似中文姓名清單 {names} 筆")
    for line in hits:
        print("命中", line)
    for line in review:
        print("要人工確認（壓縮檔或資料庫）", line)
    if not hits:
        print("沒有發現個資樣式")
    return 1 if hits else 0


if __name__ == "__main__":
    sys.exit(main())
