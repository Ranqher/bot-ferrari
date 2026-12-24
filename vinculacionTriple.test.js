const assert = require('node:assert/strict');
const test = require('node:test');
const { crearCoordinadorVinculacionTriple, buscarCandidatosExternos } = require('./vinculacionTriple');

function crearEntornoTriple({ ferraris = {}, magic = [], poly = [], vinculos = {} } = {}) {
  let ferrarisDb = structuredClone(ferraris);
  let vinculosDb = {
    matches: {},
    estados: {},
    team_aliases: {},
    triples: {},
    estados_triple: {},
    ...structuredClone(vinculos)
  };
  const mensajes = [];
  const editados = [];
  const sembrados = [];
  let tokensSuscritos = [];

  const wsPolymarket = {
    sembrarPrecios: (tokens, precios) => sembrados.push({ tokens, precios }),
    sincronizarTokens: lista => { tokensSuscritos = [...lista]; }
  };

  const bot = {
    sendMessage: async (chatId, texto, opciones) => {
      mensajes.push({ chatId, texto, opciones });
      return { message_id: mensajes.length };
    },
    editMessageText: async (texto, opciones) => {
      editados.push({ texto, opciones });
    },
    answerCallbackQuery: async () => {}
  };

  const coordinador = crearCoordinadorVinculacionTriple({
    cargarFerraris: () => structuredClone(ferrarisDb),
    guardarFerraris: d => { ferrarisDb = structuredClone(d); },
    cargarVinculos: () => structuredClone(vinculosDb),
    guardarVinculos: d => { vinculosDb = structuredClone(d); },
    obtenerEventosMagic: async () => magic,
    obtenerEventosPolymarket: async () => poly,
    wsPolymarket,
    bot,
    chatAutorizado: 42
  });

  return {
    coordinador,
    mensajes,
    editados,
    sembrados,
    tokensSuscritos: () => tokensSuscritos,
    ferraris: () => ferrarisDb,
    vinculos: () => vinculosDb
  };
}

test('vincula automáticamente Polymarket + MagicMarkets por fixtureId y suscribe tokens WS', async () => {
  const fecha = '2026-12-09T19:00:00Z';
  const env = crearEntornoTriple({
    ferraris: {
      1001: {
        fixtureId: 1001,
        partido: 'Arsenal vs Chelsea',
        fecha,
        lado: 'LOCAL',
        nivel: 'NIVEL_1',
        leagueId: 39,
        homeTeamId: 42,
        awayTeamId: 49
      }
    },
    magic: [
      { event_id: 'mm-1001', event_type: 'normal', home: 'Arsenal FC', away: 'Chelsea FC', start_time: fecha, competition_name: 'English Premier League' }
    ],
    poly: [
      {
        event_id: 'poly-1001',
        slug: 'epl-ars-che',
        event_type: 'normal',
        home: 'Arsenal',
        away: 'Chelsea',
        start_time: fecha,
        competition_slug: 'premier-league',
        tag_slugs: ['premier-league'],
        tokens: { h: 'th', d: 'td', a: 'ta' },
        preciosIniciales: { h: { bestBid: 0.49, bestAsk: 0.5 }, d: { bestBid: 0.25, bestAsk: 0.26 }, a: { bestBid: 0.24, bestAsk: 0.25 } }
      }
    ]
  });

  await env.coordinador.sincronizarTodos();
  const f = env.ferraris()['1001'];
  assert.equal(f.magicEventId, 'mm-1001');
  assert.equal(f.polymarket.eventId, 'poly-1001');
  assert.deepEqual(env.tokensSuscritos(), ['th', 'td', 'ta']);
  assert.equal(env.sembrados.length, 1);
  assert.equal(env.mensajes.length, 0);
  assert.equal(env.vinculos().triples['1001'].magicEventId, 'mm-1001');
  assert.equal(env.vinculos().triples['1001'].polymarketEventId, 'poly-1001');
});

