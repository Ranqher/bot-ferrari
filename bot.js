const TelegramBot = require('node-telegram-bot-api');
const fs = require('fs');
const express = require('express');
const dns = require('node:dns');
const http = require('node:http');
const path = require('path');

dns.setDefaultResultOrder('ipv4first');
const { distance: distanciaLevenshtein } = require('fastest-levenshtein');
const { evaluarPartido, evaluarEscenariosDinamico, decidirEnvio, ESCENARIOS, MINUTO_FIN_VIGILANCIA } = require('./motorReglas');
const { crearLogVigilancia, formatearEvento } = require('./logVigilancia');
const { crearConsultaPartidosDia } = require('./partidosDia');
const { filtrarCatalogo, resolverVinculoEscalera, crearVinculoManual } = require('./vinculoMercados');
const { cargarCatalogoPolymarket } = require('./catalogoPolymarket');
const { crearClienteWsPolymarket } = require('./wsPolymarket');
const { crearCoordinadorVinculacionTriple } = require('./vinculacionTriple');
const { cargarCatalogoMagic } = require('./catalogoMagic');
const { crearVinculoTelegram } = require('./vinculoTelegram');
const { agruparFixtures, consultarLoteFixtures } = require('./lotesFixtures');
const { crearConsultaDetallesFixture } = require('./detallesFixture');
const { estadisticasParaAlertas, puedeConsultarCobertura } = require('./coberturaAlertas');
const { ferrariActivo, partidoTerminado, crearRevisionCierres } = require('./cierreFerraris');
const { capturarEstadoPartido, cerrarVigilanciaPorRoja, resolverFerrariEscalera, recuperarEstadoEscalera } = require('./estadoEscalera');
const { calcularMinutoReal } = require('./minutoReal');
const { crearConfigAlertas, textoConfigAlertas, construirTecladoConfig } = require('./configAlertas');
const { formatearAlertaDinamica, formatearAlertaRoja } = require('./mensajesAlertas');
const {
  calcularPosicionDesdeOrdenes, evaluarCondicionOperaciones, alternarOperacionManual,
  construirFilaBotonesOperacion, actualizarTecladoOperacion, tieneOperacionesRegistradas, textoPosicionFerrari, posicionAbierta
} = require('./posicionOperaciones');
const { CuotaDiariaAgotada, crearControlCuota, leerXg } = require('./avisosCuota');
const {
  leerCuotasEnVivo, leerCuotas1X2EnVivo, crearIndiceCuotas1X2EnVivo, consultarCuotasEnVivo
} = require('./cuotasEnVivo');
const { crearConsultaCuotasBusqueda, textoCuotasBusqueda } = require('./cuotasBusqueda');
const { crearConsultaCuotasMagic } = require('./cuotasMagic');
const { configurarReintentosPolling } = require('./reintentosPolling');
const { configurarTransporteTelegram } = require('./transporteTelegram');
const { detectarCambios, formatearEventoPartido } = require('./eventosPartido');
const { crearSilencioEventos, textoPanelEventos, construirTecladoEventos } = require('./silencioEventos');

const RUTA_ENV = path.join(__dirname, '.env');
if (fs.existsSync(RUTA_ENV)) {
  process.loadEnvFile(RUTA_ENV);
}

const TELEGRAM_TOKEN = process.env.TELEGRAM_TOKEN;
const MI_CHAT_ID = Number(process.env.MI_CHAT_ID);
const API_FOOTBALL_KEY = process.env.API_FOOTBALL_KEY;
const MAGIC_API_KEY = process.env.MAGIC_API_KEY;

if (!TELEGRAM_TOKEN) {
  throw new Error('TELEGRAM_TOKEN no está configurado.');
}
if (!Number.isSafeInteger(MI_CHAT_ID) || MI_CHAT_ID === 0) {
  throw new Error('MI_CHAT_ID no está configurado con un ID entero válido.');
}

const MODO_TEST_ALERTAS = ['1', 'true', 'si', 'sí'].includes(
  String(process.env.ALERTAS_MODO_TEST || '').toLowerCase()
);
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : __dirname;
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch { /* directorio existente */ }
const logVigilancia = crearLogVigilancia({ dir: path.join(DATA_DIR, 'logs') });
function logTestAlertas(mensaje, datos = {}) {
  if (MODO_TEST_ALERTAS) console.log(`[TEST ALERTAS] ${mensaje}`);
  logVigilancia.registrar('INFO', { mensaje, ...datos }, { clave: mensaje });
}
function registrarAvisoRed(origen, mensaje, clave) {
  const texto = String(mensaje || '');
  logVigilancia.registrar('ERROR', { origen, mensaje: texto }, clave ? { clave } : undefined);
  if (/\b(401|404|409)\b|Unauthorized|Conflict/i.test(texto)) {
    console.error(`[${origen}] ${texto}`);
  } else if (MODO_TEST_ALERTAS) {
    console.warn(`[${origen}] ${texto}`);
  }
}

const bot = new TelegramBot(TELEGRAM_TOKEN, {
  polling: {
    autoStart: false,
    interval: 300,
    params: {
      timeout: 30
    }
  }
});
configurarTransporteTelegram(bot, {
  timeoutMs: 10000,
  avisar: msg => registrarAvisoRed('telegram_handler', msg)
});
configurarReintentosPolling(bot, {
  intervaloErrorBase: 1500,
  intervaloMaximo: 3000,
  avisar: msg => registrarAvisoRed('telegram_polling', msg, 'tg_polling')
});
const ARCHIVO_FERRARIS = path.join(DATA_DIR, 'ferraris.json');
const ARCHIVO_VINCULOS_MAGIC_RUTA = path.join(DATA_DIR, 'vinculosMagic.json');
const MAGIC_HOST = ['magicmarkets', 'com'].join('.');
const consultaCuotasMagic = crearConsultaCuotasMagic({ host: MAGIC_HOST, apiKey: MAGIC_API_KEY });

const cacheFechas = new Map();
const cacheLiveHeader = new Map();
let ultimaConsultaLoteStats = 0;
const busquedasTemporales = new Map();
const controlCuota = crearControlCuota();
const configAlertas = crearConfigAlertas({ archivo: path.join(DATA_DIR, 'configAlertas.json') });
const silencioEventos = crearSilencioEventos({ archivo: path.join(DATA_DIR, 'silencioEventos.json') });
const ultimoEstadoVisto = new Map();
const EVENTOS_DESDE_INICIO = ['1', 'true', 'si', 's\u00ed'].includes(String(process.env.EVENTOS_DESDE_INICIO || '').toLowerCase());
const vinculoTelegram = crearVinculoTelegram({ bot, chatAutorizado: MI_CHAT_ID,
  cargarFerraris, guardarFerraris, obtenerEventos: obtenerTodosEventosMagic });
bot.onText(/^\/vincular\s+(\d+)(?:\s+(.+))?$/i, vinculoTelegram.manejarComando);

function cargarFerraris() {
  if (!fs.existsSync(ARCHIVO_FERRARIS)) {
    try { fs.mkdirSync(path.dirname(ARCHIVO_FERRARIS), { recursive: true }); } catch { /* directorio existente */ }
    fs.writeFileSync(ARCHIVO_FERRARIS, '{}');
  }
  return JSON.parse(fs.readFileSync(ARCHIVO_FERRARIS, 'utf8'));
}

function guardarFerraris(data) {
  try { fs.mkdirSync(path.dirname(ARCHIVO_FERRARIS), { recursive: true }); } catch { /* directorio existente */ }
  fs.writeFileSync(ARCHIVO_FERRARIS, JSON.stringify(data, null, 2));
}

async function consultarApiFootball(rutaConParams, { timeout = 10000 } = {}) {
  if (controlCuota.pausaHasta) throw new CuotaDiariaAgotada();
  const inicio = Date.now();
  const host = 'v3.football.api-sports.io';
  const url = ['https', '://', host, rutaConParams].join('');
  const res = await fetch(url, {
    headers: { 'x-apisports-key': API_FOOTBALL_KEY },
    signal: AbortSignal.timeout(timeout)
  });
  const data = res.status === 204 ? { response: [] } : await res.json().catch(() => null);
  controlCuota.registrar(res, data, inicio);
  if (res.status === 429) throw new Error('API-Football respondió HTTP 429 sin confirmar agotamiento diario.');
  if (!res.ok) throw new Error(`API-Football respondió HTTP ${res.status}.`);
  if (!data) throw new Error('API-Football no devolvió una respuesta JSON válida.');
  return data;
}

let esperandoBusqueda = false;

function mensajeAutorizado(msg) {
  return msg?.chat?.id === MI_CHAT_ID && (!msg.from || msg.from.id === MI_CHAT_ID);
}

const tecladoPrincipal = {
  keyboard: [
    [{ text: '🔍 Buscar' }, { text: '📊 Estado' }, { text: '⚙️ Alertas' }, { text: '📣 Eventos' }],
    [{ text: '🚀 Escalera' }, { text: '🏎️ Mis Ferraris' }, { text: '🧹 Limpiar' }]
  ],
  resize_keyboard: true,
  is_persistent: true
};

bot.onText(/\/start/i, (msg) => {
  if (!mensajeAutorizado(msg)) return;
  bot.sendMessage(msg.chat.id, '🏎️ <b>Bot Ferrari + Escalera Pro listo.</b>\nUsa los botones de abajo para operar.', {
    parse_mode: 'HTML',
    reply_markup: tecladoPrincipal
  });
});

bot.on('message', (msg) => {
  if (!mensajeAutorizado(msg)) return;
  const txt = msg.text;
  if (!txt || txt.startsWith('/')) return;

  if (txt === '🔍 Buscar') {
    esperandoBusqueda = true;
    return bot.sendMessage(msg.chat.id, '🔍 Escribe el nombre del equipo (ej: <b>chelsea</b>):', { parse_mode: 'HTML' });
  }

  if (esperandoBusqueda && !['📊 Estado', '⚙️ Alertas', '🚀 Escalera', '🏎️ Mis Ferraris', '🧹 Limpiar'].includes(txt)) {
    esperandoBusqueda = false;
    ejecutarBusqueda(msg.chat.id, txt);
  }
});

bot.onText(/\/buscar (.+)/i, (msg, match) => {
  if (!mensajeAutorizado(msg)) return;
  ejecutarBusqueda(msg.chat.id, match.at(1));
});

const consultarPartidosDia = crearConsultaPartidosDia(consultarApiFootball);
const consultarCuotasBusqueda = crearConsultaCuotasBusqueda((ruta, opciones) => {
  if (vigilanciaEnCurso) throw new Error('API-Football está atendiendo las alertas');
  return consultarApiFootball(ruta, opciones);
}, Date.now, {
  obtenerEventosPolymarket: () => (typeof obtenerTodosEventosPolymarket === 'function' ? obtenerTodosEventosPolymarket() : null),
  obtenerEventosMagic: () => (typeof obtenerTodosEventosMagic === 'function' ? obtenerTodosEventosMagic() : null),
  consultarCuotasMagic1X2: (eventId, opts) => (typeof consultaCuotasMagic !== 'undefined' ? consultaCuotasMagic.consultar1X2(eventId, opts) : null),
  obtenerAliases: () => (typeof cargarVinculosMagic === 'function' ? cargarVinculosMagic()?.team_aliases : {}),
  leerCuotasWs: tokens => (typeof wsPolymarket !== 'undefined' ? wsPolymarket.leerCuotas1X2(tokens) : null),
  avisar: msg => logTestAlertas(msg)
});

function construirSeleccionNivel(fId, { local, visita, liga, cuotas }) {
  return {
    texto: `⚽ Elige el Ferrari y su nivel\n🏆 ${liga}\n\n🏠 Local: ${local}\n✈️ Visitante: ${visita}\n\n${textoCuotasBusqueda(cuotas)}`,
    opciones: {
      reply_markup: { inline_keyboard: [
        [{ text: '🏠 Local · Nivel 1', callback_data: `ASIG_${fId}_LOCAL_NIVEL_1` }],
        [{ text: '🏠 Local · Nivel 2/3', callback_data: `ASIG_${fId}_LOCAL_NIVEL_2_3` }],
        [{ text: '✈️ Visitante · Nivel 1', callback_data: `ASIG_${fId}_VISITA_NIVEL_1` }],
        [{ text: '✈️ Visitante · Nivel 2/3', callback_data: `ASIG_${fId}_VISITA_NIVEL_2_3` }]
      ] }
    }
  };
}

async function ejecutarBusqueda(chatId, terminoRaw) {
  if (chatId !== MI_CHAT_ID) return;
  const termino = terminoRaw.trim().toLowerCase();
  const aviso = await bot.sendMessage(chatId, `🔍 Buscando partidos de "${termino}" para hoy...`).catch(() => null);

  try {
    const partidosDelDia = await consultarPartidosDia();
    const partidos = partidosDelDia.filter(p =>
      p.teams.home.name.toLowerCase().includes(termino) ||
      p.teams.away.name.toLowerCase().includes(termino)
    );

    if (partidos.length === 0) {
      return await bot.sendMessage(chatId, `❌ No encontré partidos hoy con "${termino}".`);
    }

    const recortados = partidos.slice(0, 8);
    const cuotas = await consultarCuotasBusqueda(recortados);
    for (const p of recortados) {
      busquedasTemporales.set(String(p.fixture.id), {
        local: p.teams.home.name,
        visita: p.teams.away.name,
        liga: p.league.name,
        leagueId: p.league?.id ?? null,
        homeTeamId: p.teams?.home?.id ?? null,
        awayTeamId: p.teams?.away?.id ?? null,
        fecha: p.fixture.date,
        cuotas: cuotas.get(p.fixture.id)
      });
    }

    if (recortados.length === 1) {
      const fId = String(recortados[0].fixture.id);
      const { texto, opciones } = construirSeleccionNivel(fId, busquedasTemporales.get(fId));
      return await bot.sendMessage(chatId, texto, opciones);
    }

    const botonesLista = recortados.map(p => [{
      text: `⚽ ${p.teams.home.name} vs ${p.teams.away.name} (${p.league.name})`,
      callback_data: `SEL_${p.fixture.id}`
    }]);

    const detalle = recortados.map(p => `⚽ ${p.teams.home.name} vs ${p.teams.away.name}\n${textoCuotasBusqueda(cuotas.get(p.fixture.id))}`).join('\n\n');
    await bot.sendMessage(chatId, `📋 Encontré ${recortados.length} partidos con "${termino}". Elige uno:\n\n${detalle}`, {
      reply_markup: { inline_keyboard: botonesLista }
    });
  } catch (e) {
    await bot.sendMessage(chatId, '⚠️ Error consultando partidos: ' + e.message);
  } finally {
    if (aviso?.message_id != null) await bot.deleteMessage(chatId, aviso.message_id).catch(() => {});
  }
}

