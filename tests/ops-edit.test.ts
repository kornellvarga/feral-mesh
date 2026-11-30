import { describe, expect, it } from "vitest";
import type { Mesh } from "../src/core/mesh.js";
import { pairKey, validateMesh } from "../src/core/mesh.js";
import { createCube, createCylinder, createPipe, createPlane, createSphere, createTorus } from "../src/core/primitives.js";
import {
  averageVertices, chamferVertices, circularize, cleanupMesh, conformNormals, deleteFaces, detachEdges, detachVertices, dissolveEdges,
  dissolveVertices, fillHoles, flipFaces, mergeByDistance, mergeClusters, pokeFaces, quadrangulateFaces, spinEdges, triangulateFaces, unionGroups,
} from "../src/core/ops/edit.js";
import { appendMesh } from "../src/core/ops/objects.js";
import { borderEdges, edgeLoopOrdered } from "../src/core/selection.js";
import { topology } from "../src/core/topology.js";
import {
  centroidOf, distance, edgeOf, expectHealthy, faceByNormal, faceSizes, isClosed, normalOf, orientationProblems, seeded, shellCount,
  signedVolume, unusedVertexCount, uvProblems, vertexAt,
} from "./helpers.js";

type P3 = [number, number, number];
const range = (n: number) => [...Array(n).keys()];
const sortedCounts = (groups: number[][]) => groups.map((g) => g.length).sort((a, b) => a - b);

describe("fillHoles / deleteFaces", () => {
  it("deletes faces and drops their unused vertices", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]);
    const r = deleteFaces(cube, [top]);
    expect(expectHealthy(r.mesh)).toEqual([]);
    expect(r.mesh.faces).toHaveLength(5);
    expect(r.mesh.positions).toHaveLength(8);
    expect(borderEdges(r.mesh, null)).toHaveLength(4);
    const lone = deleteFaces(createPlane({ subdivisionsWidth: 2, subdivisionsHeight: 1 }), [0]);
    expect(lone.mesh.positions).toHaveLength(4);
    expect(unusedVertexCount(lone.mesh)).toBe(0);
  });

  it("fills every hole, or only the selected border", () => {
    const cylinder = createCylinder({ subdivisionsAxis: 12 });
    const caps = cylinder.faces.map((_, f) => f).filter((f) => cylinder.faces[f].length === 12);
    const open = deleteFaces(cylinder, caps).mesh;
    const all = fillHoles(open, null);
    expect(expectHealthy(all.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(all.mesh)).toEqual([]);
    expect(all.ids).toHaveLength(2);
    expect(signedVolume(all.mesh)).toBeCloseTo(signedVolume(cylinder), 9);
    const topo = topology(open);
    const topEdge = borderEdges(open, null).find((e) => open.positions[topo.edgeA[e]][1] > 0)!;
    const one = fillHoles(open, [topEdge]);
    expect(expectHealthy(one.mesh)).toEqual([]);
    expect(one.ids).toHaveLength(1);
    expect(normalOf(one.mesh, one.ids![0])[1]).toBeCloseTo(1, 9);
    expect(borderEdges(one.mesh, null)).toHaveLength(12);
    expect(() => fillHoles(createCube(), null)).toThrow();
  });
});

