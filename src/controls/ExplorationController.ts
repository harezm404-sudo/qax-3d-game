import * as THREE from 'three';
import { WorldManager } from '../world/WorldManager';
import type { BuiltBuildingInfo } from '../world/BuildingBuilder';

export type CameraMode = 'aerial' | 'walk';

export class ExplorationController {
  public mode: CameraMode = 'aerial';
  public readonly position = new THREE.Vector3(165, 84, 30);
  public yaw = -0.78; // Looking NE across Qax civic center (İcra Hakimiyyəti, Mədəniyyət Evi, Heydər Parkı & Caucasus foothills)
  public pitch = -0.36;
  public altitudeAboveGround = 44;

  private readonly keys = new Set<string>();
  private dragging = false;
  private dragPointerId: number | null = null;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private lastX = 0;
  private lastY = 0;
  private movedPx = 0;

  // Mobile virtual joystick vector [-1..1]
  private joyX = 0;
  private joyY = 0;
  private touchVertical = 0;

  private readonly world: WorldManager;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;
  private readonly onModeChange?: (mode: CameraMode) => void;
  private readonly onPickBuilding?: (info: BuiltBuildingInfo | null) => void;
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();

  constructor(
    world: WorldManager,
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    onModeChange?: (mode: CameraMode) => void,
    onPickBuilding?: (info: BuiltBuildingInfo | null) => void,
  ) {
    this.world = world;
    this.camera = camera;
    this.domElement = domElement;
    this.onModeChange = onModeChange;
    this.onPickBuilding = onPickBuilding;

    // Seat initial aerial view overlooking Qax's dense civic & historic building core
    const groundY = this.world.heightField.getY(this.position.x, this.position.z);
    this.position.y = groundY + this.altitudeAboveGround;

    this.bindDesktopEvents();
    this.bindMobileJoystick();
  }

  public setMode(next: CameraMode): void {
    if (this.mode === next) return;
    this.mode = next;
    if (next === 'walk') {
      // Ensure switching to Walk mode never drops the player inside a building footprint
      const safe = this.world.collision.resolveCircle2D(this.position.x, this.position.z, 1.2);
      this.position.x = safe.x;
      this.position.z = safe.z;
      const gy = this.world.heightField.getY(safe.x, safe.z);
      this.position.y = gy + 1.75;
      this.pitch = Math.max(-0.55, Math.min(0.4, Math.max(this.pitch, -0.05)));
    } else {
      const gy = this.world.heightField.getY(this.position.x, this.position.z);
      const top = this.world.collision.getBuildingTopAt(this.position.x, this.position.z);
      this.altitudeAboveGround = Math.max(36, this.altitudeAboveGround);
      this.position.y = Math.max(gy + this.altitudeAboveGround, (top ?? gy) + 12);
      this.pitch = Math.min(-0.22, this.pitch);
    }
    this.onModeChange?.(next);
  }

  public toggleMode(): void {
    this.setMode(this.mode === 'aerial' ? 'walk' : 'aerial');
  }

  public jumpTo(x: number, z: number, lookNorthEast = false): void {
    const [cx, cz] = this.world.clampPlayable(x, z);
    if (this.mode === 'walk') {
      // If target POI is inside a building, place player safely outside the wall facing the facade!
      const safe = this.world.collision.resolveCircle2D(cx, cz, 3.2);
      const gy = this.world.heightField.getY(safe.x, safe.z);
      this.position.set(safe.x, gy + 1.75, safe.z);
      if (safe.collided) {
        this.yaw = Math.atan2(-(cx - safe.x), -(cz - safe.z));
      }
      this.pitch = 0.04;
    } else {
      const [ox, oz] = this.world.clampPlayable(cx - 32, cz + 36);
      const ogy = this.world.heightField.getY(ox, oz);
      this.altitudeAboveGround = 36;
      const top = this.world.collision.getBuildingTopAt(ox, oz);
      this.position.set(ox, Math.max(ogy + this.altitudeAboveGround, (top ?? ogy) + 10), oz);
      this.yaw = Math.atan2(-(cx - ox), -(cz - oz));
      this.pitch = -0.5;
    }
    if (lookNorthEast) {
      this.yaw = -0.8;
    }
  }

