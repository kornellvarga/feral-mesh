import * as THREE from "three";
import { ADDITION, Brush, Evaluator, INTERSECTION, SUBTRACTION } from "three-bvh-csg";
import { compactMesh, DEFAULT_MATERIAL, triangulatePolygon, type Mesh } from "../core/mesh.js";
import { dedupeFaces, fixTJunctions, mergeCoplanar } from "../core/ops/cleanup.js";
import type { V2 } from "../core/vec.js";

/*
 * Booleans through three-bvh-csg (an optional peer dependency): `import { booleanMeshes } from "feral-mesh/csg"`.
 * The result is welded back into a polygon mesh, watertight, with coplanar triangles merged into polygons.
 */

export type BooleanOp = "union" | "difference" | "intersection";

/** World-space triangle geometry with one draw group per material (material name = id). */
function brushFor(mesh: Mesh, matrix: THREE.Matrix4, materials: Map<string, THREE.Material>): Brush {
  const positions: number[] = [], uvs: number[] = [];
  const geometry = new THREE.BufferGeometry();
  const byMaterial = new Map<string, number[][]>();
  mesh.faces.forEach((face, f) => {
    const tris = triangulatePolygon(face.map((v) => mesh.positions[v]));
    const list = byMaterial.get(mesh.faceMaterials[f]) ?? [];
    for (const t of tris) list.push([f, ...t]);
    byMaterial.set(mesh.faceMaterials[f], list);
  });
  const flip = matrix.determinant() < 0;
  const p = new THREE.Vector3();
  const groupMaterials: THREE.Material[] = [];
  let start = 0;
  for (const [id, tris] of byMaterial) {
    for (const [f, a, b, c] of tris) {
      const corners = flip ? [a, c, b] : [a, b, c];
      for (const k of corners) {
        p.set(...mesh.positions[mesh.faces[f][k]]).applyMatrix4(matrix);
        positions.push(p.x, p.y, p.z);
        uvs.push(...mesh.uvs[mesh.faceUVs[f][k]]);
      }
    }
    let material = materials.get(id);
    if (!material) { material = new THREE.MeshBasicMaterial({ name: id }); materials.set(id, material); }
    geometry.addGroup(start, tris.length * 3, groupMaterials.length);
    groupMaterials.push(material);
    start += tris.length * 3;
  }
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  const brush = new Brush(geometry, groupMaterials);
  brush.updateMatrixWorld();
  return brush;
}

/** Weld a triangle soup back into a polygon mesh, keeping UVs and materials. */
function brushToMesh(brush: Brush): Mesh {
  const g = brush.geometry;
  const position = g.getAttribute("position") as THREE.BufferAttribute;
  const uv = g.getAttribute("uv") as THREE.BufferAttribute | undefined;
  const index = g.index;
  const count = index ? index.count : position.count;
  const materials = (Array.isArray(brush.material) ? brush.material : [brush.material]) as THREE.Material[];
  const materialAt = (corner: number) => {
    for (const group of g.groups) if (corner >= group.start && corner < group.start + group.count) return materials[group.materialIndex ?? 0]?.name || DEFAULT_MATERIAL;
    return materials[0]?.name || DEFAULT_MATERIAL;
  };
  const weld = new Map<string, number>(), uvKey = new Map<string, number>();
  const out: Mesh = { positions: [], faces: [], faceUVs: [], uvs: [], faceMaterials: [], smoothAngle: 30 };
  const corner = (i: number) => {
    const vi = index ? index.getX(i) : i;
    const x = position.getX(vi), y = position.getY(vi), z = position.getZ(vi);
    const key = `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;
    let v = weld.get(key);
    if (v === undefined) { v = out.positions.push([x, y, z]) - 1; weld.set(key, v); }
    const t: V2 = uv ? [uv.getX(vi), uv.getY(vi)] : [0, 0];
    const tk = `${v}|${t[0].toFixed(5)},${t[1].toFixed(5)}`;
    let ti = uvKey.get(tk);
    if (ti === undefined) { ti = out.uvs.push(t) - 1; uvKey.set(tk, ti); }
    return [v, ti] as const;
  };
  for (let i = 0; i + 2 < count; i += 3) {
    const c = [corner(i), corner(i + 1), corner(i + 2)];
    const loop = c.map((x) => x[0]);
    if (new Set(loop).size < 3) continue;
    out.faces.push(loop); out.faceUVs.push(c.map((x) => x[1])); out.faceMaterials.push(materialAt(i));
  }
  return out;
}

/**
 * Union, difference or intersection of two or more meshes. Each input is a mesh with the matrix that places it;
 * the result is in that shared space. Order matters for difference: the first minus the rest.
 */
export function booleanMeshes(inputs: Array<{ mesh: Mesh; matrix: THREE.Matrix4 }>, op: BooleanOp): Mesh {
  if (inputs.length < 2) throw new Error("booleanMeshes needs two or more inputs.");
  const materials = new Map<string, THREE.Material>();
  const evaluator = new Evaluator();
  evaluator.attributes = ["position", "uv", "normal"];
  evaluator.useGroups = true;
  const operation = op === "union" ? ADDITION : op === "difference" ? SUBTRACTION : INTERSECTION;
  let result = brushFor(inputs[0].mesh, inputs[0].matrix, materials);
  for (const input of inputs.slice(1)) {
    result = evaluator.evaluate(result, brushFor(input.mesh, input.matrix, materials), operation);
    result.updateMatrixWorld();
  }
  const mesh = compactMesh(mergeCoplanar(dedupeFaces(fixTJunctions(dedupeFaces(brushToMesh(result)))))).mesh;
  if (!mesh.faces.length) throw new Error("The boolean result is empty.");
  return { ...mesh, smoothAngle: Math.min(...inputs.map((i) => i.mesh.smoothAngle)) };
}

