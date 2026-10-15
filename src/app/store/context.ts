import { createContext, provideContext, useContext } from '@volynets/reflex-dom';
import { getActiveOwnerContext } from '@volynets/reflex-framework';
import type { AppModel } from './app.ts';

const AppStoreContext = createContext<AppModel>();

function requireOwner() {
  const owner = getActiveOwnerContext();
  if (!owner?.currentNode)
    throw new Error('App store context must be used during component setup.');
  return owner;
}

export function provideAppStore(store: AppModel) {
  provideContext(requireOwner(), AppStoreContext, store);
}

export function useAppStore(): AppModel {
  const store = useContext(requireOwner(), AppStoreContext);
  if (!store)
    throw new Error('App store context is missing. Render this component inside AppSpace.');
  return store;
}
