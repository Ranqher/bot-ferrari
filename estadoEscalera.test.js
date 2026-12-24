const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { capturarEstadoPartido, cerrarVigilanciaPorRoja, resolverFerrariEscalera, recuperarEstadoEscalera } = require('./estadoEscalera');

const evento = { event_id: 'miami', event_type: 'normal', home: 'Columbus Crew', away: 'Inter Miami', start_time: '2026-11-28T01:00:00Z' };
const ferrari = { fixtureId: 10, magicEventId: 'miami', partido: 'Columbus Crew vs Inter Miami', fecha: evento.start_time };

test('la Escalera reutiliza datos solo cuando el mercado corresponde a un único Ferrari', () => {
  assert.equal(resolverFerrariEscalera(evento, [ferrari]), ferrari);
  assert.equal(resolverFerrariEscalera(evento, [ferrari], '10'), ferrari);
  assert.equal(resolverFerrariEscalera(evento, [ferrari], '11'), null);
  assert.equal(resolverFerrariEscalera({ ...evento, away: 'Inter FA' }, [ferrari], '10'), null);
  assert.equal(resolverFerrariEscalera(evento, [ferrari, { ...ferrari, fixtureId: 11 }]), null);
  const sinVinculo = { ...ferrari, magicEventId: null };
  assert.equal(resolverFerrariEscalera(evento, [sinVinculo], '10', [evento]), sinVinculo);
  assert.equal(resolverFerrariEscalera(evento, [sinVinculo], '10', [evento, { ...evento, event_id: 'otro' }]), null);
});

test('el libro solo consulta Magic y funciona con o sin marcador guardado', async () => {
  const fuente = fs.readFileSync(path.join(__dirname, 'bot.js'), 'utf8');
  const ruta = fuente.slice(fuente.indexOf("app.get('/api/libro'"), fuente.indexOf("app.post('/api/orden'"));
  const consultas = [];
  const figura = Object.freeze({ ...ferrari, magicEventId: null,
    ultimoEstado: Object.freeze({ golesL: 2, golesV: 1, minuto: 52, actualizadoEn: Date.now() }) });
  let manejar;
  vm.runInNewContext(ruta, {
    app: { get: (_, callback) => { manejar = callback; } },
    obtenerTodosEventosMagic: async () => [evento], cargarFerraris: () => ({ 10: figura }),
    resolverFerrariEscalera, recuperarEstadoEscalera, cacheLiveHeader: new Map(), controlCuota: { pausaHasta: 0 },
    MAGIC_HOST: 'magic.test', MAGIC_API_KEY: 'simulada',
    consultarApiFootball: async () => { assert.fail('El libro no puede consultar API-Football'); },
    guardarFerraris: () => assert.fail('El libro no puede modificar las alertas'),
    fetch: async url => {
      consultas.push(url);
      return { ok: true, json: async () => ({ data: [{ market_type: 'wdw', in_running: true }] }) };
    }
  });
  async function leerLibro(fixtureId) {
    let respuesta;
    const res = { json: datos => { respuesta = datos; }, status: codigo => assert.fail(`HTTP ${codigo}`) };
    await manejar({ query: { eventId: evento.event_id, lado: 'h', fixtureId } }, res);
    return respuesta;
  }
  const conEstado = await leerLibro('10');
  assert.equal(conEstado.liveInfo.hayDatos, true);
  assert.equal(conEstado.liveInfo.golesL, 2);
  const sinEstado = await leerLibro('11');
  assert.equal(sinEstado.liveInfo.hayDatos, false);
  assert.equal(sinEstado.liveInfo.minuto, 'LIVE');
  assert.ok(sinEstado.filas.length > 0);
  assert.deepEqual(consultas, Array(2).fill('https://magic.test/v2/offers/?sport=fb&event_id=miami'));
});

