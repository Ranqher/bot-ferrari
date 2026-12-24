const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const fuente = fs.readFileSync(path.join(__dirname, 'bot.js'), 'utf8');
const extraer = (inicio, fin) => fuente.slice(fuente.indexOf(inicio), fuente.indexOf(fin, fuente.indexOf(inicio)));
const vigilancia = extraer('function tieneEscenariosPendientes(', 'const revisarCierres =');
const utilidades = extraer('function extraerStat(', 'let vigilanciaEnCurso');
const stats = (id, remates) => ({ team: { id }, statistics: [
  { type: 'Shots on Goal', value: 5 }, { type: 'Total Shots', value: remates },
  { type: 'Corner Kicks', value: 4 }, { type: 'Ball Possession', value: '62%' }, { type: 'Red Cards', value: 0 }
] });
const partido = id => ({ fixture: { id, status: { short: '1H', elapsed: 40 } },
  goals: { home: 0, away: 0 }, teams: { home: { id: 1 }, away: { id: 2 } }, events: [], statistics: [stats(1, 10), stats(2, 3)] });
const cuotaEnVivo = (id, home) => ({ fixture: { id }, status: { stopped: false, blocked: false, finished: false },
  odds: [{ name: 'Fulltime Result', values: [
    { value: 'Home', odd: String(home), handicap: null, suspended: false },
    { value: 'Draw', odd: '3.2', handicap: null, suspended: false },
    { value: 'Away', odd: '1.5', handicap: null, suspended: false }
  ] }] });

const CONTEXTO_EXTRA = {
  ...require('./minutoReal'),
  ...require('./mensajesAlertas'),
  ...require('./configAlertas')
};

function simular({
  partidos = [partido(10)], cuotas = [], pausaHasta = 0, errorCuotas = null,
  cuotasPorFixture = {}, intervaloStats = 0, conEstadoReciente = [], usarCacheDetalles = true,
  cuotasPolymarket = null, cuotasMagic = null, errorMagic = null, modo = 'dinamico', umbral = 0
} = {}) {
  let guardados = Object.fromEntries(partidos.map(p => [p.fixture.id, {
    fixtureId: p.fixture.id, partido: 'Local vs Visita', lado: 'LOCAL', nivel: 'NIVEL_2_3',
    fecha: new Date(Date.now() - 40 * 60000).toISOString(),
    ...(conEstadoReciente.includes(p.fixture.id) ? { ultimoEstado: { actualizadoEn: Date.now() } } : {})
  }]));
  const llamadas = [], mensajes = [], errores = [];
  const consultarApiFootball = async ruta => {
    llamadas.push(ruta);
    if (ruta === '/odds/live') {
      if (errorCuotas) throw errorCuotas;
      return { response: cuotas };
    }
    if (ruta.startsWith('/odds/live?fixture=')) {
      const id = Number(ruta.split('=').at(-1));
      return { response: cuotasPorFixture[id] || [] };
    }
    return { response: partidos };
  };
  const detalles = usarCacheDetalles
    ? new Map(partidos.map(p => [p.fixture.id, { statistics: p.statistics || [], events: p.events || [] }]))
    : new Map();
  const consultarDetallesFixture = async p => {
    llamadas.push(`/fixtures/statistics?fixture=${p.fixture.id}`);
    llamadas.push(`/fixtures/events?fixture=${p.fixture.id}`);
    return { partido: { ...p, statistics: p.statistics || [], events: p.events || [] }, errores: [] };
  };
  consultarDetallesFixture.leerCache = id => detalles.get(id) || null;
  const contexto = vm.createContext({
    ...require('./avisosCuota'), ...require('./coberturaAlertas'), ...require('./cierreFerraris'),
    ...require('./lotesFixtures'), ...require('./cuotasEnVivo'), ...require('./estadoEscalera'), ...require('./motorReglas'),
    ...CONTEXTO_EXTRA,
    configAlertas: { leer: () => ({ modo, umbral }) },
    vigilanciaEnCurso: false, ultimaConsultaLoteStats: 0, cacheLiveHeader: new Map(), INTERVALO_STATS_MS: intervaloStats,
    controlCuota: { pausaHasta }, MODO_TEST_ALERTAS: false, logTestAlertas() {}, logVigilancia: { registrar() {} }, MI_CHAT_ID: 42, botonEscalera: () => null,
    cargarFerraris: () => structuredClone(guardados), guardarFerraris: datos => { guardados = structuredClone(datos); },
    consultarApiFootball, consultarDetallesFixture,
    ...(cuotasPolymarket ? { leerCuotasPolymarketEnVivo: f => cuotasPolymarket.get(f.fixtureId) || null } : {}),
    ...(cuotasMagic || errorMagic ? {
      leerCuotasMagicEnVivo: async f => {
        if (errorMagic) throw errorMagic;
        return cuotasMagic?.get(f.fixtureId) || null;
      }
    } : {}),
    obtenerTodosEventosMagic: () => { throw new Error('Magic caído'); },
    fetch: () => { throw new Error('No se permiten consultas a Magic'); },
    bot: { sendMessage: async (_, mensaje) => mensajes.push(mensaje) }, console: { log: (...args) => errores.push(args) }
  });
  const vigilar = vm.runInContext(`${utilidades}\n${vigilancia}\n vigilarFerrarisEnVivo`, contexto);
  return { vigilar, llamadas, mensajes, errores, guardados: () => guardados };
}

