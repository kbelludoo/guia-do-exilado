// Usage: npm run test:character-import
// Meu personagem (main process): which pastes are accepted, the saved file, the only build the comparator uses and the follow guards.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, requireMain, collector } from './fixtures/test-harness.mjs';

const { ok, same, done } = collector('meu personagem');
const require = createRequire(import.meta.url);
const fixtures = path.join(ROOT, 'scripts', 'fixtures', 'follow');
const code = fs.readFileSync(path.join(fixtures, 'pob-zahduk.txt'), 'utf8').trim();
const xml = fs.readFileSync(path.join(fixtures, 'pob-zahduk.xml'), 'utf8');

const electron = { app: { getPath: () => os.tmpdir() }, ipcMain: { handle: () => undefined } };
const characterIpc = requireMain('character/character-ipc.cjs', {
  electron,
  real: ['character/character-profile.cjs', 'pob/pob-build-data.cjs', 'follow/import-input.cjs', 'follow/import-paste.cjs', 'follow/follow-errors.cjs'],
});
const { FollowError } = require('../main/src/follow/follow-errors.cjs');
const { characterProfile, CHARACTER_PROFILE_ID, CHARACTER_FILE } = require('../main/src/character/character-profile.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exilado-character-'));
const fetched = [];
const deps = (body, err) => ({
  dir,
  fetchText: async (url, opts) => {
    fetched.push({ url, hosts: opts?.hosts });
    if (err) throw err;
    return body;
  },
  pageFetch: async () => ({ status: 500, body: '' }),
});

// --- accepted: PoB2 code and the paste sites ---
const fromCode = await characterIpc.importCharacter(code, deps());
same(fromCode, { ok: true, xmlPath: path.join(dir, CHARACTER_FILE), meta: { level: 100, className: 'Sorceress', ascendancy: 'Stormweaver' } }, 'código do PoB2');
ok(fs.readFileSync(path.join(dir, CHARACTER_FILE), 'utf8').startsWith('<?xml'), 'character.xml gravado com o XML');
same(fs.readdirSync(dir), [CHARACTER_FILE], 'nenhum arquivo temporário sobra');
same(fetched.length, 0, 'código não vai à internet');

const pastes = [
  ['https://pobb.in/AbCdEf12', 'https://pobb.in/AbCdEf12/raw'],
  ['https://poe.ninja/poe2/pob/abc123', 'https://poe.ninja/poe2/pob/raw/abc123'],
  ['https://maxroll.gg/poe2/api/pob/xyz789', 'https://maxroll.gg/poe2/api/pob/xyz789'],
  ['https://poe2db.tw/pob/q1w2e3', 'https://poe2db.tw/pob/q1w2e3/raw'],
  ['https://pastebin.com/Zx9Yw8', 'https://pastebin.com/raw/Zx9Yw8'],
  ['https://rentry.co/mybuild', 'https://rentry.co/mybuild/raw'],
];
for (const [link, raw] of pastes) {
  fetched.length = 0;
  const res = await characterIpc.importCharacter(link, deps(code));
  same([res.ok, res.meta?.className, fetched[0]?.url], [true, 'Sorceress', raw], `link ${link}`);
}
fetched.length = 0;
same((await characterIpc.importCharacter('https://pobb.in/AbCdEf12', deps(xml))).ok, true, 'site que devolve XML direto');

// --- refused: other people's builds and raw XML ---
const notPob = [
  xml,
  'https://maxroll.gg/poe2/planner/abc123',
  'https://planners.maxroll.gg/profiles/poe2/abc123',
  'https://maxroll.gg/poe2/build-guides/stormweaver',
  'https://mobalytics.gg/poe-2/builds/some-build',
  'https://www.poe-vault.com/poe2/sorceress/stormweaver/guide',
  'https://poe.ninja/poe2/profile/Acc-1234/Standard/character/Name',
  'https://example.com/build',
  'olá mundo',
];
for (const input of notPob) {
  fetched.length = 0;
  const res = await characterIpc.importCharacter(input, deps(code));
  same([res, fetched.length], [{ ok: false, code: 'not-pob' }, 0], `recusa ${input.slice(0, 50)}`);
}
same(await characterIpc.importCharacter('   ', deps(code)), { ok: false, code: 'empty' }, 'vazio');
same(await characterIpc.importCharacter('A'.repeat(80), deps(code)), { ok: false, code: 'invalid' }, 'código quebrado');
same(await characterIpc.importCharacter('https://pobb.in/AbCdEf12', deps('not a build')), { ok: false, code: 'invalid' }, 'página sem build');
same(await characterIpc.importCharacter('https://pobb.in/AbCdEf12', deps('', new FollowError('network'))), { ok: false, code: 'fetch' }, 'sem internet');
same(await characterIpc.importCharacter('https://pobb.in/AbCdEf12', deps('', new FollowError('not-found'))), { ok: false, code: 'fetch' }, 'link sumiu');
same(await characterIpc.importCharacter('https://pobb.in/AbCdEf12', deps('', new Error('boom'))), { ok: false, code: 'fetch' }, 'erro qualquer da rede');
ok(fs.readFileSync(path.join(dir, CHARACTER_FILE), 'utf8').startsWith('<?xml'), 'falhas não estragam o personagem salvo');

