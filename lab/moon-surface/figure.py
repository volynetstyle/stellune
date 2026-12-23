"""out/epic.png: python -I lab/moon-surface/figure.py <repository>"""
import sys
from pathlib import Path
import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.colors import LinearSegmentedColormap
root = Path(sys.argv[1]); sys.path.insert(0, str(root / "lab/moon-surface"))
import epic as E
m = np.load(root / "lab/moon-surface/out/epic_maps.npz")
cmap = LinearSegmentedColormap.from_list("d", ["#1d5fa8", "#8db7e0", "#efefed", "#eaa27c", "#b5441c"]); cmap.set_bad("#ffffff")
s = "20200309160350"
z = dict(np.load(root / f"lab/moon-surface/data/epic_small/{s}.npz")); surf = E.Surface()
b = E.read_band(z, 551, surf)
g = np.linspace(-1, 1, 360); x, y = np.meshgrid(g, -g)
img = z["image551"].astype(float)
from scipy import ndimage
seen = ndimage.map_coordinates(img, E.to_image(x, y, b["radius"], b["where"]), order=1); seen[x*x+y*y > 1] = np.nan
fig, ax = plt.subplots(1, 5, figsize=(15, 3.9), constrained_layout=True)
ax[0].imshow(seen, cmap="gray", vmin=0, vmax=np.nanpercentile(seen, 99.7), extent=[-1, 1, -1, 1]); ax[0].set_title("EPIC, 551 nm, 2020-03-09")
names = dict(M0="M0  moon.jpg", M1="M1  new map, old law", M2="M2  new map, one law", M3="M3  maria and highlands")
for a, (law, name) in zip(ax[1:], names.items()):
    grid = {}
    for f in E.FILES:
        for i, v in zip(m[f"{f}_ids"], m[f"{f}_{law}"]): grid.setdefault(i, []).append(v)
    pic = np.full((40, 40), np.nan)
    for i, v in grid.items():
        if len(v) >= 6: pic[i % 40, i // 40] = np.median(v)
    im = a.imshow(pic, origin="lower", cmap=cmap, vmin=-0.3, vmax=0.3, extent=[-20 * E.sp.PATCH, 20 * E.sp.PATCH] * 2)
    a.set_title(name); a.set_xlim(-1, 1); a.set_ylim(-1, 1)
for a in ax: a.set_xticks([]); a.set_yticks([]); [q.set_visible(False) for q in a.spines.values()]
fig.colorbar(im, ax=ax, shrink=0.8, label="model − EPIC, mag (blue: model brighter)")
fig.savefig(root / "lab/moon-surface/out/epic.png", dpi=90, facecolor="white")
