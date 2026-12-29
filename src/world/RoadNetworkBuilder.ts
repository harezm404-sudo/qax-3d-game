import * as THREE from 'three';
import type { AreaData, RoadFeature, WorldMeta } from '../types/world';
import { HeightField } from './HeightField';
import type { WorldMaterialSet } from './ProceduralTextures';
import type { TerrainChunk } from './TerrainBuilder';

interface RibbonAccumulator {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
}

function createAccum(): RibbonAccumulator {
  return { positions: [], normals: [], uvs: [], indices: [] };
}

function accumToMesh(acc: RibbonAccumulator, material: THREE.Material, name: string): THREE.Mesh | null {
  if (acc.indices.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uvs, 2));
  geo.setIndex(acc.indices);
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true;
  mesh.name = name;
  return mesh;
}

function resamplePolyline(pts: [number, number][], maxStep = 3.5): [number, number][] {
  if (pts.length < 2) return pts;
  const out: [number, number][] = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[i + 1];
    const d = Math.hypot(x1 - x0, z1 - z0);
    if (d < 0.05) continue;
    const steps = Math.max(1, Math.ceil(d / maxStep));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      out.push([x0 + (x1 - x0) * t, z0 + (z1 - z0) * t]);
    }
  }
  return out;
}

/**
 * Append a terrain-hugging flat ribbon along a polyline with smooth mitered normals
 * and optional lateral offset (used for both carriageways and flanking sidewalks).
 */
function appendRibbon(
  acc: RibbonAccumulator,
  pts: [number, number][],
  halfWidth: number,
  lateralOffset: number,
  yOffset: number,
  uvRepeatLengthM: number,
  heightField: HeightField,
): void {
  if (pts.length < 2) return;
  const baseIndex = acc.positions.length / 3;
  const nTmp = new THREE.Vector3();
  let accumDist = 0;

  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i];
    if (i > 0) {
      accumDist += Math.hypot(x - pts[i - 1][0], z - pts[i - 1][1]);
    }

    // Smooth tangent across joints
    let tx = 0;
    let tz = 0;
    if (i > 0) {
      const dx = x - pts[i - 1][0];
      const dz = z - pts[i - 1][1];
      const l = Math.hypot(dx, dz) || 1;
      tx += dx / l;
      tz += dz / l;
    }
    if (i < pts.length - 1) {
      const dx = pts[i + 1][0] - x;
      const dz = pts[i + 1][1] - z;
      const l = Math.hypot(dx, dz) || 1;
      tx += dx / l;
      tz += dz / l;
    }
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;

    // Right-hand perpendicular in XZ plane
    const rx = -tz;
    const rz = tx;

    const leftOff = lateralOffset - halfWidth;
    const rightOff = lateralOffset + halfWidth;

    const lx = x + rx * leftOff;
    const lz = z + rz * leftOff;
    const rxp = x + rx * rightOff;
    const rzp = z + rz * rightOff;

    // Sample terrain at center and edges, biasing gently upward so hillslope never pokes through road
    const yc = heightField.getY(x, z);
    const yl = Math.max(heightField.getY(lx, lz), yc - 0.15) + yOffset;
    const yr = Math.max(heightField.getY(rxp, rzp), yc - 0.15) + yOffset;

    heightField.getNormal(lx, lz, nTmp);
    acc.positions.push(lx, yl, lz);
    acc.normals.push(nTmp.x, nTmp.y, nTmp.z);
    acc.uvs.push(0, accumDist / uvRepeatLengthM);

    heightField.getNormal(rxp, rzp, nTmp);
    acc.positions.push(rxp, yr, rzp);
    acc.normals.push(nTmp.x, nTmp.y, nTmp.z);
    acc.uvs.push(1, accumDist / uvRepeatLengthM);

    if (i < pts.length - 1) {
      const row = baseIndex + i * 2;
      acc.indices.push(row, row + 2, row + 1);
      acc.indices.push(row + 1, row + 2, row + 3);
    }
  }
}

type RoadBucketKey =
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'residential'
  | 'living'
  | 'cobble'
  | 'footway'
  | 'sidewalk';

