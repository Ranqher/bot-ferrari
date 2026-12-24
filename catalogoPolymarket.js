'use strict';

const { distance: distanciaLevenshtein } = require('fastest-levenshtein');

const TAGS_GENERICOS = new Set(['sports', 'games', 'soccer', 'football']);

function normalizarSimple(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(fc|cf|sc|ac|cd|afc|club|deportivo|real|atletico|united|city|sporting)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function similitud(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 100;
  const maxLen = Math.max(a.length, b.length);
  return ((maxLen - distanciaLevenshtein(a, b)) / maxLen) * 100;
}

function parsearListaJson(valor) {
  if (Array.isArray(valor)) return valor;
  if (typeof valor !== 'string' || !valor.trim()) return [];
  try {
    const parsed = JSON.parse(valor);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parsearPrecioGamma(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  const num = Number(valor);
  return Number.isFinite(num) && num > 0 && num < 1 ? num : null;
}

function parsearFechaInicio(raw) {
  if (!raw) return NaN;
  const texto = String(raw).trim();
  const conT = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(texto)
    ? texto.replace(' ', 'T')
    : texto;
  const normalizado = conT.replace(/([+-]\d{2})$/, '$1:00');
  return Date.parse(normalizado);
}

/**
 * Extrae la estructura 1X2 normalizada de un evento de Polymarket Gamma API.
 */
function extraerMercado1X2Polymarket(ev) {
  const markets = (Array.isArray(ev?.markets) ? ev.markets : [])
    .filter(m => m?.sportsMarketType === 'moneyline');
  if (markets.length !== 3) return null;

  const partesTitulo = String(ev?.title || '').split(/\s+vs\.?\s+/i);
  if (partesTitulo.length !== 2) return null;
  const homeTitle = partesTitulo[0].trim();
  const awayTitle = partesTitulo[1].trim();
  if (!homeTitle || !awayTitle) return null;

  const ms = parsearFechaInicio(ev.startTime || markets[0]?.gameStartTime);
  if (!Number.isFinite(ms)) return null;

  const candidatosEquipo = [];
  let empate = null;

  for (const m of markets) {
    const outcomes = parsearListaJson(m.outcomes);
    const tokenIds = parsearListaJson(m.clobTokenIds);
    const yesIdx = outcomes.findIndex(o => String(o).trim().toLowerCase() === 'yes');
    if (yesIdx < 0) return null;
    const yesToken = String(tokenIds[yesIdx] || '').trim();
    if (!yesToken) return null;

    const precio = {
      bestBid: parsearPrecioGamma(m.bestBid),
      bestAsk: parsearPrecioGamma(m.bestAsk)
    };
    const etiqueta = String(m.groupItemTitle || '').trim();
    const descriptor = `${etiqueta} ${m.question || ''}`.trim();

    if (/^draw\b|\bend in a draw\b|\bempate\b/i.test(descriptor)) {
      if (empate) return null;
      empate = { yesToken, precio };
    } else {
      candidatosEquipo.push({
        yesToken,
        precio,
        textoNorm: normalizarSimple(etiqueta || m.question || '')
      });
    }
  }

  if (!empate || candidatosEquipo.length !== 2) return null;

  const homeNorm = normalizarSimple(homeTitle);
  const awayNorm = normalizarSimple(awayTitle);
  const [c0, c1] = candidatosEquipo;

  const directo = similitud(c0.textoNorm, homeNorm) + similitud(c1.textoNorm, awayNorm);
  const invertido = similitud(c1.textoNorm, homeNorm) + similitud(c0.textoNorm, awayNorm);
  const [local, visita] = directo >= invertido ? [c0, c1] : [c1, c0];

  const tokens = { h: local.yesToken, d: empate.yesToken, a: visita.yesToken };
  if (new Set([tokens.h, tokens.d, tokens.a]).size !== 3) return null;

  const tag_slugs = (Array.isArray(ev.tags) ? ev.tags : [])
    .map(t => String(t?.slug || '').trim().toLowerCase())
    .filter(Boolean);
  const competition_slug = tag_slugs.find(slug => !TAGS_GENERICOS.has(slug)) || '';

  return {
    event_id: String(ev.id),
    slug: String(ev.slug || ''),
    event_type: 'normal',
    home: homeTitle,
    away: awayTitle,
    start_time: new Date(ms).toISOString(),
    competition_slug,
    competition_name: competition_slug,
    tag_slugs,
    tokens,
    preciosIniciales: {
      h: local.precio,
      d: empate.precio,
      a: visita.precio
    }
  };
}

/**
 * Descarga y filtra partidos 1X2 activos de fútbol desde Polymarket Gamma API.
 */
async function cargarCatalogoPolymarket(consultarPagina, {
  ahora = Date.now,
  tagId = '100350',
  limite = 100,
  maxPaginas = 6
} = {}) {
  const ahoraMs = ahora();
  const endDateMin = new Date(ahoraMs - 12 * 3600000).toISOString();
  const endDateMax = new Date(ahoraMs + 36 * 3600000).toISOString();

  const porId = new Map();
  for (let pagina = 0; pagina < maxPaginas; pagina++) {
    const params = new URLSearchParams({
      tag_id: String(tagId),
      active: 'true',
      closed: 'false',
      end_date_min: endDateMin,
      end_date_max: endDateMax,
      limit: String(limite),
      offset: String(pagina * limite)
    });

    const eventos = await consultarPagina(params);
    if (!Array.isArray(eventos)) {
      throw new Error('Respuesta inválida de Polymarket Gamma API');
    }

    for (const ev of eventos) {
      if (!ev?.id) continue;
      const normalizado = extraerMercado1X2Polymarket(ev);
      if (normalizado && !porId.has(normalizado.event_id)) {
        porId.set(normalizado.event_id, normalizado);
      }
    }

    if (eventos.length < limite) break;
  }

  return [...porId.values()];
}

module.exports = {
  extraerMercado1X2Polymarket,
  cargarCatalogoPolymarket
};
