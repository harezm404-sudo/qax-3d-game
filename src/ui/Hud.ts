import { GameController, type ActiveTelemetry, type PlayMode } from '../controls/GameController';
import type { BuiltBuildingInfo } from '../world/BuildingBuilder';
import { WorldManager } from '../world/WorldManager';

const ROOF_LABEL: Record<string, string> = {
  terracotta: 'Kirəmit / Maili',
  burgundy: 'Metal profil (bordo)',
  slate: 'Metal profil (boz)',
  flat: 'Düz parapet',
};

export class Hud {
  private readonly streetEl = document.getElementById('hud-street')!;
  private readonly elevEl = document.getElementById('hud-elev')!;
  private readonly statsEl = document.getElementById('hud-stats')!;
  private readonly carActionBtn = document.getElementById('btn-car-action')!;
  private readonly droneBtn = document.getElementById('btn-mode')!;
  private readonly lightsBtn = document.getElementById('btn-lights')!;
  private readonly auditBtn = document.getElementById('btn-audit')!;
  private readonly auditLegend = document.getElementById('audit-legend')!;
  private readonly labelsBtn = document.getElementById('btn-labels')!;
  private readonly inspectorEl = document.getElementById('building-inspector')!;
  private readonly inspectorBody = document.getElementById('inspector-body')!;
  private readonly speedoEl = document.getElementById('speedometer')!;
  private readonly speedValEl = document.getElementById('speed-val')!;
  private readonly gearValEl = document.getElementById('gear-val')!;
  private readonly carPromptEl = document.getElementById('car-prompt')!;
  private readonly world: WorldManager;
  private readonly controller: GameController;

  private auditVisible = false;
  private labelsVisible = true;
  private lastHudTick = 0;

  constructor(world: WorldManager, controller: GameController) {
    this.world = world;
    this.controller = controller;
    this.populateQuickJumps();
    this.populateCredits();
    this.bindButtons();
    this.syncModeUI(controller.mode);
  }

  public syncModeUI(mode: PlayMode): void {
    document.body.dataset.mode = mode;
    this.droneBtn.textContent = mode === 'aerial' ? 'Yerə En (V)' : 'Dron (V)';
    this.speedoEl.classList.toggle('hidden', mode !== 'car');
    this.lightsBtn.classList.toggle('hidden', mode !== 'car');
    if (mode === 'car') {
      this.carActionBtn.textContent = 'Maşından Düş (F)';
      this.carActionBtn.classList.add('primary');
      this.carPromptEl.classList.add('hidden');
    } else if (mode === 'aerial') {
      this.carActionBtn.textContent = 'Maşına Keç (F)';
      this.carActionBtn.classList.remove('primary');
      this.carPromptEl.classList.add('hidden');
    }
  }

  public showBuildingInfo(info: BuiltBuildingInfo | null): void {
    if (!info) {
      this.inspectorEl.classList.add('hidden');
      return;
    }

    const f = info.feature;
    const isDefaultEst = f.heightSource.startsWith('estimated:default');
    const sourceBadge = isDefaultEst
      ? '<span class="badge badge-est">Təxmini (OSM teqi yoxdur · 2 mərtəbə)</span>'
      : '<span class="badge badge-levels">Təxmini (OSM building:levels əsasında)</span>';

    const title = f.name || `OSM Bina #${f.osmId}`;
    this.inspectorBody.innerHTML = `
      <div class="insp-title">${title}</div>
      <div class="insp-sub">OSM <code>way/${f.osmId}</code> · növ: <code>${f.buildingType}</code></div>
      <div class="insp-badge-row">${sourceBadge}</div>
      <div class="insp-grid">
        <div><span>Mərtəbə</span><strong>${f.levels}</strong></div>
        <div><span>Divar / Ümumi</span><strong>${f.wallHeightM.toFixed(1)} m / ${info.totalHeightM.toFixed(1)} m</strong></div>
        <div><span>Oturacaq sahəsi</span><strong>${f.areaM2} m²</strong></div>
        <div><span>Dam forması</span><strong>${ROOF_LABEL[info.roofStyle] ?? info.roofStyle}</strong></div>
        <div><span>Zəmin hündürlüyü</span><strong>${info.groundMinElevM.toFixed(1)}–${info.groundMaxElevM.toFixed(1)} m</strong></div>
      </div>
    `;
    this.inspectorEl.classList.remove('hidden');
  }