bot.on('callback_query', async (query) => {
  if (query.message?.chat.id !== MI_CHAT_ID || (query.from && query.from.id !== MI_CHAT_ID) || !query.data) return;
  const data = query.data;
  if (data.startsWith('VM_')) return vinculoTelegram.manejarBoton(query);
  if (data === 'EVG_TOGGLE' || data.startsWith('EVS_')) return manejarBotonEventos(query);

  if (data.startsWith('SEL_')) {
    const fId = data.replace('SEL_', '');
    const info = busquedasTemporales.get(fId);
    if (!info) return bot.answerCallbackQuery(query.id, { text: 'Búsqueda expirada.' });

    const { texto, opciones } = construirSeleccionNivel(fId, info);
    return bot.editMessageText(texto, {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      ...opciones
    });
  }
  if (data.startsWith('ASIG_')) {
    const partes = data.split('_');
    const fId = partes.at(1);
    const lado = partes.at(2);
    const nivel = partes.slice(3).join('_');
    const info = busquedasTemporales.get(fId);
    if (!info) return;

    const ferraris = cargarFerraris();
    const anterior = ferraris[fId];
    const partido = `${info.local} vs ${info.visita}`;
    const mismoPartido = anterior?.partido === partido && Date.parse(anterior.fecha) === Date.parse(info.fecha);
    const equipoFerrari = lado === 'LOCAL' ? info.local : info.visita;

    ferraris[fId] = {
      ...(mismoPartido ? anterior : {}),
      fixtureId: Number(fId),
      fecha: info.fecha,
      partido,
      equipoFerrari,
      lado,
      nivel,
      leagueId: info.leagueId ?? anterior?.leagueId ?? null,
      homeTeamId: info.homeTeamId ?? anterior?.homeTeamId ?? null,
      awayTeamId: info.awayTeamId ?? anterior?.awayTeamId ?? null,
      operaciones: mismoPartido ? anterior.operaciones || {} : {},
      alertasEnviadas: mismoPartido ? anterior.alertasEnviadas || {} : {}
    };

    guardarFerraris(ferraris);
    if (typeof programarVinculacionTriple === 'function') programarVinculacionTriple(ferraris[fId]);

    bot.editMessageText(
      `✅ Ferrari Guardado\n\n` +
      `⚽ Partido: ${info.local} vs ${info.visita}\n` +
      `🏎️ Ferrari: ${equipoFerrari} (${lado} - ${nivel.replace(/_/g, ' ')})\n` +
      `📡 Alertas: API-Football\n` +
      `📊 ${textoCuotasBusqueda(info.cuotas)}`,
      { chat_id: MI_CHAT_ID, message_id: query.message.message_id,
        reply_markup: { inline_keyboard: [] } }
    );
  }
    if (data.startsWith('TOG_')) {
    const [, fId, escId] = data.split('_');
    const ferraris = cargarFerraris();
    const f = ferraris[fId];
    if (!f) return bot.answerCallbackQuery(query.id, { text: 'Partido no encontrado' });

    if (!f.alertasActivas) f.alertasActivas = {};
    const actual = f.alertasActivas[escId] !== false;
    f.alertasActivas[escId] = !actual;

    const aplicables = ESCENARIOS.filter(e => e.aplicaA(f));
    const quedaAlguna = aplicables.some(e => f.alertasActivas[e.id] !== false);

    if (!quedaAlguna) {
      delete ferraris[fId];
      guardarFerraris(ferraris);
      if (typeof refrescarSuscripcionesPolymarket === 'function') refrescarSuscripcionesPolymarket();
      bot.answerCallbackQuery(query.id, { text: '🗑️ Todas destildadas: partido quitado' });
      return bot.editMessageText(`🗑️ <b>${f.partido}</b> eliminado (todas las alertas destildadas).`, {
        chat_id: query.message.chat.id,
        message_id: query.message.message_id,
        parse_mode: 'HTML'
      });
    }

    guardarFerraris(ferraris);
    bot.answerCallbackQuery(query.id, { text: `${escId}: ${!actual ? 'Activada' : 'Desactivada'}` });
    bot.editMessageReplyMarkup(construirTecladoAlertas(f), {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id
    });
  }

  if (data.startsWith('DEL_')) {
    const [, fId] = data.split('_');
    const ferraris = cargarFerraris();
    const f = ferraris[fId];
    if (!f) return bot.answerCallbackQuery(query.id, { text: 'Partido ya eliminado' });

    delete ferraris[fId];
    guardarFerraris(ferraris);
    if (typeof refrescarSuscripcionesPolymarket === 'function') refrescarSuscripcionesPolymarket();
    bot.answerCallbackQuery(query.id, { text: '🗑️ Ferrari eliminado' });
    bot.editMessageText(`🗑️ <b>${f.partido}</b> quitado de la lista de vigilancia.`, {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      parse_mode: 'HTML'
    });
  }
  if (data === 'LIMPIAR_SI') {
    guardarFerraris({});
    if (typeof refrescarSuscripcionesPolymarket === 'function') refrescarSuscripcionesPolymarket();
    bot.answerCallbackQuery(query.id, { text: '🧹 Lista vaciada' });
    bot.editMessageText('🧹 <b>Lista de Ferraris vaciada por completo.</b>', {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      parse_mode: 'HTML'
    });
  }

  if (data === 'LIMPIAR_NO') {
    bot.answerCallbackQuery(query.id, { text: 'Cancelado' });
    bot.editMessageText('🛡️ <b>Limpieza cancelada.</b> Tus Ferraris siguen intactos.', {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      parse_mode: 'HTML'
    });
  }


  if (data.startsWith('OP_')) {
    const mOp = data.match(/^OP_(.+)_(0A|0B|1A|1B|2A|2B)_(ABIERTA|CERRADA)$/);
    const partes = data.split('_');
    const fId = mOp ? mOp[1] : partes.at(1);
    const escenarioId = mOp ? mOp[2] : partes.at(2);
    const estadoPedido = mOp ? mOp[3] : partes.at(3);
    const ferraris = cargarFerraris();
    if (ferraris[fId]) {
      const resOp = typeof alternarOperacionManual === 'function'
        ? alternarOperacionManual(ferraris[fId].operaciones, escenarioId, estadoPedido)
        : { operaciones: { ...(ferraris[fId].operaciones || {}), [escenarioId]: estadoPedido }, nuevoEstado: estadoPedido, revertida: false };
      ferraris[fId].operaciones = resOp.operaciones;
      guardarFerraris(ferraris);
      const tecladoActual = query.message?.reply_markup?.inline_keyboard;
      const esTarjetaConfig = Array.isArray(tecladoActual) && tecladoActual.flat().some(b => String(b?.callback_data || '').startsWith('DEL_'));
      if (query.message?.message_id) {
        if (esTarjetaConfig && typeof textoTarjetaAlertasFerrari === 'function' && typeof construirTecladoAlertas === 'function') {
          bot.editMessageText(textoTarjetaAlertasFerrari(ferraris[fId]), {
            chat_id: query.message.chat.id,
            message_id: query.message.message_id,
            parse_mode: 'HTML',
            reply_markup: construirTecladoAlertas(ferraris[fId])
          });
        } else if (typeof bot.editMessageReplyMarkup === 'function' && typeof actualizarTecladoOperacion === 'function') {
          const tecladoNuevo = actualizarTecladoOperacion(tecladoActual, fId, escenarioId, resOp.nuevoEstado);
          Promise.resolve(bot.editMessageReplyMarkup({ inline_keyboard: tecladoNuevo }, {
            chat_id: query.message.chat.id,
            message_id: query.message.message_id
          })).catch(() => {});
        }
      }
      if (typeof logVigilancia !== 'undefined' && typeof logVigilancia.registrar === 'function') {
        logVigilancia.registrar('INFO', {
          mensaje: `${ferraris[fId].partido}: operación ${escenarioId} ${resOp.revertida ? 'desmarcada' : '-> ' + resOp.nuevoEstado}`
        });
      }
      return bot.answerCallbackQuery(query.id, {
        text: resOp.revertida
          ? `↩️ ${escenarioId} desmarcada (sin operación)`
          : `${resOp.nuevoEstado === 'ABIERTA' ? '✅' : '🔒'} ${escenarioId} -> ${resOp.nuevoEstado} (toca otra vez para deshacer)`
      });
    }
  }

  if (data.startsWith('CLR_OPS_')) {
    const fId = data.slice('CLR_OPS_'.length);
    const ferraris = cargarFerraris();
    if (ferraris[fId]) {
      ferraris[fId].operaciones = {};
      delete ferraris[fId].posicionSimulada;
      ferraris[fId].simResetTs = Date.now();
      guardarFerraris(ferraris);
      if (typeof logVigilancia !== 'undefined' && typeof logVigilancia.registrar === 'function') {
        logVigilancia.registrar('POSICION_SIM', {
          fixtureId: ferraris[fId].fixtureId,
          partido: ferraris[fId].partido,
          estado: 'REINICIADA',
          resumen: 'operaciones manuales y simuladas limpiadas'
        });
      }
      if (query.message?.message_id && typeof textoTarjetaAlertasFerrari === 'function' && typeof construirTecladoAlertas === 'function') {
        bot.editMessageText(textoTarjetaAlertasFerrari(ferraris[fId]), {
          chat_id: query.message.chat.id,
          message_id: query.message.message_id,
          parse_mode: 'HTML',
          reply_markup: construirTecladoAlertas(ferraris[fId])
        });
      }
      return bot.answerCallbackQuery(query.id, { text: '🧹 Operaciones reiniciadas' });
    }
  }

  if (data.startsWith('CFG_MODO_') && typeof configAlertas !== 'undefined') {
    const modo = data.slice('CFG_MODO_'.length);
    const cfg = configAlertas.guardar({ modo });
    bot.answerCallbackQuery(query.id, { text: `Modo: ${cfg.modo === 'estricto' ? 'Estricto' : 'Dinámico'}` });
    return bot.editMessageText(textoConfigAlertas(cfg), {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      parse_mode: 'HTML',
      reply_markup: construirTecladoConfig(cfg)
    });
  }

  if (data.startsWith('CFG_UMB_') && typeof configAlertas !== 'undefined') {
    const umbral = Number(data.slice('CFG_UMB_'.length));
    const cfg = configAlertas.guardar({ umbral });
    bot.answerCallbackQuery(query.id, { text: `Umbral stats: ${cfg.umbral}%` });
    return bot.editMessageText(textoConfigAlertas(cfg), {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      parse_mode: 'HTML',
      reply_markup: construirTecladoConfig(cfg)
    });
  }

  if (data.startsWith('SIL_')) {
    const [, fId, ...restoEsc] = data.split('_');
    const escenarioId = restoEsc.join('_');
    const ferraris = cargarFerraris();
    if (ferraris[fId]) {
      ferraris[fId].alertasActivas ||= {};
      ferraris[fId].alertasActivas[escenarioId] = false;
      guardarFerraris(ferraris);
      bot.answerCallbackQuery(query.id, { text: `🔇 ${escenarioId} silenciada` });
      return bot.sendMessage(MI_CHAT_ID, `🔇 Alerta <b>${escenarioId}</b> silenciada en <b>${ferraris[fId].partido}</b>.`, { parse_mode: 'HTML' });
    }
  }

  if (data.startsWith('match_select:') || data.startsWith('match_ignore:') || data.startsWith('match_tok:')) {
    return manejarCallbackEmparejamiento(query);
  }

  if (data.startsWith('poly_select:') || data.startsWith('poly_ignore:') ||
      data.startsWith('mm_select:') || data.startsWith('mm_ignore:') ||
      data.startsWith('triple_tok:')) {
    if (typeof manejarCallbackTriple === 'function') return manejarCallbackTriple(query);
  }
});


bot.onText(/^(\/misferraris|🏎️ Mis Ferraris)$/i, async (msg) => {
  if (!mensajeAutorizado(msg)) return;
  const chatId = msg.chat.id;
  const lista = Object.values(cargarFerraris()).filter(ferrariActivo);
  if (lista.length === 0) return bot.sendMessage(chatId, '📭 No tienes Ferraris asignados hoy.');

  const bloques = [];
  for (const f of lista) {
    const nivelLimpio = String(f.nivel || '').replace(/_/g, ' ');
    const polyTag = f.polymarket?.eventId ? 'Poly: ✅' : 'Poly: ⏳';
    const magicTag = f.magicEventId ? 'Magic: ✅' : 'Magic: ⏳';
    bloques.push(`• <b>${f.partido}</b> (${f.lado} - ${nivelLimpio})\n  ID #${f.fixtureId} · ${polyTag} · ${magicTag}\n`);
  }
  await enviarBloquesHtml(chatId, '🏎️ <b>TUS FERRARIS DE HOY:</b>\n\n', bloques);
});

bot.onText(/^\/triple$/i, async (msg) => {
  if (!mensajeAutorizado(msg)) return;
  try {
    const lista = await coordinadorTriple.sincronizarTodos({ enriquecerConPartidosDia: true });
    if (!lista.length) return bot.sendMessage(MI_CHAT_ID, '📭 No tienes Ferraris activos para vincular.');
    const vigentes = cargarFerraris();
    const bloques = [];
    for (const item of lista) {
      const f = vigentes[String(item.fixtureId)] || item;
      const polyCuotas = leerCuotasPolymarket1X2(f);
      const txtPoly = f.polymarket?.eventId
        ? `✅ ${escaparHtml(f.polymarket.slug || f.polymarket.eventId)}${polyCuotas ? ` (${polyCuotas.local ?? '—'}/${polyCuotas.empate ?? '—'}/${polyCuotas.visita ?? '—'})` : ''}`
        : '⏳ Pendiente';
      const txtMagic = f.magicEventId ? `✅ ${escaparHtml(f.magicEventId)}` : '⏳ Pendiente';
      bloques.push(`⚽ <b>${escaparHtml(f.partido)}</b> (#${f.fixtureId})\n├ Polymarket: ${txtPoly}\n└ MagicMarkets: ${txtMagic}\n\n`);
    }
    await enviarBloquesHtml(MI_CHAT_ID, '🔗 <b>VINCULACIÓN TRIPLE (API-Football · Polymarket · MagicMarkets)</b>\n\n', bloques);
  } catch (err) {
    await bot.sendMessage(MI_CHAT_ID, '⚠️ Error en /triple: ' + err.message);
  }
});

// /log [n] [filtro]  ej: /log 30 descarte | /log chelsea | /log 10 alerta
bot.onText(/^\/log(?:\s+(.+))?$/i, async (msg, match) => {
  if (!mensajeAutorizado(msg)) return;
  let args = (match[1] || '').trim();
  let n = 15;
  const num = args.match(/^(\d+)\b\s*/);
  if (num) { n = Math.min(Math.max(Number(num[1]), 1), 100); args = args.slice(num[0].length); }
  const eventos = logVigilancia.leerUltimos({ n, filtro: args });
  if (!eventos.length) return bot.sendMessage(MI_CHAT_ID, '📝 No hay eventos en el log' + (args ? ` para "${args}"` : '') + '.');
  const lineas = eventos.map(e => formatearEvento(e));
  let bloque = `📝 <b>LOG DE VIGILANCIA</b> (${eventos.length}${args ? `, filtro: ${escaparHtml(args)}` : ''})\n\n`;
  for (const l of lineas) {
    if (bloque.length + l.length + 1 > 3900) {
      await bot.sendMessage(MI_CHAT_ID, bloque, { parse_mode: 'HTML' });
      bloque = '';
    }
    bloque += l + '\n';
  }
  if (bloque) await bot.sendMessage(MI_CHAT_ID, bloque, { parse_mode: 'HTML' });
});

bot.onText(/^\/modo(?:\s+(dinamico|dinámico|estricto))?$/i, (msg, match) => {
  if (!mensajeAutorizado(msg)) return;
  const chatId = msg.chat.id;
  if (typeof configAlertas === 'undefined') return;
  const pedido = match?.[1]?.toLowerCase();
  const cfg = pedido
    ? configAlertas.guardar({ modo: pedido === 'estricto' ? 'estricto' : 'dinamico' })
    : configAlertas.leer();
  bot.sendMessage(chatId, textoConfigAlertas(cfg), {
    parse_mode: 'HTML',
    reply_markup: construirTecladoConfig(cfg)
  });
});

bot.onText(/^\/umbral(?:\s+(\d{1,3}))?$/i, (msg, match) => {
  if (!mensajeAutorizado(msg)) return;
  const chatId = msg.chat.id;
  if (typeof configAlertas === 'undefined') return;
  const valor = match?.[1];
  const cfg = valor != null
    ? configAlertas.guardar({ umbral: Number(valor) })
    : configAlertas.leer();
  bot.sendMessage(chatId, textoConfigAlertas(cfg), {
    parse_mode: 'HTML',
    reply_markup: construirTecladoConfig(cfg)
  });
});

function obtenerAlertasVigentes(f, minuto, golesF, golesR) {
  const activas = f.alertasActivas || {};
  const enviadas = f.alertasEnviadas || {};
  const ops = f.operaciones || {};
  const dif = golesF - golesR;
  const esEmpate = golesF === golesR;
  const pierde1o2 = dif === -1 || dif === -2;

  const vigentes = [];
  for (const esc of ESCENARIOS) {
    if (!esc.aplicaA(f)) continue;
    if (activas[esc.id] === false) continue;
    if (minuto > esc.minutoMax) continue;
    if (esc.tipoMarcador === 'EMPATE' && !esEmpate && dif > 0) continue;
    if (esc.tipoMarcador === 'PIERDE_1_O_2' && !pierde1o2 && dif >= 0) continue;
    const condOp = typeof evaluarCondicionOperaciones === 'function'
      ? evaluarCondicionOperaciones(esc, f).ok
      : esc.validarDependencias(ops);
    if (!condOp) continue;

    vigentes.push(enviadas[esc.id] ? `✅ ${esc.nombre}` : `⏳ ${esc.nombre}`);
  }
  return vigentes;
}

function textoTarjetaAlertasFerrari(f) {
  const pos = typeof textoPosicionFerrari === 'function' ? textoPosicionFerrari(f) : null;
  const esc = t => (typeof escaparHtml === 'function'
    ? escaparHtml(t)
    : String(t ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]));
  return `⚙️ <b>Configurar Alertas para:</b>\n🏎️ <b>${esc(f.partido)}</b>` +
    (pos ? `\n💼 <i>${esc(pos)}</i>` : '');
}

