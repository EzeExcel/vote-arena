const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const encoder = new TextEncoder();

function b64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function fromB64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
async function sha256(value) {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}
async function passwordHash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 150000, hash: "SHA-256" }, key, 256);
  return `pbkdf2-sha256.150000.${b64url(salt)}.${b64url(new Uint8Array(bits))}`;
}
async function verifyPassword(password, stored) {
  const [scheme, rounds, saltText, expected] = (stored || "").split(".");
  if (scheme !== "pbkdf2-sha256" || !saltText || !expected) return false;
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: fromB64url(saltText), iterations: Number(rounds), hash: "SHA-256" }, key, 256);
  return b64url(new Uint8Array(bits)) === expected;
}
async function signToken(payload, secret) {
  const header = b64url(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64url(encoder.encode(JSON.stringify(payload)));
  const input = `${header}.${body}`;
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(input));
  return `${input}.${b64url(new Uint8Array(sig))}`;
}
async function readToken(token, secret) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const input = `${parts[0]}.${parts[1]}`;
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("HMAC", key, fromB64url(parts[2]), encoder.encode(input));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(parts[1])));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}
function response(data, status = 200, origin = "*") {
  return new Response(JSON.stringify(data), { status, headers: {
    ...JSON_HEADERS, "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
    "access-control-allow-headers": "content-type,authorization",
    "vary": "Origin"
  }});
}
function getOrigin(request, env) {
  // Public API uses bearer-token authentication, not browser cookies.
  // Wildcard CORS allows the admin dashboard and API testing clients to connect.
  return "*";
}
async function bodyJson(request) {
  try { return await request.json(); } catch { return null; }
}
function validText(value, max = 160) {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= max;
}
async function requireAdmin(request, env) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) return null;
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const session = await readToken(token, env.SESSION_SECRET);
  if (!session?.sub) return null;
  return await env.DB.prepare("SELECT id, email FROM admins WHERE id = ? AND disabled = 0").bind(session.sub).first();
}

