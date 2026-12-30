import {
  calculerTableauDeBord,
  conditionsAt,
  periodesRistourne,
  TYPES_REMISE_RECUE,
  STATUTS,
  round2,
  alertesOperation,
  realisationConvention,
  ecartOperation,
  PERIODICITES_CONVENTION,
  TYPES_REMISE,
} from "./calc.js?v=14";

// ---------- Constantes et permissions (cahier, section 3) ----------
const KEY = "pharma-remises-v1";
const KEY_ACTIF = "pharma-remises-actif";
const ROLES = { titulaire: "Titulaire", adjoint: "Adjoint", comptable: "Comptable" };
const PERMS = {
  titulaire: { saisie: true, supprimer: true, labs: true, backup: true, users: true, exports: true },
  adjoint: { saisie: true, supprimer: false, labs: false, backup: false, users: false, exports: true },
  comptable: { saisie: false, supprimer: false, labs: false, backup: false, users: false, exports: true },
};
const PERIODICITES = [
  [1, "1 mois"], [2, "2 mois"], [3, "3 mois (trimestriel)"], [4, "4 mois"], [5, "5 mois"], [6, "6 mois (semestriel)"],
  [7, "7 mois"], [8, "8 mois"], [9, "9 mois"], [10, "10 mois"], [11, "11 mois"], [12, "12 mois (annuel)"],
];

// ---------- Utilitaires ----------
const app = document.getElementById("app");
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const today = () => new Date().toLocaleDateString("en-CA");
const anneeDebut = () => `${new Date().getFullYear()}-01-01`;
const parseNum = (v) => parseFloat(String(v ?? "").replace(/\s/g, "").replace(",", ".")) || 0;
const fmt = (n) =>
  Number(n || 0).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " DA";
const labNom = (id) => state.labs.find((l) => l.id === id)?.nom ?? "(laboratoire supprimé)";

// ---------- Nomenclature nationale (officielle, août 2026) ----------
// Chargée depuis data/nomenclature.json : laboratoires et médicaments enregistrés.
const NOM = { laboratoires: [], produits: [], chargee: false };
const libelleProduit = (p) =>
  `${p.marque} — ${p.dci} ${p.dosage} ${p.forme} (${p.conditionnement})`.replace(/\s+/g, " ").trim();
const memeNom = (a, b) => String(a ?? "").trim().toUpperCase() === String(b ?? "").trim().toUpperCase();

async function chargerNomenclature() {
  try {
    const rep = await fetch("data/nomenclature.json");
    const d = await rep.json();
    NOM.laboratoires = d.laboratoires;
    NOM.produits = d.produits.map(([code, dci, marque, forme, dosage, conditionnement, laboratoire, pays]) => ({
      code, dci, marque, forme, dosage, conditionnement, laboratoire, pays,
      libelle: libelleProduit({ marque, dci, dosage, forme, conditionnement }),
    }));
    NOM.chargee = true;
    assurerLaboratoires();
  } catch {
    NOM.chargee = false; // hors ligne et pas encore en cache : la saisie libre reste possible
  }
  render();
}

// Les laboratoires de la nomenclature sont en place dès la première ouverture
// (une seule fois par navigateur ; ceux qui sont déjà présents ne sont pas dupliqués).
function assurerLaboratoires() {
  if (state.labsNomenclatureOk) return;
  for (const nom of NOM.laboratoires) {
    if (state.labs.some((l) => memeNom(l.nom, nom))) continue;
    enregistrer("labs", { nom, notes: "Nomenclature août 2026 — à paramétrer", delaiPaiement: "", grille: [] });
  }
  state.labsNomenclatureOk = true;
  sauver();
  render();
}

// Médicaments proposés pour un laboratoire donné (tous si le laboratoire n'est pas dans la nomenclature).
function produitsPourLabo(labId) {
  const nom = state.labs.find((l) => l.id === labId)?.nom;
  const filtres = nom ? NOM.produits.filter((p) => memeNom(p.laboratoire, nom)) : [];
  return filtres.length ? filtres : NOM.produits;
}

// ---------- Stockage local (hors connexion) ----------
function etatInitial() {
  return {
    version: 1,
    pharmacie: { nom: "Ma pharmacie" },
    appareil: uid(),
    utilisateurs: [{ id: uid(), nom: "Titulaire", role: "titulaire" }],
    labs: [],
    achats: [],
    recus: [],
    catalogue: { produits: [] },
    audit: [],
    // Modifications non encore envoyées au serveur (la synchronisation réelle est hors prototype).
    file: [],
  };
}

function charger() {
  let d;
  try {
    const brut = localStorage.getItem(KEY);
    d = brut ? JSON.parse(brut) : etatInitial();
  } catch {
    d = etatInitial();
  }
  // Compatibilité avec les données créées avant les opérations et l'annuaire.
  d.operations ||= [];
  d.delegues ||= [];
  return d;
}

let state = charger();

function sauver() {
  localStorage.setItem(KEY, JSON.stringify(state));
}

function utilisateurActif() {
  const id = localStorage.getItem(KEY_ACTIF);
  return state.utilisateurs.find((u) => u.id === id) || state.utilisateurs[0];
}
const can = (perm) => PERMS[utilisateurActif().role][perm];

// Chaque création ou suppression : horodatage, appareil, journal d'audit et file de synchronisation.
function enregistrer(entite, enregistrement) {
  const maintenant = new Date().toISOString();
  const rec = { id: uid(), ...enregistrement, cree: maintenant, appareil: state.appareil };
  state[entite].push(rec);
  state.file.push({ entite, op: "creation", id: rec.id, at: maintenant });
  journal("création", entite, rec.id, resume(entite, rec));
  sauver();
  return rec;
}

function supprimer(entite, id) {
  const rec = state[entite].find((r) => r.id === id);
  if (!rec) return;
  state[entite] = state[entite].filter((r) => r.id !== id);
  state.file.push({ entite, op: "suppression", id, at: new Date().toISOString() });
  journal("suppression", entite, id, resume(entite, rec));
  sauver();
}

function journal(action, entite, id, detail) {
  state.audit.unshift({ at: new Date().toISOString(), utilisateur: utilisateurActif().nom, action, entite, id, detail });
  state.audit = state.audit.slice(0, 2000);
}

function resume(entite, r) {
  if (entite === "achats") return `${r.date} · ${labNom(r.labId)} · ${r.produit} × ${r.quantite} à ${r.prixHT}`;
  if (entite === "recus") return `${r.date} · ${labNom(r.labId)} · ${TYPES_REMISE_RECUE[r.type]} · ${r.montant}`;
  if (entite === "labs") return r.nom;
  if (entite === "operations") return `${r.type} · ${labNom(r.labId)} · ${fmt(r.montantRemise)}`;
  if (entite === "delegues") return `${r.nom} ${r.telephone || ""}`.trim();
  return JSON.stringify(r).slice(0, 200);
}

