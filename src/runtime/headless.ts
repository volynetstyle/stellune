/** This entry compiles with ES2022 only: no DOM library, Three.js, framework or browser runtime. */
export { createObservationRuntime } from './simulation/observation.ts';
export { createObservationContext } from '../observation/context/create.ts';
export { createObservationEnvironment } from '../observation/environment/state.ts';
export type { ObservationEnvironment } from '../observation/environment/state.ts';
export type { ObservationContext, ObservationSnapshot } from '../observation/context/types.ts';
