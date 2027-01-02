#!/usr/bin/env python3
"""获取微博热搜榜并生成按小时归档的 Markdown 文件（含标签、分类、广告与置顶元数据）。"""

from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry


WEIBO_API_URL = "https://weibo.com/ajax/statuses/hot_band"
REQUEST_TIMEOUT = int(os.getenv("WEIBO_REQUEST_TIMEOUT", "20"))
try:
    CHINA_TZ = ZoneInfo("Asia/Shanghai")
except ZoneInfoNotFoundError:
    CHINA_TZ = timezone(timedelta(hours=8))
REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
OUTPUT_DIR = Path(
    os.getenv(
        "WEIBO_OUTPUT_DIR",
        str(REPOSITORY_ROOT / "source" / "toplist" / "data"),
    )
)


def china_now() -> datetime:
    """返回北京时间，避免云端运行器使用 UTC 生成错误文件名。"""
    return datetime.now(CHINA_TZ)


def create_http_session() -> requests.Session:
    """创建带有限重试的 HTTP 会话。"""
    session = requests.Session()
    session.trust_env = os.getenv("WEIBO_PROXY_MODE", "direct").lower() == "system"

    proxy = os.getenv("WEIBO_PROXY", "").strip()
    if proxy:
        session.proxies.update({"http": proxy, "https": proxy})

    retries = Retry(
        total=3,
        connect=3,
        read=3,
        backoff_factor=2,
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=("GET",),
    )
    session.mount("https://", HTTPAdapter(max_retries=retries))
    return session


def _extract_hotgov(data: dict) -> list[dict[str, str]]:
    """提取置顶热搜（hotgov / hotgovs）。"""
    pinned: list[dict[str, str]] = []
    candidates = []
    if isinstance(data.get("hotgovs"), list):
        candidates.extend(data["hotgovs"])
    elif isinstance(data.get("hotgov"), dict):
        candidates.append(data["hotgov"])

    seen = set()
    for item in candidates:
        if not isinstance(item, dict):
            continue
        title = str(item.get("name") or item.get("word") or item.get("note") or "").strip().strip("#")
        if not title or title in seen:
            continue
        seen.add(title)
        link = str(item.get("url") or "").strip() or f"https://s.weibo.com/weibo?q=%23{quote(title, safe='')}%23"
        pinned.append({"title": title, "link": link})
    return pinned


def get_weibo_hot() -> tuple[list[dict[str, object]], list[dict[str, str]]]:
    """从微博接口获取热搜榜前 50 名及置顶话题。"""
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/126.0.0.0 Safari/537.36"
        ),
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        "Referer": "https://weibo.com/",
    }

    with create_http_session() as session:
        response = session.get(WEIBO_API_URL, headers=headers, timeout=REQUEST_TIMEOUT)
        response.raise_for_status()
        payload = response.json()

    data = payload.get("data", {})
    band_list = data.get("band_list")
    if not isinstance(band_list, list) or not band_list:
        raise RuntimeError("微博接口没有返回有效的 band_list 数据")

    pinned_items = _extract_hotgov(data)
    hot_items: list[dict[str, object]] = []
    for item in band_list:
        if not isinstance(item, dict):
            continue
        title = str(item.get("note") or item.get("word") or "").strip()
        if not title:
            continue

        is_ad = bool(item.get("is_ad") or item.get("topic_ad") or item.get("ad_info"))
        label = str(item.get("label_name") or item.get("icon_desc") or "").strip()
        category = str(item.get("category") or "").strip()
        raw_num = item.get("raw_hot") if is_ad and item.get("raw_hot") else item.get("num", "")
        hot_val = str(raw_num or "").strip()

        hot_items.append(
            {
                "rank": len(hot_items) + 1,
                "title": title,
                "hot": hot_val,
                "link": f"https://s.weibo.com/weibo?q=%23{quote(title, safe='')}%23",
                "label": label,
                "category": category,
                "is_ad": is_ad,
            }
        )
        if len(hot_items) >= 50:
            break

    if not hot_items:
        raise RuntimeError("微博接口返回的热搜项目全部为空")
    return hot_items, pinned_items


def save_to_file(
    hot_items: list[dict[str, object]],
    captured_at: datetime,
    pinned_items: list[dict[str, str]] | None = None,
) -> Path:
    """将热搜数据保存为向后兼容的 UTF-8 Markdown 文件（附轻量 JSON 元数据注释）。"""
    month_dir = OUTPUT_DIR / f"{captured_at:%Y}" / f"{captured_at:%m}"
    month_dir.mkdir(parents=True, exist_ok=True)
    output_file = month_dir / f"WB_Top_{captured_at:%Y%m%d_%H}.md"

    lines = [
        "# 微博热搜榜",
        "",
        f"**更新时间**: {captured_at:%Y-%m-%d %H:%M:%S}",
        "",
        "---",
        "",
        "## 热搜榜 Top 50",
        "",
    ]

    if pinned_items:
        for p in pinned_items:
            lines.append(f"> 置顶: [{p['title']}]({p['link']})")
        lines.append("")

    for item in hot_items:
        hot = f" ({item['hot']})" if item["hot"] else ""
        meta: dict[str, object] = {}
        if item.get("label"):
            meta["l"] = item["label"]
        if item.get("category"):
            meta["c"] = item["category"]
        if item.get("is_ad"):
            meta["a"] = 1
        meta_suffix = f" <!-- {json.dumps(meta, ensure_ascii=False, separators=(',', ':'))} -->" if meta else ""
        lines.append(f"{item['rank']}. [{item['title']}]({item['link']}){hot}{meta_suffix}")

    lines.extend(
        [
            "",
            "---",
            "",
            f"**总计**: {len(hot_items)} 条热搜",
            "**数据来源**: 微博热搜榜",
            "",
        ]
    )
    output_file.write_text("\n".join(lines), encoding="utf-8", newline="\n")
    return output_file


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="ignore")
            except Exception:
                pass
    try:
        captured_at = china_now()
        hot_items, pinned_items = get_weibo_hot()
        output_file = save_to_file(hot_items, captured_at, pinned_items)
        print(f"成功获取 {len(hot_items)} 条热搜（置顶 {len(pinned_items)} 条）")
        print(f"文件已保存到 {output_file}")
        return 0
    except Exception as exc:
        print(f"获取微博热搜失败：{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
