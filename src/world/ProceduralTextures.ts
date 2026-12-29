import * as THREE from 'three';

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function configureRepeat(tex: THREE.CanvasTexture, rx: number, ry: number, srgb = true): THREE.CanvasTexture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.anisotropy = 8;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface WorldMaterialSet {
  primaryRoad: THREE.MeshStandardMaterial;
  secondaryRoad: THREE.MeshStandardMaterial;
  tertiaryRoad: THREE.MeshStandardMaterial;
  residentialRoad: THREE.MeshStandardMaterial;
  livingRoad: THREE.MeshStandardMaterial;
  cobbleRoad: THREE.MeshStandardMaterial; // İçəri Bazar historic stone street
  footwayRoad: THREE.MeshStandardMaterial;
  sidewalk: THREE.MeshStandardMaterial;
  curb: THREE.MeshStandardMaterial;
  drainBed: THREE.MeshStandardMaterial;
  water: THREE.MeshStandardMaterial;
  terrainDetail: THREE.CanvasTexture;
}

/** Generate asphalt texture with aggregate grain, wheel tracks, and optional center lane marking. */
function createAsphaltTexture(
  baseHex: string,
  grainDelta: number,
  marking: 'double-yellow' | 'dashed-white' | 'subtle-white' | 'none',
  seed: number,
): THREE.CanvasTexture {
  const size = 256;
  const [c, ctx] = makeCanvas(size);
  const rand = seededRand(seed);

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Subtle asphalt aggregate speckles
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rand() - 0.5) * grainDelta;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);

  // Subtle tire wear lanes along V axis (U is across width [0..1])
  const grad = ctx.createLinearGradient(0, 0, size, 0);
  grad.addColorStop(0.0, 'rgba(20,20,20,0.18)');
  grad.addColorStop(0.18, 'rgba(0,0,0,0.0)');
  grad.addColorStop(0.32, 'rgba(18,18,18,0.10)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.03)');
  grad.addColorStop(0.68, 'rgba(18,18,18,0.10)');
  grad.addColorStop(0.82, 'rgba(0,0,0,0.0)');
  grad.addColorStop(1.0, 'rgba(20,20,20,0.18)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Edge shoulder lines on main avenues
  if (marking === 'double-yellow' || marking === 'dashed-white') {
    ctx.fillStyle = 'rgba(235, 232, 224, 0.55)';
    ctx.fillRect(10, 0, 3, size);
    ctx.fillRect(size - 13, 0, 3, size);
  }

  // Center lane markings
  if (marking === 'double-yellow') {
    ctx.fillStyle = 'rgba(225, 184, 72, 0.85)';
    ctx.fillRect(size / 2 - 5, 0, 3.5, size);
    ctx.fillRect(size / 2 + 1.5, 0, 3.5, size);
  } else if (marking === 'dashed-white') {
    ctx.fillStyle = 'rgba(236, 234, 228, 0.78)';
    ctx.fillRect(size / 2 - 2.5, 20, 5, 110);
  } else if (marking === 'subtle-white') {
    ctx.fillStyle = 'rgba(225, 224, 218, 0.42)';
    ctx.fillRect(size / 2 - 1.8, 30, 3.6, 85);
  }

  return configureRepeat(new THREE.CanvasTexture(c), 1, 1, true);
}

