// Usage: npm run test:rewards-scan (Ritual / Well of Souls reading: switch, OCR answer, screen type, icon search, GGG rules)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { Worker } from 'node:worker_threads';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
const dir = path.join(root, 'main/src/rewards-scan');
const { readExperimental, isRewardsScanOn } = require(path.join(dir, 'experimental.cjs'));
const { parseOcrOutput } = require(path.join(dir, 'ocr.cjs'));
const { panelRegion, namesRegion, classifyScreen, ritualGrid, wellSlot, rewardsPayload } = require(path.join(dir, 'scan-parse.cjs'));
const { findInGrid, iconFeature } = require(path.join(dir, 'icon-match.cjs'));

let errors = 0;
let checked = 0;
const ok = (cond, msg) => {
  checked++;
  if (!cond && ++errors <= 30) console.log('ERRO: ' + msg);
};
const same = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);

// --- experimental.json: only calibration, never the feature itself ---
const fakeFs = (text, size = text?.length ?? 0) => ({
  statSync: () => {
    if (text === null) throw new Error('ENOENT');
    return { isFile: () => true, size };
  },
  readFileSync: () => text,
});
const OFF = { saveCaptures: false, ritualGrid: null };
same(readExperimental('x', fakeFs(null)), OFF, 'sem arquivo: nada salvo');
same(readExperimental('x', fakeFs('{"rewardsScan": true}')), OFF, 'o arquivo não liga a leitura');
same(readExperimental('x', fakeFs('\uFEFF{"saveCaptures": true}')).saveCaptures, true, 'arquivo com BOM do Bloco de Notas');
same(readExperimental('x', fakeFs('{"saveCaptures": "true"}')).saveCaptures, false, 'texto "true" não liga');
same(readExperimental('x', fakeFs('{"saveCaptures": true}', 10_000)), OFF, 'arquivo grande demais');
same(readExperimental('x', fakeFs('not json')), OFF, 'arquivo quebrado');
same(readExperimental('x', fakeFs('[true]')), OFF, 'lista não vale');
same(readExperimental('x', fakeFs('{"ritualGrid":{"cellFrac":0.04,"top":2,"left":"x"}}')).ritualGrid, { cellFrac: 0.04 }, 'grade: só números entre 0 e 1');

// --- the switch in the settings: only an explicit true turns the key on ---
for (const [cfg, want] of [[undefined, false], [{}, false], [{ enabled: false }, false], [{ enabled: 'true' }, false], [{ enabled: true }, true]]) same(isRewardsScanOn({ rewardsScan: cfg }), want, `leitura com ${JSON.stringify(cfg)}`);
same(isRewardsScanOn(null), false, 'sem configuração: desligada');

// --- OCR helper answer ---
const good = parseOcrOutput('{"lang":"en-US","lines":[{"t":" +92 to maximum Life ","x":10.4,"y":-3,"w":100,"h":20},{"t":""},{"x":1}]}');
same(good.ok, true, 'ocr: resposta boa');
same(good.lines, [{ t: '+92 to maximum Life', x: 10, y: 0, w: 100, h: 20 }], 'ocr: linhas limpas');
same(parseOcrOutput('{"lines":{"t":"Only","x":1,"y":2,"w":3,"h":4}}').lines.length, 1, 'ocr: uma linha só (PowerShell não faz lista)');
same(parseOcrOutput('{"error":"no-engine"}').error, 'no-engine', 'ocr: sem idioma instalado');
same(parseOcrOutput('garbage').ok, false, 'ocr: resposta quebrada');
same(parseOcrOutput(JSON.stringify({ lines: Array.from({ length: 900 }, () => ({ t: 'x'.repeat(999), x: 0, y: 0, w: 1, h: 1 })) })).lines.length, 400, 'ocr: limite de linhas');

