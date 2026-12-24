const assert = require('node:assert/strict');
const test = require('node:test');
const { crearConsultaPartidosDia } = require('./partidosDia');

test('consulta la fecha local y reutiliza la lista hasta el cambio de día', async () => {
  const rutas = [];
  const consultar = crearConsultaPartidosDia(async ruta => {
    rutas.push(new URLSearchParams(ruta.split('?')[1]));
    return { errors: [], response: [{ fixture: { id: 1 } }] };
  });

  const noche = new Date(2026, 10, 27, 20, 39);
  assert.deepEqual(await consultar(noche), [{ fixture: { id: 1 } }]);
  await consultar(noche);
  await consultar(new Date(2026, 10, 28, 0, 1));
  assert.deepEqual(rutas.map(params => params.get('date')), ['2026-11-27', '2026-11-28']);
  assert.equal(rutas[0].get('timezone'), Intl.DateTimeFormat().resolvedOptions().timeZone);
});

test('distingue cuota agotada de una lista vacía válida y no guarda el error', async () => {
  let llamadas = 0;
  const consultar = crearConsultaPartidosDia(async () => ++llamadas === 1
    ? { errors: { requests: 'Daily limit reached' }, response: [] }
    : { errors: [], response: [] });
  const ahora = new Date(2026, 10, 27, 20, 39);

  await assert.rejects(consultar(ahora), /límite de solicitudes/);
  assert.deepEqual(await consultar(ahora), []);
  assert.deepEqual(await consultar(ahora), []);
  assert.equal(llamadas, 2);
});

test('distingue errores genéricos y respuestas sin lista de partidos', async () => {
  const conError = crearConsultaPartidosDia(async () => ({ errors: { token: 'Invalid key' } }));
  const sinLista = crearConsultaPartidosDia(async () => ({ errors: [] }));
  await assert.rejects(conError(), /devolvió un error/);
  await assert.rejects(sinLista(), /no devolvió una lista válida/);
});