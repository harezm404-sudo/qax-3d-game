import * as THREE from 'three';
import { WorldManager } from '../world/WorldManager';

export interface CharacterInput {
  moveForward: number; // [-1..1] relative to camera yaw
  moveRight: number;   // [-1..1] relative to camera yaw
  cameraYaw: number;
  sprint: boolean;
  jump: boolean;
}

/**
 * True-scale (1.76 m) articulated third-person pedestrian character.
 * Supports smooth walk/run blending, jumping with gravity, real Copernicus DEM terrain following,
 * and smooth sliding collision against all 74 OSM building footprints.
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

  // Articulated rig pivots
  private readonly hipsPivot = new THREE.Group();
  private readonly torsoPivot = new THREE.Group();
  private readonly headPivot = new THREE.Group();
  private readonly leftArm = new THREE.Group();
  private readonly rightArm = new THREE.Group();
  private readonly leftLeg = new THREE.Group();
  private readonly rightLeg = new THREE.Group();
  private readonly world: WorldManager;

  constructor(world: WorldManager, startX: number, startZ: number, startYaw = 0.23) {
    this.world = world;
    this.facingYaw = startYaw;
    const safe = world.collision.resolveCircle2D(startX, startZ, this.radius + 0.3);
    const gy = world.heightField.getY(safe.x, safe.z);
    this.position.set(safe.x, gy + 0.16, safe.z);

    this.buildVisualRig();
    this.group.position.copy(this.position);
    this.group.rotation.y = this.facingYaw;
    this.group.name = 'player_character';
  }

  private buildVisualRig(): void {
    const jacketMat = new THREE.MeshStandardMaterial({ color: '#2f4b3c', roughness: 0.78, metalness: 0.04 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: '#ece7dc', roughness: 0.85 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: '#2c3138', roughness: 0.86 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: '#1b1d20', roughness: 0.7 });
    const skinMat = new THREE.MeshStandardMaterial({ color: '#dfb191', roughness: 0.68 });
    const hairMat = new THREE.MeshStandardMaterial({ color: '#231e1b', roughness: 0.82 });
    const packMat = new THREE.MeshStandardMaterial({ color: '#7a583b', roughness: 0.8 });

    // Subtle ground contact blob shadow
    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.42, 16),
      new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.24, depthWrite: false }),
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.03;
    this.group.add(shadowDisc);

    // Hips root at ~0.88 m off ground
    this.hipsPivot.position.y = 0.88;
    this.group.add(this.hipsPivot);

    // Legs (pivoting from hips downward)
    const buildLeg = (sideX: number, pivot: THREE.Group) => {
      pivot.position.set(sideX, 0, 0);
      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.34, 4, 8), pantsMat);
      thigh.position.y = -0.24;
      thigh.castShadow = true;
      pivot.add(thigh);

      const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.072, 0.34, 4, 8), pantsMat);
      shin.position.y = -0.62;
      shin.castShadow = true;
      pivot.add(shin);

      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.09, 0.26), shoeMat);
      shoe.position.set(0, -0.83, -0.04);
      shoe.castShadow = true;
      pivot.add(shoe);
      this.hipsPivot.add(pivot);
    };
    buildLeg(-0.11, this.leftLeg);
    buildLeg(0.11, this.rightLeg);

    // Torso
    this.hipsPivot.add(this.torsoPivot);
    const jacket = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.23), jacketMat);
    jacket.position.y = 0.28;
    jacket.castShadow = true;
    jacket.receiveShadow = true;
    this.torsoPivot.add(jacket);

    // Subtle open-collar shirt front facing -Z (forward)
    const collar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.22, 0.03), shirtMat);
    collar.position.set(0, 0.44, -0.115);
    this.torsoPivot.add(collar);

    // Compact daypack on back (+Z) so third-person silhouette reads unmistakably forward
    const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 0.13), packMat);
    backpack.position.set(0, 0.31, 0.16);
    backpack.castShadow = true;
    this.torsoPivot.add(backpack);

    // Head & Hair
    this.headPivot.position.set(0, 0.62, 0);
    this.torsoPivot.add(this.headPivot);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 8), skinMat);
    neck.position.y = 0.02;
    this.headPivot.add(neck);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), skinMat);
    head.position.y = 0.15;
    head.scale.set(0.92, 1.04, 0.96);
    head.castShadow = true;
    this.headPivot.add(head);

    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.136, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.62),
      hairMat,
    );
    hair.position.set(0, 0.165, 0.01);
    hair.scale.set(0.94, 1.02, 1.0);
    this.headPivot.add(hair);

    // Arms (pivoting at shoulders)
    const buildArm = (sideX: number, pivot: THREE.Group) => {
      pivot.position.set(sideX, 0.51, 0);
      const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.38, 4, 8), jacketMat);
      sleeve.position.y = -0.24;
      sleeve.castShadow = true;
      pivot.add(sleeve);

      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), skinMat);
      hand.position.y = -0.5;
      pivot.add(hand);
      this.torsoPivot.add(pivot);
    };
    buildArm(-0.27, this.leftArm);
    buildArm(0.27, this.rightArm);
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public placeAt(x: number, z: number, yaw?: number): void {
    const safe = this.world.collision.resolveCircle2D(x, z, this.radius + 0.35);
    const gy = this.world.heightField.getY(safe.x, safe.z);
    this.position.set(safe.x, gy + 0.18, safe.z);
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

    // Smooth acceleration / deceleration
    const accelRate = targetSpeed > this.speed ? 12 : 16;
    this.speed += (targetSpeed - this.speed) * Math.min(1, cdt * accelRate);
    if (this.speed < 0.02) this.speed = 0;

    if (throttle > 0.05) {
      // Camera-relative world movement direction (-Z forward for yaw=0)
      const sinC = Math.sin(input.cameraYaw);
      const cosC = Math.cos(input.cameraYaw);
      const dirX = -sinC * mf + cosC * mr;
      const dirZ = -cosC * mf - sinC * mr;
      const targetYaw = Math.atan2(-dirX, -dirZ);

      // Shortest angular interpolation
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

    // Jump & gravity seated cleanly onto Copernicus DEM + road surface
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

    // Procedural walk / sprint / idle / jump limb animation
    const runRatio = Math.min(1, this.speed / 6.2);
    if (this.speed > 0.15 && this.isGrounded) {
      this.gaitPhase += cdt * (5.8 + runRatio * 6.2);
      const swing = Math.sin(this.gaitPhase) * (0.42 + runRatio * 0.45);
      this.leftLeg.rotation.x = swing;
      this.rightLeg.rotation.x = -swing;
      this.leftArm.rotation.x = -swing * 0.85;
      this.rightArm.rotation.x = swing * 0.85;
      this.hipsPivot.position.y = 0.88 + Math.abs(Math.cos(this.gaitPhase)) * (0.03 + runRatio * 0.04);
      this.torsoPivot.rotation.x = -(0.04 + runRatio * 0.14); // Subtle athletic forward lean while running
      this.torsoPivot.rotation.z = Math.sin(this.gaitPhase) * 0.04;
    } else if (!this.isGrounded) {
      this.leftLeg.rotation.x = 0.35;
      this.rightLeg.rotation.x = -0.25;
      this.leftArm.rotation.x = -0.5;
      this.rightArm.rotation.x = -0.5;
      this.torsoPivot.rotation.x = -0.06;
      this.torsoPivot.rotation.z = 0;
    } else {
      // Relaxed idle breathing
      const damp = Math.min(1, cdt * 10);
      this.leftLeg.rotation.x *= 1 - damp;
      this.rightLeg.rotation.x *= 1 - damp;
      this.leftArm.rotation.x *= 1 - damp;
      this.rightArm.rotation.x *= 1 - damp;
      this.torsoPivot.rotation.x *= 1 - damp;
      this.torsoPivot.rotation.z *= 1 - damp;
      this.hipsPivot.position.y = 0.88 + Math.sin(elapsedSec * 2.2) * 0.01;
    }
  }
}
