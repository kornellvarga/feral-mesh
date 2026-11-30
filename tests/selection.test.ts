import { describe, expect, it } from "vitest";
import type { Mesh } from "../src/core/mesh.js";
import { createCone, createCube, createCylinder, createPipe, createPlane, createSphere, createTorus } from "../src/core/primitives.js";
import { appendMesh } from "../src/core/ops/objects.js";
import {
  allComponents, borderEdges, componentVertices, containedComponents, convertComponents, edgeLoop, edgeLoopOrdered, edgeRing, edgeRingOrdered,
  edgesBetween, faceLoop, faceLoopAcross, facesBetween, growComponents, invertComponents, sanitizeComponents, shellFaces, shells,
  shortestEdgePath, shortestVertexPath, shrinkComponents, uvShell, verticesBetween,
} from "../src/core/selection.js";
import { topology } from "../src/core/topology.js";
import { edgeOf, vertexAt } from "./helpers.js";

type P3 = [number, number, number];
const range = (n: number) => [...Array(n).keys()];
const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);

function edgeAt(mesh: Mesh, a: P3, b: P3): number {
  const e = edgeOf(mesh, vertexAt(mesh, a), vertexAt(mesh, b));
  if (e < 0) throw new Error("edge not found");
  return e;
}

/** Edges whose endpoints both satisfy a predicate. */
function edgesWhere(mesh: Mesh, test: (p: P3, q: P3) => boolean): number[] {
  const topo = topology(mesh);
  return range(topo.edgeCount).filter((e) => test(mesh.positions[topo.edgeA[e]] as P3, mesh.positions[topo.edgeB[e]] as P3));
}

/** Consecutive edges of an ordered loop share a vertex; the listed vertices match. */
function expectChain(mesh: Mesh, loop: { edges: number[]; vertices: number[]; closed: boolean }) {
  const topo = topology(mesh);
  expect(loop.vertices).toHaveLength(loop.closed ? loop.edges.length : loop.edges.length + 1);
  loop.edges.forEach((e, i) => {
    const a = loop.vertices[i], b = loop.vertices[(i + 1) % loop.vertices.length];
    expect(topo.edgeIndex(a, b)).toBe(e);
  });
  expect(new Set(loop.edges).size).toBe(loop.edges.length);
}

