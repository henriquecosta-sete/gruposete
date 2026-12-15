'use strict';
// node --test   (Node 18+)

const test = require('node:test');
const assert = require('node:assert/strict');

const { criarClienteSscrop, montarQuery } = require('../server/api');
const { criarSincronizador, criarFiltroSemente } = require('../server/sync');
const { montarLavouras, criarClassificador } = require('../server/lavouras');
const { lerFiltros } = require('../server/config');

// ------------------------------------------------------------------ apoio
const json = (corpo, status = 200, headers = {}) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const LOGIN = () => json({ access_token: 'tok-1', token_type: 'Bearer', expires_in: 86400 });

function fetchFalso(respostas) {
  const chamadas = [];
  const fn = async (url, init) => {
    chamadas.push({ url, init });
    const r = respostas.shift();
    if (!r) throw new Error(`sem resposta preparada para ${url}`);
    return typeof r === 'function' ? r(url, init) : r;
  };
  fn.chamadas = chamadas;
  return fn;
}

function relogio() {
  let t = 0;
  const esperas = [];
  return { agora: () => t, esperar: async (ms) => { esperas.push(ms); t += ms; }, esperas };
}

function cliente(respostas, extra = {}) {
  const r = relogio();
  const fetch = fetchFalso(respostas);
  const api = criarClienteSscrop({
    email: 'api@x', senha: 's', fetch, agora: r.agora, esperar: r.esperar, logger: { warn() {}, info() {}, error() {} }, ...extra,
  });
  return { api, fetch, relogio: r };
}

// ------------------------------------------------------------------ api
test('montarQuery codifica filters e listas', () => {
  const q = montarQuery({ page: 2, filters: { n_farm_id: 3, c_name: '' }, ids: [1, 2] });
  assert.equal(decodeURIComponent(q), '?page=2&filters[n_farm_id]=3&ids[]=1&ids[]=2');
});

test('faz login e envia o Bearer', async () => {
  const { api, fetch } = cliente([LOGIN(), json([{ id: 1 }])]);
  const dados = await api.get('/farms');
  assert.deepEqual(dados, [{ id: 1 }]);
  assert.match(fetch.chamadas[0].url, /\/api\/v1\/auth\/login$/);
  assert.equal(JSON.parse(fetch.chamadas[0].init.body).user.email, 'api@x');
  assert.equal(fetch.chamadas[1].init.headers.Authorization, 'Bearer tok-1');
});

test('401 refaz o login uma vez', async () => {
  const { api, fetch } = cliente([LOGIN(), json({ error: 'x' }, 401), LOGIN(), json([])]);
  assert.deepEqual(await api.get('/farms'), []);
  assert.equal(fetch.chamadas.length, 4);
});

test('429 respeita o Retry-After', async () => {
  const { api, relogio: r } = cliente([LOGIN(), json({ error: 'too_many_requests' }, 429, { 'Retry-After': '3' }), json([])]);
  assert.deepEqual(await api.get('/farms'), []);
  assert.ok(r.esperas.includes(3250), `esperas: ${r.esperas}`);
});

test('em paralelo: cadastro passa enquanto o relatório espera, sem furar os intervalos', async () => {
  // Relógio que acorda as esperas em ordem de horário, como o setTimeout.
  let t = 0;
  const pendentes = [];
  const esperar = (ms) => new Promise((resolve) => pendentes.push({ alvo: t + ms, resolve }));
  let rodando = true;
  (function girar() {
    if (pendentes.length) {
      pendentes.sort((a, b) => a.alvo - b.alvo);
      const p = pendentes.shift();
      t = Math.max(t, p.alvo);
      p.resolve();
    }
    if (rodando) setImmediate(girar);
  }());
  const horarios = [];
  const fetch = async (url) => {
    horarios.push({ url, t });
    if (/auth\/login/.test(url)) return LOGIN();
    return json([]);
  };
  const api = criarClienteSscrop({ email: 'a@x', senha: 's', fetch, agora: () => t, esperar, logger: { warn() {} } });
  await api.get('/farms'); // login + 1
  await Promise.all([
    api.get('/reports/a').then(() => api.get('/reports/b')),
    api.get('/farms').then(() => api.get('/crops')).then(() => api.get('/agro_activities')),
  ]);
  rodando = false;
  const so = (re) => horarios.filter((h) => re.test(h.url)).map((h) => h.t);
  const [r1, r2] = so(/reports/);
  assert.ok(r2 - r1 >= 5200, `relatórios: ${r1} e ${r2}`);
  const cadastros = so(/farms|crops|agro_activities/);
  assert.ok(cadastros[cadastros.length - 1] < r2, `cadastros antes do 2º relatório: ${cadastros} / ${r2}`);
  const todos = horarios.slice(1).map((h) => h.t).sort((a, b) => a - b);
  for (let i = 1; i < todos.length; i++) assert.ok(todos[i] - todos[i - 1] >= 1100, `intervalo: ${todos}`);
});

test('relatórios esperam 5 s entre si', async () => {
  const { api, relogio: r } = cliente([LOGIN(), json([]), json([])]);
  await api.get('/reports/fuellings');
  await api.get('/reports/fuellings');
  assert.deepEqual(r.esperas, [1100, 5200]);
});

test('erro 422 vira ErroSscrop com as mensagens', async () => {
  const { api } = cliente([LOGIN(), json(['Campo X inválido'], 422)]);
  await assert.rejects(api.get('/farms'), (e) => e.name === 'ErroSscrop' && e.status === 422 && /Campo X/.test(e.message));
});

test('paginar para na página vazia', async () => {
  const { api } = cliente([LOGIN(), json([{ id: 1 }, { id: 2 }]), json([{ id: 3 }]), json([])]);
  assert.deepEqual((await api.listarTudo('/crops')).map((r) => r.id), [1, 2, 3]);
});

test('paginar para quando o endpoint ignora page', async () => {
  const { api } = cliente([LOGIN(), json([{ id: 1 }, { id: 2 }]), json([{ id: 1 }, { id: 2 }])]);
  assert.deepEqual((await api.listarTudo('/farms')).map((r) => r.id), [1, 2]);
});

// ------------------------------------------------------------------ sync
test('filtro de semente: por nome sem configuração, por id com configuração', () => {
  const porNome = criarFiltroSemente([]);
  assert.equal(porNome({ item_category: 'Sementes' }), true);
  assert.equal(porNome({ item_category: 'Herbicidas' }), false);
  assert.equal(porNome({ item_category: 'Tratamento de Sementes' }), false);
  const porId = criarFiltroSemente(['10']);
  assert.equal(porId({ category_id: 10, item_category: 'Qualquer' }), true);
  assert.equal(porId({ category_id: 11, item_category: 'Sementes' }), false);
});

function repoFalso() {
  const tabelas = {};
  const excluidos = [];
  return {
    tabelas,
    excluidos,
    gravar: async (t, linhas) => { (tabelas[t] ||= []).push(...linhas); return linhas.length; },
    marcarExcluidos: async (t, marca, escopo) => { excluidos.push({ t, escopo }); },
    iniciarExecucao: async () => 'e1',
    finalizarExecucao: async () => {},
    ultimaExecucaoOk: async () => null,
    datasColheitas: async () => [],
    notasComXml: async () => new Set(),
    notasSemXml: async () => [],
    marcarXml: async () => {},
  };
}

function apiFalsa(dados) {
  const chamadas = [];
  return {
    chamadas,
    async* paginar(caminho, opcoes = {}) {
      chamadas.push({ caminho, filters: opcoes.params && opcoes.params.filters });
      let lista = dados[caminho] || [];
      const safra = opcoes.params && opcoes.params.filters && opcoes.params.filters.n_crop_id;
      if (safra != null) lista = lista.filter((r) => r.crop_id === safra);
      if (lista.length) yield lista;
    },
    async listarTudo(caminho) { return dados[caminho] || []; },
  };
}

test('sincronização grava cultivos, talhões e só os plantios de semente', async () => {
  const repo = repoFalso();
  const api = apiFalsa({
    '/farms': [{ id: 1, farm_name: 'Sete' }],
    '/crops': [{ id: 5, crop_name: '26/27', initial_date: '2026-07-01' }],
    '/agro_activities': [{ id: 9, agro_activity_name: 'Soja' }],
    '/crop_activities': [{ id: 20, farm_id: 1, crop_id: 5, agro_activity_id: 9, quantity: '100.0', active: true,
      agro_plots: [{ id: 300, agro_plot_name: 'T1', area: '60.0', crop_activity_id: 20 }, { id: 301, agro_plot_name: 'T2', area: '40.0' }] }],
    '/reports/agro_input_applications': [
      { id: 7, agro_plot_id: 300, service_id: 70, item_category: 'Sementes', subcategory_id: 44, item_subcategory: 'Olimpo', done: true, area_applied: '60.0', initial_date: '2026-10-01' },
      { id: 8, agro_plot_id: 300, service_id: 71, item_category: 'Herbicidas', subcategory_id: 45, item_subcategory: 'Glifosato', done: true, area_applied: '60.0' },
    ],
  });
  const sync = criarSincronizador({ api, repo, cfg: {}, logger: { info() {}, error() {} }, cambio: async () => [] });
  const resultados = await sync.sincronizar();
  assert.ok(resultados.every((r) => r.status === 'ok'), JSON.stringify(resultados));
  const talhoes = new Map(repo.tabelas.sscrop_talhoes.map((t) => [t.id, t])); // upsert: repetição não duplica
  assert.equal(talhoes.size, 2);
  assert.equal(talhoes.get(301).cultivo_id, 20); // herdado do cultivo
  // cultivos: uma busca por safra + uma sem filtro
  assert.deepEqual(api.chamadas.filter((c) => c.caminho === '/crop_activities').map((c) => c.filters), [{ n_crop_id: 5 }, undefined]);
  assert.equal(repo.tabelas.sscrop_plantios.length, 1);
  assert.equal(repo.tabelas.sscrop_plantios[0].variedade, 'Olimpo');
  assert.equal(repo.tabelas.sscrop_plantios[0].chave, '7-300');
});

test('com SSCROP_PLANTIO_DESDE, a marcação de excluídos fica restrita ao período', async () => {
  const repo = repoFalso();
  const sync = criarSincronizador({ api: apiFalsa({}), repo, cfg: { plantioDesde: '2026-01-01' }, logger: { info() {}, error() {} }, cambio: async () => [] });
  await sync.sincronizar();
  const plantios = repo.excluidos.find((e) => e.t === 'sscrop_plantios');
  assert.deepEqual(plantios.escopo, { sql: 'data_inicial >= ?', params: ['2026-01-01'] });
});

// ------------------------------------------------------------------ lavouras
test('montarLavouras: área por OS, variedades e situação', () => {
  const talhoes = [
    { talhao_id: '300', talhao: 'T1', area_talhao: '60.0000', cultivo_id: '20', area_cultivo: '100.0000', cultura: 'Soja', safra: '26/27', fazenda: 'Sete' },
    { talhao_id: '301', talhao: 'T2', area_talhao: '40.0000', cultivo_id: '20', area_cultivo: '100.0000', cultura: 'Soja', safra: '26/27', fazenda: 'Sete' },
  ];
  const plantios = [
    // mesma OS, duas sementes no mesmo talhão: conta 60, não 120
    { talhao_id: '300', servico_id: '70', variedade_id: '44', variedade: 'Olimpo', area_aplicada: '60', quantidade: '3000', concluido: 1, data_inicial: '2026-10-02' },
    { talhao_id: '300', servico_id: '70', variedade_id: '45', variedade: 'Brasmax', area_aplicada: '60', quantidade: '100', concluido: 1, data_inicial: '2026-10-01' },
    // T2: só agendado
    { talhao_id: '301', servico_id: '80', variedade_id: '44', variedade: 'Olimpo', area_aplicada: '40', quantidade: '0', concluido: 0, data_inicial: '2026-10-20' },
  ];
  const { lavouras, totais } = montarLavouras(talhoes, plantios);
  assert.equal(lavouras[0].area_plantada, 60);
  assert.equal(lavouras[0].situacao, 'plantado');
  assert.equal(lavouras[0].data_plantio, '2026-10-01');
  assert.equal(lavouras[0].variedades.length, 2);
  assert.equal(lavouras[1].area_plantada, 0);
  assert.equal(lavouras[1].area_prevista, 40);
  assert.equal(lavouras[1].situacao, 'previsto');
  assert.equal(totais.area_talhoes, 100);
  assert.equal(totais.area_cultivos, 100); // o cultivo conta uma vez
  assert.equal(totais.area_plantada, 60);
  assert.equal(totais.por_variedade.find((v) => v.variedade === 'Olimpo').area_prevista, 40);
});

test('classificador separa semente da cultura e cobertura', () => {
  const c = criarClassificador({ sementesCultura: ['99'] });
  const s = (variedade, id) => ({ variedade, variedade_id: id });
  assert.equal(c(s('SS NEO690 I2X BG5M'), 'Soja em Grãos  '), 'cultura');
  assert.equal(c(s('SEMENTE DE SOJA BMX OLIMPO'), 'Soja em Grãos'), 'cultura');
  assert.equal(c(s('Milheto'), 'Soja em Grãos'), 'cobertura');
  assert.equal(c(s('Semente de Capim Ruzizienses'), 'Milho'), 'cobertura');
  assert.equal(c(s('MISTURA DE SEMENTES (AVEIA E CENTEIO)'), 'Soja em Grãos'), 'cobertura');
  assert.equal(c(s('Algodão - TMG31 B3RF S2 P1 BG5M'), 'Algodão em Pluma'), 'cultura');
  assert.equal(c(s('Feijão Guandu Anao'), 'Feijão'), 'cultura'); // contém o nome da cultura
  assert.equal(c(s('Feijão Guandu Anao'), 'Soja em Grãos'), 'cobertura');
  assert.equal(c(s('Milheto', 99), 'Soja'), 'cultura'); // exceção por id
});

test('cobertura não entra na área plantada; replantio é limitado à área do talhão', () => {
  const talhoes = [{ talhao_id: 1, talhao: 'T1', area_talhao: '100', cultivo_id: 2, area_cultivo: '100', cultura: 'Soja em Grãos' }];
  const plantios = [
    { talhao_id: 1, servico_id: 10, variedade_id: 1, variedade: 'SOJA OLIMPO', area_aplicada: '100', concluido: 1, data_inicial: '2026-10-01' },
    { talhao_id: 1, servico_id: 11, variedade_id: 1, variedade: 'SOJA OLIMPO', area_aplicada: '30', concluido: 1, data_inicial: '2026-10-20' },
    { talhao_id: 1, servico_id: 12, variedade_id: 2, variedade: 'Milheto', area_aplicada: '100', concluido: 1, data_inicial: '2026-05-01' },
  ];
  const { lavouras, totais } = montarLavouras(talhoes, plantios);
  const l = lavouras[0];
  assert.equal(l.area_plantada, 100);
  assert.equal(l.replantio, true);
  assert.deepEqual(l.variedades.map((v) => v.nome), ['SOJA OLIMPO']);
  assert.deepEqual(l.coberturas.map((v) => v.nome), ['Milheto']);
  assert.equal(l.area_cobertura, 100);
  assert.equal(l.data_plantio, '2026-10-01');
  assert.equal(totais.por_cobertura[0].variedade, 'Milheto');
  assert.equal(totais.por_variedade.length, 1);
});

test('lerFiltros aceita com e sem filters[...]', () => {
  assert.deepEqual(lerFiltros('n_category_id=10&filters[g_initial_date]=2026-01-01'), { n_category_id: '10', g_initial_date: '2026-01-01' });
  assert.deepEqual(lerFiltros(''), {});
});

