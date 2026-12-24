function crearConsultaPartidosDia(consultarApiFootball) {
  let cache;

  return async function consultarPartidosDia(ahora = new Date()) {
    const zona = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const fecha = [ahora.getFullYear(), ahora.getMonth() + 1, ahora.getDate()]
      .map(valor => String(valor).padStart(2, '0')).join('-');
    const params = new URLSearchParams({ date: fecha, timezone: zona });
    const clave = params.toString();
    if (cache?.clave === clave) return cache.partidos;

    const data = await consultarApiFootball(`/fixtures?${clave}`);
    const errores = Object.entries(data?.errors || {});
    if (errores.length > 0) {
      const limite = errores.some(([tipo, mensaje]) =>
        /^(requests|ratelimit)$/i.test(tipo) || /quota|rate.?limit|request limit/i.test(String(mensaje)));
      throw new Error(limite
        ? 'API-Football alcanzó su límite de solicitudes. Revisa la cuota antes de reintentar.'
        : 'API-Football devolvió un error. Revisa la configuración del servicio.');
    }
    if (!Array.isArray(data?.response)) {
      throw new Error('API-Football no devolvió una lista válida de partidos.');
    }

    cache = { clave, partidos: data.response };
    return cache.partidos;
  };
}

module.exports = { crearConsultaPartidosDia };