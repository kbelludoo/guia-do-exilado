import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { DataService } from '../background/data.service';
import { TPipe } from '../i18n/i18n';
import { classArt, type ClassArt } from '../ui/class-art';
import { IconComponent } from '../ui/icon.component';
import { MotionService } from '../ui/motion.service';
import { FULL_TURNS, fitFont, pickLanding, sliceShape, targetRotation, type ClassName, type WheelEntry, type WheelMode } from './class-wheel';
import { ClassWheelService } from './class-wheel.service';

const SPIN_MS = 11000;
// Reduced motion still spins (the draw is the point), just shorter.
const SPIN_MS_CALM = 3500;
const CALM_TURNS = 2;
const SETTLE_MS = 150;
const EASE = 'cubic-bezier(.08,.6,.06,1)';
const RADIUS = 100;
const RIM_RADIUS = 84;
// Up to this many slices the art fills them; past it each one gets a medal.
const ART_MAX = 12;
const ART_SIZE = 116;
const ART_FACE_AT = 45;
const MEDAL_AT = 86;
const MEDAL_R = 9.5;
const TONES = ['#2c241e', '#3a2b1f', '#241f1b'];

interface Slice {
  readonly entry: WheelEntry;
  readonly angle: number;
  readonly fill: string;
  readonly label: string;
  readonly font: number;
  // Turn of a label written along the radius.
  readonly turn: number;
  readonly img: { readonly src: string; readonly size: number; readonly y: number } | null;
}

@Component({
  selector: 'app-class-wheel',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './class-wheel.component.html',
  styleUrls: ['../tools/tool-panels.scss', './class-wheel.component.scss'],
})
export class ClassWheelComponent {
  protected readonly wheel = inject(ClassWheelService);
  private readonly data = inject(DataService);
  private readonly motion = inject(MotionService);
  private readonly svg = viewChild<ElementRef<SVGSVGElement>>('wheelSvg');
  private anim: Animation | null = null;
  private timer = 0;

  protected readonly spinning = signal(false);
  protected readonly many = computed(() => this.wheel.entries().length > ART_MAX);
  protected readonly shape = computed(() => sliceShape(this.wheel.entries().length, RADIUS, RIM_RADIUS));
  protected readonly MEDAL_AT = MEDAL_AT;
  protected readonly MEDAL_R = MEDAL_R;

  protected readonly slices = computed<Slice[]>(() => {
    const entries = this.wheel.entries();
    const n = entries.length;
    const many = this.many();
    const room = many ? 58 : 2 * (RIM_RADIUS + 4) * Math.sin(Math.PI / Math.max(2, n)) * 0.92;
    return entries.map((entry, i) => {
      const angle = ((i + 0.5) * 360) / n;
      const art = this.art(entry);
      const size = many ? MEDAL_R * 4.2 : ART_SIZE;
      const label = this.name(entry.name);
      return {
        entry,
        angle,
        // An odd count would put two equal tones side by side at the end.
        fill: TONES[n % 2 && i === n - 1 ? 2 : i % 2],
        label,
        font: fitFont(label, room, many ? 5 : 6.4),
        // Labels on the left half are turned around: the wheel reads right before the first spin.
        turn: angle < 180 ? -90 : 90,
        img: art && { src: art.src, size, y: many ? -MEDAL_AT - (size * art.faceY) / 100 : Math.min(-RIM_RADIUS, -ART_FACE_AT - (size * art.faceY) / 100) },
      };
    });
  });

  protected readonly eliminatedList = computed(() => this.wheel.all().filter((e) => this.wheel.eliminated().has(e.id)));

  constructor() {
    void this.wheel.load();
    this.wheel.settle();
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      this.anim?.cancel();
      this.wheel.settle();
    });
  }

  protected name(n: ClassName): string {
    return this.data.namesMode() === 'pt' ? n.pt : n.en;
  }

  protected art(e: WheelEntry): ClassArt | null {
    return classArt(e.className.en, this.wheel.mode() === 'ascendancy' ? e.name.en : '');
  }

  // Picture behind the result card.
  protected readonly winner = computed(() => {
    const r = this.spinning() ? null : this.wheel.result();
    const art = r && this.art(r);
    return art ? { art: `linear-gradient(0deg, rgba(20, 17, 14, 0.95), rgba(20, 17, 14, 0.05) 65%), url("${art.src}")`, at: `0 0, 50% ${art.faceY}%` } : null;
  });

  // Drawn last so its outline is not hidden under the neighbouring slices.
  protected readonly wonSlice = computed(() => {
    const id = this.spinning() ? null : this.wheel.result()?.id;
    return id ? this.slices().find((s) => s.entry.id === id) : undefined;
  });

  protected setMode(mode: WheelMode): void {
    if (!this.spinning()) this.wheel.setMode(mode);
  }

  protected toggleEliminate(ev: Event): void {
    if (!this.spinning()) this.wheel.setEliminate((ev.target as HTMLInputElement).checked);
  }

  protected reset(): void {
    if (!this.spinning()) this.wheel.reset();
  }

  protected spin(): void {
    if (this.spinning()) return;
    this.wheel.dropLastResult();
    const entries = this.wheel.entries();
    if (!entries.length) return;
    const landing = pickLanding(entries.length);
    const calm = this.motion.level() === 'off';
    const from = this.wheel.rotation();
    const to = targetRotation(from, landing, entries.length, calm ? CALM_TURNS : FULL_TURNS);
    this.spinning.set(true);
    this.wheel.startSpin(entries[landing.index], to);
    // Web Animations: the app's "no motion" CSS rule would cut a CSS transition to zero.
    const el = this.svg()?.nativeElement;
    const duration = calm ? SPIN_MS_CALM : SPIN_MS;
    this.anim?.cancel();
    this.anim = el?.animate([{ transform: `rotate(${from}deg)` }, { transform: `rotate(${to}deg)` }], { duration, easing: EASE }) ?? null;
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(this.timer);
      this.anim?.cancel();
      this.anim = null;
      this.spinning.set(false);
      this.wheel.settle();
    };
    // A window that is not painting (app behind the game) may never finish the animation: the timer settles it anyway.
    this.timer = window.setTimeout(done, duration + SETTLE_MS);
    this.anim?.finished.then(done, done);
  }
}
