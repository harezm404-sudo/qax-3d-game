import * as THREE from 'three';
import type { BuildingFeature, WorldMeta } from '../types/world';
import { HeightField } from './HeightField';
import type { TerrainChunk } from './TerrainBuilder';
import {
  createBuildingMaterials,
  type BuildingMaterialPalette,
  type BuildingStyleKey,
  type RoofStyleKey,
} from './BuildingTextures';

interface MeshAccum {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
}

function makeAccum(): MeshAccum {
  return { positions: [], normals: [], uvs: [], colors: [], indices: [] };
}

function accumToMesh(
  acc: MeshAccum,
  material: THREE.Material,
  name: string,
  castShadow: boolean,
  receiveShadow: boolean,
  useColors = false,
): THREE.Mesh | null {
  if (acc.indices.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uvs, 2));
  if (useColors) {
    geo.setAttribute('color', new THREE.Float32BufferAttribute(acc.colors, 3));
  }
  geo.setIndex(acc.indices);
  geo.computeBoundingSphere();

  const mesh = new THREE.Mesh(geo, material);
  mesh.name = name;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

export interface BuildingChunkLOD {
  chunkKey: string;
  centerX: number;
  centerZ: number;
  lod0: THREE.Group;
  lod1: THREE.Group;
  lod2: THREE.Group;
  currentTier: 0 | 1 | 2;
}

export interface BuiltBuildingInfo {
  feature: BuildingFeature;
  groundMinElevM: number;
  groundMaxElevM: number;
  floorZeroY: number;
  eaveY: number;
  roofPeakY: number;
  roofHeightM: number;
  totalHeightM: number;
  style: BuildingStyleKey;
  roofStyle: RoofStyleKey;
}

export interface BuildingSystem {
  palette: BuildingMaterialPalette;
  chunkLods: BuildingChunkLOD[];
  buildingInfos: BuiltBuildingInfo[];
  heightAuditGroup: THREE.Group;
  updateLOD(cameraX: number, cameraZ: number): { lod0: number; lod1: number; lod2: number };
}

const STYLE_HEX: Record<BuildingStyleKey, [number, number, number]> = {
  historic: [0.62, 0.54, 0.45],
  civic: [0.87, 0.83, 0.74],
  institutional: [0.86, 0.78, 0.63],
  commercial: [0.84, 0.81, 0.77],
  residentialWarm: [0.83, 0.74, 0.63],
  residentialCream: [0.86, 0.84, 0.80],
};

const ROOF_HEX: Record<RoofStyleKey, [number, number, number]> = {
  terracotta: [0.65, 0.33, 0.23],
  burgundy: [0.49, 0.21, 0.20],
  slate: [0.29, 0.33, 0.36],
  flat: [0.61, 0.60, 0.56],
};

/** Ensure polygon ring has negative signed area in (x,z) so outward wall normals face out cleanly. */
function normalizeRingXZ(pts: [number, number][]): [number, number][] {
  // Remove consecutive near-duplicate vertices
  const clean: [number, number][] = [];
  for (const p of pts) {
    const prev = clean[clean.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.15) {
      clean.push([p[0], p[1]]);
    }
  }
  if (clean.length > 2) {
    const first = clean[0];
    const last = clean[clean.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.15) {
      clean.pop();
    }
  }
  let area2 = 0;
  for (let i = 0; i < clean.length; i++) {
    const [x1, z1] = clean[i];
    const [x2, z2] = clean[(i + 1) % clean.length];
    area2 += x1 * z2 - x2 * z1;
  }
  // Canonical negative signed area in (x,z) == CCW in standard math (x, -z)
  if (area2 > 0) clean.reverse();
  return clean;
}

