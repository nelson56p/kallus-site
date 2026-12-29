// Kallus places: a small built-in town list (approximate coordinates) so Nearby and distance filters work
// without any outside lookup, plus the helpers that clean up whatever a user types.
// Format per row: town|state-or-region|lat|lng|country (blank country = US).
const RAW = `
Bozeman|MT|45.677|-111.043|
Belgrade|MT|45.776|-111.177|
Big Sky|MT|45.284|-111.368|
Livingston|MT|45.662|-110.561|
Billings|MT|45.783|-108.501|
Missoula|MT|46.872|-113.994|
Helena|MT|46.589|-112.039|
Great Falls|MT|47.506|-111.3|
Whitefish|MT|48.411|-114.338|
Butte|MT|46.004|-112.535|
Kalispell|MT|48.196|-114.313|
Havre|MT|48.55|-109.684|
Miles City|MT|46.408|-105.841|
Sidney|MT|47.717|-104.156|
Glendive|MT|47.105|-104.712|
Lewistown|MT|47.063|-109.428|
Dillon|MT|45.216|-112.637|
Hamilton|MT|46.246|-114.16|
Polson|MT|47.693|-114.163|
Columbia Falls|MT|48.373|-114.184|
Laurel|MT|45.669|-108.771|
Bigfork|MT|48.063|-114.07|
Three Forks|MT|45.892|-111.553|
Manhattan|MT|45.855|-111.33|
West Yellowstone|MT|44.662|-111.104|
Red Lodge|MT|45.186|-109.246|
Anaconda|MT|46.129|-112.943|
Deer Lodge|MT|46.396|-112.731|
Libby|MT|48.388|-115.556|
Cut Bank|MT|48.633|-112.327|
Conrad|MT|48.17|-111.945|
Wolf Point|MT|48.091|-105.64|
Hardin|MT|45.726|-107.612|
Choteau|MT|47.812|-112.183|
Townsend|MT|46.319|-111.521|
Big Timber|MT|45.833|-109.957|
Columbus|MT|45.634|-109.25|
Gardiner|MT|45.032|-110.708|
Ennis|MT|45.349|-111.731|
Stevensville|MT|46.51|-114.093|
Whitehall|MT|45.87|-112.1|
Lolo|MT|46.75|-114.082|
Boise|ID|43.615|-116.202|
Meridian|ID|43.612|-116.391|
Nampa|ID|43.541|-116.563|
Caldwell|ID|43.663|-116.687|
Idaho Falls|ID|43.492|-112.034|
Pocatello|ID|42.871|-112.446|
Coeur d'Alene|ID|47.678|-116.78|
Post Falls|ID|47.718|-116.952|
Twin Falls|ID|42.563|-114.461|
Lewiston|ID|46.417|-117.018|
Sandpoint|ID|48.277|-116.553|
Rexburg|ID|43.826|-111.79|
Driggs|ID|43.723|-111.111|
Ketchum|ID|43.681|-114.364|
Hailey|ID|43.52|-114.315|
Moscow|ID|46.732|-116.999|
Blackfoot|ID|43.19|-112.345|
McCall|ID|44.911|-116.099|
Jackson|WY|43.48|-110.762|
Casper|WY|42.867|-106.313|
Cheyenne|WY|41.14|-104.82|
Laramie|WY|41.311|-105.591|
Gillette|WY|44.291|-105.502|
Sheridan|WY|44.797|-106.956|
Rock Springs|WY|41.587|-109.202|
Riverton|WY|43.025|-108.381|
Evanston|WY|41.268|-110.963|
Buffalo|WY|44.348|-106.699|
Powell|WY|44.754|-108.757|
Lander|WY|42.833|-108.731|
Rawlins|WY|41.791|-107.239|
Thermopolis|WY|43.646|-108.213|
Green River|WY|41.528|-109.466|
Worland|WY|44.017|-107.955|
Douglas|WY|42.76|-105.382|
Torrington|WY|42.062|-104.185|
Cody|WY|44.526|-109.057|
Fargo|ND|46.877|-96.79|
West Fargo|ND|46.875|-96.9|
Bismarck|ND|46.808|-100.784|
Mandan|ND|46.826|-100.889|
Grand Forks|ND|47.925|-97.033|
Minot|ND|48.233|-101.296|
Williston|ND|48.147|-103.618|
Dickinson|ND|46.879|-102.789|
Watford City|ND|47.802|-103.282|
Jamestown|ND|46.91|-98.708|
Sioux Falls|SD|43.545|-96.731|
Rapid City|SD|44.081|-103.231|
Pierre|SD|44.368|-100.351|
Aberdeen|SD|45.465|-98.486|
Brookings|SD|44.311|-96.798|
Watertown|SD|44.899|-97.115|
Spearfish|SD|44.491|-103.86|
Mitchell|SD|43.71|-98.03|
Yankton|SD|42.871|-97.397|
Huron|SD|44.363|-98.214|
Sturgis|SD|44.41|-103.509|
Deadwood|SD|44.376|-103.73|
Spokane|WA|47.659|-117.426|
Spokane Valley|WA|47.673|-117.239|
Seattle|WA|47.606|-122.332|
Tacoma|WA|47.253|-122.444|
Yakima|WA|46.602|-120.505|
Kennewick|WA|46.211|-119.137|
Wenatchee|WA|47.423|-120.31|
Bellingham|WA|48.752|-122.479|
Vancouver|WA|45.639|-122.661|
Olympia|WA|47.038|-122.9|
Everett|WA|47.979|-122.202|
Walla Walla|WA|46.065|-118.343|
Pullman|WA|46.732|-117.18|
Portland|OR|45.515|-122.679|
Bend|OR|44.058|-121.315|
Eugene|OR|44.052|-123.087|
Medford|OR|42.327|-122.875|
Salem|OR|44.943|-123.035|
Pendleton|OR|45.672|-118.789|
Redmond|OR|44.272|-121.174|
La Grande|OR|45.325|-118.088|
Ontario|OR|44.027|-116.963|
Salt Lake City|UT|40.761|-111.891|
Provo|UT|40.234|-111.659|
Orem|UT|40.297|-111.695|
Ogden|UT|41.223|-111.974|
Logan|UT|41.737|-111.834|
St. George|UT|37.096|-113.568|
Park City|UT|40.646|-111.498|
Vernal|UT|40.455|-109.529|
Moab|UT|38.573|-109.549|
Cedar City|UT|37.677|-113.062|
Denver|CO|39.739|-104.99|
Colorado Springs|CO|38.834|-104.821|
Fort Collins|CO|40.585|-105.084|
Grand Junction|CO|39.064|-108.55|
Durango|CO|37.275|-107.88|
Boulder|CO|40.015|-105.27|
Pueblo|CO|38.254|-104.609|
Aspen|CO|39.191|-106.818|
Steamboat Springs|CO|40.485|-106.832|
Greeley|CO|40.423|-104.709|
Omaha|NE|41.257|-95.935|
Lincoln|NE|40.814|-96.703|
Scottsbluff|NE|41.866|-103.667|
North Platte|NE|41.124|-100.765|
Grand Island|NE|40.925|-98.342|
Kearney|NE|40.7|-99.082|
Reno|NV|39.53|-119.814|
Las Vegas|NV|36.17|-115.14|
Minneapolis|MN|44.978|-93.265|
Phoenix|AZ|33.448|-112.074|
Dallas|TX|32.777|-96.797|
Houston|TX|29.76|-95.37|
Midland|TX|31.997|-102.078|
Calgary|AB|51.045|-114.057|CA
Edmonton|AB|53.546|-113.494|CA
Lethbridge|AB|49.694|-112.833|CA
Vancouver|BC|49.283|-123.121|CA
Kelowna|BC|49.888|-119.496|CA
Cranbrook|BC|49.51|-115.769|CA
Fernie|BC|49.504|-115.063|CA
Saskatoon|SK|52.133|-106.67|CA
Regina|SK|50.445|-104.619|CA
Winnipeg|MB|49.895|-97.138|CA
Queenstown|Otago|-45.031|168.663|NZ
Christchurch|Canterbury|-43.532|172.636|NZ
Auckland|Auckland|-36.848|174.763|NZ
Wellington|Wellington|-41.286|174.776|NZ
`;
export const PLACES = RAW.trim().split('\n').map((l) => { const [city, region, lat, lng, country] = l.split('|'); return { city, region, lat: +lat, lng: +lng, country: country || '' }; });

