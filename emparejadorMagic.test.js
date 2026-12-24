const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { distance: distanciaLevenshtein } = require('fastest-levenshtein');
const { crearVinculoManual } = require('./vinculoMercados');

const fuente = fs.readFileSync(path.join(__dirname, 'bot.js'), 'utf8');
const bloque = fuente.slice(
  fuente.indexOf("const ARCHIVO_VINCULOS_MAGIC ="),
  fuente.indexOf('const app = express();')
);

function crearEntorno({ ferrarisIniciales = {} } = {}) {
  let vinculosMem = { matches: {}, estados: {}, team_aliases: {} };
  let ferrarisMem = structuredClone(ferrarisIniciales);
  const mensajes = [];
  const editados = [];
  const respuestasCallback = [];
  const archivos = new Map();

  const contexto = vm.createContext({
    Buffer,
    Date,
    Math,
    Object,
    Array,
    Number,
    String,
    Boolean,
    JSON,
    distanciaLevenshtein,
    crearVinculoManual,
    MI_CHAT_ID: 42,
    fs: {
      existsSync: ruta => archivos.has(ruta),
      readFileSync: ruta => archivos.get(ruta),
      writeFileSync: (ruta, contenido) => archivos.set(ruta, contenido)
    },
    cargarFerraris: () => structuredClone(ferrarisMem),
    guardarFerraris: datos => { ferrarisMem = structuredClone(datos); },
    bot: {
      sendMessage: async (chatId, texto, opciones) => {
        mensajes.push({ chatId, texto, opciones });
        return { message_id: mensajes.length };
      },
      editMessageText: async (texto, opciones) => {
        editados.push({ texto, opciones });
      },
      answerCallbackQuery: async (id, opts) => {
        respuestasCallback.push({ id, opts });
      }
    }
  });

  vm.runInContext(bloque, contexto);
  // Inicializar archivo en memoria para inspeccionar persistencia directa
  contexto.guardarVinculosMagic(vinculosMem);

  return {
    ctx: contexto,
    mensajes,
    editados,
    respuestasCallback,
    leerVinculos: () => contexto.cargarVinculosMagic(),
    leerFerraris: () => ferrarisMem
  };
}

function afFixture({ id, fecha, leagueId = 39, leagueName = 'Premier League', homeId = 1, homeName, awayId = 2, awayName }) {
  return {
    fixture: { id, date: fecha },
    league: { id: leagueId, name: leagueName },
    teams: {
      home: { id: homeId, name: homeName },
      away: { id: awayId, name: awayName }
    }
  };
}

test('normalizeTeamName convierte a minúsculas, quita acentos y palabras genéricas', () => {
  const { ctx } = crearEntorno();
  assert.equal(ctx.normalizeTeamName('FC Barcelona'), 'barcelona');
  assert.equal(ctx.normalizeTeamName('Atlético de Madrid CF'), 'de madrid');
  assert.equal(ctx.normalizeTeamName('CD Los Millonarios'), 'los millonarios');
  assert.equal(ctx.normalizeTeamName('Sporting Club de Portugal'), 'de portugal');
  assert.equal(ctx.normalizeTeamName('Real Deportivo Coruña SC'), 'coruna');
});

test('findCandidateFixtures filtra por hora UTC (±15 min), liga si está en LEAGUE_MAP y ordena por similitud', () => {
  const { ctx } = crearEntorno();
  const base = '2026-12-04T19:00:00Z';
  const mmEvent = {
    event_id: 'mm-1',
    home: 'Arsenal',
    away: 'Chelsea',
    start_time: base,
    competition_name: 'premier-league'
  };

  const dentro = afFixture({ id: 100, fecha: '2026-12-04T19:15:00Z', leagueId: 39, homeName: 'Arsenal FC', awayName: 'Chelsea FC' });
  const fueraHora = afFixture({ id: 101, fecha: '2026-12-04T19:16:00Z', leagueId: 39, homeName: 'Arsenal', awayName: 'Chelsea' });
  const otraLiga = afFixture({ id: 102, fecha: base, leagueId: 140, homeName: 'Arsenal', awayName: 'Chelsea' });
  const distintoNombre = afFixture({ id: 103, fecha: base, leagueId: 39, homeName: 'Everton', awayName: 'Fulham' });

  const cands = ctx.findCandidateFixtures(mmEvent, [fueraHora, otraLiga, distintoNombre, dentro]);
  // Conserva los que pasan hora + liga (dentro y distintoNombre), ordenados por score descendente
  assert.deepEqual([...cands.map(c => c.fixture.fixture.id)], [100, 103]);
  assert.equal(cands[0].score, 100);
  assert.ok(cands[1].score < 55);

  // Si la liga no existe en LEAGUE_MAP, continúa sin filtrar por liga pero exige score >= 55%
  const ligaDesconocida = { ...mmEvent, competition_name: 'Liga Inventada' };
  const candsSinLiga = ctx.findCandidateFixtures(ligaDesconocida, [fueraHora, otraLiga, distintoNombre, dentro]);
  assert.deepEqual([...candsSinLiga.map(c => c.fixture.fixture.id)], [102, 100]);
});

