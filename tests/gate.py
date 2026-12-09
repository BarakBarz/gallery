"""Headless test of the access gate (sign-in screens, role routing, invite links), against a fake Supabase.

Invite checks (SPEC.md section 9, checks 5 and 6 from the browser side): the token leaves the address
bar at once, survives the Google round trip in sessionStorage, is sent only in a request body (never
in a URL), is redeemed once, and each refusal shows its own Hebrew message.

No real project or account is touched: config.js is replaced with a made-up project URL, and every
request to it is answered here (auth endpoints and the my_role RPC). The Supabase library itself is
served from node_modules at its pinned CDN URL, which also proves the integrity hash in
site/src/storage/cloud-auth.js matches the pinned version.

Run:          python3 tests/gate.py http://localhost:8080/   (site served as in tests/README.md)
Optional env: CHROME=/path/to/chrome
Screenshots land in tests/out/gate_*.png. Exits non-zero on any failed check or console error.
"""
import asyncio, json, os, sys, time, base64, secrets
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
TARGET = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080/"
NODE = ROOT / "node_modules"
OUT = ROOT / "tests" / "out"
OUT.mkdir(exist_ok=True)
PROJECT = "https://test-project.supabase.co"
EMAIL = "dana@example.com"
PHONE = {"width": 390, "height": 844}
# Console messages that are expected in these scenarios (the fake server answers some requests
# with errors on purpose, and the app logs why it shows an error screen).
EXPECTED_CONSOLE = ("Failed to load resource", "my_role failed", "Code not accepted")
INVITE = secrets.token_urlsafe(32)  # same shape as the app's tokens: 43 base64url characters
fails = []


def check(name, cond, info=""):
    print(("PASS " if cond else "FAIL ") + name, info)
    if not cond:
        fails.append(name)


def fake_jwt(email):
    """An unsigned token shaped like Supabase's; the client only decodes it, never verifies."""
    enc = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).rstrip(b"=").decode()
    now = int(time.time())
    return enc({"alg": "HS256", "typ": "JWT"}) + "." + enc(
        {"sub": "00000000-0000-0000-0000-000000000001", "email": email, "role": "authenticated", "aud": "authenticated", "exp": now + 3600, "iat": now}
    ) + ".sig"


def session_body(email):
    return {
        "access_token": fake_jwt(email),
        "token_type": "bearer",
        "expires_in": 3600,
        "expires_at": int(time.time()) + 3600,
        "refresh_token": "fake-refresh",
        "user": {"id": "00000000-0000-0000-0000-000000000001", "aud": "authenticated", "role": "authenticated", "email": email,
                 "app_metadata": {}, "user_metadata": {}, "created_at": "2026-01-01T00:00:00Z"},
    }


class FakeServer:
    """Answers requests to the fake project. `role` is what my_role returns; None means an error
    with HTTP status `role_status` (500 by default; 402 is a project restricted for its quota)."""

    def __init__(self):
        self.role = "none"
        self.role_status = 500
        self.code_ok = True
        self.calls = []
        self.bodies = []             # request bodies, to find where the token travelled
        self.redeem_answer = "ok"    # what redeem_invite_status answers; None means HTTP 500
        self.redeemed = []           # tokens received by redeem_invite_status

    async def handle(self, route):
        req = route.request
        url = urlparse(req.url)
        self.calls.append((req.method, url.path, url.query))
        self.bodies.append(req.post_data or "")
        ok = lambda body, status=200: route.fulfill(status=status, content_type="application/json", body=json.dumps(body),
                                                    headers={"access-control-allow-origin": "*"})
        if req.method == "OPTIONS":
            return await route.fulfill(status=204, headers={"access-control-allow-origin": "*", "access-control-allow-headers": "*",
                                                            "access-control-allow-methods": "*"})
        if url.path == "/auth/v1/otp":
            return await ok({})
        if url.path == "/auth/v1/verify":
            if self.code_ok:
                return await ok(session_body(EMAIL))
            return await ok({"code": 403, "error_code": "otp_expired", "msg": "Token has expired or is invalid"}, 403)
        if url.path == "/auth/v1/token":
            return await ok(session_body(EMAIL))
        if url.path == "/auth/v1/logout":
            return await route.fulfill(status=204, headers={"access-control-allow-origin": "*"})
        if url.path == "/auth/v1/user":
            return await ok(session_body(EMAIL)["user"])
        if url.path == "/auth/v1/authorize":
            return await route.fulfill(status=200, content_type="text/html", body="<p>google</p>")
        if url.path == "/rest/v1/rpc/redeem_invite_status":
            if self.redeem_answer is None:
                return await ok({"message": "boom"}, 500)
            self.redeemed.append(json.loads(req.post_data or "{}").get("p_token"))
            if self.redeem_answer == "ok":
                self.role = "viewer"
            return await ok(self.redeem_answer)
        if url.path == "/rest/v1/rpc/my_role":
            if self.role is None:
                return await ok({"message": "boom"}, self.role_status)
            return await ok(self.role)
        return await ok({"message": "not mocked: " + url.path}, 404)


