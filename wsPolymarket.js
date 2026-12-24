'use strict';

const WebSocket = require('ws');

const WS_MARKET_URL = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';

function parsearNumero(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
}

/**
 * Convierte el top-of-book de Polymarket (0..1) a cuota decimal BACK ejecutable.
 */
function cuotaDesdeLibroPolymarket(libro, { maxSpread = 0.15 } = {}) {
  const bestAsk = parsearNumero(libro?.bestAsk);
  const bestBid = parsearNumero(libro?.bestBid);
  if (bestAsk === null || bestAsk <= 0.01 || bestAsk >= 1) return null;

  if (bestBid !== null && bestBid > 0) {
    if (bestAsk < bestBid - 1e-9) return null;
    if ((bestAsk - bestBid) > maxSpread + 1e-9) return null;
  } else if (bestAsk > maxSpread) {
    return null;
  }

  const cuota = Math.round((1 / bestAsk) * 100) / 100;
  return Number.isFinite(cuota) && cuota > 1 ? cuota : null;
}

function calcularMejorBid(bids) {
  let mejor = null;
  for (const [precioStr, size] of bids) {
    if (!(size > 0)) continue;
    const p = Number(precioStr);
    if (Number.isFinite(p) && (mejor === null || p > mejor)) mejor = p;
  }
  return mejor;
}

function calcularMejorAsk(asks) {
  let mejor = null;
  for (const [precioStr, size] of asks) {
    if (!(size > 0)) continue;
    const p = Number(precioStr);
    if (Number.isFinite(p) && (mejor === null || p < mejor)) mejor = p;
  }
  return mejor;
}

function actualizarNivelMapa(mapa, precioRaw, sizeRaw) {
  const precio = parsearNumero(precioRaw);
  const size = parsearNumero(sizeRaw);
  if (precio === null || size === null) return;
  const clave = String(precio);
  if (size <= 0) mapa.delete(clave);
  else mapa.set(clave, size);
}

/**
 * Crea un cliente WebSocket para el canal público de mercado CLOB de Polymarket.
 */
