// Image download guard of the dataParser scripts (no network: fetch is faked).
import assert from 'node:assert/strict';
import { checkHost, isImage, downloadImage } from '../dataParser/lib/safe-download.mjs';
import { checkRegexData } from '../dataParser/import-poe2db-regex.mjs';
import { bases, checkCraftData, implicitPt, withPobLevel } from '../dataParser/import-poe2db-craft.mjs';

const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const HTML = Buffer.from('<!doctype html><html>nope</html>');
const HOSTS = ['web.poecdn.com', 'poe2db.tw'];

const fakeFetch = (body, finalUrl, status = 200) => {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    return { ok: status === 200, status, url: finalUrl ?? url, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length) };
  };
  fn.calls = calls;
  return fn;
};

let n = 0;
const test = async (name, fn) => {
  await fn();
  n++;
  console.log('ok', name);
};

await test('accepts allowed hosts and subdomains', () => {
  checkHost('https://web.poecdn.com/gen/image/a.png', HOSTS);
  checkHost('https://cdn.poe2db.tw/image/a.webp', HOSTS);
});
await test('refuses a host outside the list', () => assert.throws(() => checkHost('https://evil.example/a.png', HOSTS)));
await test('refuses http', () => assert.throws(() => checkHost('http://web.poecdn.com/a.png', HOSTS)));
await test('refuses a look-alike suffix', () => assert.throws(() => checkHost('https://notpoe2db.tw/a.webp', HOSTS)));
await test('refuses "https://web.poecdn.com" + ".evil.com/x"', () => assert.throws(() => checkHost('https://web.poecdn.com' + '.evil.com/x', HOSTS)));
await test('recognizes webp and png only', () => {
  assert.equal(isImage(WEBP), true);
  assert.equal(isImage(PNG), true);
  assert.equal(isImage(HTML), false);
  assert.equal(isImage(Buffer.alloc(0)), false);
});
await test('downloads a real image', async () => {
  const buf = await downloadImage('https://cdn.poe2db.tw/a.webp', { hosts: HOSTS, fetchImpl: fakeFetch(WEBP) });
  assert.ok(buf.equals(WEBP));
});
await test('never asks a host outside the list', async () => {
  const f = fakeFetch(WEBP);
  await assert.rejects(downloadImage('https://evil.example/a.webp', { hosts: HOSTS, fetchImpl: f }));
  assert.equal(f.calls.length, 0);
});
await test('refuses a redirect to another host', async () => {
  await assert.rejects(downloadImage('https://cdn.poe2db.tw/a.webp', { hosts: HOSTS, fetchImpl: fakeFetch(WEBP, 'https://evil.example/a.webp') }), /fora dos sites/);
});
await test('refuses bytes that are not webp/png', async () => {
  await assert.rejects(downloadImage('https://cdn.poe2db.tw/a.webp', { hosts: HOSTS, fetchImpl: fakeFetch(HTML) }), /não é imagem/);
});
await test('refuses an HTTP error', async () => {
  await assert.rejects(downloadImage('https://cdn.poe2db.tw/a.webp', { hosts: HOSTS, fetchImpl: fakeFetch(WEBP, undefined, 404) }), /HTTP 404/);
});
await test('regex importer never saves an empty read', () => {
  const ok = { bases: [{ en: 'Ring' }], mods: [{ en: ['x'] }] };
  checkRegexData('rings', ok);
  assert.throws(() => checkRegexData('rings', { ...ok, mods: [] }), /no mods/);
  assert.throws(() => checkRegexData('rings', { ...ok, bases: [] }), /no bases/);
  // Claws: every base left out on purpose (not on the trade site).
  checkRegexData('claws', { ...ok, bases: [] }, { noBases: true });
  assert.throws(() => checkRegexData('claws', { bases: [], mods: [] }, { noBases: true }), /no mods/);
});
await test('craft importer never saves an empty read', () => {
  const ok = { slug: 'Rings', bases: [{ name: 'Ring' }], mods: [{ en: 'x' }] };
  checkCraftData(ok);
  assert.throws(() => checkCraftData({ ...ok, mods: [] }), /nenhum modificador/);
  assert.throws(() => checkCraftData({ ...ok, bases: [] }), /nenhuma base/);
});
const tab = (id, name, prop, req) =>
  `<div id="${id}" class="tab-pane fade"><div class="flex-shrink-0"><a class="whiteitem" href="X"><img src="/a/Bow01.webp"></a></div><div class="flex-grow-1 ms-2"><a class="whiteitem" href="X">${name}</a><div><div class="property">${prop}</div><div class="requirements">${req}</div></div></div></div>`;
await test('craft importer reads the bases of a page in any language', () => {
  const read = (html) => bases(html).map((b) => [b.name, b.props[0]]);
  assert.deepEqual(read(tab('BowsItem', 'Crude Bow', 'Physical Damage: 6.5-9.9', 'Requires: Level 5')), [['Crude Bow', 'Physical Damage: 6-9']]);
  assert.deepEqual(read(tab('AnéisItem', 'Arco Rudimentar', 'Dano Físico: 6-9', 'Requer: Nível 5')), [['Arco Rudimentar', 'Dano Físico: 6-9']]);
});
await test('craft importer takes the required level from PoB2 only for the same base', () => {
  const base = { name: 'Volant Quiver', lvl: 58, req: 'Requires: Level 58', ptReq: 'Requer: Nível 58', implicit: ['Swift'] };
  const pob = (list) => new Map([['Volant Quiver', list]]);
  const at = (lvl, attrs = '0,0,0', implicit = 'Swift') => ({ lvl, attrs, implicit });
  assert.deepEqual([withPobLevel(base, pob([at(60)]))].map((b) => [b.lvl, b.req, b.ptReq])[0], [60, 'Requires: Level 60', 'Requer: Nível 60']);
  assert.equal(withPobLevel(base, pob([at(60, '10,0,0')])).lvl, 58);
  assert.equal(withPobLevel(base, pob([at(60), at(40, '0,0,0', 'Other')])).lvl, 60);
  assert.equal(withPobLevel(base, pob([at(60, '0,0,0', 'A'), at(40, '0,0,0', 'B')])).lvl, 58);
  const low = withPobLevel({ ...base, req: 'Requires: Level 4, 9 Str', ptReq: 'Requer: Nível 4, 9 For' }, pob([at(0, '9,0,0')]));
  assert.deepEqual([low.lvl, low.req, low.ptReq], [0, 'Requires: 9 Str', 'Requer: 9 For']);
});
await test('craft importer adds the granted skill the Portuguese page leaves out', () => {
  assert.deepEqual(implicitPt(['Grants Skill: Parry'], []), ['Concede Habilidade: Aparar']);
  assert.deepEqual(implicitPt(['Grants Skill: Spear Throw'], ['Concede Habilidade: Arremessar Lança']), ['Concede Habilidade: Arremessar Lança']);
});
console.log(`${n} testes ok`);
