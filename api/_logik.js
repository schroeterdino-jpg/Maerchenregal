"use strict";
// Reine Logik ohne Netz: wo steht man, was wird als Naechstes gespielt. Wird von den Tests direkt geprueft.

const MAX_URIS = 100; // so viele Kapitel schicken wir Spotify auf einmal (reicht fuer mehrere Stunden)
const ENDE_PUFFER = 8000; // weniger als 8 Sekunden vor Schluss gilt ein Kapitel als zu Ende gehoert
const ZURUECK = 3000; // beim Weiterhoeren 3 Sekunden zurueck, damit kein Wort fehlt

// Kapitel-Adresse -> { g: Index der Geschichte, k: Index des Kapitels }
function karte(regal) {
  const m = {};
  (regal || []).forEach((g, gi) => (g.tracks || []).forEach((t, ki) => { if (t && t.uri && !m[t.uri]) m[t.uri] = { g: gi, k: ki }; }));
  return m;
}

// Fortschritt einer Geschichte in Prozent (0..100)
function prozent(g, f) {
  if (!g || !f) return 0;
  if (f.fertig) return 100;
  const ts = g.tracks || [];
  let gesamt = 0, gehoert = 0;
  ts.forEach((t, i) => { const ms = t.ms || 0; gesamt += ms; if (i < f.k) gehoert += ms; else if (i === f.k) gehoert += Math.min(f.pos || 0, ms); });
  return gesamt ? Math.max(0, Math.min(100, Math.round((gehoert / gesamt) * 100))) : 0;
}

// Restzeit in Millisekunden
function rest(g, f) {
  const ts = (g && g.tracks) || [];
  let r = 0;
  const k = f ? f.k : 0, pos = f ? f.pos || 0 : 0;
  if (f && f.fertig) return 0;
  ts.forEach((t, i) => { if (i > k) r += t.ms || 0; else if (i === k) r += Math.max(0, (t.ms || 0) - pos); });
  return r;
}

// Neuer Stand aus dem, was Spotify gerade meldet. Gibt null zurueck, wenn es keine Geschichte aus dem Regal ist.
function standAus(regal, uri, pos, spielt, jetzt) {
  const ort = karte(regal)[uri];
  if (!ort) return null;
  const g = regal[ort.g], t = g.tracks[ort.k];
  const letztes = ort.k === g.tracks.length - 1;
  const fertig = letztes && (t.ms || 0) > 0 && pos >= (t.ms || 0) - ENDE_PUFFER && !spielt;
  return { id: g.id, k: ort.k, pos: Math.max(0, pos || 0), spielt: !!spielt, ts: jetzt || Date.now(), fertig };
}

// Fortschritte nachziehen: die aktuelle Geschichte bekommt den Stand, alle frueheren im Regal,
// die in dieser Sitzung durchgelaufen sind, zaehlen als fertig.
function fortschrittNeu(fort, regal, alt, neu) {
  const f = Object.assign({}, fort || {});
  if (!neu) return f;
  f[neu.id] = { k: neu.k, pos: neu.pos, fertig: !!neu.fertig, ts: neu.ts };
  if (alt && alt.id && alt.id !== neu.id) {
    const ia = regal.findIndex((g) => g.id === alt.id), ib = regal.findIndex((g) => g.id === neu.id);
    if (ia === regal.length - 1 && ib === 0 && regal.length > 1) { // Runde zu Ende: alles wieder offen, die erste laeuft
      for (const g of regal) delete f[g.id];
      f[neu.id] = { k: neu.k, pos: neu.pos, fertig: !!neu.fertig, ts: neu.ts };
      return f;
    }
    if (ia >= 0 && ib > ia) for (let i = ia; i < ib; i++) f[regal[i].id] = { k: Math.max(0, regal[i].tracks.length - 1), pos: 0, fertig: true, ts: neu.ts };
  }
  return f;
}