function crearClienteWsPolymarket({
  url = WS_MARKET_URL,
  WebSocketImpl = WebSocket,
  heartbeatMs = 10000,
  reconnectBaseMs = 1000,
  reconnectMaxMs = 30000,
  maxSpread = 0.15,
  maxEdadSinWsMs = 120000,
  ahora = Date.now,
  avisar = console.warn
} = {}) {
  const libros = new Map();
  let deseados = new Set();
  let suscritos = new Set();
  let socket = null;
  let timerHeartbeat = null;
  let timerReconexion = null;
  let intentosReconexion = 0;
  let cerradoManual = false;

  function obtenerOCrearLibro(assetId) {
    let libro = libros.get(assetId);
    if (!libro) {
      libro = {
        bids: new Map(),
        asks: new Map(),
        bestBid: null,
        bestAsk: null,
        actualizadoEn: 0,
        origen: 'gamma'
      };
      libros.set(assetId, libro);
    }
    return libro;
  }

  function limpiarTimers() {
    if (timerHeartbeat) {
      clearInterval(timerHeartbeat);
      timerHeartbeat = null;
    }
    if (timerReconexion) {
      clearTimeout(timerReconexion);
      timerReconexion = null;
    }
  }

  function enviarJson(obj) {
    if (socket && socket.readyState === 1) {
      socket.send(JSON.stringify(obj));
    }
  }

  function programarReconexion() {
    if (cerradoManual || deseados.size === 0 || timerReconexion) return;
    const espera = Math.min(reconnectMaxMs, reconnectBaseMs * (2 ** Math.min(intentosReconexion, 10)));
    intentosReconexion++;
    timerReconexion = setTimeout(() => {
      timerReconexion = null;
      if (!cerradoManual && deseados.size > 0) conectar();
    }, espera);
    timerReconexion.unref?.();
  }

  function manejarEventoLibro(item) {
    const tipo = item?.event_type;
    if (tipo === 'price_change' && Array.isArray(item.price_changes)) {
      const baseAssetId = String(item?.asset_id || '');
      for (const pc of item.price_changes) {
        const pcAsset = String(pc?.asset_id || baseAssetId);
        if (!pcAsset || (deseados.size > 0 && !deseados.has(pcAsset))) continue;
        const destino = obtenerOCrearLibro(pcAsset);
        const side = String(pc?.side || '').toUpperCase();
        if (side === 'BUY' || side === 'BID') {
          actualizarNivelMapa(destino.bids, pc.price, pc.size);
        } else if (side === 'SELL' || side === 'ASK') {
          actualizarNivelMapa(destino.asks, pc.price, pc.size);
        }
        const bid = parsearNumero(pc?.best_bid);
        const ask = parsearNumero(pc?.best_ask);
        destino.bestBid = bid !== null ? bid : (destino.bids.size > 0 ? calcularMejorBid(destino.bids) : destino.bestBid);
        destino.bestAsk = ask !== null ? ask : (destino.asks.size > 0 ? calcularMejorAsk(destino.asks) : destino.bestAsk);
        destino.origen = 'ws';
        destino.actualizadoEn = ahora();
      }
      return;
    }

    const assetId = String(item?.asset_id || '');
    if (!assetId) return;
    if (deseados.size > 0 && !deseados.has(assetId)) return;

    const libro = obtenerOCrearLibro(assetId);

    if (tipo === 'book') {
      libro.bids.clear();
      libro.asks.clear();
      for (const b of Array.isArray(item.bids) ? item.bids : []) {
        actualizarNivelMapa(libro.bids, b?.price, b?.size);
      }
      for (const a of Array.isArray(item.asks) ? item.asks : []) {
        actualizarNivelMapa(libro.asks, a?.price, a?.size);
      }
      libro.bestBid = calcularMejorBid(libro.bids);
      libro.bestAsk = calcularMejorAsk(libro.asks);
      libro.origen = 'ws';
      libro.actualizadoEn = ahora();
      return;
    }

    if (tipo === 'best_bid_ask') {
      const bid = parsearNumero(item.best_bid);
      const ask = parsearNumero(item.best_ask);
      if (bid !== null) libro.bestBid = bid;
      if (ask !== null) libro.bestAsk = ask;
      libro.origen = 'ws';
      libro.actualizadoEn = ahora();
    }
  }

  function procesarMensaje(raw) {
    const texto = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw ?? '');
    const limpio = texto.trim();
    if (!limpio || limpio === 'PONG' || limpio === 'PING') return;

    let payload;
    try {
      payload = JSON.parse(limpio);
    } catch {
      return;
    }

    const lista = Array.isArray(payload) ? payload : [payload];
    for (const item of lista) {
      if (!item || typeof item !== 'object') continue;
      if (Array.isArray(item.price_changes) && !item.event_type) {
        manejarEventoLibro({ ...item, event_type: 'price_change' });
      } else {
        manejarEventoLibro(item);
      }
    }
  }

  function conectar() {
    if (cerradoManual || deseados.size === 0 || socket) return;
    if (timerReconexion) {
      clearTimeout(timerReconexion);
      timerReconexion = null;
    }

    const ws = new WebSocketImpl(url);
    socket = ws;

    ws.on('open', () => {
      if (socket !== ws || cerradoManual) return;
      intentosReconexion = 0;
      const lista = [...deseados];
      suscritos = new Set(lista);
      ws.send(JSON.stringify({ type: 'market', assets_ids: lista, custom_feature_enabled: true }));
      if (timerHeartbeat) clearInterval(timerHeartbeat);
      timerHeartbeat = setInterval(() => {
        if (socket === ws && ws.readyState === 1) ws.send('PING');
      }, heartbeatMs);
      timerHeartbeat.unref?.();
    });

    ws.on('message', procesarMensaje);

    const alCerrar = () => {
      if (socket !== ws) return;
      socket = null;
      suscritos.clear();
      if (timerHeartbeat) {
        clearInterval(timerHeartbeat);
        timerHeartbeat = null;
      }
      programarReconexion();
    };

    ws.on('close', alCerrar);
    ws.on('error', err => {
      if (avisar && err?.message) avisar(`Polymarket WS error: ${err.message}`);
      if (socket === ws) {
        try { ws.close(); } catch {}
        alCerrar();
      }
    });
  }

  function sembrarPrecios(tokens, preciosIniciales) {
    if (!tokens || !preciosIniciales) return;
    const momento = ahora();
    for (const lado of ['h', 'd', 'a']) {
      const tokenId = String(tokens[lado] || '');
      const snap = preciosIniciales[lado];
      if (!tokenId || !snap) continue;
      const actual = libros.get(tokenId);
      if (actual && actual.origen === 'ws') continue;
      const libro = obtenerOCrearLibro(tokenId);
      libro.bestBid = parsearNumero(snap.bestBid);
      libro.bestAsk = parsearNumero(snap.bestAsk);
      libro.origen = 'gamma';
      libro.actualizadoEn = momento;
    }
  }

  function sincronizarTokens(iterableTokens) {
    cerradoManual = false;
    const nuevos = new Set([...(iterableTokens || [])].map(t => String(t || '')).filter(Boolean));
    for (const id of [...libros.keys()]) {
      if (!nuevos.has(id)) libros.delete(id);
    }
    deseados = nuevos;

    if (deseados.size === 0) {
      limpiarTimers();
      suscritos.clear();
      if (socket) {
        const previo = socket;
        socket = null;
        try { previo.close(); } catch {}
      }
      return;
    }

    if (!socket) {
      conectar();
      return;
    }

    if (socket.readyState === 1) {
      const agregados = [...deseados].filter(id => !suscritos.has(id));
      const quitados = [...suscritos].filter(id => !deseados.has(id));
      if (agregados.length > 0) {
        enviarJson({ assets_ids: agregados, operation: 'subscribe', custom_feature_enabled: true });
      }
      if (quitados.length > 0) {
        enviarJson({ assets_ids: quitados, operation: 'unsubscribe' });
      }
      suscritos = new Set(deseados);
    }
  }

  function leerCuotaToken(tokenId) {
    if (!tokenId) return { cuota: null, actualizadoEn: 0 };
    const estado = libros.get(String(tokenId));
    if (!estado) return { cuota: null, actualizadoEn: 0 };
    const wsAbierto = socket && socket.readyState === 1;
    const vigente = (estado.origen === 'ws' && wsAbierto) || (ahora() - estado.actualizadoEn <= maxEdadSinWsMs);
    if (!vigente) return { cuota: null, actualizadoEn: 0 };
    return {
      cuota: cuotaDesdeLibroPolymarket(estado, { maxSpread }),
      actualizadoEn: estado.actualizadoEn
    };
  }

  function leerCuotas1X2(tokens) {
    if (!tokens) return null;
    const h = leerCuotaToken(tokens.h);
    const d = leerCuotaToken(tokens.d);
    const a = leerCuotaToken(tokens.a);
    if (h.cuota === null && d.cuota === null && a.cuota === null) return null;
    return {
      local: h.cuota,
      empate: d.cuota,
      visita: a.cuota,
      fuente: 'en vivo · Polymarket WS',
      actualizadoEn: Math.max(h.actualizadoEn, d.actualizadoEn, a.actualizadoEn)
    };
  }

  function leerCuotasFerrari(tokens, esLocal) {
    const cuotas = leerCuotas1X2(tokens);
    if (!cuotas) return null;
    const ferrari = esLocal ? cuotas.local : cuotas.visita;
    const underdog = esLocal ? cuotas.visita : cuotas.local;
    if (ferrari === null && underdog === null) return null;
    return {
      ferrari,
      underdog,
      empate: cuotas.empate,
      fuente: 'Polymarket WS'
    };
  }

  function cerrar() {
    cerradoManual = true;
    deseados.clear();
    suscritos.clear();
    limpiarTimers();
    if (socket) {
      const previo = socket;
      socket = null;
      try { previo.close(); } catch {}
    }
  }

  return {
    sembrarPrecios,
    sincronizarTokens,
    procesarMensaje,
    leerCuotas1X2,
    leerCuotasFerrari,
    cerrar,
    estadoConexion: () => ({
      conectado: Boolean(socket && socket.readyState === 1),
      deseados: deseados.size,
      suscritos: suscritos.size,
      libros: libros.size
    })
  };
}

module.exports = {
  cuotaDesdeLibroPolymarket,
  crearClienteWsPolymarket
};
