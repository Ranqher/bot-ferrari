function crearConsultaDetallesFixture({
  consultar, ttlMs = 120000, ahora = Date.now, estaEnPausa = () => false
}) {
  const cache = new Map();
  const pendientes = new Map();

  async function consultarLista(endpoint, fixtureId, forzar) {
    const clave = `${endpoint}:${fixtureId}`;
    const actual = cache.get(clave);
    if (!forzar && actual && ahora() - actual.ts < ttlMs) return actual.response;
    if (pendientes.has(clave)) return pendientes.get(clave);
    if (forzar) cache.delete(clave);

    const solicitud = (async () => {
      const data = await consultar(`/fixtures/${endpoint}?fixture=${fixtureId}`);
      const errores = Object.keys(data?.errors || {});
      if (errores.length > 0) {
        throw new Error(`API-Football rechazó ${endpoint} para el fixture ${fixtureId} (${errores.join(', ')}).`);
      }
      if (!Array.isArray(data?.response)) {
        throw new Error(`API-Football no devolvió una lista válida de ${endpoint} para el fixture ${fixtureId}.`);
      }
      cache.set(clave, { ts: ahora(), response: data.response });
      return data.response;
    })().finally(() => pendientes.delete(clave));
    pendientes.set(clave, solicitud);
    return solicitud;
  }

  async function consultarDetallesFixture(partido, { forzar = false } = {}) {
    const fixtureId = partido?.fixture?.id;
    if (!Number.isSafeInteger(fixtureId) || fixtureId < 1) {
      throw new Error('Fixture inválido al consultar estadísticas y eventos.');
    }

    const actualizado = { ...partido };
    delete actualizado.statistics;
    delete actualizado.events;
    const errores = [];

    for (const endpoint of ['statistics', 'events']) {
      try {
        actualizado[endpoint] = await consultarLista(endpoint, fixtureId, forzar);
      } catch (error) {
        errores.push({ endpoint, error });
        if (estaEnPausa()) break;
      }
    }

    return { partido: actualizado, errores };
  }

  consultarDetallesFixture.leerCache = fixtureId => {
    if (!Number.isSafeInteger(fixtureId) || fixtureId < 1) return null;
    const statistics = cache.get(`statistics:${fixtureId}`);
    const events = cache.get(`events:${fixtureId}`);
    if (!statistics || !events || ahora() - statistics.ts >= ttlMs || ahora() - events.ts >= ttlMs) return null;
    return { statistics: statistics.response, events: events.response };
  };

  return consultarDetallesFixture;
}

module.exports = { crearConsultaDetallesFixture };
