import { expect, it } from 'vitest';
import { observeSky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { DEG, dot, type Vec3 } from '../src/astro/vec.ts';
import { lunarReflectance } from '../src/physics/moon.ts';
import { discLift, discScale, risenInto } from '../src/render/display.ts';
import { createLighting, DIRTY, downstream, FrameState, milkyWayVisible, updateLighting } from '../src/render/state.ts';
import { centrePixelAngle } from '../src/render/projection.ts';
import { loadEphemeris } from './helpers.ts';

const site = { latitude: 50.4501, longitude: 30.5234, height: 179 };

it.each([
  { sun: 0.001, view: 0.4, scale: 1, enabled: true, visible: false },
  { sun: 0, view: 0.4, scale: 1, enabled: true, visible: true },
  { sun: -0.001, view: 0.4, scale: 1, enabled: true, visible: true },
  { sun: -0.001, view: -0.04, scale: 1, enabled: true, visible: false },
  { sun: -0.001, view: -0.02, scale: 1, enabled: true, visible: true },
  { sun: -0.001, view: 0.4, scale: 0, enabled: true, visible: false },
  { sun: -0.001, view: 0.4, scale: 1, enabled: false, visible: false },
])(
  'sets Milky Way visibility to $visible for sun $sun, view $view, scale $scale, enabled $enabled',
  ({ sun, view, scale, enabled, visible }) => {
    const frame = new FrameState();
    // A depressed horizon verifies comparisons against the observer's horizon and its render margin.
    frame.horizonSin = -0.01;
    frame.sunApparent[2] = frame.horizonSin + sun;
    frame.view.highestSin = frame.horizonSin + view;
    expect(milkyWayVisible(frame, { milkyWay: enabled, milkyWayScale: scale })).toBe(visible);
  },
);

it('evaluates retarded positions at decade boundaries with only the requested chunk loaded', async () => {
  for (const year of [1900, 1910, 2000, 2030, 2100]) {
    const ephemeris = loadEphemeris();
    const time = Date.UTC(year, 0, 1);
    await ephemeris.prepare(instant(time).tdbSec);
    const sky = observeSky(ephemeris, site, time);
    for (const obj of [sky.sun, sky.moon, ...sky.planets]) {
      expect(Math.hypot(...obj.direction)).toBeCloseTo(1, 11);
      expect(obj.angularRadius).toBeGreaterThan(0);
    }
  }
});

it('expires lunar shading from the integration epoch in both directions and after a site change', async () => {
  const ephemeris = loadEphemeris();
  const time = Date.UTC(2026, 7, 28);
  await ephemeris.prepare(instant(time).tdbSec);
  const map = { width: 1, height: 1, luminance: new Float32Array([1]) };
  const at = (s: number) => observeSky(ephemeris, site, time + s * 1000);
  const fresh = (s: number) => updateLighting(createLighting(), at(s), map);
  const l = updateLighting(createLighting(), at(0), map);
  const initial = l.moonPhotometry,
    initialMoon = [...l.moon.irradiance];
  updateLighting(l, at(30), map);
  updateLighting(l, at(59), map);
  expect(l.moonPhotometry).toBe(initial);
  updateLighting(l, at(60), map);
  expect(l.moonPhotometry).not.toBe(initial);
  expect([...l.moon.irradiance]).toEqual([...fresh(60).moon.irradiance]);
  // In fast time it lasts for ten frames, and the sky that time comes to rest on is lit once more.
  updateLighting(l, at(30), map);
  const late = l.moonPhotometry;
  const rest = at(0);
  updateLighting(l, rest, map);
  expect(l.moonPhotometry).toBe(late);
  expect(l.moonPending).toBe(true);
  updateLighting(l, rest, map);
  expect(l.moonPending).toBe(false);
  expect([...l.moon.irradiance]).toEqual(initialMoon);
  // In place, every value is what a fresh lighting of the same sky holds.
  const f = fresh(0);
  for (const key of ['enuToGalactic', 'enuToEcliptic', 'moonBrightAxis', 'sunEclipticLongitude'] as const)
    expect(l[key]).toEqual(f[key]);
  for (const key of ['sun', 'moon'] as const) expect([...l[key].irradiance]).toEqual([...f[key].irradiance]);
  expect(l.planets.map((p) => [...p.irradiance, p.shape, p.angularRadius])).toEqual(
    f.planets.map((p) => [...p.irradiance, p.shape, p.angularRadius]),
  );
  const back = l.moonPhotometry;
  updateLighting(l, observeSky(ephemeris, { ...site, latitude: -35 }, time), map);
  expect(l.moonPhotometry).not.toBe(back);
});

it('fades the directly lit crescent to zero at conjunction on either side of the longitude wrap', () => {
  for (const lon of [Math.PI, -Math.PI]) {
    expect(lunarReflectance(Math.PI, lon, 0, 0).every((v) => v === 0)).toBe(true);
    expect(lunarReflectance(Math.PI - 1e-6, lon, 0, 0).every((v) => v > 0 && v < 1e-12)).toBe(true);
  }
});

it('conserves lunar flux and keeps the glare on the bright limb of waxing and waning crescents', async () => {
  const ephemeris = loadEphemeris();
  const map = { width: 1, height: 1, luminance: new Float32Array([1]) };
  for (const day of [6, 12]) {
    const time = Date.UTC(2026, 11, day, day === 6 ? 4 : 15);
    await ephemeris.prepare(instant(time).tdbSec);
    const sky = observeSky(ephemeris, site, time);
    const { moonPhotometry, moonBrightAxis, moonlight, moon } = updateLighting(createLighting(), sky, map);
    const { glare } = moonPhotometry!;
    expect(sky.moon.illuminatedFraction).toBeLessThan(0.2);
    expect(dot(moonBrightAxis, moon.direction)).toBeCloseTo(0, 9);
    expect(dot(moonBrightAxis, sky.sun.direction)).toBeGreaterThan(0);
    expect(glare.reduce((sum, [, , w]) => sum + w, 0)).toBeCloseTo(1, 10);
    const along = glare.reduce((sum, [x, , w]) => sum + x * w, 0);
    expect(along).toBeGreaterThan(0.6);
    // The light of the sky and of the ground comes from there, not from the middle of the disc.
    expect(dot(moonlight, moonBrightAxis) / Math.sin(moon.angularRadius)).toBeCloseTo(along, 3);
    expect(moon.angularRadius).toBe(sky.moon.angularRadius);
  }
});

it('holds the naked-eye diameter in wide views and preserves close-ups and eclipses', async () => {
  const ephemeris = loadEphemeris();
  const time = Date.UTC(2026, 7, 28, 22);
  await ephemeris.prepare(instant(time).tdbSec);
  const sky = observeSky(ephemeris, site, time);
  const alpha = sky.moon.angularRadius;
  for (const height of [360, 720, 1080]) {
    for (const fov of [30, 70, 100, 150].map((d) => d * DEG)) {
      const scale = discScale(sky, fov, height);
      expect((2 * alpha * scale) / centrePixelAngle(fov, height)).toBeCloseTo((2 * alpha) / DEG / 0.0213, 1);
      expect(discScale({ moon: sky.moon, sun: { ...sky.sun, direction: sky.moon.direction } }, fov, height)).toBe(1);
      // They rise and set as large as they are above.
      const rolled = ([x, y, z]: Vec3): Vec3 => [z, x, y];
      const low = {
        moon: { ...sky.moon, direction: rolled(sky.moon.direction) },
        sun: { ...sky.sun, direction: rolled(sky.sun.direction) },
      };
      expect(discScale(low, fov, height)).toBeCloseTo(scale, 12);
    }
    expect(discScale(sky, 3 * DEG, height)).toBe(1);
  }
});

it('never lets the larger discs meet while the Sun and the Moon stand apart', async () => {
  const ephemeris = loadEphemeris();
  const time = Date.UTC(2026, 7, 28, 22);
  await ephemeris.prepare(instant(time).tdbSec);
  const { sun, moon } = observeSky(ephemeris, site, time),
    alpha = Math.max(sun.angularRadius, moon.angularRadius);
  const at = (elevation: number): Vec3 => [0, Math.cos(elevation), Math.sin(elevation)];
  let nearest = Infinity;
  for (const fov of [30, 70, 120, 150])
    for (let low = -1; low < 30; low += 0.25)
      for (let apart = 0.6; apart < 30; apart += 0.1) {
        // One over the other, where the lift brings them together most.
        const [a, b] = [low * DEG, (low + apart) * DEG];
        const scale = discScale(
          { sun: { ...sun, direction: at(a) }, moon: { ...moon, direction: at(b) } },
          fov * DEG,
          720,
        );
        const drawn = alpha * scale,
          gap = b + discLift(b, alpha, drawn) - a - discLift(a, alpha, drawn) - 2 * drawn;
        nearest = Math.min(nearest, gap / DEG);
      }
  expect(nearest).toBeGreaterThan(0);
});

it('lets the larger disc of a wide view rise and set when its body does', () => {
  const alpha = 0.26;
  for (const drawn of [0.3, 0.8, 1.6, 4]) {
    const at = (height: number) => height + discLift(height, alpha, drawn);
    // The upper limb comes up with the upper limb, and the lower one leaves the skyline with the lower one.
    expect(at(-alpha) + drawn).toBeCloseTo(0, 12);
    expect(at(0)).toBe(0);
    expect(at(alpha) - drawn).toBeCloseTo(0, 12);
    expect(at(-5) + drawn).toBeLessThan(0);
    let last = at(-1);
    for (let height = -1; height < 20; height += 0.01) {
      const now = at(height);
      expect(Math.abs(now - height)).toBeLessThan(drawn - alpha + 1e-12);
      if (height > -1) expect(now - last).toBeGreaterThan(0.0049);
      last = now;
    }
    expect(discLift(alpha + 3 * drawn, alpha, drawn)).toBe(0);
  }
  // A close view has the body as it is, where it is.
  expect(discLift(0.1, alpha, alpha)).toBe(0);
});

it('has the stray light of a setting disc come from what is left of it', () => {
  const at = (degrees: number): [number, number, number] => [
    0.6 * Math.cos(degrees * DEG),
    0.8 * Math.cos(degrees * DEG),
    Math.sin(degrees * DEG),
  ];
  const middle = (centre: number, skyline = 0) => {
    const [x, y, z] = risenInto([0, 0, 0], at(centre), (centre + 0.25) * DEG, skyline * DEG);
    expect(x / y).toBeCloseTo(0.75, 12);
    return Math.asin(z) / DEG;
  };
  expect(middle(3)).toBeCloseTo(3, 12);
  expect(middle(0.25)).toBeCloseTo(0.25, 12);
  expect(middle(0)).toBeCloseTo(0.125, 12);
  expect(middle(-0.15)).toBeCloseTo(0.05, 12);
  expect(middle(-0.4, -0.4)).toBeCloseTo(-0.275, 12);
});

it('propagates every render cause once and never invalidates an upstream pass', () => {
  const { ATMOSPHERE, SKY_MAP, LIGHTING, SCENE, STARS, ADAPT, DISPLAY } = DIRTY;
  const lit = LIGHTING | SCENE | ADAPT | DISPLAY;
  expect(downstream(ATMOSPHERE)).toBe(ATMOSPHERE | SKY_MAP | lit);
  expect(downstream(SKY_MAP)).toBe(SKY_MAP | lit);
  expect(downstream(LIGHTING)).toBe(lit);
  for (const pass of [SCENE, STARS, ADAPT, DISPLAY]) expect(downstream(pass)).toBe(pass | DISPLAY);
  for (let mask = 0; mask < 128; mask++) expect(downstream(downstream(mask))).toBe(downstream(mask));
});
