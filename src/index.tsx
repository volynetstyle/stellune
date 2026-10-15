import { createInitialState, parseInitialState } from './app/initialState.ts';
import { createStelluneApp } from './app/mount.ts';
import { AppSpace } from './app/App.tsx';
import { browserRuntime } from './runtime/client.ts';

const initialState =
  parseInitialState(document.getElementById('stellune-state')?.textContent) ?? createInitialState();

createStelluneApp(<AppSpace {...initialState} clientRuntime={browserRuntime} />);

performance.mark('stellune:shell');
