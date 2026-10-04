export const utcClock = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "UTC",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

export const utcCalendar = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "UTC",
  day: "numeric",
  month: "long",
  year: "numeric",
});

export const shortUtc = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "UTC",
  hour: "2-digit",
  minute: "2-digit",
});

export const degree = (value: number) => value.toFixed(1) + "°";
export const signedDegree = (value: number) =>
  (value >= 0 ? "+" : "−") + Math.abs(value).toFixed(1) + "°";
