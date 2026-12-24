const { cuotaValida, crearIndiceCuotas1X2EnVivo, consultarCuotasEnVivo } = require('./cuotasEnVivo');
const { buscarCandidatosExternos, esMatchSeguro } = require('./vinculacionTriple');
const { cuotaDesdeLibroPolymarket } = require('./wsPolymarket');
const { resolverVinculoEscalera } = require('./vinculoMercados');

function leerCuotasEventoPolymarket(evento, esEnVivo, leerCuotasWs) {
  if (esEnVivo && typeof leerCuotasWs === 'function' && evento?.tokens) {
    const ws = leerCuotasWs(evento.tokens);
    if (ws && [ws.local, ws.empate, ws.visita].some(v => typeof v === 'number' && Number.isFinite(v))) {
      return { local: ws.local ?? null, empate: ws.empate ?? null, visita: ws.visita ?? null, fuente: 'en vivo · Polymarket WS' };
    }
  }
  const ini = evento?.preciosIniciales;
  if (!ini) return null;
  const local = cuotaDesdeLibroPolymarket(ini.h);
  const empate = cuotaDesdeLibroPolymarket(ini.d);
  const visita = cuotaDesdeLibroPolymarket(ini.a);
  if (!esEnVivo) {
    return local !== null && empate !== null && visita !== null
      ? { local, empate, visita, fuente: 'previas · Polymarket' }
      : null;
  }
  return [local, empate, visita].some(v => v !== null)
    ? { local, empate, visita, fuente: 'en vivo · Polymarket' }
    : null;
}

function leerCuotasPrevias(datos, id) {
  const partido = datos.find(p => p?.fixture?.id === id);
  for (const casa of partido?.bookmakers || []) {
    const mercado = casa.bets?.find(m => m.id === 1);
    const leer = lado => cuotaValida(mercado?.values?.find(v => v.value === lado)?.odd);
    const local = leer('Home'), empate = leer('Draw'), visita = leer('Away');
    // No combinar cuotas de distintas casas en una misma línea.
    if (local !== null && empate !== null && visita !== null) {
      return { local, empate, visita, fuente: casa.name ? `previas · ${casa.name}` : 'previas' };
    }
  }
  return null;
}