function construirTecladoAlertas(f) {
  const activas = f.alertasActivas || {};
  const botones = [];
  for (const esc of ESCENARIOS) {
    if (!esc.aplicaA(f)) continue;
    const marcada = activas[esc.id] !== false;
    botones.push([{
      text: `${marcada ? '☑️' : '⬜'} ${esc.nombre}`,
      callback_data: `TOG_${f.fixtureId}_${esc.id}`
    }]);
  }
  for (const [escId, est] of Object.entries(f.operaciones || {})) {
    botones.push([{
      text: `↩️ Deshacer ${escId} (${est})`,
      callback_data: `OP_${f.fixtureId}_${escId}_${est}`
    }]);
  }
  if (typeof tieneOperacionesRegistradas === 'function' && tieneOperacionesRegistradas(f)) {
    botones.push([{
      text: '🧹 Limpiar operaciones (manual/sim)',
      callback_data: `CLR_OPS_${f.fixtureId}`
    }]);
  }
  botones.push([{
  text: '🗑️ Quitar este Ferrari',
  callback_data: `DEL_${f.fixtureId}`
}]);
  return { inline_keyboard: botones };
}

bot.onText(/^(\/alertas|⚙️ Alertas)$/i, (msg) => {
  if (!mensajeAutorizado(msg)) return;
  const chatId = msg.chat.id;
  if (typeof configAlertas !== 'undefined' && typeof textoConfigAlertas === 'function' && typeof construirTecladoConfig === 'function') {
    const cfg = configAlertas.leer();
    bot.sendMessage(chatId, textoConfigAlertas(cfg), {
      parse_mode: 'HTML',
      reply_markup: construirTecladoConfig(cfg)
    });
  }
  const lista = Object.values(cargarFerraris()).filter(ferrariActivo);
  if (lista.length === 0) return bot.sendMessage(chatId, '📭 No hay Ferraris activos para configurar.');

  for (const f of lista) {
    const titulo = typeof textoTarjetaAlertasFerrari === 'function'
      ? textoTarjetaAlertasFerrari(f)
      : `⚙️ <b>Configurar Alertas para:</b>\n🏎️ <b>${f.partido}</b>`;
    bot.sendMessage(chatId, titulo, {
      parse_mode: 'HTML',
      reply_markup: construirTecladoAlertas(f)
    });
  }
});

function escaparHtml(texto) {
  return String(texto ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
}

async function enviarBloquesHtml(chatId, encabezado, bloques, { maxLen = 3900 } = {}) {
  let actual = encabezado;
  for (const bloque of bloques) {
    if (actual && actual.length + bloque.length > maxLen) {
      await bot.sendMessage(chatId, actual.trimEnd(), { parse_mode: 'HTML' });
      actual = bloque;
    } else {
      actual += bloque;
    }
  }
  if (actual) {
    await bot.sendMessage(chatId, actual.trimEnd(), { parse_mode: 'HTML' });
  }
}

bot.onText(/^(\/estado|📊 Estado)$/i, async (msg) => {
  if (msg?.chat?.id !== MI_CHAT_ID || (msg.from && msg.from.id !== MI_CHAT_ID)) return;
  const chatId = msg.chat.id;
  try {
    const lista = Object.values(cargarFerraris()).filter(ferrariActivo);
    if (lista.length === 0) return bot.sendMessage(chatId, '📭 No tienes Ferraris asignados hoy.');

    const encabezado = '📊 <b>ESTADO DE TUS FERRARIS · API-FOOTBALL</b>\n\n';
    const bloques = [];
    const soloCache = chatId !== MI_CHAT_ID || Boolean(controlCuota.pausaHasta) || vigilanciaEnCurso;
    const partidosActuales = new Map();
    if (!soloCache) {
      for (const ids of agruparFixtures(lista.map(f => f.fixtureId))) {
        const partidos = await consultarLoteFixtures(ids, consultarApiFootball);
        for (const [id, partido] of partidos) partidosActuales.set(id, partido);
      }
    }

    const ahora = Date.now();
    const filas = lista.map(f => {
      const partido = partidosActuales.get(f.fixtureId);
      const estadoActual = partido ? capturarEstadoPartido(partido) : null;
      if (estadoActual) cacheLiveHeader.set(f.fixtureId, { ts: estadoActual.actualizadoEn, data: estadoActual });
      const cacheInfo = estadoActual || cacheLiveHeader.get(f.fixtureId)?.data || f.ultimoEstado;
      const inicio = Date.parse(f.fecha);
      const estado = cacheInfo?.estado;
      const faseCuotas = Number.isFinite(inicio) && inicio > ahora ? 'NS'
        : estado && estado !== 'NS' ? estado
          : Number.isFinite(inicio) && ahora - inicio < 150 * 60000 ? 'LIVE' : null;
      return { f, cacheInfo, faseCuotas };
    });
    const cuotas = await consultarCuotasBusqueda(filas.map(({ f, faseCuotas }) => ({
      fixture: { id: f.fixtureId, status: { short: faseCuotas } }
    })), { soloCache: true });

    const obtenerPoly1X2 = typeof leerCuotasPolymarket1X2 === 'function' ? leerCuotasPolymarket1X2 : null;
    if (obtenerPoly1X2) {
      for (const { f } of filas) {
        const cuotaPoly = obtenerPoly1X2(f);
        if (cuotaPoly) cuotas.set(f.fixtureId, cuotaPoly);
      }
    }

    const filasEnVivo = filas.filter(({ faseCuotas }) =>
      ['1H', 'HT', '2H', 'ET', 'BT', 'LIVE'].includes(faseCuotas));
    const filasEnVivoSinPoly = filasEnVivo.filter(({ f }) =>
      !String(cuotas.get(f.fixtureId)?.fuente || '').includes('Polymarket'));
    let filasEnVivoSinExterna = filasEnVivoSinPoly;
    const obtenerMagic1X2 = typeof leerCuotasMagic1X2 === 'function' ? leerCuotasMagic1X2 : null;
    if (!soloCache && obtenerMagic1X2 && filasEnVivoSinExterna.length > 0) {
      for (const { f } of filasEnVivoSinExterna) {
        const cuotaMagic = await Promise.resolve(obtenerMagic1X2(f, { exigirEnVivo: true })).catch(() => null);
        if (cuotaMagic) cuotas.set(f.fixtureId, cuotaMagic);
      }
      filasEnVivoSinExterna = filasEnVivoSinExterna.filter(({ f }) =>
        !String(cuotas.get(f.fixtureId)?.fuente || '').includes('MagicMarkets'));
    }
    let respuestaCuotasEnVivo = null;
    let errorConsultaCuotasEnVivo = null;
    if (!soloCache && filasEnVivoSinExterna.length > 0) {
      try {
        respuestaCuotasEnVivo = await consultarCuotasEnVivo(consultarApiFootball);
        const indice = crearIndiceCuotas1X2EnVivo(respuestaCuotasEnVivo);
        for (const fila of filasEnVivoSinExterna) {
          const { f } = fila;
          if (!respuestaCuotasEnVivo.some(partido => partido?.fixture?.id === f.fixtureId)) {
            try {
              const cuotasPorFixture = await consultarCuotasEnVivo(consultarApiFootball, f.fixtureId);
              respuestaCuotasEnVivo.push(...cuotasPorFixture);
              fila.consultaCuotaPorFixture = true;
              for (const [id, datos] of crearIndiceCuotas1X2EnVivo(cuotasPorFixture)) {
                if (!indice.has(id)) indice.set(id, datos);
              }
            } catch (err) {
              fila.errorCuotaPorFixture = err;
              if (typeof MODO_TEST_ALERTAS !== 'undefined' && MODO_TEST_ALERTAS) {
                console.error(`Error consultando cuotas live por fixture ${f.fixtureId}: ${err.message}`);
              }
              if (controlCuota.pausaHasta) break;
            }
          }
          const datos = leerCuotas1X2EnVivo(indice, f.fixtureId);
          cuotas.set(f.fixtureId, Object.values(datos).some(valor => valor !== null)
            ? { ...datos, fuente: 'en vivo' } : null);
        }
      } catch (err) {
        errorConsultaCuotasEnVivo = err;
        if (typeof MODO_TEST_ALERTAS !== 'undefined' && MODO_TEST_ALERTAS) {
          console.error(`Error consultando cuotas en vivo para /estado: ${err.message}`);
        }
      }
    }
    if (!soloCache && filasEnVivo.length > 0) {
      for (const fila of filasEnVivo) {
        if (controlCuota.pausaHasta) break;
        const partido = partidosActuales.get(fila.f.fixtureId);
        if (!partido) continue;
        const tieneDetallesEmbebidos = Array.isArray(partido.statistics) && partido.statistics.length > 0 && Array.isArray(partido.events);
        const resultado = tieneDetallesEmbebidos
          ? { partido, errores: [] }
          : await consultarDetallesFixture(partido, { forzar: true });
        for (const { endpoint, error } of resultado.errores) {
          if (typeof MODO_TEST_ALERTAS !== 'undefined' && MODO_TEST_ALERTAS) {
            console.error(`Error consultando ${endpoint} para /estado, fixture ${fila.f.fixtureId}: ${error.message}`);
          }
        }
        fila.detallesErrores = resultado.errores.map(({ endpoint }) => endpoint);
        fila.cobertura = Boolean(estadisticasParaAlertas(resultado.partido));
        partidosActuales.set(fila.f.fixtureId, resultado.partido);
        const estadoActual = capturarEstadoPartido(resultado.partido);
        if (estadoActual) {
          fila.cacheInfo = estadoActual;
          cacheLiveHeader.set(fila.f.fixtureId, { ts: estadoActual.actualizadoEn, data: estadoActual });
        }
      }
    }

    for (const fila of filas) {
      const { f, cacheInfo, faseCuotas } = fila;
      const minNum = cacheInfo ? Number(cacheInfo.minuto) : 0;
      const esLocal = f.lado === 'LOCAL';
      const golesF = cacheInfo ? (esLocal ? cacheInfo.golesL : cacheInfo.golesV) : 0;
      const golesR = cacheInfo ? (esLocal ? cacheInfo.golesV : cacheInfo.golesL) : 0;

      const marcador = cacheInfo?.golesL != null && cacheInfo?.golesV != null ? `${cacheInfo.golesL} - ${cacheInfo.golesV}` : 'Sin datos';
      const minutoTxt = cacheInfo?.minuto != null ? `${minNum}'` : (cacheInfo?.estado || 'Sin datos');
      const cobertura = fila.cobertura ?? f.coberturaAlertas?.disponible;
      const jugando = ['1H', '2H', 'ET'].includes(cacheInfo?.estado);
      const cuota = cuotas.get(f.fixtureId);
      const cuotaFerrari = cuota?.[esLocal ? 'local' : 'visita'];
      const faseEnVivo = ['1H', 'HT', '2H', 'ET', 'BT', 'LIVE'].includes(faseCuotas);
      const tieneCuotaEnVivo = String(cuota?.fuente || '').startsWith('en vivo') &&
        Object.values(cuota || {}).some(valor => typeof valor === 'number');
      const estadoVig = faseCuotas === 'NS' ? '🕒 Prepartido'
        : controlCuota.pausaHasta ? '⏸ Cupo diario de API-Football agotado'
        : !jugando && cobertura === false ? '📊 Estadísticas no disponibles en la última comprobación'
          : !jugando ? '⏳ Sin juego activo confirmado'
            : faseEnVivo && !tieneCuotaEnVivo ? '⏸ Sin cuota 1X2 en vivo; alertas en pausa'
              : cobertura === false ? '🟡 Vigilando solo por cuotas (sin estadísticas en API-Football)'
                : cobertura === true ? '🟢 Vigilando' : '⏳ Estadísticas por verificar';
      const vigentes = jugando && !controlCuota.pausaHasta && (cobertura === true || (cobertura === false && tieneCuotaEnVivo)) && Number.isInteger(golesF) && Number.isInteger(golesR)
        ? obtenerAlertasVigentes(f, minNum, golesF, golesR) : [];
      const nivelLimpio = f.nivel === 'NIVEL_2_3' ? 'Nivel 2/3' : f.nivel === 'NIVEL_1' ? 'Nivel 1' : 'Nivel sin definir';
      const lado = esLocal ? 'Local' : 'Visitante';
      const equipos = String(f.partido || '').split(/\s+vs\.?\s+/i);
      const equipo = f.equipoFerrari || equipos[esLocal ? 0 : 1] || 'Equipo sin definir';
      const partidoOdds = respuestaCuotasEnVivo?.find(partido => partido?.fixture?.id === f.fixtureId);
      const tieneMercado1X2 = partidoOdds?.odds?.some(mercado =>
        ['fulltime result', 'match winner'].includes(String(mercado?.name).trim().toLowerCase()));
      const motivoCuotaNoDisponible = fila.errorCuotaPorFixture
        ? `Error en consulta por fixture: ${escaparHtml(fila.errorCuotaPorFixture.message)}`
        : errorConsultaCuotasEnVivo
        ? `Error consultando API-Football: ${escaparHtml(errorConsultaCuotasEnVivo.message)}`
        : !respuestaCuotasEnVivo ? 'No se consultó /odds/live en esta ejecución'
          : !partidoOdds && fila.consultaCuotaPorFixture ? 'API-Football no devolvió cuotas globales ni por fixture'
            : !partidoOdds ? 'API-Football no incluyó este fixture en /odds/live'
            : !tieneMercado1X2 ? 'API-Football no publicó un mercado 1X2 para este fixture'
              : 'Mercado 1X2 sin precios válidos o suspendido';
      const detalleCuotas = cuota
        ? `${escaparHtml(textoCuotasBusqueda(cuota))}${cuotaFerrari != null ? ` · Ferrari <b>${cuotaFerrari}</b>` : ''}`
        : faseEnVivo ? `Cuotas 1X2 en vivo no disponibles (${motivoCuotaNoDisponible})`
          : `Cuotas 1X2${faseCuotas === 'NS' ? ' previas' : ''} no disponibles`;
      const partidoReporte = partidosActuales.get(f.fixtureId);
      const datosEstadisticas = partidoReporte ? estadisticasParaAlertas(partidoReporte) : null;
      const leerValorEstadistica = (lista, tipo) => lista?.find(item => item?.type === tipo)?.value ?? '—';
      const parEstadistica = tipo => datosEstadisticas
        ? `${escaparHtml(leerValorEstadistica(datosEstadisticas.local, tipo))}/${escaparHtml(leerValorEstadistica(datosEstadisticas.visita, tipo))}`
        : null;
      const detalleEstadisticas = datosEstadisticas
        ? `Estadísticas L/V: A puerta ${parEstadistica('Shots on Goal')} · Remates ${parEstadistica('Total Shots')} · Córners ${parEstadistica('Corner Kicks')} · Posesión ${parEstadistica('Ball Possession')} · Rojas ${parEstadistica('Red Cards')}`
        : fila.detallesErrores?.includes('statistics') ? 'Estadísticas: error al consultar API-Football'
          : Array.isArray(partidoReporte?.statistics) ? 'Estadísticas: API-Football no devolvió datos de ambos equipos'
            : 'Estadísticas: no consultadas en esta ejecución';
      const eventos = partidoReporte?.events;
      let detalleEventos = 'Eventos: no consultados en esta ejecución';
      if (Array.isArray(eventos) && eventos.length > 0) {
        const ultimo = eventos[eventos.length - 1];
        const minutoEvento = Number.isFinite(ultimo?.time?.elapsed) ? `${ultimo.time.elapsed}' ` : '';
        const descripcion = [ultimo?.type, ultimo?.detail, ultimo?.player?.name].filter(Boolean).join(' · ');
        const equipoEvento = ultimo?.team?.name ? ` · ${ultimo.team.name}` : '';
        detalleEventos = `Último evento: ${escaparHtml(`${minutoEvento}${descripcion}${equipoEvento}`)}`;
      } else if (Array.isArray(eventos)) {
        detalleEventos = 'Eventos: ninguno reportado por API-Football';
      } else if (fila.detallesErrores?.includes('events')) {
        detalleEventos = 'Eventos: error al consultar API-Football';
      }

      const posTxt = typeof textoPosicionFerrari === 'function' ? textoPosicionFerrari(f) : null;
      bloques.push(
        `⚽ <b>${escaparHtml(f.partido)}</b>\n` +
        `├ Ferrari: <b>${escaparHtml(equipo)}</b> (${lado} · ${nivelLimpio})\n` +
        `├ Estado: ${estadoVig}\n` +
        `├ Último dato: <b>${escaparHtml(minutoTxt)}</b> | Marcador: <b>${escaparHtml(marcador)}</b>\n` +
        `├ ${detalleCuotas}\n` +
        (faseEnVivo ? `├ ${detalleEstadisticas}\n├ ${detalleEventos}\n` : '') +
        (posTxt ? `├ Posición: ${escaparHtml(posTxt)}\n` : '') +
        `└ Alertas vigentes:\n   ${vigentes.length > 0 ? vigentes.join('\n   ') : 'Ninguna para este marcador/minuto'}\n\n`
      );
    }

    await enviarBloquesHtml(chatId, encabezado, bloques);
  } catch (err) {
    bot.sendMessage(chatId, '⚠️ Error en /estado: ' + err.message);
  }
});

bot.onText(/^(\/limpiar|🧹 Limpiar)$/i, (msg) => {
  if (!mensajeAutorizado(msg)) return;
  const chatId = msg.chat.id;
  bot.sendMessage(chatId, '⚠️ <b>¿Seguro que quieres borrar TODOS tus Ferraris y sus alertas?</b>', {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [[
        { text: '✅ Sí, borrar todo', callback_data: 'LIMPIAR_SI' },
        { text: '❌ Cancelar', callback_data: 'LIMPIAR_NO' }
      ]]
    }
  });
});

