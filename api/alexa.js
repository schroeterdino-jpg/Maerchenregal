"use strict";
// Alexa-Skill "Maerchenregal": "Alexa, oeffne Maerchenregal" (oder die Routine "Schlafen gehen")
// spielt die Geschichte auf dem Echo genau da weiter, wo sie zuletzt aufgehoert hat.
const K = require("./_kern");
const L = require("./_logik");

function sag(text, ende) {
  return { version: "1.0", response: { outputSpeech: { type: "PlainText", text }, shouldEndSession: ende !== false } };
}
async function koerper(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") { try { return JSON.parse(req.body); } catch (e) { return {}; } }
  return await new Promise((ok) => { let d = ""; req.on("data", (c) => { d += c; if (d.length > 1e5) req.destroy(); }); req.on("end", () => { try { ok(JSON.parse(d || "{}")); } catch (e) { ok({}); } }); req.on("error", () => ok({})); });
}
function senden(res, j) { res.statusCode = 200; res.setHeader("Content-Type", "application/json;charset=UTF-8"); res.end(JSON.stringify(j)); }

// Gilt der Aufruf? Nur der eigene Skill (wird beim ersten Aufruf gemerkt) und nur frische Anfragen.
async function echt(b) {
  const app = (((b.session || {}).application || {}).applicationId) || ((((b.context || {}).System || {}).application || {}).applicationId) || "";
  if (!/^amzn1\.ask\.skill\./.test(app)) return false;
  const zeit = Date.parse(((b.request || {}).timestamp) || "");
  if (!zeit || Math.abs(Date.now() - zeit) > 150000) return false;
  const fest = process.env.MR_ALEXA_SKILL_ID || (await K.lies("alexa_skill", null));
  if (!fest) { await K.schreib("alexa_skill", app); return true; }
  return fest === app;
}

const kurz = (n) => String(n || "").replace(/\s*\((das )?(original-)?h(ö|oe)rspiel[^)]*\)\s*/ig, " ").trim();

async function weiter(opt) {
  const regal = await K.lies("regal", []);
  let r = await K.abspielen(opt || {});
  for (let i = 0; i < 2 && !r.ok && r.fehler === "kein_echo"; i++) { await K.schlaf(1500); r = await K.abspielen(opt || {}); }
  if (r.ok) {
    const g = regal.find((x) => x.id === r.id);
    const name = g ? kurz(g.name) : "";
    if (opt && opt.startId) return sag(name ? "Gute Nacht. Jetzt kommt " + name + "." : "Gute Nacht.");
    return sag(name ? "Gute Nacht. Weiter geht's mit " + name + "." : "Gute Nacht.");
  }
  if (r.fehler === "regal_leer") return sag("Im Märchenregal liegt noch keine Geschichte. Such dir in der App eine aus.");
  if (r.fehler === "kein_echo") return sag("Spotify findet den Echo gerade nicht. Sag einmal: Alexa, spiel Musik auf Spotify. Und dann nochmal: Schlafen gehen.");
  return sag("Das hat leider nicht geklappt. Versuch es bitte in der App.");
}

module.exports = async (req, res) => {
  if (req.method !== "POST") { res.statusCode = 200; return res.end("Märchenregal-Skill bereit"); }
  try {
    const b = await koerper(req);
    if (!(await echt(b))) { res.statusCode = 400; return res.end("nein"); }
    const r = b.request || {}, intent = ((r.intent || {}).name) || "";
    if (r.type === "SessionEndedRequest") return senden(res, { version: "1.0", response: {} });
    if (r.type === "LaunchRequest" || intent === "WeiterIntent" || intent === "AMAZON.ResumeIntent") return senden(res, await weiter());
    if (intent === "AMAZON.StopIntent" || intent === "AMAZON.CancelIntent" || intent === "AMAZON.PauseIntent") { await K.standAktualisieren().catch(() => {}); await K.sp("PUT", "/me/player/pause").catch(() => {}); return senden(res, sag("Gute Nacht.")); }
    if (intent === "GeschichteIntent") { // "Alexa, sag Märchenregal: spiel Aladdin"
      const wunsch = String(((((r.intent || {}).slots || {}).name || {}).value) || "").trim();
      if (!wunsch) return senden(res, await weiter());
      const g = L.findeGeschichte(await K.lies("regal", []), wunsch);
      if (!g) return senden(res, sag(wunsch + " habe ich nicht im Märchenregal gefunden. Leg die Geschichte erst in der App ins Regal."));
      return senden(res, await weiter({ startId: g.id }));
    }
    if (intent === "AMAZON.HelpIntent") return senden(res, sag("Sag einfach: Alexa, öffne Märchenregal. Dann geht die Geschichte da weiter, wo sie aufgehört hat. Oder sag: Alexa, sag Märchenregal, spiel Aladdin.", true));
    return senden(res, await weiter());
  } catch (e) {
    return senden(res, sag("Das Märchenregal ist gerade nicht erreichbar."));
  }
};
