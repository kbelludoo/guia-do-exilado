import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, afterNextRender, computed, inject, Injector, signal } from '@angular/core';
import { bridge, type FollowNotice } from '../../../background/bridge';
import { ConfigService } from '../../../background/config.service';
import { I18n, TPipe } from '../../../i18n/i18n';
import { keyLabel } from '../../../ui/key-label';
import { demoFollowNotice } from '../follow-demo';
import { FollowGemData } from '../card/follow-gem-data';

// Past the limit the last cell becomes "+N".
const MAX_GROUPS = 6;
const MAX_OUT = 4;

interface GemCell {
  en: string;
  name: string;
  src: string;
}

// The window lets the mouse through and never takes focus; it hides by itself. Browser test: #/notice?demo=1.
@Component({
  selector: 'app-follow-notice',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './follow-notice.component.html',
  styleUrl: './follow-notice.component.scss',
})
export class FollowNoticeComponent implements OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private injector = inject(Injector);
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);
  protected gems = inject(FollowGemData);

  protected readonly notice = signal<FollowNotice | null>(null);
  // Bumped per notice so the emptying ring starts over.
  protected readonly run = signal(0);
  protected readonly openKey = computed(() => keyLabel(this.cfg.config().hotkeys.followBuild));

  private readonly range = computed(() => {
    const n = this.notice();
    if (!n) return '';
    return n.toLevel != null && n.toLevel > n.fromLevel
      ? this.i18n.t('followNotice.range', { a: n.fromLevel, b: n.toLevel })
      : this.i18n.t('followNotice.rangeOpen', { a: n.fromLevel });
  });

  // The stage title only when it says more than the level range ("Early Endgame", "59+ Flame Blast").
  protected readonly sub = computed(() => {
    const n = this.notice();
    if (!n) return '';
    const nums = n.stageTitle.match(/\d+/g) ?? [];
    const onlyRange = nums.length > 0 && nums.every((x) => +x === n.fromLevel || +x === n.toLevel) && !/[a-z]{4,}/i.test(n.stageTitle.replace(/level|nível|nivel|ato|act|ao|to/gi, ''));
    return [onlyRange ? '' : n.stageTitle, this.range(), n.buildName].filter(Boolean).join(' · ');
  });

  protected readonly picture = computed(() => this.gems.icon(this.notice()?.iconGem || this.notice()?.groups[0]?.skill || ''));

  protected readonly groups = computed(() => {
    const list = this.notice()?.groups ?? [];
    const shown = list.length > MAX_GROUPS ? list.slice(0, MAX_GROUPS - 1) : list;
    return {
      list: shown.map((g) => ({ isNew: g.isNew, skill: this.cell(g.skill), supports: g.supports.map((x) => this.cell(x)) })),
      more: list.length - shown.length,
    };
  });

  protected readonly removed = computed(() => {
    const list = this.notice()?.removedGems ?? [];
    const shown = list.length > MAX_OUT ? list.slice(0, MAX_OUT - 1) : list;
    const cells = shown.map((x) => this.cell(x));
    return { cells, names: cells.map((c) => c.name).join(', '), more: list.length - shown.length };
  });

  private readonly demo = /[?&]demo=1\b/.test(location.hash);
  private unsub: () => void;

  constructor() {
    document.body.classList.add('hud-mode');
    this.gems.load();
    this.unsub = bridge.follow.onNotice((n) => this.show(n));
    if (this.demo) this.show(demoFollowNotice(this.cfg.config().ui?.lang === 'en'));
  }

  ngOnDestroy(): void {
    this.unsub();
  }

  private cell(en: string): GemCell {
    return { en, name: this.gems.name(en), src: this.gems.icon(en) };
  }

  // Always reports the size after drawing, even when it did not change, so the main process shows it at once.
  private show(n: FollowNotice): void {
    this.notice.set(n);
    this.run.update((v) => v + 1);
    afterNextRender(
      () => {
        const el = (this.host.nativeElement as HTMLElement).querySelector('.nt') as HTMLElement | null;
        if (!el) return;
        const r = el.getBoundingClientRect();
        bridge.follow.noticeSize(Math.ceil(r.width) + 8, Math.ceil(r.height) + 8);
      },
      { injector: this.injector },
    );
  }
}
