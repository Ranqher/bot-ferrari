const MAX_IDS = 20;

function agruparFixtures(ids) {
  const unicos = [...new Set(ids)].filter(id => Number.isSafeInteger(id) && id > 0);
  const lotes = [];
  for (let i = 0; i < unicos.length; i += MAX_IDS) lotes.push(unicos.slice(i, i + MAX_IDS));
  return lotes;
}

async function consultarLoteFixtures(ids, consultar) {
  if (ids.length < 1 || ids.length > MAX_IDS || !ids.every(id => Number.isSafeInteger(id) && id > 0)) {
    throw new Error('Lote de partidos inválido.');
  }
  const data = await consultar(ids.length === 1 ? `/fixtures?id=${ids[0]}` : `/fixtures?ids=${ids.join('-')}`);
  if (Object.keys(data?.errors || {}).length > 0) {
    throw new Error(`API-Football rechazó el lote (${Object.keys(data.errors).join(', ')}).`);
  }
  if (!Array.isArray(data?.response)) throw new Error('API-Football no devolvió una lista válida de partidos.');
  const esperados = new Set(ids);
  const partidos = new Map();
  for (const partido of data.response) {
    const id = partido?.fixture?.id;
    if (esperados.has(id) && partido.fixture.status) partidos.set(id, partido);
  }
  return partidos;
}

module.exports = { agruparFixtures, consultarLoteFixtures };