// ---------- Vues ----------
function vueTableau() {
  const f = filtre();
  const t = calculerTableauDeBord(state.labs, state.achats, state.recus, f.from, f.to, state.operations);
  // Seuls les laboratoires avec une activité sur la période sont listés (sinon la liste compte des centaines de lignes vides).
  const actifs = t.lignes.filter((l) => l.achatsHT || l.totalDu || l.recu || l.operations.nombre);
  const masques = t.lignes.length - actifs.length;
  const lignes = actifs.length
    ? actifs
        .map(
          (l) => `
        <tr>
          <td><strong>${esc(l.nom)}</strong></td>
          <td class="num">${fmt(l.achatsHT)}</td>
          <td class="num">${fmt(l.remise)}</td>
          <td class="num" title="${l.bonusUnites} unité(s) offerte(s)">${fmt(l.bonus)}</td>
          <td class="num">${fmt(l.ristourne)}</td>
          <td class="num" title="Remises des offres et conventions de la période">${fmt(l.operations.attendu)}</td>
          <td class="num">${fmt(l.totalDu)}</td>
          <td class="num">${fmt(l.recu)}</td>
          <td class="num">${fmt(l.ecart)}</td>
          <td><span class="badge ${classeStatut(l.statut)}">${l.statut}</span></td>
        </tr>
        <tr class="detail"><td colspan="10">
          <details><summary>Détail des périodes de ristourne (${esc(l.nom)})</summary>
          ${
            l.periodes.length
              ? `<table class="mini"><thead><tr><th>Du</th><th>Au</th><th class="num">Achats HT</th><th class="num">Seuil</th><th>Seuil atteint</th><th class="num">Ristourne</th></tr></thead><tbody>
                ${l.periodes
                  .map(
                    (p) => `<tr><td>${p.debut}</td><td>${p.fin}</td><td class="num">${fmt(p.ht)}</td><td class="num">${fmt(p.seuil)}</td><td>${p.atteint ? "Oui" : "Non"}</td><td class="num">${fmt(p.montant)}</td></tr>`
                  )
                  .join("")}</tbody></table>`
              : `<p class="muted">Aucune condition de ristourne pour ce laboratoire.</p>`
          }
          </details>
        </td></tr>`
        )
        .join("")
    : `<tr><td colspan="10" class="muted">Aucune activité sur cette période. Un laboratoire apparaît ici dès qu'il a des achats, des remises reçues ou des opérations.</td></tr>`;

  const aReclamer = t.lignes.filter((l) => l.statut === STATUTS.a_reclamer).length;

  return `
    <h1>Tableau de bord</h1>
    <details class="bloc repli">
      <summary>Période : du ${f.from} au ${f.to}</summary>
      <form class="filtre" data-form="filtre">
        <label>Du <input type="date" name="from" value="${f.from}"></label>
        <label>Au <input type="date" name="to" value="${f.to}"></label>
        <button type="submit">Appliquer</button>
      </form>
    </details>
    <div class="cartes">
      <div class="carte"><span>Total dû</span><strong>${fmt(t.totaux.totalDu)}</strong></div>
      <div class="carte"><span>Total reçu</span><strong>${fmt(t.totaux.recu)}</strong></div>
      <div class="carte ${t.totaux.ecart > 0 ? "alerte" : ""}"><span>Écart</span><strong>${fmt(t.totaux.ecart)}</strong></div>
      <div class="carte"><span>Laboratoires à réclamer</span><strong>${aReclamer}</strong></div>
    </div>
    <div class="table-wrap"><table>
      <thead><tr>
        <th>Laboratoire</th><th class="num">Achats HT</th><th class="num">Remise facture</th><th class="num">Bonus (produits)</th>
        <th class="num">Ristourne</th><th class="num">Opérations</th><th class="num">Total dû</th><th class="num">Reçu</th><th class="num">Écart</th><th>Statut</th>
      </tr></thead>
      <tbody>${lignes}</tbody>
      ${actifs.length ? `<tfoot><tr><th>Total</th><th class="num">${fmt(t.totaux.achatsHT)}</th><th class="num">${fmt(t.totaux.remise)}</th><th class="num">${fmt(t.totaux.bonus)}</th><th class="num">${fmt(t.totaux.ristourne)}</th><th class="num">${fmt(t.totaux.operations)}</th><th class="num">${fmt(t.totaux.totalDu)}</th><th class="num">${fmt(t.totaux.recu)}</th><th class="num">${fmt(t.totaux.ecart)}</th><th></th></tr></tfoot>` : ""}
    </table></div>
    ${masques ? `<p class="muted">${masques} laboratoire(s) sans activité sur la période ne sont pas affichés.</p>` : ""}
    <p class="muted">Total dû = achats (remise, bonus, ristourne) + remises des opérations (colonne « Opérations »). Reçu = remises reçues + montants reçus sur les opérations. Écart = total dû − reçu. Écart positif : « À réclamer ». Écart négatif : « Trop perçu ».</p>`;
}

function classeStatut(s) {
  return s === STATUTS.a_reclamer ? "rouge" : s === STATUTS.trop_per ? "orange" : "vert";
}

function filtre() {
  return state.filtre || { from: anneeDebut(), to: today() };
}

function optionsLabs(selected = "") {
  return state.labs.map((l) => `<option value="${l.id}" ${l.id === selected ? "selected" : ""}>${esc(l.nom)}</option>`).join("");
}

function optionsProduits(labId) {
  const noms = [...produitsPourLabo(labId).map((p) => p.libelle), ...state.catalogue.produits];
  return [...new Set(noms)].map((n) => `<option value="${esc(n)}">`).join("");
}

function champsCondition(v = {}) {
  return `
    <label>Date d'effet <input type="date" name="effet" required value="${v.effet ?? today()}"></label>
    <label>Remise sur facture (%) <input name="remisePct" inputmode="decimal" value="${v.remisePct ?? 0}"></label>
    <label>Bonus : nombre acheté <input name="bonusAchat" inputmode="numeric" value="${v.bonusAchat ?? 0}"></label>
    <label>Bonus : nombre offert <input name="bonusOffert" inputmode="numeric" value="${v.bonusOffert ?? 0}"></label>
    <label>Seuil d'achats HT (DA) <input name="seuil" inputmode="decimal" value="${v.seuil ?? 0}"></label>
    <label>Ristourne (%) <input name="ristournePct" inputmode="decimal" value="${v.ristournePct ?? 0}"></label>
    <label>Périodicité <select name="periodicite">${PERIODICITES.map(
      ([n, l]) => `<option value="${n}" ${Number(v.periodicite ?? 12) === n ? "selected" : ""}>${l}</option>`
    ).join("")}</select></label>`;
}