function extraerStat(listaStats, nombre) {
  const valor = listaStats.find(s => s?.type === nombre)?.value;
  if (typeof valor !== 'number' && (typeof valor !== 'string' || !valor.trim())) return null;
  const numero = Number(String(valor).replace(/%$/, ''));
  return Number.isFinite(numero) && numero >= 0 ? numero : null;
}

let vigilanciaEnCurso = false;
const INTERVALO_STATS_MS = Math.max(15000, Number(process.env.API_FOOTBALL_STATS_INTERVAL_MS) || 20000);
const consultarDetallesFixture = crearConsultaDetallesFixture({
  consultar: consultarApiFootball, ttlMs: INTERVALO_STATS_MS,
  estaEnPausa: () => Boolean(controlCuota.pausaHasta)
});
const INCLUIR_TERMINAL_EN_ALERTAS = !['0', 'false', 'no'].includes(
  String(process.env.ALERTAS_INCLUIR_TERMINAL || '').toLowerCase()
);

function urlEscalera(parametros) {
  try {
    const cruda = String(
      process.env.MINIAPP_URL || process.env.MINIAPP_PUBLIC_URL || process.env.PUBLIC_URL || ''
    ).trim();
    if (!cruda) return null;
    const base = /^https?:\/\//i.test(cruda) ? cruda : `https://${cruda}`;
    const url = new URL('/', base);
    if (url.protocol !== 'https:') return null;
    url.search = new URLSearchParams(parametros).toString();
    return url.toString();
  } catch {
    return null;
  }
}

function botonEscalera(fixtureId, lado) {
  if (!INCLUIR_TERMINAL_EN_ALERTAS) return null;
  const url = urlEscalera({ fixtureId, lado });
  return url ? [{ text: '📊 Abrir Escalera (simulación)', web_app: { url } }] : null;
}

// Partidos que se consultan en vivo: los Ferraris activos y los que aún tienen una posición abierta.
function esVigilable(f) {
  return typeof f?.fixtureId === 'number' && (ferrariActivo(f) || (!f.finalizado && posicionAbierta(f)));
}

// Compara con el último estado visto y avisa goles, rojas, descanso y final (salvo que esté silenciado).
async function avisarEventosPartido(f, partido, estadoActual, registrarLog) {
  if (!estadoActual) return;
  const id = f.fixtureId;
  const previo = ultimoEstadoVisto.get(id) || f.ultimoEstado || null;
  // Evita falsos avisos si un ciclo llega sin goles/tarjetas: se conserva el máximo ya visto.
  const base = previo ? {
    ...estadoActual,
    golesL: estadoActual.golesL ?? previo.golesL,
    golesV: estadoActual.golesV ?? previo.golesV,
    rojasL: Math.max(Number(estadoActual.rojasL) || 0, Number(previo.rojasL) || 0),
    rojasV: Math.max(Number(estadoActual.rojasV) || 0, Number(previo.rojasV) || 0)
  } : estadoActual;
  ultimoEstadoVisto.set(id, base);
  if (!previo) return;
  const cambios = detectarCambios(previo, base);
  if (!cambios.length) return;

  const fresco = cargarFerraris()[id] || f;
  const abierta = posicionAbierta(fresco);
  const silenciado = silencioEventos.estaSilenciado(fresco);
  const posicionTxt = abierta ? textoPosicionFerrari(fresco) : null;
  for (const cambio of cambios) {
    registrarLog('EVENTO', {
      fixtureId: id, partido: f.partido, tipo: cambio.tipo, lado: cambio.lado ?? null,
      marcador: `${base.golesL}-${base.golesV}`, minuto: base.minuto, silenciado, posicionAbierta: abierta
    });
    if (silenciado) continue;
    const texto = formatearEventoPartido(cambio, {
      ferrari: fresco, partido, estadoActual: base, posicionAbierta: abierta, posicionTxt
    });
    if (!texto) continue;
    try {
      await bot.sendMessage(MI_CHAT_ID, texto, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '🔇 Silenciar este partido', callback_data: `EVS_${id}` }]] }
      });
    } catch (err) {
      registrarLog('ERROR', { fixtureId: id, partido: f.partido, origen: 'telegram_evento', mensaje: err.message }, { clave: `err_tg_ev:${id}` });
    }
  }
}

function listaPartidosVigilados() {
  return Object.values(cargarFerraris()).filter(esVigilable);
}

function manejarBotonEventos(query) {
  const data = query.data;
  const chat_id = query.message.chat.id;
  const message_id = query.message.message_id;
  if (data === 'EVG_TOGGLE') {
    const nuevo = silencioEventos.fijarGlobal(!silencioEventos.leer().global);
    bot.answerCallbackQuery(query.id, { text: nuevo.global ? '🔇 Avisos silenciados' : '🔔 Avisos activados' }).catch(() => {});
    const lista = listaPartidosVigilados();
    return bot.editMessageText(textoPanelEventos(nuevo, lista), {
      chat_id, message_id, parse_mode: 'HTML', reply_markup: construirTecladoEventos(nuevo, lista)
    }).catch(() => {});
  }
  const fId = data.slice(4);
  const ferraris = cargarFerraris();
  const f = ferraris[fId];
  if (!f) return bot.answerCallbackQuery(query.id, { text: 'Partido no encontrado' }).catch(() => {});
  f.eventosSilenciados = !f.eventosSilenciados;
  guardarFerraris(ferraris);
  bot.answerCallbackQuery(query.id, { text: f.eventosSilenciados ? '🔇 Partido silenciado' : '🔔 Partido activado' }).catch(() => {});
  const tecladoActual = query.message?.reply_markup?.inline_keyboard || [];
  const esPanel = tecladoActual.flat().some(b => b?.callback_data === 'EVG_TOGGLE');
  if (esPanel) {
    const lista = listaPartidosVigilados();
    const cfg = silencioEventos.leer();
    return bot.editMessageText(textoPanelEventos(cfg, lista), {
      chat_id, message_id, parse_mode: 'HTML', reply_markup: construirTecladoEventos(cfg, lista)
    }).catch(() => {});
  }
  return bot.editMessageReplyMarkup({
    inline_keyboard: [[{
      text: f.eventosSilenciados ? '🔔 Reactivar avisos de este partido' : '🔇 Silenciar este partido',
      callback_data: `EVS_${fId}`
    }]]
  }, { chat_id, message_id }).catch(() => {});
}

bot.onText(/^(?:\/eventos|📣 Eventos)(?:\s+(on|off))?$/i, (msg, match) => {
  if (!mensajeAutorizado(msg)) return;
  if (match[1]) silencioEventos.fijarGlobal(match[1].toLowerCase() === 'off');
  const lista = listaPartidosVigilados();
  const cfg = silencioEventos.leer();
  bot.sendMessage(msg.chat.id, textoPanelEventos(cfg, lista), {
    parse_mode: 'HTML', reply_markup: construirTecladoEventos(cfg, lista)
  });
});

function tieneEscenariosPendientes(f) {
  const activas = f.alertasActivas || {};
  const enviadas = f.alertasEnviadas || {};
  const operaciones = f.operaciones || {};
  const modo = typeof configAlertas !== 'undefined' ? configAlertas.leer().modo : 'dinamico';
  return ESCENARIOS.some(esc => esc.aplicaA(f) && activas[esc.id] !== false &&
    (modo === 'dinamico' || !enviadas[esc.id]) &&
    (typeof evaluarCondicionOperaciones === 'function'
      ? evaluarCondicionOperaciones(esc, f).ok
      : esc.validarDependencias(operaciones)));
}

const COOLDOWN_SIN_CUOTAS_API_MS = 5 * 60 * 1000;
const sinCuotasLiveApiHasta = new Map();

function minutoMinimoEscenarios(f) {
  const activas = f.alertasActivas || {};
  const enviadas = f.alertasEnviadas || {};
  const operaciones = f.operaciones || {};
  const modo = typeof configAlertas !== 'undefined' ? configAlertas.leer().modo : 'dinamico';
  let min = Infinity;
  for (const esc of ESCENARIOS) {
    if (!esc.aplicaA(f) || activas[esc.id] === false) continue;
    if (modo === 'estricto' ? enviadas[esc.id] : operaciones[esc.id] !== undefined) continue;
    const condOp = typeof evaluarCondicionOperaciones === 'function'
      ? evaluarCondicionOperaciones(esc, f).ok
      : esc.validarDependencias(operaciones);
    if (!condOp) continue;
    if (esc.minutoMin < min) min = esc.minutoMin;
  }
  return min;
}

function validarMarcadorSimple(tipoMarcador, golesFerrari, golesRival) {
  if (tipoMarcador === 'CUALQUIERA') return true;
  if (!Number.isInteger(golesFerrari) || !Number.isInteger(golesRival) || golesFerrari < 0 || golesRival < 0) return false;
  const dif = golesRival - golesFerrari;
  if (tipoMarcador === 'EMPATE') return dif === 0;
  if (tipoMarcador === 'PIERDE_1_O_2') return dif === 1 || dif === 2;
  return false;
}

function requisitosCuotaCiclo(f, partido, minPrelim, modo, ahora) {
  const esLocal = f.lado === 'LOCAL';
  let ferrari = false;
  let underdog = false;

  if (!f.alertaRojaEnviada && typeof capturarEstadoPartido === 'function') {
    const est = capturarEstadoPartido(partido, ahora);
    const rojas = Number(est?.[esLocal ? 'rojasL' : 'rojasV']) || 0;
    if (rojas > 0) ferrari = true;
  }

  const estadoCorto = partido?.fixture?.status?.short;
  if (!['1H', '2H', 'ET'].includes(estadoCorto) || !Number.isInteger(minPrelim)) {
    return { necesaria: ferrari || underdog, ferrari, underdog };
  }

  const golesF = esLocal ? partido.goals?.home : partido.goals?.away;
  const golesR = esLocal ? partido.goals?.away : partido.goals?.home;
  if (!Number.isInteger(golesF) || golesF < 0 || !Number.isInteger(golesR) || golesR < 0) {
    return { necesaria: ferrari || underdog, ferrari, underdog };
  }

  const activas = f.alertasActivas || {};
  const enviadas = f.alertasEnviadas || {};
  const operaciones = f.operaciones || {};
  for (const esc of ESCENARIOS) {
    if (activas[esc.id] === false) continue;
    if (modo === 'estricto' ? enviadas[esc.id] : operaciones[esc.id] !== undefined) continue;
    if (!esc.aplicaA(f)) continue;
    if (minPrelim < esc.minutoMin || minPrelim > esc.minutoMax) continue;
    if (!validarMarcadorSimple(esc.tipoMarcador, golesF, golesR)) continue;
    const condOp = typeof evaluarCondicionOperaciones === 'function'
      ? evaluarCondicionOperaciones(esc, f).ok
      : esc.validarDependencias(operaciones);
    if (!condOp) continue;
    if (esc.mercadoObjetivo === 'FERRARI') ferrari = true;
    else if (esc.mercadoObjetivo === 'UNDERDOG') underdog = true;
  }

  return { necesaria: ferrari || underdog, ferrari, underdog };
}

function cubreRequisitosCuota(cuotaObj, req) {
  return Boolean(cuotaObj && ((req.ferrari && cuotaObj.ferrari != null) || (req.underdog && cuotaObj.underdog != null)));
}

