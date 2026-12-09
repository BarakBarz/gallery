"""An in-memory stand-in for the parts of Supabase the app uses, for browser tests (tests/cloud.py,
tests/viewer.py).

It answers what supabase-js sends: auth (email code, session), the my_role and redeem_invite_status
RPCs, PostgREST reads and writes on `gallery`, `works`, `invites` and `viewers`, and Storage upload,
signed URLs, signed downloads and remove. Each signed-in browser is the email it typed, read back
from its bearer token, so one fake can serve the admin and a viewer at once.
No access rules are modelled here: RLS is tested in the database itself (supabase/tests/). This only
checks that the app sends the right requests and handles the answers, failures included.
"""
import base64, hashlib, json, re, time, secrets, uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse, parse_qs, unquote

PROJECT = "https://test-project.supabase.co"
EMAIL = "owner@example.com"
CORS = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*",
        "access-control-expose-headers": "*"}


def fake_jwt(email):
    """An unsigned token shaped like Supabase's; the client only decodes it, never verifies."""
    enc = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).rstrip(b"=").decode()
    now = int(time.time())
    return enc({"alg": "HS256", "typ": "JWT"}) + "." + enc(
        {"sub": "00000000-0000-0000-0000-000000000001", "email": email, "role": "authenticated", "aud": "authenticated",
         "exp": now + 3600, "iat": now}) + ".sig"


def session_body(email):
    return {
        "access_token": fake_jwt(email), "token_type": "bearer", "expires_in": 3600, "expires_at": int(time.time()) + 3600,
        "refresh_token": "fake-refresh",
        "user": {"id": "00000000-0000-0000-0000-000000000001", "aud": "authenticated", "role": "authenticated", "email": email,
                 "app_metadata": {}, "user_metadata": {}, "created_at": "2026-01-01T00:00:00Z"},
    }


def stamp(hours=0):
    return (datetime.now(timezone.utc) + timedelta(hours=hours)).isoformat()


def email_of(req):
    """The email inside the request's bearer token, or '' when signed out (anon key only)."""
    auth = req.headers.get("authorization", "")
    try:
        payload = auth.split(" ", 1)[1].split(".")[1]
        return json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))["email"].lower()
    except Exception:
        return ""


def parse_multipart(body, content_type):
    """The file part of a multipart/form-data body: (bytes, content type)."""
    boundary = re.search(r"boundary=([^;]+)", content_type).group(1).strip('"').encode()
    for part in body.split(b"--" + boundary):
        head, _, data = part.partition(b"\r\n\r\n")
        if b"filename=" in head:
            ctype = re.search(rb"Content-Type:\s*([^\r\n]+)", head, re.I)
            return data[:-2] if data.endswith(b"\r\n") else data, (ctype.group(1).decode() if ctype else "")
    raise ValueError("no file part")


