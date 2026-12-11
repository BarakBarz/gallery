"""Browser test of the walking figure (SPEC.md Phase 9).

 1. Phone-sized touch screen, local-only mode, default layout (room 1 is x 0..20, z -5..5, pillar at
    the center): in first person no figure file is requested. Switching to third person shows the
    "🧍 דמות" button and loads the Knight (one request). The joystick walks (1.6 m/s, walk clip leads,
    playback rate = speed / the clip's own speed), past the pad's edge runs (3.2 m/s, run clip leads),
    letting go stands (idle within 0.5 s). Running into a wall: the real speed and the rates drop, the
    player keeps the margin and the camera stays inside the room. Backed against a wall the camera
    comes close and the figure turns semi-transparent. The picker opens with five figures; a pick swaps
    the figure in place, downloads only that file, and is still the choice after a reload.
 2. A missing figure file: the simple figure stays, no error on screen.
 3. A viewer (fake Supabase of tests/fake_supabase.py) has the "🧍 דמות" button and the picker too.

Every animation frame is given exactly 1/60 s of app time (as in getaround.py), so speeds are exact.
Touches are real touch events sent through the Chrome DevTools protocol.

Run:          python3 tests/avatar.py http://localhost:8080/   (site served as in tests/README.md)
Optional env: CHROME=/path/to/chrome
Screenshots land in tests/out/avatar_*.png. Exits non-zero on any failed check or console error.
"""
import asyncio, math, os, sys
from pathlib import Path
from playwright.async_api import async_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fake_supabase import PROJECT, FakeSupabase, stamp  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
TARGET = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080/"
NODE = ROOT / "node_modules"
OUT = ROOT / "tests" / "out"
OUT.mkdir(exist_ok=True)
PHONE = {"width": 390, "height": 844}
EXPECTED_CONSOLE = ("Failed to load resource",)
FIGURE_HEIGHT = 1.5  # gait.js FIGURE_HEIGHT_M
WALK_CLIP_SPEED = 1.6 * FIGURE_HEIGHT / 3.1  # gait.js WALK_CLIP_SPEED_MPS
RUN_CLIP_SPEED = 3.0 * FIGURE_HEIGHT / 3.1  # gait.js RUN_CLIP_SPEED_MPS
fails = []


def check(name, cond, info=""):
    print(("PASS " if cond else "FAIL ") + name, info)
    if not cond:
        fails.append(name)


def seed(server):
    """One room, no works: enough for a viewer to walk."""
    server.gallery = {"id": 1, "v": 1, "updated_at": stamp(),
                      "layout": {"rooms": [{"id": "r1", "k": "room", "n": "חדר 1", "x": 0, "z": -5, "w": 20, "d": 10, "h": 4,
                                            "wall": "#ece6da", "floor": "parquet", "ceil": "wood", "pil": {"on": 0, "s": 2}}],
                                 "doors": []},
                      "artworks": [], "pedestals": []}


