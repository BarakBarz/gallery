"""Browser test for the add screen (menus stage 4, SPEC.md Phase 10), local-only mode.

Same setup and arguments as smoke.py:
    npm run serve &
    python3 tests/add.py http://localhost:8080/
Phone (touch): the camera button shows; three pictures and a PDF are picked, the PDF is left out
with a note, one picture is renamed and one removed, a shared date and description are given, and
the two works are saved with them (an empty year takes the date's year). Desktop: no camera
button, the drop hint shows while files are dragged over the window, and dropped files wait in
the review list. Screenshots: tests/out/add_*.png. Exits non-zero on a failed check or error.
"""
import asyncio, io, os, sys
from pathlib import Path
from PIL import Image
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
TARGET = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080/"
TH = os.environ.get("THREE_DIR", str(ROOT / "node_modules" / "three"))
OUT = ROOT / "tests" / "out"
OUT.mkdir(exist_ok=True)
fails = []


def check(name, cond, info=""):
    print(("PASS " if cond else "FAIL ") + name, info)
    if not cond:
        fails.append(name)


def png(color):
    buf = io.BytesIO()
    Image.new("RGB", (300, 200), color).save(buf, "PNG")
    return buf.getvalue()


async def open_page(browser, **context):
    ctx = await browser.new_context(**context)
    pg = await ctx.new_page()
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
            await r.fulfill(path=TH + "/" + u.split("three@0.128.0/", 1)[1])
        else:
            await r.continue_()

    await pg.route("**/*", route)
    await pg.goto(TARGET)
    await pg.wait_for_function("()=>window.S && document.getElementById('add-open')", timeout=20000)
    await pg.wait_for_timeout(1500)
    return ctx, pg, errs


async def main():
    async with async_playwright() as p:
        kw = dict(args=["--no-sandbox", "--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist", "--use-angle=swiftshader"])
        if os.environ.get("CHROME"):
            kw["executable_path"] = os.environ["CHROME"]
        b = await p.chromium.launch(**kw)

        # ------------------------------------------------------------ phone
        ctx, pg, errs = await open_page(b, viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
        before = await pg.evaluate("()=>S.w.length")
        await pg.click("#add-open")
        check("phone: camera button shown", await pg.locator("#up-camera").locator("xpath=..").is_visible())
        await pg.set_input_files("#up-images", files=[
            {"name": "sun_in-garden.png", "mimeType": "image/png", "buffer": png((200, 160, 40))},
            {"name": "sea.png", "mimeType": "image/png", "buffer": png((30, 90, 160))},
            {"name": "tree.png", "mimeType": "image/png", "buffer": png((40, 140, 80))},
            {"name": "notes.pdf", "mimeType": "application/pdf", "buffer": b"%PDF-1.4"},
        ])
        rows = pg.locator("#add-list .add-row")
        check("phone: three pictures wait, the PDF is left out", await rows.count() == 3, await rows.count())
        check("phone: a note says one file was not added", "לא נוסף" in await pg.text_content("#add-skipped"))
        names = [await rows.nth(i).locator("input").input_value() for i in range(3)]
        check("phone: names come from the files", names == ["sun in garden", "sea", "tree"], names)
        check("phone: review fills the screen", await pg.evaluate("()=>document.getElementById('add').classList.contains('screen')"))
        await rows.nth(1).locator("input").fill("ים כחול")
        await rows.nth(2).locator("button").click()
        check("phone: removing a row leaves two", await rows.count() == 2)
        check("phone: upload button counts them", await pg.text_content("#add-go") == "העלאה של 2")
        await pg.fill("#add-date", "2024-03-05")
        await pg.fill("#add-desc", "  מהחופש הגדול ")
        await pg.screenshot(path=str(OUT / "add_review_phone.png"))
        await pg.click("#add-go")
        await pg.wait_for_function(f"()=>S.w.length==={before + 2}", timeout=20000)
        new = await pg.evaluate(f"()=>S.w.slice({before}).map(w=>[w.n,w.y,w.dt,w.ds])")
        check("phone: two works with their names and the shared details",
              new == [["sun in garden", "2024", "2024-03-05", "מהחופש הגדול"], ["ים כחול", "2024", "2024-03-05", "מהחופש הגדול"]], new)
        check("phone: the works screen opens after uploading", await pg.locator("#lib").is_visible())
        await pg.click("#lib-close")
        await pg.click("#add-open")
        check("phone: add screen is back to the pick buttons", await pg.locator("#add-pick").is_visible() and not await pg.locator("#add-review").is_visible())
        await pg.reload()
        await pg.wait_for_function("()=>window.S", timeout=20000)
        await pg.wait_for_timeout(1500)
        check("phone: details kept after a reload", await pg.evaluate(f"()=>S.w.slice({before}).every(w=>w.dt==='2024-03-05' && w.ds==='מהחופש הגדול')"))
        check("phone: no console errors", not errs, errs)
        await ctx.close()

        # ------------------------------------------------------------ desktop: drop
        ctx, pg, errs = await open_page(b, viewport={"width": 1280, "height": 760})
        await pg.click("#add-open")
        check("desktop: no camera button", not await pg.locator("#up-camera").locator("xpath=..").is_visible())
        check("desktop: drag hint text shown", await pg.locator("#add-pick .desk-only").is_visible())
        await pg.click("#add-close")
        await pg.evaluate("""()=>{
            const dt = new DataTransfer();
            dt.items.add(new File([new Uint8Array([137,80,78,71])], 'drop_one.png', {type:'image/png'}));
            dt.items.add(new File([new Uint8Array([103,108,84,70])], 'statue.glb', {type:''}));
            window.__dt = dt;
            document.body.dispatchEvent(new DragEvent('dragenter', {dataTransfer: dt, bubbles: true}));
        }""")
        check("desktop: drop hint shows while dragging", await pg.locator("#drop").is_visible())
        await pg.screenshot(path=str(OUT / "add_drop_desktop.png"))
        await pg.evaluate("()=>document.body.dispatchEvent(new DragEvent('drop', {dataTransfer: window.__dt, bubbles: true, cancelable: true}))")
        check("desktop: hint gone after the drop", not await pg.locator("#drop").is_visible())
        rows = pg.locator("#add-list .add-row")
        check("desktop: dropped picture and model wait in the list", await rows.count() == 2, await rows.count())
        check("desktop: the model shows as a sculpture", await rows.nth(1).locator(".add-pic").text_content() == "🗿")
        await pg.screenshot(path=str(OUT / "add_review_desktop.png"))
        await pg.click("#add-cancel")
        check("desktop: cancel empties the list", await rows.count() == 0 and not await pg.locator("#add").is_visible())
        check("desktop: no console errors", not errs, errs)
        await ctx.close()
        await b.close()
    if fails:
        print("FAILED:", fails)
        sys.exit(1)
    print("ALL PASS")


asyncio.run(main())
