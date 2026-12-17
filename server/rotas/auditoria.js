'use strict';
/**
 * Rotas da tela Auditoria: recebimentos de insumos (SSCrop) × notas fiscais de compra do fornecedor. Ver server/auditoria.js.
 */

const { cruzarInsumos, resumoCompras, so } = require('../auditoria');

const DATA = /^\d{4}-\d{2}-\d{2}$/;

function rotasAuditoria(router, { repo, rota, podeVerAuditoria }) {
  const exigir = (fn) => rota(async (req, res) => {
    if (!(await podeVerAuditoria(req.sscropUsuario))) return res.status(403).json({ error: 'Sem permissão para ver a auditoria.' });
    return fn(req, res);
  });

  /** Fornecedores com notas, com quantos recebimentos de insumos cada um tem (os de insumo primeiro). */
  router.get('/auditoria/insumos/fornecedores', exigir(async (req, res) => {
    const [forn, pessoas, recebimentos] = await Promise.all([repo.auditoriaFornecedores(), repo.auditoriaPessoas(), repo.auditoriaRecebimentos()]);
    const porDoc = new Map();
    for (const r of recebimentos) { const d = so(r.fornecedor_doc); if (d) porDoc.set(d, (porDoc.get(d) || 0) + 1); }
    const nomeSscrop = new Map(pessoas.map((p) => [so(p.documento), p.nome]));
    const lista = forn.filter((f) => f.doc).map((f) => {
      const nome = nomeSscrop.get(f.doc) || null;
      return { doc: f.doc, fornecedor: f.fornecedor, nome_sscrop: nome && nome.toUpperCase() !== String(f.fornecedor || '').toUpperCase() ? nome : null,
        notas: Number(f.notas), valor: Number(f.valor) || 0, de: f.de, ate: f.ate, recebimentos: porDoc.get(f.doc) || 0 };
    }).sort((a, b) => (b.recebimentos > 0) - (a.recebimentos > 0) || String(a.fornecedor).localeCompare(String(b.fornecedor)));
    // safras para o filtro: o período de emissão; padrão = a safra padrão da SSCrop, senão a que contém hoje
    const safras = (await repo.safras()).filter((x) => x.data_inicial && x.data_final)
      .map(({ id, nome, data_inicial, data_final, padrao }) => ({ id, nome, de: data_inicial, ate: data_final, padrao: Number(padrao) === 1 }));
    const hoje = new Date().toLocaleDateString('sv-SE');
    const atual = safras.find((x) => x.padrao) || safras.find((x) => x.de <= hoje && x.ate >= hoje) || null;
    res.json({ fornecedores: lista, recebimentos_total: recebimentos.length, recebimentos_sem_compra: recebimentos.filter((r) => !r.lancamento_id).length,
      safras, safra_atual: atual ? String(atual.id) : '' });
  }));

  /**
   * Painel da auditoria (todos os fornecedores de insumo de uma vez): cada nota de compra com a situação, os itens, os
   * recebimentos ligados (e como), a despesa lançada; os recebimentos sem nota; as compras de insumo (contratado ×
   * recebido); o resumo por situação e por fornecedor. Fornecedor de insumo = com compra de insumo lançada ou com
   * recebimento de insumo. ?de=&ate= (emissão da nota).
   */
  router.get('/auditoria/insumos/painel', exigir(async (req, res) => {
    const de = DATA.test(String(req.query.de || '')) ? String(req.query.de) : '';
    const ate = DATA.test(String(req.query.ate || '')) ? String(req.query.ate) : '';
    const [docsInsumo, recebimentos, pessoas] = await Promise.all([repo.auditoriaDocsInsumo(), repo.auditoriaRecebimentos(), repo.auditoriaPessoas()]);
    const docs = [...new Set([...docsInsumo.map((d) => so(d.documento)), ...recebimentos.map((r) => so(r.fornecedor_doc))].filter((d) => d.length >= 11))];
    const { notas, itens, lancamentos } = await repo.auditoriaNotas(docs, { de, ate });
    const agrupar = (lista, chave) => { const m = new Map(); for (const x of lista) { const k = chave(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
    const notasDe = agrupar(notas, (n) => so(n.fornecedor_doc));
    const itensDe = agrupar(itens, (i) => i.nota_chave);
    const lancDe = agrupar(lancamentos, (l) => String(l.nfe_id));
    const recDe = agrupar(recebimentos, (r) => so(r.fornecedor_doc));
    const pessoasDe = agrupar(pessoas, (p) => so(p.documento));
    const noPeriodo = (d) => (!de || String(d) >= de) && (!ate || String(d) <= ate);
    const hoje = Date.now();
    const dias = (d) => (d ? Math.floor((hoje - new Date(`${d}T12:00:00`).getTime()) / 864e5) : null);
    const linhas = []; const semNota = []; const fornecedores = [];
    // fornecedores com nota no período ou com recebimento no período
    const ativos = new Set([...notasDe.keys(), ...recebimentos.filter((r) => noPeriodo(r.data)).map((r) => so(r.fornecedor_doc))]);
    const comprasTodas = await repo.auditoriaCompras(pessoas.filter((p) => ativos.has(so(p.documento))).map((p) => p.id));
    for (const d of ativos) {
      if (!d) continue;
      const ns = notasDe.get(d) || [];
      const its = ns.flatMap((n) => itensDe.get(n.chave) || []);
      const lancs = ns.flatMap((n) => lancDe.get(String(n.id_sscrop)) || []);
      const r = cruzarInsumos({ notas: ns, itens: its, recebimentos: recDe.get(d) || [], lancamentos: lancs });
      const nomeSscrop = (pessoasDe.get(d) || [])[0]?.nome || null;
      const emitente = ns.at(-1)?.fornecedor || nomeSscrop || d;
      for (const l of r.linhas) linhas.push({ ...l, doc: d, fornecedor: emitente, nome_sscrop: nomeSscrop, dias: dias(l.emissao) });
      for (const x of r.sem_nota.filter((y) => noPeriodo(y.data))) semNota.push({ ...x, doc: d, fornecedor_nota: emitente, dias: dias(x.data) });
      const idsPessoa = new Set((pessoasDe.get(d) || []).map((p) => String(p.id)));
      const compras = resumoCompras(comprasTodas.filter((c) => idsPessoa.has(String(c.pessoa_id))), recDe.get(d) || []);
      const conta = (sit) => r.linhas.filter((l) => l.compra && l.situacao === sit).length;
      fornecedores.push({ doc: d, fornecedor: emitente, nome_sscrop: nomeSscrop && nomeSscrop.toUpperCase() !== String(emitente).toUpperCase() ? nomeSscrop : null,
        notas: r.linhas.filter((l) => l.compra).length, sem_recebimento: conta('sem_recebimento'), diferenca: conta('diferenca'), pelo_pedido: conta('pelo_pedido'),
        sem_nota: r.sem_nota.filter((y) => noPeriodo(y.data)).length, valor: r.totais.valor, valor_sem_recebimento: r.totais.valor_pendente, compras });
    }
    const compra = linhas.filter((l) => l.compra);
    const resumo = {};
    for (const sit of ['sem_recebimento', 'diferenca', 'pelo_pedido', 'ok', 'conjunto', 'unidade', 'nao_insumo']) {
      const ls = compra.filter((l) => l.situacao === sit);
      resumo[sit] = { notas: ls.length, valor: ls.reduce((a, l) => a + l.valor, 0) };
    }
    resumo.outras = { notas: linhas.length - compra.length, valor: linhas.filter((l) => !l.compra).reduce((a, l) => a + l.valor, 0) };
    resumo.sem_nota = { notas: semNota.length, valor: 0 };
    resumo.total = { notas: compra.length, valor: compra.reduce((a, l) => a + l.valor, 0) };
    linhas.sort((a, b) => String(b.emissao).localeCompare(String(a.emissao)));
    fornecedores.sort((a, b) => b.sem_recebimento - a.sem_recebimento || b.valor_sem_recebimento - a.valor_sem_recebimento || String(a.fornecedor).localeCompare(String(b.fornecedor)));
    res.json({ periodo: { de, ate }, resumo, linhas, sem_nota: semNota, fornecedores });
  }));

  /** ?doc=<CNPJ>&de=AAAA-MM-DD&ate=AAAA-MM-DD&destinatario=<nome> → compras, cruzamento nota a nota e recebido sem nota. */
  router.get('/auditoria/insumos', exigir(async (req, res) => {
    const doc = so(req.query.doc).slice(0, 14);
    if (doc.length < 11) return res.status(400).json({ error: 'Escolha o fornecedor.' });
    const de = DATA.test(String(req.query.de || '')) ? String(req.query.de) : '';
    const ate = DATA.test(String(req.query.ate || '')) ? String(req.query.ate) : '';
    const [{ notas: todas, itens, lancamentos }, pessoas, recebimentos] = await Promise.all([repo.auditoriaNotas(doc, { de, ate }), repo.auditoriaPessoas(), repo.auditoriaRecebimentos()]);
    const destinatarios = [...new Set(todas.map((n) => n.destinatario).filter(Boolean))].sort();
    const dest = String(req.query.destinatario || '');
    const notas = dest ? todas.filter((n) => n.destinatario === dest) : todas;
    const doFornecedor = recebimentos.filter((r) => so(r.fornecedor_doc) === doc);
    const r = cruzarInsumos({ notas, itens, recebimentos: doFornecedor, lancamentos });
    const noPeriodo = (d) => (!de || String(d) >= de) && (!ate || String(d) <= ate);
    r.sem_nota = r.sem_nota.filter((x) => noPeriodo(x.data)); // recebimento sem nota: só os do período
    r.totais.sem_nota = r.sem_nota.length;
    r.totais.quantidade_sem_nota = r.sem_nota.reduce((a, x) => a + x.quantidade, 0);
    const daPessoa = pessoas.filter((p) => so(p.documento) === doc);
    const compras = resumoCompras(await repo.auditoriaCompras(daPessoa.map((p) => p.id)), doFornecedor);
    res.json({ fornecedor: { doc, emitente: todas.at(-1)?.fornecedor || null, nome_sscrop: daPessoa[0]?.nome || null }, destinatarios, compras, ...r });
  }));
}

module.exports = { rotasAuditoria };
