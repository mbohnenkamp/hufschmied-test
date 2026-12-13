// Schreibt eine neue Versionskennung an alle Verweise auf eigene Dateien (index.html und die Importe in js/).
// Der Browser behält jede Datei bis zu zehn Minuten. Ohne Kennung mischt er nach einem Update alte und neue
// Dateien; mit Kennung holt er alle neu, sobald er die neue index.html hat.
// Aufruf vor jedem Veröffentlichen: npm run stand
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const wurzel = new URL('../', import.meta.url);
const j = new Date();
const zwei = (n) => String(n).padStart(2, '0');
const stand = `${j.getFullYear()}${zwei(j.getMonth() + 1)}${zwei(j.getDate())}${zwei(j.getHours())}${zwei(j.getMinutes())}`;

function schreiben(pfad, muster, ersatz) {
  const url = new URL(pfad, wurzel);
  const alt = readFileSync(url, 'utf8');
  const neu = alt.replace(muster, ersatz);
  if (neu !== alt) writeFileSync(url, neu);
}

schreiben('index.html', /(href|src)="((?:css|js|vendor)\/[^"?]+)(\?v=[^"]*)?"/g, `$1="$2?v=${stand}"`);
for (const datei of readdirSync(new URL('js/', wurzel)).filter((n) => n.endsWith('.js'))) {
  schreiben(`js/${datei}`, /from '(\.\/[^'?]+\.js)(\?v=[^']*)?'/g, `from '$1?v=${stand}'`);
}
console.log(`Stand ${stand}`);
