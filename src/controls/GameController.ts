import * as THREE from 'three';
import { WorldManager } from '../world/WorldManager';
import type { BuiltBuildingInfo } from '../world/BuildingBuilder';
import { Character } from '../entities/Character';
import { Vehicle } from '../entities/Vehicle';

export type PlayMode = 'character' | 'car' | 'aerial';

export interface ActiveTelemetry {
  mode: PlayMode;
  x: number;
  z: number;
  yaw: number;
  nearCar: boolean;
  distToCarM: number;
  speedKmh: number;
  gear: 'P' | 'D' | 'R';
  headlightsOn: boolean;
  isRunning: boolean;
}

/**
 * Unified desktop + mobile touch gameplay controller managing:
 *  - Third-person animated Character (walk, run, jump, building collisions)
 *  - Drivable AZ-34 Vehicle (enter/exit, slope physics, lights, chase camera)
 *  - Free Aerial Drone view (V toggle) + short-click OSM building inspector
 */
export class GameController {
  public mode: PlayMode = 'character';
  public readonly character: Character;
  public readonly vehicle: Vehicle;
  public readonly cameraPosition = new THREE.Vector3();

  private lastGroundMode: 'character' | 'car' = 'character';

  // Camera orbit angles (shared cleanly across Character / Car chase / Aerial)
  private camYaw = 0.23;
  private camPitch = -0.22;
  private orbitUserCooldown = 0;

  // Aerial drone position & altitude
  private readonly dronePos = new THREE.Vector3(300, 88, 72);
  private droneAltAboveGround = 44;

  // Input states
  private readonly keys = new Set<string>();
  private dragging = false;
  private dragPointerId: number | null = null;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private movedPx = 0;

  // Mobile touch input states
  private joyX = 0;
  private joyY = 0;
  private touchSprint = false;
  private touchJump = false;
  private touchGas = 0;
  private touchBrake = 0;
  private touchSteer = 0;
  private touchHandbrake = false;
  private touchVertical = 0;

  private readonly world: WorldManager;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;
  private readonly onModeChange?: (mode: PlayMode) => void;
  private readonly onPickBuilding?: (info: BuiltBuildingInfo | null) => void;
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly smoothLookAt = new THREE.Vector3();

  constructor(
    world: WorldManager,
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    skyEnvMap: THREE.Texture | null,
    onModeChange?: (mode: PlayMode) => void,
    onPickBuilding?: (info: BuiltBuildingInfo | null) => void,
  ) {
    this.world = world;
    this.camera = camera;
    this.domElement = domElement;
    this.onModeChange = onModeChange;
    this.onPickBuilding = onPickBuilding;

    // Spawn on real Azərbaycan pr. near İcra Hakimiyyəti & Mədəniyyət Evi (car parked 5.6 m ahead)
    this.character = new Character(world, 307.2, 68.5, 0.23);
    this.vehicle = new Vehicle(world, 309.4, 63.2, 0.23, skyEnvMap);

    world.root.add(this.character.group);
    world.root.add(this.vehicle.group);

    this.smoothLookAt.set(
      this.character.position.x,
      this.character.position.y + 1.5,
      this.character.position.z,
    );
    this.syncImmediateCamera();

    this.bindDesktopEvents();
    this.bindMobileControls();
  }

  public isNearCar(): boolean {
    const dx = this.character.position.x - this.vehicle.position.x;
    const dz = this.character.position.z - this.vehicle.position.z;
    return Math.hypot(dx, dz) <= 6.5;
  }

  public getDistanceToCar(): number {
    return Math.hypot(
      this.character.position.x - this.vehicle.position.x,
      this.character.position.z - this.vehicle.position.z,
    );
  }

  /** Context-aware vehicle action: Enter car if nearby, Exit if driving, or Summon car if far on foot. */
  public triggerCarAction(): void {
    if (this.mode === 'car') {
      this.exitCar();
      return;
    }
    if (this.mode === 'aerial') {
      this.setMode('car');
      return;
    }
    if (this.isNearCar()) {
      this.enterCar();
    } else {
      // Summon parked car safely 6 m in front/right of player on foot
      const sinY = Math.sin(this.character.facingYaw);
      const cosY = Math.cos(this.character.facingYaw);
      const tx = this.character.position.x - sinY * 5.8 + cosY * 2.2;
      const tz = this.character.position.z - cosY * 5.8 - sinY * 2.2;
      this.vehicle.placeAt(tx, tz, this.character.facingYaw);
    }
  }

