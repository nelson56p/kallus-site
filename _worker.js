// Kallus AI helpers (Pages advanced-mode worker). Only /api/* reaches this code (_routes.json); everything else is static.
// Privacy: photos are passed to Workers AI and never stored; no prompts, photos, names or AI output are logged.
const SB = 'https://vkqntqdywdkfgtxuqvez.supabase.co';
const ANON = 'sb_publishable_K6Rlt5bvRFDZoXnlD4OMwg_oYw8Prgh';   // publishable key, same one the app ships
const MODEL = '@cf/mistralai/mistral-small-3.1-24b-instruct';   // Apache-2.0, vision, no license prompt
const CATS = { work: 'Jobsite work', build: 'Finished build', tools: 'Tool setup', passion: 'Passions (hunting, fishing, trucks, hobbies)' };
const TRADES = ['electrical', 'lineman', 'plumbing', 'pipefitting', 'hvac', 'solar', 'elevator', 'carpentry', 'timber_frame', 'roofing', 'drywall_paint', 'masonry', 'concrete', 'flooring', 'insulation', 'glazing', 'heavy_equipment', 'diesel_mechanic', 'welding', 'ironwork', 'millwright', 'landscaping', 'apprentice', 'other'];
const AI_MS = 9000, MAX_IMG = 450000;

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
const fail = (status, error) => json({ error }, status);

async function authUser(req) {
  const h = req.headers.get('authorization') || '';
  if (!/^Bearer [\w.-]{20,4096}$/.test(h)) return null;
  const r = await fetch(`${SB}/auth/v1/user`, { headers: { apikey: ANON, authorization: h } });
  if (!r.ok) return null;
  const u = await r.json().catch(() => null);
  return u?.id ? { id: u.id, auth: h } : null;
}
async function rest(path, auth, init = {}) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { ...init, headers: { apikey: ANON, authorization: auth, 'content-type': 'application/json', ...(init.headers || {}) } });
  if (!r.ok) throw new Error('db ' + r.status);
  return r.json();
}
const tick = (auth, kind) => rest('rpc/ai_tick', auth, { method: 'POST', body: JSON.stringify({ p_kind: kind }) });

async function runAI(env, messages, max_tokens) {
  const t = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), AI_MS));
  const out = await Promise.race([env.AI.run(MODEL, { messages, max_tokens, temperature: 0.3 }), t]);
  const s = typeof out?.response === 'string' ? out.response : JSON.stringify(out?.response ?? '');
  const m = s.match(/\{[\s\S]*\}/); if (!m) throw new Error('no json');
  return JSON.parse(m[0]);
}
// Plain words only: no emoji, no hashtags, no hype punctuation, single line.
const clean = (s, n) => String(s ?? '').replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u200d\uFE0F]/gu, '').replace(/#(\w)/g, '$1').replace(/!{2,}/g, '!').replace(/\s+/g, ' ').trim().slice(0, n).trim();
const tagOk = (t) => clean(t, 24).toLowerCase().replace(/[^a-z0-9 -]/g, '').trim().replace(/\s+/g, '-');

const FILL_SYS = `You help tradespeople post photos of their work. Look at the photo and reply with ONLY a JSON object:
{"caption": string, "category": one of ${JSON.stringify(Object.keys(CATS))}, "trade": one of ${JSON.stringify(TRADES)} or null, "tags": array of 2 to 4 short lowercase tags, "description": string}
Rules:
- caption: 1 short sentence (max 120 characters) in the plain, first-person voice of a working tradesperson. Say what was done, like "Swapped out the old panel and cleaned up the service today." No hype, no emoji, no hashtags, no exclamation marks.
- category: ${Object.entries(CATS).map(([k, v]) => `${k} = ${v}`).join('; ')}.
- trade: the trade that did this work, or null if it is not trade work.
- tags: specific to what is visible (materials, equipment, task). No location tags, no generic words like "work" or "construction".
- description: one line for a work history (max 80 characters), terse and factual, like "Ran 200A service upgrade, panel swap, residential". No first person.
- Only describe what you can see. Never include measurements, amperage, sizes, counts, brands or places unless they are clearly written in the photo. Never mention people's faces or identities.`;

async function fill(req, env) {
  const u = await authUser(req); if (!u) return fail(401, 'Sign in first');
  const body = await req.json().catch(() => null);
  const img = typeof body?.image === 'string' ? body.image : '';
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(img)) return fail(400, 'Send a JPEG, PNG or WebP photo');
  if (img.length > MAX_IMG) return fail(413, 'Photo too large, downscale to 768px first');
  const t = await tick(u.auth, 'fill'); if (!t?.ok) return fail(429, 'Daily AI limit reached');
  const r = await runAI(env, [{ role: 'system', content: FILL_SYS }, { role: 'user', content: [{ type: 'text', text: 'Suggest the post fields for this photo. JSON only.' }, { type: 'image_url', image_url: { url: img } }] }], 220);
  const tags = [...new Set((Array.isArray(r.tags) ? r.tags : []).map(tagOk).filter((x) => x.length >= 2))].slice(0, 4);
  return json({ caption: clean(r.caption, 140), category: CATS[r.category] ? r.category : 'work', trade: TRADES.includes(r.trade) ? r.trade : null, tags, description: clean(r.description, 90), left: t.left });
}

