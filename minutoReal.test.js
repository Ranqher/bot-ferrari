const assert = require('node:assert/strict');
const test = require('node:test');
const { calcularMinutoReal } = require('./minutoReal');

test('1H respeta tiempo reglamentario y muestra añadido sin pasarse de 45 en reglas', () => {
  const ahora = Date.UTC(2026, 11, 9, 16, 0, 0);
  const segInicio1H = Math.floor((ahora - 47 * 60000) / 1000); // minuto 48 (dentro de margen +-3 de 45)
  assert.deepEqual(
    calcularMinutoReal({ fixture: { status: { short: '1H', elapsed: 43, extra: null } } }),
    { minuto: 43, visible: "43'", fuente: 'api' }
  );
  assert.deepEqual(
    calcularMinutoReal({
      fixture: { status: { short: '1H', elapsed: 45, extra: 4 }, periods: { first: segInicio1H } }
    }, ahora),
    { minuto: 45, visible: "45+4'", fuente: 'reloj' }
  );
  assert.deepEqual(
    calcularMinutoReal({ fixture: { status: { short: 'HT', elapsed: 45, extra: null } } }),
    { minuto: 45, visible: "45'", fuente: 'api' }
  );
});

test('2H reconcilia periods.second dentro del margen de 3 min e ignora desvíos mayores', () => {
  const ahora = Date.UTC(2026, 11, 9, 16, 0, 0);
  const segHace27Min = Math.floor((ahora - 27 * 60000) / 1000);
  assert.deepEqual(
    calcularMinutoReal({
      fixture: { status: { short: '2H', elapsed: 70, extra: null }, periods: { second: segHace27Min } }
    }, ahora),
    { minuto: 73, visible: "73'", fuente: 'reloj' }
  );

  const segMuyDesviado = Math.floor((ahora - 40 * 60000) / 1000);
  assert.deepEqual(
    calcularMinutoReal({
      fixture: { status: { short: '2H', elapsed: 70, extra: null }, periods: { second: segMuyDesviado } }
    }, ahora),
    { minuto: 70, visible: "70'", fuente: 'api' }
  );
});

test('2H mantiene minuto 88 exacto, añade extra desde el 90 y reporta NS', () => {
  assert.deepEqual(
    calcularMinutoReal({ fixture: { status: { short: '2H', elapsed: 88, extra: null } } }),
    { minuto: 88, visible: "88'", fuente: 'api' }
  );
  assert.deepEqual(
    calcularMinutoReal({ fixture: { status: { short: '2H', elapsed: 90, extra: 3 } } }),
    { minuto: 93, visible: "90+3'", fuente: 'api' }
  );
  assert.deepEqual(
    calcularMinutoReal({ fixture: { status: { short: 'NS', elapsed: null } } }),
    { minuto: null, visible: null, fuente: 'api' }
  );
});