// --- opened from a PoB2 file ---
const fileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exilado-character-file-'));
const own = path.join(fileDir, 'meu.xml');
fs.writeFileSync(own, xml);
same(await characterIpc.importCharacterFile(own, dir), fromCode, 'arquivo do PoB2');
fs.writeFileSync(own, '<html></html>');
same(await characterIpc.importCharacterFile(own, dir), { ok: false, code: 'file' }, 'arquivo que não é do PoB2');
same(await characterIpc.importCharacterFile(path.join(fileDir, 'sumiu.xml'), dir), { ok: false, code: 'file' }, 'arquivo que não existe');
same(await characterIpc.importCharacterFile(fileDir, dir), { ok: false, code: 'file' }, 'pasta no lugar do arquivo');
fs.rmSync(fileDir, { recursive: true, force: true });
ok(fs.readFileSync(path.join(dir, CHARACTER_FILE), 'utf8').startsWith('<?xml'), 'arquivo ruim não estraga o personagem salvo');

// --- Upgrader and comparator: only the character, never the followed build ---
const followed = { id: 'b1', name: 'Seguida', xmlPath: 'C:/x/follow-b1.xml' };
const mine = { id: CHARACTER_PROFILE_ID, name: 'x', xmlPath: path.join(dir, CHARACTER_FILE) };
const cfg = (character, profiles = [followed, mine]) => ({ pob: { activeProfileId: 'b1', profiles }, character });
const charCfg = { profileId: CHARACTER_PROFILE_ID, pastedAt: 1, level: 100, className: 'Sorceress', ascendancy: 'Stormweaver', sourceUrl: '' };
same(characterProfile(cfg(charCfg)), mine, 'comparador usa o personagem');
same(characterProfile(cfg(undefined)), null, 'sem personagem: nunca a build seguida');
same(characterProfile(cfg(charCfg, [followed])), null, 'perfil do personagem sumiu: nunca a build seguida');
same(characterProfile(cfg(charCfg, [followed, { ...mine, xmlPath: '' }])), null, 'personagem sem arquivo: nunca a build seguida');
same(characterProfile(null), null, 'config vazia');

// --- follow: the character is never followed, and stop keeps it ---
const overlaysPath = require.resolve('../main/src/windowing/overlays.cjs');
require.cache[overlaysPath] = { id: overlaysPath, filename: overlaysPath, loaded: true, exports: { send: () => undefined, broadcastConfig: () => undefined } };
const shared = { config: { follow: { activeId: 'b1' }, pob: { activeProfileId: 'b1', profiles: [followed, mine] }, character: charCfg }, configStore: { write: (c) => written.push(c) }, mainWin: null };
const written = [];
const followIpc = requireMain('follow/follow-ipc.cjs', {
  electron,
  real: ['character/character-profile.cjs', 'follow/follow-errors.cjs'],
  stubs: { 'app/shared.cjs': shared },
});
let refused = '';
try {
  followIpc.followProfile(CHARACTER_PROFILE_ID);
} catch (err) {
  refused = err?.code || 'error';
}
same(refused, 'invalid', 'seguir o personagem é recusado');
followIpc.stop();
// The stub module holds a copy of `shared`: the config it saved is checked instead.
const saved = written.at(-1);
same(saved?.follow?.activeId, '', 'parar de seguir limpa a build seguida');
same(saved?.character, charCfg, 'parar de seguir mantém o personagem');
ok(fs.existsSync(path.join(dir, CHARACTER_FILE)), 'parar de seguir não apaga character.xml');

fs.rmSync(dir, { recursive: true, force: true });
done();