describe("dissolveEdges / dissolveVertices", () => {
  it("deletes a cube edge and cleans the winged corners (Maya: cube becomes a prism)", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]), front = faceByNormal(cube, [0, 0, 1]);
    const topo = topology(cube);
    const shared = topo.faceEdges[top].find((e) => topo.edgeFaces[e].includes(front))!;
    const r = dissolveEdges(cube, [shared]);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(r.mesh.positions).toHaveLength(6);
    expect(faceSizes(r.mesh)).toEqual({ 3: 2, 4: 3 });
    expect(signedVolume(r.mesh)).toBeCloseTo(0.5, 9);
    // Without cleanup the corners stay and the merged face is a hexagon.
    const kept = dissolveEdges(cube, [shared], false);
    expect(expectHealthy(kept.mesh, { closed: true })).toEqual([]);
    expect(faceSizes(kept.mesh)).toEqual({ 4: 4, 6: 1 });
  });

  it("deletes a horizontal edge loop of a cylinder", () => {
    const cylinder = createCylinder({ subdivisionsAxis: 10, subdivisionsHeight: 2 });
    const topo = topology(cylinder);
    const seed = range(topo.edgeCount).find((e) => Math.abs(cylinder.positions[topo.edgeA[e]][1]) < 1e-9 && Math.abs(cylinder.positions[topo.edgeB[e]][1]) < 1e-9)!;
    const loop = edgeLoopOrdered(cylinder, seed);
    expect(loop.closed).toBe(true);
    expect(loop.edges).toHaveLength(10);
    const r = dissolveEdges(cylinder, loop.edges);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(r.mesh.positions).toHaveLength(20);
    expect(r.mesh.faces).toHaveLength(12);
    expect(r.mesh.positions.every((p) => Math.abs(Math.abs(p[1]) - 1) < 1e-9)).toBe(true);
  });

  it("deletes a vertical cylinder edge: the caps lose the winged rim vertices", () => {
    const cylinder = createCylinder({ subdivisionsAxis: 10 });
    const topo = topology(cylinder);
    const vertical = range(topo.edgeCount).find((e) => Math.abs(cylinder.positions[topo.edgeA[e]][1] - cylinder.positions[topo.edgeB[e]][1]) > 1)!;
    const r = dissolveEdges(cylinder, [vertical]);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(r.mesh.positions).toHaveLength(18);
    expect(faceSizes(r.mesh)).toEqual({ 4: 9, 9: 2 });
  });

  it("merges coplanar triangles back into polygons and leaves regions with holes alone", () => {
    const coplanar = (mesh: Mesh) => {
      const topo = topology(mesh);
      return range(topo.edgeCount).filter((e) => {
        const [f, g] = topo.edgeFaces[e];
        if (g === undefined) return false;
        const a = normalOf(mesh, f), b = normalOf(mesh, g);
        return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] > 1 - 1e-6;
      });
    };
    const cube = triangulateFaces(createCube({ subdivisionsWidth: 2 }), null).mesh;
    const merged = dissolveEdges(cube, coplanar(cube));
    expect(expectHealthy(merged.mesh, { closed: true })).toEqual([]);
    expect(merged.mesh.faces).toHaveLength(6);
    expect(signedVolume(merged.mesh)).toBeCloseTo(1, 9);
    // The pipe's annular caps cannot become single polygons (they have holes).
    const pipe = triangulateFaces(createPipe({ subdivisionsAxis: 8 }), null).mesh;
    const r = dissolveEdges(pipe, coplanar(pipe));
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(signedVolume(r.mesh)).toBeCloseTo(signedVolume(pipe), 9);
    expect(r.mesh.faces.filter((f) => f.length === 3)).toHaveLength(32);
  });

  it("ignores border edges and keeps the mesh when nothing merges", () => {
    const plane = createPlane({ subdivisionsWidth: 2, subdivisionsHeight: 2 });
    const r = dissolveEdges(plane, borderEdges(plane, null));
    expect(r.mesh.faces).toHaveLength(4);
    expect(expectHealthy(r.mesh)).toEqual([]);
  });

  it("dissolves an interior grid vertex and a winged vertex", () => {
    const plane = createPlane({ subdivisionsWidth: 2, subdivisionsHeight: 2 });
    const center = vertexAt(plane, [0, 0, 0]);
    const r = dissolveVertices(plane, [center]);
    expect(expectHealthy(r.mesh)).toEqual([]);
    expect(r.mesh.faces).toHaveLength(1);
    expect(r.mesh.faces[0]).toHaveLength(8);
    expect(r.mesh.positions).toHaveLength(8);
    expect(normalOf(r.mesh, 0)[1]).toBeCloseTo(1, 9);

    // A winged vertex (two edges) on a split cube edge disappears.
    const cube = createCube();
    const topo = topology(cube);
    const [a, b] = [topo.edgeA[0], topo.edgeB[0]];
    const mid: P3 = centroidOf([cube.positions[a], cube.positions[b]] as P3[]);
    const split: Mesh = { ...cube, positions: [...cube.positions, mid], faces: cube.faces.map((f) => {
      const i = f.findIndex((v, k) => (v === a && f[(k + 1) % f.length] === b) || (v === b && f[(k + 1) % f.length] === a));
      return i < 0 ? f : [...f.slice(0, i + 1), 8, ...f.slice(i + 1)];
    }) };
    split.faceUVs = split.faces.map((f, k) => (f.length === cube.faces[k].length ? cube.faceUVs[k] : [...cube.faceUVs[k], cube.faceUVs[k][0]]));
    expect(expectHealthy(split, { closed: true })).toEqual([]);
    const unwinged = dissolveVertices(split, [8]);
    expect(expectHealthy(unwinged.mesh, { closed: true })).toEqual([]);
    expect(unwinged.mesh.positions).toHaveLength(8);
    expect(faceSizes(unwinged.mesh)).toEqual({ 4: 6 });
  });

  it("keeps an unrelated coincident vertex when dissolving", () => {
    // A separate triangle has a (two-edge) corner exactly where the dissolved vertex was.
    const plane = createPlane({ subdivisionsWidth: 2, subdivisionsHeight: 2 });
    const triangle: Mesh = { positions: [[0, 0, 0], [1, 1, 0], [0, 1, 1]], faces: [[0, 1, 2]], faceUVs: [[0, 1, 2]], uvs: [[0, 0], [1, 0], [0, 1]], faceMaterials: ["lambert1"], smoothAngle: 30 };
    const both = appendMesh(plane, triangle).mesh;
    const center = vertexAt(plane, [0, 0, 0]);
    const r = dissolveVertices(both, [center]);
    expect(validateMesh(r.mesh)).toEqual([]);
    expect(r.mesh.faces).toHaveLength(1 + 1);
    expect(r.mesh.positions).toHaveLength(8 + 3);
    // Two coincident grids: only the selected copy changes.
    const twin = dissolveVertices(appendMesh(plane, plane).mesh, [center]);
    expect(twin.mesh.faces).toHaveLength(1 + 4);
  });
});

