import { createStore } from '@volynets/reflex-store';
import type { ProjectionKind } from '../../runtime/controls.ts';
import type { CameraCommands } from './commands.ts';

export function createCameraStore(commands: Partial<CameraCommands> = {}) {
  const store = createStore(
    {
      projection: 'perspective' as ProjectionKind,
      cameraMode: 'horizon' as 'horizon' | 'free',
      azimuth: 180,
      altitude: 22,
      fov: 64,
      roll: 0,
      setProjection(value: ProjectionKind) {
        this.projection = value;
        commands.setProjection?.(value);
      },
      setCameraMode(value: 'horizon' | 'free') {
        this.cameraMode = value;
        if (value === 'horizon') this.roll = 0;
        commands.setCameraMode?.(value);
      },
      setRoll(value: number) {
        if (!Number.isFinite(value)) return;
        this.roll = value;
        this.cameraMode = 'free';
        commands.setCameraMode?.('free');
        commands.setRoll?.(value);
      },
      setFov(value: number) {
        if (!Number.isFinite(value) || value <= 0) return;
        this.fov = value;
        commands.setFov?.(value);
      },
      setView(azimuth: number, altitude: number, fov: number) {
        if (![azimuth, altitude, fov].every(Number.isFinite) || fov <= 0) return;
        this.azimuth = azimuth;
        this.altitude = altitude;
        this.fov = fov;
        commands.setView?.(azimuth, altitude, fov);
      },
    },
    { name: 'Stellune.camera' },
  );
  return store;
}
export type CameraStore = ReturnType<typeof createCameraStore>;