// --- which panel: positions read from real 3840x2160 captures (21/12/2026) ---
const L = (t, x, y, w, h) => ({ t, x, y, w, h });
const UHD = [3840, 2160];
const corner = L('The Well of Souls', 2211, 94, 269, 28);
const ritLines = [L('FAVOU RS', 1151, 287, 197, 38), L('4.572 TRIBUTE', 1155, 437, 305, 41), L('INVENTORY', 3054, 125, 241, 34)];
const wellTexts = [L('THV WELL OF SOULS', 1108, 431, 293, 32), L('43% INCREASED CRITICAL HIT CHANCE', 945, 1049, 619, 31), L('10% INCREASED SPIRIT RESERVATION EFFICIENCY OF SKILLS', 790, 1211, 932, 28), L('GAIN 32 MANA PER ENEMY KILLED', 984, 1373, 544, 31), L('CONFIRM', 1176, 1512, 158, 23)];
const chat = [L('Hi, I would like to buy 1x Divine Orb', 390, 1427, 303, 30), L('2.475/2.475', 241, 1637, 162, 36)];
const rit = classifyScreen(ritLines, 2160);
same([rit.kind, rit.header.t], ['ritual', 'FAVOU RS'], 'título do Ritual lido com espaço no meio');
same(classifyScreen(ritLines.slice(1), 2160), { kind: 'ritual', header: null, lines: [] }, 'Ritual só pelo Tribute: sem título');
same(classifyScreen([L('Favours from the king', 1151, 287, 197, 38)], 2160).kind, 'none', 'frase com Favours não é o título');
const well = classifyScreen([corner, ...wellTexts, ...chat], 2160);
same([well.kind, well.lines.length], ['well', 4], 'Well: opções e botão, sem chat nem canto');
same(classifyScreen([corner, ...chat], 2160).kind, 'none', 'só o nome da área no canto: nenhuma janela');
same(classifyScreen(chat, 2160).kind, 'none', 'um pedido de compra no chat não é Remnant');
const list = [L("6x Arcanist's Etcher", 660, 320, 380, 40), L('Ix Divine Orb', 800, 416, 240, 40), L('3x Exalted Orb', 780, 512, 260, 40)];
const rem = classifyScreen([...list, ...chat], 2160);
same([rem.kind, rem.lines.length], ['remnant', 3], 'Remnant: a lista da esquerda');
// Real screen (22/12/2026), names only: the title is not read and a gem comes without its level.
const fire = [["2x Gemcutter's Prism", 355, 164, 180, 15], ["2x Glassblower's Bauble", 334, 211, 202, 16], ["IX Lesser Jeweller's Orb", 338, 259, 198, 18], ['Uncut Spirit Gem', 388, 308, 147, 18], ['2x Orb of Transmutation', 326, 354, 209, 15], ['2x Orb of Augmentation', 330, 401, 204, 20]].map((l) => L(...l));
same([classifyScreen(fire, 1080).kind, classifyScreen(fire, 1080).lines.length], ['remnant', 6], 'Remnant: tela real');
const nr = namesRegion(1920, 1080);
ok(fire.every((l) => l.x > nr.x && l.x + l.w < nr.x + nr.width && l.y > nr.y && l.y + l.h < nr.y + nr.height), 'Remnant: a segunda leitura cobre todos os nomes');
same(namesRegion(5120, 2160, 640).x - 640, namesRegion(3840, 2160).x, 'Remnant: ultrawide');
const wide = (l) => ({ ...l, x: l.x + 640 });
same([classifyScreen(ritLines.map(wide), 2160, 640).kind, classifyScreen([...list, ...chat].map(wide), 2160, 640).lines.length], ['ritual', 3], 'ultrawide: painéis a partir da área 16:9');
same([panelRegion(5120, 2160, 640).x, Math.round(ritualGrid(null, 5120, 2160, null, 640).x - 640)], [640, 617], 'ultrawide: área e grade deslocadas');
same(classifyScreen(null, 2160).kind, 'none', 'sem texto: nenhuma');
const panel = panelRegion(...UHD);
ok(panel.x === 0 && panel.y === 216 && panel.width === 2592 && panel.y + panel.height < 2160, 'área lida: começa abaixo da pílula');
ok(panelRegion(1024, 768).width <= 1024, 'área lida dentro de uma janela estreita');
const grid = ritualGrid(rit.header, ...UHD, null);
ok(Math.abs(grid.x - 617) < 4 && Math.abs(grid.y - 534) < 4 && Math.abs(grid.cell - 105.4) < 0.5, `grade medida na foto: ${JSON.stringify(grid)}`);
const loose = ritualGrid(null, ...UHD, null);
ok(Math.abs(loose.x - grid.x) < 6 && Math.abs(loose.y - grid.y) < 6, 'grade sem título: mesmo lugar');
same(ritualGrid(rit.header, 1000, 1000, { cellFrac: 0.05, top: 0.2, left: 0.1 }), { x: 100, y: 200, cell: 50, cols: 12, rows: 10 }, 'grade calibrada');
const slot = wellSlot(well.header, ...UHD);
ok(slot.x < 1138 && slot.x + slot.width > 1370 && slot.y < 515 && slot.y + slot.height > 940, `lugar do item no Well: ${JSON.stringify(slot)}`);
same(wellSlot(L('x', 0, 0, 10, 10), 200, 200), null, 'lugar do item fora da foto');

