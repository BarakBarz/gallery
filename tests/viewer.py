"""Browser test of Phase 4 against a fake Supabase (tests/fake_supabase.py): the admin's Share screen
and viewer mode. SPEC.md section 9, check 10, plus the browser side of checks 5 and 6.

 1. Admin (desktop): a small gallery is uploaded to the fake cloud through the real migration button.
 2. Admin opens "שיתוף וצופים", creates a link for 2 people. Only the SHA-256 hash reaches the server;
    the link is shown once and copied.
 3. A guest opens the link on a phone: the token leaves the address bar at once, the guest signs in
    with an email code, the invite is redeemed, and the gallery opens in viewer mode.
 4. Check 10, phone-sized: the viewer walks (joystick), looks (drag), switches view, opens a work for
    a larger look, sees a read-only map, and sees no edit control anywhere. Nothing is written.
 5. Admin sees the link used 1 of 2 and the guest in the viewers list, removes the guest and revokes
    the link. The guest's next visit shows "no access".

Run:          python3 tests/viewer.py http://localhost:8080/   (site served as in tests/README.md)
Optional env: CHROME=/path/to/chrome
Screenshots land in tests/out/viewer_*.png. Exits non-zero on any failed check or console error.
"""
import asyncio, base64, hashlib, os, sys
from pathlib import Path
from urllib.parse import urlparse
from playwright.async_api import async_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fake_supabase import EMAIL, PROJECT, FakeSupabase, make_glb  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
TARGET = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080/"
NODE = ROOT / "node_modules"
OUT = ROOT / "tests" / "out"
OUT.mkdir(exist_ok=True)
DESKTOP = {"width": 900, "height": 640}
PHONE = {"width": 390, "height": 844}
GUEST = "guest@example.com"
EXPECTED_CONSOLE = ("Failed to load resource",)
fails = []


def check(name, cond, info=""):
    print(("PASS " if cond else "FAIL ") + name, info)
    if not cond:
        fails.append(name)


# A local-only gallery: one painting facing the first room's left wall, one sculpture.
SEED = """async (glb) => {
  const c = document.createElement('canvas'); c.width = 800; c.height = 600;
  const g = c.getContext('2d'); g.fillStyle = '#e63946'; g.fillRect(0, 0, 800, 600);
  g.fillStyle = '#fff'; g.beginPath(); g.arc(400, 300, 150, 0, 7); g.fill();
  const bytes = Uint8Array.from(atob(glb), (ch) => ch.charCodeAt(0)).buffer;
  const r0 = S.L.rooms[0].id;
  S.w.push({ id: 'img1', n: 'שמש', y: '2024', t: 'i', r: 4 / 3, d: c.toDataURL('image/jpeg', 0.9) });
  S.w.push({ id: 'g1', n: 'פסל', y: 'גיל 6', t: 'g', d: bytes });
  S.a.push({ id: 'a1', w: 'img1', p: [0.13, 1.6, -2], n: [1, 0, 0], h: 1.6, rid: r0, pl: 0 });
  S.p.push({ id: 'p1', x: 5, z: 3, m: 'g1', rid: r0, ph: 1.1, r: [0, 0, 0], s: 0.8 });
  rebuild();
  setQ(S.q);
}"""
# Stand 3 m in front of the painting, looking straight at it (yaw pi/2 looks toward -x).
FACE_ART = "()=>{px=3;pz=-2;yaw=Math.PI/2}"


