"""How long large particles take and how the rule's waves serve them: the run by the rule and with four waves more. Only times, the solver's own
checks and the difference of the two are printed; the light itself is compared with nothing.  probe.py <solver> <aerosol> <i> <of>"""
import sys, re, time, subprocess; sys.path[:0] = [sys.argv[2], sys.argv[2] + "/tools"]
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np, hybrid
program, i, of = Path(sys.argv[1]).resolve(), int(sys.argv[3]), int(sys.argv[4]); g = lambda r: float(hybrid.SHAPES[np.abs(hybrid.SHAPES[:, 0] - r).argmin(), 0])
all_ = [(n, 0.0, g(r), float(np.round(0.2 * np.exp(0.1 * j), 6))) for j in (61, 59) for r in (3.0, 1 / 3, 2.2, 1 / 2.2) for n in (1.6, 1.32)] + [(n, k, g(r), float(np.round(0.2 * np.exp(0.1 * j), 6))) for j, r, n, k in ((62, 3.0, 1.52, 0.003), (62, 1 / 3, 1.6, 0.0), (65, 2.2, 1.6, 0.0), (65, 1 / 2.2, 1.6, 0.0), (64, 2.2, 1.32, 0.0), (57, 3.0, 1.6, 0.0), (55, 3.0, 1.6, 0.0), (57, 1 / 3, 1.6, 0.0))]
A = np.r_[hybrid.spheroids.ANGLES]
def one(job):
    a, (n, k, r, x), more = job; w = Path(f"probe{a}-{more}"); w.mkdir(exist_ok=True); (w / "s").write_text(f"{r!r} 1.0\n"); (w / "a").write_text("\n".join(repr(float(v)) for v in A)); s = time.perf_counter()
    said = subprocess.run([str(v) for v in (program, n, k, w / "s", x, w / "a", w / "o", 1, more, 1.1, 28, 0, 64, 0, 45, 96)], check=True, capture_output=True, text=True).stderr; q = np.loadtxt(w / "o"); return said.strip(), q, time.perf_counter() - s
mine = [(a, p) for a, p in enumerate(all_) if a % of == i]
with ThreadPoolExecutor(4) as pool: got = list(pool.map(one, [(a, p, m) for a, p in mine for m in (0, 4)]))
for j, (a, p) in enumerate(mine):
    (s0, q0, t0), (s1, q1, t1) = got[2 * j], got[2 * j + 1]; m0, m1 = q0[6:].reshape(6, -1), q1[6:].reshape(6, -1)
    print(f"PARTICLE {a} n {p[0]} k {p[1]} ratio {p[2]:.3f} x {p[3]:.2f}\n  {s0}\n  {s1}\n  four waves more change: cross {np.abs(q1[1:3] / q0[1:3] - 1).max():.1e}, any element over P11 {(np.abs(m1 - m0) / m0[:1]).max():.1e}; seconds {t0:.0f} {t1:.0f}", flush=True)
