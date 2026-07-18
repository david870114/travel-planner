/**
 * World Travelogue trip sync Worker
 * Deploy (same flow as any Cloudflare Worker):
 *   1. wrangler kv namespace create TRIPS   → note the KV id
 *   2. wrangler.toml:
 *        name = "trip-sync"
 *        main = "sync-worker.js"
 *        [[kv_namespaces]]
 *        binding = "TRIPS"
 *        id = "<your KV id>"
 *   3. wrangler deploy
 *   4. Paste https://trip-sync.<subdomain>.workers.dev into the site's
 *      "Collaborate" settings
 *
 * API:
 *   GET  /<share code>  → { updatedAt, trip }
 *   PUT  /<share code>  body: { updatedAt, trip }
 * Data is kept for 90 days (extended on every write).
 */
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
const MAX_BYTES = 200 * 1024; // 200KB per trip

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });

    const code = new URL(request.url).pathname.slice(1).toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      return json({ error: 'invalid code' }, 400);
    }

    if (request.method === 'GET') {
      const data = await env.TRIPS.get(code);
      if (!data) return json({ error: 'not found' }, 404);
      return new Response(data, { headers: { 'Content-Type': 'application/json', ...CORS } });
    }

    if (request.method === 'PUT') {
      const body = await request.text();
      if (body.length > MAX_BYTES) return json({ error: 'too large' }, 413);
      try {
        const parsed = JSON.parse(body);
        if (typeof parsed.updatedAt !== 'number' || !parsed.trip) throw new Error();
      } catch {
        return json({ error: 'bad payload' }, 400);
      }
      await env.TRIPS.put(code, body, { expirationTtl: 60 * 60 * 24 * 90 });
      return json({ ok: true });
    }

    return json({ error: 'method not allowed' }, 405);
  },
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  });
}