// ------------------------------------------------------------------ produtividade
const { montarProdutividade, unidadeDa } = require('../server/produtividade');

test('unidade: @ para algodão, sc para o resto', () => {
  assert.deepEqual(unidadeDa('Algodão em Pluma'), { sigla: '@', kg: 15 });
  assert.deepEqual(unidadeDa('Soja em Grãos'), { sigla: 'sc', kg: 60 });
  assert.deepEqual(unidadeDa('Milho', { pesoSaca: 50 }), { sigla: 'sc', kg: 50 });
});

test('produtividade: área plantada, rateio por variedade e fallback para a área do talhão', () => {
  const lavoura = (id, cultura, areaTalhao, areaPlantada, variedades) => ({
    talhao_id: id, talhao: `T${id}`, fazenda: 'Sete', safra: '26/27', cultura,
    area_talhao: areaTalhao, area_plantada: areaPlantada, data_plantio: '2026-10-01',
    variedades: variedades.map(([nome, area]) => ({ nome, area_plantada: area })),
  });
  const lavouras = [
    lavoura(1, 'Soja em Grãos', 100, 100, [['Olimpo', 100]]),
    lavoura(2, 'Soja em Grãos', 100, 80, [['Olimpo', 40], ['NEO690', 40]]), // 2 variedades: rateio
    lavoura(3, 'Soja em Grãos', 50, 0, []), // colhido sem plantio lançado
    lavoura(4, 'Soja em Grãos', 70, 70, [['NEO690', 70]]), // não colhido
  ];
  const colheitas = [
    { talhao_id: 1, cargas: 10, peso_liquido: '360000', peso_bruto: '365000', primeira_carga: '2027-02-01', ultima_carga: '2027-02-10' },
    { talhao_id: 2, cargas: 8, peso_liquido: '288000', peso_bruto: '290000', primeira_carga: '2027-02-05', ultima_carga: '2027-02-09' },
    { talhao_id: 3, cargas: 3, peso_liquido: '150000', peso_bruto: '151000', primeira_carga: '2027-02-12', ultima_carga: '2027-02-12' },
  ];
  const p = montarProdutividade(lavouras, colheitas);
  const t = Object.fromEntries(p.talhoes.map((x) => [x.talhao_id, x]));
  assert.equal(t[1].produtividade, 60); // 360.000 kg / 100 ha / 60
  assert.equal(t[2].produtividade, 60); // 288.000 / 80 ha plantados / 60
  assert.equal(t[3].base, 'talhao');
  assert.equal(t[3].produtividade, 50); // 150.000 / 50 / 60
  assert.equal(t[4].colhido, false);
  assert.equal(t[4].produtividade, null);

  const olimpo = p.por_variedade.find((v) => v.variedade === 'Olimpo');
  assert.equal(olimpo.area, 140); // 100 + metade de 80
  assert.equal(olimpo.producao_kg, 504000); // 360.000 + metade de 288.000
  assert.equal(olimpo.produtividade, 60);
  assert.equal(olimpo.rateado, true);
  assert.ok(p.por_variedade.find((v) => v.variedade === '(sem plantio lançado)'));

  const soja = p.por_cultura[0];
  assert.equal(soja.area, 230); // só colhidos: 100 + 80 + 50
  assert.equal(soja.producao_kg, 798000);
  assert.equal(p.resumo.talhoes_colhidos, 3);
  assert.equal(p.resumo.talhoes_sem_plantio, 1);
  assert.equal(t[2].plantio_parcial, true); // 80 de 100 ha
  assert.equal(t[1].plantio_parcial, false);
});

test('idsDe aceita lista separada por vírgula, array e lixo', () => {
  const { idsDe } = require('../server/repo');
  assert.deepEqual(idsDe('2493,8281'), [2493, 8281]);
  assert.deepEqual(idsDe(['2493', '8281,1']), [2493, 8281, 1]);
  assert.deepEqual(idsDe('1;DROP'), []);
  assert.deepEqual(idsDe(undefined), []);
});

test('colheitas atribuídas: lançamento de outro tipo conta no talhão configurado', async () => {
  const { lerAtribuicoes } = require('../server/config');
  assert.deepEqual(lerAtribuicoes('346818=30799, x=1; 5:6'), { 346818: 30799, 5: 6 });
  const porTipo = {
    1: [{ id: 1, type_move: 1, agro_plot_id: 10, liquid_weight: '100' }],
    2: [{ id: 2, type_move: 2, agro_plot_id: null, liquid_weight: '50' }],
    3: [{ id: 346818, type_move: 3, agro_plot_id: null, liquid_weight: '44020' }, { id: 9, type_move: 3, liquid_weight: '1' }],
  };
  const api = {
    async *paginar(caminho, { params } = {}) {
      if (caminho === '/reports/production_moves') yield porTipo[params.filters.n_type_move] || [];
    },
    listarTudo: async () => [],
  };
  const gravados = [];
  const repo = {
    iniciarExecucao: async () => ({}), finalizarExecucao: async () => {}, marcarExcluidos: async () => {},
    gravar: async (tabela, linhas) => { if (tabela === 'sscrop_colheitas') gravados.push(...linhas); return linhas.length; },
    ultimaExecucaoOk: async () => null, datasColheitas: async () => [],
  };
  const sync = criarSincronizador({ api, repo, cfg: { colheitasAtribuidas: { 346818: 30799 } }, logger: {}, cambio: async () => [] });
  await sync.sincronizar();
  assert.deepEqual(gravados.map((l) => [l.id, l.talhao_id]), [[1, 10], [346818, 30799]]);
});

test('gestão à vista: área colhida por talhão, conclusão e produtividade', () => {
  const { montarColheita, nomeCurto } = require('../server/colheita');
  assert.equal(nomeCurto('Pivô 12 TAURA'), 'Pivô 12');
  assert.equal(nomeCurto('Pivô 05 - FM 979'), 'Pivô 5');
  assert.equal(nomeCurto('Talhão Norte'), 'Talhão Norte');
  const t = (id, area, kg, variedades, cargas = 1) => ({
    talhao_id: id, talhao: `Pivô ${id} X`, fazenda: 'F', safra: '25/26', cultura: 'Algodão', area_base: area, producao_kg: kg,
    cargas: kg ? cargas : 0, variedades, unidade: '@',
  });
  const r = montarColheita([
    t(1, 100, 600000, [{ nome: 'A', area: 100 }], 10),                       // concluído: 400 @/ha
    t(2, 50, 90000, [{ nome: 'A', area: 25 }, { nome: 'B', area: 25 }], 2),  // 20 ha colhidos: 300 @/ha
    t(3, 30, 0, [{ nome: 'B', area: 30 }]),                                   // não iniciado
    t(4, 10, 5000, [{ nome: 'B', area: 10 }]),                                // carga sem área informada
  ], [
    { talhao_id: 1, area_colhida: null, concluido: 1 },
    { talhao_id: 2, area_colhida: '20', concluido: 0 },
    { talhao_id: 3, area_colhida: '999', concluido: 0, extra: 'limitado à área do talhão' },
  ]);
  const c = r.culturas[0];
  assert.equal(c.plantado, 190);
  assert.equal(c.colhido, 150);          // 100 + 20 + 30 (limitado)
  assert.equal(c.a_colher, 40);
  assert.equal(c.talhoes_concluidos, 1);
  assert.equal(c.talhoes_sem_area, 1);
  assert.equal(c.produtividade, 306.67); // (600000 + 90000) ÷ 150 ha ÷ 15
  assert.equal(c.produtividade_concluidos, 400);
  const p2 = r.talhoes.find((x) => x.talhao_id === 2);
  assert.equal(p2.talhao, 'Pivô 2');
  assert.equal(p2.situacao, 'em colheita');
  assert.equal(p2.pct_colhido, 40);
  assert.equal(p2.produtividade, 300);
  assert.equal(r.talhoes.find((x) => x.talhao_id === 4).situacao, 'em colheita');
});

const arred2 = (v) => Math.round(v * 100) / 100;

test('contratos de venda: unidades, saldo, preço, recebimento e resumo por produto', () => {
  const { montarContratos, filtrarContratos, unidadeProduto } = require('../server/contratos');
  const { MAPAS } = require('../server/sync');
  assert.deepEqual(unidadeProduto('Caroço de Algodão '), { sigla: 't', kg: 1000 });
  assert.equal(unidadeProduto('Algodão Pluma').sigla, '@');
  assert.equal(unidadeProduto('Soja em Grãos').sigla, 'sc');

  const api = [
    { id: 1, debt_credit_id: 10, product_saled: 'Soja em Grãos', contract_date: '2026-08-28', farm_name: 'Fazenda Prata', crop_name: 'Safra 26/27',
      doc_number: 'A1', person_name: 'Cliente A', original_price: '1237520.0', symbol: 'R$', saled_quantity: '600000.0', delivered_quantity: '150000.0',
      sale_contract_finalized: null, due_date: '2026-12-01', due_date_list: ['2026-11-01', '2026-12-01'], paid_list: [true, false] },
    { id: 2, debt_credit_id: 11, product_saled: 'Soja em Grãos', contract_date: '2026-09-02', farm_name: 'Fazenda Prata', crop_name: 'Safra 26/27',
      doc_number: 'B2', person_name: 'Cliente B', original_price: '126000.0', symbol: 'U$', saled_quantity: '300000.0', delivered_quantity: '0.0',
      sale_contract_finalized: null, due_date: '2027-03-10', due_date_list: ['2027-03-10'], paid_list: [false] },
    { id: 3, debt_credit_id: 12, product_saled: 'Soja em Grãos', contract_date: '2025-05-01', farm_name: 'Fazenda Prata', crop_name: 'Safra 25/26',
      doc_number: 'C3', person_name: 'Cliente C', original_price: '77421.82', symbol: 'R$', saled_quantity: '32779.0', delivered_quantity: '40310.1',
      sale_contract_finalized: true, due_date: '2026-09-17', due_date_list: ['2026-09-17'], paid_list: [true] },
    { id: 4, debt_credit_id: 13, product_saled: 'Soja em Grãos', contract_date: '2025-04-01', farm_name: 'Particular ', crop_name: 'Safra 25/26',
      doc_number: 'D4', person_name: 'Cliente D', original_price: '1178.49', symbol: 'R$', saled_quantity: '1.0', delivered_quantity: '0.0',
      sale_contract_finalized: true, due_date: null, due_date_list: null, paid_list: null },
  ];
  const linhas = api.map(MAPAS.contrato);
  assert.equal(linhas[0].vencimentos, '["2026-11-01","2026-12-01"]');
  assert.equal(linhas[2].finalizado, 1);

  const cotacoes = [
    { codigo: 'PTAX', tipo: 'ptax', vencimento: '2026-12-08', valor: '5.7726', referencia: '2026-12-08' },
    { codigo: 'DOLF27', tipo: 'futuro', vencimento: '2027-01-04', valor: '5.693965', referencia: '2026-12-08' },
    { codigo: 'DOLH27', tipo: 'futuro', vencimento: '2027-03-01', valor: '5.754179', referencia: '2026-12-08' },
    { codigo: 'DOLJ27', tipo: 'futuro', vencimento: '2027-04-01', valor: '5.790689', referencia: '2026-12-08' },
  ];
  const { escolherCotacao } = require('../server/cambio');
  assert.equal(escolherCotacao(cotacoes, '2027-02-26', '2026-12-08').codigo, 'DOLH27', 'primeiro vencimento depois do pagamento');
  assert.equal(escolherCotacao(cotacoes, '2027-03-01', '2026-12-08').codigo, 'DOLH27');
  assert.equal(escolherCotacao(cotacoes, '2026-11-01', '2026-12-08').codigo, 'PTAX', 'pagamento vencido: PTAX');
  assert.equal(escolherCotacao(cotacoes, '2028-01-10', '2026-12-08').codigo, 'DOLJ27', 'além do último: o último');

  const r = montarContratos(linhas, { hoje: '2026-12-08', cotacoes });
  const [a, b] = r.contratos;
  assert.equal(a.id, 2, 'ativos primeiro, do mais recente');
  assert.equal(b.vendido, 10000);
  assert.equal(b.entregue, 2500);
  assert.equal(b.a_entregar, 7500);
  assert.equal(b.pct_entregue, 25);
  assert.equal(b.preco, 123.75);
  assert.equal(b.recebimento, 'em atraso');
  assert.equal(b.parcelas_recebidas, 1);
  assert.equal(a.moeda, 'US$');
  assert.equal(a.preco, 25.2);
  assert.equal(a.recebimento, 'a receber');
  // Parcela de 10/03/2027: o DOLH27 vence antes (01/03); vale o DOLJ27 (01/04).
  assert.equal(a.cotacao.codigo, 'DOLJ27');
  assert.equal(a.valor_brl, 729626.81);
  assert.equal(b.valor_brl, 1237520);

  const c = r.contratos.find((x) => x.id === 3);
  assert.equal(c.entrega, 'entregue');
  assert.equal(c.a_entregar, 0);
  assert.ok(c.entregue_a_mais > 125 && c.entregue_a_mais < 126);
  assert.equal(c.recebimento, 'quitado');
  const d = r.contratos.find((x) => x.id === 4);
  assert.equal(d.vendido, null, 'quantidade 1: contrato lançado só pelo valor');
  assert.equal(d.preco, null);
  assert.equal(d.recebimento, 'à vista');

  assert.deepEqual(r.totais.valores.map((v) => v.moeda), ['R$', 'US$']);
  assert.equal(r.totais.em_atraso, 1);
  assert.equal(r.totais.dolar_em_brl, 729626.81);
  assert.equal(r.totais.valor_brl, 2045747.12);
  // R$ → US$ pela mesma regra: parcela vencida/à vista pela PTAX, futura pelo dólar futuro.
  assert.equal(b.valor_usd, 214378.27, 'R$ 1.237.520 com parcela vencida em 01/12 → PTAX 5,7726');
  assert.equal(r.totais.valor_usd, arred2(126000 + arred2(1237520 / 5.7726) + arred2(77421.82 / 5.7726) + arred2(1178.49 / 5.7726)));
  assert.equal(r.dolar.ptax.valor, 5.7726);
  const soja = r.por_produto[0];
  assert.equal(soja.contratos, 4);
  // 600.000 + 300.000 + 32.779 kg vendidos; entregue a mais no contrato 3 não compensa o que falta nos outros.
  assert.equal(soja.a_entregar, 12500);
  assert.equal(soja.valores.find((v) => v.moeda === 'R$').valor, 1316120.31);

  const clientes = r.por_cliente;
  assert.equal(clientes.length, 4);
  assert.equal(clientes[0].cliente, 'Cliente A', 'maior valor em R$ primeiro');
  assert.equal(clientes[0].em_atraso, 1);
  assert.deepEqual(clientes[0].produtos, [{ produto: 'Soja em Grãos', unidade: 'sc', vendido: 10000, vendido_kg: 600000, entregue: 2500, a_entregar: 7500 }]);
  assert.equal(clientes[0].pct_entregue, 25);
  const clienteB = clientes.find((x) => x.cliente === 'Cliente B');
  assert.equal(clienteB.valor_brl, 729626.81);
  assert.equal(clienteB.valor_usd, 126000);
  assert.equal(clienteB.proximo_vencimento, '2027-03-10');

  assert.equal(filtrarContratos(linhas, {}).length, 2, 'padrão: só ativos');
  assert.equal(filtrarContratos(linhas, { situacao: 'todos', fazenda: 'Fazenda Prata' }).length, 3);
  assert.equal(filtrarContratos(linhas, { situacao: 'todos', safras: ['Safra 25/26'] }).length, 2);
  assert.equal(filtrarContratos(linhas, { situacao: 'todos', busca: 'cliente b' })[0].id, 2);
});

