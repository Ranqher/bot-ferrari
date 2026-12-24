'use strict';

const { distance: distanciaLevenshtein } = require('fastest-levenshtein');
const { ferrariActivo } = require('./cierreFerraris');
const { resolverVinculoEscalera, crearVinculoManual } = require('./vinculoMercados');

const COOLDOWN_SIN_CANDIDATOS_MS = 60000;

const LEAGUE_MAP_TRIPLE = Object.freeze({
  'premier-league': 39,
  'english-premier-league': 39,
  'epl': 39,
  'efl-championship': 40,
  'championship': 40,
  'la-liga': 140,
  'laliga': 140,
  'spanish-la-liga': 140,
  'laliga2': 141,
  'la-liga-2': 141,
  'serie-a': 135,
  'italian-serie-a': 135,
  'serie-b': 136,
  'bundesliga': 78,
  'german-bundesliga': 78,
  '2-bundesliga': 79,
  'ligue-1': 61,
  'french-ligue-1': 61,
  'ligue-2': 62,
  'champions-league': 2,
  'uefa-champions-league': 2,
  'ucl': 2,
  'europa-league': 3,
  'uefa-europa-league': 3,
  'uel': 3,
  'conference-league': 848,
  'uefa-conference-league': 848,
  'uefa-europa-conference-league': 848,
  'eredivisie': 88,
  'dutch-eredivisie': 88,
  'primeira-liga': 94,
  'portuguese-primeira-liga': 94,
  'mls': 253,
  'major-league-soccer': 253,
  'liga-mx': 262,
  'brasileirao': 71,
  'serie-a-brazil': 71,
  'liga-profesional-argentina': 128,
  'super-lig': 203,
  'scottish-premiership': 179,
  'jupiler-pro-league': 144,
  'belgian-pro-league': 144
});

