import json
import sys
import threading
from functools import partial
from http.server import BaseHTTPRequestHandler, SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright

import os
import tempfile

ROOT = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = sys.argv[2] if len(sys.argv) > 2 else tempfile.mkdtemp(prefix="nice-age-shots-")
APP_PORT, API_PORT = 8765, 8766
BASE = f"http://127.0.0.1:{APP_PORT}/"

CLOUD = {}
API_CALLS = []
SYNC = {"on": True}

class Static(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".webmanifest": "application/manifest+json", ".js": "text/javascript"}

    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path.split("?")[0] != "/config.js":
            return super().do_GET()
        data = (CONFIG if SYNC["on"] else CONFIG_OFF).encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/javascript")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

class Api(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "content-type, apikey")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        fn = self.path.rsplit("/", 1)[-1]
        API_CALLS.append((fn, self.headers.get("apikey"), self.headers.get("Authorization")))
        if not self.headers.get("apikey"):
            out, code = {"message": "no api key"}, 401
        elif body.get("p_profile") != "mama-test":
            out, code = {"message": "unknown profile"}, 400
        elif fn == "log_events":
            n = 0
            for e in body["p_events"]:
                if e["id"] not in CLOUD:
                    CLOUD[e["id"]] = {**e, "profile_id": body["p_profile"]}
                    n += 1
            out, code = n, 200
        elif fn == "get_events":
            rows = sorted(CLOUD.values(), key=lambda r: (r["ts"], r["seq"]))
            off, lim = body.get("p_offset", 0), min(body.get("p_limit", 1000), 1000)
            out, code = [{**r, "ts": r["ts"].replace("Z", "+00:00")} for r in rows[off:off + lim]], 200
        else:
            out, code = {"message": "not found"}, 404
        data = json.dumps(out).encode()
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

def serve(handler, port):
    srv = ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv

CONFIG = f"""export default {{
  appVersion: '0.1.0-test', profileId: 'mama-test',
  supabaseUrl: 'http://127.0.0.1:{API_PORT}', supabaseKey: 'sb_publishable_test',
  contentUrl: 'content/manifest.json', ttsLang: 'uk-UA',
}};"""

CONFIG_OFF = """export default {
  appVersion: '0.1.0-test', profileId: 'mama-test',
  supabaseUrl: '', supabaseKey: '',
  contentUrl: 'content/manifest.json', ttsLang: 'uk-UA',
};"""

checks = []

def check(name, cond, detail=""):
    checks.append((name, bool(cond)))
    print(("  ok   " if cond else "  FAIL ") + name + (f"  [{detail}]" if detail and not cond else ""))

