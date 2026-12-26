// Usage: npm run test:character
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { acceptLevel, outOfPlace } from '../renderer/src/web/background/character-pick.ts';

const { parseLine } = createRequire(import.meta.url)('../main/src/host-files/log-watcher.cjs');

// Replays log lines the way LogWatcherService does with no character set; returns the character shown after each level-up.
function replay(lines, rank = {}) {
  let current = '';
  let leveled = false;
  let row = { name: '', times: 0 };
  const shown = [];
  for (const line of lines) {
    const ev = parseLine(line);
    if (ev?.type === 'login') {
      leveled = false;
      row = { name: '', times: 0 };
    }
    if (ev?.type !== 'level') continue;
    row = { name: ev.character, times: row.name === ev.character ? row.times + 1 : 1 };
    const s = { current, seeded: false, configured: false, leveled, picked: false, times: row.times, rank: rank[ev.character] ?? 0, currentRank: rank[current] ?? 0, outOfPlace: false };
    if (acceptLevel(s, ev)) {
      current = ev.character;
      leveled = true;
    }
    shown.push(current);
  }
  return shown;
}

const T = '2026/12/10 14:00:00 1000 abc [INFO Client 2772]';
const lvl = (name, cls, n) => `${T} : ${name} (${cls}) is now level ${n}`;
const area = (id, n) => `2026/12/10 14:00:00 1000 abc [DEBUG Client 2772] Generating level ${n} area "${id}" with seed 1`;
const LOGIN = `${T} Connected to sao.login.pathofexile2.com in 16ms.`;

// Same game session (no log reopening): Ranger 74 goes back to character selection and plays a Druid already at level 2.
const switchChar = [area('G2_1', 40), lvl('Arqueira', 'Ranger', 74), LOGIN, area('G1_2', 3), lvl('Druida', 'Druid', 3), lvl('Druida', 'Druid', 4)];
assert.deepEqual(replay(switchChar), ['Arqueira', 'Arqueira', 'Druida'], 'troca de personagem pela tela de seleção (na segunda subida)');

// Party members leveling in between: the player's own character stays.
const party = [lvl('Eu', 'Monk', 20), lvl('Amigo', 'Witch', 31), lvl('Eu', 'Monk', 21), lvl('Amigo', 'Witch', 32)];
assert.deepEqual(replay(party), ['Eu', 'Eu', 'Eu', 'Eu'], 'membro do grupo não toma o lugar');

// Back on the same character after the selection screen: a party member leveling first does not take over.
const sameAfterLogin = [lvl('Eu', 'Monk', 20), LOGIN, lvl('Amigo', 'Witch', 60), lvl('Eu', 'Monk', 21), lvl('Amigo', 'Witch', 61)];
assert.deepEqual(replay(sameAfterLogin), ['Eu', 'Eu', 'Eu', 'Eu'], 'mesmo personagem depois da seleção, amigo sobe antes');

// Switched character with a party member around: the one that keeps leveling wins, then stays.
const switchThenParty = [lvl('Eu', 'Monk', 20), LOGIN, lvl('Outro', 'Sorceress', 50), lvl('Outro', 'Sorceress', 51), lvl('Amigo', 'Witch', 60), lvl('Amigo', 'Witch', 61)];
assert.deepEqual(replay(switchThenParty), ['Eu', 'Eu', 'Outro', 'Outro', 'Outro'], 'troca na segunda subida seguida e depois ignora o amigo');

// A party member and the new character alternate: neither has two in a row yet, so nothing changes.
const alternating = [lvl('Eu', 'Monk', 20), LOGIN, lvl('Amigo', 'Witch', 60), lvl('Outro', 'Sorceress', 50), lvl('Amigo', 'Witch', 61), lvl('Outro', 'Sorceress', 51), lvl('Outro', 'Sorceress', 52)];
assert.deepEqual(replay(alternating), ['Eu', 'Eu', 'Eu', 'Eu', 'Eu', 'Outro'], 'só duas subidas seguidas do mesmo nome trocam');

// Two new characters side by side: the first one to level stays, with no login in between.
assert.deepEqual(replay([LOGIN, lvl('Eu', 'Monk', 2), lvl('Novo', 'Warrior', 2), lvl('Eu', 'Monk', 3)]), ['Eu', 'Eu', 'Eu'], 'nível 2 sem passar pela seleção é de outra pessoa');
assert.deepEqual(replay([lvl('Eu', 'Monk', 20), LOGIN, lvl('Novo', 'Warrior', 2)]), ['Eu', 'Novo'], 'personagem novo depois da seleção troca na hora');

// A wrong switch heals: a character the app knows takes its place back.
const wrong = [LOGIN, lvl('Amigo', 'Witch', 40), lvl('Amigo', 'Witch', 41), lvl('Eu', 'Monk', 32), lvl('Amigo', 'Witch', 42)];
assert.deepEqual(replay([lvl('Eu', 'Monk', 31), ...wrong], { Eu: 5 }), ['Eu', 'Eu', 'Amigo', 'Eu', 'Eu'], 'o seu personagem volta quando sobe de nível');

const base = { current: 'Eu', seeded: false, configured: false, leveled: false, picked: false, times: 1, rank: 0, currentRank: 0, outOfPlace: false };
const high = { character: 'Outro', level: 40 };
const accept = (s, ev = high) => acceptLevel({ ...base, ...s }, ev);
assert.equal(accept({}), false, 'desconhecido, primeira subida');
assert.equal(accept({ times: 2 }), true, 'desconhecido, segunda subida seguida');
assert.equal(accept({ times: 5, leveled: true }), false, 'o seu já subiu nesta sessão: os outros nomes são do grupo');
assert.equal(accept({ seeded: true }), true, 'nível salvo, sem campanha guardada, não segura um real');
assert.equal(accept({ seeded: true, currentRank: 1 }), false, 'com campanha guardada, um desconhecido precisa de duas');
assert.equal(accept({ configured: true, leveled: true }), true, 'nome definido nas configurações');
assert.equal(accept({}, { ...high, initial: true }), true, 'leitura do histórico ao abrir');
assert.equal(accept({ currentRank: 3 }, { ...high, initial: true }), false, 'histórico com um desconhecido não toma o lugar');
assert.equal(accept({ current: '' }), true, 'sem personagem ainda');
assert.equal(accept({ rank: 1 }), true, 'conhecido troca na primeira subida');
assert.equal(accept({ rank: 1, picked: true }), false, 'escolhido à mão: outro conhecido precisa de duas');
assert.equal(accept({ rank: 9, currentRank: 2, leveled: true }), true, 'o mais conhecido ganha');
assert.equal(accept({ rank: 2, currentRank: 9, leveled: true }), false, 'o menos conhecido não');
assert.equal(accept({ rank: 9, currentRank: 2, leveled: true, picked: true }), false, 'escolhido à mão e confirmado: ninguém toma o lugar');
assert.equal(accept({ outOfPlace: true, times: 2 }), false, 'nível que não combina com a área não troca');
assert.deepEqual(
  [outOfPlace(2, 'g1_2', 2), outOfPlace(31, 'g1_2', 2), outOfPlace(14, 'g1_2', 2), outOfPlace(2, 'g3_1', 35), outOfPlace(3, 'mapaugury', 79), outOfPlace(78, 'mapaugury', 79), outOfPlace(40, 'hideoutfelled', 79), outOfPlace(2, null, null)],
  [false, true, false, true, true, false, false, false],
  'nível fora do lugar',
);

console.log('troca de personagem: 24 testes OK');