async function vigilarFerrarisEnVivo() {
  if (vigilanciaEnCurso) return;
  vigilanciaEnCurso = true;
  const registrarLog = typeof logVigilancia !== 'undefined' ? logVigilancia.registrar.bind(logVigilancia) : () => {};

  try {
  if (controlCuota.pausaHasta) {
    logTestAlertas('Vigilancia pausada: cupo diario de API-Football agotado.');
    return;
  }
  const ahora = Date.now();
  if (ahora - ultimaConsultaLoteStats < INTERVALO_STATS_MS) return;
  const elegibles = [];
  const ferraris = Object.values(cargarFerraris()).filter(typeof esVigilable === 'function' ? esVigilable : ferrariActivo);
  const soloEventos = new Set();
  const posAbierta = typeof posicionAbierta === 'function' ? posicionAbierta : () => false;
  const eventosDesdeInicio = typeof EVENTOS_DESDE_INICIO !== 'undefined' && EVENTOS_DESDE_INICIO;
  for (const f of ferraris) {
    // Evitar consultas antes del inicio o en registros antiguos; revisarCierres cubre los atrasados.
    const desdeInicio = ahora - Date.parse(f.fecha);
    const posViva = posAbierta(f);
    if (Number.isFinite(desdeInicio) && (desdeInicio < 0 || desdeInicio >= (posViva ? 240 : 150) * 60000)) continue;
    const minEsc = minutoMinimoEscenarios(f);
    const sinEscenarios = !Number.isFinite(minEsc);
    const esperando = !sinEscenarios && minEsc > 0 && Number.isFinite(desdeInicio) && desdeInicio < (minEsc - 1) * 60000 && (Number(f.ultimoEstado?.minuto) || 0) < minEsc;
    if (sinEscenarios || esperando) {
      // Con posici\u00f3n abierta (o EVENTOS_DESDE_INICIO=1) se consulta igual, solo para avisar eventos; si no, se ahorra la llamada.
      if (!posViva && !eventosDesdeInicio) {
        if (esperando) registrarLog('SALTADO', { fixtureId: f.fixtureId, partido: f.partido, motivo: `esperando minuto ${minEsc}'` }, { clave: `min${f.fixtureId}` });
        continue;
      }
      soloEventos.add(f.fixtureId);
    }
    elegibles.push(f);
  }

  if (elegibles.length === 0) return;
  registrarLog('INICIO_CICLO', { partidos: elegibles.map(f => f.partido) });
  ultimaConsultaLoteStats = ahora;
  if (typeof sincronizarVinculosActivos === 'function') {
    await sincronizarVinculosActivos(elegibles).catch(() => {});
    const frescos = cargarFerraris();
    for (let i = 0; i < elegibles.length; i++) {
      const actualizado = frescos[String(elegibles[i].fixtureId)];
      if (actualizado && ferrariActivo(actualizado)) elegibles[i] = actualizado;
    }
  }

  const pendientes = new Map(elegibles.map(f => [f.fixtureId, f]));
  const recibidos = new Map();
  for (const ids of agruparFixtures(pendientes.keys())) {
    if (controlCuota.pausaHasta) break;
    try {
      const partidos = await consultarLoteFixtures(ids, consultarApiFootball);
      for (const [id, partido] of partidos) recibidos.set(id, partido);
      logTestAlertas(`API-Football: 1 llamada para ${ids.length} partido(s), ${partidos.size} recibido(s).`);
    } catch (err) {
      if (!(err instanceof CuotaDiariaAgotada)) {
        registrarLog('ERROR', { origen: 'api_football_lote', mensaje: err.message }, { clave: 'err_lote_af' });
        logTestAlertas(`Error consultando lote de API-Football: ${err.message}`);
      }
      break;
    }
  }

  const cfgGlobal = typeof configAlertas !== 'undefined' ? configAlertas.leer() : { modo: 'dinamico', umbral: 0 };
  const calcMinuto = typeof calcularMinutoReal === 'function'
    ? p => calcularMinutoReal(p, ahora)
    : p => ({ minuto: p?.fixture?.status?.elapsed ?? null, visible: p?.fixture?.status?.elapsed != null ? `${p.fixture.status.elapsed}'` : '—', fuente: 'api' });
  const minFin = typeof MINUTO_FIN_VIGILANCIA === 'number' ? MINUTO_FIN_VIGILANCIA : 88;
  const obtenerPolyVivo = typeof leerCuotasPolymarketEnVivo === 'function' ? leerCuotasPolymarketEnVivo : null;
  const obtenerMagicVivo = typeof leerCuotasMagicEnVivo === 'function' ? leerCuotasMagicEnVivo : null;
  const cuotasPorId = new Map();
  const faltanCuotasApi = [];

  for (const [id, f] of pendientes) {
    const partido = recibidos.get(id);
    if (!partido) continue;
    const estadoCorto = partido.fixture?.status?.short;
    const minPrelim = calcMinuto(partido).minuto;
    if ((Number.isFinite(minPrelim) && minPrelim > minFin) || partidoTerminado(estadoCorto)) continue;
    if (!['1H', 'HT', '2H', 'ET', 'BT'].includes(estadoCorto)) continue;

    if (soloEventos.has(id)) continue;
    const reqCuota = requisitosCuotaCiclo(f, partido, minPrelim, cfgGlobal.modo, ahora);

    const cp = obtenerPolyVivo ? obtenerPolyVivo(f) : null;
    if (cp && (reqCuota.necesaria ? cubreRequisitosCuota(cp, reqCuota) : (cp.ferrari != null || cp.underdog != null))) {
      cuotasPorId.set(id, cp);
      sinCuotasLiveApiHasta.delete(id);
      registrarLog('CUOTA', {
        fixtureId: id, partido: f.partido, fuente: cp.fuente || 'Polymarket',
        ferrari: cp.ferrari, underdog: cp.underdog, enRango: true
      }, { clave: `q${id}` });
      continue;
    }

    if (!reqCuota.necesaria) continue;

    if (obtenerMagicVivo) {
      const cm = await Promise.resolve(obtenerMagicVivo(f)).catch(err => {
        logTestAlertas(`Cuotas MagicMarkets no disponibles (${f.partido}): ${err.message}`);
        return null;
      });
      if (cubreRequisitosCuota(cm, reqCuota)) {
        cuotasPorId.set(id, cm);
        sinCuotasLiveApiHasta.delete(id);
        registrarLog('CUOTA', {
          fixtureId: id, partido: f.partido, fuente: cm.fuente || 'MagicMarkets',
          ferrari: cm.ferrari, underdog: cm.underdog, enRango: true
        }, { clave: `q${id}` });
        continue;
      }
    }

    if (ahora >= (sinCuotasLiveApiHasta.get(id) || 0)) {
      faltanCuotasApi.push(f);
    }
  }

  if (faltanCuotasApi.length > 0 && !controlCuota.pausaHasta) {
    let indiceCuotas;
    let respuestaCuotas;
    try {
      respuestaCuotas = await consultarCuotasEnVivo(consultarApiFootball);
      indiceCuotas = crearIndiceCuotas1X2EnVivo(respuestaCuotas);
    } catch (err) {
      logTestAlertas(`Cuotas en vivo no disponibles: ${err.message}`);
    }

    if (indiceCuotas && respuestaCuotas) {
      for (const f of faltanCuotasApi) {
        let consultaFixtureOk = true;
        if (!respuestaCuotas.some(partido => partido?.fixture?.id === f.fixtureId)) {
          try {
            const respuestaPorFixture = await consultarCuotasEnVivo(consultarApiFootball, f.fixtureId);
            for (const [id, datos] of crearIndiceCuotas1X2EnVivo(respuestaPorFixture)) {
              if (!indiceCuotas.has(id)) indiceCuotas.set(id, datos);
            }
          } catch (err) {
            consultaFixtureOk = false;
            logTestAlertas(`Cuotas live por fixture ${f.fixtureId} no disponibles: ${err.message}`);
            if (controlCuota.pausaHasta) break;
          }
        }
        const cuotas = leerCuotasEnVivo(indiceCuotas, f.fixtureId, f.lado === 'LOCAL');
        if (cuotas.ferrari != null || cuotas.underdog != null) {
          cuotasPorId.set(f.fixtureId, { ...cuotas, fuente: 'API-Football' });
          sinCuotasLiveApiHasta.delete(f.fixtureId);
        } else if (consultaFixtureOk) {
          sinCuotasLiveApiHasta.set(f.fixtureId, ahora + COOLDOWN_SIN_CUOTAS_API_MS);
        }
        registrarLog('CUOTA', {
          fixtureId: f.fixtureId, partido: f.partido, fuente: 'API-Football',
          ferrari: cuotas.ferrari, underdog: cuotas.underdog, enRango: true
        }, { clave: `q${f.fixtureId}` });
      }
    }
  }

  const estadosActualizados = new Map();
  for (const [id, f] of pendientes) {
    try {
      if (controlCuota.pausaHasta) break;
      let partido = recibidos.get(id);
      if (!partido) {
        logTestAlertas(`${f.partido}: API-Football no devolvió datos para este partido.`);
        continue;
      }

      let infoMin = calcMinuto(partido);
      let minuto = infoMin.minuto;
      const esLocal = f.lado === 'LOCAL';
      const estadoCorto = partido.fixture.status.short;
      let estadoPartido = capturarEstadoPartido(partido, ahora);
      const registro = {
        f,
        estadoPartido,
        alertas: [],
        ultimasAlertas: {},
        alertaRojaEnviada: false,
        leagueId: partido.league?.id ?? null,
        homeTeamId: partido.teams?.home?.id ?? null,
        awayTeamId: partido.teams?.away?.id ?? null
      };
      estadosActualizados.set(id, registro);
      if (typeof avisarEventosPartido === 'function') await avisarEventosPartido(f, partido, estadoPartido, registrarLog);
      const posVivaPartido = posAbierta(cargarFerraris()[id] || f);

      if ((Number.isFinite(minuto) && minuto > minFin && !posVivaPartido) || partidoTerminado(estadoCorto)) {
        f.finalizado = true;
        if (partidoTerminado(estadoCorto)) f.estadoCierre = estadoCorto;
        logTestAlertas(`${f.partido}: vigilancia finalizada (minuto ${minuto}, estado ${estadoCorto}).`);
        continue;
      }

      // Con posición abierta se sigue vigilando hasta el final, pero sin evaluar escenarios nuevos tras el minuto límite.
      if (soloEventos.has(id) || (posVivaPartido && Number.isFinite(minuto) && minuto > minFin)) continue;

      if (!['1H', 'HT', '2H', 'ET', 'BT'].includes(estadoCorto)) {
        logTestAlertas(`${f.partido}: API-Football indica estado ${estadoCorto}, no un tiempo de juego activo.`);
        continue;
      }

      let detalles = (Array.isArray(partido.statistics) && Array.isArray(partido.events))
        ? { statistics: partido.statistics, events: partido.events }
        : consultarDetallesFixture.leerCache(id);
      if (!detalles) {
        if (!puedeConsultarCobertura(f, ahora)) {
          detalles = {
            statistics: Array.isArray(partido.statistics) ? partido.statistics : [],
            events: Array.isArray(partido.events) ? partido.events : []
          };
        } else {
          const resDet = await consultarDetallesFixture(partido);
          for (const { endpoint, error } of resDet.errores || []) {
            logTestAlertas(`${f.partido}: error consultando ${endpoint}: ${error.message}`);
          }
          if (Array.isArray(resDet?.partido?.statistics) && Array.isArray(resDet?.partido?.events)) {
            detalles = { statistics: resDet.partido.statistics, events: resDet.partido.events };
          } else {
            logTestAlertas(`${f.partido}: faltan estadísticas/eventos recientes.`);
            continue;
          }
        }
      }
      partido = { ...partido, ...detalles };
      infoMin = calcMinuto(partido);
      minuto = infoMin.minuto;
      estadoPartido = capturarEstadoPartido(partido, ahora);
      registro.estadoPartido = estadoPartido;

      const cuotasRoja = cuotasPorId.get(id);
      const notificarRojaSiToca = async (cantRojas) => {
        if (!(cantRojas > 0) || f.alertaRojaEnviada || registro.alertaRojaEnviada) return;
        const gL = partido.goals?.home ?? 0;
        const gV = partido.goals?.away ?? 0;
        const marcadorTxt = `${gL} - ${gV}`;
        const textoRoja = typeof formatearAlertaRoja === 'function'
          ? formatearAlertaRoja({
            partido: f.partido,
            minutoTxt: infoMin.visible || `${minuto}'`,
            marcador: marcadorTxt,
            rojas: cantRojas,
            cuotaFerrari: cuotasRoja?.ferrari ?? null,
            fuenteCuota: cuotasRoja?.fuente ?? null
          })
          : `🚨🟥 <b>PELIGRO · ROJA EN TU FERRARI</b>\n⚽ <b>${f.partido}</b> (${infoMin.visible || `${minuto}'`})`;
        try {
          await bot.sendMessage(MI_CHAT_ID, textoRoja, { parse_mode: 'HTML' });
          registro.alertaRojaEnviada = true;
          registrarLog('PELIGRO_ROJA', {
            fixtureId: id, partido: f.partido, minuto, marcador: marcadorTxt, rojas: cantRojas
          }, { clave: `roja:${id}` });
          logTestAlertas(`${f.partido}: peligro por roja del Ferrari enviado (vigilancia activa).`);
        } catch (errEnvio) {
          registrarLog('ERROR', {
            fixtureId: id, partido: f.partido, origen: 'telegram_roja', mensaje: errEnvio.message
          }, { clave: `err_tg_roja:${id}` });
          logTestAlertas(`${f.partido}: error enviando alerta de roja a Telegram: ${errEnvio.message}`);
        }
      };

      const claveRoja = esLocal ? 'rojasL' : 'rojasV';
      const rojasEventos = Number(estadoPartido?.[claveRoja]) || 0;
      await notificarRojaSiToca(rojasEventos);

      if (!['1H', '2H', 'ET'].includes(estadoCorto)) continue;

      const golesFerrari = esLocal ? partido.goals?.home : partido.goals?.away;
      const golesRival = esLocal ? partido.goals?.away : partido.goals?.home;
      if (![minuto, golesFerrari, golesRival].every(n => Number.isInteger(n) && n >= 0)) continue;
      const golesLocal = partido.goals?.home;
      const golesVisita = partido.goals?.away;
      const marcadorTxt = `${golesLocal} - ${golesVisita}`;
      const marcadorLog = `${golesLocal}-${golesVisita}`;

      const idEquipoFerrari = esLocal ? partido.teams?.home?.id : partido.teams?.away?.id;
      let golesNormalesFerrari = 0;
      let golesPenalFerrari = 0;

      for (const ev of (Array.isArray(partido.events) ? partido.events : [])) {
        if (idEquipoFerrari != null && ev?.type === 'Goal' && ev.team?.id === idEquipoFerrari && !/missed|cancelled|disallowed|own goal/i.test(ev.detail)) {
          if (ev.detail === 'Penalty') golesPenalFerrari++;
          else golesNormalesFerrari++;
        }
      }

      const estadisticas = estadisticasParaAlertas(partido);
      if (estadisticas || puedeConsultarCobertura(f, ahora)) {
        registro.cobertura = { disponible: Boolean(estadisticas), comprobadaEn: ahora };
      }

      let statsLimpias;
      if (!estadisticas) {
        statsLimpias = {
          sinEstadisticas: true,
          tarjetasRojasFerrari: rojasEventos
        };
      } else {
        if (!estadoPartido?.eventosDisponibles) {
          logTestAlertas(`${f.partido}: eventos no disponibles; no se evalúa la alerta para evitar contar mal los goles de penal.`);
          continue;
        }

        const sFerrari = esLocal ? estadisticas.local : estadisticas.visita;
        const sRival = esLocal ? estadisticas.visita : estadisticas.local;
        const rojas = extraerStat(sFerrari, 'Red Cards');
        if (rojas === null && (!estadoPartido?.eventosDisponibles || MODO_TEST_ALERTAS)) {
          logTestAlertas(`${f.partido}: no se conoce el número de tarjetas rojas del Ferrari; no se evalúa la alerta.`);
          continue;
        }

        const rojasTotal = Math.max(rojas ?? 0, rojasEventos);
        await notificarRojaSiToca(rojasTotal);

        statsLimpias = {
          rematesPuertaFerrari: extraerStat(sFerrari, 'Shots on Goal'),
          rematesTotalesFerrari: extraerStat(sFerrari, 'Total Shots'),
          rematesTotalesRival: extraerStat(sRival, 'Total Shots'),
          cornersFerrari: extraerStat(sFerrari, 'Corner Kicks'),
          posesionFerrari: extraerStat(sFerrari, 'Ball Possession'),
          tarjetasRojasFerrari: rojas === null && rojasEventos === 0 ? null : rojasTotal,
          xgFerrari: leerXg(sFerrari),
          golesNormalesFerrari,
          golesPenalFerrari
        };
      }

      registrarLog('EVALUACION', {
        fixtureId: id, partido: f.partido, minuto, marcador: marcadorLog,
        cuotas: cuotasPorId.get(id) || null, stats: statsLimpias
      }, { clave: `eval:${id}` });

      const actual = cargarFerraris()[id];
      if (!ferrariActivo(actual) || actual.fecha !== f.fecha || actual.lado !== f.lado || actual.nivel !== f.nivel) continue;

      const cuotas = cuotasPorId.get(id) || { ferrari: null, underdog: null, fuente: null };
      const evaluaciones = evaluarEscenariosDinamico(actual, minuto, golesFerrari, golesRival, cuotas, statsLimpias);
      const ultimasPrevias = actual.ultimasAlertas || {};
      const enviadasMap = actual.alertasEnviadas || {};
      const minutoTxt = infoMin.visible || `${minuto}'`;

      for (const ev of evaluaciones) {
        if (ev.motivo) {
          if (MODO_TEST_ALERTAS) logTestAlertas(`${f.partido}: ${ev.esc.id} descartada: ${ev.motivo}.`);
          registrarLog('DESCARTE', {
            fixtureId: id, partido: f.partido, escenario: ev.esc.id, motivo: ev.motivo,
            minuto, marcador: marcadorLog
          }, { clave: `${id}:${ev.esc.id}` });
          continue;
        }

        const decision = decidirEnvio(ev, {
          modo: cfgGlobal.modo,
          umbral: cfgGlobal.umbral,
          previo: ultimasPrevias[ev.esc.id] || null,
          enviada: Boolean(enviadasMap[ev.esc.id]),
          ahora
        });

        if (!decision.enviar) {
          if (decision.motivo !== 'esperando intervalo de 2 min' && decision.motivo !== 'ya enviada') {
            if (MODO_TEST_ALERTAS) logTestAlertas(`${f.partido}: ${ev.esc.id} descartada: ${decision.motivo}.`);
            registrarLog('DESCARTE', {
              fixtureId: id, partido: f.partido, escenario: ev.esc.id, motivo: decision.motivo,
              minuto, marcador: marcadorLog,
              statsPct: ev.statsInfo?.pct, cuotaPct: ev.cuotaInfo?.pct
            }, { clave: `${id}:${ev.esc.id}` });
          }
          continue;
        }

        const fuenteCuota = cuotas.fuente || (ev.cuotaInfo.valor != null ? 'API-Football' : null);
        const posTxt = typeof textoPosicionFerrari === 'function' ? textoPosicionFerrari(actual) : null;
        const msgHtml = formatearAlertaDinamica({
          nivel: decision.nivel,
          esc: ev.esc,
          partido: f.partido,
          minutoTxt,
          marcador: marcadorTxt,
          cuotaInfo: ev.cuotaInfo,
          fuenteCuota,
          statsInfo: ev.statsInfo,
          rojas: ev.rojas,
          posicionTxt: posTxt
        });

        const filaOperacion = typeof construirFilaBotonesOperacion === 'function'
          ? construirFilaBotonesOperacion(f.fixtureId, ev.esc.id, actual.operaciones?.[ev.esc.id] || null)
          : [
              { text: `✅ Marcar ${ev.esc.id} ABIERTA`, callback_data: `OP_${f.fixtureId}_${ev.esc.id}_ABIERTA` },
              { text: `🔒 Marcar ${ev.esc.id} CERRADA`, callback_data: `OP_${f.fixtureId}_${ev.esc.id}_CERRADA` }
            ];
        const botonesAlerta = [
          filaOperacion,
          [
            { text: `🔇 Silenciar ${ev.esc.id}`, callback_data: `SIL_${f.fixtureId}_${ev.esc.id}` }
          ]
        ];
        const ladoObjetivo = (ev.esc.mercadoObjetivo === 'FERRARI') === esLocal ? 'h' : 'a';
        const boton = botonEscalera(f.fixtureId, ladoObjetivo);
        if (boton) botonesAlerta.unshift(boton);

        try {
          await bot.sendMessage(MI_CHAT_ID, msgHtml, {
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard: botonesAlerta }
          });
          const esAlerta = decision.nivel === 'ALERTA' || decision.nivel === 'ALERTA_SIN_STATS';
          if (esAlerta) registro.alertas.push(ev.esc.id);
          registro.ultimasAlertas[ev.esc.id] = { ts: ahora, nivel: decision.nivel, completa: ev.completa };
          registrarLog(esAlerta ? 'ALERTA' : 'RADAR', {
            fixtureId: id, partido: f.partido, escenario: ev.esc.id, nivel: decision.nivel,
            minuto, marcador: marcadorLog,
            cuota: ev.cuotaInfo.valor, fuenteCuota,
            statsPct: ev.statsInfo?.pct, cuotaPct: ev.cuotaInfo?.pct, stats: statsLimpias
          });
          logTestAlertas(`${f.partido}: ${decision.nivel} ${ev.esc.id} enviada a Telegram.`);
        } catch (errEnvio) {
          registrarLog('ERROR', {
            fixtureId: id, partido: f.partido, escenario: ev.esc.id,
            origen: 'telegram_alerta', mensaje: errEnvio.message
          }, { clave: `err_tg:${id}:${ev.esc.id}` });
          logTestAlertas(`${f.partido}: error enviando ${ev.esc.id} a Telegram: ${errEnvio.message}`);
        }
      }
    } catch (err) {
      registrarLog('ERROR', { partido: f.partido, mensaje: err.message });
      logTestAlertas(`Error vigilando ${f.partido}: ${err.message}`);
    }
  }
  if (estadosActualizados.size) {
    const actuales = cargarFerraris();
    let guardar = false;
    let cerroAlguno = false;
    for (const [id, { f, estadoPartido, alertas, ultimasAlertas, alertaRojaEnviada, cobertura, leagueId, homeTeamId, awayTeamId }] of estadosActualizados) {
      const actual = actuales[id];
      if (!actual || actual.fixtureId !== id || actual.fecha !== f.fecha || actual.lado !== f.lado || actual.nivel !== f.nivel) continue;
      if (actual.leagueId == null && leagueId != null) actual.leagueId = leagueId;
      if (actual.homeTeamId == null && homeTeamId != null) actual.homeTeamId = homeTeamId;
      if (actual.awayTeamId == null && awayTeamId != null) actual.awayTeamId = awayTeamId;
      if (estadoPartido) {
        actual.ultimoEstado = estadoPartido;
        cacheLiveHeader.set(id, { ts: estadoPartido.actualizadoEn, data: estadoPartido });
      }
      if (cobertura) actual.coberturaAlertas = cobertura;
      if (f.finalizado) { actual.finalizado = true; cerroAlguno = true; }
      if (f.estadoCierre) actual.estadoCierre = f.estadoCierre;
      if (f.cierreVigilancia) { actual.cierreVigilancia = f.cierreVigilancia; cerroAlguno = true; }
      if (alertaRojaEnviada) actual.alertaRojaEnviada = true;
      if (ultimasAlertas && Object.keys(ultimasAlertas).length) {
        actual.ultimasAlertas ||= {};
        Object.assign(actual.ultimasAlertas, ultimasAlertas);
      }
      if (alertas.length) {
        actual.alertasEnviadas ||= {};
        for (const alertaId of alertas) actual.alertasEnviadas[alertaId] = true;
      }
      guardar = true;
    }
    if (guardar) guardarFerraris(actuales);
    if (cerroAlguno && typeof refrescarSuscripcionesPolymarket === 'function') {
      refrescarSuscripcionesPolymarket();
    }
  }
  } finally {
    vigilanciaEnCurso = false;
  }
}

