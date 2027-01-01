// The pictures of the atlas in the sizes that they are shown in. The originals (public/atlas) are 1280 pixels wide and more:
// a page that lays eight of them out small would keep fifty megabytes of them decoded, and move them about.
/** Pixels; made by src/pages/atlas/[picture].webp.ts. */
export const WIDTHS = [320, 640] as const;

export function picture(id: string) {
  const file = (size = '') => `${import.meta.env.BASE_URL}atlas/${id}${size}.webp`;
  return {
    src: file(),
    srcset: [...WIDTHS.map((w) => `${file(`-${w}`)} ${w}w`), `${file()} ${id === 'moon' ? 1500 : 1280}w`].join(', '),
  };
}
