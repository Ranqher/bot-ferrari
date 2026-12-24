// motorReglas.js
// ALERTAS_MODO_TEST=true relaja únicamente los umbrales estadísticos de evaluarPartido (flujo clásico).
// El flujo dinámico (evaluarEscenariosDinamico) calcula siempre las estadísticas reales.
const { cuotaValida } = require('./cuotasEnVivo');
const { evaluarCondicionOperaciones } = require('./posicionOperaciones');

const MINUTO_FIN_VIGILANCIA = 88;
const INTERVALO_RADAR_MS = 120000;

function modoTestAlertas() {
  return ['1', 'true', 'si', 'sí'].includes(String(process.env.ALERTAS_MODO_TEST || '').toLowerCase());
}

const TRAMOS_STATS = [
  { desde: 35, hasta: 64, puerta: 4, corners: 3, posesion: 60, xg: 1.00 },
  { desde: 65, hasta: 74, puerta: 5, corners: 4, posesion: 63, xg: 1.25 },
  { desde: 75, hasta: MINUTO_FIN_VIGILANCIA, puerta: 6, corners: 5, posesion: 65, xg: 1.50 }
];

function tramoStats(minuto) {
  return TRAMOS_STATS.find(t => minuto >= t.desde && minuto <= t.hasta) || null;
}

function golesPropiosFerrari(stats) {
  return (Number(stats?.golesNormalesFerrari) || 0) + (Number(stats?.golesPenalFerrari) || 0);
}

function puertaExigidaTramo(tramo, stats) {
  return tramo.puerta + Math.max(0, golesPropiosFerrari(stats) - 1);
}

function cumpleStatsProgresivas(minuto, stats) {
  const tramo = tramoStats(minuto);
  if (!tramo) return false;

  if (modoTestAlertas()) {
    return stats.tarjetasRojasFerrari === 0;
  }

  const puertaExigida = puertaExigidaTramo(tramo, stats);
  const xgExigido = tramo.xg + ((stats.golesNormalesFerrari || 0) * 0.35) + ((stats.golesPenalFerrari || 0) * 0.75);
  const cumpleDobleRemates = Number.isFinite(stats.rematesTotalesFerrari) &&
    Number.isFinite(stats.rematesTotalesRival) && stats.rematesTotalesFerrari >= (stats.rematesTotalesRival * 2);

  return (
    stats.tarjetasRojasFerrari === 0 &&
    stats.rematesPuertaFerrari >= puertaExigida &&
    stats.cornersFerrari >= tramo.corners &&
    stats.posesionFerrari >= tramo.posesion &&
    cumpleDobleRemates &&
    (stats.xgFerrari == null || stats.xgFerrari >= xgExigido)
  );
}

// % de cumplimiento de las estadísticas exigidas en el minuto actual (0-100).
// Cada métrica se topa en 100% por separado; solo marca 100 cuando TODAS cumplen.
// La tarjeta roja no entra en el %: se avisa aparte como peligro.
function calcularCumplimientoStats(minuto, stats) {
  const tramo = tramoStats(minuto);
  if (!tramo) return null;
  if (!stats || stats.sinEstadisticas) {
    return { pct: null, completo: false, items: [], tramo, xgDisponible: false, sinDatos: true };
  }

  const razon = (actual, requerido) => (Number.isFinite(actual) && requerido > 0
    ? Math.min(1, actual / requerido) : 0);
  const tieneXg = Number.isFinite(stats.xgFerrari);
  const puertaExigida = puertaExigidaTramo(tramo, stats);
  const xgExigido = tramo.xg + ((stats.golesNormalesFerrari || 0) * 0.35) + ((stats.golesPenalFerrari || 0) * 0.75);

  const tot = stats.rematesTotalesFerrari;
  const rival = stats.rematesTotalesRival;
  const remates2xOk = Number.isFinite(tot) && Number.isFinite(rival) && tot >= rival * 2;
  const remates2xPct = !Number.isFinite(tot) || !Number.isFinite(rival) ? 0
    : (rival === 0 ? 1 : Math.min(1, tot / (rival * 2)));

  const pesos = tieneXg
    ? { xg: 25, puerta: 25, remates: 20, posesion: 15, corners: 15 }
    : { puerta: 100 / 3, remates: 80 / 3, posesion: 20, corners: 20 };

  const items = [
    { clave: 'puerta', actual: stats.rematesPuertaFerrari ?? null, req: puertaExigida,
      pct: razon(stats.rematesPuertaFerrari, puertaExigida), ok: stats.rematesPuertaFerrari >= puertaExigida },
    { clave: 'remates', actual: tot ?? null, rival: rival ?? null, req: 2,
      pct: remates2xPct, ok: remates2xOk },
    { clave: 'corners', actual: stats.cornersFerrari ?? null, req: tramo.corners,
      pct: razon(stats.cornersFerrari, tramo.corners), ok: stats.cornersFerrari >= tramo.corners },
    { clave: 'posesion', actual: stats.posesionFerrari ?? null, req: tramo.posesion,
      pct: razon(stats.posesionFerrari, tramo.posesion), ok: stats.posesionFerrari >= tramo.posesion }
  ];
  if (tieneXg) {
    items.push({ clave: 'xg', actual: stats.xgFerrari, req: Number(xgExigido.toFixed(2)),
      pct: razon(stats.xgFerrari, xgExigido), ok: stats.xgFerrari >= xgExigido });
  }
  for (const item of items) item.ok = Boolean(item.ok);

  const completo = items.every(item => item.ok);
  const ponderado = items.reduce((suma, item) => suma + pesos[item.clave] * item.pct, 0);
  const pct = completo ? 100 : Math.min(99, Math.round(ponderado));
  return { pct, completo, items, tramo, xgDisponible: tieneXg };
}