describe("edge loops", () => {
  it("stops at the valence-3 corners of a cube", () => {
    const cube = createCube();
    for (let e = 0; e < 12; e++) {
      const loop = edgeLoopOrdered(cube, e);
      expect(loop.edges).toEqual([e]);
      expect(loop.closed).toBe(false);
      expectChain(cube, loop);
    }
  });

  it("goes around a subdivided cube and stops along its corner edges", () => {
    const cube = createCube({ subdivisionsWidth: 2, subdivisionsHeight: 2, subdivisionsDepth: 2 });
    const around = edgeLoopOrdered(cube, edgeAt(cube, [0, 0.5, 0.5], [0, 0.5, 0]));
    expect(around.closed).toBe(true);
    expect(around.edges).toHaveLength(8);
    expectChain(cube, around);
    for (const v of around.vertices) expect(cube.positions[v][0]).toBeCloseTo(0, 9);
    const along = edgeLoopOrdered(cube, edgeAt(cube, [-0.5, 0.5, 0.5], [0, 0.5, 0.5]));
    expect(along.closed).toBe(false);
    expect(along.edges).toHaveLength(2);
    expectChain(cube, along);
  });

  it("closes horizontal loops around a cylinder and stops vertical ones at the rims", () => {
    const cylinder = createCylinder({ subdivisionsAxis: 12, subdivisionsHeight: 3 });
    const ring = edgesWhere(cylinder, (p, q) => Math.abs(p[1] - 1 / 3) < 1e-9 && Math.abs(q[1] - 1 / 3) < 1e-9);
    const loop = edgeLoopOrdered(cylinder, ring[0]);
    expect(loop.closed).toBe(true);
    expect(sorted(loop.edges)).toEqual(sorted(ring));
    expectChain(cylinder, loop);
    const vertical = edgesWhere(cylinder, (p, q) => Math.abs(p[0] - 1) < 1e-9 && Math.abs(q[0] - 1) < 1e-9 && Math.abs(p[2]) < 1e-9 && Math.abs(q[2]) < 1e-9);
    expect(vertical).toHaveLength(3);
    const column = edgeLoopOrdered(cylinder, vertical[1]);
    expect(column.closed).toBe(false);
    expect(sorted(column.edges)).toEqual(sorted(vertical));
    expectChain(cylinder, column);
  });

  it("selects the whole rim of an n-gon cap (Maya double-click on a cylinder rim)", () => {
    const cylinder = createCylinder({ subdivisionsAxis: 12 });
    const rim = edgesWhere(cylinder, (p, q) => p[1] > 0.99 && q[1] > 0.99);
    expect(rim).toHaveLength(12);
    const loop = edgeLoopOrdered(cylinder, rim[3]);
    expect(loop.closed).toBe(true);
    expect(sorted(loop.edges)).toEqual(sorted(rim));
    expectChain(cylinder, loop);
    const cone = createCone({ subdivisionsAxis: 10 });
    const base = edgesWhere(cone, (p, q) => p[1] < -0.99 && q[1] < -0.99 && Math.hypot(p[0], p[2]) > 0.5 && Math.hypot(q[0], q[2]) > 0.5);
    expect(sorted(edgeLoopOrdered(cone, base[0]).edges)).toEqual(sorted(base));
    // The partial rim between two rim edges follows the rim.
    const part = edgesBetween(cylinder, loop.edges[0], loop.edges[3]);
    expect(sorted(part)).toEqual(sorted(loop.edges.slice(0, 4)));
  });

  it("closes vertical loops through a pipe's caps", () => {
    const pipe = createPipe({ subdivisionsAxis: 8 });
    const vertical = edgesWhere(pipe, (p, q) => Math.abs(p[2]) < 1e-9 && Math.abs(q[2]) < 1e-9 && p[0] > 0 && q[0] > 0);
    expect(vertical).toHaveLength(4);
    const loop = edgeLoopOrdered(pipe, vertical[0]);
    expect(loop.closed).toBe(true);
    expect(sorted(loop.edges)).toEqual(sorted(vertical));
    expectChain(pipe, loop);
  });

  it("stops meridians at sphere poles and closes latitudes", () => {
    const sphere = createSphere({ subdivisionsAxis: 8, subdivisionsHeight: 6 });
    const meridian = edgesWhere(sphere, (p, q) => Math.abs(p[2]) < 1e-9 && Math.abs(q[2]) < 1e-9 && p[0] >= -1e-9 && q[0] >= -1e-9);
    expect(meridian).toHaveLength(6);
    const loop = edgeLoopOrdered(sphere, meridian[2]);
    expect(loop.closed).toBe(false);
    expect(sorted(loop.edges)).toEqual(sorted(meridian));
    expectChain(sphere, loop);
    const poles = [loop.vertices[0], loop.vertices.at(-1)!].map((v) => sphere.positions[v][1]).sort();
    expect(poles[0]).toBeCloseTo(-1, 9);
    expect(poles[1]).toBeCloseTo(1, 9);
    // The latitude next to the pole is a closed loop (its vertices have four edges).
    const y = sphere.positions.find((p) => p[1] > -0.99 && p[1] < 0)![1];
    const latitude = edgesWhere(sphere, (p, q) => Math.abs(p[1] - y) < 1e-9 && Math.abs(q[1] - y) < 1e-9);
    const lat = edgeLoopOrdered(sphere, latitude[0]);
    expect(lat.closed).toBe(true);
    expect(sorted(lat.edges)).toEqual(sorted(latitude));
  });

  it("follows the whole border of a plane and stops interior lines at it", () => {
    const plane = createPlane();
    const border = borderEdges(plane, null);
    const loop = edgeLoopOrdered(plane, border[5]);
    expect(loop.closed).toBe(true);
    expect(sorted(loop.edges)).toEqual(sorted(border));
    expectChain(plane, loop);
    const line = edgeLoopOrdered(plane, edgeAt(plane, [0, 0, 0], [0, 0, 0.1]));
    expect(line.closed).toBe(false);
    expect(line.edges).toHaveLength(10);
    expectChain(plane, line);
    for (const v of line.vertices) expect(plane.positions[v][0]).toBeCloseTo(0, 9);
  });

  it("closes both loop directions on a torus", () => {
    const torus = createTorus({ subdivisionsAxis: 10, subdivisionsHeight: 6 });
    const topo = topology(torus);
    for (const e of [0, 1, 2, 3]) {
      const loop = edgeLoopOrdered(torus, e);
      expect(loop.closed).toBe(true);
      expect([10, 6]).toContain(loop.edges.length);
      expectChain(torus, loop);
    }
    expect(edgeLoop(torus, 0)).toEqual(edgeLoopOrdered(torus, 0).edges);
    expect(edgeLoopOrdered(torus, -1).edges).toEqual([]);
    expect(edgeLoopOrdered(torus, topo.edgeCount).edges).toEqual([]);
  });
});

