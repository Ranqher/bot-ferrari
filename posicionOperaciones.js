'use strict';

const redondear2 = n => Math.round((Number(n) || 0) * 100) / 100;

function calcularPosicionDesdeOrdenes(ordenes, ladoFerrari = 'LOCAL') {
  const validas = Array.isArray(ordenes)
    ? ordenes.filter(o =>
      o && ['h', 'd', 'a'].includes(o.lado) && ['for', 'against'].includes(o.tipo) &&
      Number.isFinite(Number(o.cuota)) && Number(o.cuota) > 1 &&
      Number.isFinite(Number(o.ejecutado)) && Number(o.ejecutado) > 0)
    : [];

  if (validas.length === 0) {
    return {
      estado: 'SIN_POSICION',
      aFavorFerrari: false,
      enContraFerrari: false,
      cerrada: false,
      operoFavor: false,
      operoContra: false,
      cantidadOrdenes: 0,
      resultados: null
    };
  }

  const resultados = { h: 0, d: 0, a: 0 };
  const ladoF = ladoFerrari === 'VISITA' ? 'a' : 'h';
  const ladoR = ladoF === 'h' ? 'a' : 'h';
  let operoFavor = false;
  let operoContra = false;

  for (const o of validas) {
    const cuota = Number(o.cuota);
    const ejecutado = Number(o.ejecutado);
    const signo = o.tipo === 'for' ? 1 : -1;
    for (const res of ['h', 'd', 'a']) {
      resultados[res] += (res === o.lado ? cuota - 1 : -1) * ejecutado * signo;
    }
    if ((o.lado === ladoF && o.tipo === 'for') || (o.lado === ladoR && o.tipo === 'against')) {
      operoFavor = true;
    }
    if ((o.lado === ladoF && o.tipo === 'against') || (o.lado === ladoR && o.tipo === 'for') || (o.lado === 'd' && o.tipo === 'for')) {
      operoContra = true;
    }
  }

  const rango = Math.max(resultados.h, resultados.d, resultados.a) - Math.min(resultados.h, resultados.d, resultados.a);
  const cerrada = rango <= 0.05;
  let aFavorFerrari = false;
  let enContraFerrari = false;
  let estado = 'CERRADA';

  if (!cerrada) {
    aFavorFerrari = resultados[ladoF] > Math.max(resultados[ladoR], resultados.d) + 0.05;
    enContraFerrari = !aFavorFerrari && (
      resultados[ladoR] > resultados[ladoF] + 0.05 ||
      resultados[ladoF] < Math.min(resultados[ladoR], resultados.d) - 0.05
    );
    estado = aFavorFerrari ? 'FAVOR_FERRARI' : enContraFerrari ? 'CONTRA_FERRARI' : 'NEUTRA';
  }

  return {
    estado,
    aFavorFerrari,
    enContraFerrari,
    cerrada,
    operoFavor,
    operoContra,
    cantidadOrdenes: validas.length,
    resultados: {
      h: redondear2(resultados.h),
      d: redondear2(resultados.d),
      a: redondear2(resultados.a)
    }
  };
}

function evaluarCondicionOperaciones(esc, partidoConfig) {
  const ops = partidoConfig?.operaciones || {};
  const sim = partidoConfig?.posicionSimulada || null;

  if (ops[esc.id]) {
    return { ok: false, motivo: `operación ${esc.id} ya registrada (${ops[esc.id]})` };
  }

  const simFavorOperada = Boolean(sim && (sim.aFavorFerrari || sim.operoFavor));
  const simContraOperada = Boolean(sim && (sim.enContraFerrari || sim.operoContra));
  const simContraAbierta = Boolean(sim?.enContraFerrari);

  if (esc.id === '1B') {
    if (!(Boolean(ops['1A']) || simFavorOperada)) {
      return { ok: false, motivo: 'requiere operación previa a favor del Ferrari (1A o Escalera)' };
    }
    if (simContraAbierta) {
      return { ok: false, motivo: 'cobertura en contra del Ferrari ya abierta en Escalera' };
    }
    return { ok: true, motivo: null };
  }

  if (esc.mercadoObjetivo === 'FERRARI') {
    if (!esc.validarDependencias(ops)) return { ok: false, motivo: 'dependencias no cumplidas' };
    if (simFavorOperada) return { ok: false, motivo: 'operación simulada a favor del Ferrari activa/registrada' };
    return { ok: true, motivo: null };
  }

  if (!esc.validarDependencias(ops)) return { ok: false, motivo: 'dependencias no cumplidas' };
  if (simContraOperada) return { ok: false, motivo: 'operación simulada en contra del Ferrari activa/registrada' };
  return { ok: true, motivo: null };
}

