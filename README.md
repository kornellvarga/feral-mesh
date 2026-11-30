# feral-mesh

Repair and edit polygon meshes in JavaScript, with a bridge to three.js.

- **Repair** what generators, scanners and exporters hand you: weld split vertices, drop degenerate and doubled
  faces, remove stray triangles and flaps, mend small holes with fitted patches, fix inconsistent winding. One call,
  with a report of what changed.
- **Edit** like a modeller: extrude, bevel, insert and offset edge loops, bridge, multi-cut, merge, dissolve, poke,
  chamfer, mirror, subdivide, plus edge loop/ring and shortest-path selection.
- **Polygons, not just triangles.** Quads and n-gons stay quads and n-gons; UVs and per-face materials survive every
  operation.

Status: 0.1.0, early. MIT licence.

```powershell
npm install feral-mesh three
```

## Quick start (three.js)

```js
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { repairMesh } from "feral-mesh";
import { fromObject3D, toBufferGeometry } from "feral-mesh/three";

const gltf = await new GLTFLoader().loadAsync("model.glb");
const mesh = fromObject3D(gltf.scene); // every mesh under the scene, welded into one polygon mesh

const { mesh: fixed, report } = repairMesh(mesh);
console.log(report.before.holes, "->", report.after.holes, "holes;", report.junk.faces, "junk faces removed");

scene.add(new THREE.Mesh(toBufferGeometry(fixed), material));
```

`toBufferGeometry` returns triangle geometry with soft/hard normals and one draw group per material;
`geometry.userData.materials[i]` is the material name of group `i`.

## Editing

Every operation takes a mesh and returns a new one. Vertices and faces are addressed by index, edges by the index
`topology(mesh)` gives them.

```js
import { createCube, extrudeFaces, bevelEdges, insertEdgeLoop, topology, smoothMesh } from "feral-mesh";

let mesh = createCube();
mesh = extrudeFaces(mesh, [0], { thickness: 0.5, divisions: 2 }).mesh;

// A loop across the ring of the edge between vertices 0 and 1, a quarter of the way along.
const cut = insertEdgeLoop(mesh, topology(mesh).edgeIndex(0, 1), { fractions: [0.25] });
mesh = cut.mesh;
mesh = bevelEdges(mesh, cut.edges, { segments: 3, fraction: 0.3 })?.mesh ?? mesh; // round the new loop
mesh = smoothMesh(mesh, 2); // Catmull-Clark: 736 quads, closed
```

Operations return the new mesh plus the ids of what they made (`cut.edges` above, `faces` from extrude and bevel), so
steps chain without searching for components again.

## Repair

`repairMesh(mesh, options)` runs these steps in order; each can be switched off.

| Step | What it does | Option (default) |
|---|---|---|
| weld | merges vertices closer than a distance | `weldDistance` (a millionth of the bounding-box diagonal) or `false` |
| clean | drops laminas (coincident opposite faces), degenerate and duplicate faces, unused vertices | always |
| junk | removes stray triangles, faces hanging off crowded edges, fins on single edges; closes the cuts | `junk: true`, or `FindJunkOptions` |
| holes | mends holes with up to N edges using fitted patches (quads where they fit) | `maxHoleEdges` (16) or `false` |
| normals | makes winding consistent: closed pieces point outward, open pieces keep their majority side | `normals` (true) |
| quads | pairs triangles into quads where neighbours bend less than the given angle | `quadrangulate` (`false`) |

**Junk defaults are conservative on purpose.** To topology, a kit-bashed model's separate parts (armour plates, eyes,
teeth) look exactly like loose scraps, and fine detail can look like crumbs of junk. By default only separate pieces of
3 faces or fewer count as loose junk, and a bigger separate piece is kept whole, never taken apart. For raw generated
or scanned meshes, ask for more:

```js
repairMesh(mesh, { junk: { looseFaces: 3, looseShare: 0.02, kinds: ["loose", "hanging", "fin", "crumbs"] } });
```

Preview first with `findJunk(mesh, options)`, which returns the pieces (`{ faces, kind }`) without removing anything,
and `inspectMesh(mesh)`, which counts vertices, faces, pieces, holes, open and crowded edges, degenerate and duplicate
faces.

The single steps are exported too: `mergeByDistance`, `cleanupMesh`, `dedupeFaces`, `findJunk`, `trimFaces`,
`smallHoles`, `mendLoops`, `holeLoops`, `conformNormals`, `quadrangulateFaces`, `fixTJunctions`, `mergeCoplanar`.

## Files and other entry points

- `parseObj(text)` / `writeObj(mesh | objects, options)`: Wavefront OBJ with polygons, UVs and `usemtl` names. Works in
  Node without three.js.
- `feral-mesh/three`: `fromBufferGeometry`, `fromObject3D`, `toBufferGeometry`.
- `feral-mesh/csg`: `booleanMeshes(inputs, "union" | "difference" | "intersection")` through three-bvh-csg, welded back
  into a watertight polygon mesh. Needs `three-bvh-csg` 0.0.18 and `three-mesh-bvh` 0.9.x: with three-mesh-bvh 0.10.0
  the results are no longer watertight (seen in this package's tests).

## Examples

```powershell
npm install
npm run build
node examples/repair-obj.mjs model.obj            # writes model.repaired.obj and prints before/after counts
node examples/benchmark.mjs                       # times each step on ~200k triangles
npm run demo                                      # then open http://127.0.0.1:8793/examples/demo/
```

The demo loads a `.glb`, `.gltf` or `.obj` (file picker, drag and drop, or `?src=URL`), shows the input with the junk
to remove in red and open rims in yellow next to the repaired mesh, and downloads the result as OBJ or GLB.

## Performance

Measured in Node 24 on the development machine (single thread). The ranges are an idle run and a run while other
processes kept the machine busy.

| Mesh | Import | Repair (all steps) |
|---|---|---|
| Game dragon, 18.5k triangles, 32 glTF primitives | 50 ms | 0.5 to 0.9 s |
| UV-sphere triangle soup, 199k triangles | 0.25 to 0.45 s | 5 to 10 s |

The remaining time is spread over topology rebuilds between steps, the two `inspectMesh` reports and garbage
collection of the array-of-arrays mesh format.

## Limits

- Crowded (non-manifold) edges are reported, not fixed.
- Hole filling is for small holes. Large openings, such as a missing base, need a higher `maxHoleEdges`, and the
  patch is a fitted surface, not a reconstruction.
- Junk detection is topological. It cannot tell a designed separate part from a scrap of the same size; that is why
  the defaults are conservative.
- Edge indices come from `topology(mesh)` and change when an operation changes the face list.
- Meshes up to about 94 million vertices (edge keys are exact below that).
- `fromBufferGeometry` welds corners that round to the same point of a `weldPrecision` grid, so two corners a hair
  apart on either side of a grid line stay separate; `repairMesh` then welds by true distance.

## Development

```powershell
npm test          # vitest: 228 tests
npm run typecheck
npm run build     # dist/ with .d.ts
```

Origin: extracted from the modelling core of Feral3D, a 3D editor by the same author. See `NOTES.md` for what changed
in the extraction and what is still open.

## Licence

MIT, see `LICENSE`.
