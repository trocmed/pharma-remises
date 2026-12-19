import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calculerLaboratoire,
  calculerTableauDeBord,
  periodesRistourne,
  conditionsAt,
} from "../js/calc.js";

const lab = {
  id: "L1",
  nom: "Labo Test",
  grille: [
    {
      effet: "2026-01-01",
      remisePct: 10,
      bonusAchat: 10,
      bonusOffert: 1,
      seuil: 100000,
      ristournePct: 2,
      periodicite: 12,
    },
  ],
};

test("remise sur facture = achats HT × taux", () => {
  const purchases = [
    { id: "a", date: "2026-03-01", labId: "L1", produit: "P1", quantite: 10, prixHT: 1000 },
  ];
  const r = calculerLaboratoire(lab, purchases, [], "2026-01-01", "2026-12-31");
  assert.equal(r.achatsHT, 10000);
  assert.equal(r.remise, 1000);
});

test("bonus : 10 achetés + 1 offert, tranches arrondies à l'inférieur", () => {
  // 25 unités : 2 tranches complètes -> 2 unités offertes à 1000 DA
  const purchases = [
    { id: "a", date: "2026-03-01", labId: "L1", produit: "P1", quantite: 15, prixHT: 1000 },
    { id: "b", date: "2026-04-01", labId: "L1", produit: "P1", quantite: 10, prixHT: 1000 },
  ];
  const r = calculerLaboratoire(lab, purchases, [], "2026-01-01", "2026-12-31");
  assert.equal(r.bonusUnites, 2);
  assert.equal(r.bonus, 2000);
});

test("bonus : les produits ne se cumulent pas entre eux", () => {
  const purchases = [
    { id: "a", date: "2026-03-01", labId: "L1", produit: "P1", quantite: 9, prixHT: 1000 },
    { id: "b", date: "2026-03-01", labId: "L1", produit: "P2", quantite: 9, prixHT: 500 },
  ];
  const r = calculerLaboratoire(lab, purchases, [], "2026-01-01", "2026-12-31");
  assert.equal(r.bonusUnites, 0);
  assert.equal(r.bonus, 0);
});

test("ristourne : appliquée seulement si le seuil est atteint", () => {
  const petit = [
    { id: "a", date: "2026-03-01", labId: "L1", produit: "P1", quantite: 50, prixHT: 1000 },
  ];
  const r1 = calculerLaboratoire(lab, petit, [], "2026-01-01", "2026-12-31");
  assert.equal(r1.ristourne, 0);

  const grand = [
    { id: "a", date: "2026-03-01", labId: "L1", produit: "P1", quantite: 200, prixHT: 1000 },
  ];
  const r2 = calculerLaboratoire(lab, grand, [], "2026-01-01", "2026-12-31");
  assert.equal(r2.ristourne, 4000); // 200 000 × 2 %
});

test("total dû, reçu et écart ; statut à réclamer quand écart positif", () => {
  const purchases = [
    { id: "a", date: "2026-03-01", labId: "L1", produit: "P1", quantite: 200, prixHT: 1000 },
  ];
  const receipts = [{ id: "r", date: "2026-05-01", labId: "L1", type: "virement", montant: 5000, reference: "V1" }];
  const r = calculerLaboratoire(lab, purchases, receipts, "2026-01-01", "2026-12-31");
  // remise 20 000 + bonus 20 offerts × 1000 = 20 000 + ristourne 4 000 = 44 000
  assert.equal(r.totalDu, 44000);
  assert.equal(r.recu, 5000);
  assert.equal(r.ecart, 39000);
  assert.equal(r.statut, "À réclamer");
});

test("statut trop perçu quand reçu > dû", () => {
  const receipts = [{ id: "r", date: "2026-05-01", labId: "L1", type: "autre", montant: 500, reference: "" }];
  const r = calculerLaboratoire(lab, [], receipts, "2026-01-01", "2026-12-31");
  assert.equal(r.ecart, -500);
  assert.equal(r.statut, "Trop perçu");
});

test("une nouvelle version de grille ne change pas les achats antérieurs", () => {
  const evolue = {
    ...lab,
    grille: [
      ...lab.grille,
      { effet: "2026-07-01", remisePct: 15, bonusAchat: 10, bonusOffert: 1, seuil: 100000, ristournePct: 2, periodicite: 12 },
    ],
  };
  const purchases = [
    { id: "a", date: "2026-03-01", labId: "L1", produit: "P1", quantite: 10, prixHT: 1000 },
    { id: "b", date: "2026-08-01", labId: "L1", produit: "P1", quantite: 10, prixHT: 1000 },
  ];
  const r = calculerLaboratoire(evolue, purchases, [], "2026-01-01", "2026-12-31");
  assert.equal(r.remise, 1000 + 1500);
  assert.equal(conditionsAt(evolue, "2026-03-01").remisePct, 10);
  assert.equal(conditionsAt(evolue, "2026-08-01").remisePct, 15);
});

test("périodes de ristourne : trimestrielle sur une année", () => {
  const p = periodesRistourne("2026-01-01", "2026-12-31", 3);
  assert.equal(p.length, 4);
  assert.deepEqual(p[0], { debut: "2026-01-01", fin: "2026-03-31", debutBrut: "2026-01-01" });
  assert.equal(p[3].fin, "2026-12-31");
});

test("tableau de bord : totaux cohérents", () => {
  const labs = [lab, { ...lab, id: "L2", nom: "Labo 2" }];
  const purchases = [
    { id: "a", date: "2026-03-01", labId: "L1", produit: "P1", quantite: 10, prixHT: 1000 },
    { id: "b", date: "2026-03-01", labId: "L2", produit: "P9", quantite: 10, prixHT: 2000 },
  ];
  const t = calculerTableauDeBord(labs, purchases, [], "2026-01-01", "2026-12-31");
  assert.equal(t.totaux.achatsHT, 30000);
  assert.equal(t.totaux.remise, 3000);
  assert.equal(t.lignes.length, 2);
});

test("montants arrondis à 0,01 DA", () => {
  const purchases = [
    { id: "a", date: "2026-03-01", labId: "L1", produit: "P1", quantite: 3, prixHT: 333.33 },
  ];
  const r = calculerLaboratoire(lab, purchases, [], "2026-01-01", "2026-12-31");
  // 3 × 333,33 = 999,99 HT ; remise 10 % = 99,999 -> arrondi 100,00
  assert.equal(r.achatsHT, 999.99);
  assert.equal(r.remise, 100);
});