  public update(
    nowMs: number,
    fps: number,
    drawCalls: number,
    telemetry: ActiveTelemetry,
  ): void {
    // Instant speedometer updates while driving
    if (telemetry.mode === 'car') {
      this.speedValEl.textContent = String(telemetry.speedKmh);
      this.gearValEl.textContent = telemetry.gear;
      this.lightsBtn.classList.toggle('active', telemetry.headlightsOn);
    }

    if (nowMs - this.lastHudTick < 160) return;
    this.lastHudTick = nowMs;

    const street = this.world.getNearestStreet(telemetry.x, telemetry.z);
    const elevM = this.world.heightField.getElevationM(telemetry.x, telemetry.z);
    const { lod0, lod1, lod2 } = this.world.lodCounts;
    const modeLabel =
      telemetry.mode === 'car'
        ? 'Avtomobil'
        : telemetry.mode === 'aerial'
          ? 'Dron'
          : telemetry.isRunning
            ? 'Qaçış'
            : 'Piyada';

    this.streetEl.textContent = street || 'Qax Şəhər Mərkəzi';
    this.elevEl.textContent = `${elevM.toFixed(1)} m`;
    this.statsEl.textContent = `${modeLabel} · ${Math.round(fps)} FPS · ${this.world.activeChunkCount}/16 çank · LOD ${lod0}/${lod1}/${lod2} · ${drawCalls} DC`;

    if (telemetry.mode === 'character') {
      if (telemetry.nearCar) {
        this.carActionBtn.textContent = 'Maşına Min (F)';
        this.carActionBtn.classList.add('primary');
        this.carPromptEl.classList.remove('hidden');
      } else {
        this.carActionBtn.textContent = `Maşını Çağır (${Math.round(telemetry.distToCarM)} m)`;
        this.carActionBtn.classList.remove('primary');
        this.carPromptEl.classList.add('hidden');
      }
    }
  }

