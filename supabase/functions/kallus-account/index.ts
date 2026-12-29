// kallus-account: in-app account deletion (Apple 5.1.1(v)), user data export (Phase 1 privacy),
// and admin post removal with file & Stream cleanup.
// Runs with the service role. Every action first checks the caller's own session; admin actions are re-checked in SQL (private.admins).
import { createClient } from 'npm:@supabase/supabase-js@2';
const SB = Deno.env.get('SUPABASE_URL')!, SR = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const CF_ACCOUNT_ID = Deno.env.get('CF_ACCOUNT_ID') || '';
const CF_STREAM_TOKEN = Deno.env.get('CF_STREAM_TOKEN') || '';
const OK_ORIGIN = /^(https:\/\/(www\.)?kallus\.app|https:\/\/[a-z0-9-]+\.kallus\.pages\.dev|https:\/\/kallus\.pages\.dev|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;
const cors = (o: string | null) => ({ 'Access-Control-Allow-Origin': o && OK_ORIGIN.test(o) ? o : 'https://kallus.app', 'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin' });
const svc = createClient(SB, SR, { auth: { persistSession: false, autoRefreshToken: false } });
const PUBLIC_BUCKETS = new Set(['post-photos', 'post-clips']);

async function removeFiles(list: { bucket: string; name: string }[]) {
  const by: Record<string, string[]> = {};
  for (const f of list) if (f?.bucket && f?.name) (by[f.bucket] ||= []).push(f.name);
  let n = 0;
  for (const [b, names] of Object.entries(by)) for (let i = 0; i < names.length; i += 900) {
    const { data, error } = await svc.storage.from(b).remove(names.slice(i, i + 900));
    if (error) throw new Error('storage: ' + error.message); n += data?.length || 0;
  }
  return n;
}

async function purgeStreamUids(uids: string[]) {
  if (!CF_ACCOUNT_ID || !CF_STREAM_TOKEN || !uids.length) return 0;
  let n = 0;
  for (const uid of uids) {
    if (!/^[a-f0-9]{32}$/.test(uid)) continue;
    try {
      const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/stream/${uid}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer ' + CF_STREAM_TOKEN },
      });
      if (r.ok || r.status === 404) n++;
    } catch { /* best-effort Stream purge */ }
  }
  return n;
}

async function buildMediaLinks(list: { bucket: string; name: string }[]) {
  const out: { bucket: string; path: string; url: string | null; access: 'public' | 'signed_1h' }[] = [];
  const privByBucket: Record<string, string[]> = {};
  for (const f of list.slice(0, 500)) {
    if (!f?.bucket || !f?.name) continue;
    if (PUBLIC_BUCKETS.has(f.bucket)) {
      const enc = f.name.split('/').map(encodeURIComponent).join('/');
      out.push({ bucket: f.bucket, path: f.name, url: `${SB}/storage/v1/object/public/${f.bucket}/${enc}`, access: 'public' });
    } else {
      (privByBucket[f.bucket] ||= []).push(f.name);
    }
  }
  for (const [b, names] of Object.entries(privByBucket)) {
    try {
      const { data } = await svc.storage.from(b).createSignedUrls(names, 3600);
      const byPath = new Map((data || []).map((x) => [x.path, x.signedUrl || null]));
      for (const n of names) out.push({ bucket: b, path: n, url: byPath.get(n) || null, access: 'signed_1h' });
    } catch {
      for (const n of names) out.push({ bucket: b, path: n, url: null, access: 'signed_1h' });
    }
  }
  return out;
}

