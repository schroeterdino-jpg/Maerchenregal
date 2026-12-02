"use strict";
// Prueft die Weiterhoeren-Logik ohne Netz: node tests/logik.js
const assert = require("assert");
const L = require("../api/_logik");

const g = (id, n) => ({ id, name: id, tracks: Array.from({ length: n }, (_, i) => ({ uri: "spotify:track:" + id + i, ms: 180000 })) });
const regal = [g("cinderella", 3), g("robinhood", 4), g("dschungel", 2)];
let fehler = 0;
function test(name, fn) { try { fn(); console.log("ok  " + name); } catch (e) { fehler++; console.log("FEHLER  " + name + "\n   " + e.message); } }

test("leeres Regal: nichts zu spielen", () => assert.strictEqual(L.abspielPlan([], {}, null), null));

test("ganz neu: erste Geschichte von vorne, Folge-Geschichten haengen dran", () => {
  const p = L.abspielPlan(regal, {}, null);
  assert.strictEqual(p.id, "cinderella"); assert.strictEqual(p.position_ms, 0);
  assert.strictEqual(p.uris.length, 9); assert.strictEqual(p.uris[3], "spotify:track:robinhood0");
});

test("Timer stoppt mitten in Robin Hood: naechster Abend genau dort (3 s zurueck)", () => {
  const stand = L.standAus(regal, "spotify:track:robinhood2", 95000, false, 1);
  assert.ok(stand && !stand.fertig);
  const fort = L.fortschrittNeu({}, regal, { id: "cinderella", k: 2 }, stand);
  assert.ok(fort.cinderella.fertig, "Cinderella ist durchgelaufen");
  const p = L.abspielPlan(regal, fort, stand);
  assert.strictEqual(p.id, "robinhood"); assert.strictEqual(p.k, 2);
  assert.strictEqual(p.position_ms, 92000);
  assert.strictEqual(p.uris[0], "spotify:track:robinhood2");
  assert.strictEqual(p.uris[2], "spotify:track:dschungel0");
});

test("NICHT wieder bei Cinderella anfangen, wenn Robin Hood dran ist", () => {
  const stand = { id: "robinhood", k: 0, pos: 1000 };
  const p = L.abspielPlan(regal, { cinderella: { fertig: true, k: 2 }, robinhood: { k: 0, pos: 1000 } }, stand);
  assert.notStrictEqual(p.id, "cinderella");
});

test("Kapitel fast zu Ende: naechstes Kapitel", () => {
  const fort = { robinhood: { k: 1, pos: 176000 } };
  const p = L.abspielPlan(regal, fort, { id: "robinhood" });
  assert.strictEqual(p.k, 2); assert.strictEqual(p.position_ms, 0);
});

test("Geschichte ganz zu Ende: beim Weiterhoeren die naechste", () => {
  const stand = L.standAus(regal, "spotify:track:cinderella2", 179000, false, 1);
  assert.ok(stand.fertig);
  const fort = L.fortschrittNeu({}, regal, null, stand);
  const p = L.abspielPlan(regal, fort, stand);
  assert.strictEqual(p.id, "robinhood"); assert.strictEqual(p.k, 0);
});

test("fertige Geschichte gezielt antippen: von vorne", () => {
  const p = L.abspielPlan(regal, { cinderella: { fertig: true, k: 2 } }, { id: "robinhood" }, { startId: "cinderella" });
  assert.strictEqual(p.id, "cinderella"); assert.strictEqual(p.k, 0);
});

test("Kapitel aus der Liste waehlen", () => {
  const p = L.abspielPlan(regal, {}, null, { startId: "robinhood", kapitel: 3 });
  assert.strictEqual(p.k, 3); assert.strictEqual(p.uris[0], "spotify:track:robinhood3");
});

test("von vorne", () => {
  const p = L.abspielPlan(regal, { robinhood: { k: 2, pos: 5000 } }, { id: "robinhood" }, { startId: "robinhood", vonVorne: true });
  assert.strictEqual(p.k, 0); assert.strictEqual(p.position_ms, 0);
});

test("fremde Musik wird ignoriert", () => assert.strictEqual(L.standAus(regal, "spotify:track:xyz", 1000, true), null));

test("Prozent und Restzeit", () => {
  assert.strictEqual(L.prozent(regal[1], { k: 2, pos: 0 }), 50);
  assert.strictEqual(L.rest(regal[1], { k: 2, pos: 0 }), 360000);
  assert.strictEqual(L.prozent(regal[1], { fertig: true }), 100);
});

test("Playlist wird nach Alben in Geschichten geteilt", () => {
  const t = [{ uri: "a1", albumId: "A", album: "Cinderella" }, { uri: "a2", albumId: "A" }, { uri: "b1", albumId: "B", album: "Robin Hood" }];
  const r = L.nachAlbenTeilen(t);
  assert.strictEqual(r.length, 2); assert.strictEqual(r[0].tracks.length, 2); assert.strictEqual(r[1].name, "Robin Hood"); assert.strictEqual(r[0].id, "spotify:album:A");
});

test("hoechstens 100 Kapitel auf einmal", () => {
  const gross = [g("x", 80), g("y", 80)];
  assert.strictEqual(L.abspielPlan(gross, {}, null).uris.length, 100);
});

