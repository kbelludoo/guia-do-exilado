// Loads the Craft modifier tables (local files) for tier lookups; each file once per window.
import type { CraftClassData, CraftIndex, CraftRow } from '../craft/craft-types';
import { buildIndex, type TierIndex } from './mod-tiers';

const files = new Map<string, Promise<CraftClassData | null>>();
const indexes = new Map<string, Promise<TierIndex | null>>();
let classes: Promise<ClassMods[]> | null = null;
let index: Promise<CraftIndex | null> | null = null;

// The modifiers one item class can have, with the art of its bases.
export interface ClassMods {
  slug: string;
  // own = desecrated: its tiers are counted apart from the normal modifiers of the same family.
  rows: (CraftRow & { own?: boolean })[];
  art: string[];
}

const modRows = (d: CraftClassData): CraftRow[] => [...d.mods, ...(d.desecrated ?? [])];

// A failed load is tried again next time.
export function craftIndex(): Promise<CraftIndex | null> {
  index ??= fetch('data/craft/index.json')
    .then((r) => (r.ok ? (r.json() as Promise<CraftIndex>) : null))
    .catch(() => null)
    .then((ix) => {
      if (!ix) index = null;
      return ix;
    });
  return index;
}

async function fetchClass(slug: string): Promise<CraftClassData | null> {
  // Waystones, tablets and relics have no table: asking for one is an error in the console.
  const ix = await craftIndex();
  if (ix && !ix.classes.some((c) => c.slug === slug)) return null;
  const r = await fetch(`data/craft/${slug}.json`);
  return r.ok ? ((await r.json()) as CraftClassData) : null;
}

function craftClass(slug: string): Promise<CraftClassData | null> {
  if (!/^[A-Za-z0-9_-]+$/.test(slug)) return Promise.resolve(null);
  let p = files.get(slug);
  if (!p) {
    p = fetchClass(slug)
      .then((d) => (d && Array.isArray(d.mods) ? d : null))
      .catch(() => null)
      .then((d) => {
        if (!d) files.delete(slug);
        return d;
      });
    files.set(slug, p);
  }
  return p;
}

// "Body Armours_str_int" (modifiersPage) → "Body_Armours_str_int" (Craft file).
// These three have one file each, whatever the defence.
export const craftSlug = (page: string): string => page.trim().replace(/ /g, '_').replace(/^(Tower_Shields|Crest_Shields|Targes)_.*/, '$1');

export function classTiers(slug: string): Promise<TierIndex | null> {
  let p = indexes.get(slug);
  if (!p) {
    p = craftClass(slug).then((d) => (d ? buildIndex([modRows(d)]) : null));
    indexes.set(slug, p);
  }
  return p;
}

// Every class: used when the item behind the text is unknown (Well of Souls). A failed load is tried again next time.
export function allClasses(): Promise<ClassMods[]> {
  classes ??= craftIndex()
    .then((ix) => (ix ? Promise.all(ix.classes.map((c) => loadClass(c.slug))) : Promise.reject(new Error('craft index'))))
    .then((list) => {
      // A missing class would make the others look certain.
      if (list.some((c) => !c)) classes = null;
      return list.filter((c): c is ClassMods => !!c);
    })
    .catch(() => {
      classes = null;
      return [];
    });
  return classes;
}

async function loadClass(slug: string): Promise<ClassMods | null> {
  const d = await craftClass(slug);
  return d ? { slug, rows: [...d.mods, ...(d.desecrated ?? []).map((r) => ({ ...r, own: true }))], art: [...new Set(d.bases.map((b) => b.img).filter(Boolean))] } : null;
}
