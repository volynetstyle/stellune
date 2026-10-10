import { renderToString } from '@volynets/reflex-dom';
import { AppSpace } from '../App';
import { createInitialState, type AppInitialState } from '../initialState';
import { composeDocument } from './template.ts';

export function renderPage(state: AppInitialState = createInitialState()) {
  return {
    appHtml: renderToString(<AppSpace {...state} />),
    state,
  };
}

export function renderDocument(template: string, state: AppInitialState = createInitialState()) {
  return composeDocument(template, renderPage(state));
}
