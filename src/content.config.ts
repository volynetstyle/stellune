import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';
import { objects } from './site/catalog.ts';

/** The observing guides. Their names are in their addresses, and no address is ever taken back. */
const learn = defineCollection({
  loader: glob({ base: './src/content/learn', pattern: '*.md' }),
  schema: z.object({
    /** Its place in the list. */
    order: z.number(),
    name: z.string(),
    /** An object of the atlas. */
    image: z.string().refine((id) => objects.some((o) => o.id === id)),
    /** For those who find the page. */
    description: z.string().min(70).max(260),
    /** The sky of this moment, if none. */
    scene: z.string().optional(),
    action: z.string(),
  }),
});

export const collections = { learn };
