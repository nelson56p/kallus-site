// kallus-push (v124): sends Web Push (platform 'web', RFC 8291 + VAPID) and native iOS APNs (platform 'apns', token auth)
// notifications when Kallus is closed.
// Called by Postgres AFTER INSERT triggers (migration 066) through pg_net with the shared key in x-push-key.
// Secrets (hook key, VAPID keypair, APNs .p8 key + Key ID) live in Supabase Vault and are read through the
// service_role-only RPC push_config() (migration 067 adds the APNs fields), falling back to Edge Function secrets
// PUSH_HOOK_SECRET / VAPID_* / APNS_* when those are set. Not for browsers.
import { createClient } from 'npm:@supabase/supabase-js@2';

const SB = Deno.env.get('SUPABASE_URL')!;
const SR = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const svc = createClient(SB, SR, { auth: { persistSession: false, autoRefreshToken: false } });

type Cfg = {
  hook: string; vapid_private: string; vapid_public: string; vapid_subject: string;
  apns_key: string; apns_key_id: string; apns_team_id: string; apns_bundle_id: string;
};
let cfgCache: { at: number; cfg: Cfg } | null = null;
async function config(): Promise<Cfg> {
  if (cfgCache && Date.now() - cfgCache.at < 5 * 60_000) return cfgCache.cfg;
  const { data, error } = await svc.rpc('push_config');
  if (error) throw error;
  const c = (data || {}) as Partial<Cfg>;
  const cfg: Cfg = {
    hook: Deno.env.get('PUSH_HOOK_SECRET') || c.hook || '',
    vapid_private: Deno.env.get('VAPID_PRIVATE_KEY') || c.vapid_private || '',
    vapid_public: Deno.env.get('VAPID_PUBLIC_KEY') || c.vapid_public || '',
    vapid_subject: Deno.env.get('VAPID_SUBJECT') || c.vapid_subject || 'mailto:support@kallus.app',
    apns_key: Deno.env.get('APNS_KEY_P8') || c.apns_key || '',
    apns_key_id: Deno.env.get('APNS_KEY_ID') || c.apns_key_id || '',
    apns_team_id: Deno.env.get('APNS_TEAM_ID') || c.apns_team_id || '25Q6XCN5YL',
    apns_bundle_id: Deno.env.get('APNS_BUNDLE_ID') || c.apns_bundle_id || 'com.kallus.app',
  };
  cfgCache = { at: Date.now(), cfg };
  return cfg;
}

const enc = new TextEncoder();
function eq(a: string, b: string): boolean {
  const x = enc.encode(a), y = enc.encode(b);
  let d = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0 && a.length > 0;
}
function b64u(buf: ArrayBuffer | Uint8Array): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = ''; for (const c of b) s += String.fromCharCode(c);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64u(s: string): Uint8Array {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function cat(...a: Uint8Array[]): Uint8Array {
  const n = a.reduce((t, x) => t + x.length, 0), o = new Uint8Array(n); let p = 0;
  for (const x of a) { o.set(x, p); p += x.length; }
  return o;
}
async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

// RFC 8291 aes128gcm encryption
async function encryptPayload(plain: Uint8Array, p256dh: string, auth: string): Promise<Uint8Array> {
  const uaPub = unb64u(p256dh), authSecret = unb64u(auth);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const prkKey = await hmac(authSecret, shared);
  const ikm = await hmac(prkKey, cat(enc.encode('WebPush: info\0'), uaPub, asPub, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const record = cat(plain, new Uint8Array([2]));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, record));
  const rs = new Uint8Array([0, 0, 0x10, 0]); // 4096
  return cat(salt, rs, new Uint8Array([asPub.length]), asPub, ct);
}

async function vapidHeader(endpoint: string, cfg: Cfg): Promise<string> {
  const pub = unb64u(cfg.vapid_public);
  const jwk: JsonWebKey = { kty: 'EC', crv: 'P-256', d: cfg.vapid_private, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), ext: true };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: cfg.vapid_subject })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + body)));
  return 'vapid t=' + head + '.' + body + '.' + b64u(sig) + ', k=' + cfg.vapid_public;
}

