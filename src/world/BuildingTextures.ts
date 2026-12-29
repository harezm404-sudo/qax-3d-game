import * as THREE from 'three';

export type BuildingStyleKey =
  | 'historic'
  | 'civic'
  | 'institutional'
  | 'commercial'
  | 'residentialWarm'
  | 'residentialCream';

export type RoofStyleKey = 'terracotta' | 'burgundy' | 'slate' | 'flat';

export interface BuildingMaterialPalette {
  walls: Record<BuildingStyleKey, THREE.MeshStandardMaterial>;
  roofs: Record<RoofStyleKey, THREE.MeshStandardMaterial>;
  plinth: THREE.MeshStandardMaterial;
  cornice: THREE.MeshStandardMaterial;
  dome: THREE.MeshStandardMaterial;
  lod1Wall: THREE.MeshStandardMaterial;
  lod1Roof: THREE.MeshStandardMaterial;
  lod2Proxy: THREE.MeshStandardMaterial;
  highlightKnown: THREE.MeshStandardMaterial;
  highlightEstimated: THREE.MeshStandardMaterial;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function wrapTex(canvas: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

interface FacadeSpec {
  wallBase: string;
  wallAccent: string;
  trimColor: string;
  frameColor: string;
  glassTop: string;
  glassBottom: string;
  cols: number;
  arched?: boolean;
  stoneMasonry?: boolean;
  storefrontStyle?: boolean;
  seed: number;
}

/**
 * Generate paired PBR Albedo, Roughness, and Bump maps for a single-floor repeating facade bay
 * (1 UV V-unit = 1 building floor, 1 UV U-unit = 4.0 m facade width).
 */
function createFacadeMaterial(spec: FacadeSpec): THREE.MeshStandardMaterial {
  const W = 256;
  const H = 256;
  const [albedoC, aCtx] = makeCanvas(W, H);
  const [roughC, rCtx] = makeCanvas(W, H);
  const [bumpC, bCtx] = makeCanvas(W, H);
  const rand = seededRand(spec.seed);

  // Base wall plaster/stone fill
  aCtx.fillStyle = spec.wallBase;
  aCtx.fillRect(0, 0, W, H);
  rCtx.fillStyle = '#dcdcdc'; // High roughness (~0.86) for matte plaster/stone
  rCtx.fillRect(0, 0, W, H);
  bCtx.fillStyle = '#888888';
  bCtx.fillRect(0, 0, W, H);

  if (spec.stoneMasonry) {
    // Authentic Qax İçəri Bazar river-stone + red brick alternating courses (çay daşı + kərpic)
    const courseH = 16;
    for (let row = 0; row < H / courseH; row++) {
      const y = row * courseH;
      const isBrickBelt = row % 4 === 0;
      const brickW = isBrickBelt ? 24 : 32;
      const offset = (row % 2) * (brickW * 0.5);
      for (let x = -brickW; x < W + brickW; x += brickW) {
        const jx = x + offset;
        if (isBrickBelt) {
          const shade = Math.floor((rand() - 0.5) * 18);
          aCtx.fillStyle = `rgb(${164 + shade}, ${98 + Math.floor(shade * 0.6)}, ${74 + Math.floor(shade * 0.5)})`;
          aCtx.fillRect(jx + 1, y + 1, brickW - 2, courseH - 2);
          bCtx.fillStyle = '#a0a0a0';
          bCtx.fillRect(jx + 1, y + 1, brickW - 2, courseH - 2);
        } else {
          // Rounded Caucasus river cobbles
          const tone = 148 + Math.floor((rand() - 0.5) * 34);
          aCtx.fillStyle = `rgb(${tone + 10}, ${tone + 2}, ${tone - 10})`;
          aCtx.beginPath();
          aCtx.roundRect(jx + 2, y + 2, brickW - 4, courseH - 3.5, 6);
          aCtx.fill();
          bCtx.fillStyle = '#b4b4b4';
          bCtx.beginPath();
          bCtx.roundRect(jx + 2, y + 2, brickW - 4, courseH - 3.5, 6);
          bCtx.fill();
        }
      }
      // Mortar groove
      aCtx.fillStyle = 'rgba(72, 63, 52, 0.35)';
      aCtx.fillRect(0, y, W, 1.5);
      bCtx.fillStyle = '#505050';
      bCtx.fillRect(0, y, W, 2);
    }
  } else {
    // Subtle plaster / travertine stone block texture with organic weathering
    const img = aCtx.getImageData(0, 0, W, H);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (rand() - 0.5) * 12;
      d[i] = Math.max(0, Math.min(255, d[i] + n));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
    }
    aCtx.putImageData(img, 0, 0);

    // Subtle ashlar stone horizontal courses
    aCtx.strokeStyle = 'rgba(60, 52, 42, 0.12)';
    aCtx.lineWidth = 1;
    for (let y = 32; y < H; y += 32) {
      aCtx.beginPath();
      aCtx.moveTo(0, y);
      aCtx.lineTo(W, y);
      aCtx.stroke();
    }
  }

  // Floor cornice string-course at top & bottom of each floor bay
  aCtx.fillStyle = spec.trimColor;
  aCtx.fillRect(0, 0, W, 14);
  aCtx.fillStyle = 'rgba(30, 26, 22, 0.16)';
  aCtx.fillRect(0, 14, W, 4);
  aCtx.fillStyle = spec.wallAccent;
  aCtx.fillRect(0, H - 10, W, 10);

  bCtx.fillStyle = '#d4d4d4';
  bCtx.fillRect(0, 0, W, 14);
  bCtx.fillStyle = '#606060';
  bCtx.fillRect(0, 14, W, 4);

  // Subtle vertical pilasters between bays
  const bayW = W / spec.cols;
  for (let c = 0; c < spec.cols; c++) {
    const bx = c * bayW;
    aCtx.fillStyle = 'rgba(255, 250, 240, 0.10)';
    aCtx.fillRect(bx, 14, 8, H - 24);
    aCtx.fillStyle = 'rgba(40, 34, 28, 0.08)';
    aCtx.fillRect(bx + bayW - 6, 14, 6, H - 24);

    // Window opening geometry
    const marginX = spec.storefrontStyle ? bayW * 0.12 : bayW * 0.22;
    const winX = bx + marginX;
    const winW = bayW - marginX * 2;
    const winY = spec.storefrontStyle ? 46 : 50;
    const winH = spec.storefrontStyle ? 156 : 134;

    // Exterior recessed surround / architrave
    aCtx.fillStyle = spec.trimColor;
    if (spec.arched) {
      aCtx.beginPath();
      aCtx.arc(winX + winW / 2, winY + winW / 2, winW / 2 + 7, Math.PI, 0);
      aCtx.lineTo(winX + winW + 7, winY + winH + 6);
      aCtx.lineTo(winX - 7, winY + winH + 6);
      aCtx.closePath();
      aCtx.fill();
    } else {
      aCtx.fillRect(winX - 6, winY - 6, winW + 12, winH + 12);
    }

    // Deep window reveal shadow + reflective glass pane
    const glassGrad = aCtx.createLinearGradient(0, winY, 0, winY + winH);
    glassGrad.addColorStop(0, spec.glassTop);
    glassGrad.addColorStop(0.55, spec.glassBottom);
    glassGrad.addColorStop(1, '#1b262e');

    aCtx.save();
    if (spec.arched) {
      aCtx.beginPath();
      aCtx.arc(winX + winW / 2, winY + winW / 2, winW / 2, Math.PI, 0);
      aCtx.lineTo(winX + winW, winY + winH);
      aCtx.lineTo(winX, winY + winH);
      aCtx.closePath();
      aCtx.fillStyle = glassGrad;
      aCtx.fill();
      aCtx.clip();
    } else {
      aCtx.fillStyle = glassGrad;
      aCtx.fillRect(winX, winY, winW, winH);
      aCtx.beginPath();
      aCtx.rect(winX, winY, winW, winH);
      aCtx.clip();
    }

    // Subtle sky diagonal reflection across glass
    aCtx.fillStyle = 'rgba(210, 232, 245, 0.14)';
    aCtx.beginPath();
    aCtx.moveTo(winX, winY + winH * 0.25);
    aCtx.lineTo(winX + winW * 0.65, winY);
    aCtx.lineTo(winX + winW, winY);
    aCtx.lineTo(winX + winW * 0.22, winY + winH);
    aCtx.lineTo(winX, winY + winH);
    aCtx.closePath();
    aCtx.fill();

    // Window mullions & frame
    aCtx.strokeStyle = spec.frameColor;
    aCtx.lineWidth = 4;
    aCtx.strokeRect(winX + 2, winY + 2, winW - 4, winH - 4);
    aCtx.beginPath();
    aCtx.moveTo(winX + winW / 2, winY);
    aCtx.lineTo(winX + winW / 2, winY + winH);
    aCtx.moveTo(winX, winY + winH * 0.36);
    aCtx.lineTo(winX + winW, winY + winH * 0.36);
    aCtx.stroke();
    aCtx.restore();

    // Projecting stone sill
    aCtx.fillStyle = spec.trimColor;
    aCtx.fillRect(winX - 9, winY + winH + 2, winW + 18, 9);
    aCtx.fillStyle = 'rgba(20, 18, 16, 0.25)';
    aCtx.fillRect(winX - 8, winY + winH + 11, winW + 16, 4);

    // PBR roughness map: glossy glass (dark = low roughness 0.14), matte mullions
    rCtx.fillStyle = '#242424';
    rCtx.fillRect(winX + 3, winY + 3, winW - 6, winH - 6);
    rCtx.fillStyle = '#b0b0b0';
    rCtx.fillRect(winX + winW / 2 - 2, winY, 4, winH);
    rCtx.fillRect(winX, winY + winH * 0.36 - 2, winW, 4);

    // Bump map: recessed window glass (darker = pushed inward), raised sill (brighter)
    bCtx.fillStyle = '#2c2c2c';
    bCtx.fillRect(winX, winY, winW, winH);
    bCtx.fillStyle = '#e0e0e0';
    bCtx.fillRect(winX - 9, winY + winH + 2, winW + 18, 9);
  }

  return new THREE.MeshStandardMaterial({
    map: wrapTex(albedoC, true),
    roughnessMap: wrapTex(roughC, false),
    bumpMap: wrapTex(bumpC, false),
    bumpScale: 0.08,
    roughness: 1.0, // Driven by roughnessMap
    metalness: 0.06,
  });
}

/** Generate ribbed tile / metal roof PBR texture matching common Azerbaijan & Qax roofs. */
function createRoofMaterial(
  baseRgb: [number, number, number],
  ribSpacing: number,
  tileRows: boolean,
  roughness: number,
  seed: number,
): THREE.MeshStandardMaterial {
  const size = 256;
  const [albedoC, aCtx] = makeCanvas(size, size);
  const [bumpC, bCtx] = makeCanvas(size, size);
  const rand = seededRand(seed);

  aCtx.fillStyle = `rgb(${baseRgb[0]}, ${baseRgb[1]}, ${baseRgb[2]})`;
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Standing seam / tile ribs along V
  for (let x = 0; x < size; x += ribSpacing) {
    const shade = Math.floor((rand() - 0.5) * 14);
    aCtx.fillStyle = `rgb(${Math.max(0, baseRgb[0] + shade)}, ${Math.max(0, baseRgb[1] + shade)}, ${Math.max(0, baseRgb[2] + shade)})`;
    aCtx.fillRect(x, 0, ribSpacing - 2, size);
    aCtx.fillStyle = 'rgba(0,0,0,0.22)';
    aCtx.fillRect(x + ribSpacing - 2, 0, 2, size);
    aCtx.fillStyle = 'rgba(255,255,255,0.10)';
    aCtx.fillRect(x, 0, 2, size);

    bCtx.fillStyle = '#b8b8b8';
    bCtx.fillRect(x, 0, 3, size);
    bCtx.fillStyle = '#484848';
    bCtx.fillRect(x + ribSpacing - 2, 0, 2, size);
  }

  if (tileRows) {
    for (let y = 0; y < size; y += 24) {
      aCtx.fillStyle = 'rgba(0,0,0,0.20)';
      aCtx.fillRect(0, y, size, 2.5);
      bCtx.fillStyle = '#404040';
      bCtx.fillRect(0, y, size, 3);
    }
  }

  return new THREE.MeshStandardMaterial({
    map: wrapTex(albedoC, true),
    bumpMap: wrapTex(bumpC, false),
    bumpScale: 0.09,
    roughness,
    metalness: tileRows ? 0.08 : 0.24,
  });
}

/** Generate cut dark-stone plinth / foundation skirt texture (kürsü / bazalt). */
function createPlinthMaterial(): THREE.MeshStandardMaterial {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  const [bc, bctx] = makeCanvas(size, size);
  const rand = seededRand(8801);

  ctx.fillStyle = '#8b857a';
  ctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#666666';
  bctx.fillRect(0, 0, size, size);

  const rh = 32;
  const rw = 64;
  for (let row = 0; row < size / rh; row++) {
    const off = (row % 2) * (rw * 0.5);
    for (let x = -rw; x < size + rw; x += rw) {
      const tone = 136 + Math.floor((rand() - 0.5) * 24);
      ctx.fillStyle = `rgb(${tone + 5}, ${tone + 2}, ${tone - 5})`;
      ctx.fillRect(x + off + 2, row * rh + 2, rw - 4, rh - 4);
      bctx.fillStyle = '#b4b4b4';
      bctx.fillRect(x + off + 2, row * rh + 2, rw - 4, rh - 4);
    }
  }

  return new THREE.MeshStandardMaterial({
    map: wrapTex(c, true),
    bumpMap: wrapTex(bc, false),
    bumpScale: 0.1,
    roughness: 0.92,
    metalness: 0.04,
  });
}

export function createBuildingMaterials(): BuildingMaterialPalette {
  const walls: Record<BuildingStyleKey, THREE.MeshStandardMaterial> = {
    historic: createFacadeMaterial({
      wallBase: '#9e8974',
      wallAccent: '#7e6a56',
      trimColor: '#c4b199',
      frameColor: '#563c2a',
      glassTop: '#3c515c',
      glassBottom: '#23323b',
      cols: 2,
      arched: true,
      stoneMasonry: true,
      seed: 201,
    }),
    civic: createFacadeMaterial({
      wallBase: '#dfd4be',
      wallAccent: '#c8b99e',
      trimColor: '#ede5d5',
      frameColor: '#484540',
      glassTop: '#4e6f84',
      glassBottom: '#2b404e',
      cols: 2,
      arched: true,
      seed: 202,
    }),
    institutional: createFacadeMaterial({
      wallBase: '#dec8a2',
      wallAccent: '#c7ae84',
      trimColor: '#ece1cc',
      frameColor: '#e6e2da',
      glassTop: '#4b6c80',
      glassBottom: '#2c414f',
      cols: 3,
      seed: 203,
    }),
    commercial: createFacadeMaterial({
      wallBase: '#d6cfc4',
      wallAccent: '#bcb3a4',
      trimColor: '#e5dfd4',
      frameColor: '#373c42',
      glassTop: '#567a90',
      glassBottom: '#2e4656',
      cols: 2,
      storefrontStyle: true,
      seed: 204,
    }),
    residentialWarm: createFacadeMaterial({
      wallBase: '#d4bca0',
      wallAccent: '#bc9f80',
      trimColor: '#e6d8c5',
      frameColor: '#ebe7df',
      glassTop: '#456070',
      glassBottom: '#263844',
      cols: 2,
      seed: 205,
    }),
    residentialCream: createFacadeMaterial({
      wallBase: '#dcd7cc',
      wallAccent: '#c1bbb0',
      trimColor: '#ebe7de',
      frameColor: '#5c544b',
      glassTop: '#476170',
      glassBottom: '#263742',
      cols: 2,
      seed: 206,
    }),
  };

  const roofs: Record<RoofStyleKey, THREE.MeshStandardMaterial> = {
    terracotta: createRoofMaterial([166, 84, 58], 16, true, 0.78, 301),
    burgundy: createRoofMaterial([124, 54, 52], 14, false, 0.56, 302),
    slate: createRoofMaterial([74, 84, 92], 16, false, 0.62, 303),
    flat: new THREE.MeshStandardMaterial({ color: '#9c988f', roughness: 0.92, metalness: 0.03 }),
  };

  return {
    walls,
    roofs,
    plinth: createPlinthMaterial(),
    cornice: new THREE.MeshStandardMaterial({ color: '#e5ded0', roughness: 0.86, metalness: 0.04 }),
    dome: new THREE.MeshStandardMaterial({ color: '#8a998e', roughness: 0.36, metalness: 0.45 }),
    lod1Wall: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.04 }),
    lod1Roof: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.1 }),
    lod2Proxy: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.0 }),
    highlightKnown: new THREE.MeshStandardMaterial({
      color: '#e8be6c',
      roughness: 0.65,
      metalness: 0.08,
    }),
    highlightEstimated: new THREE.MeshStandardMaterial({
      color: '#e26d52',
      roughness: 0.6,
      metalness: 0.08,
    }),
  };
}
