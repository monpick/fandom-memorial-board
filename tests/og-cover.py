#!/usr/bin/env python3
"""tests/og-cover.html 을 1200×630 PNG(og-cover.png)로 다시 만듭니다."""
import os

os.environ.setdefault("LD_LIBRARY_PATH", "/workspace/tmp/local-libs/usr/lib/x86_64-linux-gnu")
from playwright.sync_api import sync_playwright  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 1200, "height": 630}, device_scale_factor=1)
    page.goto("file://" + os.path.join(ROOT, "tests", "og-cover.html"), wait_until="load")
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(ROOT, "og-cover.png"))
    browser.close()
print("og-cover.png", os.path.getsize(os.path.join(ROOT, "og-cover.png")))
