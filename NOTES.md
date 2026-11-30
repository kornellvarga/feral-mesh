# feral-mesh notes

Development notes and resume point, updated 2026-11-30.

## Where it came from

Extracted on 2026-11-29 from Feral3D's modeller core (the author's private `feral3D` repository, branch
`feat/review-flow`, commit `22c64c6`), as a standalone package scoped to two things: repairing generated
or scanned meshes, and Maya-style editing operations, both usable from three.js. Feral3D itself was not changed.

| Here | Came from (`src/modeler/…`) | Change |
|---|---|---|
| `src/core/{mesh,vec,topology,selection,subdivide,primitives}.ts` | `core/` | selection: the editor's selection state removed; topology: edge key no longer capped at 2^21 vertices |
| `src/core/ops/{common,edit,extrude,bevel,cut,objects}.ts` | `core/ops/` | `bevelMesh` renamed `bevelEdges`; `mergeByDistance` and `conformNormals` changed (below) |
| `src/core/ops/cleanup.ts`, `src/csg/index.ts` | `core/ops/boolean.ts` | split: pure cleanup passes vs the three-bvh-csg boolean |
| `src/core/shading.ts` | `viewport/renderPlan.ts` | moved, unchanged |
| `src/core/closest.ts` | `guides/surface.ts` | only `closestOnTriangle` and its helpers |
| `src/repair/{holes,fill,mend,flap,trim}.ts` | `repair/` | flap: crumbs can be switched off, crumb search stops at its cap |
| `src/io/obj.ts` | `io/obj.ts` | `parseObj` / `writeObj` without the app's material table |
| `src/three/index.ts` | `io/threeConvert.ts` | rewritten: `fromBufferGeometry`, `fromObject3D`, `toBufferGeometry` |
| `src/repair/{pipeline,junk,inspect}.ts`, `src/core/hash.ts` | new | `repairMesh`, `findJunk`, `inspectMesh` |
| `tests/` | `tests/modeler/` (10 files, editor-command tests dropped) | plus new `three`, `obj`, `repair`, `orientation` tests |

Not taken: the editor, scene, commands, guides, hidden-face tools, review flow, viewport, UI, UV toolkit, soft
selection, transforms.

## Fixes made during the extraction that Feral3D still has

Worth porting back to Feral3D; each has a test here.

1. `conformNormals` propagated winding through crowded (3+ face) edges, which flips correct regions: on the
   test dragon (below) it flipped 1,698 faces where 2 were wrong. Now it propagates only across 2-face edges
   (`tests/orientation.test.ts`).
2. `conformNormals` pointed open shells "outward" by signed volume, which means nothing for an open surface. Now open
   shells keep their majority winding.
3. `crumbsAt` (flap.ts) grew the whole tiny-face region before checking its cap: quadratic on meshes with large areas
   of small faces (UV-sphere poles). 200k triangles: junk scan 77 s → 0.7 s.
4. `topology` edge keys collided above 2,097,152 vertices.
5. `mergeByDistance` and the glTF import welded with string keys: 2.1 s → 0.5 s and 1.4 s → 0.25 s on 200k triangles.
6. A three.js mesh with one material and a grouped geometry (any `BoxGeometry`) imported 5 of 6 sides with the fallback
   material (new code here; Feral3D's `importThreeRoot` has the same pattern).

## Code review (2026-11-29) and what changed

A separate reviewer read the new and changed code. Fixed, each with a test in `tests/robustness.test.ts`:

- `mergeByDistance` looped forever when a vertex index was listed twice; repeats and out-of-range indices are dropped.
- `Math.max(...)` / `Math.min(...)` spreads threw on soups with more than ~120k pieces (junk.ts, flap.ts, mergeClusters).
- `findJunk` was quadratic with many stray pieces (each loose piece rescanned all faces). `flapAt` now takes the kinds
  to look for and a loose-piece test, and buckets faces per piece once. 130k stray triangles: found in seconds.
  On the main body only the kinds asked for are reported. A minor separate piece that is not junk is kept whole: a
  first version searched inside such pieces too and, on the dragon, took 427 faces out of real armour plates.
- `conformNormals` called a cube with a fin on one edge "open" and so kept it inside out; closedness now counts only
  the shell's own faces per edge.
- `repairMesh` report: `welded` counted unused input vertices; `cleanedFaces` missed faces collapsed by the weld.
  `maxHoleEdges` below 3 now switches mending off.
- `cleanupMesh` used an absolute area limit (deleted every face of a model under a micrometre) and disagreed with
  `inspectMesh`; both now use `degenerateAreaLimit` (relative to the mesh's size).
- OBJ: `usemtl` names with spaces were cut at the first space; faces naming missing vertices were read in; vertex
  output kept only 6 decimals (now 9 significant digits).
- three bridge: collapsed triangles left unused vertices and UVs; geometry without UVs got one [0, 0] UV per vertex.

Not changed, by decision: the bridge's grid weld (documented in the README instead); `three` stays a required peer
(the core imports it for triangulation and matrices, contrary to one review point).

## Checked so far

- `npm test`: 228 tests pass (200 ported, 28 new). `npm run typecheck` clean. `npm run build` emits ESM and `.d.ts`;
  the three entry points import from plain Node.
- Real mesh: a game dragon from another of the author's projects (Blender glTF export, 18.5k triangles, 32
  primitives; not included here).
  With the first junk defaults, repair would have removed 906 faces, including mirrored pairs of armour plates; the
  defaults are now conservative (loose pieces of at most 3 faces; crumbs opt-in) and remove 42 faces (fins, hanging
  faces, 2 stray triangles). Looked at in the demo: no visible part missing. Not yet tried on a raw Tripo or Meshy
  output; none was on disk.
- Demo page checked in the browser pane at desktop and phone width.

## Open

- Try `repairMesh` on raw generated meshes (Tripo, Meshy) and tune the opt-in junk settings on them.
- Speed: 5 to 10 s for 200k triangles (idle vs busy machine). Next wins: fewer topology rebuilds between steps, an
  option to skip the `before` report, removing loose junk with `deleteFaces` instead of `trimFaces`.
- A hosted demo (the demo page loads three.js and `dist/` from `node_modules`; a hosted copy needs a CDN import map).
- Port the fixes above back into Feral3D.

## Release

- 2026-11-30: name `feral-mesh` (free on npm and GitHub), MIT licence (chosen for adoption: the three.js ecosystem
  is MIT, and copyleft keeps libraries out of closed projects). Public at github.com/kornellvarga/feral-mesh.
