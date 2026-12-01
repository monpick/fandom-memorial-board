#!/usr/bin/env python3
"""최애 기념관 — 코어 로직 단위 테스트 실행기.

index.html 을 로컬 HTTP 서버로 열고, tests/core-tests.js 의 시나리오를
Chromium 안에서 실행합니다. (Node/QuickJS 없이 Playwright만으로 JS 코어를 검증)

사용:
  python3 tests/logic.test.py
  (필요 시) LD_LIBRARY_PATH=/workspace/tmp/local-libs/usr/lib/x86_64-linux-gnu
"""
import functools
import http.server
import os
import socketserver
import sys
import threading

os.environ.setdefault("LD_LIBRARY_PATH", "/workspace/tmp/local-libs/usr/lib/x86_64-linux-gnu")
from playwright.sync_api import sync_playwright  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class QuietServer(socketserver.TCPServer):
    allow_reuse_address = True


def serve(directory):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=directory)
    httpd = QuietServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def main():
    httpd, port = serve(ROOT)
    failures = 0
    console_errors = []
    page_errors = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: page_errors.append(str(e)))
            page.goto(f"http://127.0.0.1:{port}/index.html", wait_until="load")
            page.add_script_tag(path=os.path.join(ROOT, "tests", "core-tests.js"))
            results = page.evaluate("window.runCoreTests()")
            browser.close()
    finally:
        httpd.shutdown()

    print("=" * 78)
    print("최애 기념관 · 코어 로직 단위 테스트")
    print("=" * 78)
    for i, r in enumerate(results, 1):
        mark = "PASS" if r["pass"] else "FAIL"
        if not r["pass"]:
            failures += 1
        line = f"[{mark}] {i:02d}. {r['name']}"
        if r["detail"] and not r["pass"]:
            line += f"\n        → {r['detail']}"
        print(line)

    print("-" * 78)
    print(f"총 {len(results)}개 시나리오 · 통과 {len(results) - failures} · 실패 {failures}")
    print(f"콘솔 에러 {len(console_errors)} · 페이지 에러 {len(page_errors)}")
    if console_errors:
        print("콘솔:", console_errors[:5])
    if page_errors:
        print("페이지:", page_errors[:5])
    if failures or console_errors or page_errors:
        print("결과: 실패")
        return 1
    print("결과: 모두 통과")
    return 0


if __name__ == "__main__":
    sys.exit(main())
