// Usage: npm run test:class-wheel
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const wheel = await import('../renderer/src/web/class-wheel/class-wheel.ts');
const root = path.resolve(import.meta.dirname, '..');

let n = 0;
const test = (name, fn) => {
  fn();
  n++;
  console.log('ok', name);
};

// Deterministic sequence for Math.random stand-ins.
const seq = (...values) => {
  let i = 0;
  return () => values[i++ % values.length];
};

const DATA = {
  classes: [
    { en: 'Witch', pt: 'Bruxa', ascendancies: [{ en: 'Infernalist', pt: 'Infernalista' }, { en: 'Lich', pt: 'Lich' }] },
    { en: 'Ranger', pt: 'Patrulheira', ascendancies: [{ en: 'Deadeye', pt: 'Atiradora' }] },
    { en: 'Monk', pt: 'Monge', ascendancies: [] },
  ],
};

test('parses the shipped classes.json', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/classes.json'), 'utf8'));
  const classes = wheel.parseClasses(raw);
  assert.ok(classes.length >= 8, 'at least the eight early access classes');
  for (const c of classes) {
    assert.ok(c.en && c.pt, `names of ${c.en}`);
    assert.ok(c.ascendancies.length >= 1, `${c.en} has ascendancies`);
  }
  // PoE2DB gives the ascendancy in the feminine; the title of its page is the passive's name.
  assert.equal(classes.flatMap((c) => c.ascendancies).find((a) => a.en === 'Spirit Walker').pt, 'Andarilha Espiritual');
});

test('drops malformed entries', () => {
  const classes = wheel.parseClasses({ classes: [null, { en: '' }, { en: 'Witch', pt: 'Bruxa', ascendancies: [{ en: 'Lich', pt: '' }, 3] }] });
  assert.equal(classes.length, 1);
  assert.deepEqual(classes[0].ascendancies, [{ en: 'Lich', pt: 'Lich' }]);
  assert.deepEqual(wheel.parseClasses(null), []);
  assert.deepEqual(wheel.parseClasses({ classes: 'x' }), []);
});

test('class mode has one slice per class, ascendancy mode one per ascendancy', () => {
  const classes = wheel.parseClasses(DATA);
  assert.deepEqual(wheel.buildEntries(classes, 'class').map((e) => e.id), ['Witch', 'Ranger', 'Monk']);
  const asc = wheel.buildEntries(classes, 'ascendancy');
  assert.deepEqual(asc.map((e) => e.id), ['Witch/Infernalist', 'Witch/Lich', 'Ranger/Deadeye']);
  assert.equal(asc[2].className.en, 'Ranger');
  assert.equal(asc[2].classIndex, 1);
});

test('elimination removes the result and never mutates the old set', () => {
  const entries = wheel.buildEntries(wheel.parseClasses(DATA), 'class');
  const before = new Set();
  const after = wheel.eliminate(before, 'Ranger');
  assert.equal(before.size, 0);
  assert.deepEqual(wheel.withoutEliminated(entries, after).map((e) => e.id), ['Witch', 'Monk']);
  const all = ['Witch', 'Ranger', 'Monk'].reduce((s, id) => wheel.eliminate(s, id), new Set());
  assert.equal(wheel.withoutEliminated(entries, all).length, 0);
});

test('landing index covers every slice and stays in range', () => {
  assert.equal(wheel.pickLanding(8, seq(0, 0.5, 0.5)).index, 0);
  assert.equal(wheel.pickLanding(8, seq(0.999999, 0.5, 0.5)).index, 7);
  assert.equal(wheel.pickLanding(8, seq(1, 0.5, 0.5)).index, 7, 'rand() = 1 must not overflow');
  assert.throws(() => wheel.pickLanding(0));
});

test('a third of the stops sit next to a border, the rest inside the slice', () => {
  const nearStart = wheel.pickLanding(5, seq(0.1, 0.2, 0.5, 0.1));
  assert.ok(nearStart.offset >= 0.02 && nearStart.offset <= 0.08, `near the first border: ${nearStart.offset}`);
  const nearEnd = wheel.pickLanding(5, seq(0.1, 0.2, 0.5, 0.9));
  assert.ok(nearEnd.offset >= 0.92 && nearEnd.offset <= 0.98, `near the last border: ${nearEnd.offset}`);
  const middle = wheel.pickLanding(5, seq(0.1, 0.5, 0.5));
  assert.ok(middle.offset >= 0.12 && middle.offset <= 0.88, `inside: ${middle.offset}`);
  let near = 0;
  const TRIES = 6000;
  for (let i = 0; i < TRIES; i++) {
    const { offset } = wheel.pickLanding(10);
    assert.ok(offset > 0 && offset < 1);
    if (offset < 0.1 || offset > 0.9) near++;
  }
  assert.ok(near / TRIES > 0.28 && near / TRIES < 0.39, `share near a border: ${near / TRIES}`);
});

test('the rotation lands the pointer on the chosen slice, always forward and with full turns', () => {
  for (const count of [1, 2, 8, 10, 27]) {
    let rot = 0;
    for (let i = 0; i < 50; i++) {
      const landing = wheel.pickLanding(count);
      const next = wheel.targetRotation(rot, landing, count);
      assert.ok(next - rot >= wheel.FULL_TURNS * 360, 'spins at least the full turns');
      assert.ok(next - rot < (wheel.FULL_TURNS + 1) * 360, 'never more than one extra turn');
      assert.equal(wheel.sliceAt(next, count), landing.index, `count ${count}, slice ${landing.index}`);
      rot = next;
    }
  }
});

test('reduced motion: fewer turns still land on the chosen slice', () => {
  const landing = wheel.pickLanding(12);
  const next = wheel.targetRotation(90, landing, 12, 2);
  assert.ok(next - 90 >= 2 * 360 && next - 90 < 3 * 360, `two turns: ${next - 90}`);
  assert.equal(wheel.sliceAt(next, 12), landing.index);
});

test('slice shape: points up, as wide as its share, a full circle for a single entry', () => {
  assert.match(wheel.sliceShape(1, 100, 84).d, /A100 100 0 1 1 100 0A/);
  assert.equal(wheel.sliceShape(4, 100, 84).d, 'M0 0L-70.71 -70.71A100 100 0 0 1 70.71 -70.71Z');
  assert.match(wheel.sliceShape(2, 100, 84).d, /^M0 0L-100\.00 -0\.00A/);
  assert.match(wheel.sliceShape(4, 100, 84).band, /^M-59\.40 -59\.40A84 84/);
});

test('label font shrinks only for long names', () => {
  assert.equal(wheel.fitFont('Monk', 50, 6.4), 6.4);
  const long = wheel.fitFont('Disciple of Varashta', 44, 6.4);
  assert.ok(long < 6.4 && long * 0.6 * 20 <= 45);
});

console.log(`${n} testes ok`);
