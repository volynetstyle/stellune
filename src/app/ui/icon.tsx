import { paths, type IconName } from '../../site/icons.ts';

export function Icon(props: { name: IconName }) {
  return (
    <svg
      class={'i-' + props.name}
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      innerHTML={paths[props.name]}
    />
  );
}
