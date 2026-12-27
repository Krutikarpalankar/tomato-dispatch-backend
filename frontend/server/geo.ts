import type { LatLng } from './types.ts';

const EARTH_RADIUS_KM = 6371;

export function haversineKm(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface GeoMember {
  id: string;
  lat: number;
  lng: number;
  updated_at_ms: number;
}

export interface GeoSearchResult {
  id: string;
  lat: number;
  lng: number;
  distance_km: number;
  updated_at_ms: number;
}

/**
 * Spatial grid-bucketed geospatial index mirroring Redis GEOADD / GEOSEARCH / ZREM.
 * Writes are O(1) amortized (bucket move only when crossing a ~1.1km grid boundary).
 * Nearby radius queries only scan buckets overlapping the requested bounding box.
 */
export class GeoIndex {
  private readonly cellSizeDeg = 0.01; // ~1.11km lat cell size
  private members = new Map<string, GeoMember & { cellKey: string }>();
  private cells = new Map<string, Set<string>>();
  private totalWrites = 0;
  private totalQueries = 0;

  private getCellKey(lat: number, lng: number): string {
    const cx = Math.floor(lat / this.cellSizeDeg);
    const cy = Math.floor(lng / this.cellSizeDeg);
    return `${cx}:${cy}`;
  }

  geoAdd(id: string, lat: number, lng: number, updatedAtMs = Date.now()): void {
    this.totalWrites += 1;
    const newCell = this.getCellKey(lat, lng);
    const existing = this.members.get(id);

    if (existing && existing.cellKey !== newCell) {
      const oldBucket = this.cells.get(existing.cellKey);
      if (oldBucket) {
        oldBucket.delete(id);
        if (oldBucket.size === 0) {
          this.cells.delete(existing.cellKey);
        }
      }
    }

    let bucket = this.cells.get(newCell);
    if (!bucket) {
      bucket = new Set<string>();
      this.cells.set(newCell, bucket);
    }
    bucket.add(id);

    this.members.set(id, { id, lat, lng, updated_at_ms: updatedAtMs, cellKey: newCell });
  }

  geoRemove(id: string): void {
    const existing = this.members.get(id);
    if (!existing) return;
    const bucket = this.cells.get(existing.cellKey);
    if (bucket) {
      bucket.delete(id);
      if (bucket.size === 0) {
        this.cells.delete(existing.cellKey);
      }
    }
    this.members.delete(id);
  }

  geoSearch(center: LatLng, radiusKm: number, maxAgeMs?: number, nowMs = Date.now()): GeoSearchResult[] {
    this.totalQueries += 1;
    const latDeltaDeg = radiusKm / 111.0;
    const cosLat = Math.max(0.2, Math.cos((center.lat * Math.PI) / 180));
    const lngDeltaDeg = radiusKm / (111.0 * cosLat);

    const minCx = Math.floor((center.lat - latDeltaDeg) / this.cellSizeDeg);
    const maxCx = Math.floor((center.lat + latDeltaDeg) / this.cellSizeDeg);
    const minCy = Math.floor((center.lng - lngDeltaDeg) / this.cellSizeDeg);
    const maxCy = Math.floor((center.lng + lngDeltaDeg) / this.cellSizeDeg);

    const results: GeoSearchResult[] = [];
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const bucket = this.cells.get(`${cx}:${cy}`);
        if (!bucket) continue;
        for (const id of bucket) {
          const member = this.members.get(id);
          if (!member) continue;
          if (maxAgeMs !== undefined && nowMs - member.updated_at_ms > maxAgeMs) {
            continue;
          }
          const distance_km = haversineKm(center, member);
          if (distance_km <= radiusKm) {
            results.push({
              id: member.id,
              lat: member.lat,
              lng: member.lng,
              distance_km,
              updated_at_ms: member.updated_at_ms,
            });
          }
        }
      }
    }

    results.sort((a, b) => a.distance_km - b.distance_km);
    return results;
  }

  getStats() {
    return {
      indexed_members: this.members.size,
      active_cells: this.cells.size,
      cell_size_km: 1.11,
      total_writes: this.totalWrites,
      total_queries: this.totalQueries,
    };
  }

  clear(): void {
    this.members.clear();
    this.cells.clear();
    this.totalWrites = 0;
    this.totalQueries = 0;
  }
}
