// Designations of the same object in different catalogues and spellings reduce to one key. The data build
// (tools/build-sky.mts, tools/build-atlas.mts) and the app use this one function, so a cross-identification made
// at build time is the same one search makes at run time.

/** IAU abbreviation → genitive (IAU 1922, with the Delporte 1930 boundaries). */
export const GENITIVE: Readonly<Record<string, string>> = {
  And: 'Andromedae',
  Ant: 'Antliae',
  Aps: 'Apodis',
  Aqr: 'Aquarii',
  Aql: 'Aquilae',
  Ara: 'Arae',
  Ari: 'Arietis',
  Aur: 'Aurigae',
  Boo: 'Bootis',
  Cae: 'Caeli',
  Cam: 'Camelopardalis',
  Cnc: 'Cancri',
  CVn: 'Canum Venaticorum',
  CMa: 'Canis Majoris',
  CMi: 'Canis Minoris',
  Cap: 'Capricorni',
  Car: 'Carinae',
  Cas: 'Cassiopeiae',
  Cen: 'Centauri',
  Cep: 'Cephei',
  Cet: 'Ceti',
  Cha: 'Chamaeleontis',
  Cir: 'Circini',
  Col: 'Columbae',
  Com: 'Comae Berenices',
  CrA: 'Coronae Australis',
  CrB: 'Coronae Borealis',
  Crv: 'Corvi',
  Crt: 'Crateris',
  Cru: 'Crucis',
  Cyg: 'Cygni',
  Del: 'Delphini',
  Dor: 'Doradus',
  Dra: 'Draconis',
  Equ: 'Equulei',
  Eri: 'Eridani',
  For: 'Fornacis',
  Gem: 'Geminorum',
  Gru: 'Gruis',
  Her: 'Herculis',
  Hor: 'Horologii',
  Hya: 'Hydrae',
  Hyi: 'Hydri',
  Ind: 'Indi',
  Lac: 'Lacertae',
  Leo: 'Leonis',
  LMi: 'Leonis Minoris',
  Lep: 'Leporis',
  Lib: 'Librae',
  Lup: 'Lupi',
  Lyn: 'Lyncis',
  Lyr: 'Lyrae',
  Men: 'Mensae',
  Mic: 'Microscopii',
  Mon: 'Monocerotis',
  Mus: 'Muscae',
  Nor: 'Normae',
  Oct: 'Octantis',
  Oph: 'Ophiuchi',
  Ori: 'Orionis',
  Pav: 'Pavonis',
  Peg: 'Pegasi',
  Per: 'Persei',
  Phe: 'Phoenicis',
  Pic: 'Pictoris',
  Psc: 'Piscium',
  PsA: 'Piscis Austrini',
  Pup: 'Puppis',
  Pyx: 'Pyxidis',
  Ret: 'Reticuli',
  Sge: 'Sagittae',
  Sgr: 'Sagittarii',
  Sco: 'Scorpii',
  Scl: 'Sculptoris',
  Sct: 'Scuti',
  Ser: 'Serpentis',
  Sex: 'Sextantis',
  Tau: 'Tauri',
  Tel: 'Telescopii',
  Tri: 'Trianguli',
  TrA: 'Trianguli Australis',
  Tuc: 'Tucanae',
  UMa: 'Ursae Majoris',
  UMi: 'Ursae Minoris',
  Vel: 'Velorum',
  Vir: 'Virginis',
  Vol: 'Volantis',
  Vul: 'Vulpeculae',
};

/** Bayer letters as abbreviated in HYG and the Bright Star Catalogue, with their names and symbols. */
const GREEK = [
  ['alp', 'alpha', 'α'],
  ['bet', 'beta', 'β'],
  ['gam', 'gamma', 'γ'],
  ['del', 'delta', 'δ'],
  ['eps', 'epsilon', 'ε'],
  ['zet', 'zeta', 'ζ'],
  ['eta', 'eta', 'η'],
  ['the', 'theta', 'θ'],
  ['iot', 'iota', 'ι'],
  ['kap', 'kappa', 'κ'],
  ['lam', 'lambda', 'λ'],
  ['mu', 'mu', 'μ'],
  ['nu', 'nu', 'ν'],
  ['xi', 'xi', 'ξ'],
  ['omi', 'omicron', 'ο'],
  ['pi', 'pi', 'π'],
  ['rho', 'rho', 'ρ'],
  ['sig', 'sigma', 'σ'],
  ['tau', 'tau', 'τ'],
  ['ups', 'upsilon', 'υ'],
  ['phi', 'phi', 'φ'],
  ['chi', 'chi', 'χ'],
  ['psi', 'psi', 'ψ'],
  ['ome', 'omega', 'ω'],
] as const;
const SUPERSCRIPT = '⁰¹²³⁴⁵⁶⁷⁸⁹';
/** Digits, raised. */
export const raised = (digits: string) => [...digits].map((d) => SUPERSCRIPT[+d]).join('');

