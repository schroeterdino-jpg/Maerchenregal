"use strict";
// Alle Aufrufe der App laufen hier durch: /api/mr?a=<aktion>
const K = require("./_kern");
const L = require("./_logik");

const URI = /^spotify:(album|playlist):([A-Za-z0-9]{10,40})$/;

function antwort(res, code, j) { res.statusCode = code; res.setHeader("Content-Type", "application/json; charset=utf-8"); res.setHeader("Cache-Control", "no-store"); res.end(JSON.stringify(j)); }
async function koerper(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") { try { return JSON.parse(req.body); } catch (e) { return {}; } }
  return await new Promise((ok) => { let d = ""; req.on("data", (c) => { d += c; if (d.length > 2e5) req.destroy(); }); req.on("end", () => { try { ok(JSON.parse(d || "{}")); } catch (e) { ok({}); } }); req.on("error", () => ok({})); });
}

// Alle Kapitel eines Albums oder einer Playlist holen (seitenweise)
async function kapitel(uri) {
  const m = URI.exec(uri); if (!m) return null;
  const typ = m[1], id = m[2];
  const kopf = await K.sp("GET", "/" + typ + "s/" + id + "?market=DE" + (typ === "playlist" ? "&fields=name,images,owner(display_name)" : ""));
  if (!K.ok(kopf)) return null;
  const roh = [];
  let url = typ === "album" ? "/albums/" + id + "/tracks?limit=50&market=DE" : "/playlists/" + id + "/items?limit=50&market=DE";
  for (let seite = 0; url && seite < 12; seite++) {
    let r = await K.sp("GET", url);
    if (!K.ok(r) && seite === 0 && typ === "playlist") r = await K.sp("GET", "/playlists/" + id + "/tracks?limit=50&market=DE");
    if (!K.ok(r)) break;
    (r.json.items || []).forEach((x) => { const t = x && (x.track || x.item || x); if (t && t.uri && /:track:/.test(t.uri) && t.is_playable !== false) roh.push(t); });
    url = r.json.next || null;
  }
  const k = kopf.json || {};
  return { typ, name: k.name || "", sub: typ === "album" ? (k.artists || []).map((a) => a.name).join(", ") : ((k.owner || {}).display_name || "Playlist"), cover: K.bild(k.images), roh, albumId: typ === "album" ? id : "" };
}

// Geschichten aus Album/Playlist. einzeln=true: bei Alben jedes Stueck als eigene Geschichte (zum Reinschauen/Einzeln-Hinzufuegen)
function geschichten(uri, k, einzeln) {
  const tr = (t) => ({ uri: t.uri, ms: t.duration_ms || 0, name: t.name || "" });
  if (k.typ === "album") {
    if (einzeln) return k.roh.map((t) => ({ id: t.uri, uri: t.uri, name: t.name || "Geschichte", sub: k.name, cover: k.cover, tracks: [tr(t)] }));
    return [{ id: uri, uri, name: k.name, sub: k.sub, cover: k.cover, tracks: k.roh.map(tr) }];
  }
  return L.nachAlbenTeilen(k.roh.map((t) => ({ uri: t.uri, ms: t.duration_ms || 0, name: t.name, albumId: (t.album || {}).id || "", album: (t.album || {}).name || "", kuenstler: ((t.album || {}).artists || t.artists || []).map((y) => y.name).join(", "), cover: K.bild((t.album || {}).images) })));
}
// Spotify-Link zum Reinhoeren (oeffnet die Spotify-App)
function spLink(u) { const m = /^spotify:(album|playlist|track):([A-Za-z0-9]+)$/.exec(String(u || "")); return m ? "https://open.spotify.com/" + m[1] + "/" + m[2] : ""; }

async function timerInfo() {
  const ein = await K.lies("einstellung", {}), schlaf = await K.lies("schlaf", null);
  return { timer: ein.timer || 0, timerRest: schlaf && schlaf.ende ? Math.max(0, schlaf.ende - Date.now()) : 0 };
}

function oeffentlich(regal, fort, stand) {
  return {
    regal: regal.map((g) => ({ id: g.id, name: g.name, sub: g.sub, cover: g.cover, kapitel: g.tracks.length, prozent: L.prozent(g, fort[g.id]), rest: L.rest(g, fort[g.id]), gestartet: !!fort[g.id], fertig: !!(fort[g.id] && fort[g.id].fertig), k: fort[g.id] ? fort[g.id].k : 0, neu: !fort[g.id] && Date.now() - (g.dazu || 0) < 3 * 864e5 })),
    stand
  };
}

