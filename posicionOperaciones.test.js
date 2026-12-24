const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {
  calcularPosicionDesdeOrdenes,
  evaluarCondicionOperaciones,
  alternarOperacionManual,
  construirFilaBotonesOperacion,
  actualizarTecladoOperacion,
  tieneOperacionesRegistradas,
  textoPosicionFerrari
} = require('./posicionOperaciones');
const { ESCENARIOS, evaluarEscenariosDinamico, evaluarPartido } = require('./motorReglas');
const { calcularHedge } = require('./simuladorEscalera');
const { ferrariActivo } = require('./cierreFerraris');
const { formatearEvento } = require('./logVigilancia');

test('calcularPosicionDesdeOrdenes detecta a favor, en contra, hedge cerrado y sin posición', () => {
  assert.equal(calcularPosicionDesdeOrdenes([], 'LOCAL').estado, 'SIN_POSICION');

  const favorLocal = calcularPosicionDesdeOrdenes([{ lado: 'h', tipo: 'for', cuota: 2.5, ejecutado: 10 }], 'LOCAL');
  assert.equal(favorLocal.estado, 'FAVOR_FERRARI');
  assert.equal(favorLocal.aFavorFerrari, true);
  assert.equal(favorLocal.operoFavor, true);
  assert.equal(favorLocal.operoContra, false);

  const layContraLocal = calcularPosicionDesdeOrdenes([{ lado: 'h', tipo: 'against', cuota: 2.0, ejecutado: 10 }], 'LOCAL');
  assert.equal(layContraLocal.estado, 'CONTRA_FERRARI');
  assert.equal(layContraLocal.enContraFerrari, true);
  assert.equal(layContraLocal.operoContra, true);

  // Con hedge: queda cerrada en 1X2 pero conserva el rastro de que operó a favor
  const hedge = calcularHedge({ gana: 15, pierde: -10 }, 2.0);
  const cerrada = calcularPosicionDesdeOrdenes([
    { lado: 'h', tipo: 'for', cuota: 2.5, ejecutado: 10 },
    { lado: 'h', tipo: hedge.tipo, cuota: 2.0, ejecutado: hedge.monto }
  ], 'LOCAL');
  assert.equal(cerrada.estado, 'CERRADA');
  assert.equal(cerrada.cerrada, true);
  assert.equal(cerrada.aFavorFerrari, false);
  assert.equal(cerrada.operoFavor, true);

  // Cuando el Ferrari es VISITA, BACK al visitante ('a') es a favor y BACK al local ('h') es en contra
  const favorVisita = calcularPosicionDesdeOrdenes([{ lado: 'a', tipo: 'for', cuota: 3.0, ejecutado: 5 }], 'VISITA');
  assert.equal(favorVisita.estado, 'FAVOR_FERRARI');
  assert.equal(favorVisita.aFavorFerrari, true);
});