describe("merge", () => {
  it("merges coincident vertices by distance", () => {
    const a = createPlane({ subdivisionsWidth: 1, subdivisionsHeight: 1 });
    const b: Mesh = { ...a, positions: a.positions.map((p) => [p[0] + 1, p[1], p[2]] as P3) };
    const both = appendMesh(a, b).mesh;
    const r = mergeByDistance(both, range(both.positions.length), 0.001);
    expect(expectHealthy(r.mesh)).toEqual([]);
    expect(r.mesh.positions).toHaveLength(6);
    expect(shellCount(r.mesh)).toBe(1);
    expect(r.ids).toHaveLength(2);
    // Threshold zero merges only exact duplicates; a far threshold collapses everything.
    expect(mergeByDistance(both, range(both.positions.length), 0).mesh.positions).toHaveLength(6);
    expect(mergeByDistance(both, range(both.positions.length), 10).mesh.faces).toHaveLength(0);
  });

  it("closes a split seam (detached vertices weld back)", () => {
    const sphere = createSphere({ subdivisionsAxis: 8, subdivisionsHeight: 6 });
    const detached = detachVertices(sphere, range(sphere.positions.length)).mesh;
    expect(isClosed(detached)).toBe(false);
    const welded = mergeByDistance(detached, range(detached.positions.length), 1e-6).mesh;
    expect(expectHealthy(welded, { closed: true })).toEqual([]);
    expect(welded.positions).toHaveLength(sphere.positions.length);
  });

  it("collapses clusters to centroids or targets", () => {
    const cube = createCube();
    const topo = topology(cube);
    const a = topo.edgeA[0], b = topo.edgeB[0];
    const r = mergeClusters(cube, [[a, b]]);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(r.mesh.positions).toHaveLength(7);
    expect(faceSizes(r.mesh)).toEqual({ 3: 2, 4: 4 });
    expect(distance(r.mesh.positions[r.ids![0]], centroidOf([cube.positions[a], cube.positions[b]] as P3[]))).toBeLessThan(1e-12);
    const toTarget = mergeClusters(cube, [[a, b]], [cube.positions[b]]);
    expect(distance(toTarget.mesh.positions[toTarget.ids![0]], cube.positions[b])).toBeLessThan(1e-12);
    // A whole face collapsing to a point turns a cube into a pyramid.
    const top = faceByNormal(cube, [0, 1, 0]);
    const pyramid = mergeClusters(cube, [cube.faces[top]]);
    expect(expectHealthy(pyramid.mesh, { closed: true })).toEqual([]);
    expect(faceSizes(pyramid.mesh)).toEqual({ 3: 4, 4: 1 });
  });

  it("moves creases onto merged vertices", () => {
    const cube = createCube();
    const topo = topology(cube);
    const creases: Record<string, number> = {};
    for (let e = 0; e < topo.edgeCount; e++) creases[pairKey(topo.edgeA[e], topo.edgeB[e])] = 1;
    const a = topo.edgeA[0], b = topo.edgeB[0];
    const r = mergeClusters({ ...cube, creases }, [[a, b]]);
    const rt = topology(r.mesh);
    // 12 edges minus the collapsed one: all still creased.
    expect(rt.edgeCount).toBe(11);
    for (let e = 0; e < rt.edgeCount; e++) expect(r.mesh.creases?.[pairKey(rt.edgeA[e], rt.edgeB[e])]).toBe(1);
  });

  it("unions overlapping vertex groups", () => {
    expect(sortedCounts(unionGroups([[1, 2], [2, 3], [5, 6], [7]]))).toEqual([1, 2, 3]);
    expect(sortedCounts(unionGroups([[1, 2], [3, 4], [4, 1]]))).toEqual([4]);
    expect(unionGroups([])).toEqual([]);
    // Chains that join through later groups end up in one set.
    const chain = unionGroups([[10, 11], [12, 13], [11, 12], [20, 13]]);
    expect(sortedCounts(chain)).toEqual([5]);
  });
});