function vueLabs() {
  if (!can("labs")) return refus();
  const cartes = state.labs
    .map(
      (l) => `
    <article class="carte-lab">
      <header><h2>${esc(l.nom)}</h2>
        <button class="danger" data-action="supprimer" data-entite="labs" data-id="${l.id}">Supprimer</button></header>
      <p class="muted">${esc(l.notes || "")} ${l.delaiPaiement ? `· Délai de paiement : ${esc(l.delaiPaiement)} jours` : ""}</p>
      ${
        (l.grille || []).length
          ? `<table class="mini"><thead><tr><th>Effet</th><th class="num">Remise</th><th>Bonus</th><th class="num">Seuil</th><th class="num">Ristourne</th><th>Périodicité</th></tr></thead><tbody>
            ${[...l.grille]
              .sort((a, b) => (a.effet < b.effet ? 1 : -1))
              .map(
                (v) => `<tr><td>${v.effet}</td><td class="num">${v.remisePct} %</td><td>${v.bonusAchat ? `${v.bonusAchat} + ${v.bonusOffert}` : "—"}</td><td class="num">${fmt(v.seuil)}</td><td class="num">${v.ristournePct} %</td><td>${v.periodicite} mois</td></tr>`
              )
              .join("")}</tbody></table>`
          : `<p class="muted">Conditions non renseignées (à paramétrer).</p>`
      }
      <details><summary>Nouvelle version des conditions</summary>
        <form data-form="version" data-id="${l.id}" class="grille">${champsCondition()}
          <button type="submit">Ajouter la version</button></form>
      </details>
    </article>`
    )
    .join("");

  return `
    <h1>Paramètres : laboratoires</h1>
    <details class="bloc repli">
      <summary>Nouveau laboratoire</summary>
      <form data-form="lab" class="grille">
        <label>Nom <input name="nom" required list="labsNomenclature" autocomplete="off"></label>
        <datalist id="labsNomenclature">${NOM.laboratoires.map((l) => `<option value="${esc(l)}">`).join("")}</datalist>
        <label>Délai de paiement (jours) <input name="delaiPaiement" inputmode="numeric"></label>
        <label class="large">Notes <input name="notes"></label>
        ${champsCondition()}
        <button type="submit">Créer le laboratoire</button>
      </form>
    </details>
    <details class="bloc repli">
      <summary>Importer depuis la nomenclature nationale</summary>
      <p class="muted">${NOM.laboratoires.length} laboratoires de la nomenclature d'août 2026 sont en place automatiquement. Ce bouton ajoute seulement ceux qui manqueraient. Ils sont créés sans conditions : à paramétrer ensuite.</p>
      <button data-action="import-nomenclature-labs" ${NOM.chargee ? "" : "disabled"}>Importer les ${NOM.laboratoires.length} laboratoires</button>
    </details>
    <details class="bloc repli">
      <summary>Importer une liste (CSV, une colonne « nom »)</summary>
      <p class="muted">Les laboratoires importés sont créés sans conditions : à paramétrer ensuite.</p>
      <input type="file" accept=".csv,.txt" data-action="import-labs">
    </details>
    <details class="bloc repli">
      <summary>Liste et conditions des laboratoires (${state.labs.length})</summary>
      <div class="cartes-labs">${cartes || `<p class="muted">Aucun laboratoire.</p>`}</div>
    </details>`;
}

function vueAchats() {
  const lignes = [...state.achats]
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 300)
    .map(
      (a) => `<tr><td>${a.date}</td><td>${esc(labNom(a.labId))}</td><td>${esc(a.produit)}</td><td class="num">${a.quantite}</td><td class="num">${fmt(a.prixHT)}</td><td class="num">${fmt(a.quantite * a.prixHT)}</td><td>${esc(a.facture || "")}</td>
      <td>${can("supprimer") ? `<button class="danger small" data-action="supprimer" data-entite="achats" data-id="${a.id}">✕</button>` : ""}</td></tr>`
    )
    .join("");
  const form = can("saisie")
    ? `<details class="bloc repli"><summary>Nouvel achat</summary>
      <form data-form="achat" class="grille">
        <label>Date <input type="date" name="date" required value="${today()}"></label>
        <label>Laboratoire <select name="labId" required data-role="labo-achat">${optionsLabs()}</select></label>
        <label>Médicament <input name="produit" list="produits" required autocomplete="off" placeholder="Tapez le nom de marque ou la DCI"></label>
        <label>Quantité <input name="quantite" inputmode="numeric" required></label>
        <label>Prix unitaire HT (DA) <input name="prixHT" inputmode="decimal" required></label>
        <label>N° facture <input name="facture"></label>
        <button type="submit">Enregistrer</button>
      </form>
      <p class="muted">${NOM.chargee ? `Médicaments proposés selon la nomenclature nationale (${NOM.produits.length} références) ; filtrés sur le laboratoire choisi.` : "Nomenclature indisponible : saisie libre."}</p></details>`
    : `<p class="muted">Consultation seule : votre rôle ne permet pas la saisie.</p>`;
  const labSel = state.labs[0]?.id ?? "";
  return `
    <h1>Achats</h1>
    ${form}
    <datalist id="produits">${optionsProduits(labSel)}</datalist>
    <details class="bloc repli"><summary>Importer un catalogue de médicaments (CSV)</summary>
      <input type="file" accept=".csv,.txt" data-action="import-produits"></details>
    <div class="table-wrap"><table>
      <thead><tr><th>Date</th><th>Laboratoire</th><th>Produit</th><th class="num">Qté</th><th class="num">PU HT</th><th class="num">Montant HT</th><th>Facture</th><th></th></tr></thead>
      <tbody>${lignes || `<tr><td colspan="8" class="muted">Aucun achat.</td></tr>`}</tbody>
    </table></div>
    <p class="muted">300 derniers achats affichés.</p>`;
}

function vueRecus() {
  const lignes = [...state.recus]
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 300)
    .map(
      (r) => `<tr><td>${r.date}</td><td>${esc(labNom(r.labId))}</td><td>${TYPES_REMISE_RECUE[r.type]}</td><td class="num">${fmt(r.montant)}</td><td>${esc(r.reference || "")}</td>
      <td>${can("supprimer") ? `<button class="danger small" data-action="supprimer" data-entite="recus" data-id="${r.id}">✕</button>` : ""}</td></tr>`
    )
    .join("");
  const form = can("saisie")
    ? `<details class="bloc repli"><summary>Nouvelle remise reçue</summary>
      <form data-form="recu" class="grille">
        <label>Date <input type="date" name="date" required value="${today()}"></label>
        <label>Laboratoire <select name="labId" required>${optionsLabs()}</select></label>
        <label>Type <select name="type">${Object.entries(TYPES_REMISE_RECUE).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
        <label>Montant (DA) <input name="montant" inputmode="decimal" required></label>
        <label>Référence <input name="reference"></label>
        <button type="submit">Enregistrer</button>
      </form></details>`
    : `<p class="muted">Consultation seule : votre rôle ne permet pas la saisie.</p>`;
  return `
    <h1>Remises reçues</h1>
    ${form}
    <div class="table-wrap"><table>
      <thead><tr><th>Date</th><th>Laboratoire</th><th>Type</th><th class="num">Montant</th><th>Référence</th><th></th></tr></thead>
      <tbody>${lignes || `<tr><td colspan="6" class="muted">Aucune remise reçue.</td></tr>`}</tbody>
    </table></div>`;
}

