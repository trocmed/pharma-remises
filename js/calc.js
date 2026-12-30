// Moteur de calcul des remises, bonus et ristournes (cahier des charges, section 4).
// Fonctions pures : aucune dépendance au navigateur, testables avec `node --test`.
//
// Conventions :
// - Dates au format ISO "AAAA-MM-JJ" (la comparaison de chaînes est alors chronologique).
// - Montants en dinars algériens (DA), arrondis à 0,01 DA.
//
// Modèle attendu :
//   lab = { id, nom, grille: [ { effet, remisePct, bonusAchat, bonusOffert, seuil, ristournePct, periodicite } ] }
//   purchase = { id, date, labId, produit, quantite, prixHT, facture }
//   receipt  = { id, date, labId, type, montant, reference }

export const TYPES_REMISE_RECUE = {
  avoir: "Avoir",
  virement: "Virement",
  produits_gratuits: "Produits gratuits",
  autre: "Autre",
};

export const STATUTS = {
  solde: "Soldé",
  a_reclamer: "À réclamer",
  trop_per: "Trop perçu",
};

export function round2(x) {
  return Math.round((x + Number.EPSILON) * 100) / 100;
}

function addDays(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function addMonths(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, d)).toISOString().slice(0, 10);
}

// Condition applicable à une date : la version dont la date d'effet est la plus récente
// sans dépasser la date. Si la date précède toutes les versions, on prend la première.
export function conditionsAt(lab, date) {
  const grille = [...(lab.grille || [])].sort((a, b) => (a.effet < b.effet ? -1 : 1));
  if (grille.length === 0) return null;
  let applicable = grille[0];
  for (const v of grille) {
    if (v.effet <= date) applicable = v;
  }
  return applicable;
}

// Découpe [from, to] en périodes de ristourne ancrées au 1er janvier de l'année de `from`.
// Retourne des couples { debut, fin } inclus, bornés à [from, to].
export function periodesRistourne(from, to, periodiciteMois) {
  const m = Math.max(1, Math.min(12, Number(periodiciteMois) || 12));
  const annee = from.slice(0, 4);
  let debut = `${annee}-01-01`;
  const out = [];
  while (debut <= to) {
    const finBrute = addDays(addMonths(debut, m), -1);
    if (finBrute >= from) {
      out.push({
        debut: debut > from ? debut : from,
        fin: finBrute < to ? finBrute : to,
        debutBrut: debut,
      });
    }
    debut = addMonths(debut, m);
  }
  return out;
}

function montantHT(p) {
  return round2(Number(p.quantite) * Number(p.prixHT));
}

// Calcule les remises d'un laboratoire sur une plage de dates.
export function calculerLaboratoire(lab, purchases, receipts, from, to) {
  const achats = purchases.filter((p) => p.labId === lab.id && p.date >= from && p.date <= to);
  const recus = receipts.filter((r) => r.labId === lab.id && r.date >= from && r.date <= to);

  // 1. Remise sur facture : achats HT × taux, appliqué selon la condition en vigueur à la date d'achat.
  let remise = 0;
  for (const p of achats) {
    const c = conditionsAt(lab, p.date);
    if (c) remise += montantHT(p) * (Number(c.remisePct) || 0) / 100;
  }

  // 2. Bonus en produits gratuits : par produit et par version de condition,
  //    tranches = floor(quantité / nombre acheté), gratuits = tranches × nombre offert × prix unitaire.
  const groupes = new Map();
  for (const p of achats) {
    const c = conditionsAt(lab, p.date);
    if (!c || !c.bonusAchat || !c.bonusOffert) continue;
    const cle = `${c.effet}|${p.produit}`;
    if (!groupes.has(cle)) groupes.set(cle, { c, quantite: 0, prix: 0 });
    const g = groupes.get(cle);
    g.quantite += Number(p.quantite);
    g.prix = Number(p.prixHT); // dernier prix unitaire connu pour le produit
  }
  let bonus = 0;
  let bonusUnites = 0;
  for (const { c, quantite, prix } of groupes.values()) {
    const tranches = Math.floor(quantite / Number(c.bonusAchat));
    const offerts = tranches * Number(c.bonusOffert);
    bonusUnites += offerts;
    bonus += offerts * prix;
  }

  // 3. Ristourne : par période du laboratoire, achats HT × taux si le seuil est atteint.
  let ristourne = 0;
  const detailsPeriodes = [];
  const periodicite = lab.grille && lab.grille.length
    ? conditionsAt(lab, from)?.periodicite ?? 12
    : 12;
  for (const per of periodesRistourne(from, to, periodicite)) {
    const c = conditionsAt(lab, per.debut);
    if (!c) continue;
    const ht = achats
      .filter((p) => p.date >= per.debut && p.date <= per.fin)
      .reduce((s, p) => s + montantHT(p), 0);
    const seuil = Number(c.seuil) || 0;
    const montant = ht >= seuil && ht > 0 ? round2(ht * (Number(c.ristournePct) || 0) / 100) : 0;
    ristourne += montant;
    detailsPeriodes.push({ debut: per.debut, fin: per.fin, ht: round2(ht), seuil, atteint: ht >= seuil && ht > 0, montant });
  }

  const remiseR = round2(remise);
  const bonusR = round2(bonus);
  const ristourneR = round2(ristourne);
  const totalDu = round2(remiseR + bonusR + ristourneR);
  const recu = round2(recus.reduce((s, r) => s + Number(r.montant), 0));
  const ecart = round2(totalDu - recu);

  let statut = STATUTS.solde;
  if (ecart > 0) statut = STATUTS.a_reclamer;
  else if (ecart < 0) statut = STATUTS.trop_per;

  return {
    labId: lab.id,
    nom: lab.nom,
    achatsHT: round2(achats.reduce((s, p) => s + montantHT(p), 0)),
    remise: remiseR,
    bonus: bonusR,
    bonusUnites,
    ristourne: ristourneR,
    totalDu,
    recu,
    ecart,
    statut,
    periodes: detailsPeriodes,
  };
}

