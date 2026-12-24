const LIMITE_PAGINA = 500;
const MAX_PAGINAS = 20;

async function cargarCatalogoMagic(consultarPagina) {
  const partidos = new Map();
  const cursores = new Set();
  let after;

  for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
    const params = new URLSearchParams({ sport: 'fb', limit: String(LIMITE_PAGINA) });
    if (after) params.set('after', after);
    const eventos = await consultarPagina(params);
    if (!Array.isArray(eventos) || eventos.length > LIMITE_PAGINA) throw new Error('Página de MagicMarkets inválida');

    for (const e of eventos) {
      if (e?.event_type === 'normal' && e.event_id) partidos.set(String(e.event_id), e);
    }
    if (eventos.length < LIMITE_PAGINA) return [...partidos.values()];

    // El cursor se toma de la última fila original, antes de filtrar eventos.
    const ultimo = eventos.at(-1);
    if (!ultimo?.sport || !ultimo.event_id) throw new Error('Falta el cursor de MagicMarkets');
    after = `${ultimo.sport},${ultimo.event_id}`;
    if (cursores.has(after)) throw new Error('Cursor repetido de MagicMarkets');
    cursores.add(after);
  }

  throw new Error('Catálogo de MagicMarkets incompleto');
}

module.exports = { cargarCatalogoMagic };