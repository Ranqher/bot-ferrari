const assert = require('node:assert/strict');
const test = require('node:test');
const { CuotaDiariaAgotada, crearControlCuota, leerXg } = require('./avisosCuota');
const { ESCENARIOS } = require('./motorReglas');

test('permite el xG ausente pero evalúa un cero real en modo normal', () => {
  const anterior = process.env.ALERTAS_MODO_TEST;
  process.env.ALERTAS_MODO_TEST = 'false';
  try {
    const regla = ESCENARIOS.find(e => e.id === '1A');
    const stats = {
      tarjetasRojasFerrari: 0, rematesPuertaFerrari: 4, cornersFerrari: 3,
      posesionFerrari: 60, rematesTotalesFerrari: 8, rematesTotalesRival: 4,
      golesNormalesFerrari: 0, golesPenalFerrari: 0
    };
    assert.equal(leerXg([]), null);
    assert.equal(leerXg([{ type: 'expected_goals', value: null }]), null);
    assert.equal(regla.validarStats(40, { ...stats, xgFerrari: leerXg([]) }), true);
    assert.equal(regla.validarStats(40, { ...stats, xgFerrari: leerXg([{ type: 'expected_goals', value: '0' }]) }), false);
    assert.equal(regla.validarStats(40, { ...stats, cornersFerrari: 0, xgFerrari: null }), false);
  } finally {
    if (anterior === undefined) delete process.env.ALERTAS_MODO_TEST;
    else process.env.ALERTAS_MODO_TEST = anterior;
  }
});

test('pausa solo al confirmar agotamiento diario y se recupera a medianoche UTC', () => {
  let ahora = Date.UTC(2026, 10, 28, 23, 58);
  const control = crearControlCuota(() => ahora);
  control.registrar({ ok: false, status: 429, headers: new Headers({ 'x-ratelimit-remaining': '0' }) }, { errors: { requests: 'Limit per minute' } });
  assert.equal(control.pausaHasta, 0);
  assert.throws(() => control.registrar({ ok: true, headers: new Headers() }, { errors: { requests: 'Request limit reached for the day' } }), CuotaDiariaAgotada);
  const reset = Date.UTC(2026, 10, 29);
  assert.equal(control.pausaHasta, reset);
  ahora = reset;
  assert.equal(control.pausaHasta, 0);
  assert.doesNotThrow(() => control.registrar({ ok: true, headers: new Headers({ 'x-ratelimit-requests-remaining': '0' }) }, { response: [{}] }));
  assert.equal(control.pausaHasta, reset + 86400000);
});
