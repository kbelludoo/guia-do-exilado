import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { bridge } from '../../background/bridge';

interface RadarSuggestion {
  rank: number;
  slot: string;
  nome: string;
  source: string;
  custo_exalted: number;
  cabe_no_banco: boolean;
  faltam_exalted: number;
  motivo: string;
  trade_url: string;
}

interface RadarOffer {
  name: string;
  base: string;
  price: string;
  nnue_score: number;
  veredito: string;
}

@Component({
  selector: 'app-follow-ai-panel',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ai-box" aria-label="Assistente Stockfish PoE 2">
      <div class="ai-head">
        <h3>Stockfish IA · Radar de Compras</h3>
        <span class="ai-pill">0% GPU · 0 MB VRAM · NNUE v{{ nnueVersion() }}</span>
      </div>

      <div class="ai-bank">
        <label>Exalted <input type="number" min="0" step="1" [(ngModel)]="exalted" /></label>
        <label>Chaos <input type="number" min="0" step="1" [(ngModel)]="chaos" /></label>
        <label>Divine <input type="number" min="0" step="1" [(ngModel)]="divine" /></label>
        <button type="button" class="btn small" (click)="saveBudget()">Salvar Banco</button>
        <span class="bank-total">Total: <b>{{ totalExalted().toFixed(1) }} Ex</b></span>
      </div>

      <div class="ai-actions">
        <button type="button" class="btn small" [disabled]="scanBusy() || cooldownSec() > 0" (click)="runTradeRadar()">
          @if (cooldownSec() > 0) {
            Aguarde {{ cooldownSec() }}s (anti-flag)
          } @else {
            Varrer Trade p/ Slot #1
          }
        </button>
        <button type="button" class="btn small ghost" (click)="updateLootFilter()">Atualizar Loot Filter por Valor</button>
      </div>

      @if (notice()) {
        <p class="ai-notice">{{ notice() }}</p>
      }

      @if (radarOffers().length) {
        <div class="ai-offers">
          @for (of of radarOffers(); track of.name + of.price) {
            <div class="offer-row">
              <b>{{ of.name || of.base }}</b>
              <span class="offer-price">{{ of.price }}</span>
              <span class="offer-score">{{ of.veredito }} · {{ of.nnue_score }}/100</span>
            </div>
          }
        </div>
      }

      @if (suggestions().length) {
        <ul class="radar-list">
          @for (s of suggestions().slice(0, 6); track s.slot + s.nome) {
            <li [class.fit]="s.cabe_no_banco">
              <span class="r-slot">{{ s.slot }}</span>
              <div class="r-main">
                <b>{{ s.nome }}</b>
                <small>{{ s.motivo }}</small>
              </div>
              <button type="button" class="btn small ghost" (click)="openUrl(s.trade_url)">Trade ↗</button>
            </li>
          }
        </ul>
      }

      <div class="ai-ask">
        <div class="quick-btns">
          <button type="button" class="chip" (click)="quickAsk('qual minha prioridade de upgrade agora?')">Prioridade</button>
          <button type="button" class="chip" (click)="quickAsk('onde pegar resistencia a caos e qual soul core usar?')">Chaos / Soul Core</button>
          <button type="button" class="chip" (click)="quickAsk('onde pega a 3 ascendencia?')">3ª Ascendência</button>
          <button type="button" class="chip" (click)="evalClipboard()">Avaliar Ctrl+C</button>
        </div>
        <div class="ask-row">
          <input type="text" [(ngModel)]="question" placeholder="Pergunte sobre build, item, resistencia ou filtro..." (keydown.enter)="ask()" />
          <button type="button" class="btn small" (click)="ask()">Perguntar</button>
        </div>
        @if (answer()) {
          <div class="ai-ans">
            <pre>{{ answer() }}</pre>
            @if (answerUrl()) {
              <button type="button" class="btn small ghost" (click)="openUrl(answerUrl())">Abrir filtro local no Trade ↗</button>
            }
          </div>
        }
      </div>
    </section>
  `,
  styles: [`
    .ai-box {
      margin-top: 12px;
      padding: 12px;
      border: 1px solid #5a4733;
      border-radius: 8px;
      background: rgba(20, 16, 12, 0.85);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .ai-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      h3 { margin: 0; font-size: 15px; color: #f0d7ac; }
    }
    .ai-pill {
      font-size: 11px;
      padding: 2px 7px;
      border-radius: 999px;
      border: 1px solid rgba(104, 206, 142, 0.45);
      color: #8cf0ac;
    }
    .ai-bank, .ai-actions, .ask-row, .quick-btns {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .ai-bank label {
      display: flex;
      align-items: center;
      gap: 4px;
      font-size: 12px;
      color: #c9b79f;
      input {
        width: 66px;
        padding: 3px 6px;
        border: 1px solid #5a4733;
        border-radius: 4px;
        background: #14100c;
        color: #f3e6d3;
      }
    }
    .bank-total { font-size: 12px; color: #e8c78b; margin-left: auto; }
    .ai-notice { margin: 0; font-size: 12px; color: #e8c78b; }
    .radar-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 6px;
      li {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 6px 8px;
        border: 1px solid #3c3024;
        border-radius: 6px;
        background: #18130e;
        &.fit { border-color: rgba(104, 206, 142, 0.45); }
      }
    }
    .r-slot {
      text-transform: uppercase;
      font-size: 10px;
      font-weight: 700;
      color: #c99d62;
      min-width: 54px;
    }
    .r-main {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      b { font-size: 13px; color: #f3e6d3; }
      small { font-size: 11px; color: #aa9882; }
    }
    .ai-offers {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 6px 8px;
      border-radius: 6px;
      background: rgba(82, 196, 120, 0.08);
      border: 1px solid rgba(82, 196, 120, 0.35);
      .offer-row {
        display: flex;
        gap: 10px;
        font-size: 12px;
        .offer-price { color: #8cf0ac; font-weight: 600; }
        .offer-score { color: #d6c8b6; margin-left: auto; }
      }
    }
    .chip {
      padding: 3px 8px;
      font-size: 11px;
      border-radius: 999px;
      border: 1px solid #5a4733;
      background: #1d1712;
      color: #e5d2b5;
      cursor: pointer;
    }
    .ask-row input {
      flex: 1;
      min-width: 180px;
      padding: 5px 8px;
      border: 1px solid #5a4733;
      border-radius: 5px;
      background: #14100c;
      color: #f3e6d3;
    }
    .ai-ans {
      padding: 8px;
      border-radius: 6px;
      border: 1px solid #4d3c2b;
      background: #14100c;
      pre {
        margin: 0 0 6px;
        white-space: pre-wrap;
        font: inherit;
        font-size: 12px;
        color: #ede0ce;
      }
    }
  `],
})
export class FollowAiPanelComponent implements OnInit, OnDestroy {
  protected exalted = 0;
  protected chaos = 0;
  protected divine = 0;
  protected question = '';
  protected readonly nnueVersion = signal(2);
  protected readonly totalExalted = signal(0);
  protected readonly cooldownSec = signal(0);
  protected readonly scanBusy = signal(false);
  protected readonly notice = signal('');
  protected readonly suggestions = signal<RadarSuggestion[]>([]);
  protected readonly radarOffers = signal<RadarOffer[]>([]);
  protected readonly answer = signal('');
  protected readonly answerUrl = signal('');
  private cdTimer: ReturnType<typeof setInterval> | null = null;

  ngOnInit(): void {
    void this.loadState();
    this.cdTimer = setInterval(() => {
      const c = this.cooldownSec();
      if (c > 0) this.cooldownSec.set(c - 1);
    }, 1000);
  }

  ngOnDestroy(): void {
    if (this.cdTimer) clearInterval(this.cdTimer);
  }

  private applyRadar(radar: any): void {
    if (!radar) return;
    this.totalExalted.set(Number(radar.total_exalted || 0));
    this.cooldownSec.set(Number(radar.trade_cooldown_sec || 0));
    this.suggestions.set(Array.isArray(radar.sugestoes) ? radar.sugestoes : []);
  }

  private async loadState(): Promise<void> {
    try {
      const r = await fetch('/api/poe2/ai/state');
      if (!r.ok) return;
      const js = await r.json();
      if (!js?.ok) return;
      this.nnueVersion.set(Number(js.nnue_version || 2));
      this.exalted = Number(js.budget?.exalted || 0);
      this.chaos = Number(js.budget?.chaos || 0);
      this.divine = Number(js.budget?.divine || 0);
      this.applyRadar(js.radar);
    } catch {
      // Silent outside Nim backend.
    }
  }

  protected async saveBudget(): Promise<void> {
    try {
      const r = await fetch('/api/poe2/ai/budget', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ exalted: this.exalted, chaos: this.chaos, divine: this.divine }),
      });
      const js = await r.json();
      if (js?.ok) {
        this.applyRadar(js.radar);
        this.notice.set(`Banco salvo (${Number(js.budget?.total_exalted || 0).toFixed(1)} Ex). Radar seguro atualizado (0 chamadas GGG).`);
      }
    } catch {
      this.notice.set('Backend Nim indisponível.');
    }
  }

  protected async runTradeRadar(): Promise<void> {
    this.scanBusy.set(true);
    try {
      const topSlot = this.suggestions()[0]?.slot || '';
      const r = await fetch('/api/poe2/ai/radar-trade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slot: topSlot }),
      });
      const js = await r.json();
      if (js?.retryAfterSec) this.cooldownSec.set(Number(js.retryAfterSec));
      if (js?.cooldown_sec) this.cooldownSec.set(Number(js.cooldown_sec));
      if (js?.ok) {
        this.radarOffers.set(Array.isArray(js.offers) ? js.offers : []);
        this.notice.set(
          (js.offers?.length || 0) > 0
            ? `Encontrados ${js.offers.length} anúncios em ${js.slot} dentro do seu banco!`
            : `Nenhum anúncio encontrado em ${js.slot} abaixo de ${js.budget_ex} Ex.`,
        );
      } else {
        this.notice.set(String(js?.error || 'Falha na varredura do Trade.'));
      }
    } catch {
      this.notice.set('Erro ao consultar o Trade.');
    } finally {
      this.scanBusy.set(false);
    }
  }

  protected async updateLootFilter(): Promise<void> {
    try {
      const r = await fetch('/api/poe2/ai/lootfilter-value', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const js = await r.json();
      if (js?.ok) {
        this.notice.set(`Loot Filter atualizado (${js.rule_bytes} B). Dê Reload no PoE 2!`);
      } else {
        this.notice.set(String(js?.error || 'Nenhum .filter local encontrado.'));
      }
    } catch {
      this.notice.set('Erro ao atualizar Loot Filter.');
    }
  }

  protected quickAsk(q: string): void {
    this.question = q;
    void this.ask();
  }

  protected async ask(): Promise<void> {
    const q = this.question.trim();
    if (!q) return;
    try {
      const r = await fetch('/api/poe2/ai/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q }),
      });
      const js = await r.json();
      if (js?.ok) {
        this.answer.set(String(js.response || ''));
        this.answerUrl.set(String(js.trade_url || ''));
      }
    } catch {
      this.answer.set('Backend Nim indisponível.');
    }
  }

  protected async evalClipboard(): Promise<void> {
    try {
      const r = await fetch('/api/poe2/ai/eval-item', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemText: '' }),
      });
      const js = await r.json();
      if (js?.ok) {
        this.answer.set(`${js.veredito} (${js.nnue_score}/100) · Valor: ${js.price_label}\nPrós: ${(js.pontos_fortes || []).join(', ') || '-'}\nContras: ${(js.pontos_fracos || []).join(', ') || '-'}\n${js.sugestao_augment || ''}`);
        this.answerUrl.set(String(js.trade_url || ''));
      } else {
        this.answer.set('Copie um item no PoE 2 com Ctrl+C primeiro.');
      }
    } catch {
      this.answer.set('Erro ao avaliar clipboard.');
    }
  }

  protected openUrl(url: string): void {
    if (!url) return;
    void bridge.files.openExternal(url);
  }
}
