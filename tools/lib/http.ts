/** Checked downloads for developer tools; each caller selects its existing timeout. */
export async function fetchChecked(
  url: string,
  { label = 'Download', timeoutMs }: { label?: string; timeoutMs?: number } = {},
) {
  const response = await fetch(url, timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {});
  if (!response.ok) throw new Error(`${label}: ${response.status}`);
  return response;
}
