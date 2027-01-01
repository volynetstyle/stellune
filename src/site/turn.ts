import type { TransitionDirectionalAnimations } from 'astro';

const leave = { name: 'page-leave', duration: '0.16s', easing: 'ease-in', fillMode: 'both' };
const arrive = (name: string) => ({
  name,
  duration: '0.4s',
  easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)',
  fillMode: 'both',
});
/** One page of the atlas into another (the keyframes are in styles/motion.css): two layers that the compositor fades and moves, and
 *  nothing is laid out or drawn again meanwhile. Back comes from the other side. */
export const turn: TransitionDirectionalAnimations = {
  forwards: { old: leave, new: arrive('page-arrive') },
  backwards: { old: leave, new: arrive('page-return') },
};
