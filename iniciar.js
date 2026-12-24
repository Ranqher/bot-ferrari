'use strict';

// Arranque automático: abre el túnel de Cloudflare, guarda su URL en .env y lanza el bot.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const DIR = __dirname;
const ENV = path.join(DIR, '.env');
if (fs.existsSync(ENV)) process.loadEnvFile(ENV);

const PORT = Number(process.env.PORT) || 3000;
const RAW_USE_CLOUDFLARED = String(process.env.USE_CLOUDFLARED || '').trim().toLowerCase();
const ES_PRODUCCION = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
const DESACTIVAR_TUNEL = ['0', 'false', 'no'].includes(RAW_USE_CLOUDFLARED) ||
  (ES_PRODUCCION && !['1', 'true', 'si', 'sí'].includes(RAW_USE_CLOUDFLARED));

const CLOUDFLARED = fs.existsSync('C:\\Program Files (x86)\\cloudflared\\cloudflared.exe')
  ? 'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe' : 'cloudflared';
const CLAVES_URL = ['MINIAPP_URL', 'MINIAPP_PUBLIC_URL'];

function guardarUrl(url) {
  let texto = fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '';
  const eol = texto.includes('\r\n') ? '\r\n' : '\n';
  for (const clave of CLAVES_URL) {
    const re = new RegExp(`^${clave}=.*$`, 'm');
    if (re.test(texto)) texto = texto.replace(re, `${clave}=${url}`);
    else if (clave === 'MINIAPP_URL') texto += `${texto && !texto.endsWith('\n') ? eol : ''}${clave}=${url}${eol}`;
  }
  fs.writeFileSync(ENV, texto);
}

let salir = false;
let actual = null;

function matar(proc) { try { proc?.kill(); } catch { /* ya cerrado */ } }

// Un ciclo: túnel -> URL en .env -> bot. Resuelve cuando cualquiera de los dos se cae.
function ciclo() {
  return new Promise(resolve => {
    const tunel = spawn(CLOUDFLARED, ['tunnel', '--url', `http://localhost:${PORT}`], { cwd: DIR, windowsHide: true });
    let bot = null;
    let url = null;
    let terminado = false;
    actual = { tunel, get bot() { return bot; } };

    const fin = motivo => {
      if (terminado) return;
      terminado = true;
      clearTimeout(limite);
      console.error(`⚠️ ${motivo}`);
      matar(tunel); matar(bot);
      resolve();
    };
    const limite = setTimeout(() => fin('No se obtuvo la URL del túnel en 60 s.'), 60000);

    const alLeer = chunk => {
      if (url) return;
      const m = String(chunk).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (!m) return;
      url = m[0];
      clearTimeout(limite);
      guardarUrl(url);
      console.log(`🌐 Túnel listo: ${url}\n✅ URL guardada en .env\n🚀 Iniciando bot...\n`);
      bot = spawn(process.execPath, ['bot.js'], { cwd: DIR, stdio: 'inherit' });
      bot.on('exit', codigo => fin(`El bot se detuvo (código ${codigo}).`));
    };
    tunel.stdout.on('data', alLeer);
    tunel.stderr.on('data', alLeer);
    tunel.on('error', err => fin(`No se pudo ejecutar cloudflared: ${err.message}`));
    tunel.on('exit', codigo => fin(`El túnel se cerró (código ${codigo}).`));
  });
}

function cerrar() {
  salir = true;
  matar(actual?.tunel); matar(actual?.bot);
  process.exit(0);
}
process.on('SIGINT', cerrar);
process.on('SIGTERM', cerrar);

function cicloSinTunel() {
  return new Promise(resolve => {
    const bot = spawn(process.execPath, ['bot.js'], { cwd: DIR, stdio: 'inherit' });
    actual = { tunel: null, bot };
    bot.on('error', err => {
      console.error(`⚠️ No se pudo ejecutar bot.js: ${err.message}`);
      resolve();
    });
    bot.on('exit', codigo => {
      console.error(`⚠️ El bot se detuvo (código ${codigo}).`);
      resolve();
    });
  });
}

(async () => {
  if (DESACTIVAR_TUNEL) {
    console.log('ℹ️ Túnel cloudflared desactivado. Iniciando bot directamente...');
    await cicloSinTunel();
    return;
  }
  while (!salir) {
    console.log('⏳ Abriendo túnel de Cloudflare...');
    await ciclo();
    if (salir) break;
    console.log('🔄 Reiniciando todo en 10 s...\n');
    await new Promise(r => setTimeout(r, 10000));
  }
})();