function classifyRoad(highway: string): {
  bucket: RoadBucketKey;
  yOffset: number;
  uvLen: number;
  hasSidewalk: boolean;
  sidewalkWidth: number;
} {
  switch (highway) {
    case 'primary':
    case 'primary_link':
      return { bucket: 'primary', yOffset: 0.25, uvLen: 10, hasSidewalk: true, sidewalkWidth: 1.8 };
    case 'secondary':
    case 'secondary_link':
      return { bucket: 'secondary', yOffset: 0.22, uvLen: 9, hasSidewalk: true, sidewalkWidth: 1.6 };
    case 'tertiary':
    case 'tertiary_link':
      return { bucket: 'tertiary', yOffset: 0.19, uvLen: 8, hasSidewalk: true, sidewalkWidth: 1.4 };
    case 'pedestrian':
      return { bucket: 'cobble', yOffset: 0.20, uvLen: 5.5, hasSidewalk: false, sidewalkWidth: 0 };
    case 'residential':
    case 'unclassified':
      return { bucket: 'residential', yOffset: 0.16, uvLen: 7, hasSidewalk: false, sidewalkWidth: 0 };
    case 'living_street':
    case 'service':
      return { bucket: 'living', yOffset: 0.13, uvLen: 6, hasSidewalk: false, sidewalkWidth: 0 };
    default:
      return { bucket: 'footway', yOffset: 0.10, uvLen: 4, hasSidewalk: false, sidewalkWidth: 0 };
  }
}

/**
 * Build all 202 real OSM road segments draped smoothly over the Copernicus DEM,
 * partitioned into the 16 terrain chunks for clean chunk-level frustum culling and minimal draw calls.
 */
