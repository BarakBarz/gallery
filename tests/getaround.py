"""Browser test of getting around faster (SPEC.md Phase 8).

 1. Viewer on a phone-sized touch screen, against the fake Supabase of tests/fake_supabase.py: opens the
    map, drags it starting on a work's dot (it pans, no jump), then taps the dot of a sculpture in the
    other room. The map closes, the gallery view is shown, and the player stands 2 m from the pedestal
    toward its room's center, facing it.
 2. Admin, local-only mode, on a phone-sized touch screen: a painting on a wall of room 2. In the plan
    editor a short tap on its dot only selects the room; a long press (500 ms) jumps: gallery view,
    1.8 m in front of the painting along the wall normal, facing it; no room moved and no undo step.
    Then running on touch: the joystick held at full deflection, pulled past its edge, and with the 🏃
    toggle on; running covers about 1.8x the distance of walking.
 3. Desktop, local-only mode: Shift + W covers about 1.8x the distance of W alone in the same time, and
    running into a wall for 3 s stops at the wall (the player margin is kept, no passing through).

Touches are real touch events sent through the Chrome DevTools protocol.

Run:          python3 tests/getaround.py http://localhost:8080/   (site served as in tests/README.md)
Optional env: CHROME=/path/to/chrome
Screenshots land in tests/out/getaround_*.png. Exits non-zero on any failed check or console error.
"""
import asyncio, math, os, sys
from pathlib import Path
from playwright.async_api import async_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fake_supabase import PROJECT, FakeSupabase, make_glb, stamp  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
TARGET = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080/"
NODE = ROOT / "node_modules"
OUT = ROOT / "tests" / "out"
OUT.mkdir(exist_ok=True)
PHONE = {"width": 390, "height": 844}
DESKTOP = {"width": 1280, "height": 800}
EXPECTED_CONSOLE = ("Failed to load resource",)
fails = []


def check(name, cond, info=""):
    print(("PASS " if cond else "FAIL ") + name, info)
    if not cond:
        fails.append(name)


def room(rid, kind, name, x, z, w, d, pillar):
    return {"id": rid, "k": kind, "n": name, "x": x, "z": z, "w": w, "d": d, "h": 4, "wall": "#ece6da",
            "floor": "parquet", "ceil": "wood", "pil": {"on": 1 if pillar else 0, "s": 2}}


def seed(server):
    """Two rooms (x 0..20 and 26..46, z -5..5) and a sculpture on a pedestal in each."""
    for wid, path, color in (("g1", "works/g1/aaaa.glb", (0.8, 0.3, 0.2)), ("g2", "works/g2/bbbb.glb", (0.2, 0.6, 0.3))):
        glb = make_glb(color)
        server.objects[path] = (glb, "model/gltf-binary")
        server.works[wid] = {"id": wid, "name": "פסל " + wid, "year": "2025", "kind": "model", "path": path,
                             "thumb_path": None, "ratio": None, "bytes": len(glb), "thumb_bytes": None}
    server.gallery = {"id": 1, "v": 1, "updated_at": stamp(),
                      "layout": {"rooms": [room("r1", "room", "חדר 1", 0, -5, 20, 10, True),
                                           room("c1", "cor", "מסדרון", 20, -1.25, 6, 2.5, False),
                                           room("r2", "room", "חדר 2", 26, -5, 20, 10, True)], "doors": []},
                      "artworks": [],
                      "pedestals": [{"id": "p1", "x": 5, "z": 3, "m": "g1", "rid": "r1", "ph": 1.1},
                                    {"id": "p2", "x": 40, "z": 3, "m": "g2", "rid": "r2", "ph": 1.1}]}


def faces(pos, target):
    """Does the player (x, z, yaw) look at target (x, z)? Forward is (-sin yaw, -cos yaw)."""
    x, z, yaw = pos
    dx, dz = target[0] - x, target[1] - z
    return (-math.sin(yaw) * dx - math.cos(yaw) * dz) / math.hypot(dx, dz) > 0.999


