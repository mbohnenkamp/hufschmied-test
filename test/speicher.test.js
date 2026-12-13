import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startDaten, beispielDaten } from '../js/vorlagen.js';
import { datenPruefen } from '../js/pruefen.js';

// Kleinster Ersatz für die Browser-Datenbank: ein Speicher im Arbeitsspeicher mit derselben Aufrufform.
const lager = new Map();
const spaeter = (f) => setTimeout(f, 0);
globalThis.indexedDB = {
  open() {
    const anfrage = { result: { createObjectStore() {}, transaction() {
      const t = { objectStore: () => ({
        get(k) { const a = { result: lager.get(k) }; spaeter(() => a.onsuccess?.()); return a; },
        put(w, k) { lager.set(k, w); },
        clear() { lager.clear(); },
      }) };
      spaeter(() => t.oncomplete?.());
      return t;
    } } };
    spaeter(() => anfrage.onsuccess?.());
    return anfrage;
  },
};
const speicher = await import('../js/speicher.js');

const PASSWORT = 'nur-ein-testwert-1';

function volleDaten() {
  const d = startDaten();
  const b = beispielDaten(d);
  d.kunden = b.kunden;
  d.rechnungen = b.rechnungen;
  d.kasse = b.kasse.map((e, i) => ({ nr: i + 1, rechnungNr: null, storniert: false, ...e }));
  return d;
}

async function sicherungVon(daten) {
  await speicher.allesLoeschen();
  await speicher.einrichten(PASSWORT, daten);
  const text = await speicher.sicherungErzeugen();
  await speicher.allesLoeschen();
  return text;
}

test('Sicherung: erzeugen und wieder einspielen ergibt dieselben Daten', async () => {
  const daten = volleDaten();
  const text = await sicherungVon(daten);
  assert.ok(!text.includes('Musterstadt'));
  assert.deepEqual(await speicher.sicherungEinspielen(text, PASSWORT), JSON.parse(JSON.stringify(daten)));
  assert.equal(await speicher.sicherungEinspielen(text, 'falsches-passwort'), null);
});

test('Beschädigte Sicherung: die eigenen Daten bleiben danach lesbar', async () => {
  const fremd = JSON.parse(await sicherungVon(volleDaten()));
  const roh = Buffer.from(fremd.daten.inhalt, 'base64');
  roh[20] ^= 1;
  fremd.daten.inhalt = roh.toString('base64');

  await speicher.einrichten(PASSWORT, startDaten());
  await assert.rejects(speicher.sicherungEinspielen(JSON.stringify(fremd), PASSWORT), /beschädigt/);
  const eigene = { ...startDaten(), kunden: [{ id: 'k1', name: 'Nach dem Fehler gespeichert' }] };
  await speicher.speichern(eigene);
  speicher.sperren();
  assert.equal((await speicher.oeffnen(PASSWORT)).kunden[0].name, 'Nach dem Fehler gespeichert');
});

test('Sicherung mit eingeschleustem HTML wird abgelehnt und nicht übernommen', async () => {
  const boese = volleDaten();
  boese.rechnungen[0].datum = '2026-12-<img src=x onerror="alert(1)">';
  const text = await sicherungVon(boese);
  await speicher.einrichten(PASSWORT, startDaten());
  await assert.rejects(speicher.sicherungEinspielen(text, PASSWORT), /ungültige Daten/);
  speicher.sperren();
  assert.deepEqual((await speicher.oeffnen(PASSWORT)).rechnungen, []);
});

test('Prüfung der Sicherung: eigene Daten gehen durch, fremde Formen nicht', () => {
  assert.doesNotThrow(() => datenPruefen(startDaten()));
  assert.doesNotThrow(() => datenPruefen(volleDaten()));
  const faelle = [
    (d) => (d.kunden[0].id = '"><img src=x>'),
    (d) => (d.leistungen[0].id = 'a b'),
    (d) => (d.leistungen[0].einheit = 'constructor'),
    (d) => (d.rechnungen[0].nr = '<b>RE</b>'),
    (d) => (d.rechnungen[0].zahlart = 'toString'),
    (d) => (d.rechnungen[0].positionen[0].menge = '<i>1</i>'),
    (d) => (d.rechnungen[0].positionen[0].ustSatz = '19<script>'),
    (d) => (d.rechnungen[0].eingang = { datum: 'x', zahlart: 'bar' }),
    (d) => (d.kasse[0].nr = '1"><img>'),
    (d) => (d.kasse[0].storniertAm = '<img>'),
    (d) => (d.betrieb.zahlungszielTage = '14"><img>'),
    (d) => (d.design = 'x" onload="y'),
    (d) => delete d.kunden,
  ];
  for (const aendern of faelle) {
    const d = volleDaten();
    aendern(d);
    assert.throws(() => datenPruefen(d), /ungültige Daten/, String(aendern));
  }
});

test('index.html: Content-Security-Policy ohne fremde Quellen, keine eingebetteten Skripte', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] ?? '';
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /connect-src 'self'/);
  assert.doesNotMatch(csp, /https?:|\*|unsafe-eval/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/);
  assert.doesNotMatch(html, /\son[a-z]+=/);
});