// Ajoute au calcul d'un laboratoire les remises des opérations (offres et conventions) de la période :
// remise attendue dans « dû », remise reçue dans « reçu ». L'écart et le statut sont recalculés.
export function inclureOperations(ligne, operations, from, to) {
  const ops = operations.filter((o) => o.labId === ligne.labId && o.date >= from && o.date <= to);
  const attendu = round2(ops.reduce((s, o) => s + Number(o.montantRemise || 0), 0));
  const recuOps = round2(ops.reduce((s, o) => s + Number(o.montantRecu || 0), 0));
  const totalDu = round2(ligne.totalDu + attendu);
  const recu = round2(ligne.recu + recuOps);
  const ecart = round2(totalDu - recu);
  let statut = STATUTS.solde;
  if (ecart > 0) statut = STATUTS.a_reclamer;
  else if (ecart < 0) statut = STATUTS.trop_per;
  return { ...ligne, operations: { attendu, recu: recuOps, nombre: ops.length }, totalDu, recu, ecart, statut };
}

// Tableau de bord : une ligne par laboratoire + totaux.
export function calculerTableauDeBord(labs, purchases, receipts, from, to, operations = []) {
  const lignes = labs.map((lab) => inclureOperations(calculerLaboratoire(lab, purchases, receipts, from, to), operations, from, to));
  const somme = (k) => round2(lignes.reduce((s, l) => s + l[k], 0));
  return {
    lignes,
    totaux: {
      achatsHT: somme("achatsHT"),
      remise: somme("remise"),
      bonus: somme("bonus"),
      ristourne: somme("ristourne"),
      operations: round2(lignes.reduce((s, l) => s + l.operations.attendu, 0)),
      totalDu: somme("totalDu"),
      recu: somme("recu"),
      ecart: somme("ecart"),
    },
  };
}

// ---------- Opérations : offres et conventions (chapitres Instance et Historique) ----------

export const PERIODICITES_CONVENTION = {
  1: "Mensuel",
  2: "Tous les 2 mois",
  3: "Trimestriel",
  4: "Tous les 4 mois",
  5: "Tous les 5 mois",
  6: "Semestriel",
  7: "7 mois",
  8: "8 mois",
  9: "9 mois",
  10: "10 mois",
  11: "11 mois",
  12: "Annuel",
};

export const TYPES_REMISE = {
  remise_facture: "Remise sur facture",
  bonus: "Bonus (produits gratuits)",
  ristourne: "Ristourne",
  bon_achat: "Bon d'achat",
  autre: "Autre",
};

// Orange : remise attendue, pas encore reçue.
// Rouge : la pharmacie n'a pas envoyé la facture.
export function alertesOperation(op) {
  return {
    orange: !op.recue,
    rouge: !op.factureEnvoyee,
  };
}

// Pour une convention : achats HT du laboratoire sur la période (date de début + périodicité),
// comparés à l'objectif de commande.
export function realisationConvention(op, purchases) {
  const mois = Number(op.periodicite) || 12;
  const debut = op.date;
  const fin = addDays(addMonths(debut, mois), -1);
  const realise = round2(
    purchases
      .filter((p) => p.labId === op.labId && p.date >= debut && p.date <= fin)
      .reduce((s, p) => s + round2(Number(p.quantite) * Number(p.prixHT)), 0)
  );
  const objectif = Number(op.objectif) || 0;
  const pourcentage = objectif > 0 ? round2((realise / objectif) * 100) : 0;
  return { debut, fin, realise, objectif, pourcentage };
}

// Écart entre la remise attendue et ce qui a été reçu (positif = il manque de l'argent).
export function ecartOperation(op) {
  return round2(Number(op.montantRemise || 0) - Number(op.montantRecu || 0));
}
