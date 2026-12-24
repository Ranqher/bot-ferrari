function configurarReintentosPolling(bot, { intervaloErrorBase = null, intervaloMaximo = 120000, intervaloAviso = 30000, ahora = Date.now, avisar = console.warn } = {}) {
  const opciones = bot.options.polling;
  const intervaloNormal = opciones.interval;
  const baseProgresiva = Number.isFinite(intervaloErrorBase) && intervaloErrorBase > 0 ? intervaloErrorBase : intervaloNormal;
  const obtenerActualizaciones = bot.getUpdates.bind(bot);
  let erroresConsecutivos = 0;
  let ultimoAviso = null;

  bot.getUpdates = (...args) => obtenerActualizaciones(...args).then(resultado => {
    erroresConsecutivos = 0;
    opciones.interval = intervaloNormal;
    return resultado;
  });

  bot.on('polling_error', error => {
    erroresConsecutivos += 1;
    const cuerpo = error?.response?.body;
    const descripcion = cuerpo?.description || error?.message || 'error desconocido';
    const codigo = cuerpo?.error_code || error?.response?.statusCode;
    const esperaInformada = Number(cuerpo?.parameters?.retry_after);
    const esperaEnMensaje = Number(String(descripcion).match(/retry after\s+(\d+)/i)?.[1]);
    const esperaTelegram = codigo === 429 || /\b429\b/.test(descripcion)
      ? (Number.isFinite(esperaInformada) && esperaInformada > 0 ? esperaInformada : esperaEnMensaje) * 1000
      : 0;
    const esperaProgresiva = Math.min(intervaloMaximo, baseProgresiva * 2 ** Math.min(erroresConsecutivos, 30));
    opciones.interval = Math.max(esperaProgresiva, Number.isFinite(esperaTelegram) ? esperaTelegram : 0);

    const tiempo = ahora();
    if (ultimoAviso === null || tiempo - ultimoAviso >= intervaloAviso) {
      ultimoAviso = tiempo;
      avisar(`Telegram polling temporalmente inactivo: ${descripcion}. Reintento en ${Math.ceil(opciones.interval / 1000)} s.`);
    }
  });
}

module.exports = { configurarReintentosPolling };