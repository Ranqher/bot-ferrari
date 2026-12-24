const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { crearSimuladorEscalera, calcularHedge } = require('./simuladorEscalera');

const base = { eventId: 'korona', lado: 'h', tipo: 'for', cuota: 6, monto: 4 };

test('simula ejecución completa, parcial y pendiente al precio seleccionado', () => {
  const sim = crearSimuladorEscalera();
  for (const [disponible, ejecutado, pendiente] of [[10, 4, 0], [1.25, 1.25, 2.75], [0, 0, 4]]) {
    const orden = sim.colocar({ ...base, disponible });
    assert.equal(orden.ejecutado, ejecutado);
    assert.equal(orden.pendiente, pendiente);
  }
  assert.throws(() => sim.colocar({ ...base, monto: Infinity }), /importe válido/);
  assert.throws(() => sim.colocar({ ...base, cuota: 1 }), /importe válido/);
});

test('la cancelación no altera ejecuciones ni pendientes de otro mercado', () => {
  const sim = crearSimuladorEscalera();
  sim.colocar({ ...base, disponible: 1 });
  sim.colocar({ ...base, lado: 'a', tipo: 'against', disponible: 0 });
  sim.colocar({ ...base, eventId: 'otro', disponible: 0 });
  assert.equal(sim.cancelar('korona'), 2);
  assert.equal(sim.cancelar('korona'), 0);
  assert.deepEqual(sim.listar('korona').map(o => [o.ejecutado, o.pendiente]), [[1, 0]]);
  assert.equal(sim.listar('otro')[0].pendiente, 4);
});

test('el cliente simula BACK y LAY localmente en modo SIM sin llamar a rutas reales', async () => {
  const html = fs.readFileSync(path.join(__dirname, 'escalera.html'), 'utf8');
  const js = html.slice(html.indexOf('    function calcularStakeReal('), html.indexOf('    function pintarEquipo('));
  const simulador = crearSimuladorEscalera();
  const contexto = vm.createContext({ simulador, eventId: 'korona', ladoActual: 'h', montoBase: 4, tipoStake: 'LIABILITY',
    modoReal: false,
    fetch: () => { throw new Error('No debe llamar a fetch en modo SIM'); },
    libroSimulado: { eventId: 'korona', lado: 'h', ts: Date.now(), liquidez: new Map([['against:3', 1.25], ['for:3', 4]]) },
    confirmarApuesta: false, tg: null, reproducirSonido() {}, mostrarToast() {}, renderPanelApuestas() {}, actualizarFilasSimuladas() {} });
  await vm.runInContext(js + '\n (async () => { await enviarOrden("against", 3); await enviarOrden("for", 3); await enviarOrden("for", 3); })()', contexto);
  assert.deepEqual(simulador.listar('korona').map(o => [o.tipo, o.ejecutado, o.pendiente]), [
    ['against', 1.25, 0.75], ['for', 4, 0], ['for', 0, 4]
  ]);
  await vm.runInContext('ladoActual = "a"; (async () => { await enviarOrden("for", 3); await cancelarTodasOrdenes(); })()', contexto);
  assert.deepEqual(simulador.listar('korona').map(o => [o.lado, o.ejecutado, o.pendiente]), [['h', 1.25, 0], ['h', 4, 0]]);
});

