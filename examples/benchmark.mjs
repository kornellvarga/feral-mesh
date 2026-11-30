// Times each repair step on a generated-mesh stand-in: a UV sphere as triangle soup (default 400 x 250, about 200k
// triangles) with a missing quad and a stray triangle. Run after `npm run build`:
//   node examples/benchmark.mjs [widthSegments] [heightSegments]
import * as THREE from "three";
import {
  cleanupMesh, conformNormals, dedupeFaces, findJunk, inspectMesh, mendLoops, mergeByDistance, meshBounds, repairMesh,
  smallHoles, vec,
} from "feral-mesh";
import { fromBufferGeometry } from "feral-mesh/three";

const [width = 400, height = 250] = process.argv.slice(2).map(Number);
const soup = Array.from(new THREE.SphereGeometry(1, width, height).toNonIndexed().getAttribute("position").array);
soup.splice(9 * Math.floor(soup.length / 18), 18); // a hole
soup.push(4, 4, 4, 4.1, 4, 4, 4, 4.1, 4); // a stray triangle
const geometry = new THREE.BufferGeometry();
geometry.setAttribute("position", new THREE.Float32BufferAttribute(soup, 3));

const time = (label, run) => {
  const started = performance.now();
  const result = run();
  console.log(`${label.padEnd(12)} ${String(Math.round(performance.now() - started)).padStart(6)} ms`);
  return result;
};

let mesh = time("import", () => fromBufferGeometry(geometry));
console.log(`${mesh.faces.length} faces, ${mesh.positions.length} vertices`);
time("inspect", () => inspectMesh(mesh));
mesh = time("weld", () => mergeByDistance(mesh, mesh.positions.map((_, v) => v), 1e-6 * vec.len(meshBounds(mesh.positions).size)).mesh);
mesh = time("clean", () => cleanupMesh(dedupeFaces(mesh)).mesh);
time("findJunk", () => findJunk(mesh));
const loops = time("smallHoles", () => smallHoles(mesh, 16));
mesh = time("mend", () => mendLoops(mesh, loops.map((loop) => loop.vertices)).mesh);
time("conform", () => conformNormals(mesh));
const { report } = time("repairMesh", () => repairMesh(fromBufferGeometry(geometry)));
console.log(`closed after repair: ${report.after.closed}, junk faces: ${report.junk.faces}, holes mended: ${report.holes.mended}`);
