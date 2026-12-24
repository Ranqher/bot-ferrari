const assert = require('node:assert/strict');
const test = require('node:test');
const { cargarCatalogoMagic } = require('./catalogoMagic');
const { diagnosticarFerrari, filtrarCatalogo } = require('./vinculoMercados');

const primera = Array.from({ length: 500 }, (_, i) => ({ sport: 'fb', event_id: `evento-${i}`, event_type: i === 499 ? 'multirunner' : 'normal' }));

test('busca y verifica Inter Miami en la segunda página usando el cursor sin filtrar', async () => {
  const inter = { sport: 'fb', event_id: '2026-11-28,557,10021073', event_type: 'normal',
    home: 'Columbus Crew', away: 'Inter Miami', start_time: '2026-11-28T01:00:00Z' };
  const llamadas = [];
  const eventos = await cargarCatalogoMagic(async params => {
    assert.equal(params.get('sport'), 'fb');
    assert.equal(params.get('limit'), '500');
    llamadas.push(params.get('after'));
    return llamadas.length === 1 ? primera : [primera[0], inter];
  });
  assert.deepEqual(llamadas, [null, 'fb,evento-499']);
  assert.equal(eventos.length, 500);
  assert.deepEqual(filtrarCatalogo(eventos, 'miami'), [inter]);
  assert.equal(diagnosticarFerrari(eventos, {
    partido: 'Columbus Crew vs Inter Miami', fecha: '2026-11-27T21:00:00-04:00'
  }).eventId, inter.event_id);
});

test('no devuelve un catálogo parcial si falla una página o el cursor no avanza', async () => {
  let llamadas = 0;
  await assert.rejects(cargarCatalogoMagic(async () => ++llamadas === 1 ? primera : null), /Página de MagicMarkets inválida/);
  await assert.rejects(cargarCatalogoMagic(async () => primera), /Cursor repetido/);
});