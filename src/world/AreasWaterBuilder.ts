import * as THREE from 'three';
import type { AreaData, PoiFeature, WorldMeta } from '../types/world';
import { HeightField } from './HeightField';
import type { WorldMaterialSet } from './ProceduralTextures';
import type { TerrainChunk } from './TerrainBuilder';

/**
 * Build real OSM water features (2 park ponds + 14 drainage channels / arx)
 * and crisp toggleable landmark marker beacons for key Qax places.
 */
export function buildWaterAndMarkers(
  meta: WorldMeta,
  areas: AreaData,
  pois: PoiFeature[],
  heightField: HeightField,
  materials: WorldMaterialSet,
  chunks: TerrainChunk[],
  getRoofTopY?: (x: number, z: number) => number | null,
): { markersGroup: THREE.Group; waterMeshes: THREE.Mesh[] } {
  const half = meta.terrain.halfSizeM;
  const chunkSize = meta.projection.chunkSizeM;
  const cps = meta.projection.chunksPerSide;
  const chunkMap = new Map(chunks.map((c) => [c.key, c]));
  const waterMeshes: THREE.Mesh[] = [];

  const getChunk = (x: number, z: number): TerrainChunk => {
    const cx = Math.max(0, Math.min(cps - 1, Math.floor((x + half) / chunkSize)));
    const cz = Math.max(0, Math.min(cps - 1, Math.floor((z + half) / chunkSize)));
    return chunkMap.get(`${cx}_${cz}`)!;
  };

  // 1. Reflective park ponds (natural=water)
  for (const wp of areas.waterPolys) {
    if (wp.points.length < 3) continue;
    const shapePts = wp.points.map(([x, z]) => new THREE.Vector2(x, -z));
    const tris = THREE.ShapeUtils.triangulateShape(shapePts, []);
    if (tris.length === 0) continue;

    const meanY =
      wp.points.reduce((sum, [x, z]) => sum + heightField.getY(x, z), 0) / wp.points.length + 0.14;
    const pos = new Float32Array(tris.length * 9);
    let k = 0;
    for (const [a, b, c] of tris) {
      for (const idx of [a, b, c]) {
        pos[k++] = wp.points[idx][0];
        pos[k++] = meanY;
        pos[k++] = wp.points[idx][1];
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, materials.water);
    mesh.name = `water_poly_${wp.osmId}`;

    const cx = wp.points.reduce((s, p) => s + p[0], 0) / wp.points.length;
    const cz = wp.points.reduce((s, p) => s + p[1], 0) / wp.points.length;
    getChunk(cx, cz).group.add(mesh);
    waterMeshes.push(mesh);
  }

  // 2. Real OSM drains / ditches (arx) rendered as narrow stone-lined water channels
  for (const ww of areas.waterways) {
    if (ww.points.length < 2) continue;
    const hw = ww.width * 0.5;
    const positions: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i < ww.points.length; i++) {
      const [x, z] = ww.points[i];
      const next = ww.points[Math.min(i + 1, ww.points.length - 1)];
      const prev = ww.points[Math.max(i - 1, 0)];
      const dx = next[0] - prev[0];
      const dz = next[1] - prev[1];
      const len = Math.hypot(dx, dz) || 1;
      const rx = -dz / len;
      const rz = dx / len;
      const y = heightField.getY(x, z) + 0.08;
      positions.push(x - rx * hw, y, z - rz * hw);
      positions.push(x + rx * hw, y, z + rz * hw);
      if (i < ww.points.length - 1) {
        const row = i * 2;
        indices.push(row, row + 2, row + 1, row + 1, row + 2, row + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, materials.drainBed);
    mesh.name = `waterway_${ww.osmId}`;
    const mid = ww.points[Math.floor(ww.points.length / 2)];
    getChunk(mid[0], mid[1]).group.add(mesh);
  }

  // 3. Real OSM Landmark Sprite Labels (lifted cleanly above extruded roofs & deduplicated within 38 m)
  const markersGroup = new THREE.Group();
  markersGroup.name = 'landmark_markers';

  const keyLandmarks = pois.filter((p) => p.priority >= 3);
  const placed: { name: string; x: number; z: number }[] = [];
  const stemPositions: number[] = [];

  for (const poi of keyLandmarks) {
    if (placed.some((p) => p.name === poi.name || Math.hypot(p.x - poi.x, p.z - poi.z) < 38)) {
      continue;
    }
    placed.push({ name: poi.name, x: poi.x, z: poi.z });

    const sprite = createLabelSprite(poi.name, poi.category);
    const groundY = heightField.getY(poi.x, poi.z);
    const roofTopY = getRoofTopY?.(poi.x, poi.z);
    const anchorY = roofTopY !== null && roofTopY !== undefined ? roofTopY + 0.5 : groundY + 0.2;
    const labelY = Math.max(groundY + 12.5, anchorY + 7.2);

    sprite.position.set(poi.x, labelY + 1.8, poi.z);
    markersGroup.add(sprite);

    stemPositions.push(poi.x, anchorY, poi.z, poi.x, labelY, poi.z);
  }

  if (stemPositions.length > 0) {
    const stemGeo = new THREE.BufferGeometry();
    stemGeo.setAttribute('position', new THREE.Float32BufferAttribute(stemPositions, 3));
    markersGroup.add(
      new THREE.LineSegments(
        stemGeo,
        new THREE.LineBasicMaterial({ color: '#e6decb', transparent: true, opacity: 0.48 }),
      ),
    );
  }

  return { markersGroup, waterMeshes };
}

function createLabelSprite(text: string, category: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;

  const accent = category.startsWith('historic')
    ? '#c86d44'
    : category.startsWith('leisure')
      ? '#4a8b64'
      : '#c29b52';

  ctx.font = '600 28px system-ui, -apple-system, sans-serif';
  const metrics = ctx.measureText(text);
  const boxW = Math.min(490, Math.max(150, metrics.width + 52));
  const boxX = (512 - boxW) / 2;

  ctx.fillStyle = 'rgba(22, 26, 24, 0.84)';
  ctx.beginPath();
  ctx.roundRect(boxX, 16, boxW, 60, 14);
  ctx.fill();

  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(boxX + 20, 46, 6, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f5f2eb';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, boxX + 36, 47, boxW - 48);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(18, 3.4, 1);
  return sprite;
}
