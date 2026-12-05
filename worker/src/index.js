const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

function response(data, status = 200, origin = "*") {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, "access-control-allow-origin": origin, "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-allow-headers": "content-type,authorization" }
  });
}

function getOrigin(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
  if (!origin || allowed.length === 0) return "*";
  return allowed.includes(origin) ? origin : "null";
}

export default {
  async fetch(request, env) {
    const origin = getOrigin(request, env);
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": origin,
          "access-control-allow-methods": "GET,POST,OPTIONS",
          "access-control-allow-headers": "content-type,authorization",
          "access-control-max-age": "86400"
        }
      });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "GET" && path === "/api/health") {
      return response({ ok: true, service: "Vote Arena API", time: new Date().toISOString() }, 200, origin);
    }

    if (request.method === "GET" && path === "/api/competitions") {
      const result = await env.DB.prepare(
        "SELECT id, slug, title, description, status, starts_at, ends_at FROM competitions WHERE status IN ('scheduled','open','closed','published') ORDER BY created_at DESC"
      ).all();
      return response({ competitions: result.results || [] }, 200, origin);
    }

    const match = path.match(/^\/api\/competitions\/([a-z0-9-]+)$/i);
    if (request.method === "GET" && match) {
      const competition = await env.DB.prepare(
        "SELECT id, slug, title, description, status, starts_at, ends_at FROM competitions WHERE slug = ? AND status != 'draft' AND status != 'archived'"
      ).bind(match[1]).first();

      if (!competition) return response({ error: "Competition not found." }, 404, origin);

      const categories = await env.DB.prepare(
        "SELECT id, name, description, sort_order FROM categories WHERE competition_id = ? ORDER BY sort_order, name"
      ).bind(competition.id).all();

      const contestants = await env.DB.prepare(
        "SELECT id, category_id, display_name, biography, photo_url FROM contestants WHERE competition_id = ? AND status = 'approved' ORDER BY display_name"
      ).bind(competition.id).all();

      // Vote totals are deliberately omitted from all public competition responses.
      return response({ competition, categories: categories.results || [], contestants: contestants.results || [] }, 200, origin);
    }

    const resultsMatch = path.match(/^\/api\/competitions\/([a-z0-9-]+)\/results$/i);
    if (request.method === "GET" && resultsMatch) {
      const competition = await env.DB.prepare(
        "SELECT id, slug, title, status, results_published_at FROM competitions WHERE slug = ?"
      ).bind(resultsMatch[1]).first();

      if (!competition || competition.status !== "published" || !competition.results_published_at) {
        return response({ error: "Results are not available yet." }, 403, origin);
      }

      const totals = await env.DB.prepare(
        "SELECT category_id, contestant_id, SUM(quantity) AS votes FROM votes WHERE competition_id = ? GROUP BY category_id, contestant_id"
      ).bind(competition.id).all();

      return response({ competition: { slug: competition.slug, title: competition.title }, results: totals.results || [] }, 200, origin);
    }

    return response({ error: "Route not found." }, 404, origin);
  }
};
