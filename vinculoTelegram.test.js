const assert = require('node:assert/strict');
const test = require('node:test');
const { crearVinculoTelegram } = require('./vinculoTelegram');
const { mercadoGuardadoVerificado } = require('./vinculoMercados');
const { resolverFerrariEscalera } = require('./estadoEscalera');

function escenario() {
  const fecha = '2026-11-28T10:00:00Z';
  const f = { fixtureId: 10, partido: 'Local FC vs Visitante FC', fecha, magicEventId: null, alertasEnviadas: { '1A': true } };
  const evento = { event_id: '2026-11-28,100,200', event_type: 'normal', home: 'Local', away: 'Visitante alternativo', start_time: fecha };
  const mensajes = [];
  let guardados = 0;
  let tiempo = 0;
  const t = crearVinculoTelegram({
    chatAutorizado: 42,
    bot: { sendMessage: async (_, texto, opciones) => mensajes.push({ texto, opciones }), answerCallbackQuery: async () => {} },
    cargarFerraris: () => ({ 10: f }), guardarFerraris: () => guardados++, obtenerEventos: async () => [evento], ahora: () => tiempo
  });
  const chat = { id: 42, type: 'private' };
  const pulsar = (data, id = 42) => t.manejarBoton({ id: 'consulta', data, message: { chat }, from: { id } });
  const teclado = () => mensajes.at(-1).opciones.reply_markup.inline_keyboard;
  const buscar = consulta => t.manejarComando({ chat, from: { id: 42 } }, ['', '10', consulta]);
  return { t, f, evento, mensajes, pulsar, teclado, buscar, guardados: () => guardados, avanzar: () => { tiempo += 600001; } };
}

test('oculta Vincular cuando la Escalera ya puede resolver el mercado y usa Revisar sin catálogo', async () => {
  const s = escenario();
  assert.match(s.t.botonVincular(s.f, null).text, /Revisar mercado/);
  assert.match(s.t.botonVincular(s.f, [s.evento]).text, /Vincular/);
  s.evento.away = 'Visitante';
  assert.equal(s.t.botonVincular(s.f, [s.evento]), null);
  await s.pulsar('VM_ABRIR_10');
  assert.match(s.mensajes.at(-1).texto, /\/escalera; no hace falta vincularlo/);
  s.f.magicEventId = s.evento.event_id;
  assert.equal(s.t.botonVincular(s.f, [s.evento]), null);
  assert.equal(s.guardados(), 0);
});

test('seleccionar no guarda: solo la confirmación autorizada vincula y sobrevive al reinicio', async () => {
  const s = escenario();
  s.evento.away = 'Nombre completamente distinto';
  await s.buscar(s.evento.event_id);
  const elegir = s.teclado()[0][0].callback_data;
  await s.pulsar(elegir);
  assert.equal(s.guardados(), 0);
  assert.match(s.mensajes.at(-1).texto, /API-Football:[\s\S]*MagicMarkets:/);
  const confirmar = s.teclado()[0][0].callback_data;
  await s.pulsar(confirmar, 99);
  assert.equal(s.guardados(), 0);
  await s.pulsar(confirmar);
  await s.pulsar(confirmar);
  assert.equal(s.guardados(), 1);
  const recargado = JSON.parse(JSON.stringify(s.f));
  assert.equal(recargado.magicEventId, s.evento.event_id);
  assert.equal(mercadoGuardadoVerificado(s.evento, recargado), true);
  assert.equal(resolverFerrariEscalera(s.evento, [recargado]), recargado);
  assert.equal(mercadoGuardadoVerificado({ ...s.evento, away: 'Otro equipo' }, recargado), false);
  assert.deepEqual(recargado.alertasEnviadas, { '1A': true });
});

test('cancelar, expirar o cambiar el mercado impide confirmar un vínculo', async () => {
  for (const caso of ['cancelar', 'expirar', 'cambiar']) {
    const s = escenario();
    await s.pulsar('VM_ABRIR_10');
    await s.pulsar(s.teclado()[0][0].callback_data);
    const [confirmar, cancelar] = s.teclado()[0];
    if (caso === 'cancelar') await s.pulsar(cancelar.callback_data);
    if (caso === 'expirar') s.avanzar();
    if (caso === 'cambiar') s.evento.away = 'Otro visitante';
    await s.pulsar(confirmar.callback_data);
    assert.equal(s.guardados(), 0, caso);
    assert.equal(s.f.magicEventId, null);
  }
});

test('pegar un ID no evita el filtro horario', async () => {
  const s = escenario();
  s.evento.start_time = '2026-11-29T10:00:00Z';
  await s.buscar(s.evento.event_id);
  assert.match(s.mensajes.at(-1).texto, /No encontré resultados con horario compatible/);
  assert.equal(s.guardados(), 0);
});