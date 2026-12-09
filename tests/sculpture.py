"""Browser test of the closer look at a sculpture (SPEC.md Phase 7).

 1. Viewer on a phone-sized touch screen, against the fake Supabase of tests/fake_supabase.py: taps a
    sculpture standing in front of it; the overlay shows it alone with its name and year, turned as on
    its pedestal. One finger drags (the orientation changes), two fingers pinch (the distance changes,
    within fit .. 4x closer) and twist (it rolls), a double tap and "⟲ איפוס" reset it, ✕ closes it.
    While it is open the gallery does not draw, and nothing is drawn while nothing moves.
    The back gesture and Escape close it too, and the page stays.
 2. A sculpture in another room, not loaded by the gallery yet: opening it downloads its file once;
    walking there afterwards takes it from the device cache. No file is downloaded twice.
 3. Desktop, local-only mode: mouse drag turns, the wheel zooms within the limits.
 4. Compressed GLB files (Draco and Meshopt, as scans and photo-to-3D tools make them) load whole
    and show in the closer look. Fixtures: tests/fixtures/figure-*.glb.

Touches are real touch events sent through the Chrome DevTools protocol (several fingers at once).

Run:          python3 tests/sculpture.py http://localhost:8080/   (site served as in tests/README.md)
Optional env: CHROME=/path/to/chrome
Screenshots land in tests/out/sculpture_*.png. Exits non-zero on any failed check or console error.
"""
import asyncio, json, math, os, struct, sys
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
DESKTOP = {"width": 900, "height": 640}
CENTER = (PHONE["width"] / 2, PHONE["height"] / 2)
EXPECTED_CONSOLE = ("Failed to load resource",)
fails = []


def check(name, cond, info=""):
    print(("PASS " if cond else "FAIL ") + name, info)
    if not cond:
        fails.append(name)


def make_figure():
    """A small GLB 'figure' made of colored boxes (body, head, arm, base), so a turn is easy to see."""
    boxes = [  # center, size, color
        ((0, 0.0, 0), (0.5, 0.8, 0.3), (0.85, 0.25, 0.2)),
        ((0, 0.6, 0), (0.35, 0.35, 0.35), (0.95, 0.8, 0.3)),
        ((0.4, 0.15, 0), (0.3, 0.12, 0.12), (0.2, 0.5, 0.85)),
        ((0, -0.5, 0.1), (0.7, 0.15, 0.6), (0.25, 0.65, 0.35)),
    ]
    faces = [((1, 0, 0), (0, 1, 0)), ((-1, 0, 0), (0, 1, 0)), ((0, 1, 0), (0, 0, 1)),
             ((0, -1, 0), (0, 0, 1)), ((0, 0, 1), (0, 1, 0)), ((0, 0, -1), (0, 1, 0))]
    binary, views, accessors, meshes, nodes, materials = b"", [], [], [], [], []
    for b, (center, size, color) in enumerate(boxes):
        positions, normals, indices = [], [], []
        for n, up in faces:
            right = (up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0])
            base = len(positions)
            for su, sr in ((-1, -1), (-1, 1), (1, 1), (1, -1)):
                positions.append(tuple(center[i] + 0.5 * size[i] * (n[i] + su * up[i] + sr * right[i]) for i in range(3)))
                normals.append(n)
            indices += [base, base + 1, base + 2, base, base + 2, base + 3]
        chunks = [b"".join(struct.pack("<3f", *p) for p in positions), b"".join(struct.pack("<3f", *p) for p in normals),
                  struct.pack(f"<{len(indices)}H", *indices)]
        first = len(accessors)
        for kind, chunk in zip(("VEC3", "VEC3", "SCALAR"), chunks):
            views.append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(chunk)})
            acc = {"bufferView": len(views) - 1, "componentType": 5126 if kind == "VEC3" else 5123,
                   "count": len(positions) if kind == "VEC3" else len(indices), "type": kind}
            if len(accessors) == first:
                acc["min"] = [min(p[i] for p in positions) for i in range(3)]
                acc["max"] = [max(p[i] for p in positions) for i in range(3)]
            accessors.append(acc)
            binary += chunk + b"\0" * (-len(chunk) % 4)
        materials.append({"pbrMetallicRoughness": {"baseColorFactor": [*color, 1], "metallicFactor": 0, "roughnessFactor": 0.7}})
        meshes.append({"primitives": [{"attributes": {"POSITION": first, "NORMAL": first + 1}, "indices": first + 2, "material": b}]})
        nodes.append({"mesh": b})
    doc = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": list(range(len(nodes)))}], "nodes": nodes,
           "meshes": meshes, "materials": materials, "buffers": [{"byteLength": len(binary)}],
           "bufferViews": views, "accessors": accessors}
    js = json.dumps(doc).encode()
    js += b" " * (-len(js) % 4)
    body = struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(binary), 0x004E4942) + binary
    return struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body