// Was soll gespielt werden? startId = bestimmte Geschichte (sonst da weiter, wo zuletzt gehoert wurde).
// vonVorne = Geschichte am Anfang starten. kapitel = bestimmtes Kapitel der Geschichte.
// Rueckgabe { uris, position_ms, id, k } oder null, wenn das Regal leer ist.
// Naechste noch nicht fertige Geschichte nach gi (sonst von vorne im Regal), -1 wenn alles gehoert ist
function naechsteOffene(regal, fort, gi) {
  for (let n = 1; n < regal.length; n++) { const j = (gi + n) % regal.length; if (!(fort[regal[j].id] && fort[regal[j].id].fertig)) return j; }
  return -1;
}

// Darf ein Spotify-Zustand den gespeicherten Stand ueberschreiben?
// Wenn Spotify am Ende der Liste (oder nach einem Stopp) pausiert auf den ersten Titel zurueckspringt,
// ist das kein echter Hoerstand: pausierte Spruenge an eine ganz andere Stelle werden ignoriert.
function standUebernehmen(alt, neu) {
  if (!neu) return false;
  if (neu.spielt || !alt || !alt.id) return true;
  return neu.id === alt.id && Math.abs((neu.k || 0) - (alt.k || 0)) <= 1;
}

// Laeuft gerade einer der letzten Titel der an Spotify geschickten Liste? Dann rechtzeitig nachfuellen.
function nachfuellenNoetig(liste, uri) {
  const i = (liste || []).indexOf(uri);
  return i >= 0 && i >= liste.length - 2;
}

function abspielPlan(regal, fort, stand, opt) {
  opt = opt || {};
  if (!regal || !regal.length) return null;
  fort = fort || {};
  let gi = -1, k = 0, pos = 0;
  if (opt.startId) gi = regal.findIndex((g) => g.id === opt.startId);
  if (gi < 0 && stand && stand.id) gi = regal.findIndex((g) => g.id === stand.id);
  if (gi < 0) { gi = regal.findIndex((g) => !(fort[g.id] && fort[g.id].fertig)); if (gi < 0) gi = 0; }
  const g = regal[gi], f = fort[g.id], gezielt = !!opt.startId && !opt.auto;
  if (opt.kapitel != null) { k = Math.max(0, Math.min(g.tracks.length - 1, opt.kapitel | 0)); pos = 0; }
  else if (opt.vonVorne) { k = 0; pos = 0; }
  else if (f && f.fertig) {
    // fertig gehoert: beim Weiterhoeren die naechste noch nicht fertige Geschichte (dort, wo sie war), bei gezielter Auswahl von vorne
    const j = gezielt ? -1 : naechsteOffene(regal, fort, gi);
    if (j >= 0) return abspielPlan(regal, fort, null, { startId: regal[j].id, auto: true });
    if (!gezielt && regal.length > 1) { const p = abspielPlan(regal, {}, null, { startId: regal[0].id, vonVorne: true }); p.neueRunde = true; return p; } // alles gehoert: wieder bei Geschichte 1
    k = 0; pos = 0;
  } else if (f) {
    k = Math.min(f.k || 0, g.tracks.length - 1); pos = f.pos || 0;
    const t = g.tracks[k];
    if (t && pos >= (t.ms || 0) - ENDE_PUFFER) { // Kapitel war fast zu Ende: naechstes Kapitel
      if (k + 1 < g.tracks.length) { k += 1; pos = 0; }
      else if (!gezielt && naechsteOffene(regal, fort, gi) >= 0) return abspielPlan(regal, fort, null, { startId: regal[naechsteOffene(regal, fort, gi)].id, auto: true });
      else if (!gezielt && regal.length > 1) { const p = abspielPlan(regal, {}, null, { startId: regal[0].id, vonVorne: true }); p.neueRunde = true; return p; }
      else { k = 0; pos = 0; }
    }
  }
  const uris = [];
  for (let n = 0; n < regal.length && uris.length < MAX_URIS; n++) { // im Kreis: nach der letzten Geschichte kommt wieder die erste
    const i = (gi + n) % regal.length;
    const ts = regal[i].tracks.slice(n === 0 ? k : 0);
    for (const t of ts) { if (uris.length >= MAX_URIS) break; uris.push(t.uri); }
  }
  return { uris, position_ms: Math.max(0, pos - (pos > ZURUECK ? ZURUECK : 0)), id: g.id, k };
}

