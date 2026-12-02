/* ------------------------------------------------------------------
   api/data.js
   Lit les leads dans Airtable et les dépenses dans Windsor.ai,
   répartit tout en trois cohortes et calcule le funnel.
   Les clés restent côté serveur : rien ne transite par le navigateur.
   ------------------------------------------------------------------ */

const BASE = "appZ0mGFLQzv6P9Vx";
const TABLE_LEADS = "tblg4puX8qYpFYaH5";
const TABLE_COMMERCIAUX = "tblonJr5eh6Olozgz";

const CHAMPS = [
  "PRENOM", "NOM", "DATE", "RS", "VARIANTE_LP", "STATUT", "CANTON",
  "DATE_POSITIONNEMENT", "DATE_SIGNATURE", "HORODATAGE_ARRIVEE",
  "HORODATAGE_1ER_APPEL", "DELAI_1ER_APPEL_MIN", "ATTRIBUTION",
  "utm_campaign", "utm_content", "CALENDAR_EVENT_ID",
];

const STATUTS_MORTS = ["Refusé - Faux leads", "DOUBLON ne pas traiter"];
const STATUTS_ARGUMENTES = [
  "Signé", "Devis en cours", "Argumenté non signé",
  "Refusé", "Refusé - Devis Comparatif",
];

/* ---------------- Airtable ---------------- */

