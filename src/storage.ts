// What the browser keeps for the page. It can refuse, as in a private window: then nothing is kept and nothing fails.
type Area = 'localStorage' | 'sessionStorage';

export function kept(area: Area, key: string): string | null {
  try {
    return window[area].getItem(key);
  } catch {
    return null;
  }
}

/** Null forgets it. */
export function keep(area: Area, key: string, value: string | null) {
  try {
    if (value === null) window[area].removeItem(key);
    else window[area].setItem(key, value);
  } catch {
    /* The page goes on without it. */
  }
}
