const REINTENTO_SIN_STATS_MS = 15 * 60000;

function estadisticasParaAlertas(partido) {
  const equipos = Array.isArray(partido.statistics) ? partido.statistics : [];
  const obtener = id => id == null ? null : equipos.find(e => e?.team?.id === id)?.statistics;
  const local = obtener(partido.teams?.home?.id);
  const visita = obtener(partido.teams?.away?.id);
  const tieneDatos = lista => Array.isArray(lista) && lista.some(s => {
    const valor = s?.value;
    return (typeof valor === 'number' || typeof valor === 'string' && valor.trim() !== '') &&
      Number.isFinite(Number(String(valor).replace(/%$/, '')));
  });
  return tieneDatos(local) && tieneDatos(visita) ? { local, visita } : null;
}

function puedeConsultarCobertura(ferrari, ahora = Date.now()) {
  const cobertura = ferrari.coberturaAlertas;
  return cobertura?.disponible !== false || ahora - cobertura.comprobadaEn >= REINTENTO_SIN_STATS_MS;
}

module.exports = { estadisticasParaAlertas, puedeConsultarCobertura };