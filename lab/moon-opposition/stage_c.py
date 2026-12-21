"""M3 stage C: calibration (PREREGISTRATION.md). Runs only after out/predictions.json is committed.

For one EDR volume, the frames stage G processed (out/g/<volume>.json, committed): clem2isis -> spiceinit (as in
stage G) -> clemuvviscal with its defaults (I/F, normalised to 1 AU with the image's own solar distance). Per 8 x 8
block, the same layout as stage G: the mean I/F over the pixels that remain, and their number.

A pixel remains if its raw DN is neither 0 nor 255 (ISIS stores both as special values in the 8-bit cube) and its
I/F is not special. The 10-pixel margin is outside the blocks by construction.

Run in CI (lab.yml, job stage-c):  python -I lab/moon-opposition/stage_c.py CL_0027   -> out/c/CL_0027.npz
"""
import json
import sys
import time
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import stage_g as g  # noqa: E402  (frame fetch, ISIS calls, block layout: unchanged from stage G)

WORK, OUT = HERE / "data" / "c", HERE / "out" / "c"


def read_single(path):
    """A one-band ISIS cube as stored (uint8 or float32), and its Base and Multiplier."""
    raw = path.read_bytes()
    start = int(g.pvl(raw[:262144].decode("latin-1"), "StartByte")) - 1
    label = raw[:start].decode("latin-1")
    ns, nl, nb = (int(g.pvl(label, k)) for k in ("Samples", "Lines", "Bands"))
    assert nb == 1 and (nl, ns) == (g.LINES, g.SAMPLES), (nb, nl, ns)
    typ, order = g.pvl(label, "Type"), g.pvl(label, "ByteOrder")
    dt = {"UnsignedByte": np.dtype("u1"), "Real": np.dtype("<f4" if order.lower().startswith("lsb") else ">f4")}[typ]
    if g.pvl(label, "Format") == "Tile":
        ts, tl = int(g.pvl(label, "TileSamples")), int(g.pvl(label, "TileLines"))
        nts, ntl = -(-ns // ts), -(-nl // tl)
        a = np.frombuffer(raw, dt, ntl * nts * tl * ts, start).reshape(ntl, nts, tl, ts)
        a = a.transpose(0, 2, 1, 3).reshape(ntl * tl, nts * ts)[:nl, :ns]
    else:
        a = np.frombuffer(raw, dt, nl * ns, start).reshape(nl, ns)
    base, mult = float(g.pvl(label, "Base")), float(g.pvl(label, "Multiplier"))
    return a, typ, base, mult


def block_means(iof, valid):
    inner = (slice(g.EDGE, g.EDGE + g.ROWS * g.BLOCK), slice(g.EDGE, g.EDGE + g.COLS * g.BLOCK))

    def tile(a):
        return a[inner].reshape(g.ROWS, g.BLOCK, g.COLS, g.BLOCK).transpose(0, 2, 1, 3).reshape(g.ROWS, g.COLS, -1)
    v, x = tile(valid), tile(np.where(valid, iof, 0.0))
    n = v.sum(-1)
    return np.where(n > 0, x.sum(-1) / np.maximum(n, 1), np.nan), n


def main(volume):
    WORK.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    frames = json.loads((HERE / "out" / "g" / f"{volume}.json").read_text())["frames"]
    print(f"{volume}: {len(frames)} frames", flush=True)
    cols, failures, dn_out = {k: [] for k in ("frame", "row", "col", "n", "iof")}, [], 0
    rr, cc = np.meshgrid(np.arange(g.ROWS), np.arange(g.COLS), indexing="ij")
    t0 = time.time()
    paths = {x["FILE_NAME"]: x["PATH_NAME"] for x in g.frames(volume)}
    for k, r in enumerate(frames):
        name = r["FILE_NAME"].lower()
        url = f"{g.BASE}/{volume.lower()}/{(paths[r['FILE_NAME']] + r['FILE_NAME']).lower()}"
        stem = WORK / name.split(".")[0]
        edr, cub, cal = WORK / name, stem.with_suffix(".cub"), stem.with_suffix(".cal.cub")
        try:
            g.fetch(url, edr)
            g.isis("clem2isis", f"from={edr}", f"to={cub}")
            g.isis("spiceinit", f"from={cub}", "shape=ellipsoid", "web=false")
            g.isis("clemuvviscal", f"from={cub}", f"to={cal}")
            dn, typ, base, mult = read_single(cub)
            assert typ == "UnsignedByte" and (base, mult) == (0.0, 1.0), (typ, base, mult)
            iof, typ, _, _ = read_single(cal)
            assert typ == "Real", typ
            iof = iof.astype(np.float64)
            valid = (dn != 0) & (dn != 255) & np.isfinite(iof) & (np.abs(iof) < 1e37)
            dn_out += int(((dn == 0) | (dn == 255)).sum())
            mean, n = block_means(iof, valid)
        except Exception as e:
            failures.append(dict(name=r["FILE_NAME"], error=str(e)[-400:]))
            print(f"  FAILED {r['FILE_NAME']}: {str(e)[-200:]}", flush=True)
            continue
        finally:
            for p in (edr, cub, cal):
                p.unlink(missing_ok=True)
        cols["frame"].append(np.full(rr.size, k))
        cols["row"].append(rr.ravel())
        cols["col"].append(cc.ravel())
        cols["n"].append(n.ravel())
        cols["iof"].append(mean.ravel())
        if k % 10 == 0:
            print(f"  {k + 1}/{len(frames)} {r['FILE_NAME']} I/F {np.nanmedian(mean):.4f}, {time.time() - t0:.0f} s",
                  flush=True)
    dtypes = dict(frame=np.int32, row=np.uint8, col=np.uint8, n=np.uint8, iof=np.float64)
    arrays = {k: np.concatenate(v).astype(dtypes[k]) if v else np.zeros(0, dtypes[k]) for k, v in cols.items()}
    np.savez_compressed(OUT / f"{volume}.npz", **arrays)
    (OUT / f"{volume}.json").write_text(json.dumps(dict(volume=volume, failures=failures, dn_0_or_255=dn_out),
                                                   indent=1))
    print(f"{volume}: {len(frames) - len(failures)} frames, {len(failures)} failed, {dn_out} pixels at DN 0 or 255")
    if failures and len(failures) > 0.05 * len(frames):
        sys.exit(f"{len(failures)} of {len(frames)} frames failed")


if __name__ == "__main__":
    main(sys.argv[1])
