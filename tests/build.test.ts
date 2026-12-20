import { describe, expect, it } from 'vitest';
import { optimizeWgsl } from '../tools/build/wgsl.ts';
import { fieldMap } from '../tools/build/fields.ts';

describe('production WGSL', () => {
  it('traces helpers and attributes across fragments after dropping dev views', () => {
    const shaders = optimizeWgsl(
      new Map([
        [
          'shared',
          `
        enable f16;
        const SIZE = 64;
        const unused = 42;
        override level: u32 = 1u;
        fn square(x: f32) -> f32 { return x * x; }
        fn helper() -> f32 { return square(1.0); }
        fn debug() { }
      `,
        ],
        [
          'pass',
          `
        @compute @workgroup_size(SIZE) fn draw() {
          // #if DEV
          debug();
          // #endif
          let y = helper();
        }
      `,
        ],
      ]),
    );
    expect(shaders.get('shared')!.removed).toBe(2);
    expect(shaders.get('shared')!.code).toBe(
      'enable f16;const SIZE=64;override level:u32=1u;fn square(x:f32)->f32{return x*x;}fn helper()->f32{return square(1.0);}\n',
    );
    expect(shaders.get('pass')!.code).toBe('@compute@workgroup_size(SIZE)fn draw(){let y=helper();}\n');
  });

  it('keeps numeric and operator boundaries through nested comments', () => {
    const result = optimizeWgsl(
      new Map([
        [
          'a',
          `
      @fragment fn f() -> @location(0) f32 {
        let /* removed /* nested */ */ x = 0x1.fp+2f;
        return x - -1.0e-3f;
      }`,
        ],
      ]),
    );
    expect(result.get('a')!.code).toContain('let x=0x1.fp+2f;return x- -1.0e-3f;');
  });

  it('names the offending fragment on malformed input', () => {
    for (const source of ['/* broken', '// #if DEV\nfn broken() {}', 'fn broken() {'])
      expect(() => optimizeWgsl(new Map([['test.wgsl', source]]))).toThrow('test.wgsl');
  });
});

it('reserves shared and external spellings and assigns distinct short keys across modules', () => {
  const map = fieldMap(process.cwd());
  for (const key of ['gcrsToEnu', 'moonPhotometry', 'ensureTargets', 'resetAdaptation'])
    expect(map[key]).toMatch(/^[a-zA-Z]{1,2}$/);
  for (const key of [
    'width',
    'height',
    'direction',
    'device',
    'name',
    'label',
    'entries',
    'binding',
    'horizonApparent',
    'eyeHeight',
    'refraction',
    'result',
    'source',
    'kind',
    'probe',
  ])
    expect(map).not.toHaveProperty(key);
  const keys = Object.values(map);
  expect(new Set(keys).size).toBe(keys.length);
  for (const key of keys) expect(map).not.toHaveProperty(key);
});
