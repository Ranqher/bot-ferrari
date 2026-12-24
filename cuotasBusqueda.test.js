const assert = require('node:assert/strict');
const test = require('node:test');
const { crearConsultaCuotasBusqueda, textoCuotasBusqueda } = require('./cuotasBusqueda');

const partido = (id, short) => ({ fixture: { id, status: { short } } });
const valores = [{ value: 'Home', odd: '2.1' }, { value: 'Draw', odd: '3.2' }, { value: 'Away', odd: '4.0' }];

test('distingue cuotas previas y en vivo, conserva la casa y reutiliza las consultas', async () => {
  const rutas = [];
  const consultar = crearConsultaCuotasBusqueda(async ruta => {
    rutas.push(ruta);
    if (ruta === '/odds/live') return { response: [{ fixture: { id: 2 }, status: { stopped: false, blocked: false, finished: false },
      odds: [{ name: 'Fulltime Result', values: valores.map(v => ({ ...v, handicap: null, suspended: false })) }] }] };
    return { response: [{ fixture: { id: 1 }, bookmakers: [
      { name: 'Incompleta', bets: [{ id: 1, values: valores.slice(0, 1) }] },
      { name: 'Casa', bets: [{ id: 1, values: valores }] }
    ] }] };
  });
  const partidos = [partido(1, 'NS'), partido(2, '2H'), partido(3, '1H'), partido(4, 'FT')];
  const resultado = await consultar(partidos);
  assert.equal(textoCuotasBusqueda(resultado.get(1)), 'Cuotas previas · Casa: 1 2.1 · X 3.2 · 2 4');
  assert.equal(textoCuotasBusqueda(resultado.get(2)), 'Cuotas en vivo: 1 2.1 · X 3.2 · 2 4');
  assert.equal(resultado.get(3), null);
  assert.equal(resultado.get(4), null);
  await consultar(partidos);
  assert.deepEqual(rutas.sort(), ['/odds?fixture=1&bet=1', '/odds/live'].sort());
});

test('consulta cuotas previas por fixture y reutiliza resultados durante 15 minutos', async () => {
  const rutas = [];
  let ahora = 0;
  const consultar = crearConsultaCuotasBusqueda(async ruta => {
    rutas.push(ruta);
    const id = Number(ruta.match(/fixture=(\d+)/)[1]);
    return { response: [{ fixture: { id }, bookmakers: [
      { name: `Casa ${id}`, bets: [{ id: 1, values: valores }] }
    ] }] };
  }, () => ahora);
  const partidos = [partido(1, 'NS'), partido(2, 'NS')];
  const resultado = await consultar(partidos);
  await consultar(partidos);
  assert.deepEqual(rutas, ['/odds?fixture=1&bet=1', '/odds?fixture=2&bet=1']);
  assert.equal(resultado.get(1).fuente, 'previas · Casa 1');
  assert.equal(resultado.get(2).fuente, 'previas · Casa 2');
  ahora = 15 * 60000;
  await consultar(partidos);
  assert.equal(rutas.length, 4);
});

test('si falla el proveedor, la búsqueda sigue sin cuotas y evita reintentos inmediatos', async () => {
  let tiempo = 0, llamadas = 0;
  const consultar = crearConsultaCuotasBusqueda(async () => { llamadas++; throw new Error('límite'); }, () => tiempo);
  assert.equal((await consultar([partido(1, 'NS')])).get(1), null);
  await consultar([partido(1, 'NS')]);
  assert.equal(llamadas, 1);
  tiempo = 30000;
  await consultar([partido(1, 'NS')]);
  assert.equal(llamadas, 2);
});

test('soloCache no gasta solicitudes y devuelve las cuotas ya consultadas', async () => {
  let llamadas = 0;
  const consultar = crearConsultaCuotasBusqueda(async () => {
    llamadas++;
    return { response: [{ fixture: { id: 1 }, bookmakers: [{ bets: [{ id: 1, values: valores }] }] }] };
  });
  const partidos = [partido(1, 'NS')];
  assert.equal((await consultar(partidos, { soloCache: true })).get(1), null);
  assert.equal(llamadas, 0);
  await consultar(partidos);
  assert.equal((await consultar(partidos, { soloCache: true })).get(1).local, 2.1);
  assert.equal(llamadas, 1);
});

