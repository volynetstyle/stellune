import { createStore, leaf } from '@volynets/reflex-store';
import type { SelectedObject } from '../../runtime/api.ts';
import type { StarCatalog } from '../../runtime/clientRuntime.ts';
import { objectName, searchAliases, type Locale } from '../../data/localization/locale.ts';
import type { SelectionCommands } from './commands.ts';
export type SearchObject = {
  id: string;
  name: string;
  alias: string;
  kind: 'star' | 'body';
  magnitude: number | null;
};

const BODIES = [
  'Sun',
  'Moon',
  'Mercury',
  'Venus',
  'Mars',
  'Jupiter',
  'Saturn',
  'Uranus',
  'Neptune',
] as const;

const BODY_SEARCH_OBJECTS: readonly SearchObject[] = BODIES.map((name) => ({
  id: name,
  name,
  alias: name,
  kind: 'body',
  magnitude: null,
}));

const normalizeSearch = (value: string, locale: Locale) =>
  value.trim().toLocaleLowerCase(locale).normalize('NFKD').replace(/\p{M}/gu, '');
export function createSelectionStore(
  readLocale: () => Locale = () => 'en',
  commands: Partial<SelectionCommands> = {},
) {
  const store = createStore(
    {
      query: '',
      objects: leaf<readonly SearchObject[]>(BODY_SEARCH_OBJECTS),
      focusedObject: null as string | null,
      current: leaf<SelectedObject | null>(null),
      get selectedName() {
        const selected = this.current;
        return selected ? objectName(readLocale(), selected.name) : '';
      },

      get results(): SearchObject[] {
        const query = normalizeSearch(this.query, readLocale());
        const objects = this.objects;
        return query
          ? objects
              .filter((item: SearchObject) =>
                normalizeSearch(`${searchAliases(item.name)} ${item.alias}`, readLocale()).includes(
                  query,
                ),
              )
              .slice(0, 7)
          : [];
      },
      setCatalog(stars: StarCatalog) {
        this.objects = leaf([
          ...BODY_SEARCH_OBJECTS,
          ...stars.map((star) => ({
            id: `star:${star.hip}`,
            name: star.name,
            alias: `${star.name} HIP ${star.hip}`,
            kind: 'star' as const,
            magnitude: star.magnitude,
          })),
        ]);
      },
      clearSelection() {
        this.focusedObject = null;
        this.current = leaf<SelectedObject | null>(null);
        this.query = '';
        commands.select?.(null);
      },
      focusSelected() {
        const selected = this.current;
        if (selected) commands.focusSelected?.(selected.id);
      },
      zoomSelected() {
        const selected = this.current;
        if (selected?.kind === 'body') commands.zoomSelected?.(selected.id);
      },
      setQuery(value: string) {
        this.query = value;
      },
      focus(id: string) {
        this.focusedObject = id;
        commands.focus?.(id);
        this.query = '';
      },
    },
    { name: 'Stellune.selection' },
  );
  return store;
}
export type SelectionStore = ReturnType<typeof createSelectionStore>;