// --- icon search on a synthetic picture ---
const ICON = 64;
const makeIcon = (fn) => {
  const b = Buffer.alloc(ICON * ICON * 4);
  for (let y = 0; y < ICON; y++)
    for (let x = 0; x < ICON; x++) {
      const [r, g, bl] = fn(x / ICON, y / ICON);
      const i = (y * ICON + x) * 4;
      b[i] = bl;
      b[i + 1] = g;
      b[i + 2] = r;
      b[i + 3] = 255;
    }
  return b;
};
const shapes = {
  'divine orb': (x, y) => [230 * x, 200 * (1 - y), 60],
  'chaos orb': (x, y) => ((x - 0.5) ** 2 + (y - 0.5) ** 2 < 0.12 ? [200, 120, 30] : [30, 20, 15]),
  'omen of light': (x, y) => [80, 220 * y, 220 * x],
};
const templates = Object.entries(shapes).map(([name, fn]) => ({ name, cat: 'currency', ...iconFeature(makeIcon(fn), ICON, ICON) }));
ok(templates.every((t) => t.at?.length && t.val?.length), 'molde de cada ícone');

const W = 480;
const H = 320;
const scene = () => {
  const b = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const n = (i * 7919) % 5;
    b[i * 4] = 16 + n;
    b[i * 4 + 1] = 18 + n;
    b[i * 4 + 2] = 22 + n;
    b[i * 4 + 3] = 255;
  }
  return b;
};
const paste = (img, fn, x0, y0, size) => {
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const [r, g, bl] = fn(x / size, y / size);
      const i = ((y0 + y) * W + x0 + x) * 4;
      img[i] = bl;
      img[i + 1] = g;
      img[i + 2] = r;
    }
};
const img = scene();
const cells = { x: 20, y: 10, cell: 48, cols: 9, rows: 6 };
paste(img, shapes['divine orb'], 20 + 48, 10 + 48, 48);
paste(img, shapes['chaos orb'], 20 + 48 * 4 + 1, 10 + 48 * 2, 48);
const hits = findInGrid(img, W, H, cells, templates);
same(hits.map((h) => [h.name, h.x, h.y]), [['divine orb', 68, 58], ['chaos orb', 212, 106]], 'os dois itens, nas células deles');
same(findInGrid(scene(), W, H, cells, templates), [], 'grade vazia: nada');
same(findInGrid(img, W, H, { ...cells, cols: 1 }, templates), [], 'item fora da grade não conta');
same(findInGrid(img, W, H, { ...cells, x: -900 }, templates), [], 'grade fora da foto: nada');
same(findInGrid(img, W, H, cells, [...templates, { ...templates[0], name: 'greater divine orb' }]).map((h) => h.name), ['chaos orb'], 'mesma arte em dois itens: não chuta');

// --- icon PNGs decoded without Electron (8-bit RGBA, every row filter) ---
const crc = (buf) => {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, sum]);
};
const paeth = (a, b, c) => {
  const p = a + b - c;
  const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};