  public enterCar(): void {
    this.mode = 'car';
    this.lastGroundMode = 'car';
    this.character.setVisible(false);
    this.camYaw = this.vehicle.headingYaw;
    this.camPitch = -0.22;
    this.orbitUserCooldown = 0;
    this.onModeChange?.('car');
  }

  public exitCar(): void {
    const exit = this.vehicle.getSafeExitPoint();
    this.character.placeAt(exit.x, exit.z, this.vehicle.headingYaw);
    this.character.setVisible(true);
    this.mode = 'character';
    this.lastGroundMode = 'character';
    this.camPitch = -0.22;
    this.onModeChange?.('character');
  }

  public setMode(next: PlayMode): void {
    if (this.mode === next) return;
    if (next === 'aerial') {
      if (this.mode === 'character' || this.mode === 'car') {
        this.lastGroundMode = this.mode;
      }
      const anchor = this.mode === 'car' ? this.vehicle.position : this.character.position;
      const gy = this.world.heightField.getY(anchor.x, anchor.z);
      const top = this.world.collision.getBuildingTopAt(anchor.x, anchor.z);
      this.droneAltAboveGround = 44;
      this.dronePos.set(anchor.x, Math.max(gy + this.droneAltAboveGround, (top ?? gy) + 14), anchor.z);
      this.camPitch = -0.45;
      this.mode = 'aerial';
      this.onModeChange?.('aerial');
    } else if (next === 'car') {
      this.enterCar();
    } else {
      if (this.mode === 'car') {
        this.exitCar();
      } else {
        this.mode = 'character';
        this.lastGroundMode = 'character';
        this.character.setVisible(true);
        this.camPitch = -0.22;
        this.onModeChange?.('character');
      }
    }
  }

  public toggleDroneMode(): void {
    if (this.mode === 'aerial') {
      this.setMode(this.lastGroundMode);
    } else {
      this.setMode('aerial');
    }
  }

  public toggleHeadlights(): boolean {
    return this.vehicle.toggleHeadlights();
  }

  public jumpTo(x: number, z: number): void {
    const [cx, cz] = this.world.clampPlayable(x, z);
    if (this.mode === 'aerial') {
      const [ox, oz] = this.world.clampPlayable(cx - 28, cz + 32);
      const ogy = this.world.heightField.getY(ox, oz);
      const top = this.world.collision.getBuildingTopAt(ox, oz);
      this.droneAltAboveGround = 38;
      this.dronePos.set(ox, Math.max(ogy + this.droneAltAboveGround, (top ?? ogy) + 12), oz);
      this.camYaw = Math.atan2(-(cx - ox), -(cz - oz));
      this.camPitch = -0.5;
      return;
    }

    if (this.mode === 'car') {
      const safe = this.world.collision.resolveCircle2D(cx, cz, 3.6);
      const yaw = safe.collided ? Math.atan2(-(cx - safe.x), -(cz - safe.z)) : this.vehicle.headingYaw;
      this.vehicle.placeAt(safe.x, safe.z, yaw);
      this.camYaw = yaw;
      this.syncImmediateCamera();
      return;
    }

    // Character mode: place character outside walls facing landmark, and park car conveniently nearby
    const safeChar = this.world.collision.resolveCircle2D(cx, cz, 3.0);
    const faceYaw = safeChar.collided
      ? Math.atan2(-(cx - safeChar.x), -(cz - safeChar.z))
      : this.character.facingYaw;
    this.character.placeAt(safeChar.x, safeChar.z, faceYaw);
    this.camYaw = faceYaw;

    // Park car ~7.5 m beside the player so driving from any landmark is immediate
    const sinY = Math.sin(faceYaw);
    const cosY = Math.cos(faceYaw);
    this.vehicle.placeAt(safeChar.x + cosY * 6.5 + sinY * 3.0, safeChar.z - sinY * 6.5 + cosY * 3.0, faceYaw);
    this.syncImmediateCamera();
  }