type Ev = {
  source: 'notification' | 'dm' | 'crew'; user_id: string; id?: string; kind?: string;
  actor_id?: string | null; actor_name?: string | null; post_id?: string | null; work_entry_id?: string | null;
  comment_id?: string | null; crew_id?: string | null; crew_slug?: string | null; crew_name?: string | null;
  conversation_id?: string | null; snippet?: string | null; request?: boolean;
};
const clip = (s: string | null | undefined, n = 90) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const crewPath = (e: Ev) => '#/crews/' + encodeURIComponent(e.crew_slug || e.crew_id || '');

// Mirrors notifText() / notifTarget() in app.js
function compose(e: Ev): { title: string; body: string; url: string; tag: string } {
  const who = (e.actor_name || '').trim() || 'Someone';
  if (e.source === 'dm') {
    return { title: e.request ? who + ' sent you a message request' : who, body: clip(e.snippet) || 'Sent you a message', url: '/#/messages/' + e.conversation_id, tag: 'dm-' + e.conversation_id };
  }
  if (e.source === 'crew') {
    return { title: e.crew_name || 'Crew chat', body: who + ': ' + (clip(e.snippet) || 'New message'), url: '/#/messages/g.' + e.crew_id, tag: 'crew-' + e.crew_id };
  }
  const k = e.kind || '';
  const on = e.work_entry_id ? 'your work' : 'your post';
  const q = e.snippet ? ' “' + clip(e.snippet, 70) + '”' : '';
  let body = who, url = '/#/notifications';
  switch (k) {
    case 'like': body = who + ' liked ' + on; break;
    case 'comment_like': body = who + ' liked your comment' + q; break;
    case 'comment': body = who + ' commented on ' + on + q; break;
    case 'reply': body = who + ' replied to your comment' + q; break;
    case 'connect_request': body = who + ' wants to connect'; url = '/#/connections'; break;
    case 'connect_accept': body = who + ' accepted your request. You’re connected'; if (e.actor_id) url = '/#/u/' + e.actor_id; break;
    case 'new_member': body = who + ' just joined' + (e.snippet ? ' from ' + e.snippet : '') + ' · say hi'; if (e.actor_id) url = '/#/u/' + e.actor_id; break;
    case 'new_member_batch': { const raw = String(e.snippet || ''), glob = raw.startsWith('g:'); const n = Math.max(1, Number(glob ? raw.slice(2) : raw) || 1); body = n + ' new ' + (n === 1 ? 'person' : 'people') + ' ' + (glob ? 'joined Kallus' : 'near you joined'); url = '/#/everyone'; break; }
    case 'crew_join': body = who + ' joined your crew' + (e.crew_name || e.snippet ? ' ' + (e.crew_name || e.snippet) : ''); if (e.crew_slug || e.crew_id) url = '/' + crewPath(e); break;
    case 'company_confirm': body = who + ' tagged ' + (e.snippet || 'your company') + ' on a job. Did they work with you?'; break;
    case 'company_confirmed': body = (e.snippet || 'A company') + ' confirmed your work'; break;
    case 'vouch': body = e.work_entry_id ? who + ' vouched for your work' + q : who + ' vouched for your hours' + (e.snippet ? ': ' + e.snippet : ''); url = '/#/passport'; break;
    case 'invite_joined': body = who + ' just joined Kallus from your invite'; if (e.actor_id) url = '/#/u/' + e.actor_id; break;
  }
  if (url === '/#/notifications') {
    if (e.post_id) url = '/#/post/' + e.post_id + (e.comment_id ? '/' + e.comment_id : '');
    else if (e.work_entry_id) url = '/#/passport';
  }
  const tag = k === 'like' || k === 'comment_like' ? k + '-' + (e.post_id || e.work_entry_id || e.comment_id || e.id) : 'n-' + (e.id || k);
  return { title: 'Kallus', body, url, tag };
}


