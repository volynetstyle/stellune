import * as THREE from "three";
import {
  CAMERA_EYE_HEIGHT,
  clamp,
  DEG,
  lerp,
  lerpAngle,
  normalizeAnglePositive,
  RAD,
  sphericalToCartesian,
  WORLD_UP,
} from "./math";

interface StellariumCameraState {
  azimuth: number;
  altitude: number;
  fov: number;
}

interface PointerPosition {
  x: number;
  y: number;
}

export class StellariumCameraController {
  private static readonly MIN_FOV = 0.2;
  private static readonly MAX_FOV = 135;

  private static readonly CAMERA_RESPONSE = 18;
  private static readonly INERTIA_DAMPING = 8;

  private static readonly DRAG_GAIN = 1.55;
  private static readonly WHEEL_SPEED = 0.0015;

  private static readonly MIN_ALTITUDE = -89.2 * DEG;
  private static readonly MAX_ALTITUDE = 89.2 * DEG;

  private readonly canvas: HTMLCanvasElement;
  private readonly camera: THREE.PerspectiveCamera;

  private readonly state: StellariumCameraState;
  private readonly targetState: StellariumCameraState;

  private readonly pointers = new Map<number, PointerPosition>();
  private readonly keys = new Set<string>();

  private resizeObserver?: ResizeObserver;

  private gestureX = 0;
  private gestureY = 0;
  private gestureDistance = 0;
  private gestureTime = 0;

  private velocityAzimuth = 0;
  private velocityAltitude = 0;

  private disposed = false;

