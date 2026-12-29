// S-13 in spec/rxcore-cases.md: of several wishes that wait for the network, the last one comes true (lastWish.ts).
import { batch } from 'reflex-quant';
import { expect, it } from 'vitest';
import { lastWish } from '../src/app/objects/lastWish.ts';

const settled = () => new Promise((resolve) => setTimeout(resolve));
/** Objects that come when the test says so, and what was chosen of them. */
function sky() {
  const coming = new Map<string, { come: () => void; fail: (error: Error) => void }>(),
    chosen: string[] = [],
    refused: string[] = [];
  const wish = lastWish((error) => refused.push(error.message));
  const choose = (name: string) =>
    wish(async () => {
      await new Promise<void>((come, fail) => coming.set(name, { come, fail }));
      return () => chosen.push(name);
    });
  const comes = async (name: string) => {
    coming.get(name)!.come();
    await settled();
  };
  const fails = async (name: string) => {
    coming.get(name)!.fail(new Error('No ' + name));
    await settled();
  };
  return { wish, choose, comes, fails, chosen, refused };
}

it.each([
  ['Mizar', 'Alcor'],
  ['Alcor', 'Mizar'],
])('chooses the last one asked for, when %s comes first', async (first, second) => {
  const { choose, comes, chosen } = sky();
  choose('Mizar');
  choose('Alcor');
  await comes(first);
  await comes(second);
  expect(chosen).toEqual(['Alcor']);
});

it('lets go of a wish, and of its failure', async () => {
  const { wish, choose, comes, fails, chosen, refused } = sky();
  choose('Mizar');
  wish();
  await comes('Mizar');
  choose('Alcor');
  wish();
  await fails('Alcor');
  expect([chosen, refused]).toEqual([[], []]);
});

it('says that the last one cannot be had, and takes the same wish again', async () => {
  const { choose, comes, fails, chosen, refused } = sky();
  choose('Mizar');
  choose('Alcor');
  await fails('Mizar');
  expect(refused).toEqual([]);
  await fails('Alcor');
  expect(refused).toEqual(['No Alcor']);
  choose('Alcor');
  await comes('Alcor');
  expect([chosen, refused.length]).toEqual([['Alcor'], 1]);
});

it('asks anew for each wish, also when it is given the same function', async () => {
  const { wish, chosen } = sky();
  let asked = 0;
  const bring = () => {
    asked++;
    return asked === 1 ? Promise.reject(new Error('No Mizar')) : Promise.resolve(() => chosen.push('Mizar'));
  };
  wish(bring);
  await settled();
  wish(bring);
  await settled();
  expect([asked, chosen]).toEqual([2, ['Mizar']]);
});

it('chooses the last one also when both are asked for in one batch, and the one before is already here', async () => {
  const { wish, choose, comes, chosen } = sky();
  wish(() => Promise.resolve(() => chosen.push('Vega')));
  // No answer is heard before the batch is over.
  batch(() => {
    choose('Mizar');
    choose('Alcor');
  });
  await settled();
  expect(chosen).toEqual([]);
  await comes('Alcor');
  expect(chosen).toEqual(['Alcor']);
});

it('may wish again, or let go, in what it does', async () => {
  const { wish, choose, comes, chosen } = sky();
  wish(() => Promise.resolve(() => choose('Alcor')));
  await settled();
  await comes('Alcor');
  wish(() => Promise.resolve(() => wish()));
  await settled();
  expect(chosen).toEqual(['Alcor']);
});
