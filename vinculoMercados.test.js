const assert = require('node:assert/strict');
const test = require('node:test');
const { buscarMercadoVerificado, diagnosticarMercado, diagnosticarFerrari, filtrarCatalogo, mercadoGuardadoVerificado, candidatosVinculo, resolverVinculoEscalera } = require('./vinculoMercados');

const fecha = '2026-11-28T00:30:00Z';
const correcto = { event_id: 'miami', event_type: 'normal', home: 'Columbus Crew SC', away: 'Inter Miami CF', start_time: fecha };
const equivocado = { ...correcto, event_id: 'inter-fa', home: 'Águila', away: 'Inter FA (El Salvador)' };

test('no enlaza Inter Miami con Inter FA aunque compartan una palabra', () => {
  assert.equal(buscarMercadoVerificado([equivocado], 'Columbus Crew', 'Inter Miami', fecha), null);
  assert.equal(buscarMercadoVerificado([equivocado, correcto], 'Columbus Crew', 'Inter Miami', fecha), 'miami');
  assert.equal(mercadoGuardadoVerificado(equivocado, { magicEventId: 'inter-fa', partido: 'Columbus Crew vs Inter Miami' }), false);
});

test('rechaza selección ambigua, sin hora válida o con local y visitante invertidos', () => {
  const buscar = eventos => buscarMercadoVerificado(eventos, 'Columbus Crew', 'Inter Miami', fecha);
  assert.equal(buscar([correcto, { ...correcto, event_id: 'otro' }]), null);
  assert.equal(buscar([{ ...correcto, start_time: undefined }]), null);
  assert.equal(buscar([{ ...correcto, start_time: '2026-11-29T00:30:00Z' }]), null);
  assert.equal(buscar([{ ...correcto, home: correcto.away, away: correcto.home }]), null);
});

test('reconoce el alias de Millonarios al revisar un Ferrari guardado', () => {
  const ferrari = { partido: 'Millonarios vs America de Cali', fecha, magicEventId: null };
  const evento = { ...correcto, event_id: 'millo', home: 'CD Los Millonarios', away: 'CD América de Cali' };
  assert.deepEqual(diagnosticarFerrari([evento], ferrari), { eventId: 'millo', motivo: null });
  assert.equal(mercadoGuardadoVerificado(evento, { ...ferrari, magicEventId: 'millo' }), true);
  assert.equal(ferrari.magicEventId, null);
});

test('reconoce los nombres de Dynamo Kyiv y Chornomorets sin relajar la verificación', () => {
  const guardado = { partido: 'Dynamo Kyiv vs Chornomorets', fecha: '2026-11-28T07:00:00-04:00' };
  const mercado = { event_id: 'prueba-kyiv', event_type: 'normal', home: 'FC Dynamo Kiev', away: 'FK Chernomorets Odessa', start_time: '2026-11-28T11:00:00Z' };
  const otro = { ...mercado, event_id: 'otro', home: 'Neftchi', away: 'Dinamo Samarqand' };
  assert.equal(diagnosticarFerrari([otro, mercado], guardado).eventId, mercado.event_id);
  assert.equal(mercadoGuardadoVerificado(mercado, { ...guardado, magicEventId: mercado.event_id }), true);
  for (const eventos of [[otro], [{ ...mercado, away: 'Chernomorets Novorossiysk' }],
    [{ ...mercado, home: mercado.away, away: mercado.home }],
    [{ ...mercado, start_time: '2026-11-28T15:00:00Z' }], [mercado, { ...mercado, event_id: 'duplicado' }]]) {
    assert.equal(diagnosticarFerrari(eventos, guardado).eventId, null);
  }
});

test('reconoce Naftan Novopolotsk sin aceptar Al-Naft ni un rival distinto', () => {
  const guardado = { partido: 'Naftan vs Dinamo Minsk', fecha: '2026-11-28T06:00:00-04:00' };
  const mercado = { event_id: 'prueba-naftan', event_type: 'normal', home: 'FC Naftan Novopolotsk', away: 'FC Dinamo Minsk', start_time: '2026-11-28T10:00:00Z' };
  const otro = { ...mercado, event_id: 'otro', home: 'Al-Naft SC' };
  assert.equal(diagnosticarFerrari([otro, mercado], guardado).eventId, mercado.event_id);
  assert.equal(diagnosticarFerrari([otro], guardado).eventId, null);
  assert.equal(diagnosticarFerrari([{ ...mercado, away: 'Dinamo Brest' }], guardado).eventId, null);
  assert.equal(diagnosticarFerrari([{ ...mercado, start_time: '2026-11-29T10:00:00Z' }], guardado).eventId, null);
});

test('las sugerencias automáticas no incluyen partidos que comparten solo Dinamo o Minsk', () => {
  const ferrari = { partido: 'Naftan vs Dinamo Minsk', fecha: '2026-11-28T10:00:00Z' };
  const base = { event_type: 'normal', start_time: ferrari.fecha };
  const ajenos = [
    { ...base, event_id: 'neftchi', home: "FK Neftchi Farg'ona", away: 'FK Samarqand-Dinamo' },
    { ...base, event_id: 'bate', home: 'BATE', away: 'FK Isloch Minsk' },
    { ...base, event_id: 'invertido', home: 'Dinamo Minsk', away: 'Naftan' }
  ];
  const correcto = { ...base, event_id: 'naftan', home: 'FC Naftan Novopolotsk', away: 'FC Dinamo Minsk' };
  assert.deepEqual(candidatosVinculo(ajenos, ferrari), []);
  assert.deepEqual(candidatosVinculo([...ajenos, correcto], ferrari), [correcto]);
});

test('distingue catálogo no disponible, equipos ausentes, horario y ambigüedad', () => {
  const motivo = eventos => diagnosticarMercado(eventos, 'Columbus Crew', 'Inter Miami', fecha).motivo;
  assert.match(motivo(null), /no disponible/);
  assert.match(motivo([]), /ambos equipos/);
  assert.match(motivo([{ ...correcto, start_time: undefined }]), /Horario incompatible/);
  assert.match(motivo([correcto, { ...correcto, event_id: 'otro' }]), /varios mercados/);
});

test('prioriza partidos por encima de ligas antes de aplicar el límite del catálogo', () => {
  const ligas = Array.from({ length: 15 }, (_, i) => ({ event_id: i, competition_name: 'International Friendly Women' }));
  assert.equal(filtrarCatalogo([...ligas, correcto], 'inter')[0], correcto);
  assert.equal(filtrarCatalogo([...ligas, correcto], 'inter').length, 15);
  const america = { away: 'CD América de Cali' };
  assert.deepEqual(filtrarCatalogo([america], 'america'), [america]);
});

test('la Escalera resuelve un mercado sin cambiar el Ferrari ni sus alertas', () => {
  const millo = Object.freeze({ fixtureId: 1651152, partido: 'Millonarios vs America de Cali', fecha, magicEventId: null, alertasEnviadas: Object.freeze({ '1A': true }) });
  const evento = { ...correcto, event_id: 'millo', home: 'CD Los Millonarios', away: 'CD América de Cali' };
  assert.equal(resolverVinculoEscalera([evento, equivocado], millo).eventId, 'millo');
  assert.equal(resolverVinculoEscalera([evento, { ...evento, event_id: 'otro' }], millo).eventId, null);
  assert.equal(resolverVinculoEscalera([evento], { ...millo, magicEventId: 'manual', vinculoManual: { eventId: 'manual' } }).eventId, null);
  assert.equal(millo.magicEventId, null);
});