test('consulta el lote de fixtures primero, reutiliza stats embebidas y envía alertas al llegar a ambos filtros', async () => {
  const r = simular({ partidos: [partido(10), partido(11)],
    cuotas: [cuotaEnVivo(10, 2.2), cuotaEnVivo(11, 2.2)], intervaloStats: 60000 });
  await r.vigilar();
  assert.deepEqual(r.llamadas, ['/fixtures?ids=10-11', '/odds/live']);
  assert.equal(r.mensajes.length, 2);
  assert.ok(r.mensajes.every(m => m.includes('<b>@ 2.2</b> ✅ <i>(obj. ≥ 2.20 · API-Football)</i>')));
  assert.deepEqual(r.errores, []);
  assert.equal(r.guardados()[10].alertasEnviadas['1A'], true);
  await r.vigilar();
  assert.equal(r.mensajes.length, 2);
  assert.equal(r.llamadas.filter(ruta => ruta === '/odds/live').length, 1);
});

test('agrupa hasta 20 fixtures elegibles aunque tengan estados guardados recientes', async () => {
  const partidos = Array.from({ length: 21 }, (_, indice) => partido(indice + 1));
  const ids = partidos.map(p => p.fixture.id);
  const cuotas = ids.map(id => cuotaEnVivo(id, 2.2));
  const r = simular({ partidos, cuotas, intervaloStats: 120000, conEstadoReciente: ids });
  await r.vigilar();
  assert.deepEqual(r.llamadas.filter(ruta => ruta.startsWith('/fixtures?')),
    ['/fixtures?ids=' + ids.slice(0, 20).join('-'), '/fixtures?id=21']);
  assert.equal(r.llamadas.filter(ruta => ruta.startsWith('/fixtures/statistics?')).length, 0);
  assert.equal(r.llamadas.filter(ruta => ruta.startsWith('/fixtures/events?')).length, 0);
});

