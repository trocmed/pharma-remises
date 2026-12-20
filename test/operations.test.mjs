import { test } from "node:test";
import assert from "node:assert/strict";
import { alertesOperation, realisationConvention, ecartOperation, addMonths } from "../js/calc.js";

test("alertes : orange si non reçue, rouge si facture non envoyée", () => {
  assert.deepEqual(alertesOperation({ recue: false, factureEnvoyee: false }), { orange: true, rouge: true });
  assert.deepEqual(alertesOperation({ recue: true, factureEnvoyee: true }), { orange: false, rouge: false });
});

test("convention : réalisation sur la période de périodicité", () => {
  const op = { labId: "L1", date: "2026-01-01", periodicite: 3, objectif: 100000 };
  const achats = [
    { labId: "L1", date: "2026-02-10", quantite: 50, prixHT: 1000 }, // 50 000
    { labId: "L1", date: "2026-04-01", quantite: 99, prixHT: 1000 }, // hors période
    { labId: "L2", date: "2026-02-10", quantite: 10, prixHT: 1000 }, // autre laboratoire
  ];
  const r = realisationConvention(op, achats);
  assert.equal(r.debut, "2026-01-01");
  assert.equal(r.fin, "2026-03-31");
  assert.equal(r.realise, 50000);
  assert.equal(r.pourcentage, 50);
});

test("convention : objectif nul ne provoque pas de division par zéro", () => {
  assert.equal(realisationConvention({ labId: "L1", date: "2026-01-01", periodicite: 12, objectif: 0 }, []).pourcentage, 0);
});

test("écart d'une opération : attendu − reçu", () => {
  assert.equal(ecartOperation({ montantRemise: 10000, montantRecu: 7500 }), 2500);
  assert.equal(ecartOperation({ montantRemise: 10000 }), 10000);
});

test("addMonths : fin de mois et passage d'année", () => {
  assert.equal(addMonths("2026-11-01", 3), "2027-02-01");
});
