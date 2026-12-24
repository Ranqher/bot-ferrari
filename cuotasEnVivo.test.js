const assert = require('node:assert/strict');
const test = require('node:test');
const { leerCuotasEnVivo, crearIndiceCuotas1X2EnVivo, consultarCuotasEnVivo } = require('./cuotasEnVivo');

const valor = (value, odd, opciones = {}) => ({ value, odd, handicap: null, suspended: false, ...opciones });
const mercado = { id: 1, name: 'Fulltime Result', values: [valor('Home', '2.50'), valor('Away', '1.60')] };
const partido = { fixture: { id: 10 }, status: { stopped: false, blocked: false, finished: false }, odds: [mercado] };

test('lee únicamente el ganador del partido correcto y orienta las cuotas por lado', () => {
  const datos = [{ ...partido, fixture: { id: 11 } }, partido];
  assert.deepEqual(leerCuotasEnVivo(datos, 10, true), { ferrari: 2.5, underdog: 1.6 });
  assert.deepEqual(leerCuotasEnVivo(datos, 10, false), { ferrari: 1.6, underdog: 2.5 });
  assert.deepEqual(leerCuotasEnVivo(datos, 12, true), { ferrari: null, underdog: null });
});

test('ignora suspensión, hándicap, mercados ajenos y cuotas inválidas por lado', () => {
  const odds = [{ ...mercado, name: 'First Half Winner' }, { ...mercado, values: [
    valor('Home', '2.50', { suspended: true }), valor('Home', '3.00', { handicap: '-1' }), valor('Away', '1.65')
  ] }];
  assert.deepEqual(leerCuotasEnVivo([{ ...partido, odds }], 10, true), { ferrari: null, underdog: 1.65 });
  for (const clave of ['stopped', 'blocked', 'finished']) {
    assert.deepEqual(leerCuotasEnVivo([{ ...partido, status: { ...partido.status, [clave]: true } }], 10, true), { ferrari: null, underdog: null });
  }
  for (const odd of [null, '', '1', 'NaN', 'Infinity']) {
    const datos = [{ ...partido, odds: [{ ...mercado, values: [valor('Home', odd)] }] }];
    assert.equal(leerCuotasEnVivo(datos, 10, true).ferrari, null);
  }
});

test('acepta cuotas en vivo cuando API-Football omite flags no suspendidos', () => {
  const respuesta = [{
    fixture: { id: 10 },
    odds: [{ name: 'Match Winner', values: [
      { value: 'Home', odd: '2.50' },
      { value: 'Draw', odd: '3.20' },
      { value: 'Away', odd: '1.60' }
    ] }]
  }];
  assert.deepEqual(leerCuotasEnVivo(respuesta, 10, true), { ferrari: 2.5, underdog: 1.6 });
});

test('consulta solo el endpoint en vivo y rechaza errores del proveedor', async () => {
  assert.deepEqual(await consultarCuotasEnVivo(async (ruta, opciones) => {
    assert.equal(ruta, '/odds/live');
    assert.equal(opciones.timeout, 5000);
    return { response: [partido] };
  }), [partido]);
  await assert.rejects(consultarCuotasEnVivo(async () => ({ errors: { plan: 'No disponible' }, response: [] })), /API-Football/);
});

test('permite pedir cuotas en vivo de un fixture omitido por la respuesta global', async () => {
  assert.deepEqual(await consultarCuotasEnVivo(async (ruta, opciones) => {
    assert.equal(ruta, '/odds/live?fixture=10');
    assert.equal(opciones.timeout, 5000);
    return { response: [partido] };
  }, 10), [partido]);
});

test('indexa cuotas en vivo una vez y conserva la primera coincidencia por fixture', () => {
  const segundo = { ...partido, odds: [{ ...mercado, values: [valor('Home', '9.00')] }] };
  const indice = crearIndiceCuotas1X2EnVivo([partido, segundo]);
  assert.deepEqual(leerCuotasEnVivo(indice, 10, true), { ferrari: 2.5, underdog: 1.6 });
  assert.deepEqual(leerCuotasEnVivo(indice, 12, false), { ferrari: null, underdog: null });
});