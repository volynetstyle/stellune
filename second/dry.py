"""K2, before the second table is fixed: tools/k2b.py with the real solver, on what is cheap. Does the solver understand every way it is asked,
does it do what was asked, and do the files come back as they went? Of the numbers only this is looked at: that nearly the same comes out by
every way. It decides nothing.

usage: dry.py ways <solver> <parts> <out>                      every level of digits and every run of the control, on stored particles
       dry.py tasks <solver> <parts> <plan folder> <out>       the cheapest tasks of every kind, as `solve` does them
"""

import json
import sys
import time
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path("lab/aerosol").resolve()), str(Path("lab/aerosol/tools").resolve())]
import k2
import k2b


def ways(program, parts, out):
    got, _ = k2.gathered(parts)
    shape = lambda v: float(min(k2.SHAPES[:, 0], key=lambda s: abs(s - v)))
    bad = 0
    for n, k, ratio, x in ((1.6, 0.0, 1.4, 0), (1.44, 0.001, 0.4545, 1), (1.32, 0.0, 3.0, 0)):
        p = n, k, shape(ratio), float(k2.HIGH[x])
        then = got[p, "rule"]
        print(p, "waves", k2b.k1.waves(p[0], p[2], p[3]), "lost", round(k2b.lost(p, 0)), "stored", k2b.stored(p), "reciprocity %.1e" % then[0][3])
        for way in ((0, 32, 32), (0, 64, 32), (0, 64, 48), (12, 96, 48), (12, 160, 80), (24, 224, 112), (0, 288, 112)):
            for what in k2.RUNS if way == (0, 64, 48) else ("rule", "digits") if way == (12, 160, 80) else ("rule",):
                ask = (way[0], *k2b.held_by(way[1:], k2b.lost(p, way[0]))) if what == "digits" else way
                start = time.perf_counter()
                now = k2b.run(program, p, ask, Path(out) / "work", 4, what, k2.FINE)
                cross, element = k2.change(now, then)
                same = way == k2b.stored(p) and what == "rule" and np.array_equal(now[1], then[1]) and np.array_equal(now[0][:5], then[0][:5])
                fine = then[2] is not None and way == k2b.stored(p) and what == "rule" and np.array_equal(now[2], then[2])
                print(f"   {str(ask):16} {what:12} against the stored one: extinction and scattering {cross:.1e}, any element {element:.1e}; reciprocity {now[0][3]:.1e} short {now[0][6]:.0f}, {time.perf_counter() - start:.1f} s, {now[0][5] / k2b.cost(p, ask, what):.2f} of the estimate", "; every number is the stored one" if same else "", "and between the angles" if fine else "", flush=True)
                bad += element > 1e-2 and way[1:] != (32, 32)
    print("ways that give something else:", bad)
    sys.exit(bool(bad))


def tasks(program, parts, folder, out):
    planned = json.loads((Path(folder) / "plan.json").read_text())
    every = sorted(k2b.tasks(planned), key=k2b.guess)
    again = {tuple(p) for p, _ in planned["again"]}
    kept = {tuple(p) for p in planned["kept"]}
    _, _, new = k2b.control()
    kinds = {
        "solved again, from the first try": lambda t: t[1] in again and t[2] == 0 and not t[3],
        "solved again, from the second try": lambda t: t[1] in again and t[2] == 1 and not t[3],
        "new, for the table": lambda t: t[1] not in again and t[2] == 0 and not t[3],
        "with light between the angles": lambda t: t[2] is not None and k2b.looks(t[1]) is k2b.FINE,
        "of the twenty": lambda t: t[1] in new,
        "kept, 64 and 32": lambda t: t[1] in kept and k2b.stored(t[1])[1:] == (64, 32),
        "kept, 32 and 32": lambda t: t[1] in kept and k2b.stored(t[1])[1:] == (32, 32),
        "of the sixty, with its control": lambda t: t[1] in again and len(t[3]) == 3,
    }
    Path(out).mkdir(parents=True, exist_ok=True)
    done = set()
    for kind, of in kinds.items():
        for t in [t for t in every if of(t) and (t[1], t[3]) not in done][:3]:
            done.add((t[1], t[3]))
            start = time.perf_counter()
            took = k2b.one(program, t, {}, out, 4)
            d = np.load(Path(out) / f"{k2b.name(t[1], t[3])}.npz")
            print(f"{kind}: {t[1]} {t[3]}: tries {d['seen'][:, :4].astype(int).tolist()}, reciprocity {d['seen'][:, 7].tolist()}, runs {d['runs'].tolist()}, {time.perf_counter() - start:.0f} s, {took / k2b.guess(t):.2f} of the estimate", flush=True)
    (Path(out) / "plan.json").write_text(json.dumps(planned))
    got, tried, _, hours = k2b.everything(parts, out)
    there = [key for key in ((p, r) for p, r in done) if (key[0], "rule") in got]
    print(f"read back: {len(done)} tasks, {len(tried)} with tries, {len(there)} there, {hours * 60:.0f} min of a thread")
    dark = [p for p, _ in done if p in tried and k2b.looks(p) is k2b.FINE and got[p, "rule"][2] is None]
    print("without light between the angles, though it is wanted:", len(dark))
    sys.exit(bool(dark) or len(there) != len(done))


if __name__ == "__main__":
    dict(ways=ways, tasks=tasks)[sys.argv[1]](*sys.argv[2:])
