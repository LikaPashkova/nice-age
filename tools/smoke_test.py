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
COUNTER = {"n": 0}
CLAIMS = {}
KEYS = {
    "key-mama-1": ("p-mama", "owner", "mama", None),
    "key-family-1": ("p-mama", "family", "family", None),
    "key-test-1": ("p-test", "owner", "test", None),
    "key-bound-1": ("p-mama", "owner", "mama", "another-device"),
}
SEED = "try { if (!localStorage.getItem('nice-age.access')) localStorage.setItem('nice-age.access', JSON.stringify({ key: 'key-mama-1', role: 'owner', label: 'mama' })); } catch (e) {}"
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
        elif fn == "claim_profile":
            key = CLAIMS.get(body.get("p_device"))
            out, code = ({"key": key, "role": KEYS[key][1], "label": KEYS[key][2]} if key else None), 200
        elif body.get("p_key") not in KEYS:
            out, code = {"message": "unknown key"}, 400
        elif KEYS[body["p_key"]][3] and KEYS[body["p_key"]][3] != body.get("p_device"):
            out, code = {"message": "wrong device"}, 400
        elif fn == "join_profile":
            out, code = {"role": KEYS[body["p_key"]][1], "label": KEYS[body["p_key"]][2]}, 200
        elif fn == "push_events" and KEYS[body["p_key"]][1] not in ("owner", "family"):
            out, code = {"message": "read only"}, 400
        elif fn == "push_events":
            profile, role = KEYS[body["p_key"]][:2]
            n = 0
            for e in body["p_events"]:
                if role != "owner" and not e["type"].startswith("shop_"):
                    continue
                old = CLOUD.get(e["id"])
                if old is None or (role == "owner" and old["device_id"] == body["p_device"] and old["profile_id"] != profile):
                    COUNTER["n"] += 1
                    CLOUD[e["id"]] = {**e, "device_id": body["p_device"], "profile_id": profile, "role": role, "n": COUNTER["n"]}
                    n += 1
            out, code = n, 200
        elif fn == "pull_events":
            profile = KEYS[body["p_key"]][0]
            rows = sorted((r for r in CLOUD.values() if r["profile_id"] == profile and r["n"] > body.get("p_after", 0)), key=lambda r: r["n"])
            out, code = [{**r, "ts": r["ts"].replace("Z", "+00:00")} for r in rows[:min(body.get("p_limit", 1000), 1000)]], 200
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
  appVersion: '0.1.0-test',
  supabaseUrl: 'http://127.0.0.1:{API_PORT}', supabaseKey: 'sb_publishable_test',
  contentUrl: 'content/manifest.json', ttsLang: 'uk-UA', testHooks: true,
}};"""

CONFIG_OFF = """export default {
  appVersion: '0.1.0-test',
  supabaseUrl: '', supabaseKey: '',
  contentUrl: 'content/manifest.json', ttsLang: 'uk-UA', testHooks: true,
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

        def new_page(ctx, with_sync=True, seed=True):
            page = ctx.new_page()
            if with_sync and seed:
                page.add_init_script(SEED)
            page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
            page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
            SYNC["on"] = with_sync
            return page

        def shot(page, name):
            page.screenshot(path=f"{SHOTS}/{name}.png")

        def tap(page, sel, wait=420):
            page.locator(sel).first.tap()
            page.wait_for_timeout(wait)

        def open_level(activity, pack, index, sel):
            page.evaluate("([a, p, i]) => window.__openLevel(a, p, i)", [activity, pack, index])
            page.wait_for_selector(sel)
            page.wait_for_timeout(420)

        def tiers():
            return page.evaluate("() => [...document.querySelectorAll('.tier')].map(t => [t.dataset.tier, t.querySelector('.sub').textContent])")

        def title():
            return page.locator(".bar .title").inner_text()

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
        page.wait_for_selector('[data-nav="start"]')
        check("activity screen has the start button and four difficulty buttons, no level list",
              tiers() == [["easy", "4–5 букв"], ["mid", "5–6 букв"], ["hard", "6–7 букв"], ["genius", "8–9 букв"]] and page.locator(".lvl").count() == 0, str(tiers()))
        check("nothing is marked as finished at the start", page.locator(".tier.all-done").count() == 0)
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
            page.locator('[data-act="ok"]').tap()
            if wait:
                page.wait_for_timeout(wait)

        def stars_events():
            return [e for e in events(page) if e["type"] == "bonus_earned"]

        tap(page, '[data-nav="start"]')
        page.wait_for_selector(".ana")
        check("start opens the first easy level", title() == "Легкий 1", title())
        check("picture and description are visible without any hint", page.locator(".ana-pic").count() == 1 and "розмовляємо" in page.locator(".ana-pic .txt").inner_text())
        check("empty cells of every hidden word are shown, first word is selected", [c["text"] for c in chips()] == ["___", "____"] and "active" in chips()[0]["cls"])
        def places():
            return page.evaluate("() => [...document.querySelectorAll('.ana-typed .slot')].map(s => s.classList.contains('need') ? 'n' : 'e').join('')")

        check("word row has one place per letter, the places of the selected word stand out", typed() == "" and places() == "nnne", places())
        check("OK sits next to the word, the bottom row keeps the two helpers",
              page.locator('.ana-input [data-act="ok"]').count() == 1 and page.locator(".actions .btn").count() == 2)
        caps = page.evaluate("() => [...document.querySelectorAll('.ana-cap')].map(c => c.textContent)")
        round_tiles = page.evaluate("() => [...document.querySelectorAll('.ltile')].every(t => getComputedStyle(t).borderRadius === '50%')")
        check("word row and letter tray are labelled, letters are round", caps == ["Ваше слово", "Букви"] and round_tiles, str(caps))
        start = "".join(page.evaluate("() => [...document.querySelectorAll('.ltile')].map(t => t.dataset.ch)"))
        check("tiles never start in solved order", start != "ТОРТ", start)
        check("bonus counter is shown and starts at 0", page.locator(".ana-bonus").get_attribute("data-bonus") == "0")
        check("hint button says what it does", "Відкрити букву" in page.locator(".btn.act.hint").inner_text())
        shot(page, "03-level-1")

        letters("Т")
        page.locator('[data-act="ok"]').tap()
        page.wait_for_timeout(200)
        check("OK with a single letter only asks to build a word", page.locator(".toast").count() == 1 and typed() == "Т")
        letters("О")
        check("she can tap any number of letters", typed() == "ТО")
        check("a used letter leaves an empty ring in the tray", page.locator(".ltile.used").count() == 2
              and page.evaluate("() => [...document.querySelectorAll('.ltile.used')].every(t => getComputedStyle(t).visibility === 'visible' && t.getBoundingClientRect().width > 0)"))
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
        check("finish dialog offers the next level and the home screen",
              page.locator('.dialog [data-nav="next"]').count() == 1 and "Головний екран" in page.locator('.dialog [data-nav="main"]').inner_text())
        check("finish dialog counts the levels of the day", "Перший рівень сьогодні" in page.locator(".dialog .day").inner_text())
        shot(page, "04-finish")

        tap(page, '[data-nav="next"]')
        page.wait_for_selector(".ana")
        check("next level opens from the finish dialog", title() == "Легкий 2", title())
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
        page.wait_for_selector('[data-nav="start"]')
        tap(page, '[data-nav="start"]')
        page.wait_for_selector(".ana")
        st = chips()
        check("start returns to the unfinished level", title() == "Легкий 3", title())
        check("unfinished level resumes: found word and bonus words are still there", "found" in st[1]["cls"] and st[1]["text"] == "СІК" and page.locator(".bchip").count() == 2, str(st))
        enter("ТІК", 250)
        check("bonus word is not paid again after re-entering", len(stars_events()) == 2)
        page.wait_for_timeout(300)
        page.locator('.chip[data-word="2"]').tap()
        page.wait_for_timeout(200)
        check("tapping a word in the grid selects it and shows its picture", "active" in chips()[2]["cls"] and "стікає" in page.locator(".ana-pic .txt").inner_text())
        check("highlighted places follow the selected word", places() == "nnnn", places())
        enter("СТІК", 1000)
        enter("КІТ")
        page.wait_for_selector(".overlay", timeout=4000)
        tap(page, '.dialog [data-nav="main"]')
        page.wait_for_selector('[data-mode="train"]')
        check("finish dialog leads to the home screen", page.locator(".tile.big").count() == 2)
        tap(page, '[data-mode="train"]')
        tap(page, '[data-activity="words"]')
        page.wait_for_selector('[data-nav="start"]')

        open_level("words", "words", 5, ".ana")
        enter("ОДА", 2200)
        enter("ДВА", 1000)
        enter("ВОДА")
        page.wait_for_selector(".overlay", timeout=4000)
        check("finish dialog reports the bonus", "+1" in page.locator(".dialog .bonus-won").inner_text())
        shot(page, "06-finish-bonus")
        page.go_back()
        page.wait_for_selector('[data-nav="start"]')
        check("system Back closes the finish dialog and returns to the activity screen", page.locator(".overlay").count() == 0)
        tap(page, '[data-nav="start"]')
        page.wait_for_selector(".ana")
        check("start skips finished levels", title() == "Легкий 4", title())
        tap(page, '[data-nav="back"]')
        page.wait_for_selector('[data-nav="start"]')

        def fits():
            return page.evaluate("""() => { const a = document.querySelector('.actions').getBoundingClientRect();
                const els = [...document.querySelectorAll('.ltile, .ana-input, .ana-pic, .chip, .slot, [data-act="ok"]')].map(x => x.getBoundingClientRect());
                return document.documentElement.scrollWidth <= innerWidth && a.bottom <= innerHeight + 1
                    && els.every(r => r.left >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= a.top + 1 && r.top >= 56); }""")
        open_level("words", "words", 12, ".ana")
        check("level title names the difficulty and the place in it", title() == "Середній 2", title())
        letters("РИБАК")
        page.wait_for_timeout(100)
        shot(page, "07-level-13")
        check("5-letter level with 6 words fits the screen", fits())
        tap(page, '[data-nav="back"]')
        page.wait_for_selector('[data-nav="start"]')
        open_level("words", "words", 26, ".ana")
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
        page.wait_for_selector('[data-nav="start"]')
        check("memory game shows its four difficulties with card counts",
              tiers() == [["easy", "6–10 карток"], ["mid", "12–16 карток"], ["hard", "20–24 картки"], ["genius", "28–30 карток"]], str(tiers()))
        shot(page, "10-pairs-levels")
        tap(page, '[data-nav="start"]')
        page.wait_for_selector(".mem")
        check("first easy level has 6 cards", page.locator(".card").count() == 6 and title() == "Легкий 1")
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
        page.wait_for_selector('[data-nav="start"]')
        tap(page, '[data-tier="mid"]')
        page.wait_for_selector(".mem")
        check("difficulty button opens the first level of that difficulty", title() == "Середній 1" and page.locator(".card").count() == 12, title())
        tap(page, '[data-nav="back"]')
        page.wait_for_selector('[data-nav="start"]')
        tap(page, '[data-tier="easy"]')
        page.wait_for_selector(".mem")
        check("difficulty button opens the next unfinished level", title() == "Легкий 2", title())
        tap(page, '[data-nav="back"]')
        page.wait_for_selector('[data-nav="start"]')
        open_level("pairs", "m-easy", 2, ".mem")
        shot(page, "13-pairs-letters")
        tap(page, '[data-nav="back"]')
        page.wait_for_selector('[data-nav="start"]')
        open_level("pairs", "m-hard", 99, ".mem")
        tap(page, ".btn.act.hint", 500)
        shot(page, "14-pairs-hard-24")
        ok24 = page.evaluate("""() => { const a = document.querySelector('.actions').getBoundingClientRect();
            const cards = [...document.querySelectorAll('.card')].map(c => c.getBoundingClientRect());
            const faces = [...document.querySelectorAll('.card .front')].map(c => c.textContent);
            return cards.length === 24 && new Set(faces).size === 12 && cards.every(c => c.left >= 0 && c.right <= innerWidth && c.bottom <= a.top + 1 && c.top >= 60); }""")
        check("24 cards (12 different pictures from two sets) fit the screen", ok24)
        page.wait_for_timeout(2400)
        solve_pairs()
        tap(page, '[data-nav="next"]')
        page.wait_for_selector(".mem")
        check("after the last level of a difficulty comes its first unfinished level", title() == "Важкий 1" and page.locator(".card").count() == 20, title())

        page.go_back()
        page.wait_for_timeout(400)
        check("system Back leaves the game to the activity screen", page.locator('[data-nav="start"]').count() == 1)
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
        check("level_complete carries stats", len(done) == 6 and all("duration_ms" in e["payload"] and "hints" in e["payload"] for e in done), str(len(done)))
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
        page.wait_for_selector('[data-nav="start"]')
        tap(page, '[data-nav="start"]')
        page.wait_for_selector(".ana")
        check("level progress restored: start opens the first unfinished level", title() == "Легкий 4", title())
        tap(page, '[data-nav="back"]')
        page.wait_for_selector('[data-nav="start"]')
        open_level("words", "words", 2, ".ana")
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
        tap(page, '[data-tier="mid"]')
        page.wait_for_selector(".mem")
        check("app starts and plays offline", page.locator(".card").count() == 12)
        shot(page, "16-pairs-mid")
        tap(page, '[data-nav="home"]')
        tap(page, '[data-mode="train"]')
        tap(page, '[data-activity="words"]')
        page.wait_for_selector('[data-nav="start"]')
        open_level("words", "words", 2, ".ana")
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
        page.wait_for_selector('[data-nav="start"]')
        tap(page, '[data-nav="start"]')
        page.wait_for_selector(".ana")
        first = sorted(page.evaluate("() => [...document.querySelectorAll('.ltile')].map(t => t.dataset.ch)"))
        check("broken level is dropped, the rest works", first == sorted("СЛОН") and title() == "Легкий 1", "".join(first))
        tap(page, '[data-nav="back"]')
        page.wait_for_selector('[data-nav="start"]')
        open_level("words", "words", 1, ".ana")
        enter("ТІК", 900)
        check("without the dictionary the game still answers (word is simply not accepted)", page.locator(".pop").count() == 0 and page.locator(".ltile.used").count() == 0)
        enter("КІТ", 1000)
        check("riddles work without the dictionary", "found" in chips()[0]["cls"])
        tap(page, '[data-nav="back"]')
        page.wait_for_selector('[data-nav="start"]')
        tap(page, '[data-nav="back"]')
        tap(page, '[data-nav="back"]')
        tap(page, '[data-mode="play"]')
        check("activity with an unknown engine is hidden", page.locator("[data-activity]").count() == 1)
        tap(page, '[data-activity="pairs"]')
        page.wait_for_selector('[data-nav="start"]')
        check("pack that failed to load is skipped", [t[0] for t in tiers()] == ["easy", "mid", "genius"], str(tiers()))
        ctx.close()

        print("E. small screen 360x640")
        ctx = browser.new_context(viewport={"width": 360, "height": 640}, device_scale_factor=2, has_touch=True, is_mobile=True, service_workers="block")
        page = new_page(ctx, with_sync=False)
        page.goto(BASE)
        page.wait_for_selector('[data-mode="train"]')
        shot(page, "20-small-home")
        tap(page, '[data-mode="train"]')
        tap(page, '[data-activity="words"]')
        page.wait_for_selector('[data-nav="start"]')
        shot(page, "23-small-levels")
        ok = page.evaluate("""() => { const s = document.querySelector('.screen');
            return document.documentElement.scrollWidth <= innerWidth && s.scrollHeight <= s.clientHeight + 1
                && [...document.querySelectorAll('.btn.start, .tier')].every(b => { const r = b.getBoundingClientRect(); return r.height >= 64 && r.bottom <= innerHeight; }); }""")
        check("activity screen fits a small screen without scrolling", ok)
        open_level("words", "words", 26, ".ana")
        enter("ТАК", 2300)
        letters("КАРТИНА")
        page.wait_for_timeout(100)
        shot(page, "21-small-level-27")
        ok = page.evaluate("""() => { const t = [...document.querySelectorAll('.ltile, .ana-input')].map(x => x.getBoundingClientRect()); const a = document.querySelector('.actions').getBoundingClientRect();
            return document.documentElement.scrollWidth <= innerWidth && t.every(r => r.bottom <= a.top + 1 && r.left >= 0 && r.right <= innerWidth) && a.bottom <= innerHeight + 1; }""")
        check("tiles, input and action bar visible on a small screen", ok)
        ok = page.evaluate("""() => { const t = document.querySelector('.ana-top');
            return t.scrollHeight <= t.clientHeight + 1 && [...document.querySelectorAll('.slot')].every(x => x.getBoundingClientRect().width >= 24); }""")
        check("word list needs no scrolling on a small screen", ok)
        tap(page, '[data-nav="back"]')
        page.wait_for_selector('[data-nav="start"]')
        open_level("words", "words", 42, ".ana")
        letters("ВИШИВАНКА")
        page.wait_for_timeout(150)
        shot(page, "26-small-level-9-letters")
        ok = page.evaluate("""() => { const a = document.querySelector('.actions').getBoundingClientRect(); const t = document.querySelector('.ana-top');
            const els = [...document.querySelectorAll('.ltile, .ana-input, .slot, [data-act="ok"], .chip')].map(x => x.getBoundingClientRect());
            return a.bottom <= innerHeight + 1 && t.scrollHeight <= t.clientHeight + 1 && els.every(r => r.left >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= a.top + 1); }""")
        check("9-letter level fits a small screen", ok and typed() == "ВИШИВАНКА", typed())
        tap(page, '[data-nav="home"]')
        tap(page, '[data-mode="play"]')
        tap(page, '[data-activity="pairs"]')
        page.wait_for_selector('[data-nav="start"]')
        open_level("pairs", "m-hard", 49, ".mem")
        tap(page, ".btn.act.hint", 500)
        shot(page, "22-small-pairs-24")
        ok = page.evaluate("""() => { const a = document.querySelector('.actions').getBoundingClientRect();
            return [...document.querySelectorAll('.card')].every(c => { const r = c.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= a.top + 1 && r.top >= 50; }); }""")
        check("24 cards fit a small screen", ok)
        tap(page, '[data-nav="back"]')
        page.wait_for_selector('[data-nav="start"]')
        open_level("pairs", "m-genius", 99, ".mem")
        tap(page, ".btn.act.hint", 500)
        shot(page, "25-small-pairs-30")
        ok = page.evaluate("""() => { const a = document.querySelector('.actions').getBoundingClientRect(); const cards = [...document.querySelectorAll('.card')].map(c => c.getBoundingClientRect());
            return cards.length === 30 && cards.every(r => r.width >= 48 && r.left >= 0 && r.right <= innerWidth && r.bottom <= a.top + 1 && r.top >= 50); }""")
        check("30 cards of the top difficulty fit a small screen", ok)
        tap(page, '[data-nav="back"]')
        page.wait_for_selector('[data-nav="start"]')
        tap(page, '[data-tier="easy"]')
        page.wait_for_selector(".mem")
        solve_pairs()
        page.wait_for_timeout(400)
        shot(page, "24-small-finish")
        ok = page.evaluate("""() => { const r = document.querySelector('.dialog').getBoundingClientRect();
            return r.top >= 0 && r.bottom <= innerHeight && [...document.querySelectorAll('.dialog .btn')].every(b => b.getBoundingClientRect().height >= 64); }""")
        check("finish dialog fits a small screen", ok)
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

        print("G. the real phone: 384x748")
        ctx = browser.new_context(viewport={"width": 384, "height": 748}, device_scale_factor=2.8125, has_touch=True, is_mobile=True, locale="uk-UA", service_workers="block")
        page = new_page(ctx, with_sync=False)
        page.goto(BASE)
        page.wait_for_selector('[data-mode="train"]')
        tap(page, '[data-mode="train"]')
        tap(page, '[data-activity="words"]')
        page.wait_for_selector('[data-nav="start"]')
        whole = """() => { const t = document.querySelector('.ana-top'); const a = document.querySelector('.actions').getBoundingClientRect();
            const title = document.querySelector('.bar .title');
            const els = [...document.querySelectorAll('.ltile, .ana-input, .ana-pic, .chip, .slot, [data-act="ok"]')].map(x => x.getBoundingClientRect());
            return { scroll: t.scrollHeight - t.clientHeight, inside: a.bottom <= innerHeight + 1 && els.every(r => r.left >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= a.top + 1),
                title: title.scrollWidth <= title.clientWidth, tile: document.querySelector('.ltile').getBoundingClientRect().width, slot: document.querySelector('.slot').getBoundingClientRect().width }; }"""
        open_level("words", "words", 12, ".ana")
        letters("РИБ")
        page.wait_for_timeout(150)
        shot(page, "40-phone-level-13")
        m = page.evaluate(whole)
        check("5-letter level fits the phone, title is not cut", m["scroll"] <= 0 and m["inside"] and m["title"] and m["tile"] >= 56, str(m))
        tap(page, '[data-nav="back"]')
        page.wait_for_selector('[data-nav="start"]')
        open_level("words", "words", 26, ".ana")
        letters("КАРТИНА")
        page.wait_for_timeout(150)
        shot(page, "41-phone-level-27")
        m = page.evaluate(whole)
        check("7-letter level fits the phone without scrolling", m["scroll"] <= 0 and m["inside"] and m["title"] and m["tile"] >= 48 and m["slot"] >= 28, str(m))
        tap(page, '[data-nav="back"]')
        page.wait_for_selector('[data-nav="start"]')
        shot(page, "42-phone-levels")
        ok = page.evaluate("""() => { const s = document.querySelector('.screen');
            return document.querySelectorAll('.tier').length === 4 && s.scrollHeight <= s.clientHeight + 1 && [...document.querySelectorAll('.btn.start, .tier')].every(b => b.getBoundingClientRect().bottom <= innerHeight); }""")
        check("four difficulty buttons fit the phone without scrolling", ok)
        tap(page, '[data-tier="genius"]')
        page.wait_for_selector(".ana")
        check("the top difficulty opens an 8-letter level", title() == "Геніальний 1" and page.locator(".ltile").count() == 8, title())
        tap(page, '[data-nav="back"]')
        page.wait_for_selector('[data-nav="start"]')
        open_level("words", "words", 42, ".ana")
        letters("ВИШИВАНКА")
        page.wait_for_timeout(150)
        shot(page, "43-phone-level-9-letters")
        m = page.evaluate(whole)
        font = page.evaluate("() => parseFloat(getComputedStyle(document.querySelector('.slot')).fontSize)")
        check("9-letter level fits the phone, letters in the word stay readable", m["scroll"] <= 0 and m["inside"] and m["title"] and m["tile"] >= 48 and m["slot"] >= 24 and font >= 20, f"{m} font {font}")
        tap(page, '[data-nav="home"]')
        tap(page, '[data-mode="play"]')
        tap(page, '[data-activity="pairs"]')
        page.wait_for_selector('[data-nav="start"]')
        open_level("pairs", "m-genius", 99, ".mem")
        tap(page, ".btn.act.hint", 500)
        shot(page, "44-phone-pairs-30")
        cards = page.evaluate("""() => { const a = document.querySelector('.actions').getBoundingClientRect(); const c = [...document.querySelectorAll('.card')].map(x => x.getBoundingClientRect());
            return { n: c.length, cell: Math.round(c[0].width), fits: c.every(r => r.left >= 0 && r.right <= innerWidth && r.bottom <= a.top + 1 && r.top >= 60),
                faces: new Set([...document.querySelectorAll('.card .front')].map(x => x.textContent)).size }; }""")
        check("30 cards of the top difficulty fit the phone at 64 px or more", cards["n"] == 30 and cards["faces"] == 15 and cards["fits"] and cards["cell"] >= 64, str(cards))
        ctx.close()

        print("H. word voice")
        fake_voice = """Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
            getVoices: () => [{ lang: 'uk-UA', name: 'test' }], speak: () => { window.__spoken = (window.__spoken || 0) + 1; },
            cancel() {}, addEventListener() {}, speaking: false, pending: false } });
            window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };"""
        say = "async () => { const fx = await import('/js/core/platform.js'); return [fx.speak('кіт', 'uk-UA'), window.__spoken || 0]; }"
        ctx = browser.new_context(**phone, service_workers="block")
        page = new_page(ctx, with_sync=False)
        page.add_init_script(fake_voice)
        page.goto(BASE)
        page.wait_for_selector('[data-mode="train"]')
        check("a phone reads the word aloud", page.evaluate(say) == [True, 1])
        ctx.close()
        ctx = browser.new_context(viewport={"width": 1280, "height": 800}, locale="uk-UA", service_workers="block")
        page = new_page(ctx, with_sync=False)
        page.add_init_script(fake_voice)
        page.goto(BASE)
        page.wait_for_selector('[data-mode="train"]')
        check("a computer reads the word aloud", page.evaluate(say) == [True, 1])
        ctx.close()

        print("I. difficulty buttons, replay and praise (tiny content)")
        ctx = browser.new_context(**phone, service_workers="block")
        page = new_page(ctx, with_sync=False)
        tiny = {"schema": 1, "version": "tiny", "title": "T", "modes": [{"id": "play", "title": "Ігри", "icon": "x"}],
                "activities": [{"id": "pairs", "mode": "play", "engine": "memory", "title": "Пари", "packs": ["packs/t-easy.json", "packs/t-mid.json"]}]}
        t_easy = {"id": "t-easy", "title": "E", "tier": "easy", "cards": ["1", "2", "3"], "levels": [{"id": "e1", "pairs": 2}, {"id": "e2", "pairs": 2}]}
        t_mid = {"id": "t-mid", "title": "M", "tier": "mid", "cards": ["1", "2", "3", "4"], "levels": [{"id": "m1", "pairs": 3}]}
        page.route("**/content/manifest.json", lambda r: r.fulfill(content_type="application/json", body=json.dumps(tiny)))
        page.route("**/packs/t-easy.json", lambda r: r.fulfill(content_type="application/json", body=json.dumps(t_easy)))
        page.route("**/packs/t-mid.json", lambda r: r.fulfill(content_type="application/json", body=json.dumps(t_mid)))
        page.goto(BASE)
        page.wait_for_selector('[data-mode="play"]')
        tap(page, '[data-mode="play"]')
        tap(page, '[data-activity="pairs"]')
        page.wait_for_selector('[data-nav="start"]')
        check("only difficulties that have levels are shown", tiers() == [["easy", "4 картки"], ["mid", "6 карток"]], str(tiers()))

        def dialog():
            return page.locator(".dialog").inner_text()

        tap(page, '[data-nav="start"]')
        page.wait_for_selector(".mem")
        solve_pairs()
        check("praise names what went well", "Усі пари з першої спроби!" in page.locator(".dialog .fact").inner_text() and "Перший рівень сьогодні" in dialog(), dialog())
        first_title = page.locator(".dialog h2").inner_text()
        tap(page, '[data-nav="next"]')
        page.wait_for_selector(".mem")
        check("next goes on inside the same difficulty", title() == "Легкий 2", title())
        solve_pairs()
        page.wait_for_timeout(400)
        d = dialog()
        check("finishing a difficulty says so and points to the next one", "Усі легкі рівні пройдено!" in d and "Далі — «Середній»" in d, d)
        check("the same praise is not repeated twice in a row", page.locator(".dialog .fact").count() == 0 and "Ходів: 2" in d and "другий рівень" in d, d)
        shot(page, "30-tier-finished")
        tap(page, '[data-nav="next"]')
        page.wait_for_selector(".mem")
        check("next after a finished difficulty opens the following one", title() == "Середній 1" and page.locator(".card").count() == 6, title())
        solve_pairs()
        d = dialog()
        check("everything finished: no next level, the home button stays", "Усе пройдено!" in d and page.locator('.dialog [data-nav="next"]').count() == 0 and page.locator('.dialog [data-nav="main"]').count() == 1, d)
        page.go_back()
        page.wait_for_selector('[data-nav="start"]')
        done_subs = page.evaluate("() => [...document.querySelectorAll('.tier.all-done .sub')].map(x => x.textContent)")
        check("finished difficulties are dimmed and say so", done_subs == ["усі пройдено", "усі пройдено"] and page.locator(".tier .done-mark").count() == 2, str(done_subs))
        shot(page, "31-all-done")

        tap(page, '[data-tier="easy"]')
        page.wait_for_selector(".overlay")
        d = dialog()
        check("finished difficulty asks before replaying", "Усі легкі рівні пройдено" in d and "Пройти їх ще раз?" in d and page.locator(".mem").count() == 0, d)
        shot(page, "32-replay-question")
        tap(page, '[data-nav="no"]')
        check("answer No just closes the question", page.locator(".overlay").count() == 0 and page.locator('[data-nav="start"]').count() == 1)
        tap(page, '[data-tier="easy"]')
        tap(page, '[data-nav="yes"]')
        page.wait_for_selector(".mem")
        check("answer Yes replays from the first level", title() == "Легкий 1", title())
        solve_pairs()
        check("replay goes on to the next level of the difficulty", page.locator('.dialog [data-nav="next"]').count() == 1)
        page.go_back()
        page.wait_for_selector('[data-nav="start"]')
        tap(page, '[data-tier="easy"]')
        tap(page, '[data-nav="yes"]')
        page.wait_for_selector(".mem")
        check("replay resumes where it stopped", title() == "Легкий 2", title())
        page.go_back()
        page.wait_for_selector('[data-nav="start"]')
        tap(page, '[data-nav="start"]')
        page.wait_for_selector(".overlay")
        check("start asks before replaying when everything is finished", "Усі рівні пройдено" in dialog() and "Пройти їх ще раз?" in dialog())
        tap(page, '[data-nav="yes"]')
        page.wait_for_selector(".mem")
        check("replay of everything starts with the least played level", title() == "Легкий 2", title())
        check("test hooks are off in the real config", "testHooks" not in open(f"{ROOT}/config.js", encoding="utf-8").read())
        ctx.close()

        print("J. private profile: link, roles, two-way sync")
        CLOUD.clear()
        API_CALLS.clear()
        toast = lambda pg: pg.locator(".toast").inner_text() if pg.locator(".toast").count() else ""
        access = lambda pg: pg.evaluate("() => localStorage.getItem('nice-age.access') || ''")
        ctx = browser.new_context(**phone, service_workers="block")
        page = new_page(ctx, seed=False)
        page.goto(BASE)
        page.wait_for_selector('[data-mode="play"]')
        open_level("pairs", "m-easy", 0, ".mem")
        solve_pairs()
        page.wait_for_timeout(2500)
        mine = len(events(page))
        check("no link: the app works and nothing is sent or read", mine >= 3 and not API_CALLS and not access(page), f"events={mine} calls={API_CALLS[:3]}")
        page.goto("about:blank")
        page.goto(BASE + "#k=key-mama-1")
        page.wait_for_selector(".toast")
        page.wait_for_timeout(600)
        local = events(page)
        check("the link connects the profile and leaves the address clean", "Профіль підключено" in toast(page) and "#" not in page.url and '"owner"' in access(page), f"{toast(page)} {page.url}")
        check("the device moves its own history to the profile", len(local) >= mine and len(CLOUD) == len(local) and all(e["synced"] == 1 for e in local), f"cloud={len(CLOUD)} local={len(local)}")
        page.goto(BASE)
        page.wait_for_selector('[data-mode="play"]')
        page.wait_for_timeout(2500)
        check("after a restart the profile stays connected and new events are sent", '"owner"' in access(page) and len(CLOUD) > len(local), f"cloud={len(CLOUD)}")

        ctx2 = browser.new_context(**phone, service_workers="block")
        page2 = new_page(ctx2, seed=False)
        page2.goto(BASE + "#k=key-family-1")
        page2.wait_for_selector(".toast")
        page2.wait_for_timeout(600)
        seen = len(events(page2))
        check("a family device sees the owner's state", "Профіль підключено" in toast(page2) and seen == len(CLOUD) and "перегляд" in page2.locator('[data-nav="version"]').inner_text(), f"seen={seen} cloud={len(CLOUD)}")
        mark = len(API_CALLS)
        tap(page2, '[data-mode="play"]')
        tap(page2, '[data-activity="pairs"]')
        page2.wait_for_selector('[data-nav="start"]')
        tap(page2, '[data-nav="start"]')
        page2.wait_for_selector(".mem")
        check("the family device starts from the owner's progress", page2.locator(".bar .title").inner_text() == "Легкий 2", page2.locator(".bar .title").inner_text())
        before = len(CLOUD)
        page2.go_back()
        page2.wait_for_timeout(2500)
        own = [e for e in events(page2) if e.get("local")]
        check("what a family device does stays on that device", len(CLOUD) == before and len(own) > 0 and not any(f == "push_events" for f, _, _ in API_CALLS[mark:]), f"cloud={len(CLOUD)} before={before} own={len(own)} calls={[f for f, _, _ in API_CALLS[mark:]]}")

        open_level("pairs", "m-easy", 1, ".mem")
        solve_pairs()
        page.wait_for_timeout(2500)
        grown = len(CLOUD)
        page2.goto(BASE)
        page2.wait_for_selector('[data-mode="play"]')
        page2.wait_for_timeout(1500)
        got = [e for e in events(page2) if not e.get("local")]
        check("new events of the owner reach the family device on the next start", grown > before and len(got) == grown, f"cloud={grown} got={len(got)}")
        ctx2.close()

        ctx3 = browser.new_context(**phone, service_workers="block")
        page3 = new_page(ctx3, seed=False)
        page3.goto(BASE + "#k=wrong-key-000")
        page3.wait_for_selector(".toast")
        bad = toast(page3)
        page3.goto("about:blank")
        page3.goto(BASE + "#k=key-bound-1")
        page3.wait_for_selector(".toast")
        check("a wrong link or a link of another device connects nothing", "не підходить" in bad and "не підходить" in toast(page3) and not access(page3), f"{bad} | {toast(page3)}")
        ctx3.close()

        ctx4 = browser.new_context(**phone, service_workers="block")
        page4 = new_page(ctx4, seed=False)
        page4.goto(BASE)
        page4.wait_for_selector('[data-mode="play"]')
        page4.wait_for_timeout(600)
        device = page4.evaluate("() => localStorage.getItem('nice-age.device')")
        mark = len(API_CALLS)
        page4.goto(BASE)
        page4.wait_for_selector('[data-mode="play"]')
        page4.wait_for_timeout(1500)
        asked = [f for f, _, _ in API_CALLS[mark:]]
        check("an old device without a profile only asks whether one waits for it", asked == ["claim_profile"] and not access(page4), str(asked))
        CLAIMS[device] = "key-test-1"
        page4.goto(BASE)
        page4.wait_for_selector('[data-mode="play"]')
        page4.wait_for_timeout(2500)
        moved = [r for r in CLOUD.values() if r["device_id"] == device and r["profile_id"] == "p-test"]
        check("a waiting profile is joined silently and gets the device history", '"owner"' in access(page4) and not toast(page4) and len(moved) == len(events(page4)) > 2, f"moved={len(moved)} toast={toast(page4)}")
        ctx4.close()

        page.goto(BASE)
        page.wait_for_selector('[data-nav="version"]')
        for _ in range(5):
            page.locator('[data-nav="version"]').tap()
            page.wait_for_timeout(60)
        page.wait_for_selector(".admin")
        shot(page, "50-admin-profile")
        row = page.evaluate("() => [...document.querySelectorAll('.admin .kv tr')].map(r => r.innerText.replace(/\\s+/g, ' ')).find(t => t.startsWith('Профіль'))")
        tap(page, '[data-act="leave"]', 300)
        tap(page, '[data-act="leave"]', 800)
        left = len(CLOUD)
        page.goto(BASE)
        page.wait_for_selector('[data-mode="play"]')
        page.wait_for_timeout(2500)
        check("the hidden screen shows the profile and disconnects it in two taps", row == "Профіль мама" and not access(page) and len(CLOUD) == left, f"{row} cloud={len(CLOUD)} left={left}")
        ctx.close()

        print("K. italian: one course")
        clock = "(() => { let shift = 0; try { shift = Number(localStorage.getItem('test.shift') || 0); } catch (e) {} if (!shift) return; const Real = Date; window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + shift); } static now() { return Real.now() + shift; } }; })();"
        it_voice = """Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
            getVoices: () => [{ lang: 'it-IT', name: 'test' }], speak: (u) => { (window.__said = window.__said || []).push(u.text); },
            cancel() {}, addEventListener() {}, speaking: false, pending: false } });
            window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };"""
        fits = """() => { const q = document.querySelector('.quiz'); const s = document.querySelector('.quiz-show'); const c = document.querySelector('.quiz-card');
            return q.scrollHeight <= q.clientHeight + 1 && s.scrollWidth <= c.clientWidth && [...q.querySelectorAll('.btn')].every((b) => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().height >= 64); }"""
        where = "() => { const q = document.querySelector('.quiz'); return [q.dataset.card, q.dataset.step]; }"
        text = "(sel) => { const e = document.querySelector(sel); return e ? e.textContent : null; }"
        today = "() => { const d = new Date(); const p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; }"

        def open_course():
            page.goto(BASE)
            page.wait_for_selector('[data-mode="train"]')
            tap(page, '[data-mode="train"]')
            tap(page, '[data-activity="italian"]')
            page.wait_for_selector('[data-nav="start"]')

        def course():
            return page.evaluate("() => ({ lesson: document.querySelector('[data-course=lesson]').textContent, known: document.querySelector('[data-course=known]').textContent, learning: document.querySelector('[data-course=learning]').textContent, rest: !!document.querySelector('[data-course=rest]'), tiers: document.querySelectorAll('.tier').length })")

        def lesson(watch=None):
            seen = []
            while True:
                card, step = page.evaluate(where)
                before = page.evaluate(fits)
                note = watch(card, step, "before") if watch else None
                if step != "intro":
                    tap(page, '.quiz-opt[data-opt="right"]', 200)
                    if watch:
                        watch(card, step, "after")
                seen.append((card, step, before and page.evaluate(fits)))
                last = page.locator('[data-act="next"]').inner_text().strip() == "Готово"
                tap(page, '[data-act="next"]', 200)
                if last:
                    page.wait_for_selector(".overlay")
                    return seen

        def seed(rows):
            page.evaluate("""(rows) => new Promise((res) => {
                const p = (x) => String(x).padStart(2, '0');
                const day = (back) => { const d = new Date(Date.now() - back * 86400000); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
                const r = indexedDB.open('nice-age');
                r.onsuccess = () => {
                    const tx = r.result.transaction('events', 'readwrite');
                    rows.forEach(([type, back, payload], i) => tx.objectStore('events').put({
                        id: `seed-${i}`, v: 1, device_id: 'seed', session_id: 'seed', seq: i + 1, synced: 1, type,
                        ts: new Date(Date.now() - back * 86400000 - 3600000 + i * 1000).toISOString(),
                        payload: { activity: 'italian', pack: 'it-course', day: day(back), ...payload } }));
                    tx.oncomplete = () => res(true);
                };
            })""", rows)

        def learned(card, steps):
            ladder = {"hint": [], "mean": ["hint"], "back": ["hint", "mean"]}[steps]
            days = {0: [1], 1: [8, 7, 5, 1], 2: [16, 15, 13, 9, 8, 7, 5, 1]}[len(ladder)]
            names = (["hint"] * 4 + ["mean"] * 4)[:len(days)] if ladder else ["hint"]
            return [["quiz_answer", back, {"card": card, "step": names[i], "ok": True, "first": True, "lesson": 1}] for i, back in enumerate(days)]

        ctx = browser.new_context(**phone, service_workers="block")
        ctx.add_init_script(clock)
        page = new_page(ctx, with_sync=False)
        open_course()
        shot(page, "60-italian-course")
        check("the italian activity is one course: a start button and no groups", course() == {"lesson": "Урок 1", "known": "0", "learning": "0", "rest": False, "tiers": 0}, str(course()))
        tap(page, '[data-nav="start"]')
        page.wait_for_selector(".quiz")
        intro = [title(), page.evaluate(where), page.evaluate(text, ".quiz-new"), page.evaluate(text, ".quiz-show"), page.evaluate(text, ".quiz-read"), page.locator(".quiz-opt").count(), page.evaluate(fits)]
        check("a new card is shown first, without a question", intro == ["Урок 1", ["l-a", "intro"], "Нове", "A", "читається: а", 0, True], str(intro))
        shot(page, "61-italian-new")
        tap(page, '[data-act="next"]', 250)
        asked = [page.evaluate(where), page.evaluate(text, ".quiz-ask"), page.locator(".quiz-opt").count(), page.evaluate(fits)]
        check("then the same card is asked with three big answers", asked == [["l-a", "sound"], "Як читається ця буква?", 3, True], str(asked))
        shot(page, "62-italian-letter")
        tap(page, '.quiz-opt[data-opt="wrong"]', 250)
        check("a wrong answer is soft: the lesson goes on", page.locator(".quiz-opt.miss").count() == 1 and page.locator(".quiz-opt").count() == 3 and page.locator('[data-act="next"]').count() == 0)
        tap(page, '.quiz-opt[data-opt="right"]', 250)
        check("the right answer shows a note and the next button", page.locator(".quiz-opt").count() == 1 and "Так!" in page.locator(".quiz-note").inner_text() and page.evaluate(fits), page.locator(".quiz-note").inner_text())
        shot(page, "63-italian-answered")
        tap(page, '[data-act="next"]', 250)
        first = lesson()
        ev = [e for e in events(page) if e["payload"].get("activity") == "italian"]
        met = [e["payload"]["card"] for e in ev if e["type"] == "card_new"]
        firsts = [e for e in ev if e["type"] == "quiz_answer" and e["payload"]["first"]]
        done = [e["payload"] for e in ev if e["type"] == "level_complete"]
        check("the first lesson teaches four cards in eight questions and is logged",
              sorted(met) == ["l-a", "l-e", "l-i", "l-o"] and len(firsts) == 8 and sum(1 for e in firsts if not e["payload"]["ok"]) == 1 and len(done) == 1
              and [done[0].get(k) for k in ("level", "lesson", "items", "mistakes", "fresh")] == ["u1", 1, 8, 1, 4] and done[0].get("day") == page.evaluate(today) and all(ok for _, _, ok in first),
              f"met={met} firsts={len(firsts)} done={done}")
        tap(page, '[data-nav="next"]')
        page.wait_for_selector(".quiz")
        name = title()
        second = lesson()
        modes = [e["payload"]["mode"] for e in events(page) if e["type"] == "quiz_answer" and e["payload"].get("lesson") == 2]
        check("next starts lesson 2 with two more cards and the old ones again", name == "Урок 2" and [c for c, s, _ in second if s == "intro"] == ["l-u", "l-m"] and sorted(modes) == ["extra"] * 4 + ["new"] * 4, f"{name} {second} {modes}")
        open_course()
        state = course()
        tap(page, '[data-nav="start"]')
        page.wait_for_selector(".quiz")
        third = lesson()
        shot(page, "64-italian-done")
        check("after the day's new cards the course says so and still gives a full lesson",
              state == {"lesson": "Урок 3", "known": "0", "learning": "6", "rest": True, "tiers": 0} and len(third) == 8 and all(s == "sound" for _, s, _ in third), f"{state} {third}")
        page.evaluate("() => localStorage.setItem('test.shift', String(86400000))")
        open_course()
        state = course()
        word = {}

        def see_word(card, step, when):
            if card == "w-mamma" and when == "before":
                word[step] = [page.evaluate(text, ".quiz-show"), page.evaluate(text, ".quiz-read"), page.evaluate(text, ".quiz-note.mean") if step == "intro" else page.evaluate(text, ".quiz-ask")]
                if step == "hint" and "shot" not in word:
                    word["shot"] = True
                    shot(page, "65-italian-word")

        tap(page, '[data-nav="start"]')
        page.wait_for_selector(".quiz")
        fourth = lesson(see_word)
        word.pop("shot", None)
        modes = [e["payload"]["mode"] for e in events(page) if e["type"] == "quiz_answer" and e["payload"].get("lesson") == 4]
        check("next day the cards come back before a new one", state["rest"] is False and state["lesson"] == "Урок 4" and sorted(modes) == ["due"] * 6 + ["new"] * 2, f"{state} {modes}")
        check("a new word shows its reading and meaning, then asks for the meaning",
              word == {"intro": ["MAMMA", "читається: мамма", "👩 мама"], "hint": ["MAMMA", "читається: мамма", "Що це означає?"]} and all(ok for _, _, ok in fourth), str(word))
        ctx.close()

        ctx = browser.new_context(**phone, service_workers="block")
        page = new_page(ctx, with_sync=False)
        page.goto(BASE)
        page.wait_for_selector('[data-mode="train"]')
        seed(learned("w-mamma", "mean") + learned("w-otto", "back") + learned("w-nonna", "hint"))
        open_course()
        tap(page, '[data-nav="start"]')
        page.wait_for_selector(".quiz")
        steps = {}

        def see_steps(card, step, when):
            if card == "w-mamma" and step == "mean":
                steps[f"mean {when}"] = page.evaluate(text, ".quiz-read")
            if card == "w-otto" and step == "back":
                steps[f"back {when}"] = [page.evaluate(text, ".quiz-show"), page.evaluate(text, ".quiz-read"), page.evaluate(text, ".quiz-ask")]
                if when == "before":
                    steps["options"] = page.evaluate("() => [...document.querySelectorAll('.quiz-opt')].every((b) => /^[A-ZÀÈÉÌÒÙ]+$/.test(b.textContent))")
                    shot(page, "66-italian-back")
                else:
                    steps["note"] = page.evaluate(text, ".quiz-note")

        ladder = lesson(see_steps)
        check("later the word loses its reading hint",
              steps.get("mean before") == "" and steps.get("mean after") == "читається: мамма", str(steps))
        check("and then it is picked by its meaning among italian words",
              steps.get("back before") == ["8️⃣", "вісім", "Як це італійською?"] and steps.get("options") is True and steps.get("back after") == ["8️⃣", "читається: отто", "Як це італійською?"]
              and steps.get("note") == "Так! «вісім» — це OTTO." and all(ok for _, _, ok in ladder), f"{steps} {ladder}")
        ctx.close()

        ctx = browser.new_context(viewport={"width": 360, "height": 640}, device_scale_factor=2, has_touch=True, is_mobile=True, locale="uk-UA", service_workers="block")
        page = new_page(ctx, with_sync=False)
        page.goto(BASE)
        page.wait_for_selector('[data-mode="train"]')
        seed(learned("w-supermercato", "hint") + learned("w-buongiorno", "hint") + learned("w-cappuccino", "mean") + learned("w-arrivederci", "back") + learned("w-buonanotte", "back") + learned("w-piacere", "mean"))
        open_course()
        tap(page, '[data-nav="start"]')
        page.wait_for_selector(".quiz")
        plain = {}

        def see_plain(card, step, when):
            if card == "w-arrivederci" and when == "before":
                plain["text"] = page.evaluate(text, ".quiz-show.plain")
                shot(page, "67-italian-small")

        small = lesson(see_plain)
        check("long words and meanings fit a 360x640 screen before and after the answer",
              plain.get("text") == "до побачення" and len(small) >= 8 and all(ok for _, _, ok in small), f"{plain} {[s for s in small if not s[2]]}")
        ctx.close()

        ctx = browser.new_context(**phone, service_workers="block")
        page = new_page(ctx, with_sync=False)
        page.add_init_script(it_voice)
        page.goto(BASE)
        page.wait_for_selector('[data-mode="train"]')
        seed([["level_complete", 9 - i, {"level": f"u{i + 1}", "lesson": i + 1}] for i in range(9)])
        open_course()
        tap(page, '[data-nav="start"]')
        page.wait_for_selector(".quiz")
        page.wait_for_timeout(500)
        early = page.evaluate("() => (window.__said || []).slice()")
        page.wait_for_timeout(1300)
        heard = page.evaluate("() => (window.__said || []).slice()")
        tap(page, '[data-act="say"]', 1500)
        voice = [title(), early, heard, page.evaluate("() => (window.__said || []).length"), page.evaluate(fits)]
        check("with an italian voice a letter is named, then after a pause comes its word", voice == ["Урок 10", ["a"], ["a", "amore"], 4, True], str(voice))
        lesson()
        checks_ev = [e["payload"] for e in events(page) if e["type"] == "course_check"]
        check("every tenth lesson checks the pace", len(checks_ev) == 1 and [checks_ev[0].get(k) for k in ("lesson", "right", "total", "from", "to")] == [10, 8, 8, 2, 3], str(checks_ev))
        tap(page, '[data-nav="main"]')
        page.wait_for_selector('[data-nav="version"]')
        for _ in range(5):
            page.locator('[data-nav="version"]').tap()
            page.wait_for_timeout(60)
        page.wait_for_selector(".admin")
        summary = page.evaluate("() => document.querySelector('[data-course-sum=italian]').innerText.replace(/\\s+/g, ' ')")
        page.evaluate("() => document.querySelector('[data-course-sum=italian]').scrollIntoView()")
        shot(page, "68-italian-summary")
        check("the hidden screen sums the course up",
              all(part in summary for part in ["Уроків пройдено 10", "Карток вивчено 0 із 211", "Карток у роботі 4", "останні 10 уроків 100 %", "Нових карток за урок 3", "Перевірки темпу", "10 100 % 2 → 3"]), summary)
        ctx.close()
        print("L. shopping: a list from the family device")
        CLOUD.clear()
        real_phone = dict(viewport={"width": 384, "height": 748}, device_scale_factor=2, has_touch=True, is_mobile=True, locale="uk-UA")
        as_family = "try { if (!localStorage.getItem('nice-age.access')) localStorage.setItem('nice-age.access', JSON.stringify({ key: 'key-family-1', role: 'family', label: 'family' })); } catch (e) {}"
        as_test = "try { if (!localStorage.getItem('nice-age.access')) localStorage.setItem('nice-age.access', JSON.stringify({ key: 'key-test-1', role: 'owner', label: 'test' })); } catch (e) {}"
        home_fits = "() => { const m = document.querySelector('main.screen'); return m.scrollHeight <= m.clientHeight + 1; }"
        shop_events = lambda role=None: sorted(e["type"] for e in CLOUD.values() if e["type"].startswith("shop_") and (role is None or e["role"] == role))

        def home(pg):
            pg.goto(BASE)
            pg.wait_for_selector('[data-mode="train"]')
            pg.wait_for_timeout(700)

        def rows(pg):
            return pg.evaluate("() => [...document.querySelectorAll('.shop-row')].map((r) => [r.querySelector('.shop-name').textContent, (r.querySelector('.shop-it') || {}).textContent || '', r.classList.contains('done')])")

        def lines(pg):
            return pg.evaluate("() => [...document.querySelectorAll('.shop-line')].map((r) => [r.querySelector('.shop-line-name').textContent, r.classList.contains('done')])")

        def wait_for(pg, js, ms=9000):
            try:
                pg.wait_for_function(js, timeout=ms)
                return True
            except Exception:
                return False

        mom_ctx = browser.new_context(**real_phone, service_workers="block")
        mom = new_page(mom_ctx)
        home(mom)
        look_tile = mom.locator('[data-nav="shop"] .sub').inner_text() if mom.locator('[data-nav="shop"]').count() else ""
        check("mom's home screen always has the shopping tile, without a list it offers to look",
              look_tile == "Подивитись список" and mom.locator(".modes").count() == 0 and mom.locator(".lead").inner_text() == "Що робимо сьогодні?" and mom.evaluate(home_fits), look_tile)
        tap(mom, '[data-nav="shop"]')
        mom.wait_for_selector('[data-shop="empty"]')
        nothing = [mom.locator(".shop-empty .lead").inner_text(), mom.locator('[data-shop="fetch"]').inner_text(), mom.locator("input").count()]
        shot(mom, "69-shop-mom-empty")

        fam_ctx = browser.new_context(**real_phone, service_workers="block")
        fam = new_page(fam_ctx, seed=False)
        fam.add_init_script(as_family)
        home(fam)
        check("a family device has the view and edit switch and starts in view", fam.locator('[data-modes="view"]').count() == 1 and fam.locator('[data-nav="shop"] .sub').inner_text() == "Подивитись список" and fam.evaluate(home_fits))
        tap(fam, '[data-mode-set="edit"]')
        sub = fam.locator('[data-nav="shop"] .sub').inner_text() if fam.locator('[data-nav="shop"]').count() else ""
        sub += " |" + fam.locator('[data-nav="version"]').inner_text().split("·")[-1]
        check("in edit mode the shopping tile offers a new list", fam.locator('[data-modes="edit"]').count() == 1 and sub == "Новий список | змінюю" and fam.evaluate(home_fits), sub)
        shot(fam, "70-shop-family-home")
        tap(fam, '[data-nav="shop"]')
        fam.wait_for_selector('[data-shop-mode="edit"]')
        blank = [fam.locator("[data-store]").count(), fam.locator('[data-shop="send"]').is_disabled()]
        tap(fam, '[data-store="conad"]', 150)
        fam.locator('[data-shop="input"]').fill("мо")
        fam.wait_for_timeout(150)
        hints = fam.evaluate("() => [...document.querySelectorAll('[data-hint]')].map((b) => b.dataset.hint)")
        shot(fam, "71-shop-new-list")
        tap(fam, '[data-hint="Молоко"]', 150)
        fam.locator('[data-shop="input"]').fill("хліб")
        fam.locator('[data-shop="input"]').press("Enter")
        fam.locator('[data-shop="input"]').fill("свічки")
        tap(fam, '[data-shop="add"]', 150)
        draft = lines(fam)
        check("the family device builds a list from the dictionary and from typed words",
              blank == [4, True] and hints[0] == "Молоко" and "Морква" in hints and draft == [["Молоко", False], ["Хліб", False], ["Свічки", False]] and not fam.locator('[data-shop="send"]').is_disabled(), f"{blank} {hints} {draft}")
        tap(fam, '[data-shop="send"]', 1500)
        sent = [e for e in CLOUD.values() if e["type"] == "shop_list_sent"]
        check("sending the list writes it to mom's profile from the family key",
              len(sent) == 1 and sent[0]["role"] == "family" and sent[0]["profile_id"] == "p-mama" and [i["name"] for i in sent[0]["payload"]["items"]] == ["Молоко", "Хліб", "Свічки"]
              and fam.locator('[data-shop="count"]').inner_text() == "куплено 0 із 3", str([(e["role"], e["profile_id"]) for e in sent]))

        tap(mom, '[data-shop="fetch"]', 900)
        got = [len(rows(mom)), mom.locator(".toast").inner_text() if mom.locator(".toast").count() else ""]
        check("on the empty list screen mom can ask for the list herself", nothing == ["Списку поки немає", "Отримати список", 0] and got[0] == 3 and got[1] in ("Список отримано", "Нового немає"), f"{nothing} {got}")
        home(mom)
        tile_text = mom.locator('[data-nav="shop"]').inner_text().replace("\n", " | ") if mom.locator('[data-nav="shop"]').count() else ""
        sizes = mom.evaluate("() => [...document.querySelectorAll('main .tile')].map((t) => Math.round(t.getBoundingClientRect().height))")
        check("mom's home screen gets the shopping tile and still fits 384x748", "Покупки" in tile_text and "Conad · 3 товари" in tile_text and mom.evaluate(home_fits) and len(sizes) == 3 and min(sizes) >= 92, f"{tile_text} {sizes}")
        shot(mom, "72-shop-mom-home")
        tap(mom, '[data-nav="shop"]')
        mom.wait_for_selector('[data-shop-mode="view"]')
        look = mom.evaluate("""() => ({ rows: [...document.querySelectorAll('.shop-row')].map((r) => Math.round(r.getBoundingClientRect().height)),
            small: Math.min(...[...document.querySelectorAll('.shop-row span, .shop-head span')].filter((e) => e.children.length === 0 && e.textContent.trim()).map((e) => parseFloat(getComputedStyle(e).fontSize))),
            inputs: document.querySelectorAll('input, textarea').length, wide: document.querySelector('main.screen').scrollWidth <= document.querySelector('main.screen').clientWidth })""")
        check("mom's list has big rows with the italian name and nothing to type",
              rows(mom) == [["Молоко", "LATTE · латте", False], ["Хліб", "PANE · пане", False], ["Свічки", "", False]] and min(look["rows"]) >= 64 and look["small"] >= 20 and look["inputs"] == 0 and look["wide"]
              and mom.locator(".modes").count() == 0, f"{rows(mom)} {look}")
        tap(mom, '.shop-row[data-item]', 300)
        state = [rows(mom)[0], mom.locator('[data-shop="count"]').inner_text()]
        shot(mom, "73-shop-mom-list")
        check("a tap marks the item as bought and the row stays in place", state == [["Молоко", "LATTE · латте", True], "куплено 1 із 3"], str(state))
        seen = wait_for(fam, "() => document.querySelectorAll('.shop-line.done').length === 1")
        when = fam.locator(".shop-when").inner_text() if seen else ""
        check("the family device sees mom's mark by itself", seen and when.startswith("✓ ") and shop_events("owner") == ["shop_item_toggled"] and fam.locator('[data-shop="count"]').inner_text() == "куплено 1 із 3", f"{seen} {when} {shop_events()}")
        shot(fam, "74-shop-family-list")

        fam.locator('[data-shop="input"]').fill("сир")
        fam.locator('[data-shop="input"]').press("Enter")
        fam.locator('.shop-line:has-text("Свічки") .shop-x').tap()
        fam.locator('.shop-line:has-text("Хліб") .shop-line-main').tap()
        changed = wait_for(mom, "() => { const r = [...document.querySelectorAll('.shop-row')].map((x) => x.querySelector('.shop-name').textContent + (x.classList.contains('done') ? '+' : '')); return r.join(',') === 'Молоко+,Хліб+,Сир'; }")
        check("products added, removed and marked on the family device reach mom's open list", changed and mom.locator('[data-shop="count"]').inner_text() == "куплено 2 із 3", str(rows(mom)))

        tap(fam, '[data-shop="close"]', 200)
        asks = fam.locator('[data-shop="close"]').inner_text()
        tap(fam, '[data-shop="close"]', 300)
        empty = wait_for(mom, "() => !!document.querySelector('[data-shop=empty]')")
        check("closing the list takes two taps and clears it at mom's", asks == "Точно? Список зникне у мами" and empty and fam.locator("[data-store]").count() == 4, f"{asks} {empty}")
        tap(mom, '[data-nav="main"]', 600)
        check("after that mom's tile offers to look for a list again", mom.locator('[data-mode="train"]').count() == 1 and mom.locator('[data-nav="shop"] .sub').inner_text() == "Подивитись список")

        fam.locator('[data-shop="input"]').fill("молоко")
        fam.locator('[data-shop="input"]').press("Enter")
        tap(fam, '[data-shop="send"]', 1200)
        before = len(CLOUD)
        tap(fam, '[data-mode-set="view"]')
        fam.wait_for_selector('[data-shop-mode="view"]')
        tap(fam, '.shop-row[data-item]', 1500)
        in_view = [rows(fam), fam.locator("input").count(), len(CLOUD) == before]
        tap(fam, '[data-mode-set="edit"]')
        fam.wait_for_selector('[data-shop-mode="edit"]')
        in_edit = lines(fam)
        check("in view mode the family device shows mom's list and its taps go nowhere",
              in_view == [[["Молоко", "LATTE · латте", True]], 0, True] and in_edit == [["Молоко", False]], f"{in_view} {in_edit}")
        fam_device = fam.evaluate("() => localStorage.getItem('nice-age.device')")
        local_types = sorted({e["type"] for e in events(fam) if e.get("local")})
        sent_types = sorted({e["type"] for e in CLOUD.values() if e["device_id"] == fam_device})
        check("only shopping events leave the family device", "app_open" in local_types and "shop_item_toggled" in local_types and sent_types and all(t.startswith("shop_") for t in sent_types), f"local={local_types} sent={sent_types}")
        mom_ctx.close()
        fam_ctx.close()

        ctx = browser.new_context(viewport={"width": 360, "height": 640}, device_scale_factor=2, has_touch=True, is_mobile=True, locale="uk-UA", service_workers="block")
        page = new_page(ctx, seed=False)
        page.add_init_script(as_test)
        home(page)
        start = [page.locator('[data-modes="view"]').count(), page.locator('[data-nav="shop"]').count()]
        tap(page, '[data-mode-set="edit"]')
        tap(page, '[data-nav="shop"]')
        page.wait_for_selector('[data-shop-mode="edit"]')
        tap(page, '[data-store="any"]', 150)
        page.locator('[data-shop="input"]').fill("пакети")
        page.wait_for_timeout(150)
        tap(page, '[data-hint="Пакети для сміття"]', 150)
        page.locator('[data-shop="input"]').fill("олія")
        page.wait_for_timeout(150)
        tap(page, '[data-hint="Олія соняшникова"]', 150)
        tap(page, '[data-shop="send"]', 500)
        tap(page, '[data-mode-set="view"]')
        page.wait_for_selector('[data-shop-mode="view"]')
        small = page.evaluate("""() => { const m = document.querySelector('main.screen'); return { wide: m.scrollWidth <= m.clientWidth,
            rows: [...document.querySelectorAll('.shop-row')].map((r) => [r.querySelector('.shop-name').textContent, Math.round(r.getBoundingClientRect().height), r.scrollWidth <= r.clientWidth + 1]) }; }""")
        shot(page, "75-shop-small")
        tap(page, '[data-nav="back"]', 600)
        fits_home = page.evaluate(home_fits)
        shot(page, "76-shop-small-home")
        check("the test profile can try both sides, and long names fit a 360x640 screen",
              start == [1, 1] and small["wide"] and [r[0] for r in small["rows"]] == ["Пакети для сміття", "Олія соняшникова"] and all(r[1] >= 64 and r[2] for r in small["rows"]) and fits_home, f"{start} {small} home={fits_home}")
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