def room(rid, kind, name, x, z, w, d, pillar):
    return {"id": rid, "k": kind, "n": name, "x": x, "z": z, "w": w, "d": d, "h": 4, "wall": "#ece6da",
            "floor": "parquet", "ceil": "wood", "pil": {"on": 1 if pillar else 0, "s": 2}}


def seed(server):
    """Two rooms; a sculpture in each. Room 1 x 0..20, room 2 x 26..46, both z -5..5."""
    glb = make_figure()
    for wid, name, year, path in (("g1", "דמות", "גיל 7", "works/g1/aaaa.glb"), ("g2", "דמות ירוקה", "2025", "works/g2/bbbb.glb")):
        server.objects[path] = (glb, "model/gltf-binary")
        server.works[wid] = {"id": wid, "name": name, "year": year, "kind": "model", "path": path,
                             "thumb_path": None, "ratio": None, "bytes": len(glb), "thumb_bytes": None}
    server.gallery = {"id": 1, "v": 1, "updated_at": stamp(),
                      "layout": {"rooms": [room("r1", "room", "חדר 1", 0, -5, 20, 10, True),
                                           room("c1", "cor", "מסדרון", 20, -1.25, 6, 2.5, False),
                                           room("r2", "room", "חדר 2", 26, -5, 20, 10, True)], "doors": []},
                      "artworks": [],
                      "pedestals": [{"id": "p1", "x": 5, "z": 3, "m": "g1", "rid": "r1", "ph": 1.1, "r": [0, 90, 0], "s": 0.8},
                                    {"id": "p2", "x": 40, "z": 3, "m": "g2", "rid": "r2", "ph": 1.1, "r": [30, 0, 0], "s": 1}]}


def quat_from_euler_deg(x, y, z):
    x, y, z = (math.radians(v) / 2 for v in (x, y, z))
    c1, c2, c3, s1, s2, s3 = math.cos(x), math.cos(y), math.cos(z), math.sin(x), math.sin(y), math.sin(z)
    return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3]


