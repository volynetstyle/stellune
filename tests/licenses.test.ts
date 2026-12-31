import { readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LANDSCAPES } from '../src/app/places/landscapes.ts';

// public/data/licenses.json is the record of where every bundled data file comes from and under which licence.
const root = new URL('../', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('public/data/licenses.json', root), 'utf8')) as {
  data: { files: string[]; class: 'scientific' | 'replaceable'; title: string; author: string; license: string }[];
};
const ALLOWED = {
  scientific: [
    'public domain',
    'CC0',
    'CC BY 4.0',
    'CC BY-SA 4.0',
    'CC BY-SA 3.0 IGO',
    'per image',
    'BSD-3-Clause',
    // Gaia alone (policy.gaia).
    'CC BY-NC 3.0 IGO',
    'NASA Exoplanet Archive acknowledgement',
  ],
  replaceable: ['public domain', 'CC0', 'MIT'],
};
const covered = (file: string) =>
  manifest.data.some((d) => d.files.some((f) => (f.endsWith('/') ? file.startsWith(f) : file === f)));
const walk = (dir: string): string[] =>
  readdirSync(new URL(dir, root)).flatMap((name) => {
    const path = `${dir}${name}`;
    return statSync(new URL(path, root)).isDirectory() ? walk(`${path}/`) : [path];
  });

describe('data licences', () => {
  it.each(manifest.data.map((d) => [d.title, d] as const))('%s follows the policy for its class', (_, d) => {
    expect(d.author).toBeTruthy();
    expect(ALLOWED[d.class]).toContain(d.license);
  });

  it('make an exception for Gaia and for nothing else', () => {
    const limited = manifest.data.filter((d) => d.license.includes('NC'));
    expect(limited.length).toBeGreaterThan(0);
    for (const d of limited) expect(d.author).toBe('ESA/Gaia/DPAC');
  });

  it('keep what is non-commercial and what is share-alike in different files', () => {
    const of = (license: string) => manifest.data.filter((d) => d.license === license).flatMap((d) => d.files);
    const [limited, shared] = [of('CC BY-NC 3.0 IGO'), of('CC BY-SA 4.0')];
    for (const a of limited) expect(shared.filter((b) => a.startsWith(b) || b.startsWith(a))).toEqual([]);
  });

  it('covers every bundled data file', () => {
    const files = [...walk('public/data/'), ...walk('public/textures/'), ...walk('public/atlas/')].filter(
      (f) => !f.endsWith('licenses.json') && !f.endsWith('README.md'),
    );
    expect(files.filter((f) => !covered(f))).toEqual([]);
  });

  it.each(LANDSCAPES)('%s is replaceable and agrees with its own file', (id) => {
    const entry = manifest.data.find((d) => d.files.includes(`public/data/landscapes/${id}.avif`));
    const meta = JSON.parse(readFileSync(new URL(`public/data/landscapes/${id}.json`, root), 'utf8')) as {
      source: { license: string };
    };
    expect(entry?.class).toBe('replaceable');
    expect(entry?.license).toBe(meta.source.license);
  });
});