test('/api/libro en modo REAL consulta balance y órdenes reales sin afectar al modo SIM', async () => {
  const fuente = fs.readFileSync(path.join(__dirname, 'bot.js'), 'utf8');
  const ruta = fuente.slice(fuente.indexOf("app.get('/api/libro'"), fuente.indexOf("app.post('/api/orden'"));
  const consultas = [];
  let manejar;
  vm.runInNewContext(ruta, {
    app: { get: (_, callback) => { manejar = callback; } },
    obtenerTodosEventosMagic: async () => [evento], cargarFerraris: () => ({ 10: ferrari }),
    resolverFerrariEscalera, recuperarEstadoEscalera, cacheLiveHeader: new Map(), controlCuota: { pausaHasta: 0 },
    MAGIC_HOST: 'magic.test', MAGIC_API_KEY: 'simulada',
    fetch: async url => {
      consultas.push(url);
      if (url.includes('/v2/balance/')) {
        return { ok: true, json: async () => ({ data: { balance: ['USDT', 15] } }) };
      }
      if (url.includes('/v2/orders/')) {
        return {
          ok: true,
          json: async () => ({
            data: [
              { order_id: 'o1', bet_type: 'for,h', price: 2.5, matched_stake: ['USDT', 5], unmatched_stake: ['USDT', 0] },
              { order_id: 'o2', bet_type: 'against,h', price: 1.8, matched_stake: ['USDT', 0], unmatched_stake: ['USDT', 2], status: 'open' }
            ]
          })
        };
      }
      return { ok: true, json: async () => ({ data: [{ market_type: 'wdw', in_running: true }] }) };
    }
  });

  let respuesta;
  const res = { json: datos => { respuesta = datos; }, status: codigo => assert.fail(`HTTP ${codigo}`) };
  await manejar({ query: { eventId: evento.event_id, lado: 'h', fixtureId: '10', modo: 'REAL' } }, res);

  assert.equal(respuesta.balance, '15.00');
  assert.deepEqual(structuredClone(respuesta.matched), [{ id: 'o1', lado: 'h', tipo: 'for', cuota: 2.5, ejecutado: 5 }]);
  assert.deepEqual(structuredClone(respuesta.unmatched), [{ id: 'o2', lado: 'h', tipo: 'against', cuota: 1.8, pendiente: 2 }]);
  assert.equal(consultas.length, 3);
});

test('guarda goles y tarjetas por equipo y conserva el minuto de descuento', () => {
  const ev = (id, type, detail, elapsed, extra) => ({ team: { id }, type, detail, time: { elapsed, extra } });
  const partido = {
    fixture: { status: { short: 'HT', elapsed: 45 } }, goals: { home: 1, away: 0 },
    teams: { home: { id: 1 }, away: { id: 2 } },
    events: [ev(2, 'Card', 'Red Card', 45, 2), ev(1, 'Goal', 'Missed Penalty', 24),
      ev(1, 'Goal', 'Normal Goal', 12), ev(1, 'Card', 'Yellow Card', 20)]
  };
  const dato = capturarEstadoPartido(partido, 1000);
  assert.equal(dato.golesV, 0);
  assert.equal(dato.estado, 'HT');
  assert.equal(dato.amarillasL, 1);
  assert.equal(dato.rojasV, 1);
  assert.deepEqual(dato.eventos, [
    { lado: 'h', tipo: 'gol', minuto: 12, extra: 0 },
    { lado: 'h', tipo: 'amarilla', minuto: 20, extra: 0 },
    { lado: 'a', tipo: 'roja', minuto: 45, extra: 2 }
  ]);
  assert.equal(capturarEstadoPartido({ ...partido, events: undefined }).eventosDisponibles, false);
  assert.equal(capturarEstadoPartido({ goals: { home: null, away: null } }), null);
});

test('muestra el último estado tras reiniciar, al envejecer o al agotar cuota', () => {
  const ultimoEstado = { golesL: 0, golesV: 0, minuto: 45, actualizadoEn: 1000 };
  const guardado = { ...ferrari, ultimoEstado };
  const cache = new Map([[10, { ts: 1000, data: ultimoEstado }]]);
  assert.deepEqual(recuperarEstadoEscalera(guardado, cache, false, 61000), { ...ultimoEstado, edadMs: 60000, referencial: false });
  assert.equal(recuperarEstadoEscalera(guardado, cache, true, 61000).referencial, true);
  assert.deepEqual(recuperarEstadoEscalera(guardado, new Map(), false, 301000), { ...ultimoEstado, edadMs: 300000, referencial: true });
  assert.equal(recuperarEstadoEscalera({ ...guardado, ultimoEstado: { minuto: 40 } }, new Map(), false).edadMs, null);
  assert.equal(recuperarEstadoEscalera(ferrari, new Map(), false), null);
});

