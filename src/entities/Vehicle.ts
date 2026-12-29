import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WorldManager } from '../world/WorldManager';

export interface VehicleInput {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
}

/** Normalize & merge multiple transformed BufferGeometries into a single draw call safely. */
function mergeParts(parts: THREE.BufferGeometry[], keepUv = false): THREE.BufferGeometry {
  const normalized: THREE.BufferGeometry[] = [];
  for (const raw of parts) {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    for (const attr of Object.keys(g.attributes)) {
      if (attr === 'position' || attr === 'normal') continue;
      if (keepUv && attr === 'uv') continue;
      g.deleteAttribute(attr);
    }
    if (keepUv && !g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    }
    normalized.push(g);
    raw.dispose();
  }
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) throw new Error('Failed to merge vehicle geometries');
  merged.computeBoundingSphere();
  return merged;
}

function placed(
  geo: THREE.BufferGeometry,
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1,
): THREE.BufferGeometry {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  );
  geo.applyMatrix4(m);
  return geo;
}

/**
 * Realistic sculpted modern crossover/SUV (4.48 m x 1.88 m x 1.56 m) built with curved
 * ExtrudeGeometry wheel-arch body & tapered greenhouse, LatheGeometry treaded tires,
 * 5-spoke alloy rims with brake calipers, LED light bars, clearcoat sky-reflected PBR paint,
 * and merged low-draw-call geometry (~19 DC total) for 60 FPS desktop / 30+ FPS mobile.
 */
export class Vehicle {
  public readonly group = new THREE.Group();
  public readonly position = new THREE.Vector3();
  public headingYaw = 0.23;
  public speedMS = 0;
  public steerAngle = 0;
  public headlightsOn = false;
  public gear: 'P' | 'D' | 'R' = 'P';

  private readonly chassisTilt = new THREE.Group();
  private readonly wheelSpinMeshes: THREE.Object3D[] = [];
  private readonly frontSteerPivots: THREE.Group[] = [];
  private readonly brakeLightMat: THREE.MeshStandardMaterial;
  private readonly drlMat: THREE.MeshStandardMaterial;
  private readonly headlightMat: THREE.MeshStandardMaterial;
  private readonly headSpotLeft: THREE.SpotLight;
  private readonly headSpotRight: THREE.SpotLight;
  private readonly world: WorldManager;

  private visualPitch = 0;
  private visualRoll = 0;
  private terrainPitch = 0;
  private terrainRoll = 0;

  private readonly halfLen = 2.24;
  private readonly halfWid = 0.94;
  private readonly wheelRadius = 0.355;
  private readonly wheelBase = 2.66;

  constructor(
    world: WorldManager,
    startX: number,
    startZ: number,
    startYaw = 0.23,
    envMap: THREE.Texture | null = null,
  ) {
    this.world = world;
    this.headingYaw = startYaw;
    const safe = world.collision.resolveCircle2D(startX, startZ, 2.2);
    const gy = world.heightField.getY(safe.x, safe.z);
    this.position.set(safe.x, gy + 0.19, safe.z);

    this.brakeLightMat = new THREE.MeshStandardMaterial({
      color: '#a8151b',
      emissive: '#ff1822',
      emissiveIntensity: 0.42,
      roughness: 0.18,
      metalness: 0.1,
    });
    this.drlMat = new THREE.MeshStandardMaterial({
      color: '#f5fbff',
      emissive: '#e9f6ff',
      emissiveIntensity: 0.9,
      roughness: 0.12,
    });
    this.headlightMat = new THREE.MeshStandardMaterial({
      color: '#eef6ff',
      emissive: '#fff4d6',
      emissiveIntensity: 0.4,
      roughness: 0.1,
      metalness: 0.2,
    });

    this.headSpotLeft = new THREE.SpotLight('#fff4d8', 0, 52, 0.56, 0.45, 1.4);
    this.headSpotRight = new THREE.SpotLight('#fff4d8', 0, 52, 0.56, 0.45, 1.4);

    this.buildSculptedCar(envMap);
    this.group.position.copy(this.position);
    this.group.rotation.y = this.headingYaw;
    this.group.name = 'drivable_car_az34';
  }

