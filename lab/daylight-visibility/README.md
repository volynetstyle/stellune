# Is what the eye sees by day also seen in the picture?

The card says of Venus by day "Possible by day, if you know where" (`src/app/objects/sight.ts`). Is Venus then in the
picture as well? This is the first, short run: Venus alone, by day. It changes nothing in the renderer.

Written on 2026-12-31, **before the first run**. The rules below are not moved afterwards.

## The rule

One law of the eye on both sides, the one the card uses: Crumey (2014), eq. 34, with a dark-sky limit of V 6.5.

- **Sky**: the light of Venus after the air, lux, from the target of the points, against the sky behind it, cd/m², from
  the scene.
- **Screen**: the light that Venus adds to the pixels, lux at the eye of the reader, against the luminance of the sky as
  the screen shows it. White is 200 cd/m². The reader sits where the app puts them (`REFERENCE_PIXEL`: a pixel is 1.28′).
- **Seen** is a margin of at least 0.5 magnitudes over the threshold: what the card itself asks for by day.

Venus on the screen is taken for a point, and no lamp shines on the glass. Both favour the picture: a "not seen" stands
all the more. White of 80 and 400 cd/m² is told beside it and decides nothing.

The dither is averaged over many frames. The error is that of the mean over the frames; a patch of empty sky is measured in the
same way.

## The scenes

Venus on 2026-12-17 at 09:00 UTC, from Kyiv (a low Sun) and from the equator at 30° E (a high one). A window 1080 pixels
high; fields of 70° (the one the app opens with), 30°, 10° and 3°.

## Expected, by hand

At 70° about 2.8 magnitudes **under** the threshold; seen from a field of about 18° on.

## What the outcome decides

| Outcome | Then |
|---|---|
| Seen in the picture at 70° in either scene | The estimate was wrong. The study stops |
| Not seen by the sky's own rule in a scene | That scene says nothing |
| Seen in the sky, not at 70° in the picture | Confirmed for Venus. Whether to go on to the other bodies is the user's decision |
| The empty patch is off by more than 4 of its errors, or Venus is not seen at 3° | The measurement is at fault, no verdict |

    node --experimental-strip-types lab/daylight-visibility/run.mts [kyiv|equator]