def same_turn(a, b, tol=1e-6):
    return a is not None and abs(abs(sum(x * y for x, y in zip(a, b))) - 1) < tol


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
                    # GLTFLoader and the Draco and Meshopt decoders, served from node_modules.
                    await r.fulfill(path=str(NODE / "three" / u.split("three@0.128.0/", 1)[1]))
                else:
                    await r.continue_()

            await ctx.route("**/*", route)
            page = await ctx.new_page()
            page.on("console", lambda m: errs.append(m.text) if m.type == "error" and not m.text.startswith(EXPECTED_CONSOLE) else None)
            page.on("pageerror", lambda e: errs.append(str(e)))
            return ctx, page, errs

        async def wait_for(page, js, timeout=15000):
            await page.wait_for_function(js, timeout=timeout)

        visible = lambda page, sel: page.evaluate(
            "(s)=>{const e=document.querySelector(s); if(!e) return false; const r=e.getBoundingClientRect();"
            " return r.width>0 && r.height>0 && getComputedStyle(e).visibility!=='hidden'}", sel)

        # ------------------------------------------------------------ 1. viewer on a phone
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
        await wait_for(pg, "()=>typeof window.S==='object' && S.p.length===2 && document.body.classList.contains('viewer')", 20000)
        # Stand 4 m in front of pedestal p1 (5, 3), looking toward +z (yaw pi), so it is in the middle.
        await ev("()=>{px=5;pz=-1;yaw=Math.PI}")
        g1, g2 = server.works["g1"]["path"], server.works["g2"]["path"]
        for _ in range(100):
            if g1 in server.downloads:
                break
            await pg.wait_for_timeout(100)
        await pg.wait_for_timeout(800)
        check("gallery loaded the near sculpture, not the far one", g1 in server.downloads and g2 not in server.downloads, server.downloads)
        await pg.screenshot(path=str(OUT / "sculpture_gallery_phone.png"))

        async def touch(kind, points):
            await cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [
                {"x": x, "y": y, "id": i, "radiusX": 4, "radiusY": 4, "force": 1} for i, (x, y) in enumerate(points)]})

        async def gesture(start, end, steps=10):
            """Move one or more fingers in a straight line from start to end positions."""
            await touch("touchStart", start)
            for s in range(1, steps + 1):
                t = s / steps
                await touch("touchMove", [(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) for a, b in zip(start, end)])
                await pg.wait_for_timeout(16)
            await touch("touchEnd", [])
            await pg.wait_for_timeout(150)

        async def frames_while_still(ms=600):
            before = await ev("()=>R3")
            await pg.wait_for_timeout(ms)
            return await ev("()=>R3") - before

        gallery_frames = await frames_while_still()
        check("gallery draws while walking around", gallery_frames > 3, gallery_frames)

        await pg.touchscreen.tap(*CENTER)
        await wait_for(pg, "()=>WV().open && WV().loaded")
        info = await ev("()=>WV()")
        check("tap on the sculpture opens the closer look", info["open"] and await visible(pg, "#work-view.wv-3d"))
        check("closer look: name and year", (await pg.inner_text("#work-view .wv-caption")).split() == ["דמות", "גיל", "7"],
              await pg.inner_text("#work-view .wv-caption"))
        check("closer look: reset and close buttons", await visible(pg, ".wv-reset") and await visible(pg, ".wv-close"))
        check("closer look: canvas raised over the gallery buttons", await ev("()=>document.body.classList.contains('sculpture-open')"))
        start = quat_from_euler_deg(0, 90, 0)
        check("start view: turned as on its pedestal (r = 0, 90, 0)", same_turn(info["orientation"], start), info["orientation"])
        check("start view: zoom 1, the whole sculpture fits", info["zoom"] == 1 and abs(info["distance"] - info["fitDistance"]) < 1e-9, info)
        check("model clone from the gallery: no new download", server.downloads.count(g1) == 1, server.downloads)
        await pg.wait_for_timeout(200)
        still = await frames_while_still()
        check("nothing drawn while nothing moves (gallery paused too)", still == 0, still)
        await pg.screenshot(path=str(OUT / "sculpture_start_phone.png"))

        # One finger drag: turns.
        renders = info["renders"]
        await gesture([(120, 420)], [(280, 360)])
        info = await ev("()=>WV()")
        check("drag turns the sculpture", not same_turn(info["orientation"], start, 1e-3), info["orientation"])
        check("drag draws only while moving", info["renders"] > renders and await frames_while_still(300) == 0, info["renders"] - renders)
        await pg.screenshot(path=str(OUT / "sculpture_turned_phone.png"))
        turned = info["orientation"]

        # Two fingers apart: closer, then far apart: clamped at 4x.
        await gesture([(160, 420), (230, 420)], [(110, 420), (280, 420)])
        info = await ev("()=>WV()")
        check("pinch out zooms in", 1.5 < info["zoom"] < 4 and info["distance"] < info["fitDistance"], info)
        check("pinch keeps the turn", same_turn(info["orientation"], turned, 1e-3))
        await gesture([(170, 420), (220, 420)], [(20, 420), (370, 420)])
        await gesture([(170, 420), (220, 420)], [(20, 420), (370, 420)])
        info = await ev("()=>WV()")
        check("zoom stops at 4x closer", info["zoom"] == 4 and abs(info["distance"] - info["fitDistance"] / 4) < 1e-9, info)
        await pg.screenshot(path=str(OUT / "sculpture_zoomed_phone.png"))
        await gesture([(40, 420), (350, 420)], [(180, 420), (210, 420)])
        await gesture([(40, 420), (350, 420)], [(180, 420), (210, 420)])
        info = await ev("()=>WV()")
        check("pinch in stops at the fit", info["zoom"] == 1 and abs(info["distance"] - info["fitDistance"]) < 1e-9, info)

        # Two-finger twist: rolls around the line of sight.
        before = info["orientation"]
        await gesture([(120, 420), (270, 420)], [(195 - 53, 420 - 53), (195 + 53, 420 + 53)])
        info = await ev("()=>WV()")
        check("twist rolls the sculpture", not same_turn(info["orientation"], before, 1e-3))

        # Double tap resets.
        await pg.touchscreen.tap(195, 500)
        await pg.wait_for_timeout(80)
        await pg.touchscreen.tap(197, 502)
        await pg.wait_for_timeout(150)
        info = await ev("()=>WV()")
        check("double tap resets to the start view", same_turn(info["orientation"], start) and info["zoom"] == 1, info)

        # Turn and zoom again, then "⟲ איפוס".
        await gesture([(100, 300)], [(250, 500)])
        await gesture([(160, 420), (230, 420)], [(110, 420), (280, 420)])
        check("turned and zoomed again", await ev("()=>WV().zoom>1"))
        await pg.tap(".wv-reset")
        await pg.wait_for_timeout(150)
        info = await ev("()=>WV()")
        check("⟲ איפוס resets to the start view", same_turn(info["orientation"], start) and info["zoom"] == 1, info)

        # ✕ closes, the gallery draws again, and nothing was downloaded twice.
        await pg.tap(".wv-close")
        await pg.wait_for_timeout(300)
        check("✕ closes", not (await ev("()=>WV()"))["open"] and await ev("()=>document.getElementById('work-view').hidden"))
        check("canvas back under the gallery buttons", not await ev("()=>document.body.classList.contains('sculpture-open')"))
        check("gallery draws again after closing", await frames_while_still() > 3)
        url = pg.url

        # The back gesture closes it, and the page stays.
        await pg.touchscreen.tap(*CENTER)
        await wait_for(pg, "()=>WV().open")
        await pg.go_back()
        await wait_for(pg, "()=>!WV().open && document.getElementById('work-view').hidden")
        check("back gesture closes it and the app stays", pg.url == url and await ev("()=>typeof S==='object' && S.p.length===2"), pg.url)
        await pg.touchscreen.tap(*CENTER)
        await wait_for(pg, "()=>WV().open")
        await pg.keyboard.press("Escape")
        await wait_for(pg, "()=>!WV().open")
        check("Escape closes it", True)
        await pg.wait_for_timeout(300)
        # After Escape the history step is undone too: one more back leaves the overlay closed and the app open.
        check("no stray history entries", await ev("()=>history.state===null"), await ev("()=>history.state"))

        # ------------------------------------------------------------ 2. a sculpture not loaded yet
        check("far sculpture still not downloaded", g2 not in server.downloads)
        await ev("()=>openWV('ped','p2')")
        await wait_for(pg, "()=>WV().open && WV().loaded")
        info = await ev("()=>WV()")
        check("far sculpture: downloaded once for the closer look", server.downloads.count(g2) == 1, server.downloads)
        check("far sculpture: start view r = 30, 0, 0", same_turn(info["orientation"], quat_from_euler_deg(30, 0, 0)), info["orientation"])
        check("far sculpture: caption", "דמות ירוקה" in await pg.inner_text("#work-view .wv-caption"))
        await pg.screenshot(path=str(OUT / "sculpture_far_phone.png"))
        await pg.tap(".wv-close")
        await wait_for(pg, "()=>!WV().open")
        # Walk into room 2: the gallery loads it from the device cache.
        await ev("()=>{px=40;pz=-1;yaw=Math.PI}")
        await pg.wait_for_timeout(2500)
        await pg.touchscreen.tap(*CENTER)
        await wait_for(pg, "()=>WV().open && WV().loaded")
        await pg.tap(".wv-close")
        check("no file downloaded twice", server.downloads.count(g1) == 1 and server.downloads.count(g2) == 1, server.downloads)
        check("viewer: nothing written to the cloud", server.gallery_writes == 0)
        check("no console errors (phone)", not errs, errs)
        await ctx.close()

        # ------------------------------------------------------------ 3. desktop, local-only mode, mouse
        ctx, pg, errs = await new_page(DESKTOP, False, False)
        ev = pg.evaluate
        await pg.goto(TARGET)
        await wait_for(pg, "()=>typeof window.S==='object'")
        glb = list(make_figure())
        await ev("""(bytes)=>{const r0=S.L.rooms[0].id;
            S.w.push({id:'g9',n:'פסל',y:'2026',t:'g',d:new Uint8Array(bytes).buffer});
            S.p.push({id:'p9',x:5,z:3,m:'g9',rid:r0,ph:1.1,r:[0,0,0],s:1}); rebuild();}""", glb)
        await ev("()=>openWV('ped','p9')")
        await wait_for(pg, "()=>WV().open && WV().loaded")
        before = await ev("()=>WV()")
        await pg.mouse.move(300, 320)
        await pg.mouse.down()
        await pg.mouse.move(420, 300, steps=8)
        await pg.mouse.up()
        info = await ev("()=>WV()")
        check("desktop: mouse drag turns", not same_turn(info["orientation"], before["orientation"], 1e-3))
        await pg.mouse.wheel(0, -300)
        await pg.wait_for_timeout(200)
        zoomed = (await ev("()=>WV()"))["zoom"]
        check("desktop: wheel up zooms in", zoomed > 1.3, zoomed)
        for _ in range(10):
            await pg.mouse.wheel(0, -500)
        await pg.wait_for_timeout(200)
        check("desktop: wheel zoom stops at 4x", (await ev("()=>WV()"))["zoom"] == 4)
        for _ in range(10):
            await pg.mouse.wheel(0, 500)
        await pg.wait_for_timeout(200)
        check("desktop: wheel out stops at the fit", (await ev("()=>WV()"))["zoom"] == 1)
        await pg.mouse.dblclick(450, 320)
        await pg.wait_for_timeout(150)
        check("desktop: double click resets", same_turn((await ev("()=>WV()"))["orientation"], [0, 0, 0, 1]))
        await pg.screenshot(path=str(OUT / "sculpture_desktop.png"))
        await pg.keyboard.press("Escape")
        await wait_for(pg, "()=>!WV().open")
        check("no console errors (desktop)", not errs, errs)
        await ctx.close()

        # ------------------------------------------------------------ 4. compressed GLB files (Draco, Meshopt)
        # Scans and photo-to-3D tools often save compressed files; r128 needs a decoder for them.
        ctx, pg, errs = await new_page(DESKTOP, False, False)
        ev = pg.evaluate
        await pg.goto(TARGET)
        await wait_for(pg, "()=>typeof window.S==='object'")
        for kind in ("draco", "meshopt"):
            data = list((ROOT / "tests" / "fixtures" / f"figure-{kind}.glb").read_bytes())
            meshes = await ev("""async (bytes)=>{const m=await import('./src/artworks.js');
                const model=await m.parseModel(new Uint8Array(bytes).buffer); let n=0;
                model.traverse((o)=>{if(o.isMesh&&o.geometry.attributes.position.count>0)n++;}); return n;}""", data)
            check(f"{kind}-compressed GLB loads with all 4 parts", meshes == 4, meshes)
        data = list((ROOT / "tests" / "fixtures" / "figure-draco.glb").read_bytes())
        await ev("""(bytes)=>{const r0=S.L.rooms[0].id;
            S.w.push({id:'g8',n:'סריקה',y:'2026',t:'g',d:new Uint8Array(bytes).buffer});
            S.p.push({id:'p8',x:5,z:3,m:'g8',rid:r0,ph:1.1,r:[0,0,0],s:1}); rebuild();}""", data)
        await ev("()=>openWV('ped','p8')")
        await wait_for(pg, "()=>WV().open && WV().loaded")
        await pg.screenshot(path=str(OUT / "sculpture_draco.png"))
        await pg.keyboard.press("Escape")
        check("no console errors (compressed)", not errs, errs)
        await ctx.close()
        await browser.close()

    print("ALL PASSED" if not fails else f"{len(fails)} FAILED: {fails}")
    sys.exit(1 if fails else 0)


asyncio.run(main())
