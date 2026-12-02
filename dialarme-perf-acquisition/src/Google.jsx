import React, { useState, useEffect, useRef } from "react";

/* Palette alignée sur App.jsx */
const C = {
  jaune: "#E3DC00",
  anthracite: "#2F2F2E",
  fond: "#F4F4F3",
  blanc: "#FFFFFF",
  gris: "#6B6B6A",
  grisClair: "#9AA0A6",
  ligne: "#E4E4E3",
  vert: "#1F7A5C",
  rouge: "#C8102E",
  orange: "#E8833A",
  bleu: "#4285F4",
  bleuFonce: "#1A73E8",
  violet: "#8430CE",
};

/* ---------- formats ---------- */
const fmtVal = (v, u) => {
  if (v == null || Number.isNaN(v)) return "—";
  if (u === "pct") return `${String(v).replace(".", ",")} %`;
  if (u === "chf") return `${Math.round(v).toLocaleString("fr-CH")} CHF`;
  if (u === "min") return `${v} min`;
  return Math.round(v).toLocaleString("fr-CH");
};
const fmtAxe = (v, u) => {
  if (u === "pct") return `${Math.round(v)}%`;
  if (u === "chf" || u === "nb") {
    if (Math.abs(v) >= 1000) return `${(v / 1000).toFixed(Math.abs(v) >= 10000 ? 0 : 1)}k`;
    return `${Math.round(v)}`;
  }
  return `${Math.round(v)}`;
};
const fmtJour = (d) => (d && d.length >= 10 ? `${d.slice(8, 10)}.${d.slice(5, 7)}` : d || "");

