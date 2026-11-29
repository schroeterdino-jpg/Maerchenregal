"use strict";
// Prueft den Alexa-Skill ohne Netz: node tests/alexa.js
const assert = require("assert");
const K = require("../api/_kern");
const speicher = {};
K.lies = async (k, s) => (k in speicher ? speicher[k] : s);
K.schreib = async (k, v) => { speicher[k] = v; };
K.schlaf = async () => {};
let gespielt = 0, antwort = { ok: true, id: "a" };
let letzteOpt = null;
K.abspielen = async (o) => { gespielt++; letzteOpt = o; return antwort; };
const alexa = require("../api/alexa");
speicher.regal = [{ id: "a", name: "Findet Nemo (Hörspiel zum Disney/Pixar Film)", tracks: [] }];

function anfrage(app, typ, alt) {
  return { method: "POST", body: { session: { application: { applicationId: app } }, request: { type: typ || "LaunchRequest", timestamp: new Date(Date.now() - (alt || 0)).toISOString() } } };
}
function ruf(req) { return new Promise((ok) => { const res = { statusCode: 0, setHeader() {}, end(t) { ok({ code: this.statusCode, j: (() => { try { return JSON.parse(t); } catch (e) { return t; } })() }); } }; alexa(req, res); }); }

(async () => {
  let r = await ruf(anfrage("amzn1.ask.skill.EINS"));
  assert.strictEqual(gespielt, 1); assert.match(r.j.response.outputSpeech.text, /Findet Nemo\./); assert.doesNotMatch(r.j.response.outputSpeech.text, /Hörspiel/);
  r = await ruf(anfrage("amzn1.ask.skill.ZWEI")); assert.strictEqual(r.code, 400, "fremder Skill abgewiesen");
  r = await ruf(anfrage("amzn1.ask.skill.EINS", "LaunchRequest", 600000)); assert.strictEqual(r.code, 400, "alte Anfrage abgewiesen");
  antwort = { ok: false, fehler: "kein_echo" }; gespielt = 0;
  r = await ruf(anfrage("amzn1.ask.skill.EINS")); assert.strictEqual(gespielt, 3, "zweimal neu versucht"); assert.match(r.j.response.outputSpeech.text, /Spotify findet den Echo/);
  antwort = { ok: false, fehler: "regal_leer" };
  r = await ruf(anfrage("amzn1.ask.skill.EINS")); assert.match(r.j.response.outputSpeech.text, /noch keine Geschichte/);
  // Geschichte per Sprache
  antwort = { ok: true, id: "a" };
  const wunsch = (w) => { const q = anfrage("amzn1.ask.skill.EINS", "IntentRequest"); q.body.request.intent = { name: "GeschichteIntent", slots: { name: { value: w } } }; return q; };
  r = await ruf(wunsch("Nemo")); assert.strictEqual(letzteOpt.startId, "a"); assert.match(r.j.response.outputSpeech.text, /Jetzt kommt Findet Nemo/);
  gespielt = 0; r = await ruf(wunsch("König der Löwen")); assert.strictEqual(gespielt, 0); assert.match(r.j.response.outputSpeech.text, /nicht im Märchenregal/);
  console.log("alexa ok");
})().catch((e) => { console.log("FEHLER " + e.message); process.exit(1); });
