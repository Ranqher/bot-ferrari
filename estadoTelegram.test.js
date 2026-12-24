const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ferrariActivo } = require('./cierreFerraris');
const { textoCuotasBusqueda } = require('./cuotasBusqueda');

test('/estado muestra el resumen del partido sin botones de mercado', async () => {
  const fuente = fs.readFileSync(path.join(__dirname, 'bot.js'), 'utf8');
  const inicio = fuente.indexOf('function escaparHtml(');
  const fin = fuente.indexOf('bot.onText(/^(\\/limpiar|', inicio);
  let estado;
  const mensajes = [];
  vm.runInNewContext(fuente.slice(inicio, fin), {
    MI_CHAT_ID: 42, ferrariActivo, cacheLiveHeader: new Map(), controlCuota: { pausaHasta: 0 }, vigilanciaEnCurso: true,
    cargarFerraris: () => ({ 10: { fixtureId: 10, partido: 'Odense vs Nordsjaelland', lado: 'LOCAL', nivel: 'NIVEL_2_3',
      ultimoEstado: { minuto: 23, estado: '1H', golesL: 1, golesV: 0 }, coberturaAlertas: { disponible: true } },
    11: { fixtureId: 11, partido: 'Cagliari vs AC Milan', equipoFerrari: 'AC Milan', lado: 'VISITA', nivel: 'NIVEL_1',
      fecha: new Date(Date.now() + 3600000).toISOString() } }),
    textoCuotasBusqueda,
    consultarCuotasBusqueda: async (partidos, opciones) => {
      assert.equal(partidos[0].fixture.status.short, '1H');
      assert.equal(partidos[1].fixture.status.short, 'NS');
      assert.equal(opciones.soloCache, true);
      return new Map([[10, { local: 1.8, empate: 3.2, visita: 4, fuente: 'en vivo' }],
        [11, { local: 4.8, empate: 3.7, visita: 1.6, fuente: 'previas · Casa & Co' }]]);
    },
    obtenerAlertasVigentes: () => [],
    bot: { onText: (_, callback) => { estado = callback; }, sendMessage: async (...args) => mensajes.push(args) }
  });
  await estado({ chat: { id: 42, type: 'private' }, from: { id: 42 } });
  assert.equal(mensajes.length, 1);
  assert.match(mensajes[0][1], /Odense vs Nordsjaelland/);
  assert.match(mensajes[0][1], /1 - 0/);
  assert.match(mensajes[0][1], /Ferrari: <b>Odense<\/b> \(Local · Nivel 2\/3\)/);
  assert.match(mensajes[0][1], /Cuotas en vivo: 1 1\.8 · X 3\.2 · 2 4 · Ferrari <b>1\.8<\/b>/);
  assert.match(mensajes[0][1], /Ferrari: <b>AC Milan<\/b> \(Visitante · Nivel 1\)/);
  assert.match(mensajes[0][1], /Cuotas previas · Casa &amp; Co: 1 4\.8 · X 3\.7 · 2 1\.6 · Ferrari <b>1\.6<\/b>/);
  assert.equal(mensajes[0][2].reply_markup, undefined);
});