/* ---------- graphique en courbes (SVG, sans dépendance) ---------- */
function Courbe({ titre, note, data = [], series = [], unite = "nb", hauteur = 200, baseZero = true, remplir = false }) {
  const ref = useRef(null);
  const [w, setW] = useState(680);
  const [hi, setHi] = useState(null);

  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const cw = entries[0]?.contentRect?.width;
      if (cw) setW(Math.max(260, Math.round(cw)));
    });
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);

  const H = hauteur;
  const pad = { l: 46, r: 16, t: 14, b: 24 };
  const plotW = Math.max(10, w - pad.l - pad.r);
  const plotH = Math.max(10, H - pad.t - pad.b);
  const n = data.length;

  let vmax = -Infinity, vmin = Infinity;
  for (const row of data)
    for (const s of series) {
      const v = row[s.key];
      if (v == null || Number.isNaN(v)) continue;
      if (v > vmax) vmax = v;
      if (v < vmin) vmin = v;
    }
  if (vmax === -Infinity) { vmax = 1; vmin = 0; }
  if (baseZero) vmin = Math.min(0, vmin);
  if (vmin === vmax) vmax = vmin + 1;
  vmax = vmax + (vmax - vmin) * 0.08;

  const X = (i) => pad.l + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const Y = (v) => pad.t + plotH - ((v - vmin) / (vmax - vmin)) * plotH;

  const ticks = 4;
  const yvals = Array.from({ length: ticks + 1 }, (_, i) => vmin + ((vmax - vmin) * i) / ticks);
  const nLab = Math.min(6, Math.max(1, n));
  const xIdx = n <= 1 ? [0] : Array.from({ length: nLab }, (_, i) => Math.round((i / (nLab - 1)) * (n - 1)));

  const path = (key) => {
    let d = "", pen = false;
    data.forEach((row, i) => {
      const v = row[key];
      if (v == null || Number.isNaN(v)) { pen = false; return; }
      d += `${pen ? "L" : "M"}${X(i).toFixed(1)} ${Y(v).toFixed(1)} `;
      pen = true;
    });
    return d.trim();
  };
  const aire = (key) => {
    const pts = [];
    data.forEach((row, i) => {
      const v = row[key];
      if (v != null && !Number.isNaN(v)) pts.push([X(i), Y(v)]);
    });
    if (pts.length < 2) return "";
    const base = (pad.t + plotH).toFixed(1);
    let d = `M${pts[0][0].toFixed(1)} ${base} `;
    pts.forEach((p) => (d += `L${p[0].toFixed(1)} ${p[1].toFixed(1)} `));
    d += `L${pts[pts.length - 1][0].toFixed(1)} ${base} Z`;
    return d;
  };

  const onMove = (e) => {
    const svg = ref.current?.querySelector("svg");
    if (!svg || n === 0) return;
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * w;
    let idx = Math.round(((px - pad.l) / plotW) * (n - 1));
    idx = Math.max(0, Math.min(n - 1, idx));
    setHi(idx);
  };

  const dernier = (key) => {
    for (let i = data.length - 1; i >= 0; i--) {
      const v = data[i][key];
      if (v != null && !Number.isNaN(v)) return v;
    }
    return null;
  };

  const tipGauche = hi != null && X(hi) > pad.l + plotW * 0.55;
  const tipW = 150;
  const tipLignes = series.length + 1;
  const tipH = 16 + tipLignes * 15;

  return (
    <div style={{ background: C.blanc, borderRadius: 12, border: `1px solid ${C.ligne}`, padding: 16 }}>
      <div style={{ fontSize: 14, fontWeight: 700, color: C.anthracite }}>{titre}</div>
      {note && <div style={{ fontSize: 11.5, color: C.gris, marginTop: 3, lineHeight: 1.35 }}>{note}</div>}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 14, margin: "10px 0 4px" }}>
        {series.map((s) => (
          <div key={s.key} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: C.gris }}>
            <span style={{ width: 14, height: 3, borderRadius: 2, background: s.couleur }} />
            {s.nom} <strong style={{ color: C.anthracite }}>{fmtVal(dernier(s.key), unite)}</strong>
          </div>
        ))}
      </div>

      <div ref={ref} style={{ width: "100%" }}>
        {n === 0 ? (
          <div style={{ padding: "28px 0", color: C.gris, fontSize: 13 }}>Aucune donnée sur cette période.</div>
        ) : (
          <svg width={w} height={H} onMouseMove={onMove} onMouseLeave={() => setHi(null)} style={{ display: "block" }}>
            {yvals.map((v, i) => (
              <g key={i}>
                <line x1={pad.l} y1={Y(v)} x2={pad.l + plotW} y2={Y(v)} stroke={C.ligne} strokeWidth={1} />
                <text x={pad.l - 6} y={Y(v) + 3} textAnchor="end" fontSize="10" fill={C.gris}>{fmtAxe(v, unite)}</text>
              </g>
            ))}
            {xIdx.map((i) => (
              <text key={i} x={X(i)} y={H - 7} textAnchor="middle" fontSize="10" fill={C.gris}>{fmtJour(data[i].date)}</text>
            ))}

            {remplir && series.length === 1 && <path d={aire(series[0].key)} fill={series[0].couleur} opacity={0.1} />}
            {series.map((s) => (
              <path key={s.key} d={path(s.key)} fill="none" stroke={s.couleur} strokeWidth={s.largeur || 2} strokeLinejoin="round" strokeLinecap="round" />
            ))}

            {series.map((s) => {
              const v = dernier(s.key);
              const idx = (() => { for (let i = data.length - 1; i >= 0; i--) if (data[i][s.key] != null) return i; return -1; })();
              return idx >= 0 ? <circle key={s.key} cx={X(idx)} cy={Y(v)} r={3} fill={s.couleur} /> : null;
            })}

            {hi != null && (
              <g>
                <line x1={X(hi)} y1={pad.t} x2={X(hi)} y2={pad.t + plotH} stroke={C.anthracite} strokeWidth={1} strokeDasharray="3 3" opacity={0.4} />
                {series.map((s) => data[hi][s.key] != null && (
                  <circle key={s.key} cx={X(hi)} cy={Y(data[hi][s.key])} r={3.5} fill={s.couleur} stroke={C.blanc} strokeWidth={1} />
                ))}
                <g transform={`translate(${tipGauche ? X(hi) - tipW - 8 : X(hi) + 8}, ${pad.t})`}>
                  <rect width={tipW} height={tipH} rx={6} fill={C.anthracite} opacity={0.95} />
                  <text x={10} y={16} fontSize="11" fontWeight="700" fill={C.blanc}>{fmtJour(data[hi].date)}</text>
                  {series.map((s, k) => (
                    <text key={s.key} x={10} y={32 + k * 15} fontSize="11" fill={C.blanc}>
                      <tspan fill={s.couleur}>■ </tspan>{s.nom} : {fmtVal(data[hi][s.key], unite)}
                    </text>
                  ))}
                </g>
              </g>
            )}
          </svg>
        )}
      </div>
    </div>
  );
}