test('en modo REAL envía órdenes por /api/orden, valida mínimo 1 USDT y respeta confirmación', async () => {
  const html = fs.readFileSync(path.join(__dirname, 'escalera.html'), 'utf8');
  const js = html.slice(html.indexOf('    function calcularStakeReal('), html.indexOf('    function pintarEquipo('));
  const llamadas = [];
  const toasts = [];
  let confirmaciones = 0;
  let aceptarConfirm = false;

  const contexto = vm.createContext({
    simulador: crearSimuladorEscalera(),
    eventId: 'ev-real', ladoActual: 'h', montoBase: 0.5, tipoStake: 'STAKE',
    modoReal: true, confirmarApuesta: true, tg: null,
    reproducirSonido() {}, renderPanelApuestas() {}, actualizarFilasSimuladas() {},
    actualizarLibro: async () => {},
    mostrarToast: m => toasts.push(m),
    confirm: () => { confirmaciones++; return aceptarConfirm; },
    fetch: async (url, init) => {
      llamadas.push({ url, init });
      return { ok: true, json: async () => ({ ok: true, mensaje: '✅ REAL ok' }) };
    }
  });
  vm.runInContext(js, contexto);

  // 1) Menor a 1 USDT se bloquea localmente
  await contexto.enviarOrden('for', 2.5);
  assert.equal(llamadas.length, 0);
  assert.match(toasts.at(-1), /Mínimo en MagicMarkets: 1\.00 USDT/);

  // 2) Con confirmarApuesta=true y usuario cancela -> no envía
  contexto.montoBase = 5;
  await contexto.enviarOrden('for', 2.5);
  assert.equal(confirmaciones, 1);
  assert.equal(llamadas.length, 0);

  // 3) Con confirmarApuesta=true y usuario acepta -> envía POST /api/orden
  aceptarConfirm = true;
  await contexto.enviarOrden('for', 2.5);
  assert.equal(confirmaciones, 2);
  assert.equal(llamadas.length, 1);
  assert.equal(llamadas[0].url, '/api/orden');
  assert.equal(llamadas[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(llamadas[0].init.body), { eventId: 'ev-real', betType: 'for,h', cuota: 2.5, monto: 5 });

  // 4) Con confirmarApuesta=false entra directo sin confirm()
  contexto.confirmarApuesta = false;
  await contexto.enviarOrden('against', 1.8);
  assert.equal(confirmaciones, 2);
  assert.equal(llamadas.length, 2);
  assert.deepEqual(JSON.parse(llamadas[1].init.body), { eventId: 'ev-real', betType: 'against,h', cuota: 1.8, monto: 5 });
});

test('el hedge usa solo lo ejecutado del lado seleccionado y calcula la contrapartida por cuota', () => {
  const sim = crearSimuladorEscalera();
  sim.colocar({ ...base, monto: 20, disponible: 10 });
  sim.colocar({ ...base, lado: 'a', disponible: 4 });
  assert.deepEqual(sim.posicion('korona', 'h'), { gana: 50, pierde: -10 });
  assert.deepEqual(calcularHedge(sim.posicion('korona', 'h'), 4), { tipo: 'against', monto: 15, gana: 5, pierde: 5 });
  assert.deepEqual(calcularHedge(sim.posicion('korona', 'h'), 6), { tipo: 'against', monto: 10, gana: 0, pierde: 0 });
  sim.colocar({ ...base, eventId: 'otro', tipo: 'against', cuota: 3, disponible: 4 });
  assert.deepEqual(calcularHedge(sim.posicion('otro', 'h'), 2), { tipo: 'for', monto: 6, gana: -2, pierde: -2 });
  assert.equal(calcularHedge(sim.posicion('korona', 'd'), 2), null);
});

test('tocar Unm. cancela solo la fila, conserva la ejecución y actualiza el hedge', () => {
  const html = fs.readFileSync(path.join(__dirname, 'escalera.html'), 'utf8');
  const extraer = (inicio, fin) => html.slice(html.indexOf(inicio), html.indexOf(fin, html.indexOf(inicio)));
  const simulador = crearSimuladorEscalera();
  simulador.colocar({ ...base, cuota: 4, disponible: 2 });
  simulador.colocar({ ...base, cuota: 4, lado: 'a', disponible: 0 });
  simulador.colocar({ ...base, cuota: 6, disponible: 0 });

  const celda = () => ({ hijos: [], textContent: '', removeAttribute() {}, setAttribute() {},
    replaceChildren() { this.hijos = []; }, append(el) { this.hijos.push(el); } });
  const hedge = celda(), unm = celda();
  const fila = { dataset: { eventId: 'korona', lado: 'h', cuota: '4' }, querySelector: sel => sel === '.col-hedge' ? hedge : unm };
  const contexto = vm.createContext({ simulador, calcularHedge, eventId: 'korona', ladoActual: 'h',
    document: { createElement: celda, getElementById: id => id === 'tablaEscalera' ? { rows: [fila] } : celda() },
    reproducirSonido() {}, renderPanelApuestas() {}, mostrarToast() {} });
  vm.runInContext(extraer('    function cancelarPendientes(', '    function pintarEquipo(') +
    extraer('    function formatoResultadoHedge(', '     function setTxt(') + '\n actualizarFilasSimuladas();', contexto);
  assert.equal(hedge.hijos.at(-1).textContent, '0.00');
  assert.equal(hedge.hijos.at(-1).hijos.length, 0);
  assert.equal(unm.hijos[0].textContent, '2.00 ×');
  unm.hijos[0].onclick();
  assert.equal(unm.hijos.length, 0);
  assert.deepEqual(simulador.listar('korona').map(o => [o.cuota, o.lado, o.ejecutado, o.pendiente]), [[4, 'h', 2, 0], [4, 'a', 0, 4], [6, 'h', 0, 4]]);
});

test('Hedge cierra por clic con pérdida o ganancia y no deja pendientes si falta liquidez', () => {
  const html = fs.readFileSync(path.join(__dirname, 'escalera.html'), 'utf8');
  const extraer = (inicio, fin) => html.slice(html.indexOf(inicio), html.indexOf(fin, html.indexOf(inicio)));
  for (const [cuota, liquidez, esperado] of [[4, 15, 5], [8, 10, -2.5], [4, 14, null]]) {
    const simulador = crearSimuladorEscalera();
    simulador.colocar({ ...base, monto: 10, disponible: 10 });
    const mensajes = [];
    const celda = () => ({ hijos: [], textContent: '', removeAttribute() {}, setAttribute() {}, replaceChildren() { this.hijos = []; }, append(el) { this.hijos.push(el); } });
    const hedge = celda(), unm = celda();
    const fila = { dataset: { eventId: 'korona', lado: 'h', cuota: String(cuota) }, querySelector: sel => sel === '.col-hedge' ? hedge : unm };
    const contexto = vm.createContext({ simulador, calcularHedge, eventId: 'korona', ladoActual: 'h', confirmarApuesta: false,
      libroSimulado: { eventId: 'korona', lado: 'h', ts: Date.now(), liquidez: new Map([[`against:${cuota}`, liquidez]]) },
      document: { createElement: celda, getElementById: id => id === 'tablaEscalera' ? { rows: [fila] } : celda() },
      reproducirSonido() {}, renderPanelApuestas() {}, mostrarToast: m => mensajes.push(m) });
    vm.runInContext(extraer('    function cerrarHedge(', '    function pintarEquipo(') +
      extraer('    function formatoResultadoHedge(', '     function setTxt(') + '\n actualizarFilasSimuladas();', contexto);
    assert.equal(simulador.listar('korona').length, 1);
    const boton = hedge.hijos[0];
    assert.match(boton.title, /Resultado mínimo/);
    boton.onclick();
    if (esperado === null) {
      assert.match(mensajes.at(-1), /No hay liquidez suficiente/);
      assert.equal(simulador.listar('korona').length, 1);
    } else {
      assert.deepEqual(simulador.posicion('korona', 'h'), { gana: esperado, pierde: esperado });
      assert.equal(simulador.listar('korona')[1].pendiente, 0);
      assert.equal(hedge.hijos[0].textContent, esperado > 0 ? '+5.00' : '-2.50');
      assert.equal(hedge.hijos[0].onclick, undefined);
      vm.runInContext('actualizarFilasSimuladas()', contexto);
      assert.match(hedge.hijos[0].title, /Resultado del cierre simulado/);
      boton.onclick();
      assert.equal(simulador.listar('korona').length, 2);
    }
  }
});

test('los pendientes se completan por orden de llegada, sin reutilizar un libro idéntico ni cruzar selecciones', () => {
  const sim = crearSimuladorEscalera();
  const snapshot = cantidad => new Map([['for:6', cantidad], ['against:6', 10]]);
  sim.actualizarLiquidez('korona', 'h', snapshot(0));
  sim.colocar({ ...base, disponible: 0 });
  sim.colocar({ ...base, disponible: 0 });
  sim.colocar({ ...base, lado: 'a', disponible: 0 });
  assert.equal(sim.actualizarLiquidez('otro', 'h', snapshot(10)).ejecutado, 0);
  assert.equal(sim.actualizarLiquidez('korona', 'h', snapshot(5)).ejecutado, 5);
  assert.deepEqual(sim.listar('korona').map(o => [o.ejecutado, o.pendiente]), [[4, 0], [1, 3], [0, 4]]);
  assert.equal(sim.actualizarLiquidez('korona', 'h', snapshot(5)).ejecutado, 0);
  assert.equal(sim.actualizarLiquidez('korona', 'h', snapshot(6)).ejecutado, 1);
  assert.equal(sim.cancelar('korona', { lado: 'h', cuota: 6 }), 1);
  assert.equal(sim.actualizarLiquidez('korona', 'h', snapshot(50)).ejecutado, 0);
  assert.deepEqual(sim.posicion('korona', 'h'), { gana: 30, pierde: -6 });
});

test('listarTodas, hidratar y limpiar reinician la simulación por partido sin tocar otros mercados', () => {
  const sim = crearSimuladorEscalera();
  assert.equal(sim.hidratar([
    { eventId: 'e1', lado: 'h', tipo: 'for', cuota: 2.5, ejecutado: 10, pendiente: 0 },
    { eventId: 'e2', lado: 'a', tipo: 'against', cuota: 3.0, ejecutado: 5, pendiente: 2 }
  ]), 2);
  assert.equal(sim.listarTodas().length, 2);
  assert.equal(sim.limpiar('e1'), 1);
  assert.equal(sim.listar('e1').length, 0);
  assert.equal(sim.listar('e2').length, 1);
});

test('calcularHedge en freebet (+55 / 0) nunca genera resultados negativos en cuotas altas', () => {
  for (const [cuota, esperadoMin] of [[200, 0.27], [800, 0.06], [950, 0.05], [1000, 0.05]]) {
    const h = calcularHedge({ gana: 55, pierde: 0 }, cuota);
    assert.ok(h, `Se esperaba hedge válido en cuota ${cuota}`);
    assert.equal(h.tipo, 'against');
    const minimo = Math.round(Math.min(h.gana, h.pierde) * 100) / 100;
    assert.equal(minimo, esperadoMin);
    assert.ok(minimo > 0);
  }
  assert.equal(calcularHedge({ gana: 4, pierde: 0 }, 1000), null);
});