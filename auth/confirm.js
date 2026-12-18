// Kallus email confirmation handler. The confirmation email links to kallus.app/auth/confirm?token_hash=…&type=email
// (same domain as the sender, so mail filters see no mismatched link). Nothing happens on the GET itself: the one-time token is
// only spent by the POST below, after the person taps the button, so mail-scanner prefetchers and link detonation sandboxes cannot use it up. Works on any device (no PKCE verifier needed).
import { createClient } from '/vendor/supabase-js.mjs';
const SUPABASE_URL = 'https://vkqntqdywdkfgtxuqvez.supabase.co';
const ANON = 'sb_publishable_K6Rlt5bvRFDZoXnlD4OMwg_oYw8Prgh'; // publishable key, public by design
const OK_TYPES = ['email', 'signup', 'magiclink', 'email_change', 'recovery', 'invite'];
const $ = (id) => document.getElementById(id);
const fail = (h, p) => { $('busy').hidden = true; $('ask').hidden = true; if (h) $('badh').textContent = h; if (p) $('badp').textContent = p; $('bad').hidden = false; };
(async () => {
  // v90: an email confirmation link is a real Kallus link; leave Demo Mode if this browser saved it from an earlier ?demo=1 visit.
  try { localStorage.removeItem('kallus.mode'); } catch {}
  const q = new URLSearchParams(location.search);
  const token_hash = q.get('token_hash'); const type = q.get('type') || 'email';
  if (!token_hash || !OK_TYPES.includes(type)) return fail('This link is incomplete', 'Open the newest email from Kallus and tap its button again, or open Kallus and sign in.');
  $('ask').hidden = false;
  $('go').addEventListener('click', async () => {
  $('ask').hidden = true; $('busy').hidden = false;
  history.replaceState(null, '', '/auth/confirm'); // keep the one-time token out of history and the address bar
  try {
    const sb = createClient(SUPABASE_URL, ANON, { auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    const { data, error } = await sb.auth.verifyOtp({ token_hash, type });
    if (error || !data?.session) return fail();
    if (type === 'recovery') { try { localStorage.setItem('kallus-set-pw', '1'); } catch {} } // app opens 'Choose a new password' (v50)
    location.replace('/');
  } catch { fail(); }
  }, { once: true });
})();
