import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DataService } from '../background/data.service';
import { I18n, TPipe } from '../i18n/i18n';
import { CraftDataService } from './craft-data.service';
import { apply, essenceType, firstUnrevealed, isBound, modText, revealOptions } from './craft-engine';
import type { CraftMod, CraftSocket, Material, Rarity } from './craft-types';
import { CraftState, MAX_HISTORY } from './craft.state';

@Component({
  selector: 'app-craft-card',
  host: { style: 'display: contents' },
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './craft-card.component.html',
  styleUrls: ['./shared.scss', './craft-card.component.scss'],
})
export class CraftCardComponent {
  protected readonly cd = inject(CraftDataService);
  protected readonly i18n = inject(I18n);
  private readonly game = inject(DataService);
  protected readonly state = inject(CraftState);

  // Keys on a socket or another button of the card already become a click there.
  protected onKey(ev: KeyboardEvent): void {
    if (ev.target !== ev.currentTarget) return;
    ev.preventDefault();
    this.applyOnItem(ev);
  }

  protected applyOnItem(ev: MouseEvent | KeyboardEvent): void {
    const m = this.state.sel();
    const it = this.state.item();
    const d = this.state.data();
    if (!m || !it || !d) return;
    const os = this.state.omens();
    const keep = this.state.keepOmens();
    const n = Math.max(1, this.state.repeat());
    let cur = it;
    let live = os;
    let done = 0;
    let res = apply(it, d, m, live, Math.random);
    let err: Extract<ReturnType<typeof apply>, { ok: false }> | null = res.ok ? null : res;
    let allAdded: CraftMod[] = [];
    let lastRemoved: CraftMod[] = [];
    let lastRerolled = false;
    while (res.ok) {
      done++;
      cur = res.item;
      allAdded = res.added;
      lastRemoved = res.removed;
      lastRerolled = res.rerolled;
      if (done >= n) break;
      if (!keep) live = [];
      res = apply(cur, d, m, live, Math.random);
      if (!res.ok) err = res;
    }
    if (!done && err) {
      this.state.say(this.i18n.t('craft.blocked', { why: this.i18n.t(err.key, err.params) }), 'err');
      this.state.shake.set(true);
      setTimeout(() => this.state.shake.set(false), 450);
      return;
    }
    this.state.history.update((h) => [...h.slice(-(MAX_HISTORY - 1)), { item: it, used: this.state.used(), label: m.name + (done > 1 ? ` ×${done}` : '') }]);
    this.state.item.set(cur);
    this.state.used.update((u) => {
      const out = { ...u, [m.id]: (u[m.id] ?? 0) + done };
      for (const o of os) out[o.id] = (out[o.id] ?? 0) + (keep ? done : 1);
      return out;
    });
    if (os.length && !keep) this.state.omens.set([]);
    const ids = new Set(allAdded.map((x) => x.uid));
    if (lastRerolled) for (const x of cur.mods) ids.add(x.uid);
    this.state.flashUids(ids);
    const stopped = done < n && err ? ' · ' + this.i18n.t('craft.stoppedAt', { n: done, why: this.i18n.t(err.key, err.params) }) : '';
    this.state.say((done > 1 ? this.i18n.t('craft.appliedN', { name: this.state.shown(m.name), n: done }) + ' · ' : '') + this.resultText(m, allAdded, lastRemoved, lastRerolled) + stopped, 'ok');
    if (!ev.shiftKey) this.state.sel.set(null);
  }

  private resultText(m: Material, added: CraftMod[], removed: CraftMod[], rerolled: boolean): string {
    const lang = this.state.lang();
    const parts: string[] = [this.i18n.t('craft.applied', { name: this.state.shown(m.name) })];
    for (const x of removed) parts.push(this.i18n.t('craft.removed', { mod: modText(x, lang) }));
    for (const x of added) parts.push(x.unrevealed ? this.i18n.t('craft.addedUnrevealed') : this.i18n.t('craft.added', { mod: modText(x, lang) }));
    if (rerolled) parts.push(this.i18n.t('craft.rerolled'));
    if (m.action === 'fracture') parts.push(this.i18n.t('craft.fracturedMsg'));
    if (m.action === 'socket' && m.socket) parts.push(lang === 'pt' && m.socket.pt ? m.socket.pt : m.socket.en);
    return parts.join(' · ');
  }

  protected onSocketClick(i: number, ev: MouseEvent): void {
    if (this.state.sel()) return; // lets the click bubble up to the item card
    ev.stopPropagation();
    this.removeSocketed(i);
  }

  protected removeSocketed(i: number): void {
    const it = this.state.item();
    if (!it || this.state.sel() || !it.socketed[i]) return;
    if (isBound(it.socketed[i])) {
      this.state.say(this.i18n.t('craft.err.bound'), 'err');
      return;
    }
    this.state.history.update((h) => [...h.slice(-(MAX_HISTORY - 1)), { item: it, used: this.state.used(), label: 'unsocket' }]);
    this.state.item.set({ ...it, socketed: it.socketed.filter((_, k) => k !== i) });
  }

  protected socketText(s: CraftSocket): string {
    return this.state.lang() === 'pt' && s.pt ? s.pt : s.en;
  }

  protected socketName(s: CraftSocket): string {
    return this.state.shown(s.name.en);
  }

  protected socketIcon(s: CraftSocket): string {
    this.cd.info();
    return this.cd.iconAny([s.name.en, essenceType(s.name.en)]);
  }

  protected openReveal(): void {
    const it = this.state.item();
    const d = this.state.data();
    if (!it || !d || !firstUnrevealed(it)) return;
    this.state.sel.set(null);
    this.state.revealing.set({ opts: revealOptions(it, d), rerolled: false, for: it });
  }

  protected range(n: number): number[] {
    return Array.from({ length: n }, (_, i) => i);
  }

  protected rarityName(r: Rarity): string {
    return this.game.term('rarity.' + r);
  }
}
