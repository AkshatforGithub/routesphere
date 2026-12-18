export type Pt = { lat: number; lng: number };

export function haversineKm(a: Pt, b: Pt) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** City driving: straight-line distance times a road factor. */
export const ROAD_FACTOR = 1.3;
export const roadKm = (a: Pt, b: Pt) => haversineKm(a, b) * ROAD_FACTOR;