test('filtro padrão dos contratos: produto da cultura plantada', () => {
  const { produtoDaCultura } = require('../server/padrao');
  const produtos = ['Algodão Pluma', 'Caroço de Algodão', 'Feijão em grãos', 'Milho em Grãos', 'Soja em Grãos', 'Sorgo em grãos'];
  assert.equal(produtoDaCultura('Soja em Grãos', produtos), 'Soja em Grãos');
  assert.equal(produtoDaCultura('Algodão', produtos), 'Algodão Pluma');
  assert.equal(produtoDaCultura('Milho', produtos), 'Milho em Grãos');
  assert.equal(produtoDaCultura('Feijão', produtos), 'Feijão em grãos');
  assert.equal(produtoDaCultura('Mix de sementes', produtos), '');
  assert.equal(produtoDaCultura(null, produtos), '');
});

test('sincronização do dia a dia: janela de datas, safras em andamento e excluídos só no escopo', async () => {
  const dia = (dias) => new Date(Date.now() + dias * 864e5).toISOString().slice(0, 10);
  const safras = [
    { id: 1, closed: true, initial_date: '2020-07-01', final_date: '2021-06-30' },
    { id: 2, closed: false, initial_date: dia(-200), final_date: dia(160) },
    { id: 3, closed: false, initial_date: dia(1500), final_date: dia(1860) },
  ];
  const chamadas = [];
  const api = {
    async *paginar(caminho, { params } = {}) { chamadas.push({ caminho, filters: params && params.filters }); },
    listarTudo: async (c) => (c === '/crops' ? safras : []),
  };
  const repo = repoFalso();
  repo.ultimaExecucaoOk = async () => new Date().toISOString(); // completa recente → dia a dia
  repo.datasColheitas = async () => ['2025-01-20']; // romaneio atribuído antigo, já no banco
  const sync = criarSincronizador({ api, repo, cfg: { colheitasAtribuidas: { 346818: 30799 }, janelaDias: 120 },
    logger: {}, cambio: async () => [] });
  await sync.sincronizar();

  const cultivos = chamadas.filter((c) => c.caminho === '/crop_activities').map((c) => c.filters && c.filters.n_crop_id);
  assert.deepEqual(cultivos, [2, undefined], 'só a safra em andamento, mais a chamada sem filtro');
  const moves = chamadas.filter((c) => c.caminho === '/reports/production_moves').map((c) => c.filters);
  assert.deepEqual(moves.map((f) => f.n_type_move), [1, 2], 'tipo 3 pulado: o atribuído é anterior à janela');
  assert.ok(moves.every((f) => f.g_move_date === dia(-120)));
  const exc = (tab) => repo.excluidos.find((e) => e.t === tab);
  assert.deepEqual(exc('sscrop_colheitas').escopo, { sql: 'data >= ?', params: [dia(-120)] });
  assert.equal(exc('sscrop_cultivos').escopo.sql, 'safra_id IN (2)');
  assert.match(exc('sscrop_talhoes').escopo.sql, /safra_id IN \(2\)/);
});

test('carga completa: tipo 3 só no intervalo dos lançamentos atribuídos já conhecidos', async () => {
  const chamadas = [];
  const api = {
    async *paginar(caminho, { params } = {}) { chamadas.push({ caminho, filters: params && params.filters }); },
    listarTudo: async () => [],
  };
  const repo = repoFalso();
  repo.datasColheitas = async () => ['2026-01-20'];
  const sync = criarSincronizador({ api, repo, cfg: { colheitasAtribuidas: { 346818: 30799 } }, logger: {}, cambio: async () => [] });
  await sync.sincronizar({ completa: true });
  const moves = chamadas.filter((c) => c.caminho === '/reports/production_moves').map((c) => c.filters);
  assert.deepEqual(moves, [
    { n_type_move: 1 }, { n_type_move: 2 }, { n_type_move: 3, g_move_date: '2026-01-20', l_move_date: '2026-01-20' },
  ]);
  assert.equal(repo.excluidos.find((e) => e.t === 'sscrop_colheitas').escopo, null);
});

test('corretora: tirada das observações da venda; só nos contratos de algodão em pluma', async () => {
  const { corretoraDe, criarSincronizador } = require('../server/sync');
  const { montarContratos, filtrarContratos } = require('../server/contratos');
  assert.equal(corretoraDe('CTR P41624000 COLHEIMETO DE SENAR 0,2%\r\nU$ 29,00 - CORRETORA: BTG PACTUAL'), 'BTG PACTUAL');
  assert.equal(corretoraDe('corretora:  Agrocorp  .\nOutra linha'), 'AGROCORP');
  assert.equal(corretoraDe('sem corretora informada'), null);
  assert.equal(corretoraDe(null), null);

  // Sincronização: só receitas (C); carga do dia a dia filtra por updated_at.
  const repo = { ...repoFalso(), ultimaExecucaoOk: async (r) => (r === 'corretoras' ? '2026-12-09T10:00:00Z' : null) };
  const api = apiFalsa({
    '/debt_credits': [
      { id: 1, type_dc: 'C', notes: 'CORRETORA: BTG PACTUAL', updated_at: '2026-12-08' },
      { id: 2, type_dc: 'D', notes: 'CORRETORA: NÃO ENTRA', updated_at: '2026-12-08' },
    ],
  });
  const sync = criarSincronizador({ api, repo, logger: {}, cambio: async () => [] });
  await sync.sincronizar({ completa: false });
  assert.deepEqual(repo.tabelas.sscrop_vendas_corretora.map((v) => [v.id, v.corretora]), [[1, 'BTG PACTUAL']]);
  assert.deepEqual(api.chamadas.find((c) => c.caminho === '/debt_credits').filters, { g_updated_at: '2026-12-07' });
  assert.ok(!repo.excluidos.some((e) => e.t === 'sscrop_vendas_corretora')); // dia a dia não marca excluídos

  const linha = (id, cliente, corretora, produto = 'Algodão Pluma') => ({ id, venda_id: id, cliente, corretora, produto, quantidade_vendida: '60000', quantidade_entregue: '0', valor: '1000', moeda: 'R$', finalizado: 0 });
  // Corretora só no algodão em pluma: a da soja (cliente C) não aparece.
  const r = montarContratos([linha(1, 'A', 'BTG PACTUAL'), linha(2, 'A', 'XP'), linha(3, 'B', null), linha(4, 'C', 'UNIQUE', 'Soja em Grãos')], { hoje: '2026-12-09' });
  assert.equal(r.contratos.find((c) => c.id === 3).corretora, null);
  assert.equal(r.contratos.find((c) => c.id === 4).corretora, null);
  assert.equal(r.por_produto[0].corretoras, undefined);
  assert.equal(r.por_cliente.find((c) => c.cliente === 'A').corretoras, undefined);
  // Resumo por corretora: só algodão em pluma; sem corretora fica no fim.
  assert.deepEqual(r.por_corretora.map((c) => [c.corretora, c.contratos, c.clientes]),
    [['BTG PACTUAL', 1, ['A']], ['XP', 1, ['A']], ['(sem corretora)', 1, ['B']]]);
  assert.equal(r.por_corretora[0].produtos[0].vendido_kg, 60000);
  const linhas = [linha(1, 'A', 'BTG PACTUAL'), linha(2, 'A', 'XP'), linha(4, 'C', 'BTG PACTUAL', 'Soja em Grãos')];
  assert.deepEqual(filtrarContratos(linhas, { busca: 'btg' }).map((l) => l.id), [1]);
});

test('resumo financeiro do contrato: valor, SENAR (0,2% ou configurado) e líquido, também em R$', () => {
  const { montarContratos } = require('../server/contratos');
  const base = { id: 1, venda_id: 1, cliente: 'A', produto: 'Soja em Grãos', quantidade_vendida: '600000', quantidade_entregue: '0', finalizado: 0,
    vencimentos: '["2027-03-30"]', recebidos: '[false]' };
  const r = montarContratos([{ ...base, valor: '1603700', moeda: 'R$' }], { hoje: '2026-12-09' });
  assert.deepEqual(r.contratos[0].financeiro, { senar_pct: 0.2, valor: 1603700, senar: 3207.4, liquido: 1600492.6, valor_brl: 1603700, senar_brl: 3207.4, liquido_brl: 1600492.6 });
  assert.deepEqual(r.contratos[0].lista_parcelas, [{ data: '2027-03-30', recebida: false }]);
  const cotacoes = [{ codigo: 'PTAX', tipo: 'ptax', valor: '5', referencia: '2026-12-08' }];
  const d = montarContratos([{ ...base, valor: '290000', moeda: 'U$', vencimentos: null, recebidos: null }], { hoje: '2026-12-09', cotacoes, senarPct: 1 });
  assert.equal(d.contratos[0].financeiro.senar, 2900);
  assert.equal(d.contratos[0].financeiro.liquido, 287100);
  assert.equal(d.contratos[0].financeiro.liquido_brl, 1435500);
  const { lerConfig } = require('../server/config');
  assert.equal(lerConfig({ api: {}, env: { SSCROP_SENAR_PCT: '' } }).senarPct, 0.2);
  assert.equal(lerConfig({ api: {}, env: { SSCROP_SENAR_PCT: '1,5' } }).senarPct, 1.5);
});

test('gestão à vista: filtro por variedade (só a parte dela) e por talhão', () => {
  const { montarColheita } = require('../server/colheita');
  const t = (id, area, kg, variedades) => ({
    talhao_id: id, talhao: `Pivô ${id}`, fazenda: 'F', safra: '26/27', cultura: 'Soja', area_base: area, producao_kg: kg,
    cargas: kg ? 1 : 0, variedades,
  });
  const talhoes = [
    t(1, 100, 360000, [{ nome: 'A', area: 100 }]),
    t(2, 50, 0, [{ nome: 'A', area: 25 }, { nome: 'B', area: 25 }]),
    t(3, 40, 0, [{ nome: 'B', area: 40 }]),
  ];
  const registros = [{ talhao_id: 1, area_colhida: null, concluido: 1 }];
  const tudo = montarColheita(talhoes, registros);
  assert.equal(tudo.culturas[0].plantado, 190);

  const a = montarColheita(talhoes, registros, { variedade: 'A' });
  assert.deepEqual(a.talhoes.map((x) => x.talhao_id).sort(), [1, 2]);
  assert.equal(a.culturas[0].plantado, 125);           // 100 + metade do talhão 2
  assert.deepEqual(a.variedades.map((v) => v.variedade), ['A']);

  // Pivô: talhões separados na SSCrop com o mesmo nome curto entram juntos, com todas as variedades.
  const pivo = montarColheita([
    { ...talhoes[0], talhao: 'Pivô 06 CZ 47B91', variedades: [{ nome: 'CZ', area: 100 }] },
    { ...talhoes[2], talhao: 'Pivô 6 OLIMPO', variedades: [{ nome: 'OLIMPO', area: 40 }] },
    { ...talhoes[1], talhao: 'Pivô 16', variedades: [{ nome: 'CZ', area: 50 }] },
  ], registros, { pivo: 'Pivô 6', pivoFazenda: 'F' });
  assert.deepEqual(pivo.variedades.map((v) => v.variedade).sort(), ['CZ', 'OLIMPO']);
  assert.equal(pivo.culturas[0].plantado, 140);

  const so3 = montarColheita(talhoes, registros, { talhao: 3 });
  assert.deepEqual(so3.talhoes.map((x) => x.talhao_id), [3]);
  assert.equal(so3.culturas[0].plantado, 40);
  assert.deepEqual(so3.variedades.map((v) => v.variedade), ['B']);
});

test('contratos: lançamentos com o mesmo nº, cliente e produto dividem as entregas', () => {
  const { compensarEntregas, montarContratos } = require('../server/contratos');
  const l = (id, data, vendido, entregue, extra = {}) => ({ id, venda_id: id, documento: '250626', cliente: 'Farmotec', produto: 'Caroço de Algodão',
    data_contrato: data, quantidade_vendida: String(vendido), quantidade_entregue: String(entregue), valor: '1000', moeda: 'R$', finalizado: 0, ...extra });
  const linhas = compensarEntregas([l(1, '2026-07-14', 4000000, 4091020), l(2, '2026-11-18', 91020, 0), l(3, '2026-07-01', 5000, 0, { documento: 'OUTRO', cliente: 'Outro' })]);
  const r = montarContratos(linhas, { hoje: '2026-12-10' });
  const c = Object.fromEntries(r.contratos.map((x) => [x.id, x]));
  assert.equal(c[1].a_entregar, 0);
  assert.equal(c[1].entregue_a_mais, 0);
  assert.equal(c[2].a_entregar, 0);
  assert.equal(c[2].entregue, 91.02);
  assert.equal(c[2].entrega_compartilhada, 2);
  assert.equal(c[3].entrega_compartilhada, 0);
  assert.equal(r.por_cliente.find((x) => x.cliente === 'Farmotec').produtos[0].a_entregar, 0);
  // Falta entregar: fica no lançamento mais novo.
  const falta = montarContratos(compensarEntregas([l(1, '2026-07-14', 4000000, 3000000), l(2, '2026-11-18', 91020, 0)]), { hoje: '2026-12-10' });
  assert.deepEqual(falta.contratos.map((x) => [x.id, x.a_entregar]).sort(), [[1, 1000], [2, 91.02]]);
  // Lançamento só pelo valor (quantidade 1) não recebe a sobra.
  const soValor = montarContratos(compensarEntregas([l(1, '2023-09-26', 6000000, 6065180), l(2, '2024-02-29', 1, 0)]), { hoje: '2026-12-10' });
  const sv = Object.fromEntries(soValor.contratos.map((x) => [x.id, x]));
  assert.equal(sv[2].entregue, 0);
  assert.equal(sv[1].entregue_a_mais, 65.18);
});

test('contratos: filtro por clique no cliente e na corretora (só algodão em pluma; "(sem corretora)")', () => {
  const { filtrarContratos } = require('../server/contratos');
  const l = (id, cliente, produto, corretora = null) => ({ id, cliente, produto, corretora, finalizado: 0 });
  const linhas = [l(1, 'Cofco ', 'Algodão Pluma', 'KUHN'), l(2, 'Cofco', 'Soja em Grãos', 'KUHN'), l(3, 'Eisa', 'Algodão Pluma'), l(4, 'Eisa', 'Soja em Grãos')];
  assert.deepEqual(filtrarContratos(linhas, { cliente: 'Cofco' }).map((x) => x.id), [1, 2]);
  assert.deepEqual(filtrarContratos(linhas, { corretora: 'KUHN' }).map((x) => x.id), [1]);
  assert.deepEqual(filtrarContratos(linhas, { corretora: '(sem corretora)' }).map((x) => x.id), [3]);
});