async def main():
    async with async_playwright() as p:
        kw = dict(args=["--no-sandbox", "--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist", "--use-angle=swiftshader"])
        if os.environ.get("CHROME"):
            kw["executable_path"] = os.environ["CHROME"]
        browser = await p.chromium.launch(**kw)
        server = FakeSupabase()
        server.role = "viewer"
        seed(server)

        async def new_page(viewport, phone, cloud):
            ctx = await browser.new_context(viewport=viewport, has_touch=phone, is_mobile=phone)
            errs = []

            async def route(r):
                u = r.request.url
                if u.startswith(PROJECT):
                    await server.handle(r)
                elif u.endswith("/config.js"):
                    body = (f"window.GALLERY_CONFIG={{supabaseUrl:'{PROJECT}',supabaseAnonKey:'test-anon-key'}};" if cloud
                            else "window.GALLERY_CONFIG={supabaseUrl:'',supabaseAnonKey:''};")
                    await r.fulfill(body=body, content_type="application/javascript")
                elif "supabase-js@" in u:
                    await r.fulfill(path=str(NODE / "@supabase/supabase-js/dist/umd/supabase.js"), content_type="application/javascript",
                                    headers={"access-control-allow-origin": "*"})
                elif "three.min.js" in u:
                    await r.fulfill(path=str(NODE / "three/build/three.min.js"), content_type="application/javascript")
                elif "three@0.128.0/examples/" in u:
                    await r.fulfill(path=str(NODE / "three" / u.split("three@0.128.0/", 1)[1]))
                else:
                    await r.continue_()

            await ctx.route("**/*", route)
            # Every animation frame advances the app's clock by exactly 1/60 s, however slow the
            # software-rendered browser is, so distance per frame measures speed without timing noise.
            # FRAME_MS changes the step: 200 ms is cut to the app's 0.05 s cap, the longest step there is.
            await ctx.add_init_script("""(()=>{const raf=window.requestAnimationFrame.bind(window);let t=0;
              window.FRAME_MS=1000/60;window.requestAnimationFrame=(cb)=>raf(()=>{t+=window.FRAME_MS;cb(t);});})()""")
            page = await ctx.new_page()
            page.on("console", lambda m: errs.append(m.text) if m.type == "error" and not m.text.startswith(EXPECTED_CONSOLE) else None)
            page.on("pageerror", lambda e: errs.append(str(e)))
            return ctx, page, errs

        async def player(page):
            return await page.evaluate("()=>[px,pz,yaw,pitch,mode,document.body.classList.contains('pm')]")

        async def dot(page, x, z):
            return await page.evaluate(f"()=>[SX({x}),SY({z})]")

        async def frames(page, n):
            """Wait for n more frames of app time. Since Phase 9 the speed eases in and out over about
            0.2 s of app time; waiting by the clock gives a slow CI machine only a few frames, so the
            last run's speed could still carry into the next measurement."""
            start = await page.evaluate("()=>R3")
            await page.wait_for_function(f"()=>R3>={start + n}", timeout=60000, polling=16)

        # ------------------------------------------------------------ 1. viewer taps a dot on the map
        ctx, pg, errs = await new_page(PHONE, True, True)
        cdp = await ctx.new_cdp_session(pg)
        ev = pg.evaluate
        await pg.goto(TARGET)
        await pg.wait_for_selector("#gate-email")
        await pg.fill("#gate-email", "guest@example.com")
        await pg.click("#gate button[type=submit]")
        await pg.wait_for_selector("#gate-code")
        await pg.fill("#gate-code", "123456")
        await pg.click("#gate button[type=submit]")
        await pg.wait_for_function("()=>typeof window.S==='object' && S.p.length===2 && document.body.classList.contains('viewer')", timeout=20000)
        await ev("()=>{px=3;pz=0;yaw=-Math.PI/2}")
        await pg.wait_for_timeout(500)
        check("viewer: run toggle shown on touch", await ev("()=>getComputedStyle(document.getElementById('run')).display!=='none'"))
        await pg.locator("#plan-open").tap()
        await pg.wait_for_timeout(400)
        check("viewer: map open", (await player(pg))[4] == "plan")
        check("viewer: map help mentions tapping a work", "הקשה על יצירה" in await ev("()=>document.getElementById('ph').innerText"))
        await pg.screenshot(path=str(OUT / "getaround_map_viewer_phone.png"))

        # A drag that starts on the dot pans the map and does not jump.
        sx, sy = await dot(pg, 40, 3)
        await cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": sx, "y": sy}]})
        for i in range(1, 8):
            await cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": sx - 6 * i, "y": sy}]})
            await pg.wait_for_timeout(16)
        await cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        await pg.wait_for_timeout(300)
        state = await player(pg)
        moved = (await dot(pg, 40, 3))[0] - sx
        check("viewer: dragging from a dot pans the map", state[4] == "plan" and abs(moved + 42) < 3, (state, moved))

        # A tap on the dot of the sculpture in room 2 jumps there.
        sx, sy = await dot(pg, 40, 3)
        await pg.touchscreen.tap(sx + 3, sy - 3)  # a little off the center: within 24 px counts
        await pg.wait_for_timeout(600)
        x, z, yaw, pitch, mode, pm = await player(pg)
        # 2 m from (40, 3) toward room 2's center (36, 0): direction (-0.8, -0.6).
        check("viewer: tap on a dot shows the gallery view", mode == "gallery" and not pm, (mode, pm))
        check("viewer: stands 2 m from the pedestal toward the room center", abs(x - 38.4) < 0.01 and abs(z - 1.8) < 0.01, (x, z))
        check("viewer: faces the sculpture", faces((x, z, yaw), (40, 3)), yaw)
        check("viewer: looks slightly down at it", -0.3 < pitch < 0.05, pitch)
        await pg.wait_for_timeout(800)
        await pg.screenshot(path=str(OUT / "getaround_jump_viewer_phone.png"))
        check("viewer: no console errors", not errs, errs)
        await ctx.close()

        # ------------------------------------------------------------ 2. admin long press, running on touch
        ctx, pg, errs = await new_page(PHONE, True, False)
        cdp = await ctx.new_cdp_session(pg)
        ev = pg.evaluate
        await pg.goto(TARGET)
        await pg.wait_for_timeout(1500)
        # A painting on the right wall of room 2 (x 26..46): normal points back into the room (-x).
        await ev("""()=>{const c=document.createElement('canvas');c.width=300;c.height=300;const g=c.getContext('2d');
          g.fillStyle='#2a6f97';g.fillRect(0,0,300,300);g.fillStyle='#ffd166';g.beginPath();g.arc(150,150,80,0,7);g.fill();
          S.w.push({id:'w1',n:'ים',y:'2025',t:'i',r:1,d:c.toDataURL('image/jpeg')});
          S.a.push({id:'a1',w:'w1',p:[45.87,1.7,0],n:[-1,0,0],h:1,rid:S.L.rooms[2].id,pl:0});
          rebuild();px=3;pz=0;yaw=-Math.PI/2;}""")
        await pg.wait_for_timeout(300)
        await ev("()=>openPlan()")
        await pg.wait_for_timeout(400)
        layout_before = await ev("()=>JSON.stringify(S.L)")
        undo_before = await ev("()=>HU.length")
        sx, sy = await dot(pg, 45.87, 0)
        await pg.touchscreen.tap(sx, sy)
        await pg.wait_for_timeout(700)
        state = await player(pg)
        check("admin: a short tap on a dot stays in the plan and selects the room",
              state[4] == "plan" and await ev("()=>sel===S.L.rooms[2].id"), state)
        await cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": sx, "y": sy}]})
        await pg.wait_for_timeout(300)
        check("admin: no jump before 500 ms", (await player(pg))[4] == "plan")
        await pg.wait_for_timeout(400)
        await cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        await pg.wait_for_timeout(500)
        x, z, yaw, pitch, mode, pm = await player(pg)
        check("admin: long press on a dot shows the gallery view", mode == "gallery" and not pm, (mode, pm))
        check("admin: stands 1.8 m in front of the painting", abs(x - 44.07) < 0.01 and abs(z) < 0.01, (x, z))
        check("admin: faces the painting", faces((x, z, yaw), (45.87, 0)), yaw)
        check("admin: no room moved", await ev("()=>JSON.stringify(S.L)") == layout_before)
        check("admin: a jump is not an undo step", await ev("()=>HU.length") == undo_before)
        await pg.wait_for_timeout(800)
        await pg.screenshot(path=str(OUT / "getaround_jump_admin_phone.png"))

        # A long press that drifts (a drag) does not jump.
        await ev("()=>openPlan()")
        await pg.wait_for_timeout(300)
        sx, sy = await dot(pg, 45.87, 0)
        await cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": sx, "y": sy}]})
        await cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": sx - 20, "y": sy}]})
        await pg.wait_for_timeout(700)
        await cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        await pg.wait_for_timeout(300)
        check("admin: dragging from a dot does not jump", (await player(pg))[4] == "plan")
        await ev("()=>{undo();closePlan()}")
        await pg.wait_for_timeout(300)

        # Running on touch. The joystick pad is 120 px at left 20 px; its center is 60 px in.
        stick = await ev("()=>{const r=document.getElementById('stick').getBoundingClientRect();return [r.left+60,r.top+60]}")

        async def push_stick(dy, seconds=1.0):
            """Hold the joystick dy px above its center for a while; return the speed (m/s of app time)."""
            await ev("()=>{px=3;pz=-3;yaw=-Math.PI/2}")  # room 1, facing +x, clear of the pillar
            await frames(pg, 20)  # standing still again after the last run's ramp down
            await cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": stick[0], "y": stick[1], "id": 5}]})
            await cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": stick[0], "y": stick[1] - dy, "id": 5}]})
            await frames(pg, 24)  # past the speed ramp
            x0, z0, f0 = await ev("()=>[px,pz,R3]")
            await pg.wait_for_timeout(int(seconds * 1000))
            x1, z1, f1 = await ev("()=>[px,pz,R3]")
            await cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            return math.hypot(x1 - x0, z1 - z0) / ((f1 - f0) / 60)

        walk = await push_stick(50)
        beyond = await push_stick(90)
        await pg.locator("#run").tap()
        check("touch: 🏃 toggle is on", await ev("()=>document.getElementById('run').classList.contains('on')"))
        await pg.screenshot(path=str(OUT / "getaround_run_toggle_phone.png"))
        toggled = await push_stick(50)
        await pg.locator("#run").tap()
        check("touch: 🏃 toggle is off again", not await ev("()=>document.getElementById('run').classList.contains('on')"))
        print(f"   touch speeds, m/s: walk {walk:.2f}, past the edge {beyond:.2f}, toggle {toggled:.2f}")
        check("touch: pulling past the joystick's edge runs (about 1.8x)", 1.75 < beyond / walk < 1.92, beyond / walk)
        check("touch: the 🏃 toggle runs (about 1.8x)", 1.75 < toggled / walk < 1.92, toggled / walk)
        check("admin: no console errors", not errs, errs)
        await ctx.close()

        # ------------------------------------------------------------ 3. desktop: Shift runs, walls hold
        ctx, pg, errs = await new_page(DESKTOP, False, False)
        ev = pg.evaluate
        await pg.goto(TARGET)
        await pg.wait_for_timeout(1500)
        check("desktop: no run toggle", await ev("()=>getComputedStyle(document.getElementById('run')).display==='none'"))
        # Low quality: a software-rendered desktop frame is slow, and steady frames make the
        # walk-to-run comparison fair (both are measured in the same conditions anyway).
        await ev("()=>setQ(0)")
        await pg.wait_for_timeout(500)
        await pg.mouse.click(640, 400)  # focus the page

        async def hold(keys, seconds, x=3, z=-3, yaw=-math.pi / 2):
            await ev(f"()=>{{px={x};pz={z};yaw={yaw}}}")
            await frames(pg, 20)  # standing still again after the last run's ramp down
            for k in keys:
                await pg.keyboard.down(k)
            await frames(pg, 24)  # past the speed ramp
            x0, z0, f0 = await ev("()=>[px,pz,R3]")
            await pg.wait_for_timeout(int(seconds * 1000))
            x1, z1, f1 = await ev("()=>[px,pz,R3]")
            for k in reversed(keys):
                await pg.keyboard.up(k)
            await pg.wait_for_timeout(100)
            # Speed in m/s of app time (60 frames = 1 s), and where the player ended.
            return math.hypot(x1 - x0, z1 - z0) / ((f1 - f0) / 60), await ev("()=>[px,pz]")

        walk, _ = await hold(["w"], 1.5)
        run, _ = await hold(["Shift", "w"], 1.5)
        print(f"   desktop speeds, m/s: walk {walk:.2f}, run {run:.2f}")
        check("desktop: Shift runs about 1.8x as far as walking", 1.75 < run / walk < 1.92, run / walk)
        # The walls with the longest step the app allows (0.05 s, so 0.275 m a step when running).
        await ev("()=>{window.FRAME_MS=200}")
        # Run west into room 1's left wall (x = 0, 0.1 m thick on the inside) for 3 s.
        _, end = await hold(["Shift", "w"], 3.0, x=4, z=-3, yaw=math.pi / 2)
        check("desktop: running stops at the wall (longest steps)", 0.39 < end[0] < 0.7, end)
        # And into the shared wall between room 1 and the corridor (x = 20, beside the opening).
        _, end = await hold(["Shift", "w"], 3.0, x=17.03, z=-3, yaw=-math.pi / 2)
        check("desktop: running does not pass through a wall to the next room", 19.3 < end[0] < 19.61, end)
        await pg.screenshot(path=str(OUT / "getaround_wall_desktop.png"))
        check("desktop: no console errors", not errs, errs)
        await ctx.close()
        await browser.close()

    print("ALL PASSED" if not fails else f"{len(fails)} FAILED: {fails}")
    sys.exit(1 if fails else 0)


asyncio.run(main())
