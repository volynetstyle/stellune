import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToString } from '@volynets/reflex-dom';
import { jsx } from '@volynets/reflex-dom/jsx-runtime';
import { provideAppStore, useAppStore } from '../src/app/store/context.ts';

type AppStore = ReturnType<typeof useAppStore>;
const store = (label: string) => ({ label }) as unknown as AppStore;
const label = (value: AppStore) => (value as unknown as { label: string }).label;

function Consumer() {
  return label(useAppStore());
}

function Provider({ value, children }: { value: AppStore; children: unknown }) {
  provideAppStore(value);
  return children;
}

test('store context is inherited through components and nested providers stay isolated', () => {
  function Intermediate() {
    return [
      jsx(Consumer, {}),
      jsx(Provider, { value: store('inner'), children: jsx(Consumer, {}) }),
      jsx(Consumer, {}),
    ];
  }
  const html = renderToString(
    jsx(Provider, { value: store('outer'), children: jsx(Intermediate, {}) }),
  );
  assert.match(html, /outer.*inner.*outer/s);
});

test('SSR requests have separate store contexts and a missing provider fails clearly', () => {
  for (const name of ['first', 'second']) {
    const html = renderToString(jsx(Provider, { value: store(name), children: jsx(Consumer, {}) }));
    assert.ok(html.includes(name));
  }
  assert.throws(() => renderToString(jsx(Consumer, {})), /App store context is missing/);
  assert.throws(() => useAppStore(), /during component setup/);
});
