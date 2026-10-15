import type * as THREE from 'three';
import type { GpuTimer } from '../gpu/timer.ts';
import type { ObservedRadiator } from '../../observation/pipeline/model.ts';
import type { PlanetAsset } from '../../science/planetary/types.ts';

/** Resource acquisition is supplied by runtime; the GPU backend only owns uploaded resources. */
export interface PlanetaryResourceProvider {
  loadPlanetAsset(asset: PlanetAsset, signal: AbortSignal): Promise<PlanetAsset | undefined>;
  loadPlanetAppearance(
    body: string,
    level: number,
    signal: AbortSignal,
  ): Promise<{ bitmap: ImageBitmap; level: number; meanLuminance: number } | undefined>;
}

export interface AnalyticBody {
  group: THREE.Group;
  disk: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  point: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  photometryStats: { integrations: number; textureProjections: number };
  detailLevel?(): number;
  loadAlbedo(): void;
  compile?(renderer: THREE.WebGLRenderer): Promise<unknown>;
  render?(renderer: THREE.WebGLRenderer, timer?: GpuTimer): void;
  inspect?(renderer: THREE.WebGLRenderer): {
    resolution: number;
    spectralIrradiance: number[];
    centerRadiance: number[];
  };
  spectralFlux?(): { textures: THREE.Texture[]; solidAngleScale: number; revision: number };
  update(
    radiator: ObservedRadiator,
    camera: THREE.PerspectiveCamera,
    height: number,
    atmosphere: boolean,
  ): void;
}