class FakeSupabase:
    def __init__(self):
        self.role = "admin"          # what my_role answers; None: worked out per email (admins, viewers)
        self.admins = {EMAIL}
        self.invites = {}            # id -> row (token_hash, label, expires_at, max_uses, uses, revoked, created_at)
        self.viewers = {}            # email -> row (email, added_via, created_at, revoked)
        self.fail_redeem = False     # redeem_invite_status answers 500
        self.gallery = None          # dict with layout, artworks, pedestals, v, updated_at
        self.works = {}              # id -> row, insertion ordered
        self.objects = {}            # path -> (bytes, content type)
        self.downloads = []          # paths downloaded through signed URLs
        self.gallery_writes = 0
        self.fail_reads = False      # gallery and works reads answer 500
        self.fail_writes = False     # gallery writes answer 500
        self.fail_status = 500       # HTTP status of those failures (402: project restricted for its quota)
        self.unreachable = False     # every request fails with no answer (pair with context.set_offline)
        self.calls = []

    def touch_from_other_device(self):
        """Simulate a save from another device: same content, newer version."""
        self.gallery["updated_at"] = stamp()

    async def handle(self, route):
        req = route.request
        url = urlparse(req.url)
        path = url.path
        query = parse_qs(url.query)
        self.calls.append((req.method, path, url.query))
        # Playwright still answers routed requests when the context is offline, so cut them here.
        if self.unreachable:
            return await route.abort("internetdisconnected")

        async def reply(body=None, status=200, raw=None, ctype="application/json"):
            await route.fulfill(status=status, headers=CORS, content_type=ctype,
                                body=raw if raw is not None else ("" if body is None else json.dumps(body)))

        if req.method == "OPTIONS":
            return await route.fulfill(status=204, headers=CORS)
        # ---- auth
        if path == "/auth/v1/otp":
            return await reply({})
        if path == "/auth/v1/verify":
            return await reply(session_body(json.loads(req.post_data or "{}").get("email") or EMAIL))
        if path == "/auth/v1/token":
            return await reply(session_body(EMAIL))
        if path == "/auth/v1/logout":
            return await route.fulfill(status=204, headers=CORS)
        if path == "/auth/v1/user":
            return await reply(session_body(email_of(req) or EMAIL)["user"])
        if path == "/rest/v1/rpc/my_role":
            return await reply(self.role_of(email_of(req)))
        if path == "/rest/v1/rpc/redeem_invite_status":
            if self.fail_redeem:
                return await reply({"message": "boom"}, 500)
            return await reply(self.redeem(email_of(req), json.loads(req.post_data or "{}").get("p_token")))
        if path in ("/rest/v1/invites", "/rest/v1/viewers"):
            return await self.admin_table(path.rsplit("/", 1)[1], req, query, reply)
        # ---- tables
        if path == "/rest/v1/gallery":
            return await self.gallery_table(req, query, reply)
        if path == "/rest/v1/works":
            return await self.works_table(req, query, reply)
        # ---- storage
        m = re.match(r"^/storage/v1/object/gallery/(.+)$", path)
        if m and req.method == "POST":
            key = unquote(m.group(1))
            if key in self.objects:
                return await reply({"statusCode": "409", "error": "Duplicate", "message": "The resource already exists"}, 400)
            data, ctype = parse_multipart(req.post_data_buffer, req.headers.get("content-type", ""))
            self.objects[key] = (data, ctype)
            return await reply({"Key": "gallery/" + key, "Id": secrets.token_hex(8)})
        if path == "/storage/v1/object/gallery" and req.method == "DELETE":
            prefixes = json.loads(req.post_data or "{}").get("prefixes", [])
            gone = [p for p in prefixes if self.objects.pop(p, None) is not None]
            return await reply([{"name": p} for p in gone])
        if path == "/storage/v1/object/sign/gallery" and req.method == "POST":
            paths = json.loads(req.post_data)["paths"]
            return await reply([{"path": p, "error": None if p in self.objects else "not found",
                                 "signedURL": f"/object/sign/gallery/{p}?token=t{secrets.token_hex(4)}" if p in self.objects else None}
                                for p in paths])
        m = re.match(r"^/storage/v1/object/sign/gallery/(.+)$", path)
        if m and req.method == "GET":
            key = unquote(m.group(1))
            if key not in self.objects or "token" not in query:
                return await reply({"message": "not found"}, 400)
            self.downloads.append(key)
            data, ctype = self.objects[key]
            return await route.fulfill(status=200, headers=CORS, content_type=ctype or "application/octet-stream", body=data)
        return await reply({"message": "not mocked: " + path}, 404)

    def role_of(self, email):
        if self.role is not None:
            return self.role
        if email in self.admins:
            return "admin"
        viewer = self.viewers.get(email)
        return "viewer" if viewer and not viewer["revoked"] else "none"

    def add_invite(self, token, label=None, max_uses=5, uses=0, revoked=False, hours=24):
        """Store an invite the way the app does: only the hex SHA-256 of the token."""
        row = {"id": str(uuid.uuid4()), "token_hash": hashlib.sha256(token.encode()).hexdigest(), "label": label,
               "expires_at": stamp(hours), "max_uses": max_uses, "uses": uses, "revoked": revoked, "created_at": stamp()}
        self.invites[row["id"]] = row
        return row

    def redeem(self, email, token):
        """Same rules, in the same order, as redeem_invite_status in 0004_invites.sql."""
        if not email:
            return "no_email"
        if not token or len(token) < 20:
            return "invalid"
        digest = hashlib.sha256(token.encode()).hexdigest()
        inv = next((r for r in self.invites.values() if r["token_hash"] == digest), None)
        if not inv:
            return "invalid"
        if inv["revoked"]:
            return "revoked"
        if inv["expires_at"] < stamp():
            return "expired"
        if email in self.viewers and not self.viewers[email]["revoked"]:
            return "ok"
        if inv["uses"] >= inv["max_uses"]:
            return "full"
        self.viewers[email] = {"email": email, "added_via": inv["id"], "created_at": stamp(), "revoked": False}
        inv["uses"] += 1
        return "ok"

    async def admin_table(self, name, req, query, reply):
        """invites and viewers: admin only, like their RLS policies (others get no rows / an error)."""
        rows = self.invites if name == "invites" else self.viewers
        is_admin = self.role_of(email_of(req)) == "admin"
        cols = query.get("select", ["*"])[0]
        pick = lambda row: dict(row) if cols == "*" else {c.strip(): row.get(c.strip()) for c in cols.split(",")}
        if req.method == "GET":
            found = sorted(rows.values(), key=lambda r: r["created_at"], reverse=True) if is_admin else []
            return await reply([pick(r) for r in found])
        if not is_admin:
            return await reply({"code": "42501", "message": "new row violates row-level security policy"}, 403)
        key = "id" if name == "invites" else "email"
        if req.method == "POST" and name == "invites":
            body = json.loads(req.post_data)
            row = {"id": str(uuid.uuid4()), "expires_at": stamp(24), "uses": 0, "revoked": False, "created_at": stamp(),
                   "max_uses": 5, "label": None, **body}
            self.invites[row["id"]] = row
            if "vnd.pgrst.object" in req.headers.get("accept", ""):
                return await reply(pick(row), 201)
            return await reply([pick(row)], 201)
        if req.method == "PATCH":
            target = query.get(key, [""])[0].removeprefix("eq.")
            if target in rows:
                rows[target].update(json.loads(req.post_data))
            return await reply(None, 204, raw="")
        return await reply({"message": "method"}, 405)

    async def gallery_table(self, req, query, reply):
        def pick(row):
            cols = query.get("select", ["*"])[0]
            return dict(row) if cols == "*" else {c.strip(): row.get(c.strip()) for c in cols.split(",")}

        def matches(row):
            for key in ("id", "updated_at"):
                if key in query and str(row.get(key)) != query[key][0].removeprefix("eq."):
                    return False
            return True

        if req.method == "GET":
            if self.fail_reads:
                return await reply({"message": "boom"}, self.fail_status)
            rows = [pick(self.gallery)] if self.gallery and matches(self.gallery) else []
            if "vnd.pgrst.object" in req.headers.get("accept", ""):
                return await (reply(rows[0]) if rows else reply({"code": "PGRST116"}, 406))
            return await reply(rows)
        if self.fail_writes:
            return await reply({"message": "boom"}, self.fail_status)
        body = json.loads(req.post_data)
        if req.method == "POST":
            if self.gallery:
                return await reply({"code": "23505", "message": "duplicate key"}, 409)
            self.gallery = {**body, "id": 1, "updated_at": stamp()}
            self.gallery_writes += 1
            return await reply([pick(self.gallery)], 201)
        if req.method == "PATCH":
            if not self.gallery or not matches(self.gallery):
                return await reply([])
            self.gallery.update(body)
            self.gallery["updated_at"] = stamp()
            self.gallery_writes += 1
            return await reply([pick(self.gallery)])
        return await reply({"message": "method"}, 405)

    async def works_table(self, req, query, reply):
        if req.method == "GET":
            if self.fail_reads:
                return await reply({"message": "boom"}, self.fail_status)
            return await reply(list(self.works.values()))
        row_id = query.get("id", [""])[0].removeprefix("eq.")
        if req.method == "POST":
            body = json.loads(req.post_data)
            for row in body if isinstance(body, list) else [body]:
                self.works[row["id"]] = {**self.works.get(row["id"], {}), **row}
            return await reply(None, 201, raw="")
        if req.method == "PATCH":
            if row_id in self.works:
                self.works[row_id].update(json.loads(req.post_data))
            return await reply(None, 204, raw="")
        if req.method == "DELETE":
            self.works.pop(row_id, None)
            return await reply(None, 204, raw="")
        return await reply({"message": "method"}, 405)


