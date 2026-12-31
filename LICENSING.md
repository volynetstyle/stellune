# Licensing of Stellune

Copyright (c) 2026 Andrii Volynets, the licensor.

Stellune is source-available, not open source. This is a temporary arrangement until Stellune has a licence of its own.

## The code

The code is under the [PolyForm Strict License 1.0.0](LICENSE). In short, and without replacing its text: you may read
and use it for noncommercial purposes, but you may not distribute it, change it or make new works based on it. For
anything else, ask the licensor for a separate licence.

## Images and video made with Stellune

In addition to the PolyForm Strict License, the licensor permits anyone to use the copy of Stellune that the licensor
publishes on the web to make photographs, screenshots and video recordings of what it shows, and to use, change, publish
and sell those images and recordings for any purpose, commercial purposes included.

This permission covers only the licensor's own rights. It gives no right to distribute, change or build on the code, the
shaders or the data files, or to offer Stellune itself as a product or service. Data and pictures by others that appear in
an image keep their own terms, including attribution and share-alike where they apply.

## Earlier versions under MIT

Stellune was published under the MIT License up to and including commit `ab34cafed54086fc3b76a6e7c558717d175f9fd2`
(2026-12-29). That commit, and every other commit whose `LICENSE` file is the MIT License, stays available under it: the
rights already given are not withdrawn. The changes made after it are under the terms above. The MIT text is in the
[`LICENSE` of that commit](https://github.com/volynetstyle/stellune/blob/ab34cafed54086fc3b76a6e7c558717d175f9fd2/LICENSE).

## What these terms do not cover

- Data and pictures by others keep the licences recorded per file in
  [public/data/licenses.json](public/data/licenses.json). This includes the CIE tables in
  `src/physics/spectralData.ts` (CC BY-SA 4.0), although they stand among the code.
- Most stars and the Milky Way (`gaia`, `sources`, `archive`, `gaia.json`, `archive.json` and `hosts-gaia.bin` in `public/data/sky`, `milkyway.avif` and
  `starlight-gaia.avif`) are made of Gaia DR4, which ESA gives under CC BY-NC 3.0 IGO: for non-commercial purposes only. The stars of
  HYG, under CC BY-SA 4.0, are in files of their own.
- The generated landscapes `field` and `snowfield` stay under MIT, as recorded there.
- Dependencies and fonts keep the licences of their authors.
