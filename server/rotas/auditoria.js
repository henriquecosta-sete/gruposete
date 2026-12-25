'use strict';
/**
 * Rotas da tela Auditoria: recebimentos de insumos (SSCrop) × notas fiscais de compra do fornecedor. Ver server/auditoria.js.
 */

const { cruzarInsumos, resumoCompras, so, catalogoInsumos, pareceInsumo, numerosDoc, raizDoc } = require('../auditoria');

const Estoque = require('../auditoria-estoque');

const DATA = /^\d{4}-\d{2}-\d{2}$/;

function rotasAuditoria(router, { repo, api, rota, podeVerAuditoria, podeClassificarAuditoria = podeVerAuditoria }) {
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
    const [docsInsumo, recebimentos, pessoas, classificacoes, nomesInsumo, inicioReceptor] = await Promise.all([repo.auditoriaDocsInsumo(), repo.auditoriaRecebimentos(),
      repo.auditoriaPessoas(), repo.auditoriaClassificacoes(), repo.auditoriaCatalogoInsumos(), repo.auditoriaInicioReceptor()]);
    const catalogo = catalogoInsumos(nomesInsumo);
    const historicoDe = new Map(); // nota → classificações (a última vale)
    for (const c of classificacoes) { if (!historicoDe.has(c.nota_chave)) historicoDe.set(c.nota_chave, []); historicoDe.get(c.nota_chave).push(c); }
    // fornecedor = raiz do CNPJ (matriz e filiais juntas: a nota vem da filial, a pessoa na SSCrop é a matriz)
    const docs = [...new Set([...docsInsumo.map((d) => so(d.documento)), ...recebimentos.map((r) => so(r.fornecedor_doc))].filter((d) => d.length >= 11).map(raizDoc))];
    // notas emitidas até 120 dias antes do período também entram no cruzamento (o recebimento do começo do período pode
    // ser de uma nota emitida antes); na lista só ficam as emitidas no período
    const deAntes = de ? new Date(Date.parse(`${de}T12:00:00Z`) - 120 * 864e5).toISOString().slice(0, 10) : '';
    const { notas, itens, lancamentos } = await repo.auditoriaNotas(docs, { de: deAntes, ate });
    const agrupar = (lista, chave) => { const m = new Map(); for (const x of lista) { const k = chave(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
    const notasDe = agrupar(notas, (n) => raizDoc(n.fornecedor_doc));
    const itensDe = agrupar(itens, (i) => i.nota_chave);
    const lancDe = agrupar(lancamentos, (l) => String(l.nfe_id));
    const recDe = agrupar(recebimentos, (r) => raizDoc(r.fornecedor_doc));
    const pessoasDe = agrupar(pessoas, (p) => raizDoc(p.documento));
    const noPeriodo = (d) => (!de || String(d) >= de) && (!ate || String(d) <= ate);
    // recebido sem nota só a partir de 30 dias depois da nota mais antiga do receptor (antes, a nota não está lá)
    const semNotaDesde = inicioReceptor ? new Date(Date.parse(`${inicioReceptor}T12:00:00Z`) + 30 * 864e5).toISOString().slice(0, 10) : '';
    const semNotaConta = (d) => noPeriodo(d) && (!semNotaDesde || String(d) >= semNotaDesde);
    const soma = (ls) => ls.reduce((x, l) => x + l.valor, 0);
    const hoje = Date.now();
    const dias = (d) => (d ? Math.floor((hoje - new Date(`${d}T12:00:00`).getTime()) / 864e5) : null);
    const linhas = []; const semNota = []; const fornecedores = [];
    // fornecedores com nota no período ou com recebimento no período
    const ativos = new Set([...notasDe.keys(), ...recebimentos.filter((r) => noPeriodo(r.data)).map((r) => raizDoc(r.fornecedor_doc))]);
    const comprasTodas = await repo.auditoriaCompras(pessoas.filter((p) => ativos.has(raizDoc(p.documento))).map((p) => p.id));
    const docDaNota = new Map(notas.map((n) => [n.chave, so(n.fornecedor_doc)]));
    for (const d of ativos) {
      if (!d) continue;
      const ns = notasDe.get(d) || [];
      const its = ns.flatMap((n) => itensDe.get(n.chave) || []);
      const lancs = ns.flatMap((n) => lancDe.get(String(n.id_sscrop)) || []);
      const r = cruzarInsumos({ notas: ns, itens: its, recebimentos: recDe.get(d) || [], lancamentos: lancs });
      r.linhas = r.linhas.filter((l) => noPeriodo(l.emissao));
      for (const l of r.linhas) {
        l.parece_insumo = pareceInsumo(l.produtos, l.emitente, catalogo);
        const hist = historicoDe.get(l.chave);
        if (!hist) continue;
        l.historico = hist.map((c) => ({ classificacao: c.classificacao, motivo: c.motivo, em: c.criado_em, por: c.criado_por }));
        const ultima = hist.at(-1);
        // marcada à mão como não insumo: sai do alerta, guarda a situação calculada
        if (ultima.classificacao === 'nao_insumo' && l.compra) { l.situacao_calculada = l.situacao; l.situacao = 'nao_insumo'; l.marcada = l.historico.at(-1); }
      }
      const nomeSscrop = (pessoasDe.get(d) || [])[0]?.nome || null;
      const emitente = ns.at(-1)?.fornecedor || nomeSscrop || d;
      for (const l of r.linhas) linhas.push({ ...l, doc: d, emitente_doc: docDaNota.get(l.chave) || null, fornecedor: emitente, nome_sscrop: nomeSscrop, dias: dias(l.emissao) });
      for (const x of r.sem_nota.filter((y) => semNotaConta(y.data))) semNota.push({ ...x, doc: d, pessoa_doc: so(recebimentos.find((y) => y.id === x.id)?.fornecedor_doc) || null, fornecedor_nota: emitente, dias: dias(x.data) });
      const idsPessoa = new Set((pessoasDe.get(d) || []).map((p) => String(p.id)));
      const compras = resumoCompras(comprasTodas.filter((c) => idsPessoa.has(String(c.pessoa_id))), recDe.get(d) || []);
      const conta = (sit) => r.linhas.filter((l) => l.compra && l.situacao === sit).length;
      const cnpjs = [...new Set([...ns.map((n) => so(n.fornecedor_doc)), ...(pessoasDe.get(d) || []).map((p) => so(p.documento))].filter(Boolean))].sort();
      fornecedores.push({ doc: d, cnpjs, fornecedor: emitente, nome_sscrop: nomeSscrop && nomeSscrop.toUpperCase() !== String(emitente).toUpperCase() ? nomeSscrop : null,
        notas: r.linhas.filter((l) => l.compra).length, sem_recebimento: conta('sem_recebimento'), diferenca: conta('diferenca'), pelo_pedido: conta('pelo_pedido'),
        sem_nota: r.sem_nota.filter((y) => semNotaConta(y.data)).length, valor: soma(r.linhas.filter((l) => l.compra)), valor_sem_recebimento: soma(r.linhas.filter((l) => l.compra && l.situacao === 'sem_recebimento')), compras });
    }
    // a NF citada no recebimento sem nota existe no receptor? (de outro emitente, ou fora do período)
    const citadas = await repo.auditoriaNotasPorNumero(semNota.filter((x) => x.forma === 'nota').flatMap((x) => numerosDoc(x.documento)));
    for (const x of semNota) {
      if (x.forma !== 'nota') continue;
      const nums = numerosDoc(x.documento);
      x.notas_citadas = citadas.filter((n) => nums.includes(String(n.numero).replace(/^0+/, '')))
        .map((n) => ({ chave: n.chave, numero: n.numero, serie: n.serie, emissao: n.emissao, emitente: n.fornecedor, emitente_doc: so(n.fornecedor_doc),
          destinatario: n.destinatario, valor: Number(n.valor_total) || 0, mesmo_fornecedor: raizDoc(n.fornecedor_doc) === x.doc }));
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
    res.json({ periodo: { de, ate }, receptor_desde: inicioReceptor, sem_nota_desde: semNotaDesde, resumo, linhas, sem_nota: semNota, fornecedores, pode_classificar: Boolean(await podeClassificarAuditoria(req.sscropUsuario)) });
  }));

  /** O lançamento da compra na SSCrop (itens, recebimentos, parcelas), para a ficha do recebimento. */
  router.get('/auditoria/insumos/lancamento/:id', exigir(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Lançamento inválido.' });
    const l = await repo.auditoriaLancamento(id);
    if (!l) return res.status(404).json({ error: 'Lançamento não encontrado.' });
    res.json(l);
  }));

  /** Classifica a nota à mão: { chave, classificacao: 'nao_insumo' | 'desfeita', motivo }. Fica o histórico (quem, quando, por quê). */
  /** DANFE da NF-e: o PDF que a SSCrop gera (/nfe_receiveds/{id}/download.pdf), aberto no navegador. NFS-e não tem PDF na API. */
  router.get('/auditoria/insumos/nota/:chave/danfe', exigir(async (req, res) => {
    const texto = (status, msg) => res.status(status).type('text/plain; charset=utf-8').send(msg);
    const n = await repo.notaParaPdf(String(req.params.chave));
    if (!n) return texto(404, 'Nota não encontrada no receptor.');
    if (n.tipo !== 'nfe' || n.id_sscrop == null) return texto(404, 'Só NF-e tem DANFE: esta nota é de serviço (NFS-e) e a SSCrop não entrega o PDF dela.');
    if (!api || typeof api.baixar !== 'function') return texto(503, 'Conexão com a SSCrop indisponível.');
    let arq;
    try { arq = await api.baixar(`/nfe_receiveds/${encodeURIComponent(n.id_sscrop)}/download.pdf`); } catch (e) {
      return e.status === 404 ? texto(404, 'A SSCrop não tem o PDF (DANFE) desta nota.') : texto(502, `Não foi possível buscar o PDF na SSCrop agora. Tente de novo em instantes.`);
    }
    if (!/pdf/i.test(arq.tipo) && String(arq.conteudo.subarray(0, 5)) !== '%PDF-') return texto(502, 'A SSCrop não devolveu um PDF para esta nota.');
    const nome = `DANFE-${String(n.numero || n.id_sscrop).replace(/[^\w-]/g, '')}${n.serie ? `-${String(n.serie).replace(/[^\w-]/g, '')}` : ''}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nome}"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(arq.conteudo);
  }));

  router.post('/auditoria/insumos/classificar', exigir(async (req, res) => {
    if (!(await podeClassificarAuditoria(req.sscropUsuario))) return res.status(403).json({ error: 'Sem permissão para classificar notas na auditoria.' });
    const { chave, classificacao } = req.body || {};
    const motivo = String(req.body?.motivo || '').trim();
    if (!chave || typeof chave !== 'string') return res.status(400).json({ error: 'Nota inválida.' });
    if (!['nao_insumo', 'desfeita'].includes(classificacao)) return res.status(400).json({ error: 'Classificação inválida.' });
    if (classificacao === 'nao_insumo' && motivo.length < 3) return res.status(400).json({ error: 'Diga por que a nota não é de insumo.' });
    await repo.classificarNotaAuditoria(chave, classificacao, motivo, req.sscropUsuario);
    res.json({ ok: true });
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

  // --- Estoque por produto: safra + insumo → compras, baixas e estoque, que têm que bater, e o histórico
  router.get('/auditoria/estoque/produtos', exigir(async (req, res) => {
    const t = String(req.query.q || '').trim().slice(0, 60);
    res.json({ produtos: t.length < 2 ? [] : (await repo.auditoriaEstoqueProdutos(t)).map((x) => ({ ...x, id: Number(x.id) })) });
  }));
  // pontos de estoque × fazenda: o vínculo que separa o estoque por fazenda (ver: quem vê a auditoria; mudar: quem classifica)
  router.get('/auditoria/estoque/pontos', exigir(async (req, res) => {
    const [pontos, fazendas, mapa, tipos] = await Promise.all([repo.auditoriaPontosEstoque(), repo.auditoriaFazendas(), repo.auditoriaPontoFazenda(), repo.armazensTipo()]);
    res.json({
      pode_editar: Boolean(await podeClassificarAuditoria(req.sscropUsuario)),
      fazendas: fazendas.map((f) => ({ id: String(f.id), nome: f.nome })),
      pontos: pontos.filter((p) => ['I', 'F', 'P'].includes(String(p.usado_em || '').toUpperCase()))
        .map((p) => ({ id: String(p.id), nome: p.nome, usado_em: String(p.usado_em).toUpperCase(), ativo: Number(p.ativo) !== 0, fazenda_id: mapa[String(p.id)] ? String(mapa[String(p.id)]) : null,
          // armazém: próprio ou de terceiro (o apontado no portal; sem ele, o da SSCrop)
          ...(String(p.usado_em).toUpperCase() === 'P' ? { proprio: tipos[String(p.id)] ? tipos[String(p.id)] === 'proprio' : Number(p.proprio) !== 0 } : {}) })),
    });
  }));
  router.post('/auditoria/estoque/pontos', exigir(async (req, res) => {
    if (!(await podeClassificarAuditoria(req.sscropUsuario))) return res.status(403).json({ error: 'Sem permissão para mudar o vínculo dos pontos de estoque.' });
    const lista = Array.isArray(req.body?.pontos) ? req.body.pontos : null;
    if (!lista) return res.status(400).json({ error: 'Mande a lista dos pontos.' });
    const [pontos, fazendas] = await Promise.all([repo.auditoriaPontosEstoque(), repo.auditoriaFazendas()]);
    const idsPontos = new Set(pontos.map((p) => String(p.id)));
    const idsFaz = new Set(fazendas.map((f) => String(f.id)));
    const mapa = {};
    const tipos = {};
    const armazens = new Set(pontos.filter((p) => String(p.usado_em || '').toUpperCase() === 'P').map((p) => String(p.id)));
    for (const x of lista) {
      const pt = String(x?.id ?? '');
      const f = x?.fazenda_id == null || x.fazenda_id === '' ? null : String(x.fazenda_id);
      if (!idsPontos.has(pt)) return res.status(400).json({ error: `Ponto de estoque ${pt} não encontrado.` });
      if (f && !idsFaz.has(f)) return res.status(400).json({ error: `Fazenda ${f} não encontrada.` });
      if (f) mapa[pt] = f;
      if (armazens.has(pt) && typeof x?.proprio === 'boolean') tipos[pt] = x.proprio ? 'proprio' : 'terceiro';
    }
    await repo.salvarAuditoriaPontoFazenda(mapa);
    if (Object.keys(tipos).length) await repo.salvarArmazensTipo(tipos);
    res.json({ ok: true, vinculados: Object.keys(mapa).length });
  }));
  // quem e quando lançou um movimento na SSCrop (a pedido, linha a linha: buscar de todos deixaria a consulta lenta)
  router.get('/auditoria/estoque/lancamento', exigir(async (req, res) => {
    const tipo = String(req.query.tipo || '');
    const id = String(req.query.id || '');
    const data = String(req.query.data || '');
    if (!['outra', 'abastecimento', 'transferencia'].includes(tipo) || !/^\d+$/.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return res.status(400).json({ error: 'Lançamento inválido.' });
    if (!api) return res.status(503).json({ error: 'A consulta à SSCrop não está disponível aqui.' });
    const x = await Estoque.buscarLancamento(api, { tipo, id, data });
    if (!x) return res.status(404).json({ error: 'Lançamento não encontrado na SSCrop.' });
    const pessoa = x.pessoa_id == null ? null : await repo.auditoriaPessoaNome(x.pessoa_id);
    res.json({ criado_em: x.criado_em, alterado_em: x.alterado_em, pessoa: pessoa || null });
  }));
  // o que vem da SSCrop fica gravado por insumo (a consulta leva de 15 s a alguns minutos): a tela abre com a última consulta
  // e, se tiver mais de 10 min, pede de novo em segundo plano; ?atualizar=1 busca de novo e regrava
  const cacheSscrop = new Map();
  const consultaSscrop = async (produto, desde, atualizar) => {
    const chave = `${produto.id}|${desde || ''}`;
    let x = atualizar ? null : cacheSscrop.get(chave) || await repo.auditoriaConsultaSscrop(chave);
    if (!x) {
      x = { em: Date.now(), dados: await Estoque.buscarNaSscrop(api, produto, { desde }) };
      await repo.salvarAuditoriaConsultaSscrop(chave, x.em, x.dados);
    }
    cacheSscrop.set(chave, x);
    return x;
  };
  router.get('/auditoria/estoque', exigir(async (req, res) => {
    const id = Number(req.query.produto);
    if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ error: 'Escolha o produto.' });
    const produto = await repo.auditoriaEstoqueProduto(id);
    if (!produto) return res.status(404).json({ error: 'Produto não encontrado entre os insumos e combustíveis da SSCrop.' });
    if (!api) return res.status(503).json({ error: 'A consulta à SSCrop não está disponível aqui.' });
    const safras = (await repo.safras()).filter((x) => x.data_inicial && x.data_final);
    const s0 = req.query.safra && req.query.safra !== 'todas' ? safras.find((x) => String(x.id) === String(req.query.safra)) : null;
    if (req.query.safra && req.query.safra !== 'todas' && !s0) return res.status(400).json({ error: 'Safra não encontrada.' });
    // combustível: milhares de abastecimentos; a busca começa no início da safra (todo o histórico passaria do tempo)
    const comb = Estoque.eCombustivel(produto);
    if (comb && !s0) return res.status(400).json({ error: 'Para combustível, escolha uma safra: o histórico inteiro tem milhares de abastecimentos e a consulta à SSCrop passaria do tempo.' });
    const desde = comb ? s0.data_inicial : null;
    const doSscrop = await consultaSscrop(produto, desde, Boolean(req.query.atualizar));
    const [compras, recebimentos, pontos, fazendas, pontoFazenda, antes] = await Promise.all([repo.auditoriaEstoqueCompras(id), repo.auditoriaEstoqueRecebimentos(id),
      repo.auditoriaPontosEstoque(), repo.auditoriaFazendas(), repo.auditoriaPontoFazenda(), comb ? repo.auditoriaTanquesAntes(id, desde) : null]);
    const r = Estoque.montarCruzamento({ produto: { ...produto, id: Number(produto.id) }, ...doSscrop.dados, compras, recebimentos, pontos, fazendas, pontoFazenda, antes },
      { safra: s0 ? { id: String(s0.id), nome: s0.nome, de: s0.data_inicial, ate: s0.data_final } : null,
        fazenda: /^\d+$/.test(String(req.query.fazenda || '')) ? String(req.query.fazenda) : null, hoje: new Date().toLocaleDateString('sv-SE') });
    // combustível: o saldo dos tanques antes da safra fica guardado e só é refeito se o passado mudou na SSCrop (o total do
    // estoque menos o período não bate com o que foi guardado)
    const passadoMudou = comb && antes?.marca ? Estoque.mudancaNoPassado(antes.marca, Estoque.marcaDoPassado(doSscrop.dados)) : null;
    const tanquesDesatualizado = comb && (!antes || !antes.marca || Boolean(passadoMudou));
    return res.json({ ...r, tanques_desatualizado: tanquesDesatualizado, passado_mudou: passadoMudou, consultado_em: new Date(doSscrop.em).toISOString() });
  }));

  // combustível: calcula (na SSCrop, só leitura) e guarda o que entrou e saiu de cada tanque antes do início da safra
  router.post('/auditoria/estoque/tanques', exigir(async (req, res) => {
    const id = Number(req.body?.produto);
    const produto = id ? await repo.auditoriaEstoqueProduto(id) : null;
    if (!produto || !Estoque.eCombustivel(produto)) return res.status(400).json({ error: 'Escolha um combustível.' });
    if (!api) return res.status(503).json({ error: 'A consulta à SSCrop não está disponível aqui.' });
    const s0 = (await repo.safras()).find((x) => String(x.id) === String(req.body?.safra) && x.data_inicial);
    if (!s0) return res.status(400).json({ error: 'Escolha a safra.' });
    // junto, a consulta do período (regravada): dela sai a marca do passado, para saber depois se algo de antes mudou
    const [antes, doSscrop] = await Promise.all([Estoque.buscarTanquesAntes(api, produto, s0.data_inicial), consultaSscrop(produto, s0.data_inicial, true)]);
    if (!antes) return res.status(400).json({ error: 'A SSCrop não tem ponto de estoque padrão de combustível: o saldo por tanque não dá para calcular.' });
    antes.marca = Estoque.marcaDoPassado(doSscrop.dados);
    await repo.salvarAuditoriaTanquesAntes(id, s0.data_inicial, antes);
    res.json({ ok: true, calculado_em: antes.calculado_em });
  }));
}

module.exports = { rotasAuditoria };
