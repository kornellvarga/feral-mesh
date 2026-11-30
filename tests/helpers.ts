import type { Mesh } from "../src/core/mesh.js";
import { validateMesh } from "../src/core/mesh.js";
import { topology } from "../src/core/topology.js";

/** Signed volume (positive when faces wind outward). */
export function signedVolume(mesh: Mesh): number {
  let volume = 0;
  for (const face of mesh.faces) {
    const a = mesh.positions[face[0]];
    for (let i = 1; i < face.length - 1; i++) {
      const b = mesh.positions[face[i]], c = mesh.positions[face[i + 1]];
      volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
  }
  return volume;
}

/** Every interior edge is used once in each direction; returns problems. */
export function orientationProblems(mesh: Mesh): string[] {
  const directed = new Map<string, number>();
  for (const face of mesh.faces) for (let i = 0; i < face.length; i++) {
    const key = `${face[i]}>${face[(i + 1) % face.length]}`;
    directed.set(key, (directed.get(key) ?? 0) + 1);
  }
  const problems: string[] = [];
  for (const [key, count] of directed) if (count > 1) problems.push(`Directed edge ${key} used ${count} times.`);
  return problems;
}

export function isClosed(mesh: Mesh): boolean {
  const topo = topology(mesh);
  return topo.edgeFaces.every((faces) => faces.length === 2);
}

export function expectHealthy(mesh: Mesh, { closed = false }: { closed?: boolean } = {}) {
  const problems = [...validateMesh(mesh), ...orientationProblems(mesh)];
  if (closed && !isClosed(mesh)) problems.push("Mesh is not closed.");
  if (closed && signedVolume(mesh) <= 0) problems.push(`Mesh volume is not positive (${signedVolume(mesh)}).`);
  return problems;
}

// ---------------------------------------------------------------------------
// Additional helpers for operation tests (additive; existing helpers unchanged).

type P3 = [number, number, number];

/** Edge index between two vertices (or -1). */
export function edgeOf(mesh: Mesh, a: number, b: number): number {
  return topology(mesh).edgeIndex(a, b);
}

/** Newell normal of face f (unit). */
export function normalOf(mesh: Mesh, f: number): P3 {
  const pts = mesh.faces[f].map((v) => mesh.positions[v]);
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    x += (a[1] - b[1]) * (a[2] + b[2]); y += (a[2] - b[2]) * (a[0] + b[0]); z += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

export function centerOf(mesh: Mesh, f: number): P3 {
  return centroidOf(mesh.faces[f].map((v) => mesh.positions[v]));
}

export function centroidOf(points: ArrayLike<P3> & Iterable<P3>): P3 {
  let x = 0, y = 0, z = 0, n = 0;
  for (const p of points) { x += p[0]; y += p[1]; z += p[2]; n++; }
  return [x / n, y / n, z / n];
}

/** First face whose normal points along `n` (within tolerance), or -1. */
export function faceByNormal(mesh: Mesh, n: P3, tolerance = 1e-6): number {
  return mesh.faces.findIndex((_, f) => { const m = normalOf(mesh, f); return m[0] * n[0] + m[1] * n[1] + m[2] * n[2] > 1 - tolerance; });
}

export function facesByNormal(mesh: Mesh, n: P3, tolerance = 1e-6): number[] {
  return mesh.faces.map((_, f) => f).filter((f) => { const m = normalOf(mesh, f); return m[0] * n[0] + m[1] * n[1] + m[2] * n[2] > 1 - tolerance; });
}

/** Vertex at a position (or -1). */
export function vertexAt(mesh: Mesh, p: P3, eps = 1e-6): number {
  return mesh.positions.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < eps);
}

export const distance = (a: P3, b: P3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Number of edge-connected face shells. */
export function shellCount(mesh: Mesh): number {
  const topo = topology(mesh);
  const seen = new Uint8Array(mesh.faces.length);
  let count = 0;
  for (let s = 0; s < mesh.faces.length; s++) {
    if (seen[s]) continue;
    count++;
    const stack = [s]; seen[s] = 1;
    while (stack.length) {
      const f = stack.pop()!;
      for (const e of topo.faceEdges[f]) for (const g of topo.edgeFaces[e]) if (!seen[g]) { seen[g] = 1; stack.push(g); }
    }
  }
  return count;
}

/** Vertices no face references. */
export function unusedVertexCount(mesh: Mesh): number {
  const used = new Uint8Array(mesh.positions.length);
  for (const face of mesh.faces) for (const v of face) used[v] = 1;
  return used.reduce((s, x) => s + (x ? 0 : 1), 0);
}

/** Every face corner's UV index is valid and the UV is finite. */
export function uvProblems(mesh: Mesh): string[] {
  const problems: string[] = [];
  mesh.faceUVs.forEach((loop, f) => {
    if (loop.length !== mesh.faces[f].length) problems.push(`Face ${f} UV loop length differs.`);
    for (const t of loop) if (!(Number.isInteger(t) && t >= 0 && t < mesh.uvs.length) || !mesh.uvs[t].every(Number.isFinite)) problems.push(`Face ${f} has bad UV ${t}.`);
  });
  return problems;
}

/** Face count by vertex count, e.g. {3: 2, 4: 10}. */
export function faceSizes(mesh: Mesh): Record<number, number> {
  const out: Record<number, number> = {};
  for (const face of mesh.faces) out[face.length] = (out[face.length] ?? 0) + 1;
  return out;
}

/** Max distance of the points from their best plane through `origin` with normal `n`. */
export function planeDeviation(points: P3[], origin: P3, n: P3): number {
  return Math.max(...points.map((p) => Math.abs((p[0] - origin[0]) * n[0] + (p[1] - origin[1]) * n[1] + (p[2] - origin[2]) * n[2])));
}

/** Deterministic pseudo-random sequence in [0, 1). */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
