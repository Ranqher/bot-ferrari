'use strict';

// Mensajes de alertas en HTML de Telegram: encabezado corto con emojis de % y detalle en cajón de cita.
const escHtml = t => String(t ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

function emojiPorcentaje(pct) {
  if (!Number.isFinite(pct)) return '⚪';
  if (pct >= 100) return '🟢';
  if (pct >= 75) return '🟡';
  if (pct >= 50) return '🟠';
  return '🔴';
}

const marca = ok => (ok ? ' ✅' : '');
const num = (valor, decimales = 0) => (Number.isFinite(valor) ? Number(valor.toFixed(decimales)) : '—');

function lineasDetalleStats(statsInfo) {
  const por = {};
  for (const item of statsInfo?.items || []) por[item.clave] = item;
  const lineas = [];
  const fila = (...partes) => { const util = partes.filter(Boolean); if (util.length) lineas.push(util.join(' · ')); };
  fila(por.puerta && `Puerta: ${num(por.puerta.actual)} (≥${por.puerta.req})${marca(por.puerta.ok)}`,
    por.remates && `Remates: ${num(por.remates.actual)} vs ${num(por.remates.rival)} (2x)${marca(por.remates.ok)}`);
  fila(por.corners && `Córners: ${num(por.corners.actual)} (≥${por.corners.req})${marca(por.corners.ok)}`,
    por.posesion && `Posesión: ${num(por.posesion.actual)}% (≥${por.posesion.req}%)${marca(por.posesion.ok)}`);
  fila(por.xg ? `xG: ${num(por.xg.actual, 2)} (≥${num(por.xg.req, 2)})${marca(por.xg.ok)}` : (statsInfo?.items?.length ? 'xG: no disponible' : null));
  return lineas;
}

function lineaCuota({ esc, objetivo, cuotaInfo, fuenteCuota }) {
  const comparador = cuotaInfo.direccion === 'min' ? '≥' : '≤';
  const meta = `${comparador} ${cuotaInfo.objetivo.toFixed(2)}`;
  if (cuotaInfo.valor === null) {
    return `🎯 Gana ${objetivo} · cuota sin dato <i>(obj. ${meta})</i>`;
  }
  if (cuotaInfo.ok) {
    return `🎯 Gana ${objetivo} <b>@ ${cuotaInfo.valor}</b> ✅ <i>(obj. ${meta} · ${escHtml(fuenteCuota)})</i>`;
  }
  const signo = cuotaInfo.direccion === 'min' ? '+' : '-';
  return `🎯 Gana ${objetivo} <b>@ ${cuotaInfo.valor}</b> · ⏳ <b>${Math.round(cuotaInfo.pct)}%</b> ` +
    `<i>(falta ${cuotaInfo.falta}% · ${signo}${Math.abs(cuotaInfo.delta).toFixed(2)} para ${cuotaInfo.objetivo.toFixed(2)} · ${escHtml(fuenteCuota)})</i>`;
}

function lineaPeligro(rojas) {
  return `🟥⚠️ <b>PELIGRO: Ferrari con ${rojas} roja${rojas === 1 ? '' : 's'}</b>`;
}

function formatearAlertaDinamica({ nivel, esc, partido, minutoTxt, marcador, cuotaInfo, fuenteCuota, statsInfo, rojas = 0, posicionTxt = null }) {
  const objetivo = esc.mercadoObjetivo;
  const encabezado = nivel === 'ALERTA'
    ? `🚨🟢 <b>ALERTA ${escHtml(esc.nombre)}</b>`
    : nivel === 'ALERTA_SIN_STATS'
      ? `🚨⚠️ <b>ALERTA POR CUOTA · ${escHtml(esc.nombre)}</b>`
      : `📡 <b>RADAR ${escHtml(esc.nombre)}</b>`;
  const lineas = [
    encabezado,
    `⚽ <b>${escHtml(partido)}</b> (${escHtml(minutoTxt)} · ${escHtml(marcador)})`,
    lineaCuota({ esc, objetivo, cuotaInfo, fuenteCuota })
  ];
  const sinDatosStats = esc.exigeStats && Boolean(statsInfo?.sinDatos);
  if (esc.exigeStats) {
    if (sinDatosStats) {
      lineas.push('📊 Stats: ⚠️ <b>Sin estadísticas actuales para este partido</b>');
    } else {
      lineas.push(`📊 Stats: ${emojiPorcentaje(statsInfo.pct)} <b>${statsInfo.pct}%</b>${marca(statsInfo.completo)}`);
    }
  }
  if (rojas > 0) lineas.push(lineaPeligro(rojas));
  if (posicionTxt) lineas.push(`💼 <i>${escHtml(posicionTxt)}</i>`);
  if (sinDatosStats) {
    lineas.push('<blockquote>API-Football no reporta estadísticas en vivo para este partido; alerta evaluada solo por cuota, minuto y marcador.</blockquote>');
  } else {
    const detalle = esc.exigeStats ? lineasDetalleStats(statsInfo) : [];
    if (detalle.length) lineas.push(`<blockquote>${detalle.map(escHtml).join('\n')}</blockquote>`);
  }
  return lineas.join('\n');
}

function formatearAlertaRoja({ partido, minutoTxt, marcador, rojas, cuotaFerrari, fuenteCuota }) {
  const cuota = Number.isFinite(cuotaFerrari)
    ? `Cuota actual del Ferrari: @ ${cuotaFerrari} (${fuenteCuota || 'API-Football'})`
    : 'Cuota actual del Ferrari: sin dato';
  return `🚨🟥 <b>PELIGRO · ROJA EN TU FERRARI</b>\n` +
    `⚽ <b>${escHtml(partido)}</b> (${escHtml(minutoTxt)} · ${escHtml(marcador)})\n` +
    `<blockquote>Rojas del Ferrari: ${rojas}\nLa vigilancia continúa activa con aviso de peligro.\n${escHtml(cuota)}</blockquote>`;
}

module.exports = { formatearAlertaDinamica, formatearAlertaRoja, emojiPorcentaje, lineasDetalleStats, escHtml };
