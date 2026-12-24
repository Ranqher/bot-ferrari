class CuotaDiariaAgotada extends Error {
  constructor() {
    super('API-Football agotó la cuota diaria. Las consultas se reanudan a las 00:00 UTC.');
  }
}

function crearControlCuota(ahora = Date.now) {
  let pausaHasta = 0;
  return {
    get pausaHasta() { return ahora() < pausaHasta ? pausaHasta : 0; },
    registrar(res, data, inicio = ahora()) {
      const errores = Object.entries(data?.errors || {});
      const rechazoDiario = errores.some(([tipo, mensaje]) => {
        const texto = String(mensaje);
        const diario = /daily|per day|for (?:the|this|today's) day|today/i.test(texto);
        return diario && (tipo.toLowerCase() === 'requests' || /limit|quota|exhausted/i.test(texto));
      });
      const sinSaldo = res.headers.get('x-ratelimit-requests-remaining')?.trim() === '0';
      if (sinSaldo || rechazoDiario) {
        const fecha = new Date(inicio);
        pausaHasta = Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate() + 1);
      }
      if (rechazoDiario || (sinSaldo && !res.ok)) throw new CuotaDiariaAgotada();
    }
  };
}

function leerXg(estadisticas) {
  const valor = estadisticas.find(s => s?.type === 'expected_goals')?.value;
  if ((typeof valor !== 'number' && typeof valor !== 'string') || String(valor).trim() === '') return null;
  const xg = Number(valor);
  return Number.isFinite(xg) && xg >= 0 ? xg : null;
}

module.exports = { CuotaDiariaAgotada, crearControlCuota, leerXg };