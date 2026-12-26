// Usage: npm run test:beginner-slides
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const { BEGINNER_SLIDES } = await import('../renderer/src/web/help/beginner-slides.ts');
const { PT_BR } = await import('../renderer/src/web/i18n/pt-BR.ts');
const { EN } = await import('../renderer/src/web/i18n/en.ts');

let n = 0;
const test = (name, fn) => {
  fn();
  n++;
  console.log('ok', name);
};

// The slide keys are built from parts, so check:i18n cannot see them.
const keysOf = (s) => [
  `start2.${s.id}.title`,
  `start2.${s.id}.text`,
  `start2.topic.${s.topic}`,
  ...s.points.flatMap((p) => [`start2.${s.id}.${p.id}.t`, `start2.${s.id}.${p.id}.d`]),
  ...(s.goto ? [s.goto.label] : []),
];

test('ten to twelve short slides', () => {
  assert.ok(BEGINNER_SLIDES.length >= 10 && BEGINNER_SLIDES.length <= 12, `${BEGINNER_SLIDES.length} slides`);
  assert.equal(new Set(BEGINNER_SLIDES.map((s) => s.id)).size, BEGINNER_SLIDES.length, 'unique ids');
});

test('every text exists in Portuguese and English', () => {
  for (const s of BEGINNER_SLIDES)
    for (const k of keysOf(s)) {
      assert.ok(PT_BR[k], `pt-BR: ${k}`);
      assert.ok(EN[k], `en: ${k}`);
    }
});

test('every image ships with the app', () => {
  for (const s of BEGINNER_SLIDES)
    for (const src of [...(s.art ?? []), ...s.points.map((p) => p.img).filter(Boolean)])
      assert.ok(fs.existsSync(path.join(root, 'renderer/public', src)), `missing ${src}`);
});

test('currency points show the currency image', () => {
  for (const s of BEGINNER_SLIDES.filter((x) => x.topic === 'currency'))
    for (const p of s.points) assert.ok(p.img && p.cur, `${s.id}.${p.id}`);
});

console.log(`${n} testes ok`);
