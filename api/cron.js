"use strict";
// Laeuft jede Minute (von aussen per cron-job.org, Vercel selbst nur taeglich wegen Hobby-Plan): merkt sich die Stelle, auch wenn die App zu ist
// oder der Alexa-Timer die Geschichte nachts angehalten hat.
const K = require("./_kern");

module.exports = async (req, res) => {
  const geheim = process.env.CRON_SECRET;
  const key = new URL(req.url, "http://x").searchParams.get("key");
  if (geheim && req.headers.authorization !== "Bearer " + geheim && key !== geheim) { res.statusCode = 401; return res.end("nein"); }
  try {
    if (!K.redisInfo()) { res.statusCode = 500; return res.end("speicher_fehlt"); }
    const t = await K.lies("token", null);
    if (!t || !t.refresh) { res.statusCode = 200; return res.end("nicht verbunden"); }
    const s = await K.standAktualisieren();
    const nf = await K.nachfuellen(s.spieler, s).catch((e) => "nachfuellfehler " + e.message);
    const tm = await K.timerPruefen(s.spieler).catch((e) => "timerfehler " + e.message);
    res.statusCode = 200;
    res.end("liste " + nf + " · timer " + tm + " · " + (s.stand ? "stand " + s.stand.id + " k" + s.stand.k + " " + Math.round(s.stand.pos / 1000) + "s" : "nichts"));
  } catch (e) { res.statusCode = 500; res.end(String((e && e.message) || e).slice(0, 200)); }
};