test('/estado refresca fixtures agrupados, usa caché prepartido y una consulta live', async () => {
  const fuente = fs.readFileSync(path.join(__dirname, 'bot.js'), 'utf8');
  const inicio = fuente.indexOf('function escaparHtml(');
  const fin = fuente.indexOf('bot.onText(/^(\\/limpiar|', inicio);
  const llamadas = [], mensajes = [];
  let estado;
  const fixtures = [
    { fixture: { id: 10, status: { short: '2H', elapsed: 61 } }, goals: { home: 1, away: 2 },
      teams: { home: { id: 1 }, away: { id: 2 } }, events: [] },
    { fixture: { id: 11, status: { short: 'NS', elapsed: null } }, goals: { home: null, away: null },
      teams: { home: { id: 3 }, away: { id: 4 } }, events: [] }
  ];
  const oddsLive = [{ fixture: { id: 10 }, status: { stopped: false, blocked: false, finished: false },
    odds: [{ name: 'Fulltime Result', values: [
      { value: 'Home', odd: '1.8', handicap: null, suspended: false },
      { value: 'Draw', odd: '3.2', handicap: null, suspended: false },
      { value: 'Away', odd: '4.0', handicap: null, suspended: false }
    ] }] }];
  const ferraris = {
    10: { fixtureId: 10, partido: 'Local vs Visitante', fecha: new Date(Date.now() - 60 * 60000).toISOString(),
      lado: 'LOCAL', nivel: 'NIVEL_2_3', coberturaAlertas: { disponible: true } },
    11: { fixtureId: 11, partido: 'Futuro vs Rival', fecha: new Date(Date.now() + 60 * 60000).toISOString(),
      lado: 'LOCAL', nivel: 'NIVEL_2_3' }
  };
  const consultarApiFootball = async ruta => {
    llamadas.push(ruta);
    if (ruta === '/odds/live') return { response: oddsLive };
    if (ruta === '/fixtures/statistics?fixture=10') return { response: [
      { team: { id: 1 }, statistics: [
        { type: 'Shots on Goal', value: 5 }, { type: 'Total Shots', value: 10 },
        { type: 'Corner Kicks', value: 4 }, { type: 'Ball Possession', value: '60%' },
        { type: 'Red Cards', value: 0 }
      ] },
      { team: { id: 2 }, statistics: [
        { type: 'Shots on Goal', value: 3 }, { type: 'Total Shots', value: 7 },
        { type: 'Corner Kicks', value: 2 }, { type: 'Ball Possession', value: '40%' },
        { type: 'Red Cards', value: 0 }
      ] }
    ] };
    if (ruta === '/fixtures/events?fixture=10') return { response: [
      { team: { name: 'Local' }, type: 'Goal', detail: 'Normal Goal', player: { name: 'Jugador' },
        time: { elapsed: 61, extra: null } }
    ] };
    return { response: fixtures };
  };
  const consultarDetallesFixture = require('./detallesFixture').crearConsultaDetallesFixture({
    consultar: consultarApiFootball
  });
  vm.runInNewContext(fuente.slice(inicio, fin), {
    ...require('./lotesFixtures'), ...require('./estadoEscalera'), ...require('./cuotasEnVivo'),
    ...require('./coberturaAlertas'),
    MI_CHAT_ID: 42, ferrariActivo, cacheLiveHeader: new Map(), controlCuota: { pausaHasta: 0 },
    vigilanciaEnCurso: false, cargarFerraris: () => ferraris,
    consultarApiFootball, consultarDetallesFixture,
    consultarCuotasBusqueda: async (partidos, opciones) => {
      assert.equal(opciones.soloCache, true);
      assert.equal(partidos.length, 2);
      assert.equal(partidos[0].fixture.status.short, '2H');
      assert.equal(partidos[1].fixture.status.short, 'NS');
      return new Map([
        [10, { local: 9, empate: 9, visita: 9, fuente: 'en vivo · caché' }],
        [11, { local: 4.8, empate: 3.7, visita: 1.6, fuente: 'previas · Casa' }]
      ]);
    },
    textoCuotasBusqueda,
    obtenerAlertasVigentes: () => [],
    bot: { onText: (_, callback) => { estado = callback; }, sendMessage: async (...args) => mensajes.push(args) }
  });
  await estado({ chat: { id: 42, type: 'private' }, from: { id: 42 } });
  assert.deepEqual(llamadas, ['/fixtures?ids=10-11', '/odds/live',
    '/fixtures/statistics?fixture=10', '/fixtures/events?fixture=10']);
  assert.match(mensajes[0][1], /Último dato: <b>61'<\/b> \| Marcador: <b>1 - 2<\/b>/);
  assert.match(mensajes[0][1], /Cuotas en vivo: 1 1\.8 · X 3\.2 · 2 4 · Ferrari <b>1\.8<\/b>/);
  assert.match(mensajes[0][1], /Cuotas previas · Casa: 1 4\.8 · X 3\.7 · 2 1\.6/);
  assert.match(mensajes[0][1], /Estadísticas L\/V: A puerta 5\/3 · Remates 10\/7 · Córners 4\/2 · Posesión 60%\/40% · Rojas 0\/0/);
  assert.match(mensajes[0][1], /Último evento: 61' Goal · Normal Goal · Jugador · Local/);
  assert.match(mensajes[0][1], /Estado: 🟢 Vigilando/);
});

test('/estado explica cuando /odds/live no devuelve cuotas para el fixture', async () => {
  const fuente = fs.readFileSync(path.join(__dirname, 'bot.js'), 'utf8');
  const inicio = fuente.indexOf('function escaparHtml(');
  const fin = fuente.indexOf('bot.onText(/^(\\/limpiar|', inicio);
  const mensajes = [];
  let estado;
  const fixture = { fixture: { id: 21, status: { short: '2H', elapsed: 54 } },
    goals: { home: 0, away: 0 }, teams: { home: { id: 1 }, away: { id: 2 } } };
  const ferrari = { fixtureId: 21, partido: 'America de Cali vs Millonarios',
    fecha: new Date(Date.now() - 54 * 60000).toISOString(), lado: 'LOCAL', nivel: 'NIVEL_1' };
  const consultarApiFootball = async ruta => {
    if (ruta.startsWith('/odds/live?fixture=')) return { response: [] };
    if (ruta === '/odds/live') return { response: [] };
    if (ruta === '/fixtures/statistics?fixture=21') return { response: [
      { team: { id: 1 }, statistics: [{ type: 'Shots on Goal', value: 2 }] },
      { team: { id: 2 }, statistics: [{ type: 'Shots on Goal', value: 1 }] }
    ] };
    if (ruta === '/fixtures/events?fixture=21') return { response: [] };
    return { response: [fixture] };
  };
  const contexto = {
    ...require('./lotesFixtures'), ...require('./estadoEscalera'), ...require('./cuotasEnVivo'),
    ...require('./coberturaAlertas'),
    MI_CHAT_ID: 42, ferrariActivo, cacheLiveHeader: new Map(), controlCuota: { pausaHasta: 0 },
    vigilanciaEnCurso: false, cargarFerraris: () => ({ 21: ferrari }),
    consultarApiFootball,
    consultarDetallesFixture: require('./detallesFixture').crearConsultaDetallesFixture({ consultar: consultarApiFootball }),
    consultarCuotasBusqueda: async () => new Map(),
    textoCuotasBusqueda,
    obtenerAlertasVigentes: () => [],
    bot: { onText: (_, callback) => { estado = callback; }, sendMessage: async (...args) => mensajes.push(args) }
  };
  vm.runInNewContext(fuente.slice(inicio, fin), contexto);
  await estado({ chat: { id: 42, type: 'private' }, from: { id: 42 } });

  assert.match(mensajes[0][1], /API-Football no devolvió cuotas globales ni por fixture/);
  assert.match(mensajes[0][1], /Estado: ⏸ Sin cuota 1X2 en vivo; alertas en pausa/);
});

test('/estado usa MagicMarkets en vivo cuando no hay Polymarket y evita llamar a /odds/live', async () => {
  const fuente = fs.readFileSync(path.join(__dirname, 'bot.js'), 'utf8');
  const inicio = fuente.indexOf('function escaparHtml(');
  const fin = fuente.indexOf('bot.onText(/^(\\/limpiar|', inicio);
  const llamadas = [];
  const mensajes = [];
  let estado;
  const fixture = { fixture: { id: 31, status: { short: '2H', elapsed: 62 } },
    goals: { home: 1, away: 1 }, teams: { home: { id: 1 }, away: { id: 2 } } };
  const ferrari = { fixtureId: 31, partido: 'Radnicki 1923 vs FK Partizan', magicEventId: 'mm-31',
    fecha: new Date(Date.now() - 62 * 60000).toISOString(), lado: 'VISITA', nivel: 'NIVEL_2_3' };
  const consultarApiFootball = async ruta => {
    llamadas.push(ruta);
    if (ruta === '/fixtures/statistics?fixture=31') return { response: [
      { team: { id: 1 }, statistics: [{ type: 'Shots on Goal', value: 2 }] },
      { team: { id: 2 }, statistics: [{ type: 'Shots on Goal', value: 5 }] }
    ] };
    if (ruta === '/fixtures/events?fixture=31') return { response: [] };
    return { response: [fixture] };
  };
  const contexto = {
    ...require('./lotesFixtures'), ...require('./estadoEscalera'), ...require('./cuotasEnVivo'),
    ...require('./coberturaAlertas'),
    MI_CHAT_ID: 42, ferrariActivo, cacheLiveHeader: new Map(), controlCuota: { pausaHasta: 0 },
    vigilanciaEnCurso: false, cargarFerraris: () => ({ 31: ferrari }),
    consultarApiFootball,
    consultarDetallesFixture: require('./detallesFixture').crearConsultaDetallesFixture({ consultar: consultarApiFootball }),
    consultarCuotasBusqueda: async () => new Map(),
    leerCuotasMagic1X2: async (f, opts) => {
      assert.equal(f.fixtureId, 31);
      assert.equal(opts.exigirEnVivo, true);
      return { local: 3.4, empate: 3.1, visita: 2.25, enVivo: true, fuente: 'en vivo · MagicMarkets' };
    },
    textoCuotasBusqueda,
    obtenerAlertasVigentes: () => [],
    bot: { onText: (_, callback) => { estado = callback; }, sendMessage: async (...args) => mensajes.push(args) }
  };
  vm.runInNewContext(fuente.slice(inicio, fin), contexto);
  await estado({ chat: { id: 42, type: 'private' }, from: { id: 42 } });

  assert.deepEqual(llamadas, ['/fixtures?id=31', '/fixtures/statistics?fixture=31', '/fixtures/events?fixture=31']);
  assert.match(mensajes[0][1], /Cuotas en vivo · MagicMarkets: 1 3\.4 · X 3\.1 · 2 2\.25 · Ferrari <b>2\.25<\/b>/);
  assert.match(mensajes[0][1], /Estado: 🟢 Vigilando/);
});

test('/estado pagina en múltiples mensajes HTML <= 3900 caracteres cuando hay muchos Ferraris', async () => {
  const fuente = fs.readFileSync(path.join(__dirname, 'bot.js'), 'utf8');
  const inicio = fuente.indexOf('function escaparHtml(');
  const fin = fuente.indexOf('bot.onText(/^(\\/limpiar|', inicio);
  const mensajes = [];
  let estado;
  const ferraris = {};
  for (let i = 1; i <= 12; i++) {
    ferraris[i] = {
      fixtureId: i,
      partido: `Equipo Local Largo ${i} vs Equipo Visitante Largo ${i}`,
      lado: 'LOCAL',
      nivel: 'NIVEL_2_3',
      ultimoEstado: { minuto: 65, estado: '2H', golesL: 1, golesV: 1 },
      coberturaAlertas: { disponible: true }
    };
  }

  vm.runInNewContext(fuente.slice(inicio, fin), {
    MI_CHAT_ID: 42, ferrariActivo, cacheLiveHeader: new Map(), controlCuota: { pausaHasta: 0 }, vigilanciaEnCurso: true,
    cargarFerraris: () => ferraris,
    textoCuotasBusqueda,
    consultarCuotasBusqueda: async partidos => new Map(partidos.map(p => [
      p.fixture.id,
      { local: 2.3, empate: 3.1, visita: 3.4, fuente: 'en vivo · Polymarket WS' }
    ])),
    obtenerAlertasVigentes: () => ['⏳ Escenario 1 A (Gana Ferrari Empate)', '⏳ Escenario 2 A (Remontada Ferrari)'],
    bot: { onText: (_, callback) => { estado = callback; }, sendMessage: async (...args) => mensajes.push(args) }
  });

  await estado({ chat: { id: 42, type: 'private' }, from: { id: 42 } });

  assert.ok(mensajes.length >= 2, `Se esperaban múltiples mensajes, llegaron ${mensajes.length}`);
  const textoCompleto = mensajes.map(m => m[1]).join('\n');
  for (let i = 1; i <= 12; i++) {
    assert.match(textoCompleto, new RegExp(`Equipo Local Largo ${i} vs Equipo Visitante Largo ${i}`));
  }
  for (const [, cuerpo, opts] of mensajes) {
    assert.ok(cuerpo.length <= 3900, `Mensaje excede 3900 chars: ${cuerpo.length}`);
    assert.equal(opts.parse_mode, 'HTML');
    const aperturas = (cuerpo.match(/<b>/g) || []).length;
    const cierres = (cuerpo.match(/<\/b>/g) || []).length;
    assert.equal(aperturas, cierres);
  }
});

test('/estado reutiliza statistics y events embebidos de /fixtures?ids=... sin llamadas extra por partido', async () => {
  const fuente = fs.readFileSync(path.join(__dirname, 'bot.js'), 'utf8');
  const inicio = fuente.indexOf('function escaparHtml(');
  const fin = fuente.indexOf('bot.onText(/^(\\/limpiar|', inicio);
  const llamadas = [];
  const mensajes = [];
  let estado;
  const stats = (id, aPuerta, remates) => ({
    team: { id },
    statistics: [
      { type: 'Shots on Goal', value: aPuerta },
      { type: 'Total Shots', value: remates },
      { type: 'Corner Kicks', value: 3 },
      { type: 'Ball Possession', value: '55%' },
      { type: 'Red Cards', value: 0 }
    ]
  });
  const fixtures = [
    {
      fixture: { id: 41, status: { short: '1H', elapsed: 23 } },
      goals: { home: 0, away: 1 },
      teams: { home: { id: 1, name: 'Getafe' }, away: { id: 2, name: 'Inter Escaldes' } },
      statistics: [stats(1, 2, 6), stats(2, 1, 1)],
      events: [{ team: { name: 'Inter Escaldes' }, type: 'Goal', detail: 'Normal Goal', player: { name: 'A' }, time: { elapsed: 18 } }]
    },
    {
      fixture: { id: 42, status: { short: '1H', elapsed: 24 } },
      goals: { home: 1, away: 0 },
      teams: { home: { id: 3, name: 'Lincoln' }, away: { id: 4, name: 'Midtjylland' } },
      statistics: [stats(3, 1, 2), stats(4, 3, 4)],
      events: [{ team: { name: 'Lincoln' }, type: 'Goal', detail: 'Normal Goal', player: { name: 'B' }, time: { elapsed: 20 } }]
    }
  ];
  const ferraris = {
    41: { fixtureId: 41, partido: 'Getafe vs Inter Escaldes', lado: 'LOCAL', nivel: 'NIVEL_2_3',
      fecha: new Date(Date.now() - 23 * 60000).toISOString(), polymarket: { tokens: { h: 'h1', d: 'd1', a: 'a1' } } },
    42: { fixtureId: 42, partido: 'Lincoln vs Midtjylland', lado: 'VISITA', nivel: 'NIVEL_2_3',
      fecha: new Date(Date.now() - 24 * 60000).toISOString(), magicEventId: 'mm-42' }
  };
  const consultarApiFootball = async ruta => {
    llamadas.push(ruta);
    if (ruta === '/fixtures?ids=41-42') return { response: fixtures };
    throw new Error(`No debería llamar a ${ruta}`);
  };
  const contexto = {
    ...require('./lotesFixtures'), ...require('./estadoEscalera'), ...require('./cuotasEnVivo'),
    ...require('./coberturaAlertas'),
    MI_CHAT_ID: 42, ferrariActivo, cacheLiveHeader: new Map(), controlCuota: { pausaHasta: 0 },
    vigilanciaEnCurso: false, cargarFerraris: () => ferraris,
    consultarApiFootball,
    consultarDetallesFixture: require('./detallesFixture').crearConsultaDetallesFixture({ consultar: consultarApiFootball }),
    consultarCuotasBusqueda: async () => new Map(),
    leerCuotasPolymarket1X2: f => f.fixtureId === 41 ? { local: 1.52, empate: 4.55, visita: 6.94, fuente: 'en vivo · Polymarket WS' } : null,
    leerCuotasMagic1X2: async f => f.fixtureId === 42 ? { local: 14, empate: 6, visita: 1.15, enVivo: true, fuente: 'en vivo · MagicMarkets' } : null,
    textoCuotasBusqueda,
    obtenerAlertasVigentes: () => [],
    bot: { onText: (_, callback) => { estado = callback; }, sendMessage: async (...args) => mensajes.push(args) }
  };

  vm.runInNewContext(fuente.slice(inicio, fin), contexto);
  await estado({ chat: { id: 42, type: 'private' }, from: { id: 42 } });

  assert.deepEqual(llamadas, ['/fixtures?ids=41-42']);
  assert.match(mensajes[0][1], /Estadísticas L\/V: A puerta 2\/1 · Remates 6\/1/);
  assert.match(mensajes[0][1], /Último evento: 18' Goal · Normal Goal · A · Inter Escaldes/);
  assert.match(mensajes[0][1], /Estadísticas L\/V: A puerta 1\/3 · Remates 2\/4/);
  assert.match(mensajes[0][1], /Último evento: 20' Goal · Normal Goal · B · Lincoln/);
});