import { Injectable, signal } from '@angular/core';
import type { FollowItem } from '../../../../../ipc/models';
import { bridge } from '../../background/bridge';
import type { PriorityTier } from './follow-item-priority';
import {
  buildFollowSearchIdUrl,
  encodeFollowSearchId,
  extractMinPrice,
  formatMinPrice,
  parseFollowTradeUrl,
  rebuildFollowTradeUrl,
  relaxFollowTradeQuery,
} from './follow-item-price';

export type QuoteStatus = 'idle' | 'loading' | 'ok' | 'none' | 'auth' | 'rate' | 'error';

export interface FollowItemQuote {
  status: QuoteStatus;
  amount: number | null;
  currency: string;
  label: string;
  total: number;
  tradeUrl: string;
  league: string;
  fromNinja?: boolean;
  relaxed?: boolean;
  blocked?: boolean;
  error?: string;
  at: number;
}

export interface QuoteTarget {
  key: string;
  item: FollowItem;
  tier: PriorityTier;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const MANUAL_COOLDOWN_MS = 3000;

export function followItemPriceKey(item: FollowItem): string {
  return [item.slot, item.name, item.base, item.rarity, ...(item.mods ?? [])].join('|');
}

@Injectable({ providedIn: 'root' })
export class FollowItemPriceService {
  readonly quotes = signal<Readonly<Record<string, FollowItemQuote>>>({});
  readonly busy = signal(false);
  readonly activeLeague = signal('');

  private lastManualMs = 0;
  private ninjaRunId = 0;

  cancel(): void {
    this.ninjaRunId++;
    this.busy.set(false);
  }

  private setQuote(key: string, q: FollowItemQuote): void {
    this.quotes.update((cur) => ({ ...cur, [key]: q }));
  }

  private uniqueCategory(item: FollowItem): string {
    const slot = String(item.slot || '').toLowerCase();
    return slot === 'weapon' || slot === 'offhand'
      ? 'UniqueWeapons'
      : slot === 'amulet' || slot.startsWith('ring') || slot === 'belt'
        ? 'UniqueAccessories'
        : slot.startsWith('flask')
          ? 'UniqueFlasks'
          : slot.startsWith('charm')
            ? 'UniqueCharms'
            : 'UniqueArmours';
  }

