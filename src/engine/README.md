# Engine module API

`@engine` is the stable import alias for `src/engine`. The same mapping is
configured for TypeScript and Vite, including server rendering.

## Public entry points

```ts
import { astronomy } from '@engine';
import { SimulationClock, calculateBodies } from '@engine/astronomy';
import { observe, createObservationEnvironment } from '@engine/observation';
import { createAtmosphere, StellariumCameraController } from '@engine/scene';
```

The root entry exports the four domains as namespaces. Domain entry points
export their public values directly, keeping call sites readable and allowing
each area to evolve behind a single boundary. Application code should usually
import from a domain entry point; use the root namespace when composing domains.

`@engine/planetary` provides physical surface/volume assets, spectral fields,
SPICE state, body-independent reference transport and calibrated-observation
tools. The scene backend consumes small world-state constants and keeps planetary
radiance and optical fields on the GPU. See [physical rendering and data import](../../docs/planetary-rendering.md).

## Focused subpaths

Use a subpath when a module is intentionally loaded on demand or when working
with a specialized part of a domain:

```ts
const { stars } = await import('@engine/scene/catalog');
const layers = await import('@engine/scene/secondaryLayers');
import { importAtmosphereFile } from '@engine/observation/data/adapters';
```

The star catalog stays behind its own subpath for on-demand loading. Engine
implementation files use relative imports, while application code uses the
public `@engine` entry points.

Tests that run directly in Node keep relative imports because they do not pass
through the Vite resolver. The `@engine` alias is intended for application and
bundled code.

Domain-independent helpers live in `src/shared/`: scalar/vector math, sampling,
and Three.js resource/state utilities. Engine modules import them directly;
domain entry points retain their existing public exports. Development scripts,
Vite plugins and browser profiles live in [`tools/`](../../tools/README.md).