// Cercanía de la cuota actual al umbral del escenario.
// 'min': la cuota debe subir hasta el umbral (Ferrari). 'max': debe bajar hasta el umbral (Underdog).
function calcularProgresoCuota(esc, cuotaBruta) {
  const objetivo = esc.umbralCuota;
  const direccion = esc.direccionCuota;
  const valor = cuotaValida(cuotaBruta);
  if (valor === null) return { ok: false, valor: null, objetivo, direccion, pct: null, falta: null, delta: null };
  const ok = direccion === 'min' ? valor >= objetivo : valor <= objetivo;
  if (ok) return { ok: true, valor, objetivo, direccion, pct: 100, falta: 0, delta: 0 };
  const falta = direccion === 'min' ? (objetivo - valor) / objetivo : (valor - objetivo) / valor;
  return {
    ok: false, valor, objetivo, direccion,
    pct: Number(((1 - falta) * 100).toFixed(1)),
    falta: Number((falta * 100).toFixed(1)),
    delta: Number((objetivo - valor).toFixed(2))
  };
}

function validarMarcador(tipoMarcador, golesFerrari, golesRival) {
  if (tipoMarcador === 'CUALQUIERA') return true;
  if (!Number.isInteger(golesFerrari) || !Number.isInteger(golesRival) || golesFerrari < 0 || golesRival < 0) return false;
  const dif = golesRival - golesFerrari;
  if (tipoMarcador === 'EMPATE') return dif === 0;
  if (tipoMarcador === 'PIERDE_1_O_2') return dif === 1 || dif === 2;
  return false;
}

