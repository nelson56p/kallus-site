/* =============================================================================
   KALLUS v1 LIVE — Vibe · Jobs · Passport (single file, no build step)
   Layers:  CONFIG → utils → scenes (illustrated demo photos) → seed (DEMO DATA)
            → MockAdapter | SupabaseAdapter → KallusAPI → Domain (pure)
            → store → views → sheets → events → router → PWA → boot
   ========================================================================== */

import { resolvePlace, placeMatches, placeLabel, nearEnough, normRegion } from '/places.mjs?v=65969f86e3';
import qrcode from '/vendor/qrcode.mjs?v=e3793ea824';   // qrcode-generator 1.4.4 (MIT), vendored: CSP is script-src 'self'

// Pretty links (/c/:token confirm, /p/:token share, /post/:id, /crews/:id) are served as this page.
// Map them onto the hash router before anything else reads the URL.
(() => {
  if (/^\/(proof|vibe)\/?$/.test(location.pathname)) { history.replaceState(null, '', `/${location.search}#/proof`); return; }   // kallus.app/proof (old: /vibe)
  if (/^\/landing\/?$/.test(location.pathname)) { history.replaceState(null, '', `/${location.search}#/landing`); return; }   // v95: kallus.app/landing (landing preview, also when signed in)
  if (/^\/help\/?$/.test(location.pathname)) { history.replaceState(null, '', `/${location.search}#/help`); return; }   // kallus.app/help (public)
  if (/^\/schools\/?$/.test(location.pathname)) { history.replaceState(null, '', `/${location.search}#/schools`); return; }   // kallus.app/schools (public, v84)
  if (/^\/admin\/?$/.test(location.pathname)) { history.replaceState(null, '', `/${location.search}#/admin`); return; }   // kallus.app/admin (admins only)
  const at = location.pathname.match(/^\/@([A-Za-z0-9._]{3,20})\/?$/);   // kallus.app/@username
  const m = at ? [null, 'u', '@' + at[1].toLowerCase()] : location.pathname.match(/^\/(c|p|post|crews|u)\/([^/]+)\/?$/);
  if (!m) return;
  let token = m[2];
  try { token = decodeURIComponent(token); } catch { /* keep the raw segment */ }
  const name = { c: 'confirm', p: 'share', post: 'post', crews: 'crews', u: 'u' }[m[1]];
  const hash = `#/${name}/${encodeURIComponent(token)}`;
  if (location.pathname === '/' && location.hash === hash) return;
  history.replaceState(null, '', `/${location.search}${hash}`);
})();

// 1. CONFIG ------------------------------------------------------------------
// Demo mode (invented data, this browser only) is opt-in: "Try the demo" button or ?demo=1. Exit from Me.
const DEMO_KEY = 'kallus.mode';
(() => { try { const q = new URLSearchParams(location.search); if (q.get('demo') === '1') localStorage.setItem(DEMO_KEY, 'demo'); if (q.get('demo') === '0') localStorage.removeItem(DEMO_KEY); } catch {} })();
// v90: a real invite / share / deep link (crew invite from a text, Passport share, confirm link, profile, post, email confirm)
// always opens the real Kallus, even if this browser visited ?demo=1 earlier and Demo Mode is still saved. Only an explicit ?demo=1
// keeps Demo Mode. Runs after pretty links are mapped to the hash router and before the adapter (MockAdapter vs SupabaseAdapter) is chosen.
(() => { try {
  if (new URLSearchParams(location.search).get('demo') === '1' || new URLSearchParams((location.hash.split('?')[1] || '')).get('demo') === '1') return;
  const deep = /^\/(crews|c|p|u|post|auth)\/[^/]+/i.test(location.pathname) || /^\/@[A-Za-z0-9._]{3,20}\/?$/.test(location.pathname)
    || /^#\/(crews|c|p|u|post|confirm|share|auth)\/[^/?]+/i.test(location.hash || '');
  if (!deep) return;
  localStorage.removeItem(DEMO_KEY);
  try { sessionStorage.removeItem('kallus.adminPreview'); } catch {}
} catch {} })();
// v78: admin "Preview the demo". A per-tab sessionStorage flag swaps the API layer to the demo stub for this tab only.
// The real Supabase session and the signed-out demo flag (localStorage) are left untouched. Only honored when a real session is stored.
const PREVIEW_KEY = 'kallus.adminPreview';
const PREVIEW_DB_KEY = 'kallus.preview.db';
const storedSession = () => { try { return Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k) && localStorage.getItem(k)); } catch { return false; } };
const PREVIEW = (() => { try { if (sessionStorage.getItem(PREVIEW_KEY) !== '1') return false; if (localStorage.getItem(DEMO_KEY) === 'demo' || !storedSession()) { sessionStorage.removeItem(PREVIEW_KEY); return false; } return true; } catch { return false; } })();
const CONFIG = Object.freeze({
  adapter: (() => { try { return localStorage.getItem(DEMO_KEY) === 'demo' || PREVIEW ? 'mock' : 'supabase'; } catch { return 'supabase'; } })(), // 'mock' | 'supabase'
  supabaseUrl: 'https://vkqntqdywdkfgtxuqvez.supabase.co',
  supabaseAnonKey: 'sb_publishable_K6Rlt5bvRFDZoXnlD4OMwg_oYw8Prgh',   // publishable (anon) key: public by design; RLS protects data. Never put a secret/service key here.
  mockLatencyMs: 60,
  storageKey: 'kallus.mvp1.db',
  publicBase: location.origin,   // canonical links (/c/:token confirm, /p/:token passport) on whatever host is serving the app
  confirmLinkDays: 14,
  badge: { windowDays: 365, minWorkEntries: 3 },   // Verified = confirmed email + 3 completed-work entries with photos (server: passport_badge(), migration 010)
  nearbyMiles: 60,
  serviceWorker: '/sw.js',      // registered only when served over http(s) and the file exists
});

// 2. utils -------------------------------------------------------------------
const DAY = 864e5;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CREW_EMOJI = ['🛠', '🦌', '🎣', '🛻', '⚡', '🪵', '🔥', '🚜', '🔨', '🧰', '🧱', '🏠', '🌲', '🐟', '👷', '🦺'];
const safeEmoji = (v) => esc(CREW_EMOJI.includes(String(v ?? '')) ? v : '🛠');
const safeColor = (v, fallback = '#c9a463') => (/^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(String(v ?? '')) ? String(v) : fallback);
// Crew icons: 24x24 stroke glyphs (currentColor), keyed by crews.icon. Inline so the CSP (script-src 'self') is untouched.
const CREW_ICONS = {
  bolt: '<path d="M13.2 2.5 5 13.6h6L10 21.5l9-12.1h-6.1z"/>',
  framing: '<path d="m9.6 10.4-6 8.2a1.7 1.7 0 0 0 2.4 2.4l8.2-6"/><path d="m9 6.2 5-3.4 7 7-3.4 5-3.2-1.6-4.5-4.5z"/>',
  wrench: '<path d="M15.6 3.6a4.6 4.6 0 0 0-4.3 6.2l-7.5 7.5a2.1 2.1 0 0 0 3 3l7.5-7.5a4.6 4.6 0 0 0 6.2-4.3l-3 2.9-2.7-.7-.7-2.7z"/>',
  snowflake: '<path d="M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8l16.4-9.6"/><path d="m9.6 4.2 2.4 2.2 2.4-2.2M9.6 19.8l2.4-2.2 2.4 2.2"/>',
  barrow: '<path d="M3.5 8.5h13.2L14 15.5H7z"/><path d="M3.5 8.5 2 5.5M7.4 15.5l-2 5M14 15.5l3 1.3"/><circle cx="19" cy="17" r="2.4"/>',
  roof: '<path d="m2.5 12.2 9.5-8 9.5 8"/><path d="M5 10.4V20h14v-9.6"/><path d="M9.6 20v-5.2h4.8V20"/>',
  flame: '<path d="M12 2.5c.9 3.6 5.2 5.7 5.2 10.6a5.2 5.2 0 0 1-10.4 0c0-2 .9-3.4 2-4.4.2 1.6.9 2.3 1.8 2.8-.3-3 .1-6.2 1.4-9z"/>',
  excavator: '<rect x="3" y="16.5" width="12" height="4" rx="2"/><path d="M5 16.5v-5h6.2l2.3 3v2"/><path d="M11 11.5 17 5l3.8 3.8"/><path d="m20.8 8.8-1.2 5h-3.2"/>',
  piston: '<rect x="7" y="3" width="10" height="9.5" rx="1.6"/><path d="M7 7.2h10M12 12.5v5"/><circle cx="12" cy="19.4" r="2"/>',
  drywall: '<rect x="4" y="3.5" width="14" height="5" rx="1.6"/><path d="M18 6h2.2v4.2H12v2.6"/><rect x="10.4" y="12.8" width="3.2" height="8" rx="1.1"/>',
  hardhat: '<path d="M4.5 17.5a7.5 7.5 0 0 1 15 0"/><path d="M2.5 17.5h19"/><path d="M10 17.5V9.8a2 2 0 0 1 4 0v7.7"/>',
  antlers: '<path d="M12 21v-7"/><path d="M12 14c-4 0-6.5-3-7-8M12 14c4 0 6.5-3 7-8"/><path d="M8 11.6 4 11.2M7 9 3.2 8M16 11.6l4-.4M17 9l3.8-1M9.6 7.4 8.4 3.2M14.4 7.4l1.2-4.2"/>',
  fly: '<path d="M3 12c3-5 9-6 14-3l4-2v10l-4-2c-5 3-11 2-14-3z"/><circle cx="8" cy="11" r=".9" fill="currentColor"/>',
  'ice-hole': '<ellipse cx="12" cy="18" rx="8" ry="2.8"/><path d="M12 3v13"/><path d="M12 16c0 2 3.2 2 3.2 0"/>',
  sled: '<rect x="9.5" y="15.5" width="11" height="3.8" rx="1.9"/><path d="M3.6 15.8 5.2 11h6.4l2.6 2.6h5"/><path d="M8.4 11 9.6 7.6"/><path d="M2.2 17.2c0 1.7 1 2.4 2.6 2.4H9"/>',
  truck: '<path d="M2.5 17.5v-10h10.8v10"/><path d="M13.3 10.4h4.1l4.1 3.2v3.9h-8.2"/><circle cx="7" cy="18.2" r="2"/><circle cx="17.3" cy="18.2" r="2"/>',
  mountain: '<path d="M2 20.5 9 7.5l4 7 3-4.2 6 10.2z"/><path d="m7.4 10.4 1.6 1.8 1.6-1.2"/>',
  workbench: '<path d="M3 9.5h18v3H3z"/><path d="M5 12.5v8M19 12.5v8M5 16.5h14"/><path d="M9 9.5V5h3.2v4.5"/>',
  pine: '<path d="m12 2.5-5 7h3l-4.5 6h4l-3 5h11l-3-5h4L14 9.5h3z"/><path d="M12 20.5v2"/>',
  campfire: '<path d="M12 3c.6 2.4 3.6 3.8 3.6 7.1a3.6 3.6 0 0 1-7.2 0c0-1.4.6-2.3 1.4-3 .1 1.1.6 1.6 1.2 1.9-.2-2 .1-4.2 1-6z"/><path d="m4 20.5 16-4M4 16.5l16 4"/>',
  drill: '<path d="M4 6.5h11a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2H4z"/><path d="M17 9h4"/><path d="m8 11.5-1.2 7.5a1.3 1.3 0 0 0 1.3 1.5h2.4a1.3 1.3 0 0 0 1.3-1.2l.7-7.8"/><path d="M4 6.5v5"/>',
  tape: '<rect x="3" y="5" width="14" height="14" rx="4"/><circle cx="10" cy="12" r="2.6"/><path d="M17 15.5h4.5v3H17"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>',
  horseshoe: '<path d="M6.5 20.5 5 13a7 7 0 1 1 14 0l-1.5 7.5h-3l1.3-7.5a3.8 3.8 0 1 0-7.6 0L9.5 20.5z"/>',
};
const crewOf = (c) => (c && (S.crews || []).find((x) => x.id === c.id)) || c;
const crewColor = (c) => (/^#[0-9a-f]{6}$/i.test(c?.color || '') ? c.color : '#c9a463');
/** Readable text/icon ink for a crew accent on light surfaces (darkened toward black). */
const crewInk = (c) => `color-mix(in srgb, ${crewColor(c)} 45%, #000)`;
/** Tile with the crew's own icon + accent color. size: 'sm' | 'md' | 'lg'. Falls back to the emoji glyph. */
function crewIcon(c, size = 'md') {
  const col = crewColor(c);
  const glyph = CREW_ICONS[c?.icon];
  const inner = glyph ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyph}</svg>` : `<span class="cglyph">${safeEmoji(c?.emoji)}</span>`;
  return `<span class="cicon ${size}" style="color:${crewInk(c)};background:${col}22;border-color:${col}55" aria-hidden="true">${inner}</span>`;
}
// User-created crews. Server rules live in reference/migrations/009_user_crews.sql; these mirror them for instant feedback.
const CREW_PALETTE = ['#7c8cff', '#3fa7d6', '#9be7ff', '#2ec4b6', '#34a56f', '#a3e635', '#f2b705', '#e0b872', '#ff8a1f', '#e06c4f', '#ff6b6b', '#b23a48', '#9c6b3c', '#b08968', '#8e9aaf', '#c9a463'];
const CREW_RESERVED = new Set('new edit create start delete admin api auth login logout signin signup settings kallus support help about crew crews me jobs job passport post posts p c u share confirm official staff moderator mod root system null undefined www app vibe proof company compose onboard invite join'.split(' '));
const crewSlugify = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
const crewHref = (c) => `#/crews/${encodeURIComponent(c?.slug || c?.id || '')}`;
const HANDLE_OK = /^[A-Za-z0-9._]{3,20}$/;
const profileLink = (id, handle) => (handle && HANDLE_OK.test(handle) ? `${CONFIG.publicBase}/@${handle}` : `${CONFIG.publicBase}/u/${encodeURIComponent(id || '')}`);   // kallus.app/@name when there is a handle (same page as /u/<id>), the id link only without one
const crewInvite = (c) => `${CONFIG.publicBase}/crews/${encodeURIComponent(c?.slug || c?.id || '')}`;
const isSystemCrew = (c) => (c?.is_system ?? !c?.created_by);
// usernames (migration 011 §9): same rules the database enforces
const HANDLE_RESERVED = new Set('admin administrator root system sysadmin kallus kallusapp support help helpdesk staff team mod moderator moderation official security abuse privacy terms legal about contact press jobs job crews crew passport passports search place places post posts vibe proof me u p c api auth login logout signin signup register settings account connections notifications share confirm company compose onboard everyone www mail email null undefined anonymous test tests billing status app apps blog news'.split(' '));
const normHandle = (h) => String(h || '').trim().replace(/^@+/, '').toLowerCase();
function handleProblem(h) {
  if (h.length < 3) return 'At least 3 characters';
  if (h.length > 20) return '20 characters max';
  if (!/^[a-z0-9._]+$/.test(h)) return 'Use lowercase letters, numbers, _ or .';
  if (HANDLE_RESERVED.has(h) || /^kallus|^admin|admin$/.test(h)) return 'That one’s reserved';
  if (crewTextBlocked(h) || crewTextBlocked(h.replace(/[._]/g, ' '))) return 'Pick something else';
  return null;
}
function crewTextBlocked(t) {
  const norm = String(t || '').toLowerCase().replace(/[0134578@$!|*]/g, (ch) => ({ 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i', '|': 'l', '*': 'u' })[ch]);
  if (/(fuck|shit|cunt|nigger|nigga|faggot|fagot|bitch|whore|slut|retard|kike|chink|wetback|tranny|porn|pussy|motherf|asshole|dickhead|cocksuck|jizz|nazi|hitler|kkk|heilh)/.test(norm.replace(/[^a-z]/g, ''))) return true;
  const bad = new Set(['ass', 'dick', 'dicks', 'cock', 'cocks', 'cum', 'tit', 'tits', 'fag', 'fags', 'rape', 'spic', 'coon', 'sex', 'anal', 'homo', 'dyke', 'gook', 'twat', 'wank', 'piss', 'hoe', 'hoes', 'nsfw', 'xxx']);
  return norm.split(/[^a-z]+/).some((w) => bad.has(w));
}
/** Normalized crew fields from a form/draft. */
const crewFields = (d) => {
  const kind = d.kind === 'trade' || d.kind === 'school' ? 'trade' : 'passion';
  return { name: String(d.name || '').replace(/\s+/g, ' ').trim(), description: String(d.description || '').trim() || null, kind, trade: kind === 'trade' ? d.trade || null : null,
    region: String(d.region || '').trim() || null, icon: CREW_ICONS[d.icon] ? d.icon : 'hardhat', color: CREW_PALETTE.includes(String(d.color || '').toLowerCase()) ? String(d.color).toLowerCase() : '#c9a463' };
};
const schoolCohortFields = (d) => ({
  school: String(d?.school_name || '').replace(/\s+/g, ' ').trim(),
  program: String(d?.program || '').replace(/\s+/g, ' ').trim(),
  term: String(d?.cohort_term || '').replace(/\s+/g, ' ').trim(),
  instructor: String(d?.instructor_name || '').replace(/\s+/g, ' ').trim(),
  publicRoster: d?.public_roster !== false,
});
function schoolCohortError(d) {
  const s = schoolCohortFields(d);
  if (!s.school) return 'Add the school name';
  if (s.school.length > 120) return 'Keep the school name under 120 characters';
  if (s.program.length > 80) return 'Keep the program under 80 characters';
  if (s.term.length > 40) return 'Keep the grad term under 40 characters';
  if (s.instructor.length > 80) return 'Keep the instructor name under 80 characters';
  if (crewTextBlocked(`${s.school} ${s.program} ${s.term} ${s.instructor}`)) return 'That wording isn’t allowed on Kallus. Try something else.';
  return null;
}
function crewInputError(d) {
  const f = crewFields(d);
  if (f.name.length < 2 || f.name.length > 40) return 'Crew names are 2 to 40 characters';
  if ((f.description || '').length > 90) return 'Keep the tagline under 90 characters';
  if ((f.region || '').length > 60) return 'Keep the home town under 60 characters';
  if (f.kind === 'trade' && !tradeOk(f.trade)) return f.trade === TRADE_OTHER || !f.trade ? 'Pick the trade for this crew, or type your own' : 'Keep your trade between 2 and 48 characters';
  if (crewTextBlocked(`${f.name} ${f.description || ''} ${f.region || ''}`)) return 'That wording isn’t allowed on Kallus. Try something else.';
  return null;
}
/** Discovery order: the seeded lineup in its set order, then user crews by member count. */
const sortCrews = (cs) => [...(cs || [])].sort((a, b) => (isSystemCrew(b) - isSystemCrew(a))
  || (isSystemCrew(a) ? (a.sort_order ?? 1000) - (b.sort_order ?? 1000) : (b.memberCount || 0) - (a.memberCount || 0))
  || (isSystemCrew(a) ? 0 : String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.name).localeCompare(String(b.name))));
/** The seeded crew lineup. Mirrors reference/migrations/006_crew_lineup.sql; the demo data uses it too. */
const CREW_LINEUP = [
  {
   "slug": "live-wire",
   "name": "Live Wire",
   "kind": "trade",
   "trade": "electrical",
   "emoji": "⚡",
   "icon": "bolt",
   "color": "#7c8cff",
   "description": "Wiremen, service techs and apprentices. Lock out, tag out, go home."
  },
  {
   "slug": "framed-up",
   "name": "Framed Up",
   "kind": "trade",
   "trade": "carpentry",
   "emoji": "🔨",
   "icon": "framing",
   "color": "#e0b872",
   "description": "Framing, finish, cabinets and timber frame. Measure twice."
  },
  {
   "slug": "pipe-wrench-club",
   "name": "Pipe Wrench Club",
   "kind": "trade",
   "trade": "plumbing",
   "emoji": "🧰",
   "icon": "wrench",
   "color": "#3fa7d6",
   "description": "Plumbers and pipefitters. Number one in the number two business."
  },
  {
   "slug": "twenty-below",
   "name": "Twenty Below",
   "kind": "trade",
   "trade": "hvac",
   "emoji": "🛠",
   "icon": "snowflake",
   "color": "#9be7ff",
   "description": "HVAC and refrigeration. Busiest when the thermometer bottoms out."
  },
  {
   "slug": "pour-day",
   "name": "Pour Day",
   "kind": "trade",
   "trade": "concrete",
   "emoji": "🧱",
   "icon": "barrow",
   "color": "#c2b8a3",
   "description": "Slabs, foundations and stamped work. You only get one pour."
  },
  {
   "slug": "roof-rats",
   "name": "Roof Rats",
   "kind": "trade",
   "trade": null,
   "emoji": "🏠",
   "icon": "roof",
   "color": "#e06c4f",
   "description": "Shingle, metal and commercial roofing. Heights are the job."
  },
  {
   "slug": "hot-beads",
   "name": "Hot Beads",
   "kind": "trade",
   "trade": "welding",
   "emoji": "🔥",
   "icon": "flame",
   "color": "#ff8a1f",
   "description": "Structural, pipe and shop fab. Good welds only."
  },
  {
   "slug": "yellow-iron",
   "name": "Yellow Iron",
   "kind": "trade",
   "trade": "heavy_equipment",
   "emoji": "🚜",
   "icon": "excavator",
   "color": "#f2b705",
   "description": "Excavator, dozer and grader operators. Moving Montana by the yard."
  },
  {
   "slug": "black-smoke",
   "name": "Black Smoke Diesel",
   "kind": "trade",
   "trade": null,
   "emoji": "🛠",
   "icon": "piston",
   "color": "#8e9aaf",
   "description": "Fleet, ag and heavy-equipment mechanics. Fix it so they can run it."
  },
  {
   "slug": "mud-and-tape",
   "name": "Mud & Tape",
   "kind": "trade",
   "trade": null,
   "emoji": "🧰",
   "icon": "drywall",
   "color": "#efe8d8",
   "description": "Hang, tape, finish and paint. Flat walls, no ridges."
  },
  {
   "slug": "first-year-club",
   "name": "First Year Club",
   "kind": "trade",
   "trade": null,
   "emoji": "👷",
   "icon": "hardhat",
   "color": "#a3e635",
   "description": "New to the trades? Ask anything. The veterans answer."
  },
  {
   "slug": "bugle-season",
   "name": "Bugle Season",
   "kind": "passion",
   "trade": null,
   "emoji": "🦌",
   "icon": "antlers",
   "color": "#9c6b3c",
   "description": "Elk camp setups, pack-outs and opening day."
  },
  {
   "slug": "hatch-chasers",
   "name": "Hatch Chasers",
   "kind": "passion",
   "trade": null,
   "emoji": "🎣",
   "icon": "fly",
   "color": "#2ec4b6",
   "description": "Montana rivers, flies and the one that got away."
  },
  {
   "slug": "hardwater-club",
   "name": "Hardwater Club",
   "kind": "passion",
   "trade": null,
   "emoji": "🐟",
   "icon": "ice-hole",
   "color": "#5b8def",
   "description": "Ice shacks, augers and frozen lakes."
  },
  {
   "slug": "sled-heads",
   "name": "Sled Heads",
   "kind": "passion",
   "trade": null,
   "emoji": "🛠",
   "icon": "sled",
   "color": "#ff6b6b",
   "description": "Sled builds and backcountry rides."
  },
  {
   "slug": "dually-life",
   "name": "Dually Life",
   "kind": "passion",
   "trade": null,
   "emoji": "🛻",
   "icon": "truck",
   "color": "#b23a48",
   "description": "Work trucks, diesel builds and trailers that earn their keep."
  },
  {
   "slug": "beyond-trailhead",
   "name": "Beyond the Trailhead",
   "kind": "passion",
   "trade": null,
   "emoji": "🌲",
   "icon": "mountain",
   "color": "#34a56f",
   "description": "Skiing, hiking, horseback and packing in."
  },
  {
   "slug": "saturday-shop",
   "name": "Saturday Shop",
   "kind": "passion",
   "trade": null,
   "emoji": "🔨",
   "icon": "workbench",
   "color": "#b08968",
   "description": "Garage shops, woodworking and weekend builds."
  }
];
const safeCat = (v) => (Object.prototype.hasOwnProperty.call(CATEGORIES, v) ? v : 'work');
const safeImg = (src) => {
  const s = String(src ?? '');
  const ok = s.startsWith('data:image/jpeg') || s.startsWith('data:image/png') || s.startsWith('data:image/webp') || s.startsWith('data:image/gif') || s.startsWith('blob:') || /^(https:\/\/kallus\.app)?\/api\/m\/p\//.test(s) || /^(https:\/\/kallus\.app)?\/demo\/tools\/[a-z0-9-]+\.webp$/.test(s) || (CONFIG.supabaseUrl && s.startsWith(`${CONFIG.supabaseUrl}/storage/`));   // v73: /api/m photo links (v71 private media) were rejected here, so every photo rendered with an empty src
  return ok ? esc(s) : '';
};
const PUBLIC_PROFILE = 'id, kind, display_name, handle, trade, title, city, region, country, color, avatar_url, identity_verified, created_at, verified, work_status, business_name, hiring';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (o) => JSON.parse(JSON.stringify(o));
const uid = (p) => `${p}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-3)}`;
const token = (n = 12) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const sum = (a, f = (x) => x) => a.reduce((s, x) => s + f(x), 0);
const fmtH = (h) => Number(h).toLocaleString('en-US', { maximumFractionDigits: 1 });
const fmtDate = (d, o = { month: 'short', day: 'numeric', year: 'numeric' }) => (d ? new Date(d.length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('en-US', o) : '—');
const daysUntil = (d) => Math.ceil((new Date(d.length === 10 ? d + 'T12:00:00' : d) - Date.now()) / DAY);
const ago = (d) => { const m = Math.max(1, Math.round((Date.now() - new Date(d)) / 6e4)); if (m < 60) return `${m}m`; const h = Math.round(m / 60); if (h < 24) return `${h}h`; const dd = Math.round(h / 24); return dd < 7 ? `${dd}d` : fmtDate(d, { month: 'short', day: 'numeric' }); };
const initials = (n) => n.split(/\s+/).map((s) => s[0]).join('').slice(0, 2).toUpperCase();
const isoDate = (offsetDays = 0) => new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);
function miles(a, b) { if (!a || !b) return Infinity; const R = 3958.8, r = Math.PI / 180; const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r; const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); }
function hashStr(s) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function download(name, text, type = 'application/json') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0); }
/** data: URL → Blob without fetch(): the CSP connect-src does not allow data:/blob:, so fetch(dataUrl) throws "Load failed" (Safari) / "Failed to fetch". */
function dataUrlToBlob(dataUrl) {
  const comma = dataUrl.indexOf(',');
  const meta = dataUrl.slice(5, comma); const body = dataUrl.slice(comma + 1);
  const type = meta.split(';')[0] || 'application/octet-stream';
  if (/;base64/i.test(meta)) {
    const bin = atob(body); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type });
  }
  return new Blob([decodeURIComponent(body)], { type });
}
/** Downscale an uploaded photo to ≤1080px JPEG data URL (keeps the mock DB small; Supabase path uploads the file to Storage instead). */
function readPhoto(file, max = 1080) {
  return new Promise((res, rej) => {
    let done = false, url = ''; const fin = (fn, v) => { if (done) return; done = true; clearTimeout(tm); if (url) URL.revokeObjectURL(url); fn(v); };
    const tm = setTimeout(() => fin(rej, new Error('That photo took too long to load. Try again or pick a different one.')), 30000);
    const heic = /hei[cf]/i.test((file.type || '') + ' ' + (file.name || ''));
    const bad = () => fin(rej, new Error(heic ? 'That photo format (HEIC) can’t be opened here. Pick a JPEG or PNG, or take a new photo.' : 'Could not read that image. Try a different photo.'));
    const img = new Image(); url = URL.createObjectURL(file);
    img.onload = () => { try { const s = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * s)); c.height = Math.max(1, Math.round(img.height * s)); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); const out = c.toDataURL('image/jpeg', 0.78); if (!out.startsWith('data:image/jpeg')) return bad(); fin(res, out); } catch { bad(); } };
    img.onerror = bad;
    img.src = url;
  });
}

/** Profile photo: center-crop to a square and compress to JPEG (client side, before upload). */
function cropSquare(file, size = 640) {
  return new Promise((res, rej) => {
    if (file.type && !file.type.startsWith('image/')) return rej(new Error('Pick an image file'));
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => { const side = Math.min(img.width, img.height); const out = Math.min(size, side); const c = document.createElement('canvas'); c.width = out; c.height = out;
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, out, out); URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.84)); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Could not read that image')); };
    img.src = url;
  });
}
/** Demo-only illustrated headshots (flat drawings, never photos of real people). */
function avatarArt(bg, hat, skin, hair, beard = false) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="${bg}"/><circle cx="60" cy="128" r="46" fill="#2a2620"/><path d="M34 120c2-18 12-28 26-28s24 10 26 28z" fill="${hat}" opacity=".85"/><rect x="52" y="74" width="16" height="16" rx="6" fill="${skin}"/><ellipse cx="60" cy="58" rx="21" ry="24" fill="${skin}"/>${beard ? `<path d="M40 60c2 18 10 24 20 24s18-6 20-24c-4 8-10 10-20 10s-16-2-20-10z" fill="${hair}"/>` : `<path d="M39 52c2-10 8-14 21-14s19 4 21 14c-6-4-12-5-21-5s-15 1-21 5z" fill="${hair}"/>`}<circle cx="52" cy="58" r="2.4" fill="#2a2620"/><circle cx="68" cy="58" r="2.4" fill="#2a2620"/><path d="M54 68q6 4 12 0" stroke="#2a2620" stroke-width="2" fill="none" stroke-linecap="round"/><path d="M34 44c0-16 12-24 26-24s26 8 26 24z" fill="${hat}"/><rect x="28" y="42" width="64" height="7" rx="3.5" fill="${hat}"/><rect x="57" y="20" width="6" height="22" rx="3" fill="#00000022"/></svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}
const DEMO_AVATARS = {
  u_jess: ['#2f4a3a', '#e8c35a', '#e9c3a0', '#7a4a26'], u_ben: ['#3a3f52', '#f0f0ea', '#c99673', '#3b2a1e', true], u_marcus: ['#4a3626', '#d9773c', '#8d5b3c', '#1f1712', true],
  u_kyle: ['#26404d', '#3d7fbf', '#f0cfae', '#c59a5a'], u_hannah: ['#4d2f3c', '#f2f2f2', '#dcae8c', '#5a3220'], u_luis: ['#3d3a26', '#f2c230', '#b07a52', '#1d1712', true], u_tess: ['#2e2a24', '#c9a463', '#eac7a6', '#8a5a30'],
};
const demoAvatar = (id) => (DEMO_AVATARS[id] ? avatarArt(...DEMO_AVATARS[id]) : null);

// Trades, grouped so long pickers stay scannable. Keys must match is_trade() in the database (migration 008).
const TRADE_GROUPS = [
  ['Power & plumbing', { electrical: 'Electrical', lineman: 'Lineman', plumbing: 'Plumbing', pipefitting: 'Pipefitting', hvac: 'HVAC', solar: 'Solar', elevator: 'Elevator' }],
  ['Building', { carpentry: 'Carpentry', timber_frame: 'Timber framing', roofing: 'Roofing', drywall_paint: 'Drywall & paint', masonry: 'Masonry', concrete: 'Concrete', flooring: 'Flooring', insulation: 'Insulation', glazing: 'Glazing' }],
  ['Heavy & industrial', { heavy_equipment: 'Heavy equipment', diesel_mechanic: 'Diesel / heavy mechanic', welding: 'Welding', ironwork: 'Ironwork', millwright: 'Millwright' }],
  ['Outdoors & other', { landscaping: 'Landscaping', apprentice: 'Apprentice / new', other: 'Other trade' }],
];
const TRADES = Object.assign({}, ...TRADE_GROUPS.map(([, g]) => g));
const tradeOptions = (sel = '', blank = '', other = true) => { const custom = !!sel && !Object.prototype.hasOwnProperty.call(TRADES, sel); return `${blank ? `<option value="">${esc(blank)}</option>` : ''}${TRADE_GROUPS.map(([label, g]) => `<optgroup label="${esc(label)}">${Object.entries(g).map(([k, v]) => `<option value="${k}" ${!custom && sel === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</optgroup>`).join('')}${other ? `<option value="${TRADE_OTHER}" ${custom ? 'selected' : ''}>Other (type your own)…</option>` : (custom ? `<option value="${esc(sel)}" selected>${esc(sel)}</option>` : '')}`; };
// v100: custom trades. "Other (type your own)…" reveals a text input; the typed trade (2–48 chars) is saved as-is.
const TRADE_OTHER = '__other__';
const cleanTrade = (t) => String(t || '').replace(/\s+/g, ' ').trim();
const isCustomTrade = (t) => { const v = cleanTrade(t); return !!v && !Object.prototype.hasOwnProperty.call(TRADES, v) && v !== TRADE_OTHER && v.length >= 2 && v.length <= 48 && !/[<>\u0000-\u001f]/.test(v) && /[\p{L}\p{N}]/u.test(v); };
const tradeOk = (t) => !!t && (Object.prototype.hasOwnProperty.call(TRADES, t) || isCustomTrade(t));
const tradeLabel = (t) => !t ? '' : (Object.prototype.hasOwnProperty.call(TRADES, t) ? TRADES[t] : (isCustomTrade(t) ? cleanTrade(t) : ''));
const tradeCustomField = (id, sel) => { const custom = !!sel && !Object.prototype.hasOwnProperty.call(TRADES, sel); return `<div class="field trade-custom" data-for="${id}" ${custom ? '' : 'hidden'}><label for="${id}-custom">Your trade</label><input id="${id}-custom" class="input" maxlength="48" value="${esc(custom ? sel : '')}" placeholder="Enter your trade (e.g. Millwright, Rigging)" autocomplete="off" autocapitalize="words" enterkeyhint="done" ${custom ? 'required' : ''}><span class="xs muted">Not in the list? Type it here. It shows on your profile, Passport and crews.</span></div>`; };
// Reads a trade <select>; when "Other" is picked, returns the typed custom trade ('' if missing/invalid).
function tradeFromForm(form, sel) { if (!sel) return ''; if (sel.value !== TRADE_OTHER) return sel.value || ''; const inp = form?.querySelector(`#${CSS.escape(sel.id)}-custom`); return cleanTrade(inp?.value); }
function tradeChoiceError(form, sel) { if (!sel || sel.value !== TRADE_OTHER) return null; const v = tradeFromForm(form, sel); if (!v) return 'Type your trade'; if (!isCustomTrade(v)) return 'Keep your trade between 2 and 48 characters'; return null; }
document.addEventListener('change', (e) => { const sel = e.target; if (!(sel instanceof HTMLSelectElement)) return; const box = sel.form?.querySelector(`.trade-custom[data-for="${CSS.escape(sel.id)}"]`); if (!box) return; const on = sel.value === TRADE_OTHER; box.hidden = !on; const inp = box.querySelector('input'); if (inp) { inp.required = on; if (on) setTimeout(() => inp.focus(), 0); } if (sel.form?.dataset.form === 'crew-save') syncCrewForm(sel.form); });
document.addEventListener('input', (e) => { const inp = e.target; if (!(inp instanceof HTMLInputElement) || !inp.closest('.trade-custom')) return; const f = inp.form; if (f?.dataset.form === 'crew-save') syncCrewForm(f); });
const CATEGORIES = { work: 'Jobsite work', build: 'Finished build', tools: 'Tool setup', passion: 'Passions' };
const CITIES = { Bozeman: { lat: 45.677, lng: -111.043 }, Belgrade: { lat: 45.776, lng: -111.177 }, 'Big Sky': { lat: 45.284, lng: -111.368 }, Livingston: { lat: 45.662, lng: -110.561 }, Billings: { lat: 45.783, lng: -108.501 }, Missoula: { lat: 46.872, lng: -113.994 }, Helena: { lat: 46.589, lng: -112.039 }, 'Great Falls': { lat: 47.506, lng: -111.3 }, Whitefish: { lat: 48.411, lng: -114.338 } };
const SHARE_FIELDS = { profile: 'Profile & trade', work: 'Work portfolio', work_history: 'Work history', confirmed_hours: 'Hours log (optional)', credentials: 'Licenses & certifications', contact: 'Contact details' };
const REPORT_REASONS = { spam: 'Spam or scam', harassment: 'Harassment or hate', fake: 'Fake work, hours or credentials', unsafe: 'Unsafe work practice', other: 'Something else' };

// 3. scenes — illustrated stand-ins for demo photos (real uploads replace them) --
const SCENES = {
  panel: { label: 'Panel install', svg: `<defs><linearGradient id="pw" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a3f47"/><stop offset="1" stop-color="#22262c"/></linearGradient></defs><rect width="400" height="300" fill="url(#pw)"/><rect x="0" y="0" width="400" height="300" fill="#c9a463" opacity=".04"/><g stroke-linecap="round" fill="none" stroke-width="5"><path d="M170 0C170 40 160 50 165 62" stroke="#111"/><path d="M190 0C192 30 186 48 188 62" stroke="#e9e4da"/><path d="M215 0C214 36 222 46 220 62" stroke="#b33"/><path d="M240 0C246 30 236 50 238 62" stroke="#111"/></g><rect x="128" y="60" width="144" height="220" rx="6" fill="#9aa1aa"/><rect x="138" y="72" width="124" height="196" rx="3" fill="#2b2f35"/><g fill="#d9dde2">${Array.from({ length: 8 }, (_, i) => `<rect x="150" y="${84 + i * 22}" width="40" height="14" rx="2"/><rect x="210" y="${84 + i * 22}" width="40" height="14" rx="2"/>`).join('')}</g><g fill="#c9a463"><rect x="150" y="128" width="40" height="14" rx="2"/><rect x="210" y="194" width="40" height="14" rx="2"/></g><rect x="193" y="80" width="14" height="180" fill="#6b7078"/><g stroke="#e7c26e" stroke-width="2.5" fill="none"><path d="M150 91H140V270"/><path d="M250 157H262V270"/></g><rect x="300" y="210" width="62" height="40" rx="4" fill="#c22"/><rect x="306" y="216" width="50" height="10" rx="2" fill="#111"/>` },
  timber: { label: 'Timber frame raising', svg: `<defs><linearGradient id="ts" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f2a65a"/><stop offset=".55" stop-color="#e9c38a"/><stop offset="1" stop-color="#8fb3c9"/></linearGradient></defs><rect width="400" height="300" fill="url(#ts)"/><path d="M0 190L60 120 105 150 170 70 230 140 270 110 330 160 400 120V300H0z" fill="#5d6c80"/><path d="M168 72l-14 24 14-6 10 10z" fill="#eef2f5"/><path d="M0 220L80 180 150 205 240 170 320 200 400 180V300H0z" fill="#3c4a3c"/><rect y="250" width="400" height="50" fill="#4a3a2a"/><g fill="#a8743f" stroke="#6e4a25" stroke-width="2"><rect x="110" y="140" width="14" height="112"/><rect x="276" y="140" width="14" height="112"/><rect x="193" y="96" width="14" height="156"/><rect x="104" y="132" width="192" height="12"/><path d="M100 140L200 78 300 140 290 146 200 92 110 146z"/></g><g stroke="#6e4a25" stroke-width="8"><path d="M124 200L193 150"/><path d="M276 200L207 150"/></g>` },
  elk: { label: 'Elk country at dawn', svg: `<defs><linearGradient id="es" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2d3a5c"/><stop offset=".45" stop-color="#d9826b"/><stop offset=".75" stop-color="#f4c27c"/></linearGradient></defs><rect width="400" height="300" fill="url(#es)"/><circle cx="300" cy="196" r="26" fill="#ffe2a8" opacity=".9"/><path d="M0 200C70 170 120 190 190 175S320 160 400 185V300H0z" fill="#4b3b3a"/><path d="M0 236C90 214 170 232 250 220S360 214 400 224V300H0z" fill="#2a2222"/><g fill="#140f0f"><path d="M130 236c4-18 22-26 46-26s38 6 44 4c6-6 10-20 18-26l6 2c-4 8-6 18-12 26 4 4 6 12 4 20l-8 2-4-12c-10 6-28 8-46 6l-4 30h-6l0-28-12-2-6 30h-6l2-30c-8-2-14-6-16-16z"/><path d="M236 188l-6-22 4-2 5 16 4-20 4 1-4 22 10-14 3 3-12 18z"/><path d="M228 190l-14-14 3-3 11 10-4-18 4-1 4 19z"/><rect x="137" y="252" width="5" height="28"/><rect x="200" y="252" width="5" height="28"/></g>` },
  river: { label: 'Clark Fork after work', svg: `<defs><linearGradient id="rs" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9cc3dd"/><stop offset="1" stop-color="#e8e1c9"/></linearGradient></defs><rect width="400" height="300" fill="url(#rs)"/><path d="M0 150L70 90 120 130 190 60 260 130 320 95 400 140V300H0z" fill="#6f8297"/><path d="M0 180L90 150 170 175 260 150 400 175V300H0z" fill="#3f5a3e"/><path d="M0 230C80 205 150 250 240 225S360 205 400 215V300H0z" fill="#4f86a8"/><path d="M0 250C90 232 170 268 260 246S370 232 400 238" stroke="#cfe6f2" stroke-width="3" fill="none" opacity=".7"/><g fill="#18202a"><circle cx="292" cy="182" r="7"/><path d="M284 190h16l4 34h-24z"/><path d="M286 224h18v18h-18z" fill="#2b3b48"/></g><path d="M300 194L352 120" stroke="#18202a" stroke-width="3"/><path d="M352 120C300 140 220 150 150 214" stroke="#fff3c4" stroke-width="1.5" fill="none"/>` },
  truck: { label: 'Truck build', svg: `<rect width="400" height="300" fill="#2c2f33"/><rect y="0" width="400" height="80" fill="#24272b"/><g fill="#3a3e44">${Array.from({ length: 6 }, (_, i) => `<rect x="${10 + i * 66}" y="18" width="52" height="34" rx="3"/>`).join('')}</g><rect y="232" width="400" height="68" fill="#4b4f55"/><path d="M0 232h400" stroke="#c9a463" stroke-width="3"/><g><path d="M60 196h70l26-46h88l22 46h74v34H60z" fill="#7d1f1f"/><path d="M164 158h70l18 36h-104z" fill="#9fc2d6" opacity=".8"/><rect x="60" y="186" width="280" height="10" fill="#5e1616"/><rect x="330" y="200" width="22" height="22" fill="#111"/><rect x="48" y="204" width="20" height="20" fill="#111"/></g><g fill="#111"><circle cx="118" cy="236" r="36"/><circle cx="292" cy="236" r="36"/></g><g fill="#7a7f86"><circle cx="118" cy="236" r="16"/><circle cx="292" cy="236" r="16"/></g>` },
  excavator: { label: 'Basement dig', svg: `<defs><linearGradient id="xs" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b7c9d8"/><stop offset="1" stop-color="#eadcc2"/></linearGradient></defs><rect width="400" height="300" fill="url(#xs)"/><path d="M0 170L80 150 160 165 250 140 400 160V300H0z" fill="#8a9a8a"/><rect y="210" width="400" height="90" fill="#7a5a3c"/><path d="M250 210c20-30 70-36 120-20l30 20z" fill="#6a4a2f"/><g><rect x="70" y="220" width="150" height="30" rx="15" fill="#2b2b2b"/><g fill="#555">${Array.from({ length: 6 }, (_, i) => `<circle cx="${88 + i * 23}" cy="235" r="7"/>`).join('')}</g><rect x="84" y="176" width="120" height="44" rx="4" fill="#e0a526"/><rect x="92" y="140" width="52" height="40" rx="4" fill="#e0a526"/><rect x="98" y="146" width="40" height="26" rx="2" fill="#a9c7d8"/></g><g stroke="#e0a526" stroke-width="16" stroke-linecap="round" fill="none"><path d="M190 186L258 118"/><path d="M258 118L300 172"/></g><path d="M292 166l30 6-8 30-26-8z" fill="#3a3a3a"/>` },
  concrete: { label: 'Shop slab finish', svg: `<rect width="400" height="300" fill="#c9d3dc"/><rect y="0" width="400" height="90" fill="#9fb0bf"/><path d="M0 110L400 90V300H0z" fill="#a9a9a6"/><g fill="none" stroke="#8f8f8b" stroke-width="2" opacity=".8">${Array.from({ length: 9 }, (_, i) => `<path d="M0 ${130 + i * 20}L400 ${112 + i * 22}"/>`).join('')}</g><path d="M130 100L60 300M270 94L330 300" stroke="#7d7d79" stroke-width="3"/><g transform="translate(220 200)"><ellipse rx="70" ry="22" fill="#5f5f5c"/><ellipse rx="56" ry="16" fill="#7f7f7b"/><rect x="-4" y="-90" width="8" height="70" fill="#333"/><path d="M-4 -90L-60 -130" stroke="#333" stroke-width="7"/><rect x="-18" y="-30" width="36" height="20" rx="3" fill="#d04a2a"/></g>` },
  tools: { label: 'Shop wall', svg: `<rect width="400" height="300" fill="#b99a6c"/><g fill="#8e7247">${Array.from({ length: 12 }, (_, y) => Array.from({ length: 18 }, (_, x) => `<circle cx="${12 + x * 22}" cy="${12 + y * 25}" r="2"/>`).join('')).join('')}</g><g><path d="M40 60h70v30H80l-6 50H56l4-50H40z" fill="#c8202a"/><rect x="52" y="140" width="28" height="22" rx="3" fill="#222"/><path d="M150 60h70v30h-30l-6 50h-18l4-50h-20z" fill="#f2b705"/><rect x="162" y="140" width="28" height="22" rx="3" fill="#222"/><path d="M260 70h100v24H260z" fill="#c8202a"/><rect x="250" y="76" width="16" height="12" fill="#555"/><rect x="40" y="200" width="320" height="16" rx="3" fill="#6b4f2a"/><g fill="#d8d8d8"><rect x="56" y="176" width="8" height="24"/><rect x="80" y="170" width="8" height="30"/><rect x="104" y="180" width="8" height="20"/></g><rect x="150" y="226" width="90" height="50" rx="5" fill="#c8202a"/><rect x="250" y="226" width="90" height="50" rx="5" fill="#f2b705"/><rect x="160" y="236" width="70" height="8" fill="#7a1015"/><rect x="260" y="236" width="70" height="8" fill="#9b7503"/></g>` },
  cabin: { label: 'Sauna build', svg: `<defs><linearGradient id="cs" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fa2c4"/><stop offset="1" stop-color="#dfe8ef"/></linearGradient></defs><rect width="400" height="300" fill="url(#cs)"/><path d="M0 160L60 110 120 140 200 80 280 140 340 110 400 150V300H0z" fill="#8193a6"/><g fill="#1f3b2a"><path d="M30 230l20-60 20 60z"/><path d="M340 230l22-70 22 70z"/><path d="M360 236l16-46 16 46z"/></g><rect y="230" width="400" height="70" fill="#f3f6f9"/><path d="M120 150L200 100 280 150z" fill="#5a3a22"/><rect x="132" y="150" width="136" height="88" fill="#a8743f"/><g stroke="#7a5128" stroke-width="3">${Array.from({ length: 7 }, (_, i) => `<path d="M132 ${162 + i * 12}h136"/>`).join('')}</g><rect x="186" y="186" width="30" height="52" fill="#3b2614"/><rect x="146" y="168" width="28" height="22" fill="#ffd98a"/><path d="M236 100v-22h14v30" fill="#444"/><path d="M243 74c-6-10 6-14 0-26" stroke="#dfe4ea" stroke-width="4" fill="none" opacity=".7"/>` },
  conduit: { label: 'Conduit run', svg: `<rect width="400" height="300" fill="#d3cabb"/><g fill="#c2b8a6">${Array.from({ length: 8 }, (_, i) => `<rect x="0" y="${i * 38}" width="400" height="1.5"/>`).join('')}</g><rect y="238" width="400" height="62" fill="#7d7264"/><g stroke="#a7b0b8" stroke-width="11" fill="none" stroke-linecap="round"><path d="M40 0v118q0 34 34 34h236"/><path d="M82 0v78q0 34 34 34h194"/><path d="M124 0v38q0 34 34 34h152"/></g><g stroke="#7f8890" stroke-width="3"><path d="M34 60h12M76 40h12M118 20h12M200 146v12M220 106v12M240 66v12"/></g><rect x="306" y="40" width="64" height="150" rx="5" fill="#69727b"/><rect x="314" y="50" width="48" height="130" rx="3" fill="#4f575f"/><g fill="#c9a463">${Array.from({ length: 7 }, (_, i) => `<rect x="320" y="${60 + i * 16}" width="16" height="8" rx="1"/><rect x="340" y="${60 + i * 16}" width="16" height="8" rx="1"/>`).join('')}</g>` },
  framing: { label: 'Wall framing', svg: `<defs><linearGradient id="fsk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#86acd0"/><stop offset="1" stop-color="#e6eef5"/></linearGradient></defs><rect width="400" height="300" fill="url(#fsk)"/><path d="M0 210 70 170 140 196 230 150 320 190 400 160V300H0z" fill="#9aa9b6"/><rect y="252" width="400" height="48" fill="#6d5a43"/><g fill="#dcbb86"><rect x="24" y="74" width="352" height="12"/><rect x="24" y="240" width="352" height="12"/>${Array.from({ length: 10 }, (_, i) => `<rect x="${24 + i * 38.4}" y="86" width="10" height="154"/>`).join('')}<path d="M16 64 200 22 384 64v10L200 32 16 74z"/><rect x="140" y="140" width="96" height="10"/></g><g fill="#b8955f"><rect x="24" y="86" width="352" height="3"/></g>` },
  weld: { label: 'Structural weld', svg: `<rect width="400" height="300" fill="#1b2026"/><rect x="0" y="146" width="400" height="26" fill="#58616a"/><rect x="0" y="118" width="400" height="9" fill="#77818b"/><rect x="0" y="191" width="400" height="9" fill="#77818b"/><rect x="176" y="0" width="26" height="300" fill="#4b535c"/><rect x="164" y="0" width="9" height="300" fill="#6a737d"/><rect x="205" y="0" width="9" height="300" fill="#6a737d"/><circle cx="216" cy="158" r="58" fill="#ff9d3a" opacity=".16"/><circle cx="216" cy="158" r="26" fill="#ffb347" opacity=".45"/><circle cx="216" cy="158" r="11" fill="#ffe3a3"/><circle cx="216" cy="158" r="5" fill="#fff"/><g stroke="#ffd27a" stroke-width="2.4" stroke-linecap="round"><path d="M226 150l34-30M230 160l44-6M222 168l26 34M210 150l-12-38M232 146l20-46M206 166l-30 26"/></g><g fill="#ffd27a"><circle cx="270" cy="112" r="2"/><circle cx="286" cy="150" r="2"/><circle cx="256" cy="214" r="2"/><circle cx="190" cy="100" r="2"/></g>` },
  plumb: { label: 'Copper rough-in', svg: `<rect width="400" height="300" fill="#e3dbcc"/><g fill="#d6ccba"><rect x="0" y="0" width="12" height="300"/><rect x="128" y="0" width="12" height="300"/><rect x="262" y="0" width="12" height="300"/><rect x="388" y="0" width="12" height="300"/></g><g fill="none" stroke-linecap="round"><path d="M0 214h400" stroke="#b46f30" stroke-width="16"/><path d="M0 244h400" stroke="#9b5d26" stroke-width="12"/><path d="M76 214V70M176 214V100M226 214V70M326 214V100" stroke="#c98545" stroke-width="12"/></g><g fill="#a35f22">${[76, 176, 226, 326].map((x) => `<rect x="${x - 11}" y="204" width="22" height="20" rx="3"/>`).join('')}</g><g fill="#c0392b"><rect x="64" y="52" width="24" height="18" rx="5"/><rect x="164" y="82" width="24" height="18" rx="5"/></g><g fill="#2e6fd1"><rect x="214" y="52" width="24" height="18" rx="5"/><rect x="314" y="82" width="24" height="18" rx="5"/></g>` },
  solar: { label: 'Roof-mount solar', svg: `<defs><linearGradient id="ssk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5d8fc8"/><stop offset="1" stop-color="#cfe0f0"/></linearGradient></defs><rect width="400" height="300" fill="url(#ssk)"/><circle cx="336" cy="58" r="26" fill="#ffe08a"/><path d="M0 230 90 180 190 214 290 168 400 206V300H0z" fill="#6f8a5a"/><path d="M40 250 200 120 360 250z" fill="#4a3a2c"/><g fill="#1e3a66" stroke="#9fb6d4" stroke-width="1.5">${[[216, 106, 5], [188, 128, 4], [160, 150, 3]].map(([y, x0, n]) => Array.from({ length: n }, (_, i) => `<rect x="${x0 + i * 38}" y="${y}" width="35" height="24"/><path d="M${x0 + i * 38 + 17.5} ${y}v24M${x0 + i * 38} ${y + 12}h35" stroke-width=".8"/>`).join('')).join('')}</g><rect x="40" y="250" width="320" height="50" fill="#d9d0bf"/>` },
  hvac: { label: 'Heat pump install', svg: `<rect width="400" height="300" fill="#cfd7de"/><rect width="400" height="150" fill="#b9c4cd"/><g fill="#a9b5bf">${Array.from({ length: 6 }, (_, i) => `<rect x="0" y="${12 + i * 24}" width="400" height="2"/>`).join('')}</g><rect y="236" width="400" height="64" fill="#f4f7f9"/><rect x="96" y="218" width="208" height="20" fill="#8e9499"/><rect x="110" y="104" width="180" height="116" rx="8" fill="#eef1f3" stroke="#aeb6bc" stroke-width="3"/><circle cx="200" cy="162" r="44" fill="#d5dbe0"/><g stroke="#8a939a" stroke-width="3">${Array.from({ length: 9 }, (_, i) => `<path d="M${160 + i * 10} 124v76"/>`).join('')}</g><circle cx="200" cy="162" r="9" fill="#6b747b"/><path d="M290 140h40v-80" fill="none" stroke="#c98545" stroke-width="7"/><path d="M290 156h52v-96" fill="none" stroke="#2b2f33" stroke-width="7"/>` },
};
const sceneSvg = (key, label = true) => `<svg viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Illustration: ${esc(SCENES[key]?.label || key)}">${SCENES[key]?.svg || ''}</svg>${label ? '<span class="illus">Illustration · demo</span>' : ''}`;
const photoHtml = (p, label = true) => (p?.type === 'upload' ? `<img src="${safeImg(p.src)}" alt="${esc(p.alt || 'Photo')}" loading="lazy">` : sceneSvg(p?.scene, label));

// 4. seed — DEMO DATA: invented people & companies, Montana flavored ---------------
function buildSeed() {
  const now = Date.now();
  // v79: fixed clock times can land later today than "now" (e.g. 7:03 AM when the demo opens at 3 AM), which put a seeded post above a brand-new one.
  // A pinned time that would be in the future falls back to the plain offset back from now; anything still ahead is pulled to a minute before now.
  const at = (daysAgo, hour = 10) => { const d = new Date(now - daysAgo * DAY); d.setHours(hour, (daysAgo * 37) % 60, 0, 0); if (d.getTime() < now) return d.toISOString(); const rel = now - daysAgo * DAY; return new Date(Math.min(rel < now ? rel : now - 6e4, now - 6e4)).toISOString(); };
  const day = (daysAgo) => new Date(now - daysAgo * DAY).toISOString().slice(0, 10);
  const ahead = (d) => new Date(now + d * DAY).toISOString().slice(0, 10);
  const city = (c) => ({ city: c, region: 'MT', ...CITIES[c] });
  const P = (id, o) => ({ id, kind: 'worker', identityVerified: true, joinedAt: at(200), passions: [], phone: null, email: null, ...o });
  const profiles = [
    P('u_cody', { displayName: 'Cody Larsen', handle: 'codyl', trade: 'electrical', title: 'Journeyman Electrician', ...city('Bozeman'), color: '#d9b675', bio: 'Residential & light-commercial wireman. Gallatin Valley born. Elk camp every October.', passions: ['Elk hunting', 'Fly fishing'], email: 'cody.larsen@example.com', phone: '(406) 555-0118' }),
    P('u_jess', { displayName: 'Jess Whitaker', handle: 'jesswhit', trade: 'timber_frame', title: 'Timber Framer', ...city('Big Sky'), color: '#9fd0a8', bio: 'Douglas fir & joinery nerd. Backcountry skier when the snow’s right.', passions: ['Backcountry skiing'] }),
    P('u_marcus', { displayName: 'Marcus Two Bulls', handle: 'mtwobulls', trade: 'heavy_equipment', title: 'Heavy Equipment Operator', ...city('Billings'), color: '#f0a07a', bio: 'Excavator & dozer. 12 yrs moving Montana dirt. Diesel truck builds on weekends.', passions: ['Truck builds', 'Welding'] }),
    P('u_hannah', { displayName: 'Hannah Pierce', handle: 'hpierce', trade: 'plumbing', title: 'Journeyman Plumber', ...city('Missoula'), color: '#8ec5ff', bio: 'Service & remodel plumbing. Fly rod lives in the work truck.', passions: ['Fly fishing'] }),
    P('u_luis', { displayName: 'Luis Ortega', handle: 'luis.o', trade: 'concrete', title: 'Concrete Finisher', ...city('Belgrade'), color: '#cdb3ff', bio: 'Flatwork, shop slabs, stamped patios. Looking for a year-round crew.', passions: ['Soccer'] }),
    P('u_dakota', { displayName: 'Dakota Reese', handle: 'dreese', trade: 'electrical', title: 'Apprentice Electrician (2nd yr)', ...city('Livingston'), color: '#ffd27a', bio: '2nd-year apprentice. Learning fast, showing up early.', passions: ['Rodeo'] }),
    P('u_ben', { displayName: 'Ben Halvorsen', handle: 'benh', trade: 'electrical', title: 'Master Electrician · Mentor', ...city('Helena'), color: '#b8d98a', bio: '30 years in the trade. I mentor apprentices — ask me anything.', passions: ['Woodworking'] }),
    P('u_kyle', { displayName: 'Kyle Brandt', handle: 'kbrandt', trade: 'welding', workStatus: 'taking_jobs', title: 'Structural Welder (AWS D1.1)', ...city('Great Falls'), color: '#ff9d8f', bio: 'Structural & pipe. Willing to travel for the right job.', passions: ['Truck builds'] }),
    P('u_maria', { displayName: 'Maria Sandoval', handle: 'msandoval', trade: 'hvac', title: 'HVAC Service Tech', ...city('Bozeman'), color: '#7fe0c9', bio: 'Heat pumps & boilers. EPA 608 Universal.', passions: ['Trail running'], identityVerified: false }),
    { id: 'u_tess', kind: 'employer', employerId: 'emp_bridger', displayName: 'Tess Hall', handle: 'tess.bridger', trade: null, title: 'Hiring Manager · Bridger Builders', ...city('Bozeman'), color: '#c9a463', bio: 'Custom homes in the Gallatin Valley since 2004.', identityVerified: true, joinedAt: at(300), passions: [] },
    { id: 'u_ray', kind: 'employer', employerId: 'emp_timberworks', displayName: 'Ray Dunning', handle: 'ray.bst', trade: null, title: 'Owner · Big Sky Timberworks', ...city('Big Sky'), color: '#a8743f', bio: '', identityVerified: true, joinedAt: at(280), passions: [] },
  ];
  const employers = [
    { id: 'emp_bridger', name: 'Bridger Builders', ...city('Bozeman'), verified: true, color: '#1d3f2e', about: 'Custom homes & remodels, Gallatin Valley.' },
    { id: 'emp_timberworks', name: 'Big Sky Timberworks', ...city('Big Sky'), verified: true, color: '#4a3220', about: 'Timber frame homes and lodges.' },
    { id: 'emp_yellowstone', name: 'Yellowstone Electric Co.', ...city('Billings'), verified: true, color: '#1d2f4f', about: 'Commercial & industrial electrical.' },
    { id: 'emp_clarkfork', name: 'Clark Fork Plumbing & Heating', ...city('Missoula'), verified: true, color: '#1f3a4a', about: 'Service, remodel and new construction.' },
    { id: 'emp_gallatin', name: 'Gallatin Earthworks', ...city('Belgrade'), verified: false, color: '#4a3a1d', about: 'Excavation, utilities, site work.' },
    { id: 'emp_tss', name: 'Treasure State Solar', ...city('Helena'), verified: true, color: '#4a401d', about: 'Residential & ag solar installs.' },
  ];
  const employerMembers = [{ employerId: 'emp_bridger', userId: 'u_tess', role: 'owner' }, { employerId: 'emp_timberworks', userId: 'u_ray', role: 'owner' }];
  const crews = CREW_LINEUP.map((c) => ({ ...c, id: `cr_${c.slug}`, about: c.description, is_system: true, created_by: null }));
  const crewMembers = [['cr_live-wire', 'u_cody'], ['cr_live-wire', 'u_dakota'], ['cr_live-wire', 'u_ben'], ['cr_framed-up', 'u_jess'], ['cr_framed-up', 'u_luis'], ['cr_bugle-season', 'u_cody'], ['cr_bugle-season', 'u_marcus'], ['cr_hatch-chasers', 'u_hannah'], ['cr_hatch-chasers', 'u_cody'], ['cr_dually-life', 'u_marcus'], ['cr_dually-life', 'u_kyle'], ['cr_hot-beads', 'u_kyle'], ['cr_hot-beads', 'u_marcus'], ['cr_first-year-club', 'u_dakota'], ['cr_yellow-iron', 'u_marcus'], ['cr_pour-day', 'u_luis']].map(([crewId, userId]) => ({ crewId, userId }));
  const follows = [
    ['u_cody', 'user', 'u_jess'], ['u_cody', 'user', 'u_ben'], ['u_cody', 'user', 'u_hannah'], ['u_cody', 'trade', 'electrical'], ['u_cody', 'crew', 'cr_bugle-season'], ['u_cody', 'crew', 'cr_live-wire'],
    ['u_jess', 'user', 'u_cody'], ['u_ben', 'user', 'u_cody'], ['u_dakota', 'user', 'u_cody'], ['u_dakota', 'user', 'u_ben'], ['u_marcus', 'user', 'u_kyle'], ['u_hannah', 'user', 'u_cody'],
    ['u_tess', 'trade', 'electrical'], ['u_tess', 'trade', 'concrete'], ['u_tess', 'user', 'u_cody'],
  ].map(([followerId, targetType, targetId]) => ({ followerId, targetType, targetId, createdAt: at(30) }));

  // Passport: engagements + foreman-confirmed hour entries ----------------------
  const engagements = [], hourEntries = [];
  const E = (id, workerId, employerName, role, c, startedOn, endedOn, priorReportedHours = 0, employerId = null) => engagements.push({ id, workerId, employerName, employerId, role, city: c, region: 'MT', startedOn, endedOn, priorReportedHours });
  const H = (workerId, engagementId, daysAgo, hours, foremanName, description, status = 'confirmed', extra = {}) => {
    const id = `he_${hourEntries.length + 1}`;
    hourEntries.push({ id, workerId, engagementId, workDate: day(daysAgo), hours, description, jobsite: extra.jobsite || null, foremanName, foremanContact: extra.contact || null, photos: extra.photos || [], status,
      token: `demo${hashStr(id).toString(16)}`, tokenExpiresAt: new Date(now + (CONFIG.confirmLinkDays - Math.min(daysAgo, 13)) * DAY).toISOString(),
      confirmedByName: status === 'confirmed' ? foremanName : null, confirmedAt: status === 'confirmed' ? at(Math.max(daysAgo - 1, 0), 18) : null, foremanNote: extra.note || null, createdAt: at(daysAgo, 19) });
    return id;
  };
  E('eg_c1', 'u_cody', 'Bridger Builders', 'Journeyman Electrician', 'Bozeman', day(70), null, 0, 'emp_bridger');
  E('eg_c2', 'u_cody', 'Yellowstone Electric Co.', 'Journeyman Electrician', 'Billings', day(330), day(75), 1640, 'emp_yellowstone');
  E('eg_c3', 'u_cody', 'Gallatin Valley JATC (apprenticeship)', 'Electrical Apprentice', 'Bozeman', day(1800), day(340), 7200);
  const panelEntry = H('u_cody', 'eg_c1', 3, 8, 'Rusty McAllister', '200A service upgrade, ranch house off Durston Rd', 'confirmed', { jobsite: 'Durston Rd residence, Bozeman', photos: [{ type: 'scene', scene: 'panel' }] });
  H('u_cody', 'eg_c1', 10, 8, 'Rusty McAllister', 'Rough-in, 2nd floor, Bridger Canyon custom home', 'confirmed', { jobsite: 'Bridger Canyon Rd' });
  H('u_cody', 'eg_c1', 17, 8, 'Rusty McAllister', 'Trim-out & device install', 'confirmed', { jobsite: 'Bridger Canyon Rd' });
  H('u_cody', 'eg_c1', 1, 16, 'Rusty McAllister', 'Service entrance + meter base, 2 days', 'pending', { jobsite: 'Baxter Ln new build, Bozeman', contact: '(406) 555-0177' });
  [90, 110, 150, 190, 240, 290].forEach((d, i) => H('u_cody', 'eg_c2', d, 8, 'Carla Jensen', ['Clinic tenant improvement — branch circuits', 'MC cable runs, 3rd floor', 'Panel schedule + labeling', 'Fire alarm rough-in support', 'Conduit bending, mech room', 'Temp power setup'][i], 'confirmed', { jobsite: 'Billings Clinic West' }));
  const bulk = (w, eg, emp, role, c, foremen, entries, prior = 0) => { E(eg, w, emp, role, c, day(400), null, prior); entries.forEach(([d, h], i) => H(w, eg, d, h, foremen[i % foremen.length], `Week of ${fmtDate(day(d), { month: 'short', day: 'numeric' })}`)); };
  bulk('u_jess', 'eg_j1', 'Big Sky Timberworks', 'Timber Framer', 'Big Sky', ['Ray Dunning', 'Owen Kask'], [[12, 40], [40, 40], [80, 40], [120, 40]], 6200);
  bulk('u_marcus', 'eg_m1', 'Gallatin Earthworks', 'Excavator Operator', 'Billings', ['Dale Brekke', 'Sue Ortman'], [[5, 40], [30, 40], [60, 40]], 15000);
  bulk('u_hannah', 'eg_h1', 'Clark Fork Plumbing & Heating', 'Journeyman Plumber', 'Missoula', ['Tom Reilly', 'Ana Ruiz'], [[8, 40], [45, 40], [90, 32]], 8900);
  bulk('u_luis', 'eg_l1', 'Bridger Builders', 'Concrete Finisher', 'Belgrade', ['Rusty McAllister'], [[20, 40]], 4100);
  bulk('u_dakota', 'eg_d1', 'Paradise Valley Electric', 'Apprentice Electrician', 'Livingston', ['Wes Hoyt'], [[6, 24]], 2600);
  bulk('u_ben', 'eg_b1', 'Halvorsen Electric (owner)', 'Master Electrician', 'Helena', ['Jim Pruitt', 'Lena Hart'], [[15, 40], [50, 40], [100, 40]], 52000);
  bulk('u_kyle', 'eg_k1', 'Electric City Steel', 'Structural Welder', 'Great Falls', ['Pat Moe', 'Rick Lund'], [[9, 40], [60, 40], [120, 40]], 9000);
  bulk('u_maria', 'eg_s1', 'Bozeman Comfort Systems', 'HVAC Service Tech', 'Bozeman', ['Gary Fenn', 'Lori Tate'], [[14, 40], [70, 40], [130, 40]], 5200);

  const C = (workerId, name, kind, issuer, number, issuedOn, expiresOn, reminderDays = 60) => ({ id: uid('cr'), workerId, name, kind, issuer, number, region: 'MT', issuedOn, expiresOn, fileName: `${name.replace(/\W+/g, '-').toLowerCase()}.pdf`, reminderDays, createdAt: at(100) });
  const credentials = [
    C('u_cody', 'Journeyman Electrician License', 'license', 'Montana DLI — State Electrical Board', 'EL-JRY-20931', day(700), ahead(300)),
    C('u_cody', 'OSHA 10-Hour Construction', 'safety', 'OSHA Outreach Training Program', '10-889201', day(900), null),
    C('u_cody', 'First Aid / CPR / AED', 'safety', 'American Red Cross', 'ARC-4KQ2', day(705), ahead(25)),
    C('u_cody', 'NFPA 70E Arc Flash', 'certification', 'Training provider', '70E-5512', day(1110), day(12)),
    C('u_jess', 'OSHA 30-Hour Construction', 'safety', 'OSHA Outreach Training Program', '30-11872', day(500), null),
    C('u_marcus', 'CDL Class A', 'license', 'Montana MVD', 'MT-CDL-88213', day(800), ahead(600)),
    C('u_hannah', 'Journeyman Plumber License', 'license', 'Montana DLI — Board of Plumbers', 'PL-JRY-7781', day(400), ahead(420)),
    C('u_luis', 'OSHA 10-Hour Construction', 'safety', 'OSHA Outreach Training Program', '10-551020', day(300), null),
    C('u_dakota', 'Electrical Apprentice Registration', 'license', 'Montana DLI', 'APP-30019', day(400), ahead(330)),
    C('u_ben', 'Master Electrician License', 'license', 'Montana DLI — State Electrical Board', 'EL-MST-0421', day(900), ahead(200)),
    C('u_kyle', 'AWS D1.1 Structural Welding', 'certification', 'American Welding Society', 'AWS-1182', day(200), ahead(160)),
    C('u_maria', 'EPA 608 Universal', 'certification', 'US EPA (approved certifier)', '608-77120', day(600), null),
  ];
  const visibility = Object.fromEntries(profiles.filter((p) => p.kind === 'worker').map((p) => [p.id, { profile: true, work: true, work_history: true, confirmed_hours: true, credentials: true, contact: false, connections: true }]));
  const shareGrants = [{ id: 'sg_1', workerId: 'u_cody', token: 'a1b2c3d4e5f6a7b8c9d0e1f2', label: 'Treasure State Solar — résumé', fields: ['profile', 'work', 'work_history', 'confirmed_hours', 'credentials'], expiresAt: new Date(now + 20 * DAY).toISOString(), revokedAt: null, viewCount: 3, lastViewedAt: at(2), createdAt: at(10), purpose: 'manual' }];

  // Crew posts ------------------------------------------------------------------
  const Post = (id, authorId, daysAgo, hour, category, scene, body, tags, extra = {}) => { const a = profiles.find((p) => p.id === authorId); return { id, authorId, category, tags, body, photos: scene ? [{ type: 'scene', scene }] : [], trade: a.trade, city: a.city, region: a.region, lat: a.lat, lng: a.lng, crewId: extra.crewId || null, hourEntryId: extra.hourEntryId || null, createdAt: at(daysAgo, hour), hidden: false }; };
  const posts = [
    Post('p1', 'u_cody', 0.1, 7, 'work', 'panel', '200A service upgrade in a 1962 ranch house off Durston. Fuse box out, new panel + whole-home surge in. Passed rough-in first try.', ['electrical', 'serviceupgrade', 'bozeman'], { hourEntryId: panelEntry }),
    Post('p2', 'u_jess', 0.3, 5, 'build', 'timber', 'Raised the ridge on a Douglas fir frame above Big Sky today. Lone Peak keeping an eye on us. 🏔️', ['timberframe', 'bigsky', 'joinery'], { crewId: 'cr_framed-up' }),
    Post('p3', 'u_marcus', 1, 18, 'passion', 'truck', "Finally got the '06 Cummins on 37s. Leveling kit + a bumper I welded up this winter.", ['truckbuild', 'cummins', 'fab'], { crewId: 'cr_dually-life' }),
    Post('p4', 'u_hannah', 1, 20, 'passion', 'river', 'Clark Fork after work. Skwalas are starting early this year.', ['flyfishing', 'missoula'], { crewId: 'cr_hatch-chasers' }),
    Post('p5', 'u_cody', 2, 19, 'passion', 'elk', "Opening weekend in the Gravelly Range. Didn't fill the tag, but what a sunrise.", ['elk', 'hunting', 'montana'], { crewId: 'cr_bugle-season' }),
    Post('p6', 'u_marcus', 3, 16, 'work', 'excavator', 'Basement dig for a 4-plex in the West End. Frost is coming early — racing it.', ['heavyequipment', 'billings']),
    Post('p7', 'u_luis', 3, 14, 'work', 'concrete', 'Broom finish + saw cuts on a 3,000 sq ft shop slab in Belgrade. 5:30am pour, done by lunch.', ['concrete', 'flatwork']),
    Post('p8', 'u_ben', 4, 12, 'tools', 'tools', 'Shop wall reorg. Every tool has a home, every home has a label. Apprentices: an organized van saves you an hour a day.', ['toolsetup', 'mentor'], { crewId: 'cr_live-wire' }),
    Post('p9', 'u_dakota', 5, 17, 'work', 'panel', 'First solo rough-in signed off by my journeyman. Small win, big day.', ['apprentice', 'electrical'], { crewId: 'cr_live-wire' }),
    Post('p10', 'u_jess', 6, 15, 'build', 'cabin', 'Finished a cedar sauna for a client on the Gallatin. Woodsmoke + snow = done right.', ['sauna', 'finishcarpentry']),
    Post('p11', 'u_kyle', 7, 11, 'tools', 'truck', 'Rig build is done: welder, bottles, and a drawer for every rod. Ready for travel work.', ['welding', 'rigbuild'], { crewId: 'cr_hot-beads' }),
    // v76: two more of Cody's posts so his demo Passport Highlights show a real run of work.
    Post('p12', 'u_cody', 12, 17, 'work', 'conduit', 'EMT runs and a 42-space sub-panel for a timber-frame shop in Bridger Canyon. Every bend by hand, every run plumb.', ['electrical', 'conduit', 'bozeman'], { crewId: 'cr_live-wire' }),
    Post('p13', 'u_cody', 41, 18, 'work', 'solar', '9.6 kW roof-mount array with a battery tie-in on a ranch house outside Livingston. Produced within 2% of the estimate its first month.', ['electrical', 'solar', 'livingston']),
  ];
  const likers = { p1: ['u_jess', 'u_ben', 'u_dakota', 'u_hannah', 'u_tess', 'u_maria'], p2: ['u_cody', 'u_ray', 'u_hannah', 'u_ben', 'u_marcus'], p3: ['u_kyle', 'u_cody', 'u_luis'], p4: ['u_cody', 'u_jess', 'u_ben'], p5: ['u_marcus', 'u_dakota', 'u_jess', 'u_hannah'], p6: ['u_kyle', 'u_luis'], p7: ['u_tess', 'u_marcus'], p8: ['u_cody', 'u_dakota', 'u_maria', 'u_kyle'], p9: ['u_ben', 'u_cody'], p10: ['u_ray', 'u_cody', 'u_hannah'], p11: ['u_marcus'], p12: ['u_ben', 'u_jess', 'u_dakota'], p13: ['u_hannah', 'u_marcus', 'u_ben', 'u_tess'] };
  const likes = Object.entries(likers).flatMap(([postId, us]) => us.map((userId) => ({ postId, userId, createdAt: at(0.5) })));
  // Threaded comments (one reply level) + comments on Passport work entries (social layer, migration 011)
  const comments = [
    ['cm_1', 'p1', 'u_ben', 'Clean work. Love seeing the old fuse boxes go.'], ['cm_2', 'p1', 'u_dakota', 'What surge protector did you go with?'], ['cm_3', 'p1', 'u_cody', '@dreese Type 2 whole-home, panel-mounted. Cheap insurance.', 'cm_2'],
    ['cm_4', 'p2', 'u_cody', 'That view never gets old.'], ['cm_5', 'p5', 'u_marcus', 'Gravellys are brutal this year. Next weekend.'], ['cm_6', 'p8', 'u_dakota', 'Saving this for my van 🙏'], ['cm_7', 'p4', 'u_jess', 'Jealous. See you on the Madison in spring.'],
    ['cm_8', 'p1', 'u_cody', 'Thanks Ben. Inspector said it was the cleanest panel he saw all week.', 'cm_1'], ['cm_9', 'p1', 'u_jess', 'That labeling though. Every panel should look like this.'],
    ['cm_10', 'p1', 'u_ben', 'Teach the apprentices to land them like that and they never go back.', 'cm_1'], ['cm_11', 'p2', 'u_jess', 'Ridge went up with four of us and a lot of coffee.', 'cm_4'],
    ['cm_12', 'p2', 'u_ray', 'Proud of this crew. Lone Peak looked good behind it.'], ['cm_13', 'p8', 'u_kyle', 'Where’d you find the drawer slides? Mine rattle loose every season.'], ['cm_14', 'p8', 'u_dakota', 'Same question. Following.', 'cm_13'],
    ['cm_w1', null, 'u_jess', 'Hidden chases through the posts?! That’s art.', null, 'we_cody_26'], ['cm_w2', null, 'u_cody', 'Took a lot of planning with your framers. Worth it.', 'cm_w1', 'we_cody_26'], ['cm_w3', null, 'u_ben', 'Every bend by hand. Respect.', null, 'we_cody_12'],
  ].map(([id, postId, authorId, body, parentId = null, workEntryId = null], i) => ({ id, postId, workEntryId, parentId, authorId, body, createdAt: new Date(now - (9 - i * 0.45) * 36e5).toISOString() }));

  // Jobs + seekers ----------------------------------------------------------------
  const J = (id, employerId, postedBy, daysAgo, o) => ({ id, employerId, postedBy, createdAt: at(daysAgo), status: 'open', region: 'MT', ...CITIES[o.city], ...o });
  const jobs = [
    J('j1', 'emp_bridger', 'u_tess', 1, { title: 'Journeyman Electrician — Custom Homes', trade: 'electrical', city: 'Bozeman', payMin: 38, payMax: 46, payUnit: 'hour', type: 'Full-time', startDate: ahead(14), requirements: ['MT Journeyman Electrician License', '2+ yrs residential', 'Own hand tools'], minConfirmedHours: 80, description: 'High-end custom homes from Bridger Canyon to Big Sky. Company truck after 90 days.' }),
    J('j2', 'emp_bridger', 'u_tess', 4, { title: 'Concrete Finisher (Spring start)', trade: 'concrete', city: 'Bozeman', payMin: 26, payMax: 32, payUnit: 'hour', type: 'Seasonal', startDate: ahead(100), requirements: ['OSHA 10', 'Flatwork experience'], minConfirmedHours: 40, description: 'Foundations, garages and shop slabs. April–November.' }),
    J('j3', 'emp_timberworks', 'u_ray', 2, { title: 'Timber Frame Carpenter', trade: 'timber_frame', city: 'Big Sky', payMin: 32, payMax: 40, payUnit: 'hour', type: 'Full-time', startDate: ahead(21), requirements: ['3+ yrs framing', 'OSHA 10'], minConfirmedHours: 120, description: 'Shop cutting + site raising. Housing stipend available.' }),
    J('j4', 'emp_yellowstone', null, 3, { title: 'Commercial Electrician — Clinic Expansion', trade: 'electrical', city: 'Billings', payMin: 40, payMax: 48, payUnit: 'hour', type: 'Contract', startDate: ahead(30), requirements: ['MT Journeyman Electrician License', 'Commercial conduit'], minConfirmedHours: 80, description: '9-month contract. Per diem for crew traveling from outside Billings.' }),
    J('j5', 'emp_clarkfork', null, 5, { title: 'Service Plumber', trade: 'plumbing', city: 'Missoula', payMin: 35, payMax: 42, payUnit: 'hour', type: 'Full-time', startDate: ahead(10), requirements: ['MT Journeyman Plumber License'], minConfirmedHours: 80, description: 'Service van, on-call rotation 1 week in 5.' }),
    J('j6', 'emp_gallatin', null, 6, { title: 'Excavator Operator', trade: 'heavy_equipment', city: 'Belgrade', payMin: 30, payMax: 38, payUnit: 'hour', type: 'Seasonal', startDate: ahead(90), requirements: ['CDL Class A preferred', '3+ yrs operating'], minConfirmedHours: 80, description: 'Utilities and site work around the valley.' }),
    J('j7', 'emp_tss', null, 8, { title: 'Solar Install Lead', trade: 'solar', city: 'Helena', payMin: 30, payMax: 36, payUnit: 'hour', type: 'Full-time', startDate: ahead(20), requirements: ['Electrical experience', 'Valid driver’s license'], minConfirmedHours: 40, description: 'Residential and ag installs across western Montana.' }),
  ];
  const S = (workerId, open, availableInDays, trades, travelRadiusMi, note) => ({ workerId, open, availableFrom: ahead(availableInDays), trades, travelRadiusMi, note, updatedAt: at(3) });
  const seekers = [
    S('u_cody', false, 30, ['electrical'], 60, ''),
    S('u_luis', true, 0, ['concrete'], 60, 'Year-round crew preferred. Own transportation.'),
    S('u_dakota', true, 14, ['electrical', 'solar'], 100, 'Looking for a shop that invests in apprentices.'),
    S('u_hannah', true, 30, ['plumbing'], 150, 'Open to Bozeman area moves.'),
    S('u_marcus', true, 0, ['heavy_equipment'], 250, 'Will travel for per diem work.'),
    S('u_kyle', true, 7, ['welding'], 400, 'Rig ready. Structural or pipe.'),
    S('u_maria', true, 21, ['hvac'], 40, 'Service work, no new construction.'),
  ];

  // Passport work: completed-work entries (photo + short description). Illustrations stand in for photos.
  const W = (workerId, daysAgo, scenes, description, town, tags, extra = {}) => ({ id: `we_${workerId.slice(2)}_${daysAgo}`, workerId, description, trade: extra.trade || profiles.find((p) => p.id === workerId).trade, town, region: 'MT', workDate: day(daysAgo), tags, photos: scenes.map((scene) => ({ type: 'scene', scene })), crewId: extra.crewId || null, postId: extra.postId || null,
    vouchedById: extra.vouch?.[0] || null, vouchedName: extra.vouch ? profiles.find((p) => p.id === extra.vouch[0]).displayName : null, vouchNote: extra.vouch?.[1] || null, vouchedAt: extra.vouch ? at(Math.max(daysAgo - 1, 0), 18) : null, createdAt: at(daysAgo, 19) });
  const workEntries = [
    W('u_cody', 3, ['panel', 'conduit'], '200A service upgrade in a 1962 ranch off Durston. Fuse box out, new panel and whole-home surge in. Passed inspection first try.', 'Bozeman', ['service upgrade', 'panel upgrade'], { postId: 'p1', vouch: ['u_ben', 'Clean landings. Textbook work.'] }),
    W('u_cody', 12, ['conduit'], 'EMT runs and a 42-space sub-panel for a timber-frame shop in Bridger Canyon. Every bend by hand, every run plumb.', 'Bozeman', ['conduit', 'sub-panel'], { crewId: 'cr_live-wire' }),
    W('u_cody', 26, ['timber'], 'Wired a Douglas fir timber frame above Big Sky. Hidden chases through the posts, no surface raceway anywhere.', 'Big Sky', ['timber frame', 'custom home'], { vouch: ['u_jess', 'Ran it right through our joinery. No regrets.'] }),
    W('u_cody', 41, ['solar'], '9.6 kW roof-mount array with a battery tie-in on a ranch house outside Livingston.', 'Livingston', ['solar', 'battery'], { trade: 'solar' }),
    W('u_cody', 63, ['excavator', 'panel'], 'Temp power and permanent service for a West End 4-plex. Energized and inspected before the frost hit.', 'Billings', ['temp power', 'multifamily']),
    W('u_cody', 88, ['conduit', 'panel'], 'Clinic tenant improvement: 3rd-floor MC runs, panel schedules and labeling for 140 circuits.', 'Billings', ['commercial', 'tenant improvement']),
    W('u_jess', 5, ['timber', 'framing'], 'Raised the ridge on a Douglas fir frame above Big Sky. Pegged joinery, cut in the shop, up in a day.', 'Big Sky', ['timber frame', 'joinery'], { crewId: 'cr_framed-up' }),
    W('u_jess', 30, ['cabin'], 'Cedar sauna for a client on the Gallatin. Tongue-and-groove inside, woodstove, done before the first snow.', 'Gallatin Gateway', ['sauna', 'finish carpentry']),
    W('u_jess', 75, ['framing'], 'Framed a 2,400 sq ft spec home, walls and roof, with a crew of three.', 'Bozeman', ['framing', 'new build'], { trade: 'carpentry' }),
    W('u_marcus', 4, ['excavator'], 'Basement dig for a West End 4-plex. 1,100 yards out, racing the frost.', 'Billings', ['excavation', 'foundation']),
    W('u_marcus', 40, ['excavator'], 'Water and sewer stub-outs for 12 lots. Laser-graded, passed the pressure test first go.', 'Belgrade', ['utilities', 'site work']),
    W('u_marcus', 96, ['excavator'], 'Ranch road and culverts, 1.4 miles, cut and graded in a week.', 'Columbus', ['road build', 'grading']),
    W('u_luis', 3, ['concrete'], 'Broom finish and saw cuts on a 3,000 sq ft shop slab. 5:30am pour, done by lunch.', 'Belgrade', ['flatwork', 'shop slab']),
    W('u_luis', 50, ['concrete'], 'Stamped ashlar patio with a fire-pit ring. Colored and sealed.', 'Bozeman', ['stamped', 'patio']),
    W('u_hannah', 8, ['plumb'], 'Copper rough-in for a full bath remodel in a 1910 house. New stack, new vent, no leaks on the test.', 'Missoula', ['rough-in', 'remodel']),
    W('u_kyle', 9, ['weld'], 'Moment connections on a 3-story steel frame. 1/2" fillets, UT tested and passed.', 'Great Falls', ['structural', 'AWS D1.1']),
    W('u_kyle', 60, ['weld'], 'Pipe rack for a grain terminal. 6G position, all-day travel job.', 'Shelby', ['pipe', 'ag']),
    W('u_kyle', 120, ['truck'], 'Built my own rig: bed, bottle racks and a drawer for every rod.', 'Great Falls', ['rig build', 'fab']),
    W('u_maria', 14, ['hvac'], 'Cold-climate heat pump swap for an old oil boiler. Holding 68° at -20°.', 'Bozeman', ['heat pump', 'retrofit']),
    W('u_dakota', 6, ['conduit'], 'First solo rough-in, signed off by my journeyman. Small win, big day.', 'Livingston', ['apprentice', 'rough-in'], { crewId: 'cr_live-wire' }),
    W('u_ben', 15, ['panel'], '400A service and switchgear for a Helena machine shop.', 'Helena', ['switchgear', 'commercial']),
    W('u_ben', 50, ['tools'], 'Set up a training wall so apprentices can practice terminations before they touch a live job.', 'Helena', ['mentor', 'training']),
    W('u_ben', 100, ['conduit'], 'Rigid conduit and seal-offs in a Class I Div 2 pump house.', 'East Helena', ['hazardous location', 'industrial']),
  ];
  // Social graph (migration 011): mutual connections, comment likes, notifications. All invented demo people.
  const ex = (daysAgo) => new Date(now - daysAgo * DAY).toISOString();   // exact time (at() pins to 10:00)
  const Cn = (requesterId, addresseeId, status, daysAgo) => ({ id: `cn_${requesterId.slice(2)}_${addresseeId.slice(2)}`, requesterId, addresseeId, status, createdAt: ex(daysAgo), respondedAt: status === 'accepted' ? ex(Math.max(daysAgo - 0.4, 0)) : null, autoAcceptAt: null });
  const connections = [
    Cn('u_cody', 'u_jess', 'accepted', 31), Cn('u_ben', 'u_cody', 'accepted', 64), Cn('u_dakota', 'u_cody', 'accepted', 20), Cn('u_kyle', 'u_cody', 'pending', 0.2), Cn('u_hannah', 'u_cody', 'pending', 1.1), Cn('u_cody', 'u_luis', 'pending', 2),
    Cn('u_jess', 'u_ben', 'accepted', 90), Cn('u_jess', 'u_marcus', 'accepted', 40), Cn('u_ben', 'u_dakota', 'accepted', 120), Cn('u_marcus', 'u_kyle', 'accepted', 50), Cn('u_luis', 'u_maria', 'accepted', 70),
    Cn('u_hannah', 'u_jess', 'accepted', 45), Cn('u_tess', 'u_jess', 'accepted', 30), Cn('u_maria', 'u_dakota', 'accepted', 25), Cn('u_ray', 'u_jess', 'accepted', 100), Cn('u_tess', 'u_ben', 'accepted', 12),
  ];
  const commentLikes = [['cm_3', 'u_dakota'], ['cm_3', 'u_ben'], ['cm_8', 'u_ben'], ['cm_8', 'u_jess'], ['cm_8', 'u_dakota'], ['cm_1', 'u_cody'], ['cm_1', 'u_jess'], ['cm_9', 'u_cody'], ['cm_11', 'u_cody'], ['cm_w1', 'u_cody'], ['cm_13', 'u_dakota']]
    .map(([commentId, userId]) => ({ commentId, userId, createdAt: ex(0.1) }));
  const Nt = (id, userId, actorId, kind, daysAgo, read, o = {}) => ({ id, userId, actorId, actorName: o.actorName || null, kind, postId: o.postId || null, workEntryId: o.workEntryId || null, commentId: o.commentId || null, crewId: o.crewId || null, snippet: o.snippet || null, createdAt: ex(daysAgo), readAt: read ? ex(Math.max(daysAgo - 0.01, 0)) : null });
  const notifications = [
    Nt('nt_1', 'u_cody', 'u_kyle', 'connect_request', 0.03, false),
    Nt('nt_2', 'u_cody', 'u_jess', 'like', 0.05, false, { postId: 'p1', snippet: posts.find((p) => p.id === 'p1')?.body }),
    Nt('nt_3', 'u_cody', 'u_hannah', 'like', 0.11, false, { postId: 'p1', snippet: posts.find((p) => p.id === 'p1')?.body }),
    Nt('nt_4', 'u_cody', 'u_maria', 'like', 0.14, false, { postId: 'p1', snippet: posts.find((p) => p.id === 'p1')?.body }),
    Nt('nt_5', 'u_cody', 'u_jess', 'reply', 0.17, false, { postId: 'p2', commentId: 'cm_11', snippet: 'Ridge went up with four of us and a lot of coffee.' }),
    Nt('nt_6', 'u_cody', 'u_jess', 'comment', 0.2, false, { postId: 'p1', commentId: 'cm_9', snippet: 'That labeling though. Every panel should look like this.' }),
    Nt('nt_7', 'u_cody', 'u_jess', 'comment', 0.09, false, { workEntryId: 'we_cody_26', commentId: 'cm_w1', snippet: 'Hidden chases through the posts?! That’s art.' }),
    Nt('nt_8', 'u_cody', 'u_dakota', 'comment_like', 0.3, true, { postId: 'p1', commentId: 'cm_3', snippet: '@dreese Type 2 whole-home, panel-mounted. Cheap insurance.' }),
    Nt('nt_9', 'u_cody', 'u_hannah', 'connect_request', 1.1, false),
    Nt('nt_10', 'u_cody', 'u_ben', 'comment', 0.37, true, { postId: 'p1', commentId: 'cm_1', snippet: 'Clean work. Love seeing the old fuse boxes go.' }),
    Nt('nt_11', 'u_cody', 'u_ben', 'comment', 1.5, true, { workEntryId: 'we_cody_12', commentId: 'cm_w3', snippet: 'Every bend by hand. Respect.' }),
    Nt('nt_12', 'u_cody', 'u_ben', 'vouch', 2, true, { workEntryId: 'we_cody_3', snippet: 'Clean landings. Textbook work.' }),
    Nt('nt_13', 'u_cody', null, 'vouch', 4, true, { actorName: 'Rusty McAllister', snippet: '8 hrs on site in Bridger Canyon' }),
    Nt('nt_14', 'u_cody', 'u_dakota', 'connect_accept', 19.6, true),
    Nt('nt_15', 'u_tess', 'u_ben', 'connect_accept', 11.6, false),
  ];
  { const tag = (id, company) => { const w = workEntries.find((x) => x.id === id); if (w) w.company = company; };
    tag('we_cody_3', { id: 'emp_bridger', name: 'Bridger Builders', status: 'confirmed', confirmedAt: at(1, 9) }); tag('we_cody_26', { id: 'emp_timberworks', name: 'Big Sky Timberworks', status: 'pending', taggedAt: at(1, 8) }); tag('we_cody_12', { id: null, name: 'Bridger Canyon Shop Co.', status: null }); }
  // v76: Cody's demo Passport starts with pinned Highlights and a Tools list (same shapes the demo hl*/tl* methods use).
  const highlights = [['p1', 1], ['p12', 2], ['p13', 3], ['p5', 4]].map(([postId, position]) => ({ id: 'hl_cody_' + position, userId: 'u_cody', postId, groupId: null, position }));
  const hlGroups = [];
  // v77: bundled original tool illustrations (demo/tools/*.webp) stand in for tool photos; same { type: 'upload', src } shape the demo stores for an uploaded tool photo.
  const T = (id, brand, model, type, note, position, img) => ({ id, userId: 'u_cody', brand, model, type, note, visible: true, photo: img ? { type: 'upload', src: '/demo/tools/' + img + '.webp' } : null, path: null, position });
  const tools = [
    T('tl_cody_1', 'Milwaukee', 'M18 FUEL 1/2" Hammer Drill/Driver', 'Hammer drill', 'Daily driver for anchors and strut.', 1, 'milwaukee-hammer-drill'),
    T('tl_cody_2', 'Klein Tools', 'CL800 Digital Clamp Meter', 'Multimeter', '', 2, 'klein-clamp-meter'),
    T('tl_cody_3', 'DeWalt', '20V MAX XR Impact Driver', 'Impact driver', '', 3, 'dewalt-impact-driver'),
    T('tl_cody_4', 'Greenlee', 'Site-Rite 1/2" – 1-1/4" EMT Bender', 'Conduit bender', 'Every bend by hand.', 4, 'greenlee-bender'),
  ];
  const toolPrefs = {};
  return { version: 3, seededAt: new Date(now).toISOString(), connections, notifications, commentLikes, blocks: [], userReports: [], workEntries, profiles, employers, employerMembers, crews, crewMembers, follows, posts, likes, comments, reports: [], engagements, hourEntries, credentials, visibility, shareGrants, jobs, applications: [], seekers, reachOuts: [], highlights, hlGroups, tools, toolPrefs };
}

// 5. adapters ----------------------------------------------------------------------
/* Contract: async methods returning camelCase domain objects. Views only use KallusAPI.
   `viewerId` = the signed-in user (auth.uid() in Supabase). */
class MockAdapter {
  constructor({ latency = 0, storageKey }) { this.latency = latency; this.key = storageKey; this.db = this._load() || buildSeed(); this._upgrade(); this._save(); }
  /** Demo data saved before work entries existed: add the seeded portfolio and the new share section. */
  _upgrade() { this._upgradeSocial(); this._upgradeDM(); this._upgradeCG(); for (const p of this.db.profiles || []) if (p.avatarUrl === undefined) p.avatarUrl = demoAvatar(p.id); if (!Array.isArray(this.db.workEntries)) this.db.workEntries = buildSeed().workEntries; for (const v of Object.values(this.db.visibility || {})) if (v.work === undefined) v.work = true; }
  name() { return 'MockAdapter · demo data in this browser'; }
  // auth stubs: demo mode uses fixed invented accounts (see ACCOUNTS)
  async getSession() { return null; }
  onAuth() {}
  async signUp() { throw new Error('Sign-up is off in demo mode'); }
  async signIn() { throw new Error('Sign-in is off in demo mode'); }
  async sendMagicLink() { throw new Error('Not available in demo mode'); }
  async sendReset() { throw new Error('Not available in demo mode'); }
  async setPassword() { throw new Error('Not available in demo mode'); }
  async signOut() {}
  async completeOnboarding() {}
  async suggestPlaces() { return []; }
  async createCompany() {}
  async joinCompany() {}
  async getCompanyCode() { return 'DEMO1234'; }
  async docUrl() { throw new Error('Demo files are not stored'); }
  _load() { try { const d = JSON.parse(localStorage.getItem(this.key) || 'null'); return d?.version === 3 ? this._noFuture(d) : null; } catch { return null; } }
  // v79: demo data saved by older versions in the early morning can hold seeded posts dated later that day. Pull any such "when it happened" time back to a minute before now.
  // Expiries, scheduled demo replies (dmPending/cgPending .at) and autoAcceptAt are left alone, as are date-only fields. Seed version stays 3 so nothing reseeds.
  _noFuture(d) {
    const lim = Date.now() - 6e4, when = new Set(['createdAt', 'confirmedAt', 'vouchedAt', 'respondedAt', 'joinedAt', 'updatedAt', 'lastViewedAt', 'lastReadAt', 'taggedAt', 'requestedAt', 'seededAt']);
    const walk = (o) => { if (!o || typeof o !== 'object') return; if (Array.isArray(o)) { o.forEach(walk); return; } for (const [k, v] of Object.entries(o)) { if (v && typeof v === 'object') walk(v); else if (when.has(k) && typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) && Date.parse(v) > lim) o[k] = new Date(lim).toISOString(); } };
    try { walk(d); } catch { /* leave data as is */ }
    return d;
  }
  _save() { try { localStorage.setItem(this.key, JSON.stringify(this.db)); } catch { /* quota / private mode */ } }
  async _io(fn) { if (this.latency) await sleep(this.latency); const out = fn(); this._save(); return out === undefined ? undefined : clone(out); }
  reset() { this.db = buildSeed(); this._save(); }
  _p(id) { return this.db.profiles.find((p) => p.id === id); }

  // ---- stats & badge (Supabase: passport_badge() / v_passport_stats) ----
  _stats(userId) {
    const since = Date.now() - CONFIG.badge.windowDays * DAY;
    const entries = this.db.hourEntries.filter((e) => e.workerId === userId);
    const conf = entries.filter((e) => e.status === 'confirmed');
    const recent = conf.filter((e) => new Date(e.workDate) >= since);
    const prior = sum(this.db.engagements.filter((g) => g.workerId === userId), (g) => g.priorReportedHours || 0);
    return {
      confirmedHours12m: sum(recent, (e) => e.hours), confirmedHoursTotal: sum(conf, (e) => e.hours),
      loggedHours: sum(entries, (e) => e.hours), reportedHours: prior + sum(entries, (e) => e.hours),
      pendingHours: sum(entries.filter((e) => e.status === 'pending'), (e) => e.hours),
      foremen12m: new Set(recent.map((e) => (e.confirmedByName || '').trim().toLowerCase())).size,
      activeCreds: this.db.credentials.filter((c) => c.workerId === userId && (!c.expiresOn || daysUntil(c.expiresOn) >= 0)).length,
      emailConfirmed: this._p(userId)?.emailConfirmed !== false, accountSignedEntries: conf.filter((e) => e.signedByAccount !== false).length, ...this._workStats(userId),
    };
  }
  _workStats(userId) {   // mirrors badge_signals_raw(): entries with a photo, a reused photo counts once
    const w = (this.db.workEntries || []).filter((x) => x.workerId === userId), withPhoto = w.filter((x) => x.photos?.length);
    const keys = new Set(withPhoto.flatMap((x) => x.photos.map((p) => (p.type === 'upload' ? p.src : `${x.id}:${p.scene}`))));
    return { workEntries: w.length, workEntriesWithPhotos: Math.min(withPhoto.length, keys.size), vouchedEntries: w.filter((x) => x.vouchedById).length };
  }
  _profile(p) { if (!p) return null; const stats = p.kind === 'worker' ? this._stats(p.id) : null; return { ...p, stats, badge: Domain.badge(p, stats) }; }
  _lite(id) { const p = this._profile(this._p(id)); return p && { id: p.id, kind: p.kind, displayName: p.displayName, handle: p.handle, title: p.title, trade: p.trade, city: p.city, color: p.color, avatarUrl: p.avatarUrl || null, employerId: p.employerId || null, workStatus: p.workStatus || null, businessName: p.businessName || null, hiring: !!p.hiring, badge: { verified: p.badge.verified, identity: p.identityVerified } }; }
  _post(p, viewerId) {
    const likes = this.db.likes.filter((l) => l.postId === p.id);
    const he = p.hourEntryId && this.db.hourEntries.find((e) => e.id === p.hourEntryId);
    const conn = new Set(viewerId ? this._connIds(viewerId) : []), blk = viewerId ? this._blk(viewerId) : new Set();
    const others = likes.filter((l) => l.userId !== viewerId && !blk.has(l.userId)).sort((a, b) => (conn.has(b.userId) - conn.has(a.userId)) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const likedBy = others[0] ? this._p(others[0].userId)?.displayName || null : null;
    return { ...p, author: this._lite(p.authorId), crew: this.db.crews.find((c) => c.id === p.crewId) || null, likeCount: likes.length, liked: likes.some((l) => l.userId === viewerId), likedBy,
      commentCount: this.db.comments.filter((c) => c.postId === p.id).length, reportedByMe: this.db.reports.some((r) => r.postId === p.id && r.reporterId === viewerId),
      hourEntry: he ? { hours: he.hours, status: he.status, confirmedByName: he.confirmedByName, workDate: he.workDate } : null };
  }

  // ---- profiles / social graph ----
  listProfiles() { return this._io(() => this.db.profiles.map((p) => this._profile(p))); }
  getProfile(id) { return this._io(() => { const p = this._profile(this._p(id)); if (!p) throw new Error('Profile not found'); return { ...p, followers: this.db.follows.filter((f) => f.targetType === 'user' && f.targetId === id).length, following: this.db.follows.filter((f) => f.followerId === id).length, crews: this.db.crewMembers.filter((m) => m.userId === id).map((m) => this.db.crews.find((c) => c.id === m.crewId)).filter(Boolean).sort(byOrder) }; }); }
  listEmployers() { return this._io(() => this.db.employers); }
  listFollows(userId) { return this._io(() => this.db.follows.filter((f) => f.followerId === userId)); }
  follow(userId, targetType, targetId) { return this._io(() => { if (targetType === 'user' && targetId === userId) throw new Error("You can't follow yourself"); if (!this.db.follows.some((f) => f.followerId === userId && f.targetType === targetType && f.targetId === targetId)) this.db.follows.push({ followerId: userId, targetType, targetId, createdAt: new Date().toISOString() }); }); }
  unfollow(userId, targetType, targetId) { return this._io(() => { this.db.follows = this.db.follows.filter((f) => !(f.followerId === userId && f.targetType === targetType && f.targetId === targetId)); }); }

  _crewRoleOf(c, userId) { if (!c || !userId) return 'member'; if (c.created_by === userId) return 'owner'; const m = this.db.crewMembers.find((x) => x.crewId === c.id && x.userId === userId); return m && m.role === 'leader' && !isSystemCrew(c) ? 'leader' : 'member'; }
  _crewLeaderIds(c) { return isSystemCrew(c) ? [] : this.db.crewMembers.filter((m) => m.crewId === c.id && m.role === 'leader' && m.userId !== c.created_by).map((m) => m.userId); }
  _leadsCrew(id, userId) { const c = this.db.crews.find((x) => x.id === id); return !!c && !!userId && !isSystemCrew(c) && (c.created_by === userId || this._crewRoleOf(c, userId) === 'leader'); }
  getCrew(key, viewerId) { return this._io(() => { const c = this.db.crews.find((x) => x.id === key || x.slug === key); if (!c) throw new Error('Crew not found'); const id = c.id; const ms = this.db.crewMembers.filter((m) => m.crewId === id); const seen = ms.some((m) => m.userId === viewerId);
    const leaderIds = this._crewLeaderIds(c), myRole = seen || c.created_by === viewerId ? this._crewRoleOf(c, viewerId) : null;
    const members = seen ? ms.slice(0, 60).map((m) => { const p = this._lite(m.userId); return p && { ...p, crewRole: m.userId === c.created_by ? 'owner' : leaderIds.includes(m.userId) ? 'leader' : 'member' }; }).filter(Boolean) : [];
    const rank = { owner: 0, leader: 1, member: 2 }; members.sort((a, b) => rank[a.crewRole] - rank[b.crewRole]);
    return { ...c, description: c.description ?? c.about, owner: c.created_by && seen ? this._lite(c.created_by) : null, memberCount: ms.length, isMember: seen, membersHidden: !seen, members, leaderIds, myRole, isOwner: !!viewerId && c.created_by === viewerId, isLeader: !!myRole && myRole !== 'member' }; }); }
  listCrews() { return this._io(() => this.db.crews.map((c, i) => ({ sort_order: i + 1, ...c, memberCount: this.db.crewMembers.filter((m) => m.crewId === c.id).length })).sort(byOrder)); }
  listCrewPosts(crewId, viewerId) { return this._io(() => this.db.posts.filter((p) => p.crewId === crewId && !p.hidden && !this.db.reports.some((r) => r.postId === p.id && r.reporterId === viewerId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((p) => this._post(p, viewerId))); }
  joinCrew(crewId, userId) { return this._io(() => { if ((this.db.crewBlocks || []).some((b) => b.crewId === crewId && b.userId === userId)) throw new Error('The crew owner removed you from this crew.'); if (!this.db.crewMembers.some((m) => m.crewId === crewId && m.userId === userId)) { this.db.crewMembers.push({ crewId, userId }); const c = this.db.crews.find((x) => x.id === crewId); if (c?.created_by) this._notify(c.created_by, userId, 'crew_join', { crewId, snippet: c.name }); } }); }
  leaveCrew(crewId, userId) { return this._io(() => { if (this.db.crews.some((c) => c.id === crewId && c.created_by === userId)) throw new Error('You own this crew. Delete the crew instead of leaving it.'); this.db.crewMembers = this.db.crewMembers.filter((m) => !(m.crewId === crewId && m.userId === userId)); }); }
  _ownCrew(id, userId) { const c = this.db.crews.find((x) => x.id === id); if (!c || isSystemCrew(c) || c.created_by !== userId) throw new Error('Only the crew owner can do that'); return c; }
  _leadCrew(id, userId) { const c = this.db.crews.find((x) => x.id === id); if (!this._leadsCrew(id, userId)) throw new Error('Only the crew owner or a crew leader can do that'); return c; }
  setCrewMemberRole(crewId, ownerId, userId, role) { return this._io(() => {
    const c = this._ownCrew(crewId, ownerId);
    if (!['member', 'leader'].includes(role)) throw new Error('Role must be member or leader');
    if (userId === c.created_by) throw new Error('The crew owner already leads this crew');
    const m = this.db.crewMembers.find((x) => x.crewId === crewId && x.userId === userId); if (!m) throw new Error('That person isn’t in this crew');
    m.role = role; return role;
  }); }
  _crewCheck(f, selfId) { const err = crewInputError(f); if (err) throw new Error(err); if (this.db.crews.some((c) => c.id !== selfId && c.name.toLowerCase() === f.name.toLowerCase())) throw new Error('A crew with that name already exists'); }
  createCrew(userId, d) { return this._io(() => {
    const f = crewFields(d); this._crewCheck(f, null);
    if (this.db.crews.filter((c) => c.created_by === userId && Date.now() - Date.parse(c.created_at) < 864e5).length >= 5) throw new Error('You can start up to 5 crews a day. Try again tomorrow.');
    let base = crewSlugify(f.name); if (base.length < 2) base = 'crew'; if (CREW_RESERVED.has(base)) base += '-crew';
    let slug = base, n = 1; while (this.db.crews.some((c) => c.slug === slug)) slug = `${base.slice(0, 36)}-${++n}`;
    const c = { ...f, id: `cr_${slug}`, slug, about: f.description, created_by: userId, is_system: false, sort_order: 1000, created_at: new Date().toISOString() };
    this.db.crews.push(c); this.db.crewMembers.push({ crewId: c.id, userId }); return c;
  }); }
  updateCrew(id, userId, d) { return this._io(() => { const c = this._leadCrew(id, userId); const f = crewFields(d); this._crewCheck(f, id); Object.assign(c, f, { about: f.description }); return c; }); }
  deleteCrew(id, userId) { return this._io(() => {
    this._ownCrew(id, userId); this.db.crews = this.db.crews.filter((c) => c.id !== id); this.db.crewMembers = this.db.crewMembers.filter((m) => m.crewId !== id);
    this.db.follows = this.db.follows.filter((f) => !(f.targetType === 'crew' && f.targetId === id)); for (const p of this.db.posts) if (p.crewId === id) p.crewId = null;
  }); }
  removeCrewMember(crewId, ownerId, userId) { return this._io(() => {
    const c = this._leadCrew(crewId, ownerId); if (userId === ownerId) throw new Error('You can’t remove yourself. Leave the crew instead.');
    if (c.created_by !== ownerId && this._crewRoleOf(c, userId) !== 'member') throw new Error(userId === c.created_by ? 'Only the crew owner can remove the owner' : 'Only the crew owner can remove a leader');
    this.db.crewMembers = this.db.crewMembers.filter((m) => !(m.crewId === crewId && m.userId === userId)); (this.db.crewBlocks ||= []).push({ crewId, userId });
  }); }
  crewPreview(key) { return this._io(() => { const c = this.db.crews.find((x) => x.id === key || x.slug === key); return c ? { ...c, description: c.description ?? c.about, memberCount: this.db.crewMembers.filter((m) => m.crewId === c.id).length } : null; }); }
  setAvatar(userId, src) { return this._io(() => { const p = this._p(userId); if (!p) throw new Error('Profile not found'); p.avatarUrl = src || null; return { avatarUrl: p.avatarUrl }; }); }
  handleAvailable(userId, raw) { return this._io(() => { const h = normHandle(raw); const why = handleProblem(h) || (this.db.profiles.some((p) => p.id !== userId && String(p.handle).toLowerCase() === h) ? 'Taken' : null); return { handle: h, ok: !why, reason: why }; }); }
  suggestHandles(userId, name) { return this._io(() => {
    const p = this._p(userId) || {}; const w = String(name || p.displayName || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
    const f = w[0] || 'kallus', l = w.length > 1 ? w[w.length - 1] : '', reg = String(p.region || '').toLowerCase().replace(/[^a-z]/g, ''), tr = String(p.trade || '').split('_')[0], town = String(p.city || '').toLowerCase().replace(/[^a-z]/g, '');
    const out = [];
    for (const c of [f + l, l ? `${f}.${l}` : '', l ? `${f}_${l}` : '', reg ? `${f}.${reg}` : '', tr ? `${f}_${tr}` : '', l ? f[0] + l : '', town ? `${f}.${town}` : '', `${f}${l}${new Date().getFullYear() % 100}`]) {
      const h = c.slice(0, 20); if (h && !out.includes(h) && !handleProblem(h) && !this.db.profiles.some((q) => q.id !== userId && String(q.handle).toLowerCase() === h)) out.push(h);
      if (out.length >= 6) break;
    }
    return out; }); }
  setHandle(userId, raw) { return this._io(() => { const r = this.handleAvailable.call({ ...this, _io: (f) => f() }, userId, raw); if (!r.ok) throw new Error(`Username: ${r.reason}`); const p = this._p(userId); p.handle = r.handle; p.handleChosen = true; return r.handle; }); }
  profileByHandle(raw) { return this._io(() => { const h = normHandle(raw); return this.db.profiles.find((p) => String(p.handle).toLowerCase() === h)?.id || null; }); }
  updateProfile(userId, d) { return this._io(() => { const p = this._p(userId); if (!p) throw new Error('Profile not found'); Object.assign(p, { displayName: d.displayName, title: d.title || null, bio: d.bio || null, ...(p.kind === 'worker' ? { workStatus: WORK_STATUS[d.workStatus] ? d.workStatus : null, businessName: String(d.businessName || '').replace(/\s+/g, ' ').trim().slice(0, 80) || null, trade: d.trade || p.trade, passions: String(d.passions || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 8) } : {}), ...(d.city ? { city: d.city, region: d.region || p.region, country: d.country || '', lat: d.lat ?? null, lng: d.lng ?? null } : {}) }); }); }
  setHiring(userId, on, business) { return this._io(() => { const p = this._p(userId); if (!p || p.kind !== 'worker') throw new Error('Company accounts already post jobs');
    if (on) { if (!p.employerId) { const e = { id: uid('emp'), name: (business || p.businessName || p.displayName).trim().slice(0, 120), city: p.city, region: p.region || 'MT', color: p.color, verified: false }; this.db.employers.push(e); this.db.employerMembers.push({ employerId: e.id, userId, role: 'owner' }); p.employerId = e.id; }
      if (business && !p.businessName) p.businessName = business.trim().slice(0, 80); p.hiring = true; }
    else { p.hiring = false; this.db.jobs.filter((j) => j.postedBy === userId && j.status === 'open').forEach((j) => { j.status = 'closed'; }); }
    return { hiring: !!on, employerId: p.employerId }; }); }

  // ---- crew ----
  listFeed(viewerId, { tab = 'everyone', category = 'all', limit = 50 } = {}) {
    return this._io(() => {
      const me = this._p(viewerId); const fs = this.db.follows.filter((f) => f.followerId === viewerId);
      const conn = new Set(this._connIds(viewerId)), blk = this._blk(viewerId); const users = new Set([viewerId, ...conn, ...fs.filter((f) => f.targetType === 'user').map((f) => f.targetId)]);
      const crews = new Set([...fs.filter((f) => f.targetType === 'crew').map((f) => f.targetId), ...this.db.crewMembers.filter((m) => m.userId === viewerId).map((m) => m.crewId)]);
      const trades = new Set([...fs.filter((f) => f.targetType === 'trade').map((f) => f.targetId), me.trade].filter(Boolean));
      return this.db.posts.filter((p) => !p.hidden && !blk.has(p.authorId) && !this.db.reports.some((r) => r.postId === p.id && r.reporterId === viewerId))
        .filter((p) => tab === 'everyone' || p.authorId === viewerId ? true : tab === 'following' ? users.has(p.authorId) || crews.has(p.crewId) : tab === 'connections' ? conn.has(p.authorId) : tab === 'trades' ? trades.has(p.trade) : nearEnough(me, p, (window.__range && LIVE ? window.__range.rng() : CONFIG.nearbyMiles), (window.__range && LIVE ? window.__range.rng() : CONFIG.nearbyMiles)))
        .filter((p) => category === 'all' || p.category === category)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map((p) => this._post(p, viewerId));
    });
  }
  listUserPosts(userId, viewerId) { return this._io(() => this.db.posts.filter((p) => p.authorId === userId && !p.hidden && !this._blk(viewerId).has(userId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((p) => this._post(p, viewerId))); }
  getPost(id, viewerId) { return this._io(() => { const p = this.db.posts.find((x) => x.id === id); if (!p || p.hidden) throw new Error('This post is no longer available'); return this._post(p, viewerId); }); }
  // listComments/addComment: see social layer (migration 011)
  toggleLike(postId, userId) { return this._io(() => { const i = this.db.likes.findIndex((l) => l.postId === postId && l.userId === userId); if (i >= 0) { this.db.likes.splice(i, 1); this.db.notifications = (this.db.notifications || []).filter((n) => !(n.kind === 'like' && n.actorId === userId && n.postId === postId && !n.readAt)); } else { this.db.likes.push({ postId, userId, createdAt: new Date().toISOString() }); const p = this.db.posts.find((x) => x.id === postId); if (p) this._notify(p.authorId, userId, 'like', { postId, snippet: p.body }); } return this._post(this.db.posts.find((p) => p.id === postId), userId); }); }
  createPost(authorId, { category, body, tags = [], photos = [], crewId = null, hourEntryId = null, video = null }) {
    return this._io(() => {
      const a = this._p(authorId);
      if (!a.identityVerified) throw new Error('Confirm your identity before posting — Proof is real names only');
      if (!(body || '').trim() && !photos.length) throw new Error('Add a photo or write something');
      if (!CATEGORIES[category]) throw new Error('Pick a category');
      if (hourEntryId && !this.db.hourEntries.some((e) => e.id === hourEntryId && e.workerId === authorId && e.status === 'confirmed')) throw new Error('You can only attach your own foreman-confirmed hours');
      const p = { id: uid('p'), authorId, category, tags: tags.slice(0, 8), body: (body || '').trim().slice(0, 2000), photos: photos.slice(0, 4), trade: a.trade, city: a.city, region: a.region, lat: a.lat, lng: a.lng, crewId, hourEntryId, createdAt: new Date().toISOString(), hidden: false, video: video ? { url: video.url, duration: video.duration } : null };
      this.db.posts.push(p); return this._post(p, authorId);
    });
  }
  deletePost(postId, userId) { return this._io(() => { const p = this.db.posts.find((x) => x.id === postId); if (p?.authorId !== userId) throw new Error('Only the author can delete this'); this.db.posts = this.db.posts.filter((x) => x.id !== postId); }); }
  reportPost(postId, reporterId, { reason, note }) {
    return this._io(() => {
      if (!REPORT_REASONS[reason]) throw new Error('Choose a reason');
      if (this.db.reports.some((r) => r.postId === postId && r.reporterId === reporterId)) throw new Error('You already reported this post');
      this.db.reports.push({ id: uid('rp'), postId, reporterId, reason, note: (note || '').slice(0, 500), status: 'open', createdAt: new Date().toISOString() });
      const n = new Set(this.db.reports.filter((r) => r.postId === postId).map((r) => r.reporterId)).size;
      const p = this.db.posts.find((x) => x.id === postId); if (p && n >= 3) p.hidden = true;   // mirrors trigger auto_hide_reported_post
      return { reports: n };
    });
  }

  // ---- social layer (migration 011): connections, threaded comments, comment likes, notifications, blocks ----
  // ---- direct messages (demo) ----
  _upgradeDM() {
    if (Array.isArray(this.db.dmConvs)) return;
    const now = Date.now(), ago = (min) => new Date(now - min * 6e4).toISOString();
    const convs = [], parts = [], msgs = [];
    const T = (id, a, b, bStatus, list, readA = true, readB = true) => {
      convs.push({ id, a, b, createdBy: a, requestedAt: bStatus === 'request' ? ago(list[0][1]) : null });
      const last = list.length ? ago(list[list.length - 1][1]) : null;
      parts.push({ convId: id, userId: a, status: 'active', lastReadAt: readA ? last : ago(list[0][1] + 1) }, { convId: id, userId: b, status: bStatus, lastReadAt: readB ? last : null });
      list.forEach(([from, min, body, scene], i) => msgs.push({ id: `${id}_${i}`, convId: id, senderId: from, body: body || null, photo: scene ? { type: 'scene', scene } : null, createdAt: ago(min), deletedAt: null, flagged: false }));
    };
    T('dm_jess', 'u_jess', 'u_cody', 'active', [
      ['u_jess', 2900, 'You still have that 200A panel from the Gallatin job?'], ['u_cody', 2890, 'Yep, sitting in the shop. Why, you need it?'],
      ['u_jess', 2885, 'Client in Big Sky wants the timber frame shop wired by March. Might need a sparky.'], ['u_cody', 1500, 'Here’s what I did on the last shop. Same layout would work.', 'panel'],
      ['u_jess', 1495, 'Clean. Ok you’re hired 😄'], ['u_jess', 48, 'Raising the frame Saturday if you want to come see it', 'timber'], ['u_jess', 47, 'Bring gloves, we feed people'],
    ], true, false);
    T('dm_ben', 'u_ben', 'u_cody', 'active', [
      ['u_ben', 4400, 'Did you get your CEUs filed before the deadline?'], ['u_cody', 4390, 'Filed Tuesday. Thanks for the reminder.'], ['u_ben', 4385, 'Good man. Dakota’s up next.'], ['u_cody', 300, 'Want to grab lunch in Helena Thursday?'],
    ]);
    T('dm_dakota', 'u_dakota', 'u_cody', 'active', [
      ['u_dakota', 9000, 'Quick one: 3/0 or 4/0 for a 200A service at 150 ft?'], ['u_cody', 8990, 'Voltage drop says go 4/0 aluminum at that run. Check it against 310.12 though.'], ['u_dakota', 8980, 'That’s what I got. Thanks!!'],
    ]);
    T('dm_kyle', 'u_kyle', 'u_cody', 'request', [
      ['u_kyle', 90, 'Hey Cody, saw your panel work on Proof. I’m putting a crew together for an ag shop near Great Falls in March. Any interest?'],
    ], true, false);
    T('dm_maria', 'u_maria', 'u_cody', 'request', [['u_maria', 600, 'Hi! Are you the electrician who did the heat pump circuit on Bozeman Pass? I have a question about the disconnect.']], true, false);
    T('dm_tess', 'u_tess', 'u_marcus', 'active', [['u_tess', 3000, 'Marcus, can you run the excavator on the Belgrade site next week?'], ['u_marcus', 2950, 'Tue through Fri works. Send the address.'], ['u_tess', 60, 'Sent it to your email. Thanks!']]);
    Object.assign(this.db, { dmConvs: convs, dmParts: parts, dmMsgs: msgs, dmPending: [] });
    if (!(this.db.reachOuts || []).some((r) => r.workerId === 'u_cody')) {
      const job = (this.db.jobs || []).find((j) => j.employerId === 'emp_bridger');
      (this.db.reachOuts ||= []).push({ id: 'ro_demo1', employerId: 'emp_bridger', senderId: 'u_tess', workerId: 'u_cody', jobId: job?.id || null, message: 'Hi Cody, we’re staffing a commercial TI in Bozeman starting the 6th. Your portfolio fits. Open to a call this week?', status: 'sent', createdAt: ago(180) });
    }
  }
  _dmPart(conv, user) { return (this.db.dmParts || []).find((p) => p.convId === conv && p.userId === user); }
  _dmOther(conv, me) { return (this.db.dmParts || []).find((p) => p.convId === conv && p.userId !== me); }
  _dmTrusted(a, b) { return this._connIds(a).includes(b) || (this.db.reachOuts || []).some((r) => r.status === 'interested' && ((r.workerId === a && r.senderId === b) || (r.workerId === b && r.senderId === a))); }
  _dmTick() {   // demo people answer after a moment
    const now = Date.now(), due = (this.db.dmPending || []).filter((x) => x.at <= now); if (!due.length) return;
    this.db.dmPending = this.db.dmPending.filter((x) => x.at > now);
    for (const d of due) this.db.dmMsgs.push({ id: uid('dm'), convId: d.convId, senderId: d.from, body: d.body, photo: null, createdAt: new Date(d.at).toISOString(), deletedAt: null, flagged: false });
  }
  _dmView(c, me) {
    const mine = this._dmPart(c.id, me), o = this._dmOther(c.id, me), ms = this.db.dmMsgs.filter((m) => m.convId === c.id);
    const last = ms[ms.length - 1];
    return { id: c.id, status: mine.status, other: this._lite(o.userId), otherStatus: o.status, otherReadAt: o.lastReadAt, blocked: this._blk(me).has(o.userId),
      blockedByMe: (this.db.blocks || []).some((b) => b.blockerId === me && b.blockedId === o.userId),
      lastAt: last?.createdAt || null, preview: last ? (last.deletedAt ? 'Message deleted' : last.body ? last.body.slice(0, 140) : 'Photo') : '', lastSenderId: last?.senderId || null,
      unread: ms.filter((m) => m.senderId !== me && !m.deletedAt && (!mine.lastReadAt || m.createdAt > mine.lastReadAt)).length,
      typing: (this.db.dmPending || []).some((x) => x.convId === c.id) };
  }
  dmInbox(me) { return this._io(() => { this._dmTick(); return this.db.dmConvs.filter((c) => { const p = this._dmPart(c.id, me); return p && p.status !== 'declined' && this.db.dmMsgs.some((m) => m.convId === c.id); })
    .map((c) => this._dmView(c, me)).filter((t) => t.status === 'active' || !t.blocked).sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt))); }); }
  dmUnread(me) { return this._io(() => { this._dmTick(); const ts = this.db.dmConvs.filter((c) => this._dmPart(c.id, me) && this.db.dmMsgs.some((m) => m.convId === c.id)).map((c) => this._dmView(c, me));
    return { chats: ts.filter((t) => t.status === 'active' && t.unread).length, requests: ts.filter((t) => t.status === 'request' && !t.blocked).length, crews: this._cgUnreadTotal(me) }; }); }
  dmOpen(me, id) { return this._io(() => {
    if (!id || id === me || !this._p(id)) throw new Error('Person not found'); if (this._blk(me).has(id)) throw new Error('You can’t message this person');
    let c = this.db.dmConvs.find((x) => (x.a === me && x.b === id) || (x.a === id && x.b === me));
    if (!c) { c = { id: uid('dm'), a: me, b: id, createdBy: me, requestedAt: null }; this.db.dmConvs.push(c); this.db.dmParts.push({ convId: c.id, userId: me, status: 'active', lastReadAt: null }, { convId: c.id, userId: id, status: this._dmTrusted(me, id) ? 'active' : 'request', lastReadAt: null }); }
    return c.id;
  }); }
  dmThread(me, id) { if (String(id).startsWith('g.')) return this.cgThread(me, id.slice(2)); return this._io(() => { this._dmTick(); const c = this.db.dmConvs.find((x) => x.id === id); if (!c || !this._dmPart(id, me)) throw new Error('Conversation not found');
    return { ...this._dmView(c, me), messages: this.db.dmMsgs.filter((m) => m.convId === id).slice(-120).map((m) => ({ ...m, body: m.deletedAt ? null : m.body, photo: m.deletedAt ? null : m.photo })) }; }); }
  dmSend(me, id, { body, photo }) { if (String(id).startsWith('g.')) return this.cgSend(me, id.slice(2), { body, photo }); return this._io(() => {
    const c = this.db.dmConvs.find((x) => x.id === id), mine = c && this._dmPart(id, me); if (!mine) throw new Error('You’re not in this conversation');
    const o = this._dmOther(id, me); body = String(body || '').trim() || null; if (!body && !photo) throw new Error('Write a message or add a photo');
    if (body && body.length > 2000) throw new Error('Keep messages under 2,000 characters');
    if (this._blk(me).has(o.userId)) throw new Error('You can’t message this person');
    if (this.db.dmMsgs.filter((m) => m.senderId === me && Date.now() - Date.parse(m.createdAt) < 6e4).length >= 30) throw new Error('Slow down a little. You can send 30 messages a minute.');
    if (mine.status !== 'active') mine.status = 'active';
    if (o.status === 'declined') throw new Error('This person isn’t accepting messages from you');
    if (o.status === 'request') {
      if (this._dmTrusted(me, o.userId)) o.status = 'active';
      else {
        if (!c.requestedAt) { if (this.db.dmConvs.filter((x) => x.createdBy === me && x.requestedAt && Date.now() - Date.parse(x.requestedAt) < 864e5).length >= 20) throw new Error('You’ve sent 20 message requests today. Try again tomorrow.'); c.requestedAt = new Date().toISOString(); }
        if (this.db.dmMsgs.filter((m) => m.convId === id && m.senderId === me).length >= 5) throw new Error('Wait for them to accept your request before sending more.');
      }
    }
    const m = { id: uid('dm'), convId: id, senderId: me, body, photo: photo ? { type: 'upload', src: photo, alt: 'Photo' } : null, createdAt: new Date().toISOString(), deletedAt: null, flagged: !!(body && crewTextBlocked(body)) };
    this.db.dmMsgs.push(m); mine.lastReadAt = m.createdAt;
    if (o.status === 'active' && !(this.db.dmPending || []).some((x) => x.convId === id) && this._p(o.userId)?.kind === 'worker') {
      const lines = ['Sounds good 👍', 'Ha, for sure.', 'Let me check and get back to you tonight.', 'Send me a pic when it’s done.', 'Works for me. See you then.'];
      (this.db.dmPending ||= []).push({ convId: id, from: o.userId, body: lines[hashStr(m.id) % lines.length], at: Date.now() + 2600 });
      setTimeout(() => { o.lastReadAt = new Date().toISOString(); this._save(); }, 1200);
    }
    return m;
  }); }
  dmMarkRead(me, id) { if (String(id).startsWith('g.')) return this.cgMarkRead(me, id.slice(2)); return this._io(() => { const p = this._dmPart(id, me); if (p && p.status === 'active') p.lastReadAt = new Date().toISOString(); }); }
  dmRespond(me, id, accept) { return this._io(() => { const p = this._dmPart(id, me); if (!p || p.status !== 'request') throw new Error('That request is no longer waiting'); p.status = accept ? 'active' : 'declined'; if (accept) p.lastReadAt = new Date().toISOString(); }); }
  dmDelete(me, msgId, kind) { if (kind === 'crew') return this.cgDelete(me, msgId); return this._io(() => { const m = this.db.dmMsgs.find((x) => x.id === msgId); if (!m || m.senderId !== me || m.deletedAt) throw new Error('You can only delete your own messages'); Object.assign(m, { deletedAt: new Date().toISOString(), body: null, photo: null }); }); }
  dmSubscribe() { return null; }
  dmSubscribeInbox() { return null; }
  // ---- crew group chat (demo) ----
  _upgradeCG() {
    if (Array.isArray(this.db.cgMsgs)) return;
    const now = Date.now(), ago = (min) => new Date(now - min * 6e4).toISOString(), msgs = [];
    const add = (crewId, from, min, body, scene) => msgs.push({ id: uid('cg'), crewId, senderId: from, body: body || null, photo: scene ? { type: 'scene', scene } : null, createdAt: ago(min), deletedAt: null, flagged: false });
    add('cr_live-wire', 'u_ben', 3100, 'Anyone have a spare 20A AFCI breaker? Square D QO. Mine came in wrong.');
    add('cr_live-wire', 'u_dakota', 3090, 'I’ve got two in the truck. Bozeman or Belgrade?');
    add('cr_live-wire', 'u_cody', 3085, 'Belgrade tomorrow, I’ll swing by around 7.');
    add('cr_live-wire', 'u_ben', 1700, 'Finished the 400A service swap this morning. Inspector signed off first try.', 'panel');
    add('cr_live-wire', 'u_dakota', 1690, 'Clean labels. Respect.');
    add('cr_live-wire', 'u_ben', 95, 'Who’s going to the NECA night Thursday?');
    add('cr_live-wire', 'u_dakota', 41, 'In. Bringing the new apprentice');
    add('cr_hatch-chasers', 'u_hannah', 800, 'Baetis are hatching on the Madison below Quake Lake. Olive #18 worked all afternoon.');
    add('cr_hatch-chasers', 'u_cody', 760, 'Saving that for Saturday 🎣');
    Object.assign(this.db, { cgMsgs: msgs, cgPrefs: [{ crewId: 'cr_live-wire', userId: 'u_cody', lastReadAt: ago(120), muted: false }, { crewId: 'cr_hatch-chasers', userId: 'u_cody', lastReadAt: ago(10), muted: false }], cgMutes: [], cgPending: [] });
  }
  _cgTick() {
    const now = Date.now(), due = (this.db.cgPending || []).filter((x) => x.at <= now); if (!due.length) return;
    this.db.cgPending = this.db.cgPending.filter((x) => x.at > now);
    for (const d of due) this.db.cgMsgs.push({ id: uid('cg'), crewId: d.crewId, senderId: d.from, body: d.body, photo: null, createdAt: new Date(d.at).toISOString(), deletedAt: null, flagged: false });
  }
  _cgIn(crewId, me) { return this.db.crewMembers.some((m) => m.crewId === crewId && m.userId === me); }
  _cgPref(crewId, me) { const l = (this.db.cgPrefs ||= []); let p = l.find((x) => x.crewId === crewId && x.userId === me); if (!p) { p = { crewId, userId: me, lastReadAt: null, muted: false }; l.push(p); } return p; }
  _cgMsgs(crewId, me) { const blk = this._blk(me); return this.db.cgMsgs.filter((m) => m.crewId === crewId && !blk.has(m.senderId)); }
  _cgUnread(crewId, me) { const p = (this.db.cgPrefs || []).find((x) => x.crewId === crewId && x.userId === me); return this._cgMsgs(crewId, me).filter((m) => m.senderId !== me && !m.deletedAt && (!p?.lastReadAt || m.createdAt > p.lastReadAt)).length; }
  _cgCrew(c) { return { id: c.id, slug: c.slug, name: c.name, icon: c.icon, color: c.color, emoji: c.emoji, isSystem: isSystemCrew(c), memberCount: this.db.crewMembers.filter((m) => m.crewId === c.id).length }; }
  _cgUnreadTotal(me) { return this.db.crewMembers.filter((m) => m.userId === me && !(this.db.cgPrefs || []).some((p) => p.crewId === m.crewId && p.userId === me && p.muted)).reduce((n, m) => n + this._cgUnread(m.crewId, me), 0); }
  crewChatInbox(me) { return this._io(() => { this._cgTick();
    return this.db.crewMembers.filter((m) => m.userId === me).map((m) => this.db.crews.find((c) => c.id === m.crewId)).filter(Boolean).map((c) => {
      const ms = this._cgMsgs(c.id, me), l = ms[ms.length - 1], pr = (this.db.cgPrefs || []).find((x) => x.crewId === c.id && x.userId === me);
      return { ...this._cgCrew(c), muted: !!pr?.muted, unread: this._cgUnread(c.id, me), last: l ? { at: l.createdAt, senderId: l.senderId, sender: (this._p(l.senderId)?.displayName || '').split(' ')[0], preview: l.deletedAt ? 'Message deleted' : l.body ? l.body.slice(0, 140) : 'Photo' } : null };
    }).sort((a, b) => String(b.last?.at || '').localeCompare(String(a.last?.at || '')) || a.name.localeCompare(b.name)); }); }
  cgThread(me, crewId) { return this._io(() => { this._cgTick(); const c = this.db.crews.find((x) => x.id === crewId); if (!c || !this._cgIn(crewId, me)) throw new Error('You’re not in this crew');
    const owner = !isSystemCrew(c) && c.created_by === me, lead = this._leadsCrew(crewId, me), leaderIds = this._crewLeaderIds(c), pr = (this.db.cgPrefs || []).find((x) => x.crewId === crewId && x.userId === me), pend = (this.db.cgPending || []).find((x) => x.crewId === crewId);
    const muted = (this.db.cgMutes || []).filter((x) => x.crewId === crewId);
    return { id: `g.${crewId}`, kind: 'crew', status: 'active', crew: { ...this._cgCrew(c), created_by: c.created_by || null, leaderIds }, isOwner: owner, isLeader: lead, leaderIds, muted: !!pr?.muted, chatMuted: muted.some((x) => x.userId === me), unread: this._cgUnread(crewId, me),
      mutedMembers: lead ? muted.map((x) => this._lite(x.userId)).filter(Boolean) : [], typing: !!pend, typingName: pend ? (this._p(pend.from)?.displayName || '').split(' ')[0] : '',
      messages: this._cgMsgs(crewId, me).slice(-120).map((m) => ({ ...m, sender: this._lite(m.senderId), body: m.deletedAt ? null : m.body, photo: m.deletedAt ? null : m.photo })) }; }); }
  cgSend(me, crewId, { body, photo }) { return this._io(() => {
    if (!this._cgIn(crewId, me)) throw new Error('Join this crew to chat'); body = String(body || '').trim() || null; if (!body && !photo) throw new Error('Write a message or add a photo');
    if (body && body.length > 2000) throw new Error('Keep messages under 2,000 characters');
    if ((this.db.cgMutes || []).some((x) => x.crewId === crewId && x.userId === me)) throw new Error('The crew owner muted you in this chat');
    if (this.db.cgMsgs.filter((m) => m.senderId === me && Date.now() - Date.parse(m.createdAt) < 6e4).length + this.db.dmMsgs.filter((m) => m.senderId === me && Date.now() - Date.parse(m.createdAt) < 6e4).length >= 30) throw new Error('Slow down a little. You can send 30 messages a minute.');
    const m = { id: uid('cg'), crewId, senderId: me, body, photo: photo ? { type: 'upload', src: photo, alt: 'Photo' } : null, createdAt: new Date().toISOString(), deletedAt: null, flagged: !!(body && crewTextBlocked(body)) };
    this.db.cgMsgs.push(m); this._cgPref(crewId, me).lastReadAt = m.createdAt;
    const blk = this._blk(me), others = this.db.crewMembers.filter((x) => x.crewId === crewId && x.userId !== me && !blk.has(x.userId) && this._p(x.userId)?.kind === 'worker');
    if (others.length && !(this.db.cgPending ||= []).some((x) => x.crewId === crewId)) {
      const lines = ['Sounds good 👍', 'Ha, for sure.', 'I’m in.', 'Send a pic when it’s done.', 'Nice work.']; const from = others[hashStr(m.id) % others.length].userId;
      this.db.cgPending.push({ crewId, from, body: lines[hashStr(m.id + 'x') % lines.length], at: Date.now() + 2600 });
    }
    return m;
  }); }
  cgMarkRead(me, crewId) { return this._io(() => { if (this._cgIn(crewId, me)) this._cgPref(crewId, me).lastReadAt = new Date().toISOString(); }); }
  cgDelete(me, msgId) { return this._io(() => { const m = this.db.cgMsgs.find((x) => x.id === msgId), c = m && this.db.crews.find((x) => x.id === m.crewId);
    if (!m || m.deletedAt || !(m.senderId === me || (c && this._leadsCrew(c.id, me)))) throw new Error('You can only delete your own messages'); Object.assign(m, { deletedAt: new Date().toISOString(), body: null, photo: null }); }); }
  crewChatMute(me, crewId, muted) { return this._io(() => { if (!this._cgIn(crewId, me)) throw new Error('You’re not in this crew'); this._cgPref(crewId, me).muted = !!muted; }); }
  crewChatMuteMember(me, crewId, userId, mute) { return this._io(() => { const c = this.db.crews.find((x) => x.id === crewId);
    if (!c || !this._leadsCrew(crewId, me)) throw new Error('Only the crew owner or a crew leader can mute members'); if (userId === me) throw new Error('You can’t mute yourself');
    if (c.created_by !== me && (userId === c.created_by || this._crewRoleOf(c, userId) === 'leader')) throw new Error(userId === c.created_by ? 'Only the crew owner can mute the owner' : 'Only the crew owner can mute a leader');
    const l = (this.db.cgMutes ||= []); this.db.cgMutes = l.filter((x) => !(x.crewId === crewId && x.userId === userId)); if (mute) { if (!this._cgIn(crewId, userId)) throw new Error('That person isn’t in this crew'); this.db.cgMutes.push({ crewId, userId }); } }); }
  _upgradeSocial() {
    if (Array.isArray(this.db.connections)) return;
    const seed = buildSeed(); Object.assign(this.db, { connections: seed.connections, notifications: seed.notifications, commentLikes: seed.commentLikes, blocks: [], userReports: [] });
    const have = new Map((this.db.comments || []).map((c) => [c.id, c]));
    for (const c of seed.comments) { const o = have.get(c.id); if (o) Object.assign(o, { parentId: c.parentId, workEntryId: c.workEntryId }); else (this.db.comments ||= []).push(c); }
  }
  _blk(me) { return new Set((this.db.blocks || []).filter((b) => b.blockerId === me || b.blockedId === me).map((b) => (b.blockerId === me ? b.blockedId : b.blockerId))); }
  _pair(a, b) { return (this.db.connections || []).find((c) => (c.requesterId === a && c.addresseeId === b) || (c.requesterId === b && c.addresseeId === a)); }
  _connIds(u) { return (this.db.connections || []).filter((c) => c.status === 'accepted' && (c.requesterId === u || c.addresseeId === u)).map((c) => (c.requesterId === u ? c.addresseeId : c.requesterId)); }
  _follow(a, b) { if (!this.db.follows.some((f) => f.followerId === a && f.targetType === 'user' && f.targetId === b)) this.db.follows.push({ followerId: a, targetType: 'user', targetId: b, createdAt: new Date().toISOString() }); }
  _notify(userId, actorId, kind, o = {}) {   // mirrors private.notify(): never to yourself, never across a block, one like per person
    if (!userId || userId === actorId) return; if (actorId && this._blk(userId).has(actorId)) return;
    const same = (n) => n.userId === userId && n.actorId === actorId && n.kind === kind && (n.postId || null) === (o.postId || null) && (n.commentId || null) === (o.commentId || null) && (n.workEntryId || null) === (o.workEntryId || null);
    if (['like', 'comment_like'].includes(kind) && (this.db.notifications || []).some(same)) return;
    (this.db.notifications ||= []).push({ id: uid('nt'), userId, actorId: actorId || null, actorName: o.actorName || null, kind, postId: o.postId || null, workEntryId: o.workEntryId || null, commentId: o.commentId || null, crewId: o.crewId || null, snippet: o.snippet ? String(o.snippet).slice(0, 140) : null, createdAt: new Date().toISOString(), readAt: null });
  }
  _accepted(c) {
    c.status = 'accepted'; c.respondedAt = new Date().toISOString(); c.autoAcceptAt = null;
    for (const n of this.db.notifications) if (n.kind === 'connect_request' && n.userId === c.addresseeId && n.actorId === c.requesterId && !n.readAt) n.readAt = c.respondedAt;
    this._notify(c.requesterId, c.addresseeId, 'connect_accept'); this._follow(c.requesterId, c.addresseeId); this._follow(c.addresseeId, c.requesterId);
  }
  _tick() { const now = Date.now(); for (const c of this.db.connections || []) if (c.status === 'pending' && c.autoAcceptAt && c.autoAcceptAt <= now) this._accepted(c); }   // demo people say yes after a moment
  _status(me, id) { const c = this._pair(me, id); if (!c) return 'none'; if (c.status === 'accepted') return 'connected'; if (c.requesterId === me) return 'outgoing'; return c.status === 'pending' ? 'incoming' : 'none'; }
  listConnections(me) { return this._io(() => { this._tick(); const blk = this._blk(me);
    return this.db.connections.filter((c) => (c.requesterId === me || c.addresseeId === me) && !(c.status === 'declined' && c.addresseeId === me))
      .map((c) => { const o = c.requesterId === me ? c.addresseeId : c.requesterId; return { user: this._lite(o), status: this._status(me, o), at: c.respondedAt || c.createdAt }; })
      .filter((x) => x.user && !blk.has(x.user.id)).sort((a, b) => b.at.localeCompare(a.at)); }); }
  connectionState(me, id) { return this._io(() => { this._tick(); const mine = new Set(this._connIds(me)), blk = this._blk(me);
    const mutual = id === me ? [] : this._connIds(id).filter((x) => mine.has(x) && !blk.has(x)).map((x) => this._lite(x)).filter(Boolean).sort((a, b) => a.displayName.localeCompare(b.displayName));
    return { status: id === me ? 'none' : this._status(me, id), count: this._connIds(id).length, mutual: mutual.length, mutualPeople: mutual.slice(0, 3), blockedByMe: (this.db.blocks || []).some((b) => b.blockerId === me && b.blockedId === id) }; }); }
  connect(me, id) { return this._io(() => {
    if (!me || me === id) throw new Error('You can’t connect with yourself'); if (!this._p(id)) throw new Error('Profile not found');
    if (this._blk(me).has(id)) throw new Error('You can’t connect with this person');
    const c = this._pair(me, id);
    if (c) { if (c.status === 'accepted') return 'connected'; if (c.requesterId === id && c.status === 'pending') { this._accepted(c); return 'connected'; } if (c.requesterId === me) return 'pending';
      Object.assign(c, { requesterId: me, addresseeId: id, status: 'pending', createdAt: new Date().toISOString(), respondedAt: null }); }
    else this.db.connections.push({ id: uid('cn'), requesterId: me, addresseeId: id, status: 'pending', createdAt: new Date().toISOString(), respondedAt: null, autoAcceptAt: this._p(id)?.kind === 'worker' ? Date.now() + 6000 : null });
    this._notify(id, me, 'connect_request'); this._follow(me, id); return 'pending'; }); }
  respondConnection(me, id, accept) { return this._io(() => { const c = this._pair(me, id); if (!c || c.requesterId !== id || c.status !== 'pending') throw new Error('That request is no longer waiting');
    if (accept) { this._accepted(c); return 'connected'; } c.status = 'declined'; c.respondedAt = new Date().toISOString(); this.db.notifications = this.db.notifications.filter((n) => !(n.kind === 'connect_request' && n.userId === me && n.actorId === id)); return 'declined'; }); }
  removeConnection(me, id) { return this._io(() => { const c = this._pair(me, id); if (!c || (c.status !== 'accepted' && c.requesterId !== me)) return;
    this.db.connections = this.db.connections.filter((x) => x !== c); this.db.notifications = this.db.notifications.filter((n) => !(n.kind === 'connect_request' && ((n.userId === id && n.actorId === me) || (n.userId === me && n.actorId === id))));
    this.db.follows = this.db.follows.filter((f) => !(f.targetType === 'user' && ((f.followerId === me && f.targetId === id) || (f.followerId === id && f.targetId === me)))); }); }
  newMembers(me, limit = 10) { return this._io(() => { const p = this._p(me); if (!p) return []; const blk = this._blk(me);
    return this.db.profiles.filter((x) => x.id !== me && x.kind === 'worker' && !this._pair(me, x.id) && !blk.has(x.id)).slice(-4).map((x, i) => ({ user: this._lite(x.id), joinedAt: new Date(Date.now() - (i * 1.4 + 0.3) * 864e5).toISOString(), sameTown: !!x.city && x.city === p.city, near: false, sameTrade: !!x.trade && x.trade === p.trade })).slice(0, limit); }); }
  peopleNearMe(me, limit = 8) { return this.peopleYouMayKnow(me, limit); }
  getStarted() { return Promise.resolve({ eligible: false }); }
  onboardingMark() { return Promise.resolve({ eligible: false }); }
  submitFeedback() { return Promise.resolve(true); }
  adminFeedback() { return Promise.resolve({ total: 0, d7: 0, p7: 0, rows: [] }); }
  betaStatus() { return this._io(() => ({ beta: true, realWorkers: this.db.profiles.filter((x) => x.kind === 'worker').length, threshold: 500 })); }
  everyoneOnKallus(me, limit = 200) { return this._io(() => { const p = this._p(me); if (!p) return []; const blk = this._blk(me);
    return this.db.profiles.filter((x) => x.id !== me && ['worker', 'employer'].includes(x.kind) && !blk.has(x.id)).map((x) => ({ user: this._lite(x.id), sameTown: !!x.city && x.city === p.city, near: false, sameTrade: !!x.trade && x.trade === p.trade, joinedAt: x.createdAt || null }))
      .sort((a, b) => (b.sameTown - a.sameTown) || (b.sameTrade - a.sameTrade)).slice(0, limit); }); }
  getNewMemberAlerts() { try { return localStorage.getItem('kallus.demo.nmAlerts') !== '0'; } catch { return true; } }
  setNewMemberAlerts(me, on) { try { localStorage.setItem('kallus.demo.nmAlerts', on ? '1' : '0'); } catch {} return !!on; }
  peopleYouMayKnow(me, limit = 12) { return this._io(() => { const p = this._p(me); if (!p) return [];
    const myCrews = new Set(this.db.crewMembers.filter((m) => m.userId === me).map((m) => m.crewId)), mine = new Set(this._connIds(me)), blk = this._blk(me);
    return this.db.profiles.filter((x) => x.id !== me && !this._pair(me, x.id) && !blk.has(x.id)).map((x) => ({ user: this._lite(x.id),
      sharedCrews: this.db.crewMembers.filter((m) => m.userId === x.id && myCrews.has(m.crewId)).length, sameTrade: !!x.trade && x.trade === p.trade,
      sameTown: !!x.city && x.city === p.city && (x.region || '') === (p.region || ''), mutual: this._connIds(x.id).filter((y) => mine.has(y)).length }))
      .filter((x) => x.sharedCrews || x.sameTrade || x.sameTown || x.mutual)
      .sort((a, b) => b.sharedCrews - a.sharedCrews || b.sameTrade - a.sameTrade || b.sameTown - a.sameTown || b.mutual - a.mutual || b.user.badge.verified - a.user.badge.verified).slice(0, limit); }); }
  blockUser(me, id, block = true) { return this._io(() => { if (me === id) throw new Error('You can’t block yourself'); this.db.blocks ||= [];
    if (!block) { this.db.blocks = this.db.blocks.filter((b) => !(b.blockerId === me && b.blockedId === id)); return; }
    if (!this.db.blocks.some((b) => b.blockerId === me && b.blockedId === id)) this.db.blocks.push({ blockerId: me, blockedId: id, createdAt: new Date().toISOString() });
    this.db.connections = this.db.connections.filter((c) => c !== this._pair(me, id));
    this.db.follows = this.db.follows.filter((f) => !(f.targetType === 'user' && ((f.followerId === me && f.targetId === id) || (f.followerId === id && f.targetId === me))));
    this.db.notifications = this.db.notifications.filter((n) => !((n.userId === me && n.actorId === id) || (n.userId === id && n.actorId === me))); }); }
  listBlocks(me) { return this._io(() => (this.db.blocks || []).filter((b) => b.blockerId === me).map((b) => b.blockedId)); }
  reportUser(me, id, { reason, note }) { return this._io(() => { if (!REPORT_REASONS[reason]) throw new Error('Choose a reason'); this.db.userReports ||= [];
    if (this.db.userReports.some((r) => r.reporterId === me && r.reportedId === id)) throw new Error('You already reported this person');
    this.db.userReports.push({ id: uid('ur'), reporterId: me, reportedId: id, reason, note: (note || '').slice(0, 500), createdAt: new Date().toISOString() }); return {}; }); }
  _ownerOf(c) { return c.postId ? this.db.posts.find((p) => p.id === c.postId)?.authorId : this.db.workEntries.find((w) => w.id === c.workEntryId)?.workerId; }
  listComments(target, viewerId) { return this._io(() => { const t = typeof target === 'string' ? { postId: target } : target, blk = this._blk(viewerId);
    return this.db.comments.filter((c) => (t.workEntryId ? c.workEntryId === t.workEntryId : c.postId === t.postId) && !blk.has(c.authorId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((c) => { const likes = (this.db.commentLikes || []).filter((l) => l.commentId === c.id); return { ...c, parentId: c.parentId || null, author: this._lite(c.authorId), likeCount: likes.length, liked: likes.some((l) => l.userId === viewerId) }; }); }); }
  addComment(postId, authorId, body, { parentId = null, workEntryId = null } = {}) { return this._io(() => {
    const t = (body || '').trim(); if (!t) throw new Error('Write something first'); if (t.length > 1000) throw new Error('Keep comments under 1,000 characters');
    if (crewTextBlocked(t)) throw new Error('Please keep comments friendly. That wording isn’t allowed on Kallus.');
    const c = { id: uid('cm'), postId: workEntryId ? null : postId, workEntryId: workEntryId || null, parentId: null, authorId, body: t, createdAt: new Date().toISOString() };
    const owner = this._ownerOf(c); if (!owner) throw new Error('That post is no longer available'); if (this._blk(authorId).has(owner)) throw new Error('You can’t comment here');
    let par = null; if (parentId) { par = this.db.comments.find((x) => x.id === parentId); if (!par) throw new Error('That comment was deleted'); c.parentId = par.parentId || par.id; par = this.db.comments.find((x) => x.id === c.parentId); if (this._blk(authorId).has(par.authorId)) throw new Error('You can’t reply to this person'); }
    this.db.comments.push(c);
    const ref = { postId: c.postId, workEntryId: c.workEntryId, commentId: c.id, snippet: t };
    if (par) this._notify(par.authorId, authorId, 'reply', ref); if (owner !== par?.authorId) this._notify(owner, authorId, 'comment', ref);
    return { ...c, author: this._lite(authorId), likeCount: 0, liked: false }; }); }
  deleteComment(id, userId) { return this._io(() => { const c = this.db.comments.find((x) => x.id === id); if (!c) return;
    if (c.authorId !== userId && this._ownerOf(c) !== userId) throw new Error('You can only delete your own comments, or comments on your post');
    const gone = new Set([id, ...this.db.comments.filter((x) => x.parentId === id).map((x) => x.id)]);
    this.db.comments = this.db.comments.filter((x) => !gone.has(x.id)); this.db.commentLikes = (this.db.commentLikes || []).filter((l) => !gone.has(l.commentId)); this.db.notifications = this.db.notifications.filter((n) => !gone.has(n.commentId)); }); }
  toggleCommentLike(id, userId) { return this._io(() => { const c = this.db.comments.find((x) => x.id === id); if (!c) throw new Error('That comment was deleted'); this.db.commentLikes ||= [];
    const i = this.db.commentLikes.findIndex((l) => l.commentId === id && l.userId === userId);
    if (i >= 0) { this.db.commentLikes.splice(i, 1); this.db.notifications = this.db.notifications.filter((n) => !(n.kind === 'comment_like' && n.actorId === userId && n.commentId === id && !n.readAt)); return { liked: false }; }
    this.db.commentLikes.push({ commentId: id, userId, createdAt: new Date().toISOString() }); this._notify(c.authorId, userId, 'comment_like', { postId: c.postId, workEntryId: c.workEntryId, commentId: id, snippet: c.body }); return { liked: true }; }); }
  _notif(n) { const post = n.postId && this.db.posts.find((p) => p.id === n.postId), w = n.workEntryId && this.db.workEntries.find((x) => x.id === n.workEntryId), crew = n.crewId && this.db.crews.find((c) => c.id === n.crewId);
    return { ...n, actor: n.actorId ? this._lite(n.actorId) : null, thumb: post?.photos?.[0] || w?.photos?.[0] || null, crew: crew ? { id: crew.id, name: crew.name, slug: crew.slug } : null }; }
  listNotifications(me) { return this._io(() => { this._tick(); return (this.db.notifications || []).filter((n) => n.userId === me).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 60).map((n) => this._notif(n)); }); }
  markNotificationsRead(me, ids = null) { return this._io(() => { const now = new Date().toISOString(); for (const n of this.db.notifications || []) if (n.userId === me && !n.readAt && (!ids || ids.includes(n.id))) n.readAt = now; }); }
  subscribeNotifications() { return null; }
  // ---- search (migration 011 §6–7): people, projects, places, place page ----
  _hay(...parts) { return parts.flat().filter(Boolean).join(' ').toLowerCase(); }
  _match(hay, q) { const ws = String(q || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 6); return ws.every((w) => hay.split(/[^\p{L}\p{N}]+/u).some((h) => h.startsWith(w) || (w.length > 3 && h.startsWith(w.slice(0, -2))))); }
  _tradeWords(t) { return t ? `${t} ${TRADES[t] || ''} ${({ electrical: 'electrician wiring', plumbing: 'plumber', carpentry: 'carpenter framer', concrete: 'finisher', welding: 'welder', roofing: 'roofer', hvac: 'heating heat pump', masonry: 'mason', heavy_equipment: 'operator', timber_frame: 'framing joinery' })[t] || ''}` : ''; }
  searchPeople(me, { q = '', trade = '', town = '', status = '', limit = 30 } = {}) { return this._io(() => {
    const blk = this._blk(me), mine = new Set(this._connIds(me)), myCrews = new Set(this.db.crewMembers.filter((m) => m.userId === me).map((m) => m.crewId)), qq = q.replace(/^@/, '').trim();
    return this.db.profiles.map((p, i) => ({ p, i })).filter(({ p }) => p.id !== me && !blk.has(p.id) && (!status || (status === 'hiring' ? p.hiring : p.workStatus === status)) && (!trade || p.trade === trade) && (!town || (p.city || '').toLowerCase() === town.toLowerCase()))
      .map(({ p, i }) => { const crews = this.db.crewMembers.filter((m) => m.userId === p.id).map((m) => this.db.crews.find((c) => c.id === m.crewId)).filter(Boolean);
        const crewName = qq ? crews.find((c) => this._match(c.name.toLowerCase(), qq))?.name || null : null;
        return { p, i, crewName, hit: !qq || this._match(this._hay(p.displayName, p.handle, p.title, this._tradeWords(p.trade), p.city, p.region), qq) || !!crewName }; })
      .filter((x) => x.hit)
      .sort((a, b) => (qq ? (b.p.displayName.toLowerCase().startsWith(qq.toLowerCase()) - a.p.displayName.toLowerCase().startsWith(qq.toLowerCase())) : 0) || (qq ? 0 : b.i - a.i) || a.p.displayName.localeCompare(b.p.displayName))
      .slice(0, Math.min(limit, 30)).map(({ p, i, crewName }) => ({ user: this._lite(p.id), mutual: this._connIds(p.id).filter((x) => mine.has(x)).length,
        sharedCrews: this.db.crewMembers.filter((m) => m.userId === p.id && myCrews.has(m.crewId)).length, crewName, isNew: i >= this.db.profiles.length - 3 })); }); }
  peopleTowns() { return this._io(() => { const m = new Map(); for (const p of this.db.profiles) if (p.city) { const k = p.city.toLowerCase(); const o = m.get(k) || { city: p.city, region: p.region, people: 0 }; o.people++; m.set(k, o); }
    return [...m.values()].sort((a, b) => b.people - a.people || a.city.localeCompare(b.city)).slice(0, 12); }); }
  searchProjects(me, { q = '', trade = '', town = '', limit = 30 } = {}) { return this._io(() => {
    const blk = this._blk(me), linked = new Set(this.db.workEntries.map((w) => w.postId).filter(Boolean));
    const rows = [
      ...this.db.workEntries.filter((w) => w.photos?.length && !blk.has(w.workerId)).map((w) => ({ kind: 'work', id: w.id, body: w.description, photo: w.photos[0], trade: w.trade, town: w.town, region: w.region, createdAt: w.createdAt || w.workDate, postId: w.postId, authorId: w.workerId, hay: this._hay(w.description, w.tags, this._tradeWords(w.trade), w.town, w.region) })),
      ...this.db.posts.filter((p) => !p.hidden && p.photos?.length && !linked.has(p.id) && !blk.has(p.authorId)).map((p) => ({ kind: 'post', id: p.id, body: p.body, photo: p.photos[0], trade: p.trade, town: p.city, region: p.region, createdAt: p.createdAt, postId: p.id, authorId: p.authorId, hay: this._hay(p.body, p.tags, this._tradeWords(p.trade), p.city, p.region) })),
    ];
    return rows.filter((r) => (!trade || r.trade === trade) && (!town || (r.town || '').toLowerCase() === town.toLowerCase()) && (!q.trim() || this._match(r.hay, q)))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, Math.min(limit, 40))
      .map(({ hay, authorId, ...r }) => ({ ...r, author: this._lite(authorId) })); }); }
  searchPlaces(me, q = '', limit = 12) { return this._io(() => {
    const blk = this._blk(me), m = new Map(), add = (city, region, k) => { if (!city) return; const key = `${city.toLowerCase()}|${(region || '').toLowerCase()}`; const o = m.get(key) || { city, region: region || '', people: 0, jobs: 0, work: 0 }; o[k]++; m.set(key, o); };
    for (const p of this.db.profiles) if (!blk.has(p.id)) add(p.city, p.region, 'people');
    for (const j of this.db.jobs) if (j.status === 'open') add(j.city, j.region, 'jobs');
    for (const w of this.db.workEntries) if (!blk.has(w.workerId)) add(w.town, w.region, 'work');
    const qq = q.trim().toLowerCase();
    return [...m.values()].filter((o) => !qq || o.city.toLowerCase().startsWith(qq) || o.city.toLowerCase().includes(' ' + qq) || o.region.toLowerCase() === qq)
      .sort((a, b) => (qq ? b.city.toLowerCase().startsWith(qq) - a.city.toLowerCase().startsWith(qq) : 0) || (b.people + b.jobs + b.work) - (a.people + a.jobs + a.work) || a.city.localeCompare(b.city)).slice(0, Math.min(limit, 20)); }); }
  placeSummary(me, city, region = '') { return this._io(() => {
    const c = String(city || '').trim().toLowerCase(), r = String(region || '').trim().toLowerCase(), blk = this._blk(me);
    const inTown = (x, reg) => (x || '').trim().toLowerCase() === c && (!r || (reg || '').toLowerCase() === r);
    const people = this.db.profiles.filter((p) => inTown(p.city, p.region) && !blk.has(p.id));
    const ids = new Set(people.map((p) => p.id));
    const crews = this.db.crews.map((k) => ({ ...k, memberCount: this.db.crewMembers.filter((m) => m.crewId === k.id).length, localMembers: this.db.crewMembers.filter((m) => m.crewId === k.id && ids.has(m.userId)).length }))
      .filter((k) => k.localMembers > 0 || (k.region || '').toLowerCase().startsWith(c)).sort((a, b) => b.localMembers - a.localMembers).slice(0, 12);
    const work = this.db.workEntries.filter((w) => inTown(w.town, w.region) && w.photos?.length && !blk.has(w.workerId)).sort((a, b) => String(b.workDate).localeCompare(String(a.workDate))).slice(0, 18).map((w) => ({ ...w, worker: this._lite(w.workerId) }));
    const jobs = this.db.jobs.filter((j) => j.status === 'open' && inTown(j.city, j.region)).slice(0, 12).map((j) => ({ ...j, employer: this.db.employers.find((e) => e.id === j.employerId) }));
    const name = people[0]?.city || jobs[0]?.city || work[0]?.town || city;
    return { city: name, region: region || people[0]?.region || jobs[0]?.region || work[0]?.region || '', people: people.slice(0, 30).map((p) => this._lite(p.id)), crews, work, jobs }; }); }

  // ---- passport work (Supabase: table work_entries, migration 010) ----
  _work(w) { const c = w.crewId && this.db.crews.find((x) => x.id === w.crewId); return { ...w, crew: c ? { id: c.id, name: c.name, icon: c.icon, color: c.color } : null, vouched: !!w.vouchedById, company: this._wco(w) }; }
  _wco(w) { const k = w.company; if (!k?.name) return null; const e = k.id && this.db.employers.find((x) => x.id === k.id); return { id: e ? e.id : null, name: e ? e.name : k.name, ownerId: e ? this._coOwner(e.id) : null, status: e ? k.status || null : null, confirmedAt: k.confirmedAt || null }; }
  _coOwner(id) { return (this.db.employerMembers || []).find((m) => m.employerId === id && m.role === 'owner')?.userId || null; }
  _coApprovers(id, workerId) { return (this.db.employerMembers || []).filter((m) => m.employerId === id && ['owner', 'admin'].includes(m.role) && m.userId !== workerId && !this._blk(workerId).has(m.userId)).map((m) => m.userId); }
  searchCompanies(me, q) { return this._io(() => { const qq = String(q || '').trim().toLowerCase(); if (!qq) return []; const blk = this._blk(me);
    return this.db.employers.filter((e) => e.name.toLowerCase().includes(qq) && !(this.db.employerMembers || []).some((m) => m.employerId === e.id && blk.has(m.userId)))
      .sort((a, b) => b.name.toLowerCase().startsWith(qq) - a.name.toLowerCase().startsWith(qq) || a.name.length - b.name.length).slice(0, 8)
      .map((e) => { const o = this._coOwner(e.id), p = o && this._p(o); return { id: e.id, name: e.name, city: e.city, region: e.region, color: e.color, ownerId: o, ownerKind: p?.kind || null, avatarUrl: p?.avatarUrl || null }; }); }); }
  setWorkCompany(id, me, { companyId = null, name = null } = {}) { return this._io(() => {
    const w = this.db.workEntries.find((x) => x.id === id); if (!w || w.workerId !== me) throw new Error('Only you can tag your own work');
    const clear = () => { this.db.notifications = (this.db.notifications || []).filter((n) => !(['company_confirm', 'company_confirmed'].includes(n.kind) && n.workEntryId === id)); };
    if (companyId) { const e = this.db.employers.find((x) => x.id === companyId); if (!e) throw new Error('That company isn’t on Kallus');
      if (w.company?.id === e.id) return { status: w.company.status || null, company_id: e.id, company_name: e.name };
      clear(); const ap = (w.declined || []).includes(e.id) ? null : this._coApprovers(e.id, me);
      if (!ap) { w.company = { id: null, name: e.name, status: null }; return { status: null, company_id: null, company_name: e.name }; }
      w.company = { id: e.id, name: e.name, status: ap.length ? 'pending' : null, taggedAt: new Date().toISOString() };
      for (const a of ap) this._notify(a, me, 'company_confirm', { workEntryId: id, snippet: e.name });
      return { status: w.company.status, company_id: e.id, company_name: e.name }; }
    const nm = String(name || '').trim().replace(/\s+/g, ' '); clear();
    if (!nm) { w.company = null; return { status: null, company_id: null, company_name: null }; }
    if (nm.length < 2 || nm.length > 120) throw new Error('Company name should be 2 to 120 characters');
    w.company = { id: null, name: nm, status: null }; return { status: null, company_id: null, company_name: nm }; }); }
  respondWorkCompany(id, me, confirm) { return this._io(() => {
    const w = this.db.workEntries.find((x) => x.id === id); const k = w?.company;
    if (!k?.id || w.workerId === me || !(this.db.employerMembers || []).some((m) => m.employerId === k.id && m.userId === me && ['owner', 'admin'].includes(m.role))) throw new Error('Only the company’s owner can answer this');
    this.db.notifications = (this.db.notifications || []).filter((n) => !(n.kind === 'company_confirm' && n.workEntryId === id));
    if (confirm) { if (k.status !== 'confirmed') { Object.assign(k, { status: 'confirmed', confirmedAt: new Date().toISOString() }); this._notify(w.workerId, me, 'company_confirmed', { workEntryId: id, snippet: k.name, actorName: k.name }); } return { status: 'confirmed' }; }
    (w.declined ||= []).push(k.id); w.company = { id: null, name: k.name, status: null }; return { status: 'declined' }; }); }
  companyRequests(me) { return this._io(() => { const mine = new Set((this.db.employerMembers || []).filter((m) => m.userId === me && ['owner', 'admin'].includes(m.role)).map((m) => m.employerId));
    return this.db.workEntries.filter((w) => w.company?.id && mine.has(w.company.id) && w.company.status === 'pending' && w.workerId !== me && !this._blk(me).has(w.workerId))
      .map((w) => ({ id: w.id, description: w.description, photos: w.photos, workDate: w.workDate, town: w.town, region: w.region, trade: w.trade, taggedAt: w.company.taggedAt || w.createdAt, company: { id: w.company.id, name: this.db.employers.find((e) => e.id === w.company.id)?.name || w.company.name }, worker: this._lite(w.workerId) })); }); }
  listWorkEntries(workerId) { return this._io(() => this.db.workEntries.filter((w) => w.workerId === workerId).sort((a, b) => b.workDate.localeCompare(a.workDate) || b.createdAt.localeCompare(a.createdAt)).map((w) => this._work(w))); }
  addWorkEntry(workerId, d) {
    return this._io(() => {
      const v = Domain.workInput(d); const a = this._p(workerId);
      const now = new Date().toISOString(); let postId = null;
      if (d.alsoPost) { const p = { id: uid('p'), authorId: workerId, category: d.postCategory || 'work', tags: Domain.hashTags(v.tags), body: d.postBody ?? v.description, photos: v.photos.slice(0, 4), trade: a.trade, city: a.city, region: a.region, lat: a.lat, lng: a.lng, crewId: v.crewId, hourEntryId: null, createdAt: now, hidden: false, video: d.video ? { url: d.video.url, duration: d.video.duration } : null }; this.db.posts.push(p); postId = p.id; }
      const w = { id: uid('we'), workerId, ...v, video: d.video ? { url: d.video.url, duration: d.video.duration } : null, postId, vouchedById: null, vouchedName: null, vouchNote: null, vouchedAt: null, createdAt: now };
      this.db.workEntries.push(w); return this._work(w);
    });
  }
  deleteWorkEntry(id, workerId) { return this._io(() => { const w = this.db.workEntries.find((x) => x.id === id); if (!w || w.workerId !== workerId) throw new Error('Only the owner can delete this'); this.db.workEntries = this.db.workEntries.filter((x) => x.id !== id); }); }
  vouchWorkEntry(id, viewerId, { note, withdraw } = {}) {
    return this._io(() => {
      const w = this.db.workEntries.find((x) => x.id === id); if (!w) throw new Error('That work entry is gone');
      if (w.workerId === viewerId) throw new Error('You can’t vouch for your own work');
      if (withdraw) { if (w.vouchedById !== viewerId) throw new Error('Only the person who vouched can take it back'); Object.assign(w, { vouchedById: null, vouchedName: null, vouchNote: null, vouchedAt: null }); this.db.notifications = (this.db.notifications || []).filter((n) => !(n.kind === 'vouch' && n.workEntryId === w.id && n.actorId === viewerId)); return { vouched: false }; }
      if (w.vouchedById && w.vouchedById !== viewerId) throw new Error('Someone already vouched for this work');
      Object.assign(w, { vouchedById: viewerId, vouchedName: this._p(viewerId)?.displayName || 'A Kallus member', vouchNote: (note || '').trim().slice(0, 200) || null, vouchedAt: new Date().toISOString() }); this._notify(w.workerId, viewerId, 'vouch', { workEntryId: w.id, snippet: w.vouchNote || w.description }); return { vouched: true };
    });
  }

  // ---- passport ----
  listEngagements(workerId) { return this._io(() => this.db.engagements.filter((g) => g.workerId === workerId).sort((a, b) => b.startedOn.localeCompare(a.startedOn))); }
  listHourEntries(workerId) { return this._io(() => this.db.hourEntries.filter((e) => e.workerId === workerId).sort((a, b) => b.workDate.localeCompare(a.workDate))); }
  logHours(workerId, d) {
    return this._io(() => {
      const hours = Number(d.hours);
      if (!(hours > 0 && hours <= 16)) throw new Error('Hours must be between 0.5 and 16 for a single day');
      if (!d.foremanName?.trim()) throw new Error('Who can confirm this? Add your foreman’s name');
      if (!d.workDate || d.workDate > isoDate(0)) throw new Error('Pick a work date (today or earlier)');
      let eg = d.engagementId && this.db.engagements.find((g) => g.id === d.engagementId && g.workerId === workerId);
      if (!eg) { if (!d.employerName?.trim()) throw new Error('Add the employer'); eg = { id: uid('eg'), workerId, employerName: d.employerName.trim(), employerId: null, role: d.role?.trim() || this._p(workerId).title, city: d.city || this._p(workerId).city, region: 'MT', startedOn: d.workDate, endedOn: null, priorReportedHours: 0 }; this.db.engagements.push(eg); }
      const e = { id: uid('he'), workerId, engagementId: eg.id, workDate: d.workDate, hours, description: (d.description || '').trim(), jobsite: d.jobsite?.trim() || null, foremanName: d.foremanName.trim(), foremanContact: d.foremanContact?.trim() || null, photos: d.photos || [], status: 'pending', token: token(16), tokenExpiresAt: new Date(Date.now() + CONFIG.confirmLinkDays * DAY).toISOString(), confirmedByName: null, confirmedAt: null, foremanNote: null, createdAt: new Date().toISOString() };
      this.db.hourEntries.push(e); return e;
    });
  }
  resendConfirm(entryId, workerId) { return this._io(() => { const e = this.db.hourEntries.find((x) => x.id === entryId && x.workerId === workerId); if (!e || e.status === 'confirmed') throw new Error('Nothing to resend'); e.token = token(16); e.tokenExpiresAt = new Date(Date.now() + CONFIG.confirmLinkDays * DAY).toISOString(); e.status = 'pending'; return e; }); }
  /** Public — no account. Supabase: rpc('get_confirm_request', { p_token }) granted to anon. */
  getConfirmRequest(tok) {
    return this._io(() => {
      const e = this.db.hourEntries.find((x) => x.token === tok);
      if (!e) return { state: 'invalid' };
      const w = this._p(e.workerId), eg = this.db.engagements.find((g) => g.id === e.engagementId);
      const expired = new Date(e.tokenExpiresAt) < new Date() && e.status === 'pending';
      return { state: expired ? 'expired' : e.status, workerName: w.displayName, workerTitle: w.title, workerColor: w.color, workerAvatar: w.avatarUrl || null, employerName: eg?.employerName, role: eg?.role, workDate: e.workDate, hours: e.hours, description: e.description, jobsite: e.jobsite, foremanName: e.foremanName, photos: e.photos, confirmedByName: e.confirmedByName, confirmedAt: e.confirmedAt, foremanNote: e.foremanNote };
    });
  }
  /** Public — no account. Supabase: rpc('respond_to_confirm', {...}) granted to anon; single use. */
  respondToConfirm(tok, { decision, name, note }) {
    return this._io(() => {
      const e = this.db.hourEntries.find((x) => x.token === tok);
      if (!e) throw new Error('This link is not valid');
      if (e.status !== 'pending') throw new Error('This request was already answered');
      if (new Date(e.tokenExpiresAt) < new Date()) throw new Error('This link has expired — ask for a new one');
      if (!name?.trim()) throw new Error('Type your name to sign');
      if (decision === 'confirm') { e.status = 'confirmed'; e.confirmedByName = name.trim(); e.confirmedAt = new Date().toISOString(); e.foremanNote = note?.trim() || null; this._notify(e.workerId, null, 'vouch', { actorName: e.confirmedByName, snippet: `${fmtH(e.hours)} hrs on ${fmtDate(e.workDate, { month: 'short', day: 'numeric' })}` }); }
      else if (decision === 'dispute') { if (!note?.trim()) throw new Error('Tell the worker what’s off'); e.status = 'disputed'; e.confirmedByName = name.trim(); e.foremanNote = note.trim(); e.confirmedAt = new Date().toISOString(); }
      else throw new Error('Unknown decision');
      return { state: e.status };
    });
  }
  listCredentials(workerId) { return this._io(() => this.db.credentials.filter((c) => c.workerId === workerId)); }
  addCredential(workerId, c) { return this._io(() => { if (!c.name?.trim() || !c.issuer?.trim()) throw new Error('Name and issuer are required'); if (c.expiresOn && c.issuedOn && c.expiresOn <= c.issuedOn) throw new Error('Expiry must be after the issue date'); const x = { id: uid('cr'), workerId, name: c.name.trim(), kind: c.kind || 'certification', issuer: c.issuer.trim(), number: c.number?.trim() || null, region: 'MT', issuedOn: c.issuedOn || null, expiresOn: c.expiresOn || null, fileName: c.fileName || null, reminderDays: Number(c.reminderDays) || 0, createdAt: new Date().toISOString() }; this.db.credentials.push(x); return x; }); }
  updateCredential(workerId, id, c) { return this._io(() => { const x = this.db.credentials.find((k) => k.id === id && k.workerId === workerId); if (!x) throw new Error('That credential is gone'); if (!c.name?.trim() || !c.issuer?.trim()) throw new Error('Name and issuer are required'); if (c.expiresOn && c.issuedOn && c.expiresOn <= c.issuedOn) throw new Error('Expiry must be after the issue date'); Object.assign(x, { name: c.name.trim(), kind: c.kind || x.kind, issuer: c.issuer.trim(), number: c.number?.trim() || null, issuedOn: c.issuedOn || null, expiresOn: c.expiresOn || null, reminderDays: Number(c.reminderDays) || 0, ...(c.fileName ? { fileName: c.fileName } : {}) }); return x; }); }
  removeCredential(id, workerId) { return this._io(() => { this.db.credentials = this.db.credentials.filter((c) => !(c.id === id && c.workerId === workerId)); }); }
  /** Another member's licenses & certs: public fields only (never the number, document or dates). Server twin: rpc('profile_credentials'). */
  profileCredentials(viewerId, userId) { return this._io(() => { const own = viewerId === userId, p = this._p(userId);
    if (!own && (!p || p.kind !== 'worker' || this._blk(viewerId).has(userId))) return { private: false, items: [] };
    if (!own && (this.db.visibility[userId] || {}).credentials === false) return { private: true, items: [] };
    const exp = (c) => !!c.expiresOn && daysUntil(c.expiresOn) < 0;
    return { private: false, items: this.db.credentials.filter((c) => c.workerId === userId).map((c) => ({ name: c.name, kind: c.kind || 'license', issuer: c.issuer, region: c.region || null, expiresOn: c.expiresOn || null }))
      .sort((a, b) => (exp(a) - exp(b)) || a.name.localeCompare(b.name)) }; }); }
  /** A member's connections as another member sees them (mutual first). Server twin: rpc('user_connections'). */
  userConnections(viewerId, userId, { limit = 100, offset = 0 } = {}) { return this._io(() => { this._tick(); const own = viewerId === userId, blk = this._blk(viewerId);
    if (!own && (!this._p(userId) || blk.has(userId))) return { private: false, total: 0, people: [] };
    const hide = !own && (this.db.visibility[userId] || {}).connections === false, mine = new Set(this._connIds(viewerId));
    const all = this._connIds(userId).filter((id) => !blk.has(id)).map((id) => ({ user: { ...this._lite(id), region: this._p(id)?.region || '' }, mutual: mine.has(id), status: id === viewerId ? 'self' : this._status(viewerId, id) })).filter((x) => x.user.id)
      .sort((a, b) => (b.mutual - a.mutual) || ((a.status === 'self') - (b.status === 'self')) || a.user.displayName.localeCompare(b.user.displayName));
    return { private: hide, total: all.length, people: hide ? [] : all.slice(offset, offset + limit) }; }); }
  getVisibility(workerId) { return this._io(() => ({ connections: true, ...(this.db.visibility[workerId] || {}) })); }
  updateVisibility(workerId, field, visible) { return this._io(() => { (this.db.visibility[workerId] ||= {})[field] = !!visible; return this.db.visibility[workerId]; }); }
  listShareGrants(workerId) { return this._io(() => this.db.shareGrants.filter((g) => g.workerId === workerId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))); }
  createShareGrant(workerId, { label, fields, expiresInDays, purpose = 'manual' }) { return this._io(() => { if (!fields?.length) throw new Error('Turn on at least one section to share'); const g = { id: uid('sg'), workerId, token: token(12), label: label || 'Share link', fields, expiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * DAY).toISOString() : null, revokedAt: null, viewCount: 0, lastViewedAt: null, createdAt: new Date().toISOString(), purpose }; this.db.shareGrants.push(g); return g; }); }
  revokeShareGrant(id, workerId) { return this._io(() => { const g = this.db.shareGrants.find((x) => x.id === id && x.workerId === workerId); if (g) g.revokedAt = new Date().toISOString(); return g; }); }
  /** Public share view. Supabase: rpc('get_shared_passport', { p_token }) granted to anon. */
  getSharedPassport(tok) {
    return this._io(() => {
      const g = this.db.shareGrants.find((x) => x.token === tok);
      if (!g) return { state: 'invalid' };
      if (g.revokedAt) return { state: 'revoked' };
      if (g.expiresAt && new Date(g.expiresAt) < new Date()) return { state: 'expired' };
      g.viewCount++; g.lastViewedAt = new Date().toISOString();
      const p = this._profile(this._p(g.workerId)); const f = new Set(g.fields); const showWork = f.has('work') || f.has('profile');
      const work = showWork ? this.db.workEntries.filter((w) => w.workerId === g.workerId).sort((a, b) => b.workDate.localeCompare(a.workDate)).map((w) => { const x = this._work(w); return { id: x.id, description: x.description, trade: x.trade, town: x.town, region: x.region, workDate: x.workDate, tags: x.tags, photos: x.photos, crew: x.crew, vouched: x.vouched, vouchedName: x.vouchedName }; }) : null;
      return { state: 'ok', label: g.label, fields: g.fields, expiresAt: g.expiresAt,
        profile: showWork ? { displayName: p.displayName, title: p.title, trade: p.trade, city: p.city, region: p.region, color: p.color, avatarUrl: p.avatarUrl || null, identityVerified: p.identityVerified, memberSince: p.joinedAt, badge: { verified: p.badge.verified, criteria: [] } } : null,
        work: work ? { stats: Domain.portfolio(work, p.joinedAt), entries: work } : null,
        contact: f.has('contact') ? { email: p.email, phone: p.phone } : null,
        hours: f.has('confirmed_hours') ? p.stats : null,
        history: f.has('work_history') ? this.db.engagements.filter((x) => x.workerId === g.workerId).sort((a, b) => b.startedOn.localeCompare(a.startedOn)).map((x) => ({ ...x, confirmed: sum(this.db.hourEntries.filter((e) => e.engagementId === x.id && e.status === 'confirmed'), (e) => e.hours), logged: sum(this.db.hourEntries.filter((e) => e.engagementId === x.id), (e) => e.hours), foremen: [...new Set(this.db.hourEntries.filter((e) => e.engagementId === x.id && e.status === 'confirmed').map((e) => e.confirmedByName))] })) : null,
        credentials: f.has('credentials') ? this.db.credentials.filter((c) => c.workerId === g.workerId).map(({ name, issuer, number, expiresOn, kind }) => ({ name, issuer, number, expiresOn, kind })) : null };
    });
  }

  // ---- jobs (two-sided) ----
  listJobs(f = {}) {
    return this._io(() => this.db.jobs.filter((j) => j.status === 'open' || f.employerId === j.employerId)
      .filter((j) => (!f.employerId || j.employerId === f.employerId) && (!f.trade || f.trade === 'all' || j.trade === f.trade) && (!f.q || `${j.title} ${j.description}`.toLowerCase().includes(f.q.toLowerCase())) && (!f.near || !f.radius || nearEnough(f.near, j, f.radius)) && (!f.minPay || j.payMax >= Number(f.minPay)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((j) => ({ ...j, employer: this.db.employers.find((e) => e.id === j.employerId), applicantCount: this.db.applications.filter((a) => a.jobId === j.id).length })));
  }
  getJob(id) { return this._io(() => { const j = this.db.jobs.find((x) => x.id === id); if (!j) throw new Error('Job not found'); return { ...j, employer: this.db.employers.find((e) => e.id === j.employerId) }; }); }
  createJob(employerId, postedBy, d) {
    return this._io(() => {
      if (!this.db.employerMembers.some((m) => m.employerId === employerId && m.userId === postedBy)) throw new Error('Only company members can post jobs');
      if (this._p(postedBy)?.kind === 'worker' && !this._p(postedBy)?.hiring) throw new Error('Turn on Hiring in Edit profile to post jobs');
      if (!d.title?.trim()) throw new Error('Add a job title'); if (!tradeOk(d.trade)) throw new Error('Pick a trade'); if (!d.city) throw new Error('Pick a location');
      const payMin = Number(d.payMin), payMax = Number(d.payMax); if (!(payMin > 0 && payMax >= payMin)) throw new Error('Pay range: max must be ≥ min');
      const j = { id: uid('j'), employerId, postedBy, title: d.title.trim(), trade: d.trade, city: d.city, region: d.region || 'MT', country: d.country || '', lat: d.lat ?? null, lng: d.lng ?? null, payMin, payMax, payUnit: d.payUnit || 'hour', type: d.type || 'Full-time', startDate: d.startDate || isoDate(14), requirements: (d.requirements || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 8), minConfirmedHours: Number(d.minConfirmedHours) || 0, description: (d.description || '').trim(), createdAt: new Date().toISOString(), status: 'open' };
      this.db.jobs.push(j); return j;
    });
  }
  closeJob(jobId, userId) { return this._io(() => { const j = this.db.jobs.find((x) => x.id === jobId); if (!this.db.employerMembers.some((m) => m.employerId === j.employerId && m.userId === userId)) throw new Error('Not your listing'); j.status = j.status === 'open' ? 'closed' : 'open'; return j; }); }
  listApplications({ workerId, jobId }) {
    return this._io(() => this.db.applications.filter((a) => (!workerId || a.workerId === workerId) && (!jobId || a.jobId === jobId)).map((a) => ({ ...a, worker: this._lite(a.workerId), job: this.db.jobs.find((j) => j.id === a.jobId), grant: this.db.shareGrants.find((g) => g.id === a.shareGrantId) })));
  }
  /** One atomic step: scoped share grant + application. Supabase: rpc('apply_with_passport'). */
  applyWithPassport(workerId, jobId, { note, fields }) {
    return this._io(() => {
      if (this.db.applications.some((a) => a.workerId === workerId && a.jobId === jobId)) throw new Error('You already applied');
      if (!fields?.length) throw new Error('Share at least one Passport section');
      const job = this.db.jobs.find((j) => j.id === jobId), emp = this.db.employers.find((e) => e.id === job.employerId);
      const g = { id: uid('sg'), workerId, token: token(12), label: `${emp.name} — application`, fields, expiresAt: new Date(Date.now() + 60 * DAY).toISOString(), revokedAt: null, viewCount: 0, lastViewedAt: null, createdAt: new Date().toISOString(), purpose: 'application' };
      this.db.shareGrants.push(g);
      const a = { id: uid('ap'), jobId, workerId, shareGrantId: g.id, note: (note || '').trim().slice(0, 500), status: 'applied', createdAt: new Date().toISOString() };
      this.db.applications.push(a); return { application: a, grant: g };
    });
  }
  getSeeker(workerId) { return this._io(() => this.db.seekers.find((s) => s.workerId === workerId) || { workerId, open: false, availableFrom: isoDate(0), trades: [this._p(workerId).trade].filter(Boolean), travelRadiusMi: 50, note: '' }); }
  upsertSeeker(workerId, d) {
    return this._io(() => {
      const trades = (d.trades || []).filter((t) => tradeLabel(t)); if (d.open && !trades.length) throw new Error('Pick at least one trade');
      const r = Number(d.travelRadiusMi); if (!(r >= 0 && r <= 1000)) throw new Error('Travel radius must be 0–1000 mi');
      let s = this.db.seekers.find((x) => x.workerId === workerId); if (!s) { s = { workerId }; this.db.seekers.push(s); }
      Object.assign(s, { open: !!d.open, availableFrom: d.availableFrom || isoDate(0), trades, travelRadiusMi: r, note: (d.note || '').slice(0, 280), updatedAt: new Date().toISOString() }); return s;
    });
  }
  /** Employer-only seeker directory (aggregates only — no raw passport). Supabase: rpc('search_seekers'). */
  listSeekers({ trade = 'all', near, radius = 0, minHours = 0, verifiedOnly = false, viewerId }) {
    return this._io(() => {
      if (!this.db.employerMembers.some((m) => m.userId === viewerId)) throw new Error('Seeker directory is for verified employers');
      return this.db.seekers.filter((s) => s.open).map((s) => ({ ...s, worker: this._profile(this._p(s.workerId)), distance: near && isFinite(miles(near, this._p(s.workerId))) ? Math.round(miles(near, this._p(s.workerId))) : null }))
        .filter((s) => (trade === 'all' || s.trades.includes(trade)) && (!radius || nearEnough(near, s.worker, radius)) && s.worker.stats.confirmedHours12m >= Number(minHours || 0) && (!verifiedOnly || s.worker.badge.verified))
        .map((s) => ({ ...s, reachedOut: this.db.reachOuts.find((r) => r.workerId === s.workerId && r.senderId === viewerId) || null }))
        .sort((a, b) => (b.worker.badge.verified - a.worker.badge.verified) || (b.worker.stats.confirmedHours12m - a.worker.stats.confirmedHours12m));
    });
  }
  reachOut(employerId, senderId, workerId, { message, jobId }) {
    return this._io(() => {
      if (!this.db.employerMembers.some((m) => m.employerId === employerId && m.userId === senderId)) throw new Error('Only company members can reach out');
      if (!this.db.seekers.some((s) => s.workerId === workerId && s.open)) throw new Error('This worker is no longer open to work');
      if (!message?.trim()) throw new Error('Write a short message');
      if (this.db.reachOuts.some((r) => r.workerId === workerId && r.senderId === senderId && r.status !== 'declined')) throw new Error('You already reached out');
      const r = { id: uid('ro'), employerId, senderId, workerId, jobId: jobId || null, message: message.trim().slice(0, 600), status: 'sent', createdAt: new Date().toISOString() }; this.db.reachOuts.push(r); return r;
    });
  }
  listReachOuts({ workerId, employerId }) { return this._io(() => this.db.reachOuts.filter((r) => (!workerId || r.workerId === workerId) && (!employerId || r.employerId === employerId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((r) => ({ ...r, employer: this.db.employers.find((e) => e.id === r.employerId), sender: this._lite(r.senderId), worker: this._lite(r.workerId), job: this.db.jobs.find((j) => j.id === r.jobId) || null }))); }
  respondReachOut(id, workerId, status) { return this._io(() => { const r = this.db.reachOuts.find((x) => x.id === id && x.workerId === workerId); if (!r) throw new Error('Not found'); if (!['interested', 'declined'].includes(status)) throw new Error('Bad status'); r.status = status; return r; }); }
}

/* SupabaseAdapter — swap-in. Exact table/column/RPC names from schema.sql. Photos go to Storage bucket 'post-photos'
   (public read) and 'passport-docs' (private); here `photos` holds storage paths. */
// v71: media goes through /api/m (private buckets, signed on the server); owners/admins swap in their own signed link (see the end of this file).
const MBASE = /^https?:\/\/(kallus\.app|127\.0\.0\.1|localhost)(:\d+)?$/.test(location.origin) ? '' : 'https://kallus.app';
const MSIG = new Map(); const msigGet = (k, path) => { const x = MSIG.get(k + '/' + path); return x && Date.now() - x.t < 3e6 ? x.u : ''; };
const mUrl = (k, path) => msigGet(k, path) || MBASE + '/api/m/' + k + '/' + path;
const pubUrl = (path) => (path ? (/^(https?:|data:|blob:|\/)/.test(path) ? path : mUrl('p', path)) : null);
const pubClip = (path) => (path ? { url: mUrl('c', path), path } : null);
const pubPhoto = (path) => ({ type: 'upload', src: mUrl('p', path), alt: 'Work photo' });
const CREW_COLS = 'id, name, emoji, kind, trade, description, created_at, slug, icon, color, sort_order, is_system, region, member_count, crew_only, crew_type, is_school_cohort, school_name, program, cohort_term, instructor_name, school_verified, public_roster, avatar_url, card_url';
const WORK_COLS = 'id, worker_id, description, trade, town, region, work_date, tags, photo_paths, crew_id, post_id, vouched_by, vouched_name, vouch_note, vouched_at, created_at, media_type, video_path, video_duration, company_id, company_name, company_status, company_confirmed_at, crew:crews(id, name, icon, color), company:employers(id, name, created_by)';
const Row = {
  lite: (r) => r && ({ id: r.id, kind: r.kind, displayName: r.display_name, handle: r.handle, title: r.title, trade: r.trade, city: r.city, color: r.color, avatarUrl: pubUrl(r.avatar_url), employerId: r.employer_id ?? null, workStatus: r.work_status || null, businessName: r.business_name || null, hiring: !!r.hiring, badge: { verified: !!r.verified, identity: !!r.identity_verified } }),
  profile: (r) => ({ id: r.id, kind: r.kind, displayName: r.display_name, handle: r.handle, trade: r.trade, title: r.title, city: r.city, region: r.region, country: r.country || '', lat: r.lat, lng: r.lng, color: r.color, avatarUrl: pubUrl(r.avatar_url), bio: r.bio, passions: r.passions || [], identityVerified: r.identity_verified, employerId: r.employer_id, workStatus: r.work_status || null, businessName: r.business_name || null, hiring: !!r.hiring, joinedAt: r.created_at, onboardedAt: r.onboarded_at ?? null, handleChosen: r.handle_chosen ?? null,
    stats: r.stats && { confirmedHours12m: Number(r.stats.confirmed_hours_12m), confirmedHoursTotal: Number(r.stats.confirmed_hours_total), loggedHours: Number(r.stats.logged_hours), reportedHours: Number(r.stats.reported_hours), pendingHours: Number(r.stats.pending_hours), foremen12m: r.stats.foremen_12m, activeCreds: r.stats.active_creds, emailConfirmed: !!r.stats.email_confirmed, accountSignedEntries: Number(r.stats.account_signed_entries || 0), workEntries: Number(r.stats.work_entries || 0), workEntriesWithPhotos: Number(r.stats.work_entries_with_photos || 0), vouchedEntries: Number(r.stats.vouched_entries || 0) } }),
  /** v_post_cards row → domain post (fixes v2 gap: Crew mapper). */
  post: (r, likedIds = new Set(), reportedIds = new Set()) => ({ id: r.id, authorId: r.author_id, category: r.category, tags: r.tags || [], body: r.body, photos: (r.photo_paths || []).map((path) => ({ type: 'upload', src: mUrl('p', path) })), trade: r.trade, city: r.city, region: r.region, lat: r.lat, lng: r.lng, crewId: r.crew_id, hourEntryId: r.hour_entry_id, createdAt: r.created_at, hidden: r.hidden, video: r.video_path ? { ...pubClip(r.video_path), duration: Number(r.video_duration) || 0 } : null,
    author: { id: r.author_id, kind: 'worker', displayName: r.author_name, handle: r.author_handle, title: r.author_title, trade: r.trade, city: r.city, color: r.author_color, avatarUrl: pubUrl(r.author_avatar_url), badge: { verified: r.author_verified, identity: r.author_identity_verified } },
    crew: r.crew_id ? { id: r.crew_id, name: r.crew_name, emoji: r.crew_emoji } : null,
    likeCount: r.like_count, commentCount: r.comment_count, liked: likedIds.has(r.id), reportedByMe: reportedIds.has(r.id),
    hourEntry: r.hour_entry_hours ? { hours: Number(r.hour_entry_hours), status: 'confirmed', confirmedByName: r.hour_entry_confirmed_by, workDate: r.hour_entry_date } : null }),
  comment: (r) => ({ id: r.id, postId: r.post_id, workEntryId: r.work_entry_id || null, parentId: r.parent_id || null, authorId: r.author_id, body: r.body, createdAt: r.created_at, author: Row.lite(r.author) }),
  entry: (r) => ({ id: r.id, workerId: r.worker_id, engagementId: r.engagement_id, workDate: r.work_date, hours: Number(r.hours), description: r.description, jobsite: r.jobsite, foremanName: r.foreman_name, foremanContact: r.foreman_contact, photos: (r.photo_paths || []).map((p) => ({ type: 'upload', src: p })), status: r.status, token: r.confirm_token, tokenExpiresAt: r.token_expires_at, confirmedByName: r.confirmed_by_name, confirmedAt: r.confirmed_at, foremanNote: r.foreman_note, createdAt: r.created_at }),
  engagement: (r) => ({ id: r.id, workerId: r.worker_id, employerName: r.employer_name, employerId: r.employer_id, role: r.role, city: r.city, region: r.region, startedOn: r.started_on, endedOn: r.ended_on, priorReportedHours: Number(r.prior_reported_hours) }),
  credential: (r) => ({ id: r.id, workerId: r.worker_id, name: r.name, kind: r.kind, issuer: r.issuer, number: r.number, region: r.region, issuedOn: r.issued_on, expiresOn: r.expires_on, fileName: r.document_path?.split('/').pop() || null, documentPath: r.document_path || null, reminderDays: r.reminder_days, createdAt: r.created_at }),
  work: (r) => ({ id: r.id, workerId: r.worker_id, description: r.description, trade: r.trade, town: r.town, region: r.region, workDate: r.work_date, tags: r.tags || [], photos: (r.photo_paths || []).map(pubPhoto), crewId: r.crew_id, crew: r.crew || null, postId: r.post_id, vouched: !!r.vouched_by, vouchedById: r.vouched_by, vouchedName: r.vouched_name, vouchNote: r.vouch_note, vouchedAt: r.vouched_at, createdAt: r.created_at, video: r.video_path ? { ...pubClip(r.video_path), duration: Number(r.video_duration) || 0 } : null,
    company: r.company_name ? { id: r.company_id || null, name: r.company?.name || r.company_name, ownerId: r.company_id ? r.company?.created_by || null : null, status: r.company_id ? r.company_status || null : null, confirmedAt: r.company_confirmed_at || null } : null }),
  grant: (r) => ({ id: r.id, workerId: r.worker_id, token: r.token, label: r.label, fields: r.fields, expiresAt: r.expires_at, revokedAt: r.revoked_at, viewCount: r.view_count, lastViewedAt: r.last_viewed_at, createdAt: r.created_at, purpose: r.purpose }),
  job: (r) => ({ id: r.id, employerId: r.employer_id, postedBy: r.posted_by, title: r.title, trade: r.trade, city: r.city, region: r.region, country: r.country || '', lat: r.lat, lng: r.lng, payMin: Number(r.pay_min), payMax: Number(r.pay_max), payUnit: r.pay_unit, type: r.job_type, startDate: r.start_date, requirements: r.requirements || [], minConfirmedHours: r.min_confirmed_hours, description: r.description, createdAt: r.created_at, status: r.status, employer: r.employer && { id: r.employer.id, name: r.employer.name, verified: r.employer.verified, color: r.employer.color, city: r.employer.city }, applicantCount: r.applicants?.[0]?.count ?? 0 }),
  seeker: (r) => ({ workerId: r.worker_id, open: r.open, availableFrom: r.available_from, trades: r.trades, travelRadiusMi: r.travel_radius_mi, note: r.note, updatedAt: r.updated_at }),
};
class SupabaseAdapter {
  constructor(sb) { this.sb = sb; }
  name() { return 'SupabaseAdapter · live'; }
  // ---- auth (email + password, magic link). PKCE flow: links come back as ?code=… (safe with hash routing)
  async getSession() { const { data } = await this.sb.auth.getSession(); return data.session; }
  onAuth(cb) { this.sb.auth.onAuthStateChange((evt, session) => cb(evt, session)); }
  _redirect() { return location.origin + location.pathname; }
  async signUp({ email, password, displayName, kind, agreed }) { if (agreed !== true) throw new Error('Please confirm you’re 16 or older and agree to the Terms and Privacy Policy.'); const { data, error } = await this.sb.auth.signUp({ email, password, options: { emailRedirectTo: this._redirect(), data: { display_name: displayName, kind, age_confirmed: true, terms_version: TERMS_VERSION } } }); if (error) throw error; return { needsConfirm: !data.session }; }
  async signIn({ email, password }) { const { error } = await this.sb.auth.signInWithPassword({ email, password }); if (error) throw error; }
  async sendMagicLink(email) { const { error } = await this.sb.auth.signInWithOtp({ email, options: { emailRedirectTo: this._redirect(), shouldCreateUser: false } }); if (error) throw error; }
  // password reset (v50): email links to kallus.app/auth/confirm?type=recovery, which signs in and asks for a new password
  async sendReset(email) { const { error } = await this.sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/' }); if (error) throw error; }
  async setPassword(pw) { const { error } = await this.sb.auth.updateUser({ password: pw }); if (error) throw error; return true; }
  async signOut() { await this.sb.auth.signOut(); }
  async completeOnboarding(userId, d, { finish = true } = {}) {
    const row = { display_name: d.displayName, kind: d.kind, title: d.title || null, trade: d.kind === 'worker' ? d.trade || null : null, city: d.city, region: d.region, country: d.country || null, lat: d.lat ?? null, lng: d.lng ?? null, bio: d.bio || null,
      passions: String(d.passions || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 8) };
    if (finish) row.onboarded_at = new Date().toISOString();
    await this._q(this.sb.from('profiles').update(row).eq('id', userId));
    if (finish && d.phone) await this._q(this.sb.from('profile_contacts').update({ phone: d.phone }).eq('user_id', userId));
  }
  async createCompany({ name, city, region, country, lat, lng }) { return this._q(this.sb.rpc('create_company', { p_name: name, p_city: city || null, p_lat: lat ?? null, p_lng: lng ?? null, p_region: region || null, p_country: country || null })); }
  async joinCompany(code) { const row = await this._q(this.sb.rpc('join_company', { p_code: code })); if (!row) throw new Error('That company code isn’t valid'); return row; }
  async getCompanyCode(employerId) { const r = await this._q(this.sb.from('employer_invites').select('code').eq('employer_id', employerId).maybeSingle()); return r?.code || null; }
  async docUrl(path) { const { data, error } = await this.sb.storage.from('passport-docs').createSignedUrl(path, 300); if (error) throw error; return data.signedUrl; }
  async _q(p) { const { data, error } = await p; if (error) throw error; return data; }
  // profiles.verified is a computed column over the whole profiles row, which needs SELECT on every
  // column. Migration 004 withholds lat/lng/bio/etc., so embeds must not ask for it. Read the badge
  // from v_public_profiles instead and attach it to the embedded profile objects.
  async _addBadges(rows, keys) {
    const objs = rows.flatMap((r) => keys.map((k) => r[k]).filter(Boolean));
    const ids = [...new Set(objs.map((o) => o.id))];
    if (!ids.length) return rows;
    const badges = await this._q(this.sb.from('v_public_profiles').select('id, verified').in('id', ids));
    const by = new Map(badges.map((b) => [b.id, !!b.verified]));
    for (const o of objs) o.verified = by.get(o.id) ?? false;
    return rows;
  }
  async _myPostFlags(ids, viewerId) { if (!ids.length) return [new Set(), new Set()]; const [l, r] = await Promise.all([this._q(this.sb.from('post_likes').select('post_id').eq('user_id', viewerId).in('post_id', ids)), this._q(this.sb.from('post_reports').select('post_id').eq('reporter_id', viewerId).in('post_id', ids))]); return [new Set(l.map((x) => x.post_id)), new Set(r.map((x) => x.post_id))]; }
  async listProfiles() { return (await this._q(this.sb.from('v_public_profiles').select(PUBLIC_PROFILE))).map((r) => ({ ...Row.profile(r), badge: { verified: !!r.verified, criteria: [] } })); }
  async getProfile(id) {
    const { data: { user } } = await this.sb.auth.getUser();
    let row;
    if (user?.id === id) {
      row = await this._q(this.sb.rpc('get_own_profile'));
      const statsRows = await this._q(this.sb.rpc('passport_stats', { p_user: id }));
      const stats = Array.isArray(statsRows) ? statsRows[0] : statsRows;
      const sig = await this._q(this.sb.rpc('my_badge_signals')).catch((e) => { console.warn('my_badge_signals', e); return null; });
      if (stats) row = { ...row, stats: { ...stats, email_confirmed: !!sig?.email_confirmed, account_signed_entries: Number(sig?.account_signed_entries || 0), work_entries: Number(sig?.work_entries || 0), work_entries_with_photos: Number(sig?.work_entries_with_photos || 0), vouched_entries: Number(sig?.vouched_entries || 0) } };
    } else row = await this._q(this.sb.from('v_public_profiles').select(PUBLIC_PROFILE).eq('id', id).single());
    const p = Row.profile(row);
    const [followers, following] = await Promise.all([this.sb.from('follows').select('*', { count: 'exact', head: true }).eq('target_type', 'user').eq('target_user', id), this.sb.from('follows').select('*', { count: 'exact', head: true }).eq('follower_id', id)]);
    return { ...p, badge: p.stats ? Domain.badge(p, p.stats) : { verified: !!row.verified, criteria: [] }, followers: followers.count, following: following.count, crews: (await this._q(this.sb.from('crew_members').select('crew:crews(' + CREW_COLS + ')').eq('user_id', id))).map((x) => x.crew).filter(Boolean).sort(byOrder) };
  }
  async listEmployers() { return this._q(this.sb.from('employers').select('*')); }
  async suggestPlaces(q) { const rows = await this._q(this.sb.rpc('suggest_places', { p_q: q, p_limit: 8 })); return rows.map((r) => ({ city: r.city, region: r.region || '', country: r.country || '', lat: r.lat, lng: r.lng })); }
  async listCrews() {
    const [rows, meta] = await Promise.all([this._q(this.sb.from('crews').select(CREW_COLS).order('sort_order').order('name')), this._q(this.sb.rpc('my_crews_meta')).catch(() => [])]);
    const own = new Map((meta || []).map((m) => [m.crew_id, m.owner_id]));
    const mm = new Map((meta || []).map((m) => [m.crew_id, m]));
    return rows.map((c) => ({ ...c, created_by: own.get(c.id) || null, memberCount: c.member_count ?? 0, isLeader: !!mm.get(c.id)?.is_leader, leaderIds: mm.get(c.id)?.leader_ids || [] }));
  }
  async getCrew(key, viewerId) {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(key));
    const c = await this._q(this.sb.from('crews').select(CREW_COLS).eq(uuid ? 'id' : 'slug', uuid ? key : String(key).toLowerCase()).maybeSingle());
    if (!c) throw new Error('Crew not found. It may have been deleted.');
    const id = c.id;
    const ms = await this._q(this.sb.from('crew_members').select('user_id, joined_at, role').eq('crew_id', id).order('joined_at', { ascending: false }).limit(60));
    const ids = ms.map((m) => m.user_id);
    const people = ids.length ? await this._q(this.sb.from('v_public_profiles').select(PUBLIC_PROFILE).in('id', ids)) : [];
    const by = new Map(people.map((r) => [r.id, Row.lite(r)]));
    const isMember = ids.includes(viewerId) || !!(await this._q(this.sb.from('crew_members').select('user_id').eq('crew_id', id).eq('user_id', viewerId).maybeSingle()));
    // Member lists are private: crew_members RLS only returns rows to people in the crew (and admins); the owner id only comes back for those same people.
    const meta = (await this._q(this.sb.rpc('my_crews_meta')).catch(() => [])).find((m) => m.crew_id === id);
    c.created_by = meta?.owner_id || null;
    let owner = c.created_by ? by.get(c.created_by) || null : null;
    if (c.created_by && !owner) { const r = await this._q(this.sb.from('v_public_profiles').select(PUBLIC_PROFILE).eq('id', c.created_by).maybeSingle()); owner = r ? Row.lite(r) : null; }
    const roleOf = new Map(ms.map((m) => [m.user_id, m.role === 'leader' ? 'leader' : 'member']));
    const leaderIds = ms.filter((m) => m.role === 'leader' && m.user_id !== c.created_by).map((m) => m.user_id);
    const members = ids.map((x) => by.get(x)).filter(Boolean).map((p) => ({ ...p, crewRole: c.created_by && p.id === c.created_by ? 'owner' : roleOf.get(p.id) || 'member' }));
    const rank = { owner: 0, leader: 1, member: 2 }; members.sort((a, b) => rank[a.crewRole] - rank[b.crewRole]);
    const isOwner = !!viewerId && !!c.created_by && c.created_by === viewerId;
    const myRole = isOwner ? 'owner' : viewerId && roleOf.get(viewerId) === 'leader' && !c.is_system ? 'leader' : isMember ? 'member' : null;
    return { ...c, memberCount: c.member_count ?? 0, isMember, owner, membersHidden: !isMember && !ids.length, members, leaderIds, myRole, isOwner, isLeader: isOwner || myRole === 'leader' };
  }
  async listCrewPosts(crewId, viewerId) { const rows = await this._q(this.sb.from('v_post_cards').select('*').eq('crew_id', crewId).order('created_at', { ascending: false }).limit(50)); const [l, r] = await this._myPostFlags(rows.map((x) => x.id), viewerId); return rows.map((x) => Row.post(x, l, r)).filter((p) => !p.reportedByMe); }
  async joinCrew(crewId, userId) { const { error } = await this.sb.from('crew_members').insert({ crew_id: crewId, user_id: userId }); if (error && error.code !== '23505') throw error; }
  async leaveCrew(crewId, userId) { await this._q(this.sb.from('crew_members').delete().eq('crew_id', crewId).eq('user_id', userId)); }
  // Owner, slug, system flag and limits are enforced by the crews_guard trigger + RLS (009_user_crews.sql).
  async createCrew(userId, d) { return { ...(await this._q(this.sb.from('crews').insert(crewFields(d)).select(CREW_COLS).single())), created_by: userId }; }
  async updateCrew(id, userId, d) { const rows = await this._q(this.sb.from('crews').update(crewFields(d)).eq('id', id).select(CREW_COLS)); if (!rows.length) throw new Error('Only the crew owner or a crew leader can edit it'); const prev = (S.crewPage && S.crewPage.id === id && S.crewPage.created_by) ? S.crewPage : (S.crews || []).find((x) => x.id === id && x.created_by); return { ...rows[0], created_by: prev?.created_by ?? userId }; }
  async setCrewMemberRole(crewId, ownerId, userId, role) { return this._q(this.sb.rpc('set_crew_member_role', { p_crew: crewId, p_user: userId, p_role: role })); }
  async deleteCrew(id) { const rows = await this._q(this.sb.from('crews').delete().eq('id', id).select('id')); if (!rows.length) throw new Error('Only the crew owner can delete it'); }
  async removeCrewMember(crewId, ownerId, userId) { await this._q(this.sb.rpc('remove_crew_member', { p_crew: crewId, p_user: userId })); }
  async crewPreview(key) { return this._q(this.sb.rpc('crew_invite_preview', { p_key: String(key) })); }
  /** Profile photo: upload a square JPEG to post-photos/<uid>/avatar/, point profiles.avatar_url at it, then drop the old file. */
  async setAvatar(userId, src) {
    const { data: { user } } = await this.sb.auth.getUser(); if (!user || user.id !== userId) throw new Error('Sign in to change your photo');
    const old = (await this._q(this.sb.rpc('get_own_profile')))?.avatar_url || null;
    let path = null;
    if (src) { path = `${userId}/avatar/${crypto.randomUUID()}.jpg`; await this._q(this.sb.storage.from('post-photos').upload(path, dataUrlToBlob(src), { contentType: 'image/jpeg', cacheControl: '31536000' })); }
    try { await this._q(this.sb.from('profiles').update({ avatar_url: path }).eq('id', userId)); }
    catch (e) { if (path) await this.sb.storage.from('post-photos').remove([path]).catch(() => {}); throw e; }
    if (old && old !== path) await this.sb.storage.from('post-photos').remove([old]).catch(() => {});
    return { avatarUrl: pubUrl(path) };
  }
  async handleAvailable(_u, h) { return this._q(this.sb.rpc('handle_available', { p_handle: h })); }
  async suggestHandles(_u, name) { return (await this._q(this.sb.rpc('suggest_handles', { p_name: name || null }))) || []; }
  async setHandle(_u, h) { return this._q(this.sb.rpc('set_handle', { p_handle: h })); }
  async profileByHandle(h) { return this._q(this.sb.rpc('profile_by_handle', { p_handle: h })); }
  async updateProfile(userId, d) {
    const row = { display_name: d.displayName, title: d.title || null, bio: d.bio || null };
    if (d.city) Object.assign(row, { city: d.city, region: d.region, country: d.country || null, lat: d.lat ?? null, lng: d.lng ?? null });
    if (d.kind === 'worker') Object.assign(row, { work_status: WORK_STATUS[d.workStatus] ? d.workStatus : null, business_name: String(d.businessName || '').trim() || null, trade: d.trade || null, passions: String(d.passions || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 8) });
    await this._q(this.sb.from('profiles').update(row).eq('id', userId));
  }
  async listFollows(userId) { return (await this._q(this.sb.from('follows').select('*').eq('follower_id', userId))).map((f) => ({ followerId: f.follower_id, targetType: f.target_type, targetId: f.target_user || f.target_crew || f.target_trade })); }
  async follow(userId, targetType, targetId) { await this._q(this.sb.from('follows').insert({ follower_id: userId, target_type: targetType, [targetType === 'user' ? 'target_user' : targetType === 'crew' ? 'target_crew' : 'target_trade']: targetId })); }
  async unfollow(userId, targetType, targetId) { await this._q(this.sb.from('follows').delete().eq('follower_id', userId).eq('target_type', targetType).eq(targetType === 'user' ? 'target_user' : targetType === 'crew' ? 'target_crew' : 'target_trade', targetId)); }
  async listFeed(viewerId, { tab = 'everyone', category = 'all', limit = 50 } = {}) { const rows = await this._q(this.sb.rpc('crew_feed', { p_tab: tab, p_category: category, p_nearby_miles: (window.__range && LIVE ? window.__range.rng() : CONFIG.nearbyMiles), p_limit: limit })); const [liked, reported] = await this._myPostFlags(rows.map((r) => r.id), viewerId); const out = rows.map((r) => Row.post(r, liked, reported)); await this._likers(out); return out; }
  async _likers(posts) {   // "Liked by X" (migration 012): one name per post, connections first
    const ids = posts.filter((p) => p.likeCount > (p.liked ? 1 : 0)).map((p) => p.id); if (!ids.length) return;
    const rows = await this._q(this.sb.rpc('post_likers', { p_ids: ids.slice(0, 60) })).catch((e) => { console.warn('post_likers', e); return []; });
    const by = new Map((rows || []).map((r) => [r.post_id, r.liker_name])); for (const p of posts) p.likedBy = by.get(p.id) || null;
  }
  async listUserPosts(userId, viewerId) { const rows = await this._q(this.sb.from('v_post_cards').select('*').eq('author_id', userId).order('created_at', { ascending: false }).limit(60)); const [l, r] = await this._myPostFlags(rows.map((x) => x.id), viewerId); return rows.map((x) => Row.post(x, l, r)); }
  async getPost(id, viewerId) { const r = await this._q(this.sb.from('v_post_cards').select('*').eq('id', id).single()); const [l, rp] = await this._myPostFlags([id], viewerId); return Row.post(r, l, rp); }
  // ---- social layer (migration 011): connections via RPC, threaded comments, comment likes, notifications ----
  async _me() { return (await this.sb.auth.getSession()).data.session?.user?.id || null; }
  _rpcErr(e) { const m = e?.message || String(e); return new Error(m.replace(/^.*?ERROR:\s*/, '')); }
  async listConnections() { return (await this._q(this.sb.rpc('my_connections'))).map((r) => ({ user: Row.lite(r.profile), status: r.status, at: r.created_at })); }
  async connectionState(me, id) { const r = await this._q(this.sb.rpc('connection_state', { p_user: id })); return { ...r, mutualPeople: (r.mutualPeople || []).map(Row.lite) }; }
  async connect(me, id) { return this._q(this.sb.rpc('connect_user', { p_user: id })); }
  async respondConnection(me, id, accept) { return this._q(this.sb.rpc('respond_connection', { p_user: id, p_accept: !!accept })); }
  async removeConnection(me, id) { await this._q(this.sb.rpc('remove_connection', { p_user: id })); }
  async newMembers(me, limit = 10) { return (await this._q(this.sb.rpc('new_members', { p_limit: limit }))).map((r) => ({ user: { ...Row.lite(r.profile), region: r.region }, joinedAt: r.joined_at, sameTown: r.same_town, near: r.near, sameTrade: r.same_trade })); }
  async peopleNearMe(me, limit = 8) { return (await this._q(this.sb.rpc('people_near_me', { p_limit: limit }))).map((r) => ({ user: { ...Row.lite(r.profile), region: r.region }, sameTown: r.same_town, near: r.near, sameTrade: r.same_trade, sharedCrews: r.shared_crews })); }
  async getStarted() { return this._q(this.sb.rpc('get_started')); }
  async onboardingMark(what) { return this._q(this.sb.rpc('onboarding_mark', { p_what: what })); }
  async submitFeedback(me, { body, route, version, ua, photo }) {
    let path = null;
    if (photo) { path = `${me}/${crypto.randomUUID()}.jpg`; await this._q(this.sb.storage.from('feedback-shots').upload(path, dataUrlToBlob(photo), { contentType: 'image/jpeg' })); }
    try { await this._q(this.sb.from('feedback').insert({ body, route, app_version: version, user_agent: ua, photo_path: path })); }
    catch (e) { if (path) await this.sb.storage.from('feedback-shots').remove([path]).catch(() => {}); throw e; }
    return true;
  }
  async adminFeedback(limit = 50) {
    const d = await this._q(this.sb.rpc('admin_feedback', { p_limit: limit })); const rows = d.rows || [], paths = rows.map((r) => r.photo_path).filter(Boolean);
    if (paths.length) { const { data } = await this.sb.storage.from('feedback-shots').createSignedUrls(paths, 3600); const m = new Map((data || []).map((x) => [x.path, x.signedUrl])); rows.forEach((r) => { r.url = m.get(r.photo_path) || null; }); }
    return { total: d.total || 0, d7: d.d7 || 0, p7: d.p7 || 0, rows };
  }
  async betaStatus() { const r = await this._q(this.sb.rpc('beta_status')); const x = Array.isArray(r) ? r[0] : r; return x ? { beta: !!x.beta, realWorkers: x.real_workers, threshold: x.threshold } : { beta: false }; }
  async everyoneOnKallus(me, limit = 200) { return (await this._q(this.sb.rpc('everyone_on_kallus', { p_limit: limit, p_offset: 0 }))).map((r) => ({ user: { ...Row.lite(r.profile), region: r.region }, sameTown: r.same_town, near: r.near, sameTrade: r.same_trade, joinedAt: r.joined_at, total: r.total })); }
  async getNewMemberAlerts() { const r = await this._q(this.sb.from('notification_prefs').select('new_members').maybeSingle()); return r ? r.new_members !== false : true; }
  async setNewMemberAlerts(me, on) { return this._q(this.sb.rpc('set_new_member_alerts', { p_on: !!on })); }
  async peopleYouMayKnow(me, limit = 12) { return (await this._q(this.sb.rpc('people_you_may_know', { p_limit: limit }))).map((r) => ({ user: Row.lite(r.profile), sharedCrews: r.shared_crews, sameTrade: r.same_trade, sameTown: r.same_town, mutual: r.mutual })); }
  async blockUser(me, id, block = true) { await this._q(this.sb.rpc('block_user', { p_user: id, p_block: !!block })); }
  async listBlocks() { return (await this._q(this.sb.from('user_blocks').select('blocked_id'))).map((r) => r.blocked_id); }
  async reportUser(me, id, { reason, note }) { const { error } = await this.sb.from('user_reports').insert({ reported_id: id, reason, note: note || null }); if (error) throw new Error(error.code === '23505' ? 'You already reported this person' : error.message); return {}; }
  async listComments(target, viewerId) {
    const t = typeof target === 'string' ? { postId: target } : target;
    let q = this.sb.from('post_comments').select('*, author:profiles!post_comments_author_id_fkey(id, kind, display_name, handle, title, trade, city, color, avatar_url, identity_verified)').order('created_at');
    q = t.workEntryId ? q.eq('work_entry_id', t.workEntryId) : q.eq('post_id', t.postId);
    const rows = await this._addBadges(await this._q(q), ['author']);
    const ids = rows.map((r) => r.id), likes = ids.length ? await this._q(this.sb.from('comment_likes').select('comment_id, user_id').in('comment_id', ids)) : [];
    const me = viewerId || (await this._me());
    return rows.map((r) => ({ ...Row.comment(r), likeCount: likes.filter((l) => l.comment_id === r.id).length, liked: likes.some((l) => l.comment_id === r.id && l.user_id === me) }));
  }
  async addComment(postId, authorId, body, { parentId = null, workEntryId = null } = {}) {
    const r = await this._q(this.sb.from('post_comments').insert({ post_id: workEntryId ? null : postId, work_entry_id: workEntryId || null, parent_id: parentId || null, author_id: authorId, body })
      .select('*, author:profiles!post_comments_author_id_fkey(id, kind, display_name, handle, title, trade, city, color, avatar_url, identity_verified)').single());
    await this._addBadges([r], ['author']); return { ...Row.comment(r), likeCount: 0, liked: false };
  }
  async deleteComment(id) { const rows = await this._q(this.sb.from('post_comments').delete().eq('id', id).select('id')); if (!rows?.length) throw new Error('You can only delete your own comments, or comments on your post'); }
  async toggleCommentLike(id, userId) {
    const { data } = await this.sb.from('comment_likes').select('comment_id').eq('comment_id', id).eq('user_id', userId).maybeSingle();
    if (data) { await this._q(this.sb.from('comment_likes').delete().eq('comment_id', id).eq('user_id', userId)); return { liked: false }; }
    await this._q(this.sb.from('comment_likes').insert({ comment_id: id, user_id: userId })); return { liked: true };
  }
  async listNotifications() {
    const rows = await this._q(this.sb.from('notifications').select('*, actor:profiles!notifications_actor_id_fkey(id, kind, display_name, handle, title, trade, city, color, avatar_url, identity_verified), crew:crews(id, name, slug), post:posts(id, photo_paths), work:work_entries(id, photo_paths)')
      .order('created_at', { ascending: false }).limit(60));
    await this._addBadges(rows.filter((r) => r.actor), ['actor']);
    return rows.map((r) => ({ id: r.id, userId: r.user_id, actorId: r.actor_id, actorName: r.actor_name, kind: r.kind, postId: r.post_id, workEntryId: r.work_entry_id, commentId: r.comment_id, crewId: r.crew_id, snippet: r.snippet, createdAt: r.created_at, readAt: r.read_at,
      actor: r.actor ? Row.lite(r.actor) : null, crew: r.crew || null, thumb: r.post?.photo_paths?.[0] ? pubPhoto(r.post.photo_paths[0]) : r.work?.photo_paths?.[0] ? pubPhoto(r.work.photo_paths[0]) : null }));
  }
  async markNotificationsRead(me, ids = null) { let q = this.sb.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null); if (ids) q = q.in('id', ids); await this._q(q); }
  // ---- direct messages (migration 012) ----
  async _dmSign(paths) {
    this._dmUrls ||= {}; const now = Date.now(), need = [...new Set(paths.filter(Boolean))].filter((x) => !this._dmUrls[x] || this._dmUrls[x].exp < now);
    if (need.length) { const { data, error } = await this.sb.storage.from('dm-photos').createSignedUrls(need, 3600); if (error) console.warn('dm sign', error); for (const d of data || []) if (d.signedUrl) this._dmUrls[d.path] = { url: d.signedUrl, exp: now + 3000e3 }; }
    return (x) => this._dmUrls[x]?.url || null;
  }
  _dmRow(t) { return { id: t.id, status: t.status, other: t.other ? Row.lite(t.other) : null, otherStatus: t.other_status, otherReadAt: t.other_read_at, blocked: !!t.blocked, blockedByMe: !!t.blocked_by_me, lastAt: t.last_message_at, preview: t.last_preview, lastSenderId: t.last_sender_id, unread: t.unread || 0 }; }
  async dmInbox() { return (await this._q(this.sb.rpc('dm_inbox'))).map((t) => this._dmRow(t)); }
  async dmUnread() { const [j, crews] = await Promise.all([this._q(this.sb.rpc('dm_unread')), this._q(this.sb.rpc('crew_chat_unread')).catch(() => 0)]); return { ...j, crews: crews || 0 }; }
  async dmOpen(me, id) { return this._q(this.sb.rpc('dm_open', { p_user: id })); }
  async dmThread(me, id) {
    if (String(id).startsWith('g.')) return this.cgThread(me, id.slice(2));
    const j = await this._q(this.sb.rpc('dm_thread', { p_conv: id, p_limit: 150 }));
    const url = await this._dmSign((j.messages || []).map((m) => m.photo_path));
    return { ...this._dmRow(j), messages: (j.messages || []).map((m) => ({ id: m.id, senderId: m.sender_id, body: m.body, photoPath: m.photo_path, photo: m.photo_path ? (url(m.photo_path) ? { type: 'upload', src: url(m.photo_path), alt: 'Photo' } : { type: 'missing' }) : null, flagged: m.flagged, createdAt: m.created_at, deletedAt: m.deleted_at })) };
  }
  async dmSend(me, id, { body, photo }) {
    if (String(id).startsWith('g.')) return this.cgSend(me, id.slice(2), { body, photo });
    let path = null;
    if (photo) { path = `${id}/${me}/${crypto.randomUUID()}.jpg`; await this._q(this.sb.storage.from('dm-photos').upload(path, dataUrlToBlob(photo), { contentType: 'image/jpeg' })); }
    try { return await this._q(this.sb.from('dm_messages').insert({ conversation_id: id, body: body || null, photo_path: path }).select('id, sender_id, body, photo_path, flagged, created_at').single()); }
    catch (e) { if (path) await this.sb.storage.from('dm-photos').remove([path]).catch(() => {}); throw e; }
  }
  async dmMarkRead(me, id) { if (String(id).startsWith('g.')) return this.cgMarkRead(me, id.slice(2)); await this._q(this.sb.rpc('dm_mark_read', { p_conv: id })); }
  async dmRespond(me, id, accept) { await this._q(this.sb.rpc('dm_respond', { p_conv: id, p_accept: !!accept })); }
  async dmDelete(me, msgId, kind) { if (kind === 'crew') return this.cgDelete(me, msgId); const path = await this._q(this.sb.rpc('dm_delete_message', { p_id: msgId })); if (path) await this.sb.storage.from('dm-photos').remove([path]).catch(() => {}); }
  dmSubscribe(me, id, { onChange, onTyping, onStatus }) {
    try {
      const cg = String(id).startsWith('g.'), key = cg ? id.slice(2) : id;
      let ch = this.sb.channel(`${cg ? 'cg' : 'dm'}-${key}`, { config: { broadcast: { self: false } } });
      ch = cg ? ch.on('postgres_changes', { event: '*', schema: 'public', table: 'crew_messages', filter: `crew_id=eq.${key}` }, () => onChange())
        : ch.on('postgres_changes', { event: '*', schema: 'public', table: 'dm_messages', filter: `conversation_id=eq.${key}` }, () => onChange())
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'dm_participants', filter: `conversation_id=eq.${key}` }, () => onChange());
      ch.on('broadcast', { event: 'typing' }, (p) => { if (p?.payload?.u !== me) onTyping(p?.payload?.n); }).subscribe((st) => onStatus?.(st));
      return { stop: () => { try { this.sb.removeChannel(ch); } catch {} }, typing: (n) => ch.send({ type: 'broadcast', event: 'typing', payload: { u: me, n: n || '' } }).catch(() => {}) };
    } catch (e) { console.warn('realtime', e); return null; }
  }
  // ---- crew group chat (migration 013) ----
  async crewChatInbox() { return (await this._q(this.sb.rpc('crew_chat_inbox'))).map((c) => ({ id: c.id, slug: c.slug, name: c.name, icon: c.icon, color: c.color, emoji: c.emoji, isSystem: c.is_system, memberCount: c.member_count, muted: !!c.muted, unread: c.unread || 0,
    last: c.last ? { at: c.last.at, senderId: c.last.sender_id, sender: c.last.sender, preview: c.last.preview } : null })); }
  async cgThread(me, crewId) {
    const j = await this._q(this.sb.rpc('crew_chat_thread', { p_crew: crewId, p_limit: 150 })), ms = j.messages || [];
    const url = await this._dmSign(ms.map((m) => m.photo_path)), who = {}; for (const [k, v] of Object.entries(j.people || {})) who[k] = Row.lite(v);
    const c = j.crew || {};
    return { id: `g.${crewId}`, kind: 'crew', status: 'active', crew: { id: c.id, slug: c.slug, name: c.name, icon: c.icon, color: c.color, emoji: c.emoji, isSystem: c.is_system, memberCount: c.member_count },
      isOwner: !!j.is_owner, isLeader: !!(j.is_leader ?? j.is_owner), leaderIds: j.crew?.leader_ids || [], muted: !!j.muted, chatMuted: !!j.chat_muted, unread: j.unread || 0, mutedMembers: (j.muted_members || []).map(Row.lite),
      messages: ms.map((m) => ({ id: m.id, senderId: m.sender_id, sender: who[m.sender_id] || null, body: m.body, photoPath: m.photo_path, photo: m.photo_path ? (url(m.photo_path) ? { type: 'upload', src: url(m.photo_path), alt: 'Photo' } : { type: 'missing' }) : null, flagged: m.flagged, createdAt: m.created_at, deletedAt: m.deleted_at })) };
  }
  async cgSend(me, crewId, { body, photo }) {
    let path = null;
    if (photo) { path = `${crewId}/${me}/${crypto.randomUUID()}.jpg`; await this._q(this.sb.storage.from('dm-photos').upload(path, dataUrlToBlob(photo), { contentType: 'image/jpeg' })); }
    try { return await this._q(this.sb.from('crew_messages').insert({ crew_id: crewId, body: body || null, photo_path: path }).select('id, sender_id, body, photo_path, flagged, created_at').single()); }
    catch (e) { if (path) await this.sb.storage.from('dm-photos').remove([path]).catch(() => {}); throw e; }
  }
  async cgMarkRead(me, crewId) { await this._q(this.sb.rpc('crew_chat_mark_read', { p_crew: crewId })); }
  async cgDelete(me, msgId) { const path = await this._q(this.sb.rpc('crew_chat_delete_message', { p_id: msgId })); if (path) await this.sb.storage.from('dm-photos').remove([path]).catch(() => {}); }
  async crewChatMute(me, crewId, muted) { await this._q(this.sb.rpc('crew_chat_set_mute', { p_crew: crewId, p_muted: !!muted })); }
  async crewChatMuteMember(me, crewId, userId, mute) { await this._q(this.sb.rpc('crew_chat_mute_member', { p_crew: crewId, p_user: userId, p_mute: !!mute })); }
  dmSubscribeInbox(me, cb) {
    try {
      const ch = this.sb.channel(`dm-inbox-${me}`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'dm_messages' }, (p) => cb(p.new)).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'crew_messages' }, () => cb(null))
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'dm_participants', filter: `user_id=eq.${me}` }, () => cb(null)).subscribe();
      return () => { try { this.sb.removeChannel(ch); } catch {} };
    } catch (e) { console.warn('realtime', e); return null; }
  }
  subscribeNotifications(userId, cb) {
    try {
      const ch = this.sb.channel(`notif-${userId}`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, (p) => cb(p.new)).subscribe();
      return () => { try { this.sb.removeChannel(ch); } catch {} };
    } catch (e) { console.warn('realtime', e); return null; }
  }
  // ---- search (migration 011 §6–7) ----
  async setHiring(userId, on, business) { return this._q(this.sb.rpc('set_hiring', { p_on: !!on, p_business: business || null })); }
  async searchPeople(me, { q = '', trade = '', town = '', status = '', limit = 30 } = {}) { return (await this._q(this.sb.rpc('search_people', { p_q: q, p_trade: trade || null, p_town: town || null, p_limit: limit, ...(status ? { p_status: status } : {}) }))).map((r) => ({ user: Row.lite(r.profile), mutual: r.mutual, sharedCrews: r.shared_crews, crewName: r.crew_name, isNew: r.is_new })); }
  async peopleTowns() { return this._q(this.sb.rpc('people_towns', { p_limit: 12 })); }
  async searchProjects(me, { q = '', trade = '', town = '', limit = 30 } = {}) { return (await this._q(this.sb.rpc('search_projects', { p_q: q, p_trade: trade || null, p_town: town || null, p_limit: limit }))).map((r) => ({ kind: r.kind, id: r.id, body: r.body, photo: r.photo_path ? pubPhoto(r.photo_path) : null, trade: r.trade, town: r.town, region: r.region, createdAt: r.created_at, postId: r.post_id, author: Row.lite(r.author) })); }
  async searchPlaces(me, q = '', limit = 12) { return this._q(this.sb.rpc('search_places', { p_q: q, p_limit: limit })); }
  async placeSummary(me, city, region = '') {
    const j = await this._q(this.sb.rpc('place_summary', { p_city: city, p_region: region || null })); if (!j) return null;
    return { city: j.city || city, region: j.region || region || '', people: (j.people || []).map(Row.lite),
      crews: (j.crews || []).map((k) => ({ ...k, memberCount: k.member_count, localMembers: k.local_members })),
      work: (j.work || []).map((w) => ({ id: w.id, description: w.description, photos: w.photo_path ? [pubPhoto(w.photo_path)] : [], trade: w.trade, town: w.town, region: w.region, workDate: w.work_date, postId: w.post_id, worker: Row.lite(w.worker) })),
      jobs: (j.jobs || []).map((x) => ({ id: x.id, title: x.title, trade: x.trade, city: x.city, region: x.region, payMin: Number(x.pay_min), payMax: Number(x.pay_max), payUnit: x.pay_unit, type: x.job_type, createdAt: x.created_at, employer: { name: x.employer } })) };
  }
  async toggleLike(postId, userId) { const { data } = await this.sb.from('post_likes').select('post_id').eq('post_id', postId).eq('user_id', userId).maybeSingle(); if (data) await this._q(this.sb.from('post_likes').delete().eq('post_id', postId).eq('user_id', userId)); else await this._q(this.sb.from('post_likes').insert({ post_id: postId, user_id: userId })); return this.getPost(postId, userId); }
  async _uploadPhotos(bucket, userId, photos = [], sub = '') {   // up to 3 uploads at a time, order kept; if one fails, the ones already stored are removed
    const list = photos.filter((p) => p.type === 'upload' && p.src?.startsWith('data:')), paths = list.map(() => `${userId}/${sub}${crypto.randomUUID()}.jpg`);
    for (let i = 0; i < list.length; i += 3) {
      const res = await Promise.allSettled(list.slice(i, i + 3).map((p, j) => this._q(this.sb.storage.from(bucket).upload(paths[i + j], dataUrlToBlob(p.src), { contentType: 'image/jpeg' }))));
      const bad = res.find((r) => r.status === 'rejected');
      if (bad) { await this.sb.storage.from(bucket).remove(paths.slice(0, i + 3)).catch(() => {}); throw bad.reason; }
    }
    return paths;
  }
  async _uploadClip(userId, v) { const mt = clipType(v.blob?.type || v.mime); const path = `${userId}/clips/${crypto.randomUUID()}.${mt === 'video/webm' ? 'webm' : mt === 'video/quicktime' ? 'mov' : 'mp4'}`; await this._q(this.sb.storage.from('post-clips').upload(path, v.blob, { contentType: mt, cacheControl: '31536000' })); return path; }
  async createPost(authorId, d) { const photoPaths = await this._uploadPhotos('post-photos', authorId, (d.photos || []).slice(0, 10)); const clip = d.video ? await this._uploadClip(authorId, d.video).catch(async (e) => { if (photoPaths.length) await this.sb.storage.from('post-photos').remove(photoPaths).catch(() => {}); throw e; }) : null;
    try { const r = await this._q(this.sb.from('posts').insert({ author_id: authorId, category: d.category, body: d.body, tags: d.tags, photo_paths: photoPaths, crew_id: d.crewId, hour_entry_id: d.hourEntryId, ...(clip ? { video_path: clip, video_duration: Math.round(d.video.duration * 10) / 10 } : {}) }).select('id').single()); return this.getPost(r.id, authorId); }
    catch (e) { if (clip) { await this.sb.storage.from('post-clips').remove([clip]).catch(() => {}); if (photoPaths.length) await this.sb.storage.from('post-photos').remove(photoPaths).catch(() => {}); } throw e; } }
  async deletePost(postId) {
    const r = await this._q(this.sb.from('posts').select('photo_paths, video_path').eq('id', postId).single()); await this._q(this.sb.from('posts').delete().eq('id', postId));
    if (r.video_path) { const u = await this._q(this.sb.from('work_entries').select('id').eq('video_path', r.video_path).limit(1)).catch(() => null); if (u && !u.length) await this.sb.storage.from('post-clips').remove([r.video_path]).catch(() => {}); }
    const paths = r.photo_paths || []; if (!paths.length) return;
    // Photos shared with a Passport work entry stay: the entry still shows them.
    const used = await this._q(this.sb.from('work_entries').select('photo_paths').overlaps('photo_paths', paths)).catch(() => null); if (!used) return;
    const keep = new Set(used.flatMap((w) => w.photo_paths || [])); const drop = paths.filter((p) => !keep.has(p)); if (drop.length) await this.sb.storage.from('post-photos').remove(drop);
  }
  async reportPost(postId, reporterId, { reason, note }) { await this._q(this.sb.from('post_reports').insert({ post_id: postId, reporter_id: reporterId, reason, note })); return {}; }
  async listWorkEntries(workerId) { return (await this._q(this.sb.from('work_entries').select(WORK_COLS).eq('worker_id', workerId).order('work_date', { ascending: false }).order('created_at', { ascending: false }).limit(120))).map(Row.work); }
  async addWorkEntry(workerId, d) {
    const v = Domain.workInput(d);
    const postPh = d.alsoPost ? (d.photos || []).filter(Boolean).slice(0, 10) : [];   // a post holds up to 10 photos; the Passport entry keeps the first 6
    const allPaths = await this._uploadPhotos('post-photos', workerId, postPh.length > v.photos.length ? postPh : v.photos, 'work/'), paths = allPaths.slice(0, 6);
    if (!paths.length) throw new Error('Add at least one photo of the finished work');
    const clip = d.video ? await this._uploadClip(workerId, d.video).catch(async (e) => { await this.sb.storage.from('post-photos').remove(allPaths).catch(() => {}); throw e; }) : null, cv = clip ? { video_path: clip, video_duration: Math.round(d.video.duration * 10) / 10 } : {};
    let postId = null, postFailed = false;
    if (d.alsoPost) {
      try { postId = (await this._q(this.sb.from('posts').insert({ author_id: workerId, category: d.postCategory || 'work', body: d.postBody ?? v.description, tags: Domain.hashTags(v.tags), photo_paths: allPaths, crew_id: v.crewId, ...cv }).select('id').single())).id; }
      catch (e) { console.warn('work → Vibe post', e); postFailed = true; }
    }
    try {
      const r = await this._q(this.sb.from('work_entries').insert({ description: v.description, trade: v.trade, town: v.town, region: v.region, work_date: v.workDate, tags: v.tags, photo_paths: paths, crew_id: v.crewId, post_id: postId, ...cv }).select(WORK_COLS).single());
      return { ...Row.work(r), postFailed };
    } catch (e) {
      if (postId) await this.sb.from('posts').delete().eq('id', postId);
      await this.sb.storage.from('post-photos').remove(allPaths);
      if (clip) await this.sb.storage.from('post-clips').remove([clip]).catch(() => {});
      throw e;
    }
  }
  async deleteWorkEntry(id) {
    const r = await this._q(this.sb.from('work_entries').select('photo_paths, video_path').eq('id', id).single());
    await this._q(this.sb.from('work_entries').delete().eq('id', id));
    if (r.video_path) { const u = await this._q(this.sb.from('posts').select('id').eq('video_path', r.video_path).limit(1)).catch(() => null); if (u && !u.length) await this.sb.storage.from('post-clips').remove([r.video_path]).catch(() => {}); }
    const paths = r.photo_paths || []; if (!paths.length) return;
    const used = await this._q(this.sb.from('posts').select('photo_paths').overlaps('photo_paths', paths)).catch(() => null);
    if (!used) return; // keep the files if we can't tell whether a Vibe post still shows them
    const keep = new Set(used.flatMap((p) => p.photo_paths || []));
    const drop = paths.filter((p) => !keep.has(p)); if (drop.length) await this.sb.storage.from('post-photos').remove(drop);
  }
  async vouchWorkEntry(id, viewerId, { note, withdraw } = {}) { return this._q(this.sb.rpc('vouch_work_entry', { p_entry: id, p_note: note ?? null, p_withdraw: !!withdraw })); }
  // ---- Worked with (migration 026): tag the company on a work entry; its owner confirms ----
  async searchCompanies(me, q) { return (await this._q(this.sb.rpc('search_companies', { p_q: q, p_limit: 8 }))).map((r) => ({ id: r.id, name: r.name, city: r.city, region: r.region, color: r.color, ownerId: r.owner_id, ownerKind: r.owner_kind, avatarUrl: pubUrl(r.owner_avatar) })); }
  async setWorkCompany(id, me, { companyId = null, name = null } = {}) { return this._q(this.sb.rpc('set_work_company', { p_entry: id, p_company: companyId || null, p_name: name || null })); }
  async respondWorkCompany(id, me, confirm) { return this._q(this.sb.rpc('respond_work_company', { p_entry: id, p_confirm: !!confirm })); }
  async companyRequests() { return (await this._q(this.sb.rpc('company_confirm_requests', { p_limit: 50 }))).map((r) => ({ id: r.entry_id, description: r.description, photos: (r.photo_paths || []).map(pubPhoto), workDate: r.work_date, town: r.town, region: r.region, trade: r.trade, taggedAt: r.tagged_at, company: { id: r.company_id, name: r.company_name }, worker: { ...Row.lite(r.worker), badge: { verified: !!r.worker.verified, identity: !!r.worker.identity_verified } } })); }
  async listEngagements(workerId) { return (await this._q(this.sb.from('engagements').select('*').eq('worker_id', workerId).order('started_on', { ascending: false }))).map(Row.engagement); }
  async listHourEntries(workerId) { return (await this._q(this.sb.from('hour_entries').select('*').eq('worker_id', workerId).order('work_date', { ascending: false }))).map(Row.entry); }
  async logHours(workerId, d) { let engagementId = d.engagementId; if (!engagementId) engagementId = (await this._q(this.sb.from('engagements').insert({ worker_id: workerId, employer_name: (d.employerName || '').trim(), role: d.role || S.me?.title || null, city: d.city || S.me?.city || null, started_on: d.workDate }).select('id').single())).id; return Row.entry(await this._q(this.sb.from('hour_entries').insert({ worker_id: workerId, engagement_id: engagementId, work_date: d.workDate, hours: d.hours, description: d.description || null, foreman_name: (d.foremanName || '').trim(), foreman_contact: d.foremanContact || null, jobsite: d.jobsite || null, photo_paths: await this._uploadPhotos('passport-docs', workerId, d.photos, 'evidence/') }).select().single())); }
  async resendConfirm(entryId) { return Row.entry(await this._q(this.sb.rpc('rotate_confirm_token', { p_entry: entryId }))); }
  async getConfirmRequest(tok) {
    const r = await this._q(this.sb.rpc('get_confirm_request', { p_token: tok }));
    if (r?.workerAvatar) r.workerAvatar = pubUrl(r.workerAvatar);
    if (!r?.photos?.length || r.state !== 'pending') return r;
    // A separate client so the confirm token is sent only on this storage sign request.
    // The bucket policy accepts the URL only when this header matches the pending entry.
    const { createClient } = await import('/vendor/supabase-js.mjs');
    const signer = createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'kallus.evidence.sign' },
      global: { headers: { 'x-confirm-token': tok } },
    });
    const { data, error } = await signer.storage.from('passport-docs').createSignedUrls(r.photos.map((p) => p.src), 900);
    if (error) throw error;
    r.photos = (data || []).filter((x) => x.signedUrl).map((x) => ({ type: 'upload', src: x.signedUrl, alt: 'Jobsite photo' }));
    return r;
  }
  async respondToConfirm(tok, { decision, name, note }) { return this._q(this.sb.rpc('respond_to_confirm', { p_token: tok, p_decision: decision, p_name: name, p_note: note ?? null })); } // anon
  async listCredentials(workerId) { return (await this._q(this.sb.from('credentials').select('*').eq('worker_id', workerId))).map(Row.credential); }
  async addCredential(workerId, c) { let documentPath = null; if (c.file && c.file.size) { if (c.file.size > 10 * 1024 * 1024) throw new Error('File must be under 10 MB'); documentPath = `${workerId}/creds/${crypto.randomUUID()}/${c.file.name.replace(/[^\w.\-]+/g, '_').slice(-80)}`; await this._q(this.sb.storage.from('passport-docs').upload(documentPath, c.file, { contentType: c.file.type || 'application/octet-stream' })); } return Row.credential(await this._q(this.sb.from('credentials').insert({ worker_id: workerId, name: c.name, kind: c.kind, issuer: c.issuer, number: c.number || null, issued_on: c.issuedOn || null, expires_on: c.expiresOn || null, reminder_days: Number(c.reminderDays) || 0, document_path: documentPath }).select().single())); }
  async updateCredential(workerId, id, c) {
    if (!c.name?.trim() || !c.issuer?.trim()) throw new Error('Name and issuer are required');
    if (c.expiresOn && c.issuedOn && c.expiresOn <= c.issuedOn) throw new Error('Expiry must be after the issue date');
    const row = { name: c.name.trim(), issuer: c.issuer.trim(), number: c.number?.trim() || null, issued_on: c.issuedOn || null, expires_on: c.expiresOn || null, reminder_days: Number(c.reminderDays) || 0 };
    let old = null;
    if (c.file && c.file.size) {
      if (c.file.size > 10 * 1024 * 1024) throw new Error('File must be under 10 MB');
      old = (await this._q(this.sb.from('credentials').select('document_path').eq('id', id).single()))?.document_path || null;
      row.document_path = `${workerId}/creds/${crypto.randomUUID()}/${c.file.name.replace(/[^\w.\-]+/g, '_').slice(-80)}`;
      await this._q(this.sb.storage.from('passport-docs').upload(row.document_path, c.file, { contentType: c.file.type || 'application/octet-stream' }));
    }
    const r = Row.credential(await this._q(this.sb.from('credentials').update(row).eq('id', id).select().single()));
    if (old) await this.sb.storage.from('passport-docs').remove([old]);
    return r;
  }
  async removeCredential(id) { const r = await this._q(this.sb.from('credentials').select('document_path').eq('id', id).single()); await this._q(this.sb.from('credentials').delete().eq('id', id)); if (r.document_path) await this.sb.storage.from('passport-docs').remove([r.document_path]); }
  async profileCredentials(viewerId, userId) { const r = await this._q(this.sb.rpc('profile_credentials', { p_user: userId })); return { private: !!r?.private, items: (r?.items || []).map((c) => ({ name: c.name, kind: c.kind, issuer: c.issuer, region: c.region || null, expiresOn: c.expires_on || null })) }; }
  async userConnections(viewerId, userId, { limit = 100, offset = 0 } = {}) { const r = await this._q(this.sb.rpc('user_connections', { p_user: userId, p_limit: limit, p_offset: offset })); return { private: !!r?.private, total: r?.total || 0, people: (r?.people || []).map((x) => ({ user: { ...Row.lite(x.profile), region: x.profile?.region || '' }, mutual: !!x.mutual, status: x.status })) }; }
  async getVisibility(workerId) { return { profile: true, work: true, work_history: true, confirmed_hours: true, credentials: true, contact: false, connections: true, ...Object.fromEntries((await this._q(this.sb.from('passport_visibility').select('field, visible').eq('worker_id', workerId))).map((r) => [r.field, r.visible])) }; }
  async updateVisibility(workerId, field, visible) { await this._q(this.sb.from('passport_visibility').upsert({ worker_id: workerId, field, visible }, { onConflict: 'worker_id,field' })); return this.getVisibility(workerId); }
  async listShareGrants(workerId) { return (await this._q(this.sb.from('share_grants').select('*').eq('worker_id', workerId).order('created_at', { ascending: false }))).map(Row.grant); }
  async createShareGrant(workerId, { label, fields, expiresInDays, purpose = 'manual' }) { return Row.grant(await this._q(this.sb.from('share_grants').insert({ worker_id: workerId, label, fields, purpose, expires_at: expiresInDays ? new Date(Date.now() + expiresInDays * DAY).toISOString() : null }).select().single())); }
  async revokeShareGrant(id) { return Row.grant(await this._q(this.sb.from('share_grants').update({ revoked_at: new Date().toISOString() }).eq('id', id).select().single())); }
  async getSharedPassport(tok) { const r = await this._q(this.sb.rpc('get_shared_passport', { p_token: tok })); if (r?.work?.entries) r.work.entries = r.work.entries.map((w) => ({ ...w, photos: (w.photos || []).map(pubPhoto) })); if (r?.profile?.avatarUrl) r.profile.avatarUrl = pubUrl(r.profile.avatarUrl); return r; }  // anon
  async listJobs(f = {}) { let q = this.sb.from('jobs').select('*, employer:employers(id, name, verified, color, city), applicants:job_applications(count)').order('created_at', { ascending: false }); if (f.employerId) q = q.eq('employer_id', f.employerId); else q = q.eq('status', 'open'); if (f.trade && f.trade !== 'all') q = q.eq('trade', f.trade); if (f.minPay) q = q.gte('pay_max', f.minPay); if (f.q) q = q.ilike('title', `%${f.q}%`); let rows = (await this._q(q)).map(Row.job); if (f.near && f.radius) rows = rows.filter((j) => nearEnough(f.near, j, f.radius)); return rows; }
  async getJob(id) { return Row.job(await this._q(this.sb.from('jobs').select('*, employer:employers(id, name, verified, color, city)').eq('id', id).single())); }
  async createJob(employerId, postedBy, d) { return Row.job(await this._q(this.sb.from('jobs').insert({ employer_id: employerId, posted_by: postedBy, title: d.title, trade: d.trade, city: d.city, region: d.region || 'MT', country: d.country || null, lat: d.lat ?? null, lng: d.lng ?? null, pay_min: d.payMin, pay_max: d.payMax, pay_unit: d.payUnit, job_type: d.type, start_date: d.startDate, requirements: (d.requirements || '').split(',').map((s) => s.trim()).filter(Boolean), min_confirmed_hours: Number(d.minConfirmedHours) || 0, description: d.description }).select().single())); }
  async closeJob(jobId) { const j = await this.getJob(jobId); return Row.job(await this._q(this.sb.from('jobs').update({ status: j.status === 'open' ? 'closed' : 'open' }).eq('id', jobId).select().single())); }
  async listApplications({ workerId, jobId }) { let q = this.sb.from('job_applications').select('*, worker:profiles(id, kind, display_name, handle, title, trade, city, color, avatar_url, identity_verified), job:jobs(*), grant:share_grants(token, revoked_at, fields)'); if (workerId) q = q.eq('worker_id', workerId); if (jobId) q = q.eq('job_id', jobId); return (await this._addBadges(await this._q(q), ['worker'])).map((a) => ({ id: a.id, jobId: a.job_id, workerId: a.worker_id, shareGrantId: a.share_grant_id, note: a.note, status: a.status, createdAt: a.created_at, worker: Row.lite(a.worker), job: Row.job(a.job), grant: a.grant && { token: a.grant.token, revokedAt: a.grant.revoked_at, fields: a.grant.fields } })); }
  async applyWithPassport(workerId, jobId, { note, fields }) { return this._q(this.sb.rpc('apply_with_passport', { p_job: jobId, p_fields: fields, p_note: note ?? null })); }
  async getSeeker(workerId) { const r = await this._q(this.sb.from('seeker_profiles').select('*').eq('worker_id', workerId).maybeSingle()); return r ? Row.seeker(r) : { workerId, open: false, availableFrom: isoDate(0), trades: [], travelRadiusMi: 50, note: '' }; }
  async upsertSeeker(workerId, d) { return Row.seeker(await this._q(this.sb.from('seeker_profiles').upsert({ worker_id: workerId, open: d.open, available_from: d.availableFrom, trades: d.trades, travel_radius_mi: d.travelRadiusMi, note: d.note }, { onConflict: 'worker_id' }).select().single())); }
  async listSeekers({ trade = 'all', near, radius = 0, minHours = 0, verifiedOnly = false }) { const rows = await this._q(this.sb.rpc('search_seekers', { p_trade: trade === 'all' ? null : trade, p_lat: near?.lat ?? null, p_lng: near?.lng ?? null, p_radius_mi: radius || null, p_min_hours: Number(minHours) || 0, p_verified_only: verifiedOnly, p_city: near?.city ?? null, p_region: near?.region ?? null })); return rows.map((r) => { const p = Row.profile(r.profile); return { ...Row.seeker(r), distance: r.distance_mi, reachedOut: r.reached_out_at ? { status: r.reach_out_status, createdAt: r.reached_out_at } : null, worker: { ...p, badge: { verified: !!r.profile?.verified, criteria: [] } } }; }); }
  async reachOut(employerId, senderId, workerId, { message, jobId }) { return this._q(this.sb.from('reach_outs').insert({ employer_id: employerId, sender_id: senderId, worker_id: workerId, job_id: jobId || null, message }).select().single()); }
  async listReachOuts({ workerId, employerId }) { let q = this.sb.from('reach_outs').select('*, employer:employers(*), sender:profiles!reach_outs_sender_id_fkey(id, kind, display_name, handle, title, color, avatar_url, identity_verified), worker:profiles!reach_outs_worker_id_fkey(id, kind, display_name, handle, title, trade, city, color, avatar_url, identity_verified), job:jobs(id, title)').order('created_at', { ascending: false }); if (workerId) q = q.eq('worker_id', workerId); if (employerId) q = q.eq('employer_id', employerId); return (await this._addBadges(await this._q(q), ['sender', 'worker'])).map((r) => ({ id: r.id, employerId: r.employer_id, senderId: r.sender_id, workerId: r.worker_id, jobId: r.job_id, message: r.message, status: r.status, createdAt: r.created_at, employer: r.employer, sender: Row.lite(r.sender), worker: Row.lite(r.worker), job: r.job })); }
  async respondReachOut(id, workerId, status) { return this._q(this.sb.from('reach_outs').update({ status }).eq('id', id).eq('worker_id', workerId).select().single()); }
}

// 6. KallusAPI — the only surface views use ------------------------------------------
async function createAdapter() {
  if (CONFIG.adapter === 'supabase') {
    if (!CONFIG.supabaseUrl || !CONFIG.supabaseAnonKey) throw new Error('Set CONFIG.supabaseUrl and CONFIG.supabaseAnonKey');
    const { createClient } = await import('/vendor/supabase-js.mjs');
    const sb = createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, { auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true, autoRefreshToken: true } });
    window.__kallusSb = sb; // used by tests and devtools; holds only the public key + the user's own session
    return new SupabaseAdapter(sb);
  }
  return new MockAdapter({ latency: CONFIG.mockLatencyMs, storageKey: PREVIEW ? PREVIEW_DB_KEY : CONFIG.storageKey });   // v78: preview keeps its own demo data, apart from the signed-out demo
}
const API_METHODS = ['setCrewMemberRole', 'crewChatInbox', 'crewChatMute', 'crewChatMuteMember', 'dmInbox', 'dmUnread', 'dmOpen', 'dmThread', 'dmSend', 'dmMarkRead', 'dmRespond', 'dmDelete', 'dmSubscribe', 'dmSubscribeInbox', 'listProfiles', 'getProfile', 'listEmployers', 'listCrews', 'suggestPlaces', 'getCrew', 'listCrewPosts', 'joinCrew', 'leaveCrew', 'createCrew', 'updateCrew', 'deleteCrew', 'removeCrewMember', 'crewPreview', 'updateProfile', 'handleAvailable', 'suggestHandles', 'setHandle', 'profileByHandle', 'listFollows', 'follow', 'unfollow', 'listFeed', 'listUserPosts', 'getPost', 'listComments', 'addComment', 'toggleLike', 'createPost', 'deletePost', 'reportPost',
  'setAvatar', 'listConnections', 'connectionState', 'connect', 'respondConnection', 'removeConnection', 'peopleYouMayKnow', 'newMembers', 'peopleNearMe', 'getNewMemberAlerts', 'setNewMemberAlerts', 'betaStatus', 'everyoneOnKallus', 'getStarted', 'onboardingMark', 'submitFeedback', 'adminFeedback', 'profileCredentials', 'userConnections', 'blockUser', 'listBlocks', 'reportUser', 'listComments', 'addComment', 'deleteComment', 'toggleCommentLike', 'listNotifications', 'markNotificationsRead', 'subscribeNotifications', 'searchPeople', 'peopleTowns', 'searchProjects', 'searchPlaces', 'placeSummary', 'listWorkEntries', 'addWorkEntry', 'deleteWorkEntry', 'vouchWorkEntry', 'searchCompanies', 'setWorkCompany', 'respondWorkCompany', 'companyRequests', 'listEngagements', 'listHourEntries', 'logHours', 'resendConfirm', 'getConfirmRequest', 'respondToConfirm', 'listCredentials', 'addCredential', 'removeCredential', 'updateCredential', 'getVisibility', 'updateVisibility', 'listShareGrants', 'createShareGrant', 'revokeShareGrant', 'getSharedPassport',
  'listJobs', 'getJob', 'createJob', 'closeJob', 'listApplications', 'applyWithPassport', 'getSeeker', 'upsertSeeker', 'listSeekers', 'reachOut', 'listReachOuts', 'respondReachOut',
  'getSession', 'onAuth', 'signUp', 'signIn', 'sendMagicLink', 'sendReset', 'setPassword', 'signOut', 'completeOnboarding', 'createCompany', 'setHiring', 'joinCompany', 'getCompanyCode', 'docUrl'];
const KallusAPI = {
  adapter: null,
  async init() { this.adapter = await createAdapter(); for (const m of API_METHODS) this[m] = (...a) => this.adapter[m](...a); return this; },
  describe() { return this.adapter.name(); },
  reset() { this.adapter.reset?.(); },
};

// 7. domain (pure) -----------------------------------------------------------------
const Domain = {
  /** Verified badge: confirmed email + 3 completed-work entries with photos (server: passport_badge(), migration 010). Hours and vouches are a bonus. */
  badge(p, stats) {
    if (!p || p.kind !== 'worker' || !stats) return { verified: false, criteria: [] };
    const need = CONFIG.badge.minWorkEntries, n = Number(stats.workEntriesWithPhotos || 0);
    const criteria = [
      { key: 'email', label: 'Email confirmed', detail: stats.emailConfirmed ? 'You opened the confirmation link we emailed you' : 'Open the confirmation link we emailed you', met: !!stats.emailConfirmed, progress: stats.emailConfirmed ? 1 : 0 },
      { key: 'work', label: `${need} work entries with photos`, detail: n >= need ? `${n} finished jobs with your photos on your Passport` : `${n} of ${need} so far. Add a photo and a line about a job you finished.`, met: n >= need, progress: Math.min(1, n / need) },
    ];
    return { verified: criteria.every((c) => c.met), criteria };
  },
  /** Validate + normalize a completed-work entry (server re-checks: work_entries constraints + guard trigger). */
  workInput(d) {
    const description = String(d.description || '').trim().replace(/\s+\n/g, '\n');
    if (!description) throw new Error('Add a short description of the work');
    if (description.length > 280) throw new Error('Keep the description under 280 characters');
    const photos = (d.photos || []).filter(Boolean).slice(0, 6);
    if (!photos.length) throw new Error('Add at least one photo of the finished work');
    const workDate = d.workDate || isoDate(0);
    if (workDate > isoDate(1)) throw new Error('Pick a date that has already happened');
    const town = String(d.town || '').trim().slice(0, 80) || null; const region = String(d.region || '').trim().slice(0, 40) || null;
    const tags = [...new Set(String(Array.isArray(d.tags) ? d.tags.join(',') : d.tags || '').split(',').map((t) => t.trim().replace(/^#/, '').toLowerCase().slice(0, 40)).filter(Boolean))].slice(0, 8);
    return { description, photos, workDate, town, region, tags, trade: d.trade && tradeOk(d.trade) ? cleanTrade(d.trade) : null, crewId: d.crewId || null };
  },
  /** Work tags ("panel upgrade") → Vibe hashtags ("panelupgrade"). */
  hashTags: (tags) => (tags || []).map((t) => t.replace(/[^a-z0-9]+/gi, '').toLowerCase()).filter(Boolean).slice(0, 8),
  /** Header numbers for a portfolio. */
  portfolio(entries = [], memberSince = null) {
    return { entries: entries.length, trades: new Set(entries.map((w) => w.trade).filter(Boolean)).size, towns: new Set(entries.map((w) => (w.town || '').trim().toLowerCase()).filter(Boolean)).size, vouched: entries.filter((w) => w.vouched).length, companyConfirmed: entries.filter((w) => w.company?.status === 'confirmed').length, memberSince };
  },
  credState(c) {
    if (!c.expiresOn) return { key: 'active', label: 'No expiry', cls: 'ok' };
    const d = daysUntil(c.expiresOn);
    if (d < 0) return { key: 'expired', label: `Expired ${fmtDate(c.expiresOn)}`, cls: 'bad' };
    if (d <= (c.reminderDays || 60)) return { key: 'expiring', label: `Expires in ${d}d`, cls: 'warn' };
    return { key: 'active', label: `Valid to ${fmtDate(c.expiresOn, { month: 'short', year: 'numeric' })}`, cls: 'ok' };
  },
  reminderDate(c) { return c.expiresOn && c.reminderDays ? new Date(new Date(c.expiresOn + 'T12:00:00').getTime() - c.reminderDays * DAY) : null; },
  engagementHours(g, entries) {
    const es = entries.filter((e) => e.engagementId === g.id);
    const confirmed = sum(es.filter((e) => e.status === 'confirmed'), (e) => e.hours), logged = sum(es, (e) => e.hours);
    return { confirmed, logged, pending: sum(es.filter((e) => e.status === 'pending'), (e) => e.hours), disputed: sum(es.filter((e) => e.status === 'disputed'), (e) => e.hours), reported: logged + (g.priorReportedHours || 0), entries: es, foremen: [...new Set(es.filter((e) => e.status === 'confirmed').map((e) => e.confirmedByName))] };
  },
  /** Which job requirements the worker visibly meets (simple, explainable — no AI). */
  jobFit(job, ctx) {
    if (!ctx) return [];
    const out = (job.requirements || []).map((r) => {
      const words = r.toLowerCase().replace(/^mt\s+/, '').split(/\s+/).filter((w) => w.length > 3 && !['preferred', 'experience', 'valid'].includes(w));
      const has = ctx.credentials.some((c) => Domain.credState(c).key !== 'expired' && words.filter((w) => c.name.toLowerCase().includes(w)).length >= Math.min(2, words.length));
      return { label: r, met: has ? true : null };
    });
    return out;
  },
};

// 8. store ------------------------------------------------------------------------
const LIVE = CONFIG.adapter === 'supabase';
const TERMS_VERSION = '2026-12-12';   // bump (and update /terms + /privacy dates) when the Terms or Privacy Policy change in a way people must re-accept
const ACCOUNTS = { worker: 'u_cody', employer: 'u_tess' };   // demo mode only
const S = {
  role: (() => { try { return localStorage.getItem('kallus.mvp1.role') === 'employer' ? 'employer' : 'worker'; } catch { return 'worker'; } })(), route: 'crew', params: [], loading: true, error: null,
  me: null, profiles: {}, crews: [], follows: [], employers: [],
  feed: null, feedTab: 'everyone', feedCat: 'all',
  post: null, comments: null, user: null, userPosts: null, conns: {}, connList: null, pymk: null, notifs: [], blocks: [], replyTo: null, userConn: null, myConn: null, workComments: {}, focusComment: null, search: { tab: 'all', q: '', trade: '', town: '', status: '' }, sr: null, sTowns: null, place: null,
  pp: null, jobs: null, apps: null, seeker: null, reach: null, seekers: null, myJobs: null, jobApps: {},
  jobTab: { worker: 'listings', employer: 'seekers' }, jobF: { trade: 'all', radius: 0, q: '', minPay: '' }, seekF: { trade: 'all', radius: 150, minHours: 0, verifiedOnly: false },
  dm: { draft: '', photo: null, warned: null, atBottom: true, scrollBottom: false, typingUntil: 0 }, dmInbox: null, cgInbox: null, dmThread: null, dmUnread: null,
  session: null, authTab: 'signin', authMsg: null, companyCode: null,
  confirm: null, confirmDispute: false, shared: null, compose: { photo: null, photos: [], crewId: null }, placeKnown: [], crewPage: null, crewPosts: null, sheet: null, lastLink: null, installEvt: null,
};
const meId = () => (LIVE ? S.session?.user?.id || null : ACCOUNTS[S.role]);
const isEmployer = () => (LIVE ? S.me?.kind === 'employer' : S.role === 'employer');
// Company sign-up switch: false = the Company (hiring only) option on Create account and onboarding shows greyed out
// as "Coming soon", and new members are Tradespeople. Existing Company accounts (kind 'employer') are unaffected.
// To reopen Company sign-up: set this to true AND set private.app_settings 'company_signup_enabled' to 'true' (migration 025).
const COMPANY_SIGNUP_ENABLED = false;
const companySoon = (kind) => !COMPANY_SIGNUP_ENABLED && kind !== 'employer';
// Tradesperson (v45): work status + Hiring switch. kind 'worker' = Tradesperson, 'employer' = Company (hiring only).
const WORK_STATUS = { self_employed: 'Self-employed', employed: 'Employed', open_to_work: 'Open to work', taking_jobs: 'Taking jobs' };
const isHiring = () => !isEmployer() && !!S.me?.hiring && !!S.me?.employerId;
const canPostJobs = () => isEmployer() || isHiring();
const statusBits = (u) => [WORK_STATUS[u?.workStatus] || '', u?.workStatus !== 'employed' ? u?.businessName || '' : ''].filter(Boolean);
const workLine = (u) => [tradeLabel(u?.trade) || '', ...statusBits(u)].filter(Boolean).join(' · ');
const hiringTag = (u) => (u?.kind === 'worker' && u?.hiring ? '<span class="pill hire tiny">Hiring</span>' : '');
const statusPill = (u) => (u?.workStatus === 'taking_jobs' || u?.workStatus === 'open_to_work' ? `<span class="pill ok tiny ws-pill">${WORK_STATUS[u.workStatus]}</span>` : '');
const demoTag = (t = 'Demo') => (LIVE ? '' : `<span class="demo">${t}</span>`);
const setState = (fn) => { fn(S); render(); };

// 9. view helpers -------------------------------------------------------------------
const icon = (id, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;
const seal = (v) => (v ? `<span class="vbadge" title="Verified: confirmed email + 3 completed-work entries with photos" aria-label="Verified">${icon('i-seal')}</span>` : '');
const avIn = (name, src) => (src ? `<img class="av-img" src="${esc(src)}" alt="" loading="lazy" decoding="async" data-ini="${esc(initials(name || '?'))}">` : esc(initials(name || '?')));
const av = (u, size = '') => `<a href="#/u/${esc(u.id)}" class="av ${size}${u.avatarUrl ? ' has-img' : ''}" style="background:${safeColor(u.color)}" aria-label="${esc(u.displayName)} profile"${u.id === meId() ? ' data-av-me' : ''}>${avIn(u.displayName, u.avatarUrl)}</a>`;
const avBox = (name, color, src, size = '', me = false) => `<div class="av ${size}${src ? ' has-img' : ''}" style="background:${safeColor(color)}" aria-hidden="true"${me ? ' data-av-me' : ''}>${avIn(name, src)}</div>`;
const avPickBtn = (label = 'Add photo', cls = 'btn small') => `<label class="${cls}">${icon('i-camera')} ${label}<input type="file" accept="image/*" class="sr-only" data-action="pick-avatar"></label>`;
const nameB = (u) => `<a href="#/u/${esc(u.id)}" class="name">${esc(u.displayName)}</a>${seal(u.badge?.verified)}`;
const isFollowing = (type, id) => S.follows.some((f) => f.targetType === type && f.targetId === id);
const followBtn = (type, id, label = '') => `<button class="follow" type="button" data-action="follow" data-type="${type}" data-id="${esc(id)}" aria-pressed="${isFollowing(type, id)}">${isFollowing(type, id) ? 'Following' : `Follow${label ? ' ' + esc(label) : ''}`}</button>`;
const pay = (j) => `$${j.payMin}–${j.payMax}${j.payUnit === 'hour' ? '/hr' : '/yr'}`;
const confirmUrl = (t) => `${CONFIG.publicBase}/c/${t}`;
const shareUrl = (t) => `${CONFIG.publicBase}/p/${t}`;
const skel = (n = 2) => Array.from({ length: n }, () => '<div class="skel"></div>').join('');
const empty = (t) => `<div class="empty">${t}</div>`;
const logoSq = (e) => `<div class="logo-sq" style="background:${safeColor(e?.color, '#222')};color:#f4f1ea" aria-hidden="true">${esc(initials(e?.name || '?'))}</div>`;
/** Real, scannable QR (byte mode, error correction M) of `text`, drawn as one SVG path with a 4-module quiet zone. */
function qr(text, label = 'QR code for this link', cls = 'share-qr') {
  let q; try { q = qrcode(0, 'M'); q.addData(String(text)); q.make(); } catch (e) { console.warn('qr', e); return ''; }
  const n = q.getModuleCount(), pad = 4, size = n + pad * 2; let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + pad} ${y + pad}h1v1h-1z`;
  return `<svg class="${cls}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(label)}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path fill="#111" d="${d}"/></svg>`;
}
const inCrew = (id) => (S.me?.crews || []).some((c) => c?.id === id);
// v100: co-leaders. leadsCrew = owner or crew_members.role 'leader' (day-to-day control); ownsCrew stays owner-only (delete, promote/demote, removing leaders).
const crewRef = (id) => (S.crewPage?.id === id ? S.crewPage : null) || (S.crews || []).find((x) => x.id === id) || null;
const leadsCrew = (id) => { const c = crewRef(id), me = meId(); if (!c || !me || isSystemCrew(c)) return false; if (c.created_by === me || c.isLeader) return true; return Array.isArray(c.leaderIds) && c.leaderIds.includes(me); };
const c0 = (t) => t?.crew?.created_by || null;
const ownsCrew = (id) => { const c = (S.crews || []).find((x) => x.id === id) || (S.crewPage?.id === id ? S.crewPage : null); return !!(c && meId() && c.created_by === meId()); };
const joinBtn = (id) => ownsCrew(id) ? '<span class="follow owner" title="You started this crew">Owner</span>' : `<button class="follow" type="button" data-action="crew-join" data-id="${esc(id)}" aria-pressed="${inCrew(id)}">${inCrew(id) ? 'Joined' : 'Join'}</button>`;
const byOrder = (a, b) => (a.sort_order ?? a.sortOrder ?? 1e6) - (b.sort_order ?? b.sortOrder ?? 1e6) || String(a.name).localeCompare(String(b.name));
/** Town / state / country inputs with typeahead. Type "Boise, ID" or pick a suggestion; anything else works too. */
function placeFields(p, pre, { required = true } = {}) {
  const lbl = (id) => `${pre}-${id}`;
  return `<div class="field"><label for="${lbl('c')}">Home town</label><input id="${lbl('c')}" name="city" class="input" data-place="${pre}" value="${esc(p.city || '')}" placeholder="Start typing your town" autocomplete="off" autocorrect="off" spellcheck="false" autocapitalize="words" enterkeyhint="done" maxlength="80" ${required ? 'required' : ''}></div>
    <div class="g2"><div class="field"><label for="${lbl('r')}">State / province</label><input id="${lbl('r')}" name="region" class="input" value="${esc(p.region || '')}" placeholder="MT" autocomplete="off" maxlength="40"></div>
      <div class="field"><label for="${lbl('k')}">Country (optional)</label><input id="${lbl('k')}" name="country" class="input" value="${esc(p.country && p.country !== 'US' ? p.country : '')}" placeholder="US" autocomplete="off" maxlength="56"></div></div>
    <datalist id="place-list">${placeMatches(p.city || '', S.placeKnown, 6).map((m) => `<option value="${esc(placeLabel(m))}"></option>`).join('')}</datalist>`;
}
const crewKind = (c) => (c.kind === 'passion' ? 'Passion crew' : esc(tradeLabel(c.trade) || 'Trade crew'));

// 10a. Messages ------------------------------------------------------------------------
const MSG_SVG = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 11.4c0 4.3-3.8 7.7-8.5 7.7-1.2 0-2.3-.2-3.3-.6l-5 1.3 1.4-3.9c-.9-1.3-1.5-2.8-1.5-4.5 0-4.3 3.8-7.7 8.4-7.7s8.5 3.4 8.5 7.7z"/></svg>';
const reachNew = () => (isEmployer() ? 0 : (S.reach || []).filter((r) => r.status === 'sent').length);
const dmBadge = () => (S.dmUnread?.chats || 0) + (S.dmUnread?.requests || 0) + (S.dmUnread?.crews || 0) + reachNew();
function msgBtn() {
  if (!meId()) return ''; const n = dmBadge();
  return `<a class="iconbtn bell msgs" href="#/messages" aria-label="Messages${n ? `, ${n} unread` : ''}">${MSG_SVG}${n ? `<span class="dotn">${n > 9 ? '9+' : n}</span>` : ''}</a>`;
}
const canMessage = (u) => !!(u?.id && meId() && u.id !== meId() && !isBlocked(u.id));
const messageBtn = (u) => (canMessage(u) ? `<a class="btn small ghost msg-btn" href="#/messages/to/${esc(u.id)}" aria-label="Message ${esc(u.displayName || '')}">${MSG_SVG} Message</a>` : '');
const msgIcon = (u) => (canMessage(u) ? `<a class="iconbtn msg-ic" href="#/messages/to/${esc(u.id)}" aria-label="Message ${esc(u.displayName || '')}" title="Message">${MSG_SVG}</a>` : '');
function dmTime(iso, long = false) {
  if (!iso) return ''; const d = new Date(iso), now = new Date(), t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = Math.floor((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  if (days === 0) return long ? `Today ${t}` : t;
  if (days === 1) return long ? `Yesterday ${t}` : 'Yesterday';
  if (days < 7) return long ? `${d.toLocaleDateString([], { weekday: 'long' })} ${t}` : d.toLocaleDateString([], { weekday: 'short' });
  return long ? `${d.toLocaleDateString([], { month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })} ${t}` : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}
const linkify = (h) => h.replace(/\b(https:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, '<a href="$1" target="_blank" rel="noopener noreferrer nofollow">$1</a>');
function meMsgCard() {
  const n = dmBadge(), req = S.dmUnread?.requests || 0;
  return `<a class="card section me-conn" href="#/messages"><div class="row between"><div class="row" style="gap:10px"><span class="cicon sm msg-cicon">${MSG_SVG}</span><div><h3 style="margin:0">Messages</h3><div class="xs muted">${n ? `<b style="color:var(--gold-t)">${n} unread</b>${req ? ` · ${req} request${req > 1 ? 's' : ''}` : ''}` : 'Direct messages with your people'}</div></div></div><span class="muted" aria-hidden="true">›</span></div></a>`;
}
function viewMessages() {
  const p0 = S.params[0];
  if (p0 === 'ro') return viewReachThread(S.params[1]);
  if (p0 && p0 !== 'requests' && p0 !== 'crews') return viewThread();
  return viewInbox(p0 === 'requests' ? 'requests' : p0 === 'crews' ? 'crews' : 'chats');
}
function dmRow(t) {
  const o = t.other || { displayName: 'Kallus member' }, mine = t.lastSenderId === meId();
  return `<a class="dm-row${t.unread ? ' unread' : ''}" href="#/messages/${esc(t.id)}">${avBox(o.displayName, o.color, o.avatarUrl)}
    <div class="grow" style="min-width:0"><div class="row between" style="gap:8px"><span class="sm name ell">${esc(o.displayName)}${seal(o.badge?.verified)}</span><span class="xs muted dm-t">${dmTime(t.lastAt)}</span></div>
    <div class="xs dm-prev ell">${t.status === 'request' ? '<span class="pill tiny">Request</span> ' : ''}${mine ? 'You: ' : ''}${esc(t.preview || '')}</div></div>${t.unread ? '<span class="udot" aria-label="Unread"></span>' : ''}</a>`;
}
function reachRow(r) {
  const emp = isEmployer(), who = emp ? r.worker : r.sender, isNew = !emp && r.status === 'sent';
  return `<a class="dm-row${isNew ? ' unread' : ''}" href="#/messages/ro/${esc(r.id)}">${emp && who ? avBox(who.displayName, who.color, who.avatarUrl) : logoSq(r.employer)}
    <div class="grow" style="min-width:0"><div class="row between" style="gap:8px"><span class="sm name ell">${esc(emp ? who?.displayName || 'Worker' : r.employer?.name || 'Employer')}</span><span class="xs muted dm-t">${dmTime(r.createdAt)}</span></div>
    <div class="xs dm-prev ell"><span class="pill tiny emp">Employer message</span> ${emp ? 'You: ' : ''}${esc(r.message || '')}</div></div>${isNew ? '<span class="udot" aria-label="New"></span>' : ''}</a>`;
}
function cgRow(c) {
  const l = c.last, mine = l && l.senderId === meId();
  return `<a class="dm-row cg-row${c.unread && !c.muted ? ' unread' : ''}" href="#/messages/g.${esc(c.id)}">${crewIcon(c, 'md')}
    <div class="grow" style="min-width:0"><div class="row between" style="gap:8px"><span class="sm name ell">${esc(c.name)}</span><span class="xs muted dm-t">${l ? dmTime(l.at) : ''}</span></div>
    <div class="xs dm-prev ell">${l ? `${mine ? 'You' : esc(l.sender || 'Someone')}: ${esc(l.preview || '')}` : `${c.memberCount} member${c.memberCount === 1 ? '' : 's'} · Say hi`}</div></div>${c.muted ? `<span class="muted cg-mute-i" title="Muted" aria-label="Muted">${icon('i-bell')}</span>` : ''}${c.unread && !c.muted ? '<span class="udot" aria-label="Unread"></span>' : c.unread ? `<span class="xs muted">${c.unread}</span>` : ''}</a>`;
}
// Message requests row at the top of Chats, so a request from someone you're not connected with can't be missed.
function dmReqRow(reqs) {
  if (!reqs.length) return '';
  const n = reqs.length, nw = [...reqs].sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)))[0];
  const name = nw.other?.displayName || 'Kallus member', prev = nw.preview || 'Sent you a message';
  return `<a class="card dm-reqs" href="#/messages/requests" aria-label="Message requests, ${n}. Newest from ${esc(name)}. Open to accept or decline."><span class="dm-reqs-ic">${MSG_SVG}<span class="dm-reqs-n">${n > 99 ? '99+' : n}</span></span>
    <span class="grow" style="min-width:0"><span class="sm name dm-reqs-t">Message requests (${n})</span><span class="xs dm-reqs-p ell">${esc(name)}: ${esc(prev)}</span><span class="xs dm-reqs-h">Tap to see ${n > 1 ? 'them' : 'it'} and accept or decline</span></span><span class="dm-reqs-go" aria-hidden="true">&rsaquo;</span></a>`;
}
function viewInbox(tab) {
  const list = S.dmInbox, reqs = (list || []).filter((t) => t.status === 'request'), chats = (list || []).filter((t) => t.status !== 'request');
  const rows = [...chats.map((t) => ({ at: t.lastAt, h: dmRow(t) })), ...(S.reach || []).map((r) => ({ at: r.createdAt, h: reachRow(r) }))].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const seg = `<div class="seg dm-seg" role="group" aria-label="Inbox"><button type="button" data-action="dm-tab" data-tab="chats" aria-pressed="${tab === 'chats'}">Chats</button><button type="button" data-action="dm-tab" data-tab="crews" aria-pressed="${tab === 'crews'}">Crews${S.dmUnread?.crews ? ` <span class="pill bad tiny">${S.dmUnread.crews > 99 ? '99+' : S.dmUnread.crews}</span>` : ''}</button><button type="button" data-action="dm-tab" data-tab="requests" aria-pressed="${tab === 'requests'}">Requests${reqs.length ? ` <span class="pill bad tiny">${reqs.length}</span>` : ''}</button></div>`;
  const body = tab === 'crews' ? (!S.cgInbox ? skel(3) : S.cgInbox.length ? `<p class="xs muted" style="margin:0 2px 8px">One chat per crew. Everyone in the crew can see it, and leaving the crew takes you out of the chat.</p><div class="card dm-list">${S.cgInbox.map(cgRow).join('')}</div>` : empty(`You’re not in a crew yet. Join one and its chat shows up here.<br><a class="btn small gold" style="margin-top:10px" href="#/crews">${icon('i-crew')} Find a crew</a>`))
    : !list ? skel(3) : tab === 'requests'
    ? (reqs.length ? `<p class="xs muted" style="margin:0 2px 8px">From people you’re not connected with. They won’t know you’ve read it unless you accept.</p><div class="card dm-list">${reqs.map(dmRow).join('')}</div>` : empty('No message requests. When someone you’re not connected with messages you, it lands here first.'))
    : dmReqRow(reqs) + (rows.length ? `<div class="card dm-list">${rows.map((x) => x.h).join('')}</div>` : reqs.length ? `<p class="xs muted dm-reqs-none">No other chats yet. Message a connection from their profile.</p>` : empty(`No messages yet. Message a connection from their profile.<br><a class="btn small gold" style="margin-top:10px" href="#/connections">${icon('i-crew')} Your connections</a>`));
  return `<div class="vibe-head" style="margin:2px 2px 12px"><h2 style="font-size:20px;margin:0">Messages</h2><p class="xs muted" style="margin:2px 0 0">Talk shop with your people.</p></div>${seg}<div style="margin-top:12px">${body}</div>`;
}
function dmBubble(m, t, isLastMine) {
  const mine = m.senderId === meId(), del = !!m.deletedAt;
  const ph = m.photo && !del ? (m.photo.type === 'missing' ? '<div class="bub-ph missing xs muted">Photo unavailable</div>' : `<button class="bub-ph" type="button" data-action="dm-photo" data-id="${esc(m.id)}" aria-label="Open photo">${photoHtml(m.photo, false)}</button>`) : '';
  const seen = isLastMine ? (m.pending ? 'Sending…' : t.otherReadAt && Date.parse(t.otherReadAt) >= Date.parse(m.createdAt) ? 'Seen' : t.otherStatus === 'request' ? 'Sent as a request' : 'Delivered') : '';
  return `<div class="bub-row ${mine ? 'me' : 'them'}"><div class="bub ${mine ? 'me' : 'them'}${del ? ' del' : ''}${ph && !m.body ? ' photo-only' : ''}${m.pending ? ' pending' : ''}" ${del || m.pending ? '' : `data-action="dm-msg" data-id="${esc(m.id)}" role="button" tabindex="0"`} title="${esc(dmTime(m.createdAt, true))}">${del ? '<span class="xs">Message deleted</span>' : `${ph}${m.body ? `<div class="bub-t">${linkify(esc(m.body))}</div>` : ''}`}</div></div>${seen ? `<div class="seen xs muted">${seen}</div>` : ''}`;
}
function cgBubble(m, prev, t) {
  const mine = m.senderId === meId(), del = !!m.deletedAt, s = m.sender || { id: m.senderId, displayName: 'Former member', color: '#555' };
  const ph = m.photo && !del ? (m.photo.type === 'missing' ? '<div class="bub-ph missing xs muted">Photo unavailable</div>' : `<button class="bub-ph" type="button" data-action="dm-photo" data-id="${esc(m.id)}" aria-label="Open photo">${photoHtml(m.photo, false)}</button>`) : '';
  const run = !!prev && prev.senderId === m.senderId && Date.parse(m.createdAt) - Date.parse(prev.createdAt) < 3e5;
  const bub = `<div class="bub ${mine ? 'me' : 'them'}${del ? ' del' : ''}${ph && !m.body ? ' photo-only' : ''}${m.pending ? ' pending' : ''}" ${del || m.pending ? '' : `data-action="dm-msg" data-id="${esc(m.id)}" role="button" tabindex="0"`} title="${esc(dmTime(m.createdAt, true))}">${del ? `<span class="xs">${m.pending ? '' : 'Message deleted'}</span>` : `${ph}${m.body ? `<div class="bub-t">${linkify(esc(m.body))}</div>` : ''}`}</div>`;
  if (mine) return `<div class="bub-row me${run ? ' run' : ''}">${bub}</div>${m.pending ? '<div class="seen xs muted">Sending…</div>' : ''}`;
  return `<div class="bub-row them grp${run ? ' run' : ''}">${av(s, 'sm')}<div class="grp-col">${run ? '' : `<div class="bub-who xs">${esc(s.displayName)}</div>`}${bub}</div></div>`;
}
function viewCrewThread() {
  const t = S.dmThread, c = t.crew || {}, ms = t.messages || [];
  let prev = null; const items = ms.map((m) => { const gap = !prev || Date.parse(m.createdAt) - Date.parse(prev.createdAt) > 3600e3; const h = `${gap ? `<div class="dm-day xs muted">${dmTime(m.createdAt, true)}</div>` : ''}${cgBubble(m, gap ? null : prev, t)}`; prev = m; return h; }).join('');
  const head = `<div class="dm-head"><a class="row grow" style="gap:10px;min-width:0;color:inherit;text-decoration:none" href="${crewHref(c)}">${crewIcon(c, 'md')}<span style="min-width:0"><span class="sm name ell" style="display:block">${esc(c.name || 'Crew')}</span><span class="xs muted ell" style="display:block">${c.memberCount || 0} member${c.memberCount === 1 ? '' : 's'}${t.muted ? ' · Muted' : ''}</span></span></a>
    <button class="iconbtn" type="button" data-action="dm-menu" aria-label="Chat options">${icon('i-more')}</button></div>`;
  const typing = t.typing || S.dm.typingUntil > Date.now(), who = t.typingName || S.dm.typingName || '';
  const foot = t.chatMuted ? '<div class="dm-note sm muted">The crew owner muted you in this chat. You can still read it.</div>'
    : `${S.dm.warned ? '<div class="dm-warn xs">Heads up: this message has wording that may break Kallus community rules. Tap send again to send it anyway.</div>' : ''}
    <form data-form="dm-send" class="dm-composer" id="dm-composer">
      ${dmAttach()}
      <div class="dm-bar"><label class="iconbtn dm-cam" aria-label="Add a photo">${icon('i-camera')}<input type="file" accept="image/*" class="sr-only" data-action="dm-pick-photo"></label>
      <label for="dm-in" class="sr-only">Message</label><textarea id="dm-in" name="body" rows="1" maxlength="2000" placeholder="Message ${esc(c.name || 'the crew')}" autocomplete="off" enterkeyhint="send">${esc(S.dm.draft)}</textarea>
      <button class="iconbtn send dm-send" type="submit" aria-label="Send">${icon('i-send')}</button></div></form>`;
  return `<div class="dm-thread cg-thread">${head}
    <div class="dm-msgs" id="dm-msgs">${ms.length ? '' : `<div class="dm-empty">${crewIcon(c, 'lg')}<div class="sm name" style="margin-top:8px">${esc(c.name || 'Crew')}</div><p class="xs muted" style="margin:4px 0 0">Everyone in this crew can see this chat. Say hi. Photos work too.</p></div>`}${items}
      <div class="bub-row them grp" id="dm-typing" ${typing ? '' : 'hidden'}><div class="bub them typing" aria-label="Someone is typing"><span></span><span></span><span></span></div><span class="xs muted" id="dm-typing-n">${who ? `${esc(who)} is typing` : ''}</span></div></div>
    <div class="dm-foot" id="dm-foot">${foot}</div></div>`;
}
function viewThread() {
  const t = S.dmThread; if (!t) return S.dmGone ? empty(`This chat isn’t available. You may have left the crew, or the conversation is gone.<br><a class="btn small gold" style="margin-top:10px" href="#/messages">Back to messages</a>`) : `<div class="dm-thread">${skel(2)}</div>`;
  if (t.kind === 'crew') return viewCrewThread();
  const o = t.other || { displayName: 'Kallus member' }, first = esc((o.displayName || '').split(' ')[0] || 'They');
  const ms = t.messages || [], lastMine = [...ms].reverse().find((m) => m.senderId === meId());
  let prev = null; const items = ms.map((m) => { const gap = !prev || Date.parse(m.createdAt) - Date.parse(prev.createdAt) > 3600e3; prev = m; return `${gap ? `<div class="dm-day xs muted">${dmTime(m.createdAt, true)}</div>` : ''}${dmBubble(m, t, m === lastMine)}`; }).join('');
  const head = `<div class="dm-head"><a class="row grow" style="gap:10px;min-width:0;color:inherit;text-decoration:none" href="${o.id ? `#/u/${esc(o.id)}` : '#/messages'}">${avBox(o.displayName, o.color, o.avatarUrl)}<span style="min-width:0"><span class="sm name ell" style="display:block">${esc(o.displayName)}${seal(o.badge?.verified)}</span><span class="xs muted ell" style="display:block">${esc([o.title, o.city].filter(Boolean).join(' · ') || 'Kallus member')}</span></span></a>
    <button class="iconbtn" type="button" data-action="dm-menu" aria-label="Options for this conversation">${icon('i-more')}</button></div>`;
  const typing = t.typing || S.dm.typingUntil > Date.now();
  let foot;
  if (t.status === 'request') foot = `<div class="card dm-req"><p class="sm" style="margin:0 0 10px"><b>${esc(o.displayName)}</b> isn’t one of your connections. Accept to reply. They won’t know you’ve seen this unless you do.</p><div class="row wrap" style="gap:8px"><button class="btn small gold" type="button" data-action="dm-accept">Accept</button><button class="btn small ghost" type="button" data-action="dm-decline">Decline</button><button class="btn small ghost bad" type="button" data-action="block-user" data-id="${esc(o.id)}" data-name="${esc(o.displayName)}">Block</button></div></div>`;
  else if (t.blockedByMe) foot = `<div class="dm-note sm muted">You blocked ${esc(o.displayName)}. <button class="clink" type="button" data-action="unblock-user" data-id="${esc(o.id)}" data-name="${esc(o.displayName)}">Unblock</button></div>`;
  else if (t.blocked) foot = '<div class="dm-note sm muted">You can’t message this person.</div>';
  else if (t.otherStatus === 'declined') foot = `<div class="dm-note sm muted">${first} isn’t accepting messages from you.</div>`;
  else foot = `${S.dm.warned ? '<div class="dm-warn xs">Heads up: this message has wording that may break Kallus community rules. Tap send again to send it anyway.</div>' : ''}
    <form data-form="dm-send" class="dm-composer" id="dm-composer">
      ${dmAttach()}
      <div class="dm-bar"><label class="iconbtn dm-cam" aria-label="Add a photo">${icon('i-camera')}<input type="file" accept="image/*" class="sr-only" data-action="dm-pick-photo"></label>
      <label for="dm-in" class="sr-only">Message</label><textarea id="dm-in" name="body" rows="1" maxlength="2000" placeholder="${t.otherStatus === 'request' ? 'Add to your request…' : 'Message'}" autocomplete="off" enterkeyhint="send">${esc(S.dm.draft)}</textarea>
      <button class="iconbtn send dm-send" type="submit" aria-label="Send">${icon('i-send')}</button></div></form>`;
  return `<div class="dm-thread">${head}
    <div class="dm-msgs" id="dm-msgs">${ms.length ? '' : `<div class="dm-empty">${avBox(o.displayName, o.color, o.avatarUrl, 'lg')}<div class="sm name" style="margin-top:8px">${esc(o.displayName)}</div><p class="xs muted" style="margin:4px 0 0">${t.otherStatus === 'request' ? `You’re not connected yet, so your first message goes to ${first}’s requests.` : 'Say hi. Photos work too.'}</p></div>`}${items}
      ${t.otherStatus === 'request' && ms.some((m) => m.senderId === meId()) ? `<div class="dm-day xs muted">Sent as a message request. ${first} will see it once they accept.</div>` : ''}
      <div class="bub-row them" id="dm-typing" ${typing ? '' : 'hidden'}><div class="bub them typing" aria-label="${first} is typing"><span></span><span></span><span></span></div></div></div>
    <div class="dm-foot" id="dm-foot">${foot}</div></div>`;
}
function viewReachThread(id) {
  const r = (S.reach || []).find((x) => x.id === id); if (!r) return S.reach ? empty('That message isn’t here anymore.') : skel(2);
  const emp = isEmployer(), who = emp ? r.worker : r.sender, other = emp ? r.workerId : r.senderId;
  const head = `<div class="dm-head">${emp && who ? avBox(who.displayName, who.color, who.avatarUrl) : logoSq(r.employer)}<span class="grow" style="min-width:0"><span class="sm name ell" style="display:block">${esc(emp ? who?.displayName || 'Worker' : r.employer?.name || 'Employer')}${!emp && r.employer?.verified ? ' <span class="pill ok tiny">Verified employer</span>' : ''}</span><span class="xs muted ell" style="display:block">Employer message${emp ? '' : ` · from ${esc(who?.displayName || '')}`}${r.job ? ` · re: ${esc(r.job.title)}` : ''}</span></span></div>`;
  const status = r.status === 'sent' ? (emp ? 'Waiting for a reply' : '') : r.status === 'interested' ? (emp ? 'They’re interested' : 'You said you’re interested') : (emp ? 'They declined' : 'You declined');
  const act = !emp && r.status === 'sent' ? `<div class="row wrap" style="gap:8px;justify-content:center"><button class="btn small ok" type="button" data-action="reach-respond" data-id="${esc(r.id)}" data-status="interested">I’m interested</button><button class="btn small ghost" type="button" data-action="reach-respond" data-id="${esc(r.id)}" data-status="declined">Not now</button></div>`
    : r.status === 'interested' && other ? `<div style="text-align:center"><a class="btn small gold" href="#/messages/to/${esc(other)}">${MSG_SVG} Message ${esc((emp ? who?.displayName : who?.displayName) || '')}</a></div>` : '';
  return `<div class="dm-thread">${head}<div class="dm-msgs"><div class="dm-day xs muted">${dmTime(r.createdAt, true)}</div>
    <div class="bub-row ${emp ? 'me' : 'them'}"><div class="bub ${emp ? 'me' : 'them'}"><div class="bub-t">${esc(r.message || '')}</div></div></div>
    ${status ? `<div class="dm-day xs muted">${status}</div>` : ''}</div><div class="dm-foot static">${act}<p class="xs muted" style="text-align:center;margin:10px 0 0">${emp ? 'Reach-outs go to tradespeople who are open to work. Once they say they’re interested you can message them directly.' : 'Say you’re interested and they get your contact info, and you can message each other here.'}</p></div></div>`;
}

// 10. chrome --------------------------------------------------------------------------
const BARE = ['confirm', 'share', 'auth', 'onboard', 'consent'];
const SUB = { help: 'How Kallus works', everyone: 'Everyone on Kallus', admin: 'Admin', messages: 'Messages', post: 'Post', u: 'Profile', job: 'Job', compose: 'New post', crews: 'Crew', connections: 'Connections', search: 'Search', place: 'Place' };
function tabs() {
  // cleanup (v28): workers get Search in the bar; Jobs lives in Me and the side nav
  if (!isEmployer()) return [{ r: 'crew', l: 'Proof', i: 'i-crew' }, { r: 'search', l: 'Search', i: 'i-search' }, { r: 'compose', l: 'Post', i: 'i-plus', plus: true }, { r: 'passport', l: 'Passport', i: 'i-passport' }, { r: 'me', l: 'Me', i: 'i-user' }];
  return [{ r: 'crew', l: 'Proof', i: 'i-crew' }, { r: 'jobs', l: 'Jobs', i: 'i-jobs' }, { r: 'compose', l: 'Post', i: 'i-plus', plus: true },
    isEmployer() ? { r: 'company', l: 'Company', i: 'i-briefcase-plus' } : { r: 'passport', l: 'Passport', i: 'i-passport' }, { r: 'me', l: 'Me', i: 'i-user' }];
}
function renderChrome() {
  const bare = BARE.includes(S.route) || ((S.route === 'help' || S.route === 'schools') && !meId());   // How Kallus works / For trade schools are public: signed out they get no app chrome
  document.body.classList.toggle('bare', bare);
  ['top', 'tabbar', 'side', 'aside'].forEach((id) => (document.getElementById(id).style.display = bare ? 'none' : ''));
  document.getElementById('view').classList.toggle('bare', bare);
  document.getElementById('shell').classList.toggle('no-aside', S.route !== 'crew' || bare);
  if (bare) return;
  const unread = (isEmployer() ? 0 : (S.reach || []).filter((r) => r.status === 'sent').length) + connIncoming().length;
  const cur = (r) => (S.route === r ? 'aria-current="page"' : '');
  document.getElementById('tabbar').innerHTML = tabs().map((t) => `<a href="#/${t.r === 'crew' ? 'proof' : t.r}" ${cur(t.r)} class="${t.plus ? 'plus' : ''}" aria-label="${t.l}">${t.plus ? `<span class="b">${icon(t.i)}</span>` : icon(t.i)}${t.plus ? '' : `<span>${t.l}</span>`}${t.r === 'me' && unread ? `<span class="dotn">${unread}</span>` : ''}</a>`).join('');
  const sub = (S.route === 'crews' && !S.params[0] ? 'Crews' : SUB[S.route]);
  document.getElementById('top').innerHTML = sub
    ? `<button class="iconbtn" data-action="back" type="button" aria-label="Back">${icon('i-back')}</button><h1 class="title">${sub}</h1><span class="sp"></span>${demoTag('Demo data')}${searchBtn()}${msgBtn()}${bellBtn()}`
    : `<a class="logo" href="#/proof" aria-label="Kallus home"><svg aria-hidden="true"><use href="#i-logo"/></svg><span class="wordmark">KALLUS</span></a><span class="sp"></span>${searchBtn()}${msgBtn()}${bellBtn()}${LIVE ? '' : `
       <button class="role-chip" data-action="toggle-role" type="button" aria-label="Demo data. Switch demo role, currently ${S.role}">Demo · ${isEmployer() ? 'Employer' : 'Worker'}</button>`}`;
  document.getElementById('side').innerHTML = `<a class="logo" href="#/proof"><svg aria-hidden="true"><use href="#i-logo"/></svg><span class="wordmark">KALLUS</span></a>
    ${[...tabs().filter((t) => !t.plus && t.r !== 'search'), ...(isEmployer() ? [] : [{ r: 'jobs', l: 'Jobs', i: 'i-jobs' }])].map((t) => `<a class="nav" href="#/${t.r === 'crew' ? 'proof' : t.r}" ${cur(t.r)}>${icon(t.i)}${t.l}${t.r === 'me' && unread ? ` <span class="pill bad" style="margin-left:auto">${unread}</span>` : ''}</a>`).join('')}
    ${meId() ? `<a class="nav" href="#/search" ${cur('search')}>${icon('i-search')}Search</a><a class="nav" href="#/messages" ${cur('messages')}>${MSG_SVG}Messages${dmBadge() ? ` <span class="pill bad" style="margin-left:auto">${dmBadge()}</span>` : ''}</a><button class="nav" type="button" data-action="open-notifs">${icon('i-bell')}Notifications${notifUnread() ? ` <span class="pill bad" style="margin-left:auto">${notifUnread()}</span>` : ''}</button><a class="nav" href="#/connections" ${cur('connections')}>${icon('i-crew')}Connections</a>` : ''}
    <a class="btn gold post-btn" href="#/compose">${icon('i-plus')} Post to Proof</a>
    <div class="foot">${LIVE ? '' : `<div class="seg" role="group" aria-label="Demo role">${['worker', 'employer'].map((r) => `<button type="button" data-action="set-role" data-role="${r}" aria-pressed="${S.role === r}">${r === 'worker' ? 'Worker' : 'Employer'}</button>`).join('')}</div>`}
      <div class="xs muted">${S.me ? `Signed in as <b style="color:var(--ink)">${esc(S.me.displayName)}</b>` : ''}</div>${LIVE ? '<button class="btn small ghost" type="button" data-action="sign-out" style="justify-self:start">Sign out</button>' : '<span class="demo" style="justify-self:start">Demo data · invented people</span>'}</div>`;
  document.getElementById('aside').innerHTML = S.route === 'crew' && !bare ? asideCrew() : '';
}
function asideCrew() {
  const b = S.me?.badge;
  return `<div class="stack">
    ${!isEmployer() && b ? `<div class="card"><div class="row between"><h3>Your badge</h3>${b.verified ? '<span class="pill gold">Verified</span>' : `<span class="pill">${b.criteria.filter((c) => c.met).length}/${b.criteria.length}</span>`}</div><div class="muted xs" style="margin-top:6px">${b.verified ? 'Shows on every post and application.' : 'Finish the checklist in Passport to earn it.'}</div><a class="btn small block" style="margin-top:10px" href="#/passport">Open Passport</a></div>` : ''}
    <div class="card"><div class="row between" style="margin-bottom:8px"><h3>Crews</h3><a class="xs start-link" href="#/crews/new">${icon('i-plus')} Start a crew</a></div>${S.crews.map((c) => `<div class="row" style="padding:7px 0"><a class="row grow" style="gap:10px;color:inherit;text-decoration:none" href="${crewHref(c)}">${crewIcon(c, 'sm')}<span class="grow"><span class="sm name" style="display:block">${esc(c.name)}</span><span class="xs muted">${crewKind(c)} · ${c.memberCount} member${c.memberCount === 1 ? '' : 's'}</span></span></a>${joinBtn(c.id)}</div>`).join('')}</div>
    <div class="card"><h3 style="margin-bottom:8px">Trades</h3><div class="row wrap">${Object.entries(TRADES).map(([k, v]) => `<button class="chip" type="button" data-action="follow" data-type="trade" data-id="${k}" aria-pressed="${isFollowing('trade', k)}">${esc(v)}</button>`).join('')}</div></div>
    <p class="xs muted" style="padding:0 4px">No ads. Real names. Report anything that isn’t right.</p></div>`;
}

// Empty feed: point people at Everyone instead of a dead end.
function emptyNext(title, line, href, cta, action = '') {
  return `<div class="empty2"><b>${esc(title)}</b><span class="sm muted">${esc(line)}</span>${href ? `<a class="btn small gold" href="${href}">${esc(cta)}</a>` : `<button class="btn small gold" type="button" ${action}>${esc(cta)}</button>`}</div>`;
}
function ppNudge() {   // the Passport as the next step after posting (dismissible)
  if (isEmployer() || !S.me || S.me.badge?.verified || !meId() || localStorage.getItem('kallus.ppNudge.' + meId())) return '';
  if (!(S.feed || []).some((p) => p.author?.id === meId())) return '';
  return `<div class="pp-nudge">${icon('i-passport')}<a class="grow" href="#/passport"><b class="sm">Build your Passport</b><span class="xs muted">Turn your posts into proof of work.</span></a><button class="iconbtn" type="button" data-action="pp-nudge-x" aria-label="Dismiss">${icon('i-x')}</button></div>`;
}
function feedEmpty() {
  if (S.feedTab === 'everyone') return emptyNext('Nothing here yet', 'Share the first job.', '#/compose', 'New post');
  const t = { following: ['Follow people and crews', 'Their posts show up here.'], connections: ['No posts from connections yet', 'Connect with people you’ve worked with.'], nearby: ['Quiet around here', 'Nobody nearby has posted yet.'] }[S.feedTab] || ['Nothing here yet', ''];
  return emptyNext(t[0], t[1], '', 'See everyone', 'data-action="feed-tab" data-tab="everyone"');
}
function feedEmptyV27() {
  if (S.feedTab === 'everyone') return empty(`No posts yet. Be the first. <a class="btn small gold" style="margin-top:10px" href="#/compose">${icon('i-plus')} Post to Proof</a>`);
  const why = { following: 'You’re not following anyone yet, so this tab is quiet.', connections: 'No posts from your connections yet.', trades: 'No posts in your trades yet.', nearby: 'No posts near you yet.' }[S.feedTab] || 'Nothing here yet.';
  return empty(`${why}<br><button class="btn small gold" type="button" style="margin-top:10px" data-action="feed-tab" data-tab="everyone">See everyone’s posts</button>`);
}
// 10b. Social layer (migration 011): connections, comments, notifications ---------------------
const PYMK_TABS = ['everyone', 'following', 'connections'];
const connState = (id) => (S.conns || {})[id] || 'none';
const connIncoming = () => Object.entries(S.conns || {}).filter(([, v]) => v === 'incoming').map(([k]) => k);
const isBlocked = (id) => (S.blocks || []).includes(id);
/** One primary button per person: Connect → Pending → Connected (Accept when they asked first). */
function connectBtn(u, cls = '') {
  if (!u?.id || !meId() || u.id === meId() || isBlocked(u.id)) return '';
  const st = connState(u.id), n = esc(u.displayName || '');
  if (st === 'connected') return `<button class="btn small ghost conn-btn on ${cls}" type="button" data-action="conn-menu" data-id="${esc(u.id)}" data-name="${n}" aria-label="Connected with ${n}">${icon('i-check')} Connected</button>`;
  if (st === 'outgoing') return `<button class="btn small ghost conn-btn ${cls}" type="button" data-action="conn-cancel" data-id="${esc(u.id)}" data-name="${n}" aria-label="Request sent to ${n}. Tap to cancel">Pending</button>`;
  if (st === 'incoming') return `<button class="btn small gold conn-btn ${cls}" type="button" data-action="conn-accept" data-id="${esc(u.id)}" data-name="${n}" aria-label="Accept ${n}’s request">Accept</button>`;
  return `<button class="btn small gold conn-btn ${cls}" type="button" data-action="conn-add" data-id="${esc(u.id)}" data-name="${n}" aria-label="Connect with ${n}">${icon('i-plus')} Connect</button>`;
}
/** Compact version for post headers: hidden once you're connected. */
function connectPill(u) {
  if (!u?.id || !meId() || u.id === meId()) return '';
  const st = connState(u.id); if (st === 'connected') return '';
  if (st === 'outgoing') return `<button class="follow" type="button" data-action="conn-cancel" data-id="${esc(u.id)}" data-name="${esc(u.displayName)}" aria-pressed="true">Pending</button>`;
  if (st === 'incoming') return `<button class="follow gold" type="button" data-action="conn-accept" data-id="${esc(u.id)}" data-name="${esc(u.displayName)}">Accept</button>`;
  return `<button class="follow" type="button" data-action="conn-add" data-id="${esc(u.id)}" data-name="${esc(u.displayName)}">Connect</button>`;
}
const pymkReason = (x) => (x.sharedCrews ? `${x.sharedCrews} crew${x.sharedCrews > 1 ? 's' : ''} in common` : x.sameTrade ? `Also ${esc(tradeLabel(x.user.trade) || 'in your trade')}` : x.sameTown ? `Also in ${esc(x.user.city)}` : x.mutual ? `${x.mutual} mutual connection${x.mutual > 1 ? 's' : ''}` : 'New on Kallus');
const PYMK_HIDE = 'kallus.pymk.hidden';
const pymkHidden = () => { try { return JSON.parse(localStorage.getItem(PYMK_HIDE) || '[]'); } catch { return []; } };
function pymkCards(list) {
  const hide = new Set(pymkHidden());
  return (list || []).filter((x) => x.user && !hide.has(x.user.id) && connState(x.user.id) !== 'connected').map((x) => `<div class="pcard">
    <button class="pcard-x" type="button" data-action="pymk-hide" data-id="${esc(x.user.id)}" aria-label="Hide ${esc(x.user.displayName)}">${icon('i-x')}</button>
    <a href="#/u/${esc(x.user.id)}" class="pcard-link">${avBox(x.user.displayName, x.user.color, x.user.avatarUrl, 'lg')}<div class="sm name pcard-n">${esc(x.user.displayName)}${seal(x.user.badge?.verified)}</div>
    <div class="xs muted pcard-t">${esc(x.user.title || tradeLabel(x.user.trade) || '')}</div><div class="xs pcard-r">${pymkReason(x)}</div></a>${connectBtn(x.user, 'block')}</div>`).join('');
}
function pymkRow() {
  if (!meId() || !S.pymk?.length) return '';
  const cards = pymkCards(S.pymk); if (!cards) return '';
  return `<section class="pymk" aria-labelledby="h-pymk"><div class="sec-h" style="margin:0 2px 8px"><h3 id="h-pymk">People you may know</h3><a class="xs" href="#/connections">See all</a></div><div class="prow">${cards}</div></section>`;
}
function connFeedHead() {
  const n = Object.values(S.conns || {}).filter((v) => v === 'connected').length;
  return n ? '' : `<div class="card conn-empty"><h3 style="margin:0">Your people, in one feed</h3><p class="sm muted" style="margin:6px 0 10px">Connect with the folks you’ve worked with. When they post a finished job or a day on the river, it shows up here.</p><a class="btn small gold" href="#/connections">${icon('i-plus')} Find people</a></div>`;
}
function mutualLine(st) {
  if (!st?.mutual) return '';
  const names = st.mutualPeople.map((p) => esc(p.displayName.split(' ')[0])); const more = st.mutual - names.length;
  return `<div class="mutual"><span class="av-stack">${st.mutualPeople.map((p) => avBox(p.displayName, p.color, p.avatarUrl, 'xs')).join('')}</span><span class="xs muted">${names.join(', ')}${more > 0 ? ` and ${more} other${more > 1 ? 's' : ''}` : ''} ${st.mutual === 1 && !more ? 'is a mutual connection' : 'are mutual connections'}</span></div>`;
}
function meConnCard() {
  const inc = connIncoming().length, n = S.myConn?.count;
  return `<a class="card section me-conn" href="#/connections"><div class="row between"><div class="row" style="gap:10px"><span class="cicon sm" style="--cc:var(--gold)">${icon('i-crew')}</span><div><h3 style="margin:0">Connections</h3><div class="xs muted">${n == null ? 'Your people on Kallus' : `${n} connection${n === 1 ? '' : 's'}`}${inc ? ` · <b style="color:var(--gold-t)">${inc} request${inc > 1 ? 's' : ''} waiting</b>` : ''}</div></div></div><span class="muted" aria-hidden="true">›</span></div></a>`;
}
function personRow(u, right, sub = '') {
  return `<div class="prow-item">${av(u, 'sm')}<div class="grow" style="min-width:0"><div class="sm">${nameB(u)}</div><div class="xs muted ell">${esc(sub || [u.title, u.city].filter(Boolean).join(' · '))}</div></div>${right}</div>`;
}
function viewConnections() {
  const list = S.connList; if (!list) return skel(2);
  const inc = list.filter((c) => c.status === 'incoming'), out = list.filter((c) => c.status === 'outgoing'), con = list.filter((c) => c.status === 'connected');
  const pc = pymkCards(S.pymk);
  return `<div class="stack">
    ${inc.length ? `<section class="card"><div class="sec-h" style="margin-top:0"><h3>Requests</h3><span class="pill bad">${inc.length}</span></div>${inc.map((c) => personRow(c.user, `<div class="row" style="gap:6px"><button class="btn small gold" type="button" data-action="conn-accept" data-id="${esc(c.user.id)}" data-name="${esc(c.user.displayName)}">Accept</button><button class="btn small ghost" type="button" data-action="conn-decline" data-id="${esc(c.user.id)}" data-name="${esc(c.user.displayName)}">Decline</button></div>`, `${esc(c.user.title || '')} · asked ${ago(c.at)} ago`)).join('')}</section>` : ''}
    ${pc ? `<section><div class="sec-h"><h3>People you may know</h3><span class="xs muted">Same crews, trade and town</span></div><div class="pgrid">${pc}</div></section>` : ''}
    <section class="card"><div class="sec-h" style="margin-top:0"><h3>Your connections</h3><span class="xs muted">${con.length}</span></div>${con.length ? con.map((c) => personRow(c.user, `<div class="row" style="gap:6px;flex:none">${msgIcon(c.user)}${connectBtn(c.user, 'xs')}</div>`)).join('') : '<p class="sm muted" style="margin:0">No connections yet. Tap Connect on someone you’ve worked with. They’ll get a request and you’ll see each other’s posts in Proof.</p>'}</section>
    ${inviteCard()}
    ${out.length ? `<section class="card"><div class="sec-h" style="margin-top:0"><h3>Sent</h3><span class="xs muted">${out.length} pending</span></div>${out.map((c) => personRow(c.user, connectBtn(c.user, 'xs'))).join('')}</section>` : ''}
  </div>`;
}
// Comments: one reply level, likes, delete by author or by the post/work owner
function commentItem(c, ownerId, reply = false) {
  const canDel = c.authorId === meId() || ownerId === meId();
  return `<div class="comment${reply ? ' reply' : ''}" id="c-${esc(c.id)}">${av(c.author, 'sm')}<div class="grow" style="min-width:0">
    <div class="cbub"><div class="sm">${nameB(c.author)}</div><div class="sm cbody">${esc(c.body)}</div></div>
    <div class="cacts xs"><span class="muted">${ago(c.createdAt)}</span>${c.likeCount ? `<span class="muted">${c.likeCount} like${c.likeCount > 1 ? 's' : ''}</span>` : ''}<button class="clink" type="button" data-action="comment-reply" data-id="${esc(c.parentId || c.id)}" data-name="${esc(c.author?.displayName || '')}">Reply</button>${canDel ? `<button class="clink" type="button" data-action="comment-delete" data-id="${esc(c.id)}">Delete</button>` : ''}</div></div>
    <button class="cheart" type="button" data-action="comment-like" data-id="${esc(c.id)}" aria-pressed="${!!c.liked}" aria-label="${c.liked ? 'Unlike' : 'Like'} comment">${icon('i-heart')}</button></div>`;
}
function commentThread(list, ownerId) {
  const roots = list.filter((c) => !c.parentId || !list.some((x) => x.id === c.parentId));
  return roots.map((c) => { const reps = list.filter((x) => x.parentId === c.id);
    return `<div class="cthread">${commentItem(c, ownerId)}${reps.length ? `<div class="creplies">${reps.map((r) => commentItem(r, ownerId, true)).join('')}</div>` : ''}</div>`; }).join('');
}
function commentForm(attrs, ph = 'Add a comment…') {
  return `${S.replyTo ? `<div class="replying xs">Replying to <b>${esc(S.replyTo.name)}</b><button class="clink" type="button" data-action="reply-cancel" aria-label="Cancel reply">${icon('i-x')}</button></div>` : ''}
    <form data-form="comment" ${attrs} class="row cform">${avBox(S.me?.displayName || '', S.me?.color, S.me?.avatarUrl, 'sm')}<label for="cm-in" class="sr-only">Add a comment</label><input id="cm-in" name="body" class="input grow" placeholder="${S.replyTo ? `Reply to ${esc(S.replyTo.name)}…` : ph}" maxlength="1000" autocomplete="off" required>${S.replyTo ? `<input type="hidden" name="parentId" value="${esc(S.replyTo.id)}">` : ''}<button class="iconbtn send" type="submit" aria-label="Send comment">${icon('i-send')}</button></form>`;
}
function workComments(w, mine) {
  if (w.postId) return mine ? '' : `<a class="btn small ghost" href="#/post/${esc(w.postId)}" data-action="close-sheet-nav">${icon('i-comment')} Comments on Proof</a>`;
  const list = S.workComments[w.id]; if (!list) loadWorkComments(w.id);
  return `<section class="wk-cm"><h3 style="font-size:15px;margin:4px 0 6px">Comments${list?.length ? ` <span class="muted">${list.length}</span>` : ''}</h3>
    ${!list ? skel(1) : list.length ? commentThread(list, w.workerId) : `<p class="xs muted" style="margin:0 0 6px">${mine ? 'No comments yet. Share your profile and your people can weigh in.' : 'Be the first to say something about this job.'}</p>`}
    ${commentForm(`data-work="${esc(w.id)}"`, mine ? 'Add a note or reply…' : 'Say something about this job…')}</section>`;
}
// Worked with: confirmation requests for company owners (migration 026)
function coReqList(full = false) {
  const L = S.coReq || []; if (!L.length) return '';
  const names = [...new Set(L.map((x) => x.company.name))];
  return `<section class="coreq${full ? ' full' : ''}" aria-labelledby="h-coreq"><div class="coreq-h"><h3 id="h-coreq">Confirm work</h3><span class="pill co-n">${L.length}</span></div>
    <p class="xs muted" style="margin:0 0 8px">People tagged ${esc(names.join(', '))} on these jobs. Confirming adds a badge to their Passport. Not sure? Leave it.</p>
    ${L.map((x) => `<div class="coreq-i"><span class="coreq-ph">${x.photos[0] ? photoHtml(x.photos[0], false) : ''}</span><div class="grow" style="min-width:0">
      <a class="sm coreq-w" href="#/u/${esc(x.worker.id)}" data-action="close-sheet-nav"><b>${esc(x.worker.displayName)}</b>${seal(x.worker.badge?.verified)}</a>
      <div class="sm coreq-d">${esc(x.description.length > 110 ? x.description.slice(0, 106) + '…' : x.description)}</div>
      <div class="xs muted">${esc([x.town, fmtDate(x.workDate, { month: 'short', day: 'numeric', year: 'numeric' })].filter(Boolean).join(' · '))}${names.length > 1 ? ` · for ${esc(x.company.name)}` : ''}</div>
      <div class="row" style="gap:8px;margin-top:8px"><button class="btn small gold" type="button" data-action="co-confirm" data-id="${esc(x.id)}">${icon('i-check')} Confirm</button><button class="btn small ghost" type="button" data-action="co-decline" data-id="${esc(x.id)}">Not us</button></div></div></div>`).join('')}</section>`;
}
function coReqRow() {
  const n = (S.coReq || []).length; if (!n) return '';
  return `<button class="card ev-entry coreq-row" type="button" data-action="open-sheet" data-sheet="co-reqs"><span class="cicon sm">${icon('i-shield')}</span><span class="grow"><b class="sm">Confirm work</b><span class="xs muted">${n} job${n === 1 ? '' : 's'} tagged to your company</span></span><span class="pill co-n">${n}</span></button>`;
}
const canConfirm = () => !!(S.me && (S.me.kind === 'employer' || S.me.employerId || S.me.hiring)) || (!LIVE && !!meId());
async function loadCoReq() { const me = meId(); S.coReq = me && canConfirm() ? await KallusAPI.companyRequests(me).catch(() => S.coReq || []) : []; }
// Notifications
const notifUnread = () => groupNotifs(S.notifs || []).filter((g) => g.unread).length;
function bellBtn() {
  if (!meId()) return ''; const n = notifUnread();
  return `<button class="iconbtn bell" type="button" data-action="open-notifs" aria-label="Notifications${n ? `, ${n} unread` : ''}">${icon('i-bell')}${n ? `<span class="dotn">${n > 9 ? '9+' : n}</span>` : ''}</button>`;
}
function groupNotifs(list) {
  const out = [], byKey = new Map();
  for (const n of list) {
    const key = ['like', 'comment_like'].includes(n.kind) ? `${n.kind}:${n.postId || ''}:${n.workEntryId || ''}:${n.commentId || ''}` : null;
    const g = key && byKey.get(key);
    if (g && Date.parse(g.items[0].createdAt) - Date.parse(n.createdAt) < 3 * 864e5) { g.items.push(n); g.unread ||= !n.readAt; continue; }
    const ng = { ...n, items: [n], unread: !n.readAt }; out.push(ng); if (key) byKey.set(key, ng);
  }
  return out;
}
function notifName(n) { return n.actor?.displayName || n.actorName || 'Someone'; }
function notifText(g, plain = false) {
  const b = (t) => (plain ? t : `<b>${esc(t)}</b>`), who = g.items.map(notifName), first = b(who[0]), more = who.length - 1;
  const people = more ? `${first}${more === 1 ? ` and ${b(who[1])}` : ` and ${more} others`}` : first;
  const on = g.workEntryId ? 'your work' : 'your post', q = g.snippet ? (plain ? '' : ` <span class="muted">“${esc(g.snippet.length > 70 ? g.snippet.slice(0, 68) + '…' : g.snippet)}”</span>`) : '';
  switch (g.kind) {
    case 'like': return `${people} liked ${on}`;
    case 'comment_like': return `${people} liked your comment${q}`;
    case 'comment': return `${people} commented on ${on}${q}`;
    case 'reply': return `${people} replied to your comment${q}`;
    case 'connect_request': return `${people} wants to connect`;
    case 'connect_accept': return `${people} accepted your request. You’re connected`;
    case 'new_member': return `${first} just joined${g.snippet ? ` from ${plain ? g.snippet : esc(g.snippet)}` : ''} · say hi`;
    case 'new_member_batch': { const raw = String(g.snippet || ''), glob = raw.startsWith('g:'); const n = Math.max(1, Number(glob ? raw.slice(2) : raw) || 1); return `${plain ? n : `<b>${n}</b>`} new ${n === 1 ? 'person' : 'people'} ${glob ? 'joined Kallus' : 'near you joined'}`; }
    case 'crew_join': return `${people} joined your crew ${b(g.crew?.name || g.snippet || '')}`;
    case 'company_confirm': return `${people} tagged ${b(g.snippet || 'your company')} on a job. Did they work with you?`;
    case 'company_confirmed': return `${b(g.snippet || 'A company')} confirmed your work`;
    case 'vouch': return g.workEntryId ? `${people} vouched for your work${q}` : `${people} vouched for your hours${g.snippet ? (plain ? `: ${g.snippet}` : ` <span class="muted">${esc(g.snippet)}</span>`) : ''}`;
    default: return people;
  }
}
const NOTIF_ICON = { like: 'i-heart', comment_like: 'i-heart', comment: 'i-comment', reply: 'i-comment', connect_request: 'i-crew', connect_accept: 'i-check', crew_join: 'i-crew', vouch: 'i-shield', company_confirm: 'i-shield', company_confirmed: 'i-shield', new_member: 'i-crew', new_member_batch: 'i-crew' };
function notifRow(g) {
  const a = g.items[0].actor, inc = g.kind === 'connect_request' && a && connState(a.id) === 'incoming', creq = g.kind === 'company_confirm' && (S.coReq || []).some((x) => x.id === g.workEntryId);
  return `<div class="nrow${g.unread ? ' unread' : ''}"><button class="nmain" type="button" data-action="notif-open" data-ids="${esc(g.items.map((x) => x.id).join(','))}">
      <span class="nav-av">${a ? avBox(a.displayName, a.color, a.avatarUrl, 'sm') : `<span class="av sm sys">${icon(g.kind === 'new_member_batch' ? 'i-crew' : 'i-shield')}</span>`}<span class="nk ${esc(g.kind)}">${icon(NOTIF_ICON[g.kind] || 'i-bell')}</span></span>
      <span class="ntext sm">${notifText(g)} <span class="xs muted">· ${ago(g.createdAt)}</span></span>
      ${g.thumb ? `<span class="nthumb">${photoHtml(g.thumb, false)}</span>` : ''}</button>
    ${inc ? `<div class="nreq"><button class="btn small gold" type="button" data-action="conn-accept" data-id="${esc(a.id)}" data-name="${esc(a.displayName)}">Accept</button><button class="btn small ghost" type="button" data-action="conn-decline" data-id="${esc(a.id)}" data-name="${esc(a.displayName)}">Decline</button></div>` : ''}
    ${creq ? `<div class="nreq"><button class="btn small gold" type="button" data-action="co-confirm" data-id="${esc(g.workEntryId)}">Confirm</button><button class="btn small ghost" type="button" data-action="co-decline" data-id="${esc(g.workEntryId)}">Not us</button></div>` : ''}
    ${g.unread ? `<button class="ndot" type="button" data-action="notif-read" data-ids="${esc(g.items.map((x) => x.id).join(','))}" aria-label="Mark as read"></button>` : ''}</div>`;
}
function notifTarget(n) {
  if (n.kind === 'connect_request') return '#/connections';
  if (n.kind === 'new_member' && n.actorId) return `#/u/${n.actorId}`;
  if (n.kind === 'new_member_batch') return '#/everyone';
  if (n.kind === 'connect_accept' && n.actorId) return `#/u/${n.actorId}`;
  if (n.kind === 'crew_join' && n.crew) return crewHref(n.crew);
  if (n.postId) return `#/post/${n.postId}${n.commentId ? `/${n.commentId}` : ''}`;
  if (n.workEntryId) return '#/passport';
  if (n.kind === 'vouch') return '#/passport';
  return null;
}
// Search: one box for people, places, projects and crews ---------------------------------------
const SEARCH_TABS = [['all', 'All'], ['people', 'People'], ['places', 'Places'], ['projects', 'Projects'], ['crews', 'Crews']];
const searchIdle = () => !S.search.q.trim() && !S.search.trade && !S.search.town && !S.search.status;
const SEARCH_STATUS = [['taking_jobs', 'Taking jobs'], ['open_to_work', 'Open to work'], ['self_employed', 'Self-employed'], ['hiring', 'Hiring']];
function searchBtn() { return meId() && isEmployer() ? `<a class="iconbtn srch" href="#/search" aria-label="Search people, places and projects">${icon('i-search')}</a>` : ''; }
function personResult(x) {
  const u = x.user, bits = [tradeLabel(u.trade) || u.title, ...statusBits(u), u.city].filter(Boolean).map(esc).join(' · ');
  const why = x.crewName ? `In ${esc(x.crewName)}` : x.mutual ? `${x.mutual} mutual connection${x.mutual > 1 ? 's' : ''}` : x.sharedCrews ? `${x.sharedCrews} crew${x.sharedCrews > 1 ? 's' : ''} in common` : x.isNew ? 'New on Kallus' : '';
  return `<div class="prow-item sres">${av(u, 'sm')}<div class="grow" style="min-width:0"><div class="sm">${nameB(u)}${hiringTag(u)}${u.kind === 'employer' ? '<span class="pill emp tiny">Company</span>' : ''}</div><div class="xs muted ell">${bits}</div>${why ? `<div class="xs sres-why">${why}</div>` : ''}</div><div class="row" style="gap:6px;flex:none">${msgIcon(u)}${connectBtn(u, 'xs')}</div></div>`;
}
function placeHref(p) { return `#/place/${encodeURIComponent(p.city)}${p.region ? `/${encodeURIComponent(p.region)}` : ''}`; }
function placeResult(p) {
  const n = [[p.people, 'person', 'people'], [p.jobs, 'open job', 'open jobs'], [p.work, 'project', 'projects']].filter(([v]) => v).map(([v, s, pl]) => `${v} ${v === 1 ? s : pl}`).join(' · ');
  return `<a class="prow-item sres place-row" href="${placeHref(p)}"><span class="cicon sm pin-ic">${icon('i-pin')}</span><div class="grow" style="min-width:0"><div class="sm name">${esc(p.city)}${p.region ? `, ${esc(p.region)}` : ''}</div><div class="xs muted">${n || 'On Kallus'}</div></div><span class="muted" aria-hidden="true">›</span></a>`;
}
function projectTile(x) {
  const href = x.postId ? `#/post/${esc(x.postId)}` : `#/u/${esc(x.author?.id)}`;
  return `<a class="ptile" href="${href}" ${x.postId ? '' : `data-action="open-project" data-id="${esc(x.id)}" data-user="${esc(x.author?.id)}"`} aria-label="${esc((x.body || 'Project').slice(0, 60))} by ${esc(x.author?.displayName)}">
    ${x.photo ? photoHtml(x.photo, false) : ''}<span class="ptile-by">${avBox(x.author?.displayName, x.author?.color, x.author?.avatarUrl, 'xs')}<span class="ell">${esc(x.author?.displayName || '')}</span></span>
    <span class="ptile-t">${esc((x.body || '').slice(0, 70))}</span></a>`;
}
function crewResult(c) {
  return `<div class="prow-item sres"><a class="row grow" style="gap:10px;color:inherit;text-decoration:none;min-width:0" href="${crewHref(c)}">${crewIcon(c, 'sm')}<span class="grow" style="min-width:0"><span class="sm name" style="display:block">${esc(c.name)}</span><span class="xs muted ell" style="display:block">${crewKind(c)}${c.region ? ` · ${esc(c.region)}` : ''} · ${c.memberCount} member${c.memberCount === 1 ? '' : 's'}</span></span></a>${joinBtn(c.id)}</div>`;
}
function searchCrews() {
  const q = S.search.q.trim().toLowerCase(), ws = q.split(/\s+/).filter(Boolean);
  return (S.crews || []).filter((c) => (!S.search.trade || c.trade === S.search.trade) && (!S.search.town || (c.region || '').toLowerCase().includes(S.search.town.toLowerCase()))
    && ws.every((w) => `${c.name} ${c.description || ''} ${c.region || ''} ${tradeLabel(c.trade) || ''}`.toLowerCase().includes(w)));
}
function inviteCard() {
  return `<section class="card invite-card"><div class="row" style="gap:12px;align-items:flex-start"><span class="cicon sm" style="--cc:var(--gold)">${icon('i-crew')}</span><div class="grow"><h3 style="margin:0">Invite people to Kallus</h3><p class="xs muted" style="margin:4px 0 10px">Kallus is new, so your crew isn’t here yet. Send your link. When they sign up, they land on your profile and can connect with you.</p><button class="btn small gold" type="button" data-action="open-invite">${icon('i-link')} Invite with a link or QR</button></div></div></section>`;
}
function searchSection(title, body, tab, more) {
  return body ? `<section class="ssec"><div class="sec-h"><h3>${title}</h3>${more && tab ? `<button class="clink xs" type="button" data-action="search-tab" data-tab="${tab}">See all</button>` : ''}</div>${body}</section>` : '';
}
function viewSearch() {
  const s = S.search, R = S.sr, idle = searchIdle(), tab = s.tab;
  const stChips = ['all', 'people'].includes(tab) ? `<div class="chips srow ws-filter" role="group" aria-label="Work status">${SEARCH_STATUS.map(([k, l]) => `<button class="chip" type="button" data-action="search-status" data-v="${k}" aria-pressed="${s.status === k}">${l}</button>`).join('')}</div>` : '';
  const chips = stChips + (['all', 'people', 'projects'].includes(tab) ? `<div class="chips srow" role="group" aria-label="Trade"><button class="chip" type="button" data-action="search-trade" data-v="" aria-pressed="${!s.trade}">Any trade</button>${Object.entries(TRADES).filter(([k]) => k !== 'other').map(([k, v]) => `<button class="chip" type="button" data-action="search-trade" data-v="${k}" aria-pressed="${s.trade === k}">${esc(v)}</button>`).join('')}</div>
    ${(S.sTowns || []).length ? `<div class="chips srow" role="group" aria-label="Town"><button class="chip" type="button" data-action="search-town" data-v="" aria-pressed="${!s.town}">${icon('i-pin')} Anywhere</button>${S.sTowns.map((t) => `<button class="chip" type="button" data-action="search-town" data-v="${esc(t.city)}" aria-pressed="${s.town.toLowerCase() === t.city.toLowerCase()}">${esc(t.city)}</button>`).join('')}</div>` : ''}` : '');
  let body;
  if (!R) body = skel(2);
  else {
    const P = (R.people || []), PL = (R.places || []), PR = (R.projects || []), C = searchCrews();
    const people = (l) => l.length ? `<div class="card slist">${l.map(personResult).join('')}</div>` : '', places = (l) => l.length ? `<div class="card slist">${l.map(placeResult).join('')}</div>` : '';
    const projects = (l) => l.length ? `<div class="pgrid3">${l.map(projectTile).join('')}</div>` : '', crews = (l) => l.length ? `<div class="card slist">${l.map(crewResult).join('')}</div>` : '';
    const none = (what) => `<div class="empty">No ${what} match “${esc(s.q.trim() || [tradeLabel(s.trade), s.town, Object.fromEntries(SEARCH_STATUS)[s.status]].filter(Boolean).join(', '))}”. Try fewer words or another spelling.</div>`;
    if (idle && (tab === 'all' || tab === 'people')) {
      const pc = pymkCards(S.pymk);
      body = `${!isEmployer() && meId() ? everyoneEntry() : ''}${pc ? `<section class="ssec"><div class="sec-h"><h3>People you may know</h3><a class="xs" href="#/connections">See all</a></div><div class="prow">${pc}</div></section>` : ''}
        ${searchSection('New on Kallus', people(P.slice(0, tab === 'all' ? 6 : 30)), tab === 'all' ? 'people' : '', P.length > 6)}
        ${tab === 'all' ? searchSection('Places', places(PL.slice(0, 4)), 'places', PL.length > 4) + searchSection('Recent projects', projects(PR.slice(0, 6)), 'projects', PR.length > 6) : ''}`;
    } else if (tab === 'all') {
      body = [searchSection('People', people(P.slice(0, 5)), 'people', P.length > 5), searchSection('Places', places(PL.slice(0, 3)), 'places', PL.length > 3), searchSection('Projects', projects(PR.slice(0, 6)), 'projects', PR.length > 6), searchSection('Crews', crews(C.slice(0, 3)), 'crews', C.length > 3)].join('') || none('people, places, projects or crews');
    } else if (tab === 'people') body = people(P) || none('people');
    else if (tab === 'places') body = (idle ? searchSection('Busiest towns', places(PL)) : places(PL)) || none('places');
    else if (tab === 'projects') body = (idle ? searchSection('Recent projects', projects(PR)) : projects(PR)) || none('projects');
    else body = crews(C) || none('crews');
  }
  return `<form data-form="search" class="sbar" role="search"><span class="sbar-ic">${icon('i-search')}</span><label for="sq" class="sr-only">Search Kallus</label><input id="sq" name="q" type="search" class="input" value="${esc(s.q)}" placeholder="${{ all: 'People, towns, projects, crews', people: 'Name, trade, town or crew', places: 'Town or state', projects: 'Panel upgrade, timber frame, Big Sky…', crews: 'Crew name or trade' }[tab]}" autocomplete="off" maxlength="60" enterkeyhint="search">${s.q ? `<button class="clink sbar-x" type="button" data-action="search-clear" aria-label="Clear search">${icon('i-x')}</button>` : ''}</form>
    <div class="seg stabs" role="group" aria-label="Search in">${SEARCH_TABS.map(([k, l]) => `<button type="button" data-action="search-tab" data-tab="${k}" aria-pressed="${tab === k}">${l}</button>`).join('')}</div>
    ${chips}
    <div class="stack" style="margin-top:12px">${body}${idle && ['all', 'people'].includes(tab) ? inviteCard() : ''}</div>`;
}
function viewPlace() {
  const p = S.place; if (!p) return skel(2);
  const pc = p.people.length, wc = p.work.length, jc = p.jobs.length;
  return `<section class="card place-hero"><div class="row" style="gap:12px"><span class="cicon md pin-ic">${icon('i-pin')}</span><div class="grow" style="min-width:0"><h2 style="margin:0;font-size:21px">${esc(p.city)}${p.region ? `<span class="muted" style="font-weight:600">, ${esc(p.region)}</span>` : ''}</h2>
      <div class="xs muted" style="margin-top:2px">${pc} ${pc === 1 ? 'person' : 'people'} · ${p.crews.length} crew${p.crews.length === 1 ? '' : 's'} · ${wc} recent project${wc === 1 ? '' : 's'} · ${jc} open job${jc === 1 ? '' : 's'}</div></div></div></section>
    ${pc ? `<div class="sec-h"><h3>People in ${esc(p.city)}</h3></div><div class="card slist">${p.people.map((u) => personResult({ user: u })).join('')}</div>` : ''}
    ${p.crews.length ? `<div class="sec-h"><h3>Crews</h3></div><div class="card slist">${p.crews.map(crewResult).join('')}</div>` : ''}
    ${wc ? `<div class="sec-h"><h3>Recent work</h3></div><div class="pgrid3">${p.work.map((w) => projectTile({ kind: 'work', id: w.id, body: w.description, photo: w.photos?.[0], postId: w.postId, author: w.worker })).join('')}</div>` : ''}
    ${jc ? `<div class="sec-h"><h3>Open jobs</h3></div><div class="card slist">${p.jobs.map((j) => `<a class="prow-item sres" href="#/job/${esc(j.id)}" style="color:inherit;text-decoration:none">${logoSq(j.employer)}<div class="grow" style="min-width:0"><div class="sm name ell">${esc(j.title)}</div><div class="xs muted ell">${esc(j.employer?.name || '')} · ${esc(tradeLabel(j.trade) || '')}</div></div><span class="pill gold">${pay(j)}</span></a>`).join('')}</div>` : ''}
    ${!pc && !wc && !jc && !p.crews.length ? empty(`Nobody on Kallus lists ${esc(p.city)} yet.`) : ''}
    ${inviteCard()}`;
}

// 11. Crew ----------------------------------------------------------------------------
// vibe ig (v27) -----------------------------------------------------------------------------
const PH_RATIO = new Map();   // photo src -> width/height (clamped like Instagram, 4:5 .. 1.91:1), so re-renders don't jump
const phRatio = (ph) => (ph?.type === 'upload' ? PH_RATIO.get(ph.src) || 0.8 : 4 / 3);
document.addEventListener('load', (e) => {
  const img = e.target; if (img.tagName !== 'IMG' || !img.closest?.('.ig-ph') || img.closest('.ph-s:not(:first-child)')) return;
  const r = Math.min(1.91, Math.max(0.8, img.naturalWidth / img.naturalHeight || 0.8)); const src = img.getAttribute('src');
  if (Math.abs((PH_RATIO.get(src) || 0.8) - r) > 0.01 || !PH_RATIO.has(src)) { PH_RATIO.set(src, r); img.closest('.ig-ph').style.aspectRatio = String(r); }
}, true);
// multi-photo posts (v58): a post holds up to 10 photos (posts.photo_paths, first = cover). Swipe carousel with dots and a 1/N counter, swipe gallery on tap.
const MAX_POST_PHOTOS = () => (LIVE ? 10 : 4);
const CAR_POS = new Map();   // post id -> photo index shown, so a re-render keeps the swipe position
const phMulti = (p) => !p.video && (p.photos || []).length > 1 && p.photos.every((x) => x?.type === 'upload' && x.src);
const carLabel = (i, n) => 'Photo ' + (i + 1) + ' of ' + n + '. Swipe for more. Tap to view full, double-tap to like';
function multiPhotoHtml(p) {
  const ph = p.photos, n = ph.length, i0 = Math.min(n - 1, CAR_POS.get(p.id) || 0);
  return `<a href="#/post/${esc(p.id)}" class="photo ig-ph ph-multi" data-post-photo="${esc(p.id)}" data-pos="${i0 === 0 ? 'first' : i0 === n - 1 ? 'last' : 'mid'}" style="aspect-ratio:${phRatio(ph[0])}" aria-label="${carLabel(i0, n)}">
    <div class="ph-track" data-car="${esc(p.id)}" data-i="${i0}">${ph.map((x) => `<div class="ph-s">${photoHtml(x, false)}</div>`).join('')}</div>
    <span class="count" data-car-count>${i0 + 1}/${n}</span>
    <span class="ph-nav prev" data-car-nav="-1" aria-hidden="true">‹</span><span class="ph-nav next" data-car-nav="1" aria-hidden="true">›</span>
    <span class="ph-dots" aria-hidden="true">${ph.map((_, k) => `<i${k === i0 ? ' class="on"' : ''}></i>`).join('')}</span></a>`;
}
function carSync(t) {
  const n = t.children.length, i = Math.max(0, Math.min(n - 1, Math.round(t.scrollLeft / (t.clientWidth || 1))));
  if (Number(t.dataset.i) === i) return;
  t.dataset.i = String(i); if (t.dataset.car) CAR_POS.set(t.dataset.car, i);
  const h = t.parentElement; if (!h) return;
  const c = h.querySelector('[data-car-count]'); if (c) c.textContent = (i + 1) + '/' + n;
  h.querySelectorAll('.ph-dots i').forEach((d, k) => d.classList.toggle('on', k === i));
  h.dataset.pos = i === 0 ? 'first' : i === n - 1 ? 'last' : 'mid'; h.setAttribute('aria-label', carLabel(i, n));
}
const carStep = (t, d) => { const n = t.children.length, i = Math.max(0, Math.min(n - 1, (Number(t.dataset.i) || 0) + d)); t.scrollTo({ left: i * t.clientWidth, behavior: 'smooth' }); };
document.addEventListener('scroll', (e) => { const t = e.target; if (t?.classList?.contains('ph-track')) carSync(t); }, true);
new MutationObserver((ms) => { for (const m of ms) for (const nd of m.addedNodes) { if (nd.nodeType !== 1) continue; for (const t of (nd.matches?.('.ph-track') ? [nd] : nd.querySelectorAll?.('.ph-track') || [])) { const i = Number(t.dataset.i) || 0; if (i && t.clientWidth) t.scrollLeft = i * t.clientWidth; } } }).observe(document.body, { childList: true, subtree: true });
/** Full-screen swipe gallery (the existing viewer, with swipe between photos). onClose(i) gets the photo it ended on. */
function openGallery(ph, start, onClose) {
  const box = document.createElement('div'); box.className = 'lightbox lb-gal'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Photos'); box.tabIndex = -1;
  const tr = document.createElement('div'); tr.className = 'lb-track';
  ph.forEach((x, k) => { const s = document.createElement('div'); s.className = 'lb-s'; const im = document.createElement('img'); im.src = safeImg(x.src); im.alt = 'Photo ' + (k + 1) + ' of ' + ph.length; s.append(im); tr.append(s); });
  const num = document.createElement('span'); num.className = 'lb-n'; num.setAttribute('aria-live', 'polite');
  const dots = document.createElement('span'); dots.className = 'lb-dots'; dots.setAttribute('aria-hidden', 'true'); dots.innerHTML = ph.map(() => '<i></i>').join('');
  let i = Math.max(0, Math.min(ph.length - 1, start || 0));
  const upd = () => { num.textContent = (i + 1) + '/' + ph.length; dots.querySelectorAll('i').forEach((d, k) => d.classList.toggle('on', k === i)); };
  const step = (d) => tr.scrollTo({ left: Math.max(0, Math.min(ph.length - 1, i + d)) * tr.clientWidth, behavior: 'smooth' });
  tr.addEventListener('scroll', () => { const k = Math.max(0, Math.min(ph.length - 1, Math.round(tr.scrollLeft / (tr.clientWidth || 1)))); if (k !== i) { i = k; upd(); } });
  const nav = (cls, d, label, txt) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'lb-nav ' + cls; b.setAttribute('aria-label', label); b.textContent = txt; b.addEventListener('click', (e) => { e.stopPropagation(); step(d); }); return b; };
  const x = document.createElement('button'); x.type = 'button'; x.className = 'lb-x'; x.setAttribute('aria-label', 'Close'); x.innerHTML = icon('i-x');
  const close = () => { box.remove(); document.removeEventListener('keydown', key); if (onClose) onClose(i); };
  const key = (e) => { if (e.key === 'Escape') close(); else if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1); };
  box.append(tr, num, dots, nav('prev', -1, 'Previous photo', '‹'), nav('next', 1, 'Next photo', '›'), x);
  box.addEventListener('click', close); document.addEventListener('keydown', key); document.body.append(box); tr.scrollLeft = i * tr.clientWidth; upd(); box.focus();
}
/** Compose: add / reorder / remove photos. S.compose.photos is the ordered list (photo = photos[0]); a clip or demo scene leaves it empty. */
function composeSetPhotos(list) { S.compose.photos = list; S.compose.photo = list[0] || null; }
async function addComposePhotos(files, append) {
  const max = MAX_POST_PHOTOS(), imgs = files.filter((f) => !isClipFile(f));
  if (imgs.length < files.length) toast('Clips can’t be mixed with photos. Post a clip on its own.', true);
  if (!imgs.length) return;
  const cur = append && S.compose.photo?.type === 'upload' ? (S.compose.photos?.length ? S.compose.photos : [S.compose.photo]) : [];
  const room = max - cur.length; if (room <= 0) { toast('Up to ' + max + ' photos per post', true); return; }
  if (imgs.length > room) toast('Up to ' + max + ' photos per post. Added the first ' + room + '.', true);
  const added = []; for (const f of imgs.slice(0, room)) { const src = await run(() => readPhoto(f)); if (src) added.push({ type: 'upload', src, alt: 'Uploaded photo' }); }
  if (!added.length) return;
  composeSetPhotos([...cur, ...added]); updateComposePreview(); aiFill();
}
function cpStrip() {
  const ph = S.compose.photos || [], n = ph.length, max = MAX_POST_PHOTOS();
  if (!n || S.compose.photo?.type !== 'upload') return '';
  const add = n < max ? `<label class="cp2-add${n === 1 ? ' solo' : ''}">${icon('i-plus')}<span>${n === 1 ? 'Add more photos' : 'Add'}</span><input type="file" accept="image/*" multiple class="sr-only" data-action="add-photos"></label>` : '';
  if (n === 1) return `<div class="cp2-strip one">${add}${add ? `<span class="xs muted">1/${max}</span>` : ''}</div>`;
  return `<div class="cp2-strip" role="list" aria-label="Your photos. The first one is the cover.">${ph.map((p, i) => `<div class="cp2-th" role="listitem"><span class="cp2-thn">${i + 1}</span>${photoHtml(p, false)}<button type="button" class="cp2-thx" data-action="cp-photo-rm" data-i="${i}" aria-label="Remove photo ${i + 1}">${icon('i-x')}</button><span class="cp2-mv"><button type="button" data-action="cp-photo-mv" data-i="${i}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move photo ${i + 1} earlier">‹</button><button type="button" data-action="cp-photo-mv" data-i="${i}" data-d="1" ${i === n - 1 ? 'disabled' : ''} aria-label="Move photo ${i + 1} later">›</button></span></div>`).join('')}${add}</div><p class="xs muted cp2-cnt">${n}/${max} photos. The first one is the cover. Use ‹ › to reorder.</p>`;
}
function likesLine(p) {
  const n = p.likeCount || 0; if (!n) return '';
  if (p.likedBy) return `<div class="ig-likes">Liked by <b>${esc(p.likedBy)}</b>${n > 1 ? ` and <b>${n - 1} other${n - 1 === 1 ? '' : 's'}</b>` : ''}</div>`;
  if (p.liked && n === 1) return '<div class="ig-likes">Liked by <b>you</b></div>';
  return `<div class="ig-likes"><b>${n} like${n === 1 ? '' : 's'}</b></div>`;
}
function captionHtml(p, full) {
  const body = String(p.body || ''); const tags = (p.tags || []).map((t) => `<button class="ig-tag" type="button" data-action="tag-search" data-v="${esc(t)}">#${esc(t)}</button>`).join(' ');
  if (!body && !tags) return '';
  const open = full || (S.capOpen && S.capOpen.has(p.id)) || body.length <= 125;
  return `<p class="ig-cap"><a class="ig-n" href="#/u/${esc(p.author.id)}">${esc(p.author.displayName)}</a> ${esc(open ? body : body.slice(0, 110).trimEnd() + '…')}${open ? (tags ? ` ${tags}` : '') : ` <button class="ig-moret" type="button" data-action="cap-more" data-id="${esc(p.id)}">more</button>`}</p>`;
}
function postCard(p, full = false) {
  if (p.reportedByMe) return `<div class="empty">You reported this post. A moderator will review it.</div>`;
  const photo = p.photos?.[0], a = p.author || {}; const c = p.crew ? crewOf(p.crew) : null;
  const place = [p.city, c ? `<a href="${crewHref(c)}">${esc(c.name)}</a>` : ''].filter(Boolean);
  return `<article class="ig${full ? ' full' : ''}" aria-label="Post by ${esc(a.displayName)}">
    <header class="ig-h">${av(a, 'sm')}<div class="ig-meta"><div class="ig-nl"><a class="ig-n" href="#/u/${esc(a.id)}">${esc(a.displayName)}</a>${seal(a.badge?.verified)}</div><div class="ig-l2">${a.handle ? `@${esc(a.handle)}` : ''}${place.length ? ` · ${place.map((x) => (x.startsWith('<a') ? x : esc(x))).join(' · ')}` : ''}</div></div>
      <button class="iconbtn ig-more" type="button" data-action="post-menu" data-id="${esc(p.id)}" aria-label="More options">${icon('i-more')}</button></header>
    ${photo && p.video ? clipHtml(p) : photo && phMulti(p) ? multiPhotoHtml(p) : photo ? `<a href="#/post/${esc(p.id)}" class="photo ig-ph" data-post-photo="${esc(p.id)}" style="aspect-ratio:${phRatio(photo)}" aria-label="Photo. Tap to view full, double-tap to like">${photoHtml(photo, false)}${p.photos.length > 1 ? `<span class="count">1/${p.photos.length}</span>` : ''}</a>` : `<div class="ig-text">${esc(p.body || '')}</div>`}
    <div class="ig-acts">
      <button class="ig-a" type="button" data-action="like" data-id="${esc(p.id)}" aria-pressed="${p.liked}" aria-label="${p.liked ? 'Unlike' : 'Like'}">${icon('i-heart')}</button>
      <button class="ig-a" type="button" data-action="${full ? 'focus-comment' : 'open-comments'}" data-id="${esc(p.id)}" aria-label="Comment">${icon('i-comment')}</button>
      <button class="ig-a" type="button" data-action="share-post" data-id="${esc(p.id)}" aria-label="Share">${icon('i-send')}</button>
      ${canMessage(a) ? `<a class="ig-a" href="#/messages/to/${esc(a.id)}" aria-label="Message ${esc(a.displayName)}">${MSG_SVG}</a>` : ''}
    </div>
    <div class="ig-b">${likesLine(p)}${photo ? captionHtml(p, full) : (p.tags?.length ? `<p class="ig-cap">${p.tags.map((t) => `<span class="ig-tag">#${esc(t)}</span>`).join(' ')}</p>` : '')}
      ${!full && p.commentCount ? `<button class="ig-vc" type="button" data-action="open-comments" data-id="${esc(p.id)}">${p.commentCount === 1 ? 'View 1 comment' : `View all ${p.commentCount} comments`}</button>` : ''}
      <div class="ig-t">${ago(p.createdAt)}</div></div></article>`;
}
function storiesRow() {   // crews + people, Instagram-style circles
  const mine = new Set((S.follows || []).filter((f) => f.targetType === 'crew').map((f) => f.targetId));
  const crews = [...(S.crews || []).filter((c) => mine.has(c.id)), ...rankCrews((S.crews || []).filter((c) => !mine.has(c.id)))].slice(0, 10);
  const people = (S.pymk || []).slice(0, 10).map((x) => x.user || x).filter((u) => u && u.id);
  if (!crews.length && !people.length) return '';
  const ring = (inner, label, href, cls = '') => `<a class="st ${cls}" href="${href}"><span class="st-r">${inner}</span><span class="st-l">${esc(label)}</span></a>`;
  return `<div class="stories" role="list" aria-label="Crews and people">${ring(`<span class="st-new">${icon('i-plus')}</span>`, 'New crew', '#/crews/new', 'new')}${crews.map((c) => ring(crewIcon(c, 'md'), c.name, crewHref(c), 'crew')).join('')}${people.map((u) => ring(avBox(u.displayName, u.color, u.avatarUrl, 'md'), (u.displayName || '').split(' ')[0], `#/u/${encodeURIComponent(u.id)}`, 'person')).join('')}</div>`;
}
const skelCard = () => '<div class="ig-sk" aria-hidden="true"><div class="ig-sk-h"><span></span><i></i></div><div class="ig-sk-ph"></div><div class="ig-sk-l"></div><div class="ig-sk-l short"></div></div>';
function postCardV26(p, full = false) {
  if (p.reportedByMe) return `<div class="empty">You reported this post. A moderator will review it.</div>`;
  const photo = p.photos?.[0];
  return `<article class="post" aria-label="Post by ${esc(p.author.displayName)}">
    <div class="post-h">${av(p.author)}<div class="meta"><div>${nameB(p.author)}</div><div class="l2">${esc(p.author.title || '')} · ${esc(p.city)} · ${ago(p.createdAt)}</div></div>
      ${connectPill(p.author)}
      <button class="iconbtn" style="width:34px;height:34px;border:0;background:transparent" type="button" data-action="post-menu" data-id="${esc(p.id)}" aria-label="More options">${icon('i-more')}</button></div>
    ${photo ? `<a href="#/post/${esc(p.id)}" class="photo" data-post-photo="${esc(p.id)}" aria-label="Photo. Tap to view full, double-tap to like">${photoHtml(photo)}${p.photos.length > 1 ? `<span class="count">1/${p.photos.length}</span>` : ''}</a>` : ''}
    <div class="post-b">
      <div class="row wrap" style="gap:6px"><span class="cat ${safeCat(p.category)}">${esc(CATEGORIES[p.category])}</span>${p.crew ? (() => { const c = crewOf(p.crew); return `<a class="pill crewpill" style="color:${crewInk(c)};border-color:${crewColor(c)}55" href="${crewHref(c)}">${crewIcon(c, 'xs')}${c.crew_only ? '<span class="pl-lock" title="Crew only">' + icon('i-lock') + '</span>' : ''}<span>${esc(c.name)}</span></a>`; })() : ''}</div>
      ${p.body ? `<p>${esc(full || p.body.length < 220 ? p.body : p.body.slice(0, 200) + '…')}</p>` : ''}
      ${p.tags?.length ? `<div class="tags" style="margin-top:6px">${p.tags.map((t) => `<span class="tag">#${esc(t)}</span>`).join('')}</div>` : ''}
      ${!full && p.commentCount ? `<a class="xs muted cm-more" href="#/post/${esc(p.id)}">${p.commentCount === 1 ? 'View 1 comment' : `View all ${p.commentCount} comments`}</a>` : ''}
    </div>
    <div class="acts">
      <button class="act" type="button" data-action="like" data-id="${esc(p.id)}" aria-pressed="${p.liked}" aria-label="${p.liked ? 'Unlike' : 'Like'}, ${p.likeCount} likes">${icon('i-heart')}<span>${p.likeCount}</span></button>
      <a class="act" href="#/post/${esc(p.id)}" aria-label="${p.commentCount} comments">${icon('i-comment')}<span>${p.commentCount}</span></a>
      <button class="act share" type="button" data-action="share-post" data-id="${esc(p.id)}" aria-label="Share post">${icon('i-send')}<span>Share</span></button>
    </div></article>`;
}
function viewCrew() {
  const T = [['everyone', 'Everyone'], ['following', 'Following'], ['connections', 'Connections'], ['nearby', 'Nearby']];
  const tabsH = `<div class="ig-tabs" role="group" aria-label="Feed">${T.map(([k, l]) => `<button type="button" data-action="feed-tab" data-tab="${k}" aria-pressed="${S.feedTab === k || (k === 'following' && S.feedTab === 'trades')}">${l}</button>`).join('')}</div>`;
  const extra = S.feedTab === 'connections' ? connFeedHead()
    : ['following', 'trades'].includes(S.feedTab) ? `<details class="ig-trades"><summary>Trades you follow</summary><div class="chips" style="margin-top:8px">${Object.entries(TRADES).map(([k, v]) => `<button class="chip" type="button" data-action="follow" data-type="trade" data-id="${k}" aria-pressed="${isFollowing('trade', k) || S.me?.trade === k}" ${S.me?.trade === k ? 'disabled title="Your trade"' : ''}>${isFollowing('trade', k) || S.me?.trade === k ? '✓ ' : '+ '}${esc(v)}</button>`).join('')}</div></details>`
    : S.feedTab === 'nearby' ? `<p class="xs muted ig-near">${icon('i-pin')} Within ${CONFIG.nearbyMiles} mi of ${esc(S.me?.city || '')}</p>` : '';
  const show = S.feedShow || 6, f = S.feed;
  const list = !f ? skelCard() + skelCard()
    : f.length ? f.slice(0, show).map((p, i) => postCard(p) + (i === 1 && PYMK_TABS.includes(S.feedTab) ? pymkRow() : '')).join('') + (f.length < 2 && PYMK_TABS.includes(S.feedTab) ? pymkRow() : '')
      + (f.length > show || S.feedHasMore ? `<div id="feed-more">${skelCard()}</div>` : `<p class="ig-end">You’re all caught up</p>`)
    : (S.feedTab === 'connections' && connFeedHead() ? '' : feedEmpty()) + (PYMK_TABS.includes(S.feedTab) ? pymkRow() : '');
  return `<div id="ptr" class="ptr" aria-hidden="true"><span></span></div>${getStartedCard()}${storiesRow()}${tabsH}${extra}${['everyone', 'nearby'].includes(S.feedTab) ? welcomeCard() : ''}${ppNudge()}<div class="ig-feed">${list}</div>`;
}
function viewPost() {
  const p = S.post;
  if (!p) return skel(1);
  const list = S.comments;
  return `${postCard(p, true)}
    <section class="card section" aria-labelledby="h-cm"><h2 id="h-cm" style="font-size:16px">Comments <span class="muted">${list?.length ?? ''}</span></h2>
      <div class="cwrap">${!list ? skel(1) : list.length ? commentThread(list, p.author?.id || p.authorId) : '<div class="muted sm">No comments yet. Say something nice about the work.</div>'}</div>
      ${meId() ? commentForm(`data-id="${esc(p.id)}"`) : `<p class="xs muted">Sign in to comment.</p>`}
    </section>`;
}
function crewPreviewCard(d) {
  const f = crewFields(d);
  const isSch = d.kind === 'school';
  const s = isSch ? schoolCohortFields(d) : null;
  const sub = isSch
    ? `${[s.school || 'School cohort', s.program, s.term].filter(Boolean).map(esc).join(' · ')} · 1 member`
    : `${f.kind === 'trade' ? esc(tradeLabel(f.trade) || 'Trade crew') : 'Passion crew'}${f.region ? ` · ${esc(f.region)}` : ''} · 1 member`;
  return `<section class="card crew-hero crew-preview" style="--cc:${crewColor(f)}"><div class="xs muted lbl" style="margin-bottom:8px">Preview</div>
    <div class="row" style="gap:14px;align-items:flex-start">${crewIcon({ ...f, avatar_url: d.avatar_url || null }, 'lg')}
      <div class="grow" style="min-width:0"><h2 style="margin:0;font-size:21px;word-wrap:break-word">${esc(f.name || (isSch ? 'Your class or cohort name' : 'Your crew name'))}</h2>
      <div class="xs muted" style="margin-top:2px">${sub}</div>
      <p class="sm crew-tagline" style="margin:8px 0 0">${esc(f.description || (isSch ? 'Residential & commercial wiring.' : 'A short line about what this crew is about.'))}</p></div></div></section>`;
}
function viewCrewForm(c) {
  const wantSchool = !c && S.hashQuery?.get('school') === '1';
  const freshDraft = !S.crewDraft || S.crewDraft.id !== (c?.id || null) || (!c && S.crewDraft._fromSchool !== wantSchool && !S.crewDraft.name && !S.crewDraft.school_name);
  if (freshDraft) S.crewDraft = c
    ? { id: c.id, name: c.name, description: c.description || '', kind: c.kind, trade: c.trade || S.me?.trade || 'electrical', region: c.region || '', icon: c.icon || 'hardhat', color: c.color || '#c9a463' }
    : { id: null, name: '', description: '', kind: wantSchool ? 'school' : 'trade', trade: tradeOk(S.me?.trade) ? S.me.trade : Object.keys(TRADES)[0], region: S.me?.city || '', icon: 'hardhat', color: '#ff8a1f', school_name: '', program: '', cohort_term: '', instructor_name: '', public_roster: true, _fromSchool: wantSchool };
  const d = S.crewDraft, f = crewFields(d), isSch = !c && d.kind === 'school';
  return `<div class="vibe-head" style="margin:2px 2px 12px"><h2 id="cf-head-title" style="font-size:20px;margin:0">${c ? 'Edit crew' : isSch ? 'Start a class cohort' : 'Start a crew'}</h2><p id="cf-head-sub" class="xs muted" style="margin:2px 0 0">${c ? 'Changes show everywhere right away. The invite link stays the same.' : isSch ? 'Set up your class in one step. You’ll get a shop-wall QR poster and live employer roster link right away.' : 'Your own corner of Proof. You run it, you invite people, they post to it.'}</p></div>
  <div id="cf-preview">${crewPreviewCard(d)}</div>
  <form data-form="crew-save" data-id="${esc(c?.id || '')}" class="card section stack crew-form" style="--cc:${crewColor(f)}" novalidate>
    <div class="field"><label for="cf-name"><span id="cf-name-lbl">${isSch ? 'Class / cohort name' : 'Crew name'}</span> <span class="xs muted cf-count" data-for="name">${f.name.length}/40</span></label><input id="cf-name" name="name" class="input" value="${esc(d.name)}" required minlength="2" maxlength="40" placeholder="${isSch ? 'Electrical Tech · Fall 2026' : 'Gallatin Valley Sparkies'}" autocomplete="off"></div>
    <div class="field"><label for="cf-desc">Tagline <span class="xs muted cf-count" data-for="description">${(d.description || '').length}/90</span></label><input id="cf-desc" name="description" class="input" value="${esc(d.description)}" maxlength="90" placeholder="${isSch ? 'Residential & commercial wiring' : 'Wiring Bozeman one panel at a time.'}" autocomplete="off"></div>
    <fieldset class="cf-set"><legend class="lbl">Type</legend><div class="seg cf-kind${c ? '' : ' cf-kind-3'}">
      <label><input type="radio" name="kind" value="trade" ${d.kind === 'trade' ? 'checked' : ''}><span>Trade crew</span></label>
      <label><input type="radio" name="kind" value="passion" ${d.kind === 'passion' ? 'checked' : ''}><span>Passion crew</span></label>${c ? '' : `
      <label><input type="radio" name="kind" value="school" ${isSch ? 'checked' : ''}><span>School cohort</span></label>`}</div></fieldset>
    <div class="g2"><div class="field" id="cf-trade-wrap" ${d.kind === 'passion' ? 'hidden' : ''}><label for="cf-trade">Trade</label><select id="cf-trade" name="trade" class="input">${typeof tradeOptions === 'function' ? tradeOptions(d.trade) : Object.entries(TRADES).map(([k, v]) => `<option value="${k}" ${d.trade === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>${tradeCustomField('cf-trade', d.trade)}</div>
      <div class="field"><label for="cf-region">Home town <span class="xs muted">optional</span></label><input id="cf-region" name="region" class="input" value="${esc(d.region)}" maxlength="60" placeholder="Bozeman, MT or Gallatin Valley" autocomplete="off"></div></div>
    ${c ? '' : `<div id="cf-school-wrap" class="cf-school-box stack" ${isSch ? '' : 'hidden'}>
      <div class="cf-school-head"><span class="cf-school-k">School cohort details</span><span class="xs muted">Shown on your class page and employer roster</span></div>
      <div class="field"><label for="cf-school-name">School name</label><input id="cf-school-name" name="school_name" class="input" value="${esc(d.school_name || '')}" maxlength="120" placeholder="Gallatin College MSU" autocomplete="organization"></div>
      <div class="g2">
        <div class="field"><label for="cf-program">Program <span class="xs muted">optional</span></label><input id="cf-program" name="program" class="input" value="${esc(d.program || '')}" maxlength="80" placeholder="Electrical Technology" autocomplete="off"></div>
        <div class="field"><label for="cf-cohort-term">Grad term <span class="xs muted">optional</span></label><input id="cf-cohort-term" name="cohort_term" class="input" value="${esc(d.cohort_term || '')}" maxlength="40" placeholder="Spring 2027" autocomplete="off"></div>
      </div>
      <div class="field"><label for="cf-instructor-name">Instructor name <span class="xs muted">optional</span></label><input id="cf-instructor-name" name="instructor_name" class="input" value="${esc(d.instructor_name || '')}" maxlength="80" placeholder="Dave Miller" autocomplete="name"></div>
      <label class="card pp-toggle cf-roster-toggle" for="cf-public-roster"><span class="grow"><b class="sm">Public employer roster</b><span class="xs muted">Lets visiting contractors view your live class roster via link.</span></span><span class="switch"><input type="checkbox" id="cf-public-roster" name="public_roster" ${d.public_roster !== false ? 'checked' : ''}><span class="tr"></span></span></label>
    </div>`}
    <fieldset class="cf-set"><legend class="lbl">Icon</legend><div class="icon-grid">${Object.entries(CREW_ICONS).map(([k, g]) => `<label class="ipick" title="${esc(k)}"><input type="radio" name="icon" value="${esc(k)}" ${f.icon === k ? 'checked' : ''} aria-label="${esc(k)} icon"><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${g}</svg></span></label>`).join('')}</div></fieldset>
    <fieldset class="cf-set"><legend class="lbl">Color</legend><div class="swatches">${CREW_PALETTE.map((col) => `<label class="swatch"><input type="radio" name="color" value="${col}" ${f.color === col ? 'checked' : ''} aria-label="Color ${col}"><span style="background:${col}"></span></label>`).join('')}</div></fieldset>
    <p class="xs muted" style="margin:0">Real crews, real names. No slurs or adult stuff. You can start up to 5 crews a day.</p>
    <div class="row wrap" style="gap:8px"><button id="cf-submit" class="btn gold" type="submit">${c ? 'Save changes' : isSch ? `${icon('i-plus')} Create class cohort` : `${icon('i-plus')} Create crew`}</button><a class="btn ghost" href="${c ? crewHref(c) : '#/proof'}">Cancel</a></div>
  </form>
  ${c && c.created_by === meId() ? `<section class="card section danger-zone"><h3 style="margin:0 0 4px">Delete crew</h3><p class="xs muted" style="margin:0 0 10px">Removes the crew and its member list. Posts stay up without the crew tag.</p><button class="btn small bad" type="button" data-action="open-sheet" data-sheet="crew-delete" data-id="${esc(c.id)}">Delete ${esc(c.name)}</button></section>` : ''}`;
}
/** Read the crew form into the draft and refresh the live preview without re-rendering the form. */
function syncCrewForm(form) {
  const fd = new FormData(form);
  const pubEl = form.querySelector('#cf-public-roster');
  const draft = S.crewDraft || (S.crewDraft = { id: form.dataset.id || null });
  Object.assign(draft, {
    name: fd.get('name') || '', description: fd.get('description') || '', kind: fd.get('kind') || 'passion',
    trade: tradeFromForm(form, form.querySelector('#cf-trade')) || null, region: fd.get('region') || '', icon: fd.get('icon') || 'hardhat', color: fd.get('color') || '#c9a463',
    ...(pubEl ? {
      school_name: fd.get('school_name') || '', program: fd.get('program') || '', cohort_term: fd.get('cohort_term') || '',
      instructor_name: fd.get('instructor_name') || '', public_roster: !!pubEl.checked,
    } : {}),
  });
  const d = S.crewDraft, isEdit = !!form.dataset.id, isSch = !isEdit && d.kind === 'school';
  const pv = document.getElementById('cf-preview'); if (pv) pv.innerHTML = crewPreviewCard(d);
  form.style.setProperty('--cc', crewColor(crewFields(d)));
  const tw = document.getElementById('cf-trade-wrap'); if (tw) tw.hidden = d.kind === 'passion';
  const sw = document.getElementById('cf-school-wrap'); if (sw) sw.hidden = !isSch;
  if (!isEdit) {
    const ht = document.getElementById('cf-head-title'); if (ht) ht.textContent = isSch ? 'Start a class cohort' : 'Start a crew';
    const hs = document.getElementById('cf-head-sub'); if (hs) hs.textContent = isSch ? 'Set up your class in one step. You’ll get a shop-wall QR poster and live employer roster link right away.' : 'Your own corner of Proof. You run it, you invite people, they post to it.';
    const nl = document.getElementById('cf-name-lbl'); if (nl) nl.textContent = isSch ? 'Class / cohort name' : 'Crew name';
    const ni = document.getElementById('cf-name'); if (ni) ni.placeholder = isSch ? 'Electrical Tech · Fall 2026' : 'Gallatin Valley Sparkies';
    const di = document.getElementById('cf-desc'); if (di) di.placeholder = isSch ? 'Residential & commercial wiring' : 'Wiring Bozeman one panel at a time.';
    const sb = document.getElementById('cf-submit'); if (sb) sb.innerHTML = isSch ? `${icon('i-plus')} Create class cohort` : `${icon('i-plus')} Create crew`;
  }
  form.querySelectorAll('.cf-count').forEach((el) => { const k = el.dataset.for; el.textContent = `${String(d[k] || '').length}/${k === 'name' ? 40 : 90}`; });
}
function viewCrewPage() {
  if (S.params[0] === 'new') return viewCrewForm(null);
  if (!S.params[0]) return viewCrewsList();   // v81: bare #/crews is the Crews directory
  const c = S.crewPage;
  if (!c && (!S.params[0] || (S.crewMiss && S.crewMiss === S.params[0]))) return `<div class="empty crew-missing"><h3 style="margin:0 0 6px;color:var(--ink)">Crew not found</h3><p class="sm" style="margin:0 0 14px">It may have been deleted, or the link is wrong.</p><button class="btn small gold" type="button" data-action="back">Back</button></div>`;
  if (!c) return skel(2);
  const own = !!(meId() && c.created_by === meId());
  const leads = own || leadsCrew(c.id) || !!(c.isLeader && meId() && c.isMember);   // v100: owner or co-leader
  if (S.params[1] === 'edit') return (leads || (S.isAdmin && meId())) ? viewCrewForm(c) : empty('Only the crew owner or a crew leader can edit it.');   // v88: Kallus admins can open Edit crew to set the crew photo
  const url = crewInvite(c);
  return `<section class="card crew-hero" style="--cc:${crewColor(c)}">
    <div class="row" style="gap:14px;align-items:flex-start">${crewIcon(c, 'lg')}
      <div class="grow" style="min-width:0"><h2 style="margin:0;font-size:21px">${esc(c.name)}</h2><div class="xs muted" style="margin-top:2px">${crewKind(c)}${c.region ? ` · ${esc(c.region)}` : ''} · ${c.memberCount} member${c.memberCount === 1 ? '' : 's'}</div>
      ${c.owner ? `<div class="xs muted" style="margin-top:2px">Started by <a href="#/u/${esc(c.owner.id)}">${esc(c.owner.displayName || 'a member')}</a>${own ? ' (you)' : ''}</div>` : ''}
      ${c.description ? `<p class="sm crew-tagline" style="margin:8px 0 0">${esc(c.description)}</p>` : ''}</div></div>
    ${c.membersHidden ? `<p class="xs muted crew-lock" style="margin:14px 0 0">${icon('i-lock')} Members are visible to the crew${meId() ? '. Join to see who’s in it.' : '. Sign in and join to see who’s in it.'}</p>` : ''}
    ${c.members?.length ? `<div class="row crew-members" style="margin-top:14px" aria-label="Members">${c.members.slice(0, 10).map((m) => av(m, 'sm')).join('')}${c.memberCount > 10 ? `<span class="xs muted">+${c.memberCount - 10}</span>` : ''}</div>` : ''}
    <div class="row wrap" style="margin-top:14px;gap:8px">
      ${c.isMember ? `<a class="btn gold small" href="#/compose" data-action="compose-crew" data-id="${esc(c.id)}">${icon('i-plus')} Post to this crew</a>${own ? '' : `<button class="btn small ghost" type="button" data-action="crew-join" data-id="${esc(c.id)}">Leave crew</button>`}`
        : `<button class="btn gold small" type="button" data-action="crew-join" data-id="${esc(c.id)}">${icon('i-plus')} Join crew</button>`}
      ${c.isMember || own ? `<a class="btn small gold cg-btn" href="#/messages/g.${esc(c.id)}">${MSG_SVG} Chat</a>` : ''}
      <button class="btn small" type="button" data-action="open-sheet" data-sheet="crew-invite" data-id="${esc(c.id)}">Invite</button>
      <button class="btn small ghost" type="button" data-action="copy" data-text="${esc(url)}">${icon('i-link')} Copy invite</button>
      ${leads || (S.isAdmin && meId() && own) ? `<a class="btn small ghost" href="${crewHref(c)}/edit">Edit</a>` : ''}${c.isMember || own ? `<button class="btn small ghost" type="button" data-action="open-sheet" data-sheet="crew-members" data-id="${esc(c.id)}">Members</button>` : ''}</div>
  </section>
  ${crewVisCard(c, leads)}
  ${crewPostsLocked(c, own) ? '<div class="sec-h"><h3>Posts</h3></div><div class="empty crew-posts-lock">' + icon('i-lock') + '<b>Posts are visible to the crew</b><span class="xs muted">Join to see what the crew shares.</span></div>' : ''}
  <div class="sec-h"${crewPostsLocked(c, own) ? ' hidden' : ''}><h3>Posts${c.crew_only ? ' <span class="pill cv-pill">' + icon('i-lock') + ' Crew only</span>' : ''}</h3><span class="xs muted">${S.crewPosts ? S.crewPosts.length : ''}</span></div>
  <div class="stack"${crewPostsLocked(c, own) ? ' hidden' : ''}>${!S.crewPosts ? skel(1) : S.crewPosts.length ? S.crewPosts.map((p) => postCard(p)).join('') : empty(c.isMember ? 'No posts yet. Be the first to post to this crew.' : 'No posts yet. Join and be the first.')}</div>`;
}
const AI_PRIVACY = 'Kallus uses captions people keep to make AI suggestions better. Your info stays in Kallus.';
function viewCompose() {
  const ph = S.compose.photo, crop = S.compose.crop || 'orig', scenes = Object.keys(SCENES), multi = (S.compose.photos || []).length > 1;
  const thumbs = LIVE ? '' : `<div class="cp2-demo"><div class="xs muted">Or try a demo photo</div><div class="thumbs" role="group" aria-label="Demo illustrations">${scenes.map((k) => `<button type="button" data-action="pick-scene" data-scene="${k}" aria-pressed="${ph?.scene === k}" aria-label="${esc(SCENES[k].label)}"><svg viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${SCENES[k].svg}</svg></button>`).join('')}</div></div>`;
  const aiRow = ph ? `<div class="cp2-ai"><button type="button" class="ai-chip" data-action="ai-fill" ${S.compose.aiBusy ? 'disabled aria-busy="true"' : ''}>✨ ${S.compose.aiBusy ? 'Reading photo…' : 'AI fill'}</button>${S.compose.ai ? `<span class="ai-hint" id="cp-ai-hint">Suggested by AI, edit anything <button type="button" data-action="ai-clear">Clear</button></span>` : ''}</div><p class="ai-note" id="cp-ai-note">${AI_PRIVACY}</p>` : '';
  return `<form data-form="create-post" class="stack compose2${S.compose.aiBusy ? ' ai-busy' : ''}">
    ${S.compose.aiHint && !isEmployer() ? '<div class="cp2-tip"><span aria-hidden="true">✨</span><span>Pick a job photo and <b>AI fill</b> writes the caption for you.</span></div>' : ''}
    ${S.compose.clipJob ? clipJobHtml() : ph ? `<div class="cp2-prev crop-${crop}${ph.type === 'video' ? ' is-clip' : ''}" id="cp-preview">${ph.type === 'video' ? composeClipHtml(ph) : photoHtml(ph, false)}${multi ? '' : `<button type="button" class="cp2-x" id="cp-clear" data-action="clear-photo" aria-label="Remove photo">${icon('i-x')}</button><label class="cp2-swap">Change<input type="file" accept="image/*,video/*" class="sr-only" data-action="pick-photo"></label>`}</div>${cpStrip()}
      ${ph.type === 'upload' ? `<div class="seg cp2-crop" role="group" aria-label="Crop">${[['orig', 'Original'], ['square', 'Square'], ['portrait', '4:5']].map(([k, l]) => `<button type="button" data-action="cp-crop" data-v="${k}" aria-pressed="${crop === k}">${l}</button>`).join('')}</div>` : ''}`
    : `<label class="cp2-pick" id="cp-preview">${icon('i-camera')}<b>Choose photos or a clip</b><span class="xs muted">Up to ${MAX_POST_PHOTOS()} photos, or 15 seconds of video. Or just write below</span><input type="file" accept="image/*,video/*" multiple class="sr-only" data-action="pick-photo"></label>${thumbs}`}
    ${aiRow}
    <div class="field"><label for="cp-body" class="sr-only">Caption</label><textarea id="cp-body" name="body" class="input cp2-cap" maxlength="2000" placeholder="${ph ? 'Write a caption…' : 'What did you build, fix, catch or haul?'}"></textarea></div>
    <div class="cp2-cats" role="radiogroup" aria-label="Type of post">${Object.entries(CATEGORIES).map(([k, l], i) => `<label class="chip"><input type="radio" name="category" value="${k}" ${i === 0 ? 'checked' : ''} class="sr-only"> ${esc(l)}</label>`).join('')}</div>
    ${audienceHtml()}
    ${isEmployer() ? '' : `<label class="card pp-toggle" for="cp-pp"><span class="grow"><b class="sm">Add to my Passport</b><span class="xs muted" id="cp-pp-note" data-t="Saves it as finished work. Needs a photo or clip.">${crewById(S.compose.crewId)?.crew_only ? 'Passport entries are public, so crew-only posts stay out of your Passport.' : 'Saves it as finished work. Needs a photo or clip.'}${(S.compose.photos || []).length > 6 ? ' Your Passport keeps the first 6 photos.' : ''}</span></span><span class="switch"><input type="checkbox" id="cp-pp" name="addToPassport" ${crewById(S.compose.crewId)?.crew_only ? 'disabled' : 'checked'}><span class="tr"></span></span></label>`}
    <details class="cp2-more"${S.compose.crewId ? ' open' : ''}><summary>More options</summary><div class="stack" style="margin-top:10px">
      <div class="field"><label for="cp-tags">Tags</label><input id="cp-tags" name="tags" class="input" placeholder="electrical, bozeman, elk" autocomplete="off"></div>
      ${isEmployer() ? '' : `<div class="field"><label for="cp-ppd">Passport line</label><input id="cp-ppd" name="ppDesc" class="input" maxlength="160" placeholder="Ran 200A service upgrade, panel swap, residential" autocomplete="off"><input type="hidden" id="cp-ppt" name="ppTrade"></div>`}
      ${ph && !LIVE ? thumbs : ''}</div></details>
    <button class="btn gold block" type="submit" id="cp-share">${audienceShare()}</button>
    <p class="xs muted" style="margin:0;text-align:center">Real names. Real work.</p></form>`;
}
function viewUser() {
  const u = S.user; if (!u) return skel(1);
  if (S.params?.[1] === 'connections') return viewUserConnections();
  const mine = u.id === meId(), st = S.userConn, blocked = st?.blockedByMe || isBlocked(u.id);
  if (blocked && !mine) return `<section class="card" style="text-align:center;padding:24px 14px">${avBox(u.displayName, u.color, null, 'lg')}<h2 style="margin-top:10px">${esc(u.displayName)}</h2>
    <p class="sm muted" style="max-width:40ch;margin:8px auto 14px">You blocked this person. They can’t connect with you or comment on your posts, and you won’t see their posts.</p>
    <button class="btn small ghost" type="button" data-action="unblock-user" data-id="${esc(u.id)}" data-name="${esc(u.displayName)}">Unblock</button></section>`;
  const cn = st?.count, posts = S.userPosts, work = S.userWork, bd = u.badge || { criteria: [] };
  const stat = (n, l, href) => (href ? `<a class="igp-st" href="${href}"><b>${n}</b><span>${l}</span></a>` : `<div class="igp-st"><b>${n}</b><span>${l}</span></div>`);
  return `<section class="igp" aria-label="${esc(u.displayName)} profile">
    <div class="igp-top"><div class="igp-av">${av(u, 'xl')}</div><div class="igp-stats">${stat(posts?.length ?? '–', 'posts')}${stat(cn ?? '–', cn === 1 ? 'connection' : 'connections', mine ? '#/connections' : meId() ? `#/u/${esc(u.id)}/connections` : '')}${stat(u.followers ?? 0, u.followers === 1 ? 'follower' : 'followers')}</div>
      ${!mine && meId() ? `<button class="iconbtn umenu" type="button" data-action="user-menu" data-id="${esc(u.id)}" data-name="${esc(u.displayName)}" aria-label="More options for ${esc(u.displayName)}">${icon('i-more')}</button>` : ''}</div>
    <div class="igp-id"><h2>${esc(u.displayName)}${seal(bd.verified)}</h2>
      <div class="igp-sub">${[u.handle ? `@${esc(u.handle)}` : '', esc(u.title || '')].filter(Boolean).join(' · ')}</div>
      ${u.kind === 'worker' && (workLine(u) || u.hiring) ? `<div class="igp-sub igp-work">${esc(workLine(u))}${hiringTag(u)}</div>` : ''}
      ${u.city ? `<div class="igp-sub">${icon('i-pin')} ${esc([u.city, u.region].filter(Boolean).join(', '))}</div>` : ''}
      ${u.bio ? `<p class="igp-bio">${esc(u.bio)}</p>` : ''}
      ${(u.crews || []).filter(Boolean).length ? `<div class="row wrap" style="gap:6px;margin-top:8px">${(u.crews || []).filter(Boolean).map((c0) => { const c = crewOf(c0); return `<a class="pill crewpill" style="color:${crewInk(c)};border-color:${crewColor(c)}55" href="${crewHref(c)}">${crewIcon(c, 'xs')}<span>${esc(c.name)}</span></a>`; }).join('')}</div>` : ''}
      ${!mine && st ? `<div style="margin-top:8px">${mutualLine(st)}</div>` : ''}</div>
    <div class="igp-btns">${mine ? `<button class="btn small" type="button" data-action="open-sheet" data-sheet="edit-profile">Edit profile</button><a class="btn small" href="#/passport">Open my Passport</a>` : meId() ? `${connectBtn(u)}${messageBtn(u)}${followBtn('user', u.id)}` : ''}</div>
    ${!mine && st?.status === 'incoming' ? `<p class="xs muted" style="margin:8px 0 0">${esc(u.displayName.split(' ')[0])} asked to connect. <button class="clink" type="button" data-action="conn-decline" data-id="${esc(u.id)}" data-name="${esc(u.displayName)}">Decline</button></p>` : ''}
  </section>
  <div class="igp-tab" role="heading" aria-level="3"><svg class="i" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M9.2 3.5v17M14.8 3.5v17M3.5 9.2h17M3.5 14.8h17"/></svg><span>Posts</span></div>
  ${!posts ? skel(1) : posts.length ? `<div class="igp-grid">${posts.map((p) => `<a class="igp-cell" href="#/post/${esc(p.id)}" aria-label="Post: ${esc((p.body || 'photo').slice(0, 40))}">${p.photos?.[0] ? photoHtml(p.photos[0], false) : `<span class="igp-txt">${esc((p.body || '').slice(0, 90))}</span>`}${p.video ? playBadge(p.video) : (p.photos || []).length > 1 ? '<span class="igp-multi" aria-hidden="true">❐</span>' : ''}</a>`).join('')}</div>`
    : mine ? emptyNext('Share your first post', 'A photo of a job you’re proud of is a great start.', '#/compose', 'New post') : `<div class="igp-empty">No posts yet</div>`}
  ${u.kind === 'worker' ? `<section class="card section igp-pp" aria-labelledby="igp-pp-h"><div class="row between"><div><h3 id="igp-pp-h">${icon('i-passport')} Passport</h3><div class="xs muted">${bd.verified ? 'Verified tradesperson' : `${bd.criteria.filter((c) => c.met).length}/${bd.criteria.length} toward Verified`} · ${work ? work.length : '–'} finished job${work?.length === 1 ? '' : 's'}</div>${coCount((work || []).filter(coConfirmed).length)}</div>${mine ? '<a class="btn small" href="#/passport">Open</a>' : ''}</div>
    <div style="margin-top:10px">${workReel(work, 'user', mine)}</div>${pubCreds(u, mine)}</section>` : ''}`;
}
const CRED_KIND = { license: 'License', certification: 'Certification', training: 'Training', safety: 'Safety' };
/** What someone else may see of a license or cert: type, name, issuer, state, expiry. Never the number, a document or an issue date. */
const pubCredState = (c) => (!c.expiresOn ? { label: 'No expiry', expired: false } : daysUntil(c.expiresOn) < 0 ? { label: 'Expired', expired: true } : { label: `Valid through ${fmtDate(c.expiresOn, { month: 'short', year: 'numeric' })}`, expired: false });
function pubCreds(u, mine) {
  const c = S.userCreds; if (!c) return '';
  const first = esc((u.displayName || 'This member').split(' ')[0]);
  if (c.private) return `<div class="pcreds" aria-labelledby="pcreds-h"><h4 id="pcreds-h">Licenses &amp; certs</h4><p class="pcreds-priv">${icon('i-shield')}<span><b>Private.</b> ${first} keeps licenses and certs to themselves.</span></p></div>`;
  if (!c.items.length) return mine ? `<div class="pcreds" aria-labelledby="pcreds-h"><h4 id="pcreds-h">Licenses &amp; certs</h4><p class="xs muted" style="margin:0">None yet. <a href="#/passport">Add yours in Passport</a>. Members will see the name, issuer and expiry only, never your numbers or documents.</p></div>` : '';
  const hidden = mine && S.userVis && S.userVis.credentials === false;
  return `<div class="pcreds" aria-labelledby="pcreds-h"><h4 id="pcreds-h">Licenses &amp; certs <span class="pcreds-n">${c.items.length}</span></h4>
    ${hidden ? `<p class="xs muted" style="margin:0 0 6px">Only you can see this right now. <a href="#/me">Privacy settings</a></p>` : ''}
    <ul class="pcreds-l">${c.items.map((x) => { const st = pubCredState(x), sub = [CRED_KIND[x.kind], x.issuer, x.region].filter(Boolean).join(' · ');
      return `<li class="pcred${st.expired ? ' is-exp' : ''}"><div class="pcred-t"><b>${esc(x.name)}</b><div class="xs muted">${esc(sub)}</div></div><span class="pcred-s xs">${esc(st.label)}</span></li>`; }).join('')}</ul>
    ${mine ? '<a class="xs" href="#/passport">Manage in Passport</a>' : ''}</div>`;
}
function viewUserConnections() {
  const u = S.user, L = S.userConns; if (!u) return skel(1);
  const mine = u.id === meId(), first = esc((u.displayName || 'This member').split(' ')[0]);
  const head = `<a class="uc-back" href="#/u/${esc(u.id)}">${icon('i-back')}<span>${mine ? 'My profile' : esc(u.displayName)}</span></a>`;
  if (!L) return head + skel(3);
  const n = L.total, mut = L.people.filter((x) => x.mutual && x.status !== 'self').length;
  const title = `<div class="uc-h">${av(u, 'sm')}<div class="grow"><h2>${mine ? 'Your connections' : `${first}’s connections`}</h2><div class="xs muted">${n} ${n === 1 ? 'connection' : 'connections'}${!mine && mut ? ` · ${mut} mutual` : ''}</div></div></div>`;
  if (L.private) return `${head}${title}<div class="card uc-priv">${icon('i-shield')}<div><b>Private</b><div class="sm muted">${first} keeps their connections private. You can still see how many there are.</div></div></div>`;
  const row = (x) => { const p = x.user, who = x.status === 'self' ? 'You' : x.mutual ? 'Mutual connection' : '';
    return `<div class="prow-item ev-row">${av(p, 'sm')}<a class="grow ev-l" href="#/u/${esc(p.id)}"><div class="sm name">${esc(p.displayName)}${seal(p.badge?.verified)}</div><div class="xs muted ell">${esc([tradeLabel(p.trade) || p.title, nmPlace(p)].filter(Boolean).join(' · ')) || 'Member'}</div>${who ? `<div class="xs sres-why">${who}</div>` : ''}</a><div class="ev-a">${connectBtn(p, 'xs')}${messageBtn(p)}</div></div>`; };
  return `${head}${title}${L.people.length ? `<div class="card nyl ev-list">${L.people.map(row).join('')}</div>` : '<div class="empty">No connections to show yet.</div>'}`;
}

// 12. Passport ---------------------------------------------------------------------
function badgeCard(b, mine = true) {
  const met = b.criteria.filter((c) => c.met).length;
  return `<section class="card" aria-labelledby="h-badge">
    <div class="row between"><div class="row">${b.verified ? `<span style="width:30px;height:30px">${icon('i-seal')}</span>` : ''}<div><h2 id="h-badge" style="font-size:16px">${b.verified ? 'Verified tradesperson' : 'Verified badge'}</h2><div class="xs muted">${b.verified ? 'Shown on your posts and applications' : `${met} of ${b.criteria.length} done`}</div></div></div>${b.verified ? '<span class="pill gold">Earned</span>' : `<span class="pill">${met}/${b.criteria.length}</span>`}</div>
    <div style="margin-top:8px">${b.criteria.map((c) => `<div class="crit"><span class="ck ${c.met ? 'y' : 'n'}" aria-label="${c.met ? 'done' : 'not yet'}">${c.met ? '✓' : ''}</span><div><div class="sm name" style="font-weight:600">${esc(c.label)}</div><div class="xs muted">${esc(c.detail)}</div>${!c.met && c.progress > 0 ? `<div class="bar" style="margin-top:5px;height:5px"><span style="width:${Math.round(c.progress * 100)}%;background:var(--gold)"></span></div>` : ''}</div><span class="xs muted">${Math.round(c.progress * 100)}%</span></div>`).join('')}</div>
    ${mine && S.me ? `<div class="crit opt"><span class="ck ${S.me.avatarUrl ? 'y' : 'n'}" aria-label="${S.me.avatarUrl ? 'done' : 'not yet'}">${S.me.avatarUrl ? '✓' : ''}</span><div><div class="sm name" style="font-weight:600">Profile photo <span class="pill" style="margin-left:4px">Optional</span></div><div class="xs muted">${S.me.avatarUrl ? 'Crews and employers can see who they’re working with.' : 'Add a photo so crews and employers know who they’re working with. Not needed for Verified.'}</div></div>${S.me.avatarUrl ? '' : avPickBtn('Add', 'btn small')}</div>` : ''}
    ${mine ? `<p class="xs muted" style="margin:8px 0 0">Two rules, same for everyone: a real email and ${CONFIG.badge.minWorkEntries} finished jobs with your own photos. Kallus doesn’t check photo ID.</p>` : ''}</section>`;
}
// 12a. Passport portfolio (completed work: photo + short description) -------------------------
const sinceShort = (d) => { if (!d) return '—'; const x = new Date(d); return `${x.toLocaleDateString('en-US', { month: 'short' })} ’${String(x.getFullYear()).slice(2)}`; };
const coConfirmed = (w) => w.company?.status === 'confirmed';
const coChip = (w) => (coConfirmed(w) ? `<span class="pill co-chip" title="${esc(w.company.name)} confirmed this job on Kallus">${icon('i-shield')} Confirmed by ${esc(w.company.name)}</span>` : '');
const coCount = (n) => (n ? `<div class="co-count">${icon('i-shield')}<span><b>${n}</b> job${n === 1 ? '' : 's'} confirmed by companies</span></div>` : '');
function workedWith(w, mine) {
  const c = w.company;
  if (!c) return mine ? `<button class="ww-add" type="button" data-action="ww-edit" data-id="${esc(w.id)}">${icon('i-plus')} Tag the company you did this for</button>` : '';
  const nm = c.id && c.ownerId ? `<a href="#/u/${esc(c.ownerId)}" data-action="close-sheet-nav">${esc(c.name)}</a>` : `<b>${esc(c.name)}</b>`;
  const note = mine && c.status === 'pending' ? `<div class="ww-st pend">${icon('i-clock')}<span><b>Pending</b> · we asked ${esc(c.name)} to confirm. Nothing else to do.</span></div>` : '';
  return `<div class="ww"><div class="ww-l">${icon('i-crew')}<span class="sm">Worked with ${nm}</span>${mine ? `<button class="clink xs ww-ch" type="button" data-action="ww-edit" data-id="${esc(w.id)}">Change</button>` : ''}</div>${coConfirmed(w) ? `<div class="ww-st ok">${icon('i-shield')}<span>Confirmed by <b>${esc(c.name)}</b></span></div>` : ''}${note}</div>`;
}
const coField = (p, cur = null) => `<div class="field co-field"><label for="${p}-co">Worked with <span class="xs muted" style="font-weight:500">· optional</span></label>
  <input id="${p}-co" name="companyName" class="input" data-co-input="${p}" value="${esc(cur?.name || '')}" placeholder="Company or GC you did the job for" autocomplete="off" autocapitalize="words" maxlength="120" aria-describedby="${p}-coh">
  <input type="hidden" name="companyId" id="${p}-coid" value="${esc(cur?.id || '')}"><div class="co-sugg" id="${p}-cos" role="listbox" aria-label="Companies on Kallus"></div>
  <div class="xs muted co-h" id="${p}-coh">${cur?.id ? '✓ On Kallus. They can confirm it with one tap.' : 'If they’re on Kallus, they can confirm it with one tap.'}</div></div>`;
const vouchChip = (w) => (w.vouched ? `<span class="pill ok vouch-chip" title="${esc(w.vouchedName ? `Vouched by ${w.vouchedName}` : 'Vouched by another Kallus member')}">${icon('i-check')} Vouched</span>` : '');
function portfolioStats(st, light = false) {
  const items = [[st.entries, st.entries === 1 ? 'Work entry' : 'Work entries'], [st.trades, st.trades === 1 ? 'Trade' : 'Trades'], [st.towns, st.towns === 1 ? 'Town' : 'Towns'], [sinceShort(st.memberSince), 'Member since']];
  return `<div class="pstats${light ? ' light' : ''}">${items.map(([v, l], i) => `<div class="pstat${i === 3 ? ' since' : ''}"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('')}</div>`;
}
function workTile(w, i, src) {
  return `<button class="reel-t${i === 0 ? ' big' : ''}" type="button" data-action="open-work" data-id="${esc(w.id)}" data-src="${src}" aria-label="Open work: ${esc(w.description.slice(0, 60))}">
    ${photoHtml(w.photos[0], false)}
    <span class="reel-o"><span class="reel-d">${esc(w.description.length > 84 ? w.description.slice(0, 80) + '…' : w.description)}</span><span class="reel-m">${esc([w.town, fmtDate(w.workDate, { month: 'short', year: 'numeric' })].filter(Boolean).join(' · '))}</span></span>
    ${w.video ? playBadge(w.video) : w.photos.length > 1 ? `<span class="count">${icon('i-camera')}${w.photos.length}</span>` : ''}${w.vouched ? `<span class="reel-v" aria-label="Vouched">${icon('i-check')}</span>` : ''}${coConfirmed(w) ? `<span class="reel-c" aria-label="Confirmed by ${esc(w.company.name)}">${icon('i-shield')}</span>` : ''}</button>`;
}
function workReel(entries, src, mine = false) {
  if (!entries) return skel(1);
  if (!entries.length) return mine ? `<button class="card reel-empty" type="button" data-action="open-sheet" data-sheet="add-work"><span class="reel-empty-ic">${icon('i-camera')}</span><b>Your first finished job starts your Passport</b><span class="btn gold small">${icon('i-plus')} Add finished work</span></button>` : empty('No work added yet.');
  return `<div class="reel">${entries.map((w, i) => workTile(w, i, src)).join('')}</div>${LIVE ? '' : '<p class="xs muted" style="margin:6px 2px 0">Demo: illustrations stand in for real jobsite photos.</p>'}`;
}
function workTimeline(entries, src) {
  if (!entries?.length) return workReel(entries, src, src === 'pp');
  let last = ''; const out = [];
  for (const w of entries) {
    const m = fmtDate(w.workDate, { month: 'long', year: 'numeric' });
    if (m !== last) { out.push(`<div class="tl-m">${esc(m)}</div>`); last = m; }
    out.push(`<button class="tl-i" type="button" data-action="open-work" data-id="${esc(w.id)}" data-src="${src}"><span class="tl-ph">${photoHtml(w.photos[0], false)}${w.video ? playBadge(w.video, true) : ''}</span><span class="tl-b"><span class="sm tl-d">${esc(w.description)}</span><span class="row wrap" style="gap:6px;margin-top:6px">${w.trade ? `<span class="pill">${esc(tradeLabel(w.trade) || w.trade)}</span>` : ''}${w.town ? `<span class="pill">${icon('i-pin')} ${esc(w.town)}</span>` : ''}${vouchChip(w)}${coChip(w)}</span></span></button>`);
  }
  return `<div class="tl">${out.join('')}</div>`;
}
const findWork = (id, src) => (src === 'share' ? S.shared?.work?.entries : src === 'user' ? S.userWork : S.pp?.work)?.find((w) => w.id === id);
function workSheet(sh) {
  const w = findWork(sh.id, sh.src); if (!w) return `${sheetHead('Work')}${empty('This work entry is gone.')}`;
  const mine = sh.src === 'pp' || (sh.src === 'user' && w.workerId === meId());
  const canVouch = sh.src === 'user' && !mine && !!meId() && (!w.vouched || w.vouchedById === meId());
  const c = w.crew && crewOf(w.crew);
  return `${sheetHead(esc(w.trade ? tradeLabel(w.trade) || 'Work' : 'Completed work'))}<div class="stack">
    <div class="wk-car" tabindex="0" aria-label="Photos">${w.video ? workClipHtml(w) : ''}${(w.video ? w.photos.slice(1) : w.photos).map((p, i) => `<div class="photo">${photoHtml(p, !LIVE)}${w.photos.length > 1 ? `<span class="count">${i + 1}/${w.photos.length}</span>` : ''}</div>`).join('')}</div>
    <p class="wk-desc">${esc(w.description)}</p>
    <div class="row wrap" style="gap:6px">${w.town ? `<span class="pill">${icon('i-pin')} ${esc(w.town)}${w.region ? `, ${esc(w.region)}` : ''}</span>` : ''}<span class="pill">${icon('i-clock')} ${fmtDate(w.workDate)}</span>${c ? `<span class="pill crewpill" style="color:${crewInk(c)};border-color:${crewColor(c)}55">${crewIcon(c, 'xs')}<span>${esc(c.name)}</span></span>` : ''}${vouchChip(w)}</div>
    ${w.tags?.length ? `<div class="tags">${w.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}
    ${mine && S.wwEdit === w.id ? `<form data-form="ww-save" data-id="${esc(w.id)}" class="stack ww-form" style="gap:8px">${coField('ww', w.company)}<div class="row wrap"><button class="btn small gold" type="submit">Save</button>${w.company ? `<button class="btn small ghost" type="button" data-action="ww-remove" data-id="${esc(w.id)}">Remove</button>` : ''}<button class="btn small ghost" type="button" data-action="ww-cancel">Cancel</button></div></form>` : workedWith(w, mine)}
    ${w.vouched ? `<div class="backed">${icon('i-shield')}<span>Vouched by <b>${esc(w.vouchedName || 'a Kallus member')}</b>${w.vouchNote ? `: “${esc(w.vouchNote)}”` : ''}</span></div>` : ''}
    ${canVouch ? (w.vouchedById === meId() ? `<button class="btn small ghost" type="button" data-action="vouch-work" data-id="${esc(w.id)}" data-withdraw="1">Take back my vouch</button>`
      : `<form data-form="vouch-work" data-id="${esc(w.id)}" class="stack" style="gap:8px"><div class="field"><label for="vw-n">Saw this work? Vouch for it (optional note)</label><input id="vw-n" name="note" class="input" maxlength="200" placeholder="e.g. I ran this job with them"></div><button class="btn gold small" type="submit">${icon('i-check')} Vouch for this work</button></form>`) : ''}
    ${mine ? `<div class="row wrap">${w.postId ? `<a class="btn small" href="#/post/${esc(w.postId)}" data-action="close-sheet-nav">View on Proof</a>` : ''}<button class="btn small danger" type="button" data-action="delete-work" data-id="${esc(w.id)}">${icon('i-x')} Delete</button></div>
      ${w.vouched ? '' : '<p class="xs muted" style="margin:0">Want it backed? Anyone signed in to Kallus can open this from your profile and vouch for it. It’s a bonus, not a requirement.</p>'}` : ''}
    ${sh.src !== 'share' && meId() ? workComments(w, mine) : ''}
  </div>`;
}
let workDraft = { photos: [] };
const localIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };   // the worker's own calendar day, not UTC
const workPhotosHtml = () => (workDraft.photos.length ? workDraft.photos.map((p, i) => `<div class="wk-th">${photoHtml(p, false)}<button type="button" class="wk-x" data-action="remove-work-photo" data-i="${i}" aria-label="Remove photo ${i + 1}">${icon('i-x')}</button></div>`).join('') : `<div class="wk-ph-empty">${icon('i-camera')}<span class="sm">Add photos of the finished work</span><span class="xs muted">At least 1, up to 6</span></div>`);
function updateWorkPhotos() { const b = document.getElementById('wk-photos'); if (b) b.innerHTML = workPhotosHtml(); const l = document.getElementById('wk-add-l'); if (l) l.textContent = workDraft.photos.length ? `Add more (${workDraft.photos.length}/6)` : 'Add photos'; document.querySelectorAll('[data-action="pick-work-scene"]').forEach((x) => x.setAttribute('aria-pressed', String(workDraft.photos.some((p) => p.scene === x.dataset.scene)))); }
function addWorkSheet() {
  const me = S.me || {};
  return `${sheetHead('Add work')}<form data-form="add-work" class="stack">
    <div class="wk-photos" id="wk-photos" aria-live="polite">${workPhotosHtml()}</div>
    <label class="btn small">${icon('i-camera')} <span id="wk-add-l">${workDraft.photos.length ? `Add more (${workDraft.photos.length}/6)` : 'Add photos'}</span><input type="file" accept="image/*" multiple class="sr-only" data-action="pick-work-photos"></label>
    ${LIVE ? '' : `<div><div class="lbl" style="margin-bottom:6px">Or use demo illustrations</div><div class="thumbs" role="group" aria-label="Demo illustrations">${Object.keys(SCENES).map((k) => `<button type="button" data-action="pick-work-scene" data-scene="${k}" aria-pressed="${workDraft.photos.some((p) => p.scene === k)}" aria-label="${esc(SCENES[k].label)}"><svg viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${SCENES[k].svg}</svg></button>`).join('')}</div></div>`}
    <div class="field"><label for="wk-d" class="row between"><span>What did you build or fix?</span><span class="xs muted" id="wk-cnt">0/280</span></label><textarea id="wk-d" name="description" class="input" maxlength="280" required data-count="wk-cnt" placeholder="200A service upgrade. Old fuse box out, new panel in, passed inspection first try."></textarea></div>
    <div class="field"><label for="wk-t">Trade</label><select id="wk-t" name="trade" class="input">${tradeOptions(me.trade || '')}</select>${tradeCustomField('wk-t', me.trade || '')}</div>
    <div class="g2"><div class="field"><label for="wk-c">Town</label><input id="wk-c" name="town" class="input" data-place="wk" value="${esc(me.city || '')}" placeholder="Where was the job?" autocomplete="off" autocorrect="off" spellcheck="false" autocapitalize="words" enterkeyhint="done" maxlength="80"></div>
      <div class="field"><label for="wk-r">State / province</label><input id="wk-r" name="region" class="input" value="${esc(me.region || '')}" placeholder="MT" autocomplete="off" maxlength="40"></div></div>
    <datalist id="place-list">${placeMatches(me.city || '', S.placeKnown, 6).map((m) => `<option value="${esc(placeLabel(m))}"></option>`).join('')}</datalist>
    <div class="g2"><div class="field"><label for="wk-dt">Finished</label><input id="wk-dt" name="workDate" type="date" class="input" value="${localIso()}" max="${localIso()}" required></div>
      <div class="field"><label for="wk-cr">Crew (optional)</label><select id="wk-cr" name="crewId" class="input"><option value="">None</option>${(S.crews || []).filter((c) => !c.crew_only).map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></div></div>
    ${coField('wk')}
    <div class="field"><label for="wk-tags">Tags (optional, comma-separated)</label><input id="wk-tags" name="tags" class="input" maxlength="200" placeholder="panel upgrade, timber frame" autocomplete="off"></div>
    <label class="check-row"><input type="checkbox" name="alsoPost" checked> Also post it to Proof</label>
    <button class="btn gold block" type="submit">${icon('i-plus')} Add to Passport</button>
    <p class="xs muted" style="margin:0">Work photos show on your Passport, your profile and any share link you make. Skip faces, house numbers and anything a client wouldn’t want online.</p></form>`;
}

function viewPassport() {   // passport trim (v30)
  const pp = S.pp, me = S.me; if (!pp || !me) return skel(2);
  const st = me.stats, b = me.badge, work = pp.work || [];
  const pend = pp.entries.filter((e) => e.status !== 'confirmed');
  const vis = pp.visibility, live = pp.grants.filter((g) => !g.revokedAt && (!g.expiresAt || new Date(g.expiresAt) > new Date()));
  const pst = Domain.portfolio(work, me.joinedAt), view = S.ppView || 'grid';
  const need = CONFIG.badge.minWorkEntries, have = Number(st.workEntriesWithPhotos || 0), left = Math.max(0, need - have);
  const pct = b.criteria.length ? Math.round((b.criteria.reduce((n, c) => n + c.progress, 0) / b.criteria.length) * 100) : 0;
  const next = b.verified ? 'Shown on your posts' : !b.criteria.find((c) => c.key === 'email')?.met ? 'Confirm your email' : left ? `Add ${left} more finished job${left === 1 ? '' : 's'}` : 'Almost there';
  const meta = [`${pst.entries} job${pst.entries === 1 ? '' : 's'}`, pst.towns ? `${pst.towns} town${pst.towns === 1 ? '' : 's'}` : '', pst.vouched ? `${pst.vouched} vouched` : ''].filter(Boolean).join(' · ');
  const ring = `<span class="ppx-ring${b.verified ? ' done' : ''}" style="--p:${b.verified ? 100 : pct}" aria-hidden="true">${b.verified ? icon('i-check') : `<b>${pct}%</b>`}</span>`;
  const sumHtml = `<summary>${ring}<span class="ppx-vt"><${b.verified ? 'h2 id="h-badge"' : 'b'} class="ppx-vh">${b.verified ? 'Verified tradesperson' : 'Verified progress'}</${b.verified ? 'h2' : 'b'}><span class="xs ${b.verified ? 'muted' : 'ppx-next'}">${esc(next)}</span></span><span class="muted" aria-hidden="true">▾</span></summary>`;
  return `<section class="ppx-hero" aria-labelledby="pp-n">
    <div class="av-hero">${avBox(me.displayName, me.color, me.avatarUrl, 'lg', true)}<label class="av-edit" title="${me.avatarUrl ? 'Change photo' : 'Add a photo'}">${icon('i-camera')}<span class="sr-only">${me.avatarUrl ? 'Change profile photo' : 'Add a profile photo'}</span><input type="file" accept="image/*" class="sr-only" data-action="pick-avatar"></label></div>
    <div class="grow" style="min-width:0"><h2 id="pp-n">${esc(me.displayName)}${seal(b.verified)}</h2><div class="ppx-sub">${esc([me.title, [me.city, me.region].filter(Boolean).join(', ')].filter(Boolean).join(' · '))}</div>${workLine(me) || me.hiring ? `<div class="ppx-sub ppx-work">${esc(workLine(me))}${hiringTag(me)}</div>` : `<button type="button" class="clink xs ppx-ws" data-action="open-sheet" data-sheet="edit-profile">+ Add your work status</button>`}
      ${me.bio ? `<p class="ppx-bio">${esc(me.bio)}</p>` : `<button type="button" class="ai-chip ppx-ai" data-action="ai-headline-open">✨ Write my headline</button>`}
      <div class="ppx-meta">${esc(meta)} · <a class="nw conn-chip" href="#/connections">${S.myConn ? S.myConn.count : '–'} connection${S.myConn?.count === 1 ? '' : 's'}</a></div>${coCount(pst.companyConfirmed)}</div>
  </section>
  <details class="ppx-v">${sumHtml}${b.verified ? badgeCard(b).replace('id="h-badge"', 'id="h-badge-full"') : badgeCard(b)}</details>
  <div class="ppx-act"><button class="btn gold grow addwork-btn" type="button" data-action="open-sheet" data-sheet="add-work">${icon('i-camera')} Add finished work</button><button class="iconbtn ppx-share" type="button" data-action="pp-share" aria-label="Share your Passport">${icon('i-link')}</button></div>
  <div class="sec-h" style="margin-top:14px"><h3>Work</h3>${work.length > 1 ? `<div class="seg small" role="group" aria-label="Layout">${[['grid', 'Grid'], ['timeline', 'Timeline']].map(([k, l]) => `<button type="button" data-action="pp-view" data-v="${k}" aria-pressed="${view === k}">${l}</button>`).join('')}</div>` : ''}</div>
  ${view === 'timeline' ? workTimeline(work, 'pp') : workReel(work, 'pp', true)}

  <div class="sec-h"><h3>Licenses & certs</h3><button class="btn small ghost" type="button" data-action="open-sheet" data-sheet="add-cred">${icon('i-plus')} Add</button></div>
  ${pp.credentials.length ? `<div class="credrows">${pp.credentials.map((c) => { const s = Domain.credState(c); return `<div class="credrow"><div class="grow" style="min-width:0"><div class="sm name">${esc(c.name)}</div><div class="xs muted">${esc([c.issuer, c.number ? `#${c.number}` : ''].filter(Boolean).join(' · '))}${c.fileName ? '' : ' · <span style="color:var(--warn)">no file</span>'}</div></div><span class="pill ${s.cls}">${esc(s.label)}</span>${c.documentPath ? `<button class="iconbtn cred-doc" type="button" data-action="open-doc" data-path="${esc(c.documentPath)}" aria-label="View file for ${esc(c.name)}">${icon('i-link')}</button>` : ''}<button class="iconbtn cred-more" type="button" data-action="cred-menu" data-id="${esc(c.id)}" aria-label="Options for ${esc(c.name)}">${icon('i-more')}</button></div>`; }).join('')}</div>` : `<button class="credrow credrow-empty" type="button" data-action="open-sheet" data-sheet="add-cred">${icon('i-plus')}<span class="sm">Add a license or cert</span></button>`}

  <details class="card section ppx-shd" id="share-sec" ${S.ppShareOpen || S.lastLink?.kind === 'share' ? 'open' : ''}><summary><span class="ppx-vt"><b class="ppx-vh">Share your Passport</b><span class="xs muted">${live.length} active link${live.length === 1 ? '' : 's'}</span></span><span class="muted" aria-hidden="true">▾</span></summary>
    <div style="margin-top:12px">
    <div class="sm muted" style="margin-bottom:6px">New links include</div>
    ${Object.entries(SHARE_FIELDS).map(([k, l]) => `<div class="row between" style="padding:7px 0;border-top:1px solid var(--line)"><span class="sm">${esc(l)}</span><label class="switch"><input type="checkbox" data-action="toggle-vis" data-field="${k}" ${vis[k] ? 'checked' : ''}><span class="tr"></span><span class="sr-only">Include ${esc(l)}</span></label></div>`).join('')}
    <form data-form="create-share" class="stack" style="margin-top:12px;gap:10px"><div class="g2"><div class="field"><label for="sh-l">For</label><input id="sh-l" name="label" class="input" placeholder="e.g. Bridger Builders" maxlength="80"></div><div class="field"><label for="sh-e">Expires</label><select id="sh-e" name="exp" class="input"><option value="7">7 days</option><option value="30" selected>30 days</option><option value="90">90 days</option><option value="0">Never</option></select></div></div>
      <button class="btn gold" type="submit">${icon('i-link')} Create share link</button></form>
    ${S.lastLink?.kind === 'share' ? `<div class="row" style="margin-top:14px;gap:12px;align-items:flex-start">${qr(shareUrl(S.lastLink.token), 'QR code that opens this Passport link')}<div class="grow" style="min-width:0"><div class="sm name">Link ready</div><div class="xs" style="font-family:var(--mono);word-break:break-all;margin:4px 0 8px">${esc(shareUrl(S.lastLink.token))}</div><div class="row wrap"><button class="btn small" type="button" data-action="copy" data-text="${esc(shareUrl(S.lastLink.token))}">Copy</button><a class="btn small ghost" href="#/share/${esc(S.lastLink.token)}">Preview</a></div><div class="xs muted" style="margin-top:6px">Employers can scan the code with their phone camera.</div></div></div>` : ''}
    <div class="sm muted" style="margin:16px 0 4px">Active links (${live.length})</div>
    ${pp.grants.map((g) => { const dead = g.revokedAt || (g.expiresAt && new Date(g.expiresAt) < new Date()); return `<div class="entry" style="${dead ? 'opacity:.5' : ''}"><div style="min-width:0"><div class="sm name">${esc(g.label)}${g.purpose === 'application' ? ' <span class="pill" style="font-size:10px">Application</span>' : ''}</div><div class="xs muted">${g.fields.map((f) => esc(SHARE_FIELDS[f])).join(' · ')}</div><div class="xs muted">${g.revokedAt ? 'Revoked' : g.expiresAt ? `Expires ${fmtDate(g.expiresAt, { month: 'short', day: 'numeric' })}` : 'No expiry'} · ${g.viewCount} view${g.viewCount === 1 ? '' : 's'}</div></div>
      <div class="row">${dead ? '' : `<button class="btn small ghost" type="button" data-action="open-sheet" data-sheet="qr" data-id="${esc(g.token)}" aria-label="Show QR code for ${esc(g.label)}">QR</button><a class="btn small ghost" href="#/share/${esc(g.token)}" aria-label="Preview ${esc(g.label)}">View</a><button class="btn small danger" type="button" data-action="revoke" data-id="${esc(g.id)}">Revoke</button>`}</div></div>`; }).join('') || '<div class="muted sm">No links yet.</div>'}
    <div class="row" style="margin-top:12px"><button class="btn small ghost" type="button" data-action="print">${icon('i-print')} Save as PDF</button><button class="btn small ghost" type="button" data-action="export">Export JSON</button></div>
  </div></details>

  <details class="card section hours-log" id="pp-hours" ${S.ppHoursOpen ? 'open' : ''}>
    <summary><div class="row between"><div><h3 style="margin:0">Hours log <span class="xs muted" style="font-weight:500">· optional</span></h3><div class="xs muted" style="margin-top:2px">${fmtH(st.reportedHours)} reported · <span style="color:var(--ok)">${fmtH(st.confirmedHoursTotal)} vouched</span>${st.pendingHours ? ` · <span style="color:var(--info)">${fmtH(st.pendingHours)} waiting</span>` : ''}</div></div><span class="muted" aria-hidden="true">▾</span></div></summary>
    <p class="xs muted" style="margin:10px 0">Optional. Text a foreman a link and the hours show as vouched.</p>
    <button class="btn small" type="button" data-action="open-sheet" data-sheet="log-hours">${icon('i-clock')} Log hours</button>
    ${pend.length ? `<div class="sec-h"><h3>Waiting on a vouch</h3><span class="pill info">${pend.length}</span></div><div class="stack">${pend.map((e) => `<div class="card" style="padding:12px">
      <div class="row between"><div class="grow"><div class="sm name">${fmtH(e.hours)} hrs · ${fmtDate(e.workDate, { month: 'short', day: 'numeric' })}</div><div class="xs muted">${esc(e.description || e.jobsite || '')}</div><div class="xs muted">Foreman: ${esc(e.foremanName)}</div></div>${e.status === 'disputed' ? '<span class="pill bad">Foreman flagged</span>' : new Date(e.tokenExpiresAt) < new Date() ? '<span class="pill warn">Link expired</span>' : '<span class="pill info">Waiting</span>'}</div>
      ${e.status === 'disputed' && e.foremanNote ? `<div class="xs" style="margin-top:6px;color:var(--bad)">“${esc(e.foremanNote)}” — ${esc(e.confirmedByName)}</div>` : ''}
      <div class="row wrap" style="margin-top:10px">${e.status === 'pending' && new Date(e.tokenExpiresAt) > new Date() ? `<button class="btn small" type="button" data-action="copy" data-text="${esc(confirmUrl(e.token))}">${icon('i-link')} Copy link</button>${LIVE ? '' : `<a class="btn small ghost" href="#/confirm/${esc(e.token)}">Open as foreman (demo)</a>`}` : `<button class="btn small" type="button" data-action="resend" data-id="${esc(e.id)}">Send new link</button>`}</div></div>`).join('')}</div>` : ''}
    ${pp.engagements.length ? `<div class="sec-h"><h3>Employers</h3><span class="xs muted">vouched vs reported</span></div>` : ''}
    <div class="stack">${pp.engagements.map((g) => { const h = Domain.engagementHours(g, pp.entries); const pct = h.reported ? Math.max(h.confirmed ? 2 : 0, Math.round((h.confirmed / h.reported) * 100)) : 0; return `<details class="card" style="padding:12px">
      <summary style="list-style:none;cursor:pointer"><div class="row between" style="align-items:flex-start"><div class="grow"><div class="name">${esc(g.role)}</div><div class="sm">${esc(g.employerName)} · <span class="muted">${esc(g.city)}</span></div><div class="xs muted">${fmtDate(g.startedOn, { month: 'short', year: 'numeric' })} – ${g.endedOn ? fmtDate(g.endedOn, { month: 'short', year: 'numeric' }) : '<b style="color:var(--gold-t)">Present</b>'}</div></div><span class="muted" aria-hidden="true">▾</span></div>
        <div class="bar" style="margin-top:10px" role="img" aria-label="${fmtH(h.confirmed)} of ${fmtH(h.reported)} hours vouched by a foreman"><span style="width:${pct}%;background:var(--ok)"></span><span style="width:${h.reported ? Math.round((h.pending / h.reported) * 100) : 0}%;background:var(--info)"></span></div>
        <div class="row wrap xs" style="margin-top:6px;gap:10px"><span style="color:var(--ok)"><b>${fmtH(h.confirmed)}</b> vouched</span>${h.pending ? `<span style="color:var(--info)">${fmtH(h.pending)} waiting</span>` : ''}<span class="muted">${fmtH(h.reported)} reported${g.priorReportedHours ? ` (incl. ${fmtH(g.priorReportedHours)} before Kallus)` : ''}</span></div>
        ${h.foremen.length ? `<div class="xs muted" style="margin-top:4px">Vouched by ${h.foremen.map(esc).join(', ')}</div>` : ''}</summary>
      ${h.entries.length ? `<div style="margin-top:6px">${h.entries.map((e) => `<div class="entry"><div><div class="sm">${fmtDate(e.workDate)} · <b style="color:var(--ink)">${fmtH(e.hours)}h</b></div><div class="xs muted">${esc(e.description || '')}${e.photos?.length ? ` · ${e.photos.length} photo` : ''}</div></div><span class="pill ${e.status === 'confirmed' ? 'ok' : e.status === 'disputed' ? 'bad' : 'info'}">${e.status === 'confirmed' ? `${icon('i-check')} Vouched · ${esc(e.confirmedByName)}` : e.status === 'pending' ? 'waiting' : esc(e.status)}</span></div>`).join('')}</div>` : '<div class="xs muted" style="margin-top:8px">No logged days yet. Earlier hours are self-reported.</div>'}
    </details>`; }).join('')}</div>
  </details>`;
}


// 13. Me -----------------------------------------------------------------------------
const PRIV_FIELDS = [['connections', 'Show my connections', 'Other members can open your connections list. Off: they only see the count.'], ['credentials', 'Show my licenses & certs', 'Other members see name, issuer and expiry on your profile. Off: they see “Private”.']];
function privacyCard() {
  const v = S.myVis; if (!v) return '';
  return `<section class="card section" aria-labelledby="h-priv"><h3 id="h-priv">Passport privacy</h3><p class="xs muted" style="margin:4px 0 6px">Both are on by default. Your license numbers, documents and confirmed hours are never shown to other members.</p>
    ${PRIV_FIELDS.map(([k, l, d]) => `<div class="row between priv-row"><span class="grow"><b class="sm" style="color:var(--ink)">${l}</b><span class="xs muted" style="display:block">${d}</span></span><label class="switch"><input type="checkbox" data-action="toggle-pvis" data-field="${k}" ${v[k] !== false ? 'checked' : ''}><span class="tr"></span><span class="sr-only">${l}</span></label></div>`).join('')}</section>`;
}
function viewMe() {
  const me = S.me; if (!me) return skel(1);
  const worker = !isEmployer();
  return `<section class="card" style="padding:16px"><div class="row" style="gap:12px">${av(me, 'lg')}<div class="grow"><h2>${esc(me.displayName)}${seal(me.badge?.verified)}</h2><div class="muted sm">@${esc(me.handle)} · ${esc(me.title)}</div><a class="xs" href="#/u/${esc(me.id)}">View public profile →</a></div></div><button class="btn small block" style="margin-top:12px" type="button" data-action="open-sheet" data-sheet="edit-profile">Edit profile</button></section>
  ${getStartedRow()}${coReqRow()}${helpRow()}
  ${meMsgCard()}
  ${meConnCard()}
  ${LIVE && !isEmployer() ? `<section class="card section">${nmToggle(true)}</section>` : ''}
  ${worker ? privacyCard() : ''}
  ${LIVE ? '' : `<section class="card section"><h3>Demo role</h3><p class="xs muted" style="margin:4px 0 10px">Switch between the tradesperson and company side of the app.</p><div class="seg" role="group" aria-label="Demo role">${['worker', 'employer'].map((r) => `<button type="button" data-action="set-role" data-role="${r}" aria-pressed="${S.role === r}">${r === 'worker' ? 'Tradesperson · Cody' : 'Company · Tess'}</button>`).join('')}</div></section>`}
  ${S.isAdmin ? `<a class="card section me-jobs me-admin" href="#/admin"><span class="cicon sm">${ADM_ICON}</span><span class="grow"><b class="sm">Admin</b><span class="xs muted">Stats and traffic · only you see this</span></span><span aria-hidden="true">›</span></a>` : ''}
  ${worker ? `<a class="card section me-jobs" href="#/jobs"><span class="cicon sm">${icon('i-jobs')}</span><span class="grow"><b class="sm">Jobs</b><span class="xs muted">${isHiring() ? 'Find work · your listings · post a job' : 'Find work near you'}</span></span><span aria-hidden="true">›</span></a>` : ''}
  ${worker ? `<section class="card section"><div class="row between"><div><h3>Found by hiring members</h3><div class="xs muted">${S.seeker?.open ? `Visible to members who are hiring · available ${daysUntil(S.seeker.availableFrom) <= 0 ? 'now' : fmtDate(S.seeker.availableFrom, { month: 'short', day: 'numeric' })} · ${S.seeker.travelRadiusMi} mi` : 'Off. Turns on when your work status is Open to work or Taking jobs'}</div></div><button class="btn small" type="button" data-action="open-sheet" data-sheet="open-to-work">${S.seeker?.open ? 'Edit' : 'Turn on'}</button></div></section>
  <div class="sec-h"><h3>Hiring messages</h3>${(S.reach || []).filter((r) => r.status === 'sent').length ? `<span class="pill bad">${(S.reach || []).filter((r) => r.status === 'sent').length} new</span>` : ''}</div>
  <div class="stack">${(S.reach || []).length ? S.reach.map((r) => `<div class="card" style="padding:12px"><div class="row">${logoSq(r.employer)}<div class="grow"><div class="sm name">${esc(r.employer?.name)}${r.employer?.verified ? ' <span class="pill ok" style="font-size:10px">Verified employer</span>' : ''}</div><div class="xs muted">${esc(r.sender?.displayName)} · ${ago(r.createdAt)}${r.job ? ` · re: ${esc(r.job.title)}` : ''}</div></div></div><p class="sm" style="margin:8px 0">${esc(r.message)}</p>${r.status === 'sent' ? `<div class="row"><button class="btn small ok" type="button" data-action="reach-respond" data-id="${esc(r.id)}" data-status="interested">I’m interested</button><button class="btn small ghost" type="button" data-action="reach-respond" data-id="${esc(r.id)}" data-status="declined">Not now</button></div>` : `<span class="pill ${r.status === 'interested' ? 'ok' : ''}">${r.status === 'interested' ? 'You said interested' : 'Declined'}</span>`}</div>`).join('') : empty('No messages yet. Set your work status to Open to work or Taking jobs so people who are hiring can find you.')}</div>` : ''}
  ${LIVE ? `<button class="card section me-jobs me-row" type="button" data-action="open-sheet" data-sheet="feedback"><span class="cicon sm"><svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4m0 0h11l-2 4 2 4H5"/></svg></span><span class="grow"><b class="sm">Report a problem</b><span class="xs muted">Something broken or confusing? Tell us</span></span><span aria-hidden="true">›</span></button>` : ''}
  ${isInstalledApp() ? '' : `<section class="card section"><h3>Install Kallus</h3><p class="xs muted" style="margin:4px 0 10px">Add it to your home screen. It opens full-screen like any other app.</p>${S.installEvt ? '<button class="btn gold small" type="button" data-action="install">Install app</button>' : '<div class="xs muted">iPhone: tap Share, then <b>Add to Home Screen</b>. Android/Chrome: menu, then <b>Install app</b>.</div>'}</section>`}
  ${LIVE ? `<section class="card section"><h3>Account</h3><p class="xs muted" style="margin:4px 0 10px">${esc(S.session?.user?.email || '')}</p>
      ${isEmployer() && S.companyCode ? `<div class="sm" style="margin-bottom:10px">Company code for teammates: <b class="linkbox" style="display:inline-block;padding:4px 8px">${esc(S.companyCode)}</b> <button class="btn small ghost" type="button" data-action="copy" data-text="${esc(S.companyCode)}">Copy</button></div>` : ''}
      <button class="btn small" type="button" data-action="sign-out">Sign out</button></section>`
    : `<section class="card section"><h3>Demo mode</h3><p class="xs muted" style="margin:4px 0 10px">All people, companies, posts and hours here are invented demo data, stored only in this browser. ${esc(KallusAPI.describe())}.</p><div class="row wrap"><button class="btn small danger" type="button" data-action="reset">Reset demo data</button>${PREVIEW ? '<button class="btn small gold" type="button" data-action="exit-preview">Exit preview · back to my account</button>' : '<button class="btn small gold" type="button" data-action="exit-demo">Exit demo · sign in for real</button>'}</div></section>`}`;
}

// 14. Jobs ----------------------------------------------------------------------------
function jobCard(j, { applied, fit, employerView } = {}) {
  const d = S.me && isFinite(miles(S.me, j)) ? Math.round(miles(S.me, j)) : null;
  return `<article class="card" aria-label="${esc(j.title)} at ${esc(j.employer?.name)}">
    <div class="job-h">${logoSq(j.employer)}<div class="grow"><a href="#/job/${esc(j.id)}" class="name" style="font-size:15.5px">${esc(j.title)}</a><div class="sm">${esc(j.employer?.name)}${j.employer?.verified ? ' <span class="pill ok" style="font-size:10px">Verified</span>' : ''}</div>
      <div class="xs muted">${icon('i-pin')} ${esc(j.city)}, ${esc(j.region)}${j.country && j.country !== 'US' ? `, ${esc(j.country)}` : ''}${d != null && d > 1 && !employerView ? ` · ${d} mi` : ''} · ${ago(j.createdAt)}</div></div>${j.status === 'closed' ? '<span class="pill">Closed</span>' : ''}</div>
    <div class="row wrap" style="margin-top:10px;gap:6px"><span class="pill gold">${pay(j)}</span><span class="pill">${esc(j.type)}</span><span class="pill">${esc(tradeLabel(j.trade))}</span><span class="pill">Starts ${fmtDate(j.startDate, { month: 'short', day: 'numeric' })}</span></div>
    ${fit?.length ? `<div class="row wrap" style="margin-top:8px;gap:6px">${fit.map((f) => `<span class="pill ${f.met === true ? 'ok' : f.met === false ? 'warn' : ''}">${f.met === true ? '✓' : f.met === false ? '!' : '·'} ${esc(f.label)}</span>`).join('')}</div>` : `<div class="xs muted" style="margin-top:8px">${(j.requirements || []).map(esc).join(' · ')}</div>`}
    ${employerView ? `<div class="row between" style="margin-top:12px"><button class="btn small" type="button" data-action="toggle-apps" data-id="${esc(j.id)}" aria-expanded="${!!S.jobApps[j.id]}">${j.applicantCount} applicant${j.applicantCount === 1 ? '' : 's'} ${S.jobApps[j.id] ? '▴' : '▾'}</button><button class="btn small ghost" type="button" data-action="close-job" data-id="${esc(j.id)}">${j.status === 'open' ? 'Close listing' : 'Reopen'}</button></div>
      ${S.jobApps[j.id] ? `<div style="margin-top:8px">${S.jobApps[j.id].length ? S.jobApps[j.id].map((a) => `<div class="entry"><div class="row" style="min-width:0">${av(a.worker, 'sm')}${connectBtn(a.worker, 'xs')}<div style="min-width:0"><div class="sm">${nameB(a.worker)}</div><div class="xs muted">${esc(a.worker.title)} · applied ${ago(a.createdAt)}</div>${a.note ? `<div class="xs">“${esc(a.note)}”</div>` : ''}</div></div>${a.grant && !a.grant.revokedAt ? `<a class="btn small" href="#/share/${esc(a.grant.token)}">View Passport</a>` : '<span class="pill">Access revoked</span>'}</div>`).join('') : '<div class="xs muted">No applicants yet.</div>'}</div>` : ''}`
    : `<div class="row" style="margin-top:12px">${applied ? '<span class="pill ok" style="height:34px;padding:0 12px">✓ Applied with Passport</span>' : `<button class="btn gold small" type="button" data-action="open-sheet" data-sheet="apply" data-id="${esc(j.id)}">Apply with Passport</button>`}<a class="btn small ghost" href="#/job/${esc(j.id)}">Details</a></div>`}
  </article>`;
}
function viewJobs() { return isEmployer() ? viewJobsEmployer() : viewJobsWorker(); }
function fitCtx() { return S.pp && S.me ? { credentials: S.pp.credentials, stats: S.me.stats } : null; }
function viewJobsWorker() {
  const tab = S.jobTab.worker, f = S.jobF, applied = new Set((S.apps || []).map((a) => a.jobId)), sk = S.seeker;
  const otw = `<section class="card" style="padding:12px;${sk?.open ? 'border-color:var(--ok-b);background:linear-gradient(0deg,var(--ok-bg),var(--card))' : ''}"><div class="row between"><div class="grow"><div class="row"><span class="name">Found by hiring members</span>${sk?.open ? '<span class="pill ok">On</span>' : '<span class="pill">Off</span>'}</div><div class="xs muted">${sk?.open ? `Available ${daysUntil(sk.availableFrom) <= 0 ? 'now' : fmtDate(sk.availableFrom, { month: 'short', day: 'numeric' })} · ${sk.trades.map((t) => esc(tradeLabel(t))).join(', ')} · up to ${sk.travelRadiusMi} mi` : 'Let companies and tradespeople who are hiring find you and reach out.'}</div></div><button class="btn small ${sk?.open ? '' : 'gold'}" type="button" data-action="open-sheet" data-sheet="open-to-work">${sk?.open ? 'Edit' : 'Turn on'}</button></div></section>`;
  const filters = `<div class="stack" style="gap:8px;margin-top:12px"><label class="row card" style="padding:0 12px;height:44px;gap:8px">${icon('i-search')}<span class="sr-only">Search jobs</span><input class="grow" style="border:0;background:transparent;height:40px;font-size:16px;outline:none" data-action="job-filter" data-key="q" value="${esc(f.q)}" placeholder="Search jobs" type="search"></label>
    <div class="g2"><div class="field"><label for="jf-t" class="sr-only">Trade</label><select id="jf-t" class="input" data-action="job-filter" data-key="trade"><option value="all">All trades</option>${tradeOptions(f.trade, '', false)}</select></div>
      <div class="field"><label for="jf-r" class="sr-only">Distance</label><select id="jf-r" class="input" data-action="job-filter" data-key="radius">${[[0, 'Any distance'], [25, 'Within 25 mi'], [60, 'Within 60 mi'], [150, 'Within 150 mi']].map(([v, l]) => `<option value="${v}" ${Number(f.radius) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div></div>`;
  const list = tab === 'listings' ? (!S.jobs ? skel() : S.jobs.length ? S.jobs.map((j) => jobCard(j, { applied: applied.has(j.id), fit: Domain.jobFit(j, fitCtx()) })).join('') : empty('No jobs match. Try a wider distance.'))
    : (S.apps || []).length ? S.apps.map((a) => `<div class="card"><div class="job-h">${logoSq(S.employers.find((e) => e.id === a.job.employerId))}<div class="grow"><a href="#/job/${esc(a.jobId)}" class="name">${esc(a.job.title)}</a><div class="xs muted">Applied ${ago(a.createdAt)} · Passport shared${a.grant?.revokedAt ? ' (revoked)' : ` · ${a.grant?.viewCount || 0} views`}</div></div><span class="pill ok">Applied</span></div></div>`).join('') : empty('You haven’t applied yet.');
  const hire = isHiring() ? `<button type="button" data-action="job-tab" data-tab="mine" aria-pressed="${tab === 'mine'}">My listings</button><button type="button" data-action="job-tab" data-tab="post" aria-pressed="${tab === 'post'}">Post a job</button>` : '';
  const segW = `<div class="seg" style="margin-top:12px" role="group" aria-label="Jobs view"><button type="button" data-action="job-tab" data-tab="listings" aria-pressed="${tab === 'listings'}">Listings</button><button type="button" data-action="job-tab" data-tab="applied" aria-pressed="${tab === 'applied'}">Applied (${(S.apps || []).length})</button>${hire}</div>`;
  if (isHiring() && tab === 'mine') return `${otw}${segW}<div class="stack" style="margin-top:12px">${!S.myJobs ? skel() : S.myJobs.length ? S.myJobs.map((j) => jobCard(j, { employerView: true })).join('') : empty('No listings yet. Post your first job.')}</div>`;
  if (isHiring() && tab === 'post') return `${otw}${segW}${postJobForm()}`;
  return `${otw}${segW}
    ${tab === 'listings' ? filters : ''}<div class="stack" style="margin-top:12px">${list}</div>`;
}
function viewJobsEmployer() {
  const tab = S.jobTab.employer, f = S.seekF;
  const seg = `<div class="seg" role="group" aria-label="Employer view">${[['seekers', 'Seekers'], ['listings', 'My listings'], ['post', 'Post a job']].map(([k, l]) => `<button type="button" data-action="job-tab" data-tab="${k}" aria-pressed="${tab === k}">${l}</button>`).join('')}</div>`;
  if (tab === 'seekers') return `${seg}
    <div class="stack" style="gap:8px;margin-top:12px"><div class="g2"><select class="input" data-action="seek-filter" data-key="trade" aria-label="Trade"><option value="all">All trades</option>${tradeOptions(f.trade, '', false)}</select>
      <select class="input" data-action="seek-filter" data-key="radius" aria-label="Distance from ${esc(S.me?.city)}">${[[0, 'Any distance'], [60, '≤ 60 mi'], [150, '≤ 150 mi'], [300, '≤ 300 mi']].map(([v, l]) => `<option value="${v}" ${Number(f.radius) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div>      <label class="row card" style="padding:0 12px;height:44px;justify-content:space-between"><span class="sm">Verified only</span><span class="switch"><input type="checkbox" data-action="seek-filter" data-key="verifiedOnly" ${f.verifiedOnly ? 'checked' : ''}><span class="tr"></span></span></label></div></div>
    <p class="xs muted" style="margin:10px 2px">${S.seekers ? `${S.seekers.length} open to work` : ''} · distances from ${esc(S.me?.city)} · only tradespeople who are open to work or taking jobs appear</p>
    <div class="stack">${!S.seekers ? skel() : S.seekers.length ? S.seekers.map(seekerCard).join('') : empty('No seekers match these filters.')}</div>`;
  if (tab === 'listings') return `${seg}<div class="stack" style="margin-top:12px">${!S.myJobs ? skel() : S.myJobs.length ? S.myJobs.map((j) => jobCard(j, { employerView: true })).join('') : empty('No listings yet.')}</div>`;
  return `${seg}${postJobForm()}`;
}
function postJobForm() {
  return `<form data-form="post-job" class="stack" style="margin-top:12px">
    <div class="field"><label for="pj-t">Job title</label><input id="pj-t" name="title" class="input" required maxlength="100" placeholder="e.g. Journeyman Electrician"></div>
    <div class="g2"><div class="field"><label for="pj-tr">Trade</label><select id="pj-tr" name="trade" class="input">${tradeOptions('')}</select>${tradeCustomField('pj-tr', '')}</div><div class="field"><label for="pj-c">Job town</label><input id="pj-c" name="city" class="input" data-place="pj" value="${esc(S.me?.city || '')}" placeholder="Start typing a town" autocomplete="off" autocorrect="off" spellcheck="false" autocapitalize="words" enterkeyhint="done" maxlength="80" required></div></div>
    <div class="g2"><div class="field"><label for="pj-r2">State / province</label><input id="pj-r2" name="region" class="input" value="${esc(S.me?.region || '')}" placeholder="MT" autocomplete="off" maxlength="40"></div><div class="field"><label for="pj-k">Country (optional)</label><input id="pj-k" name="country" class="input" value="${esc(S.me?.country && S.me.country !== 'US' ? S.me.country : '')}" placeholder="US" autocomplete="off" maxlength="56"></div></div>
    <datalist id="place-list">${placeMatches(S.me?.city || '', S.placeKnown, 6).map((m) => `<option value="${esc(placeLabel(m))}"></option>`).join('')}</datalist>
    <div class="g2"><div class="field"><label for="pj-min">Pay from ($/hr)</label><input id="pj-min" name="payMin" type="number" inputmode="decimal" min="1" class="input" required value="30"></div><div class="field"><label for="pj-max">Pay to ($/hr)</label><input id="pj-max" name="payMax" type="number" inputmode="decimal" min="1" class="input" required value="38"></div></div>
    <div class="g2"><div class="field"><label for="pj-ty">Type</label><select id="pj-ty" name="type" class="input">${['Full-time', 'Contract', 'Seasonal', 'Part-time'].map((t) => `<option>${t}</option>`).join('')}</select></div><div class="field"><label for="pj-s">Start date</label><input id="pj-s" name="startDate" type="date" class="input" value="${isoDate(14)}"></div></div>
    <div class="field"><label for="pj-r">Requirements (comma-separated)</label><input id="pj-r" name="requirements" class="input" placeholder="MT Journeyman License, OSHA 10"></div>
    <div class="field"><label for="pj-d">Description</label><textarea id="pj-d" name="description" class="input" maxlength="2000" placeholder="Crew, projects, perks…"></textarea></div>
    <button class="btn gold block" type="submit">Post job</button>${isHiring() ? `<p class="xs muted" style="margin:0">Posted as ${esc(S.employers.find((e) => e.id === S.me?.employerId)?.name || S.me?.businessName || S.me?.displayName || '')}. Turning off Hiring closes your open listings.</p>` : ''}</form>`;
}
function seekerCard(s) {
  const w = s.worker;
  return `<article class="card" aria-label="${esc(w.displayName)}"><div class="row" style="align-items:flex-start">${av(w)}<div class="grow"><div>${nameB(w)}</div><div class="xs muted">${esc(w.title)} · ${esc(w.city)}${s.distance != null ? ` · ${s.distance} mi` : ''}</div></div><span class="pill ${daysUntil(s.availableFrom) <= 0 ? 'ok' : 'info'}">${daysUntil(s.availableFrom) <= 0 ? 'Available now' : `From ${fmtDate(s.availableFrom, { month: 'short', day: 'numeric' })}`}</span></div>
    <div class="row wrap" style="margin-top:10px;gap:6px">${s.trades.map((t) => `<span class="pill">${esc(tradeLabel(t))}</span>`).join('')}${w.stats ? `${w.badge?.verified ? '<span class="pill gold">Verified</span>' : ''}<span class="pill">${w.stats.activeCreds} credential${w.stats.activeCreds === 1 ? '' : 's'}</span>` : (w.badge?.verified ? '<span class="pill gold">Verified</span>' : '')}<span class="pill">Travels ${s.travelRadiusMi} mi</span></div>
    ${s.note ? `<p class="sm" style="margin:8px 0 0">“${esc(s.note)}”</p>` : ''}
    <div class="row" style="margin-top:12px">${s.reachedOut ? `<span class="pill ok" style="height:34px;padding:0 12px">✓ Reached out · ${esc(s.reachedOut.status)}</span>` : `<button class="btn gold small" type="button" data-action="open-sheet" data-sheet="reach-out" data-id="${esc(w.id)}">Reach out</button>`}<a class="btn small ghost" href="#/u/${esc(w.id)}">Profile</a></div></article>`;
}
function viewJob() {
  const j = S.jobDetail; if (!j) return skel(1);
  const applied = (S.apps || []).some((a) => a.jobId === j.id);
  return `${jobCard(j, { applied, fit: isEmployer() ? null : Domain.jobFit(j, fitCtx()), employerView: false })}
    <section class="card section"><h3>About the job</h3><p class="sm" style="white-space:pre-wrap">${esc(j.description || '—')}</p><h3 style="margin-top:12px">Requirements</h3><ul class="sm" style="margin:6px 0 0;padding-left:18px">${j.requirements.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    <p class="xs muted" style="margin-top:12px">Applying shares a private Passport link with ${esc(j.employer?.name)}. You can revoke it any time.</p></section>`;
}
function viewCompany() {
  const e = S.employers.find((x) => x.id === S.me?.employerId); if (!e || !S.myJobs) return skel(1);
  const apps = sum(S.myJobs, (j) => j.applicantCount);
  return `<section class="pp"><div class="row" style="gap:12px">${logoSq(e)}<div><div class="kicker">Company</div><h2 style="margin-top:4px">${esc(e.name)}</h2><div class="sm muted">${esc(e.city)}, ${esc(e.region)}${e.verified ? ' · <span style="color:var(--ok)">Verified employer</span>' : ''}</div></div></div>
    <div class="stats" style="grid-template-columns:repeat(3,1fr)"><div class="stat"><b>${S.myJobs.filter((j) => j.status === 'open').length}</b><span>Open jobs</span></div><div class="stat"><b>${apps}</b><span>Applicants</span></div><div class="stat"><b>${(S.reach || []).length}</b><span>Reach-outs</span></div></div></section>
    <div class="row section"><button class="btn gold grow" type="button" data-action="goto-jobtab" data-tab="post">${icon('i-plus')} Post a job</button><button class="btn grow" type="button" data-action="goto-jobtab" data-tab="seekers">Browse seekers</button></div>
    <div class="sec-h"><h3>Reach-outs sent</h3></div><div class="stack">${(S.reach || []).length ? S.reach.map((r) => `<div class="card" style="padding:12px"><div class="row">${av(r.worker, 'sm')}<div class="grow"><div class="sm">${nameB(r.worker)}</div><div class="xs muted">${ago(r.createdAt)}${r.job ? ` · ${esc(r.job.title)}` : ''}</div></div><span class="pill ${r.status === 'interested' ? 'ok' : r.status === 'declined' ? '' : 'info'}">${esc(r.status)}</span></div><p class="xs muted" style="margin:6px 0 0">${esc(r.message)}</p></div>`).join('') : empty('No reach-outs yet. Browse seekers to start.')}</div>`;
}

// 15. Public pages: foreman confirm & shared passport ------------------------------------
function viewConfirm() {
  const c = S.confirm;
  const head = `<div class="row" style="margin:6px 0 16px"><svg width="24" height="24" aria-hidden="true"><use href="#i-logo"/></svg><span class="wordmark">KALLUS</span><span class="sp" style="flex:1"></span>${demoTag()}</div>`;
  if (!c) return head + skel(1);
  if (c.state === 'invalid') return head + empty('This confirmation link isn’t valid. Ask the worker to send a new one.');
  const demoBack = LIVE ? `<div class="card section" style="border-style:dashed"><div class="xs muted">Kallus is a free work passport for the trades. Workers own their records, and foremen never need an account.</div>${S.session ? `<a class="btn small" style="margin-top:8px" href="#/proof">Back to Kallus</a>` : `<a class="btn small" style="margin-top:8px" href="#/auth">Get Kallus for your crew</a>`}</div>` : `<div class="card section" style="border-style:dashed"><div class="xs muted">Demo: this is the page your foreman sees after tapping the texted link. They don't need an account or login.</div><a class="btn small" style="margin-top:8px" href="#/passport">← Back to ${esc(c.workerName.split(' ')[0])}’s Passport</a></div>`;
  if (c.state !== 'pending') return `${head}<section class="confirm-hero" style="text-align:center"><div style="width:56px;height:56px;margin:0 auto">${c.state === 'confirmed' ? icon('i-seal') : ''}</div><h2 style="margin-top:8px">${c.state === 'confirmed' ? 'Hours confirmed' : c.state === 'disputed' ? 'Sent back to the worker' : 'This link expired'}</h2>
      <p class="sm muted">${c.state === 'confirmed' ? `${esc(c.confirmedByName)} confirmed ${fmtH(c.hours)} hrs for ${esc(c.workerName)} on ${fmtDate(c.workDate)}. Thanks. It now shows as vouched hours on their Passport.` : c.state === 'disputed' ? `${esc(c.workerName)} will see your note: “${esc(c.foremanNote || '')}”` : 'Ask the worker to send a fresh link.'}</p>
      <p class="xs muted">Want your crew on Kallus? Workers own their records, and it’s free for foremen.</p></section>${demoBack}`;
  return `${head}<div class="kicker">Hours confirmation · ~10 seconds</div><h2 style="margin:6px 0 14px">Did ${esc(c.workerName.split(' ')[0])} work these hours?</h2>
    <section class="confirm-hero">
      <div class="row">${avBox(c.workerName, c.workerColor, c.workerAvatar)}<div><div class="name">${esc(c.workerName)}</div><div class="xs muted">${esc(c.role || c.workerTitle)}</div></div></div>
      <div class="row" style="margin-top:16px;align-items:flex-end;gap:10px"><div class="big-num">${fmtH(c.hours)}</div><div class="muted" style="padding-bottom:5px">hours on<br><b style="color:var(--ink)">${fmtDate(c.workDate, { weekday: 'short', month: 'short', day: 'numeric' })}</b></div></div>
      <div class="sm" style="margin-top:12px"><b style="color:var(--ink)">${esc(c.employerName || '')}</b>${c.jobsite ? ` · ${esc(c.jobsite)}` : ''}</div>
      ${c.description ? `<div class="sm muted" style="margin-top:4px">“${esc(c.description)}”</div>` : ''}
      ${c.photos?.length ? `<div class="photo" style="margin-top:12px;border-radius:12px">${photoHtml(c.photos[0])}</div>` : ''}
    </section>
    <form data-form="confirm" class="stack section">
      <div class="field"><label for="cf-n">Your name (this is your signature)</label><input id="cf-n" name="name" class="input" value="${esc(c.foremanName || '')}" required autocomplete="name"></div>
      ${S.confirmDispute ? `<div class="field"><label for="cf-note">What’s off? (the worker sees this)</label><textarea id="cf-note" name="note" class="input" required maxlength="300" placeholder="e.g. It was 8 hrs, not 10"></textarea></div>
        <button class="btn danger block" type="submit" name="decision" value="dispute">Send back to ${esc(c.workerName.split(' ')[0])}</button><button class="btn ghost block" type="button" data-action="confirm-dispute" data-on="0">Cancel</button>`
      : `<button class="btn gold block" style="height:54px;font-size:16px" type="submit" name="decision" value="confirm">${icon('i-check')} Confirm ${fmtH(c.hours)} hours</button><button class="btn ghost block" type="button" data-action="confirm-dispute" data-on="1">Something’s off</button>`}
      ${LIVE ? (S.session ? `<div class="card" style="padding:10px 12px;border-color:var(--ok-b)"><div class="xs">${icon('i-shield')} Signing as <b style="color:var(--ink)">${esc(S.me?.displayName || S.session.user?.email || 'your account')}</b>. Your Kallus account signs this too, so the hours show as vouched by a Kallus member.</div></div>`
        : `<div class="card" style="padding:10px 12px"><div class="xs muted">Have a Kallus account? <a href="#/auth" data-action="auth-next">Sign in first</a> so the hours show as vouched by a Kallus member. No account? Confirming still works without one.</div></div>`) : ''}
      <p class="xs muted" style="margin:0;text-align:center">No account needed. Each link works once and expires in ${CONFIG.confirmLinkDays} days. Confirming is a statement that you supervised this work.</p>
    </form>${demoBack}`;
}
function viewShare() {
  const s = S.shared; if (!s) return skel(1);
  const head = `<div class="row no-print" style="margin:6px 0 14px"><svg width="24" height="24" aria-hidden="true"><use href="#i-logo"/></svg><span class="wordmark">KALLUS</span><span style="flex:1"></span>${demoTag()}</div>`;
  if (s.state !== 'ok') return head + empty(s.state === 'revoked' ? 'The owner revoked this link.' : s.state === 'expired' ? 'This link has expired.' : 'This link isn’t valid.') + `<div class="row section no-print"><button class="btn small" type="button" data-action="back">← Back</button></div>`;
  const p = s.profile, wk = s.work;
  const view = S.ppView || 'grid';
  return `${head}<article class="doc">
    <div class="row between"><div class="kicker" style="color:#7a6438">Kallus Passport · shared link</div><svg width="28" height="28" aria-hidden="true"><use href="#i-logo"/></svg></div>
    ${p ? `<div class="row" style="margin-top:12px;gap:14px">${avBox(p.displayName, p.color, p.avatarUrl, 'xl')}<div style="min-width:0"><h2>${esc(p.displayName)}${seal(p.badge.verified)}</h2><div class="muted sm">${esc([p.title, [p.city, p.region].filter(Boolean).join(', ')].filter(Boolean).join(' · '))}</div><div class="row wrap" style="margin-top:6px;gap:6px">${p.badge.verified ? '<span class="pill ok">Verified tradesperson</span>' : ''}${p.trade && tradeLabel(p.trade) ? `<span class="pill">${esc(tradeLabel(p.trade))}</span>` : ''}</div></div></div>` : ''}
    ${wk ? `${portfolioStats(wk.stats, true)}${coCount(wk.stats.companyConfirmed || 0)}
      <div class="row between" style="margin-top:18px"><h3 style="margin:0">Completed work</h3>${wk.entries.length > 1 ? `<div class="seg small no-print" role="group" aria-label="Layout">${[['grid', 'Grid'], ['timeline', 'Timeline']].map(([k, l]) => `<button type="button" data-action="pp-view" data-v="${k}" aria-pressed="${view === k}">${l}</button>`).join('')}</div>` : ''}</div>
      <div style="margin-top:10px">${view === 'timeline' ? workTimeline(wk.entries, 'share') : workReel(wk.entries, 'share')}</div>` : ''}
    ${s.hours ? `<h3 style="margin-top:18px">Hours log</h3><div class="stats" style="border-color:#e3dccd;margin-top:6px"><div class="stat"><b style="color:#1b1813">${fmtH(s.hours.confirmedHours12m)}</b><span style="color:#7a6438">Vouched 12m</span></div><div class="stat"><b style="color:#1b1813">${fmtH(s.hours.confirmedHoursTotal)}</b><span style="color:#7a6438">Vouched all</span></div><div class="stat"><b style="color:#1b1813">${fmtH(s.hours.reportedHours)}</b><span style="color:#7a6438">Reported</span></div><div class="stat"><b style="color:#1b1813">${s.hours.foremen12m}</b><span style="color:#7a6438">Foremen</span></div></div>` : ''}
    ${s.contact ? `<p class="sm" style="margin-top:12px">${esc(s.contact.email || '')} · ${esc(s.contact.phone || '')}</p>` : ''}
    ${s.history ? `<h3 style="margin-top:18px">Work history</h3>${s.history.map((g) => `<div class="entry"><div><div class="name sm">${esc(g.role)} · ${esc(g.employerName)}</div><div class="xs muted">${esc(g.city)} · ${fmtDate(g.startedOn, { month: 'short', year: 'numeric' })} – ${g.endedOn ? fmtDate(g.endedOn, { month: 'short', year: 'numeric' }) : 'Present'}${g.foremen.length ? ` · vouched by ${g.foremen.map(esc).join(', ')}` : ''}</div></div><div style="text-align:right">${g.confirmed ? `<span class="pill ok">${fmtH(g.confirmed)} vouched</span>` : ''}<div class="xs muted">${fmtH(g.logged + (g.priorReportedHours || 0))} reported</div></div></div>`).join('')}` : ''}
    ${s.credentials ? `<h3 style="margin-top:18px">Licenses & certifications</h3>${s.credentials.map((c) => { const st = Domain.credState(c); return `<div class="entry"><div><div class="name sm">${esc(c.name)}</div><div class="xs muted">${esc(c.issuer)}${c.number ? ` · #${esc(c.number)}` : ''}</div></div><span class="pill ${st.cls === 'ok' ? 'ok' : ''}">${esc(st.label)}</span></div>`; }).join('')}` : ''}
    <p class="xs muted" style="margin-top:18px;border-top:1px solid #e3dccd;padding-top:10px">Shared for “${esc(s.label)}”${s.expiresAt ? `, valid until ${fmtDate(s.expiresAt)}` : ''}. “Vouched” means another Kallus member backed that job. “Confirmed by” means the company the job was for confirmed it on Kallus. “Verified” means a confirmed email and ${CONFIG.badge.minWorkEntries} finished jobs with the worker’s own photos; Kallus doesn’t check photo ID. Check credentials with the issuer.${LIVE ? '' : ' Demo data.'}</p>
  </article><div class="row section no-print"><button class="btn small" type="button" data-action="print">${icon('i-print')} Save as PDF</button><button class="btn small ghost" type="button" data-action="back">← Back</button></div>`;
}

// username field: live availability check (debounced) + suggestion chips built from the name
const handleField = (me, id, lead = '') => `<div class="field handle-field"><label for="${id}">Username</label>${lead}
  <div class="handle-in"><span aria-hidden="true">@</span><input id="${id}" name="handle" class="input" data-handle-input value="${esc(me.handle || '')}" required minlength="3" maxlength="21" autocomplete="username" autocapitalize="none" spellcheck="false" aria-describedby="${id}-st"></div>
  <div id="${id}-st" class="xs handle-st" data-handle-status role="status" aria-live="polite"></div>
  <div class="row wrap handle-sugg" data-handle-sugg style="gap:6px">${(S.handleSugg || []).map((h) => `<button class="chip" type="button" data-action="pick-handle" data-v="${esc(h)}">@${esc(h)}</button>`).join('')}</div>
  <div class="xs muted">3–20 characters: lowercase letters, numbers, _ or . · kallus.app/@<span data-handle-echo>${esc(me.handle || '')}</span></div></div>`;
let handleTimer = null, handleSeq = 0;
async function checkHandle(inp) {
  const box = inp.closest('.handle-field'); if (!box) return;
  const st = box.querySelector('[data-handle-status]'), echo = box.querySelector('[data-handle-echo]');
  const h = normHandle(inp.value); if (echo) echo.textContent = h;
  const set = (cls, txt) => { st.className = `xs handle-st ${cls}`; st.textContent = txt; inp.setCustomValidity(cls === 'bad' ? txt : ''); };
  if (h === normHandle(S.me?.handle)) return set('ok', S.me?.handleChosen === false ? '✓ Your current username' : '✓ That’s you');
  const local = handleProblem(h); if (local) return set('bad', local);
  set('', 'Checking…'); const seq = ++handleSeq;
  const r = await KallusAPI.handleAvailable(meId(), h).catch(() => null); if (seq !== handleSeq) return;
  if (!r) return set('', ''); set(r.ok ? 'ok' : 'bad', r.ok ? `✓ @${r.handle} is available` : r.reason);
}
async function loadHandleSugg(name) {
  const list = await KallusAPI.suggestHandles(meId(), name).catch(() => []); S.handleSugg = list;
  document.querySelectorAll('[data-handle-sugg]').forEach((el) => { el.innerHTML = list.map((h) => `<button class="chip" type="button" data-action="pick-handle" data-v="${esc(h)}">@${esc(h)}</button>`).join(''); });
}
document.addEventListener('input', (e) => {
  if (e.target.matches?.('[data-handle-input]')) { const v = e.target.value, n = v.replace(/^@+/, '').toLowerCase().replace(/\s+/g, ''); if (n !== v) e.target.value = n; clearTimeout(handleTimer); handleTimer = setTimeout(() => checkHandle(e.target), 280); }
  if (e.target.id === 'ob-n') { clearTimeout(handleTimer); handleTimer = setTimeout(() => loadHandleSugg(e.target.value), 500); }
});
const handleChanged = (d) => normHandle(d.handle) !== normHandle(S.me?.handle) || S.me?.handleChosen === false;
async function saveHandle(d) { if (!d.handle || !handleChanged(d)) return true; return run(() => KallusAPI.setHandle(meId(), normHandle(d.handle))); }
const HANDLE_PROMPTED = 'kallus.handlePrompted.';
function maybePromptHandle() {   // existing users: ask once
  const me = S.me; if (!me || me.handleChosen !== false || !me.onboardedAt || S.sheet || ['onboard', 'auth', 'confirm', 'share', 'consent'].includes(S.route)) return;
  try { if (localStorage.getItem(HANDLE_PROMPTED + me.id)) return; localStorage.setItem(HANDLE_PROMPTED + me.id, '1'); } catch {}
  S.sheet = { key: 'pick-handle' }; render(); loadHandleSugg(me.displayName);
}

// 16b. Auth & onboarding (live) ----------------------------------------------------------
// Consent checkbox (sign-up form and the one-time screen for existing users). Unchecked by default; the error is shown inline, never as a toast.
const agreeRow = (id) => '<label class="agree-row" for="' + id + '"><input id="' + id + '" name="agree" type="checkbox" aria-describedby="' + id + '-err"><span>I’m 16 or older and I agree to the <a href="/terms" target="_blank" rel="noopener">Terms</a> and <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a></span></label><p id="' + id + '-err" class="agree-err" role="alert" hidden>Please tick this box to continue. Kallus is for people 16 and older.</p>';
function agreeCheck(form) { const cb = form.querySelector('input[name="agree"]'), er = form.querySelector('.agree-err'); if (cb?.checked) { if (er) er.hidden = true; cb.removeAttribute('aria-invalid'); return true; } if (er) er.hidden = false; if (cb) { cb.setAttribute('aria-invalid', 'true'); cb.focus(); } return false; }
document.addEventListener('change', (e) => { if (e.target?.name === 'agree' && e.target.checked) { const er = e.target.closest('form')?.querySelector('.agree-err'); if (er) er.hidden = true; e.target.removeAttribute('aria-invalid'); } });
function viewAuth() {
  const tab = S.authTab, msg = S.authMsg;
  return `<div style="max-width:420px;margin:0 auto;padding-top:24px">
    <div class="au-head"><svg width="40" height="40" aria-hidden="true"><use href="#i-logo"/></svg><div class="wordmark" style="font-size:24px;margin-top:4px">KALLUS</div><p class="sm muted" style="margin:4px 0 0">Where the trades connect.</p></div>
    ${S.invite ? `<div class="card crew-hero section invite-card" style="--cc:${crewColor(S.invite)}"><div class="row" style="gap:12px">${crewIcon(S.invite, 'md')}<div class="grow" style="min-width:0"><div class="xs muted">You’re invited to join</div><b style="font-size:16px">${esc(S.invite.name)}</b><div class="xs muted">${crewKind(S.invite)}${S.invite.region ? ` · ${esc(S.invite.region)}` : ''} · ${S.invite.memberCount} member${S.invite.memberCount === 1 ? '' : 's'}</div></div></div>${S.invite.description ? `<p class="sm crew-tagline" style="margin:8px 0 0">${esc(S.invite.description)}</p>` : ''}<p class="xs muted" style="margin:8px 0 0">Create an account or sign in and we’ll take you straight to the crew.</p></div>` : ''}
    <div class="au-pitch" role="group" aria-label="Why Kallus"><ul><li><span class="hp-ic" aria-hidden="true">${icon('i-camera')}</span><span><b>Show your work.</b><span class="xs muted">Post photos of the jobs you’ve done.</span></span></li><li><span class="hp-ic" aria-hidden="true">${icon('i-passport')}</span><span><b>Build your Passport.</b><span class="xs muted">A work record that’s yours to keep.</span></span></li><li><span class="hp-ic" aria-hidden="true">${icon('i-search')}</span><span><b>Get found.</b><span class="xs muted">Crews and companies can find you.</span></span></li></ul><a class="au-how" href="#/help">How Kallus works <span aria-hidden="true">›</span></a><a class="au-schools" href="#/schools">For trade schools <span aria-hidden="true">→</span></a></div>
    <p class="au-line">Your reputation should travel as far as your skills do.</p>
    <div class="seg" role="group" aria-label="Account"><button type="button" data-action="auth-tab" data-tab="signin" aria-pressed="${tab === 'signin'}">Sign in</button><button type="button" data-action="auth-tab" data-tab="signup" aria-pressed="${tab === 'signup'}">Create account</button></div>
    <div class="au-demo" style="display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap;margin-top:12px;padding:10px 12px;border:1px dashed var(--line);border-radius:14px"><button class="btn small" type="button" data-action="try-demo">Try the demo</button><span class="xs muted" style="flex:1 1 150px;min-width:0;line-height:1.35">Just looking? The demo uses invented people and data and stays in this browser.</span></div>
    ${msg ? `<div class="card section" role="status" style="border-color:${msg.err ? 'var(--bad-b)' : 'var(--ok-b)'}"><div class="sm">${esc(msg.text)}</div></div>` : ''}
    ${tab === 'signin' ? `<form data-form="sign-in" class="stack section">
      <div class="field"><label for="si-email">Email</label><input id="si-email" name="email" type="email" class="input" autocomplete="email" required></div>
      <div class="field"><label for="si-pw">Password</label><input id="si-pw" name="password" type="password" class="input" autocomplete="current-password" required minlength="8"></div>
      <button class="btn gold block" type="submit">Sign in</button>
      <button class="btn ghost block" type="button" data-action="magic-link">Email me a sign-in link instead</button>
      <button class="clink xs au-forgot" type="button" data-action="forgot-pw" style="align-self:center">Forgot password?</button></form>`
    : `<form data-form="sign-up" class="stack section">
      <fieldset style="border:0;padding:0;margin:0"><legend class="lbl" style="margin-bottom:6px">I’m joining as</legend><div class="g2">
        <label class="card role-card" style="cursor:pointer;padding:12px"><input type="radio" name="kind" value="worker" checked class="sr-only"><b style="color:var(--ink)">🛠 Tradesperson</b><div class="xs muted">Anyone who does the work: show it on Proof, build your Passport, get found</div></label>
        ${companySoon() ? `<div class="card role-card soon" aria-disabled="true"><input type="radio" name="kind" value="employer" disabled class="sr-only" tabindex="-1"><b>🏢 Company</b> <span class="pill tiny soon-tag">Coming soon</span><div class="xs muted">Hiring only. No Passport, just jobs and crew search</div></div>`
        : `<label class="card role-card" style="cursor:pointer;padding:12px"><input type="radio" name="kind" value="employer" class="sr-only"><b style="color:var(--ink)">🏢 Company</b><div class="xs muted">Hiring only. No Passport, just jobs and crew search</div></label>`}</div></fieldset>
      <p class="xs muted" style="margin:-4px 0 0">${companySoon() ? 'Employee, owner-operator or self-employed? Everyone joins as a Tradesperson. If you hire, turn on Hiring later to post jobs.' : 'Employee, owner-operator or self-employed? Pick Tradesperson. You can turn on Hiring later and still post jobs.'}</p>
      <div class="field"><label for="su-name">Full name (real names only)</label><input id="su-name" name="displayName" class="input" autocomplete="name" required minlength="2" maxlength="80"></div>
      <div class="field"><label for="su-email">Email</label><input id="su-email" name="email" type="email" class="input" autocomplete="email" required></div>
      <div class="field"><label for="su-pw">Password (8+ characters, with a letter and a number)</label><input id="su-pw" name="password" type="password" class="input" autocomplete="new-password" required minlength="8"></div>
      <div class="agree-box">${agreeRow('su-agree')}</div>
      <button class="btn gold block" type="submit">Create account</button>
      <p class="xs muted" style="margin:0">We’ll email you a link to confirm your address.</p></form>`}
</div>`;
}
function viewOnboard() {
  const me = S.me; if (!me) return skel(1);
  const kind = me.kind, needCo = kind === 'employer' && !me.employerId;
  return `<div style="max-width:480px;margin:0 auto;padding-top:12px">
    <div class="kicker">Welcome to Kallus</div><h2 style="margin:6px 0 4px">Set up your profile</h2><p class="sm muted" style="margin:0 0 14px">Takes a minute. You can change it later.</p>
    <form data-form="onboard" class="stack">
      <div class="card av-nudge"><div class="row" style="gap:12px">${avBox(me.displayName, me.color, me.avatarUrl, 'lg', true)}<div class="grow"><div class="sm" style="font-weight:700">Profile photo <span class="xs muted" style="font-weight:400">· optional</span></div><div class="xs muted" style="margin:2px 0 8px">Add a photo so crews and employers know who they’re working with.</div>${avPickBtn(me.avatarUrl ? 'Change photo' : 'Add photo')}</div></div></div>
      <fieldset style="border:0;padding:0;margin:0"><legend class="lbl" style="margin-bottom:6px">Account type</legend><div class="g2">
        <label class="card role-card" style="cursor:pointer;padding:12px"><input type="radio" name="kind" value="worker" ${kind === 'worker' ? 'checked' : ''} class="sr-only" data-action="ob-kind"><b style="color:var(--ink)">🛠 Tradesperson</b></label>
        ${companySoon(kind) ? `<div class="card role-card soon" aria-disabled="true"><b>🏢 Company · hiring only</b> <span class="pill tiny soon-tag">Coming soon</span></div>`
        : `<label class="card role-card" style="cursor:pointer;padding:12px"><input type="radio" name="kind" value="employer" ${kind === 'employer' ? 'checked' : ''} class="sr-only" data-action="ob-kind"><b style="color:var(--ink)">🏢 Company · hiring only</b></label>`}</div></fieldset>
      ${companySoon(kind) ? '<p class="xs muted" style="margin:-8px 0 0">If you hire, turn on Hiring later from your profile to post jobs.</p>' : ''}
      <div class="field"><label for="ob-n">Full name</label><input id="ob-n" name="displayName" class="input" value="${esc(me.displayName)}" required minlength="2" maxlength="80"></div>
      <div class="card handle-card">${handleField(me, 'ob-h', '<div class="xs muted" style="margin:-2px 0 6px">How people find and mention you. Pick one or make your own.</div>')}</div>
      <div class="ob-worker" ${kind === 'worker' ? '' : 'hidden'}><div class="field"><label for="ob-t">Trade</label><select id="ob-t" name="trade" class="input">${tradeOptions(me.trade, 'Pick your trade')}</select>${tradeCustomField('ob-t', me.trade)}</div></div>
      <div class="g2"><div class="field"><label for="ob-ti">Title</label><input id="ob-ti" name="title" class="input" maxlength="80" value="${esc(me.title || '')}" placeholder="${kind === 'worker' ? 'Journeyman Electrician' : 'Hiring Manager'}"></div>
        <div class="field"><label for="ob-c">Home town</label><input id="ob-c" name="city" class="input" data-place="ob" value="${esc(me.city || '')}" placeholder="Start typing your town" autocomplete="off" autocorrect="off" spellcheck="false" autocapitalize="words" enterkeyhint="done" maxlength="80" required></div></div>
      <div class="g2"><div class="field"><label for="ob-r">State / province</label><input id="ob-r" name="region" class="input" value="${esc(me.region || '')}" placeholder="MT" autocomplete="off" maxlength="40"></div>
        <div class="field"><label for="ob-k">Country (optional)</label><input id="ob-k" name="country" class="input" value="${esc(me.country && me.country !== 'US' ? me.country : '')}" placeholder="US" autocomplete="off" maxlength="56"></div></div>
      <datalist id="place-list">${placeMatches(me.city || '', S.placeKnown, 6).map((m) => `<option value="${esc(placeLabel(m))}"></option>`).join('')}</datalist>
      <div class="ob-employer" ${kind === 'employer' ? '' : 'hidden'}>${needCo || kind !== 'employer' ? `<fieldset class="card" style="padding:12px;margin:0"><legend class="lbl">Your company</legend>
        <label class="check-row" style="border:0"><input type="radio" name="companyMode" value="create" checked> Create a new company</label>
        <div class="field"><label for="ob-co" class="sr-only">Company name</label><input id="ob-co" name="companyName" class="input" maxlength="120" placeholder="Company name"></div>
        <label class="check-row"><input type="radio" name="companyMode" value="join"> Join my team with a company code</label>
        <div class="field"><label for="ob-code" class="sr-only">Company code</label><input id="ob-code" name="joinCode" class="input" maxlength="12" placeholder="e.g. 7F3A9C21" autocapitalize="characters"></div></fieldset>` : `<div class="xs muted">Company linked ✓</div>`}</div>
      <div class="field"><label for="ob-b">Short bio (optional)</label><textarea id="ob-b" name="bio" class="input" maxlength="400" placeholder="What you build, where you work">${esc(me.bio || '')}</textarea></div>
      <div class="ob-worker" ${kind === 'worker' ? '' : 'hidden'}><div class="field"><label for="ob-p">Passions (optional, comma-separated)</label><input id="ob-p" name="passions" class="input" maxlength="160" placeholder="elk hunting, fly fishing, diesel trucks" value="${esc((me.passions || []).join(', '))}"></div></div>
      <div class="field"><label for="ob-ph">Phone (optional, private: shared only if you choose)</label><input id="ob-ph" name="phone" type="tel" class="input" maxlength="30" autocomplete="tel"></div>
      <button class="btn gold block" type="submit">Finish setup</button>
      <button class="btn ghost block" type="button" data-action="sign-out">Sign out</button></form></div>`;
}

// 16. sheets ----------------------------------------------------------------------------
const sheetHead = (t) => `<div class="grab" aria-hidden="true"></div><div class="sheet-h"><h2 id="sheet-title" style="font-size:18px">${t}</h2><button class="iconbtn" type="button" data-action="close-sheet" aria-label="Close">${icon('i-x')}</button></div>`;
function renderSheet(sh) {
  const k = sh.key;
  if (k === 'comments') {
    const p = findPost(sh.id), list = S.comments;
    return `${sheetHead('Comments')}<div class="cm-sheet"><div class="cwrap">${!list ? skel(1) : list.length ? commentThread(list, p?.author?.id || p?.authorId) : '<div class="cm-empty"><b>No comments yet</b><span class="xs muted">Start the conversation.</span></div>'}</div>
      ${meId() ? `<div class="cm-foot">${commentForm(`data-id="${esc(sh.id)}"`)}</div>` : ''}</div>`;
  }
  if (k === 'add-work') return addWorkSheet();
  if (k === 'co-reqs') return `${sheetHead('Confirm work')}${coReqList(true) || empty('All caught up. Nothing waiting for you to confirm.')}`;
  if (k === 'work') return workSheet(sh);
  if (k === 'notifs') {
    const gs = groupNotifs(S.notifs || []), un = gs.filter((g) => g.unread).length;
    return `${sheetHead('Notifications')}<div class="nlist">
      ${un ? `<div class="row between" style="margin:-4px 0 6px"><span class="xs muted">${un} new</span><button class="clink sm" type="button" data-action="notifs-all-read">Mark all read</button></div>` : ''}
      ${coReqList()}
      ${gs.length ? gs.map(notifRow).join('') : `<div class="empty" style="padding:26px 10px">${icon('i-bell')}<p class="sm" style="margin:8px 0 0">Nothing yet. Likes, comments, connection requests and vouches land here.</p></div>`}</div>${nmToggle()}`;
  }
  if (k === 'get-started') return `${sheetHead(S.gs && S.gs.done >= 4 ? 'You’re set 🎉' : 'Get started')}${gsProgress()}${gsList()}<button class="btn gold block" type="button" data-action="close-sheet" style="margin-top:12px">Done</button><button class="btn small ghost block" type="button" data-action="go-help" style="margin-top:6px">How Kallus works</button>`;
  if (k === 'intro') return introSheet();
  if (k === 'a2hs') return a2hsSheet();
  if (k === 'set-password') return `${sheetHead('Choose a new password')}<form data-form="set-password" class="stack">
      <div class="field"><label for="np-1">New password</label><input id="np-1" name="password" type="password" class="input" autocomplete="new-password" required minlength="8" maxlength="72"></div>
      <div class="field"><label for="np-2">Type it again</label><input id="np-2" name="password2" type="password" class="input" autocomplete="new-password" required minlength="8" maxlength="72"></div>
      <button class="btn gold block" type="submit">Save new password</button></form>`;
  if (k === 'feedback') return `${sheetHead('Report a problem')}<form data-form="feedback" class="stack rp">
      <div class="field"><label for="rp-t">What went wrong?</label><textarea id="rp-t" name="body" class="input" rows="5" maxlength="2000" required placeholder="Tell us what happened and what you expected."></textarea></div>
      <div class="field"><label class="btn small ghost rp-pick" for="rp-f">${icon('i-camera')} Add a screenshot or photo</label><input id="rp-f" name="shot" type="file" accept="image/*" class="sr-only"><div class="xs muted" id="rp-fn" aria-live="polite">Optional</div></div>
      <p class="xs muted rp-note">We attach your app version, device and the page you were on, so we can find it faster.</p>
      <button class="btn gold block" type="submit">Send report</button></form>`;
  if (k === 'near-you') {
    const list = (S.nearYou || []).filter((x) => x.user && connState(x.user.id) !== 'connected');
    return `${sheetHead(S.beta ? 'People on Kallus' : 'People near you')}<p class="sm muted" style="margin:-2px 2px 10px">${S.beta ? 'Welcome to Kallus! These are the people here so far. Connect and they\u2019ll see you too.' : 'Welcome to Kallus! These folks share your town, trade or crews. Connect and they\u2019ll see you too.'}</p>
      <div class="nyl">${list.length ? list.map((x) => `<div class="prow-item">${av(x.user, 'sm')}<div class="grow" style="min-width:0"><div class="sm">${nameB(x.user)}</div><div class="xs muted ell">${esc([tradeLabel(x.user.trade) || x.user.title, nmPlace(x.user)].filter(Boolean).join(' · '))}</div><div class="xs sres-why">${esc(nmWhy(x))}</div></div>${connectBtn(x.user, 'xs')}</div>`).join('') : '<div class="empty">You’re connected with everyone here. Nice start.</div>'}</div>
      <button class="btn gold block" type="button" data-action="close-sheet" style="margin-top:12px">${list.length ? 'Done' : 'Go to Proof'}</button>`;
  }
  if (k === 'conn-menu') return `${sheetHead(esc(sh.name || 'Connection'))}<div>
      <a class="opt" href="#/u/${esc(sh.id)}" data-action="close-sheet-nav">${icon('i-user')} View profile</a>
      <button class="opt bad" type="button" data-action="conn-remove" data-id="${esc(sh.id)}" data-name="${esc(sh.name || '')}">${icon('i-x')} Remove connection</button>
      <p class="xs muted" style="margin:8px 4px 0">They won’t be told. You’ll both stop following each other.</p></div>`;
  if (k === 'dm-menu' && S.dmThread?.kind === 'crew') {
    const t = S.dmThread, c = t.crew || {};
    return `${sheetHead(esc(c.name || 'Crew chat'))}<div>
      <a class="opt" href="${crewHref(c)}" data-action="close-sheet-nav">${icon('i-crew')} Open crew page</a>
      <button class="opt" type="button" data-action="cg-mute" data-mute="${t.muted ? '0' : '1'}">${icon('i-bell')} ${t.muted ? 'Unmute this chat' : 'Mute this chat'}</button>
      <p class="xs muted" style="margin:6px 4px 0">${t.muted ? 'Muted: new messages don’t add to your inbox badge.' : 'Muting stops this chat from adding to your inbox badge. You can still read it any time.'}</p>
      ${(t.isOwner || t.isLeader) && (t.mutedMembers || []).length ? `<div class="sec-h" style="margin-top:14px"><h3>Muted by you</h3></div>${t.mutedMembers.map((m) => `<div class="row" style="padding:6px 0;gap:10px"><span class="grow sm">${esc(m.displayName || '')}</span><button class="btn small ghost" type="button" data-action="cg-mute-member" data-id="${esc(m.id)}" data-name="${esc(m.displayName || '')}" data-mute="0">Unmute</button></div>`).join('')}` : ''}</div>`;
  }
  if (k === 'dm-msg' && S.dmThread?.kind === 'crew') {
    const t = S.dmThread, m = (t.messages || []).find((x) => x.id === sh.id); if (!m) return sheetHead('Message');
    const mine = m.senderId === meId(), who = m.sender?.displayName || 'this member', isMuted = (t.mutedMembers || []).some((x) => x.id === m.senderId);
    const cgLead = !!(t.isOwner || t.isLeader), cgSenderRole = m.senderId === c0(t) ? 'owner' : (t.leaderIds || t.crew?.leaderIds || []).includes(m.senderId) ? 'leader' : 'member';
    const cgCanMod = !mine && (t.isOwner || (cgLead && cgSenderRole === 'member'));
    return `${sheetHead(mine ? 'Your message' : esc(who))}<div><p class="xs muted" style="margin:0 4px 8px">${esc(dmTime(m.createdAt, true))}</p>
      ${m.body ? `<button class="opt" type="button" data-action="copy" data-text="${esc(m.body)}">${icon('i-link')} Copy text</button>` : ''}
      ${mine || cgLead ? `<button class="opt bad" type="button" data-action="dm-delete" data-id="${esc(m.id)}">${icon('i-x')} ${mine ? 'Delete for everyone' : t.isOwner ? 'Delete (crew owner)' : 'Delete (crew leader)'}</button>` : ''}
      ${cgCanMod ? `<button class="opt bad" type="button" data-action="cg-mute-member" data-id="${esc(m.senderId)}" data-name="${esc(who)}" data-mute="${isMuted ? '0' : '1'}">${icon('i-bell')} ${isMuted ? `Unmute ${esc(who)} in this chat` : `Mute ${esc(who)} in this chat`}</button>` : ''}
      ${!mine ? `<button class="opt bad" type="button" data-action="open-sheet-x" data-sheet="report-user" data-id="${esc(m.senderId)}" data-name="${esc(who)}">${icon('i-flag')} Report ${esc(who)}</button>
      <button class="opt bad" type="button" data-action="block-user" data-id="${esc(m.senderId)}" data-name="${esc(who)}">${icon('i-shield')} Block ${esc(who)}</button>` : ''}</div>`;
  }
  if (k === 'dm-menu' && S.dmThread) {
    const o = S.dmThread.other || {};
    return `${sheetHead(esc(o.displayName || 'Conversation'))}<div>
      ${o.id ? `<a class="opt" href="#/u/${esc(o.id)}" data-action="close-sheet-nav">${icon('i-user')} View profile</a>` : ''}
      <button class="opt bad" type="button" data-action="open-sheet-x" data-sheet="report-user" data-id="${esc(o.id)}" data-name="${esc(o.displayName || '')}">${icon('i-flag')} Report ${esc(o.displayName || '')}</button>
      ${S.dmThread.blockedByMe ? `<button class="opt" type="button" data-action="unblock-user" data-id="${esc(o.id)}" data-name="${esc(o.displayName || '')}">${icon('i-shield')} Unblock</button>` : `<button class="opt bad" type="button" data-action="block-user" data-id="${esc(o.id)}" data-name="${esc(o.displayName || '')}">${icon('i-shield')} Block ${esc(o.displayName || '')}</button>`}
      <p class="xs muted" style="margin:8px 4px 0">Blocked people can’t message you, connect, or comment on your posts. They aren’t told.</p></div>`;
  }
  if (k === 'dm-msg' && S.dmThread) {
    const m = (S.dmThread.messages || []).find((x) => x.id === sh.id); if (!m) return sheetHead('Message');
    const mine = m.senderId === meId();
    return `${sheetHead(mine ? 'Your message' : 'Message')}<div><p class="xs muted" style="margin:0 4px 8px">${esc(dmTime(m.createdAt, true))}</p>
      ${m.body ? `<button class="opt" type="button" data-action="copy" data-text="${esc(m.body)}">${icon('i-link')} Copy text</button>` : ''}
      ${mine ? `<button class="opt bad" type="button" data-action="dm-delete" data-id="${esc(m.id)}">${icon('i-x')} Delete for everyone</button>` : `<button class="opt bad" type="button" data-action="open-sheet-x" data-sheet="report-user" data-id="${esc(m.senderId)}" data-name="${esc(S.dmThread.other?.displayName || '')}">${icon('i-flag')} Report</button>`}</div>`;
  }
  if (k === 'dm-photo' && S.dmThread) {
    const m = (S.dmThread.messages || []).find((x) => x.id === sh.id);
    return `${sheetHead('Photo')}<div class="dm-full">${m?.photo ? photoHtml(m.photo, false) : ''}</div>`;
  }
  if (k === 'user-menu') {
    const st = connState(sh.id);
    return `${sheetHead(esc(sh.name || 'Options'))}<div>
      <button class="opt" type="button" data-action="copy" data-text="${esc(profileLink(sh.id, S.user?.id === sh.id ? S.user.handle : S.me?.id === sh.id ? S.me.handle : null))}">${icon('i-link')} Copy profile link</button>
      ${st === 'connected' ? `<button class="opt" type="button" data-action="conn-remove" data-id="${esc(sh.id)}" data-name="${esc(sh.name || '')}">${icon('i-x')} Remove connection</button>` : ''}
      ${st === 'outgoing' ? `<button class="opt" type="button" data-action="conn-cancel" data-id="${esc(sh.id)}" data-name="${esc(sh.name || '')}">${icon('i-x')} Cancel request</button>` : ''}
      <button class="opt bad" type="button" data-action="open-sheet-x" data-sheet="report-user" data-id="${esc(sh.id)}" data-name="${esc(sh.name || '')}">${icon('i-flag')} Report ${esc(sh.name || '')}</button>
      <button class="opt bad" type="button" data-action="block-user" data-id="${esc(sh.id)}" data-name="${esc(sh.name || '')}">${icon('i-shield')} Block ${esc(sh.name || '')}</button>
      <p class="xs muted" style="margin:8px 4px 0">Blocking removes your connection. They can’t connect with you or comment on your posts, and you won’t see each other’s posts. They aren’t told.</p></div>`;
  }
  if (k === 'report-user') return `${sheetHead(`Report ${esc(sh.name || 'profile')}`)}<form data-form="report-user" data-id="${esc(sh.id)}" class="stack">
      <p class="sm muted" style="margin:0">Reports are private. A moderator reviews every report.</p>
      <fieldset style="border:0;padding:0;margin:0"><legend class="sr-only">Reason</legend>${Object.entries(REPORT_REASONS).map(([v, l], i) => `<label class="check-row"><input type="radio" name="reason" value="${v}" ${i === 0 ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</fieldset>
      <div class="field"><label for="ru-n">Anything else? (optional)</label><textarea id="ru-n" name="note" class="input" maxlength="500"></textarea></div>
      <label class="check-row"><input type="checkbox" name="block" checked> Also block ${esc(sh.name || 'them')}</label>
      <button class="btn danger block" type="submit">Submit report</button></form>`;
  if (k === 'block-confirm') return `${sheetHead(`Block ${esc(sh.name || 'this person')}?`)}<div class="stack">
      <p class="sm" style="margin:0">They won’t be able to connect with you or comment on your posts, and you won’t see each other’s posts or comments. Any connection between you is removed. They aren’t told.</p>
      <button class="btn danger block" type="button" data-action="block-do" data-id="${esc(sh.id)}" data-name="${esc(sh.name || '')}">Block</button>
      <button class="btn ghost block" type="button" data-action="close-sheet">Cancel</button></div>`;
  if (k === 'invite') {
    const url = profileLink(meId(), S.me?.handle);
    return `${sheetHead('Invite people to Kallus')}<div class="stack" style="text-align:center">
      <p class="sm muted" style="margin:0">Kallus is where the trades connect. Show this QR on the jobsite or send the link. New people land on your profile and can connect with you.</p>
      <div class="invite-qr">${qr(url, 'QR code to join Kallus', 'share-qr')}</div>
      <div class="xs muted" style="word-break:break-all">${esc(url.replace(/^https?:\/\//, ''))}</div>
      <div class="row wrap" style="justify-content:center;gap:8px">${typeof navigator !== 'undefined' && navigator.share ? `<button class="btn gold small" type="button" data-action="share-invite" data-url="${esc(url)}">${icon('i-send')} Share</button>` : ''}<button class="btn small ${typeof navigator !== 'undefined' && navigator.share ? 'ghost' : 'gold'}" type="button" data-action="copy" data-text="${esc(`Join me on Kallus, where the trades connect: ${url}`)}">${icon('i-link')} Copy invite</button></div></div>`;
  }
  if (k === 'post-menu') {
    const p = [...(S.feed || []), S.post, ...(S.userPosts || [])].find((x) => x && x.id === sh.id); const mine = p?.authorId === meId() || p?.author?.id === meId();
    return `${sheetHead('Post options')}<div>
      <button class="opt" type="button" data-action="copy" data-text="${esc(`${CONFIG.publicBase}/post/${sh.id}`)}">${icon('i-link')} Copy link</button>
      ${mine ? `<button class="opt bad" type="button" data-action="delete-post" data-id="${esc(sh.id)}">${icon('i-x')} Delete post</button>` : `<button class="opt bad" type="button" data-action="open-sheet" data-sheet="report" data-id="${esc(sh.id)}">${icon('i-flag')} Report post</button>${p?.author ? `<button class="opt bad" type="button" data-action="block-user" data-id="${esc(p.author.id)}" data-name="${esc(p.author.displayName)}">${icon('i-shield')} Block ${esc(p.author.displayName)}</button>` : ''}`}</div>`;
  }
  if (k === 'crew-invite' && S.crewPage) {
    const c = S.crewPage, url = crewInvite(c);
    return `${sheetHead(sh.fresh ? 'Your crew is live' : `Invite to ${esc(c.name)}`)}<div class="stack" style="align-items:center;text-align:center">
      ${sh.fresh ? `<p class="sm" style="margin:0">Send this link to your people. Anyone with it can find <b>${esc(c.name)}</b> and join.</p>` : ''}
      <div style="display:flex;justify-content:center">${qr(url, `QR code that opens the ${c.name} crew`, 'share-qr big')}</div>
      <div class="xs" style="font-family:var(--mono);word-break:break-all">${esc(url)}</div>
      <div class="row wrap" style="justify-content:center;gap:8px"><button class="btn gold small" type="button" data-action="copy" data-text="${esc(url)}">${icon('i-link')} Copy invite</button>${navigator.share ? `<button class="btn small" type="button" data-action="share-crew" data-url="${esc(url)}" data-title="${esc(c.name)}">Share…</button>` : ''}</div>
      <p class="xs muted" style="margin:0">New to Kallus? They sign up first and land right back on this crew.</p></div>`;
  }
  if (k === 'crew-members' && S.crewPage) {
    const c = S.crewPage, me = meId();
    const ownerView = !!me && c.created_by === me;
    const leadView = ownerView || leadsCrew(c.id) || !!(c.isLeader && c.isMember);
    const leaders = new Set(c.leaderIds || (c.members || []).filter((m) => m.crewRole === 'leader').map((m) => m.id));
    const roleOf = (m) => (c.created_by && m.id === c.created_by) ? 'owner' : leaders.has(m.id) ? 'leader' : 'member';
    const rank = { owner: 0, leader: 1, member: 2 };
    const list = [...(c.members || [])].sort((a, b) => rank[roleOf(a)] - rank[roleOf(b)]);
    const rows = list.map((m) => {
      const role = roleOf(m), nm = esc(m.displayName || ''), first = esc((m.displayName || 'this member').split(' ')[0]);
      const badge = role === 'owner' ? ' <span class="pill cr-badge cr-owner">Owner</span>' : role === 'leader' ? ' <span class="pill cr-badge cr-leader">Leader</span>' : '';
      const acts = [];
      if (ownerView && role !== 'owner' && !isSystemCrew(c)) acts.push(role === 'leader'
        ? `<button class="btn small ghost cr-role-btn" type="button" data-action="crew-role" data-id="${esc(m.id)}" data-role="member" data-name="${nm}" aria-label="Remove ${nm} as leader">Remove leader</button>`
        : `<button class="btn small ghost cr-role-btn" type="button" data-action="crew-role" data-id="${esc(m.id)}" data-role="leader" data-name="${nm}" aria-label="Make ${nm} a leader">Make leader</button>`);
      const canRemove = role !== 'owner' && m.id !== me && (ownerView || (leadView && role === 'member'));
      if (canRemove) acts.push(`<button class="btn small ghost bad cr-role-btn" type="button" data-action="crew-remove" data-id="${esc(m.id)}" aria-label="Remove ${nm} from the crew">Remove</button>`);
      return `<div class="crew-mem" data-crew-role="${role}"><div class="row crew-mem-main">${av(m, 'sm')}<span class="grow sm crew-mem-name">${nm}${badge}</span>${msgIcon(m)}${connectBtn(m, 'xs')}</div>${acts.length ? `<div class="crew-mem-acts">${acts.join('')}</div>` : ''}</div>`;
    }).join('');
    const note = ownerView && !isSystemCrew(c) ? '<p class="xs muted" style="margin:10px 0 0">Leaders can edit this crew, update its photo, and moderate regular members. Only you can add or remove leaders or delete the crew.</p><p class="xs muted" style="margin:6px 0 0">Removed members can’t rejoin this crew.</p>'
      : leadView && !isSystemCrew(c) ? '<p class="xs muted" style="margin:10px 0 0">As a leader you can edit this crew and remove regular members. Removed members can’t rejoin.</p>' : '';
    return `${sheetHead(`Members · ${c.memberCount}`)}<div class="crew-mem-list">${rows || '<p class="sm muted">No members yet.</p>'}${note}</div>`;
  }
  if (k === 'crew-public' && S.crewPage) {
    const c = S.crewPage;
    return `${sheetHead('Make crew posts public?')}<div class="stack"><p class="sm" style="margin:0">Posts already shared to <b>${esc(c.name)}</b> will become public. Everyone on Kallus will see them on Proof and on each author’s profile.</p>
      <div class="row" style="gap:8px"><button class="btn gold" type="button" data-action="crew-vis-go" data-id="${esc(c.id)}">Make them public</button><button class="btn ghost" type="button" data-action="close-sheet">Keep crew only</button></div></div>`;
  }
  if (k === 'crew-delete' && S.crewPage) {
    const c = S.crewPage;
    return `${sheetHead('Delete this crew?')}<div class="stack"><p class="sm" style="margin:0"><b>${esc(c.name)}</b> and its member list will be removed. ${c.crew_only ? 'Posts shared to it stay private: only their authors and admins can still see them.' : 'Posts stay up without the crew tag.'} This can’t be undone.</p>
      <div class="row" style="gap:8px"><button class="btn bad" type="button" data-action="crew-delete" data-id="${esc(c.id)}">Delete crew</button><button class="btn ghost" type="button" data-action="close-sheet">Keep it</button></div></div>`;
  }
  if (k === 'qr') {
    const url = shareUrl(sh.id);
    return `${sheetHead('Scan to open Passport')}<div class="stack" style="align-items:center;text-align:center">
      <div style="display:flex;justify-content:center">${qr(url, 'QR code that opens this Passport link', 'share-qr big')}</div>
      <div class="xs" style="font-family:var(--mono);word-break:break-all">${esc(url)}</div>
      <div class="row" style="justify-content:center"><button class="btn small" type="button" data-action="copy" data-text="${esc(url)}">${icon('i-link')} Copy link</button></div>
      <p class="xs muted" style="margin:0">Hold it up to an employer’s phone camera. It opens only what this link shares, and you can revoke it any time.</p></div>`;
  }
  if (k === 'pick-handle') {
    const me = S.me || {};
    return `${sheetHead('Pick your username')}<form data-form="pick-handle" class="stack">
      <p class="sm" style="margin:0">Kallus now lets you choose your own @username. It’s how people find and mention you, and your profile link becomes <b>kallus.app/@yourname</b>.</p>
      ${handleField(me, 'ph-h')}
      <button class="btn gold block" type="submit">Save username</button>
      <button class="btn ghost block" type="button" data-action="keep-handle">Keep @${esc(me.handle || '')}</button></form>`;
  }
  if (k === 'edit-profile') {
    const me = S.me || {}, worker = me.kind === 'worker';
    const epHtml = `${sheetHead('Edit profile')}<form data-form="edit-profile" class="stack">
      <div class="row" style="gap:12px">${avBox(me.displayName, me.color, me.avatarUrl, 'lg', true)}<div class="grow"><div class="sm" style="font-weight:700">Profile photo</div><div class="xs muted" style="margin:2px 0 8px">Square, shown on your posts, crews and Passport.</div><div class="row wrap" style="gap:6px">${avPickBtn(me.avatarUrl ? 'Change' : 'Add photo')}<button class="btn small ghost" type="button" data-action="remove-avatar" data-av-remove ${me.avatarUrl ? '' : 'hidden'}>Remove</button></div></div></div>
      <input type="hidden" name="kind" value="${esc(me.kind || '')}">
      <div class="field"><label for="ep-n">Full name</label><input id="ep-n" name="displayName" class="input" value="${esc(me.displayName || '')}" required minlength="2" maxlength="80" autocomplete="name"></div>
      ${handleField(me, 'ep-h')}
      ${worker ? `<div class="field"><label for="ep-t">Trade</label><select id="ep-t" name="trade" class="input">${tradeOptions(me.trade)}</select>${tradeCustomField('ep-t', me.trade)}</div>
      <fieldset class="ws-pick" style="border:0;padding:0;margin:0"><legend class="lbl" style="margin-bottom:6px">Work status <span class="xs muted" style="font-weight:400">· optional, shown on your profile</span></legend><div class="chips ws-chips">${[['', 'Not shown'], ...Object.entries(WORK_STATUS)].map(([v, l]) => `<label class="chip"><input type="radio" name="workStatus" value="${v}" class="sr-only" ${(me.workStatus || '') === v ? 'checked' : ''}> ${l}</label>`).join('')}</div>
        <p class="xs muted" style="margin:6px 0 0">Open to work and Taking jobs also list you for members who are hiring.</p></fieldset>
      <div class="field"><label for="ep-bn">Business name (optional)</label><input id="ep-bn" name="businessName" class="input" maxlength="80" value="${esc(me.businessName || '')}" placeholder="e.g. Nelson Steel Art"></div>
      <div class="row between card hire-row" style="padding:12px"><span class="grow"><b class="sm" style="color:var(--ink)">I’m hiring</b><span class="xs muted" style="display:block">Shows a Hiring tag and lets you post jobs. You stay a tradesperson.</span></span><label class="switch"><input type="checkbox" data-action="toggle-hiring" ${me.hiring ? 'checked' : ''}><span class="tr"></span><span class="sr-only">I’m hiring</span></label></div>` : ''}
      ${worker ? `<div class="cp2-ai"><button type="button" class="ai-chip" data-action="ai-headline">✨ Write my headline</button><span class="ai-hint" id="ep-ai-h" aria-live="polite"></span></div><p class="ai-note">${AI_PRIVACY}</p>` : ''}
      <div class="field"><label for="ep-ti">Title</label><input id="ep-ti" name="title" class="input" maxlength="80" value="${esc(me.title || '')}" placeholder="${worker ? 'Journeyman Electrician' : 'Hiring Manager'}"></div>
      ${placeFields(me, 'ep')}
      <div class="field"><label for="ep-b">Short bio</label><textarea id="ep-b" name="bio" class="input" maxlength="400" placeholder="What you build, where you work">${esc(me.bio || '')}</textarea></div>
      ${worker ? `<div class="field"><label for="ep-p">Passions (comma-separated)</label><input id="ep-p" name="passions" class="input" maxlength="160" value="${esc((me.passions || []).join(', '))}" placeholder="elk hunting, fly fishing, diesel trucks"></div>` : ''}
      <button class="btn gold block" type="submit">Save changes</button></form>`;
    if (sh.focus === 'status' && worker) {   // opened from Get started: the status picker comes first, one tap each (still optional)
      const ws = epHtml.match(/<fieldset class="ws-pick"[\s\S]*?<\/fieldset>/);
      if (ws) return epHtml.replace(ws[0], '').replace('<form data-form="edit-profile" class="stack">', `<form data-form="edit-profile" class="stack">${ws[0]}`);
    }
    return epHtml;
  }
  if (k === 'report') return `${sheetHead('Report post')}<form data-form="report" data-id="${esc(sh.id)}" class="stack">
      <p class="sm muted" style="margin:0">Reports are private. Posts with several reports are hidden until a moderator reviews them.</p>
      <fieldset style="border:0;padding:0;margin:0"><legend class="sr-only">Reason</legend>${Object.entries(REPORT_REASONS).map(([v, l], i) => `<label class="check-row"><input type="radio" name="reason" value="${v}" ${i === 0 ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</fieldset>
      <div class="field"><label for="rp-n">Anything else? (optional)</label><textarea id="rp-n" name="note" class="input" maxlength="500"></textarea></div>
      <button class="btn danger block" type="submit">Submit report</button></form>`;
  if (k === 'log-hours') {
    const egs = (S.pp?.engagements || []).filter((g) => !g.endedOn);
    return `${sheetHead('Log hours')}<form data-form="log-hours" class="stack">
      <p class="sm muted" style="margin:0">Optional. You’ll get a one-tap link to text your foreman, and once they confirm, the hours show as vouched. Your Passport and Verified badge come from your work entries, not hours.</p>
      <div class="field"><label for="lh-eg">Job</label><select id="lh-eg" name="engagementId" class="input">${egs.map((g) => `<option value="${g.id}">${esc(g.employerName)} · ${esc(g.role)}</option>`).join('')}<option value="">+ New employer…</option></select></div>
      <div class="g2"><div class="field"><label for="lh-emp">New employer (if new)</label><input id="lh-emp" name="employerName" class="input" maxlength="80" placeholder="Company name"></div><div class="field"><label for="lh-site">Jobsite (optional)</label><input id="lh-site" name="jobsite" class="input" maxlength="80" placeholder="e.g. Story Mill lot 12"></div></div>
      <div class="g2"><div class="field"><label for="lh-d">Date</label><input id="lh-d" name="workDate" type="date" class="input" value="${isoDate(0)}" max="${isoDate(0)}" required></div><div class="field"><label for="lh-h">Hours</label><input id="lh-h" name="hours" type="number" inputmode="decimal" step="0.5" min="0.5" max="16" class="input" value="10" required></div></div>
      <div class="field"><label for="lh-desc">What did you do?</label><input id="lh-desc" name="description" class="input" maxlength="160" placeholder="Rough-in, 2nd floor"></div>
      <div class="g2"><div class="field"><label for="lh-f">Foreman name</label><input id="lh-f" name="foremanName" class="input" maxlength="80" required placeholder="Who can confirm?"></div><div class="field"><label for="lh-fc">Foreman phone (optional)</label><input id="lh-fc" name="foremanContact" type="tel" class="input" maxlength="30" placeholder="406-555-0100"></div></div>
      <label class="btn small">${icon('i-camera')} <span id="lh-ph-l">Add photo evidence (optional)</span><input type="file" accept="image/*" class="sr-only" data-action="pick-evidence"></label>
      <button class="btn gold block" type="submit">Get link for my foreman</button></form>`;
  }
  if (k === 'link') {
    const url = confirmUrl(sh.token), msg = `Hey ${sh.foreman.split(' ')[0]}, can you confirm my ${fmtH(sh.hours)} hrs on ${fmtDate(sh.workDate, { month: 'short', day: 'numeric' })}? One tap, no login: ${url}`;
    return `${sheetHead('Send to your foreman')}<div class="stack">
      <p class="sm" style="margin:0">Text this link to <b style="color:var(--ink)">${esc(sh.foreman)}</b>. It works once and expires in ${CONFIG.confirmLinkDays} days.</p>
      <div class="linkbox" id="confirm-link">${esc(url)}</div>
      <div class="g2"><button class="btn" type="button" data-action="copy" data-text="${esc(msg)}">${icon('i-link')} Copy message</button><a class="btn" href="sms:${esc(sh.contact || '')}?&body=${encodeURIComponent(msg)}">${icon('i-send')} Text it</a></div>
      ${LIVE ? `<p class="xs muted" style="margin:0">Optional: if your foreman signs in to Kallus first, the hours show as vouched by a Kallus member.</p></div>` : `<a class="btn gold block" href="#/confirm/${esc(sh.token)}" data-action="close-sheet-nav">Open as foreman (demo)</a>
      <p class="xs muted" style="margin:0">Demo: “Open as foreman” shows the page your foreman sees on their phone.</p></div>`}`;
  }
  if (k === 'cred-menu') {
    const c = (S.pp?.credentials || []).find((x) => x.id === sh.id); if (!c) return `${sheetHead('Credential')}<p class="sm muted">That credential is gone.</p>`;
    return `${sheetHead(esc(c.name))}<div>
      <button class="opt" type="button" data-action="open-sheet" data-sheet="add-cred" data-id="${esc(c.id)}"><svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19.5 8.5l-4-4L4 16z M13.5 6.5l4 4"/></svg> Edit</button>
      <button class="opt bad" type="button" data-action="open-sheet" data-sheet="cred-delete" data-id="${esc(c.id)}">${icon('i-x')} Delete</button></div>`;
  }
  if (k === 'cred-delete') {
    const c = (S.pp?.credentials || []).find((x) => x.id === sh.id); if (!c) return `${sheetHead('Delete credential')}<p class="sm muted">That credential is gone.</p>`;
    return `${sheetHead(`Delete ${esc(c.name)}?`)}<div class="stack">
      <p class="sm" style="margin:0">This also removes any uploaded file.</p>
      <button class="btn del-solid block" type="button" data-action="cred-delete" data-id="${esc(c.id)}">Delete</button>
      <button class="btn ghost block" type="button" data-action="close-sheet">Cancel</button></div>`;
  }
  if (k === 'add-cred') { const ec = sh.id ? (S.pp?.credentials || []).find((x) => x.id === sh.id) : null; return credSheet(ec); }
  if (false) return `${sheetHead('Add credential')}<form data-form="add-cred" class="stack">
      <div class="field"><label for="ac-n">Name</label><input id="ac-n" name="name" class="input" required maxlength="100" placeholder="e.g. MT Journeyman Electrician License"></div>
      <div class="g2"><div class="field"><label for="ac-i">Issuer</label><input id="ac-i" name="issuer" class="input" required maxlength="100" placeholder="MT DLI"></div><div class="field"><label for="ac-no">Number (optional)</label><input id="ac-no" name="number" class="input" maxlength="40"></div></div>
      <div class="g2"><div class="field"><label for="ac-is">Issued</label><input id="ac-is" name="issuedOn" type="date" class="input"></div><div class="field"><label for="ac-ex">Expires (blank = never)</label><input id="ac-ex" name="expiresOn" type="date" class="input"></div></div>
      <div class="field"><label for="ac-r">Renewal reminder</label><select id="ac-r" name="reminderDays" class="input"><option value="0">None</option><option value="30">30 days before</option><option value="60" selected>60 days before</option><option value="90">90 days before</option></select></div>
      <div class="field"><label for="ac-f">Photo or PDF of the card</label><input id="ac-f" name="file" type="file" accept="image/*,application/pdf" class="input" style="padding-top:9px"></div>
      <button class="btn gold block" type="submit">Save credential</button>
      <p class="xs muted" style="margin:0">Files are stored privately and are only visible through share links you create.</p></form>`;
  if (k === 'apply') {
    const j = (S.jobs || []).find((x) => x.id === sh.id) || S.jobDetail; const vis = S.pp?.visibility || {};
    return `${sheetHead('Apply with Passport')}<form data-form="apply" data-id="${esc(sh.id)}" class="stack">
      <div class="row">${logoSq(j?.employer)}<div><div class="name">${esc(j?.title)}</div><div class="xs muted">${esc(j?.employer?.name)} · ${pay(j)}</div></div></div>
      <div><div class="lbl" style="margin-bottom:2px">Share with ${esc(j?.employer?.name)}</div>${Object.entries(SHARE_FIELDS).map(([f, l]) => `<label class="check-row"><input type="checkbox" name="fields" value="${f}" ${vis[f] !== false || f === 'contact' ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div>
      <div class="field"><label for="ap-n">Note (optional)</label><textarea id="ap-n" name="note" class="input" maxlength="500" placeholder="Available to start…"></textarea></div>
      <button class="btn gold block" type="submit">Send application</button>
      <p class="xs muted" style="margin:0">Creates a private Passport link for this employer that lasts 60 days. You can revoke it any time from Passport → Share.</p></form>`;
  }
  if (k === 'open-to-work') {
    const s = S.seeker || {};
    return `${sheetHead('Found by hiring members')}<form data-form="open-to-work" class="stack">
      <label class="row between card" style="padding:12px"><span><b style="color:var(--ink)">Show me to members who are hiring</b><br><span class="xs muted">Private: only companies and tradespeople with Hiring on see this list. Setting your work status to Open to work or Taking jobs turns this on.</span></span><span class="switch"><input type="checkbox" name="open" ${s.open ? 'checked' : ''}><span class="tr"></span></span></label>
      <div class="g2"><div class="field"><label for="ow-d">Available from</label><input id="ow-d" name="availableFrom" type="date" class="input" value="${esc(s.availableFrom || isoDate(0))}"></div><div class="field"><label for="ow-r">Travel radius</label><select id="ow-r" name="travelRadiusMi" class="input">${[25, 50, 100, 200, 500].map((r) => `<option value="${r}" ${Number(s.travelRadiusMi) === r ? 'selected' : ''}>${r} mi</option>`).join('')}</select></div></div>
      <fieldset style="border:0;padding:0;margin:0"><legend class="lbl" style="margin-bottom:6px">Trades</legend><div class="row wrap">${Object.entries(TRADES).map(([t, l]) => `<label class="chip" style="cursor:pointer"><input type="checkbox" name="trades" value="${t}" ${(s.trades || []).includes(t) ? 'checked' : ''} class="sr-only"> ${esc(l)}</label>`).join('')}</div></fieldset>
      <div class="field"><label for="ow-n">Short note (optional)</label><input id="ow-n" name="note" class="input" maxlength="280" value="${esc(s.note || '')}" placeholder="e.g. Looking for commercial work, have my own truck"></div>
      <button class="btn gold block" type="submit">Save</button>
      <p class="xs muted" style="margin:0">Employers see your name, trade, town, Verified status and credential count. Other members can see your licenses and certs (name, issuer and expiry) and your connections, and you can turn either off under Me → Passport privacy. Your license numbers, documents and confirmed hours stay private until you apply or share them.</p></form>`;
  }
  if (k === 'reach-out') {
    const s = (S.seekers || []).find((x) => x.workerId === sh.id); const w = s?.worker; const emp = S.employers.find((e) => e.id === S.me?.employerId);
    return `${sheetHead(`Reach out to ${esc(w?.displayName.split(' ')[0] || '')}`)}<form data-form="reach-out" data-id="${esc(sh.id)}" class="stack">
      <div class="row">${w ? av(w) : ''}<div><div>${w ? nameB(w) : ''}</div><div class="xs muted">${esc(w?.title)} · ${fmtH(w?.stats?.confirmedHours12m || 0)} confirmed hrs</div></div></div>
      <div class="field"><label for="ro-j">About a job (optional)</label><select id="ro-j" name="jobId" class="input"><option value="">General</option>${(S.myJobs || []).filter((j) => j.status === 'open').map((j) => `<option value="${j.id}">${esc(j.title)}</option>`).join('')}</select></div>
      <div class="field"><label for="ro-m">Message</label><textarea id="ro-m" name="message" class="input" required maxlength="600">Hi ${esc(w?.displayName.split(' ')[0] || '')}, this is ${esc(S.me?.displayName.split(' ')[0] || '')} at ${esc(emp?.name || '')}. Your Passport looks strong and we’ve got work coming up. Interested in a quick call?</textarea></div>
      <button class="btn gold block" type="submit">${icon('i-send')} Send</button><p class="xs muted" style="margin:0">${LIVE ? 'They’ll see it in Kallus under Me → Employer messages.' : 'Demo: nothing is sent outside the app.'}</p></form>`;
  }
  return '';
}

// 17. render ------------------------------------------------------------------------------
const VIEWS = { help: viewHelp, everyone: viewEveryone, admin: viewAdmin, messages: viewMessages, connections: viewConnections, search: viewSearch, place: viewPlace, auth: viewAuth, onboard: viewOnboard, crew: viewCrew, crews: viewCrewPage, post: viewPost, compose: viewCompose, u: viewUser, passport: viewPassport, company: viewCompany, me: viewMe, jobs: viewJobs, job: viewJob, confirm: viewConfirm, share: viewShare };
let sheetKey = null;
function render() {
  const a = document.activeElement, keep = a && a.id && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') ? { id: a.id, s: a.selectionStart } : null;
  renderChrome();
  const v = document.getElementById('view');
  v.innerHTML = S.error ? empty(esc(S.error)) : (VIEWS[S.route] || viewCrew)();
  afterRenderDM();
  if (keep) { const el = document.getElementById(keep.id); if (el) { el.focus(); try { el.setSelectionRange(keep.s, keep.s); } catch {} } }
  if (S.focusComment && S.comments) { const el = document.getElementById(`c-${S.focusComment}`); S.focusComment = null; if (el) { el.classList.add('flash'); setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60); } }
  const dlg = document.getElementById('sheet'), key = S.sheet ? JSON.stringify(S.sheet) : null;
  if (key !== sheetKey) {
    sheetKey = key;
    const keepToasts = dlg.querySelector(':scope > .sheet-toasts'); // v101: a re-render must not wipe a toast shown inside the sheet
    if (S.sheet) { dlg.innerHTML = `<div class="sheet-in">${renderSheet(S.sheet)}</div>`; if (keepToasts && keepToasts.childElementCount) dlg.appendChild(keepToasts); if (!dlg.open) dlg.showModal(); }
    else if (dlg.open) { dlg.close(); releaseSheetToasts(); }
  }
}
/** Composer attachment area: photo preview, a visible "Adding photo…" while it loads, and a lasting inline error (a 3-second toast is easy to miss). */
function dmAttach() {
  return (S.dm.busy ? '<div class="dm-att-busy sm muted" role="status"><span class="spin" aria-hidden="true"></span> Adding photo… wait a second before sending</div>' : '')
    + (S.dm.err ? `<div class="dm-warn xs" role="alert">${esc(S.dm.err)}</div>` : '')
    + (S.dm.photo ? `<div class="dm-att"><img src="${safeImg(S.dm.photo)}" alt="Photo to send"><button class="dm-att-x" type="button" data-action="dm-clear-photo" aria-label="Remove photo">${icon('i-x')}</button></div>` : '');
}
// v101: a modal <dialog> opened with showModal() lives in the browser top layer, so #toasts (in <body>) paints
// behind the sheet and its backdrop. While #sheet is open, toasts go into a .sheet-toasts host inside the dialog.
function sheetToastHost() {
  const dlg = document.getElementById('sheet');
  if (!dlg || !dlg.open || typeof dlg.showModal !== 'function') return null;
  let h = dlg.querySelector(':scope > .sheet-toasts');
  if (!h) { h = document.createElement('div'); h.className = 'toast-wrap sheet-toasts'; }
  if (h.parentNode !== dlg) dlg.appendChild(h);
  return h;
}
function toastTarget() { return sheetToastHost() || document.getElementById('toasts'); }
function releaseSheetToasts() {
  const dlg = document.getElementById('sheet'), h = dlg && dlg.querySelector(':scope > .sheet-toasts'), w = document.getElementById('toasts');
  if (!h) return;
  if (w) while (h.firstChild) w.appendChild(h.firstChild); // still-visible toasts carry on in the page layer
  h.remove();
}
// v101: the tapped copy button itself says "✓ Copied" for ~1.8s (width held steady), then returns to its original label.
function flashCopied(btn) {
  if (!btn || btn.tagName !== 'BUTTON' || !btn.isConnected) return;
  if (btn._copyTimer) clearTimeout(btn._copyTimer);
  else {
    btn._copyHtml = btn.innerHTML;
    const w = Math.ceil(Math.max(btn.getBoundingClientRect().width, btn.offsetWidth)); // offsetWidth ignores any :active transform
    if (w > 0) { btn._copyMinW = btn.style.minWidth; btn.style.minWidth = w + 'px'; }
  }
  btn.classList.add('is-copied');
  btn.innerHTML = '<span aria-hidden="true">✓</span> Copied';
  btn._copyTimer = setTimeout(() => {
    btn._copyTimer = null; btn.classList.remove('is-copied');
    if (btn._copyHtml != null) btn.innerHTML = btn._copyHtml;
    if (btn._copyMinW !== undefined) btn.style.minWidth = btn._copyMinW;
    btn._copyHtml = null;
  }, 1800);
}
function toast(msg, err = false) {
  const w = toastTarget(), t = document.createElement('div');
  t.className = `toast${err ? ' err' : ''}`; t.textContent = msg; w.appendChild(t); setTimeout(() => t.remove(), 3200);
}
const closeSheet = () => { if (S.sheet?.key === 'intro') { setState((s) => { s.sheet = (s.nearYou || []).length ? { key: 'near-you' } : null; }); return; } setState((s) => { s.sheet = null; }); };

// 18. loaders --------------------------------------------------------------------------------
async function loadBase() {
  if (!meId()) { S.me = null; return; }
  const [me, follows, crews, employers] = await Promise.all([KallusAPI.getProfile(meId()), KallusAPI.listFollows(meId()), KallusAPI.listCrews(), KallusAPI.listEmployers()]);
  Object.assign(S, { me, follows, crews: sortCrews(crews), employers });
  await adminBoot(); loadNmPref().then(() => { if (S.route === 'me' || S.sheet?.key === 'notifs') render(); });
  await loadSocial();
  S.dmUnread = await KallusAPI.dmUnread(meId()).catch(() => S.dmUnread); startDM(meId());
  S.reach = isEmployer() && !me.employerId ? [] : await KallusAPI.listReachOuts(isEmployer() ? { employerId: me.employerId } : { workerId: me.id });
  if (LIVE && isEmployer() && me.employerId && !S.companyCode) S.companyCode = await KallusAPI.getCompanyCode(me.employerId).catch(() => null);
}
// Messages runtime: inbox badge (realtime + polling), open-thread live updates, typing.
let dmInboxUnsub = null, dmInboxUser = null, dmTimer = null, dmSub = null, dmSubConv = null, dmRt = false, dmTypingSent = 0, dmRefreshing = false;
async function pollDM() {
  const me = meId(); if (!me || document.hidden || S.route === 'auth') return;
  const before = JSON.stringify(S.dmUnread);
  try { S.dmUnread = await KallusAPI.dmUnread(me); } catch (e) { console.warn('dm', e); return; }
  if (S.route === 'messages' && S.params[0] === 'crews') { try { const ib = await KallusAPI.crewChatInbox(me); if (JSON.stringify(ib) !== JSON.stringify(S.cgInbox) || JSON.stringify(S.dmUnread) !== before) { S.cgInbox = ib; render(); } } catch {} return; }
  if (S.route === 'messages' && !S.params[0] || S.params[0] === 'requests' && S.route === 'messages') { try { const ib = await KallusAPI.dmInbox(me); if (JSON.stringify(ib) !== JSON.stringify(S.dmInbox) || JSON.stringify(S.dmUnread) !== before) { S.dmInbox = ib; render(); } } catch {} return; }
  if (S.route === 'messages' && S.dmThread && !dmRt) await refreshThread();
  if (JSON.stringify(S.dmUnread) !== before) renderChrome();
}
function startDM(me) {
  if (dmInboxUser === me) return; dmInboxUser = me;
  if (dmInboxUnsub) { try { dmInboxUnsub(); } catch {} dmInboxUnsub = null; }
  clearInterval(dmTimer);
  let t = null; const sub = KallusAPI.dmSubscribeInbox(me, () => { clearTimeout(t); t = setTimeout(pollDM, 250); });
  if (typeof sub === 'function') dmInboxUnsub = sub;
  dmTimer = setInterval(() => { if (S.route === 'messages' && S.dmThread && !dmRt) refreshThread(); else pollDM(); }, LIVE ? 20000 : 1500);
}
window.addEventListener('focus', () => { pollDM(); if (S.route === 'messages' && S.dmThread) refreshThread(); });
async function refreshThread({ markRead = true } = {}) {
  const id = S.dmThread?.id; if (!id || dmRefreshing) return; dmRefreshing = true;
  try {
    const t = await KallusAPI.dmThread(meId(), id); if (S.dmThread?.id !== id || S.route !== 'messages') return;
    const sig = (x) => JSON.stringify([(x.messages || []).map((m) => [m.id, !!m.deletedAt]), x.otherReadAt, x.status, x.otherStatus, x.blocked, x.typing, x.muted, x.chatMuted, (x.mutedMembers || []).length]);
    if (sig(t) === sig(S.dmThread)) return;
    const had = new Set((S.dmThread.messages || []).map((m) => m.id)), fresh = (t.messages || []).filter((m) => !had.has(m.id));
    if (fresh.some((m) => m.senderId !== meId())) S.dm.typingUntil = 0;
    S.dmThread = t; if (S.dm.atBottom || fresh.some((m) => m.senderId === meId())) S.dm.scrollBottom = true;
    if (markRead && t.status === 'active' && t.unread && !document.hidden) { KallusAPI.dmMarkRead(meId(), id).then(() => pollDM()).catch(() => {}); }
    render();
  } catch (e) { console.warn('thread', e); if (/not in this crew|Conversation not found/i.test(e?.message || '') && S.dmThread?.id === id) { S.dmThread = null; S.dmGone = id; render(); } } finally { dmRefreshing = false; }
}
function stopThreadSub() { if (dmSub) { try { dmSub.stop(); } catch {} } dmSub = null; dmSubConv = null; dmRt = false; }
function startThreadSub(id) {
  if (dmSubConv === id) return; stopThreadSub(); dmSubConv = id;
  let t = null;
  dmSub = KallusAPI.dmSubscribe(meId(), id, {
    onChange: () => { clearTimeout(t); t = setTimeout(() => refreshThread(), 120); },
    onTyping: (n) => { S.dm.typingUntil = Date.now() + 4000; if (n) { S.dm.typingName = n; const tn = document.getElementById('dm-typing-n'); if (tn) tn.textContent = `${n} is typing`; } const el = document.getElementById('dm-typing'); if (el) { el.hidden = false; if (S.dm.atBottom) window.scrollTo(0, document.body.scrollHeight); } setTimeout(() => { if (S.dm.typingUntil <= Date.now()) { const e2 = document.getElementById('dm-typing'); if (e2 && !S.dmThread?.typing) e2.hidden = true; } }, 4100); },
    onStatus: (st) => { dmRt = st === 'SUBSCRIBED'; },
  });
}
function afterRenderDM() {
  const inThread = S.route === 'messages' && !!S.params[0] && S.params[0] !== 'requests' && S.params[0] !== 'crews';
  document.body.classList.toggle('dm-on', inThread);
  if (!(S.route === 'messages' && S.dmThread && S.params[0] === S.dmThread.id)) { if (dmSub) stopThreadSub(); return; }
  const v = document.getElementById('view'), r = v.getBoundingClientRect(), foot = document.getElementById('dm-foot');
  document.documentElement.style.setProperty('--dm-l', `${r.left}px`); document.documentElement.style.setProperty('--dm-w', `${r.width}px`);
  if (foot) document.documentElement.style.setProperty('--dm-foot-h', `${foot.offsetHeight}px`);
  const ta = document.getElementById('dm-in'); if (ta) growTa(ta);
  if (S.dm.scrollBottom) { S.dm.scrollBottom = false; requestAnimationFrame(() => window.scrollTo(0, document.body.scrollHeight)); }
}
const growTa = (ta) => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 140)}px`; const f = document.getElementById('dm-foot'); if (f) document.documentElement.style.setProperty('--dm-foot-h', `${f.offsetHeight}px`); };
window.addEventListener('scroll', () => { S.dm.atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 90; }, { passive: true });
// iOS keyboard: keep the composer right above it.
if (window.visualViewport) { const kb = () => document.documentElement.style.setProperty('--kb', `${Math.max(0, window.innerHeight - visualViewport.height - visualViewport.offsetTop)}px`); visualViewport.addEventListener('resize', kb); visualViewport.addEventListener('scroll', kb); }
window.addEventListener('resize', () => { if (document.body.classList.contains('dm-on')) afterRenderDM(); });
async function loadPP() {
  const id = meId();
  const [engagements, entries, credentials, visibility, grants, work] = await Promise.all([KallusAPI.listEngagements(id), KallusAPI.listHourEntries(id), KallusAPI.listCredentials(id), KallusAPI.getVisibility(id), KallusAPI.listShareGrants(id), KallusAPI.listWorkEntries(id)]);
  S.pp = { engagements, entries, credentials, visibility, grants, work };
}
async function loadJobs() {
  if (isEmployer()) {
    const f = S.seekF;
    const [seekers, myJobs] = await Promise.all([KallusAPI.listSeekers({ trade: f.trade, near: S.me, radius: Number(f.radius), minHours: Number(f.minHours), verifiedOnly: f.verifiedOnly, viewerId: meId() }), KallusAPI.listJobs({ employerId: S.me.employerId })]);
    Object.assign(S, { seekers, myJobs });
    for (const id of Object.keys(S.jobApps)) S.jobApps[id] = await KallusAPI.listApplications({ jobId: id });
  } else {
    const f = S.jobF;
    const [jobs, apps, seeker] = await Promise.all([KallusAPI.listJobs({ trade: f.trade, q: f.q, near: S.me, radius: Number(f.radius), minPay: f.minPay }), KallusAPI.listApplications({ workerId: meId() }), KallusAPI.getSeeker(meId())]);
    Object.assign(S, { jobs, apps, seeker }); if (!S.pp) await loadPP();
    if (isHiring()) { S.employers = await KallusAPI.listEmployers().catch(() => S.employers); S.myJobs = await KallusAPI.listJobs({ employerId: S.me.employerId }); for (const id of Object.keys(S.jobApps)) S.jobApps[id] = await KallusAPI.listApplications({ jobId: id }); }
  }
}
async function loadRoute() {
  const [p0] = S.params, r = S.route;
  if (r === 'crew') { const gsP = refreshGS(); const lim = S.feedLimit || 50; const [feed, pymk, nm] = await Promise.all([KallusAPI.listFeed(meId(), { tab: S.feedTab, category: S.feedCat, limit: lim }), PYMK_TABS.includes(S.feedTab) ? KallusAPI.peopleYouMayKnow(meId(), 12).catch(() => []) : Promise.resolve(S.pymk), ['everyone', 'nearby'].includes(S.feedTab) && !isEmployer() ? (loadBeta(), KallusAPI.newMembers(meId(), 10)).catch(() => S.newMembers || []) : Promise.resolve(S.newMembers)]); await gsP; Object.assign(S, { feed, pymk, newMembers: nm }); S.feedHasMore = feed.length >= lim && lim < 100;
    if (S.nearAfter) { S.nearAfter = false; await loadBeta(); const nl = await KallusAPI.peopleNearMe(meId(), S.beta ? 40 : 8).catch(() => []); S.nearYou = nl; S.sheet = { key: 'intro' }; Promise.resolve(KallusAPI.onboardingMark('intro')).catch(() => {}); } }
  else if (r === 'crews' && p0 !== 'new') {
    if (!p0) { Object.assign(S, { crewPage: null, crewPosts: null, crewMiss: null }); return; }   // v81: directory, no single crew to load
    let crewPage, crewPosts;
    try {
      crewPage = await KallusAPI.getCrew(p0, meId());
      crewPosts = S.params[1] === 'edit' ? [] : await KallusAPI.listCrewPosts(crewPage.id, meId());
    } catch (e) {
      // Missing/deleted crew (or a bad link): show "Crew not found" instead of an endless skeleton. Other errors keep the usual toast.
      if (/crew not found/i.test(e?.message || '')) { Object.assign(S, { crewPage: null, crewPosts: null, crewMiss: p0 }); return; }
      throw e;
    }
    Object.assign(S, { crewPage, crewPosts, crewMiss: null });
    if (S.pendingInvite && [crewPage.slug, crewPage.id].includes(S.pendingInvite)) { S.pendingInvite = null; S.sheet = { key: 'crew-invite', id: crewPage.id, fresh: true }; }
  }
  else if (r === 'post') { const [post, comments] = await Promise.all([KallusAPI.getPost(p0, meId()), KallusAPI.listComments({ postId: p0 }, meId())]); Object.assign(S, { post, comments }); if (S.params[1]) S.focusComment = S.params[1]; }
  else if (r === 'connections') { const [connList, pymk] = await Promise.all([KallusAPI.listConnections(meId()), KallusAPI.peopleYouMayKnow(meId(), 18)]); Object.assign(S, { connList, pymk }); S.conns = Object.fromEntries(connList.map((c) => [c.user.id, c.status])); }
  else if (r === 'help') await refreshGS();
  else if (r === 'everyone') { await loadBeta(); S.everyone = isEmployer() ? [] : await KallusAPI.everyoneOnKallus(meId(), 300).catch(() => S.everyone || []); }
  else if (r === 'search') { if (!S.sTowns) S.sTowns = await KallusAPI.peopleTowns(meId()).catch(() => []); await runSearch(); }
  else if (r === 'place') S.place = await KallusAPI.placeSummary(meId(), p0, S.params[1] || '');
  else if (r === 'u') { const [user, userPosts, userWork] = await Promise.all([KallusAPI.getProfile(p0), KallusAPI.listUserPosts(p0, meId()), KallusAPI.listWorkEntries(p0).catch(() => [])]); Object.assign(S, { user, userPosts, userWork }); S.userConn = meId() ? await KallusAPI.connectionState(meId(), p0).catch(() => null) : null; if (meId() && user?.kind === 'worker') S.userCreds = await KallusAPI.profileCredentials(meId(), user.id).catch(() => null); if (meId() && user?.id === meId()) S.userVis = await KallusAPI.getVisibility(meId()).catch(() => null); if (S.params[1] === 'connections' && meId()) S.userConns = await KallusAPI.userConnections(meId(), user.id, { limit: 300 }).catch(() => ({ private: false, total: 0, people: [] })); if (S.openAfter) { S.sheet = S.openAfter; S.openAfter = null; } }
  else if (r === 'compose') { if (!isEmployer()) await loadPP(); }
  else if (r === 'passport') { await loadPP(); S.myConn = await KallusAPI.connectionState(meId(), meId()).catch(() => null); if (S.openAfter) { S.sheet = S.openAfter; S.openAfter = null; } }
  else if (r === 'jobs') await loadJobs();
  else if (r === 'job') { S.jobDetail = await KallusAPI.getJob(p0); if (!isEmployer()) { S.apps = await KallusAPI.listApplications({ workerId: meId() }); if (!S.pp) await loadPP(); } }
  else if (r === 'company') S.myJobs = await KallusAPI.listJobs({ employerId: S.me.employerId });
  else if (r === 'me') { await refreshGS(); S.myConn = await KallusAPI.connectionState(meId(), meId()).catch(() => null); if (!isEmployer()) S.myVis = await KallusAPI.getVisibility(meId()).catch(() => S.myVis || null); if (!isEmployer()) S.seeker = await KallusAPI.getSeeker(meId()); else if (LIVE && S.me?.employerId) S.companyCode = await KallusAPI.getCompanyCode(S.me.employerId); }
  else if (r === 'messages') {
    if (!p0 || p0 === 'requests') S.dmInbox = await KallusAPI.dmInbox(meId());
    else if (p0 === 'crews') S.cgInbox = await KallusAPI.crewChatInbox(meId());
    else if (p0 !== 'ro') {
      const t = await KallusAPI.dmThread(meId(), p0).catch((e) => { S.dmThread = null; S.dmGone = p0; throw e; }); S.dmGone = null; const first = S.dmThread?.id !== t.id; S.dmThread = t; if (first) S.dm.scrollBottom = true;
      if (t.status === 'active' && t.unread) { await KallusAPI.dmMarkRead(meId(), p0).catch(() => {}); S.dmUnread = await KallusAPI.dmUnread(meId()).catch(() => S.dmUnread); }
      startThreadSub(t.id);
    }
  }
  else if (r === 'admin') await loadAdmin();
  else if (r === 'confirm') S.confirm = await KallusAPI.getConfirmRequest(p0);
  else if (r === 'share') S.shared = await KallusAPI.getSharedPassport(p0);
}
/** Save (or clear) the profile photo, then update every avatar of mine in place so half-filled forms keep their text. */
async function saveAvatar(src) {
  const r = await run(() => KallusAPI.setAvatar(meId(), src), src ? 'Photo saved' : 'Photo removed'); if (!r || !S.me) return;
  S.me.avatarUrl = r.avatarUrl || null;
  document.querySelectorAll('[data-av-me]').forEach((n) => { n.classList.toggle('has-img', !!S.me.avatarUrl); n.innerHTML = avIn(S.me.displayName, S.me.avatarUrl); });
  document.querySelectorAll('[data-av-remove]').forEach((b) => (b.hidden = !S.me.avatarUrl));
  if (!S.sheet && S.route !== 'onboard') render();
}
// A photo that fails to load falls back to initials.
document.addEventListener('error', (e) => { const t = e.target; if (t?.tagName === 'IMG' && t.classList.contains('av-img')) { const a = t.parentElement; a?.classList.remove('has-img'); t.replaceWith(document.createTextNode(t.dataset.ini || '')); } }, true);
// Social runtime: connection map, notifications (realtime when signed in, polling otherwise) ---------
let notifUnsub = null, notifTimer = null, notifUser = null;
const workCmLoading = new Set();
function rerenderSheet() { sheetKey = null; render(); }
// credential edit/delete (v25)
function credSheet(c) {
  const v = (k) => esc(c?.[k] ?? ''), rd = c ? Number(c.reminderDays) || 0 : 60;
  return `${sheetHead(c ? 'Edit credential' : 'Add credential')}<form data-form="add-cred" class="stack"${c ? ` data-id="${esc(c.id)}"` : ''}>
      <div class="field"><label for="ac-n">Name</label><input id="ac-n" name="name" class="input" required maxlength="100" placeholder="e.g. MT Journeyman Electrician License" value="${v('name')}"></div>
      <div class="g2"><div class="field"><label for="ac-i">Issuer</label><input id="ac-i" name="issuer" class="input" required maxlength="100" placeholder="MT DLI" value="${v('issuer')}"></div><div class="field"><label for="ac-no">Number (optional)</label><input id="ac-no" name="number" class="input" maxlength="40" value="${v('number')}"></div></div>
      <div class="g2"><div class="field"><label for="ac-is">Issued</label><input id="ac-is" name="issuedOn" type="date" class="input" value="${v('issuedOn')}"></div><div class="field"><label for="ac-ex">Expires (blank = never)</label><input id="ac-ex" name="expiresOn" type="date" class="input" value="${v('expiresOn')}"></div></div>
      <div class="field"><label for="ac-r">Renewal reminder</label><select id="ac-r" name="reminderDays" class="input">${[[0, 'None'], [30, '30 days before'], [60, '60 days before'], [90, '90 days before']].map(([d, l]) => `<option value="${d}" ${rd === d ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label for="ac-f">${c?.fileName ? `Replace file <span class="xs muted">(now: ${esc(c.fileName)})</span>` : 'Photo or PDF of the card'}</label><input id="ac-f" name="file" type="file" accept="image/*,application/pdf" class="input" style="padding-top:9px"></div>
      <button class="btn gold block" type="submit">${c ? 'Save changes' : 'Save credential'}</button>
      <p class="xs muted" style="margin:0">Files are stored privately and are only visible through share links you create.</p></form>`;
}
function toastUndo(msg, onUndo, ms = 6000) {
  const w = toastTarget(), t = document.createElement('div'); t.className = 'toast toast-undo';
  const sp = document.createElement('span'); sp.textContent = msg; const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Undo';
  let done = false; const kill = () => { done = true; t.remove(); };
  b.addEventListener('click', () => { if (done) return; kill(); onUndo(); }); t.append(sp, b); w.appendChild(t); setTimeout(() => { if (!done) kill(); }, ms);
}
// deletes wait out the Undo window (the stored file can't be restored once removed); flushed if the page is hidden
const pendingCredDeletes = new Map();
function commitCredDelete(id) { const p = pendingCredDeletes.get(id); if (!p) return; clearTimeout(p.t); pendingCredDeletes.delete(id); KallusAPI.removeCredential(id, meId()).catch((e) => { toast(e.message || 'Couldn’t delete that credential', true); loadPP().then(render); }); }
window.addEventListener('pagehide', () => { for (const id of [...pendingCredDeletes.keys()]) commitCredDelete(id); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') for (const id of [...pendingCredDeletes.keys()]) commitCredDelete(id); });
// compose passport toggle (v25)
const PP_DEFAULT_CATS = ['work', 'build'];
document.addEventListener('change', (e) => {
  const t = e.target; if (!t.closest?.('form[data-form="create-post"]')) return;
  const tog = document.getElementById('cp-pp'); if (!tog) return;
  if (t === tog) { tog.dataset.touched = '1'; return; }
  if (t.name === 'category' && !tog.dataset.touched) tog.checked = PP_DEFAULT_CATS.includes(t.value);
});
// post photo gestures (v24): single tap = full photo, double tap = like (never unlikes)
const findPost = (id) => [...(S.feed || []), S.post, ...(S.userPosts || []), ...(S.crewPosts || [])].find((x) => x && x.id === id);
function openPhotoFull(a) {
  const mp = a.classList.contains('ph-multi') ? findPost(a.dataset.postPhoto) : null;
  if (mp && phMulti(mp)) { const id = mp.id; openGallery(mp.photos, CAR_POS.get(id) || 0, (i) => { CAR_POS.set(id, i); const t = document.querySelector(`.ph-track[data-car="${CSS.escape(id)}"]`); if (t) t.scrollTo({ left: i * t.clientWidth }); }); return; }
  const img = a.querySelector('img'); if (!img) { go(a.getAttribute('href')); return; }
  const box = document.createElement('div'); box.className = 'lightbox'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Full photo'); box.tabIndex = -1;
  const big = document.createElement('img'); big.src = img.currentSrc || img.src; big.alt = img.alt; box.append(big);
  const x = document.createElement('button'); x.type = 'button'; x.className = 'lb-x'; x.setAttribute('aria-label', 'Close'); x.innerHTML = icon('i-x'); box.append(x);
  const close = () => { box.remove(); document.removeEventListener('keydown', esc_); }; const esc_ = (e) => { if (e.key === 'Escape') close(); };
  box.addEventListener('click', close); document.addEventListener('keydown', esc_); document.body.append(box); box.focus();
}
let photoTap = null;
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[data-post-photo]'); if (!a) return;
  const cn = e.target.closest?.('[data-car-nav]'); if (cn) { e.preventDefault(); e.stopPropagation(); const t = a.querySelector('.ph-track'); if (t) carStep(t, Number(cn.dataset.carNav)); return; }
  e.preventDefault(); e.stopPropagation();
  const id = a.dataset.postPhoto;
  if (photoTap && photoTap.id === id) {   // second tap
    clearTimeout(photoTap.t); photoTap = null;
    const burst = document.createElement('span'); burst.className = 'burst'; burst.innerHTML = icon('i-heart'); a.append(burst); setTimeout(() => burst.remove(), 800);
    const p = findPost(id); if (meId() && p && !p.liked) ACTIONS.like({ id });
    return;
  }
  photoTap = { id, t: setTimeout(() => { photoTap = null; openPhotoFull(a); }, 280) };
}, true);
new MutationObserver(() => { document.querySelectorAll('[data-handle-input]:not([data-hc])').forEach((inp) => { inp.dataset.hc = '1'; checkHandle(inp); if (!S.handleSugg?.length) loadHandleSugg(document.getElementById('ob-n')?.value || S.me?.displayName); }); }).observe(document.body, { childList: true, subtree: true });
async function loadWorkComments(id) {
  if (workCmLoading.has(id)) return; workCmLoading.add(id);
  try { S.workComments[id] = await KallusAPI.listComments({ workEntryId: id }, meId()); } catch (e) { S.workComments[id] = []; console.warn(e); }
  workCmLoading.delete(id); if (S.sheet?.key === 'work') rerenderSheet();
}
async function loadSocial() {
  const me = meId(); if (!me) { S.conns = {}; S.notifs = []; S.blocks = []; return; }
  const [list, notifs, blocks] = await Promise.all([KallusAPI.listConnections(me).catch(() => []), KallusAPI.listNotifications(me).catch(() => []), KallusAPI.listBlocks(me).catch(() => [])]);
  S.conns = Object.fromEntries(list.map((c) => [c.user.id, c.status])); S.notifs = notifs; S.blocks = blocks;
  await loadCoReq();
  if (!isEmployer()) await loadBeta();
  if (S.route === 'connections') S.connList = list;
  startNotifs(me);
}
async function pollNotifs() {
  const me = meId(); if (!me || document.hidden || S.route === 'auth') return;
  const before = notifUnread(), prevConn = JSON.stringify(S.conns);
  try {
    const [notifs, list] = await Promise.all([KallusAPI.listNotifications(me), KallusAPI.listConnections(me)]);
    const fresh = notifs.filter((n) => !n.readAt && !(S.notifs || []).some((o) => o.id === n.id));
    S.notifs = notifs; S.conns = Object.fromEntries(list.map((c) => [c.user.id, c.status]));
    if (fresh.some((n) => n.kind === 'company_confirm') || (S.coReq || []).length) await loadCoReq();
    if (S.route === 'connections') S.connList = list;
    const acc = fresh.find((n) => n.kind === 'connect_accept');
    if (acc) toast(`${notifName(acc)} accepted. You’re connected`);
    else if (fresh.length === 1) toast(notifText(groupNotifs(fresh)[0], true));
    if (notifUnread() !== before || JSON.stringify(S.conns) !== prevConn) { if (S.sheet?.key === 'notifs') rerenderSheet(); else render(); }
  } catch (e) { console.warn('notifs', e); }
}
function startNotifs(me) {
  if (notifUser === me) return; notifUser = me;
  if (notifUnsub) { try { notifUnsub(); } catch {} notifUnsub = null; }
  clearInterval(notifTimer);
  const sub = KallusAPI.subscribeNotifications(me, () => pollNotifs());
  if (typeof sub === 'function') notifUnsub = sub;
  notifTimer = setInterval(pollNotifs, LIVE ? 60000 : 8000);
}
window.addEventListener('focus', () => pollNotifs());
document.addEventListener('visibilitychange', () => { if (!document.hidden) pollNotifs(); });
async function afterConn(id) {
  if (S.route === 'u' && S.user?.id === id) S.userConn = await KallusAPI.connectionState(meId(), id).catch(() => S.userConn);
  if (S.route === 'connections') { const [connList, pymk] = await Promise.all([KallusAPI.listConnections(meId()), KallusAPI.peopleYouMayKnow(meId(), 18)]).catch(() => [S.connList, S.pymk]); Object.assign(S, { connList, pymk }); S.conns = Object.fromEntries((connList || []).map((c) => [c.user.id, c.status])); }
  if (['me', 'passport'].includes(S.route)) S.myConn = await KallusAPI.connectionState(meId(), meId()).catch(() => S.myConn);
  S.notifs = await KallusAPI.listNotifications(meId()).catch(() => S.notifs);
  await refreshGS();
  if (['notifs', 'near-you', 'get-started'].includes(S.sheet?.key)) rerenderSheet(); else render();
}
function markRead(ids) {
  if (!ids.length) return; const now = new Date().toISOString();
  S.notifs = (S.notifs || []).map((n) => (ids.includes(n.id) && !n.readAt ? { ...n, readAt: now } : n));
  if (S.sheet?.key === 'notifs') rerenderSheet(); else render();
  KallusAPI.markNotificationsRead(meId(), ids).catch((e) => console.warn(e));
}
// Search: debounced as you type; stale answers are dropped.
let searchSeq = 0, searchTimer = null;
async function runSearch() {
  const seq = ++searchSeq, s = S.search, me = meId(), opts = { q: s.q.trim(), trade: s.trade, town: s.town, status: s.status || '' };
  try {
    const [people, projects, places, pymk] = await Promise.all([
      KallusAPI.searchPeople(me, { ...opts, limit: 30 }), s.status ? Promise.resolve([]) : KallusAPI.searchProjects(me, { ...opts, limit: 30 }),
      s.trade || s.status ? Promise.resolve([]) : KallusAPI.searchPlaces(me, s.town || opts.q, 12),
      searchIdle() && !S.pymk ? KallusAPI.peopleYouMayKnow(me, 12).catch(() => []) : Promise.resolve(S.pymk)]);
    if (seq !== searchSeq) return;
    S.sr = { people, projects, places }; S.pymk = pymk;
  } catch (e) { if (seq === searchSeq) { toast(e.message, true); S.sr = S.sr || { people: [], projects: [], places: [] }; } }
  if (S.route === 'search') render();
}
document.addEventListener('input', (e) => { if (e.target.id !== 'sq') return; S.search.q = e.target.value; clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 260); });
async function refresh({ base = true } = {}) {
  try { if (base) await loadBase(); if (S.route !== 'auth' && S.route !== 'onboard' && S.route !== 'consent') await loadRoute(); S.error = null; } catch (e) { console.warn(e); toast(e.message, true); }
  render();
}

// 19. router -----------------------------------------------------------------------------------
// Where to go after sign-in (a shared post or crew link, or a foreman confirm page). Kept for 30 min.
const NEXT_KEY = 'kallus.next';
const rememberNext = (h) => { try { if (h && !/^#\/?(auth|onboard)?$/.test(h)) localStorage.setItem(NEXT_KEY, JSON.stringify({ h, t: Date.now() })); } catch {} };
const takeNext = () => { try { const v = JSON.parse(localStorage.getItem(NEXT_KEY) || 'null'); localStorage.removeItem(NEXT_KEY); return v && Date.now() - v.t < 30 * 6e4 && /^#\/[a-z]/.test(v.h) ? v.h : null; } catch { return null; } };
// Signed-out visitor holding a crew invite link: show which crew they're joining on the auth screen.
function loadInvite() {
  let h = null; try { h = JSON.parse(localStorage.getItem(NEXT_KEY) || 'null')?.h; } catch {}
  const m = /^#\/crews\/([^/?]+)/.exec(h || ''); const key = m && decodeURIComponent(m[1]);
  if (!key || key === 'new') { S.invite = null; return; }
  if (S.invite?.key === key) return;
  KallusAPI.crewPreview(key).then((c) => { if (c && c.name) { const first = !S.invite; S.invite = { ...c, key }; if (first && !S.authMsg) S.authTab = 'signup'; if (S.route === 'auth') render(); } }).catch(() => {});
}
async function route() {
  const [hashPath, hashQs = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const parts = hashPath.split('/').filter(Boolean).map(decodeURIComponent);
  S.hashQuery = new URLSearchParams(hashQs);
  let r = parts[0] || 'crew';
  if (r === 'proof' || r === 'vibe') r = 'crew';   // Proof (was Vibe): #/proof is the feed; #/vibe and #/crew still open it
  const landingPreview = parts[0] === 'landing';   // v95: #/landing shows the flagship landing page in any state (signed in, signed out, demo) without touching the session
  if (!VIEWS[r]) r = 'crew';
  if (LIVE) {   // auth gate: public token pages stay open; everything else needs a session + finished onboarding
    const pub = ['confirm', 'share', 'help', 'schools'];
    if (!S.session) { if (!pub.includes(r)) { if (r !== 'auth' && parts.length && parts[0] !== 'crew' && parts[0] !== 'proof' && parts[0] !== 'vibe' && parts[0] !== 'landing') rememberNext(location.hash); r = 'auth'; loadInvite();
      // v91: plain / (no deep link, not #/auth) shows the flagship landing page; #/auth and every remembered deep link keep the sign-in / invite screen.
      if ((!parts.length && !/^#\/?auth/.test(location.hash || '')) || parts[0] === 'how' || parts[0] === 'who' || parts[0] === 'showcase' || parts[0] === 'passport') r = 'landing'; } }   // v94: in-page landing anchors #showcase / #passport
    else {
      if (!S.me) { try { await loadBase(); } catch (e) { console.warn(e); } }
      if (S.me && S.consentOk === undefined) S.consentOk = await hasConsent();   // true / false; undefined (check failed) lets this visit through and re-checks next time
      const incomplete = S.me && (!S.me.onboardedAt || (S.me.kind === 'employer' && !S.me.employerId));
      if (S.me && S.consentOk === false && !pub.includes(r)) r = 'consent';   // one-time screen: existing users (and any sign-up without a record) confirm 16+ and the Terms first
      else if (r === 'consent') r = incomplete ? 'onboard' : 'crew';
      else if (incomplete && !pub.includes(r)) r = 'onboard';
      else if (!incomplete && (r === 'auth' || r === 'onboard')) { const nx = takeNext(); if (nx) { location.replace(nx); return; } r = 'crew'; }
    }
  }
  if (landingPreview) r = 'landing';   // v95: after the auth gate, so a signed-in or demo visitor sees the landing preview instead of being sent to Proof / sign-in
  if (r === 'u' && String(parts[1] || '').startsWith('@') && (!LIVE || S.session)) {   // #/u/@username (from kallus.app/@username)
    const id = await KallusAPI.profileByHandle(parts[1]).catch(() => null);
    if (id) { location.replace(`#/u/${encodeURIComponent(id)}${parts[2] === 'connections' ? '/connections' : ''}`); return; }
    toast(`No one on Kallus is ${parts[1]}`, true); r = 'search';
  }
  if (r === 'messages' && parts[1] === 'to' && parts[2] && meId()) {   // #/messages/to/<userId>: find or start the conversation
    const id = await KallusAPI.dmOpen(meId(), parts[2]).catch((e) => { toast(e.message || 'Can’t message this person', true); return null; });
    if (id) { if (S.dmPrefill?.userId === parts[2]) S.dmPrefill = { ...S.dmPrefill, convId: id }; location.replace(`#/messages/${encodeURIComponent(id)}`); return; }
    if (S.route) { history.back(); return; }
  }
  if (r === 'admin' && !(LIVE && S.isAdmin)) { location.replace('#/proof'); return; }   // admins only (server re-checks in admin_stats)
  if (r === 'company' && !isEmployer()) r = 'passport';
  if (r === 'passport' && isEmployer()) r = 'company';
  if (r === 'compose' && S.route !== 'compose') { if (S.compose.crewBtn) S.compose.crewBtn = false; else S.compose.crewId = null; }
  S.route = r; S.params = parts.slice(1); trackHit(r);
  if (r === 'messages' && S.dmThread?.id !== parts[1]) { const pre = S.dmPrefill?.convId && S.dmPrefill.convId === parts[1] ? S.dmPrefill.text || '' : ''; if (pre) S.dmPrefill = null; S.dmThread = null; S.dmGone = null; S.dm = { ...S.dm, draft: pre, photo: null, warned: null, typingUntil: 0, busy: false, err: null, pick: (S.dm.pick || 0) + 1 }; }
  if (r === 'post') { S.post = null; S.comments = null; S.replyTo = null; } if (r === 'u') S.userConn = null; if (r === 'place') S.place = null; if (r === 'u') { S.user = null; S.userPosts = null; S.userWork = null; S.userCreds = null; S.userConns = null; S.userVis = null; } if (r === 'confirm') { S.confirm = null; S.confirmDispute = false; } if (r === 'share') S.shared = null; if (r === 'job') S.jobDetail = null; if (r === 'crews' && ![S.crewPage?.id, S.crewPage?.slug].includes(parts[1])) { S.crewPage = null; S.crewPosts = null; } if (r === 'crews') S.crewDraft = null;
  if (S.sheet) S.sheet = null;
  render(); window.scrollTo(0, 0);
  await refresh();
  if (LIVE) maybePromptHandle();
}
const go = (h) => { if (location.hash === h) route(); else location.hash = h; };

// 20. events -----------------------------------------------------------------------------------
async function run(fn, ok) {
  try { const out = await fn(); if (ok) toast(typeof ok === "function" ? ok(out) : ok); return out ?? true; } catch (e) { toast((e && (e.code === 'PT429' || e.status === 429)) || /^Too many requests/.test(e?.message || '') ? 'Slow down a moment. Try again in a few minutes.' : (e.message || 'Something went wrong'), true); return undefined; }
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); } catch { const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch {} ta.remove(); }
  toast('Copied');
}
let evidencePhoto = null, qTimer = null;
const ACTIONS = {
  'dm-tab': (d) => go(d.tab === 'requests' ? '#/messages/requests' : d.tab === 'crews' ? '#/messages/crews' : '#/messages'),
  'cg-mute': async (d) => { const t = S.dmThread; if (!t || t.kind !== 'crew') return; const on = d.mute === '1';
    if (await run(() => KallusAPI.crewChatMute(meId(), t.crew.id, on), on ? 'Chat muted. It won’t add to your badge.' : 'Chat unmuted')) { S.sheet = null; await refreshThread({ markRead: false }); pollDM(); } },
  'cg-mute-member': async (d) => { const t = S.dmThread; if (!t || t.kind !== 'crew') return; const on = d.mute === '1';
    if (await run(() => KallusAPI.crewChatMuteMember(meId(), t.crew.id, d.id, on), on ? `${d.name || 'Member'} can’t send in this chat now` : `${d.name || 'Member'} can send again`)) { S.sheet = null; await refreshThread({ markRead: false }); } },
  'dm-menu': () => setState((s) => { s.sheet = { key: 'dm-menu' }; }),
  'dm-msg': (d) => setState((s) => { s.sheet = { key: 'dm-msg', id: d.id }; }),
  'dm-photo': (d) => setState((s) => { s.sheet = { key: 'dm-photo', id: d.id }; }),
  'dm-clear-photo': () => { S.dm.photo = null; render(); },
  'dm-accept': async () => { const t = S.dmThread; if (!t) return; if (await run(() => KallusAPI.dmRespond(meId(), t.id, true), 'Accepted. You can reply now.')) { await refreshThread(); pollDM(); } },
  'dm-decline': async () => { const t = S.dmThread; if (!t) return; if (await run(() => KallusAPI.dmRespond(meId(), t.id, false), 'Declined. They aren’t told.')) { S.dmUnread = await KallusAPI.dmUnread(meId()).catch(() => S.dmUnread); go('#/messages/requests'); } },
  'dm-delete': async (d) => { const ok = await run(() => KallusAPI.dmDelete(meId(), d.id, S.dmThread?.kind), 'Message deleted'); S.sheet = null; if (ok) await refreshThread(); else render(); },
  'pick-handle': (d) => { const inp = document.querySelector('[data-handle-input]'); if (!inp) return; inp.value = d.v; checkHandle(inp); inp.focus(); },
  'keep-handle': async () => { const r = await run(() => KallusAPI.setHandle(meId(), S.me.handle), (x) => `Keeping @${x}`); if (r) { S.sheet = null; S.me = await KallusAPI.getProfile(meId()); render(); } },
  // ---- social layer actions (connections, notifications, comments, block/report) ----
  'conn-add': async (d) => {
    const r = await run(() => KallusAPI.connect(meId(), d.id)); if (r === undefined) return;
    S.conns = { ...S.conns, [d.id]: r === 'connected' ? 'connected' : 'outgoing' };
    toast(r === 'connected' ? `You and ${d.name || 'them'} are connected` : `Request sent to ${d.name || 'them'}`);
    await afterConn(d.id);
  },
  'conn-cancel': async (d) => { const r = await run(() => KallusAPI.removeConnection(meId(), d.id), 'Request canceled'); if (r === undefined) return; S.conns = { ...S.conns, [d.id]: 'none' }; S.sheet = null; await afterConn(d.id); },
  'conn-accept': async (d) => { const r = await run(() => KallusAPI.respondConnection(meId(), d.id, true), `You and ${d.name || 'them'} are connected`); if (r === undefined) return; S.conns = { ...S.conns, [d.id]: 'connected' }; await afterConn(d.id); },
  'conn-decline': async (d) => { const r = await run(() => KallusAPI.respondConnection(meId(), d.id, false), 'Request declined. They won’t be told'); if (r === undefined) return; S.conns = { ...S.conns, [d.id]: 'none' }; await afterConn(d.id); },
  'conn-menu': (d) => setState((s) => { s.sheet = { key: 'conn-menu', id: d.id, name: d.name }; }),
  'conn-remove': async (d) => { const r = await run(() => KallusAPI.removeConnection(meId(), d.id), `Removed ${d.name || 'connection'}`); if (r === undefined) return; S.conns = { ...S.conns, [d.id]: 'none' }; S.sheet = null; await afterConn(d.id); },
  'pymk-hide': (d) => { try { localStorage.setItem(PYMK_HIDE, JSON.stringify([...new Set([...pymkHidden(), d.id])].slice(-200))); } catch {} render(); },
  'user-menu': (d) => setState((s) => { s.sheet = { key: 'user-menu', id: d.id, name: d.name }; }),
  'open-sheet-x': (d) => { sheetKey = null; setState((s) => { s.sheet = { key: d.sheet, id: d.id || null, name: d.name || '' }; }); },
  'block-user': (d) => { sheetKey = null; setState((s) => { s.sheet = { key: 'block-confirm', id: d.id, name: d.name }; }); },
  'block-do': async (d) => {
    const r = await run(() => KallusAPI.blockUser(meId(), d.id, true), `Blocked ${d.name || ''}`.trim()); if (r === undefined) return;
    S.blocks = [...new Set([...(S.blocks || []), d.id])]; S.conns = { ...S.conns, [d.id]: 'none' }; S.sheet = null;
    if (S.route === 'post' && (S.post?.author?.id === d.id)) go('#/proof'); else await refresh();
  },
  'unblock-user': async (d) => { const r = await run(() => KallusAPI.blockUser(meId(), d.id, false), `Unblocked ${d.name || ''}`.trim()); if (r === undefined) return; S.blocks = (S.blocks || []).filter((x) => x !== d.id); await refresh(); },
  'open-notifs': () => { sheetKey = null; setState((s) => { s.sheet = { key: 'notifs' }; }); pollNotifs(); },
  'notif-open': async (d) => {
    const ids = (d.ids || '').split(',').filter(Boolean), n = (S.notifs || []).find((x) => x.id === ids[0]); if (!n) return;
    markRead(ids);
    if (n.kind === 'company_confirm') { setState((s) => { s.sheet = { key: 'co-reqs' }; }); return; }
    const to = notifTarget(n); S.sheet = null;
    if (n.workEntryId && !n.postId) S.openAfter = { key: 'work', id: n.workEntryId, src: 'pp' };
    if (to) go(to); else render();
  },
  'notif-read': (d) => { markRead((d.ids || '').split(',').filter(Boolean)); },
  'notifs-all-read': async () => { const now = new Date().toISOString(); S.notifs = (S.notifs || []).map((n) => ({ ...n, readAt: n.readAt || now })); rerenderSheet(); await run(() => KallusAPI.markNotificationsRead(meId(), null)); },
  'comment-reply': (d) => { S.replyTo = { id: d.id, name: d.name }; if (S.sheet) rerenderSheet(); else render(); const el = document.getElementById('cm-in'); if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); } },
  'reply-cancel': () => { S.replyTo = null; if (S.sheet) rerenderSheet(); else render(); },
  'comment-like': async (d) => {
    const flip = (c) => (c.id === d.id ? { ...c, liked: !c.liked, likeCount: c.likeCount + (c.liked ? -1 : 1) } : c);
    const inSheet = S.sheet?.key === 'work';
    if (inSheet) { const w = S.sheet.id; S.workComments = { ...S.workComments, [w]: (S.workComments[w] || []).map(flip) }; rerenderSheet(); } else { S.comments = (S.comments || []).map(flip); render(); }
    const r = await run(() => KallusAPI.toggleCommentLike(d.id, meId()));
    if (r === undefined) { if (inSheet) { const w = S.sheet?.id; if (w) { S.workComments[w] = (S.workComments[w] || []).map(flip); rerenderSheet(); } } else { S.comments = (S.comments || []).map(flip); render(); } }
  },
  'comment-delete': async (d) => {
    const r = await run(() => KallusAPI.deleteComment(d.id, meId()), 'Comment deleted'); if (r === undefined) return;
    if (S.sheet?.key === 'work') { const w = S.sheet.id; delete S.workComments[w]; rerenderSheet(); } else refresh({ base: false });
  },
  // ---- search ----
  'search-tab': (d) => { S.search.tab = d.tab; render(); window.scrollTo(0, 0); },
  'search-trade': (d) => { S.search.trade = d.v || ''; runSearch(); },
  'search-town': (d) => { S.search.town = d.v || ''; runSearch(); },
  'search-status': (d) => { S.search.status = S.search.status === d.v ? '' : d.v || ''; if (S.search.status && !['all', 'people'].includes(S.search.tab)) S.search.tab = 'people'; runSearch(); },
  'toggle-hiring': async (d, el) => { const on = !!el?.checked; const f = el?.closest('form'); const biz = f?.querySelector('[name="businessName"]')?.value?.trim() || '';
    const r = await run(() => KallusAPI.setHiring(meId(), on, biz), on ? 'Hiring is on. Post jobs from Jobs.' : 'Hiring is off. Your open listings were closed.');
    if (!r) { if (el) el.checked = !on; return; } S.me = await KallusAPI.getProfile(meId()); S.myJobs = null; if (on) S.jobTab.worker = 'post'; render(); },
  'search-clear': () => { S.search.q = ''; runSearch(); document.getElementById('sq')?.focus(); },
  'open-project': (d) => { S.openAfter = { key: 'work', id: d.id, src: 'user' }; go(`#/u/${d.user}`); },
  'open-invite': () => { sheetKey = null; setState((s) => { s.sheet = { key: 'invite' }; }); },
  'share-invite': async (d) => { try { await navigator.share({ title: 'Join me on Kallus', text: 'Kallus is where the trades connect. Build your Passport from photos of your finished work.', url: d.url }); } catch { /* dismissed */ } },

  back: () => (history.length > 1 ? history.back() : go('#/proof')),
  'toggle-role': () => switchRole(isEmployer() ? 'worker' : 'employer'),
  'set-role': (d) => switchRole(d.role),
  'close-sheet': () => closeSheet(),
  'close-sheet-nav': () => { S.sheet = null; },
  'open-work': (d) => setState((s) => { s.sheet = { key: 'work', id: d.id, src: d.src }; }),
  'pp-view': (d) => setState((s) => { s.ppView = d.v; }),
  'remove-avatar': async () => { if (!confirm('Remove your profile photo? Your initials will show instead.')) return; await saveAvatar(null); },
  'remove-work-photo': (d) => { workDraft.photos.splice(Number(d.i), 1); updateWorkPhotos(); },
  'pick-work-scene': (d) => { const i = workDraft.photos.findIndex((p) => p.scene === d.scene); if (i >= 0) workDraft.photos.splice(i, 1); else if (workDraft.photos.length < 6) workDraft.photos.push({ type: 'scene', scene: d.scene }); updateWorkPhotos(); },
  'delete-work': async (d) => { if (!confirm('Delete this work entry from your Passport?')) return; if (await run(() => KallusAPI.deleteWorkEntry(d.id, meId()), 'Work entry deleted')) { S.sheet = null; await refresh(); } },
  'ww-edit': (d) => { S.wwEdit = d.id; rerenderSheet(); setTimeout(() => document.getElementById('ww-co')?.focus(), 30); },
  'ww-cancel': () => { S.wwEdit = null; rerenderSheet(); },
  'ww-remove': async (d) => { if (await run(() => KallusAPI.setWorkCompany(d.id, meId(), { name: null }), 'Company removed from this job')) { S.wwEdit = null; await refresh({ base: false }); if (S.sheet) setState((s) => { s.sheet = { ...s.sheet, v: Date.now() }; }); } },
  'co-pick': (d) => { const p = d.p, i = document.getElementById(`${p}-co`), h = document.getElementById(`${p}-coid`); if (i) i.value = d.name; if (h) h.value = d.id; coSugg(p, []); coHint(p, 'picked'); },
  'co-confirm': (d) => coAnswer(d.id, true),
  'co-decline': (d) => coAnswer(d.id, false),
  'vouch-work': async (d) => { if (await run(() => KallusAPI.vouchWorkEntry(d.id, meId(), { withdraw: d.withdraw === '1' }), d.withdraw === '1' ? 'Vouch removed' : 'Vouched')) { await refresh({ base: false }); if (S.sheet) setState((s) => { s.sheet = { ...s.sheet, v: Date.now() }; }); } },
  'open-sheet': (d) => { if (d.sheet === 'log-hours') evidencePhoto = null; if (d.sheet === 'add-work') workDraft = { photos: [] }; setState((s) => { s.sheet = { key: d.sheet, id: d.id || null }; }); },
  'feed-tab': (d) => { S.feedTab = d.tab; S.feed = null; S.feedShow = 6; S.feedLimit = 50; refresh({ base: false }); },
  'pp-nudge-x': () => { localStorage.setItem('kallus.ppNudge.' + meId(), '1'); render(); },
  'cp-crop': (d) => { S.compose.crop = d.v; const p = document.getElementById('cp-preview'); if (p) p.className = `cp2-prev crop-${d.v}`; document.querySelectorAll('[data-action="cp-crop"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === d.v))); },
  'pp-share': () => { S.ppShareOpen = true; render(); setTimeout(() => document.getElementById('share-sec')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30); },
  'cap-more': (d) => { S.capOpen = S.capOpen || new Set(); S.capOpen.add(d.id); render(); },
  'tag-search': (d) => { S.search = { ...(S.search || {}), q: d.v, tab: 'all' }; go('#/search'); setTimeout(() => runSearch?.(), 60); },
  'focus-comment': () => { const el = document.querySelector('#view #cm-in'); if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); } },
  'open-comments': async (d) => { S.replyTo = null; S.comments = null; setState((s2) => { s2.sheet = { key: 'comments', id: d.id }; }); const list = await KallusAPI.listComments(d.id, meId()).catch((e) => { toast(e.message, true); return []; }); if (S.sheet?.key === 'comments' && S.sheet.id === d.id) { S.comments = list; rerenderSheet(); } },
  'feed-cat': (d) => { S.feedCat = d.cat; refresh({ base: false }); },
  follow: async (d) => {
    const on = isFollowing(d.type, d.id);
    S.follows = on ? S.follows.filter((f) => !(f.targetType === d.type && f.targetId === d.id)) : [...S.follows, { targetType: d.type, targetId: d.id }]; render();
    await run(() => (on ? KallusAPI.unfollow(meId(), d.type, d.id) : KallusAPI.follow(meId(), d.type, d.id)));
    await refresh();
  },
  like: async (d) => {
    for (const p of [...new Set([...(S.feed || []), S.post, ...(S.userPosts || [])].filter(Boolean))]) if (p.id === d.id) { p.liked = !p.liked; p.likeCount += p.liked ? 1 : -1; }
    render(); await run(() => KallusAPI.toggleLike(d.id, meId()));
  },
  'post-menu': (d) => setState((s) => { s.sheet = { key: 'post-menu', id: d.id }; }),
  'cred-menu': (d) => setState((s) => { s.sheet = { key: 'cred-menu', id: d.id }; }),
  'cred-delete': (d) => {
    const list = S.pp?.credentials || [], i = list.findIndex((x) => x.id === d.id); if (i < 0) return closeSheet();
    const [c] = list.splice(i, 1); S.sheet = null; render();
    pendingCredDeletes.set(c.id, { t: setTimeout(() => commitCredDelete(c.id), 6000) });
    toastUndo(`Deleted ${c.name}`, () => { const p = pendingCredDeletes.get(c.id); if (p) { clearTimeout(p.t); pendingCredDeletes.delete(c.id); } S.pp.credentials.splice(Math.min(i, S.pp.credentials.length), 0, c); render(); });
  },
  'share-post': async (d) => { const url = `${CONFIG.publicBase}/post/${d.id}`; if (navigator.share) { try { await navigator.share({ title: 'Kallus', text: 'Check out this post on Kallus', url }); } catch { /* dismissed */ } } else copyText(url); },
  'delete-post': async (d) => { await run(() => KallusAPI.deletePost(d.id, meId()), 'Post deleted'); S.sheet = null; if (S.route === 'post') go('#/proof'); else refresh(); },
  copy: (d) => copyText(d.text),
  'pick-scene': (d) => { S.compose.photos = []; S.compose.photo = { type: 'scene', scene: d.scene }; updateComposePreview(); aiFill(); },
  'clear-photo': () => { S.compose.photos = []; S.compose.photo = null; updateComposePreview(); },
  'cp-photo-mv': (d) => { const a = [...(S.compose.photos || [])], i = Number(d.i), j = i + Number(d.d); if (!a[i] || !a[j]) return; [a[i], a[j]] = [a[j], a[i]]; composeSetPhotos(a); updateComposePreview(); },
  'cp-photo-rm': (d) => { const a = [...(S.compose.photos || [])]; a.splice(Number(d.i), 1); composeSetPhotos(a); updateComposePreview(); },
  resend: async (d) => { const e = await run(() => KallusAPI.resendConfirm(d.id, meId())); if (e) { await refresh(); setState((s) => { s.sheet = { key: 'link', token: e.token, hours: e.hours, workDate: e.workDate, foreman: e.foremanName, contact: e.foremanContact || '' }; }); } },
  revoke: async (d) => { await run(() => KallusAPI.revokeShareGrant(d.id, meId()), 'Link revoked. It stops working right away.'); refresh(); },
  print: () => exportPassportPdf(),
  export: () => download(`kallus-passport-${S.me.handle}.json`, JSON.stringify({ exportedAt: new Date().toISOString(), profile: S.me, ...S.pp }, null, 2)),
  'job-tab': (d) => { S.jobTab[isEmployer() ? 'employer' : 'worker'] = d.tab; render(); },
  'goto-jobtab': (d) => { S.jobTab.employer = d.tab; go('#/jobs'); },
  'toggle-apps': async (d) => { if (S.jobApps[d.id]) delete S.jobApps[d.id]; else S.jobApps[d.id] = await KallusAPI.listApplications({ jobId: d.id }); render(); },
  'close-job': async (d) => { await run(() => KallusAPI.closeJob(d.id, meId()), (j) => (j.status === 'open' ? 'Listing reopened' : 'Listing closed')); refresh(); },
  'reach-respond': async (d) => { await run(() => KallusAPI.respondReachOut(d.id, meId(), d.status), d.status === 'interested' ? 'Sent. They’ll get your contact info.' : 'Declined'); refresh(); },
  'crew-join': async (d) => {
    const on = inCrew(d.id);
    if (S.me) S.me.crews = on ? (S.me.crews || []).filter((c) => c?.id !== d.id) : [...(S.me.crews || []), S.crews.find((c) => c.id === d.id) || { id: d.id }];
    if (S.crewPage?.id === d.id) { S.crewPage.isMember = !on; S.crewPage.memberCount += on ? -1 : 1; }
    render();
    await run(() => (on ? KallusAPI.leaveCrew(d.id, meId()) : KallusAPI.joinCrew(d.id, meId())), on ? 'Left the crew' : 'Joined. Their posts now show in your Following feed.');
    await refresh();
  },
  'crews-clear': () => { S.crewsQ = ''; const i = document.getElementById('cl-q'); if (i) { i.value = ''; i.focus(); } crewsDirRefresh(); },
  'crew-role': async (d) => {
    const c = S.crewPage; if (!c) return;
    const makeLeader = d.role === 'leader', name = d.name || 'This member';
    const ok = await run(() => KallusAPI.setCrewMemberRole(c.id, meId(), d.id, makeLeader ? 'leader' : 'member'), makeLeader ? `${name} is now a leader` : `Removed ${name} as leader`);
    if (ok) { await refresh(); S.sheet = { key: 'crew-members', id: c.id }; sheetKey = null; render(); }
  },
  'crew-remove': async (d) => { const c = S.crewPage; if (!c) return; const ok = await run(() => KallusAPI.removeCrewMember(c.id, meId(), d.id), 'Removed from the crew'); if (ok) { S.sheet = null; await refresh(); } },
  'crew-delete': async (d) => { const ok = await run(() => KallusAPI.deleteCrew(d.id, meId()), 'Crew deleted'); if (ok) { S.sheet = null; S.crewPage = null; go('#/proof'); } },
  'share-crew': async (d) => { try { await navigator.share({ title: `${d.title} on Kallus`, text: `Join ${d.title} on Kallus`, url: d.url }); } catch { /* dismissed */ } },
  'compose-crew': (d) => { S.compose.crewId = d.id; S.compose.crewBtn = true; go('#/compose'); },
  'auth-next': () => { rememberNext(location.hash); S.authTab = 'signin'; go('#/auth'); },
  'confirm-dispute': (d) => setState((s) => { s.confirmDispute = d.on === '1'; }),
  install: async () => { const e = S.installEvt; if (!e) return; e.prompt(); await e.userChoice.catch(() => {}); S.installEvt = null; render(); },
  'auth-tab': (d) => setState((s) => { s.authTab = d.tab; s.authMsg = null; }),
  'try-demo': () => { localStorage.setItem(DEMO_KEY, 'demo'); location.hash = '#/proof'; location.reload(); },
  'exit-demo': () => { localStorage.removeItem(DEMO_KEY); location.hash = '#/auth'; location.reload(); },
  'sign-out': async () => { await KallusAPI.signOut(); },
  'magic-link': async () => {
    const email = document.getElementById('si-email')?.value.trim();
    if (!email) return setState((s) => { s.authMsg = { err: true, text: 'Enter your email first.' }; });
    try { await KallusAPI.sendMagicLink(email); setState((s) => { s.authMsg = { text: `Check ${email} for a sign-in link.` }; }); }
    catch (e) { setState((s) => { s.authMsg = { err: true, text: authErr(e) }; }); }
  },
  'forgot-pw': async () => {
    const email = document.getElementById('si-email')?.value.trim();
    if (!email) return setState((s) => { s.authMsg = { err: true, text: 'Enter your email above, then tap Forgot password.' }; });
    try { await KallusAPI.sendReset(email); setState((s) => { s.authMsg = { text: `If ${email} has a Kallus account, we sent a link to reset your password.` }; }); }
    catch (e) { setState((s) => { s.authMsg = { err: true, text: authErr(e) }; }); }
  },
  'open-doc': async (d) => { const w = window.open('', '_blank'); try { const url = await KallusAPI.docUrl(d.path); if (w) w.location = url; else location.href = url; } catch (e) { w?.close(); toast(e.message, true); } },
  reset: async () => { KallusAPI.reset(); S.jobApps = {}; S.lastLink = null; toast('Demo data reset'); refresh(); },
};
async function switchRole(role) {
  if (role === S.role) return;
  S.role = role; try { localStorage.setItem('kallus.mvp1.role', role); } catch {}
  Object.assign(S, { conns: {}, connList: null, pymk: null, notifs: [], blocks: [], myConn: null, sr: null, sTowns: null, place: null, me: null, feed: null, pp: null, jobs: null, apps: null, seeker: null, reach: null, seekers: null, myJobs: null, jobApps: {}, lastLink: null });
  toast(role === 'employer' ? 'Now viewing as Tess · Bridger Builders' : 'Now viewing as Cody · Electrician');
  const h = S.route === 'passport' ? '#/company' : S.route === 'company' ? '#/passport' : BARE.includes(S.route) ? '#/proof' : location.hash || '#/proof';
  go(h);
}
function updateComposePreview() {   // cleanup (v28): re-render compose, keep typed values
  const f = document.querySelector('form[data-form="create-post"]'); if (!f) return;
  if ((S.compose.photo?.src || S.compose.photo?.scene) !== S.compose._src) { S.compose.crop = 'orig'; S.compose._src = S.compose.photo?.src || S.compose.photo?.scene; }
  const keep = [...f.elements].filter((e) => e.name || e.id).map((e) => ({ k: e.id || e.name, type: e.type, v: e.value, on: e.checked, t: e.dataset.touched }));
  const open = f.querySelector('details')?.open;
  render();
  const g = document.querySelector('form[data-form="create-post"]'); if (!g) return;
  for (const x of keep) {
    if (x.type === 'radio') { if (x.on) { const r = g.querySelector(`input[type=radio][value="${CSS.escape(x.v)}"]`); if (r) r.checked = true; } continue; }
    const el = g.querySelector('#' + CSS.escape(x.k)) || g.elements[x.k]; if (!el || el.type === 'file' || !el.tagName) continue;
    if (x.type === 'checkbox') { el.checked = x.on; if (x.t) el.dataset.touched = x.t; } else if ('value' in el) el.value = x.v;
  }
  if (open) { const d = g.querySelector('details'); if (d) d.open = true; }
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]'); if (!el) return;
  const a = el.dataset.action;
  if (['pick-photo', 'add-photos', 'pick-avatar', 'pick-work-photos', 'pick-evidence', 'toggle-vis', 'toggle-pvis', 'toggle-hiring', 'job-filter', 'seek-filter', 'ob-kind'].includes(a)) return; // handled on change
  if (el.tagName === 'A' && a !== 'close-sheet-nav') e.preventDefault();
  const fn = ACTIONS[a]; if (fn) fn({ ...el.dataset });
  if ((a === 'copy' || a === 'sch-copy') && el.tagName === 'BUTTON') flashCopied(el);
});
document.getElementById('sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); }); // backdrop tap
document.getElementById('sheet').addEventListener('cancel', (e) => { e.preventDefault(); closeSheet(); });
document.getElementById('sheet').addEventListener('close', () => releaseSheetToasts());
document.addEventListener('change', async (e) => {
  if (e.target.dataset?.action === 'dm-pick-photo' && e.target.files?.[0]) {
    const file = e.target.files[0], tok = (S.dm.pick = (S.dm.pick || 0) + 1); S.dm.busy = true; S.dm.err = null; render();
    let src = null, msg = '';
    try { src = await readPhoto(file, 1280); } catch (err) { msg = err.message || 'Could not read that image'; }
    try { e.target.value = ''; } catch {}
    if (S.dm.pick !== tok) return; // moved to another chat meanwhile
    S.dm.busy = false; if (src) { S.dm.photo = src; S.dm.scrollBottom = true; } else { S.dm.err = msg; toast(msg, true); }
    render(); return;
  }
  if (e.target.dataset?.place) { splitPlaceInput(e.target); return; }
  const el = e.target, a = el.dataset?.action; if (!a) return;
  if (a === 'pick-photo' && el.files.length === 1 && isClipFile(el.files[0])) { const f = el.files[0]; el.value = ''; pickClip(f); }
  else if ((a === 'pick-photo' || a === 'add-photos') && el.files[0]) { const fl = [...el.files]; el.value = ''; await addComposePhotos(fl, a === 'add-photos'); }
  else if (a === 'pick-avatar' && el.files[0]) { const src = await run(() => cropSquare(el.files[0], LIVE ? 640 : 320)); el.value = ''; if (src) await saveAvatar(src); }
  else if (a === 'pick-work-photos' && el.files.length) { for (const file of [...el.files]) { if (workDraft.photos.length >= 6) { toast('Up to 6 photos per entry', true); break; } const src = await run(() => readPhoto(file, LIVE ? 1600 : 900)); if (src) workDraft.photos.push({ type: 'upload', src, alt: 'Work photo' }); } el.value = ''; updateWorkPhotos(); }
  else if (a === 'pick-evidence' && el.files[0]) { const src = await run(() => readPhoto(el.files[0], 800)); if (src) { evidencePhoto = { type: 'upload', src, alt: 'Jobsite photo' }; document.getElementById('lh-ph-l').textContent = `Photo added · ${el.files[0].name}`; } }
  else if (a === 'ob-kind') { document.querySelectorAll('.ob-worker').forEach((x) => (x.hidden = el.value !== 'worker')); document.querySelectorAll('.ob-employer').forEach((x) => (x.hidden = el.value !== 'employer')); const t = document.getElementById('ob-ti'); if (t) t.placeholder = el.value === 'worker' ? 'Journeyman Electrician' : 'Hiring Manager'; }
  else if (a === 'toggle-hiring') await ACTIONS['toggle-hiring']({ ...el.dataset }, el);
  else if (a === 'toggle-pvis') { const v = await run(() => KallusAPI.updateVisibility(meId(), el.dataset.field, el.checked), el.checked ? 'Now visible to other members' : 'Now private'); S.myVis = v || (await KallusAPI.getVisibility(meId()).catch(() => S.myVis)); S.pp = null; render(); }
  else if (a === 'toggle-vis') { await run(() => KallusAPI.updateVisibility(meId(), el.dataset.field, el.checked)); await loadPP(); render(); }
  else if (a === 'job-filter' && el.dataset.key !== 'q') { S.jobF[el.dataset.key] = el.value; refresh({ base: false }); }
  else if (a === 'seek-filter') { S.seekF[el.dataset.key] = el.type === 'checkbox' ? el.checked : el.value; refresh({ base: false }); }
});
let placeTimer = null;
function fillPlaceList(q, pre) {
  const dl = document.getElementById('place-list'); if (!dl) return;
  const paint = () => { dl.innerHTML = placeMatches(q, S.placeKnown, 8).map((m) => `<option value="${esc(placeLabel(m))}"></option>`).join(''); };
  paint();
  if (LIVE && q.trim().length >= 2) { clearTimeout(placeTimer); placeTimer = setTimeout(async () => { try { const rows = await KallusAPI.suggestPlaces(q.split(',')[0].trim()); S.placeKnown = [...rows, ...S.placeKnown].slice(0, 80); paint(); } catch { /* typeahead is a nicety */ } }, 200); }
}
// Picking "Boise, ID" (or typing it) splits into town + state (+ country) so the fields stay clean.
function splitPlaceInput(el) {
  const pre = el.dataset.place, v = el.value; if (!v.includes(',')) return;
  const r = resolvePlace({ city: v }, S.placeKnown); if (r.error) return;
  el.value = r.city; const q = (id) => document.getElementById(`${pre}-${id}`);
  const reg = q('r') || q('r2'), cty = q('k'); if (reg) reg.value = r.region; if (cty) cty.value = r.country;
}
document.addEventListener('input', (e) => { const c = e.target.dataset?.count; if (c) { const o = document.getElementById(c); if (o) o.textContent = `${e.target.value.length}/${e.target.maxLength}`; } });
document.addEventListener('change', (e) => {
  const cf = e.target.closest?.('form[data-form="crew-save"]'); if (cf) syncCrewForm(cf);
});
document.addEventListener('input', (e) => {
  const cf = e.target.closest?.('form[data-form="crew-save"]'); if (cf) { syncCrewForm(cf); return; }
  const pl = e.target.dataset?.place; if (pl) { if (e.inputType === 'insertReplacementText' || e.inputType == null) splitPlaceInput(e.target); fillPlaceList(e.target.value, pl); return; }
  const el = e.target; if (el.dataset?.action !== 'job-filter' || el.dataset.key !== 'q') return;
  S.jobF.q = el.value; clearTimeout(qTimer); qTimer = setTimeout(() => refresh({ base: false }), 250);
});

// Worked with: company typeahead + answering a request
let coTimer = null;
function coSugg(p, list) { const b = document.getElementById(`${p}-cos`); if (!b) return; b.innerHTML = list.map((c) => `<button type="button" class="co-opt" role="option" data-action="co-pick" data-p="${p}" data-id="${esc(c.id)}" data-name="${esc(c.name)}"><span class="co-av" style="background:${esc(c.color || '#a8843f')}">${esc((c.name || '?').trim()[0] || '?')}</span><span class="grow"><b class="sm">${esc(c.name)}</b><span class="xs muted">${esc([c.ownerKind === 'employer' ? 'Company' : 'Tradesperson’s business', [c.city, c.region].filter(Boolean).join(', ')].filter(Boolean).join(' · '))}</span></span><span class="xs co-on">On Kallus</span></button>`).join(''); }
function coHint(p, st, nm = '') { const h = document.getElementById(`${p}-coh`); if (!h) return; h.classList.toggle('ok', st === 'picked'); h.textContent = st === 'picked' ? '✓ On Kallus. We’ll ask them to confirm it.' : st === 'choose' ? 'On Kallus? Tap it below so they can confirm. Or keep typing.' : st === 'typed' ? `Not on Kallus yet? That’s fine. It shows as “${nm}”.` : 'If they’re on Kallus, they can confirm it with one tap.'; }
document.addEventListener('input', (e) => {
  const p = e.target.dataset?.coInput; if (!p) return;
  const v = e.target.value.trim(), h = document.getElementById(`${p}-coid`); if (h) h.value = '';
  clearTimeout(coTimer); if (!v) { coSugg(p, []); coHint(p, ''); return; }
  coHint(p, 'typed', v);
  coTimer = setTimeout(async () => { const list = await KallusAPI.searchCompanies(meId(), v).catch(() => []); if (e.target.value.trim() !== v) return;
    const hit = list.find((c) => c.name.trim().toLowerCase() === v.toLowerCase()); if (hit && h) { h.value = hit.id; coHint(p, 'picked'); } else if (list.length) coHint(p, 'choose');
    coSugg(p, hit ? list.filter((c) => c.id !== hit.id) : list); }, 220);
});
async function coAnswer(id, ok) {
  const x = S.coReq?.find((r) => r.id === id);
  if (!(await run(() => KallusAPI.respondWorkCompany(id, meId(), ok), ok ? `Confirmed. It now shows on ${x ? x.worker.displayName.split(' ')[0] + '’s' : 'their'} Passport.` : 'Got it. Your company is off that job.'))) return;
  S.coReq = (S.coReq || []).filter((r) => r.id !== id); S.notifs = (S.notifs || []).filter((n) => !(n.kind === 'company_confirm' && n.workEntryId === id));
  if (S.sheet) rerenderSheet(); else render();
  loadCoReq().then(() => { if (S.sheet) rerenderSheet(); });
}
function authErr(e) {
  const m = e?.message || String(e);
  if (/sending confirmation email|sending magic link|email address not authorized/i.test(m)) return 'We couldn’t send the email right now. Try again in a few minutes.';
  if (/rate limit/i.test(m)) return 'Too many emails sent. Wait a bit and try again.';
  if (/Email not confirmed/i.test(m)) return 'Confirm your email first. Check your inbox for the link.';
  if (/Invalid login credentials/i.test(m)) return 'Wrong email or password.';
  if (/Signups not allowed for otp|User not found/i.test(m)) return 'No account with that email yet. Create one first.';
  return m;
}
document.addEventListener('input', (e) => {
  if (e.target.id === 'dm-in') { S.dm.draft = e.target.value; if (S.dm.warned && S.dm.warned !== S.dm.draft.trim()) { S.dm.warned = null; document.querySelector('.dm-warn')?.remove(); } growTa(e.target); if (dmSub?.typing && Date.now() - dmTypingSent > 2500 && e.target.value) { dmTypingSent = Date.now(); dmSub.typing(String(S.me?.displayName || '').split(' ')[0]); } return; }
});
document.addEventListener('keydown', (e) => {
  if (e.target.id === 'dm-in' && e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover: hover) and (pointer: fine)').matches) { e.preventDefault(); e.target.form?.requestSubmit(); }
  else if (e.key === 'Enter' && e.target.classList?.contains('bub') && e.target.dataset.action === 'dm-msg') ACTIONS['dm-msg'](e.target.dataset);
});
const FORMS = {
  'dm-send': async () => {
    const t = S.dmThread; if (!t) return; if (S.dm.busy) { toast('Your photo is still loading. Send once it shows up here.', true); return; } const body = S.dm.draft.trim(), photo = S.dm.photo; if (!body && !photo) return;
    if (body && crewTextBlocked(body) && S.dm.warned !== body) { S.dm.warned = body; render(); return; }
    const tmp = { id: `tmp_${Date.now()}`, senderId: meId(), body: body || null, photo: photo ? { type: 'upload', src: photo, alt: 'Photo' } : null, createdAt: new Date().toISOString(), pending: true };
    t.messages = [...(t.messages || []), tmp]; S.dm = { ...S.dm, draft: '', photo: null, warned: null, err: null, scrollBottom: true }; render(); document.getElementById('dm-in')?.focus();
    const ok = await run(() => KallusAPI.dmSend(meId(), t.id, { body, photo }));
    if (!ok) { if (S.dmThread === t) { t.messages = t.messages.filter((m) => m !== tmp); if (!S.dm.draft) S.dm.draft = body; if (!S.dm.photo) S.dm.photo = photo; S.dm.err = photo ? 'Not sent. Your photo and message are still here. Tap send to try again.' : 'Not sent. Your message is still here. Tap send to try again.'; render(); } return; }
    await refreshThread({ markRead: false });
  },
  'set-password': async (fd) => { const a = String(fd.get('password') || ''), b = String(fd.get('password2') || ''); if (a.length < 8) return toast('Use at least 8 characters.', true); if (a !== b) return toast('The two passwords don’t match.', true); const r = await run(() => KallusAPI.setPassword(a), 'Password updated'); if (r !== undefined) { localStorage.removeItem('kallus-set-pw'); setState((s) => { s.sheet = null; }); } },
  'sign-in': async (fd) => { try { await KallusAPI.signIn({ email: fd.get('email').trim(), password: fd.get('password') }); S.authMsg = null; } catch (e) { setState((s) => { s.authMsg = { err: true, text: authErr(e) }; }); } },
  'sign-up': async (fd, form) => {
    if (!agreeCheck(form)) return;   // consent gate: no account without the box ticked
    try { const r = await KallusAPI.signUp({ agreed: true, email: fd.get('email').trim(), password: fd.get('password'), displayName: fd.get('displayName').trim(), kind: COMPANY_SIGNUP_ENABLED && fd.get('kind') === 'employer' ? 'employer' : 'worker' });
      setState((s) => { s.authTab = 'signin'; s.authMsg = { text: r.needsConfirm ? `Almost there! We sent a confirmation link to ${fd.get('email').trim()}. Open it on this device to finish.` : 'Account created.' }; }); }
    catch (e) { setState((s) => { s.authMsg = { err: true, text: authErr(e) }; }); }
  },
  onboard: async (fd) => {
    const d = Object.fromEntries(fd);
    if (companySoon(S.me?.kind)) d.kind = 'worker';
    const pl = resolvePlace(d, S.placeKnown); if (pl.error) return toast(pl.error, true); Object.assign(d, pl);
    { const sel = document.getElementById('ob-t'); if (sel && sel.value === TRADE_OTHER) { const terr = tradeChoiceError(sel.form, sel); if (d.kind === 'worker' && terr) { toast(terr, true); document.getElementById('ob-t-custom')?.focus(); return; } d.trade = tradeFromForm(sel.form, sel); } }
    if (d.kind === 'worker' && !d.trade) return toast('Pick your trade', true);
    if (d.kind === 'employer' && !S.me.employerId && (d.companyMode === 'join' ? !d.joinCode?.trim() : !d.companyName?.trim())) return toast(d.companyMode === 'join' ? 'Enter your company code' : 'Enter your company name', true);
    if (!(await saveHandle(d))) return;
    const ok = await run(async () => {
      await KallusAPI.completeOnboarding(meId(), d, { finish: false });
      if (d.kind === 'employer' && !S.me.employerId) { if (d.companyMode === 'join') await KallusAPI.joinCompany(d.joinCode.trim()); else await KallusAPI.createCompany({ name: d.companyName.trim(), city: d.city, region: d.region, country: d.country, lat: d.lat, lng: d.lng }); }
      await KallusAPI.completeOnboarding(meId(), d, { finish: true });
    }, 'You’re all set. Welcome to Kallus!');
    if (ok) { S.me = null; const nx = takeNext(); if (!nx && d.kind === 'worker') S.nearAfter = true; go(nx || '#/proof'); }
  },
  'crew-save': async (fd, form) => {
    syncCrewForm(form);
    const id = form.dataset.id || null;
    const isSch = !id && S.crewDraft?.kind === 'school';
    const d = crewFields(S.crewDraft);
    const err = crewInputError(d); if (err) { toast(err, true); return; }
    if (isSch) {
      const sErr = schoolCohortError(S.crewDraft);
      if (sErr) { toast(sErr, true); if (/school name/i.test(sErr)) document.getElementById('cf-school-name')?.focus(); return; }
    }
    const schoolDraft = isSch ? schoolCohortFields(S.crewDraft) : null;
    const c = await run(async () => {
      if (id) return KallusAPI.updateCrew(id, meId(), d);
      const created = await KallusAPI.createCrew(meId(), d);
      if (isSch && schoolDraft && window.__ts83?.setSchool) {
        try {
          const sc = await window.__ts83.setSchool(created, { on: true, ...schoolDraft });
          if (sc && typeof sc === 'object') Object.assign(created, sc);
        } catch (e) {
          await KallusAPI.deleteCrew(created.id, meId()).catch(() => {});
          throw e;
        }
      }
      return created;
    }, id ? 'Crew updated' : (isSch ? 'Class cohort created' : null));
    if (!c || c === true) return;
    const hasPendingNewPhoto = !id && S.crewPhotoDraft && S.crewPhotoDraft.key === 'new' && S.crewPhotoDraft.src;
    if (!hasPendingNewPhoto && typeof refreshCrewShareCard === 'function') {
      await refreshCrewShareCard(c).catch(() => {});
    }
    S.crewDraft = null; S.crewPage = null;
    if (!id && !isSch) S.pendingInvite = c.slug || c.id;
    go(`#/crews/${encodeURIComponent(c.slug || c.id)}`);
  },
  'edit-profile': async (fd, form) => {
    const d = Object.fromEntries(fd);
    { const sel = form?.querySelector('#ep-t'); if (sel && sel.value === TRADE_OTHER) { const terr = tradeChoiceError(form, sel); if (terr) { toast(terr, true); form.querySelector('#ep-t-custom')?.focus(); return; } d.trade = tradeFromForm(form, sel); } }
    if (!String(d.displayName || '').trim()) return toast('Add your name', true);
    d.displayName = d.displayName.trim();
    const pl = resolvePlace(d, S.placeKnown); if (pl.error) return toast(pl.error, true); Object.assign(d, pl);
    if (!(await saveHandle(d))) return;
    const ok = await run(() => KallusAPI.updateProfile(meId(), d), 'Profile saved');
    if (ok) { S.sheet = null; S.me = await KallusAPI.getProfile(meId()); await refresh(); }
  },
  'pick-handle': async (fd) => {
    const h = normHandle(fd.get('handle')); const r = await run(() => KallusAPI.setHandle(meId(), h), (x) => `You’re @${x}`);
    if (r) { S.sheet = null; S.me = await KallusAPI.getProfile(meId()); await refresh(); }
  },
  comment: async (fd, form) => {
    const body = String(fd.get('body') || ''); if (!body.trim()) return;
    const work = form.dataset.work || null, parentId = fd.get('parentId') || null;
    const r = await run(() => KallusAPI.addComment(work ? null : form.dataset.id, meId(), body, { parentId, workEntryId: work }));
    if (r === undefined) return;
    form.reset(); S.replyTo = null;
    if (work) { S.workComments = { ...S.workComments, [work]: [...(S.workComments[work] || []), r] }; rerenderSheet(); }
    else { S.focusComment = r.id; await refresh({ base: false }); }
  },
  'report-user': async (fd, form) => {
    const id = form.dataset.id, name = S.sheet?.name || '';
    const r = await run(() => KallusAPI.reportUser(meId(), id, { reason: fd.get('reason'), note: fd.get('note') }), 'Thanks. A moderator will review it.'); if (r === undefined) return;
    if (fd.get('block')) { await run(() => KallusAPI.blockUser(meId(), id, true)); S.blocks = [...new Set([...(S.blocks || []), id])]; S.conns = { ...S.conns, [id]: 'none' }; }
    S.sheet = null; if (fd.get('block') && S.route === 'post') go('#/proof'); else await refresh();
    void name;
  },
  search: async (fd) => { S.search.q = String(fd.get('q') || ''); await runSearch(); document.getElementById('sq')?.blur(); },
  'create-post': async (fd) => {
    const d = { category: fd.get('category'), body: fd.get('body').trim(), tags: String(fd.get('tags') || '').split(/[,\s]+/).map((t) => t.replace(/^#/, '').toLowerCase()).filter(Boolean).slice(0, 8), photos: (S.compose.photo?.type === 'upload' && (S.compose.photos || []).length > 1) ? S.compose.photos.slice(0, MAX_POST_PHOTOS()) : S.compose.photo ? [S.compose.photo.type === 'video' ? { type: 'upload', src: S.compose.photo.src, alt: 'Clip poster' } : S.compose.photo] : [], video: S.compose.photo?.type === 'video' ? S.compose.photo.clip : null, crewId: fd.get('crewId') || null};
    const toPP = !isEmployer() && fd.get('addToPassport') === 'on' && d.photos.length > 0 && !crewById(d.crewId)?.crew_only;
    let p;
    if (toPP) {   // one upload: work entry + linked Vibe post (keeps the chosen category and the full caption)
      const me = S.me || {};
      p = await run(() => KallusAPI.addWorkEntry(meId(), { description: String(fd.get('ppDesc') || '').trim().slice(0, 280) || d.body.slice(0, 280) || CATEGORIES[d.category] || 'Finished work', trade: me.trade || (tradeLabel(fd.get('ppTrade')) ? fd.get('ppTrade') : null), town: me.city, region: me.region, tags: d.tags.join(','), crewId: d.crewId || null, photos: d.photos, video: d.video, alsoPost: true, postCategory: d.category, postBody: d.body }),
        (x) => (x.postFailed ? 'Added to your Passport. The Proof post didn’t go through.' : 'Posted to Proof and added to your Passport'));
      if (p) S.pp = null;
    } else p = await run(() => KallusAPI.createPost(meId(), d), crewById(d.crewId)?.crew_only ? 'Shared with ' + crewById(d.crewId).name + ' only. Only crew members can see it.' : 'Posted to Proof');
    if (p) { S.compose.aiHint = false; S.compose.photo = null; S.compose.photos = []; { const cc = crewById(d.crewId); S.compose.crewId = null; S.feedTab = 'everyone'; S.feedCat = 'all'; go(cc?.crew_only ? crewHref(cc) : '#/proof'); } }
  },
  report: async (fd, form) => { const r = await run(() => KallusAPI.reportPost(form.dataset.id, meId(), { reason: fd.get('reason'), note: fd.get('note') }), 'Thanks. We’ll review it, and it’s hidden from your feed.'); if (r !== undefined) { S.sheet = null; if (S.route === 'post') go('#/proof'); else refresh(); } },
  'log-hours': async (fd) => {
    const d = Object.fromEntries(fd); d.photos = evidencePhoto ? [evidencePhoto] : [];
    const e = await run(() => KallusAPI.logHours(meId(), d)); if (!e) return;
    evidencePhoto = null; await loadPP(); S.me = await KallusAPI.getProfile(meId());
    setState((s) => { s.sheet = { key: 'link', token: e.token, hours: e.hours, workDate: e.workDate, foreman: e.foremanName, contact: e.foremanContact || '' }; });
  },
  'add-work': async (fd) => {
    const before = !!S.me?.badge?.verified;
    const wkSel = document.getElementById('wk-t'); const wkErr = tradeChoiceError(wkSel?.form, wkSel); if (wkErr) { toast(wkErr, true); document.getElementById('wk-t-custom')?.focus(); return; }
    const d = { description: fd.get('description'), trade: wkSel ? tradeFromForm(wkSel.form, wkSel) : fd.get('trade'), town: String(fd.get('town') || '').split(',')[0], region: fd.get('region'), workDate: fd.get('workDate'), tags: fd.get('tags'), crewId: fd.get('crewId') || null, alsoPost: fd.get('alsoPost') === 'on', photos: workDraft.photos };
    const w = await run(() => KallusAPI.addWorkEntry(meId(), d), (x) => (x.postFailed ? 'Added to your Passport. The Proof post didn’t go through.' : d.alsoPost ? 'Added to your Passport and posted to Proof' : 'Added to your Passport'));
    if (!w) return;
    const coN = String(fd.get('companyName') || '').trim(), coId = String(fd.get('companyId') || '') || null;
    if (coN) { try { const x = await KallusAPI.setWorkCompany(w.id, meId(), { companyId: coId, name: coId ? null : coN }); if (x?.status === 'pending') toast(`Added. We asked ${x.company_name} to confirm it.`); } catch (e) { toast(`Added to your Passport. Couldn’t tag the company: ${e.message || e}`, true); } }
    workDraft = { photos: [] }; S.sheet = null; S.feed = null; S.ppView = 'grid';
    if (S.route !== 'passport') { go('#/passport'); return; }
    await refresh(); if (!before && S.me?.badge?.verified) toast('You’re Verified! The badge now shows on your posts and applications.');
  },
  'ww-save': async (fd, form) => {
    const coN = String(fd.get('companyName') || '').trim(), coId = String(fd.get('companyId') || '') || null;
    const x = await run(() => KallusAPI.setWorkCompany(form.dataset.id, meId(), { companyId: coId, name: coId ? null : coN }), (r) => (r?.status === 'pending' ? `Saved. We asked ${r.company_name} to confirm it.` : r?.company_name ? 'Saved' : 'Company removed from this job'));
    if (!x) return; S.wwEdit = null; await refresh({ base: false }); if (S.sheet) setState((s) => { s.sheet = { ...s.sheet, v: Date.now() }; });
  },
  'vouch-work': async (fd, form) => { if (await run(() => KallusAPI.vouchWorkEntry(form.dataset.id, meId(), { note: fd.get('note') }), 'Vouched. Thanks for backing their work.')) { await refresh({ base: false }); if (S.sheet) setState((s) => { s.sheet = { ...s.sheet, v: Date.now() }; }); } },
  'add-cred': async (fd, form) => { const f = fd.get('file'); const d = Object.fromEntries(fd); d.fileName = f && f.name ? f.name : null; d.file = f && f.size ? f : null; const id = form?.dataset?.id; if (await run(() => (id ? KallusAPI.updateCredential(meId(), id, d) : KallusAPI.addCredential(meId(), d)), id ? 'Credential updated' : 'Credential saved')) { S.sheet = null; refresh(); } },
  'create-share': async (fd) => {
    const fields = Object.entries(S.pp.visibility).filter(([k, v]) => v && k in SHARE_FIELDS).map(([k]) => k);
    const g = await run(() => KallusAPI.createShareGrant(meId(), { label: fd.get('label').trim() || 'Share link', fields, expiresInDays: Number(fd.get('exp')) }), 'Share link created');
    if (g) { S.lastLink = { kind: 'share', token: g.token }; refresh(); }
  },
  apply: async (fd, form) => { const r = await run(() => KallusAPI.applyWithPassport(meId(), form.dataset.id, { note: fd.get('note'), fields: fd.getAll('fields') }), 'Applied. Your Passport link was shared.'); if (r) { S.sheet = null; refresh(); } },
  'open-to-work': async (fd) => { const r = await run(() => KallusAPI.upsertSeeker(meId(), { open: fd.get('open') === 'on', availableFrom: fd.get('availableFrom'), trades: fd.getAll('trades'), travelRadiusMi: fd.get('travelRadiusMi'), note: fd.get('note') }), (s) => (s.open ? 'Members who are hiring can find you.' : 'Hidden from members who are hiring')); if (r) { S.sheet = null; refresh(); } },
  'reach-out': async (fd, form) => { const r = await run(() => KallusAPI.reachOut(S.me.employerId, meId(), form.dataset.id, { message: fd.get('message'), jobId: fd.get('jobId') || null }), LIVE ? 'Message sent' : 'Message sent (demo)'); if (r) { S.sheet = null; refresh(); } },
  'post-job': async (fd, form) => { const d = Object.fromEntries(fd); { const sel = form?.querySelector('#pj-tr'); if (sel && sel.value === TRADE_OTHER) { const terr = tradeChoiceError(form, sel); if (terr) return toast(terr, true); d.trade = tradeFromForm(form, sel); } } const pl = resolvePlace(d, S.placeKnown); if (pl.error) return toast(pl.error, true); Object.assign(d, pl); const j = await run(() => KallusAPI.createJob(S.me.employerId, meId(), d), 'Job posted'); if (j) { if (isEmployer()) S.jobTab.employer = 'listings'; else S.jobTab.worker = 'mine'; refresh(); } },
  confirm: async (fd, form, sub) => { const r = await run(() => KallusAPI.respondToConfirm(S.params[0], { decision: sub?.value || 'confirm', name: fd.get('name'), note: fd.get('note') }), (x) => (x.state === 'confirmed' ? 'Hours confirmed. Thank you!' : 'Sent back to the worker')); if (r) { S.confirmDispute = false; refresh(); } },
};
document.addEventListener('submit', async (e) => {
  const form = e.target.closest('form[data-form]'); if (!form) return; e.preventDefault();
  const fn = FORMS[form.dataset.form]; if (!fn) return;
  const btns = form.querySelectorAll('button[type="submit"]'); btns.forEach((b) => (b.disabled = true));
  try { await fn(new FormData(form), form, e.submitter); } finally { btns.forEach((b) => (b.disabled = false)); }
});
window.addEventListener('hashchange', route);

// 21. PWA ----------------------------------------------------------------------------------------
// Manifest: /manifest.webmanifest (linked in index.html). Service worker: sw.js beside index.html.
// v54: true inside the iOS/Android Capacitor app or a home-screen install, where the Install Kallus card makes no sense
function isInstalledApp() { try { return !!(window.Capacitor?.isNativePlatform?.() || matchMedia('(display-mode: standalone)').matches || navigator.standalone); } catch { return false; } }
function setupPWA() {
  // Android install (v54): the manifest is the real file /manifest.webmanifest linked in index.html (Chrome won't offer install from a blob: manifest)
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.installEvt = e; if (S.route === 'me') render(); });
  if ('serviceWorker' in navigator && location.protocol.startsWith('http') && CONFIG.serviceWorker) {
    fetch(CONFIG.serviceWorker, { method: 'HEAD' }).then((r) => r.ok && navigator.serviceWorker.register(CONFIG.serviceWorker)).catch(() => {});
  }
}

// 22. boot ---------------------------------------------------------------------------------------
(async function boot() {
  setupPWA();
  try { await KallusAPI.init(); } catch (e) { document.getElementById('view').innerHTML = empty(`Couldn’t start: ${esc(e.message)}`); return; }
  window.KallusAPI = KallusAPI; // handy for debugging / tests
  if (LIVE) {
    S.session = await KallusAPI.getSession().catch(() => null);
    if (/[?&](code|error)=/.test(location.search)) { const err = new URLSearchParams(location.search).get('error_description'); history.replaceState(null, '', location.pathname + location.hash); if (err) S.authMsg = { err: true, text: err }; }
    KallusAPI.onAuth((evt, session) => {
      if (evt === 'PASSWORD_RECOVERY') { localStorage.setItem('kallus-set-pw', '1'); setTimeout(() => { if (S.session) { S.sheet = { key: 'set-password' }; render(); } }, 1200); }
      const was = S.session?.user?.id, now = session?.user?.id; S.session = session;
      if (was === now) return;
      Object.assign(S, { me: null, feed: null, pp: null, jobs: null, apps: null, seeker: null, reach: null, seekers: null, myJobs: null, jobApps: {}, lastLink: null, companyCode: null, sheet: null, isAdmin: false, adminFor: null, adm: null, consentOk: undefined });
      setTimeout(() => { if (!now) { S.authTab = 'signin'; go('#/auth'); } else go(['auth', 'onboard'].includes(S.route) ? takeNext() || '#/proof' : location.hash || '#/proof'); }, 0);
    });
  }
  await route();
  if (LIVE) setTimeout(() => { if (S.session && localStorage.getItem('kallus-set-pw')) { S.sheet = { key: 'set-password' }; render(); } }, 1500);
})();

// vibe ig (v27): comments sheet wiring, infinite scroll, pull to refresh ----------------------------
{
  const inCm = () => S.sheet?.key === 'comments';
  const fc = FORMS.comment;
  FORMS.comment = async (fd, form) => {
    if (!inCm()) return fc(fd, form);
    const body = String(fd.get('body') || ''); if (!body.trim()) return;
    const parentId = fd.get('parentId') || null, id = form.dataset.id;
    const r = await run(() => KallusAPI.addComment(id, meId(), body, { parentId })); if (r === undefined) return;
    S.replyTo = null; S.comments = [...(S.comments || []), r]; const p = findPost(id); if (p) p.commentCount = (p.commentCount || 0) + 1;
    render(); rerenderSheet(); setTimeout(() => { document.querySelector(`#sheet [data-cid="${r.id}"], #sheet .cwrap > :last-child`)?.scrollIntoView({ block: 'nearest' }); document.querySelector('#sheet #cm-in')?.focus(); }, 30);
  };
  const cl = ACTIONS['comment-like'];
  ACTIONS['comment-like'] = async (d) => { await cl(d); if (inCm()) rerenderSheet(); };
  const cd = ACTIONS['comment-delete'];
  ACTIONS['comment-delete'] = async (d) => {
    if (!inCm()) return cd(d);
    const r = await run(() => KallusAPI.deleteComment(d.id, meId()), 'Comment deleted'); if (r === undefined) return;
    const before = (S.comments || []).length; S.comments = (S.comments || []).filter((c) => c.id !== d.id && c.parentId !== d.id);
    const p = findPost(S.sheet.id); if (p) p.commentCount = Math.max(0, (p.commentCount || 0) - (before - S.comments.length));
    render(); rerenderSheet();
  };
}
window.addEventListener('hashchange', () => { if (S.sheet?.key === 'comments') closeSheet(); });
let feedIO = null, feedBusy = false;
async function feedMore() {
  if (feedBusy || S.route !== 'crew' || !S.feed) return; feedBusy = true;
  try {
    if ((S.feedShow || 6) < S.feed.length) { S.feedShow = (S.feedShow || 6) + 6; render(); }
    else if (S.feedHasMore) { S.feedLimit = Math.min(100, (S.feedLimit || 50) + 50); const tab = S.feedTab; const rows = await KallusAPI.listFeed(meId(), { tab, category: S.feedCat, limit: S.feedLimit }); if (S.feedTab === tab) { S.feed = rows; S.feedHasMore = rows.length >= S.feedLimit && S.feedLimit < 100; S.feedShow = (S.feedShow || 6) + 6; render(); } }
  } finally { feedBusy = false; }
}
new MutationObserver(() => {
  const el = document.getElementById('feed-more'); if (!el || el.dataset.io) return; el.dataset.io = '1';
  feedIO?.disconnect(); feedIO = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) feedMore(); }, { rootMargin: '900px 0px' }); feedIO.observe(el);
}).observe(document.getElementById('view') || document.body, { childList: true, subtree: true });
{ // pull to refresh (Vibe)
  let y0 = null, dy = 0, busy = false; const ptr = () => document.getElementById('ptr');
  document.addEventListener('touchstart', (e) => { if (S.route !== 'crew' || busy || window.scrollY > 0 || S.sheet) { y0 = null; return; } y0 = e.touches[0].clientY; dy = 0; }, { passive: true });
  document.addEventListener('touchmove', (e) => { if (y0 == null) return; dy = e.touches[0].clientY - y0; const el = ptr(); if (!el) return; if (dy > 0 && window.scrollY <= 0) { el.style.height = `${Math.min(70, dy / 2.2)}px`; el.classList.toggle('ready', dy > 120); } }, { passive: true });
  document.addEventListener('touchend', async () => {
    if (y0 == null) return; const el = ptr(); const go2 = dy > 120; y0 = null;
    if (!el) return; if (!go2) { el.style.height = '0px'; el.classList.remove('ready'); return; }
    busy = true; el.classList.add('busy'); el.style.height = '48px';
    try { S.feedLimit = 50; await refresh({ base: false }); S.feedShow = 6; render(); } finally { busy = false; const e2 = ptr(); if (e2) { e2.classList.remove('busy', 'ready'); e2.style.height = '0px'; } }
  });
}

// cleanup (v28): crop on share, + opens the photo picker on phones -------------------------------------
function cropDataUrl(src, ratio) {
  return new Promise((res, rej) => { const img = new Image(); img.onload = () => {
    const r0 = img.width / img.height; let w = img.width, h = img.height; if (r0 > ratio) w = Math.round(h * ratio); else h = Math.round(w / ratio);
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(img, (img.width - w) / 2, (img.height - h) / 2, w, h, 0, 0, w, h); res(c.toDataURL('image/jpeg', 0.88)); };
  img.onerror = () => rej(new Error('Could not crop that photo')); img.src = src; });
}
{
  const fcp = FORMS['create-post'];
  FORMS['create-post'] = async (fd, form, sub) => {
    const ph = S.compose.photo, phs = S.compose.photos, crop = S.compose.crop;
    if (ph?.type === 'upload' && crop && crop !== 'orig') { try { const ratio = crop === 'square' ? 1 : 0.8, list = phs?.length > 1 ? phs : [ph], out = []; for (const x of list) out.push({ ...x, src: await cropDataUrl(x.src, ratio) }); S.compose.photo = out[0]; if (phs?.length > 1) S.compose.photos = out; } catch (e) { console.warn(e); S.compose.photo = ph; S.compose.photos = phs; } }
    await fcp(fd, form, sub);
    if (S.compose.photo) { S.compose.photo = ph; S.compose.photos = phs; } else { S.compose.crop = 'orig'; S.compose._src = null; }
  };
}
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('#tabbar a[href="#/compose"]'); if (!a || S.route === 'compose' || S.compose.photo || !matchMedia('(pointer: coarse)').matches) return;
  let q = document.getElementById('quick-pick'); if (!q) { q = document.createElement('input'); q.type = 'file'; q.multiple = true; q.accept = 'image/*,video/*'; q.id = 'quick-pick'; q.className = 'sr-only'; q.dataset.action = 'pick-photo'; q.tabIndex = -1; q.setAttribute('aria-hidden', 'true'); document.body.append(q); }
  q.value = ''; try { q.click(); } catch {}
}, true);

// passport trim (v30): remember which Passport disclosures are open across re-renders
document.addEventListener('toggle', (e) => { const el = e.target; if (el?.id === 'share-sec') S.ppShareOpen = el.open; else if (el?.id === 'pp-hours') S.ppHoursOpen = el.open; }, true);

// ai helpers (v31) ------------------------------------------------------------------------------------
// Same-origin /api (Pages worker, Workers AI). Sends the signed-in user's token; photos downscaled to 768px, never stored.
async function aiPost(path, body, ms) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), Math.max(ms, 800));
  try {
    const tok = (await KallusAPI.getSession())?.access_token; if (!tok) return null;
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: JSON.stringify(body), signal: ctl.signal });
    if (r.status === 429) return { limited: true };
    return r.ok ? await r.json() : null;
  } catch { return null; } finally { clearTimeout(t); }
}
function aiDownscale(src, max = 768) {
  return new Promise((res) => { const img = new Image(); img.onload = () => {
    const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); res(c.toDataURL('image/jpeg', 0.8)); };
  img.onerror = () => res(null); img.src = src; });
}
const AI_DEMO = {
  panel: { caption: 'Swapped the old panel and labeled every circuit today.', category: 'work', trade: 'electrical', tags: ['panel', 'breakers', 'labeling'], description: 'Panel swap and circuit labeling, residential' },
  timber: { caption: 'Raised the last bent this morning. Pegs went in tight.', category: 'build', trade: 'timber_frame', tags: ['timber-frame', 'joinery', 'raising'], description: 'Timber frame raising, pegged joinery' },
  elk: { caption: 'Glassing the ridge before the crew showed up.', category: 'passion', trade: null, tags: ['elk', 'glassing', 'sunrise'], description: 'Morning in elk country' },
  conduit: { caption: 'Ran and bent the EMT along the shop wall.', category: 'work', trade: 'electrical', tags: ['conduit', 'emt', 'bending'], description: 'EMT conduit run, commercial shop' },
  weld: { caption: 'Laid the root and cap on the beam connection today.', category: 'work', trade: 'welding', tags: ['structural', 'beam', 'stick-weld'], description: 'Structural beam weld, root and cap' },
};
function aiDemoFill(ph) {
  const d = AI_DEMO[ph?.scene]; if (d) return d;
  const l = SCENES[ph?.scene]?.label || 'Finished work', w = l.toLowerCase().split(/[\s-]+/).filter((x) => x.length > 2);
  return { caption: `${l}. Wrapped it up today.`, category: 'work', trade: S.me?.trade || null, tags: (w.length >= 2 ? w : [...w, 'finished']).slice(0, 3), description: l };
}
let aiSeq = 0;
const photoKey = (ph) => ph?.src || ph?.scene || null;
async function aiFill(force = false) {
  const ph = S.compose.photo, key = photoKey(ph); if (!key || !meId()) return;
  if (!force && S.compose.aiKey === key) return;
  S.compose.aiKey = key; const seq = ++aiSeq, t0 = Date.now();
  let f; for (let i = 0; i < 30 && !(f = document.querySelector('#view form[data-form="create-post"]')); i++) await new Promise((r) => setTimeout(r, 100));
  if (!f || seq !== aiSeq) return;
  S.compose.aiBusy = true; updateComposePreview();
  let r = null;
  if (!LIVE) { await new Promise((ok) => setTimeout(ok, 700)); r = aiDemoFill(ph); }
  else if (ph.type === 'upload' || ph.type === 'video') { const img = await aiDownscale(ph.src); if (img) r = await aiPost('/api/ai/fill', { image: img, trade: S.me?.trade || null }, 6000 - (Date.now() - t0)); }
  if (seq !== aiSeq) return;   // a newer photo took over
  S.compose.aiBusy = false;
  if (photoKey(S.compose.photo) !== key) { updateComposePreview(); return; }
  if (r && !r.limited && S.gs) S.gs.ai = true;
  if (!r || r.limited || !r.caption) { updateComposePreview(); if (force) toast(r?.limited ? 'You’ve used today’s AI fills. Try again tomorrow.' : 'AI couldn’t read that photo this time. Fill it in yourself.', true); return; }
  aiApply(r, force);
}
function aiApply(r, force) {
  const f = document.querySelector('#view form[data-form="create-post"]'); if (!f) return;
  const prev = S.compose.ai || {}, filled = {};
  const put = (id, v) => { const el = f.querySelector('#' + id); if (!el || !v) return; if (el.value.trim() && !(force && el.value === prev[id])) return; el.value = v; filled[id] = v; };
  put('cp-body', r.caption); put('cp-tags', (r.tags || []).join(', ')); put('cp-ppd', r.description);
  const tr = f.querySelector('#cp-ppt'); if (tr && r.trade && tradeLabel(r.trade)) tr.value = r.trade;
  if (CATEGORIES[r.category] && !S.compose.catTouched) {
    const rb = f.querySelector(`input[name=category][value="${r.category}"]`);
    if (rb) { rb.checked = true; filled.category = r.category; const tog = f.querySelector('#cp-pp'); if (tog && !tog.dataset.touched) tog.checked = PP_DEFAULT_CATS.includes(r.category); }
  }
  S.compose.ai = Object.keys(filled).length ? { ...prev, ...filled } : (S.compose.ai || null);
  if (filled['cp-tags'] || filled['cp-ppd']) { const d = f.querySelector('details.cp2-more'); if (d) d.open = true; }
  updateComposePreview();
}
ACTIONS['ai-fill'] = () => { if (!S.compose.aiBusy) aiFill(true); };
ACTIONS['ai-clear'] = () => {
  const f = document.querySelector('#view form[data-form="create-post"]'), a = S.compose.ai || {};
  if (f) for (const [id, v] of Object.entries(a)) { const el = id !== 'category' && f.querySelector('#' + id); if (el && el.value === v) el.value = ''; }
  const tr = f?.querySelector('#cp-ppt'); if (tr) tr.value = '';
  S.compose.ai = null; updateComposePreview(); document.getElementById('cp-body')?.focus();
};
{ const cp = ACTIONS['clear-photo']; ACTIONS['clear-photo'] = (d) => { aiSeq++; S.compose.aiBusy = false; S.compose.aiKey = null; cp(d); }; }
document.addEventListener('change', (e) => { if (e.isTrusted && e.target.name === 'category' && e.target.closest?.('form[data-form="create-post"]')) S.compose.catTouched = true; });
{
  const fcp2 = FORMS['create-post'];
  FORMS['create-post'] = async (fd, form, sub) => {
    if (S.compose.aiBusy) { aiSeq++; S.compose.aiBusy = false; }   // posting wins over a slow suggestion
    await fcp2(fd, form, sub);
    if (!S.compose.photo) Object.assign(S.compose, { ai: null, aiKey: null, catTouched: false });
  };
}
// headline writer: drafts Title + Short bio from trade, town and work entries. Nothing is saved until Save.
function aiDemoHeadline(v) {
  const me = S.me || {}, work = (S.pp?.work || []).map((w) => w.description).filter(Boolean);
  const trade = tradeLabel(v.trade || me.trade) || 'Tradesperson', town = [v.city || me.city, v.region || me.region].filter(Boolean).join(', ');
  const top = (work[0] || 'finished work').replace(/[.,;]+$/, '');
  return { headline: `${trade} · ${top.toLowerCase()}`.slice(0, 60), bio: `I work out of ${town || 'Montana'} and take pride in clean, finished work. Lately: ${top.charAt(0).toLowerCase() + top.slice(1)}.` };
}
ACTIONS['ai-headline'] = async () => {
  const f = document.querySelector('#sheet[open] form[data-form="edit-profile"]'); if (!f || f.dataset.aiBusy) return;
  const btn = f.querySelector('[data-action="ai-headline"]'), hint = f.querySelector('#ep-ai-h'), ti = f.querySelector('#ep-ti'), bio = f.querySelector('#ep-b');
  const v = { trade: f.elements.trade?.value || '', title: ti?.value || '', city: f.elements.city?.value || '', region: f.elements.region?.value || '', passions: String(f.elements.passions?.value || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 5) };
  f.dataset.aiBusy = '1'; f.classList.add('ai-busy-ep'); if (btn) { btn.disabled = true; btn.textContent = '✨ Writing…'; }
  const r = LIVE ? await aiPost('/api/ai/headline', v, 9000) : (await new Promise((ok) => setTimeout(ok, 700)), aiDemoHeadline(v));
  delete f.dataset.aiBusy; f.classList.remove('ai-busy-ep'); if (btn) { btn.disabled = false; btn.textContent = '✨ Write my headline'; }
  if (!r || r.limited || !(r.headline || r.bio)) { toast(r?.limited ? 'You’ve used today’s AI drafts. Try again tomorrow.' : 'Couldn’t write one right now. Try again in a bit.', true); return; }
  const before = { t: ti.value, b: bio.value };
  if (r.headline) ti.value = r.headline.slice(0, 80); if (r.bio) bio.value = r.bio.slice(0, 400);
  if (hint) { hint.innerHTML = 'Suggested by AI, edit anything, then Save <button type="button" data-ai-undo>Undo</button>'; hint.querySelector('[data-ai-undo]').onclick = () => { ti.value = before.t; bio.value = before.b; hint.textContent = ''; }; }
};
ACTIONS['ai-headline-open'] = async () => {
  ACTIONS['open-sheet']({ sheet: 'edit-profile' });
  for (let i = 0; i < 30 && !document.querySelector('#sheet[open] form[data-form="edit-profile"]'); i++) await new Promise((r) => setTimeout(r, 100));
  ACTIONS['ai-headline']();
};

// ai learning loop (v40) -------------------------------------------------------------------------------------------------------
// Every AI suggestion that reaches a member is logged once its fate is known: kept as is, edited, or discarded. Rows go to
// public.ai_events (migration 022): the member's own insert, read by admins only. The database computes outcome, edit
// distance and similarity. The Worker later uses captions people kept (still live and visible) as style examples. Nothing
// is sent to any third party; the only model call is the existing Workers AI one.
const aiUuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));
const aiTradeKey = (r) => { const t = S.me?.trade || r?.trade || null; return t && TRADES[t] ? t : null; };
function aiMark(bag, feature, field, text, trade) {
  const prev = bag[field]; if (prev && !prev.done) aiLogEvent(prev, '');   // replaced by a newer suggestion: the old one was not used
  const t = String(text || '').trim(); if (!t) { delete bag[field]; return; }
  bag[field] = { sid: aiUuid(), at: new Date().toISOString(), feature, field, trade, text: t.slice(0, 400), done: false };
}
function aiLogEvent(sg, finalText) {
  if (!sg || sg.done) return; sg.done = true;
  if (!LIVE || !meId()) return;
  try {
    Promise.resolve(KallusAPI.adapter.sb.from('ai_events').insert({ suggestion_id: sg.sid, feature: sg.feature, field: sg.field, trade: sg.trade, suggestion_text: sg.text, final_text: String(finalText || '').trim().slice(0, 400), suggested_at: sg.at })).catch(() => {});
  } catch { /* logging must never get in the way */ }
}
const aiFlush = (bag, finals = {}) => { for (const sg of Object.values(bag || {})) aiLogEvent(sg, finals[sg.field] || ''); };
{
  // compose: remember what the AI put in the caption and Passport line
  const apply0 = aiApply;
  aiApply = function (r, force) {   // eslint-disable-line no-func-assign
    const before = { ...(S.compose.ai || {}) };
    apply0(r, force);
    const now = S.compose.ai || {}, bag = S.compose.aiSug || (S.compose.aiSug = {}), tr = aiTradeKey(r);
    if (now['cp-body'] && now['cp-body'] !== before['cp-body']) aiMark(bag, 'fill', 'caption', now['cp-body'], tr);
    if (now['cp-ppd'] && now['cp-ppd'] !== before['cp-ppd']) aiMark(bag, 'fill', 'passport_line', now['cp-ppd'], tr);
  };
  // dismissed: Clear, or the photo was removed
  const clr0 = ACTIONS['ai-clear']; ACTIONS['ai-clear'] = (d) => { aiFlush(S.compose.aiSug); S.compose.aiSug = null; return clr0(d); };
  const cph0 = ACTIONS['clear-photo']; ACTIONS['clear-photo'] = (d) => { aiFlush(S.compose.aiSug); S.compose.aiSug = null; return cph0(d); };
  // posted: compare what was suggested with what went out (outermost wrapper, so the earlier ones have already run)
  const fcp3 = FORMS['create-post'];
  FORMS['create-post'] = async (fd, form, sub) => {
    const bag = S.compose.aiSug, body = String(fd.get('body') || ''), line = String(fd.get('ppDesc') || ''), toPP = fd.get('addToPassport') === 'on';
    await fcp3(fd, form, sub);
    if (!bag || S.compose.photo) return;   // the post did not go out (error or validation): keep waiting
    if (bag.passport_line && !toPP) bag.passport_line.done = true;   // not added to the Passport: nothing to judge
    aiFlush(bag, { caption: body, passport_line: line });
    S.compose.aiSug = null;
  };
  // headline writer: remember the suggestion, judge it when the profile is saved, undone, or the sheet closes unsaved
  const hl0 = ACTIONS['ai-headline'];
  ACTIONS['ai-headline'] = async (d) => {
    const f = document.querySelector('#sheet[open] form[data-form="edit-profile"]');
    const ti = f?.querySelector('#ep-ti'), bio = f?.querySelector('#ep-b'), b4 = { t: ti?.value || '', b: bio?.value || '' };
    await hl0(d);
    if (!f || !ti) return;
    const bag = S.aiHl || (S.aiHl = {}), tr = S.me?.trade || f.elements.trade?.value || null, trade = tr && tradeLabel(tr) ? tr : null;
    if (ti.value && ti.value !== b4.t) aiMark(bag, 'headline', 'headline', ti.value, trade);
    if (bio?.value && bio.value !== b4.b) aiMark(bag, 'headline', 'bio', bio.value, trade);
  };
  document.addEventListener('click', (e) => { if (e.target.closest?.('[data-ai-undo]') && S.aiHl) { aiFlush(S.aiHl); S.aiHl = null; } }, true);
  const ep0 = FORMS['edit-profile'];
  FORMS['edit-profile'] = async (fd, form, sub) => {
    const bag = S.aiHl; if (bag) bag.saving = true;
    const finals = { headline: String(fd.get('title') || ''), bio: String(fd.get('bio') || '') };
    try { await ep0(fd, form, sub); } finally { if (bag) bag.saving = false; }
    if (bag && S.aiHl === bag && S.sheet?.key !== 'edit-profile') { aiFlush(bag, finals); S.aiHl = null; }
  };
  document.getElementById('sheet')?.addEventListener('close', () => {
    const bag = S.aiHl; if (!bag || bag.saving) return;
    setTimeout(() => { if (S.aiHl === bag && !bag.saving && !document.querySelector('#sheet[open] form[data-form="edit-profile"]')) { aiFlush(bag); S.aiHl = null; } }, 400);   // closed without saving
  });
}
// crews for you: deterministic (trade, region, passions, size). No AI needed for this.
function crewScore(c, me) {
  let n = 0; const words = (me?.passions || []).flatMap((p) => String(p).toLowerCase().split(/\s+/)).filter((w) => w.length >= 4);
  if (me?.trade && c.trade === me.trade) n += 4;
  if (me?.region && c.region && String(c.region).toLowerCase() === String(me.region).toLowerCase()) n += 2;
  if (words.length && c.kind === 'passion' && words.some((w) => `${c.name} ${c.description || ''}`.toLowerCase().includes(w))) n += 3;
  return n + Math.log2((c.memberCount || 0) + 1) * 0.5;
}
const crewWhy = (c, me) => (me?.trade && c.trade === me.trade ? 'Your trade' : me?.region && c.region && String(c.region).toLowerCase() === String(me.region).toLowerCase() ? `In ${esc(c.region)}` : c.memberCount ? `${c.memberCount} member${c.memberCount === 1 ? '' : 's'}` : esc(crewKind(c)));
const rankCrews = (crews, me = S.me) => [...(crews || [])].map((c, i) => ({ c, i, n: crewScore(c, me) })).sort((a, b) => b.n - a.n || a.i - b.i).map((x) => x.c);
function crewSuggestRow() {
  if (!meId()) return '';
  const mine = new Set((S.follows || []).filter((f) => f.targetType === 'crew').map((f) => f.targetId));
  if (mine.size >= 3) return '';
  const list = rankCrews((S.crews || []).filter((c) => !mine.has(c.id))).slice(0, 6); if (!list.length) return '';
  return `<section class="crew-sugg" aria-labelledby="h-crsugg"><div class="sec-h" style="margin:0 2px 8px"><h3 id="h-crsugg">Crews for you</h3><a class="xs" href="#/crews">See all</a></div><div class="prow">${list.map((c) => `<div class="pcard"><a class="pcard-a" href="${crewHref(c)}">${crewIcon(c, 'md')}<div class="pcard-n">${esc(c.name)}</div><div class="xs pcard-r">${crewWhy(c, S.me)}</div></a>${joinBtn(c.id)}</div>`).join('')}</div></section>`;
}
{ const pr = pymkRow; pymkRow = function () { return crewSuggestRow() + pr(); }; }

// work clips (v32) -----------------------------------------------------------------------------------------------------
const CLIP_MAX_S = 15, CLIP_MAX_B = 10 * 1024 * 1024, CLIP_SRC_MAX_B = 600 * 1024 * 1024;
const clipType = (t) => (/webm/.test(t || '') ? 'video/webm' : /quicktime/.test(t || '') ? 'video/quicktime' : 'video/mp4');
const isClipFile = (f) => /^video\//.test(f?.type || '') || /\.(mp4|m4v|mov|webm)$/i.test(f?.name || '');
const fmtDur = (x) => { const n = Math.max(0, Math.round(Number(x) || 0)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
const safeClip = (u) => { const x = String(u || ''); return x.startsWith('blob:') || /^(https:\/\/kallus\.app)?\/api\/m\/c\//.test(x) || x.startsWith(`${CONFIG.supabaseUrl}/storage/v1/object/sign/post-clips/`) ? esc(x) : ''; };
const SPK = (on) => on ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>'
  : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>';
const FS_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const playBadge = (v, tiny = false) => `<span class="play-b${tiny ? ' tiny' : ''}" aria-label="Clip, ${fmtDur(v.duration)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>${tiny ? '' : fmtDur(v.duration)}</span>`;
function clipHtml(p) {
  const ph = p.photos[0], v = p.video, src = safeClip(v.url);
  return `<div class="photo ig-ph clip" data-clip-post="${esc(p.id)}" style="aspect-ratio:${phRatio(ph)}" role="group" aria-label="Work clip, ${fmtDur(v.duration)}. Tap for sound, double-tap to like">
    <img src="${safeImg(ph.src)}" alt="" loading="lazy"><video data-clip data-id="${esc(p.id)}" muted playsinline webkit-playsinline loop preload="metadata" poster="${safeImg(ph.src)}" ${src ? `src="${src}"` : ''}></video>
    <span class="clip-dur">${fmtDur(v.duration)}</span>
    <button class="clip-btn clip-snd" type="button" data-action="clip-sound" data-id="${esc(p.id)}" aria-pressed="${!!S.clipSound}" aria-label="${S.clipSound ? 'Mute' : 'Turn sound on'}">${SPK(!!S.clipSound)}</button>
    <button class="clip-btn clip-fs" type="button" data-action="clip-full" data-id="${esc(p.id)}" aria-label="Play full screen with sound">${FS_SVG}</button></div>`;
}
const workClipHtml = (w) => `<div class="photo wk-clip"><video controls playsinline webkit-playsinline preload="metadata" poster="${safeImg(w.photos[0]?.src)}" ${safeClip(w.video.url) ? `src="${safeClip(w.video.url)}"` : ''} aria-label="Work clip, ${fmtDur(w.video.duration)}"></video><span class="clip-dur">${fmtDur(w.video.duration)}</span></div>`;
const composeClipHtml = (ph) => `<img src="${safeImg(ph.src)}" alt="Clip poster"><video class="cp2-vid" src="${safeClip(ph.clip.url)}" poster="${safeImg(ph.src)}" muted autoplay loop playsinline webkit-playsinline aria-label="Your clip, ${fmtDur(ph.clip.duration)}"></video><span class="clip-dur">${fmtDur(ph.clip.duration)}</span>`;
function clipJobHtml() {
  const j = S.compose.clipJob;
  if (j.stage === 'trim') {
    const max = Math.max(0, j.duration - CLIP_MAX_S), w = (CLIP_MAX_S / j.duration) * 100;
    return `<div class="cp2-trim" id="cp-preview"><video id="cp-trim-v" src="${safeClip(j.url)}" muted autoplay playsinline webkit-playsinline></video>
      <div class="trim-bar" aria-hidden="true"><span id="cp-trim-w" style="left:${(j.start / j.duration) * 100}%;width:${w}%"></span></div>
      <label for="cp-trim-r" class="sm" style="font-weight:600">Pick the 15 seconds to keep</label>
      <input type="range" id="cp-trim-r" min="0" max="${max.toFixed(1)}" step="0.1" value="${j.start.toFixed(1)}" aria-valuetext="Starts at ${fmtDur(j.start)}">
      <div class="row between xs muted"><span id="cp-trim-l">${fmtDur(j.start)} – ${fmtDur(j.start + CLIP_MAX_S)}</span><span>Video is ${fmtDur(j.duration)}</span></div>
      <div class="row" style="gap:8px"><button class="btn small" type="button" data-action="clip-cancel">Cancel</button><button class="btn gold small grow" type="button" data-action="clip-use">Use these 15 seconds</button></div></div>`;
  }
  return `<div class="cp2-clipjob" id="cp-preview" role="status"><b class="sm">Preparing your clip…</b><div class="prog"><span id="cp-clip-p" style="width:${j.pct || 0}%"></span></div><span class="xs muted">Keep this screen open. It takes about as long as the clip.</span></div>`;
}
const clipRerender = () => { if (document.querySelector('#view form[data-form="create-post"]')) updateComposePreview(); else render(); };
const onceEv = (el, ev, ms) => new Promise((res, rej) => { const t = setTimeout(() => { el.removeEventListener(ev, h); rej(new Error(ev + ' timeout')); }, ms); const h = () => { clearTimeout(t); el.removeEventListener('error', er); res(); }; const er = () => { clearTimeout(t); rej(new Error('video error')); }; el.addEventListener(ev, h, { once: true }); el.addEventListener('error', er, { once: true }); });
function clipVideo(url) { const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto'; v.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none'; document.body.append(v); v.src = url; return v; }
const dropVideo = (v) => { try { v.pause(); v.removeAttribute('src'); v.load(); } catch {} v.remove(); };
async function clipMeta(url) {
  const v = clipVideo(url);
  try {
    await onceEv(v, 'loadedmetadata', 12000);
    let dur = v.duration;
    if (!Number.isFinite(dur)) { v.currentTime = 1e7; await onceEv(v, 'durationchange', 5000).catch(() => {}); dur = v.duration; v.currentTime = 0; }
    if (!v.videoWidth || !Number.isFinite(dur) || dur <= 0) throw new Error('no video track');
    return { duration: dur, w: v.videoWidth, h: v.videoHeight };
  } finally { dropVideo(v); }
}
async function clipFrame(url, t, max = 1080) {
  const v = clipVideo(url);
  try {
    await onceEv(v, 'loadeddata', 12000);
    const at = Math.max(0, Math.min(t, (Number.isFinite(v.duration) ? v.duration : t + 1) - 0.1));
    if (Math.abs(v.currentTime - at) > 0.01) { v.currentTime = at; await onceEv(v, 'seeked', 8000); }
    const k = Math.min(1, max / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } finally { dropVideo(v); }
}
const clipMime = () => { if (typeof MediaRecorder === 'undefined') return null; return ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } }) || null; };
const canEncode = () => !!clipMime() && typeof HTMLCanvasElement !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream;
// Re-encode [start, start+len] to <= 720p at ~2.5 Mbps in real time (canvas + MediaRecorder). Audio rides along through WebAudio.
async function encodeClip(url, start, len, onProg) {
  const v = clipVideo(url); v.muted = false; let ac = null, stream = null;
  try {
    await onceEv(v, 'loadedmetadata', 12000);
    const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight), 720 / Math.min(v.videoWidth, v.videoHeight));
    const cw = Math.max(2, Math.round((v.videoWidth * k) / 2) * 2), ch = Math.max(2, Math.round((v.videoHeight * k) / 2) * 2);
    const c = document.createElement('canvas'); c.width = cw; c.height = ch; const g = c.getContext('2d');
    stream = c.captureStream(30);
    try { const AC = window.AudioContext || window.webkitAudioContext; ac = new AC(); const src = ac.createMediaElementSource(v), dst = ac.createMediaStreamDestination(); src.connect(dst); dst.stream.getAudioTracks().forEach((t) => stream.addTrack(t)); await ac.resume?.().catch?.(() => {}); } catch { v.muted = true; }
    const mime = clipMime(), rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2500000, audioBitsPerSecond: 96000 }), chunks = [];
    rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
    if (Math.abs(v.currentTime - start) > 0.01) { v.currentTime = start; await onceEv(v, 'seeked', 8000); }
    g.drawImage(v, 0, 0, cw, ch);
    try { await v.play(); } catch { v.muted = true; await v.play(); }
    rec.start(250); const t0 = v.currentTime;
    await new Promise((res) => {
      const stop = setTimeout(res, (len + 10) * 1000);
      const tick = () => { g.drawImage(v, 0, 0, cw, ch); onProg?.(Math.min(100, Math.round(((v.currentTime - start) / len) * 100)));
        if (v.ended || v.currentTime >= start + len) { clearTimeout(stop); return res(); }
        if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(tick); else requestAnimationFrame(tick); };
      tick();
    });
    const took = Math.min(len, v.currentTime - t0); v.pause();
    await new Promise((r) => { rec.onstop = r; rec.stop(); });
    const type = mime.split(';')[0], blob = new Blob(chunks, { type });
    if (!blob.size) throw new Error('empty clip');
    return { blob, mime: type, duration: Math.max(0.5, took) };
  } finally { stream?.getTracks().forEach((t) => t.stop()); ac?.close?.().catch?.(() => {}); dropVideo(v); }
}
async function pickClip(file) {
  if (file.size > CLIP_SRC_MAX_B) { toast('That video is too big. Pick a shorter clip.', true); return; }
  if (S.route !== 'compose') go('#/compose');
  const url = URL.createObjectURL(file); let meta;
  try { meta = await clipMeta(url); } catch { URL.revokeObjectURL(url); toast('This video can’t be played here. Try recording it again with the camera.', true); return; }
  const job = { url, file, duration: meta.duration, w: meta.w, h: meta.h, start: 0 };
  if (meta.duration > CLIP_MAX_S + 0.25) {
    if (!canEncode()) { URL.revokeObjectURL(url); toast(`Clips can be up to 15 seconds and this one is ${fmtDur(meta.duration)}. Trim it in your Photos app, then pick it again.`, true); return; }
    S.compose.clipJob = { ...job, stage: 'trim' }; clipRerender(); return;
  }
  await finishClip(job, 0, meta.duration);
}
async function finishClip(job, start, len) {
  len = Math.min(len, CLIP_MAX_S);
  const long = job.duration > CLIP_MAX_S + 0.25, big = job.file.size > CLIP_MAX_B, hiRes = Math.max(job.w, job.h) > 1280 || Math.min(job.w, job.h) > 720;
  const fail = (msg) => { S.compose.clipJob = null; URL.revokeObjectURL(job.url); clipRerender(); toast(msg, true); };
  let poster = null; try { poster = await clipFrame(job.url, start + len / 3); } catch (e) { console.warn(e); }
  let blob = job.file, mime = clipType(job.file.type || job.file.name?.split('.').pop()), dur = len;
  if ((long || big || hiRes || start > 0.05) && canEncode()) {
    S.compose.clipJob = { ...job, stage: 'work', pct: 0 }; clipRerender();
    try {
      const out = await encodeClip(job.url, start, len, (pct) => { if (S.compose.clipJob) S.compose.clipJob.pct = pct; const b = document.getElementById('cp-clip-p'); if (b) b.style.width = pct + '%'; });
      if (out.blob.size <= CLIP_MAX_B || out.blob.size < job.file.size) { blob = out.blob; mime = out.mime; dur = out.duration; }
    } catch (e) { console.warn('clip encode', e); if (long) return fail('Couldn’t prepare that clip here. Trim it to 15 seconds in your Photos app, then pick it again.'); }
  } else if (long) return fail('Clips can be up to 15 seconds. Trim it in your Photos app, then pick it again.');
  if (blob.size > CLIP_MAX_B) return fail(`That clip is ${(blob.size / 1048576).toFixed(0)} MB. Clips can be up to 10 MB: record a shorter clip or at 720p.`);
  if (!poster) { try { const u = URL.createObjectURL(blob); poster = await clipFrame(u, dur / 3); URL.revokeObjectURL(u); } catch { return fail('Couldn’t read a frame from that clip. Try another one.'); } }
  const url = blob === job.file ? job.url : URL.createObjectURL(blob); if (blob !== job.file) URL.revokeObjectURL(job.url);
  S.compose.clipJob = null;
  S.compose.photos = []; S.compose.photo = { type: 'video', src: poster, alt: 'Work clip', clip: { blob, url, duration: Math.round(Math.min(dur, CLIP_MAX_S) * 10) / 10, mime } };
  clipRerender(); aiFill();
}
ACTIONS['clip-cancel'] = () => { const j = S.compose.clipJob; if (j) URL.revokeObjectURL(j.url); S.compose.clipJob = null; clipRerender(); };
ACTIONS['clip-use'] = () => { const j = S.compose.clipJob; if (j && j.stage === 'trim') finishClip(j, j.start, CLIP_MAX_S); };
{ const cp = ACTIONS['clear-photo']; ACTIONS['clear-photo'] = (d) => { const c = S.compose.photo?.clip; if (c?.url) URL.revokeObjectURL(c.url); cp(d); }; }
document.addEventListener('input', (e) => {
  if (e.target.id !== 'cp-trim-r' || !S.compose.clipJob) return;
  const j = S.compose.clipJob; j.start = Math.max(0, Math.min(Number(e.target.value) || 0, j.duration - CLIP_MAX_S));
  const l = document.getElementById('cp-trim-l'); if (l) l.textContent = `${fmtDur(j.start)} – ${fmtDur(j.start + CLIP_MAX_S)}`;
  e.target.setAttribute('aria-valuetext', `Starts at ${fmtDur(j.start)}`);
  const w = document.getElementById('cp-trim-w'); if (w) w.style.left = `${(j.start / j.duration) * 100}%`;
  const v = document.getElementById('cp-trim-v'); if (v) { v.currentTime = j.start; v.play().catch(() => {}); }
});
document.addEventListener('timeupdate', (e) => {   // trim preview loops inside the chosen window
  const v = e.target; if (v.id !== 'cp-trim-v' || !S.compose.clipJob) return; const j = S.compose.clipJob;
  if (v.currentTime >= j.start + CLIP_MAX_S || v.currentTime < j.start - 0.3) { v.currentTime = j.start; v.play().catch(() => {}); }
}, true);
document.addEventListener('ended', (e) => { if (e.target.id === 'cp-trim-v' && S.compose.clipJob) { e.target.currentTime = S.compose.clipJob.start; e.target.play().catch(() => {}); } }, true);

// Feed playback: one clip plays at a time, muted unless the member turned sound on, only while >= 60% visible.
S.clipSound = false;
const CLIP_T = new Map();   // post id -> last time, so re-renders resume instead of restarting
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function syncClipUi() { document.querySelectorAll('.clip-snd').forEach((b) => { b.setAttribute('aria-pressed', String(!!S.clipSound)); b.setAttribute('aria-label', S.clipSound ? 'Mute' : 'Turn sound on'); b.innerHTML = SPK(!!S.clipSound); }); }
function clipPlay(v) {
  document.querySelectorAll('video[data-clip]').forEach((o) => { if (o !== v && !o.paused) o.pause(); });
  v.muted = !S.clipSound;
  const pr = v.play(); if (pr?.catch) pr.catch(() => { if (!v.muted) { v.muted = true; S.clipSound = false; syncClipUi(); v.play().catch(() => {}); } });
}
const clipIO = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((ents) => {
  for (const en of ents) { const v = en.target; if (en.isIntersecting && en.intersectionRatio >= 0.6) { if (!reduceMotion() || S.clipSound) clipPlay(v); } else if (!v.paused && document.fullscreenElement !== v) v.pause(); }
}, { threshold: [0, 0.6] }) : null;
let clipScan = 0;
new MutationObserver(() => { if (clipScan) return; clipScan = requestAnimationFrame(() => { clipScan = 0; document.querySelectorAll('video[data-clip]:not([data-io])').forEach((v) => { v.dataset.io = '1'; clipIO?.observe(v); }); }); }).observe(document.body, { childList: true, subtree: true });
document.addEventListener('loadedmetadata', (e) => {
  const v = e.target; if (v.tagName !== 'VIDEO' || !v.dataset.clip) return;
  const t = CLIP_T.get(v.dataset.id); if (t && Number.isFinite(v.duration) && t < v.duration) v.currentTime = t;
}, true);
document.addEventListener('timeupdate', (e) => { const v = e.target; if (v.dataset?.clip) CLIP_T.set(v.dataset.id, v.currentTime); }, true);
document.addEventListener('visibilitychange', () => { if (document.hidden) document.querySelectorAll('video[data-clip]').forEach((v) => v.pause()); });
function clipToggleSound(box) {
  S.clipSound = !S.clipSound; const v = box.querySelector('video');
  document.querySelectorAll('video[data-clip]').forEach((o) => { if (o !== v) o.muted = true; });
  if (v) { v.muted = !S.clipSound; if (v.paused) clipPlay(v); }
  syncClipUi();
}
ACTIONS['clip-sound'] = (d) => { const box = document.querySelector(`[data-clip-post="${CSS.escape(d.id)}"]`); if (box) clipToggleSound(box); };
ACTIONS['clip-full'] = (d) => {
  const v = document.querySelector(`[data-clip-post="${CSS.escape(d.id)}"] video`); if (!v) return;
  S.clipSound = true; v.muted = false; v.controls = true; syncClipUi();
  const off = () => { if (!document.fullscreenElement) { v.controls = false; document.removeEventListener('fullscreenchange', off); } };
  if (v.requestFullscreen) { v.requestFullscreen().then(() => document.addEventListener('fullscreenchange', off)).catch(() => {}); }
  else if (v.webkitEnterFullscreen) { v.addEventListener('webkitendfullscreen', () => { v.controls = false; }, { once: true }); v.webkitEnterFullscreen(); }
  clipPlay(v);
};
let clipTap = null;
document.addEventListener('click', (e) => {   // single tap = sound on/off, double tap = like (never unlikes)
  const box = e.target.closest?.('[data-clip-post]'); if (!box || e.target.closest('button')) return;
  e.preventDefault(); e.stopPropagation(); const id = box.dataset.clipPost;
  if (clipTap && clipTap.id === id) {
    clearTimeout(clipTap.t); clipTap = null;
    const burst = document.createElement('span'); burst.className = 'burst'; burst.innerHTML = icon('i-heart'); box.append(burst); setTimeout(() => burst.remove(), 800);
    const p = findPost(id); if (meId() && p && !p.liked) ACTIONS.like({ id });
    return;
  }
  clipTap = { id, t: setTimeout(() => { clipTap = null; clipToggleSound(box); }, 280) };
}, true);

// admin dashboard (v34) -------------------------------------------------------------------------------------------------
// Founder-only. The Admin entry and route show only when is_admin() says so; every number comes from admin_stats(), a
// SECURITY DEFINER function that checks private.admins first (migration 017). Aggregates only; test accounts excluded.
const ADM_ICON = '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>';
async function adminBoot() {
  if (!LIVE || !meId()) return;
  if (S.adminFor !== meId()) {
    S.adminFor = meId();
    S.isAdmin = await KallusAPI.adapter.sb.rpc('is_admin').then(({ data }) => data === true).catch(() => false);
  }
  touchActive();
}
// DAU/WAU/MAU signal: at most one call per user per day (America/Denver), remembered in localStorage.
function touchActive() {
  if (!LIVE || !meId()) return;
  const k = 'kallus.seen', v = `${meId()}|${new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' })}`;
  try { if (localStorage.getItem(k) === v) return; } catch {}
  KallusAPI.adapter.sb.rpc('touch_active').then(({ error }) => { if (!error) { try { localStorage.setItem(k, v); } catch {} } }).catch(() => {});
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.session) touchActive(); });
// Pageviews: route name only (never ids or tokens), referrer + utm_source on the first view, device class. No cookies, no
// ids; the worker adds country and a daily-rotating visitor hash. Skipped for Do Not Track / GPC, automation and http.
const HIT_PATH = { crew: '/vibe', crews: '/crews', u: '/profile', share: '/shared-passport', confirm: '/confirm', compose: '/new-post', auth: '/sign-in' };
function trackHit(r) {
  if (PREVIEW) return;   // v78: admin preview visits aren't counted
  try {
    if (location.protocol !== 'https:' || navigator.webdriver || navigator.globalPrivacyControl === true || navigator.doNotTrack === '1') return;
    const p = HIT_PATH[r] || `/${r}`, now = Date.now(), st = S.hit || (S.hit = { p: '', t: 0, first: true });
    if (st.p === p && now - st.t < 1500) return;
    st.p = p; st.t = now;
    const ua = navigator.userAgent, d = /iPad|Tablet/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'tablet' : /Mobi|iPhone|Android/i.test(ua) ? 'mobile' : 'desktop';
    const b = { p, d, s: !!S.session };
    if (st.first) { st.first = false; const q = new URLSearchParams(location.search); if (document.referrer) b.r = document.referrer; const u = q.get('utm_source') || q.get('ref'); if (u) b.u = u; }
    const body = JSON.stringify(b);
    if (!(navigator.sendBeacon && navigator.sendBeacon('/api/hit', new Blob([body], { type: 'application/json' })))) fetch('/api/hit', { method: 'POST', body, headers: { 'content-type': 'application/json' }, keepalive: true, credentials: 'omit' }).catch(() => {});
  } catch { /* never break navigation */ }
}
async function loadAdmin() {
  if (!LIVE || !S.isAdmin) return;
  const { data, error } = await KallusAPI.adapter.sb.rpc('admin_stats', { p_range: S.admRange || '30d' });
  if (error) { S.adm = { error: error.message || 'Could not load stats' }; return; }
  S.adm = data; S.admAt = Date.now();
  S.admFb = await KallusAPI.adminFeedback(50).catch(() => S.admFb || null);
  S.admAi = await KallusAPI.adapter.sb.rpc('admin_ai_quality').then(({ data: q, error: qe }) => (qe ? null : q)).catch(() => null);
}
const admN = (n) => { n = Number(n || 0); return n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}k` : String(n); };
function admDelta(d7, p7) {
  d7 = Number(d7 || 0); p7 = Number(p7 || 0);
  if (!d7 && !p7) return '<span class="adm-d flat">no change this week</span>';
  const pct = p7 ? Math.round(((d7 - p7) / p7) * 100) : null;
  const cls = d7 > p7 ? 'up' : d7 < p7 ? 'down' : 'flat';
  return `<span class="adm-d ${cls}">+${admN(d7)} this week${pct === null ? '' : ` · ${pct > 0 ? '▲' : pct < 0 ? '▼' : ''}${Math.abs(pct)}%`}</span>`;
}
function admTile(label, value, sub, cls = '') { return `<div class="adm-tile ${cls}"><div class="adm-l">${label}</div><div class="adm-v">${value}</div><div class="adm-s">${sub || '&nbsp;'}</div></div>`; }
// Inline SVG charts (no libraries; CSP script-src 'self').
function admChart(series, keys, { kind = 'line', h = 120 } = {}) {
  const W = 320, H = h, P = 4, n = series.length; if (!n) return '';
  const max = Math.max(1, ...series.flatMap((x) => keys.map((k) => Number(x[k.k] || 0))));
  const X = (i) => (n === 1 ? W / 2 : P + (i * (W - 2 * P)) / (n - 1)), Y = (v) => H - 18 - (Number(v || 0) / max) * (H - 34);
  let g = '';
  [0.5, 1].forEach((f) => { const y = Y(max * f); g += `<line x1="0" x2="${W}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" class="adm-grid"/>`; });
  if (kind === 'bar') {
    const bw = Math.max(1.5, (W - 2 * P) / n - (n > 60 ? 0.6 : 2));
    series.forEach((x, i) => { const v = Number(x[keys[0].k] || 0), y = Y(v), cx = P + ((W - 2 * P) / n) * (i + 0.5); if (v) g += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${(H - 18 - y).toFixed(1)}" rx="1.5" class="adm-bar ${keys[0].c}"/>`; });
  } else {
    keys.forEach((k, j) => {
      const pts = series.map((x, i) => `${X(i).toFixed(1)},${Y(x[k.k]).toFixed(1)}`);
      if (j === 0) g += `<polygon points="${X(0).toFixed(1)},${H - 18} ${pts.join(' ')} ${X(n - 1).toFixed(1)},${H - 18}" class="adm-area ${k.c}"/>`;
      g += `<polyline points="${pts.join(' ')}" class="adm-line ${k.c}" fill="none"/>`;
    });
  }
  const lab = (d) => fmtDate(d, { month: 'short', day: 'numeric' });
  g += `<text x="2" y="11" class="adm-ax">${admN(max)}</text><text x="2" y="${H - 4}" class="adm-ax">${lab(series[0].d)}</text><text x="${W - 2}" y="${H - 4}" class="adm-ax" text-anchor="end">${lab(series[n - 1].d)}</text>`;
  const sum = keys.map((k) => `${k.l}: ${series.reduce((a, x) => a + Number(x[k.k] || 0), 0)}`).join(', ');
  return `<svg class="adm-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(sum)}">${g}</svg>`;
}
function admList(rows, { label = (k) => k, total = null, empty: e = 'Nothing yet' } = {}) {
  if (!rows || !rows.length) return `<div class="xs muted adm-empty">${e}</div>`;
  const max = total || Math.max(...rows.map((r) => r.n), 1);
  return `<ol class="adm-list">${rows.map((r) => `<li><span class="adm-bg" style="width:${Math.max(3, Math.round((r.n / max) * 100))}%"></span><span class="adm-k">${label(r.k)}</span><b>${admN(r.n)}</b></li>`).join('')}</ol>`;
}
const admFlag = (cc) => (/^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map((c) => 127397 + c.charCodeAt(0))) : '🌐');
const admCountry = (cc) => { let n = cc; try { n = cc === '??' ? 'Unknown' : new Intl.DisplayNames(['en'], { type: 'region' }).of(cc); } catch {} return `${admFlag(cc)} ${esc(n)}`; };
function admAiCard() {
  const q = S.admAi; if (!q) return '';
  const pc = (n, t) => (t ? Math.round((n / t) * 100) : 0);
  const col = (w, label) => {
    const x = q[w] || {}, t = Number(x.total || 0);
    const a = pc(x.as_is, t), e = pc(x.edited, t), d = t ? Math.max(0, 100 - a - e) : 0;
    return `<div class="aiq-col"><div class="xs muted">${label}</div>
      <div class="aiq-big">${t ? `${a}%` : '–'}<small> kept as is</small></div>
      <div class="aiq-bar" role="img" aria-label="${a}% as is, ${e}% edited, ${d}% discarded"><i class="ok" style="width:${a}%"></i><i class="ed" style="width:${e}%"></i><i class="no" style="width:${d}%"></i></div>
      <div class="xs muted aiq-legend"><b>${a}%</b> as is · <b>${e}%</b> edited · <b>${d}%</b> discarded<br>${admN(t)} suggestion${t === 1 ? '' : 's'} judged · ${admN(x.members)} member${Number(x.members) === 1 ? '' : 's'}</div></div>`;
  };
  const feat = (w) => { const f = (q[w] || {}).features || {}; return [['fill', '✨ AI fill'], ['headline', '✨ Headline writer']].map(([k, l]) => ({ k: l, n: Number((f[k] || {}).uses || 0) })); };
  const trades = ((q.d30 || {}).top_trades || []).map((x) => ({ k: x.k, n: x.n })), pctOf = Object.fromEntries(((q.d30 || {}).top_trades || []).map((x) => [x.k, x.as_is_pct]));
  const none = !(q.d30 || {}).total;
  return `<section class="card adm-card aiq"><div class="adm-ch"><h3>✨ AI quality</h3><span class="xs muted">${admN(q.examples_ready)} kept caption${Number(q.examples_ready) === 1 ? '' : 's'} ready to learn from</span></div>
    ${none ? '<div class="xs muted adm-empty">No AI suggestions judged yet. They show up here once members post, edit or dismiss an AI fill or headline.</div>' : ''}
    <div class="aiq-cols">${col('d7', 'Last 7 days')}${col('d30', 'Last 30 days')}</div>
    <div class="adm-two" style="margin-top:12px">
      <div><div class="xs muted aiq-h">Uses · 7 days</div>${admList(feat('d7'), { label: esc, empty: 'No uses yet' })}</div>
      <div><div class="xs muted aiq-h">Uses · 30 days</div>${admList(feat('d30'), { label: esc, empty: 'No uses yet' })}</div>
    </div>
    <div class="xs muted aiq-h" style="margin-top:12px">Top trades · 30 days (uses, kept as is)</div>
    ${admList(trades, { label: (k) => `${esc(tradeLabel(k) || (k === 'other' ? 'Other / not set' : k))} <span class="xs muted">· ${Number(pctOf[k] || 0)}% as is</span>`, empty: 'No trades yet' })}
    ${admFeedback()}
  <p class="xs muted adm-foot">Kept as is = the member posted or saved the AI text unchanged. Rewrites from scratch count as discarded. Test accounts excluded.</p></section>`;
}
function viewAdmin() {
  const a = S.adm, range = S.admRange || '30d';
  const head = `<div class="adm-head"><div><h2>Kallus at a glance</h2><div class="xs muted">${a?.generated_at ? `Updated ${new Date(a.generated_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })} · test accounts excluded` : 'Loading…'}</div></div>
    <button class="iconbtn${S.admBusy ? ' spin' : ''}" type="button" data-action="adm-refresh" aria-label="Refresh"><svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg></button></div>
    <div class="seg adm-seg" role="group" aria-label="Range">${[['7d', '7 days'], ['30d', '30 days'], ['all', 'All time']].map(([k, l]) => `<button type="button" data-action="adm-range" data-range="${k}" aria-pressed="${range === k}">${l}</button>`).join('')}</div>`;
  if (!a) return `<div class="adm">${head}<div class="adm-grid">${skel(4)}</div></div>`;
  if (a.error) return `<div class="adm">${head}${empty(esc(a.error))}</div>`;
  const t = a.tiles || {}, T = (k) => t[k] || { total: 0, d7: 0, p7: 0 }, u = a.users || {}, act = a.active || {}, tr = a.traffic || {}, ser = a.series || [];
  const posts = { total: T('photos').total + T('clips').total, d7: T('photos').d7 + T('clips').d7, p7: T('photos').p7 + T('clips').p7 };
  const pct = (n) => (u.total ? `${Math.round((n / u.total) * 100)}%` : '–');
  const rl = range === 'all' ? 'all time' : `last ${range === '7d' ? '7' : '30'} days`;
  const sumS = (k) => ser.reduce((s, x) => s + Number(x[k] || 0), 0);
  return `<div class="adm${S.admBusy ? ' busy' : ''}">${head}
  <div class="adm-grid hero">
    ${admTile('Members', admN(u.total), admDelta(T('users').d7, T('users').p7), 'big')}
    ${admTile('Active today', admN(act.dau), `<span class="adm-d flat">${admN(act.wau)} this week · ${admN(act.mau)} this month</span>`, 'big')}
    ${admTile('Visitors today', admN(tr.today_uniques), `<span class="adm-d flat">${admN(tr.today)} page views</span>`, 'big')}
    ${admTile('Posts', admN(posts.total), admDelta(posts.d7, posts.p7), 'big')}
  </div>
  <div class="adm-sub xs muted">New members: <b>${admN(u.today)}</b> today · <b>${admN(u.d7)}</b> in 7 days · <b>${admN(u.d30)}</b> in 30 days · ${admN(u.workers)} workers, ${admN(u.employers)} employers</div>
  <section class="card adm-card"><div class="adm-ch"><h3>Sign-ups</h3><span class="xs muted">${sumS('signups')} · ${rl}</span></div>${admChart(ser, [{ k: 'signups', l: 'Sign-ups', c: 'gold' }], { kind: 'bar' })}</section>
  <section class="card adm-card"><div class="adm-ch"><h3>Daily active members</h3><span class="xs muted">WAU ${admN(act.wau)} · MAU ${admN(act.mau)}</span></div>${admChart(ser, [{ k: 'dau', l: 'Active', c: 'ok' }])}</section>
  <section class="card adm-card"><div class="adm-ch"><h3>Traffic</h3><span class="xs muted"><i class="adm-dot info"></i>Visits ${admN(tr.hits)} <i class="adm-dot gold"></i>Visitors ${admN(tr.visitors)}</span></div>${admChart(ser, [{ k: 'hits', l: 'Page views', c: 'info' }, { k: 'uniques', l: 'Visitors', c: 'gold' }])}
    <div class="xs muted" style="margin-top:6px">${tr.signed_in_pct == null ? 'No visits logged yet' : `${tr.signed_in_pct}% of page views from signed-in members`} · ${rl}</div></section>
  <div class="sec-h"><h3>Activity</h3><span class="xs muted">total · this week vs last</span></div>
  <div class="adm-grid">
    ${admTile('Feedback', admN((S.admFb || {}).total), S.admFb ? admDelta(S.admFb.d7, S.admFb.p7) : '')}
    ${admTile('Photos', admN(T('photos').total), admDelta(T('photos').d7, T('photos').p7))}
    ${admTile('Clips', admN(T('clips').total), admDelta(T('clips').d7, T('clips').p7))}
    ${admTile('Likes', admN(T('likes').total), admDelta(T('likes').d7, T('likes').p7))}
    ${admTile('Comments', admN(T('comments').total), admDelta(T('comments').d7, T('comments').p7))}
    ${admTile('Connections', admN(T('connections').total), `${admDelta(T('connections').d7, T('connections').p7)}${u.pending_connections ? `<span class="adm-d flat"> · ${u.pending_connections} pending</span>` : ''}`)}
    ${admTile('Crews made', admN(T('crews').total), `<span class="adm-d flat">${admN(u.crews_all)} crews in all</span>`)}
    ${admTile('Crew joins', admN(T('crew_members').total), admDelta(T('crew_members').d7, T('crew_members').p7))}
    ${admTile('Direct messages', admN(T('dms').total), admDelta(T('dms').d7, T('dms').p7))}
    ${admTile('Crew chat messages', admN(T('crew_msgs').total), admDelta(T('crew_msgs').d7, T('crew_msgs').p7))}
    ${admTile('Passport work entries', admN(T('work').total), admDelta(T('work').d7, T('work').p7))}
    ${admTile('Licenses &amp; certs', admN(T('licenses').total), admDelta(T('licenses').d7, T('licenses').p7))}
    ${admTile('Verified workers', admN(u.verified), `<span class="adm-d flat">${pct(u.verified)} of members</span>`)}
    ${admTile('✨ AI fills', admN(T('ai_fills').total), admDelta(T('ai_fills').d7, T('ai_fills').p7))}
    ${admTile('✨ AI headlines', admN(T('ai_headlines').total), admDelta(T('ai_headlines').d7, T('ai_headlines').p7))}
  </div>
  ${admAiCard()}
  <section class="card adm-card"><div class="adm-ch"><h3>Funnel</h3><span class="xs muted">share of everyone who signed up</span></div>
    <ol class="adm-funnel">${(a.funnel || []).map((f, i) => `<li><span class="adm-fb" style="width:${u.total ? Math.max(2, Math.round((f.n / u.total) * 100)) : 2}%"></span><span class="adm-k"><i>${i + 1}</i>${esc(f.k)}</span><b>${admN(f.n)} <small>${pct(f.n)}</small></b></li>`).join('')}</ol></section>
  <div class="adm-two">
    <section class="card adm-card"><h3>Top towns</h3>${admList(a.top_towns, { label: esc, empty: 'No towns yet' })}</section>
    <section class="card adm-card"><h3>Top trades</h3>${admList(a.top_trades, { label: (k) => esc(tradeLabel(k) || k), empty: 'No trades yet' })}</section>
  </div>
  <div class="sec-h"><h3>Where visitors come from</h3><span class="xs muted">${rl}</span></div>
  <div class="adm-two">
    <section class="card adm-card"><h3>Top pages</h3>${admList(tr.pages, { label: (k) => esc(k === '/vibe' || k === '/crew' ? '/proof' : k), empty: 'No visits yet' })}</section>
    <section class="card adm-card"><h3>Referrers</h3>${admList(tr.referrers, { label: esc, empty: 'No visits yet' })}</section>
    <section class="card adm-card"><h3>Countries</h3>${admList(tr.countries, { label: admCountry, empty: 'No visits yet' })}</section>
    <section class="card adm-card"><h3>Devices</h3>${admList(tr.devices, { label: (k) => esc(k[0].toUpperCase() + k.slice(1)), empty: 'No visits yet' })}</section>
    ${(tr.sources || []).length ? `<section class="card adm-card"><h3>Campaigns (utm_source)</h3>${admList(tr.sources, { label: esc })}</section>` : ''}
  </div>
  <div class="sec-h"><h3>Newest members</h3><span class="xs muted">${(a.recent || []).length} most recent</span></div>
  <section class="card adm-card adm-recent">${(a.recent || []).length ? `<ul>${a.recent.map((m) => `<li><div class="grow"><b class="sm">${esc(m.name || 'New member')}</b>${m.handle ? ` <span class="xs muted">@${esc(m.handle)}</span>` : ''}<div class="xs muted">${[m.trade ? esc(tradeLabel(m.trade) || m.trade) : (m.kind === 'employer' ? 'Employer' : ''), m.town ? esc(m.town) : '', m.onboarded ? '' : 'profile not finished'].filter(Boolean).join(' · ') || '—'}</div></div><span class="xs muted nw">${fmtDate(m.at, { month: 'short', day: 'numeric' })}</span></li>`).join('')}</ul>` : empty('No members yet')}</section>
  <p class="xs muted adm-foot">Counts only, never message content. Visitors are counted with a daily-rotating anonymous hash: no cookies, no IP addresses stored.</p>
  </div>`;
}
Object.assign(ACTIONS, {
  'adm-range': async (d) => { if (!['7d', '30d', 'all'].includes(d.range) || S.admRange === d.range) return; S.admRange = d.range; S.admBusy = true; render(); try { await loadAdmin(); } finally { S.admBusy = false; render(); } },
  'adm-refresh': async () => { if (S.admBusy) return; S.admBusy = true; render(); try { await loadAdmin(); toast('Stats updated'); } finally { S.admBusy = false; render(); } },
});

// new members (v35) ----------------------------------------------------------------------------------------------------------
// Server side: migration 018 (announce_new_member trigger, new_members(), people_near_me(), notification_prefs).
const nmPlace = (u) => [u.city, u.region].filter(Boolean).join(', ');
const nmWhy = (x) => (x.sameTown ? 'Same town' : x.near ? 'Within 50 miles' : x.sharedCrews ? `${x.sharedCrews} crew${x.sharedCrews > 1 ? 's' : ''} in common` : x.sameTrade ? 'Same trade' : 'On Kallus');
const nmWhen = (iso) => { const d = Math.floor((Date.now() - new Date(iso)) / 864e5); return d < 1 ? 'Joined today' : d === 1 ? 'Joined yesterday' : `Joined ${d} days ago`; };
function nmToggle(card = false) {
  if (!LIVE || !meId() || isEmployer()) return '';
  const on = S.prefNewMembers !== false;
  return `<div class="nm-set${card ? ' card-in' : ''}"><div class="grow"><b class="sm">New member alerts</b><div class="xs muted">${S.beta ? 'A bell alert when someone new joins Kallus' : 'A bell alert when someone joins from your town or trade'}</div></div><button class="nm-sw" type="button" role="switch" aria-checked="${on}" aria-label="New member alerts" data-action="pref-newmembers"><span></span></button></div>`;
}
function welcomeCard() {
  if (!meId() || isEmployer()) return '';
  const hide = new Set(pymkHidden());
  const list = (S.newMembers || []).filter((x) => x.user && !hide.has(x.user.id) && connState(x.user.id) !== 'connected');
  if (!list.length) return '';
  return `<section class="wc" aria-labelledby="h-wc"><div class="wc-h"><h3 id="h-wc">👋 New on Kallus</h3><a class="xs wc-all" href="#/everyone">See all</a></div><div class="wc-row">${list.map((x) => {
    const u = x.user, st = connState(u.id), place = nmPlace(u), bits = [tradeLabel(u.trade) || u.title, place].filter(Boolean).map(esc).join(' · ');
    return `<div class="wc-t"><button class="pcard-x" type="button" data-action="pymk-hide" data-id="${esc(u.id)}" aria-label="Hide ${esc(u.displayName)}">${icon('i-x')}</button>
      <a href="#/u/${esc(u.id)}" class="wc-l">${avBox(u.displayName, u.color, u.avatarUrl, 'lg')}<div class="sm name wc-n">${esc(u.displayName)}</div><div class="xs muted wc-b">${bits || 'New member'}</div><div class="xs wc-w">${nmWhen(x.joinedAt)}</div></a>
      <div class="wc-a">${st === 'outgoing' ? `<button class="follow" type="button" data-action="conn-cancel" data-id="${esc(u.id)}" data-name="${esc(u.displayName)}" aria-pressed="true">Pending</button>` : st === 'incoming' ? `<button class="follow gold" type="button" data-action="conn-accept" data-id="${esc(u.id)}" data-name="${esc(u.displayName)}">Accept</button>` : `<button class="follow gold" type="button" data-action="conn-add" data-id="${esc(u.id)}" data-name="${esc(u.displayName)}">Connect</button>`}${canMessage(u) ? `<button class="follow" type="button" data-action="say-hi" data-id="${esc(u.id)}">Say hi</button>` : ''}</div></div>`;
  }).join('')}</div></section>`;
}
async function loadNmPref() {
  if (!LIVE || !meId() || S.prefFor === meId()) return;
  S.prefFor = meId(); S.prefNewMembers = await Promise.resolve(KallusAPI.getNewMemberAlerts()).catch(() => true);
}
Object.assign(ACTIONS, {
  'say-hi': (d) => { S.dmPrefill = { userId: d.id, text: 'Welcome to Kallus!' }; go(`#/messages/to/${encodeURIComponent(d.id)}`); },
  'pref-newmembers': async () => {
    const on = !(S.prefNewMembers !== false); S.prefNewMembers = on; if (S.sheet?.key === 'notifs') rerenderSheet(); else render();
    const ok = await run(() => KallusAPI.setNewMemberAlerts(meId(), on), on ? (S.beta ? 'You’ll hear when new people join Kallus' : 'You’ll hear when new people join near you') : 'New member alerts are off');
    if (ok === undefined) { S.prefNewMembers = !on; if (S.sheet?.key === 'notifs') rerenderSheet(); else render(); }
  },
});

// beta everyone (v36) ------------------------------------------------------------------------------------------------------
// Employers are listed too, with an 'Employer' tag (migration 023).
// Server side: migration 019 (private.beta_mode + threshold in private.app_settings 'beta_mode_threshold', beta_status(),
// everyone_on_kallus(), beta-aware announce_new_member() and people_near_me()).
async function loadBeta() {
  if (!meId() || S.betaFor === meId()) return;
  try { const b = await KallusAPI.betaStatus(); S.beta = !!b?.beta; S.betaFor = meId(); } catch { /* keep last known */ }
}
function everyoneEntry() {
  return `<a class="card ev-entry" href="#/everyone"><span class="cicon sm">${icon('i-crew')}</span><span class="grow"><b class="sm">Everyone on Kallus</b><span class="xs muted">${S.beta ? 'See every member and say hi' : 'See all members'}</span></span><span class="muted" aria-hidden="true">›</span></a>`;
}
function viewEveryone() {
  if (!meId() || isEmployer()) return empty('This list is for members.');
  const L = S.everyone;
  if (!L) return skel(3);
  const row = (x) => { const u = x.user, why = x.sameTown ? 'Same town' : x.near ? 'Within 50 miles' : x.sameTrade ? 'Same trade' : '';
    return `<div class="prow-item ev-row">${av(u, 'sm')}<a class="grow ev-l" href="#/u/${esc(u.id)}"><div class="sm name ev-n"><span class="ell">${esc(u.displayName)}</span>${u.kind === 'employer' ? '<span class="pill emp tiny ev-emp">Company</span>' : ''}${hiringTag(u)}</div><div class="xs muted ell">${esc([tradeLabel(u.trade) || u.title, ...statusBits(u), nmPlace(u)].filter(Boolean).join(' · ')) || 'Member'}</div>${why ? `<div class="xs sres-why">${why}</div>` : ''}</a><div class="ev-a">${connectBtn(u, 'xs')}${messageBtn(u)}</div></div>`; };
  return `<div class="ev"><p class="sm muted ev-sub">${L.length ? (L.length === 1 ? '1 member on Kallus' : `${L.length} tradespeople and companies on Kallus`) : ''}</p>
    ${L.length ? `<div class="card nyl ev-list">${L.map(row).join('')}</div>` : '<div class="empty">No other members yet.</div>'}</div>`;
}

// onboarding help (v39) ----------------------------------------------------------------------------------------------------
// Server side: migration 020 (member_onboarding, get_started(), onboarding_mark(), feedback + admin_feedback(), ai_tick sets the AI flag).
const GS_STEPS = [['profile', 'Add your trade, town and status'], ['post', 'Post your first photo or clip'], ['ai', 'Try AI fill on a job photo'], ['connect', 'Connect with 3 people']];
async function refreshGS() {
  if (!LIVE || !meId()) { S.gs = null; return; }
  let g; try { g = await KallusAPI.getStarted(); } catch { return; }
  S.gs = g; maybeA2HS();
  if (g?.eligible && g.done >= 4 && !g.completed && !S.gsBusy) {   // all four done: say so once, then hide for good
    S.gsBusy = true; const show = !g.dismissed; if (show) S.gsCelebrate = true;
    try { S.gs = await KallusAPI.onboardingMark('complete'); } catch {} finally { S.gsBusy = false; }
    if (show) setTimeout(() => { S.gsCelebrate = false; if (S.route === 'crew' && !S.sheet) render(); }, 4500);
  }
}
const gsProgress = () => { const g = S.gs || { done: 0 }; return `<div class="gs-bar" role="progressbar" aria-valuemin="0" aria-valuemax="4" aria-valuenow="${g.done}" aria-label="${g.done} of 4 done"><i style="width:${g.done * 25}%"></i></div>`; };
function gsList() {
  const g = S.gs; if (!g) return '';
  return `<ol class="gs-list">${GS_STEPS.map(([k, l]) => { const on = !!g[k], extra = k === 'connect' && !on ? ` <span class="xs muted">· ${Math.min(g.connections || 0, 3)} of 3</span>` : '';
    return `<li><button type="button" class="gs-s${on ? ' on' : ''}" data-action="gs-step" data-step="${k}"><span class="gs-ck" aria-hidden="true">${on ? icon('i-check') : ''}</span><span class="gs-t">${l}${extra}</span><span class="gs-go" aria-hidden="true">›</span></button></li>`; }).join('')}</ol>`;
}
function getStartedCard() {
  const g = S.gs; if (!g || !g.eligible) return '';
  if (!S.gsCelebrate && (g.dismissed || g.completed)) return '';
  const all = g.done >= 4;
  return `<section class="gs${all ? ' all' : ''}" aria-labelledby="h-gs"><div class="gs-h"><h3 id="h-gs">${all ? 'You’re set 🎉' : 'Get started'}</h3><span class="gs-n">${all ? 'All done' : `${g.done} of 4`}</span><button class="gs-x" type="button" data-action="gs-hide" aria-label="Hide Get started">${icon('i-x')}</button></div>${gsProgress()}${all ? '<p class="xs muted gs-done">You’ve covered the basics. Welcome to Kallus.</p>' : gsList()}</section>`;
}
function getStartedRow() {
  const g = S.gs; if (!g || !g.eligible || g.completed) return '';
  return `<button class="card section me-jobs me-row" type="button" data-action="open-sheet" data-sheet="get-started"><span class="cicon sm">${icon('i-check')}</span><span class="grow"><b class="sm">Get started</b><span class="xs muted">${g.done >= 4 ? 'All done' : `${g.done} of 4 done`}</span></span><span aria-hidden="true">›</span></button>`;
}
// "What's on Kallus": three swipeable cards, once, right after onboarding
const INTRO = [['i-crew', 'Proof', 'Post photos and 15-second clips of your work. Like, comment and join crews.'], ['i-passport', 'Passport', 'Your finished jobs and licenses in one profile you own.'], ['i-search', 'Connect', 'Find and message tradespeople anywhere.']];
function introSheet() {
  return `<div class="grab" aria-hidden="true"></div><div class="intro"><div class="intro-top"><b class="sm">What’s on Kallus</b><button class="btn small ghost" type="button" data-action="close-sheet">Skip</button></div>
    <div class="intro-track" role="group" aria-roledescription="carousel" aria-label="What’s on Kallus" tabindex="0">${INTRO.map(([ic, t, p], i) => `<section class="intro-s" aria-label="${i + 1} of ${INTRO.length}"><span class="intro-ic">${icon(ic)}</span><h2>${t}</h2><p>${p}</p></section>`).join('')}</div>
    <div class="intro-dots" aria-hidden="true">${INTRO.map((_, i) => `<i${i === 0 ? ' class="on"' : ''}></i>`).join('')}</div>
    <button class="btn gold block" type="button" data-action="intro-next" id="intro-next">Next</button></div>`;
}
document.addEventListener('scroll', (e) => {
  const t = e.target; if (!t || !t.classList || !t.classList.contains('intro-track')) return;
  const i = Math.round(t.scrollLeft / Math.max(1, t.clientWidth));
  document.querySelectorAll('#sheet .intro-dots i').forEach((d, j) => d.classList.toggle('on', j === i));
  const b = document.getElementById('intro-next'); if (b) b.textContent = i >= INTRO.length - 1 ? 'Get started' : 'Next';
}, true);
// Add to Home Screen tip: iOS Safari only, not standalone, once
const isStandalone = () => navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
function isIosSafari() {
  const ua = navigator.userAgent || '', ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return ios && /Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|DuckDuckGo|FBAN|FBAV|Instagram|Line\//.test(ua);
}
function a2hsIll() {
  const share = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4M7 10H6a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
  const plus = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="M12 8v8M8 12h8"/></svg>';
  return `<div class="a2hs-ill" aria-hidden="true"><span class="a2hs-ic">${share}</span><span class="a2hs-ar">›</span><span class="a2hs-row"><span class="a2hs-ic sm">${plus}</span>Add to Home Screen</span></div>`;
}
function a2hsSheet() {
  return `${sheetHead('Add Kallus to your Home Screen')}<div class="a2hs">${a2hsIll()}
    <p class="sm">Tap <b>Share</b>, then <b>Add to Home Screen</b> so Kallus works like a normal app.</p><button class="btn gold block" type="button" data-action="close-sheet">Got it</button></div>`;
}
function maybeA2HS() {
  if (S.a2hsTimer || !LIVE || !meId() || !S.gs || S.gs.a2hs_seen || !isIosSafari() || isStandalone()) return;
  try { if (localStorage.getItem('kallus.a2hs')) return; } catch {}
  S.a2hsTimer = setTimeout(() => {
    S.a2hsTimer = null; if (S.sheet || S.route !== 'crew' || S.nearAfter || S.a2hsShown) return;
    S.a2hsShown = true; try { localStorage.setItem('kallus.a2hs', '1'); } catch {}
    if (S.gs) S.gs.a2hs_seen = true; Promise.resolve(KallusAPI.onboardingMark('a2hs')).catch(() => {});
    setState((x) => { x.sheet = { key: 'a2hs' }; });
  }, 2500);
}
// Report a problem
let swVer = '';
try { fetch('sw.js', { cache: 'no-store' }).then((r) => r.text()).then((t) => { const m = /kallus-live-v(\d+)/.exec(t); if (m) swVer = 'v' + m[1]; }).catch(() => {}); } catch {}
function appVersion() { const h = ((document.querySelector('script[src*="app.js"]') || {}).src || '').match(/[?&]v=([a-z0-9]+)/); return [swVer, h && h[1]].filter(Boolean).join(' · ') || 'unknown'; }
const deviceInfo = () => `${navigator.userAgent} | ${innerWidth}x${innerHeight}@${window.devicePixelRatio || 1}${isStandalone() ? ' | standalone' : ''}`.slice(0, 390);
window.addEventListener('hashchange', (e) => { try { const h = new URL(e.oldURL).hash; if (h && h !== location.hash) S.prevHash = h; } catch {} });
const reportRoute = () => (location.hash + (S.prevHash && S.prevHash !== location.hash ? ` (from ${S.prevHash})` : '')).slice(0, 190) || '#/crew';
document.addEventListener('change', (e) => { if (e.target && e.target.id === 'rp-f') { const f = e.target.files && e.target.files[0]; const n = document.getElementById('rp-fn'); if (n) n.textContent = f ? f.name : 'Optional'; } });
FORMS.feedback = async (fd) => {
  const body = String(fd.get('body') || '').trim(); if (!body) { toast('Write a few words first', true); return; }
  const f = fd.get('shot'); let photo = null;
  if (f && f.size) {
    if (!/^image\//.test(f.type)) { toast('Pick an image file', true); return; }
    if (f.size > 15 * 1024 * 1024) { toast('That photo is too large. Pick one under 15 MB.', true); return; }
    photo = await run(() => readPhoto(f, 1280)); if (!photo) return;
    if (dataUrlToBlob(photo).size > 3 * 1024 * 1024) { toast('That photo is still too large. Try a smaller one.', true); return; }
  }
  const ok = await run(() => KallusAPI.submitFeedback(meId(), { body, route: reportRoute(), version: appVersion(), ua: deviceInfo(), photo }), 'Thanks. We got your report.');
  if (ok !== undefined) closeSheet();
};
const fep = FORMS['edit-profile']; if (fep) FORMS['edit-profile'] = async (...a) => { const r = await fep(...a); refreshGS().then(() => { if (S.route === 'crew' || S.route === 'me') render(); }); return r; };
Object.assign(ACTIONS, {
  'gs-hide': () => { if (S.gs) S.gs.dismissed = true; S.gsCelebrate = false; render(); Promise.resolve(KallusAPI.onboardingMark('dismiss')).catch(() => {}); },
  'gs-step': (d) => {
    const k = d.step; if (k === 'profile') { setState((x) => { x.sheet = { key: 'edit-profile', focus: 'status' }; }); return; }
    S.sheet = null; if (k === 'ai') S.compose.aiHint = true;
    go(k === 'connect' ? '#/everyone' : '#/compose');
  },
  'intro-next': () => {
    const t = document.querySelector('#sheet .intro-track'); if (!t) return;
    const i = Math.round(t.scrollLeft / Math.max(1, t.clientWidth));
    if (i >= INTRO.length - 1) closeSheet(); else t.scrollTo({ left: (i + 1) * t.clientWidth, behavior: 'smooth' });
  },
});
// Admin: Feedback section (newest first) + tile
const shortUA = (ua = '') => { const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '', br = /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : ''; return [os, br].filter(Boolean).join(' · ') || 'Unknown device'; };
function admFeedback() {
  const f = S.admFb; if (!f) return '';
  const rows = f.rows || [];
  return `<div class="sec-h" id="adm-feedback"><h3>Feedback</h3><span class="xs muted">${admN(f.total)} total · newest first</span></div>
  <section class="card adm-card adm-fk">${rows.length ? `<ul>${rows.map((r) => `<li><div class="grow"><div class="adm-fk-h"><b class="sm">${esc(r.name || 'Member')}</b>${r.handle ? ` <span class="xs muted">@${esc(r.handle)}</span>` : ''}<span class="xs muted adm-fk-when">${ago(r.created_at)} ago</span></div><p class="sm adm-fk-t">${esc(r.body)}</p><div class="xs muted adm-fk-m" title="${esc(r.user_agent || '')}">${esc(r.app_version || '–')} · ${esc(r.route || '')} · ${esc(shortUA(r.user_agent))}</div></div>${r.url ? `<a class="adm-fk-th" href="${esc(r.url)}" target="_blank" rel="noopener"><img src="${esc(r.url)}" alt="Screenshot from ${esc(r.name || 'member')}" loading="lazy"></a>` : ''}</li>`).join('')}</ul>` : '<div class="xs muted adm-empty">No feedback yet</div>'}</section>`;
}

// How Kallus works: stays available after the checklist is finished or hidden
const helpRow = () => !meId() ? '' : `<button class="card section me-jobs me-row" type="button" data-action="go-help"><span class="cicon sm"><b aria-hidden="true">?</b></span><span class="grow"><b class="sm">How Kallus works</b><span class="xs muted">What’s here and how to get started</span></span><span aria-hidden="true">›</span></button>`;
// How Kallus works (v49): public walkthrough (signed out too) + the signed-in steps, iPhone tip and Report a problem below it
const hpRows = (n) => Array.from({ length: n }, (_, i) => `<rect x="40" y="${16 + i * 11}" width="16" height="7" rx="1.5"/><rect x="64" y="${16 + i * 11}" width="16" height="7" rx="1.5"/>`).join('');
const HP_SCENES = {
  panel: `<rect width="120" height="90" fill="#cfc7b6"/><rect x="30" y="8" width="60" height="74" rx="4" fill="#ebe7dc" stroke="#8f897d" stroke-width="2"/><g fill="#3f3a32">${hpRows(6)}</g><rect x="58" y="14" width="3" height="62" fill="#a8843f"/>`,
  pipe: `<rect width="120" height="90" fill="#cdd5d6"/><path d="M8 66H58V30H112" fill="none" stroke="#b87333" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 80H88V46" fill="none" stroke="#9c5f2a" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="58" cy="66" r="6" fill="#d89a5d"/><circle cx="58" cy="30" r="6" fill="#d89a5d"/>`,
  frame: `<rect width="120" height="90" fill="#dcd3bf"/><g fill="#c9a463" stroke="#a8843f" stroke-width="1.5"><rect x="12" y="10" width="8" height="70"/><rect x="34" y="10" width="8" height="70"/><rect x="56" y="10" width="8" height="70"/><rect x="78" y="10" width="8" height="70"/><rect x="100" y="10" width="8" height="70"/><rect x="8" y="8" width="104" height="9"/><rect x="8" y="72" width="104" height="9"/></g>`,
};
const hpPh = (k, c = '') => `<svg class="hp-ph ${c}" viewBox="0 0 120 90" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">${HP_SCENES[k]}</svg>`;
const hpWho = (right = '') => `<div class="hp-who">${avBox('Marcus R.', '#c9a463', null, 'sm')}<div class="grow" style="min-width:0"><div class="hp-nm"><b>Marcus R.</b>${seal(true)}</div><div class="xs muted">Electrician · Bozeman, MT</div></div>${right}</div>`;
const HP_WALK = [
  ['Proof', 'Post your work.', 'Snap a photo of a job and post it. Other tradespeople cheer it on and talk with you. Think Instagram, built for the trades.',
    `<div class="hp-m" aria-hidden="true">${hpWho()}${hpPh('panel', 'wide')}<div class="hp-act"><span class="hp-i2">${icon('i-heart')}</span><span class="hp-i2">${icon('i-comment')}</span><span class="xs muted">Liked by <b>Dan</b> and <b>12 others</b></span></div><p class="sm hp-cap"><b>Marcus R.</b> 200A panel swap done. Every breaker labeled.</p></div>`],
  ['Passport', 'Every job goes in your Passport.', 'It’s the story of what you’ve built. It’s yours forever, no matter who you work for or where you go. Post 3 jobs and confirm your email to get the gold Verified check.',
    `<div class="hp-m" aria-hidden="true">${hpWho('<span class="pill gold">Verified</span>')}<ul class="hp-ck"><li><span class="k">${icon('i-check')}</span>Email confirmed</li><li><span class="k">${icon('i-check')}</span>3 jobs posted</li></ul><div class="hp-tiles">${hpPh('panel')}${hpPh('pipe')}${hpPh('frame')}</div></div>`],
  ['Worked with', 'Get the job confirmed.', 'Tag the company you did a job for. They tap Confirm and the job gets a “Confirmed by” badge, so everyone knows it’s real.',
    `<div class="hp-m" aria-hidden="true"><div class="coreq hp-req"><div class="sm"><b>Marcus R.</b> says he worked with you</div><div class="row" style="gap:8px;margin-top:8px"><span class="btn small gold">Confirm</span><span class="btn small">Not us</span></div></div><div class="hp-arrow">↓</div><div class="hp-ww"><div class="hp-ww-t">${hpPh('pipe')}<span class="reel-c">${icon('i-shield')}</span></div><div class="ww"><div class="ww-l">${icon('i-crew')}<span class="sm">Worked with <b>Summit Builders</b></span></div><div class="ww-st ok">${icon('i-shield')}<span>Confirmed by <b>Summit Builders</b></span></div></div></div></div>`],
  ['Tradesperson', 'Everyone joins as a tradesperson.', 'Set your status: Self-employed, Employed, Open to work or Taking jobs. Need help on a job? Flip on Hiring and post jobs.',
    `<div class="hp-m" aria-hidden="true"><div class="hp-chips">${Object.values(WORK_STATUS).map((l) => `<span class="chip${l === 'Taking jobs' ? ' on' : ''}">${l}</span>`).join('')}</div><div class="hp-hire"><span class="grow"><b class="sm">I’m hiring</b> <span class="pill gold tiny">Hiring</span><span class="xs muted" style="display:block">Post jobs and show a Hiring tag</span></span><span class="switch"><input type="checkbox" checked disabled tabindex="-1"><span class="tr"></span></span></div></div>`],
  ['AI help', 'AI writes your caption.', 'Add a job photo and AI drafts the caption for you. Edit it or keep it as is.',
    `<div class="hp-m" aria-hidden="true"><div class="hp-ai">${hpPh('pipe')}<div class="grow" style="min-width:0"><span class="ai-chip">✨ AI fill</span><div class="hp-capbox sm">Copper supply roughed in and pressure tested. Ready for inspection.</div></div></div></div>`],
];
function viewHelp() {
  const g = S.gs || {}, out = !meId();
  const bar = out ? `<div class="hp-bar"><a class="hp-logo" href="#/auth" aria-label="Kallus, sign in"><svg width="26" height="26" aria-hidden="true"><use href="#i-logo"/></svg><span class="wordmark">KALLUS</span></a><button class="btn small" type="button" data-action="help-signin">Sign in</button></div>` : '';
  const lead = `<header class="hp-lead">${out ? '<h1>How Kallus works</h1>' : ''}<p class="hp-tag">Show your work. Build your Passport. Get found.</p><p class="hp-one">Your reputation should travel as far as your skills do.</p></header>`;
  const walk = HP_WALK.map(([k, h, p, m]) => `<section class="card section hp-s hp-w" aria-label="${k}"><div class="kicker">${k}</div><h2>${h}</h2><p class="hp-p">${p}</p>${m}</section>`).join('');
  const end = `<section class="hp-end" aria-label="In short"><p>Build it.</p><p>Show it.</p><p>Keep it.</p><p>Get confirmed.</p><p class="g">Get more work.</p></section>`;
  const cta = out ? `<section class="card section hp-s hp-cta"><button class="btn gold block" type="button" data-action="help-join">Create your free account</button><button class="btn block" type="button" data-action="try-demo" style="margin-top:10px">Try the demo</button><p class="xs muted" style="margin:10px 0 0;text-align:center">The demo uses invented people and data and stays in this browser.</p></section>` : '';
  const steps = out || isEmployer() ? '' : `<section class="card section hp-s"><h3>Get started</h3><ol class="hp-list">${GS_STEPS.map(([k, l], i) => { const on = !!g[k];
    return `<li><button type="button" class="hp-step${on ? ' on' : ''}" data-action="gs-step" data-step="${k}"><span class="hp-n" aria-hidden="true">${on ? icon('i-check') : i + 1}</span><span class="hp-t">${l}</span><span class="gs-go" aria-hidden="true">›</span></button></li>`; }).join('')}</ol></section>`;
  const a2 = out ? '' : `<section class="card section hp-s"><h3>On iPhone</h3><p class="sm muted hp-p">Add Kallus to your Home Screen so it works like a normal app.</p>${a2hsIll()}<p class="sm hp-p">Tap <b>Share</b>, then <b>Add to Home Screen</b>.</p></section>`;
  const rp = LIVE && !out ? `<section class="card section hp-s"><h3>Something not working?</h3><p class="sm muted hp-p">Tell us what happened and we’ll look into it.</p><button class="btn gold block" type="button" data-action="open-sheet" data-sheet="feedback">Report a problem</button></section>` : '';
  return `<div class="hp">${bar}${lead}${walk}${end}${cta}${steps}${a2}${rp}</div>`;
}
Object.assign(ACTIONS, { 'go-help': () => { S.sheet = null; go('#/help'); }, 'help-join': () => { S.authTab = 'signup'; S.authMsg = null; go('#/auth'); }, 'help-signin': () => { S.authTab = 'signin'; S.authMsg = null; go('#/auth'); } });


// ---- App Store safety (appstore-safety): moderation queue, comment/crew reports, blocked list, suspension notice,
// in-app account deletion, legal links, text filter v2 (mirrors public.kallus_text_level, migration 028). -----------------
async function hasConsent() {
  try { const rows = await sbCall((sb) => sb.from('user_consents').select('terms_version').eq('terms_version', TERMS_VERSION).limit(1)); return (rows || []).length > 0; }
  catch (e) { console.warn('consent check', e); return undefined; }
}
function viewConsent() {
  return '<div style="max-width:420px;margin:0 auto;padding-top:24px"><div class="au-head"><svg width="40" height="40" aria-hidden="true"><use href="#i-logo"/></svg><div class="wordmark" style="font-size:24px;margin-top:4px">KALLUS</div></div>'
    + '<form data-form="accept-terms" class="card section stack consent-card" novalidate><h2 style="margin:0">One quick thing</h2>'
    + '<p class="sm" style="margin:0">Kallus is for people 16 and older. We’ve also updated our Terms and Privacy Policy. Please confirm to keep going. It takes a second.</p>'
    + '<div class="agree-box">' + agreeRow('ct-agree') + '</div>'
    + '<button class="btn gold block" type="submit">Continue</button>'
    + '<button class="btn ghost block" type="button" data-action="sign-out">Sign out</button></form>'
    + '<nav class="legal-links au-legal" aria-label="Legal"><a href="/terms" target="_blank" rel="noopener">Terms</a><span aria-hidden="true">·</span><a href="/privacy" target="_blank" rel="noopener">Privacy</a><span aria-hidden="true">·</span><a href="/support" target="_blank" rel="noopener">Support</a></nav></div>';
}
VIEWS.consent = viewConsent;
Object.assign(FORMS, {
  'accept-terms': async (fd, form) => {
    if (!agreeCheck(form)) return;
    const ok = await run(() => sbCall((sb) => sb.rpc('accept_terms', { p_version: TERMS_VERSION })));
    if (ok === undefined) return;
    S.consentOk = true; route();
  },
});
const LEGAL = { privacy: '/privacy', terms: '/terms', support: '/support', email: 'support@kallus.app' };
const legalLinks = (cls = 'legal-links') => '<nav class="' + cls + '" aria-label="Legal"><a href="' + LEGAL.terms + '">Terms</a><span aria-hidden="true">·</span><a href="' + LEGAL.privacy + '">Privacy</a><span aria-hidden="true">·</span><a href="' + LEGAL.support + '">Support</a></nav>';
/** 0 clean, 1 profanity (blocked at save, flagged in chat), 2 slurs/hate (blocked everywhere). Same rules as the database. */
function textLevel(t) {
  if (!t || !String(t).trim()) return 0;
  const parts = String(t).toLowerCase().split(/[\s,;:?()"/\\[\]{}<>]+/); const toks = []; let run = '';
  const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i', '|': 'l', '*': 'u' };
  for (let tok of parts) {
    tok = tok.replace(/[.!?]+$/, '');
    if (/[a-z]/.test(tok)) tok = tok.replace(/[0134578@$!|*]/g, (c) => LEET[c]);
    tok = tok.replace(/[^a-z]/g, ''); if (!tok) continue;
    if (tok.length === 1) { run += tok; continue; }
    if (run.length >= 3) toks.push(run); run = ''; toks.push(tok);
  }
  if (run.length >= 3) toks.push(run);
  const joined = toks.join('');
  if (joined.includes('heilhitler') || joined.includes('siegheil')) return 2;
  const sevSub = ['nigger', 'nigga', 'faggot', 'fagot', 'wetback'], sevWord = /^(kikes?|chinks?|spics?|gooks?|kkk|nazis?|hitler)$/;
  const profSub = ['fuck', 'motherf', 'cocksuck', 'asshole', 'dickhead', 'jizz', 'bitch', 'whore', 'porn', 'cunt'], profCol = ['fuck', 'motherf', 'cocksuck', 'dickhead', 'bitch', 'whore', 'porn', 'cunt'];
  const profWord = /^((bull|horse|dip|ape)?shits?|shitty|shithead|shitheads|sluts?|pussy|pussies|twats?|wank|wanker|wankers|nsfw|xxx|sex|anal|ass|tits|fags?|homos?|dykes?|fck|fuk|fukin|retards?|retarded|rape|raped|rapist)$/;
  let lvl = 0;
  for (const tok of toks) {
    if (sevWord.test(tok) || sevSub.some((s) => tok.includes(s))) return 2;
    if (!lvl && (profWord.test(tok) || profSub.some((s) => tok.includes(s)) || profCol.some((s) => tok.replace(/(.)\1+/g, '$1').includes(s)))) lvl = 1;
  }
  return lvl;
}
crewTextBlocked = (t) => textLevel(t) >= 1;   // comments, crews, usernames, chat warnings: same rules as the server now
const BAD_WORDING = 'That wording isn’t allowed on Kallus. Try something else.';
{ const cp = FORMS['create-post']; FORMS['create-post'] = async (fd, form) => { if (textLevel(fd.get('body')) || textLevel(String(fd.get('tags') || '')) || textLevel(String(fd.get('ppDesc') || ''))) { toast(BAD_WORDING, true); return; } return cp(fd, form); }; }

const sbx = () => KallusAPI.adapter?.sb;
async function sbCall(fn) { const { data, error } = await fn(sbx()); if (error) throw new Error(error.code === '23505' ? 'You already reported this' : error.message); return data; }
async function accountFn(body) {
  const tok = (await KallusAPI.getSession())?.access_token; if (!tok) throw new Error('Sign in first');
  const r = await fetch(CONFIG.supabaseUrl + '/functions/v1/kallus-account', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', apikey: CONFIG.supabaseAnonKey }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error(j.error || 'Something went wrong'); e.admin = !!j.admin; throw e; } return j;
}

// member status (suspension) + admin badge, loaded once per session
async function loadModStatus() {
  if (!LIVE || !meId() || S.modLoading) return; S.modLoading = true;
  try {
    S.modStatus = await sbCall((sb) => sb.rpc('my_moderation_status')).catch(() => null);
    if (S.isAdmin) S.admOpen = await sbCall((sb) => sb.rpc('admin_open_reports')).catch(() => null);
  } finally { S.modLoaded = meId(); S.modLoading = false; render(); }
}
const ensureMod = () => { if (LIVE && meId() && S.modLoaded !== meId() && !S.modLoading) setTimeout(loadModStatus, 0); };
const suspendedBanner = () => (S.modStatus?.suspended ? '<section class="card section susp-banner" role="alert"><b>Your account is suspended</b><p class="sm" style="margin:4px 0 0">You can still look around, but you can’t post, comment or message right now. Questions? Email <a href="mailto:' + LEGAL.email + '">' + LEGAL.email + '</a>.</p></section>' : '');

// Admin: reports queue ----------------------------------------------------------------------------------------------------
const REP_KIND = { post: 'Post', user: 'Person', comment: 'Comment', crew: 'Crew' };
async function loadReports() {
  if (!LIVE || !S.isAdmin) return;
  try { const d = await sbCall((sb) => sb.rpc('admin_reports', { p_status: S.admRepTab || 'open', p_limit: 100 })); S.admRep = d; S.admOpen = d.open; }
  catch (e) { S.admRep = { error: e.message }; }
}
{ const la = loadAdmin; loadAdmin = async () => { await Promise.all([la(), loadReports()]); }; }
const repWho = (u) => (u ? avBox(u.name, u.color, pubUrl(u.avatar), 'sm') + '<span class="grow" style="min-width:0"><b class="sm">' + esc(u.name || 'Member') + '</b>' + (u.handle ? ' <span class="xs muted">@' + esc(u.handle) + '</span>' : '') + (u.suspended ? ' <span class="pill bad tiny">Suspended</span>' : '') + '</span>' : '<span class="xs muted">Deleted account</span>');
function repCard(r) {
  const t = r.target || {}, a = t.author || null, open = r.status === 'open';
  const btn = (act, label, extra = '', cls = 'ghost') => '<button class="btn small ' + cls + '" type="button" data-action="' + act + '" data-kind="' + r.kind + '" data-id="' + esc(r.id) + '" data-target="' + esc(t.id || '') + '"' + extra + '>' + label + '</button>';
  let preview = '';
  if (r.kind === 'post') preview = (t.photo ? '<img class="rep-img" src="' + esc(pubUrl(t.photo)) + '" alt="Reported photo" loading="lazy">' : t.video ? '<div class="rep-img rep-vid xs muted">Video clip</div>' : '') + '<div class="sm rep-body">' + (t.body ? esc(t.body) : '<span class="muted">No caption</span>') + '</div>' + (t.hidden ? '<span class="pill tiny">Hidden</span>' : '');
  else if (r.kind === 'comment') preview = '<div class="sm rep-body">“' + esc(t.body || '') + '”</div>';
  else if (r.kind === 'crew') preview = '<div class="sm rep-body"><b>' + esc(t.title || '') + '</b>' + (t.body ? ' · ' + esc(t.body) : '') + '</div>';
  else preview = '<div class="sm rep-body">' + esc([t.title, t.body].filter(Boolean).join(' · ') || 'Profile') + '</div>';
  const acts = [];
  if (r.kind === 'post') { acts.push(btn('adm-post-hide', t.hidden ? 'Restore' : 'Hide', ' data-hidden="' + (t.hidden ? '0' : '1') + '"')); acts.push(btn('adm-post-remove', 'Remove post', '', 'danger')); }
  if (r.kind === 'comment') acts.push(btn('adm-comment-remove', 'Remove comment', '', 'danger'));
  if (r.kind === 'crew' && !t.system) acts.push(btn('adm-crew-remove', 'Remove crew', '', 'danger'));
  if (a && !a.admin) acts.push('<button class="btn small ' + (a.suspended ? 'ghost' : 'danger') + '" type="button" data-action="adm-suspend" data-user="' + esc(a.id) + '" data-name="' + esc(a.name || '') + '" data-on="' + (a.suspended ? '0' : '1') + '">' + (a.suspended ? 'Unsuspend' : 'Suspend ' + esc((a.name || 'member').split(' ')[0])) + '</button>');
  if (open) acts.push(btn('adm-dismiss', 'Dismiss', ' data-status="dismissed"'));
  else acts.push(btn('adm-dismiss', 'Reopen', ' data-status="open"'));
  return '<article class="card rep-card' + (open ? ' open' : '') + '" data-rep="' + esc(r.id) + '"><div class="row between rep-top"><span class="pill ' + (open ? 'bad' : '') + ' tiny">' + REP_KIND[r.kind] + '</span><span class="xs muted">' + esc(REPORT_REASONS[r.reason] || r.reason) + ' · ' + ago(r.created_at) + (r.reports_on_target > 1 ? ' · ' + r.reports_on_target + ' reports' : '') + '</span></div>'
    + '<div class="row rep-who" style="gap:8px">' + repWho(a) + '</div>' + preview
    + (r.note ? '<p class="xs rep-note">Reporter’s note: ' + esc(r.note) + '</p>' : '')
    + '<div class="xs muted rep-by">Reported by ' + esc(r.reporter?.name || 'a member') + (open ? '' : ' · ' + (r.status === 'actioned' ? 'Action taken' : 'Dismissed')) + '</div>'
    + '<div class="row wrap rep-acts">' + acts.join('') + '</div></article>';
}
function reportsSection() {
  const d = S.admRep, tab = S.admRepTab || 'open', n = Number(S.admOpen || 0);
  const seg = '<div class="seg adm-seg" role="group" aria-label="Report status">' + [['open', 'Open'], ['dismissed', 'Dismissed'], ['actioned', 'Action taken']].map(([k, l]) => '<button type="button" data-action="adm-rep-tab" data-tab="' + k + '" aria-pressed="' + (tab === k) + '">' + l + (k === 'open' && n ? ' <span class="cnt">' + n + '</span>' : '') + '</button>').join('') + '</div>';
  const body = !d ? skel(2) : d.error ? empty(esc(d.error)) : d.rows.length ? '<div class="stack">' + d.rows.map(repCard).join('') + '</div>' : empty(tab === 'open' ? 'No open reports. Nice and quiet.' : 'Nothing here yet.');
  return '<section class="adm-reports" id="adm-reports"><div class="row between"><h2 style="margin:0">Reports' + (n ? ' <span class="pill bad">' + n + ' open</span>' : '') + '</h2></div><p class="xs muted" style="margin:2px 0 10px">Act on every report within 24 hours. Hide or remove the content, suspend the person, or dismiss it.</p>' + seg + body + '</section>';
}
{ const va = VIEWS.admin; VIEWS.admin = () => (S.isAdmin ? reportsSection() : '') + va(); }
async function admDo(fn, ok) { const r = await run(fn, ok); if (r !== undefined) { await loadReports(); render(); } return r; }
Object.assign(ACTIONS, {
  'adm-rep-tab': async (d) => { S.admRepTab = d.tab; S.admRep = null; render(); await loadReports(); render(); },
  'adm-dismiss': (d) => admDo(() => sbCall((sb) => sb.rpc('admin_resolve_report', { p_kind: d.kind, p_id: d.id, p_status: d.status })), d.status === 'open' ? 'Report reopened' : 'Report dismissed'),
  'adm-post-hide': (d) => admDo(() => sbCall((sb) => sb.rpc('admin_set_post_hidden', { p_post: d.target, p_hidden: d.hidden === '1' })), d.hidden === '1' ? 'Post hidden' : 'Post restored'),
  'adm-post-remove': (d) => { if (!confirm('Remove this post for everyone? This can’t be undone.')) return; return admDo(() => accountFn({ action: 'admin_remove_post', post_id: d.target }), 'Post removed'); },
  'adm-comment-remove': (d) => { if (!confirm('Remove this comment for everyone?')) return; return admDo(async () => { await sbCall((sb) => sb.rpc('admin_remove_comment', { p_comment: d.target })); }, 'Comment removed'); },
  'adm-crew-remove': (d) => { if (!confirm('Remove this crew for everyone?')) return; return admDo(async () => { await sbCall((sb) => sb.rpc('admin_remove_crew', { p_crew: d.target })); }, 'Crew removed'); },
  'adm-suspend': (d) => { const on = d.on === '1'; if (on && !confirm('Suspend ' + (d.name || 'this member') + '? They won’t be able to post, comment or message until you unsuspend them.')) return; return admDo(async () => { await sbCall((sb) => sb.rpc('admin_set_suspended', { p_user: d.user, p_on: on, p_reason: null })); }, on ? 'Suspended' : 'Unsuspended'); },
});

// Reporting comments and crews ---------------------------------------------------------------------------------------------
{ const ci = commentItem; commentItem = (c, ownerId, reply = false) => { const h = ci(c, ownerId, reply); if (!LIVE || !meId() || c.authorId === meId()) return h; return h.replace('</div></div>\n    <button class="cheart"', '<button class="clink" type="button" data-action="open-sheet-x" data-sheet="report-comment" data-id="' + esc(c.id) + '" data-name="' + esc(c.author?.displayName || '') + '">Report</button></div></div>\n    <button class="cheart"'); }; }
{ const vc = viewCrewPage; viewCrewPage = () => { const h = vc(), c = S.crewPage; if (!LIVE || !c || !meId() || c.created_by === meId() || c.isSystem || c.is_system) return h; return h.replace(/(data-sheet="crew-invite"[^>]*>Invite<\/button>)/, '$1<button class="btn small ghost" type="button" data-action="open-sheet-x" data-sheet="report-crew" data-id="' + esc(c.id) + '" data-name="' + esc(c.name || '') + '">Report</button>'); }; VIEWS.crews = viewCrewPage; }
const reportForm = (form, id, title, line) => sheetHead(title) + '<form data-form="' + form + '" data-id="' + esc(id) + '" class="stack"><p class="sm muted" style="margin:0">' + line + '</p><fieldset style="border:0;padding:0;margin:0"><legend class="sr-only">Reason</legend>' + Object.entries(REPORT_REASONS).map(([v, l], i) => '<label class="check-row"><input type="radio" name="reason" value="' + v + '"' + (i === 0 ? ' checked' : '') + '> ' + esc(l) + '</label>').join('') + '</fieldset><div class="field"><label for="rx-n">Anything else? (optional)</label><textarea id="rx-n" name="note" class="input" maxlength="500"></textarea></div><button class="btn danger block" type="submit">Submit report</button></form>';

// Blocked accounts --------------------------------------------------------------------------------------------------------
async function loadMyBlocks() { S.myBlocks = await sbCall((sb) => sb.rpc('my_blocks')).catch(() => []); rerenderSheet(); }

// Account deletion --------------------------------------------------------------------------------------------------------
function deleteSheet() {
  return sheetHead('Delete my account') + '<form data-form="delete-account" class="stack del-acct" autocomplete="off">'
    + '<div class="del-warn"><b>This can’t be undone.</b><p class="sm" style="margin:6px 0 0">We’ll permanently delete your profile, Passport, posts, photos and clips, comments, messages, connections and crews you started. People you messaged will no longer see your messages.</p></div>'
    + (S.isAdmin ? '<div class="del-warn admin"><b>This is the Kallus admin account.</b><p class="sm" style="margin:6px 0 0">If you delete it, nobody will be able to review reports or see the Admin stats until a new admin is added.</p><label class="check-row" style="margin-top:8px"><input type="checkbox" name="adminAck"> I understand. Delete the admin account anyway.</label></div>' : '')
    + '<div class="field"><label for="da-pw">Your password</label><input id="da-pw" name="password" type="password" class="input" autocomplete="current-password" required></div>'
    + '<div class="field"><label for="da-c">Type <b>DELETE</b> to confirm</label><input id="da-c" name="confirm" class="input" autocapitalize="characters" spellcheck="false" required placeholder="DELETE"></div>'
    + '<button class="btn danger block" type="submit">Delete my account forever</button><button class="btn ghost block" type="button" data-action="close-sheet">Keep my account</button></form>';
}
{ const rs = renderSheet; renderSheet = (sh) => {
  const k = sh?.key;
  if (k === 'report-comment') return reportForm('report-comment', sh.id, 'Report comment', 'Reports are private. We review every report within 24 hours.');
  if (k === 'report-crew') return reportForm('report-crew', sh.id, 'Report ' + esc(sh.name || 'crew'), 'Reports are private. We review every report within 24 hours.');
  if (k === 'delete-account') return deleteSheet();
  if (k === 'blocked') { const l = S.myBlocks; return sheetHead('Blocked accounts') + '<div class="stack blk-list">' + (!l ? skel(2) : l.length ? l.map((u) => '<div class="row blk-row" style="gap:10px">' + avBox(u.display_name, u.color, pubUrl(u.avatar_url), 'sm') + '<span class="grow" style="min-width:0"><b class="sm">' + esc(u.display_name) + '</b><span class="xs muted" style="display:block">@' + esc(u.handle || '') + '</span></span><button class="btn small ghost" type="button" data-action="unblock-x" data-id="' + esc(u.id) + '" data-name="' + esc(u.display_name) + '">Unblock</button></div>').join('') : '<p class="sm muted" style="margin:0">You haven’t blocked anyone.</p>') + '<p class="xs muted" style="margin:6px 0 0">Blocked people can’t message you, connect, or comment on your posts. They aren’t told.</p></div>'; }
  return rs(sh);
}; }
Object.assign(FORMS, {
  'report-comment': async (fd, form) => { const r = await run(() => sbCall((sb) => sb.from('comment_reports').insert({ comment_id: form.dataset.id, reason: fd.get('reason'), note: String(fd.get('note') || '').trim() || null })), 'Thanks. A moderator will review it.'); if (r !== undefined) { S.sheet = null; render(); } },
  'report-crew': async (fd, form) => { const r = await run(() => sbCall((sb) => sb.from('crew_reports').insert({ crew_id: form.dataset.id, reason: fd.get('reason'), note: String(fd.get('note') || '').trim() || null })), 'Thanks. A moderator will review it.'); if (r !== undefined) { S.sheet = null; render(); } },
  'delete-account': async (fd, form) => {
    if (String(fd.get('confirm') || '').trim().toUpperCase() !== 'DELETE') { toast('Type DELETE to confirm', true); return; }
    if (S.isAdmin && !fd.get('adminAck')) { toast('Tick the box to confirm deleting the admin account', true); return; }
    const b = form.querySelector('button[type=submit]'); if (b) { b.disabled = true; b.textContent = 'Deleting…'; }
    try { await accountFn({ action: 'delete_account', password: String(fd.get('password') || ''), confirm: 'DELETE', admin_ack: !!fd.get('adminAck') }); }
    catch (e) { toast(e.message, true); if (b) { b.disabled = false; b.textContent = 'Delete my account forever'; } return; }
    try { sessionStorage.setItem('kallus.goodbye', '1'); } catch {}
    S.sheet = null; S.goodbye = true;
    try { await KallusAPI.signOut(); } catch {}
    try { localStorage.removeItem('kallus-set-pw'); } catch {}
    go('#/auth'); render();
  },
});
Object.assign(ACTIONS, {
  'open-blocked': () => { S.myBlocks = null; setState((s) => { s.sheet = { key: 'blocked' }; }); loadMyBlocks(); },
  'unblock-x': async (d) => { const r = await run(() => KallusAPI.blockUser(meId(), d.id, false), ('Unblocked ' + (d.name || '')).trim()); if (r === undefined) return; S.blocks = (S.blocks || []).filter((x) => x !== d.id); await loadMyBlocks(); },
  'open-delete-account': () => { sheetKey = null; setState((s) => { s.sheet = { key: 'delete-account' }; }); },
  'goodbye-ok': () => { try { sessionStorage.removeItem('kallus.goodbye'); } catch {} S.goodbye = false; render(); },
});

// Me: suspension notice, admin badge, blocked list, legal links, delete account
{ const vm = viewMe; viewMe = () => {
  let h = vm(); if (!LIVE || !S.me) return h;
  ensureMod();
  const n = Number(S.admOpen || 0);
  if (n) h = h.replace('<b class="sm">Admin</b><span class="xs muted">Stats and traffic · only you see this</span>', '<b class="sm">Admin <span class="pill bad tiny adm-badge">' + n + ' report' + (n === 1 ? '' : 's') + '</span></b><span class="xs muted">Reports, stats and traffic · only you see this</span>');
  h = h.replace('<button class="btn small" type="button" data-action="sign-out">Sign out</button></section>',
    '<div class="row wrap" style="gap:8px"><button class="btn small" type="button" data-action="sign-out">Sign out</button><button class="btn small ghost" type="button" data-action="open-blocked">Blocked accounts</button></div>'
    + legalLinks('legal-links me-legal')
    + '<button class="btn small danger-link" type="button" data-action="open-delete-account">Delete my account</button></section>');
  return suspendedBanner() + h;
}; VIEWS.me = viewMe; }
{ const vcp = VIEWS.compose; VIEWS.compose = () => { ensureMod(); return suspendedBanner() + vcp(); }; }
// Sign-in screen: goodbye card, agreement line, legal footer
{ const va = viewAuth; viewAuth = () => {
  let gb = S.goodbye; try { gb = gb || sessionStorage.getItem('kallus.goodbye') === '1'; } catch {}
  let h = va();
  h = h.replace(/<\/div>\s*$/, legalLinks('legal-links au-legal') + '</div>');
  if (gb) h = '<section class="card section goodbye" role="status"><h2 style="margin:0 0 6px">Your account is deleted</h2><p class="sm" style="margin:0 0 12px">Your profile, Passport, posts, photos and messages are gone. Thanks for being part of Kallus. You’re welcome back any time.</p><button class="btn small" type="button" data-action="goodbye-ok">OK</button></section>' + h;
  return h;
}; VIEWS.auth = viewAuth; }
{ const vh = viewHelp; viewHelp = () => vh() + '<section class="card section hp-s hp-legal"><h3>Rules, privacy and support</h3><p class="sm muted hp-p">Kallus has zero tolerance for objectionable content and abusive people. Report anything that breaks the rules from its ⋯ menu and we’ll act on it within 24 hours.</p>' + legalLinks('legal-links') + '</section>'; VIEWS.help = viewHelp; }

// v60: "Kallus is on the App Store" notice. Only in the iPhone/iPad home-screen web app (standalone), where Apple's Smart App Banner never shows.
// Never inside the native Capacitor app, never in a normal Safari tab (the Smart App Banner covers that), never on desktop/Android.
{
  const ASN_KEY = 'kallus.appstore-notice.v1';
  const ASN_URL = 'https://apps.apple.com/us/app/kallus/id6762303525';
  const asnNative = () => { try { const C = window.Capacitor; return !!(C && ((typeof C.isNativePlatform === 'function' && C.isNativePlatform()) || (typeof C.getPlatform === 'function' && C.getPlatform() !== 'web') || C.isNative === true)); } catch { return true; } };
  const asnIos = () => { const ua = navigator.userAgent || ''; return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); };
  const asnStandalone = () => { try { return navigator.standalone === true || !!(window.matchMedia && matchMedia('(display-mode: standalone)').matches); } catch { return false; } };
  const asnDismissed = () => { try { return localStorage.getItem(ASN_KEY) === '1'; } catch { return false; } };
  function asnShouldShow() { return asnIos() && asnStandalone() && !asnNative() && !asnDismissed(); }
  function asnShow() {
    if (document.getElementById('asn') || !asnShouldShow()) return;
    const el = document.createElement('aside');
    el.id = 'asn'; el.className = 'asn'; el.setAttribute('role', 'region'); el.setAttribute('aria-label', 'Kallus is on the App Store');
    el.innerHTML = '<img class="asn-ic" src="/apple-touch-icon.png" alt="" width="36" height="36">'
      + '<div class="asn-t"><b>Kallus is now on the App&nbsp;Store</b></div>'
      + '<a class="asn-get" href="' + ASN_URL + '" target="_blank" rel="noopener noreferrer" aria-label="Get the Kallus app on the App Store">Get the app</a>'
      + '<button class="asn-x" type="button" aria-label="Dismiss App Store notice"><svg aria-hidden="true"><use href="#i-x"/></svg></button>';
    el.querySelector('.asn-x').addEventListener('click', () => { try { localStorage.setItem(ASN_KEY, '1'); } catch {} el.remove(); });
    const top = document.getElementById('top');
    if (top) top.insertAdjacentElement('afterend', el); else document.body.prepend(el);
  }
  try { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', asnShow); else asnShow(); } catch {}
}


// v61: Passport Highlights. Pin up to 6 of your own posts to the top of your Passport, optionally in named groups.
// DB: migration 034 (passport_highlights, highlight_groups; RLS: owner writes only, reads only where the post itself is readable).
{
  const HL_MAX = 6;
  const hlErr = (e) => { const m = e?.message || String(e); if (/duplicate key|passport_highlights_user_id_post_id/i.test(m)) return new Error('Already in your Highlights'); if (/up to 6/i.test(m)) return new Error('You can highlight up to 6 posts. Remove one first.'); return new Error(m.replace(/^.*?ERROR:\s*/, '')); };
  const hlWrap = async (f) => { try { return await f(); } catch (e) { throw hlErr(e); } };
  Object.assign(SupabaseAdapter.prototype, {
    async hlList(userId, viewerId) {
      const [rows, groups] = await Promise.all([
        this._q(this.sb.from('passport_highlights').select('id, post_id, group_id, position, created_at').eq('user_id', userId).order('position').order('created_at')),
        this._q(this.sb.from('highlight_groups').select('id, name, position, created_at').eq('user_id', userId).order('position').order('created_at'))]);
      const ids = rows.map((r) => r.post_id); let posts = [];
      if (ids.length) posts = (await this._q(this.sb.from('v_post_cards').select('*').in('id', ids))).map((r) => Row.post(r));
      const pm = new Map(posts.map((p) => [p.id, p]));
      return { uid: userId, groups: groups.map((g) => ({ id: g.id, name: g.name, position: g.position })), items: rows.filter((r) => pm.has(r.post_id)).map((r) => ({ id: r.id, postId: r.post_id, groupId: r.group_id, position: r.position, post: pm.get(r.post_id) })) };
    },
    async hlMyIds(userId) { return (await this._q(this.sb.from('passport_highlights').select('post_id').eq('user_id', userId))).map((r) => r.post_id); },
    async hlAdd(userId, postId) { return hlWrap(async () => { const top = await this._q(this.sb.from('passport_highlights').select('position').eq('user_id', userId).order('position', { ascending: false }).limit(1)); return this._q(this.sb.from('passport_highlights').insert({ user_id: userId, post_id: postId, position: (top[0]?.position || 0) + 1 }).select('id').single()); }); },
    async hlRemove(userId, postId) { return hlWrap(() => this._q(this.sb.from('passport_highlights').delete().eq('user_id', userId).eq('post_id', postId))); },
    async hlOrder(userId, ids) { return hlWrap(() => this._q(this.sb.rpc('set_highlight_order', { p_ids: ids }))); },
    async hlSetGroup(userId, id, groupId) { return hlWrap(() => this._q(this.sb.from('passport_highlights').update({ group_id: groupId || null }).eq('id', id).eq('user_id', userId))); },
    async hlGroupAdd(userId, name) { return hlWrap(async () => { const top = await this._q(this.sb.from('highlight_groups').select('position').eq('user_id', userId).order('position', { ascending: false }).limit(1)); return this._q(this.sb.from('highlight_groups').insert({ user_id: userId, name, position: (top[0]?.position || 0) + 1 }).select('id').single()); }); },
    async hlGroupRename(userId, id, name) { return hlWrap(() => this._q(this.sb.from('highlight_groups').update({ name }).eq('id', id).eq('user_id', userId))); },
    async hlGroupDelete(userId, id) { return hlWrap(() => this._q(this.sb.from('highlight_groups').delete().eq('id', id).eq('user_id', userId))); },
    async hlShared(tok) { const r = await this._q(this.sb.rpc('get_shared_highlights', { p_token: tok })); if (!r) return null; return { uid: 'share:' + tok, groups: r.groups || [], items: (r.items || []).map((x) => ({ id: x.id, postId: x.postId, groupId: x.groupId, position: x.position, post: { id: x.postId, body: x.body, photos: (x.photos || []).map(pubPhoto), video: x.video ? {} : null } })) }; },
  });
  // Demo (browser-only) version
  Object.assign(MockAdapter.prototype, {
    _hl() { const d = this.db; d.highlights ||= []; d.hlGroups ||= []; return d; },
    hlList(userId, viewerId) { return this._io(() => { const d = this._hl(); const blk = this._blk ? this._blk(viewerId) : new Set(); if (userId !== viewerId && blk.has(userId)) return { uid: userId, groups: [], items: [] };
      const items = d.highlights.filter((h) => h.userId === userId).sort((a, b) => a.position - b.position).map((h) => { const p = d.posts.find((x) => x.id === h.postId && (!x.hidden || userId === viewerId)); return p ? { ...h, post: this._post(p, viewerId) } : null; }).filter(Boolean);
      return { uid: userId, groups: d.hlGroups.filter((g) => g.userId === userId).sort((a, b) => a.position - b.position), items }; }); },
    hlMyIds(userId) { return this._io(() => this._hl().highlights.filter((h) => h.userId === userId).map((h) => h.postId)); },
    hlAdd(userId, postId) { return this._io(() => { const d = this._hl(); const p = d.posts.find((x) => x.id === postId); if (!p || p.authorId !== userId) throw new Error('You can only highlight your own posts'); const mine = d.highlights.filter((h) => h.userId === userId); if (mine.some((h) => h.postId === postId)) throw new Error('Already in your Highlights'); if (mine.length >= HL_MAX) throw new Error('You can highlight up to 6 posts. Remove one first.'); const h = { id: uid('hl'), userId, postId, groupId: null, position: mine.reduce((m, x) => Math.max(m, x.position), 0) + 1 }; d.highlights.push(h); return h; }); },
    hlRemove(userId, postId) { return this._io(() => { const d = this._hl(); d.highlights = d.highlights.filter((h) => !(h.userId === userId && h.postId === postId)); }); },
    hlOrder(userId, ids) { return this._io(() => { const d = this._hl(); ids.forEach((id, i) => { const h = d.highlights.find((x) => x.id === id && x.userId === userId); if (h) h.position = i + 1; }); }); },
    hlSetGroup(userId, id, groupId) { return this._io(() => { const h = this._hl().highlights.find((x) => x.id === id && x.userId === userId); if (h) h.groupId = groupId || null; }); },
    hlGroupAdd(userId, name) { return this._io(() => { const d = this._hl(); const n = d.hlGroups.filter((g) => g.userId === userId); if (n.length >= 12) throw new Error('Up to 12 highlight groups'); const g = { id: uid('hg'), userId, name: name.trim().slice(0, 40), position: n.length + 1 }; d.hlGroups.push(g); return g; }); },
    hlGroupRename(userId, id, name) { return this._io(() => { const g = this._hl().hlGroups.find((x) => x.id === id && x.userId === userId); if (g) g.name = name.trim().slice(0, 40); }); },
    hlGroupDelete(userId, id) { return this._io(() => { const d = this._hl(); d.hlGroups = d.hlGroups.filter((g) => !(g.id === id && g.userId === userId)); d.highlights.forEach((h) => { if (h.groupId === id) h.groupId = null; }); }); },
    hlShared() { return this._io(() => null); },
  });
  const API = () => KallusAPI.adapter;
  const hlMine = () => new Set(S.myHlIds || []);
  const hlData = (uidKey) => (S.hl && S.hl.uid === uidKey ? S.hl : null);
  const hlSnippet = (p) => esc(String(p?.body || '').replace(/\s+/g, ' ').slice(0, 60));
  function hlCard(h, ctx) {
    const p = h.post || {}, ph = (p.photos || [])[0], n = (p.photos || []).length;
    const inner = (ph ? photoHtml(ph, false) : '<span class="hl-txt">' + hlSnippet(p) + '</span>') + (n > 1 ? '<span class="hl-n" aria-hidden="true">❐ ' + n + '</span>' : '') + (ph && p.body ? '<span class="hl-cap">' + hlSnippet(p) + '</span>' : '');
    const label = 'Highlight: ' + (hlSnippet(p) || 'photo') + (n > 1 ? ', ' + n + ' photos' : '');
    return ctx === 'share' ? '<button type="button" class="hl-card" data-action="hl-gallery" data-id="' + esc(h.postId) + '" aria-label="' + label + '"' + (ph ? '' : ' disabled') + '>' + inner + '</button>'
      : '<a class="hl-card" href="#/post/' + esc(h.postId) + '" data-hl-card="' + esc(h.postId) + '" aria-label="' + label + '">' + inner + '</a>';
  }
  function hlRows(d, ctx) {
    const gids = new Set(d.groups.map((g) => g.id));
    const loose = d.items.filter((h) => !h.groupId || !gids.has(h.groupId));
    let out = loose.length ? '<div class="hl-row" role="list">' + loose.map((h) => hlCard(h, ctx)).join('') + '</div>' : '';
    for (const g of d.groups) { const its = d.items.filter((h) => h.groupId === g.id); if (its.length) out += '<div class="hl-g"><div class="hl-gn">' + esc(g.name) + '</div><div class="hl-row" role="list">' + its.map((h) => hlCard(h, ctx)).join('') + '</div></div>'; }
    return out;
  }
  window.hlSection = function hlSection(ctx, ownerId) {
    const own = !!meId() && ownerId === meId() && ctx !== 'share';
    const d = hlData(ctx === 'share' ? 'share:' + (S.params?.[0] || '') : ownerId);
    if (!d) return '';
    if (!d.items.length) return own ? '<section class="card section hl-empty" id="hl-sec" aria-labelledby="hl-h"><div class="row" style="gap:12px;align-items:flex-start"><span class="hl-star" aria-hidden="true">★</span><div class="grow" style="min-width:0"><h3 id="hl-h" style="margin:0">Highlights</h3><p class="sm muted" style="margin:4px 0 10px">Set apart your best work. Pin up to ' + HL_MAX + ' of your posts to the top of your Passport. Or open any post, tap ⋯ and choose <b>Highlight on Passport</b>.</p><button class="btn small gold" type="button" data-action="hl-pick">' + icon('i-plus') + ' Choose posts to highlight</button></div></div></section>' : '';
    return '<section class="hl-sec' + (ctx === 'share' ? ' hl-share' : '') + '" id="hl-sec" aria-labelledby="hl-h"><div class="sec-h hl-head"><h3 id="hl-h">★ Highlights' + (own ? ' <span class="xs muted" style="font-weight:500">' + d.items.length + '/' + HL_MAX + '</span>' : '') + '</h3>' + (own ? '<button class="btn small ghost" type="button" data-action="hl-manage">Edit</button>' : '') + '</div>' + hlRows(d, ctx) + '</section>';
  };
  const hlSafe = (f) => { try { return f(); } catch (e) { console.warn('hl', e); return ''; } };
  { const v = VIEWS.passport; VIEWS.passport = () => { const h = v(); if (!S.pp || !S.me) return h; const s = hlSafe(() => hlSection('pp', meId())); return s ? h.replace('<div class="sec-h" style="margin-top:14px"><h3>Work</h3>', s + '<div class="sec-h" style="margin-top:14px"><h3>Work</h3>') : h; }; }
  { const v = VIEWS.u; VIEWS.u = () => { const h = v(); if (!S.user || S.params?.[1] === 'connections') return h; const s = hlSafe(() => hlSection('user', S.user.id)); return s ? h.replace('<div class="igp-tab"', s + '<div class="igp-tab"') : h; }; }
  { const v = VIEWS.share; VIEWS.share = () => { const h = v(); if (S.shared?.state !== 'ok') return h; const s = hlSafe(() => hlSection('share')); if (!s) return h; const i = h.indexOf('<div class="stats"'); const cw = h.indexOf('<div class="row between" style="margin-top:18px"><h3 style="margin:0">Completed work</h3>'); const j = cw > 0 ? cw : h.indexOf('<h3', h.indexOf('<article class="doc">')); const at = [i, j].filter((x) => x > 0).sort((a, b) => a - b)[0]; return at ? h.slice(0, at) + s + h.slice(at) : h; }; }
  const hlPostBtn = (id) => { const on = hlMine().has(id); return '<button class="opt" type="button" data-action="hl-toggle" data-post="' + esc(id) + '" data-from="menu">' + (on ? '<span aria-hidden="true">☆</span> Remove from Highlights' : '<span aria-hidden="true">★</span> Highlight on Passport') + '</button>'; };
  { const v = VIEWS.post; VIEWS.post = () => { const h = v(); const p = S.post; if (!p || !meId() || (p.authorId || p.author?.id) !== meId() || isEmployer()) return h; const on = hlMine().has(p.id);
    const bar = '<div class="hl-bar' + (on ? ' on' : '') + '"><span class="sm">' + (on ? '★ On your Passport Highlights' : 'Proud of this one?') + '</span><button class="btn small ' + (on ? 'ghost' : 'gold') + '" type="button" data-action="hl-toggle" data-post="' + esc(p.id) + '">' + (on ? 'Remove from Highlights' : '★ Highlight on Passport') + '</button></div>';
    const k = h.indexOf('</article>'); return k > 0 ? h.slice(0, k + 10) + bar + h.slice(k + 10) : h; }; }
  { const rs = renderSheet; renderSheet = (sh) => {
    if (sh.key === 'hl-manage') return hlManageSheet();
    if (sh.key === 'hl-pick') return hlPickSheet();
    let h = rs(sh);
    if (sh.key === 'post-menu' && !isEmployer()) { const p = [...(S.feed || []), S.post, ...(S.userPosts || []), ...((S.hl?.items || []).map((x) => x.post))].find((x) => x && x.id === sh.id); const mine = p && (p.authorId === meId() || p.author?.id === meId()); if (mine) h = h.replace('<button class="opt bad" type="button" data-action="delete-post"', hlPostBtn(sh.id) + '<button class="opt bad" type="button" data-action="delete-post"'); }
    return h; }; }
  function hlManageSheet() {
    const d = hlData(meId()); if (!d) return sheetHead('Highlights') + skel(1);
    const opts = (gid) => '<option value="">No group</option>' + d.groups.map((g) => '<option value="' + esc(g.id) + '"' + (g.id === gid ? ' selected' : '') + '>' + esc(g.name) + '</option>').join('');
    const items = d.items.map((h, i) => '<li class="hl-mi" draggable="true" data-hl-id="' + esc(h.id) + '"><span class="hl-grip" aria-hidden="true">⋮⋮</span><span class="hl-th">' + ((h.post.photos || [])[0] ? photoHtml(h.post.photos[0], false) : '') + '</span><div class="grow" style="min-width:0"><div class="sm hl-mt">' + (hlSnippet(h.post) || 'Photo post') + '</div>'
      + (d.groups.length ? '<label class="sr-only" for="hl-g-' + esc(h.id) + '">Group</label><select id="hl-g-' + esc(h.id) + '" class="input hl-sel" data-hl-group="' + esc(h.id) + '">' + opts(h.groupId) + '</select>' : '') + '</div>'
      + '<div class="hl-mv"><button class="iconbtn" type="button" data-action="hl-move" data-id="' + esc(h.id) + '" data-d="-1" aria-label="Move up"' + (i === 0 ? ' disabled' : '') + '>▲</button><button class="iconbtn" type="button" data-action="hl-move" data-id="' + esc(h.id) + '" data-d="1" aria-label="Move down"' + (i === d.items.length - 1 ? ' disabled' : '') + '>▼</button></div>'
      + '<button class="iconbtn hl-x" type="button" data-action="hl-toggle" data-post="' + esc(h.postId) + '" data-from="manage" aria-label="Remove from Highlights">' + icon('i-x') + '</button></li>').join('');
    const groups = d.groups.map((g) => '<form class="hl-gf row" data-form="hl-grename" data-id="' + esc(g.id) + '"><label class="sr-only" for="hl-gn-' + esc(g.id) + '">Group name</label><input id="hl-gn-' + esc(g.id) + '" name="name" class="input" value="' + esc(g.name) + '" maxlength="40" required><button class="btn small" type="submit">Rename</button><button class="btn small danger" type="button" data-action="hl-gdel" data-id="' + esc(g.id) + '" data-name="' + esc(g.name) + '">Delete</button></form>').join('');
    return sheetHead('Edit Highlights') + '<div class="stack hl-manage">'
      + (d.items.length ? '<p class="xs muted" style="margin:0">Use ▲ ▼ to change the order' + (matchMedia('(pointer:fine)').matches ? ', or drag a row' : '') + '. ' + d.items.length + ' of ' + HL_MAX + ' used.</p><ol class="hl-ml">' + items + '</ol>' : '<p class="sm muted" style="margin:0">No highlights yet.</p>')
      + (d.items.length < HL_MAX ? '<button class="btn small gold" type="button" data-action="hl-pick">' + icon('i-plus') + ' Add posts</button>' : '<p class="xs muted" style="margin:0">That’s the max of ' + HL_MAX + '. Remove one to add another.</p>')
      + '<div class="hl-gsec"><h4 style="margin:6px 0 2px">Groups <span class="xs muted" style="font-weight:500">· optional</span></h4><p class="xs muted" style="margin:0 0 8px">Sort highlights into rows like “Kitchens” or “Panel upgrades”. Skip this if you don’t need it.</p>' + groups
      + '<form class="hl-gf row" data-form="hl-gadd"><label class="sr-only" for="hl-gnew">New group name</label><input id="hl-gnew" name="name" class="input" maxlength="40" placeholder="New group, e.g. Kitchens" required><button class="btn small" type="submit">' + icon('i-plus') + ' Add group</button></form></div>'
      + '<button class="btn block" type="button" data-action="close-sheet">Done</button></div>';
  }
  function hlPickSheet() {
    const list = S.hlPick, mine = hlMine();
    const body = !list ? skel(1) : !list.length ? '<p class="sm muted">You haven’t posted yet. Share a job photo on Proof first, then highlight it here.</p><a class="btn small gold" href="#/compose" data-action="close-sheet-nav">New post</a>'
      : '<p class="xs muted" style="margin:0 0 8px">Tap a post to add or remove it. ' + mine.size + ' of ' + HL_MAX + ' picked.</p><div class="hl-pg">' + list.map((p) => { const on = mine.has(p.id); return '<button type="button" class="hl-pc' + (on ? ' on' : '') + '" data-action="hl-toggle" data-post="' + esc(p.id) + '" data-from="pick" aria-pressed="' + on + '" aria-label="' + (on ? 'Remove from Highlights: ' : 'Highlight: ') + (hlSnippet(p) || 'photo') + '">' + (p.photos?.[0] ? photoHtml(p.photos[0], false) : '<span class="hl-txt">' + hlSnippet(p) + '</span>') + (on ? '<span class="hl-ck" aria-hidden="true">✓</span>' : '') + '</button>'; }).join('') + '</div>';
    return sheetHead('Pick your best work') + '<div class="stack">' + body + '<button class="btn block" type="button" data-action="' + (S.hlPickBack ? 'hl-manage' : 'close-sheet') + '">Done</button></div>';
  }
  async function hlReload() { const id = meId(); if (!id) return; const [d, ids] = await Promise.all([API().hlList(id, id).catch(() => null), API().hlMyIds(id).catch(() => S.myHlIds || [])]); if (d) S.hl = d; S.myHlIds = ids; }
  { const lb = loadBase; loadBase = async () => { await lb(); if (meId() && !isEmployer()) S.myHlIds = await API().hlMyIds(meId()).catch(() => S.myHlIds || []); }; }
  { const lr = loadRoute; loadRoute = async () => { await lr(); const r = S.route;
    try { if (r === 'passport' && meId()) S.hl = await API().hlList(meId(), meId());
      else if (r === 'u' && S.user && S.user.kind === 'worker' && meId()) S.hl = await API().hlList(S.user.id, meId());
      else if (r === 'share' && S.shared?.state === 'ok') S.hl = await API().hlShared(S.params[0]); } catch (e) { console.warn('highlights', e); } }; }
  const hlAfter = async (from) => { await hlReload(); if (from === 'pick') { S.sheet = { key: 'hl-pick' }; rerenderSheet(); } else if (from === 'manage') { S.sheet = { key: 'hl-manage' }; rerenderSheet(); } else { if (from === 'menu') S.sheet = null; render(); } };
  const hlFlash = (msg) => toast(msg);
  Object.assign(ACTIONS, {
    'hl-toggle': async (d) => { const id = d.post; if (!id || !meId()) return; const on = hlMine().has(id);
      if (!on && hlMine().size >= HL_MAX) { toast('You can highlight up to ' + HL_MAX + ' posts. Remove one first (Passport › Highlights › Edit).', true); return; }
      const ok = await run(() => (on ? API().hlRemove(meId(), id) : API().hlAdd(meId(), id)), on ? 'Removed from Highlights' : '★ Added to your Passport Highlights');
      if (ok === undefined) { await hlReload(); render(); return; } await hlAfter(d.from); },
    'hl-manage': async () => { S.hlPickBack = false; S.sheet = { key: 'hl-manage' }; if (!hlData(meId())) { render(); await hlReload(); } rerenderSheet(); },
    'hl-pick': async () => { S.hlPickBack = S.sheet?.key === 'hl-manage'; S.hlPick = null; S.sheet = { key: 'hl-pick' }; rerenderSheet(); S.hlPick = await KallusAPI.listUserPosts(meId(), meId()).catch(() => []); if (S.sheet?.key === 'hl-pick') rerenderSheet(); },
    'hl-move': async (d) => { const D = hlData(meId()); if (!D) return; const ids = D.items.map((h) => h.id); const i = ids.indexOf(d.id), j = i + Number(d.d); if (i < 0 || j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; await hlSaveOrder(ids); },
    'hl-gdel': async (d) => { if (!confirm('Delete the group “' + (d.name || '') + '”? Its highlights stay, just without a group.')) return; if (await run(() => API().hlGroupDelete(meId(), d.id), 'Group deleted') !== undefined) await hlAfter('manage'); },
    'hl-gallery': (d) => { const it = (S.hl?.items || []).find((x) => x.postId === d.id); if (it?.post?.photos?.length) openGallery(it.post.photos, 0); },
  });
  async function hlSaveOrder(ids) { const D = hlData(meId()); const m = new Map(D.items.map((h) => [h.id, h])); D.items = ids.map((id) => m.get(id)).filter(Boolean); S.sheet = { key: 'hl-manage' }; rerenderSheet(); if (await run(() => API().hlOrder(meId(), ids)) === undefined) await hlReload(); else await hlReload(); if (S.sheet?.key === 'hl-manage') rerenderSheet(); else render(); }
  { const dp = ACTIONS['delete-post']; ACTIONS['delete-post'] = async (d) => { await dp(d); S.myHlIds = (S.myHlIds || []).filter((x) => x !== d.id); if (S.hl && S.hl.uid === meId()) S.hl.items = S.hl.items.filter((h) => h.postId !== d.id); }; }
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest?.('form[data-form^="hl-g"]'); if (!f) return; e.preventDefault(); e.stopImmediatePropagation();
    const name = String(new FormData(f).get('name') || '').trim(); if (!name) return;
    const ok = f.dataset.form === 'hl-gadd' ? await run(() => API().hlGroupAdd(meId(), name), 'Group added') : await run(() => API().hlGroupRename(meId(), f.dataset.id, name), 'Group renamed');
    if (ok !== undefined) await hlAfter('manage');
  }, true);
  document.addEventListener('change', async (e) => {
    const el = e.target; if (!el?.dataset?.hlGroup) return;
    if (await run(() => API().hlSetGroup(meId(), el.dataset.hlGroup, el.value || null), el.value ? 'Moved to group' : 'Removed from group') !== undefined) await hlAfter('manage');
  });
  // desktop drag to reorder (touch uses the ▲ ▼ buttons)
  let hlDrag = null;
  document.addEventListener('dragstart', (e) => { const li = e.target.closest?.('.hl-mi'); if (!li) return; hlDrag = li.dataset.hlId; li.classList.add('dragging'); try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', hlDrag); } catch {} });
  document.addEventListener('dragover', (e) => { const li = e.target.closest?.('.hl-mi'); if (!li || !hlDrag) return; e.preventDefault(); const ol = li.parentElement, cur = ol.querySelector('.dragging'); if (!cur || cur === li) return; const r = li.getBoundingClientRect(); ol.insertBefore(cur, e.clientY > r.top + r.height / 2 ? li.nextSibling : li); });
  document.addEventListener('dragend', (e) => { const li = e.target.closest?.('.hl-mi'); if (!li || !hlDrag) return; li.classList.remove('dragging'); hlDrag = null; const ids = [...li.parentElement.querySelectorAll('.hl-mi')].map((x) => x.dataset.hlId); const D = hlData(meId()); if (D && ids.join() !== D.items.map((h) => h.id).join()) hlSaveOrder(ids); });
  document.addEventListener('drop', (e) => { if (e.target.closest?.('.hl-mi')) e.preventDefault(); });
}

// v62: Passport Tools. Workers list the tools they own/run: photo (camera or library), brand, model, type, note.
// AI reads the photo (same-origin /api/ai/tool, Workers AI, photo never stored by the AI call) and fills brand/model/type; everything stays editable.
// Each tool can be shown or hidden; the whole section can be switched off. DB: migration 035 (passport_tools, passport_tool_prefs,
// private.tool_guard: 50 max, photo must be the owner's own <uid>/tools/<uuid>.jpg upload; RLS: readers see only visible tools of a shown section).
{
  const TL_MAX = 50, TL_SHOW = 6;
  const TL_TYPES = ['Impact driver', 'Drill/driver', 'Hammer drill', 'Rotary hammer', 'Circular saw', 'Miter saw', 'Table saw', 'Reciprocating saw', 'Jigsaw', 'Band saw', 'Angle grinder', 'Oscillating multi-tool', 'Impact wrench', 'Ratchet', 'Nailer', 'Stapler', 'Router', 'Sander', 'Planer', 'Heat gun', 'Press tool', 'Crimper', 'Cable cutter', 'Pipe threader', 'Conduit bender', 'Pipe wrench', 'Multimeter', 'Clamp meter', 'Voltage tester', 'Laser level', 'Level', 'Tape measure', 'Welder', 'Plasma cutter', 'Torch', 'Generator', 'Compressor', 'Shop vacuum', 'Work light', 'Battery/charger', 'Pliers', 'Wrench', 'Screwdriver', 'Hammer', 'Knife', 'Ladder', 'Hand tool', 'Power tool', 'Other'];
  const TL_BRANDS = ['Milwaukee', 'DeWalt', 'Makita', 'Ryobi', 'Ridgid', 'Bosch', 'Hilti', 'Metabo HPT', 'Flex', 'Festool', 'Craftsman', 'Klein Tools', 'Fluke', 'Knipex', 'Greenlee', 'Southwire', 'Ideal', 'Lincoln Electric', 'Miller', 'Hypertherm', 'Stihl', 'Husqvarna', 'Snap-on', 'Estwing', 'Stanley', 'Werner', 'Little Giant'];
  const tlErr = (e) => { const m = e?.message || String(e); if (/up to 50/i.test(m)) return new Error('You can list up to ' + TL_MAX + ' tools. Remove one first.'); if (/passport_tools_named/i.test(m)) return new Error('Add a brand, model or tool type first'); if (/value too long/i.test(m)) return new Error('One of those fields is too long'); return new Error(m.replace(/^.*?ERROR:\s*/, '')); };
  const tlWrap = async (f) => { try { return await f(); } catch (e) { throw tlErr(e); } };
  const tlName = (t) => [t.brand, t.model].filter(Boolean).join(' ') || t.type || 'Tool';
  const tlRow = (r) => { const path = r.photo_path ?? r.photo ?? null; const t = { id: r.id, brand: r.brand || '', model: r.model || '', type: r.tool_type ?? r.type ?? '', note: r.note || '', path, visible: r.visible !== false, position: r.position || 0 };
    t.photo = path ? { ...pubPhoto(path), alt: 'Photo of ' + tlName(t) } : null; return t; };
  const TL_COLS = 'id, brand, model, tool_type, note, photo_path, visible, position, created_at';
  Object.assign(SupabaseAdapter.prototype, {
    async tlList(userId, viewerId) {
      const own = userId === viewerId;
      const [rows, pref] = await Promise.all([
        this._q(this.sb.from('passport_tools').select(TL_COLS).eq('user_id', userId).order('position').order('created_at')),
        own ? this._q(this.sb.from('passport_tool_prefs').select('show_tools').eq('user_id', userId).maybeSingle()).catch(() => null) : null]);
      return { uid: userId, own, show: own ? pref?.show_tools !== false : true, items: rows.map(tlRow) };
    },
    async _tlUpload(userId, photo) { if (!photo || photo.type !== 'upload' || !String(photo.src || '').startsWith('data:')) return null; const path = userId + '/tools/' + crypto.randomUUID() + '.jpg'; await this._q(this.sb.storage.from('post-photos').upload(path, dataUrlToBlob(photo.src), { contentType: 'image/jpeg', cacheControl: '31536000' })); return path; },
    async tlSave(userId, id, d) { return tlWrap(async () => {
      const path = await this._tlUpload(userId, d.photo);
      const row = { brand: d.brand, model: d.model, tool_type: d.type, note: d.note, visible: d.visible };
      if (path) row.photo_path = path; else if (d.removePhoto) row.photo_path = null;
      try {
        if (id) {
          const old = (await this._q(this.sb.from('passport_tools').select('photo_path').eq('id', id).eq('user_id', userId).single())).photo_path;
          await this._q(this.sb.from('passport_tools').update(row).eq('id', id).eq('user_id', userId));
          if (old && old !== path && (path || d.removePhoto)) await this.sb.storage.from('post-photos').remove([old]).catch(() => {});
          return id;
        }
        const top = await this._q(this.sb.from('passport_tools').select('position').eq('user_id', userId).order('position', { ascending: false }).limit(1));
        return (await this._q(this.sb.from('passport_tools').insert({ user_id: userId, ...row, position: (top[0]?.position || 0) + 1 }).select('id').single())).id;
      } catch (e) { if (path) await this.sb.storage.from('post-photos').remove([path]).catch(() => {}); throw e; }
    }); },
    async tlDelete(userId, id) { return tlWrap(async () => { const r = await this._q(this.sb.from('passport_tools').select('photo_path').eq('id', id).eq('user_id', userId).single()); await this._q(this.sb.from('passport_tools').delete().eq('id', id).eq('user_id', userId)); if (r?.photo_path) await this.sb.storage.from('post-photos').remove([r.photo_path]).catch(() => {}); }); },
    async tlSetVisible(userId, id, v) { return tlWrap(() => this._q(this.sb.from('passport_tools').update({ visible: !!v }).eq('id', id).eq('user_id', userId))); },
    async tlSetShow(userId, on) { return tlWrap(() => this._q(this.sb.from('passport_tool_prefs').upsert({ user_id: userId, show_tools: !!on, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }))); },
    async tlOrder(userId, ids) { return tlWrap(() => this._q(this.sb.rpc('set_tool_order', { p_ids: ids }))); },
    async tlShared(tok) { const r = await this._q(this.sb.rpc('get_shared_tools', { p_token: tok })); if (!r) return null; return { uid: 'share:' + tok, own: false, show: true, items: r.map(tlRow) }; },
  });
  // Demo (browser-only) version
  Object.assign(MockAdapter.prototype, {
    _tl() { const d = this.db; d.tools ||= []; d.toolPrefs ||= {}; return d; },
    tlList(userId, viewerId) { return this._io(() => { const d = this._tl(), own = userId === viewerId; const blk = this._blk ? this._blk(viewerId) : new Set(); const show = d.toolPrefs[userId] !== false;
      if (!own && (blk.has(userId) || !show)) return { uid: userId, own, show: true, items: [] };
      const items = d.tools.filter((t) => t.userId === userId && (own || t.visible)).sort((a, b) => a.position - b.position).map((t) => ({ ...t, photo: t.photo ? { ...t.photo, alt: 'Photo of ' + tlName(t) } : null }));
      return { uid: userId, own, show, items }; }); },
    tlSave(userId, id, d) { return this._io(() => { const db = this._tl(); const f = { brand: String(d.brand || '').trim().slice(0, 40), model: String(d.model || '').trim().slice(0, 80), type: String(d.type || '').trim().slice(0, 40), note: String(d.note || '').trim().slice(0, 140), visible: d.visible !== false };
      if (!f.brand && !f.model && !f.type) throw new Error('Add a brand, model or tool type first');
      if (id) { const t = db.tools.find((x) => x.id === id && x.userId === userId); if (!t) throw new Error('Tool not found'); Object.assign(t, f); if (d.photo) t.photo = d.photo; else if (d.removePhoto) t.photo = null; return id; }
      const mine = db.tools.filter((t) => t.userId === userId); if (mine.length >= TL_MAX) throw new Error('You can list up to ' + TL_MAX + ' tools. Remove one first.');
      const t = { id: uid('tl'), userId, ...f, photo: d.photo || null, path: null, position: mine.reduce((m, x) => Math.max(m, x.position), 0) + 1 }; db.tools.push(t); return t.id; }); },
    tlDelete(userId, id) { return this._io(() => { const d = this._tl(); d.tools = d.tools.filter((t) => !(t.id === id && t.userId === userId)); }); },
    tlSetVisible(userId, id, v) { return this._io(() => { const t = this._tl().tools.find((x) => x.id === id && x.userId === userId); if (t) t.visible = !!v; }); },
    tlSetShow(userId, on) { return this._io(() => { this._tl().toolPrefs[userId] = !!on; }); },
    tlOrder(userId, ids) { return this._io(() => { const d = this._tl(); ids.forEach((id, i) => { const t = d.tools.find((x) => x.id === id && x.userId === userId); if (t) t.position = i + 1; }); }); },
    tlShared() { return this._io(() => null); },
  });
  const API = () => KallusAPI.adapter;
  const tlData = (key) => (S.tl && S.tl.uid === key ? S.tl : null);
  const tlKey = (ctx, ownerId) => (ctx === 'share' ? 'share:' + (S.params?.[0] || '') : ownerId);
  const tlMineData = () => tlData(meId());
  const brandKey = (b) => String(b || '').trim().toLowerCase();
  function tlCard(t, own) {
    const img = t.photo ? photoHtml(t.photo, false) : '<span class="tl-ico" aria-hidden="true">🧰</span>';
    const label = tlName(t) + (t.type && (t.brand || t.model) ? ', ' + t.type : '') + (own && !t.visible ? ' (hidden)' : '');
    return '<button type="button" class="tl-card' + (own && !t.visible ? ' off' : '') + '" role="listitem" data-action="tl-open" data-id="' + esc(t.id) + '" aria-label="' + esc(label) + '"><span class="tl-img">' + img + (own && !t.visible ? '<span class="pill tl-hid">Hidden</span>' : '') + '</span>'
      + '<span class="tl-b">' + (t.brand ? '<span class="tl-brand">' + esc(t.brand) + '</span>' : '') + (t.model ? '<span class="tl-model">' + esc(t.model) + '</span>' : '') + (t.type ? '<span class="tl-type">' + esc(t.type) + '</span>' : '') + '</span></button>';
  }
  window.tlSection = function tlSection(ctx, ownerId) {
    const own = ctx !== 'share' && !!meId() && ownerId === meId();
    const key = tlKey(ctx, ownerId), d = tlData(key);
    if (!d) return '';
    const items = own ? d.items : d.items.filter((t) => t.visible);
    if (!items.length) return own ? '<section class="card section tl-empty" id="tl-sec" aria-labelledby="tl-h"><div class="row" style="gap:12px;align-items:flex-start"><span class="tl-big" aria-hidden="true">🧰</span><div class="grow" style="min-width:0"><h3 id="tl-h" style="margin:0">Tools</h3><p class="sm muted" style="margin:4px 0 10px">Show the tools you bring to the job. Snap a photo and AI fills in the brand and model. You choose what’s shown.</p><button class="btn small gold" type="button" data-action="tl-add">' + icon('i-plus') + ' Add a tool</button></div></div></section>' : '';
    const counts = new Map(); for (const t of items) { const k = brandKey(t.brand); if (k) counts.set(k, { name: counts.get(k)?.name || t.brand.trim(), n: (counts.get(k)?.n || 0) + 1 }); }
    const brands = [...counts.entries()].sort((a, b) => b[1].n - a[1].n);
    const filt = brands.length >= 2 && items.length >= 4 && S.tlBrand && counts.has(S.tlBrand) ? S.tlBrand : '';
    const list = filt ? items.filter((t) => brandKey(t.brand) === filt) : items;
    const all = S.tlAll === key, shown = all ? list : list.slice(0, TL_SHOW);
    const chips = brands.length >= 2 && items.length >= 4 ? '<div class="tl-chips" role="group" aria-label="Filter by brand"><button type="button" class="chip' + (filt ? '' : ' tl-on') + '" data-action="tl-brand" data-b="" aria-pressed="' + !filt + '">All ' + items.length + '</button>' + brands.map(([k, v]) => '<button type="button" class="chip' + (filt === k ? ' tl-on' : '') + '" data-action="tl-brand" data-b="' + esc(k) + '" aria-pressed="' + (filt === k) + '">' + esc(v.name) + ' ' + v.n + '</button>').join('') + '</div>' : '';
    const hiddenN = own ? items.filter((t) => !t.visible).length : 0;
    return '<section class="tl-sec' + (ctx === 'share' ? ' tl-share' : '') + '" id="tl-sec" aria-labelledby="tl-h"><div class="sec-h tl-head"><h3 id="tl-h">🧰 Tools' + (own ? ' <span class="xs muted" style="font-weight:500">' + items.length + '</span>' : '') + '</h3>'
      + (own ? '<span class="row" style="gap:6px">' + (items.length < TL_MAX ? '<button class="btn small gold" type="button" data-action="tl-add">' + icon('i-plus') + ' Add</button>' : '') + '<button class="btn small ghost" type="button" data-action="tl-manage">Edit</button></span>' : '') + '</div>'
      + (own && !d.show ? '<p class="xs tl-note" role="note">Your Tools section is hidden from everyone but you. <button type="button" class="linkbtn" data-action="tl-manage">Change</button></p>' : own && hiddenN ? '<p class="xs muted tl-note">' + hiddenN + ' hidden · only you can see ' + (hiddenN === 1 ? 'it' : 'them') + '</p>' : '')
      + chips + '<div class="tl-grid" role="list">' + shown.map((t) => tlCard(t, own)).join('') + '</div>'
      + (list.length > TL_SHOW ? '<button type="button" class="btn small ghost tl-more" data-action="tl-all" data-k="' + esc(key) + '">' + (all ? 'Show fewer' : 'Show all ' + list.length + ' tools') + '</button>' : '') + '</section>';
  };
  const tlSafe = (f) => { try { return f(); } catch (e) { console.warn('tools', e); return ''; } };
  const WORK_H = '<div class="sec-h" style="margin-top:14px"><h3>Work</h3>';
  { const v = VIEWS.passport; VIEWS.passport = () => { const h = v(); if (!S.pp || !S.me || isEmployer()) return h; const s = tlSafe(() => tlSection('pp', meId())); return s && h.includes(WORK_H) ? h.replace(WORK_H, s + WORK_H) : h; }; }
  { const v = VIEWS.u; VIEWS.u = () => { const h = v(); if (!S.user || S.user.kind !== 'worker' || S.params?.[1] === 'connections') return h; const s = tlSafe(() => tlSection('user', S.user.id)); return s && h.includes('<div class="igp-tab"') ? h.replace('<div class="igp-tab"', s + '<div class="igp-tab"') : h; }; }
  { const v = VIEWS.share; VIEWS.share = () => { const h = v(); if (S.shared?.state !== 'ok') return h; const s = tlSafe(() => tlSection('share')); if (!s) return h; const i = h.indexOf('<div class="stats"'); const cw = h.indexOf('<div class="row between" style="margin-top:18px"><h3 style="margin:0">Completed work</h3>'); const j = cw > 0 ? cw : h.indexOf('<h3', h.indexOf('<article class="doc">')); const hl = h.indexOf('<section class="hl-sec'); const hlEnd = hl > 0 ? h.indexOf('</section>', hl) + 10 : -1;
    const at = hlEnd > 0 ? hlEnd : cw > 0 ? cw : [i, j].filter((x) => x > 0).sort((a, b) => a - b)[0]; return at ? h.slice(0, at) + s + h.slice(at) : h; }; }
  // ---- sheets ----
  const tlFind = (id) => (S.tl?.items || []).find((t) => t.id === id);
  function tlEditSheet(sh) {
    const F = S.tlForm || {}; const t = sh.id ? tlFind(sh.id) : null;
    const ph = F.photo || (!F.removePhoto && t?.photo) || null;
    const v = (k, def = '') => esc(F[k] ?? def);
    return sheetHead(sh.id ? 'Edit tool' : 'Add a tool') + '<form class="stack tl-form" data-form="tl-save" data-id="' + esc(sh.id || '') + '" novalidate>'
      + '<div class="tl-ph" id="tl-ph">' + (ph ? photoHtml(ph, false) : '<span class="tl-ph0"><span aria-hidden="true">📷</span><span class="sm">Add a photo of the tool</span><span class="xs muted">AI reads the brand and model for you</span></span>') + '</div>'
      + '<div class="row tl-phb"><label class="btn small gold tl-cam">' + icon('i-camera') + ' Take photo<input type="file" accept="image/*" capture="environment" class="sr-only" data-tl-photo></label><label class="btn small' + (ph ? ' ghost' : '') + '">' + (ph ? 'Change photo' : 'Choose photo') + '<input type="file" accept="image/*" class="sr-only" data-tl-photo></label>'
      + (ph ? '<button type="button" class="btn small ghost" data-action="tl-ai" ' + (F.busy ? 'disabled' : '') + '>✨ AI fill</button><button type="button" class="linkbtn xs" data-action="tl-rmphoto">Remove photo</button>' : '') + '</div>'
      + '<div id="tl-ai" class="xs tl-ai' + (F.busy ? ' busy' : '') + '" role="status" aria-live="polite">' + (F.busy ? '<span class="spin" aria-hidden="true"></span> Reading your tool…' : esc(F.msg || '')) + '</div>'
      + '<div class="g2"><div class="field"><label for="tl-brand">Brand</label><input id="tl-brand" name="brand" class="input" maxlength="40" list="tl-brands" autocomplete="off" placeholder="e.g. Milwaukee" value="' + v('brand', t?.brand) + '"></div>'
      + '<div class="field"><label for="tl-type">Type of tool</label><input id="tl-type" name="type" class="input" maxlength="40" list="tl-types" autocomplete="off" placeholder="Pick or type" value="' + v('type', t?.type) + '"></div></div>'
      + '<div class="field"><label for="tl-model">Model</label><input id="tl-model" name="model" class="input" maxlength="80" autocomplete="off" placeholder="e.g. M18 FUEL 1/4&quot; Hex Impact Driver 2953-20" value="' + v('model', t?.model) + '"></div>'
      + '<div class="field"><label for="tl-note">Note <span class="xs muted">(optional)</span></label><input id="tl-note" name="note" class="input" maxlength="140" autocomplete="off" placeholder="e.g. Own it, bring it to every job" value="' + v('note', t?.note) + '"></div>'
      + '<datalist id="tl-brands">' + TL_BRANDS.map((b) => '<option value="' + esc(b) + '"></option>').join('') + '</datalist><datalist id="tl-types">' + TL_TYPES.map((b) => '<option value="' + esc(b) + '"></option>').join('') + '</datalist>'
      + '<div class="row between card tl-vrow"><span class="grow"><b class="sm" style="color:var(--ink)">Show on my Passport</b><span class="xs muted" style="display:block">Off keeps it private. Only you will see it.</span></span><label class="switch"><input type="checkbox" name="visible" id="tl-vis"' + ((F.visible ?? t?.visible ?? true) ? ' checked' : '') + '><span class="tr"></span><span class="sr-only">Show on my Passport</span></label></div>'
      + '<p class="xs tl-err" id="tl-err" role="alert" hidden></p>'
      + '<button class="btn gold block" type="submit" id="tl-save">' + (sh.id ? 'Save changes' : 'Add tool') + '</button>'
      + (sh.id ? '<button class="btn block danger" type="button" data-action="tl-del" data-id="' + esc(sh.id) + '">Delete tool</button>' : '')
      + '</form>';
  }
  function tlViewSheet(sh) {
    const t = tlFind(sh.id); if (!t) return sheetHead('Tool') + '<p class="sm muted">This tool isn’t available.</p>';
    return sheetHead(esc(t.brand || t.type || 'Tool')) + '<div class="stack tl-view">' + (t.photo ? '<button type="button" class="tl-ph tl-zoom" data-action="tl-zoom" data-id="' + esc(t.id) + '" aria-label="Open photo">' + photoHtml(t.photo, false) + '</button>' : '')
      + '<div>' + (t.model ? '<div class="tl-vm">' + esc(t.model) + '</div>' : '') + (t.type ? '<div class="sm muted">' + esc(t.type) + '</div>' : '') + '</div>'
      + (t.note ? '<p class="sm tl-vn">“' + esc(t.note) + '”</p>' : '') + '<button class="btn block" type="button" data-action="close-sheet">Done</button></div>';
  }
  function tlManageSheet() {
    const d = tlMineData(); if (!d) return sheetHead('Tools') + skel(1);
    const items = d.items.map((t, i) => '<li class="tl-mi" data-tl-id="' + esc(t.id) + '"><span class="tl-th">' + (t.photo ? photoHtml(t.photo, false) : '<span aria-hidden="true">🧰</span>') + '</span><div class="grow" style="min-width:0"><div class="sm tl-mt">' + esc(tlName(t)) + '</div><div class="xs muted tl-mt">' + esc(t.type || '') + (!t.visible ? ' <span class="pill">Hidden</span>' : '') + '</div>'
      + '<div class="row tl-mrow"><label class="switch tl-sw"><input type="checkbox" data-tl-vis="' + esc(t.id) + '"' + (t.visible ? ' checked' : '') + '><span class="tr"></span><span class="xs">' + (t.visible ? 'Shown' : 'Hidden') + '</span><span class="sr-only"> on Passport: ' + esc(tlName(t)) + '</span></label><button type="button" class="linkbtn xs" data-action="tl-edit" data-id="' + esc(t.id) + '">Edit</button></div></div>'
      + '<div class="tl-mv"><button class="iconbtn" type="button" data-action="tl-move" data-id="' + esc(t.id) + '" data-d="-1" aria-label="Move up: ' + esc(tlName(t)) + '"' + (i === 0 ? ' disabled' : '') + '>▲</button><button class="iconbtn" type="button" data-action="tl-move" data-id="' + esc(t.id) + '" data-d="1" aria-label="Move down: ' + esc(tlName(t)) + '"' + (i === d.items.length - 1 ? ' disabled' : '') + '>▼</button></div></li>').join('');
    return sheetHead('Edit Tools') + '<div class="stack tl-manage">'
      + '<div class="row between card tl-vrow"><span class="grow"><b class="sm" style="color:var(--ink)">Show tools on my Passport</b><span class="xs muted" style="display:block">Off hides the whole section from everyone but you.</span></span><label class="switch"><input type="checkbox" id="tl-show" data-tl-show' + (d.show ? ' checked' : '') + '><span class="tr"></span><span class="sr-only">Show tools on my Passport</span></label></div>'
      + (d.items.length ? '<p class="xs muted" style="margin:0">Use ▲ ▼ to change the order. Switch a tool off to keep it private. ' + d.items.length + ' of ' + TL_MAX + '.</p><ol class="tl-ml">' + items + '</ol>' : '<p class="sm muted" style="margin:0">No tools yet.</p>')
      + (d.items.length < TL_MAX ? '<button class="btn small gold" type="button" data-action="tl-add">' + icon('i-plus') + ' Add a tool</button>' : '<p class="xs muted" style="margin:0">That’s the max of ' + TL_MAX + '. Remove one to add another.</p>')
      + '<button class="btn block" type="button" data-action="close-sheet">Done</button></div>';
  }
  { const rs = renderSheet; renderSheet = (sh) => { if (sh.key === 'tl-edit') return tlEditSheet(sh); if (sh.key === 'tl-view') return tlViewSheet(sh); if (sh.key === 'tl-manage') return tlManageSheet(); return rs(sh); }; }
  async function tlReload() { const id = meId(); if (!id) return; const d = await API().tlList(id, id).catch(() => null); if (d) S.tl = d; }
  { const lr = loadRoute; loadRoute = async () => { await lr(); const r = S.route;
    try { if (r === 'passport' && meId() && !isEmployer()) S.tl = await API().tlList(meId(), meId());
      else if (r === 'u' && S.user && S.user.kind === 'worker' && meId()) S.tl = await API().tlList(S.user.id, meId());
      else if (r === 'share' && S.shared?.state === 'ok') S.tl = await API().tlShared(S.params[0]); } catch (e) { console.warn('tools', e); } }; }
  const tlOpenEdit = (id, back) => { const t = id ? tlFind(id) : null; S.tlBack = !!back; S.tlForm = t ? { visible: t.visible } : { visible: true }; S.tlSeq = (S.tlSeq || 0) + 1; S.sheet = { key: 'tl-edit', id: id || '', n: S.tlSeq }; rerenderSheet(); };
  const tlAfter = async (back) => { await tlReload(); S.tlForm = null; S.sheet = back ? { key: 'tl-manage' } : null; sheetKey = undefined; render(); };
  // AI fill: only fills empty fields, or fields still holding the previous AI suggestion, so typing is never overwritten.
  let tlAiSeq = 0;
  const TL_DEMO = { brand: 'Milwaukee', model: 'M18 FUEL 1/4" Hex Impact Driver 2953-20', type: 'Impact driver' };
  const tlStatus = (html, busy) => { const el = document.getElementById('tl-ai'); if (el) { el.innerHTML = html; el.classList.toggle('busy', !!busy); } const b = document.querySelector('#sheet [data-action="tl-ai"]'); if (b) b.disabled = !!busy; };
  async function tlAi(force) {
    const F = S.tlForm; if (!F) return; const t = S.sheet?.id ? tlFind(S.sheet.id) : null; const ph = F.photo || (!F.removePhoto && t?.photo) || null; if (!ph) return;
    const seq = ++tlAiSeq; F.busy = true; tlStatus('<span class="spin" aria-hidden="true"></span> Reading your tool…', true);
    let r = null;
    if (!LIVE) { await new Promise((ok) => setTimeout(ok, 700)); r = TL_DEMO; }
    else { const img = await aiDownscale(ph.src).catch(() => null); if (img) r = await aiPost('/api/ai/tool', { image: img }, 12000); }
    if (seq !== tlAiSeq || S.tlForm !== F || S.sheet?.key !== 'tl-edit') return;
    F.busy = false;
    if (!r || r.limited || !(r.brand || r.model || r.type)) { F.msg = r?.limited ? 'You’ve used today’s AI tool reads. Type it in below.' : 'AI couldn’t read this one. Type the brand and model below.'; tlStatus(esc(F.msg), false); if (force) document.getElementById('tl-brand')?.focus(); return; }
    const prev = F.ai || {}, filled = {};
    for (const [id, val] of [['tl-brand', r.brand], ['tl-model', r.model], ['tl-type', r.type]]) { const el = document.getElementById(id); if (!el || !val) continue; if (el.value.trim() && !(el.value === prev[id])) continue; el.value = val; filled[id] = val; }
    F.ai = { ...prev, ...filled };
    F.aiBag = F.aiBag || {}; for (const [id, fld] of [['tl-brand', 'brand'], ['tl-model', 'model'], ['tl-type', 'tool_type']]) if (filled[id]) aiMark(F.aiBag, 'tool', fld, filled[id], aiTradeKey());
    F.msg = Object.keys(filled).length ? '✨ AI filled this in. Check it and fix anything that’s off.' : '✨ AI made a guess, but you’d already filled those in.';
    tlStatus(esc(F.msg), false);
  }
  Object.assign(ACTIONS, {
    'tl-add': () => { if ((tlMineData()?.items.length || 0) >= TL_MAX) { toast('You can list up to ' + TL_MAX + ' tools. Remove one first.', true); return; } tlOpenEdit('', S.sheet?.key === 'tl-manage'); },
    'tl-edit': (d) => tlOpenEdit(d.id, S.sheet?.key === 'tl-manage'),
    'tl-open': (d) => { const t = tlFind(d.id); if (!t) return; if (S.tl?.own && S.tl.uid === meId()) tlOpenEdit(d.id, false); else { S.sheet = { key: 'tl-view', id: d.id }; rerenderSheet(); } },
    'tl-zoom': (d) => { const t = tlFind(d.id); if (t?.photo) openGallery([t.photo], 0); },
    'tl-manage': async () => { S.sheet = { key: 'tl-manage' }; if (!tlMineData()) { rerenderSheet(); await tlReload(); } rerenderSheet(); },
    'tl-ai': () => { if (!S.tlForm?.busy) tlAi(true); },
    'tl-rmphoto': () => { const F = S.tlForm; if (!F) return; tlAiSeq++; F.photo = null; F.removePhoto = true; F.busy = false; tlKeepForm(); sheetKey = undefined; render(); },
    'tl-brand': (d) => { S.tlBrand = d.b || ''; render(); },
    'tl-all': (d) => { S.tlAll = S.tlAll === d.k ? null : d.k; render(); if (S.tlAll !== d.k) document.getElementById('tl-sec')?.scrollIntoView({ block: 'start' }); },
    'tl-del': async (d) => { const t = tlFind(d.id); if (!confirm('Delete ' + (t ? tlName(t) : 'this tool') + ' from your Passport?')) return; if (await run(() => API().tlDelete(meId(), d.id), 'Tool deleted') !== undefined) await tlAfter(S.tlBack); },
    'tl-move': async (d) => { const D = tlMineData(); if (!D) return; const ids = D.items.map((t) => t.id); const i = ids.indexOf(d.id), j = i + Number(d.d); if (i < 0 || j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]];
      const m = new Map(D.items.map((t) => [t.id, t])); D.items = ids.map((id) => m.get(id)); sheetKey = undefined; render(); await run(() => API().tlOrder(meId(), ids)); await tlReload(); sheetKey = undefined; render();
      document.querySelector('#sheet [data-tl-id="' + CSS.escape(d.id) + '"] [data-d="' + d.d + '"]:not([disabled])')?.focus(); },
  });
  // keep typed values when the sheet re-renders (photo removed)
  function tlKeepForm() { const f = document.querySelector('#sheet form[data-form="tl-save"]'); if (!f || !S.tlForm) return; const fd = new FormData(f); for (const k of ['brand', 'model', 'type', 'note']) S.tlForm[k] = String(fd.get(k) || ''); S.tlForm.visible = !!f.querySelector('#tl-vis')?.checked; }
  document.addEventListener('change', async (e) => {
    const el = e.target;
    if (el?.matches?.('input[data-tl-photo]')) { const file = el.files?.[0]; el.value = ''; if (!file || !S.tlForm) return; const F = S.tlForm;
      const src = await run(() => readPhoto(file, 1280)); if (!src || S.tlForm !== F) return;
      tlKeepForm(); F.photo = { type: 'upload', src, alt: 'Tool photo' }; F.removePhoto = false; F.msg = ''; sheetKey = undefined; render(); tlAi(false); return; }
    if (el?.matches?.('input[data-tl-show]')) { const on = el.checked; if (await run(() => API().tlSetShow(meId(), on), on ? 'Tools are on your Passport' : 'Tools section hidden. Only you can see it.') === undefined) el.checked = !on; await tlReload(); sheetKey = undefined; render(); return; }
    if (el?.dataset?.tlVis) { const on = el.checked; if (await run(() => API().tlSetVisible(meId(), el.dataset.tlVis, on), on ? 'Shown on your Passport' : 'Hidden. Only you can see it.') === undefined) el.checked = !on; await tlReload(); sheetKey = undefined; render(); }
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest?.('form[data-form="tl-save"]'); if (!f) return; e.preventDefault(); e.stopImmediatePropagation();
    const F = S.tlForm || {}, fd = new FormData(f), id = f.dataset.id || '';
    const d = { brand: String(fd.get('brand') || '').trim(), model: String(fd.get('model') || '').trim(), type: String(fd.get('type') || '').trim(), note: String(fd.get('note') || '').trim(), visible: !!f.querySelector('#tl-vis')?.checked, photo: F.photo || null, removePhoto: !!F.removePhoto && !F.photo };
    const err = f.querySelector('#tl-err');
    if (!d.brand && !d.model && !d.type) { err.textContent = 'Add at least a brand, a model or the type of tool.'; err.hidden = false; f.querySelector('#tl-brand')?.focus(); return; }
    err.hidden = true; const btn = f.querySelector('#tl-save'); btn.disabled = true; btn.textContent = 'Saving…';
    const ok = await run(() => API().tlSave(meId(), id, d), id ? 'Tool saved' : '🧰 Tool added to your Passport');
    if (ok === undefined) { btn.disabled = false; btn.textContent = id ? 'Save changes' : 'Add tool'; return; }
    if (F.aiBag) aiFlush(F.aiBag, { brand: d.brand, model: d.model, tool_type: d.type });
    await tlAfter(S.tlBack);
  }, true);
}

// v62: How Kallus works, new sections for multi-photo posts (v58), Passport Highlights (v61) and Tools (v62).
{
  const dots = '<div class="hp-dots"><i class="on"></i><i></i><i></i></div>';
  const mp = ['Multi-photo', 'Post up to 10 photos at once.', 'Add up to 10 photos to one post. People swipe through them, and the first photo is the cover. AI fill reads that first photo.',
    '<div class="hp-m" aria-hidden="true"><div class="hp-mp">' + hpPh('frame', 'wide') + '<span class="hp-cnt">1/3</span></div>' + dots + '</div>'];
  const hl = ['Highlights', 'Set apart your best work.', 'Open one of your posts, tap ⋯ and choose <b>Highlight on Passport</b>. Pin up to 6 to the top of your Passport, reorder them with the ▲ ▼ arrows and, if you want, sort them into groups like “Kitchens”. A highlight is seen by the same people who can see the post.',
    '<div class="hp-m" aria-hidden="true"><div class="hp-hl-h"><b class="sm">★ Highlights</b></div><div class="hp-tiles">' + hpPh('panel') + hpPh('frame') + hpPh('pipe') + '</div></div>'];
  const tl = ['Tools', 'Show the tools you bring.', 'On your Passport, tap <b>Add a tool</b> and take or pick a photo. AI fills in the brand, model and type of tool, and you can fix anything before you save. Show or hide each tool, or turn the whole Tools section off.',
    '<div class="hp-m" aria-hidden="true"><div class="hp-tl"><div class="hp-tlc"><span class="hp-tli">🧰</span><b class="sm">Milwaukee</b><span class="xs muted">M18 FUEL Impact Driver</span></div><div class="hp-tlc"><span class="hp-tli">🧰</span><b class="sm">Klein Tools</b><span class="xs muted">Clamp meter</span><span class="pill">Hidden</span></div></div></div>'];
  const iP = HP_WALK.findIndex((x) => x[0] === 'Passport'), iProof = HP_WALK.findIndex((x) => x[0] === 'Proof');
  if (iP >= 0) HP_WALK.splice(iP + 1, 0, hl, tl); else HP_WALK.push(hl, tl);
  HP_WALK.splice(iProof >= 0 ? iProof + 1 : HP_WALK.length, 0, mp);
}

// v64: "My crew joined" moment. Invite links remember who sent them (first link wins, 30 days, this browser), the sign-up carries it
// to the server (handle_new_user records it; claim_referral is the fallback for an account under 24h old), the new member gets
// "<name> invited you" with a one-tap Join crew, and the inviter gets an invite_joined alert, a one-time celebration card and a count.
// DB: migration 036 (referrals, private.record_referral/referral_notify, my_referral, join_referrer_crew, my_invite_stats, invite_preview).
{
  const REF_KEY = 'kallus.ref', REF_TTL = 30 * 864e5;
  const sbr = (fn, args) => KallusAPI.adapter.sb.rpc(fn, args || {}).then(({ data, error }) => { if (error) throw new Error(error.message); return data; });
  const hasSession = () => { if (S.session) return true; try { return Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k) && localStorage.getItem(k)); } catch { return false; } };
  const refFromHash = () => { let x; try { x = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent); } catch { return null; }
    if (x[0] === 'u' && x[1]) { if (/^@[A-Za-z0-9._]{3,20}$/.test(x[1])) return x[1].toLowerCase(); if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x[1])) return x[1].toLowerCase(); }
    if (x[0] === 'share' && x[1] && /^[A-Za-z0-9_-]{6,120}$/.test(x[1])) return 's:' + x[1];
    return null; };
  const refGet = () => { try { const v = JSON.parse(localStorage.getItem(REF_KEY) || 'null'); if (v && v.k && Date.now() - v.t < REF_TTL) return v.k; if (v) localStorage.removeItem(REF_KEY); } catch {} return null; };
  const refSrcNow = () => { try { return new URLSearchParams(location.search).get('src') === 'sticker' ? 'sticker' : ''; } catch { return ''; } };   // v65: a Passport QR sticker scan opens kallus.app/@handle?src=sticker
  const refSrc = () => { try { const v = JSON.parse(localStorage.getItem(REF_KEY) || 'null'); return v && v.s === 'sticker' ? 'sticker' : ''; } catch { return ''; } };
  const refCapture = () => { if (!LIVE || hasSession() || refGet()) return; const k = refFromHash(); if (k) { const sc = refSrcNow(); try { localStorage.setItem(REF_KEY, JSON.stringify(sc ? { k, t: Date.now(), s: sc } : { k, t: Date.now() })); } catch {} } };   // first touch wins
  refCapture(); window.addEventListener('hashchange', refCapture);
  const first = (n) => String(n || '').trim().split(/\s+/)[0] || 'them';
  const refBits = (p) => [tradeLabel(p.trade) || p.title, [p.city, p.region].filter(Boolean).join(', ')].filter(Boolean).join(' · ');

  // sign-up carries the referral in the account metadata, so it survives the confirm-email round trip on any device
  SupabaseAdapter.prototype.signUp = async function ({ email, password, displayName, kind, agreed }) {
    if (agreed !== true) throw new Error('Please confirm you’re 16 or older and agree to the Terms and Privacy Policy.');
    const meta = { display_name: displayName, kind, age_confirmed: true, terms_version: TERMS_VERSION }; const ref = refGet(); if (ref) { meta.ref = ref; if (refSrc()) meta.ref_src = refSrc(); }
    const { data, error } = await this.sb.auth.signUp({ email, password, options: { emailRedirectTo: this._redirect(), data: meta } }); if (error) throw error; return { needsConfirm: !data.session };
  };

  // sign-up screen: "<name> invited you to Kallus"
  const loadPreview = () => { const k = refGet(); if (!k || S.refPv?.k === k || S.refPvBusy) return; S.refPvBusy = true;
    sbr('invite_preview', { p_key: k }).then((p) => { S.refPvBusy = false; if (!p) return; const firstTime = !S.refPv; S.refPv = { ...p, k }; if (firstTime && !S.authMsg && !S.invite) S.authTab = 'signup'; if (S.route === 'auth') render(); }).catch(() => { S.refPvBusy = false; }); };
  { const va = viewAuth; viewAuth = () => { let h = va(); if (!LIVE) return h; loadPreview(); const p = S.refPv; if (!p || S.invite || p.k !== refGet()) return h;
    const card = '<div class="card section ref-card" role="note"><div class="row" style="gap:12px">' + avBox(p.displayName, p.color, pubUrl(p.avatarUrl), 'md') + '<div class="grow" style="min-width:0"><div class="xs muted">You’re invited</div><b class="ref-h">' + esc(p.displayName) + ' invited you to Kallus</b><div class="xs muted ell">' + esc(refBits(p)) + '</div></div></div><p class="xs muted" style="margin:8px 0 0">Create your account and you can join ' + esc(first(p.displayName)) + '’s crew in one tap.</p></div>';
    return h.replace('<div class="au-pitch"', card + '<div class="au-pitch"'); }; VIEWS.auth = viewAuth; }

  // after sign-in: hand any stored referral to the server once, then load my own referral (invitee) for the welcome sheet
  { const lb = loadBase; loadBase = async () => { await lb(); if (!LIVE || !meId()) return;
    const k = refGet(); if (k && S.refClaimFor !== meId()) { S.refClaimFor = meId(); try { await sbr('claim_referral', refSrc() ? { p_key: k, p_channel: 'sticker' } : { p_key: k }); try { localStorage.removeItem(REF_KEY); } catch {} } catch (e) { console.warn('ref', e); } }
    if (S.me?.onboardedAt && S.myRefFor !== meId()) { S.myRefFor = meId(); S.myRef = await sbr('my_referral').catch(() => null); } }; }
  const blockedRoute = () => ['auth', 'onboard', 'consent'].includes(S.route);
  const maybeWelcome = () => { const r = S.myRef; if (!r || r.seen || S.refShown || blockedRoute() || !S.me?.onboardedAt) return false;
    if (r.connection === 'accepted') { r.seen = true; sbr('referral_welcome_seen').catch(() => {}); return false; }
    S.refShown = true; S.refNext = S.sheet && S.sheet.key !== 'ref-welcome' ? S.sheet : null; sheetKey = null; S.sheet = { key: 'ref-welcome' }; render(); return true; };
  const celebKey = () => 'kallus.refCeleb.' + meId();
  const celebrated = () => { try { return JSON.parse(localStorage.getItem(celebKey()) || '[]'); } catch { return []; } };
  const refCelebrate = () => { if (!LIVE || !meId() || S.sheet || blockedRoute() || document.hidden) return;
    const done = celebrated(), n = (S.notifs || []).find((x) => x.kind === 'invite_joined' && !x.readAt && x.actorId && !done.includes(x.id)); if (!n) return;
    try { localStorage.setItem(celebKey(), JSON.stringify([...done, n.id].slice(-50))); } catch {}
    S.sheet = { key: 'ref-joined', id: n.id }; render(); loadStats(); };
  const loadStats = () => sbr('my_invite_stats').then((s) => { S.inviteStats = Number(s?.joined || 0); if (['invite', 'ref-joined'].includes(S.sheet?.key)) rerenderSheet(); }).catch(() => {});
  { const lr = loadRoute; loadRoute = async () => { await lr(); if (!LIVE || !meId()) return; if (!maybeWelcome()) refCelebrate(); }; }
  setInterval(() => { if (LIVE && meId()) refCelebrate(); }, 15000);

  // notifications: "<name> just joined Kallus from your invite" + Welcome them
  NOTIF_ICON.invite_joined = 'i-crew';
  { const nt = notifText; notifText = (g, plain = false) => { if (g.kind !== 'invite_joined') return nt(g, plain);
    const a = g.items[0], nm = plain ? notifName(a) : '<b>' + esc(notifName(a)) + '</b>', crew = a.actorId && connState(a.actorId) === 'connected';
    return nm + ' just joined Kallus from your invite' + (crew ? (plain ? ' and is in your crew' : ' <span class="muted">· in your crew</span>') : ''); }; }
  { const tg = notifTarget; notifTarget = (n) => (n.kind === 'invite_joined' && n.actorId ? '#/u/' + n.actorId : tg(n)); }
  { const nr = notifRow; notifRow = (g) => { const h = nr(g); const a = g.items[0]; if (g.kind !== 'invite_joined' || !a.actorId) return h;
    const btn = '<div class="nreq"><button class="btn small gold" type="button" data-action="say-hi" data-id="' + esc(a.actorId) + '">Welcome them</button></div>';
    const i = h.lastIndexOf('<button class="ndot"'); return i >= 0 ? h.slice(0, i) + btn + h.slice(i) : h.replace(/<\/div>$/, btn + '</div>'); }; }

  // sheets
  { const rs = renderSheet; renderSheet = (sh) => { const k = sh?.key;
    if (k === 'invite') { let h = rs(sh); if (!LIVE) return h;
      h = h.replace('New people land on your profile and can connect with you.', 'New people see your name when they sign up and can join your crew in one tap.');
      const n = S.inviteStats, line = n == null ? '' : n > 0 ? '<p class="sm ref-count" role="status">🎉 <b>' + n + (n === 1 ? ' person' : ' people') + '</b> joined from your invite</p>' : '<p class="xs muted ref-count">No one yet. When someone signs up from your link, you’ll hear about it right away.</p>';
      return h.replace('<div class="invite-qr">', line + '<div class="invite-qr">'); }
    if (k === 'ref-welcome') { const r = S.myRef; if (!r) return sheetHead('Welcome'); const p = r.referrer, f = esc(first(p.displayName));
      return '<div class="grab" aria-hidden="true"></div><div class="sheet-h"><h2 id="sheet-title" style="font-size:18px">Welcome to Kallus</h2><button class="iconbtn" type="button" data-action="ref-skip" aria-label="Close">' + icon('i-x') + '</button></div>'
        + '<div class="stack ref-w"><div class="ref-av">' + avBox(p.displayName, p.color, pubUrl(p.avatarUrl), 'xl') + '</div><h3 class="ref-t">' + esc(p.displayName) + ' invited you to Kallus</h3>'
        + (refBits(p) ? '<div class="sm muted">' + esc(refBits(p)) + '</div>' : '') + '<p class="sm" style="margin:4px 0 6px">Join ' + f + '’s crew to see their work on Proof and message each other.</p>'
        + '<button class="btn gold block" type="button" data-action="ref-join">' + icon('i-crew') + ' Join ' + f + '’s crew</button><button class="btn ghost block" type="button" data-action="ref-skip">Not now</button></div>'; }
    if (k === 'ref-joined') { const n = (S.notifs || []).find((x) => x.id === sh.id); const a = n?.actor || { displayName: n?.actorName || 'Someone' }; const c = S.inviteStats;
      return sheetHead('Your invite worked 🎉') + '<div class="stack ref-w"><div class="ref-av">' + avBox(a.displayName, a.color, a.avatarUrl, 'xl') + '</div><h3 class="ref-t">' + esc(a.displayName) + ' just joined Kallus from your invite</h3>'
        + (n?.snippet ? '<div class="sm muted">' + esc(n.snippet) + '</div>' : '') + (c > 1 ? '<p class="sm ref-count">That’s <b>' + c + ' people</b> from your invite so far.</p>' : '')
        + (n?.actorId ? '<button class="btn gold block" type="button" data-action="say-hi" data-id="' + esc(n.actorId) + '">' + icon('i-send') + ' Welcome them</button><a class="btn ghost block" href="#/u/' + esc(n.actorId) + '" data-action="close-sheet-nav">View profile</a>' : '') + '</div>'; }
    return rs(sh); }; }
  const after = () => { const nx = S.refNext; S.refNext = null; sheetKey = null; S.sheet = nx; render(); };
  Object.assign(ACTIONS, {
    'ref-join': async () => { const r = S.myRef; if (!r) return; const p = r.referrer;
      const ok = await run(() => sbr('join_referrer_crew'), 'You and ' + first(p.displayName) + ' are crew now'); if (ok === undefined) return;
      r.seen = true; r.connection = 'accepted'; S.conns = { ...(S.conns || {}), [p.id]: 'connected' }; after(); },
    'ref-skip': () => { if (S.myRef) S.myRef.seen = true; sbr('referral_welcome_seen').catch(() => {}); after(); },
  });
  { const oi = ACTIONS['open-invite']; ACTIONS['open-invite'] = (d) => { oi(d); if (LIVE && meId()) loadStats(); }; }
}

// v65: Passport QR stickers. "Print QR stickers" on the owner's Passport and the invite sheet opens a sheet to pick Hard hat (2 in), Toolbox (3 in)
// or Truck window (4 in), light or dark, with or without name and trade. Everything is drawn client-side on a canvas (same vendored qrcode lib as the
// invite QR, error correction Q, 4-module quiet zone): PNG at 300 DPI (pHYs chunk written), a US Letter print sheet with exact inch sizes and corner
// cut marks (named @page 'stk'), and a one-page Letter PDF (JPEG at 300 DPI) for phones. The QR opens kallus.app/@handle?src=sticker; v64's referral
// capture stores the 'sticker' channel and migration 037 records it in referrals.channel. No server calls except the owner's own count.
{
  const SZ = { hat: { inch: 2, label: 'Hard hat', cols: 3, rows: 4 }, box: { inch: 3, label: 'Toolbox', cols: 2, rows: 3 }, truck: { inch: 4, label: 'Truck window', cols: 1, rows: 2 } };
  const PG = { w: 8.5, h: 11, gap: 0.3, top: 0.6 }, DPI = 300;
  const STK = { size: 'hat', style: '', text: true, note: '', img: '', joined: null };
  const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif', SERIF = 'Georgia, "Times New Roman", serif';
  const isDark = () => (STK.style || (STK.size === 'truck' ? 'dark' : 'light')) === 'dark';
  const isNative = () => { try { const C = window.Capacitor; return !!(C && ((typeof C.isNativePlatform === 'function' && C.isNativePlatform()) || (typeof C.getPlatform === 'function' && C.getPlatform() !== 'web') || C.isNative === true)); } catch { return false; } };
  const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const coarse = () => { try { return matchMedia('(pointer: coarse)').matches; } catch { return false; } };
  const info = () => { const me = S.me || {}, hOk = me.handle && HANDLE_OK.test(me.handle);
    return { url: profileLink(meId(), me.handle) + '?src=sticker', show: hOk ? 'kallus.app/@' + me.handle : 'kallus.app/u/' + String(meId() || '').slice(0, 8), name: String(me.displayName || '').replace(/\s+/g, ' ').trim(), trade: tradeLabel(me.trade) || me.title || '' }; };
  const opts = () => Object.assign(info(), { dark: isDark(), text: STK.text, size: STK.size, inch: SZ[STK.size].inch });
  const slug = (o) => SZ[o.size].label.toLowerCase().replace(/\s+/g, '-') + '-' + SZ[o.size].inch + 'in';

  const rrect = (c, x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
  /** Draw text centred at x, shrinking the font to fit max width (min 55%), then trimming with an ellipsis. */
  const fitText = (c, text, weight, family, size, max, x, y) => { let f = size; const set = () => { c.font = weight + ' ' + f + 'px ' + family; };
    set(); let w = c.measureText(text).width; if (w > max) { f = Math.max(size * 0.55, size * max / w); set(); }
    let t = text; while (t.length > 1 && c.measureText(t).width > max) t = t.slice(0, -1).replace(/\s+$/, ''); if (t !== text) t += '…'; c.fillText(t, x, y); };
  function logo(c, cx, cy, s, gold, snow) {
    const k = s / 1024, X = (x) => cx + (x - 512) * k, Y = (y) => cy + (y - 512) * k;
    const poly = (pts) => { c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(X(p[0]), Y(p[1])) : c.moveTo(X(p[0]), Y(p[1])))); c.closePath(); };
    c.save(); c.lineJoin = 'miter'; c.strokeStyle = gold; c.fillStyle = gold;
    c.lineWidth = Math.max(22 * k, 1); poly([[512, 36], [988, 512], [512, 988], [36, 512]]); c.stroke();
    c.lineWidth = Math.max(10 * k, 0.7); poly([[512, 92], [932, 512], [512, 932], [92, 512]]); c.stroke();
    poly([[292.4, 667.2], [391.4, 514.2], [477.8, 667.2]]); c.fill(); poly([[546.2, 667.2], [636.2, 521.4], [731.6, 667.2]]); c.fill(); poly([[353.6, 667.2], [512, 368.4], [670.4, 667.2]]); c.fill();
    c.fillRect(X(278), Y(661.8), 468 * k, 12 * k);
    c.fillStyle = snow; poly([[512, 368.4], [567.8, 451.2], [548, 433.2], [533.6, 462], [513.8, 436.8], [495.8, 458.4], [481.4, 440.4], [463.4, 453]]); c.fill(); c.restore();
  }
  /** One square sticker, px wide. Layout is in percent units (u = px / 100) so every size is the same design. */
  function draw(cv, px, o) {
    cv.width = cv.height = px; const c = cv.getContext('2d'), u = px / 100, d = !!o.dark;
    const BG = d ? '#14110d' : '#f4f1ea', INK = d ? '#f4f1ea' : '#1c1a16', GOLD = d ? '#d4b06a' : '#8f6f31', LINE = d ? '#c9a463' : '#a8843f', MUTE = d ? '#d8cfbd' : '#4a443a';
    c.fillStyle = BG; c.fillRect(0, 0, px, px);
    c.strokeStyle = LINE; c.lineWidth = 0.9 * u; rrect(c, 2.4 * u, 2.4 * u, 95.2 * u, 95.2 * u, 6 * u); c.stroke();
    c.lineWidth = 0.3 * u; rrect(c, 3.9 * u, 3.9 * u, 92.2 * u, 92.2 * u, 4.6 * u); c.stroke();
    c.textBaseline = 'alphabetic';
    const hs = 9 * u, gap = 2.4 * u; c.font = '700 ' + 6.4 * u + 'px ' + SERIF; const tw = c.measureText('KALLUS').width, x0 = (px - (hs + gap + tw)) / 2;
    logo(c, x0 + hs / 2, 10.2 * u, hs, LINE, '#f4f1ea'); c.textAlign = 'left'; c.fillStyle = INK; c.fillText('KALLUS', x0 + hs + gap, 12.5 * u);
    c.textAlign = 'center'; c.fillStyle = INK; fitText(c, 'Scan my Passport', '700', SERIF, 8.6 * u, 86 * u, 50 * u, 23.6 * u);
    const hasText = o.text && (o.name || o.trade), yTop = 26.5, yBot = hasText ? 75 : 88.5, area = Math.min(yBot - yTop, 66) * u;
    // error correction Q (survives scuffs); M only when Q would push the modules under ~0.55 mm at this sticker's real size
    const mk = (lvl) => { const z = qrcode(0, lvl); z.addData(o.url); z.make(); return z; }; let q = mk('Q'); const mmOf = (z) => Math.floor(area / (z.getModuleCount() + 8)) / px * (o.inch || 2) * 25.4;
    if (mmOf(q) < 0.55) { const z = mk('M'); if (mmOf(z) > mmOf(q)) q = z; }
    const n = q.getModuleCount(), tot = n + 8, m = Math.max(1, Math.floor(area / tot)), pan = m * tot, qx = Math.round((px - pan) / 2), qy = Math.round(yTop * u + (Math.min(yBot - yTop, 66) * u - pan) / 2);
    c.fillStyle = '#ffffff'; rrect(c, qx, qy, pan, pan, 1.4 * u); c.fill();
    c.fillStyle = '#000000'; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) c.fillRect(qx + (x + 4) * m, qy + (y + 4) * m, m, m);
    if (hasText) {
      if (o.name) { c.fillStyle = INK; fitText(c, o.name, '700', SANS, 7.2 * u, 86 * u, 50 * u, 81.6 * u); }
      if (o.trade) { c.fillStyle = GOLD; fitText(c, o.trade, '600', SANS, 4.8 * u, 86 * u, 50 * u, o.name ? 87.2 * u : 81.6 * u); }
    }
    c.fillStyle = MUTE; fitText(c, o.show, '600', SANS, 3.9 * u, 86 * u, 50 * u, 93.2 * u);
    return cv;
  }
  const layout = (size) => { const z = SZ[size], gw = z.cols * z.inch + (z.cols - 1) * PG.gap, x0 = (PG.w - gw) / 2, out = []; for (let r = 0; r < z.rows; r++) for (let k = 0; k < z.cols; k++) out.push({ x: x0 + k * (z.inch + PG.gap), y: PG.top + r * (z.inch + PG.gap) }); return out; };
  const caption = (o) => 'Kallus Passport stickers · ' + SZ[o.size].label + ' ' + SZ[o.size].inch + ' in · Print at 100% (Actual size), not Fit to page · Cut on the corner marks';
  /** Whole US Letter sheet at 300 DPI (used for the PDF). */
  function sheetCanvas(o) {
    const cv = document.createElement('canvas'); cv.width = PG.w * DPI; cv.height = PG.h * DPI; const c = cv.getContext('2d'), z = SZ[o.size];
    c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
    c.fillStyle = '#777'; c.textAlign = 'center'; c.font = '400 ' + Math.round(0.115 * DPI) + 'px ' + SANS; c.fillText(caption(o), cv.width / 2, 0.34 * DPI);
    const st = draw(document.createElement('canvas'), z.inch * DPI, o), W = z.inch * DPI, a = Math.round(0.04 * DPI), b = Math.round(0.16 * DPI);
    layout(o.size).forEach((p) => { const X = Math.round(p.x * DPI), Y = Math.round(p.y * DPI); c.drawImage(st, X, Y);
      c.fillStyle = '#777'; [X, X + W].forEach((x, i) => [Y, Y + W].forEach((y, j) => { c.fillRect(i ? x + a : x - b, y - 1, b - a, 2); c.fillRect(x - 1, j ? y + a : y - b, 2, b - a); })); });
    return cv;
  }
  const toBlob = (cv, type, qual) => new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('Couldn’t make the image'))), type, qual));
  const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  /** PNG with a pHYs chunk (300 DPI = 11811 px/m) so print shops and layout apps know the real size. */
  async function png300(cv) { const u8 = new Uint8Array(await (await toBlob(cv, 'image/png')).arrayBuffer()), ch = new Uint8Array(21), dv = new DataView(ch.buffer);
    dv.setUint32(0, 9); ch.set([0x70, 0x48, 0x59, 0x73], 4); dv.setUint32(8, 11811); dv.setUint32(12, 11811); ch[16] = 1; dv.setUint32(17, crc32(ch.subarray(4, 17)));
    const at = 33, out = new Uint8Array(u8.length + 21); out.set(u8.subarray(0, at)); out.set(ch, at); out.set(u8.subarray(at), at + 21); return new Blob([out], { type: 'image/png' }); }
  /** One-page US Letter PDF (612x792 pt) holding the sheet as a JPEG, so a phone can print it at exactly 100%. */
  function pdfOf(jpg, w, h) {
    const enc = new TextEncoder(), parts = [], offs = []; let len = 0; const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
    const obj = (n, body) => { offs[n] = len; push(n + ' 0 obj\n' + body + '\nendobj\n'); };
    push('%PDF-1.4\n'); obj(1, '<</Type/Catalog/Pages 2 0 R>>'); obj(2, '<</Type/Pages/Kids[3 0 R]/Count 1>>');
    obj(3, '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</XObject<</Im0 4 0 R>>>>/Contents 5 0 R>>');
    offs[4] = len; push('4 0 obj\n<</Type/XObject/Subtype/Image/Width ' + w + '/Height ' + h + '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ' + jpg.length + '>>\nstream\n'); push(jpg); push('\nendstream\nendobj\n');
    const cs = 'q 612 0 0 792 0 0 cm /Im0 Do Q'; obj(5, '<</Length ' + cs.length + '>>\nstream\n' + cs + '\nendstream');
    const xr = len; push('xref\n0 6\n0000000000 65535 f \n'); for (let i = 1; i <= 5; i++) push(String(offs[i]).padStart(10, '0') + ' 00000 n \n'); push('trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n' + xr + '\n%%EOF');
    const out = new Uint8Array(len); let p = 0; parts.forEach((b) => { out.set(b, p); p += b.length; }); return new Blob([out], { type: 'application/pdf' });
  }
  /** Phones and the App Store app: the share sheet (Print, Save to Files, AirDrop). Elsewhere a normal download. */
  async function deliver(blob, name, title) {
    const file = new File([blob], name, { type: blob.type });
    if ((isNative() || coarse()) && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title }); return 'shared'; } catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
    }
    if (isNative() && blob.type === 'image/png') { STK.img = URL.createObjectURL(blob); STK.note = 'Press and hold the picture to save it.'; rerenderSheet(); return 'shown'; }
    if (isNative()) { STK.note = 'Saving a PDF isn’t available inside the app on this phone. Open kallus.app in Safari to get the print sheet.'; rerenderSheet(); return 'blocked'; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 20000); return 'downloaded';
  }

  // ---- print root: exact inch sizes on a US Letter page, shown only while printing ----
  const root = () => { let r = document.getElementById('stk-print'); if (!r) { r = document.createElement('div'); r.id = 'stk-print'; r.setAttribute('aria-hidden', 'true'); document.body.appendChild(r); } return r; };
  const endPrint = () => document.body.classList.remove('stk-printing');
  window.addEventListener('afterprint', endPrint); document.addEventListener('click', () => { if (document.body.classList.contains('stk-printing')) setTimeout(endPrint, 0); }, true);
  function buildPrint(o) {
    const z = SZ[o.size], r = root(); r.textContent = ''; const page = document.createElement('div'); page.className = 'stk-page'; r.appendChild(page);
    const cap = document.createElement('p'); cap.className = 'stk-cap'; cap.textContent = caption(o); page.appendChild(cap);
    const st = draw(document.createElement('canvas'), z.inch * DPI, o);
    layout(o.size).forEach((p) => { const cell = document.createElement('div'); cell.className = 'stk-cell'; cell.dataset.size = o.size; cell.style.cssText = 'left:' + p.x + 'in;top:' + p.y + 'in;width:' + z.inch + 'in;height:' + z.inch + 'in';
      const cv = document.createElement('canvas'); cv.width = cv.height = st.width; cv.getContext('2d').drawImage(st, 0, 0); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'Passport sticker'); cell.appendChild(cv); page.appendChild(cell); });
  }
  const paint = (cv) => draw(cv, 480, opts());

  // ---- sheet ----
  const chip = (act, v, on, label, sub) => '<button type="button" data-action="' + act + '" data-v="' + v + '" aria-pressed="' + on + '">' + label + (sub ? ' <span class="stk-sub">' + sub + '</span>' : '') + '</button>';
  function sheetHtml() {
    const o = opts(), z = SZ[o.size], per = z.cols * z.rows, nat = isNative(), dk = isDark();
    const sizes = Object.keys(SZ).map((k) => chip('stk-size', k, STK.size === k, SZ[k].label, SZ[k].inch + ' in')).join('');
    const btns = nat
      ? '<button class="btn gold block" type="button" data-action="stk-pdf">' + icon('i-print') + ' Share or save the print sheet (PDF)</button><button class="btn block" type="button" data-action="stk-png">' + icon('i-link') + ' Save this sticker as a picture</button>'
      : '<button class="btn gold block" type="button" data-action="stk-print">' + icon('i-print') + ' Print sheet</button><div class="g2"><button class="btn" type="button" data-action="stk-pdf">Save sheet (PDF)</button><button class="btn" type="button" data-action="stk-png">Download PNG</button></div>';
    const joined = STK.joined > 0 ? '<p class="sm ref-count" role="status">🎉 <b>' + STK.joined + (STK.joined === 1 ? ' person' : ' people') + '</b> joined Kallus by scanning your sticker</p>' : '<p class="xs muted" style="margin:0">When someone scans your sticker and signs up, you’ll hear about it right away.</p>';
    return sheetHead('Print your Passport stickers') + '<div class="stack stk-w"><p class="sm muted" style="margin:0">Put your QR on your hard hat, toolbox or truck. Anyone who scans it lands on your Kallus page, and if they sign up it counts as your invite.</p>'
      + '<div class="seg stk-sizes" role="group" aria-label="Sticker size">' + sizes + '</div>'
      + '<div class="stk-prev' + (dk ? ' dk' : '') + '"><canvas data-stk-prev role="img" aria-label="Preview of your ' + esc(z.label.toLowerCase()) + ' sticker"></canvas></div>'
      + '<div class="row wrap stk-opts"><div class="seg small" role="group" aria-label="Sticker style">' + chip('stk-style', 'light', !dk, 'Light') + chip('stk-style', 'dark', dk, 'Dark') + '</div>'
      + '<label class="check-row stk-tg"><input type="checkbox" data-stk-text ' + (STK.text ? 'checked' : '') + '> Show my name and trade</label></div>'
      + '<div class="xs muted stk-meta">' + esc(z.label) + ' · ' + z.inch + ' × ' + z.inch + ' in · ' + per + (per === 1 ? ' sticker' : ' stickers') + ' per sheet</div>'
      + (STK.img ? '<div class="stk-save"><img src="' + STK.img + '" alt="Your sticker. Press and hold to save."></div>' : '')
      + (STK.note ? '<p class="sm stk-note" role="status">' + esc(STK.note) + '</p>' : '')
      + btns
      + '<p class="xs muted" style="margin:0">' + (nat ? 'To print, share the PDF and choose Print. Use US Letter at 100% (Actual size).' : 'Print on US Letter at 100% (Actual size), not Fit to page.' + (isIOS() ? ' On iPhone, Save sheet (PDF) then Share → Print is the most exact.' : '')) + ' Use weatherproof vinyl sticker paper, and clear laminate for a truck window. Cut on the corner marks.</p>'
      + joined + '</div>';
  }
  const loadJoined = () => { if (!LIVE || !meId()) return; KallusAPI.adapter.sb.rpc('my_invite_stats').then(({ data }) => { STK.joined = Number(data?.sticker || 0); if (S.sheet?.key === 'stickers') rerenderSheet(); }).catch(() => {}); };
  { const rs = renderSheet; renderSheet = (sh) => { const k = sh?.key; if (k === 'stickers') return sheetHtml();
    if (k === 'invite') { const h = rs(sh); if (!LIVE) return h; const i = h.lastIndexOf('</div>'); return i < 0 ? h : h.slice(0, i) + '<button class="btn small ghost" type="button" data-action="open-stickers">' + icon('i-print') + ' Print QR stickers</button>' + h.slice(i); }
    return rs(sh); }; }
  // owner's Passport: a row under "Add finished work"
  { const v = VIEWS.passport; VIEWS.passport = () => { const h = v(); if (!LIVE || !S.me || isEmployer()) return h; const m = h.match(/data-action="pp-share"[^>]*>[\s\S]*?<\/button><\/div>/); if (!m) return h;
    return h.replace(m[0], m[0] + '<div class="ppx-stk"><button class="btn small ghost block" type="button" data-action="open-stickers">' + icon('i-print') + ' Print QR stickers for your hard hat, toolbox or truck</button></div>'); }; }
  const sheetObs = new MutationObserver(() => { const cv = document.querySelector('#sheet canvas[data-stk-prev]'); if (cv) try { paint(cv); } catch (e) { console.warn('sticker preview', e); } });
  sheetObs.observe(document.getElementById('sheet'), { childList: true });
  document.addEventListener('change', (e) => { const el = e.target; if (el?.matches?.('input[data-stk-text]')) { STK.text = el.checked; rerenderSheet(); } });
  Object.assign(ACTIONS, {
    'open-stickers': () => { STK.note = ''; if (STK.img) { try { URL.revokeObjectURL(STK.img); } catch {} STK.img = ''; } sheetKey = null; setState((s) => { s.sheet = { key: 'stickers' }; }); loadJoined(); },
    'stk-size': (d) => { if (!SZ[d.v]) return; STK.size = d.v; STK.note = ''; rerenderSheet(); },
    'stk-style': (d) => { STK.style = d.v === 'dark' ? 'dark' : 'light'; rerenderSheet(); },
    'stk-print': () => { const o = opts(); try { buildPrint(o); } catch (e) { toast('Couldn’t build the print sheet', true); return; } document.body.classList.add('stk-printing'); setTimeout(() => { try { window.print(); } catch { toast('Printing isn’t available here. Use Save sheet (PDF).', true); endPrint(); } }, 80); },
    'stk-png': async () => { const o = opts(), z = SZ[o.size]; await run(async () => { const b = await png300(draw(document.createElement('canvas'), z.inch * DPI, o)); const r = await deliver(b, 'kallus-passport-sticker-' + slug(o) + '.png', 'My Kallus Passport sticker'); if (r === 'downloaded') toast('Sticker saved (' + z.inch * DPI + ' × ' + z.inch * DPI + ' px, 300 DPI)'); return true; }); },
    'stk-pdf': async () => { const o = opts(); await run(async () => { const sc = sheetCanvas(o), jb = await toBlob(sc, 'image/jpeg', 0.95), pdf = pdfOf(new Uint8Array(await jb.arrayBuffer()), sc.width, sc.height);
      const r = await deliver(pdf, 'kallus-passport-stickers-' + slug(o) + '-letter.pdf', 'My Kallus Passport stickers'); if (r === 'downloaded') toast('Print sheet saved. Print it at 100% (Actual size).'); return true; }); },
  });
  window.__stk = { SZ, PG, layout, opts, STK };   // test hook (read-only data)

  // How Kallus works: a short card after Tools
  { const q = qr('https://kallus.app/@marcus?src=sticker', 'Example sticker QR code', 'hp-stk-q'), i = HP_WALK.findIndex((x) => x[0] === 'Tools');
    const card = ['Stickers', 'Wear your Passport.', 'On your Passport tap <b>Print QR stickers</b>, pick hard hat, toolbox or truck window, then print the sheet or save the picture. Anyone who scans it lands on your Kallus page, and if they sign up it counts as your invite.',
      '<div class="hp-m" aria-hidden="true"><div class="hp-stk"><b class="sm">Scan my Passport</b>' + q + '<span class="xs">kallus.app/@marcus</span></div></div>'];
    HP_WALK.splice(i >= 0 ? i + 1 : HP_WALK.length, 0, card); }
}

// v66: Travel Mode + browse any city. A worker sets one trip (town/region/country, arrive/leave, available for work, note, show dates);
// "Visiting <city>" shows on their Passport, profile and shared links while live (60 days before arrival until the leave date), and people
// based there see "Visiting your area" with Message/Connect. Anyone signed in can switch feed, people and jobs between Home, their trip and
// any other town (private browse: kept in this browser only). DB: migrations 038 (travel_trips, set_trip/clear_trip/my_trip/get_trip/
// get_shared_trip/travel_feed/travel_people/travelers_near_me) and 039 (browse_feed/browse_people with an explicit place).
const TRAVEL_HOOKS = { visaPacket: null };   // hook: set to (trip) => '#/visa/<country>' once a visa packet feature exists; nothing renders while null
{
  const sbr = (fn, args) => KallusAPI.adapter.sb.rpc(fn, args || {}).then(({ data, error }) => { if (error) throw new Error(String(error.message || error).replace(/^.*?ERROR:\s*/, '')); return data; });
  const COUNTRY = { NZ: 'New Zealand', AU: 'Australia', CA: 'Canada', GB: 'United Kingdom', IE: 'Ireland', MX: 'Mexico', US: 'United States' };
  const day = (d) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const placeTxt = (p) => (p ? p.city + (p.country && p.country !== 'US' ? ', ' + p.country : p.region ? ', ' + p.region : '') : '');
  const homeOf = () => { const m = S.me || {}; return { city: m.city || '', region: m.region || '', country: m.country || '', lat: m.lat ?? null, lng: m.lng ?? null }; };
  const tripLive = () => !!(S.trip && S.trip.live);
  const tripDates = (t) => (t.arrive && t.leave ? day(t.arrive) + ' – ' + day(t.leave) : '');
  const tripLine = (t) => (t.status === 'soon' ? 'Heading to ' : 'Visiting ') + placeTxt(t) + (t.status === 'soon' && t.arrive ? ' · arrives ' + day(t.arrive) : tripDates(t) ? ' · ' + tripDates(t) : '');
  const badge = (t, cls) => (!t ? '' : '<div class="trip-badge ' + (cls || '') + '" role="note"><span class="trip-ic" aria-hidden="true">✈️</span><span class="trip-t"><b>' + esc(tripLine(t)) + '</b>'
    + (t.available ? ' <span class="pill ok tiny">Available for work</span>' : '') + (t.note ? '<span class="xs trip-note">' + esc(t.note) + '</span>' : '') + '</span></div>');
  const arrivingLine = (t) => (t.arrive ? (t.status === 'soon' ? 'Arriving ' + day(t.arrive) : 'Here now') + (t.leave ? ' · available until ' + day(t.leave) : '') : (t.status === 'soon' ? 'Arriving soon' : 'Here now'));

  // ---- location: home | trip | city (private browse, this browser only) ----
  const locKey = () => 'kallus.loc.' + meId(), recKey = () => 'kallus.locRecent.' + meId();
  const locGet = () => { try { const v = JSON.parse(localStorage.getItem(locKey()) || 'null'); if (v && (v.mode === 'trip' || (v.mode === 'city' && v.place && v.place.city))) return v; } catch {} return { mode: 'home' }; };
  const locSet = (v) => { try { if (!v || v.mode === 'home') localStorage.removeItem(locKey()); else localStorage.setItem(locKey(), JSON.stringify(v)); } catch {} };
  const recents = () => { try { return (JSON.parse(localStorage.getItem(recKey()) || '[]') || []).filter((p) => p && p.city).slice(0, 5); } catch { return []; } };
  const addRecent = (p) => { try { const l = [p, ...recents().filter((x) => !(x.city === p.city && x.region === p.region && x.country === p.country))].slice(0, 5); localStorage.setItem(recKey(), JSON.stringify(l)); } catch {} };
  /** The area the feed/people/jobs show right now: null = home. */
  const curLoc = () => { if (!LIVE || !meId()) return null; const v = locGet(); if (v.mode === 'trip') return tripLive() ? { mode: 'trip', place: S.trip } : null; if (v.mode === 'city') return { mode: 'city', place: v.place }; return null; };
  const pargs = (p) => ({ p_city: p.city, p_region: p.region || '', p_country: p.country || '', p_lat: p.lat ?? null, p_lng: p.lng ?? null });
  const locBar = () => { if (!LIVE || !meId()) return ''; const L = curLoc();
    if (!L) return '<div class="loc-bar" role="group" aria-label="Location"><span class="loc-ic" aria-hidden="true">' + icon('i-pin') + '</span><span class="grow sm">Showing <b>Home' + (S.me?.city ? ' · ' + esc(S.me.city) : '') + '</b></span>'
      + (tripLive() ? '<button class="btn small ghost" type="button" data-action="loc-trip">✈️ ' + esc(S.trip.city) + '</button>' : '') + '<button class="btn small ghost" type="button" data-action="open-sheet-x" data-sheet="loc-pick">Browse a city</button></div>';
    return '<div class="loc-bar away" role="group" aria-label="Location"><span class="loc-ic" aria-hidden="true">' + (L.mode === 'trip' ? '✈️' : '🧭') + '</span><span class="grow sm">' + (L.mode === 'trip' ? 'Your trip: ' : 'Browsing ') + '<b>' + esc(placeTxt(L.place)) + '</b><span class="xs muted"> · within 60 mi' + (L.mode === 'city' ? ' · only you see this' : '') + '</span></span>'
      + '<button class="btn small" type="button" data-action="open-sheet-x" data-sheet="loc-pick">Change</button><button class="btn small gold" type="button" data-action="loc-home">Back to Home</button></div>'; };

  // ---- data ----
  SupabaseAdapter.prototype.browseFeed = async function (viewerId, place, category) { const rows = await this._q(this.sb.rpc('browse_feed', { ...pargs(place), p_category: category || 'all', p_limit: 50 })); const [liked, reported] = await this._myPostFlags(rows.map((r) => r.id), viewerId); const out = rows.map((r) => Row.post(r, liked, reported)); await this._likers(out); return out; };
  const people = (rows) => (rows || []).map((r) => ({ user: Row.lite(r.profile), sameTrade: r.same_trade, sharedCrews: r.shared_crews })).filter((x) => x.user && x.user.id);
  const loadTrip = async () => { if (!LIVE || !meId()) return; try { S.trip = await sbr('my_trip'); } catch (e) { console.warn('trip', e); } };
  const loadVisitors = async (force) => { if (!LIVE || !meId() || (!force && S.visAt && Date.now() - S.visAt < 120000)) return; S.visAt = Date.now();
    try { S.visitors = (await sbr('travelers_near_me', { p_limit: 12, p_miles: (window.__range ? window.__range.rng() : 60) })).map((r) => ({ user: Row.lite(r.profile), trip: r.trip })).filter((x) => x.user); } catch (e) { S.visitors = []; } };
  { const lb = loadBase; loadBase = async () => { await lb(); if (LIVE && meId() && S.tripFor !== meId()) { S.tripFor = meId(); await loadTrip(); } }; }
  const loadAway = async () => { const L = curLoc(); if (!L) { S.away = null; return; } const key = JSON.stringify(L.place) + (S.feedCat || 'all');
    if (S.away && S.away.key === key && S.away.posts) return; S.away = { key, posts: null, people: null };
    const [posts, ppl] = await Promise.all([KallusAPI.adapter.browseFeed(meId(), L.place, S.feedCat), sbr('browse_people', { ...pargs(L.place), p_limit: 20, p_miles: (window.__range ? window.__range.rng() : 60) }).catch((e) => { if (/slow down|PT429/i.test((e && (e.message || e.code)) || '')) toast('Slow down a moment. Try again in a few minutes.', true); return []; })]);
    if (S.away && S.away.key === key) { S.away.posts = posts; S.away.people = people(ppl); } };
  { const lr = loadRoute; loadRoute = async () => { await lr(); if (!LIVE || !meId()) return; const r = S.route;
    try {
      if (r === 'crew') { await Promise.all([loadAway(), loadVisitors()]); }
      else if (r === 'jobs') { await loadVisitors(); }
      else if (r === 'u' && S.user) S.userTrip = await sbr('get_trip', { p_user: S.user.id }).catch(() => null);
      else if (r === 'passport') await loadTrip();
    } catch (e) { console.warn('travel', e); }
    if (['crew', 'jobs', 'u', 'passport'].includes(r)) render(); }; }
  { const lr = loadRoute; loadRoute = async () => { await lr(); if (S.route === 'share' && S.shared?.state === 'ok') { try { S.sharedTrip = await KallusAPI.adapter.sb.rpc('get_shared_trip', { p_token: S.params[0] }).then((x) => x.data || null); } catch { S.sharedTrip = null; } render(); } }; }
  // jobs: listings near the chosen area (60 mi unless a distance is picked)
  { const lj = loadJobs; loadJobs = async () => { await lj(); const L = curLoc(); if (!L || isEmployer()) return; const f = S.jobF;
    S.jobs = await KallusAPI.listJobs({ trade: f.trade, q: f.q, near: L.place, radius: Number(f.radius) || 60, minPay: f.minPay }); }; }

  // ---- views ----
  const visitorCards = (list) => list.map((x) => { const u = x.user, t = x.trip || {};
    return '<div class="pcard vis-card">' + '<a class="pcard-a" href="#/u/' + esc(u.id) + '">' + avBox(u.displayName, u.color, u.avatarUrl, 'lg') + '<div class="sm pcard-n">' + esc(u.displayName) + '</div><div class="xs muted pcard-t">' + esc(u.title || tradeLabel(u.trade) || '') + '</div>'
      + '<div class="xs vis-when">✈️ ' + esc(arrivingLine(t)) + '</div>' + (t.available ? '<span class="pill ok tiny">Available for work</span>' : '') + '</a><div class="vis-btns">' + connectBtn(u, 'xs') + messageBtn(u) + '</div></div>'; }).join('');
  const visitorsRow = () => { const v = S.visitors || []; if (!v.length) return '';
    return '<section class="pymk vis-row" aria-labelledby="h-vis"><div class="sec-h" style="margin:0 2px 8px"><h3 id="h-vis">✈️ Visiting your area</h3><span class="xs muted">' + v.length + (v.length === 1 ? ' tradesperson' : ' tradespeople') + ' coming to ' + esc(S.me?.city || 'town') + '</span></div><div class="pymk-row">' + visitorCards(v) + '</div></section>'; };
  const peopleRow = (L) => { const ppl = S.away?.people; if (!ppl) return ''; if (!ppl.length) return '<p class="xs muted away-none">No one on Kallus lists ' + esc(L.place.city) + ' as home yet.</p>';
    return '<section class="pymk" aria-labelledby="h-away-p"><div class="sec-h" style="margin:0 2px 8px"><h3 id="h-away-p">People in ' + esc(L.place.city) + '</h3></div><div class="pymk-row">'
      + ppl.map((x) => { const u = x.user; return '<div class="pcard"><a class="pcard-a" href="#/u/' + esc(u.id) + '">' + avBox(u.displayName, u.color, u.avatarUrl, 'lg') + '<div class="sm pcard-n">' + esc(u.displayName) + '</div><div class="xs muted pcard-t">' + esc(u.title || tradeLabel(u.trade) || '') + '</div><div class="xs pcard-r">' + (u.hiring ? 'Hiring' : x.sameTrade ? 'Also ' + esc(tradeLabel(u.trade) || 'in your trade') : 'In ' + esc(u.city || L.place.city)) + '</div></a>' + connectBtn(u, 'block') + '</div>'; }).join('') + '</div></section>'; };
  { const v = VIEWS.crew; VIEWS.crew = () => { const h = v(); if (!LIVE || !meId()) return h; const L = curLoc(); const bar = locBar();
    if (!L) { const vr = visitorsRow(); const i = h.indexOf('<div class="ig-tabs"'); return i >= 0 ? h.slice(0, i) + bar + vr + h.slice(i) : bar + vr + h; }
    const a = S.away, posts = a?.posts;
    const list = !posts ? skelCard() + skelCard() : posts.length ? posts.slice(0, 30).map((p) => postCard(p)).join('') : '<div class="empty">No posts from around ' + esc(L.place.city) + ' yet.' + (L.mode === 'trip' ? ' When you get there, post your first job and you’ll be the first.' : '') + '</div>';
    return '<div class="away-wrap">' + bar + (L.mode === 'trip' ? badge(S.trip, 'mine') : '') + peopleRow(L) + '<div class="sec-h" style="margin:14px 2px 8px"><h3>Posts around ' + esc(L.place.city) + '</h3></div><div class="away-feed">' + list + '</div></div>'; }; VIEWS.crew = VIEWS.crew; }
  { const v = VIEWS.jobs; VIEWS.jobs = () => { const h = v(); if (!LIVE || !meId()) return h; const vr = visitorsRow();
    if (isEmployer()) return vr + h; const L = curLoc(); const note = L ? '<p class="xs muted away-jobs">Jobs within ' + (Number(S.jobF.radius) || 60) + ' mi of ' + esc(placeTxt(L.place)) + '</p>' : '';
    return locBar() + note + (isHiring() ? vr : '') + h; }; }
  // own Passport: Travel Mode card under the action row
  const visaHook = (t) => { try { const home = (S.me?.country || 'US').toUpperCase(), dest = (t.country || 'US').toUpperCase(); if (dest === home || typeof TRAVEL_HOOKS.visaPacket !== 'function') return ''; const href = TRAVEL_HOOKS.visaPacket(t); return href ? '<a class="btn small ghost" href="' + esc(href) + '">Prepare visa packet for ' + esc(COUNTRY[dest] || dest) + '</a>' : ''; } catch { return ''; } };
  const tripCard = () => { const t = S.trip;
    if (!t) return '<section class="card trip-card" aria-labelledby="h-trip"><div class="row" style="gap:12px;align-items:flex-start"><span class="trip-big" aria-hidden="true">✈️</span><div class="grow"><h3 id="h-trip" style="margin:0">Travel Mode</h3><p class="xs muted" style="margin:4px 0 10px">Going somewhere for work? Add your trip and people and companies there see you’re coming. Your Passport goes with you.</p><button class="btn small gold" type="button" data-action="trip-edit">Plan a trip</button></div></div></section>';
    return '<section class="card trip-card on" aria-labelledby="h-trip"><div class="sec-h" style="margin:0 0 8px"><h3 id="h-trip">✈️ Travel Mode</h3><span class="xs muted">' + (t.live ? 'Showing on your Passport' : 'Shows on your Passport 60 days before you arrive') + '</span></div>' + badge(t, 'mine')
      + (!t.showDates ? '<p class="xs muted" style="margin:6px 0 0">Your exact dates are hidden from others.</p>' : '')
      + '<div class="row wrap" style="gap:8px;margin-top:10px"><button class="btn small" type="button" data-action="trip-edit">Edit trip</button>' + (t.live ? '<button class="btn small ghost" type="button" data-action="loc-trip">See ' + esc(t.city) + '</button>' : '') + visaHook(t) + '<button class="btn small ghost bad" type="button" data-action="trip-end">End trip</button></div></section>'; };
  { const v = VIEWS.passport; VIEWS.passport = () => { const h = v(); if (!LIVE || !S.me || isEmployer()) return h; const m = h.match(/data-action="pp-share"[^>]*>[\s\S]*?<\/button><\/div>(<div class="ppx-stk">[\s\S]*?<\/button><\/div>)?/); if (!m) return h; return h.replace(m[0], m[0] + tripCard()); }; }
  { const v = VIEWS.u; VIEWS.u = () => { const h = v(); const t = S.userTrip; if (!t || !S.user || S.params?.[1] === 'connections' || !h.includes('<div class="igp-btns">')) return h; return h.replace('<div class="igp-btns">', badge(t) + '<div class="igp-btns">'); }; }
  { const v = VIEWS.share; VIEWS.share = () => { const h = v(); const t = S.sharedTrip; if (!t || S.shared?.state !== 'ok') return h; const i = h.indexOf('<div class="stats"'); const j = i > 0 ? i : h.indexOf('</article>'); return j > 0 ? h.slice(0, j) + badge(t, 'doc') + h.slice(j) : h; }; }

  // ---- sheets ----
  const tripForm = () => { const t = S.trip || {}, F = S.tripForm || {};
    const val = (k, d) => esc(F[k] ?? d ?? '');
    return sheetHead(S.trip ? 'Edit your trip' : 'Plan a trip') + '<form data-form="trip-save" class="stack" novalidate>'
      + '<p class="sm muted" style="margin:0">Where are you headed for work? Anywhere works, like Queenstown, NZ.</p>'
      + '<div class="field"><label for="tr-c">Town or city</label><input id="tr-c" name="city" class="input" data-place="tr" value="' + val('city', t.city) + '" placeholder="Start typing, like Queenstown" autocomplete="off" autocorrect="off" spellcheck="false" autocapitalize="words" enterkeyhint="done" maxlength="80" required></div>'
      + '<div class="g2"><div class="field"><label for="tr-r">State / region</label><input id="tr-r" name="region" class="input" value="' + val('region', t.region) + '" placeholder="Otago" maxlength="40"></div><div class="field"><label for="tr-k">Country</label><input id="tr-k" name="country" class="input" value="' + val('country', t.country) + '" placeholder="US" maxlength="56"></div></div>'
      + ''
      + '<div class="g2"><div class="field"><label for="tr-a">Arriving</label><input id="tr-a" name="arrive" type="date" class="input" value="' + val('arrive', t.arrive) + '" min="' + today() + '" required></div><div class="field"><label for="tr-l">Available until</label><input id="tr-l" name="leave" type="date" class="input" value="' + val('leave', t.leave) + '" min="' + today() + '" required></div></div>'
      + '<label class="check-row"><input type="checkbox" name="available" id="tr-av" ' + ((F.available ?? t.available) ? 'checked' : '') + '> Available for work while I’m there</label>'
      + '<div class="field"><label for="tr-n">Note (optional)</label><input id="tr-n" name="note" class="input" value="' + val('note', t.note) + '" maxlength="140" placeholder="Looking for framing work, 3 months"></div>'
      + '<label class="check-row"><input type="checkbox" name="showDates" id="tr-sd" ' + ((F.showDates ?? (t.showDates !== false)) ? 'checked' : '') + '> Show my exact dates (off: people just see you’re visiting)</label>'
      + '<p class="xs muted" style="margin:0">Your trip shows on your Passport and to people in that area from 60 days before you arrive until you leave. It ends on its own.</p>'
      + '<p class="xs err" id="tr-err" role="alert" hidden></p><button class="btn gold block" type="submit" id="tr-save">' + (S.trip ? 'Save trip' : 'Start Travel Mode') + '</button></form>'; };
  const locSheet = () => { const L = curLoc(), rec = recents(), home = homeOf();
    const opt = (act, label, sub, on, extra) => '<button class="opt loc-opt' + (on ? ' on' : '') + '" type="button" data-action="' + act + '"' + (extra || '') + '><span class="grow"><b>' + label + '</b>' + (sub ? '<span class="xs muted" style="display:block">' + sub + '</span>' : '') + '</span>' + (on ? '<span class="pill gold tiny">Showing</span>' : '') + '</button>';
    return sheetHead('Where do you want to look?') + '<div>'
      + opt('loc-home', '🏠 Home', esc(placeTxt(home) || 'Your home town'), !L)
      + (tripLive() ? opt('loc-trip', '✈️ ' + esc(placeTxt(S.trip)), 'Your trip · people there can see you’re coming', L?.mode === 'trip') : '')
      + rec.map((p, i) => opt('loc-recent', '🧭 ' + esc(placeTxt(p)), 'Recent', L?.mode === 'city' && L.place.city === p.city && L.place.region === p.region, ' data-i="' + i + '"')).join('')
      + '</div><form data-form="loc-browse" class="stack" style="margin-top:12px" novalidate><div class="field"><label for="lc-c">Browse another city</label><input id="lc-c" name="city" class="input" data-place="lc" placeholder="Town, like Boise or Auckland" autocomplete="off" autocorrect="off" spellcheck="false" autocapitalize="words" enterkeyhint="go" maxlength="80"></div>'
      + '<div class="g2"><div class="field"><label for="lc-r">State / region</label><input id="lc-r" name="region" class="input" maxlength="40"></div><div class="field"><label for="lc-k">Country</label><input id="lc-k" name="country" class="input" maxlength="56" placeholder="US"></div></div>'
      + '<p class="xs err" id="lc-err" role="alert" hidden></p><button class="btn gold block" type="submit">Show this city</button><p class="xs muted" style="margin:0">Browsing is private. It isn’t shown on your Passport and nobody sees which cities you look at.</p></form>'; };
  { const rs = renderSheet; renderSheet = (sh) => { const k = sh?.key; if (k === 'trip-edit') return tripForm(); if (k === 'loc-pick') return locSheet(); if (k === 'trip-end') return sheetHead('End your trip?') + '<div class="stack"><p class="sm" style="margin:0">The Visiting badge comes off your Passport and people there won’t see you’re coming.</p><button class="btn danger block" type="button" data-action="trip-end-do">End trip</button><button class="btn ghost block" type="button" data-action="close-sheet">Keep it</button></div>'; return rs(sh); }; }

  const go2 = (v) => { locSet(v); S.away = null; S.feed = S.feed; sheetKey = undefined; S.sheet = null; if (S.route === 'crew' || S.route === 'jobs') refresh({ base: false }); else go('#/crew'); };
  Object.assign(ACTIONS, {
    'trip-edit': () => { S.tripForm = null; sheetKey = null; setState((s) => { s.sheet = { key: 'trip-edit' }; }); },
    'trip-end': () => { sheetKey = null; setState((s) => { s.sheet = { key: 'trip-end' }; }); },
    'trip-end-do': async () => { const ok = await run(() => sbr('clear_trip'), 'Trip ended. The badge is off your Passport.'); if (ok === undefined) return; S.trip = null; if (locGet().mode === 'trip') locSet({ mode: 'home' }); S.away = null; sheetKey = undefined; S.sheet = null; render(); },
    'loc-home': () => go2({ mode: 'home' }),
    'loc-trip': () => { if (!tripLive()) return toast('Your trip isn’t showing yet. It starts 60 days before you arrive.', true); go2({ mode: 'trip' }); },
    'loc-recent': (d) => { const p = recents()[Number(d.i)]; if (p) go2({ mode: 'city', place: p }); },
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest?.('form[data-form="trip-save"], form[data-form="loc-browse"]'); if (!f) return; e.preventDefault(); e.stopImmediatePropagation();
    const fd = Object.fromEntries(new FormData(f));
    if (f.dataset.form === 'loc-browse') { const err = f.querySelector('#lc-err'); const pl = resolvePlace({ city: fd.city, region: fd.region, country: fd.country }, S.placeKnown);
      if (pl.error) { err.textContent = pl.error === 'Enter your town' ? 'Type a town first' : pl.error.replace('your state', 'the state'); err.hidden = false; return; }
      const p = { city: pl.city, region: pl.region, country: pl.country || '', lat: pl.lat, lng: pl.lng }; const h = homeOf();
      if (p.city.toLowerCase() === String(h.city).toLowerCase() && p.region === h.region && (p.country || '') === (h.country || '')) { go2({ mode: 'home' }); return; }
      addRecent(p); go2({ mode: 'city', place: p }); return; }
    const err = f.querySelector('#tr-err'), btn = f.querySelector('#tr-save'); const show = (m) => { err.textContent = m; err.hidden = false; };
    S.tripForm = { city: fd.city, region: fd.region, country: fd.country, arrive: fd.arrive, leave: fd.leave, note: fd.note, available: !!fd.available, showDates: !!fd.showDates };
    const pl = resolvePlace({ city: fd.city, region: fd.region, country: fd.country }, S.placeKnown);
    if (pl.error) return show(pl.error === 'Enter your town' ? 'Add the town you’re going to' : pl.error.replace('your state', 'the state'));
    if (!fd.arrive || !fd.leave) return show('Add your arrival date and the date you’re available until');
    if (fd.leave < fd.arrive) return show('“Available until” is before your arrival date');
    if (fd.leave < today()) return show('That trip is already over');
    btn.disabled = true; btn.textContent = 'Saving…';
    try { S.trip = await sbr('set_trip', { p_city: pl.city, p_region: pl.region, p_country: pl.country || '', p_lat: pl.lat, p_lng: pl.lng, p_arrive: fd.arrive, p_leave: fd.leave, p_available: !!fd.available, p_note: fd.note || '', p_show_dates: !!fd.showDates }); }
    catch (x) { btn.disabled = false; btn.textContent = S.trip ? 'Save trip' : 'Start Travel Mode'; return show(x.message || 'Couldn’t save your trip'); }
    S.tripForm = null; sheetKey = undefined; S.sheet = null; toast(S.trip.live ? '✈️ Travel Mode is on. Your Passport says Visiting ' + S.trip.city : '✈️ Trip saved. It shows 60 days before you arrive.'); render();
  }, true);

  // How Kallus works
  { const i = HP_WALK.findIndex((x) => x[0] === 'Stickers');
    HP_WALK.splice(i >= 0 ? i + 1 : HP_WALK.length, 0, ['Travel Mode', 'Your reputation travels with you.', 'Heading somewhere for work, even another country? On your Passport tap <b>Plan a trip</b>, pick the town and your dates and switch on <b>Available for work</b>. Your Passport says “Visiting Queenstown”, and people and companies there see you’re coming and can message you. Not planning a trip? Tap <b>Browse a city</b> on Proof or Jobs to look around any town privately, and <b>Back to Home</b> to return.',
      '<div class="hp-m" aria-hidden="true"><div class="loc-bar away"><span class="loc-ic">✈️</span><span class="grow sm">Your trip: <b>Queenstown, NZ</b></span><span class="btn small gold">Back to Home</span></div><div class="trip-badge"><span class="trip-ic">✈️</span><span class="trip-t"><b>Visiting Queenstown, NZ · Jan 5 – Mar 20</b> <span class="pill ok tiny">Available for work</span></span></div></div>']); }
  document.addEventListener('input', (e) => { const f = e.target.closest?.('form[data-form="trip-save"], form[data-form="loc-browse"]'); const er = f && f.querySelector('#tr-err, #lc-err'); if (er) er.hidden = true; });
  window.__travel = { curLoc, locGet };   // test hook (read-only)
}

// v67: town picker + adjustable range.
// Picker: the native <datalist> bubble (on iOS it floats over the next field and leaves the sheet open) is replaced by our own
// tappable list right under the town field. Picking fills town, state/region and country and drops the keyboard; in "Browse another
// city" it also applies that city and closes the sheet (as do Return/Go and a QuickType fill of a full "Town, ST"). Other town fields
// (trip, profile, onboarding, jobs) fill and blur but never submit.
// Range: 25 / 60 / 150 / 300 mi (shown as 40 / 100 / 250 / 500 km when the home country is metric), remembered per account in this
// browser, applied to Nearby, the trip area, Browse a city, the visitors row and jobs around the chosen area. DB: migration 040.
{
  const RANGES = [25, 60, 150, 300], KM = { 25: 40, 60: 100, 150: 250, 300: 500 };
  const METRIC = new Set(['NZ', 'AU', 'CA', 'GB', 'IE', 'ZA', 'IN', 'MX', 'JP', 'CN', 'KR', 'SG', 'MY', 'PH', 'ID', 'TH', 'VN', 'HK', 'TW', 'AE', 'SA', 'IL', 'TR', 'RU', 'BR', 'AR', 'CL', 'CO', 'PE', 'FJ', 'PG',
    'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IS', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO', 'RS', 'SK', 'SI', 'ES', 'SE', 'CH', 'UA']);
  const metric = () => METRIC.has(String(S.me?.country || '').toUpperCase());
  const rngKey = () => 'kallus.range.' + meId();
  const rng = () => { try { const v = Number(localStorage.getItem(rngKey())); if (RANGES.includes(v)) return v; } catch {} return 60; };
  const rngTxt = (mi) => (metric() ? KM[mi] + ' km' : mi + ' mi');
  const rangeRow = () => (!LIVE || !meId() ? '' : '<div class="loc-range" role="group" aria-label="Distance"><span class="xs muted loc-range-l">Within</span>'
    + RANGES.map((mi) => '<button type="button" class="loc-rng' + (mi === rng() ? ' on' : '') + '" data-action="loc-range" data-mi="' + mi + '" aria-pressed="' + (mi === rng()) + '">' + rngTxt(mi) + '</button>').join('') + '</div>');
  window.__range = { rng, rngTxt };

  // ---- range in data loads (listFeed reads CONFIG.nearbyMiles; route it through the chosen range) ----
  try { Object.defineProperty(CONFIG, 'nearbyMiles', { configurable: true, enumerable: true, get() { return LIVE && meId() ? rng() : 60; }, set() {} }); } catch {}
  SupabaseAdapter.prototype.browseFeed = async function (viewerId, place, category) { const rows = await this._q(this.sb.rpc('browse_feed', { p_city: place.city, p_region: place.region || '', p_country: place.country || '', p_lat: place.lat ?? null, p_lng: place.lng ?? null, p_category: category || 'all', p_limit: 50, p_miles: rng() })); const [liked, reported] = await this._myPostFlags(rows.map((r) => r.id), viewerId); const out = rows.map((r) => Row.post(r, liked, reported)); await this._likers(out); return out; };
  // caches include the range, so changing it reloads
  { const lr = loadRoute; loadRoute = async () => { if (S.away && S.away.rng !== rng()) S.away = null; if (S.visRng !== rng()) { S.visRng = rng(); S.visAt = 0; } const k = rng(); await lr(); if (S.away) S.away.rng = k; }; }
  { const lj = loadJobs; loadJobs = async () => { await lj(); const L = window.__travel?.curLoc?.(); if (!L || isEmployer()) return; const f = S.jobF;
    S.jobs = await KallusAPI.listJobs({ trade: f.trade, q: f.q, near: L.place, radius: Number(f.radius) || rng(), minPay: f.minPay }); }; }

  // ---- range in the UI ----
  const withRange = (h) => { if (!LIVE || !meId()) return h; const i = h.indexOf('<div class="loc-bar'); if (i < 0) return h;
    const j = h.indexOf('</button></div>', i); if (j < 0) return h; const end = j + '</button></div>'.length; return h.slice(0, end) + rangeRow() + h.slice(end); };
  const kmOf = (n) => Math.round(Number(n) * 1.609344 / 5) * 5;
  for (const k of ['crew', 'jobs']) { const v = VIEWS[k]; VIEWS[k] = () => withRange(v()).replace(/ · within 60 mi/g, ' · within ' + rngTxt(rng()))
    .replace(/(Within|Jobs within) (\d+) mi\b/g, (m, w, n) => w + ' ' + (metric() ? kmOf(n) + ' km' : n + ' mi')); }
  { const rs = renderSheet; renderSheet = (sh) => { const h = rs(sh); if (sh?.key !== 'loc-pick') return h; const i = h.indexOf('<form data-form="loc-browse"'); return i < 0 ? h : h.slice(0, i) + rangeRow() + h.slice(i); }; }
  Object.assign(ACTIONS, { 'loc-range': (d) => { const mi = Number(d.mi); if (!RANGES.includes(mi)) return; try { localStorage.setItem(rngKey(), String(mi)); } catch {}
    S.away = null; S.visAt = 0; if (S.sheet?.key === 'loc-pick') sheetKey = undefined; refresh({ base: false }); } });

  // ---- our own town suggestion list ----
  const sugBox = (inp) => { const f = inp.closest('.field') || inp.parentElement; let b = f.parentElement.querySelector(':scope > .place-sug[data-for="' + inp.id + '"]');
    if (!b) { b = document.createElement('div'); b.className = 'place-sug'; b.dataset.for = inp.id; b.setAttribute('role', 'listbox'); b.hidden = true; f.after(b); } return b; };
  const hideSug = (inp) => { const b = inp && (inp.closest('.field') || inp.parentElement)?.parentElement?.querySelector(':scope > .place-sug[data-for="' + inp.id + '"]'); if (b) { b.hidden = true; b.innerHTML = ''; } };
  const paintSug = (inp) => { if (!inp.isConnected || document.activeElement !== inp) return; const q = inp.value.trim(); const b = sugBox(inp);
    const list = q.length < 1 || q.includes(',') ? [] : placeMatches(q, S.placeKnown, 6);
    if (!list.length) { b.hidden = true; b.innerHTML = ''; return; }
    b.innerHTML = list.map((m, i) => '<button type="button" class="place-sug-b" role="option" data-place-pick="' + esc(inp.id) + '" data-i="' + i + '"><span aria-hidden="true">📍</span> ' + esc(placeLabel(m)) + '</button>').join('');
    b._list = list; b.hidden = false; };
  let sugT = null;
  const fill = (inp, m) => { const pre = inp.dataset.place; inp.value = m.city; const q = (id) => document.getElementById(pre + '-' + id);
    const reg = q('r') || q('r2'), cty = q('k'); if (reg && m.region != null) reg.value = m.region; if (cty) cty.value = m.country && m.country !== 'US' ? m.country : ''; };
  const applyBrowse = (inp) => { const f = inp.closest('form[data-form="loc-browse"]'); if (!f || !inp.closest('#sheet[open]')) return false; if (typeof f.requestSubmit === 'function') f.requestSubmit(); else f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); return true; };
  const commit = (inp, m) => { fill(inp, m); hideSug(inp); inp.blur(); if (inp.dataset.place === 'lc') applyBrowse(inp); };
  const fullPlace = (inp) => { if (!inp.value.includes(',')) return null; const r = resolvePlace({ city: inp.value }, S.placeKnown); return r.error ? null : r; };
  // tap on a suggestion (pointerdown keeps focus so the tap isn't swallowed by the blur)
  // runs before the older bubble listener that splits "Boise, ID" into town + state
  document.addEventListener('input', (e) => { const inp = e.target; if (inp.dataset?.place) inp.__fullPlace = fullPlace(inp); }, true);
  document.addEventListener('pointerdown', (e) => { if (e.target.closest?.('[data-place-pick]')) e.preventDefault(); }, true);
  document.addEventListener('mousedown', (e) => { if (e.target.closest?.('[data-place-pick]')) e.preventDefault(); }, true);
  document.addEventListener('click', (e) => { const b = e.target.closest?.('[data-place-pick]'); if (!b) return; e.preventDefault();
    const inp = document.getElementById(b.dataset.placePick), m = b.parentElement._list?.[Number(b.dataset.i)]; if (inp && m) commit(inp, m); }, true);
  document.addEventListener('input', (e) => { const inp = e.target; if (!inp.dataset?.place) return;
    const fp = inp.__fullPlace || fullPlace(inp); inp.__fullPlace = null;
    if (fp) { hideSug(inp); if (inp.dataset.place === 'lc' && (e.inputType === 'insertReplacementText' || e.inputType == null || /Paste|AutoFill/.test(e.inputType || ''))) { inp.blur(); setTimeout(() => applyBrowse(inp), 0); } return; }
    paintSug(inp);
    if (LIVE && inp.value.trim().length >= 2) { clearTimeout(sugT); sugT = setTimeout(async () => { try { const rows = await KallusAPI.suggestPlaces(inp.value.split(',')[0].trim()); S.placeKnown = [...rows, ...S.placeKnown].slice(0, 80); paintSug(inp); } catch {} }, 220); }
  });
  document.addEventListener('focusin', (e) => { if (e.target.dataset?.place && e.target.value.trim()) paintSug(e.target); });
  document.addEventListener('focusout', (e) => { const inp = e.target; if (!inp.dataset?.place) return; setTimeout(() => { if (document.activeElement !== inp && !document.activeElement?.closest?.('.place-sug')) hideSug(inp); }, 150);
    if (inp.dataset.place === 'lc' && fullPlace(inp) && inp.closest('#sheet[open]')) setTimeout(() => { if (inp.isConnected && inp.closest('#sheet[open]')) applyBrowse(inp); }, 0); });
  // Return / Go: in Browse take the top suggestion when needed, then apply; elsewhere fill from the top exact/first suggestion and blur
  document.addEventListener('keydown', (e) => { const inp = e.target; if (e.key !== 'Enter' || !inp.dataset?.place) return;
    const b = (inp.closest('.field') || inp.parentElement).parentElement.querySelector(':scope > .place-sug[data-for="' + inp.id + '"]');
    const pick = () => { if (b && !b.hidden && b._list?.length && !inp.value.includes(',')) { const t = inp.value.trim().toLowerCase(); fill(inp, b._list.find((x) => x.city.toLowerCase() === t) || b._list[0]); } };
    if (inp.dataset.place !== 'lc') { pick(); hideSug(inp); inp.blur(); return; }
    e.preventDefault(); pick(); hideSug(inp); inp.blur(); applyBrowse(inp); }, true);
}

// v69: How Kallus works, review pass. One sensible order (post, Passport, show it off, get confirmed, invite, travel), plain wording,
// no duplicates, and the two things that were missing: Invite (join with one tap) and Browse a city with its range choices.
{
  const by = Object.fromEntries(HP_WALK.map((x) => [x[0], x]));
  const set = (k, h, p) => { const e = by[k]; if (!e) return; if (h) e[1] = h; if (p) e[2] = p; };
  set('Proof', null, 'Snap a photo of a job and post it. Other tradespeople cheer it on and talk with you. Think Instagram, built for the trades.');
  set('Multi-photo', null, 'Add up to 10 photos to one post. People swipe through them, and the first photo is the cover.');
  set('AI help', 'AI writes your caption.', 'Add a job photo and AI drafts the caption. Edit it or keep it.');
  set('Highlights', 'Pin your best work.', 'Open one of your posts, tap ⋯ and choose <b>Highlight on Passport</b>. Pin up to 6 at the top of your Passport, move them around, or sort them into groups like “Kitchens”.');
  set('Tools', null, 'On your Passport tap <b>Add a tool</b> and take a photo. AI fills in the brand, model and type, and you can fix it before you save. Show or hide each tool, or turn the section off.');
  set('Stickers', null, 'On your Passport tap <b>Print QR stickers</b>, pick hard hat, toolbox or truck window, then print or save the picture. Anyone who scans it lands on your Passport, and if they sign up it counts as your invite.');
  set('Travel Mode', 'Your reputation travels with you.', 'Going somewhere for work, even another country? On your Passport tap <b>Plan a trip</b>, pick the town and your dates and switch on <b>Available for work</b>. Your Passport says “Visiting Queenstown”, and locals and companies there see you’re coming and can message you. You can hide the exact dates.');
  const inv = ['Invite', 'Bring your crew.', 'Tap <b>Invite with a link or QR</b> on the People page and send your link. When someone signs up from it, they see your name and join your crew with one tap. You get a note when they join.',
    '<div class="hp-m" aria-hidden="true">' + hpWho() + '<p class="sm" style="margin:0">Join Marcus’s crew to see his work on Proof and message each other.</p><span class="btn gold block">Join Marcus’s crew</span></div>'];
  const br = ['Browse a city', 'Look around any town.', 'Tap <b>Browse a city</b> on Proof or Jobs and type a town to see its posts, people and jobs. No trip needed, and only you can see that you looked. Choose how far to look: <b>25, 60, 150 or 300 miles</b> (kilometers in metric countries). Tap <b>Back to Home</b> to come back.',
    '<div class="hp-m" aria-hidden="true"><div class="loc-bar away"><span class="loc-ic">🧭</span><span class="grow sm">Browsing <b>Queenstown, NZ</b><span class="xs muted"> · only you see this</span></span><span class="btn small gold">Back to Home</span></div><div class="row wrap" style="gap:8px"><span class="loc-rng">25 mi</span><span class="loc-rng on">60 mi</span><span class="loc-rng">150 mi</span><span class="loc-rng">300 mi</span></div></div>'];
  by.Invite = inv; by['Browse a city'] = br;
  const order = ['Proof', 'Multi-photo', 'AI help', 'Passport', 'Highlights', 'Tools', 'Worked with', 'Tradesperson', 'Invite', 'Stickers', 'Travel Mode', 'Browse a city'];
  HP_WALK.splice(0, HP_WALK.length, ...order.map((k) => by[k]).filter(Boolean));
}


// v68: security cleanup (client). Tool reports + admin "Remove tool"; tool AI fills logged to ai_events like captions;
// sign-up asks for a letter and a number (Supabase Auth now requires both for new passwords; existing passwords still sign in).
{
  REP_KIND.tool = 'Tool';
  const TL_DONE = '<button class="btn block" type="button" data-action="close-sheet">Done</button>';
  { const rs = renderSheet; renderSheet = (sh) => { const k = sh?.key;
    if (k === 'report-tool') return reportForm('report-tool', sh.id, 'Report tool', 'Reports are private. We review every report within 24 hours.');
    const h = rs(sh);
    if (k === 'tl-view' && LIVE && meId() && !(S.tl?.own && S.tl.uid === meId()) && h.includes(TL_DONE))
      return h.replace(TL_DONE, TL_DONE + '<button class="linkbtn xs tl-rep" type="button" data-action="open-sheet-x" data-sheet="report-tool" data-id="' + esc(sh.id) + '">' + icon('i-flag') + ' Report this tool</button>');
    return h; }; }
  Object.assign(FORMS, { 'report-tool': async (fd, form) => { const r = await run(async () => { const { error } = await KallusAPI.adapter.sb.from('tool_reports').insert({ tool_id: form.dataset.id, reason: fd.get('reason'), note: String(fd.get('note') || '').trim() || null }); if (error && error.code !== '23505') throw new Error(error.message); return true; }, 'Thanks. A moderator will review it.'); if (r !== undefined) { S.sheet = null; render(); } } });
  { const rc = repCard; repCard = (r) => { let h = rc(r); if (r.kind !== 'tool') return h; const t = r.target || {};
    if (t.photo) h = h.replace('<div class="sm rep-body">', '<img class="rep-img" src="' + esc(pubUrl(t.photo)) + '" alt="Reported tool photo" loading="lazy"><div class="sm rep-body">');
    return h.replace('<div class="row wrap rep-acts">', '<div class="row wrap rep-acts"><button class="btn small danger" type="button" data-action="adm-tool-remove" data-kind="tool" data-id="' + esc(r.id) + '" data-target="' + esc(t.id || '') + '">Remove tool</button>'); }; }
  Object.assign(ACTIONS, { 'adm-tool-remove': (d) => { if (!confirm('Remove this tool from their Passport? This can’t be undone.')) return; return admDo(async () => { await sbCall((sb) => sb.rpc('admin_remove_tool', { p_tool: d.target })); }, 'Tool removed'); } });
  // sign-up: 8+ characters with a letter and a number
  document.addEventListener('submit', (e) => { const f = e.target.closest?.('form[data-form="sign-up"]'); if (!f) return; const pw = String(new FormData(f).get('password') || '');
    if (pw.length >= 8 && !(/[A-Za-z]/.test(pw) && /[0-9]/.test(pw))) { e.preventDefault(); e.stopImmediatePropagation(); toast('Use at least one letter and one number in your password.', true); f.querySelector('#su-pw')?.focus(); } }, true);
}

// v71: private media. Photos and clips load through /api/m (see _worker.js). When one isn't visible to everyone (a hidden post or tool),
// the owner or an admin gets a signed link from Storage instead (their storage policies allow it), remembered for 50 minutes.
{
  document.addEventListener('error', async (e) => {
    const el = e.target; if (!el || !/^(IMG|VIDEO|SOURCE)$/.test(el.tagName || '')) return;
    const m = (el.getAttribute('src') || '').match(/\/api\/m\/(p|c)\/([^?#]+)$/); if (!m || el.dataset.msig) return;
    el.dataset.msig = '1';
    if (!LIVE || !meId()) return;
    const path = decodeURIComponent(m[2]); let u = msigGet(m[1], path);
    if (!u) { try { const { data } = await KallusAPI.adapter.sb.storage.from(m[1] === 'p' ? 'post-photos' : 'post-clips').createSignedUrl(path, 3600); u = data?.signedUrl || ''; } catch { u = ''; } if (u) MSIG.set(m[1] + '/' + path, { u, t: Date.now() }); }
    if (u) { el.setAttribute('src', u); if (el.tagName === 'SOURCE') el.parentElement?.load?.(); }
  }, true);
}

// v73: How Kallus works, Crews card. Member lists are visible only to the crew (crew privacy, v72).
{
  const crew = ['Crews', 'Find your people.', 'Start a crew or join one. Post to the crew and chat with the group. Who’s in a crew is visible only to the crew. Crew owners can keep crew posts just for the crew.',
    '<div class="hp-m" aria-hidden="true"><div class="row" style="gap:12px"><span class="cicon sm" style="--cc:var(--gold)">' + icon('i-crew') + '</span><div class="grow"><b class="sm">Bozeman Sparks</b><div class="xs muted">Trade crew · Bozeman, MT</div></div></div><p class="xs muted" style="margin:0">' + icon('i-lock') + ' Members are visible to the crew</p></div>'];
  const i = HP_WALK.findIndex((x) => x[0] === 'Invite');
  HP_WALK.splice(i >= 0 ? i : HP_WALK.length, 0, crew);
}


// v73: report alerts for admins (migration 048). A new real report adds a bell item; an auto-hide after 3 reports is urgent.
// The Admin > Reports screen gets an "Email me about new reports" switch (email digests: max one per admin per 15 minutes).
{
  NOTIF_ICON.report_alert = 'i-shield'; NOTIF_ICON.report_urgent = 'i-shield';
  { const nt = notifText; notifText = (g, plain = false) => {
      if (g.kind !== 'report_alert' && g.kind !== 'report_urgent') return nt(g, plain);
      const s = String(g.snippet || '');
      if (g.kind === 'report_urgent') return plain ? 'Auto-hidden after 3 reports: review it' : '<b>Auto-hidden after 3 reports</b>: review it';
      return plain ? 'New report: ' + s : '<b>New report</b>: ' + esc(s);
  }; }
  { const tg = notifTarget; notifTarget = (n) => (n.kind === 'report_alert' || n.kind === 'report_urgent' ? '#/admin' : tg(n)); }
  async function loadAlertPrefs() { if (!LIVE || !S.isAdmin) return; try { S.admAlert = await sbCall((sb) => sb.rpc('my_report_alert_prefs')); } catch { S.admAlert = S.admAlert || null; } }
  { const lr = loadReports; loadReports = async () => { await Promise.all([lr(), loadAlertPrefs()]); }; }
  const alertToggle = () => {
    const on = S.admAlert ? S.admAlert.email_reports !== false : true;
    return '<label class="card adm-alert-row" for="adm-alert-em"><span class="grow"><b class="sm">Email me about new reports</b><span class="xs muted" style="display:block">A short summary, at most one email every 15 minutes. You always get the bell alert.</span></span>'
      + '<span class="switch"><input type="checkbox" id="adm-alert-em"' + (on ? ' checked' : '') + (S.admAlertBusy || !S.admAlert ? ' disabled' : '') + '><span class="tr"></span></span></label>';
  };
  { const va = VIEWS.admin; VIEWS.admin = () => { const h = va(); return S.isAdmin ? h.replace(/(<section class="adm-reports" id="adm-reports">[\s\S]*?<\/p>)/, (m) => m + alertToggle()) : h; }; }
  document.addEventListener('change', async (e) => {
    const el = e.target; if (!el || el.id !== 'adm-alert-em' || S.admAlertBusy) return;
    const on = !!el.checked; S.admAlertBusy = true; S.admAlert = { ...(S.admAlert || {}), email_reports: on }; render();
    try { S.admAlert = await sbCall((sb) => sb.rpc('set_report_alert_email', { p_on: on })); toast(on ? 'You’ll get an email about new reports' : 'Report emails are off. You’ll still get the bell alert'); }
    catch (err) { S.admAlert = { email_reports: !on }; toast('Couldn’t save that. Try again.', true); }
    finally { S.admAlertBusy = false; render(); }
  });
}
// v73: crew-only posts. Each crew can keep the posts shared TO it private (crews.crew_only; owner or admin flips it with set_crew_post_visibility).
// Posts with no crew tag are always public. The database decides who sees a crew-only post (private.crew_post_ok); this is just the UI.
function crewById(id) { return id ? (S.crews || []).find((c) => c.id === id) || null : null; }
function crewPostsLocked(c, own) { return !!(c && c.crew_only && !c.isMember && !own && !S.isAdmin); }
function crewVisCard(c, own) {
  if (!c || !(own || S.isAdmin)) return '';
  return `<section class="card cv-card"><div class="row" style="gap:12px;align-items:center"><span class="grow"><b class="sm">Crew only posts</b><span class="xs muted" style="display:block;margin-top:2px">${c.crew_only ? 'On. Posts shared to this crew are seen only by members.' : 'Off. Posts shared to this crew are public on Proof.'}</span></span><button type="button" class="cv-switch" role="switch" aria-checked="${c.crew_only ? 'true' : 'false'}" aria-label="Crew only posts" data-action="crew-vis" data-id="${esc(c.id)}"><span class="tr"></span></button></div><p class="xs muted" style="margin:8px 0 0">Posts without a crew tag are always public, even from members.</p></section>`;
}
function audNote(c) { return !c ? 'Everyone on Kallus can see this on Proof.' : c.crew_only ? icon('i-lock') + ' Only crew members will see this.' : 'Everyone can see this on Proof. It’s tagged to ' + esc(c.name) + '.'; }
function audienceShare() { const c = crewById(S.compose.crewId); return c?.crew_only ? icon('i-lock') + ' Share with ' + esc(c.name) + ' only' : c ? 'Share to Proof and ' + esc(c.name) : 'Share with everyone'; }
function audienceHtml() {
  const sel = crewById(S.compose.crewId), mine = (S.crews || []).filter((c) => inCrew(c.id) || c.id === S.compose.crewId);
  return `<div class="card cp2-aud${sel?.crew_only ? ' is-lock' : ''}" id="cp-aud"><label for="cp-crew"><b class="sm">Who sees this</b></label>
    <select id="cp-crew" name="crewId" class="input"><option value="">Everyone · public on Proof</option>${mine.map((c) => `<option value="${esc(c.id)}" ${sel?.id === c.id ? 'selected' : ''}>${c.crew_only ? '🔒 ' : ''}${safeEmoji(c.emoji)} ${esc(c.name)}${c.crew_only ? ' only' : ' crew'}</option>`).join('')}</select>
    <p class="xs cp-aud-note" id="cp-aud-note" role="status">${audNote(sel)}</p></div>`;
}
function updateAudience() {
  const c = crewById(S.compose.crewId), only = !!c?.crew_only, g = (id) => document.getElementById(id);
  g('cp-aud')?.classList.toggle('is-lock', only); const n = g('cp-aud-note'); if (n) n.innerHTML = audNote(c); const b = g('cp-share'); if (b) b.innerHTML = audienceShare();
  const pp = g('cp-pp'), pn = g('cp-pp-note');
  if (pp) { if (only) { if (!pp.disabled) pp.dataset.was = pp.checked ? '1' : '0'; pp.checked = false; pp.disabled = true; } else if (pp.disabled) { pp.disabled = false; pp.checked = pp.dataset.was !== '0'; } }
  if (pn) pn.textContent = only ? 'Passport entries are public, so crew-only posts stay out of your Passport.' : (pn.dataset.t || pn.textContent);
}
document.addEventListener('change', (e) => { const el = e.target; if (el && el.id === 'cp-crew') { S.compose.crewId = el.value || null; updateAudience(); } });
async function crewVisSet(only) {
  const c = S.crewPage; if (!c) return;
  const ok = await run(async () => { if (LIVE) await sbCall((sb) => sb.rpc('set_crew_post_visibility', { p_crew: c.id, p_crew_only: only })); }, only ? 'Crew only is on. Only members see posts shared to this crew.' : 'Posts shared to this crew are public again.');
  if (ok === undefined) return;
  c.crew_only = only; S.crews = (S.crews || []).map((x) => (x.id === c.id ? { ...x, crew_only: only } : x)); S.sheet = null; render(); refresh();
}
ACTIONS['crew-vis'] = (d) => { const c = S.crewPage; if (!c || c.id !== d.id) return; if (c.crew_only) setState((s) => { s.sheet = { key: 'crew-public', id: c.id }; }); else crewVisSet(true); };
ACTIONS['crew-vis-go'] = () => crewVisSet(false);

// v78: admin "Preview the demo" ----------------------------------------------------------------
// Entry: Admin page (#/admin), which only opens when public.is_admin() is true for the signed-in user (S.isAdmin).
// Preview runs the demo stub (MockAdapter) on its own localStorage key; the Supabase client is never created, so nothing
// in preview can read or write real data. The stored real session is only read (to re-check is_admin), never changed.
{
  const exitPreview = (hash) => { try { sessionStorage.removeItem(PREVIEW_KEY); } catch {} location.hash = hash; location.reload(); };
  ACTIONS['preview-demo'] = () => {
    if (!LIVE || !S.isAdmin || !meId()) return;
    try { sessionStorage.setItem(PREVIEW_KEY, '1'); } catch {}
    history.replaceState(null, '', location.pathname + location.search + '#/proof'); location.reload();   // replaceState: no hashchange, so the real app doesn't load Proof before the reload
  };
  ACTIONS['exit-preview'] = () => exitPreview('#/admin');
  // While previewing, re-check admin with the stored real session (read-only RPC). Not an admin, or no session: leave preview.
  if (PREVIEW) (async () => {
    try {
      const k = Object.keys(localStorage).find((k) => /^sb-.*-auth-token$/.test(k));
      let raw = k ? localStorage.getItem(k) : null;
      if (raw && raw.startsWith('base64-')) raw = atob(raw.slice(7));
      const tok = raw ? JSON.parse(raw)?.access_token : null;
      if (!tok) return exitPreview('#/proof');
      const r = await fetch(CONFIG.supabaseUrl + '/rest/v1/rpc/is_admin', { method: 'POST', headers: { apikey: CONFIG.supabaseAnonKey, authorization: 'Bearer ' + tok, 'content-type': 'application/json' }, body: '{}' });
      if (r.status === 401 || r.status === 403) return exitPreview('#/proof');   // expired or rejected token: back to the real app, which refreshes the session
      if (!(r.ok && (await r.json()) === true)) exitPreview('#/proof');
    } catch { /* offline: stay in preview; it only touches local demo data */ }
  })();
  const pvBanner = () => '<div class="pv-banner" id="pv-banner" role="status"><span class="pv-dot" aria-hidden="true"></span><span class="pv-txt"><b>Previewing demo</b><span class="xs">Invented data · your account stays signed in</span></span><button class="btn small pv-exit" type="button" data-action="exit-preview">Exit preview</button></div>';
  { const r = render; render = () => { r(); if (!PREVIEW) return; const v = document.getElementById('view'); if (v && !document.getElementById('pv-banner')) v.insertAdjacentHTML('afterbegin', pvBanner()); }; }
  { const va = VIEWS.admin; VIEWS.admin = () => { const h = va(); if (!LIVE || !S.isAdmin) return h; const card = '<section class="card section adm-preview" id="adm-preview"><div class="row" style="gap:12px;align-items:flex-start"><span class="cicon sm" aria-hidden="true">👀</span><div class="grow" style="min-width:0"><h3 style="margin:0">Preview the demo</h3><p class="xs muted" style="margin:4px 0 10px">See the demo new people get from the login screen, without signing out. It uses invented data kept in this browser only, and nothing in it touches real accounts or posts.</p><button class="btn small" type="button" data-action="preview-demo">Preview the demo</button></div></div></section>'; const i = h.indexOf('<div class="adm'); return i >= 0 ? h.slice(0, i) + card + h.slice(i) : h + card; }; }
}

// v81: Crews directory at bare #/crews and #/crews/ (the "See all" and "Find a crew" links land here).
const crewsDirBare = () => S.route === 'crews' && !S.params[0];
const crewsDirMine = (c) => inCrew(c.id) || ownsCrew(c.id);
const crewsDirHay = (c) => [c.name, c.slug, c.kind === 'passion' ? 'passion crew' : tradeLabel(c.trade) || '', c.trade, c.region, c.description ?? c.about].map((x) => String(x || '').toLowerCase()).join(' ');
function crewsDirMatch(list, q) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((c) => { const h = crewsDirHay(c); return words.every((w) => h.includes(w)); });
}
function crewsDirRow(c) {
  const desc = String(c.description ?? c.about ?? '').trim();
  const meta = [crewKind(c), c.region ? esc(c.region) : '', `${c.memberCount ?? 0} member${c.memberCount === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
  return `<div class="cl-row">${crewIcon(c, 'md')}<a class="cl-l" href="${crewHref(c)}"><span class="cl-n ell">${esc(c.name)}</span><span class="xs muted cl-m ell">${meta}</span>${desc ? `<span class="xs cl-d">${esc(desc)}</span>` : ''}</a>${joinBtn(c.id)}</div>`;
}
const crewsDirGroup = (title, list) => `<section class="cl-g" aria-label="${title}"><div class="sec-h cl-gh"><h3>${title}</h3><span class="xs muted">${list.length}</span></div><div class="card cl-list">${list.map(crewsDirRow).join('')}</div></section>`;
function crewsDirBody() {
  const all = S.crews || [], q = String(S.crewsQ || '').trim(), mine = all.filter(crewsDirMine);
  const shown = crewsDirMatch(all, q);
  const count = `<p class="xs muted cl-count" id="cl-count" role="status">${q ? `${shown.length} crew${shown.length === 1 ? '' : 's'} match${shown.length === 1 ? 'es' : ''} “${esc(q)}”` : `${shown.length} crew${shown.length === 1 ? '' : 's'}`}</p>`;
  if (!all.length) return `<div class="empty cl-empty"><b>No crews yet</b><span class="xs muted">Be the first to start one for your trade.</span><a class="btn small gold" href="#/crews/new">${icon('i-plus')} Start a crew</a></div>`;
  if (!shown.length) return q
    ? `<div class="empty cl-empty"><b>No crews match “${esc(q)}”</b><span class="xs muted">Try a trade, a town, or another name. Or start the crew yourself.</span><a class="btn small gold" href="#/crews/new">${icon('i-plus')} Start a crew</a></div>`
    : '';
  if (!q && mine.length) {
    const rest = all.filter((c) => !crewsDirMine(c));
    return count + crewsDirGroup('Your crews', mine) + (rest.length ? crewsDirGroup('Discover crews', rest) : '');
  }
  return count + `<div class="card cl-list">${shown.map(crewsDirRow).join('')}</div>`;
}
function viewCrewsList() {
  const ready = S.crewsReady || (S.crews || []).length;
  const q = String(S.crewsQ || '');
  return `<div class="cl" id="cl">
    <div class="cl-head"><div class="grow" style="min-width:0"><h2 class="cl-title">Crews</h2><p class="sm muted cl-sub">Join a crew to share work and chat with your trade.</p></div><a class="btn small gold cl-start" href="#/crews/new">${icon('i-plus')} Start a crew</a></div>
    <div class="sbar cl-sbar"><span class="sbar-ic">${icon('i-search')}</span><label for="cl-q" class="sr-only">Find a crew</label><input id="cl-q" type="search" class="input" value="${esc(q)}" placeholder="Crew, trade, town or keyword" autocomplete="off" maxlength="60" enterkeyhint="search"><button class="clink sbar-x" id="cl-x" type="button" data-action="crews-clear" aria-label="Clear"${q ? '' : ' hidden'}>${icon('i-x')}</button></div>
    <div id="cl-body">${ready ? crewsDirBody() : `<div class="cl-sk" aria-busy="true" aria-label="Loading crews">${skel(3)}</div>`}</div>
  </div>`;
}
// Typing filters in place: only the list (and its tabs/count) change, so the search box keeps focus and the caret.
function crewsDirRefresh() {
  const b = document.getElementById('cl-body'); if (!b || !crewsDirBare()) return;
  b.innerHTML = crewsDirBody();
  try { window.__ts83?.decorateDir?.(); } catch {}   // v83: keep school cohort badges after filtering
  const x = document.getElementById('cl-x'); if (x) x.hidden = !S.crewsQ;
}
document.addEventListener('input', (e) => { if (e.target?.id !== 'cl-q') return; S.crewsQ = e.target.value; crewsDirRefresh(); });
document.addEventListener('keydown', (e) => { if (e.target?.id === 'cl-q' && e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
{ const lb = loadBase; loadBase = async () => { await lb(); if (S.me) S.crewsReady = true; }; }

// v82: Trade School suite, Drop 1 (frontend only, no database change).
// 1) One-scan class join: a crew link (kallus.app/crews/<slug>?join=1, #/crews/<slug>?join=1, or any crew invite opened signed out)
//    is remembered in localStorage kallus.joinCrew; the sign-up screen says "Join <crew> on Kallus"; after sign-up + onboarding the
//    new member lands on the crew with a one-tap "Join <crew>" sheet. Signed-in visitors land on the crew with Join ready.
// 2) Shop-wall QR poster: "QR poster" on the crew page (members/owner) opens a sheet with a print-ready 8.5x11 in poster drawn on a
//    canvas (vendored qrcode lib, error correction H), editable one-line callout, Print / PDF (Letter) / PNG (300 DPI) / Copy join link.
//    Native (Capacitor) hides Print and shares files, like the v65 stickers.
// 3) Employer-ready roster: #/crews/<slug>/roster (also ?view=roster) shows the crew as a recruiting board: header stats, filter,
//    member cards with Passport links, Proof post + tool counts and recent-work thumbnails. Uses only data the viewer may already read
//    (crew members are private to the crew, migration 044): outsiders see the people who posted to the crew, or a "members are private" note.
// 4) "Get contractor-ready" 3-step starter card on the owner's Passport for workers still building it (dismissible, per account).
{
  const JOIN_KEY = 'kallus.joinCrew', JOIN_TTL = 30 * 864e5;
  const tsSlug = (c) => encodeURIComponent(c?.slug || c?.id || '');
  const tsJoinUrl = (c) => CONFIG.publicBase + '/crews/' + tsSlug(c) + '?join=1';
  const tsRosterUrl = (c) => CONFIG.publicBase + '/#/crews/' + tsSlug(c) + '/roster';
  const tsRosterHash = (c) => '#/crews/' + tsSlug(c) + '/roster';
  const isRoster = () => S.route === 'crews' && !!S.params[0] && S.params[0] !== 'new' && (S.params[1] === 'roster' || (() => { try { return new URLSearchParams(location.search).get('view') === 'roster'; } catch { return false; } })());
  const lsGet = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const lsDel = (k) => { try { localStorage.removeItem(k); } catch {} };
  const hasStoredSession = () => { if (S.session) return true; try { return Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k) && localStorage.getItem(k)); } catch { return false; } };

  // ---- hash query support: #/crews/<slug>?join=1 (and ?view=roster) -> move the query into location.search, keep the hash clean ----
  const hashQuery = () => { const h = location.hash || ''; const i = h.indexOf('?'); return i < 0 ? null : { path: h.slice(0, i), q: h.slice(i + 1) }; };
  const fixHashQuery = () => { const hq = hashQuery(); if (!hq || /^#\/crews\/new$/i.test(hq.path)) return false;
    const sp = new URLSearchParams(location.search); new URLSearchParams(hq.q).forEach((v, k) => sp.set(k, v));
    const qs = sp.toString(); history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + (hq.path || '#/')); return true; };

  // ---- 1) one-scan class join ----
  const joinGet = () => { const v = lsGet(JOIN_KEY); if (v && v.slug && Date.now() - v.t < JOIN_TTL) return v; if (v) lsDel(JOIN_KEY); return null; };
  const crewKeyFromHash = () => { let x; try { x = (location.hash || '').split('?')[0].replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent); } catch { return null; }
    if (x[0] !== 'crews' || !x[1] || x[1] === 'new' || !/^[A-Za-z0-9_-]{1,80}$/.test(x[1])) return null; return x[1]; };
  const joinFlag = () => { try { return new URLSearchParams(location.search).get('join') === '1'; } catch { return false; } };
  const joinCapture = () => {
    const key = crewKeyFromHash(); if (!key) return;
    const flag = joinFlag(), signedOut = LIVE && !hasStoredSession();
    if (!flag && !signedOut) return;
    const cur = joinGet(); if (cur && cur.slug === key && (cur.flag || !flag)) return;
    lsSet(JOIN_KEY, { slug: key, t: Date.now(), flag: flag || !!cur?.flag });
  };
  fixHashQuery(); joinCapture();
  window.addEventListener('hashchange', () => { const fixed = fixHashQuery(); joinCapture(); if (fixed) route(); });
  { const rt = route; route = async function () { if (fixHashQuery()) joinCapture(); return rt.apply(this, arguments); }; }

  // sign-up screen: make the crew invite card say "Join <crew> on Kallus"
  { const va = viewAuth; viewAuth = () => { let h = va(); const j = joinGet(); if (!LIVE || !j || !S.invite) return h;
    return h.replace('<div class="xs muted">You’re invited to join</div>', '<div class="xs muted ts-join-k">You’re invited</div>').replace('<b style="font-size:16px">' + esc(S.invite.name) + '</b>', '<b style="font-size:16px">Join ' + esc(S.invite.name) + ' on Kallus</b>'); }; VIEWS.auth = viewAuth; }

  const blocked = () => ['auth', 'onboard', 'consent'].includes(S.route);
  let joinBusy = false;
  async function maybeJoinOffer() {
    const j = joinGet(); if (!j || !LIVE || !meId() || !S.me?.onboardedAt || blocked() || joinBusy) return;
    if (S.sheet && S.sheet.key !== 'ts-join') return;   // let the v64 referral welcome go first
    if (S.route === 'crews' && S.crewPage && [S.crewPage.slug, S.crewPage.id].includes(j.slug)) {
      const c = S.crewPage;
      if (c.isMember || (meId() && c.created_by === meId())) { lsDel(JOIN_KEY); if (j.flag) tsJoinBanner(c, true); return; }
      if (S.tsJoinOffered === c.id) { tsJoinBanner(c, false); return; }
      S.tsJoinOffered = c.id; S.sheet = { key: 'ts-join', id: c.id }; render(); return;
    }
    // signed in and finished onboarding somewhere else: take them to the crew
    if (S.tsJoinNav === j.slug) return; S.tsJoinNav = j.slug;
    joinBusy = true; try { location.hash = '#/crews/' + encodeURIComponent(j.slug); } finally { joinBusy = false; }
  }
  function tsJoinBanner(c, joined) {
    const hero = document.querySelector('#view .crew-hero'); if (!hero || document.getElementById('ts-joinbar')) return;
    const d = document.createElement('div'); d.id = 'ts-joinbar'; d.className = 'ts-joinbar' + (joined ? ' done' : ''); d.setAttribute('role', 'status');
    d.innerHTML = joined ? icon('i-check') + '<span class="grow">You’re in <b>' + esc(c.name) + '</b>.</span>'
      : icon('i-crew') + '<span class="grow">You’re invited to <b>' + esc(c.name) + '</b>. Tap <b>Join crew</b> to get in.</span>';
    hero.parentNode.insertBefore(d, hero);
  }
  { const lr = loadRoute; loadRoute = async () => { await lr(); try { await maybeJoinOffer(); } catch (e) { console.warn('join', e); } }; }
  { const rs = renderSheet; renderSheet = (sh) => { if (sh?.key === 'ts-poster') return posterSheet(); if (sh?.key !== 'ts-join') return rs(sh); const c = S.crewPage; if (!c) return sheetHead('Join crew');
    return sheetHead('Join ' + esc(c.name)) + '<div class="stack ref-w ts-jw"><div class="ts-jw-ic" style="--cc:' + crewColor(c) + '">' + crewIcon(c, 'lg') + '</div><h3 class="ref-t">Join ' + esc(c.name) + ' on Kallus</h3>'
      + '<div class="sm muted">' + crewKind(c) + (c.region ? ' · ' + esc(c.region) : '') + ' · ' + c.memberCount + ' member' + (c.memberCount === 1 ? '' : 's') + '</div>'
      + '<p class="sm" style="margin:4px 0 6px">Join to see the crew’s posts, share your own work and chat with everyone in it.</p>'
      + '<button class="btn gold block" type="button" data-action="ts-join-yes" data-id="' + esc(c.id) + '">' + icon('i-plus') + ' Join ' + esc(c.name) + '</button><button class="btn ghost block" type="button" data-action="ts-join-no">Not now</button></div>'; }; }
  Object.assign(ACTIONS, {
    'ts-join-yes': async (d) => { const c = S.crewPage; lsDel(JOIN_KEY); S.sheet = null; render(); if (!c || inCrew(c.id)) return;
      await ACTIONS['crew-join']({ id: d.id || c.id }); },
    'ts-join-no': () => { lsDel(JOIN_KEY); S.sheet = null; render(); const c = S.crewPage; if (c) tsJoinBanner(c, false); },
  });
  // crew page: signed-in visitor arriving with ?join=1 sees the Join button ready, plus a short nudge
  const crewJoinHint = () => { const c = S.crewPage; if (!c || S.route !== 'crews' || isRoster() || !joinFlag()) return; if (!LIVE && !joinGet()) return;
    const member = c.isMember || (meId() && c.created_by === meId()); tsJoinBanner(c, !!member);
    if (!member) { const b = document.querySelector('#view .crew-hero [data-action="crew-join"]'); if (b) b.classList.add('ts-join-ready'); } };
  { const cj = ACTIONS['crew-join']; ACTIONS['crew-join'] = async (d) => { const j = joinGet(); if (j && S.crewPage && S.crewPage.id === d.id) lsDel(JOIN_KEY); return cj(d); }; }

  // ---- 2) shop-wall QR poster ----
  const DPI = 300, PW = 8.5, PH = 11;
  const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif', SERIF = 'Georgia, "Times New Roman", serif';
  const DEF_CALLOUT = 'Scan to join our crew & build your Passport';
  const POS = { callout: {}, crewId: null, note: '', img: '' };
  const isNative = () => { try { const C = window.Capacitor; return !!(C && ((typeof C.isNativePlatform === 'function' && C.isNativePlatform()) || (typeof C.getPlatform === 'function' && C.getPlatform() !== 'web') || C.isNative === true)); } catch { return false; } };
  const coarse = () => { try { return matchMedia('(pointer: coarse)').matches; } catch { return false; } };
  const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const calloutOf = (c) => { const v = POS.callout[c.id]; return v == null ? DEF_CALLOUT : v; };
  const rrect = (c, x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
  const plainKind = (c) => (c.kind === 'passion' ? 'Passion crew' : (tradeLabel(c.trade) || 'Trade crew'));
  function fit(c, text, weight, family, size, max, x, y, min) { let f = size; const set = () => { c.font = weight + ' ' + f + 'px ' + family; }; set();
    let w = c.measureText(text).width; if (w > max) { f = Math.max(size * (min || 0.5), size * max / w); set(); }
    let t = text; while (t.length > 1 && c.measureText(t).width > max) t = t.slice(0, -1).replace(/\s+$/, ''); if (t !== text) t = t.replace(/[\s,.;:]+$/, '') + '…'; c.fillText(t, x, y); return f; }
  /** Word-wrap into at most maxLines lines, shrinking until it fits. Returns lines + font size. */
  function wrap(c, text, weight, family, size, max, maxLines, min) {
    for (let f = size; f >= size * (min || 0.55); f -= size * 0.04) {
      c.font = weight + ' ' + f + 'px ' + family; const words = String(text).split(/\s+/).filter(Boolean), lines = []; let cur = '';
      for (const w of words) { const t = cur ? cur + ' ' + w : w; if (c.measureText(t).width <= max || !cur) cur = t; else { lines.push(cur); cur = w; } }
      if (cur) lines.push(cur);
      if (lines.length <= maxLines && lines.every((l) => c.measureText(l).width <= max)) return { lines, f };
    }
    c.font = weight + ' ' + size * (min || 0.55) + 'px ' + family; return { lines: [String(text)], f: size * (min || 0.55), clip: true };
  }
  function logo(c, cx, cy, s, gold, snow) {
    const k = s / 1024, X = (x) => cx + (x - 512) * k, Y = (y) => cy + (y - 512) * k;
    const poly = (pts) => { c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(X(p[0]), Y(p[1])) : c.moveTo(X(p[0]), Y(p[1])))); c.closePath(); };
    c.save(); c.lineJoin = 'miter'; c.strokeStyle = gold; c.fillStyle = gold;
    c.lineWidth = Math.max(22 * k, 1); poly([[512, 36], [988, 512], [512, 988], [36, 512]]); c.stroke();
    c.lineWidth = Math.max(10 * k, 0.7); poly([[512, 92], [932, 512], [512, 932], [92, 512]]); c.stroke();
    poly([[292.4, 667.2], [391.4, 514.2], [477.8, 667.2]]); c.fill(); poly([[546.2, 667.2], [636.2, 521.4], [731.6, 667.2]]); c.fill(); poly([[353.6, 667.2], [512, 368.4], [670.4, 667.2]]); c.fill();
    c.fillRect(X(278), Y(661.8), 468 * k, 12 * k);
    c.fillStyle = snow; poly([[512, 368.4], [567.8, 451.2], [548, 433.2], [533.6, 462], [513.8, 436.8], [495.8, 458.4], [481.4, 440.4], [463.4, 453]]); c.fill(); c.restore();
  }
  /** US Letter poster, cv sized w x h px (ratio 8.5:11). Layout in page fractions. */
  function drawPoster(cv, w, c, callout) {
    const h = Math.round(w * PH / PW); cv.width = w; cv.height = h; const g = cv.getContext('2d'), u = w / 100;
    const BG = '#14110d', BG2 = '#1e1913', CREAM = '#f4f1ea', GOLD = '#d4b06a', GOLDL = '#c9a463', MUTE = '#cdbf9f';
    const grd = g.createLinearGradient(0, 0, 0, h); grd.addColorStop(0, BG2); grd.addColorStop(1, BG); g.fillStyle = grd; g.fillRect(0, 0, w, h);
    g.strokeStyle = GOLDL; g.lineWidth = 0.55 * u; rrect(g, 3.2 * u, 3.2 * u, 93.6 * u, h - 6.4 * u, 2.2 * u); g.stroke();
    g.lineWidth = 0.18 * u; rrect(g, 4.6 * u, 4.6 * u, 90.8 * u, h - 9.2 * u, 1.5 * u); g.stroke();
    g.textBaseline = 'alphabetic'; g.textAlign = 'left';
    // wordmark
    const hs = 6.2 * u, gap = 1.8 * u; g.font = '700 ' + 4.4 * u + 'px ' + SERIF; const tw = g.measureText('KALLUS').width; let x0 = (w - (hs + gap + tw)) / 2;
    logo(g, x0 + hs / 2, 9.6 * u, hs, GOLDL, CREAM); g.fillStyle = CREAM; g.fillText('KALLUS', x0 + hs + gap, 11.1 * u);
    g.textAlign = 'center'; g.fillStyle = GOLD; g.font = '600 ' + 2.1 * u + 'px ' + SANS; g.fillText('YOUR REPUTATION SHOULD TRAVEL AS FAR AS YOUR SKILLS DO', w / 2, 14.6 * u);
    // crew name (up to 2 lines)
    const name = String(c.name || 'Crew').trim(); const wr = wrap(g, name, '700', SERIF, 9.6 * u, 84 * u, 2, 0.45);
    g.fillStyle = CREAM; g.font = '700 ' + wr.f + 'px ' + SERIF; let y = 23.2 * u; const lh = wr.f * 1.08;
    wr.lines.slice(0, 2).forEach((l, i) => { if (wr.clip) fit(g, l, '700', SERIF, wr.f, 84 * u, w / 2, y + i * lh); else g.fillText(l, w / 2, y + i * lh); });
    const afterName = 23.2 * u + (Math.min(wr.lines.length, 2) - 1) * lh;
    const schoolSub = (c.is_school_cohort || c.crew_type === 'school_cohort') ? [c.school_name, c.program, c.cohort_term].map((x) => String(x || '').trim()).filter(Boolean).join('  ·  ') : '';   // v83: school cohorts print school · program · term
    const sub = schoolSub || [plainKind(c), c.region || ''].filter(Boolean).join('  ·  ');
    g.fillStyle = GOLD; fit(g, sub, '600', SANS, 3.5 * u, 84 * u, w / 2, afterName + 4.6 * u);
    // callout
    const co = String(callout == null ? DEF_CALLOUT : callout).trim();
    let qTop = afterName + 7.2 * u;
    if (co) { const cw = wrap(g, co, '500', SANS, 3.6 * u, 80 * u, 2, 0.6); g.fillStyle = CREAM; g.font = 'italic 500 ' + cw.f + 'px ' + SERIF;
      cw.lines.slice(0, 2).forEach((l, i) => fit(g, l, 'italic 500', SERIF, cw.f, 80 * u, w / 2, afterName + 9.4 * u + i * cw.f * 1.2));
      qTop = afterName + 9.4 * u + (Math.min(cw.lines.length, 2) - 1) * cw.f * 1.2 + 3.2 * u; }
    // QR (error correction H: survives shop dust, tape and glare), 4-module quiet zone, on a white panel
    const url = tsJoinUrl(c); const q = qrcode(0, 'H'); q.addData(url); q.make();
    const footTop = h - 24.5 * u; const avail = Math.min(footTop - qTop - 5.6 * u, 60 * u);
    const n = q.getModuleCount(), tot = n + 8, m = Math.max(1, Math.floor(avail / tot)), pan = m * tot;
    const qx = Math.round((w - pan) / 2), qy = Math.round(qTop + Math.max(0, (footTop - qTop - 5.6 * u - pan) / 2));
    g.fillStyle = GOLDL; rrect(g, qx - 1.1 * u, qy - 1.1 * u, pan + 2.2 * u, pan + 2.2 * u, 2 * u); g.fill();
    g.fillStyle = '#ffffff'; rrect(g, qx - 0.6 * u, qy - 0.6 * u, pan + 1.2 * u, pan + 1.2 * u, 1.6 * u); g.fill();
    g.fillStyle = '#0d0b08'; for (let yy = 0; yy < n; yy++) for (let xx = 0; xx < n; xx++) if (q.isDark(yy, xx)) g.fillRect(qx + (xx + 4) * m, qy + (yy + 4) * m, m + 0.3, m + 0.3);
    const show = 'kallus.app/crews/' + (c.slug || c.id || '');
    g.fillStyle = CREAM; fit(g, show, '600', SANS, 3 * u, 84 * u, w / 2, qy + pan + 4.3 * u);
    // 3-step footer
    const fy = h - 15.6 * u; g.strokeStyle = GOLDL; g.lineWidth = 0.14 * u; g.beginPath(); g.moveTo(10 * u, fy - 4.2 * u); g.lineTo(90 * u, fy - 4.2 * u); g.stroke();
    const steps = [['1', 'Scan'], ['2', 'Build your Passport'], ['3', 'Get seen by contractors']];
    const widths = [22, 32, 34]; let sx = 6 * u;
    steps.forEach((s, i) => { const cw2 = widths[i] * u, cx = sx + cw2 / 2; sx += cw2;
      g.fillStyle = GOLD; g.beginPath(); g.arc(cx, fy - 0.2 * u, 2.5 * u, 0, Math.PI * 2); g.fill();
      g.fillStyle = BG; g.font = '700 ' + 2.9 * u + 'px ' + SANS; g.fillText(s[0], cx, fy + 0.85 * u);
      g.fillStyle = CREAM; fit(g, s[1], '600', SANS, 2.7 * u, cw2 - 1.5 * u, cx, fy + 5.2 * u);
      if (i < 2) { g.fillStyle = GOLD; g.font = '600 ' + 3 * u + 'px ' + SANS; g.fillText('›', sx, fy + 0.8 * u); } });
    g.fillStyle = MUTE; g.font = '500 ' + 1.9 * u + 'px ' + SANS; g.fillText('Free for tradespeople and students · kallus.app', w / 2, h - 5.9 * u);
    cv.dataset.qrModules = String(n); cv.dataset.joinUrl = url;
    return cv;
  }
  const toBlob = (cv, type, qual) => new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('Couldn’t make the file'))), type, qual));
  const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  async function png300(cv) { const u8 = new Uint8Array(await (await toBlob(cv, 'image/png')).arrayBuffer()), ch = new Uint8Array(21), dv = new DataView(ch.buffer);
    dv.setUint32(0, 9); ch.set([0x70, 0x48, 0x59, 0x73], 4); dv.setUint32(8, 11811); dv.setUint32(12, 11811); ch[16] = 1; dv.setUint32(17, crc32(ch.subarray(4, 17)));
    const at = 33, out = new Uint8Array(u8.length + 21); out.set(u8.subarray(0, at)); out.set(ch, at); out.set(u8.subarray(at), at + 21); return new Blob([out], { type: 'image/png' }); }
  function pdfOf(jpg, w, h) {
    const enc = new TextEncoder(), parts = [], offs = []; let len = 0; const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
    const obj = (n, body) => { offs[n] = len; push(n + ' 0 obj\n' + body + '\nendobj\n'); };
    push('%PDF-1.4\n'); obj(1, '<</Type/Catalog/Pages 2 0 R>>'); obj(2, '<</Type/Pages/Kids[3 0 R]/Count 1>>');
    obj(3, '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</XObject<</Im0 4 0 R>>>>/Contents 5 0 R>>');
    offs[4] = len; push('4 0 obj\n<</Type/XObject/Subtype/Image/Width ' + w + '/Height ' + h + '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ' + jpg.length + '>>\nstream\n'); push(jpg); push('\nendstream\nendobj\n');
    const cs = 'q 612 0 0 792 0 0 cm /Im0 Do Q'; obj(5, '<</Length ' + cs.length + '>>\nstream\n' + cs + '\nendstream');
    const xr = len; push('xref\n0 6\n0000000000 65535 f \n'); for (let i = 1; i <= 5; i++) push(String(offs[i]).padStart(10, '0') + ' 00000 n \n'); push('trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n' + xr + '\n%%EOF');
    const out = new Uint8Array(len); let p = 0; parts.forEach((b) => { out.set(b, p); p += b.length; }); return new Blob([out], { type: 'application/pdf' });
  }
  async function deliver(blob, name, title) {
    const file = new File([blob], name, { type: blob.type });
    if ((isNative() || coarse()) && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title }); return 'shared'; } catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
    }
    if (isNative() && blob.type === 'image/png') { POS.img = URL.createObjectURL(blob); POS.note = 'Press and hold the poster to save it.'; rerenderSheet(); return 'shown'; }
    if (isNative()) { POS.note = 'Saving a PDF isn’t available inside the app on this phone. Open kallus.app in Safari to save the PDF.'; rerenderSheet(); return 'blocked'; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 20000); return 'downloaded';
  }
  const fileSlug = (c) => String(c.slug || c.name || 'crew').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'crew';
  const fullPoster = (c) => drawPoster(document.createElement('canvas'), PW * DPI, c, calloutOf(c));
  // print root
  const proot = () => { let r = document.getElementById('ts-print'); if (!r) { r = document.createElement('div'); r.id = 'ts-print'; r.setAttribute('aria-hidden', 'true'); document.body.appendChild(r); } return r; };
  const endPrint = () => document.body.classList.remove('ts-printing');
  window.addEventListener('afterprint', endPrint);
  function buildPrint(c) { const r = proot(); r.textContent = ''; const cv = fullPoster(c); cv.className = 'ts-print-page'; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', c.name + ' shop-wall QR poster'); r.appendChild(cv); }
  const paintPrev = () => { const cv = document.querySelector('#sheet canvas[data-ts-poster]'); const c = S.crewPage; if (!cv || !c) return; try { drawPoster(cv, 680, c, calloutOf(c)); } catch (e) { console.warn('poster preview', e); } };
  new MutationObserver(paintPrev).observe(document.getElementById('sheet'), { childList: true });
  document.addEventListener('input', (e) => { const el = e.target; if (el?.id !== 'ts-callout' || !S.crewPage) return; POS.callout[S.crewPage.id] = String(el.value || '').slice(0, 90); paintPrev(); });
  function posterSheet() {
    const c = S.crewPage; if (!c) return sheetHead('QR poster'); const nat = isNative(), url = tsJoinUrl(c);
    const btns = nat
      ? '<button class="btn gold block" type="button" data-action="ts-pdf">' + icon('i-print') + ' Share or save the poster (PDF)</button><button class="btn block" type="button" data-action="ts-png">' + icon('i-link') + ' Save poster as a picture</button>'
      : '<button class="btn gold block" type="button" data-action="ts-print">' + icon('i-print') + ' Print poster</button><div class="g2"><button class="btn" type="button" data-action="ts-pdf">Download PDF</button><button class="btn" type="button" data-action="ts-png">Download PNG</button></div>';
    return sheetHead('Shop-wall QR poster') + '<div class="stack ts-pos"><p class="sm muted" style="margin:0">Print it for the shop wall. Anyone who scans it lands on <b>' + esc(c.name) + '</b> and can join in one tap, even if they’re new to Kallus.</p>'
      + '<div class="ts-prev"><canvas data-ts-poster width="680" height="880" role="img" aria-label="Preview of the ' + esc(c.name) + ' shop-wall QR poster"></canvas></div>'
      + '<div class="field ts-co"><label for="ts-callout">Callout line <span class="xs muted">(optional)</span></label><input id="ts-callout" class="input" maxlength="90" value="' + esc(calloutOf(c)) + '" placeholder="' + esc(DEF_CALLOUT) + '" autocomplete="off"></div>'
      + (POS.img ? '<div class="ts-save"><img src="' + POS.img + '" alt="Your poster. Press and hold to save."></div>' : '')
      + (POS.note ? '<p class="sm ts-note" role="status">' + esc(POS.note) + '</p>' : '')
      + btns
      + '<button class="btn ghost block" type="button" data-action="copy" data-text="' + esc(url) + '">' + icon('i-link') + ' Copy join link</button>'
      + '<div class="xs muted ts-url">' + esc(url) + '</div>'
      + '<p class="xs muted" style="margin:0">8.5 × 11 in (US Letter). ' + (nat ? 'Share the PDF and choose Print.' : 'Print at 100% (Actual size), not Fit to page.' + (isIOS() ? ' On iPhone, Download PDF then Share → Print is the most exact.' : '')) + ' Card stock or lamination holds up in the shop.</p></div>';
  }
  Object.assign(ACTIONS, {
    'ts-poster': () => { const c = S.crewPage; if (!c) return; POS.note = ''; if (POS.img) { try { URL.revokeObjectURL(POS.img); } catch {} POS.img = ''; } sheetKey = null; setState((s) => { s.sheet = { key: 'ts-poster', id: c.id }; }); },
    'ts-print': () => { const c = S.crewPage; if (!c) return; try { buildPrint(c); } catch (e) { toast('Couldn’t build the poster', true); return; } document.body.classList.add('ts-printing');
      setTimeout(() => { try { window.print(); } catch { toast('Printing isn’t available here. Use Download PDF.', true); endPrint(); } }, 120); },
    'ts-png': async () => { const c = S.crewPage; if (!c) return; await run(async () => { const b = await png300(fullPoster(c)); const r = await deliver(b, 'kallus-' + fileSlug(c) + '-qr-poster-letter.png', c.name + ' QR poster'); if (r === 'downloaded') toast('Poster saved (' + PW * DPI + ' × ' + PH * DPI + ' px, 300 DPI)'); return true; }); },
    'ts-pdf': async () => { const c = S.crewPage; if (!c) return; await run(async () => { const pc = fullPoster(c), jb = await toBlob(pc, 'image/jpeg', 0.95), pdf = pdfOf(new Uint8Array(await jb.arrayBuffer()), pc.width, pc.height);
      const r = await deliver(pdf, 'kallus-' + fileSlug(c) + '-qr-poster-letter.pdf', c.name + ' QR poster'); if (r === 'downloaded') toast('Poster PDF saved. Print it at 100% (Actual size).'); return true; }); },
  });

  // ---- 3) employer-ready roster ----
  const RS = { key: null, busy: false, stats: {}, q: '' };
  const rosterPeople = (c) => {
    const mem = (c.members || []).filter(Boolean);
    if (mem.length) return { people: mem, fromPosts: false };
    const seen = new Map(); (S.crewPosts || []).forEach((p) => { const a = p.author; if (a && a.id && !seen.has(a.id)) seen.set(a.id, a); });
    return { people: [...seen.values()], fromPosts: true };
  };
  async function loadRosterStats(c) {
    const key = c.id; if (RS.key === key && !RS.busy) { /* refresh quietly */ }
    RS.key = key; RS.busy = true; const { people } = rosterPeople(c);
    await Promise.all(people.slice(0, 60).map(async (m) => {
      if (RS.stats[m.id]?.done) return;
      const [posts, tools] = await Promise.all([
        KallusAPI.listUserPosts(m.id, meId()).catch(() => null),
        KallusAPI.adapter.tlList ? KallusAPI.adapter.tlList(m.id, meId()).catch(() => null) : Promise.resolve(null),
      ]);
      const list = (posts || []).filter((p) => !p.hidden);
      RS.stats[m.id] = { done: true, posts: posts ? list.length : null, tools: tools ? (tools.items || []).filter((t) => t.visible !== false || tools.own).length : null,
        thumbs: list.filter((p) => p.photos?.[0]).slice(0, 4).map((p) => ({ id: p.id, photo: p.photos[0] })), hay: list.map((p) => [p.body, (p.tags || []).join(' ')].join(' ')).join(' ') + ' ' + (tools?.items || []).map((t) => [t.brand, t.model, t.type].join(' ')).join(' ') };
    }));
    RS.busy = false;
    if (S.route === 'crews' && isRoster() && S.crewPage?.id === key) rosterRefresh();
  }
  const thumbHtml = (t) => '<a class="rs-th" href="#/post/' + esc(t.id) + '" aria-label="Open work post">' + photoHtml(t.photo, false) + '</a>';
  function rosterCard(m, c) {
    const s = RS.stats[m.id] || {}, crewPosts = (S.crewPosts || []).filter((p) => p.author?.id === m.id).length;
    const role = [m.title || tradeLabel(m.trade) || '', [m.city, m.region].filter(Boolean).join(', ')].filter(Boolean).join(' · ') || 'Member';
    const counts = [s.posts == null ? (crewPosts ? crewPosts + ' crew post' + (crewPosts === 1 ? '' : 's') : '') : s.posts + ' Proof post' + (s.posts === 1 ? '' : 's'), s.tools ? s.tools + ' tool' + (s.tools === 1 ? '' : 's') : ''].filter(Boolean).join(' · ');
    const owner = m.id === c.created_by;
    return '<article class="card rs-card" data-rs-id="' + esc(m.id) + '"><div class="row rs-top" style="gap:12px;align-items:flex-start">' + av(m, 'md')
      + '<div class="grow" style="min-width:0"><a class="rs-name" href="#/u/' + esc(m.id) + '"><b>' + esc(m.displayName || 'Member') + '</b>' + seal(m.badge?.verified) + '</a>'
      + (owner ? ' <span class="pill rs-owner">Crew lead</span>' : ((m.crewRole === 'leader' || (c.leaderIds || []).includes(m.id)) ? ' <span class="pill rs-owner cr-leader">Leader</span>' : ''))
      + '<div class="xs muted rs-role ell">' + esc(role) + '</div>' + (counts ? '<div class="xs rs-counts">' + esc(counts) + '</div>' : '<div class="xs muted rs-counts">Building their Passport</div>') + '</div></div>'
      + (s.thumbs?.length ? '<div class="rs-ths">' + s.thumbs.map(thumbHtml).join('') + '</div>' : '')
      + '<div class="row rs-act" style="gap:8px"><a class="btn small gold grow" href="#/u/' + esc(m.id) + '">' + icon('i-passport') + ' View Passport</a>' + (m.id !== meId() ? messageBtn(m) : '') + '</div></article>';
  }
  const rosterHay = (m) => [m.displayName, m.handle, m.title, tradeLabel(m.trade), m.trade, m.city, m.region, RS.stats[m.id]?.hay].map((x) => String(x || '').toLowerCase()).join(' ');
  function rosterList(c) {
    const { people, fromPosts } = rosterPeople(c), q = String(RS.q || '').trim().toLowerCase(), words = q.split(/\s+/).filter(Boolean);
    const shown = words.length ? people.filter((m) => { const h = rosterHay(m); return words.every((w) => h.includes(w)); }) : people;
    if (!people.length) return '<div class="empty rs-empty"><b>' + (c.membersHidden ? 'Members are private to this crew' : 'No members yet') + '</b><span class="xs muted">' + (c.membersHidden ? 'Join ' + esc(c.name) + ' to see who’s in it, or ask the crew lead for the roster.' : 'Share the crew’s join link or QR poster to bring people in.') + '</span>'
      + (!c.isMember && meId() ? '<button class="btn small gold" type="button" data-action="crew-join" data-id="' + esc(c.id) + '">' + icon('i-plus') + ' Join crew</button>' : '') + '</div>';
    const note = fromPosts ? '<p class="xs muted rs-note">' + icon('i-lock') + ' Crew members are private to the crew, so this shows the people who posted to ' + esc(c.name) + '.</p>' : '';
    if (!shown.length) return note + '<div class="empty rs-empty"><b>No one matches “' + esc(RS.q) + '”</b><span class="xs muted">Try a name, trade, town or tool.</span></div>';
    return note + '<p class="xs muted rs-count" id="rs-count" role="status">' + (q ? shown.length + ' of ' + people.length : shown.length) + (people.length === 1 ? ' person' : ' people') + '</p><div class="rs-grid">' + shown.map((m) => rosterCard(m, c)).join('') + '</div>';
  }
  function rosterRefresh() { const b = document.getElementById('rs-body'); if (b && S.crewPage) b.innerHTML = rosterList(S.crewPage); }
  function viewRoster(c) {
    const { people } = rosterPeople(c), locked = crewPostsLocked(c, !!(meId() && c.created_by === meId()));
    const posts = locked ? null : (S.crewPosts || []).length;
    const stat = (n, l) => '<div class="rs-st"><b>' + n + '</b><span class="xs muted">' + l + '</span></div>';
    return '<div class="rs" id="rs">'
      + '<a class="uc-back rs-back" href="' + crewHref(c) + '">' + icon('i-back') + '<span>' + esc(c.name) + '</span></a>'
      + '<section class="card crew-hero rs-hero" style="--cc:' + crewColor(c) + '"><div class="xs rs-k">For employers · Crew roster</div>'
      + '<div class="row" style="gap:14px;align-items:flex-start;margin-top:8px">' + crewIcon(c, 'lg') + '<div class="grow" style="min-width:0"><h2 class="rs-h">' + esc(c.name) + '</h2>'
      + '<div class="xs muted" style="margin-top:2px">' + crewKind(c) + (c.region ? ' · ' + esc(c.region) : '') + '</div>'
      + (c.description ? '<p class="sm crew-tagline" style="margin:8px 0 0">' + esc(c.description) + '</p>' : '') + '</div></div>'
      + '<div class="rs-sts">' + stat(c.memberCount ?? people.length, (c.memberCount ?? people.length) === 1 ? 'member' : 'members') + (posts == null ? '' : stat(posts, posts === 1 ? 'crew post' : 'crew posts')) + stat(people.filter((m) => m.badge?.verified).length, 'verified') + '</div>'
      + '<div class="row wrap" style="gap:8px;margin-top:12px"><button class="btn small gold" type="button" data-action="copy" data-text="' + esc(tsRosterUrl(c)) + '">' + icon('i-link') + ' Copy link</button>'
      + (navigator.share ? '<button class="btn small" type="button" data-action="share-crew" data-url="' + esc(tsRosterUrl(c)) + '" data-title="' + esc(c.name + ' roster') + '">Share…</button>' : '')
      + '<a class="btn small ghost" href="' + crewHref(c) + '">Crew page</a></div>'
      + '<p class="xs muted" style="margin:10px 0 0">Every card opens that person’s Passport: their proof of work, tools and verified credentials.</p></section>'
      + (people.length > 1 ? '<div class="sbar rs-sbar"><span class="sbar-ic">' + icon('i-search') + '</span><label for="rs-q" class="sr-only">Find a member</label><input id="rs-q" type="search" class="input" value="' + esc(RS.q) + '" placeholder="Name, trade, town or tool" autocomplete="off" maxlength="60"></div>' : '')
      + '<div id="rs-body">' + rosterList(c) + '</div></div>';
  }
  document.addEventListener('input', (e) => { if (e.target?.id !== 'rs-q') return; RS.q = e.target.value; rosterRefresh(); });
  { const lr = loadRoute; loadRoute = async () => { await lr(); if (S.route !== 'crews' || !S.crewPage) return;
    if (RS.crew !== S.crewPage.id) { RS.crew = S.crewPage.id; RS.q = ''; }
    if (isRoster()) loadRosterStats(S.crewPage).catch((e) => console.warn('roster', e)); }; }

  // ---- crew page buttons ----
  { const vc = viewCrewPage; viewCrewPage = () => {
    const c = S.crewPage;
    if (c && isRoster() && S.params[1] !== 'edit') return viewRoster(c);
    let h = vc(); if (!c || S.params[0] === 'new' || S.params[1] === 'edit') return h;
    const own = !!(meId() && c.created_by === meId()), member = !!(c.isMember || own);
    const extra = (member ? '<button class="btn small ghost" type="button" data-action="ts-poster">' + icon('i-print') + ' QR poster</button>' : '')
      + '<a class="btn small ghost" href="' + tsRosterHash(c) + '">' + icon('i-passport') + ' Roster</a>'
      + '<button class="btn small ghost" type="button" data-action="copy" data-text="' + esc(tsRosterUrl(c)) + '">' + icon('i-link') + ' Copy employer link</button>';
    const anchor = 'data-action="copy" data-text="' + esc(crewInvite(c)) + '">' + icon('i-link') + ' Copy invite</button>';
    const i = h.indexOf(anchor); if (i < 0) return h;
    return h.slice(0, i + anchor.length) + extra + h.slice(i + anchor.length);
  }; VIEWS.crews = viewCrewPage; }

  // ---- 4) starter checklist ----
  const ST = { posts: {}, busy: false };
  const stKey = () => 'kallus.starter.' + meId();
  async function loadMyPosts() { const id = meId(); if (!id || ST.busy) return; ST.busy = true; try { const l = await KallusAPI.listUserPosts(id, id); ST.posts[id] = (l || []).filter((p) => !p.hidden).length; } catch {} ST.busy = false;
    if (S.route === 'passport') { const el = document.getElementById('ts-start'); const html = starterHtml(); if (el && !html) el.remove(); else if (el && html) el.outerHTML = html; else if (!el && html) { const v = document.querySelector('#view .ppx-hero'); if (v) v.insertAdjacentHTML('beforebegin', html); } } }
  function starterHtml() {
    if (!S.me || !meId() || isEmployer() || !S.pp) return '';
    let dis = false; try { dis = !!localStorage.getItem(stKey()); } catch {}
    if (dis) return '';
    const posts = Math.max(ST.posts[meId()] ?? 0, (S.pp.work || []).length, Number(S.me.stats?.workEntriesWithPhotos || 0));
    const tl = S.tl && S.tl.uid === meId() ? (S.tl.items || []).length : null;
    const crews = (S.me.crews || []).length;
    const s1 = posts >= 3, s2 = tl != null && tl >= 1, s3 = crews >= 1;
    if (s1 && s2 && s3) return '';
    const done = [s1, s2, s3].filter(Boolean).length;
    const step = (ok, n, title, sub, act) => '<li class="ts-step' + (ok ? ' done' : '') + '"><span class="ts-ck" aria-hidden="true">' + (ok ? '✓' : n) + '</span><div class="grow" style="min-width:0"><b class="sm">' + title + '</b><div class="xs muted">' + sub + '</div></div>' + (ok ? '<span class="xs ts-ok">Done</span>' : act) + '</li>';
    return '<section class="card ts-start" id="ts-start" aria-labelledby="ts-start-h"><div class="row between" style="gap:8px"><div class="grow" style="min-width:0"><div class="xs ts-k">Starter checklist · ' + done + '/3</div><h3 id="ts-start-h" class="ts-h">Get contractor-ready</h3></div>'
      + '<button class="iconbtn" type="button" data-action="ts-start-x" aria-label="Dismiss starter checklist">' + icon('i-x') + '</button></div>'
      + '<div class="ts-bar" aria-hidden="true"><span style="width:' + Math.round(done / 3 * 100) + '%"></span></div>'
      + '<ol class="ts-steps">'
      + step(s1, 1, 'Post 3 shop or jobsite builds', Math.min(posts, 3) + '/3 posted · photos of your work are your proof', '<a class="btn small gold" href="#/compose">Post</a>')
      + step(s2, 2, 'Add your starter tools', tl == null ? 'Show contractors what you run' : tl + ' added · show contractors what you run', '<button class="btn small gold" type="button" data-action="tl-add">Add</button>')
      + step(s3, 3, 'Join a crew & share your Passport', 'Crews get your work seen by classmates and contractors', '<a class="btn small gold" href="#/crews">Find a crew</a>')
      + '</ol></section>';
  }
  { const v = VIEWS.passport; VIEWS.passport = () => { const h = v(); const s = starterHtml(); return s ? s + h : h; }; }
  { const lr = loadRoute; loadRoute = async () => { await lr(); if (S.route === 'passport' && meId() && !isEmployer()) loadMyPosts(); }; }
  Object.assign(ACTIONS, { 'ts-start-x': () => { try { localStorage.setItem(stKey(), '1'); } catch {} document.getElementById('ts-start')?.remove(); } });

  // after each render: join hint on the crew page
  { const rd = render; render = function () { const r = rd.apply(this, arguments); try { crewJoinHint(); } catch (e) { console.warn(e); } return r; }; }
  window.__ts82 = { drawPoster, tsJoinUrl, tsRosterUrl, joinGet };
}

// v83: Trade School suite, Drop 2 (migration 049: school cohort crews + instructor endorsements).
// 1) Verified trade school cohorts: school badge (school, program, term / grad year, verified check) on the crew header, the Crews
//    directory, the QR poster subtitle (patched in drawPoster) and the employer roster.
// 2) Full public cohort rosters: get_cohort_roster() returns every cohort member for school cohorts with the public roster on, so
//    employers outside the crew see the whole class. Regular crews keep migration 044 privacy (the RPC returns no members to outsiders).
// 3) Instructor endorsements: the cohort owner, its designated instructor or a Kallus admin endorses a student (skill / competency /
//    module, note, optional hours and level) and can revoke. Shown on the student's Passport and on the cohort roster.
// 4) Cohort settings sheet for the crew owner / Kallus admin: school cohort toggle, school, program, term, instructor label, public roster.
{
  const A = () => KallusAPI.adapter;
  const sb = () => A()?.sb || null;
  const isSchool = (c) => !!(c && (c.is_school_cohort || c.crew_type === 'school_cohort'));
  const fld = (c, k) => String((c && c[k]) || '').trim();
  const uid = () => { try { return crypto.randomUUID(); } catch { return 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); } };
  const rosterRoute = () => S.route === 'crews' && !!S.params[0] && S.params[0] !== 'new' && (S.params[1] === 'roster' || (() => { try { return new URLSearchParams(location.search).get('view') === 'roster'; } catch { return false; } })());
  const TS = { roster: {}, stats: {}, pend: {}, q: {}, busy: false, pass: {}, passBusy: {}, draft: null };
  const isMock = () => !sb();

  // ---- data access (live: Supabase RPCs from migration 049; demo: the local demo db) ----
  const mockCrew = (key) => A().db.crews.find((x) => x.id === key || x.slug === key) || null;
  const mockEnds = () => (A().db.instructorEndorsements ||= []);
  const mockCanEndorse = (c, me) => !!me && isSchool(c) && (c.created_by ? c.created_by === me || c.instructor_id === me : A().db.crewMembers.some((m) => m.crewId === c.id && m.userId === me));
  const liteOf = (p) => { if (!p) return null; if (p.display_name !== undefined) return { ...Row.lite(p), region: p.region || '' }; return p; };
  const endOut = (e, c) => ({ id: e.id, label: e.label || 'Instructor endorsed', skill: e.skill || '', note: e.note || '', hours: e.hours ?? null, level: e.level || '', created_at: e.created_at,
    instructor_name: e.instructor_name || fld(c, 'instructor_name') || A()._lite?.(e.instructor_id)?.displayName || '' });

  async function cohortRoster(key) {
    if (isMock()) return A()._io(() => {
      const c = mockCrew(key); if (!c) return null; const me = meId();
      const ms = A().db.crewMembers.filter((m) => m.crewId === c.id);
      const member = !!me && (c.created_by === me || ms.some((m) => m.userId === me));
      const full = member || (isSchool(c) && c.public_roster !== false);
      const members = full ? ms.map((m) => ({ profile: A()._lite(m.userId), joined_at: m.joined_at || null, is_owner: m.userId === c.created_by, is_instructor: !!c.instructor_id && m.userId === c.instructor_id,
        endorsements: mockEnds().filter((e) => e.crew_id === c.id && e.student_id === m.userId && !e.revoked_at).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map((e) => endOut(e, c)) })).filter((m) => m.profile) : [];
      members.sort((a, b) => (b.is_owner - a.is_owner) || String(a.profile.displayName).localeCompare(String(b.profile.displayName)));
      return { crew: { id: c.id, slug: c.slug, name: c.name, crew_type: c.crew_type || c.kind, is_school_cohort: isSchool(c), school_name: c.school_name || null, program: c.program || null, cohort_term: c.cohort_term || null,
        instructor_name: c.instructor_name || null, school_verified: !!c.school_verified, public_roster: c.public_roster !== false }, full, is_member: member, can_endorse: mockCanEndorse(c, me), members };
    });
    const { data, error } = await sb().rpc('get_cohort_roster', { p_key: String(key) }); if (error) throw error; return data;
  }
  async function passportEnds(student) {
    if (isMock()) return A()._io(() => mockEnds().filter((e) => e.student_id === student && !e.revoked_at).map((e) => { const c = A().db.crews.find((x) => x.id === e.crew_id) || {}; const me = meId();
      return { ...endOut(e, c), crew_id: c.id, crew_slug: c.slug, crew_name: c.name, school_name: c.school_name || null, program: c.program || null, cohort_term: c.cohort_term || null, school_verified: !!c.school_verified,
        instructor: A()._lite(e.instructor_id), can_revoke: !!me && (e.instructor_id === me || mockCanEndorse(c, me)) }; }).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))));
    const { data, error } = await sb().rpc('get_passport_endorsements', { p_student: student }); if (error) throw error; return data || [];
  }
  async function setSchool(c, f) {
    if (isMock()) return A()._io(() => {
      const x = A().db.crews.find((y) => y.id === c.id); if (!x) throw new Error('Crew not found'); const me = meId();
      if (!(x.created_by ? (x.created_by === me || A()._leadsCrew?.(x.id, me)) : A().db.crewMembers.some((m) => m.crewId === x.id && m.userId === me))) throw new Error('Only the crew owner or a crew leader can change this');
      const on = !!f.on; if (on && !String(f.school || '').trim()) throw new Error('Add the school name');
      const cl = (v, n) => String(v || '').trim().replace(/\s+/g, ' ').slice(0, n) || null;
      Object.assign(x, { crew_type: on ? 'school_cohort' : (x.kind === 'passion' ? 'passion' : 'trade'), is_school_cohort: on, school_name: on ? cl(f.school, 120) : null, program: on ? cl(f.program, 80) : null,
        cohort_term: on ? cl(f.term, 40) : null, instructor_name: on ? cl(f.instructor, 80) : null, instructor_id: on ? (f.instructorId || null) : null, public_roster: on ? f.publicRoster !== false : true, school_verified: on ? !!x.school_verified : false });
      return { ...x };
    });
    const { data, error } = await sb().rpc('set_crew_school', { p_crew: c.id, p_school_cohort: !!f.on, p_school_name: f.school || null, p_program: f.program || null, p_cohort_term: f.term || null,
      p_instructor_name: f.instructor || null, p_instructor: f.instructorId || null, p_public_roster: f.publicRoster !== false });
    if (error) throw error; return data;
  }
  async function setVerified(c, v) {
    if (isMock()) return A()._io(() => { const x = A().db.crews.find((y) => y.id === c.id); if (x) x.school_verified = !!v && isSchool(x); return !!v; });
    const { data, error } = await sb().rpc('set_school_verified', { p_crew: c.id, p_verified: !!v }); if (error) throw error; return data;
  }
  async function endorse(c, student, f) {
    if (isMock()) return A()._io(() => {
      const x = A().db.crews.find((y) => y.id === c.id); const me = meId();
      if (!mockCanEndorse(x, me)) throw new Error('Only the instructor or crew lead of a school cohort can endorse students');
      if (student === me) throw new Error('You can’t endorse yourself');
      const skill = String(f.skill || '').trim().replace(/\s+/g, ' ').slice(0, 80); if (!skill) throw new Error('Add the skill, competency or module');
      if (!A().db.crewMembers.some((m) => m.crewId === x.id && m.userId === student)) throw new Error('That person isn’t in this cohort');
      const hours = f.hours === '' || f.hours == null ? null : Number(f.hours); if (hours != null && !(hours >= 0 && hours <= 20000)) throw new Error('Hours must be between 0 and 20,000');
      const L = mockEnds(); const ex = L.find((e) => !e.revoked_at && e.student_id === student && e.instructor_id === me && e.crew_id === x.id && String(e.skill).toLowerCase() === skill.toLowerCase());
      const vals = { skill, note: String(f.note || '').trim().slice(0, 280) || null, hours, level: String(f.level || '').trim().slice(0, 40) || null };
      if (ex) { Object.assign(ex, vals); return ex; }
      const e = { id: uid(), student_id: student, instructor_id: me, crew_id: x.id, label: 'Instructor endorsed', ...vals, created_at: new Date().toISOString(), revoked_at: null }; L.push(e); return e;
    });
    const hours = f.hours === '' || f.hours == null ? null : Number(f.hours);
    const { data, error } = await sb().rpc('endorse_student', { p_crew: c.id, p_student: student, p_skill: f.skill, p_note: f.note || null, p_hours: hours, p_level: f.level || null });
    if (error) throw error; return data;
  }
  async function revokeEnd(id) {
    if (isMock()) return A()._io(() => { const e = mockEnds().find((x) => x.id === id && !x.revoked_at); if (!e) return false; const c = A().db.crews.find((y) => y.id === e.crew_id) || {}; const me = meId();
      if (!(e.instructor_id === me || mockCanEndorse(c, me))) throw new Error('Only the instructor or the crew lead can remove this endorsement'); e.revoked_at = new Date().toISOString(); return true; });
    const { data, error } = await sb().rpc('revoke_endorsement', { p_id: id }); if (error) throw error; return data;
  }

  // ---- school badge ----
  const grad = '<svg class="tsc-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 1.5 8.2 12 13.4l8.5-4.2v5.6h2V8.2L12 3Z"/><path d="M5.5 11.3v4.3c0 1.8 2.9 3.4 6.5 3.4s6.5-1.6 6.5-3.4v-4.3L12 14.8l-6.5-3.5Z"/></svg>';
  const vcheck = '<svg class="tsc-v" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11"/><path d="m6.8 12.4 3.3 3.3 7-7.2" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function schoolBadge(c, size) {
    if (!isSchool(c)) return '';
    const school = fld(c, 'school_name') || 'Trade school';
    const meta = [fld(c, 'program'), fld(c, 'cohort_term')].filter(Boolean).join(' · ');
    const ver = !!c.school_verified;
    return '<div class="tsc-badge' + (size === 'sm' ? ' sm' : '') + (ver ? ' ver' : '') + '" data-tsc-crew="' + esc(c.id || '') + '">' + grad
      + '<span class="tsc-t"><span class="tsc-k">Trade school cohort' + (ver ? ' · Verified' : '') + '</span><span class="tsc-s">' + esc(school) + (meta ? '<span class="tsc-m"> · ' + esc(meta) + '</span>' : '') + '</span></span>'
      + (ver ? '<span class="tsc-seal" title="Verified by Kallus" aria-label="Verified school cohort">' + vcheck + '</span>' : '') + '</div>';
  }
  const canManage = (c) => !!c && !!meId() && ((c.created_by && c.created_by === meId()) || leadsCrew(c.id) || !!c.isLeader || !!S.isAdmin || (isMock() && !c.created_by && !!c.isMember));   // demo crews have no owner: any member may try the cohort tools

  // crew header: badge under the crew meta line + "Cohort settings" for the owner / Kallus admin
  function decorateCrew() {
    const c = S.crewPage; if (!c || S.route !== 'crews' || rosterRoute() || S.params[1] === 'edit') return;
    const hero = document.querySelector('#view .crew-hero'); if (!hero || hero.classList.contains('rs-hero')) return;
    hero.querySelectorAll('.tsc-badge, .tsc-manage').forEach((n) => n.remove());
    const h2 = hero.querySelector('h2');
    if (isSchool(c) && h2) { const meta = h2.nextElementSibling; (meta || h2).insertAdjacentHTML('afterend', schoolBadge(c)); }
    if (canManage(c) && (!c.is_system || (isMock() && !c.created_by))) {
      const row = hero.querySelector('.row.wrap');
      if (row) row.insertAdjacentHTML('beforeend', '<button class="btn small ghost tsc-manage" type="button" data-action="tsc-settings">' + grad + ' ' + (isSchool(c) ? 'Cohort settings' : 'Make it a school cohort') + '</button>');
    }
  }
  // Crews directory rows
  function decorateDir() {
    if (S.route !== 'crews' || S.params[0]) return;
    document.querySelectorAll('#cl .cl-row').forEach((row) => {
      const a = row.querySelector('a.cl-l'); if (!a) return; const href = a.getAttribute('href') || ''; const key = decodeURIComponent(href.replace(/^#\/crews\//, ''));
      const c = (S.crews || []).find((x) => x.slug === key || x.id === key); const old = row.querySelector('.tsc-badge');
      if (!c || !isSchool(c)) { old?.remove(); return; }
      if (old) return; a.insertAdjacentHTML('beforeend', schoolBadge(c, 'sm'));
    });
  }

  // ---- cohort roster ----
  const rKey = (c) => c.id;
  async function loadRoster(c, force) {
    const k = rKey(c); if (!force && (TS.roster[k] || TS.pend[k])) return TS.pend[k];
    TS.pend[k] = cohortRoster(c.slug || c.id).then((d) => { TS.roster[k] = d || { full: false, members: [] }; return d; }).catch((e) => { console.warn('cohort roster', e?.message || e); TS.roster[k] = TS.roster[k] || { full: false, members: [], failed: true }; })
      .finally(() => { delete TS.pend[k]; });
    const d = await TS.pend[k];
    if (d?.full) loadStats(c, d).catch(() => {});
    return d;
  }
  async function loadStats(c, d) {
    await Promise.all((d.members || []).slice(0, 80).map(async (m) => {
      const id = m.profile?.id; if (!id || TS.stats[id]?.done) return;
      const [posts, tools] = await Promise.all([KallusAPI.listUserPosts(id, meId()).catch(() => null), A()?.tlList ? A().tlList(id, meId()).catch(() => null) : Promise.resolve(null)]);
      const list = (posts || []).filter((p) => !p.hidden);
      TS.stats[id] = { done: true, posts: posts ? list.length : null, tools: tools ? (tools.items || []).filter((t) => t.visible !== false || tools.own).length : null,
        thumbs: list.filter((p) => p.photos?.[0]).slice(0, 4).map((p) => ({ id: p.id, photo: p.photos[0] })), hay: list.map((p) => [p.body, (p.tags || []).join(' ')].join(' ')).join(' ') + ' ' + (tools?.items || []).map((t) => [t.brand, t.model, t.type].join(' ')).join(' ') };
    }));
    if (rosterRoute() && S.crewPage?.id === c.id) refreshRoster();
  }
  const fmtHours = (h) => { const n = Number(h); return Number.isFinite(n) ? (Math.round(n * 10) / 10).toLocaleString('en-US') + ' hr' + (n === 1 ? '' : 's') : ''; };
  function endChip(e, canRevoke) {
    const bits = [e.level, e.hours != null ? fmtHours(e.hours) : ''].filter(Boolean).join(' · ');
    return '<div class="tsc-end" data-tsc-end="' + esc(e.id) + '"><span class="tsc-end-ic">' + icon('i-seal') + '</span><div class="grow" style="min-width:0"><div class="tsc-end-k">Instructor endorsement</div>'
      + '<div class="tsc-end-s">' + esc(e.skill || e.label || 'Instructor endorsed') + (bits ? ' <span class="tsc-end-l">· ' + esc(bits) + '</span>' : '') + '</div>'
      + (e.note ? '<div class="xs tsc-end-n">“' + esc(e.note) + '”</div>' : '') + '</div>'
      + (canRevoke ? '<button class="btn small ghost tsc-rev" type="button" data-action="tsc-revoke" data-id="' + esc(e.id) + '" aria-label="Revoke endorsement: ' + esc(e.skill || '') + '">Revoke</button>' : '') + '</div>';
  }
  const thumbHtml = (t) => '<a class="rs-th" href="#/post/' + esc(t.id) + '" aria-label="Open work post">' + photoHtml(t.photo, false) + '</a>';
  function cohortCard(m, c, d) {
    const p = liteOf(m.profile) || {}, s = TS.stats[p.id] || {};
    const role = [p.title || tradeLabel(p.trade) || '', [p.city, p.region].filter(Boolean).join(', ')].filter(Boolean).join(' · ') || (isSchool(c) ? 'Student' : 'Member');
    const counts = [s.posts == null ? '' : s.posts + ' Proof post' + (s.posts === 1 ? '' : 's'), s.tools ? s.tools + ' tool' + (s.tools === 1 ? '' : 's') : ''].filter(Boolean).join(' · ');
    const ends = m.endorsements || [];
    const canE = !!d.can_endorse && p.id !== meId();
    return '<article class="card rs-card tsc-card" data-rs-id="' + esc(p.id) + '"><div class="row rs-top" style="gap:12px;align-items:flex-start">' + av(p, 'md')
      + '<div class="grow" style="min-width:0"><a class="rs-name" href="#/u/' + esc(p.id) + '"><b>' + esc(p.displayName || 'Member') + '</b>' + seal(p.badge?.verified) + '</a>'
      + (m.is_owner ? ' <span class="pill rs-owner">' + (isSchool(c) ? 'Cohort lead' : 'Crew lead') + '</span>' : '') + (m.is_instructor && !m.is_owner ? ' <span class="pill rs-owner">Instructor</span>' : '') + (!m.is_owner && S.crewPage && S.crewPage.id === c.id && (S.crewPage.leaderIds || []).includes(m.profile?.id) ? ' <span class="pill rs-owner cr-leader">Leader</span>' : '')
      + '<div class="xs muted rs-role ell">' + esc(role) + '</div>' + (counts ? '<div class="xs rs-counts">' + esc(counts) + '</div>' : '<div class="xs muted rs-counts">Building their Passport</div>') + '</div></div>'
      + (ends.length ? '<div class="tsc-ends">' + ends.map((e) => endChip(e, !!d.can_endorse)).join('') + '</div>' : '')
      + (s.thumbs?.length ? '<div class="rs-ths">' + s.thumbs.map(thumbHtml).join('') + '</div>' : '')
      + '<div class="row rs-act" style="gap:8px"><a class="btn small gold grow" href="#/u/' + esc(p.id) + '">' + icon('i-passport') + ' View Passport</a>' + (p.id !== meId() ? messageBtn(p) : '')
      + (canE ? '<button class="btn small tsc-endorse" type="button" data-action="tsc-endorse" data-id="' + esc(p.id) + '">' + icon('i-seal') + ' Endorse</button>' : '') + '</div></article>';
  }
  const hay = (m) => { const p = liteOf(m.profile) || {}; return [p.displayName, p.handle, p.title, tradeLabel(p.trade), p.trade, p.city, p.region, TS.stats[p.id]?.hay, (m.endorsements || []).map((e) => [e.skill, e.note, e.level].join(' ')).join(' ')].map((x) => String(x || '').toLowerCase()).join(' '); };
  function cohortList(c, d) {
    const people = d.members || [], q = String(TS.q[c.id] || '').trim().toLowerCase(), words = q.split(/\s+/).filter(Boolean);
    const shown = words.length ? people.filter((m) => { const h = hay(m); return words.every((w) => h.includes(w)); }) : people;
    const school = isSchool(c);
    if (!people.length) return '<div class="empty rs-empty"><b>No ' + (school ? 'students' : 'members') + ' yet</b><span class="xs muted">Share the crew’s join link or QR poster to bring people in.</span></div>';
    if (!shown.length) return '<div class="empty rs-empty"><b>No one matches “' + esc(TS.q[c.id]) + '”</b><span class="xs muted">Try a name, trade, town, skill or tool.</span></div>';
    return '<p class="xs muted rs-count" id="rs-count" role="status">' + (q ? shown.length + ' of ' + people.length : shown.length) + (school ? (people.length === 1 ? ' student' : ' students') : (people.length === 1 ? ' person' : ' people')) + '</p><div class="rs-grid">' + shown.map((m) => cohortCard(m, c, d)).join('') + '</div>';
  }
  function refreshRoster() { const b = document.getElementById('tsc-rs-body'); const c = S.crewPage; if (b && c && TS.roster[c.id]) b.innerHTML = cohortList(c, TS.roster[c.id]); }
  const useCohortView = (c) => { const d = c && TS.roster[c.id]; return !!d && !!d.full && (isSchool(c) || !!d.can_endorse); };
  function viewCohortRoster(c) {
    const d = TS.roster[c.id], people = d.members || [], school = isSchool(c);
    const stat = (n, l) => '<div class="rs-st"><b>' + n + '</b><span class="xs muted">' + l + '</span></div>';
    const endorsed = people.filter((m) => (m.endorsements || []).length).length;
    const url = CONFIG.publicBase + '/#/crews/' + encodeURIComponent(c.slug || c.id) + '/roster';
    const q = TS.q[c.id] || '';
    return '<div class="rs tsc-rs" id="rs" data-tsc-cohort="' + (school ? '1' : '0') + '">'
      + '<a class="uc-back rs-back" href="' + crewHref(c) + '">' + icon('i-back') + '<span>' + esc(c.name) + '</span></a>'
      + '<section class="card crew-hero rs-hero" style="--cc:' + crewColor(c) + '"><div class="xs rs-k">For employers · ' + (school ? 'Cohort roster' : 'Crew roster') + '</div>'
      + '<div class="row" style="gap:14px;align-items:flex-start;margin-top:8px">' + crewIcon(c, 'lg') + '<div class="grow" style="min-width:0"><h2 class="rs-h">' + esc(c.name) + '</h2>'
      + '<div class="xs muted" style="margin-top:2px">' + crewKind(c) + (c.region ? ' · ' + esc(c.region) : '') + '</div>'
      + (school ? schoolBadge(c) : '')
      + (school && fld(c, 'instructor_name') ? '<div class="xs tsc-instr">Instructor: <b>' + esc(c.instructor_name) + '</b></div>' : '')
      + (c.description ? '<p class="sm crew-tagline" style="margin:8px 0 0">' + esc(c.description) + '</p>' : '') + '</div></div>'
      + '<div class="rs-sts' + (school ? ' four' : '') + '">' + stat(people.length, school ? (people.length === 1 ? 'student' : 'students') : (people.length === 1 ? 'member' : 'members')) + stat(people.filter((m) => liteOf(m.profile)?.badge?.verified).length, 'verified')
      + (school ? stat(endorsed, 'endorsed') : stat((S.crewPosts || []).length, (S.crewPosts || []).length === 1 ? 'crew post' : 'crew posts')) + '</div>'
      + '<div class="row wrap" style="gap:8px;margin-top:12px"><button class="btn small gold" type="button" data-action="copy" data-text="' + esc(url) + '">' + icon('i-link') + ' Copy link</button>'
      + (navigator.share ? '<button class="btn small" type="button" data-action="share-crew" data-url="' + esc(url) + '" data-title="' + esc(c.name + ' roster') + '">Share…</button>' : '')
      + (canManage(c) ? '<button class="btn small ghost tsc-manage" type="button" data-action="tsc-settings">' + grad + ' Cohort settings</button>' : '')
      + '<a class="btn small ghost" href="' + crewHref(c) + '">Crew page</a></div>'
      + '<p class="xs muted" style="margin:10px 0 0">' + (school ? 'Full cohort roster' + (d.is_member ? '' : ' shared by the school') + '. Every card opens that student’s Passport: proof of work, tools, verified credentials and instructor endorsements.' : 'Every card opens that person’s Passport: their proof of work, tools and verified credentials.') + '</p>'
      + (d.can_endorse ? '<p class="xs tsc-tip">' + icon('i-seal') + ' You’re an instructor for this cohort. Tap <b>Endorse</b> on a student to add a verified skill to their Passport.</p>' : '') + '</section>'
      + (people.length > 1 ? '<div class="sbar rs-sbar"><span class="sbar-ic">' + icon('i-search') + '</span><label for="tsc-rs-q" class="sr-only">Find a ' + (school ? 'student' : 'member') + '</label><input id="tsc-rs-q" type="search" class="input" value="' + esc(q) + '" placeholder="Name, trade, town, skill or tool" autocomplete="off" maxlength="60"></div>' : '')
      + '<div id="tsc-rs-body">' + cohortList(c, d) + '</div></div>';
  }
  document.addEventListener('input', (e) => { if (e.target?.id !== 'tsc-rs-q' || !S.crewPage) return; TS.q[S.crewPage.id] = e.target.value; refreshRoster(); });

  // ---- sheets ----
  function settingsSheet() {
    const c = S.crewPage; if (!c) return sheetHead('Cohort settings');
    const f = TS.draft && TS.draft.id === c.id ? TS.draft : (TS.draft = { id: c.id, on: isSchool(c), school: fld(c, 'school_name'), program: fld(c, 'program'), term: fld(c, 'cohort_term'), instructor: fld(c, 'instructor_name'), instructorId: c.instructor_id || '', publicRoster: c.public_roster !== false });
    const mem = (c.members || []).filter((m) => m && m.id);
    return sheetHead('School cohort settings') + '<form class="stack tsc-form" data-form="tsc-save" id="tsc-form">'
      + '<label class="card pp-toggle tsc-toggle" for="tsc-on"><span class="grow"><b class="sm">This crew is a trade school cohort</b><span class="xs muted" style="display:block">Shows the school badge and, if you allow it, the full cohort roster to employers.</span></span><span class="switch"><input type="checkbox" id="tsc-on" name="on"' + (f.on ? ' checked' : '') + '><span class="tr"></span></span></label>'
      + '<div class="stack tsc-fields" id="tsc-fields"' + (f.on ? '' : ' hidden') + '>'
      + '<div class="field"><label for="tsc-school">School name</label><input id="tsc-school" name="school" class="input" maxlength="120" value="' + esc(f.school) + '" placeholder="Gallatin College" autocomplete="organization"></div>'
      + '<div class="field"><label for="tsc-program">Program / trade</label><input id="tsc-program" name="program" class="input" maxlength="80" value="' + esc(f.program) + '" placeholder="Welding Technology"></div>'
      + '<div class="field"><label for="tsc-term">Cohort term / grad year</label><input id="tsc-term" name="term" class="input" maxlength="40" value="' + esc(f.term) + '" placeholder="Class of 2027"></div>'
      + '<div class="field"><label for="tsc-instr">Instructor name (shown publicly)</label><input id="tsc-instr" name="instructor" class="input" maxlength="80" value="' + esc(f.instructor) + '" placeholder="Instructor J. Ramirez"></div>'
      + (mem.length && isMock() === false ? '<div class="field"><label for="tsc-instr-id">Instructor account (can endorse students)</label><select id="tsc-instr-id" name="instructorId" class="input"><option value="">Me (crew lead)</option>' + mem.filter((m) => m.id !== c.created_by).map((m) => '<option value="' + esc(m.id) + '"' + (f.instructorId === m.id ? ' selected' : '') + '>' + esc(m.displayName || 'Member') + '</option>').join('') + '</select></div>' : '')
      + '<label class="card pp-toggle" for="tsc-pub"><span class="grow"><b class="sm">Public cohort roster</b><span class="xs muted" style="display:block">Employers with the roster link see every student in the cohort, not just those who posted.</span></span><span class="switch"><input type="checkbox" id="tsc-pub" name="publicRoster"' + (f.publicRoster ? ' checked' : '') + '><span class="tr"></span></span></label>'
      + (S.isAdmin ? '<label class="card pp-toggle tsc-adm" for="tsc-ver"><span class="grow"><b class="sm">Verified school (Kallus admin)</b><span class="xs muted" style="display:block">Adds the verified check to the school badge.</span></span><span class="switch"><input type="checkbox" id="tsc-ver" name="verified"' + (c.school_verified ? ' checked' : '') + '><span class="tr"></span></span></label>' : '')
      + '</div>'
      + '<p class="xs tsc-err" id="tsc-err" role="alert" hidden></p>'
      + '<button class="btn gold block" type="submit">Save cohort settings</button><button class="btn ghost block" type="button" data-action="close-sheet">Cancel</button></form>';
  }
  function endorseSheet(sh) {
    const c = S.crewPage; const m = c && (TS.roster[c.id]?.members || []).find((x) => x.profile?.id === sh.id); const p = m ? liteOf(m.profile) : ((c?.members || []).find((x) => x.id === sh.id) || { id: sh.id });
    const f = TS.draft && TS.draft.sid === sh.id ? TS.draft : {};
    return sheetHead('Endorse ' + esc(p.displayName || 'student')) + '<form class="stack tsc-form" data-form="tsc-endorse-save" data-id="' + esc(sh.id) + '">'
      + '<div class="row" style="gap:10px">' + av(p, 'sm') + '<div class="grow" style="min-width:0"><b class="sm" style="color:var(--ink)">' + esc(p.displayName || 'Student') + '</b><div class="xs muted ell">' + esc(fld(c, 'school_name') || c?.name || '') + (fld(c, 'cohort_term') ? ' · ' + esc(c.cohort_term) : '') + '</div></div></div>'
      + '<div class="field"><label for="tsc-skill">Skill, competency or module</label><input id="tsc-skill" name="skill" class="input" maxlength="80" required value="' + esc(f.skill || '') + '" placeholder="SMAW 3G plate weld"></div>'
      + '<div class="field"><label for="tsc-note">Endorsement note <span class="muted">(optional)</span></label><textarea id="tsc-note" name="note" class="input" maxlength="280" rows="3" placeholder="Passed the bend test first time. Clean, consistent beads.">' + esc(f.note || '') + '</textarea></div>'
      + '<div class="row" style="gap:10px;align-items:flex-start"><div class="field grow"><label for="tsc-hours">Hours <span class="muted">(optional)</span></label><input id="tsc-hours" name="hours" class="input" type="number" inputmode="decimal" min="0" max="20000" step="0.5" value="' + esc(f.hours ?? '') + '" placeholder="120"></div>'
      + '<div class="field grow"><label for="tsc-level">Level / grade <span class="muted">(optional)</span></label><input id="tsc-level" name="level" class="input" maxlength="40" value="' + esc(f.level || '') + '" placeholder="Proficient"></div></div>'
      + '<p class="xs muted" style="margin:0">' + icon('i-seal') + ' Shows as a verified Instructor Endorsement on ' + esc((p.displayName || 'the student').split(' ')[0]) + '’s Passport and on the cohort roster.</p>'
      + '<p class="xs tsc-err" id="tsc-err" role="alert" hidden></p>'
      + '<button class="btn gold block" type="submit">' + icon('i-seal') + ' Add endorsement</button><button class="btn ghost block" type="button" data-action="close-sheet">Cancel</button></form>';
  }
  const showErr = (msg) => { const e = document.getElementById('tsc-err'); if (e) { e.textContent = msg; e.hidden = false; } else toast(msg, true); };

  // members sheet: Endorse buttons for instructors
  function decorateMembers() {
    const c = S.crewPage; if (!c || S.sheet?.key !== 'crew-members') return;
    const d = TS.roster[c.id]; if (!d || !d.can_endorse) return;
    document.querySelectorAll('#sheet .row').forEach((row) => {
      if (row.querySelector('.tsc-endorse')) return;
      const a = row.querySelector('a[href^="#/messages/to/"], [data-id]'); const id = a ? (a.dataset.id || decodeURIComponent(a.getAttribute('href').slice('#/messages/to/'.length))) : null; if (!id) return;
      const m = (d.members || []).find((x) => x.profile?.id === id); if (!m || id === meId()) return;
      const n = (m.endorsements || []).length;
      row.insertAdjacentHTML('beforeend', '<button class="btn small tsc-endorse" type="button" data-action="tsc-endorse" data-id="' + esc(id) + '">' + (n ? 'Endorsed · ' + n : 'Endorse') + '</button>');
    });
  }

  // ---- Passport endorsements ----
  function passSection(student) {
    const list = TS.pass[student]; if (!list || !list.length) return '';
    const card = (e) => { const bits = [e.level, e.hours != null ? fmtHours(e.hours) : ''].filter(Boolean).join(' · ');
      const school = [e.school_name || e.crew_name, e.program, e.cohort_term].filter(Boolean).join(' · ');
      return '<article class="tsc-pcard" data-tsc-end="' + esc(e.id) + '"><div class="tsc-pc-top"><span class="tsc-pc-seal">' + icon('i-seal') + '</span><div class="grow" style="min-width:0"><div class="tsc-end-k">Instructor Endorsement' + (e.school_verified ? ' · Verified school' : '') + '</div>'
        + '<div class="tsc-pc-s">' + esc(e.skill || e.label || 'Instructor endorsed') + '</div>' + (bits ? '<div class="xs tsc-end-l">' + esc(bits) + '</div>' : '') + '</div>'
        + (e.can_revoke ? '<button class="btn small ghost tsc-rev" type="button" data-action="tsc-revoke" data-id="' + esc(e.id) + '">Revoke</button>' : '') + '</div>'
        + (e.note ? '<p class="sm tsc-pc-n">“' + esc(e.note) + '”</p>' : '')
        + '<div class="xs tsc-pc-f">' + grad + '<span>' + esc(school) + '</span></div>'
        + '<div class="xs muted tsc-pc-by">' + esc(e.instructor_name ? 'Endorsed by ' + e.instructor_name : 'Endorsed by instructor') + (e.instructor?.display_name && e.instructor.display_name !== e.instructor_name ? ' (' + esc(e.instructor.display_name) + ')' : '') + ' · ' + esc(fmtDate(e.created_at)) + (e.crew_slug ? ' · <a href="#/crews/' + esc(e.crew_slug) + '/roster">Cohort roster</a>' : '') + '</div></article>'; };
    return '<section class="card tsc-pass" id="tsc-pass" aria-labelledby="tsc-pass-h"><div class="row between" style="gap:8px"><h3 id="tsc-pass-h" class="tsc-pass-h">' + icon('i-seal') + ' Instructor Endorsements</h3><span class="xs muted">' + list.length + '</span></div>'
      + '<div class="tsc-plist">' + list.map(card).join('') + '</div></section>';
  }
  function placePass(student) {
    const html = passSection(student); const old = document.getElementById('tsc-pass');
    if (!html) { old?.remove(); return; }
    if (old) { if (old.dataset.sig !== html) { old.outerHTML = html; const n = document.getElementById('tsc-pass'); if (n) n.dataset.sig = html; } return; }
    const v = document.getElementById('view'); if (!v) return;
    const anchor = v.querySelector('.ppx-hero, .igp, section.card');
    if (anchor) anchor.insertAdjacentHTML('afterend', html); else v.insertAdjacentHTML('beforeend', html);
    const n = document.getElementById('tsc-pass'); if (n) n.dataset.sig = html;
  }
  const passStudent = () => (S.route === 'passport' && meId() ? meId() : S.route === 'u' && S.params[0] && S.params[1] !== 'connections' && S.user?.id ? S.user.id : null);
  async function loadPass(student, force) {
    if (!student || TS.passBusy[student]) return; if (!force && TS.pass[student]) { placePass(student); return; }
    TS.passBusy[student] = true;
    try { TS.pass[student] = await passportEnds(student); } catch (e) { console.warn('endorsements', e?.message || e); TS.pass[student] = TS.pass[student] || []; }
    TS.passBusy[student] = false;
    if (passStudent() === student) placePass(student);
  }
  async function reloadAll() {
    const c = S.crewPage; if (c) { await loadRoster(c, true); }
    Object.keys(TS.pass).forEach((k) => { TS.pass[k] = null; });
    const s = passStudent(); if (s) await loadPass(s, true);
  }

  // ---- hooks ----
  { const lr = loadRoute; loadRoute = async () => { await lr();
    try {
      if (S.route === 'crews' && S.crewPage) { const c = S.crewPage; if (TS.qCrew !== c.id) TS.qCrew = c.id; await loadRoster(c, true); }
      const s = passStudent(); if (s) loadPass(s, true);
    } catch (e) { console.warn('v83', e); } }; }
  { const vc = VIEWS.crews; VIEWS.crews = () => { const c = S.crewPage; if (c && rosterRoute() && useCohortView(c)) return viewCohortRoster(c); return vc(); }; }
  { const rs = renderSheet; renderSheet = (sh) => { if (sh?.key === 'tsc-settings') return settingsSheet(); if (sh?.key === 'tsc-endorse') return endorseSheet(sh); return rs(sh); }; }
  { const rd = render; render = function () { const r = rd.apply(this, arguments); try { decorateCrew(); decorateDir(); decorateMembers(); const s = passStudent(); if (s) placePass(s); } catch (e) { console.warn('v83 render', e); } return r; }; }
  // keep the settings draft while typing / toggling
  document.addEventListener('input', (e) => { const t = e.target; if (!TS.draft || !t?.closest?.('#tsc-form')) return; const n = t.name; if (n && n in TS.draft) TS.draft[n] = t.type === 'checkbox' ? t.checked : t.value; if (n === 'on') { const f = document.getElementById('tsc-fields'); if (f) f.hidden = !t.checked; } });
  document.addEventListener('change', (e) => { const t = e.target; if (t?.tagName === 'SELECT' && t.closest?.('#tsc-form') && TS.draft) TS.draft[t.name] = t.value; if (t?.type === 'checkbox' && t.closest?.('#tsc-form')) { TS.draft[t.name] = t.checked; if (t.name === 'on') { const f = document.getElementById('tsc-fields'); if (f) f.hidden = !t.checked; } } });

  Object.assign(ACTIONS, {
    'tsc-settings': () => { TS.draft = null; S.sheet = { key: 'tsc-settings' }; render(); },
    'tsc-endorse': (d) => { TS.draft = null; S.sheet = { key: 'tsc-endorse', id: d.id }; render(); },
    'tsc-revoke': async (d) => {
      if (!confirm('Revoke this instructor endorsement? It will disappear from the student’s Passport and the cohort roster.')) return;
      const ok = await run(() => revokeEnd(d.id), 'Endorsement revoked'); if (ok === undefined) return;
      await reloadAll(); render();
    },
  });
  document.addEventListener('submit', async (e) => {
    const form = e.target; const kind = form?.dataset?.form; if (kind !== 'tsc-save' && kind !== 'tsc-endorse-save') return;
    e.preventDefault(); e.stopPropagation();
    const c = S.crewPage; if (!c) return; const btn = form.querySelector('[type="submit"]'); if (btn) btn.disabled = true;
    try {
      const fd = new FormData(form);
      if (kind === 'tsc-save') {
        const on = !!form.querySelector('#tsc-on')?.checked;
        const f = { on, school: fd.get('school'), program: fd.get('program'), term: fd.get('term'), instructor: fd.get('instructor'), instructorId: fd.get('instructorId') || (TS.draft?.instructorId || null), publicRoster: !!form.querySelector('#tsc-pub')?.checked };
        if (on && !String(f.school || '').trim()) { showErr('Add the school name'); return; }
        const scRes = await setSchool(c, f);
        if (S.isAdmin && on && form.querySelector('#tsc-ver')) await setVerified(c, !!form.querySelector('#tsc-ver').checked);
        if (typeof refreshCrewShareCard === 'function') {
          const merged = { ...c, ...(scRes && typeof scRes === 'object' ? scRes : {}), is_school_cohort: on, crew_type: on ? 'school_cohort' : (c.kind === 'passion' ? 'passion' : 'trade'), school_name: on ? String(f.school || '').trim() || null : null, program: on ? String(f.program || '').trim() || null : null, cohort_term: on ? String(f.term || '').trim() || null : null };
          await refreshCrewShareCard(merged).catch(() => {});
        }
        S.sheet = null; TS.draft = null; toast(on ? 'School cohort saved' : 'School cohort turned off');
      } else {
        const f = { skill: fd.get('skill'), note: fd.get('note'), hours: fd.get('hours'), level: fd.get('level') };
        if (!String(f.skill || '').trim()) { showErr('Add the skill, competency or module'); return; }
        await endorse(c, form.dataset.id, f);
        S.sheet = null; TS.draft = null; toast('Endorsement added to the student’s Passport');
      }
      await refresh({ base: true }).catch(() => {});
      await reloadAll(); render();
    } catch (err) { showErr(err?.message || 'Something went wrong'); }
    finally { if (btn) btn.disabled = false; }
  }, true);

  window.__ts83 = { TS, cohortRoster, passportEnds, schoolBadge, isSchool, decorateDir, setSchool };
}

// v84: For Trade Schools page at #/schools and kallus.app/schools (schools.html, same app shell with its own share-preview tags).
// Public: signed-out visitors (program directors, deans, shop instructors) read it with no app chrome; signed-in members reach it from the
// Crews directory link, with the normal app chrome. "Start a class cohort" opens Start a crew (#/crews/new) when signed in or in the demo;
// signed out it opens Create account and remembers #/crews/new (kallus.next), so after sign-up + onboarding they land on Start a crew.
// v86: the handout button is a real link to the hosted 2-page PDF (/kallus-trade-school-handout.pdf, new tab), because window.print() does nothing
// inside the iPhone home-screen app. Cmd/Ctrl+P on desktop still uses the light print styles. No database changes.
{
  const SCHOOLS_URL = 'https://kallus.app/schools';
  const START = '#/crews/new?school=1';
  const signedOut = () => LIVE && !S.session;
  const ic = (n) => '<svg class="i" aria-hidden="true"><use href="#i-' + n + '"/></svg>';
  const check = '<span class="sch-ck" aria-hidden="true">' + ic('check') + '</span>';
  const grad = '<svg class="i sch-grad" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 9.5 12 5l9.5 4.5L12 14z"/><path d="M6.5 11.6V16c0 1.4 2.5 2.6 5.5 2.6s5.5-1.2 5.5-2.6v-4.4"/><path d="M21.5 9.5v5"/></svg>';

  function viewSchools() {
    const out = signedOut();
    const bar = out ? '<div class="hp-bar sch-bar"><a class="hp-logo" href="#/auth" aria-label="Kallus, sign in"><svg width="26" height="26" aria-hidden="true"><use href="#i-logo"/></svg><span class="wordmark">KALLUS</span></a><span class="sch-bar-r"><a class="sch-bar-l" href="#/help">How Kallus works</a><button class="btn small" type="button" data-action="sch-signin">Sign in</button></span></div>' : '';
    const hero = '<header class="sch-hero">'
      + '<span class="sch-eye">' + grad + ' For trade schools</span>'
      + '<h1 class="sch-h1">Turn every class into a contractor-ready crew.</h1>'
      + '<p class="sch-motto">Your reputation should travel as far as your skills do.</p>'
      + '<p class="sch-lead">Give your students a worker-owned record of real builds, tools and instructor endorsements.<br class="sch-br"> Share one employer-ready class roster with visiting contractors.</p>'
      + '<div class="sch-cta">'
      + '<button class="btn gold sch-start" type="button" data-action="sch-start">' + ic('plus') + ' Start a class cohort</button>'
      + '<a class="btn sch-print" href="/kallus-trade-school-handout.pdf" target="_blank" rel="noopener">' + ic('print') + ' Open handout (PDF)</a>'
      + '</div>'
      + '<p class="sch-hero-sub">' + (out ? 'Free pilot for trade schools. No IT setup or LMS integration.' : '<a href="#/crews">Browse crews <span aria-hidden="true">→</span></a>') + '</p>'
      + '</header>';
    const admin = [
      ['Shareable, employer-ready class rosters.', ' Tap <b>Copy employer link</b> and send visiting contractors your live cohort roster.'],
      ['Verifiable graduate portfolios.', ' Real build photos, tools, certs and instructor endorsements on every student’s Passport.'],
      ['Verified School badge', ' on your cohort, shown on the crew page, the Crews directory and the roster.'],
      ['Zero IT setup or LMS integration.', ' Available on the Apple App Store, and runs in any phone browser on Android. Nothing to install on school systems.'],
      ['Free pilot', ' for trade schools.'],
    ];
    const instr = [
      ['5-minute setup.', ' Start a crew, turn on School Cohort, and you’re ready for class.'],
      ['Shop-Wall QR Poster.', ' An auto-generated, printable 8.5×11" poster for Day 1. Students scan once and join.'],
      ['Student starter checklist.', ' The built-in 3-step “Get contractor-ready” checklist helps students finish their Passport.'],
      ['One-tap <b>Endorse</b>', ' right from the roster or Members sheet: skill or module, a short note, optional hours and level. Revoke anytime.'],
    ];
    const li = (rows) => '<ul class="sch-ul">' + rows.map(([a, b]) => '<li>' + check + '<span>' + a + b + '</span></li>').join('') + '</ul>';
    const benefits = '<section class="sch-sec" aria-labelledby="sch-ben-h"><h2 class="sch-h2" id="sch-ben-h">Built for the whole program</h2><div class="sch-cols">'
      + '<article class="card sch-card" aria-labelledby="sch-adm-h"><div class="sch-card-k">Career services</div><h3 id="sch-adm-h">For Admins &amp; Career Services</h3>' + li(admin) + '</article>'
      + '<article class="card sch-card" aria-labelledby="sch-ins-h"><div class="sch-card-k">In the shop</div><h3 id="sch-ins-h">For Shop Instructors</h3>' + li(instr) + '</article>'
      + '</div></section>';
    const steps = [
      ['Start a class cohort', 'Enter your class name (e.g. <i>Electrical Tech · Fall 2026</i>), school, program, grad term, and instructor in one step.'],
      ['Hang the Shop-Wall QR Poster', 'Tap <b>QR poster</b> on your cohort page to print or download an 8.5×11" poster. Students scan once on Day 1 and join automatically.'],
      ['Build Passports in the shop', 'Students follow the 3-step starter checklist to add real shop build photos, starter tools, and safety certs. Adjust anytime in <b>Cohort settings</b>.'],
      ['Endorse skills &amp; share with employers', 'Tap <b>Endorse</b> on students as they master shop modules, then tap <b>Copy employer link</b> to send visiting contractors your live cohort roster.'],
    ];
    const how = '<section class="sch-sec" id="sch-steps" aria-labelledby="sch-how-h"><h2 class="sch-h2" id="sch-how-h">How to launch a class in 5 minutes</h2>'
      + '<ol class="sch-steps">' + steps.map(([t, d], i) => '<li class="card sch-step"><span class="sch-n" aria-hidden="true">' + (i + 1) + '</span><div class="sch-step-b"><h3>' + t + '</h3><p>' + d + '</p></div></li>').join('') + '</ol></section>';
    const grads = [
      ['Worker-owned Passport', 'Stays with them for life, across employers and states.'],
      ['Proof of real builds', 'Photos of the work they actually did in the shop and on site.'],
      ['Starter Tools', 'The tools they own, listed on their Passport.'],
      ['Verified Instructor Endorsements', 'Skills signed off by their instructor, right on the Passport.'],
    ];
    const gradSec = '<section class="sch-grad-sec" aria-labelledby="sch-grad-h"><h2 class="sch-h2" id="sch-grad-h">What students graduate with</h2><div class="sch-grads">'
      + grads.map(([t, d]) => '<div class="sch-g"><span class="sch-g-ic" aria-hidden="true">' + ic('seal').replace('class="i"', 'class="i sch-seal"') + '</span><b>' + t + '</b><span>' + d + '</span></div>').join('') + '</div></section>';
    const foot = '<section class="card sch-foot" aria-labelledby="sch-pilot-h"><h2 class="sch-h2" id="sch-pilot-h">Bring Kallus to your program</h2>'
      + '<p class="sch-foot-p">Kallus is piloting with trade schools first. Questions, or want to set up your program? Email <a href="mailto:support@kallus.app">support@kallus.app</a>.</p>'
      + '<div class="sch-foot-cta"><button class="btn gold" type="button" data-action="sch-start">' + ic('plus') + ' Start a class cohort</button>'
      + '<button class="btn" type="button" data-action="sch-copy">' + ic('link') + ' <span class="sch-copy-l">Copy link to this page</span></button></div>'
      + '<p class="sch-url"><a href="' + SCHOOLS_URL + '">kallus.app/schools</a></p>'
      + (out ? '<p class="sch-foot-links"><a href="#/help">How Kallus works</a><span aria-hidden="true"> · </span><a href="#/auth" data-action="sch-signin">Sign in</a></p>' : '<p class="sch-foot-links"><a href="#/crews">Browse crews</a><span aria-hidden="true"> · </span><a href="#/help">How Kallus works</a></p>')
      + '<div class="sch-print-foot">Kallus · For trade schools · kallus.app/schools · support@kallus.app</div>'
      + '</section>';
    return '<div class="sch" id="sch">' + bar + hero + benefits + how + gradSec + foot + '</div>';
  }
  VIEWS.schools = viewSchools;
  SUB.schools = 'For trade schools';

  Object.assign(ACTIONS, {
    'sch-start': () => {
      if (signedOut()) { rememberNext(START); S.authTab = 'signup'; S.authMsg = null; go('#/auth'); return; }
      S.crewDraft = null; go(START);
    },
    'sch-signin': () => { S.authTab = 'signin'; S.authMsg = null; go('#/auth'); },
    'sch-copy': async () => { await copyText(SCHOOLS_URL); toast('Link copied: kallus.app/schools'); },
  });

  // mark the page for print styling
  { const r = render; render = function () { const out = r.apply(this, arguments); document.body.classList.toggle('sch-page', S.route === 'schools'); return out; }; }

  // Crews directory: a subtle "For trade schools" link under the search box.
  { const v = viewCrewsList; viewCrewsList = () => v().replace('<div id="cl-body">', '<a class="sch-dir-link" href="#/schools">' + grad + ' <span>For trade schools</span> <span aria-hidden="true">\u2192</span></a><div id="cl-body">'); }
  window.__v84 = { viewSchools };
}

// v85: Crew and trade school tools one tap away, no hunting.
// Search > Crews: an action strip right above the crew list with "Start a crew" (#/crews/new) and "For trade schools" (#/schools).
// It sits outside the results area in its own wrapper, so typing in the search box (which re-renders results) never moves or hides it,
// and it only exists on the Crews tab. School cohort rows in Search > Crews get the same school / verified badge as the Crews directory.
// Me: one-tap "Crews" and "For trade schools" rows near the top, in the existing Me row style. No database changes.
{
  const grad = '<svg class="i sch-grad" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 9.5 12 5l9.5 4.5L12 14z"/><path d="M6.5 11.6V16c0 1.4 2.5 2.6 5.5 2.6s5.5-1.2 5.5-2.6v-4.4"/><path d="M21.5 9.5v5"/></svg>';
  const strip = () => '<div class="sc-actions" id="sc-actions" role="group" aria-label="Crew actions"><a class="btn gold sc-start" href="#/crews/new">' + icon('i-plus') + ' Start a crew</a><a class="sc-schools" href="#/schools">' + grad + ' <span>For trade schools</span> <span aria-hidden="true">\u2192</span></a></div>';
  const STACK = '<div class="stack" style="margin-top:12px">';
  { const vs = viewSearch; viewSearch = () => { const h = vs(); if (S.search?.tab !== 'crews') return h; const i = h.indexOf(STACK); return i < 0 ? h : h.slice(0, i) + strip() + h.slice(i); }; VIEWS.search = viewSearch; }

  function decorateSearchCrews() {
    if (S.route !== 'search' || S.search?.tab !== 'crews') return;
    const T = window.__ts83; if (!T) return;
    document.querySelectorAll('#view .sres').forEach((row) => {
      const a = row.querySelector('a[href^="#/crews/"]'); if (!a) return;
      const key = decodeURIComponent((a.getAttribute('href') || '').replace(/^#\/crews\//, '').split(/[?/]/)[0]);
      const c = (S.crews || []).find((x) => x.slug === key || x.id === key); const old = a.querySelector('.tsc-badge');
      if (!c || !T.isSchool(c)) { old?.remove(); return; }
      if (old) return; (a.querySelector('.grow') || a).insertAdjacentHTML('beforeend', T.schoolBadge(c, 'sm'));
    });
  }
  { const r = render; render = function () { const out = r.apply(this, arguments); try { decorateSearchCrews(); } catch {} return out; }; }

  const meRows = () => !S.me ? '' :
    '<a class="card section me-jobs me-crews" href="#/crews">' + '<span class="cicon sm">' + icon('i-crew') + '</span><span class="grow"><b class="sm">Crews</b><span class="xs muted">Your crews, find a crew, or start one</span></span><span aria-hidden="true">\u203a</span></a>'
    + '<a class="card section me-jobs me-schools" href="#/schools"><span class="cicon sm">' + grad + '</span><span class="grow"><b class="sm">For trade schools</b><span class="xs muted">Class cohorts, QR posters &amp; endorsements</span></span><span aria-hidden="true">\u203a</span></a>';
  { const vm = viewMe; viewMe = () => { let h = vm(); const rows = meRows(); if (!rows || h.includes('me-schools')) return h;
      const help = 'data-action="go-help">'; const i = h.indexOf(help);
      if (i >= 0) { const end = h.indexOf('</button>', i); if (end >= 0) return h.slice(0, end + 9) + rows + h.slice(end + 9); }
      const m = '</section>'; const j = h.indexOf(m); return j < 0 ? h + rows : h.slice(0, j + m.length) + rows + h.slice(j + m.length); };
    VIEWS.me = viewMe; }
  window.__v85 = { decorateSearchCrews };
}

// ===== v88: Crews rail redesign + crew photo / logo =====
{
  API_METHODS.push('setCrewAvatar', 'setCrewCard');
  const CREW_PATH = /^[0-9a-f-]{36}\/crew\/[0-9a-f-]{36}\.jpg$/;
  const CREW_CARD_PATH = /^[0-9a-f-]{36}\/crew\/[0-9a-f-]{36}-card\.jpg$/;
  MockAdapter.prototype.setCrewAvatar = function (crewId, userId, src) { return this._io(() => {
    const c = this.db.crews.find((x) => x.id === crewId); if (!c) throw new Error('Crew not found');
    const mine = c.created_by === userId || this._leadsCrew(c.id, userId) || (!c.created_by && !isSystemCrew(c) && this.db.crewMembers.some((m) => m.crewId === c.id && m.userId === userId));
    if (!mine && !S.isAdmin) throw new Error('Only the crew lead or a Kallus admin can change the crew photo');
    c.avatar_url = src || null; return { id: c.id, avatar_url: c.avatar_url };
  }); };
  MockAdapter.prototype.setCrewCard = function (crewId, userId, cardSrc) { return this._io(() => {
    const c = this.db.crews.find((x) => x.id === crewId); if (!c) throw new Error('Crew not found');
    const mine = c.created_by === userId || this._leadsCrew(c.id, userId) || (!c.created_by && !isSystemCrew(c) && this.db.crewMembers.some((m) => m.crewId === c.id && m.userId === userId));
    if (!mine && !S.isAdmin) throw new Error('Only the crew lead or a Kallus admin can update the crew share card');
    c.card_url = cardSrc || null; return { id: c.id, card_url: c.card_url };
  }); };
  SupabaseAdapter.prototype.setCrewAvatar = async function (crewId, userId, src) {
    const { data: { user } } = await this.sb.auth.getUser(); if (!user || user.id !== userId) throw new Error('Sign in to change the crew photo');
    let path = null;
    if (src) {
      path = user.id + '/crew/' + crypto.randomUUID() + '.jpg';
      await this._q(this.sb.storage.from('post-photos').upload(path, dataUrlToBlob(src), { contentType: 'image/jpeg', cacheControl: '31536000' }));
    }
    let r;
    try { r = await this._q(this.sb.rpc('set_crew_avatar', { p_crew: crewId, p_avatar_url: path })); }
    catch (e) { if (path) await this.sb.storage.from('post-photos').remove([path]).catch(() => {}); throw e; }
    const prev = r && r.previous;
    if (prev && prev !== path && CREW_PATH.test(prev)) await this.sb.storage.from('post-photos').remove([prev]).catch(() => {});   // only succeeds for the uploader's own file
    return { id: crewId, avatar_url: path };
  };
  SupabaseAdapter.prototype.setCrewCard = async function (crewId, userId, cardBlob) {
    const { data: { user } } = await this.sb.auth.getUser(); if (!user || user.id !== userId) throw new Error('Sign in to update the crew share card');
    let path = null;
    if (cardBlob) {
      path = user.id + '/crew/' + crypto.randomUUID() + '-card.jpg';
      await this._q(this.sb.storage.from('post-photos').upload(path, cardBlob, { contentType: 'image/jpeg', cacheControl: '31536000' }));
    }
    let r;
    try { r = await this._q(this.sb.rpc('set_crew_card', { p_crew: crewId, p_card_url: path })); }
    catch (e) { if (path) await this.sb.storage.from('post-photos').remove([path]).catch(() => {}); throw e; }
    const prev = r && r.previous;
    if (prev && prev !== path && CREW_CARD_PATH.test(prev)) await this.sb.storage.from('post-photos').remove([prev]).catch(() => {});   // only succeeds for the uploader's own file
    return { id: crewId, card_url: path };
  };

  // ---- high-contrast emblem coins ----
  const COIN_INK = '#F3D590';
  const COINS = {
    '#7c8cff': '#1E293B', '#5b8def': '#1E293B', '#3fa7d6': '#15303F', '#9be7ff': '#16324A',
    '#2ec4b6': '#0F3331', '#34a56f': '#143326', '#a3e635': '#143326',
    '#f2b705': '#3B2A0E', '#e0b872': '#3B2414', '#c9a463': '#3B2414', '#b08968': '#3B2414', '#9c6b3c': '#3B2414', '#c2b8a3': '#2A2520', '#efe8d8': '#2A2520',
    '#ff8a1f': '#4A2410', '#e06c4f': '#4A1D15', '#ff6b6b': '#4A1D15', '#b23a48': '#45161C',
    '#8e9aaf': '#27272A',
  };
  const FALLBACK_COINS = ['#1C1917', '#1E293B', '#143326', '#3B2414', '#27272A', '#4A1D15'];
  const coinFill = (c) => { const col = crewColor(c).toLowerCase(); if (COINS[col]) return COINS[col]; let h = 0; for (const ch of String(c?.id || c?.name || col)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return FALLBACK_COINS[h % FALLBACK_COINS.length]; };
  const crewPhotoSrc = (c) => { const v = c && (c.avatar_url || c.avatarUrl); if (!v) return null; if (/^data:image\/(jpeg|png|webp|svg\+xml)/.test(v)) return v; return pubUrl(v); };
  const isSchoolCrew = (c) => !!(c && (c.is_school_cohort || c.crew_type === 'school_cohort'));
  const baseCrewIcon = crewIcon;
  crewIcon = function (c0, size = 'md') {
    const c = crewOf(c0) || c0 || {};
    if (size === 'xs') return baseCrewIcon(c, size);
    const src = crewPhotoSrc(c);
    const glyph = CREW_ICONS[c.icon];
    const inner = src ? '<img class="cr-img" src="' + esc(src) + '" alt="" loading="lazy" decoding="async">'
      : glyph ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + glyph + '</svg>'
      : '<span class="cglyph">' + safeEmoji(c.emoji) + '</span>';
    const school = isSchoolCrew(c) && size !== 'xs';
    const badge = school ? '<span class="cr-sb' + (c.school_verified ? ' v' : '') + '" title="' + (c.school_verified ? 'Verified school cohort' : 'School cohort') + '">' + (c.school_verified ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4 2.5 8.5 12 13l9.5-4.5z" fill="currentColor"/><path d="M6.5 10.8V15c0 1.6 2.5 3 5.5 3s5.5-1.4 5.5-3v-4.2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/></svg>') + '</span>' : '';
    return '<span class="cicon coin ' + size + (src ? ' has-img' : '') + (school ? ' has-sb' : '') + '" style="color:' + COIN_INK + ';background:' + coinFill(c) + '" aria-hidden="true"><span class="coin-in">' + inner + '</span>' + badge + '</span>';
  };
  document.addEventListener('error', (e) => { const t = e.target; if (t?.tagName === 'IMG' && t.classList.contains('cr-img')) { if (/\/api\/m\//.test(t.getAttribute('src') || '') && LIVE && meId()) return;   // v71 signing swaps in a signed link; only fall back if that fails too
  const box = t.closest('.cicon'); const cc = box && (S.crews || []).find((x) => x.avatar_url && t.getAttribute('src') && (t.getAttribute('src').includes(x.avatar_url) || t.src.includes(encodeURIComponent(x.avatar_url)))); t.remove(); if (box) { box.classList.remove('has-img'); const ci = box.querySelector('.coin-in'); if (ci && !ci.children.length) { const g = CREW_ICONS[cc?.icon] || CREW_ICONS.hardhat; ci.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + g + '</svg>'; } } } }, true);

  // ---- demo: give a couple of demo crews illustrated emblems so ?demo=1 shows photo crews ----
  const demoEmblem = (bg, fg, kind) => {
    const art = kind === 'frame'
      ? '<path d="M22 92 60 30l38 62" fill="none" stroke="' + fg + '" stroke-width="7" stroke-linejoin="round"/><path d="M36 70h48M60 30v62" stroke="' + fg + '" stroke-width="5"/><path d="M18 98h84" stroke="' + fg + '" stroke-width="7" stroke-linecap="round"/>'
      : '<circle cx="60" cy="60" r="30" fill="none" stroke="' + fg + '" stroke-width="7"/><path d="M60 22v14M60 84v14M22 60h14M84 60h14" stroke="' + fg + '" stroke-width="7" stroke-linecap="round"/><circle cx="60" cy="60" r="8" fill="' + fg + '"/>';
    return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="' + bg + '"/><circle cx="60" cy="60" r="52" fill="none" stroke="' + fg + '" stroke-width="3" opacity=".55"/>' + art + '</svg>');
  };
  if (!LIVE) {
    const paint = () => { for (const c of (S.crews || [])) { if (c.avatar_url) continue; if (c.slug === 'framed-up') c.avatar_url = demoEmblem('#3B2414', '#F3D590', 'frame'); if (c.slug === 'dually-life') c.avatar_url = demoEmblem('#45161C', '#FAF7F0', 'wheel'); } };
    const lb = loadBase; loadBase = async function (...a) { const r = await lb.apply(this, a); paint(); return r; };
  }

  // ---- Proof rail ----
  const recentCrew = (c) => { const cut = Date.now() - 14 * 864e5; return (S.feed || []).some((p) => p && (p.crewId === c.id || p.crew?.id === c.id) && Date.parse(p.createdAt) >= cut); };
  storiesRow = function () {
    const mine = new Set((S.follows || []).filter((f) => f.targetType === 'crew').map((f) => f.targetId));
    const crews = [...(S.crews || []).filter((c) => mine.has(c.id)), ...rankCrews((S.crews || []).filter((c) => !mine.has(c.id)))].slice(0, 10);
    const people = (S.pymk || []).slice(0, 10).map((x) => x.user || x).filter((u) => u && u.id);
    if (!crews.length && !people.length) return '';
    const item = (inner, label, href, cls) => '<a class="st ' + cls + '" href="' + href + '" role="listitem"><span class="st-r"><span class="st-in">' + inner + '</span></span><span class="st-l">' + esc(label) + '</span></a>';
    return '<div class="stories cr88" role="list" aria-label="Crews and people">'
      + item('<span class="st-new cr-new">' + icon('i-plus') + '</span>', 'New crew', '#/crews/new', 'new')
      + crews.map((c) => item(crewIcon(c, 'md'), c.name, crewHref(c), 'crew ' + (recentCrew(c) ? 'is-active' : 'is-quiet'))).join('')
      + people.map((u) => item(avBox(u.displayName, u.color, u.avatarUrl, 'md'), (u.displayName || '').split(' ')[0], '#/u/' + encodeURIComponent(u.id), 'person')).join('')
      + '</div>';
  };

  // ---- crew photo picker (Create crew + Edit crew) ----
  const draftPhoto = () => S.crewPhotoDraft || null;   // { key, src|null, dirty }
  const formCrew = () => { const f = document.querySelector('form[data-form="crew-save"]'); if (!f) return null; const id = f.dataset.id || null; return { f, id, crew: id ? (S.crewPage && S.crewPage.id === id ? S.crewPage : (S.crews || []).find((x) => x.id === id)) : null }; };
  const canPhoto = (c) => !!c && !!meId() && ((c.created_by && c.created_by === meId()) || leadsCrew(c.id) || !!c.isLeader || !!S.isAdmin || (!LIVE && !c.created_by && !isSystemCrew(c) && !!c.isMember));
  function photoState() {
    const fc = formCrew(); if (!fc) return null;
    const key = fc.id || 'new'; const d = draftPhoto();
    const saved = fc.crew ? crewPhotoSrc(fc.crew) : null;
    const src = !fc.id && d && d.key === 'new' && d.dirty ? d.src : saved;
    return { ...fc, key, src, saved };
  }
  function photoBlock() {
    const st = photoState(); if (!st) return '';
    if (st.id && !canPhoto(st.crew)) return '';
    const d = S.crewDraft || {}; const prev = { name: d.name, icon: d.icon, color: d.color, emoji: d.emoji, avatar_url: st.src };
    const coin = crewIcon({ ...prev, id: st.id || 'new' }, 'lg');
    return '<div class="cr-pick" id="cr-pick"><div class="cr-pick-coin" data-cr-prev>' + coin + '</div><div class="grow" style="min-width:0"><div class="sm cr-pick-t">Crew photo or logo <span class="xs muted" style="font-weight:400">· optional</span></div>'
      + '<div class="xs muted cr-pick-d">Square photo, shop logo or school crest. Shown on the Crews rail, Search and your crew page.</div>'
      + '<div class="row wrap cr-pick-b"><label class="btn small">' + icon('i-camera') + ' <span data-cr-lbl>' + (st.src ? 'Change photo' : 'Add photo') + '</span><input type="file" accept="image/*" class="sr-only" data-cr-file aria-label="Choose a crew photo or logo"></label>'
      + '<button class="btn small ghost" type="button" data-cr-remove ' + (st.src ? '' : 'hidden') + '>Remove photo</button></div>'
      + '<div class="xs cr-pick-s" data-cr-status role="status" aria-live="polite"></div></div></div>';
  }
  function mountPhoto() {
    const fc = formCrew(); const form = fc && fc.f; if (!form) return;
    const old = document.getElementById('cr-pick');
    const html = photoBlock();
    if (!html) { old?.remove(); return; }
    if (old) { const tmp = document.createElement('div'); tmp.innerHTML = html; if (old.outerHTML !== tmp.firstElementChild.outerHTML) old.replaceWith(tmp.firstElementChild); return; }
    const nameField = form.querySelector('#cf-name')?.closest('.field');
    if (nameField) nameField.insertAdjacentHTML('beforebegin', html); else form.insertAdjacentHTML('afterbegin', html);
  }
  const setStatus = (t) => { const s = document.querySelector('[data-cr-status]'); if (s) s.textContent = t || ''; };
  function refreshPrev() {
    const st = photoState(); const box = document.querySelector('[data-cr-prev]'); if (!st || !box) return;
    const d = S.crewDraft || {};
    box.innerHTML = crewIcon({ id: st.id || 'new', name: d.name, icon: d.icon, color: d.color, avatar_url: st.src }, 'lg');
    const l = document.querySelector('[data-cr-lbl]'); if (l) l.textContent = st.src ? 'Change photo' : 'Add photo';
    const r = document.querySelector('[data-cr-remove]'); if (r) r.hidden = !st.src;
    const pv = document.getElementById('cf-preview'); if (pv) pv.innerHTML = crewPreviewCard({ ...d, avatar_url: st.src });
  }
  function applyLocal(crewId, src) {
    for (const c of (S.crews || [])) if (c.id === crewId) c.avatar_url = src;
    if (S.crewPage && S.crewPage.id === crewId) S.crewPage.avatar_url = src;
  }
  async function savePhotoNow(st, src) {
    setStatus(src ? 'Saving photo…' : 'Removing photo…');
    const r = await run(() => KallusAPI.setCrewAvatar(st.id, meId(), src), src ? 'Crew photo saved' : 'Crew photo removed');
    if (r === undefined) { setStatus(''); return false; }
    applyLocal(st.id, src ? (LIVE ? r.avatar_url : src) : null);
    const crewObj = (S.crewPage && S.crewPage.id === st.id ? S.crewPage : (S.crews || []).find((x) => x.id === st.id)) || { id: st.id, ...(S.crewDraft || {}) };
    if (typeof refreshCrewShareCard === 'function') await refreshCrewShareCard(crewObj, src || null).catch(() => {});
    S.crewPhotoDraft = null; setStatus('');
    return true;
  }
  document.addEventListener('change', async (e) => {
    const inp = e.target; if (!(inp instanceof HTMLInputElement) || !inp.hasAttribute('data-cr-file')) return;
    const file = inp.files && inp.files[0]; inp.value = ''; if (!file) return;
    const st = photoState(); if (!st) return;
    const src = await run(() => cropSquare(file, 640)); if (!src) return;
    if (!st.id) { S.crewPhotoDraft = { key: 'new', src, dirty: true }; refreshPrev(); setStatus('Photo ready. It saves when you create the crew.'); return; }
    if (await savePhotoNow(st, src)) { mountPhoto(); refreshPrev(); }
  });
  document.addEventListener('click', async (e) => {
    const b = e.target.closest?.('[data-cr-remove]'); if (!b) return;
    e.preventDefault();
    const st = photoState(); if (!st) return;
    if (!st.id) { S.crewPhotoDraft = { key: 'new', src: null, dirty: true }; refreshPrev(); setStatus(''); return; }
    if (!confirm('Remove the crew photo? The crew emblem will show instead.')) return;
    if (await savePhotoNow(st, null)) { mountPhoto(); refreshPrev(); }
  });
  // keep the preview coin in sync while typing / picking icon or color
  document.addEventListener('input', (e) => { if (e.target.closest?.('form[data-form="crew-save"]')) setTimeout(refreshPrev, 0); });
  document.addEventListener('change', (e) => { if (e.target.closest?.('form[data-form="crew-save"]') && !e.target.hasAttribute('data-cr-file')) setTimeout(refreshPrev, 0); });

  const basePreview88 = crewPreviewCard;
  crewPreviewCard = function (d) { const fc = formCrew(); const st = fc && fc.id && fc.crew ? crewPhotoSrc(fc.crew) : (S.crewPhotoDraft && S.crewPhotoDraft.key === 'new' && S.crewPhotoDraft.dirty ? S.crewPhotoDraft.src : null); return basePreview88({ ...d, avatar_url: st || d.avatar_url || null }); };
  const prevRender = render;
  render = function (...a) { const r = prevRender.apply(this, a); try { if (S.route === 'crews') mountPhoto(); } catch (err) { console.warn('v88', err); } return r; };

  // Create crew: upload the picked photo after the crew exists
  document.addEventListener('submit', (e) => {
    const f = e.target; if (!(f instanceof HTMLFormElement) || f.dataset.form !== 'crew-save' || f.dataset.id) return;
    const d = draftPhoto(); if (!d || d.key !== 'new' || !d.src) return;
    const src = d.src;
    let tries = 0; const before = new Set((S.crews || []).map((x) => x.id));
    const tick = async () => {
      const m = location.hash.match(/^#\/crews\/([^/?]+)/); const slug = m && decodeURIComponent(m[1]);
      const c = slug && slug !== 'new' ? (S.crews || []).find((x) => x.slug === slug || x.id === slug) : null;
      if (c && c.created_by === meId() && !before.has(c.id)) {
        S.crewPhotoDraft = null;
        const r = await run(() => KallusAPI.setCrewAvatar(c.id, meId(), src));
        if (r !== undefined) {
          applyLocal(c.id, LIVE ? r.avatar_url : src);
          if (typeof refreshCrewShareCard === 'function') await refreshCrewShareCard({ ...c, avatar_url: LIVE ? r.avatar_url : src }, src).catch(() => {});
          S.crewPage = null; render(); toast('Crew photo saved');
        }
        else toast('The crew was created, but the photo didn’t save. Add it from Edit crew.', true);
        return;
      }
      if (++tries < 60) setTimeout(tick, 250);
    };
    setTimeout(tick, 300);
  }, true);
  // leaving the create form drops an unsaved pick
  window.addEventListener('hashchange', () => { if (!/^#\/crews\/new/.test(location.hash) && S.crewPhotoDraft?.key === 'new' && !/^#\/crews\//.test(location.hash)) S.crewPhotoDraft = null; if (/^#\/crews\/new/.test(location.hash) && S.crewPhotoDraft?.key !== 'new') S.crewPhotoDraft = null; });

  window.__v88 = { coinFill, crewPhotoSrc, recentCrew, isSchoolCrew };
}

// ---- v91: flagship landing page for signed-out visitors on plain / ----
// Signed-out visitors who open kallus.app with no deep link see the landing page. Everything else is unchanged:
// #/auth (and every signed-out deep link, which the auth gate turns into #/auth) still shows the sign-in / invite screen,
// public pages (#/help, #/schools, confirm, share) still open directly, Demo Mode (?demo=1) and signed-in sessions never see it.
{
  const LP_STORE = 'https://apps.apple.com/us/app/kallus/id6762303525';
  // v93: full mountain-diamond Kallus emblem (same artwork as /icon.svg, without the black app-icon tile) replaces the empty diamond outline on the landing page.
  const LP_LOGO = '<svg class="lp-logo-i" aria-hidden="true"><use href="#i-emblem"/></svg>';
  const lpIc = (n) => '<svg class="lp-i" aria-hidden="true"><use href="#i-' + n + '"/></svg>';
  const LP_APPLE = '<svg class="lp-apple" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.37 12.63c.02 2.6 2.28 3.47 2.3 3.48-.02.06-.36 1.23-1.19 2.44-.72 1.05-1.46 2.09-2.64 2.11-1.15.02-1.52-.68-2.84-.68-1.31 0-1.72.66-2.81.7-1.13.04-1.99-1.13-2.71-2.17-1.48-2.14-2.61-6.05-1.09-8.69.75-1.31 2.1-2.14 3.56-2.16 1.11-.02 2.16.75 2.84.75.68 0 1.96-.93 3.3-.79.56.02 2.14.23 3.15 1.71-.08.05-1.88 1.1-1.87 3.3zM14.2 5.36c.6-.73 1.01-1.74.9-2.75-.87.04-1.92.58-2.54 1.31-.56.64-1.05 1.67-.92 2.66.97.07 1.96-.49 2.56-1.22z"/></svg>';
  const lpStore = (cls) => '<a class="lp-btn lp-btn-gold ' + cls + '" href="' + LP_STORE + '" target="_blank" rel="noopener noreferrer">' + LP_APPLE + '<span>Get Kallus on the App Store</span></a>';
  const glyph = (k) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (CREW_ICONS[k] || '') + '</svg>';
  const grad = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 9.5 12 5l9.5 4.5L12 14z"/><path d="M6.5 11.6V16c0 1.4 2.5 2.6 5.5 2.6s5.5-1.2 5.5-2.6v-4.4"/><path d="M21.5 9.5v5"/></svg>';
  const seal = '<svg class="lp-seal" aria-hidden="true"><use href="#i-seal"/></svg>';

  // Crews rail preview, drawn with the same emblem-coin, gold-ring and school-badge styles as the app (v88). Demo crew names.
  const coin = (k, bg, ring, label, school) => '<div class="lp-st' + (ring ? ' gold' : '') + '"><span class="lp-st-r"><span class="lp-st-in"><span class="cicon coin md" style="color:#F3D590;background:' + bg + '"><span class="coin-in">' + glyph(k) + '</span>'
    + (school ? '<span class="cr-sb' + (school === 'v' ? ' v' : '') + '">' + (school === 'v' ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>' : grad) + '</span>' : '')
    + '</span></span></span><span class="lp-st-l">' + label + '</span></div>';

  // v94: landing rebuilt from scratch as a full-bleed, photography-first editorial trade showcase.
  const SH = '/demo/showcase/';
  const img = (src, alt, w, h, cls, eager) => '<img' + (cls ? ' class="' + cls + '"' : '') + ' src="' + SH + src + '" alt="' + alt + '" width="' + w + '" height="' + h + '" decoding="async"' + (eager ? ' fetchpriority="high"' : ' loading="lazy"') + '>';

  const BUILDS = [
    ['crane-truss.webp', 'Timber &amp; Iron', 'Ridge Truss Set', 'Big Sky, MT', 'A timber-and-steel ridge truss flown by crane onto a mountain lodge frame, snowy peaks behind'],
    ['weld-arc.webp', 'Structural Welding', 'Moment Frame Bead', 'Bozeman, MT', 'Close-up of a blue welding arc laying a stacked bead along structural steel'],
    ['electric-art.webp', 'Commercial Electrical', '400A Commercial Panel', 'Billings, MT', 'Symmetrical commercial distribution panel with neatly dressed colored conductors and copper bus bars'],
    ['copper-mechanical-art.webp', 'Hydronic Mechanical', 'Radiant Manifold Wall', 'Whitefish, MT', 'Working commercial hydronic mechanical room with parallel copper headers, brass valves, red circulator pumps and pressure gauges'],
  ];

  function lxBuild([src, trade, title, place, alt], i) {
    return '<figure class="lx-build lx-build-' + (i + 1) + '">'
      + img(src, alt, 1152, 864)
      + '<figcaption class="lx-cap"><span class="lx-cap-k">' + trade + '</span><h3 class="lx-cap-t">' + title + '</h3>'
      + '<p class="lx-cap-m"><span>' + place + '</span><span class="lx-cap-v">' + lpIc('check') + 'Verified by crew lead</span></p></figcaption>'
      + '</figure>';
  }

  const CREWS94 = [
    ['/demo/work/conduit.webp', 'Live Wire', ' lx-med-conduit'],
    ['crew-framing.webp', 'Timberline', ' lx-med-framing'],
    ['crew-shop.webp', 'MSU Cohort', ' lx-med-shop'],
    ['crew-weld.webp', 'Hot Beads', ' lx-med-bead'],
  ];

  function lpVisual() {
    return '<div class="lx-passwrap">'
      + '<div class="lx-pass-glow" aria-hidden="true"></div>'
      + '<article class="lx-pass" aria-label="Preview of a Kallus Work Passport for Cody Larsen, Journeyman Electrician, with verified Highlights, Tool Locker and a crew-lead endorsement">'
      +   '<div class="lx-pass-top"><span class="lx-pass-k">Work Passport</span><span class="lx-pass-no">No. MT&#8209;0417</span>' + LP_LOGO + '</div>'
      +   '<div class="lx-who">'
      +     '<span class="lx-portrait"><img src="' + SH + 'passport-portrait.webp" alt="Portrait of Cody Larsen on a mountain jobsite at golden hour" width="800" height="800" loading="lazy" decoding="async"></span>'
      +     '<div class="lx-who-t"><h3 class="lx-name">Cody Larsen ' + seal + '</h3>'
      +       '<p class="lx-sub">@cody · Journeyman Electrician<br class="lx-br"> · Bozeman, MT</p>'
      +       '<span class="lx-open"><span></span>Open to work</span></div>'
      +   '</div>'
      +   '<div class="lx-rule"><span>Verified Highlights</span><span class="lx-rule-n">3</span></div>'
      +   '<div class="lx-hl">'
      +     '<figure><img src="/demo/work/panel.webp" alt="200A main service panel" width="600" height="450" loading="lazy" decoding="async"><figcaption>200A main service</figcaption></figure>'
      +     '<figure><img src="/demo/work/conduit.webp" alt="Parallel EMT conduit run" width="600" height="450" loading="lazy" decoding="async"><figcaption>Parallel EMT run</figcaption></figure>'
      +     '<figure><img src="/demo/work/solar.webp" alt="Rooftop solar array with mountain peaks behind" width="600" height="450" loading="lazy" decoding="async"><figcaption>12 kW mountain solar</figcaption></figure>'
      +   '</div>'
      +   '<div class="lx-rule"><span>Tool Locker</span><span class="lx-rule-n">4</span></div>'
      +   '<div class="lx-tools"><span><img src="/demo/showcase/tool-milwaukee-hammer-drill.webp" alt="Milwaukee hammer drill" loading="lazy" decoding="async"></span><span><img src="/demo/showcase/tool-klein-clamp-meter.webp" alt="Klein clamp meter" loading="lazy" decoding="async"></span><span><img src="/demo/showcase/tool-dewalt-impact-driver.webp" alt="DeWalt impact driver" loading="lazy" decoding="async"></span><span><img src="/demo/showcase/tool-greenlee-bender.webp" alt="Greenlee conduit bender" loading="lazy" decoding="async"></span></div>'
      +   '<blockquote class="lx-vouch">' + seal + '<div><p>“Clean landings. Textbook work.”</p><footer>Ben Hartley · Master Electrician</footer></div></blockquote>'
      + '</article>'
      + '<div class="lx-crews">'
      +   '<div class="lx-crews-h"><span>Crews &amp; Cohorts</span><span class="lx-crews-k">Jobsite crews &amp; school cohorts</span></div>'
      +   '<div class="lx-meds">' + CREWS94.map(([src, label, c]) => '<div class="lx-med"><span class="lx-med-r' + c + '"><img src="' + (src[0] === '/' ? src : SH + src) + '" alt="" loading="lazy" decoding="async"></span><span class="lx-med-l">' + label + '</span></div>').join('') + '</div>'
      + '</div>'
      + '<p class="lx-demo-note">Preview uses demo content</p>'
      + '</div>';
  }

  function viewLanding() {
    const nav = '<header class="lx-nav"><div class="lx-nav-in">'
      + '<a class="lp-brand lx-brand" href="/" aria-label="Kallus home">' + LP_LOGO + '<span class="wordmark">KALLUS</span></a>'
      + '<nav class="lx-nav-l" aria-label="Landing"><a href="#showcase">Showcase</a><a href="/#/schools">Trade schools</a></nav>'
      + ((LIVE && S.session) ? '<a class="lx-signin" href="#/proof">Back to app</a>' : '<a class="lx-signin" href="#/auth" data-action="lp-signin">Sign in</a>')
      + '</div></header>';

    const hero = '<section class="lx-hero">'
      + '<picture class="lx-hero-pic"><source media="(max-width: 767px)" srcset="' + SH + 'hero-bigsky-welder-mobile.webp?v=96" width="720" height="1280">'
      + img('hero-bigsky-welder.webp?v=96', 'A welder with his hood flipped up rests a gloved hand on a freshly welded steel beam inside the frame of a mountain estate, snowy peaks behind him at golden hour', 1280, 720, 'lx-hero-img', true) + '</picture>'
      + '<div class="lx-hero-scrim" aria-hidden="true"></div>'
      + '<div class="lx-hero-in"><div class="lx-hero-copy">'
      +   '<p class="lx-kicker"><span class="lx-kicker-d" aria-hidden="true"></span>Kallus · The Work Passport for the trades</p>'
      +   '<h1 class="lx-h1"><span>For the ones</span> <em>who build it.</em></h1>'
      +   '<p class="lx-motto">Your reputation should travel as far as your skills do.</p>'
      +   '<div class="lx-cta">' + lpStore('lx-cta-main')
      +     '<div class="lx-cta-2"><a class="lp-btn lx-btn-glass" href="#/auth" data-action="lp-join">Sign in / Join free</a><a class="lx-demo" href="/?demo=1">Explore live demo <span aria-hidden="true">→</span></a></div>'
      +   '</div>'
      + '</div>'
      + '<a class="lx-scroll" href="#showcase" aria-label="Scroll to the showcase"><span></span></a>'
      + '</div></section>';

    const showcase = '<section class="lx-show" id="showcase"><div class="lx-wrap">'
      + '<div class="lx-head"><p class="lx-kicker lx-kicker-c">Featured builds</p><h2 class="lx-h2">Craft that speaks <em>for itself.</em></h2>'
      + '<p class="lx-head-s">Every build on a Kallus Passport is a photo of real work, vouched for by the people who were there.</p></div>'
      + '<div class="lx-grid">' + BUILDS.map(lxBuild).join('') + '</div>'
      + '</div></section>';

    const pass = '<section class="lx-passport" id="passport"><div class="lx-wrap lx-pass-grid">'
      + '<div class="lx-pass-copy"><p class="lx-kicker">The Work Passport</p><h2 class="lx-h2">Your best work,<br>carried like a <em>credential.</em></h2>'
      + '<p class="lx-pass-s">Highlights of your proudest builds, the tools you run, and endorsements from crew leads and instructors. Yours to keep, wherever the work takes you.</p>'
      + '<a class="lx-demo lx-pass-link" href="#/auth" data-action="lp-join">Create your Passport <span aria-hidden="true">→</span></a></div>'
      + lpVisual()
      + '</div></section>';

    const eco = '<section class="lx-eco" id="who"><div class="lx-wrap">'
      + '<div class="lx-eco-grid">'
      +   '<div class="lx-eco-c"><p class="lx-eco-k">01 · Tradespeople</p><h3>Own the proof of what you’ve built.</h3><p>Post real jobs, keep your Passport, and let crew leads vouch for the work.</p><a class="lx-demo" href="#/auth" data-action="lp-join">Create your Passport <span aria-hidden="true">→</span></a></div>'
      +   '<div class="lx-eco-c"><p class="lx-eco-k">02 · Trade Schools</p><h3>Send graduates out with their work on record.</h3><p>Verified School Cohorts and instructor endorsements, from shop to graduation.</p><div class="lx-eco-l"><a class="lx-demo" href="/#/schools">For trade schools <span aria-hidden="true">→</span></a><a class="lx-demo lx-demo-2" href="/kallus-trade-school-handout.pdf" target="_blank" rel="noopener">Open handout (PDF)</a></div></div>'
      +   '<div class="lx-eco-c"><p class="lx-eco-k">03 · Employers</p><h3>See the work before the interview.</h3><p>Photos of real jobs and endorsements from people who saw them, instead of a resume.</p><a class="lx-demo" href="#/auth" data-action="lp-signin">Sign in <span aria-hidden="true">→</span></a></div>'
      + '</div></div></section>';

    const close = '<section class="lx-close">' + img('crane-truss.webp', '', 1152, 864, 'lx-close-bg') + '<div class="lx-close-scrim" aria-hidden="true"></div>'
      + '<div class="lx-wrap lx-close-in">'
      + '<p class="lx-kicker lx-kicker-c">Start today</p><h2 class="lx-h2 lx-close-h">Let your work <em>speak for you.</em></h2><p class="lx-close-m">Your reputation should travel as far as your skills do.</p>'
      + '<div class="lx-cta lx-cta-c">' + lpStore('') + '<div class="lx-cta-2"><a class="lp-btn lx-btn-glass" href="#/auth" data-action="lp-join">Sign in / Create your Passport</a><a class="lx-demo" href="/?demo=1">Try Demo Mode <span aria-hidden="true">→</span></a></div></div>'
      + '</div></section>';

    const foot = '<footer class="lp-foot lx-foot"><div class="lp-wrap lp-foot-in">'
      + '<a class="lp-brand" href="/" aria-label="Kallus home">' + LP_LOGO + '<span class="wordmark">KALLUS</span></a>'
      + '<nav class="lp-foot-l" aria-label="Footer"><a href="/">Home</a><a href="/#/schools">For trade schools</a><a href="/#/help">How Kallus works</a><a href="/support">Help</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav>'
      + '<p class="lp-foot-c">Kallus · The Work Passport for the trades</p>'
      + '</div></footer>';

    return '<div class="lp lx">' + nav + '<main class="lp-main">' + hero + showcase + pass + eco + close + '</main>' + foot + '</div>';
  }

  VIEWS.landing = viewLanding;
  BARE.push('landing');

  const baseChrome = renderChrome;
  renderChrome = function () {
    baseChrome();
    const on = S.route === 'landing';
    document.body.classList.toggle('lp-on', on);
    if (on) { document.body.classList.add('bare'); ['top', 'tabbar', 'side', 'aside'].forEach((id) => (document.getElementById(id).style.display = 'none')); document.getElementById('view').classList.add('bare'); }
  };

  Object.assign(ACTIONS, {
    'lp-signin': () => { S.authTab = 'signin'; S.authMsg = null; go('#/auth'); },
    'lp-join': () => { S.authTab = 'signup'; S.authMsg = null; go('#/auth'); },
  });

  // Signed-out auth screen: a way back to the landing page (not on invite screens, which should stay focused on the crew).
  const baseAuth = viewAuth;
  viewAuth = function () {
    const h = baseAuth();
    if (S.invite || S.refPv) return h;
    return '<div class="lp-back"><a href="/">' + lpIc('back') + ' Back to Kallus</a></div>' + h;
  };
  VIEWS.auth = viewAuth;

  // In-page anchors on the landing page (#how) are not app routes.
  window.addEventListener('hashchange', () => { if (S.route === 'landing' && /^#[a-z]+$/.test(location.hash)) { const el = document.getElementById(location.hash.slice(1)); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
  // v94: direct load of /#showcase or /#passport scrolls to that section once the landing page has rendered.
  const lxScrollToHash = () => { if (S.route !== 'landing' || !/^#[a-z]+$/.test(location.hash)) return; const el = document.getElementById(location.hash.slice(1)); if (el) requestAnimationFrame(() => el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })); };
  window.addEventListener('load', () => setTimeout(lxScrollToHash, 80));
  if (document.readyState === 'complete') setTimeout(lxScrollToHash, 80);
}


// v99: Real client-side Passport PDF generator (iOS standalone PWA safe — never calls window.print())
// and 1200x630 crew OG share card builder for new crew photo uploads.
function buildMultiPagePdf(jpegs) {
  const enc = new TextEncoder(), parts = [], offs = [];
  let len = 0;
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, body) => { offs[n] = len; push(n + ' 0 obj\n' + body + '\nendobj\n'); };
  const nPages = jpegs.length;
  // Objects: 1=Catalog, 2=Pages, then for each page i (0..nPages-1): pageObj=3+i*3, imgObj=4+i*3, contentObj=5+i*3
  const kids = [];
  for (let i = 0; i < nPages; i++) kids.push((3 + i * 3) + ' 0 R');
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, '<</Type/Catalog/Pages 2 0 R>>');
  obj(2, '<</Type/Pages/Kids[' + kids.join(' ') + ']/Count ' + nPages + '>>');
  for (let i = 0; i < nPages; i++) {
    const { bytes, w, h } = jpegs[i];
    const pId = 3 + i * 3, imId = 4 + i * 3, cId = 5 + i * 3;
    obj(pId, '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</XObject<</Im0 ' + imId + ' 0 R>>>>/Contents ' + cId + ' 0 R>>');
    offs[imId] = len;
    push(imId + ' 0 obj\n<</Type/XObject/Subtype/Image/Width ' + w + '/Height ' + h + '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ' + bytes.length + '>>\nstream\n');
    push(bytes);
    push('\nendstream\nendobj\n');
    const cs = 'q 612 0 0 792 0 0 cm /Im0 Do Q';
    obj(cId, '<</Length ' + cs.length + '>>\nstream\n' + cs + '\nendstream');
  }
  const total = 3 + nPages * 3;
  const xr = len;
  push('xref\n0 ' + total + '\n0000000000 65535 f \n');
  for (let i = 1; i < total; i++) push(String(offs[i]).padStart(10, '0') + ' 00000 n \n');
  push('trailer\n<</Size ' + total + '/Root 1 0 R>>\nstartxref\n' + xr + '\n%%EOF');
  const out = new Uint8Array(len);
  let pos = 0;
  parts.forEach((b) => { out.set(b, pos); pos += b.length; });
  return new Blob([out], { type: 'application/pdf' });
}

async function exportPassportPdf() {
  const isShared = S.route === 'share' && S.shared && S.shared.state === 'ok';
  if (!isShared && (!S.me || !S.pp)) { toast('Open your Passport first to save as PDF', true); return; }

  const p = isShared ? (S.shared.profile || {}) : S.me;
  const pp = isShared ? null : S.pp;
  const vis = isShared ? null : (pp.visibility || {});
  const showWork = isShared ? !!(S.shared.work && S.shared.work.entries?.length) : vis.work !== false;
  const showCreds = isShared ? !!(S.shared.credentials && S.shared.credentials.length) : vis.credentials !== false;
  const showHist = isShared ? !!(S.shared.history && S.shared.history.length) : vis.work_history !== false;
  const showContact = isShared ? !!S.shared.contact : vis.contact === true;

  const workList = showWork ? (isShared ? (S.shared.work?.entries || []) : (pp.work || [])) : [];
  const credList = showCreds ? (isShared ? (S.shared.credentials || []) : (pp.credentials || [])) : [];
  const histList = showHist ? (isShared ? (S.shared.history || []) : (pp.engagements || []).map((g) => {
    const ents = (pp.entries || []).filter((e) => e.engagementId === g.id);
    const confirmed = ents.filter((e) => e.status === 'confirmed').reduce((n, e) => n + Number(e.hours || 0), 0);
    const logged = ents.reduce((n, e) => n + Number(e.hours || 0), 0);
    const foremen = [...new Set(ents.filter((e) => e.status === 'confirmed' && e.confirmedByName).map((e) => e.confirmedByName))];
    return { ...g, confirmed, logged, foremen };
  })) : [];

  let toolList = [];
  if (!isShared) {
    if (S.tl && Array.isArray(S.tl.items)) toolList = S.tl.items.filter((t) => t.visible !== false);
    else if (KallusAPI?.adapter?.tlList && meId()) {
      const td = await KallusAPI.adapter.tlList(meId(), meId()).catch(() => null);
      if (td && Array.isArray(td.items)) toolList = td.items.filter((t) => t.visible !== false);
    }
  }

  const contact = showContact
    ? (isShared ? S.shared.contact : { email: S.session?.user?.email || p.email || '', phone: p.phone || '' })
    : null;

  const stats = isShared
    ? (S.shared.work?.stats || Domain.portfolio(workList, p.joinedAt))
    : Domain.portfolio(pp.work || [], p.joinedAt);
  const verified = !!(p.badge && p.badge.verified);
  const shareUrl = isShared ? location.href : profileLink(p.id || meId(), p.handle);
  const shortUrl = isShared
    ? ('kallus.app' + (p.handle ? '/@' + p.handle : ''))
    : (p.handle && HANDLE_OK.test(p.handle) ? 'kallus.app/@' + p.handle : 'kallus.app/u/' + String(p.id || meId() || '').slice(0, 8));

  const W = 1700, H = 2200, M = 96, CW = W - M * 2, FOOTER_Y = H - 108, SAFE_BOT = H - 154;
  const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  const DARK = '#11100d', INK = '#181612', MUTED = '#5e584d', GOLD = '#b58d3d', GOLD_LT = '#d4b064', LINE = '#e5dfd2', CARD = '#faf8f3', OK_BG = '#e8f5ee', OK_TX = '#1d6b43';

  const pages = [];
  let cv, c, y = 0;

  const rrect = (ctx, x, ry, w, h, r) => {
    ctx.beginPath();
    ctx.moveTo(x + r, ry);
    ctx.arcTo(x + w, ry, x + w, ry + h, r);
    ctx.arcTo(x + w, ry + h, x, ry + h, r);
    ctx.arcTo(x, ry + h, x, ry, r);
    ctx.arcTo(x, ry, x + w, ry, r);
    ctx.closePath();
  };

  const drawEmblem = (ctx, cx, cy, r) => {
    ctx.save();
    ctx.strokeStyle = GOLD_LT;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy);
    ctx.closePath(); ctx.stroke();
    ctx.fillStyle = GOLD_LT;
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.52, cy + r * 0.34); ctx.lineTo(cx - r * 0.08, cy - r * 0.38); ctx.lineTo(cx + r * 0.38, cy + r * 0.34);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.24, cy - r * 0.12); ctx.lineTo(cx - r * 0.08, cy - r * 0.38); ctx.lineTo(cx + r * 0.08, cy - r * 0.12);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#9a7732';
    ctx.beginPath();
    ctx.moveTo(cx + r * 0.1, cy + r * 0.34); ctx.lineTo(cx + r * 0.34, cy - r * 0.06); ctx.lineTo(cx + r * 0.56, cy + r * 0.34);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  };

  const wrapLines = (ctx, text, maxW, maxLines = 12) => {
    const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    if (!words.length) return [];
    const lines = [];
    let cur = '';
    for (const w of words) {
      const test = cur ? cur + ' ' + w : w;
      if (ctx.measureText(test).width <= maxW) { cur = test; }
      else {
        if (cur) lines.push(cur);
        cur = w;
        if (lines.length >= maxLines) break;
      }
    }
    if (cur && lines.length < maxLines) lines.push(cur);
    if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
      let last = lines[maxLines - 1];
      while (last.length > 3 && ctx.measureText(last + '…').width > maxW) last = last.slice(0, -1);
      lines[maxLines - 1] = last + '…';
    }
    return lines;
  };

  const todayStr = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

  const newPage = (first) => {
    cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    c = cv.getContext('2d');
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, W, H);
    pages.push(cv);
    if (first) {
      // Dark-gold Kallus brand header
      c.fillStyle = DARK;
      c.fillRect(0, 0, W, 150);
      c.fillStyle = GOLD_LT;
      c.fillRect(0, 150, W, 6);
      drawEmblem(c, M + 30, 75, 28);
      c.fillStyle = GOLD_LT;
      c.font = '800 34px ' + SANS;
      c.textBaseline = 'middle';
      c.fillText('K A L L U S', M + 78, 66);
      c.fillStyle = '#a8a092';
      c.font = '600 18px ' + SANS;
      c.fillText(isShared ? 'SHARED WORK PASSPORT' : 'WORK PASSPORT', M + 78, 102);

      // Right side: verified badge + date
      c.textAlign = 'right';
      if (verified) {
        const lbl = '✓  VERIFIED TRADESPERSON';
        c.font = '700 19px ' + SANS;
        const pw = c.measureText(lbl).width + 36;
        rrect(c, W - M - pw, 40, pw, 40, 20);
        c.fillStyle = '#2b2416'; c.fill();
        c.strokeStyle = GOLD_LT; c.lineWidth = 2; c.stroke();
        c.fillStyle = '#f0d596';
        c.textAlign = 'center';
        c.fillText(lbl, W - M - pw / 2, 60);
      }
      c.textAlign = 'right';
      c.fillStyle = '#9c9486';
      c.font = '500 19px ' + SANS;
      c.fillText('Generated ' + todayStr + (LIVE ? '' : '  ·  Demo'), W - M, verified ? 106 : 75);
      c.textAlign = 'left';
      y = 204;
    } else {
      // Continuation header
      c.fillStyle = DARK;
      c.fillRect(0, 0, W, 86);
      c.fillStyle = GOLD_LT;
      c.fillRect(0, 86, W, 4);
      drawEmblem(c, M + 18, 43, 18);
      c.fillStyle = GOLD_LT;
      c.font = '700 22px ' + SANS;
      c.textBaseline = 'middle';
      c.fillText('KALLUS WORK PASSPORT', M + 50, 43);
      c.textAlign = 'right';
      c.fillStyle = '#d6cfc2';
      c.font = '600 22px ' + SANS;
      c.fillText(String(p.displayName || ''), W - M, 43);
      c.textAlign = 'left';
      y = 136;
    }
  };

  const ensureSpace = (needed) => { if (y + needed > SAFE_BOT) newPage(false); };

  const sectionHead = (title, countStr) => {
    ensureSpace(180);
    y += 14;
    c.fillStyle = GOLD;
    c.fillRect(M, y + 6, 8, 28);
    c.fillStyle = INK;
    c.font = '800 28px ' + SANS;
    c.textBaseline = 'top';
    c.fillText(title, M + 22, y + 4);
    if (countStr) {
      c.textAlign = 'right';
      c.fillStyle = MUTED;
      c.font = '600 20px ' + SANS;
      c.fillText(countStr, W - M, y + 10);
      c.textAlign = 'left';
    }
    y += 48;
    c.strokeStyle = LINE;
    c.lineWidth = 2;
    c.beginPath(); c.moveTo(M, y); c.lineTo(W - M, y); c.stroke();
    y += 20;
  };

  newPage(true);

  // ---- Identity Hero + QR Code ----
  const qrBoxSize = 250;
  const qrX = W - M - qrBoxSize;
  const qrY = y;
  const leftW = qrX - M - 40;

  // Draw QR Card on right
  rrect(c, qrX, qrY, qrBoxSize, qrBoxSize + 44, 18);
  c.fillStyle = CARD; c.fill();
  c.strokeStyle = LINE; c.lineWidth = 2; c.stroke();
  try {
    if (typeof qrcode === 'function') {
      const q = qrcode(0, 'M');
      q.addData(shareUrl);
      q.make();
      const n = q.getModuleCount();
      const pad = 18;
      const cell = Math.floor((qrBoxSize - pad * 2) / n);
      const sz = cell * n;
      const ox = qrX + Math.floor((qrBoxSize - sz) / 2);
      const oy = qrY + Math.floor((qrBoxSize - sz) / 2);
      c.fillStyle = '#ffffff';
      c.fillRect(ox - 8, oy - 8, sz + 16, sz + 16);
      c.fillStyle = '#11100d';
      for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (q.isDark(r, col)) c.fillRect(ox + col * cell, oy + r * cell, cell, cell);
    }
  } catch {}
  c.fillStyle = MUTED;
  c.font = '600 17px ' + SANS;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  let dispUrl = shortUrl;
  while (dispUrl.length > 10 && c.measureText(dispUrl).width > qrBoxSize - 20) dispUrl = dispUrl.slice(0, -1);
  c.fillText(dispUrl, qrX + qrBoxSize / 2, qrY + qrBoxSize + 18);
  c.textAlign = 'left';

  // Left identity text
  c.textBaseline = 'top';
  c.fillStyle = INK;
  c.font = '800 54px ' + SANS;
  const nameStr = String(p.displayName || 'Kallus Member');
  c.fillText(nameStr, M, y);
  let ly = y + 68;

  const subParts = [
    p.handle ? '@' + p.handle : '',
    p.title || (p.trade && tradeLabel(p.trade)) || '',
    [p.city, p.region].filter(Boolean).join(', '),
  ].filter(Boolean);
  c.fillStyle = MUTED;
  c.font = '600 25px ' + SANS;
  for (const line of wrapLines(c, subParts.join('  ·  '), leftW, 2)) {
    c.fillText(line, M, ly);
    ly += 34;
  }

  const ws = [typeof workLine === 'function' ? workLine(p) : '', p.hiring ? 'Hiring' : ''].filter(Boolean).join('  ·  ');
  if (ws) {
    ly += 6;
    c.fillStyle = GOLD;
    c.font = '700 22px ' + SANS;
    c.fillText(ws, M, ly);
    ly += 32;
  }

  if (p.bio) {
    ly += 10;
    c.fillStyle = '#2f2b24';
    c.font = '400 23px ' + SANS;
    for (const line of wrapLines(c, p.bio, leftW, 3)) {
      c.fillText(line, M, ly);
      ly += 32;
    }
  }

  y = Math.max(ly + 16, qrY + qrBoxSize + 64);

  // ---- Summary Metrics Bar ----
  const metricItems = [
    { val: String(stats.entries || workList.length || 0), lbl: 'Finished jobs' },
    { val: String(stats.towns || 0), lbl: 'Towns / sites' },
    { val: String(stats.vouched || 0), lbl: 'Vouched jobs' },
    isShared && S.shared.hours
      ? { val: fmtH(S.shared.hours.confirmedHoursTotal || 0), lbl: 'Vouched hrs' }
      : { val: String(credList.length), lbl: 'Licenses & certs' },
  ];
  rrect(c, M, y, CW, 114, 16);
  c.fillStyle = CARD; c.fill();
  c.strokeStyle = LINE; c.lineWidth = 2; c.stroke();
  const colW = CW / metricItems.length;
  metricItems.forEach((m, i) => {
    const cx = M + colW * i + colW / 2;
    if (i > 0) {
      c.strokeStyle = LINE; c.lineWidth = 2;
      c.beginPath(); c.moveTo(M + colW * i, y + 22); c.lineTo(M + colW * i, y + 92); c.stroke();
    }
    c.textAlign = 'center';
    c.textBaseline = 'top';
    c.fillStyle = INK;
    c.font = '800 38px ' + SANS;
    c.fillText(m.val, cx, y + 18);
    c.fillStyle = MUTED;
    c.font = '600 18px ' + SANS;
    c.fillText(m.lbl, cx, y + 68);
  });
  c.textAlign = 'left';
  y += 144;

  // ---- Finished Work / Highlights ----
  if (workList.length) {
    sectionHead('Finished work & verified highlights', workList.length + (workList.length === 1 ? ' entry' : ' entries'));
    for (const w of workList) {
      c.font = '600 23px ' + SANS;
      const descLines = wrapLines(c, w.description || 'Completed job', CW - 54, 4);
      const metaParts = [
        w.trade && tradeLabel(w.trade) ? tradeLabel(w.trade) : '',
        w.city || '',
        w.completedOn ? fmtDate(w.completedOn, { month: 'short', year: 'numeric' }) : '',
      ].filter(Boolean);
      const badges = [];
      if (w.vouched) badges.push('✓ Vouched' + (w.vouchedByName ? ' by ' + w.vouchedByName : ''));
      if (w.companyConfirmed && w.companyName) badges.push('✓ Confirmed by ' + w.companyName);
      const vouchNote = w.vouchNote ? '“' + w.vouchNote + '”' : '';
      const cardH = 34 + descLines.length * 32 + 28 + (badges.length ? 38 : 0) + (vouchNote ? 28 : 0);
      ensureSpace(cardH + 16);

      rrect(c, M, y, CW, cardH, 14);
      c.fillStyle = CARD; c.fill();
      c.strokeStyle = LINE; c.lineWidth = 1.5; c.stroke();
      c.fillStyle = w.vouched || w.companyConfirmed ? '#2b8a57' : GOLD_LT;
      rrect(c, M, y, 8, cardH, 4); c.fill();

      let cy = y + 18;
      c.fillStyle = INK;
      c.font = '600 23px ' + SANS;
      c.textBaseline = 'top';
      for (const ln of descLines) { c.fillText(ln, M + 28, cy); cy += 32; }

      c.fillStyle = MUTED;
      c.font = '500 19px ' + SANS;
      c.fillText(metaParts.join('  ·  ') || 'Finished work', M + 28, cy + 2);
      cy += 30;

      if (badges.length) {
        let bx = M + 28;
        c.font = '700 17px ' + SANS;
        for (const b of badges) {
          const bw = c.measureText(b).width + 24;
          rrect(c, bx, cy, bw, 30, 15);
          c.fillStyle = OK_BG; c.fill();
          c.fillStyle = OK_TX;
          c.textBaseline = 'middle';
          c.fillText(b, bx + 12, cy + 15);
          bx += bw + 10;
        }
        c.textBaseline = 'top';
        cy += 36;
      }
      if (vouchNote) {
        c.fillStyle = MUTED;
        c.font = 'italic 18px ' + SANS;
        const vn = wrapLines(c, vouchNote, CW - 56, 1)[0] || '';
        c.fillText(vn, M + 28, cy);
      }
      y += cardH + 14;
    }
  }

  // ---- Licenses & Certifications ----
  if (credList.length) {
    sectionHead('Licenses & certifications', credList.length + (credList.length === 1 ? ' credential' : ' credentials'));
    for (const cr of credList) {
      ensureSpace(78);
      const st = Domain.credState(cr);
      rrect(c, M, y, CW, 68, 12);
      c.fillStyle = '#ffffff'; c.fill();
      c.strokeStyle = LINE; c.lineWidth = 1.5; c.stroke();

      c.fillStyle = INK;
      c.font = '700 22px ' + SANS;
      c.textBaseline = 'top';
      c.fillText(String(cr.name || ''), M + 22, y + 12);

      c.fillStyle = MUTED;
      c.font = '500 18px ' + SANS;
      const sub = [cr.issuer, cr.number ? '#' + cr.number : ''].filter(Boolean).join('  ·  ');
      if (sub) c.fillText(sub, M + 22, y + 40);

      const pillTxt = String(st.label || 'Active');
      c.font = '700 17px ' + SANS;
      const pw = c.measureText(pillTxt).width + 26;
      rrect(c, W - M - 20 - pw, y + 18, pw, 32, 16);
      c.fillStyle = st.cls === 'ok' ? OK_BG : CARD; c.fill();
      c.fillStyle = st.cls === 'ok' ? OK_TX : MUTED;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(pillTxt, W - M - 20 - pw / 2, y + 34);
      c.textAlign = 'left';
      y += 78;
    }
  }

  // ---- Tools & Kit ----
  if (toolList.length) {
    sectionHead('Tools & kit', toolList.length + (toolList.length === 1 ? ' tool' : ' tools'));
    const halfW = Math.floor((CW - 20) / 2);
    for (let i = 0; i < toolList.length; i += 2) {
      ensureSpace(72);
      for (let j = 0; j < 2 && i + j < toolList.length; j++) {
        const t = toolList[i + j];
        const tx = M + j * (halfW + 20);
        rrect(c, tx, y, halfW, 60, 10);
        c.fillStyle = CARD; c.fill();
        c.strokeStyle = LINE; c.lineWidth = 1.5; c.stroke();
        c.fillStyle = INK;
        c.font = '700 20px ' + SANS;
        c.textBaseline = 'top';
        const label = [t.brand, t.name || t.model].filter(Boolean).join(' ');
        const l1 = wrapLines(c, label || 'Tool', halfW - 32, 1)[0] || '';
        c.fillText(l1, tx + 16, y + 10);
        c.fillStyle = MUTED;
        c.font = '500 17px ' + SANS;
        const cat = [t.category, t.notes].filter(Boolean).join(' · ');
        if (cat) c.fillText(wrapLines(c, cat, halfW - 32, 1)[0] || '', tx + 16, y + 36);
      }
      y += 72;
    }
  }

  // ---- Work History ----
  if (histList.length) {
    sectionHead('Work history', histList.length + (histList.length === 1 ? ' role' : ' roles'));
    for (const g of histList) {
      ensureSpace(88);
      rrect(c, M, y, CW, 76, 12);
      c.fillStyle = '#ffffff'; c.fill();
      c.strokeStyle = LINE; c.lineWidth = 1.5; c.stroke();
      c.fillStyle = INK;
      c.font = '700 22px ' + SANS;
      c.textBaseline = 'top';
      c.fillText([g.role, g.employerName].filter(Boolean).join('  ·  '), M + 22, y + 13);
      const dates = (g.startedOn ? fmtDate(g.startedOn, { month: 'short', year: 'numeric' }) : '') + (g.startedOn ? ' – ' + (g.endedOn ? fmtDate(g.endedOn, { month: 'short', year: 'numeric' }) : 'Present') : '');
      const sub = [g.city, dates, g.foremen && g.foremen.length ? 'Vouched by ' + g.foremen.join(', ') : ''].filter(Boolean).join('  ·  ');
      c.fillStyle = MUTED;
      c.font = '500 18px ' + SANS;
      c.fillText(wrapLines(c, sub, CW - 260, 1)[0] || '', M + 22, y + 43);

      c.textAlign = 'right';
      if (g.confirmed) {
        c.fillStyle = OK_TX; c.font = '700 19px ' + SANS;
        c.fillText(fmtH(g.confirmed) + ' hrs vouched', W - M - 22, y + 16);
      }
      const rep = (g.logged || 0) + (g.priorReportedHours || 0);
      if (rep) {
        c.fillStyle = MUTED; c.font = '500 17px ' + SANS;
        c.fillText(fmtH(rep) + ' hrs reported', W - M - 22, y + 44);
      }
      c.textAlign = 'left';
      y += 88;
    }
  }

  // ---- Contact Details (only when enabled) ----
  if (contact && (contact.email || contact.phone)) {
    sectionHead('Contact details', '');
    ensureSpace(64);
    c.fillStyle = INK;
    c.font = '600 22px ' + SANS;
    c.textBaseline = 'top';
    c.fillText([contact.email, contact.phone].filter(Boolean).join('   ·   '), M, y);
    y += 42;
  }

  // ---- Footers on every page ----
  const totalPages = pages.length;
  pages.forEach((pg, idx) => {
    const pc = pg.getContext('2d');
    pc.strokeStyle = LINE; pc.lineWidth = 2;
    pc.beginPath(); pc.moveTo(M, FOOTER_Y - 14); pc.lineTo(W - M, FOOTER_Y - 14); pc.stroke();
    pc.fillStyle = MUTED;
    pc.font = '500 16px ' + SANS;
    pc.textBaseline = 'top';
    pc.textAlign = 'left';
    pc.fillText('“Vouched” = backed by another Kallus member · “Verified” = confirmed email + finished jobs with photos · Verify licenses with issuer.', M, FOOTER_Y);
    pc.textAlign = 'right';
    pc.fillStyle = GOLD;
    pc.font = '700 17px ' + SANS;
    pc.fillText('kallus.app   ·   Page ' + (idx + 1) + ' of ' + totalPages, W - M, FOOTER_Y);
  });

  // ---- Encode pages to JPEG and assemble real %PDF-1.4 ----
  const toJpg = (canvas) => new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('PDF render failed'))), 'image/jpeg', 0.90));
  const jpegs = [];
  for (const pg of pages) {
    const b = await toJpg(pg);
    jpegs.push({ bytes: new Uint8Array(await b.arrayBuffer()), w: pg.width, h: pg.height });
  }
  const pdfBlob = buildMultiPagePdf(jpegs);
  const slug = String(p.handle || p.displayName || 'worker').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'worker';
  const fileName = 'kallus-passport-' + slug + '.pdf';
  const title = (p.displayName ? p.displayName + ' — ' : '') + 'Kallus Work Passport';

  // Deliver cleanly: Web Share API with File on iOS standalone PWA / mobile / native when available, fallback to Blob download
  const file = new File([pdfBlob], fileName, { type: 'application/pdf' });
  const isStandalone = !!(window.navigator?.standalone || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches));
  const isTouch = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  const isCap = !!(window.Capacitor && ((typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) || window.Capacitor.isNative === true));

  if ((isStandalone || isTouch || isCap) && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }

  const u = URL.createObjectURL(pdfBlob);
  const a = document.createElement('a');
  a.href = u;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 20000);
  toast('Passport PDF saved (' + totalPages + (totalPages === 1 ? ' page)' : ' pages)'));
}

async function loadCardImageSafe(src) {
  if (!src) return null;
  let objUrl = null;
  try {
    let target = src;
    if (!/^data:|^blob:/.test(src)) {
      const resp = await fetch(src, { credentials: 'omit' });
      if (!resp.ok) return null;
      const blob = await resp.blob();
      objUrl = URL.createObjectURL(blob);
      target = objUrl;
    }
    return await new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = rej;
      im.src = target;
    });
  } catch { return null; }
  finally { if (objUrl) URL.revokeObjectURL(objUrl); }
}

function fitCardLine(ctx, text, maxW) {
  let s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (ctx.measureText(s).width <= maxW) return s;
  while (s.length > 2 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1).trimEnd();
  return s + '…';
}

async function buildCrewShareCardBlob(crew, photoSrc) {
  const img = await loadCardImageSafe(photoSrc);
  const W = 1200, H = 630;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  c.fillStyle = '#0d0c0a'; c.fillRect(0, 0, W, H);
  // Subtle glow behind medallion
  const cx = 286, cy = 315;
  const grad = c.createRadialGradient(cx, cy, 40, cx, cy, 310);
  grad.addColorStop(0, 'rgba(201,164,92,0.16)'); grad.addColorStop(1, 'rgba(201,164,92,0)');
  c.fillStyle = grad; c.fillRect(0, 0, 620, H);
  // Frame + top accent
  c.strokeStyle = '#342c1e'; c.lineWidth = 2;
  c.beginPath(); c.roundRect(24, 24, W - 48, H - 48, 24); c.stroke();
  c.fillStyle = '#c9a45c'; c.fillRect(64, 24, 240, 5);
  // Circular photo or Kallus emblem medallion
  const r = 194;
  if (img && (img.naturalWidth || img.width) > 0) {
    c.save();
    c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.closePath(); c.clip();
    const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const inset = Math.round(side * 0.06);
    const sx = Math.round(((img.naturalWidth || img.width) - side) / 2) + inset;
    const sy = Math.round(((img.naturalHeight || img.height) - side) / 2) + inset;
    c.drawImage(img, sx, sy, side - inset * 2, side - inset * 2, cx - r, cy - r, r * 2, r * 2);
    c.restore();
  } else {
    const mg = c.createRadialGradient(cx, cy - 30, 20, cx, cy, r);
    mg.addColorStop(0, '#2a2215'); mg.addColorStop(1, '#120f0a');
    c.fillStyle = mg;
    c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
    c.strokeStyle = 'rgba(201,164,92,0.32)'; c.lineWidth = 2;
    c.beginPath(); c.arc(cx, cy, r - 18, 0, Math.PI * 2); c.stroke();
    const initial = (String(crew.name || 'K').trim().charAt(0) || 'K').toUpperCase();
    c.fillStyle = '#e5c176'; c.font = '800 148px ' + SANS; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(initial, cx, cy - 6);
    c.fillStyle = '#a88c52'; c.font = '700 18px ' + SANS;
    c.fillText('K A L L U S', cx, cy + 104);
    c.textAlign = 'left';
  }
  c.strokeStyle = '#c9a45c'; c.lineWidth = 4;
  c.beginPath(); c.arc(cx, cy, r + 7, 0, Math.PI * 2); c.stroke();
  // Text right column
  const rx = 540, maxW = W - 76 - rx;
  c.fillStyle = '#d6b26c'; c.font = '800 26px ' + SANS; c.textBaseline = 'top';
  c.fillText('K A L L U S', rx, 102);
  const isSchool = !!(crew.is_school_cohort || crew.crew_type === 'school_cohort');
  const pill = isSchool ? 'SCHOOL COHORT' : (crew.kind === 'passion' ? 'PASSION CREW' : 'CREW');
  c.font = '700 15px ' + SANS;
  const pw = c.measureText(pill).width + 26;
  c.fillStyle = '#261f13'; c.beginPath(); c.roundRect(rx + 188, 100, pw, 30, 15); c.fill();
  c.strokeStyle = '#c9a45c'; c.lineWidth = 1; c.stroke();
  c.fillStyle = '#ebcc8c'; c.textBaseline = 'middle'; c.fillText(pill, rx + 201, 115);
  // Crew name with automatic font scaling so it never clips
  const rawName = String(crew.name || 'Crew').replace(/\s+/g, ' ').trim();
  let nameSize = 68;
  for (const sz of [68, 60, 52, 46, 40]) {
    c.font = '800 ' + sz + 'px ' + SANS;
    nameSize = sz;
    if (c.measureText(rawName).width <= maxW) break;
  }
  c.textBaseline = 'top'; c.fillStyle = '#faf8f3'; c.font = '800 ' + nameSize + 'px ' + SANS;
  c.fillText(fitCardLine(c, rawName, maxW), rx, 174 + Math.round((68 - nameSize) * 0.45));
  const tLbl = !isSchool && crew.trade && typeof tradeLabel === 'function' ? tradeLabel(crew.trade) : '';
  const sub = [crew.school_name, tLbl, crew.region].filter(Boolean).join('  ·  ');
  if (sub) {
    c.fillStyle = '#c6c0b4'; c.font = '500 26px ' + SANS;
    c.fillText(fitCardLine(c, sub, maxW), rx, 268);
  }
  if (crew.description) {
    c.fillStyle = '#d6b26c'; c.font = '600 28px ' + SANS;
    c.fillText(fitCardLine(c, '“' + String(crew.description).replace(/\s+/g, ' ').trim() + '”', maxW), rx, 326);
  }
  c.strokeStyle = '#342c1e'; c.lineWidth = 2; c.beginPath(); c.moveTo(rx, 420); c.lineTo(W - 76, 420); c.stroke();
  c.fillStyle = '#a59e91'; c.font = '500 20px ' + SANS;
  c.fillText(isSchool ? 'Join this cohort on Kallus' : 'Join this crew on Kallus', rx, 448);
  c.fillStyle = '#d6b26c'; c.font = '600 21px ' + SANS;
  c.fillText(fitCardLine(c, 'kallus.app/crews/' + String(crew.slug || '').toLowerCase(), maxW), rx, 486);
  return new Promise((res) => cv.toBlob((b) => res(b), 'image/jpeg', 0.90));
}

async function resolveCrewAvatarForCard(crew) {
  const av = crew && (crew.avatar_url || crew.avatarUrl);
  if (!av) return null;
  if (/^data:image\//.test(av) || /^blob:/.test(av) || /^https?:\/\//.test(av)) return av;
  try {
    const sbClient = KallusAPI.adapter && KallusAPI.adapter.sb;
    if (LIVE && sbClient) {
      const { data } = await sbClient.storage.from('post-photos').createSignedUrl(av, 120);
      if (data && data.signedUrl) return data.signedUrl;
    }
  } catch {}
  return typeof pubUrl === 'function' ? pubUrl(av) : null;
}

async function refreshCrewShareCard(crew, explicitPhotoSrc) {
  if (!crew || !crew.id || !meId()) return null;
  try {
    const photoSrc = explicitPhotoSrc !== undefined ? explicitPhotoSrc : await resolveCrewAvatarForCard(crew);
    const blob = await buildCrewShareCardBlob(crew, photoSrc);
    if (!blob) return null;
    let payload = blob;
    if (!LIVE) {
      payload = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });
    }
    const r = await KallusAPI.setCrewCard(crew.id, meId(), payload);
    const cardUrl = r && r.card_url ? r.card_url : null;
    if (cardUrl) {
      crew.card_url = cardUrl;
      for (const x of (S.crews || [])) if (x.id === crew.id) x.card_url = cardUrl;
      if (S.crewPage && S.crewPage.id === crew.id) S.crewPage.card_url = cardUrl;
    }
    return r;
  } catch { return null; }
}

// v103: admin "Share Kallus" card. Lives only inside the admin view (#/admin opens only when LIVE && S.isAdmin), and is
// re-checked here, so non-admins and Demo Mode never see it. Canonical links are always https://kallus.app.
{
  const KS_HOME = 'https://kallus.app';
  const KS_TITLE = 'Kallus — For the ones who build it.';
  const KS_TEXT = 'Check out Kallus — the work passport and network for the trades.';
  const KS_LINKS = {
    home: { url: KS_HOME, title: KS_TITLE, text: KS_TEXT },
    schools: { url: KS_HOME + '/schools', title: 'Kallus for trade schools', text: 'Kallus for trade schools: give every student a work passport.' },
    appstore: { url: 'https://apps.apple.com/us/app/kallus/id6762303525', title: 'Kallus on the App Store', text: 'Get Kallus on the iPhone App Store.' },
  };
  const KS_QR_ICON = '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.2"/><path d="M13.5 13.5h3v3h-3zM20.5 13.5v.01M13.5 20.5v.01M17 20.5h3.5V17"/></svg>';
  const KS_EYE_ICON = '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/></svg>';
  const ksShareBtn = (k, cls) => '<button class="btn ' + cls + '" type="button" data-action="share-kallus" data-link="' + k + '" aria-label="Share ' + esc(KS_LINKS[k].url.replace(/^https?:\/\//, '')) + '">' + icon('i-send') + ' Share…</button>';
  const ksCopyBtn = (k, cls, label) => '<button class="btn ' + cls + '" type="button" data-action="copy" data-text="' + esc(KS_LINKS[k].url) + '" aria-label="Copy ' + esc(KS_LINKS[k].url) + '">' + icon('i-link') + ' ' + (label || 'Copy link') + '</button>';
  const ksRow = (k, name, shown) => '<div class="ks-row"><div class="ks-row-t"><b class="sm">' + name + '</b><span class="xs muted ks-url">' + shown + '</span></div><div class="ks-row-b">' + ksCopyBtn(k, 'small ghost', 'Copy') + ksShareBtn(k, 'small ghost') + '</div></div>';
  const ksCard = () => '<section class="card section adm-share" id="adm-share" aria-labelledby="adm-share-h">'
    + '<div class="row ks-head"><span class="cicon sm" aria-hidden="true">' + icon('i-send') + '</span><div class="grow" style="min-width:0"><h3 id="adm-share-h" style="margin:0">Share Kallus</h3><p class="xs muted" style="margin:2px 0 0">Share the Kallus website anytime. Only admins see this.</p></div></div>'
    + '<div class="ks-main"><div class="xs muted ks-lbl">Main website</div><div class="ks-home">kallus.app</div>'
    + '<div class="ks-grid">' + ksShareBtn('home', 'gold') + ksCopyBtn('home', '')
    + '<button class="btn" type="button" data-action="open-sheet" data-sheet="kallus-qr">' + KS_QR_ICON + ' QR code</button>'
    + '<a class="btn ghost" href="#/landing">' + KS_EYE_ICON + ' Preview</a></div></div>'
    + '<div class="ks-more">' + ksRow('schools', 'Trade schools', 'kallus.app/schools') + ksRow('appstore', 'iPhone App Store', 'apps.apple.com · Kallus') + '</div>'
    + '</section>';
  { const va = VIEWS.admin; VIEWS.admin = () => { const h = va(); if (!LIVE || !S.isAdmin) return h; const card = ksCard(); const i = h.indexOf('<div class="adm'); return i >= 0 ? h.slice(0, i) + card + h.slice(i) : card + h; }; }
  { const rs = renderSheet; renderSheet = (sh) => {
      if (sh && sh.key === 'kallus-qr') {
        if (!LIVE || !S.isAdmin) return '';
        return sheetHead('Share Kallus') + '<div class="stack" style="align-items:center;text-align:center">'
          + '<p class="sm muted" style="margin:0">Show this QR in person. Anyone can scan it with their phone camera to open the Kallus website.</p>'
          + '<div style="display:flex;justify-content:center">' + qr(KS_HOME, 'QR code that opens kallus.app', 'share-qr big') + '</div>'
          + '<div class="xs" style="font-family:var(--mono);word-break:break-all">' + KS_HOME + '</div>'
          + '<div class="row wrap" style="justify-content:center;gap:8px">' + ksCopyBtn('home', 'gold') + ksShareBtn('home', '') + '</div></div>';
      }
      return rs(sh);
    }; }
  ACTIONS['share-kallus'] = async (d) => {
    const l = KS_LINKS[d.link] || KS_LINKS.home;
    if (typeof navigator.share === 'function') { try { await navigator.share({ title: l.title, text: l.text, url: l.url }); } catch { /* dismissed */ } return; }
    await copyText(l.url);   // no Web Share: copy the link and toast "Copied"
  };
}
