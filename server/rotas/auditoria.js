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
   * Alertas (todos os fornecedores de insumo, sem escolher): notas de compra emitidas sem recebimento lançado na SSCrop
   * e as com quantidade diferente. Fornecedor de insumo = com compra de insumo lançada ou com recebimento de insumo.
   * ?de=&ate= (emissão).
   */
  router.get('/auditoria/insumos/alertas', exigir(async (req, res) => {
    const de = DATA.test(String(req.query.de || '')) ? String(req.query.de) : '';
    const ate = DATA.test(String(req.query.ate || '')) ? String(req.query.ate) : '';
    const [docsInsumo, recebimentos] = await Promise.all([repo.auditoriaDocsInsumo(), repo.auditoriaRecebimentos()]);
    const docs = [...new Set([...docsInsumo.map((d) => so(d.documento)), ...recebimentos.map((r) => so(r.fornecedor_doc))].filter((d) => d.length >= 11))];
    const { notas, itens, lancamentos } = await repo.auditoriaNotas(docs, { de, ate });
    const porDoc = new Map();
    for (const n of notas) { const d = so(n.fornecedor_doc); if (!porDoc.has(d)) porDoc.set(d, []); porDoc.get(d).push(n); }
    const recDe = new Map();
    for (const r of recebimentos) { const d = so(r.fornecedor_doc); if (!recDe.has(d)) recDe.set(d, []); recDe.get(d).push(r); }
    const hoje = Date.now();
    const sem = []; const dif = [];
    for (const [d, ns] of porDoc) {
      const chaves = new Set(ns.map((n) => n.chave));
      const ids = new Set(ns.map((n) => String(n.id_sscrop)));
      const r = cruzarInsumos({ notas: ns, itens: itens.filter((i) => chaves.has(i.nota_chave)), recebimentos: recDe.get(d) || [],
        lancamentos: lancamentos.filter((l) => ids.has(String(l.nfe_id))) });
      for (const l of r.linhas.filter((x) => x.compra)) {
        const linha = { doc: d, fornecedor: l.emitente, numero: l.numero, serie: l.serie, emissao: l.emissao, produtos: l.produtos, quantidade: l.quantidade,
          unidade: l.unidade, recebido: l.recebido, diferenca: l.diferenca, valor: l.valor, destinatario: l.destinatario, despesa: l.despesa,
          dias: l.emissao ? Math.floor((hoje - new Date(`${l.emissao}T12:00:00`).getTime()) / 864e5) : null };
        if (l.situacao === 'sem_recebimento') sem.push(linha);
        else if (l.situacao === 'diferenca') dif.push(linha);
      }
    }
    sem.sort((a, b) => String(a.emissao).localeCompare(String(b.emissao)));
    dif.sort((a, b) => Math.abs(b.diferenca) - Math.abs(a.diferenca));
    res.json({ sem_recebimento: sem, diferencas: dif, fornecedores: porDoc.size,
      valor_sem_recebimento: sem.reduce((a, x) => a + x.valor, 0), notas_conferidas: notas.length });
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
