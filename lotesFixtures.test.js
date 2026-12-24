const test = require('node:test');
const assert = require('node:assert/strict');
const { agruparFixtures, consultarLoteFixtures } = require('./lotesFixtures');

test('agrupa hasta 20 partidos, sin duplicar IDs ni consultar sin candidatos', () => {
  const ids = Array.from({ length: 21 }, (_, i) => i + 1);
  assert.deepEqual(agruparFixtures([]), []);
  assert.deepEqual(agruparFixtures([...ids, 3, null, 0]), [ids.slice(0, 20), [21]]);
});

test('una sola consulta conserva el vínculo por ID aun con orden inverso o datos incompletos', async () => {
  const rutas = [];
  const partido = id => ({ fixture: { id, status: { short: '2H' } } });
  const resultados = await consultarLoteFixtures([1, 2, 3], async ruta => {
    rutas.push(ruta);
    return { response: [partido(3), partido(99), partido(1)] };
  });
  assert.deepEqual(rutas, ['/fixtures?ids=1-2-3']);
  assert.equal(resultados.get(1).fixture.id, 1);
  assert.equal(resultados.get(3).fixture.id, 3);
  assert.equal(resultados.has(2), false);
  assert.equal(resultados.has(99), false);
});

test('usa id para un solo partido y no hace consultas individuales de respaldo', async () => {
  const rutas = [];
  const consultar = async ruta => {
    rutas.push(ruta);
    return { errors: { plan: 'no disponible' }, response: [] };
  };
  await assert.rejects(consultarLoteFixtures([1], consultar), /rechazó el lote/);
  await assert.rejects(consultarLoteFixtures([1, 2], consultar), /rechazó el lote/);
  assert.deepEqual(rutas, ['/fixtures?id=1', '/fixtures?ids=1-2']);
});