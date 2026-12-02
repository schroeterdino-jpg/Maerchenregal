"use strict";
// Gemeinsame Bausteine: Speicher (Upstash Redis), Spotify-Zugang, Geraete-Schluessel, Stand speichern.
const crypto = require("crypto");
const L = require("./_logik");

const CLIENT_ID = (process.env.MR_SPOTIFY_CLIENT_ID || "8d7e6348aaa04fc3b0603021e770792f").trim();
const API = "https://api.spotify.com/v1";

// ---------- Speicher ----------
function redisInfo() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}
async function redis(cmd) {
  const r = redisInfo();
  if (!r) throw new Error("speicher_fehlt");
  const res = await fetch(r.url, { method: "POST", headers: { Authorization: "Bearer " + r.token, "Content-Type": "application/json" }, body: JSON.stringify(cmd) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.error) throw new Error("speicher: " + (j.error || res.status));
  return j.result;
}
async function lies(key, standard) {
  const v = await redis(["GET", "mr:" + key]);
  if (v == null) return standard;
  try { return JSON.parse(v); } catch (e) { return standard; }
}
async function schreib(key, wert) { await redis(["SET", "mr:" + key, JSON.stringify(wert)]); }

// ---------- Geraete-Schluessel (wer die App benutzen darf) ----------
// Fingerabdruck des Schluessels, den die Handy-App beim Bau eingebaut bekommt (aus dem GitHub-Secret MR_GEHEIM)
const APP_HASH = "d6cbd241feec69bcf26c0481cfa05448fe8889814f6c16add2cc0984eb2af370";
const hash = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
async function neuerSchluessel() {
  const k = crypto.randomBytes(24).toString("base64url");
  await redis(["SADD", "mr:schluessel", hash(k)]);
  return k;
}
async function erlaubt(req) {
  const k = String(req.headers["x-mr-key"] || "");
  if (k.length < 20) return false;
  if (hash(k) === APP_HASH) return true; // fest eingebauter Schluessel der Handy-App
  return (await redis(["SISMEMBER", "mr:schluessel", hash(k)])) === 1;
}

// ---------- Spotify ----------
async function tokenHolen(params) {
  const res = await fetch("https://accounts.spotify.com/api/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params).toString() });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error("spotify_anmeldung: " + (j.error_description || j.error || res.status));
  return j;
}
async function anmelden(code, verifier, redirect) {
  const j = await tokenHolen({ client_id: CLIENT_ID, grant_type: "authorization_code", code, redirect_uri: redirect, code_verifier: verifier });
  const me = await fetch(API + "/me", { headers: { Authorization: "Bearer " + j.access_token } }).then((r) => r.json()).catch(() => ({}));
  if (!me || !me.id) throw new Error("spotify_konto_unbekannt");
  const besitzer = await lies("besitzer", null);
  if (besitzer && besitzer.id !== me.id) throw new Error("anderes_konto:" + (besitzer.name || besitzer.id));
  if (!besitzer) await schreib("besitzer", { id: me.id, name: me.display_name || me.id, premium: me.product === "premium" });
  await schreib("token", { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in || 3600) * 1000 });
  return { name: me.display_name || me.id, premium: me.product === "premium" };
}
async function zugang() {
  const t = await lies("token", null);
  if (!t || !t.refresh) return null;
  if (t.access && t.exp > Date.now() + 60000) return t.access;
  // Spotify gibt bei jeder Erneuerung einen neuen Erneuerungs-Schluessel: immer sofort speichern
  const j = await tokenHolen({ client_id: CLIENT_ID, grant_type: "refresh_token", refresh_token: t.refresh });
  await schreib("token", { access: j.access_token, refresh: j.refresh_token || t.refresh, exp: Date.now() + (j.expires_in || 3600) * 1000 });
  return j.access_token;
}
async function sp(method, pfad, body) {
  const a = await zugang();
  if (!a) return { status: 401, json: null };
  const res = await fetch(pfad.startsWith("http") ? pfad : API + pfad, { method, headers: Object.assign({ Authorization: "Bearer " + a }, body ? { "Content-Type": "application/json" } : {}), body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch (e) { }
  return { status: res.status, json };
}
const ok = (r) => r && r.status >= 200 && r.status < 300;
const bild = (bs) => { bs = bs || []; return bs.length ? (bs[0] || {}).url || "" : ""; };
const schlaf = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Stand: was laeuft, wo ist sie ----------
// Fragt Spotify, speichert den Stand, falls gerade eine Geschichte aus dem Regal laeuft oder pausiert ist.
async function standAktualisieren() {
  const r = await sp("GET", "/me/player?market=DE");
  const regal = await lies("regal", []);
  const alt = await lies("stand", null);
  const fort = await lies("fort", {});
  if (r.status !== 200 || !r.json || !r.json.item) return { regal, stand: alt, fort, spieler: r.status === 200 && r.json && r.json.device ? { spielt: !!r.json.is_playing, vol: null, kannLeiser: false, geraetId: r.json.device.id || "" } : null };
  const s = r.json;
  const d = s.device || {};
  const spieler = { uri: s.item.uri, titel: s.item.name, pos: s.progress_ms || 0, dauer: s.item.duration_ms || 0, spielt: !!s.is_playing, geraet: d.name || "", geraetId: d.id || "", vol: typeof d.volume_percent === "number" ? d.volume_percent : null, kannLeiser: d.supports_volume !== false };
  const neu = L.standAus(regal, s.item.uri, s.progress_ms || 0, s.is_playing);
  if (!neu || !L.standUebernehmen(alt, neu)) return { regal, stand: alt, fort, spieler };
  const unveraendert = alt && alt.id === neu.id && alt.k === neu.k && Math.abs((alt.pos || 0) - neu.pos) < 1500 && alt.spielt === neu.spielt;
  const f2 = L.fortschrittNeu(fort, regal, alt, neu);
  if (!unveraendert) { await schreib("stand", neu); await schreib("fort", f2); }
  return { regal, stand: neu, fort: f2, spieler };
}

// Das gespeicherte Echo (oder ein anderes Geraet) finden. Gibt { id, name } oder null.
async function geraetFinden() {
  const wahl = await lies("geraet", null);
  const r = await sp("GET", "/me/player/devices");
  const l = ((r.json || {}).devices || []).filter((d) => d && d.id);
  if (!wahl) return l.find((d) => /echo|alexa/i.test(d.name || "") || /speaker/i.test(d.type || "")) || null;
  return l.find((d) => d.id === wahl.id) || l.find((d) => (d.name || "") === wahl.name) || null;
}

// Abspielen nach Plan auf dem Echo. Rueckgabe { ok, fehler?, id }
async function abspielen(opt) {
  const regal = await lies("regal", []);
  const fort = await lies("fort", {});
  const stand = await lies("stand", null);
  const plan = L.abspielPlan(regal, fort, stand, opt || {});
  if (!plan) return { ok: false, fehler: "regal_leer" };
  const g = await geraetFinden();
  if (!g) return { ok: false, fehler: "kein_echo" };
  const pfad = "?device_id=" + encodeURIComponent(g.id);
  if (!g.is_active) { await sp("PUT", "/me/player", { device_ids: [g.id], play: false }); await schlaf(1200); }
  await sp("PUT", "/me/player/shuffle" + pfad + "&state=false");
  const body = { uris: plan.uris, offset: { position: 0 }, position_ms: plan.position_ms };
  let r = await sp("PUT", "/me/player/play" + pfad, body);
  if (!ok(r)) { await schlaf(1500); r = await sp("PUT", "/me/player/play" + pfad, body); }
  if (!ok(r)) return { ok: false, fehler: r.status === 403 ? "kein_premium" : "spotify_" + r.status };
  await sp("PUT", "/me/player/repeat" + pfad + "&state=off");
  // Lautstaerke zuruecksetzen, falls der Timer sie beim letzten Mal heruntergedreht hat
  const zurueck = await lies("vol_zurueck", null);
  if (zurueck != null) { await sp("PUT", "/me/player/volume" + pfad + "&volume_percent=" + zurueck); await schreib("vol_zurueck", null); }
  // Einschlaf-Timer starten
  const ein = await lies("einstellung", {});
  await schreib("schlaf", ein.timer > 0 ? { ende: Date.now() + ein.timer * 60000, vol0: null } : null);
  const neu = { id: plan.id, k: plan.k, pos: plan.position_ms, spielt: true, ts: Date.now(), fertig: false };
  await schreib("liste", plan.uris);
  if (plan.neueRunde) await schreib("fort", {}); // neue Runde: alles wieder offen
  await schreib("stand", neu);
  await schreib("fort", L.fortschrittNeu(fort, regal, null, neu));
  return { ok: true, id: plan.id, geraet: g.name };
}

// Spotify spielt hoechstens 100 Titel am Stueck, danach springt es pausiert auf den Anfang zurueck.
// Darum: kurz bevor die Liste zu Ende ist, ab der aktuellen Stelle eine neue Liste schicken (jede Minute vom Cron).
async function nachfuellen(spieler, s) {
  if (!spieler || !spieler.spielt || !spieler.uri || !spieler.geraetId) return "nein";
  const liste = await lies("liste", []);
  if (!L.nachfuellenNoetig(liste, spieler.uri)) return "nein";
  const stand = Object.assign({}, s.stand, { pos: spieler.pos + 1500 + 3000 }); // +3 s, weil der Plan 3 s zurueckspringt
  const plan = L.abspielPlan(s.regal, Object.assign({}, s.fort, { [stand.id]: { k: stand.k, pos: stand.pos, fertig: false } }), stand, {});
  const rest = liste.length - liste.indexOf(spieler.uri);
  if (!plan || plan.uris.length <= rest) return "ende"; // nichts mehr dahinter
  const r = await sp("PUT", "/me/player/play?device_id=" + encodeURIComponent(spieler.geraetId), { uris: plan.uris, offset: { position: 0 }, position_ms: plan.position_ms });
  if (ok(r)) await schreib("liste", plan.uris);
  return ok(r) ? "nachgefuellt" : "fehler " + r.status;
}

// Einschlaf-Timer: jede Minute vom Cron aufgerufen (leiser werden, am Ende anhalten)
async function timerPruefen(spieler) {
  const schlaf = await lies("schlaf", null);
  const t = L.timerSchritt(schlaf, Date.now(), spieler);
  const dev = spieler && spieler.geraetId ? "&device_id=" + encodeURIComponent(spieler.geraetId) : "";
  if (t.aktion === "leiser") { await sp("PUT", "/me/player/volume?volume_percent=" + t.vol + dev); await schreib("schlaf", t.schlaf); }
  else if (t.aktion === "merken") await schreib("schlaf", t.schlaf);
  else if (t.aktion === "stopp" || t.aktion === "aufraeumen") {
    if (t.aktion === "stopp") { await standAktualisieren(); await sp("PUT", "/me/player/pause" + (dev ? "?" + dev.slice(1) : "")); }
    if (t.vol != null) {
      await schlaf_(800);
      const r = await sp("PUT", "/me/player/volume?volume_percent=" + t.vol + dev);
      await schreib("vol_zurueck", ok(r) ? null : t.vol); // sonst beim naechsten Abspielen
    }
    await schreib("schlaf", null);
  }
  return t.aktion;
}
const schlaf_ = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { nachfuellen, timerPruefen, redis, redisInfo, lies, schreib, neuerSchluessel, erlaubt, anmelden, zugang, sp, ok, bild, schlaf, standAktualisieren, geraetFinden, abspielen, CLIENT_ID };