test('solo una roja del Ferrari cierra su vigilancia; el vínculo manual queda intacto', () => {
  const figura = { ...ferrari, lado: 'VISITA' };
  assert.equal(cerrarVigilanciaPorRoja(figura, { rojasL: 1, rojasV: 0 }), false);
  assert.equal(cerrarVigilanciaPorRoja(figura, { rojasL: 0, rojasV: 1 }), true);
  assert.equal(figura.cierreVigilancia, 'ROJA_FERRARI');
  assert.equal(figura.finalizado, undefined);
  assert.equal(resolverFerrariEscalera(evento, [figura]), figura);
  assert.equal(recuperarEstadoEscalera({ ...figura, ultimoEstado: { minuto: 62, actualizadoEn: 1000 } }, new Map(), false, 2000).referencial, true);

  const estadisticas = capturarEstadoPartido({ teams: { home: { id: 1 }, away: { id: 2 } }, statistics: [
    { team: { id: 2 }, statistics: [{ type: 'Red Cards', value: '1' }] },
    { team: { id: 1 }, statistics: [{ type: 'Red Cards', value: null }] }
  ] });
  assert.equal(estadisticas.rojasL, 0);
  assert.equal(estadisticas.rojasV, 1);
  assert.deepEqual(estadisticas.eventos, []);
});

test('después de detectar la roja envía alerta de peligro una sola vez y continúa vigilando', async () => {
  const source = fs.readFileSync(path.join(__dirname, 'bot.js'), 'utf8');
  const utilidades = source.slice(source.indexOf('function extraerStat('), source.indexOf('let vigilanciaEnCurso'));
  const vigilar = source.slice(source.indexOf('function tieneEscenariosPendientes('), source.indexOf('const revisarCierres ='));
  const figura = { ...ferrari, lado: 'LOCAL', fecha: new Date(Date.now() - 62 * 60000).toISOString() };
  const consultas = [];
  const errores = [];
  const mensajes = [];
  const { calcularMinutoReal } = require('./minutoReal');
  const { formatearAlertaRoja, formatearAlertaDinamica } = require('./mensajesAlertas');
  const statsValidos = [
    { team: { id: 1 }, statistics: [{ type: 'Shots on Goal', value: 1 }, { type: 'Total Shots', value: 2 }, { type: 'Corner Kicks', value: 1 }, { type: 'Ball Possession', value: '50%' }, { type: 'Red Cards', value: 1 }] },
    { team: { id: 2 }, statistics: [{ type: 'Shots on Goal', value: 1 }, { type: 'Total Shots', value: 2 }, { type: 'Corner Kicks', value: 1 }, { type: 'Ball Possession', value: '50%' }, { type: 'Red Cards', value: 0 }] }
  ];
  const consultarDetallesFixture = async partido => ({ partido: { ...partido, statistics: statsValidos, events: [
    { team: { id: 1 }, type: 'Card', detail: 'Red Card', time: { elapsed: 62 } }
  ] }, errores: [] });
  consultarDetallesFixture.leerCache = () => ({
    statistics: statsValidos, events: [{ team: { id: 1 }, type: 'Card', detail: 'Red Card', time: { elapsed: 62 } }]
  });
  const contexto = vm.createContext({
    ...require('./avisosCuota'),
    ...require('./coberturaAlertas'),
    ...require('./cierreFerraris'),
    ...require('./lotesFixtures'),
    ...require('./cuotasEnVivo'),
    ...require('./motorReglas'),
    calcularMinutoReal,
    formatearAlertaRoja,
    formatearAlertaDinamica,
    configAlertas: { leer: () => ({ modo: 'dinamico', umbral: 0 }) },
    vigilanciaEnCurso: false,
    cargarFerraris: () => ({ 10: structuredClone(figura) }),
    guardarFerraris: datos => { Object.assign(figura, structuredClone(datos[10])); },
    logTestAlertas() {},
    MODO_TEST_ALERTAS: false,
    logVigilancia: { registrar() {} },
    MI_CHAT_ID: 42,
    botonEscalera: () => null,
    bot: { sendMessage: async (_, m) => mensajes.push(m) },
    CuotaDiariaAgotada: require('./avisosCuota').CuotaDiariaAgotada,
    consultarDetallesFixture,
    consultarApiFootball: async ruta => {
      consultas.push(ruta);
      if (ruta === '/odds/live') {
        return { response: [{ fixture: { id: 10 }, status: { stopped: false, blocked: false, finished: false },
          odds: [{ name: 'Fulltime Result', values: [
            { value: 'Home', odd: '2.2', handicap: null, suspended: false }
          ] }] }] };
      }
      return { response: [{ fixture: { id: 10, status: { elapsed: 62, short: '2H' } }, goals: { home: 0, away: 0 },
        teams: { home: { id: 1 }, away: { id: 2 } }, statistics: statsValidos, events: [{ team: { id: 1 }, type: 'Card', detail: 'Red Card', time: { elapsed: 62 } }] }] };
    },
    controlCuota: { pausaHasta: 0 },
    ultimaConsultaLoteStats: 0, INTERVALO_STATS_MS: 0, cacheLiveHeader: new Map(),
    capturarEstadoPartido, cerrarVigilanciaPorRoja, console: { log: (...args) => errores.push(args) }
  });
  await vm.runInContext(`${utilidades}\n${vigilar}; vigilarFerrarisEnVivo()`, contexto);
  await vm.runInContext('vigilarFerrarisEnVivo()', contexto);
  assert.deepEqual(errores, []);
  assert.deepEqual(consultas, ['/fixtures?id=10', '/odds/live', '/fixtures?id=10', '/odds/live']);
  assert.equal(figura.cierreVigilancia, undefined);
  assert.equal(figura.alertaRojaEnviada, true);
  assert.equal(mensajes.filter(m => /PELIGRO · ROJA EN TU FERRARI/.test(m)).length, 1);
  assert.equal(figura.ultimoEstado.eventos[0].tipo, 'roja');
});