export default {
  async fetch(request, env) {
    const origin = getOrigin(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: {
      "access-control-allow-origin": origin, "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
      "access-control-allow-headers": "content-type,authorization", "access-control-max-age": "86400", "vary": "Origin"
    }});
    if (origin === "null" && request.headers.has("Origin")) return response({ error: "Origin not allowed." }, 403, origin);

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "GET" && path === "/api/health") {
      return response({ ok: true, service: "Vote Arena API", time: new Date().toISOString() }, 200, origin);
    }

    // One-time initial admin creation. Set ADMIN_BOOTSTRAP_SECRET and SESSION_SECRET as Worker secrets.
    if (request.method === "POST" && path === "/api/admin/bootstrap") {
      if (!env.ADMIN_BOOTSTRAP_SECRET || !env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
        return response({ error: "Admin bootstrap is not configured." }, 503, origin);
      }
      const body = await bodyJson(request);
      if (!body || typeof body.bootstrap_secret !== "string" || body.bootstrap_secret.trim() !== String(env.ADMIN_BOOTSTRAP_SECRET).trim()) return response({ error: "Invalid bootstrap credentials." }, 401, origin);
      const existing = await env.DB.prepare("SELECT COUNT(*) AS count FROM admins").first();
      if ((existing?.count || 0) > 0) return response({ error: "An administrator already exists. Bootstrap is locked." }, 409, origin);
      if (!validText(body.email, 254) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email) || typeof body.password !== "string" || body.password.length < 12) {
        return response({ error: "Provide a valid email and a password of at least 12 characters." }, 400, origin);
      }
      const id = crypto.randomUUID();
      await env.DB.prepare("INSERT INTO admins (id,email,password_hash) VALUES (?,?,?)")
        .bind(id, body.email.trim().toLowerCase(), await passwordHash(body.password)).run();
      return response({ ok: true, message: "Administrator created. Sign in through the admin login endpoint." }, 201, origin);
    }

    if (request.method === "POST" && path === "/api/admin/login") {
      if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) return response({ error: "Session signing is not configured." }, 503, origin);
      const body = await bodyJson(request);
      if (!body || !validText(body.email, 254) || typeof body.password !== "string") return response({ error: "Email and password are required." }, 400, origin);
      const admin = await env.DB.prepare("SELECT id,email,password_hash FROM admins WHERE email = ? AND disabled = 0")
        .bind(body.email.trim().toLowerCase()).first();
      if (!admin || !(await verifyPassword(body.password, admin.password_hash))) return response({ error: "Invalid email or password." }, 401, origin);
      const now = Math.floor(Date.now() / 1000);
      const token = await signToken({ sub: admin.id, iat: now, exp: now + 60 * 60 * 8 }, env.SESSION_SECRET);
      return response({ token, expires_in: 28800, admin: { id: admin.id, email: admin.email } }, 200, origin);
    }

    if (path.startsWith("/api/admin/")) {
      const admin = await requireAdmin(request, env);
      if (!admin) return response({ error: "Administrator authentication required." }, 401, origin);

      if (request.method === "GET" && path === "/api/admin/competitions") {
        const rows = await env.DB.prepare("SELECT id,slug,title,description,status,starts_at,ends_at,created_at FROM competitions ORDER BY created_at DESC").all();
        return response({ competitions: rows.results || [] }, 200, origin);
      }

      if (request.method === "POST" && path === "/api/admin/competitions") {
        const body = await bodyJson(request);
        if (!body || !validText(body.title, 140) || !validText(body.slug, 90) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(body.slug)) {
          return response({ error: "Provide a title and a lowercase URL slug (letters, numbers and hyphens)." }, 400, origin);
        }
        const id = crypto.randomUUID();
        try {
          await env.DB.prepare("INSERT INTO competitions (id,slug,title,description,status,starts_at,ends_at,created_by) VALUES (?,?,?,?,?,?,?,?)")
            .bind(id, body.slug, body.title.trim(), typeof body.description === "string" ? body.description.slice(0, 3000) : "", "draft", body.starts_at || null, body.ends_at || null, admin.id).run();
        } catch { return response({ error: "Could not create competition. The slug may already be in use." }, 409, origin); }
        await env.DB.prepare("INSERT INTO admin_audit_log (id,admin_id,action,entity_type,entity_id) VALUES (?,?,?,?,?)")
          .bind(crypto.randomUUID(), admin.id, "competition.create", "competition", id).run();
        return response({ ok: true, id, slug: body.slug, status: "draft" }, 201, origin);
      }

      const statusMatch = path.match(/^\/api\/admin\/competitions\/([a-f0-9-]+)\/status$/i);
      if (request.method === "PATCH" && statusMatch) {
        const body = await bodyJson(request);
        const allowed = ["draft", "scheduled", "open", "closed", "published", "archived"];
        if (!body || !allowed.includes(body.status)) return response({ error: "Invalid competition status." }, 400, origin);
        const current = await env.DB.prepare("SELECT id,status FROM competitions WHERE id = ?").bind(statusMatch[1]).first();
        if (!current) return response({ error: "Competition not found." }, 404, origin);
        if (body.status === "published" && current.status !== "closed") return response({ error: "Close voting before publishing results." }, 409, origin);
        await env.DB.prepare("UPDATE competitions SET status = ?, results_published_at = CASE WHEN ? = 'published' THEN datetime('now') ELSE NULL END, updated_at = datetime('now') WHERE id = ?")
          .bind(body.status, body.status, current.id).run();
        await env.DB.prepare("INSERT INTO admin_audit_log (id,admin_id,action,entity_type,entity_id) VALUES (?,?,?,?,?)")
          .bind(crypto.randomUUID(), admin.id, "competition.status", "competition", current.id).run();
        return response({ ok: true, status: body.status }, 200, origin);
      }

      const categoryMatch = path.match(/^\/api\/admin\/competitions\/([a-f0-9-]+)\/categories$/i);
      if (request.method === "GET" && categoryMatch) {
        const competition = await env.DB.prepare("SELECT id FROM competitions WHERE id = ?").bind(categoryMatch[1]).first();
        if (!competition) return response({ error: "Competition not found." }, 404, origin);
        const rows = await env.DB.prepare("SELECT id,name,description,sort_order FROM categories WHERE competition_id = ? ORDER BY sort_order,name").bind(competition.id).all();
        return response({ categories: rows.results || [] }, 200, origin);
      }
      if (request.method === "POST" && categoryMatch) {
        const body = await bodyJson(request);
        if (!body || !validText(body.name, 100)) return response({ error: "Category name is required." }, 400, origin);
        const exists = await env.DB.prepare("SELECT id FROM competitions WHERE id = ?").bind(categoryMatch[1]).first();
        if (!exists) return response({ error: "Competition not found." }, 404, origin);
        const id = crypto.randomUUID();
        try {
          await env.DB.prepare("INSERT INTO categories (id,competition_id,name,description,sort_order) VALUES (?,?,?,?,?)")
            .bind(id, exists.id, body.name.trim(), typeof body.description === "string" ? body.description.slice(0, 1000) : "", Number.isInteger(body.sort_order) ? body.sort_order : 0).run();
        } catch { return response({ error: "Could not add category. Check for a duplicate name." }, 409, origin); }
        return response({ ok: true, id }, 201, origin);
      }

      const contestantMatch = path.match(/^\/api\/admin\/competitions\/([a-f0-9-]+)\/contestants$/i);
      if (request.method === "POST" && contestantMatch) {
        const body = await bodyJson(request);
        if (!body || !validText(body.display_name, 120) || !validText(body.category_id, 80)) return response({ error: "Contestant name and category are required." }, 400, origin);
        const category = await env.DB.prepare("SELECT id FROM categories WHERE id = ? AND competition_id = ?").bind(body.category_id, contestantMatch[1]).first();
        if (!category) return response({ error: "Category does not belong to this competition." }, 400, origin);
        const id = crypto.randomUUID();
        await env.DB.prepare("INSERT INTO contestants (id,competition_id,category_id,display_name,biography,photo_url,status) VALUES (?,?,?,?,?,?,?)")
          .bind(id, contestantMatch[1], category.id, body.display_name.trim(), typeof body.biography === "string" ? body.biography.slice(0, 2000) : "", typeof body.photo_url === "string" ? body.photo_url.slice(0, 1000) : null, "approved").run();
        return response({ ok: true, id, status: "approved" }, 201, origin);
      }

      return response({ error: "Admin route not found." }, 404, origin);
    }

    if (request.method === "GET" && path === "/api/competitions") {
      const result = await env.DB.prepare("SELECT id,slug,title,description,status,starts_at,ends_at FROM competitions WHERE status IN ('scheduled','open','closed','published') ORDER BY created_at DESC").all();
      return response({ competitions: result.results || [] }, 200, origin);
    }

    const match = path.match(/^\/api\/competitions\/([a-z0-9-]+)$/i);
    if (request.method === "GET" && match) {
      const competition = await env.DB.prepare("SELECT id,slug,title,description,status,starts_at,ends_at FROM competitions WHERE slug = ? AND status NOT IN ('draft','archived')").bind(match[1]).first();
      if (!competition) return response({ error: "Competition not found." }, 404, origin);
      const categories = await env.DB.prepare("SELECT id,name,description,sort_order FROM categories WHERE competition_id = ? ORDER BY sort_order,name").bind(competition.id).all();
      const contestants = await env.DB.prepare("SELECT id,category_id,display_name,biography,photo_url FROM contestants WHERE competition_id = ? AND status = 'approved' ORDER BY display_name").bind(competition.id).all();
      // Vote totals intentionally never appear in public competition responses.
      return response({ competition, categories: categories.results || [], contestants: contestants.results || [] }, 200, origin);
    }

    const resultsMatch = path.match(/^\/api\/competitions\/([a-z0-9-]+)\/results$/i);
    if (request.method === "GET" && resultsMatch) {
      const competition = await env.DB.prepare("SELECT id,slug,title,status,results_published_at FROM competitions WHERE slug = ?").bind(resultsMatch[1]).first();
      if (!competition || competition.status !== "published" || !competition.results_published_at) return response({ error: "Results are not available yet." }, 403, origin);
      const totals = await env.DB.prepare("SELECT category_id,contestant_id,SUM(quantity) AS votes FROM votes WHERE competition_id = ? GROUP BY category_id,contestant_id").bind(competition.id).all();
      return response({ competition: { slug: competition.slug, title: competition.title }, results: totals.results || [] }, 200, origin);
    }

    return response({ error: "Route not found." }, 404, origin);
  }
};
