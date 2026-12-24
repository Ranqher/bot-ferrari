const assert = require('node:assert/strict');
const test = require('node:test');
const { crearConsultaDetallesFixture } = require('./detallesFixture');

const partido = { fixture: { id: 12 }, statistics: ['embedded'], events: ['embedded'] };

test('consulta estadísticas y eventos por sus endpoints y reutiliza la caché', async () => {
  const llamadas = [];
  const consultar = crearConsultaDetallesFixture({
    ttlMs: 120000,
    consultar: async ruta => {
      llamadas.push(ruta);
      return { response: ruta.includes('/statistics?') ? [{ team: { id: 1 }, statistics: [] }] : [{ type: 'Goal' }] };
    }
  });

  const primero = await consultar(partido);
  const segundo = await consultar(partido);

  assert.deepEqual(llamadas, ['/fixtures/statistics?fixture=12', '/fixtures/events?fixture=12']);
  assert.deepEqual(primero.partido.statistics, [{ team: { id: 1 }, statistics: [] }]);
  assert.deepEqual(primero.partido.events, [{ type: 'Goal' }]);
  assert.deepEqual(segundo, primero);
  assert.deepEqual(primero.errores, []);
});

test('/estado puede forzar una consulta nueva en cada ejecución', async () => {
  const llamadas = [];
  const consultar = crearConsultaDetallesFixture({
    consultar: async ruta => {
      llamadas.push(ruta);
      return { response: [] };
    }
  });

  await consultar(partido, { forzar: true });
  await consultar(partido, { forzar: true });

  assert.deepEqual(llamadas, [
    '/fixtures/statistics?fixture=12', '/fixtures/events?fixture=12',
    '/fixtures/statistics?fixture=12', '/fixtures/events?fixture=12'
  ]);
});

test('informa errores sin usar datos embebidos y vuelve a intentar el endpoint fallido', async () => {
  let intentosStats = 0;
  const consultar = crearConsultaDetallesFixture({
    consultar: async ruta => {
      if (ruta.includes('/statistics?') && intentosStats++ === 0) throw new Error('timeout');
      return { response: [] };
    }
  });

  const primero = await consultar(partido);
  const segundo = await consultar(partido);

  assert.equal(primero.partido.statistics, undefined);
  assert.deepEqual(primero.partido.events, []);
  assert.equal(primero.errores.length, 1);
  assert.equal(primero.errores[0].endpoint, 'statistics');
  assert.deepEqual(segundo.errores, []);
  assert.deepEqual(segundo.partido.statistics, []);
});

test('evita llamadas paralelas duplicadas al mismo fixture', async () => {
  const llamadas = [];
  const resolveres = [];
  const consultar = crearConsultaDetallesFixture({
    consultar: ruta => {
      llamadas.push(ruta);
      return new Promise(resolve => { resolveres.push(() => resolve({ response: [] })); });
    }
  });

  const primera = consultar(partido);
  const segunda = consultar(partido);
  await new Promise(resolve => setImmediate(resolve));
  resolveres.shift()();
  await new Promise(resolve => setImmediate(resolve));
  resolveres.shift()();
  await Promise.all([primera, segunda]);

  assert.deepEqual(llamadas, ['/fixtures/statistics?fixture=12', '/fixtures/events?fixture=12']);
});

test('no intenta consultar eventos después de agotarse la cuota', async () => {
  const llamadas = [];
  let enPausa = false;
  const consultar = crearConsultaDetallesFixture({
    estaEnPausa: () => enPausa,
    consultar: async ruta => {
      llamadas.push(ruta);
      enPausa = true;
      throw new Error('cuota agotada');
    }
  });

  const resultado = await consultar(partido);

  assert.deepEqual(llamadas, ['/fixtures/statistics?fixture=12']);
  assert.equal(resultado.errores.length, 1);
});
