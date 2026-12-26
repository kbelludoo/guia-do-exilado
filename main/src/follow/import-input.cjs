'use strict';
// What the player pasted in the Minha build tab: a PoB code/XML or a link from a closed list of sites (https only).

const MAX_INPUT_CHARS = 4 * 1024 * 1024;
const MIN_POB_CODE_CHARS = 64;
const RE_POB_CODE = /^[A-Za-z0-9+/_=-]+$/;
const RE_ID = /^[A-Za-z0-9_-]{1,80}$/;
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RE_LOCALE = /^[a-z]{2}(?:-[a-z]{2})?$/i;
const MAX_SEGMENT_CHARS = 100;
// Mobalytics build names come from the title and can be long.
const RE_SLUG = new RegExp(`^[A-Za-z0-9_-]{1,${MAX_SEGMENT_CHARS}}$`);

// Every host the importers may contact, without "www.".
const HOSTS = Object.freeze({
  pobbin: 'pobb.in',
  pobcodes: 'pob.codes',
  pobcodesApi: 'api.pob.codes',
  ninja: 'poe.ninja',
  maxroll: 'maxroll.gg',
  maxrollPlanner: 'planners.maxroll.gg',
  mobalytics: 'mobalytics.gg',
  poevault: 'poe-vault.com',
  poevaultData: 'wp.icy-veins.com',
  poevaultStatic: 'static.icy-veins.com',
  poe2db: 'poe2db.tw',
  pastebin: 'pastebin.com',
  rentry: 'rentry.co',
});
const ALL_HOSTS = Object.freeze(Object.values(HOSTS));

function bareHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return h.startsWith('www.') ? h.slice(4) : h;
}

function hostAllowed(hostname, hosts = ALL_HOSTS) {
  return hosts.includes(bareHost(hostname));
}

