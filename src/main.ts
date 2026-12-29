import './style.css';
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { WorldManager } from './world/WorldManager';
import { ExplorationController } from './controls/ExplorationController';
import { Minimap } from './ui/Minimap';
import { Hud } from './ui/Hud';

async function bootstrap(): Promise<void> {
  const loaderEl = document.getElementById('loader')!;
  const loaderMsg = document.getElementById('loader-msg')!;
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

  const isMobile =
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth < 768;

  // 1. Renderer configured for 60 FPS desktop / 30+ FPS mobile
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: !isMobile,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.96;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  // 2. Scene, atmospheric fog & physical Sky
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2('#c6d6e0', 0.00042);

  const camera = new THREE.PerspectiveCamera(
    58,
    window.innerWidth / window.innerHeight,
    0.4,
    4600,
  );

  // Physical atmospheric sky (Caucasus clear late-morning sun)
  const sky = new Sky();
  sky.scale.setScalar(6000);
  scene.add(sky);

  const skyUniforms = sky.material.uniforms;
  skyUniforms['turbidity'].value = 3.2;
  skyUniforms['rayleigh'].value = 1.6;
  skyUniforms['mieCoefficient'].value = 0.004;
  skyUniforms['mieDirectionalG'].value = 0.82;

  const sun = new THREE.Vector3();
  const sunElevationDeg = 36;
  const sunAzimuthDeg = 148; // Warm sunlight raking across Qax's SW->NE foothills
  const phi = THREE.MathUtils.degToRad(90 - sunElevationDeg);
  const theta = THREE.MathUtils.degToRad(sunAzimuthDeg);
  sun.setFromSphericalCoords(1, phi, theta);
  skyUniforms['sunPosition'].value.copy(sun);

  // Balanced Caucasus daylight rig
  const hemiLight = new THREE.HemisphereLight('#cde2f4', '#868f74', 0.96);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight('#fff4df', 2.15);
  dirLight.position.copy(sun).multiplyScalar(420);
  dirLight.castShadow = true;
  const shadowRes = isMobile ? 1024 : 2048;
  dirLight.shadow.mapSize.set(shadowRes, shadowRes);
  dirLight.shadow.camera.near = 40;
  dirLight.shadow.camera.far = 1100;
  const sSpan = 260;
  dirLight.shadow.camera.left = -sSpan;
  dirLight.shadow.camera.right = sSpan;
  dirLight.shadow.camera.top = sSpan;
  dirLight.shadow.camera.bottom = -sSpan;
  dirLight.shadow.bias = -0.0004;
  scene.add(dirLight);
  scene.add(dirLight.target);

  // 3. Load real Qax Copernicus DEM + Overpass OSM world
  const world = await WorldManager.load((msg) => {
    loaderMsg.textContent = msg;
  });
  scene.add(world.root);

  // 4. Controls, Minimap & HUD
  let hud: Hud | null = null;
  const controller = new ExplorationController(
    world,
    camera,
    canvas,
    (mode) => {
      hud?.syncModeUI(mode);
    },
    (picked) => {
      hud?.showBuildingInfo(picked);
    },
  );
  hud = new Hud(world, controller);
  const minimap = new Minimap(world, (x, z) => {
    controller.jumpTo(x, z);
  });

  // Resize handler
  window.addEventListener('resize', () => {
    const mobileNow = window.innerWidth < 768;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobileNow ? 1.5 : 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  });

  // Hide loader smoothly
  loaderEl.classList.add('fade-out');
  window.setTimeout(() => loaderEl.remove(), 420);

  // 5. Render loop with smoothed FPS tracking & player-centered shadow frustum
  const clock = new THREE.Clock();
  let fpsSmooth = 60;
  const sunOffset = sun.clone().multiplyScalar(420);

  function animate(): void {
    requestAnimationFrame(animate);
    const dt = clock.getDelta();
    const elapsed = clock.elapsedTime;
    if (dt > 0.0001) {
      fpsSmooth = fpsSmooth * 0.9 + (1 / dt) * 0.1;
    }

    controller.update(dt);

    // Keep shadow frustum snapped around viewer for crisp local shadows across full 1x1 km
    const sx = Math.round(controller.position.x / 8) * 8;
    const sz = Math.round(controller.position.z / 8) * 8;
    dirLight.target.position.set(sx, 20, sz);
    dirLight.position.set(sx + sunOffset.x, 20 + sunOffset.y, sz + sunOffset.z);

    world.update(camera, elapsed);
    renderer.render(scene, camera);

    minimap.update(controller.position.x, controller.position.z, controller.yaw);
    hud?.update(
      performance.now(),
      fpsSmooth,
      renderer.info.render.calls,
      controller.position.x,
      controller.position.z,
    );
  }

  animate();
}

bootstrap().catch((err) => {
  console.error('Qax 3D başlatma xətası:', err);
  const msg = document.getElementById('loader-msg');
  if (msg) {
    msg.textContent = `Yükləmə xətası: ${err instanceof Error ? err.message : String(err)}`;
  }
});