  public getTelemetry(): ActiveTelemetry {
    const active =
      this.mode === 'car'
        ? this.vehicle.position
        : this.mode === 'character'
          ? this.character.position
          : this.dronePos;
    const yaw =
      this.mode === 'car'
        ? this.vehicle.headingYaw
        : this.mode === 'character'
          ? this.character.facingYaw
          : this.camYaw;

    return {
      mode: this.mode,
      x: active.x,
      z: active.z,
      yaw,
      nearCar: this.isNearCar(),
      distToCarM: this.getDistanceToCar(),
      speedKmh: Math.round(Math.abs(this.vehicle.speedMS) * 3.6),
      gear: this.vehicle.gear,
      headlightsOn: this.vehicle.headlightsOn,
      isRunning: this.mode === 'character' && this.character.speed > 4.2,
    };
  }

  public update(dt: number, elapsedSec: number): void {
    const cdt = Math.min(dt, 0.06);
    if (this.orbitUserCooldown > 0) {
      this.orbitUserCooldown = Math.max(0, this.orbitUserCooldown - cdt);
    }

    if (this.mode === 'character') {
      let mf = -this.joyY;
      let mr = this.joyX;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) mf += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) mf -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mr += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mr -= 1;

      const sprint =
        this.touchSprint ||
        this.keys.has('ShiftLeft') ||
        this.keys.has('ShiftRight') ||
        Math.hypot(this.joyX, this.joyY) > 0.88;
      const jump = this.touchJump || this.keys.has('Space');

