import rawStars from "../data/stars.json";
import { equatorialDirection } from "../astronomy/coordinates";

export interface CatalogStar {
  hip: number;
  ra: number;
  dec: number;
  magnitude: number;
  colorIndex: number;
  name: string;
  pmRa: number;
  pmDec: number;
}

export const stars: CatalogStar[] = rawStars.map((row) => ({
  hip: Number(row[0]),
  ra: Number(row[1]),
  dec: Number(row[2]),
  magnitude: Number(row[3]),
  colorIndex: Number(row[4]),
  name: String(row[5]),
  pmRa: Number(row[6]),
  pmDec: Number(row[7]),
}));
export const starByHip = new Map(stars.map((star) => [star.hip, star]));

// HYG pmra is mu_alpha*cos(delta), in milliarcseconds/year, epoch J2000.
export function starDirection(star: CatalogStar, date: Date) {
  const years =
    (date.getTime() - Date.UTC(2000, 0, 1, 12)) / (365.25 * 86400000);
  const ra =
    star.ra +
    (star.pmRa * years) /
      (3600000 * 15 * Math.max(0.0001, Math.cos((star.dec * Math.PI) / 180)));
  const dec = star.dec + (star.pmDec * years) / 3600000;
  return equatorialDirection(ra, dec);
}
