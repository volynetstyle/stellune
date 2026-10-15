export interface NumericRaster {
  readonly width: number;
  readonly height: number;
  readonly channels: number;
  readonly values: readonly number[];
}
