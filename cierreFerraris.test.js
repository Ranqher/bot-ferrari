const test = require('node:test');
const assert = require('node:assert/strict');
const { ferrariActivo, partidoTerminado, crearRevisionCierres } = require('./cierreFerraris');

test('revisa partidos atrasados en un solo lote y no borra su historial', async () => {
  let momento = Date.parse('2026-11-28T13:00:00Z');
  const fecha = '2026-11-28T10:00:00Z';
  const datos = {
    1: { fixtureId: 1, fecha, magicEventId: null, alertasEnviadas: { '1A': true } },
    2: { fixtureId: 2, fecha, magicEventId: 'mercado' },
    3: { fixtureId: 3, fecha, cierreVigilancia: 'ROJA_FERRARI' },
    4: { fixtureId: 4, fecha, finalizado: true },
    5: { fixtureId: 5, fecha: '2026-11-28T12:00:00Z' },
    6: { fixtureId: 6, fecha, ultimoEstado: { actualizadoEn: momento - 60000 } }
  };
  const consultas = [];
  let guardados = 0;
  const revisar = crearRevisionCierres({ cargar: () => datos, guardar: () => guardados++, estaEnPausa: () => false,
    ahora: () => momento, capturar: p => ({ minuto: p.fixture.status.elapsed }), consultar: async ruta => {
      consultas.push(ruta);
      return { response: [{ fixture: { id: 2, status: { short: 'PST' } } }, { fixture: { id: 1, status: { short: 'FT', elapsed: 90 } } }] };
    } });
  assert.deepEqual((await revisar()).map(f => f.fixtureId), [1]);
  momento += 60000;
  assert.deepEqual(await revisar(), []);
  assert.deepEqual(consultas, ['/fixtures?ids=1-2']);
  assert.equal(guardados, 1);
  assert.equal(datos[1].estadoCierre, 'FT');
  assert.deepEqual(datos[1].alertasEnviadas, { '1A': true });
  assert.deepEqual(Object.values(datos).filter(ferrariActivo).map(f => f.fixtureId), [2, 5, 6]);
  for (const estado of ['2H', 'PST', 'SUSP', undefined]) assert.equal(partidoTerminado(estado), false);
});

test('no consulta con cuota agotada', async () => {
  const revisar = crearRevisionCierres({ cargar: () => assert.fail('No debe iniciar consultas'), estaEnPausa: () => true });
  assert.deepEqual(await revisar(), []);
});