test('notas de compra: itens do XML e da lista, notas que entram, extrato por produto', () => {
  const { itensDoXml, itensDaLista, notaNfe, notaNfse, itemServico, montarExtrato, filtrarLinhas } = require('../server/notas');
  const xml = '<nfeProc><NFe><infNFe><det nItem="1"><prod><cProd>127920</cProd><xProd>LUVA VAQUETA &amp; CIA</xProd><NCM>42032900</NCM>'
    + '<CFOP>5102</CFOP><uCom>PR</uCom><qCom>2.0000</qCom><vUnCom>24.6000000000</vUnCom><vProd>49.20</vProd><vDesc>4.92</vDesc></prod>'
    + '<imposto><vTotTrib>1</vTotTrib></imposto></det><det nItem="2"><prod><cProd>9</cProd><xProd>BOTA</xProd><uCom>UN</uCom>'
    + '<qCom>1.0000</qCom><vUnCom>52.4</vUnCom><vProd>52.40</vProd></prod></det></infNFe></NFe></nfeProc>';
  const x = itensDoXml(xml);
  assert.equal(x.length, 2);
  assert.deepEqual([x[0].descricao, x[0].codigo, x[0].ncm, x[0].unidade, x[0].quantidade, x[0].valor_unitario, x[0].valor_total],
    ['LUVA VAQUETA & CIA', '127920', '42032900', 'PR', 2, 24.6, 44.28]);
  assert.equal(x[1].desconto, 0);

  const l = itensDaLista('[["OLEO DIESEL","L","5000.0000","33750.00",null,"1202"],["X","UN","2","10","1",null,null,"7","5102"]]');
  assert.deepEqual([l[0].n_item, l[0].valor_unitario, l[0].valor_total, l[1].n_item, l[1].valor_total], [1, 6.75, 33750, 7, 9]);

  const base = { id: 1, nfe_number: '10', emission_date: '2026-12-01T10:00:00-03:00', total_price: '100', person_br: { name: 'Forn' }, nfe_issuer: { issuer_name: 'Tomas' } };
  assert.equal(notaNfe({ ...base, status_sefaz: 'autorizada' }).chave, 'nfe-1');
  assert.equal(notaNfe({ ...base, status_sefaz: 'cancelada' }), null);
  assert.equal(notaNfe({ ...base, status_sefaz: 'autorizada', recipient_manifestation: 'desconhecimento' }), null);
  assert.equal(notaNfe({ ...base, status_sefaz: 'autorizada', archivied: '2026-12-02' }).arquivada, 1);
  const s = { id: 5, emission_date: '2026-12-09', service_value: '2249.0', liquid_value: '2200', razao_social: 'HOTEL', cnpj_prestador: '333', nfe_issuer: { cpf_cnpj: '043' }, service_description: 'hospedagem' };
  const ns = notaNfse(s);
  assert.equal(ns.valor_total, '2200');
  assert.equal(notaNfse({ ...s, cnpj_prestador: '043' }), null); // prestada: é venda
  assert.equal(notaNfse({ ...s, status_sefaz: 'cancelada' }), null);
  assert.equal(itemServico(s, ns).valor_total, 2200);

  const linha = (nota, data, forn, desc, qtd, unit, extra = {}) => ({ nota_chave: nota, emissao: data, numero: nota, fornecedor: forn, destinatario: 'Tomas',
    descricao: desc, unidade: 'L', quantidade: String(qtd), valor_unitario: String(unit), valor_total: String(qtd * unit), tipo: 'nfe', arquivada: 0, xml_status: 'ok', ...extra });
  const linhas = [linha('a', '2026-11-01', 'Posto A', 'OLEO DIESEL', 1000, 6), linha('b', '2026-12-01', 'Posto B', 'Óleo  diesel', 500, 7.5),
    linha('c', '2026-12-02', 'Loja', 'LUVA', 2, 24.6, { arquivada: 1 })];
  const e = montarExtrato(filtrarLinhas(linhas, {}));
  assert.equal(e.produtos.length, 1);           // arquivada fora; "Óleo  diesel" = "OLEO DIESEL"
  assert.equal(e.produtos[0].quantidade, 1500);
  assert.equal(e.produtos[0].valor_total, 9750);
  assert.equal(e.produtos[0].valor_unitario, 6.5);
  assert.deepEqual([e.produtos[0].menor_unitario, e.produtos[0].maior_unitario, e.produtos[0].ultima_compra.valor_unitario], [6, 7.5, 7.5]);
  assert.equal(montarExtrato(filtrarLinhas(linhas, { arquivadas: true })).totais.notas, 3);
  assert.equal(montarExtrato(filtrarLinhas(linhas, { fornecedor: 'Posto B' })).totais.valor_total, 3750);
});

test('catálogo de materiais: classifica pelo NCM e pela descrição (sugestão), os dois juntos e serviços', () => {
  const { indexar, classificar, palavras } = require('../server/catalogo');
  const cat = indexar({
    grupos: [['FILTROS', 'OFICINA GERAL'], ['PECAS E ACESSORIOS', 'OFICINA GERAL'], ['INSETICIDA', 'INSUMOS'], ['CANTINA', 'MATERIAL DE USO E CONSUMO'],
      ['FRETES DIRETOS', 'SERVICOS'], ['SEMENTES', 'SEMENTES']],
    itens: [
      ['F1', 'FILTRO DE OLEO MOTOR', 0, '84212300'], ['F2', 'FILTRO DE COMBUSTIVEL', 0, '84212300'], ['F3', 'ELEMENTO FILTRANTE AR', 0, '84213100'],
      ['P1', 'PARAFUSO SEXTAVADO', 1, '73181500'], ['P2', 'ROLAMENTO DE ESFERAS', 1, '84821010'], ['P3', 'CORREIA DENTADA', 1, '84212300'],
      ['I1', 'ABAMECTINA NORTOX', 2, '38089199'], ['C1', 'SALSICHA KG', 3, ''],
    ],
  });
  assert.ok(palavras('PARAF SEXT 1/2').includes('~PARA'));

  // NCM e descrição concordam
  const a = classificar({ descricao: 'FILTRO OLEO WP12308', ncm: '84212300', tipo: 'nfe' }, cat);
  assert.equal(a.grupo, 'FILTROS');
  assert.equal(a.tipo, 'OFICINA GERAL');
  assert.equal(a.fonte, 'ncm+descricao');
  assert.equal(a.ncm.itens, 3); // 2 filtros + 1 correia com o mesmo NCM
  assert.equal(a.ncm.base, 'tabela+planilha'); // 8421.23 é filtro pela tabela NCM, e a planilha confirma
  assert.equal(a.ncm.confianca, 0.93);

  // sem NCM: só a sugestão pela descrição (abreviação pelo começo da palavra)
  const b = classificar({ descricao: 'PARAF SEXTAVADO 5/8', ncm: null, tipo: 'nfe' }, cat);
  assert.equal(b.grupo, 'PECAS E ACESSORIOS');
  assert.equal(b.fonte, 'descricao');
  assert.equal(b.descricao.parecido.codigo, 'P1');
  assert.equal(b.ncm, null);

  // só o NCM (descrição sem nada parecido); NCM de 6 dígitos quando o de 8 não existe
  const c = classificar({ descricao: 'XPTO 123', ncm: '38089190', tipo: 'nfe' }, cat);
  assert.equal(c.grupo, 'INSETICIDA');
  assert.equal(c.fonte, 'ncm');
  assert.equal(c.ncm.nivel, 6);

  // serviço: palavra-chave; sem nada → serviços sem grupo; produto sem nada → sem classificação
  assert.equal(classificar({ descricao: 'FRETE DE ALGODAO EM PLUMA', tipo: 'nfse' }, cat).grupo, 'FRETES DIRETOS');
  assert.deepEqual(
    (({ grupo, tipo }) => ({ grupo, tipo }))(classificar({ descricao: 'SERVICO DE APOIO', tipo: 'nfse' }, cat)),
    { grupo: 'SERVICOS (SEM GRUPO)', tipo: 'SERVICOS' },
  );
  const d = classificar({ descricao: 'ZZZ', ncm: null, tipo: 'nfe' }, cat);
  assert.equal(d.grupo, 'SEM CLASSIFICACAO');
  assert.equal(d.fonte, null);
  // a tabela NCM vem antes da estatística da planilha: 1 item cadastrado com NCM errado não arrasta os outros
  // (TURFA com 0601.20.00, que é de mudas e plantas: as mudas não vão para Adubos)
  const cat2 = indexar({ grupos: [['ADUBOS FERTILIZANTES', 'FERTILIZANTES/CORRETIVOS'], ['PLANTAS/ANIMAIS', 'MATERIAL DE USO E CONSUMO'], ['PECAS E ACESSORIOS', 'OFICINA GERAL'], ['MATERIAL ELETRICO', 'OFICINA GERAL']],
    itens: [['T1', 'TURFA PENEIRADA', 0, '06012000'], ...Array.from({ length: 12 }, (_, i) => [`P${i}`, `PECA ${i}`, 2, '85365090'])] });
  const muda = classificar({ descricao: 'PALMEIRA AZUL', ncm: '06012000', tipo: 'nfe' }, cat2);
  assert.deepEqual([muda.grupo, muda.ncm.base, muda.ncm.planilha.grupo, muda.ncm.planilha.itens], ['PLANTAS/ANIMAIS', 'tabela', 'ADUBOS FERTILIZANTES', 1]);
  // sem a regra, 1 item em 1 não decide sozinho (amostra pequena)
  assert.ok(classificar({ descricao: 'XYZ', ncm: '06012000', tipo: 'nfe' }, indexar({ grupos: [['ADUBOS FERTILIZANTES', 'X']],
    itens: [['T1', 'TURFA', 0, '06012000']] })).grupo === 'SEM CLASSIFICACAO');
  // muitos itens da planilha com NCM de outra coisa (12 "peças" com NCM de macacão, 6211): a tabela NCM vence assim mesmo
  const cat3 = indexar({ grupos: [['EPI/UNIFORMES/SEGUR', 'MATERIAL DE USO E CONSUMO'], ['PECAS E ACESSORIOS', 'OFICINA GERAL']],
    itens: Array.from({ length: 12 }, (_, i) => [`P${i}`, `PECA ${i}`, 1, '62112000']) });
  const macacao = classificar({ descricao: 'MACACAO PRIME', ncm: '62112000', tipo: 'nfe' }, cat3);
  assert.deepEqual([macacao.ncm.grupo, macacao.ncm.base, macacao.ncm.diverge, macacao.ncm.planilha.itens], ['EPI/UNIFORMES/SEGUR', 'tabela', true, 12]);
  // posição ambígua (8536: relé de veículo é peça): sem regra, a planilha decide
  assert.equal(classificar({ descricao: 'RELE AUXILIAR', ncm: '85365090', tipo: 'nfe' }, cat2).ncm.base, 'planilha');
  // semente pela descrição, mesmo sem itens no cadastro
  assert.equal(classificar({ descricao: 'SEM ALGODAO 2111 B3RF', tipo: 'nfe' }, cat).grupo, 'SEMENTES');
});

test('notas de compra: extrato analítico nota a nota, resumo e filtro pela classificação', () => {
  const { montarExtrato, montarAnalitico, filtrarLinhas } = require('../server/notas');
  const cl = (grupo, tipo) => ({ grupo, tipo, fonte: 'ncm' });
  const base = { tipo: 'nfe', fornecedor: 'F', destinatario: 'D', arquivada: 0, xml_status: 'ok', fonte: 'xml' };
  const linhas = [
    { ...base, nota_chave: 'nfe-1', numero: '10', emissao: '2026-10-01', valor_nota: '150', n_item: 2, descricao: 'PARAFUSO', unidade: 'UN', quantidade: '10', valor_unitario: '5', valor_total: '50', classificacao: cl('PECAS', 'OFICINA') },
    { ...base, nota_chave: 'nfe-1', numero: '10', emissao: '2026-10-01', valor_nota: '150', n_item: 1, descricao: 'FILTRO', unidade: 'UN', quantidade: '1', valor_unitario: '100', valor_total: '100', classificacao: cl('FILTROS', 'OFICINA') },
    { ...base, nota_chave: 'nfe-2', numero: '11', emissao: '2026-11-01', valor_nota: '30', n_item: 1, descricao: 'ARROZ', unidade: 'KG', quantidade: '6', valor_unitario: '5', valor_total: '30', classificacao: cl('CANTINA', 'USO E CONSUMO') },
  ];
  const a = montarAnalitico(linhas);
  assert.deepEqual(a.map((n) => n.numero), ['11', '10']); // mais recente primeiro
  assert.deepEqual(a[1].itens.map((i) => [i.n_item, i.descricao, i.grupo]), [[1, 'FILTRO', 'FILTROS'], [2, 'PARAFUSO', 'PECAS']]);
  assert.equal(a[1].valor_itens, 150);

  const e = montarExtrato(linhas);
  assert.deepEqual(e.classificacao.map((t) => [t.tipo, t.valor_total, t.grupos.map((g) => g.grupo)]),
    [['OFICINA', 150, ['FILTROS', 'PECAS']], ['USO E CONSUMO', 30, ['CANTINA']]]);
  assert.equal(e.produtos.find((p) => p.produto === 'FILTRO').classificacao.grupo, 'FILTROS');

  assert.equal(filtrarLinhas(linhas, { categoria: 'OFICINA' }).length, 2);
  const soPecas = montarAnalitico(filtrarLinhas(linhas, { grupo: 'PECAS' }));
  assert.equal(soPecas.length, 1);
  assert.equal(soPecas[0].valor_itens, 50); // só os itens do filtro
  assert.equal(soPecas[0].valor_nota, 150);
});

test('catálogo: classificação manual passa na frente e vale pela descrição (sem acento, maiúscula)', () => {
  const { indexar, classificar, chaveDescricao } = require('../server/catalogo');
  const cat = indexar({ grupos: [['FILTROS', 'OFICINA GERAL'], ['CANTINA', 'MATERIAL DE USO E CONSUMO']], itens: [['F1', 'FILTRO DE OLEO', 0, '84212300']] });
  assert.equal(chaveDescricao('  Café  em pó - 500g '), 'CAFE EM PO 500G');
  const manuais = new Map([[chaveDescricao('Café em pó 500g'), { grupo: 'CANTINA', por: 'Ana', em: '2026-12-10T10:00:00Z' }]]);
  const a = classificar({ descricao: 'CAFE EM PO 500G', tipo: 'nfe' }, cat, manuais);
  assert.deepEqual([a.grupo, a.tipo, a.fonte, a.manual.por], ['CANTINA', 'MATERIAL DE USO E CONSUMO', 'manual', 'Ana']);
  // sem manual continua a automática; grupo manual que sumiu do catálogo é ignorado
  assert.equal(classificar({ descricao: 'FILTRO DE OLEO', ncm: '84212300', tipo: 'nfe' }, cat, manuais).fonte, 'ncm+descricao');
  const velho = new Map([[chaveDescricao('FILTRO DE OLEO'), { grupo: 'NAO EXISTE' }]]);
  assert.equal(classificar({ descricao: 'FILTRO DE OLEO', ncm: '84212300', tipo: 'nfe' }, cat, velho).grupo, 'FILTROS');
});