const words = new Map<string, string>([
  ...GREEK.map(([abbr, name]) => [name, abbr] as [string, string]),
  ['gliese', 'gj'],
  ['gl', 'gj'],
  ['messier', 'm'],
  ['caldwell', 'c'],
]);
const symbols = new Map<string, string>(GREEK.map(([abbr, , symbol]) => [symbol, ' ' + abbr + ' ']));
symbols.set('ς', ' sig ');
// Genitives (one or two words) → abbreviation, longest first so "Leonis Minoris" is not read as "Leonis".
const genitives = [...Object.entries(GENITIVE), ['CrA', 'Coronae Austrini']]
  .map(([abbr, genitive]) => [genitive!.toLowerCase().split(' '), abbr!.toLowerCase()] as const)
  .sort((a, b) => b[0].length - a[0].length);
/** The genitives by their first word, each list still longest first. */
const genitivesFrom = new Map<string, (typeof genitives)[number][]>();
for (const g of genitives) {
  const list = genitivesFrom.get(g[0][0]!) ?? [];
  list.push(g);
  genitivesFrom.set(g[0][0]!, list);
}

/**
 * The identity key of a designation: case, accents, spacing and punctuation dropped; Greek letters, constellation
 * genitives and catalogue names in their short forms. "α¹ Centauri", "Alpha-1 Cen" and "alp1cen" give one key.
 */
export function canonical(text: string): string {
  let s = text.toLowerCase();
  // ASCII has no Greek letters, superscripts or accents to rewrite.
  if (!/^[\0-\x7f]*$/.test(s)) {
    let t = '';
    for (const ch of s) {
      const i = SUPERSCRIPT.indexOf(ch);
      t += i >= 0 ? ' ' + i : (symbols.get(ch) ?? ch);
    }
    s = t.normalize('NFD').replace(/[̀-ͯ]/g, '');
  }
  const tokens = s.match(/\d+(?:\.\d+)?|[a-z]+/g);
  if (!tokens) return '';
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const phrase = genitivesFrom.get(tokens[i]!)?.find(([g]) => g.every((w, j) => tokens[i + j] === w));
    if (phrase) {
      out.push(phrase[1]);
      i += phrase[0].length - 1;
    } else out.push(words.get(tokens[i]!) ?? tokens[i]!);
  }
  return out.join('');
}

const greekSymbol = new Map<string, string>(GREEK.map(([abbr, , symbol]) => [abbr, symbol]));

/** "Alp-1", "CMa" → "α¹ CMa"; "Alp" alone → "α". Unknown letters keep the catalogue spelling. */
export function bayer(letter: string, constellation?: string): string {
  const [, abbr = letter, index] = /^([A-Za-z]+)-?(\d*)$/.exec(letter) ?? [];
  const symbol = greekSymbol.get(abbr.toLowerCase()) ?? abbr;
  return symbol + raised(index ?? '') + (constellation ? ' ' + constellation : '');
}

/** A catalogue number designation "HIP 32349" ↔ ["HIP", 32349], for the catalogues searched by number. */
export const NUMBERED = ['HIP', 'HD', 'HR'] as const;
export type Numbered = (typeof NUMBERED)[number];
export function numbered(key: string): [Numbered, number] | undefined {
  const m = /^(hip|hd|hr)(\d+)$/.exec(key);
  return m ? [m[1]!.toUpperCase() as Numbered, +m[2]!] : undefined;
}

/** A Gaia DR4 source designation, or a bare source_id. */
export function gaiaSourceId(key: string): bigint | undefined {
  const m = /^(?:gaia(?:dr\d)?)?(\d{6,19})$/.exec(key);
  if (!m || (!key.startsWith('gaia') && m[1]!.length < 15)) return undefined;
  const id = BigInt(m[1]!);
  return id > 0n && id < 1n << 63n ? id : undefined;
}