describe("normals", () => {
  it("flips selected or all faces", () => {
    const cube = createCube();
    const all = flipFaces(cube, null).mesh;
    expect(signedVolume(all)).toBeCloseTo(-1, 9);
    expect(orientationProblems(all)).toEqual([]);
    const one = flipFaces(cube, [0]).mesh;
    expect(orientationProblems(one).length).toBeGreaterThan(0);
    expect(uvProblems(one)).toEqual([]);
  });

  it("conforms randomly flipped faces of a sphere outward", () => {
    const sphere = createSphere();
    const random = seeded(7);
    const flipped = flipFaces(sphere, sphere.faces.map((_, f) => f).filter(() => random() < 0.4)).mesh;
    expect(orientationProblems(flipped).length).toBeGreaterThan(0);
    const r = conformNormals(flipped);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    // An inside-out sphere is turned outward too.
    const inverted = conformNormals(flipFaces(sphere, null).mesh).mesh;
    expect(signedVolume(inverted)).toBeGreaterThan(0);
  });

  it("conforms each shell separately, even away from the origin", () => {
    const a = createTorus({ subdivisionsAxis: 12, subdivisionsHeight: 8 });
    const b: Mesh = { ...createCube(), positions: createCube().positions.map((p) => [p[0] + 5, p[1] + 3, p[2] - 4] as P3) };
    const both = appendMesh(flipFaces(a, null).mesh, b).mesh;
    const random = seeded(3);
    const mixed = flipFaces(both, both.faces.map((_, f) => f).filter(() => random() < 0.5)).mesh;
    const r = conformNormals(mixed);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(signedVolume(r.mesh)).toBeCloseTo(signedVolume(a) + 1, 6);
  });
});

