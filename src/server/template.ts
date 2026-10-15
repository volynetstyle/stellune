import { serializeInitialState, type AppInitialState } from '../app/initialState.ts';
import { localizeDocument } from '../app/i18n/document.ts';

export const APP_MARKER = '<!--stellune-app-->';
export const STATE_MARKER = '<!--stellune-state-->';

/** One HTML composition path for development SSR, Pages and offline shells. */
export function composeDocument(
  template: string,
  { appHtml, state }: { appHtml: string; state: AppInitialState },
) {
  return localizeDocument(template, state.initialLocale)
    .replace(APP_MARKER, () => appHtml)
    .replace(STATE_MARKER, () => serializeInitialState(state));
}
