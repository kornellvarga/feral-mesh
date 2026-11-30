import { describe, expect, it } from "vitest";
import { MeshBuilder, type Mesh } from "../src/core/mesh.js";
import { cleanupMesh, conformNormals, flipFaces, mergeByDistance } from "../src/core/ops/edit.js";
import { createCube, createSphere } from "../src/core/primitives.js";
import { topology } from "../src/core/topology.js";
import type { V3 } from "../src/core/vec.js";
import { parseObj } from "../src/io/obj.js";
import { inspectMesh } from "../src/repair/inspect.js";
import { findJunk } from "../src/repair/junk.js";
import { repairMesh } from "../src/repair/pipeline.js";
import { signedVolume } from "./helpers.js";

/** A mesh plus `count` separate stray triangles far from it. */
function withStrays(base: Mesh, count: number): Mesh {
  const builder = new MeshBuilder(base);
  for (let i = 0; i < count; i++) {
    const x = 10 + (i % 400) * 0.01, y = 10 + Math.floor(i / 400) * 0.01;
    const a = builder.vertex([x, y, 0]), b = builder.vertex([x + 0.005, y, 0]), c = builder.vertex([x, y + 0.005, 0]);
    builder.face([a, b, c]);
  }
  return builder.build();
}

describe("robustness", () => {
  it("welds with repeated and out-of-range vertex indices instead of hanging", () => {
    const cube = createCube();
    const doubled = { ...cube, positions: [...cube.positions, cube.positions[0]] };
    const out = mergeByDistance(doubled, [0, 0, 8, 8, -1, 99, 1.5], 1e-6);
    expect(out.mesh.positions).toHaveLength(8);
  });

  it("finds 130k stray triangles without overflowing the call stack, in linear time", () => {
    const mesh = withStrays(createSphere({ subdivisionsAxis: 40, subdivisionsHeight: 30 }), 130_000);
    const started = performance.now();
    const junk = findJunk(mesh);
    expect(junk).toHaveLength(130_000);
    expect(junk.every((j) => j.kind === "loose" && j.faces.length === 1)).toBe(true);
    expect(performance.now() - started).toBeLessThan(20_000);
  }, 60_000);

  /** A sphere body, a small separate cube, and a triangle hanging on one edge of `on`. */
  function bodyAndPart(on: "body" | "part") {
    const sphere = createSphere({ subdivisionsAxis: 24, subdivisionsHeight: 16 });
    const builder = new MeshBuilder(sphere);
    const part = createCube({ width: 0.3, height: 0.3, depth: 0.3 });
    const offset = builder.positions.length;
    for (const p of part.positions) builder.vertex([p[0] + 3, p[1], p[2]]);
    for (const face of part.faces) builder.face(face.map((v) => v + offset));
    const host = on === "body" ? sphere : part, shift = on === "body" ? 0 : offset;
    const topo = topology(host);
    const a = topo.edgeA[0] + shift, b = topo.edgeB[0] + shift;
    const tip = builder.vertex([builder.positions[a][0], builder.positions[a][1] + 1, builder.positions[a][2]]);
    builder.face([a, b, tip]);
    return builder.build();
  }

  it("finds a face hanging off the body, and only the kinds asked for", () => {
    expect(findJunk(bodyAndPart("body")).map((j) => j.kind)).toEqual(["hanging"]);
    expect(findJunk(bodyAndPart("body"), { kinds: ["fin", "crumbs"] })).toEqual([]);
  });

  it("keeps a minor separate part whole instead of taking it apart", () => {
    expect(findJunk(bodyAndPart("part"))).toEqual([]);
    // Asked to drop minor pieces, it goes as one loose piece, flap included.
    const junk = findJunk(bodyAndPart("part"), { looseShare: 0.5 });
    expect(junk.map((j) => [j.kind, j.faces.length])).toEqual([["loose", 7]]);
  });

  it("turns an inside-out cube outward even with a fin on one of its edges", () => {
    const cube = flipFaces(createCube(), null).mesh;
    const builder = new MeshBuilder(cube);
    const topo = topology(cube);
    const a = topo.edgeA[0], b = topo.edgeB[0];
    const pa = cube.positions[a], pb = cube.positions[b];
    const c = builder.vertex([pb[0], pb[1] + 2, pb[2]] as V3), d = builder.vertex([pa[0], pa[1] + 2, pa[2]] as V3);
    builder.face([a, b, c, d]);
    const out = conformNormals(builder.build()).mesh;
    const cubeOnly = { ...out, faces: out.faces.slice(0, 6), faceUVs: out.faceUVs.slice(0, 6), faceMaterials: out.faceMaterials.slice(0, 6) };
    expect(signedVolume(cubeOnly)).toBeCloseTo(1, 6);
  });

  it("keeps the faces of a model smaller than a micrometre", () => {
    const tiny = { ...createCube(), positions: createCube().positions.map((p) => p.map((x) => x * 1e-7) as V3) };
    expect(cleanupMesh(tiny).mesh.faces).toHaveLength(6);
    expect(inspectMesh(tiny).degenerateFaces).toBe(0);
    expect(repairMesh(tiny).mesh.faces).toHaveLength(6);
  });

  it("reads material names with spaces and skips faces naming missing vertices", () => {
    const [object] = parseObj(["v 0 0 0", "v 1 0 0", "v 0 1 0", "usemtl Red Metal", "f 1 2 3", "f 1 2 9", "f a b c"].join("\n"));
    expect(object.mesh.faces).toEqual([[0, 1, 2]]);
    expect(object.mesh.faceMaterials).toEqual(["Red Metal"]);
  });

  it("counts only real merges as welded, and lets maxHoleEdges below 3 switch mending off", () => {
    const cube = createCube();
    const padded = { ...cube, positions: [...cube.positions, [5, 5, 5] as V3, [6, 6, 6] as V3] };
    expect(repairMesh(padded).report.welded).toBe(0);
    // A piece barely bigger than its hole counts as a scrap's rim and is never mended, so use a subdivided cube.
    const fine = createCube({ subdivisionsWidth: 3, subdivisionsHeight: 3, subdivisionsDepth: 3 });
    const open = { ...fine, faces: fine.faces.slice(1), faceUVs: fine.faceUVs.slice(1), faceMaterials: fine.faceMaterials.slice(1) };
    expect(repairMesh(open, { maxHoleEdges: 2 }).report.holes.mended).toBe(0);
    expect(repairMesh(open).report.holes.mended).toBe(1);
  });
});
