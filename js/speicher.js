// Verschlüsselter Speicher im Browser (IndexedDB).
// Die Daten werden mit einem zufälligen Datenschlüssel verschlüsselt (AES-GCM). Dieser Schlüssel liegt
// zweimal verpackt vor: einmal mit dem Passwort, einmal mit dem Wiederherstellungscode.

import { datenPruefen } from './pruefen.js?v=202612131447';

const DB_NAME = 'hufschmied-test';
// Empfehlung von OWASP für PBKDF2 mit SHA-256 (nachgelesen am 13.12.2026). Pakete ohne eigene Angabe
// stammen aus der Zeit davor und wurden mit 310000 Runden verpackt.
const PBKDF2_RUNDEN = 600000;
const PBKDF2_RUNDEN_FRUEHER = 310000;
const PBKDF2_RUNDEN_HOECHSTENS = 5000000;
const CODE_ZEICHEN = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

let datenSchluessel = null;

function db() {
  return new Promise((ok, fehler) => {
    const anfrage = indexedDB.open(DB_NAME, 1);
    anfrage.onupgradeneeded = () => anfrage.result.createObjectStore('kv');
    anfrage.onsuccess = () => ok(anfrage.result);
    anfrage.onerror = () => fehler(anfrage.error);
  });
}

async function lesen(schluessel) {
  const d = await db();
  return new Promise((ok, fehler) => {
    const a = d.transaction('kv').objectStore('kv').get(schluessel);
    a.onsuccess = () => ok(a.result);
    a.onerror = () => fehler(a.error);
  });
}

async function schreiben(eintraege) {
  const d = await db();
  return new Promise((ok, fehler) => {
    const t = d.transaction('kv', 'readwrite');
    for (const [schluessel, wert] of Object.entries(eintraege)) t.objectStore('kv').put(wert, schluessel);
    t.oncomplete = () => ok();
    t.onerror = () => fehler(t.error);
  });
}

function b64(bytes) {
  let text = '';
  for (const b of new Uint8Array(bytes)) text += String.fromCharCode(b);
  return btoa(text);
}
const unb64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const zufall = (n) => crypto.getRandomValues(new Uint8Array(n));

async function schluesselAus(geheimnis, salz, runden) {
  const roh = await crypto.subtle.importKey('raw', new TextEncoder().encode(geheimnis), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salz, iterations: runden, hash: 'SHA-256' }, roh, { name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey']);
}

async function verpacken(geheimnis, schluessel = datenSchluessel) {
  const salz = zufall(16);
  const iv = zufall(12);
  const verpackt = await crypto.subtle.wrapKey('raw', schluessel, await schluesselAus(geheimnis, salz, PBKDF2_RUNDEN), { name: 'AES-GCM', iv });
  return { salz: b64(salz), iv: b64(iv), schluessel: b64(verpackt), runden: PBKDF2_RUNDEN };
}

const rundenVon = (paket) => paket.runden ?? PBKDF2_RUNDEN_FRUEHER;

async function auspacken(geheimnis, paket) {
  // Die Rundenzahl kommt aus der Datei. Ohne Grenze könnte eine präparierte Sicherung das Gerät blockieren.
  const runden = rundenVon(paket);
  if (!Number.isSafeInteger(runden) || runden < PBKDF2_RUNDEN_FRUEHER || runden > PBKDF2_RUNDEN_HOECHSTENS) throw new Error('Rundenzahl außerhalb der Grenzen');
  return crypto.subtle.unwrapKey('raw', unb64(paket.schluessel), await schluesselAus(geheimnis, unb64(paket.salz), runden), { name: 'AES-GCM', iv: unb64(paket.iv) }, 'AES-GCM', true, ['encrypt', 'decrypt']);
}

function neuerCode() {
  const zeichen = Array.from(zufall(20), (b) => CODE_ZEICHEN[b % CODE_ZEICHEN.length]).join('');
  return zeichen.match(/.{5}/g).join('-');
}

const codeNormal = (code) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

async function verschluesseln(daten, schluessel = datenSchluessel) {
  const iv = zufall(12);
  const geheim = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, schluessel, new TextEncoder().encode(JSON.stringify(daten)));
  return { iv: b64(iv), inhalt: geheim };
}

async function entschluesseln(paket, schluessel = datenSchluessel) {
  const klar = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(paket.iv) }, schluessel, paket.inhalt);
  return JSON.parse(new TextDecoder().decode(klar));
}

export async function istEingerichtet() {
  return Boolean(await lesen('schloss'));
}