const revisarCierres = crearRevisionCierres({ cargar: cargarFerraris, guardar: guardarFerraris,
  consultar: consultarApiFootball, capturar: capturarEstadoPartido, estaEnPausa: () => Boolean(controlCuota.pausaHasta) });
async function vigilarCierres() {
  if (vigilanciaEnCurso) return;
  vigilanciaEnCurso = true;
  try {
    for (const f of await revisarCierres()) {
      cacheLiveHeader.delete(f.fixtureId);
      logTestAlertas(`${f.partido}: retirado de la lista activa (${f.estadoCierre}).`);
    }
  } catch (err) {
    if (!(err instanceof CuotaDiariaAgotada)) {
      logVigilancia.registrar('ERROR', { origen: 'cierres', mensaje: err.message }, { clave: 'err_cierres' });
      logTestAlertas(`Error revisando cierres: ${err.message}`);
    }
  } finally {
    vigilanciaEnCurso = false;
  }
}
const ARCHIVO_VINCULOS_MAGIC = typeof ARCHIVO_VINCULOS_MAGIC_RUTA === 'string'
  ? ARCHIVO_VINCULOS_MAGIC_RUTA
  : './vinculosMagic.json';
const LEAGUE_MAP = Object.freeze({
  'premier-league': 39,
  'english-premier-league': 39,
  'la-liga': 140,
  'spanish-la-liga': 140,
  'serie-a': 135,
  'italian-serie-a': 135,
  'bundesliga': 78,
  'german-bundesliga': 78,
  'ligue-1': 61,
  'french-ligue-1': 61,
  'champions-league': 2,
  'uefa-champions-league': 2,
  'europa-league': 3,
  'uefa-europa-league': 3,
  'conference-league': 848,
  'uefa-europa-conference-league': 848,
  'eredivisie': 88,
  'dutch-eredivisie': 88,
  'primeira-liga': 94,
  'portuguese-primeira-liga': 94,
  'mls': 253,
  'major-league-soccer': 253
});

function cargarVinculosMagic() {
  if (!fs.existsSync(ARCHIVO_VINCULOS_MAGIC)) {
    return { matches: {}, estados: {}, team_aliases: {} };
  }
  const datos = JSON.parse(fs.readFileSync(ARCHIVO_VINCULOS_MAGIC, 'utf8'));
  return {
    matches: datos?.matches && typeof datos.matches === 'object' ? datos.matches : {},
    estados: datos?.estados && typeof datos.estados === 'object' ? datos.estados : {},
    team_aliases: datos?.team_aliases && typeof datos.team_aliases === 'object' ? datos.team_aliases : {},
    ...(datos?.triples && typeof datos.triples === 'object' ? { triples: datos.triples } : {}),
    ...(datos?.estados_triple && typeof datos.estados_triple === 'object' ? { estados_triple: datos.estados_triple } : {}),
    ...(datos?.tokens && typeof datos.tokens === 'object' ? { tokens: datos.tokens } : {})
  };
}

function guardarVinculosMagic(datos) {
  fs.writeFileSync(ARCHIVO_VINCULOS_MAGIC, JSON.stringify(datos, null, 2));
}

function normalizeTeamName(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(fc|cf|sc|ac|cd|afc|club|deportivo|real|atletico|united|city|sporting)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolverLeagueIdMagic(mmEvent) {
  const crudo = String(mmEvent?.competition_slug || mmEvent?.league || mmEvent?.competition_name || '').trim();
  if (!crudo) return null;
  const directo = crudo.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(LEAGUE_MAP, directo)) return LEAGUE_MAP[directo];
  const slug = directo
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return Object.prototype.hasOwnProperty.call(LEAGUE_MAP, slug) ? LEAGUE_MAP[slug] : null;
}

function similitudEquipos(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 100;
  const maxLen = Math.max(a.length, b.length);
  return ((maxLen - distanciaLevenshtein(a, b)) / maxLen) * 100;
}

function coincideAliasEquipo(teamId, nombreNorm, teamAliases) {
  if (teamId == null || !nombreNorm) return false;
  const lista = teamAliases?.[String(teamId)];
  return Array.isArray(lista) && lista.some(alias => normalizeTeamName(alias) === nombreNorm);
}

function agregarAliasEquipo(vinculos, teamId, nombreOriginal) {
  if (teamId == null) return false;
  const norm = normalizeTeamName(nombreOriginal);
  if (!norm) return false;
  const clave = String(teamId);
  vinculos.team_aliases ||= {};
  const lista = Array.isArray(vinculos.team_aliases[clave]) ? vinculos.team_aliases[clave] : [];
  if (lista.some(alias => normalizeTeamName(alias) === norm)) return false;
  lista.push(norm);
  vinculos.team_aliases[clave] = lista;
  return true;
}

function obtenerTimestampMsFixture(afFixture) {
  if (Number.isFinite(afFixture?.fixture?.timestamp)) return afFixture.fixture.timestamp * 1000;
  return Date.parse(afFixture?.fixture?.date);
}

function formatearHoraUtc(fechaMs) {
  return Number.isFinite(fechaMs)
    ? new Date(fechaMs).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
    : 'Hora UTC desconocida';
}

function findCandidateFixtures(mmEvent, afFixtures, teamAliases = cargarVinculosMagic().team_aliases) {
  const mmStartMs = Date.parse(mmEvent?.start_time);
  if (!Number.isFinite(mmStartMs) || !Array.isArray(afFixtures)) return [];

  const leagueId = resolverLeagueIdMagic(mmEvent);
  const mmHomeNorm = normalizeTeamName(mmEvent?.home);
  const mmAwayNorm = normalizeTeamName(mmEvent?.away);

  const candidatos = [];
  for (const afFixture of afFixtures) {
    const afStartMs = obtenerTimestampMsFixture(afFixture);
    if (!Number.isFinite(afStartMs) || Math.abs(afStartMs - mmStartMs) > 900 * 1000) continue;
    if (leagueId !== null && afFixture?.league?.id !== leagueId) continue;

    const homeScore = coincideAliasEquipo(afFixture?.teams?.home?.id, mmHomeNorm, teamAliases)
      ? 100
      : similitudEquipos(mmHomeNorm, normalizeTeamName(afFixture?.teams?.home?.name));
    const awayScore = coincideAliasEquipo(afFixture?.teams?.away?.id, mmAwayNorm, teamAliases)
      ? 100
      : similitudEquipos(mmAwayNorm, normalizeTeamName(afFixture?.teams?.away?.name));
    const score = (homeScore + awayScore) / 2;

    if (score >= 55 || leagueId !== null) {
      candidatos.push({ fixture: afFixture, score, homeScore, awayScore, leagueMatched: leagueId !== null });
    }
  }

  return candidatos.sort((a, b) => b.score - a.score);
}

function resumirCandidatoMagic(candidato) {
  const f = candidato.fixture;
  return {
    fixtureId: f?.fixture?.id,
    homeId: f?.teams?.home?.id ?? null,
    awayId: f?.teams?.away?.id ?? null,
    homeName: f?.teams?.home?.name || 'Local',
    awayName: f?.teams?.away?.name || 'Visitante',
    liga: f?.league?.name || 'Liga',
    fechaMs: obtenerTimestampMsFixture(f),
    score: Number(candidato.score.toFixed(2))
  };
}

function sincronizarFerrariConMatch(afFixtureId, mmEvent) {
  const ferraris = cargarFerraris();
  const ferrari = ferraris[String(afFixtureId)];
  if (!ferrari || typeof ferrari.fixtureId !== 'number') return;
  ferrari.magicEventId = String(mmEvent.event_id);
  const manual = crearVinculoManual(mmEvent, ferrari);
  if (manual) ferrari.vinculoManual = manual;
  guardarFerraris(ferraris);
}

function registrarMatchConfirmado(vinculos, mmEvent, afFixture, { agregarAliases = false } = {}) {
  const mmEventId = String(mmEvent.event_id);
  const afFixtureId = Number(afFixture?.fixture?.id ?? afFixture?.fixtureId);
  const local = afFixture?.teams?.home?.name || afFixture?.homeName || 'Local';
  const visita = afFixture?.teams?.away?.name || afFixture?.awayName || 'Visitante';
  const homeId = afFixture?.teams?.home?.id ?? afFixture?.homeId ?? null;
  const awayId = afFixture?.teams?.away?.id ?? afFixture?.awayId ?? null;

  vinculos.matches ||= {};
  vinculos.matches[mmEventId] = {
    magicMarketsEventId: mmEventId,
    apiFootballFixtureId: afFixtureId,
    partidoMagic: `${mmEvent.home || ''} vs ${mmEvent.away || ''}`.trim(),
    partidoApiFootball: `${local} vs ${visita}`,
    actualizadoEn: Date.now()
  };
  if (vinculos.estados?.[mmEventId]) delete vinculos.estados[mmEventId];

  if (agregarAliases) {
    agregarAliasEquipo(vinculos, homeId, mmEvent.home);
    agregarAliasEquipo(vinculos, awayId, mmEvent.away);
  }
  sincronizarFerrariConMatch(afFixtureId, mmEvent);
  return vinculos.matches[mmEventId];
}

function construirCallbackEmparejamiento(vinculos, prefijo, mmEventId, afFixtureId = null) {
  const candidato = afFixtureId == null ? `${prefijo}:${mmEventId}` : `${prefijo}:${mmEventId}:${afFixtureId}`;
  if (Buffer.byteLength(candidato, 'utf8') <= 64) return candidato;
  vinculos.tokens ||= {};
  const token = `t_${Object.keys(vinculos.tokens).length + 1}_${Date.now().toString(36)}`;
  vinculos.tokens[token] = { prefijo, mmEventId, afFixtureId };
  return `match_tok:${token}`;
}

async function vincularEventoMagic(mmEvent, afFixtures) {
  const mmEventId = String(mmEvent?.event_id || '');
  if (!mmEventId) throw new Error('Evento de MagicMarkets sin event_id válido.');

  const vinculos = cargarVinculosMagic();
  if (vinculos.matches[mmEventId]) {
    return { estado: 'matched', automatico: false, match: vinculos.matches[mmEventId] };
  }
  const estadoActual = vinculos.estados[mmEventId]?.estado;
  if (estadoActual === 'pending_manual_match' || estadoActual === 'ignored') {
    return { estado: estadoActual };
  }

  const candidatos = findCandidateFixtures(mmEvent, afFixtures, vinculos.team_aliases);
  if (candidatos.length === 0) {
    return { estado: 'sin_candidatos', candidatos: [] };
  }

  const seguros75 = candidatos.filter(c => c.score >= 75);
  const esMatchSeguro = seguros75.length === 1 ||
    (candidatos[0].score > 85 && (!candidatos[1] || candidatos[1].score < 60));

  if (esMatchSeguro) {
    const match = registrarMatchConfirmado(vinculos, mmEvent, candidatos[0].fixture);
    guardarVinculosMagic(vinculos);
    return { estado: 'matched', automatico: true, match, candidato: candidatos[0] };
  }

  const opciones = candidatos.slice(0, 5);
  const resumidos = opciones.map(resumirCandidatoMagic);
  vinculos.estados[mmEventId] = {
    estado: 'pending_manual_match',
    mmEvent: {
      event_id: mmEventId,
      event_type: mmEvent.event_type || 'normal',
      home: mmEvent.home || '',
      away: mmEvent.away || '',
      start_time: mmEvent.start_time || '',
      competition_name: mmEvent.competition_name || ''
    },
    candidatos: resumidos,
    actualizadoEn: Date.now()
  };

  const escHtml = t => String(t ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const horaMagic = formatearHoraUtc(Date.parse(mmEvent.start_time));
  const texto =
    `🔗 <b>Selección manual de partido</b>\n\n` +
    `MagicMarkets: <b>${escHtml(mmEvent.home)} vs ${escHtml(mmEvent.away)}</b> — ${horaMagic}`;
  const inline_keyboard = resumidos.map(c => [{
    text: `${c.liga} | ${c.homeName} vs ${c.awayName} | ${formatearHoraUtc(c.fechaMs)}`.slice(0, 120),
    callback_data: construirCallbackEmparejamiento(vinculos, 'match_select', mmEventId, c.fixtureId)
  }]);
  inline_keyboard.push([{
    text: '🚫 Ignorar / Ninguno',
    callback_data: construirCallbackEmparejamiento(vinculos, 'match_ignore', mmEventId)
  }]);
  guardarVinculosMagic(vinculos);

  await bot.sendMessage(MI_CHAT_ID, texto, {
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard }
  });
  return { estado: 'pending_manual_match', candidatos: opciones };
}

