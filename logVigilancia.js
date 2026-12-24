const fs = require('fs');
const path = require('path');

// Bitácora de vigilancia: una línea JSON por evento en logs/vigilancia-AAAA-MM-DD.jsonl.
// Los eventos repetidos (misma clave y mismo contenido) se omiten para no llenar el archivo.
function crearLogVigilancia({ dir = path.join(process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : __dirname, 'logs'), ahora = () => new Date(), diasMax = 14 } = {}) {
  const ultimos = new Map();
  let diaLimpiado = null;

  function limpiarAntiguos(fecha) {
    const dia = fecha.toISOString().slice(0, 10);
    if (diaLimpiado === dia) return;
    diaLimpiado = dia;
    try {
      const limite = fecha.getTime() - diasMax * 86400000;
      for (const nombre of fs.readdirSync(dir)) {
        if (!/^vigilancia-.*\.jsonl$/.test(nombre)) continue;
        const archivo = path.join(dir, nombre);
        if (fs.statSync(archivo).mtimeMs < limite) fs.unlinkSync(archivo);
      }
    } catch { /* limpieza best-effort */ }
  }

  // tipo: INICIO_CICLO | SALTADO | CUOTA | DATOS | EVALUACION | DESCARTE | ALERTA | CIERRE | ERROR | INFO
  function registrar(tipo, datos = {}, { clave = null } = {}) {
    try {
      const fecha = ahora();
      const contenido = JSON.stringify(datos);
      if (clave) {
        if (ultimos.get(`${tipo}:${clave}`) === contenido) return false;
        ultimos.set(`${tipo}:${clave}`, contenido);
      }
      fs.mkdirSync(dir, { recursive: true });
      limpiarAntiguos(fecha);
      const archivo = path.join(dir, `vigilancia-${fecha.toISOString().slice(0, 10)}.jsonl`);
      fs.appendFileSync(archivo, JSON.stringify({ ts: fecha.toISOString(), tipo, ...datos }) + '\n');
      return true;
    } catch {
      return false; // el log nunca debe romper la vigilancia
    }
  }

  // Últimos n eventos (más antiguos primero). filtro: texto libre (tipo, partido, escenario...).
  function leerUltimos({ n = 15, filtro = '' } = {}) {
    const texto = String(filtro || '').trim().toLowerCase();
    const salida = [];
    try {
      const archivos = fs.readdirSync(dir).filter(x => /^vigilancia-.*\.jsonl$/.test(x)).sort().reverse();
      for (const nombre of archivos) {
        const lineas = fs.readFileSync(path.join(dir, nombre), 'utf8').split('\n').filter(Boolean);
        for (let i = lineas.length - 1; i >= 0 && salida.length < n; i--) {
          if (texto && !lineas[i].toLowerCase().includes(texto)) continue;
          try { salida.unshift(JSON.parse(lineas[i])); } catch { /* línea corrupta */ }
        }
        if (salida.length >= n) break;
      }
    } catch { /* sin logs todavía */ }
    return salida;
  }

  return { registrar, leerUltimos };
}

const esc = t => String(t ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

function formatearEvento(e, zona = 'America/Caracas') {
  const hora = new Date(e.ts).toLocaleTimeString('es-VE', { hour12: false, timeZone: zona });
  const partido = e.partido ? ` ${esc(e.partido)}` : '';
  let detalle;
  switch (e.tipo) {
    case 'DESCARTE': {
      const pctTxt = e.statsPct != null || e.cuotaPct != null
        ? ` · stats ${e.statsPct ?? '—'}% cuota ${e.cuotaPct ?? '—'}%`
        : '';
      detalle = `${esc(e.escenario)} descartada: ${esc(e.motivo)}${pctTxt} (min ${e.minuto}, ${esc(e.marcador)})`;
      break;
    }
    case 'ALERTA': {
      const sub = e.nivel && e.nivel !== 'ALERTA' ? ` (${esc(e.nivel)})` : '';
      const pct = e.statsPct != null ? ` · stats ${e.statsPct}%` : '';
      detalle = `🚨 ${esc(e.escenario)}${sub} enviada (min ${e.minuto}, ${esc(e.marcador)}, cuota ${e.cuota ?? '—'}${pct})`;
      break;
    }
    case 'RADAR':
      detalle = `📡 ${esc(e.escenario)} [${esc(e.nivel || 'RADAR')}] (min ${e.minuto}, ${esc(e.marcador)}, cuota ${e.cuota ?? '—'} · stats ${e.statsPct ?? '—'}%)`;
      break;
    case 'PELIGRO_ROJA':
      detalle = `🚨🟥 PELIGRO ROJA Ferrari (${e.rojas ?? 1}) en min ${e.minuto} ${esc(e.marcador)}`;
      break;
    case 'CUOTA': detalle = `${esc(e.fuente)} F:${e.ferrari ?? '—'} U:${e.underdog ?? '—'} ${e.enRango ? 'en rango' : 'fuera de rango'}`; break;
    case 'EVALUACION': {
      const s = e.stats || {};
      detalle = `min ${e.minuto} ${esc(e.marcador)} | puerta ${s.rematesPuertaFerrari ?? '—'} corners ${s.cornersFerrari ?? '—'} pos ${s.posesionFerrari ?? '—'} xG ${s.xgFerrari ?? '—'} rojas ${s.tarjetasRojasFerrari ?? '—'}`;
      break;
    }
    case 'INICIO_CICLO': detalle = `vigilando ${(e.partidos || []).map(esc).join(', ')}`; break;
    case 'SALTADO': detalle = `saltado: ${esc(e.motivo)}`; break;
    case 'POSICION_SIM': detalle = `💼 ${esc(e.estado)} ${esc(e.resumen || '')}`; break;
    default: detalle = esc(e.mensaje || e.motivo || '');
  }
  return `<code>${hora}</code> <b>${esc(e.tipo)}</b>${e.tipo === 'INFO' ? '' : partido} ${detalle}`;
}

module.exports = { crearLogVigilancia, formatearEvento };