test('en modo estricto solo alerta con cuota válida; en dinámico envía radar cuando stats están al 100%', async () => {
  const datos = (id, odd) => ({ fixture: { id }, status: { stopped: false, blocked: false, finished: false },
    odds: [{ name: 'Fulltime Result', values: [{ value: 'Home', odd, handicap: null, suspended: false }] }] });
  const estricto = simular({ partidos: [partido(10), partido(11)], cuotas: [datos(10, '2.19'), datos(11, '2.20')], modo: 'estricto' });
  await estricto.vigilar();
  assert.equal(estricto.mensajes.length, 1);
  assert.deepEqual(estricto.llamadas, ['/fixtures?ids=10-11', '/odds/live']);
  assert.match(estricto.mensajes[0], /<b>@ 2\.2<\/b> ✅ <i>\(obj\. ≥ 2\.20 · API-Football\)<\/i>/);
  assert.equal(estricto.guardados()[10].alertasEnviadas, undefined);
  assert.equal(estricto.guardados()[11].alertasEnviadas['1A'], true);

  const dinamico = simular({ partidos: [partido(10)], cuotas: [datos(10, '2.10')], modo: 'dinamico' });
  await dinamico.vigilar();
  assert.equal(dinamico.mensajes.length, 1);
  assert.match(dinamico.mensajes[0], /falta 4\.5%/);
});

test('si /odds/live falla sigue vigilando en dinámico (radar de stats) y calla en estricto', async () => {
  const estricto = simular({ errorCuotas: new Error('timeout'), modo: 'estricto' });
  await estricto.vigilar();
  assert.deepEqual(estricto.llamadas, ['/fixtures?id=10', '/odds/live']);
  assert.deepEqual(estricto.mensajes, []);

  const dinamico = simular({ errorCuotas: new Error('timeout'), modo: 'dinamico' });
  await dinamico.vigilar();
  assert.equal(dinamico.mensajes.length, 1);
  assert.match(dinamico.mensajes[0], /cuota sin dato/);
  assert.match(dinamico.mensajes[0], /Stats: 🟢 <b>100%<\/b>/);
});

test('consulta las cuotas por fixture si /odds/live global no lo incluye', async () => {
  const r = simular({ cuotasPorFixture: { 10: [cuotaEnVivo(10, 2.2)] } });
  await r.vigilar();
  assert.deepEqual(r.llamadas, ['/fixtures?id=10', '/odds/live', '/odds/live?fixture=10']);
  assert.equal(r.mensajes.length, 1);
});

test('si faltan estadísticas alerta solo por cuota válida, y con cupo agotado no consulta cuotas ni fixtures', async () => {
  const sinStatsConCuota = simular({ partidos: [{ ...partido(10), statistics: [] }], cuotas: [cuotaEnVivo(10, 2.2)] });
  await sinStatsConCuota.vigilar();
  assert.deepEqual(sinStatsConCuota.llamadas, ['/fixtures?id=10', '/odds/live']);
  assert.equal(sinStatsConCuota.mensajes.length, 1);
  assert.match(sinStatsConCuota.mensajes[0], /ALERTA POR CUOTA/);
  assert.match(sinStatsConCuota.mensajes[0], /Sin estadísticas actuales para este partido/);

  const sinStatsSinCuota = simular({ partidos: [{ ...partido(10), statistics: [] }], cuotas: [cuotaEnVivo(10, 1.9)] });
  await sinStatsSinCuota.vigilar();
  assert.deepEqual(sinStatsSinCuota.mensajes, []);

  const pausado = simular({ pausaHasta: Date.now() + 60000 });
  await pausado.vigilar();
  assert.deepEqual(pausado.llamadas, []);
  assert.deepEqual(pausado.mensajes, []);
});

test('consulta detalles solo cuando el lote omite statistics/events y vigila hasta minuto 88', async () => {
  const sinDetallesEnLote = {
    fixture: { id: 10, status: { short: '2H', elapsed: 88 } },
    goals: { home: 0, away: 0 }, teams: { home: { id: 1 }, away: { id: 2 } }
  };
  const r = simular({ partidos: [sinDetallesEnLote], cuotas: [cuotaEnVivo(10, 2.2)], usarCacheDetalles: false });
  await r.vigilar();
  assert.deepEqual([...r.llamadas], [
    '/fixtures?id=10',
    '/odds/live',
    '/fixtures/statistics?fixture=10',
    '/fixtures/events?fixture=10'
  ]);
  assert.equal(r.guardados()[10].finalizado, undefined);
});

