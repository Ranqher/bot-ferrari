const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { cuotaDesdeLibroPolymarket, crearClienteWsPolymarket } = require('./wsPolymarket');

function crearMockWsClass() {
  const instancias = [];
  class MockWebSocket extends EventEmitter {
    constructor(url) {
      super();
      this.url = url;
      this.readyState = 0;
      this.enviados = [];
      instancias.push(this);
    }
    abrir() {
      this.readyState = 1;
      this.emit('open');
    }
    send(payload) {
      this.enviados.push(payload);
    }
    close() {
      this.readyState = 3;
      this.emit('close');
    }
  }
  return { MockWebSocket, instancias };
}

test('cuotaDesdeLibroPolymarket convierte bestAsk a cuota decimal y filtra spreads amplios', () => {
  assert.equal(cuotaDesdeLibroPolymarket({ bestBid: 0.39, bestAsk: 0.4 }), 2.5);
  assert.equal(cuotaDesdeLibroPolymarket({ bestBid: 0.6, bestAsk: 0.62 }), 1.61);
  assert.equal(cuotaDesdeLibroPolymarket({ bestBid: 0.1, bestAsk: 0.5 }, { maxSpread: 0.15 }), null);
  assert.equal(cuotaDesdeLibroPolymarket({ bestBid: null, bestAsk: 0.95 }, { maxSpread: 0.15 }), null);
  assert.equal(cuotaDesdeLibroPolymarket({ bestBid: null, bestAsk: 0.1 }, { maxSpread: 0.15 }), 10);
});

test('crearClienteWsPolymarket calcula bestBid/bestAsk con orden inverso, soporta price_change, best_bid_ask y PONG', t => {
  const { MockWebSocket, instancias } = crearMockWsClass();
  let reloj = 1000;
  const cliente = crearClienteWsPolymarket({
    WebSocketImpl: MockWebSocket,
    heartbeatMs: 50000,
    ahora: () => reloj
  });
  t.after(() => cliente.cerrar());

  const tokens = { h: 'tok-h', d: 'tok-d', a: 'tok-a' };
  cliente.sembrarPrecios(tokens, {
    h: { bestBid: 0.44, bestAsk: 0.45 },
    d: { bestBid: 0.27, bestAsk: 0.28 },
    a: { bestBid: 0.28, bestAsk: 0.29 }
  });
  assert.equal(cliente.leerCuotas1X2(tokens).local, 2.22);

  cliente.sincronizarTokens(['tok-h', 'tok-d', 'tok-a']);
  const ws = instancias[0];
  ws.abrir();
  assert.equal(JSON.parse(ws.enviados[0]).type, 'market');
  assert.deepEqual(JSON.parse(ws.enviados[0]).assets_ids, ['tok-h', 'tok-d', 'tok-a']);

  // PONG y PING en texto plano no deben romper JSON.parse
  ws.emit('message', 'PONG');
  ws.emit('message', 'PING');

  // Snapshot tipo array con bids ascendentes y asks descendentes (orden real de Polymarket)
  ws.emit('message', JSON.stringify([{
    event_type: 'book',
    asset_id: 'tok-h',
    bids: [{ price: '0.10', size: '500' }, { price: '0.39', size: '100' }],
    asks: [{ price: '0.99', size: '500' }, { price: '0.40', size: '120' }]
  }]));
  assert.equal(cliente.leerCuotasFerrari(tokens, true).ferrari, 2.5);

  // price_change actualiza asks y recalcula bestAsk
  ws.emit('message', JSON.stringify({
    event_type: 'price_change',
    price_changes: [
      { asset_id: 'tok-h', side: 'SELL', price: '0.40', size: '0' },
      { asset_id: 'tok-h', side: 'SELL', price: '0.42', size: '50', best_bid: '0.40', best_ask: '0.42' }
    ]
  }));
  assert.equal(cliente.leerCuotasFerrari(tokens, true).ferrari, 2.38);

  // best_bid_ask para visitante
  ws.emit('message', JSON.stringify({
    event_type: 'best_bid_ask',
    asset_id: 'tok-a',
    best_bid: '0.60',
    best_ask: '0.62'
  }));
  assert.equal(cliente.leerCuotasFerrari(tokens, true).underdog, 1.61);

  // Suscripción dinámica agrega/quita tokens y expiración sin WS
  cliente.sincronizarTokens(['tok-h', 'tok-d', 'tok-a', 'tok-extra']);
  assert.deepEqual(JSON.parse(ws.enviados[1]), {
    assets_ids: ['tok-extra'],
    operation: 'subscribe',
    custom_feature_enabled: true
  });

  // Desconectar y envejecer datos > maxEdadSinWsMs debe invalidar lectura
  cliente.cerrar();
  reloj += 130000;
  assert.equal(cliente.leerCuotas1X2(tokens), null);
});
