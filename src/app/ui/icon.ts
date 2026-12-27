import { template } from 'quant-dom';
import { icon, type IconName } from '../../site/icons.ts';

/** The icon of the static pages as an element. */
export const Icon = (props: { name: IconName }) => template(icon(props.name))();
