function cuotaValida(valor) {
  if (typeof valor !== 'number' && typeof valor !== 'string') return null;
  const cuota = Number(valor);
  return Number.isFinite(cuota) && cuota > 1 ? cuota : null;
}

function leerCuotasPartidoEnVivo(partido) {
  const estado = partido?.status;
  const estadoValido = estado?.stopped !== true && estado?.blocked !== true && estado?.finished !== true;
  const mercados = estadoValido && Array.isArray(partido?.odds)
    ? partido.odds.filter(m => ['fulltime result', 'match winner'].includes(String(m?.name).trim().toLowerCase())) : [];
  const mercado = mercados.length === 1 ? mercados[0] : null;
  function leer(lado) {
    const opciones = (Array.isArray(mercado?.values) ? mercado.values : []).filter(v =>
      String(v?.value).trim().toLowerCase() === lado && v.handicap == null);
    const principales = opciones.filter(v => v.main === true);
    const seleccion = opciones.length === 1 ? opciones[0] : principales.length === 1 ? principales[0] : null;
    return seleccion?.suspended !== true ? cuotaValida(seleccion?.odd) : null;
  }
  return { local: leer('home'), empate: leer('draw'), visita: leer('away') };
}

function crearIndiceCuotas1X2EnVivo(datos) {
  const indice = new Map();
  for (const partido of datos) {
    const id = partido?.fixture?.id;
    if (!indice.has(id)) indice.set(id, leerCuotasPartidoEnVivo(partido));
  }
  return indice;
}

function leerCuotas1X2EnVivo(datos, fixtureId) {
  if (datos instanceof Map) return datos.get(fixtureId) || { local: null, empate: null, visita: null };
  const partido = datos.find(p => p?.fixture?.id === fixtureId);
  return leerCuotasPartidoEnVivo(partido);
}

function leerCuotasEnVivo(datos, fixtureId, esLocal) {
  const { local, visita } = leerCuotas1X2EnVivo(datos, fixtureId);
  return { ferrari: esLocal ? local : visita, underdog: esLocal ? visita : local };
}

async function consultarCuotasEnVivo(consultar, fixtureId) {
  if (fixtureId !== undefined && (!Number.isSafeInteger(fixtureId) || fixtureId < 1)) {
    throw new Error('Fixture inválido al consultar cuotas en vivo.');
  }
  const ruta = fixtureId === undefined ? '/odds/live' : `/odds/live?fixture=${fixtureId}`;
  const datos = await consultar(ruta, { timeout: 5000 });
  if (Object.keys(datos?.errors || {}).length || !Array.isArray(datos?.response)) {
    throw new Error('API-Football no devolvió una lista válida de cuotas en vivo.');
  }
  return datos.response;
}

module.exports = {
  cuotaValida, leerCuotasEnVivo, leerCuotas1X2EnVivo,
  crearIndiceCuotas1X2EnVivo, consultarCuotasEnVivo
};