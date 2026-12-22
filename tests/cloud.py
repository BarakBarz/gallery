"""Browser test of the cloud version (Phase 3) against a fake Supabase (tests/fake_supabase.py).

Covers SPEC.md section 9, check 9 (migration), and the storage layer:
 1. Device A, local-only mode: a gallery with 2 images and 2 sculptures is saved in IndexedDB `gal`.
 2. Device A signs in as admin; "העלה את מה ששמור במכשיר לענן" uploads every work (compressed
    images + thumbnails, GLB as is) and the layout. The local copy stays.
 3. Device B (fresh browser) signs in: the gallery is the same (state and screenshot compared).
 4. Sculptures load only near their room, each file is downloaded once (device cache), and the
    offline copy opens the gallery when the cloud cannot be read.
 5. Saving: 1.5 s debounce, retry after an error, a conflict with another device asks the owner.
 6. Upload (resize to 1600 px WebP + 400 px thumbnail), rename and delete of works.
 7. Sign-out deletes the cloud copies from the device but keeps the local gallery `gal`.

Run:          python3 tests/cloud.py http://localhost:8080/   (site served as in tests/README.md)
Optional env: CHROME=/path/to/chrome
Screenshots land in tests/out/cloud_*.png. Exits non-zero on any failed check or console error.
"""
import asyncio, io, json, os, re, sys
from pathlib import Path
from playwright.async_api import async_playwright
from PIL import Image, ImageChops, ImageStat

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fake_supabase import EMAIL, PROJECT, FakeSupabase, make_glb  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
TARGET = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080/"
NODE = ROOT / "node_modules"
OUT = ROOT / "tests" / "out"
OUT.mkdir(exist_ok=True)
DESKTOP = {"width": 900, "height": 640}
# The fake server answers some requests with errors on purpose; the app logs why.
EXPECTED_CONSOLE = ("Failed to load resource",)
fails = []


def check(name, cond, info=""):
    print(("PASS " if cond else "FAIL ") + name, info)
    if not cond:
        fails.append(name)


GLB_RED = make_glb((0.8, 0.15, 0.1))
GLB_GREEN = make_glb((0.1, 0.6, 0.2))

SEED = """async ([glbRed, glbGreen]) => {
  const paint = (w, h, bg, fg) => { const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = fg;
    g.beginPath(); g.arc(w / 2, h / 2, h / 4, 0, 7); g.fill(); g.fillRect(20, 20, w / 5, h / 5);
    return c.toDataURL('image/jpeg', 0.9); };
  const bytes = (b64) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)).buffer;
  const [r0, , r2] = S.L.rooms.map((room) => room.id);
  S.w.push({ id: 'img1', n: 'שמש', y: '2024', t: 'i', r: 4 / 3, d: paint(1200, 900, '#e63946', '#ffffff') });
  S.w.push({ id: 'img2', n: 'ים', y: 'גיל 6', t: 'i', r: 4 / 3, d: paint(1200, 900, '#1d4e89', '#ffd166') });
  S.w.push({ id: 'g1', n: 'פסל אדום', y: '', t: 'g', d: bytes(glbRed) });
  S.w.push({ id: 'g2', n: 'פסל ירוק', y: '', t: 'g', d: bytes(glbGreen) });
  S.a.push({ id: 'a1', w: 'img1', p: [0.13, 1.7, -2], n: [1, 0, 0], h: 1, rid: r0, pl: 0 });
  S.a.push({ id: 'a2', w: 'img2', p: [0.13, 1.7, 2.2], n: [1, 0, 0], h: 1, rid: r0, pl: 0 });
  S.p.push({ id: 'p1', x: 5, z: 3, m: 'g1', rid: r0, ph: 1.1, r: [0, 30, 0], s: 0.8 });
  S.p.push({ id: 'p2', x: 36, z: 0, m: 'g2', rid: r2, ph: 1.1, r: [0, 0, 0], s: 1 });
  rebuild();
  setQ(S.q); // in local-only mode this also saves to IndexedDB
}"""

STAND = "()=>{px=14;pz=3;yaw=Math.PI/2}"


