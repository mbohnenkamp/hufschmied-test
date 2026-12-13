// Prüft den Inhalt einer Sicherung, bevor er übernommen wird. Eine Sicherungsdatei kann von
// jemand anderem stammen; ihre Felder dürfen deshalb nur die Formen haben, die das Programm selbst schreibt.
import { ZAHLARTEN, EINHEITEN } from './zugferd.js?v=202612131439';
import { UST_SAETZE } from './rechnen.js?v=202612131439';

const DESIGNS = ['werkstatt', 'buero', 'stall'];
const DATUM = /^\d{4}-\d{2}-\d{2}$/;
const KENNUNG = /^[A-Za-z0-9-]{1,64}$/;
const NUMMER = /^(RE|ST)-\d{4}-\d{4,9}$/;

function muss(bedingung, was) {
  if (!bedingung) throw new Error(`Die Sicherung enthält ungültige Daten (${was}).`);
}

const istObjekt = (w) => typeof w === 'object' && w !== null && !Array.isArray(w);
const istText = (w) => typeof w === 'string';
const textOderLeer = (w) => w === undefined || w === null || istText(w);
const ganz = (w) => Number.isSafeInteger(w);
const ustOk = (w) => w === undefined || UST_SAETZE.includes(w);

function texte(objekt, felder, was) {
  muss(istObjekt(objekt), was);
  for (const f of felder) muss(textOderLeer(objekt[f]), `${was}, ${f}`);
}

const ADRESSE = ['firma', 'name', 'strasse', 'plz', 'ort', 'email'];

export function datenPruefen(d) {
  muss(istObjekt(d), 'Aufbau');
  muss(DESIGNS.includes(d.design), 'Design');
  muss(textOderLeer(d.letzteSicherung), 'letzte Sicherung');

  texte(d.betrieb, ['name', 'strasse', 'plz', 'ort', 'ustId', 'steuernummer', 'iban', 'bank', 'email', 'telefon'], 'Betrieb');
  muss(ganz(d.betrieb.zahlungszielTage) && d.betrieb.zahlungszielTage >= 0 && d.betrieb.zahlungszielTage <= 90, 'Zahlungsziel');

  for (const liste of ['leistungen', 'kunden', 'rechnungen', 'kasse']) muss(Array.isArray(d[liste]), liste);

  for (const l of d.leistungen) {
    muss(istObjekt(l) && istText(l.id) && KENNUNG.test(l.id), 'Preisliste, Kennung');
    muss(istText(l.bezeichnung) && Object.hasOwn(EINHEITEN, l.einheit) && ganz(l.einzelpreisCent) && ustOk(l.ustSatz), 'Preisliste');
  }

  for (const k of d.kunden) {
    texte(k, [...ADRESSE, 'telefon', 'notiz'], 'Kunde');
    muss(istText(k.id) && KENNUNG.test(k.id), 'Kunde, Kennung');
  }

  for (const r of d.rechnungen) {
    muss(istObjekt(r) && istText(r.nr) && NUMMER.test(r.nr), 'Rechnung, Nummer');
    muss(r.typ === 'rechnung' || r.typ === 'storno', 'Rechnung, Art');
    for (const f of ['datum', 'leistungsdatum', 'faelligAm']) muss(istText(r[f]) && DATUM.test(r[f]), `Rechnung ${r.nr}, ${f}`);
    muss(Object.hasOwn(ZAHLARTEN, r.zahlart), `Rechnung ${r.nr}, Zahlart`);
    muss(typeof r.bezahlt === 'boolean' && textOderLeer(r.hinweis), `Rechnung ${r.nr}`);
    for (const f of ['bezugNr', 'storniertDurch']) muss(r[f] === undefined || r[f] === null || (istText(r[f]) && NUMMER.test(r[f])), `Rechnung ${r.nr}, ${f}`);
    if (r.eingang !== undefined && r.eingang !== null) muss(istObjekt(r.eingang) && istText(r.eingang.datum) && DATUM.test(r.eingang.datum) && Object.hasOwn(ZAHLARTEN, r.eingang.zahlart), `Rechnung ${r.nr}, Zahlungseingang`);
    texte(r.kunde, ADRESSE, `Rechnung ${r.nr}, Kunde`);
    muss(Array.isArray(r.positionen) && r.positionen.length > 0, `Rechnung ${r.nr}, Positionen`);
    for (const p of r.positionen) {
      muss(istObjekt(p) && istText(p.bezeichnung) && Object.hasOwn(EINHEITEN, p.einheit), `Rechnung ${r.nr}, Position`);
      muss(Number.isFinite(p.menge) && ganz(p.einzelpreisCent) && ustOk(p.ustSatz), `Rechnung ${r.nr}, Position`);
    }
  }

  for (const e of d.kasse) {
    muss(istObjekt(e) && ganz(e.nr) && e.nr > 0, 'Kassenbuch, Nummer');
    muss(istText(e.datum) && DATUM.test(e.datum), `Kassenbuch ${e.nr}, Datum`);
    muss((e.art === 'einnahme' || e.art === 'ausgabe') && ganz(e.betragCent) && istText(e.text), `Kassenbuch ${e.nr}`);
    muss(e.storniert === undefined || typeof e.storniert === 'boolean', `Kassenbuch ${e.nr}`);
    muss(textOderLeer(e.rechnungNr) && textOderLeer(e.stornoGrund), `Kassenbuch ${e.nr}`);
    muss(e.storniertAm === undefined || e.storniertAm === null || (istText(e.storniertAm) && DATUM.test(e.storniertAm)), `Kassenbuch ${e.nr}, Storno`);
  }
  return d;
}