test('usa cuotas de Polymarket WS sin consultar /odds/live y finaliza al pasar del minuto 88', async () => {
  const poly = new Map([[10, { ferrari: 2.38, underdog: 1.85, empate: 3.1, fuente: 'Polymarket WS' }]]);
  const r = simular({ usarCacheDetalles: false, cuotasPolymarket: poly });
  await r.vigilar();
  assert.deepEqual([...r.llamadas], ['/fixtures?id=10']);
  assert.equal(r.mensajes.length, 1);
  assert.match(r.mensajes[0], /<b>@ 2\.38<\/b> ✅ <i>\(obj\. ≥ 2\.20 · Polymarket WS\)<\/i>/);

  const pasado = { ...partido(11), fixture: { id: 11, status: { short: '2H', elapsed: 89 } } };
  const rFin = simular({ partidos: [pasado], cuotasPolymarket: poly });
  await rFin.vigilar();
  assert.equal(rFin.guardados()[11].finalizado, true);
  assert.deepEqual(rFin.mensajes, []);
});

test('si bot.sendMessage falla en un partido no hace ruido en consola, sigue con el siguiente y reintenta luego', async () => {
  const partidos = [partido(10), partido(11)];
  const cuotas = [cuotaEnVivo(10, 2.2), cuotaEnVivo(11, 2.2)];
  let guardados = Object.fromEntries(partidos.map(p => [p.fixture.id, {
    fixtureId: p.fixture.id, partido: `Partido ${p.fixture.id}`, lado: 'LOCAL', nivel: 'NIVEL_2_3',
    fecha: new Date(Date.now() - 40 * 60000).toISOString()
  }]));
  const mensajes = [];
  const logsConsola = [];
  const logsInternos = [];
  let fallarPrimero = true;

  const contexto = vm.createContext({
    ...require('./avisosCuota'), ...require('./coberturaAlertas'), ...require('./cierreFerraris'),
    ...require('./lotesFixtures'), ...require('./cuotasEnVivo'), ...require('./estadoEscalera'), ...require('./motorReglas'),
    ...CONTEXTO_EXTRA,
    configAlertas: { leer: () => ({ modo: 'dinamico', umbral: 0 }) },
    vigilanciaEnCurso: false, ultimaConsultaLoteStats: 0, cacheLiveHeader: new Map(), INTERVALO_STATS_MS: 0,
    controlCuota: { pausaHasta: 0 }, MODO_TEST_ALERTAS: false, logTestAlertas() {},
    logVigilancia: { registrar: (tipo, datos) => logsInternos.push({ tipo, datos }) },
    MI_CHAT_ID: 42, botonEscalera: () => null,
    cargarFerraris: () => structuredClone(guardados), guardarFerraris: datos => { guardados = structuredClone(datos); },
    consultarApiFootball: async ruta => ruta === '/odds/live' ? { response: cuotas } : { response: partidos },
    consultarDetallesFixture: async p => ({ partido: p, errores: [] }),
    bot: {
      sendMessage: async (_, mensaje) => {
        if (fallarPrimero && mensaje.includes('Partido 10')) {
          throw new Error('EFATAL: Request timeout (10000 ms) exceeded.');
        }
        mensajes.push(mensaje);
      }
    },
    console: { log: (...args) => logsConsola.push(args) }
  });
  contexto.consultarDetallesFixture.leerCache = id => {
    const p = partidos.find(item => item.fixture.id === id);
    return { statistics: p.statistics, events: p.events };
  };

  const vigilar = vm.runInContext(`${utilidades}\n${vigilancia}\n vigilarFerrarisEnVivo`, contexto);
  await vigilar();

  assert.deepEqual(logsConsola, []);
  assert.equal(mensajes.length, 1);
  assert.match(mensajes[0], /Partido 11/);
  assert.ok(guardados[10].ultimoEstado);
  assert.ok(guardados[11].ultimoEstado);
  assert.equal(guardados[10].alertasEnviadas, undefined);
  assert.equal(guardados[11].alertasEnviadas['1A'], true);
  assert.ok(logsInternos.some(e => e.tipo === 'ERROR' && e.datos.origen === 'telegram_alerta' && e.datos.fixtureId === 10));

  fallarPrimero = false;
  await vigilar();
  assert.equal(mensajes.length, 2);
  assert.match(mensajes[1], /Partido 10/);
  assert.equal(guardados[10].alertasEnviadas['1A'], true);
});

