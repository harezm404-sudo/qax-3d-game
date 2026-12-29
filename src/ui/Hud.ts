import { type CameraMode, ExplorationController } from '../controls/ExplorationController';
import { WorldManager } from '../world/WorldManager';

export class Hud {
  private readonly streetEl = document.getElementById('hud-street')!;
  private readonly elevEl = document.getElementById('hud-elev')!;
  private readonly statsEl = document.getElementById('hud-stats')!;
  private readonly modeBtn = document.getElementById('btn-mode')!;
  private readonly padsBtn = document.getElementById('btn-pads')!;
  private readonly labelsBtn = document.getElementById('btn-labels')!;
  private readonly altControls = document.getElementById('mobile-alt-controls')!;
  private readonly world: WorldManager;
  private readonly controller: ExplorationController;

  private padsVisible = true;
  private labelsVisible = true;
  private lastHudTick = 0;

  constructor(world: WorldManager, controller: ExplorationController) {
    this.world = world;
    this.controller = controller;
    this.populateQuickJumps();
    this.populateCredits();
    this.bindButtons();
    this.syncModeUI(controller.mode);
  }

  public syncModeUI(mode: CameraMode): void {
    this.modeBtn.textContent = mode === 'aerial' ? 'Küçə Baxışına Keç (V)' : 'Dron Baxışına Keç (V)';
    this.altControls.classList.toggle('is-aerial', mode === 'aerial');
  }

  public update(
    nowMs: number,
    fps: number,
    drawCalls: number,
    x: number,
    z: number,
  ): void {
    if (nowMs - this.lastHudTick < 180) return;
    this.lastHudTick = nowMs;

    const street = this.world.getNearestStreet(x, z);
    const elevM = this.world.heightField.getElevationM(x, z);
    this.streetEl.textContent = street || 'Qax Şəhər Mərkəzi';
    this.elevEl.textContent = `${elevM.toFixed(1)} m`;
    this.statsEl.textContent = `${Math.round(fps)} FPS · ${this.world.activeChunkCount}/16 çank · ${drawCalls} DC`;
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
    body.innerHTML = `
      <div class="credit-block">
        <h3>Məlumat Mənbələri (Yalnız Real Açıq Mənbələr)</h3>
        <p><strong>Xəritə, yollar, parklar, su və POI:</strong> ${attribution.osm}</p>
        <p><strong>Relyef (DEM):</strong> ${attribution.dem}</p>
        <p><strong>OSM Məlumat Tarixi:</strong> ${stats.osmTimestamp}</p>
      </div>
      <div class="credit-block">
        <h3>Mərhələ 1 — Real Əhatə Statistikası (1×1 km Mərkəz)</h3>
        <ul>
          <li>Koordinat mərkəzi: <code>${projection.lat0.toFixed(4)}° N, ${projection.lon0.toFixed(4)}° E</code> (miqyas: 1 vahid = 1 metr)</li>
          <li>Relyef hündürlüyü: <strong>${terrain.minElevM.toFixed(1)} m – ${terrain.maxElevM.toFixed(1)} m</strong> (Böyük Qafqaz fonu: ${this.world.meta.backdrop.maxElevM.toFixed(0)} m-ə qədər)</li>
          <li>OSM yolları: <strong>${stats.roadSegments} seqment</strong> (${stats.uniqueStreetNames} unikal küçə adı)</li>
          <li>Parklar / yaşıllıq: <strong>${stats.parksCount}</strong> · Su obyektləri: <strong>${stats.waterPolysCount} hovuz, ${stats.waterwaysCount} arx</strong></li>
          <li>Mərhələ 2 üçün hazır OSM bina izləri: <strong>${stats.buildingsCount}</strong> (${stats.buildingsFromOsmLevels} ədəd <code>building:levels</code> əsasında, ${stats.buildingsDefaultEstimate} təxmini)</li>
        </ul>
      </div>
      <div class="credit-block">
        <h3>İdarəetmə</h3>
        <p><strong>Masaüstü:</strong> <code>WASD</code> / Ox düymələri (hərəkət), <code>Shift</code> (sürətli), Siçan sürüşdürmə (baxış), <code>Space / C</code> və ya təkər (dron hündürlüyü), <code>V</code> (Küçə / Dron rejimi).</p>
        <p><strong>Mobil:</strong> Sol joystik (hərəkət), sağ ekran sürüşdürmə (baxış), minimap-a toxunaraq tam xəritədən istənilən yerə keçid.</p>
      </div>
    `;
  }

  private bindButtons(): void {
    this.modeBtn.addEventListener('click', () => {
      this.controller.toggleMode();
    });

    this.padsBtn.addEventListener('click', () => {
      this.padsVisible = !this.padsVisible;
      this.world.footprintPadsGroup.visible = this.padsVisible;
      this.padsBtn.classList.toggle('active', this.padsVisible);
    });

    this.labelsBtn.addEventListener('click', () => {
      this.labelsVisible = !this.labelsVisible;
      this.world.markersGroup.visible = this.labelsVisible;
      this.labelsBtn.classList.toggle('active', this.labelsVisible);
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
