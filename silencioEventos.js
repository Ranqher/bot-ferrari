'use strict';

const fs = require('fs');
const path = require('path');

// Silencio de avisos de eventos: global (archivo) y por partido (campo eventosSilenciados del Ferrari).
function crearSilencioEventos({ archivo } = {}) {
  let cache = null;

  function leer() {
    if (!cache) {
      let crudo = null;
      try { crudo = archivo ? JSON.parse(fs.readFileSync(archivo, 'utf8')) : null; } catch { /* valores por defecto */ }
      cache = { global: crudo?.global === true };
    }
    return { ...cache };
  }

  function fijarGlobal(silenciado) {
    cache = { global: Boolean(silenciado) };
    if (archivo) {
      try {
        fs.mkdirSync(path.dirname(archivo), { recursive: true });
        fs.writeFileSync(archivo, JSON.stringify(cache, null, 2));
      } catch { /* sigue en memoria */ }
    }
    return { ...cache };
  }

  function estaSilenciado(ferrari) {
    return leer().global || ferrari?.eventosSilenciados === true;
  }

  return { leer, fijarGlobal, estaSilenciado };
}

function textoPanelEventos(silencio, lista) {
  const filas = lista.map(f => `${f.eventosSilenciados ? '🔇' : '🔔'} ${f.partido}`).join('\n');
  return '📣 <b>Avisos de eventos</b> (goles, rojas, descanso, final)\n\n' +
    `Global: <b>${silencio.global ? '🔇 Silenciado' : '🔔 Activo'}</b>\n` +
    (filas ? `\n${filas}` : '\n(sin partidos vigilados)');
}

function construirTecladoEventos(silencio, lista) {
  const filas = [[{
    text: silencio.global ? '🔔 Activar todos los avisos' : '🔇 Silenciar todos los avisos',
    callback_data: 'EVG_TOGGLE'
  }]];
  for (const f of lista) {
    filas.push([{
      text: `${f.eventosSilenciados ? '🔔 Activar' : '🔇 Silenciar'}: ${String(f.partido).slice(0, 40)}`,
      callback_data: `EVS_${f.fixtureId}`
    }]);
  }
  return { inline_keyboard: filas };
}

module.exports = { crearSilencioEventos, textoPanelEventos, construirTecladoEventos };
