#!/usr/bin/env python3
"""최애 기념관 — 공유 백엔드(Cloudflare Worker) 골격 테스트 실행기.

worker.js 를 브라우저에서 ES 모듈로 불러와 가짜 KV 로 엔드포인트를 검증합니다.
사용: python3 tests/worker.test.py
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


def serve():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    httpd = QuietServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def main():
    httpd, port = serve()
    failures = 0
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page()
            page.goto(f"http://127.0.0.1:{port}/index.html", wait_until="load")
            worker_src = open(os.path.join(ROOT, "proxy", "worker.js"), encoding="utf-8").read()
            page.evaluate("src => { window.__WORKER_SOURCE__ = src; }", worker_src)
            page.add_script_tag(path=os.path.join(ROOT, "tests", "worker-tests.js"))
            results = page.evaluate("window.runWorkerTests()")
            browser.close()
    finally:
        httpd.shutdown()

    print("=" * 78)
    print("최애 기념관 · 공유 백엔드(Worker) 테스트")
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
    print(f"총 {len(results)}개 · 통과 {len(results) - failures} · 실패 {failures}")
    print("결과: " + ("모두 통과" if not failures else "실패"))
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
