#!/usr/bin/env node
'use strict';
/**
 * Sondagem da API SSCrop: responde às dúvidas que a documentação deixa em aberto, sem gravar nada.
 *
 *   node --env-file=.env scripts/sondar.js            (Node 20.6+)
 *   SSCROP_SONDAR_PAGINAS=20 node --env-file=.env scripts/sondar.js
 *
 * Leva de 2 a 5 minutos (respeita os limites da API). Imprime um JSON com:
 * - se cada endpoint pagina (ou ignora `page`) e se aceita o filtro por updated_at;
 * - volume de cultivos e talhões, e os campos que a API devolve;
 * - se o relatório de aplicações aceita filtro por data;
 * - as categorias de insumo (para achar a de sementes) e as categorias vistas nas aplicações.
 */

const { criarClienteSscrop } = require('../server/api');

async function main() {
  const api = criarClienteSscrop({
    url: process.env.SSCROP_URL,
    email: process.env.SSCROP_EMAIL,
    senha: process.env.SSCROP_SENHA,
  });
  const paginasAplicacoes = Math.max(1, Number(process.env.SSCROP_SONDAR_PAGINAS) || 10);
  const saida = { endpoints: {} };
  const log = (m) => process.stderr.write(`${m}\n`);
  // Executa uma sonda; se falhar, registra o erro e segue.
  const tentar = async (fn) => {
    try {
      return await fn();
    } catch (e) {
      log(`  falhou: ${e.message}`);
      return { erro: e.message };
    }
  };
  const lista = (r) => (Array.isArray(r) ? r : []);
  const falhou = (r) => (r && r.erro ? r.erro : null);

  for (const caminho of ['/farms', '/crops', '/agro_activities', '/crop_activities']) {
    log(`sondando ${caminho}...`);
    const p1 = lista(await tentar(() => api.get(caminho, { page: 1 })));
    const p2 = lista(await tentar(() => api.get(caminho, { page: 2 })));
    const futuro = await tentar(() => api.get(caminho, { filters: { g_updated_at: '2999-01-01' } }));
    const ids = (l) => JSON.stringify(l.map((r) => r.id));
    saida.endpoints[caminho] = {
      pagina1: p1.length,
      pagina2: p2.length,
      ignora_page: p1.length > 0 && ids(p1) === ids(p2),
      filtro_updated_at_funciona: falhou(futuro) ? `erro: ${falhou(futuro)}` : (p1.length > 0 ? futuro.length === 0 : null),
    };
  }

  log('contando cultivos e talhões...');
  const cultivos = await api.listarTudo('/crop_activities');
  saida.cultivos = {
    total: cultivos.length,
    ativos: cultivos.filter((c) => c.active).length,
    talhoes: cultivos.reduce((s, c) => s + (c.agro_plots || []).length, 0),
    campos_cultivo: Object.keys(cultivos[0] || {}),
    campos_talhao: Object.keys((cultivos.find((c) => (c.agro_plots || []).length) || {}).agro_plots?.[0] || {}),
  };

  log('lendo o plano de contas (categorias de insumo)...');
  const tipos = await api.listarTudo('/debt_credit_types');
  saida.categorias_insumo = tipos
    .filter((t) => t.is_category && t.system_type === 'I')
    .map((t) => ({ id: t.id, nome: t.debt_credit_type_name, parece_semente: /sement/i.test(t.debt_credit_type_name || '') }));

  log('sondando o relatório de aplicações (1 chamada a cada 5 s)...');
  const r1 = lista(await tentar(() => api.get('/reports/agro_input_applications', { page: 1 })));
  const rFuturo = await tentar(() => api.get('/reports/agro_input_applications', { filters: { g_initial_date: '2999-01-01' } }));
  saida.aplicacoes = {
    pagina1: r1.length,
    filtro_data_funciona: falhou(rFuturo) ? `erro: ${falhou(rFuturo)}` : (r1.length > 0 ? rFuturo.length === 0 : null),
    campos: Object.keys(r1[0] || {}),
  };

  log(`lendo ${paginasAplicacoes} páginas de aplicações para ver as categorias...`);
  const categorias = new Map();
  let lidas = 0;
  let paginas = 0;
  for await (const pagina of api.paginar('/reports/agro_input_applications', { chave: (r) => `${r.id}-${r.agro_plot_id}` })) {
    for (const r of pagina) {
      const k = `${r.category_id} | ${r.item_category}`;
      categorias.set(k, (categorias.get(k) || 0) + 1);
    }
    lidas += pagina.length;
    paginas += 1;
    if (paginas >= paginasAplicacoes) break;
  }
  saida.aplicacoes.amostra = { paginas, linhas: lidas, terminou: paginas < paginasAplicacoes };
  saida.aplicacoes.categorias_vistas = [...categorias.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([categoria, linhas]) => ({ categoria, linhas }));

  saida.requisicoes = api.stats;
  process.stdout.write(`${JSON.stringify(saida, null, 2)}\n`);
}

main().catch((e) => {
  process.stderr.write(`Falhou: ${e.message}\n`);
  process.exit(1);
});