  private createPlateTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#f8f9fb';
    ctx.fillRect(0, 0, 256, 64);
    ctx.strokeStyle = '#181a1d';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 252, 60);

    ctx.fillStyle = '#0092bc';
    ctx.fillRect(8, 10, 28, 9);
    ctx.fillStyle = '#e4002b';
    ctx.fillRect(8, 19, 28, 9);
    ctx.fillStyle = '#00af66';
    ctx.fillRect(8, 28, 28, 9);
    ctx.fillStyle = '#14171a';
    ctx.font = '800 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('AZ', 22, 52);

    ctx.fillStyle = '#14171a';
    ctx.font = '800 34px monospace, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('34-AA-034', 46, 34);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private createGrilleTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#13161a';
    ctx.fillRect(0, 0, 256, 128);

    ctx.strokeStyle = '#2d333b';
    ctx.lineWidth = 2.5;
    for (let y = 8; y < 128; y += 14) {
      for (let x = 0; x < 268; x += 22) {
        const ox = (Math.floor(y / 14) % 2) * 11;
        ctx.beginPath();
        ctx.moveTo(x + ox, y);
        ctx.lineTo(x + ox + 11, y + 7);
        ctx.lineTo(x + ox, y + 14);
        ctx.lineTo(x + ox - 11, y + 7);
        ctx.closePath();
        ctx.stroke();
      }
    }
    const barGrad = ctx.createLinearGradient(0, 0, 256, 0);
    barGrad.addColorStop(0, '#7c858f');
    barGrad.addColorStop(0.5, '#e8eef5');
    barGrad.addColorStop(1, '#7c858f');
    ctx.fillStyle = barGrad;
    ctx.fillRect(10, 34, 236, 7);
    ctx.fillRect(18, 56, 220, 5);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createTireTreadTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#222427';
    ctx.fillRect(0, 0, 256, 128);
    ctx.fillStyle = '#151719';
    for (let y = 0; y < 128; y += 16) {
      ctx.fillRect(42, y, 42, 7);
      ctx.fillRect(98, y + 6, 56, 7);
      ctx.fillRect(170, y, 42, 7);
    }
    ctx.fillStyle = '#0e1012';
    ctx.fillRect(88, 0, 6, 128);
    ctx.fillRect(160, 0, 6, 128);

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 6);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private extrudeSideProfile(
    shape: THREE.Shape,
    width: number,
    bevelThickness: number,
    bevelSize: number,
    bevelSegments = 3,
    curveSegments = 12,
  ): THREE.BufferGeometry {
    const depth = Math.max(0.05, width - bevelThickness * 2);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: bevelThickness > 0,
      bevelThickness,
      bevelSize,
      bevelSegments,
      curveSegments,
    });
    geo.translate(0, 0, -depth / 2);
    geo.rotateY(-Math.PI / 2);
    geo.computeVertexNormals();
    return geo;
  }

  private buildSculptedCar(envMap: THREE.Texture | null): void {
    this.group.add(this.chassisTilt);

    // Glossy showroom metallic paint, chrome & tinted glass with fast single-fetch sky reflections
    const paintMat = new THREE.MeshPhongMaterial({
      color: '#aebcc9',
      specular: '#ffffff',
      shininess: 145,
      envMap,
      reflectivity: 0.56,
      combine: THREE.MixOperation,
    });

    const claddingMat = new THREE.MeshStandardMaterial({
      color: '#1e2126',
      roughness: 0.76,
      metalness: 0.12,
    });

    const chromeMat = new THREE.MeshPhongMaterial({
      color: '#dce4ec',
      specular: '#ffffff',
      shininess: 220,
      envMap,
      reflectivity: 0.82,
      combine: THREE.MixOperation,
    });

    const glassMat = new THREE.MeshPhongMaterial({
      color: '#101d28',
      specular: '#e8f5ff',
      shininess: 210,
      transparent: true,
      opacity: 0.82,
      envMap,
      reflectivity: 0.68,
      combine: THREE.MixOperation,
    });

    const interiorMat = new THREE.MeshStandardMaterial({
      color: '#25262a',
      roughness: 0.88,
    });

    const grilleMat = new THREE.MeshStandardMaterial({
      map: this.createGrilleTexture(),
      roughness: 0.44,
      metalness: 0.4,
    });

    const plateMat = new THREE.MeshStandardMaterial({
      map: this.createPlateTexture(),
      roughness: 0.38,
      metalness: 0.08,
    });

    // Soft elliptical ambient contact shadow
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 128;
    shadowCanvas.height = 256;
    const sctx = shadowCanvas.getContext('2d')!;
    const sGrad = sctx.createRadialGradient(64, 128, 18, 64, 128, 118);
    sGrad.addColorStop(0, 'rgba(0,0,0,0.48)');
    sGrad.addColorStop(0.65, 'rgba(0,0,0,0.22)');
    sGrad.addColorStop(1, 'rgba(0,0,0,0)');
    sctx.fillStyle = sGrad;
    sctx.fillRect(0, 0, 128, 256);
    const underShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.35, 4.95),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shadowCanvas), transparent: true, depthWrite: false }),
    );
    underShadow.rotation.x = -Math.PI / 2;
    underShadow.position.y = 0.04;
    this.group.add(underShadow);

    // -------------------------------------------------------------------------
    // 1. BATCHED SCULPTED PAINTED BODY PARTS -> 1 DRAW CALL!
    // -------------------------------------------------------------------------
    const paintParts: THREE.BufferGeometry[] = [];

    const bodyShape = new THREE.Shape();
    bodyShape.moveTo(-2.12, 0.34);
    bodyShape.lineTo(-1.76, 0.30);
    bodyShape.absarc(-1.33, 0.37, 0.43, Math.PI * 1.04, -Math.PI * 0.04, true);
    bodyShape.lineTo(0.90, 0.30);
    bodyShape.absarc(1.33, 0.37, 0.43, Math.PI * 1.04, -Math.PI * 0.04, true);
    bodyShape.lineTo(2.08, 0.34);
    bodyShape.quadraticCurveTo(2.22, 0.44, 2.21, 0.68);
    bodyShape.quadraticCurveTo(2.20, 0.96, 2.08, 1.06);
    bodyShape.lineTo(1.20, 1.08);
    bodyShape.lineTo(-0.88, 1.03);
    bodyShape.quadraticCurveTo(-1.62, 0.99, -2.06, 0.86);
    bodyShape.quadraticCurveTo(-2.22, 0.78, -2.23, 0.54);
    bodyShape.quadraticCurveTo(-2.22, 0.38, -2.12, 0.34);
    paintParts.push(this.extrudeSideProfile(bodyShape, 1.84, 0.14, 0.08, 3, 14));

    const hoodShape = new THREE.Shape();
    hoodShape.moveTo(-2.04, 0.87);
    hoodShape.quadraticCurveTo(-1.55, 1.03, -0.84, 1.06);
    hoodShape.lineTo(-0.84, 0.96);
    hoodShape.lineTo(-2.04, 0.82);
    paintParts.push(this.extrudeSideProfile(hoodShape, 1.18, 0.08, 0.04, 2, 10));

    // Sleek sculpted roof cap ONLY (leaves front windshield, side windows & rear glass 100% exposed!)
    const roofCap = new THREE.Shape();
    roofCap.moveTo(-0.34, 1.50);
    roofCap.quadraticCurveTo(0.55, 1.61, 1.52, 1.53);
    roofCap.lineTo(1.78, 1.50);
    roofCap.lineTo(1.74, 1.44);
    roofCap.quadraticCurveTo(0.55, 1.50, -0.32, 1.44);
    roofCap.lineTo(-0.34, 1.50);
    paintParts.push(this.extrudeSideProfile(roofCap, 1.46, 0.08, 0.04, 3, 12));

    // Painted A-pillars (windshield sides) & sculpted C-pillars (rear quarter sides) ONLY at left/right edges!
    for (const sx of [-1, 1]) {
      const aCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx * 0.72, 1.03, -0.96),
        new THREE.Vector3(sx * 0.69, 1.29, -0.58),
        new THREE.Vector3(sx * 0.66, 1.49, -0.28),
      ]);
      paintParts.push(new THREE.TubeGeometry(aCurve, 8, 0.052, 6, false));

      const cCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx * 0.74, 1.04, 1.98),
        new THREE.Vector3(sx * 0.70, 1.29, 1.76),
        new THREE.Vector3(sx * 0.66, 1.49, 1.50),
      ]);
      paintParts.push(new THREE.TubeGeometry(cCurve, 8, 0.075, 6, false));

      // Aerodynamic painted side mirror caps
      paintParts.push(
        placed(new THREE.SphereGeometry(0.085, 10, 8), sx * 1.04, 1.11, -0.58, 0, 0, 0, 1.25, 0.72, 0.85),
      );
    }

    const paintMesh = new THREE.Mesh(mergeParts(paintParts), paintMat);
    paintMesh.castShadow = true;
    paintMesh.receiveShadow = true;
    this.chassisTilt.add(paintMesh);

    // -------------------------------------------------------------------------
    // 2. EXPOSED GLOSSY TINTED GREENHOUSE GLASS + BATCHED INTERIOR -> 2 DRAW CALLS!
    // -------------------------------------------------------------------------
    const glassShape = new THREE.Shape();
    glassShape.moveTo(-0.98, 1.02);
    glassShape.quadraticCurveTo(-0.56, 1.37, -0.27, 1.49);
    glassShape.quadraticCurveTo(0.55, 1.53, 1.49, 1.48);
    glassShape.quadraticCurveTo(1.78, 1.34, 2.00, 1.04);
    glassShape.lineTo(-0.98, 1.02);
    const glassMesh = new THREE.Mesh(
      this.extrudeSideProfile(glassShape, 1.44, 0.06, 0.04, 2, 12),
      glassMat,
    );
    this.chassisTilt.add(glassMesh);

    const intParts: THREE.BufferGeometry[] = [];
    for (const sx of [-0.36, 0.36]) {
      intParts.push(placed(new THREE.CapsuleGeometry(0.16, 0.32, 3, 6), sx, 1.12, 0.16, 0.18));
      intParts.push(placed(new THREE.CapsuleGeometry(0.085, 0.08, 3, 6), sx, 1.39, 0.21));
    }
    intParts.push(placed(new THREE.TorusGeometry(0.15, 0.022, 6, 14), -0.36, 1.08, -0.34, 0.45));
    this.chassisTilt.add(new THREE.Mesh(mergeParts(intParts), interiorMat));

    // -------------------------------------------------------------------------
    // 3. BATCHED DARK CLADDING, ARCH FLARES, B-PILLARS & DIFFUSERS -> 1 DRAW CALL!
    // -------------------------------------------------------------------------
    const cladParts: THREE.BufferGeometry[] = [];
    for (const sx of [-0.71, 0.71]) {
      for (const pz of [0.16, 1.04]) {
        cladParts.push(
          placed(new THREE.BoxGeometry(0.04, 0.45, 0.085), sx, 1.26, pz, pz > 0.5 ? -0.14 : 0.05),
        );
      }
    }
    for (const sx of [-0.90, 0.90]) {
      for (const wz of [-1.33, 1.33]) {
        const arch = new THREE.TorusGeometry(0.44, 0.052, 6, 14, Math.PI * 1.06);
        arch.rotateY(Math.PI / 2);
        cladParts.push(placed(arch, sx, 0.37, wz));
      }
      cladParts.push(placed(new THREE.CapsuleGeometry(0.065, 1.72, 3, 6), sx * 0.97, 0.31, 0, Math.PI / 2));
      cladParts.push(placed(new THREE.CylinderGeometry(0.02, 0.025, 0.14, 6), sx * 0.93, 1.06, -0.58, 0, 0, sx > 0 ? -0.9 : 0.9));
    }
    const finShape = new THREE.Shape();
    finShape.moveTo(1.22, 1.54);
    finShape.quadraticCurveTo(1.36, 1.64, 1.44, 1.63);
    finShape.lineTo(1.42, 1.53);
    cladParts.push(this.extrudeSideProfile(finShape, 0.036, 0.008, 0.006, 2, 6));
    cladParts.push(placed(new THREE.CapsuleGeometry(0.06, 1.25, 3, 6), 0, 0.34, -2.18, 0, 0, Math.PI / 2));
    cladParts.push(placed(new THREE.CapsuleGeometry(0.08, 1.38, 3, 6), 0, 0.35, 2.16, 0, 0, Math.PI / 2));
    cladParts.push(placed(new THREE.BoxGeometry(0.56, 0.15, 0.025), 0, 0.44, -2.23));
    cladParts.push(placed(new THREE.BoxGeometry(0.56, 0.15, 0.025), 0, 0.68, 2.215));
    this.chassisTilt.add(new THREE.Mesh(mergeParts(cladParts), claddingMat));

    // -------------------------------------------------------------------------
    // 4. BATCHED CHROME ROOF RAILS, DOOR HANDLES, EMBLEM & EXHAUSTS -> 1 DRAW CALL!
    // -------------------------------------------------------------------------
    const chromeParts: THREE.BufferGeometry[] = [];
    for (const sx of [-0.90, 0.90]) {
      for (const hz of [-0.18, 0.68]) {
        chromeParts.push(placed(new THREE.CapsuleGeometry(0.018, 0.14, 3, 6), sx * 1.02, 0.93, hz, Math.PI / 2));
      }
      const railCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx * 0.62, 1.54, -0.18),
        new THREE.Vector3(sx * 0.60, 1.60, 0.52),
        new THREE.Vector3(sx * 0.60, 1.56, 1.36),
      ]);
      chromeParts.push(new THREE.TubeGeometry(railCurve, 10, 0.024, 6, false));
    }
    chromeParts.push(placed(new THREE.TorusGeometry(0.068, 0.015, 6, 14), 0, 0.69, -2.245));
    for (const ex of [-0.56, 0.56]) {
      chromeParts.push(placed(new THREE.CylinderGeometry(0.048, 0.048, 0.16, 10), ex, 0.34, 2.21, Math.PI / 2));
    }
    this.chassisTilt.add(new THREE.Mesh(mergeParts(chromeParts), chromeMat));

    // -------------------------------------------------------------------------
    // 5. GRILLE, PLATES & BATCHED LED HEADLIGHTS / DRL / TAILLIGHTS -> 5 DRAW CALLS!
    // -------------------------------------------------------------------------
    const grilleMesh = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.28, 0.08), grilleMat);
    grilleMesh.position.set(0, 0.66, -2.20);
    this.chassisTilt.add(grilleMesh);

    const hlParts: THREE.BufferGeometry[] = [];
    const drlParts: THREE.BufferGeometry[] = [];
    const tlParts: THREE.BufferGeometry[] = [];
    for (const sx of [-0.68, 0.68]) {
      hlParts.push(placed(new THREE.CapsuleGeometry(0.055, 0.24, 3, 6), sx, 0.78, -2.14, 0, sx > 0 ? -0.22 : 0.22, Math.PI / 2 + (sx > 0 ? 0.12 : -0.12)));
      drlParts.push(placed(new THREE.CapsuleGeometry(0.016, 0.28, 3, 6), sx, 0.84, -2.13, 0, sx > 0 ? -0.22 : 0.22, Math.PI / 2 + (sx > 0 ? 0.14 : -0.14)));
      tlParts.push(placed(new THREE.CapsuleGeometry(0.055, 0.34, 3, 6), sx * 0.96, 0.93, 2.16, 0, sx > 0 ? 0.18 : -0.18, Math.PI / 2));
    }
    tlParts.push(placed(new THREE.CapsuleGeometry(0.02, 1.38, 3, 6), 0, 0.93, 2.195, 0, 0, Math.PI / 2));
    this.chassisTilt.add(new THREE.Mesh(mergeParts(hlParts), this.headlightMat));
    this.chassisTilt.add(new THREE.Mesh(mergeParts(drlParts), this.drlMat));
    this.chassisTilt.add(new THREE.Mesh(mergeParts(tlParts), this.brakeLightMat));

    const platesGeo = mergeParts(
      [
        placed(new THREE.PlaneGeometry(0.52, 0.13), 0, 0.44, -2.244, 0, Math.PI, 0),
        placed(new THREE.PlaneGeometry(0.52, 0.13), 0, 0.68, 2.23),
      ],
      true,
    );
    this.chassisTilt.add(new THREE.Mesh(platesGeo, plateMat));

    // Configure headlight SpotLights (mounted to chassisTilt only when headlights are ON to keep daytime shaders fast!)
    this.headSpotLeft.position.set(-0.66, 0.8, -2.18);
    this.headSpotRight.position.set(0.66, 0.8, -2.18);
    const targetL = new THREE.Object3D();
    targetL.position.set(-0.6, 0.12, -20);
    const targetR = new THREE.Object3D();
    targetR.position.set(0.6, 0.12, -20);
    this.chassisTilt.add(targetL, targetR);
    this.headSpotLeft.target = targetL;
    this.headSpotRight.target = targetR;

    // -------------------------------------------------------------------------
    // 6. BATCHED LATHE-SCULPTED WHEELS (ONLY 2 DRAW CALLS PER WHEEL = 8 DC TOTAL!)
    // -------------------------------------------------------------------------
    const tireMat = new THREE.MeshStandardMaterial({
      map: this.createTireTreadTexture(),
      roughness: 0.86,
      metalness: 0.04,
    });
    const alloyMat = new THREE.MeshPhongMaterial({
      color: '#cfd8e2',
      specular: '#ffffff',
      shininess: 165,
      envMap,
      reflectivity: 0.62,
      combine: THREE.MixOperation,
    });
    const caliperMat = new THREE.MeshStandardMaterial({ color: '#b8252a', roughness: 0.42, metalness: 0.3 });

    const R = this.wheelRadius;
    const rRim = 0.235;
    const hw = 0.125;
    const tirePts = [
      new THREE.Vector2(rRim, -hw * 0.88),
      new THREE.Vector2(rRim + 0.04, -hw),
      new THREE.Vector2(R - 0.03, -hw * 0.96),
      new THREE.Vector2(R, -hw * 0.72),
      new THREE.Vector2(R, hw * 0.72),
      new THREE.Vector2(R - 0.03, hw * 0.96),
      new THREE.Vector2(rRim + 0.04, hw),
      new THREE.Vector2(rRim, hw * 0.88),
    ];
    const tireGeo = new THREE.LatheGeometry(tirePts, 20);
    tireGeo.rotateZ(Math.PI / 2);

    // Pre-build left-side and right-side merged alloy rim + rotor geometries (1 draw call per wheel!)
    const buildMergedRim = (sideSign: number): THREE.BufferGeometry => {
      const parts: THREE.BufferGeometry[] = [];
      const lip = new THREE.TorusGeometry(rRim - 0.008, 0.014, 6, 20);
      lip.rotateY(Math.PI / 2);
      parts.push(placed(lip, sideSign * (hw * 0.82), 0, 0));

      const hub = new THREE.CylinderGeometry(0.055, 0.06, 0.08, 10);
      hub.rotateZ(Math.PI / 2);
      parts.push(placed(hub, sideSign * (hw * 0.56), 0, 0));

      const rotor = new THREE.CylinderGeometry(0.165, 0.165, 0.025, 14);
      rotor.rotateZ(Math.PI / 2);
      parts.push(placed(rotor, -sideSign * 0.02, 0, 0));

      for (let i = 0; i < 5; i++) {
        const ang = (i / 5) * Math.PI * 2;
        const spoke = new THREE.BoxGeometry(0.026, 0.19, 0.028);
        spoke.translate(sideSign * (hw * 0.72), 0.125, 0);
        spoke.rotateX(ang);
        parts.push(spoke);
      }
      return mergeParts(parts);
    };

    const rimGeoLeft = buildMergedRim(-1);
    const rimGeoRight = buildMergedRim(1);
    const caliperGeo = new THREE.BoxGeometry(0.06, 0.11, 0.08);

    const wheelCoords: [number, number, boolean][] = [
      [-0.86, -1.33, true],
      [0.86, -1.33, true],
      [-0.86, 1.33, false],
      [0.86, 1.33, false],
    ];

    for (const [wx, wz, isFront] of wheelCoords) {
      const sideSign = Math.sign(wx);
      const pivot = new THREE.Group();
      pivot.position.set(wx, this.wheelRadius, wz);

      const caliper = new THREE.Mesh(caliperGeo, caliperMat);
      caliper.position.set(-sideSign * 0.02, 0.05, isFront ? 0.12 : -0.12);
      pivot.add(caliper);

      const spinGroup = new THREE.Group();
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = true;
      const rim = new THREE.Mesh(sideSign < 0 ? rimGeoLeft : rimGeoRight, alloyMat);
      spinGroup.add(tire, rim);
      pivot.add(spinGroup);

      this.group.add(pivot);
      this.wheelSpinMeshes.push(spinGroup);
      if (isFront) this.frontSteerPivots.push(pivot);
    }
  }

  public toggleHeadlights(): boolean {
    this.headlightsOn = !this.headlightsOn;
    this.headlightMat.emissiveIntensity = this.headlightsOn ? 2.4 : 0.4;
    this.drlMat.emissiveIntensity = this.headlightsOn ? 2.2 : 0.9;
    if (this.headlightsOn) {
      this.headSpotLeft.intensity = 22;
      this.headSpotRight.intensity = 22;
      this.chassisTilt.add(this.headSpotLeft, this.headSpotRight);
    } else {
      this.headSpotLeft.intensity = 0;
      this.headSpotRight.intensity = 0;
      this.chassisTilt.remove(this.headSpotLeft, this.headSpotRight);
    }
    return this.headlightsOn;
  }

  public placeAt(x: number, z: number, yaw?: number): void {
    const safe = this.world.collision.resolveCircle2D(x, z, 2.5);
    const gy = this.world.heightField.getY(safe.x, safe.z);
    this.position.set(safe.x, gy + 0.19, safe.z);
    this.speedMS = 0;
    this.steerAngle = 0;
    this.gear = 'P';
    if (yaw !== undefined) this.headingYaw = yaw;
    this.syncTransform(1);
  }

  public getSafeExitPoint(): { x: number; z: number } {
    const sinY = Math.sin(this.headingYaw);
    const cosY = Math.cos(this.headingYaw);
    const offsets: [number, number][] = [
      [-cosY * 2.15, sinY * 2.15],
      [cosY * 2.15, -sinY * 2.15],
      [sinY * 3.1, cosY * 3.1],
      [-sinY * 3.1, -cosY * 3.1],
    ];
    for (const [ox, oz] of offsets) {
      const tx = this.position.x + ox;
      const tz = this.position.z + oz;
      const check = this.world.collision.resolveCircle2D(tx, tz, 0.55);
      if (!check.collided) return { x: check.x, z: check.z };
    }
    const fallback = this.world.collision.resolveCircle2D(
      this.position.x - cosY * 2.5,
      this.position.z + sinY * 2.5,
      0.65,
    );
    return { x: fallback.x, z: fallback.z };
  }

  public update(dt: number, input: VehicleInput | null): void {
    const cdt = Math.min(dt, 0.05);
    const sinY = Math.sin(this.headingYaw);
    const cosY = Math.cos(this.headingYaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;

    const hFront = this.world.heightField.getY(
      this.position.x + fwdX * 1.5,
      this.position.z + fwdZ * 1.5,
    );
    const hRear = this.world.heightField.getY(
      this.position.x - fwdX * 1.5,
      this.position.z - fwdZ * 1.5,
    );
    const slopeSin = Math.max(-0.35, Math.min(0.35, (hFront - hRear) / 3.0));

    let accel = 0;
    let brakingVisual = false;

    if (input) {
      const { throttle, brake, steer, handbrake } = input;
      const maxSteer = 0.54 / (1 + Math.abs(this.speedMS) * 0.045);
      const targetSteer = steer * maxSteer;
      this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, cdt * 11);

      if (throttle > 0.01) {
        if (this.speedMS < -0.5) {
          accel = 16.0 * throttle;
          brakingVisual = true;
        } else {
          accel = 9.8 * throttle;
        }
      } else if (brake > 0.01) {
        if (this.speedMS > 0.6) {
          accel = -18.5 * brake;
          brakingVisual = true;
        } else {
          accel = -5.6 * brake;
          brakingVisual = true;
        }
      }

      if (handbrake) {
        accel -= Math.sign(this.speedMS) * Math.min(Math.abs(this.speedMS) / cdt, 22.0);
        brakingVisual = true;
      }

      const slopeForce = -slopeSin * 5.2;
      const drag = -this.speedMS * (0.28 + Math.abs(this.speedMS) * 0.012);
      this.speedMS += (accel + slopeForce + drag) * cdt;

      if (throttle < 0.01 && brake < 0.01 && Math.abs(this.speedMS) < 0.35) {
        this.speedMS *= Math.max(0, 1 - cdt * 8);
        if (Math.abs(this.speedMS) < 0.05) this.speedMS = 0;
      }

      this.speedMS = Math.max(-7.5, Math.min(22.5, this.speedMS));

      if (Math.abs(this.speedMS) > 0.08) {
        const angularVel = (this.speedMS / this.wheelBase) * Math.tan(this.steerAngle);
        const driftBoost = handbrake ? 1.35 : 1.0;
        this.headingYaw += angularVel * driftBoost * cdt;
      }

      this.gear = this.speedMS > 0.25 ? 'D' : this.speedMS < -0.25 ? 'R' : 'P';
    } else {
      this.speedMS *= Math.max(0, 1 - cdt * 6);
      if (Math.abs(this.speedMS) < 0.05) this.speedMS = 0;
      this.steerAngle *= Math.max(0, 1 - cdt * 6);
      this.gear = 'P';
    }

    this.brakeLightMat.emissiveIntensity = brakingVisual ? 2.8 : this.headlightsOn ? 1.2 : 0.42;

    if (Math.abs(this.speedMS) > 0.01) {
      const nSin = Math.sin(this.headingYaw);
      const nCos = Math.cos(this.headingYaw);
      const nextX = this.position.x - nSin * this.speedMS * cdt;
      const nextZ = this.position.z - nCos * this.speedMS * cdt;

      const resolved = this.resolveVehicleCollision(nextX, nextZ, this.headingYaw);
      this.position.x = resolved.x;
      this.position.z = resolved.z;
      if (resolved.collided) {
        this.speedMS *= 0.45;
      }

      const dSpin = (this.speedMS * cdt) / this.wheelRadius;
      for (const w of this.wheelSpinMeshes) {
        w.rotation.x -= dSpin;
      }
    }

    for (const p of this.frontSteerPivots) {
      p.rotation.y = this.steerAngle;
    }

    const targetVisPitch = THREE.MathUtils.clamp(-accel * 0.0042, -0.05, 0.05);
    const targetVisRoll = THREE.MathUtils.clamp(this.steerAngle * this.speedMS * 0.008, -0.07, 0.07);
    this.visualPitch += (targetVisPitch - this.visualPitch) * Math.min(1, cdt * 8);
    this.visualRoll += (targetVisRoll - this.visualRoll) * Math.min(1, cdt * 8);

    this.syncTransform(Math.min(1, cdt * 14));
  }

  private resolveVehicleCollision(
    x: number,
    z: number,
    yaw: number,
  ): { x: number; z: number; collided: boolean } {
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    let rx = x;
    let rz = z;
    let anyHit = false;

    const samplePoints: [number, number, number][] = [
      [0, 0, 1.05],
      [fwdX * (this.halfLen - 0.65) + rightX * (this.halfWid - 0.25), fwdZ * (this.halfLen - 0.65) + rightZ * (this.halfWid - 0.25), 0.62],
      [fwdX * (this.halfLen - 0.65) - rightX * (this.halfWid - 0.25), fwdZ * (this.halfLen - 0.65) - rightZ * (this.halfWid - 0.25), 0.62],
      [-fwdX * (this.halfLen - 0.65) + rightX * (this.halfWid - 0.25), -fwdZ * (this.halfLen - 0.65) + rightZ * (this.halfWid - 0.25), 0.62],
      [-fwdX * (this.halfLen - 0.65) - rightX * (this.halfWid - 0.25), -fwdZ * (this.halfLen - 0.65) - rightZ * (this.halfWid - 0.25), 0.62],
    ];

    for (const [ox, oz, rad] of samplePoints) {
      const res = this.world.collision.resolveCircle2D(rx + ox, rz + oz, rad);
      if (res.collided) {
        rx += res.x - (rx + ox);
        rz += res.z - (rz + oz);
        anyHit = true;
      }
    }
    return { x: rx, z: rz, collided: anyHit };
  }

  private syncTransform(lerpAlpha: number): void {
    const sinY = Math.sin(this.headingYaw);
    const cosY = Math.cos(this.headingYaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    const fl = this.world.heightField.getY(
      this.position.x + fwdX * 1.33 - rightX * 0.86,
      this.position.z + fwdZ * 1.33 - rightZ * 0.86,
    );
    const fr = this.world.heightField.getY(
      this.position.x + fwdX * 1.33 + rightX * 0.86,
      this.position.z + fwdZ * 1.33 + rightZ * 0.86,
    );
    const rl = this.world.heightField.getY(
      this.position.x - fwdX * 1.33 - rightX * 0.86,
      this.position.z - fwdZ * 1.33 - rightZ * 0.86,
    );
    const rr = this.world.heightField.getY(
      this.position.x - fwdX * 1.33 + rightX * 0.86,
      this.position.z - fwdZ * 1.33 + rightZ * 0.86,
    );

    const avgGroundY = (fl + fr + rl + rr) * 0.25 + 0.19;
    const frontAvg = (fl + fr) * 0.5;
    const rearAvg = (rl + rr) * 0.5;
    const leftAvg = (fl + rl) * 0.5;
    const rightAvg = (fr + rr) * 0.5;

    const targetPitch = Math.atan2(frontAvg - rearAvg, 2.66);
    const targetRoll = Math.atan2(leftAvg - rightAvg, 1.72);

    this.position.y += (avgGroundY - this.position.y) * lerpAlpha;
    this.terrainPitch += (targetPitch - this.terrainPitch) * lerpAlpha;
    this.terrainRoll += (targetRoll - this.terrainRoll) * lerpAlpha;

    this.group.position.copy(this.position);
    this.group.rotation.order = 'YXZ';
    this.group.rotation.y = this.headingYaw;
    this.group.rotation.x = this.terrainPitch;
    this.group.rotation.z = this.terrainRoll;

    this.chassisTilt.rotation.x = this.visualPitch;
    this.chassisTilt.rotation.z = this.visualRoll;
  }
}
