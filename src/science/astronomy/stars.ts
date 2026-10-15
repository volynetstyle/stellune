import type { CatalogStar } from '../../data/catalogs/stars.ts';
import { equatorialDirection } from './coordinates.ts';

// HYG pmra is mu_alpha*cos(delta), in milliarcseconds/year, epoch J2000.
export function starDirection(star: CatalogStar, date: Date) {
  const years = (date.getTime() - Date.UTC(2000, 0, 1, 12)) / (365.25 * 86400000);
  const ra =
    star.ra +
    (star.pmRa * years) / (3600000 * 15 * Math.max(0.0001, Math.cos((star.dec * Math.PI) / 180)));
  const dec = star.dec + (star.pmDec * years) / 3600000;
  return equatorialDirection(ra, dec);
}
