'use strict';

function mejorPrecioMercado(mercados, betType, { exigirEnVivo = false, minLiquidez = 1 } = {}) {
  const mercado = mercados.find(m => m?.bet_type === betType);
  if (!mercado || (exigirEnVivo && mercado.in_running !== true)) return null;

  let mejor = null;
  for (const p of Array.isArray(mercado.price_list) ? mercado.price_list : []) {
    const price = Number(p?.effective?.price);
    if (!Number.isFinite(price) || price <= 1.01) continue;
    if (Array.isArray(p?.effective?.max)) {
      const liq = Number(p.effective.max[1]);
      if (!Number.isFinite(liq) || liq < minLiquidez) continue;
    }
    if (mejor === null || price > mejor) mejor = price;
  }
  return mejor;
}

/**
 * Extrae cuotas 1X2 ejecutables de /v2/offers/ de MagicMarkets validando liquidez y spread.
 */
function extraerCuotas1X2Magic(ofertasData, { exigirEnVivo = false, maxSpread = 0.15, minLiquidez = 1 } = {}) {
  const mercados = (Array.isArray(ofertasData) ? ofertasData : []).filter(m => m?.market_type === 'wdw');
  if (mercados.length === 0) return null;

  const enVivo = mercados.some(m => m.in_running === true);
  if (exigirEnVivo && !enVivo) return null;

  const lados = ['h', 'd', 'a'];
  const forPrices = {};
  const againstPrices = {};
  for (const lado of lados) {
    forPrices[lado] = mejorPrecioMercado(mercados, `for,${lado}`, { exigirEnVivo, minLiquidez });
    againstPrices[lado] = mejorPrecioMercado(mercados, `against,${lado}`, { exigirEnVivo, minLiquidez });
  }

  const cuotasPorLado = {};
  for (const lado of lados) {
    const pFor = forPrices[lado];
    if (!pFor) {
      cuotasPorLado[lado] = null;
      continue;
    }

    const bestAsk = 1 / pFor;
    if (!Number.isFinite(bestAsk) || bestAsk <= 0.01 || bestAsk >= 1) {
      cuotasPorLado[lado] = null;
      continue;
    }

    const pAgainst = againstPrices[lado];
    const bidDirecto = pAgainst > 1 ? 1 - (1 / pAgainst) : null;

    const otros = lados.filter(x => x !== lado);
    const pOtro1 = forPrices[otros[0]];
    const pOtro2 = forPrices[otros[1]];
    const bidCruzado = (pOtro1 > 1 && pOtro2 > 1) ? 1 - ((1 / pOtro1) + (1 / pOtro2)) : null;

    const bidsValidos = [bidDirecto, bidCruzado].filter(v => v !== null && Number.isFinite(v) && v > 0);
    const bestBid = bidsValidos.length > 0 ? Math.max(...bidsValidos) : null;

    if (bestBid !== null) {
      if (bestAsk < bestBid - 1e-9 || (bestAsk - bestBid) > maxSpread + 1e-9) {
        cuotasPorLado[lado] = null;
        continue;
      }
    } else if (bestAsk > maxSpread) {
      cuotasPorLado[lado] = null;
      continue;
    }

    const cuota = Math.round(pFor * 100) / 100;
    cuotasPorLado[lado] = Number.isFinite(cuota) && cuota > 1 ? cuota : null;
  }

  const local = cuotasPorLado.h;
  const empate = cuotasPorLado.d;
  const visita = cuotasPorLado.a;
  if (local === null && empate === null && visita === null) return null;

  return {
    local,
    empate,
    visita,
    enVivo,
    fuente: enVivo ? 'en vivo · MagicMarkets' : 'previas · MagicMarkets'
  };
}

/**
 * Crea un cliente con caché para consultar cuotas 1X2 en MagicMarkets (/v2/offers/).
 */
function crearConsultaCuotasMagic({
  host,
  apiKey,
  fetchImpl = globalThis.fetch,
  timeoutMs = 5000,
  ttlVivoMs = 15000,
  ttlPreMs = 120000,
  maxSpread = 0.15,
  minLiquidez = 1,
  ahora = Date.now
} = {}) {
  const cache = new Map();
  const enVuelo = new Map();

  async function obtenerOfertas(eventIdRaw) {
    const eventId = eventIdRaw == null ? '' : String(eventIdRaw).trim();
    if (!eventId || !host || !apiKey || typeof fetchImpl !== 'function') return null;

    const entrada = cache.get(eventId);
    const ttl = entrada?.enVivo ? ttlVivoMs : ttlPreMs;
    if (entrada && ahora() - entrada.ts < ttl) return entrada.rawData;

    if (enVuelo.has(eventId)) return enVuelo.get(eventId);

    const promesa = (async () => {
      const url = `https://${host}/v2/offers/?sport=fb&event_id=${encodeURIComponent(eventId)}`;
      const res = await fetchImpl(url, {
        headers: { 'X-Api-Key': apiKey },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error'
      });
      if (!res?.ok) throw new Error(`MagicMarkets HTTP ${res?.status ?? 'desconocido'}`);
      const json = await res.json().catch(() => null);
      if (!Array.isArray(json?.data)) throw new Error('MagicMarkets devolvió ofertas inválidas.');

      const rawData = json.data;
      const enVivo = rawData.some(m => m?.market_type === 'wdw' && m.in_running === true);
      cache.set(eventId, { ts: ahora(), rawData, enVivo });
      return rawData;
    })().finally(() => {
      enVuelo.delete(eventId);
    });

    enVuelo.set(eventId, promesa);
    return promesa;
  }

  async function consultar1X2(eventId, { exigirEnVivo = false } = {}) {
    const rawData = await obtenerOfertas(eventId);
    if (!rawData) return null;
    return extraerCuotas1X2Magic(rawData, { exigirEnVivo, maxSpread, minLiquidez });
  }

  async function consultarFerrari(eventId, esLocal, { exigirEnVivo = true } = {}) {
    const cuotas = await consultar1X2(eventId, { exigirEnVivo });
    if (!cuotas) return null;
    const ferrari = esLocal ? cuotas.local : cuotas.visita;
    const underdog = esLocal ? cuotas.visita : cuotas.local;
    if (ferrari === null && underdog === null) return null;
    return {
      ferrari,
      underdog,
      empate: cuotas.empate,
      fuente: 'MagicMarkets'
    };
  }

  return { consultar1X2, consultarFerrari };
}

module.exports = { extraerCuotas1X2Magic, crearConsultaCuotasMagic };
