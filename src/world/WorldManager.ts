import * as THREE from 'three';
import type {
  AreaData,
  BuildingFeature,
  LoadedWorldData,
  PoiFeature,
  RoadFeature,
  WorldMeta,
} from '../types/world';
import { HeightField } from './HeightField';
import { createWorldMaterials, type WorldMaterialSet } from './ProceduralTextures';
import {
  buildCaucasusBackdrop,
  buildTerrainChunks,
  createGroundMapTexture,
  type TerrainChunk,
} from './TerrainBuilder';
import { buildRoadNetwork } from './RoadNetworkBuilder';
import { buildWaterAndMarkers } from './AreasWaterBuilder';
import { buildBuildings, type BuildingSystem } from './BuildingBuilder';
import { CollisionSystem } from '../physics/CollisionSystem';

interface NamedSegment {
  name: string;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
}

export class WorldManager {
  public readonly data: LoadedWorldData;
  public readonly meta: WorldMeta;
  public readonly heightField: HeightField;
  public readonly backdropField: HeightField;
  public readonly materials: WorldMaterialSet;
  public readonly chunks: TerrainChunk[];
  public readonly buildings: BuildingSystem;
  public readonly collision: CollisionSystem;
  public readonly root: THREE.Group;
  public readonly markersGroup: THREE.Group;
  public readonly heightAuditGroup: THREE.Group;
  public activeChunkCount = 16;
  public lodCounts = { lod0: 0, lod1: 0, lod2: 0 };

