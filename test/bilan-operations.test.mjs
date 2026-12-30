import { test } from "node:test";
import assert from "node:assert/strict";
import { calculerTableauDeBord, TYPES_REMISE } from "../js/calc.js";

const lab = { id: "L1", nom: "Labo", grille: [] };

test("le bilan inclut les remises des opérations de la période", () => {
  const ops = [
    { labId: "L1", date: "2026-03-01", montantRemise: 40000, montantRecu: 30000 },
    { labId: "L1", date: "2025-03-01", montantRemise: 99999, montantRecu: 0 }, // hors période
  ];
  const t = calculerTableauDeBord([lab], [], [], "2026-01-01", "2026-12-31", ops);
  const l = t.lignes[0];
  assert.equal(l.operations.attendu, 40000);
  assert.equal(l.totalDu, 40000);
  assert.equal(l.recu, 30000);
  assert.equal(l.ecart, 10000);
  assert.equal(l.statut, "À réclamer");
  assert.equal(t.totaux.operations, 40000);
});

test("sans opération, le bilan est inchangé", () => {
  const t = calculerTableauDeBord([lab], [], [], "2026-01-01", "2026-12-31");
  assert.equal(t.lignes[0].totalDu, 0);
  assert.equal(t.lignes[0].operations.attendu, 0);
});

test("bon d'achat est un type de remise proposé", () => {
  assert.equal(TYPES_REMISE.bon_achat, "Bon d'achat");
});
