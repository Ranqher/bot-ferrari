'use strict';

const fs = require('fs');
const path = require('path');

// Configuración de alertas editable desde Telegram (/modo, /umbral y botones de ⚙️ Alertas).
const MODOS = ['dinamico', 'estricto'];
const UMBRALES_RAPIDOS = [0, 25, 50, 75];
const CONFIG_POR_DEFECTO = Object.freeze({ modo: 'dinamico', umbral: 0 });

function normalizarConfig(crudo) {
  const modo = MODOS.includes(crudo?.modo) ? crudo.modo : CONFIG_POR_DEFECTO.modo;
  const umbralNum = Number(crudo?.umbral);
  const umbral = Number.isInteger(umbralNum) && umbralNum >= 0 && umbralNum <= 100
    ? umbralNum : CONFIG_POR_DEFECTO.umbral;
  return { modo, umbral };
}

function crearConfigAlertas({ archivo } = {}) {
  let cache = null;

  function leer() {
    if (!cache) {
      let crudo = null;
      try { crudo = archivo ? JSON.parse(fs.readFileSync(archivo, 'utf8')) : null; } catch { /* usa valores por defecto */ }
      cache = normalizarConfig(crudo);
    }
    return { ...cache };
  }

  function guardar(parcial) {
    cache = normalizarConfig({ ...leer(), ...parcial });
    if (archivo) {
      try {
        fs.mkdirSync(path.dirname(archivo), { recursive: true });
        fs.writeFileSync(archivo, JSON.stringify(cache, null, 2));
      } catch { /* sigue en memoria */ }
    }
    return { ...cache };
  }

  return { leer, guardar };
}

function textoConfigAlertas(cfg) {
  const dinamico = cfg.modo === 'dinamico';
  return '⚙️ <b>Modo de alertas</b>\n\n' +
    `Modo: <b>${dinamico ? '🧪 Dinámico' : '🎯 Estricto'}</b>\n` +
    (dinamico
      ? '• Alerta 100% al instante + avances (📡 RADAR) cada 2 min.\n'
      : '• Solo alertas 100% (cuota + stats), una vez por escenario.\n') +
    '• Aviso de 🟥 roja del Ferrari en ambos modos.\n' +
    `Umbral de stats para RADAR: <b>${cfg.umbral}%</b>`;
}

function construirTecladoConfig(cfg) {
  const marca = activo => (activo ? '🟢' : '⚪');
  const umbrales = UMBRALES_RAPIDOS.map(valor => ({
    text: `${marca(cfg.umbral === valor)} ${valor}%`,
    callback_data: `CFG_UMB_${valor}`
  }));
  if (!UMBRALES_RAPIDOS.includes(cfg.umbral)) {
    umbrales.push({ text: `🟢 ${cfg.umbral}%`, callback_data: `CFG_UMB_${cfg.umbral}` });
  }
  return {
    inline_keyboard: [
      [
        { text: `${marca(cfg.modo === 'dinamico')} 🧪 Dinámico (cada 2m)`, callback_data: 'CFG_MODO_dinamico' },
        { text: `${marca(cfg.modo === 'estricto')} 🎯 Estricto (solo 100%)`, callback_data: 'CFG_MODO_estricto' }
      ],
      umbrales
    ]
  };
}

module.exports = {
  MODOS, UMBRALES_RAPIDOS, CONFIG_POR_DEFECTO, normalizarConfig,
  crearConfigAlertas, textoConfigAlertas, construirTecladoConfig
};