/** Generate Caucasus river-cobblestone texture for İçəri Bazar historic pedestrian street. */
function createCobbleTexture(): THREE.CanvasTexture {
  const size = 256;
  const [c, ctx] = makeCanvas(size);
  const rand = seededRand(4041);

  // Warm stone mortar base
  ctx.fillStyle = '#8b7e6d';
  ctx.fillRect(0, 0, size, size);

  const rows = 12;
  const cols = 10;
  const rw = size / cols;
  const rh = size / rows;
  const stoneColors = ['#b4a693', '#a69885', '#9a8e7e', '#c0b29e', '#8e8273', '#b8a28d'];

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (rw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const x = col * rw + offset + (rand() - 0.5) * 2.5;
      const y = r * rh + (rand() - 0.5) * 2.0;
      const w = rw - 3.2;
      const h = rh - 3.2;
      ctx.fillStyle = stoneColors[Math.floor(rand() * stoneColors.length)];
      ctx.beginPath();
      ctx.roundRect(x + 1.5, y + 1.5, w, h, 4);
      ctx.fill();
      ctx.strokeStyle = 'rgba(55,48,40,0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  return configureRepeat(new THREE.CanvasTexture(c), 1, 1, true);
}

/** Generate clean pale stone sidewalk tile texture. */
function createSidewalkTexture(): THREE.CanvasTexture {
  const size = 128;
  const [c, ctx] = makeCanvas(size);
  const rand = seededRand(7721);

  ctx.fillStyle = '#c8c2b6';
  ctx.fillRect(0, 0, size, size);

  const step = 32;
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const shade = 192 + Math.floor((rand() - 0.5) * 16);
      ctx.fillStyle = `rgb(${shade}, ${shade - 4}, ${shade - 12})`;
      ctx.fillRect(x + 1, y + 1, step - 2, step - 2);
    }
  }

  return configureRepeat(new THREE.CanvasTexture(c), 1, 1, true);
}

/** Subtle micro-detail roughness/bump map for natural terrain feel. */
function createTerrainDetailTexture(): THREE.CanvasTexture {
  const size = 256;
  const [c, ctx] = makeCanvas(size);
  const rand = seededRand(9912);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = 128 + Math.floor((rand() - 0.5) * 44);
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return configureRepeat(new THREE.CanvasTexture(c), 48, 48, false);
}

export function createWorldMaterials(): WorldMaterialSet {
  const primaryTex = createAsphaltTexture('#3d4045', 22, 'double-yellow', 101);
  const secondaryTex = createAsphaltTexture('#45484d', 24, 'dashed-white', 102);
  const tertiaryTex = createAsphaltTexture('#4d5055', 26, 'subtle-white', 103);
  const residentialTex = createAsphaltTexture('#5c5e61', 28, 'none', 104);
  const livingTex = createAsphaltTexture('#6d6b66', 32, 'none', 105);
  const cobbleTex = createCobbleTexture();
  const sidewalkTex = createSidewalkTexture();
  const terrainDetail = createTerrainDetailTexture();

  const roadMat = (map: THREE.CanvasTexture, roughness: number, offsetFactor: number) =>
    new THREE.MeshStandardMaterial({
      map,
      roughness,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: offsetFactor,
      polygonOffsetUnits: offsetFactor,
    });

  return {
    primaryRoad: roadMat(primaryTex, 0.86, -4),
    secondaryRoad: roadMat(secondaryTex, 0.88, -3.5),
    tertiaryRoad: roadMat(tertiaryTex, 0.9, -3),
    residentialRoad: roadMat(residentialTex, 0.92, -2.5),
    livingRoad: roadMat(livingTex, 0.94, -2),
    cobbleRoad: roadMat(cobbleTex, 0.84, -3.2),
    footwayRoad: roadMat(sidewalkTex, 0.9, -1.5),
    sidewalk: new THREE.MeshStandardMaterial({
      map: sidewalkTex,
      roughness: 0.88,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -4.5,
      polygonOffsetUnits: -4.5,
    }),
    curb: new THREE.MeshStandardMaterial({
      color: '#b4afa4',
      roughness: 0.92,
      metalness: 0.02,
    }),
    drainBed: new THREE.MeshStandardMaterial({
      color: '#5a6368',
      roughness: 0.72,
      metalness: 0.08,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
    water: new THREE.MeshStandardMaterial({
      color: '#2d6f86',
      roughness: 0.16,
      metalness: 0.25,
      transparent: true,
      opacity: 0.88,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    terrainDetail,
  };
}