function classifyBuilding(b: BuildingFeature): {
  style: BuildingStyleKey;
  roofStyle: RoofStyleKey;
  isMosque: boolean;
} {
  const nm = b.name.toLowerCase();
  const cat = b.category.toLowerCase();
  const isMosque = b.osmId === 1086055323 || nm.includes('məscid');

  // İçəri Bazar historic district cluster (SE historic quarter around 41.4176, 46.929 -> x > 280, z > 120)
  const inIceriBazar =
    nm.includes('içəri bazar') ||
    nm.includes('qədim qax') ||
    nm.includes('yay teatr') ||
    (b.cx > 295 && b.cz > 125 && b.cz < 340);

  if (inIceriBazar) {
    return { style: 'historic', roofStyle: 'terracotta', isMosque: false };
  }

  if (isMosque) {
    return { style: 'civic', roofStyle: 'terracotta', isMosque: true };
  }

  if (
    cat.includes('townhall') ||
    cat.includes('courthouse') ||
    cat.includes('museum') ||
    cat.includes('theatre') ||
    cat.includes('police') ||
    cat.includes('post_office') ||
    nm.includes('icra') ||
    nm.includes('bələdiyyə') ||
    nm.includes('belediyyə') ||
    nm.includes('mədəniyyət')
  ) {
    const isModernFlat = nm.includes('heydər əliyev mərkəzi') || nm.includes('mərkəzi poçt');
    return {
      style: 'civic',
      roofStyle: isModernFlat ? 'flat' : b.osmId % 2 === 0 ? 'burgundy' : 'terracotta',
      isMosque: false,
    };
  }

  if (
    b.buildingType === 'school' ||
    b.buildingType === 'kindergarten' ||
    b.buildingType === 'college' ||
    b.buildingType === 'hospital' ||
    cat.includes('school') ||
    cat.includes('kindergarten') ||
    cat.includes('hospital') ||
    cat.includes('arts_centre')
  ) {
    return {
      style: 'institutional',
      roofStyle: b.osmId % 2 === 0 ? 'burgundy' : 'terracotta',
      isMosque: false,
    };
  }

  if (
    cat.startsWith('shop:') ||
    cat.includes('bank') ||
    cat.includes('hotel') ||
    cat.includes('telecommunication') ||
    cat.includes('office:')
  ) {
    const isFlatMall = nm.includes('univermaq') || b.areaM2 > 1200;
    return {
      style: 'commercial',
      roofStyle: isFlatMall ? 'flat' : b.osmId % 3 === 0 ? 'slate' : 'burgundy',
      isMosque: false,
    };
  }

  // Residential / Soviet apartment blocks / courtyard houses
  if (b.levels >= 5) {
    return { style: 'residentialCream', roofStyle: 'flat', isMosque: false };
  }
  const warm = b.osmId % 2 === 0;
  const roofChoices: RoofStyleKey[] = ['terracotta', 'burgundy', 'slate'];
  return {
    style: warm ? 'residentialWarm' : 'residentialCream',
    roofStyle: roofChoices[b.osmId % roofChoices.length],
    isMosque: false,
  };
}

/** Append an outward-facing vertical wall quad between (x0,z0) and (x1,z1) from yBot to yTop. */
function pushWallQuad(
  acc: MeshAccum,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  yBot: number,
  yTop: number,
  u0: number,
  u1: number,
  vBot: number,
  vTop: number,
  rgb: [number, number, number],
  withColor: boolean,
): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 0.02 || yTop <= yBot) return;

  // Outward normal for negative-area (x,z) ring is (-dz, 0, dx)
  const nx = -dz / len;
  const nz = dx / len;
  const base = acc.positions.length / 3;

  acc.positions.push(
    x0, yBot, z0,
    x1, yBot, z1,
    x1, yTop, z1,
    x0, yTop, z0,
  );
  for (let i = 0; i < 4; i++) {
    acc.normals.push(nx, 0, nz);
    if (withColor) acc.colors.push(rgb[0], rgb[1], rgb[2]);
  }
  acc.uvs.push(u0, vBot, u1, vBot, u1, vTop, u0, vTop);
  acc.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/** Append a single triangle with computed geometric normal & planar UVs. */
function pushTriangle(
  acc: MeshAccum,
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  uvA: [number, number],
  uvB: [number, number],
  uvC: [number, number],
  rgb: [number, number, number],
  withColor: boolean,
): void {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  nx /= l;
  ny /= l;
  nz /= l;

  const base = acc.positions.length / 3;
  acc.positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  acc.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  acc.uvs.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1]);
  if (withColor) {
    acc.colors.push(rgb[0], rgb[1], rgb[2], rgb[0], rgb[1], rgb[2], rgb[0], rgb[1], rgb[2]);
  }
  acc.indices.push(base, base + 1, base + 2);
}

