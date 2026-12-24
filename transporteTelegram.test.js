const assert = require('node:assert/strict');
const test = require('node:test');
const TelegramBot = require('node-telegram-bot-api');
const { configurarTransporteTelegram, codificarFormulario } = require('./transporteTelegram');
const { configurarReintentosPolling } = require('./reintentosPolling');

test('codificarFormulario serializa objetos y omite nulos o undefined', () => {
  const qs = codificarFormulario({
    chat_id: 42,
    text: 'Hola <b>bot</b>',
    vacio: undefined,
    nulo: null,
    reply_markup: { inline_keyboard: [[{ text: 'Ok', callback_data: 'OK' }]] }
  });
  const params = new URLSearchParams(qs);
  assert.equal(params.get('chat_id'), '42');
  assert.equal(params.get('text'), 'Hola <b>bot</b>');
  assert.equal(params.has('vacio'), false);
  assert.equal(params.has('nulo'), false);
  assert.equal(JSON.parse(params.get('reply_markup')).inline_keyboard[0][0].text, 'Ok');
});

test('configurarTransporteTelegram serializa métodos reales de TelegramBot vía fetch nativo con AbortSignal y cancelación', async () => {
  const llamadas = [];
  const timeouts = [];
  const timeoutOriginal = AbortSignal.timeout;
  AbortSignal.timeout = ms => {
    timeouts.push(ms);
    return timeoutOriginal.call(AbortSignal, ms);
  };
  try {
    const bot = new TelegramBot('123:tok', { polling: false });
    configurarTransporteTelegram(bot, {
      fetch: async (url, init) => {
        llamadas.push({ url, init });
        return { status: 200, text: async () => JSON.stringify({ ok: true, result: { message_id: 99 } }) };
      }
    });

    const msg = await bot.sendMessage(42, 'Mensaje HTML', {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[{ text: 'Botón', callback_data: 'BTN_1' }]] }
    });
    assert.equal(msg.message_id, 99);
    await bot.editMessageReplyMarkup({ inline_keyboard: [[{ text: 'Editado', callback_data: 'BTN_2' }]] }, {
      chat_id: 42,
      message_id: 99
    });
    await bot.setMyCommands([{ command: 'estado', description: 'Ver estado' }]);
    await bot.getUpdates({ offset: 5, timeout: 30 });

    assert.equal(llamadas.length, 4);
    assert.equal(llamadas[0].url, 'https://api.telegram.org/bot123:tok/sendMessage');
    assert.equal(llamadas[0].init.headers['content-type'], 'application/x-www-form-urlencoded');
    assert.ok(llamadas[0].init.signal instanceof AbortSignal);
    const p0 = new URLSearchParams(llamadas[0].init.body);
    assert.equal(p0.get('parse_mode'), 'HTML');
    assert.equal(JSON.parse(p0.get('reply_markup')).inline_keyboard[0][0].callback_data, 'BTN_1');
    const p2 = new URLSearchParams(llamadas[2].init.body);
    assert.equal(JSON.parse(p2.get('commands'))[0].command, 'estado');
    assert.equal(timeouts[0], 10000);
    assert.equal(timeouts[3], 40000);

    let signalCapturada = null;
    const botCancelable = new TelegramBot('123:tok', { polling: false });
    configurarTransporteTelegram(botCancelable, {
      fetch: (_url, init) => {
        signalCapturada = init.signal;
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('Aborted')));
        });
      }
    });
    const promesa = botCancelable.getUpdates({ offset: 6, timeout: 30 });
    assert.equal(signalCapturada.aborted, false);
    promesa.cancel();
    assert.equal(signalCapturada.aborted, true);
    const resultado = await promesa;
    assert.deepEqual(resultado, []);
  } finally {
    AbortSignal.timeout = timeoutOriginal;
  }
});

test('reintenta fallos transitorios ECONNRESET, evita unhandledRejection y propaga EFATAL si persiste', async () => {
  let rechazosNoManejados = 0;
  const onUnhandled = () => { rechazosNoManejados++; };
  process.on('unhandledRejection', onUnhandled);
  try {
    let intentos = 0;
    const bot = new TelegramBot('123:tok', { polling: false });
    configurarTransporteTelegram(bot, {
      reintentosRed: 1,
      esperaReintentoMs: 5,
      impit: {
        fetch: async () => {
          intentos++;
          if (intentos === 1) throw new Error('read ECONNRESET');
          return { status: 200, text: async () => JSON.stringify({ ok: true, result: { ok: true } }) };
        }
      }
    });

    const ok = await bot.sendMessage(42, 'Con reintento');
    assert.deepEqual(ok, { ok: true });
    assert.equal(intentos, 2);

    const botFalla = new TelegramBot('123:tok', { polling: false });
    configurarTransporteTelegram(botFalla, {
      reintentosRed: 1,
      esperaReintentoMs: 5,
      impit: { fetch: async () => { throw new Error('read ECONNRESET'); } }
    });

    // Fire-and-forget sin await: NO debe generar unhandledRejection
    botFalla.sendMessage(42, 'Sin await');
    await new Promise(resolve => setTimeout(resolve, 35));
    assert.equal(rechazosNoManejados, 0);

    // Con await sí debe lanzar FatalError (EFATAL)
    await assert.rejects(() => botFalla.sendMessage(42, 'Con await'), err => err.code === 'EFATAL' && /ECONNRESET/.test(err.message));
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('propaga TelegramError 429 con retry_after y captura errores en handlers de bot', async () => {
  const avisos = [];
  const bot = new TelegramBot('123:tok', { polling: { autoStart: false, interval: 5000 } });
  configurarTransporteTelegram(bot, {
    reintentosRed: 2,
    avisar: msg => avisos.push(msg),
    impit: {
      fetch: async () => ({
        status: 429,
        text: async () => JSON.stringify({
          ok: false,
          error_code: 429,
          description: 'Too Many Requests: retry after 12',
          parameters: { retry_after: 12 }
        })
      })
    }
  });
  configurarReintentosPolling(bot, { avisar: msg => avisos.push(msg) });

  await assert.rejects(() => bot.getUpdates({ timeout: 2 }), err => {
    bot.emit('polling_error', err);
    return err.code === 'ETELEGRAM' && err.response?.body?.parameters?.retry_after === 12;
  });
  assert.equal(bot.options.polling.interval, 12000);

  bot.onText(/^\/falla$/, async () => { throw new Error('error async de handler'); });
  bot.on('callback_query', async () => { throw new Error('error callback'); });
  bot.processUpdate({
    update_id: 1,
    message: { message_id: 1, chat: { id: 42, type: 'private' }, date: 1, text: '/falla' }
  });
  bot.emit('callback_query', { id: 'q1', data: 'X' });
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(avisos.filter(a => a.includes('Error en manejador Telegram')).length, 2);
});