describe("edge rings and face loops", () => {
  it("rings around a cube and across a plane", () => {
    const cube = createCube();
    const ring = edgeRingOrdered(cube, 0);
    expect(ring.closed).toBe(true);
    expect(ring.edges).toHaveLength(4);
    expect(ring.faces).toHaveLength(4);
    const plane = createPlane();
    const e = edgeAt(plane, [0, 0, 0], [0, 0, 0.1]);
    const open = edgeRingOrdered(plane, e);
    expect(open.closed).toBe(false);
    expect(open.edges).toHaveLength(11);
    expect(open.faces).toHaveLength(10);
    // faces[i] lies between edges[i] and edges[i + 1].
    const topo = topology(plane);
    open.faces.forEach((f, i) => {
      expect(topo.faceEdges[f]).toContain(open.edges[i]);
      expect(topo.faceEdges[f]).toContain(open.edges[i + 1]);
    });
    expect(edgeRing(plane, e)).toEqual(open.edges);
  });

  it("stops rings at triangles and n-gons", () => {
    const sphere = createSphere({ subdivisionsAxis: 8, subdivisionsHeight: 6 });
    const equator = edgesWhere(sphere, (p, q) => Math.abs(p[1]) < 1e-9 && Math.abs(q[1]) < 1e-9)[0];
    const ring = edgeRingOrdered(sphere, equator);
    expect(ring.closed).toBe(false);
    expect(ring.edges).toHaveLength(5);
    expect(ring.faces).toHaveLength(4);
    const cylinder = createCylinder();
    const rim = edgesWhere(cylinder, (p, q) => p[1] > 0.99 && q[1] > 0.99)[0];
    expect(edgeRingOrdered(cylinder, rim).edges).toHaveLength(2);
  });

  it("selects face loops across an edge and through two faces", () => {
    const cylinder = createCylinder({ subdivisionsAxis: 12, subdivisionsHeight: 2 });
    const vertical = edgesWhere(cylinder, (p, q) => Math.abs(p[1] - q[1]) > 0.9)[0];
    const loop = faceLoopAcross(cylinder, vertical);
    expect(loop.closed).toBe(true);
    expect(loop.faces).toHaveLength(12);
    const topo = topology(cylinder);
    const [f, g] = topo.edgeFaces[vertical];
    expect(sorted(faceLoop(cylinder, f, g))).toEqual(sorted(loop.faces));
    expect(faceLoop(cylinder, f, cylinder.faces.length - 1)).toEqual([]);
  });
});

