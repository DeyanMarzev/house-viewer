export type Vec3 = [number, number, number];

export interface Level { id: string; name: string; elevation: number; /** The highest it can be cut: just under the ceiling. */ to: number }
export interface Layer {
  id: string; name: string; context: boolean; hideWhenCut: boolean; exported: string; vertexCount: number; indexCount: number;
}
export interface MaterialDef { name: string | null; color: string; opacity: number }
export interface HouseElement {
  uid: string;
  revitId: number;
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
}

/** The Revit type, or the family with it when the type is only a size ("540x360x820mm"). */
export function elementName(e: Pick<HouseElement, 'type' | 'family' | 'category'>): string {
  const family = e.family?.replaceAll('_', ' ').trim();
  if (!e.type) return family || e.category;
  const onlySize = !/[a-z]/i.test(e.type.replace(/\d+(\.\d+)?|mm|cm|dia|x/gi, ''));
  return onlySize && family ? `${family} ${e.type}` : e.type;
}
