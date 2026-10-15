import type { TimeInstant } from '../../core/units/index.ts';
import { bodyRotation } from './rotation.ts';

export function pckOrientation(
  pool: ReadonlyMap<string, readonly number[]>,
  body: number,
  epoch: TimeInstant<'TDB'>,
) {
  const days = epoch.julianDay - 2451545,
    centuries = days / 36525;
  const polynomial = (key: string, t: number) => {
    const coefficients = pool.get(`BODY${body}_${key}`);
    if (!coefficients) throw new RangeError(`Missing PCK orientation ${body}/${key}.`);
    return coefficients.reduceRight((sum, value) => sum * t + value, 0);
  };
  let ra = polynomial('POLE_RA', centuries),
    dec = polynomial('POLE_DEC', centuries),
    meridian = polynomial('PM', days);
  const angles = pool.get(`BODY${Math.trunc(body / 100)}_NUT_PREC_ANGLES`) ?? [],
    raTerms = pool.get(`BODY${body}_NUT_PREC_RA`) ?? [],
    decTerms = pool.get(`BODY${body}_NUT_PREC_DEC`) ?? [],
    pmTerms = pool.get(`BODY${body}_NUT_PREC_PM`) ?? [];
  for (let i = 0; i < angles.length / 2; i++) {
    const argument = ((angles[2 * i]! + angles[2 * i + 1]! * centuries) * Math.PI) / 180;
    ra += (raTerms[i] ?? 0) * Math.sin(argument);
    dec += (decTerms[i] ?? 0) * Math.cos(argument);
    meridian += (pmTerms[i] ?? 0) * Math.sin(argument);
  }
  return bodyRotation(ra, dec, meridian);
}
