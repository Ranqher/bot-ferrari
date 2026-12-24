'use strict';

// Minuto "más real posible" de un partido de API-Football.
// - Combina status.elapsed/extra con el pitazo exacto de cada tiempo (fixture.periods).
// - Si ambos relojes difieren más de 3 min (VAR, lesión, lluvia) o falta periods, manda status.elapsed.
// - En el 1T el minuto para las reglas se topa en 45 (el descuento se muestra como 45+N).
const MARGEN_RECONCILIACION_MIN = 3;

function calcularMinutoReal(partido, ahoraMs = Date.now()) {
  const st = partido?.fixture?.status || {};
  const short = st.short;
  const elapsed = Number.isFinite(st.elapsed) ? st.elapsed : null;
  const extra = Number.isFinite(st.extra) && st.extra > 0 ? st.extra : 0;
  const periodos = partido?.fixture?.periods || {};
  const ahoraS = Math.floor(ahoraMs / 1000);

  // Minuto en curso desde el pitazo: durante el primer minuto de juego ya es el minuto 1.
  const relojDesde = (inicioS, base) => (Number.isFinite(inicioS) && inicioS > 0
    ? base + Math.floor(Math.max(0, ahoraS - inicioS) / 60) + 1
    : null);

  const reconciliar = (api, reloj) => {
    if (api === null) return { valor: reloj, fuente: reloj === null ? 'api' : 'reloj' };
    if (reloj === null || Math.abs(reloj - api) > MARGEN_RECONCILIACION_MIN) return { valor: api, fuente: 'api' };
    return reloj > api ? { valor: reloj, fuente: 'reloj' } : { valor: api, fuente: 'api' };
  };

  if (short === '1H') {
    const { valor, fuente } = reconciliar(elapsed, relojDesde(periodos.first, 0));
    if (valor === null) return { minuto: null, visible: null, fuente };
    const visible = valor > 45 ? `45+${Math.max(extra, valor - 45)}'` : `${valor}'`;
    return { minuto: Math.min(45, valor), visible, fuente };
  }

  if (short === '2H') {
    const api = elapsed === null ? null : elapsed + (elapsed >= 90 ? extra : 0);
    const { valor, fuente } = reconciliar(api, relojDesde(periodos.second, 45));
    if (valor === null) return { minuto: null, visible: null, fuente };
    const visible = valor > 90 ? `90+${valor - 90}'` : `${valor}'`;
    return { minuto: valor, visible, fuente };
  }

  if (short === 'HT') return { minuto: 45, visible: "45'", fuente: 'api' };

  if (elapsed === null) return { minuto: null, visible: null, fuente: 'api' };
  const total = elapsed + extra;
  return { minuto: total, visible: `${total}'`, fuente: 'api' };
}

module.exports = { calcularMinutoReal, MARGEN_RECONCILIACION_MIN };