  public update(dt: number): void {
    const clampedDt = Math.min(dt, 0.08);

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
    const speed =
      this.mode === 'walk'
        ? sprint
          ? 12.0
          : 5.0
        : sprint
          ? 65.0
          : 26.0;

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    const rawX = this.position.x + (fwdX * forward + rightX * strafe) * speed * clampedDt;
    const rawZ = this.position.z + (fwdZ * forward + rightZ * strafe) * speed * clampedDt;

    if (this.mode === 'walk') {
      // Real 2D spatial-hash building collision with smooth wall sliding
      const resolved = this.world.collision.resolveCircle2D(rawX, rawZ, 0.65);
      this.position.x = resolved.x;
      this.position.z = resolved.z;
      const groundY = this.world.heightField.getY(resolved.x, resolved.z);
      const targetY = groundY + 1.75;
      this.position.y += (targetY - this.position.y) * Math.min(1, clampedDt * 14);
    } else {
      let vertical = this.touchVertical;
      if (this.keys.has('Space') || this.keys.has('KeyE')) vertical += 1;
      if (this.keys.has('KeyC') || this.keys.has('KeyQ')) vertical -= 1;
      this.altitudeAboveGround = Math.max(
        6,
        Math.min(280, this.altitudeAboveGround + vertical * (sprint ? 55 : 28) * clampedDt),
      );
      // Prevent low-flying drone from clipping through building solids
      const resolved = this.world.collision.resolveCircle2D(rawX, rawZ, 1.2, this.position.y);
      this.position.x = resolved.x;
      this.position.z = resolved.z;
      const groundY = this.world.heightField.getY(resolved.x, resolved.z);
      const roofTop = this.world.collision.getBuildingTopAt(resolved.x, resolved.z);
      const minSafeY = roofTop !== null ? roofTop + 2.2 : groundY + 4;
      const targetY = Math.max(minSafeY, groundY + this.altitudeAboveGround);
      this.position.y += (targetY - this.position.y) * Math.min(1, clampedDt * 10);
    }

    this.camera.position.copy(this.position);
    this.euler.set(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(this.euler);
  }

  private bindDesktopEvents(): void {
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      this.keys.add(e.code);
      if (e.code === 'KeyV') {
        this.toggleMode();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.dragging = false;
      this.dragPointerId = null;
    });

    this.domElement.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      this.dragging = true;
      this.dragPointerId = e.pointerId;
      this.pointerDownX = e.clientX;
      this.pointerDownY = e.clientY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.movedPx = 0;
      this.domElement.setPointerCapture(e.pointerId);
    });

    this.domElement.addEventListener('pointermove', (e) => {
      if (!this.dragging || e.pointerId !== this.dragPointerId) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.movedPx += Math.hypot(dx, dy);

      const sens = e.pointerType === 'touch' ? 0.0042 : 0.0028;
      this.yaw -= dx * sens;
      this.pitch = Math.max(-1.42, Math.min(1.05, this.pitch - dy * sens));
    });

    const endDrag = (e: PointerEvent) => {
      if (e.pointerId !== this.dragPointerId) return;
      const wasTap = this.movedPx < 6 && Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY) < 6;
      this.dragging = false;
      this.dragPointerId = null;

      // Short click/tap on the 3D scene inspects the clicked OSM building!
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
        this.altitudeAboveGround = Math.max(
          6,
          Math.min(280, this.altitudeAboveGround + Math.sign(e.deltaY) * 8),
        );
      },
      { passive: false },
    );
  }

  private bindMobileJoystick(): void {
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

    const bindVertBtn = (id: string, dir: number) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.touchVertical = dir;
      });
      const stop = () => {
        if (this.touchVertical === dir) this.touchVertical = 0;
      };
      btn.addEventListener('pointerup', stop);
      btn.addEventListener('pointerleave', stop);
      btn.addEventListener('pointercancel', stop);
    };
    bindVertBtn('btn-alt-up', 1);
    bindVertBtn('btn-alt-down', -1);
  }
}
