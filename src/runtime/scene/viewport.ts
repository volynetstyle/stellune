import * as THREE from 'three';
import {
  projectionKind,
  setCameraViewport,
  viewerDistance,
} from '../../rendering/camera/projection.ts';
import type { ProjectionKind } from '../../projection/models.ts';
import type { OpticalMode } from '../../science/optics/psf.ts';
import { createDefaultPsfTexture } from '../../rendering/radiance.ts';
import { createGpuOptics } from '../../rendering/optics/gpu.ts';
import type { AnalyticBody } from '../../rendering/planetary/types.ts';

const BUFFER_RESIZE_INTERVAL_MS = 100;
interface ViewportContext {
  canvas: HTMLCanvasElement;
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  target: THREE.WebGLRenderTarget;
  skyTarget: THREE.WebGLRenderTarget;
  bodyMeshes: AnalyticBody[];
  pointMaterials: THREE.ShaderMaterial[];
  maxPointSize: number;
  readonly opticalMode: OpticalMode;
  onResize(): void;
}

export function createViewport(context: ViewportContext) {
  const { canvas, renderer, camera, target, skyTarget, bodyMeshes, pointMaterials, maxPointSize } =
    context;
  const psf: THREE.DataTexture | null = createDefaultPsfTexture();
  for (const material of pointMaterials) {
    material.uniforms['psf']!.value = psf;
    material.uniforms['psfSize']!.value = psf.image.width;
  }
  let width = 1,
    height = 1;
  let psfFov = 0;
  let psfHeight = 0;
  let psfAspect = 0;
  let psfViewer = 0;
  let psfMode: OpticalMode | null = null;
  let psfProjection: ProjectionKind | null = null;
  let resizePending = true;
  let lastBufferResizeAt = -Infinity;
  let resizeNotifications = 0;
  let bufferResizes = 0;
  let psfBuilds = 0;
  let gpuOptics: ReturnType<typeof createGpuOptics> | null = null;
  let psfReady = false;
  function resize() {
    resizeNotifications++;
    const nextWidth = Math.max(1, Math.floor(canvas.clientWidth));
    const nextHeight = Math.max(1, Math.floor(canvas.clientHeight));
    if (width === nextWidth && height === nextHeight) return;
    width = nextWidth;
    height = nextHeight;
    setCameraViewport(camera, width, height);
    context.onResize();
    resizePending = true;
  }
  function applyBufferResize() {
    const pixelRatio = Math.min(window.devicePixelRatio, 1.75);
    if (!resizePending && pixelRatio === renderer.getPixelRatio()) return;
    const bufferWidth = Math.floor(width * pixelRatio);
    const bufferHeight = Math.floor(height * pixelRatio);
    const drawingBufferChanged = canvas.width !== bufferWidth || canvas.height !== bufferHeight;
    if (
      !drawingBufferChanged &&
      target.width === bufferWidth &&
      target.height === bufferHeight &&
      skyTarget.width === bufferWidth &&
      skyTarget.height === bufferHeight
    ) {
      resizePending = false;
      return;
    }
    const now = performance.now();
    if (now - lastBufferResizeAt < BUFFER_RESIZE_INTERVAL_MS) return;
    resizePending = false;
    if (drawingBufferChanged || pixelRatio !== renderer.getPixelRatio())
      renderer.setDrawingBufferSize(width, height, pixelRatio);
    target.setSize(bufferWidth, bufferHeight);
    skyTarget.setSize(bufferWidth, bufferHeight);
    bufferResizes++;
    lastBufferResizeAt = now;
    context.onResize();
    for (const body of bodyMeshes) {
      body.disk.material.uniforms['viewportSize']!.value.set(target.width, target.height);
    }
    refreshPsf();
  }
  function refreshPsf() {
    if (!psfReady) return;
    const projection = projectionKind(camera);
    if (
      psfFov === camera.fov &&
      psfHeight === target.height &&
      (projection !== 'certified' || psfAspect === camera.aspect) &&
      (projection !== 'natural' || psfViewer === viewerDistance(camera)) &&
      psfMode === context.opticalMode &&
      psfProjection === projection
    )
      return;
    const next = createGpuOptics(
      renderer,
      context.opticalMode,
      camera.fov,
      target.height,
      maxPointSize,
      projection,
      camera.aspect,
      viewerDistance(camera),
    );
    const previous = gpuOptics;
    gpuOptics = next;
    psfFov = camera.fov;
    psfHeight = target.height;
    psfAspect = camera.aspect;
    psfViewer = viewerDistance(camera);
    psfMode = context.opticalMode;
    psfProjection = projection;
    psfBuilds++;
    for (const material of pointMaterials) next.bind(material);
    previous?.dispose();
  }

  return {
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    get psfFov() {
      return psfFov;
    },
    resize,
    apply: applyBufferResize,
    refreshPsf,
    enableOptics() {
      psfReady = true;
      refreshPsf();
    },
    inspect() {
      return {
        resizeNotifications,
        bufferResizes,
        psfBuilds,
        viewport: { width, height, bufferWidth: target.width, bufferHeight: target.height },
      };
    },
    dispose() {
      psf?.dispose();
      gpuOptics?.dispose();
    },
  };
}
