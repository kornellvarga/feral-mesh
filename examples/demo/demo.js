import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  appendMesh, cleanupMesh, dedupeFaces, deleteFaces, extractFaces, findJunk, inspectMesh, meshBounds, mergeByDistance,
  parseObj, repairMesh, topology, vec, writeObj,
} from "feral-mesh";
import { fromObject3D, toBufferGeometry } from "feral-mesh/three";

const $ = (id) => document.getElementById(id);
const canvas = $("canvas");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setScissorTest(true);
const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
const controls = new OrbitControls(camera, canvas);
const scenes = { input: makeScene(), repaired: makeScene() };
let input = null;
let repaired = null;

function makeScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1b1e22);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(2, 3, 4);
  scene.add(sun);
  scene.userData.content = new THREE.Group();
  scene.add(scene.userData.content);
  return scene;
}

const surface = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, side: THREE.DoubleSide, flatShading: false });

/** Edges with one face (open rims) and with three or more (crowded) as line segments. */
function edgeLines(mesh, test, color) {
  const topo = topology(mesh);
  const points = [];
  for (let e = 0; e < topo.edgeCount; e++) {
    if (!test(topo.edgeFaces[e].length)) continue;
    points.push(...mesh.positions[topo.edgeA[e]], ...mesh.positions[topo.edgeB[e]]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
}

function show(scene, parts) {
  const group = scene.userData.content;
  for (const child of [...group.children]) { group.remove(child); child.geometry?.dispose(); }
  for (const part of parts) group.add(part);
}

/** What repairMesh sees before it removes junk: the welded, cleaned mesh, split into body and junk. */
function previewInput(mesh, options) {
  let prepared = mesh;
  if (options.weldDistance !== false) {
    const distance = 1e-6 * vec.len(meshBounds(mesh.positions).size);
    prepared = mergeByDistance(prepared, prepared.positions.map((_, v) => v), distance).mesh;
  }
  prepared = cleanupMesh(dedupeFaces(prepared)).mesh;
  const junk = options.junk === false ? [] : [...new Set(findJunk(prepared, options.junk).flatMap((flap) => flap.faces))];
  const parts = [new THREE.Mesh(toBufferGeometry(junk.length ? deleteFaces(prepared, junk).mesh : prepared), surface(0xb8bec6))];
  if (junk.length) parts.push(new THREE.Mesh(toBufferGeometry(extractFaces(prepared, junk)), surface(0xff5a4e)));
  parts.push(edgeLines(prepared, (n) => n === 1, 0xffd34e), edgeLines(prepared, (n) => n > 2, 0xd36bff));
  show(scenes.input, parts);
}

function readOptions() {
  return {
    weldDistance: $("weld").checked ? undefined : false,
    junk: $("junk").checked
      ? { looseFaces: Number($("looseFaces").value), kinds: ["loose", "hanging", "fin", ...($("crumbs").checked ? ["crumbs"] : [])] }
      : false,
    maxHoleEdges: $("holes").checked ? Number($("maxHoleEdges").value) : false,
    normals: $("normals").checked,
    quadrangulate: $("quads").checked ? 30 : false,
  };
}

function runRepair() {
  if (!input) return;
  const options = readOptions();
  previewInput(input, options);
  const started = performance.now();
  const result = repairMesh(input, options);
  const ms = performance.now() - started;
  repaired = result.mesh;
  show(scenes.repaired, [new THREE.Mesh(toBufferGeometry(repaired), surface(0xb8d6c6)), edgeLines(repaired, (n) => n === 1, 0xffd34e), edgeLines(repaired, (n) => n > 2, 0xd36bff)]);
  renderReport(result.report, ms);
  $("obj").disabled = $("glb").disabled = false;
}

function renderReport(report, ms) {
  const rows = [["vertices", "vertices"], ["faces", "faces"], ["pieces", "shells"], ["holes / open rims", "holes"], ["open edges", "borderEdges"], ["crowded edges", "nonManifoldEdges"], ["degenerate faces", "degenerateFaces"], ["duplicate faces", "duplicateFaces"], ["closed", "closed"]];
  const kinds = Object.entries(report.junk.byKind).map(([kind, n]) => `${n} ${kind}`).join(", ") || "none";
  $("report").hidden = false;
  $("report").innerHTML = `
    <table>
      <tr><th></th><th>before</th><th>after</th></tr>
      ${rows.map(([label, key]) => `<tr><td>${label}</td><td>${report.before[key]}</td><td>${report.after[key]}</td></tr>`).join("")}
    </table>
    <p>Welded ${report.welded} vertices · cleaned ${report.cleanedFaces} faces · junk ${report.junk.faces} faces (${kinds}) ·
      mended ${report.holes.mended} holes with ${report.holes.faces} faces · flipped ${report.flippedFaces} faces · ${ms.toFixed(0)} ms</p>`;
}

function frame(mesh) {
  const { center, size } = meshBounds(mesh.positions);
  const radius = Math.max(vec.len(size) / 2, 1e-6);
  controls.target.set(...center);
  camera.position.set(center[0] + radius * 1.2, center[1] + radius * 0.8, center[2] + radius * 2.2);
  camera.near = radius / 100;
  camera.far = radius * 100;
  camera.updateProjectionMatrix();
  controls.update();
}

async function load(name, data) {
  $("drop").hidden = true;
  if (/\.obj$/i.test(name)) {
    const text = typeof data === "string" ? data : new TextDecoder().decode(data);
    input = parseObj(text).map((o) => o.mesh).reduce((all, mesh) => appendMesh(all, mesh).mesh);
  } else {
    const gltf = await new GLTFLoader().parseAsync(data, "");
    input = fromObject3D(gltf.scene);
  }
  console.info("loaded", name, inspectMesh(input));
  frame(input);
  $("run").disabled = false;
  runRepair();
}

function download(name, blob) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

$("run").onclick = runRepair;
$("file").onchange = async (event) => {
  const file = event.target.files?.[0];
  if (file) await load(file.name, await file.arrayBuffer());
};
$("obj").onclick = () => repaired && download("repaired.obj", new Blob([writeObj(repaired)], { type: "text/plain" }));
$("glb").onclick = async () => {
  if (!repaired) return;
  const result = await new GLTFExporter().parseAsync(new THREE.Mesh(toBufferGeometry(repaired), surface(0xb8bec6)), { binary: true });
  download("repaired.glb", new Blob([result], { type: "model/gltf-binary" }));
};
$("view").addEventListener("dragover", (event) => event.preventDefault());
$("view").addEventListener("drop", async (event) => {
  event.preventDefault();
  const file = event.dataTransfer?.files?.[0];
  if (file) await load(file.name, await file.arrayBuffer());
});

const src = new URLSearchParams(location.search).get("src");
if (src) fetch(src).then((response) => response.arrayBuffer()).then((data) => load(src, data));

function render() {
  const { clientWidth: width, clientHeight: height } = canvas;
  if (canvas.width !== Math.floor(width * renderer.getPixelRatio()) || canvas.height !== Math.floor(height * renderer.getPixelRatio())) {
    renderer.setSize(width, height, false);
  }
  // Side by side on wide screens; input on top and repaired below on narrow ones (viewport y counts from the bottom).
  const stacked = width <= 700;
  const halves = stacked
    ? [[scenes.input, 0, Math.ceil(height / 2), width, Math.floor(height / 2)], [scenes.repaired, 0, 0, width, Math.ceil(height / 2)]]
    : [[scenes.input, 0, 0, Math.floor(width / 2), height], [scenes.repaired, Math.floor(width / 2), 0, width - Math.floor(width / 2), height]];
  for (const [scene, x, y, w, h] of halves) {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setViewport(x, y, w, h);
    renderer.setScissor(x, y, w, h);
    renderer.render(scene, camera);
  }
  requestAnimationFrame(render);
}
render();