  onManualMove?: () => void;
  onZoom?: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    camera: THREE.PerspectiveCamera,
    initial: StellariumCameraState,
  ) {
    this.canvas = canvas;
    this.camera = camera;

    this.state = { ...initial };
    this.targetState = { ...initial };

    // Important for Pointer Events on touch devices.
    //
    // Without this, Safari/Chrome may decide that you intended to scroll
    // the page, zoom the browser, summon the spirits, etc.
    canvas.style.touchAction = "none";
    canvas.style.userSelect = "none";
    canvas.style.overscrollBehavior = "none";

    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerCancel);
    canvas.addEventListener(
      "lostpointercapture",
      this.onLostPointerCapture,
    );

    canvas.addEventListener("wheel", this.onWheel, {
      passive: false,
    });

    canvas.addEventListener("contextmenu", this.onContextMenu);

    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(this.onResize);
      this.resizeObserver.observe(canvas);
    } else {
      window.addEventListener("resize", this.onResize);
    }

    this.syncAspectRatio();
    this.applyCamera();
  }

  update(dt: number) {
    if (this.disposed) return;

    // Do not allow a huge animation jump after the tab was suspended.
    dt = Math.min(dt, 0.05);

    this.updateKeyboard(dt);
    this.updateInertia(dt);

    const response = 1 - Math.exp(
      -dt * StellariumCameraController.CAMERA_RESPONSE,
    );

    this.state.azimuth = lerpAngle(
      this.state.azimuth,
      this.targetState.azimuth,
      response,
    );

    this.state.altitude = lerp(
      this.state.altitude,
      this.targetState.altitude,
      response,
    );

    this.state.fov = lerp(
      this.state.fov,
      this.targetState.fov,
      response,
    );

    this.applyCamera();
  }

  lookAtAzAlt(
    azimuthDegrees: number,
    altitudeDegrees: number,
    immediate = false,
  ) {
    const azimuth = azimuthDegrees * DEG;
    const altitude =
      clamp(altitudeDegrees, -89.2, 89.2) * DEG;

    this.targetState.azimuth = azimuth;
    this.targetState.altitude = altitude;

    this.velocityAzimuth = 0;
    this.velocityAltitude = 0;

    if (immediate) {
      this.state.azimuth = azimuth;
      this.state.altitude = altitude;
      this.applyCamera();
    }
  }

  setFov(value: number, immediate = false) {
    const fov = clamp(
      value,
      StellariumCameraController.MIN_FOV,
      StellariumCameraController.MAX_FOV,
    );

    this.targetState.fov = fov;

    if (immediate) {
      this.state.fov = fov;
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

  getTargetFov() {
    return this.targetState.fov;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;

    this.resizeObserver?.disconnect();

    this.canvas.removeEventListener(
      "pointerdown",
      this.onPointerDown,
    );

    this.canvas.removeEventListener(
      "pointermove",
      this.onPointerMove,
    );

    this.canvas.removeEventListener(
      "pointerup",
      this.onPointerUp,
    );

    this.canvas.removeEventListener(
      "pointercancel",
      this.onPointerCancel,
    );

    this.canvas.removeEventListener(
      "lostpointercapture",
      this.onLostPointerCapture,
    );

    this.canvas.removeEventListener(
      "wheel",
      this.onWheel,
    );

    this.canvas.removeEventListener(
      "contextmenu",
      this.onContextMenu,
    );

    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    window.removeEventListener("resize", this.onResize);

    this.pointers.clear();
    this.keys.clear();
  }

  // -------------------------------------------------------------------------
  // Pointer input
  // -------------------------------------------------------------------------

  private readonly onPointerDown = (
    event: PointerEvent,
  ) => {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }

    event.preventDefault();

    this.onManualMove?.();

    this.pointers.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });

    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      // Some browsers may reject capture in unusual lifecycle situations.
    }

    this.velocityAzimuth = 0;
    this.velocityAltitude = 0;

    this.resetGesture(event.timeStamp);
  };

  private readonly onPointerMove = (
    event: PointerEvent,
  ) => {
    if (!this.pointers.has(event.pointerId)) {
      return;
    }

    event.preventDefault();

    this.pointers.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });

    if (this.pointers.size === 1) {
      this.updateSinglePointerGesture(event);
      return;
    }

    this.updateMultiPointerGesture(event);
  };

  private readonly onPointerUp = (
    event: PointerEvent,
  ) => {
    if (!this.pointers.has(event.pointerId)) return;

    this.pointers.delete(event.pointerId);

    if (this.canvas.hasPointerCapture(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId);
    }

    this.resetGesture(event.timeStamp);
  };

  private readonly onPointerCancel = (
    event: PointerEvent,
  ) => {
    this.pointers.delete(event.pointerId);

    this.velocityAzimuth = 0;
    this.velocityAltitude = 0;

    this.resetGesture(event.timeStamp);
  };

  private readonly onLostPointerCapture = (
    event: PointerEvent,
  ) => {
    if (!this.pointers.has(event.pointerId)) return;

    this.pointers.delete(event.pointerId);
    this.resetGesture(event.timeStamp);
  };

  private updateSinglePointerGesture(
    event: PointerEvent,
  ) {
    const pointer = this.pointers.values().next().value as
      | PointerPosition
      | undefined;

    if (!pointer) return;

    const dx = pointer.x - this.gestureX;
    const dy = pointer.y - this.gestureY;

    const dt = clamp(
      (event.timeStamp - this.gestureTime) / 1000,
      1 / 240,
      0.05,
    );

    const sensitivity = this.dragRadiansPerPixel();

    const deltaAzimuth = dx * sensitivity;
    const deltaAltitude = dy * sensitivity;

    this.targetState.azimuth += deltaAzimuth;

    this.targetState.altitude = clamp(
      this.targetState.altitude + deltaAltitude,
      StellariumCameraController.MIN_ALTITUDE,
      StellariumCameraController.MAX_ALTITUDE,
    );

    // Low-pass velocity estimation gives a small amount of inertia
    // without turning the sky into an ice rink.
    const velocityResponse = 0.35;

    this.velocityAzimuth = lerp(
      this.velocityAzimuth,
      clamp(deltaAzimuth / dt, -8, 8),
      velocityResponse,
    );

    this.velocityAltitude = lerp(
      this.velocityAltitude,
      clamp(deltaAltitude / dt, -8, 8),
      velocityResponse,
    );

    this.gestureX = pointer.x;
    this.gestureY = pointer.y;
    this.gestureTime = event.timeStamp;
  }

  private updateMultiPointerGesture(
    event: PointerEvent,
  ) {
    const iterator = this.pointers.values();

    const a = iterator.next().value as
      | PointerPosition
      | undefined;

    const b = iterator.next().value as
      | PointerPosition
      | undefined;

    if (!a || !b) return;

    const x = (a.x + b.x) * 0.5;
    const y = (a.y + b.y) * 0.5;

    const distance = Math.hypot(
      b.x - a.x,
      b.y - a.y,
    );

    if (this.gestureDistance <= 0) {
      this.gestureX = x;
      this.gestureY = y;
      this.gestureDistance = distance;
      this.gestureTime = event.timeStamp;
      return;
    }

    // Moving both fingers rotates the sky.
    const dx = x - this.gestureX;
    const dy = y - this.gestureY;

    const sensitivity = this.dragRadiansPerPixel();

    this.targetState.azimuth += dx * sensitivity;

    this.targetState.altitude = clamp(
      this.targetState.altitude + dy * sensitivity,
      StellariumCameraController.MIN_ALTITUDE,
      StellariumCameraController.MAX_ALTITUDE,
    );

    // Pinch apart -> smaller FOV -> zoom in.
    if (distance > 1) {
      this.onZoom?.();
      const zoomRatio =
        this.gestureDistance / distance;

      this.targetState.fov = clamp(
        this.targetState.fov * zoomRatio,
        StellariumCameraController.MIN_FOV,
        StellariumCameraController.MAX_FOV,
      );
    }

    this.velocityAzimuth = 0;
    this.velocityAltitude = 0;

    this.gestureX = x;
    this.gestureY = y;
    this.gestureDistance = distance;
    this.gestureTime = event.timeStamp;
  }

  private resetGesture(timeStamp: number) {
    if (this.pointers.size === 0) {
      this.gestureDistance = 0;
      this.gestureTime = timeStamp;
      return;
    }

    if (this.pointers.size === 1) {
      const pointer =
        this.pointers.values().next().value as PointerPosition;

      this.gestureX = pointer.x;
      this.gestureY = pointer.y;

      this.gestureDistance = 0;
      this.gestureTime = timeStamp;

      return;
    }

    const iterator = this.pointers.values();

    const a = iterator.next().value as PointerPosition;
    const b = iterator.next().value as PointerPosition;

    this.gestureX = (a.x + b.x) * 0.5;
    this.gestureY = (a.y + b.y) * 0.5;

    this.gestureDistance = Math.hypot(
      b.x - a.x,
      b.y - a.y,
    );

    this.gestureTime = timeStamp;
  }

  // -------------------------------------------------------------------------
  // Wheel / trackpad
  // -------------------------------------------------------------------------

  private readonly onWheel = (
    event: WheelEvent,
  ) => {
    event.preventDefault();

    this.onManualMove?.();

    const delta = this.normalizeWheel(event);
    this.onZoom?.();

    // Exponential scaling feels much better across 0.2° -> 100°
    // than adding/subtracting a constant amount.
    const zoomFactor = Math.exp(
      delta * StellariumCameraController.WHEEL_SPEED,
    );

    this.targetState.fov = clamp(
      this.targetState.fov * zoomFactor,
      StellariumCameraController.MIN_FOV,
      StellariumCameraController.MAX_FOV,
    );
  };

  private normalizeWheel(event: WheelEvent) {
    switch (event.deltaMode) {
      case WheelEvent.DOM_DELTA_LINE:
        return event.deltaY * 16;

      case WheelEvent.DOM_DELTA_PAGE:
        return event.deltaY * this.canvas.clientHeight;

      default:
        return event.deltaY;
    }
  }

  // -------------------------------------------------------------------------
  // Keyboard
  // -------------------------------------------------------------------------

  private readonly onKeyDown = (
    event: KeyboardEvent,
  ) => {
    if (this.isEditableTarget(event.target)) {
      return;
    }

    if (!this.isCameraKey(event.code)) {
      return;
    }

    event.preventDefault();

    if (!this.keys.has(event.code)) {
      this.onManualMove?.();
    }

    this.keys.add(event.code);
    if(["Equal","Minus","NumpadAdd","NumpadSubtract"].includes(event.code)) this.onZoom?.();

    // Keyboard input should not fight pointer inertia.
    this.velocityAzimuth = 0;
    this.velocityAltitude = 0;
  };

  private readonly onKeyUp = (
    event: KeyboardEvent,
  ) => {
    this.keys.delete(event.code);
  };

  private updateKeyboard(dt: number) {
    if (this.keys.size === 0) return;

    const fast =
      this.keys.has("ShiftLeft") ||
      this.keys.has("ShiftRight");

    const angularSpeed =
      clamp(
        this.targetState.fov * 0.85,
        5,
        90,
      ) *
      DEG *
      (fast ? 3 : 1);

    const step = angularSpeed * dt;

    if (
      this.keys.has("ArrowLeft") ||
      this.keys.has("KeyA")
    ) {
      this.targetState.azimuth += step;
    }

    if (
      this.keys.has("ArrowRight") ||
      this.keys.has("KeyD")
    ) {
      this.targetState.azimuth -= step;
    }

    if (
      this.keys.has("ArrowUp") ||
      this.keys.has("KeyW")
    ) {
      this.targetState.altitude += step;
    }

    if (
      this.keys.has("ArrowDown") ||
      this.keys.has("KeyS")
    ) {
      this.targetState.altitude -= step;
    }

    this.targetState.altitude = clamp(
      this.targetState.altitude,
      StellariumCameraController.MIN_ALTITUDE,
      StellariumCameraController.MAX_ALTITUDE,
    );

    const zoomSpeed = fast ? 2.4 : 1.4;

    if (
      this.keys.has("Equal") ||
      this.keys.has("NumpadAdd")
    ) {
      this.targetState.fov *= Math.exp(
        -zoomSpeed * dt,
      );
    }

    if (
      this.keys.has("Minus") ||
      this.keys.has("NumpadSubtract")
    ) {
      this.targetState.fov *= Math.exp(
        zoomSpeed * dt,
      );
    }

    this.targetState.fov = clamp(
      this.targetState.fov,
      StellariumCameraController.MIN_FOV,
      StellariumCameraController.MAX_FOV,
    );
  }

  private isCameraKey(code: string) {
    return (
      code === "ArrowLeft" ||
      code === "ArrowRight" ||
      code === "ArrowUp" ||
      code === "ArrowDown" ||
      code === "KeyW" ||
      code === "KeyA" ||
      code === "KeyS" ||
      code === "KeyD" ||
      code === "Equal" ||
      code === "Minus" ||
      code === "NumpadAdd" ||
      code === "NumpadSubtract"
    );
  }

  private isEditableTarget(target: EventTarget | null) {
    if (!(target instanceof HTMLElement)) {
      return false;
    }

    return (
      target.matches(
        "input, select, textarea, button",
      ) || target.isContentEditable
    );
  }

  // -------------------------------------------------------------------------
  // Inertia
  // -------------------------------------------------------------------------

  private updateInertia(dt: number) {
    if (this.pointers.size > 0) {
      return;
    }

    if (
      Math.abs(this.velocityAzimuth) < 0.00001 &&
      Math.abs(this.velocityAltitude) < 0.00001
    ) {
      this.velocityAzimuth = 0;
      this.velocityAltitude = 0;
      return;
    }

    this.targetState.azimuth +=
      this.velocityAzimuth * dt;

    this.targetState.altitude = clamp(
      this.targetState.altitude +
        this.velocityAltitude * dt,
      StellariumCameraController.MIN_ALTITUDE,
      StellariumCameraController.MAX_ALTITUDE,
    );

    const damping = Math.exp(
      -StellariumCameraController.INERTIA_DAMPING *
        dt,
    );

    this.velocityAzimuth *= damping;
    this.velocityAltitude *= damping;
  }

  // -------------------------------------------------------------------------
  // Camera / viewport
  // -------------------------------------------------------------------------

  private dragRadiansPerPixel() {
    const height = Math.max(
      this.canvas.clientHeight,
      1,
    );

    const verticalFov =
      this.targetState.fov * DEG;

    return (
      (verticalFov / height) *
      StellariumCameraController.DRAG_GAIN
    );
  }

  private readonly onResize = () => {
    this.syncAspectRatio();
  };

  private syncAspectRatio() {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;

    if (width <= 0 || height <= 0) return;

    const aspect = width / height;

    if (
      Math.abs(this.camera.aspect - aspect) >
      0.0001
    ) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
  }

  private readonly onBlur = () => {
    this.keys.clear();
    this.pointers.clear();

    this.velocityAzimuth = 0;
    this.velocityAltitude = 0;

    this.gestureDistance = 0;
  };

  private readonly onContextMenu = (
    event: MouseEvent,
  ) => {
    event.preventDefault();
  };

  private applyCamera() {
    const target = sphericalToCartesian(
      1,
      this.state.azimuth,
      this.state.altitude,
    );

    this.camera.position.set(
      0,
      CAMERA_EYE_HEIGHT,
      0,
    );

    this.camera.up.copy(WORLD_UP);

    this.camera.lookAt(
      target.x,
      CAMERA_EYE_HEIGHT + target.y,
      target.z,
    );

    if (
      Math.abs(
        this.camera.fov - this.state.fov,
      ) > 0.001
    ) {
      this.camera.fov = this.state.fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
