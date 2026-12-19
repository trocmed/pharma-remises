import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(readFileSync(join(here, "..", "data", "nomenclature.json"), "utf-8"));

test("nomenclature : nombre de médicaments et de laboratoires conforme à la source", () => {
  assert.equal(data.produits.length, 5425);
  assert.equal(data.laboratoires.length, 537);
});

test("nomenclature : chaque médicament a le bon nombre de champs", () => {
  assert.equal(data.champs.length, 8);
  for (const p of data.produits) assert.equal(p.length, 8);
});

test("nomenclature : tous les laboratoires des médicaments figurent dans la liste", () => {
  const liste = new Set(data.laboratoires);
  for (const p of data.produits) {
    if (p[6]) assert.ok(liste.has(p[6]), `laboratoire absent : ${p[6]}`);
  }
});
