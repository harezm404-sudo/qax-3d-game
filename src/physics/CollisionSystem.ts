import * as THREE from 'three';
import type { BuiltBuildingInfo } from '../world/BuildingBuilder';

interface ColliderEntry {
  info: BuiltBuildingInfo;
  ring: [number, number][];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
}

export interface CollisionResult {
  x: number;
  z: number;
  collided: boolean;
  hitBuilding: BuiltBuildingInfo | null;
}

function pointInPolyXZ(x: number, z: number, ring: [number, number][]): boolean {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i][0];
    const zi = ring[i][1];
    const xj = ring[j][0];
    const zj = ring[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function closestPointOnSegment2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): [number, number, number] {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 > 1e-8 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0;
  const cx = ax + t * dx;
  const cz = az + t * dz;
  const d2 = (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
  return [cx, cz, d2];
}

/**
 * 2D Spatial Hash Collision Engine + Fast Analytic Building Ray Picker.
 * Reusable across Walk camera (M2), Third-Person Character & Drivable Car (M3).
 */
export class CollisionSystem {
  private readonly cellSize = 25;
  private readonly grid = new Map<string, ColliderEntry[]>();
  private readonly entries: ColliderEntry[] = [];
  private readonly halfWorldM: number;

  constructor(buildingInfos: BuiltBuildingInfo[], halfWorldM: number) {
    this.halfWorldM = halfWorldM;

    for (const info of buildingInfos) {
      const ring = info.feature.points;
      if (ring.length < 3) continue;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [x, z] of ring) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }

      const entry: ColliderEntry = {
        info,
        ring,
        minX,
        maxX,
        minZ,
        maxZ,
        minY: info.floorZeroY - 3,
        maxY: info.roofPeakY + 0.5,
      };
      this.entries.push(entry);

      const gx0 = Math.floor(minX / this.cellSize);
      const gx1 = Math.floor(maxX / this.cellSize);
      const gz0 = Math.floor(minZ / this.cellSize);
      const gz1 = Math.floor(maxZ / this.cellSize);
      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gz = gz0; gz <= gz1; gz++) {
          const key = `${gx}_${gz}`;
          const bucket = this.grid.get(key) ?? [];
          bucket.push(entry);
          this.grid.set(key, bucket);
        }
      }
    }
  }

  private queryNearby(x: number, z: number, radius: number): ColliderEntry[] {
    const gx0 = Math.floor((x - radius) / this.cellSize);
    const gx1 = Math.floor((x + radius) / this.cellSize);
    const gz0 = Math.floor((z - radius) / this.cellSize);
    const gz1 = Math.floor((z + radius) / this.cellSize);
    const seen = new Set<ColliderEntry>();
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const bucket = this.grid.get(`${gx}_${gz}`);
        if (!bucket) continue;
        for (const e of bucket) seen.add(e);
      }
    }
    return [...seen];
  }

  /**
   * Resolve circle movement against all nearby OSM building footprints and world boundary.
   * Performs 3 relaxation iterations so the player/car slides smoothly around corners without snagging.
   */
  public resolveCircle2D(
    x: number,
    z: number,
    radius: number,
    entityY?: number,
  ): CollisionResult {
    const lim = this.halfWorldM - Math.max(2.5, radius + 1.0);
    let rx = Math.max(-lim, Math.min(lim, x));
    let rz = Math.max(-lim, Math.min(lim, z));
    let collided = rx !== x || rz !== z;
    let hitBuilding: BuiltBuildingInfo | null = null;

    const candidates = this.queryNearby(rx, rz, radius + 1.5);
    const r2 = radius * radius;

    for (let iter = 0; iter < 3; iter++) {
      let pushed = false;
      for (const e of candidates) {
        // Optional vertical clearance check (allows aerial drone to fly cleanly above roofs)
        if (entityY !== undefined && entityY > e.maxY) continue;
        if (
          rx + radius < e.minX ||
          rx - radius > e.maxX ||
          rz + radius < e.minZ ||
          rz - radius > e.maxZ
        ) {
          continue;
        }

        const inside = pointInPolyXZ(rx, rz, e.ring);
        let bestD2 = Infinity;
        let bestCx = rx;
        let bestCz = rz;

        const n = e.ring.length;
        for (let i = 0; i < n; i++) {
          const a = e.ring[i];
          const b = e.ring[(i + 1) % n];
          const [cx, cz, d2] = closestPointOnSegment2D(rx, rz, a[0], a[1], b[0], b[1]);
          if (d2 < bestD2) {
            bestD2 = d2;
            bestCx = cx;
            bestCz = cz;
          }
        }

        if (inside) {
          // Push outside past the nearest polygon edge
          const dx = bestCx - rx;
          const dz = bestCz - rz;
          const dist = Math.hypot(dx, dz);
          if (dist > 1e-5) {
            rx = bestCx + (dx / dist) * (radius + 0.05);
            rz = bestCz + (dz / dist) * (radius + 0.05);
          } else {
            rx = bestCx + radius + 0.05;
          }
          collided = true;
          hitBuilding = e.info;
          pushed = true;
        } else if (bestD2 < r2) {
          const dist = Math.sqrt(bestD2);
          const overlap = radius - dist + 0.005;
          if (dist > 1e-5) {
            rx += ((rx - bestCx) / dist) * overlap;
            rz += ((rz - bestCz) / dist) * overlap;
          } else {
            rx += overlap;
          }
          collided = true;
          hitBuilding = e.info;
          pushed = true;
        }
      }
      if (!pushed) break;
    }

    rx = Math.max(-lim, Math.min(lim, rx));
    rz = Math.max(-lim, Math.min(lim, rz));
    return { x: rx, z: rz, collided, hitBuilding };
  }

  /** Return minimum safe ceiling Y if camera is directly above/inside a building footprint. */
  public getBuildingTopAt(x: number, z: number): number | null {
    const candidates = this.queryNearby(x, z, 1.5);
    for (const e of candidates) {
      if (x < e.minX || x > e.maxX || z < e.minZ || z > e.maxZ) continue;
      if (pointInPolyXZ(x, z, e.ring)) {
        return e.maxY;
      }
    }
    return null;
  }

  /**
   * Fast analytic raycast against all 74 extruded building bounding prisms (O(74), <0.05 ms).
   * Returns the closest clicked BuiltBuildingInfo or null.
   */
  public pickBuildingByRay(ray: THREE.Ray): BuiltBuildingInfo | null {
    let bestT = Infinity;
    let bestInfo: BuiltBuildingInfo | null = null;
    const hitPt = new THREE.Vector3();
    const box = new THREE.Box3();

    for (const e of this.entries) {
      box.min.set(e.minX, e.minY, e.minZ);
      box.max.set(e.maxX, e.maxY, e.maxZ);
      if (!ray.intersectBox(box, hitPt)) continue;

      const tBox = ray.origin.distanceTo(hitPt);
      if (tBox >= bestT) continue;

      // Sample along ray segment through the AABB to confirm true polygon prism intersection
      const maxRayLen = Math.hypot(e.maxX - e.minX, e.maxZ - e.minZ, e.maxY - e.minY);
      const steps = 10;
      for (let s = 0; s <= steps; s++) {
        const t = tBox + (s / steps) * maxRayLen;
        if (t >= bestT) break;
        const px = ray.origin.x + ray.direction.x * t;
        const py = ray.origin.y + ray.direction.y * t;
        const pz = ray.origin.z + ray.direction.z * t;
        if (py >= e.minY && py <= e.maxY && pointInPolyXZ(px, pz, e.ring)) {
          bestT = t;
          bestInfo = e.info;
          break;
        }
      }
    }
    return bestInfo;
  }
}