function alternarOperacionManual(operacionesActuales, escenarioId, estadoPedido) {
  const operaciones = { ...(operacionesActuales || {}) };
  if (operaciones[escenarioId] === estadoPedido) {
    delete operaciones[escenarioId];
    return { operaciones, nuevoEstado: null, revertida: true };
  }
  operaciones[escenarioId] = estadoPedido;
  return { operaciones, nuevoEstado: estadoPedido, revertida: false };
}

function construirFilaBotonesOperacion(fixtureId, escenarioId, estadoActual = null) {
  if (estadoActual === 'ABIERTA') {
    return [
      { text: `✅ ${escenarioId} ABIERTA (deshacer)`, callback_data: `OP_${fixtureId}_${escenarioId}_ABIERTA` },
      { text: `🔒 Pasar ${escenarioId} a CERRADA`, callback_data: `OP_${fixtureId}_${escenarioId}_CERRADA` }
    ];
  }
  if (estadoActual === 'CERRADA') {
    return [
      { text: `⬜ Pasar ${escenarioId} a ABIERTA`, callback_data: `OP_${fixtureId}_${escenarioId}_ABIERTA` },
      { text: `🔒 ${escenarioId} CERRADA (deshacer)`, callback_data: `OP_${fixtureId}_${escenarioId}_CERRADA` }
    ];
  }
  return [
    { text: `⬜ Marcar ${escenarioId} ABIERTA`, callback_data: `OP_${fixtureId}_${escenarioId}_ABIERTA` },
    { text: `⬜ Marcar ${escenarioId} CERRADA`, callback_data: `OP_${fixtureId}_${escenarioId}_CERRADA` }
  ];
}

function actualizarTecladoOperacion(inlineKeyboard, fixtureId, escenarioId, nuevoEstado) {
  const prefijo = `OP_${fixtureId}_${escenarioId}_`;
  const filaNueva = construirFilaBotonesOperacion(fixtureId, escenarioId, nuevoEstado);
  if (!Array.isArray(inlineKeyboard) || inlineKeyboard.length === 0) return [filaNueva];
  let reemplazada = false;
  const resultado = inlineKeyboard.map(fila => {
    if (Array.isArray(fila) && fila.some(b => String(b?.callback_data || '').startsWith(prefijo))) {
      reemplazada = true;
      return filaNueva;
    }
    return fila;
  });
  return reemplazada ? resultado : [...resultado, filaNueva];
}

function tieneOperacionesRegistradas(ferrari) {
  const ops = ferrari?.operaciones || {};
  const sim = ferrari?.posicionSimulada;
  return Object.keys(ops).length > 0 || Boolean(sim && sim.estado !== 'SIN_POSICION');
}

// Hay posición viva que exige vigilar hasta el final: alguna operación manual ABIERTA o una simulada sin cerrar.
function posicionAbierta(ferrari) {
  const ops = Object.values(ferrari?.operaciones || {});
  if (ops.includes('ABIERTA')) return true;
  const estado = ferrari?.posicionSimulada?.estado;
  return Boolean(estado) && !['SIN_POSICION', 'CERRADA'].includes(estado);
}

function textoPosicionFerrari(ferrari) {
  if (!tieneOperacionesRegistradas(ferrari)) return null;
  const partes = [];
  const sim = ferrari?.posicionSimulada;
  if (sim && sim.estado && sim.estado !== 'SIN_POSICION') {
    const fNum = v => `${v > 0 ? '+' : ''}${Number(v || 0).toFixed(2)}`;
    if (sim.estado === 'CERRADA') {
      const hedge = sim.resultados ? fNum(sim.resultados.h) : '0.00';
      partes.push(`Simulada CERRADA (Hedge: ${hedge} USDT)`);
    } else {
      const etiqueta = sim.estado === 'FAVOR_FERRARI'
        ? 'Simulada A FAVOR Ferrari'
        : sim.estado === 'CONTRA_FERRARI'
          ? 'Simulada EN CONTRA Ferrari'
          : 'Simulada NEUTRA';
      const det = sim.resultados
        ? ` (1X2: ${fNum(sim.resultados.h)} / ${fNum(sim.resultados.d)} / ${fNum(sim.resultados.a)} USDT)`
        : '';
      partes.push(`${etiqueta}${det}`);
    }
  }
  const manuales = Object.entries(ferrari?.operaciones || {});
  if (manuales.length > 0) {
    partes.push(`Manual: ${manuales.map(([k, v]) => `${k}=${v}`).join(', ')}`);
  }
  return partes.join(' · ');
}

module.exports = {
  calcularPosicionDesdeOrdenes,
  evaluarCondicionOperaciones,
  alternarOperacionManual,
  construirFilaBotonesOperacion,
  actualizarTecladoOperacion,
  tieneOperacionesRegistradas,
  posicionAbierta,
  textoPosicionFerrari
};