/** Append a flat horizontal triangulated cap facing +Y (or -Y if flip=true). */
function pushFlatCap(
  acc: MeshAccum,
  ring: [number, number][],
  y: number,
  rgb: [number, number, number],
  withColor: boolean,
  uvScale = 0.25,
  flip = false,
): void {
  if (ring.length < 3) return;
  const shapePts = ring.map(([x, z]) => new THREE.Vector2(x, -z));
  const tris = THREE.ShapeUtils.triangulateShape(shapePts, []);
  const ny = flip ? -1 : 1;

  for (const [ia, ib, ic] of tris) {
    const order = flip ? [ia, ic, ib] : [ia, ib, ic];
    const base = acc.positions.length / 3;
    for (const vi of order) {
      const [x, z] = ring[vi];
      acc.positions.push(x, y, z);
      acc.normals.push(0, ny, 0);
      acc.uvs.push(x * uvScale, z * uvScale);
      if (withColor) acc.colors.push(rgb[0], rgb[1], rgb[2]);
    }
    acc.indices.push(base, base + 1, base + 2);
  }
}

/** Miter-offset a normalized (negative-area) XZ ring outward (+dist) or inward (-dist). */
function offsetRingXZ(ring: [number, number][], dist: number): [number, number][] {
  const n = ring.length;
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const prev = ring[(i - 1 + n) % n];
    const cur = ring[i];
    const next = ring[(i + 1) % n];

    const dx1 = cur[0] - prev[0];
    const dz1 = cur[1] - prev[1];
    const l1 = Math.hypot(dx1, dz1) || 1;
    const n1x = -dz1 / l1;
    const n1z = dx1 / l1;

    const dx2 = next[0] - cur[0];
    const dz2 = next[1] - cur[1];
    const l2 = Math.hypot(dx2, dz2) || 1;
    const n2x = -dz2 / l2;
    const n2z = dx2 / l2;

    let bx = n1x + n2x;
    let bz = n1z + n2z;
    const bl = Math.hypot(bx, bz);
    if (bl < 0.001) {
      out.push([cur[0] + n1x * dist, cur[1] + n1z * dist]);
    } else {
      bx /= bl;
      bz /= bl;
      const dot = Math.max(0.42, bx * n1x + bz * n1z); // Clamp sharp acute miters
      const scale = Math.min(Math.abs(dist) * 1.9, Math.abs(dist) / dot) * Math.sign(dist);
      out.push([cur[0] + bx * scale, cur[1] + bz * scale]);
    }
  }
  return out;
}

function segmentsIntersect(
  a: [number, number],
  b: [number, number],
  c: [number, number],
  d: [number, number],
): boolean {
  const ccw = (p1: [number, number], p2: [number, number], p3: [number, number]) =>
    (p3[1] - p1[1]) * (p2[0] - p1[0]) > (p2[1] - p1[1]) * (p3[0] - p1[0]);
  return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
}

function isSimpleValidRing(ring: [number, number][]): boolean {
  if (ring.length < 3) return false;
  let area2 = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  if (area2 >= -2.0) return false; // Inverted or collapsed
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsIntersect(a, b, ring[j], ring[(j + 1) % n])) return false;
    }
  }
  return true;
}

/**
 * Append a true hipped/pitched roof for 4-vertex buildings OR a safe mansard-hip roof for
 * complex multi-wing polygons (schools, İcra Hakimiyyəti, Mədəniyyət Evi, İçəri Bazar).
 * Returns actual peak height above eaveY.
 */