def main():
    serve(partial(Static, directory=ROOT), APP_PORT)
    serve(Api, API_PORT)
    errors = []

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        phone = dict(viewport={"width": 412, "height": 820}, device_scale_factor=2, has_touch=True, is_mobile=True, locale="uk-UA")

        def new_page(ctx, with_sync=True):
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
            page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
            SYNC["on"] = with_sync
            return page

        def shot(page, name):
            page.screenshot(path=f"{SHOTS}/{name}.png")

        def tap(page, sel, wait=420):
            page.locator(sel).first.tap()
            page.wait_for_timeout(wait)

        def events(page):
            return page.evaluate("""() => new Promise((res) => {
                const r = indexedDB.open('nice-age');
                r.onsuccess = () => { const q = r.result.transaction('events').objectStore('events').getAll(); q.onsuccess = () => res(q.result); };
            })""")

        print("A. main flow (sync on, service worker off)")
        ctx = browser.new_context(**phone, service_workers="block")
        page = new_page(ctx)
        page.goto(BASE)
        page.wait_for_selector('[data-mode="train"]')
        check("home shows both modes", page.locator(".tile.big").count() == 2)
        check("no text inputs anywhere", page.locator("input, textarea, [contenteditable]").count() == 0)
        check("bonus counter starts at 0", page.locator(".stars").get_attribute("data-stars") == "0")
        shot(page, "01-home")

        tap(page, '[data-mode="train"]')
        page.wait_for_selector('[data-activity="words"]')
        tap(page, '[data-activity="words"]')
        page.wait_for_selector(".levels")
        check("word game opens its levels directly", page.locator(".lvl").count() == 28 and page.locator(".group-head").count() == 0)
        shot(page, "02-levels")

        def chips():
            return page.evaluate("""() => [...document.querySelectorAll('.chip')].map(c => ({
                cls: c.className, text: [...c.querySelectorAll('.mini')].map(s => s.textContent || '_').join('')}))""")

        def typed():
            return page.evaluate("() => [...document.querySelectorAll('.ana-typed .slot')].map(s => s.textContent).join('')")

        def letters(word):
            for ch in word:
                page.locator(f'.ltile:not(.used)[data-ch="{ch}"]').first.tap()
                page.wait_for_timeout(60)

        def enter(word, wait=0):
            letters(word)
            page.locator(".btn.act.ok").tap()
            if wait:
                page.wait_for_timeout(wait)

        def stars_events():
            return [e for e in events(page) if e["type"] == "bonus_earned"]

        tap(page, '[data-nav="continue"]')
        page.wait_for_selector(".ana")
        check("picture and description are visible without any hint", page.locator(".ana-pic").count() == 1 and "розмовляємо" in page.locator(".ana-pic .txt").inner_text())
        check("empty cells of every hidden word are shown, first word is selected", [c["text"] for c in chips()] == ["___", "____"] and "active" in chips()[0]["cls"])
        check("input row starts empty, no fixed number of letters", typed() == "" and page.locator(".ana-ph").count() == 1)
        start = "".join(page.evaluate("() => [...document.querySelectorAll('.ltile')].map(t => t.dataset.ch)"))
        check("tiles never start in solved order", start != "ТОРТ", start)
        check("bonus counter is shown and starts at 0", page.locator(".ana-bonus").get_attribute("data-bonus") == "0")
        check("hint button says what it does", "Відкрити букву" in page.locator(".btn.act.hint").inner_text())
        shot(page, "03-level-1")

        letters("Т")
        page.locator(".btn.act.ok").tap()
        page.wait_for_timeout(200)
        check("OK with a single letter only asks to build a word", page.locator(".toast").count() == 1 and typed() == "Т")
        letters("О")
        check("she can tap any number of letters", typed() == "ТО")
        page.locator(".ana-input .back1").tap()
        page.wait_for_timeout(100)
        check("backspace removes the last letter", typed() == "Т")
        page.locator(".ana-typed .slot").first.tap()
        page.wait_for_timeout(100)
        check("tap on a typed letter returns it", typed() == "" and page.locator(".ltile.used").count() == 0)

        enter("ОТР")
        page.wait_for_timeout(150)
        check("wrong word shakes the input", page.locator(".ana-input.shake").count() == 1)
        page.wait_for_timeout(800)
        check("letters come back after a wrong word", typed() == "" and page.locator(".ltile.used").count() == 0)

        tap(page, ".btn.act.hint", 200)
        check("hint opens the first letter of the selected word in the grid", chips()[0]["text"] == "Р__" and page.locator(".mini.locked").count() == 1 and typed() == "")
        enter("ТОРТ", 1000)
        st = chips()
        check("any hidden word is accepted, not only the selected one", "found" in st[1]["cls"] and st[1]["text"] == "ТОРТ" and "active" in st[0]["cls"], str(st))
        enter("ТОРТ", 300)
        check("a word found before is not counted twice", page.locator(".toast").count() == 1 and typed() == "")
        enter("РОТ")
        page.wait_for_selector(".overlay", timeout=4000)
        shot(page, "04-finish")

        tap(page, '[data-nav="next"]')
        page.wait_for_selector(".ana")
        check("next level opens from the finish dialog", page.locator(".bar .title").inner_text() == "Рівень 2")
        for _ in range(3):
            tap(page, ".btn.act.hint", 250)
        page.wait_for_timeout(900)
        st = chips()
        check("opening every letter completes the word", "found" in st[0]["cls"] and st[0]["text"] == "СОН" and "active" in st[1]["cls"], str(st))
        check("the picture follows the selected word", "хоботом" in page.locator(".ana-pic .txt").inner_text())
        enter("СЛОН")
        page.wait_for_selector(".overlay", timeout=4000)
        tap(page, '[data-nav="next"]')
        page.wait_for_selector(".ana")

        enter("ТІК", 250)
        check("bonus word: celebration, no shake", page.locator(".pop").count() == 1 and "ТІК" in page.locator(".pop").inner_text() and page.locator(".ana-input.shake").count() == 0)
        check("bonus word is listed and counted", page.locator(".ana-bonus").get_attribute("data-bonus") == "1" and page.locator(".bchip").inner_text() == "ТІК")
        shot(page, "05-bonus-word")
        check("bonus_earned event written", len(stars_events()) == 1 and stars_events()[0]["payload"]["word"] == "ТІК" and stars_events()[0]["payload"]["amount"] == 1)
        page.wait_for_timeout(400)
        enter("ТІК", 250)
        check("the same bonus word pays only once", len(stars_events()) == 1 and page.locator(".toast").count() == 1)
        page.wait_for_timeout(300)
        enter("ІКС", 2300)
        check("any dictionary word from these letters is a bonus word", len(stars_events()) == 2 and page.locator(".ana-bonus").get_attribute("data-bonus") == "2")
        enter("КСІ", 150)
        check("a non-word is still a wrong attempt", page.locator(".ana-input.shake").count() == 1)
        page.wait_for_timeout(800)
        enter("СІК", 1000)
        st = chips()
        check("second word found while the first is selected", "found" in st[1]["cls"] and "active" in st[0]["cls"], str(st))
        tap(page, '[data-nav="back"]')
        page.wait_for_selector(".levels")
        tap(page, '[data-level="2"]')
        page.wait_for_selector(".ana")
        st = chips()
        check("unfinished level resumes: found word and bonus words are still there", "found" in st[1]["cls"] and st[1]["text"] == "СІК" and page.locator(".bchip").count() == 2, str(st))
        enter("ТІК", 250)
        check("bonus word is not paid again after re-entering", len(stars_events()) == 2)
        page.wait_for_timeout(300)
        page.locator('.chip[data-word="2"]').tap()
        page.wait_for_timeout(200)
        check("tapping a word in the grid selects it and shows its picture", "active" in chips()[2]["cls"] and "стікає" in page.locator(".ana-pic .txt").inner_text())
        enter("СТІК", 1000)
        enter("КІТ")
        page.wait_for_selector(".overlay", timeout=4000)
        tap(page, '[data-nav="levels"]')
        page.wait_for_selector(".levels")
        check("three levels marked done", page.locator(".lvl.done").count() == 3)

        tap(page, '[data-level="5"]')
        page.wait_for_selector(".ana")
        enter("ОДА", 2200)
        enter("ДВА", 1000)
        enter("ВОДА")
        page.wait_for_selector(".overlay", timeout=4000)
        check("finish dialog reports the bonus", "+1" in page.locator(".dialog .bonus-won").inner_text())
        shot(page, "06-finish-bonus")
        tap(page, '[data-nav="levels"]')
        page.wait_for_selector(".levels")

        def fits():
            return page.evaluate("""() => { const a = document.querySelector('.actions').getBoundingClientRect();
                const els = [...document.querySelectorAll('.ltile, .ana-input, .ana-pic, .chip')].map(x => x.getBoundingClientRect());
                return document.documentElement.scrollWidth <= innerWidth && a.bottom <= innerHeight + 1
                    && els.every(r => r.left >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= a.top + 1 && r.top >= 56); }""")
        tap(page, '[data-level="12"]')
        page.wait_for_selector(".ana")
        letters("РИБАК")
        page.wait_for_timeout(100)
        shot(page, "07-level-13")
        check("5-letter level with 6 words fits the screen", fits())
        tap(page, '[data-nav="back"]')
        page.wait_for_selector(".levels")
        tap(page, '[data-level="26"]')
        page.wait_for_selector(".ana")
        check("7-letter level lists 7 words", len(chips()) == 7)
        enter("ТАК", 2300)
        enter("КАТ", 2300)
        page.locator('.chip[data-word="6"]').tap()
        page.wait_for_timeout(200)
        tap(page, ".btn.act.hint", 200)
        letters("КАРТИНА")
        page.wait_for_timeout(100)
        shot(page, "08-level-27")
        check("7-letter level with all 7 letters typed fits the screen", fits() and typed() == "КАРТИНА")
        tap(page, '[data-nav="home"]')
        page.wait_for_selector('[data-mode="play"]')
        check("home shows the earned bonus points", page.locator(".stars").get_attribute("data-stars") == "5", page.locator(".stars").get_attribute("data-stars"))
        shot(page, "09-home-stars")

        tap(page, '[data-mode="play"]')
        tap(page, '[data-activity="pairs"]')
        page.wait_for_selector(".levels")
        counts = page.evaluate("() => [...document.querySelectorAll('.group')].map(g => g.querySelectorAll('.lvl').length)")
        check("all levels on one page in three groups", counts == [25, 35, 50] and page.locator(".group-head").count() == 3, str(counts))
        shot(page, "10-pairs-levels")
        tap(page, '[data-nav="continue"]')
        page.wait_for_selector(".mem")
        check("first easy level has 6 cards", page.locator(".card").count() == 6 and page.locator(".bar .title").inner_text() == "Легко 1")
        faces1 = set(page.evaluate("() => [...document.querySelectorAll('.card .front')].map(c => c.textContent)"))
        shot(page, "11-pairs-easy")
        keys = page.evaluate("() => [...document.querySelectorAll('.card')].map(c => c.dataset.key)")
        b = next(i for i, k in enumerate(keys) if k != keys[0])
        page.locator(".card").nth(0).tap()
        page.locator(".card").nth(b).tap()
        page.wait_for_timeout(300)
        check("two different cards stay open for a moment", page.locator(".card.open").count() == 2)
        shot(page, "12-pairs-open")
        page.wait_for_timeout(1500)
        check("mismatched cards close again", page.locator(".card.open").count() == 0)
        tap(page, ".btn.act.hint", 300)
        check("hint shows all cards", page.locator(".card.open").count() == 6)
        page.wait_for_timeout(2700)
        check("cards close after the hint", page.locator(".card.open").count() == 0)

        def solve_pairs():
            ks = page.evaluate("() => [...document.querySelectorAll('.card')].map(c => c.dataset.key)")
            for key in dict.fromkeys(ks):
                idx = [i for i, k in enumerate(ks) if k == key]
                page.locator(".card").nth(idx[0]).tap()
                page.wait_for_timeout(120)
                page.locator(".card").nth(idx[1]).tap()
                page.wait_for_timeout(550)
            page.wait_for_selector(".overlay", timeout=4000)
        solve_pairs()
        check("memory level completes", "Ходів" in page.locator(".dialog").inner_text())
        tap(page, '[data-nav="next"]')
        page.wait_for_selector(".mem")
        faces2 = set(page.evaluate("() => [...document.querySelectorAll('.card .front')].map(c => c.textContent)"))
        check("the look changes from level to level by itself", not (faces1 & faces2), f"{faces1} {faces2}")
        tap(page, '[data-nav="back"]')
        page.wait_for_selector(".levels")
        check("continue button names the group and the level", "Легко" in page.locator('[data-nav="continue"]').inner_text() and "рівень 2" in page.locator('[data-nav="continue"]').inner_text())
        tap(page, '[data-pack="m-easy"][data-level="2"]')
        page.wait_for_selector(".mem")
        shot(page, "13-pairs-letters")
        tap(page, '[data-nav="back"]')
        page.wait_for_selector(".levels")
        tap(page, '[data-pack="m-hard"][data-level="49"]')
        page.wait_for_selector(".mem")
        tap(page, ".btn.act.hint", 500)
        shot(page, "14-pairs-hard-24")
        ok24 = page.evaluate("""() => { const a = document.querySelector('.actions').getBoundingClientRect();
            const cards = [...document.querySelectorAll('.card')].map(c => c.getBoundingClientRect());
            const faces = [...document.querySelectorAll('.card .front')].map(c => c.textContent);
            return cards.length === 24 && new Set(faces).size === 12 && cards.every(c => c.left >= 0 && c.right <= innerWidth && c.bottom <= a.top + 1 && c.top >= 60); }""")
        check("24 cards (12 different pictures from two sets) fit the screen", ok24)
        page.wait_for_timeout(2400)
        solve_pairs()
        check("last level of the last group: nothing after it", page.locator('[data-nav="next"]').count() == 0 and "Усе пройдено" in page.locator(".dialog h2").inner_text())
        tap(page, '[data-nav="levels"]')
        page.wait_for_selector(".levels")
        tap(page, '[data-pack="m-easy"][data-level="24"]')
        page.wait_for_selector(".mem")
        solve_pairs()
        check("last level of a group leads into the next group", "Середньо" in page.locator(".dialog .muted").inner_text())
        tap(page, '[data-nav="next"]')
        page.wait_for_selector(".mem")
        check("next group starts from its first level", page.locator(".bar .title").inner_text() == "Середньо 1" and page.locator(".card").count() == 12)

        page.go_back()
        page.wait_for_timeout(400)
        check("system Back leaves the game to the level list", page.locator(".levels").count() == 3)
        page.go_back()
        page.go_back()
        page.wait_for_timeout(400)
        check("system Back walks up to home", page.locator('[data-mode="play"]').count() == 1)
        page.go_back()
        page.wait_for_timeout(500)
        check("system Back on home keeps the app open", page.locator('[data-mode="play"]').count() == 1 and page.url.startswith(BASE))

        tap(page, '.bar .ibtn[aria-label="Звук"]', 200)
        for _ in range(5):
            page.locator('[data-nav="version"]').tap()
            page.wait_for_timeout(80)
        page.wait_for_selector(".admin")
        page.wait_for_timeout(5500)
        tap(page, '.btn.small:has-text("Відправити зараз")', 800)
        shot(page, "15-admin")
        check("hidden screen shows the bonus balance", page.locator(".kv tr:has-text('баланс') td").inner_text() == "5")

        local = events(page)
        types = {e["type"] for e in local}
        check("event log has the expected kinds", {"app_open", "level_start", "attempt_wrong", "hint_used", "word_found", "level_complete", "level_exit", "setting_change", "bonus_earned"} <= types, str(types))
        check("all local events reached the cloud", len(CLOUD) == len(local) and all(e["synced"] == 1 for e in local), f"cloud={len(CLOUD)} local={len(local)}")
        check("api key sent in the apikey header only", all(k == "sb_publishable_test" and a is None for _, k, a in API_CALLS), str(API_CALLS[:2]))
        done = [e for e in local if e["type"] == "level_complete"]
        check("level_complete carries stats", len(done) == 7 and all("duration_ms" in e["payload"] and "hints" in e["payload"] for e in done), str(len(done)))
        wrong = sorted((e for e in local if e["type"] == "attempt_wrong"), key=lambda e: e["seq"])
        check("wrong attempts record what was entered", wrong and wrong[0]["payload"]["entered"] == "ОТР" and wrong[0]["payload"]["target"] == "РОТ")
        check("pending counter is zero", page.locator(".kv tr:has-text('Очікують відправки') td").inner_text() == "0")
        n_local = len(local)
        ctx.close()

        print("B. fresh install: restore from the cloud")
        ctx = browser.new_context(**phone, service_workers="block")
        page = new_page(ctx)
        page.goto(BASE)
        page.wait_for_selector('[data-mode="train"]')
        check("sound setting restored (off)", "off" in page.locator('.bar .ibtn[aria-label="Звук"]').get_attribute("class"))
        check("bonus points restored", page.locator(".stars").get_attribute("data-stars") == "5")
        tap(page, '[data-mode="train"]')
        tap(page, '[data-activity="words"]')
        page.wait_for_selector(".levels")
        check("level progress restored", page.locator(".lvl.done").count() == 4, str(page.locator(".lvl.done").count()))
        tap(page, '[data-level="2"]')
        page.wait_for_selector(".ana")
        check("rewarded bonus words restored (cannot be farmed again)", page.locator(".ana-bonus").get_attribute("data-bonus") == "2")
        restored = events(page)
        check("restored events are not re-sent", len([e for e in restored if e["synced"] == 1]) >= n_local)
        ctx.close()

        print("C. offline (service worker on, sync off)")
        ctx = browser.new_context(**phone)
        page = new_page(ctx, with_sync=False)
        page.goto(BASE)
        page.wait_for_selector('[data-mode="train"]')
        page.evaluate("() => navigator.serviceWorker.ready.then(() => true)")
        page.wait_for_timeout(3000)
        cached = page.evaluate("async () => (await (await caches.open('nice-age-shell-v1')).keys()).map(r => r.url)")
        check("service worker precached the shell and the dictionary", len(cached) >= 20 and any(u.endswith("dict/uk.txt") for u in cached), str(len(cached)))
        ctx.set_offline(True)
        page.reload()
        page.wait_for_selector('[data-mode="train"]', timeout=15000)
        tap(page, '[data-mode="play"]')
        tap(page, '[data-activity="pairs"]')
        tap(page, '[data-pack="m-mid"][data-level="0"]')
        page.wait_for_selector(".mem")
        check("app starts and plays offline", page.locator(".card").count() == 12)
        shot(page, "16-pairs-mid")
        tap(page, '[data-nav="home"]')
        tap(page, '[data-mode="train"]')
        tap(page, '[data-activity="words"]')
        tap(page, '[data-level="2"]')
        page.wait_for_selector(".ana")
        enter("ТІК", 400)
        check("dictionary works offline", page.locator(".pop").count() == 1)
        ctx.set_offline(False)
        ctx.close()

        print("D. content robustness")
        ctx = browser.new_context(**phone, service_workers="block")
        page = new_page(ctx, with_sync=False)
        manifest = json.load(open(f"{ROOT}/content/manifest.json", encoding="utf-8"))
        manifest["activities"].append({"id": "future", "mode": "play", "engine": "checkers", "title": "Шашки", "packs": ["packs/x.json"]})
        manifest["modes"].append({"id": "empty", "title": "Порожній", "icon": "x"})
        page.route("**/content/manifest.json", lambda r: r.fulfill(content_type="application/json", body=json.dumps(manifest)))
        page.route("**/packs/pairs-hard.json", lambda r: r.fulfill(status=500, body="boom"))
        bad_pack = json.load(open(f"{ROOT}/content/packs/words.json", encoding="utf-8"))
        bad_pack["levels"][0]["words"][0]["w"] = "РОТИК"
        bad_pack["levels"][2]["bonus"] = ["КОРОВА"]
        page.route("**/dict/uk.txt", lambda r: r.fulfill(status=500, body="boom"))
        page.route("**/packs/words.json", lambda r: r.fulfill(content_type="application/json", body=json.dumps(bad_pack)))
        page.goto(BASE)
        page.wait_for_selector('[data-mode="train"]')
        check("mode without usable activities is hidden", page.locator(".tile.big").count() == 2)
        tap(page, '[data-mode="train"]')
        tap(page, '[data-activity="words"]')
        page.wait_for_selector(".levels")
        check("broken level is dropped, the rest works", page.locator(".lvl").count() == 27)
        tap(page, '[data-level="1"]')
        page.wait_for_selector(".ana")
        enter("ТІК", 900)
        check("without the dictionary the game still answers (word is simply not accepted)", page.locator(".pop").count() == 0 and page.locator(".ltile.used").count() == 0)
        enter("КІТ", 1000)
        check("riddles work without the dictionary", "found" in chips()[0]["cls"])
        tap(page, '[data-nav="back"]')
        page.wait_for_selector(".levels")
        tap(page, '[data-nav="back"]')
        tap(page, '[data-nav="back"]')
        tap(page, '[data-mode="play"]')
        check("activity with an unknown engine is hidden", page.locator("[data-activity]").count() == 1)
        tap(page, '[data-activity="pairs"]')
        page.wait_for_selector(".levels")
        check("pack that failed to load is skipped", page.locator(".group").count() == 2)
        ctx.close()

        print("E. small screen 360x640")
        ctx = browser.new_context(viewport={"width": 360, "height": 640}, device_scale_factor=2, has_touch=True, is_mobile=True, service_workers="block")
        page = new_page(ctx, with_sync=False)
        page.goto(BASE)
        page.wait_for_selector('[data-mode="train"]')
        shot(page, "20-small-home")
        tap(page, '[data-mode="train"]')
        tap(page, '[data-activity="words"]')
        tap(page, '[data-level="26"]')
        page.wait_for_selector(".ana")
        enter("ТАК", 2300)
        letters("КАРТИНА")
        page.wait_for_timeout(100)
        shot(page, "21-small-level-27")
        ok = page.evaluate("""() => { const t = [...document.querySelectorAll('.ltile, .ana-input')].map(x => x.getBoundingClientRect()); const a = document.querySelector('.actions').getBoundingClientRect();
            return document.documentElement.scrollWidth <= innerWidth && t.every(r => r.bottom <= a.top + 1 && r.left >= 0 && r.right <= innerWidth) && a.bottom <= innerHeight + 1; }""")
        check("tiles, input and action bar visible on a small screen", ok)
        tap(page, '[data-nav="home"]')
        tap(page, '[data-mode="play"]')
        tap(page, '[data-activity="pairs"]')
        tap(page, '[data-pack="m-hard"][data-level="49"]')
        page.wait_for_selector(".mem")
        tap(page, ".btn.act.hint", 500)
        shot(page, "22-small-pairs-24")
        ok = page.evaluate("""() => { const a = document.querySelector('.actions').getBoundingClientRect();
            return [...document.querySelectorAll('.card')].every(c => { const r = c.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= a.top + 1 && r.top >= 50; }); }""")
        check("24 cards fit a small screen", ok)
        ctx.close()

        print("F. hide and return")
        ctx = browser.new_context(**phone, service_workers="block")
        page = new_page(ctx)
        page.goto(BASE)
        page.wait_for_selector('[data-mode="train"]')
        page.wait_for_timeout(2500)
        before = len(CLOUD)
        set_vis = """(v) => { Object.defineProperty(document, 'visibilityState', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }"""
        tap(page, '[data-mode="train"]')
        page.evaluate(set_vis, "hidden")
        page.wait_for_timeout(700)
        check("app_hidden is flushed while the page is being hidden", any(e["type"] == "app_hidden" for e in CLOUD.values()) and len(CLOUD) > before)
        def mine():
            dev = page.evaluate("() => localStorage.getItem('nice-age.device')")
            return sorted([e for e in events(page) if e["device_id"] == dev], key=lambda e: e["seq"])
        sid = mine()[-1]["session_id"]
        page.evaluate("() => { const real = Date.now.bind(Date); Date.now = () => real() + 6 * 60 * 1000; }")
        page.evaluate(set_vis, "visible")
        page.wait_for_timeout(300)
        ev = mine()
        check("return after 6 minutes starts a new session", ev[-1]["type"] == "app_open" and ev[-1]["payload"].get("resumed") and ev[-1]["session_id"] != sid, str(ev[-1])[:200])
        page.evaluate(set_vis, "hidden")
        page.evaluate("() => { const real = Date.now.bind(Date); Date.now = () => real() + 40 * 60 * 1000; }")
        page.evaluate(set_vis, "visible")
        page.wait_for_timeout(300)
        check("long pause away from home does not interrupt the current screen", page.locator('[data-activity="words"]').count() == 1)
        page.evaluate("() => { window.__marker = 1; }")
        tap(page, '[data-nav="back"]', 1500)
        page.wait_for_selector('[data-mode="train"]')
        check("app refreshes itself once back on the home screen", page.evaluate("() => window.__marker === undefined"))
        ctx.close()
        browser.close()

    real_errors = [e for e in errors if "Failed to load resource" not in e]
    check("no JS errors in the console", not real_errors, " | ".join(real_errors[:5]))
    failed = [n for n, ok in checks if not ok]
    print(f"screenshots: {SHOTS}")
    print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed")
    if failed:
        print("FAILED:", *failed, sep="\n  ")
        sys.exit(1)

if __name__ == "__main__":
    main()
