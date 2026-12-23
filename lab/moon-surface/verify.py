"""The finished file with the compact law, on the same EPIC images (BUILD.md): out/verify.json."""
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import epic as E  # noqa: E402
import law as L  # noqa: E402


class Finished(E.Surface):
    """M2 replaced by what the renderer will have: moon.webp and the 32 × 17 table of one formula."""

    def __init__(self):
        super().__init__()
        m, l = (json.loads((HERE / "out" / f).read_text(encoding="utf-8")) for f in ("moon.json", "law.json"))
        code = np.asarray(Image.open(HERE / "out/moon.webp").convert("RGB"))[..., 0] / 255.0
        # Over an image's pixel, as a mip level of the texture would be.
        self.map = ndimage.uniform_filter(m["low"] * m["ratio"] ** code, 3, mode=("nearest", "wrap"))
        self.law, self.size = l["parameters"], l["chosen"]

    def predict(self, lat, lon, mu0, mu, cos_g):
        out = super().predict(lat, lon, mu0, mu, cos_g)
        g = float(np.arccos(np.clip(cos_g, -1, 1)))
        # Photometric coordinates from the two cosines alone.
        lon_e = np.arctan2(mu0 / np.maximum(mu, 1e-9) - np.cos(g), np.sin(g))  # tan λ = (μ0/μ − cos g)/sin g
        cos_b = np.clip(mu / np.maximum(np.cos(lon_e), 1e-9), 0, 1)
        F = L.read(L.table(self.law, g, *self.size), (lon_e + np.pi / 2 - g) / (np.pi - g), np.arccos(cos_b) / (np.pi / 2))
        at = [(90 - lat) * 1024 / 180 - 0.5, (lon + 180) * 2048 / 360 - 0.5]
        Y = ndimage.map_coordinates(self.map, at, order=1, mode="grid-wrap")
        out["M2"] = np.where(np.isfinite(out["M2"]), Y * F * mu0 / (mu0 + mu), np.nan)
        return out


def main():
    surface = Finished()
    data = {s: dict(np.load(E.INPUTS / f"{s}.npz")) for s in E.FILES}
    with ThreadPoolExecutor(4) as pool:
        rows = list(pool.map(E.one_date, [(s, data[s], surface, "M1") for s in E.FILES]))
    v = E.judge(rows)
    before = json.loads((HERE / "out/epic.json").read_text(encoding="utf-8"))["verdict"]["table"]["M2"]
    now = v["table"]["M2"]
    print("the finished file: rms", round(now["rms"], 4), "p95", round(now["p95"], 4), "worst", now["worst"], "| M2 on 0.5° grids:", round(before["rms"], 4), round(before["p95"], 4))
    ok = now["passes"] and abs(now["rms"] - before["rms"]) <= 0.005
    print("gate", "passed" if ok else "FAILED")
    (HERE / "out/verify.json").write_text(json.dumps(dict(finished=now, on_grids=before, passed=bool(ok),
                                                          dates=[dict(date=r["date"], **r["laws"]["M2"]) for r in rows]), indent=1) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