// ---- APNs (native iOS app, v124) -------------------------------------------------------------------------
// Token-based auth: ES256 JWT signed with the APNs .p8 key (PKCS#8), cached and reused for up to 45 minutes
// (Apple rejects tokens older than 60 min and throttles tokens regenerated more often than every 20 min).
type ApnsJwt = { jwt: string; at: number; kid: string };
let apnsJwt: ApnsJwt | null = null;
const APNS_JWT_TTL_MS = 45 * 60_000;

function pemToDer(pem: string): Uint8Array {
  const body = pem.split('\\n').join('\n').replace(/-----BEGIN [^-]+-----/, '').replace(/-----END [^-]+-----/, '').replace(/\s+/g, '');
  if (!body) throw new Error('apns key empty');
  const bin = atob(body); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function makeApnsJwt(cfg: Cfg, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(cfg.apns_key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(enc.encode(JSON.stringify({ alg: 'ES256', kid: cfg.apns_key_id })));
  const body = b64u(enc.encode(JSON.stringify({ iss: cfg.apns_team_id, iat: nowSec })));
  // WebCrypto ECDSA output is raw r||s (64 bytes), which is exactly the JWS ES256 signature format.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + body)));
  return head + '.' + body + '.' + b64u(sig);
}

async function apnsAuthJwt(cfg: Cfg): Promise<string> {
  if (apnsJwt && apnsJwt.kid === cfg.apns_key_id && Date.now() - apnsJwt.at < APNS_JWT_TTL_MS) return apnsJwt.jwt;
  const jwt = await makeApnsJwt(cfg);
  apnsJwt = { jwt, at: Date.now(), kid: cfg.apns_key_id };
  return jwt;
}

function apnsConfigured(cfg: Cfg): boolean {
  return !!cfg.apns_key && !!cfg.apns_key_id && !!cfg.apns_team_id && !!cfg.apns_bundle_id;
}

type Msg = { title: string; body: string; url: string; tag: string };
function apnsPayload(m: Msg): string {
  return JSON.stringify({
    aps: { alert: { title: m.title, body: m.body }, sound: 'default', 'thread-id': m.tag },
    url: m.url,
  });
}

type ApnsResult = { status: number; reason: string; outcome: 'sent' | 'gone' | 'failed' | 'skipped' };
async function sendApns(t: Target, m: Msg, cfg: Cfg): Promise<ApnsResult> {
  const token = String(t.apns_token || '').toLowerCase();
  if (!/^[0-9a-f]{32,256}$/.test(token)) return { status: 0, reason: 'bad token format', outcome: 'gone' };
  const host = t.apns_env === 'sandbox' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';
  const body = apnsPayload(m);
  const post = async (jwt: string) => {
    const r = await fetch(host + '/3/device/' + token, {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: {
        'authorization': 'bearer ' + jwt,
        'apns-topic': cfg.apns_bundle_id,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'apns-expiration': String(Math.floor(Date.now() / 1000) + 86400),
        'apns-collapse-id': m.tag.slice(0, 64),
        'content-type': 'application/json',
      },
      body,
    });
    let reason = '';
    if (r.status !== 200) { try { reason = String(((await r.json()) as { reason?: string }).reason || ''); } catch { /* ignore */ } }
    else await r.body?.cancel().catch(() => {});
    return { status: r.status, reason };
  };
  let res = await post(await apnsAuthJwt(cfg));
  if (res.status === 403 && (res.reason === 'ExpiredProviderToken' || res.reason === 'InvalidProviderToken')) {
    apnsJwt = null; // re-mint once
    if (res.reason === 'ExpiredProviderToken') res = await post(await apnsAuthJwt(cfg));
  }
  if (res.status === 200) return { ...res, outcome: 'sent' };
  // 410 Unregistered; 400 BadDeviceToken / DeviceTokenNotForTopic = token no longer valid for this app/environment.
  if (res.status === 410 || (res.status === 400 && (res.reason === 'BadDeviceToken' || res.reason === 'DeviceTokenNotForTopic' || res.reason === 'Unregistered'))) {
    return { ...res, outcome: 'gone' };
  }
  return { ...res, outcome: 'failed' };
}

type Target = { id: string; platform: string; endpoint: string | null; p256dh: string | null; auth: string | null; apns_token: string | null; apns_env?: string | null };

async function sendWeb(t: Target, payload: string, cfg: Cfg) {
  const body = await encryptPayload(enc.encode(payload), t.p256dh!, t.auth!);
  const r = await fetch(t.endpoint!, {
    method: 'POST', signal: AbortSignal.timeout(10000),
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      'TTL': '86400',
      'Urgency': 'normal',
      'Authorization': await vapidHeader(t.endpoint!, cfg),
    },
    body,
  });
  await r.body?.cancel().catch(() => {});
  return r.status;
}

Deno.serve(async (req) => {
  const out = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  if (req.method !== 'POST') return out({ error: 'POST only' }, 405);
  let cfg: Cfg;
  try { cfg = await config(); } catch { return out({ error: 'config' }, 500); }
  if (!eq(cfg.hook, req.headers.get('x-push-key') || '')) return out({ error: 'no' }, 401);
  const ev = await req.json().catch(() => null) as Ev | null;
  if (!ev || !ev.user_id || !ev.source) return out({ error: 'bad payload' }, 400);
  if (ev.source === 'notification' && (ev.kind === 'report_alert' || ev.kind === 'report_urgent')) return out({ skipped: 'admin' });
  try {
    const { data, error } = await svc.rpc('push_targets', { p_user: ev.user_id });
    if (error) throw error;
    const targets = (data || []) as Target[];
    const msg = compose(ev);
    const payload = JSON.stringify(msg);
    const res = { sent: 0, gone: 0, failed: 0, skipped: 0 };
    await Promise.all(targets.map(async (t) => {
      if (t.platform === 'apns') {
        if (!t.apns_token || !apnsConfigured(cfg)) { res.skipped++; return; } // APNs key not installed yet
        try {
          const r = await sendApns(t, msg, cfg);
          if (r.outcome === 'sent') { res.sent++; await svc.rpc('push_ok_apns', { p_token: t.apns_token }); }
          else if (r.outcome === 'gone') { res.gone++; await svc.rpc('push_gone_apns', { p_token: t.apns_token }); }
          else { res.failed++; console.warn('apns status', r.status, r.reason); await svc.rpc('push_fail_apns', { p_token: t.apns_token }); }
        } catch (e) { res.failed++; console.warn('apns error', String((e as Error).message || e).slice(0, 120)); await svc.rpc('push_fail_apns', { p_token: t.apns_token }); }
        return;
      }
      if (t.platform !== 'web' || !t.endpoint || !t.p256dh || !t.auth) { res.skipped++; return; }
      try {
        const st = await sendWeb(t, payload, cfg);
        if (st >= 200 && st < 300) { res.sent++; await svc.rpc('push_ok', { p_endpoint: t.endpoint }); }
        else if (st === 404 || st === 410) { res.gone++; await svc.rpc('push_gone', { p_endpoint: t.endpoint }); }
        else { res.failed++; console.warn('push status', st); await svc.rpc('push_fail', { p_endpoint: t.endpoint }); }
      } catch (e) { res.failed++; console.warn('push error', String((e as Error).message || e).slice(0, 120)); await svc.rpc('push_fail', { p_endpoint: t.endpoint }); }
    }));
    return out({ source: ev.source, kind: ev.kind ?? null, targets: targets.length, ...res });
  } catch (e) {
    console.error('kallus-push', String((e as Error).message || e).slice(0, 200));
    return out({ error: 'failed' }, 500);
  }
});