/* ---------- tuile KPI ---------- */
// Calcule le delta vs période précédente. sens : "haut" (hausse = bien),
// "bas" (baisse = bien), "neutre" (gris). Les % sont comparés en points.
function deltaInfo(cur, prec, unite, sens) {
  if (cur == null || prec == null) return null;
  const fleche = (up) => (up ? "▲" : "▼");
  let up, txt;
  if (unite === "pct") {
    const d = Math.round((cur - prec) * 10) / 10;
    if (d === 0) return { txt: "= stable", couleur: C.grisClair };
    up = d > 0;
    txt = `${fleche(up)} ${Math.abs(d).toString().replace(".", ",")} pts`;
  } else {
    if (!prec) return null;
    const d = Math.round(((cur - prec) / Math.abs(prec)) * 1000) / 10;
    if (d === 0) return { txt: "= stable", couleur: C.grisClair };
    up = d > 0;
    txt = `${fleche(up)} ${Math.abs(d).toString().replace(".", ",")} %`;
  }
  let couleur = C.grisClair;
  if (sens === "haut") couleur = up ? C.vert : C.rouge;
  else if (sens === "bas") couleur = up ? C.rouge : C.vert;
  return { txt, couleur };
}

function TuileD({ label, valeur, prec, unite = "nb", sens = "neutre", accent, aide }) {
  const d = deltaInfo(valeur, prec, unite, sens);
  return (
    <div style={{ background: C.blanc, borderRadius: 12, border: `1px solid ${C.ligne}`, padding: "16px 18px" }}>
      <div style={{ fontSize: 12, color: C.gris, marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 800, color: accent || C.anthracite }}>{fmtVal(valeur, unite)}</div>
      {d ? (
        <div style={{ fontSize: 12, fontWeight: 700, color: d.couleur, marginTop: 5 }}>
          {d.txt} <span style={{ color: C.grisClair, fontWeight: 400 }}>vs préc.</span>
        </div>
      ) : aide ? (
        <div style={{ fontSize: 11, color: C.grisClair, marginTop: 5 }}>{aide}</div>
      ) : null}
    </div>
  );
}

function Titre({ children, note }) {
  return (
    <div style={{ margin: "26px 0 12px" }}>
      <h2 style={{ fontSize: 16, margin: 0, color: C.anthracite }}>{children}</h2>
      {note && <p style={{ fontSize: 12.5, color: C.gris, margin: "4px 0 0", maxWidth: 820, lineHeight: 1.4 }}>{note}</p>}
    </div>
  );
}

const grille = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(330px, 1fr))", gap: 16 };

