import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { ConfigService } from '../background/config.service';
import { DataService } from '../background/data.service';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { ZoneLayoutsIndexService } from './zone-layouts-index.service';
import { asTurn, flipped, labelView, normalizeAreaId, pickKey, trimOldest, turnCss, validPath, variantNumber, viewOf, type LabelView, type Turn } from './zone-layouts';

// The overlay (gde://) and the main window (file://) have separate storages, so turns live in the config.
const STORE_KEY = 'gde.zoneLayouts.v1';
const MAX_PICKS = 300;
const MAX_TURNS = 400;
// Up to four drawings make a square; more go three by row.
const SQUARE_MAX = 4;
// Room the number takes in the top left corner, in %.
const CORNER_X = 20;
const CORNER_Y = 18;

interface Store {
  picks: Record<string, string[]>;
}

interface Tile {
  id: string;
  src: string;
  caption: string;
  captionN: string;
  clickable: boolean;
  turn: string;
  turned: boolean;
  canTurn: boolean;
  labels: LabelView[];
  // A label of the drawing is where the number goes.
  numberLow: boolean;
}

function readStore(): Store {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '{}') as Partial<Store>;
    return { picks: raw.picks && typeof raw.picks === 'object' ? raw.picks : {} };
  } catch {
    return { picks: {} };
  }
}

// With `remember` the choice is saved per map (area + seed); otherwise it lasts while the view is open.
@Component({
  selector: 'app-zone-layouts-view',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // display: contents keeps the overlay layout exactly as when this markup lived inside the card.
  host: { style: 'display: contents', '[class.big]': 'large()' },
  templateUrl: './zone-layouts-view.component.html',
  styleUrl: './zone-layouts-view.component.scss',
})
export class ZoneLayoutsViewComponent {
  private data = inject(DataService);
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);
  private idx = inject(ZoneLayoutsIndexService);

  // Not required: parents read path() before this input is bound on the first pass.
  readonly areaId = input('');
  readonly seed = input('');
  readonly remember = input(true);
  readonly large = input(false);

  private readonly store = signal<Store>(readStore());
  private readonly turns = computed<Record<string, Turn>>(() => this.cfg.config().layouts?.turns ?? {});
  private readonly localPath = signal<string[]>([]);

  private readonly area = computed(() => normalizeAreaId(this.areaId()));
  protected readonly loading = computed(() => this.idx.index() === null);
  protected readonly layouts = computed(() => this.idx.of(this.area()));
  private readonly key = computed(() => pickKey(this.area(), this.seed()));
  // Kept only while each step still exists.
  readonly path = computed(() =>
    validPath(this.layouts()?.variants ?? [], this.remember() ? (this.store().picks[this.key()] ?? []) : this.localPath()),
  );

  protected readonly tiles = computed<Tile[]>(() => {
    const lay = this.layouts();
    if (!lay) return [];
    const path = this.path();
    const view = viewOf(lay.variants, path[path.length - 1] ?? '');
    const lang = this.i18n.lang() === 'en' ? 'en' : 'pt';
    const turns = this.turns();
    const area = this.area();
    const tile = (id: string, legend: boolean): Tile => {
      const labels = (lay.labels?.[id] ?? []).map((l) => labelView(l, lang, (en) => this.data.gameName(en)));
      const n = variantNumber(id);
      return {
        id,
        src: `layouts/${area}/${id}.svg`,
        caption: legend ? 'zl.legend' : n === 'y' ? 'zl.generic' : 'zl.option',
        captionN: n,
        clickable: !legend && !view.leaf,
        turn: turnCss(turns[`${area} ${id}`]),
        turned: !!turns[`${area} ${id}`],
        // Drawings with text are not turned (the text would turn too).
        canTurn: labels.length === 0 && !legend,
        labels,
        numberLow: labels.some((l) => l.left < CORNER_X && l.top < CORNER_Y),
      };
    };
    const out = view.options.map((id) => tile(id, false));
    if (view.legend) out.push(tile(view.legend, true));
    return out;
  });

  protected readonly single = computed(() => this.tiles().filter((t) => t.caption !== 'zl.legend').length <= 1);
  readonly pickable = computed(() => this.tiles().some((t) => t.clickable));
  protected readonly columns = computed(() => (this.tiles().length > SQUARE_MAX ? 3 : Math.min(2, this.tiles().length)));

  constructor() {
    this.idx.load();
    this.data.load().catch(() => undefined);
  }

  // The overlay has room for the number only, and none is needed once the drawing is chosen; a legend speaks for itself.
  protected caption(t: Tile): string {
    if (this.large() || t.caption === 'zl.generic') return this.i18n.t(t.caption, { n: t.captionN });
    return this.single() || t.caption === 'zl.legend' ? '' : t.captionN;
  }

  protected pick(t: Tile): void {
    if (!t.clickable) return;
    this.savePath([...this.path(), t.id]);
  }

  back(): void {
    this.savePath(this.path().slice(0, -1));
  }

  protected turn(t: Tile, ev: Event, what: 'rotate' | 'flip' | 'restore'): void {
    ev.stopPropagation();
    // Before the config is read, a save would write the defaults over the player's settings.
    if (!this.cfg.loaded()) return;
    const k = `${this.area()} ${t.id}`;
    const cur = asTurn(this.turns()[k]);
    const next: Turn = what === 'restore' ? { r: 0, f: false } : what === 'rotate' ? { r: (cur.r + 1) % 4, f: cur.f } : flipped(cur);
    const turns = { ...this.turns() };
    delete turns[k];
    if (next.r || next.f) turns[k] = next;
    this.cfg.patch('layouts', { turns: trimOldest(turns, MAX_TURNS) });
  }

  private savePath(path: string[]): void {
    if (!this.remember()) {
      this.localPath.set(path);
      return;
    }
    const picks = { ...readStore().picks };
    delete picks[this.key()];
    if (path.length) picks[this.key()] = path;
    this.save({ picks: trimOldest(picks, MAX_PICKS) });
  }

  private save(s: Store): void {
    this.store.set(s);
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(s));
    } catch {
      /* storage full or blocked: the choice still holds until the window closes */
    }
  }
}
