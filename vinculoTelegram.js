const { randomBytes } = require('node:crypto');
const { candidatosVinculo, crearVinculoManual, mercadoGuardadoVerificado, resolverVinculoEscalera } = require('./vinculoMercados');

function crearVinculoTelegram({ bot, chatAutorizado, cargarFerraris, guardarFerraris, obtenerEventos, ahora = Date.now }) {
  const acciones = new Map();
  const ttl = 10 * 60 * 1000;
  const autorizado = (chat, usuario) => chat?.id === chatAutorizado && chat.type === 'private' && usuario?.id === chatAutorizado;
  const botones = inline_keyboard => ({ reply_markup: { inline_keyboard } });
  const hora = fecha => new Date(fecha).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const descripcion = e => `${e.home} vs ${e.away}\nLiga: ${e.competition_name || 'No disponible'} · ${hora(Date.parse(e.start_time))}\nID: ${e.event_id}`;
  const firma = f => JSON.stringify([f.fixtureId, f.partido, f.fecha, f.magicEventId ?? null]);
  function botonVincular(f, catalogo) {
    if (resolverVinculoEscalera(catalogo, f).eventId) return null;
    const accion = Array.isArray(catalogo) ? 'Vincular' : 'Revisar mercado';
    return { text: `🔗 ${accion}: ${f.partido}`.slice(0, 60), callback_data: `VM_ABRIR_${f.fixtureId}` };
  }
  const obtenerFerrari = id => {
    const f = cargarFerraris()[id];
    return f?.fixtureId === Number(id) && !f.finalizado && f.cierreVigilancia !== 'ROJA_FERRARI' ? f : null;
  };
  function guardarAccion(tipo, datos) {
    for (const [token, accion] of acciones) if (accion.vence <= ahora()) acciones.delete(token);
    const token = randomBytes(12).toString('hex');
    acciones.set(token, { ...datos, tipo, vence: ahora() + ttl });
    return `VM_${tipo}_${token}`;
  }

  async function listar(id, consulta = '') {
    const f = obtenerFerrari(id);
    if (!f) return bot.sendMessage(chatAutorizado, 'El Ferrari no está disponible para vincular.');
    if (!Number.isFinite(Date.parse(f.fecha))) return bot.sendMessage(chatAutorizado, 'Falta la hora de inicio del Ferrari. Vuelve a asignarlo con /buscar.');
    const eventos = await obtenerEventos();
    if (!Array.isArray(eventos)) return bot.sendMessage(chatAutorizado, 'Catálogo de MagicMarkets no disponible. Prueba más tarde.');
    if (eventos.some(e => mercadoGuardadoVerificado(e, f)) || (!consulta && resolverVinculoEscalera(eventos, f).eventId)) {
      return bot.sendMessage(chatAutorizado, '✅ El mercado ya está verificado para este partido. Puedes abrirlo desde /escalera; no hace falta vincularlo.');
    }
    const candidatos = candidatosVinculo(eventos, f, consulta);
    const instrucciones = `Busca por nombre o pega el ID completo con:\n/vincular ${id} NOMBRE_O_ID`;
    const detalle = candidatos.length ? candidatos.map((e, i) => `${i + 1}. ${descripcion(e)}`).join('\n\n')
      : consulta ? 'No encontré resultados con horario compatible para tu búsqueda.'
        : 'No encontré sugerencias que coincidan con ambos equipos y tengan un horario compatible.';
    const opciones = candidatos.map((e, i) => [{ text: `${i + 1}. ${e.home} vs ${e.away}`.slice(0, 60),
      callback_data: guardarAccion('ELEGIR', { id, firma: firma(f), mercado: crearVinculoManual(e, f), descripcion: descripcion(e) }) }]);
    return bot.sendMessage(chatAutorizado, `🔗 ${f.partido} · ${hora(Date.parse(f.fecha))}\n\n${detalle}\n\n${instrucciones}`,
      opciones.length ? botones(opciones) : {});
  }

  async function manejarComando(msg, match) {
    if (!autorizado(msg.chat, msg.from)) return;
    try { await listar(match[1], match[2]?.trim()); }
    catch { await bot.sendMessage(chatAutorizado, 'No se pudo buscar el mercado. Intenta de nuevo.'); }
  }

  async function manejarBoton(query) {
    if (!autorizado(query.message?.chat, query.from)) return;
    await bot.answerCallbackQuery(query.id).catch(() => {});
    try {
      const [, tipo, clave] = query.data.split('_');
      if (tipo === 'ABRIR') return await listar(clave);
      const accion = acciones.get(clave);
      if (!accion || accion.tipo !== tipo || accion.vence <= ahora()) {
        return await bot.sendMessage(chatAutorizado, 'La selección expiró. Vuelve a buscar el mercado con /vincular.');
      }
      acciones.delete(clave);
      const f = obtenerFerrari(accion.id);
      if (!f || firma(f) !== accion.firma) return await bot.sendMessage(chatAutorizado, 'El Ferrari cambió. Abre una nueva selección con /vincular.');
      if (tipo === 'ELEGIR') {
        const confirmar = guardarAccion('CONFIRMAR', accion);
        const cancelar = guardarAccion('CANCELAR', { ...accion, confirmacion: confirmar.split('_')[2] });
        acciones.get(confirmar.split('_')[2]).cancelacion = cancelar.split('_')[2];
        return await bot.sendMessage(chatAutorizado,
          `Verifica que sean los mismos equipos en el mismo orden:\n\nAPI-Football: ${f.partido} · ${hora(Date.parse(f.fecha))}\n\nMagicMarkets: ${accion.descripcion}`,
          botones([[{ text: 'Confirmar vínculo', callback_data: confirmar }, { text: 'Cancelar', callback_data: cancelar }]]));
      }
      if (tipo === 'CANCELAR') {
        acciones.delete(accion.confirmacion);
        return await bot.sendMessage(chatAutorizado, 'Vínculo cancelado.');
      }
      if (tipo !== 'CONFIRMAR') return;
      acciones.delete(accion.cancelacion);
      const eventos = await obtenerEventos();
      const evento = eventos?.find(e => String(e.event_id) === accion.mercado.eventId);
      const ferraris = cargarFerraris();
      const actual = ferraris[accion.id];
      const mercado = crearVinculoManual(evento, actual);
      if (!actual || actual.finalizado || actual.cierreVigilancia === 'ROJA_FERRARI' || firma(actual) !== accion.firma ||
          !mercado || JSON.stringify(mercado) !== JSON.stringify(accion.mercado)) {
        return await bot.sendMessage(chatAutorizado, 'No se pudo verificar el mercado o el Ferrari cambió. Vuelve a iniciar el vínculo.');
      }
      if (Object.values(ferraris).some(otro => otro.fixtureId !== actual.fixtureId && String(otro.magicEventId) === mercado.eventId && mercadoGuardadoVerificado(evento, otro))) {
        return await bot.sendMessage(chatAutorizado, 'Ese mercado ya está vinculado a otro Ferrari.');
      }
      actual.magicEventId = mercado.eventId;
      actual.vinculoManual = mercado;
      guardarFerraris(ferraris);
      return await bot.sendMessage(chatAutorizado, `✅ Vínculo confirmado: ${actual.partido}\nMagicMarkets: ${mercado.local} vs ${mercado.visita}\nID: ${mercado.eventId}`);
    } catch {
      await bot.sendMessage(chatAutorizado, 'No se pudo completar el vínculo. Intenta de nuevo con /vincular.');
    }
  }
  return { manejarComando, manejarBoton, botonVincular };
}

module.exports = { crearVinculoTelegram };