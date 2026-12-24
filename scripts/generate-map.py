#!/usr/bin/env python3
"""
Draw the outlines for the map of health facilities (components/public/FacilityMap.tsx):
Sangamner taluka with its villages, and Ahilyanagar district with its talukas.

    python3 -m pip install shapely      # once, 2.1 or later
    git clone --depth 1 https://github.com/datameet/indian_village_boundaries
    python3 scripts/generate-map.py indian_village_boundaries/mh

It writes lib/data/talukaMap.ts, with the lines on the map's own grid and the
numbers that place a latitude and longitude on it. The boundaries are those of
the 2001 census as DataMeet publishes them, under the Open Database License
(ODbL). What this script makes from them is under the same licence.
"""

import json
import math
import sys
from pathlib import Path

import numpy
import shapely
from shapely.geometry import shape
from shapely.ops import linemerge, unary_union

ROOT = Path(__file__).resolve().parent.parent

# The district's name in the 2001 census.
DISTRICT, TALUKA = 'Ahmadnagar', 'Sangamner'

KM_PER_DEGREE = 110.6
# How much detail to keep, in kilometres: about a pixel and a half on the map.
DETAIL, DISTRICT_DETAIL = 0.24, 2.4


class Grid:
    """Where a point of the earth falls on the drawing: level at this latitude, north up."""

    def __init__(self, bounds, scale: float, left: float, top: float):
        west, south, east, north = bounds
        self.per_lat = round(KM_PER_DEGREE * scale, 3)
        self.per_lng = round(KM_PER_DEGREE * math.cos(math.radians((south + north) / 2)) * scale, 3)
        self.west = round(west - left / self.per_lng, 5)
        self.north = round(north + top / self.per_lat, 5)

    def place(self, geometry):
        return shapely.transform(geometry, lambda at: numpy.column_stack([(at[:, 0] - self.west) * self.per_lng, (self.north - at[:, 1]) * self.per_lat]))

    def literal(self) -> str:
        return f'{{ west: {self.west}, north: {self.north}, perLng: {self.per_lng}, perLat: {self.per_lat} }}'


def number(value: float) -> str:
    text = f'{value:.1f}'.removesuffix('.0')
    return '0' if text in ('-0', '0') else text.replace('0.', '.', 1) if text.startswith(('0.', '-0.')) else text


def steps(points, closed: bool) -> str:
    """One line, as short steps from point to point on a grid of tenths."""
    tenths = [(round(x * 10), round(y * 10)) for x, y in points]
    if closed:
        tenths = tenths[:-1]
    out = f'M{number(tenths[0][0] / 10)} {number(tenths[0][1] / 10)}'
    joined = False
    for (ax, ay), (bx, by) in zip(tenths, tenths[1:]):
        if (ax, ay) == (bx, by):
            continue
        dx, dy = number((bx - ax) / 10), number((by - ay) / 10)
        out += ('l' if not joined else '' if dx.startswith('-') else ' ') + dx + ('' if dy.startswith('-') else ' ') + dy
        joined = True
    return out + ('z' if closed else '')


def parts(geometry):
    return list(geometry.geoms) if hasattr(geometry, 'geoms') else [geometry]


def outline(area, smallest: float) -> str:
    """The edge of an area, without the specks where two surveys disagree."""
    return ''.join(steps(p.exterior.coords, True) for p in parts(area) if p.area > smallest)


def inside(shapes, area) -> str:
    """The lines between the shapes of an area, each drawn once."""
    lines = unary_union([s.boundary for s in shapes]).difference(area.boundary.buffer(0.05))
    merged = linemerge(lines) if lines.geom_type == 'MultiLineString' else lines
    return ''.join(steps(line.coords, False) for line in parts(merged) if line.length > 1)


def main(folder: Path) -> None:
    villages: dict[str, list] = {}
    for name in ('mh1', 'mh2'):
        for feature in json.loads((folder / f'{name}.geojson').read_text(encoding='utf-8'))['features']:
            place = feature['properties']
            if place['DISTRICT'] == DISTRICT and feature['geometry']:
                villages.setdefault(place['SUB_DIST'], []).extend(parts(shape(feature['geometry']).buffer(0)))

    # The taluka, a little over 6 pixels to a kilometre.
    grid = Grid(unary_union(villages[TALUKA]).bounds, 6.2, left=46, top=24)
    drawn = shapely.coverage_simplify([grid.place(v) for v in villages[TALUKA]], DETAIL * 6.2)
    taluka = shapely.coverage_union_all(drawn)

    # The district, small, in a frame of its own in the corner that the taluka leaves free.
    names = sorted(villages)
    whole = [max(parts(shapely.coverage_union_all(villages[name])), key=lambda p: p.area) for name in names]
    inset = Grid(unary_union(whole).bounds, 0.38, left=14, top=8)
    talukas = shapely.coverage_simplify([inset.place(t) for t in whole], DISTRICT_DETAIL * 0.38)
    district = shapely.coverage_union_all(talukas)

    source = f'''/**
 * Sangamner taluka with its villages, and Ahilyanagar district with its
 * talukas, as lines for the map of health facilities.
 *
 * Written by scripts/generate-map.py; change that, not this.
 *
 * Contains information from Indian Village Boundaries by DataMeet
 * (https://github.com/datameet/indian_village_boundaries), which is made
 * available here under the Open Database License (ODbL):
 * https://opendatacommons.org/licenses/odbl/1-0/
 */

/** Where a latitude and longitude falls: `(lng - west) * perLng` across, `(north - lat) * perLat` down. */
export interface MapGrid {{ west: number; north: number; perLng: number; perLat: number }}

/** The size of the drawing. */
export const MAP_SIZE = {{ width: {math.ceil(taluka.bounds[2]) + 20}, height: {math.ceil(taluka.bounds[3]) + 14} }};

export const TALUKA_MAP = {{
    grid: {grid.literal()} satisfies MapGrid,
    outline: '{outline(taluka, 38)}',
    villages: '{inside(drawn, taluka)}',
}};

export const DISTRICT_MAP = {{
    grid: {inset.literal()} satisfies MapGrid,
    /** How much of the drawing's top left corner it takes, with the space around it. */
    size: {{ width: {math.ceil(district.bounds[2]) + 14}, height: {math.ceil(district.bounds[3]) + 5} }},
    outline: '{outline(district, 4)}',
    talukas: '{inside(talukas, district)}',
    /** Sangamner taluka in the district. */
    here: '{outline(talukas[names.index(TALUKA)], 4)}',
}};
'''
    target = ROOT / 'lib/data/talukaMap.ts'
    target.write_text(source, encoding='utf-8')
    print(f'{target.relative_to(ROOT)}: {len(source) / 1024:.0f} KB, {len(villages[TALUKA])} village areas, {len(villages)} talukas')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(Path(sys.argv[1]))