export function buildRoadNetwork(
  meta: WorldMeta,
  roads: RoadFeature[],
  areas: AreaData,
  heightField: HeightField,
  materials: WorldMaterialSet,
  chunks: TerrainChunk[],
): { flagMesh: THREE.Mesh | null } {
  const half = meta.terrain.halfSizeM;
  const chunkSize = meta.projection.chunkSizeM;
  const cps = meta.projection.chunksPerSide;

  const chunkMap = new Map<string, TerrainChunk>();
  const buckets = new Map<string, Record<RoadBucketKey, RibbonAccumulator>>();

  for (const ch of chunks) {
    chunkMap.set(ch.key, ch);
    buckets.set(ch.key, {
      primary: createAccum(),
      secondary: createAccum(),
      tertiary: createAccum(),
      residential: createAccum(),
      living: createAccum(),
      cobble: createAccum(),
      footway: createAccum(),
      sidewalk: createAccum(),
    });
  }

  const getChunkKey = (x: number, z: number): string => {
    const cx = Math.max(0, Math.min(cps - 1, Math.floor((x + half) / chunkSize)));
    const cz = Math.max(0, Math.min(cps - 1, Math.floor((z + half) / chunkSize)));
    return `${cx}_${cz}`;
  };

  for (const road of roads) {
    if (road.points.length < 2) continue;
    const dense = resamplePolyline(road.points, 3.5);
    if (dense.length < 2) continue;

    const cfg = classifyRoad(road.highway);
    const halfW = road.width * 0.5;

    // Split resampled polyline across chunk boundaries so each chunk culls cleanly
    let segStart = 0;
    let curKey = getChunkKey(dense[0][0], dense[0][1]);

    for (let i = 1; i < dense.length; i++) {
      const mx = (dense[i - 1][0] + dense[i][0]) * 0.5;
      const mz = (dense[i - 1][1] + dense[i][1]) * 0.5;
      const key = getChunkKey(mx, mz);
      const isLast = i === dense.length - 1;

      if (key !== curKey || isLast) {
        const endIdx = key !== curKey ? i : i + 1;
        const slice = dense.slice(segStart, endIdx);
        const rec = buckets.get(curKey)!;
        appendRibbon(rec[cfg.bucket], slice, halfW, 0, cfg.yOffset, cfg.uvLen, heightField);

        if (cfg.hasSidewalk && road.junction !== 'roundabout') {
          const swHalf = cfg.sidewalkWidth * 0.5;
          const swOff = halfW + swHalf + 0.05;
          appendRibbon(rec.sidewalk, slice, swHalf, -swOff, cfg.yOffset + 0.07, 3.2, heightField);
          appendRibbon(rec.sidewalk, slice, swHalf, swOff, cfg.yOffset + 0.07, 3.2, heightField);
        }

        if (key !== curKey && isLast) {
          const lastSlice = dense.slice(i - 1, i + 1);
          const rec2 = buckets.get(key)!;
          appendRibbon(rec2[cfg.bucket], lastSlice, halfW, 0, cfg.yOffset, cfg.uvLen, heightField);
        }

        segStart = i - 1;
        curKey = key;
      }
    }
  }

  const matLookup: Record<RoadBucketKey, THREE.Material> = {
    primary: materials.primaryRoad,
    secondary: materials.secondaryRoad,
    tertiary: materials.tertiaryRoad,
    residential: materials.residentialRoad,
    living: materials.livingRoad,
    cobble: materials.cobbleRoad,
    footway: materials.footwayRoad,
    sidewalk: materials.sidewalk,
  };

  for (const [key, rec] of buckets.entries()) {
    const ch = chunkMap.get(key)!;
    for (const bKey of Object.keys(rec) as RoadBucketKey[]) {
      const mesh = accumToMesh(rec[bKey], matLookup[bKey], `roads_${bKey}_${key}`);
      if (mesh) ch.group.add(mesh);
    }
  }

  // Real OSM landmark: Bayraq Dairəsi roundabout stone plinth & Azerbaijan flag
  let flagMesh: THREE.Mesh | null = null;
  const bayraq = areas.roundabouts.find((r) => r.name === 'Bayraq Dairəsi');
  if (bayraq && bayraq.points.length >= 3) {
    const cx = bayraq.points.reduce((s, p) => s + p[0], 0) / bayraq.points.length;
    const cz = bayraq.points.reduce((s, p) => s + p[1], 0) / bayraq.points.length;
    const cy = heightField.getY(cx, cz);
    const ch = chunkMap.get(getChunkKey(cx, cz))!;

    const group = new THREE.Group();
    group.position.set(cx, cy, cz);

    // Stone pedestal base
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(2.4, 3.2, 1.3, 16),
      materials.curb,
    );
    base.position.y = 0.65;
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    // Tall metallic flagpole
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.22, 18, 12),
      new THREE.MeshStandardMaterial({ color: '#d8dde2', metalness: 0.72, roughness: 0.28 }),
    );
    pole.position.y = 10.2;
    pole.castShadow = true;
    group.add(pole);

    // Azerbaijan Tricolor Flag CanvasTexture
    const fc = document.createElement('canvas');
    fc.width = 256;
    fc.height = 128;
    const fctx = fc.getContext('2d')!;
    fctx.fillStyle = '#0092bc';
    fctx.fillRect(0, 0, 256, 43);
    fctx.fillStyle = '#e4002b';
    fctx.fillRect(0, 43, 256, 42);
    fctx.fillStyle = '#00af66';
    fctx.fillRect(0, 85, 256, 43);
    // White crescent & star
    fctx.fillStyle = '#ffffff';
    fctx.beginPath();
    fctx.arc(122, 64, 15, 0, Math.PI * 2);
    fctx.fill();
    fctx.fillStyle = '#e4002b';
    fctx.beginPath();
    fctx.arc(126, 64, 12.2, 0, Math.PI * 2);
    fctx.fill();
    fctx.fillStyle = '#ffffff';
    fctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const ang = (i * Math.PI) / 8;
      const rad = i % 2 === 0 ? 7.2 : 3.2;
      const sx = 141 + Math.cos(ang) * rad;
      const sy = 64 + Math.sin(ang) * rad;
      if (i === 0) fctx.moveTo(sx, sy);
      else fctx.lineTo(sx, sy);
    }
    fctx.closePath();
    fctx.fill();

    const flagTex = new THREE.CanvasTexture(fc);
    flagTex.colorSpace = THREE.SRGBColorSpace;
    const flagGeo = new THREE.PlaneGeometry(5.6, 2.8, 12, 4);
    flagGeo.translate(2.8, 0, 0);
    flagMesh = new THREE.Mesh(
      flagGeo,
      new THREE.MeshStandardMaterial({
        map: flagTex,
        side: THREE.DoubleSide,
        roughness: 0.65,
      }),
    );
    flagMesh.position.set(0.12, 17.5, 0);
    flagMesh.castShadow = true;
    group.add(flagMesh);

    ch.group.add(group);
  }

  return { flagMesh };
}
