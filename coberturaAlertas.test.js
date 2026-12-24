const test = require('node:test');
const assert = require('node:assert/strict');
const { estadisticasParaAlertas, puedeConsultarCobertura } = require('./coberturaAlertas');

test('exige datos numéricos de ambos equipos por ID, sin exigir xG', () => {
  const equipo = (id, value) => ({ team: { id }, statistics: [{ type: 'Total Shots', value }] });
  const local = equipo(1, 0);
  const visita = equipo(2, '1');
  const partido = { teams: { home: { id: 1 }, away: { id: 2 } } };
  assert.deepEqual(estadisticasParaAlertas({ ...partido, statistics: [visita, local] }), { local: local.statistics, visita: visita.statistics });
  for (const statistics of [undefined, [], [local], [local, equipo(3, 2)], [local, equipo(2, null)]]) {
    assert.equal(estadisticasParaAlertas({ ...partido, statistics }), null);
  }
});

test('espera 15 minutos después de una respuesta sin estadísticas', () => {
  const sinDatos = { coberturaAlertas: { disponible: false, comprobadaEn: 1000 } };
  const conDatos = { coberturaAlertas: { disponible: true, comprobadaEn: 1000 } };
  assert.equal(puedeConsultarCobertura({}, 1000), true);
  assert.equal(puedeConsultarCobertura(sinDatos, 1000 + 899999), false);
  assert.equal(puedeConsultarCobertura(sinDatos, 1000 + 900000), true);
  assert.equal(puedeConsultarCobertura(conDatos, 1000), true);
});