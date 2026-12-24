const assert = require('node:assert/strict');
const test = require('node:test');
const { extraerMercado1X2Polymarket, cargarCatalogoPolymarket } = require('./catalogoPolymarket');

function eventoEjemplo() {
  return {
    id: '1089916',
    slug: 'lal-ray-bil-2026-10-10',
    title: 'Rayo Vallecano de Madrid vs. Athletic Club',
    startDate: '2026-10-01T12:00:00Z',
    startTime: '2026-12-09T19:00:00Z',
    tags: [{ slug: 'sports' }, { slug: 'games' }, { slug: 'soccer' }, { slug: 'la-liga' }],
    markets: [
      {
        sportsMarketType: 'moneyline',
        groupItemTitle: 'Athletic Club',
        question: 'Will Athletic Club win?',
        gameStartTime: '2026-12-09 19:00:00+00',
        outcomes: '["Yes", "No"]',
        clobTokenIds: '["tok-away-yes", "tok-away-no"]',
        bestBid: 0.4,
        bestAsk: 0.41
      },
      {
        sportsMarketType: 'moneyline',
        groupItemTitle: 'Draw (Rayo Vallecano de Madrid vs. Athletic Club)',
        question: 'Will Rayo Vallecano de Madrid vs. Athletic Club end in a draw?',
        outcomes: '["Yes", "No"]',
        clobTokenIds: '["tok-draw-yes", "tok-draw-no"]',
        bestBid: 0.29,
        bestAsk: 0.3
      },
      {
        sportsMarketType: 'moneyline',
        groupItemTitle: 'Rayo Vallecano de Madrid',
        question: 'Will Rayo Vallecano de Madrid win?',
        outcomes: '["Yes", "No"]',
        clobTokenIds: '["tok-home-yes", "tok-home-no"]',
        bestBid: 0.3,
        bestAsk: 0.32
      }
    ]
  };
}

test('extraerMercado1X2Polymarket extrae tokens h/d/a en orden aunque vengan desordenados y usa startTime', () => {
  const res = extraerMercado1X2Polymarket(eventoEjemplo());
  assert.equal(res.event_id, '1089916');
  assert.equal(res.home, 'Rayo Vallecano de Madrid');
  assert.equal(res.away, 'Athletic Club');
  assert.equal(res.start_time, '2026-12-09T19:00:00.000Z');
  assert.equal(res.competition_slug, 'la-liga');
  assert.deepEqual(res.tokens, { h: 'tok-home-yes', d: 'tok-draw-yes', a: 'tok-away-yes' });
  assert.deepEqual(res.preciosIniciales.h, { bestBid: 0.3, bestAsk: 0.32 });
});

test('extraerMercado1X2Polymarket descarta sub-mercados, outrights y fechas inválidas', () => {
  const base = eventoEjemplo();
  assert.equal(extraerMercado1X2Polymarket({ ...base, markets: base.markets.slice(0, 2) }), null);
  assert.equal(extraerMercado1X2Polymarket({ ...base, title: 'MLS Cup Winner 2026' }), null);
  assert.equal(extraerMercado1X2Polymarket({
    ...base,
    startTime: null,
    markets: base.markets.map(m => ({ ...m, gameStartTime: null }))
  }), null);

  // Soporta gameStartTime con espacio cuando no viene startTime
  const sinStartTime = { ...base, startTime: undefined };
  assert.equal(extraerMercado1X2Polymarket(sinStartTime).start_time, '2026-12-09T19:00:00.000Z');
});

test('cargarCatalogoPolymarket pagina, filtra por tag_id=100350 y deduplica eventos', async () => {
  const ev1 = eventoEjemplo();
  const ev2 = { ...eventoEjemplo(), id: '2000', slug: 'epl-ars-che', title: 'Arsenal vs Chelsea' };
  const sub = { ...eventoEjemplo(), id: 'sub-1', title: 'Rayo vs Athletic - Halftime Result', markets: [] };
  const llamadas = [];

  const catalogo = await cargarCatalogoPolymarket(async params => {
    llamadas.push(Object.fromEntries(params));
    if (params.get('offset') === '0') return [ev1, sub];
    if (params.get('offset') === '2') return [ev1, ev2];
    return [];
  }, { limite: 2, ahora: () => Date.parse('2026-12-09T10:00:00Z') });

  assert.equal(llamadas.length, 3);
  assert.equal(llamadas[0].tag_id, '100350');
  assert.equal(llamadas[0].offset, '0');
  assert.equal(llamadas[1].offset, '2');
  assert.equal(llamadas[2].offset, '4');
  assert.deepEqual(catalogo.map(e => e.event_id), ['1089916', '2000']);
});
