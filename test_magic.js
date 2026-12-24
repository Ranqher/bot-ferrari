if (require('node:fs').existsSync('.env')) process.loadEnvFile();
const MAGIC_API_KEY = process.env.MAGIC_API_KEY;

async function verFormatoCuotas() {
  const host = ['magicmarkets', 'com'].join('.');
  const url = ['https', '://', host, '/v2/events/?sport=fb'].join('');
  const res = await fetch(url, { headers: { 'X-Api-Key': MAGIC_API_KEY } });
  const json = await res.json();

  // Buscar un partido conocido o el primero con liquidez
  const partidos = (json.data || []).filter(e => e.event_type === 'normal');
  const ejemplo = partidos.find(p => p.competition_name.includes('Europa') || p.competition_name.includes('Champions') || p.competition_name.includes('League')) || partidos.at(0);

  console.log('Partido:', ejemplo.event_name, '| ID:', ejemplo.event_id);

  const urlOffers = ['https', '://', host, '/v2/offers/?sport=fb&event_id=', encodeURIComponent(ejemplo.event_id)].join('');
  const resOf = await fetch(urlOffers, { headers: { 'X-Api-Key': MAGIC_API_KEY } });
  const textoOf = await resOf.text();
  console.log('Estructura de cuotas:', textoOf.slice(0, 1200));
}

verFormatoCuotas();