function normalizeTeamNameTriple(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(fc|cf|sc|ac|cd|afc|club|deportivo|real|atletico|united|city|sporting)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function similitud(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 100;
  const maxLen = Math.max(a.length, b.length);
  return ((maxLen - distanciaLevenshtein(a, b)) / maxLen) * 100;
}

function resolverLeagueIdEvento(ev) {
  const candidatos = [];
  if (ev?.competition_slug) candidatos.push(ev.competition_slug);
  if (ev?.league) candidatos.push(ev.league);
  if (ev?.competition_name) candidatos.push(ev.competition_name);
  if (Array.isArray(ev?.tag_slugs)) candidatos.push(...ev.tag_slugs);

  for (const raw of candidatos) {
    const crudo = String(raw || '').trim().toLowerCase();
    if (!crudo) continue;
    if (Object.prototype.hasOwnProperty.call(LEAGUE_MAP_TRIPLE, crudo)) return LEAGUE_MAP_TRIPLE[crudo];
    const slug = crudo
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (Object.prototype.hasOwnProperty.call(LEAGUE_MAP_TRIPLE, slug)) return LEAGUE_MAP_TRIPLE[slug];
  }
  return null;
}

function coincideAliasEquipo(teamId, nombreNorm, teamAliases) {
  if (teamId == null || !nombreNorm) return false;
  const lista = teamAliases?.[String(teamId)];
  return Array.isArray(lista) && lista.some(alias => normalizeTeamNameTriple(alias) === nombreNorm);
}

function agregarAliasEquipo(vinculos, teamId, nombreOriginal) {
  if (teamId == null) return false;
  const norm = normalizeTeamNameTriple(nombreOriginal);
  if (!norm) return false;
  const clave = String(teamId);
  vinculos.team_aliases ||= {};
  const lista = Array.isArray(vinculos.team_aliases[clave]) ? vinculos.team_aliases[clave] : [];
  if (lista.some(alias => normalizeTeamNameTriple(alias) === norm)) return false;
  lista.push(norm);
  vinculos.team_aliases[clave] = lista;
  return true;
}

function formatearHoraUtc(fechaMs) {
  return Number.isFinite(fechaMs)
    ? new Date(fechaMs).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
    : 'Hora UTC desconocida';
}

/**
 * Busca eventos externos (Polymarket o MagicMarkets) compatibles con un Ferrari de API-Football.
 */
function buscarCandidatosExternos(ferrari, eventosExternos, teamAliases = {}) {
  const fStartMs = Date.parse(ferrari?.fecha);
  if (!Number.isFinite(fStartMs) || !Array.isArray(eventosExternos)) return [];

  const [fLocalRaw, fVisitaRaw] = String(ferrari?.partido || '').split(/\s+vs\.?\s+/i);
  const fLocalNorm = normalizeTeamNameTriple(fLocalRaw);
  const fVisitaNorm = normalizeTeamNameTriple(fVisitaRaw);
  if (!fLocalNorm || !fVisitaNorm) return [];

  const candidatos = [];
  for (const ev of eventosExternos) {
    if (!ev?.event_id) continue;
    if (ev.event_type && ev.event_type !== 'normal') continue;

    const evStartMs = Date.parse(ev.start_time);
    if (!Number.isFinite(evStartMs) || Math.abs(evStartMs - fStartMs) > 900 * 1000) continue;

    const evLeagueId = resolverLeagueIdEvento(ev);
    if (evLeagueId !== null && Number.isInteger(ferrari.leagueId) && evLeagueId !== ferrari.leagueId) {
      continue;
    }

    const evHomeNorm = normalizeTeamNameTriple(ev.home);
    const evAwayNorm = normalizeTeamNameTriple(ev.away);
    if (!evHomeNorm || !evAwayNorm) continue;

    const aliasHome = coincideAliasEquipo(ferrari.homeTeamId, evHomeNorm, teamAliases);
    const aliasAway = coincideAliasEquipo(ferrari.awayTeamId, evAwayNorm, teamAliases);
    const homeScore = aliasHome ? 100 : similitud(fLocalNorm, evHomeNorm);
    const awayScore = aliasAway ? 100 : similitud(fVisitaNorm, evAwayNorm);
    const score = (homeScore + awayScore) / 2;

    if (!aliasHome && !aliasAway) {
      const invertida = (similitud(fLocalNorm, evAwayNorm) + similitud(fVisitaNorm, evHomeNorm)) / 2;
      if (invertida > score + 10) continue;
    }

    const mismaLiga = evLeagueId !== null && Number.isInteger(ferrari.leagueId) && ferrari.leagueId === evLeagueId;
    if ((score >= 55 && homeScore >= 35 && awayScore >= 35) || mismaLiga) {
      candidatos.push({ evento: ev, score, homeScore, awayScore, leagueMatched: mismaLiga });
    }
  }

  return candidatos.sort((a, b) => b.score - a.score);
}

function esMatchSeguro(candidatos) {
  if (!candidatos.length) return false;
  const seguros75 = candidatos.filter(c => c.score >= 75);
  return seguros75.length === 1 || (candidatos[0].score > 85 && (!candidatos[1] || candidatos[1].score < 60));
}

function construirCallbackTriple(vinculos, prefijo, fixtureId, eventoId = null) {
  const candidato = eventoId == null ? `${prefijo}:${fixtureId}` : `${prefijo}:${fixtureId}:${eventoId}`;
  if (Buffer.byteLength(candidato, 'utf8') <= 64) return candidato;
  vinculos.tokens ||= {};
  const token = `tr_${Object.keys(vinculos.tokens).length + 1}_${Date.now().toString(36)}`;
  vinculos.tokens[token] = { prefijo, fixtureId: String(fixtureId), eventoId: eventoId == null ? null : String(eventoId) };
  return `triple_tok:${token}`;
}

/**
 * Coordina la vinculación triple API-Football <-> Polymarket + MagicMarkets y suscripciones WS.
 */
function crearCoordinadorVinculacionTriple({
  cargarFerraris,
  guardarFerraris,
  cargarVinculos,
  guardarVinculos,
  obtenerEventosMagic,
  obtenerEventosPolymarket,
  obtenerPartidosDia,
  wsPolymarket,
  bot,
  chatAutorizado,
  ahora = Date.now
}) {
  const cooldownSinCandidatos = new Map();
  let sincronizacionActiva = null;

  function sincronizarSuscripciones(ferrarisInput = null) {
    if (!wsPolymarket) return [];
    const ferraris = ferrarisInput || cargarFerraris();
    const tokens = [];
    for (const f of Object.values(ferraris)) {
      if (!ferrariActivo(f)) continue;
      const t = f.polymarket?.tokens;
      if (!t?.h || !t?.d || !t?.a) continue;
      if (f.polymarket?.preciosIniciales) {
        wsPolymarket.sembrarPrecios?.(t, f.polymarket.preciosIniciales);
      }
      tokens.push(t.h, t.d, t.a);
    }
    wsPolymarket.sincronizarTokens?.(tokens);
    return tokens;
  }

  function actualizarRegistroTriple(vinculos, f) {
    vinculos.triples ||= {};
    vinculos.triples[String(f.fixtureId)] = {
      fixtureId: f.fixtureId,
      partido: f.partido,
      magicEventId: f.magicEventId || null,
      polymarketEventId: f.polymarket?.eventId || null,
      polymarketSlug: f.polymarket?.slug || null,
      actualizadoEn: ahora()
    };
  }

  async function enviarBotonesSeleccion({ vinculos, ferrari, plataforma, candidatos }) {
    const esPoly = plataforma === 'poly';
    const prefijoSelect = esPoly ? 'poly_select' : 'mm_select';
    const prefijoIgnore = esPoly ? 'poly_ignore' : 'mm_ignore';
    const nombrePlataforma = esPoly ? 'Polymarket' : 'MagicMarkets';
    const claveEstado = `${plataforma}:${ferrari.fixtureId}`;
    const opciones = candidatos.slice(0, 5);
    const escHtml = t => String(t ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

    const resumidos = opciones.map(({ evento, score }) => ({
      event_id: String(evento.event_id),
      slug: evento.slug || '',
      home: evento.home || '',
      away: evento.away || '',
      start_time: evento.start_time || '',
      competition_name: evento.competition_name || evento.competition_slug || '',
      tokens: evento.tokens || null,
      preciosIniciales: evento.preciosIniciales || null,
      score: Number(score.toFixed(2))
    }));

    vinculos.estados_triple ||= {};
    vinculos.estados_triple[claveEstado] = {
      estado: 'pending_manual_match',
      fixtureId: ferrari.fixtureId,
      partido: ferrari.partido,
      candidatos: resumidos,
      actualizadoEn: ahora()
    };

    const inline_keyboard = resumidos.map(c => {
      const liga = c.competition_name || nombrePlataforma;
      const hora = formatearHoraUtc(Date.parse(c.start_time));
      return [{
        text: `${liga} | ${c.home} vs ${c.away} | ${hora}`.slice(0, 120),
        callback_data: construirCallbackTriple(vinculos, prefijoSelect, ferrari.fixtureId, c.event_id)
      }];
    });
    inline_keyboard.push([{
      text: '🚫 Ignorar / Ninguno',
      callback_data: construirCallbackTriple(vinculos, prefijoIgnore, ferrari.fixtureId)
    }]);

    guardarVinculos(vinculos);

    if (bot && chatAutorizado) {
      const horaFerrari = formatearHoraUtc(Date.parse(ferrari.fecha));
      const texto =
        `🔗 <b>Vincular ${nombrePlataforma}</b>\n\n` +
        `API-Football (#${escHtml(ferrari.fixtureId)}): <b>${escHtml(ferrari.partido)}</b> — ${horaFerrari}`;
      await bot.sendMessage(chatAutorizado, texto, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard }
      });
    }
  }

  async function vincularLista(listaEntrada, { enriquecerConPartidosDia = false } = {}) {
    const ferraris = cargarFerraris();
    const activos = (listaEntrada || Object.values(ferraris))
      .map(item => ferraris[String(item?.fixtureId)] || item)
      .filter(ferrariActivo);

    if (activos.length === 0) {
      sincronizarSuscripciones(ferraris);
      return [];
    }

    let cambiosFerraris = false;
    let cambiosVinculos = false;
    const vinculos = cargarVinculos();
    vinculos.estados_triple ||= {};
    vinculos.triples ||= {};
    vinculos.team_aliases ||= {};

    if (enriquecerConPartidosDia && typeof obtenerPartidosDia === 'function' &&
        activos.some(f => f.leagueId == null || f.homeTeamId == null || f.awayTeamId == null)) {
      try {
        const delDia = await obtenerPartidosDia();
        const porFixture = new Map((delDia || []).map(p => [p?.fixture?.id, p]));
        for (const f of activos) {
          const p = porFixture.get(f.fixtureId);
          if (!p) continue;
          if (f.leagueId == null && p.league?.id != null) { f.leagueId = p.league.id; cambiosFerraris = true; }
          if (f.homeTeamId == null && p.teams?.home?.id != null) { f.homeTeamId = p.teams.home.id; cambiosFerraris = true; }
          if (f.awayTeamId == null && p.teams?.away?.id != null) { f.awayTeamId = p.teams.away.id; cambiosFerraris = true; }
        }
      } catch {
        // Si falla la consulta del día, continúa con la información ya guardada.
      }
    }

    const necesitaMagic = activos.some(f => !f.magicEventId);
    const necesitaPoly = activos.some(f => !f.polymarket?.tokens?.h);
    const [eventosMagic, eventosPoly] = await Promise.all([
      necesitaMagic && typeof obtenerEventosMagic === 'function' ? obtenerEventosMagic().catch(() => null) : Promise.resolve(null),
      necesitaPoly && typeof obtenerEventosPolymarket === 'function' ? obtenerEventosPolymarket().catch(() => null) : Promise.resolve(null)
    ]);

    const magicAsignados = new Set(
      Object.values(ferraris)
        .filter(f => ferrariActivo(f) && f.magicEventId)
        .map(f => String(f.magicEventId))
    );

    const momento = ahora();

    for (const f of activos) {
      // 1. MagicMarkets
      if (!f.magicEventId && Array.isArray(eventosMagic)) {
        const claveMagic = `magic:${f.fixtureId}`;
        const estadoMagic = vinculos.estados_triple[claveMagic]?.estado;
        const resuelto = resolverVinculoEscalera(eventosMagic, f);
        if (resuelto?.eventId && !magicAsignados.has(String(resuelto.eventId))) {
          f.magicEventId = String(resuelto.eventId);
          magicAsignados.add(f.magicEventId);
          cambiosFerraris = true;
        } else if (estadoMagic !== 'pending_manual_match' && estadoMagic !== 'ignored') {
          const ultimoIntento = cooldownSinCandidatos.get(claveMagic) || 0;
          if (momento - ultimoIntento >= COOLDOWN_SIN_CANDIDATOS_MS) {
            const candsMagic = buscarCandidatosExternos(f, eventosMagic, vinculos.team_aliases)
              .filter(c => !magicAsignados.has(String(c.evento.event_id)));
            if (candsMagic.length === 0) {
              cooldownSinCandidatos.set(claveMagic, momento);
            } else if (esMatchSeguro(candsMagic)) {
              const ev = candsMagic[0].evento;
              f.magicEventId = String(ev.event_id);
              const manual = crearVinculoManual(ev, f);
              if (manual) f.vinculoManual = manual;
              magicAsignados.add(f.magicEventId);
              cambiosFerraris = true;
            } else {
              await enviarBotonesSeleccion({ vinculos, ferrari: f, plataforma: 'magic', candidatos: candsMagic });
              cambiosVinculos = true;
            }
          }
        }
      }

      // 2. Polymarket
      if (!f.polymarket?.tokens?.h && Array.isArray(eventosPoly)) {
        const clavePoly = `poly:${f.fixtureId}`;
        const estadoPoly = vinculos.estados_triple[clavePoly]?.estado;
        if (estadoPoly !== 'pending_manual_match' && estadoPoly !== 'ignored') {
          const ultimoIntento = cooldownSinCandidatos.get(clavePoly) || 0;
          if (momento - ultimoIntento >= COOLDOWN_SIN_CANDIDATOS_MS) {
            const candsPoly = buscarCandidatosExternos(f, eventosPoly, vinculos.team_aliases);
            if (candsPoly.length === 0) {
              cooldownSinCandidatos.set(clavePoly, momento);
            } else if (esMatchSeguro(candsPoly)) {
              const ev = candsPoly[0].evento;
              f.polymarket = {
                eventId: ev.event_id,
                slug: ev.slug,
                title: `${ev.home} vs ${ev.away}`,
                startTime: ev.start_time,
                tokens: ev.tokens,
                preciosIniciales: ev.preciosIniciales || null
              };
              cambiosFerraris = true;
            } else {
              await enviarBotonesSeleccion({ vinculos, ferrari: f, plataforma: 'poly', candidatos: candsPoly });
              cambiosVinculos = true;
            }
          }
        }
      }

      const previoTriple = vinculos.triples[String(f.fixtureId)];
      if (!previoTriple ||
          previoTriple.magicEventId !== (f.magicEventId || null) ||
          previoTriple.polymarketEventId !== (f.polymarket?.eventId || null)) {
        actualizarRegistroTriple(vinculos, f);
        cambiosVinculos = true;
      }
    }

    if (cambiosFerraris) guardarFerraris(ferraris);
    if (cambiosVinculos) guardarVinculos(vinculos);
    sincronizarSuscripciones(ferraris);
    return activos;
  }

  async function sincronizarTodos(opciones = {}) {
    if (sincronizacionActiva) return sincronizacionActiva;
    sincronizacionActiva = vincularLista(null, opciones).finally(() => {
      sincronizacionActiva = null;
    });
    return sincronizacionActiva;
  }

  async function manejarCallbackTriple(query) {
    let data = String(query?.data || '');
    const escHtml = t => String(t ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
    await bot?.answerCallbackQuery?.(query.id).catch(() => {});

    if (data.startsWith('triple_tok:')) {
      const vinculosTok = cargarVinculos();
      const entrada = vinculosTok.tokens?.[data.slice('triple_tok:'.length)];
      if (!entrada) return;
      data = entrada.eventoId == null
        ? `${entrada.prefijo}:${entrada.fixtureId}`
        : `${entrada.prefijo}:${entrada.fixtureId}:${entrada.eventoId}`;
    }

    const esPolyIgnore = data.startsWith('poly_ignore:');
    const esMagicIgnore = data.startsWith('mm_ignore:');
    if (esPolyIgnore || esMagicIgnore) {
      const plataforma = esPolyIgnore ? 'poly' : 'magic';
      const prefijo = esPolyIgnore ? 'poly_ignore:' : 'mm_ignore:';
      const fixtureId = data.slice(prefijo.length);
      const vinculos = cargarVinculos();
      vinculos.estados_triple ||= {};
      const claveEstado = `${plataforma}:${fixtureId}`;
      const previo = vinculos.estados_triple[claveEstado];
      vinculos.estados_triple[claveEstado] = {
        estado: 'ignored',
        fixtureId: Number(fixtureId) || fixtureId,
        partido: previo?.partido || '',
        actualizadoEn: ahora()
      };
      guardarVinculos(vinculos);
      const nombrePlataforma = esPolyIgnore ? 'Polymarket' : 'MagicMarkets';
      return bot?.editMessageText?.(
        `🚫 ${nombrePlataforma} ignorado para el fixture ${escHtml(fixtureId)}.`,
        { chat_id: query.message.chat.id, message_id: query.message.message_id, parse_mode: 'HTML' }
      );
    }

    const esPolySelect = data.startsWith('poly_select:');
    const esMagicSelect = data.startsWith('mm_select:');
    if (!esPolySelect && !esMagicSelect) return;

    const prefijo = esPolySelect ? 'poly_select:' : 'mm_select:';
    const resto = data.slice(prefijo.length);
    const sep = resto.indexOf(':');
    if (sep <= 0) return;
    const fixtureId = resto.slice(0, sep);
    const eventoId = resto.slice(sep + 1);

    const vinculos = cargarVinculos();
    const ferraris = cargarFerraris();
    const ferrari = ferraris[fixtureId];
    const plataforma = esPolySelect ? 'poly' : 'magic';
    const claveEstado = `${plataforma}:${fixtureId}`;
    const pendiente = vinculos.estados_triple?.[claveEstado];
    const candidato = pendiente?.candidatos?.find(c => String(c.event_id) === String(eventoId));

    if (!ferrari || !candidato) {
      return bot?.editMessageText?.(
        '⚠️ La selección ya no está vigente o el Ferrari fue eliminado.',
        { chat_id: query.message.chat.id, message_id: query.message.message_id }
      );
    }

    if (esPolySelect) {
      ferrari.polymarket = {
        eventId: candidato.event_id,
        slug: candidato.slug || '',
        title: `${candidato.home} vs ${candidato.away}`,
        startTime: candidato.start_time,
        tokens: candidato.tokens,
        preciosIniciales: candidato.preciosIniciales || null
      };
    } else {
      ferrari.magicEventId = String(candidato.event_id);
      const manual = crearVinculoManual({
        event_id: candidato.event_id,
        event_type: 'normal',
        home: candidato.home,
        away: candidato.away,
        start_time: candidato.start_time
      }, ferrari);
      if (manual) ferrari.vinculoManual = manual;
    }

    agregarAliasEquipo(vinculos, ferrari.homeTeamId, candidato.home);
    agregarAliasEquipo(vinculos, ferrari.awayTeamId, candidato.away);
    if (vinculos.estados_triple?.[claveEstado]) delete vinculos.estados_triple[claveEstado];
    actualizarRegistroTriple(vinculos, ferrari);

    guardarFerraris(ferraris);
    guardarVinculos(vinculos);
    sincronizarSuscripciones(ferraris);

    const etiqueta = esPolySelect ? 'Polymarket' : 'MagicMarkets';
    return bot?.editMessageText?.(
      `✅ Vinculado ${etiqueta}: ${escHtml(candidato.home)} vs ${escHtml(candidato.away)} (Fixture ID: ${escHtml(fixtureId)})`,
      { chat_id: query.message.chat.id, message_id: query.message.message_id, parse_mode: 'HTML' }
    );
  }

  return {
    vincularLista,
    sincronizarTodos,
    sincronizarSuscripciones,
    manejarCallbackTriple
  };
}

module.exports = {
  LEAGUE_MAP_TRIPLE,
  normalizeTeamNameTriple,
  resolverLeagueIdEvento,
  buscarCandidatosExternos,
  esMatchSeguro,
  crearCoordinadorVinculacionTriple
};
