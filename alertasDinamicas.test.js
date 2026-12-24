const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  crearConfigAlertas, textoConfigAlertas, construirTecladoConfig, normalizarConfig
} = require('./configAlertas');
const {
  ESCENARIOS, MINUTO_FIN_VIGILANCIA, INTERVALO_RADAR_MS, calcularCumplimientoStats, calcularProgresoCuota,
  evaluarEscenariosDinamico, decidirEnvio
} = require('./motorReglas');
const { formatearAlertaDinamica, formatearAlertaRoja } = require('./mensajesAlertas');

test('configAlertas persiste modo y umbral normalizado y genera teclado', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-al-'));
  const archivo = path.join(dir, 'configAlertas.json');
  const cfgApi = crearConfigAlertas({ archivo });
  assert.deepEqual(cfgApi.leer(), { modo: 'dinamico', umbral: 0 });
  assert.deepEqual(cfgApi.guardar({ modo: 'estricto', umbral: 60 }), { modo: 'estricto', umbral: 60 });
  assert.deepEqual(cfgApi.leer(), { modo: 'estricto', umbral: 60 });
  assert.deepEqual(normalizarConfig({ modo: 'otro', umbral: 150 }), { modo: 'dinamico', umbral: 0 });
  assert.deepEqual(normalizarConfig({ modo: 'dinamico', umbral: -10 }), { modo: 'dinamico', umbral: 0 });
  assert.match(textoConfigAlertas({ modo: 'estricto', umbral: 60 }), /Estricto/);
  const teclado = construirTecladoConfig({ modo: 'dinamico', umbral: 50 });
  assert.equal(teclado.inline_keyboard[0][0].callback_data, 'CFG_MODO_dinamico');
  assert.equal(teclado.inline_keyboard[1][2].callback_data, 'CFG_UMB_50');
});

test('calcularCumplimientoStats pondera los 6 requisitos y considera goles en xG', () => {
  const stats = {
    rematesPuertaFerrari: 4,
    rematesTotalesFerrari: 10,
    rematesTotalesRival: 4,
    cornersFerrari: 3,
    posesionFerrari: 60,
    tarjetasRojasFerrari: 0,
    xgFerrari: 1.0,
    golesNormalesFerrari: 0,
    golesPenalFerrari: 0
  };
  assert.equal(calcularCumplimientoStats(40, stats).pct, 100);
  assert.equal(calcularCumplimientoStats(40, stats).completo, true);
  assert.equal(MINUTO_FIN_VIGILANCIA, 88);

  const parcial = calcularCumplimientoStats(88, { ...stats, rematesPuertaFerrari: 3, cornersFerrari: 2, posesionFerrari: 52, xgFerrari: 0.9 });
  assert.equal(parcial.completo, false);
  assert.ok(parcial.pct > 50 && parcial.pct < 100);

  const statsCon2Goles = {
    rematesPuertaFerrari: 6,
    rematesTotalesFerrari: 14,
    rematesTotalesRival: 5,
    cornersFerrari: 5,
    posesionFerrari: 65,
    tarjetasRojasFerrari: 0,
    xgFerrari: 2.5,
    golesNormalesFerrari: 2,
    golesPenalFerrari: 0
  };
  const faltaPuerta = calcularCumplimientoStats(80, statsCon2Goles);
  assert.equal(faltaPuerta.items.find(i => i.clave === 'puerta').req, 7);
  assert.equal(faltaPuerta.items.find(i => i.clave === 'puerta').ok, false);
  assert.equal(faltaPuerta.completo, false);

  const cumplePuerta = calcularCumplimientoStats(80, { ...statsCon2Goles, rematesPuertaFerrari: 7 });
  assert.equal(cumplePuerta.items.find(i => i.clave === 'puerta').ok, true);
  assert.equal(cumplePuerta.completo, true);
  assert.equal(cumplePuerta.pct, 100);
});

test('calcularProgresoCuota mide cercanía en Ferrari (>=) y Underdog (<=)', () => {
  const esc1A = ESCENARIOS.find(e => e.id === '1A');
  const esc1B = ESCENARIOS.find(e => e.id === '1B');
  const f = calcularProgresoCuota(esc1A, 1.98);
  assert.equal(f.ok, false);
  assert.equal(f.pct, 90);
  assert.equal(f.falta, 10);

  const u = calcularProgresoCuota(esc1B, 2.0);
  assert.equal(u.ok, false);
  assert.equal(u.pct, 83);
  assert.equal(u.falta, 17);
});