test('contratos: lançado na SSCrop já sem o SENAR volta ao valor de contrato; lançado bruto fica igual', () => {
  const { calcularContrato, lancadoLiquido } = require('../server/contratos');
  const base = { id: 1, produto: 'Caroço de Algodão', moeda: 'R$', quantidade_entregue: '0', finalizado: 0, vencimentos: '[]', recebidos: '[]' };
  // ICOL: 480,8 t por R$ 419.858,60 (R$ 873,25/t) = R$ 420.700,00 (R$ 875,00/t) menos 0,2%
  const icol = calcularContrato({ ...base, quantidade_vendida: '480800', valor: '419858.6', observacoes: 'CTR ICOL-13/2026 RETENCAO 0,2 SENAR' }, { hoje: '2026-12-10' });
  assert.equal(icol.senar_ja_descontado, true);
  assert.equal(icol.valor, 420700);
  assert.equal(icol.valor_lancado, 419858.6);
  assert.equal(icol.preco, 875);
  assert.equal(icol.financeiro.liquido, 419858.6);
  // Rv: R$ 900,00/t lançado bruto, mesmo com "Retenção de SENAR" na observação
  const rv = calcularContrato({ ...base, quantidade_vendida: '47100', valor: '42390', observacoes: 'Retenção de SENAR 0,2%' }, { hoje: '2026-12-10' });
  assert.equal(rv.senar_ja_descontado, false);
  assert.equal(rv.valor, 42390);
  assert.equal(rv.preco, 900);
  // sem SENAR na observação, nada muda
  assert.equal(lancadoLiquido({ valor: 419858.6, quantidade: 480.8, notas: 'CTR ICOL', senarPct: 0.2 }), false);
  // soja em sc: 28.880 kg (481,33 sc) por R$ 70.614,49 = R$ 147,00/sc bruto
  assert.equal(lancadoLiquido({ valor: 70614.49, quantidade: 28880 / 60, notas: 'RETENCAO DE SENAR 0,2% (R$ 147,00/SC)', senarPct: 0.2 }), true);
});

test('contratos: baixado no financeiro (moeda da venda e R$), a receber e sem dólar quando não há venda em dólar', () => {
  const { calcularContrato, montarContratos } = require('../server/contratos');
  const base = { produto: 'Soja em Grãos', quantidade_entregue: '0', finalizado: 0, vencimentos: '[]', recebidos: '[]', quantidade_vendida: '600000' };
  const cot = [{ codigo: 'DOLF27', tipo: 'futuro', vencimento: '2027-10-01', valor: '5.8', referencia: '2026-12-10' }];
  const us = calcularContrato({ ...base, id: 1, moeda: 'U$', valor: '881840', baixado: '442941.47', baixado_brl: '2483351.37', a_receber: '438898.53', ultima_baixa: '2026-11-30' },
    { hoje: '2026-12-10', cotacoes: cot });
  assert.deepEqual([us.baixado, us.baixado_brl, us.a_receber, us.a_receber_brl, us.pct_baixado, us.ultima_baixa],
    [442941.47, 2483351.37, 438898.53, 2545611.47, 50.2, '2026-11-30']);
  const semFin = calcularContrato({ ...base, id: 2, moeda: 'R$', valor: '100' }, { hoje: '2026-12-10' });
  assert.equal(semFin.baixado, null);

  const linhas = [{ ...base, id: 3, moeda: 'R$', valor: '1000', baixado: '400', baixado_brl: '400', a_receber: '600', cliente: 'A' }];
  const r = montarContratos(linhas, { hoje: '2026-12-10' });
  assert.equal(r.totais.tem_dolar, false);
  assert.equal(r.totais.baixado_brl, 400);
  assert.equal(r.totais.a_receber_brl, 600);
  assert.equal(r.por_produto[0].baixado_brl, 400);
  assert.equal(r.por_cliente[0].baixado_brl, 400);
  assert.equal(montarContratos([...linhas, { ...linhas[0], id: 4, moeda: 'U$' }], { hoje: '2026-12-10', cotacoes: cot }).totais.tem_dolar, true);
});

test('compras: classificação na ordem de/para → SSCrop (na estrutura da planilha) → histórico → NCM → planilha', () => {
  const { classificarLinhas, sscropDasLinhas, arvoreCompleta } = require('../server/classificacao');
  const { indexar } = require('../server/catalogo');
  const cat = indexar({ grupos: [['FILTROS', 'OFICINA GERAL'], ['PECAS E ACESSORIOS', 'OFICINA GERAL'], ['COMBUSTIVEIS', 'COMBUSTIVEIS E LUBRIFICANTES']],
    itens: [['F1', 'FILTRO DE OLEO', 0, '84212300'], ['P1', 'PARAFUSO SEXTAVADO', 1, '73181500']] });
  const tipos = new Map([
    [1, { nome: 'Despesas Fazenda', categoria_id: null, e_categoria: true, tipo_dc: 'D', ativo: true }],
    [2, { nome: 'Peças e Oficina', categoria_id: 1, e_categoria: false, tipo_dc: 'D', ativo: true }],
    [3, { nome: 'Combustível', categoria_id: 1, e_categoria: false, tipo_dc: 'D', ativo: true }],
    [4, { nome: 'Despesas Não Operacionais', categoria_id: null, e_categoria: true, tipo_dc: 'D', ativo: true }],
    [5, { nome: 'Doação/Brindes', categoria_id: 4, e_categoria: false, tipo_dc: 'D', ativo: true }],
  ]);
  const l = (nota, n, descricao, valor, ncm = null) => ({ nota_chave: nota, n_item: n, descricao, valor_total: String(valor), ncm, tipo: 'nfe' });
  const linhas = [
    l('nfe-1', 1, 'FILTRO OLEO WP', 100, '84212300'), l('nfe-1', 2, 'PARAFUSO M8', 50),
    l('nfe-2', 1, 'FILTRO OLEO WP', 90, '84212300'), // sem despesa: histórico da nfe-1
    l('nfe-3', 1, 'PARAF SEXTAVADO', 10), // sem nada: planilha pela descrição
    l('nfe-4', 1, 'OLEO DIESEL S10', 700), l('nfe-4', 2, 'ARLA', 300), // lançamento com 2 tipos, pelo valor
    l('nfe-5', 1, 'PARAFUSO M8', 5), // de/para à mão
    l('nfe-6', 1, 'CESTA NATALINA', 80), // SSCrop sem lugar na planilha e nada na planilha
  ];
  const despesas = new Map([
    ['nfe-1', [{ id: 10, observacao: 'COMPRA DE PEÇAS', itens: [{ tipo_id: 2, quantidade: 1, valor: 150 }] }]],
    ['nfe-4', [{ id: 11, observacao: null, itens: [{ tipo_id: 3, quantidade: 1, valor: 700 }, { tipo_id: 2, quantidade: 1, valor: 300 }] }]],
    ['nfe-6', [{ id: 12, observacao: null, itens: [{ tipo_id: 5, quantidade: 1, valor: 80 }] }]],
  ]);
  const dePara = new Map([['PARAFUSO M8', { categoria: 'Oficina geral', grupo: 'Peças e acessórios', por: 'Ana' }]]);
  const r = classificarLinhas(linhas, { despesas, tipos, dePara, cat, rec: null }).map((x) => x.classificacao);
  const v = (c) => [c.tipo, c.grupo, c.fonte];
  const pecas = ['Oficina geral', 'Peças e acessórios'];
  // "Despesas Fazenda > Peças e Oficina" da SSCrop → Oficina geral > Peças e acessórios da planilha
  assert.deepEqual(v(r[0]), [...pecas, 'sscrop']);
  assert.deepEqual([r[0].sscrop.categoria, r[0].sscrop.subcategoria], ['Despesas Fazenda', 'Peças e Oficina']); // o nome da SSCrop fica à vista
  assert.equal(r[0].sscrop.observacao, 'COMPRA DE PEÇAS');
  assert.deepEqual([r[0].ncm.tipo, r[0].ncm.grupo], ['Oficina geral', 'Filtros']); // o NCM continua no cruzamento
  assert.equal(r[0].ncm_item, '84212300');
  assert.deepEqual(v(r[1]), [...pecas, 'manual']); // de/para passa na frente
  assert.deepEqual(v(r[2]), [...pecas, 'historico']);
  assert.equal(r[2].historico.notas, 1);
  assert.deepEqual(v(r[3]), [...pecas, 'descricao']);
  assert.deepEqual(v(r[4]), ['Combustíveis e lubrificantes', 'Combustíveis', 'sscrop']);
  assert.deepEqual(v(r[5]), [...pecas, 'sscrop']);
  assert.deepEqual(v(r[6]), [...pecas, 'manual']);
  assert.deepEqual(v(r[7]), ['Outros (SSCrop)', 'Despesas não operacionais', 'sscrop']);
  assert.equal(sscropDasLinhas([linhas[0]], [], tipos).size, 0); // sem despesa: nada
  const arv = arvoreCompleta(tipos, cat);
  assert.deepEqual(arv.map((t) => t.tipo), ['Combustíveis e lubrificantes', 'Oficina geral', 'Serviços', 'Outros (SSCrop)', 'SEM CLASSIFICACAO']);
  assert.deepEqual(arv[1].grupos, ['Filtros', 'Peças e acessórios']);
  assert.deepEqual(arv[3].grupos, ['Despesas não operacionais']);
});

test('compras: estrutura da planilha — SSCrop encaixada, inativos fora, escrita em "sentence case"', () => {
  const { daSscrop, daPlanilha, formatar, inativo } = require('../server/categorias');
  const { classificarLinhas, arvoreCompleta } = require('../server/classificacao');
  const { indexar } = require('../server/catalogo');
  const tipoDe = new Map([['ADUBOS FERTILIZANTES', 'FERTILIZANTES/CORRETIVOS'], ['CORRETIVOS', 'FERTILIZANTES/CORRETIVOS'], ['INSETICIDA', 'INSUMOS'],
    ['PECAS E ACESSORIOS', 'OFICINA GERAL'], ['FRETES COMERCIAL', 'SERVICOS'], ['FRETES DIRETOS', 'SERVICOS']]);
  const td = (g) => tipoDe.get(g) || null;
  const nomes = (x) => x && [x.categoria, x.subcategoria];
  assert.deepEqual(nomes(daSscrop('Fertilizantes', 'Mol 15', td)), ['Fertilizantes e corretivos', 'Adubos e fertilizantes']);
  assert.deepEqual(nomes(daSscrop('Fertilizantes', 'Gesso Agrícola', td)), ['Fertilizantes e corretivos', 'Corretivos']);
  assert.deepEqual(nomes(daSscrop('Inseticidas', 'Engeo Pleno', td)), ['Insumos', 'Inseticida']);
  assert.deepEqual(nomes(daSscrop('Despesas Fazenda', 'Peças e Oficina', td)), ['Oficina geral', 'Peças e acessórios']);
  assert.deepEqual(nomes(daSscrop('Fretes', 'Frete Produção', td)), ['Serviços', 'Fretes comerciais']);
  assert.equal(daSscrop('Máquinas', 'TRATOR AGRÍCOLA STEIGER 420', td), null); // centro de custo: não decide
  tipoDe.set('ITENS ATIVO FIXO', 'ATIVO IMOBILIZADO');
  assert.deepEqual(nomes(daSscrop('Investimentos', 'Máquinas', td)), ['Ativo imobilizado', 'Itens do ativo fixo']);
  assert.equal(daSscrop('Máquinas', 'Pá carregadeira', td), null);
  // nomes da planilha por extenso; grupos repetidos viram um só
  assert.deepEqual(nomes(daPlanilha('MATERIAL DE USO E CONSUMO', 'CANTINA')), ['Material de uso e consumo', 'Cantina e refeitório']);
  assert.deepEqual(nomes(daPlanilha('MATERIAL DE USO E CONSUMO', 'REFEITORIO/ALIMENTACAO')), ['Material de uso e consumo', 'Cantina e refeitório']);
  assert.deepEqual(nomes(daPlanilha('SERVICOS', 'SERV. IMPO/TAXAS/MULT')), ['Serviços', 'Impostos, taxas e multas']);
  assert.equal(formatar('PECAS E ACESSORIOS'), 'Peças e acessórios');
  assert.equal(formatar('Manutenção de Máquinas'), 'Manutenção de máquinas');
  assert.equal(formatar('DEFENSIVO 974GLT EPI'), 'Defensivo 974GLT EPI');
  // inativos não se usam: a nota cai para o NCM/planilha
  assert.ok(inativo('Lubrificante - INATIVO'));
  const tipos = new Map([
    [1, { nome: 'Lubrificante - INATIVO', categoria_id: null, e_categoria: true, tipo_dc: 'D', ativo: true }],
    [2, { nome: 'Óleo motor', categoria_id: 1, e_categoria: false, tipo_dc: 'D', ativo: true }],
  ]);
  const cat = indexar({ grupos: [['LUBRIFICANTES', 'COMBUSTIVEIS E LUBRIFICANTES']], itens: [['L1', 'OLEO LUBRIFICANTE 15W40', 0, '27101932']] });
  const linhas = [{ nota_chave: 'nfe-1', n_item: 1, descricao: 'OLEO 15W40 BALDE', valor_total: '100', ncm: '27101932', tipo: 'nfe' }];
  const despesas = new Map([['nfe-1', [{ id: 1, itens: [{ tipo_id: 2, valor: 100 }] }]]]);
  const [c] = classificarLinhas(linhas, { despesas, tipos, cat, rec: null }).map((x) => x.classificacao);
  assert.equal(c.sscrop, null);
  assert.deepEqual([c.tipo, c.grupo], ['Combustíveis e lubrificantes', 'Lubrificantes']);
  assert.match(c.fonte, /^ncm/);
  assert.ok(!arvoreCompleta(tipos, cat).some((t) => t.grupos.some((g) => /inativ/i.test(g))));
});

test('compras: receituário agronômico (Agrofit) para os químicos, validado com a planilha', () => {
  const rec = require('../server/receituario');
  const { importar } = require('../scripts/importar-agrofit');
  const { classificarLinhas } = require('../server/classificacao');
  const { indexar } = require('../server/catalogo');
  // CSV do Mapa: uma linha por produto × cultura × praga; marcas separadas por ";" entre aspas
  const csv = 'NR_REGISTRO;MARCA_COMERCIAL;FORMULACAO;INGREDIENTE_ATIVO;TITULAR_DE_REGISTRO;CLASSE;MODO_DE_ACAO;CULTURA;SITUACAO\n'
    + '1;Engeo Pleno S;ZC - Suspensão de Encapsulado;Lambda-cialotrina (106 g/L) + Tiametoxam (141 g/L);Syngenta;Inseticida;sistêmico;Soja;TRUE\n'
    + '1;Engeo Pleno S;ZC - Suspensão de Encapsulado;Lambda-cialotrina (106 g/L) + Tiametoxam (141 g/L);Syngenta;Inseticida;sistêmico;Milho;TRUE\n'
    + '2;Cruiser 350 FS;FS - Suspensão Concentrada para Tratamento de Sementes;Tiametoxam (350 g/L);Syngenta;Inseticida;sistêmico;Soja;TRUE\n'
    + '3;"Atrazina Nortox 500 SC; Atranex";SC - Suspensão Concentrada;Atrazina (500 g/L);Nortox;Herbicida;seletivo;Milho;TRUE\n'
    + '4;Primoleo;EC;Atrazina (400 g/L) + Óleo mineral;X;Herbicida;;Milho;TRUE\n'
    + '5;Sponta;CE;Abamectina (36 g/L);Y;Acaricida/Inseticida;;Algodão;FALSE\n';
  const dados = importar(csv);
  assert.equal(dados.produtos.length, 5); // uma linha por registro
  assert.deepEqual(dados.produtos[2][1], ['Atrazina Nortox 500 SC', 'Atranex']);
  const base = rec.indexar(dados);
  assert.equal(rec.grupoDaClasse('Fungicida/Bactericida', 'SC'), 'FUNGICIDA');
  assert.deepEqual(rec.gruposDaClasse('Acaricida/Fungicida', 'SC'), ['INSETICIDA', 'FUNGICIDA']);
  assert.equal(rec.grupoDaClasse('Inseticida', 'FS - Suspensão Concentrada para Tratamento de Sementes'), 'TRATAMENTO SEMENTES');
  assert.equal(rec.procurar({ descricao: 'ENGEO PLENO S 5L', ncm: '38089199' }, base).marca, 'Engeo Pleno S');
  assert.equal(rec.procurar({ descricao: 'ATRAZINA NORTOX 500SC 20L', ncm: '38089329' }, base).marca, 'Atrazina Nortox 500 SC'); // 500SC grudado
  assert.equal(rec.procurar({ descricao: 'ENGEO PLENO 1X5L', ncm: '38089199' }, base).marca, 'Engeo Pleno S'); // começo da marca
  assert.equal(rec.procurar({ descricao: 'SPONTA 1L', ncm: '38089199' }, base).grupo, 'INSETICIDA'); // registro cancelado ainda identifica
  assert.equal(rec.procurar({ descricao: 'ATRANEX 20L', ncm: '84212300' }, base), null); // NCM de outra coisa: não procura
  assert.equal(rec.procurar({ descricao: 'SPONTA', ncm: null }, base), null); // marca de uma palavra sem NCM de defensivo nem cara de insumo
  const porIng = rec.procurar({ descricao: 'ATRAZINA 500 TECNOMYL', ncm: '38089329' }, base);
  assert.deepEqual([porIng.como, porIng.grupo], ['ingrediente', 'HERBICIDA']); // genérico, pelo ingrediente ativo

  const cat = indexar({ grupos: [['INSETICIDA', 'INSUMOS'], ['TRATAMENTO SEMENTES', 'INSUMOS'], ['HERBICIDA', 'INSUMOS']],
    itens: [['I1', 'INSETICIDA QUALQUER', 0, '38089199'], ['I2', 'OUTRO INSETICIDA', 0, '38089199']] });
  const l = (n, descricao, ncm) => ({ nota_chave: `nfe-${n}`, n_item: 1, descricao, valor_total: '100', ncm, tipo: 'nfe' });
  const [a, b, c] = classificarLinhas([l(1, 'ENGEO PLENO S 5L', '38089199'), l(2, 'CRUISER 350 FS 1L', '38089199'), l(3, 'ATRAZINA 500 TECNOMYL', '38089329')],
    { cat, rec: base }).map((x) => x.classificacao);
  assert.deepEqual([a.tipo, a.grupo, a.fonte, a.receituario.validacao], ['Insumos', 'Inseticida', 'receituario+planilha', 'confere']);
  assert.deepEqual([b.tipo, b.grupo, b.fonte, b.receituario.validacao], ['Insumos', 'Tratamento de sementes', 'receituario', 'diverge']);
  assert.equal(b.receituario.planilha.subcategoria, 'Inseticida'); // o que a planilha diz fica à vista
  assert.deepEqual([c.grupo, c.receituario.como], ['Herbicida', 'ingrediente']);
});