test('Alle Verweise auf eigene Dateien tragen dieselbe Versionskennung', async () => {
  const { readdirSync } = await import('node:fs');
  const lies = (pfad) => readFileSync(new URL(`../${pfad}`, import.meta.url), 'utf8');
  const kennungen = new Set();
  const html = lies('index.html');
  for (const [, , ziel] of html.matchAll(/(href|src)="([^"]+)"/g)) {
    const v = ziel.match(/\?v=(\d+)$/)?.[1];
    assert.ok(v, `index.html: ${ziel} hat keine Kennung`);
    kennungen.add(v);
  }
  for (const datei of readdirSync(new URL('../js/', import.meta.url))) {
    for (const [, ziel] of lies(`js/${datei}`).matchAll(/from '(\.[^']+)'/g)) {
      const v = ziel.match(/\?v=(\d+)$/)?.[1];
      assert.ok(v, `js/${datei}: ${ziel} hat keine Kennung`);
      kennungen.add(v);
    }
  }
  assert.equal(kennungen.size, 1, `verschiedene Kennungen: ${[...kennungen].join(', ')}`);
});

// Baut eine Einrichtung so, wie das Programm sie vor dem 13.12.2026 geschrieben hat: 310000 Runden, keine Angabe im Paket.
async function alteEinrichtung(passwort, daten) {
  const b64 = (b) => Buffer.from(b).toString('base64');
  const schluessel = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const paket = async (geheimnis) => {
    const salz = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const roh = await crypto.subtle.importKey('raw', new TextEncoder().encode(geheimnis), 'PBKDF2', false, ['deriveKey']);
    const k = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salz, iterations: 310000, hash: 'SHA-256' }, roh, { name: 'AES-GCM', length: 256 }, false, ['wrapKey']);
    return { salz: b64(salz), iv: b64(iv), schluessel: b64(await crypto.subtle.wrapKey('raw', schluessel, k, { name: 'AES-GCM', iv })) };
  };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  lager.clear();
  lager.set('schloss', { passwort: await paket(passwort), code: await paket('ABCDEFGHJKLMNPQRSTUV') });
  lager.set('daten', { iv: b64(iv), inhalt: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, schluessel, new TextEncoder().encode(JSON.stringify(daten))) });
}

test('Ältere Einrichtung mit 310000 Runden öffnet sich und wird beim Anmelden auf 600000 gehoben', async () => {
  speicher.sperren();
  await alteEinrichtung(PASSWORT, startDaten());
  assert.equal(lager.get('schloss').passwort.runden, undefined);
  assert.equal((await speicher.oeffnen(PASSWORT)).betrieb.name, 'Max Mustermann');
  assert.equal(lager.get('schloss').passwort.runden, 600000);
  speicher.sperren();
  assert.equal(await speicher.oeffnen('falsches-passwort'), null);
  assert.equal((await speicher.oeffnen(PASSWORT)).betrieb.name, 'Max Mustermann');
  // Der alte Wiederherstellungscode gilt weiter, bis er benutzt wird.
  speicher.sperren();
  assert.ok(await speicher.zuruecksetzen('ABCDE-FGHJK-LMNPQ-RSTUV', 'neues-passwort-1'));
});

test('Neue Einrichtung verpackt mit 600000 Runden', async () => {
  await speicher.allesLoeschen();
  await speicher.einrichten(PASSWORT, startDaten());
  assert.equal(lager.get('schloss').passwort.runden, 600000);
  assert.equal(lager.get('schloss').code.runden, 600000);
});

test('Sicherung mit übergroßer Rundenzahl wird sofort abgelehnt', async () => {
  const s = JSON.parse(await sicherungVon(startDaten()));
  s.schloss.passwort.runden = 2000000000;
  const start = Date.now();
  assert.equal(await speicher.sicherungEinspielen(JSON.stringify(s), PASSWORT), null);
  assert.ok(Date.now() - start < 1000);
});

test('Passwort ändern: neuer Schlüssel, neuer Code, alte Sicherung öffnet die heutigen Daten nicht mehr', async () => {
  const b64 = (b) => Buffer.from(b).toString('base64');
  await speicher.allesLoeschen();
  const alterCode = await speicher.einrichten(PASSWORT, volleDaten());
  const alteSicherung = JSON.parse(await speicher.sicherungErzeugen());

  assert.equal(await speicher.passwortAendern('falsches-passwort', 'neues-passwort-2'), null);
  const neuerCode = await speicher.passwortAendern(PASSWORT, 'neues-passwort-2');
  assert.match(neuerCode, /^[A-Z2-9]{5}(-[A-Z2-9]{5}){3}$/);
  assert.notEqual(neuerCode, alterCode);

  // Die Daten sind dieselben und mit dem neuen Passwort lesbar, mit dem alten nicht.
  speicher.sperren();
  assert.equal(await speicher.oeffnen(PASSWORT), null);
  assert.equal((await speicher.oeffnen('neues-passwort-2')).rechnungen.length, 6);

  // Altes Schloss (altes Passwort, alter Schlüssel) vor die heutigen Daten gesetzt: lässt sich nicht lesen.
  const heute = lager.get('daten');
  const gemischt = { ...alteSicherung, daten: { iv: heute.iv, inhalt: b64(heute.inhalt) } };
  await assert.rejects(speicher.sicherungEinspielen(JSON.stringify(gemischt), PASSWORT), /beschädigt/);

  // Der alte Code gilt nicht mehr, der neue schon.
  speicher.sperren();
  assert.equal(await speicher.zuruecksetzen(alterCode, 'neues-passwort-3'), null);
  const ergebnis = await speicher.zuruecksetzen(neuerCode, 'neues-passwort-3');
  assert.equal(ergebnis.daten.rechnungen.length, 6);
  assert.notEqual(ergebnis.code, neuerCode);
  speicher.sperren();
  assert.equal((await speicher.oeffnen('neues-passwort-3')).kunden.length, 4);
});
