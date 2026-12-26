'use strict';
const fs = require('node:fs');
const path = require('node:path');

// An antivirus scan or a backup program can hold the file for a moment.
const LOCK_TRIES = 4;
const READ_WAIT_MS = 100;
// Shorter: the save runs while the game is in front.
const WRITE_WAIT_MS = 20;
const isLocked = (err) => ['EBUSY', 'EPERM', 'EACCES'].includes(err?.code);

function retryLocked(run, waitMs) {
  for (let i = 0; ; i++) {
    try {
      return run();
    } catch (err) {
      if (i >= LOCK_TRIES || !isLocked(err)) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
    }
  }
}

async function retryLockedLater(run, waitMs) {
  for (let i = 0; ; i++) {
    try {
      return await run();
    } catch (err) {
      if (i >= LOCK_TRIES || !isLocked(err)) throw err;
      await new Promise((done) => setTimeout(done, waitMs));
    }
  }
}

class JsonStore {
  // objectOnly: a file holding null or a list counts as damaged too.
  constructor(dir, name, onProblem, { objectOnly = false } = {}) {
    this.objectOnly = objectOnly;
    this.file = path.join(dir, name + '.json');
    this.backup = path.join(dir, name + '.bak.json');
    this.onProblem = onProblem || (() => {});
    // What the file holds, as far as this store knows.
    this.saved = null;
    // The last text write() was asked for.
    this.wanted = null;
    // save(): the text waiting its turn, the one being written and the loop that writes them.
    this.next = null;
    this.current = null;
    this.saving = null;
    fs.mkdirSync(dir, { recursive: true });
  }

  read() {
    const unsaved = this.next ?? this.current;
    if (unsaved !== null) return this.parse(unsaved);
    let text;
    try {
      text = retryLocked(() => fs.readFileSync(this.file, 'utf8'), READ_WAIT_MS);
    } catch (err) {
      if (err && err.code === 'ENOENT') return null; // first launch
      this.onProblem({ kind: 'write', file: this.file, error: String((err && err.code) || err) });
      return this.readBackup();
    }
    try {
      // Notepad saves UTF-8 with a BOM, which JSON.parse rejects.
      const data = this.parse(text);
      this.saved = text;
      return data;
    } catch {
      // Keeps the damaged file for the player (or for support) and falls back to the last good copy.
      try {
        fs.renameSync(this.file, this.asideName());
      } catch {
        /* the copy aside is a courtesy: the backup below still protects the data */
      }
      const restored = this.readBackup();
      this.onProblem({ kind: 'corrupt', file: this.file, restored: restored !== null });
      return restored;
    }
  }

  readBackup() {
    try {
      return this.parse(fs.readFileSync(this.backup, 'utf8'));
    } catch {
      return null;
    }
  }

  parse(text) {
    const data = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (this.objectOnly && (!data || typeof data !== 'object' || Array.isArray(data))) throw new Error('not an object');
    return data;
  }

  asideName() {
    return this.file.replace(/\.json$/, `.corrupt-${Date.now()}.json`);
  }

  isMissing() {
    return !fs.existsSync(this.file);
  }

  // Copies the file as it is to the side; false when that failed.
  keepCopy() {
    try {
      if (fs.existsSync(this.file)) fs.copyFileSync(this.file, this.asideName());
      return true;
    } catch {
      return false;
    }
  }

  // Saving the same text again would replace the older copy with this one.
  isSaved(text) {
    try {
      return fs.readFileSync(this.file, 'utf8') === text;
    } catch {
      return false;
    }
  }

  // false when the data could not be saved.
  write(data) {
    const tmp = this.file + '.tmp';
    // Newer than anything save() still holds.
    this.next = null;
    this.current = null;
    try {
      const text = JSON.stringify(data, null, 2);
      this.wanted = text;
      if (this.isSaved(text)) return true;
      retryLocked(() => fs.writeFileSync(tmp, text, 'utf8'), WRITE_WAIT_MS);
      // The previous version becomes the backup; it is only replaced by a file that was written completely.
      try {
        if (fs.existsSync(this.file)) fs.copyFileSync(this.file, this.backup);
      } catch {
        // Best effort: a backup locked for a moment (antivirus) keeps the older copy and must not cost the save itself.
      }
      retryLocked(() => fs.renameSync(tmp, this.file), WRITE_WAIT_MS);
      this.saved = text;
      return true;
    } catch (err) {
      this.onProblem({ kind: 'write', file: this.file, error: String((err && err.code) || err) });
      return false;
    }
  }

  // Same steps as write() without holding the main thread (hotkeys and mouse wait for it): for data saved every few
  // seconds while the player fights. One write at a time; only the newest data waits.
  save(data) {
    try {
      this.next = JSON.stringify(data, null, 2);
    } catch (err) {
      this.onProblem({ kind: 'write', file: this.file, error: String((err && err.code) || err) });
      return Promise.resolve(false);
    }
    this.saving ??= this.saveAll();
    return this.saving;
  }

  async saveAll() {
    let ok = true;
    while (this.next !== null) {
      this.current = this.next;
      this.next = null;
      ok = await this.saveText(this.current);
    }
    this.current = null;
    this.saving = null;
    return ok;
  }

  async saveText(text) {
    if (text === this.saved) return true;
    // Its own temporary file: flush() may write while this one is halfway.
    const tmp = this.file + '.save.tmp';
    const flushed = () => this.current !== text;
    try {
      await retryLockedLater(() => fs.promises.writeFile(tmp, text, 'utf8'), WRITE_WAIT_MS);
      if (flushed()) return true;
      await fs.promises.copyFile(this.file, this.backup).catch(() => undefined);
      if (flushed()) return true;
      await retryLockedLater(() => (flushed() ? undefined : fs.promises.rename(tmp, this.file)), WRITE_WAIT_MS);
      // A rename the system had already queued can land after write(): the newer data goes back on top.
      if (!flushed()) this.saved = text;
      else if (this.wanted !== text) {
        retryLocked(() => fs.writeFileSync(tmp, this.wanted, 'utf8'), WRITE_WAIT_MS);
        retryLocked(() => fs.renameSync(tmp, this.file), WRITE_WAIT_MS);
        this.saved = this.wanted;
      }
      return true;
    } catch (err) {
      // What the file holds is no longer certain: the next save writes even the same text.
      this.saved = null;
      this.onProblem({ kind: 'write', file: this.file, error: String((err && err.code) || err) });
      return false;
    }
  }

  // On quit: what save() still holds goes to the disk before the app ends.
  flush() {
    const text = this.next ?? this.current;
    if (text !== null) this.write(JSON.parse(text));
  }
}

module.exports = { JsonStore };