async def main():
    async with async_playwright() as p:
        kw = dict(args=["--no-sandbox", "--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist", "--use-angle=swiftshader"])
        if os.environ.get("CHROME"):
            kw["executable_path"] = os.environ["CHROME"]
        browser = await p.chromium.launch(**kw)
        server = FakeSupabase()
        server.role = "viewer"
        seed(server)

        async def new_page(cloud=False, missing_figures=False, ctx=None):
            ctx = ctx or await browser.new_context(viewport=PHONE, has_touch=True, is_mobile=True)
            errs, figures = [], []

            async def route(r):
                u = r.request.url
                if "/assets/avatar/" in u and u.endswith(".glb"):
                    figures.append(u.rsplit("/", 1)[1])
                    if missing_figures:
                        await r.fulfill(status=404, body="")
                        return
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
            # Every animation frame advances the app's clock by exactly 1/60 s (see getaround.py).
            await ctx.add_init_script("""(()=>{const raf=window.requestAnimationFrame.bind(window);let t=0;
              window.FRAME_MS=1000/60;window.requestAnimationFrame=(cb)=>raf(()=>{t+=window.FRAME_MS;cb(t);});})()""")
            page = await ctx.new_page()
            page.on("console", lambda m: errs.append(m.text) if m.type == "error" and not m.text.startswith(EXPECTED_CONSOLE) else None)
            page.on("pageerror", lambda e: errs.append(str(e)))
            return ctx, page, errs, figures

        # ------------------------------------------------------------ 1. walking figure on a phone
        ctx, pg, errs, figures = await new_page()
        cdp = await ctx.new_cdp_session(pg)
        ev = pg.evaluate
        await pg.goto(TARGET)
        await pg.wait_for_function("()=>typeof window.AV==='function'", timeout=20000)
        await pg.wait_for_timeout(1500)
        check("first person: the picker button is hidden", await ev("()=>document.getElementById('avatar-pick').hidden"))
        stick = await ev("()=>{const r=document.getElementById('stick').getBoundingClientRect();return [r.left+60,r.top+60]}")

        async def frames(n):
            """Wait for n more frames, n/60 s of app time; real time varies with the software renderer."""
            start = await ev("()=>R3")
            await pg.wait_for_function(f"()=>R3>={start + n}", timeout=60000, polling=16)

        async def push_stick(dy, seconds=1.0, x=3, z=-3, yaw=-math.pi / 2):
            """Hold the joystick dy px above its center; return (speed m/s of app time, AV() at the end, player)."""
            await ev(f"()=>{{px={x};pz={z};yaw={yaw}}}")
            await frames(20)
            await cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": stick[0], "y": stick[1], "id": 5}]})
            await cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": stick[0], "y": stick[1] - dy, "id": 5}]})
            await frames(24)  # past the 0.2 s speed ramp
            x0, z0, f0 = await ev("()=>[px,pz,R3]")
            await frames(int(seconds * 60))
            x1, z1, f1, info = await ev("()=>[px,pz,R3,AV()]")
            return math.hypot(x1 - x0, z1 - z0) / ((f1 - f0) / 60), info, (x1, z1)

        async def release():
            await cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})

        speed, _, _ = await push_stick(50, 0.5)
        await release()
        check("first person: walking is still 3 m/s", 2.9 < speed < 3.05, speed)
        check("first person: no figure file requested", not figures, figures)

        await pg.locator("#vb").tap()
        await pg.wait_for_function("()=>AV().ready", timeout=20000)
        check("third person: the picker button shows", not await ev("()=>document.getElementById('avatar-pick').hidden"))
        check("third person: the Knight loads, once", figures == ["knight.glb"], figures)
        check("third person: the simple figure is hidden", not (await ev("()=>AV()"))["fallback"])
        await ev("()=>{px=3;pz=-3;yaw=-Math.PI/2}")
        await pg.wait_for_timeout(600)
        await pg.screenshot(path=str(OUT / "avatar_idle_phone.png"))

        speed, info, _ = await push_stick(50)
        await pg.screenshot(path=str(OUT / "avatar_walk_phone.png"))
        await release()
        print(f"   walk: {speed:.2f} m/s, weights {info['weights']}, rates {info['rates']}")
        check("walk: 1.6 m/s in third person", 1.55 < speed < 1.65, speed)
        check("walk: the walk clip leads", info["weights"]["walk"] > 0.9, info["weights"])
        check("walk: playback rate matches the speed", abs(info["rates"]["walk"] - speed / WALK_CLIP_SPEED) < 0.15, info["rates"])
        check("walk: the figure faces where it walks (+x)", abs(math.sin(info["heading"]) - 1) < 0.05, info["heading"])

        speed, info, _ = await push_stick(90)
        await pg.screenshot(path=str(OUT / "avatar_run_phone.png"))
        print(f"   run: {speed:.2f} m/s, weights {info['weights']}, rates {info['rates']}")
        check("run: 3.2 m/s in third person", 3.1 < speed < 3.3, speed)
        check("run: the run clip leads", info["weights"]["run"] > 0.9, info["weights"])
        check("run: playback rate matches the speed", abs(info["rates"]["run"] - speed / RUN_CLIP_SPEED) < 0.15, info["rates"])
        await release()
        await frames(30)
        info = await ev("()=>AV()")
        check("letting go: standing (idle) within 0.5 s", info["weights"]["idle"] == 1, info["weights"])

        # Run west into room 1's left wall (inner face at x = 0.1): from 1 m away the wall is reached
        # during the speed ramp, so the measured second is all pushing against it.
        speed, info, end = await push_stick(90, 1.0, x=1.0, z=-3, yaw=math.pi / 2)
        cam = await ev("()=>CAM")
        await release()
        print(f"   into the wall: {speed:.2f} m/s, end {end}, weights {info['weights']}, rates {info['rates']}, camera {cam}")
        check("wall: the player stops at the margin", 0.39 < end[0] < 0.7, end)
        check("wall: real speed drops to about zero", speed < 0.05, speed)
        check("wall: the figure stops stepping", info["weights"]["idle"] == 1 and info["rates"]["walk"] <= 0.5, info)
        check("wall: the camera stays inside the room", 0.1 < cam[0] < 19.9 and -4.9 < cam[2] < 4.9, cam)

        # Backed against the wall, facing away from it: the camera comes close, the figure fades.
        await ev("()=>{px=0.7;pz=-3;yaw=-Math.PI/2}")
        await frames(30)
        info, cam = await ev("()=>[AV(),CAM]")
        check("close camera: the figure turns semi-transparent", info["opacity"] < 1, info)
        check("close camera: still clear of the wall", cam[0] > 0.29, cam)
        await ev("()=>{px=6;pz=-3;yaw=-Math.PI/2}")
        await frames(30)
        check("far camera: the figure is opaque again", (await ev("()=>AV()"))["opacity"] == 1)

        # The picker.
        await ev("()=>{px=3;pz=-3;yaw=-Math.PI/2}")
        await pg.wait_for_timeout(300)
        await pg.locator("#avatar-pick").tap()
        await pg.wait_for_timeout(300)
        check("picker: five figures", await pg.locator("#mp.on .fig").count() == 5)
        check("picker: the Knight is marked", await ev("()=>document.querySelector('.fig.on').dataset.figure") == "knight")
        await pg.screenshot(path=str(OUT / "avatar_picker_phone.png"))
        before = await ev("()=>[px,pz]")
        await pg.locator(".fig[data-figure=worker]").tap()
        await pg.wait_for_function("()=>AV().id==='worker' && AV().ready", timeout=20000)
        after = await ev("()=>[px,pz]")
        check("picker: closes after a pick", not await ev("()=>document.getElementById('mp').classList.contains('on')"))
        check("picker: the figure swaps in place", math.hypot(after[0] - before[0], after[1] - before[1]) < 0.01, (before, after))
        check("picker: only the chosen file is downloaded", figures == ["knight.glb", "worker.glb"], figures)
        await pg.wait_for_timeout(500)
        await pg.screenshot(path=str(OUT / "avatar_worker_phone.png"))
        await pg.locator("#avatar-pick").tap()
        await pg.keyboard.press("Escape")
        check("picker: Escape closes it", not await ev("()=>document.getElementById('mp').classList.contains('on')"))
        check("phone: no console errors", not errs, errs)

        # A reload keeps the choice (same context, so the same localStorage).
        await pg.close()
        figures.clear()
        pg = await ctx.new_page()
        ev = pg.evaluate
        await pg.goto(TARGET)
        await pg.wait_for_function("()=>typeof window.AV==='function'", timeout=20000)
        check("reload: the choice is remembered", (await ev("()=>AV()"))["id"] == "worker")
        await pg.locator("#vb").tap()
        await pg.wait_for_function("()=>AV().ready", timeout=20000)
        check("reload: only the chosen figure is downloaded", figures == ["worker.glb"], figures)
        await ctx.close()

        # ------------------------------------------------------------ 2. a missing figure file
        ctx, pg, errs, figures = await new_page(missing_figures=True)
        await pg.goto(TARGET)
        await pg.wait_for_function("()=>typeof window.AV==='function'", timeout=20000)
        await pg.locator("#vb").tap()
        await pg.wait_for_timeout(1500)
        info = await pg.evaluate("()=>AV()")
        check("missing file: requested once", figures == ["knight.glb"], figures)
        check("missing file: the simple figure stays", info["fallback"] and not info["ready"], info)
        check("missing file: no error on screen", not errs, errs)
        await pg.screenshot(path=str(OUT / "avatar_missing_phone.png"))
        await ctx.close()

        # ------------------------------------------------------------ 3. a viewer chooses too
        ctx, pg, errs, figures = await new_page(cloud=True)
        await pg.goto(TARGET)
        await pg.wait_for_selector("#gate-email")
        await pg.fill("#gate-email", "guest@example.com")
        await pg.click("#gate button[type=submit]")
        await pg.wait_for_selector("#gate-code")
        await pg.fill("#gate-code", "123456")
        await pg.click("#gate button[type=submit]")
        await pg.wait_for_function("()=>typeof window.S==='object' && document.body.classList.contains('viewer')", timeout=20000)
        await pg.locator("#vb").tap()
        check("viewer: the picker button shows", await pg.locator("#avatar-pick").is_visible())
        await pg.locator("#avatar-pick").tap()
        await pg.locator(".fig[data-figure=doctor]").tap()
        await pg.wait_for_function("()=>AV().id==='doctor' && AV().ready", timeout=20000)
        check("viewer: a pick works", True)
        check("viewer: nothing written to the cloud", server.gallery_writes == 0, server.gallery_writes)
        check("viewer: no console errors", not errs, errs)
        await ctx.close()
        await browser.close()

    print("ALL PASSED" if not fails else f"{len(fails)} FAILED: {fails}")
    sys.exit(1 if fails else 0)


asyncio.run(main())