const HL_SYS = `You write short profile text for a tradesperson's work passport. Reply with ONLY a JSON object: {"headline": string, "bio": string}
- headline: one line, max 60 characters, shaped like "<trade or title> · <what they do most, from recent_work>". Use only the facts given. No name, no emoji, no hype words (passionate, rockstar, guru, expert, ninja, world-class).
- bio: exactly 2 short sentences, max 240 characters total, first person, the way a tradesperson talks ("I run service upgrades..."), plain and specific, based only on the facts given. Mention the town if given. No emoji, no exclamation marks, no invented employers, licenses, years or numbers.`;

async function headline(req, env) {
  const u = await authUser(req); if (!u) return fail(401, 'Sign in first');
  const body = await req.json().catch(() => ({}));   // optional unsaved edits from the user's own form (trade/title/city/region/passions)
  const t = await tick(u.auth, 'headline'); if (!t?.ok) return fail(429, 'Daily AI limit reached');
  const id = encodeURIComponent(u.id);
  const [[p], work, creds] = await Promise.all([
    rest(`profiles?id=eq.${id}&select=trade,title,city,region`, u.auth),
    rest(`work_entries?worker_id=eq.${id}&select=description,trade,town,tags&order=work_date.desc&limit=12`, u.auth),
    rest(`credentials?worker_id=eq.${id}&select=name,kind&limit=8`, u.auth).catch(() => []),
  ]);
  const pick = (k, n) => clean(typeof body?.[k] === 'string' && body[k] ? body[k] : p?.[k], n);
  const trade = pick('trade', 40);
  const facts = {
    trade: TRADES.includes(trade) ? trade.replace(/_/g, ' ') : null,
    current_title: pick('title', 80) || null,
    town: [pick('city', 80), pick('region', 80)].filter(Boolean).join(', ') || null,
    passions: (Array.isArray(body?.passions) ? body.passions : []).slice(0, 5).map((x) => clean(x, 30)).filter(Boolean),
    recent_work: (work || []).map((w) => clean(w.description, 120)).filter(Boolean),
    work_tags: [...new Set((work || []).flatMap((w) => w.tags || []).map((x) => clean(x, 24)))].slice(0, 10),
    credentials: (creds || []).map((c) => clean(c.name, 60)).filter(Boolean),
  };
  const r = await runAI(env, [{ role: 'system', content: HL_SYS }, { role: 'user', content: 'Facts (JSON):\n' + JSON.stringify(facts) }], 200);
  const head = clean(r.headline, 80), bio = clean(r.bio, 400);
  if (!head && !bio) throw new Error('empty');
  return json({ headline: head, bio, left: t.left });
}

