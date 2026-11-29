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
    if (ia >= 0 && ib > ia) for (let i = ia; i < ib; i++) f[regal[i].id] = { k: Math.max(0, regal[i].tracks.length - 1), pos: 0, fertig: true, ts: neu.ts };
  }
  return f;
}

// Was soll gespielt werden? startId = bestimmte Geschichte (sonst da weiter, wo zuletzt gehoert wurde).
// vonVorne = Geschichte am Anfang starten. kapitel = bestimmtes Kapitel der Geschichte.
// Rueckgabe { uris, position_ms, id, k } oder null, wenn das Regal leer ist.
function abspielPlan(regal, fort, stand, opt) {
  opt = opt || {};
  if (!regal || !regal.length) return null;
  fort = fort || {};
  let gi = -1, k = 0, pos = 0;
  if (opt.startId) gi = regal.findIndex((g) => g.id === opt.startId);
  if (gi < 0 && stand && stand.id) gi = regal.findIndex((g) => g.id === stand.id);
  if (gi < 0) { gi = regal.findIndex((g) => !(fort[g.id] && fort[g.id].fertig)); if (gi < 0) gi = 0; }
  const g = regal[gi], f = fort[g.id];
  if (opt.kapitel != null) { k = Math.max(0, Math.min(g.tracks.length - 1, opt.kapitel | 0)); pos = 0; }
  else if (opt.vonVorne) { k = 0; pos = 0; }
  else if (f && f.fertig) {
    // fertig gehoert: beim Weiterhoeren die naechste Geschichte, bei gezielter Auswahl von vorne
    if (!opt.startId && gi + 1 < regal.length) return abspielPlan(regal, fort, { id: regal[gi + 1].id }, { startId: regal[gi + 1].id, vonVorne: true });
    k = 0; pos = 0;
  } else if (f) {
    k = Math.min(f.k || 0, g.tracks.length - 1); pos = f.pos || 0;
    const t = g.tracks[k];
    if (t && pos >= (t.ms || 0) - ENDE_PUFFER) { // Kapitel war fast zu Ende: naechstes Kapitel
      if (k + 1 < g.tracks.length) { k += 1; pos = 0; }
      else if (gi + 1 < regal.length && !opt.startId) return abspielPlan(regal, fort, null, { startId: regal[gi + 1].id, vonVorne: true });
      else { k = 0; pos = 0; }
    }
  }
  const uris = [];
  for (let i = gi; i < regal.length && uris.length < MAX_URIS; i++) {
    const ts = regal[i].tracks.slice(i === gi ? k : 0);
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

module.exports = { karte, prozent, rest, standAus, fortschrittNeu, abspielPlan, nachAlbenTeilen, MAX_URIS, ENDE_PUFFER };