function parseUrl(text) {
  let s = text;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) {
    if (!/^[\w.-]+\.[a-z]{2,}(?:[/?#]|$)/i.test(s)) return null;
    s = 'https://' + s;
  }
  let url;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  // Links copied as http are fetched over https anyway.
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.port) return null;
  return url;
}

function segmentsOf(url) {
  const out = [];
  for (const raw of url.pathname.split('/')) {
    if (!raw) continue;
    let seg;
    try {
      seg = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (!seg || seg === '.' || seg === '..' || seg.length > MAX_SEGMENT_CHARS || /[/\\\u0000-\u001f]/.test(seg)) return null;
    out.push(seg);
  }
  return out;
}

const enc = encodeURIComponent;
const paste = (sourceKind, host, rawUrl, url) => ({ kind: 'paste', sourceKind, host, rawUrl, url });

function pobbin(seg) {
  const id = seg[0] === 'pob' ? seg[1] : seg[0];
  const tail = seg[0] === 'pob' ? seg.slice(2) : seg.slice(1);
  if (!RE_ID.test(id || '') || (tail.length && !(tail.length === 1 && tail[0] === 'raw')))
    return null;
  return paste('pobbin', HOSTS.pobbin, `https://pobb.in/${id}/raw`, `https://pobb.in/${id}`);
}

// The page is pob.codes/b/<id>, the code itself api.pob.codes/<id>/raw.
function pobcodes(seg) {
  if (seg[0] !== 'b' || seg.length !== 2) return null;
  return pobcodesRaw(seg.slice(1));
}

function pobcodesRaw(seg) {
  const id = seg[0];
  if (!RE_ID.test(id || '') || seg.length > 2 || (seg[1] && seg[1] !== 'raw')) return null;
  return paste('paste', HOSTS.pobcodesApi, `https://api.pob.codes/${id}/raw`, `https://pob.codes/b/${id}`);
}

function ninja(seg) {
  if (seg[0] !== 'poe2') return null;
  if (seg[1] === 'pob') {
    const id = seg[2] === 'raw' ? seg[3] : seg[2];
    if (!RE_ID.test(id || '')) return null;
    return paste(
      'ninja',
      HOSTS.ninja,
      `https://poe.ninja/poe2/pob/raw/${id}`,
      `https://poe.ninja/poe2/pob/${id}`,
    );
  }
  // Character links from the builds list (/poe2/builds/<league>/character/<account>/<character>) point to the same profile.
  const fromList = seg[1] === 'builds' && seg[3] === 'character' && seg.length === 6;
  if ((seg[1] === 'profile' && seg[4] === 'character' && seg.length === 6) || fromList) {
    const [account, league, , character] = fromList ? [seg[4], seg[2], '', seg[5]] : seg.slice(2);
    const url = `https://poe.ninja/poe2/profile/${enc(account)}/${enc(league)}/character/${enc(character)}`;
    return { kind: 'ninja', account, league, character, url };
  }
  return null;
}

function maxroll(seg) {
  if (seg[0] !== 'poe2') return null;
  if (seg[1] === 'planner' && RE_ID.test(seg[2] || ''))
    return {
      kind: 'maxroll-planner',
      id: seg[2],
      url: `https://maxroll.gg/poe2/planner/${seg[2]}`,
    };
  const pobId = seg[1] === 'api' && seg[2] === 'pob' ? seg[3] : seg[1] === 'pob' ? seg[2] : null;
  if (pobId != null)
    return RE_ID.test(pobId)
      ? paste(
          'maxroll',
          HOSTS.maxroll,
          `https://maxroll.gg/poe2/api/pob/${pobId}`,
          `https://maxroll.gg/poe2/pob/${pobId}`,
        )
      : null;
  if (seg[1] === 'build-guides' && seg.length >= 3 && seg.slice(2).every((s) => RE_ID.test(s))) {
    return {
      kind: 'maxroll-guide',
      url: `https://maxroll.gg/poe2/build-guides/${seg.slice(2).join('/')}`,
    };
  }
  return null;
}

function maxrollPlanner(seg) {
  return seg[0] === 'profiles' && seg[1] === 'poe2' && RE_ID.test(seg[2] || '')
    ? { kind: 'maxroll-planner', id: seg[2], url: `https://maxroll.gg/poe2/planner/${seg[2]}` }
    : null;
}

function mobalytics(seg) {
  const s = seg[0] !== 'poe-2' && RE_LOCALE.test(seg[0] || '') ? seg.slice(1) : seg;
  if (s[0] !== 'poe-2') return null;
  if (s[1] === 'builds' && s.length === 3 && RE_SLUG.test(s[2]))
    return {
      kind: 'mobalytics-build',
      slug: s[2],
      url: `https://mobalytics.gg/poe-2/builds/${s[2]}`,
    };
  // Profile builds are linked by id (uuid) or by a readable name ("1-0-cyclone-knight-...").
  if (s[1] === 'profile' && s[3] === 'builds' && s.length === 5 && RE_SLUG.test(s[4])) {
    const id = s[4].toLowerCase();
    return {
      kind: 'mobalytics-profile',
      uuid: RE_UUID.test(id) ? id : '',
      url: `https://mobalytics.gg/poe-2/profile/${enc(s[2])}/builds/${id}`,
    };
  }
  return null;
}

const RE_PV_UID = /^[A-Za-z0-9_-]{6,40}$/;
const RE_PV_HASH = /^[A-Za-z0-9+/= _-]{20,60000}$/;

// Class guides (/poe2/<class>/<ascendancy>/<guide>) and the site's own build planner (?uid= or ?hash=); news and boss guides have no build.
function poevault(seg, url) {
  if (seg[0] === 'poe2' && seg[1] === 'tools' && seg[2] === 'build-planner' && seg.length === 3) {
    const uid = url?.searchParams.get('uid') || '';
    // "+" in the hash may arrive as a space when the link was not encoded.
    const hash = (url?.searchParams.get('hash') || '').replace(/ /g, '+');
    if (RE_PV_UID.test(uid)) return { kind: 'poevault-planner', uid, hash: '', url: `https://www.poe-vault.com/poe2/tools/build-planner?uid=${uid}` };
    if (RE_PV_HASH.test(hash)) return { kind: 'poevault-planner', uid: '', hash, url: 'https://www.poe-vault.com/poe2/tools/build-planner' };
    return null;
  }
  if (seg[0] !== 'poe2' || seg.length !== 4 || !seg.slice(1).every((s) => RE_ID.test(s))) return null;
  return { kind: 'poevault-guide', url: `https://www.poe-vault.com/poe2/${seg.slice(1).join('/')}` };
}

function poe2db(seg) {
  const at = seg.indexOf('pob');
  const id = at >= 0 ? seg[at + 1] : null;
  if (!RE_ID.test(id || '')) return null;
  return paste(
    'paste',
    HOSTS.poe2db,
    `https://poe2db.tw/pob/${id}/raw`,
    `https://poe2db.tw/pob/${id}`,
  );
}

function pastebin(seg) {
  const id = seg[0] === 'raw' ? seg[1] : seg[0];
  if (!RE_ID.test(id || '') || seg.length > (seg[0] === 'raw' ? 2 : 1)) return null;
  return paste(
    'paste',
    HOSTS.pastebin,
    `https://pastebin.com/raw/${id}`,
    `https://pastebin.com/${id}`,
  );
}

function rentry(seg) {
  const id = seg[0];
  if (!RE_ID.test(id || '') || seg.length > 2 || (seg[1] && seg[1] !== 'raw')) return null;
  return paste('paste', HOSTS.rentry, `https://rentry.co/${id}/raw`, `https://rentry.co/${id}`);
}

const BY_HOST = {
  [HOSTS.pobbin]: pobbin,
  [HOSTS.pobcodes]: pobcodes,
  [HOSTS.pobcodesApi]: pobcodesRaw,
  [HOSTS.ninja]: ninja,
  [HOSTS.maxroll]: maxroll,
  [HOSTS.maxrollPlanner]: maxrollPlanner,
  [HOSTS.mobalytics]: mobalytics,
  [HOSTS.poevault]: poevault,
  [HOSTS.poe2db]: poe2db,
  [HOSTS.pastebin]: pastebin,
  [HOSTS.rentry]: rentry,
};

// → { kind, ... } or { error: 'empty' | 'unsupported' | 'invalid' }.
function classifyInput(input) {
  const text = String(input ?? '').trim();
  if (!text) return { error: 'empty' };
  if (text.length > MAX_INPUT_CHARS) return { error: 'invalid' };
  if (/^(?:<\?xml\b|<PathOfBuilding)/i.test(text)) return { kind: 'pob-xml', xml: text };
  const compact = text.replace(/\s+/g, '');
  if (compact.length >= MIN_POB_CODE_CHARS && RE_POB_CODE.test(compact))
    return { kind: 'pob-code', code: compact };
  const url = parseUrl(text);
  if (!url) return { error: RE_POB_CODE.test(compact) ? 'invalid' : 'unsupported' };
  const route = BY_HOST[bareHost(url.hostname)];
  const seg = segmentsOf(url);
  const target = route && seg ? route(seg, url) : null;
  return target || { error: 'unsupported' };
}

// Only a poe.ninja character changes over time; a saved PoB code link never does.
function canRefresh(build) {
  return build?.source?.kind === 'ninja' && classifyInput(build.source.url).kind === 'ninja';
}

Object.assign(exports, { HOSTS, hostAllowed, classifyInput, canRefresh });