export function istOffen() {
  return datenSchluessel !== null;
}

export function sperren() {
  datenSchluessel = null;
}

// Erster Start: Passwort festlegen. Gibt den Wiederherstellungscode zurück, der nur jetzt angezeigt wird.
export async function einrichten(passwort, startDaten) {
  datenSchluessel = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const code = neuerCode();
  await schreiben({
    schloss: { passwort: await verpacken(passwort), code: await verpacken(codeNormal(code)) },
    daten: await verschluesseln(startDaten),
  });
  return code;
}

export async function oeffnen(passwort) {
  const schloss = await lesen('schloss');
  try {
    datenSchluessel = await auspacken(passwort, schloss.passwort);
  } catch {
    datenSchluessel = null;
    return null;
  }
  // Ältere Einrichtungen bekommen beim Anmelden die heutige Rundenzahl.
  if (rundenVon(schloss.passwort) < PBKDF2_RUNDEN) await schreiben({ schloss: { ...schloss, passwort: await verpacken(passwort) } });
  return entschluesseln(await lesen('daten'));
}

// Neuer Datenschlüssel, neu verschlüsselte Daten, neues Passwort-Paket und neuer Wiederherstellungscode,
// alles in einem Schreibvorgang. Danach öffnet eine alte Sicherung mit altem Passwort die heutigen Daten nicht mehr.
async function neuVerschliessen(alterSchluessel, neuesPasswort) {
  const daten = await entschluesseln(await lesen('daten'), alterSchluessel);
  const neu = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const code = neuerCode();
  await schreiben({
    schloss: { passwort: await verpacken(neuesPasswort, neu), code: await verpacken(codeNormal(code), neu) },
    daten: await verschluesseln(daten, neu),
  });
  datenSchluessel = neu;
  return { code, daten };
}

export async function speichern(daten) {
  await schreiben({ daten: await verschluesseln(daten) });
}

// Gibt den neuen Wiederherstellungscode zurück. Der bisherige gilt danach nicht mehr.
export async function passwortAendern(altesPasswort, neuesPasswort) {
  const schloss = await lesen('schloss');
  let alt;
  try {
    alt = await auspacken(altesPasswort, schloss.passwort);
  } catch {
    return null;
  }
  return (await neuVerschliessen(alt, neuesPasswort)).code;
}

// Passwort vergessen: mit dem Wiederherstellungscode ein neues Passwort setzen. Es gibt danach einen neuen Code.
export async function zuruecksetzen(code, neuesPasswort) {
  const schloss = await lesen('schloss');
  let alt;
  try {
    alt = await auspacken(codeNormal(code), schloss.code);
  } catch {
    return null;
  }
  return neuVerschliessen(alt, neuesPasswort);
}

// Sicherungsdatei: enthält dieselben verschlüsselten Daten wie der Browser. Ohne Passwort oder Code nicht lesbar.
export async function sicherungErzeugen() {
  const daten = await lesen('daten');
  return JSON.stringify({ format: 'hufschmied-sicherung-1', erstellt: new Date().toISOString(), schloss: await lesen('schloss'), daten: { iv: daten.iv, inhalt: b64(daten.inhalt) } });
}

export async function sicherungEinspielen(text, passwort) {
  const s = JSON.parse(text);
  if (s.format !== 'hufschmied-sicherung-1') throw new Error('Das ist keine Sicherungsdatei dieses Programms.');
  // Der Schlüssel der Sicherung wird erst übernommen, wenn ihr Inhalt gelesen, geprüft und gespeichert ist.
  // Sonst würden die eigenen Daten nach einem Fehler mit dem fremden Schlüssel weitergespeichert.
  let schluessel;
  try {
    schluessel = await auspacken(passwort, s.schloss.passwort);
  } catch {
    return null;
  }
  const paket = { iv: s.daten.iv, inhalt: unb64(s.daten.inhalt).buffer };
  let daten;
  try {
    daten = await entschluesseln(paket, schluessel);
  } catch {
    throw new Error('Die Datei ist beschädigt.');
  }
  datenPruefen(daten);
  await schreiben({ schloss: s.schloss, daten: paket });
  datenSchluessel = schluessel;
  return daten;
}

export async function allesLoeschen() {
  datenSchluessel = null;
  const d = await db();
  return new Promise((ok, fehler) => {
    const t = d.transaction('kv', 'readwrite');
    t.objectStore('kv').clear();
    t.oncomplete = () => ok();
    t.onerror = () => fehler(t.error);
  });
}
