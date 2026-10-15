import { createStore } from '@volynets/reflex-store';
import { isMobile } from './shared.ts';
export function createPanelsStore() {
  const store = createStore(
    {
      // Identical SSR and initial client values; adjust after hydration.
      leftOpen: true as boolean,
      settingsOpen: true as boolean,
      oneHandMode: false as boolean,
      footerVisible: true as boolean,
      footerExpanded: false as boolean,
      responsiveReady: false as boolean,

      revealSelection() {
        this.leftOpen = true;
        if (isMobile()) this.settingsOpen = false;
      },
      setLeftOpen(value: boolean) {
        this.leftOpen = value;
      },
      setSettingsOpen(value: boolean) {
        this.settingsOpen = value;
      },
      toggleLeft() {
        this.leftOpen = !this.leftOpen;
        if (this.leftOpen && isMobile()) this.settingsOpen = false;
      },
      toggleSettings() {
        this.settingsOpen = !this.settingsOpen;
        if (this.settingsOpen && isMobile()) this.leftOpen = false;
      },
      toggleOneHandMode() {
        this.oneHandMode = !this.oneHandMode;
      },
      toggleFooterVisibility() {
        this.footerVisible = !this.footerVisible;
        if (!this.footerVisible) this.footerExpanded = false;
      },
      toggleFooterExpanded() {
        this.footerExpanded = !this.footerExpanded;
      },
      setResponsiveDefaults() {
        if (typeof window === 'undefined') return;
        this.leftOpen = window.innerWidth > 760;
        this.settingsOpen = window.innerWidth >= 1100;
        this.responsiveReady = true;
      },
    },
    { name: 'Stellune.panels' },
  );
  return store;
}
export type PanelsStore = ReturnType<typeof createPanelsStore>;
