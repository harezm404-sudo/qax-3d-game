import { WorldManager } from '../world/WorldManager';

interface StreetLabelPlacement {
  name: string;
  x: number;
  z: number;
  angle: number;
  priority: number;
}

/**
 * High-DPI 2D Minimap + expandable Full Map modal displaying real Copernicus DEM shading,
 * parks, water, 74 OSM building footprints, all 202 OSM roads, and collision-free real OSM street names.
 */
export class Minimap {
  private readonly world: WorldManager;
  private readonly miniCanvas: HTMLCanvasElement;
  private readonly miniCtx: CanvasRenderingContext2D;
  private readonly fullCanvas: HTMLCanvasElement;
  private readonly fullCtx: CanvasRenderingContext2D;
  private readonly fullModal: HTMLElement;
  private readonly basemap: HTMLCanvasElement;
  private readonly baseSize = 1024;
  private readonly streetLabels: StreetLabelPlacement[] = [];
  private readonly onTeleport: (x: number, z: number) => void;

  private isFullOpen = false;
  private lastX = 0;
  private lastZ = 0;
  private lastYaw = 0;

  constructor(world: WorldManager, onTeleport: (x: number, z: number) => void) {
    this.world = world;
    this.onTeleport = onTeleport;

    this.miniCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
    this.miniCtx = this.miniCanvas.getContext('2d')!;
    this.fullCanvas = document.getElementById('fullmap-canvas') as HTMLCanvasElement;
    this.fullCtx = this.fullCanvas.getContext('2d')!;
    this.fullModal = document.getElementById('fullmap-modal') as HTMLElement;

    this.basemap = document.createElement('canvas');
    this.basemap.width = this.baseSize;
    this.basemap.height = this.baseSize;

    this.computeStreetLabels();
    this.renderBasemap();
    this.setupInteractions();
    this.resizeCanvases();
    window.addEventListener('resize', () => this.resizeCanvases());
  }

  private worldToBase(x: number, z: number): [number, number] {
    const half = this.world.meta.terrain.halfSizeM;
    return [((x + half) / (2 * half)) * this.baseSize, ((z + half) / (2 * half)) * this.baseSize];
  }

  private computeStreetLabels(): void {
    // Pick the longest central segment for each unique named OSM street so every street gets 1 crisp label
    const bestByStreet = new Map<string, { len: number; x: number; z: number; angle: number; priority: number }>();

    const hwPriority = (hw: string) =>
      hw === 'primary' ? 4 : hw === 'secondary' ? 3 : hw === 'tertiary' || hw === 'pedestrian' ? 2 : 1;

    for (const r of this.world.data.roads) {
      if (!r.name || r.points.length < 2) continue;
      // Total polyline length & midpoint segment
      let total = 0;
      const segs: { d: number; mx: number; mz: number; ang: number }[] = [];
      for (let i = 0; i < r.points.length - 1; i++) {
        const [x0, z0] = r.points[i];
        const [x1, z1] = r.points[i + 1];
        const d = Math.hypot(x1 - x0, z1 - z0);
        if (d < 1) continue;
        total += d;
        let ang = Math.atan2(z1 - z0, x1 - x0);
        if (ang > Math.PI / 2) ang -= Math.PI;
        if (ang < -Math.PI / 2) ang += Math.PI;
        segs.push({ d, mx: (x0 + x1) * 0.5, mz: (z0 + z1) * 0.5, ang });
      }
      if (segs.length === 0) continue;

      let acc = 0;
      let mid = segs[0];
      for (const s of segs) {
        acc += s.d;
        if (acc >= total * 0.5) {
          mid = s;
          break;
        }
      }

      const prev = bestByStreet.get(r.name);
      const prio = hwPriority(r.highway);
      if (!prev || prio > prev.priority || (prio === prev.priority && total > prev.len)) {
        bestByStreet.set(r.name, { len: total, x: mid.mx, z: mid.mz, angle: mid.ang, priority: prio });
      }
    }

    this.streetLabels.push(
      ...[...bestByStreet.entries()]
        .map(([name, info]) => ({ name, x: info.x, z: info.z, angle: info.angle, priority: info.priority }))
        .sort((a, b) => b.priority - a.priority),
    );
  }

