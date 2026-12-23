'use strict';
/**
 * Banco do fluxo de compras (tabelas sup_*), pela mesma função `query(sql, params)` do módulo. Placeholders `?`.
 */

const crypto = require('node:crypto');
const { palavrasNome, PERFIS_PADRAO } = require('./fluxo');

const agora = () => new Date().toISOString();
const novoId = () => crypto.randomUUID();

function criarRepoSuprimentos({ query, dialeto = 'postgres' }) {
  function q(sql, params = []) {
    let texto = sql;
    if (dialeto === 'postgres') { let n = 0; texto = sql.replace(/\?/g, () => `$${++n}`); }
    return Promise.resolve(query(texto, params)).then((r) => (Array.isArray(r) ? r : []));
  }
  const um = async (sql, params) => (await q(sql, params))[0] || null;
  /** INSERT de um objeto (colunas = chaves). */
  const inserir = (tabela, obj) => {
    const cols = Object.keys(obj);
    return q(`INSERT INTO ${tabela} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => obj[c]));
  };
  /** UPDATE de um objeto pela chave `id`. */
  const atualizar = (tabela, id, obj) => {
    const cols = Object.keys(obj);
    if (!cols.length) return Promise.resolve([]);
    return q(`UPDATE ${tabela} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => obj[c]), id]);
  };

  // --- perfis de acesso (tabela pequena: fica 30 s em memória; quem salva limpa)
  const lista = (t) => String(t || '').split(',').map((x) => x.trim()).filter(Boolean);
  let cachePerfis = null;
  const mapaPerfis = async () => {
    if (cachePerfis && Date.now() - cachePerfis.em < 30000) return cachePerfis.mapa;
    const mapa = new Map((await q('SELECT * FROM sup_perfis ORDER BY nome')).map((r) => [r.id, r]));
    cachePerfis = { em: Date.now(), mapa };
    return mapa;
  };
  /** Junta ao usuário as permissões dos perfis dele (u.permissoes: "recurso.acao" separados por vírgula). */
  const comPermissoes = async (u) => {
    if (!u || u.perfis == null) return u;
    const m = await mapaPerfis();
    return { ...u, permissoes: [...new Set(lista(u.perfis).flatMap((id) => lista(m.get(id)?.permissoes)))].join(',') };
  };
  const perfis = {
    listar: async () => [...(await mapaPerfis()).values()],
    salvar: async ({ id, nome, permissoes }) => {
      cachePerfis = null;
      if (id) { await atualizar('sup_perfis', id, { nome, permissoes }); return id; }
      const novo = novoId();
      await inserir('sup_perfis', { id: novo, nome, permissoes, criado_em: agora() });
      return novo;
    },
    apagar: async (id) => { cachePerfis = null; await q('DELETE FROM sup_perfis WHERE id = ?', [id]); },
    /** Quantos usuários usam o perfil. */
    emUso: async (id) => (await q('SELECT id, perfis FROM sup_usuarios')).filter((u) => lista(u.perfis).includes(id)).length,
    /**
     * Primeira vez: cria um perfil por papel antigo (com o que o papel já fazia) e marca nos usuários os perfis dos
     * papéis deles. Não apaga os papéis (o administrador continua valendo pelo cadastro). Ids fixos: rodar duas vezes
     * (dois servidores ao mesmo tempo) não duplica.
     */
    migrar: async () => {
      if (Number((await um('SELECT COUNT(*) AS n FROM sup_perfis'))?.n || 0) > 0) return false;
      for (const [papel, x] of Object.entries(PERFIS_PADRAO)) {
        // eslint-disable-next-line no-await-in-loop
        await inserir('sup_perfis', { id: `padrao-${papel}`, nome: x.nome, permissoes: x.permissoes.join(','), criado_em: agora() }).catch(() => {});
      }
      for (const u of await q('SELECT id, papeis FROM sup_usuarios WHERE perfis IS NULL')) {
        const ids = lista(u.papeis).filter((p) => PERFIS_PADRAO[p]).map((p) => `padrao-${p}`).join(',');
        // eslint-disable-next-line no-await-in-loop
        await q('UPDATE sup_usuarios SET perfis = ? WHERE id = ? AND perfis IS NULL', [ids, u.id]);
      }
      cachePerfis = null;
      return true;
    },
  };

  // --- usuários e sessões
  const usuarios = {
    contar: async () => Number((await um('SELECT COUNT(*) AS n FROM sup_usuarios'))?.n || 0),
    listar: async () => Promise.all((await q('SELECT id, nome, email, papeis, perfis, alcada, ativo, criado_em, aprovador_sol_id, aprovador_ped_id, superior_id FROM sup_usuarios ORDER BY nome')).map(comPermissoes)),
    porEmail: async (email) => comPermissoes(await um('SELECT * FROM sup_usuarios WHERE LOWER(email) = ?', [String(email).toLowerCase()])),
    porId: async (id) => comPermissoes(await um('SELECT id, nome, email, papeis, perfis, alcada, ativo, aprovador_sol_id, aprovador_ped_id, superior_id FROM sup_usuarios WHERE id = ?', [id])),
    criar: async (u) => { const id = novoId(); await inserir('sup_usuarios', { id, ...u, criado_em: agora() }); return id; },
    atualizar: (id, u) => atualizar('sup_usuarios', id, u),
  };
  const sessoes = {
    criar: (tokenHash, usuarioId, dias = 7) => inserir('sup_sessoes', { token_hash: tokenHash, usuario_id: usuarioId, criado_em: agora(),
      expira_em: new Date(Date.now() + dias * 86400000).toISOString() }),
    usuario: async (tokenHash) => comPermissoes(await um(`SELECT u.id, u.nome, u.email, u.papeis, u.perfis, u.alcada, u.ativo FROM sup_sessoes s JOIN sup_usuarios u ON u.id = s.usuario_id
      WHERE s.token_hash = ? AND s.expira_em > ? AND u.ativo = 1`, [tokenHash, agora()])),
    apagar: (tokenHash) => q('DELETE FROM sup_sessoes WHERE token_hash = ?', [tokenHash]),
    apagarDoUsuario: (usuarioId) => q('DELETE FROM sup_sessoes WHERE usuario_id = ?', [usuarioId]),
  };

  // --- redefinir senha (link de uso único por e-mail)
  const senhaReset = {
    criar: (tokenHash, usuarioId, minutos = 60) => inserir('sup_senha_reset', { token_hash: tokenHash, usuario_id: usuarioId, criado_em: agora(),
      expira_em: new Date(Date.now() + minutos * 60000).toISOString(), usado_em: null }),
    obter: (tokenHash) => um('SELECT * FROM sup_senha_reset WHERE token_hash = ?', [tokenHash]),
    ultimo: async (usuarioId) => (await um('SELECT MAX(criado_em) AS em FROM sup_senha_reset WHERE usuario_id = ?', [usuarioId]))?.em || null,
    usar: (tokenHash) => q('UPDATE sup_senha_reset SET usado_em = ? WHERE token_hash = ? AND usado_em IS NULL', [agora(), tokenHash]),
    apagarDoUsuario: (usuarioId) => q('DELETE FROM sup_senha_reset WHERE usuario_id = ?', [usuarioId]),
  };

  // --- aprovação por e-mail (links de uso único)
  const aprovacaoEmail = {
    /** canal: null = e-mail; 'link' = link copiado no portal e mandado ao aprovador (WhatsApp etc.). */
    criar: (tokenHash, tipo, alvoId, usuarioId, dias = 7, canal = null) => inserir('sup_aprovacao_email', { token_hash: tokenHash, tipo, alvo_id: alvoId, usuario_id: usuarioId,
      criado_em: agora(), expira_em: new Date(Date.now() + dias * 86400000).toISOString(), usado_em: null, canal }),
    obter: (tokenHash) => um('SELECT * FROM sup_aprovacao_email WHERE token_hash = ?', [tokenHash]),
    /** Quando foi o último envio do item por e-mail (trava o reenvio repetido; o link copiado não conta). */
    ultimoEnvio: async (tipo, alvoId) => (await um('SELECT MAX(criado_em) AS em FROM sup_aprovacao_email WHERE tipo = ? AND alvo_id = ? AND canal IS NULL', [tipo, alvoId]))?.em || null,
    apagar: (tokenHash) => q('DELETE FROM sup_aprovacao_email WHERE token_hash = ?', [tokenHash]),
    /** Os links (e-mail, Outlook, copiado) da solicitação ou pedido deixam de valer: ex.: editada durante a aprovação. */
    apagarDe: (tipo, alvoId) => q('DELETE FROM sup_aprovacao_email WHERE tipo = ? AND alvo_id = ?', [tipo, String(alvoId)]),
    usar: (tokenHash) => q('UPDATE sup_aprovacao_email SET usado_em = ? WHERE token_hash = ? AND usado_em IS NULL', [agora(), tokenHash]),
  };

  // --- distribuição entre compradores
  const config = {
    obter: async (chave) => (await um('SELECT valor FROM sup_config WHERE chave = ?', [chave]))?.valor ?? null,
    gravar: async (chave, valor) => {
      await q('DELETE FROM sup_config WHERE chave = ?', [chave]);
      await inserir('sup_config', { chave, valor: valor == null ? null : String(valor) });
    },
  };
  /** De-para do fornecedor (item da cotação dele → nosso item), pela chave do fornecedor (raiz do CNPJ ou nome). */
  const depara = {
    doFornecedor: (chave) => q('SELECT * FROM sup_depara_fornecedor WHERE fornecedor_chave = ? ORDER BY atualizado_em DESC', [chave]),
    /** Grava os vínculos confirmados; o novo substitui o anterior do mesmo item do fornecedor ou do mesmo nosso item. */
    gravar: async (chave, lista) => {
      for (const v of lista) {
        /* eslint-disable no-await-in-loop */
        if (v.codigo_fornecedor) await q('DELETE FROM sup_depara_fornecedor WHERE fornecedor_chave = ? AND codigo_fornecedor = ?', [chave, v.codigo_fornecedor]);
        else await q('DELETE FROM sup_depara_fornecedor WHERE fornecedor_chave = ? AND codigo_fornecedor IS NULL AND descricao_fornecedor = ?', [chave, v.descricao_fornecedor]);
        if (v.item_id) await q('DELETE FROM sup_depara_fornecedor WHERE fornecedor_chave = ? AND item_id = ?', [chave, v.item_id]);
        else await q('DELETE FROM sup_depara_fornecedor WHERE fornecedor_chave = ? AND item_id IS NULL AND descricao_item = ?', [chave, v.descricao_item]);
        await inserir('sup_depara_fornecedor', { id: novoId(), fornecedor_chave: chave, codigo_fornecedor: v.codigo_fornecedor || null,
          descricao_fornecedor: v.descricao_fornecedor ? String(v.descricao_fornecedor).slice(0, 500) : null, item_id: v.item_id || null,
          descricao_item: v.descricao_item ? String(v.descricao_item).slice(0, 500) : null, atualizado_em: agora() });
        /* eslint-enable no-await-in-loop */
      }
    },
  };
  const distribuicao = {
    /** Categorias dos itens compráveis (insumos, combustíveis, outros), com quantos itens cada. */
    categorias: () => q(`SELECT c.id, c.nome, COUNT(t.id) AS n_itens FROM sscrop_tipos_despesa c
      JOIN sscrop_tipos_despesa t ON t.categoria_id = c.id AND t.e_categoria = 0 AND t.ativo = 1 AND t.excluido_em IS NULL AND t.tipo_sistema IN ('I', 'F', 'O')
      WHERE c.excluido_em IS NULL GROUP BY c.id, c.nome ORDER BY c.nome`),
    regras: () => q('SELECT categoria_id, usuario_id FROM sup_comprador_categorias'),
    gravarRegras: async (regras) => {
      await q('DELETE FROM sup_comprador_categorias');
      for (const r of regras) {
        // eslint-disable-next-line no-await-in-loop
        await inserir('sup_comprador_categorias', { categoria_id: r.categoria_id, usuario_id: r.usuario_id });
      }
    },
    /** Categoria de cada item da SSCrop: Map(item_id → categoria_id). */
    categoriaDosItens: async (ids) => {
      const lista = [...new Set(ids.filter(Boolean).map(Number))];
      if (!lista.length) return new Map();
      const r = await q(`SELECT id, categoria_id FROM sscrop_tipos_despesa WHERE id IN (${lista.map(() => '?').join(', ')})`, lista);
      return new Map(r.map((x) => [Number(x.id), x.categoria_id == null ? null : Number(x.categoria_id)]));
    },
  };

  /** Próximo número do tipo (SC, CT, PC). */
  async function proximoNumero(tipo) {
    const atual = await um('SELECT ultimo FROM sup_numeracao WHERE tipo = ?', [tipo]);
    if (!atual) { await inserir('sup_numeracao', { tipo, ultimo: 1 }); return 1; }
    await q('UPDATE sup_numeracao SET ultimo = ultimo + 1 WHERE tipo = ?', [tipo]);
    return Number((await um('SELECT ultimo FROM sup_numeracao WHERE tipo = ?', [tipo])).ultimo);
  }

  // --- cadastros da SSCrop
  /** Itens compráveis (insumos, combustíveis e outros estoques), com a categoria e a unidade. */
  /** Itens da categoria Serviços da SSCrop (solicitação de serviço): sem texto, todos. */
  const servicosSscrop = (texto = '', limite = 60) => {
    const t = `%${String(texto).trim().toLowerCase()}%`;
    return q(`SELECT t.id, t.nome, t.tipo_sistema, t.fabricante, c.nome AS categoria, COALESCE(un.sigla, 'SV') AS unidade, un.nome AS unidade_nome
      FROM sscrop_tipos_despesa t JOIN sscrop_tipos_despesa c ON c.id = t.categoria_id LEFT JOIN sscrop_unidades un ON un.id = t.unidade_id
      WHERE t.excluido_em IS NULL AND t.e_categoria = 0 AND t.ativo = 1 AND c.excluido_em IS NULL AND LOWER(c.nome) LIKE 'servi%'
        AND (LOWER(t.nome) LIKE ? OR CAST(t.id AS ${dialeto === 'postgres' ? 'VARCHAR(20)' : 'CHAR(20)'}) = ?)
      ORDER BY t.nome LIMIT ${Number(limite) || 60}`, [t, String(texto).trim()]);
  };
  const itensSscrop = (texto = '', limite = 40) => {
    const t = `%${String(texto).trim().toLowerCase()}%`;
    return q(`SELECT t.id, t.nome, t.tipo_sistema, t.fabricante, c.nome AS categoria, un.sigla AS unidade, un.nome AS unidade_nome
      FROM sscrop_tipos_despesa t LEFT JOIN sscrop_tipos_despesa c ON c.id = t.categoria_id LEFT JOIN sscrop_unidades un ON un.id = t.unidade_id
      WHERE t.excluido_em IS NULL AND t.e_categoria = 0 AND t.ativo = 1 AND t.tipo_sistema IN ('I', 'F', 'O')
        AND (LOWER(t.nome) LIKE ? OR CAST(t.id AS ${dialeto === 'postgres' ? 'VARCHAR(20)' : 'CHAR(20)'}) = ? OR LOWER(COALESCE(t.fabricante, '')) LIKE ?)
      ORDER BY t.nome LIMIT ${Number(limite) || 40}`, [t, String(texto).trim(), t]);
  };
  /** Produtos da SSCrop pelo id (itens, não categorias; inclusive os de Serviços): Map(id → { id, nome, categoria, unidade }). */
  const produtos = async (ids) => {
    const lista = [...new Set(ids.filter(Boolean).map(Number).filter(Number.isFinite))];
    if (!lista.length) return new Map();
    const r = await q(`SELECT t.id, t.nome, c.nome AS categoria, un.sigla AS unidade FROM sscrop_tipos_despesa t
      LEFT JOIN sscrop_tipos_despesa c ON c.id = t.categoria_id LEFT JOIN sscrop_unidades un ON un.id = t.unidade_id
      WHERE t.excluido_em IS NULL AND t.e_categoria = 0 AND t.id IN (${lista.map(() => '?').join(', ')})`, lista);
    return new Map(r.map((x) => [Number(x.id), { id: Number(x.id), nome: x.nome, categoria: x.categoria || null, unidade: x.unidade || null }]));
  };
  /** Máquinas/imobilizado (tipos de despesa do grupo Máquinas): código, descrição, marca, chassi e ano. */
  const COLS_MAQ = 't.id, t.nome AS descricao, t.imobilizado AS codigo, t.marca, t.chassi, t.ano_fabricacao, t.tipo_maquina, t.controla_horimetro, t.ultimo_horimetro, t.ativo';
  const maquinas = (texto = '', limite = 500) => {
    const t = `%${String(texto).trim().toLowerCase()}%`;
    return q(`SELECT ${COLS_MAQ} FROM sscrop_tipos_despesa t
      WHERE t.excluido_em IS NULL AND t.e_categoria = 0 AND t.tipo_sistema = 'M' AND t.ativo = 1
        AND (LOWER(t.nome) LIKE ? OR LOWER(COALESCE(t.imobilizado, '')) LIKE ? OR LOWER(COALESCE(t.chassi, '')) LIKE ? OR LOWER(COALESCE(t.marca, '')) LIKE ?)
      ORDER BY CASE WHEN t.imobilizado IS NULL THEN 1 ELSE 0 END, t.imobilizado, t.nome LIMIT ${Number(limite) || 500}`, [t, t, t, t]);
  };
  const maquina = (id) => um(`SELECT ${COLS_MAQ} FROM sscrop_tipos_despesa t WHERE t.id = ?`, [id]);
  const cadastros = async () => {
    const [fazendas, safras, pontosEstoque] = await Promise.all([
      q('SELECT id, nome FROM sscrop_fazendas WHERE excluido_em IS NULL ORDER BY nome'),
      q('SELECT id, nome, padrao, encerrada FROM sscrop_safras WHERE excluido_em IS NULL ORDER BY data_inicial DESC'),
      q('SELECT id, nome, usado_em FROM sscrop_pontos_estoque WHERE excluido_em IS NULL AND ativo = 1 ORDER BY nome'),
    ]);
    return { fazendas, safras, pontos_estoque: pontosEstoque };
  };
  const dolarPtax = async () => Number((await um("SELECT valor FROM sscrop_dolar WHERE codigo = 'PTAX' AND excluido_em IS NULL"))?.valor) || null;
  /**
   * Fornecedores para a cotação: os das notas de compra (com a data da última compra, primeiro) e os do cadastro de
   * pessoas da SSCrop do tipo fornecedor (V) ou transportadora (T), para achar quem foi cadastrado e ainda não vendeu.
   * Funcionários (E) e clientes (C) ficam fora. CNPJ busca com ou sem pontuação; um CNPJ aparece uma vez só.
   */
  const fornecedoresConhecidos = async (texto = '') => {
    const bruto = String(texto).trim().toLowerCase();
    const t = `%${bruto}%`;
    const dig = bruto.replace(/\D/g, '');
    const d = dig.length >= 4 ? `%${dig}%` : '#'; // '#' não casa com nenhum documento
    const so = (col) => `REPLACE(REPLACE(REPLACE(COALESCE(${col}, ''), '.', ''), '/', ''), '-', '')`;
    const [notas, pessoas] = await Promise.all([
      q(`SELECT fornecedor AS nome, fornecedor_doc AS documento, MAX(emissao) AS ultima FROM sscrop_notas_compra
        WHERE excluido_em IS NULL AND fornecedor IS NOT NULL AND (LOWER(fornecedor) LIKE ? OR fornecedor_doc LIKE ? OR ${so('fornecedor_doc')} LIKE ?)
        GROUP BY fornecedor, fornecedor_doc ORDER BY MAX(emissao) DESC LIMIT 20`, [t, t, d]),
      q(`SELECT nome, documento FROM sscrop_pessoas
        WHERE excluido_em IS NULL AND tipo IN ('V', 'T') AND nome IS NOT NULL AND (LOWER(nome) LIKE ? OR documento LIKE ? OR ${so('documento')} LIKE ?)
        ORDER BY nome LIMIT 40`, [t, t, d]),
    ]);
    const chave = (f) => String(f.documento || '').replace(/\D/g, '') || `nome:${String(f.nome).trim().toLowerCase()}`;
    const vistos = new Set();
    const lista = [];
    for (const f of [...notas, ...pessoas.map((p) => ({ ...p, ultima: null }))]) {
      const k = chave(f);
      if (vistos.has(k)) continue;
      vistos.add(k);
      lista.push(f);
    }
    return lista.slice(0, 20);
  };

  // --- solicitações
  const solicitacoes = {
    listar: () => q(`SELECT s.*, u.nome AS solicitante, a.nome AS aprovador, cp.nome AS comprador,
      (SELECT COUNT(*) FROM sup_solicitacao_itens i WHERE i.solicitacao_id = s.id) AS n_itens
      FROM sup_solicitacoes s LEFT JOIN sup_usuarios u ON u.id = s.solicitante_id LEFT JOIN sup_usuarios a ON a.id = s.aprovado_por
      LEFT JOIN sup_usuarios cp ON cp.id = s.comprador_id
      ORDER BY s.numero DESC`),
    obter: (id) => um(`SELECT s.*, u.nome AS solicitante, a.nome AS aprovador, cp.nome AS comprador,
      (SELECT o.numero FROM sup_solicitacoes o WHERE o.id = s.origem_id) AS origem_numero FROM sup_solicitacoes s
      LEFT JOIN sup_usuarios u ON u.id = s.solicitante_id LEFT JOIN sup_usuarios a ON a.id = s.aprovado_por
      LEFT JOIN sup_usuarios cp ON cp.id = s.comprador_id WHERE s.id = ?`, [id]),
    /** Item retirado ou recotado (com o motivo): sai da compra sem sumir da solicitação. */
    marcarItem: (id, ordem, situacao, motivo) => q('UPDATE sup_solicitacao_itens SET situacao = ?, situacao_motivo = ? WHERE solicitacao_id = ? AND ordem = ?',
      [situacao, motivo ? String(motivo).slice(0, 500) : null, id, ordem]),
    itens: (id) => q('SELECT * FROM sup_solicitacao_itens WHERE solicitacao_id = ? ORDER BY ordem', [id]),
    criar: async (s, itens) => {
      const id = novoId();
      await inserir('sup_solicitacoes', { id, numero: await proximoNumero('SC'), ...s, criado_em: agora(), atualizado_em: agora() });
      await solicitacoes.gravarItens(id, itens);
      return id;
    },
    atualizar: (id, s) => atualizar('sup_solicitacoes', id, { ...s, atualizado_em: agora() }),
    /** Exclui a solicitação e tudo dela (cotação, fornecedores, preços, pedidos, anexos e histórico). */
    excluir: async (id) => {
      const cot = await um('SELECT id FROM sup_cotacoes WHERE solicitacao_id = ?', [id]);
      const peds = await q('SELECT id FROM sup_pedidos WHERE solicitacao_id = ?', [id]);
      for (const p of peds) {
        // eslint-disable-next-line no-await-in-loop
        await q('DELETE FROM sup_pedido_itens WHERE pedido_id = ?', [p.id]);
        // eslint-disable-next-line no-await-in-loop
        await q("DELETE FROM sup_anexos WHERE entidade = 'pedido' AND entidade_id = ?", [p.id]);
      }
      await q('DELETE FROM sup_pedidos WHERE solicitacao_id = ?', [id]);
      if (cot) await descartarCotacao(cot.id);
      await q("DELETE FROM sup_anexos WHERE entidade = 'solicitacao' AND entidade_id = ?", [id]);
      await q('DELETE FROM sup_solicitacao_itens WHERE solicitacao_id = ?', [id]);
      await q('DELETE FROM sup_historico WHERE solicitacao_id = ?', [id]);
      await q('DELETE FROM sup_solicitacoes WHERE id = ?', [id]);
    },
    gravarItens: async (id, itens) => {
      await q('DELETE FROM sup_solicitacao_itens WHERE solicitacao_id = ?', [id]);
      let ordem = 0;
      for (const it of itens) {
        ordem += 1;
        // eslint-disable-next-line no-await-in-loop
        await inserir('sup_solicitacao_itens', { solicitacao_id: id, ordem, item_id: it.item_id || null, codigo: it.codigo || null,
          descricao: it.descricao, unidade: it.unidade || null, quantidade: it.quantidade, observacao: it.observacao || null });
      }
    },
  };

  // --- cotações
  /** Apaga a cotação e o que é dela (fornecedores, preços, anexos dos fornecedores e do mapa). */
  async function descartarCotacao(cotId) {
    await q("DELETE FROM sup_anexos WHERE entidade = 'fornecedor' AND entidade_id IN (SELECT id FROM sup_cotacao_fornecedores WHERE cotacao_id = ?)", [cotId]);
    await q("DELETE FROM sup_anexos WHERE entidade = 'cotacao' AND entidade_id = ?", [cotId]);
    await q('DELETE FROM sup_cotacao_precos WHERE cotacao_id = ?', [cotId]);
    await q('DELETE FROM sup_cotacao_fornecedores WHERE cotacao_id = ?', [cotId]);
    await q('DELETE FROM sup_cotacoes WHERE id = ?', [cotId]);
  }

  const cotacoes = {
    daSolicitacao: (solId) => um('SELECT * FROM sup_cotacoes WHERE solicitacao_id = ?', [solId]),
    descartar: descartarCotacao,
    todas: () => q('SELECT * FROM sup_cotacoes'),
    obter: (id) => um('SELECT * FROM sup_cotacoes WHERE id = ?', [id]),
    criar: async (c) => { const id = novoId(); await inserir('sup_cotacoes', { id, numero: await proximoNumero('CT'), ...c, criado_em: agora() }); return id; },
    atualizar: (id, c) => atualizar('sup_cotacoes', id, c),
    fornecedores: (id) => q('SELECT * FROM sup_cotacao_fornecedores WHERE cotacao_id = ? ORDER BY nome', [id]),
    fornecedor: (id) => um('SELECT * FROM sup_cotacao_fornecedores WHERE id = ?', [id]),
    addFornecedor: async (f) => { const id = novoId(); await inserir('sup_cotacao_fornecedores', { id, ...f }); return id; },
    atualizarFornecedor: (id, f) => atualizar('sup_cotacao_fornecedores', id, f),
    removerFornecedor: async (id) => { await q('DELETE FROM sup_cotacao_precos WHERE fornecedor_id = ?', [id]); await q('DELETE FROM sup_cotacao_fornecedores WHERE id = ?', [id]); },
    precos: (id) => q('SELECT * FROM sup_cotacao_precos WHERE cotacao_id = ?', [id]),
    gravarPrecos: async (cotacaoId, fornecedorId, precos) => {
      await q('DELETE FROM sup_cotacao_precos WHERE cotacao_id = ? AND fornecedor_id = ?', [cotacaoId, fornecedorId]);
      for (const p of precos) {
        // eslint-disable-next-line no-await-in-loop
        await inserir('sup_cotacao_precos', { cotacao_id: cotacaoId, fornecedor_id: fornecedorId, ordem: p.ordem, preco_unitario: p.preco_unitario,
          preco_cheio: Number(p.preco_cheio) > Number(p.preco_unitario) ? p.preco_cheio : null, quantidade: p.quantidade ?? null, marca: p.marca || null, observacao: p.observacao || null, escolhido: 0,
          situacao: ['nao_tem', 'similar'].includes(p.situacao) ? p.situacao : null });
      }
    },
    /** escolhas: [{ ordem, fornecedor_id | null }]: marca o preço escolhido de cada item. */
    escolher: async (cotacaoId, escolhas) => {
      await q('UPDATE sup_cotacao_precos SET escolhido = 0 WHERE cotacao_id = ?', [cotacaoId]);
      for (const e of escolhas.filter((x) => x.fornecedor_id)) {
        // eslint-disable-next-line no-await-in-loop
        await q('UPDATE sup_cotacao_precos SET escolhido = 1 WHERE cotacao_id = ? AND fornecedor_id = ? AND ordem = ?', [cotacaoId, e.fornecedor_id, e.ordem]);
      }
    },
  };

  // --- pedidos
  const pedidos = {
    daSolicitacao: (solId) => q(`SELECT p.*, a.nome AS aprovador, c.nome AS comprador FROM sup_pedidos p LEFT JOIN sup_usuarios a ON a.id = p.aprovado_por
      LEFT JOIN sup_usuarios c ON c.id = p.criado_por WHERE p.solicitacao_id = ? ORDER BY p.numero`, [solId]),
    todos: () => q(`SELECT p.*, a.nome AS aprovador FROM sup_pedidos p LEFT JOIN sup_usuarios a ON a.id = p.aprovado_por ORDER BY p.numero DESC`),
    obter: (id) => um('SELECT * FROM sup_pedidos WHERE id = ?', [id]),
    /** Pedidos aprovados (com ou sem NF), com a solicitação e a nota ligada. */
    aprovados: () => q(`SELECT p.id, p.numero, p.solicitacao_id, p.fornecedor, p.documento, p.moeda, p.valor_total, p.valor_brl, p.status, p.aprovado_em, p.nota_chave, p.nota_em,
        p.prazo_entrega_dias, a.nome AS aprovador, s.numero AS sol_numero, s.tipo, s.prioridade, s.imobilizado_codigo, s.imobilizado_descricao,
        s.imobilizado_id, s.ponto_estoque_id, s.fazenda_id, s.solicitante_id, s.necessidade_em, u.nome AS solicitante, s.observacao AS sol_observacao,
        s.aprovacao_obs AS sol_aprovacao_obs, sa.nome AS sol_aprovador,
        n.numero AS nota_numero, n.serie AS nota_serie, n.emissao AS nota_emissao, n.valor_total AS nota_valor,
        p.fazenda_confirmador_id, fc.nome AS fazenda_confirmador, p.fazenda_informado_em, fi.nome AS fazenda_informado_por, p.fazenda_obs
      FROM sup_pedidos p JOIN sup_solicitacoes s ON s.id = p.solicitacao_id LEFT JOIN sup_usuarios a ON a.id = p.aprovado_por
      LEFT JOIN sup_usuarios u ON u.id = s.solicitante_id LEFT JOIN sup_usuarios sa ON sa.id = s.aprovado_por LEFT JOIN sscrop_notas_compra n ON n.chave = p.nota_chave
      LEFT JOIN sup_usuarios fc ON fc.id = p.fazenda_confirmador_id LEFT JOIN sup_usuarios fi ON fi.id = p.fazenda_informado_por
      WHERE p.status IN ('aprovado', 'faturado') ORDER BY p.aprovado_em DESC`),
    /** Todos os pedidos (do fluxo e diretos, qualquer situação) para a lista geral, com pessoas, solicitação e nota. */
    lista: () => q(`SELECT p.id, p.numero, p.solicitacao_id, p.direto, p.fornecedor, p.documento, p.moeda, p.valor_total, p.valor_brl, p.status,
        p.criado_em, p.aprovado_em, p.nota_chave, p.nota_em, p.prazo_entrega_dias, p.condicao_pagamento, p.frete, p.valor_frete, p.valor_desconto,
        p.motivo, p.observacao, COALESCE(p.tipo, s.tipo) AS tipo, COALESCE(p.imobilizado_codigo, s.imobilizado_codigo) AS imobilizado_codigo,
        COALESCE(p.imobilizado_descricao, s.imobilizado_descricao) AS imobilizado_descricao,
        c.nome AS comprador, a.nome AS aprovador, aa.nome AS aprovador_atual, r.nome AS responsavel, s.numero AS sol_numero, s.prioridade, u.nome AS solicitante,
        n.numero AS nota_numero, n.serie AS nota_serie, n.emissao AS nota_emissao, n.valor_total AS nota_valor
      FROM sup_pedidos p LEFT JOIN sup_solicitacoes s ON s.id = p.solicitacao_id LEFT JOIN sup_usuarios c ON c.id = p.criado_por
      LEFT JOIN sup_usuarios a ON a.id = p.aprovado_por LEFT JOIN sup_usuarios aa ON aa.id = p.aprovador_atual_id
      LEFT JOIN sup_usuarios u ON u.id = s.solicitante_id LEFT JOIN sup_responsaveis_compra r ON r.id = p.responsavel_id
      LEFT JOIN sscrop_notas_compra n ON n.chave = p.nota_chave ORDER BY p.numero DESC`),
    itens: (id) => q('SELECT * FROM sup_pedido_itens WHERE pedido_id = ? ORDER BY ordem', [id]),
    itensDe: (ids) => (ids.length ? q(`SELECT * FROM sup_pedido_itens WHERE pedido_id IN (${ids.map(() => '?').join(', ')}) ORDER BY pedido_id, ordem`, ids) : Promise.resolve([])),
    criar: async (p, itens) => {
      const id = novoId();
      await inserir('sup_pedidos', { id, numero: await proximoNumero('PC'), ...p, criado_em: agora() });
      let ordem = 0;
      for (const it of itens) {
        ordem += 1;
        // eslint-disable-next-line no-await-in-loop
        await inserir('sup_pedido_itens', { pedido_id: id, ordem, ...it });
      }
      return id;
    },
    atualizar: (id, p) => atualizar('sup_pedidos', id, p),
    /** Liga o item do pedido ao produto da SSCrop. */
    ligarProduto: (pedidoId, ordem, itemId) => q('UPDATE sup_pedido_itens SET item_id = ? WHERE pedido_id = ? AND ordem = ?', [itemId, pedidoId, ordem]),
    /** Pedidos diretos (compra feita fora do fluxo), com o responsável pela compra, quem lançou e a nota. */
    diretos: ({ todos = false } = {}) => q(`SELECT p.id, p.numero, p.solicitacao_id, p.fornecedor, p.documento, p.moeda, p.valor_total, p.valor_brl, p.status, p.aprovado_em, p.nota_chave, p.nota_em,
        p.direto, p.responsavel_id, p.fazenda_id, p.observacao, p.motivo, p.aprovado_por, r.nome AS responsavel, a.nome AS aprovador,
        p.tipo, p.ponto_estoque_id, p.imobilizado_id, p.imobilizado_codigo, p.imobilizado_descricao,
        n.numero AS nota_numero, n.serie AS nota_serie, n.emissao AS nota_emissao, n.valor_total AS nota_valor,
        p.fazenda_confirmador_id, fc.nome AS fazenda_confirmador, p.fazenda_informado_em, fi.nome AS fazenda_informado_por, p.fazenda_obs
      FROM sup_pedidos p LEFT JOIN sup_responsaveis_compra r ON r.id = p.responsavel_id LEFT JOIN sup_usuarios a ON a.id = p.aprovado_por
      LEFT JOIN sscrop_notas_compra n ON n.chave = p.nota_chave
      LEFT JOIN sup_usuarios fc ON fc.id = p.fazenda_confirmador_id LEFT JOIN sup_usuarios fi ON fi.id = p.fazenda_informado_por
      WHERE p.direto = 1 ${todos ? '' : "AND p.status IN ('aprovado', 'faturado')"} ORDER BY p.aprovado_em DESC`),
    /** Pedidos entregues na fazenda que aguardam a confirmação deste usuário (sino do portal). */
    aConfirmarNaFazenda: (usuarioId) => q(`SELECT p.id, p.numero, p.solicitacao_id, p.fornecedor, p.fazenda_informado_em, fi.nome AS informado_por FROM sup_pedidos p
      LEFT JOIN sup_usuarios fi ON fi.id = p.fazenda_informado_por WHERE p.fazenda_confirmador_id = ? AND p.status IN ('aprovado', 'faturado') ORDER BY p.fazenda_informado_em`, [usuarioId]),
    /** Pedido (não reprovado/cancelado) que já está com esta nota. */
    daNota: (chave) => um("SELECT id, numero FROM sup_pedidos WHERE nota_chave = ? AND status NOT IN ('reprovado', 'cancelado')", [chave]),
  };
  /** Responsáveis pela compra (pedido direto): cadastrados no próprio campo. */
  const responsaveis = {
    listar: () => q('SELECT id, nome, ativo FROM sup_responsaveis_compra ORDER BY nome'),
    obter: (id) => um('SELECT id, nome, ativo FROM sup_responsaveis_compra WHERE id = ?', [id]),
    criar: async (nome) => { const id = novoId(); await inserir('sup_responsaveis_compra', { id, nome, ativo: 1, criado_em: agora() }); return id; },
    atualizar: (id, r) => atualizar('sup_responsaveis_compra', id, r),
  };
  /** Notas do receptor da SSCrop para o pedido direto: por número, fornecedor ou CNPJ (as mais recentes primeiro). */
  const buscarNotas = (texto) => {
    const t = String(texto || '').trim().toLowerCase();
    const dig = t.replace(/\D/g, '');
    const cond = ['LOWER(fornecedor) LIKE ?']; const params = [`%${t}%`];
    if (dig.length >= 3) {
      cond.push('numero LIKE ?'); params.push(`%${dig}%`);
      cond.push("REPLACE(REPLACE(REPLACE(fornecedor_doc, '.', ''), '/', ''), '-', '') LIKE ?"); params.push(`%${dig}%`);
    }
    return q(`SELECT chave, tipo, numero, serie, emissao, fornecedor, fornecedor_doc, valor_total FROM sscrop_notas_compra
      WHERE excluido_em IS NULL AND (${cond.join(' OR ')}) ORDER BY emissao DESC LIMIT 25`, params);
  };

  // --- fase 2: recebimento (no almoxarifado) e envio ao destino
  const recebimentos = {
    criar: async (r, itens) => {
      const id = novoId();
      await inserir('sup_recebimentos', { id, numero: await proximoNumero('RC'), ...r, recebido_em: agora() });
      for (const it of itens) {
        // eslint-disable-next-line no-await-in-loop
        await inserir('sup_recebimento_itens', { recebimento_id: id, ordem: it.ordem, quantidade: it.quantidade, divergencia: it.divergencia || 'ok', observacao: it.observacao || null });
      }
      return id;
    },
    /** Recebimentos (com o nome de quem recebeu) dos pedidos dados; [] = todos. */
    lista: (pedidoIds = null) => q(`SELECT r.*, u.nome AS recebedor FROM sup_recebimentos r LEFT JOIN sup_usuarios u ON u.id = r.recebido_por
      ${pedidoIds ? (pedidoIds.length ? `WHERE r.pedido_id IN (${pedidoIds.map(() => '?').join(', ')})` : 'WHERE 1 = 0') : ''} ORDER BY r.recebido_em`, pedidoIds || []),
    itens: (ids) => (ids.length ? q(`SELECT i.*, r.pedido_id, r.no_destino FROM sup_recebimento_itens i JOIN sup_recebimentos r ON r.id = i.recebimento_id
      WHERE i.recebimento_id IN (${ids.map(() => '?').join(', ')}) ORDER BY i.ordem`, ids) : Promise.resolve([])),
  };
  const envios = {
    criar: async (e, itens) => {
      const id = novoId();
      await inserir('sup_envios', { id, numero: await proximoNumero('RM'), ...e, status: 'em_transito', enviado_em: agora() });
      let linha = 0;
      for (const it of itens) {
        linha += 1;
        // eslint-disable-next-line no-await-in-loop
        await inserir('sup_envio_itens', { envio_id: id, linha, pedido_id: it.pedido_id, ordem: it.ordem, descricao: it.descricao, unidade: it.unidade || null, quantidade: it.quantidade });
      }
      return id;
    },
    obter: (id) => um(`SELECT e.*, u.nome AS expedidor, c.nome AS recebedor, d.email AS destinatario_email FROM sup_envios e LEFT JOIN sup_usuarios u ON u.id = e.enviado_por
      LEFT JOIN sup_usuarios d ON d.id = e.destinatario_id
      LEFT JOIN sup_usuarios c ON c.id = e.entregue_por WHERE e.id = ?`, [id]),
    atualizar: (id, e) => atualizar('sup_envios', id, e),
    lista: (solicitacaoIds = null) => q(`SELECT e.*, u.nome AS expedidor, c.nome AS recebedor, d.email AS destinatario_email FROM sup_envios e LEFT JOIN sup_usuarios u ON u.id = e.enviado_por
      LEFT JOIN sup_usuarios d ON d.id = e.destinatario_id
      LEFT JOIN sup_usuarios c ON c.id = e.entregue_por
      ${solicitacaoIds ? (solicitacaoIds.length ? `WHERE e.solicitacao_id IN (${solicitacaoIds.map(() => '?').join(', ')})` : 'WHERE 1 = 0') : ''} ORDER BY e.enviado_em DESC`, solicitacaoIds || []),
    /** Itens dos envios (com a situação do envio), dos pedidos dados; null = todos. */
    itens: (pedidoIds = null) => q(`SELECT i.*, e.status, e.numero AS envio_numero, pi.observacao AS item_obs FROM sup_envio_itens i JOIN sup_envios e ON e.id = i.envio_id
      LEFT JOIN sup_pedido_itens pi ON pi.pedido_id = i.pedido_id AND pi.ordem = i.ordem
      WHERE e.status <> 'cancelado' ${pedidoIds ? (pedidoIds.length ? `AND i.pedido_id IN (${pedidoIds.map(() => '?').join(', ')})` : 'AND 1 = 0') : ''} ORDER BY i.envio_id, i.linha`, pedidoIds || []),
    itensDo: (envioId) => q(`SELECT i.*, pi.observacao AS item_obs FROM sup_envio_itens i LEFT JOIN sup_pedido_itens pi ON pi.pedido_id = i.pedido_id AND pi.ordem = i.ordem
      WHERE i.envio_id = ? ORDER BY i.linha`, [envioId]),
    /** Romaneios em trânsito endereçados ao usuário (sino do portal). */
    paraDestinatario: (usuarioId) => q(`SELECT e.id, e.numero, e.solicitacao_id, e.destino, e.enviado_em, u.nome AS expedidor FROM sup_envios e
      LEFT JOIN sup_usuarios u ON u.id = e.enviado_por WHERE e.destinatario_id = ? AND e.status = 'em_transito' ORDER BY e.enviado_em`, [usuarioId]),
    conferirItem: (envioId, linha, c) => q('UPDATE sup_envio_itens SET quantidade_recebida = ?, divergencia = ?, obs_chegada = ? WHERE envio_id = ? AND linha = ?',
      [c.quantidade_recebida, c.divergencia, c.obs_chegada || null, envioId, linha]),
  };

  // --- anexos e histórico
  /** Dados de faturamento da fazenda (cabeçalho do pedido impresso) ou null. */
  const faturamento = (fazendaId) => (fazendaId == null ? Promise.resolve(null) : um('SELECT * FROM sup_faturamento WHERE fazenda_id = ?', [fazendaId]));

  const anexos = {
    listar: (entidade, ids) => (ids.length ? q(`SELECT id, entidade, entidade_id, nome, tipo, tamanho, enviado_por, enviado_em FROM sup_anexos
      WHERE entidade = ? AND entidade_id IN (${ids.map(() => '?').join(', ')}) ORDER BY enviado_em`, [entidade, ...ids]) : Promise.resolve([])),
    obter: (id) => um('SELECT * FROM sup_anexos WHERE id = ?', [id]),
    criar: async (a) => { const id = novoId(); await inserir('sup_anexos', { id, ...a, enviado_em: agora() }); return id; },
    remover: (id) => q('DELETE FROM sup_anexos WHERE id = ?', [id]),
  };
  const historico = {
    // pedido direto não tem solicitação: sem histórico (fica no próprio pedido/romaneio)
    add: async (solicitacaoId, etapa, acao, usuario, comentario = null) => solicitacaoId && inserir('sup_historico', { id: novoId(), solicitacao_id: solicitacaoId, etapa, acao,
      usuario_id: usuario ? usuario.id : null, usuario_nome: usuario ? usuario.nome : null, em: agora(), comentario: comentario ? String(comentario).slice(0, 1000) : null }),
    listar: (solicitacaoId) => q('SELECT * FROM sup_historico WHERE solicitacao_id = ? ORDER BY em', [solicitacaoId]),
    todos: () => q('SELECT solicitacao_id, etapa, em FROM sup_historico ORDER BY em'),
  };

  // --- notas fiscais (receptor de notas da SSCrop)
  /** Notas de compra para ligar ao pedido: do fornecedor (raiz do CNPJ ou nome) a partir de uma data, com os itens. */
  async function notasCandidatas({ raiz, nome, desde }) {
    // com a raiz do CNPJ: só por ela; sem CNPJ: pelas palavras do nome que identificam (sem LTDA, COMERCIO...)
    const termos = raiz ? [] : [...palavrasNome(nome)].filter((w) => w.length >= 4).slice(0, 3).map((w) => w.toLowerCase());
    const cond = []; const params = [];
    if (raiz) { cond.push('REPLACE(REPLACE(REPLACE(fornecedor_doc, \'.\', \'\'), \'/\', \'\'), \'-\', \'\') LIKE ?'); params.push(`${raiz}%`); }
    for (const t of termos) { cond.push('LOWER(fornecedor) LIKE ?'); params.push(`%${t}%`); }
    if (!cond.length) return [];
    const notas = await q(`SELECT chave, tipo, numero, serie, chave_acesso, emissao, fornecedor, fornecedor_doc, valor_total, status FROM sscrop_notas_compra
      WHERE excluido_em IS NULL AND emissao >= ? AND (${cond.join(' OR ')}) ORDER BY emissao DESC LIMIT 60`, [desde || '0000-00-00', ...params]);
    if (!notas.length) return [];
    const itens = await q(`SELECT nota_chave, descricao, unidade, quantidade, valor_unitario, valor_total FROM sscrop_notas_itens
      WHERE excluido_em IS NULL AND nota_chave IN (${notas.map(() => '?').join(', ')}) ORDER BY n_item`, notas.map((n) => n.chave));
    return notas.map((n) => ({ ...n, itens: itens.filter((i) => i.nota_chave === n.chave) }));
  }
  const nota = async (chave) => {
    const n = await um('SELECT chave, tipo, numero, serie, chave_acesso, emissao, fornecedor, fornecedor_doc, valor_total, status FROM sscrop_notas_compra WHERE chave = ?', [chave]);
    if (!n) return null;
    return { ...n, itens: await q('SELECT codigo, descricao, unidade, quantidade, valor_unitario, valor_total FROM sscrop_notas_itens WHERE nota_chave = ? AND excluido_em IS NULL ORDER BY n_item', [chave]) };
  };

  /**
   * Histórico de fretes para a sugestão: NF-e (frete destacado na nota) e pedidos do portal com frete,
   * dos últimos `meses`. Cada linha: origem, data, fornecedor, raiz do CNPJ, cidade/UF do fornecedor, valor dos produtos, frete.
   */
  async function historicoFretes(meses = 24) {
    const desde = new Date(Date.now() - meses * 30.4 * 864e5).toISOString().slice(0, 10);
    const notas = await q(`SELECT 'nota' AS origem, emissao AS data, numero, fornecedor, fornecedor_doc AS documento, fornecedor_cidade AS cidade,
        fornecedor_uf AS uf, entrega_cidade, entrega_uf, valor_produtos, valor_frete, mod_frete
      FROM sscrop_notas_compra WHERE tipo = 'nfe' AND excluido_em IS NULL AND frete_lido = 1 AND emissao >= ?
        AND valor_frete > 0 AND valor_produtos > 0`, [desde]);
    const pedidos = await q(`SELECT 'pedido' AS origem, SUBSTRING(criado_em, 1, 10) AS data, numero, fornecedor, documento,
        valor_total - valor_frete + COALESCE(valor_desconto, 0) AS valor_produtos, valor_frete, frete AS mod_frete
      FROM sup_pedidos WHERE status NOT IN ('cancelado', 'reprovado') AND moeda = 'R$' AND valor_frete > 0 AND criado_em >= ?`, [desde]);
    return [...notas, ...pedidos];
  }

  /** Cidade/UF do fornecedor (pela raiz do CNPJ), da nota mais recente dele. */
  async function cidadeFornecedor(raiz) {
    if (!raiz) return null;
    const r = await q(`SELECT fornecedor_cidade AS cidade, fornecedor_uf AS uf FROM sscrop_notas_compra
      WHERE REPLACE(REPLACE(REPLACE(fornecedor_doc, '.', ''), '/', ''), '-', '') LIKE ? AND fornecedor_cidade IS NOT NULL
      ORDER BY emissao DESC LIMIT 1`, [`${raiz}%`]);
    return r[0] || null;
  }

  return { q, produtos, perfis, usuarios, sessoes, senhaReset, aprovacaoEmail, config, depara, distribuicao, proximoNumero, itensSscrop, servicosSscrop, maquinas, maquina, cadastros, dolarPtax, faturamento, fornecedoresConhecidos, solicitacoes, cotacoes, pedidos, responsaveis, buscarNotas, recebimentos, envios, anexos, historico, notasCandidatas, nota, historicoFretes, cidadeFornecedor };
}

module.exports = { criarRepoSuprimentos };
