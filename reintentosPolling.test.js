const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const TelegramBot = require('node-telegram-bot-api');
const { configurarReintentosPolling } = require('./reintentosPolling');

function crearBot() {
  const bot = new EventEmitter();
  bot.options = { polling: { interval: 5000 } };
  bot.getUpdates = async () => [];
  const avisos = [];
  let tiempo = 0;
  configurarReintentosPolling(bot, { avisar: mensaje => avisos.push(mensaje), ahora: () => tiempo });
  return { bot, avisos, avanzar: ms => { tiempo += ms; } };
}

test('respeta retry_after aunque supere el máximo de espera progresiva', () => {
  const { bot, avisos } = crearBot();
  bot.emit('polling_error', { response: { statusCode: 429, body: { error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 180 } } } });
  assert.equal(bot.options.polling.interval, 180000);
  assert.match(avisos[0], /180 s/);
});

test('usa retry after del mensaje si no hay parámetros y aumenta la espera ante errores consecutivos', () => {
  const { bot } = crearBot();
  bot.emit('polling_error', { message: 'ETELEGRAM: 429 Too Many Requests: retry after 30' });
  assert.equal(bot.options.polling.interval, 30000);
  bot.emit('polling_error', { message: 'ETELEGRAM: 502 Bad Gateway' });
  assert.equal(bot.options.polling.interval, 20000);
  for (let i = 0; i < 10; i++) bot.emit('polling_error', { message: '502' });
  assert.equal(bot.options.polling.interval, 120000);
});

test('una consulta exitosa restablece el intervalo y limita los avisos', async () => {
  const { bot, avisos, avanzar } = crearBot();
  bot.emit('polling_error', { message: '502' });
  bot.emit('polling_error', { message: '502' });
  assert.equal(avisos.length, 1);
  await bot.getUpdates({ timeout: 25 });
  assert.equal(bot.options.polling.interval, 5000);
  avanzar(30000);
  bot.emit('polling_error', { message: '502' });
  assert.equal(bot.options.polling.interval, 10000);
  assert.equal(avisos.length, 2);
});

test('la librería instalada usa el nuevo intervalo en su siguiente reintento', async () => {
  const bot = new TelegramBot('token-de-prueba', { polling: { autoStart: false, interval: 5, params: { timeout: 0 } } });
  let llamadas = 0;
  bot.getUpdates = () => {
    llamadas++;
    return llamadas === 1 ? Promise.reject(new Error('502 Bad Gateway')) : Promise.resolve([]);
  };
  configurarReintentosPolling(bot, { avisar: () => {} });
  try {
    await bot.startPolling();
    assert.equal(bot.options.polling.interval, 10);
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.ok(llamadas >= 2);
    assert.equal(bot.options.polling.interval, 5);
  } finally {
    await bot.stopPolling();
  }
});

test('con intervaloErrorBase e intervaloMaximo acotado reintenta fijo a 3 s, respeta 429 y vuelve a 300 ms', async () => {
  const bot = new EventEmitter();
  bot.options = { polling: { interval: 300 } };
  bot.getUpdates = async () => [];
  const avisos = [];
  configurarReintentosPolling(bot, {
    intervaloErrorBase: 1500,
    intervaloMaximo: 3000,
    avisar: mensaje => avisos.push(mensaje),
    ahora: () => 1000
  });

  bot.emit('polling_error', { message: 'Request timeout' });
  assert.equal(bot.options.polling.interval, 3000);
  bot.emit('polling_error', { message: 'Request timeout' });
  assert.equal(bot.options.polling.interval, 3000);
  bot.emit('polling_error', {
    response: { statusCode: 429, body: { error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 15 } } }
  });
  assert.equal(bot.options.polling.interval, 15000);

  await bot.getUpdates({ timeout: 30 });
  assert.equal(bot.options.polling.interval, 300);
  assert.equal(avisos.length, 1);
});