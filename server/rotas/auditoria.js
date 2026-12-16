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
    res.json({ fornecedores: lista, recebimentos_total: recebimentos.length, recebimentos_sem_compra: recebimentos.filter((r) => !r.lancamento_id).length });
  }));

  /** ?doc=<CNPJ>&de=AAAA-MM-DD&ate=AAAA-MM-DD&destinatario=<nome> → compras, cruzamento nota a nota e recebido sem nota. */
  router.get('/auditoria/insumos', exigir(async (req, res) => {
    const doc = so(req.query.doc).slice(0, 14);
    if (doc.length < 11) return res.status(400).json({ error: 'Escolha o fornecedor.' });
    const de = DATA.test(String(req.query.de || '')) ? String(req.query.de) : '';
    const ate = DATA.test(String(req.query.ate || '')) ? String(req.query.ate) : '';
    const [{ notas: todas, itens }, pessoas, recebimentos] = await Promise.all([repo.auditoriaNotas(doc, { de, ate }), repo.auditoriaPessoas(), repo.auditoriaRecebimentos()]);
    const destinatarios = [...new Set(todas.map((n) => n.destinatario).filter(Boolean))].sort();
    const dest = String(req.query.destinatario || '');
    const notas = dest ? todas.filter((n) => n.destinatario === dest) : todas;
    const doFornecedor = recebimentos.filter((r) => so(r.fornecedor_doc) === doc);
    const r = cruzarInsumos({ notas, itens, recebimentos: doFornecedor });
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
