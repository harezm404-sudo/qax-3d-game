import * as THREE from 'three';
import { WorldManager } from '../world/WorldManager';

export interface VehicleInput {
  throttle: number; // [0..1]
  brake: number;    // [0..1] (also reverse when stopped)
  steer: number;    // [-1..1] (+1 left, -1 right)
  handbrake: boolean;
}

/**
 * Stylized true-scale modern crossover/sedan (4.4 m x 1.85 m x 1.52 m) with authentic Qax AZ-34 plate,
 * slope-aware arcade physics on Copernicus DEM, 4-wheel terrain pitch/roll alignment,
 * spinning & steering wheels, headlights, brake lights, and multi-corner building collision.
 */
export class Vehicle {
  public readonly group = new THREE.Group();
  public readonly position = new THREE.Vector3();
  public headingYaw = 0.23;
  public speedMS = 0; // Forward signed speed in m/s (-7 .. +22)
  public steerAngle = 0;
  public headlightsOn = false;
  public gear: 'P' | 'D' | 'R' = 'P';

  private readonly chassisTilt = new THREE.Group();
  private readonly wheelSpinMeshes: THREE.Object3D[] = [];
  private readonly frontSteerPivots: THREE.Group[] = [];
  private readonly brakeLightMat: THREE.MeshStandardMaterial;
  private readonly headlightMat: THREE.MeshStandardMaterial;
  private readonly headSpotLeft: THREE.SpotLight;
  private readonly headSpotRight: THREE.SpotLight;
  private readonly world: WorldManager;

  // Dynamic suspension body roll / squat smoothing
  private visualPitch = 0;
  private visualRoll = 0;
  private terrainPitch = 0;
  private terrainRoll = 0;

  private readonly halfLen = 2.2;
  private readonly halfWid = 0.94;
  private readonly wheelRadius = 0.34;
  private readonly wheelBase = 2.64;

  constructor(world: WorldManager, startX: number, startZ: number, startYaw = 0.23) {
    this.world = world;
    this.headingYaw = startYaw;
    const safe = world.collision.resolveCircle2D(startX, startZ, 2.2);
    const gy = world.heightField.getY(safe.x, safe.z);
    this.position.set(safe.x, gy + 0.22, safe.z);

    this.brakeLightMat = new THREE.MeshStandardMaterial({
      color: '#9c1b1b',
      emissive: '#380505',
      emissiveIntensity: 0.6,
      roughness: 0.3,
    });
    this.headlightMat = new THREE.MeshStandardMaterial({
      color: '#eef5fb',
      emissive: '#fff4d2',
      emissiveIntensity: 0.25,
      roughness: 0.15,
    });

    this.headSpotLeft = new THREE.SpotLight('#fff4d8', 0, 48, 0.56, 0.45, 1.4);
    this.headSpotRight = new THREE.SpotLight('#fff4d8', 0, 48, 0.56, 0.45, 1.4);

    this.buildCarMesh();
    this.group.position.copy(this.position);
    this.group.rotation.y = this.headingYaw;
    this.group.name = 'drivable_car_az34';
  }

