/* Maerchenregal – Oberflaeche. Alles Spotify-Seitige macht der Server (/api/mr). */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var KEY = "mr_schluessel", PKCE = "mr_pkce";
  var REDIRECT = location.origin + "/";
  var SCOPES = "user-read-playback-state user-modify-playback-state user-read-currently-playing playlist-read-private playlist-read-collaborative";
  var daten = { regal: [], stand: null, spieler: null };
  var offen = null; // Geschichte, die im Spieler offen ist
  var PLAY = '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z"/></svg>';
  var PAUSE = '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>';

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function zeit(ms) { var s = Math.max(0, Math.round((ms || 0) / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? h + ":" + String(m).padStart(2, "0") + ":" + String(x).padStart(2, "0") : m + ":" + String(x).padStart(2, "0"); }
  function dauer(ms) { var m = Math.round((ms || 0) / 60000); return m >= 60 ? Math.floor(m / 60) + " Std " + (m % 60) + " Min" : m + " Min"; }
  var mTimer;
  function meldung(t) { var m = $("meldung"); m.textContent = t; m.classList.add("an"); clearTimeout(mTimer); mTimer = setTimeout(function () { m.classList.remove("an"); }, 3200); }
  var FEHLER = {
    kein_echo: "Dein Echo ist gerade nicht erreichbar. Sag einmal „Alexa, spiel Musik auf Spotify“ und versuch es dann nochmal.",
    regal_leer: "Das Regal ist noch leer. Such dir erst eine Geschichte aus.",
    kein_premium: "Spotify lässt das Abspielen nicht zu (Premium nötig).",
    nichts_gefunden: "Dazu hat Spotify nichts gefunden.",
    fremde_playlist: "Spotify lässt fremde Playlists nicht auslesen. Kopiere sie in Spotify in eine eigene Playlist (⋯ → Zu anderer Playlist hinzufügen → Neue Playlist), dann findest du sie hier unter „Meine Playlists“.",
    nicht_angemeldet: "Bitte neu mit Spotify verbinden.",
    speicher_fehlt: "Der Speicher ist noch nicht eingerichtet."
  };
  function fehlerText(f) { f = String(f || ""); if (/^anderes_konto/.test(f)) return "Bitte mit dem Spotify-Konto anmelden, das auch auf dem Echo läuft (" + f.split(":")[1] + ")."; return FEHLER[f] || "Das hat nicht geklappt (" + f + ")."; }

  async function api(a, body, q) {
    var r = await fetch("/api/mr?a=" + a + (q || ""), { method: body ? "POST" : "GET", headers: Object.assign({ "x-mr-key": localStorage.getItem(KEY) || "" }, body ? { "Content-Type": "application/json" } : {}), body: body ? JSON.stringify(body) : undefined });
    var j = {}; try { j = await r.json(); } catch (e) { }
    if (r.status === 401) { localStorage.removeItem(KEY); zeigeStart(); }
    j._status = r.status;
    return j;
  }

  // ---------- Anmeldung (Spotify, PKCE) ----------
  function zufall(n) { var a = new Uint8Array(n); crypto.getRandomValues(a); return Array.from(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join(""); }
  async function sha(s) { var d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return btoa(String.fromCharCode.apply(null, new Uint8Array(d))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
  async function verbinden() {
    var info = await fetch("/api/mr?a=info").then(function (r) { return r.json(); }).catch(function () { return {}; });
    if (!info.clientId) { $("startfehler").textContent = fehlerText(info.fehler || "server"); return; }
    var v = zufall(48), state = zufall(12);
    localStorage.setItem(PKCE, JSON.stringify({ v: v, s: state }));
    location.href = "https://accounts.spotify.com/authorize?" + new URLSearchParams({ response_type: "code", client_id: info.clientId, scope: SCOPES, redirect_uri: REDIRECT, code_challenge_method: "S256", code_challenge: await sha(v), state: state }).toString();
  }
  async function rueckweg() {
    var p = new URLSearchParams(location.search), code = p.get("code");
    if (!code && !p.get("error")) return false;
    history.replaceState(null, "", "/");
    var s = {}; try { s = JSON.parse(localStorage.getItem(PKCE) || "{}"); } catch (e) { }
    localStorage.removeItem(PKCE);
    if (!code || p.get("state") !== s.s) { $("startfehler").textContent = "Anmeldung abgebrochen. Bitte nochmal versuchen."; return true; }
    var r = await fetch("/api/mr?a=login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: code, verifier: s.v, redirect: REDIRECT }) }).then(function (x) { return x.json(); }).catch(function () { return {}; });
    if (r.schluessel) { localStorage.setItem(KEY, r.schluessel); meldung("Verbunden mit Spotify ✨"); return false; }
    $("startfehler").textContent = fehlerText(r.fehler);
    return true;
  }
  function zeigeStart() { $("start").classList.add("an"); }

  // ---------- Regal ----------
  function gruss() { var h = new Date().getHours(); $("gruss").textContent = (h < 11 ? "Guten Morgen" : h < 18 ? "Hallo" : "Guten Abend") + " ✨"; }
  function geschichte(id) { return daten.regal.find(function (g) { return g.id === id; }); }
  function aktuelle() { // die Geschichte zum Weiterhoeren
    var s = daten.stand, g = s && geschichte(s.id);
    if (g && !g.fertig) return g;
    return daten.regal.find(function (x) { return x.gestartet && !x.fertig; }) || daten.regal.find(function (x) { return !x.fertig; }) || null;
  }
  function spieltGerade() { var s = daten.spieler, st = daten.stand; return !!(s && s.spielt && st && st.spielt); }
  function malen() {
    var r = daten.regal;
    $("anzahl").textContent = r.length ? r.length + " gespeichert" : "";
    var a = aktuelle();
    if (a) {
      var laeuft = spieltGerade() && daten.stand.id === a.id;
      $("held").innerHTML = '<div class="held" data-auf="' + esc(a.id) + '">' + (a.cover ? '<img src="' + esc(a.cover) + '" alt="">' : '<div class="platz"></div>') +
        '<div style="flex:1;min-width:0"><div class="klein">' + (a.gestartet ? "Weiterhören" : "Als Nächstes") + '</div><div class="t">' + esc(a.name) + '</div>' +
        '<div class="balken"><i style="width:' + a.prozent + '%"></i></div><div class="meta">' + (a.gestartet ? "noch " + dauer(a.rest) + " · Kapitel " + (a.k + 1) + " von " + a.kapitel : a.kapitel + " Kapitel · " + dauer(a.rest)) + '</div></div>' +
        '<button class="knopf" data-held="1" aria-label="Abspielen">' + (laeuft ? PAUSE : PLAY) + '</button></div>';
    } else $("held").innerHTML = "";
    $("raster").innerHTML = r.map(function (g) {
      var info = g.fertig ? "fertig gehört ✓" : g.gestartet ? g.prozent + " % gehört" : "noch nicht gestartet";
      return '<div class="karte" data-auf="' + esc(g.id) + '"><div class="cv">' + (g.cover ? '<img loading="lazy" src="' + esc(g.cover) + '" alt="">' : "") +
        (g.neu ? '<span class="marke">Neu</span>' : "") + '<button class="mehr" data-mehr="' + esc(g.id) + '" aria-label="Mehr">⋯</button>' +
        (g.gestartet ? '<div class="mini"><i style="width:' + g.prozent + '%"></i></div>' : "") + '</div><div class="n">' + esc(g.name) + '</div><div class="p">' + info + "</div></div>";
    }).join("");
    $("regalleer").innerHTML = r.length ? "" : '<div class="leer">Dein Regal ist noch leer.<br>Tippe unten auf <b>Suchen</b>, such dir ein Hörspiel aus und leg es mit <b>+</b> hinein.<br><br>Du hast schon eine Playlist mit Hörspielen? Unter Suchen → <b>Meine Playlists</b> kannst du sie komplett übernehmen.</div>';
    miniMalen();
    if (offen) spielerMalen();
  }
  function miniMalen() {
    var st = daten.stand, g = st && geschichte(st.id), an = !!(g && daten.spieler && daten.spieler.uri && st.spielt);
    $("mini").classList.toggle("an", an && !$("spieler").classList.contains("an"));
    if (!an) return;
    $("minibild").src = g.cover || ""; $("mininame").textContent = g.name;
    $("miniinfo").textContent = "Kapitel " + (st.k + 1) + " · " + (daten.spieler.geraet || "Echo");
    $("miniknopf").innerHTML = spieltGerade() ? PAUSE : PLAY;
  }

  // ---------- Spieler ----------
  async function oeffnen(id) {
    offen = id; $("spieler").classList.add("an"); $("mini").classList.remove("an");
    spielerMalen();
    $("kapliste").innerHTML = '<div style="color:var(--lila);font-size:13px">Lädt …</div>';
    var j = await api("kapitel", null, "&id=" + encodeURIComponent(id));
    if (offen !== id) return;
    var g = geschichte(id);
    $("kapliste").innerHTML = (j.kapitel || []).map(function (k, i) {
      return '<button data-kap="' + i + '"' + (g && g.gestartet && g.k === i ? ' class="jetzt"' : "") + '><span class="nr">' + k.nr + '</span><span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(k.name) + '</span><span class="d">' + zeit(k.ms) + "</span></button>";
    }).join("");
  }
  function spielerMalen() {
    var g = geschichte(offen); if (!g) return;
    var st = daten.stand, sp = daten.spieler, diese = st && st.id === g.id, laeuft = diese && spieltGerade();
    $("spbild").src = g.cover || ""; $("spname").textContent = g.name; $("spsub").textContent = g.sub || "";
    $("sppunkt").classList.toggle("an", laeuft);
    $("spgeraet").textContent = laeuft ? "Läuft auf: " + (sp.geraet || "Echo") : diese && sp && sp.uri ? "Pausiert" : g.fertig ? "Fertig gehört" : "Bereit";
    $("spknopf").innerHTML = laeuft ? PAUSE.replace(/22/g, "30") : PLAY.replace(/22/g, "30");
    $("spbalken").style.width = g.prozent + "%";
    $("spa").textContent = g.gestartet ? g.prozent + " %" : "";
    $("spk").textContent = "Kapitel " + ((g.gestartet ? g.k : 0) + 1) + " / " + g.kapitel;
    $("spr").textContent = "noch " + dauer(g.rest);
    [].forEach.call(document.querySelectorAll("#kapliste button"), function (b) { b.classList.toggle("jetzt", g.gestartet && +b.dataset.kap === g.k); });
  }
  function schliessen() { offen = null; $("spieler").classList.remove("an"); miniMalen(); }

  var beschaeftigt = false;
  async function spielen(opt) {
    if (beschaeftigt) return; beschaeftigt = true;
    meldung("Starte auf dem Echo …");
    try {
      var j = await api("spielen", opt || {});
      if (!j.ok) meldung(fehlerText(j.fehler)); else { meldung("Läuft auf " + (j.geraet || "dem Echo") + " 🌙"); }
      await status();
    } finally { beschaeftigt = false; }
  }
  async function steuern(was) {
    var j = await api("steuern", { was: was });
    if (j.regal) { daten.regal = j.regal; daten.stand = j.stand; daten.spieler = j.spieler; malen(); }
    if (!j.ok) meldung("Das hat nicht geklappt. Läuft gerade etwas?");
  }
  function umschalten(id) { // Play/Pause fuer eine Geschichte
    var st = daten.stand;
    if (spieltGerade() && st && (!id || st.id === id)) return steuern("pause");
    return spielen(id ? { id: id } : {});
  }

  // ---------- Suche ----------
  function zeilen(liste, art) {
    var im = {}; daten.regal.forEach(function (g) { im[g.id] = 1; });
    if (!liste.length) return '<div class="leer">Nichts gefunden. Versuch es mit einem anderen Wort.</div>';
    return liste.map(function (x) {
      var drin = im[x.uri];
      return '<div class="zeile" data-inhalt="' + esc(x.uri) + '">' + (x.cover ? '<img loading="lazy" src="' + esc(x.cover) + '" alt="">' : '<div class="platz"></div>') +
        '<div style="min-width:0"><div class="n">' + esc(x.name) + '</div><div class="p">' + (art === "pl" ? "Playlist · " : "Hörspiel · ") + esc(x.sub || (x.kapitel ? x.kapitel + " Kapitel" : "")) + "</div></div>" +
        '<button class="dazu' + (drin ? " ok" : "") + '" data-dazu="' + esc(x.uri) + '" aria-label="Ins Regal">' + (drin ? "✓" : "+") + "</button></div>";
    }).join("");
  }
  async function suchen(q) {
    $("ergtitel").textContent = "Ergebnisse";
    $("ergebnisse").innerHTML = '<div style="color:var(--lila)">Suche …</div>';
    var j = await api("suche", null, "&q=" + encodeURIComponent(q));
    if (j.fehler) { $("ergebnisse").innerHTML = '<div class="leer">' + esc(fehlerText(j.fehler)) + "</div>"; return; }
    var html = zeilen(j.alben || [], "al");
    if (j.fremde && !(j.playlists || []).length) html += '<div style="font-size:12px;color:var(--lila);margin-top:14px">Playlists von anderen Leuten kann Spotify hier leider nicht zeigen. Tipp: in Spotify in eine eigene Playlist kopieren, dann unter „Meine Playlists“.</div>';
    if ((j.playlists || []).length) html += '<h2>Playlists</h2><div style="font-size:12px;color:var(--lila);margin:-6px 0 6px">Eine Playlist wird in einzelne Geschichten aufgeteilt.</div>' + zeilen(j.playlists, "pl");
    $("ergebnisse").innerHTML = html;
  }
  async function meinePlaylists() {
    $("ergtitel").textContent = "Meine Playlists";
    $("ergebnisse").innerHTML = '<div style="color:var(--lila)">Lädt …</div>';
    var j = await api("meineplaylists");
    if (j.fehler) { $("ergebnisse").innerHTML = '<div class="leer">' + esc(fehlerText(j.fehler)) + "</div>"; return; }
    $("ergebnisse").innerHTML = '<div style="font-size:13px;color:var(--lila);margin-bottom:6px">Mit + wird die ganze Playlist übernommen – jede Geschichte darin kommt einzeln ins Regal, in der gleichen Reihenfolge.</div>' + zeilen(j.playlists || [], "pl");
  }
  // ---------- Reinschauen ----------
  var inhaltUri = null;
  function reinhoeren(url) { if (!url) return; try { if (window.MRApp) return MRApp.oeffnen(url); } catch (e) { } window.open(url, "_blank"); }
  async function inhalt(uri) {
    inhaltUri = uri; $("inhalt").classList.add("an"); $("inhalt").scrollTop = 0;
    $("iinnen").innerHTML = '<div style="color:var(--lila);margin-top:70px">Lädt …</div>';
    var j = await api("inhalt", null, "&uri=" + encodeURIComponent(uri));
    if (inhaltUri !== uri) return;
    if (j.fehler) { $("iinnen").innerHTML = '<div class="leer" style="margin-top:70px">' + esc(fehlerText(j.fehler)) + "</div>"; return; }
    var pl = j.typ === "playlist", alle = j.teile.every(function (t) { return t.drin; }) || j.drin;
    $("iinnen").innerHTML = '<div class="ikopf">' + (j.cover ? '<img src="' + esc(j.cover) + '" alt="">' : "") + '<div style="min-width:0"><div class="t">' + esc(j.name) + '</div><div class="u">' + esc(j.sub) + " · " + j.teile.length + (pl ? " Geschichten" : " Teile") + "</div></div></div>" +
      '<div class="iknoepfe"><button class="ialle' + (alle ? " ok" : "") + '" data-dazu="' + esc(uri) + '">' + (alle ? "✓ Im Regal" : pl ? "＋ Alle ins Regal" : "＋ Ganz ins Regal") + '</button><button class="ihoer" data-hoer="' + esc(j.link) + '">🎧 Reinhören</button></div>' +
      '<div style="font-size:12px;color:var(--lila);margin-bottom:4px">' + (pl ? "Mit + kommt nur diese eine Geschichte ins Regal." : "Mit + kommt nur dieser Teil als eigene Geschichte ins Regal.") + "</div>" +
      j.teile.map(function (t, i) {
        return '<div class="iteil">' + (t.cover && pl ? '<img loading="lazy" src="' + esc(t.cover) + '" alt="">' : '<div class="nr">' + (i + 1) + "</div>") +
          '<div style="min-width:0"><div class="n">' + esc(t.name) + '</div><div class="p">' + dauer(t.ms) + (pl && t.kapitel > 1 ? " · " + t.kapitel + " Kapitel" : "") + "</div></div>" +
          '<button class="hoer" data-hoer="' + esc(t.link) + '" aria-label="Reinhören">🎧</button>' +
          '<button class="dazu' + (t.drin ? " ok" : "") + '" data-dazu="' + esc(uri) + '" data-nur="' + esc(t.id) + '" aria-label="Ins Regal">' + (t.drin ? "✓" : "+") + "</button></div>";
      }).join("");
  }
  function inhaltZu() { inhaltUri = null; $("inhalt").classList.remove("an"); }

  async function dazu(btn) {
    if (btn.classList.contains("ok") || btn.classList.contains("laed")) return;
    btn.classList.add("laed"); btn.textContent = "…";
    var gross = btn.classList.contains("ialle"), vorher = btn.textContent;
    var j = await api("dazu", btn.dataset.nur ? { uri: btn.dataset.dazu, nur: btn.dataset.nur } : { uri: btn.dataset.dazu });
    btn.classList.remove("laed");
    if (!j.ok) { btn.textContent = gross ? vorher : "+"; meldung(fehlerText(j.fehler)); return; }
    btn.classList.add("ok"); btn.textContent = gross ? "✓ Im Regal" : "✓";
    if (gross) [].forEach.call(document.querySelectorAll(".iteil .dazu"), function (b) { b.classList.add("ok"); b.textContent = "✓"; });
    daten.regal = j.regal; malen();
    meldung(j.neu > 1 ? j.neu + " Geschichten ins Regal gelegt ✨" : j.neu === 1 ? "Ins Regal gelegt ✨" : "War schon im Regal");
  }

  // ---------- Menue an einer Geschichte ----------
  function menue(id) {
    var g = geschichte(id); if (!g) return;
    $("blatttitel").textContent = g.name;
    var k = [["spielen", "▶  Abspielen"], ["vorne", "↺  Von vorne hören"], ["fertig", "✓  Als gehört markieren"], ["hoch", "↑  Weiter nach vorne"], ["runter", "↓  Weiter nach hinten"], ["weg", "🗑  Aus dem Regal nehmen"]];
    $("blattknoepfe").innerHTML = k.map(function (x) { return '<button data-tun="' + x[0] + '" data-id="' + esc(id) + '">' + x[1] + "</button>"; }).join("") + '<button data-tun="abbr" style="color:var(--lila)">Abbrechen</button>';
    $("blatt").classList.add("an");
  }
  async function tun(was, id) {
    $("blatt").classList.remove("an");
    if (was === "abbr") return;
    if (was === "spielen") return spielen({ id: id });
    var j = await api("aendern", { id: id, was: was });
    if (j.regal) { daten.regal = j.regal; daten.stand = j.stand; malen(); }
    else if (j.fehler) meldung(fehlerText(j.fehler));
    if (was === "vorne") meldung("Beim nächsten Abspielen geht es von vorne los.");
    if (was === "weg" && j.regal) meldung("Aus dem Regal genommen.");
  }

  // ---------- Echo ----------
  async function geraete() {
    $("geraete").innerHTML = '<div style="color:var(--lila);padding:10px 0">Suche Geräte …</div>';
    var j = await api("geraete");
    if (j.fehler) { $("geraete").innerHTML = '<div class="leer">' + esc(fehlerText(j.fehler)) + "</div>"; return; }
    var w = j.wahl || {};
    var l = j.geraete || [];
    if (w.id && !l.some(function (d) { return d.id === w.id; })) l.unshift({ id: w.id, name: w.name, typ: "gerade nicht erreichbar", weg: true });
    $("geraete").innerHTML = l.length ? l.map(function (d) {
      return '<div class="geraet' + (d.id === w.id ? " an" : "") + '" data-gid="' + esc(d.id) + '" data-gname="' + esc(d.name) + '"><span class="r"></span><div><div style="font-weight:600">' + esc(d.name) + '</div><div style="font-size:12px;color:var(--lila)">' + esc(d.weg ? "gerade nicht erreichbar" : d.typ === "Speaker" ? "Lautsprecher" : d.typ) + (d.aktiv ? " · spielt gerade" : "") + "</div></div></div>";
    }).join("") : '<div class="leer">Kein Gerät gefunden.</div>';
  }
  async function wahl(el) {
    await api("geraetwahl", { id: el.dataset.gid, name: el.dataset.gname });
    meldung("Geschichten laufen jetzt auf " + el.dataset.gname);
    geraete();
  }
  async function konto() {
    var j = await fetch("/api/mr?a=info").then(function (r) { return r.json(); }).catch(function () { return {}; });
    $("konto").innerHTML = "Spotify: <b>" + esc(j.konto || "?") + "</b><br><span style='color:var(--lila);font-size:13px'>Die Stelle wird jede Minute gemerkt, auch wenn die App zu ist.</span>";
  }

  // ---------- Status ----------
  async function status() {
    var j = await api("status");
    if (j.regal) { daten.regal = j.regal; daten.stand = j.stand; daten.spieler = j.spieler; malen(); }
    if (j.timer != null) { daten.timer = j.timer; daten.timerRest = j.timerRest; timerMalen(); }
  }
  // ---------- Einschlaf-Timer ----------
  function timerMalen() {
    var m = daten.timer || 0, r = daten.timerRest || 0;
    [].forEach.call(document.querySelectorAll("#timerwahl button"), function (b) { b.classList.toggle("an", +b.dataset.timer === m); });
    $("timerinfo").textContent = !m ? "Aus – die Geschichte läuft, bis du stoppst" : r > 0 ? "Noch " + Math.max(1, Math.ceil(r / 60000)) + " Min · wird am Ende langsam leiser" : m + " Min ab Start · wird am Ende langsam leiser";
  }
  async function timerSetzen(min) {
    daten.timer = min; daten.timerRest = 0; timerMalen();
    var j = await api("timer", { min: min });
    if (j.ok) { daten.timer = j.timer; daten.timerRest = j.timerRest; timerMalen(); meldung(min ? "Timer: " + min + " Minuten 🌙" : "Timer aus"); }
    else meldung(fehlerText(j.fehler));
  }
  var takt;
  function takten() { clearInterval(takt); takt = setInterval(function () { if (!document.hidden) status(); }, 5000); }

  // ---------- Klicks ----------
  document.addEventListener("click", function (e) {
    var t = e.target.closest("button,[data-auf],[data-inhalt],.geraet,#mini");
    if (!t) return;
    if (t.dataset.hoer != null) return reinhoeren(t.dataset.hoer);
    if (t.dataset.timer != null) return timerSetzen(+t.dataset.timer);
    if (t.id === "izu") return inhaltZu();
    if (t.dataset.mehr) { e.stopPropagation(); return menue(t.dataset.mehr); }
    if (t.dataset.held) { e.stopPropagation(); var a = aktuelle(); return umschalten(a && a.id); }
    if (t.dataset.dazu) return dazu(t);
    if (t.dataset.inhalt) return inhalt(t.dataset.inhalt);
    if (t.dataset.tun === "weg" && !t.dataset.sicher) { t.dataset.sicher = "1"; t.textContent = "🗑  Wirklich? Nochmal tippen"; t.style.color = "var(--rosa)"; return; } // Rueckfrage im Menue (confirm() geht in der Handy-App nicht)
    if (t.dataset.tun) return tun(t.dataset.tun, t.dataset.id);
    if (t.dataset.kap != null) return spielen({ id: offen, kapitel: +t.dataset.kap });
    if (t.dataset.st) return steuern(t.dataset.st);
    if (t.dataset.gid) return wahl(t);
    if (t.dataset.s) {
      [].forEach.call(document.querySelectorAll(".nav button"), function (b) { b.classList.toggle("an", b === t); });
      [].forEach.call(document.querySelectorAll(".seite"), function (s) { s.classList.toggle("an", s.id === "s-" + t.dataset.s); });
      if (t.dataset.s === "echo") { geraete(); konto(); }
      return;
    }
    if (t.id === "miniknopf") { e.stopPropagation(); return umschalten(daten.stand && daten.stand.id); }
    if (t.id === "mini") return daten.stand && oeffnen(daten.stand.id);
    if (t.id === "spknopf") return umschalten(offen);
    if (t.id === "zu") return schliessen();
    if (t.id === "verbinden") return verbinden();
    if (t.id === "neuladen") return geraete();
    if (t.id === "meine") { [].forEach.call(document.querySelectorAll("#tags button"), function (b) { b.classList.toggle("an", b === t); }); return meinePlaylists(); }
    if (t.dataset.q) { [].forEach.call(document.querySelectorAll("#tags button"), function (b) { b.classList.toggle("an", b === t); }); $("q").value = t.dataset.q; return suchen(t.dataset.q); }
    if (t.dataset.auf) return oeffnen(t.dataset.auf);
  });
  $("blatt").addEventListener("click", function (e) { if (e.target === $("blatt")) $("blatt").classList.remove("an"); });
  $("suchform").addEventListener("submit", function (e) { e.preventDefault(); var q = $("q").value.trim(); if (q) { $("q").blur(); suchen(q); } });
  window.mrZurueck = function () {
    if ($("blatt").classList.contains("an")) { $("blatt").classList.remove("an"); return true; }
    if (inhaltUri) { inhaltZu(); return true; }
    if (offen) { schliessen(); return true; }
    return false;
  };
  window.addEventListener("popstate", function () { if (offen) schliessen(); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden && localStorage.getItem(KEY)) status(); });

  // ---------- Update-Meldung (nur in der Handy-App) ----------
  async function updatePruefen() {
    try {
      if (!window.MRApp) return;
      var v = JSON.parse(MRApp.version() || "{}");
      if (!v.code || !v.repo) return;
      var rel = await fetch("https://api.github.com/repos/" + v.repo + "/releases/latest").then(function (r) { return r.ok ? r.json() : null; });
      var nr = rel && parseInt(String(rel.tag_name || "").replace(/\D/g, ""), 10);
      var apk = rel && (rel.assets || []).find(function (a) { return /\.apk$/.test(a.name); });
      if (!nr || !apk || nr <= v.code) return;
      var b = document.createElement("button");
      b.textContent = "✨ Neue Version da – hier tippen";
      b.style.cssText = "position:fixed;left:20px;right:20px;top:calc(var(--sit) + 10px);z-index:99;padding:14px;border:0;border-radius:16px;background:var(--gold);color:#1a1530;font:600 15px 'DM Sans',sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.4)";
      b.onclick = function () { MRApp.oeffnen(apk.browser_download_url); b.remove(); };
      document.body.appendChild(b);
    } catch (e) { }
  }

  // ---------- Start ----------
  (async function () {
    gruss();
    // Handy-App: eingebauter Schluessel statt Spotify-Anmeldung
    try { if (window.MRApp && !localStorage.getItem(KEY)) { var ak = MRApp.schluessel(); if (ak) localStorage.setItem(KEY, ak); } } catch (e) { }
    updatePruefen();
    var halt = await rueckweg();
    if (halt || !localStorage.getItem(KEY)) return zeigeStart();
    var j = await api("regal");
    if (j.regal) { daten.regal = j.regal; daten.stand = j.stand; malen(); }
    status(); takten();
  })();
})();