async def main():
    async with async_playwright() as p:
        kw = dict(args=["--no-sandbox", "--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist", "--use-angle=swiftshader"])
        if os.environ.get("CHROME"):
            kw["executable_path"] = os.environ["CHROME"]
        browser = await p.chromium.launch(**kw)
        server = FakeSupabase()
        server.role = None  # roles from the admins list and the viewers table, per signed-in email

        async def new_device(viewport, phone=False):
            ctx = await browser.new_context(viewport=viewport, has_touch=phone, is_mobile=phone)
            mode = {"cloud": True}
            errs, dialogs = [], []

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
            await ctx.grant_permissions(["clipboard-read", "clipboard-write"])
            page = await ctx.new_page()
            page.on("console", lambda m: errs.append(m.text) if m.type == "error" and not m.text.startswith(EXPECTED_CONSOLE) else None)
            page.on("pageerror", lambda e: errs.append(str(e)))

            async def on_dialog(d):
                dialogs.append(d.message)
                await d.accept()

            page.on("dialog", lambda d: asyncio.ensure_future(on_dialog(d)))
            return ctx, page, mode, errs, dialogs

        async def sign_in(page, email, url=TARGET):
            await page.goto(url)
            await page.wait_for_selector("#gate-email")
            await page.fill("#gate-email", email)
            await page.click("#gate button[type=submit]")
            await page.wait_for_selector("#gate-code")
            await page.fill("#gate-code", "123456")
            await page.click("#gate button[type=submit]")

        async def wait_for(page, js, timeout=15000):
            await page.wait_for_function(js, timeout=timeout)

        visible = lambda page, sel: page.evaluate(
            "(s)=>{const e=document.querySelector(s); if(!e) return false; const r=e.getBoundingClientRect();"
            " return r.width>0 && r.height>0 && getComputedStyle(e).visibility!=='hidden'}", sel)

        # ------------------------------------------------------------ 1. admin uploads a gallery
        ctx_a, admin, mode_a, errs_a, dialogs_a = await new_device(DESKTOP)
        mode_a["cloud"] = False
        await admin.goto(TARGET)
        await wait_for(admin, "()=>typeof window.S==='object'")
        await admin.evaluate(SEED, base64.b64encode(make_glb((0.8, 0.15, 0.1))).decode())
        # The local save is written in the background; leave the page only once it is stored.
        await wait_for(admin, """async()=>{const lo=await import('./src/storage/local.js'); const s=await lo.loadState();
            return !!s && s.w.length===2}""")
        mode_a["cloud"] = True
        await sign_in(admin, EMAIL)
        await wait_for(admin, "()=>document.getElementById('sync').dataset.status==='saved'")
        await admin.click("#settings-open")
        await admin.wait_for_selector("#migrate", state="visible")
        await admin.click("#migrate")
        await wait_for(admin, "()=>document.getElementById('cloud-progress').textContent.includes('ההעברה הסתיימה')", 40000)
        check("admin: gallery in the fake cloud", sorted(server.works) == ["g1", "img1"] and server.gallery is not None)

        # ------------------------------------------------------------ 2. Share: create a link
        await admin.click("#share-open")
        await admin.wait_for_selector("#share-create")
        check("share: settings panel closed, share panel open", await visible(admin, "#share") and not await visible(admin, "#sp"))
        check("share: empty lists say so", "עדיין לא נוצרו קישורים" in await admin.inner_text("#share"))
        await admin.fill("#share-label", "  סבא   וסבתא ")
        await admin.fill("#share-uses", "2")
        await admin.click("#share-create")
        await admin.wait_for_selector("#share-link")
        link = await admin.input_value("#share-link")
        token = urlparse(link).fragment.removeprefix("invite=")
        check("share: link is the page with #invite=<43-char token>",
              link.startswith(TARGET.rstrip("/")) and len(token) == 43 and "?" not in link, link)
        rows = list(server.invites.values())
        check("share: one invite stored", len(rows) == 1)
        row = rows[0] if rows else {}
        check("share: only the SHA-256 hash stored, never the token",
              row.get("token_hash") == hashlib.sha256(token.encode()).hexdigest() and token not in str(row), row)
        check("share: label cleaned, limit 2, expiry left to the database",
              row.get("label") == "סבא וסבתא" and row.get("max_uses") == 2, row)
        check("share: token never in a request URL", not any(token in c[1] + "?" + c[2] for c in server.calls))
        await admin.click("#share-copy")
        await wait_for(admin, "()=>document.getElementById('share-copy').textContent.includes('הועתק')")
        check("share: copy puts the link on the clipboard", await admin.evaluate("()=>navigator.clipboard.readText()") == link)
        await admin.screenshot(path=str(OUT / "viewer_share_link_desktop.png"))
        listed = await admin.inner_text("#share-invites")
        check("share: link listed as active, 0 of 2", "סבא וסבתא" in listed and "פעיל" in listed and "נכנסו 0 מתוך 2" in listed, listed)
        await admin.click("#share button:has-text('סגור')")
        check("share: closing forgets the link", not await visible(admin, "#share") and await admin.evaluate("()=>!document.getElementById('share-link')"))
        check("no console errors (admin share)", not errs_a, errs_a)

        # ------------------------------------------------------------ 3. guest opens the link on a phone
        ctx_v, guest, _, errs_v, _ = await new_device(PHONE, phone=True)
        await guest.goto(link)
        await guest.wait_for_selector("#gate-email")
        check("guest: token removed from the address bar (check 6)", token not in guest.url and "#" not in guest.url, guest.url)
        check("guest: sign-in screen mentions the invite", "קיבלתם הזמנה" in await guest.inner_text("#gate"))
        calls_before = len(server.calls)
        await guest.fill("#gate-email", GUEST)
        await guest.click("#gate button[type=submit]")
        await guest.wait_for_selector("#gate-code")
        await guest.fill("#gate-code", "123456")
        await guest.click("#gate button[type=submit]")
        await wait_for(guest, "()=>typeof window.S==='object' && S.w.length===2", 20000)
        check("guest: redeemed, now a viewer", server.viewers.get(GUEST, {}).get("revoked") is False, server.viewers)
        check("guest: one use counted", row.get("uses") == 1, row.get("uses"))
        check("guest: token never in a request URL (check 6)", not any(token in c[1] + "?" + c[2] for c in server.calls))
        check("guest: viewer mode", await guest.evaluate("()=>document.body.classList.contains('viewer')"))
        check("guest: same gallery as the admin", await guest.evaluate("()=>S.a.length===1 && S.p.length===1 && S.a[0].w==='img1'"))

        # ------------------------------------------------------------ 4. check 10 on a phone
        await guest.wait_for_timeout(1500)
        await guest.screenshot(path=str(OUT / "viewer_3d_phone.png"))
        for sel in ("#u1", "#r1", "#menu-open", "#lib-open", "#add-open"):
            check(f"viewer: {sel} hidden", not await visible(guest, sel))
        for sel in ("#settings-open", "#vb", "#plan-open", "#stick"):
            check(f"viewer: {sel} shown", await visible(guest, sel))
        check("viewer: map button says map", "מפה" in await guest.inner_text("#plan-open"))
        check("viewer: help line explains tapping a work", "הגדלה" in await guest.inner_text("#h"))

        # Walk with the joystick: drag the knob up (forward) for a moment.
        start = await guest.evaluate("()=>[px,pz]")
        box = await guest.locator("#stick").bounding_box()
        cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        await guest.mouse.move(cx, cy)
        await guest.mouse.down()
        await guest.mouse.move(cx, cy - 50, steps=4)
        await guest.wait_for_timeout(800)
        await guest.mouse.up()
        moved = await guest.evaluate("()=>[px,pz]")
        check("viewer: walks with the joystick", abs(moved[0] - start[0]) + abs(moved[1] - start[1]) > 0.3, (start, moved))

        # Look: drag on the 3D view.
        yaw0 = await guest.evaluate("()=>yaw")
        await guest.mouse.move(200, 400)
        await guest.mouse.down()
        await guest.mouse.move(300, 400, steps=5)
        await guest.mouse.up()
        check("viewer: looks around by dragging", abs(await guest.evaluate("()=>yaw") - yaw0) > 0.2)

        # Switch view and back.
        await guest.click("#vb")
        check("viewer: third-person view", "גוף שלישי" in await guest.inner_text("#vb"))
        await guest.wait_for_timeout(500)
        await guest.screenshot(path=str(OUT / "viewer_third_person_phone.png"))
        await guest.click("#vb")

        # Open the painting for a larger look: stand in front of it and tap the middle of the screen.
        await guest.evaluate(FACE_ART)
        await guest.wait_for_timeout(600)
        await guest.mouse.click(PHONE["width"] / 2, PHONE["height"] / 2)
        await guest.wait_for_selector("#work-view img", state="attached")
        await wait_for(guest, "()=>{const i=document.querySelector('#work-view img'); return i && i.naturalWidth>0}")
        caption = await guest.inner_text("#work-view")
        check("viewer: tap opens the work larger, with name and year", "שמש" in caption and "2024" in caption, caption)
        natural = await guest.evaluate("()=>document.querySelector('#work-view img').naturalWidth")
        check("viewer: the full image, not the 400 px thumbnail", natural > 400, natural)
        await guest.screenshot(path=str(OUT / "viewer_work_phone.png"))
        await guest.click(".wv-close")
        check("viewer: the larger view closes", await guest.evaluate("()=>document.getElementById('work-view').hidden"))

        # Long press: no menu for a viewer.
        await guest.evaluate("()=>{px=6;pz=0;yaw=0}")
        await guest.mouse.move(195, 600)
        await guest.mouse.down()
        await guest.wait_for_timeout(800)
        await guest.mouse.up()
        check("viewer: no menu and no nail on a long press or click",
              not await visible(guest, "#mp") and await guest.evaluate("()=>document.getElementById('work-view').hidden"))
        # Phase 6: the move and resize actions of the artwork menu never reach a viewer, even by a right click.
        await guest.evaluate(FACE_ART)
        await guest.wait_for_timeout(400)
        await guest.mouse.click(PHONE["width"] / 2, PHONE["height"] / 2, button="right")
        await guest.wait_for_timeout(300)
        body = await guest.evaluate("()=>document.body.innerText")
        check("viewer: no move or resize option on a work", "הזז יצירה" not in body and not await visible(guest, "#mp"))
        if not await guest.evaluate("()=>document.getElementById('work-view').hidden"):
            await guest.click(".wv-close")

        # Settings: only quality and sign-out.
        await guest.click("#settings-open")
        await guest.wait_for_timeout(300)
        for sel in ("#up-images", "#up-camera", "#up-model", "#add-go", "#ed", "#wl", "#share-open", "#migrate", "label.b"):
            check(f"viewer settings: {sel} not shown", not await visible(guest, sel))
        check("viewer settings: quality and sign-out shown", await visible(guest, "#qs") and await visible(guest, "#sign-out"))
        await guest.screenshot(path=str(OUT / "viewer_settings_phone.png"))
        await guest.click('#qs button[data-q="0"]')
        check("viewer: quality kept on the device", await guest.evaluate("()=>localStorage.getItem('gallery-quality')") == "0")
        await guest.click("#sp-close")

        # Map: read-only, dots shown, no editing tools; a tap on a room selects nothing.
        await guest.click("#plan-open")
        await guest.wait_for_timeout(600)
        for sel in ("#tb", "#u2", "#r2", "#sn", "#templates-open", "#export-open", "#pp"):
            check(f"viewer map: {sel} hidden", not await visible(guest, sel))
        # The help line is the viewer's own (Phase 8): no editing hints, only map gestures.
        help_text = await guest.evaluate("()=>document.getElementById('ph').innerText")
        check("viewer map: help line has no editing hints", "הקשה על יצירה" in help_text and "מתיחה" not in help_text, help_text)
        check("viewer map: back and fit buttons shown", await visible(guest, "#plan-close") and await visible(guest, "#plan-fit"))
        layout_before = await guest.evaluate("()=>JSON.stringify(S.L)")
        room = await guest.evaluate("()=>{const r=S.L.rooms[0]; return [SX(r.x+r.w/2), SY(r.z+r.d/2)]}")
        await guest.mouse.move(room[0], room[1])
        await guest.mouse.down()
        await guest.mouse.move(room[0] + 60, room[1] + 30, steps=5)
        await guest.mouse.up()
        check("viewer map: dragging a room pans instead", await guest.evaluate("()=>sel===null") and
              await guest.evaluate("()=>JSON.stringify(S.L)") == layout_before)
        await guest.screenshot(path=str(OUT / "viewer_map_phone.png"))
        await guest.click("#plan-close")

        # Keyboard undo does nothing either.
        await guest.keyboard.press("Control+z")
        writes = [c for c in server.calls[calls_before:]
                  if c[0] in ("POST", "PATCH", "DELETE", "PUT") and (c[1].startswith("/rest/v1/gallery") or c[1].startswith("/rest/v1/works")
                                                                    or c[1].startswith("/rest/v1/invites") or c[1].startswith("/rest/v1/viewers")
                                                                    or (c[1].startswith("/storage/v1/object/gallery")))]
        check("viewer: nothing written to the cloud", writes == [], writes)
        check("no console errors (viewer)", not errs_v, errs_v)

        # ------------------------------------------------------------ 5. admin removes the guest
        await admin.click("#settings-open")
        await admin.click("#share-open")
        await wait_for(admin, "()=>document.getElementById('share-viewers')")
        check("admin: link now used 1 of 2", "נכנסו 1 מתוך 2" in await admin.inner_text("#share-invites"))
        viewers_text = await admin.inner_text("#share-viewers")
        check("admin: guest listed with the link's label", GUEST in viewers_text and "סבא וסבתא" in viewers_text, viewers_text)
        await admin.set_viewport_size(PHONE)
        await admin.screenshot(path=str(OUT / "viewer_share_lists_phone.png"))
        await admin.set_viewport_size(DESKTOP)
        await admin.click("#share-viewers button:text('הסרה')")
        await wait_for(admin, "()=>document.getElementById('share-viewers').innerText.includes('הוסר')")
        check("admin: removing asked first", any("להסיר את" in d for d in dialogs_a), dialogs_a)
        check("admin: guest removed (revoked, row kept)", server.viewers[GUEST]["revoked"] is True)
        await admin.click("#share-invites button:text('ביטול')")
        await wait_for(admin, "()=>document.getElementById('share-invites').innerText.includes('בוטל')")
        check("admin: link revoked", row.get("revoked") is True)
        check("no console errors (admin lists)", not errs_a, errs_a)

        # The guest's next visit: no access.
        await guest.reload()
        await wait_for(guest, "()=>document.getElementById('gate').innerText.includes('אין לך גישה')", 20000)
        check("removed guest: no access on the next visit", True)
        # The revoked link no longer works for anyone else.
        ctx_c, other, _, errs_c, _ = await new_device(PHONE, phone=True)
        await sign_in(other, "other@example.com", link)
        await wait_for(other, "()=>document.getElementById('gate').innerText.includes('בוטל')")
        check("revoked link: refused with its message", "other@example.com" not in server.viewers)
        check("no console errors (other guest)", not errs_c, errs_c)

        await browser.close()
    print("ALL PASSED" if not fails else f"{len(fails)} FAILED: {fails}")
    sys.exit(1 if fails else 0)


asyncio.run(main())
