'use strict';
// Pictures of the passives that can be instilled, read from the installed PoB2. Run again when a patch brings new passives.
// Usage: npx electron dataParser/build-passive-icons.cjs [PoB2 folder]
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { app, nativeImage } = require('electron');

const OUT = path.join(__dirname, '..', 'renderer', 'public', 'icons', 'passives');
const SHEETS = ['skills_128_128_BC1.dds.zst', 'skills_64_64_BC1.dds.zst'];
const DX10_HEADER = 148;
const SIDE = 88;
const QUALITY = 86;

function newestTree(root) {
  const dir = path.join(root, 'TreeData');
  const versions = fs.readdirSync(dir).filter((v) => /^\d+_\d+$/.test(v) && fs.existsSync(path.join(dir, v, 'tree.json')));
  const newest = versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  if (!newest) throw new Error('nenhum tree.json em ' + dir);
  return path.join(dir, newest);
}

function readSheet(dir, file) {
  const raw = zlib.zstdDecompressSync(fs.readFileSync(path.join(dir, file)));
  const layers = raw.readUInt32LE(140);
  return { raw, side: raw.readUInt32LE(16), stride: (raw.length - DX10_HEADER) / layers };
}

// BC1 blocks to BGRA, which is what nativeImage takes.
function decode({ raw, side, stride }, layer) {
  const out = Buffer.alloc(side * side * 4, 255);
  const rgb = (v) => [((v >> 11) * 255) / 31, (((v >> 5) & 63) * 255) / 63, ((v & 31) * 255) / 31];
  let at = DX10_HEADER + layer * stride;
  for (let y = 0; y < side; y += 4) {
    for (let x = 0; x < side; x += 4, at += 8) {
      const [v0, v1, bits] = [raw.readUInt16LE(at), raw.readUInt16LE(at + 2), raw.readUInt32LE(at + 4)];
      const [a, b] = [rgb(v0), rgb(v1)];
      const mix = (i, j) => a.map((c, k) => (c * i + b[k] * j) / (i + j));
      const palette = v0 > v1 ? [a, b, mix(2, 1), mix(1, 2)] : [a, b, mix(1, 1), [0, 0, 0]];
      for (let i = 0; i < 16; i++) {
        const [r, g, bl] = palette[(bits >>> (i * 2)) & 3];
        out.set([bl, g, r], ((y + (i >> 2)) * side + x + (i & 3)) * 4);
      }
    }
  }
  return out;
}

function build(root) {
  const dir = newestTree(root);
  const tree = JSON.parse(fs.readFileSync(path.join(dir, 'tree.json'), 'utf8'));
  const icons = [...new Set(Object.values(tree.nodes).filter((n) => n.recipe?.length === 3 && n.icon).map((n) => n.icon))];
  const sheets = SHEETS.map((file) => ({ ...readSheet(dir, file), coords: tree.ddsCoords[file] }));
  const written = new Map();
  const missing = [];
  fs.mkdirSync(OUT, { recursive: true });
  for (const icon of icons) {
    const sheet = sheets.find((s) => s.coords[icon] !== undefined);
    if (!sheet) {
      missing.push(icon);
      continue;
    }
    // Same name rule as passiveImage() in anoint-logic.ts.
    const file = path.posix.basename(icon, '.dds').toLowerCase() + '.jpg';
    if (written.has(file)) throw new Error(`duas imagens com o mesmo nome: ${icon} e ${written.get(file)}`);
    const picture = nativeImage.createFromBitmap(decode(sheet, sheet.coords[icon] - 1), { width: sheet.side, height: sheet.side });
    const small = sheet.side > SIDE ? picture.resize({ width: SIDE, height: SIDE, quality: 'best' }) : picture;
    fs.writeFileSync(path.join(OUT, file), small.toJPEG(QUALITY));
    written.set(file, icon);
  }
  console.log(`${path.basename(dir)}: ${written.size} imagens de passivas em ${path.relative(process.cwd(), OUT)}`);
  if (missing.length) console.log('sem imagem no PoB2:', missing.join(', '));
}

app.whenReady().then(() => {
  let code = 0;
  try {
    build(process.argv[2] || path.join(app.getPath('appData'), 'Path of Building Community (PoE2)'));
  } catch (err) {
    console.error(err);
    code = 1;
  }
  app.exit(code);
});
