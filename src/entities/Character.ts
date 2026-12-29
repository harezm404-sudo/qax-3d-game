import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WorldManager } from '../world/WorldManager';

function mergeCharParts(parts: THREE.BufferGeometry[], keepUv = false): THREE.BufferGeometry {
  const norm: THREE.BufferGeometry[] = [];
  for (const raw of parts) {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    for (const k of Object.keys(g.attributes)) {
      if (k === 'position' || k === 'normal') continue;
      if (keepUv && k === 'uv') continue;
      g.deleteAttribute(k);
    }
    if (keepUv && !g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    }
    norm.push(g);
    raw.dispose();
  }
  const merged = mergeGeometries(norm, false)!;
  for (const g of norm) g.dispose();
  merged.computeBoundingSphere();
  return merged;
}

function tf(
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
  geo.applyMatrix4(
    new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
      new THREE.Vector3(sx, sy, sz),
    ),
  );
  return geo;
}

export interface CharacterInput {
  moveForward: number;
  moveRight: number;
  cameraYaw: number;
  sprint: boolean;
  jump: boolean;
}

/**
 * Anatomically proportioned (1.78 m) sculpted third-person human character built with
 * LatheGeometry organic torso/limbs/head, curved ExtrudeGeometry sneakers & rucksack,
 * procedural woven fabric & facial textures, and 2-segment bending knees & elbows.
 */
export class Character {
  public readonly group = new THREE.Group();
  public readonly position = new THREE.Vector3();
  public facingYaw = 0.23;
  public speed = 0;
  public isGrounded = true;
  public readonly radius = 0.45;

  private verticalVel = 0;
  private gaitPhase = 0;
  private jumpWasPressed = false;

  // Full hierarchical articulated skeleton
  private readonly hipsPivot = new THREE.Group();
  private readonly torsoPivot = new THREE.Group();
  private readonly headPivot = new THREE.Group();
  private readonly leftShoulder = new THREE.Group();
  private readonly rightShoulder = new THREE.Group();
  private readonly leftElbow = new THREE.Group();
  private readonly rightElbow = new THREE.Group();
  private readonly leftHip = new THREE.Group();
  private readonly rightHip = new THREE.Group();
  private readonly leftKnee = new THREE.Group();
  private readonly rightKnee = new THREE.Group();
  private readonly leftFoot = new THREE.Group();
  private readonly rightFoot = new THREE.Group();
  private readonly world: WorldManager;

  constructor(world: WorldManager, startX: number, startZ: number, startYaw = 0.23) {
    this.world = world;
    this.facingYaw = startYaw;
    const safe = world.collision.resolveCircle2D(startX, startZ, this.radius + 0.3);
    const gy = world.heightField.getY(safe.x, safe.z);
    this.position.set(safe.x, gy + 0.16, safe.z);

    this.buildAnatomicalRig();
    this.group.position.copy(this.position);
    this.group.rotation.y = this.facingYaw;
    this.group.name = 'player_character';
  }