async function manejarCallbackEmparejamiento(query) {
  let data = String(query?.data || '');
  const escHtml = t => String(t ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  await bot.answerCallbackQuery(query.id).catch(() => {});

  if (data.startsWith('match_tok:')) {
    const vinculosTok = cargarVinculosMagic();
    const entrada = vinculosTok.tokens?.[data.slice('match_tok:'.length)];
    if (!entrada) return;
    data = entrada.afFixtureId == null
      ? `${entrada.prefijo}:${entrada.mmEventId}`
      : `${entrada.prefijo}:${entrada.mmEventId}:${entrada.afFixtureId}`;
  }

  if (data.startsWith('match_ignore:')) {
    const mmEventId = data.slice('match_ignore:'.length);
    const vinculos = cargarVinculosMagic();
    const previo = vinculos.estados[mmEventId];
    vinculos.estados[mmEventId] = {
      estado: 'ignored',
      mmEvent: previo?.mmEvent || null,
      actualizadoEn: Date.now()
    };
    guardarVinculosMagic(vinculos);
    const partido = previo?.mmEvent ? `${previo.mmEvent.home} vs ${previo.mmEvent.away}` : mmEventId;
    return bot.editMessageText(`🚫 Evento ignorado: <b>${escHtml(partido)}</b> (ID: ${escHtml(mmEventId)})`, {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      parse_mode: 'HTML'
    });
  }

  if (!data.startsWith('match_select:')) return;
  const resto = data.slice('match_select:'.length);
  const sep = resto.lastIndexOf(':');
  if (sep <= 0) return;
  const mmEventId = resto.slice(0, sep);
  const afFixtureIdRaw = resto.slice(sep + 1);
  const afFixtureId = Number(afFixtureIdRaw) || afFixtureIdRaw;

  const vinculos = cargarVinculosMagic();
  const pendiente = vinculos.estados[mmEventId];
  const candidato = pendiente?.candidatos?.find(c => String(c.fixtureId) === String(afFixtureId));
  const mmEvent = pendiente?.mmEvent || { event_id: mmEventId };
  const afInfo = candidato || { fixtureId: afFixtureId, homeName: 'Local', awayName: 'Visitante' };

  const match = registrarMatchConfirmado(vinculos, mmEvent, afInfo, { agregarAliases: Boolean(pendiente?.mmEvent && candidato) });
  guardarVinculosMagic(vinculos);

  return bot.editMessageText(
    `✅ Vinculado: ${escHtml(match.partidoApiFootball)} (ID: ${escHtml(afFixtureId)})`,
    {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      parse_mode: 'HTML'
    }
  );
}

const app = express();
app.use(express.json());
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'escalera.html'));
});
app.get('/simuladorEscalera.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'simuladorEscalera.js'));
});
app.get('/health', (req, res) => {
  res.status(200).json({ ok: true, status: 'active', uptime: Math.round(process.uptime()) });
});

let cacheEventosMagic = { ts: 0, lista: null };
let cargaEventosMagic = null;

async function obtenerTodosEventosMagic() {
  if (Date.now() - cacheEventosMagic.ts < 30000) {
    return cacheEventosMagic.lista;
  }
  if (!cargaEventosMagic) {
    cargaEventosMagic = (async () => {
      let lista = null;
      try {
        const signal = AbortSignal.timeout(10000);
        lista = await cargarCatalogoMagic(async params => {
          const urlEv = `https://${MAGIC_HOST}/v2/events/?${params}`;
          const resp = await fetch(urlEv, { headers: { 'X-Api-Key': MAGIC_API_KEY }, signal, redirect: 'error' });
          if (!resp.ok) throw new Error(`MagicMarkets HTTP ${resp.status}`);
          return (await resp.json())?.data;
        });
      } catch { /* El catálogo se marca como no disponible. */ }
      cacheEventosMagic = { ts: Date.now(), lista };
      return lista;
    })().finally(() => { cargaEventosMagic = null; });
  }
  return cargaEventosMagic;
}

const wsPolymarket = crearClienteWsPolymarket({
  avisar: msg => registrarAvisoRed('ws_polymarket', msg, 'ws_poly')
});
let cacheEventosPolymarket = { ts: 0, lista: null };
let cargaEventosPolymarket = null;

async function obtenerTodosEventosPolymarket() {
  if (Date.now() - cacheEventosPolymarket.ts < 60000 && cacheEventosPolymarket.lista) {
    return cacheEventosPolymarket.lista;
  }
  if (!cargaEventosPolymarket) {
    cargaEventosPolymarket = (async () => {
      let lista = null;
      try {
        const signal = AbortSignal.timeout(10000);
        lista = await cargarCatalogoPolymarket(async params => {
          const url = `https://gamma-api.polymarket.com/events?${params}`;
          const resp = await fetch(url, { signal, redirect: 'error' });
          if (!resp.ok) throw new Error(`Polymarket Gamma HTTP ${resp.status}`);
          return resp.json();
        });
      } catch { /* Catálogo de Polymarket temporalmente no disponible. */ }
      cacheEventosPolymarket = { ts: Date.now(), lista };
      return lista;
    })().finally(() => { cargaEventosPolymarket = null; });
  }
  return cargaEventosPolymarket;
}

const coordinadorTriple = crearCoordinadorVinculacionTriple({
  cargarFerraris,
  guardarFerraris,
  cargarVinculos: cargarVinculosMagic,
  guardarVinculos: guardarVinculosMagic,
  obtenerEventosMagic: obtenerTodosEventosMagic,
  obtenerEventosPolymarket: obtenerTodosEventosPolymarket,
  obtenerPartidosDia: consultarPartidosDia,
  wsPolymarket,
  bot,
  chatAutorizado: MI_CHAT_ID
});

function leerCuotasPolymarket1X2(ferrari) {
  return ferrari?.polymarket?.tokens ? wsPolymarket.leerCuotas1X2(ferrari.polymarket.tokens) : null;
}

function leerCuotasPolymarketEnVivo(ferrari) {
  return ferrari?.polymarket?.tokens
    ? wsPolymarket.leerCuotasFerrari(ferrari.polymarket.tokens, ferrari.lado === 'LOCAL')
    : null;
}

async function resolverMagicEventIdFerrari(ferrari) {
  if (ferrari?.magicEventId) return String(ferrari.magicEventId);
  const eventosMagic = await obtenerTodosEventosMagic();
  if (!Array.isArray(eventosMagic)) return null;
  const vinculo = resolverVinculoEscalera(eventosMagic, ferrari);
  return vinculo?.eventId ? String(vinculo.eventId) : null;
}

async function leerCuotasMagic1X2(ferrari, { exigirEnVivo = false } = {}) {
  const eventId = await resolverMagicEventIdFerrari(ferrari);
  if (!eventId) return null;
  return consultaCuotasMagic.consultar1X2(eventId, { exigirEnVivo });
}

async function leerCuotasMagicEnVivo(ferrari) {
  const eventId = await resolverMagicEventIdFerrari(ferrari);
  if (!eventId) return null;
  return consultaCuotasMagic.consultarFerrari(eventId, ferrari.lado === 'LOCAL', { exigirEnVivo: true });
}

function refrescarSuscripcionesPolymarket() {
  return coordinadorTriple.sincronizarSuscripciones();
}

function sincronizarVinculosActivos(elegibles) {
  return coordinadorTriple.vincularLista(elegibles);
}

function programarVinculacionTriple(ferrari) {
  if (!ferrari) return;
  coordinadorTriple.vincularLista([ferrari]).catch(err => {
    registrarAvisoRed('vinculacion_triple', `${ferrari.partido}: ${err.message}`);
  });
}

function manejarCallbackTriple(query) {
  return coordinadorTriple.manejarCallbackTriple(query);
}

app.get('/api/mercados', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const eventosMagic = await obtenerTodosEventosMagic();
  const ferraris = cargarFerraris();
  const porId = new Map((eventosMagic || []).map(e => [String(e.event_id), e]));
  const fijados = Object.values(ferraris)
    .filter(f => typeof f.fixtureId === 'number' ? ferrariActivo(f) : f.magicEventId)
    .map(f => {
      const vinculo = typeof f.fixtureId === 'number' ? resolverVinculoEscalera(eventosMagic, f)
        : { eventId: porId.has(String(f.magicEventId)) ? f.magicEventId : null, motivo: 'Mercado no disponible' };
      return {
        fixtureId: f.fixtureId,
        eventId: vinculo.eventId,
        motivo: vinculo.eventId ? null : vinculo.motivo,
        partido: f.partido,
        lado: f.lado === 'LOCAL' ? 'h' : 'a',
        nivel: f.nivel || 'TRADING',
        polymarket: f.polymarket ? { eventId: f.polymarket.eventId, slug: f.polymarket.slug } : null
      };
    });

  const catalogo = filtrarCatalogo(eventosMagic || [], q).map(e => ({
    eventId: e.event_id, partido: e.event_name, liga: e.competition_name, enVivo: e.ir_status === 'in_running'
  }));
  const cerrados = new Set(Object.values(ferraris)
    .filter(f => partidoTerminado(f.estadoCierre) || partidoTerminado(f.ultimoEstado?.estado))
    .map(f => resolverVinculoEscalera(eventosMagic, f).eventId).filter(Boolean).map(String));
  const idsManuales = Array.isArray(req.query.manual) ? req.query.manual : [req.query.manual];
  const manualesNoDisponibles = eventosMagic === null ? [] : idsManuales.filter(id =>
    typeof id === 'string' && (!porId.has(id) || cerrados.has(id)));
  res.json({ mercados: fijados, catalogo: catalogo.filter(e => q.trim().length >= 2 || !cerrados.has(String(e.eventId))),
    catalogoDisponible: eventosMagic !== null, manualesNoDisponibles });
});

app.post('/api/mercados/fijar', (req, res) => {
  const { eventId, partido } = req.body;
  const ferraris = cargarFerraris();
  if (Object.values(ferraris).some(f => typeof f.fixtureId === 'number' && String(f.magicEventId) === String(eventId))) {
    return res.json({ ok: true });
  }
  const key = 'M_' + String(eventId).replace(/[^a-zA-Z0-9]/g, '_');
  ferraris[key] = {
    fixtureId: key,
    magicEventId: eventId,
    partido: partido,
    equipoFerrari: partido.split(' vs').at(0),
    lado: 'LOCAL',
    nivel: 'TRADING',
    operaciones: {},
    alertasEnviadas: {}
  };
  guardarFerraris(ferraris);
  res.json({ ok: true });
});

app.post('/api/mercados/borrar', (req, res) => {
  const { fixtureId } = req.body;
  const ferraris = cargarFerraris();
  if (ferraris[fixtureId]) {
    delete ferraris[fixtureId];
    guardarFerraris(ferraris);
  }
  res.json({ ok: true });
});
app.get('/api/libro', async (req, res) => {
  const { eventId, lado, fixtureId, modo } = req.query;
  const modoReal = modo === 'REAL';
  try {
    const eventosMagic = await obtenerTodosEventosMagic();
    if (!eventosMagic) return res.status(503).json({ mensaje: 'Catálogo de MagicMarkets no disponible' });
    const evMagicActual = eventosMagic.find(e => String(e.event_id) === String(eventId));
    const info = resolverFerrariEscalera(evMagicActual, Object.values(cargarFerraris()), fixtureId, eventosMagic);
    if (!evMagicActual) {
      return res.status(404).json({ mensaje: 'Sin mercado verificado' });
    }
    const urlOffers = ['https', '://', MAGIC_HOST, '/v2/offers/?sport=fb&event_id=', encodeURIComponent(eventId)].join('');
    let resOf;
    let resOrd = null;
    let resBal = null;
    if (modoReal) {
      const urlOrders = ['https', '://', MAGIC_HOST, '/v2/orders/?sport=fb&event_id=', encodeURIComponent(eventId)].join('');
      const urlBalance = ['https', '://', MAGIC_HOST, '/v2/balance/'].join('');
      [resOf, resOrd, resBal] = await Promise.all([
        fetch(urlOffers, { headers: { 'X-Api-Key': MAGIC_API_KEY } }),
        fetch(urlOrders, { headers: { 'X-Api-Key': MAGIC_API_KEY } }).catch(() => null),
        fetch(urlBalance, { headers: { 'X-Api-Key': MAGIC_API_KEY } }).catch(() => null)
      ]);
    } else {
      resOf = await fetch(urlOffers, { headers: { 'X-Api-Key': MAGIC_API_KEY } });
    }
    if (!resOf.ok) return res.status(502).json({ mensaje: 'Mercado no disponible' });

    const jsonOf = await resOf.json();
    if (!Array.isArray(jsonOf.data)) return res.status(502).json({ mensaje: 'Mercado no disponible' });
    let balance = '--';
    if (modoReal && resBal?.ok) {
      const jsonBal = await resBal.json().catch(() => null);
      const balNum = Number(jsonBal?.data?.balance?.[1]);
      if (Number.isFinite(balNum)) balance = balNum.toFixed(2);
    }
    const mercados = (jsonOf.data || []).filter(m => m.market_type === 'wdw');
    const enVivoMagic = mercados.some(m => m.in_running === true);

    const estado = recuperarEstadoEscalera(info, cacheLiveHeader, Boolean(controlCuota.pausaHasta));
    const liveInfo = {
      liga: (evMagicActual.competition_name || 'FÚTBOL').toUpperCase(),
      local: evMagicActual.home,
      visita: evMagicActual.away,
      golesL: null, golesV: null, minuto: enVivoMagic ? 'LIVE' : 'PRE',
      ...estado,
      hayDatos: Boolean(estado),
      cierreVigilancia: info?.cierreVigilancia || null
    };

    const matched = [];
    const unmatched = [];
    const mapaUnmatched = new Map();
    if (modoReal && resOrd?.ok) {
      const jsonOrd = await resOrd.json().catch(() => null);
      for (const ord of Array.isArray(jsonOrd?.data) ? jsonOrd.data : []) {
        const [tipo, sel] = String(ord?.bet_type || '').split(',');
        const cuotaOrd = Number(ord?.price);
        if (!['for', 'against'].includes(tipo) || !['h', 'd', 'a'].includes(sel) || !Number.isFinite(cuotaOrd) || cuotaOrd <= 1) {
          continue;
        }
        const mStake = Number(ord?.matched_stake?.[1] || 0);
        const totalStake = Number(ord?.stake?.[1] || 0);
        const uRaw = ord?.unmatched_stake?.[1] != null
          ? Number(ord.unmatched_stake[1])
          : (['open', 'unmatched', 'partial', 'pending'].includes(String(ord?.status || '').toLowerCase())
            ? Math.max(0, totalStake - mStake)
            : 0);
        const uStake = Number.isFinite(uRaw) && uRaw > 0 ? Math.round(uRaw * 100) / 100 : 0;
        const ordId = ord?.order_id ?? ord?.id ?? null;

        if (mStake > 0) {
          matched.push({ id: ordId, lado: sel, tipo, cuota: cuotaOrd, ejecutado: Math.round(mStake * 100) / 100 });
        }
        if (uStake > 0) {
          unmatched.push({ id: ordId, lado: sel, tipo, cuota: cuotaOrd, pendiente: uStake });
          if (sel === lado) {
            mapaUnmatched.set(cuotaOrd, Math.round(((mapaUnmatched.get(cuotaOrd) || 0) + uStake) * 100) / 100);
          }
        }
      }
    }

    const ticks = [];
    const agregarRango = (ini, fin, paso) => {
      for (let v = ini; v < fin - 0.0001; v += paso) ticks.push(Number(v.toFixed(2)));
    };
    agregarRango(1.01, 2.00, 0.01);
    agregarRango(2.00, 3.00, 0.02);
    agregarRango(3.00, 4.00, 0.05);
    agregarRango(4.00, 6.00, 0.10);
    agregarRango(6.00, 10.0, 0.20);
    agregarRango(10.0, 20.0, 0.50);
    agregarRango(20.0, 30.0, 1.00);
    agregarRango(30.0, 50.0, 2.00);
    agregarRango(50.0, 100.0, 5.00);
    agregarRango(100.0, 1010.0, 10.00);

        const listaFor = mercados.find(m => m.bet_type === 'for,' + lado)?.price_list || [];
    const listaAgainst = mercados.find(m => m.bet_type === 'against,' + lado)?.price_list || [];

    const mapaCuotas = new Map();
    ticks.forEach(c => mapaCuotas.set(c, { cuota: c, backLiq: 0, layLiq: 0, unmatched: mapaUnmatched.get(c) || 0 }));

    // 1. Liquidez directa en BACK (Azul)
    listaFor.forEach(p => {
      const c = Number(p.effective.price);
      const liq = Math.round(p.effective.max?.at(1) || 0);
      const prev = mapaCuotas.get(c) || { cuota: c, backLiq: 0, layLiq: 0, unmatched: 0 };
      prev.backLiq += liq;
      mapaCuotas.set(c, prev);
    });

 const mejorAzul = listaFor.length > 0 ? Math.max(...listaFor.map(p => Number(p.effective.price))) : 1.01;
 const topeRosaValido = mejorAzul * 1.45;

 // 2. Liquidez directa en LAY (Rosa) cercana al precio real del mercado
 listaAgainst.forEach(p => {
   const c = Number(p.effective.price);
   if (c <= mejorAzul || c > topeRosaValido) return;
   const liq = Math.round(p.effective.max?.at(1) || 0);
   const prev = mapaCuotas.get(c) || { cuota: c, backLiq: 0, layLiq: 0, unmatched: 0 };
   prev.layLiq += liq;
   mapaCuotas.set(c, prev);
 });

        // 3. Liquidez cruzada sintética en LAY (Rosa) combinando los otros dos resultados
    const otrosLados = ['h', 'd', 'a'].filter(x => x !== lado);
     const ofOtro1 = [...(mercados.find(m => m.bet_type === 'for,' + otrosLados.at(0))?.price_list || [])]
   .sort((a, b) => Number(b.effective.price) - Number(a.effective.price));
 const ofOtro2 = [...(mercados.find(m => m.bet_type === 'for,' + otrosLados.at(1))?.price_list || [])]
   .sort((a, b) => Number(b.effective.price) - Number(a.effective.price));

    if (ofOtro1.length > 0 && ofOtro2.length > 0) {
      const ajustarATick = (val) => {
        let cercano = ticks.at(0);
        for (const t of ticks) { if (t >= val - 0.0001) { cercano = t; break; } }
        return cercano;
      };

      const n1 = Math.min(5, ofOtro1.length);
      const n2 = Math.min(5, ofOtro2.length);
      for (let i = 0; i < n1; i++) {
        for (let j = 0; j < n2; j++) {
          const p1 = Number(ofOtro1.at(i).effective.price);
          const l1 = Number(ofOtro1.at(i).effective.max?.at(1) || 0);
          const p2 = Number(ofOtro2.at(j).effective.price);
          const l2 = Number(ofOtro2.at(j).effective.max?.at(1) || 0);

          const probSuma = (1 / p1) + (1 / p2);
          if (probSuma > 0.01 && probSuma < 0.999) {
            const cuotaSintetica = 1 / (1 - probSuma);
            const tickExacto = ajustarATick(cuotaSintetica);
            const liqCruzada = Math.round(Math.min(l1 * p1, l2 * p2) / tickExacto);

            if (liqCruzada > 0 && mapaCuotas.has(tickExacto)) {
              const prev = mapaCuotas.get(tickExacto);
              prev.layLiq = Math.max(prev.layLiq, liqCruzada);
              mapaCuotas.set(tickExacto, prev);
            }
          }
        }
      }
    }

    const filas = Array.from(mapaCuotas.values()).sort((a, b) => b.cuota - a.cuota);
    const cuotasPoly = typeof leerCuotasPolymarket1X2 === 'function' && info ? leerCuotasPolymarket1X2(info) : null;
    res.json({
      liveInfo, balance, filas, matched, unmatched,
      ...(cuotasPoly ? { polymarket: cuotasPoly } : {}),
      ...(info?.simResetTs ? { simResetTs: info.simResetTs } : {})
    });
      } catch (e) {
    res.json({ liveInfo: null, balance: '--', filas: [], matched: [], unmatched: [] });
  }
});