test('compras: natureza da operação pelo CFOP — só o que movimenta o financeiro', () => {
  const { natureza } = require('../server/cfop');
  const { filtrarLinhas, resumoNaturezas } = require('../server/notas');
  const fin = (c, t) => natureza(c, t).financeiro;
  // movimentam: compra, compra com ST, combustível, ativo, simples faturamento, industrialização cobrada, devoluções, serviços
  for (const c of ['5102', '6102', '5101', '5405', '5656', '6551', '6922', '5124', '5201', '1202', '5933', '5120', '1101']) assert.equal(fin(c), true, c);
  // não movimentam: entrega da venda já faturada, remessas e retornos, transferências, bonificação, outras
  for (const c of ['6116', '5117', '5907', '5906', '5902', '5908', '1909', '5912', '1913', '5554', '1554', '5910', '5915', '5916', '5923', '5949', '5152'])
    assert.equal(fin(c), false, c);
  assert.deepEqual([natureza('5.907').codigo, natureza('5907').grupo], ['5.907', 'Armazém: remessa ou retorno']);
  assert.equal(natureza(null, 'nfse').financeiro, true); // NFS-e: serviço
  assert.deepEqual([natureza(null).financeiro, natureza(null).confirmar], [true, true]); // sem CFOP (XML pendente): entra, a confirmar
  assert.equal(fin('5999'), false); // fora da tabela

  const l = (nota, cfop, valor) => ({ nota_chave: nota, descricao: 'X', valor_total: String(valor), emissao: '2026-10-01', natureza: natureza(cfop) });
  const linhas = [l('a', '5102', 100), l('b', '5907', 900), l('c', '6922', 50), l('d', '6116', 50), l('a', '5910', 5)];
  assert.deepEqual(filtrarLinhas(linhas, { operacoes: 'financeiro' }).map((x) => x.nota_chave + x.valor_total), ['a100', 'c50']);
  assert.equal(filtrarLinhas(linhas, { operacoes: 'todas' }).length, 5);
  const r = resumoNaturezas(linhas);
  assert.deepEqual(r.map((x) => [x.grupo.split(' ')[0], x.financeiro, x.valor_total]),
    [['Compra', true, 100], ['Simples', true, 50], ['Armazém:', false, 900], ['Entrega', false, 50], ['Bonificação,', false, 5]]);
});

// ------------------------------------------------------------------ financeiro
const { montarFinanceiro, validar } = require('../server/financeiro');

test('financeiro: validação da baixa contra o período da safra', () => {
  const safra = { id: 2493, nome: 'Safra 25/26', data_inicial: '2025-07-01', data_final: '2026-06-30' };
  assert.equal(validar({ safra_id: 2493, data_baixa: '2025-10-01' }, safra), 'ok');
  assert.equal(validar({ safra_id: 2493, data_baixa: '2025-06-30' }, safra), 'antes');
  assert.equal(validar({ safra_id: 2493, data_baixa: '2026-07-01' }, safra), 'depois');
  assert.equal(validar({ safra_id: 2494, data_baixa: '2026-01-10' }, safra), 'outra');
  assert.equal(validar({ safra_id: null, data_baixa: '2026-01-10' }, safra), 'sem');
  assert.equal(validar({ safra_id: 2494, data_baixa: '2026-08-10' }, safra), null);
});

test('financeiro: conciliação, rateio dos itens e totais', () => {
  const safra = { id: 1, nome: 'S', data_inicial: '2025-07-01', data_final: '2026-06-30' };
  const tipos = new Map([[10, { nome: 'Insumos', categoria_id: null }], [11, { nome: 'Adubo', categoria_id: 10 }], [12, { nome: 'Frete', categoria_id: 10 }]]);
  const base = { lancamento_id: 7, safra_id: 1, conciliado: 1, tipo_dc: 'D', conta_id: 3, conta: 'Itaú' };
  const parcelas = [
    { ...base, id: 1, data_baixa: '2025-08-01', valor_pago: 300, itens: JSON.stringify([{ tipo_id: 11, valor: 800, quantidade: 2 }, { tipo_id: 12, valor: 200 }]) },
    { ...base, id: 2, data_baixa: '2026-08-01', valor_pago: 100, itens: '[]' },
    { ...base, id: 3, data_baixa: '2025-09-01', valor: 50, cotacao: 5, conciliado: 0, tipo_dc: 'C', itens: '[]' },
  ];
  const r = montarFinanceiro(parcelas, safra, { tipos });
  assert.deepEqual(r.linhas.map((l) => l.id), [2, 1]);
  const l1 = r.linhas.find((l) => l.id === 1);
  assert.deepEqual(l1.itens.map((i) => [i.categoria, i.tipo, i.valor]), [['Insumos', 'Adubo', 240], ['Insumos', 'Frete', 60]]);
  assert.equal(l1.descricao, 'Adubo, Frete');
  assert.equal(r.totais.saidas, 400);
  assert.equal(r.totais.fora_do_periodo, 1);
  assert.deepEqual(r.totais.nao_conciliadas, { parcelas: 1, valor: 250 });
  const nao = montarFinanceiro(parcelas, safra, { tipos, conciliacao: 'nao' });
  assert.deepEqual(nao.linhas.map((l) => [l.id, l.tipo, l.valor]), [[3, 'entrada', 250]]);
  assert.equal(montarFinanceiro(parcelas, safra, { tipos, busca: 'frete' }).linhas.length, 1);
  assert.equal(montarFinanceiro(parcelas, safra, { tipos, mes: '2026-08' }).linhas[0].id, 2);
});

// ------------------------------------------------------------------ exceções da classificação
const { excecoesDoItem, listarExcecoes } = require('../server/excecoes');

test('exceções: SSCrop × receituário, NCM, planilha; o validado (manual) sai da lista', () => {
  const base = { descricao: 'CLORPIRIFOS NORTOX EC', unidade: 'L', ncm: '38089199', valor_total: 100, nota_chave: 'n1' };
  const c = { tipo: 'Insumos', grupo: 'Herbicida', fonte: 'sscrop', sscrop: { categoria: 'Defensivos', subcategoria: 'Herbicida', planilha: {} },
    receituario: { categoria: 'Insumos', subcategoria: 'Inseticida', marca: 'Clorpirifós Nortox EC' },
    ncm: { tipo: 'Insumos', grupo: 'Inseticida', base: 'tabela', diverge: true, planilha: { grupo: 'Herbicida', itens: 2 } } };
  assert.deepEqual(excecoesDoItem({ ...base, classificacao: c }).map((e) => e.tipo), ['receituario', 'ncm', 'ncm_planilha']);
  assert.deepEqual(excecoesDoItem({ ...base, classificacao: { ...c, fonte: 'manual' } }), []);
  const ok = { ...c, grupo: 'Inseticida', ncm: { ...c.ncm, diverge: false } };
  assert.deepEqual(excecoesDoItem({ ...base, classificacao: ok }), []);
  const r = listarExcecoes([{ ...base, classificacao: c }, { ...base, nota_chave: 'n2', classificacao: c }]);
  const rec = r.lista.find((x) => x.tipo === 'receituario');
  assert.equal(rec.notas, 2);
  assert.equal(rec.valor_total, 200);
  assert.equal(rec.sugestao.grupo, 'Inseticida');
});

test('compras: filtro pelo nº da nota (exato, sem os zeros à esquerda)', () => {
  const { filtrarLinhas } = require('../server/notas');
  const linhas = [{ numero: '000123', descricao: 'a' }, { numero: '1234', descricao: 'b' }, { numero: '123', descricao: 'c' }];
  assert.deepEqual(filtrarLinhas(linhas, { numero: '123' }).map((l) => l.descricao), ['a', 'c']);
  assert.deepEqual(filtrarLinhas(linhas, { numero: '0001234' }).map((l) => l.descricao), ['b']);
  assert.equal(filtrarLinhas(linhas, {}).length, 3);
});

test('fornecedores: agrupa mesma raiz de CNPJ, mesmo CPF e o mesmo nome normalizado', () => {
  const { agruparFornecedores, chaveNome } = require('../server/fornecedores');
  assert.equal(chaveNome('51.185.543 Michelle Karen Soares De Camargo'), 'MICHELLE KAREN SOARES DE CAMARGO');
  assert.equal(chaveNome('Agro Amazonia Produtos Agropecuarios S.A.'), chaveNome('AGRO AMAZÔNIA PRODUTOS AGROPECUÁRIOS SA'));
  assert.equal(chaveNome('Posto Formosa Ltda - ME'), 'POSTO FORMOSA');
  assert.equal(chaveNome('1 Biriba Acessorios'), '1 BIRIBA ACESSORIOS');
  const { grupos, deNome } = agruparFornecedores([
    { fornecedor: 'Copalem Coop. Ltda', fornecedor_doc: '01.234.567/0001-10', notas: 5 },
    { fornecedor: 'COPALEM COOPERATIVA (filial)', fornecedor_doc: '01234567000290', notas: 2 },
    { fornecedor: '51.185.543 Michelle Karen', fornecedor_doc: '51185543000100', notas: 1 },
    { fornecedor: 'Michelle Karen', fornecedor_doc: '12345678901', notas: 3 },
    { fornecedor: 'Outra Empresa', fornecedor_doc: '99888777000100', notas: 1 },
  ]);
  assert.equal(grupos.length, 3);
  assert.equal(deNome.get('Copalem Coop. Ltda'), deNome.get('COPALEM COOPERATIVA (filial)'));
  assert.equal(deNome.get('51.185.543 Michelle Karen'), deNome.get('Michelle Karen'));
  const m = grupos.find((g) => g.id === deNome.get('Michelle Karen'));
  assert.equal(m.nome, 'Michelle Karen'); // sem o CNPJ na frente
  assert.equal(m.notas, 4);
  assert.notEqual(deNome.get('Outra Empresa'), deNome.get('Copalem Coop. Ltda'));
});

test('financeiro: várias contas, validações, pessoas agrupadas e nº do documento', () => {
  const safra = { id: 1, nome: 'S', data_inicial: '2025-07-01', data_final: '2026-06-30' };
  const b = { lancamento_id: 1, safra_id: 1, conciliado: 1, tipo_dc: 'D', valor_pago: 10, itens: '[]', data_baixa: '2025-08-01' };
  const parcelas = [
    { ...b, id: 1, conta_id: 1, pessoa: 'Sotreq S/A Sotreq Lem', pessoa_doc: '34151100000101', doc_numero: '000123' },
    { ...b, id: 2, conta_id: 2, pessoa: 'SOTREQ S/A', pessoa_doc: '34151100000282', doc_numero: '456' },
    { ...b, id: 3, conta_id: 3, pessoa: 'Outra', pessoa_doc: '11222333000144', doc_numero: 'NF-123', data_baixa: '2026-08-01' },
  ];
  const ids = (o) => montarFinanceiro(parcelas, safra, o).linhas.map((l) => l.id).sort();
  assert.deepEqual(ids({ contas: ['1', '3'] }), [1, 3]);
  assert.deepEqual(ids({ validacoes: ['depois'] }), [3]);
  const r = montarFinanceiro(parcelas, safra, {});
  assert.equal(r.pessoas.length, 2);
  const sotreq = r.pessoas.find((p) => p.nomes.length === 2);
  assert.deepEqual(ids({ pessoas: [sotreq.id] }), [1, 2]);
  assert.deepEqual(ids({ documento: '123' }), [1]);
  assert.deepEqual(ids({ documento: 'nf 123' }), [3]);
});

// ------------------------------------------------------------------ reclassificação de safra
test('financeiro: safra sugerida pela data da baixa (principal; na entressafra, a que terminou, aproximada)', () => {
  const { safraDaData } = require('../server/financeiro');
  const safras = [
    { id: 2493, nome: 'Safra 25/26', data_inicial: '2025-07-01', data_final: '2026-06-30' },
    { id: 2494, nome: 'Safra 26/27', data_inicial: '2026-10-01', data_final: '2027-09-30' },
    { id: 8281, nome: 'Safra 26/26', data_inicial: '2026-01-13', data_final: '2026-08-01' },
    { id: 8947, nome: '2026/2026', data_inicial: '2026-01-01', data_final: '2026-06-30' },
  ];
  assert.deepEqual(safraDaData('2026-03-10', safras), { id: 2493, nome: 'Safra 25/26', aproximada: false });
  assert.deepEqual(safraDaData('2026-08-15', safras), { id: 2493, nome: 'Safra 25/26', aproximada: true });
  assert.deepEqual(safraDaData('2025-01-10', safras), { id: 2493, nome: 'Safra 25/26', aproximada: true });
  assert.equal(safraDaData('2028-01-10', safras), null);
  assert.deepEqual(safraDaData('2026-12-09', safras), { id: 2494, nome: 'Safra 26/27', aproximada: false });
  assert.equal(safraDaData('0006-06-01', []), null);
});