describe("paths between components (Maya Shift+double-click)", () => {
  it("edges: adjacent gives the whole loop, distant gives the partial path", () => {
    const plane = createPlane();
    const line = edgeLoopOrdered(plane, edgeAt(plane, [0, 0, 0], [0, 0, 0.1]));
    const [a, b, , , c] = line.edges;
    expect(sorted(edgesBetween(plane, a, b))).toEqual(sorted(line.edges));
    expect(edgesBetween(plane, a, c)).toEqual(line.edges.slice(0, 5));
    expect(edgesBetween(plane, c, a)).toEqual(line.edges.slice(0, 5));
  });

  it("edges: closed loops take the shorter way around", () => {
    const cylinder = createCylinder({ subdivisionsAxis: 12, subdivisionsHeight: 2 });
    const middle = edgesWhere(cylinder, (p, q) => Math.abs(p[1]) < 1e-9 && Math.abs(q[1]) < 1e-9);
    const loop = edgeLoopOrdered(cylinder, middle[0]);
    const path = edgesBetween(cylinder, loop.edges[1], loop.edges[10]);
    expect(sorted(path)).toEqual(sorted([loop.edges[10], loop.edges[11], loop.edges[0], loop.edges[1]]));
  });

  it("edges: ring neighbors give the whole ring, distant ring edges a partial ring", () => {
    const plane = createPlane();
    const ring = edgeRingOrdered(plane, edgeAt(plane, [0, 0, 0], [0, 0, 0.1]));
    expect(sorted(edgesBetween(plane, ring.edges[2], ring.edges[3]))).toEqual(sorted(ring.edges));
    expect(edgesBetween(plane, ring.edges[2], ring.edges[6])).toEqual(ring.edges.slice(2, 7));
  });

  it("edges: otherwise a connected shortest path", () => {
    const plane = createPlane({ subdivisionsWidth: 4, subdivisionsHeight: 4 });
    const from = edgeAt(plane, [-0.5, 0, 0.5], [-0.25, 0, 0.5]);
    const to = edgeAt(plane, [0.25, 0, -0.25], [0.25, 0, -0.5]);
    const path = edgesBetween(plane, from, to);
    expect(path).toContain(from);
    expect(path).toContain(to);
    const topo = topology(plane);
    // A connected chain: every vertex has at most two path edges, exactly two have one.
    const valence = new Map<number, number>();
    for (const e of path) for (const v of [topo.edgeA[e], topo.edgeB[e]]) valence.set(v, (valence.get(v) ?? 0) + 1);
    expect([...valence.values()].filter((x) => x === 1)).toHaveLength(2);
    expect([...valence.values()].every((x) => x <= 2)).toBe(true);
    // Starts at the endpoint nearer the target: Manhattan length 1 + 0.5 + 0.75 + 1 = 3.25 units in quarters.
    const length = path.reduce((s, e) => s + Math.hypot(...[0, 1, 2].map((k) => plane.positions[topo.edgeA[e]][k] - plane.positions[topo.edgeB[e]][k]) as P3), 0);
    expect(length).toBeCloseTo(0.25 * 7, 9);
  });

  it("faces: adjacent gives the whole loop, distant the partial loop", () => {
    const plane = createPlane();
    const topo = topology(plane);
    const e = edgeAt(plane, [0, 0, 0], [0, 0, 0.1]);
    const row = faceLoopAcross(plane, e).faces;
    expect(sorted(facesBetween(plane, row[3], row[4]))).toEqual(sorted(row));
    expect(facesBetween(plane, row[1], row[6])).toEqual(row.slice(1, 7));
    void topo;
    expect(facesBetween(plane, 0, 99)).toEqual([0, 99]);
  });

  it("vertices: adjacent gives the loop, distant the partial loop, else a shortest path", () => {
    const plane = createPlane();
    const line = edgeLoopOrdered(plane, edgeAt(plane, [0, 0, 0], [0, 0, 0.1]));
    const v = line.vertices;
    expect(sorted(verticesBetween(plane, v[3], v[4]))).toEqual(sorted(v));
    expect(verticesBetween(plane, v[2], v[7])).toEqual(v.slice(2, 8));
    const a = vertexAt(plane, [-0.5, 0, 0.5]), b = vertexAt(plane, [0.5, 0, -0.5]);
    const diagonal = verticesBetween(plane, a, b);
    expect(diagonal[0]).toBe(a);
    expect(diagonal.at(-1)).toBe(b);
    expect(diagonal).toHaveLength(21);
    expect(shortestVertexPath(plane, a, a)).toEqual([a]);
    // Unreachable (separate shells) falls back to the two picks.
    const two = appendMesh(plane, { ...plane, positions: plane.positions.map((p) => [p[0] + 5, p[1], p[2]] as P3) }).mesh;
    expect(shortestVertexPath(two, 0, plane.positions.length)).toEqual([0, plane.positions.length]);
    expect(shortestEdgePath(two, 0, topology(plane).edgeCount)).toHaveLength(2);
  });
});

