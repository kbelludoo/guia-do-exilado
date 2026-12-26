'use strict';
// Windows' own text recognition (Windows.Media.Ocr) through the built-in PowerShell: no extra package, nothing leaves the PC.
// The helper stays open between readings: starting it costs more than reading the text.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const TIMEOUT_MS = 15_000;
const MAX_OUTPUT = 2 * 1024 * 1024;
const MAX_LINES = 400;
const MAX_TEXT = 300;
const MAX_SIDE = 10_000;
const LANGS = new Set(['en', 'pt']);

// One request per input line: id, language, width, height. The picture's path comes from the environment, never from the command.
// It ends by itself when the app closes its input.
const SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation${'`'}1' })[0]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics, ContentType = WindowsRuntime]
$ocrTask = $asTask.MakeGenericMethod([Windows.Media.Ocr.OcrResult])
$engines = @{}
function Get-Engine($tag) {
  if (-not $engines.ContainsKey($tag)) {
    $e = $null
    foreach ($l in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) { if (-not $e -and $l.LanguageTag.StartsWith($tag)) { $e = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($l) } }
    if (-not $e) { $e = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
    $engines[$tag] = $e
  }
  $engines[$tag]
}
[Console]::Out.WriteLine('{"ready":true}')
while ($null -ne ($req = [Console]::In.ReadLine())) {
  $p = $req.Split(' ')
  try {
    $engine = Get-Engine $p[1]
    if (-not $engine) { [Console]::Out.WriteLine('{"id":' + [int]$p[0] + ',"error":"no-engine"}'); continue }
    $bytes = [System.IO.File]::ReadAllBytes($env:GDE_OCR_IMAGE)
    $buf = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($bytes)
    $bmp = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer($buf, [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [int]$p[2], [int]$p[3])
    $task = $ocrTask.Invoke($null, @($engine.RecognizeAsync($bmp)))
    $null = $task.Wait(12000)
    $lines = @(foreach ($ln in $task.Result.Lines) {
      $x1 = 1e9; $y1 = 1e9; $x2 = 0; $y2 = 0
      foreach ($w in $ln.Words) { $r = $w.BoundingRect; $x1 = [Math]::Min($x1, $r.X); $y1 = [Math]::Min($y1, $r.Y); $x2 = [Math]::Max($x2, $r.X + $r.Width); $y2 = [Math]::Max($y2, $r.Y + $r.Height) }
      if ($x2 -gt 0) { @{ t = $ln.Text; x = [int]$x1; y = [int]$y1; w = [int]($x2 - $x1); h = [int]($y2 - $y1) } }
    })
    $bmp.Dispose(); $bmp = $null; $buf = $null; $bytes = $null; $task = $null
    [Console]::Out.WriteLine((ConvertTo-Json -Compress -Depth 4 @{ id = [int]$p[0]; lang = $engine.RecognizerLanguage.LanguageTag; lines = $lines }))
    [GC]::Collect()
  } catch { [Console]::Out.WriteLine('{"id":' + [int]$p[0] + ',"error":"read-failed"}') }
}
`;

const num = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0);

// The helper's answer is checked like any outside data.
function parseOcrOutput(stdout) {
  let raw;
  try {
    raw = JSON.parse(String(stdout || '').trim());
  } catch {
    return { ok: false, error: 'bad-output', lines: [] };
  }
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'bad-output', lines: [] };
  if (raw.error) return { ok: false, error: String(raw.error).slice(0, 40), lines: [] };
  const list = Array.isArray(raw.lines) ? raw.lines : raw.lines && typeof raw.lines === 'object' ? [raw.lines] : [];
  const lines = list
    .filter((l) => l && typeof l.t === 'string' && l.t.trim())
    .slice(0, MAX_LINES)
    .map((l) => ({ t: l.t.trim().slice(0, MAX_TEXT), x: num(l.x), y: num(l.y), w: num(l.w), h: num(l.h) }));
  return { ok: true, lang: typeof raw.lang === 'string' ? raw.lang.slice(0, 12) : '', lines };
}

function powershellPath() {
  const root = process.env.SystemRoot || 'C:\\Windows';
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

// Folders of a killed app (game pictures). The name says whose it is: another copy of the app may be open and using its own.
async function clearLeftovers(root) {
  const all = await fs.promises.readdir(root).catch(() => []);
  const names = all.filter((n) => {
    const pid = Number(/^scan-(\d+)-/.exec(n)?.[1]);
    return !pid || pid === process.pid || !processAlive(pid);
  });
  await Promise.all(names.map((n) => fs.promises.rm(path.join(root, n), { recursive: true, force: true }).catch(() => undefined)));
}

let helper = null;
let nextId = 0;

// Every waiting reading gets an answer, whatever ended the helper.
function endHelper(h, error) {
  if (helper === h) helper = null;
  for (const done of h.waiting.values()) done({ ok: false, error, lines: [] });
  h.waiting.clear();
  h.child?.kill();
  try {
    if (h.dir) fs.rmSync(h.dir, { recursive: true, force: true });
  } catch {
    // A file still in use: clearLeftovers takes it at the next start.
  }
  h.dir = '';
}

function onOutput(h, chunk) {
  h.out += chunk;
  if (h.out.length > MAX_OUTPUT) return endHelper(h, 'bad-output');
  for (let nl = h.out.indexOf('\n'); nl >= 0; nl = h.out.indexOf('\n')) {
    const line = h.out.slice(0, nl);
    h.out = h.out.slice(nl + 1);
    const id = Number(/"id":(\d+)/.exec(line)?.[1]);
    const done = h.waiting.get(id);
    if (!done) continue;
    h.waiting.delete(id);
    done(parseOcrOutput(line));
  }
}

async function launch(h, tempDir) {
  const root = path.join(String(tempDir), 'guia-do-exilado-ocr');
  await fs.promises.mkdir(root, { recursive: true });
  await clearLeftovers(root);
  h.dir = await fs.promises.mkdtemp(path.join(root, `scan-${process.pid}-`));
  h.image = path.join(h.dir, 'panel.raw');
  const script = path.join(h.dir, 'ocr.ps1');
  // UTF-8 with BOM: PowerShell 5.1 reads a file without it in the system code page.
  await fs.promises.writeFile(script, '\uFEFF' + SCRIPT, 'utf8');
  // Stopped while the files were being written.
  if (helper !== h) return endHelper(h, 'stopped');
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script];
  const child = spawn(powershellPath(), args, { env: { ...process.env, GDE_OCR_IMAGE: h.image }, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  h.child = child;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (c) => onOutput(h, c));
  child.stdin.on('error', () => undefined);
  child.on('error', () => endHelper(h, 'helper-failed'));
  child.on('exit', () => endHelper(h, 'helper-failed'));
}

// Opens the helper ahead of the first key press.
function startOcr(tempDir) {
  if (process.platform !== 'win32') return null;
  if (helper) return helper;
  const h = { child: null, dir: '', image: '', out: '', waiting: new Map(), ready: null };
  helper = h;
  h.ready = launch(h, tempDir).catch(() => endHelper(h, 'helper-failed'));
  return h;
}

function stopOcr() {
  if (helper) endHelper(helper, 'stopped');
}

// bgra = raw pixels (width x height x 4). The picture is erased right after the answer.
async function recognize(bgra, width, height, lang, tempDir) {
  if (process.platform !== 'win32') return { ok: false, error: 'not-windows', lines: [] };
  const sizeOk = [width, height].every((n) => Number.isInteger(n) && n > 0 && n <= MAX_SIDE);
  if (!Buffer.isBuffer(bgra) || !sizeOk || bgra.length !== width * height * 4) return { ok: false, error: 'no-image', lines: [] };
  const h = startOcr(tempDir);
  await h.ready;
  if (!h.child || helper !== h) return { ok: false, error: 'helper-failed', lines: [] };
  try {
    // Windows may clean the temporary folder while the app is open.
    await fs.promises.mkdir(h.dir, { recursive: true });
    await fs.promises.writeFile(h.image, bgra);
    // Ended while the picture was being written: nobody would answer.
    if (helper !== h) return { ok: false, error: 'helper-failed', lines: [] };
    return await new Promise((resolve) => {
      const id = ++nextId;
      const timer = setTimeout(() => endHelper(h, 'timeout'), TIMEOUT_MS);
      h.waiting.set(id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      h.child.stdin.write(`${id} ${LANGS.has(lang) ? lang : 'en'} ${width} ${height}\n`);
    });
  } finally {
    await fs.promises.rm(h.image, { force: true }).catch(() => undefined);
  }
}

module.exports = { recognize, startOcr, stopOcr, parseOcrOutput, clearLeftovers };
