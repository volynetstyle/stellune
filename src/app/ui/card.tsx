// The card of the selected object (src/app/objects/finder.ts): first what Stellune sees now, then what the object is.
import { computed, read, set, signal } from 'reflex-quant';
import { memo, Show } from 'quant-dom';
import { NONE } from '../../astro/catalog.ts';
import { physicalFacts, picturePage, pictureUrl, wikipediaPage, type Article } from '../objects/encyclopedia.ts';
import type { Finder } from '../objects/finder.ts';
import type { Fact } from '../objects/observed.ts';
import { selected } from '../state/shown.ts';
import { Icon } from './icon.ts';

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

function Picture(props: NonNullable<Article['picture']>) {
  // Offline, the card does without its picture.
  const missing = signal(false);
  return (
    <figure hidden={read(missing)}>
      <img
        src={pictureUrl(props.file, 500)}
        alt=""
        decoding="async"
        referrerpolicy="no-referrer"
        onError={() => set(missing, true)}
      />
      <figcaption>
        <Link href={picturePage(props.file)} text={`${props.author} · ${props.licence}`} />
      </figcaption>
    </figure>
  );
}

function About({ article: a }: { article: Article }) {
  // Once: the rows read their facts many times.
  const facts = physicalFacts(a);
  return (
    <section aria-label="About">
      <Show when={a.picture}>{(p) => <Picture file={p.file} author={p.author} licence={p.licence} />}</Show>
      <p hidden={!a.summary}>{a.summary}</p>
      <Facts label="Physical parameters" facts={facts} />
      <p class="credit">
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
    </section>
  );
}

export function Card({ finder }: { finder: Finder }) {
  const { shown, title, details, altitude, seen, relations, article } = finder;
  const about = computed(() => {
    const found = read(article);
    return found?.id === read(shown) ? found?.article : undefined;
  });
  return (
    <div id="target" hidden={read(selected) === undefined}>
      <button type="button" aria-label="Stop tracking" onClick={() => finder.clear()}>
        <Icon name="close" />
      </button>
      <h2>{read(title)}</h2>
      <p>{read(details)}</p>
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
      <small>{read(altitude)}</small>
      <Facts label="Seen now" facts={read(seen)} />
      <Show when={read(about)}>{(a) => <About article={a} />}</Show>
    </div>
  );
}