test('desambiguación manual por Telegram aprende alias por team.id sin colisionar entre equipos', async () => {
  const fecha = '2026-12-09T20:00:00Z';
  const env = crearEntornoTriple({
    ferraris: {
      2002: {
        fixtureId: 2002,
        partido: 'Internazionale vs Juventus',
        fecha,
        lado: 'LOCAL',
        nivel: 'NIVEL_1',
        leagueId: 135,
        homeTeamId: 505,
        awayTeamId: 496
      }
    },
    magic: [
      { event_id: 'mm-2002', event_type: 'normal', home: 'Internazionale', away: 'Juventus', start_time: fecha, competition_name: 'Serie A' }
    ],
    poly: [
      {
        event_id: 'poly-milan',
        slug: 'sa-acm-juv',
        event_type: 'normal',
        home: 'AC Milan',
        away: 'Juventus',
        start_time: fecha,
        competition_slug: 'serie-a',
        tag_slugs: ['serie-a'],
        tokens: { h: 'mh', d: 'md', a: 'ma' }
      },
      {
        event_id: 'poly-inter',
        slug: 'sa-int-juv',
        event_type: 'normal',
        home: 'Inter',
        away: 'Juve Torino',
        start_time: fecha,
        competition_slug: 'serie-a',
        tag_slugs: ['serie-a'],
        tokens: { h: 'ih', d: 'id', a: 'ia' }
      }
    ]
  });

  await env.coordinador.sincronizarTodos();
  assert.equal(env.mensajes.length, 1);

  // No debe duplicar mensajes en una segunda llamada
  await env.coordinador.sincronizarTodos();
  assert.equal(env.mensajes.length, 1);

  const teclado = env.mensajes[0].opciones.reply_markup.inline_keyboard;
  const botonInter = teclado.flat().find(b => b.callback_data === 'poly_select:2002:poly-inter');
  assert.ok(botonInter);

  await env.coordinador.manejarCallbackTriple({
    id: 'cb-poly',
    data: botonInter.callback_data,
    message: { chat: { id: 42 }, message_id: 10 }
  });

  assert.equal(env.ferraris()['2002'].polymarket.eventId, 'poly-inter');
  assert.deepEqual(env.tokensSuscritos(), ['ih', 'id', 'ia']);
  assert.match(env.editados[0].texto, /✅ Vinculado Polymarket: Inter vs Juve Torino \(Fixture ID: 2002\)/);

  // Regla anti-colisión: el alias "inter" quedó solo en 505, no afecta a Inter Miami (9568)
  const teamAliases = env.vinculos().team_aliases;
  assert.ok(teamAliases['505'].includes('inter'));
  assert.equal(teamAliases['9568'], undefined);

  const candsMiami = buscarCandidatosExternos(
    { fixtureId: 3003, partido: 'Inter Miami vs Orlando', fecha, homeTeamId: 9568, awayTeamId: 9569 },
    [{ event_id: 'ev-miami', home: 'Inter', away: 'Orlando', start_time: fecha }],
    teamAliases
  );
  assert.ok(candsMiami[0].homeScore < 100);
});

test('descarta eventos invertidos (visitante vs local) y desuscribe al finalizar', async () => {
  const fecha = '2026-12-09T21:00:00Z';
  const invertido = buscarCandidatosExternos(
    { fixtureId: 4004, partido: 'Arsenal vs Chelsea', fecha },
    [{ event_id: 'ev-inv', home: 'Chelsea', away: 'Arsenal', start_time: fecha }]
  );
  assert.deepEqual(invertido, []);

  const env = crearEntornoTriple({
    ferraris: {
      1: {
        fixtureId: 1,
        partido: 'Arsenal vs Chelsea',
        fecha,
        finalizado: true,
        polymarket: { eventId: 'p1', tokens: { h: 'h1', d: 'd1', a: 'a1' } }
      }
    }
  });
  env.coordinador.sincronizarSuscripciones();
  assert.deepEqual(env.tokensSuscritos(), []);
});