describe("triangulate / quadrangulate / poke", () => {
  it("triangulates all faces keeping orientation", () => {
    const cube = createCube();
    const r = triangulateFaces(cube, null);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(faceSizes(r.mesh)).toEqual({ 3: 12 });
    expect(signedVolume(r.mesh)).toBeCloseTo(1, 9);
    expect(r.ids).toHaveLength(12);
    const cylinder = createCylinder();
    const tri = triangulateFaces(cylinder, null);
    expect(expectHealthy(tri.mesh, { closed: true })).toEqual([]);
    expect(faceSizes(tri.mesh)).toEqual({ 3: 40 + 18 * 2 });
  });

  it("triangulates selected faces only and returns their ids", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]);
    const r = triangulateFaces(cube, [top]);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(faceSizes(r.mesh)).toEqual({ 3: 2, 4: 5 });
    expect(r.ids).toHaveLength(2);
    for (const f of r.ids!) expect(normalOf(r.mesh, f)[1]).toBeCloseTo(1, 9);
  });

  it("quadrangulates a triangulated cube back to six quads", () => {
    const tri = triangulateFaces(createCube(), null).mesh;
    const r = quadrangulateFaces(tri, null);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(faceSizes(r.mesh)).toEqual({ 4: 6 });
    expect(signedVolume(r.mesh)).toBeCloseTo(1, 9);
    const grid = triangulateFaces(createPlane({ subdivisionsWidth: 3, subdivisionsHeight: 3 }), null).mesh;
    const quads = quadrangulateFaces(grid, null).mesh;
    expect(expectHealthy(quads)).toEqual([]);
    expect(faceSizes(quads)).toEqual({ 4: 9 });
  });

  it("pokes faces around a center vertex", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]);
    const r = pokeFaces(cube, [top, top]);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(faceSizes(r.mesh)).toEqual({ 3: 4, 4: 5 });
    expect(r.ids).toHaveLength(4);
    expect(vertexAt(r.mesh, [0, 0.5, 0])).toBe(8);
    const all = pokeFaces(cube, range(6));
    expect(expectHealthy(all.mesh, { closed: true })).toEqual([]);
    expect(all.mesh.faces).toHaveLength(24);
  });
});

describe("chamferVertices", () => {
  it("cuts a cube corner into a triangle", () => {
    const cube = createCube();
    const r = chamferVertices(cube, [0], 0.25);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(r.mesh.positions).toHaveLength(10);
    expect(faceSizes(r.mesh)).toEqual({ 3: 1, 4: 3, 5: 3 });
    expect(r.ids).toHaveLength(1);
    expect(r.mesh.faces[r.ids![0]]).toHaveLength(3);
    expect(signedVolume(r.mesh)).toBeCloseTo(1 - 0.125 ** 3 / 6, 9);
  });

  it("chamfers adjacent and all corners", () => {
    const cube = createCube();
    const topo = topology(cube);
    const two = chamferVertices(cube, [topo.edgeA[0], topo.edgeB[0]], 0.25);
    expect(expectHealthy(two.mesh, { closed: true })).toEqual([]);
    expect(two.ids).toHaveLength(2);
    const all = chamferVertices(cube, range(8), 0.5);
    expect(expectHealthy(all.mesh, { closed: true })).toEqual([]);
    expect(all.ids).toHaveLength(8);
    expect(faceSizes(all.mesh)).toEqual({ 3: 8, 8: 6 });
    for (const f of all.ids!) expect(all.mesh.faces[f]).toHaveLength(3);
  });

  it("skips border vertices", () => {
    const plane = createPlane({ subdivisionsWidth: 2, subdivisionsHeight: 2 });
    const corner = vertexAt(plane, [-0.5, 0, 0.5]);
    const r = chamferVertices(plane, [corner]);
    expect(r.mesh.faces).toHaveLength(4);
    const inner = chamferVertices(plane, [vertexAt(plane, [0, 0, 0])]);
    expect(expectHealthy(inner.mesh)).toEqual([]);
    expect(faceSizes(inner.mesh)).toEqual({ 4: 1, 5: 4 });
  });
});