describe("grow, shrink, convert", () => {
  const plane = createPlane({ subdivisionsWidth: 4, subdivisionsHeight: 4 });
  const center = vertexAt(plane, [0, 0, 0]);
  const centerFaces = topology(plane).vertexFaces[center];

  it("grows and shrinks faces through shared vertices", () => {
    const big = createPlane();
    const one = [topology(big).vertexFaces[vertexAt(big, [0, 0, 0])][0]];
    const grown = growComponents(big, "face", one);
    expect(grown).toHaveLength(9);
    expect(shrinkComponents(big, "face", grown)).toEqual(one);
    expect(shrinkComponents(big, "face", growComponents(big, "face", grown))).toEqual(grown);
    // Shrink peels only at the selected/unselected boundary, not at the mesh border.
    expect(shrinkComponents(plane, "face", growComponents(plane, "face", [centerFaces[0]]))).toHaveLength(4);
    const all = allComponents(plane, "face");
    expect(growComponents(plane, "face", all)).toEqual(all);
    // Shrinking the whole plane keeps it (no unselected neighbors).
    expect(shrinkComponents(plane, "face", all)).toEqual(all);
  });

  it("grows and shrinks vertices and edges", () => {
    const grown = growComponents(plane, "vertex", [center]);
    expect(grown).toHaveLength(9);
    expect(shrinkComponents(plane, "vertex", grown)).toEqual([center]);
    // Border vertices never survive a shrink.
    const all = allComponents(plane, "vertex");
    expect(shrinkComponents(plane, "vertex", all)).toHaveLength(9);
    const topo = topology(plane);
    const e = topo.vertexEdges[center][0];
    const edges = growComponents(plane, "edge", [e]);
    expect(edges.length).toBe(7);
    expect(shrinkComponents(plane, "edge", edges)).toEqual([e]);
    expect(shrinkComponents(plane, "edge", [e])).toEqual([]);
    // UVs grow through the faces that use them, and shrink back.
    const f = centerFaces[0];
    const corner = plane.faceUVs[f][plane.faces[f].indexOf(center)];
    const uvGrown = growComponents(plane, "uv", [corner]);
    expect(uvGrown).toEqual(sorted(plane.faceUVs.flatMap((loop) => (loop.includes(corner) ? loop : [])).filter((t, i, a) => a.indexOf(t) === i)));
    expect(shrinkComponents(plane, "uv", uvGrown)).toEqual([corner]);
    const cube = createCube();
    // Growing stays inside the UV shell of a cube patch.
    expect(growComponents(cube, "uv", [cube.faceUVs[0][0]])).toEqual(sorted(cube.faceUVs[0]));
  });

  it("converts between component types", () => {
    const topo = topology(plane);
    const f = centerFaces[0];
    expect(convertComponents(plane, "face", "vertex", [f])).toEqual(sorted(plane.faces[f]));
    expect(convertComponents(plane, "face", "edge", [f])).toEqual(sorted(topo.faceEdges[f]));
    expect(convertComponents(plane, "vertex", "face", [center])).toEqual(sorted(centerFaces));
    expect(convertComponents(plane, "vertex", "edge", [center])).toEqual(sorted(topo.vertexEdges[center]));
    const e = topo.faceEdges[f][0];
    expect(convertComponents(plane, "edge", "vertex", [e])).toEqual(sorted([topo.edgeA[e], topo.edgeB[e]]));
    expect(convertComponents(plane, "edge", "face", [e])).toEqual(sorted(topo.edgeFaces[e]));
    expect(convertComponents(plane, "face", "uv", [f])).toEqual(sorted(plane.faceUVs[f]));
    const uvs = convertComponents(plane, "vertex", "uv", [center]);
    expect(convertComponents(plane, "uv", "vertex", uvs)).toEqual([center]);
    expect(convertComponents(plane, "face", "face", [f, f])).toEqual([f]);
    expect(componentVertices(plane, "object", [1])).toEqual([]);
    // Contained conversion keeps only components whose vertices are all selected.
    expect(containedComponents(plane, "face", plane.faces[f])).toEqual([f]);
    expect(containedComponents(plane, "edge", plane.faces[f])).toEqual(sorted(topo.faceEdges[f]));
    expect(containedComponents(plane, "face", [center])).toEqual([]);
  });
});

