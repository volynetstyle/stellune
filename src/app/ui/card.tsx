// The card of the selected object (src/app/objects/finder.ts): what it is, what Stellune sees of it now, and its numbers.
import { computed, peek, read, set, signal, update } from 'reflex-quant';
import { memo, Show } from 'quant-dom';
import { NONE, STATION } from '../../astro/catalog.ts';
import { physicalFacts, picturePage, pictureUrl, wikipediaPage, type Article } from '../objects/encyclopedia.ts';
import type { Finder } from '../objects/finder.ts';
import { surfaceOf } from '../objects/mapped.ts';
import type { Fact } from '../objects/observed.ts';
import { prose } from '../objects/prose.ts';
import { pathShown, selected } from '../state/shown.ts';
import { Icon } from './icon.ts';
import { sheet } from './sheet.ts';
import { Passes } from './station.tsx';

const Link = (props: { href: string; text: string }) => (
  <a href={props.href} target="_blank" rel="noreferrer">
    {props.text}
  </a>
);

/** As many rows as any list needs: a frame that changes a fact changes one text, and no row is made or removed. */
const ROWS = [0, 1, 2, 3, 4, 5];
function Facts(props: { label: string; facts: readonly Fact[] }) {
  return (
    <dl aria-label={props.label} hidden={!props.facts.length}>
      {ROWS.map((i) => {
        const empty = memo(() => i >= props.facts.length);
        return (
          <>
            <dt hidden={empty()}>{props.facts[i]?.[0]}</dt>
            <dd hidden={empty()}>{props.facts[i]?.[1]}</dd>
          </>
        );
      })}
    </dl>
  );
}

type Picture = NonNullable<Article['picture']>;

/** Who made the picture, and where the rest comes from. */
function Credit(props: { article: Article; picture: Picture | undefined }) {
  const a = props.article;
  return (
    <p class="credit">
      <Show when={props.picture}>
        {(p) => (
          <>
            <Link href={picturePage(p.file)} text={`Image by ${p.author} · ${p.licence}`} />
            <br />
          </>
        )}
      </Show>
      <Show when={a.wikipedia}>
        {(title) => (
          <>
            <Link href={wikipediaPage(title)} text="Wikipedia" />
            {' · '}
          </>
        )}
      </Show>
      <Link href={'https://www.wikidata.org/wiki/' + a.qid} text="Wikidata" />
      {a.physical ? ' · Physical data: JPL' : ''}
    </p>
  );
}

/** Laid out as a plate of a gallery: the picture, the name, what it is, a few sentences, then the numbers. */
export function Card({ finder }: { finder: Finder }) {
  const { shown, title, kind, verdict, pending, why, notes, altitude, place, rises, sets, seen, relations, article } =
    finder;
  const about = computed(() => {
    const found = read(article);
    return found?.id === read(shown) ? found?.article : undefined;
  });
  const open = signal(false),
    { attach, toggle } = sheet(open, () => finder.clear());
  // Each object begins with its verdict alone: the state is its own (S-09 in spec/rxcore-cases.md).
  const explained = computed(() => {
    read(selected);
    return signal(false);
  });
  // Offline, the card does without its picture.
  const missing = signal<string | undefined>(undefined);
  const picture = computed(() => {
    const found = read(about)?.picture;
    return found?.file === read(missing) ? undefined : found;
  });
  const text = computed(() => prose(read(title)) ?? read(about)?.summary),
    surface = computed(() => surfaceOf(read(title)));
  return (
    <div id="target" ref={attach} hidden={read(selected) === undefined}>
      <button type="button" aria-label="Stop tracking" onClick={() => finder.clear()}>
        <Icon name="close" />
      </button>
      <Show when={read(shown) === STATION}>
        {() => (
          <button
            type="button"
            aria-label="Path over the sky"
            title="Path over the sky"
            aria-pressed={read(pathShown) ? 'true' : 'false'}
            onClick={() => update(pathShown, (is) => !is)}
          >
            <Icon name="path" />
          </button>
        )}
      </Show>
      <div class="grip">
        <button
          type="button"
          aria-label="Details"
          aria-expanded={read(open) ? 'true' : 'false'}
          onClick={toggle}
        ></button>
      </div>
      <small title={read(altitude)}>{read(place)}</small>
      <Show when={read(picture)}>
        {(p) => (
          // The whole disc of a body, but a field of stars fills the frame.
          <figure class={peek(about)?.physical ? 'whole' : ''}>
            <img
              src={pictureUrl(p.file, 500)}
              alt=""
              decoding="async"
              referrerpolicy="no-referrer"
              onError={() => set(missing, p.file)}
            />
          </figure>
        )}
      </Show>
      <h2>{read(title)}</h2>
      <div class="passage" hidden={!read(altitude)}>
        <span role="img" aria-label={'Rises at ' + read(rises)} title="Rises over a flat horizon" hidden={!read(rises)}>
          <Icon name="rise" />
          {read(rises)}
        </span>
        <i></i>
        <span role="img" aria-label={'Sets at ' + read(sets)} title="Sets under a flat horizon" hidden={!read(sets)}>
          {read(sets)}
          <Icon name="set" />
        </span>
      </div>
      <p class="kind">{read(kind)}</p>
      <div class={read(pending) ? 'verdict pending' : 'verdict'} hidden={!read(verdict)}>
        <button
          type="button"
          aria-expanded={read(read(explained)) ? 'true' : 'false'}
          aria-controls="why"
          onClick={() => update(peek(explained), (is) => !is)}
        >
          <span>{read(verdict)}</span>
          <Icon name="info" />
        </button>
        <p id="why" hidden={!read(read(explained))}>
          {read(read(explained)) ? read(why) : ''}
        </p>
      </div>
      <p class="text" hidden={!read(text)}>
        {read(text)}
      </p>
      <nav class="relations" aria-label="Related objects" hidden={!read(relations).length}>
        {read(relations).map((r) => (
          <button
            type="button"
            title={(r.kind === 'component' ? 'Component of ' : 'Related · ') + (r.detail ?? r.name)}
            onClick={() => r.target !== NONE && finder.follow(r.target)}
          >
            {r.name}
          </button>
        ))}
      </nav>
      <Facts label="Seen now" facts={read(seen)} />
      <Show when={read(shown) === STATION}>{() => <Passes />}</Show>
      <Show when={read(about)}>
        {(a) => {
          // Once: the rows read their facts many times.
          const facts = physicalFacts(a);
          return <Facts label="Physical parameters" facts={facts} />;
        }}
      </Show>
      <p class="notes" hidden={!read(notes)}>
        {read(notes)}
      </p>
      <p class="credit" hidden={!read(surface)}>
        {read(surface)}
      </p>
      <Show when={read(about)}>{(a) => <Credit article={a} picture={read(picture)} />}</Show>
    </div>
  );
}
