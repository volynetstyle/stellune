import rawStars from '../stars.json';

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
