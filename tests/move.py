"""Browser test for moving and resizing a hung artwork (SPEC.md Phase 6), local-only mode.

Same setup and arguments as smoke.py:
    npm run serve &
    python3 tests/move.py http://localhost:8080/
Runs on a phone-sized touch screen: long presses are real touch events (through the Chrome
DevTools protocol), so the 550 ms long-press timer of controls.js is what opens the menu.
Screenshots land in tests/out/move_*.png. Exits non-zero on any failed check or console error.
The viewer side (no move option for a viewer) is checked in viewer.py, which signs in as one.
"""
import asyncio, os, sys, json, math
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
TARGET = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080/"
TH = os.environ.get("THREE_DIR", str(ROOT / "node_modules" / "three"))
OUT = ROOT / "tests" / "out"
OUT.mkdir(exist_ok=True)
PHONE = {"width": 390, "height": 844}
CENTER = (PHONE["width"] / 2, PHONE["height"] / 2)
FLOOR = (PHONE["width"] / 2, PHONE["height"] - 100)  # above the bottom menu bar
fails = []


def check(name, cond, info=""):
    print(("PASS " if cond else "FAIL ") + name, info)
    if not cond:
        fails.append(name)


def near(a, b, tol=0.02):
    return all(abs(x - y) < tol for x, y in zip(a, b))


