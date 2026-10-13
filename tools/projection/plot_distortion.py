"""Plot the TypeScript report with Matplotlib; all matrices come from the actual CPU family."""
import argparse
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.colors import TwoSlopeNorm
import numpy as np


def array(frame, name):
    return np.array([np.nan if v is None else v for v in frame["fields"][name]], dtype=float).reshape(
        frame["grid"]["height"], frame["grid"]["width"])


def save(fig, output, name):
    fig.savefig(output / f"{name}.png", dpi=180, bbox_inches="tight")
    fig.savefig(output / f"{name}.pdf", bbox_inches="tight")
    fig.savefig(output / f"{name}.svg", bbox_inches="tight")
    plt.close(fig)


def differences(frames, output, mode):
    titles = [r"Change in $\sigma_{min}$ (%)", r"Change in $\sigma_{max}$ (%)",
              r"Synthesized $K=\sigma_{max}/\sigma_{min}$", "Change in area (%)"]
    fields = ["minChangePct", "maxChangePct", "synthK", "areaChangePct"]
    fig, axes = plt.subplots(3, 4, figsize=(15.6, 9.6), layout="constrained")
    is_circle = mode == "circular-fov"
    for col, field in enumerate(fields):
        all_values = np.concatenate([array(f, field).ravel() for f in frames])
        if field == "synthK":
            norm = matplotlib.colors.Normalize(vmin=1, vmax=1.35)
            cmap = "viridis"
        else:
            limit = float(np.nanmax(np.abs(all_values)))
            norm = TwoSlopeNorm(vmin=-limit, vcenter=0, vmax=limit)
            cmap = "RdBu_r"
        for row, frame in enumerate(frames):
            ax = axes[row, col]
            plot = ax.imshow(array(frame, field), extent=[-1, 1, -1, 1], origin="upper",
                             cmap=cmap, norm=norm, interpolation="nearest", aspect=1 if is_circle else 2/3)
            if row == 0:
                ax.set_title(titles[col], fontsize=11)
            if col == 0:
                ax.set_ylabel(f"FOV {frame['fovDegrees']}°\nNormalized image Y")
            ax.set_xlabel("Normalized stereo image X")
            ax.set_xticks([-1, 0, 1])
            ax.set_yticks([-1, 0, 1])
            ax.plot(0, 0, "+", color="black", markersize=5)
        fig.colorbar(plot, ax=axes[:, col].tolist(), shrink=0.9)
    title = "Equal vertical FOV · 1200 × 800 viewport" if not is_circle else "Equal circular FOV · identical spherical cap and screen radius"
    fig.suptitle(f"Stereographic → synthesized: {title}\nSame spherical ray within each pair; fixed a=1/8, epsilon=1/128", fontsize=14)
    fig.text(0.5, -0.01, "Rows use the same normalized screen grid, not the same absolute rays across FOVs. Positive = enlargement. K(stereo) = 1.",
             ha="center", fontsize=9)
    save(fig, output, f"{mode}-differences")


def scales(frames, output, mode):
    fields = ["stereoMin", "synthMin", "stereoMax", "synthMax"]
    titles = [r"Stereo $\sigma_{min}$", r"Synthesized $\sigma_{min}$",
              r"Stereo $\sigma_{max}$", r"Synthesized $\sigma_{max}$"]
    high = max(float(np.nanmax(array(f, field))) for f in frames for field in fields)
    low = min(float(np.nanmin(array(f, field))) for f in frames for field in fields)
    fig, axes = plt.subplots(3, 4, figsize=(14.8, 9.5), layout="constrained")
    for row, f in enumerate(frames):
        for col, field in enumerate(fields):
            ax = axes[row, col]
            plot = ax.imshow(array(f, field), extent=[-1, 1, -1, 1], origin="upper", cmap="magma",
                             vmin=low, vmax=high, interpolation="nearest", aspect=1 if mode == "circular-fov" else 2/3)
            if row == 0:
                ax.set_title(titles[col])
            if col == 0:
                ax.set_ylabel(f"FOV {f['fovDegrees']}°")
            ax.set_xticks([-1, 0, 1])
            ax.set_yticks([-1, 0, 1])
    fig.colorbar(plot, ax=axes.ravel().tolist(), label="Pixels per radian", shrink=0.85)
    fig.suptitle(f"Local spherical scales · {mode}\nOrthonormal tangent basis; common directions plotted in stereo screen coordinates", fontsize=14)
    save(fig, output, f"{mode}-scales")


def profiles(frames, output):
    fig, axes = plt.subplots(1, 3, figsize=(13.5, 4.5), layout="constrained")
    colors = ["#2a6fbb", "#d28a18", "#8c3b9f"]
    for f, color in zip(frames, colors):
        row = f["grid"]["height"] // 2
        x = np.linspace(-1, 1, f["grid"]["width"])
        for ax, field in zip(axes, ["minChangePct", "maxChangePct", "synthK"]):
            ax.plot(x, array(f, field)[row], label=f"{f['fovDegrees']}°", color=color,
                    linestyle={120: "-", 150: "--", 170: ":"}[f["fovDegrees"]], linewidth=2)
            ax.set_xlabel("Normalized stereo image X, image Y = 0")
            ax.grid(alpha=0.25)
    axes[0].set_ylabel(r"Change in $\sigma_{min}$ (%)")
    axes[1].set_ylabel(r"Change in $\sigma_{max}$ (%)")
    axes[2].set_ylabel("Synthesized anisotropy K")
    axes[2].legend(title="Vertical FOV")
    fig.suptitle("Fixed-family relative profiles overlap at 120°, 150° and 170°", fontsize=14)
    save(fig, output, "fov-invariance-profiles")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("report", type=Path)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    data = json.loads(args.report.read_text(encoding="utf-8"))
    output = args.out or args.report.parent
    output.mkdir(parents=True, exist_ok=True)
    plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 10})
    for mode in ["vertical-fov", "circular-fov"]:
        frames = [f for f in data["frames"] if f["mode"] == mode]
        differences(frames, output, mode)
        scales(frames, output, mode)
        if mode == "vertical-fov":
            profiles(frames, output)
    print(f"Saved five plots as PNG, PDF and SVG in {output}")


if __name__ == "__main__":
    main()
