'use strict';
/**
 * Rotas da tela Financeiro: parcelas baixadas e conciliadas dos lançamentos da SSCrop, validadas contra o período da
 * safra (data da baixa × safra do lançamento). Ver server/financeiro.js.
 */

const { montarFinanceiro, VALIDACAO } = require('../financeiro');
const { montarRelatorio, relatorioCsv, importacaoCsv, SITUACAO } = require('../reclassificacao');
const regra = require('../regraSafra');

const MES = /^\d{4}-\d{2}$/;
const CONCILIACAO = ['conciliadas', 'nao', 'todas'];
const PAGINA = 200;
const lista = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 100);

function rotasFinanceiro(router, { repo, rota, podeVerFinanceiro, podeReclassificarSafra = podeVerFinanceiro }) {
  const exigir = (fn) => rota(async (req, res) => {
    if (!(await podeVerFinanceiro(req.sscropUsuario))) return res.status(403).json({ error: 'Sem permissão para ver o financeiro.' });
    return fn(req, res);
  });

  /** Safra escolhida: ?safra=<id>; sem ela, a 25/26 se existir, senão a padrão da SSCrop. */
  const escolherSafra = (safras, id) => safras.find((s) => String(s.id) === String(id))
    || safras.find((s) => /25\s*\/\s*26/.test(s.nome) && /^safra/i.test(s.nome)) || safras.find((s) => Number(s.padrao) === 1) || safras[0];

  router.get('/financeiro/filtros', exigir(async (req, res) => {
    const safras = (await repo.safras()).filter((s) => s.data_inicial && s.data_final);
    res.json({
      safras: safras.map(({ id, nome, data_inicial, data_final }) => ({ id, nome, data_inicial, data_final })),
      padrao: { safra: escolherSafra(safras)?.id || null },
      contas: await repo.contasBancarias(),
      validacoes: Object.entries(VALIDACAO).map(([id, nome]) => ({ id, nome })),
    });
  }));

  // ?safra=<id>&conciliacao=conciliadas|nao|todas&tipo=saida|entrada&conta=<id>&validacao=ok|antes|depois|outra|sem
  //  &contas=<id>,<id>&validacoes=ok,depois&pessoas=<grupo>,<grupo>&documento=<nº>
  //  &mes=AAAA-MM&busca=&inicio=0&limite=200&tratamento=pendentes|confirmadas|reclassificadas|todas (linhas de 200 em 200)
  router.get('/financeiro', exigir(async (req, res) => {
    const q = req.query;
    const safras = (await repo.safras()).filter((s) => s.data_inicial && s.data_final);
    const safra = escolherSafra(safras, q.safra);
    if (!safra) return res.json({ safra: null, totais: null, linhas: [] });
    const parcelas = await repo.parcelasFinanceiro({ de: safra.data_inicial, ate: safra.data_final, safraId: safra.id });
    const r = montarFinanceiro(parcelas, safra, {
      tipos: await repo.tiposDespesa(),
      conciliacao: CONCILIACAO.includes(q.conciliacao) ? q.conciliacao : 'conciliadas',
      tipo: ['saida', 'entrada'].includes(q.tipo) ? q.tipo : '',
      conta: /^\d+$/.test(String(q.conta || '')) ? String(q.conta) : '',
      validacao: Object.keys(VALIDACAO).includes(q.validacao) ? q.validacao : '',
      mes: MES.test(String(q.mes || '')) ? String(q.mes) : '',
      busca: String(q.busca || '').slice(0, 100),
      contas: lista(q.contas).filter((x) => /^\d+$/.test(x)),
      validacoes: lista(q.validacoes).filter((x) => Object.keys(VALIDACAO).includes(x)),
      pessoas: lista(q.pessoas),
      documento: String(q.documento || '').slice(0, 60),
      safras,
    });
    // A lista de lançamentos é a de pendências: as parcelas já reclassificadas saem dela (continuam nos totais, no painel
    // de validação e no relatório de ajuste); &tratadas=mostrar as traz de volta.
    // As já tratadas (reclassificadas ou com a safra confirmada) saem; filtrar a validação "reclassificada" ou
    // "confirmada" as mostra.
    // &tratamento=pendentes (padrão: fora do período, sem confirmação nem reclassificação) | periodo (dentro do período,
    // nada a tratar) | confirmadas | reclassificadas | todas
    const filtroValid = lista(q.validacoes);
    const tratamento = ['pendentes', 'periodo', 'confirmadas', 'reclassificadas', 'todas'].includes(q.tratamento) ? q.tratamento
      : (q.tratadas === 'mostrar' || q.reclassificadas === 'mostrar') ? 'todas' : 'pendentes';
    const confirmada = (l) => l.validacao === 'confirmada';
    const reclassificada = (l) => Boolean(l.reclassificacao);
    const tratada = (l) => (reclassificada(l) && !filtroValid.includes('reclassificada')) || (confirmada(l) && !filtroValid.includes('confirmada'));
    // no período: nada a tratar (fica fora das pendências, a não ser que o filtro de validação peça "no período")
    const noPeriodo = (l) => l.validacao === 'ok' && !reclassificada(l);
    const pendente = (l) => !tratada(l) && (!noPeriodo(l) || filtroValid.includes('ok'));
    const porTratamento = { pendentes: pendente, periodo: noPeriodo, confirmadas: confirmada, reclassificadas: reclassificada, todas: () => true };
    const contagem = Object.fromEntries(Object.entries(porTratamento).map(([k, f]) => [k, r.linhas.filter(f).length]));
    const ocultas = r.linhas.length - contagem[tratamento];
    r.linhas = r.linhas.filter(porTratamento[tratamento]);
    // &so_ids=1: todas as parcelas filtradas, só o necessário para selecionar e reclassificar (sem paginar)
    if (q.so_ids === '1') {
      return res.json({ total_linhas: r.linhas.length, linhas: r.linhas.map((l) => ({ id: l.id, lancamento_id: l.lancamento_id, valor: l.valor,
        sugestao: l.sugestao, safra_sscrop_id: l.safra_sscrop_id, reclassificada: Boolean(l.reclassificacao), validacao: l.validacao })) });
    }
    const inicio = Math.max(0, Number.parseInt(q.inicio, 10) || 0);
    // &limite=: quantas linhas (padrão 200; até 5000), para a tela recarregar de uma vez tudo o que já mostrava
    const limite = Math.min(5000, Math.max(1, Number.parseInt(q.limite, 10) || PAGINA));
    res.json({ ...r, total_linhas: r.linhas.length, tratadas_ocultas: ocultas, tratamento, tratamentos: contagem, inicio, linhas: r.linhas.slice(inicio, inicio + limite) });
  }));

  // ---------------------------------------------------------------- reclassificação de safra (no portal)
  // O portal não escreve na SSCrop: guarda a safra correta de cada parcela (sscrop_financeiro_reclassificacoes) e o painel
  // passa a validar por ela; o relatório (GET /financeiro/reclassificacoes, &formato=csv) diz o que ajustar na SSCrop.
  const exigirReclass = (fn) => rota(async (req, res) => {
    if (!(await podeReclassificarSafra(req.sscropUsuario))) return res.status(403).json({ error: 'Sem permissão para reclassificar a safra.' });
    return fn(req, res);
  });
  const ids = (v) => (Array.isArray(v) ? v : []).map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 5000);

  // { parcelas: [id], lancamentos: [id] (todas as parcelas deles), safra_id, motivo }
  router.post('/financeiro/reclassificar', exigirReclass(async (req, res) => {
    const b = req.body || {};
    const safra = (await repo.safras()).find((s) => String(s.id) === String(b.safra_id));
    if (!safra) return res.status(400).json({ error: 'Escolha a safra correta.' });
    const parcelas = [...new Set([...ids(b.parcelas), ...(await repo.parcelasDosLancamentos(ids(b.lancamentos)))])];
    if (!parcelas.length) return res.status(400).json({ error: 'Nenhuma parcela escolhida.' });
    const motivo = String(b.motivo || '').trim().slice(0, 500) || null;
    const r = await repo.reclassificarSafra(parcelas, safra.id, { motivo }, req.sscropUsuario);
    return res.json({ ok: true, safra: { id: safra.id, nome: safra.nome }, ...r });
  }));

  // { parcelas: [id], lancamentos: [id], motivo }: a safra que está na SSCrop está certa, mesmo fora do período
  router.post('/financeiro/confirmar', exigirReclass(async (req, res) => {
    const b = req.body || {};
    const parcelas = [...new Set([...ids(b.parcelas), ...(await repo.parcelasDosLancamentos(ids(b.lancamentos)))])];
    if (!parcelas.length) return res.status(400).json({ error: 'Nenhuma parcela escolhida.' });
    const n = await repo.confirmarSafra(parcelas, { motivo: String(b.motivo || '').trim().slice(0, 500) || null }, req.sscropUsuario);
    return res.json({ ok: true, confirmadas: n });
  }));

  // { parcelas: [id] }: tira a confirmação de safra
  router.post('/financeiro/confirmar/desfazer', exigirReclass(async (req, res) => {
    const n = await repo.desfazerConfirmacao(ids((req.body || {}).parcelas));
    return res.json({ ok: true, desfeitas: n });
  }));

  // ---------------------------------------------------------------- regra de safra pelo período (server/regraSafra.js)
  // O que não é compra de fazenda, commodity ou frete de produção vai para a safra do período da baixa. Vale para as parcelas do
  // painel da safra escolhida (?safra=, padrão a mesma da tela): lançadas nela ou baixadas no período dela.
  const planoRegra = async (id) => {
    const safras = (await repo.safras()).filter((x) => x.data_inicial && x.data_final);
    const safra = escolherSafra(safras, id);
    const parcelas = await repo.parcelasFinanceiro({ de: safra.data_inicial, ate: safra.data_final, safraId: safra.id });
    return { safra, plano: regra.planejar(parcelas, safras, await repo.tiposDespesa()) };
  };

  // prévia: quantas parcelas a regra moveria, por categoria e por safra (não grava nada)
  router.get('/financeiro/regra-periodo', exigir(async (req, res) => {
    const { safra, plano } = await planoRegra(req.query.safra);
    const aplicadas = (await repo.reclassificacoes()).filter((r) => String(r.criado_por || '').startsWith(regra.PREFIXO_REGRA)).length;
    res.json({ safra: { id: safra.id, nome: safra.nome }, ...regra.resumirPlano(plano), aplicadas, descricao: regra.DESCRICAO, pode_aplicar: Boolean(await podeReclassificarSafra(req.sscropUsuario)) });
  }));

  // aplica: grava as reclassificações ("Regra por período · <quem>"), uma chamada por safra nova e categoria (motivo)
  router.post('/financeiro/regra-periodo/aplicar', exigirReclass(async (req, res) => {
    const { plano } = await planoRegra((req.body || {}).safra);
    const quem = req.sscropUsuario ? String(req.sscropUsuario.nome || req.sscropUsuario.id || '') : '';
    const por = `${regra.PREFIXO_REGRA}${quem ? ` · ${quem}` : ''}`;
    const grupos = new Map();
    for (const x of plano.mover) {
      const k = `${x.safra_nova_id}|${x.categoria}|${x.entressafra ? 1 : 0}`;
      if (!grupos.has(k)) grupos.set(k, { safra: x.safra_nova_id, categoria: x.categoria, entressafra: x.entressafra, ids: [] });
      grupos.get(k).ids.push(x.parcela_id);
    }
    let gravadas = 0;
    for (const g of grupos.values()) {
      const motivo = `Regra por período: ${g.categoria} não é compra de fazenda, commodity nem frete de produção; safra pela data da baixa${g.entressafra ? ' (baixa na entressafra: safra que terminou)' : ''}`;
      // eslint-disable-next-line no-await-in-loop
      gravadas += (await repo.reclassificarSafra(g.ids, g.safra, { motivo, por }, req.sscropUsuario)).gravadas;
    }
    res.json({ ok: true, gravadas, lancamentos: new Set(plano.mover.map((x) => x.lancamento_id)).size, entre_safras: plano.entre_safras });
  }));

  // desfaz tudo o que a regra gravou (menos o já marcado como ajustado na SSCrop)
  router.post('/financeiro/regra-periodo/desfazer', exigirReclass(async (req, res) => {
    res.json({ ok: true, desfeitas: await repo.desfazerPorAutor(regra.PREFIXO_REGRA) });
  }));

  // { parcelas: [id] }: volta a valer a safra da SSCrop
  router.post('/financeiro/reclassificar/desfazer', exigirReclass(async (req, res) => {
    const n = await repo.desfazerReclassificacao(ids((req.body || {}).parcelas));
    return res.json({ ok: true, desfeitas: n });
  }));

  // { parcelas: [id], ajustada: true|false }: marca que o ajuste já foi feito na SSCrop
  router.post('/financeiro/reclassificacoes/ajustada', exigirReclass(async (req, res) => {
    const b = req.body || {};
    const n = await repo.marcarReclassAjustada(ids(b.parcelas), b.ajustada !== false, req.sscropUsuario);
    return res.json({ ok: true, marcadas: n });
  }));

  // ?situacao=pendente|ajustada|conferida|excluida&formato=csv|importacao: o relatório para ajustar na SSCrop, por lançamento
  router.get('/financeiro/reclassificacoes', exigir(async (req, res) => {
    const situacao = Object.keys(SITUACAO).includes(req.query.situacao) ? req.query.situacao : '';
    const r = montarRelatorio(await repo.reclassificacoes(), { situacao });
    if (req.query.formato === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="reclassificacoes-safra${situacao ? `-${situacao}` : ''}.csv"`);
      return res.send(relatorioCsv(r.lancamentos));
    }
    // &formato=importacao: só IDs e ações (alterar / dividir), para importar ou automatizar na SSCrop
    if (req.query.formato === 'importacao') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="importacao-safra${situacao ? `-${situacao}` : ''}.csv"`);
      return res.send(importacaoCsv(r.lancamentos));
    }
    return res.json({ ...r, pode_reclassificar: Boolean(await podeReclassificarSafra(req.sscropUsuario)) });
  }));
}

module.exports = { rotasFinanceiro };
