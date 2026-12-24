const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { detectarCambios, formatearEventoPartido, liquidacionPosicion } = require('./eventosPartido');
const { crearSilencioEventos } = require('./silencioEventos');
const { posicionAbierta } = require('./posicionOperaciones');

const est = (extra = {}) => ({ golesL: 0, golesV: 0, rojasL: 0, rojasV: 0, estado: '1H', minuto: 10, ...extra });

test('detecta gol, gol anulado, roja, descanso y final', () => {
  assert.deepEqual(detectarCambios(est(), est({ golesV: 1 })).map(c => [c.tipo, c.lado]), [['GOL', 'a']]);
  assert.equal(detectarCambios(est({ golesL: 1 }), est()).at(0).tipo, 'GOL_ANULADO');
  assert.deepEqual(detectarCambios(est(), est({ rojasL: 1 })).map(c => [c.tipo, c.lado]), [['ROJA', 'h']]);
  assert.equal(detectarCambios(est(), est({ estado: 'HT' })).at(0).tipo, 'DESCANSO');
  assert.equal(detectarCambios(est({ estado: '2H' }), est({ estado: 'FT' })).at(0).tipo, 'FINAL');
});

test('sin cambios o sin estado previo no avisa', () => {
  assert.deepEqual(detectarCambios(est(), est()), []);
  assert.deepEqual(detectarCambios(null, est({ golesL: 2 })), []);
  assert.deepEqual(detectarCambios(est({ golesL: null }), est({ golesL: 1 })), []);
});

test('el aviso de final incluye la liquidación de la posición abierta', () => {
  const f = { partido: 'A vs B', lado: 'LOCAL', posicionSimulada: { estado: 'FAVOR_FERRARI', resultados: { h: 5, d: -2, a: -2 } } };
  assert.deepEqual(liquidacionPosicion(f, 2, 0), { clave: 'h', valor: 5 });
  const txt = formatearEventoPartido({ tipo: 'FINAL', estado: 'FT' }, {
    ferrari: f, partido: {}, estadoActual: est({ golesL: 2, golesV: 0, estado: 'FT' }), posicionAbierta: true, posicionTxt: 'Simulada A FAVOR'
  });
  assert.match(txt, /Final del partido/);
  assert.match(txt, /\+5\.00 USDT/);
});

test('el aviso de gol indica si es a favor o en contra y menciona la posición', () => {
  const f = { partido: 'A vs B', lado: 'LOCAL' };
  const partido = {
    teams: { home: { id: 1, name: 'A' }, away: { id: 2, name: 'B' } },
    events: [{ type: 'Goal', detail: 'Normal Goal', team: { id: 2 }, player: { name: 'Pérez' }, time: { elapsed: 33 } }]
  };
  const txt = formatearEventoPartido({ tipo: 'GOL', lado: 'a' }, {
    ferrari: f, partido, estadoActual: est({ golesV: 1 }), posicionAbierta: true, posicionTxt: 'Manual: 1A=ABIERTA'
  });
  assert.match(txt, /en contra de tu Ferrari/);
  assert.match(txt, /Pérez/);
  assert.match(txt, /Posición abierta/);
});

test('silencio global y por partido', () => {
  const archivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sil-')), 's.json');
  const s = crearSilencioEventos({ archivo });
  assert.equal(s.estaSilenciado({}), false);
  assert.equal(s.estaSilenciado({ eventosSilenciados: true }), true);
  s.fijarGlobal(true);
  assert.equal(crearSilencioEventos({ archivo }).estaSilenciado({}), true);
});

test('posicionAbierta distingue posiciones vivas de cerradas', () => {
  assert.equal(posicionAbierta({}), false);
  assert.equal(posicionAbierta({ operaciones: { '1A': 'ABIERTA' } }), true);
  assert.equal(posicionAbierta({ operaciones: { '1A': 'CERRADA' } }), false);
  assert.equal(posicionAbierta({ posicionSimulada: { estado: 'CONTRA_FERRARI' } }), true);
  assert.equal(posicionAbierta({ posicionSimulada: { estado: 'CERRADA' } }), false);
});
