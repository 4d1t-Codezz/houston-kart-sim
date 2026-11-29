"""Undo the top-left stretch and remove the hairpin runoff, keeping the widened paperclip straights.
Run from the repo root:
  uv run --python 3.12 --with pillow --with numpy --with scipy --with scikit-image python tools/fix_topleft.py
"""
import base64, io, json
import numpy as np
from PIL import Image
from scipy import ndimage as nd
from skimage import measure

F = json.load(open('src/floor.json')); T = json.load(open('src/track.json'))
x0, z0, res, W, H = F['x0'], F['z0'], F['res'], F['w'], F['h']
rgb = np.array(Image.open(io.BytesIO(base64.b64decode(F['png']))).convert('RGB'))
B, G = rgb[..., 2].astype(int), rgb[..., 1]
road = B > 60; run = (B > 127) & (B < 220); pit = (B > 60) & (B <= 127); blue = G > 127
road &= ~run  # drop the paved runoff

S = 0.21; D = np.array([1, S]) / np.hypot(1, S); NR = np.array([S, -1]) / np.hypot(1, S); P0 = np.array([0.0, 31.9])
KO = np.array([0, 5.6, 7.4, 12.4, 13.8, 18.4]); KL = np.array([0, 7.6, 9.4, 16.4, 17.8, 25.2]); KU = KO * KL[-1] / KO[-1]
def uw(x, z): dx, dz = x - P0[0], z - P0[1]; return dx * D[0] + dz * D[1], dx * NR[0] + dz * NR[1]
def blend(u): return np.clip((u + 24) / 9, 0, 1)
def pmap(w, b, src, dst):
    out = w.copy(); S_ = [src(b, i) for i in range(len(KO))]; D_ = [dst(b, i) for i in range(len(KO))]
    for i in range(len(KO) - 1):
        m = (w >= S_[i]) & (w < S_[i + 1]); t = (w - S_[i]) / (S_[i + 1] - S_[i]); out = np.where(m, D_[i] + t * (D_[i + 1] - D_[i]), out)
    return np.where(w >= S_[-1], w + (D_[-1] - S_[-1]), out)
orig = lambda b, i: KO[i] + 0 * b
cur = lambda b, i: b * KL[i] + (1 - b) * KU[i]   # current map: uniform stretch left of the paperclip
new = lambda b, i: b * KL[i] + (1 - b) * KO[i]   # paperclip widening only; left side left as traced
def warp(x, z, src, dst):
    u, w = uw(x, z); w2 = pmap(w, blend(u), src, dst); d = w2 - w; return x + d * NR[0], z + d * NR[1]

Xg, Zg = np.meshgrid(x0 + (np.arange(W) + .5) * res, z0 + (np.arange(H) + .5) * res)
ox, oz = warp(Xg, Zg, new, orig); cx, cz = warp(ox, oz, orig, cur)
ci = np.clip(np.round((cx - x0) / res - .5).astype(int), 0, W - 1); cj = np.clip(np.round((cz - z0) / res - .5).astype(int), 0, H - 1)
R = road[cj, ci]; P = pit[cj, ci]; Bl = blue[cj, ci]
def clean(M):
    M = nd.gaussian_filter(M.astype(float), 4) > .5; M = nd.binary_opening(M, iterations=2)
    lab, n = nd.label(M); return lab == (np.argmax(nd.sum(np.ones_like(lab), lab, range(1, n + 1))) + 1)
R = clean(R); RT = clean(R & ~nd.binary_dilation(P & R, iterations=2))
def sdf(M): return nd.gaussian_filter((nd.distance_transform_edt(M) - nd.distance_transform_edt(~M)) * res, 1.5)
s_full, s_track = sdf(R), sdf(RT)
enc = lambda s: np.clip(np.round(s * 100) + 128, 0, 255).astype(np.uint8)
PITM = R & ~nd.binary_dilation(RT, iterations=1)
Bl &= nd.binary_dilation(R, iterations=60)
rgb2 = np.stack([enc(s_full), (Bl * 255).astype(np.uint8), np.where(PITM, 100, R * 255).astype(np.uint8)], -1)
b1 = io.BytesIO(); Image.fromarray(rgb2).save(b1, 'PNG', optimize=True)
e2 = enc(s_track); b2 = io.BytesIO(); Image.fromarray(np.stack([e2, e2, e2], -1)).save(b2, 'PNG', optimize=True)
walls = []
for c in measure.find_contours(s_full, 0.0):
    c = measure.approximate_polygon(c, 0.6)
    if len(c) < 3 or np.linalg.norm(np.diff(c, axis=0), axis=1).sum() * res < 2: continue
    walls.append([v for (r_, c_) in c for v in (round(float(x0 + (c_ + .5) * res), 2), round(float(z0 + (r_ + .5) * res), 2))])
F.update(png=base64.b64encode(b1.getvalue()).decode(), png2=base64.b64encode(b2.getvalue()).decode(), walls=walls)
json.dump(F, open('src/floor.json', 'w'), separators=(',', ':'))
ax, az = np.array(T['x']), np.array(T['z'])
tx, tz = warp(*warp(ax, az, cur, orig), orig, new)
T['x'] = [round(float(v), 3) for v in tx]; T['z'] = [round(float(v), 3) for v in tz]
json.dump(T, open('src/track.json', 'w'), separators=(',', ':'))
print('walls', len(walls), 'png KB', len(b1.getvalue()) // 1024, 'max centreline shift m', round(float(np.max(np.hypot(tx - ax, tz - az))), 2))
