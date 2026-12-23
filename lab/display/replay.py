"""law.py, frozen before any frame, on the very light of the frames (gates.mts writes it): is the picture the law's or the code's?
Run:  <venv>/python -I replay.py <folder of the gates' artifacts>
Codes are of the picture's luminance. law.py is grey: at night, where the picture is coloured by the rods, it is 7 to 18 codes off master too. Judge by the brightest part, where the cones alone see; the canvas
as a whole is held to the law by gates.mts, in Float64.
"""
import json, sys; from pathlib import Path; sys.path.insert(0, str(Path(__file__).parent))
from law import *
from PIL import Image
lin = lambda c: np.where(c / 255 <= .04045, c / 255 / 12.92, ((c / 255 + .055) / 1.055) ** 2.4)
def luminance(p): return lin(np.asarray(Image.open(p).convert("RGB")).astype(float)) @ (.2126, .7152, .0722)
back = lambda v: 255 * np.where(v <= .0031308, 12.92 * v, 1.055 * np.maximum(v, 1e-9) ** (1 / 2.4) - .055)
for f in sorted(Path(sys.argv[1]).rglob("*-frame.json")):
    name = f.name[:-11]; o = json.loads(f.read_text()); h, w = o["height"], o["width"]; L, V = np.fromfile(f.with_name(name + ".f32"), "<f4").astype(float).reshape(2, h, w); M = o["M"]
    A, F, a, t = adapted(L, M, V, o["share"], parts=True); want = code(shown(L, A, M)); got, was = (back(luminance(f.with_name(f"{name}-{k}.png"))) for k in ("is", "was"))
    d = got - want; part = lambda w: f"mean {d[w].mean():+.2f} rms {d[w].std():.2f} 99% {np.percentile(abs(d[w]), 99):.1f}" if w.any() else "none"
    print(f"{name:11s} M {M:.4g} share {o['share']:.3g} | renderer - law.py: past 2M {part(L > 2 * M)}; below {part(L <= 2 * M)}")
    if name != "jupiterbig":
        disc = L > .25 * np.percentile(L[L > .1 * L.max()], 60)
        print(f"            brightest part, {disc.sum()} px: master {was[disc].mean():.1f}, law.py {want[disc].mean():.1f}, renderer {got[disc].mean():.1f}; A/L {np.median((A / L)[disc]):.3f}, F/mean L {np.median(F[disc]) / L[disc].mean():.2f}, share of the pooling {np.median(a[disc]):.3f}, r {np.median(t[disc]):.2f}")
