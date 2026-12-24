const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, 'escalera.html'), 'utf8');
const script = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].at(-1)[1];
new vm.Script(script);
const cargar = script.slice(script.indexOf('    async function cargarListaMercados('), script.indexOf('    function borrarMercado('));
const iniciar = script.slice(script.indexOf(' async function iniciarTerminal('), script.lastIndexOf(' iniciarTerminal();'));

async function simular(data, { ultimo = null, enlace = '', guardados = [], fixtureEnlace = null, ladoEnlace = 'h' } = {}) {
  const nodo = () => ({ hijos: [], appendChild(el) { this.hijos.push(el); }, append(...els) { this.hijos.push(...els); }, setAttribute() {} });
  const lista = nodo();
  const acciones = [];
  const contexto = vm.createContext({
    URLSearchParams, eventId: enlace, entradaCatalogo: false, esperarEleccion: false, claveSeleccionada: '', fixtureEnlace, ladoEnlace,
    manuales: new Map(guardados.map(m => [m.eventId, m])), ocultas: new Set(), localStorage: { getItem: () => ultimo },
    fetch: async url => {
      acciones.push(new URLSearchParams(url.split('?')[1]).getAll('manual'));
      return { ok: true, json: async () => data };
    },
    document: { getElementById: id => id === 'listaMercados' ? lista : null, createElement: nodo },
    guardarTarjetas: () => acciones.push('guardar'),
    seleccionarEscalera: (m, clave) => { contexto.eventId = m.eventId; contexto.ladoActual = m.lado; acciones.push(clave); },
    toggleMenu: () => acciones.push('catálogo'), actualizarLibro: () => acciones.push('libro'), setInterval() {}
  });
  await vm.runInContext(cargar + iniciar + '; iniciarTerminal()', contexto);
  return { acciones, contexto, lista };
}

test('abre el último mercado disponible y quita solo las tarjetas confirmadas como no disponibles', async () => {
  const r = await simular({ mercados: [{ fixtureId: 3, eventId: 'vigente', partido: 'A vs B' }],
    catalogoDisponible: true, manualesNoDisponibles: ['antiguo'] }, {
    ultimo: 'vigente', guardados: [{ eventId: 'antiguo' }, { eventId: 'vigente' }]
  });
  assert.deepEqual(r.acciones, [['antiguo', 'vigente'], 'guardar', 'f:3', 'libro']);
  assert.deepEqual([...r.contexto.manuales.keys()], ['vigente']);
  assert.equal(r.lista.hijos.length, 1);
});

test('el enlace de alerta selecciona solo el fixture solicitado y no abre otro si falta vínculo', async () => {
  const data = { catalogoDisponible: true, mercados: [{ fixtureId: 3, eventId: 'vigente', partido: 'A vs B', lado: 'h' }] };
  const r = await simular(data, { fixtureEnlace: '3', ladoEnlace: 'a' });
  assert.deepEqual(r.acciones, [[], 'f:3', 'libro']);
  assert.equal(r.contexto.ladoActual, 'a');
  assert.deepEqual((await simular(data, { fixtureEnlace: '99' })).acciones, [[], 'catálogo', 'libro']);
});

test('sin tarjetas abre un mercado en vivo; un enlace directo conserva su selección', async () => {
  const data = { catalogoDisponible: true, catalogo: [{ eventId: 'en-vivo', enVivo: true }] };
  assert.deepEqual((await simular(data)).acciones, [[], 'm:en-vivo', 'libro']);
  assert.deepEqual((await simular(data, { enlace: 'alerta' })).acciones, [[], 'libro']);
});

test('una caída del catálogo no elimina tarjetas guardadas', async () => {
  const r = await simular({ catalogoDisponible: false, manualesNoDisponibles: ['guardado'] }, { guardados: [{ eventId: 'guardado' }] });
  assert.deepEqual(r.acciones, [['guardado'], 'catálogo', 'libro']);
  assert.equal(r.contexto.manuales.has('guardado'), true);
});