  private populateQuickJumps(): void {
    const bar = document.getElementById('quick-jump-bar');
    if (!bar) return;
    bar.innerHTML = '';

    for (const qj of this.world.meta.quickJumps) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip-btn';
      btn.textContent = qj.name
        .replace('Qax rayon ', '')
        .replace(' Əsas Darvaza', '');
      btn.title = `${qj.name} (${qj.elevationM.toFixed(0)} m)`;
      btn.addEventListener('click', () => {
        this.controller.jumpTo(qj.x, qj.z);
      });
      bar.appendChild(btn);
    }
  }

  private populateCredits(): void {
    const body = document.getElementById('credits-body');
    if (!body) return;
    const { stats, terrain, attribution, projection } = this.world.meta;
    const defaultEstIds = this.world.data.buildings
      .filter((b) => b.heightSource.startsWith('estimated:default'))
      .map((b) => `way/${b.osmId}`)
      .join(', ');

    body.innerHTML = `
      <div class="credit-block">
        <h3>Məlumat Mənbələri (Yalnız Real Açıq Mənbələr)</h3>
        <p><strong>Xəritə, yollar, binalar, parklar, su və POI:</strong> ${attribution.osm}</p>
        <p><strong>Relyef (DEM):</strong> ${attribution.dem}</p>
        <p><strong>OSM Məlumat Tarixi:</strong> ${stats.osmTimestamp}</p>
      </div>
      <div class="credit-block">
        <h3>Mərhələ 3 — Oyun Mexanikası və Dünya Statistikası</h3>
        <ul>
          <li>Koordinat mərkəzi: <code>${projection.lat0.toFixed(4)}° N, ${projection.lon0.toFixed(4)}° E</code> (miqyas: 1 vahid = 1 metr)</li>
          <li>Relyef hündürlüyü: <strong>${terrain.minElevM.toFixed(1)} m – ${terrain.maxElevM.toFixed(1)} m</strong> (Böyük Qafqaz fonu: ${this.world.meta.backdrop.maxElevM.toFixed(0)} m-ə qədər)</li>
          <li>Üçüncü şəxs personaj (yerimə, qaçış, tullanma) + sürülən <strong>AZ 34-AA-034</strong> avtomobili (yamac fizikası, 4 təkər asqısı, faralar, bina toqquşmaları)</li>
          <li>OSM binaları: <strong>${stats.buildingsCount} bina</strong> (${stats.buildingsFromOsmLevels} <code>building:levels</code>, ${stats.buildingsDefaultEstimate} default 2 mərtəbə təxmini: <code>${defaultEstIds}</code>)</li>
          <li>OSM yolları: <strong>${stats.roadSegments} seqment</strong> (${stats.uniqueStreetNames} unikal küçə adı) · Parklar: <strong>${stats.parksCount}</strong></li>
        </ul>
      </div>
      <div class="credit-block">
        <h3>İdarəetmə</h3>
        <p><strong>Piyada (Masaüstü):</strong> <code>WASD</code> / Oxlar (yerimə), <code>Shift</code> (qaçış), <code>Space</code> (tullanma), Siçan (kamera), <code>F / E</code> (maşına min / çağır), <code>V</code> (Dron), binaya klik (OSM məlumatı).</p>
        <p><strong>Avtomobil (Masaüstü):</strong> <code>W / S</code> (qaz / əyləc-geri), <code>A / D</code> (sükan), <code>Space</code> (əl əyləci), <code>L</code> (faralar), <code>F / E</code> (maşından düş).</p>
        <p><strong>Mobil:</strong> Piyada rejimində sol joystik + sağda Qaç/Tullan/Min; avtomobildə solda sükan (◄ ►) + sağda Qaz/Əyləc/Əl əyləci; yuxarıda ekran sürüşdürmə ilə kamera baxışı.</p>
      </div>
    `;
  }

  private bindButtons(): void {
    this.carActionBtn.addEventListener('click', () => {
      this.controller.triggerCarAction();
    });

    this.carPromptEl.addEventListener('click', () => {
      this.controller.triggerCarAction();
    });

    this.droneBtn.addEventListener('click', () => {
      this.controller.toggleDroneMode();
    });

    this.lightsBtn.addEventListener('click', () => {
      const on = this.controller.toggleHeadlights();
      this.lightsBtn.classList.toggle('active', on);
    });

    this.auditBtn.addEventListener('click', () => {
      this.auditVisible = !this.auditVisible;
      this.world.heightAuditGroup.visible = this.auditVisible;
      this.auditBtn.classList.toggle('active', this.auditVisible);
      this.auditLegend.classList.toggle('hidden', !this.auditVisible);
    });

    this.labelsBtn.addEventListener('click', () => {
      this.labelsVisible = !this.labelsVisible;
      this.world.markersGroup.visible = this.labelsVisible;
      this.labelsBtn.classList.toggle('active', this.labelsVisible);
    });

    document.getElementById('inspector-close')?.addEventListener('click', () => {
      this.showBuildingInfo(null);
    });

    const creditsModal = document.getElementById('credits-modal')!;
    document.getElementById('btn-credits')?.addEventListener('click', () => {
      creditsModal.classList.remove('hidden');
    });
    document.getElementById('credits-close')?.addEventListener('click', () => {
      creditsModal.classList.add('hidden');
    });
    creditsModal.addEventListener('click', (e) => {
      if (e.target === creditsModal) creditsModal.classList.add('hidden');
    });
  }
}