function appendRoof(
  acc: MeshAccum,
  corniceAcc: MeshAccum | null,
  ring: [number, number][],
  eaveY: number,
  roofStyle: RoofStyleKey,
  rgb: [number, number, number],
  withColor: boolean,
  detailed: boolean,
): number {
  const n = ring.length;

  // Flat parapet roof for contemporary civic / 5-story apartment / mall structures
  if (roofStyle === 'flat') {
    const parapetH = detailed ? 0.65 : 0.45;
    pushFlatCap(acc, ring, eaveY + 0.08, rgb, withColor, 0.2);

    if (detailed && corniceAcc) {
      const outer = offsetRingXZ(ring, 0.22);
      const inner = offsetRingXZ(ring, -0.36);
      const validInner = isSimpleValidRing(inner);
      const corniceRgb: [number, number, number] = [0.9, 0.87, 0.81];

      for (let i = 0; i < n; i++) {
        const a = outer[i];
        const b = outer[(i + 1) % n];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        // Outer parapet wall
        pushWallQuad(corniceAcc, a[0], a[1], b[0], b[1], eaveY - 0.05, eaveY + parapetH, 0, len / 3, 0, 1, corniceRgb, false);
        if (validInner) {
          const ia = inner[i];
          const ib = inner[(i + 1) % n];
          // Inner parapet wall (facing inward)
          pushWallQuad(corniceAcc, ib[0], ib[1], ia[0], ia[1], eaveY + 0.08, eaveY + parapetH, 0, len / 3, 0, 1, corniceRgb, false);
          // Top parapet coping cap
          pushTriangle(
            corniceAcc,
            [a[0], eaveY + parapetH, a[1]],
            [b[0], eaveY + parapetH, b[1]],
            [ib[0], eaveY + parapetH, ib[1]],
            [0, 0], [1, 0], [1, 1],
            corniceRgb, false,
          );
          pushTriangle(
            corniceAcc,
            [a[0], eaveY + parapetH, a[1]],
            [ib[0], eaveY + parapetH, ib[1]],
            [ia[0], eaveY + parapetH, ia[1]],
            [0, 0], [1, 1], [0, 1],
            corniceRgb, false,
          );
        }
      }
    }
    return parapetH;
  }

  // Subtle overhanging eave ring for pitched roofs
  const overhang = detailed ? 0.36 : 0.15;
  const eaveRingCandidate = offsetRingXZ(ring, overhang);
  const eaveRing = isSimpleValidRing(eaveRingCandidate) ? eaveRingCandidate : ring;

  // Cornice fascia lip at eaveY for LOD0 architectural crispness
  if (detailed && corniceAcc) {
    const cRgb: [number, number, number] = [0.9, 0.87, 0.81];
    for (let i = 0; i < n; i++) {
      const a = eaveRing[i];
      const b = eaveRing[(i + 1) % n];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      pushWallQuad(corniceAcc, a[0], a[1], b[0], b[1], eaveY - 0.22, eaveY + 0.04, 0, len / 3, 0, 1, cRgb, false);
    }
  }

  // Case 1: Clean 4-vertex rectangular/quad building -> true 4-slope hipped roof with central ridge
  if (n === 4) {
    const [p0, p1, p2, p3] = eaveRing;
    const d01 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const d12 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const d23 = Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
    const d30 = Math.hypot(p0[0] - p3[0], p0[1] - p3[1]);

    const avg02 = (d01 + d23) * 0.5;
    const avg13 = (d12 + d30) * 0.5;

    // Order quad so (a,b) and (c,d) are the two longer eave sides
    let a = p0, b = p1, c = p2, d = p3;
    let longLen = avg02;
    let shortLen = avg13;
    if (avg13 > avg02) {
      a = p1; b = p2; c = p3; d = p0;
      longLen = avg13;
      shortLen = avg02;
    }

    const roofH = Math.max(1.4, Math.min(3.5, shortLen * 0.24));
    const midAD: [number, number] = [(a[0] + d[0]) * 0.5, (a[1] + d[1]) * 0.5];
    const midBC: [number, number] = [(b[0] + c[0]) * 0.5, (b[1] + c[1]) * 0.5];

    const ax = midBC[0] - midAD[0];
    const az = midBC[1] - midAD[1];
    const axisLen = Math.hypot(ax, az) || 1;
    const insetFrac = Math.min(0.42, (shortLen * 0.44) / axisLen);

    const r1: [number, number, number] = [
      midAD[0] + ax * insetFrac,
      eaveY + roofH,
      midAD[1] + az * insetFrac,
    ];
    const r2: [number, number, number] = [
      midBC[0] - ax * insetFrac,
      eaveY + roofH,
      midBC[1] - az * insetFrac,
    ];

    const pa: [number, number, number] = [a[0], eaveY, a[1]];
    const pb: [number, number, number] = [b[0], eaveY, b[1]];
    const pc: [number, number, number] = [c[0], eaveY, c[1]];
    const pd: [number, number, number] = [d[0], eaveY, d[1]];

    const uvLong = longLen / 3.5;
    const uvShort = shortLen / 3.5;
    const slopeRun = Math.hypot(shortLen * 0.5, roofH) / 3.5;

    // Main slope 1: a -> b -> r2 -> r1
    pushTriangle(acc, pa, pb, r2, [0, 0], [uvLong, 0], [uvLong * (1 - insetFrac), slopeRun], rgb, withColor);
    pushTriangle(acc, pa, r2, r1, [0, 0], [uvLong * (1 - insetFrac), slopeRun], [uvLong * insetFrac, slopeRun], rgb, withColor);
    // Hip end 1: b -> c -> r2
    pushTriangle(acc, pb, pc, r2, [0, 0], [uvShort, 0], [uvShort * 0.5, slopeRun], rgb, withColor);
    // Main slope 2: c -> d -> r1 -> r2
    pushTriangle(acc, pc, pd, r1, [0, 0], [uvLong, 0], [uvLong * (1 - insetFrac), slopeRun], rgb, withColor);
    pushTriangle(acc, pc, r1, r2, [0, 0], [uvLong * (1 - insetFrac), slopeRun], [uvLong * insetFrac, slopeRun], rgb, withColor);
    // Hip end 2: d -> a -> r1
    pushTriangle(acc, pd, pa, r1, [0, 0], [uvShort, 0], [uvShort * 0.5, slopeRun], rgb, withColor);

    // Subtle dark soffit underside so overhanging eaves look solid from street level
    if (detailed) {
      pushFlatCap(acc, eaveRing, eaveY - 0.02, [0.35, 0.32, 0.29], withColor, 0.2, true);
    }
    return roofH;
  }

  // Case 2: Complex multi-wing polygons (L/U-shaped schools, civic buildings, İçəri Bazar)
  // Attempt a safe inward-beveled mansard hip; fall back cleanly to gentle cap if concave/narrow
  const insetDist = Math.min(2.4, Math.max(1.1, Math.sqrt(Math.abs(ring.length)) * 0.5));
  const innerRing = offsetRingXZ(eaveRing, -insetDist);
  const roofH = 1.95;

  if (isSimpleValidRing(innerRing)) {
    const slopeUv = Math.hypot(insetDist, roofH) / 3.2;
    for (let i = 0; i < n; i++) {
      const a = eaveRing[i];
      const b = eaveRing[(i + 1) % n];
      const ia = innerRing[i];
      const ib = innerRing[(i + 1) % n];
      const edgeU = Math.hypot(b[0] - a[0], b[1] - a[1]) / 3.2;

      pushTriangle(
        acc,
        [a[0], eaveY, a[1]],
        [b[0], eaveY, b[1]],
        [ib[0], eaveY + roofH, ib[1]],
        [0, 0], [edgeU, 0], [edgeU, slopeUv],
        rgb, withColor,
      );
      pushTriangle(
        acc,
        [a[0], eaveY, a[1]],
        [ib[0], eaveY + roofH, ib[1]],
        [ia[0], eaveY + roofH, ia[1]],
        [0, 0], [edgeU, slopeUv], [0, slopeUv],
        rgb, withColor,
      );
    }
    pushFlatCap(acc, innerRing, eaveY + roofH, rgb, withColor, 0.25);
    return roofH;
  }

  // Fallback for ultra-thin irregular polygons: solid pitched cap with subtle raised rim
  pushFlatCap(acc, eaveRing, eaveY + 0.35, rgb, withColor, 0.25);
  for (let i = 0; i < n; i++) {
    const a = eaveRing[i];
    const b = eaveRing[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    pushWallQuad(acc, a[0], a[1], b[0], b[1], eaveY, eaveY + 0.35, 0, len / 3, 0, 0.3, rgb, withColor);
  }
  return 0.35;
}

/**
 * Extrude all 74 real OSM building footprints onto Copernicus DEM GLO-30 terrain with
 * zero-gap cut-stone plinths, pitched/hipped/flat roofs, 3-tier chunked LODs, and
 * a transparent height-source audit overlay.
 */
export function buildBuildings(
  meta: WorldMeta,
  buildings: BuildingFeature[],
  heightField: HeightField,
  chunks: TerrainChunk[],
): BuildingSystem {
  const palette = createBuildingMaterials();
  const half = meta.terrain.halfSizeM;
  const chunkSize = meta.projection.chunkSizeM;
  const cps = meta.projection.chunksPerSide;
  const chunkMap = new Map(chunks.map((c) => [c.key, c]));

  const getChunkKey = (x: number, z: number): string => {
    const cx = Math.max(0, Math.min(cps - 1, Math.floor((x + half) / chunkSize)));
    const cz = Math.max(0, Math.min(cps - 1, Math.floor((z + half) / chunkSize)));
    return `${cx}_${cz}`;
  };

  // Partition buildings into the 16 chunks
  const byChunk = new Map<string, BuildingFeature[]>();
  for (const b of buildings) {
    const key = getChunkKey(b.cx, b.cz);
    const list = byChunk.get(key) ?? [];
    list.push(b);
    byChunk.set(key, list);
  }

  const chunkLods: BuildingChunkLOD[] = [];
  const buildingInfos: BuiltBuildingInfo[] = [];

  // Transparent height-audit overlay meshes (gold = from OSM building:levels, coral = default 2-level estimate)
  const auditKnownAcc = makeAccum();
  const auditEstAcc = makeAccum();

  for (const [chunkKey, chunkBuildings] of byChunk.entries()) {
    const chunk = chunkMap.get(chunkKey);
    if (!chunk) continue;

    // LOD0 accumulators grouped by PBR material
    const lod0Walls: Record<BuildingStyleKey, MeshAccum> = {
      historic: makeAccum(),
      civic: makeAccum(),
      institutional: makeAccum(),
      commercial: makeAccum(),
      residentialWarm: makeAccum(),
      residentialCream: makeAccum(),
    };
    const lod0Roofs: Record<RoofStyleKey, MeshAccum> = {
      terracotta: makeAccum(),
      burgundy: makeAccum(),
      slate: makeAccum(),
      flat: makeAccum(),
    };
    const lod0Plinth = makeAccum();
    const lod0Cornice = makeAccum();

    // LOD1 (2 draw calls/chunk: merged walls + merged roofs) & LOD2 (1 draw call/chunk)
    const lod1WallAcc = makeAccum();
    const lod1RoofAcc = makeAccum();
    const lod2Acc = makeAccum();

    const lod0Group = new THREE.Group();
    lod0Group.name = `bldgs_lod0_${chunkKey}`;
    const lod1Group = new THREE.Group();
    lod1Group.name = `bldgs_lod1_${chunkKey}`;
    const lod2Group = new THREE.Group();
    lod2Group.name = `bldgs_lod2_${chunkKey}`;

    for (const b of chunkBuildings) {
      const ring = normalizeRingXZ(b.points);
      if (ring.length < 3) continue;

      // Sample Copernicus DEM across all corners + centroid so building NEVER floats on Qax's 5% slope
      let minY = heightField.getY(b.cx, b.cz);
      let maxY = minY;
      for (const [x, z] of ring) {
        const y = heightField.getY(x, z);
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }

      const plinthBotY = minY - 1.3;
      const floorZeroY = maxY + 0.18;
      const eaveY = floorZeroY + b.wallHeightM;

      const { style, roofStyle, isMosque } = classifyBuilding(b);
      const wallRgb = STYLE_HEX[style];
      const roofRgb = ROOF_HEX[roofStyle];
      const plinthRgb: [number, number, number] = [0.42, 0.40, 0.37];

      const targetWallAcc = lod0Walls[style];
      const targetRoofAcc = lod0Roofs[roofStyle];
      const targetAuditAcc = b.heightSource.startsWith('estimated:default')
        ? auditEstAcc
        : auditKnownAcc;

      // Extrude walls + foundation plinth around perimeter
      let perimDist = 0;
      const floorCount = Math.max(1, b.levels);
      const tileWidthM = style === 'institutional' ? 5.6 : 4.2;

      for (let i = 0; i < ring.length; i++) {
        const [x0, z0] = ring[i];
        const [x1, z1] = ring[(i + 1) % ring.length];
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        const u0 = perimDist / tileWidthM;
        const u1 = (perimDist + segLen) / tileWidthM;
        perimDist += segLen;

        // LOD0: cut-stone plinth skirt + full PBR textured walls (V = exact floor count!)
        pushWallQuad(lod0Plinth, x0, z0, x1, z1, plinthBotY, floorZeroY, u0, u1, 0, (floorZeroY - plinthBotY) / 2.2, plinthRgb, false);
        pushWallQuad(targetWallAcc, x0, z0, x1, z1, floorZeroY, eaveY, u0, u1, 0, floorCount, wallRgb, false);

        // LOD1: combined plinth+wall vertex-colored massing
        pushWallQuad(lod1WallAcc, x0, z0, x1, z1, plinthBotY, eaveY, 0, 1, 0, 1, wallRgb, true);

        // LOD2: ultra-light silhouette box
        pushWallQuad(lod2Acc, x0, z0, x1, z1, plinthBotY, eaveY + 1.2, 0, 1, 0, 1, wallRgb, true);

        // Audit overlay (slightly expanded by 0.12 m to avoid z-fighting when toggled on)
        pushWallQuad(targetAuditAcc, x0, z0, x1, z1, floorZeroY, eaveY + 0.15, 0, 1, 0, 1, wallRgb, false);
      }

      // LOD0 & LOD1 roofs + LOD2 flat cap
      const roofH = appendRoof(targetRoofAcc, lod0Cornice, ring, eaveY, roofStyle, roofRgb, false, true);
      appendRoof(lod1RoofAcc, null, ring, eaveY, roofStyle, roofRgb, true, false);
      pushFlatCap(lod2Acc, ring, eaveY + 1.2, roofRgb, true, 0.1);
      pushFlatCap(targetAuditAcc, ring, eaveY + 0.18, wallRgb, false, 0.1);

      let extraPeak = roofH;

      // Authentic modest central dome crowning Cümə Məscidi's exact real OSM footprint
      if (isMosque) {
        const domeGroup = new THREE.Group();
        domeGroup.position.set(b.cx, eaveY + roofH * 0.72, b.cz);

        const drum = new THREE.Mesh(new THREE.CylinderGeometry(4.3, 4.5, 1.3, 8), palette.cornice);
        drum.position.y = 0.65;
        drum.castShadow = true;
        drum.receiveShadow = true;
        domeGroup.add(drum);

        const dome = new THREE.Mesh(
          new THREE.SphereGeometry(4.2, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
          palette.dome,
        );
        dome.position.y = 1.2;
        dome.castShadow = true;
        domeGroup.add(dome);

        const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.12, 1.8, 8), palette.cornice);
        spire.position.y = 6.1;
        domeGroup.add(spire);

        lod0Group.add(domeGroup);
        extraPeak = roofH * 0.72 + 6.8;
      }

      // Expand chunk bounding box vertically so tall buildings never prematurely frustum-cull
      const topY = eaveY + extraPeak + 2;
      if (topY > chunk.bounds.max.y) chunk.bounds.max.y = topY;

      buildingInfos.push({
        feature: b,
        groundMinElevM: minY + meta.projection.baseElevationM,
        groundMaxElevM: maxY + meta.projection.baseElevationM,
        floorZeroY,
        eaveY,
        roofPeakY: eaveY + extraPeak,
        roofHeightM: Number(extraPeak.toFixed(2)),
        totalHeightM: Number((b.wallHeightM + extraPeak).toFixed(2)),
        style,
        roofStyle,
      });
    }

    // Finalize LOD0 meshes
    for (const sKey of Object.keys(lod0Walls) as BuildingStyleKey[]) {
      const m = accumToMesh(lod0Walls[sKey], palette.walls[sKey], `b_w_${sKey}_${chunkKey}`, true, true);
      if (m) lod0Group.add(m);
    }
    for (const rKey of Object.keys(lod0Roofs) as RoofStyleKey[]) {
      const m = accumToMesh(lod0Roofs[rKey], palette.roofs[rKey], `b_r_${rKey}_${chunkKey}`, true, true);
      if (m) lod0Group.add(m);
    }
    const plinthMesh = accumToMesh(lod0Plinth, palette.plinth, `b_plinth_${chunkKey}`, true, true);
    if (plinthMesh) lod0Group.add(plinthMesh);
    const corniceMesh = accumToMesh(lod0Cornice, palette.cornice, `b_cornice_${chunkKey}`, false, true);
    if (corniceMesh) lod0Group.add(corniceMesh);

    // Finalize LOD1 meshes (2 draw calls max per chunk)
    const lod1W = accumToMesh(lod1WallAcc, palette.lod1Wall, `b_l1w_${chunkKey}`, false, true, true);
    if (lod1W) lod1Group.add(lod1W);
    const lod1R = accumToMesh(lod1RoofAcc, palette.lod1Roof, `b_l1r_${chunkKey}`, false, true, true);
    if (lod1R) lod1Group.add(lod1R);

    // Finalize LOD2 mesh (1 draw call per chunk)
    const lod2M = accumToMesh(lod2Acc, palette.lod2Proxy, `b_l2_${chunkKey}`, false, false, true);
    if (lod2M) lod2Group.add(lod2M);

    lod1Group.visible = false;
    lod2Group.visible = false;

    chunk.group.add(lod0Group, lod1Group, lod2Group);
    chunkLods.push({
      chunkKey,
      centerX: chunk.centerX,
      centerZ: chunk.centerZ,
      lod0: lod0Group,
      lod1: lod1Group,
      lod2: lod2Group,
      currentTier: 0,
    });
  }

  // Build Height Audit Overlay (hidden by default; toggled via HUD button)
  const heightAuditGroup = new THREE.Group();
  heightAuditGroup.name = 'height_audit_overlay';
  heightAuditGroup.visible = false;

  const knownAuditMat = palette.highlightKnown.clone();
  knownAuditMat.transparent = true;
  knownAuditMat.opacity = 0.72;
  knownAuditMat.polygonOffset = true;
  knownAuditMat.polygonOffsetFactor = -2;

  const estAuditMat = palette.highlightEstimated.clone();
  estAuditMat.transparent = true;
  estAuditMat.opacity = 0.85;
  estAuditMat.polygonOffset = true;
  estAuditMat.polygonOffsetFactor = -2;

  const mKnown = accumToMesh(auditKnownAcc, knownAuditMat, 'audit_osm_levels', false, false);
  if (mKnown) heightAuditGroup.add(mKnown);
  const mEst = accumToMesh(auditEstAcc, estAuditMat, 'audit_default_est', false, false);
  if (mEst) heightAuditGroup.add(mEst);

  const updateLOD = (cameraX: number, cameraZ: number) => {
    let lod0 = 0;
    let lod1 = 0;
    let lod2 = 0;
    for (const c of chunkLods) {
      const dist = Math.hypot(c.centerX - cameraX, c.centerZ - cameraZ);
      // Distance from chunk center (chunk half-diagonal ~176 m)
      const tier: 0 | 1 | 2 = dist < 290 ? 0 : dist < 520 ? 1 : 2;
      if (tier !== c.currentTier) {
        c.lod0.visible = tier === 0;
        c.lod1.visible = tier === 1;
        c.lod2.visible = tier === 2;
        c.currentTier = tier;
      }
      if (tier === 0) lod0++;
      else if (tier === 1) lod1++;
      else lod2++;
    }
    return { lod0, lod1, lod2 };
  };

  return {
    palette,
    chunkLods,
    buildingInfos,
    heightAuditGroup,
    updateLOD,
  };
}