// ---------- Einschlaf-Timer und Sprache ----------
{
  const T = 1000000, M = 60000;
  test("Timer: lange vor Ende nichts tun", () => { assert.strictEqual(L.timerSchritt({ ende: T + 20 * M, vol0: null }, T, { spielt: true, vol: 50, kannLeiser: true }).aktion, "nichts"); });
  test("Timer: 5 Min vor Ende Lautstaerke merken", () => { const r = L.timerSchritt({ ende: T + 5 * M, vol0: null }, T, { spielt: true, vol: 50, kannLeiser: true }); assert.strictEqual(r.aktion, "merken"); assert.strictEqual(r.schlaf.vol0, 50); });
  test("Timer: wird Schritt fuer Schritt leiser", () => { const r = L.timerSchritt({ ende: T + 2 * M, vol0: 50 }, T, { spielt: true, vol: 40, kannLeiser: true }); assert.strictEqual(r.aktion, "leiser"); assert.strictEqual(r.vol, 20); });
  test("Timer: nie ganz stumm", () => { const r = L.timerSchritt({ ende: T + 20000, vol0: 60 }, T, { spielt: true, vol: 20, kannLeiser: true }); assert.strictEqual(r.vol, 9); });
  test("Timer: am Ende anhalten, alte Lautstaerke zurueck", () => { const r = L.timerSchritt({ ende: T, vol0: 50 }, T, { spielt: true, vol: 8, kannLeiser: true }); assert.strictEqual(r.aktion, "stopp"); assert.strictEqual(r.vol, 50); });
  test("Timer: schon pausiert -> nur aufraeumen", () => { assert.strictEqual(L.timerSchritt({ ende: T - M, vol0: 50 }, T, { spielt: false }).aktion, "aufraeumen"); });
  test("Timer: Geraet ohne Lautstaerke -> nicht leiser, aber stoppen", () => { assert.strictEqual(L.timerSchritt({ ende: T + 2 * M }, T, { spielt: true, vol: null, kannLeiser: false }).aktion, "nichts"); assert.strictEqual(L.timerSchritt({ ende: T }, T, { spielt: true, kannLeiser: false }).aktion, "stopp"); });
  test("Sprache: Geschichte finden", () => { const r = [{ id: "a", name: "Aladdin (Hörspiel zum Disney Film)" }, { id: "b", name: "Findet Nemo (Hörspiel zum Disney/Pixar Film)" }, { id: "c", name: "Die Eiskönigin - Völlig Unverfroren" }];
    assert.strictEqual(L.findeGeschichte(r, "nemo").id, "b"); assert.strictEqual(L.findeGeschichte(r, "Eiskönigin").id, "c"); assert.strictEqual(L.findeGeschichte(r, "König der Löwen"), null); });
}

// ---------- Nacht vom 29.11.: Liste lief nach 100 Titeln aus, Spotify sprang pausiert auf Titel 1 ----------
test("pausierter Sprung zurueck auf den Anfang wird ignoriert", () => {
  const alt = { id: "robinhood", k: 3, pos: 120000, spielt: true };
  assert.strictEqual(L.standUebernehmen(alt, L.standAus(regal, "spotify:track:cinderella0", 0, false, 1)), false);
  assert.strictEqual(L.standUebernehmen(alt, L.standAus(regal, "spotify:track:robinhood3", 130000, false, 1)), true, "normale Pause bleibt");
  assert.strictEqual(L.standUebernehmen(alt, L.standAus(regal, "spotify:track:cinderella0", 0, true, 1)), true, "wenn es wirklich spielt, gilt es");
});
test("fertige Geschichte: weiter mit der naechsten OFFENEN, dort wo sie war", () => {
  const r = [g("a", 2), g("b", 2), g("c", 3), g("d", 2)];
  const fort = { a: { fertig: true }, b: { fertig: true }, c: { k: 1, pos: 60000 } };
  const p = L.abspielPlan(r, fort, { id: "a", k: 0, pos: 0 });
  assert.strictEqual(p.id, "c"); assert.strictEqual(p.k, 1); assert.strictEqual(p.position_ms, 57000);
});
test("Liste rechtzeitig nachfuellen", () => {
  const l = ["t1", "t2", "t3", "t4"];
  assert.strictEqual(L.nachfuellenNoetig(l, "t2"), false); assert.strictEqual(L.nachfuellenNoetig(l, "t3"), true); assert.strictEqual(L.nachfuellenNoetig(l, "t4"), true); assert.strictEqual(L.nachfuellenNoetig(l, "x"), false);
});

// ---------- Runde: nach der letzten Geschichte wieder die erste ----------
test("alles gehoert: neue Runde bei Geschichte 1", () => {
  const r = [g("a", 2), g("b", 2), g("c", 2)];
  const fort = { a: { fertig: true }, b: { fertig: true }, c: { fertig: true, k: 1 } };
  const p = L.abspielPlan(r, fort, { id: "c", k: 1, pos: 0 });
  assert.strictEqual(p.id, "a"); assert.strictEqual(p.k, 0); assert.strictEqual(p.position_ms, 0); assert.ok(p.neueRunde);
});
test("Liste laeuft im Kreis weiter", () => {
  const r = [g("a", 2), g("b", 2), g("c", 2)];
  const p = L.abspielPlan(r, {}, null, { startId: "c" });
  assert.deepStrictEqual(p.uris.map((u) => u.slice(-2)), ["c0", "c1", "a0", "a1", "b0", "b1"]);
});
test("Wechsel von der letzten zur ersten Geschichte setzt alles zurueck", () => {
  const r = [g("a", 2), g("b", 2), g("c", 2)];
  const fort = { a: { fertig: true }, b: { fertig: true } };
  const f = L.fortschrittNeu(fort, r, { id: "c", k: 1 }, { id: "a", k: 0, pos: 5000, ts: 1 });
  assert.ok(!f.b && !(f.a && f.a.fertig) && !f.c);
});

if (fehler) { console.log(fehler + " Fehler"); process.exit(1); } else console.log("alle Tests ok");