test('evaluarCondicionOperaciones y motorReglas usan posición simulada y desbloquean 1B', () => {
  const stats = {
    rematesPuertaFerrari: 6, rematesTotalesFerrari: 14, rematesTotalesRival: 5,
    cornersFerrari: 5, posesionFerrari: 65, tarjetasRojasFerrari: 0, xgFerrari: 1.6,
    golesNormalesFerrari: 0, golesPenalFerrari: 0
  };
  const ferrariBase = { fixtureId: 10, partido: 'Real vs Rival', lado: 'LOCAL', nivel: 'NIVEL_1', operaciones: {} };

  // Sin operación previa: 1B no está habilitado y 2A sí
  let evals = evaluarEscenariosDinamico(ferrariBase, 50, 0, 1, { ferrari: 3.5, underdog: 1.5 }, stats);
  assert.match(evals.find(e => e.esc.id === '1B').motivo, /requiere operación previa/);
  assert.equal(evals.find(e => e.esc.id === '2A').motivo, null);

  // Con posición simulada a favor del Ferrari: 1A/2A se bloquean y 1B (cobertura Underdog) se desbloquea solo
  const ferrariConFavor = {
    ...ferrariBase,
    posicionSimulada: calcularPosicionDesdeOrdenes([{ lado: 'h', tipo: 'for', cuota: 2.5, ejecutado: 10 }], 'LOCAL')
  };
  evals = evaluarEscenariosDinamico(ferrariConFavor, 50, 0, 1, { ferrari: 3.5, underdog: 1.5 }, stats);
  assert.match(evals.find(e => e.esc.id === '2A').motivo, /simulada a favor/);
  assert.equal(evals.find(e => e.esc.id === '1B').motivo, null);
  assert.equal(evaluarPartido(ferrariConFavor, 50, 0, 1, { ferrari: 3.5, underdog: 1.5 }, stats).some(e => e.id === '1B'), true);

  // Con cobertura en contra ya abierta: 1B y 2B también se bloquean
  const ferrariConContra = {
    ...ferrariBase,
    posicionSimulada: calcularPosicionDesdeOrdenes([
      { lado: 'h', tipo: 'for', cuota: 2.5, ejecutado: 10 },
      { lado: 'a', tipo: 'for', cuota: 1.5, ejecutado: 20 }
    ], 'LOCAL')
  };
  const esc1B = ESCENARIOS.find(e => e.id === '1B');
  const esc2B = ESCENARIOS.find(e => e.id === '2B');
  assert.equal(evaluarCondicionOperaciones(esc1B, ferrariConContra).ok, false);
  assert.equal(evaluarCondicionOperaciones(esc2B, ferrariConContra).ok, false);

  // Si se reinicia la simulación (SIN_POSICION), vuelve al estado limpio
  const reiniciado = { ...ferrariBase, posicionSimulada: calcularPosicionDesdeOrdenes([], 'LOCAL') };
  assert.equal(evaluarCondicionOperaciones(esc1B, reiniciado).ok, false);
  assert.equal(evaluarCondicionOperaciones(ESCENARIOS.find(e => e.id === '2A'), reiniciado).ok, true);
  assert.equal(tieneOperacionesRegistradas(reiniciado), false);
});

test('alternarOperacionManual y actualizarTecladoOperacion permiten marcar, cambiar y deshacer', () => {
  let estado = alternarOperacionManual({}, '1A', 'ABIERTA');
  assert.deepEqual(estado, { operaciones: { '1A': 'ABIERTA' }, nuevoEstado: 'ABIERTA', revertida: false });

  estado = alternarOperacionManual(estado.operaciones, '1A', 'CERRADA');
  assert.deepEqual(estado, { operaciones: { '1A': 'CERRADA' }, nuevoEstado: 'CERRADA', revertida: false });

  estado = alternarOperacionManual(estado.operaciones, '1A', 'CERRADA');
  assert.deepEqual(estado, { operaciones: {}, nuevoEstado: null, revertida: true });

  const tecladoInicial = [
    [{ text: '📊 Abrir Escalera', web_app: { url: 'https://a.test' } }],
    construirFilaBotonesOperacion(10, '1A', null),
    [{ text: '🔇 Silenciar 1A', callback_data: 'SIL_10_1A' }]
  ];
  const actualizado = actualizarTecladoOperacion(tecladoInicial, 10, '1A', 'ABIERTA');
  assert.equal(actualizado.length, 3);
  assert.match(actualizado[1][0].text, /ABIERTA \(deshacer\)/);
  assert.equal(actualizado[2][0].callback_data, 'SIL_10_1A');

  const texto = textoPosicionFerrari({
    operaciones: { '1A': 'ABIERTA' },
    posicionSimulada: calcularPosicionDesdeOrdenes([{ lado: 'h', tipo: 'for', cuota: 2.5, ejecutado: 10 }], 'LOCAL')
  });
  assert.match(texto, /Simulada A FAVOR Ferrari/);
  assert.match(texto, /Manual: 1A=ABIERTA/);
  assert.match(formatearEvento({ ts: '2026-12-09T10:00:00Z', tipo: 'POSICION_SIM', partido: 'A vs B', estado: 'FAVOR_FERRARI', resumen: 'test' }), /FAVOR_FERRARI/);
});