  private async ninjaUniquePrice(league: string, item: FollowItem): Promise<{ amount: number; currency: string; label: string } | null> {
    if (String(item.rarity || '').toLowerCase() !== 'unique') return null;
    const nm = (item.name || '').trim().toLowerCase();
    if (!nm) return null;
    try {
      const r = await bridge.price.ninja(league, this.uniqueCategory(item));
      if (!r.ok || !r.data?.lines) return null;
      const primary = r.data.primary || 'divine';
      const exPerDiv = typeof r.data.rates?.['exalted'] === 'number' && r.data.rates['exalted'] > 0 ? r.data.rates['exalted'] : 0;
      for (const entry of Object.values(r.data.lines)) {
        const eName = String(entry?.name || '').trim().toLowerCase();
        if (eName === nm && typeof entry?.value === 'number' && entry.value > 0) {
          if (primary === 'divine' && entry.value < 1 && exPerDiv > 0) {
            const exVal = entry.value * exPerDiv;
            return { amount: exVal, currency: 'exalted', label: formatMinPrice(exVal, 'exalted') };
          }
          return { amount: entry.value, currency: primary, label: formatMinPrice(entry.value, primary) };
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  private async localTradeUrl(item: FollowItem): Promise<{ url: string; league: string }> {
    const urlRes = await bridge.follow.searchItem(item).catch(() => null);
    let url = urlRes && urlRes.ok ? urlRes.data?.url : '';
    let league = this.activeLeague();
    if (url) {
      const parsed = parseFollowTradeUrl(url);
      if (parsed) {
        league = parsed.league;
        const token = await encodeFollowSearchId(parsed.query);
        if (token) {
          url = buildFollowSearchIdUrl('', parsed.league, token);
        }
      }
      url = url.replace(/^https:\/\/pathofexile2\.com\/br\/trade\//, 'https://pathofexile2.com/trade/');
    }
    return { url: url || '', league };
  }

  // Safe automatic pricing: ONLY queries public poe.ninja cache for uniques (ZERO GGG Trade API calls!).
  async quoteUniquesFromNinja(items: readonly QuoteTarget[]): Promise<void> {
    if (!bridge.isElectron) return;
    const run = ++this.ninjaRunId;
    try {
      const lgRes = await bridge.price.leagues().catch(() => null);
      if (run !== this.ninjaRunId) return;
      const league = (lgRes && lgRes.ok ? lgRes.data?.suggested : '') || this.activeLeague() || 'Standard';
      this.activeLeague.set(league);

      const now = Date.now();
      const cur = this.quotes();
      const uniques = items.filter((e) => {
        if (String(e.item.rarity || '').toLowerCase() !== 'unique') return false;
        const cached = cur[e.key];
        return !cached || cached.status === 'idle' || (now - cached.at) >= CACHE_TTL_MS;
      });
      for (const entry of uniques) {
        if (run !== this.ninjaRunId) return;
        const [nj, loc] = await Promise.all([
          this.ninjaUniquePrice(league, entry.item),
          this.localTradeUrl(entry.item),
        ]);
        if (run !== this.ninjaRunId) return;
        if (nj) {
          this.setQuote(entry.key, {
            status: 'ok',
            amount: nj.amount,
            currency: nj.currency,
            label: nj.label,
            total: 0,
            tradeUrl: loc.url,
            league: loc.league || league,
            fromNinja: true,
            at: Date.now(),
          });
        }
      }
    } catch {
      // Never block UI on background ninja lookup.
    }
  }

  // Explicit manual 1-click = 1-item Trade2 quote (matches Ctrl+D safety; never auto-loops).
  async quoteSingleItem(entry: QuoteTarget): Promise<void> {
    if (!bridge.isElectron) return;
    const now = Date.now();
    if (this.busy() || now - this.lastManualMs < MANUAL_COOLDOWN_MS) return;
    this.lastManualMs = now;
    this.busy.set(true);

    const prev = this.quotes()[entry.key];
    this.setQuote(entry.key, {
      status: 'loading',
      amount: prev?.amount ?? null,
      currency: prev?.currency ?? '',
      label: prev?.label ?? '...',
      total: prev?.total ?? 0,
      tradeUrl: prev?.tradeUrl ?? '',
      league: prev?.league ?? this.activeLeague(),
      at: now,
    });

    try {
      const urlRes = await bridge.follow.searchItem(entry.item).catch(() => null);
      const rawUrl = urlRes && urlRes.ok ? urlRes.data?.url : '';
      const parsed = rawUrl ? parseFollowTradeUrl(rawUrl) : null;
      if (!parsed) {
        this.setQuote(entry.key, { status: 'error', amount: null, currency: '', label: '—', total: 0, tradeUrl: rawUrl || '', league: this.activeLeague(), at: Date.now() });
        return;
      }
      this.activeLeague.set(parsed.league);

      const localTok = await encodeFollowSearchId(parsed.query);
      const localUrl = (localTok ? buildFollowSearchIdUrl('', parsed.league, localTok) : rawUrl)
        .replace(/^https:\/\/pathofexile2\.com\/br\/trade\//, 'https://pathofexile2.com/trade/');

      let effectiveQuery = parsed.query;
      let effectiveUrl = localUrl;
      let relaxed = false;
      let searchRes = await bridge.price.search(parsed.league, effectiveQuery);

      if (searchRes.ok && Array.isArray(searchRes.data.result) && searchRes.data.result.length === 0) {
        const nextQ = relaxFollowTradeQuery(effectiveQuery);
        if (nextQ) {
          const relaxedRes = await bridge.price.search(parsed.league, nextQ);
          if (relaxedRes.ok) {
            searchRes = relaxedRes;
            effectiveQuery = nextQ;
            const rTok = await encodeFollowSearchId(nextQ);
            effectiveUrl = rTok
              ? buildFollowSearchIdUrl('', parsed.league, rTok)
              : rebuildFollowTradeUrl('', parsed.league, nextQ);
            relaxed = true;
          }
        }
      }

      if (!searchRes.ok) {
        const st = searchRes.status ?? 0;
        const errText = searchRes.error || '';
        const isBlocked = searchRes.code === 'blocked';
        if (isBlocked || st === 401 || st === 403) {
          this.setQuote(entry.key, { status: 'auth', amount: null, currency: '', label: '', total: 0, tradeUrl: effectiveUrl, league: parsed.league, blocked: isBlocked, error: errText, at: Date.now() });
        } else if (st === 429) {
          this.setQuote(entry.key, { status: 'rate', amount: null, currency: '', label: '', total: 0, tradeUrl: effectiveUrl, league: parsed.league, error: errText, at: Date.now() });
        } else {
          this.setQuote(entry.key, { status: 'error', amount: null, currency: '', label: '—', total: 0, tradeUrl: effectiveUrl, league: parsed.league, error: errText, at: Date.now() });
        }
        return;
      }

      const openUrl = searchRes.data.id
        ? buildFollowSearchIdUrl('', parsed.league, searchRes.data.id)
        : effectiveUrl;

      if (searchRes.data.result.length === 0) {
        this.setQuote(entry.key, { status: 'none', amount: null, currency: '', label: '—', total: 0, tradeUrl: openUrl, league: parsed.league, relaxed, at: Date.now() });
        return;
      }

      const ids = searchRes.data.result.slice(0, 3);
      const fetchRes = await bridge.price.fetch(ids, searchRes.data.id);
      if (fetchRes.ok) {
        const min = extractMinPrice(fetchRes.data);
        if (min) {
          this.setQuote(entry.key, {
            status: 'ok',
            amount: min.amount,
            currency: min.currency,
            label: min.label,
            total: searchRes.data.total ?? searchRes.data.result.length,
            tradeUrl: openUrl,
            league: parsed.league,
            relaxed,
            at: Date.now(),
          });
        } else {
          this.setQuote(entry.key, { status: 'none', amount: null, currency: '', label: '—', total: searchRes.data.total ?? 0, tradeUrl: openUrl, league: parsed.league, relaxed, at: Date.now() });
        }
      } else {
        this.setQuote(entry.key, { status: fetchRes.status === 429 ? 'rate' : 'error', amount: null, currency: '', label: '—', total: searchRes.data.total ?? 0, tradeUrl: openUrl, league: parsed.league, relaxed, error: fetchRes.error || '', at: Date.now() });
      }
    } catch (err) {
      this.setQuote(entry.key, { status: 'error', amount: null, currency: '', label: '—', total: 0, tradeUrl: prev?.tradeUrl ?? '', league: this.activeLeague(), error: err instanceof Error ? err.message : '', at: Date.now() });
    } finally {
      this.busy.set(false);
    }
  }
}
