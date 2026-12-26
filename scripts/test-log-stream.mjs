// Usage: node --no-warnings scripts/test-log-stream.mjs
// Client.txt reading (log-watcher.cjs) with fake files: history, live lines, line endings, rewrites, huge files.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { LogWatcher, parseLine } = require('../main/src/host-files/log-watcher.cjs');

let checked = 0;
let errors = 0;
const test = async (name, fn) => {
  checked++;
  try {
    await fn();
  } catch (err) {
    errors++;
    console.error(`FALHOU: ${name}\n  ${err.message}`);
  }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = '2026/12/10 14:00:00 1000 abc';
const AREA = (id, lvl = 5, seed = 1) => `${T} [DEBUG Client 2772] Generating level ${lvl} area "${id}"${seed == null ? '' : ` with seed ${seed}`}`;
const SAY = (text) => `${T} [INFO Client 2772] : ${text}`;
const LVL = (name, n, cls = 'Monk') => SAY(`${name} (${cls}) is now level ${n}`);
const LVL_PT = (name, n, cls = 'Monge') => SAY(`${name} (${cls}) chegou ao nível ${n}`);
const DEATH = (name) => SAY(`${name} has been slain.`);
const DEATH_PT = (name) => SAY(`${name} morreu.`);
const LOGIN = `${T} [INFO Client 2772] Connected to sao.login.pathofexile2.com in 16ms.`;
const OPENING = '2026/12/10 14:00:00 ***** LOG FILE OPENING *****';
const NOISE = (i) => `${T} [DEBUG Client 2772] [SHADER] Delay: ON ${i}`;

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gde-stream-'));
const kinds = (events) => events.map((e) => (e.type === 'area' ? `area:${e.areaId}` : e.type === 'level' ? `level:${e.character}:${e.level}` : e.type === 'death' ? `death:${e.character}` : e.type === 'status' ? `status:${e.ok}` : e.type));

// Starts a watcher and stops its timer, so each poll in the test is explicit.
async function watch(file, character = '') {
  const events = [];
  const w = new LogWatcher((ev) => events.push(ev));
  w.setCharacter(character);
  w.start(file);
  clearInterval(w.timer);
  w.timer = null;
  for (let i = 0; i < 200 && (w.reading || (file && w.offset === null && !events.length)); i++) await sleep(5);
  return { w, events };
}

async function withFile(content, fn) {
  const dir = tmp();
  const file = path.join(dir, 'Client.txt');
  if (content != null) fs.writeFileSync(file, content);
  try {
    await fn(file, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------- parseLine: cases the other suites do not cover ----------

test('area id is lowercased and keeps the area level, seed and time', () => {
  const ev = parseLine(AREA('G1_TOWN', 15, 987654));
  assert.deepEqual(ev, { type: 'area', areaId: 'g1_town', areaLevel: 15, seed: '987654', time: '2026/12/10 14:00:00' });
});

test('area line without a seed still counts (seed null)', () => {
  const ev = parseLine(AREA('g2_1', 20, null));
  assert.equal(ev.areaId, 'g2_1');
  assert.equal(ev.seed, null);
});

test('"c_" prefixed and bugged area ids are cleaned', () => {
  const cases = [
    ['c_g2_9_2_', 'g2_9_2'],
    ['c_g3_16_', 'g3_16'],
    ['C_G1_4', 'g1_4'],
    ['c_p1_2', 'p1_2'],
    // Only campaign-style ids lose the prefix.
    ['c_hideout', 'c_hideout'],
    ['HideoutFelled', 'hideoutfelled'],
    ['g_endgame_town', 'g_endgame_town'],
    ['MapCrypt_NoBoss', 'mapcrypt_noboss'],
  ];
  for (const [raw, want] of cases) assert.equal(parseLine(AREA(raw))?.areaId, want, raw);
});

test('a chat message quoting the area text is not an area change', () => {
  assert.equal(parseLine(`${T} [INFO Client 2772] #Fulano: Generating level 5 area "g4_1" with seed 1`), null);
  // A whisper is a whisper (trade requests card), never an area.
  assert.equal(parseLine(`${T} [INFO Client 2772] @From Fulano: Generating level 5 area "g4_1"`)?.type, 'whisper');
});

test('level-up tails for Japanese, Korean and Traditional Chinese clients', () => {
  const cases = [
    ['Zahduk (魔女)は現在レベル12です', 12, '魔女'],
    ['Zahduk (마녀)의 레벨이 33이(가) 되었습니다', 33, '마녀'],
    ['Zahduk (女巫) 現在等級 7', 7, '女巫'],
  ];
  for (const [text, level, cls] of cases) {
    const ev = parseLine(SAY(text));
    assert.equal(ev?.type, 'level', text);
    assert.equal(ev.level, level, text);
    assert.equal(ev.className, cls, text);
    assert.equal(ev.character, 'Zahduk', text);
  }
});

test('level-up edge values: level 1, level 100, class with a space, name with underscore and accents', () => {
  assert.equal(parseLine(LVL('Novo', 1)).level, 1);
  assert.equal(parseLine(LVL('Velho', 100)).level, 100);
  const asc = parseLine(LVL('Zed', 70, 'Blood Mage'));
  assert.equal(asc.className, 'Blood Mage');
  const odd = parseLine(LVL_PT('Joã_Ñandú', 9, 'Feiticeira'));
  assert.equal(odd.character, 'Joã_Ñandú');
  assert.equal(odd.level, 9);
});

test('death variants: suicide, Portuguese, no final dot; names with accents', () => {
  assert.deepEqual(parseLine(SAY('Zahduk has committed suicide.')), { type: 'death', character: 'Zahduk', time: '2026/12/10 14:00:00' });
  assert.equal(parseLine(DEATH_PT('Joãozinho')).character, 'Joãozinho');
  assert.equal(parseLine(SAY('Zahduk has been slain')).type, 'death');
  assert.equal(parseLine(SAY('Zahduk morreu')).type, 'death');
});

test('death text with something after it is not a death', () => {
  assert.equal(parseLine(SAY('Zahduk has been slain. lol')), null);
  assert.equal(parseLine(SAY('Zahduk morreu. de novo')), null);
});

test('login: login server line and log opening line, in any case', () => {
  assert.equal(parseLine(LOGIN).type, 'login');
  assert.equal(parseLine(`${T} [INFO Client 2772] connected to gru.LOGIN.pathofexile2.com in 40ms.`).type, 'login');
  assert.deepEqual(parseLine(OPENING), { type: 'login', time: '2026/12/10 14:00:00' });
  assert.equal(parseLine('***** LOG FILE OPENING *****').type, 'login');
});

test('chat lines quoting the login text are not logins', () => {
  assert.equal(parseLine(`${T} [INFO Client 2772] #Fulano: connected to sao.login.pathofexile2.com`), null);
});

test('junk, empty and timestamp-only lines give null', () => {
  for (const line of ['', ' ', '\r', T, NOISE(1), 'Generating level 5 area', '] : (Monk) is now level 5', `${T} [INFO Client 2772] : Zahduk (Monk) is now level`]) {
    assert.equal(parseLine(line), null, JSON.stringify(line));
  }
});

test('a line with no timestamp still parses, with time null', () => {
  const ev = parseLine('[DEBUG Client 1] Generating level 3 area "g1_2" with seed 9');
  assert.equal(ev.areaId, 'g1_2');
  assert.equal(ev.time, null);
});

// ---------- history read when the watcher starts ----------

await test('history: last level and last area come as initial, in that order, and deaths are not replayed', async () => {
  const lines = [OPENING, LOGIN, AREA('g1_1'), LVL('Zed', 2), DEATH('Zed'), AREA('g1_town'), LVL('Zed', 3), DEATH('Zed')];
  await withFile(lines.join('\n') + '\n', async (file) => {
    const { w, events } = await watch(file);
    assert.deepEqual(kinds(events), ['status:true', 'level:Zed:3', 'area:g1_town']);
    assert.ok(events.slice(1).every((e) => e.initial === true));
    w.stop();
  });
});

await test('history with CRLF endings reads the same as LF', async () => {
  const lines = [AREA('g2_1'), LVL_PT('Zed', 20)];
  for (const eol of ['\r\n', '\n']) {
    await withFile(lines.join(eol) + eol, async (file) => {
      const { w, events } = await watch(file);
      assert.deepEqual(kinds(events), ['status:true', 'level:Zed:20', 'area:g2_1'], JSON.stringify(eol));
      w.stop();
    });
  }
});

await test('history ending on the character selection screen reports a login after the area', async () => {
  await withFile([AREA('g3_5'), LOGIN].join('\n') + '\n', async (file) => {
    const { w, events } = await watch(file);
    assert.deepEqual(kinds(events), ['status:true', 'area:g3_5', 'login']);
    assert.equal(events.at(-1).initial, true);
    w.stop();
  });
});

await test('history: a login followed by an area is not reported (player is in game)', async () => {
  await withFile([AREA('g3_5'), LOGIN, AREA('g3_town')].join('\n') + '\n', async (file) => {
    const { w, events } = await watch(file);
    assert.deepEqual(kinds(events), ['status:true', 'area:g3_town']);
    w.stop();
  });
});

await test('history with only the log opening line: player is at the login screen', async () => {
  await withFile(OPENING + '\n', async (file) => {
    const { w, events } = await watch(file);
    assert.deepEqual(kinds(events), ['status:true', 'login']);
    w.stop();
  });
});

await test('empty file and junk-only file: only the status', async () => {
  for (const content of ['', [NOISE(1), NOISE(2), '', ' '].join('\n')]) {
    await withFile(content, async (file) => {
      const { w, events } = await watch(file);
      assert.deepEqual(kinds(events), ['status:true']);
      w.stop();
    });
  }
});

await test('history with a character set: a party member leveling last does not replace ours', async () => {
  await withFile([LVL('Zed', 30), LVL('Amigo', 50), AREA('g2_2')].join('\n') + '\n', async (file) => {
    const { w, events } = await watch(file, '  ZED ');
    assert.deepEqual(kinds(events), ['status:true', 'level:Zed:30', 'area:g2_2']);
    w.stop();
  });
});

await test('history with no character set: the last level line wins, whoever it is', async () => {
  await withFile([LVL('Zed', 30), LVL('Amigo', 50)].join('\n') + '\n', async (file) => {
    const { w, events } = await watch(file);
    assert.deepEqual(kinds(events), ['status:true', 'level:Amigo:50']);
    w.stop();
  });
});

// ---------- live lines ----------

await test('live: several lines in one write come in order, flagged live', async () => {
  await withFile(AREA('g1_1') + '\n', async (file) => {
    const { w, events } = await watch(file);
    events.length = 0;
    fs.appendFileSync(file, [LVL('Zed', 2), AREA('g1_town'), DEATH('Zed'), LOGIN, AREA('g1_2')].join('\n') + '\n');
    await w.poll();
    assert.deepEqual(kinds(events), ['level:Zed:2', 'area:g1_town', 'death:Zed', 'login', 'area:g1_2']);
    assert.ok(events.every((e) => e.initial === false));
    w.stop();
  });
});

await test('live: CRLF lines, and a CR split from its LF between two reads', async () => {
  await withFile(AREA('g1_1') + '\r\n', async (file) => {
    const { w, events } = await watch(file);
    events.length = 0;
    fs.appendFileSync(file, AREA('g1_2') + '\r');
    await w.poll();
    assert.deepEqual(kinds(events), [], 'no newline yet: nothing');
    fs.appendFileSync(file, '\n' + AREA('g1_3') + '\r\n');
    await w.poll();
    assert.deepEqual(kinds(events), ['area:g1_2', 'area:g1_3']);
    assert.ok(!events.some((e) => /\r/.test(e.areaId)));
    w.stop();
  });
});

await test('live: a line written in pieces is read once, when it ends', async () => {
  await withFile('', async (file) => {
    const { w, events } = await watch(file);
    events.length = 0;
    const line = AREA('g2_town', 22, 4242);
    for (const piece of [line.slice(0, 10), line.slice(10, 50), line.slice(50)]) {
      fs.appendFileSync(file, piece);
      await w.poll();
    }
    assert.deepEqual(events, []);
    fs.appendFileSync(file, '\n');
    await w.poll();
    assert.deepEqual(kinds(events), ['area:g2_town']);
    assert.equal(events[0].seed, '4242');
    w.stop();
  });
});

await test('live: a Portuguese letter split between two reads is not broken', async () => {
  await withFile('', async (file) => {
    const { w, events } = await watch(file);
    events.length = 0;
    const bytes = Buffer.from(LVL_PT('Zed', 7) + '\n', 'utf8');
    const cut = bytes.indexOf(Buffer.from('í', 'utf8')) + 1;
    fs.appendFileSync(file, bytes.subarray(0, cut));
    await w.poll();
    fs.appendFileSync(file, bytes.subarray(cut));
    await w.poll();
    assert.deepEqual(kinds(events), ['level:Zed:7']);
    w.stop();
  });
});

await test('live: Portuguese death and level, with a character set, filter party members only', async () => {
  await withFile('', async (file) => {
    const { w, events } = await watch(file, 'zed');
    events.length = 0;
    fs.appendFileSync(file, [LVL_PT('Amigo', 10), DEATH_PT('Amigo'), LVL_PT('Zed', 11), DEATH_PT('ZED'), AREA('g1_4')].join('\n') + '\n');
    await w.poll();
    assert.deepEqual(kinds(events), ['level:Zed:11', 'death:ZED', 'area:g1_4']);
    w.stop();
  });
});

await test('live: nothing new means no events and no reads past the end', async () => {
  await withFile(AREA('g1_1') + '\n', async (file) => {
    const { w, events } = await watch(file);
    events.length = 0;
    const before = w.offset;
    await w.poll();
    await w.poll();
    assert.deepEqual(events, []);
    assert.equal(w.offset, before);
    w.stop();
  });
});

// ---------- the game rewrote the file ----------

await test('file shrinks (new session): the new content is read from the start as live lines', async () => {
  await withFile([AREA('g3_1'), AREA('g3_town'), LVL('Zed', 40)].join('\n') + '\n', async (file) => {
    const { w, events } = await watch(file);
    events.length = 0;
    fs.writeFileSync(file, [OPENING, AREA('g1_1')].join('\n') + '\n');
    await w.poll();
    assert.deepEqual(kinds(events), ['login', 'area:g1_1']);
    assert.ok(events.every((e) => e.initial === false));
    w.stop();
  });
});

await test('file emptied, then written again: lines are read from the start', async () => {
  await withFile(AREA('g2_1') + '\n', async (file) => {
    const { w, events } = await watch(file);
    events.length = 0;
    fs.writeFileSync(file, '');
    await w.poll();
    assert.equal(w.offset, 0);
    fs.appendFileSync(file, AREA('g2_town') + '\n');
    await w.poll();
    assert.deepEqual(kinds(events), ['area:g2_town']);
    w.stop();
  });
});

await test('a half line from the old file is dropped when the file is rewritten', async () => {
  await withFile(AREA('g1_1') + '\n', async (file) => {
    const { w, events } = await watch(file);
    events.length = 0;
    fs.appendFileSync(file, `${T} [DEBUG Client 2772] Generating level 9 area "g9_`);
    await w.poll();
    fs.writeFileSync(file, 'x"\n' + AREA('g1_2') + '\n');
    await w.poll();
    assert.deepEqual(kinds(events), ['area:g1_2']);
    w.stop();
  });
});

await test('file deleted while watching: no error is shown, and the recreated file is read', async () => {
  await withFile([AREA('g1_1'), NOISE(1), NOISE(2)].join('\n') + '\n', async (file) => {
    const { w, events } = await watch(file);
    events.length = 0;
    fs.rmSync(file);
    for (let i = 0; i < 8; i++) await w.poll();
    assert.deepEqual(events, [], 'a missing file after it was read once is treated as a moment of rewrite');
    fs.writeFileSync(file, AREA('g1_2') + '\n');
    await w.poll();
    assert.deepEqual(kinds(events), ['area:g1_2']);
    w.stop();
  });
});

// ---------- missing file and restart ----------

await test('no file at all: not-found status right away', async () => {
  const events = [];
  const w = new LogWatcher((ev) => events.push(ev));
  w.start(null);
  assert.deepEqual(events, [{ type: 'status', file: null, ok: false, error: 'not-found' }]);
  assert.equal(w.timer, null);
});

await test('file not created yet: error after 6 tries, then history once it appears', async () => {
  await withFile(null, async (file) => {
    const { w, events } = await watch(file);
    for (let i = 0; i < 6; i++) await w.poll();
    const errs = events.filter((e) => e.type === 'status' && !e.ok);
    assert.equal(errs.length, 1, 'reported once');
    assert.equal(errs[0].error, 'ENOENT');
    await w.poll();
    assert.equal(events.filter((e) => e.type === 'status' && !e.ok).length, 1, 'not repeated on every poll');
    events.length = 0;
    fs.writeFileSync(file, AREA('g4_town') + '\n');
    await w.poll();
    assert.equal(events.at(-1).type, 'status');
    assert.equal(events.at(-1).ok, true);
    assert.deepEqual(kinds(events).filter((k) => !k.startsWith('status')), ['area:g4_town']);
    assert.equal(events.find((e) => e.type === 'area').initial, true);
    w.stop();
  });
});

await test('restart on the same file replays the history as initial', async () => {
  await withFile([AREA('g2_5_1'), LVL('Zed', 25)].join('\n') + '\n', async (file) => {
    const { w, events } = await watch(file);
    events.length = 0;
    w.start(file);
    clearInterval(w.timer);
    for (let i = 0; i < 100 && events.length < 3; i++) await sleep(5);
    assert.deepEqual(kinds(events), ['status:true', 'level:Zed:25', 'area:g2_5_1']);
    assert.ok(events.slice(1).every((e) => e.initial));
    w.stop();
  });
});

await test('switching files while a read is in flight: nothing from the old file arrives', async () => {
  const dir = tmp();
  const oldFile = path.join(dir, 'Old.txt');
  const newFile = path.join(dir, 'Client.txt');
  fs.writeFileSync(oldFile, AREA('g1_1') + '\n');
  fs.writeFileSync(newFile, AREA('g4_1_1') + '\n');
  const events = [];
  const w = new LogWatcher((ev) => events.push(ev));
  const realOpen = fs.promises.open;
  let release;
  const gate = new Promise((r) => (release = r));
  fs.promises.open = async (...args) => {
    if (args[0] === oldFile) await gate;
    return realOpen(...args);
  };
  try {
    w.start(oldFile);
    clearInterval(w.timer);
    await sleep(20);
    w.start(newFile);
    clearInterval(w.timer);
    await sleep(50);
    release();
    await sleep(50);
    assert.deepEqual(kinds(events), ['status:true', 'area:g4_1_1']);
    assert.ok(events.every((e) => e.file === undefined || e.file === newFile));
  } finally {
    fs.promises.open = realOpen;
    w.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- huge file ----------

const BACKSCAN = 3 * 1024 * 1024;
function bigLog(head, tailLines, filler) {
  const parts = [...head];
  let size = Buffer.byteLength(parts.join('\n') + '\n');
  let i = 0;
  while (size < filler) {
    const l = NOISE(i++);
    parts.push(l);
    size += Buffer.byteLength(l) + 1;
  }
  return [...parts, ...tailLines].join('\n') + '\n';
}

await test('huge file: only the last 3 MB is read when starting', async () => {
  await withFile(bigLog([AREA('g1_1'), LVL('Zed', 2)], [AREA('g2_town')], BACKSCAN + 200_000), async (file) => {
    const realOpen = fs.promises.open;
    const reads = [];
    fs.promises.open = async (...args) => {
      const fh = await realOpen(...args);
      const read = fh.read.bind(fh);
      fh.read = (buf, off, len, pos) => (reads.push(len), read(buf, off, len, pos));
      return fh;
    };
    try {
      const { w, events } = await watch(file);
      assert.ok(reads.every((n) => n <= BACKSCAN), `read ${Math.max(...reads)} bytes`);
      // The area at the very start is out of reach; the one at the end is found. The old level is out of reach too.
      assert.deepEqual(kinds(events), ['status:true', 'area:g2_town']);
      w.stop();
    } finally {
      fs.promises.open = realOpen;
    }
  });
});

await test('huge file: an area just inside the 3 MB window is found, and live lines still work', async () => {
  const tail = [AREA('g3_8')];
  const body = bigLog([], [], BACKSCAN - 50_000);
  await withFile(NOISE('x').repeat(4000) + '\n' + tail.join('\n') + '\n' + body, async (file) => {
    const { w, events } = await watch(file);
    assert.deepEqual(kinds(events), ['status:true', 'area:g3_8']);
    events.length = 0;
    fs.appendFileSync(file, AREA('g3_town') + '\n');
    await w.poll();
    assert.deepEqual(kinds(events), ['area:g3_town']);
    w.stop();
  });
});

await test('huge file: the 3 MB cut landing inside an area line does not invent an area', async () => {
  // The cut falls in the middle of this line, after "Generating level 6".
  const cutLine = `${T} [DEBUG Client 2772] Generating level 6` + '1 area "g9_9" with seed 1';
  const after = bigLog([], [], 1000);
  const cutAt = cutLine.indexOf('level 6') + 'level 6'.length;
  const tailOfCut = cutLine.slice(cutAt);
  const filler = 'z'.repeat(BACKSCAN - Buffer.byteLength(tailOfCut + '\n' + after));
  await withFile(cutLine.slice(0, cutAt) + tailOfCut + '\n' + filler + after, async (file) => {
    const { w, events } = await watch(file);
    assert.ok(!events.some((e) => e.type === 'area'), kinds(events).join(','));
    w.stop();
  });
});

// ---------- history ends in the middle of a line ----------

await test('history ends mid-line: the rest of that line, written later, is still read', async () => {
  const line = AREA('g2_town', 22, 77);
  const cut = line.indexOf('g2_town') + 3;
  await withFile(AREA('g2_1') + '\n' + line.slice(0, cut), async (file) => {
    const { w, events } = await watch(file);
    events.length = 0;
    fs.appendFileSync(file, line.slice(cut) + '\n');
    await w.poll();
    assert.deepEqual(kinds(events), ['area:g2_town']);
    w.stop();
  });
});

console.log(errors ? `\n${errors} de ${checked} testes falharam.` : `leitura do Client.txt: ${checked} testes OK`);
process.exit(errors ? 1 : 0);
