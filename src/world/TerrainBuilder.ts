import * as THREE from 'three';
import type { AreaData, BuildingFeature, RoadFeature, WorldMeta } from '../types/world';
import { HeightField } from './HeightField';

export interface TerrainChunk {
  cx: number;
  cz: number;
  key: string;
  centerX: number;
  centerZ: number;
  group: THREE.Group;
  bounds: THREE.Box3;
}

/**
 * Generate a 1024x1024 ground albedo map for the playable 1x1 km city center
 * directly from real OSM parks, stadium, tennis court, grass, roads shoulders,
 * and subtle elevation/slope shading (zero z-fighting, 1 draw call per chunk).
 */
export function createGroundMapTexture(
  meta: WorldMeta,
  heightField: HeightField,
  areas: AreaData,
  roads: RoadFeature[],
): THREE.CanvasTexture {
  const size = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = meta.terrain.halfSizeM;

  const toPx = (x: number, z: number): [number, number] => [
    ((x + half) / (2 * half)) * size,
    ((z + half) / (2 * half)) * size,
  ];

  // 1. Base Caucasus foothill urban ground (richer 0.5m/px organic meadow & courtyard variation)
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const minE = meta.terrain.minElevM;
  const maxE = meta.terrain.maxElevM;
  const spanE = Math.max(1, maxE - minE);

  for (let py = 0; py < size; py++) {
    const z = -half + (py / (size - 1)) * 2 * half;
    for (let px = 0; px < size; px++) {
      const x = -half + (px / (size - 1)) * 2 * half;
      const elev = heightField.getElevationM(x, z);
      const t = (elev - minE) / spanE;

      // Multi-scale deterministic organic variation + subtle micro-hash grain for crisp close-ups
      const n1 = Math.sin(x * 0.045) * Math.cos(z * 0.042);
      const n2 = Math.sin(x * 0.16 + z * 0.12) * 0.55;
      const n3 = Math.cos(x * 0.55 - z * 0.48) * 0.35;
      const hash = (((px * 374761393 + py * 668265263) ^ (px * 1274126177)) >>> 24) / 255 - 0.5;
      const noise = (n1 + n2 + n3) * 0.5;

      const r = 122 - t * 14 + noise * 11 + hash * 14;
      const g = 139 - t * 6 + noise * 13 + hash * 16;
      const b = 101 - t * 12 + noise * 8 + hash * 10;

      const idx = (py * size + px) * 4;
      data[idx] = Math.max(0, Math.min(255, r));
      data[idx + 1] = Math.max(0, Math.min(255, g));
      data[idx + 2] = Math.max(0, Math.min(255, b));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // 2. Soft urban verge / gravel shoulder under road network
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const r of roads) {
    if (r.points.length < 2) continue;
    const isMajor = r.highway === 'primary' || r.highway === 'secondary' || r.highway === 'tertiary';
    const pxWidth = ((r.width + (isMajor ? 7.0 : 3.4)) / (2 * half)) * size;
    ctx.strokeStyle = isMajor ? 'rgba(156, 150, 136, 0.58)' : 'rgba(146, 143, 128, 0.38)';
    ctx.lineWidth = Math.max(3, pxWidth);
    ctx.beginPath();
    r.points.forEach(([x, z], i) => {
      const [u, v] = toPx(x, z);
      if (i === 0) ctx.moveTo(u, v);
      else ctx.lineTo(u, v);
    });
    ctx.stroke();
  }
  ctx.restore();

  // 3. Real OSM parks, grass lawns, Stadion Qax, and Tennis pitch
  for (const park of areas.parks) {
    if (park.points.length < 3) continue;
    ctx.save();
    ctx.beginPath();
    park.points.forEach(([x, z], i) => {
      const [u, v] = toPx(x, z);
      if (i === 0) ctx.moveTo(u, v);
      else ctx.lineTo(u, v);
    });
    ctx.closePath();

    if (park.kind === 'stadium') {
      ctx.fillStyle = '#a8644a';
      ctx.fill();
      ctx.strokeStyle = '#c8c0b0';
      ctx.lineWidth = 4;
      ctx.stroke();

      const cx = park.points.reduce((s, p) => s + p[0], 0) / park.points.length;
      const cz = park.points.reduce((s, p) => s + p[1], 0) / park.points.length;
      const [pcx, pcz] = toPx(cx, cz);
      let bestAngle = 0;
      let bestLen = 0;
      for (let i = 0; i < park.points.length; i++) {
        const a = park.points[i];
        const b = park.points[(i + 1) % park.points.length];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l > bestLen) {
          bestLen = l;
          bestAngle = Math.atan2(b[1] - a[1], b[0] - a[0]);
        }
      }
      ctx.clip();
      ctx.translate(pcx, pcz);
      ctx.rotate(bestAngle);
      const pw = (96 / (2 * half)) * size;
      const ph = (62 / (2 * half)) * size;
      ctx.fillStyle = '#4e8f48';
      ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
      ctx.fillStyle = 'rgba(255,255,255,0.07)';
      for (let s = -4; s < 4; s += 2) {
        ctx.fillRect((s / 8) * pw, -ph / 2, pw / 8, ph);
      }
      ctx.strokeStyle = 'rgba(245,245,240,0.9)';
      ctx.lineWidth = 2.4;
      ctx.strokeRect(-pw / 2 + 3, -ph / 2 + 3, pw - 6, ph - 6);
      ctx.beginPath();
      ctx.moveTo(0, -ph / 2 + 3);
      ctx.lineTo(0, ph / 2 - 3);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, ph * 0.16, 0, Math.PI * 2);
      ctx.stroke();
    } else if (park.kind === 'pitch') {
      ctx.fillStyle = '#5f7e6c';
      ctx.fill();
      ctx.strokeStyle = '#d8d4c8';
      ctx.lineWidth = 3;
      ctx.stroke();
    } else if (park.kind === 'park') {
      ctx.fillStyle = '#58864c';
      ctx.fill();
      ctx.strokeStyle = '#b9b2a1';
      ctx.lineWidth = 4;
      ctx.stroke();
    } else {
      ctx.fillStyle = '#6c9256';
      ctx.fill();
    }
    ctx.restore();
  }

  // 4. Bayraq Dairəsi roundabout stone plaza
  for (const rb of areas.roundabouts) {
    if (rb.points.length < 3) continue;
    ctx.save();
    ctx.beginPath();
    rb.points.forEach(([x, z], i) => {
      const [u, v] = toPx(x, z);
      if (i === 0) ctx.moveTo(u, v);
      else ctx.lineTo(u, v);
    });
    ctx.closePath();
    ctx.fillStyle = '#5c8c4f';
    ctx.fill();
    ctx.strokeStyle = '#d2c9b8';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Build 16 stitched 250x250 m terrain chunks (4x4 grid) from the 257x257 Copernicus DEM heightfield.
 * Vertex normals are queried from the global continuous heightfield to guarantee ZERO seams across chunks.
 */
export function buildTerrainChunks(
  meta: WorldMeta,
  heightField: HeightField,
  groundMap: THREE.CanvasTexture,
  terrainDetail: THREE.CanvasTexture,
): TerrainChunk[] {
  const chunksPerSide = meta.projection.chunksPerSide; // 4
  const quadsPerChunk = (heightField.gridN - 1) / chunksPerSide; // 64
  const half = meta.terrain.halfSizeM; // 500
  const worldSize = meta.projection.worldSizeM; // 1000
  const chunkSize = meta.projection.chunkSizeM; // 250

  const sharedMat = new THREE.MeshStandardMaterial({
    map: groundMap,
    bumpMap: terrainDetail,
    bumpScale: 0.32,
    roughness: 0.94,
    metalness: 0.01,
  });

  const chunks: TerrainChunk[] = [];
  const normalTmp = new THREE.Vector3();

  for (let cz = 0; cz < chunksPerSide; cz++) {
    for (let cx = 0; cx < chunksPerSide; cx++) {
      const vertsPerSide = quadsPerChunk + 1; // 65
      const vertCount = vertsPerSide * vertsPerSide;
      const positions = new Float32Array(vertCount * 3);
      const normals = new Float32Array(vertCount * 3);
      const uvs = new Float32Array(vertCount * 2);

      const startIx = cx * quadsPerChunk;
      const startIz = cz * quadsPerChunk;

      let minY = Infinity;
      let maxY = -Infinity;

      let p = 0;
      let uIdx = 0;
      for (let lz = 0; lz < vertsPerSide; lz++) {
        const iz = startIz + lz;
        const z = -half + (iz / (heightField.gridN - 1)) * worldSize;
        const vCoord = 1 - iz / (heightField.gridN - 1);
        for (let lx = 0; lx < vertsPerSide; lx++) {
          const ix = startIx + lx;
          const x = -half + (ix / (heightField.gridN - 1)) * worldSize;
          const uCoord = ix / (heightField.gridN - 1);
          const y = heightField.getGridY(ix, iz);

          if (y < minY) minY = y;
          if (y > maxY) maxY = y;

          positions[p] = x;
          positions[p + 1] = y;
          positions[p + 2] = z;

          heightField.getGridNormal(ix, iz, normalTmp);
          normals[p] = normalTmp.x;
          normals[p + 1] = normalTmp.y;
          normals[p + 2] = normalTmp.z;
          p += 3;

          uvs[uIdx] = uCoord;
          uvs[uIdx + 1] = vCoord;
          uIdx += 2;
        }
      }

      const indices = new Uint16Array(quadsPerChunk * quadsPerChunk * 6);
      let idx = 0;
      for (let lz = 0; lz < quadsPerChunk; lz++) {
        for (let lx = 0; lx < quadsPerChunk; lx++) {
          const a = lz * vertsPerSide + lx;
          const b = a + 1;
          const c = (lz + 1) * vertsPerSide + lx;
          const d = c + 1;
          indices[idx++] = a;
          indices[idx++] = c;
          indices[idx++] = b;
          indices[idx++] = b;
          indices[idx++] = c;
          indices[idx++] = d;
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setIndex(new THREE.BufferAttribute(indices, 1));
      geo.computeBoundingSphere();

      const mesh = new THREE.Mesh(geo, sharedMat);
      mesh.receiveShadow = true;
      mesh.name = `terrain_${cx}_${cz}`;

      const group = new THREE.Group();
      group.name = `chunk_${cx}_${cz}`;
      group.add(mesh);

      const minX = -half + cx * chunkSize;
      const minZ = -half + cz * chunkSize;
      const bounds = new THREE.Box3(
        new THREE.Vector3(minX, minY - 2, minZ),
        new THREE.Vector3(minX + chunkSize, maxY + 40, minZ + chunkSize),
      );

      chunks.push({
        cx,
        cz,
        key: `${cx}_${cz}`,
        centerX: minX + chunkSize * 0.5,
        centerZ: minZ + chunkSize * 0.5,
        group,
        bounds,
      });
    }
  }

  return chunks;
}

/**
 * Build the surrounding 4.6 x 4.6 km Greater Caucasus foothills backdrop directly from the same
 * Copernicus DEM GLO-30 tile (real elevation 480 m .. 1172 m). The inner playable 1x1 km cutout
 * is omitted so there is zero z-fighting, and skirt edges tuck smoothly under the playable border.
 */
export function buildCaucasusBackdrop(
  meta: WorldMeta,
  backdropField: HeightField,
  playField: HeightField,
): THREE.Mesh {
  const n = backdropField.gridN; // 129
  const half = backdropField.halfSizeM; // 2300
  const playHalf = meta.terrain.halfSizeM; // 500
  const size = 2 * half;

  const vertCount = n * n;
  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const normalTmp = new THREE.Vector3();

  for (let iz = 0; iz < n; iz++) {
    const z = -half + (iz / (n - 1)) * size;
    for (let ix = 0; ix < n; ix++) {
      const x = -half + (ix / (n - 1)) * size;
      let y = backdropField.getGridY(ix, iz);

      const distOutside = Math.max(Math.abs(x) - playHalf, Math.abs(z) - playHalf);
      if (distOutside <= 0) {
        const cx = Math.max(-playHalf, Math.min(playHalf, x));
        const cz = Math.max(-playHalf, Math.min(playHalf, z));
        y = playField.getY(cx, cz) - 3.5;
      } else if (distOutside < 130) {
        const cx = Math.max(-playHalf, Math.min(playHalf, x));
        const cz = Math.max(-playHalf, Math.min(playHalf, z));
        const borderY = playField.getY(cx, cz) - 1.2;
        const t = distOutside / 130;
        const blend = t * t * (3 - 2 * t);
        y = borderY * (1 - blend) + y * blend;
      }

      const idx = (iz * n + ix) * 3;
      positions[idx] = x;
      positions[idx + 1] = y;
      positions[idx + 2] = z;

      const absElev = y + meta.projection.baseElevationM;
      backdropField.getGridNormal(ix, iz, normalTmp);
      const slope = 1 - normalTmp.y;

      let r = 0.44;
      let g = 0.52;
      let b = 0.36;
      if (absElev > 640) {
        const ft = Math.min(1, (absElev - 640) / 280);
        r = 0.42 - ft * 0.17;
        g = 0.50 - ft * 0.15;
        b = 0.35 - ft * 0.10;
      }
      if (absElev > 920 || slope > 0.24) {
        const rt = Math.min(1, Math.max((absElev - 920) / 240, (slope - 0.22) * 3.0));
        r = r * (1 - rt) + 0.47 * rt;
        g = g * (1 - rt) + 0.46 * rt;
        b = b * (1 - rt) + 0.43 * rt;
      }
      colors[idx] = r;
      colors[idx + 1] = g;
      colors[idx + 2] = b;
    }
  }

  const indexList: number[] = [];
  const innerCut = playHalf - 42;
  for (let iz = 0; iz < n - 1; iz++) {
    const z0 = -half + (iz / (n - 1)) * size;
    const z1 = -half + ((iz + 1) / (n - 1)) * size;
    for (let ix = 0; ix < n - 1; ix++) {
      const x0 = -half + (ix / (n - 1)) * size;
      const x1 = -half + ((ix + 1) / (n - 1)) * size;
      if (
        Math.abs(x0) < innerCut &&
        Math.abs(x1) < innerCut &&
        Math.abs(z0) < innerCut &&
        Math.abs(z1) < innerCut
      ) {
        continue;
      }
      const a = iz * n + ix;
      const b = a + 1;
      const c = (iz + 1) * n + ix;
      const d = c + 1;
      indexList.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indexList);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.0,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'caucasus_backdrop';
  mesh.receiveShadow = false;
  return mesh;
}

/**
 * Render all 74 OSM building footprint preview pads merged into just 3 draw calls total
 * (1 merged fill mesh + 2 merged LineSegments for known-level vs estimated buildings).
 */
export function buildMilestone1FootprintPads(
  buildings: BuildingFeature[],
  heightField: HeightField,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'm1_footprint_pads';

  const knownLinePos: number[] = [];
  const estLinePos: number[] = [];
  const padTriPos: number[] = [];

  for (const b of buildings) {
    if (b.points.length < 3) continue;
    const targetLines = b.heightSource.startsWith('estimated:default') ? estLinePos : knownLinePos;
    const n = b.points.length;
    for (let i = 0; i < n; i++) {
      const [x0, z0] = b.points[i];
      const [x1, z1] = b.points[(i + 1) % n];
      targetLines.push(
        x0,
        heightField.getY(x0, z0) + 0.18,
        z0,
        x1,
        heightField.getY(x1, z1) + 0.18,
        z1,
      );
    }

    const shapePts = b.points.map(([x, z]) => new THREE.Vector2(x, -z));
    const tris = THREE.ShapeUtils.triangulateShape(shapePts, []);
    for (const [ia, ib, ic] of tris) {
      for (const vi of [ia, ib, ic]) {
        const [x, z] = b.points[vi];
        padTriPos.push(x, heightField.getY(x, z) + 0.12, z);
      }
    }
  }

  if (padTriPos.length > 0) {
    const padGeo = new THREE.BufferGeometry();
    padGeo.setAttribute('position', new THREE.Float32BufferAttribute(padTriPos, 3));
    padGeo.computeVertexNormals();
    const fillMat = new THREE.MeshBasicMaterial({
      color: '#dfd5c2',
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1.5,
    });
    group.add(new THREE.Mesh(padGeo, fillMat));
  }

  if (knownLinePos.length > 0) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(knownLinePos, 3));
    group.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#e2bd72', transparent: true, opacity: 0.85 })));
  }

  if (estLinePos.length > 0) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(estLinePos, 3));
    group.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#e27d60', transparent: true, opacity: 0.92 })));
  }

  return group;
}
