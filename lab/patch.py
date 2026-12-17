s=open('checks/observer.mts',encoding='utf8').read()
def r(a,b):
    global s
    assert s.count(a)==1,a; s=s.replace(a,b)
r("Object.assign(body, { angularRadius: c.size });","Object.assign(body, { angularRadius: c.size, magnitude: body.magnitude - (c.boost ?? 0) });")
r("size?: number;\n}","size?: number; boost?: number;\n}")
r("  { name: 'granulated', planet: 'uranus', t: T.uranus, lat: 0, lon: 0, radius: 2500, surface: 'sun', size: .05 },\n",
  "".join(f"  {{ name: 'granulated', planet: 'uranus', t: T.uranus, lat: 0, lon: 0, radius: 2500, surface: 'sun', size: .05, boost: {b} }},\n  {{ name: 'plain', planet: 'uranus', t: T.uranus, lat: 0, lon: 0, radius: 2500, size: .05, boost: {b} }},\n" for b in (0,2,5,10,15)))
r("      const row = { name: label, elevation: Math.asin(at[2]), r, fwhm, reach, flux: Math.abs(gain","""      {
        const raw: number[] = [], ratio = [0, 0, 0, 0]; let sumE = 0;
        for (let i = 0; i < 80; i++) {
          const spot = (share: number, middle: number, size: number) => Math.floor(Math.min(size - 1, Math.max(0, middle + (share % 1 - .5) * Math.min(size, 2.2 * r))));
          const x = spot(i * .61803, centre[0], width), y = spot(i * .41421, centre[1], height);
          raw.push(pixels[4 * (y * width + x) + 1]!); sumE += around(scene, area, x + .5 - centre[0], centre[1] - y - .5, 500);
          for (let k = 0; k < 4; k++) ratio[k]! += pixels[4 * (y * width + x) + k]! / shot.exposure * omega / beam[k]!;
        }
        console.log('RAW boost', c.boost, 'exposure', shot.exposure, 'min', Math.min(...raw), 'max', Math.max(...raw), 'in 2^-24:', raw.slice(0, 6).map(v => v * 2 ** 24).join(' '), '| signed XYZV %', ratio.map(v => ((v / sumE - 1) * 100).toFixed(3)).join(' '));
      }
      const row = { name: label, elevation: Math.asin(at[2]), r, fwhm, reach, flux: Math.abs(gain""")
open('checks/observer.mts','w',encoding='utf8',newline='\n').write(s)
