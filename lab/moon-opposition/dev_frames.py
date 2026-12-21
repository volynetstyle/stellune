"""Pick pipeline-development frames outside M3's witness set: one filter-A and one filter-B UVVIS frame of the Moon
with centre phase 20–40° from a volume's index. Prints "url name" lines."""
import re
import sys
import urllib.request

base, volume = sys.argv[1], sys.argv[2]


def get(url):
    with urllib.request.urlopen(url, timeout=300) as r:
        return r.read().decode("latin-1")


label = get(f"{base}/{volume}/index/imgindx.lbl")
cols = {}
for block in re.findall(r"OBJECT\s*=\s*COLUMN(.*?)END_OBJECT\s*=\s*COLUMN", label, re.S):
    name = re.search(r"\bNAME\s*=\s*(\w+)", block).group(1)
    cols[name] = (int(re.search(r"\bSTART_BYTE\s*=\s*(\d+)", block).group(1)),
                  int(re.search(r"\bBYTES\s*=\s*(\d+)", block).group(1)))


def field(line, name):
    s, n = cols[name]
    return line[s - 1: s - 1 + n].strip().strip('"').strip()


seen = set()
for line in get(f"{base}/{volume}/index/imgindx.tab").splitlines():
    if len(line) < 800 or field(line, "INSTRUMENT_ID") != "UVVIS" or field(line, "TARGET_NAME") != "MOON":
        continue
    f = field(line, "FILTER_NAME")
    try:
        phase = float(field(line, "PHASE_ANGLE"))
    except ValueError:
        continue
    if f in ("A", "B") and f not in seen and 20.0 <= phase <= 40.0:
        seen.add(f)
        path = (field(line, "PATH_NAME") + field(line, "FILE_NAME")).lower()
        print(f"{base}/{volume}/{path} {field(line, 'FILE_NAME').lower()}")
    if len(seen) == 2:
        break
