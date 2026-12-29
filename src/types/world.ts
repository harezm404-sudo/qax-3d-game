export interface WorldMeta {
  city: string;
  milestone: number;
  projection: {
    lat0: number;
    lon0: number;
    bbox: { south: number; west: number; north: number; east: number };
    metersPerDegLat: number;
    metersPerDegLon: number;
    worldSizeM: number;
    chunkSizeM: number;
    chunksPerSide: number;
    baseElevationM: number;
  };
  terrain: {
    gridN: number;
    halfSizeM: number;
    rawMinElevM: number;
    rawMaxElevM: number;
    minElevM: number;
    maxElevM: number;
  };
  backdrop: {
    gridN: number;
    halfSizeM: number;
    minElevM: number;
    maxElevM: number;
  };
  stats: {
    osmTimestamp: string;
    roadSegments: number;
    uniqueStreetNames: number;
    parksCount: number;
    waterPolysCount: number;
    waterwaysCount: number;
    buildingsCount: number;
    buildingsWithOsmHeight: number;
    buildingsFromOsmLevels: number;
    buildingsDefaultEstimate: number;
    poisCount: number;
  };
  quickJumps: QuickJump[];
  attribution: {
    osm: string;
    dem: string;
  };
}

export interface QuickJump {
  name: string;
  x: number;
  z: number;
  elevationM: number;
}

export interface RoadFeature {
  id: string;
  osmId: number;
  highway: string;
  name: string;
  oneway: boolean;
  junction: string;
  maxspeed: string;
  width: number;
  points: [number, number][];
}

export interface ParkFeature {
  osmId: number;
  kind: string;
  name: string;
  areaM2: number;
  points: [number, number][];
}

export interface WaterPolyFeature {
  osmId: number;
  name: string;
  points: [number, number][];
}

export interface WaterwayFeature {
  osmId: number;
  kind: string;
  name: string;
  width: number;
  points: [number, number][];
}

export interface RoundaboutFeature {
  osmId: number;
  name: string;
  points: [number, number][];
}

export interface AreaData {
  parks: ParkFeature[];
  waterPolys: WaterPolyFeature[];
  waterways: WaterwayFeature[];
  roundabouts: RoundaboutFeature[];
}

export interface BuildingFeature {
  osmId: number;
  buildingType: string;
  name: string;
  category: string;
  levels: number;
  wallHeightM: number;
  heightSource: string;
  cx: number;
  cz: number;
  areaM2: number;
  points: [number, number][];
}

export interface PoiFeature {
  osmId: number;
  osmType: string;
  name: string;
  category: string;
  priority: number;
  x: number;
  z: number;
  elevationM: number;
}

export interface LoadedWorldData {
  meta: WorldMeta;
  roads: RoadFeature[];
  areas: AreaData;
  buildings: BuildingFeature[];
  pois: PoiFeature[];
  heightmapBuffer: ArrayBuffer;
  backdropBuffer: ArrayBuffer;
}
