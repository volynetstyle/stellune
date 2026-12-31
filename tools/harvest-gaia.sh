#!/bin/bash
# The whole of Gaia DR4 (ESA/Gaia/DPAC, CC BY-NC 3.0 IGO) from the Parquet files on ESA's CDN, only the columns that are needed:
#
#   bash tools/harvest-gaia.sh light|spectra SHARD OF [directory]        into <directory>/<name>-SHARD.parquet, .tmp/dr4 by default
#
#   light    light-N.parquet: for every HEALPix cell of level 10 (3.4′) and band of G from 11.5 on, how many sources, their light in V
#            (stars of V = 10) and that times its colour temperature in mireds; stars-N.parquet: every source with G < 15
#   spectra  spectra-N.parquet: V and B by the source's own spectrum (synthetic_photometry_gspc) to V 16.5
#
# `light` goes over all 2,000,033,276 sources: in 16 parts on as many machines of GitHub it took each under three minutes. Needs DuckDB
# 2.0 ($DUCKDB, or duckdb in the path).
# tools/build-sky.mts and tools/build-milkyway.mts read the directory.
set -euo pipefail
what=$1 shard=$2 of=$3 out=${4:-.tmp/dr4}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$out"
C=https://cdn.gea.esac.esa.int/Gaia/gdr4
case $what in
  light) P=GaiaSource ;;
  spectra) P=Photometry/SyntheticPhotometryGspc ;;
  *) echo "light or spectra, not $what" >&2; exit 1 ;;
esac
curl -sSL --fail --retry 5 -A curl $C/$P/_data_file_sizes.txt | sed "s#^\./#$C/$P/#; s/[[:space:]].*//" > "$work/all.txt"
awk -v n="$shard" -v of="$of" 'NR % of == n - 1' "$work/all.txt" > "$work/urls.txt"
wc -l "$work/all.txt" "$work/urls.txt"
if [ "$what" = spectra ]; then
cat > "$work/q.sql" <<SQL
SET threads=32; SET preserve_insertion_order=false; SET http_retries=10;
SET VARIABLE l = (SELECT list(url) FROM read_csv('$work/urls.txt', header=false, columns={'url':'VARCHAR'}));
COPY (SELECT source_id, v_jkc_mag AS v, CASE WHEN b_jkc_flag THEN b_jkc_mag END AS b FROM read_parquet(getvariable('l')) WHERE v_jkc_mag < 16.5 AND v_jkc_flag) TO '$out/spectra-$shard.parquet' (COMPRESSION zstd);
SELECT count(*), count(b) FROM '$out/spectra-$shard.parquet';
SQL
else
cat > "$work/q.sql" <<SQL
SET threads=32; SET preserve_insertion_order=false; SET http_retries=10;
SET VARIABLE l = (SELECT list(url) FROM read_csv('$work/urls.txt', header=false, columns={'url':'VARCHAR'}));
-- V − G and B − V at BP−RP = −0.45, −0.35 …: medians of 886,667 stars by their spectra (lab, 30 December 2026); B − V below 0.45 is of
-- HYG's stars; beyond 2.8 Riello et al. (2021) with the offset found there, and the last slope of B − V to 2.5.
CREATE MACRO beyond(c) AS 0.02704 - 0.01424*c + 0.2156*c*c - 0.01426*c*c*c - 0.035;
SET VARIABLE vg = list_concat([0.023,0.0188,0.0158,0.0144,0.0137,0.013,0.0153,0.0245,0.0377,0.0558,0.0791,0.1078,0.1331,0.1573,0.1853,0.2183,0.2565,0.2974,0.3411,0.3888,0.4409,0.4965,0.5558,0.6173,0.6824,0.7495,0.8187,0.8908,0.9663,1.0437,1.1234,1.2038,1.2865], [beyond(2.85 + i/10.0) for i in range(0, 23)]);
SET VARIABLE bv = list_concat([-0.22,-0.18,-0.13,-0.08,-0.03,0.03,0.10,0.178,0.262,0.3477,0.3904,0.4696,0.5499,0.6338,0.7208,0.808,0.899,0.9941,1.0853,1.175,1.2661,1.3498,1.4325,1.5193,1.6027,1.6849,1.765,1.8448,1.928,2.0063,2.0786,2.1515,2.2156], [least(2.5, 2.2886 + 0.07*i) for i in range(0, 23)]);
CREATE MACRO place(c) AS least(53.999, greatest(0, (coalesce(c, 1.3) + 0.45) * 10));
CREATE MACRO between_two(l, x) AS l[floor(x)::INT + 1] * (1 - (x - floor(x))) + l[floor(x)::INT + 2] * (x - floor(x));
CREATE MACRO mired(b) AS 1e6 / (4600 * (1 / (0.92*b + 1.7) + 1 / (0.92*b + 0.62)));
COPY (
  SELECT cell, band, count(*)::INT AS n, sum(light)::FLOAT AS v, sum(light * m)::FLOAT AS vm, sum(bare)::INT AS bare FROM (
    SELECT (source_id >> 39)::INT AS cell, CASE WHEN g < 16 THEN floor((g - 11.5) * 2) WHEN g < 18 THEN 9 WHEN g < 20 THEN 10 ELSE 11 END::TINYINT AS band,
      pow(10, -0.4 * (g + between_two(getvariable('vg'), place(c)) - 10)) AS light, mired(between_two(getvariable('bv'), place(c))) AS m, (c IS NULL)::INT AS bare
    FROM (SELECT source_id, phot_g_mean_mag::DOUBLE AS g, bp_rp::DOUBLE AS c FROM read_parquet(getvariable('l')) WHERE phot_g_mean_mag >= 11.5))
  GROUP BY 1, 2 ORDER BY 1, 2) TO '$out/light-$shard.parquet' (COMPRESSION zstd);
SELECT band, sum(n) n, round(sum(v) / 41252.96, 4) AS s10, round(sum(vm) / sum(v), 1) AS mired, sum(bare) AS bare FROM '$out/light-$shard.parquet' GROUP BY 1 ORDER BY 1;
COPY (SELECT source_id, ra, dec, pmra, pmdec, parallax, phot_g_mean_mag AS g, bp_rp AS c, radial_velocity AS rv FROM read_parquet(getvariable('l')) WHERE phot_g_mean_mag < 15 ORDER BY source_id) TO '$out/stars-$shard.parquet' (COMPRESSION zstd);
SELECT count(*), count(c), count(pmra), sum((g < 11.5)::INT) FROM '$out/stars-$shard.parquet';
SQL
fi
"${DUCKDB:-duckdb}" -bail -csv < "$work/q.sql"
ls -l "$out"