  private createFabricTexture(baseHex: string, weaveAlpha: number, addZipper = false): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 256, 256);

    // Subtle woven textile micro-grid
    ctx.fillStyle = `rgba(255,255,255,${weaveAlpha})`;
    for (let y = 0; y < 256; y += 4) {
      ctx.fillRect(0, y, 256, 1);
    }
    ctx.fillStyle = `rgba(0,0,0,${weaveAlpha * 1.15})`;
    for (let x = 0; x < 256; x += 4) {
      ctx.fillRect(x, 0, 1, 256);
    }

    if (addZipper) {
      // Subtle tailored seam shading + center zipper placket (Lathe angle 0 faces +X; rotated so front is -Z)
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(124, 0, 8, 256);
      ctx.fillStyle = 'rgba(210,214,220,0.55)';
      for (let y = 6; y < 256; y += 8) {
        ctx.fillRect(127, y, 2, 4);
      }
      // Subtle breast seam & waist stitch
      ctx.strokeStyle = 'rgba(0,0,0,0.18)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 96);
      ctx.lineTo(256, 96);
      ctx.moveTo(0, 224);
      ctx.lineTo(256, 224);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createFaceTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;

    // Warm realistic skin gradient
    const bg = ctx.createLinearGradient(0, 0, 0, 256);
    bg.addColorStop(0, '#dba986');
    bg.addColorStop(0.5, '#e2b493');
    bg.addColorStop(1, '#cf9c7a');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 256, 256);

    // Subtle cheek warmth & jaw contour
    const cheekL = ctx.createRadialGradient(96, 152, 4, 96, 152, 26);
    cheekL.addColorStop(0, 'rgba(205, 118, 98, 0.22)');
    cheekL.addColorStop(1, 'rgba(205, 118, 98, 0)');
    ctx.fillStyle = cheekL;
    ctx.fillRect(60, 120, 72, 64);

    const cheekR = ctx.createRadialGradient(160, 152, 4, 160, 152, 26);
    cheekR.addColorStop(0, 'rgba(205, 118, 98, 0.22)');
    cheekR.addColorStop(1, 'rgba(205, 118, 98, 0)');
    ctx.fillStyle = cheekR;
    ctx.fillRect(124, 120, 72, 64);

    // Facial features centered around U=0.5 (x=128)
    // Eyebrows
    ctx.strokeStyle = '#2d231d';
    ctx.lineWidth = 4.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(92, 112);
    ctx.quadraticCurveTo(106, 106, 118, 112);
    ctx.moveTo(138, 112);
    ctx.quadraticCurveTo(150, 106, 164, 112);
    ctx.stroke();

    // Eyes (sclera + dark brown iris + crisp highlight)
    for (const ex of [105, 151]) {
      ctx.fillStyle = '#f4f2ee';
      ctx.beginPath();
      ctx.ellipse(ex, 126, 9, 5.2, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#332419';
      ctx.beginPath();
      ctx.arc(ex, 126, 4.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#120d0a';
      ctx.beginPath();
      ctx.arc(ex, 126, 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex - 1.5, 124.5, 1.3, 0, Math.PI * 2);
      ctx.fill();

      // Upper eyelid crease
      ctx.strokeStyle = 'rgba(42, 30, 24, 0.72)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ex, 127, 9.5, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
    }

    // Subtle nose shadow & natural lips
    ctx.fillStyle = 'rgba(135, 88, 64, 0.25)';
    ctx.beginPath();
    ctx.ellipse(128, 150, 8, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#9e6253';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(116, 172);
    ctx.quadraticCurveTo(128, 176, 140, 172);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /** Sculpt a contoured tapered anatomical segment using LatheGeometry from top (y=0) down to -length. */
  private createLimbLathe(
    radii: [number, number][], // [yFrac 0..1 from top to bottom, radius]
    length: number,
    scaleX = 1,
    scaleZ = 1,
    segments = 14,
  ): THREE.BufferGeometry {
    const pts = radii.map(([t, r]) => new THREE.Vector2(Math.max(0.004, r), -t * length));
    const geo = new THREE.LatheGeometry(pts, segments);
    if (scaleX !== 1 || scaleZ !== 1) {
      geo.scale(scaleX, 1, scaleZ);
    }
    geo.computeVertexNormals();
    return geo;
  }

  /** Sculpt a sleek curved modern sneaker profile using ExtrudeGeometry (toe facing -Z). */
  private createSneakerMesh(
    upperMat: THREE.Material,
    soleMat: THREE.Material,
    accentMat: THREE.Material,
  ): THREE.Group {
    const shoe = new THREE.Group();

    // Side profile of sneaker in (z: -0.17 toe .. +0.10 heel, y: 0..0.11)
    const upperShape = new THREE.Shape();
    upperShape.moveTo(-0.165, 0.024);
    upperShape.quadraticCurveTo(-0.155, 0.056, -0.095, 0.068);
    upperShape.quadraticCurveTo(-0.04, 0.092, 0.015, 0.102);
    upperShape.lineTo(0.072, 0.096);
    upperShape.quadraticCurveTo(0.096, 0.072, 0.094, 0.024);
    upperShape.lineTo(-0.165, 0.024);

    const upperGeo = new THREE.ExtrudeGeometry(upperShape, {
      depth: 0.076,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.014,
      bevelSegments: 3,
      curveSegments: 10,
    });
    upperGeo.translate(0, 0, -0.038);
    upperGeo.rotateY(-Math.PI / 2);
    const upper = new THREE.Mesh(upperGeo, upperMat);
    upper.castShadow = true;
    shoe.add(upper);

    // Sculpted white rubber outsole
    const soleShape = new THREE.Shape();
    soleShape.moveTo(-0.172, 0.0);
    soleShape.lineTo(0.098, 0.0);
    soleShape.quadraticCurveTo(0.104, 0.016, 0.096, 0.028);
    soleShape.lineTo(-0.164, 0.026);
    soleShape.quadraticCurveTo(-0.178, 0.012, -0.172, 0.0);

    const soleGeo = new THREE.ExtrudeGeometry(soleShape, {
      depth: 0.084,
      bevelEnabled: true,
      bevelThickness: 0.014,
      bevelSize: 0.008,
      bevelSegments: 2,
      curveSegments: 8,
    });
    soleGeo.translate(0, 0, -0.042);
    soleGeo.rotateY(-Math.PI / 2);
    const sole = new THREE.Mesh(soleGeo, soleMat);
    shoe.add(sole);

    // Subtle ankle collar cushion
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.014, 6, 12), accentMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0.098, 0.028);
    shoe.add(collar);

    return shoe;
  }

  private buildAnatomicalRig(): void {
    const jacketMat = new THREE.MeshStandardMaterial({
      map: this.createFabricTexture('#2c4438', 0.045, true),
      roughness: 0.84,
      metalness: 0.03,
    });
    const sleeveMat = new THREE.MeshStandardMaterial({
      map: this.createFabricTexture('#2c4438', 0.045, false),
      roughness: 0.84,
      metalness: 0.03,
    });
    const sweaterMat = new THREE.MeshStandardMaterial({
      map: this.createFabricTexture('#e6e0d4', 0.05, false),
      roughness: 0.9,
    });
    const pantsMat = new THREE.MeshStandardMaterial({
      map: this.createFabricTexture('#2b333d', 0.055, false),
      roughness: 0.88,
    });
    const beltMat = new THREE.MeshStandardMaterial({ color: '#3b291d', roughness: 0.65 });
    const buckleMat = new THREE.MeshStandardMaterial({ color: '#c8cfd6', metalness: 0.85, roughness: 0.25 });
    const skinMat = new THREE.MeshStandardMaterial({ color: '#deb08e', roughness: 0.64 });
    const faceMat = new THREE.MeshStandardMaterial({
      map: this.createFaceTexture(),
      roughness: 0.62,
    });
    const hairMat = new THREE.MeshStandardMaterial({ color: '#211b17', roughness: 0.78 });
    const shoeUpperMat = new THREE.MeshStandardMaterial({ color: '#2a2e33', roughness: 0.72 });
    const shoeSoleMat = new THREE.MeshStandardMaterial({ color: '#ebe9e2', roughness: 0.8 });
    const packMat = new THREE.MeshStandardMaterial({
      map: this.createFabricTexture('#6f4f35', 0.06, false),
      roughness: 0.85,
    });
    const packStrapMat = new THREE.MeshStandardMaterial({ color: '#3c2b1e', roughness: 0.8 });

    // Soft radial contact shadow under feet
    const sc = document.createElement('canvas');
    sc.width = 64;
    sc.height = 64;
    const sctx = sc.getContext('2d')!;
    const sg = sctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    sg.addColorStop(0, 'rgba(0,0,0,0.42)');
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    sctx.fillStyle = sg;
    sctx.fillRect(0, 0, 64, 64);
    const shadowDisc = new THREE.Mesh(
      new THREE.PlaneGeometry(0.9, 0.9),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }),
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.03;
    this.group.add(shadowDisc);

    // -------------------------------------------------------------------------
    // 1. PELVIS & HIPS ROOT (y = 0.93 m)
    // -------------------------------------------------------------------------
    this.hipsPivot.position.y = 0.93;
    this.group.add(this.hipsPivot);

    const pelvisGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.06, -0.09),
        new THREE.Vector2(0.145, -0.05),
        new THREE.Vector2(0.158, 0.01),
        new THREE.Vector2(0.152, 0.07),
        new THREE.Vector2(0.138, 0.09),
      ],
      16,
    );
    pelvisGeo.scale(1.16, 1, 0.78);
    const pelvis = new THREE.Mesh(pelvisGeo, pantsMat);
    pelvis.castShadow = true;
    this.hipsPivot.add(pelvis);

    // Contoured leather waist belt + metallic buckle
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.154, 0.157, 0.04, 16), beltMat);
    belt.scale.set(1.16, 1, 0.79);
    belt.position.y = 0.065;
    this.hipsPivot.add(belt);

    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.042, 0.018), buckleMat);
    buckle.position.set(0, 0.065, -0.125);
    this.hipsPivot.add(buckle);

    // -------------------------------------------------------------------------
    // 2. TWO-SEGMENT ARTICULATED LEGS (HIP -> THIGH -> KNEE -> CALF -> SCULPTED SNEAKER)
    // -------------------------------------------------------------------------
    const thighGeo = this.createLimbLathe(
      [
        [0.0, 0.092],
        [0.15, 0.096],
        [0.55, 0.082],
        [0.92, 0.068],
        [1.0, 0.062],
      ],
      0.42,
      0.95,
      1.04,
      14,
    );
    const calfGeo = this.createLimbLathe(
      [
        [0.0, 0.064],
        [0.24, 0.070],
        [0.58, 0.058],
        [0.94, 0.048],
        [1.0, 0.044],
      ],
      0.41,
      0.95,
      1.02,
      14,
    );

    const buildLeg = (sideX: number, hipPivot: THREE.Group, kneePivot: THREE.Group, footPivot: THREE.Group) => {
      hipPivot.position.set(sideX, -0.02, 0);
      this.hipsPivot.add(hipPivot);

      const thighMerged = mergeCharParts([new THREE.SphereGeometry(0.086, 10, 8), thighGeo.clone()], true);
      const thigh = new THREE.Mesh(thighMerged, pantsMat);
      thigh.castShadow = true;
      hipPivot.add(thigh);

      kneePivot.position.set(0, -0.42, 0);
      hipPivot.add(kneePivot);

      const calfMerged = mergeCharParts([new THREE.SphereGeometry(0.063, 10, 8), calfGeo.clone()], true);
      const calf = new THREE.Mesh(calfMerged, pantsMat);
      calf.castShadow = true;
      kneePivot.add(calf);

      footPivot.position.set(0, -0.49, 0.02);
      kneePivot.add(footPivot);
      footPivot.add(this.createSneakerMesh(shoeUpperMat, shoeSoleMat, sweaterMat));
    };

    buildLeg(-0.105, this.leftHip, this.leftKnee, this.leftFoot);
    buildLeg(0.105, this.rightHip, this.rightKnee, this.rightFoot);

    // -------------------------------------------------------------------------
    // 3. ANATOMICALLY CONTOURED TORSO, COLLAR & CURVED DAYPACK
    // -------------------------------------------------------------------------
    this.torsoPivot.position.y = 0.07;
    this.hipsPivot.add(this.torsoPivot);

    const torsoGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.145, -0.03),
        new THREE.Vector2(0.162, 0.02),
        new THREE.Vector2(0.148, 0.14),
        new THREE.Vector2(0.168, 0.30),
        new THREE.Vector2(0.184, 0.43),
        new THREE.Vector2(0.172, 0.50),
        new THREE.Vector2(0.095, 0.545),
        new THREE.Vector2(0.068, 0.56),
      ],
      18,
    );
    torsoGeo.scale(1.18, 1, 0.72);
    // LatheGeometry places U=0.5 (zipper) directly on -Z (front) by default
    const torsoMesh = new THREE.Mesh(torsoGeo, jacketMat);
    torsoMesh.castShadow = true;
    torsoMesh.receiveShadow = true;
    this.torsoPivot.add(torsoMesh);

    const innerNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.088, 0.08, 12), sweaterMat);
    innerNeck.position.y = 0.535;
    this.torsoPivot.add(innerNeck);

    const jacketCollar = new THREE.Mesh(new THREE.TorusGeometry(0.082, 0.024, 8, 14, Math.PI * 1.45), sleeveMat);
    jacketCollar.rotation.x = Math.PI / 2;
    jacketCollar.rotation.z = -Math.PI * 0.225;
    jacketCollar.position.set(0, 0.535, 0.01);
    this.torsoPivot.add(jacketCollar);

    const packShape = new THREE.Shape();
    packShape.moveTo(0.0, 0.0);
    packShape.quadraticCurveTo(0.11, -0.01, 0.14, 0.08);
    packShape.quadraticCurveTo(0.155, 0.26, 0.10, 0.34);
    packShape.quadraticCurveTo(0.04, 0.37, 0.0, 0.34);
    packShape.lineTo(0.0, 0.0);

    const packGeo = new THREE.ExtrudeGeometry(packShape, {
      depth: 0.22,
      bevelEnabled: true,
      bevelThickness: 0.032,
      bevelSize: 0.025,
      bevelSegments: 2,
      curveSegments: 8,
    });
    packGeo.translate(0, 0, -0.11);
    packGeo.rotateY(-Math.PI / 2);
    const backpack = new THREE.Mesh(packGeo, packMat);
    backpack.position.set(0, 0.14, 0.125);
    backpack.castShadow = true;
    this.torsoPivot.add(backpack);

    const strapParts: THREE.BufferGeometry[] = [
      tf(new THREE.CapsuleGeometry(0.05, 0.12, 3, 6), 0, 0.22, 0.265, 0, 0, Math.PI / 2),
    ];
    for (const sx of [-0.125, 0.125]) {
      const strapCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx, 0.44, 0.14),
        new THREE.Vector3(sx * 1.12, 0.51, 0.01),
        new THREE.Vector3(sx * 1.15, 0.34, -0.125),
        new THREE.Vector3(sx * 1.08, 0.16, 0.06),
      ]);
      strapParts.push(new THREE.TubeGeometry(strapCurve, 12, 0.015, 5, false));
    }
    this.torsoPivot.add(new THREE.Mesh(mergeCharParts(strapParts), packStrapMat));

    // -------------------------------------------------------------------------
    // 4. ANATOMICAL HEAD, FACE, SCULPTED NOSE/EARS & MODERN SWEPT HAIR
    // -------------------------------------------------------------------------
    this.headPivot.position.set(0, 0.56, 0);
    this.torsoPivot.add(this.headPivot);

    const headGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.004, 0.0),
        new THREE.Vector2(0.052, 0.02),
        new THREE.Vector2(0.088, 0.06),
        new THREE.Vector2(0.104, 0.12),
        new THREE.Vector2(0.108, 0.18),
        new THREE.Vector2(0.096, 0.23),
        new THREE.Vector2(0.058, 0.258),
        new THREE.Vector2(0.004, 0.268),
      ],
      18,
    );
    headGeo.scale(0.90, 0.92, 1.0);
    const headMesh = new THREE.Mesh(headGeo, faceMat);
    headMesh.position.y = 0.04;
    headMesh.castShadow = true;
    this.headPivot.add(headMesh);

    const skinExtras = mergeCharParts([
      tf(new THREE.CylinderGeometry(0.050, 0.060, 0.085, 10), 0, 0.032, 0),
      tf(new THREE.ConeGeometry(0.015, 0.038, 6), 0, 0.155, -0.100, -Math.PI * 0.42),
      tf(new THREE.SphereGeometry(0.022, 8, 6), -0.095, 0.162, 0.008, 0, 0, 0, 0.45, 1.15, 0.72),
      tf(new THREE.SphereGeometry(0.022, 8, 6), 0.095, 0.162, 0.008, 0, 0, 0, 0.45, 1.15, 0.72),
    ]);
    this.headPivot.add(new THREE.Mesh(skinExtras, skinMat));

    const hairMerged = mergeCharParts([
      tf(new THREE.SphereGeometry(0.108, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), 0, 0.184, 0.012, -0.16, 0, 0, 0.95, 1.02, 1.06),
      tf(new THREE.SphereGeometry(0.092, 10, 8), 0, 0.162, 0.044, 0, 0, 0, 0.92, 0.88, 0.70),
      tf(new THREE.CapsuleGeometry(0.026, 0.075, 3, 6), 0.01, 0.256, -0.052, 0, 0, Math.PI / 2 - 0.18),
    ]);
    const hairMesh = new THREE.Mesh(hairMerged, hairMat);
    hairMesh.castShadow = true;
    this.headPivot.add(hairMesh);

    // -------------------------------------------------------------------------
    // 5. TWO-SEGMENT ARTICULATED ARMS
    // -------------------------------------------------------------------------
    const upperArmGeo = this.createLimbLathe(
      [
        [0.0, 0.064],
        [0.2, 0.062],
        [0.65, 0.054],
        [1.0, 0.048],
      ],
      0.28,
      0.95,
      1.0,
      12,
    );
    const forearmGeo = this.createLimbLathe(
      [
        [0.0, 0.048],
        [0.25, 0.050],
        [0.85, 0.039],
        [1.0, 0.036],
      ],
      0.25,
      0.95,
      1.0,
      12,
    );

    const buildArm = (sideX: number, shoulder: THREE.Group, elbow: THREE.Group) => {
      shoulder.position.set(sideX, 0.455, 0);
      this.torsoPivot.add(shoulder);

      const upperMerged = mergeCharParts([new THREE.SphereGeometry(0.066, 10, 8), upperArmGeo.clone()], true);
      const upperArm = new THREE.Mesh(upperMerged, sleeveMat);
      upperArm.castShadow = true;
      shoulder.add(upperArm);

      elbow.position.set(0, -0.28, 0);
      shoulder.add(elbow);

      const foreMerged = mergeCharParts([new THREE.SphereGeometry(0.048, 8, 6), forearmGeo.clone()], true);
      const forearm = new THREE.Mesh(foreMerged, sleeveMat);
      forearm.castShadow = true;
      elbow.add(forearm);

      const palm = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 6), skinMat);
      palm.scale.set(0.62, 1.32, 0.92);
      palm.position.set(0, -0.295, -0.006);
      elbow.add(palm);
    };

    buildArm(-0.235, this.leftShoulder, this.leftElbow);
    buildArm(0.235, this.rightShoulder, this.rightElbow);
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public placeAt(x: number, z: number, yaw?: number): void {
    const safe = this.world.collision.resolveCircle2D(x, z, this.radius + 0.35);
    const gy = this.world.heightField.getY(safe.x, safe.z);
    this.position.set(safe.x, gy + 0.16, safe.z);
    this.verticalVel = 0;
    this.isGrounded = true;
    this.speed = 0;
    if (yaw !== undefined) this.facingYaw = yaw;
    this.group.position.copy(this.position);
    this.group.rotation.y = this.facingYaw;
  }

  public update(dt: number, input: CharacterInput, elapsedSec: number): void {
    const cdt = Math.min(dt, 0.06);
    let mf = input.moveForward;
    let mr = input.moveRight;
    const mag = Math.hypot(mf, mr);
    if (mag > 1) {
      mf /= mag;
      mr /= mag;
    }

    const throttle = Math.min(1, mag);
    const maxSpeed = input.sprint ? 6.8 : 2.8;
    const targetSpeed = throttle * maxSpeed;

    const accelRate = targetSpeed > this.speed ? 12 : 16;
    this.speed += (targetSpeed - this.speed) * Math.min(1, cdt * accelRate);
    if (this.speed < 0.02) this.speed = 0;

    if (throttle > 0.05) {
      const sinC = Math.sin(input.cameraYaw);
      const cosC = Math.cos(input.cameraYaw);
      const dirX = -sinC * mf + cosC * mr;
      const dirZ = -cosC * mf - sinC * mr;
      const targetYaw = Math.atan2(-dirX, -dirZ);

      let deltaYaw = targetYaw - this.facingYaw;
      while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
      while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
      this.facingYaw += deltaYaw * Math.min(1, cdt * 12);

      const nextX = this.position.x + dirX * this.speed * cdt;
      const nextZ = this.position.z + dirZ * this.speed * cdt;
      const resolved = this.world.collision.resolveCircle2D(nextX, nextZ, this.radius);
      this.position.x = resolved.x;
      this.position.z = resolved.z;
    }

    if (input.jump && !this.jumpWasPressed && this.isGrounded) {
      this.verticalVel = 6.4;
      this.isGrounded = false;
    }
    this.jumpWasPressed = input.jump;

    const groundY = this.world.heightField.getY(this.position.x, this.position.z) + 0.16;
    if (!this.isGrounded) {
      this.verticalVel -= 18.5 * cdt;
      this.position.y += this.verticalVel * cdt;
      if (this.position.y <= groundY) {
        this.position.y = groundY;
        this.verticalVel = 0;
        this.isGrounded = true;
      }
    } else {
      this.position.y += (groundY - this.position.y) * Math.min(1, cdt * 18);
    }

    this.group.position.copy(this.position);
    this.group.rotation.y = this.facingYaw;

    // -------------------------------------------------------------------------
    // LIFELIKE 2-SEGMENT WALK / SPRINT / JUMP / IDLE KINEMATICS (knees + elbows bend!)
    // -------------------------------------------------------------------------
    const runRatio = Math.min(1, this.speed / 6.2);
    const moveBlend = Math.min(1, this.speed / 1.4);

    if (this.speed > 0.12 && this.isGrounded) {
      this.gaitPhase += cdt * (5.6 + runRatio * 6.0);
      const pL = this.gaitPhase;
      const pR = this.gaitPhase + Math.PI;

      const hipAmp = (0.36 + runRatio * 0.48) * moveBlend;
      const armAmp = (0.32 + runRatio * 0.52) * moveBlend;

      // Hip flex/extension (+X swings leg forward toward -Z)
      this.leftHip.rotation.x = Math.sin(pL) * hipAmp;
      this.rightHip.rotation.x = Math.sin(pR) * hipAmp;

      // Natural anatomical knee bend (-X bends lower leg backward during swing & push-off)
      const kneeL = Math.max(0, Math.sin(pL - 0.85)) * (0.58 + runRatio * 0.85) * moveBlend;
      const kneeR = Math.max(0, Math.sin(pR - 0.85)) * (0.58 + runRatio * 0.85) * moveBlend;
      this.leftKnee.rotation.x = -kneeL;
      this.rightKnee.rotation.x = -kneeR;

      // Subtle ankle pitch leveling shoe cleanly
      this.leftFoot.rotation.x = kneeL * 0.35;
      this.rightFoot.rotation.x = kneeR * 0.35;

      // Counter-swinging arms with real bent elbows (+X bends forearm forward/up)
      this.leftShoulder.rotation.x = -Math.sin(pL) * armAmp;
      this.rightShoulder.rotation.x = -Math.sin(pR) * armAmp;
      this.leftShoulder.rotation.z = -0.07;
      this.rightShoulder.rotation.z = 0.07;

      const baseElbow = 0.24 + runRatio * 0.92;
      this.leftElbow.rotation.x = baseElbow + Math.max(0, -Math.sin(pL)) * 0.35 * moveBlend;
      this.rightElbow.rotation.x = baseElbow + Math.max(0, -Math.sin(pR)) * 0.35 * moveBlend;

      // Pelvis bob, torso forward sprint lean & subtle counter-twist
      this.hipsPivot.position.y = 0.93 + Math.abs(Math.cos(pL)) * (0.028 + runRatio * 0.042) * moveBlend;
      this.hipsPivot.rotation.y = Math.sin(pL) * 0.07 * moveBlend;
      this.torsoPivot.rotation.y = -Math.sin(pL) * 0.11 * moveBlend;
      this.torsoPivot.rotation.x = -(0.04 + runRatio * 0.15) * moveBlend;
      this.headPivot.rotation.x = (0.03 + runRatio * 0.10) * moveBlend;
    } else if (!this.isGrounded) {
      // Dynamic mid-air athletic tuck
      this.leftHip.rotation.x = 0.48;
      this.leftKnee.rotation.x = -0.68;
      this.rightHip.rotation.x = -0.22;
      this.rightKnee.rotation.x = -0.45;
      this.leftShoulder.rotation.x = 0.55;
      this.rightShoulder.rotation.x = 0.55;
      this.leftElbow.rotation.x = 0.65;
      this.rightElbow.rotation.x = 0.65;
      this.torsoPivot.rotation.x = -0.08;
    } else {
      // Natural relaxed standing posture with subtle breathing
      const damp = Math.min(1, cdt * 10);
      this.leftHip.rotation.x *= 1 - damp;
      this.rightHip.rotation.x *= 1 - damp;
      this.leftKnee.rotation.x *= 1 - damp;
      this.rightKnee.rotation.x *= 1 - damp;
      this.leftFoot.rotation.x *= 1 - damp;
      this.rightFoot.rotation.x *= 1 - damp;
      this.leftShoulder.rotation.x *= 1 - damp;
      this.rightShoulder.rotation.x *= 1 - damp;
      this.leftShoulder.rotation.z += (-0.06 - this.leftShoulder.rotation.z) * damp;
      this.rightShoulder.rotation.z += (0.06 - this.rightShoulder.rotation.z) * damp;
      this.leftElbow.rotation.x += (0.14 - this.leftElbow.rotation.x) * damp;
      this.rightElbow.rotation.x += (0.14 - this.rightElbow.rotation.x) * damp;
      this.hipsPivot.rotation.y *= 1 - damp;
      this.torsoPivot.rotation.y *= 1 - damp;
      this.torsoPivot.rotation.x *= 1 - damp;
      this.headPivot.rotation.x *= 1 - damp;
      this.hipsPivot.position.y = 0.93 + Math.sin(elapsedSec * 2.1) * 0.008;
      this.headPivot.rotation.y = Math.sin(elapsedSec * 0.65) * 0.06;
    }
  }
}
