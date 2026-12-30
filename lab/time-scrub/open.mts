// How often the software GPU of CI is lost while it makes the tables of a place, and what it was doing then: opens the
// page again and again, as a visitor does, until two parts of the tables are done. Every loss was in the first.
//
//   node --experimental-strip-types lab/time-scrub/open.mts <times> [hold|whole]
//
// `hold` keeps every program that the page has made, so that the browser cannot free one while it runs. `whole` waits for
// all of the tables and says how long their programs took to compile and their parts to run.
import { launchChrome, openSky, startServer } from '../../checks/browser.mts';

const times = Number(process.argv[2]),
  hold = process.argv[3] === 'hold',
  whole = process.argv[3] === 'whole';
const { server, url } = await startServer(5198);

/** Runs in the page: tells what is given to the GPU and when that is done, and when a program is compiled. */
function tell(hold: boolean) {
  const kept: unknown[] = [],
    labels = new WeakMap<object, string>(),
    say = (text: string) => console.log(`gpu ${(performance.now() / 1000).toFixed(2)} ${text}`);
  Object.assign(window, { kept });
  const { createCommandEncoder, createComputePipelineAsync, createRenderPipelineAsync } = GPUDevice.prototype,
    { finish } = GPUCommandEncoder.prototype,
    { submit } = GPUQueue.prototype;
  GPUDevice.prototype.createCommandEncoder = function (descriptor) {
    const encoder = createCommandEncoder.call(this, descriptor);
    labels.set(encoder, descriptor?.label ?? 'without a name');
    return encoder;
  };
  GPUCommandEncoder.prototype.finish = function (descriptor) {
    const commands = finish.call(this, descriptor);
    labels.set(commands, labels.get(this)!);
    return commands;
  };
  GPUQueue.prototype.submit = function (commands) {
    const all = [...commands],
      names = all.map((one) => labels.get(one)).join(' + ');
    say(`given: ${names}`);
    submit.call(this, all);
    void this.onSubmittedWorkDone().then(
      () => say(`done: ${names}`),
      () => {},
    );
    return undefined;
  };
  const compiled = <T extends { label: string }>(made: Promise<T>, label?: string) => {
    say(`asked: ${label}`);
    void made.then(
      (pipeline) => {
        if (hold) kept.push(pipeline);
        say(`compiled: ${pipeline.label}`);
      },
      () => {},
    );
    return made;
  };
  GPUDevice.prototype.createComputePipelineAsync = function (descriptor) {
    return compiled(createComputePipelineAsync.call(this, descriptor), descriptor.label);
  };
  GPUDevice.prototype.createRenderPipelineAsync = function (descriptor) {
    return compiled(createRenderPipelineAsync.call(this, descriptor), descriptor.label);
  };
}

/** The compilation of the programs of the tables, and their parts, s. */
function sums(said: string[]) {
  const at = (line: string) => Number(line.split(' ')[0]),
    find = (text: string) => at(said.find((line) => line.endsWith(text)) ?? 'NaN');
  for (const line of said.filter((one) => / compiled: .*scattering/.test(one))) {
    const label = line.split('compiled: ')[1]!;
    console.log(`  ${label}: compiled in ${(at(line) - find(`asked: ${label}`)).toFixed(2)}`);
  }
  const parts = said.filter((line) => / done: atmosphere lookups/.test(line));
  const took = parts.map((line) => at(line) - find(line.replace(/^.* done:/, 'given:')));
  console.log(`  ${parts.length} parts, ${took.reduce((a, b) => a + b, 0).toFixed(2)}: ${took.map((t) => t.toFixed(2)).join(' ')}`);
}

let lost = 0;
for (let i = 0; i < times; i++) {
  const browser = await launchChrome({ kept: false }),
    page = await browser.newPage({ viewport: { width: 320, height: 200 } }),
    from = performance.now(),
    after = () => `${((performance.now() - from) / 1000).toFixed(1)} s`,
    said: string[] = [];
  let begun = () => {};
  const enough = new Promise<void>((resolve) => (begun = resolve));
  await page.addInitScript(tell, hold);
  page.on('console', (m) => {
    if (m.text().startsWith('gpu ')) said.push(m.text().slice(4));
    if (!whole && /done: atmosphere lookups 2 /.test(m.text())) begun();
    else if (m.type() === 'error') said.push(`ERROR ${m.text().slice(0, 200)}`);
  });
  await Promise.race([
    enough,
    openSky(page, `${url}?t=2026-06-21T12:00:00Z&rate=0&lat=${40 + i}&lon=0&h=0&terrain=0&milkyway=0&labels=0`, {
      draw: false,
    }),
  ]).then(
    () => {
      console.log(`opened after ${after()}`);
      if (whole) sums(said);
      else if (!i) console.log(said.map((line) => `  ${line}`).join('\n'));
    },
    (error: Error) => {
      lost++;
      console.log(`not opened, ${after()}: ${error.message.split('\n')[0]}`);
      console.log(said.map((line) => `  ${line}`).join('\n'));
    },
  );
  await browser.close().catch((error: Error) => console.log(error.message.split('\n')[0]));
}
console.log(`lost ${lost} of ${times}`);
await server.close();