test('decidirEnvio separa modo dinámico (ejemplos 1 y 2 cada 2 min + rojas) y estricto', () => {
  const baseFerrari = { fixtureId: 10, partido: 'Real vs Rival', lado: 'LOCAL', nivel: 'NIVEL_2_3', operaciones: {} };
  const statsCompletas = {
    rematesPuertaFerrari: 6, rematesTotalesFerrari: 14, rematesTotalesRival: 5,
    cornersFerrari: 5, posesionFerrari: 65, tarjetasRojasFerrari: 0, xgFerrari: 1.6,
    golesNormalesFerrari: 0, golesPenalFerrari: 0
  };
  assert.equal(evaluarEscenariosDinamico(baseFerrari, 89, 0, 0, { ferrari: 2.3 }, statsCompletas).every(e => e.motivo), true);

  const evEjemplo1 = evaluarEscenariosDinamico(
    baseFerrari, 50, 0, 0, { ferrari: 2.3 },
    { ...statsCompletas, rematesPuertaFerrari: 2, cornersFerrari: 1, posesionFerrari: 50, xgFerrari: 0.5 }
  ).find(e => e.esc.id === '1A');
  assert.equal(decidirEnvio(evEjemplo1, { modo: 'estricto' }).enviar, false);
  assert.equal(decidirEnvio(evEjemplo1, { modo: 'dinamico', umbral: 80 }).enviar, false);
  assert.deepEqual(decidirEnvio(evEjemplo1, { modo: 'dinamico', umbral: 50 }), { enviar: true, nivel: 'RADAR_CUOTA' });

  const evEjemplo2 = evaluarEscenariosDinamico(baseFerrari, 88, 0, 0, { ferrari: 1.95 }, statsCompletas).find(e => e.esc.id === '1A');
  assert.deepEqual(decidirEnvio(evEjemplo2, { modo: 'dinamico', umbral: 0 }), { enviar: true, nivel: 'RADAR_STATS' });

  const ahora = Date.now();
  assert.equal(
    decidirEnvio(evEjemplo2, { modo: 'dinamico', previo: { ts: ahora - 30000, nivel: 'RADAR_STATS', completa: false }, ahora }).enviar,
    false
  );
  assert.deepEqual(
    decidirEnvio(evEjemplo2, { modo: 'dinamico', previo: { ts: ahora - INTERVALO_RADAR_MS, nivel: 'RADAR_STATS', completa: false }, ahora }),
    { enviar: true, nivel: 'RADAR_STATS' }
  );

  const evRoja = evaluarEscenariosDinamico(baseFerrari, 50, 0, 0, { ferrari: 2.3 }, { ...statsCompletas, tarjetasRojasFerrari: 1 }).find(e => e.esc.id === '1A');
  assert.equal(evRoja.completa, false);
  assert.deepEqual(decidirEnvio(evRoja, { modo: 'dinamico' }), { enviar: true, nivel: 'RADAR_CUOTA' });
  assert.equal(decidirEnvio(evRoja, { modo: 'estricto' }).enviar, false);
});

test('mensajesAlertas usa blockquote HTML y aviso de roja sin detener vigilancia', () => {
  const ev = evaluarEscenariosDinamico(
    { fixtureId: 10, partido: 'Real vs Rival', lado: 'LOCAL', nivel: 'NIVEL_2_3', operaciones: {} },
    60, 0, 0, { ferrari: 1.98 },
    {
      rematesPuertaFerrari: 6, rematesTotalesFerrari: 14, rematesTotalesRival: 5,
      cornersFerrari: 5, posesionFerrari: 65, tarjetasRojasFerrari: 1, xgFerrari: 1.6,
      golesNormalesFerrari: 0, golesPenalFerrari: 0
    }
  ).find(e => e.esc.id === '1A');
  const html = formatearAlertaDinamica({
    nivel: 'RADAR_STATS', esc: ev.esc, partido: 'Real vs Rival', minutoTxt: "60'",
    marcador: '0 - 0', cuotaInfo: ev.cuotaInfo, fuenteCuota: 'Polymarket WS', statsInfo: ev.statsInfo, rojas: 1
  });
  assert.match(html, /<blockquote>[\s\S]*<\/blockquote>/);
  assert.match(html, /Posesión: 65% \(≥60%\) ✅/);
  assert.equal(html.includes('/60%'), false);
  assert.match(html, /falta 10%/);
  assert.match(html, /PELIGRO: Ferrari con 1 roja/);

  const rojaHtml = formatearAlertaRoja({ partido: 'Real vs Rival', minutoTxt: "60'", marcador: '0 - 0', rojas: 1 });
  assert.match(rojaHtml, /Real vs Rival/);
  assert.match(rojaHtml, /La vigilancia continúa activa/);
});

test('sin estadísticas dispara ALERTA_SIN_STATS cuando la cuota cumple en dinámico y estricto', () => {
  const statsSin = { sinEstadisticas: true, tarjetasRojasFerrari: 0 };
  const statsInfo = calcularCumplimientoStats(75, statsSin);
  assert.equal(statsInfo.sinDatos, true);
  assert.equal(statsInfo.completo, false);

  const ferrari = { fixtureId: 1649538, partido: 'Independiente del Valle vs Universidad Catolica', lado: 'LOCAL', nivel: 'NIVEL_2_3', operaciones: {} };
  const evOk = evaluarEscenariosDinamico(ferrari, 75, 1, 1, { ferrari: 3.65, underdog: 6.0 }, statsSin).find(e => e.esc.id === '1A');
  assert.deepEqual(decidirEnvio(evOk, { modo: 'dinamico', umbral: 25 }), { enviar: true, nivel: 'ALERTA_SIN_STATS' });
  assert.deepEqual(decidirEnvio(evOk, { modo: 'estricto' }), { enviar: true, nivel: 'ALERTA_SIN_STATS' });
  assert.equal(decidirEnvio(evOk, { modo: 'estricto', enviada: true }).enviar, false);

  const evFuera = evaluarEscenariosDinamico(ferrari, 75, 1, 1, { ferrari: 1.95 }, statsSin).find(e => e.esc.id === '1A');
  assert.equal(decidirEnvio(evFuera, { modo: 'dinamico', umbral: 0 }).enviar, false);
  assert.equal(decidirEnvio(evFuera, { modo: 'estricto' }).enviar, false);

  const html = formatearAlertaDinamica({
    nivel: 'ALERTA_SIN_STATS',
    esc: evOk.esc,
    partido: ferrari.partido,
    minutoTxt: "75'",
    marcador: '1 - 1',
    cuotaInfo: evOk.cuotaInfo,
    fuenteCuota: 'MagicMarkets',
    statsInfo: evOk.statsInfo,
    rojas: 0
  });
  assert.match(html, /ALERTA POR CUOTA/);
  assert.match(html, /Sin estadísticas actuales para este partido/);
  assert.match(html, /alerta evaluada solo por cuota, minuto y marcador/);
});
