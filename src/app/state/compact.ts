// The scene of a link in some forty characters: ?s=… stands for the parameters below, each to its last digit. What the
// format does not know stays beside it as it is, and whatever it cannot hold leaves the whole link long.
//
// A link outlives the release that made it, so nothing here may change: not the order, the widths or the usual values.
// A new format begins with a character that is free (DECADES).

/** Six bits each, as in base64url. */
const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** The first character is the decade of the time, A for the 1900s to T for the 2090s, or U for a clock that shows the present:
 *  the page asks for the planets of that decade before any script is there (src/site/pages.ts). */
const DECADES = 20;

type Take = (bits: number) => bigint;
/** How one parameter is written in bits, `undefined` when it cannot be, and read. */
interface Kind {
  write(text: string | undefined): string | undefined;
  read(take: Take): string | undefined;
}
const binary = (value: number | bigint, bits: number) => value.toString(2).padStart(bits, '0');

/** One bit says that it is the usual value. */
const usually = (usual: string | undefined, kind: Kind): Kind => ({
  write(text) {
    if (text === usual) return '0';
    const rest = kind.write(text);
    return rest === undefined ? undefined : '1' + rest;
  },
  read: (take) => (take(1) ? kind.read(take) : usual),
});

/** As many decimal places as four bits can say, but for the last: that is a Float64 as it is. */
const RAW = 15;
/** A number as JavaScript prints it. Up to `most` it takes the bits of its decimal places. */
function decimal(most: number, signed = false): Kind {
  const limit = (places: number) => BigInt(most) * 10n ** BigInt(places),
    width = (places: number) => limit(places).toString(2).length;
  return {
    write(text = '') {
      const parts = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(text);
      if (!parts || String(Number(text)) !== text) return undefined;
      const [, minus, whole, fraction = '', exponent = '0'] = parts,
        places = fraction.length - Number(exponent),
        size = BigInt(whole! + fraction);
      if (places < 0 || places >= RAW || size > limit(places) || (minus && !signed))
        return binary(RAW, 4) + binary(new BigUint64Array(new Float64Array([Number(text)]).buffer)[0]!, 64);
      return binary(places, 4) + (signed ? binary(minus ? 1 : 0, 1) : '') + binary(size, width(places));
    },
    read(take) {
      const places = Number(take(4));
      if (places === RAW) return String(new Float64Array(new BigUint64Array([take(64)]).buffer)[0]);
      const minus = signed && take(1) ? '-' : '';
      return String(Number(`${minus}${take(width(places))}e-${places}`));
    },
  };
}
const flag: Kind = {
  write: (text) => (text === '0' || text === '1' ? text : undefined),
  read: (take) => String(take(1)),
};
/** A short name in small letters. */
const name: Kind = {
  write: (text = '') =>
    /^[a-z]{1,31}$/.test(text)
      ? binary(text.length, 5) + Array.from(text, (c) => binary(c.charCodeAt(0) - 97, 5)).join('')
      : undefined,
  read: (take) => Array.from({ length: Number(take(5)) }, () => String.fromCharCode(97 + Number(take(5)))).join(''),
};

const FIELDS: readonly (readonly [string, Kind])[] = [
  ['rate', usually('1', decimal(100_000, true))],
  ['az', decimal(360)],
  ['el', decimal(90, true)],
  ['fov', decimal(180)],
  ['lat', decimal(90, true)],
  ['lon', decimal(180, true)],
  ['h', decimal(9000, true)],
  ['aod', usually('0.08', decimal(4))],
  ['ozone', usually('320', decimal(600))],
  ['p', usually(undefined, decimal(1100))],
  ['temp', usually(undefined, decimal(330))],
  ['land', usually(undefined, name)],
  ['real', usually(undefined, flag)],
  ...['terrain', 'milkyway', 'refraction', 'glare', 'mesopic', 'chromatic', 'eye', 'labels'].map(
    (key) => [key, flag] as const,
  ),
];

/** The units of a time, ms: minutes when it is a whole number of them, else seconds or milliseconds. */
const UNITS = [60_000, 1000, 1] as const;
/** More than any decade has, ms. */
const DECADE = 3653 * 86_400_000;
const unitBits = (unit: number) => (DECADE / unit).toString(2).length;
const decadeStart = (decade: number) => Date.UTC(1900 + 10 * decade, 0);

/** Its first character and the bits after it. */
function writeTime(text: string | null): [number, string] | undefined {
  if (text === null) return [DECADES, ''];
  const ms = Date.parse(text);
  if (Number.isNaN(ms) || new Date(ms).toISOString() !== text) return undefined;
  const decade = Math.floor((new Date(ms).getUTCFullYear() - 1900) / 10),
    since = ms - decadeStart(decade),
    unit = UNITS.findIndex((u) => since % u === 0);
  if (decade < 0 || decade >= DECADES) return undefined;
  return [decade, binary(unit, 2) + binary(since / UNITS[unit]!, unitBits(UNITS[unit]!))];
}

/** The same scene with its parameters in one, or as it is. */
export function pack(scene: URLSearchParams): URLSearchParams {
  const time = writeTime(scene.get('t'));
  if (!time) return scene;
  let [first, bits] = time;
  for (const [key, kind] of FIELDS) {
    const written = kind.write(scene.get(key) ?? undefined);
    if (written === undefined) return scene;
    bits += written;
  }
  let code = DIGITS[first]!;
  for (let i = 0; i < bits.length; i += 6) code += DIGITS[parseInt(bits.slice(i, i + 6).padEnd(6, '0'), 2)];
  const rest = new URLSearchParams(scene);
  for (const key of ['t', ...FIELDS.map(([key]) => key)]) rest.delete(key);
  return new URLSearchParams([['s', code], ...rest]);
}

/** The parameters of a code; `undefined` when it is cut short, too long or of another format. */
function read(code: string): [string, string][] | undefined {
  const [first = -1, ...rest] = Array.from(code, (c) => DIGITS.indexOf(c));
  if (first < 0 || first > DECADES || rest.includes(-1)) return undefined;
  const bits = rest.map((digit) => binary(digit, 6)).join('');
  let at = 0;
  const take: Take = (count) => {
    at += count;
    return at > bits.length ? 0n : BigInt('0b' + bits.slice(at - count, at));
  };
  const scene: [string, string][] = [];
  if (first < DECADES) {
    const unit = UNITS[Number(take(2))];
    if (!unit) return undefined;
    scene.push(['t', new Date(decadeStart(first) + unit * Number(take(unitBits(unit)))).toISOString()]);
  }
  for (const [key, kind] of FIELDS) {
    const text = kind.read(take);
    if (text !== undefined) scene.push([key, text]);
  }
  // What is left only fills the last character.
  return at <= bits.length && bits.length - at < 6 && !bits.slice(at).includes('1') ? scene : undefined;
}

/** The parameters that a link stands for. Those written out beside the code count more than those in it. */
export function unpack(query: URLSearchParams): URLSearchParams {
  const code = query.get('s');
  if (code === null) return query;
  const scene = new URLSearchParams(read(code));
  for (const [key, text] of query) if (key !== 's') scene.set(key, text);
  return scene;
}