  private createPlateTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#f7f8fa';
    ctx.fillRect(0, 0, 256, 64);
    ctx.strokeStyle = '#1b1d20';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 252, 60);

    // Azerbaijan flag strip on left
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

    // Qax regional code 34!
    ctx.fillStyle = '#14171a';
    ctx.font = '800 34px monospace, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('34-AA-034', 46, 34);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildCarMesh(): void {
    this.group.add(this.chassisTilt);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: '#dce2e8',
      roughness: 0.28,
      metalness: 0.55,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: '#25292e',
      roughness: 0.78,
      metalness: 0.15,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: '#1e2c36',
      roughness: 0.12,
      metalness: 0.35,
    });
    const tireMat = new THREE.MeshStandardMaterial({ color: '#1e2022', roughness: 0.88 });
    const rimMat = new THREE.MeshStandardMaterial({ color: '#c4ccd4', roughness: 0.32, metalness: 0.78 });
    const plateMat = new THREE.MeshStandardMaterial({ map: this.createPlateTexture(), roughness: 0.4 });

    // Ground soft shadow under chassis
    const underShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.05, 4.55),
      new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.32, depthWrite: false }),
    );
    underShadow.rotation.x = -Math.PI / 2;
    underShadow.position.y = 0.04;
    this.group.add(underShadow);

    // Lower bumper & side skirts
    const lowerHull = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.24, 4.38), trimMat);
    lowerHull.position.y = 0.4;
    lowerHull.castShadow = true;
    this.chassisTilt.add(lowerHull);

    // Main sculpted lower body (-Z is front of car)
    const mainBody = new THREE.Mesh(new THREE.BoxGeometry(1.84, 0.48, 4.3), bodyMat);
    mainBody.position.y = 0.72;
    mainBody.castShadow = true;
    mainBody.receiveShadow = true;
    this.chassisTilt.add(mainBody);

    // Slightly tapered front hood slope
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.12, 1.25), bodyMat);
    hood.position.set(0, 0.96, -1.42);
    hood.rotation.x = 0.08;
    hood.castShadow = true;
    this.chassisTilt.add(hood);

    // Cabin roof & greenhouse
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.54, 2.25), bodyMat);
    cabin.position.set(0, 1.22, 0.22);
    cabin.castShadow = true;
    cabin.receiveShadow = true;
    this.chassisTilt.add(cabin);

    // Sloped front windshield + rear glass + side windows
    const frontGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.44, 0.68), glassMat);
    frontGlass.position.set(0, 1.22, -0.92);
    frontGlass.rotation.x = -0.46;
    frontGlass.rotation.y = Math.PI;
    this.chassisTilt.add(frontGlass);

    const rearGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 0.54), glassMat);
    rearGlass.position.set(0, 1.23, 1.355);
    rearGlass.rotation.x = 0.25;
    this.chassisTilt.add(rearGlass);

    const sideWinL = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.36, 1.92), glassMat);
    sideWinL.position.set(0, 1.23, 0.22);
    this.chassisTilt.add(sideWinL);

    // Roof rails
    for (const sx of [-0.62, 0.62]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 1.85), trimMat);
      rail.position.set(sx, 1.52, 0.24);
      this.chassisTilt.add(rail);
    }

    // Side mirrors
    for (const sx of [-0.98, 0.98]) {
      const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.11, 0.14), bodyMat);
      mirror.position.set(sx, 1.02, -0.68);
      this.chassisTilt.add(mirror);
    }

    // Front grille & headlights
    const grille = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.24, 0.06), trimMat);
    grille.position.set(0, 0.68, -2.16);
    this.chassisTilt.add(grille);

    for (const sx of [-0.64, 0.64]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.08), this.headlightMat);
      hl.position.set(sx, 0.76, -2.14);
      this.chassisTilt.add(hl);

      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.16, 0.08), this.brakeLightMat);
      tl.position.set(sx, 0.8, 2.15);
      this.chassisTilt.add(tl);
    }

    // Front & rear AZ 34-AA-034 license plates
    const frontPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.13), plateMat);
    frontPlate.position.set(0, 0.45, -2.205);
    frontPlate.rotation.y = Math.PI;
    this.chassisTilt.add(frontPlate);

    const rearPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.13), plateMat);
    rearPlate.position.set(0, 0.56, 2.195);
    this.chassisTilt.add(rearPlate);

    // Night/tunnel headlight SpotLights (toggled with L)
    this.headSpotLeft.position.set(-0.62, 0.82, -2.15);
    this.headSpotRight.position.set(0.62, 0.82, -2.15);
    const targetL = new THREE.Object3D();
    targetL.position.set(-0.6, 0.15, -18);
    const targetR = new THREE.Object3D();
    targetR.position.set(0.6, 0.15, -18);
    this.chassisTilt.add(this.headSpotLeft, targetL, this.headSpotRight, targetR);
    this.headSpotLeft.target = targetL;
    this.headSpotRight.target = targetR;

    // 4 Articulated Wheels (Front: steering + spinning, Rear: spinning)
    const wheelCoords: [number, number, boolean][] = [
      [-0.88, -1.32, true],
      [0.88, -1.32, true],
      [-0.88, 1.32, false],
      [0.88, 1.32, false],
    ];
    const tireGeo = new THREE.CylinderGeometry(this.wheelRadius, this.wheelRadius, 0.24, 16);
    tireGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.21, 0.21, 0.255, 10);
    rimGeo.rotateZ(Math.PI / 2);
    const spokeGeo = new THREE.BoxGeometry(0.27, 0.34, 0.05);

    for (const [wx, wz, isFront] of wheelCoords) {
      const pivot = new THREE.Group();
      pivot.position.set(wx, this.wheelRadius, wz);

      const spinGroup = new THREE.Group();
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = true;
      const rim = new THREE.Mesh(rimGeo, rimMat);
      const spoke1 = new THREE.Mesh(spokeGeo, trimMat);
      const spoke2 = new THREE.Mesh(spokeGeo, trimMat);
      spoke2.rotation.x = Math.PI / 2;
      spinGroup.add(tire, rim, spoke1, spoke2);
      pivot.add(spinGroup);

      this.group.add(pivot);
      this.wheelSpinMeshes.push(spinGroup);
      if (isFront) this.frontSteerPivots.push(pivot);
    }
  }

  public toggleHeadlights(): boolean {
    this.headlightsOn = !this.headlightsOn;
    this.headlightMat.emissiveIntensity = this.headlightsOn ? 1.8 : 0.25;
    const spotIntensity = this.headlightsOn ? 18 : 0;
    this.headSpotLeft.intensity = spotIntensity;
    this.headSpotRight.intensity = spotIntensity;
    return this.headlightsOn;
  }

  public placeAt(x: number, z: number, yaw?: number): void {
    const safe = this.world.collision.resolveCircle2D(x, z, 2.5);
    const gy = this.world.heightField.getY(safe.x, safe.z);
    this.position.set(safe.x, gy + 0.22, safe.z);
    this.speedMS = 0;
    this.steerAngle = 0;
    this.gear = 'P';
    if (yaw !== undefined) this.headingYaw = yaw;
    this.syncTransform(1);
  }

  /** Compute a safe character exit coordinate beside the driver door (fallback to right/rear if blocked). */
  public getSafeExitPoint(): { x: number; z: number } {
    const sinY = Math.sin(this.headingYaw);
    const cosY = Math.cos(this.headingYaw);
    // Right vector in Three.js for headingYaw is (cosY, -sinY); Driver (left) is (-cosY, sinY)
    const offsets: [number, number][] = [
      [-cosY * 2.1, sinY * 2.1],
      [cosY * 2.1, -sinY * 2.1],
      [sinY * 3.1, cosY * 3.1],
      [-sinY * 3.1, -cosY * 3.1],
    ];
    for (const [ox, oz] of offsets) {
      const tx = this.position.x + ox;
      const tz = this.position.z + oz;
      const check = this.world.collision.resolveCircle2D(tx, tz, 0.55);
      if (!check.collided) return { x: check.x, z: check.z };
    }
    const fallback = this.world.collision.resolveCircle2D(this.position.x - cosY * 2.5, this.position.z + sinY * 2.5, 0.65);
    return { x: fallback.x, z: fallback.z };
  }

  public update(dt: number, input: VehicleInput | null): void {
    const cdt = Math.min(dt, 0.05);
    const sinY = Math.sin(this.headingYaw);
    const cosY = Math.cos(this.headingYaw);
    // Forward direction is (-sinY, -cosY)
    const fwdX = -sinY;
    const fwdZ = -cosY;

    // Sample road slope along car forward axis (real Copernicus DEM foothill gravity!)
    const hFront = this.world.heightField.getY(this.position.x + fwdX * 1.5, this.position.z + fwdZ * 1.5);
    const hRear = this.world.heightField.getY(this.position.x - fwdX * 1.5, this.position.z - fwdZ * 1.5);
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
          accel = 16.0 * throttle; // Braking out of reverse
          brakingVisual = true;
        } else {
          accel = 9.8 * throttle;
        }
      } else if (brake > 0.01) {
        if (this.speedMS > 0.6) {
          accel = -18.5 * brake; // Active braking
          brakingVisual = true;
        } else {
          accel = -5.6 * brake; // Reverse gear
          brakingVisual = true;
        }
      }

      if (handbrake) {
        accel -= Math.sign(this.speedMS) * Math.min(Math.abs(this.speedMS) / cdt, 22.0);
        brakingVisual = true;
      }

      // Gravity along Qax's 5% hillslope + rolling/aerodynamic drag
      const slopeForce = -slopeSin * 5.2;
      const drag = -this.speedMS * (0.28 + Math.abs(this.speedMS) * 0.012);
      this.speedMS += (accel + slopeForce + drag) * cdt;

      // Auto-hold gentle stop when pedals are released at crawl speed
      if (throttle < 0.01 && brake < 0.01 && Math.abs(this.speedMS) < 0.35) {
        this.speedMS *= Math.max(0, 1 - cdt * 8);
        if (Math.abs(this.speedMS) < 0.05) this.speedMS = 0;
      }

      this.speedMS = Math.max(-7.5, Math.min(22.5, this.speedMS)); // ~81 km/h top speed

      // Bicycle-model turning rate
      if (Math.abs(this.speedMS) > 0.08) {
        const angularVel = (this.speedMS / this.wheelBase) * Math.tan(this.steerAngle);
        const driftBoost = handbrake ? 1.35 : 1.0;
        this.headingYaw += angularVel * driftBoost * cdt;
      }

      this.gear = this.speedMS > 0.25 ? 'D' : this.speedMS < -0.25 ? 'R' : 'P';
    } else {
      // Parked: smoothly settle to standstill
      this.speedMS *= Math.max(0, 1 - cdt * 6);
      if (Math.abs(this.speedMS) < 0.05) this.speedMS = 0;
      this.steerAngle *= Math.max(0, 1 - cdt * 6);
      this.gear = 'P';
    }

    // Brake light glow response
    this.brakeLightMat.emissiveIntensity = brakingVisual ? 2.6 : this.headlightsOn ? 1.1 : 0.35;

    // Advance car position & resolve 4-corner OBB collision against OSM buildings
    if (Math.abs(this.speedMS) > 0.01) {
      const nSin = Math.sin(this.headingYaw);
      const nCos = Math.cos(this.headingYaw);
      const nextX = this.position.x - nSin * this.speedMS * cdt;
      const nextZ = this.position.z - nCos * this.speedMS * cdt;

      const resolved = this.resolveVehicleCollision(nextX, nextZ, this.headingYaw);
      this.position.x = resolved.x;
      this.position.z = resolved.z;
      if (resolved.collided) {
        // Gentle impact speed loss so car bumps & slides cleanly without sticking
        this.speedMS *= 0.45;
      }

      // Spin all 4 wheels accurately by distance traveled
      const dSpin = (this.speedMS * cdt) / this.wheelRadius;
      for (const w of this.wheelSpinMeshes) {
        w.rotation.x -= dSpin;
      }
    }

    // Turn front wheels visually
    for (const p of this.frontSteerPivots) {
      p.rotation.y = this.steerAngle;
    }

    // Subtle suspension pitch (accel squat / brake dive) & cornering roll
    const targetVisPitch = THREE.MathUtils.clamp(-accel * 0.0045, -0.055, 0.055);
    const targetVisRoll = THREE.MathUtils.clamp(this.steerAngle * this.speedMS * 0.0085, -0.075, 0.075);
    this.visualPitch += (targetVisPitch - this.visualPitch) * Math.min(1, cdt * 8);
    this.visualRoll += (targetVisRoll - this.visualRoll) * Math.min(1, cdt * 8);

    this.syncTransform(Math.min(1, cdt * 14));
  }

  /** Multi-point collision check at front/rear corners + center so car corners never poke into walls. */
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

  /** Seat all 4 tires on Copernicus DEM terrain and conform chassis pitch & roll smoothly. */
  private syncTransform(lerpAlpha: number): void {
    const sinY = Math.sin(this.headingYaw);
    const cosY = Math.cos(this.headingYaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    const fl = this.world.heightField.getY(this.position.x + fwdX * 1.32 - rightX * 0.88, this.position.z + fwdZ * 1.32 - rightZ * 0.88);
    const fr = this.world.heightField.getY(this.position.x + fwdX * 1.32 + rightX * 0.88, this.position.z + fwdZ * 1.32 + rightZ * 0.88);
    const rl = this.world.heightField.getY(this.position.x - fwdX * 1.32 - rightX * 0.88, this.position.z - fwdZ * 1.32 - rightZ * 0.88);
    const rr = this.world.heightField.getY(this.position.x - fwdX * 1.32 + rightX * 0.88, this.position.z - fwdZ * 1.32 + rightZ * 0.88);

    const avgGroundY = (fl + fr + rl + rr) * 0.25 + 0.21;
    const frontAvg = (fl + fr) * 0.5;
    const rearAvg = (rl + rr) * 0.5;
    const leftAvg = (fl + rl) * 0.5;
    const rightAvg = (fr + rr) * 0.5;

    const targetPitch = Math.atan2(frontAvg - rearAvg, 2.64);
    const targetRoll = Math.atan2(leftAvg - rightAvg, 1.76);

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
