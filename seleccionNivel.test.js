const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { textoCuotasBusqueda } = require('./cuotasBusqueda');

const fuente = fs.readFileSync(path.join(__dirname, 'bot.js'), 'utf8');
const inicio = fuente.indexOf('function construirSeleccionNivel(');
const fin = fuente.indexOf("  if (data.startsWith('ASIG_'))", inicio);
const partido = (id, visita) => ({ fixture: { id }, teams: { home: { name: 'PSV Eindhoven' }, away: { name: visita } }, league: { name: 'Eredivisie' } });

function simular(partidos, { errorConsulta, errorBorrado, errorAviso } = {}) {
  const mensajes = [];
  const borrados = [];
  let callback;
  const contexto = vm.createContext({
    MI_CHAT_ID: 42, busquedasTemporales: new Map(), consultarPartidosDia: async () => {
      if (errorConsulta) throw errorConsulta;
      return partidos;
    },
    textoCuotasBusqueda,
    consultarCuotasBusqueda: async () => new Map([[123, { local: 2, empate: 3.2, visita: 4, fuente: 'previas · Casa' }]]),
    bot: {
      on: (_, fn) => { callback = fn; },
      sendMessage: async (_, texto, opciones) => {
        if (errorAviso && texto.includes('Buscando partidos')) throw errorAviso;
        return { message_id: mensajes.push({ texto, opciones }) };
      },
      deleteMessage: async (chatId, messageId) => {
        borrados.push({ chatId, messageId, despuesDe: mensajes.length });
        if (errorBorrado) throw errorBorrado;
      },
      editMessageText: (texto, opciones) => mensajes.push({ texto, opciones })
    }
  });
  const buscar = vm.runInContext(fuente.slice(inicio, fin) + '\n}); ejecutarBusqueda;', contexto);
  return { mensajes, borrados, buscar, elegir: () => callback({ message: { chat: { id: 42 }, message_id: 2 }, data: 'SEL_123' }) };
}

test('un resultado y la selección entre varios muestran el mismo teclado móvil', async () => {
  const principal = partido(123, 'GO Ahead Eagles');
  const unico = simular([principal]);
  const multiple = simular([principal, partido(124, 'Otro rival')]);
  await unico.buscar(42, 'psv');
  await multiple.buscar(42, 'psv');
  await multiple.elegir();
  const leer = s => JSON.parse(JSON.stringify(s.mensajes.at(-1)));
  const a = leer(unico), b = leer(multiple);
  assert.equal(a.texto, b.texto);
  assert.match(a.texto, /Local: PSV Eindhoven\n.*Visitante: GO Ahead Eagles/);
  assert.match(a.texto, /Cuotas previas · Casa: 1 2 · X 3\.2 · 2 4/);
  assert.match(multiple.mensajes[1].texto, /Cuotas 1X2 no disponibles/);
  const filas = a.opciones.reply_markup.inline_keyboard;
  assert.deepEqual(filas, b.opciones.reply_markup.inline_keyboard);
  assert.deepEqual(filas.map(f => f.length), [1, 1, 1, 1]);
  assert.deepEqual(filas.flat().map(boton => [boton.text, boton.callback_data]), [
    ['🏠 Local · Nivel 1', 'ASIG_123_LOCAL_NIVEL_1'],
    ['🏠 Local · Nivel 2/3', 'ASIG_123_LOCAL_NIVEL_2_3'],
    ['✈️ Visitante · Nivel 1', 'ASIG_123_VISITA_NIVEL_1'],
    ['✈️ Visitante · Nivel 2/3', 'ASIG_123_VISITA_NIVEL_2_3']
  ]);
});

test('borra solo el aviso temporal después de enviar el resultado, incluso sin partidos o con error', async () => {
  const principal = partido(123, 'GO Ahead Eagles');
  for (const [partidos, errorConsulta, esperado] of [
    [[principal], null, /Elige el Ferrari/],
    [[principal, partido(124, 'Otro rival')], null, /Encontré 2 partidos/],
    [[], null, /No encontré partidos/],
    [[], new Error('Sin conexión'), /Error consultando partidos/]
  ]) {
    const s = simular(partidos, { errorConsulta });
    await s.buscar(42, 'psv');
    assert.match(s.mensajes[0].texto, /Buscando partidos/);
    assert.match(s.mensajes[1].texto, esperado);
    assert.deepEqual(s.borrados, [{ chatId: 42, messageId: 1, despuesDe: 2 }]);
  }
});

test('un fallo al enviar o borrar el aviso no impide mostrar el resultado', async () => {
  const principal = partido(123, 'GO Ahead Eagles');
  for (const opcion of ['errorAviso', 'errorBorrado']) {
    const s = simular([principal], { [opcion]: new Error('Fallo de Telegram') });
    await s.buscar(42, 'psv');
    assert.match(s.mensajes.at(-1).texto, /Elige el Ferrari/);
    assert.equal(s.borrados.length, opcion === 'errorAviso' ? 0 : 1);
  }
});

test('al guardar un Ferrari ya vinculado conserva el vínculo y quita el teclado sin consultar Magic', async () => {
  const inicioAlta = fuente.indexOf("  if (data.startsWith('ASIG_'))");
  const alta = fuente.slice(inicioAlta, fuente.indexOf("if (data.startsWith('TOG_'))", inicioAlta));
  const fecha = '2026-11-30T18:00:00Z';
  const ferraris = { 123: { partido: 'Benfica vs Famalicao', fecha, magicEventId: 'mercado-123' } };
  let guardado, mensaje;
  await vm.runInNewContext(`(async () => { ${alta} })()`, {
    data: 'ASIG_123_LOCAL_NIVEL_2_3', MI_CHAT_ID: 42, query: { message: { message_id: 1 } },
    busquedasTemporales: new Map([['123', { local: 'Benfica', visita: 'Famalicao', fecha,
      cuotas: { local: 2, empate: 3.2, visita: 4, fuente: 'previas · Casa' } }]]),
    textoCuotasBusqueda,
    cargarFerraris: () => ferraris, guardarFerraris: datos => { guardado = datos[123]; },
    obtenerTodosEventosMagic: () => assert.fail('El alta no puede consultar Magic'),
    bot: { editMessageText: (texto, opciones) => { mensaje = { texto, opciones }; } }
  });
  assert.equal(guardado.magicEventId, 'mercado-123');
  assert.match(mensaje.texto, /Alertas: API-Football/);
  assert.match(mensaje.texto, /Cuotas previas · Casa: 1 2 · X 3\.2 · 2 4/);
  assert.equal(mensaje.opciones.reply_markup.inline_keyboard.length, 0);
});