test('financeiro: a safra reclassificada no portal vale para a validação', () => {
  const safra = { id: 1, nome: 'S1', data_inicial: '2025-07-01', data_final: '2026-06-30' };
  const safras = [safra, { id: 2, nome: 'Safra 26/27', data_inicial: '2026-07-01', data_final: '2027-06-30' }];
  const b = { lancamento_id: 9, conciliado: 1, tipo_dc: 'D', valor_pago: 10, itens: '[]' };
  const parcelas = [
    { ...b, id: 1, safra_id: 1, safra: 'S1', data_baixa: '2026-12-09' }, // depois da safra, sem reclassificar
    { ...b, id: 2, safra_id: 1, safra: 'S1', data_baixa: '2026-12-09', reclass_safra_id: 2, reclass_safra: 'Safra 26/27', reclass_motivo: 'x' },
    { ...b, id: 3, safra_id: 2, safra: 'Safra 26/27', data_baixa: '2026-01-10', reclass_safra_id: 1, reclass_safra: 'S1' },
  ];
  const r = montarFinanceiro(parcelas, safra, { safras });
  const por = Object.fromEntries(r.linhas.map((l) => [l.id, l]));
  assert.equal(por[1].validacao, 'depois');
  assert.equal(por[1].sugestao.id, 2);
  assert.equal(por[2].validacao, 'reclassificada');
  assert.equal(por[2].safra, 'Safra 26/27');
  assert.equal(por[2].safra_sscrop, 'S1');
  assert.equal(por[3].validacao, 'ok'); // veio de outra safra para esta, baixa no período
  assert.equal(r.totais.fora_do_periodo, 1);
  assert.equal(r.totais.reclassificadas, 2);
});

test('reclassificação: relatório por lançamento (alterar × dividir) e situação', () => {
  const { montarRelatorio, relatorioCsv } = require('../server/reclassificacao');
  const base = { safra_original_id: 1, safra_original: 'S1', safra_nova_id: 2, safra_nova: 'S2', safra_atual_id: 1, safra_atual: 'S1', criado_em: '2026-12-10T10:00:00Z' };
  const rows = [
    { ...base, parcela_id: 11, lancamento_id: 1, parcela: '1/2', valor: 100, parcelas_lancamento: 2, documento: 'NF nº 1' },
    { ...base, parcela_id: 12, lancamento_id: 1, parcela: '2/2', valor: 50, parcelas_lancamento: 2, documento: 'NF nº 1' },
    { ...base, parcela_id: 21, lancamento_id: 2, parcela: '1/3', valor: 30, parcelas_lancamento: 3 },
    { ...base, parcela_id: 31, lancamento_id: 3, parcela: '1/1', valor: 7, parcelas_lancamento: 1, safra_atual_id: 2 },
    { ...base, parcela_id: 41, lancamento_id: 4, parcela: '1/1', valor: 5, parcelas_lancamento: 1, ajustado_em: '2026-12-10T11:00:00Z' },
  ];
  const r = montarRelatorio(rows);
  const l = Object.fromEntries(r.lancamentos.map((x) => [x.lancamento_id, x]));
  assert.equal(l[1].tipo_acao, 'alterar');
  assert.match(l[1].acao, /Alterar a safra do lançamento de S1 para S2/);
  assert.equal(l[2].tipo_acao, 'dividir');
  assert.equal(l[3].situacao, 'conferida');
  assert.equal(l[4].situacao, 'ajustada');
  assert.equal(r.resumo.find((x) => x.situacao === 'pendente').lancamentos, 2);
  assert.equal(montarRelatorio(rows, { situacao: 'pendente' }).lancamentos.length, 2);
  const csv = relatorioCsv(r.lancamentos).split('\r\n');
  assert.equal(csv.length, 1 + 5 + 1);
  assert.match(csv[0], /^﻿Lançamento SSCrop;/);
});

test('financeiro: safra confirmada no portal sai do "fora do período" (a reclassificação prevalece)', () => {
  const safra = { id: 1, nome: 'S1', data_inicial: '2025-07-01', data_final: '2026-06-30' };
  const b = { lancamento_id: 9, conciliado: 1, tipo_dc: 'D', valor_pago: 10, itens: '[]', safra_id: 1, safra: 'S1' };
  const parcelas = [
    { ...b, id: 1, data_baixa: '2026-12-09' },
    { ...b, id: 2, data_baixa: '2026-12-09', conf_em: '2026-12-10T10:00:00Z', conf_por: 'Ana' },
    { ...b, id: 3, data_baixa: '2026-01-10', conf_em: '2026-12-10T10:00:00Z' }, // no período: continua "ok"
  ];
  const r = montarFinanceiro(parcelas, safra, {});
  const por = Object.fromEntries(r.linhas.map((l) => [l.id, l]));
  assert.equal(por[1].validacao, 'depois');
  assert.equal(por[2].validacao, 'confirmada');
  assert.equal(por[2].confirmacao.por, 'Ana');
  assert.equal(por[2].sugestao, null);
  assert.equal(por[3].validacao, 'ok');
  assert.equal(r.totais.fora_do_periodo, 1);
  assert.equal(r.totais.confirmadas, 1);
});

test('financeiro: o filtro de validação acha a parcela tratada pela situação original', () => {
  const safra = { id: 1, nome: 'S1', data_inicial: '2025-07-01', data_final: '2026-06-30' };
  const b = { lancamento_id: 9, conciliado: 1, tipo_dc: 'D', valor_pago: 10, itens: '[]', safra_id: 1, safra: 'S1', data_baixa: '2026-12-09' };
  const parcelas = [{ ...b, id: 1 }, { ...b, id: 2, conf_em: '2026-12-10T10:00:00Z' }, { ...b, id: 3, reclass_safra_id: 2, reclass_safra: 'S2' }];
  const r = montarFinanceiro(parcelas, safra, { validacoes: ['depois'] });
  assert.deepEqual(r.linhas.map((l) => [l.id, l.validacao]).sort(), [[1, 'depois'], [2, 'confirmada'], [3, 'reclassificada']]);
});

test('regra por período: compra de fazenda, commodities e frete de produção ficam; o resto vai para a safra da baixa', () => {
  const { planejar, itemFica } = require('../server/regraSafra');
  assert.equal(itemFica({ categoria: 'Investimentos', tipo: 'Terras' }), true);
  assert.equal(itemFica({ categoria: 'Venda Produção', tipo: 'Soja em Grãos' }), true);
  assert.equal(itemFica({ categoria: 'Despesas Não Operacionais', tipo: 'Compra de Soja' }), true);
  assert.equal(itemFica({ categoria: 'Fretes', tipo: 'Frete Produção' }), true);
  assert.equal(itemFica({ categoria: 'Fretes', tipo: 'ICMS frete compra - insumo' }), false);
  assert.equal(itemFica({ categoria: 'Investimentos', tipo: 'Máquinas' }), false);
  assert.equal(itemFica({ categoria: 'Despesas Fazenda', tipo: 'Peças e Oficina' }), false);
  assert.equal(itemFica({ categoria: 'Fertilizantes', tipo: 'Ureia' }), false);
  assert.equal(itemFica({ categoria: 'Empréstimos Financeiros', tipo: 'FINANCIAMENTO' }), false);
  const safras = [{ id: 1, nome: 'Safra 25/26', data_inicial: '2025-07-01', data_final: '2026-06-30' },
    { id: 2, nome: 'Safra 26/27', data_inicial: '2026-10-01', data_final: '2027-09-30' }];
  const tipos = new Map([[10, { nome: 'Juros', categoria_id: null }], [11, { nome: 'IOF', categoria_id: 10 }],
    [20, { nome: 'Investimentos', categoria_id: null }], [21, { nome: 'Terras', categoria_id: 20 }]]);
  const b = { lancamento_id: 1, safra_id: 1, safra: 'Safra 25/26', data: '2025-09-01', valor_pago: 100 };
  const juros = JSON.stringify([{ tipo_id: 11, valor: 100 }]);
  const p = planejar([
    { ...b, id: 1, data_baixa: '2026-12-01', itens: juros }, // move para 26/27
    { ...b, id: 2, data_baixa: '2026-12-01', itens: JSON.stringify([{ tipo_id: 21, valor: 50 }, { tipo_id: 11, valor: 50 }]) }, // tem compra de terra: fica
    { ...b, id: 3, data_baixa: '2026-08-15', itens: juros }, // entressafra: fica na que terminou (25/26)
    { ...b, id: 8, safra_id: 2, safra: 'Safra 26/27', data_baixa: '2026-08-15', itens: juros }, // entressafra: vai para a 25/26
    { ...b, id: 7, data_baixa: '2027-12-01', itens: juros }, // depois da última safra: não move
    { ...b, id: 4, data_baixa: '2026-12-01', itens: juros, conf_em: '2026-12-10' }, // confirmada: não mexe
    { ...b, id: 5, data_baixa: '2026-03-01', itens: juros }, // já na safra do período
    { ...b, id: 6, data_baixa: '2025-01-01', data: '2025-09-01', itens: juros }, // baixa 8 meses antes do lançamento: suspeita
  ], safras, tipos);
  assert.deepEqual(p.mover.map((x) => [x.parcela_id, x.safra_nova_id, x.categoria]), [[1, 2, 'Juros'], [8, 1, 'Juros']]);
  assert.deepEqual(p.mover.map((x) => x.entressafra), [false, true]);
  assert.equal(p.ficam, 1);
  assert.equal(p.entre_safras, 1);
  assert.equal(p.entressafra, 1);
  assert.equal(p.ja_tratadas, 1);
  assert.equal(p.suspeitas, 1);
});

test('financeiro: baixa na entressafra conta como da safra que terminou', () => {
  const safra = { id: 1, nome: 'Safra 25/26', data_inicial: '2025-07-01', data_final: '2026-06-30' };
  const safras = [safra, { id: 2, nome: 'Safra 26/27', data_inicial: '2026-10-01', data_final: '2027-09-30' }];
  const b = { lancamento_id: 9, conciliado: 1, tipo_dc: 'D', valor_pago: 10, itens: '[]', safra_id: 1, safra: 'Safra 25/26' };
  const r = montarFinanceiro([{ ...b, id: 1, data_baixa: '2026-09-15' }, { ...b, id: 2, data_baixa: '2026-12-09' }], safra, { safras });
  assert.deepEqual(r.linhas.map((l) => [l.id, l.validacao]).sort(), [[1, 'ok'], [2, 'depois']]);
});

test('reclassificação: CSV para importação separa alterar (por lançamento) e dividir (por parcela)', () => {
  const { montarRelatorio, importacaoCsv } = require('../server/reclassificacao');
  const b = { safra_original_id: 1, safra_original: 'S1', safra_atual_id: 1, safra_atual: 'S1', safra_nova_id: 2, safra_nova: 'S2', tipo_dc: 'D' };
  const rows = [
    { ...b, parcela_id: 11, lancamento_id: 1, parcela: '01/01', valor: 100.5, data_baixa: '2026-12-01', parcelas_lancamento: 1 },
    { ...b, parcela_id: 21, lancamento_id: 2, parcela: '01/02', valor: 50, data_baixa: '2026-11-01', parcelas_lancamento: 2 },
  ];
  const csv = importacaoCsv(montarRelatorio(rows).lancamentos).trim().split('\r\n');
  assert.equal(csv[0], 'acao;lancamento_id;parcela_id;parcela;safra_atual_id;safra_nova_id;safra_atual;safra_nova;valor;data_baixa;parcelas_que_mudam;parcelas_do_lancamento');
  assert.equal(csv[1], 'alterar;1;;;1;2;S1;S2;100.50;;1;1');
  assert.equal(csv[2], 'dividir;2;21;01/02;1;2;S1;S2;50.00;2026-11-01;1;2');
});

test('algodão: volume, produtividade necessária e saldo', () => {
  const { montarVolume } = require('../server/algodao');
  const talhoes = [{ talhao_id: 1, talhao: 'P1', area: 100 }, { talhao_id: 2, talhao: 'P2', area: 100 }];
  const contratos = [{ unidade: '@', vendido: 20000, entregue: 0 }, { unidade: 't', vendido: 100, entregue: 0 }];
  const v = montarVolume(talhoes, contratos, { parametros: { produtividade: 300, rendimento_pluma: 40, rendimento_caroco: 55 }, produtividades: new Map([[2, 250]]) });
  assert.equal(v.area, 200);
  assert.deepEqual(v.talhoes.map((t) => [t.produtividade, t.propria, t.producao_pluma]), [[300, false, 12000], [250, true, 10000]]);
  assert.equal(v.necessaria.pluma_ha, 100); // 20.000 @ ÷ 200 ha
  assert.equal(v.necessaria.caroco_ha, 250); // ÷ 40%
  assert.equal(v.saldo.pluma, 2000);
  assert.equal(v.producao.semente_t, 453.8); // 55.000 @ × 15 kg × 55%
  assert.equal(v.producao.rolinhos, null); // sem peso do rolinho, sem a conta
  const r = montarVolume(talhoes, contratos, { parametros: { produtividade: 300, rendimento_pluma: 40, peso_rolinho: 2200 }, produtividades: new Map([[2, 250]]) });
  assert.equal(r.parametros.peso_rolinho, 2200);
  assert.equal(r.producao.rolinhos, 375); // 55.000 @ × 15 kg = 825.000 kg ÷ 2.200 kg
});

test('algodão: casamento por mês, acumulado e cobertura no prazo', () => {
  const { montarCasamento, mesOriginal } = require('../server/algodao');
  assert.equal(mesOriginal({ lista_parcelas: [{ data: '2027-09-30', recebida: true }, { data: '2027-10-31', recebida: false }] }), '2027-10');
  const contratos = [
    { id: 1, moeda: 'US$', a_receber: 100, a_entregar: 10, unidade: '@', mes: '2027-09' },
    { id: 2, moeda: 'R$', a_receber: 500, a_entregar: 5, unidade: '@', mes: '2027-10', cotacao: { valor: 5 } },
  ];
  const compras = [{ mes: '2027-08', moeda: 'US$', valor: 60 }, { mes: '2027-10', moeda: 'US$', valor: 100 }];
  const c = montarCasamento(contratos, compras, { margem: 0 });
  assert.deepEqual(c.meses, ['2027-08', '2027-09', '2027-10']);
  assert.deepEqual(c.linhas.map((l) => l.acumulado_usd), [-60, 40, -60]);
  assert.equal(c.totais.pct_coberto_no_prazo, 62.5); // 100 de 160 pagos com recebimento já recebido
  assert.deepEqual(c.totais.meses_descobertos, ['2027-08']); // out: o contrato em R$ cobre no total
  const r = montarCasamento(contratos, compras, { margem: 0, converterReais: true });
  assert.deepEqual(r.linhas.map((l) => l.acumulado_usd), [-60, 40, -60]); // conta em dólar: só US$
  assert.deepEqual(r.linhas.map((l) => l.acumulado_brl), [0, 0, 500]); // contrato em R$ na conta em reais
  assert.deepEqual(r.linhas.map((l) => l.acumulado_total_usd), [-60, 40, 40]);
});

