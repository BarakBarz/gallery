"""Headless smoke test for the gallery (local-only mode).

Setup once:   npm i three@0.128.0   (anywhere; set THREE_DIR to its node_modules/three)
              pip install playwright && playwright install chromium
Run:          THREE_DIR=/path/to/node_modules/three python3 tests/smoke.py [URL_OR_FILE]
Optional env: CHROME=/usr/bin/google-chrome   (use an installed Chrome instead of Playwright's)

Three.js is served from THREE_DIR instead of the CDN so the test works offline.
config.js is replaced with empty values, so this always tests local-only mode (tests/gate.py covers sign-in).
Screenshots land in tests/out/. Exits non-zero on any failed check or console error.
"""
import asyncio, os, sys, json
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
TARGET = sys.argv[1] if len(sys.argv) > 1 else (ROOT / "site" / "index.html").as_uri()
TH = os.environ.get("THREE_DIR", str(ROOT / "node_modules" / "three"))
OUT = ROOT / "tests" / "out"
OUT.mkdir(exist_ok=True)
fails = []


def check(name, cond, info=""):
    print(("PASS " if cond else "FAIL ") + name, info)
    if not cond:
        fails.append(name)


async def main():
    async with async_playwright() as p:
        kw = dict(args=["--no-sandbox", "--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist", "--use-angle=swiftshader"])
        if os.environ.get("CHROME"):
            kw["executable_path"] = os.environ["CHROME"]
        b = await p.chromium.launch(**kw)
        pg = await b.new_page(viewport={"width": 900, "height": 640})
        errs = []
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.on("pageerror", lambda e: errs.append(str(e)))

        async def route(r):
            u = r.request.url
            if u.endswith("/config.js"):
                # Local-only mode is what this test covers, whatever the deployed config.js holds.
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

        # fixtures: one image work and two hung artworks
        await ev("""()=>{const c=document.createElement('canvas');c.width=390;c.height=300;const g=c.getContext('2d');
          g.fillStyle='#e63946';g.fillRect(0,0,390,300);g.fillStyle='#fff';g.beginPath();g.arc(195,150,70,0,7);g.fill();
          S.w.push({id:'w1',n:'בדיקה',y:'2025',t:'i',r:1.3,d:c.toDataURL('image/jpeg')});
          const r0=S.L.rooms[0].id;
          S.a.push({id:'a1',w:'w1',p:[0.13,1.7,0],n:[1,0,0],h:1,rid:r0,pl:0});
          S.a.push({id:'a2',w:'w1',p:[19.87,1.7,2],n:[-1,0,0],h:1,rid:r0,pl:0});
          rebuild();px=5;pz=0;yaw=Math.PI/2}""")
        await pg.wait_for_timeout(500)
        await pg.screenshot(path=str(OUT / "3d_art.png"))

        await ev("()=>openPlan()")
        await pg.wait_for_timeout(300)
        xy = await ev("()=>({cx:SX(10)+60,cy:SY(3.5),rx:SX(20),ry:SY(-2)})")
        await pg.mouse.click(xy["cx"], xy["cy"])
        check("select room by tap", await ev("()=>sel===S.L.rooms[0].id"))
        await pg.mouse.move(xy["rx"], xy["ry"]); await pg.mouse.down()
        await pg.mouse.move(xy["rx"] + 50, xy["ry"], steps=4); await pg.mouse.move(xy["rx"] + 100, xy["ry"], steps=4); await pg.mouse.up()
        w = await ev("()=>S.L.rooms[0].w")
        check("edge drag stretches room", w > 24, w)
        ax = await ev("()=>S.a.find(a=>a.id=='a2').p[0]")
        check("art follows stretched wall", abs(ax - (w - 0.13)) < 0.01, ax)
        await ev("()=>undo()")
        check("undo restores width", await ev("()=>S.L.rooms[0].w") == 20)
        await ev("()=>redo()"); await ev("()=>undo()")

        await pg.keyboard.down("Shift")
        lx = await ev("()=>({x:SX(0),y:SY(-2)})")
        await pg.mouse.move(lx["x"], lx["y"]); await pg.mouse.down(); await pg.mouse.move(lx["x"] - 37, lx["y"], steps=5); await pg.mouse.up()
        await pg.keyboard.up("Shift")
        x, w2 = await ev("()=>[S.L.rooms[0].x,S.L.rooms[0].w]")
        check("shift snaps to 0.5 m", (x * 2) % 1 == 0 and (w2 * 2) % 1 == 0, [x, w2])
        await ev("()=>undo()")

        await ev("()=>rotR(1)")
        r = await ev("()=>{const q=S.L.rooms[0];return [q.w,q.d,S.a[0].n]}")
        check("rotate 90 swaps size and turns art normal", r[0] == 10 and r[1] == 20 and abs(r[2][2] - 1) < 1e-6, r)
        await ev("()=>undo()")
        await ev("()=>scaleR(1.1)")
        check("scale 1.1", abs(await ev("()=>S.L.rooms[0].w") - 22) < 1e-6)
        await ev("()=>undo()")

        await ev("()=>{sel=null;pp();setTool('door')}")
        d = await ev("()=>({x:SX(36),y:SY(5)})")
        await pg.mouse.click(d["x"], d["y"])
        check("door tool adds a door", await ev("()=>S.L.doors.length") == 1)
        await ev("()=>setTool('sel')")

        # Menus stage 6: room chips, the room sheet and the templates screen.
        await pg.click("#prooms button[data-rid='" + await ev("()=>S.L.rooms[1].id") + "']")
        check("room chip selects that room", await ev("()=>sel===S.L.rooms[1].id"))
        await pg.click("#pp-edit")
        await pg.click("#pp .seg button:has-text('שיש')")
        check("room sheet: floor buttons set the floor", await ev("()=>S.L.rooms[1].floor") == "marble")
        u = await ev("()=>HU.length")
        await pg.click("#pp .seg button:has-text('2×2')")
        check("room sheet: pillar on at 2 m in one undo step",
              await ev("()=>[S.L.rooms[1].pil.on,S.L.rooms[1].pil.s,HU.length]") == [1, 2, u + 1])
        await pg.click("#pp .seg button:has-text('בלי')")
        check("room sheet: pillar off", await ev("()=>S.L.rooms[1].pil.on") == 0)
        await ev("()=>{undo();undo();undo()}")
        await pg.click("#pp-done")
        await pg.click("#prooms button:has-text('כל המבנה')")
        check("'כל המבנה' clears the selection", await ev("()=>sel") is None)
        await pg.click("#templates-open")
        check("templates screen: apply waits for a choice", await pg.locator(".tpl-go").is_disabled())
        await pg.click(".tpl[data-tpl='line']")
        check("templates screen: choosing enables apply", not await pg.locator(".tpl-go").is_disabled())
        await pg.click("#mp button:has-text('סגור')")
        await ev("()=>showExp()")
        await ev("()=>impT()")
        check("export then import keeps artworks", await ev("()=>S.a.length") == 2)
        await ev("()=>applyTpl('L')")
        check("template replaces layout and clears art", await ev("()=>[S.L.rooms.length,S.a.length]") == [3, 0])
        await ev("()=>undo()")
        check("undo of template restores art", await ev("()=>S.a.length") == 2)
        check("history capped at 10", await ev("()=>{for(let i=0;i<14;i++){const b=snap();S.L.rooms[0].h=4+(i%2)*.5;push(b)}return HU.length}") == 10)
        await pg.screenshot(path=str(OUT / "plan.png"))

        await ev("()=>closePlan()")
        await pg.wait_for_timeout(400)
        for q in (0, 1, 2):
            await ev(f"()=>setQ({q})")
            await pg.wait_for_timeout(300)
        await pg.screenshot(path=str(OUT / "3d_after.png"))
        check("no console errors", not errs, json.dumps(errs, ensure_ascii=False))
        await b.close()


asyncio.run(main())
if fails:
    print("FAILED:", fails)
    sys.exit(1)
print("ALL PASSED")