test('prioriza Polymarket WS, luego MagicMarkets y cae a API-Football solo si MagicMarkets falla o falta', async () => {
  const magic = new Map([[10, { ferrari: 2.35, underdog: 1.9, empate: 3.1, fuente: 'MagicMarkets' }]]);
  const conMagic = simular({ cuotasMagic: magic });
  await conMagic.vigilar();
  assert.deepEqual(conMagic.llamadas, ['/fixtures?id=10']);
  assert.equal(conMagic.mensajes.length, 1);
  assert.match(conMagic.mensajes[0], /<b>@ 2\.35<\/b> ✅ <i>\(obj\. ≥ 2\.20 · MagicMarkets\)<\/i>/);

  const conFalloMagic = simular({
    errorMagic: new Error('Magic timeout'),
    cuotas: [cuotaEnVivo(10, 2.25)]
  });
  await conFalloMagic.vigilar();
  assert.deepEqual(conFalloMagic.llamadas, ['/fixtures?id=10', '/odds/live']);
  assert.equal(conFalloMagic.mensajes.length, 1);
  assert.match(conFalloMagic.mensajes[0], /<b>@ 2\.25<\/b> ✅ <i>\(obj\. ≥ 2\.20 · API-Football\)<\/i>/);
});

test('ahorra llamadas antes del minuto mínimo, en HT o marcador no aplicable, y aplica cooldown de 5 min sin cuotas live', async () => {
  let tiempo = Date.UTC(2026, 11, 10, 12, 20, 0);
  const llamadas = [];
  const p = {
    fixture: { id: 10, status: { short: '1H', elapsed: 40 } },
    goals: { home: 0, away: 0 },
    teams: { home: { id: 1 }, away: { id: 2 } },
    events: [],
    statistics: [stats(1, 10), stats(2, 3)]
  };
  let ferrari = {
    fixtureId: 10, partido: 'Radnicki 1923 vs FK Partizan', lado: 'VISITA', nivel: 'NIVEL_2_3',
    fecha: new Date(tiempo - 20 * 60000).toISOString() // minuto ~20, escenarios desde 35'
  };
  class FakeDate extends Date {
    static now() { return tiempo; }
  }
  const contexto = vm.createContext({
    ...require('./avisosCuota'), ...require('./coberturaAlertas'), ...require('./cierreFerraris'),
    ...require('./lotesFixtures'), ...require('./cuotasEnVivo'), ...require('./estadoEscalera'), ...require('./motorReglas'),
    ...CONTEXTO_EXTRA,
    Date: FakeDate,
    configAlertas: { leer: () => ({ modo: 'dinamico', umbral: 0 }) },
    vigilanciaEnCurso: false, ultimaConsultaLoteStats: 0, cacheLiveHeader: new Map(), INTERVALO_STATS_MS: 0,
    controlCuota: { pausaHasta: 0 }, MODO_TEST_ALERTAS: false, logTestAlertas() {}, logVigilancia: { registrar() {} },
    MI_CHAT_ID: 42, botonEscalera: () => null,
    cargarFerraris: () => ({ 10: structuredClone(ferrari) }),
    guardarFerraris: datos => { ferrari = structuredClone(datos[10]); },
    consultarApiFootball: async ruta => {
      llamadas.push(ruta);
      if (ruta.startsWith('/odds/live')) return { response: [] };
      return { response: [p] };
    },
    consultarDetallesFixture: async item => ({ partido: item, errores: [] }),
    bot: { sendMessage: async () => {} }, console: { log() {} }
  });
  contexto.consultarDetallesFixture.leerCache = () => ({ statistics: p.statistics, events: p.events });
  const vigilar = vm.runInContext(`${utilidades}\n${vigilancia}\n vigilarFerrarisEnVivo`, contexto);

  // 1) A los 20 min del inicio no consulta /fixtures porque VISITA NIVEL_2_3 empieza en 35'
  await vigilar();
  assert.deepEqual(llamadas, []);

  // 2) Ya en el minuto 40 pero en HT: consulta /fixtures pero NO pide /odds/live
  ferrari.fecha = new Date(tiempo - 40 * 60000).toISOString();
  p.fixture.status = { short: 'HT', elapsed: 45 };
  await vigilar();
  assert.deepEqual(llamadas, ['/fixtures?id=10']);

  // 3) En 2H con marcador 1-3 (Ferrari gana por 2 goles, ningún escenario aplica): tampoco pide /odds/live
  llamadas.length = 0;
  p.fixture.status = { short: '2H', elapsed: 60 };
  p.goals = { home: 1, away: 3 };
  await vigilar();
  assert.deepEqual(llamadas, ['/fixtures?id=10']);

  // 4) En 1-1 (aplica 1A): pide /odds/live y /odds/live?fixture=10, quedan vacíos -> activa cooldown de 5 min
  llamadas.length = 0;
  p.goals = { home: 1, away: 1 };
  await vigilar();
  assert.deepEqual(llamadas, ['/fixtures?id=10', '/odds/live', '/odds/live?fixture=10']);

  // 20 s después NO repite /odds/live
  llamadas.length = 0;
  tiempo += 20000;
  await vigilar();
  assert.deepEqual(llamadas, ['/fixtures?id=10']);

  // 5 minutos después vuelve a intentar /odds/live
  llamadas.length = 0;
  tiempo += 5 * 60000;
  await vigilar();
  assert.deepEqual(llamadas, ['/fixtures?id=10', '/odds/live', '/odds/live?fixture=10']);
});

