const { resolverVinculoEscalera } = require('./vinculoMercados');
const { calcularMinutoReal } = require('./minutoReal');

function capturarEstadoPartido(partido, actualizadoEn = Date.now()) {
  const estado = partido.fixture?.status || {};
  const infoMin = calcularMinutoReal(partido, actualizadoEn);
  const minuto = Number.isFinite(infoMin.minuto) ? infoMin.minuto : (Number.isFinite(estado.elapsed) ? estado.elapsed : null);
  const golesL = partido.goals?.home ?? null;
  const golesV = partido.goals?.away ?? null;
  const idLocal = partido.teams?.home?.id;
  const idVisita = partido.teams?.away?.id;

  const eventos = [];
  const tarjetas = { amarillasL: 0, amarillasV: 0, rojasL: 0, rojasV: 0 };
  const eventosDisponibles = Array.isArray(partido.events);
  for (const ev of eventosDisponibles ? partido.events : []) {
    const equipo = ev?.team?.id;
    const lado = equipo == null ? null : equipo === idLocal ? 'h' : equipo === idVisita ? 'a' : null;
    if (!lado) continue;
    const detalle = String(ev.detail || '');
    let tipo;
    if (ev.type === 'Goal' && !/missed|cancelled|disallowed/i.test(detalle)) tipo = 'gol';
    if (ev.type === 'Card' && /yellow/i.test(detalle)) tipo = 'amarilla';
    if (ev.type === 'Card' && /red|second yellow/i.test(detalle)) tipo = 'roja';
    if (!tipo) continue;
    const sufijo = lado === 'h' ? 'L' : 'V';
    if (tipo !== 'gol') tarjetas[(tipo === 'roja' ? 'rojas' : 'amarillas') + sufijo]++;
    if (!Number.isFinite(ev.time?.elapsed) || ev.time.elapsed < 0) continue;
    eventos.push({ lado, tipo, minuto: ev.time.elapsed, extra: Number.isFinite(ev.time.extra) ? ev.time.extra : 0 });
  }
  // Las estadísticas pueden confirmar la roja aunque no incluyan su minuto.
  for (const equipo of Array.isArray(partido.statistics) ? partido.statistics : []) {
    const id = equipo?.team?.id;
    const clave = id == null ? null : id === idLocal ? 'rojasL' : id === idVisita ? 'rojasV' : null;
    if (!clave || !Array.isArray(equipo.statistics)) continue;
    const valor = Number(equipo.statistics.find(s => s?.type === 'Red Cards')?.value);
    if (Number.isInteger(valor) && valor > tarjetas[clave]) tarjetas[clave] = valor;
  }
  if (minuto === null && golesL === null && golesV === null && !tarjetas.rojasL && !tarjetas.rojasV && eventos.length === 0) return null;
  eventos.sort((a, b) => a.minuto - b.minuto || a.extra - b.extra);
  return {
    golesL, golesV, minuto,
    ...(infoMin.visible ? { minutoVisible: infoMin.visible } : {}),
    estado: estado.short, actualizadoEn, eventosDisponibles, eventos, ...tarjetas
  };
}

function cerrarVigilanciaPorRoja(ferrari, estado) {
  const clave = ferrari.lado === 'LOCAL' ? 'rojasL' : ferrari.lado === 'VISITA' ? 'rojasV' : null;
  if (!clave || !(estado?.[clave] > 0)) return false;
  ferrari.cierreVigilancia = 'ROJA_FERRARI';
  return true;
}

function resolverFerrariEscalera(evento, ferraris, fixtureId, catalogo = evento ? [evento] : []) {
  if (!evento?.event_id) return null;
  const candidatos = ferraris.filter(f => typeof f.fixtureId === 'number' &&
    String(resolverVinculoEscalera(catalogo, f).eventId) === String(evento.event_id));
  if (fixtureId && String(candidatos[0]?.fixtureId) !== String(fixtureId)) return null;
  return candidatos.length === 1 ? candidatos[0] : null;
}

function recuperarEstadoEscalera(ferrari, cache, pausaCuota, ahora = Date.now()) {
  if (!ferrari) return null;
  const reciente = cache.get(ferrari.fixtureId);
  const dato = reciente?.data || ferrari.ultimoEstado;
  if (!dato) return null;
  const ts = dato.actualizadoEn ?? reciente?.ts;
  const edadMs = Number.isFinite(ts) ? Math.max(0, ahora - ts) : null;
  return { ...dato, edadMs, referencial: Boolean(ferrari.cierreVigilancia || pausaCuota || edadMs === null || edadMs > 180000) };
}

module.exports = { capturarEstadoPartido, cerrarVigilanciaPorRoja, resolverFerrariEscalera, recuperarEstadoEscalera };