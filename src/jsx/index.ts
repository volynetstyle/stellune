// Quant JSX: what compiled .tsx imports (tools/build/jsx.ts) and what components use.
import { untracked } from 'reflex-quant';
import type { JSX } from 'dom-expressions/src/jsx.js';

export * from 'dom-expressions/src/client.js';
export { latest, memo, onCleanup } from './rxcore.ts';
export type { JSX };

/**
 * `children` of a value while there is one, built afresh for each value. They get the value itself, not an accessor, so
 * nothing inside can read it after it is gone.
 */
export function Show<T>(props: { when: T; children: (value: NonNullable<T>) => JSX.Element }): JSX.Element {
  const branch = () => {
    const value = props.when;
    return value ? untracked(() => props.children(value)) : undefined;
  };
  // insert() calls a function in an effect of its own; the JSX types do not say so.
  return branch as unknown as JSX.Element;
}