// pageview logger (v34) ---------------------------------------------------------------------------------------------
// No cookies, no IPs stored. Visitor = sha256(today's random salt | ip | user agent), truncated; the salt lives in the DB
// for one day and is then deleted, so hashes can't be linked across days or reversed. Bots are dropped by user agent.
// Writes go through log_hit(), which needs env.HIT_KEY (a Pages secret), so only this worker can write traffic rows.
const BOT_UA = /bot|crawl|spider|slurp|archiver|preview|fetch|facebookexternalhit|embedly|quora|whatsapp|telegram|discord|slack|skype|vkshare|pinterest|redditbot|headless|lighthouse|pagespeed|pingdom|uptime|monitor|curl|wget|python|go-http|java\/|okhttp|node|axios|undici|scrapy|httpclient|libwww|phantom|selenium|puppeteer|playwright|cypress/i;
const noContent = () => new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
let saltCache = { day: '', salt: '' };
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function rpcAnon(fn, body) {
  const r = await fetch(`${SB}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: ANON, authorization: 'Bearer ' + ANON, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('db ' + r.status);
  return r.json();
}
async function hit(req, env, ctx) {
  const ua = (req.headers.get('user-agent') || '').slice(0, 400);
  if (!env.HIT_KEY || !ua || BOT_UA.test(ua) || !/Mozilla\//.test(ua)) return noContent();
  if (Number(req.headers.get('content-length') || 0) > 2048) return fail(413, 'Too large');
  const b = await req.text().then((t) => JSON.parse(t.slice(0, 2048))).catch(() => null);
  if (!b || typeof b !== 'object') return fail(400, 'Bad request');
  const host = new URL(req.url).hostname;
  const path = String(b.p || '/').toLowerCase().replace(/[^a-z0-9/_@.-]/g, '').slice(0, 60) || '/';
  let ref = null;
  try { if (b.r) { const h = new URL(String(b.r).slice(0, 500)).hostname.toLowerCase().replace(/^(www|m|l|lm)\./, ''); if (h && h !== host && !h.endsWith('kallus.app') && !h.endsWith('kallus.pages.dev')) ref = h.slice(0, 80); } } catch { /* not a URL */ }
  const utm = String(b.u || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 40) || null;
  const device = ['mobile', 'tablet', 'desktop'].includes(b.d) ? b.d : /iPad|Tablet/i.test(ua) ? 'tablet' : /Mobi|iPhone|Android/i.test(ua) ? 'mobile' : 'desktop';
  const country = String(req.cf?.country || req.headers.get('cf-ipcountry') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2) || null;
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' });
  const work = (async () => {
    if (saltCache.day !== day) saltCache = { day, salt: await rpcAnon('hit_salt', { p_key: env.HIT_KEY }) };
    const ip = req.headers.get('cf-connecting-ip') || '';
    const vhash = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${saltCache.salt}|${ip}|${ua}`))).slice(0, 32);
    await rpcAnon('log_hit', { p_key: env.HIT_KEY, p_path: path, p_ref: ref, p_utm: utm, p_device: device, p_country: country, p_vhash: vhash, p_signed_in: b.s === true });
  })().catch((e) => console.log('hit error', String(e?.message || e).slice(0, 40)));   // a code only, never request data
  if (ctx?.waitUntil) ctx.waitUntil(work); else await work;
  return noContent();
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (req.method !== 'POST') return fail(405, 'POST only');
    const o = req.headers.get('origin'); if (o && o !== url.origin) return fail(403, 'Wrong origin');
    if (url.pathname === '/api/hit') return hit(req, env, ctx).catch(() => noContent());
    try {
      if (url.pathname === '/api/ai/fill') return await fill(req, env);
      if (url.pathname === '/api/ai/headline') return await headline(req, env);
      return fail(404, 'Not found');
    } catch (e) {
      const m = String(e?.message || e), code = /^db \d+$/.test(m) ? m.replace(' ', '_') : /timeout/.test(m) ? 'timeout' : /json|JSON/.test(m) ? 'parse' : /empty/.test(m) ? 'empty' : 'ai';
      console.log('ai error', url.pathname, code);   // a code only, never user data
      return json({ error: 'AI is unavailable right now', code }, 502);
    }
  },
};
