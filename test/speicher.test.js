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
