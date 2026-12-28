// Pictures of the control centre, drawn about the centre of a control. Constants only: they are put in as HTML.
const dim = 'opacity=".45"',
  line = 'fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"';
const rays = Array.from({ length: 8 }, (_, i) => `<path transform="rotate(${i * 45})" d="M0-18.6V-21.6"/>`).join('');
const finder = (x: number, y: number) =>
  `<path d="M${x - 3.8} ${y - 3.8}h7.6v7.6h-7.6z" ${line} stroke-width="2"/><path fill="currentColor" d="M${x - 1.5} ${y - 1.5}h3v3h-3z"/>`;
export const icons = {
  sun: `<circle r="11.7" fill="currentColor"/><g ${line} ${dim} stroke-width="4.4">${rays}</g>`,
  access: `<circle r="21" ${line} stroke-width="3"/><circle cy="-11.7" r="2.9" fill="currentColor"/>
    <path d="M-10.3-6.6C-4-5-3-5 0-5S4-5 10.3-6.6M-4.6 12.6-1.7 1.5V-4.4H1.7V1.5L4.6 12.6M-1.7 0H1.7" ${line} stroke-width="2.7"/>`,
  note: `<path fill="currentColor" d="M-19.6-8.5V-13a5.2 5.2 0 0 1 5.2-5.2h28.8a5.2 5.2 0 0 1 5.2 5.2v4.5z"/>
    <path d="M-18.1-9V13.2a4 4 0 0 0 4 4H6M18.1-9V-1" ${line} stroke-width="3" stroke-linecap="butt"/>
    <path d="M-10.8-3.2H11M-10.8 2.9H8M-10.8 9H3.6" ${line} stroke-width="2.2"/>
    <g transform="translate(18.2 12)"><circle r="10" fill="currentColor" ${dim}/><path d="M-5 0H5M0-5V5" ${line} stroke-width="2.4"/></g>`,
  timer: `<g ${dim}><circle r="18.6" ${line} stroke-width="3"/><path d="M0-21.8V-18M14.6-15.6 13-13.8" ${line} stroke-width="4.2"/></g>
    <path d="M0-12.6V0" ${line} stroke-width="3"/><circle r="3.5" fill="currentColor"/>`,
  scan: `<path d="M-19-9V-14.5a4.5 4.5 0 0 1 4.5-4.5H-9M9-19h5.5a4.5 4.5 0 0 1 4.5 4.5V-9M19 9v5.5a4.5 4.5 0 0 1-4.5 4.5H9M-9 19h-5.5a4.5 4.5 0 0 1-4.5-4.5V9" ${line} stroke-width="4" ${dim}/>
    ${finder(-5.6, -5.6)}${finder(5.6, -5.6)}${finder(-5.6, 5.6)}
    <path fill="currentColor" d="M1 1h3v3H1zM7.4 1h3v3h-3zM4.2 4.2h3v3h-3zM1 7.4h3v3H1zM7.4 7.4h3v3h-3z"/>`,
  contrast: `<circle r="20.8" ${line} stroke-width="3.2"/><path fill="currentColor" fill-rule="evenodd" d="M0-22A22 22 0 0 1 0 22V8.7A8.7 8.7 0 0 0 0-8.7zM0-8.7A8.7 8.7 0 0 0 0 8.7z"/>`,
  wave: `<path d="M-17-4.8V4.8M-10.2-12.2V12.2M-3.4-19.2V19.2M3.4-9.6V9.6M10.2-15V15M17-5.6V5.6" ${line} stroke-width="3.7"/>`,
  watch: `<path fill="currentColor" d="M-7-17.5H7L8.4-12H-8.4zM-7 17.5H7L8.4 12H-8.4zM11-6h1.2a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H11z"/>
    <rect x="-9.8" y="-12.2" width="19.6" height="24.4" rx="5.5" fill="currentColor" fill-opacity=".22" stroke="currentColor" stroke-width="3"/>
    <path d="M-17.5-6.6a11 11 0 0 0 0 13.2M-23-10.4a17 17 0 0 0 0 20.8M17.5-6.6a11 11 0 0 1 0 13.2M23-10.4a17 17 0 0 1 0 20.8" ${line} stroke-width="2.6" ${dim}/>`,
};
export const centred = (s: number, body: string) =>
  `<svg width="${s}" height="${s}" viewBox="${-s / 2} ${-s / 2} ${s} ${s}" aria-hidden="true">${body}</svg>`;
export const SKIP = `<path fill="currentColor" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" d="M-14-7V7L-1 0zM1-7V7L14 0z"/>`;
export const PAUSE =
  '<path fill="currentColor" d="M-10-15.5h5a2 2 0 0 1 2 2v27a2 2 0 0 1-2 2h-5a2 2 0 0 1-2-2v-27a2 2 0 0 1 2-2zM5-15.5h5a2 2 0 0 1 2 2v27a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-27a2 2 0 0 1 2-2z"/>';
export const PLAY =
  '<path fill="currentColor" stroke="currentColor" stroke-width="3" stroke-linejoin="round" d="M-9-13.5V13.5L13 0z"/>';
export const AIR = `<g ${line} stroke-width="2.2"><path d="M-7.5 8.6A11.8 11.8 0 1 1 7.5 8.6M-5.2 5.2A7.8 7.8 0 1 1 5.2 5.2M-2.6 2.2A3.9 3.9 0 1 1 2.6 2.2"/></g><path fill="currentColor" stroke="currentColor" stroke-linejoin="round" d="M0 4.2 7.6 12H-7.6z"/>`;
/** A cover of its own: the photograph on the original is not ours to copy. */
export const ART = `<svg width="72" height="72" viewBox="0 0 72 72" aria-hidden="true"><defs><linearGradient id="ag" x2="1" y2="1"><stop stop-color="#d9b27c"/><stop offset=".5" stop-color="#a5604c"/><stop offset="1" stop-color="#352448"/></linearGradient></defs>
  <path fill="url(#ag)" d="M0 0h72v72H0z"/><circle cx="43" cy="31" r="15" fill="#f3cfae"/><g fill="none" stroke-linecap="round">
  <path stroke="#5b3428" stroke-width="9" d="M-4 26C16 2 40 34 24 50S10 70 34 78"/><path stroke="#e7c48d" stroke-width="4" d="M-4 14C22-6 48 26 31 46S20 66 46 76"/>
  <path stroke="#8a4f3a" stroke-width="5" d="M30-4C62 0 74 26 60 44S58 64 76 70"/><path stroke="#f0d6a6" stroke-width="2" d="M22-4C60-2 80 24 65 44"/></g></svg>`;