function vueExports() {
  const f = filtre();
  return `
    <h1>Exports et sauvegarde</h1>
    <section class="bloc"><h2>Exports CSV (séparateur « ; », compatible Excel)</h2>
      <p class="muted">Période : ${f.from} → ${f.to} (filtre du tableau de bord)</p>
      <div class="boutons">
        <button data-action="export" data-type="situation">Situation par laboratoire</button>
        <button data-action="export" data-type="achats">Achats (toute la base)</button>
        <button data-action="export" data-type="recus">Remises reçues (toute la base)</button>
      </div></section>
    ${
      can("backup")
        ? `<section class="bloc"><h2>Sauvegarde et restauration</h2>
      <div class="boutons">
        <button data-action="sauvegarder">Télécharger la sauvegarde (JSON)</button>
        <label class="fichier">Restaurer depuis une sauvegarde <input type="file" accept=".json" data-action="restaurer"></label>
      </div>
      <p class="muted">La restauration remplace toutes les données de cet appareil.</p></section>`
        : ""
    }
    <section class="bloc"><h2>Journal d'audit (dernières entrées)</h2>
      <div class="table-wrap"><table class="mini"><thead><tr><th>Quand</th><th>Qui</th><th>Action</th><th>Élément</th><th>Détail</th></tr></thead><tbody>
        ${state.audit.slice(0, 50).map((a) => `<tr><td>${new Date(a.at).toLocaleString("fr-FR")}</td><td>${esc(a.utilisateur)}</td><td>${a.action}</td><td>${a.entite}</td><td>${esc(a.detail)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">Journal vide.</td></tr>`}
      </tbody></table></div></section>`;
}

function vueUtilisateurs() {
  if (!can("users")) return refus();
  return `
    <h1>Utilisateurs</h1>
    <details class="bloc repli"><summary>Nouvel utilisateur</summary>
      <form data-form="user" class="grille">
        <label>Nom <input name="nom" required></label>
        <label>Rôle <select name="role">${Object.entries(ROLES).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
        <button type="submit">Ajouter</button>
      </form>
      <p class="muted">Prototype : pas d'authentification. Le sélecteur « Utilisateur » en haut sert à tester les rôles.</p></details>
    <div class="table-wrap"><table>
      <thead><tr><th>Nom</th><th>Rôle</th><th></th></tr></thead>
      <tbody>${state.utilisateurs
        .map((u) => `<tr><td>${esc(u.nom)}</td><td>${ROLES[u.role]}</td><td>${state.utilisateurs.length > 1 ? `<button class="danger small" data-action="supprimer-user" data-id="${u.id}">✕</button>` : ""}</td></tr>`)
        .join("")}</tbody>
    </table></div>`;
}

function refus() {
  return `<h1>Accès refusé</h1><p>Votre rôle (${ROLES[utilisateurActif().role]}) ne permet pas cette section.</p>`;
}

// ---------- Opérations : offres et conventions ----------
let typeOperation = "offre"; // type choisi dans le formulaire « Ajouter une opération »
let opEnEdition = null; // identifiant de l'opération en cours de modification, sinon null
let filtreHist = { labId: "", delegueId: "", from: "", to: "" };
const LIMITE_FACTURE = 1_000_000; // octets : le stockage du navigateur est limité

const nomDelegue = (op) =>
  op.delegueId ? state.delegues.find((d) => d.id === op.delegueId)?.nom ?? "" : op.delegueLibre || "—";
const nomOperation = (op) => (op.type === "convention" ? "Convention" : "Offre");
const libelleTypeRemise = (op) =>
  op.typeRemise === "autre" && op.typeRemiseAutre ? op.typeRemiseAutre : TYPES_REMISE[op.typeRemise] || "";
const libelleSituation = (s) => (s === "honoree" ? "Honorée" : "Non honorée");

function optionsDelegues(sel = "") {
  return state.delegues
    .map((d) => `<option value="${d.id}" ${d.id === sel ? "selected" : ""}>${esc(d.nom)}</option>`)
    .join("");
}

function lireFichier(fichier) {
  return new Promise((ok, ko) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = ko;
    r.readAsDataURL(fichier);
  });
}

function modifier(entite, id, changements) {
  const rec = state[entite].find((r) => r.id === id);
  if (!rec) return;
  Object.assign(rec, changements, { modifie: new Date().toISOString() });
  state.file.push({ entite, op: "modification", id, at: rec.modifie });
  journal("modification", entite, id, resume(entite, rec));
  sauver();
}

function vueOperations() {
  if (!can("saisie")) return `<h1>Ajouter une opération</h1><p class="muted">Votre rôle ne permet pas la saisie.</p>`;
  const conv = typeOperation === "convention";
  if (!state.labs.length) {
    return `<h1>Ajouter une opération</h1><p class="muted">Créez d'abord au moins un laboratoire dans « Paramètres ».</p>`;
  }
  // En modification, le formulaire reprend les valeurs enregistrées.
  const op = opEnEdition ? state.operations.find((o) => o.id === opEnEdition) : null;
  const v = (k, d = "") => (op?.[k] ?? d);
  const typeRemise = v("typeRemise", "remise_facture");
  return `
    <h1>${op ? "Modifier l'opération" : "Ajouter une opération"}</h1>
    <section class="bloc">
      <label>Type d'opération
        <select data-role="type-op">
          <option value="offre" ${conv ? "" : "selected"}>Offre</option>
          <option value="convention" ${conv ? "selected" : ""}>Convention</option>
        </select>
      </label>
      <form data-form="operation" ${op ? `data-id="${op.id}"` : ""} class="grille" style="margin-top:12px">
        <input type="hidden" name="type" value="${conv ? "convention" : "offre"}">
        <label>Laboratoire <select name="labId" required>${optionsLabs(v("labId"))}</select></label>
        <label>${conv ? "Date de début de la convention" : "Date de l'offre"} <input type="date" name="date" required value="${v("date", today())}"></label>
        ${
          conv
            ? `<label>Période de calcul <select name="periodicite">${Object.entries(PERIODICITES_CONVENTION)
                .map(([n, l]) => `<option value="${n}" ${Number(v("periodicite", 12)) === Number(n) ? "selected" : ""}>${l}</option>`)
                .join("")}</select></label>`
            : ""
        }
        <label>${conv ? "Objectif de commande (DA)" : "Montant de la commande (DA)"} <input name="montantCommande" inputmode="decimal" value="${v("montantCommande")}"></label>
        <label>Type de remise <select name="typeRemise" data-role="type-remise">${Object.entries(TYPES_REMISE)
          .map(([k, l]) => `<option value="${k}" ${typeRemise === k ? "selected" : ""}>${l}</option>`)
          .join("")}</select></label>
        <label id="autre-type" ${typeRemise === "autre" ? "" : "hidden"}>Préciser le type de remise <input name="typeRemiseAutre" value="${esc(v("typeRemiseAutre"))}"></label>
        <label>Montant de la remise (DA) <input name="montantRemise" inputmode="decimal" value="${v("montantRemise")}"></label>
        <label class="large">Détails de la remise <input name="detailsRemise" value="${esc(v("detailsRemise"))}"></label>
        <label>Situation de la commande <select name="situation">
          <option value="honoree" ${v("situation", "honoree") === "honoree" ? "selected" : ""}>Honorée</option>
          <option value="non_honoree" ${v("situation") === "non_honoree" ? "selected" : ""}>Non honorée</option></select></label>
        <label class="case"><span><input type="checkbox" name="factureEnvoyee" ${op?.factureEnvoyee ? "checked" : ""}> Facture envoyée</span></label>
        <label>Facture (PDF ou image, 1 Mo max)${op?.facture ? ` <span class="muted">actuelle : ${esc(op.facture.nom)} (ne rien choisir pour la garder)</span>` : ""} <input type="file" accept=".pdf,.jpg,.jpeg,.png" data-role="facture"></label>
        <label>Délégué <select name="delegueId"><option value="">— Saisir le nom ci-contre —</option>${optionsDelegues(v("delegueId"))}</select></label>
        <label>Nom du délégué (si absent de l'annuaire) <input name="delegueLibre" value="${esc(v("delegueLibre"))}"></label>
        <label>Date prévue de la remise <input type="date" name="datePrevue" value="${v("datePrevue")}"></label>
        <label class="case"><span><input type="checkbox" name="recue" ${op?.recue ? "checked" : ""}> Remise reçue</span></label>
        <label>Montant reçu (DA) <input name="montantRecu" inputmode="decimal" value="${v("montantRecu")}"></label>
        <label class="large">Notes <textarea name="notes" rows="2">${esc(v("notes"))}</textarea></label>
        <div class="boutons large">
          <button type="submit">${op ? "Enregistrer les modifications" : "Enregistrer l'opération"}</button>
          ${op ? `<button type="button" class="small" data-action="annuler-edition">Annuler</button>` : ""}
        </div>
      </form>
    </section>
    <p class="muted">Pour une convention, l'avancement est calculé à partir des achats du laboratoire sur la période choisie (voir « Historique et analyse »).</p>`;
}

function operationsFiltrees() {
  return state.operations
    .filter((op) => !filtreHist.labId || op.labId === filtreHist.labId)
    .filter((op) => {
      if (!filtreHist.delegueId) return true;
      if (filtreHist.delegueId === "libre") return !op.delegueId;
      return op.delegueId === filtreHist.delegueId;
    })
    .filter((op) => (!filtreHist.from || op.date >= filtreHist.from) && (!filtreHist.to || op.date <= filtreHist.to))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

function vueHistorique() {
  const ops = operationsFiltrees();
  let attendu = 0, recu = 0, ecart = 0;
  const lignes = ops
    .map((op) => {
      const av = Number(op.montantRemise || 0);
      const re = Number(op.montantRecu || 0);
      attendu += av; recu += re; ecart += ecartOperation(op);
      const avancement =
        op.type === "convention"
          ? (() => {
              const r = realisationConvention(op, state.achats);
              return `${fmt(r.realise)} / ${fmt(r.objectif)} (${r.pourcentage} %)`;
            })()
          : "—";
      return `<tr>
        <td>${op.date}</td>
        <td>${nomOperation(op)}${op.type === "convention" ? ` · ${PERIODICITES_CONVENTION[op.periodicite] || ""}` : ""}<br><span class="muted">${esc(libelleTypeRemise(op))}</span></td>
        <td>${esc(labNom(op.labId))}</td>
        <td>${esc(nomDelegue(op))}</td>
        <td class="num">${fmt(av)}</td>
        <td class="num">${fmt(re)}</td>
        <td class="num ${ecartOperation(op) > 0 ? "neg" : ""}">${fmt(ecartOperation(op))}</td>
        <td>${libelleSituation(op.situation)}</td>
        <td>${op.factureEnvoyee ? `<span class="badge vert">Envoyée</span>` : `<span class="badge rouge">Non envoyée</span>`}${op.facture ? ` <a href="${op.facture.data}" download="${esc(op.facture.nom)}">📎</a>` : ""}</td>
        <td>${op.recue ? `<span class="badge vert">Reçue</span>` : `<span class="badge orange">Attendue</span>`}</td>
        <td>${avancement}</td>
        <td>${can("saisie") ? `<button class="small" data-action="modifier-op" data-id="${op.id}">Modifier</button>` : ""}</td>
      </tr>`;
    })
    .join("");
  const delegueSel = `<option value="">Tous</option><option value="libre" ${filtreHist.delegueId === "libre" ? "selected" : ""}>Nom saisi à la main</option>${state.delegues
    .map((d) => `<option value="${d.id}" ${filtreHist.delegueId === d.id ? "selected" : ""}>${esc(d.nom)}</option>`)
    .join("")}`;
  return `
    <h1>Historique et analyse</h1>
    <details class="bloc repli">
      <summary>Filtres</summary>
    <form class="filtre" data-form="filtre-hist">
      <label>Laboratoire <select name="labId"><option value="">Tous</option>${state.labs
        .map((l) => `<option value="${l.id}" ${filtreHist.labId === l.id ? "selected" : ""}>${esc(l.nom)}</option>`)
        .join("")}</select></label>
      <label>Délégué <select name="delegueId">${delegueSel}</select></label>
      <label>Du <input type="date" name="from" value="${filtreHist.from}"></label>
      <label>Au <input type="date" name="to" value="${filtreHist.to}"></label>
      <button type="submit">Filtrer</button>
    </form>
    </details>
    <div class="cartes">
      <div class="carte"><span>Remises attendues</span><strong>${fmt(attendu)}</strong></div>
      <div class="carte"><span>Montant reçu</span><strong>${fmt(recu)}</strong></div>
      <div class="carte ${ecart > 0 ? "alerte" : ""}"><span>Écart (attendu − reçu)</span><strong>${fmt(ecart)}</strong></div>
      <div class="carte"><span>Opérations</span><strong>${ops.length}</strong></div>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Date</th><th>Type</th><th>Laboratoire</th><th>Délégué</th><th class="num">Remise attendue</th><th class="num">Reçu</th><th class="num">Écart</th>
      <th>Situation</th><th>Facture</th><th>Remise</th><th>Avancement</th><th></th></tr></thead>
      <tbody>${lignes || `<tr><td colspan="12" class="muted">Aucune opération pour ces filtres.</td></tr>`}</tbody>
    </table></div>
    <p class="muted">Pour le bilan calculé à partir des achats et des conditions, voir « Bilan des remises ».</p>`;
}

function vueInstance() {
  const orange = state.operations.filter((op) => alertesOperation(op).orange)
    .sort((a, b) => ((a.datePrevue || "9999") < (b.datePrevue || "9999") ? -1 : 1));
  const rouge = state.operations.filter((op) => alertesOperation(op).rouge).sort((a, b) => (a.date < b.date ? -1 : 1));
  const peutSaisir = can("saisie");
  const lignesOrange = orange
    .map((op) => `<tr>
      <td>${op.datePrevue || "<span class='muted'>non prévue</span>"}</td>
      <td>${esc(labNom(op.labId))}</td>
      <td>${nomOperation(op)}</td>
      <td>${esc(nomDelegue(op))}</td>
      <td class="num">${fmt(op.montantRemise)}</td>
      <td>${peutSaisir ? `<form data-form="recue" data-id="${op.id}" class="inline">
          <input name="montantRecu" inputmode="decimal" value="${Number(op.montantRemise || 0)}" aria-label="Montant reçu">
          <button class="small" type="submit">Marquer reçue</button></form>` : ""}</td>
    </tr>`)
    .join("");
  const lignesRouge = rouge
    .map((op) => `<tr>
      <td>${op.date}</td>
      <td>${esc(labNom(op.labId))}</td>
      <td>${nomOperation(op)}</td>
      <td>${esc(nomDelegue(op))}</td>
      <td class="num">${fmt(op.montantCommande || op.objectif)}</td>
      <td>${peutSaisir ? `<button class="small" data-action="facture-envoyee" data-id="${op.id}">Facture envoyée</button>` : ""}</td>
    </tr>`)
    .join("");
  return `
    <h1>Instance</h1>
    <section class="bloc">
      <h2><span class="badge orange">Orange</span> Remises attendues, non encore reçues (${orange.length})</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Date prévue</th><th>Laboratoire</th><th>Type</th><th>Délégué</th><th class="num">Remise attendue</th><th>Montant reçu</th></tr></thead>
        <tbody>${lignesOrange || `<tr><td colspan="6" class="muted">Aucune remise en attente.</td></tr>`}</tbody>
      </table></div>
    </section>
    <section class="bloc">
      <h2><span class="badge rouge">Rouge</span> Pharmacie n'a pas envoyé la facture (${rouge.length})</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Date</th><th>Laboratoire</th><th>Type</th><th>Délégué</th><th class="num">Montant commande</th><th></th></tr></thead>
        <tbody>${lignesRouge || `<tr><td colspan="6" class="muted">Toutes les factures sont envoyées.</td></tr>`}</tbody>
      </table></div>
    </section>`;
}

// ---------- Annuaire des délégués ----------
const contactsDisponibles = () => typeof navigator !== "undefined" && "contacts" in navigator && navigator.contacts?.select;

function vueDelegues() {
  if (!can("saisie")) return `<h1>Annuaire des délégués</h1><p class="muted">Votre rôle ne permet pas la modification.</p>`;
  const lignes = state.delegues
    .map((d) => `<tr>
      <td><strong>${esc(d.nom)}</strong></td>
      <td>${d.telephone ? `<a href="tel:${esc(d.telephone)}">${esc(d.telephone)}</a>` : "—"}</td>
      <td>${esc(labNom(d.labId) === "(laboratoire supprimé)" ? "" : labNom(d.labId))}</td>
      <td>${esc(d.notes || "")}</td>
      <td class="num">${state.operations.filter((op) => op.delegueId === d.id).length}</td>
      <td>${can("supprimer") ? `<button class="danger small" data-action="supprimer" data-entite="delegues" data-id="${d.id}">✕</button>` : ""}</td>
    </tr>`)
    .join("");
  return `
    <h1>Annuaire des délégués</h1>
    <details class="bloc repli">
      <summary>Nouveau délégué</summary>
      ${contactsDisponibles() ? `<p><button type="button" data-action="importer-contact">Prendre depuis mes contacts</button></p>` : `<p class="muted">Import depuis les contacts disponible sur Android (Chrome). Sinon, saisie manuelle.</p>`}
      <form data-form="delegue" class="grille">
        <label>Nom <input name="nom" required></label>
        <label>Téléphone <input name="telephone" inputmode="tel"></label>
        <label>Laboratoire <select name="labId"><option value="">—</option>${optionsLabs()}</select></label>
        <label class="large">Notes <input name="notes"></label>
        <button type="submit">Ajouter à l'annuaire</button>
      </form>
    </details>
    <div class="table-wrap"><table>
      <thead><tr><th>Nom</th><th>Téléphone</th><th>Laboratoire</th><th>Notes</th><th class="num">Opérations</th><th></th></tr></thead>
      <tbody>${lignes || `<tr><td colspan="6" class="muted">Aucun délégué enregistré.</td></tr>`}</tbody>
    </table></div>`;
}

async function importerContact() {
  try {
    const [c] = await navigator.contacts.select(["name", "tel"], { multiple: false });
    if (!c) return;
    const f = document.querySelector('form[data-form="delegue"]');
    if (f) {
      f.elements.nom.value = c.name?.[0] || "";
      f.elements.telephone.value = c.tel?.[0] || "";
    }
  } catch {
    alerte("Import depuis les contacts annulé ou non disponible.");
  }
}

// ---------- Données d'exemple (pour tester) ----------
// Remplit l'application avec 3 laboratoires (les plus fournis de la nomenclature), des conditions,
// des achats, des délégués et des opérations. Tout est supprimable élément par élément.
function chargerExemples() {
  if (state.delegues.some((d) => d.nom.startsWith("Exemple"))) {
    return alerte("Les exemples sont déjà chargés. Supprimez-les dans « Annuaire délégués » et « Opérations » pour les recharger.");
  }
  const annee = new Date().getFullYear();
  const comptes = {};
  for (const p of NOM.produits) if (p.laboratoire) comptes[p.laboratoire] = (comptes[p.laboratoire] || 0) + 1;
  const top = Object.entries(comptes).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n]) => n);
  if (top.length < 3) return alerte("Nomenclature indisponible : impossible de charger les exemples.");

  const grilles = [
    { remisePct: 10, bonusAchat: 10, bonusOffert: 1, seuil: 100000, ristournePct: 2, periodicite: 12 },
    { remisePct: 8, bonusAchat: 12, bonusOffert: 2, seuil: 200000, ristournePct: 3, periodicite: 6 },
    { remisePct: 5, bonusAchat: 0, bonusOffert: 0, seuil: 50000, ristournePct: 1.5, periodicite: 3 },
  ];
  const labIds = top.map((nom, i) => {
    const grille = [{ effet: `${annee}-01-01`, ...grilles[i] }];
    const existant = state.labs.find((l) => memeNom(l.nom, nom));
    if (existant) {
      modifier("labs", existant.id, { grille, notes: "Exemple" });
      return existant.id;
    }
    return enregistrer("labs", { nom, notes: "Exemple", delaiPaiement: 30, grille }).id;
  });

  // Achats : 3 médicaments par laboratoire, à deux dates de l'année.
  labIds.forEach((labId) => {
    produitsPourLabo(labId).slice(0, 3).forEach((p, k) => {
      enregistrer("achats", {
        date: k % 2 ? `${annee}-05-20` : `${annee}-02-10`,
        labId,
        produit: p.libelle,
        codeProduit: p.code,
        dci: p.dci,
        quantite: 60 + k * 40,
        prixHT: 800 + k * 450,
        facture: `EX-${annee}-${k + 1}`,
      });
    });
  });

  // Remise reçue sur le premier laboratoire.
  enregistrer("recus", { date: `${annee}-07-15`, labId: labIds[0], type: "virement", montant: 20000, reference: "EX-VIR-1" });

  // Délégués.
  const d1 = enregistrer("delegues", { nom: "Exemple — Karim B.", telephone: "0550 00 00 00", labId: labIds[0], notes: "Exemple" });
  const d2 = enregistrer("delegues", { nom: "Exemple — Samira T.", telephone: "0661 11 22 33", labId: labIds[1], notes: "Exemple" });

  const base = { delegueLibre: "", montantCommande: 0, objectif: 0, periodicite: null, typeRemise: "remise_facture", detailsRemise: "", notes: "Exemple" };
  // Offre en attente : orange (non reçue), facture envoyée.
  enregistrer("operations", { ...base, type: "offre", labId: labIds[0], date: `${annee}-${String(12).padStart(2, "0")}-01`, montantCommande: 500000, montantRemise: 40000, situation: "honoree", factureEnvoyee: true, facture: null, delegueId: d1.id, datePrevue: `${annee}-12-31`, recue: false, montantRecu: 0 });
  // Offre sans facture : rouge.
  enregistrer("operations", { ...base, type: "offre", labId: labIds[1], date: `${annee}-11-15`, montantCommande: 300000, montantRemise: 24000, situation: "honoree", factureEnvoyee: false, facture: null, delegueId: d2.id, datePrevue: `${annee}-12-20`, recue: false, montantRecu: 0 });
  // Convention reçue en partie : écart.
  enregistrer("operations", { ...base, type: "convention", labId: labIds[2], date: `${annee}-01-01`, periodicite: 12, montantCommande: 400000, objectif: 400000, montantRemise: 6000, situation: "non_honoree", factureEnvoyee: true, facture: null, delegueId: "", delegueLibre: "Exemple — hors annuaire", datePrevue: `${annee}-03-31`, recue: true, montantRecu: 4500 });
  alerte("Exemples chargés : 3 laboratoires, achats, délégués et opérations.");
}