def make_glb(color):
    """A minimal binary glTF: a 1 m cube in one solid color. Used as a stand-in for a scan."""
    import struct
    faces = [((1, 0, 0), (0, 1, 0)), ((-1, 0, 0), (0, 1, 0)), ((0, 1, 0), (0, 0, 1)),
             ((0, -1, 0), (0, 0, 1)), ((0, 0, 1), (0, 1, 0)), ((0, 0, -1), (0, 1, 0))]
    positions, normals, indices = [], [], []
    for n, up in faces:
        right = (up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0])
        base = len(positions)
        for su, sr in ((-1, -1), (-1, 1), (1, 1), (1, -1)):
            positions.append(tuple(0.5 * (n[i] + su * up[i] + sr * right[i]) for i in range(3)))
            normals.append(n)
        indices += [base, base + 1, base + 2, base, base + 2, base + 3]
    pos_bytes = b"".join(struct.pack("<3f", *p) for p in positions)
    nor_bytes = b"".join(struct.pack("<3f", *p) for p in normals)
    idx_bytes = struct.pack(f"<{len(indices)}H", *indices)
    idx_bytes += b"\0" * (-len(idx_bytes) % 4)
    binary = pos_bytes + nor_bytes + idx_bytes
    doc = {
        "asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1}, "indices": 2, "material": 0}]}],
        "materials": [{"pbrMetallicRoughness": {"baseColorFactor": [*color, 1], "metallicFactor": 0, "roughnessFactor": 0.7}}],
        "buffers": [{"byteLength": len(binary)}],
        "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": len(pos_bytes)},
                        {"buffer": 0, "byteOffset": len(pos_bytes), "byteLength": len(nor_bytes)},
                        {"buffer": 0, "byteOffset": len(pos_bytes) + len(nor_bytes), "byteLength": len(indices) * 2}],
        "accessors": [{"bufferView": 0, "componentType": 5126, "count": 24, "type": "VEC3", "min": [-0.5] * 3, "max": [0.5] * 3},
                      {"bufferView": 1, "componentType": 5126, "count": 24, "type": "VEC3"},
                      {"bufferView": 2, "componentType": 5123, "count": len(indices), "type": "SCALAR"}],
    }
    js = json.dumps(doc).encode()
    js += b" " * (-len(js) % 4)
    body = struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(binary), 0x004E4942) + binary
    return struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body
