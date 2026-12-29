import * as THREE from 'three';

/**
 * Bilinear heightfield decoded from compact Uint16 Copernicus DEM GLO-30 binary.
 * Operates in true meters (1 unit = 1 m); Y is relative to baseElevationM for Float32 precision.
 */
export class HeightField {
  public readonly gridN: number;
  public readonly halfSizeM: number;
  public readonly baseElevationM: number;
  public readonly minElevM: number;
  public readonly maxElevM: number;
  public readonly heightsY: Float32Array;
  private readonly cellSizeM: number;

  constructor(
    buffer: ArrayBuffer,
    gridN: number,
    halfSizeM: number,
    minElevM: number,
    maxElevM: number,
    baseElevationM: number,
  ) {
    this.gridN = gridN;
    this.halfSizeM = halfSizeM;
    this.minElevM = minElevM;
    this.maxElevM = maxElevM;
    this.baseElevationM = baseElevationM;
    this.cellSizeM = (2 * halfSizeM) / (gridN - 1);

    const raw = new Uint16Array(buffer);
    this.heightsY = new Float32Array(gridN * gridN);
    const span = maxElevM - minElevM;
    for (let i = 0; i < this.heightsY.length; i++) {
      const absElev = minElevM + (raw[i] / 65535) * span;
      this.heightsY[i] = absElev - baseElevationM;
    }
  }

  /** Sample exact local Y coordinate (meters above baseElevationM) at world (x, z). */
  public getY(x: number, z: number): number {
    const n = this.gridN;
    const u = ((x + this.halfSizeM) / (2 * this.halfSizeM)) * (n - 1);
    const v = ((z + this.halfSizeM) / (2 * this.halfSizeM)) * (n - 1);
    const cu = Math.max(0, Math.min(n - 1.0001, u));
    const cv = Math.max(0, Math.min(n - 1.0001, v));
    const ix = Math.floor(cu);
    const iz = Math.floor(cv);
    const fx = cu - ix;
    const fz = cv - iz;

    const row0 = iz * n;
    const row1 = (iz + 1) * n;
    const h00 = this.heightsY[row0 + ix];
    const h10 = this.heightsY[row0 + ix + 1];
    const h01 = this.heightsY[row1 + ix];
    const h11 = this.heightsY[row1 + ix + 1];

    return (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
  }

  /** Sample exact sea-level elevation (EGM2008 meters) at world (x, z). */
  public getElevationM(x: number, z: number): number {
    return this.getY(x, z) + this.baseElevationM;
  }

  /** Exact grid vertex height by integer index (zero seam drift across chunks). */
  public getGridY(ix: number, iz: number): number {
    const cx = Math.max(0, Math.min(this.gridN - 1, ix));
    const cz = Math.max(0, Math.min(this.gridN - 1, iz));
    return this.heightsY[cz * this.gridN + cx];
  }

  /** Smooth continuous surface normal from central finite differences (eliminates chunk-edge seams). */
  public getNormal(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
    const eps = this.cellSizeM;
    const hL = this.getY(x - eps, z);
    const hR = this.getY(x + eps, z);
    const hD = this.getY(x, z - eps);
    const hU = this.getY(x, z + eps);
    return out.set(hL - hR, 2 * eps, hD - hU).normalize();
  }

  /** Grid-index normal for fast chunk generation. */
  public getGridNormal(ix: number, iz: number, out = new THREE.Vector3()): THREE.Vector3 {
    const hL = this.getGridY(ix - 1, iz);
    const hR = this.getGridY(ix + 1, iz);
    const hD = this.getGridY(ix, iz - 1);
    const hU = this.getGridY(ix, iz + 1);
    return out.set(hL - hR, 2 * this.cellSizeM, hD - hU).normalize();
  }
}