test('las alertas de Ferrari visitante muestran el marcador en orden Local - Visitante', async () => {
  const p = {
    fixture: { id: 10, status: { short: '1H', elapsed: 45 } },
    goals: { home: 2, away: 1 },
    teams: { home: { id: 1 }, away: { id: 2 } },
    events: [],
    statistics: [stats(1, 3), stats(2, 10)]
  };
  let guardados = {
    10: {
      fixtureId: 10,
      partido: 'Ararat-Armenia vs NEC Nijmegen',
      lado: 'VISITA',
      nivel: 'NIVEL_2_3',
      alertasActivas: { '2B': false },
      fecha: new Date(Date.now() - 45 * 60000).toISOString()
    }
  };
  const mensajes = [];
  const logs = [];
  const contexto = vm.createContext({
    ...require('./avisosCuota'), ...require('./coberturaAlertas'), ...require('./cierreFerraris'),
    ...require('./lotesFixtures'), ...require('./cuotasEnVivo'), ...require('./estadoEscalera'), ...require('./motorReglas'),
    ...CONTEXTO_EXTRA,
    configAlertas: { leer: () => ({ modo: 'dinamico', umbral: 0 }) },
    vigilanciaEnCurso: false, ultimaConsultaLoteStats: 0, cacheLiveHeader: new Map(), INTERVALO_STATS_MS: 0,
    controlCuota: { pausaHasta: 0 }, MODO_TEST_ALERTAS: false, logTestAlertas() {},
    logVigilancia: { registrar: (tipo, datos) => logs.push({ tipo, datos }) },
    MI_CHAT_ID: 42, botonEscalera: () => null,
    cargarFerraris: () => structuredClone(guardados), guardarFerraris: datos => { guardados = structuredClone(datos); },
    consultarApiFootball: async () => ({ response: [p] }),
    consultarDetallesFixture: async item => ({ partido: item, errores: [] }),
    leerCuotasPolymarketEnVivo: () => ({ ferrari: 3.25, underdog: 2.5, empate: 3.3, fuente: 'Polymarket WS' }),
    bot: { sendMessage: async (_, mensaje) => mensajes.push(mensaje) },
    console: { log() {} }
  });
  contexto.consultarDetallesFixture.leerCache = () => ({ statistics: p.statistics, events: p.events });

  const vigilar = vm.runInContext(`${utilidades}\n${vigilancia}\n vigilarFerrarisEnVivo`, contexto);
  await vigilar();

  assert.equal(mensajes.length, 1);
  assert.match(mensajes[0], /Escenario 2 A \(Remontada Ferrari\)/);
  assert.match(mensajes[0], /Ararat-Armenia vs NEC Nijmegen<\/b> \(45' · 2 - 1\)/);
  assert.ok(logs.some(e => e.tipo === 'ALERTA' && e.datos.escenario === '2A' && e.datos.marcador === '2-1'));
});

test('vigilarFerrarisEnVivo excluye Own Goal del conteo de goles propios en puerta y xG', async () => {
  const statsOwn = (id, puerta, remates, xg) => ({ team: { id }, statistics: [
    { type: 'Shots on Goal', value: puerta }, { type: 'Total Shots', value: remates },
    { type: 'Corner Kicks', value: 5 }, { type: 'Ball Possession', value: '65%' },
    { type: 'Red Cards', value: 0 }, { type: 'expected_goals', value: String(xg) }
  ] });
  const p = {
    fixture: { id: 10, status: { short: '2H', elapsed: 80 } },
    goals: { home: 2, away: 3 },
    teams: { home: { id: 1 }, away: { id: 2 } },
    events: [
      { type: 'Goal', detail: 'Normal Goal', team: { id: 1 } },
      { type: 'Goal', detail: 'Own Goal', team: { id: 1 } }
    ],
    statistics: [statsOwn(1, 6, 16, 1.90), statsOwn(2, 5, 7, 1.10)]
  };
  let guardados = {
    10: {
      fixtureId: 10,
      partido: 'Ferrari vs Rival',
      lado: 'LOCAL',
      nivel: 'NIVEL_2_3',
      alertasActivas: { '2B': false },
      fecha: new Date(Date.now() - 80 * 60000).toISOString()
    }
  };
  const mensajes = [];
  const logs = [];
  const contexto = vm.createContext({
    ...require('./avisosCuota'), ...require('./coberturaAlertas'), ...require('./cierreFerraris'),
    ...require('./lotesFixtures'), ...require('./cuotasEnVivo'), ...require('./estadoEscalera'), ...require('./motorReglas'),
    ...CONTEXTO_EXTRA,
    configAlertas: { leer: () => ({ modo: 'dinamico', umbral: 0 }) },
    vigilanciaEnCurso: false, ultimaConsultaLoteStats: 0, cacheLiveHeader: new Map(), INTERVALO_STATS_MS: 0,
    controlCuota: { pausaHasta: 0 }, MODO_TEST_ALERTAS: false, logTestAlertas() {},
    logVigilancia: { registrar: (tipo, datos) => logs.push({ tipo, datos }) },
    MI_CHAT_ID: 42, botonEscalera: () => null,
    cargarFerraris: () => structuredClone(guardados), guardarFerraris: datos => { guardados = structuredClone(datos); },
    consultarApiFootball: async () => ({ response: [p] }),
    consultarDetallesFixture: async item => ({ partido: item, errores: [] }),
    leerCuotasPolymarketEnVivo: () => ({ ferrari: 3.40, underdog: 2.20, empate: 3.10, fuente: 'Polymarket WS' }),
    bot: { sendMessage: async (_, mensaje) => mensajes.push(mensaje) },
    console: { log() {} }
  });
  contexto.consultarDetallesFixture.leerCache = () => ({ statistics: p.statistics, events: p.events });

  const vigilar = vm.runInContext(`${utilidades}\n${vigilancia}\n vigilarFerrarisEnVivo`, contexto);
  await vigilar();

  assert.equal(mensajes.length, 1);
  assert.match(mensajes[0], /Puerta: 6 \(≥6\) ✅/);
  assert.match(mensajes[0], /xG: 1\.9 \(≥1\.85\) ✅/);
  const evalLog = logs.find(e => e.tipo === 'EVALUACION');
  assert.equal(evalLog.datos.stats.golesNormalesFerrari, 1);
});

test('vigilarFerrarisEnVivo mantiene vigilancia y alerta por cuotas aunque coberturaAlertas sea false (Independiente del Valle)', async () => {
  let tiempo = Date.UTC(2026, 11, 11, 1, 37, 24);
  const llamadas = [];
  const p = {
    fixture: { id: 1649538, status: { short: '2H', elapsed: 75 } },
    goals: { home: 1, away: 1 },
    teams: { home: { id: 1153 }, away: { id: 1157 } },
    events: [],
    statistics: []
  };
  let ferrari = {
    fixtureId: 1649538,
    partido: 'Independiente del Valle vs Universidad Catolica',
    lado: 'LOCAL',
    nivel: 'NIVEL_2_3',
    fecha: new Date(tiempo - 75 * 60000).toISOString(),
    coberturaAlertas: { disponible: false, comprobadaEn: tiempo - 60000 }
  };
  class FakeDate extends Date {
    static now() { return tiempo; }
  }
  const mensajes = [];
  const contexto = vm.createContext({
    ...require('./avisosCuota'), ...require('./coberturaAlertas'), ...require('./cierreFerraris'),
    ...require('./lotesFixtures'), ...require('./cuotasEnVivo'), ...require('./estadoEscalera'), ...require('./motorReglas'),
    ...CONTEXTO_EXTRA,
    Date: FakeDate,
    configAlertas: { leer: () => ({ modo: 'dinamico', umbral: 25 }) },
    vigilanciaEnCurso: false, ultimaConsultaLoteStats: 0, cacheLiveHeader: new Map(), INTERVALO_STATS_MS: 0,
    controlCuota: { pausaHasta: 0 }, MODO_TEST_ALERTAS: false, logTestAlertas() {}, logVigilancia: { registrar() {} },
    MI_CHAT_ID: 42, botonEscalera: () => null,
    cargarFerraris: () => ({ 1649538: structuredClone(ferrari) }),
    guardarFerraris: datos => { ferrari = structuredClone(datos[1649538]); },
    consultarApiFootball: async ruta => {
      llamadas.push(ruta);
      return { response: [p] };
    },
    consultarDetallesFixture: async () => {
      throw new Error('No debe volver a consultar /fixtures/statistics antes de 15 min si ya dio disponible:false');
    },
    leerCuotasMagicEnVivo: async () => ({ ferrari: 3.65, underdog: 6.0, empate: 1.5, fuente: 'MagicMarkets' }),
    bot: { sendMessage: async (_, m) => mensajes.push(m) },
    console: { log() {} }
  });
  contexto.consultarDetallesFixture.leerCache = () => null;

  const vigilar = vm.runInContext(`${utilidades}\n${vigilancia}\n vigilarFerrarisEnVivo`, contexto);
  await vigilar();

  assert.deepEqual(llamadas, ['/fixtures?id=1649538']);
  assert.equal(mensajes.length, 1);
  assert.match(mensajes[0], /ALERTA POR CUOTA · Escenario 1 A/);
  assert.match(mensajes[0], /<b>@ 3\.65<\/b> ✅ <i>\(obj\. ≥ 2\.20 · MagicMarkets\)<\/i>/);
  assert.match(mensajes[0], /Sin estadísticas actuales para este partido/);

  // 2 minutos después sigue vigilando y enviando alerta sin esperar 15 minutos
  tiempo += 2 * 60000;
  await vigilar();
  assert.equal(mensajes.length, 2);
});