function normalizarTexto(texto) {
  return String(texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

const ALIAS_EQUIPOS = new Map([
  ['los millonarios', 'millonarios'],
  ['dynamo kiev', 'dynamo kyiv'],
  ['fk chernomorets odessa', 'chornomorets'],
  ['naftan novopolotsk', 'naftan']
]);

function normalizarEquipo(nombre) {
  const palabras = normalizarTexto(nombre).match(/[a-z0-9]+/g) || [];
  const clave = palabras.filter(p => !['fc', 'cf', 'sc', 'afc', 'cd'].includes(p)).join(' ');
  return ALIAS_EQUIPOS.get(clave) || clave;
}

function coincideMercado(evento, local, visita, fecha) {
  if (evento?.event_type !== 'normal' || !evento.event_id) return false;
  const h = normalizarEquipo(local);
  const a = normalizarEquipo(visita);
  if (!h || !a || h !== normalizarEquipo(evento.home) || a !== normalizarEquipo(evento.away)) return false;
  if (!fecha) return true;
  const diferencia = Math.abs(Date.parse(fecha) - Date.parse(evento.start_time));
  return diferencia <= 2 * 60 * 60 * 1000;
}

function diagnosticarMercado(eventos, local, visita, fecha) {
  const sinVinculo = motivo => ({ eventId: null, motivo });
  if (!Array.isArray(eventos)) return sinVinculo('Catálogo de MagicMarkets no disponible');
  if (!Number.isFinite(Date.parse(fecha))) return sinVinculo('Falta una hora de inicio válida');
  const equipos = eventos.filter(e => coincideMercado(e, local, visita));
  if (equipos.length === 0) return sinVinculo('No coinciden ambos equipos en el catálogo');
  const candidatos = equipos.filter(e => coincideMercado(e, local, visita, fecha));
  if (candidatos.length === 0) return sinVinculo('Horario incompatible o sin hora de inicio en MagicMarkets');
  if (candidatos.length > 1) return sinVinculo('Hay varios mercados compatibles');
  return { eventId: candidatos[0].event_id, motivo: null };
}

function buscarMercadoVerificado(eventos, local, visita, fecha) {
  return diagnosticarMercado(eventos, local, visita, fecha).eventId;
}

function diagnosticarFerrari(eventos, ferrari) {
  const [local, visita] = String(ferrari.partido || '').split(/\s+vs\.?\s+/i);
  return diagnosticarMercado(eventos, local, visita, ferrari.fecha);
}

function filtrarCatalogo(eventos, consulta) {
  const q = normalizarTexto(consulta).trim();
  if (q.length < 2) return eventos.filter(e => e.ir_status === 'in_running').slice(0, 15);
  const partidos = [];
  const ligas = [];
  for (const e of eventos) {
    if ([e.home, e.away, e.event_name].some(nombre => normalizarTexto(nombre).includes(q))) partidos.push(e);
    else if (normalizarTexto(e.competition_name).includes(q)) ligas.push(e);
  }
  return [...partidos, ...ligas].slice(0, 15);
}

function mercadoGuardadoVerificado(evento, ferrari) {
  if (!ferrari?.magicEventId || String(evento?.event_id) !== String(ferrari.magicEventId)) return false;
  if (ferrari.vinculoManual?.eventId === String(ferrari.magicEventId)) {
    const actual = crearVinculoManual(evento, ferrari);
    const guardado = ferrari.vinculoManual;
    return Boolean(actual && Object.keys(actual).every(k => actual[k] === guardado[k]));
  }
  const [local, visita] = String(ferrari.partido || '').split(/\s+vs\.?\s+/i);
  return coincideMercado(evento, local, visita, ferrari.fecha);
}

function resolverVinculoEscalera(eventos, ferrari) {
  const catalogo = Array.isArray(eventos) ? eventos : [];
  if (catalogo.some(e => mercadoGuardadoVerificado(e, ferrari))) return { eventId: ferrari.magicEventId, motivo: null };
  if (ferrari.vinculoManual) return { eventId: null, motivo: 'Vínculo manual no verificado' };
  return diagnosticarFerrari(eventos, ferrari);
}

function crearVinculoManual(evento, ferrari) {
  const inicio = Date.parse(evento?.start_time);
  const fecha = Date.parse(ferrari?.fecha);
  if (evento?.event_type !== 'normal' || !evento.event_id || !evento.home || !evento.away ||
      !Number.isFinite(inicio) || !Number.isFinite(fecha) || Math.abs(inicio - fecha) > 7200000) return null;
  return { eventId: String(evento.event_id), local: evento.home, visita: evento.away, inicio,
    fixtureId: ferrari.fixtureId, partido: ferrari.partido, fecha };
}

function candidatosVinculo(eventos, ferrari, consulta = '') {
  const q = normalizarTexto(consulta).trim();
  const exactos = q ? eventos.filter(e => normalizarTexto(e.event_id) === q) : [];
  const compatibles = (exactos.length ? exactos : eventos).filter(e => crearVinculoManual(e, ferrari));
  if (q) return exactos.length ? compatibles.slice(0, 6) : filtrarCatalogo(compatibles, q).slice(0, 6);
  const equipos = String(ferrari.partido || '').split(/\s+vs\.?\s+/i).map(normalizarEquipo);
  const puntuar = (nombre, esperado) => {
    const clave = normalizarEquipo(nombre);
    if (!esperado || !clave) return 0;
    if (clave === esperado) return 3;
    return esperado.split(' ').some(p => p.length >= 4 && clave.split(' ').includes(p)) ? 1 : 0;
  };
  return compatibles.map(e => ({ e, local: puntuar(e.home, equipos[0]), visita: puntuar(e.away, equipos[1]) }))
    .filter(x => x.local > 0 && x.visita > 0)
    .sort((a, b) => (b.local + b.visita) - (a.local + a.visita)).slice(0, 6).map(x => x.e);
}

module.exports = { buscarMercadoVerificado, diagnosticarMercado, diagnosticarFerrari, filtrarCatalogo,
  mercadoGuardadoVerificado, resolverVinculoEscalera, crearVinculoManual, candidatosVinculo };