function crearConsultaCuotasBusqueda(
  consultar,
  ahora = Date.now,
  {
    obtenerEventosPolymarket = null,
    obtenerEventosMagic = null,
    consultarCuotasMagic1X2 = null,
    obtenerAliases = null,
    leerCuotasWs = null,
    avisar = () => {}
  } = {}
) {
  const cache = new Map();
  function limpiarCache() {
    for (const [key, entrada] of cache) if (entrada.vence <= ahora()) cache.delete(key);
  }

  function reutilizar(clave, vigencia, cargar, soloCache) {
    limpiarCache();
    if (cache.has(clave)) return cache.get(clave).promesa;
    if (soloCache) return null;
    const entrada = { vence: Infinity };
    entrada.promesa = Promise.resolve().then(cargar).then(dato => {
      entrada.vence = ahora() + vigencia;
      return dato;
    }, error => {
      if (typeof avisar === 'function') avisar(`Error consultando cuotas de API-Football: ${error.message}`);
      entrada.vence = ahora() + 30000;
      return null;
    });
    cache.set(clave, entrada);
    return entrada.promesa;
  }

  return async function consultarCuotasBusqueda(partidos, { soloCache = false } = {}) {
    limpiarCache();
    const estadosActivos = ['NS', '1H', 'HT', '2H', 'ET', 'BT', 'LIVE'];
    if (!soloCache && typeof obtenerEventosPolymarket === 'function') {
      const porResolver = partidos.filter(p => {
        const id = p?.fixture?.id;
        const estado = p?.fixture?.status?.short;
        return Number.isSafeInteger(id) && id > 0 && !cache.has(id) &&
          estadosActivos.includes(estado) &&
          p?.teams?.home?.name && p?.teams?.away?.name && p?.fixture?.date;
      });
      if (porResolver.length > 0) {
        const eventosPoly = await Promise.resolve(obtenerEventosPolymarket()).catch(() => null);
        if (Array.isArray(eventosPoly) && eventosPoly.length > 0) {
          const aliases = typeof obtenerAliases === 'function' ? (obtenerAliases() || {}) : {};
          for (const p of porResolver) {
            const id = p.fixture.id;
            const estado = p.fixture.status.short;
            const cands = buscarCandidatosExternos({
              fixtureId: id,
              fecha: p.fixture.date,
              partido: `${p.teams.home.name} vs ${p.teams.away.name}`,
              leagueId: p.league?.id ?? null,
              homeTeamId: p.teams?.home?.id ?? null,
              awayTeamId: p.teams?.away?.id ?? null
            }, eventosPoly, aliases);
            if (!esMatchSeguro(cands)) continue;
            const cuotaPoly = leerCuotasEventoPolymarket(cands[0].evento, estado !== 'NS', leerCuotasWs);
            if (!cuotaPoly) continue;
            const vigencia = estado === 'NS' ? 15 * 60000 : 30000;
            cache.set(id, { vence: ahora() + vigencia, promesa: Promise.resolve(cuotaPoly) });
          }
        }
      }
    }

    if (!soloCache && typeof obtenerEventosMagic === 'function' && typeof consultarCuotasMagic1X2 === 'function') {
      const porResolverMagic = partidos.filter(p => {
        const id = p?.fixture?.id;
        const estado = p?.fixture?.status?.short;
        return Number.isSafeInteger(id) && id > 0 && !cache.has(id) &&
          estadosActivos.includes(estado) &&
          p?.teams?.home?.name && p?.teams?.away?.name && p?.fixture?.date;
      });
      if (porResolverMagic.length > 0) {
        const eventosMagic = await Promise.resolve(obtenerEventosMagic()).catch(() => null);
        if (Array.isArray(eventosMagic) && eventosMagic.length > 0) {
          const aliases = typeof obtenerAliases === 'function' ? (obtenerAliases() || {}) : {};
          for (const p of porResolverMagic) {
            const id = p.fixture.id;
            const estado = p.fixture.status.short;
            const partidoNombre = `${p.teams.home.name} vs ${p.teams.away.name}`;
            let eventId = resolverVinculoEscalera(eventosMagic, {
              partido: partidoNombre,
              fecha: p.fixture.date
            })?.eventId;
            if (!eventId) {
              const cands = buscarCandidatosExternos({
                fixtureId: id,
                fecha: p.fixture.date,
                partido: partidoNombre,
                leagueId: p.league?.id ?? null,
                homeTeamId: p.teams?.home?.id ?? null,
                awayTeamId: p.teams?.away?.id ?? null
              }, eventosMagic, aliases);
              if (esMatchSeguro(cands)) eventId = cands[0].evento.event_id;
            }
            if (!eventId) continue;

            const esPrepartido = estado === 'NS';
            const cuotaMagic = await Promise.resolve(
              consultarCuotasMagic1X2(eventId, { exigirEnVivo: !esPrepartido })
            ).catch(() => null);
            const valida = esPrepartido
              ? Boolean(cuotaMagic && cuotaMagic.local !== null && cuotaMagic.empate !== null && cuotaMagic.visita !== null)
              : Boolean(cuotaMagic && [cuotaMagic.local, cuotaMagic.empate, cuotaMagic.visita].some(v => v !== null));
            if (!valida) continue;

            const vigencia = esPrepartido ? 15 * 60000 : 30000;
            cache.set(id, { vence: ahora() + vigencia, promesa: Promise.resolve(cuotaMagic) });
          }
        }
      }
    }

    const solicitudes = partidos.map(({ fixture }) => {
      const id = fixture.id;
      const estado = fixture.status?.short;
      if (!Number.isSafeInteger(id) || id <= 0) return { id, valor: Promise.resolve(null) };
      if (cache.has(id)) return { id, valor: cache.get(id).promesa };
      if (['1H', 'HT', '2H', 'ET', 'BT', 'LIVE'].includes(estado)) {
        const promesa = reutilizar('live', 30000, async () =>
          crearIndiceCuotas1X2EnVivo(await consultarCuotasEnVivo(consultar)), soloCache);
        return { id, valor: promesa
          ? promesa.then(indice => {
            const cuotas = indice?.get(id) || { local: null, empate: null, visita: null };
            return Object.values(cuotas).some(v => v !== null) ? { ...cuotas, fuente: 'en vivo' } : null;
          })
          : Promise.resolve(null) };
      }
      if (estado !== 'NS') return { id, valor: Promise.resolve(null) };
      const promesa = reutilizar(id, 15 * 60000, async () => {
        const datos = await consultar(`/odds?fixture=${id}&bet=1`, { timeout: 5000 });
        const errores = datos?.errors || {};
        if (Object.keys(errores).length) {
          throw new Error(`API-Football rechazó las cuotas previas: ${JSON.stringify(errores)}`);
        }
        if (!Array.isArray(datos?.response)) throw new Error('API-Football no devolvió una lista de cuotas previas.');
        return leerCuotasPrevias(datos.response, id);
      }, soloCache);
      return { id, valor: promesa || Promise.resolve(null) };
    });

    return new Map(await Promise.all(solicitudes.map(async solicitud => [solicitud.id, await solicitud.valor])));
  };
}

function textoCuotasBusqueda(cuotas) {
  if (!cuotas) return 'Cuotas 1X2 no disponibles';
  return `Cuotas ${cuotas.fuente}: 1 ${cuotas.local ?? '—'} · X ${cuotas.empate ?? '—'} · 2 ${cuotas.visita ?? '—'}`;
}

module.exports = { crearConsultaCuotasBusqueda, textoCuotasBusqueda };