test('la línea de tiempo dibuja y limpia los eventos y distingue datos antiguos', () => {
  const html = fs.readFileSync(path.join(__dirname, 'escalera.html'), 'utf8');
  const script = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].at(-1)[1];
  new vm.Script(script);
  const nodo = () => ({ style: {}, hijos: [], replaceChildren() { this.hijos = []; }, append(m) { this.hijos.push(m); }, setAttribute() {} });
  const barra = nodo();
  const locales = nodo();
  const eventos = nodo();
  assert.match(html, /id="sbEventosLocal"[\s\S]+id="sbTimeline"[\s\S]+id="sbEventosVisita"/);
  let etiqueta;
  const pintar = vm.runInNewContext(script.slice(script.indexOf('    function pintarTimeline('), script.indexOf('    function renderPanelApuestas(')) + '; pintarTimeline', {
    document: { getElementById: id => ({ sbTimeline: barra, sbEventosLocal: locales, sbEventosVisita: eventos })[id], createElement: nodo },
    setTxt: (_, texto) => { etiqueta = texto; }
  });
  pintar({ hayDatos: true, eventosDisponibles: true, referencial: true, edadMs: 300000, minuto: 45, visita: 'Inter Miami',
    cierreVigilancia: 'ROJA_FERRARI',
    eventos: [{ lado: 'h', tipo: 'gol', minuto: 22 }, { lado: 'a', tipo: 'roja', minuto: 45, extra: 2 }] });
  assert.equal(barra.style.width, '50%');
  assert.equal(eventos.hijos[0].textContent, '🟥');
  assert.equal(locales.hijos[0].textContent, '⚽');
  assert.match(eventos.hijos[0].title, /45\+2/);
  assert.match(etiqueta, /hace 5 min/);
  assert.match(etiqueta, /Vigilancia cerrada por roja del Ferrari/);
  pintar();
  assert.equal(eventos.hijos.length, 0);
  assert.equal(barra.style.width, '0%');
  assert.equal(etiqueta, 'Sin datos de partido');
});