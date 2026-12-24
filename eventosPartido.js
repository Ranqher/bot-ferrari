'use strict';

// Detección y formato de eventos de partido (goles, rojas, descanso, final) para avisar por Telegram.

const ESTADOS_FINALES = new Set(['FT', 'AET', 'PEN']);
const ESTADOS_ANULADOS = new Set(['CANC', 'ABD', 'AWD', 'WO', 'SUSP', 'INT']);
const escHtml = t => String(t ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

const entero = v => (Number.isInteger(v) && v >= 0 ? v : null);

// Compara dos capturas de estado (capturarEstadoPartido) y devuelve los cambios relevantes.
function detectarCambios(prev, curr) {
  if (!prev || !curr) return [];
  const cambios = [];

  for (const [lado, clave] of [['h', 'golesL'], ['a', 'golesV']]) {
    const antes = entero(prev[clave]);
    const ahora = entero(curr[clave]);
    if (antes === null || ahora === null || antes === ahora) continue;
    cambios.push(ahora > antes
      ? { tipo: 'GOL', lado, antes, ahora }
      : { tipo: 'GOL_ANULADO', lado, antes, ahora });
  }

  for (const [lado, clave] of [['h', 'rojasL'], ['a', 'rojasV']]) {
    const antes = Number(prev[clave]) || 0;
    const ahora = Number(curr[clave]) || 0;
    if (ahora > antes) cambios.push({ tipo: 'ROJA', lado, antes, ahora });
  }

  if (prev.estado !== curr.estado) {
    if (curr.estado === 'HT') cambios.push({ tipo: 'DESCANSO' });
    else if (curr.estado === '2H' && prev.estado === 'HT') cambios.push({ tipo: 'INICIO_2T' });
    else if (ESTADOS_FINALES.has(curr.estado) && !ESTADOS_FINALES.has(prev.estado)) cambios.push({ tipo: 'FINAL', estado: curr.estado });
    else if (ESTADOS_ANULADOS.has(curr.estado)) cambios.push({ tipo: 'SUSPENDIDO', estado: curr.estado });
  }
  return cambios;
}

// Último gol del lado indicado según la lista cruda de eventos de API-Football.
function ultimoGol(partido, lado) {
  const idEquipo = lado === 'h' ? partido?.teams?.home?.id : partido?.teams?.away?.id;
  if (idEquipo == null || !Array.isArray(partido?.events)) return null;
  const goles = partido.events.filter(ev => ev?.type === 'Goal' && ev.team?.id === idEquipo &&
    !/missed|cancelled|disallowed/i.test(String(ev.detail || '')));
  const ev = goles.at(-1);
  if (!ev) return null;
  const extra = Number.isFinite(ev.time?.extra) && ev.time.extra > 0 ? `+${ev.time.extra}` : '';
  return {
    jugador: ev.player?.name || null,
    minuto: Number.isFinite(ev.time?.elapsed) ? `${ev.time.elapsed}${extra}'` : null,
    detalle: /penalty/i.test(ev.detail || '') ? 'penal' : /own goal/i.test(ev.detail || '') ? 'autogol' : null
  };
}

// Lo que ganaría/perdería la posición simulada según el resultado final.
function liquidacionPosicion(ferrari, golesL, golesV) {
  const res = ferrari?.posicionSimulada?.resultados;
  if (!res || !Number.isInteger(golesL) || !Number.isInteger(golesV)) return null;
  const clave = golesL > golesV ? 'h' : golesL === golesV ? 'd' : 'a';
  const valor = Number(res[clave]);
  return Number.isFinite(valor) ? { clave, valor } : null;
}

const NOMBRE_RESULTADO = { h: 'victoria local', d: 'empate', a: 'victoria visita' };
const fNum = v => `${v > 0 ? '+' : ''}${v.toFixed(2)}`;

function formatearEventoPartido(cambio, { ferrari, partido, estadoActual, posicionAbierta, posicionTxt }) {
  const nombre = escHtml(ferrari.partido);
  const gL = estadoActual?.golesL ?? partido?.goals?.home ?? '?';
  const gV = estadoActual?.golesV ?? partido?.goals?.away ?? '?';
  const minuto = estadoActual?.minutoVisible || (estadoActual?.minuto != null ? `${estadoActual.minuto}'` : '—');
  const ladoF = ferrari.lado === 'LOCAL' ? 'h' : 'a';
  const relacion = cambio.lado ? (cambio.lado === ladoF ? 'a favor de tu Ferrari' : 'en contra de tu Ferrari') : '';
  const pieMarcador = `⚽ <b>${nombre}</b>\n🕒 ${escHtml(minuto)} · Marcador: <b>${gL} - ${gV}</b>`;
  const posLinea = posicionAbierta
    ? `\n👁️ <b>Posición abierta</b>${posicionTxt ? `: ${escHtml(posicionTxt)}` : ''} — vigilando hasta el final.`
    : '';
  const equipo = cambio.lado === 'h' ? partido?.teams?.home?.name : partido?.teams?.away?.name;

  switch (cambio.tipo) {
    case 'GOL': {
      const g = ultimoGol(partido, cambio.lado);
      const quien = [g?.jugador, g?.detalle ? `(${g.detalle})` : null, g?.minuto].filter(Boolean).join(' ');
      return `⚽🔔 <b>¡GOL${equipo ? ` de ${escHtml(equipo)}` : ''}!</b> (${relacion})\n` +
        `${quien ? `👤 ${escHtml(quien)}\n` : ''}${pieMarcador}${posLinea}`;
    }
    case 'GOL_ANULADO':
      return `🚫 <b>Gol anulado (VAR)</b> ${relacion ? `(${relacion})` : ''}\n${pieMarcador}${posLinea}`;
    case 'ROJA':
      return `🟥 <b>¡ROJA${equipo ? ` para ${escHtml(equipo)}` : ''}!</b> (${relacion})\n${pieMarcador}${posLinea}`;
    case 'DESCANSO':
      return `⏸️ <b>Descanso</b>\n${pieMarcador}${posLinea}`;
    case 'INICIO_2T':
      return `▶️ <b>Comienza el 2º tiempo</b>\n${pieMarcador}${posLinea}`;
    case 'SUSPENDIDO':
      return `⚠️ <b>Partido ${escHtml(cambio.estado)}</b> — revisa tu posición manualmente.\n${pieMarcador}${posLinea}`;
    case 'FINAL': {
      let texto = `🏁 <b>Final del partido</b> (${escHtml(cambio.estado)})\n⚽ <b>${nombre}</b>\nMarcador final: <b>${gL} - ${gV}</b>`;
      if (posicionAbierta) {
        const liq = liquidacionPosicion(ferrari, estadoActual?.golesL, estadoActual?.golesV);
        texto += `\n👁️ Posición: ${escHtml(posicionTxt || 'abierta')}`;
        if (liq) texto += `\n💰 Resultado estimado (${NOMBRE_RESULTADO[liq.clave]}): <b>${fNum(liq.valor)} USDT</b>`;
        texto += '\nVigilancia terminada.';
      }
      return texto;
    }
    default:
      return null;
  }
}

module.exports = {
  ESTADOS_FINALES, detectarCambios, ultimoGol, liquidacionPosicion, formatearEventoPartido
};
