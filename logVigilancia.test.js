const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { crearLogVigilancia } = require('./logVigilancia');

test('escribe JSONL y omite eventos repetidos con la misma clave', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logv-'));
  const log = crearLogVigilancia({ dir, ahora: () => new Date('2026-12-09T10:00:00Z') });
  assert.equal(log.registrar('DESCARTE', { motivo: 'x' }, { clave: 'a' }), true);
  assert.equal(log.registrar('DESCARTE', { motivo: 'x' }, { clave: 'a' }), false);
  assert.equal(log.registrar('DESCARTE', { motivo: 'y' }, { clave: 'a' }), true);
  const lineas = fs.readFileSync(path.join(dir, 'vigilancia-2026-12-09.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lineas.length, 2);
  assert.equal(JSON.parse(lineas[1]).motivo, 'y');
});

test('leerUltimos filtra y limita; formatearEvento escapa HTML', () => {
  const { formatearEvento } = require('./logVigilancia');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logv-'));
  const log = crearLogVigilancia({ dir, ahora: () => new Date('2026-12-09T10:00:00Z') });
  log.registrar('DESCARTE', { partido: 'A <b> vs B', escenario: '1A', motivo: 'm1', minuto: 40, marcador: '1-1' });
  log.registrar('ALERTA', { partido: 'C vs D', escenario: '2A', minuto: 50, marcador: '0-1', cuota: 3.4 });
  log.registrar('DESCARTE', { partido: 'C vs D', escenario: '2B', motivo: 'm2', minuto: 51, marcador: '0-1' });
  assert.equal(log.leerUltimos({ n: 2 }).length, 2);
  assert.deepEqual(log.leerUltimos({ n: 10, filtro: 'alerta' }).map(e => e.escenario), ['2A']);
  assert.equal(log.leerUltimos({ n: 10, filtro: 'nada' }).length, 0);
  assert.match(formatearEvento(log.leerUltimos({ n: 3 })[0]), /A &lt;b&gt; vs B/);
});

test('formatearEvento muestra RADAR, PELIGRO_ROJA y DESCARTE con porcentajes', () => {
  const { formatearEvento } = require('./logVigilancia');
  const r = formatearEvento({
    ts: '2026-12-09T10:00:00Z', tipo: 'RADAR', partido: 'Real vs Rival',
    escenario: '1A', nivel: 'RADAR_CUOTA', minuto: 55, marcador: '0-0', cuota: 2.3, statsPct: 75
  });
  assert.match(r, /RADAR_CUOTA/);
  assert.match(r, /stats 75%/);
  const roja = formatearEvento({
    ts: '2026-12-09T10:01:00Z', tipo: 'PELIGRO_ROJA', partido: 'Real vs Rival',
    minuto: 60, marcador: '0-0', rojas: 1
  });
  assert.match(roja, /PELIGRO ROJA Ferrari \(1\)/);
  const desc = formatearEvento({
    ts: '2026-12-09T10:02:00Z', tipo: 'DESCARTE', partido: 'Real vs Rival',
    escenario: '1A', motivo: 'bajo umbral', minuto: 61, marcador: '0-0', statsPct: 30, cuotaPct: 100
  });
  assert.match(desc, /stats 30% cuota 100%/);
});