describe("borders, shells, uv shells, sanitize", () => {
  it("finds mesh borders and face-set perimeters", () => {
    const plane = createPlane();
    expect(borderEdges(plane, null)).toHaveLength(40);
    expect(borderEdges(createCube(), null)).toEqual([]);
    const cube = createCube();
    expect(borderEdges(cube, [0])).toHaveLength(4);
    expect(borderEdges(cube, [0, 1])).toHaveLength(6);
    expect(borderEdges(cube, range(6))).toEqual([]);
    // A corner face of the plane: its two mesh-border edges are part of its perimeter.
    expect(borderEdges(plane, [0])).toHaveLength(4);
  });

  it("separates shells", () => {
    const cube = createCube();
    const both = appendMesh(cube, appendMesh(cube, cube).mesh).mesh;
    const parts = shells(both);
    expect(parts).toHaveLength(3);
    for (const p of parts) expect(p).toHaveLength(6);
    expect(shellFaces(both, [7])).toEqual(range(6).map((f) => f + 6));
    expect(shellFaces(both, [999])).toEqual([]);
  });

  it("finds connected UV shells", () => {
    const plane = createPlane({ subdivisionsWidth: 3, subdivisionsHeight: 3 });
    expect(uvShell(plane, [0])).toEqual(allComponents(plane, "uv"));
    const cube = createCube();
    // Each cube patch is its own UV piece in the primitive's layout.
    const shell = uvShell(cube, [cube.faceUVs[0][0]]);
    expect(shell).toEqual(sorted(cube.faceUVs[0]));
  });

  it("sanitizes indices after topology changes", () => {
    const cube = createCube();
    expect(sanitizeComponents(cube, "face", [5, 6, -1, 2, 2, 1.5, NaN])).toEqual([2, 5]);
    expect(sanitizeComponents(cube, "edge", [11, 12])).toEqual([11]);
    expect(sanitizeComponents(cube, "vertex", [7, 8])).toEqual([7]);
    expect(sanitizeComponents(cube, "uv", [0, cube.uvs.length])).toEqual([0]);
    expect(invertComponents(cube, "face", [0, 1, 2])).toEqual([3, 4, 5]);
  });
});
