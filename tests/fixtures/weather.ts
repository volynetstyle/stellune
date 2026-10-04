export function weatherPayload(epoch: number, temperature = 12, visibility = 50000, cloud = 0) {
  const hour = Math.floor(epoch / 3600000);
  const times = Array.from({ length: 73 }, (_, i) => (hour - 36 + i) * 3600);
  const values = (value: number) => times.map(() => value);
  return {
    hourly_units: {
      time: "unixtime", temperature_2m: "°C", surface_pressure: "hPa", relative_humidity_2m: "%",
      dew_point_2m: "°C", visibility: "m", cloud_cover: "%", cloud_cover_low: "%",
      cloud_cover_mid: "%", cloud_cover_high: "%", precipitation: "mm", wind_speed_10m: "m/s", wind_direction_10m: "°",
    },
    hourly: {
      time: times, temperature_2m: values(temperature), surface_pressure: values(990), relative_humidity_2m: values(65),
      dew_point_2m: values(5), visibility: values(visibility), cloud_cover: values(cloud), cloud_cover_low: values(cloud),
      cloud_cover_mid: values(0), cloud_cover_high: values(0), precipitation: values(0),
      wind_speed_10m: values(3), wind_direction_10m: values(225),
    },
  };
}