describe("spinEdges", () => {
  it("spins the shared edge of two quads", () => {
    const plane = createPlane({ subdivisionsWidth: 2, subdivisionsHeight: 1 });
    const topo = topology(plane);
    const shared = range(topo.edgeCount).find((e) => topo.edgeFaces[e].length === 2)!;
    const forward = spinEdges(plane, [shared]);
    expect(expectHealthy(forward.mesh)).toEqual([]);
    expect(faceSizes(forward.mesh)).toEqual({ 4: 2 });
    expect(edgeOf(forward.mesh, topo.edgeA[shared], topo.edgeB[shared])).toBe(-1);
    for (let f = 0; f < 2; f++) expect(normalOf(forward.mesh, f)[1]).toBeCloseTo(1, 9);
    // The returned ids name the spun edge in the result.
    expect(forward.ids).toHaveLength(1);
    const ft = topology(forward.mesh);
    expect(ft.edgeFaces[forward.ids![0]]).toHaveLength(2);
    const back = spinEdges(forward.mesh, forward.ids!, true);
    expect(edgeOf(back.mesh, topo.edgeA[shared], topo.edgeB[shared])).toBeGreaterThanOrEqual(0);
    expect(back.ids).toEqual([edgeOf(back.mesh, topo.edgeA[shared], topo.edgeB[shared])]);
    // Border and invalid edges are left alone.
    expect(spinEdges(plane, [borderEdges(plane, null)[0], 999]).ids).toEqual([]);
  });

  it("flips a triangle diagonal", () => {
    const tri = triangulateFaces(createPlane({ subdivisionsWidth: 1, subdivisionsHeight: 1 }), null).mesh;
    const topo = topology(tri);
    const diagonal = range(topo.edgeCount).find((e) => topo.edgeFaces[e].length === 2)!;
    const r = spinEdges(tri, [diagonal]);
    expect(expectHealthy(r.mesh)).toEqual([]);
    expect(edgeOf(r.mesh, topo.edgeA[diagonal], topo.edgeB[diagonal])).toBe(-1);
    const cube = triangulateFaces(createCube(), null).mesh;
    const ct = topology(cube);
    const diagonals = range(ct.edgeCount).filter((e) => distance(cube.positions[ct.edgeA[e]], cube.positions[ct.edgeB[e]]) > 1.1);
    const spun = spinEdges(cube, diagonals);
    expect(expectHealthy(spun.mesh, { closed: true })).toEqual([]);
    expect(signedVolume(spun.mesh)).toBeCloseTo(1, 9);
  });
});

describe("detach", () => {
  it("detaches a vertex per face", () => {
    const cube = createCube();
    const r = detachVertices(cube, [0]);
    expect(validateMesh(r.mesh)).toEqual([]);
    expect(orientationProblems(r.mesh)).toEqual([]);
    expect(r.mesh.positions).toHaveLength(10);
    expect(r.ids).toHaveLength(3);
    expect(isClosed(r.mesh)).toBe(false);
  });

  it("detaches along an edge loop into two shells", () => {
    const cylinder = createCylinder({ subdivisionsAxis: 8, subdivisionsHeight: 2 });
    const topo = topology(cylinder);
    const seed = range(topo.edgeCount).find((e) => Math.abs(cylinder.positions[topo.edgeA[e]][1]) < 1e-9 && Math.abs(cylinder.positions[topo.edgeB[e]][1]) < 1e-9)!;
    const r = detachEdges(cylinder, edgeLoopOrdered(cylinder, seed).edges);
    expect(expectHealthy(r.mesh)).toEqual([]);
    expect(r.mesh.positions.length - cylinder.positions.length).toBe(8);
    expect(shellCount(r.mesh)).toBe(2);
    expect(borderEdges(r.mesh, null)).toHaveLength(16);
  });

  it("detaches an open edge chain that crosses a plane", () => {
    const plane = createPlane({ subdivisionsWidth: 2, subdivisionsHeight: 2 });
    const topo = topology(plane);
    const middle = range(topo.edgeCount).filter((e) => Math.abs(plane.positions[topo.edgeA[e]][0]) < 1e-9 && Math.abs(plane.positions[topo.edgeB[e]][0]) < 1e-9);
    expect(middle).toHaveLength(2);
    const r = detachEdges(plane, middle);
    expect(expectHealthy(r.mesh)).toEqual([]);
    expect(shellCount(r.mesh)).toBe(2);
    expect(r.mesh.positions).toHaveLength(12);
  });
});

