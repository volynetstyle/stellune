// The star survey as the tools, checks and tests read it: whole, from the files.
import { readFileSync } from 'node:fs';
import {
  CATALOGUES,
  readRecords,
  RECORD,
  surveyTiles,
  type SurveyManifest,
  type SurveyTile,
} from '../src/astro/survey.ts';

const buffer = (path: string) => {
  const b = readFileSync(path);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
export interface SurveyFiles {
  readonly manifests: SurveyManifest[];
  readonly tiles: SurveyTile[];
  readonly count: number;
  /** The first star of Gaia. */
  readonly gaia: number;
  records(tile: SurveyTile): Float32Array<ArrayBuffer>;
  /** The records of all the stars, by id. */
  all(): Float32Array<ArrayBuffer>;
}
/** `sky`: the path of public/data/sky, with a slash at its end. */
export function readSurvey(sky: string): SurveyFiles {
  const manifests = CATALOGUES.map((name) => JSON.parse(readFileSync(`${sky}${name}.json`, 'utf8')) as SurveyManifest),
    tiles = surveyTiles(manifests),
    count = manifests.reduce((sum, m) => sum + m.count, 0);
  const records = (tile: SurveyTile) => readRecords(buffer(sky + tile.records), tile.count);
  return {
    manifests,
    tiles,
    count,
    gaia: manifests[0]!.count,
    records,
    all() {
      const all = new Float32Array(count * RECORD);
      for (const tile of tiles) all.set(records(tile), tile.first * RECORD);
      return all;
    },
  };
}