test('vincularEventoMagic Caso A guarda automáticamente cuando hay coincidencia única y segura', async () => {
  const fecha = '2026-12-04T20:00:00Z';
  const { ctx, mensajes, leerVinculos, leerFerraris } = crearEntorno({
    ferrarisIniciales: {
      777: { fixtureId: 777, partido: 'Arsenal vs Chelsea', fecha, lado: 'LOCAL', nivel: 'NIVEL_1' }
    }
  });

  const mmEvent = {
    event_id: '2026-12-04,39,1',
    event_type: 'normal',
    home: 'Arsenal',
    away: 'Chelsea',
    start_time: fecha,
    competition_name: 'Premier League'
  };
  const af = [
    afFixture({ id: 777, fecha, leagueId: 39, homeId: 42, homeName: 'Arsenal FC', awayId: 49, awayName: 'Chelsea' }),
    afFixture({ id: 778, fecha, leagueId: 39, homeId: 50, homeName: 'Aston Villa', awayId: 51, awayName: 'Fulham' })
  ];

  const res = await ctx.vincularEventoMagic(mmEvent, af);
  assert.equal(res.estado, 'matched');
  assert.equal(res.automatico, true);
  assert.equal(mensajes.length, 0);
  assert.equal(leerVinculos().matches[mmEvent.event_id].apiFootballFixtureId, 777);
  assert.equal(leerFerraris()['777'].magicEventId, mmEvent.event_id);
});

test('vincularEventoMagic Caso B marca pending_manual_match, limita a 5 botones, evita duplicados y aprende alias por team.id', async () => {
  const fecha = '2026-12-04T21:00:00Z';
  const env = crearEntorno({
    ferrarisIniciales: {
      202: { fixtureId: 202, partido: 'Inter Milan vs Juventus', fecha, lado: 'LOCAL', nivel: 'NIVEL_1' }
    }
  });

  const mmEvent = {
    event_id: 'mm-inter-milan',
    event_type: 'normal',
    home: 'Inter',
    away: 'Juve Torino',
    start_time: fecha,
    competition_name: 'serie-a'
  };
  const candidatos = [
    afFixture({ id: 201, fecha, leagueId: 135, leagueName: 'Serie A', homeId: 489, homeName: 'AC Milan', awayId: 496, awayName: 'Juventus' }),
    afFixture({ id: 202, fecha, leagueId: 135, leagueName: 'Serie A', homeId: 505, homeName: 'Internazionale', awayId: 496, awayName: 'Juventus' }),
    afFixture({ id: 203, fecha, leagueId: 135, leagueName: 'Serie A', homeId: 487, homeName: 'Lazio', awayId: 497, awayName: 'Roma' }),
    afFixture({ id: 204, fecha, leagueId: 135, leagueName: 'Serie A', homeId: 492, homeName: 'Napoli', awayId: 499, awayName: 'Atalanta' }),
    afFixture({ id: 205, fecha, leagueId: 135, leagueName: 'Serie A', homeId: 500, homeName: 'Bologna', awayId: 502, awayName: 'Fiorentina' }),
    afFixture({ id: 206, fecha, leagueId: 135, leagueName: 'Serie A', homeId: 503, homeName: 'Torino', awayId: 504, awayName: 'Verona' })
  ];

  const r1 = await env.ctx.vincularEventoMagic(mmEvent, candidatos);
  assert.equal(r1.estado, 'pending_manual_match');
  assert.equal(env.mensajes.length, 1);

  // Segunda llamada no debe enviar otro mensaje mientras esté pending_manual_match
  const r2 = await env.ctx.vincularEventoMagic(mmEvent, candidatos);
  assert.equal(r2.estado, 'pending_manual_match');
  assert.equal(env.mensajes.length, 1);

  const teclado = env.mensajes[0].opciones.reply_markup.inline_keyboard;
  // Máximo 5 candidatos + 1 botón de ignorar
  assert.equal(teclado.length, 6);
  assert.match(teclado[0][0].text, /^Serie A \| .* \| 2026-12-04 21:00 UTC$/);
  const boton202 = teclado.flat().find(b => b.callback_data === 'match_select:mm-inter-milan:202');
  assert.ok(boton202);
  assert.equal(teclado.at(-1)[0].callback_data, 'match_ignore:mm-inter-milan');

  // Usuario elige el partido 202 (Internazionale vs Juventus)
  await env.ctx.manejarCallbackEmparejamiento({
    id: 'cb-1',
    data: boton202.callback_data,
    message: { chat: { id: 42 }, message_id: 99 }
  });

  const vinculos = env.leerVinculos();
  assert.deepEqual(vinculos.matches['mm-inter-milan'].apiFootballFixtureId, 202);
  assert.equal(vinculos.estados['mm-inter-milan'], undefined);
  assert.match(env.editados[0].texto, /✅ Vinculado: Internazionale vs Juventus \(ID: 202\)/);
  assert.equal(env.leerFerraris()['202'].magicEventId, 'mm-inter-milan');

  // Regla anti-colisión: el alias "inter" se guarda solo bajo team.id 505, no bajo 9568 (Inter Miami)
  assert.deepEqual(vinculos.team_aliases['505'], ['inter']);
  assert.equal(vinculos.team_aliases['9568'], undefined);

  // Evaluar otro partido de Inter Miami (9568) con "Inter" no debe usar el alias de 505
  const interMiami = afFixture({ id: 300, fecha, leagueId: 253, homeId: 9568, homeName: 'Inter Miami', awayId: 9569, awayName: 'Orlando' });
  const interMilan = afFixture({ id: 301, fecha, leagueId: 135, homeId: 505, homeName: 'Internazionale', awayId: 496, awayName: 'Juventus' });
  const evalMiami = env.ctx.findCandidateFixtures(
    { event_id: 'otro', home: 'Inter', away: 'Orlando', start_time: fecha },
    [interMiami],
    vinculos.team_aliases
  );
  const evalMilan = env.ctx.findCandidateFixtures(
    { event_id: 'otro2', home: 'Inter', away: 'Juventus', start_time: fecha },
    [interMilan],
    vinculos.team_aliases
  );
  assert.ok(evalMiami[0].homeScore < 100);
  assert.equal(evalMilan[0].homeScore, 100);
  assert.equal(evalMilan[0].score, 100);
});

