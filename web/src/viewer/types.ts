export type Vec3 = [number, number, number];

export interface Level { id: string; name: string; elevation: number; /** The highest it can be cut: just under the ceiling. */ to: number }
export interface Layer {
  /** Rooms are layers too, with the id "room:…". */
  id: string; name: string; context: boolean; hideWhenCut: boolean; exported: string; vertexCount: number; indexCount: number;
}
export interface MaterialDef {
  name: string | null; color: string; opacity: number;
  /** Only on the surface, like paint: a cut shows what is underneath. */
  finish?: boolean;
}
export interface HouseElement {
  uid: string;
  /** Objects in scanned rooms have none. */
  revitId: number | null;
  layer: string;
  category: string;
  family: string | null;
  type: string | null;
  materials: string[];
  level: string | null;
  min: Vec3;
  max: Vec3;
  /** A watertight solid, so a section through it can be filled. */
  closed: boolean;
  vertices: [start: number, count: number];
  indices: [start: number, count: number];
  groups: [material: number, start: number, count: number][];
}
export interface Manifest {
  version: number; origin: Vec3; levels: Level[]; layers: Layer[]; materials: MaterialDef[]; elements: HouseElement[];
  /** The grid of daylight in light.bin. */
  light?: { size: Vec3; min: Vec3; step: number };
}

/** The Revit type, or the family with it when the type is only a size ("540x360x820mm"). */
export function elementName(e: Pick<HouseElement, 'type' | 'family' | 'category'>): string {
  const family = e.family?.replaceAll('_', ' ').trim();
  if (!e.type) return family || e.category;
  const onlySize = !/[a-z]/i.test(e.type.replace(/\d+(\.\d+)?|mm|cm|dia|x/gi, ''));
  return onlySize && family ? `${family} ${e.type}` : e.type;
}

/** The floor something stands on, by its underside. */
export const levelAt = (bottom: number, levels: Level[]): string | null =>
  (levels.findLast((l) => bottom >= l.elevation - 0.4) ?? levels[0])?.id ?? null;

export interface Category { key: string; name: string; items: HouseElement[] }
export function byCategory(all: HouseElement[], layer: string): Category[] {
  const cats = new Map<string, HouseElement[]>();
  for (const e of all) {
    if (e.layer !== layer) continue;
    const items = cats.get(e.category);
    if (items) items.push(e);
    else cats.set(e.category, [e]);
  }
  return [...cats].map(([name, items]) => ({ name, items, key: `${layer}/${name}` })).sort((a, b) => b.items.length - a.items.length);
}