  private renderBasemap(): void {
    const ctx = this.basemap.getContext('2d')!;
    const s = this.baseSize;
    const half = this.world.meta.terrain.halfSizeM;
    const minE = this.world.meta.terrain.minElevM;
    const spanE = Math.max(1, this.world.meta.terrain.maxElevM - minE);

    // 1. Subtle topographic elevation shading from Copernicus DEM GLO-30
    const step = 4;
    for (let py = 0; py < s; py += step) {
      const z = -half + (py / s) * 2 * half;
      for (let px = 0; px < s; px += step) {
        const x = -half + (px / s) * 2 * half;
        const elev = this.world.heightField.getElevationM(x, z);
        const t = (elev - minE) / spanE;
        // Contour ring accent every 10 m
        const contour = Math.abs((elev % 10) - 5) > 4.65 ? -6 : 0;
        const r = Math.round(35 + t * 18 + contour);
        const g = Math.round(42 + t * 16 + contour);
        const b = Math.round(37 + t * 12 + contour);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(px, py, step, step);
      }
    }

    // 2. Parks & green areas
    for (const park of this.world.data.areas.parks) {
      if (park.points.length < 3) continue;
      ctx.beginPath();
      park.points.forEach(([x, z], i) => {
        const [u, v] = this.worldToBase(x, z);
        if (i === 0) ctx.moveTo(u, v);
        else ctx.lineTo(u, v);
      });
      ctx.closePath();
      ctx.fillStyle = park.kind === 'stadium' ? 'rgba(92, 148, 86, 0.55)' : 'rgba(72, 128, 82, 0.45)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(130, 185, 132, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // 3. Water ponds & channels
    ctx.strokeStyle = 'rgba(84, 166, 200, 0.7)';
    ctx.lineWidth = 2;
    for (const ww of this.world.data.areas.waterways) {
      if (ww.points.length < 2) continue;
      ctx.beginPath();
      ww.points.forEach(([x, z], i) => {
        const [u, v] = this.worldToBase(x, z);
        if (i === 0) ctx.moveTo(u, v);
        else ctx.lineTo(u, v);
      });
      ctx.stroke();
    }
    for (const wp of this.world.data.areas.waterPolys) {
      if (wp.points.length < 3) continue;
      ctx.beginPath();
      wp.points.forEach(([x, z], i) => {
        const [u, v] = this.worldToBase(x, z);
        if (i === 0) ctx.moveTo(u, v);
        else ctx.lineTo(u, v);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(78, 162, 198, 0.85)';
      ctx.fill();
    }

    // 4. All 74 OSM extruded buildings rendered with crisp drop shadow & terracotta/limestone accents
    for (const b of this.world.data.buildings) {
      if (b.points.length < 3) continue;
      // Subtle southeast elevation shadow
      ctx.beginPath();
      b.points.forEach(([x, z], i) => {
        const [u, v] = this.worldToBase(x, z);
        if (i === 0) ctx.moveTo(u + 2.5, v + 2.5);
        else ctx.lineTo(u + 2.5, v + 2.5);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.fill();

      // Solid rooftop block
      ctx.beginPath();
      b.points.forEach(([x, z], i) => {
        const [u, v] = this.worldToBase(x, z);
        if (i === 0) ctx.moveTo(u, v);
        else ctx.lineTo(u, v);
      });
      ctx.closePath();
      const isEst = b.heightSource.startsWith('estimated:default');
      ctx.fillStyle = isEst ? 'rgba(226, 125, 96, 0.72)' : 'rgba(214, 178, 134, 0.72)';
      ctx.fill();
      ctx.strokeStyle = isEst ? 'rgba(255, 176, 148, 0.9)' : 'rgba(242, 228, 204, 0.8)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // 5. All 202 real OSM roads layered from minor -> major
    const roadOrder = [
      'footway',
      'path',
      'service',
      'living_street',
      'residential',
      'unclassified',
      'pedestrian',
      'tertiary',
      'secondary_link',
      'secondary',
      'primary',
    ];
    const roadsSorted = [...this.world.data.roads].sort(
      (a, b) => roadOrder.indexOf(a.highway) - roadOrder.indexOf(b.highway),
    );

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const r of roadsSorted) {
      if (r.points.length < 2) continue;
      ctx.beginPath();
      r.points.forEach(([x, z], i) => {
        const [u, v] = this.worldToBase(x, z);
        if (i === 0) ctx.moveTo(u, v);
        else ctx.lineTo(u, v);
      });
      if (r.highway === 'primary') {
        ctx.strokeStyle = '#e5bd6e';
        ctx.lineWidth = 7;
      } else if (r.highway === 'secondary' || r.highway === 'secondary_link') {
        ctx.strokeStyle = '#d9cab0';
        ctx.lineWidth = 5.5;
      } else if (r.highway === 'tertiary') {
        ctx.strokeStyle = '#c5bfb4';
        ctx.lineWidth = 4.4;
      } else if (r.highway === 'pedestrian') {
        ctx.strokeStyle = '#d4875e';
        ctx.lineWidth = 4.2;
      } else if (r.highway === 'residential' || r.highway === 'unclassified') {
        ctx.strokeStyle = 'rgba(182, 182, 178, 0.8)';
        ctx.lineWidth = 3.0;
      } else if (r.highway === 'living_street' || r.highway === 'service') {
        ctx.strokeStyle = 'rgba(148, 150, 148, 0.65)';
        ctx.lineWidth = 2.0;
      } else {
        ctx.strokeStyle = 'rgba(154, 172, 152, 0.5)';
        ctx.lineWidth = 1.3;
      }
      ctx.stroke();
    }
  }

  private drawStreetLabels(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    viewHalfM: number,
    centerX: number,
    centerZ: number,
    fontSize: number,
  ): void {
    ctx.save();
    ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const placedBoxes: [number, number, number, number][] = [];
    const scale = w / (2 * viewHalfM);

    for (const lbl of this.streetLabels) {
      const sx = w * 0.5 + (lbl.x - centerX) * scale;
      const sy = h * 0.5 + (lbl.z - centerZ) * scale;
      if (sx < 24 || sx > w - 24 || sy < 16 || sy > h - 16) continue;

      const tw = ctx.measureText(lbl.name).width + 10;
      const th = fontSize + 6;
      const bx0 = sx - tw * 0.5;
      const by0 = sy - th * 0.5;
      const bx1 = sx + tw * 0.5;
      const by1 = sy + th * 0.5;

      // Simple AABB collision check so street names never overlap into unreadable clutter
      let overlaps = false;
      for (const [ox0, oy0, ox1, oy1] of placedBoxes) {
        if (bx0 < ox1 && bx1 > ox0 && by0 < oy1 && by1 > oy0) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;
      placedBoxes.push([bx0, by0, bx1, by1]);

      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(lbl.angle);
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = 'rgba(16, 20, 18, 0.92)';
      ctx.strokeText(lbl.name, 0, 0);
      ctx.fillStyle = lbl.priority >= 3 ? '#f8e6be' : '#edf0ec';
      ctx.fillText(lbl.name, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  public update(playerX: number, playerZ: number, playerYaw: number): void {
    this.lastX = playerX;
    this.lastZ = playerZ;
    this.lastYaw = playerYaw;

    this.drawMini(playerX, playerZ, playerYaw);
    if (this.isFullOpen) {
      this.drawFull(playerX, playerZ, playerYaw);
    }
  }

  private drawMini(playerX: number, playerZ: number, playerYaw: number): void {
    const ctx = this.miniCtx;
    const w = this.miniCanvas.width;
    const h = this.miniCanvas.height;
    const dpr = window.devicePixelRatio || 1;
    const halfWorld = this.world.meta.terrain.halfSizeM;
    const viewHalfM = 280; // Shows 560x560 m neighborhood around player

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#1e2420';
    ctx.fillRect(0, 0, w, h);

    // Source crop on 1024x1024 basemap
    const [bx, bz] = this.worldToBase(playerX, playerZ);
    const cropHalfPx = (viewHalfM / (2 * halfWorld)) * this.baseSize;
    ctx.drawImage(
      this.basemap,
      bx - cropHalfPx,
      bz - cropHalfPx,
      cropHalfPx * 2,
      cropHalfPx * 2,
      0,
      0,
      w,
      h,
    );

    // Draw crisp collision-free real OSM street names in current minimap window
    this.drawStreetLabels(ctx, w, h, viewHalfM, playerX, playerZ, Math.round(9.5 * dpr));

    // Landmark dots
    const scale = w / (2 * viewHalfM);
    for (const qj of this.world.meta.quickJumps) {
      const sx = w * 0.5 + (qj.x - playerX) * scale;
      const sy = h * 0.5 + (qj.z - playerZ) * scale;
      if (sx < 6 || sx > w - 6 || sy < 6 || sy > h - 6) continue;
      ctx.fillStyle = '#c86d44';
      ctx.beginPath();
      ctx.arc(sx, sy, 3.2 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#f5f2eb';
      ctx.lineWidth = 1.2 * dpr;
      ctx.stroke();
    }

    // Player view cone & directional chevron (North-up minimap)
    const cx = w * 0.5;
    const cy = h * 0.5;
    // In Three.js yaw=0 looks toward -Z (North = up = -PI/2 in canvas2D); positive yaw turns left (counter-clockwise)
    const heading = -Math.PI / 2 - playerYaw;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(heading);
    const coneR = 26 * dpr;
    const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, coneR);
    grad.addColorStop(0, 'rgba(244, 196, 98, 0.45)');
    grad.addColorStop(1, 'rgba(244, 196, 98, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, coneR, -0.45, 0.45);
    ctx.closePath();
    ctx.fill();

    // Directional arrow
    const r = 6.5 * dpr;
    ctx.fillStyle = '#f6c453';
    ctx.strokeStyle = '#181c19';
    ctx.lineWidth = 1.8 * dpr;
    ctx.beginPath();
    ctx.moveTo(r * 1.35, 0);
    ctx.lineTo(-r * 0.8, -r * 0.85);
    ctx.lineTo(-r * 0.4, 0);
    ctx.lineTo(-r * 0.8, r * 0.85);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // North indicator & 100 m scale bar
    ctx.fillStyle = 'rgba(22, 26, 24, 0.78)';
    ctx.beginPath();
    ctx.roundRect(8 * dpr, 8 * dpr, 22 * dpr, 22 * dpr, 6 * dpr);
    ctx.fill();
    ctx.fillStyle = '#f6c453';
    ctx.font = `700 ${11 * dpr}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Ş', 19 * dpr, 19 * dpr);

    const barPx = 100 * scale;
    const bxBar = 10 * dpr;
    const byBar = h - 12 * dpr;
    ctx.strokeStyle = '#f4f1ea';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.moveTo(bxBar, byBar - 3 * dpr);
    ctx.lineTo(bxBar, byBar);
    ctx.lineTo(bxBar + barPx, byBar);
    ctx.lineTo(bxBar + barPx, byBar - 3 * dpr);
    ctx.stroke();
    ctx.fillStyle = '#f4f1ea';
    ctx.font = `600 ${9 * dpr}px system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText('100 m', bxBar + 2 * dpr, byBar - 6 * dpr);
  }

  private drawFull(playerX: number, playerZ: number, playerYaw: number): void {
    const ctx = this.fullCtx;
    const w = this.fullCanvas.width;
    const h = this.fullCanvas.height;
    const dpr = window.devicePixelRatio || 1;
    const half = this.world.meta.terrain.halfSizeM;

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(this.basemap, 0, 0, w, h);
    this.drawStreetLabels(ctx, w, h, half, 0, 0, Math.round(11 * dpr));

    // Landmark pins & labels
    const scale = w / (2 * half);
    ctx.font = `600 ${10 * dpr}px system-ui, sans-serif`;
    for (const qj of this.world.meta.quickJumps) {
      const sx = (qj.x + half) * scale;
      const sy = (qj.z + half) * scale;
      ctx.fillStyle = '#c86d44';
      ctx.beginPath();
      ctx.arc(sx, sy, 4.5 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5 * dpr;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3 * dpr;
      ctx.strokeStyle = 'rgba(16, 20, 18, 0.9)';
      ctx.strokeText(qj.name, sx + 8 * dpr, sy);
      ctx.fillStyle = '#ffd9be';
      ctx.fillText(qj.name, sx + 8 * dpr, sy);
    }

    // Player marker
    const px = (playerX + half) * scale;
    const py = (playerZ + half) * scale;
    const heading = -Math.PI / 2 - playerYaw;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(heading);
    const r = 8 * dpr;
    ctx.fillStyle = '#f6c453';
    ctx.strokeStyle = '#141816';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.moveTo(r * 1.4, 0);
    ctx.lineTo(-r * 0.85, -r * 0.9);
    ctx.lineTo(-r * 0.4, 0);
    ctx.lineTo(-r * 0.85, r * 0.9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private resizeCanvases(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.miniCanvas.getBoundingClientRect();
    if (rect.width > 0) {
      this.miniCanvas.width = Math.round(rect.width * dpr);
      this.miniCanvas.height = Math.round(rect.height * dpr);
    }
    const fRect = this.fullCanvas.getBoundingClientRect();
    if (fRect.width > 0) {
      this.fullCanvas.width = Math.round(fRect.width * dpr);
      this.fullCanvas.height = Math.round(fRect.height * dpr);
    }
  }

  private setupInteractions(): void {
    const openBtn = document.getElementById('minimap-wrap');
    const closeBtn = document.getElementById('fullmap-close');

    openBtn?.addEventListener('click', () => {
      this.isFullOpen = true;
      this.fullModal.classList.remove('hidden');
      this.resizeCanvases();
      this.drawFull(this.lastX, this.lastZ, this.lastYaw);
    });

    const closeModal = () => {
      this.isFullOpen = false;
      this.fullModal.classList.add('hidden');
    };
    closeBtn?.addEventListener('click', closeModal);
    this.fullModal.addEventListener('click', (e) => {
      if (e.target === this.fullModal) closeModal();
    });

    // Click anywhere on full map to jump straight to that real Qax coordinate!
    this.fullCanvas.addEventListener('click', (e) => {
      const rect = this.fullCanvas.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width;
      const nz = (e.clientY - rect.top) / rect.height;
      const half = this.world.meta.terrain.halfSizeM;
      const wx = -half + nx * 2 * half;
      const wz = -half + nz * 2 * half;
      this.onTeleport(wx, wz);
      closeModal();
    });
  }
}
