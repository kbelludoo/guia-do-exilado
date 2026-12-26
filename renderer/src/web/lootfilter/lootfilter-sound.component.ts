import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import type { LootfilterSound, LootfilterTier } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent, type SelectOption } from '../ui/select.component';
import { soundOf } from './lootfilter-look';
import { DEFAULT_VOLUME, GAME_SOUNDS, NAMED_SOUNDS, VOLUMES } from './lootfilter-text';
import { LootfilterState } from './lootfilter.state';

const NONE = 'none';
const gameValue = (id: number) => `g${id}`;
const customValue = (file: string) => `c${file}`;

@Component({
  selector: 'app-lootfilter-sound',
  imports: [TPipe, IconComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./shared.scss'],
  template: `
    <div class="sound">
      <app-select
        class="pick"
        [options]="options()"
        [value]="value()"
        [sort]="false"
        [compact]="true"
        [disabled]="state.busy()"
        [label]="'lf.snd.title' | t"
        (valueChange)="choose($event)"
      />
      @if (current()) {
        <button class="btn small" (click)="listen()" [disabled]="!canListen()" [title]="(canListen() ? 'lf.snd.listen' : 'lf.snd.noListen') | t">
          <app-icon name="play" [size]="14" /> {{ 'lf.snd.listen' | t }}
        </button>
        <span class="gap"></span>
        <span class="muted">{{ 'lf.snd.volume' | t }}</span>
        <span class="seg" role="group" [attr.aria-label]="'lf.snd.volume' | t">
          @for (v of volumes; track v) {
            <button type="button" [class.on]="volume() === v" [attr.aria-pressed]="volume() === v" [disabled]="state.busy()" (click)="setVolume(v)" [title]="'lf.snd.volumeTip' | t: { n: v }">
              {{ 'lf.snd.vol' + v | t }}
            </button>
          }
        </span>
      }
    </div>
    <button class="how" (click)="help.set(!help())" [attr.aria-expanded]="help()">
      <app-icon name="folder" [size]="14" />{{ 'lf.snd.how' | t }}
    </button>
    @if (help()) {
      <p class="muted">{{ 'lf.snd.customTip' | t }}</p>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--space-sm);
    }
    .sound {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-sm);
    }
    .pick {
      flex: 0 1 20rem;
      min-width: 200px;
    }
    .gap {
      flex: 1;
    }
    .seg {
      align-self: center;
    }
    .how {
      display: inline-flex;
      align-items: center;
      align-self: flex-start;
      gap: var(--space-xs);
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--muted);
      font-family: var(--font-body);
      font-size: var(--fs-sm);
      cursor: pointer;
      &:hover {
        color: var(--copper-2);
        text-decoration: underline;
      }
    }
  `,
})
export class LootfilterSoundComponent implements OnInit {
  private i18n = inject(I18n);
  protected readonly state = inject(LootfilterState);
  readonly tier = input.required<LootfilterTier>();
  protected readonly volumes = VOLUMES;
  protected readonly help = signal(false);

  protected readonly current = computed<LootfilterSound | null>(() => soundOf(this.tier().style, DEFAULT_VOLUME));

  protected readonly volume = computed(() => this.current()?.volume ?? DEFAULT_VOLUME);

  protected readonly value = computed(() => {
    const c = this.current();
    if (!c) return NONE;
    return c.kind === 'game' ? gameValue(c.id) : customValue(c.file);
  });

  protected readonly options = computed<SelectOption[]>(() => {
    const t = (k: string, p?: Record<string, string | number>) => this.i18n.t(k, p);
    const list: SelectOption[] = [{ value: NONE, label: t('lf.snd.none') }];
    for (const id of GAME_SOUNDS)
      list.push({ value: gameValue(id), label: NAMED_SOUNDS.has(id) ? t('lf.snd.named', { n: id, name: t('lf.snd.name' + id) }) : t('lf.snd.game', { n: id }) });
    const custom = this.state.sounds().custom;
    for (const file of custom) list.push({ value: customValue(file), label: t('lf.snd.custom', { file }) });
    const c = this.current();
    // A sound the filter names but the folder does not have still shows, marked as missing.
    if (c && c.kind === 'custom' && !custom.some((f) => f.toLowerCase() === c.file.toLowerCase()))
      list.push({ value: customValue(c.file), label: t('lf.snd.missing', { file: c.file }) });
    return list;
  });

  protected readonly canListen = computed(() => {
    const c = this.current();
    if (!c) return false;
    return c.kind === 'game' ? this.state.sounds().game : this.state.sounds().custom.some((f) => f.toLowerCase() === c.file.toLowerCase());
  });

  ngOnInit(): void {
    void this.state.loadSounds();
  }

  protected async choose(raw: string | number): Promise<void> {
    const value = String(raw);
    if (value === this.value()) return;
    const volume = this.volume();
    const sound: LootfilterSound | null =
      value === NONE ? null : value.startsWith('g') ? { kind: 'game', id: Number(value.slice(1)), volume } : { kind: 'custom', file: value.slice(1), volume };
    if (!(await this.state.setSound(this.tier(), sound))) return;
    // Like picking a sound in the game's own options: you hear it right away.
    if (sound) void this.play(sound);
  }

  protected async setVolume(volume: number): Promise<void> {
    const c = this.current();
    if (!c || c.volume === volume) return;
    await this.state.setSound(this.tier(), { ...c, volume });
  }

  protected listen(): void {
    const c = this.current();
    if (c) void this.play(c);
  }

  private play(sound: LootfilterSound): Promise<void> {
    if (sound.kind === 'game' && !this.state.sounds().game) return Promise.resolve();
    const pick = sound.kind === 'game' ? { kind: 'game' as const, id: sound.id } : { kind: 'custom' as const, file: sound.file };
    return this.state.preview(pick, sound.volume);
  }
}
