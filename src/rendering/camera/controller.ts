import * as THREE from 'three';
import {
  angleDifference,
  clamp,
  DEG,
  lerp,
  lerpAngle,
  normalizeAnglePositive,
  RAD,
} from '../../core/math/math.ts';
import { MIN_FOV, MAX_FOV } from '../../projection/framing.ts';
import { axisFov, isProjectionKind } from '../../projection/models.ts';
import {
  basis,
  fovXY,
  panFrom,
  pointSkyAtPixelFree,
  cameraFromBasis,
  fromAltAz,
  pointSkyAtPixel,
  screenToSky,
  type AnchoredCamera,
  type CameraState,
  type ScreenPoint,
  type V3,
  type Viewport,
  type ProjectionKind,
  viewportViewer,
} from '../../projection/observerCamera.ts';
import { setCameraViewport } from './projection.ts';

/** Public scene API retains vertical FOV in degrees. Geometry uses the shorter axis. */
interface StellariumCameraState {
  azimuth: number;
  altitude: number;
  fov: number;
  roll?: number;
}

export class StellariumCameraController {
  private readonly state: StellariumCameraState;
  private readonly targetState: StellariumCameraState;
  private readonly pointers = new Map<number, ScreenPoint>();
  private readonly keys = new Set<string>();
  private resizeObserver?: ResizeObserver;
  private gesture: {
    camera: CameraState;
    viewport: Viewport;
    down: ScreenPoint;
    distance: number;
    angle: number;
  } | null = null;
  private zoomAnchor: { direction: V3; pixel: ScreenPoint } | null = null;
  private gestureTime = 0;
  private velocityAzimuth = 0;
  private velocityAltitude = 0;
  private disposed = false;
  private projection: ProjectionKind = 'perspective';
  private mode: 'horizon' | 'free' = 'horizon';
  private readonly orientation = new THREE.Quaternion();
  private readonly targetOrientation = new THREE.Quaternion();