// BGRA (straight alpha) → PNG bytes; row y uses filter y % 5.
const encodePng = (bgra, w, h) => {
  const stride = w * 4;
  const rgba = Buffer.from(bgra);
  for (let i = 0; i < rgba.length; i += 4) [rgba[i], rgba[i + 2]] = [rgba[i + 2], rgba[i]];
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const f = y % 5;
    raw[y * (stride + 1)] = f;
    for (let x = 0; x < stride; x++) {
      const v = rgba[y * stride + x];
      const a = x >= 4 ? rgba[y * stride + x - 4] : 0;
      const b = y ? rgba[(y - 1) * stride + x] : 0;
      const c = x >= 4 && y ? rgba[(y - 1) * stride + x - 4] : 0;
      const pred = [0, a, b, (a + b) >> 1, paeth(a, b, c)][f];
      raw[y * (stride + 1) + 1 + x] = (v - pred) & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};
const { decodePng } = require(path.join(dir, 'icon-png.cjs'));
const iconPx = makeIcon(shapes['omen of light']);
for (let i = 3; i < iconPx.length; i += 16) iconPx[i] = 128;
const decoded = decodePng(encodePng(iconPx, ICON, ICON));
ok(decoded && decoded.w === ICON && decoded.h === ICON && decoded.bgra.equals(iconPx), 'PNG lido igual ao original (cores e transparência)');
same(decodePng(Buffer.from('not a png')), null, 'arquivo que não é PNG');
const solid = makeIcon(shapes['divine orb']);
same(iconFeature(decodePng(encodePng(solid, ICON, ICON)).bgra, ICON, ICON), iconFeature(solid, ICON, ICON), 'molde igual ao da imagem original');

// --- real capture (3840x2160): three Omens and two dimmed uniques, with the app's own icons ---
const pub = path.join(root, 'renderer/public');
const ninja = Object.entries(JSON.parse(fs.readFileSync(path.join(pub, 'data/icons.json'), 'utf8')).names).filter(([, rel]) => rel.startsWith('icons/ninja/'));
const real = ninja.flatMap(([name, rel]) => {
  const png = decodePng(fs.readFileSync(path.join(pub, rel)));
  const f = png && iconFeature(png.bgra, png.w, png.h);
  return f ? [{ name, cat: '', ...f }] : [];
});
const shot = decodePng(fs.readFileSync(path.join(root, 'scripts/fixtures/rewards/ritual-4k.png')));
const found = findInGrid(shot.bgra, shot.w, shot.h, { x: 10, y: 10, cell: 105.4, cols: 2, rows: 5 }, real);
same(found.map((h) => h.name), ['omen of dextral crystallisation', 'omen of sinistral crystallisation', 'omen of gambling'], 'foto real: os três Omens e nada nos únicos apagados');

// Set-aside rewards that cannot be paid for lose their colour and get darker.
const dull = Buffer.from(shot.bgra);
for (let i = 0; i < dull.length; i += 4) dull[i] = dull[i + 1] = dull[i + 2] = 0.6 * (0.114 * dull[i] + 0.587 * dull[i + 1] + 0.299 * dull[i + 2]);
same(findInGrid(dull, shot.w, shot.h, { x: 10, y: 10, cell: 105.4, cols: 2, rows: 5 }, real).map((h) => h.name), found.map((h) => h.name), 'foto sem cor: os mesmos três Omens');

// --- the search runs in a worker thread with the icons decoded there ---
const workerIcons = Object.entries(shapes).map(([name, fn]) => ({ name, cat: 'currency', png: new Uint8Array(encodePng(makeIcon(fn), ICON, ICON)) }));
const worker = new Worker(path.join(dir, 'icon-worker.cjs'));
const askWorker = (msg) => new Promise((resolve) => {
  worker.once('message', resolve);
  const bgra = new Uint8Array(msg.bitmap).buffer;
  worker.postMessage({ ...msg, bitmap: undefined, bgra }, [bgra]);
});
const w1 = await askWorker({ id: 1, bitmap: img, imgW: W, imgH: H, grid: cells, icons: workerIcons });
same(w1.templates, 3, 'worker: três moldes');
same(w1.items, hits, 'worker: mesmo resultado da busca direta');
const w2 = await askWorker({ id: 2, bitmap: scene(), imgW: W, imgH: H, grid: cells, icons: null });
same([w2.id, w2.items, w2.templates], [2, [], 3], 'worker: moldes guardados entre leituras');
worker.postMessage({ id: 3, icons: workerIcons });
same((await new Promise((res) => worker.once('message', res))).templates, 3, 'worker: só preparar os moldes, sem foto');
await worker.terminate();

// --- OCR temp folder: leftovers of a killed app are removed ---
const { clearLeftovers } = require(path.join(dir, 'ocr.cjs'));
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-ocr-test-'));
fs.mkdirSync(path.join(tmpRoot, 'scan-old'));
fs.writeFileSync(path.join(tmpRoot, 'scan-old', 'screen.png'), 'x');
fs.writeFileSync(path.join(tmpRoot, 'scan-1.png'), 'x');
const other = `scan-${process.ppid}-abc`;
fs.mkdirSync(path.join(tmpRoot, other));
fs.mkdirSync(path.join(tmpRoot, 'scan-99999999-abc'));
fs.mkdirSync(path.join(tmpRoot, `scan-${process.pid}-abc`));
await clearLeftovers(tmpRoot);
same(fs.readdirSync(tmpRoot), [other], 'sobras de leitura apagadas; a pasta de outra cópia aberta do app fica');
fs.rmSync(tmpRoot, { recursive: true, force: true });

// --- the reader itself: two readings with the same helper (Windows only) ---
if (process.platform === 'win32') {
  const { recognize, startOcr, stopOcr } = require(path.join(dir, 'ocr.cjs'));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-ocr-live-'));
  same((await recognize(Buffer.alloc(8), 10, 10, 'en', work)).error, 'no-image', 'ocr: tamanho que não bate com a imagem');
  const first = await recognize(shot.bgra, shot.w, shot.h, 'en', work);
  const pid = startOcr(work).child?.pid;
  const second = await recognize(shot.bgra, shot.w, shot.h, 'en', work);
  if (first.error === 'no-engine') console.log('(sem leitor de texto do Windows: leitura pulada)');
  else ok(first.ok && second.ok, `ocr: duas leituras seguidas (${first.error || ''} ${second.error || ''})`);
  same(startOcr(work).child?.pid, pid, 'ocr: o mesmo leitor continua aberto');
  same(fs.readdirSync(startOcr(work).dir), ['ocr.ps1'], 'ocr: foto apagada depois de lida');
  fs.rmSync(startOcr(work).dir, { recursive: true, force: true });
  same((await recognize(shot.bgra, shot.w, shot.h, 'en', work)).error, first.error, 'ocr: pasta temporária apagada com o app aberto');
  const waiting = recognize(shot.bgra, shot.w, shot.h, 'en', work);
  stopOcr();
  same((await waiting).ok, false, 'ocr: parar no meio responde em vez de travar');
  same(fs.readdirSync(path.join(work, 'guia-do-exilado-ocr')), [], 'ocr: pasta apagada ao parar');
  fs.rmSync(work, { recursive: true, force: true });
}

// --- GGG rules in the code: one capture per key press, no timer reading the screen ---
const src = Object.fromEntries(fs.readdirSync(dir).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
for (const [f, text] of Object.entries(src)) ok(!/setInterval\s*\(/.test(text), `${f}: nada de leitura repetida`);
same(Object.keys(src).filter((f) => /desktopCapturer\.getSources/.test(src[f])), ['rewards-scan.cjs'], 'captura só num lugar');
ok(!/\b(keybd_event|sendInput|SendInput|sendItemCopy|mouse_event)\b/.test(Object.values(src).join('\n')), 'nenhuma tecla ou clique mandado ao jogo');
ok(/if \(!foregroundInfo\(\)\.poeFocused\) return/.test(src['rewards-scan.cjs']), 'só com o jogo em foco');
const hotkeys = fs.readFileSync(path.join(root, 'main/src/shortcuts/hotkeys.cjs'), 'utf8');
ok(/if \(rewardsScan\.rewardsScanOn\(\) && hk\.rewardsScan\) \{\s*bindFn\(hk\.rewardsScan/.test(hotkeys), 'tecla só registrada com a opção ligada');
ok(hotkeys.indexOf('rewardsScan.stopRewardsScan()') < hotkeys.indexOf('if (!shared.hotkeysActive) return;'), 'desligar encerra o leitor na hora, mesmo com o jogo fora de foco');
const cfgSrc = fs.readFileSync(path.join(root, 'renderer/src/web/background/config.service.ts'), 'utf8');
ok(/rewardsScan: ''/.test(cfgSrc), 'tecla vazia por padrão');
ok(/rewardsScan: \{ enabled: false,/.test(cfgSrc), 'desligada por padrão');
const ipcSrc = fs.readFileSync(path.join(root, 'main/src/app/ipc.cjs'), 'utf8');
ok(/const switched = \[[^\]]*'rewardsScan'/.test(ipcSrc), 'ligar ou desligar registra as teclas de novo na hora');
ok(!/-EncodedCommand/.test(src['ocr.cjs']), 'sem comando codificado (o caminho da imagem vai por variável de ambiente)');
ok(/mkdtemp\(/.test(src['ocr.cjs']) && /clearLeftovers\(root\)/.test(src['ocr.cjs']), 'OCR em pasta própria, sobras apagadas antes');
ok(!/icon-match\.cjs|findInGrid\(|nativeImage/.test(src['rewards-scan.cjs']), 'busca de ícones fora da thread principal');
ok(!/require\('electron'\)/.test(src['icon-worker.cjs'] + src['icon-match.cjs'] + src['icon-png.cjs']), 'worker sem Electron');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
ok(pkg.build.files.includes('main/src/**'), 'worker vai no app empacotado');
ok(pkg.build.asarUnpack.includes('main/src/rewards-scan/{icon-match,icon-png,icon-worker}.cjs'), 'worker fora do app.asar');
ok(/app\.asar\.unpacked/.test(src['icon-search.cjs']), 'worker carregado da pasta desempacotada');
const mainSrc = fs.readFileSync(path.join(root, 'main/src/main.cjs'), 'utf8');
ok(/will-quit[\s\S]*rewardsScan\.stopRewardsScan\(\)/.test(mainSrc), 'worker encerrado ao sair');

// --- progress pill: shown before the picture, above the part that is read ---
const prog = rewardsPayload({ kind: 'progress', step: 'read' });
same([prog.kind, prog.step, prog.lines, prog.items], ['progress', 'read', [], []], 'pílula: passo sem dados da tela');
same(rewardsPayload({ error: 'capture' }).kind, 'error', 'erro por padrão');
const scanFn = src['rewards-scan.cjs'].slice(src['rewards-scan.cjs'].indexOf('async function scanOnce'));
// After the busy check (which only updates a pill already on screen).
const reading = scanFn.slice(scanFn.indexOf('busy = true;'));
const capAt = reading.indexOf('await captureGame()');
const pillAt = reading.indexOf("await showStep('read')");
const paintAt = reading.indexOf('await rewardsWindow.whenPainted()');
ok(pillAt > 0 && paintAt > pillAt && capAt > paintAt, 'pílula na tela (e resultado antigo fora) antes da foto');
ok(!/toPNG\(/.test(src['rewards-scan.cjs']), 'nada de PNG no caminho da leitura');
ok(/setTimeout\(\(\) => state\.onPainted/.test(src['rewards-window.cjs']), 'tela presa não segura a leitura');
ok(/'rscan:close', \(\) => \{\s*if \(!busy\)/.test(src['rewards-scan.cjs']), 'fechar não esconde a leitura em andamento');
ok(/catch \(err\) \{[\s\S]*error: 'failed'/.test(scanFn), 'erro inesperado mostra o motivo');

console.log(errors ? `${errors} erro(s) em ${checked} conferências` : `ok: ${checked} conferências`);
// Not process.exit(): right after a worker thread, Node sometimes never ends (3 in 60 runs).
process.exitCode = errors ? 1 : 0;
