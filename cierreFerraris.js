const { agruparFixtures, consultarLoteFixtures } = require('./lotesFixtures');

const ESTADOS_TERMINALES = new Set(['FT', 'AET', 'PEN', 'CANC', 'ABD', 'AWD', 'WO']);
const ESPERA_INICIAL_MS = 150 * 60000;
const INTERVALO_REVISION_MS = 30 * 60000;

function ferrariActivo(f) {
  return typeof f?.fixtureId === 'number' && !f.finalizado && !f.cierreVigilancia;
}

function partidoTerminado(estado) {
  return ESTADOS_TERMINALES.has(estado);
}

function crearRevisionCierres({ cargar, guardar, consultar, capturar, estaEnPausa, ahora = Date.now }) {
  const intentos = new Map();
  return async function revisarCierres() {
    if (estaEnPausa()) return [];
    const ferraris = Object.values(cargar()).filter(ferrariActivo);
    const activos = new Set(ferraris.map(f => f.fixtureId));
    for (const id of intentos.keys()) if (!activos.has(id)) intentos.delete(id);
    const momento = ahora();
    const pendientes = new Map(ferraris.filter(f => {
      const inicio = Date.parse(f.fecha);
      const ultimo = Math.max(intentos.get(f.fixtureId) ?? -Infinity, f.ultimoEstado?.actualizadoEn ?? -Infinity);
      return momento - inicio >= ESPERA_INICIAL_MS && momento - ultimo >= INTERVALO_REVISION_MS;
    }).map(f => [f.fixtureId, f.fecha]));

    const cerrados = [];
    for (const ids of agruparFixtures(pendientes.keys())) {
      if (estaEnPausa()) break;
      for (const id of ids) intentos.set(id, ahora());
      const partidos = await consultarLoteFixtures(ids, consultar);
      const actuales = cargar();
      let cambios = false;
      for (const [id, partido] of partidos) {
        const f = Object.values(actuales).find(f => f?.fixtureId === id);
        const estado = partido.fixture.status.short;
        if (!ferrariActivo(f) || f.fecha !== pendientes.get(id) || !partidoTerminado(estado)) continue;
        f.finalizado = true;
        f.estadoCierre = estado;
        const dato = capturar(partido);
        if (dato) f.ultimoEstado = dato;
        cerrados.push(f);
        cambios = true;
      }
      if (cambios) guardar(actuales);
    }
    return cerrados;
  };
}

module.exports = { ferrariActivo, partidoTerminado, crearRevisionCierres };