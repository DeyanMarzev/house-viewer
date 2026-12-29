import type { HouseElement, Level } from './types';

export type Shown = 'on' | 'some' | 'off';

/** The tick of a group: everything in it shown, some of it, or nothing. */
export function shownOf(items: readonly Pick<HouseElement, 'uid'>[], hidden: ReadonlySet<string>): Shown {
  const off = items.reduce((n, e) => n + Number(hidden.has(e.uid)), 0);
  return off === items.length ? 'off' : off ? 'some' : 'on';
}

/** The tick of a group of groups. */
export const together = (all: readonly Shown[]): Shown =>
  all.length && all.every((s) => s === 'on') ? 'on' : all.every((s) => s === 'off') ? 'off' : 'some';

/** The floor of a room that isn't loaded yet, from its name: "Top floor bathroom (SB)" or "Kitchen (G3)". */
export function levelFromName(name: string, levels: Level[]): string | null {
  const text = name.toLowerCase();
  const code = /\(([a-z])\w*\)/.exec(text)?.[1];
  return (levels.find((l) => text.includes(`${l.name.toLowerCase()} floor`)) ?? levels.find((l) => l.name[0]!.toLowerCase() === code))?.id ?? null;
}

/** "Top floor back room (S2)" listed under Top is just "Back room (S2)". */
export function shortName(name: string, floor: string): string {
  const start = `${floor} floor `;
  const rest = name.toLowerCase().startsWith(start.toLowerCase()) ? name.slice(start.length) : name;
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** Where most of a loaded room's objects stand. */
export function levelOf(items: readonly HouseElement[]): string | null {
  const n = new Map<string | null, number>();
  for (const e of items) n.set(e.level, (n.get(e.level) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}