// Kapitel einer Playlist in Geschichten aufteilen (aufeinanderfolgende Kapitel desselben Albums = eine Geschichte)
function nachAlbenTeilen(tracks) {
  const out = [];
  for (const t of tracks || []) {
    if (!t || !t.uri) continue;
    const letzte = out[out.length - 1];
    if (letzte && letzte.albumId && letzte.albumId === t.albumId) letzte.tracks.push({ uri: t.uri, ms: t.ms || 0, name: t.name || "" });
    else out.push({ albumId: t.albumId || "", name: t.album || t.name || "Geschichte", sub: t.kuenstler || "", cover: t.cover || "", tracks: [{ uri: t.uri, ms: t.ms || 0, name: t.name || "" }] });
  }
  return out.map((g) => ({ id: g.albumId ? "spotify:album:" + g.albumId : "eigen:" + g.tracks[0].uri, uri: g.albumId ? "spotify:album:" + g.albumId : "", name: g.name, sub: g.sub, cover: g.cover, tracks: g.tracks }));
}

// ---------- Einschlaf-Timer ----------
// schlaf: { ende, vol0 } (vol0 = Lautstaerke vor dem Leiserwerden). sp: { spielt, vol, kannLeiser } oder null.
// Gibt { aktion: "nichts" | "leiser" | "stopp" | "aufraeumen", vol?, schlaf? }
const LEISER_AB = 5 * 60000;
function timerSchritt(schlaf, jetzt, sp) {
  if (!schlaf || !schlaf.ende) return { aktion: "nichts" };
  const rest = schlaf.ende - jetzt;
  if (rest <= 15000) return { aktion: sp && sp.spielt ? "stopp" : "aufraeumen", vol: schlaf.vol0 != null ? schlaf.vol0 : null };
  if (!sp || !sp.spielt || !sp.kannLeiser || sp.vol == null || rest > LEISER_AB) return { aktion: "nichts" };
  const vol0 = schlaf.vol0 != null ? schlaf.vol0 : sp.vol;
  const ziel = Math.round(vol0 * Math.max(0.15, Math.min(1, rest / LEISER_AB)));
  const neu = Object.assign({}, schlaf, { vol0 });
  if (ziel < sp.vol) return { aktion: "leiser", vol: ziel, schlaf: neu };
  return schlaf.vol0 == null ? { aktion: "merken", schlaf: neu } : { aktion: "nichts" };
}

// ---------- Geschichte per Sprache finden ("spiel Aladdin") ----------
function norm(t) {
  return String(t || "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[^a-z0-9 ]+/g, " ").replace(/\b(die|der|das|und|von|vom|mit|geschichte|hoerspiel|hoerbuch|disney|pixar|film|zum|bitte|mal)\b/g, " ").replace(/\s+/g, " ").trim();
}
function findeGeschichte(regal, text) {
  const q = norm(text).split(" ").filter((w) => w.length > 1);
  if (!q.length) return null;
  let best = null, bestWert = 0;
  for (const g of regal || []) {
    const w = norm(g.name).split(" ").filter(Boolean);
    if (!w.length) continue;
    let treffer = 0;
    for (const x of q) if (w.some((y) => y === x || (x.length >= 4 && (y.startsWith(x) || x.startsWith(y) && y.length >= 4)))) treffer++;
    const wert = treffer / q.length + (treffer ? 0.01 * treffer / w.length : 0);
    if (wert > bestWert) { bestWert = wert; best = g; }
  }
  return bestWert >= 0.5 ? best : null;
}

module.exports = { standUebernehmen, nachfuellenNoetig, naechsteOffene, findeGeschichte, timerSchritt, LEISER_AB, karte, prozent, rest, standAus, fortschrittNeu, abspielPlan, nachAlbenTeilen, MAX_URIS, ENDE_PUFFER };