const ESCENARIOS = [
  {
    id: '0A',
    nombre: 'Escenario 0 A (Gana Ferrari)',
    aplicaA: (f) => f.lado === 'LOCAL' && f.nivel === 'NIVEL_1',
    minutoMin: 0, minutoMax: 70,
    tipoMarcador: 'CUALQUIERA',
    mercadoObjetivo: 'FERRARI',
    umbralCuota: 2.50, direccionCuota: 'min', exigeStats: false,
    validarCuota: (c) => c.ferrari >= 2.50,
    validarDependencias: (ops) => !ops['1A'] && !ops['2A'],
    validarStats: (min, stats) => stats.tarjetasRojasFerrari === 0
  },
  {
    id: '0B',
    nombre: 'Escenario 0 B (Gana Underdog)',
    aplicaA: (f) => f.lado === 'LOCAL' && f.nivel === 'NIVEL_1',
    minutoMin: 0, minutoMax: 70,
    tipoMarcador: 'CUALQUIERA',
    mercadoObjetivo: 'UNDERDOG',
    umbralCuota: 1.66, direccionCuota: 'max', exigeStats: false,
    validarCuota: (c) => c.underdog <= 1.66,
    validarDependencias: (ops) => !ops['1B'] && !ops['2B'],
    validarStats: (min, stats) => stats.tarjetasRojasFerrari === 0
  },
  {
    id: '1A',
    nombre: 'Escenario 1 A (Gana Ferrari Empate)',
    aplicaA: () => true,
    minutoMin: 35, minutoMax: MINUTO_FIN_VIGILANCIA,
    tipoMarcador: 'EMPATE',
    mercadoObjetivo: 'FERRARI',
    umbralCuota: 2.20, direccionCuota: 'min', exigeStats: true,
    validarCuota: (c) => c.ferrari >= 2.20,
    validarDependencias: (ops) => !ops['2A'],
    validarStats: (min, stats) => cumpleStatsProgresivas(min, stats)
  },
  {
    id: '1B',
    nombre: 'Escenario 1 B (Cobertura Underdog)',
    aplicaA: (f) => f.lado === 'LOCAL' && f.nivel === 'NIVEL_1',
    minutoMin: 35, minutoMax: MINUTO_FIN_VIGILANCIA,
    tipoMarcador: 'PIERDE_1_O_2',
    mercadoObjetivo: 'UNDERDOG',
    umbralCuota: 1.66, direccionCuota: 'max', exigeStats: true,
    validarCuota: (c) => c.underdog <= 1.66,
    validarDependencias: (ops) => Boolean(ops['1A']),
    validarStats: (min, stats) => cumpleStatsProgresivas(min, stats)
  },
  {
    id: '2A',
    nombre: 'Escenario 2 A (Remontada Ferrari)',
    aplicaA: () => true,
    minutoMin: 35, minutoMax: MINUTO_FIN_VIGILANCIA,
    tipoMarcador: 'PIERDE_1_O_2',
    mercadoObjetivo: 'FERRARI',
    umbralCuota: 3.20, direccionCuota: 'min', exigeStats: true,
    validarCuota: (c) => c.ferrari >= 3.20,
    validarDependencias: (ops) => !ops['1A'],
    validarStats: (min, stats) => cumpleStatsProgresivas(min, stats)
  },
  {
    id: '2B',
    nombre: 'Escenario 2 B (Gana Underdog Remontada)',
    aplicaA: () => true,
    minutoMin: 35, minutoMax: MINUTO_FIN_VIGILANCIA,
    tipoMarcador: 'PIERDE_1_O_2',
    mercadoObjetivo: 'UNDERDOG',
    umbralCuota: 1.66, direccionCuota: 'max', exigeStats: true,
    validarCuota: (c) => c.underdog <= 1.66,
    validarDependencias: (ops) => !ops['1B'],
    validarStats: (min, stats) => cumpleStatsProgresivas(min, stats)
  }
];

function evaluarPartido(partidoConfig, minuto, golesFerrari, golesRival, cuotas, stats, diagnostico = null) {
  const alertasDisparadas = [];
  const operaciones = partidoConfig.operaciones || {};
  const alertasYaEnviadas = partidoConfig.alertasEnviadas || {};
  const activas = partidoConfig.alertasActivas || {};

  for (const esc of ESCENARIOS) {
    const claveCuota = esc.mercadoObjetivo === 'FERRARI' ? 'ferrari' : 'underdog';
    const cuota = cuotaValida(cuotas?.[claveCuota]);
    let motivo = null;
    if (activas[esc.id] === false) motivo = 'desactivada';
    else if (alertasYaEnviadas[esc.id]) motivo = 'ya enviada';
    else if (!esc.aplicaA(partidoConfig)) motivo = 'nivel o lado no aplicable';
    else if (minuto < esc.minutoMin || minuto > esc.minutoMax) motivo = 'minuto fuera de rango';
    else if (!validarMarcador(esc.tipoMarcador, golesFerrari, golesRival)) motivo = 'marcador no aplicable';
    else if (cuota !== null && !esc.validarCuota({ [claveCuota]: cuota })) motivo = 'cuota fuera de rango';
    else {
      const condOp = evaluarCondicionOperaciones(esc, partidoConfig);
      if (!condOp.ok) motivo = condOp.motivo;
      else if (!esc.validarStats(minuto, stats)) motivo = 'estadísticas o tarjeta roja';
    }
    if (motivo) {
      if (diagnostico) diagnostico(esc.id, motivo);
      continue;
    }

    alertasDisparadas.push(esc);
  }
  return alertasDisparadas;
}