describe("cleanup / average / circularize", () => {
  it("removes degenerate and duplicate faces", () => {
    const cube = createCube();
    const dirty: Mesh = {
      ...cube,
      positions: [...cube.positions, [0, 2, 0], [0, 2, 0], [0, 2, 0], [9, 9, 9]],
      faces: [...cube.faces, [8, 9, 10], [...cube.faces[0]]],
      faceUVs: [...cube.faceUVs, [0, 0, 0], [...cube.faceUVs[0]]],
      faceMaterials: [...cube.faceMaterials, "lambert1", "lambert1"],
    };
    const r = cleanupMesh(dirty);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(r.mesh.faces).toHaveLength(6);
    expect(r.mesh.positions).toHaveLength(8);
    expect(r.report).toContain("2 faces");
    // A face with a repeated consecutive corner is repaired, not deleted.
    const stutter: Mesh = { ...cube, faces: cube.faces.map((f, i) => (i === 0 ? [f[0], f[0], f[1], f[2], f[3]] : f)), faceUVs: cube.faceUVs.map((t, i) => (i === 0 ? [t[0], ...t] : t)) };
    const repaired = cleanupMesh(stutter);
    expect(expectHealthy(repaired.mesh, { closed: true })).toEqual([]);
    expect(repaired.mesh.faces).toHaveLength(6);
  });

  it("averages a bumped vertex back toward its neighbors", () => {
    const plane = createPlane({ subdivisionsWidth: 2, subdivisionsHeight: 2 });
    const center = vertexAt(plane, [0, 0, 0]);
    const bumped: Mesh = { ...plane, positions: plane.positions.map((p, i) => (i === center ? [0.1, 1, 0] : p)) };
    const r = averageVertices(bumped, [center], 10, 0.5);
    expect(expectHealthy(r.mesh)).toEqual([]);
    expect(Math.abs(r.mesh.positions[center][1])).toBeLessThan(0.01);
    expect(Math.abs(r.mesh.positions[center][0])).toBeLessThan(0.01);
    // Border vertices relax along the border only (stay on it).
    const edgeMid = vertexAt(plane, [0, 0, 0.5]);
    const shifted: Mesh = { ...plane, positions: plane.positions.map((p, i) => (i === edgeMid ? [0.2, 0, 0.5] : p)) };
    const relaxed = averageVertices(shifted, [edgeMid], 20, 0.5).mesh.positions[edgeMid];
    expect(relaxed[2]).toBeCloseTo(0.5, 9);
    expect(Math.abs(relaxed[0])).toBeLessThan(0.01);
  });

  it("circularizes a square loop to an even circle", () => {
    const plane = createPlane({ subdivisionsWidth: 4, subdivisionsHeight: 4 });
    const inner = plane.faces.map((_, f) => f).filter((f) => plane.faces[f].every((v) => Math.abs(plane.positions[v][0]) <= 0.25 + 1e-9 && Math.abs(plane.positions[v][2]) <= 0.25 + 1e-9));
    expect(inner).toHaveLength(4);
    const loop = borderEdges(plane, inner);
    expect(loop).toHaveLength(8);
    const r = circularize(plane, loop);
    expect(expectHealthy(r.mesh)).toEqual([]);
    const topo = topology(plane);
    const vertices = [...new Set(loop.flatMap((e) => [topo.edgeA[e], topo.edgeB[e]]))];
    const pts = vertices.map((v) => r.mesh.positions[v] as P3);
    const c = centroidOf(pts);
    const radii = pts.map((p) => distance(p, c));
    for (const d of radii) expect(d).toBeCloseTo(radii[0], 9);
    for (const p of pts) expect(p[1]).toBeCloseTo(0, 9);
    // Even spacing: all chords equal.
    for (const e of loop) expect(distance(r.mesh.positions[topo.edgeA[e]] as P3, r.mesh.positions[topo.edgeB[e]] as P3)).toBeCloseTo(2 * radii[0] * Math.sin(Math.PI / 8), 9);
    // Faces stay facing up (no fold-over).
    for (let f = 0; f < r.mesh.faces.length; f++) expect(normalOf(r.mesh, f)[1]).toBeGreaterThan(0);
    // Radial offset grows the circle.
    const grown = circularize(plane, loop, 0.1).mesh;
    expect(distance(grown.positions[vertices[0]] as P3, c)).toBeCloseTo(radii[0] + 0.1, 9);
  });
});