test('algodão: R$ convertido pelo dólar futuro do mês e dólar médio', () => {
  const { montarCasamento, dolarPorMes } = require('../server/algodao');
  const cotacoes = [
    { codigo: 'PTAX', tipo: 'ptax', vencimento: '2027-08-10', valor: '5.00', referencia: '2027-08-10' },
    { codigo: 'DOLU27', tipo: 'futuro', vencimento: '2027-09-01', valor: '5.20' },
    { codigo: 'DOLV27', tipo: 'futuro', vencimento: '2027-10-01', valor: '5.40' },
    { codigo: 'DOLX27', tipo: 'futuro', vencimento: '2027-11-01', valor: '5.50' },
  ];
  const d = dolarPorMes(cotacoes, ['2027-08', '2027-09', '2027-10'], '2027-08-10');
  assert.equal(d['2027-08'].codigo, 'PTAX'); // mês atual → PTAX
  assert.equal(d['2027-09'].codigo, 'DOLV27'); // set → vence 01/10
  assert.equal(d['2027-10'].codigo, 'DOLX27');
  // o mesmo contrato em R$ (cotação do contrato 5) vale o dólar do mês em que está na grade
  const contratos = [{ id: 2, moeda: 'R$', a_receber: 550, a_entregar: 5, unidade: '@', mes: '2027-10', cotacao: { valor: 5 } }];
  const r = montarCasamento(contratos, [{ mes: '2027-09', moeda: 'R$', valor: 54 }], { margem: 0, converterReais: true, cotacoes, hoje: '2027-08-10' });
  const out = r.linhas.find((l) => l.mes === '2027-10');
  assert.equal(out.receber_brl_em_usd, 100); // 550 / 5,50
  assert.equal(out.dolar, 5.5);
  assert.equal(r.linhas.find((l) => l.mes === '2027-09').compras_usd, 10); // compra em R$ 54 / 5,40
  assert.equal(r.totais.dolar_medio, 5.5); // ponderado pelos R$ convertidos
  assert.equal(r.totais.dolar_medio_base, 'ponderado');
});

test('algodão: valor do contrato no casamento = líquido do portal ou quantidade × preço', () => {
  const { contratosDoCasamento, valorDoContrato } = require('../server/algodao');
  // 3 parcelas baixadas na SSCrop: o a receber da SSCrop é a metade, mas a pluma inteira ainda vai ser entregue
  const c = { id: 1, moeda: 'US$', unidade: '@', vendido: 33333.33, a_entregar: 33333.33, preco: 26.46, valor: 881840, a_receber: 438898.53, baixado: 442941.47, lista_parcelas: [{ data: '2027-09-30' }] };
  const [semLiq] = contratosDoCasamento([c]);
  assert.equal(semLiq.a_receber, 881840); // valor do contrato (nada entregue)
  assert.equal(semLiq.a_receber_sscrop, 438898.53);
  const [comLiq] = contratosDoCasamento([c], new Map(), new Map(), new Map([[1, { valor: 860502 }]]));
  assert.equal(comLiq.a_receber, 860502);
  assert.equal(comLiq.valor_liquido, 860502);
  assert.equal(valorDoContrato({ a_receber: 50 }), 50); // sem preço: o a receber da SSCrop
});

test('algodão: formação de preço (ICE cents/lb + base, SENAR) e prioridade no casamento', () => {
  const { formarPreco, vencimentoIce, contratosDoCasamento } = require('../server/algodao');
  assert.equal(vencimentoIce('2027-08'), 'V27');
  assert.equal(vencimentoIce('2027-10'), 'Z27');
  assert.equal(vencimentoIce('2027-12'), 'H28');
  const c = { id: 1, moeda: 'US$', unidade: '@', vendido: 33333.33, a_entregar: 33333.33, preco: 26.46, valor: 881840, a_receber: 881840, lista_parcelas: [{ data: '2027-08-30' }] };
  // simulado: CTZ27 77,00 + base 1,22 = 78,22 c/lb = US$ 25,87/@ (planilha: bruto 862.227, SENAR 1.724, líquido 860.502)
  const f = formarPreco(c, { tipo: 'simulado', base: 1.22 }, { ice: new Map([['Z27', 77]]), mesReceb: '2027-08', dolar: 6 });
  assert.equal(f.ice_ref, 'Z27');
  assert.equal(f.cents, 78.22);
  assert.equal(Math.round(f.bruto_usd), 862228);
  assert.equal(Math.round(f.senar_usd), 1724);
  assert.equal(Math.round(f.brl_arroba), 155);
  // fixado sem registro: o valor da SSCrop
  assert.equal(formarPreco(c, null).bruto_usd, 881840);
  // no casamento: formação > valor informado > SSCrop; simulado sem ICE cai para o informado
  const opc = { precos: new Map([[1, { tipo: 'simulado', base: 1.22 }]]), ice: new Map([['Z27', 77]]) };
  assert.equal(Math.round(contratosDoCasamento([c], new Map(), new Map(), new Map([[1, { valor: 1 }]]), opc)[0].a_receber), 862228); // bruto: sem descontar o SENAR
  const semIce = contratosDoCasamento([c], new Map(), new Map(), new Map([[1, { valor: 860000 }]]), { ...opc, ice: new Map() })[0];
  assert.equal(semIce.a_receber, 860000);
  assert.equal(semIce.fonte_valor, 'informado');
});

test('algodão: talhão desmarcado fica fora da área e da produção', () => {
  const { montarVolume } = require('../server/algodao');
  const talhoes = [{ talhao_id: 1, talhao: 'P1', area: 100 }, { talhao_id: 2, talhao: 'P2', area: 50 }];
  const v = montarVolume(talhoes, [{ unidade: '@', vendido: 10000 }], { parametros: { produtividade: 300, rendimento_pluma: 40 }, fora: new Set([2]) });
  assert.deepEqual(v.talhoes.map((t) => t.incluido), [true, false]);
  assert.equal(v.area, 100);
  assert.equal(v.area_fora, 50);
  assert.equal(v.talhoes_incluidos, 1);
  assert.equal(v.producao.pluma, 12000);
  assert.equal(v.necessaria.pluma_ha, 100);
});

test('algodão: sugestão de mês de entrega pelos pagamentos e pluma para pagar', () => {
  const { sugerirMeses, montarCasamento } = require('../server/algodao');
  const ctr = [
    { id: 1, moeda: 'US$', a_receber: 100, a_entregar: 4, unidade: '@', mes_original: '2027-11', mes: '2027-11' },
    { id: 2, moeda: 'US$', a_receber: 300, a_entregar: 12, unidade: '@', mes_original: '2027-11', mes: '2027-11' },
    { id: 3, moeda: 'US$', a_receber: 50, a_entregar: 2, unidade: '@', mes_original: '2027-09', mes: '2027-09' },
    { id: 4, moeda: 'R$', a_receber: 999, a_entregar: 9, unidade: '@', mes_original: '2027-12', mes: '2027-12', cotacao: { valor: 5 } },
  ];
  const compras = [{ mes: '2027-07', valor: 20 }, { mes: '2027-09', valor: 100 }, { mes: '2027-10', valor: 200 }];
  const sug = sugerirMeses(ctr, compras, { inicio: '2027-08' });
  // julho é antes do início: o mais próximo (setembro) vem para agosto; setembro: o maior de novembro vem para setembro
  assert.deepEqual([...sug], [[1, '2027-11'], [2, '2027-09'], [3, '2027-08'], [4, '2027-12']]);
  const c = montarCasamento(ctr, compras, { margem: 0 });
  assert.equal(c.totais.preco_medio_usd, 25); // 450 US$ ÷ 18 @ (o de R$ fica fora sem converter)
  assert.deepEqual(c.linhas.filter((l) => l.compras_usd).map((l) => l.pluma_para_pagar), [1, 4, 8]);
});

test('algodão: data de entrega dos talhões, produção por mês e sugestão pelos pagamentos', () => {
  const { sugerirEntregaTalhoes, producaoPorMes, montarCasamento } = require('../server/algodao');
  const talhoes = [
    { talhao_id: 1, incluido: true, producao_pluma: 100, mes_entrega: '2027-08' },
    { talhao_id: 2, incluido: true, producao_pluma: 100, mes_entrega: null },
    { talhao_id: 3, incluido: false, producao_pluma: 100, mes_entrega: '2027-08' },
    { talhao_id: 4, incluido: true, producao_pluma: 100, mes_entrega: null },
  ];
  assert.deepEqual(producaoPorMes(talhoes), { '2027-08': 100 });
  // o recebimento (quando informado) vale no lugar da entrega
  assert.deepEqual(producaoPorMes([{ ...talhoes[0], mes_recebimento: '2027-10' }, { ...talhoes[1], mes_recebimento: '2027-11' }]), { '2027-10': 100, '2027-11': 100 });
  const sug = sugerirEntregaTalhoes(talhoes, [{ mes: '2027-07', pluma: 50 }, { mes: '2027-09', pluma: 120 }], { inicio: '2027-08' });
  assert.deepEqual([...sug], [[1, '2027-08'], [2, '2027-09'], [4, null]]); // o 4 sobra: produção livre
  const c = montarCasamento([], [{ mes: '2027-09', valor: 100 }], { margem: 0, producao: { '2027-08': 100 } });
  assert.deepEqual(c.linhas.map((l) => l.producao_pluma), [100, 0]);
});

test('algodão: entrega do contrato dividida em meses (partes) e sugestão com partes fixas', () => {
  const { partesDosContratos, montarCasamento, sugerirMeses } = require('../server/algodao');
  const c = { id: 7, moeda: 'US$', a_receber: 1000, a_entregar: 40, unidade: '@', mes: '2027-09', mes_original: '2027-09',
    partes: [{ mes: '2027-09', fracao: 0.25 }, { mes: '2027-10', fracao: 0.75 }] };
  const pecas = partesDosContratos([c, { id: 8, moeda: 'US$', a_receber: 10, a_entregar: 1, unidade: '@', mes: '2027-11' }]);
  assert.deepEqual(pecas.map((p) => [p.contrato_id, p.mes, p.a_receber, p.a_entregar, p.dividido]),
    [[7, '2027-09', 250, 10, true], [7, '2027-10', 750, 30, true], [8, '2027-11', 10, 1, false]]);
  const k = montarCasamento(pecas, [{ mes: '2027-10', valor: 900 }], { margem: 0 });
  assert.deepEqual(k.linhas.map((l) => l.acumulado_usd), [250, 100, 110]);
  // com 1.000 já cobrindo em outubro pelas partes fixas, o contrato livre não precisa mudar
  const sug = sugerirMeses([{ id: 8, moeda: 'US$', a_receber: 10, mes_original: '2027-11', mes: '2027-11' }], [{ mes: '2027-10', valor: 900 }],
    { fixos: pecas.filter((p) => p.dividido) });
  assert.equal(sug.get(8), '2027-11');
});

test('algodão: contrato finalizado na SSCrop não conta no vendido nem na produtividade necessária', () => {
  const { montarVolume } = require('../server/algodao');
  const talhoes = [{ talhao_id: 1, talhao: 'P1', area: 100 }];
  const contratos = [
    { id: 1, unidade: '@', vendido: 10000, entregue: 0, finalizado: false },
    { id: 2, unidade: '@', vendido: 1801.53, entregue: 0, finalizado: true },
  ];
  const v = montarVolume(talhoes, contratos, { parametros: { produtividade: 300, rendimento_pluma: 40, rendimento_caroco: 55 } });
  assert.strictEqual(v.vendido.pluma, 10000);
  assert.strictEqual(v.vendido.contratos_pluma, 1);
  assert.strictEqual(v.necessaria.pluma_ha, 100);
});

test('algodão: cessão limitada ao valor do contrato, saldo por cessionário', () => {
  const { limitarCessao } = require('../server/algodao');
  const r = limitarCessao([{ cessionario: 'Syngenta', valor: 300000 }, { cessionario: 'BOCOM', valor: 200000 }, { cessionario: 'X', valor: null }], 418874);
  assert.deepStrictEqual(r.cabem, [{ cessionario: 'Syngenta', valor: 300000 }, { cessionario: 'BOCOM', valor: 118874 }, { cessionario: 'X', valor: null }]);
  assert.deepStrictEqual(r.saldo, [{ cessionario: 'BOCOM', valor: 81126 }]);
  const tudo = limitarCessao([{ cessionario: 'A', valor: 540000 }], 418874);
  assert.deepStrictEqual(tudo.saldo, [{ cessionario: 'A', valor: 121126 }]);
});

test('algodão: compra em US$ com câmbio travado conta no casamento pelo R$ travado ÷ dólar do mês', () => {
  const { montarCasamento } = require('../server/algodao');
  const cotacoes = [{ codigo: 'DOLU27', tipo: 'futuro', vencimento: '2027-09-01', valor: 6, data: '2026-12-14' }];
  const c = montarCasamento([], [{ mes: '2027-09', moeda: 'US$', valor: 100000, cambio: 5.1 }, { mes: '2027-09', moeda: 'US$', valor: 1000 }],
    { cotacoes, hoje: '2026-12-14' });
  const l = c.linhas.find((x) => x.mes === '2027-09');
  if (l.dolar) {
    assert.strictEqual(l.travado_brl, 510000);
    assert.strictEqual(l.travado_usd, Math.round((510000 / l.dolar) * 100) / 100);
    assert.strictEqual(l.compras_usd, Math.round((510000 / l.dolar + 1000) * 100) / 100);
  } else {
    assert.strictEqual(l.compras_usd, 101000); // sem dólar do mês: o valor do pedido
  }
});

test('algodão: casamento em duas moedas — pagamentos US$ e R$ (travada) separados, saldo em US$ e em R$', () => {
  const { montarCasamento } = require('../server/algodao');
  const cotacoes = [{ codigo: 'DOLU27', tipo: 'futuro', vencimento: '2027-10-01', valor: 6, data: '2026-12-14' }];
  const contratos = [{ id: 1, moeda: 'US$', a_receber: 1000, a_entregar: 40, unidade: '@', mes: '2027-09' }];
  const compras = [{ mes: '2027-09', moeda: 'US$', valor: 300 }, { mes: '2027-09', moeda: 'US$', valor: 100, cambio: 5 }];
  const l = montarCasamento(contratos, compras, { margem: 0, cotacoes, hoje: '2026-12-14' }).linhas.find((x) => x.mes === '2027-09');
  assert.strictEqual(l.pagar_usd, 300);
  assert.strictEqual(l.pagar_brl, 500);
  assert.strictEqual(l.entradas_brl, 0);
  assert.strictEqual(l.saldo_usd, 700); // só dólar
  assert.strictEqual(l.saldo_brl, -500); // só reais
  assert.strictEqual(l.saldo_total_usd, Math.round((1000 - 300 - 500 / 6) * 100) / 100);
});

test('algodão: parte do contrato fixada em R$ sai do US$ e entra em R$; saldo nas duas moedas', () => {
  const { montarCasamento, fixacaoBrl } = require('../server/algodao');
  assert.strictEqual(fixacaoBrl({ moeda: 'R$', a_entregar: 100 }, { quantidade: 10, cambio: 5 }), null);
  const fx = fixacaoBrl({ moeda: 'US$', a_entregar: 40 }, { quantidade: 10, cambio: 5.5 });
  assert.deepStrictEqual(fx, { quantidade: 10, cambio: 5.5, fracao: 0.25 });
  const cotacoes = [{ codigo: 'DOLU27', tipo: 'futuro', vencimento: '2027-10-01', valor: 6, data: '2026-12-14' }];
  const contratos = [{ id: 1, moeda: 'US$', a_receber: 1000, a_entregar: 40, unidade: '@', mes: '2027-09', fixacao_brl: fx }];
  const l = montarCasamento(contratos, [], { margem: 0, cotacoes, hoje: '2026-12-14' }).linhas.find((x) => x.mes === '2027-09');
  assert.strictEqual(l.receber_usd, 750);
  assert.strictEqual(l.receber_fixado_brl, 1375); // 250 × 5,5
  assert.strictEqual(l.entradas_usd, Math.round((750 + 1375 / 6) * 100) / 100);
  assert.strictEqual(l.saldo_usd, 750);
  assert.strictEqual(l.saldo_brl, 1375);
  assert.strictEqual(l.saldo_total_usd, Math.round((750 + 1375 / 6) * 100) / 100);
});