test('bot.js integra callback reversible OP_/CLR_OPS_ y endpoint /api/simulacion/posicion', async () => {
  const fuente = fs.readFileSync(path.join(__dirname, 'bot.js'), 'utf8');
  const cbSlice = fuente.slice(fuente.indexOf("bot.on('callback_query',"), fuente.indexOf('function obtenerAlertasVigentes('));
  const simSlice = fuente.slice(fuente.indexOf("app.get('/api/simulacion/posicion'"), fuente.indexOf('bot.onText(/^(\\/escalera|'));

  const guardados = {
    10: { fixtureId: 10, magicEventId: 'ev-10', partido: 'Real vs Rival', lado: 'LOCAL', nivel: 'NIVEL_1', operaciones: {} }
  };
  let onCallback;
  let simHandler;
  const respuestasCb = [];
  const markups = [];
  const edits = [];

  const ctx = vm.createContext({
    MI_CHAT_ID: 42,
    ferrariActivo,
    alternarOperacionManual,
    actualizarTecladoOperacion,
    construirFilaBotonesOperacion,
    calcularPosicionDesdeOrdenes,
    tieneOperacionesRegistradas,
    textoPosicionFerrari,
    cacheEventosMagic: { lista: null },
    resolverFerrariEscalera: () => null,
    cargarFerraris: () => structuredClone(guardados),
    guardarFerraris: d => { Object.assign(guardados, structuredClone(d)); },
    textoTarjetaAlertasFerrari: f => `CFG ${f.partido}`,
    construirTecladoAlertas: () => ({ inline_keyboard: [[{ text: 'Quitar', callback_data: 'DEL_10' }]] }),
    logVigilancia: { registrar() {} },
    manejarCallbackEmparejamiento() {},
    manejarCallbackTriple() {},
    configAlertas: { leer: () => ({ modo: 'dinamico', umbral: 0 }), guardar: d => d },
    textoConfigAlertas: () => 'cfg',
    construirTecladoConfig: () => ({ inline_keyboard: [] }),
    bot: {
      on: (ev, fn) => { if (ev === 'callback_query') onCallback = fn; },
      onText() {},
      answerCallbackQuery: async (_, opt) => { respuestasCb.push(opt.text); },
      editMessageReplyMarkup: async (rm, opts) => { markups.push({ rm, opts }); },
      editMessageText: async (txt, opts) => { edits.push({ txt, opts }); },
      sendMessage: async () => {}
    },
    app: { get: (_, fn) => { simHandler = fn; } }
  });

  vm.runInContext(cbSlice + '\n' + simSlice, ctx);

  // 1. Marcar ABIERTA y luego deshacer al pulsar el mismo botón
  const mensajeAlerta = {
    chat: { id: 42 },
    message_id: 77,
    reply_markup: { inline_keyboard: [construirFilaBotonesOperacion(10, '1A', null)] }
  };
  await onCallback({ id: 'a', data: 'OP_10_1A_ABIERTA', message: mensajeAlerta, from: { id: 42 } });
  assert.equal(guardados[10].operaciones['1A'], 'ABIERTA');
  assert.match(markups.at(-1).rm.inline_keyboard[0][0].text, /ABIERTA \(deshacer\)/);

  mensajeAlerta.reply_markup = markups.at(-1).rm;
  await onCallback({ id: 'b', data: 'OP_10_1A_ABIERTA', message: mensajeAlerta, from: { id: 42 } });
  assert.equal(guardados[10].operaciones['1A'], undefined);
  assert.match(respuestasCb.at(-1), /desmarcada/);

  // 2. Endpoint GET /api/simulacion/posicion actualiza posición simulada
  let jsonResp;
  const resMock = { status: () => resMock, json: d => { jsonResp = d; } };
  await simHandler({
    query: {
      eventId: 'ev-10',
      ordenes: JSON.stringify([{ lado: 'h', tipo: 'for', cuota: 2.4, ejecutado: 10 }])
    }
  }, resMock);
  assert.equal(jsonResp.ok, true);
  assert.equal(guardados[10].posicionSimulada.estado, 'FAVOR_FERRARI');

  // 3. CLR_OPS_10 limpia manual + simulada y registra simResetTs
  await onCallback({
    id: 'c',
    data: 'CLR_OPS_10',
    message: { chat: { id: 42 }, message_id: 88, reply_markup: { inline_keyboard: [] } },
    from: { id: 42 }
  });
  assert.equal(guardados[10].posicionSimulada, undefined);
  assert.equal(typeof guardados[10].simResetTs, 'number');
  assert.equal(edits.at(-1).opts.message_id, 88);
});
