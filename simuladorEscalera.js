'use strict';

function crearSimuladorEscalera() {
  const ordenes = [];
  const centavos = n => Math.round(n * 100);
  const liquidezPorSeleccion = new Map();
  const cierres = new Map();

  function actualizarLiquidez(eventId, lado, visible) {
    const clave = JSON.stringify([eventId, lado]);
    const anterior = liquidezPorSeleccion.get(clave);
    const restante = new Map();
    const normalizada = new Map();
    for (const [precio, valor] of visible) {
      const actual = Number.isFinite(valor) && valor > 0 ? valor : 0;
      normalizada.set(precio, actual);
      const previo = anterior?.visible.get(precio) || 0;
      const libre = anterior?.restante.get(precio) || 0;
      // Un libro idéntico no repone la liquidez virtual que ya consumimos.
      restante.set(precio, Math.max(0, Math.min(actual, libre + actual - previo)));
    }
    liquidezPorSeleccion.set(clave, { visible: normalizada, restante });
    let ejecutado = 0;
    for (const orden of ordenes) {
      if (orden.eventId !== eventId || orden.lado !== lado || orden.pendiente <= 0) continue;
      const precio = `${orden.tipo}:${orden.cuota}`;
      const disponible = restante.get(precio) || 0;
      const tomado = Math.min(centavos(orden.pendiente), Math.floor(disponible * 100 + 1e-8));
      if (tomado <= 0) continue;
      orden.ejecutado = (centavos(orden.ejecutado) + tomado) / 100;
      orden.pendiente = (centavos(orden.pendiente) - tomado) / 100;
      restante.set(precio, Math.max(0, disponible - tomado / 100));
      ejecutado += tomado;
    }
    return { restante, ejecutado: ejecutado / 100 };
  }

  function colocar({ eventId, lado, tipo, cuota, monto, disponible, ejecucionCompleta = false }) {
    if (!eventId || !['h', 'd', 'a'].includes(lado) || !['for', 'against'].includes(tipo) ||
        !Number.isFinite(cuota) || cuota <= 1 || !Number.isFinite(monto) || monto < 0.01) {
      throw new Error('Selecciona un mercado y un importe válido.');
    }
    const total = centavos(monto);
    if (!Number.isSafeInteger(total)) throw new Error('Importe simulado demasiado grande.');
    const ejecutado = Math.min(total, Number.isFinite(disponible) ? Math.max(0, Math.floor(disponible * 100 + 1e-8)) : 0);
    if (ejecucionCompleta && ejecutado < total) throw new Error('No hay liquidez suficiente en esa cuota para cerrar.');
    const orden = { id: ordenes.length + 1, eventId, lado, tipo, cuota, ejecutado: ejecutado / 100, pendiente: (total - ejecutado) / 100 };
    ordenes.push(orden);
    return { ...orden };
  }

  function cancelar(eventId, { lado, cuota, id } = {}) {
    let cantidad = 0;
    for (const orden of ordenes) {
      if (orden.eventId !== eventId || orden.pendiente <= 0) continue;
      if ((lado != null && orden.lado !== lado) || (cuota != null && orden.cuota !== cuota) || (id != null && orden.id !== id)) continue;
      orden.pendiente = 0;
      cantidad++;
    }
    return cantidad;
  }

  function listar(eventId) {
    return ordenes.filter(o => o.eventId === eventId && (o.ejecutado > 0 || o.pendiente > 0)).map(o => ({ ...o }));
  }

  function listarTodas() {
    return ordenes.filter(o => o.ejecutado > 0 || o.pendiente > 0).map(o => ({ ...o }));
  }

  function limpiar(eventId) {
    let quitadas = 0;
    for (let i = ordenes.length - 1; i >= 0; i--) {
      if (ordenes[i].eventId === eventId) {
        ordenes.splice(i, 1);
        quitadas++;
      }
    }
    for (const k of [...liquidezPorSeleccion.keys()]) {
      try { if (JSON.parse(k)[0] === eventId) liquidezPorSeleccion.delete(k); } catch {}
    }
    for (const k of [...cierres.keys()]) {
      try { if (JSON.parse(k)[0] === eventId) cierres.delete(k); } catch {}
    }
    return quitadas;
  }

  function hidratar(lista) {
    if (!Array.isArray(lista)) return 0;
    let cargadas = 0;
    for (const item of lista) {
      if (!item?.eventId || !['h', 'd', 'a'].includes(item.lado) || !['for', 'against'].includes(item.tipo)) continue;
      const cuota = Number(item.cuota);
      const ejecutado = Number(item.ejecutado) || 0;
      const pendiente = Number(item.pendiente) || 0;
      if (!Number.isFinite(cuota) || cuota <= 1 || (ejecutado <= 0 && pendiente <= 0)) continue;
      ordenes.push({ id: ordenes.length + 1, eventId: String(item.eventId), lado: item.lado, tipo: item.tipo, cuota, ejecutado, pendiente });
      cargadas++;
    }
    return cargadas;
  }

  function posicion(eventId, lado) {
    let gana = 0, pierde = 0;
    for (const orden of ordenes) {
      if (orden.eventId !== eventId || orden.lado !== lado || orden.ejecutado <= 0) continue;
      const signo = orden.tipo === 'for' ? 1 : -1;
      gana += signo * orden.ejecutado * (orden.cuota - 1);
      pierde -= signo * orden.ejecutado;
    }
    return { gana, pierde };
  }

  function guardarCierre(eventId, lado, cuota, resultado) {
    cierres.set(JSON.stringify([eventId, lado, cuota]), { resultado, posicion: posicion(eventId, lado) });
  }

  function resultados1X2(eventId, cobertura = null) {
    const resultados = { h: 0, d: 0, a: 0 };
    let hayPosicion = false;
    for (const orden of ordenes) {
      if (orden.eventId !== eventId || orden.ejecutado <= 0) continue;
      hayPosicion = true;
      sumar(orden.lado, orden.tipo, orden.cuota, orden.ejecutado);
    }
    if (cobertura && hayPosicion) sumar(cobertura.lado, cobertura.tipo, cobertura.cuota, cobertura.monto);
    return hayPosicion ? resultados : null;

    function sumar(lado, tipo, cuota, monto) {
      const signo = tipo === 'for' ? 1 : -1;
      for (const resultado of Object.keys(resultados)) {
        resultados[resultado] += (resultado === lado ? cuota - 1 : -1) * monto * signo;
      }
    }
  }

  function leerCierre(eventId, lado, cuota) {
    return cierres.get(JSON.stringify([eventId, lado, cuota]));
  }

  return { colocar, cancelar, listar, listarTodas, limpiar, hidratar, posicion, actualizarLiquidez, guardarCierre, leerCierre, resultados1X2 };
}

