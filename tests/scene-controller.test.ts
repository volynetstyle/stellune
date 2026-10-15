import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSceneController,
  type SceneDomains,
  type BatchAction,
} from '../src/app/store/sceneController.ts';
import type { SceneState } from '../src/app/store/sceneState.ts';
import type { SceneSnapshot, StellariumSceneApi } from '../src/runtime/createStellariumScene.ts';

function fixture() {
  let batches = 0;
  let stateDisposals = 0;
  let reveals = 0;
  const batch: BatchAction =
    (fn) =>
    (...args) => {
      batches++;
      fn(...args);
    };
  const controller = createSceneController(batch);
  const time = {
    currentDate: new Date('2026-10-10T12:00:00Z'),
    scale: 0,
    acceptFrame(date: Date, rate: number) {
      this.currentDate = date;
      this.scale = rate;
    },
  };
  const camera = {
    projection: 'stereographic',
    cameraMode: 'free',
    azimuth: 45,
    altitude: 30,
    fov: 120,
    roll: 15,
  };
  const selection = { focusedObject: 'Moon', current: null };
  const state = {
    snapshot: null as SceneSnapshot | null,
    errorMessage: '',
    eventCalculator: null,
    dispose() {
      stateDisposals++;
    },
  };
  const domains = {
    time,
    camera,
    selection,
    observer: { current: { name: 'Kyiv', latitude: 50.45, longitude: 30.52, elevation: 179 } },
    optics: { mode: 'camera', exposure: 2, limitingMagnitude: 8 },
    layers: {
      visible: {
        atmosphere: true,
        constellations: true,
        grid: false,
        landscape: true,
        labels: true,
        milkyWay: true,
      },
    },
    panels: {
      revealSelection() {
        reveals++;
      },
    },
    preferences: { locale: 'uk', translate: (text: string) => text },
  } as unknown as SceneDomains;
  controller.connect(domains, state as unknown as SceneState);
  return {
    controller,
    domains,
    state,
    batches: () => batches,
    stateDisposals: () => stateDisposals,
    reveals: () => reveals,
  };
}

function renderer(failOn?: string) {
  const calls: { name: string; args: unknown[] }[] = [];
  const api = new Proxy(
    {},
    {
      get:
        (_, name: string) =>
        (...args: unknown[]) => {
          calls.push({ name, args });
          if (name === failOn) throw new Error(`Failed ${name}`);
        },
    },
  ) as StellariumSceneApi;
  return { api, calls, count: (name: string) => calls.filter((call) => call.name === name).length };
}

test('controller initializes current domain values and owns renderer replacement and disposal', () => {
  const { controller, domains, stateDisposals } = fixture();
  const first = renderer();
  controller.attach(first.api);
  for (const [name, args] of [
    ['setDate', [domains.time.currentDate]],
    ['setLocation', [domains.observer.current]],
    ['setLocale', ['uk']],
    ['setView', [45, 30, 120]],
    ['setRoll', [15]],
    ['selectObject', ['Moon']],
    ['focusObject', ['Moon']],
  ] as const)
    assert.deepEqual(first.calls.find((call) => call.name === name)?.args, args);
  const calls = first.calls.length;
  controller.attach(first.api);
  assert.equal(first.calls.length, calls);
  const second = renderer();
  controller.attach(second.api);
  assert.equal(first.count('dispose'), 1);
  controller.dispose();
  controller.dispose();
  assert.equal(second.count('dispose'), 1);
  assert.equal(stateDisposals(), 1);
});

test('100 renderer snapshots update domain state in one action per frame without echoing commands', () => {
  const { controller, domains, state, batches } = fixture();
  const scene = renderer();
  controller.attach(scene.api);
  scene.calls.length = 0;
  for (let i = 0; i < 100; i++) {
    const frame = {
      date: new Date(Date.UTC(2026, 9, 10, 12, 0, i)),
      timeScale: -60,
      azimuth: i,
      altitude: 15,
      fov: 32,
      roll: 0,
      projection: 'perspective',
      cameraMode: 'horizon',
      selected: null,
    } as SceneSnapshot;
    controller.setFromSnapshot(frame);
    assert.equal(state.snapshot, frame);
  }
  assert.equal(batches(), 100);
  assert.equal(domains.time.scale, -60);
  assert.equal(domains.camera.azimuth, 99);
  assert.equal(domains.camera.fov, 32);
  assert.equal(domains.camera.cameraMode, 'horizon');
  assert.equal(domains.preferences.locale, 'uk');
  assert.equal(scene.calls.length, 0);
  controller.detach();
  const last = state.snapshot;
  controller.setFromSnapshot({ date: new Date() } as SceneSnapshot);
  assert.equal(state.snapshot, last);
});

test('renderer publications during attachment do not overwrite restored time and camera settings', () => {
  for (const projection of ['stereographic', 'certified'] as const) {
    const { controller, domains } = fixture();
    domains.camera.projection = projection;
    const initialDate = domains.time.currentDate;
    const scene = renderer();
    const setDate = scene.api.setDate;
    scene.api = new Proxy(scene.api, {
      get(target, key) {
        if (key !== 'setDate') return Reflect.get(target, key);
        return (date: Date) => {
          setDate(date);
          controller.setFromSnapshot({
            date,
            timeScale: 1,
            azimuth: 180,
            altitude: 22,
            fov: 64,
            roll: 0,
            projection: 'perspective',
            cameraMode: 'horizon',
            selected: null,
          } as SceneSnapshot);
        };
      },
    });
    controller.attach(scene.api);
    for (const [name, args] of [
      ['setDate', [initialDate]],
      ['setTimeScale', [0]],
      ['setProjection', [projection]],
      ['setCameraMode', ['free']],
      ['setView', [45, 30, 120]],
      ['setRoll', [15]],
    ] as const)
      assert.deepEqual(scene.calls.find((call) => call.name === name)?.args, args);
    controller.dispose();
  }
});

test('command ports apply each command once and selection reveals the panel', () => {
  const { controller, reveals } = fixture();
  const scene = renderer();
  controller.attach(scene.api);
  scene.calls.length = 0;
  controller.commands.camera.setFov(16);
  controller.commands.optics.setExposure(3);
  controller.commands.selection.focus('Sirius');
  assert.deepEqual(
    scene.calls.map((call) => call.name),
    ['setFov', 'setExposure', 'selectObject', 'focusObject'],
  );
  assert.equal(reveals(), 1);
});

test('failed initialization and late attachment release renderer resources', () => {
  const { controller, state } = fixture();
  const failed = renderer('setLayers');
  assert.throws(() => controller.attach(failed.api), /Failed setLayers/);
  assert.equal(failed.count('dispose'), 1);
  controller.dispose();
  controller.setError('Late failure');
  assert.equal(state.errorMessage, '');
  const late = renderer();
  assert.throws(() => controller.attach(late.api), /disposed/);
  assert.equal(late.count('dispose'), 1);
});
