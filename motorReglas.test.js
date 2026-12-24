const assert = require('node:assert/strict');
const test = require('node:test');
const { evaluarPartido } = require('./motorReglas');

test('0A y 0B no exigen posesión, pero mantienen el filtro de rojas y cuotas', () => {
  const ferrari = { lado: 'LOCAL', nivel: 'NIVEL_1' };
  const cuotas = { ferrari: 2.5, underdog: 1.66 };
  const evaluar = (stats, precios = cuotas) => evaluarPartido(ferrari, 20, 0, 0, precios, stats).map(e => e.id);

  assert.deepEqual(evaluar({ tarjetasRojasFerrari: 0, posesionFerrari: 30 }), ['0A', '0B']);
  assert.deepEqual(evaluar({ tarjetasRojasFerrari: 0 }), ['0A', '0B']);
  assert.deepEqual(evaluar({ tarjetasRojasFerrari: 1 }), []);
  assert.deepEqual(evaluar({ tarjetasRojasFerrari: 0 }, { ferrari: 2.49, underdog: 1.67 }), []);
});

test('EMPATE y PIERDE_1_O_2 aplican a marcadores altos como 2-3, 2-4 y 3-3', () => {
  const ferrari = { lado: 'LOCAL', nivel: 'NIVEL_2_3' };
  const stats = {
    tarjetasRojasFerrari: 0,
    rematesPuertaFerrari: 8,
    rematesTotalesFerrari: 20,
    rematesTotalesRival: 6,
    cornersFerrari: 8,
    posesionFerrari: 65,
    xgFerrari: 3.0,
    golesNormalesFerrari: 2,
    golesPenalFerrari: 0
  };
  const cuotas = { ferrari: 3.5, underdog: 1.5 };

  assert.deepEqual(evaluarPartido(ferrari, 80, 2, 3, cuotas, stats).map(e => e.id), ['2A', '2B']);
  assert.deepEqual(evaluarPartido(ferrari, 80, 2, 4, cuotas, stats).map(e => e.id), ['2A', '2B']);
  assert.deepEqual(evaluarPartido(ferrari, 80, 3, 3, cuotas, stats).map(e => e.id), ['1A']);
  assert.deepEqual(evaluarPartido(ferrari, 80, 1, 4, cuotas, stats).map(e => e.id), []);
});

test('remates a puerta exigidos suman +1 por gol propio desde el 2.º gol (Opción A)', () => {
  const ferrari = { lado: 'LOCAL', nivel: 'NIVEL_2_3' };
  const cuotas = { ferrari: 3.5, underdog: 1.5 };
  const base = {
    tarjetasRojasFerrari: 0,
    rematesTotalesFerrari: 20,
    rematesTotalesRival: 6,
    cornersFerrari: 6,
    posesionFerrari: 65,
    xgFerrari: 3.5
  };

  // Con 0 o 1 gol propio en min 80 (tramo 6): exige 6 a puerta
  assert.deepEqual(
    evaluarPartido(ferrari, 80, 0, 1, cuotas, { ...base, rematesPuertaFerrari: 6, golesNormalesFerrari: 0, golesPenalFerrari: 0 }).map(e => e.id),
    ['2A', '2B']
  );
  assert.deepEqual(
    evaluarPartido(ferrari, 80, 1, 2, cuotas, { ...base, rematesPuertaFerrari: 5, golesNormalesFerrari: 1, golesPenalFerrari: 0 }).map(e => e.id),
    []
  );
  assert.deepEqual(
    evaluarPartido(ferrari, 80, 1, 2, cuotas, { ...base, rematesPuertaFerrari: 6, golesNormalesFerrari: 1, golesPenalFerrari: 0 }).map(e => e.id),
    ['2A', '2B']
  );

  // Con 2 goles propios (2-3) en min 80: exige 6 + 1 = 7 a puerta
  assert.deepEqual(
    evaluarPartido(ferrari, 80, 2, 3, cuotas, { ...base, rematesPuertaFerrari: 6, golesNormalesFerrari: 2, golesPenalFerrari: 0 }).map(e => e.id),
    []
  );
  assert.deepEqual(
    evaluarPartido(ferrari, 80, 2, 3, cuotas, { ...base, rematesPuertaFerrari: 7, golesNormalesFerrari: 2, golesPenalFerrari: 0 }).map(e => e.id),
    ['2A', '2B']
  );

  // Con 3 goles propios (2 normales + 1 penal en 3-3) en min 80: exige 6 + 2 = 8 a puerta
  assert.deepEqual(
    evaluarPartido(ferrari, 80, 3, 3, cuotas, { ...base, rematesPuertaFerrari: 7, golesNormalesFerrari: 2, golesPenalFerrari: 1 }).map(e => e.id),
    []
  );
  assert.deepEqual(
    evaluarPartido(ferrari, 80, 3, 3, cuotas, { ...base, rematesPuertaFerrari: 8, golesNormalesFerrari: 2, golesPenalFerrari: 1 }).map(e => e.id),
    ['1A']
  );
});