async def main():
    async with async_playwright() as p:
        kw = dict(args=["--no-sandbox", "--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist", "--use-angle=swiftshader"])
        if os.environ.get("CHROME"):
            kw["executable_path"] = os.environ["CHROME"]
        browser = await p.chromium.launch(**kw)

        contexts = []

        async def new_page(server, viewport=PHONE):
            # One scenario at a time: earlier pages may be rendering the 3D gallery in software,
            # which would slow every later step on a CI machine.
            while contexts:
                await contexts.pop().close()
            ctx = await browser.new_context(viewport=viewport)
            contexts.append(ctx)
            page = await ctx.new_page()
            errs = []
            page.on("console", lambda m: errs.append(m.text) if m.type == "error" and not m.text.startswith(EXPECTED_CONSOLE) else None)
            page.on("pageerror", lambda e: errs.append(str(e)))

            async def route(r):
                u = r.request.url
                if u.startswith(PROJECT):
                    await server.handle(r)
                elif u.endswith("/config.js"):
                    await r.fulfill(body=f"window.GALLERY_CONFIG={{supabaseUrl:'{PROJECT}',supabaseAnonKey:'test-anon-key'}};",
                                    content_type="application/javascript")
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
            return page, errs

        async def sign_in_with_code(page):
            await page.fill("#gate-email", EMAIL)
            await page.click("#gate button[type=submit]")
            await page.wait_for_selector("#gate-code")
            await page.fill("#gate-code", "123 456")
            await page.click("#gate button[type=submit]")

        gate_text = lambda page: page.evaluate("()=>document.getElementById('gate').innerText")
        gate_visible = lambda page: page.evaluate("()=>!document.getElementById('gate').hidden")
        app_booted = lambda page: page.evaluate("()=>typeof window.S==='object'")

        # 1. Signed out: sign-in screen, gallery not started.
        server = FakeServer()
        page, errs = await new_page(server)
        await page.goto(TARGET)
        await page.wait_for_selector("#gate-google")
        check("signed out: sign-in screen shown", await gate_visible(page))
        check("signed out: gallery not started", not await app_booted(page))
        await page.screenshot(path=str(OUT / "gate_signin_phone.png"))

        # 2. Email code, unapproved: no-access message, then sign out back to sign-in.
        server.role = "none"
        await page.fill("#gate-email", "not-an-email")
        await page.click("#gate button[type=submit]")
        check("bad email rejected before sending", "לא נראית תקינה" in await gate_text(page) and not any(c[1] == "/auth/v1/otp" for c in server.calls))
        await page.fill("#gate-email", EMAIL)
        await page.click("#gate button[type=submit]")
        await page.wait_for_selector("#gate-code")
        await page.screenshot(path=str(OUT / "gate_code_phone.png"))
        otp = [c for c in server.calls if c[1] == "/auth/v1/otp"]
        check("email code requested once", len(otp) == 1)
        await page.fill("#gate-code", "123 456")
        await page.click("#gate button[type=submit]")
        await page.wait_for_function("()=>document.getElementById('gate').innerText.includes('אין לך גישה')")
        check("unapproved: spec message shown", "אין לך גישה. בקש קישור הזמנה." in await gate_text(page))
        check("unapproved: signed-in email shown", EMAIL in await gate_text(page))
        check("unapproved: gallery not started", not await app_booted(page))
        await page.screenshot(path=str(OUT / "gate_noaccess_phone.png"))
        await page.click("#gate .gate-account button")
        await page.wait_for_selector("#gate-google")
        check("sign out returns to sign-in", any(c[1] == "/auth/v1/logout" for c in server.calls))
        check("no console errors (unapproved)", not errs, errs)

        # 3. Wrong code: Hebrew message, still on the code screen.
        server = FakeServer()
        server.code_ok = False
        page, errs = await new_page(server)
        await page.goto(TARGET)
        await page.wait_for_selector("#gate-email")
        await sign_in_with_code(page)
        await page.wait_for_function("()=>document.getElementById('gate').innerText.includes('הקוד שגוי')")
        check("wrong code: message shown, still on code screen", await page.is_visible("#gate-code"))
        check("no console errors (wrong code)", not errs, errs)

        # 4. Approved viewer: the gallery starts in viewer mode (tests/viewer.py checks the mode itself).
        server = FakeServer()
        server.role = "viewer"
        page, errs = await new_page(server)
        await page.goto(TARGET)
        await page.wait_for_selector("#gate-email")
        await sign_in_with_code(page)
        await page.wait_for_function("()=>typeof window.S==='object'", timeout=15000)
        check("viewer: gate hidden, gallery started", not await gate_visible(page))
        check("viewer: viewer mode on", await page.evaluate("()=>document.body.classList.contains('viewer')"))
        check("no console errors (viewer)", not errs, errs)

        # 4b. Invite link, email code: token off the address bar at once, redeemed once, viewer enters.
        server = FakeServer()
        page, errs = await new_page(server)
        await page.goto(TARGET + "#invite=" + INVITE)
        await page.wait_for_selector("#gate-email")
        check("invite: token removed from the address bar", INVITE not in page.url and "#" not in page.url, page.url)
        check("invite: kept in sessionStorage", await page.evaluate("()=>sessionStorage.getItem('gallery-invite')") == INVITE)
        check("invite: sign-in screen mentions the invite", "קיבלתם הזמנה" in await gate_text(page))
        await page.screenshot(path=str(OUT / "gate_invite_signin_phone.png"))
        await sign_in_with_code(page)
        await page.wait_for_function("()=>typeof window.S==='object'", timeout=15000)
        check("invite: redeemed once with the token", server.redeemed == [INVITE], server.redeemed)
        check("invite: viewer mode started", await page.evaluate("()=>document.body.classList.contains('viewer')"))
        check("invite: token forgotten after use", await page.evaluate("()=>sessionStorage.getItem('gallery-invite')") is None)
        check("invite: token never in a request URL (check 6)", not any(INVITE in c[1] + "?" + c[2] for c in server.calls))
        check("invite: token sent only to redeem, in the body",
              [c[1] for c, b in zip(server.calls, server.bodies) if INVITE in b] == ["/rest/v1/rpc/redeem_invite_status"])
        check("no console errors (invite)", not errs, errs)

        # 4c. Each refusal shows its own message and spends nothing; the token is forgotten.
        for answer, text in (("expired", "פג תוקף"), ("full", "מספר הפעמים המרבי"), ("revoked", "בוטל"), ("invalid", "לא תקין")):
            server = FakeServer()
            server.redeem_answer = answer
            page, errs = await new_page(server)
            await page.goto(TARGET + "#invite=" + INVITE)
            await page.wait_for_selector("#gate-email")
            await sign_in_with_code(page)
            await page.wait_for_function(f"()=>document.getElementById('gate').innerText.includes('{text}')")
            check(f"invite {answer}: message shown, gallery not started", not await app_booted(page))
            check(f"invite {answer}: token forgotten", await page.evaluate("()=>sessionStorage.getItem('gallery-invite')") is None)
            if answer == "expired":
                await page.screenshot(path=str(OUT / "gate_invite_expired_phone.png"))
            check(f"no console errors (invite {answer})", not errs, errs)

        # 4d. Redeem fails (server error): the token is kept and "try again" redeems it.
        server = FakeServer()
        server.redeem_answer = None
        page, errs = await new_page(server)
        await page.goto(TARGET + "#invite=" + INVITE)
        await page.wait_for_selector("#gate-email")
        await sign_in_with_code(page)
        await page.wait_for_function("()=>document.getElementById('gate').innerText.includes('לא עונה')")
        check("invite offline: token kept for retry", await page.evaluate("()=>sessionStorage.getItem('gallery-invite')") == INVITE)
        server.redeem_answer = "ok"
        await page.click("#gate button")
        await page.wait_for_function("()=>typeof window.S==='object'", timeout=15000)
        check("invite offline: retry redeems and enters", server.redeemed == [INVITE], server.redeemed)
        check("no console errors (invite retry)", not errs, errs)

        # 4e. An admin who opens an invite link does not spend a use.
        server = FakeServer()
        server.role = "admin"
        page, errs = await new_page(server)
        await page.goto(TARGET + "#invite=" + INVITE)
        await page.wait_for_selector("#gate-email")
        await sign_in_with_code(page)
        await page.wait_for_function("()=>typeof window.S==='object'", timeout=15000)
        check("invite + admin: not redeemed, token forgotten",
              server.redeemed == [] and await page.evaluate("()=>sessionStorage.getItem('gallery-invite')") is None)
        check("no console errors (invite admin)", not errs, errs)

        # 5. Server error on my_role: error screen with retry that recovers.
        server = FakeServer()
        server.role = None
        page, errs = await new_page(server)
        await page.goto(TARGET)
        await page.wait_for_selector("#gate-email")
        await sign_in_with_code(page)
        await page.wait_for_function("()=>document.getElementById('gate').innerText.includes('לא עונה')")
        check("role error: server error says the server does not answer", True)
        await page.screenshot(path=str(OUT / "gate_server_error_phone.png"))
        # 5b. Phase 5 messages: this device offline, then a project restricted for its free quota.
        await page.context.set_offline(True)
        await page.click("#gate button")
        await page.wait_for_function("()=>document.getElementById('gate').innerText.includes('אין חיבור לאינטרנט')")
        check("role error: device offline says no internet", True)
        await page.context.set_offline(False)
        server.role_status = 402
        await page.click("#gate button")
        await page.wait_for_function("()=>document.getElementById('gate').innerText.includes('מכסה')")
        check("role error: quota (402) says the free quota is used up", True)
        server.role = "none"
        await page.click("#gate button")
        await page.wait_for_function("()=>document.getElementById('gate').innerText.includes('אין לך גישה')")
        check("role error: retry recovers", True)
        check("no console errors (role error)", not errs, errs)

        # 6. Google with an invite: PKCE redirect, the token stays out of every URL and survives the
        #    round trip; the return with ?code= is exchanged, cleaned from the address, and redeemed.
        server = FakeServer()
        server.role = "none"
        page, errs = await new_page(server, {"width": 900, "height": 640})
        await page.goto(TARGET + "#invite=" + INVITE)
        await page.wait_for_selector("#gate-google")
        await page.screenshot(path=str(OUT / "gate_signin_desktop.png"))
        await page.click("#gate-google")
        await page.wait_for_url(PROJECT + "/auth/v1/authorize**")
        q = parse_qs(urlparse(page.url).query)
        check("google: provider and PKCE challenge sent", q.get("provider") == ["google"] and "code_challenge" in q, q.keys())
        check("google: comes back to the gallery page", q.get("redirect_to", [""])[0].startswith(TARGET.rstrip("/")), q.get("redirect_to"))
        check("google: token not in the address sent to Google (check 6)", INVITE not in page.url, page.url)
        # Google sends the browser back to redirect_to: the page address with ?code=, no fragment.
        await page.goto(TARGET + "?code=fake-code")
        await page.wait_for_function("()=>typeof window.S==='object'", timeout=15000)
        token_calls = [c for c in server.calls if c[1] == "/auth/v1/token"]
        check("google return: code exchanged with PKCE", token_calls and "grant_type=pkce" in token_calls[0][2], token_calls)
        check("google return: code removed from address", "code=" not in page.url, page.url)
        check("google return: invite redeemed after the round trip", server.redeemed == [INVITE], server.redeemed)
        check("google: token never in a request URL (check 6)", not any(INVITE in c[1] + "?" + c[2] for c in server.calls))
        check("no console errors (google invite)", not errs, errs)

        # 7. Admin: gallery starts, account row in settings, sign-out goes back to the gate.
        server = FakeServer()
        server.role = "admin"
        page, errs = await new_page(server, {"width": 900, "height": 640})
        await page.goto(TARGET)
        await page.wait_for_selector("#gate-email")
        await sign_in_with_code(page)
        await page.wait_for_function("()=>typeof window.S==='object'", timeout=15000)
        check("admin: gate hidden, gallery started", not await gate_visible(page) and await app_booted(page))
        check("admin: not in viewer mode", not await page.evaluate("()=>document.body.classList.contains('viewer')"))
        await page.wait_for_timeout(800)
        await page.screenshot(path=str(OUT / "gate_admin_3d.png"))
        account = await page.evaluate("()=>document.getElementById('account').innerText")
        check("admin: signed-in email in settings", EMAIL in account, account)
        await page.click("#settings-open")
        await page.screenshot(path=str(OUT / "gate_admin_settings.png"))
        await page.click("#sign-out")
        await page.wait_for_selector("#gate-google", timeout=10000)
        check("admin: sign out reloads to sign-in", not await app_booted(page))
        check("no console errors (admin)", not errs, errs)

        await browser.close()
    print("ALL PASSED" if not fails else f"{len(fails)} FAILED: {fails}")
    sys.exit(1 if fails else 0)


asyncio.run(main())