function calcularHedge({ gana, pierde }, cuota) {
  if (![gana, pierde, cuota].every(Number.isFinite) || cuota <= 1) return null;
  const diferencia = gana - pierde;
  if (Math.abs(diferencia) < 1e-9) return null;
  const tipo = diferencia > 0 ? 'against' : 'for';
  const signo = tipo === 'for' ? 1 : -1;
  const exacto = Math.abs(diferencia) / cuota;
  const abajo = Math.floor(exacto * 100 + 1e-9) / 100;
  const arriba = Math.ceil(exacto * 100 - 1e-9) / 100;
  const minActual = Math.min(gana, pierde);

  let mejor = null;
  for (const monto of abajo === arriba ? [abajo] : [abajo, arriba]) {
    if (monto < 0.01) continue;
    const g = gana + signo * monto * (cuota - 1);
    const p = pierde - signo * monto;
    const minNuevo = Math.min(g, p);
    if (minNuevo <= minActual + 1e-9) continue;
    const desbalance = Math.abs(g - p);
    if (!mejor || minNuevo > mejor.minNuevo + 1e-9 ||
        (Math.abs(minNuevo - mejor.minNuevo) <= 1e-9 && desbalance < mejor.desbalance)) {
      mejor = { tipo, monto, gana: g, pierde: p, minNuevo, desbalance };
    }
  }
  return mejor ? { tipo: mejor.tipo, monto: mejor.monto, gana: mejor.gana, pierde: mejor.pierde } : null;
}

if (typeof module !== 'undefined') module.exports = { crearSimuladorEscalera, calcularHedge };