const US_STATES = { alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY' };
const PROVINCES = { alberta: 'AB', 'british columbia': 'BC', manitoba: 'MB', saskatchewan: 'SK', ontario: 'ON', quebec: 'QC', 'new brunswick': 'NB', 'nova scotia': 'NS' };
const COUNTRIES = { 'united states': 'US', usa: 'US', 'united states of america': 'US', america: 'US', canada: 'CA', 'new zealand': 'NZ', nz: 'NZ', aotearoa: 'NZ', australia: 'AU', mexico: 'MX', 'united kingdom': 'GB', uk: 'GB', england: 'GB', ireland: 'IE' };
const LOWER_WORDS = new Set(['of', 'the', 'and', 'on', 'de', 'la', 'del']);
const collapse = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** "boise" -> "Boise", "coeur d'alene" -> "Coeur D'Alene" fixed to "Coeur d'Alene" via the town list, "st. george" -> "St. George". */
export function titleCase(s) {
  return collapse(s).toLowerCase().split(' ').map((w, i) => (i && LOWER_WORDS.has(w) ? w : w.replace(/(^|[-'’.(])([a-z])/g, (_, p, c) => p + c.toUpperCase()))).join(' ')
    .replace(/\bMc([a-z])/g, (_, c) => 'Mc' + c.toUpperCase());
}
export function normRegion(s) {
  const v = collapse(s).replace(/\./g, ''); if (!v) return '';
  if (v.length === 2) return v.toUpperCase();
  const k = v.toLowerCase(); return US_STATES[k] || PROVINCES[k] || titleCase(v);
}
export function normCountry(s) {
  const v = collapse(s); if (!v) return '';
  if (v.length === 2) return v.toUpperCase();
  return COUNTRIES[v.toLowerCase()] || titleCase(v);
}
const sameCountry = (a, b) => (a || 'US') === (b || 'US');
const norm = (s) => collapse(s).toLowerCase();

/** Find a town in the built-in list. Without a region, an unambiguous name still matches. */
export function findPlace(city, region = '', country = '') {
  const c = norm(city), r = normRegion(region), k = normCountry(country);
  if (!c) return null;
  const hits = PLACES.filter((p) => norm(p.city) === c && (!r || p.region === r) && (!k || sameCountry(p.country, k)));
  return hits.length === 1 || (r && hits.length) ? hits[0] : null;
}

/**
 * Turn whatever was typed into a clean place. Accepts "Boise, ID" in the town box.
 * Returns { city, region, country, lat, lng, error }. lat/lng are null for towns not in the list.
 */
export function resolvePlace({ city = '', region = '', country = '' } = {}, known = []) {
  let c = collapse(city), r = collapse(region), k = collapse(country);
  if (c.includes(',')) { const [a, b, d] = c.split(',').map(collapse); c = a; if (!r && b) r = b; if (!k && d) k = d; }
  if (!c) return { error: 'Enter your town' };
  const hit = findPlace(c, r, k) || known.find((p) => norm(p.city) === norm(c) && (!r || normRegion(r) === p.region) && p.lat != null);
  if (!r && hit) r = hit.region;
  if (!r) return { error: 'Add your state or province, like MT' };
  const reg = normRegion(r), cty = normCountry(k) || (hit && hit.country) || '';
  const place = findPlace(c, reg, cty) || known.find((p) => norm(p.city) === norm(c) && p.region === reg && p.lat != null) || null;
  const name = place ? place.city : titleCase(c);
  if (name.length > 80) return { error: 'That town name is too long' };
  return { city: name, region: reg, country: cty === 'US' ? '' : cty, lat: place?.lat ?? null, lng: place?.lng ?? null };
}

/** Typeahead: built-in towns first, then towns other users have entered. `extra` rows look like { city, region, country, lat, lng }. */
export function placeMatches(q, extra = [], limit = 8) {
  const s = norm(q.split(',')[0]); if (s.length < 1) return [];
  const out = [], seen = new Set();
  for (const p of [...PLACES, ...extra]) {
    if (!norm(p.city).startsWith(s)) continue;
    const key = `${norm(p.city)}|${normRegion(p.region || '')}|${normCountry(p.country || '') || 'US'}`; if (seen.has(key)) continue;
    seen.add(key); out.push(p); if (out.length >= limit) break;
  }
  return out;
}
export const placeLabel = (p) => `${p.city}, ${p.region}${p.country && p.country !== 'US' ? ', ' + p.country : ''}`;

/** Are two places close enough for `radius` miles? Uses coordinates when both have them; else same town, then same state/region. */
export function nearEnough(a, b, radius, nearbyMiles = 60) {
  if (!a || !b) return false;
  if (a.lat != null && b.lat != null && a.lng != null && b.lng != null) {
    const R = 3958.8, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h)) <= radius;
  }
  if (!a.region || norm(a.region) !== norm(b.region)) return false;
  return norm(a.city) === norm(b.city) || radius >= nearbyMiles;
}
