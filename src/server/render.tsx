import { renderToString } from "@volynets/reflex-dom";
import { AppSpace } from "../App";
import {
  createInitialState,
  type AppInitialState,
} from "../initialState";

export function renderPage(state: AppInitialState = createInitialState()) {
  return {
    appHtml: renderToString(<AppSpace {...state} />),
    state,
  };
}
