#!/usr/bin/env python3
"""최애 기념관 — Playwright E2E/시각 검증.

검증 항목
  * 1920 / 1440 / 768 / 390 / 360px 렌더: 가로 오버플로우 0, 콘솔 에러 0, pageerror 0
  * 카드 작성(검증 실패/성공/태그), 하트, 목표 게이지·달성 연출, 태그 필터, 검색, 정렬
  * 보드 꾸미기(테마·이름·목표), 삭제, 공유 링크 복사·열기·가져오기
  * 기념 포토티켓 모달, PNG 저장, 인쇄(PDF) 스타일
  * 손상된 localStorage 복구

사용: python3 tests/e2e.test.py
"""
import functools
import http.server
import json
import os
import socketserver
import struct
import sys
import threading
from datetime import date

os.environ.setdefault("LD_LIBRARY_PATH", "/workspace/tmp/local-libs/usr/lib/x86_64-linux-gnu")
from playwright.sync_api import sync_playwright  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART = os.path.join(ROOT, "tests", "artifacts")
BASE = ""  # 실행 시 채워집니다

results = []
console_errors = []
page_errors = []


def check(name, cond, detail=""):
    results.append({"name": name, "pass": bool(cond), "detail": detail})


class QuietServer(socketserver.TCPServer):
    allow_reuse_address = True