async function lireTable(table, params) {
  const token = process.env.AIRTABLE_TOKEN;
  const sortie = [];
  let offset;

  do {
    const qs = new URLSearchParams(params);
    qs.set("pageSize", "100");
    if (offset) qs.set("offset", offset);
    const r = await fetch(`https://api.airtable.com/v0/${BASE}/${table}?${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!r.ok) throw new Error(`Airtable ${r.status} ${await r.text()}`);
    const data = await r.json();
    sortie.push(...data.records);
    offset = data.offset;
  } while (offset && sortie.length < 5000);

  return sortie;
}

async function lireLeads(du, au) {
  const params = new URLSearchParams();
  CHAMPS.forEach((c) => params.append("fields[]", c));
  params.set(
    "filterByFormula",
    `AND(
       IS_AFTER({HORODATAGE_ARRIVEE}, DATETIME_PARSE("${du}", "YYYY-MM-DD")),
       IS_BEFORE({HORODATAGE_ARRIVEE}, DATETIME_PARSE("${au}", "YYYY-MM-DD"))
     )`.replace(/\s+/g, " ")
  );
  return lireTable(TABLE_LEADS, params);
}

/* ---------------- Windsor.ai ---------------- */

async function lireDepenses(connecteur, du, au) {
  const cle = process.env.WINDSOR_API_KEY;
  if (!cle) return [];

  const qs = new URLSearchParams({
    api_key: cle,
    date_from: du,
    date_to: au,
    fields: "date,campaign,adset_name,ad_name,spend,clicks,impressions",
    _renderer: "json",
  });

  try {
    const r = await fetch(`https://connectors.windsor.ai/${connecteur}?${qs}`);
    if (!r.ok) return [];
    const data = await r.json();
    return Array.isArray(data.data) ? data.data : [];
  } catch (e) {
    console.error("Windsor injoignable", connecteur, e);
    return [];
  }
}

/* Lecture Windsor générique : on choisit les champs (donc la granularité).
   Inclure "date" => une ligne par jour ; inclure "campaign" => une ligne par campagne. */
async function lireWindsorChamps(connecteur, du, au, champs) {
  const cle = process.env.WINDSOR_API_KEY;
  if (!cle) return [];
  const qs = new URLSearchParams({
    api_key: cle,
    date_from: du,
    date_to: au,
    fields: champs,
    _renderer: "json",
  });
  try {
    const r = await fetch(`https://connectors.windsor.ai/${connecteur}?${qs}`);
    if (!r.ok) return [];
    const data = await r.json();
    return Array.isArray(data.data) ? data.data : [];
  } catch (e) {
    console.error("Windsor injoignable", connecteur, e);
    return [];
  }
}

/* Détail Google Ads : série quotidienne (métriques + taux d'impressions)
   et agrégat par campagne. Deux appels, mis en parallèle. */
const GOOGLE_CHAMPS_JOUR =
  "date,impressions,clicks,spend,conversions,search_impression_share," +
  "search_budget_lost_impression_share,search_rank_lost_impression_share," +
  "search_absolute_top_impression_share,search_top_impression_share";
const GOOGLE_CHAMPS_CAMPAGNE =
  "campaign,impressions,clicks,spend,conversions,cost_per_conversion," +
  "search_impression_share,search_budget_lost_impression_share,search_rank_lost_impression_share";

async function lireGoogleDetail(du, au) {
  return Promise.all([
    lireWindsorChamps("google_ads", du, au, GOOGLE_CHAMPS_JOUR),
    lireWindsorChamps("google_ads", du, au, GOOGLE_CHAMPS_CAMPAGNE),
  ]);
}

/* ---------------- Auction Insights (concurrents) via Google Sheet CSV ----------------
   Google n'expose pas l'Auction Insights par l'API : on lit un Google Sheet publié en CSV.
   Colonnes attendues (souples) : une date/semaine, un domaine, un taux d'impressions. */
const CSV_CONCURRENTS = process.env.AUCTION_INSIGHTS_CSV_URL || "";

function parseCsv(txt) {
  const lignes = txt.replace(/\r/g, "").split("\n").filter((l) => l.trim() !== "");
  if (!lignes.length) return [];
  const delim = (lignes[0].match(/;/g) || []).length > (lignes[0].match(/,/g) || []).length ? ";" : ",";
  const split = (ligne) => {
    const out = []; let cur = "", q = false;
    for (let i = 0; i < ligne.length; i++) {
      const c = ligne[i];
      if (q) {
        if (c === '"') { if (ligne[i + 1] === '"') { cur += '"'; i++; } else q = false; }
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === delim) { out.push(cur); cur = ""; }
      else cur += c;
    }
    out.push(cur);
    return out.map((s) => s.trim());
  };
  const entetes = split(lignes[0]).map((h) => h.toLowerCase());
  return lignes.slice(1).map((l) => {
    const cells = split(l); const o = {};
    entetes.forEach((h, i) => (o[h] = cells[i] == null ? "" : cells[i]));
    return o;
  });
}

function trouveCol(entetes, oui, non = []) {
  for (const h of entetes) if (oui.some((m) => h.includes(m)) && !non.some((m) => h.includes(m))) return h;
  return null;
}

function parsePart(v) {
  if (v == null) return null;
  let s = String(v).trim().toLowerCase();
  if (!s || s === "--" || s === "-" || s === "n/a") return null;
  const inf = s.includes("<"), sup = s.includes(">");
  s = s.replace(/[<>%\s]/g, "").replace(",", ".");
  let n = parseFloat(s);
  if (!Number.isFinite(n)) return null;
  if (n <= 1 && !inf && !sup) n = n * 100; // décimal 0-1 => %
  if (inf && n <= 10) n = 9.9;
  if (sup && n >= 90) n = 90.1;
  return Math.round(n * 10) / 10;
}

async function lireConcurrents() {
  if (!CSV_CONCURRENTS) return null;
  let rows;
  try {
    const r = await fetch(CSV_CONCURRENTS);
    if (!r.ok) return null;
    rows = parseCsv(await r.text());
  } catch (e) {
    console.error("CSV concurrents injoignable", e);
    return null;
  }
  if (!rows.length) return null;
  const entetes = Object.keys(rows[0]);
  const colDate = trouveCol(entetes, ["date", "semaine", "week", "jour", "mois", "month"]);
  const colDom = trouveCol(entetes, ["domaine", "domain", "affich", "display", "participant", "concurrent", "url"]);
  const colIs =
    trouveCol(entetes, ["taux", "impression", "share", "part"], ["chevauch", "overlap", "position", "surclass", "outrank", "haut", "abs"]) ||
    trouveCol(entetes, ["taux", "impression", "share", "part"]);
  if (!colDate || !colDom || !colIs) return { erreur: "colonnes_introuvables", entetes };

  const parDom = {}, parDate = {};
  for (const row of rows) {
    const d = String(row[colDate] || "").trim();
    const dom = String(row[colDom] || "").trim();
    const is = parsePart(row[colIs]);
    if (!d || !dom || is == null) continue;
    const estVous = /vous|you|dialarme/i.test(dom);
    const cle = estVous ? "__vous__" : dom.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    parDom[cle] = parDom[cle] || { cle, label: estVous ? "Dialarme (vous)" : dom, vous: estVous, somme: 0, n: 0 };
    parDom[cle].somme += is;
    parDom[cle].n += 1;
    parDate[d] = parDate[d] || { date: d };
    parDate[d][cle] = is;
  }
  const domaines = Object.values(parDom).map((x) => ({ ...x, moy: x.somme / x.n }));
  const vous = domaines.find((x) => x.vous);
  const autres = domaines.filter((x) => !x.vous).sort((a, b) => b.moy - a.moy).slice(0, 4);
  const choisis = [...(vous ? [vous] : []), ...autres];
  if (!choisis.length) return { erreur: "aucune_ligne" };
  const palette = ["#4285F4", "#C8102E", "#E8833A", "#8430CE"];
  const domsSortie = choisis.map((x, i) => ({
    key: x.cle,
    label: x.label,
    couleur: x.vous ? "#2F2F2E" : palette[(choisis.filter((c) => !c.vous).indexOf(x)) % 4],
    vous: !!x.vous,
  }));
  const serie = Object.values(parDate)
    .map((o) => {
      const row = { date: o.date };
      for (const dd of choisis) row[dd.cle] = o[dd.cle] == null ? null : o[dd.cle];
      return row;
    })
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return { serie, domaines: domsSortie };
}

/* ---------------- Classement en cohortes ---------------- */

function cohorteLead(f) {
  const rs = String(f.RS || "");
  if (rs.startsWith("GOOGLE")) return "google";
  if (rs === "META") return f.VARIANTE_LP ? "meta_lp" : "meta_form";
  return "autre";
}

function cohorteDepense(connecteur, campagne) {
  if (connecteur === "google_ads") return "google";
  return String(campagne || "").includes("[LP]") ? "meta_lp" : "meta_form";
}

/* ---------------- Calculs ---------------- */

const vide = () => ({
  leads: 0, contactes: 0, morts: 0, positionnes: 0, argumentes: 0, signes: 0,
  enLigne: 0, signesEnLigne: 0, nonTraites: 0, depense: 0, clics: 0, impressions: 0,
  delais: [], sousUneHeure: 0, delaiPositionnement: [],
  delaiEnLigne: [], delaiAppel: [],
});

function mediane(liste) {
  if (!liste.length) return null;
  const t = [...liste].sort((a, b) => a - b);
  const m = Math.floor(t.length / 2);
  return t.length % 2 ? t[m] : Math.round((t[m - 1] + t[m]) / 2);
}

function finaliser(c) {
  const tx = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
  const cout = (d, n) => (n > 0 && d > 0 ? Math.round((d / n) * 100) / 100 : null);
  return {
    ...c,
    depense: Math.round(c.depense * 100) / 100,
    tauxContact: tx(c.contactes, c.leads),
    tauxPositionnement: tx(c.positionnes, c.leads),
    tauxArgumente: tx(c.argumentes, c.positionnes),
    tauxSignature: tx(c.signes, c.positionnes),
    tauxSignatureGlobal: tx(c.signes, c.leads),
    tauxMorts: tx(c.morts, c.leads),
    parAppel: c.positionnes - c.enLigne,
    tauxAutoReservation: tx(c.enLigne, c.positionnes),
    tauxLeadVersEnLigne: tx(c.enLigne, c.leads),
    tauxLeadVersAppel: tx(c.positionnes - c.enLigne, c.leads),
    signesEnLigne: c.signesEnLigne,
    signesParAppel: c.signes - c.signesEnLigne,
    tauxSignatureEnLigne: tx(c.signesEnLigne, c.enLigne),
    tauxSignatureParAppel: tx(c.signes - c.signesEnLigne, c.positionnes - c.enLigne),
    delaiEnLigneMedianJours: mediane(c.delaiEnLigne),
    delaiAppelMedianJours: mediane(c.delaiAppel),
    coutParLead: cout(c.depense, c.leads),
    coutParPositionne: cout(c.depense, c.positionnes),
    coutParPositionneEnLigne: cout(c.depense, c.enLigne),
    coutParSigne: cout(c.depense, c.signes),
    delaiMedianMin: mediane(c.delais),
    partSousUneHeure: tx(c.sousUneHeure, c.contactes),
    delaiPositionnementMedianJours: mediane(c.delaiPositionnement),
    delais: undefined,
    delaiPositionnement: undefined,
    delaiEnLigne: undefined,
    delaiAppel: undefined,
  };
}

/* ---------------- Route ---------------- */

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, erreur: "Méthode non autorisée" });
  }

  const { code, du, au } = req.body || {};
  const codes = (process.env.ACCESS_CODES || "").split(",").map((c) => c.trim());
  if (!code || !codes.includes(code)) {
    return res.status(401).json({ ok: false, erreur: "Code d'accès invalide" });
  }
  if (!du || !au) {
    return res.status(400).json({ ok: false, erreur: "Période manquante" });
  }

  try {
    const veille = new Date(new Date(du).getTime() - 86400000).toISOString().slice(0, 10);
    const lendemain = new Date(new Date(au).getTime() + 86400000).toISOString().slice(0, 10);

    const [leads, commerciaux, meta, google, googleDetail, concurrents] = await Promise.all([
      lireLeads(veille, lendemain),
      lireTable(TABLE_COMMERCIAUX, new URLSearchParams([["fields[]", "PRENOM"]])),
      lireDepenses("facebook", du, au),
      lireDepenses("google_ads", du, au),
      lireGoogleDetail(du, au),
      lireConcurrents(),
    ]);
    const [googleJour, googleCampagne] = googleDetail;

    const nomsConseillers = Object.fromEntries(
      commerciaux.map((c) => [c.id, c.fields.PRENOM || "?"])
    );

    const cohortes = {
      google: vide(), meta_form: vide(), meta_lp: vide(), autre: vide(),
    };
    const creatives = {};
    const parConseiller = {};
    const parJour = {};
    const gLeadsParJour = {}; // leads Google par jour d'arrivée
    const gPosParJour = {};   // positionnés Google par jour de positionnement

    for (const l of leads) {
      const f = l.fields;
      const k = cohorteLead(f);
      const c = cohortes[k];
      const statut = String(f.STATUT || "");

      c.leads += 1;
      if (f.HORODATAGE_1ER_APPEL) {
        c.contactes += 1;
        const d = Number(f.DELAI_1ER_APPEL_MIN);
        if (Number.isFinite(d) && d >= 0) {
          c.delais.push(d);
          if (d <= 60) c.sousUneHeure += 1;
        }
      }
      if (statut === "Non-traité") c.nonTraites += 1;
      if (STATUTS_MORTS.includes(statut)) c.morts += 1;
      if (STATUTS_ARGUMENTES.includes(statut)) c.argumentes += 1;
      if (statut === "Signé" || f.DATE_SIGNATURE) c.signes += 1;

      if (f.DATE_POSITIONNEMENT) {
        const enLigne = String(f.CALENDAR_EVENT_ID || "").includes("calendly");
        c.positionnes += 1;
        if (enLigne) {
          c.enLigne += 1;
          if (statut === "Signé" || f.DATE_SIGNATURE) c.signesEnLigne += 1;
        }
        if (f.HORODATAGE_ARRIVEE) {
          const j = (new Date(f.DATE_POSITIONNEMENT) - new Date(f.HORODATAGE_ARRIVEE)) / 86400000;
          if (j >= 0 && j < 120) {
            const arrondi = Math.round(j * 10) / 10;
            c.delaiPositionnement.push(arrondi);
            (enLigne ? c.delaiEnLigne : c.delaiAppel).push(arrondi);
          }
        }
        const rec = (f.ATTRIBUTION || [])[0];
        if (rec) {
          const nom = nomsConseillers[rec] || "Inconnu";
          parConseiller[nom] = parConseiller[nom] || { positionnes: 0, signes: 0 };
          parConseiller[nom].positionnes += 1;
          if (statut === "Signé") parConseiller[nom].signes += 1;
        }
      }

      const jour = String(f.DATE || "").slice(0, 10);
      if (jour) {
        parJour[jour] = parJour[jour] || { google: 0, meta_form: 0, meta_lp: 0, positionnes: 0 };
        if (parJour[jour][k] !== undefined) parJour[jour][k] += 1;
        if (f.DATE_POSITIONNEMENT) parJour[jour].positionnes += 1;
      }

      if (k === "google") {
        if (jour) gLeadsParJour[jour] = (gLeadsParJour[jour] || 0) + 1;
        if (f.DATE_POSITIONNEMENT) {
          const dp = String(f.DATE_POSITIONNEMENT).slice(0, 10);
          if (dp) gPosParJour[dp] = (gPosParJour[dp] || 0) + 1;
        }
      }

      if (k === "meta_lp") {
        const pub = String(f.utm_content || "(sans UTM)").replace(/\+/g, " ");
        creatives[pub] = creatives[pub] || {
          publicite: pub,
          campagne: String(f.utm_campaign || "").replace(/\+/g, " "),
          leads: 0, positionnes: 0, enLigne: 0, signes: 0, depense: 0,
        };
        creatives[pub].leads += 1;
        if (f.DATE_POSITIONNEMENT) {
          creatives[pub].positionnes += 1;
          if (String(f.CALENDAR_EVENT_ID || "").includes("calendly")) {
            creatives[pub].enLigne += 1;
          }
        }
        if (statut === "Signé") creatives[pub].signes += 1;
      }
    }

    const ajouterDepense = (lignes, connecteur) => {
      for (const d of lignes) {
        const k = cohorteDepense(connecteur, d.campaign);
        const montant = Number(d.spend) || 0;
        cohortes[k].depense += montant;
        cohortes[k].clics += Number(d.clicks) || 0;
        cohortes[k].impressions += Number(d.impressions) || 0;

        if (k === "meta_lp") {
          const pub = String(d.ad_name || "(sans nom)").replace(/\+/g, " ");
          creatives[pub] = creatives[pub] || {
            publicite: pub, campagne: String(d.campaign || ""),
            leads: 0, positionnes: 0, enLigne: 0, signes: 0, depense: 0,
          };
          creatives[pub].depense += montant;
        }
      }
    };
    ajouterDepense(meta, "facebook");
    ajouterDepense(google, "google_ads");

    const listeCreatives = Object.values(creatives)
      .map((c) => ({
        ...c,
        depense: Math.round(c.depense * 100) / 100,
        coutParLead: c.leads ? Math.round((c.depense / c.leads) * 100) / 100 : null,
        coutParPositionne: c.positionnes
          ? Math.round((c.depense / c.positionnes) * 100) / 100
          : null,
        tauxPositionnement: c.leads
          ? Math.round((c.positionnes / c.leads) * 1000) / 10
          : null,
      }))
      .sort((a, b) => (b.positionnes - a.positionnes) || (b.leads - a.leads));

    const cohortesFinal = Object.fromEntries(
      Object.entries(cohortes).map(([k, v]) => [k, finaliser(v)])
    );

    /* ---------------- Détail Google Ads (onglet dédié) ---------------- */
    const n = (v) => Number(v) || 0;
    const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
    const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
    const jourVide = (d) => ({
      date: d, spend: 0, clicks: 0, impressions: 0, conversions: 0,
      ctr: null, cpc: null, tauxImpr: null, perduBudget: null,
      perduRang: null, absTop: null, top: null, positionnes: 0, leadsAirtable: 0,
    });

    const jourMap = {};
    for (const row of googleJour) {
      const d = String(row.date || "").slice(0, 10);
      if (!d) continue;
      const impressions = Math.round(n(row.impressions));
      const clicks = Math.round(n(row.clicks));
      const spend = n(row.spend);
      jourMap[d] = {
        date: d,
        spend: r2(spend),
        clicks,
        impressions,
        conversions: r1(n(row.conversions)),
        ctr: impressions ? r1((clicks / impressions) * 100) : null,
        cpc: clicks ? r2(spend / clicks) : null,
        tauxImpr: r1(n(row.search_impression_share) * 100),
        perduBudget: r1(n(row.search_budget_lost_impression_share) * 100),
        perduRang: r1(n(row.search_rank_lost_impression_share) * 100),
        absTop: r1(n(row.search_absolute_top_impression_share) * 100),
        top: r1(n(row.search_top_impression_share) * 100),
        positionnes: 0,
        leadsAirtable: 0,
      };
    }
    for (const [d, v] of Object.entries(gLeadsParJour)) {
      (jourMap[d] = jourMap[d] || jourVide(d)).leadsAirtable = v;
    }
    for (const [d, v] of Object.entries(gPosParJour)) {
      (jourMap[d] = jourMap[d] || jourVide(d)).positionnes = v;
    }
    const serieGoogle = Object.values(jourMap).sort((a, b) => a.date.localeCompare(b.date));

    const sImpr = serieGoogle.reduce((s, d) => s + n(d.impressions), 0);
    const sClicks = serieGoogle.reduce((s, d) => s + n(d.clicks), 0);
    const sSpend = serieGoogle.reduce((s, d) => s + n(d.spend), 0);
    const sConv = serieGoogle.reduce((s, d) => s + n(d.conversions), 0);
    // Les taux d'impressions ne s'additionnent pas : moyenne pondérée par les impressions.
    const pond = (key) => {
      let imp = 0, acc = 0;
      for (const d of serieGoogle) {
        if (d[key] != null && d.impressions) { imp += d.impressions; acc += d[key] * d.impressions; }
      }
      return imp ? r1(acc / imp) : null;
    };

    const campagnesGoogle = (googleCampagne || [])
      .map((c) => {
        const impressions = Math.round(n(c.impressions));
        const clicks = Math.round(n(c.clicks));
        const spend = n(c.spend);
        const conv = n(c.conversions);
        return {
          campagne: String(c.campaign || "(sans nom)"),
          depense: r2(spend),
          clics: clicks,
          impressions,
          conversions: r1(conv),
          ctr: impressions ? r1((clicks / impressions) * 100) : null,
          cpc: clicks ? r2(spend / clicks) : null,
          coutParConversion: conv ? r2(spend / conv) : null,
          tauxImpr: r1(n(c.search_impression_share) * 100),
          perduBudget: r1(n(c.search_budget_lost_impression_share) * 100),
          perduRang: r1(n(c.search_rank_lost_impression_share) * 100),
        };
      })
      .sort((a, b) => b.depense - a.depense);

    const g = cohortesFinal.google;
    const googleAds = {
      serie: serieGoogle,
      parCampagne: campagnesGoogle,
      concurrents: concurrents || null,
      totaux: {
        depense: g.depense,
        leads: g.leads,
        positionnes: g.positionnes,
        coutParPositionne: g.coutParPositionne,
        tauxPositionnement: g.tauxPositionnement,
        morts: g.morts,
        tauxMorts: g.tauxMorts,
        nonTraites: g.nonTraites,
        delaiMedianMin: g.delaiMedianMin,
        partSousUneHeure: g.partSousUneHeure,
        clics: sClicks,
        impressions: sImpr,
        conversions: r1(sConv),
        ctr: sImpr ? r1((sClicks / sImpr) * 100) : null,
        cpc: sClicks ? r2(sSpend / sClicks) : null,
        coutParConversion: sConv ? r2(sSpend / sConv) : null,
        tauxImpr: pond("tauxImpr"),
        perduBudget: pond("perduBudget"),
        perduRang: pond("perduRang"),
        absTop: pond("absTop"),
        top: pond("top"),
      },
    };

    return res.status(200).json({
      ok: true,
      periode: { du, au },
      depensesDisponibles: meta.length + google.length > 0,
      cohortes: cohortesFinal,
      creatives: listeCreatives,
      parConseiller,
      parJour: Object.entries(parJour)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([jour, v]) => ({ jour, ...v })),
      googleAds,
    });
  } catch (e) {
    console.error("Erreur dashboard", e);
    return res.status(500).json({ ok: false, erreur: String(e.message || e) });
  }
}
