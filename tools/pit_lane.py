"""Rebuild the pit lane like the real track: the lane leaves the straight before the 3rd-last turn (the right-hand hairpin),
runs round the outside of it and down the east side, and opens into a wide box area beside the last turn, just before the
start/finish line (two staggered columns of grid boxes), rejoining the track after the line.
Run from the repo root:
  uv run --python 3.12 --with pillow --with numpy --with scipy --with scikit-image python tools/pit_lane.py
"""
import base64, io, json
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd
from skimage import measure

F = json.load(open('src/floor.json'))
x0, z0, res, W, H = F['x0'], F['z0'], F['res'], F['w'], F['h']
rgb = np.array(Image.open(io.BytesIO(base64.b64decode(F['png']))).convert('RGB'))
B, G = rgb[..., 2].astype(int), rgb[..., 1]
track = np.array(Image.open('tools/track_base.png').convert('L')) > 127   # the racing surface as traced (v1.3.0), before any pit work
blue = G > 127

# pit lane centreline (x, z): entry on the straight before the hairpin, round its outside, down the east side, box area, exit
PITL = [[14.5, 11.6], [20.5, 8.4], [27.5, 7.4], [34.0, 8.6], [38.8, 12.6], [41.0, 18.5], [41.6, 26.0], [41.2, 33.0],
        [39.6, 39.0], [38.6, 44.0], [38.4, 50.0], [38.2, 56.5], [36.4, 60.0], [31.5, 62.4], [25.0, 62.6]]
BOXZONE = [[35.4, 38.6], [40.6, 38.6], [40.5, 59.8], [39.0, 61.4], [35.2, 60.6]]          # where the boxes are painted (pit-limited)
MOUTHS = [[14.5, 11.6, 9.0], [25.0, 62.6, 6.5]]   # entry and exit: the only places the pit lane meets the track (x, z, radius)
SEP = 1.2                                          # everywhere else a barrier strip at least this wide keeps pit and track apart
COUNTER = [[38.0, 42.0], [38.0, 57.3]]   # the marshals' release counter between the two box queues (0.6 m wide, solid)

def to_px(pts):
    return [((x - x0) / res, (z - z0) / res) for x, z in pts]

def poly_mask(pts):
    im = Image.new('L', (W, H), 0); ImageDraw.Draw(im).polygon(to_px(pts), fill=1); return np.array(im, bool)

def lane_mask(pts, half):
    im = Image.new('L', (W, H), 0); d = ImageDraw.Draw(im); P = to_px(pts); r = half / res
    d.line(P, fill=1, width=int(2 * r)); [d.ellipse([x - r, y - r, x + r, y + r], fill=1) for x, y in P]
    return np.array(im, bool)

pit = lane_mask(PITL, 1.85) | poly_mask(BOXZONE)
near = nd.distance_transform_edt(~track) * res < SEP
mouth = np.zeros_like(track)
for mx, mz, r in MOUTHS:
    yy, xx = np.ogrid[:H, :W]; mouth |= ((xx - (mx - x0) / res) ** 2 + (yy - (mz - z0) / res) ** 2) < (r / res) ** 2
pit &= ~(near & ~mouth)
road = track | pit
def clean(M):
    M = nd.gaussian_filter(M.astype(float), 3) > .5; M = nd.binary_opening(M, iterations=2)
    lab, n = nd.label(M); return lab == (np.argmax(nd.sum(np.ones_like(lab), lab, range(1, n + 1))) + 1)
road = clean(road)
pit &= road & ~track                 # the limiter never covers the racing surface
counter = lane_mask(COUNTER, 0.3)
for bx, bz in [[38.0, 41.55], [38.0, 57.75]]:          # yellow bollards at both ends of the counter
    im = Image.new('L', (W, H), 0); cx_, cz_ = to_px([[bx, bz]])[0]; rr = .1 / res
    ImageDraw.Draw(im).ellipse([cx_ - rr, cz_ - rr, cx_ + rr, cz_ + rr], fill=1); counter |= np.array(im, bool)
def sdf(M): return nd.gaussian_filter((nd.distance_transform_edt(M) - nd.distance_transform_edt(~M)) * res, 1.5)
s_walls = sdf(road)                  # barrier lines: the counter is drawn as its own prop, not as barrier blocks
s_full, s_track = sdf(road & ~counter), sdf(track)
enc = lambda s: np.clip(np.round(s * 100) + 128, 0, 255).astype(np.uint8)
blue &= nd.binary_dilation(road, iterations=60)
Bch = np.where(counter, 0, np.where(pit, 100, road * 255)).astype(np.uint8)
b1 = io.BytesIO(); Image.fromarray(np.stack([enc(s_full), (blue * 255).astype(np.uint8), Bch], -1)).save(b1, 'PNG', optimize=True)
e2 = enc(s_track); b2 = io.BytesIO(); Image.fromarray(np.stack([e2, e2, e2], -1)).save(b2, 'PNG', optimize=True)
walls = []
for c in measure.find_contours(s_walls, 0.0):
    c = measure.approximate_polygon(c, 0.6)
    if len(c) < 3 or np.linalg.norm(np.diff(c, axis=0), axis=1).sum() * res < 2: continue
    walls.append([v for (r_, c_) in c for v in (round(float(x0 + (c_ + .5) * res), 2), round(float(z0 + (r_ + .5) * res), 2))])
F.update(png=base64.b64encode(b1.getvalue()).decode(), png2=base64.b64encode(b2.getvalue()).decode(), walls=walls, pitl=PITL)
json.dump(F, open('src/floor.json', 'w'), separators=(',', ':'))
print('walls', len(walls), 'pit px', int(pit.sum()), 'png KB', len(b1.getvalue()) // 1024)