      this.character.update(
        cdt,
        { moveForward: mf, moveRight: mr, cameraYaw: this.camYaw, sprint, jump },
        elapsedSec,
      );
      this.vehicle.update(cdt, null);
      this.updateThirdPersonCamera(cdt, this.character.position, 1.55, 5.2, 58);
    } else if (this.mode === 'car') {
      let throttle = this.touchGas;
      let brake = this.touchBrake;
      let steer = this.touchSteer;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) throttle = 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) brake = 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steer += 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steer -= 1;
      steer = Math.max(-1, Math.min(1, steer));
      const handbrake = this.touchHandbrake || this.keys.has('Space');

      this.vehicle.update(cdt, { throttle, brake, steer, handbrake });
      // Keep hidden character synced with car
      this.character.position.copy(this.vehicle.position);

      // Gently auto-follow car heading while driving unless user is manually orbiting
      if (this.orbitUserCooldown <= 0 && !this.dragging && Math.abs(this.vehicle.speedMS) > 0.6) {
        const desiredYaw =
          this.vehicle.speedMS >= 0 ? this.vehicle.headingYaw : this.vehicle.headingYaw + Math.PI;
        let dYaw = desiredYaw - this.camYaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        this.camYaw += dYaw * Math.min(1, cdt * 3.8);
      }

      const speedFov = 58 + Math.min(8, Math.abs(this.vehicle.speedMS) * 0.38);
      this.updateThirdPersonCamera(cdt, this.vehicle.position, 1.9, 7.6, speedFov);
    } else {
      // Aerial Drone mode
      this.vehicle.update(cdt, null);
      this.updateDrone(cdt);
    }

    this.cameraPosition.copy(this.camera.position);
  }

  private updateThirdPersonCamera(
    dt: number,
    targetPos: THREE.Vector3,
    targetHeight: number,
    distance: number,
    targetFov: number,
  ): void {
    // Clamp pitch nicely for third-person orbit
    this.camPitch = Math.max(-1.05, Math.min(0.32, this.camPitch));

    const lookTargetX = targetPos.x;
    const lookTargetY = targetPos.y + targetHeight;
    const lookTargetZ = targetPos.z;

    const lerpA = Math.min(1, dt * 11);
    this.smoothLookAt.x += (lookTargetX - this.smoothLookAt.x) * lerpA;
    this.smoothLookAt.y += (lookTargetY - this.smoothLookAt.y) * lerpA;
    this.smoothLookAt.z += (lookTargetZ - this.smoothLookAt.z) * lerpA;

    const cosP = Math.cos(this.camPitch);
    const sinP = Math.sin(this.camPitch);
    const sinY = Math.sin(this.camYaw);
    const cosY = Math.cos(this.camYaw);

    // Camera sits behind target along (+sinY, -sinP, +cosY)
    let desiredX = this.smoothLookAt.x + sinY * cosP * distance;
    let desiredY = this.smoothLookAt.y - sinP * distance;
    let desiredZ = this.smoothLookAt.z + cosY * cosP * distance;

    // Prevent camera from clipping inside buildings or below Copernicus DEM terrain
    const resolvedCam = this.world.collision.resolveCircle2D(desiredX, desiredZ, 0.7, desiredY);
    desiredX = resolvedCam.x;
    desiredZ = resolvedCam.z;
    const minGroundY = this.world.heightField.getY(desiredX, desiredZ) + 0.75;
    if (desiredY < minGroundY) desiredY = minGroundY;

    this.camera.position.lerp(new THREE.Vector3(desiredX, desiredY, desiredZ), Math.min(1, dt * 14));
    this.camera.lookAt(this.smoothLookAt);

    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 5);
      this.camera.updateProjectionMatrix();
    }
  }

  private syncImmediateCamera(): void {
    const pos = this.mode === 'car' ? this.vehicle.position : this.character.position;
    const dist = this.mode === 'car' ? 7.6 : 5.2;
    const h = this.mode === 'car' ? 1.9 : 1.55;
    this.smoothLookAt.set(pos.x, pos.y + h, pos.z);
    const cosP = Math.cos(this.camPitch);
    const sinP = Math.sin(this.camPitch);
    const cx = this.smoothLookAt.x + Math.sin(this.camYaw) * cosP * dist;
    const cz = this.smoothLookAt.z + Math.cos(this.camYaw) * cosP * dist;
    const cy = Math.max(this.world.heightField.getY(cx, cz) + 0.8, this.smoothLookAt.y - sinP * dist);
    this.camera.position.set(cx, cy, cz);
    this.camera.lookAt(this.smoothLookAt);
  }

  private updateDrone(dt: number): void {
    let forward = -this.joyY;
    let strafe = this.joyX;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forward -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) strafe += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) strafe -= 1;

    const len = Math.hypot(forward, strafe);
    if (len > 1) {
      forward /= len;
      strafe /= len;
    }

    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const speed = sprint ? 65 : 26;
    const sinY = Math.sin(this.camYaw);
    const cosY = Math.cos(this.camYaw);

    const rawX = this.dronePos.x + (-sinY * forward + cosY * strafe) * speed * dt;
    const rawZ = this.dronePos.z + (-cosY * forward - sinY * strafe) * speed * dt;

    let vertical = this.touchVertical;
    if (this.keys.has('Space') || this.keys.has('KeyE')) vertical += 1;
    if (this.keys.has('KeyC') || this.keys.has('KeyQ')) vertical -= 1;
    this.droneAltAboveGround = Math.max(
      6,
      Math.min(280, this.droneAltAboveGround + vertical * (sprint ? 55 : 28) * dt),
    );

    const resolved = this.world.collision.resolveCircle2D(rawX, rawZ, 1.2, this.dronePos.y);
    this.dronePos.x = resolved.x;
    this.dronePos.z = resolved.z;
    const gy = this.world.heightField.getY(resolved.x, resolved.z);
    const roofTop = this.world.collision.getBuildingTopAt(resolved.x, resolved.z);
    const targetY = Math.max(roofTop !== null ? roofTop + 2.5 : gy + 5, gy + this.droneAltAboveGround);
    this.dronePos.y += (targetY - this.dronePos.y) * Math.min(1, dt * 10);

    this.camera.position.copy(this.dronePos);
    this.euler.set(this.camPitch, this.camYaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(this.euler);

    if (Math.abs(this.camera.fov - 58) > 0.05) {
      this.camera.fov += (58 - this.camera.fov) * Math.min(1, dt * 6);
      this.camera.updateProjectionMatrix();
    }
  }

  private bindDesktopEvents(): void {
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      this.keys.add(e.code);
      if (e.code === 'KeyV') {
        this.toggleDroneMode();
      } else if (e.code === 'KeyF' || (e.code === 'KeyE' && this.mode !== 'aerial')) {
        this.triggerCarAction();
      } else if (e.code === 'KeyL') {
        this.toggleHeadlights();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.dragging = false;
      this.dragPointerId = null;
      this.touchGas = 0;
      this.touchBrake = 0;
      this.touchSteer = 0;
      this.touchSprint = false;
      this.touchJump = false;
      this.touchHandbrake = false;
    });

    this.domElement.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      this.dragging = true;
      this.dragPointerId = e.pointerId;
      this.pointerDownX = e.clientX;
      this.pointerDownY = e.clientY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.movedPx = 0;
      this.domElement.setPointerCapture(e.pointerId);
    });

    this.domElement.addEventListener('pointermove', (e) => {
      if (!this.dragging || e.pointerId !== this.dragPointerId) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.movedPx += Math.hypot(dx, dy);

      const sens = e.pointerType === 'touch' ? 0.0046 : 0.003;
      this.camYaw -= dx * sens;
      this.camPitch = Math.max(-1.42, Math.min(0.6, this.camPitch - dy * sens));
      this.orbitUserCooldown = 2.4;
    });

    const endDrag = (e: PointerEvent) => {
      if (e.pointerId !== this.dragPointerId) return;
      const wasTap =
        this.movedPx < 6 &&
        Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY) < 6;
      this.dragging = false;
      this.dragPointerId = null;

      if (wasTap && this.onPickBuilding) {
        const rect = this.domElement.getBoundingClientRect();
        this.ndc.set(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1,
        );
        this.raycaster.setFromCamera(this.ndc, this.camera);
        const picked = this.world.collision.pickBuildingByRay(this.raycaster.ray);
        this.onPickBuilding(picked);
      }
    };
    this.domElement.addEventListener('pointerup', endDrag);
    this.domElement.addEventListener('pointercancel', endDrag);

    this.domElement.addEventListener(
      'wheel',
      (e) => {
        if (this.mode !== 'aerial') return;
        e.preventDefault();
        this.droneAltAboveGround = Math.max(
          6,
          Math.min(280, this.droneAltAboveGround + Math.sign(e.deltaY) * 8),
        );
      },
      { passive: false },
    );
  }

  private bindMobileControls(): void {
    // 1. Virtual analog joystick (used on foot & in drone)
    const base = document.getElementById('mobile-joystick');
    const knob = document.getElementById('mobile-joystick-knob');
    if (base && knob) {
      let activeId: number | null = null;
      const maxR = 42;

      const updateKnob = (clientX: number, clientY: number) => {
        const rect = base.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        let dx = clientX - cx;
        let dy = clientY - cy;
        const d = Math.hypot(dx, dy);
        if (d > maxR) {
          dx = (dx / d) * maxR;
          dy = (dy / d) * maxR;
        }
        knob.style.transform = `translate(${dx}px, ${dy}px)`;
        this.joyX = dx / maxR;
        this.joyY = dy / maxR;
      };

      base.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        activeId = e.pointerId;
        base.setPointerCapture(e.pointerId);
        updateKnob(e.clientX, e.clientY);
      });

      base.addEventListener('pointermove', (e) => {
        if (e.pointerId !== activeId) return;
        e.stopPropagation();
        updateKnob(e.clientX, e.clientY);
      });

      const reset = (e: PointerEvent) => {
        if (e.pointerId !== activeId) return;
        activeId = null;
        this.joyX = 0;
        this.joyY = 0;
        knob.style.transform = 'translate(0px, 0px)';
      };
      base.addEventListener('pointerup', reset);
      base.addEventListener('pointercancel', reset);
    }

    // Helper for hold-style touch buttons
    const bindHold = (id: string, onDown: () => void, onUp: () => void) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        el.classList.add('pressed');
        onDown();
      });
      const release = (e: Event) => {
        e.stopPropagation();
        el.classList.remove('pressed');
        onUp();
      };
      el.addEventListener('pointerup', release);
      el.addEventListener('pointerleave', release);
      el.addEventListener('pointercancel', release);
    };

    // Pedestrian mobile buttons
    bindHold('btn-touch-sprint', () => { this.touchSprint = true; }, () => { this.touchSprint = false; });
    bindHold('btn-touch-jump', () => { this.touchJump = true; }, () => { this.touchJump = false; });

    // Driving mobile steering & pedals
    bindHold('btn-steer-left', () => { this.touchSteer = 1; }, () => { if (this.touchSteer > 0) this.touchSteer = 0; });
    bindHold('btn-steer-right', () => { this.touchSteer = -1; }, () => { if (this.touchSteer < 0) this.touchSteer = 0; });
    bindHold('btn-gas', () => { this.touchGas = 1; }, () => { this.touchGas = 0; });
    bindHold('btn-brake', () => { this.touchBrake = 1; }, () => { this.touchBrake = 0; });
    bindHold('btn-handbrake', () => { this.touchHandbrake = true; }, () => { this.touchHandbrake = false; });

    // Drone vertical controls
    bindHold('btn-alt-up', () => { this.touchVertical = 1; }, () => { if (this.touchVertical > 0) this.touchVertical = 0; });
    bindHold('btn-alt-down', () => { this.touchVertical = -1; }, () => { if (this.touchVertical < 0) this.touchVertical = 0; });
  }
}
