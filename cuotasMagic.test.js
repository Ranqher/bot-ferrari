const assert = require('node:assert/strict');
const test = require('node:test');
const { extraerCuotas1X2Magic, crearConsultaCuotasMagic } = require('./cuotasMagic');

function oferta(betType, entradas, inRunning = true) {
  return {
    market_type: 'wdw',
    bet_type: betType,
    in_running: inRunning,
    price_list: entradas.map(([price, liq]) => ({
      effective: { price, min: null, max: ['USDT', liq] }
    }))
  };
}

test('extraerCuotas1X2Magic extrae cuotas 1X2 válidas con liquidez y spread aceptable', () => {
  const ofertas = [
    oferta('for,h', [[3.1, 500], [3.05, 900]]),
    oferta('for,d', [[3.9, 60]]),
    oferta('for,a', [[2.28, 138]]),
    oferta('against,h', [[1.46, 290]]),
    oferta('against,d', [[1.31, 79]]),
    oferta('against,a', [[1.73, 172]])
  ];
  const res = extraerCuotas1X2Magic(ofertas, { exigirEnVivo: true });
  assert.deepEqual(res, {
    local: 3.1,
    empate: 3.9,
    visita: 2.28,
    enVivo: true,
    fuente: 'en vivo · MagicMarkets'
  });
});

test('extraerCuotas1X2Magic rechaza órdenes basura sin liquidez o con spread amplio y acepta bid cruzado', () => {
  const ofertasBasura = [
    oferta('for,h', [[2.5, 0.4]]), // liquidez < 1 USDT
    oferta('for,d', [[3.5, 100]]),
    oferta('for,a', [[1.02, 20]])   // bestAsk ~ 0.98 sin against,a ni otro lado válido
  ];
  assert.equal(extraerCuotas1X2Magic(ofertasBasura), null);

  // Liquidez cruzada sintética: for,d=4.0 y for,a=2.5 -> 1/4 + 1/2.5 = 0.65 -> bidCruzado(h) = 0.35
  // for,h=2.5 -> bestAsk(h) = 0.40 -> spread = 0.05 <= 0.15 (válido aunque falte against,h)
  const ofertasCruzadas = [
    oferta('for,h', [[2.5, 50]]),
    oferta('for,d', [[4.0, 50]]),
    oferta('for,a', [[2.5, 50]])
  ];
  const res = extraerCuotas1X2Magic(ofertasCruzadas);
  assert.equal(res.local, 2.5);
  assert.equal(res.empate, 4);
  assert.equal(res.visita, 2.5);
});

test('extraerCuotas1X2Magic respeta exigirEnVivo cuando in_running es false', () => {
  const ofertasPre = [
    oferta('for,h', [[2.1, 100]], false),
    oferta('for,d', [[3.4, 100]], false),
    oferta('for,a', [[3.6, 100]], false)
  ];
  assert.equal(extraerCuotas1X2Magic(ofertasPre, { exigirEnVivo: true }), null);
  const pre = extraerCuotas1X2Magic(ofertasPre, { exigirEnVivo: false });
  assert.equal(pre.enVivo, false);
  assert.equal(pre.fuente, 'previas · MagicMarkets');
  assert.equal(pre.local, 2.1);
});

test('crearConsultaCuotasMagic reutiliza caché, orienta lados y no cachea errores HTTP', async () => {
  let tiempo = 1000;
  let llamadas = 0;
  let fallar = false;

  const consulta = crearConsultaCuotasMagic({
    host: 'magic.test',
    apiKey: 'clave',
    ahora: () => tiempo,
    ttlVivoMs: 15000,
    fetchImpl: async url => {
      llamadas++;
      assert.equal(url, 'https://magic.test/v2/offers/?sport=fb&event_id=ev-1');
      if (fallar) return { ok: false, status: 503 };
      return {
        ok: true,
        json: async () => ({
          data: [
            oferta('for,h', [[2.4, 120]]),
            oferta('for,d', [[3.2, 120]]),
            oferta('for,a', [[3.0, 120]])
          ]
        })
      };
    }
  });

  const visita = await consulta.consultarFerrari('ev-1', false);
  assert.deepEqual(visita, {
    ferrari: 3,
    underdog: 2.4,
    empate: 3.2,
    fuente: 'MagicMarkets'
  });
  // Dentro de TTL reutiliza caché sin nueva llamada HTTP
  const local = await consulta.consultarFerrari('ev-1', true);
  assert.equal(local.ferrari, 2.4);
  assert.equal(local.underdog, 3);
  assert.equal(llamadas, 1);

  // Al expirar TTL vuelve a consultar; si falla HTTP lanza error y no rompe la caché futura
  tiempo += 20000;
  fallar = true;
  await assert.rejects(() => consulta.consultar1X2('ev-1'), /MagicMarkets HTTP 503/);
  assert.equal(llamadas, 2);

  fallar = false;
  const recuperado = await consulta.consultar1X2('ev-1');
  assert.equal(recuperado.local, 2.4);
  assert.equal(llamadas, 3);
});
