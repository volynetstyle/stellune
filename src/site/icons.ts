// The icons of the static pages (src/components/Icon.astro) and of the planetarium's panels (src/app/ui/icon.ts).
const paths = {
  search: '<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
  night: '<path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/><path d="M18 3v6m-3-3h6"/>',
  arrow: '<path d="M5 19 19 5M6 5h13v13"/>',
  right: '<path d="M3 12h18m-7-7 7 7-7 7"/>',
  star: '<path d="M12 0Q12 12 24 12Q12 12 12 24Q12 12 0 12Q12 12 12 0" fill="currentColor" stroke="none"/>',
  compass: '<circle cx="12" cy="12" r="9.5"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5Z"/>',
  menu: '<path d="M3 7h18M3 16h18"/>',
  install: '<path d="M12 3v12m-5-5 5 5 5-5M4 20h16"/>',
  close: '<path d="m5 5 14 14M5 19 19 5"/>',
  settings: '<path d="M3 7h4m4 0h10m-18 10h10m4 0h4"/><circle cx="9" cy="7" r="2.5"/><circle cx="15" cy="17" r="2.5"/>',
  pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  info: '<circle cx="12" cy="12" r="9.5"/><path d="M12 11v6M12 7.2v.1"/>',
  rise: '<path d="M3 20h18M12 15V4m-4.5 4.5L12 4l4.5 4.5"/>',
  set: '<path d="M3 20h18M12 4v11m-4.5-4.5L12 15l4.5-4.5"/>',
  // A way from one side of the horizon to the other, and who goes it.
  path: '<path d="M2 20h20M4 16a8 11 0 0 1 16 0"/><circle cx="17.1" cy="7.6" r="2.2" fill="currentColor"/>',
  back: '<path d="m15 6-6 6 6 6"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  play: '<path d="M7 4v16l12-8Z" fill="currentColor"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="3"/>',
};
export type IconName = keyof typeof paths;

export const icon = (name: IconName) =>
  `<svg class="i-${name}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