test('usa Polymarket para cuotas previas y en vivo sin gastar llamadas a API-Football y respalda solo los faltantes', async () => {
  const rutas = [];
  const fecha = '2026-12-09T20:00:00Z';
  const eventosPoly = [
    {
      event_id: 'pm-1',
      home: 'Arsenal',
      away: 'Real Madrid',
      start_time: fecha,
      tokens: { h: 'th', d: 'td', a: 'ta' },
      preciosIniciales: {
        h: { bestBid: 0.44, bestAsk: 0.45 },
        d: { bestBid: 0.24, bestAsk: 0.25 },
        a: { bestBid: 0.31, bestAsk: 0.32 }
      }
    }
  ];
  const consultar = crearConsultaCuotasBusqueda(
    async ruta => {
      rutas.push(ruta);
      return {
        response: [{ fixture: { id: 20 }, bookmakers: [{ name: 'Casa20', bets: [{ id: 1, values: valores }] }] }]
      };
    },
    () => 1000,
    { obtenerEventosPolymarket: async () => eventosPoly }
  );

  const pArsenal = {
    fixture: { id: 10, date: fecha, status: { short: 'NS' } },
    teams: { home: { name: 'Arsenal', id: 42 }, away: { name: 'Real Madrid', id: 541 } },
    league: { id: 2 }
  };
  const pMenor = {
    fixture: { id: 20, date: fecha, status: { short: 'NS' } },
    teams: { home: { name: 'Club Menor A', id: 901 }, away: { name: 'Club Menor B', id: 902 } },
    league: { id: 999 }
  };

  const res = await consultar([pArsenal, pMenor]);
  assert.deepEqual(rutas, ['/odds?fixture=20&bet=1']);
  assert.equal(res.get(10).fuente, 'previas · Polymarket');
  assert.equal(res.get(10).local, 2.22);
  assert.equal(res.get(10).empate, 4);
  assert.equal(res.get(10).visita, 3.13);
  assert.equal(res.get(20).fuente, 'previas · Casa20');

  const enCache = await consultar([pArsenal], { soloCache: true });
  assert.equal(enCache.get(10).fuente, 'previas · Polymarket');
  assert.equal(rutas.length, 1);

  // En vivo también prioriza WS de Polymarket cuando está disponible
  const consultarVivo = crearConsultaCuotasBusqueda(
    async ruta => { rutas.push(ruta); return { response: [] }; },
    () => 2000,
    {
      obtenerEventosPolymarket: async () => eventosPoly,
      leerCuotasWs: () => ({ local: 2.3, empate: 3.1, visita: 3.4 })
    }
  );
  const resVivo = await consultarVivo([{ ...pArsenal, fixture: { id: 11, date: fecha, status: { short: '2H' } } }]);
  assert.equal(resVivo.get(11).fuente, 'en vivo · Polymarket WS');
  assert.equal(resVivo.get(11).local, 2.3);
  assert.equal(rutas.length, 1);
});

test('si Polymarket falla o tiene spread inválido cae limpiamente al respaldo de API-Football', async () => {
  const rutas = [];
  const fecha = '2026-12-09T20:00:00Z';
  const eventosInvalidos = [{
    event_id: 'pm-x',
    home: 'Arsenal',
    away: 'Real Madrid',
    start_time: fecha,
    preciosIniciales: { h: { bestBid: 0.1, bestAsk: 0.8 }, d: null, a: null }
  }];
  const consultar = crearConsultaCuotasBusqueda(
    async ruta => {
      rutas.push(ruta);
      return { response: [{ fixture: { id: 10 }, bookmakers: [{ name: 'BetRespaldo', bets: [{ id: 1, values: valores }] }] }] };
    },
    () => 1000,
    { obtenerEventosPolymarket: async () => eventosInvalidos }
  );
  const res = await consultar([{
    fixture: { id: 10, date: fecha, status: { short: 'NS' } },
    teams: { home: { name: 'Arsenal', id: 42 }, away: { name: 'Real Madrid', id: 541 } },
    league: { id: 2 }
  }]);
  assert.deepEqual(rutas, ['/odds?fixture=10&bet=1']);
  assert.equal(res.get(10).fuente, 'previas · BetRespaldo');
});

test('prioriza Polymarket, luego MagicMarkets y finalmente API-Football como respaldo', async () => {
  const rutas = [];
  const magicConsultas = [];
  const fecha = '2026-12-10T18:00:00Z';

  const eventosPoly = [{
    event_id: 'pm-10',
    home: 'Arsenal',
    away: 'Real Madrid',
    start_time: fecha,
    preciosIniciales: {
      h: { bestBid: 0.44, bestAsk: 0.45 },
      d: { bestBid: 0.24, bestAsk: 0.25 },
      a: { bestBid: 0.31, bestAsk: 0.32 }
    }
  }];
  const eventosMagic = [
    { event_id: 'mm-20', event_type: 'normal', home: 'Radnicki 1923', away: 'FK Partizan', start_time: fecha },
    { event_id: 'mm-30', event_type: 'normal', home: 'Equipo C', away: 'Equipo D', start_time: fecha }
  ];

  const consultar = crearConsultaCuotasBusqueda(
    async ruta => {
      rutas.push(ruta);
      return { response: [{ fixture: { id: 30 }, bookmakers: [{ name: 'Bet365', bets: [{ id: 1, values: valores }] }] }] };
    },
    () => 1000,
    {
      obtenerEventosPolymarket: async () => eventosPoly,
      obtenerEventosMagic: async () => eventosMagic,
      consultarCuotasMagic1X2: async (eventId, opts) => {
        magicConsultas.push({ eventId, opts });
        if (eventId === 'mm-20') {
          return { local: 3.1, empate: 3.3, visita: 2.3, enVivo: false, fuente: 'previas · MagicMarkets' };
        }
        throw new Error('MagicMarkets timeout');
      }
    }
  );

  const partidos = [
    { fixture: { id: 10, date: fecha, status: { short: 'NS' } }, teams: { home: { name: 'Arsenal' }, away: { name: 'Real Madrid' } } },
    { fixture: { id: 20, date: fecha, status: { short: 'NS' } }, teams: { home: { name: 'Radnicki 1923' }, away: { name: 'FK Partizan' } } },
    { fixture: { id: 30, date: fecha, status: { short: 'NS' } }, teams: { home: { name: 'Equipo C' }, away: { name: 'Equipo D' } } }
  ];

  const res = await consultar(partidos);
  assert.equal(res.get(10).fuente, 'previas · Polymarket');
  assert.equal(res.get(20).fuente, 'previas · MagicMarkets');
  assert.equal(res.get(20).visita, 2.3);
  assert.equal(res.get(30).fuente, 'previas · Bet365');
  assert.deepEqual(magicConsultas.map(c => c.eventId), ['mm-20', 'mm-30']);
  assert.deepEqual(rutas, ['/odds?fixture=30&bet=1']);
});