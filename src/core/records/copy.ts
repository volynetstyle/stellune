/** Copies plain numerical interchange data (objects, arrays and primitive values). */
export function copyData<T>(value: T): T {
  if (Array.isArray(value)) return value.map(copyData) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, copyData(item)]),
    ) as T;
  return value;
}
