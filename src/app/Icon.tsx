export type IconName =
  | "search"
  | "settings"
  | "chevron"
  | "close"
  | "focus"
  | "play"
  | "pause"
  | "reverse"
  | "sun"
  | "moon"
  | "star"
  | "eye"
  | "camera"
  | "telescope"
  | "location";

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, string> = {
    search: "m21 21-5-5M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15Z",
    settings: "M4 7h16M4 17h16M9 4v6M16 14v6",
    chevron: "m9 5 7 7-7 7",
    close: "m6 6 12 12M18 6 6 18",
    focus: "M8 3H3v5M16 3h5v5M21 16v5h-5M8 21H3v-5M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z",
    play: "m8 5 11 7-11 7Z",
    pause: "M8 5v14M16 5v14",
    reverse: "m12 5-9 7 9 7ZM21 5v14",
    sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5",
    moon: "M20 15.4A9 9 0 0 1 8.6 4 9 9 0 1 0 20 15.4Z",
    star: "m12 2 2.8 6.4L22 9l-5.4 4.8 1.5 7.2-6.1-3.7L5.9 21l1.5-7.2L2 9l7.2-.6Z",
    eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
    camera: "M3 7h4l2-3h6l2 3h4v13H3ZM12 10a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z",
    telescope: "m3 10 12-6 4 8-12 6ZM17 3l4 8M12 16v5M12 17l-5 5M12 17l5 5",
    location: "M12 22s8-7.5 8-14a8 8 0 1 0-16 0c0 6.5 8 14 8 14ZM12 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