Deno.serve(async (req) => {
  const H = { ...cors(req.headers.get('origin')), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  const out = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: H });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: H });
  if (req.method !== 'POST') return out({ error: 'POST only' }, 405);
  const auth = req.headers.get('authorization') || '';
  if (!/^Bearer [\w.-]{20,}$/.test(auth)) return out({ error: 'Sign in first' }, 401);
  const { data: u, error: ue } = await svc.auth.getUser(auth.slice(7));
  if (ue || !u?.user) return out({ error: 'Sign in first' }, 401);
  const me = u.user;
  const body = await req.json().catch(() => ({}));
  try {
    if (body.action === 'export_data') {
      const uc = createClient(SB, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false, autoRefreshToken: false } });
      const { data: payload, error: ee } = await uc.rpc('export_my_data');
      if (ee) {
        if (ee.code === 'P0429' || /rate limit/i.test(ee.message || '')) {
          return out({ error: 'You\u2019ve exported your data several times in the last hour. Wait a bit and try again.' }, 429);
        }
        return out({ error: ee.message || 'Could not export your data.' }, ee.code === '42501' ? 403 : 400);
      }
      const [{ data: files }, { data: streamUids }] = await Promise.all([
        svc.rpc('account_purge_paths', { p_user: me.id }),
        svc.rpc('account_purge_stream_uids', { p_user: me.id }),
      ]);
      const mediaLinks = await buildMediaLinks(Array.isArray(files) ? files : []);
      const fullExport = {
        ...(payload && typeof payload === 'object' ? payload : {}),
        account: {
          id: me.id,
          email: me.email || null,
          created_at: me.created_at || null,
          email_confirmed_at: me.email_confirmed_at || null,
          last_sign_in_at: me.last_sign_in_at || null,
          provider: me.app_metadata?.provider || 'email',
        },
        media_links: {
          note: 'Links to private documents and DM photos expire after 1 hour. Re-run export anytime for fresh links.',
          storage_files: mediaLinks,
          stream_video_uids: Array.isArray(streamUids) ? streamUids : [],
        },
      };
      return out({ ok: true, export: fullExport });
    }
    if (body.action === 'delete_account') {
      if (body.confirm !== 'DELETE') return out({ error: 'Type DELETE to confirm' }, 400);
      if (me.email && me.app_metadata?.provider === 'email') {
        if (typeof body.password !== 'string' || !body.password) return out({ error: 'Enter your password' }, 400);
        const pc = createClient(SB, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
        const { error: pe } = await pc.auth.signInWithPassword({ email: me.email, password: body.password });
        if (pe) return out({ error: 'That password isn’t right' }, 403);
        await pc.auth.signOut().catch(() => {});
      }
      const uc0 = createClient(SB, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false, autoRefreshToken: false } });
      const { data: adm, error: ae } = await uc0.rpc('is_admin');
      if (ae) throw new Error('admin check: ' + ae.message);
      const isAdmin = adm === true;
      if (isAdmin && body.admin_ack !== true) return out({ error: 'This is an admin account. Confirm you want to delete it anyway.', admin: true }, 409);

      // 1. Collect & purge Cloudflare Stream walkthrough/company video UIDs (best-effort when CF Stream env vars are configured)
      const { data: streamUids } = await svc.rpc('account_purge_stream_uids', { p_user: me.id });
      const streamPurged = await purgeStreamUids(Array.isArray(streamUids) ? streamUids : []);

      // 2. Collect & remove Supabase Storage files (photos, clips, docs, DMs)
      const { data: files, error: fe } = await svc.rpc('account_purge_paths', { p_user: me.id });
      if (fe) throw new Error('paths: ' + fe.message);
      const removed = await removeFiles(files || []);

      // 3. Explicitly remove user-uploaded company_photos rows (in case of non-cascading FK)
      await svc.from('company_photos').delete().eq('uploaded_by', me.id);

      // 4. Delete auth user (cascades profile/content; trg_archive_tos_acceptance preserves minimal non-PII ToS audit hash)
      const { error: de } = await svc.auth.admin.deleteUser(me.id);
      if (de) throw new Error('delete: ' + de.message);
      return out({ ok: true, files: removed, streamPurged });
    }
    if (body.action === 'use_recovery_code') {
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      if (!code) return out({ error: 'Enter a recovery code.' }, 400);
      const { data: res, error: re } = await svc.rpc('consume_mfa_recovery_code', { p_user: me.id, p_code: code });
      if (re) return out({ error: 'Could not check recovery code. Try again.' }, 500);
      if (!res?.ok) return out({ error: res?.error || 'That recovery code isn\u2019t valid.' }, res?.rate_limited ? 429 : 400);
      // Remove verified TOTP factors via Supabase Auth Admin API so the user can enter and re-enroll
      const { data: fl, error: fle } = await svc.auth.admin.mfa.listFactors({ userId: me.id });
      if (fle) return out({ error: 'Could not reset two-factor authentication. Contact support@kallus.app.' }, 500);
      const factors = fl?.factors || [];
      for (const f of factors) {
        if (f.factor_type === 'totp') {
          await svc.auth.admin.mfa.deleteFactor({ userId: me.id, id: f.id }).catch(() => {});
        }
      }
      return out({ ok: true, factors_removed: factors.filter((f: { factor_type: string }) => f.factor_type === 'totp').length });
    }
    if (body.action === 'admin_remove_post') {
      const uc = createClient(SB, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false, autoRefreshToken: false } });
      const { data, error } = await uc.rpc('admin_remove_post', { p_post: body.post_id });
      if (error) return out({ error: error.message }, error.code === '42501' ? 403 : 400);
      const list = [...(data?.photos || []).map((n: string) => ({ bucket: 'post-photos', name: n })), ...(data?.video ? [{ bucket: 'post-clips', name: data.video }] : [])];
      const removed = await removeFiles(list).catch(() => 0);
      return out({ ok: true, files: removed });
    }
    return out({ error: 'Unknown action' }, 400);
  } catch (e) {
    console.log('kallus-account error', String((e as Error)?.message || e).slice(0, 80));
    return out({ error: 'Something went wrong. Try again.' }, 500);
  }
});
