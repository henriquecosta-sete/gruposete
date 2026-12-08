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
  const sync = criarSincronizador({ api, repo, cfg: {}, logger: { info() {}, error() {} } });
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
  const sync = criarSincronizador({ api: apiFalsa({}), repo, cfg: { plantioDesde: '2026-01-01' }, logger: { info() {}, error() {} } });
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
  };
  const sync = criarSincronizador({ api, repo, cfg: { colheitasAtribuidas: { 346818: 30799 } }, logger: {} });
  await sync.sincronizar();
  assert.deepEqual(gravados.map((l) => [l.id, l.talhao_id]), [[1, 10], [346818, 30799]]);
});
