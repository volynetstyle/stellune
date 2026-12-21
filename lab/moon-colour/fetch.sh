#!/bin/sh
# Downloads the lab's inputs into lab/moon-colour/data (git-ignored). Light: about 60 MB, a few minutes.
# Fetched for the first time on 2026-12-21; sources.sha256 lists what was used then (AERONET reprocesses its
# archive, so a later fetch may differ in the last digits).
set -e
cd "$(dirname "$0")"
mkdir -p data/aeronet data/no2
API="https://aeronet.gsfc.nasa.gov/cgi-bin/print_web_data_v3"
SITES="Kyiv GSFC Beijing-CAMS Izana Mauna_Loa Tamanrasset_INM"
for s in $SITES; do
  # Level 2.0 daily means (cloud-screened, calibrated): AOD per wavelength, Ångström exponents, precipitable water.
  curl -sf -m 300 -o "data/aeronet/${s}_daily.txt" \
    "$API?site=$s&year=2012&month=1&day=1&year2=2025&month2=12&day2=31&AOD20=1&AVG=20&if_no_html=1"
  # Ten days of all points in each month of 2019: AERONET's OMI-based ozone and NO2 columns
  # (2019 monthly representative columns, not a multi-year climatology).
  for m in 1 2 3 4 5 6 7 8 9 10 11 12; do
    curl -sf -m 60 -o "data/aeronet/${s}_pts_$m.txt" \
      "$API?site=$s&year=2019&month=$m&day=10&year2=2019&month2=$m&day2=20&AOD15=1&AVG=10&if_no_html=1"
  done
done
# NO2 absorption cross section, Vandaele et al. (1996), 294 K, 370–714 nm, MPI-Mainz UV/VIS Spectral Atlas.
curl -sf -m 120 -o data/no2/NO2_Vandaele1996_294K.txt \
  "https://www.uv-vis-spectral-atlas-mainz.org/uvvis_data/cross_sections/Nitrogen%20oxides/NO2_Vandaele(1996)_294K_370-714nm.txt"
