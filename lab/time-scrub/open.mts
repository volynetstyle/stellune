// How often the software GPU of CI is lost while it makes the tables of a place: opens the page again and again.
//
//   node --experimental-strip-types lab/time-scrub/open.mts <times>
import { launchChrome, openSky, startServer } from '../../checks/browser.mts';

const { server, url } = await startServer(5198);
let lost = 0;
for (let i = 0; i < Number(process.argv[2]); i++) {
  const browser = await launchChrome({ fresh: true }),
    page = await browser.newPage({ viewport: { width: 320, height: 200 } }),
    from = performance.now(),
    after = () => `${((performance.now() - from) / 1000).toFixed(1)} s`;
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(after(), m.text().slice(0, 400));
  });
  await openSky(page, `${url}?t=2026-06-21T12:00:00Z&rate=0&lat=${40 + i}&lon=0&h=0&terrain=0&milkyway=0&labels=0`, {
    draw: false,
  }).then(
    () => console.log(`opened after ${after()}`),
    (error: Error) => {
      lost++;
      console.log(`not opened, ${after()}: ${error.message.split('\n')[0]}`);
    },
  );
  await browser.close().catch((error: Error) => console.log(error.message.split('\n')[0]));
}
console.log(`lost ${lost} of ${process.argv[2]}`);
await server.close();