test('match_ignore marca el evento como ignorado para no volver a preguntar', async () => {
  const fecha = '2026-12-04T22:00:00Z';
  const env = crearEntorno();
  const mmEvent = {
    event_id: 'mm-ignorar',
    event_type: 'normal',
    home: 'Aston Villa',
    away: 'Wolverhampton',
    start_time: fecha,
    competition_name: 'premier-league'
  };
  const af = [
    afFixture({ id: 401, fecha, leagueId: 39, homeName: 'Brighton', awayName: 'Brentford' })
  ];

  await env.ctx.vincularEventoMagic(mmEvent, af);
  assert.equal(env.mensajes.length, 1);

  await env.ctx.manejarCallbackEmparejamiento({
    id: 'cb-ign',
    data: 'match_ignore:mm-ignorar',
    message: { chat: { id: 42 }, message_id: 100 }
  });

  assert.equal(env.leerVinculos().estados['mm-ignorar'].estado, 'ignored');
  assert.match(env.editados[0].texto, /ignorado/i);

  const r = await env.ctx.vincularEventoMagic(mmEvent, af);
  assert.equal(r.estado, 'ignored');
  assert.equal(env.mensajes.length, 1);
});

test('desempate >85% vs <60% vincula automático, empate >=75% pide confirmación y callback_query enruta autorizado', async () => {
  const fecha = '2026-12-04T23:00:00Z';
  const env = crearEntorno();

  // Dos candidatos >= 75% => Caso B (duda)
  const ambiguo = await env.ctx.vincularEventoMagic(
    { event_id: 'mm-amb', home: 'Manchester United', away: 'Liverpool', start_time: fecha, competition_name: 'premier-league' },
    [
      afFixture({ id: 501, fecha, leagueId: 39, homeName: 'Manchester United', awayName: 'Liverpool' }),
      afFixture({ id: 502, fecha, leagueId: 39, homeName: 'Manchester City', awayName: 'Liverpool' })
    ]
  );
  assert.equal(ambiguo.estado, 'pending_manual_match');
  assert.equal(env.mensajes.length, 1);

  // Primero > 85% y segundo < 60% => Caso A (automático)
  const claro = await env.ctx.vincularEventoMagic(
    { event_id: 'mm-claro', home: 'Tottenham', away: 'Newcastle', start_time: fecha, competition_name: 'premier-league' },
    [
      afFixture({ id: 503, fecha, leagueId: 39, homeName: 'Tottenham', awayName: 'Newcastle' }),
      afFixture({ id: 504, fecha, leagueId: 39, homeName: 'Brighton', awayName: 'Brentford' })
    ]
  );
  assert.equal(claro.estado, 'matched');
  assert.equal(claro.automatico, true);
  assert.equal(env.mensajes.length, 1);

  // Verificar que bot.on('callback_query', ...) enruta match_select y rechaza otro chat
  const bloqueCb = fuente.slice(fuente.indexOf("bot.on('callback_query'"), fuente.indexOf("bot.onText(/^(\\/misferraris"));
  let handlerCb;
  const llamadas = [];
  const ctxCb = vm.createContext({
    MI_CHAT_ID: 42,
    bot: { on: (ev, fn) => { if (ev === 'callback_query') handlerCb = fn; } },
    manejarCallbackEmparejamiento: q => llamadas.push(q.data)
  });
  vm.runInContext(bloqueCb, ctxCb);
  await handlerCb({ data: 'match_select:mm-amb:501', message: { chat: { id: 999 }, message_id: 1 } });
  await handlerCb({ data: 'match_select:mm-amb:501', message: { chat: { id: 42 }, message_id: 1 } });
  await handlerCb({ data: 'match_ignore:mm-amb', message: { chat: { id: 42 }, message_id: 1 } });
  assert.deepEqual([...llamadas], ['match_select:mm-amb:501', 'match_ignore:mm-amb']);
});