async def main():
    import base64
    async with async_playwright() as p:
        kw = dict(args=["--no-sandbox", "--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist", "--use-angle=swiftshader"])
        if os.environ.get("CHROME"):
            kw["executable_path"] = os.environ["CHROME"]
        browser = await p.chromium.launch(**kw)
        server = FakeSupabase()

        async def new_device(viewport=DESKTOP):
            ctx = await browser.new_context(viewport=viewport)
            mode = {"cloud": True}
            errs = []

            async def route(r):
                u = r.request.url
                if u.startswith(PROJECT):
                    await server.handle(r)
                elif u.endswith("/config.js"):
                    body = (f"window.GALLERY_CONFIG={{supabaseUrl:'{PROJECT}',supabaseAnonKey:'test-anon-key'}};" if mode["cloud"]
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
            dialogs = []

            async def on_dialog(d):
                dialogs.append(d.message)
                await d.accept()

            page.on("dialog", lambda d: asyncio.ensure_future(on_dialog(d)))
            return ctx, page, mode, errs, dialogs

        async def sign_in(page):
            await page.goto(TARGET)
            await page.wait_for_selector("#gate-email")
            await page.fill("#gate-email", EMAIL)
            await page.click("#gate button[type=submit]")
            await page.wait_for_selector("#gate-code")
            await page.fill("#gate-code", "123456")
            await page.click("#gate button[type=submit]")
            await page.wait_for_function("()=>typeof window.S==='object'", timeout=15000)

        async def until(condition, timeout=15.0):
            """Wait until a condition on the fake server holds (or the time is up)."""
            for _ in range(int(timeout * 10)):
                if condition():
                    return
                await asyncio.sleep(0.1)

        async def settled_screenshot(page, path, band=(0, 240, 900, 410), timeout=30.0):
            """Screenshot once the scene stops changing: images and sculptures load at their own pace,
            and the CI machine renders much slower than a laptop. Fixed waits were flaky there."""
            previous, still = None, 0
            for _ in range(int(timeout)):
                await page.screenshot(path=path)
                current = Image.open(path).convert("RGB").crop(band)
                if previous is not None and sum(ImageStat.Stat(ImageChops.difference(previous, current)).mean) / 3 < 0.05:
                    still += 1
                    if still >= 2:
                        return
                else:
                    still = 0
                previous = current
                await asyncio.sleep(1)

        async def wait_for(page, js, timeout=15000):
            await page.wait_for_function(js, timeout=timeout)

        sync_status = lambda page: page.evaluate("()=>document.getElementById('sync').dataset.status||''")
        editable = lambda page: page.evaluate("()=>JSON.parse(JSON.stringify({L:S.L,a:S.a,p:S.p}))")

        # ------------------------------------------------------------ 1. device A, local-only
        ctx_a, page_a, mode_a, errs_a, dialogs_a = await new_device()
        mode_a["cloud"] = False
        await page_a.goto(TARGET)
        await wait_for(page_a, "()=>typeof window.S==='object'")
        await page_a.evaluate(SEED, [base64.b64encode(GLB_RED).decode(), base64.b64encode(GLB_GREEN).decode()])
        await page_a.evaluate(STAND)
        await settled_screenshot(page_a, str(OUT / "cloud_local_before.png"))
        local_data = await editable(page_a)
        check("local: gallery has 4 works", await page_a.evaluate("()=>S.w.length") == 4)

        # ------------------------------------------------------------ 2. device A signs in, migrates
        mode_a["cloud"] = True
        await sign_in(page_a)
        await wait_for(page_a, "()=>document.getElementById('sync').dataset.status==='saved'")
        check("cloud empty at first: default layout, no works", await page_a.evaluate("()=>S.w.length===0 && S.a.length===0"))
        await page_a.click("#settings-open")
        await page_a.wait_for_selector("#migrate", state="visible")
        await page_a.screenshot(path=str(OUT / "cloud_settings_before_migrate.png"))
        await page_a.click("#migrate")
        await wait_for(page_a, "()=>document.getElementById('cloud-progress').textContent.includes('ההעברה הסתיימה')", 40000)
        await page_a.screenshot(path=str(OUT / "cloud_settings_after_migrate.png"))
        check("migration asked before replacing the cloud layout", any("יוחלפו" in d for d in dialogs_a), dialogs_a)

        g = server.gallery or {}
        check("migration: layout, hung works and pedestals in the cloud row",
              g.get("layout") == local_data["L"] and g.get("artworks") == local_data["a"] and g.get("pedestals") == local_data["p"])
        check("migration: shape version stored", g.get("v") == 1, g.get("v"))
        check("migration: all 4 works in the works table, same ids", sorted(server.works) == ["g1", "g2", "img1", "img2"], list(server.works))
        img = server.works.get("img1", {})
        check("work row keeps name and year", img.get("name") == "שמש" and img.get("year") == "2024" and img.get("kind") == "image", img)
        check("work row ratio", abs(float(img.get("ratio") or 0) - 4 / 3) < 0.01, img.get("ratio"))
        path_ok = all(re.fullmatch(r"works/%s/[0-9a-f]{32}\.(webp|jpg|glb)" % w, server.works[w]["path"]) for w in server.works)
        check("object paths are works/<id>/<contenthash>.<ext>", path_ok, [r["path"] for r in server.works.values()])
        full, full_type = server.objects.get(img.get("path"), (b"", ""))
        thumb, _ = server.objects.get(img.get("thumb_path"), (b"", ""))
        full_img, thumb_img = Image.open(io.BytesIO(full)), Image.open(io.BytesIO(thumb))
        check("image stored as WebP, at most 300 KB", full_type == "image/webp" and len(full) <= 300 * 1024, (full_type, len(full)))
        check("image at most 1600 px", max(full_img.size) <= 1600, full_img.size)
        check("thumbnail at most 400 px", max(thumb_img.size) == 400, thumb_img.size)
        check("sizes recorded for the budget", img.get("bytes") == len(full) and img.get("thumb_bytes") == len(thumb))
        glb, glb_type = server.objects.get(server.works["g1"]["path"], (b"", ""))
        check("model stored unchanged as model/gltf-binary", glb == GLB_RED and glb_type == "model/gltf-binary", glb_type)
        check("uploads were cached on the device: nothing downloaded back", server.downloads == [], server.downloads)
        local_left = await page_a.evaluate("""()=>new Promise(r=>{const q=indexedDB.open('gal',1);q.onsuccess=()=>{
            const g=q.result.transaction('k').objectStore('k').get('s');g.onsuccess=()=>r(g.result?g.result.w.length:-1)}})""")
        check("local copy in IndexedDB kept (not deleted)", local_left == 4, local_left)
        check("no console errors (device A)", not errs_a, errs_a)

        # ------------------------------------------------------------ 3. device B sees the same gallery
        ctx_b, page_b, _, errs_b, dialogs_b = await new_device()
        await sign_in(page_b)
        await wait_for(page_b, "()=>S.w.length===4 && S.a.length===2")
        check("device B: same layout, hung works and pedestals", await editable(page_b) == local_data)
        await page_b.evaluate(STAND)
        await until(lambda: {w["path"] for w in server.works.values() if w["id"] in ("img1", "img2", "g1")} <= set(server.downloads), 30)
        await settled_screenshot(page_b, str(OUT / "cloud_device_b.png"))
        a_img = Image.open(OUT / "cloud_local_before.png").convert("RGB")
        b_img = Image.open(OUT / "cloud_device_b.png").convert("RGB")
        # Compare the band with the walls, the hung works and the sculpture. Floor parquet and ceiling slats
        # get random shades on every page load, and the save mark sits in a corner, so they are left out.
        band = (0, 240, 900, 410)
        diff = ImageChops.difference(a_img.crop(band), b_img.crop(band))
        mean = sum(ImageStat.Stat(diff).mean) / 3
        check("device B looks like the local gallery (walls, art, sculpture)", mean < 1.0, f"mean pixel difference {mean:.2f}")
        downloaded = list(server.downloads)
        check("near: both full images and the red sculpture downloaded",
              {server.works["img1"]["path"], server.works["img2"]["path"], server.works["g1"]["path"]} <= set(downloaded), downloaded)
        check("far: the green sculpture in room 2 not downloaded yet", server.works["g2"]["path"] not in downloaded)
        check("each file downloaded once", len(downloaded) == len(set(downloaded)), downloaded)

        g2_path = server.works["g2"]["path"]
        await page_b.evaluate("()=>{px=36;pz=3}")
        await until(lambda: g2_path in server.downloads)
        check("walking into room 2 loads its sculpture", server.downloads.count(g2_path) == 1)
        await page_b.wait_for_timeout(1000)
        await page_b.screenshot(path=str(OUT / "cloud_room2.png"))
        await page_b.evaluate("()=>{px=4;pz=3}")
        await page_b.wait_for_timeout(1200)
        await page_b.evaluate("()=>{px=36;pz=3}")
        await page_b.wait_for_timeout(1500)
        check("coming back reloads from the device cache, no new download", server.downloads.count(server.works["g2"]["path"]) == 1,
              server.downloads)

        before = len(server.downloads)
        await page_b.reload()
        await wait_for(page_b, "()=>typeof window.S==='object' && S.w.length===4")
        await page_b.evaluate(STAND)
        await page_b.wait_for_timeout(2500)
        check("returning visit downloads nothing again", len(server.downloads) == before, server.downloads[before:])
        info = await page_b.evaluate("()=>{document.getElementById('settings-open').click();return document.getElementById('cloud').innerText}")
        check("settings show storage and first-visit download size", "מ״ב" in info and "צופה חדש" in info, info)
        await page_b.screenshot(path=str(OUT / "cloud_settings_phone_budget.png"))
        await page_b.evaluate("()=>document.getElementById('sp-close').click()")

        # Cloud unreadable (server error): the device copy opens the gallery, and the mark says the
        # server does not answer; tapping it explains (Phase 5 messages).
        server.fail_reads = True
        await page_b.reload()
        await wait_for(page_b, "()=>typeof window.S==='object' && S.a.length===2 && S.w.length===4")
        check("cloud unreadable: gallery opens from the device copy", True)
        await wait_for(page_b, "()=>document.getElementById('sync').dataset.status==='error'")
        check("cloud unreadable: save mark says the server does not answer",
              "לא עונה" in await page_b.inner_text("#sync"), await page_b.inner_text("#sync"))
        detail = await page_b.evaluate("""()=>new Promise(res=>{const a=window.alert;window.alert=t=>{window.alert=a;res(t)};
            document.getElementById('sync').click()})""")
        check("cloud unreadable: tapping the mark explains (Restore in Supabase)", "Restore" in detail, detail)
        server.fail_reads = False

        # ------------------------------------------------------------ 5. saving
        await page_b.reload()
        await wait_for(page_b, "()=>typeof window.S==='object' && S.w.length===4 && document.getElementById('sync').dataset.status==='saved'")
        writes = server.gallery_writes
        await page_b.evaluate("()=>{openPlan();sel=S.L.rooms[0].id;rotR(1)}")
        await page_b.wait_for_timeout(600)
        check("save waits for the 1.5 s debounce", server.gallery_writes == writes and await sync_status(page_b) == "pending")
        await wait_for(page_b, "()=>document.getElementById('sync').dataset.status==='saved'", 10000)
        await page_b.wait_for_timeout(500)
        check("then saves once", server.gallery_writes == writes + 1 and await sync_status(page_b) == "saved")
        check("cloud row has the edit", server.gallery["layout"]["rooms"][0]["w"] == 10, server.gallery["layout"]["rooms"][0]["w"])

        server.fail_writes = True
        await page_b.evaluate("()=>undo()")
        await wait_for(page_b, "()=>document.getElementById('sync').dataset.status==='error'", 10000)
        check("failed save shows an error and keeps the edit", await sync_status(page_b) == "error" and server.gallery["layout"]["rooms"][0]["w"] == 10)
        check("failed save (server error) says the server does not answer", "לא עונה" in await page_b.inner_text("#sync"))
        server.fail_writes = False
        await wait_for(page_b, "()=>document.getElementById('sync').dataset.status==='saved'", 15000)
        check("retry saves the edit", server.gallery["layout"]["rooms"][0]["w"] == 20)

        # A project restricted for its free quota (HTTP 402): the mark says so, tapping explains.
        server.fail_writes = True
        server.fail_status = 402
        await page_b.evaluate("()=>redo()")
        await wait_for(page_b, "()=>document.getElementById('sync').dataset.status==='error'", 10000)
        check("quota: save mark says the free quota is used up", "מכסה" in await page_b.inner_text("#sync"), await page_b.inner_text("#sync"))
        detail = await page_b.evaluate("""()=>new Promise(res=>{const a=window.alert;window.alert=t=>{window.alert=a;res(t)};
            document.getElementById('sync').click()})""")
        check("quota: tapping the mark points to Usage in Supabase", "Usage" in detail, detail)
        await page_b.screenshot(path=str(OUT / "cloud_quota_phone.png"))
        server.fail_writes = False
        server.fail_status = 500
        await wait_for(page_b, "()=>document.getElementById('sync').dataset.status==='saved'", 40000)
        # This device offline: the mark says no connection; the edit goes out when it is back.
        await page_b.context.set_offline(True)
        server.unreachable = True
        await page_b.evaluate("()=>undo()")
        await wait_for(page_b, "()=>document.getElementById('sync').dataset.status==='error'", 10000)
        check("offline: save mark says no connection", "אין חיבור" in await page_b.inner_text("#sync"), await page_b.inner_text("#sync"))
        server.unreachable = False
        await page_b.context.set_offline(False)
        await wait_for(page_b, "()=>document.getElementById('sync').dataset.status==='saved'", 15000)
        check("back online: the edit is saved", server.gallery["layout"]["rooms"][0]["w"] == 20)

        server.touch_from_other_device()
        await page_b.evaluate("()=>redo()")
        await wait_for(page_b, "()=>document.getElementById('sync').dataset.status==='saved'", 15000)
        check("conflict with another device asks the owner", any("ממכשיר אחר" in d for d in dialogs_b), dialogs_b)
        check("owner kept this device's version", server.gallery["layout"]["rooms"][0]["w"] == 10)
        await page_b.evaluate("()=>closePlan()")

        # ------------------------------------------------------------ 6. upload, rename, delete
        big = io.BytesIO()
        Image.new("RGB", (3000, 2000), (40, 120, 200)).save(big, "PNG")
        await page_b.click("#settings-open")
        await page_b.click("#add-open")
        await page_b.set_input_files("#up-images", files=[{"name": "ציור חדש.png", "mimeType": "image/png", "buffer": big.getvalue()}])
        check("add: picked file waits in the review list", await page_b.locator("#add-list .add-row").count() == 1)
        await page_b.fill("#add-year", "גיל 7")
        await page_b.fill("#add-desc", "מהחופש")
        await page_b.click("#add-go")
        await wait_for(page_b, "()=>document.getElementById('cloud-progress').textContent.includes('ההעלאה הסתיימה')", 20000)
        new_ids = [i for i in server.works if i not in ("img1", "img2", "g1", "g2")]
        check("upload: one new work row", len(new_ids) == 1, new_ids)
        row = server.works[new_ids[0]] if new_ids else {}
        up_full = Image.open(io.BytesIO(server.objects[row["path"]][0])) if row else None
        up_thumb = Image.open(io.BytesIO(server.objects[row["thumb_path"]][0])) if row else None
        check("upload: resized to 1600 x 1067 and 400 px thumbnail", up_full and up_full.size == (1600, 1067) and up_thumb.size == (400, 267),
              (up_full and up_full.size, up_thumb and up_thumb.size))
        check("upload: name without extension", row.get("name") == "ציור חדש", row.get("name"))
        check("upload: shared year and description saved", row.get("year") == "גיל 7" and row.get("description") == "מהחופש",
              (row.get("year"), row.get("description")))
        await page_b.click("#add-open")
        await page_b.set_input_files("#up-model", files=[{"name": "scan.glb", "mimeType": "", "buffer": GLB_GREEN}])
        await page_b.click("#add-go")
        await wait_for(page_b, "()=>S.w.length===6", 20000)
        model_rows = [r for r in server.works.values() if r["kind"] == "model"]
        check("model upload: stored with the GLB type", len(model_rows) == 3 and all(server.objects[r["path"]][1] == "model/gltf-binary" for r in model_rows))
        await page_b.click("#add-open")
        await page_b.set_input_files("#up-model", files=[{"name": "notes.glb", "mimeType": "", "buffer": b"not a model at all"}])
        await page_b.click("#add-go")
        await wait_for(page_b, "()=>document.getElementById('cloud-progress').textContent.includes('לא הועלו')", 10000)
        check("a file that is not a GLB is refused", await page_b.evaluate("()=>S.w.length") == 6)

        await page_b.locator("#wl .wc").first.click()
        name_input = page_b.locator("#we-name")
        await name_input.fill("שמש גדולה")
        await name_input.dispatch_event("change")
        await until(lambda: server.works["img1"]["name"] == "שמש גדולה", 10)
        check("rename saved to the works table", server.works["img1"]["name"] == "שמש גדולה", server.works["img1"]["name"])
        await page_b.fill("#we-desc", "  צויר בגינה  ")
        await page_b.dispatch_event("#we-desc", "change")
        await page_b.fill("#we-date", "2024-03-05")
        await page_b.dispatch_event("#we-date", "change")
        await until(lambda: server.works["img1"].get("made_on") == "2024-03-05", 10)
        check("description and date saved to the works table (migration 0006)",
              server.works["img1"].get("description") == "צויר בגינה" and server.works["img1"].get("made_on") == "2024-03-05",
              {k: server.works["img1"].get(k) for k in ("description", "made_on", "year")})

        doomed = server.works[new_ids[0]] if new_ids else {}
        await page_b.locator("#we button").first.click()  # back to the grid
        await page_b.locator("#wl .wc").nth(4).click()
        await page_b.click("#we-delete")
        # Delete saves the gallery first, then removes the row, then the files: wait for the last step.
        await until(lambda: doomed.get("thumb_path") not in server.objects, 15)
        check("delete asks first", any("למחוק" in d for d in dialogs_b))
        check("delete removes the row and both files", new_ids and new_ids[0] not in server.works
              and doomed.get("path") not in server.objects and doomed.get("thumb_path") not in server.objects)
        await page_b.screenshot(path=str(OUT / "cloud_settings_works.png"))
        check("no console errors (device B)", not errs_b, errs_b)

        # ------------------------------------------------------------ 7. sign-out forgets cloud copies, keeps `gal`
        await page_a.click("#sign-out")
        await page_a.wait_for_selector("#gate-google", timeout=10000)
        left = await page_a.evaluate("""async()=>({caches:await caches.keys(),dbs:(await indexedDB.databases()).map(d=>d.name)})""")
        check("sign-out deletes cached files and the offline copy", "gallery-files-v1" not in left["caches"] and "gal-cloud" not in left["dbs"], left)
        check("sign-out keeps the local-only gallery", "gal" in left["dbs"], left)

        # Phone-sized look at the cloud settings (mobile first).
        ctx_c, page_c, _, errs_c, _ = await new_device({"width": 390, "height": 844})
        await sign_in(page_c)
        await wait_for(page_c, "()=>S.w.length>=4")
        await page_c.wait_for_timeout(1500)
        await page_c.screenshot(path=str(OUT / "cloud_phone_3d.png"))
        await page_c.click("#settings-open")
        await page_c.wait_for_timeout(300)
        await page_c.screenshot(path=str(OUT / "cloud_phone_settings.png"))
        check("no console errors (phone)", not errs_c, errs_c)
        await browser.close()
    print("ALL PASSED" if not fails else f"{len(fails)} FAILED: {fails}")
    sys.exit(1 if fails else 0)


asyncio.run(main())