  onManualMove?: () => void;
  /** Target tracking takes precedence over a cursor anchor during wheel zoom. */
  isTracking?: () => boolean;
  /** Last constrained anchor result, available for diagnostics. */
  anchorResult: AnchoredCamera | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: THREE.PerspectiveCamera,
    initial: StellariumCameraState,
  ) {
    this.state = { ...initial, roll: initial.roll ?? 0 };
    this.targetState = { ...this.state };
    canvas.style.touchAction = 'none';
    canvas.style.userSelect = 'none';
    canvas.style.overscrollBehavior = 'none';
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerCancel);
    canvas.addEventListener('lostpointercapture', this.onPointerCancel);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this.onResize);
      this.resizeObserver.observe(canvas);
    } else window.addEventListener('resize', this.onResize);
    this.syncAspectRatio();
    this.applyCamera();
  }

  update(dt: number) {
    if (this.disposed) return;
    dt = clamp(dt, 0, 0.05);
    this.updateKeyboard(dt);
    this.updateInertia(dt);
    const response = 1 - Math.exp(-dt * 18);
    if (this.mode === 'free') {
      this.quaternion(this.state, this.orientation);
      this.quaternion(this.targetState, this.targetOrientation);
      this.orientation.slerp(this.targetOrientation, response);
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.orientation),
        r = new THREE.Vector3(1, 0, 0).applyQuaternion(this.orientation);
      const pose = cameraFromBasis(
        this.geometry(this.state, this.viewport()),
        [f.x, -f.z, f.y],
        [r.x, -r.z, r.y],
      );
      this.state.azimuth = pose.azimuthRad;
      this.state.altitude = pose.altitudeRad;
      this.state.roll = pose.rollRad;
    } else {
      this.state.azimuth = lerpAngle(this.state.azimuth, this.targetState.azimuth, response);
      this.state.altitude = lerp(this.state.altitude, this.targetState.altitude, response);
      this.state.roll = 0;
    }
    this.state.fov = lerp(this.state.fov, this.targetState.fov, response);
    // Re-solve at every intermediate FOV: interpolation of yaw/pitch alone loses the anchor.
    if (this.zoomAnchor && !this.isTracking?.()) {
      const viewport = this.viewport();
      const result = this.solveAnchor(
        this.geometry(this.state, viewport),
        viewport,
        this.zoomAnchor.direction,
        this.zoomAnchor.pixel,
      );
      this.acceptAnchor(result, false);
      this.state.azimuth = result.camera.azimuthRad;
      this.state.altitude = result.camera.altitudeRad;
      this.state.roll = result.camera.rollRad;
      if (
        Math.abs(this.state.fov - this.targetState.fov) <
        Math.max(1e-10, this.targetState.fov * 1e-7)
      ) {
        this.state.fov = this.targetState.fov;
        this.acceptAnchor(
          this.solveAnchor(
            this.geometry(this.state, viewport),
            viewport,
            this.zoomAnchor.direction,
            this.zoomAnchor.pixel,
          ),
          true,
        );
        this.zoomAnchor = null;
      }
    }
    this.applyCamera();
  }

  lookAtAzAlt(azimuthDegrees: number, altitudeDegrees: number, immediate = false) {
    if (!Number.isFinite(azimuthDegrees) || !Number.isFinite(altitudeDegrees))
      throw new RangeError('Camera pointing must be finite.');
    this.zoomAnchor = null;
    this.targetState.azimuth = azimuthDegrees * DEG;
    this.targetState.altitude = clamp(altitudeDegrees, -90, 90) * DEG;
    if (this.mode === 'free') {
      const viewport = this.viewport();
      const result = pointSkyAtPixelFree(
        this.geometry(this.state, viewport),
        viewport,
        fromAltAz(this.targetState.azimuth, this.targetState.altitude),
        { x: viewport.width / 2, y: viewport.height / 2 },
      );
      this.targetState.roll = result.camera.rollRad;
      this.targetState.azimuth = result.camera.azimuthRad;
      this.targetState.altitude = result.camera.altitudeRad;
    }
    this.stopInertia();
    if (immediate) {
      this.state.azimuth = this.targetState.azimuth;
      this.state.altitude = this.targetState.altitude;
      this.state.roll = this.targetState.roll ?? 0;
      this.applyCamera();
    }
  }

  setFov(value: number, immediate = false) {
    if (!Number.isFinite(value)) throw new RangeError('FOV must be a finite number.');
    this.zoomAnchor = null;
    this.targetState.fov = clamp(value, MIN_FOV, this.maxFov());
    if (immediate) {
      this.state.fov = this.targetState.fov;
      this.applyCamera();
    }
  }

  getAzimuthDegrees() {
    return normalizeAnglePositive(this.state.azimuth) * RAD;
  }
  getAltitudeDegrees() {
    return this.state.altitude * RAD;
  }
  getFov() {
    return this.state.fov;
  }

  private maxFov() {
    return this.projection === 'perspective' ? MAX_FOV : 185;
  }
  setProjection(value: ProjectionKind) {
    if (!isProjectionKind(value)) throw new RangeError('Unknown projection.');
    this.projection = value;
    this.camera.userData['projection'] = value;
    this.setFov(this.state.fov, true);
    this.resetGesture(performance.now());
    this.applyCamera();
  }
  getProjection() {
    return this.projection;
  }
  getCameraMode() {
    return this.mode;
  }
  getRollDegrees() {
    return (this.state.roll ?? 0) * RAD;
  }
  setCameraMode(value: 'horizon' | 'free') {
    if (value !== 'horizon' && value !== 'free') throw new RangeError('Unknown camera mode.');
    this.mode = value;
    this.zoomAnchor = null;
    this.stopInertia();
    Object.assign(this.targetState, this.state);
    if (value === 'horizon') this.state.roll = this.targetState.roll = 0;
    this.resetGesture(performance.now());
    this.applyCamera();
  }
  setRoll(value: number, immediate = false) {
    if (!Number.isFinite(value)) throw new RangeError('Roll must be finite.');
    if (this.mode !== 'free') this.setCameraMode('free');
    this.zoomAnchor = null;
    this.targetState.roll = angleDifference(value * DEG, 0);
    if (immediate) {
      this.state.roll = this.targetState.roll;
      this.applyCamera();
    }
  }
  private solveAnchor(camera: CameraState, viewport: Viewport, direction: V3, pixel: ScreenPoint) {
    return this.mode === 'free'
      ? pointSkyAtPixelFree(camera, viewport, direction, pixel)
      : pointSkyAtPixel(camera, viewport, direction, pixel);
  }
  private quaternion(state: StellariumCameraState, output: THREE.Quaternion) {
    const b = basis(this.geometry(state, this.viewport()));
    const matrix = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(b.right[0], b.right[2], -b.right[1]),
      new THREE.Vector3(b.up[0], b.up[2], -b.up[1]),
      new THREE.Vector3(-b.forward[0], -b.forward[2], b.forward[1]),
    );
    return output.setFromRotationMatrix(matrix);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.resizeObserver?.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.canvas.removeEventListener('lostpointercapture', this.onPointerCancel);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.onResize);
    this.onBlur();
  }

  private viewport(): Viewport {
    return {
      width: Math.max(1, this.canvas.clientWidth),
      height: Math.max(1, this.canvas.clientHeight),
    };
  }

  private localPoint(clientX: number, clientY: number): ScreenPoint {
    const rect = this.canvas.getBoundingClientRect();
    const viewport = this.viewport();
    return {
      x: ((clientX - rect.left) * viewport.width) / Math.max(1, rect.width),
      y: ((clientY - rect.top) * viewport.height) / Math.max(1, rect.height),
    };
  }

  private geometry(state: StellariumCameraState, viewport: Viewport): CameraState {
    const aspect = viewport.width / viewport.height;
    return {
      azimuthRad: state.azimuth,
      altitudeRad: state.altitude,
      rollRad: state.roll ?? 0,
      fovRad:
        aspect >= 1
          ? state.fov * DEG
          : axisFov(state.fov * DEG, 1, aspect, this.projection, viewportViewer(viewport)),
      projection: this.projection,
    };
  }

  private acceptAnchor(result: AnchoredCamera, immediate: boolean) {
    this.anchorResult = result;
    this.targetState.azimuth = result.camera.azimuthRad;
    this.targetState.altitude = result.camera.altitudeRad;
    this.targetState.roll = result.camera.rollRad;
    if (immediate) {
      this.state.azimuth = result.camera.azimuthRad;
      this.state.altitude = result.camera.altitudeRad;
      this.state.roll = result.camera.rollRad;
      this.state.fov = this.targetState.fov;
    }
  }

  private stopInertia() {
    this.velocityAzimuth = 0;
    this.velocityAltitude = 0;
  }

  private readonly onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    this.onManualMove?.();
    this.canvas.focus({ preventScroll: true });
    this.zoomAnchor = null;
    Object.assign(this.targetState, this.state);
    this.pointers.set(event.pointerId, this.localPoint(event.clientX, event.clientY));
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      /* Capture may be unavailable. */
    }
    this.stopInertia();
    this.resetGesture(event.timeStamp);
  };

  private readonly onPointerMove = (event: PointerEvent) => {
    if (!this.pointers.has(event.pointerId) || !this.gesture) return;
    event.preventDefault();
    this.pointers.set(event.pointerId, this.localPoint(event.clientX, event.clientY));
    const [a, b] = [...this.pointers.values()];
    if (!a) return;
    const now = b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a;
    let pointing = this.gesture.camera;
    if (b) {
      const distance = Math.hypot(b.x - a.x, b.y - a.y);
      // A coincident pair must acquire a baseline before applying a pinch ratio.
      if (this.gesture.distance <= 1 || distance <= 1) {
        this.resetGesture(event.timeStamp);
        return;
      }
      const startVertical = fovXY(pointing, this.gesture.viewport).y * RAD;
      this.targetState.fov = clamp(
        (startVertical * this.gesture.distance) / distance,
        MIN_FOV,
        this.maxFov(),
      );
      pointing = {
        ...pointing,
        fovRad: this.geometry(this.targetState, this.gesture.viewport).fovRad,
        rollRad:
          this.mode === 'free'
            ? this.gesture.camera.rollRad +
              angleDifference(Math.atan2(b.y - a.y, b.x - a.x), this.gesture.angle)
            : 0,
      };
    }
    const beforeAzimuth = this.state.azimuth,
      beforeAltitude = this.state.altitude;
    const result =
      b || this.mode === 'free'
        ? this.solveAnchor(
            pointing,
            this.gesture.viewport,
            screenToSky(this.gesture.camera, this.gesture.viewport, this.gesture.down),
            now,
          )
        : panFrom(this.gesture.camera, this.gesture.viewport, this.gesture.down, now);
    this.acceptAnchor(result, true);
    const dt = clamp((event.timeStamp - this.gestureTime) / 1000, 1 / 240, 0.05);
    // Constrained poles should not launch a large yaw inertia on release.
    if (!b && this.mode === 'horizon' && result.exact && Math.abs(this.state.altitude) < 85 * DEG) {
      const delta = angleDifference(this.state.azimuth, beforeAzimuth);
      this.velocityAzimuth = lerp(this.velocityAzimuth, clamp(delta / dt, -8, 8), 0.35);
      this.velocityAltitude = lerp(
        this.velocityAltitude,
        clamp((this.state.altitude - beforeAltitude) / dt, -8, 8),
        0.35,
      );
    } else this.stopInertia();
    this.gestureTime = event.timeStamp;
    this.applyCamera();
  };

  private readonly onPointerUp = (event: PointerEvent) => {
    if (!this.pointers.delete(event.pointerId)) return;
    if (this.canvas.hasPointerCapture(event.pointerId))
      this.canvas.releasePointerCapture(event.pointerId);
    this.resetGesture(event.timeStamp);
  };

  private readonly onPointerCancel = (event: PointerEvent) => {
    if (!this.pointers.delete(event.pointerId)) return;
    this.stopInertia();
    this.resetGesture(event.timeStamp);
  };

  private resetGesture(timeStamp: number) {
    const [a, b] = [...this.pointers.values()];
    this.gestureTime = timeStamp;
    if (!a) {
      this.gesture = null;
      return;
    }
    const viewport = this.viewport();
    this.gesture = {
      camera: this.geometry(this.state, viewport),
      viewport,
      down: b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a,
      distance: b ? Math.hypot(b.x - a.x, b.y - a.y) : 0,
      angle: b ? Math.atan2(b.y - a.y, b.x - a.x) : 0,
    };
  }

  private readonly onWheel = (event: WheelEvent) => {
    event.preventDefault();
    this.stopInertia();
    const delta =
      event.deltaY *
      (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.viewport().height : 1);
    const viewport = this.viewport();
    const pixel = this.localPoint(event.clientX, event.clientY);
    this.zoomAnchor = this.isTracking?.()
      ? null
      : { direction: screenToSky(this.geometry(this.state, viewport), viewport, pixel), pixel };
    this.targetState.fov = clamp(
      this.targetState.fov * Math.exp(clamp(delta * 0.0015, -50, 50)),
      MIN_FOV,
      this.maxFov(),
    );
    if (this.pointers.size && this.zoomAnchor) {
      // A wheel event during drag commits the new FOV and re-bases that drag.
      // Otherwise its old FOV would fight the animated wheel anchor next frame.
      this.acceptAnchor(
        this.solveAnchor(
          this.geometry(this.targetState, viewport),
          viewport,
          this.zoomAnchor.direction,
          pixel,
        ),
        true,
      );
      this.zoomAnchor = null;
      this.applyCamera();
      this.resetGesture(event.timeStamp);
    }
  };

  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (
      event.target instanceof HTMLElement &&
      (event.target.matches('input, select, textarea, button') || event.target.isContentEditable)
    )
      return;
    if (
      ![
        'ArrowLeft',
        'ArrowRight',
        'ArrowUp',
        'ArrowDown',
        'KeyW',
        'KeyA',
        'KeyS',
        'KeyD',
        'Equal',
        'Minus',
        'NumpadAdd',
        'NumpadSubtract',
        'ShiftLeft',
        'ShiftRight',
        'KeyQ',
        'KeyE',
      ].includes(event.code)
    )
      return;
    if (!event.code.startsWith('Shift')) event.preventDefault();
    if (
      !this.keys.has(event.code) &&
      ![
        'Equal',
        'Minus',
        'NumpadAdd',
        'NumpadSubtract',
        'ShiftLeft',
        'ShiftRight',
        'KeyQ',
        'KeyE',
      ].includes(event.code)
    )
      this.onManualMove?.();
    this.keys.add(event.code);
    this.zoomAnchor = null;
    this.stopInertia();
  };

  private readonly onKeyUp = (event: KeyboardEvent) => {
    this.keys.delete(event.code);
  };

  private updateKeyboard(dt: number) {
    if (!this.keys.size) return;
    const fast = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const step = clamp(this.targetState.fov * 0.85, MIN_FOV, 90) * DEG * (fast ? 3 : 1) * dt;
    const yaw =
      (Number(this.keys.has('ArrowLeft') || this.keys.has('KeyA')) -
        Number(this.keys.has('ArrowRight') || this.keys.has('KeyD'))) *
      step;
    const pitch =
      (Number(this.keys.has('ArrowUp') || this.keys.has('KeyW')) -
        Number(this.keys.has('ArrowDown') || this.keys.has('KeyS'))) *
      step;
    if (this.mode === 'free') {
      this.quaternion(this.targetState, this.targetOrientation);
      this.targetOrientation.multiply(
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -yaw),
      );
      this.targetOrientation.multiply(
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), pitch),
      );
      const roll = (Number(this.keys.has('KeyQ')) - Number(this.keys.has('KeyE'))) * dt;
      this.targetOrientation.multiply(
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll),
      );
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.targetOrientation),
        r = new THREE.Vector3(1, 0, 0).applyQuaternion(this.targetOrientation);
      const pose = cameraFromBasis(
        this.geometry(this.targetState, this.viewport()),
        [f.x, -f.z, f.y],
        [r.x, -r.z, r.y],
      );
      this.targetState.azimuth = pose.azimuthRad;
      this.targetState.altitude = pose.altitudeRad;
      this.targetState.roll = pose.rollRad;
    } else {
      this.targetState.azimuth += yaw;
      this.targetState.altitude = clamp(
        this.targetState.altitude + pitch,
        -Math.PI / 2,
        Math.PI / 2,
      );
    }
    const zoomStep = (fast ? 2.4 : 1.4) * dt;
    if (this.keys.has('Equal') || this.keys.has('NumpadAdd'))
      this.targetState.fov *= Math.exp(-zoomStep);
    if (this.keys.has('Minus') || this.keys.has('NumpadSubtract'))
      this.targetState.fov *= Math.exp(zoomStep);
    this.targetState.fov = clamp(this.targetState.fov, MIN_FOV, this.maxFov());
  }

  private updateInertia(dt: number) {
    if (this.pointers.size || this.zoomAnchor) return;
    this.targetState.azimuth += this.velocityAzimuth * dt;
    this.targetState.altitude = clamp(
      this.targetState.altitude + this.velocityAltitude * dt,
      -Math.PI / 2,
      Math.PI / 2,
    );
    const damping = Math.exp(-8 * dt);
    this.velocityAzimuth *= damping;
    this.velocityAltitude *= damping;
  }

  private readonly onResize = () => {
    this.syncAspectRatio();
    this.zoomAnchor = null;
    Object.assign(this.targetState, this.state);
    this.resetGesture(performance.now());
    this.applyCamera();
  };

  private syncAspectRatio() {
    const viewport = this.viewport();
    setCameraViewport(this.camera, viewport.width, viewport.height);
  }

  private readonly onBlur = () => {
    this.keys.clear();
    this.pointers.clear();
    this.gesture = null;
    this.zoomAnchor = null;
    this.stopInertia();
  };

  private readonly onContextMenu = (event: MouseEvent) => {
    event.preventDefault();
  };

  private applyCamera() {
    const { forward, up } = basis(this.geometry(this.state, this.viewport()));
    // ENU -> Three Y-up: (E, N, U) -> (E, U, -N). Explicit up is valid at zenith.
    this.camera.userData['projection'] = this.projection;
    this.camera.position.set(0, 0, 0);
    this.camera.up.set(up[0], up[2], -up[1]);
    this.camera.lookAt(forward[0], forward[2], -forward[1]);
    if (Math.abs(this.camera.fov - this.state.fov) > Math.max(1e-12, this.state.fov * 1e-9)) {
      this.camera.fov = this.state.fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
