// Repairs the converted kart model: the DAE -> GLB conversion wrote every multi-material mesh as N primitives that each
// reference ALL of the mesh's triangles (no index lists), so parts were drawn several times over with different materials.
// This reads the per-material polygon lists from the source DAE and gives each GLB primitive an index range covering only
// its own triangles (ColladaLoader lays the triangles out in polylist order, fan-triangulating polygons).
// usage: node tools/fix-glb-groups.js <source.dae> <in.glb> <out.glb>
const fs = require('fs');
const [daeFile, inFile, outFile] = process.argv.slice(2);
const dae = fs.readFileSync(daeFile, 'utf8');

// geometry id -> [{triangles, symbol}] in document order
const geoms = {};
for (const g of dae.matchAll(/<geometry id="([^"]+)"[^>]*>([\s\S]*?)<\/geometry>/g)) {
  const prims = [];
  for (const p of g[2].matchAll(/<(polylist|triangles|polygons)\s([^>]*)>([\s\S]*?)<\/\1>/g)) {
    const count = +/count="(\d+)"/.exec(p[2])[1], symbol = (/material="([^"]+)"/.exec(p[2]) || [])[1];
    let tris = count;
    if (p[1] === 'polylist') { const vc = /<vcount>([^<]*)<\/vcount>/.exec(p[3]); if (vc) tris = vc[1].trim().split(/\s+/).reduce((a, v) => a + Math.max(0, +v - 2), 0); }
    if (p[1] === 'polygons') tris = [...p[3].matchAll(/<p>([^<]*)<\/p>/g)].length; // not expected in this file
    prims.push({ tris, symbol });
  }
  geoms[g[1]] = prims;
}
// node name -> geometry id (+ material symbol -> material name)
const matName = {}; for (const m of dae.matchAll(/<material id="([^"]+)" name="([^"]+)"/g)) matName[m[1]] = m[2];
const nodeGeo = {};
for (const n of dae.matchAll(/<node [^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/node>/g)) {
  const ig = /<instance_geometry url="#([^"]+)"[^>]*>([\s\S]*?)<\/instance_geometry>/.exec(n[2]); if (!ig) continue;
  const bind = {}; for (const im of ig[2].matchAll(/<instance_material symbol="([^"]+)" target="#([^"]+)"/g)) bind[im[1]] = matName[im[2]] || im[2];
  (nodeGeo[n[1]] = nodeGeo[n[1]] || []).push({ geo: ig[1], bind });
}

const b = fs.readFileSync(inFile), jlen = b.readUInt32LE(12), J = JSON.parse(b.slice(20, 20 + jlen).toString());
let bin = b.slice(20 + jlen + 8, 20 + jlen + 8 + b.readUInt32LE(20 + jlen));
const extra = []; let binLen = bin.length;
const addIndices = (start, count) => {
  while (binLen % 4) { extra.push(Buffer.alloc(1)); binLen++; }
  const arr = new Uint32Array(count); for (let i = 0; i < count; i++) arr[i] = start + i;
  const buf = Buffer.from(arr.buffer); J.bufferViews.push({ buffer: 0, byteOffset: binLen, byteLength: buf.length, target: 34963 });
  extra.push(buf); binLen += buf.length;
  J.accessors.push({ bufferView: J.bufferViews.length - 1, componentType: 5125, count, type: 'SCALAR', min: [start], max: [start + count - 1] });
  return J.accessors.length - 1;
};
let fixed = 0, skipped = [];
J.meshes.forEach((mesh, mi) => {
  const P = mesh.primitives; if (P.length < 2 || !P.every(p => p.indices == null)) return;
  if (new Set(P.map(p => p.attributes.POSITION)).size !== 1) return;
  const vcount = J.accessors[P[0].attributes.POSITION].count;
  const names = J.nodes.filter(n => n.mesh === mi).map(n => n.name);
  const want = P.map(p => J.materials[p.material].name);
  let match = null;
  for (const nm of names) for (const cand of nodeGeo[nm] || []) {
    const prims = geoms[cand.geo]; if (!prims || prims.length !== P.length) continue;
    const tot = prims.reduce((a, q) => a + q.tris * 3, 0), seq = prims.map(q => cand.bind[q.symbol]);
    if (tot === vcount && seq.every((s, i) => s === want[i])) { match = prims; break; }
  }
  if (!match) { skipped.push(names.join(',') + ' (' + want.join('/') + ') verts ' + vcount + ' dae ' + (nodeGeo[names[0]] || []).map(c => (geoms[c.geo] || []).map(q => c.bind[q.symbol] + ':' + q.tris).join('/')).join(';')); return; }
  let start = 0; P.forEach((p, i) => { const c = match[i].tris * 3; p.indices = addIndices(start, c); start += c; });
  fixed++;
});
const newBin = Buffer.concat([bin, ...extra]); const pad = (4 - (newBin.length % 4)) % 4; const binOut = Buffer.concat([newBin, Buffer.alloc(pad)]);
J.buffers[0].byteLength = binOut.length;
let js = Buffer.from(JSON.stringify(J)); js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
const head = Buffer.alloc(12); head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + binOut.length, 8);
const ch = (len, type) => { const h = Buffer.alloc(8); h.writeUInt32LE(len, 0); h.write(type, 4); return h; };
fs.writeFileSync(outFile, Buffer.concat([head, ch(js.length, 'JSON'), js, ch(binOut.length, 'BIN\0'), binOut]));
console.log('fixed meshes', fixed, skipped.length ? '\nUNMATCHED:\n' + skipped.join('\n') : 'all matched', '\nsize', binOut.length);