/* ---------- onglet Google Ads ---------- */
export default function OngletGoogle({ g }) {
  const chf = (v) => fmtVal(v, "chf");
  const pct = (v) => fmtVal(v, "pct");
  const nb = (v) => fmtVal(v, "nb");

  if (!g) return <p style={{ color: C.gris }}>Aucune donnée Google Ads sur cette période.</p>;
  const t = g.totaux || {};
  const tp = g.totauxPrec || {};
  const pp = g.periodePrec;
  const serie = g.serie || [];

  // Coût / positionné en moyenne glissante 7 jours (lisse le bruit des faibles volumes quotidiens)
  const ROLL = 7;
  const serieCout = serie.map((d, i) => {
    let s = 0, p = 0;
    for (let j = Math.max(0, i - ROLL + 1); j <= i; j++) {
      s += serie[j].spend || 0;
      p += serie[j].positionnes || 0;
    }
    return { date: d.date, coutPos: p > 0 ? Math.round((s / p) * 100) / 100 : null };
  });

  return (
    <div>
      <Titre note="Tout l'onglet est au niveau du compte Google Ads (Search + PMax). Les « conversions » sont le signal de la régie (formulaire Devis sur mesure + appels), à distinguer du lead positionné réel, issu d'Airtable.">
        Google Ads — détail
      </Titre>

      {/* North Star — avec évolution vs période précédente */}
      {pp && (
        <div style={{ fontSize: 12, color: C.gris, margin: "0 0 10px" }}>
          Évolution vs période précédente de même durée ({fmtJour(pp.du)} – {fmtJour(pp.au)}). Vert = favorable, rouge = défavorable.
        </div>
      )}
      <div style={{ ...grille, gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))" }}>
        <TuileD label="Dépense" valeur={t.depense} prec={tp.depense} unite="chf" sens="neutre" />
        <TuileD label="Leads positionnés" valeur={t.positionnes} prec={tp.positionnes} unite="nb" sens="haut" accent={C.vert} />
        <TuileD label="Coût / positionné" valeur={t.coutParPositionne} prec={tp.coutParPositionne} unite="chf" sens="bas" accent={C.vert} />
        <TuileD label="Taux de positionnement" valeur={t.tauxPositionnement} prec={tp.tauxPositionnement} unite="pct" sens="haut" />
        <TuileD label="Taux d'impressions" valeur={t.tauxImpr} prec={tp.tauxImpr} unite="pct" sens="haut" accent={C.bleu} />
        <TuileD label="% perdu — budget" valeur={t.perduBudget} prec={tp.perduBudget} unite="pct" sens="bas" accent={C.rouge} />
        <TuileD label="% perdu — classement" valeur={t.perduRang} prec={tp.perduRang} unite="pct" sens="bas" accent={C.orange} />
        <TuileD label="Leads bruts" valeur={t.leads} prec={tp.leads} unite="nb" sens="haut" />
        <TuileD label="Clics" valeur={t.clics} prec={tp.clics} unite="nb" sens="haut" />
        <TuileD label="CTR" valeur={t.ctr} prec={tp.ctr} unite="pct" sens="haut" />
        <TuileD label="CPC moyen" valeur={t.cpc} prec={tp.cpc} unite="chf" sens="bas" />
        <TuileD label="Conversions (régie)" valeur={t.conversions} prec={tp.conversions} unite="nb" sens="haut" />
        <TuileD label="Coût / conversion" valeur={t.coutParConversion} prec={tp.coutParConversion} unite="chf" sens="bas" />
        <TuileD label="Délai médian 1er appel" valeur={t.delaiMedianMin} prec={tp.delaiMedianMin} unite="min" sens="bas" />
        <TuileD label="Rappelés < 1 h" valeur={t.partSousUneHeure} prec={tp.partSousUneHeure} unite="pct" sens="haut" />
        <TuileD label="Faux leads" valeur={t.morts} prec={tp.morts} unite="nb" sens="bas" accent={C.rouge} aide={t.tauxMorts != null ? `${pct(t.tauxMorts)} des leads` : null} />
      </div>

      {/* Performance au positionné */}
      <Titre note="La dépense journalière face au volume de leads et de positionnés. Les positionnés sont datés au jour du positionnement (vue « période »), pas de l'arrivée du lead.">
        Performance au lead positionné
      </Titre>
      <div style={grille}>
        <Courbe titre="Coût / positionné — moyenne glissante 7 j (CHF)"
          note="Dépense cumulée sur 7 jours ÷ positionnés cumulés sur 7 jours. Lisse le bruit des faibles volumes quotidiens ; c'est la courbe de votre métrique de rémunération."
          data={serieCout} unite="chf" remplir series={[{ key: "coutPos", nom: "Coût / positionné (7 j)", couleur: C.vert }]} />
        <Courbe titre="Dépense par jour (CHF)" data={serie} unite="chf" remplir series={[{ key: "spend", nom: "Dépense", couleur: C.anthracite }]} />
        <Courbe titre="Leads & positionnés Google par jour" data={serie} unite="nb"
          series={[{ key: "leadsAirtable", nom: "Leads", couleur: C.grisClair }, { key: "positionnes", nom: "Positionnés", couleur: C.vert }]} />
      </div>

      {/* Visibilité & concurrence */}
      <Titre note="Le taux d'impressions = la part de la demande que vous captez. Quand vous ratez le reste, l'arbitrage dépend de la cause : « perdu budget » appelle plus de budget, « perdu classement » appelle de meilleures enchères / annonces.">
        Visibilité &amp; concurrence
      </Titre>
      <div style={grille}>
        <Courbe titre="Taux d'impressions — Search (%)" note="Part des impressions éligibles que vous avez obtenues." data={serie} unite="pct"
          remplir series={[{ key: "tauxImpr", nom: "Taux d'impressions", couleur: C.bleu }]} />
        <Courbe titre="Impressions perdues : budget vs classement (%)" note="Pourquoi vous ratez le reste de la demande." data={serie} unite="pct"
          series={[{ key: "perduBudget", nom: "Perdu — budget", couleur: C.rouge }, { key: "perduRang", nom: "Perdu — classement", couleur: C.orange }]} />
        <Courbe titre="Présence en haut de page (%)" note="Part des impressions en 1re position absolue et en haut de page." data={serie} unite="pct"
          series={[{ key: "absTop", nom: "1re position abs.", couleur: C.violet }, { key: "top", nom: "Haut de page", couleur: C.bleuFonce }]} />
      </div>

      {/* Pression concurrentielle (automatique) */}
      <Titre note="Google ne publie pas les parts d'impressions nominatives de vos concurrents via son API. Signal automatique à la place : la part de vos impressions que des concurrents vous prennent en étant mieux classés (meilleur Ad Rank). « Perdu au classement » qui monte pendant que votre taux d'impressions baisse = la concurrence gagne du terrain.">
        Pression concurrentielle
      </Titre>
      <div style={grille}>
        <Courbe titre="Vous vs concurrents dans l'enchère (%)"
          note="Votre part d'impressions captée, face au % perdu parce que des concurrents sont mieux classés que vous."
          data={serie} unite="pct" hauteur={260}
          series={[{ key: "tauxImpr", nom: "Vous (taux d'impressions)", couleur: C.bleu, largeur: 3 }, { key: "perduRang", nom: "Perdu aux concurrents (classement)", couleur: C.rouge }]} />
        <Courbe titre="Perte au classement dans le temps (%)"
          note="La tendance seule : si elle monte, vos concurrents vous passent devant de plus en plus souvent."
          data={serie} unite="pct" hauteur={260} remplir
          series={[{ key: "perduRang", nom: "Perdu au classement", couleur: C.rouge }]} />
      </div>

      {/* Volume & coût */}
      <Titre>Volume &amp; coût du trafic</Titre>
      <div style={grille}>
        <Courbe titre="Impressions par jour" data={serie} unite="nb" remplir series={[{ key: "impressions", nom: "Impressions", couleur: C.bleu }]} />
        <Courbe titre="Clics par jour" data={serie} unite="nb" remplir series={[{ key: "clicks", nom: "Clics", couleur: C.vert }]} />
        <Courbe titre="CTR (%)" data={serie} unite="pct" series={[{ key: "ctr", nom: "CTR", couleur: C.orange }]} />
        <Courbe titre="CPC moyen (CHF)" data={serie} unite="chf" series={[{ key: "cpc", nom: "CPC", couleur: C.anthracite }]} />
      </div>

      {/* Conversions plateforme */}
      <Titre note="Signal remonté par Google (formulaire Devis sur mesure + appels). Utile pour le Smart Bidding, mais à ne jamais confondre avec le lead positionné : comparez la tendance des deux.">
        Conversions plateforme
      </Titre>
      <div style={grille}>
        <Courbe titre="Conversions Google par jour" data={serie} unite="nb" remplir series={[{ key: "conversions", nom: "Conversions", couleur: C.bleu }]} />
        <Courbe titre="Conversions (régie) vs positionnés (réels)" data={serie} unite="nb"
          series={[{ key: "conversions", nom: "Conversions régie", couleur: C.bleu }, { key: "positionnes", nom: "Positionnés", couleur: C.vert }]} />
      </div>

      {/* Par campagne */}
      <Titre note="Agrégat sur la période. Les taux d'impressions ne s'additionnent pas entre campagnes (moyennes pondérées au niveau du compte dans les tuiles ci-dessus).">
        Par campagne
      </Titre>
      <TableauG
        entetes={["Campagne", "Dépense", "Impr.", "Clics", "CTR", "Conv.", "Coût/conv.", "Taux impr.", "Perdu budget", "Perdu rang"]}
        lignes={(g.parCampagne || []).map((c) => [
          c.campagne, chf(c.depense), nb(c.impressions), nb(c.clics), pct(c.ctr),
          nb(c.conversions), chf(c.coutParConversion), pct(c.tauxImpr), pct(c.perduBudget), pct(c.perduRang),
        ])}
      />
    </div>
  );
}

function TableauG({ entetes, lignes }) {
  return (
    <div style={{ background: C.blanc, borderRadius: 12, border: `1px solid ${C.ligne}`, overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
        <thead>
          <tr>
            {entetes.map((e, i) => (
              <th key={e} style={{ textAlign: i === 0 ? "left" : "right", padding: "14px 16px", borderBottom: `2px solid ${C.anthracite}`, whiteSpace: "nowrap" }}>{e}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lignes.map((l, i) => (
            <tr key={i}>
              {l.map((v, j) => (
                <td key={j} style={{ padding: "11px 16px", borderBottom: `1px solid ${C.ligne}`, textAlign: j === 0 ? "left" : "right", fontWeight: j === 0 ? 600 : 400, whiteSpace: "nowrap" }}>{v}</td>
              ))}
            </tr>
          ))}
          {!lignes.length && (
            <tr><td style={{ padding: 18, color: C.gris }}>Aucune campagne sur cette période.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
