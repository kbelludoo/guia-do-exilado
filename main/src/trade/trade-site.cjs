'use strict';
// GGG moved the PoE2 trade site to its own domain on 18/12/2026; the old one still serves the league list (the new one refuses it).

const SITE = 'https://pathofexile2.com';
const SITE_HOST = 'pathofexile2.com';
const API = `${SITE}/api/trade`;
const LIVE_ORIGIN = 'wss://pathofexile2.com';
const LIVE_PATH = '/api/trade/live/';
const LEGACY_SITE = 'https://www.pathofexile.com';
const LEGACY_HOST = 'www.pathofexile.com';
// The new site reads item names in the language of this header (the br. subdomain is gone); Electron sends the Windows one.
const EN_HEADERS = Object.freeze({ 'Accept-Language': 'en-US,en;q=0.9' });
const PT_HEADERS = Object.freeze({ 'Accept-Language': 'pt-BR' });
const SITE_HOST_RE = /(^|\.)pathofexile2\.com$/i;
// Start of a search link, new or old address (players still paste old links).
const SEARCH_LINK_PREFIX = String.raw`https:\/\/(?:(?:www\.|br\.)?pathofexile\.com\/trade2|pathofexile2\.com(?:\/[a-z]{2})?\/trade)\/search\/`;
const SEARCH_LINK_RE = new RegExp(`^${SEARCH_LINK_PREFIX}`, 'i');

// Lists saved before the fix may hold the other language (shared URL, shared HTTP cache): "+# to maximum Life" tells them apart.
const LANG_PROBE_ID = 'explicit.stat_3299347043';
function siteDataLang(data, lang) {
  const groups = Array.isArray(data?.stats) ? data.stats : [];
  if (!groups.length) return false;
  const probe = groups.flatMap((g) => g?.entries ?? []).find((e) => e?.id === LANG_PROBE_ID);
  if (!probe || !lang) return true;
  return /maximum life/i.test(probe.text) === (lang === 'en');
}

// An outage can answer 200 with empty lists.
function siteDataFull(data) {
  return [data?.stats, data?.items, data?.static].every((list) => Array.isArray(list) && list.length > 0);
}

Object.assign(exports, { siteDataFull, siteDataLang, SITE, SITE_HOST, API, LIVE_ORIGIN, LIVE_PATH, LEGACY_SITE, LEGACY_HOST, EN_HEADERS, PT_HEADERS, SITE_HOST_RE, SEARCH_LINK_PREFIX, SEARCH_LINK_RE });
