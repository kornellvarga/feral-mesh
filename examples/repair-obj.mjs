// Repair an OBJ file from the command line and print what changed. Run after `npm run build`:
//   node examples/repair-obj.mjs input.obj [output.obj] [--junk-faces N] [--crumbs] [--holes N] [--quads]
import { readFileSync, writeFileSync } from "node:fs";
import { appendMesh, parseObj, repairMesh, writeObj } from "feral-mesh";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
const files = args.filter((arg, i) => !arg.startsWith("--") && !args[i - 1]?.startsWith("--junk") && !args[i - 1]?.startsWith("--holes"));
const [input, output = input?.replace(/\.obj$/i, "") + ".repaired.obj"] = files;
if (!input) {
  console.error("usage: node examples/repair-obj.mjs input.obj [output.obj] [--junk-faces N] [--crumbs] [--holes N] [--quads]");
  process.exit(1);
}

const objects = parseObj(readFileSync(input, "utf8"));
if (!objects.length) throw new Error(`${input} has no faces.`);
const mesh = objects.map((o) => o.mesh).reduce((all, next) => appendMesh(all, next).mesh);
const { mesh: repaired, report } = repairMesh(mesh, {
  junk: { looseFaces: value("--junk-faces", 3), kinds: ["loose", "hanging", "fin", ...(flag("--crumbs") ? ["crumbs"] : [])] },
  maxHoleEdges: value("--holes", 16),
  quadrangulate: flag("--quads") ? 30 : false,
});
writeFileSync(output, writeObj(repaired, { header: [`repaired from ${input} with feral-mesh`] }));

const row = (label, key) => `${label.padEnd(18)} ${String(report.before[key]).padStart(8)} ${String(report.after[key]).padStart(8)}`;
console.log(["", `${"".padEnd(18)}   before    after`, row("faces", "faces"), row("pieces", "shells"), row("holes / rims", "holes"),
  row("crowded edges", "nonManifoldEdges"), row("degenerate faces", "degenerateFaces"), row("closed", "closed")].join("\n"));
console.log(`\nwelded ${report.welded} vertices, cleaned ${report.cleanedFaces} faces, removed ${report.junk.faces} junk faces, ` +
  `mended ${report.holes.mended} holes, flipped ${report.flippedFaces} faces\nwrote ${output}`);
