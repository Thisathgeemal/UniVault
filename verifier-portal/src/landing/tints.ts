/** Icon tile colours of the public pages. */
/** Decorative icon tiles: brand or a tint (never a status colour: these are not statuses). */
export type Tint = 'brand' | 'indigo' | 'violet' | 'sky';
export const TINT_TILE: Record<Tint, string> = {
  brand: 'bg-brand-soft text-accent-text-on-soft',
  indigo: 'bg-tint-indigo-bg text-tint-indigo',
  violet: 'bg-tint-violet-bg text-tint-violet',
  sky: 'bg-tint-sky-bg text-tint-sky',
};
