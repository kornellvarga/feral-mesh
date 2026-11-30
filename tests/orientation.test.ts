import { describe, expect, it } from "vitest";
import { conformNormals, deleteFaces, flipFaces } from "../src/core/ops/edit.js";
import { MeshBuilder, faceCenter } from "../src/core/mesh.js";
import { createCube, createPlane, createSphere } from "../src/core/primitives.js";
import { shells } from "../src/core/selection.js";
import { topology } from "../src/core/topology.js";
import { orientationProblems } from "./helpers.js";

const range = (n: number) => [...Array(n).keys()];

describe("conformNormals across crowded edges", () => {
  it("does not let a fin on a cube edge flip the cube, whichever way the fin is wound", () => {
    const cube = createCube();
    const topo = topology(cube);
    const a = topo.edgeA[0], b = topo.edgeB[0];
    const pa = cube.positions[a], pb = cube.positions[b];
    for (const reverse of [false, true]) {
      const builder = new MeshBuilder(cube);
      const c = builder.vertex([pb[0], pb[1] + 2, pb[2]]), d = builder.vertex([pa[0], pa[1] + 2, pa[2]]);
      builder.face(reverse ? [d, c, b, a] : [a, b, c, d]);
      const withFin = builder.build();
      expect(topology(withFin).edgeFaces[topology(withFin).edgeIndex(a, b)]).toHaveLength(3);
      expect(conformNormals(withFin).ids ?? []).toEqual([]);
    }
  });
});

describe("conformNormals on open shells", () => {
  it("flips the minority back and keeps the side most faces face", () => {
    const plane = createPlane({ subdivisionsWidth: 6, subdivisionsHeight: 6 });
    const few = [3, 10, 17];
    const out = conformNormals(flipFaces(plane, few).mesh);
    expect(out.ids?.slice().sort((a, b) => a - b)).toEqual(few);
    expect(out.mesh.faces).toEqual(plane.faces);
  });

  it("leaves an open surface that is consistently wound alone, whichever way it faces", () => {
    const plane = createPlane({ subdivisionsWidth: 4, subdivisionsHeight: 4 });
    const backwards = flipFaces(plane, null).mesh;
    expect(conformNormals(backwards).ids ?? []).toEqual([]);
    // An open half of a sphere, seen from inside, is not turned "outward" either.
    const sphere = createSphere({ subdivisionsAxis: 12, subdivisionsHeight: 8 });
    const cap = deleteFaces(sphere, range(sphere.faces.length).filter((f) => faceCenter(sphere, f)[1] > 0)).mesh;
    expect(shells(cap)).toHaveLength(1);
    const inside = flipFaces(cap, null).mesh;
    expect(orientationProblems(inside)).toEqual([]);
    expect(conformNormals(inside).ids ?? []).toEqual([]);
  });
});
