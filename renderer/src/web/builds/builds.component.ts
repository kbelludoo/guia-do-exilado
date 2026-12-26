import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { bridge } from '../background/bridge';
import { TWITCH_PATH, YOUTUBE_PATH } from '../ui/brand-paths';
import { BuildsService, type BuildEntry, type BuildPurpose, type ContentLang } from './builds.service';
import { DataService } from '../background/data.service';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent, type SelectOption } from '../ui/select.component';
import { classArt } from '../ui/class-art';
import { plainText } from '../background/plain-text';
import { FollowImportStore } from './follow/follow-import.store';
import { FollowService } from './follow/follow.service';

// Links the app can read into stages (videos cannot).
const FOLLOWABLE = new Set(['mobalytics', 'maxroll', 'pob']);

const PURPOSES: readonly BuildPurpose[] = ['league-start', 'endgame'];
const LANGS: readonly ContentLang[] = ['pt-BR', 'en'];

const CLASS_ICON: Record<string, string> = {
  Ranger: 'target',
  Warrior: 'swords',
  Witch: 'spark',
  Sorceress: 'bolt',
  Mercenary: 'shield',
  Monk: 'dumbbell',
  Huntress: 'hood',
  Druid: 'drop',
  Duelist: 'sword',
  Shadow: 'dagger',
};

@Component({
  selector: 'app-builds',
  imports: [TPipe, IconComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './builds.component.html',
  styleUrls: ['../ui/library.scss', './builds.component.scss'],
})
export class BuildsComponent {
  private readonly i18n = inject(I18n);
  protected readonly svc = inject(BuildsService);
  private readonly game = inject(DataService);
  private readonly router = inject(Router);
  private readonly follow = inject(FollowService);
  protected readonly importer = inject(FollowImportStore);
  protected readonly twitchPath = TWITCH_PATH;
  protected readonly youtubePath = YOUTUBE_PATH;

  protected gn(name: string | undefined): string {
    return name ? this.game.gameName(name, 'classes') : '';
  }

  protected loc(text: string | undefined): string {
    return this.game.localize(text ?? '');
  }

  protected readonly query = signal('');
  protected readonly cls = signal('');
  protected readonly asc = signal('');
  protected readonly purpose = signal<BuildPurpose | ''>('');
  protected readonly lang = signal<ContentLang | ''>('');
  protected readonly onlyFavs = signal(false);
  protected readonly openId = signal<string | null>(null);

  protected readonly classOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('builds.allClasses') },
    ...[...new Set(this.svc.builds().map((b) => b.class))].sort().map((c) => ({ value: c, label: this.gn(c), image: classArt(c, '')?.src })),
  ]);
  // Only for a class with builds of more than one ascendancy.
  protected readonly ascOptions = computed<SelectOption[]>(() => {
    const c = this.cls();
    const list = [...new Set(this.svc.builds().filter((b) => c && b.class === c).map((b) => b.ascendancy).filter(Boolean))].sort();
    if (list.length < 2) return [];
    return [{ value: '', label: this.i18n.t('builds.allClasses') }, ...list.map((a) => ({ value: a, label: this.gn(a) }))];
  });
  protected readonly purposeOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('builds.allOf') },
    ...PURPOSES.map((p) => ({ value: p, label: this.i18n.t('builds.p.' + p) })),
  ]);
  protected readonly langOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('builds.allOf') },
    ...LANGS.map((l) => ({ value: l, label: this.i18n.t('builds.l.' + l) })),
  ]);

  protected readonly filtered = computed<BuildEntry[]>(() => {
    const words = plainText(this.query().trim()).split(/\s+/).filter(Boolean);
    const favs = this.svc.favs();
    return this.svc.builds().filter((b) => {
      if (this.onlyFavs() && !favs.includes(b.id)) return false;
      if (this.cls() && b.class !== this.cls()) return false;
      if (this.asc() && b.ascendancy !== this.asc()) return false;
      if (this.purpose() && !b.purposes.includes(this.purpose() as BuildPurpose)) return false;
      if (this.lang() && !b.languages.includes(this.lang() as ContentLang)) return false;
      const text = plainText([b.name, b.class, b.ascendancy, b.skill, b.summary, this.svc.creator(b.creator)?.name ?? ''].join(' '));
      return words.every((w) => text.includes(w));
    });
  });

  protected readonly hasFilter = computed(() => !!(this.query().trim() || this.cls() || this.asc() || this.purpose() || this.lang() || this.onlyFavs()));
  protected readonly build = computed(() => this.svc.builds().find((b) => b.id === this.openId()) ?? null);

  // The followed build, from this list or from any link, without the stages the player skips.
  protected readonly following = computed(() => {
    const b = this.follow.build();
    if (!b) return null;
    const kept = b.stages.map((s, i) => ({ i, title: s.title || this.i18n.t('follow.stage.n', { n: i + 1 }) })).filter(({ i }) => !b.stages[i].skipped);
    const at = Math.max(0, kept.findIndex(({ i }) => i === this.follow.current()));
    const entry = this.svc.builds().find((e) => this.isFollowed(e));
    return {
      name: b.name || entry?.name || '',
      image: entry?.image || classArt(b.className, b.ascendancy)?.src || '',
      at: kept[at]?.title ?? '',
      next: kept[at + 1]?.title ?? '',
      n: at + 1,
      total: kept.length,
    };
  });

  protected classIcon(c: string): string {
    return CLASS_ICON[c] ?? 'swords';
  }

  protected goals(b: BuildEntry): string {
    return b.purposes.map((p) => this.i18n.t('builds.p.' + p)).join(', ');
  }

  protected languages(b: BuildEntry): string {
    return b.languages.map((l) => this.i18n.t('builds.l.' + l)).join(', ');
  }

  protected pickClass(c: string): void {
    this.cls.set(c);
    this.asc.set('');
  }

  protected clear(): void {
    this.query.set('');
    this.cls.set('');
    this.asc.set('');
    this.purpose.set('');
    this.lang.set('');
    this.onlyFavs.set(false);
  }

  protected link(u: string): void {
    if (u) void bridge.files.openExternal(u);
  }

  protected followLink(b: BuildEntry): string {
    return b.links.find((l) => FOLLOWABLE.has(l.type))?.url ?? '';
  }

  protected isFollowed(b: BuildEntry): boolean {
    const url = this.follow.build()?.source.url;
    return !!url && b.links.some((l) => l.url === url);
  }

  protected startFollow(b: BuildEntry): void {
    const url = this.followLink(b);
    if (!url) return;
    if (!this.isFollowed(b)) void this.importer.run(url);
    this.openFollowed();
  }

  protected openFollowed(): void {
    void this.router.navigateByUrl('/minha-build');
  }
}