  private readonly flagMesh: THREE.Mesh | null;
  private readonly flagBasePos: Float32Array | null;
  private readonly namedSegments: NamedSegment[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly projScreenMatrix = new THREE.Matrix4();

  private constructor(data: LoadedWorldData) {
    this.data = data;
    this.meta = data.meta;
    this.root = new THREE.Group();
    this.root.name = 'qax_world_root';

    const baseElev = data.meta.projection.baseElevationM;
    this.heightField = new HeightField(
      data.heightmapBuffer,
      data.meta.terrain.gridN,
      data.meta.terrain.halfSizeM,
      data.meta.terrain.minElevM,
      data.meta.terrain.maxElevM,
      baseElev,
    );
    this.backdropField = new HeightField(
      data.backdropBuffer,
      data.meta.backdrop.gridN,
      data.meta.backdrop.halfSizeM,
      data.meta.backdrop.minElevM,
      data.meta.backdrop.maxElevM,
      baseElev,
    );

    this.materials = createWorldMaterials();
    const groundMap = createGroundMapTexture(data.meta, this.heightField, data.areas, data.roads);

    // 1. 16 stitched playable 250x250 m terrain chunks
    this.chunks = buildTerrainChunks(data.meta, this.heightField, groundMap, this.materials.terrainDetail);
    for (const ch of this.chunks) {
      this.root.add(ch.group);
    }

    // 2. Surrounding 4.6x4.6 km Greater Caucasus foothills backdrop
    const backdropMesh = buildCaucasusBackdrop(data.meta, this.backdropField, this.heightField);
    this.root.add(backdropMesh);

    // 3. All 202 real OSM road segments draped into the 16 chunks + Bayraq Dairəsi flagpole
    const { flagMesh } = buildRoadNetwork(
      data.meta,
      data.roads,
      data.areas,
      this.heightField,
      this.materials,
      this.chunks,
    );
    this.flagMesh = flagMesh;
    this.flagBasePos = flagMesh
      ? new Float32Array((flagMesh.geometry.attributes.position as THREE.BufferAttribute).array)
      : null;

    // 4. Milestone 2: Extrude all 74 real OSM buildings with plinths, pitched/flat roofs & 3-tier chunk LOD
    this.buildings = buildBuildings(data.meta, data.buildings, this.heightField, this.chunks);
    this.heightAuditGroup = this.buildings.heightAuditGroup;
    this.root.add(this.heightAuditGroup);

    // 5. Spatial hash collision engine for all 74 OSM building footprints
    this.collision = new CollisionSystem(
      this.buildings.buildingInfos,
      data.meta.terrain.halfSizeM,
    );

    // 6. Water polygons, drainage channels (arx) & landmark markers lifted cleanly above building roofs
    const { markersGroup } = buildWaterAndMarkers(
      data.meta,
      data.areas,
      data.pois,
      this.heightField,
      this.materials,
      this.chunks,
      (x, z) => this.collision.getBuildingTopAt(x, z),
    );
    this.markersGroup = markersGroup;
    this.root.add(markersGroup);

    // 7. Index all named OSM road segments for fast live street name HUD lookup
    for (const r of data.roads) {
      if (!r.name || r.points.length < 2) continue;
      for (let i = 0; i < r.points.length - 1; i++) {
        this.namedSegments.push({
          name: r.name,
          x1: r.points[i][0],
          z1: r.points[i][1],
          x2: r.points[i + 1][0],
          z2: r.points[i + 1][1],
        });
      }
    }
  }

  public static async load(onProgress?: (msg: string) => void): Promise<WorldManager> {
    const base = './world/';
    onProgress?.('Copernicus DEM GLO-30 və OSM məlumatları yüklənir...');
    const [meta, roads, areas, buildings, pois, heightmapBuffer, backdropBuffer] = await Promise.all([
      fetch(`${base}meta.json`).then((r) => r.json() as Promise<WorldMeta>),
      fetch(`${base}roads.json`).then((r) => r.json() as Promise<RoadFeature[]>),
      fetch(`${base}areas.json`).then((r) => r.json() as Promise<AreaData>),
      fetch(`${base}buildings.json`).then((r) => r.json() as Promise<BuildingFeature[]>),
      fetch(`${base}pois.json`).then((r) => r.json() as Promise<PoiFeature[]>),
      fetch(`${base}heightmap_1km.bin`).then((r) => r.arrayBuffer()),
      fetch(`${base}backdrop_dem.bin`).then((r) => r.arrayBuffer()),
    ]);

    onProgress?.('16 relyef çankı, yollar və 74 OSM binası qurulur...');
    return new WorldManager({
      meta,
      roads,
      areas,
      buildings,
      pois,
      heightmapBuffer,
      backdropBuffer,
    });
  }

  /** Update chunk frustum visibility, 3-tier building LODs, and subtle landmark animations. */
  public update(camera: THREE.Camera, elapsedSec: number): void {
    this.projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreenMatrix);

    let visible = 0;
    for (const ch of this.chunks) {
      const inView = this.frustum.intersectsBox(ch.bounds);
      ch.group.visible = inView;
      if (inView) visible++;
    }
    this.activeChunkCount = visible;

    this.lodCounts = this.buildings.updateLOD(camera.position.x, camera.position.z);

    if (this.flagMesh && this.flagBasePos) {
      const pos = this.flagMesh.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const bx = this.flagBasePos[i * 3];
        const by = this.flagBasePos[i * 3 + 1];
        const wave = (bx / 5.6) * Math.sin(elapsedSec * 3.4 - bx * 1.15) * 0.24;
        pos.setXYZ(i, bx, by + wave * 0.15, wave);
      }
      pos.needsUpdate = true;
    }
  }

  /** Return nearest real OSM street name within 45 m (or empty string if in an unnamed area). */
  public getNearestStreet(x: number, z: number): string {
    let bestD2 = 45 * 45;
    let bestName = '';
    for (const seg of this.namedSegments) {
      const dx = seg.x2 - seg.x1;
      const dz = seg.z2 - seg.z1;
      const l2 = dx * dx + dz * dz;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - seg.x1) * dx + (z - seg.z1) * dz) / l2)) : 0;
      const px = seg.x1 + t * dx;
      const pz = seg.z1 + t * dz;
      const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestName = seg.name;
      }
    }
    return bestName;
  }

  /** Clamp world (x, z) safely inside the 1x1 km playable boundary. */
  public clampPlayable(x: number, z: number): [number, number] {
    const lim = this.meta.terrain.halfSizeM - 3;
    return [Math.max(-lim, Math.min(lim, x)), Math.max(-lim, Math.min(lim, z))];
  }
}
