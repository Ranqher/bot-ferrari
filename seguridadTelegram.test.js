const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('.gitignore excluye credenciales, dependencias y bases de datos locales', () => {
  const gitignore = fs.readFileSync(path.join(__dirname, '.gitignore'), 'utf8');
  for (const patron of ['.env', 'node_modules/', 'ferraris.json', 'vinculosMagic.json', 'configAlertas.json', 'logs/']) {
    assert.ok(gitignore.split(/\r?\n/).includes(patron), `Falta ${patron} en .gitignore`);
  }
});

test('todos los comandos, mensajes y callbacks de Telegram ignoran chats y usuarios no autorizados', async () => {
  const fuente = fs.readFileSync(path.join(__dirname, 'bot.js'), 'utf8');
  const mensajes = [];
  const consultasApi = [];
  const rutasTexto = [];
  const eventos = new Map();

  const extraer = (inicio, fin) => {
    const i = fuente.indexOf(inicio);
    assert.ok(i >= 0, `No se encontró inicio: ${inicio}`);
    const j = fuente.indexOf(fin, i);
    assert.ok(j > i, `No se encontró fin: ${fin}`);
    return fuente.slice(i, j);
  };

  const bloqueComandos = [
    extraer('let esperandoBusqueda = false;', 'const consultarPartidosDia ='),
    extraer('bot.on(\'callback_query\',', 'function obtenerAlertasVigentes('),
    extraer('bot.onText(/^(\\/alertas|', 'function extraerStat('),
    extraer('bot.onText(/^(\\/escalera|', 'const servidor = http.createServer')
  ].join('\n');

  const contexto = vm.createContext({
    MI_CHAT_ID: 42,
    ESCENARIOS: [],
    controlCuota: { pausaHasta: 0 },
    vigilanciaEnCurso: false,
    cacheLiveHeader: new Map(),
    busquedasTemporales: new Map(),
    cargarFerraris: () => ({}),
    guardarFerraris: () => assert.fail('No debe guardar ferraris para usuario no autorizado'),
    ferrariActivo: () => true,
    consultarPartidosDia: async () => { consultasApi.push('partidosDia'); return []; },
    consultarCuotasBusqueda: async () => new Map(),
    textoCuotasBusqueda: () => '',
    agruparFixtures: () => [],
    consultarLoteFixtures: async () => new Map(),
    consultarCuotasEnVivo: async () => [],
    crearIndiceCuotas1X2EnVivo: () => new Map(),
    leerCuotas1X2EnVivo: () => ({}),
    consultarDetallesFixture: async () => ({ partido: {}, errores: [] }),
    estadisticasParaAlertas: () => null,
    capturarEstadoPartido: () => null,
    obtenerAlertasVigentes: () => [],
    coordinadorTriple: { sincronizarTodos: async () => { consultasApi.push('triple'); return []; } },
    logVigilancia: { leerUltimos: () => [] },
    formatearEvento: () => '',
    configAlertas: { leer: () => ({ modo: 'dinamico', umbral: 0 }), guardar: d => ({ modo: 'dinamico', umbral: 0, ...d }) },
    textoConfigAlertas: () => 'cfg',
    construirTecladoConfig: () => ({ inline_keyboard: [] }),
    alternarOperacionManual: (o, e, s) => ({ operaciones: { ...o, [e]: s }, nuevoEstado: s, revertida: false }),
    actualizarTecladoOperacion: () => [],
    textoPosicionFerrari: () => null,
    tieneOperacionesRegistradas: () => false,
    leerCuotasPolymarket1X2: () => null,
    urlEscalera: () => 'https://ejemplo.test/',
    vinculoTelegram: { manejarBoton: () => { consultasApi.push('VM'); } },
    manejarCallbackEmparejamiento: () => { consultasApi.push('match'); },
    manejarCallbackTriple: () => { consultasApi.push('triple_cb'); },
    bot: {
      onText: (regex, fn) => { rutasTexto.push({ regex, fn }); },
      on: (ev, fn) => { eventos.set(ev, fn); },
      sendMessage: async (chatId, texto, opciones) => { mensajes.push({ chatId, texto, opciones }); },
      editMessageText: async (texto, opciones) => { mensajes.push({ edit: texto, opciones }); },
      answerCallbackQuery: async () => {}
    }
  });

  vm.runInContext(bloqueComandos, contexto);

  const encontrarManejador = texto => rutasTexto.find(r => r.regex.test(texto));
  const comandos = [
    '/start',
    '/buscar chelsea',
    '/misferraris',
    '/triple',
    '/log 10',
    '/modo estricto',
    '/umbral 40',
    '/alertas',
    '/estado',
    '/limpiar',
    '/escalera'
  ];

  // 1. Chat ajeno (id: 999) y usuario ajeno en el mismo chat (from.id: 999)
  for (const cmd of comandos) {
    const ruta = encontrarManejador(cmd);
    assert.ok(ruta, `Falta manejador para ${cmd}`);
    const match = cmd.match(ruta.regex);
    await ruta.fn({ chat: { id: 999, type: 'private' }, from: { id: 999 }, text: cmd }, match);
    await ruta.fn({ chat: { id: 42, type: 'group' }, from: { id: 999 }, text: cmd }, match);
  }

  const onMessage = eventos.get('message');
  await onMessage({ chat: { id: 999, type: 'private' }, from: { id: 999 }, text: '🔍 Buscar' });
  await onMessage({ chat: { id: 42, type: 'group' }, from: { id: 999 }, text: '🔍 Buscar' });
  assert.equal(vm.runInContext('esperandoBusqueda', contexto), false);

  const onCallback = eventos.get('callback_query');
  await onCallback({ id: '1', data: 'LIMPIAR_SI', message: { chat: { id: 999 }, message_id: 1 }, from: { id: 999 } });
  await onCallback({ id: '2', data: 'LIMPIAR_SI', message: { chat: { id: 42 }, message_id: 1 }, from: { id: 999 } });
  await onCallback({ id: '3', data: 'CFG_MODO_estricto', message: { chat: { id: 999 }, message_id: 1 }, from: { id: 999 } });
  await onCallback({ id: '4', data: 'SIL_10_1A', message: { chat: { id: 42 }, message_id: 1 }, from: { id: 999 } });
  await onCallback({ id: '5', data: 'OP_10_1A_ABIERTA', message: { chat: { id: 999 }, message_id: 1 }, from: { id: 999 } });
  await onCallback({ id: '6', data: 'CLR_OPS_10', message: { chat: { id: 42 }, message_id: 1 }, from: { id: 999 } });

  assert.equal(mensajes.length, 0);
  assert.equal(consultasApi.length, 0);

  // 2. Chat y usuario autorizados (id: 42) sí obtienen respuesta
  const start = encontrarManejador('/start');
  await start.fn({ chat: { id: 42, type: 'private' }, from: { id: 42 }, text: '/start' }, '/start'.match(start.regex));
  const escalera = encontrarManejador('/escalera');
  await escalera.fn({ chat: { id: 42, type: 'private' }, from: { id: 42 }, text: '/escalera' }, '/escalera'.match(escalera.regex));
  assert.equal(mensajes.length, 2);
  assert.equal(mensajes[0].chatId, 42);
  assert.equal(mensajes[1].chatId, 42);
});
