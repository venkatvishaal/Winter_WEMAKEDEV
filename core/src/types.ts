/** One piece of road, at most 100 m long, from data/roads.json. See docs/API.md "Matching roads". */
export interface RoadSegment {
  id: string;
  stretchId: string;
  name: string;
  isFlyover: boolean;
  /** GeoJSON order: [lon, lat]. */
  coords: [number, number][];
}