def serve():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    httpd = QuietServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def watch(page):
    page.on("console", lambda m: console_errors.append(f"[{page.viewport_size}] {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: page_errors.append(str(e)))


def no_overflow(page):
    return page.evaluate(
        """() => {
            const de = document.documentElement;
            const wide = de.scrollWidth - de.clientWidth;
            const offenders = [];
            document.querySelectorAll('main *').forEach(el => {
                const r = el.getBoundingClientRect();
                if (r.width > 0 && r.right > window.innerWidth + 1.5) {
                    offenders.push((el.className || el.tagName) + ' right=' + Math.round(r.right));
                }
            });
            return { wide, offenders: offenders.slice(0, 5) };
        }"""
    )


def png_size(path):
    """PNG IHDR에서 (width, height)를 읽습니다."""
    try:
        with open(path, "rb") as fh:
            head = fh.read(26)
    except OSError:
        return (0, 0)
    if head[:8] != b"\x89PNG\r\n\x1a\n" or len(head) < 24:
        return (0, 0)
    return struct.unpack(">II", head[16:24])


def main():
    global BASE
    os.makedirs(ART, exist_ok=True)
    httpd, port = serve()
    BASE = f"http://127.0.0.1:{port}/"
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # ---------- 1) 뷰포트별 렌더 ----------
            external = []
            for w, h in [(1920, 1080), (1440, 1000), (768, 1024), (390, 844), (360, 740)]:
                ctx = browser.new_context(viewport={"width": w, "height": h},
                                          device_scale_factor=2 if w <= 390 else 1)
                page = ctx.new_page()
                watch(page)
                page.on("request", lambda r: external.append(r.url)
                        if not r.url.startswith(BASE) and not r.url.startswith("data:")
                        and not r.url.startswith("blob:") else None)
                page.goto(BASE + "index.html", wait_until="load")
                page.wait_for_timeout(350)
                overflow = no_overflow(page)
                check(f"{w}px: 가로 오버플로우 없음", overflow["wide"] <= 1,
                      f"scrollWidth 초과 {overflow['wide']}px / {overflow['offenders']}")
                check(f"{w}px: 카드 4장 렌더", page.locator(".pcard").count() == 4,
                      str(page.locator(".pcard").count()))
                check(f"{w}px: 히어로 이름 표시", page.locator("#heroNameText").inner_text().strip() == "루미나",
                      page.locator("#heroNameText").inner_text())
                if w == 1440:
                    page.screenshot(path=os.path.join(ROOT, "tests", "artifacts", "shot-1440.png"), full_page=False)
                if w == 390:
                    page.screenshot(path=os.path.join(ROOT, "tests", "artifacts", "shot-390.png"), full_page=False)
                ctx.close()

            # ---------- 2) 카드 작성 + 태그 + 저장 유지 ----------
            ctx = browser.new_context(viewport={"width": 1440, "height": 1000})
            page = ctx.new_page(); watch(page)
            page.goto(BASE + "index.html", wait_until="load")
            page.locator(".nav__cta").click()
            check("작성 모달 열림", page.evaluate("document.getElementById('dlgCompose').open") is True)
            page.click("#composeForm button[type=submit]")
            check("빈 제출: 닉네임 오류 표시", page.get_attribute("#cmpNickError", "data-show") == "true")
            check("빈 제출: 카드 수 그대로", page.locator(".pcard").count() == 4)

            page.fill("#cmpNick", "테스트팬")
            page.fill("#cmpText", "생일 축하해! 오늘도 빛나길 ✨")
            page.check("input[name=tag][value=birthday]")
            page.check("input[name=badge][value=b2]")
            page.click("#composeForm button[type=submit]")
            page.wait_for_timeout(250)
            check("카드 등록: 모달 닫힘", page.evaluate("document.getElementById('dlgCompose').open") is False)
            check("카드 등록: 5장", page.locator(".pcard").count() == 5, str(page.locator(".pcard").count()))
            check("카드 등록: 첫 카드가 새 카드", page.locator(".pcard__nick").first.inner_text() == "테스트팬",
                  page.locator(".pcard__nick").first.inner_text())
            check("카드 등록: 태그 표시", page.locator(".pcard__tag").first.inner_text() == "#생일축하",
                  page.locator(".pcard__tag").first.inner_text())
            check("카드 등록: #생일축하 필터 카운트 2", page.locator('#tagFilter [data-tag="birthday"] .tag-chip__n').inner_text() == "2",
                  page.locator('#tagFilter [data-tag="birthday"] .tag-chip__n').inner_text())
            saved = page.evaluate("localStorage.getItem('memorial-board/v1')")
            check("카드 등록: localStorage 저장", saved is not None and '"테스트팬"' in saved)
            page.reload(wait_until="load"); page.wait_for_timeout(250)
            check("새로고침 후 카드 유지(5장)", page.locator(".pcard").count() == 5)
            check("새로고침 후 태그 유지", page.locator(".pcard__tag").first.inner_text() == "#생일축하")

            # 삭제(내 카드)
            page.locator(".pcard").first.click()
            page.wait_for_timeout(150)
            del_btn = page.locator("#cardDetailBody .btn--ghost")
            del_btn.click()
            page.wait_for_timeout(150)
            check("삭제 확인창 열림", page.evaluate("document.getElementById('dlgConfirm').open") is True)
            page.click("#confirmOk")
            page.wait_for_timeout(250)
            check("삭제 후 4장", page.locator(".pcard").count() == 4)
            ctx.close()

            # ---------- 3) 하트 + 목표 게이지 + 달성 연출 ----------
            ctx = browser.new_context(viewport={"width": 1440, "height": 1000})
            page = ctx.new_page(); watch(page)
            page.goto(BASE + "index.html", wait_until="load")
            check("목표 기본값 1,004", page.locator("#goalTarget").inner_text() == "1,004",
                  page.locator("#goalTarget").inner_text())
            check("목표 게이지 31%", page.locator("#goalFill").evaluate("el => el.style.width").startswith("31"),
                  page.locator("#goalFill").evaluate("el => el.style.width"))

            page.locator("#customize").scroll_into_view_if_needed()
            page.fill("#cfGoal", "313")
            page.locator("#customForm button[type=submit]").click()
            page.wait_for_timeout(250)
            check("목표 313 적용", page.locator("#goalTarget").inner_text() == "313",
                  page.locator("#goalTarget").inner_text())

            first_heart = page.locator(".pcard .heart").first
            first_heart.click()
            page.wait_for_timeout(500)
            check("하트 +1: 카운터 129", page.locator(".pcard .heart").first.inner_text().strip() == "129",
                  page.locator(".pcard .heart").first.inner_text())
            check("하트 +1: aria-pressed=true", page.locator(".pcard .heart").first.get_attribute("aria-pressed") == "true")
            check("목표 달성 배지 표시", page.locator("#goalBadge").get_attribute("data-show") == "true")
            check("목표 달성: confetti 생성", page.locator(".confetti").count() >= 1,
                  str(page.locator(".confetti").count()))
            check("목표 달성: aria-valuenow=313", page.locator("#goalBar").get_attribute("aria-valuenow") == "313",
                  page.locator("#goalBar").get_attribute("aria-valuenow"))
            check("목표 달성: goal data-done", page.locator("#goalPanel").get_attribute("data-done") == "true")
            page.wait_for_timeout(4600)
            check("축하 연출은 잠시 후 정리", page.locator(".confetti").count() == 0)
            ctx.close()

            # ---------- 4) 태그 필터 · 검색 · 정렬 ----------
            ctx = browser.new_context(viewport={"width": 1440, "height": 1000})
            page = ctx.new_page(); watch(page)
            page.goto(BASE + "index.html", wait_until="load")
            page.locator('#tagFilter [data-tag="legend"]').click()
            page.wait_for_timeout(200)
            check("태그 필터: #레전드순간 2장", page.locator(".pcard").count() == 2, str(page.locator(".pcard").count()))
            check("태그 필터: aria-pressed", page.get_attribute('#tagFilter [data-tag="legend"]', "aria-pressed") == "true")
            page.fill("#searchInput", "무대")
            page.wait_for_timeout(350)
            check("필터+검색: 2장 모두 '무대' 포함", page.locator(".pcard").count() == 2 and
                  all("무대" in t for t in page.locator(".pcard__msg").all_inner_texts()),
                  str(page.locator(".pcard").count()))
            page.fill("#searchInput", "없는말")
            page.wait_for_timeout(350)
            check("검색 결과 없음: 빈 상태", page.get_attribute("#boardEmpty", "data-show") == "true")
            page.click("#searchClear")
            page.click('#tagFilter [data-tag="all"]')
            page.wait_for_timeout(350)
            check("검색·필터 해제: 4장", page.locator(".pcard").count() == 4)

            page.locator('[data-sort="popular"]').click()
            page.wait_for_timeout(200)
            check("인기순: 첫 카드 하트 128", page.locator(".pcard .heart").first.inner_text().strip() == "128",
                  page.locator(".pcard .heart").first.inner_text())
            page.locator('[data-sort="new"]').click()
            page.wait_for_timeout(200)
            check("최신순 복귀", page.locator('[data-sort="new"]').get_attribute("aria-pressed") == "true")
            ctx.close()

            # ---------- 5) 보드 꾸미기 ----------
            ctx = browser.new_context(viewport={"width": 1440, "height": 1000})
            page = ctx.new_page(); watch(page)
            page.goto(BASE + "index.html", wait_until="load")
            page.locator("#customize").scroll_into_view_if_needed()
            page.fill("#cfName", "테스트돌")
            page.fill("#cfAnniv", "데뷔 5주년")
            page.fill("#cfDate", "2027-01-15")
            page.fill("#cfIntro", "우리의 다섯 번째 계절.")
            page.fill("#cfGoal", "500")
            page.check("input[name=theme][value=ocean]")
            page.check("input[name=emoji][value=🌊]")
            check("테마 미리보기 즉시 적용", page.evaluate("document.documentElement.dataset.theme") == "ocean")
            page.locator("#customForm button[type=submit]").click()
            page.wait_for_timeout(300)
            check("꾸미기: 이름 반영", page.locator("#heroNameText").inner_text() == "테스트돌")
            check("꾸미기: D-Day 재계산", page.locator("#ddayValue").inner_text() == f"D-{(date(2027, 1, 15) - date.today()).days}",
                  page.locator("#ddayValue").inner_text())
            check("꾸미기: 예시 카드 정리(0장)", page.locator(".pcard").count() == 0)
            check("꾸미기: 빈 상태 노출", page.get_attribute("#boardEmpty", "data-show") == "true")
            check("꾸미기: 목표 500", page.locator("#goalTarget").inner_text() == "500")
            check("꾸미기: 해시태그 초기화 유지", page.locator('#tagFilter [data-tag="all"] .tag-chip__n').inner_text() == "0")
            page.reload(wait_until="load"); page.wait_for_timeout(250)
            check("꾸미기: 새로고침 후 테마 유지", page.evaluate("document.documentElement.dataset.theme") == "ocean")
            check("꾸미기: 새로고침 후 이름 유지", page.locator("#heroNameText").inner_text() == "테스트돌")
            ctx.close()

            # ---------- 5-2) 타임라인 추가·삭제 + 목표 검증 ----------
            ctx = browser.new_context(viewport={"width": 1440, "height": 1000})
            page = ctx.new_page(); watch(page)
            page.goto(BASE + "index.html", wait_until="load")
            page.locator("#timeline").scroll_into_view_if_needed()
            page.fill("#tlDate", "2025-06-01")
            page.fill("#tlTitle", "테스트 기록")
            page.fill("#tlBody", "테스트 본문")
            page.locator("#tlForm button[type=submit]").click()
            page.wait_for_timeout(300)
            check("타임라인: 기록 추가(4개)", page.locator(".tl-item").count() == 4,
                  str(page.locator(".tl-item").count()))
            check("타임라인: 제목 반영", "테스트 기록" in page.locator("#tlList").inner_text())
            check("타임라인: 입력 초기화", page.input_value("#tlTitle") == "")
            page.locator(".tl-item", has_text="테스트 기록").locator(".tl-card__del").click()
            page.wait_for_timeout(200)
            page.click("#confirmOk")
            page.wait_for_timeout(250)
            check("타임라인: 삭제 후 3개", page.locator(".tl-item").count() == 3,
                  str(page.locator(".tl-item").count()))

            page.locator("#customize").scroll_into_view_if_needed()
            page.fill("#cfGoal", "")
            page.locator("#customForm button[type=submit]").click()
            page.wait_for_timeout(200)
            check("목표 검증: 빈 값 오류 표시", page.get_attribute("#cfGoalError", "data-show") == "true")
            check("목표 검증: 적용되지 않음", page.locator("#goalTarget").inner_text() == "1,004",
                  page.locator("#goalTarget").inner_text())
            page.fill("#cfGoal", "100000")
            page.locator("#customForm button[type=submit]").click()
            page.wait_for_timeout(200)
            check("목표 검증: 100,000 거부", page.get_attribute("#cfGoalError", "data-show") == "true")
            ctx.close()

            # ---------- 6) 포토티켓 (모달·PNG·인쇄) ----------
            ctx = browser.new_context(viewport={"width": 1440, "height": 1000}, accept_downloads=True)
            page = ctx.new_page(); watch(page)
            page.goto(BASE + "index.html", wait_until="load")
            page.locator(".pcard").first.click()
            page.wait_for_timeout(150)
            page.locator("#cardDetailBody .btn--primary").click()
            page.wait_for_timeout(300)
            check("포토티켓 모달 열림", page.evaluate("document.getElementById('dlgTicket').open") is True)
            check("포토티켓: 카드 메시지 반영",
                  "데뷔 무대부터" in page.locator("#ptMsg").inner_text(),
                  page.locator("#ptMsg").inner_text()[:30])
            check("포토티켓: 닉네임 반영", page.locator("#ptNick").inner_text() == "별빛수집가")
            check("포토티켓: 태그 표시", page.locator("#ptTag").inner_text() == "#레전드순간")
            with page.expect_download() as dl_info:
                page.click("#ticketSave")
            download = dl_info.value
            dl_path = os.path.join(ART, "ticket-download.png")
            download.save_as(dl_path)
            size = os.path.getsize(dl_path)
            check("포토티켓 PNG 다운로드", download.suggested_filename.endswith(".png") and size > 20000,
                  f"{download.suggested_filename} / {size} bytes")
            page.evaluate("document.body.classList.add('print-ticket')")
            page.emulate_media(media="print")
            pdf_path = os.path.join(ART, "ticket-print.pdf")
            page.pdf(path=pdf_path, print_background=True)
            page.emulate_media(media="screen")
            page.evaluate("document.body.classList.remove('print-ticket')")
            check("포토티켓 인쇄 PDF 생성", os.path.exists(pdf_path) and os.path.getsize(pdf_path) > 5000,
                  f"{os.path.getsize(pdf_path)} bytes")
            ctx.close()

            # ---------- 7) 공유 링크 ----------
            ctx = browser.new_context(viewport={"width": 1440, "height": 1000})
            ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE.rstrip("/"))
            page = ctx.new_page(); watch(page)
            page.goto(BASE + "index.html", wait_until="load")
            page.locator("#share").scroll_into_view_if_needed()
            page.click("#copyShare")
            page.wait_for_timeout(300)
            clip = page.evaluate("navigator.clipboard.readText()")
            check("공유 링크 복사: #s= 포함", "#s=" in clip, clip[:70])
            decoded = page.evaluate("(l) => window.MemorialCore.decodeShareState(l).ok", clip)
            check("공유 링크 복사: 디코딩 가능", decoded is True)
            payload_count = page.evaluate("(l) => { const d = window.MemorialCore.decodeShareState(l); return d.ok ? d.state.messages.length : -1; }", clip)
            check("공유 링크: 카드 4장 포함", payload_count == 4, str(payload_count))
            ctx.close()

            ctx2 = browser.new_context(viewport={"width": 1440, "height": 1000})
            page2 = ctx2.new_page(); watch(page2)
            page2.goto(clip, wait_until="load")
            page2.wait_for_timeout(400)
            check("공유 링크 열기: 배너 표시", page2.get_attribute("#sharedBanner", "data-show") == "true")
            check("공유 링크 열기: 보드 이름 유지", page2.locator("#heroNameText").inner_text() == "루미나")
            check("공유 링크 열기: 카드 4장", page2.locator(".pcard").count() == 4)
            page2.click("#sharedAdopt")
            page2.wait_for_timeout(300)
            check("공유 보드 가져오기: 배너 닫힘", page2.get_attribute("#sharedBanner", "data-show") == "false")
            check("공유 보드 가져오기: 저장됨", page2.evaluate("localStorage.getItem('memorial-board/v1')") is not None)
            page2.reload(wait_until="load"); page2.wait_for_timeout(200)
            check("공유 보드 가져오기: 새로고침 후 유지", page2.locator(".pcard").count() == 4)
            ctx2.close()

            # 공유 보드를 가져와도 내가 만들던 아티스트 보드는 허브에 남아야 한다
            ctx4 = browser.new_context(viewport={"width": 1440, "height": 1000})
            page4 = ctx4.new_page(); watch(page4)
            page4.goto(BASE + "index.html", wait_until="load")
            page4.fill("#cfName", "내아티스트")
            page4.locator("#customForm button[type=submit]").click()
            page4.wait_for_timeout(300)
            page4.goto(clip, wait_until="load")
            page4.wait_for_timeout(400)
            page4.click("#sharedAdopt")
            page4.wait_for_timeout(400)
            hub_text = page4.locator("#artistGrid").inner_text()
            check("공유 보드 가져오기: 내 아티스트 보존",
                  page4.locator("#artistGrid .artist-card").count() == 2 and "내아티스트" in hub_text,
                  f"{page4.locator('#artistGrid .artist-card').count()} / {hub_text[:80]}")
            check("공유 보드 가져오기: 가져온 보드가 활성", page4.locator("#heroNameText").inner_text() == "루미나")
            page4.locator('.artist-card[data-active="false"] .btn--soft').first.click()
            page4.wait_for_timeout(400)
            check("공유 보드 가져오기: 보존된 내 보드로 되돌아가기",
                  page4.locator("#heroNameText").inner_text() == "내아티스트",
                  page4.locator("#heroNameText").inner_text())
            ctx4.close()

            ctx3 = browser.new_context(viewport={"width": 1440, "height": 1000})
            page3 = ctx3.new_page(); watch(page3)
            page3.goto(BASE + "index.html#s=@@@broken@@@", wait_until="load")
            page3.wait_for_timeout(400)
            check("깨진 공유 링크: 배너 없음", page3.get_attribute("#sharedBanner", "data-show") != "true")
            check("깨진 공유 링크: 예시 보드로 동작", page3.locator(".pcard").count() == 4)
            ctx3.close()

            # ---------- 8) 손상된 저장소 복구 ----------
            ctx = browser.new_context(viewport={"width": 1440, "height": 1000})
            ctx.add_init_script("try { localStorage.setItem('memorial-board/v1', '{\"board\": {broken'); } catch (e) {}")
            page = ctx.new_page(); watch(page)
            page.goto(BASE + "index.html", wait_until="load")
            page.wait_for_timeout(400)
            check("손상 저장: 예시 보드로 복구", page.locator(".pcard").count() == 4)
            check("손상 저장: 원본 백업 보관", page.evaluate("localStorage.getItem('memorial-board/v1.broken-backup')") is not None)
            check("손상 저장: 경고 토스트", page.locator(".toast").count() >= 1)
            ctx.close()

            # ---------- 9) 개인정보처리방침 모달 ----------
            ctx = browser.new_context(viewport={"width": 1440, "height": 1000})
            page = ctx.new_page(); watch(page)
            page.goto(BASE + "index.html", wait_until="load")
            page.locator('[data-open-privacy]').click()
            page.wait_for_timeout(200)
            check("개인정보처리방침 열림", page.evaluate("document.getElementById('dlgPrivacy').open") is True)
            policy = page.locator("#dlgPrivacy").inner_text()
            check("방침: 문의 이메일 포함", "monpick.contact@gmail.com" in policy)
            check("방침: AdSense·쿠키 안내", "AdSense" in policy and "쿠키" in policy)
            page.keyboard.press("Escape")
            page.wait_for_timeout(200)
            check("방침: Esc로 닫힘", page.evaluate("document.getElementById('dlgPrivacy').open") is False)
            ctx.close()

            # ---------- 9-2) 아티스트 허브 · 카테고리 · 기념일 캘린더 ----------
            ctx = browser.new_context(viewport={"width": 1440, "height": 1000})
            page = ctx.new_page(); watch(page)
            page.goto(BASE + "index.html", wait_until="load")
            page.wait_for_timeout(350)
            cards = page.locator("#artistGrid .artist-card")
            check("허브: 아티스트 5명 카드", cards.count() == 5, str(cards.count()))
            check("허브: 카테고리 탭 6개(전체+5)", page.locator("#catTabs .cat-tab").count() == 6,
                  str(page.locator("#catTabs .cat-tab").count()))
            check("허브: 카테고리별 인원 표시",
                  page.locator('#catTabs [data-cat="kpop-group"] .cat-tab__n').inner_text() == "2",
                  page.locator('#catTabs [data-cat="kpop-group"] .cat-tab__n').inner_text())
            check("허브: 지금 보는 보드 표시", page.locator('.artist-card[data-active="true"] .artist-card__now').count() == 1)
            check("허브: 활성 카드가 현재 아티스트",
                  "루미나" in page.locator('.artist-card[data-active="true"]').inner_text())
            check("허브: 활성 카드 D-Day 표시",
                  page.locator('.artist-card[data-active="true"] .artist-card__dday').inner_text().startswith("D-"))

            page.locator('#catTabs [data-cat="actor"]').click()
            page.wait_for_timeout(200)
            check("허브: 배우 탭 → 1명", page.locator("#artistGrid .artist-card").count() == 1,
                  str(page.locator("#artistGrid .artist-card").count()))
            check("허브: 배우 탭 aria-pressed",
                  page.get_attribute('#catTabs [data-cat="actor"]', "aria-pressed") == "true")
            page.locator('#catTabs [data-cat="all"]').click()
            page.wait_for_timeout(200)

            days = page.eval_on_selector_all("#calList .cal-item", "els => els.map(e => Number(e.dataset.days))")
            core_counts = page.evaluate(
                """() => {
                    const C = window.MemorialCore;
                    const events = C.anniversaryEvents(C.getState(), Date.now());
                    return {
                        week: C.filterEvents(events, 'week').length,
                        month: C.filterEvents(events, 'month').length,
                        all: C.filterEvents(events, 'all').length
                    };
                }"""
            )
            check("캘린더: 기본 범위(이번 달) 건수가 코어와 같다", len(days) == core_counts["month"],
                  f"UI {len(days)} / core {core_counts}")
            check("캘린더: D-Day 오름차순", days == sorted(days), str(days))
            check("캘린더: 이번 주 안 기념일이 있다", core_counts["week"] >= 1, str(core_counts))
            check("캘린더: 첫 항목 D-Day 표시", page.locator("#calList .cal-item__dday").first.inner_text().startswith("D-"),
                  page.locator("#calList .cal-item__dday").first.inner_text())
            check("캘린더: 범위별 개수 표시",
                  page.locator('#calFilters [data-count="week"]').inner_text() == str(core_counts["week"]) and
                  page.locator('#calFilters [data-count="month"]').inner_text() == str(core_counts["month"]) and
                  page.locator('#calFilters [data-count="all"]').inner_text() == str(core_counts["all"]),
                  page.locator("#calFilters").inner_text().replace("\n", " "))
            page.locator('#calFilters [data-range="week"]').click()
            page.wait_for_timeout(200)
            check("캘린더: 이번 주 필터", page.locator("#calList .cal-item").count() == core_counts["week"],
                  str(page.locator("#calList .cal-item").count()))
            week_days = page.eval_on_selector_all("#calList .cal-item", "els => els.map(e => Number(e.dataset.days))")
            check("캘린더: 이번 주는 7일 이내", all(d <= 7 for d in week_days), str(week_days))
            page.locator('#calFilters [data-range="all"]').click()
            page.wait_for_timeout(200)
            check("캘린더: 전체 필터", page.locator("#calList .cal-item").count() == core_counts["all"],
                  str(page.locator("#calList .cal-item").count()))

            page.locator('.artist-card:not([data-active="true"]) .btn--soft').first.click()
            page.wait_for_timeout(400)
            check("허브: 보드 열기로 히어로가 바뀐다", page.locator("#heroNameText").inner_text() == "노바",
                  page.locator("#heroNameText").inner_text())
            check("허브: 바뀐 보드의 카드 2장", page.locator(".pcard").count() == 2,
                  str(page.locator(".pcard").count()))
            check("허브: 활성 표시가 옮겨간다",
                  "노바" in page.locator('.artist-card[data-active="true"]').inner_text() and
                  page.locator("#hubActiveName").inner_text() == "노바")
            check("허브: 전환 결과가 저장됨",
                  "노바" in (page.evaluate("localStorage.getItem('memorial-board/v1')") or ""))
            page.reload(wait_until="load")
            page.wait_for_timeout(350)
            check("허브: 새로고침 후 선택 유지",
                  page.locator("#heroNameText").inner_text() == "노바" and
                  page.locator("#artistGrid .artist-card").count() == 5)

            page.locator("#addArtistBtn").click()
            page.wait_for_timeout(250)
            check("아티스트 추가: 모달 열림", page.evaluate("document.getElementById('dlgArtist').open") is True)
            page.locator("#artistForm button[type=submit]").click()
            page.wait_for_timeout(150)
            check("아티스트 추가: 빈 값 오류 표시",
                  page.get_attribute("#anNameError", "data-show") == "true")
            page.fill("#anName", "테스트스타")
            page.select_option("#anCategory", "actor")
            page.check("input[name=artistEmoji][value=🌟]")
            page.fill("#anAnniv", "데뷔 1주년")
            page.fill("#anDate", "2027-02-14")
            page.fill("#anBirth", "09-14")
            page.fill("#anDebut", "2026-02-14")
            page.locator("#artistForm button[type=submit]").click()
            page.wait_for_timeout(450)
            check("아티스트 추가: 모달 닫힘", page.evaluate("document.getElementById('dlgArtist').open") is False)
            check("아티스트 추가: 허브 6명", page.locator("#artistGrid .artist-card").count() == 6,
                  str(page.locator("#artistGrid .artist-card").count()))
            check("아티스트 추가: 새 보드로 전환", page.locator("#heroNameText").inner_text() == "테스트스타",
                  page.locator("#heroNameText").inner_text())
            page.locator('#calFilters [data-range="all"]').click()
            page.wait_for_timeout(250)
            new_artist_events = page.locator("#calList .cal-item").filter(has_text="테스트스타").count()
            check("아티스트 추가: 캘린더에 생일·데뷔일 반영", new_artist_events == 2,
                  f"{new_artist_events} / {page.locator('#calList').inner_text()[:160]}")
            page.reload(wait_until="load")
            page.wait_for_timeout(350)
            check("아티스트 추가: 새로고침 후 유지",
                  page.locator("#heroNameText").inner_text() == "테스트스타" and
                  page.locator("#artistGrid .artist-card").count() == 6)

            page.locator('.artist-card[data-artist="sample-momo"] .artist-card__del').click()
            page.wait_for_timeout(250)
            check("아티스트 삭제: 확인창 열림", page.evaluate("document.getElementById('dlgConfirm').open") is True)
            page.locator("#confirmOk").click()
            page.wait_for_timeout(300)
            check("아티스트 삭제: 5명으로", page.locator("#artistGrid .artist-card").count() == 5,
                  str(page.locator("#artistGrid .artist-card").count()))
            ctx.close()

            # ---------- 9-3) 인스타 공유 키트 ----------
            ctx = browser.new_context(viewport={"width": 1440, "height": 1000}, accept_downloads=True)
            ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE.rstrip("/"))
            page = ctx.new_page(); watch(page)
            page.goto(BASE + "index.html", wait_until="load")
            page.wait_for_timeout(400)
            caption = page.input_value("#promoCaption")
            check("공유 키트: 문구에 아티스트·D-Day", "루미나" in caption and "D-23" in caption, caption[:80])
            check("공유 키트: 문구에 보드 주소", "http" in caption and "👉" in caption, caption[:120])
            check("공유 키트: 문구에 카드·하트 수", "카드 4장" in caption and "312" in caption)
            tags = page.input_value("#promoHashtags")
            check("공유 키트: 해시태그 10개 이상", tags.count("#") >= 10, tags)
            check("공유 키트: 해시태그에 아티스트 이름", "#루미나" in tags, tags)
            check("공유 키트: 미리보기 이미지 로드",
                  page.eval_on_selector("#promoImg", "el => el.complete && el.naturalWidth > 0") is True)
            check("공유 키트: 미리보기 제목", page.locator("#promoTitle").inner_text().endswith("인스타 공유 키트"),
                  page.locator("#promoTitle").inner_text())

            page.locator("#copyHashtags").click()
            page.wait_for_timeout(300)
            clip_tags = page.evaluate("navigator.clipboard.readText()")
            check("공유 키트: 해시태그 원클릭 복사", clip_tags.startswith("#") and "#루미나" in clip_tags, clip_tags[:60])
            page.locator("#copyCaption").click()
            page.wait_for_timeout(300)
            clip_caption = page.evaluate("navigator.clipboard.readText()")
            check("공유 키트: 축하 문구 원클릭 복사", "루미나" in clip_caption and "D-23" in clip_caption,
                  clip_caption[:60])

            with page.expect_download() as dl_info:
                page.locator("#promoSquare").click()
            dl = dl_info.value
            square_path = os.path.join(ART, "promo-square.png")
            dl.save_as(square_path)
            sw, sh = png_size(square_path)
            check("공유 키트: 정사각 PNG 1080×1080", (sw, sh) == (1080, 1080), f"{sw}x{sh}")
            check("공유 키트: 정사각 파일 크기", os.path.getsize(square_path) > 20000,
                  str(os.path.getsize(square_path)))
            check("공유 키트: 정사각 파일명", dl.suggested_filename.startswith("insta-feed-"), dl.suggested_filename)

            with page.expect_download() as dl_info2:
                page.locator("#promoStory").click()
            dl2 = dl_info2.value
            story_path = os.path.join(ART, "promo-story.png")
            dl2.save_as(story_path)
            tw, th = png_size(story_path)
            check("공유 키트: 스토리 PNG 1080×1920", (tw, th) == (1080, 1920), f"{tw}x{th}")
            check("공유 키트: 스토리 파일명", dl2.suggested_filename.startswith("insta-story-"), dl2.suggested_filename)

            page.locator("#promoTicket").click()
            page.wait_for_timeout(300)
            check("공유 키트: 포토티켓 연결",
                  page.evaluate("document.getElementById('dlgTicket').open") is True and
                  page.locator("#ptNick").inner_text() == "별빛수집가")
            page.keyboard.press("Escape")
            page.wait_for_timeout(200)
            ctx.close()

            # ---------- 9-4) 가이드·FAQ·링크/이미지 무결성 ----------
            ctx = browser.new_context(viewport={"width": 1440, "height": 1000})
            page = ctx.new_page(); watch(page)
            page.goto(BASE + "index.html", wait_until="load")
            page.wait_for_timeout(350)
            guide_text = page.locator("#guide").inner_text()
            check("가이드: 이용 순서 4단계", "아티스트를 등록해요" in guide_text and "인스타로 보내요" in guide_text)
            check("가이드: 운영 원칙 안내", "공식 계정이 아니에요" in guide_text)
            check("가이드: FAQ 8개", page.locator("#faq details").count() == 8,
                  str(page.locator("#faq details").count()))
            check("가이드: 첫 FAQ 펼침", page.eval_on_selector("#faq details", "el => el.open") is True)
            page.locator("#faq details").nth(1).locator("summary").click()
            page.wait_for_timeout(150)
            check("가이드: FAQ 펼치기",
                  page.eval_on_selector("#faq details:nth-of-type(2)", "el => el.open") is True)
            check("가이드: 문의 이메일 유지",
                  page.locator('#guide a[href="mailto:monpick.contact@gmail.com"]').count() >= 1)

            bad_anchors = page.evaluate(
                """() => {
                    const bad = [];
                    document.querySelectorAll('a[href^="#"]').forEach(a => {
                        const id = a.getAttribute('href').slice(1);
                        if (id && !document.getElementById(id)) bad.push(a.getAttribute('href'));
                    });
                    return bad;
                }"""
            )
            check("링크: 내부 앵커 대상 모두 존재", bad_anchors == [], json.dumps(bad_anchors))
            empty_href = page.evaluate(
                """() => Array.from(document.querySelectorAll('a')).filter(a => !(a.getAttribute('href') || '').trim()).length"""
            )
            check("링크: 빈 href 없음", empty_href == 0, str(empty_href))
            broken_img = page.evaluate(
                """() => Array.from(document.images).filter(i => !(i.complete && i.naturalWidth > 0)).map(i => i.id || i.src.slice(0, 40))"""
            )
            check("이미지: 모두 정상 로드", broken_img == [], json.dumps(broken_img))
            check("광고: AD 슬롯 3곳", page.locator(".ad-slot").count() == 3, str(page.locator(".ad-slot").count()))
            ctx.close()

            # ---------- 10) 모바일 조작 + 티켓 폭 ----------
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, accept_downloads=True)
            page = ctx.new_page(); watch(page)
            page.goto(BASE + "index.html", wait_until="load")
            page.locator(".nav__cta").click()
            page.wait_for_timeout(200)
            box = page.locator("#dlgCompose .sheet").bounding_box()
            check("모바일: 작성 모달이 화면 안에", box["x"] >= 0 and box["x"] + box["width"] <= 390.5,
                  json.dumps(box))
            page.fill("#cmpNick", "모바일팬")
            page.fill("#cmpText", "모바일에서도 잘 보여요!")
            page.click("#composeForm button[type=submit]")
            page.wait_for_timeout(300)
            check("모바일: 카드 등록 5장", page.locator(".pcard").count() == 5)
            page.locator(".pcard").first.click()
            page.wait_for_timeout(200)
            page.locator("#cardDetailBody .btn--primary").click()
            page.wait_for_timeout(300)
            tbox = page.locator("#dlgTicket .sheet").bounding_box()
            check("모바일: 티켓 모달이 화면 안에", tbox["x"] >= 0 and tbox["x"] + tbox["width"] <= 390.5,
                  json.dumps(tbox))
            pbox = page.locator("#pticketRoot").bounding_box()
            check("모바일: 티켓 카드 폭 340px 이내", pbox["width"] <= 340.5, str(pbox["width"]))
            page.screenshot(path=os.path.join(ART, "shot-390-ticket.png"))
            page.keyboard.press("Escape")
            page.wait_for_timeout(200)
            over = no_overflow(page)
            check("모바일: 모달 사용 후에도 오버플로우 없음", over["wide"] <= 1, str(over))
            ctx.close()

            # ---------- 11) 미리보기 캡처 ----------
            for w, h, scale, name in [(1440, 1000, 1, "preview-desktop.png"),
                                      (390, 844, 2, "preview-mobile.png")]:
                ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=scale)
                page = ctx.new_page(); watch(page)
                page.goto(BASE + "index.html", wait_until="load")
                page.wait_for_timeout(600)
                over = no_overflow(page)
                check(f"미리보기 {w}px: 오버플로우 없음", over["wide"] <= 1, str(over))
                path = os.path.join(ROOT, name)
                page.screenshot(path=path, full_page=True)
                check(f"미리보기 {w}px: 캡처 저장", os.path.getsize(path) > 50000, str(os.path.getsize(path)))
                ctx.close()

            b = page
            browser.close()
    finally:
        httpd.shutdown()

    print("=" * 84)
    print("최애 기념관 · Playwright E2E / 시각 검증")
    print("=" * 84)
    failed = 0
    for i, r in enumerate(results, 1):
        mark = "PASS" if r["pass"] else "FAIL"
        if not r["pass"]:
            failed += 1
        line = f"[{mark}] {i:02d}. {r['name']}"
        if r["detail"] and not r["pass"]:
            line += f"\n        → {r['detail']}"
        print(line)
    print("-" * 84)
    print(f"총 {len(results)}개 검사 · 통과 {len(results) - failed} · 실패 {failed}")
    print(f"콘솔 에러 {len(console_errors)} · 페이지 에러 {len(page_errors)}")
    print(f"외부 요청 {len(external)}건 (0이면 완전 자립형)")
    if external:
        print("  ", external[:5])
    for err in console_errors[:8]:
        print("  console:", err)
    for err in page_errors[:8]:
        print("  pageerror:", err)
    if failed or console_errors or page_errors or external:
        print("결과: 실패")
        return 1
    print("결과: 모두 통과 (오류 0건)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