// ---------- Accueil ----------
function vueAccueil() {
  const ops = state.operations;
  const orange = ops.filter((op) => alertesOperation(op).orange);
  const rouge = ops.filter((op) => alertesOperation(op).rouge);
  const attendu = orange.reduce((s, op) => s + Number(op.montantRemise || 0), 0);
  const recentes = [...ops].sort((a, b) => (a.cree < b.cree ? 1 : -1)).slice(0, 5);
  return `
    <h1>Accueil</h1>
    ${can("labs") && NOM.chargee ? `<p><button data-action="exemples">Remplir avec des exemples</button> <span class="muted">Données de test, supprimables.</span></p>` : ""}
    <div class="cartes">
      <div class="carte"><span>Opérations</span><strong>${ops.length}</strong></div>
      <div class="carte hero"><span>Remises attendues (orange)</span><strong>${orange.length} · ${fmt(attendu)}</strong></div>
      <div class="carte ${rouge.length ? "alerte" : ""}"><span>Factures non envoyées (rouge)</span><strong>${rouge.length}</strong></div>
      <div class="carte"><span>Délégués</span><strong>${state.delegues.length}</strong></div>
    </div>
    <div class="boutons" style="margin-bottom:16px">
      <a class="bouton" href="#operations">Ajouter une opération</a>
      <a class="bouton" href="#instance">Voir l'instance</a>
      <a class="bouton" href="#historique">Historique et analyse</a>
    </div>
    <section class="bloc">
      <h2>Dernières opérations</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Date</th><th>Type</th><th>Laboratoire</th><th>Délégué</th><th class="num">Remise</th><th>Reçue</th></tr></thead>
        <tbody>${recentes
          .map((op) => `<tr><td>${op.date}</td><td>${nomOperation(op)}</td><td>${esc(labNom(op.labId))}</td><td>${esc(nomDelegue(op))}</td><td class="num">${fmt(op.montantRemise)}</td><td>${op.recue ? "Oui" : "Non"}</td></tr>`)
          .join("") || `<tr><td colspan="6" class="muted">Aucune opération pour l'instant.</td></tr>`}</tbody>
      </table></div>
    </section>`;
}

// ---------- Barre supérieure et rendu ----------
function renderBarre() {
  const u = utilisateurActif();
  const nonSync = state.file.length;
  document.getElementById("barre-user").innerHTML = `
    <label>Utilisateur
      <select data-action="changer-utilisateur">${state.utilisateurs
        .map((x) => `<option value="${x.id}" ${x.id === u.id ? "selected" : ""}>${esc(x.nom)} (${ROLES[x.role]})</option>`)
        .join("")}</select></label>`;
  document.getElementById("barre-sync").innerHTML = `
    <span class="badge ${nonSync ? "orange" : "vert"}">${nonSync ? `${nonSync} modification(s) non synchronisée(s)` : "Tout est synchronisé"}</span>
    <span class="badge ${navigator.onLine ? "vert" : "orange"}">${navigator.onLine ? "En ligne" : "Hors connexion"}</span>
    ${nonSync ? `<button class="small" data-action="synchroniser">Marquer comme synchronisé</button>` : ""}`;
}

const VUES = {
  accueil: vueAccueil,
  operations: vueOperations,
  historique: vueHistorique,
  instance: vueInstance,
  delegues: vueDelegues,
  tableau: vueTableau,
  parametres: vueLabs,
  labs: vueLabs,
  achats: vueAchats,
  recus: vueRecus,
  exports: vueExports,
  utilisateurs: vueUtilisateurs,
};

function render() {
  const route = location.hash.replace("#", "") || "accueil";
  const vue = VUES[route] || vueAccueil;
  app.innerHTML = vue();
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("actif", a.dataset.route === route));
  renderBarre();
}

// ---------- Actions ----------
const forms = {
  filtre(d) {
    state.filtre = { from: d.from || anneeDebut(), to: d.to || today() };
    sauver();
    render();
  },
  lab(d) {
    if (!d.nom?.trim()) return alerte("Le nom du laboratoire est obligatoire.");
    enregistrer("labs", {
      nom: d.nom.trim(),
      notes: d.notes || "",
      delaiPaiement: parseNum(d.delaiPaiement) || "",
      grille: [condition(d)],
    });
    render();
  },
  version(d, form) {
    const lab = state.labs.find((l) => l.id === form.dataset.id);
    if (!lab) return;
    lab.grille = [...(lab.grille || []), condition(d)];
    lab.modifie = new Date().toISOString();
    state.file.push({ entite: "labs", op: "modification", id: lab.id, at: lab.modifie });
    journal("nouvelle version de conditions", "labs", lab.id, `${lab.nom} · effet ${d.effet}`);
    sauver();
    render();
  },
  achat(d) {
    const quantite = parseNum(d.quantite);
    if (!d.labId || !d.produit?.trim() || quantite <= 0) return alerte("Laboratoire, produit et quantité (> 0) sont obligatoires.");
    const libelle = d.produit.trim();
    const ref = NOM.produits.find((p) => p.libelle === libelle);
    enregistrer("achats", {
      date: d.date,
      labId: d.labId,
      produit: libelle,
      codeProduit: ref?.code || "",
      dci: ref?.dci || "",
      quantite,
      prixHT: parseNum(d.prixHT),
      facture: d.facture?.trim() || "",
    });
    render();
  },
  recu(d) {
    const montant = parseNum(d.montant);
    if (!d.labId || montant <= 0) return alerte("Laboratoire et montant (> 0) sont obligatoires.");
    enregistrer("recus", { date: d.date, labId: d.labId, type: d.type, montant, reference: d.reference?.trim() || "" });
    render();
  },
  "filtre-hist"(d) {
    filtreHist = { labId: d.labId || "", delegueId: d.delegueId || "", from: d.from || "", to: d.to || "" };
    render();
  },
  async operation(d, form) {
    if (!d.labId) return alerte("Choisissez un laboratoire.");
    if (d.typeRemise === "autre" && !d.typeRemiseAutre?.trim()) return alerte("Précisez le type de remise.");
    const fichier = form.querySelector('input[data-role="facture"]')?.files?.[0];
    let facture;
    if (fichier) {
      if (fichier.size > LIMITE_FACTURE) return alerte("Facture trop volumineuse (1 Mo maximum).");
      facture = { nom: fichier.name, data: await lireFichier(fichier) };
    }
    const conv = d.type === "convention";
    const montant = parseNum(d.montantCommande);
    const donnees = {
      type: conv ? "convention" : "offre",
      labId: d.labId,
      date: d.date,
      periodicite: conv ? Number(d.periodicite) || 12 : null,
      montantCommande: montant,
      objectif: conv ? montant : 0,
      typeRemise: d.typeRemise,
      typeRemiseAutre: d.typeRemise === "autre" ? d.typeRemiseAutre.trim() : "",
      detailsRemise: d.detailsRemise || "",
      montantRemise: parseNum(d.montantRemise),
      situation: d.situation,
      factureEnvoyee: d.factureEnvoyee === "on",
      delegueId: d.delegueId || "",
      delegueLibre: d.delegueLibre?.trim() || "",
      datePrevue: d.datePrevue || "",
      recue: d.recue === "on",
      montantRecu: parseNum(d.montantRecu),
      notes: d.notes || "",
    };
    if (form.dataset.id) {
      // Modification : la facture déjà enregistrée est gardée si aucun nouveau fichier n'est choisi.
      if (facture) donnees.facture = facture;
      modifier("operations", form.dataset.id, donnees);
      opEnEdition = null;
      typeOperation = "offre";
      alerte("Opération modifiée.");
      location.hash = "#historique";
      return;
    }
    enregistrer("operations", { ...donnees, facture: facture ?? null });
    alerte("Opération enregistrée.");
    render();
  },
  delegue(d) {
    if (!d.nom?.trim()) return alerte("Le nom est obligatoire.");
    enregistrer("delegues", {
      nom: d.nom.trim(),
      telephone: d.telephone?.trim() || "",
      labId: d.labId || "",
      notes: d.notes || "",
    });
    render();
  },
  recue(d, form) {
    const op = state.operations.find((o) => o.id === form.dataset.id);
    if (!op) return;
    modifier("operations", op.id, { recue: true, montantRecu: parseNum(d.montantRecu) });
    render();
  },
  user(d) {
    if (!d.nom?.trim()) return alerte("Le nom est obligatoire.");
    state.utilisateurs.push({ id: uid(), nom: d.nom.trim(), role: d.role });
    journal("ajout utilisateur", "utilisateurs", "", `${d.nom} (${ROLES[d.role]})`);
    sauver();
    render();
  },
};

function condition(d) {
  return {
    effet: d.effet || today(),
    remisePct: parseNum(d.remisePct),
    bonusAchat: parseNum(d.bonusAchat),
    bonusOffert: parseNum(d.bonusOffert),
    seuil: parseNum(d.seuil),
    ristournePct: parseNum(d.ristournePct),
    periodicite: Number(d.periodicite) || 12,
  };
}

function alerte(msg) {
  window.alert(msg);
}

document.addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  const nom = f.dataset.form;
  if (!forms[nom]) return;
  const saisie = ["achat", "recu", "operation", "delegue", "recue"];
  if (saisie.includes(nom) && !can("saisie")) return alerte("Votre rôle ne permet pas la saisie.");
  if ((nom === "lab" || nom === "version" || nom === "user") && !can("labs") && nom !== "user") return alerte("Réservé au titulaire.");
  if (nom === "user" && !can("users")) return alerte("Réservé au titulaire.");
  forms[nom](Object.fromEntries(new FormData(f)), f);
});

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-action]");
  if (!b) return;
  const action = b.dataset.action;
  if (action === "supprimer") {
    if (!can("supprimer")) return alerte("Seul le titulaire peut supprimer.");
    if (!window.confirm("Supprimer cet élément ? L'opération sera journalisée.")) return;
    supprimer(b.dataset.entite, b.dataset.id);
    render();
  }
  if (action === "supprimer-user") {
    if (!window.confirm("Supprimer cet utilisateur ?")) return;
    state.utilisateurs = state.utilisateurs.filter((u) => u.id !== b.dataset.id);
    journal("suppression utilisateur", "utilisateurs", b.dataset.id, "");
    sauver();
    render();
  }
  if (action === "import-nomenclature-labs") {
    if (!NOM.chargee) return alerte("Nomenclature indisponible.");
    let ajoutes = 0;
    for (const nom of NOM.laboratoires) {
      if (state.labs.some((l) => memeNom(l.nom, nom))) continue;
      enregistrer("labs", { nom, notes: "Nomenclature août 2026 — à paramétrer", delaiPaiement: "", grille: [] });
      ajoutes++;
    }
    alerte(`${ajoutes} laboratoire(s) ajouté(s).`);
    render();
  }
  if (action === "importer-contact") importerContact();
  if (action === "exemples") {
    if (!can("labs")) return alerte("Réservé au titulaire.");
    chargerExemples();
    render();
  }
  if (action === "facture-envoyee") {
    if (!can("saisie")) return alerte("Votre rôle ne permet pas la modification.");
    modifier("operations", b.dataset.id, { factureEnvoyee: true });
    render();
  }
  if (action === "synchroniser") {
    // Prototype : pas de serveur. On marque simplement la file comme envoyée.
    state.file = [];
    sauver();
    renderBarre();
  }
  if (action === "export") exporter(b.dataset.type);
  if (action === "modifier-op") {
    const op = state.operations.find((o) => o.id === b.dataset.id);
    if (op) {
      opEnEdition = op.id;
      typeOperation = op.type;
      location.hash = "#operations";
      render();
    }
  }
  if (action === "annuler-edition") {
    opEnEdition = null;
    location.hash = "#historique";
  }
  if (action === "sauvegarder") telecharger(`sauvegarde-remises-${today()}.json`, JSON.stringify(state, null, 2), "application/json");
});

document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.dataset.role === "type-op") {
    typeOperation = t.value;
    render();
  }
  if (t.dataset.role === "type-remise") {
    // « Autre » : affiche le champ pour écrire le type de remise.
    const champ = document.getElementById("autre-type");
    if (champ) champ.hidden = t.value !== "autre";
  }
  if (t.dataset.role === "labo-achat") {
    // Le choix du laboratoire restreint la liste des médicaments proposés.
    const liste = document.getElementById("produits");
    if (liste) liste.innerHTML = optionsProduits(t.value);
  }
  if (t.dataset.action === "changer-utilisateur") {
    localStorage.setItem(KEY_ACTIF, t.value);
    render();
  }
  if (t.dataset.action === "import-labs") lireCsv(t.files[0], (lignes) => {
    for (const nom of lignes) {
      if (!state.labs.some((l) => l.nom.toLowerCase() === nom.toLowerCase())) {
        enregistrer("labs", { nom, notes: "Importé — à paramétrer", delaiPaiement: "", grille: [] });
      }
    }
    render();
  });
  if (t.dataset.action === "import-produits") lireCsv(t.files[0], (lignes) => {
    state.catalogue.produits = [...new Set([...state.catalogue.produits, ...lignes])].sort();
    sauver();
    render();
  });
  if (t.dataset.action === "restaurer") {
    if (!can("backup")) return alerte("Réservé au titulaire.");
    const fichier = t.files[0];
    if (!fichier || !window.confirm("Remplacer TOUTES les données de cet appareil par cette sauvegarde ?")) return;
    fichier.text().then((txt) => {
      try {
        const d = JSON.parse(txt);
        if (!Array.isArray(d.labs) || !Array.isArray(d.achats) || !Array.isArray(d.recus)) throw new Error("format");
        state = d;
        sauver();
        render();
        alerte("Sauvegarde restaurée.");
      } catch {
        alerte("Fichier de sauvegarde invalide.");
      }
    });
  }
});

// ---------- Import / export ----------
function lireCsv(fichier, cb) {
  if (!fichier) return;
  fichier.text().then((txt) => {
    const lignes = txt
      .split(/\r?\n/)
      .map((l) => l.split(/[;,\t]/)[0].trim().replace(/^"|"$/g, ""))
      .filter((l) => l && !/^(nom|produit|laboratoire|medicament|médicament)$/i.test(l));
    cb([...new Set(lignes)]);
  });
}

function csvLigne(cols) {
  return cols.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";");
}

function exporter(type) {
  const f = filtre();
  let lignes;
  if (type === "situation") {
    const t = calculerTableauDeBord(state.labs, state.achats, state.recus, f.from, f.to, state.operations);
    lignes = [
      csvLigne(["Laboratoire", "Achats HT", "Remise facture", "Bonus", "Ristourne", "Opérations", "Total dû", "Reçu", "Écart", "Statut"]),
      ...t.lignes.map((l) => csvLigne([l.nom, l.achatsHT, l.remise, l.bonus, l.ristourne, l.operations.attendu, l.totalDu, l.recu, l.ecart, l.statut])),
    ];
    telecharger(`situation-${f.from}-${f.to}.csv`, "\uFEFF" + lignes.join("\r\n"), "text/csv");
  } else if (type === "achats") {
    lignes = [
      csvLigne(["Date", "Laboratoire", "Produit", "Quantité", "PU HT", "Montant HT", "Facture"]),
      ...state.achats.map((a) => csvLigne([a.date, labNom(a.labId), a.produit, a.quantite, a.prixHT, round2(a.quantite * a.prixHT), a.facture])),
    ];
    telecharger(`achats-${today()}.csv`, "\uFEFF" + lignes.join("\r\n"), "text/csv");
  } else {
    lignes = [
      csvLigne(["Date", "Laboratoire", "Type", "Montant", "Référence"]),
      ...state.recus.map((r) => csvLigne([r.date, labNom(r.labId), TYPES_REMISE_RECUE[r.type], r.montant, r.reference])),
    ];
    telecharger(`remises-recues-${today()}.csv`, "\uFEFF" + lignes.join("\r\n"), "text/csv");
  }
}

function telecharger(nom, contenu, type) {
  const url = URL.createObjectURL(new Blob([contenu], { type: `${type};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nom;
  a.click();
  URL.revokeObjectURL(url);
}

// ---------- Démarrage ----------
window.addEventListener("hashchange", render);
window.addEventListener("online", renderBarre);
window.addEventListener("offline", renderBarre);
if (!localStorage.getItem(KEY_ACTIF) && state.utilisateurs[0]) localStorage.setItem(KEY_ACTIF, state.utilisateurs[0].id);
sauver();
render();
chargerNomenclature();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