// Evalúa todos los escenarios sin descartar por cuota ni por estadísticas: devuelve el % de cada una.
// modo 'estricto': un escenario con alerta ya enviada se omite. modo 'dinamico': se omite si ya tiene
// una operación marcada (ABIERTA/CERRADA).
function evaluarEscenariosDinamico(partidoConfig, minuto, golesFerrari, golesRival, cuotas, stats, modo = 'dinamico') {
  const operaciones = partidoConfig.operaciones || {};
  const enviadas = partidoConfig.alertasEnviadas || {};
  const activas = partidoConfig.alertasActivas || {};
  const resultados = [];

  for (const esc of ESCENARIOS) {
    let motivo = null;
    if (activas[esc.id] === false) motivo = 'desactivada';
    else if (modo === 'estricto' ? enviadas[esc.id] : operaciones[esc.id] !== undefined) {
      motivo = modo === 'estricto' ? 'ya enviada' : 'operación marcada';
    } else if (!esc.aplicaA(partidoConfig)) motivo = 'nivel o lado no aplicable';
    else if (minuto < esc.minutoMin || minuto > esc.minutoMax) motivo = 'minuto fuera de rango';
    else if (!validarMarcador(esc.tipoMarcador, golesFerrari, golesRival)) motivo = 'marcador no aplicable';
    else {
      const condOp = evaluarCondicionOperaciones(esc, partidoConfig);
      if (!condOp.ok) motivo = condOp.motivo;
    }
    if (motivo) {
      resultados.push({ esc, motivo });
      continue;
    }

    const claveCuota = esc.mercadoObjetivo === 'FERRARI' ? 'ferrari' : 'underdog';
    const cuotaInfo = calcularProgresoCuota(esc, cuotas?.[claveCuota]);
    const statsInfo = esc.exigeStats
      ? calcularCumplimientoStats(minuto, stats)
      : { pct: 100, completo: true, items: [], sinExigencia: true };
    const rojas = Number(stats?.tarjetasRojasFerrari) || 0;
    resultados.push({
      esc, motivo: null, cuotaInfo, statsInfo, rojas,
      completa: cuotaInfo.ok && Boolean(statsInfo?.completo) && rojas === 0
    });
  }
  return resultados;
}

// Decide si se envía mensaje por un escenario evaluado.
// nivel: 'ALERTA' (cuota + stats 100%) | 'RADAR_CUOTA' (cuota lista, stats parciales) | 'RADAR_STATS' (stats 100%, falta cuota).
function decidirEnvio(evaluacion, { modo = 'dinamico', umbral = 0, previo = null, enviada = false, ahora = Date.now() } = {}) {
  const { esc, cuotaInfo, statsInfo, completa, rojas = 0 } = evaluacion;
  const toca = !previo || ahora - previo.ts >= INTERVALO_RADAR_MS;

  if (modo === 'estricto') {
    if (completa && !enviada) return { enviar: true, nivel: 'ALERTA' };
    if (statsInfo?.sinDatos) {
      if (cuotaInfo.ok && rojas === 0 && !enviada) return { enviar: true, nivel: 'ALERTA_SIN_STATS' };
      return {
        enviar: false,
        motivo: (cuotaInfo.ok && rojas === 0 && enviada)
          ? 'ya enviada'
          : (rojas > 0 ? 'tarjeta roja del Ferrari' : `sin estadísticas y cuota fuera de rango (${cuotaInfo.pct ?? '—'}%)`)
      };
    }
    return { enviar: false, motivo: completa ? 'ya enviada' : `sin 100% (cuota ${cuotaInfo.pct ?? '—'}% · stats ${statsInfo.pct}%)` };
  }

  if (completa) {
    if (!previo?.completa || toca) return { enviar: true, nivel: 'ALERTA' };
    return { enviar: false, motivo: 'esperando intervalo de 2 min' };
  }
  if (statsInfo?.sinDatos) {
    if (!cuotaInfo.ok) return { enviar: false, motivo: `sin estadísticas y cuota fuera de rango (${cuotaInfo.pct ?? '—'}%)` };
    if (!toca) return { enviar: false, motivo: 'esperando intervalo de 2 min' };
    return { enviar: true, nivel: 'ALERTA_SIN_STATS' };
  }
  if (rojas > 0 && cuotaInfo.ok && statsInfo?.completo) {
    return toca
      ? { enviar: true, nivel: 'RADAR_CUOTA' }
      : { enviar: false, motivo: 'esperando intervalo de 2 min' };
  }
  if (!esc.exigeStats) return { enviar: false, motivo: `cuota fuera de rango (${cuotaInfo.pct ?? '—'}%)` };

  let nivel = null;
  if (cuotaInfo.ok) nivel = 'RADAR_CUOTA';
  else if (statsInfo.completo) nivel = 'RADAR_STATS';
  if (!nivel) return { enviar: false, motivo: `sin gatillo (cuota ${cuotaInfo.pct ?? '—'}% · stats ${statsInfo.pct}%)` };
  if (nivel === 'RADAR_CUOTA' && statsInfo.pct < umbral) {
    return { enviar: false, motivo: `bajo umbral de stats (${statsInfo.pct}% < ${umbral}%)` };
  }
  if (!toca) return { enviar: false, motivo: 'esperando intervalo de 2 min' };
  return { enviar: true, nivel };
}

module.exports = {
  evaluarPartido, evaluarEscenariosDinamico, decidirEnvio, calcularCumplimientoStats, calcularProgresoCuota,
  tramoStats, ESCENARIOS, MINUTO_FIN_VIGILANCIA, INTERVALO_RADAR_MS
};
