/**
 * World Travelogue trip sync Worker
 * Deploy (same flow as any Cloudflare Worker):
 *   1. wrangler kv namespace create TRIPS   → note the KV id
 *   2. wrangler.toml binds the KV as TRIPS
 *   3. wrangler secret put VIEW_SALT        → any long random string
 *   4. wrangler deploy
 *
 * API:
 *   GET  /<share code>   → { updatedAt, trip }          (edit access)
 *   PUT  /<share code>   body: { updatedAt, trip }      → { ok, viewId }
 *   GET  /v/<viewId>     → { updatedAt, trip }          (read-only access)
 *
 * The viewId is a salted hash of the share code, so a view-only link
 * cannot be turned back into the edit code. There is no PUT on /v/.
 * Data is kept for 90 days (extended on every write).
 */
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
const MAX_BYTES = 1024 * 1024; // 1MB per trip (room for an uploaded cover photo)
const TTL = 60 * 60 * 24 * 90;
const VIEW_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });

    const parts = new URL(request.url).pathname.split('/').filter(Boolean);

    // ---- Read-only access: GET /v/<viewId> ----
    if (parts[0] === 'v') {
      if (request.method !== 'GET') return json({ error: 'read-only' }, 405);
      const viewId = (parts[1] || '').toLowerCase();
      if (!/^[a-z0-9]{12}$/.test(viewId)) return json({ error: 'invalid view id' }, 400);
      const code = await env.TRIPS.get('v:' + viewId);
      if (!code) return json({ error: 'not found' }, 404);
      const data = await env.TRIPS.get(code);
      if (!data) return json({ error: 'not found' }, 404);
      return new Response(data, { headers: { 'Content-Type': 'application/json', ...CORS } });
    }

    // ---- Edit access: /<share code> ----
    const code = (parts[0] || '').toUpperCase();
    if (parts.length !== 1 || !/^[A-Z0-9]{6}$/.test(code)) {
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
      const viewId = await viewIdFor(code, env);
      await Promise.all([
        env.TRIPS.put(code, body, { expirationTtl: TTL }),
        env.TRIPS.put('v:' + viewId, code, { expirationTtl: TTL }),
      ]);
      return json({ ok: true, viewId });
    }

    return json({ error: 'method not allowed' }, 405);
  },
};

async function viewIdFor(code, env) {
  const bytes = new TextEncoder().encode((env.VIEW_SALT || '') + ':' + code);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  let id = '';
  for (let i = 0; i < 12; i++) id += VIEW_ALPHABET[hash[i] % VIEW_ALPHABET.length];
  return id;
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  });
}