module.exports = async (req, res) => {
  const a = String((req.query && req.query.a) || new URL(req.url, "http://x").searchParams.get("a") || "");
  try {
    if (!K.redisInfo()) return antwort(res, 500, { fehler: "speicher_fehlt" });
    if (a === "info") {
      const t = await K.lies("token", null), b = await K.lies("besitzer", null);
      return antwort(res, 200, { clientId: K.CLIENT_ID, verbunden: !!(t && t.refresh), konto: b ? b.name : "" });
    }
    if (a === "login") {
      const b = await koerper(req);
      if (!b.code || !b.verifier || !b.redirect) return antwort(res, 400, { fehler: "unvollstaendig" });
      const konto = await K.anmelden(String(b.code), String(b.verifier), String(b.redirect));
      return antwort(res, 200, { ok: true, schluessel: await K.neuerSchluessel(), konto });
    }
    if (!(await K.erlaubt(req))) return antwort(res, 401, { fehler: "nicht_angemeldet" });

    if (a === "status") {
      const s = await K.standAktualisieren();
      const geraet = await K.lies("geraet", null);
      return antwort(res, 200, Object.assign(oeffentlich(s.regal, s.fort, s.stand), { spieler: s.spieler, geraet }, await timerInfo()));
    }
    if (a === "timer") { // Einschlaf-Timer einstellen (Minuten, 0 = aus); laeuft gerade etwas, zaehlt er ab jetzt
      const b = await koerper(req), min = Math.max(0, Math.min(180, parseInt(b.min, 10) || 0));
      await K.schreib("einstellung", Object.assign(await K.lies("einstellung", {}), { timer: min }));
      const alt = await K.lies("schlaf", null), s = await K.standAktualisieren();
      if (alt && alt.vol0 != null && s.spieler && s.spieler.geraetId) await K.sp("PUT", "/me/player/volume?volume_percent=" + alt.vol0 + "&device_id=" + encodeURIComponent(s.spieler.geraetId));
      await K.schreib("schlaf", min > 0 && s.spieler && s.spieler.spielt ? { ende: Date.now() + min * 60000, vol0: null } : null);
      return antwort(res, 200, Object.assign({ ok: true }, await timerInfo()));
    }
    if (a === "regal") {
      const regal = await K.lies("regal", []), fort = await K.lies("fort", {}), stand = await K.lies("stand", null);
      return antwort(res, 200, oeffentlich(regal, fort, stand));
    }
    if (a === "suche") {
      const q = String((req.query && req.query.q) || "").trim().slice(0, 100);
      if (!q) return antwort(res, 200, { alben: [], playlists: [] });
      const r = await K.sp("GET", "/search?q=" + encodeURIComponent(q) + "&type=album,playlist&limit=10&market=DE");
      const besitzer = await K.lies("besitzer", null);
      if (!K.ok(r)) return antwort(res, 502, { fehler: "spotify_" + r.status });
      const j = r.json || {}, L2 = (k) => ((j[k] || {}).items || []).filter(Boolean);
      return antwort(res, 200, {
        alben: L2("albums").map((x) => ({ uri: x.uri, name: x.name, sub: (x.artists || []).map((y) => y.name).join(", "), cover: K.bild(x.images), kapitel: x.total_tracks || 0 })),
        // fremde Playlists kann Spotify uns nicht mehr auslesen (seit Feb. 2026): nur eigene zeigen
        playlists: L2("playlists").filter((x) => besitzer && (x.owner || {}).id === besitzer.id).map((x) => ({ uri: x.uri, name: x.name, sub: (x.owner || {}).display_name || "", cover: K.bild(x.images) })),
        fremde: L2("playlists").filter((x) => !besitzer || (x.owner || {}).id !== besitzer.id).length
      });
    }
    if (a === "meineplaylists") {
      const r = await K.sp("GET", "/me/playlists?limit=50");
      if (!K.ok(r)) return antwort(res, 502, { fehler: "spotify_" + r.status });
      const besitzer = await K.lies("besitzer", null);
      return antwort(res, 200, { playlists: ((r.json || {}).items || []).filter((x) => x && (!besitzer || x.collaborative || (x.owner || {}).id === besitzer.id)).map((x) => ({ uri: x.uri, name: x.name, sub: ((x.tracks || x.items || {}).total || 0) + " Titel", cover: K.bild(x.images) })) });
    }
    if (a === "inhalt") { // reinschauen: was steckt in einem Album / einer Playlist
      const uri = String((req.query && req.query.uri) || "");
      if (!URI.test(uri)) return antwort(res, 400, { fehler: "ungueltig" });
      const k = await kapitel(uri);
      if (!k || !k.roh.length) return antwort(res, 502, { fehler: /^spotify:playlist:/.test(uri) ? "fremde_playlist" : "nichts_gefunden" });
      const im = new Set((await K.lies("regal", [])).map((g) => g.id));
      const teile = geschichten(uri, k, true).map((g) => ({ id: g.id, name: g.name, sub: g.sub, cover: g.cover, ms: g.tracks.reduce((s, t) => s + (t.ms || 0), 0), kapitel: g.tracks.length, link: spLink(g.uri || g.tracks[0].uri), drin: im.has(g.id) }));
      return antwort(res, 200, { typ: k.typ, name: k.name, sub: k.sub, cover: k.cover, link: spLink(uri), drin: im.has(uri), teile });
    }
    if (a === "dazu") { // Album als eine Geschichte, Playlist als mehrere (je Album eine); mit "nur" einzeln
      const b = await koerper(req), uri = String(b.uri || ""), nur = b.nur ? String(b.nur) : "";
      if (!URI.test(uri)) return antwort(res, 400, { fehler: "ungueltig" });
      const k = await kapitel(uri);
      if (!k || !k.roh.length) return antwort(res, 502, { fehler: /^spotify:playlist:/.test(uri) ? "fremde_playlist" : "nichts_gefunden" });
      const regal = await K.lies("regal", []);
      let neu = nur ? geschichten(uri, k, true).filter((g) => g.id === nur) : geschichten(uri, k, false);
      if (!neu.length) return antwort(res, 404, { fehler: "nichts_gefunden" });
      const da = new Set(regal.map((g) => g.id));
      const plus = neu.filter((g) => !da.has(g.id)).map((g) => Object.assign(g, { dazu: Date.now() }));
      const voll = regal.concat(plus).slice(0, 300);
      await K.schreib("regal", voll);
      return antwort(res, 200, Object.assign({ ok: true, neu: plus.length, schonDa: neu.length - plus.length }, oeffentlich(voll, await K.lies("fort", {}), await K.lies("stand", null))));
    }
    if (a === "aendern") { // entfernen, verschieben, von vorne
      const b = await koerper(req), id = String(b.id || "");
      let regal = await K.lies("regal", []); const fort = await K.lies("fort", {});
      const i = regal.findIndex((g) => g.id === id);
      if (i < 0) return antwort(res, 404, { fehler: "unbekannt" });
      if (b.was === "weg") { regal.splice(i, 1); delete fort[id]; }
      else if (b.was === "hoch" && i > 0) regal.splice(i - 1, 0, regal.splice(i, 1)[0]);
      else if (b.was === "runter" && i < regal.length - 1) regal.splice(i + 1, 0, regal.splice(i, 1)[0]);
      else if (b.was === "vorne") delete fort[id];
      else if (b.was === "fertig") fort[id] = { k: regal[i].tracks.length - 1, pos: 0, fertig: true, ts: Date.now() };
      await K.schreib("regal", regal); await K.schreib("fort", fort);
      return antwort(res, 200, oeffentlich(regal, fort, await K.lies("stand", null)));
    }
    if (a === "kapitel") {
      const id = String((req.query && req.query.id) || "");
      const g = (await K.lies("regal", [])).find((x) => x.id === id);
      if (!g) return antwort(res, 404, { fehler: "unbekannt" });
      return antwort(res, 200, { kapitel: g.tracks.map((t, i) => ({ nr: i + 1, name: t.name || "Kapitel " + (i + 1), ms: t.ms })) });
    }
    if (a === "spielen") {
      const b = await koerper(req);
      const r = await K.abspielen({ startId: b.id ? String(b.id) : "", vonVorne: !!b.vonVorne, kapitel: b.kapitel != null ? Number(b.kapitel) : null });
      return antwort(res, r.ok ? 200 : 409, r);
    }
    if (a === "steuern") {
      const b = await koerper(req), was = String(b.was || "");
      await K.standAktualisieren(); // Stand sichern, bevor etwas veraendert wird
      let r;
      if (was === "pause") r = await K.sp("PUT", "/me/player/pause");
      else if (was === "vor" || was === "zurueck") {
        const s = await K.sp("GET", "/me/player");
        const pos = ((s.json || {}).progress_ms || 0) + (was === "vor" ? 30000 : -30000);
        r = await K.sp("PUT", "/me/player/seek?position_ms=" + Math.max(0, pos));
      }
      else if (was === "naechstes") r = await K.sp("POST", "/me/player/next");
      else if (was === "voriges") r = await K.sp("POST", "/me/player/previous");
      else return antwort(res, 400, { fehler: "unbekannt" });
      await K.schlaf(600);
      const s2 = await K.standAktualisieren();
      return antwort(res, K.ok(r) ? 200 : 409, Object.assign({ ok: K.ok(r) }, oeffentlich(s2.regal, s2.fort, s2.stand), { spieler: s2.spieler }));
    }
    if (a === "geraete") {
      const r = await K.sp("GET", "/me/player/devices");
      if (!K.ok(r)) return antwort(res, 502, { fehler: "spotify_" + r.status });
      return antwort(res, 200, { geraete: ((r.json || {}).devices || []).filter((d) => d && d.id).map((d) => ({ id: d.id, name: d.name, typ: d.type, aktiv: !!d.is_active })), wahl: await K.lies("geraet", null) });
    }
    if (a === "geraetwahl") {
      const b = await koerper(req);
      if (!b.id || !b.name) return antwort(res, 400, { fehler: "unvollstaendig" });
      await K.schreib("geraet", { id: String(b.id).slice(0, 80), name: String(b.name).slice(0, 80) });
      return antwort(res, 200, { ok: true });
    }
    return antwort(res, 404, { fehler: "unbekannte_aktion" });
  } catch (e) {
    const m = String((e && e.message) || e);
    return antwort(res, /anderes_konto/.test(m) ? 403 : 500, { fehler: m.slice(0, 200) });
  }
};
