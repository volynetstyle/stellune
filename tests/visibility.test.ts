import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEG, dot, type Mat3, type Vec3 } from '../src/astro/vec.ts';
import { centrePixelAngle, projectionK, unproject, viewBasis } from '../src/render/projection.ts';
import { SKY_SIZE, SkyCoverage, spriteMargin, TILE_COUNT, visibleTiles } from '../src/render/skyTiles.ts';
import { StarCells } from '../src/render/starCells.ts';

describe('sky tile coverage', () => {
  it('contains every bilinear tap including the seam, poles and point margin', () => {
    const tiles = new Uint32Array(TILE_COUNT);
    const [w, h] = SKY_SIZE;
    for (const [width, height] of [[390, 844], [1920, 1080], [844, 390]] as const) {
      for (const degrees of [0.2, 10, 60, 75, 120, 150]) {
        for (const elevation of [-90, -5, 0, 40, 90]) {
          const view = { fov: degrees * DEG, azimuth: 359 * DEG, elevation: elevation * DEG };
          const pixelAngle = centrePixelAngle(view.fov, height);
          const margin = spriteMargin(width, height, pixelAngle, 2, 0.0002);
          const n = visibleTiles({
            ...viewBasis(view), width, height, k: projectionK(view.fov), pixelAngle, margin,
          }, tiles);
          const visible = new Set(tiles.subarray(0, n));
          if (degrees <= 10 && !elevation) expect(n).toBeLessThan(TILE_COUNT / 10);
          for (let i = 0; i <= 32; i++) for (let j = 0; j <= 20; j++) {
            const d = unproject(i / 32 * (width + 2 * margin) - margin, j / 20 * (height + 2 * margin) - margin, view, width, height);
            const x = Math.floor(Math.atan2(d[0], d[1]) * w / (2 * Math.PI) - 0.5);
            const s = Math.sign(d[2]) * Math.sqrt(Math.asin(Math.min(1, Math.abs(d[2]))) * 2 / Math.PI);
            const y = Math.floor((1 - s) * h / 2 - 0.5);
            for (const u of [x, x + 1]) for (const v of [y, y + 1]) {
              const tile = Math.floor((u + w) % w / 8) + w / 8 * Math.floor(Math.max(0, Math.min(h - 1, v)) / 8);
              if (!visible.has(tile)) throw new Error(`Missing tile ${tile} for ${degrees}° at ${elevation}°`);
            }
          }
        }
      }
    }
  });

  it('fills new directions once per instant and keeps the same hemisphere meter when panning', () => {
    const cache = new SkyCoverage();
    const tiles = new Uint32Array([10, 18, 20, 25]);
    expect(cache.collect(tiles, 4, 2)).toBe(2 + 32);
    expect(cache.collect(tiles, 4)).toBe(2);
    expect(cache.collect(tiles, 4)).toBe(0);
    tiles[0] = 40;
    expect(cache.collect(tiles, 4)).toBe(1);
    expect(cache.work[0]).toBe(40);
    cache.reset();
    expect(cache.collect(tiles, 4)).toBe(4 + 32);
  });
});

it('star batches cover the visible catalogue exactly once, even after a small cached rotation', () => {
  const bytes = readFileSync(new URL('../public/data/stars.bin', import.meta.url));
  const records = new Float32Array(bytes.buffer, bytes.byteOffset + 16, (bytes.length - 16) / 4);
  const cells = new StarCells(records);
  const identity: Mat3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (const cone of [0.02, 0.75, 1.9, Math.PI]) {
    expect(cells.select(identity, [0, 1, 0], cone, -0.02)).toBe(true);
    const look: Vec3 = [Math.sin(0.009), Math.cos(0.009), 0];
    expect(cells.select(identity, look, cone, -0.02)).toBe(false);
    const seen = new Uint8Array(records.length / 9);
    for (const group of cells.groups.subarray(0, cells.count)) {
      for (let i = 0; i < group >>> 24; i++) seen[cells.indices[(group & 0xffffff) + i]!]!++;
    }
    if (cone < 1) expect(cells.count).toBeLessThan(cells.groups.length / 2);
    for (let i = 0; i < seen.length; i++) {
      const d: Vec3 = [records[i * 9]!, records[i * 9 + 1]!, records[i * 9 + 2]!];
      if (seen[i]! > 1 || (!seen[i] && d[2] >= -0.02 && dot(d, look) >= Math.cos(cone))) {
        throw new Error(`Bad coverage of star ${i} in ${cone} rad cone`);
      }
    }
  }
});
