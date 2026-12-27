import type { Layer } from '../../astro/catalog-format.ts';

export function Toggle(props: {
  id?: string;
  layer?: Layer;
  label: string;
  checked: boolean;
  onToggle: (on: boolean) => void;
}) {
  return (
    <label>
      <input
        id={props.id}
        data-layer={props.layer}
        type="checkbox"
        checked={props.checked}
        onChange={(e) => props.onToggle(e.currentTarget.checked)}
      />{' '}
      {props.label}
    </label>
  );
}
