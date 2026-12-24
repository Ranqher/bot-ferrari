'use strict';

const errors = require('node-telegram-bot-api/lib/errors');

function codificarFormulario(obj) {
  const params = new URLSearchParams();
  for (const [clave, valor] of Object.entries(obj || {})) {
    if (valor === undefined || valor === null) continue;
    params.append(clave, typeof valor === 'object' ? JSON.stringify(valor) : String(valor));
  }
  return params.toString();
}

function crearPromesaSegura(ejecutar, onCancel) {
  const promesa = ejecutar();
  promesa.catch(() => {});
  promesa.cancel = onCancel;
  return promesa;
}

function configurarTransporteTelegram(
  bot,
  { fetch: customFetch, impit, timeoutMs = 10000, reintentosRed = 1, esperaReintentoMs = 350, avisar = console.warn } = {}
) {
  if (!bot) return bot;
  const requestOriginal = typeof bot._request === 'function' ? bot._request.bind(bot) : null;
  const fetchFn = typeof customFetch === 'function'
    ? customFetch
    : (typeof impit?.fetch === 'function' ? impit.fetch.bind(impit) : globalThis.fetch);

  bot._request = function (_path, rawOptions = {}) {
    if (rawOptions.formData || rawOptions.stream || typeof fetchFn !== 'function') {
      return requestOriginal ? requestOriginal(_path, rawOptions) : Promise.reject(new errors.FatalError('Transporte HTTP no disponible.'));
    }

    if (!bot.token) {
      return crearPromesaSegura(() => Promise.reject(new errors.FatalError('Telegram Bot Token not provided!')), () => {});
    }

    const form = rawOptions.form ? { ...rawOptions.form } : null;
    const qs = rawOptions.qs ? { ...rawOptions.qs } : null;
    if (form) {
      bot._fixReplyMarkup?.(form);
      bot._fixEntitiesField?.(form);
      bot._fixReplyParameters?.(form);
    }
    if (qs) {
      bot._fixReplyMarkup?.(qs);
      bot._fixReplyParameters?.(qs);
    }

    const qsStr = qs ? codificarFormulario(qs) : '';
    const baseUrl = typeof bot._buildURL === 'function'
      ? bot._buildURL(_path)
      : `https://api.telegram.org/bot${bot.token}/${_path}`;
    const url = qsStr ? `${baseUrl}?${qsStr}` : baseUrl;
    const body = form ? codificarFormulario(form) : '';
    const timeoutEfectivo = _path === 'getUpdates' && Number(form?.timeout) > 0
      ? Math.max(timeoutMs, (Number(form.timeout) + 10) * 1000)
      : timeoutMs;
    const maxReintentos = _path === 'getUpdates' ? 0 : reintentosRed;

    let cancelada = false;
    const cancelController = new AbortController();
    return crearPromesaSegura(async () => {
      for (let intento = 0; intento <= maxReintentos; intento++) {
        try {
          const signal = AbortSignal.any([cancelController.signal, AbortSignal.timeout(timeoutEfectivo)]);
          const res = await fetchFn(url, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body,
            signal
          });
          const texto = await res.text();
          if (cancelada) return _path === 'getUpdates' ? [] : null;

          let data;
          try {
            data = JSON.parse(texto);
          } catch {
            throw new errors.ParseError(`Error parsing response: ${texto}`, { statusCode: res.status, body: texto });
          }

          if (data?.ok) return data.result;

          const codigo = data?.error_code ?? res.status;
          const desc = data?.description || 'Telegram API error';
          throw new errors.TelegramError(`${codigo} ${desc}`, { statusCode: res.status, body: data });
        } catch (err) {
          if (cancelada) return _path === 'getUpdates' ? [] : null;
          if (err && ['ETELEGRAM', 'EPARSE', 'EFATAL'].includes(err.code)) throw err;
          if (intento < maxReintentos) {
            await new Promise(resolve => setTimeout(resolve, esperaReintentoMs));
            if (cancelada) return _path === 'getUpdates' ? [] : null;
            continue;
          }
          throw new errors.FatalError(err);
        }
      }
    }, () => {
      cancelada = true;
      cancelController.abort();
    });
  };

  if (typeof bot.onText === 'function') {
    const onTextOriginal = bot.onText.bind(bot);
    bot.onText = (regexp, callback) => onTextOriginal(regexp, (msg, match) => {
      try {
        Promise.resolve(callback(msg, match)).catch(err => {
          avisar(`Error en manejador Telegram: ${err?.message || err}`);
        });
      } catch (err) {
        avisar(`Error en manejador Telegram: ${err?.message || err}`);
      }
    });
  }

  if (typeof bot.on === 'function') {
    const onOriginal = bot.on.bind(bot);
    bot.on = (evento, callback) => {
      if (evento === 'message' || evento === 'callback_query') {
        return onOriginal(evento, (...args) => {
          try {
            Promise.resolve(callback(...args)).catch(err => {
              avisar(`Error en manejador Telegram: ${err?.message || err}`);
            });
          } catch (err) {
            avisar(`Error en manejador Telegram: ${err?.message || err}`);
          }
        });
      }
      return onOriginal(evento, callback);
    };
  }

  return bot;
}

module.exports = { configurarTransporteTelegram, codificarFormulario };