app.post('/api/orden', async (req, res) => {
  const { eventId, betType, cuota, monto } = req.body || {};
  const betTypesValidos = ['for,h', 'for,d', 'for,a', 'against,h', 'against,d', 'against,a'];
  const cuotaNum = Number(cuota);
  const montoNum = Math.round(Number(monto) * 100) / 100;
  const maxStake = Number(process.env.ESCALERA_MAX_STAKE_USDT) || 100;
  if (!eventId || typeof eventId !== 'string' || !betTypesValidos.includes(betType) ||
      !Number.isFinite(cuotaNum) || cuotaNum <= 1.01 ||
      !Number.isFinite(montoNum) || montoNum < 1 || montoNum > maxStake) {
    return res.status(400).json({
      ok: false,
      mensaje: `⚠️ Orden inválida (mín. 1.00 USDT, máx. ${maxStake} USDT).`
    });
  }
  try {
    const urlOrden = ['https', '://', MAGIC_HOST, '/v2/orders/'].join('');
    const resp = await fetch(urlOrden, {
      method: 'POST',
      headers: { 'X-Api-Key': MAGIC_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sport: 'fb', event_id: eventId, market_type: 'wdw', bet_type: betType, price: cuotaNum, stake: ['USDT', montoNum] })
    });
    const resultado = await resp.json().catch(() => ({}));
    if (typeof logVigilancia !== 'undefined' && typeof logVigilancia.registrar === 'function') {
      logVigilancia.registrar('ORDEN_REAL', {
        eventId, betType, cuota: cuotaNum, monto: montoNum, ok: resp.ok
      });
    }
    res.status(resp.ok ? 200 : 400).json({
      ok: resp.ok,
      mensaje: resp.ok ? `✅ REAL ${betType} $${montoNum.toFixed(2)} @ ${cuotaNum}` : `⚠️ ${JSON.stringify(resultado)}`,
      orden: resultado
    });
  } catch (e) {
    res.status(502).json({ ok: false, mensaje: `⚠️ Error: ${e.message}` });
  }
});

app.post('/api/cancelar', async (req, res) => {
  const { eventId, orderId } = req.body || {};
  if (!eventId || typeof eventId !== 'string') {
    return res.status(400).json({ ok: false, mensaje: '⚠️ Falta eventId.' });
  }
  try {
    const urlCancel = ['https', '://', MAGIC_HOST, '/v2/orders/cancel/'].join('');
    const payload = orderId ? { sport: 'fb', event_id: eventId, order_id: orderId } : { sport: 'fb', event_id: eventId };
    const resp = await fetch(urlCancel, {
      method: 'POST',
      headers: { 'X-Api-Key': MAGIC_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const resultado = await resp.json().catch(() => ({}));
    res.status(resp.ok ? 200 : 400).json({
      ok: resp.ok,
      mensaje: resp.ok ? '🗑️ Pendientes canceladas' : `⚠️ ${JSON.stringify(resultado)}`
    });
  } catch (e) {
    res.status(502).json({ ok: false, mensaje: `⚠️ Error: ${e.message}` });
  }
});

app.post('/api/terminator', async (req, res) => {
  const { eventId } = req.body;
  try {
    const urlCancel = ['https', '://', MAGIC_HOST, '/v2/orders/cancel/'].join('');
    await fetch(urlCancel, {
      method: 'POST',
      headers: { 'X-Api-Key': MAGIC_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sport: 'fb', event_id: eventId })
    });

    const urlOrders = ['https', '://', MAGIC_HOST, '/v2/orders/?sport=fb&event_id=', encodeURIComponent(eventId)].join('');
    const urlOffers = ['https', '://', MAGIC_HOST, '/v2/offers/?sport=fb&event_id=', encodeURIComponent(eventId)].join('');
    const [resOrd, resOf] = await Promise.all([
      fetch(urlOrders, { headers: { 'X-Api-Key': MAGIC_API_KEY } }),
      fetch(urlOffers, { headers: { 'X-Api-Key': MAGIC_API_KEY } })
    ]);

    const jsonOrd = await resOrd.json();
    const jsonOf = await resOf.json();
    const mercados = (jsonOf.data || []).filter(m => m.market_type === 'wdw');

    const neta = { h: 0, d: 0, a: 0 };
    const retornoTotal = { h: 0, d: 0, a: 0 };

    for (const ord of (jsonOrd.data || [])) {
      const mStake = Number(ord.matched_stake?.at(1) || 0);
      if (mStake <= 0 || !ord.bet_type) continue;
      const [tipo, sel] = ord.bet_type.split(',');
      const p = Number(ord.price || 0);
      if (tipo === 'for') { neta[sel] += mStake; retornoTotal[sel] += mStake * p; }
      else if (tipo === 'against') { neta[sel] -= mStake; retornoTotal[sel] -= mStake * p; }
    }

    let cierres = 0;
    const urlOrden = ['https', '://', MAGIC_HOST, '/v2/orders/'].join('');

    for (const sel of ['h', 'd', 'a']) {
      if (Math.abs(neta[sel]) < 0.5) continue;
      if (neta[sel] > 0) {
        const mejorLay = mercados.find(m => m.bet_type === 'for,' + sel)?.price_list?.at(0)?.effective?.price;
        if (mejorLay && mejorLay > 1) {
          const stakeCierre = Number((retornoTotal[sel] / mejorLay).toFixed(2));
          if (stakeCierre >= 1) {
            await fetch(urlOrden, {
              method: 'POST',
              headers: { 'X-Api-Key': MAGIC_API_KEY, 'Content-Type': 'application/json' },
              body: JSON.stringify({ sport: 'fb', event_id: eventId, market_type: 'wdw', bet_type: 'against,' + sel, price: mejorLay, stake: ['USDT', stakeCierre] })
            });
            cierres++;
          }
        }
      } else {
        const mejorBack = mercados.find(m => m.bet_type === 'against,' + sel)?.price_list?.at(0)?.effective?.price;
        if (mejorBack && mejorBack > 1) {
          const stakeCierre = Number((Math.abs(retornoTotal[sel]) / mejorBack).toFixed(2));
          if (stakeCierre >= 1) {
            await fetch(urlOrden, {
              method: 'POST',
              headers: { 'X-Api-Key': MAGIC_API_KEY, 'Content-Type': 'application/json' },
              body: JSON.stringify({ sport: 'fb', event_id: eventId, market_type: 'wdw', bet_type: 'for,' + sel, price: mejorBack, stake: ['USDT', stakeCierre] })
            });
            cierres++;
          }
        }
      }
    }

    res.json({ mensaje: cierres > 0 ? `☠️ Terminator: ${cierres} cierre(s) ejecutado(s)` : '☠️ Pendientes canceladas' });
  } catch (e) {
    res.json({ mensaje: `⚠️ Error Terminator: ${e.message}` });
  }
});

app.get('/api/simulacion/posicion', (req, res) => {
  try {
    const eventId = req.query.eventId ? String(req.query.eventId) : '';
    const fixtureId = req.query.fixtureId ? String(req.query.fixtureId) : '';
    let listaOrdenes = [];
    if (typeof req.query.ordenes === 'string' && req.query.ordenes.trim()) {
      const parsed = JSON.parse(req.query.ordenes);
      if (Array.isArray(parsed)) listaOrdenes = parsed.slice(0, 50);
    }

    const ferraris = cargarFerraris();
    let f = null;
    if (fixtureId && ferraris[fixtureId] && ferrariActivo(ferraris[fixtureId])) {
      f = ferraris[fixtureId];
    }
    if (!f && eventId) {
      f = Object.values(ferraris).find(x => ferrariActivo(x) && String(x.magicEventId) === eventId) || null;
    }
    if (!f && eventId && Array.isArray(cacheEventosMagic?.lista) && typeof resolverFerrariEscalera === 'function') {
      const evMagic = cacheEventosMagic.lista.find(e => String(e.event_id) === eventId);
      if (evMagic) {
        f = resolverFerrariEscalera(evMagic, Object.values(ferraris).filter(ferrariActivo), fixtureId || undefined, cacheEventosMagic.lista);
      }
    }
    if (!f || !ferrariActivo(f)) {
      return res.json({ ok: false, motivo: 'sin_ferrari' });
    }

    const posicion = calcularPosicionDesdeOrdenes(listaOrdenes, f.lado);
    if (posicion.estado === 'SIN_POSICION') delete f.posicionSimulada;
    else f.posicionSimulada = { ...posicion, actualizadoEn: Date.now() };
    guardarFerraris(ferraris);

    const resumen = typeof textoPosicionFerrari === 'function' ? textoPosicionFerrari(f) : posicion.estado;
    if (typeof logVigilancia !== 'undefined' && typeof logVigilancia.registrar === 'function') {
      logVigilancia.registrar('POSICION_SIM', {
        fixtureId: f.fixtureId,
        partido: f.partido,
        estado: posicion.estado,
        resumen: resumen || 'sin posición'
      }, { clave: `sim:${f.fixtureId}` });
    }
    return res.json({ ok: true, fixtureId: f.fixtureId, posicion, resumen });
  } catch (err) {
    return res.status(400).json({ ok: false, motivo: err.message });
  }
});

bot.onText(/^(\/escalera|🚀 Escalera)$/i, (msg) => {
  if (!mensajeAutorizado(msg)) return;
  const chatId = msg.chat.id;
  const urlApp = urlEscalera({});
  if (!urlApp) return bot.sendMessage(chatId, '⚠️ La Escalera necesita una URL HTTPS válida en MINIAPP_URL.');

  return bot.sendMessage(chatId, '📊 Escalera en simulación: cuotas y liquidez de Magic Markets, sin órdenes reales.', {
    reply_markup: {
      inline_keyboard: [[{ text: '🚀 Abrir Escalera', web_app: { url: urlApp } }]]
    }
  });
});

const servidor = http.createServer(app);
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
servidor.on('error', error => {
  console.error(error.code === 'EADDRINUSE'
    ? `El puerto ${PORT} está ocupado. Esta instancia no iniciará Telegram ni las alertas.`
    : `Error del servidor Escalera: ${error.code || error.message}`);
  process.exitCode = 1;
});
servidor.listen(PORT, HOST, () => {
  console.log(`🌐 Servidor Escalera listo en http://${HOST}:${PORT}`);
  console.log(`🚀 Bot Ferrari + Escalera Pro iniciado. Alertas test: ${MODO_TEST_ALERTAS ? 'ACTIVADO' : 'desactivado'}. Stats API-Football cada ${INTERVALO_STATS_MS / 1000}s.`);
  coordinadorTriple.sincronizarTodos().catch(err => {
    registrarAvisoRed('sync_triple_inicial', err.message, 'sync_triple');
  });
  setInterval(() => {
    coordinadorTriple.sincronizarTodos().catch(err => {
      registrarAvisoRed('sync_triple', err.message, 'sync_triple');
    });
  }, 60000);
  setInterval(vigilarFerrarisEnVivo, 20000);
  setInterval(vigilarCierres, 60000);
  bot.startPolling().catch(error => {
    registrarAvisoRed('telegram_polling_inicio', error.message, 'tg_polling_inicio');
  });
  const comandosTelegram = [
    { command: 'buscar', description: '🔍 Buscar equipo (ej: /buscar chelsea)' },
    { command: 'estado', description: '📊 Ver el último marcador y estado de alertas' },
    { command: 'triple', description: '🔗 Vincular API-Football, Polymarket y MagicMarkets' },
    { command: 'alertas', description: '⚙️ Activar/desactivar alertas o quitar Ferrari' },
    { command: 'modo', description: '🎚️ Modo Dinámico/Estricto y umbral de stats' },
    { command: 'escalera', description: '🚀 Abrir Terminal Multiescalera' },
    { command: 'eventos', description: '📣 Avisos de goles/rojas/final: silenciar o activar' },
    { command: 'misferraris', description: '🏎️ Ver lista de Ferraris asignados' },
    { command: 'log', description: '📝 Ver log de vigilancia (ej: /log 20 descarte)' },
    { command: 'limpiar', description: '🧹 Vaciar todos los Ferraris' }
  ];
  const configurarMenuTelegram = () => {
    bot.setMyCommands(comandosTelegram).catch(error => {
      registrarAvisoRed('telegram_menu', error.message, 'tg_menu');
      setTimeout(configurarMenuTelegram, 15000).unref?.();
    });
  };
  configurarMenuTelegram();
  // Restaura el teclado de botones (Buscar, Estado...) en cada arranque.
  bot.sendMessage(MI_CHAT_ID, '🏎️ Bot iniciado. Teclado de botones activo.', { reply_markup: tecladoPrincipal }).catch(error => {
    registrarAvisoRed('telegram_teclado', error.message, 'tg_teclado');
  });
});

function cerrarServidor(senal) {
  console.log(`🛑 Señal ${senal} recibida. Cerrando polling y servidor HTTP...`);
  Promise.resolve(bot.stopPolling?.()).catch(() => {});
  try { wsPolymarket?.cerrar?.(); } catch { /* sin acción */ }
  servidor.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref?.();
}
process.once('SIGTERM', () => cerrarServidor('SIGTERM'));
process.once('SIGINT', () => cerrarServidor('SIGINT'));