async def main():
    async with async_playwright() as p:
        kw = dict(args=["--no-sandbox", "--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist", "--use-angle=swiftshader"])
        if os.environ.get("CHROME"):
            kw["executable_path"] = os.environ["CHROME"]
        b = await p.chromium.launch(**kw)
        ctx = await b.new_context(viewport=PHONE, has_touch=True, is_mobile=True)
        pg = await ctx.new_page()
        cdp = await ctx.new_cdp_session(pg)
        errs = []
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.on("pageerror", lambda e: errs.append(str(e)))

        async def route(r):
            u = r.request.url
            if u.endswith("/config.js"):
                await r.fulfill(body="window.GALLERY_CONFIG={supabaseUrl:'',supabaseAnonKey:''};", content_type="application/javascript")
            elif "three.min.js" in u:
                await r.fulfill(path=TH + "/build/three.min.js", content_type="application/javascript")
            elif "three@0.128.0/examples/" in u:
                # GLTFLoader and the Draco and Meshopt decoders, served from node_modules.
                await r.fulfill(path=TH + "/" + u.split("three@0.128.0/", 1)[1])
            else:
                await r.continue_()

        await pg.route("**/*", route)
        await pg.goto(TARGET)
        await pg.wait_for_timeout(1500)
        ev = pg.evaluate

        async def long_press(x, y):
            await cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
            await pg.wait_for_timeout(750)
            await cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            await pg.wait_for_timeout(200)

        async def tap(x, y):
            await pg.touchscreen.tap(x, y)
            await pg.wait_for_timeout(250)

        async def stand(x, z, yaw):
            await ev(f"()=>{{px={x};pz={z};yaw={yaw}}}")
            await pg.wait_for_timeout(300)

        async def menu_text():
            return await ev("()=>document.getElementById('mp').classList.contains('on')?document.getElementById('mp').innerText:''")

        async def click_menu(label):
            await pg.locator("#mp button", has_text=label).first.tap()
            await pg.wait_for_timeout(250)

        art = "()=>JSON.parse(JSON.stringify(S.a.find(a=>a.id==='a1')))"
        carried = "()=>!!document.getElementById('h').textContent.includes('הקש על קיר') && document.getElementById('h').style.opacity==='1'"

        # One painting on the left wall of room 1 (x 0..20, z -5..5, pillar at the center).
        await ev("""()=>{const c=document.createElement('canvas');c.width=390;c.height=300;const g=c.getContext('2d');
          g.fillStyle='#2a6f97';g.fillRect(0,0,390,300);g.fillStyle='#ffd166';g.beginPath();g.arc(195,150,80,0,7);g.fill();
          S.w.push({id:'w1',n:'ים',y:'2025',t:'i',r:1.3,d:c.toDataURL('image/jpeg')});
          S.a.push({id:'a1',w:'w1',p:[0.13,1.7,0],n:[1,0,0],h:1,rid:S.L.rooms[0].id,pl:0});
          rebuild();}""")
        original = await ev(art)
        rooms = await ev("()=>S.L.rooms.map(r=>r.id)")

        # Face the painting and long-press it: the menu offers moving and the three sizes.
        await stand(4, 0, math.pi / 2)
        await long_press(*CENTER)
        text = await menu_text()
        check("menu offers moving", "הזזה" in text, text)
        check("menu offers the three sizes", all(s in text for s in ("קטן", "בינוני", "גדול")), text)

        # Lift, then cancel by tapping the floor.
        await click_menu("הזזה")
        check("lifted: help line asks for a wall tap", await ev(carried))
        check("lifted: menu closed", not await menu_text())
        check("lifted: artwork still in its place", await ev(art) == original)
        await pg.screenshot(path=str(OUT / "move_lifted_phone.png"))
        undo_before = await ev("()=>HU.length")
        await tap(*FLOOR)
        check("floor tap puts it back unchanged", await ev(art) == original and not await ev(carried))
        check("cancel makes no undo step", await ev("()=>HU.length") == undo_before)

        # Lift, then cancel with Escape.
        await long_press(*CENTER)
        await click_menu("הזזה")
        await pg.keyboard.press("Escape")
        check("Escape puts it back", await ev(art) == original and not await ev(carried))

        # Lift, then cancel from the menu ("↩ החזר למקומו").
        await long_press(*CENTER)
        await click_menu("הזזה")
        await long_press(*CENTER)
        text = await menu_text()
        check("menu while lifted offers putting it back", "החזר למקומו" in text, text)
        await click_menu("החזר למקומו")
        check("menu button puts it back", await ev(art) == original and not await ev(carried))

        # Lift, then leave the gallery view.
        await long_press(*CENTER)
        await click_menu("הזזה")
        await ev("()=>openPlan()")
        await pg.wait_for_timeout(200)
        await ev("()=>closePlan()")
        await pg.wait_for_timeout(300)
        check("opening the plan puts it back", await ev(art) == original and not await ev(carried))

        # Move it to the right wall of room 2 (x = 46), walking there while it is lifted.
        await stand(4, 0, math.pi / 2)
        await long_press(*CENTER)
        await click_menu("הזזה")
        await stand(40, 1, -math.pi / 2)
        await tap(*CENTER)
        moved = await ev(art)
        check("moved: on the right wall of room 2", near(moved["p"], [45.9 - 0.03, 1.6, 1]), moved["p"])
        check("moved: faces into room 2", near(moved["n"], [-1, 0, 0], 1e-9), moved["n"])
        check("moved: belongs to room 2", moved["rid"] == rooms[2], moved["rid"])
        check("moved: same id, work, size, not on a pillar",
              moved["id"] == "a1" and moved["w"] == "w1" and moved["h"] == 1 and moved["pl"] == 0, moved)
        check("moved: one undo step", await ev("()=>HU.length") == undo_before + 1)
        check("moved: help line hidden", not await ev(carried))
        await pg.wait_for_timeout(300)
        await pg.screenshot(path=str(OUT / "move_room2_phone.png"))

        # Undo puts it back on room 1's wall; redo moves it again.
        await ev("()=>undo()")
        check("undo puts it back where it hung", await ev(art) == original, await ev(art))
        await ev("()=>redo()")
        check("redo moves it again", await ev(art) == moved)

        # Saved: a reload shows it in its new place (undo history is per visit, so it starts empty).
        await pg.wait_for_timeout(500)
        await pg.reload()
        await pg.wait_for_function("()=>window.S && S.a.some(a=>a.id==='a1')", timeout=15000)
        await pg.wait_for_timeout(800)
        check("moved: kept after reload", await ev(art) == moved)

        # Back to room 1's wall for the next checks.
        await stand(40, 1, -math.pi / 2)
        await long_press(*CENTER)
        await click_menu("הזזה")
        await stand(4, 0, math.pi / 2)
        await tap(*CENTER)
        check("moved back to room 1", (await ev(art))["rid"] == rooms[0] and near((await ev(art))["p"], [0.13, 1.6, 0]))

        # Move it onto the pillar of room 1 (2 m square at x 10, z 0): its west face is at x = 9.
        await stand(4, 0, math.pi / 2)
        await long_press(*CENTER)
        await click_menu("הזזה")
        await stand(5, 0.3, -math.pi / 2)
        await tap(*CENTER)
        pillar = await ev(art)
        half = (1.3 + 2 * (0.07 + 0.035)) / 2  # half the outer frame width of this 1 m high, 1.3 wide image
        # The tap was at z = 0.3, but a 1.51 m frame only fits on the 2 m face up to z = 1 - half.
        check("pillar: hung on the west face, kept on it", near(pillar["p"], [9 - 0.03, 1.6, 1 - half]) and near(pillar["n"], [-1, 0, 0], 1e-9), pillar)
        check("pillar: marked as on a pillar, room 1", pillar["pl"] == 1 and pillar["rid"] == rooms[0], pillar)

        # A tap near a corner keeps the whole frame on the wall: room 1's top wall (z = -5) near x = 0.
        await long_press(*CENTER)
        await click_menu("הזזה")
        await stand(0.6, -2, 0)
        await tap(PHONE["width"] / 2 - 80, CENTER[1])  # a little left of straight ahead: about x = 0.2
        corner = await ev(art)
        check("corner: frame kept clear of the side wall", corner["n"] == [0, 0, 1] and corner["p"][0] >= 0.1 + half - 1e-6, corner)

        # Resize without moving: one undo step, same wall position.
        undo_before = await ev("()=>HU.length")
        await stand(corner["p"][0], -2, 0)
        await long_press(*CENTER)
        text = await menu_text()
        check("resize: menu open on the artwork", "הזזה" in text, text)
        await click_menu("גדול")
        big = await ev(art)
        check("resize: size 1.6 m", big["h"] == 1.6, big["h"])
        check("resize: same place on the wall", near([big["p"][0], big["p"][2]], [corner["p"][0], corner["p"][2]], 1e-9) and big["n"] == corner["n"])
        check("resize: height kept below the ceiling", big["p"][1] <= 4 - 0.8 - 0.3 + 1e-9, big["p"][1])
        check("resize: one undo step", await ev("()=>HU.length") == undo_before + 1)
        check("resize: menu stays open with the new size", "גדול" in await menu_text())
        await pg.screenshot(path=str(OUT / "move_resized_phone.png"))
        await ev("()=>undo()")
        check("resize: undo restores the size", (await ev(art))["h"] == 1)

        # Menus stage 5: the header names the work; details open its editor; taking it down keeps the work.
        await long_press(*CENTER)
        text = await menu_text()
        check("menu header shows the name and year", "ים" in text and "2025" in text, text)
        check("menu offers view and details", "צפייה" in text and "פרטים" in text, text)
        await click_menu("פרטים")
        check("details open the work's editor", await pg.locator("#we-name").input_value() == "ים")
        await pg.locator("#lib-close").tap()
        await long_press(*CENTER)
        undo_before = await ev("()=>HU.length")
        await pg.locator("#mp .mp-remove").tap()
        await pg.wait_for_timeout(250)
        check("take down: off the wall, still in the works, one undo step",
              await ev("()=>!S.a.some(a=>a.id==='a1') && S.w.some(w=>w.id==='w1') && HU.length") == undo_before + 1)
        await long_press(*CENTER)
        text = await menu_text()
        check("empty wall: menu asks what to hang, with the work as a card",
              "מה לתלות כאן?" in text and await pg.locator('#mp .wc[data-id="w1"]').count() == 1, text)
        await pg.screenshot(path=str(OUT / "move_hang_menu_phone.png"))
        await click_menu("סגור")
        await ev("()=>undo()")
        check("undo puts the work back on the wall", (await ev(art)) is not None)

        # Menus stage 7: "הקודמת" and "הבאה" in the closer look, also the arrow keys and a swipe.
        await ev("""()=>{S.w.push({id:'w2',n:'הר',y:'2026',t:'i',r:1,d:S.w.find(w=>w.id==='w1').d});
          S.a.push({id:'a2',w:'w2',p:[0.13,1.7,3],n:[1,0,0],h:1,rid:S.L.rooms[0].id,pl:0});rebuild();openWV('art','a1')}""")
        await pg.wait_for_timeout(300)
        check("closer look: counts the works on display", await pg.inner_text(".wv-count") == "1 מתוך 2")
        await pg.locator(".wv-next").tap()
        await pg.wait_for_timeout(300)
        check("closer look: next shows the second work", "הר" in await pg.inner_text("#work-view .wv-caption"))
        await pg.keyboard.press("ArrowRight")
        await pg.wait_for_timeout(300)
        check("closer look: ArrowRight goes back (right to left)", "ים" in await pg.inner_text("#work-view .wv-caption"))
        await pg.mouse.move(120, 400); await pg.mouse.down(); await pg.mouse.move(300, 410, steps=6); await pg.mouse.up()
        await pg.wait_for_timeout(300)
        check("closer look: a swipe to the right shows the next one and does not close",
              "הר" in await pg.inner_text("#work-view .wv-caption") and not await ev("()=>document.getElementById('work-view').hidden"))
        await pg.screenshot(path=str(OUT / "move_closer_look_nav_phone.png"))
        await pg.locator(".wv-close").tap()
        await ev("()=>{S.a=S.a.filter(a=>a.id!=='a2');S.w=S.w.filter(w=>w.id!=='w2');rebuild()}")

        # Edit mode off: a long press gives no move option.
        await ev("()=>{const e=document.getElementById('ed');e.checked=false;e.dispatchEvent(new Event('change'))}")
        await long_press(*CENTER)
        check("edit mode off: no move option", "הזזה" not in await menu_text())
        await ev("()=>{const e=document.getElementById('ed');e.checked=true;e.dispatchEvent(new Event('change'))}")

        check("no console errors", not errs, json.dumps(errs, ensure_ascii=False))
        await b.close()


asyncio.run(main())
if fails:
    print("FAILED:", fails)
    sys.exit(1)
print("ALL PASSED")
