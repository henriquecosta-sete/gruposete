'use strict';
/**
 * Persistência no banco do portal, por uma função `query(sql, params)` fornecida pelo portal.
 *
 * - Placeholders `?`; convertidos para `$1, $2...` quando o dialeto é postgres.
 * - Gravação por upsert (ON CONFLICT no Postgres, ON DUPLICATE KEY no MySQL/MariaDB).
 * - Cada carga grava `sincronizado_em` com a marca da execução. Ao fim de uma carga completa, o que não
 *   veio recebe `excluido_em` (a API não informa exclusões). Nada é apagado fisicamente.
 * - Datas são texto ISO (AAAA-MM-DD); booleanos são 0/1.
 */

const crypto = require('node:crypto');

const agoraISO = () => new Date().toISOString();

/** "1,2", ["1","2"], 1 → [1, 2] (só inteiros). */
const idsDe = (v) => [].concat(v ?? [])
  .flatMap((x) => String(x).split(','))
  .map((x) => Number(x.trim()))
  .filter((x) => Number.isInteger(x) && x > 0);

const CHAVES = {
  sscrop_fazendas: 'id',
  sscrop_safras: 'id',
  sscrop_culturas: 'id',
  sscrop_cultivos: 'id',
  sscrop_talhoes: 'id',
  sscrop_plantios: 'chave',
  sscrop_colheitas: 'id',
  sscrop_contratos_venda: 'id',
  sscrop_vendas_corretora: 'id', sscrop_vendas_financeiro: 'id', sscrop_despesas_notas: 'id', sscrop_tipos_despesa: 'id',
  sscrop_notas_compra: 'chave',
  sscrop_notas_itens: 'chave',
  sscrop_dolar: 'codigo',
  sscrop_lancamentos: 'id', sscrop_lancamentos_parcelas: 'id', sscrop_contas_bancarias: 'id', sscrop_pessoas: 'id',
  sscrop_tipos_documento: 'id', sscrop_formas_pagamento: 'id', sscrop_unidades: 'id', sscrop_pontos_estoque: 'id',
  sscrop_recebimentos_insumos: 'id', sscrop_itens_compra: 'id',
};

function criarRepo({ query, dialeto = 'postgres' }) {
  if (typeof query !== 'function') throw new Error('[sscrop] informe opcoes.query(sql, params) para acessar o banco.');
  if (!['postgres', 'mysql'].includes(dialeto)) throw new Error('[sscrop] dialeto deve ser "postgres" ou "mysql".');

  function q(sql, params = []) {
    let texto = sql;
    if (dialeto === 'postgres') {
      let n = 0;
      texto = sql.replace(/\?/g, () => `$${++n}`);
    }
    return Promise.resolve(query(texto, params)).then((r) => (Array.isArray(r) ? r : []));
  }

  function chaveDe(tabela) {
    const chave = CHAVES[tabela];
    if (!chave) throw new Error(`[sscrop] tabela desconhecida: ${tabela}`);
    return chave;
  }

  /** Upsert em lotes. `linhas` são objetos com as mesmas colunas; repetições da chave: vale a última. */
  async function gravar(tabela, linhas, marca) {
    const chave = chaveDe(tabela);
    if (!linhas.length) return 0;
    const unicas = [...new Map(linhas.map((l) => [String(l[chave]), l])).values()];
    const colunas = [...Object.keys(unicas[0]), 'sincronizado_em', 'excluido_em'];
    const atualizar = colunas.filter((c) => c !== chave);
    const conflito = dialeto === 'postgres'
      ? `ON CONFLICT (${chave}) DO UPDATE SET ${atualizar.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}`
      : `ON DUPLICATE KEY UPDATE ${atualizar.map((c) => `${c} = VALUES(${c})`).join(', ')}`;
    const marcadores = `(${colunas.map(() => '?').join(', ')})`;

    for (let i = 0; i < unicas.length; i += 200) {
      const lote = unicas.slice(i, i + 200);
      const valores = [];
      for (const linha of lote) {
        for (const c of colunas) {
          if (c === 'sincronizado_em') valores.push(marca);
          else if (c === 'excluido_em') valores.push(null);
          else valores.push(linha[c] ?? null);
        }
      }
      await q(
        `INSERT INTO ${tabela} (${colunas.join(', ')}) VALUES ${lote.map(() => marcadores).join(', ')} ${conflito}`,
        valores,
      );
    }
    return unicas.length;
  }

  /** Marca como excluído o que não veio na carga `marca`. `escopo` limita a marcação (ex.: só a partir de uma data). */
  async function marcarExcluidos(tabela, marca, escopo = null) {
    chaveDe(tabela);
    const extra = escopo ? ` AND ${escopo.sql}` : '';
    await q(
      `UPDATE ${tabela} SET excluido_em = ? WHERE excluido_em IS NULL AND (sincronizado_em IS NULL OR sincronizado_em <> ?)${extra}`,
      [agoraISO(), marca, ...((escopo && escopo.params) || [])],
    );
  }

  // ------------------------------------------------------------ execuções
  async function iniciarExecucao(recurso) {
    const id = crypto.randomUUID();
    await q(
      `INSERT INTO sscrop_execucoes (id, recurso, iniciado_em, status, registros) VALUES (?, ?, ?, 'rodando', 0)`,
      [id, recurso, agoraISO()],
    );
    return id;
  }

  async function finalizarExecucao(id, status, registros, erro = null) {
    await q(
      'UPDATE sscrop_execucoes SET finalizado_em = ?, status = ?, registros = ?, erro = ? WHERE id = ?',
      [agoraISO(), status, registros || 0, erro ? String(erro).slice(0, 2000) : null, id],
    );
  }

  /** Fim da última execução com sucesso do recurso (ISO) ou null. */
  async function ultimaExecucaoOk(recurso) {
    const r = await q("SELECT MAX(finalizado_em) AS fim FROM sscrop_execucoes WHERE recurso = ? AND status = 'ok'", [recurso]);
    return r.length && r[0].fim ? r[0].fim : null;
  }

  /** Datas dos lançamentos de colheita já gravados, para os ids informados. */
  async function datasColheitas(ids) {
    const validos = ids.map(Number).filter(Number.isInteger);
    if (!validos.length) return [];
    const r = await q(`SELECT data FROM sscrop_colheitas WHERE excluido_em IS NULL AND id IN (${validos.join(', ')})`);
    return r.map((x) => x.data).filter(Boolean);
  }

  /** Última execução de cada recurso. */
  async function ultimasExecucoes() {
    const linhas = await q('SELECT * FROM sscrop_execucoes ORDER BY iniciado_em DESC LIMIT 60');
    const porRecurso = new Map();
    for (const l of linhas) if (!porRecurso.has(l.recurso)) porRecurso.set(l.recurso, l);
    return [...porRecurso.values()];
  }

  // ------------------------------------------------------------ consultas
  // Culturas escondidas (centros de custo etc.): ids inteiros, já validados.
  const semCulturas = (ids, coluna) => {
    const validos = (ids || []).map(Number).filter(Number.isInteger);
    return validos.length ? ` AND ${coluna} NOT IN (${validos.join(', ')})` : '';
  };

  async function filtros({ culturasIgnorar } = {}) {
    const safras = await q(
      'SELECT id, nome, data_inicial, data_final, padrao, encerrada FROM sscrop_safras WHERE excluido_em IS NULL ORDER BY data_inicial DESC, nome',
    );
    // Só fazendas e culturas que têm cultivo (o cadastro tem culturas que nunca foram plantadas).
    const comCultivo = (coluna) => `id IN (SELECT ${coluna} FROM sscrop_cultivos WHERE excluido_em IS NULL${semCulturas(culturasIgnorar, 'cultura_id')})`;
    const fazendas = await q(
      `SELECT id, nome, padrao FROM sscrop_fazendas WHERE excluido_em IS NULL AND ${comCultivo('fazenda_id')} ORDER BY nome`,
    );
    const culturas = await q(
      `SELECT id, nome, unidade_base FROM sscrop_culturas WHERE excluido_em IS NULL AND ${comCultivo('cultura_id')} ORDER BY nome`,
    );
    return { safras, fazendas, culturas };
  }

  /** Talhões (com cultivo, fazenda, safra e cultura) e os plantios ligados a eles, com os mesmos filtros. */
  async function dadosLavouras({ safraId, fazendaId, culturaId, incluirInativos = false, culturasIgnorar, incluirColheitas = false } = {}) {
    const condicoes = ['t.excluido_em IS NULL', 'c.excluido_em IS NULL'];
    const params = [];
    if (!incluirInativos) condicoes.push('c.ativo = 1');
    // Uma ou mais safras (ex.: algodão dividido em 25/26 e 26/26).
    const safras = idsDe(safraId);
    if (safras.length) { condicoes.push(`c.safra_id IN (${safras.map(() => '?').join(', ')})`); params.push(...safras); }
    if (fazendaId) { condicoes.push('c.fazenda_id = ?'); params.push(Number(fazendaId)); }
    if (culturaId) { condicoes.push('c.cultura_id = ?'); params.push(Number(culturaId)); }
    const where = condicoes.join(' AND ') + semCulturas(culturasIgnorar, 'c.cultura_id');

    const talhoes = await q(
      `SELECT t.id AS talhao_id, t.nome AS talhao, t.area AS area_talhao,
              c.id AS cultivo_id, c.apelido AS cultivo, c.area AS area_cultivo, c.ativo,
              c.fazenda_id, f.nome AS fazenda, c.safra_id, s.nome AS safra,
              c.cultura_id, cu.nome AS cultura, cu.unidade_base
         FROM sscrop_talhoes t
         JOIN sscrop_cultivos c ON c.id = t.cultivo_id
         LEFT JOIN sscrop_fazendas f ON f.id = c.fazenda_id
         LEFT JOIN sscrop_safras s ON s.id = c.safra_id
         LEFT JOIN sscrop_culturas cu ON cu.id = c.cultura_id
        WHERE ${where}
        ORDER BY f.nome, s.nome, cu.nome, t.nome`,
      params,
    );
    const plantios = await q(
      `SELECT p.talhao_id, p.servico_id, p.variedade_id, p.variedade, p.area_aplicada, p.quantidade, p.unidade,
              p.data_inicial, p.concluido
         FROM sscrop_plantios p
         JOIN sscrop_talhoes t ON t.id = p.talhao_id
         JOIN sscrop_cultivos c ON c.id = t.cultivo_id
        WHERE p.excluido_em IS NULL AND ${where}`,
      params,
    );
    if (!incluirColheitas) return { talhoes, plantios };

    // Colheita somada por talhão (cargas, peso líquido e bruto, primeira e última carga).
    const colheitas = await q(
      `SELECT co.talhao_id, COUNT(*) AS cargas, SUM(co.peso_liquido) AS peso_liquido,
              SUM(co.peso_total - co.tara) AS peso_bruto, MIN(co.data) AS primeira_carga, MAX(co.data) AS ultima_carga
         FROM sscrop_colheitas co
         JOIN sscrop_talhoes t ON t.id = co.talhao_id
         JOIN sscrop_cultivos c ON c.id = t.cultivo_id
        WHERE co.excluido_em IS NULL AND ${where}
        GROUP BY co.talhao_id`,
      params,
    );
    return { talhoes, plantios, colheitas };
  }

  // ------------------------------------------------------------ gestão à vista: área colhida por talhão
  async function colheitaTalhoes() {
    return q(`SELECT c.talhao_id, c.area_colhida, c.concluido, c.atualizado_em, c.atualizado_por,
      (SELECT COUNT(*) FROM sscrop_talhoes_apontamentos a WHERE a.talhao_id = c.talhao_id) AS apontamentos
      FROM sscrop_talhoes_colheita c`);
  }

  // ------------------------------------------------------------ apontamento diário da área colhida
  /** Registro da colheita do talhão: { area_colhida (número ou null), concluido } (sem registro: nada informado). */
  async function colheitaDoTalhao(talhaoId) {
    const [c] = await q('SELECT area_colhida, concluido FROM sscrop_talhoes_colheita WHERE talhao_id = ?', [Number(talhaoId)]);
    return { area_colhida: c && c.area_colhida != null ? Number(c.area_colhida) : null, concluido: Boolean(c && Number(c.concluido) === 1) };
  }
  async function apontamentosTalhao(talhaoId) {
    const r = await q('SELECT id, data, area, observacao, criado_em, criado_por FROM sscrop_talhoes_apontamentos WHERE talhao_id = ? ORDER BY data, criado_em', [Number(talhaoId)]);
    return r.map((x) => ({ ...x, area: Number(x.area) }));
  }

  /**
   * Inclui um apontamento (data, hectares) e grava a soma como a área colhida do talhão. No primeiro apontamento, a
   * área que já estava digitada no campo vira um apontamento "informado antes", para o total não perder nada.
   * areaTalhao (opcional): chegando nela, o talhão conclui.
   */
  async function incluirApontamento(talhaoId, { data, area, areaTalhao = null }, usuario) {
    const id = Number(talhaoId);
    const agora = agoraISO();
    const quem = quemDe(usuario);
    const antes = await apontamentosTalhao(id);
    if (!antes.length) {
      const [c] = await q('SELECT area_colhida, atualizado_em, atualizado_por FROM sscrop_talhoes_colheita WHERE talhao_id = ?', [id]);
      if (c && Number(c.area_colhida) > 0) {
        await q('INSERT INTO sscrop_talhoes_apontamentos (id, talhao_id, data, area, observacao, criado_em, criado_por) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [crypto.randomUUID(), id, String(c.atualizado_em || agora).slice(0, 10), String(Number(c.area_colhida)), 'informado antes', agora, c.atualizado_por || quem]);
      }
    }
    await q('INSERT INTO sscrop_talhoes_apontamentos (id, talhao_id, data, area, observacao, criado_em, criado_por) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [crypto.randomUUID(), id, data, String(area), null, agora, quem]);
    return somarApontamentos(id, { areaTalhao }, usuario);
  }

  async function excluirApontamento(talhaoId, apontamentoId, { areaTalhao = null } = {}, usuario) {
    const id = Number(talhaoId);
    await q('DELETE FROM sscrop_talhoes_apontamentos WHERE id = ? AND talhao_id = ?', [String(apontamentoId), id]);
    return somarApontamentos(id, { areaTalhao }, usuario);
  }

  /** Grava a soma dos apontamentos como a área colhida; mantém "concluído" (reabrir é no botão) e conclui ao chegar na área do talhão. */
  async function somarApontamentos(id, { areaTalhao = null } = {}, usuario) {
    const lista = await apontamentosTalhao(id);
    const soma = Math.round(lista.reduce((s, a) => s + a.area, 0) * 10000) / 10000;
    const [c] = await q('SELECT concluido FROM sscrop_talhoes_colheita WHERE talhao_id = ?', [id]);
    const chegou = areaTalhao != null && soma >= Number(areaTalhao) - 0.005;
    const concluido = Boolean(c && Number(c.concluido) === 1) || chegou;
    await gravarColheitaTalhao(id, { areaColhida: soma, concluido }, usuario);
    return { apontamentos: lista, total: soma, concluido };
  }

  /**
   * Grava o andamento da colheita do talhão: hectares colhidos e se terminou.
   * Sem área e sem conclusão, apaga o registro (volta a "não informado").
   */
  async function gravarColheitaTalhao(talhaoId, { areaColhida = null, concluido = false } = {}, usuario) {
    const id = Number(talhaoId);
    if (!Number.isInteger(id) || id <= 0) throw new Error('talhão inválido');
    if (!concluido && !(areaColhida > 0)) {
      await q('DELETE FROM sscrop_talhoes_colheita WHERE talhao_id = ?', [id]);
      return;
    }
    const quem = usuario ? String(usuario.nome || usuario.id || '').slice(0, 255) : null;
    const upsert = dialeto === 'postgres'
      ? 'ON CONFLICT (talhao_id) DO UPDATE SET area_colhida = EXCLUDED.area_colhida, concluido = EXCLUDED.concluido, atualizado_em = EXCLUDED.atualizado_em, atualizado_por = EXCLUDED.atualizado_por'
      : 'ON DUPLICATE KEY UPDATE area_colhida = VALUES(area_colhida), concluido = VALUES(concluido), atualizado_em = VALUES(atualizado_em), atualizado_por = VALUES(atualizado_por)';
    await q(
      `INSERT INTO sscrop_talhoes_colheita (talhao_id, area_colhida, concluido, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?) ${upsert}`,
      [id, areaColhida > 0 ? String(areaColhida) : null, concluido ? 1 : 0, agoraISO(), quem],
    );
  }

  // ------------------------------------------------------------ contratos de venda
  /** Ainda não há o financeiro das vendas (tabela nova): a leitura das receitas tem de ser completa. */
  async function financeiroVendasVazio() {
    const [a, b] = await Promise.all([q('SELECT COUNT(*) AS n FROM sscrop_vendas_financeiro'), q('SELECT COUNT(*) AS n FROM sscrop_despesas_notas')]);
    const [c] = await Promise.all([q('SELECT COUNT(*) AS n FROM sscrop_lancamentos')]);
    return Number(a[0] && a[0].n) === 0 || Number(b[0] && b[0].n) === 0 || Number(c[0] && c[0].n) === 0;
  }

  /**
   * Parcelas do financeiro com o lançamento e os cadastros (tela Financeiro). `baixadas`: só as pagas/recebidas.
   * Datas de baixa entre `de` e `ate` OU lançamentos da safra `safraId` (para a validação da safra pelo período).
   */
  async function parcelasFinanceiro({ de = null, ate = null, safraId = null } = {}) {
    const cond = ['p.excluido_em IS NULL', 'l.excluido_em IS NULL', 'p.pago = 1'];
    const params = [];
    const periodo = [];
    if (de && ate) { periodo.push('(p.data_baixa >= ? AND p.data_baixa <= ?)'); params.push(de, ate); }
    if (safraId) { periodo.push('l.safra_id = ? OR rc.safra_nova_id = ?'); params.push(safraId, safraId); }
    if (periodo.length) cond.push(`(${periodo.join(' OR ')})`);
    return q(`SELECT p.id, p.lancamento_id, p.numero, p.vencimento, p.valor, p.data_baixa, p.valor_pago, p.conciliado, p.data_conciliacao,
        p.conta_id, cb.nome AS conta, cb.banco, cb.agencia, cb.conta AS conta_numero, cb.conciliada_ate,
        l.tipo_dc, l.data, l.fazenda_id, fz.nome AS fazenda, l.safra_id, sf.nome AS safra, l.pessoa_id, pe.nome AS pessoa, pe.documento AS pessoa_doc,
        l.doc_tipo_id, td.nome AS doc_tipo, l.doc_numero, l.moeda_id, l.cotacao, l.valor_itens, l.nfe_id, l.nfse_id, l.observacao, l.itens,
        COALESCE(fp.nome, fl.nome) AS forma_pagamento,
        rc.safra_nova_id AS reclass_safra_id, sn.nome AS reclass_safra, rc.safra_original_id AS reclass_original_id, rc.motivo AS reclass_motivo,
        rc.criado_em AS reclass_em, rc.criado_por AS reclass_por, rc.ajustado_em AS reclass_ajustado_em,
        cf.criado_em AS conf_em, cf.criado_por AS conf_por, cf.motivo AS conf_motivo
      FROM sscrop_lancamentos_parcelas p
      JOIN sscrop_lancamentos l ON l.id = p.lancamento_id
      LEFT JOIN sscrop_financeiro_reclassificacoes rc ON rc.parcela_id = p.id
      LEFT JOIN sscrop_safras sn ON sn.id = rc.safra_nova_id
      LEFT JOIN sscrop_financeiro_confirmacoes cf ON cf.parcela_id = p.id
        AND (cf.safra_id = l.safra_id OR (cf.safra_id IS NULL AND l.safra_id IS NULL))
      LEFT JOIN sscrop_contas_bancarias cb ON cb.id = p.conta_id
      LEFT JOIN sscrop_fazendas fz ON fz.id = l.fazenda_id
      LEFT JOIN sscrop_safras sf ON sf.id = l.safra_id
      LEFT JOIN sscrop_pessoas pe ON pe.id = l.pessoa_id
      LEFT JOIN sscrop_tipos_documento td ON td.id = l.doc_tipo_id
      LEFT JOIN sscrop_formas_pagamento fp ON fp.id = p.forma_pagamento_id
      LEFT JOIN sscrop_formas_pagamento fl ON fl.id = l.forma_pagamento_id
      WHERE ${cond.join(' AND ')}`, params);
  }

  /**
   * Reclassifica parcelas para outra safra (no portal; o ajuste na SSCrop é feito depois, pelo relatório).
   * ids: parcelas; safraNovaId: a safra correta. A parcela que volta para a safra que já está na SSCrop perde a reclassificação.
   * Devolve { gravadas, desfeitas }.
   */
  async function reclassificarSafra(ids, safraNovaId, { motivo = null, por = null } = {}, usuario) {
    const lista = [...new Set((ids || []).map(Number).filter(Number.isFinite))];
    if (!lista.length) return { gravadas: 0, desfeitas: 0 };
    const linhas = await q(`SELECT p.id, p.lancamento_id, p.data_baixa, p.valor_pago, p.valor, l.cotacao, l.safra_id, l.doc_numero, td.nome AS doc_tipo,
        pe.nome AS pessoa
      FROM sscrop_lancamentos_parcelas p JOIN sscrop_lancamentos l ON l.id = p.lancamento_id
      LEFT JOIN sscrop_pessoas pe ON pe.id = l.pessoa_id LEFT JOIN sscrop_tipos_documento td ON td.id = l.doc_tipo_id
      WHERE p.id IN (${lista.map(() => '?').join(', ')})`, lista);
    const quem = por ? String(por).slice(0, 255) : usuario ? String(usuario.nome || usuario.id || '').slice(0, 255) : null;
    const upsert = dialeto === 'postgres'
      ? `ON CONFLICT (parcela_id) DO UPDATE SET safra_nova_id = EXCLUDED.safra_nova_id, motivo = EXCLUDED.motivo, criado_em = EXCLUDED.criado_em,
         criado_por = EXCLUDED.criado_por, ajustado_em = NULL, ajustado_por = NULL`
      : `ON DUPLICATE KEY UPDATE safra_nova_id = VALUES(safra_nova_id), motivo = VALUES(motivo), criado_em = VALUES(criado_em),
         criado_por = VALUES(criado_por), ajustado_em = NULL, ajustado_por = NULL`;
    let gravadas = 0; let desfeitas = 0;
    for (const p of linhas) {
      if (Number(p.safra_id) === Number(safraNovaId)) {
        await q('DELETE FROM sscrop_financeiro_reclassificacoes WHERE parcela_id = ?', [p.id]);
        desfeitas += 1;
        continue;
      }
      const valor = p.valor_pago != null ? Number(p.valor_pago) : Number(p.valor || 0) * (Number(p.cotacao) || 1);
      await q(`INSERT INTO sscrop_financeiro_reclassificacoes (parcela_id, lancamento_id, safra_original_id, safra_nova_id, motivo, documento, pessoa,
          data_baixa, valor, criado_em, criado_por) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ${upsert}`,
      [p.id, p.lancamento_id, p.safra_id == null ? null : Number(p.safra_id), Number(safraNovaId), motivo ? String(motivo).slice(0, 500) : null,
        [p.doc_tipo, p.doc_numero].filter(Boolean).join(' nº ').slice(0, 255) || null, p.pessoa ? String(p.pessoa).slice(0, 255) : null,
        p.data_baixa || null, Math.round(valor * 100) / 100, agoraISO(), quem]);
      gravadas += 1;
    }
    // reclassificar tira a confirmação de safra da parcela (as duas não valem juntas)
    await q(`DELETE FROM sscrop_financeiro_confirmacoes WHERE parcela_id IN (${lista.map(() => '?').join(', ')})`, lista);
    return { gravadas, desfeitas };
  }

  /**
   * Confirma que a safra do lançamento (a que está na SSCrop) está certa, mesmo com a baixa fora do período.
   * Tira a reclassificação da parcela, se havia. Devolve quantas foram confirmadas.
   */
  async function confirmarSafra(ids, { motivo = null } = {}, usuario) {
    const lista = [...new Set((ids || []).map(Number).filter(Number.isFinite))];
    if (!lista.length) return 0;
    const marcas = lista.map(() => '?').join(', ');
    const linhas = await q(`SELECT p.id, p.lancamento_id, p.data_baixa, p.valor_pago, p.valor, l.cotacao, l.safra_id
      FROM sscrop_lancamentos_parcelas p JOIN sscrop_lancamentos l ON l.id = p.lancamento_id WHERE p.id IN (${marcas})`, lista);
    const quem = usuario ? String(usuario.nome || usuario.id || '').slice(0, 255) : null;
    const upsert = dialeto === 'postgres'
      ? 'ON CONFLICT (parcela_id) DO UPDATE SET safra_id = EXCLUDED.safra_id, motivo = EXCLUDED.motivo, criado_em = EXCLUDED.criado_em, criado_por = EXCLUDED.criado_por'
      : 'ON DUPLICATE KEY UPDATE safra_id = VALUES(safra_id), motivo = VALUES(motivo), criado_em = VALUES(criado_em), criado_por = VALUES(criado_por)';
    for (const p of linhas) {
      const valor = p.valor_pago != null ? Number(p.valor_pago) : Number(p.valor || 0) * (Number(p.cotacao) || 1);
      await q(`INSERT INTO sscrop_financeiro_confirmacoes (parcela_id, lancamento_id, safra_id, motivo, data_baixa, valor, criado_em, criado_por)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ${upsert}`,
      [p.id, p.lancamento_id, p.safra_id == null ? null : Number(p.safra_id), motivo ? String(motivo).slice(0, 500) : null, p.data_baixa || null,
        Math.round(valor * 100) / 100, agoraISO(), quem]);
    }
    await q(`DELETE FROM sscrop_financeiro_reclassificacoes WHERE parcela_id IN (${marcas})`, lista);
    return linhas.length;
  }

  /** Desfaz a confirmação de safra das parcelas (voltam para a lista de pendências, se fora do período). */
  async function desfazerConfirmacao(ids) {
    const lista = [...new Set((ids || []).map(Number).filter(Number.isFinite))];
    if (!lista.length) return 0;
    await q(`DELETE FROM sscrop_financeiro_confirmacoes WHERE parcela_id IN (${lista.map(() => '?').join(', ')})`, lista);
    return lista.length;
  }

  /** Parcelas (não excluídas) dos lançamentos: para reclassificar o lançamento inteiro. */
  async function parcelasDosLancamentos(ids) {
    const lista = [...new Set((ids || []).map(Number).filter(Number.isFinite))];
    if (!lista.length) return [];
    const r = await q(`SELECT id FROM sscrop_lancamentos_parcelas WHERE excluido_em IS NULL AND lancamento_id IN (${lista.map(() => '?').join(', ')})`, lista);
    return r.map((x) => Number(x.id));
  }

  /** Desfaz o que a regra gravou (criado_por começa com o prefixo) e ainda não foi ajustado na SSCrop. */
  async function desfazerPorAutor(prefixo) {
    const r = await q('SELECT parcela_id FROM sscrop_financeiro_reclassificacoes WHERE criado_por LIKE ? AND ajustado_em IS NULL', [`${prefixo}%`]);
    if (!r.length) return 0;
    await q('DELETE FROM sscrop_financeiro_reclassificacoes WHERE criado_por LIKE ? AND ajustado_em IS NULL', [`${prefixo}%`]);
    return r.length;
  }

  /** Desfaz a reclassificação das parcelas (volta a valer a safra da SSCrop). */
  async function desfazerReclassificacao(ids) {
    const lista = [...new Set((ids || []).map(Number).filter(Number.isFinite))];
    if (!lista.length) return 0;
    await q(`DELETE FROM sscrop_financeiro_reclassificacoes WHERE parcela_id IN (${lista.map(() => '?').join(', ')})`, lista);
    return lista.length;
  }

  /** Marca (ou desmarca) as reclassificações como já ajustadas na SSCrop. */
  async function marcarReclassAjustada(ids, ajustada, usuario) {
    const lista = [...new Set((ids || []).map(Number).filter(Number.isFinite))];
    if (!lista.length) return 0;
    const quem = usuario ? String(usuario.nome || usuario.id || '').slice(0, 255) : null;
    await q(`UPDATE sscrop_financeiro_reclassificacoes SET ajustado_em = ?, ajustado_por = ? WHERE parcela_id IN (${lista.map(() => '?').join(', ')})`,
      [ajustada ? agoraISO() : null, ajustada ? quem : null, ...lista]);
    return lista.length;
  }

  /** Todas as reclassificações, com a safra que o lançamento tem hoje na SSCrop (para ver se o ajuste já foi feito). */
  async function reclassificacoes() {
    return q(`SELECT rc.*, so.nome AS safra_original, sn.nome AS safra_nova, l.safra_id AS safra_atual_id, sa.nome AS safra_atual,
        p.numero AS parcela, p.excluido_em AS parcela_excluida, l.excluido_em AS lancamento_excluido, l.tipo_dc, l.data AS data_lancamento,
        fz.nome AS fazenda, (SELECT COUNT(*) FROM sscrop_lancamentos_parcelas x WHERE x.lancamento_id = rc.lancamento_id AND x.excluido_em IS NULL) AS parcelas_lancamento
      FROM sscrop_financeiro_reclassificacoes rc
      LEFT JOIN sscrop_lancamentos_parcelas p ON p.id = rc.parcela_id
      LEFT JOIN sscrop_lancamentos l ON l.id = rc.lancamento_id
      LEFT JOIN sscrop_fazendas fz ON fz.id = l.fazenda_id
      LEFT JOIN sscrop_safras so ON so.id = rc.safra_original_id
      LEFT JOIN sscrop_safras sn ON sn.id = rc.safra_nova_id
      LEFT JOIN sscrop_safras sa ON sa.id = l.safra_id
      ORDER BY rc.lancamento_id, rc.data_baixa, rc.parcela_id`);
  }

  async function safras() {
    return q('SELECT id, nome, data_inicial, data_final, padrao, encerrada FROM sscrop_safras WHERE excluido_em IS NULL ORDER BY data_inicial DESC');
  }

  async function contasBancarias() {
    return q('SELECT id, nome, banco, agencia, conta, fazenda, conciliada_ate, ativa FROM sscrop_contas_bancarias WHERE excluido_em IS NULL ORDER BY nome');
  }

  async function contratosVenda() {
    return q(`SELECT c.*, v.corretora, v.observacoes, f.baixado, f.baixado_brl, f.a_receber, f.parcelas AS fin_parcelas,
        f.parcelas_baixadas AS fin_baixadas, f.ultima_baixa, f.valor_lancado AS fin_lancado
      FROM sscrop_contratos_venda c
      LEFT JOIN sscrop_vendas_corretora v ON v.id = c.venda_id AND v.excluido_em IS NULL
      LEFT JOIN sscrop_vendas_financeiro f ON f.id = c.venda_id AND f.excluido_em IS NULL
      WHERE c.excluido_em IS NULL`);
  }

  async function cotacoesDolar() {
    return q('SELECT codigo, tipo, vencimento, valor, referencia FROM sscrop_dolar WHERE excluido_em IS NULL');
  }

  // ------------------------------------------------------------ notas de compra
  /** Chaves das notas cujo XML já foi lido (os itens da lista não sobrescrevem os do XML). */
  async function notasComXml() {
    const r = await q("SELECT chave FROM sscrop_notas_compra WHERE xml_status = 'ok'");
    return new Set(r.map((x) => x.chave));
  }

  /** NF-e sem XML (ou indisponível há mais de 7 dias), da mais nova para a mais antiga. */
  async function notasSemXml(desde, limite = 50) {
    const seteDias = new Date(Date.now() - 7 * 864e5).toISOString();
    return q(`SELECT chave, id_sscrop FROM sscrop_notas_compra
      WHERE tipo = 'nfe' AND excluido_em IS NULL AND emissao >= ?
        AND (xml_status IS NULL OR (xml_status = 'indisponivel' AND (xml_tentado_em IS NULL OR xml_tentado_em < ?)))
      ORDER BY emissao DESC LIMIT ${Math.max(1, Math.min(500, Number(limite) || 50))}`, [desde, seteDias]);
  }

  /** Resultado da leitura do XML (UPDATE direto: não mexe em sincronizado_em, que é da carga da lista). */
  async function marcarXml(chave, status, totais = null) {
    await q('UPDATE sscrop_notas_compra SET xml_status = ?, xml_tentado_em = ? WHERE chave = ?', [status, agoraISO(), chave]);
    if (totais) await gravarTotaisXml(chave, totais);
  }

  /** Frete, valor dos produtos, modalidade e município de entrega lidos do XML (histórico de fretes). */
  async function gravarTotaisXml(chave, t) {
    await q(`UPDATE sscrop_notas_compra SET valor_frete = ?, valor_produtos = ?, mod_frete = ?, entrega_cidade = ?, entrega_uf = ?, frete_lido = 1
      WHERE chave = ?`, [t.valor_frete ?? null, t.valor_produtos ?? null, t.mod_frete ?? null, t.entrega_cidade ?? null, t.entrega_uf ?? null, chave]);
  }

  /** NF-e com XML já lido (itens) mas sem os totais de frete: lidas de novo uma vez, da mais nova para a mais antiga. */
  async function notasSemFrete(desde, limite = 50) {
    return q(`SELECT chave, id_sscrop FROM sscrop_notas_compra
      WHERE tipo = 'nfe' AND excluido_em IS NULL AND emissao >= ? AND xml_status = 'ok' AND frete_lido IS NULL
      ORDER BY emissao DESC LIMIT ${Math.max(1, Math.min(500, Number(limite) || 50))}`, [desde]);
  }

  /** Quantas NF-e (desde a data) já têm XML e quantas faltam. */
  async function andamentoXml(desde) {
    const r = await q(`SELECT xml_status, COUNT(*) AS n FROM sscrop_notas_compra
      WHERE tipo = 'nfe' AND excluido_em IS NULL AND emissao >= ? GROUP BY xml_status`, [desde]);
    const por = Object.fromEntries(r.map((x) => [x.xml_status ?? 'pendente', Number(x.n)]));
    return { ok: por.ok || 0, pendentes: por.pendente || 0, indisponiveis: por.indisponivel || 0, vazios: por.vazio || 0 };
  }

  /** Itens das notas (com os dados da nota) entre as datas; os filtros finos ficam em server/notas.js. */
  async function itensNotasCompra({ de, ate } = {}) {
    const onde = ['n.excluido_em IS NULL', 'i.excluido_em IS NULL'];
    const params = [];
    if (de) { onde.push('n.emissao >= ?'); params.push(de); }
    if (ate) { onde.push('n.emissao <= ?'); params.push(ate); }
    return q(`SELECT i.nota_chave, i.n_item, i.codigo, i.descricao, i.ncm, i.cfop, i.unidade, i.quantidade, i.valor_unitario,
        i.valor_total, i.fonte, n.tipo, n.numero, n.emissao, n.fornecedor, n.destinatario, n.valor_total AS valor_nota,
        n.arquivada, n.xml_status
      FROM sscrop_notas_itens i JOIN sscrop_notas_compra n ON n.chave = i.nota_chave
      WHERE ${onde.join(' AND ')}`, params);
  }

  /** Destinatários e fornecedores das notas (para os filtros), desde a data. */
  async function filtrosNotasCompra(desde) {
    const r = await q(`SELECT DISTINCT destinatario, fornecedor FROM sscrop_notas_compra WHERE excluido_em IS NULL AND emissao >= ?`, [desde]);
    const ordenar = (l) => [...new Set(l.filter(Boolean).map((x) => String(x).trim()))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    return { destinatarios: ordenar(r.map((x) => x.destinatario)), fornecedores: ordenar(r.map((x) => x.fornecedor)) };
  }

  /** Fornecedores das notas desde a data: nome, documento (CPF/CNPJ) e nº de notas, para agrupar (server/fornecedores.js). */
  async function fornecedoresNotasCompra(desde) {
    return q(`SELECT fornecedor, fornecedor_doc, COUNT(*) AS notas FROM sscrop_notas_compra
      WHERE excluido_em IS NULL AND emissao >= ? AND fornecedor IS NOT NULL GROUP BY fornecedor, fornecedor_doc`, [desde]);
  }

  /** De/para da tela Compras (agrupamentos feitos à mão): chave da descrição → { categoria, grupo, por, em }. */
  async function deParaCompras() {
    const r = await q('SELECT chave, categoria, grupo, atualizado_em, atualizado_por FROM sscrop_compras_de_para');
    return new Map(r.map((x) => [x.chave, { categoria: x.categoria, grupo: x.grupo, em: x.atualizado_em, por: x.atualizado_por }]));
  }

  /** Grava (ou, sem grupo, apaga) o de/para de uma descrição. */
  async function salvarDePara(chave, { descricao = null, categoria = null, grupo = null } = {}, usuario) {
    if (!chave) throw new Error('descrição inválida');
    if (!grupo || !categoria) {
      await q('DELETE FROM sscrop_compras_de_para WHERE chave = ?', [chave]);
      return;
    }
    const quem = usuario ? String(usuario.nome || usuario.id || '').slice(0, 255) : null;
    const upsert = dialeto === 'postgres'
      ? 'ON CONFLICT (chave) DO UPDATE SET descricao = EXCLUDED.descricao, categoria = EXCLUDED.categoria, grupo = EXCLUDED.grupo, atualizado_em = EXCLUDED.atualizado_em, atualizado_por = EXCLUDED.atualizado_por'
      : 'ON DUPLICATE KEY UPDATE descricao = VALUES(descricao), categoria = VALUES(categoria), grupo = VALUES(grupo), atualizado_em = VALUES(atualizado_em), atualizado_por = VALUES(atualizado_por)';
    await q(
      `INSERT INTO sscrop_compras_de_para (chave, descricao, categoria, grupo, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?, ?) ${upsert}`,
      [chave, descricao ? String(descricao).slice(0, 255) : null, String(categoria).slice(0, 255), String(grupo).slice(0, 255), agoraISO(), quem],
    );
  }

  /** Despesas lançadas a partir das notas: nota_chave → [{ id, observacao, itens: [{ tipo_id, quantidade, valor }] }]. */
  async function despesasDasNotas() {
    const r = await q('SELECT id, nota_chave, observacao, itens FROM sscrop_despesas_notas WHERE excluido_em IS NULL');
    const m = new Map();
    for (const x of r) {
      let itens = [];
      try { itens = JSON.parse(x.itens || '[]'); } catch { itens = []; }
      if (!m.has(x.nota_chave)) m.set(x.nota_chave, []);
      m.get(x.nota_chave).push({ id: Number(x.id), observacao: x.observacao, itens });
    }
    return m;
  }

  /** Tipos de despesa da SSCrop: id → { nome, categoria_id, e_categoria, tipo_dc, ativo }. */
  async function tiposDespesa() {
    const r = await q('SELECT id, nome, categoria_id, e_categoria, tipo_dc, ativo FROM sscrop_tipos_despesa WHERE excluido_em IS NULL');
    return new Map(r.map((x) => [Number(x.id), { nome: x.nome, categoria_id: x.categoria_id == null ? null : Number(x.categoria_id),
      e_categoria: Number(x.e_categoria) === 1, tipo_dc: x.tipo_dc, ativo: Number(x.ativo) === 1 }]));
  }

  async function talhaoExiste(talhaoId) {
    const r = await q('SELECT id FROM sscrop_talhoes WHERE id = ? AND excluido_em IS NULL', [Number(talhaoId)]);
    return r.length > 0;
  }

  // ------------------------------------------------------------ gestão do algodão (tela Contratos)
  const quemDe = (usuario) => (usuario ? String(usuario.nome || usuario.id || '').slice(0, 255) : null);
  const upsertSql = (chave, colunas) => (dialeto === 'postgres'
    ? `ON CONFLICT (${chave}) DO UPDATE SET ${colunas.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}`
    : `ON DUPLICATE KEY UPDATE ${colunas.map((c) => `${c} = VALUES(${c})`).join(', ')}`);

  async function algodaoParametros(safraId) {
    const r = await q('SELECT produtividade, rendimento_pluma, rendimento_caroco, peso_rolinho, atualizado_em, atualizado_por FROM sscrop_algodao_parametros WHERE safra_id = ?', [Number(safraId)]);
    if (!r.length) return null;
    const x = r[0];
    const n = (v) => (v == null ? null : Number(v));
    return { produtividade: n(x.produtividade), rendimento_pluma: n(x.rendimento_pluma), rendimento_caroco: n(x.rendimento_caroco), peso_rolinho: n(x.peso_rolinho), atualizado_em: x.atualizado_em, atualizado_por: x.atualizado_por };
  }

  async function salvarAlgodaoParametros(safraId, { produtividade, rendimento_pluma: rp, rendimento_caroco: rc, peso_rolinho: pr }, usuario) {
    const v = (x) => (x == null || x === '' ? null : String(x));
    await q(`INSERT INTO sscrop_algodao_parametros (safra_id, produtividade, rendimento_pluma, rendimento_caroco, peso_rolinho, atualizado_em, atualizado_por)
      VALUES (?, ?, ?, ?, ?, ?, ?) ${upsertSql('safra_id', ['produtividade', 'rendimento_pluma', 'rendimento_caroco', 'peso_rolinho', 'atualizado_em', 'atualizado_por'])}`,
    [Number(safraId), v(produtividade), v(rp), v(rc), v(pr), agoraISO(), quemDe(usuario)]);
  }

  /** Simulador da colheita: configuração gravada da safra (objeto) ou null. */
  async function algodaoSimulador(safraId) {
    const r = await q('SELECT config, atualizado_em, atualizado_por FROM sscrop_algodao_simulador WHERE safra_id = ?', [Number(safraId)]);
    if (!r.length) return null;
    try { return { config: JSON.parse(r[0].config), atualizado_em: r[0].atualizado_em, atualizado_por: r[0].atualizado_por }; } catch { return null; }
  }

  async function salvarAlgodaoSimulador(safraId, config, usuario) {
    await q(`INSERT INTO sscrop_algodao_simulador (safra_id, config, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?)
      ${upsertSql('safra_id', ['config', 'atualizado_em', 'atualizado_por'])}`, [Number(safraId), JSON.stringify(config), agoraISO(), quemDe(usuario)]);
  }

  /** Simulação dos grãos: configuração gravada da safra e cultura (objeto) ou null. */
  async function graosSimulador(safraId, culturaId) {
    const r = await q('SELECT config, atualizado_em, atualizado_por FROM sscrop_graos_simulador WHERE safra_id = ? AND cultura_id = ?', [Number(safraId), Number(culturaId)]);
    if (!r.length) return null;
    try { return { config: JSON.parse(r[0].config), atualizado_em: r[0].atualizado_em, atualizado_por: r[0].atualizado_por }; } catch { return null; }
  }

  async function salvarGraosSimulador(safraId, culturaId, config, usuario) {
    await q(`INSERT INTO sscrop_graos_simulador (safra_id, cultura_id, config, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?)
      ${upsertSql('safra_id, cultura_id', ['config', 'atualizado_em', 'atualizado_por'])}`, [Number(safraId), Number(culturaId), JSON.stringify(config), agoraISO(), quemDe(usuario)]);
  }

  /**
   * Plantio do algodão de cada talhão na SSCrop (primeira data e variedades) → { talhao_id: { data, variedade } }. Só os
   * plantios de variedade de algodão: o milheto, a crotalária e o capim plantados no mesmo talhão não contam.
   */
  async function algodaoPlantios(talhaoIds) {
    const ids = (talhaoIds || []).map(Number).filter(Number.isInteger);
    if (!ids.length) return {};
    const r = await q(`SELECT talhao_id, data_inicial, variedade FROM sscrop_plantios WHERE excluido_em IS NULL AND data_inicial IS NOT NULL AND LOWER(variedade) LIKE '%algod%'
      AND talhao_id IN (${ids.map(() => '?').join(', ')}) ORDER BY data_inicial`, ids);
    const m = {};
    for (const x of r) {
      const k = String(Number(x.talhao_id));
      if (!/^\d{4}-\d{2}-\d{2}/.test(String(x.data_inicial)) || String(x.data_inicial) < '1990') continue;
      if (!m[k]) m[k] = { data: String(x.data_inicial).slice(0, 10), variedades: [] };
      if (x.variedade && !m[k].variedades.includes(x.variedade)) m[k].variedades.push(x.variedade);
    }
    for (const v of Object.values(m)) { v.variedade = v.variedades.join(', ') || null; delete v.variedades; }
    return m;
  }

  /** Destinos das cargas de algodão já lançadas na SSCrop (sugestão de nome de algodoeira). */
  async function algodaoDestinos(talhaoIds) {
    const ids = (talhaoIds || []).map(Number).filter(Number.isInteger);
    if (!ids.length) return [];
    const r = await q(`SELECT DISTINCT destino FROM sscrop_colheitas WHERE excluido_em IS NULL AND destino IS NOT NULL AND destino <> ''
      AND talhao_id IN (${ids.map(() => '?').join(', ')})`, ids);
    return r.map((x) => String(x.destino).trim()).filter(Boolean).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }

  /** Map(talhao_id → produtividade @/ha caroço) dos talhões informados. */
  async function algodaoProdutividades(talhaoIds) {
    const ids = (talhaoIds || []).map(Number).filter(Number.isInteger);
    if (!ids.length) return new Map();
    const r = await q(`SELECT talhao_id, produtividade FROM sscrop_algodao_produtividade WHERE talhao_id IN (${ids.map(() => '?').join(', ')})`, ids);
    return new Map(r.map((x) => [Number(x.talhao_id), Number(x.produtividade)]));
  }

  /** Grava (ou, sem valor, apaga: volta a valer a padrão) a produtividade estimada do talhão. */
  async function salvarAlgodaoProdutividade(talhaoId, safraId, produtividade, usuario) {
    const id = Number(talhaoId);
    if (produtividade == null || produtividade === '') { await q('DELETE FROM sscrop_algodao_produtividade WHERE talhao_id = ?', [id]); return; }
    await q(`INSERT INTO sscrop_algodao_produtividade (talhao_id, safra_id, produtividade, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?)
      ${upsertSql('talhao_id', ['safra_id', 'produtividade', 'atualizado_em', 'atualizado_por'])}`, [id, Number(safraId), String(produtividade), agoraISO(), quemDe(usuario)]);
  }

  /** Set dos talhões (entre os informados) que estão fora do cálculo de produção. */
  async function algodaoTalhoesFora(talhaoIds) {
    const ids = (talhaoIds || []).map(Number).filter(Number.isInteger);
    if (!ids.length) return new Set();
    const r = await q(`SELECT talhao_id FROM sscrop_algodao_talhoes_fora WHERE talhao_id IN (${ids.map(() => '?').join(', ')})`, ids);
    return new Set(r.map((x) => Number(x.talhao_id)));
  }

  /** Marca (incluido=true: apaga) ou tira (grava) os talhões do cálculo de produção. */
  async function salvarAlgodaoTalhoesIncluidos(talhaoIds, safraId, incluido, usuario) {
    const ids = (talhaoIds || []).map(Number).filter(Number.isInteger);
    if (!ids.length) return 0;
    if (incluido) {
      await q(`DELETE FROM sscrop_algodao_talhoes_fora WHERE talhao_id IN (${ids.map(() => '?').join(', ')})`, ids);
      return ids.length;
    }
    for (const id of ids) {
      // eslint-disable-next-line no-await-in-loop
      await q(`INSERT INTO sscrop_algodao_talhoes_fora (talhao_id, safra_id, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?)
        ${upsertSql('talhao_id', ['safra_id', 'atualizado_em', 'atualizado_por'])}`, [id, Number(safraId), agoraISO(), quemDe(usuario)]);
    }
    return ids.length;
  }

  const TABELA_MES_TALHAO = { entrega: 'sscrop_algodao_talhao_mes', recebimento: 'sscrop_algodao_talhao_recebimento' };

  /** Map(talhao_id → mês) dos talhões informados: tipo 'entrega' (padrão) ou 'recebimento'. */
  async function algodaoTalhoesMes(talhaoIds, tipo = 'entrega') {
    const tabela = TABELA_MES_TALHAO[tipo];
    const ids = (talhaoIds || []).map(Number).filter(Number.isInteger);
    if (!ids.length || !tabela) return new Map();
    const r = await q(`SELECT talhao_id, mes FROM ${tabela} WHERE talhao_id IN (${ids.map(() => '?').join(', ')})`, ids);
    return new Map(r.map((x) => [Number(x.talhao_id), x.mes]));
  }

  /** Grava o mês de entrega (ou de recebimento) dos talhões ({ talhao_id: mês | null }; null apaga). */
  async function salvarAlgodaoTalhoesMes(meses, safraId, usuario, tipo = 'entrega') {
    const tabela = TABELA_MES_TALHAO[tipo];
    if (!tabela) return 0;
    let n = 0;
    for (const [id, mes] of Object.entries(meses || {})) {
      const talhao = Number(id);
      if (!Number.isInteger(talhao)) continue;
      n += 1;
      // eslint-disable-next-line no-await-in-loop
      if (!mes) { await q(`DELETE FROM ${tabela} WHERE talhao_id = ?`, [talhao]); continue; }
      // eslint-disable-next-line no-await-in-loop
      await q(`INSERT INTO ${tabela} (talhao_id, safra_id, mes, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?)
        ${upsertSql('talhao_id', ['safra_id', 'mes', 'atualizado_em', 'atualizado_por'])}`, [talhao, Number(safraId), mes, agoraISO(), quemDe(usuario)]);
    }
    return n;
  }

  /** Contratos e compras fora do cruzamento da safra: { contratos: Set, compras: Set } (chaves em texto). */
  async function algodaoCenarioFora(safraId) {
    const r = await q('SELECT tipo, chave FROM sscrop_algodao_cenario_fora WHERE safra_id = ?', [Number(safraId)]);
    return { contratos: new Set(r.filter((x) => x.tipo === 'contrato').map((x) => String(x.chave))), compras: new Set(r.filter((x) => x.tipo === 'compra').map((x) => String(x.chave))) };
  }

  /** Marca (incluido=true: apaga) ou tira (grava) contratos/compras do cruzamento. */
  async function salvarAlgodaoCenario(safraId, tipo, chaves, incluido, usuario) {
    const lista = (chaves || []).map((c) => String(c).slice(0, 40)).filter(Boolean);
    for (const chave of lista) {
      // eslint-disable-next-line no-await-in-loop
      if (incluido) await q('DELETE FROM sscrop_algodao_cenario_fora WHERE tipo = ? AND chave = ?', [tipo, chave]);
      // eslint-disable-next-line no-await-in-loop
      else await q(`INSERT INTO sscrop_algodao_cenario_fora (tipo, chave, safra_id, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?)
        ${upsertSql('tipo, chave', ['safra_id', 'atualizado_em', 'atualizado_por'])}`, [tipo, chave, Number(safraId), agoraISO(), quemDe(usuario)]);
    }
    return lista.length;
  }

  /** Map(contrato_id → mês planejado "AAAA-MM"). */
  async function contratosMes() {
    const r = await q('SELECT contrato_id, mes FROM sscrop_contratos_mes');
    return new Map(r.map((x) => [Number(x.contrato_id), x.mes]));
  }

  /** Move o contrato para o mês (ou, sem mês / igual ao original, volta ao original). */
  async function salvarContratoMes(contratoId, mes, mesOriginal, usuario) {
    const id = Number(contratoId);
    await q('DELETE FROM sscrop_contratos_distribuicao WHERE contrato_id = ?', [id]);
    if (!mes || mes === mesOriginal) { await q('DELETE FROM sscrop_contratos_mes WHERE contrato_id = ?', [id]); return; }
    await q(`INSERT INTO sscrop_contratos_mes (contrato_id, mes, mes_original, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?)
      ${upsertSql('contrato_id', ['mes', 'mes_original', 'atualizado_em', 'atualizado_por'])}`, [id, mes, mesOriginal || null, agoraISO(), quemDe(usuario)]);
  }

  /** Map(contrato_id → { valor, moeda }): valor líquido a receber (e moeda, se outra que a da SSCrop) informado no portal. */
  async function contratosValor() {
    const r = await q('SELECT contrato_id, valor, moeda FROM sscrop_contratos_valor');
    return new Map(r.map((x) => [Number(x.contrato_id), { valor: Number(x.valor), moeda: x.moeda || null }]));
  }

  /** Valor líquido do contrato e moeda (valor null: volta ao valor da SSCrop). */
  async function salvarContratoValor(contratoId, valor, moeda, usuario) {
    const id = Number(contratoId);
    if (valor == null) { await q('DELETE FROM sscrop_contratos_valor WHERE contrato_id = ?', [id]); return; }
    await q(`INSERT INTO sscrop_contratos_valor (contrato_id, valor, moeda, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?)
      ${upsertSql('contrato_id', ['valor', 'moeda', 'atualizado_em', 'atualizado_por'])}`, [id, valor, moeda || null, agoraISO(), quemDe(usuario)]);
  }

  /** Map(contrato_id → [{ cessionario, valor }]): cessões de crédito do contrato (recebimento comprometido), em linhas.
   *  Contrato sem linhas e com a cessão antiga (um texto) vira uma linha sem valor. */
  async function contratosCessao() {
    const m = new Map();
    for (const x of await q('SELECT contrato_id, ordem, cessionario, valor FROM sscrop_contratos_cessao_linhas ORDER BY contrato_id, ordem')) {
      const id = Number(x.contrato_id);
      if (!m.has(id)) m.set(id, []);
      m.get(id).push({ cessionario: x.cessionario, valor: x.valor == null ? null : Number(x.valor) });
    }
    for (const x of await q('SELECT contrato_id, cessionario FROM sscrop_contratos_cessao')) {
      if (!m.has(Number(x.contrato_id))) m.set(Number(x.contrato_id), [{ cessionario: x.cessionario, valor: null }]);
    }
    return m;
  }

  /** Cessões do contrato (substitui as anteriores; lista vazia/null: sem cessão). */
  async function salvarContratoCessao(contratoId, linhas, usuario) {
    const id = Number(contratoId);
    await q('DELETE FROM sscrop_contratos_cessao_linhas WHERE contrato_id = ?', [id]);
    await q('DELETE FROM sscrop_contratos_cessao WHERE contrato_id = ?', [id]);
    let ordem = 0;
    for (const l of linhas || []) {
      await q(`INSERT INTO sscrop_contratos_cessao_linhas (contrato_id, ordem, cessionario, valor, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?, ?)`,
        [id, ordem++, l.cessionario, l.valor ?? null, agoraISO(), quemDe(usuario)]);
    }
  }

  /** Map(contrato_id → { quantidade, cambio }): parte do contrato em US$ fixada em R$ (quantidade na unidade do contrato). */
  async function contratosFixacaoBrl() {
    const r = await q('SELECT contrato_id, quantidade, cambio FROM sscrop_contratos_fixacao_brl');
    return new Map(r.map((x) => [Number(x.contrato_id), { quantidade: Number(x.quantidade), cambio: Number(x.cambio) }]));
  }

  /** Fixação em R$ do contrato (null: apaga, o contrato todo fica em US$). */
  async function salvarContratoFixacaoBrl(contratoId, fx, usuario) {
    const id = Number(contratoId);
    if (!fx) { await q('DELETE FROM sscrop_contratos_fixacao_brl WHERE contrato_id = ?', [id]); return; }
    await q(`INSERT INTO sscrop_contratos_fixacao_brl (contrato_id, quantidade, cambio, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?)
      ${upsertSql('contrato_id', ['quantidade', 'cambio', 'atualizado_em', 'atualizado_por'])}`, [id, fx.quantidade, fx.cambio, agoraISO(), quemDe(usuario)]);
  }

  /** Map(contrato_id → { de, ate, pagamento }): prazo de entrega e condição de pagamento do contrato. */
  async function contratosPrazo() {
    const r = await q('SELECT contrato_id, entrega_de, entrega_ate, pagamento FROM sscrop_contratos_prazo');
    return new Map(r.map((x) => [Number(x.contrato_id), { de: x.entrega_de || null, ate: x.entrega_ate || null, pagamento: x.pagamento || null }]));
  }

  /** Prazo do contrato (null ou tudo vazio: apaga). */
  /** Contratos liberados para entrega (o romaneio lista só esses como destino): Set dos ids. */
  async function contratosLiberados() {
    return new Set((await q('SELECT contrato_id FROM sscrop_contratos_entrega WHERE liberado = 1')).map((x) => Number(x.contrato_id)));
  }
  async function salvarContratoLiberado(contratoId, liberado, usuario) {
    await q(`INSERT INTO sscrop_contratos_entrega (contrato_id, liberado, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?)
      ${upsertSql('contrato_id', ['liberado', 'atualizado_em', 'atualizado_por'])}`, [Number(contratoId), liberado ? 1 : 0, agoraISO(), quemDe(usuario)]);
  }
  async function salvarContratoPrazo(contratoId, prazo, usuario) {
    const id = Number(contratoId);
    if (!prazo || (!prazo.de && !prazo.ate && !prazo.pagamento)) { await q('DELETE FROM sscrop_contratos_prazo WHERE contrato_id = ?', [id]); return; }
    await q(`INSERT INTO sscrop_contratos_prazo (contrato_id, entrega_de, entrega_ate, pagamento, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?, ?)
      ${upsertSql('contrato_id', ['entrega_de', 'entrega_ate', 'pagamento', 'atualizado_em', 'atualizado_por'])}`,
    [id, prazo.de || null, prazo.ate || null, prazo.pagamento || null, agoraISO(), quemDe(usuario)]);
  }

  /** Curva da ICE informada no portal: Map(código → cents/lb) e a data da última alteração. */
  async function algodaoIce() {
    const r = await q('SELECT codigo, cents, atualizado_em FROM sscrop_algodao_ice');
    return { curva: new Map(r.map((x) => [x.codigo, Number(x.cents)])), atualizado_em: r.map((x) => x.atualizado_em).filter(Boolean).sort().pop() || null };
  }

  async function salvarAlgodaoIce(codigo, cents, usuario) {
    if (cents == null) { await q('DELETE FROM sscrop_algodao_ice WHERE codigo = ?', [codigo]); return; }
    await q(`INSERT INTO sscrop_algodao_ice (codigo, cents, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?)
      ${upsertSql('codigo', ['cents', 'atualizado_em', 'atualizado_por'])}`, [codigo, cents, agoraISO(), quemDe(usuario)]);
  }

  /** Map(contrato_id → { tipo, cents, base, ice_ref, moeda }): formação de preço informada no portal. */
  async function contratosPreco() {
    const r = await q('SELECT contrato_id, tipo, cents, base, ice_ref, moeda FROM sscrop_contratos_preco');
    const n = (v) => (v == null ? null : Number(v));
    return new Map(r.map((x) => [Number(x.contrato_id), { tipo: x.tipo, cents: n(x.cents), base: n(x.base), ice_ref: x.ice_ref || null, moeda: x.moeda || null }]));
  }

  /** Formação de preço do contrato (reg null: apaga, volta ao preço da SSCrop). */
  async function salvarContratoPreco(contratoId, reg, usuario) {
    const id = Number(contratoId);
    if (!reg) { await q('DELETE FROM sscrop_contratos_preco WHERE contrato_id = ?', [id]); return; }
    await q(`INSERT INTO sscrop_contratos_preco (contrato_id, tipo, cents, base, ice_ref, moeda, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ${upsertSql('contrato_id', ['tipo', 'cents', 'base', 'ice_ref', 'moeda', 'atualizado_em', 'atualizado_por'])}`,
    [id, reg.tipo, reg.cents ?? null, reg.base ?? null, reg.ice_ref || null, reg.moeda || null, agoraISO(), quemDe(usuario)]);
  }

  /** Map(contrato_id → [{ mes, fracao }]) dos contratos com a entrega dividida em meses. */
  async function contratosDistribuicao() {
    const r = await q('SELECT contrato_id, mes, fracao FROM sscrop_contratos_distribuicao ORDER BY contrato_id, mes');
    const m = new Map();
    for (const x of r) {
      const id = Number(x.contrato_id);
      if (!m.has(id)) m.set(id, []);
      m.get(id).push({ mes: x.mes, fracao: Number(x.fracao) });
    }
    return m;
  }

  /** Grava a divisão da entrega do contrato (substitui a anterior; vazia apaga). Apaga o mês único do contrato. */
  async function salvarContratoDistribuicao(contratoId, partes, usuario) {
    const id = Number(contratoId);
    await q('DELETE FROM sscrop_contratos_distribuicao WHERE contrato_id = ?', [id]);
    await q('DELETE FROM sscrop_contratos_mes WHERE contrato_id = ?', [id]);
    const quem = quemDe(usuario); const em = agoraISO();
    for (const p of partes || []) {
      // eslint-disable-next-line no-await-in-loop
      await q('INSERT INTO sscrop_contratos_distribuicao (contrato_id, mes, fracao, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?)',
        [id, p.mes, String(p.fracao), em, quem]);
    }
  }

  async function desfazerContratosMes(ids) {
    const lista = (ids || []).map(Number).filter(Number.isInteger);
    if (!lista.length) return 0;
    await q(`DELETE FROM sscrop_contratos_mes WHERE contrato_id IN (${lista.map(() => '?').join(', ')})`, lista);
    await q(`DELETE FROM sscrop_contratos_distribuicao WHERE contrato_id IN (${lista.map(() => '?').join(', ')})`, lista);
    return lista.length;
  }

  async function comprasFixadas(safraId) {
    const r = await q('SELECT id, fornecedor, cultura, mes, moeda, valor, cambio, criado_em, criado_por FROM sscrop_compras_fixadas WHERE safra_id = ? ORDER BY fornecedor, mes', [Number(safraId)]);
    return r.map((x) => ({ ...x, cultura: x.cultura || 'Algodão', valor: Number(x.valor), cambio: x.cambio == null ? null : Number(x.cambio) }));
  }

  async function salvarCompraFixada({ id, safraId, fornecedor, cultura, mes, moeda, valor, cambio }, usuario) {
    const chave = id || crypto.randomUUID();
    await q(`INSERT INTO sscrop_compras_fixadas (id, safra_id, fornecedor, cultura, mes, moeda, valor, cambio, criado_em, criado_por) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ${upsertSql('id', ['fornecedor', 'cultura', 'mes', 'moeda', 'valor', 'cambio'])}`, [chave, Number(safraId), fornecedor, cultura || 'Algodão', mes, moeda, String(valor), cambio ?? null, agoraISO(), quemDe(usuario)]);
    return chave;
  }

  async function excluirCompraFixada(id) {
    await q('DELETE FROM sscrop_compras_fixadas WHERE id = ?', [String(id)]);
  }

  // --- Auditoria de insumos (notas de compra × recebimentos de insumos da SSCrop)
  const DOC_LIMPO = "REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(fornecedor_doc, ''), '.', ''), '/', ''), '-', ''), ' ', '')";
  /** Fornecedores das notas (pelo CNPJ/CPF): nome do emitente mais recente, nº de notas, valor e período. */
  function auditoriaFornecedores() {
    return q(`SELECT ${DOC_LIMPO} AS doc, MAX(fornecedor) AS fornecedor, COUNT(*) AS notas, SUM(valor_total) AS valor, MIN(emissao) AS de, MAX(emissao) AS ate
      FROM sscrop_notas_compra WHERE excluido_em IS NULL AND tipo = 'nfe' GROUP BY ${DOC_LIMPO} ORDER BY MAX(fornecedor)`);
  }
  /**
   * Recebimentos de insumos (todos; ~3 mil) com o fornecedor da compra (pessoa e CNPJ do lançamento), o insumo, o
   * ponto de estoque e o documento. Sem o item da compra sincronizado, fornecedor e insumo vêm nulos.
   */
  const auditoriaRecebimentos = () => q(`SELECT r.id, r.data, r.quantidade, r.quantidade_origem, r.doc_numero AS doc_recebimento,
      td.nome AS doc_recebimento_tipo, pe.nome AS ponto_estoque, t.nome AS insumo, p.nome AS fornecedor, p.documento AS fornecedor_doc,
      f.nome AS fazenda, sa.nome AS safra, r.item_id, i.lancamento_id, l.doc_numero AS doc_compra,
      r.placa, r.frete, r.valor_nf, l.data AS data_compra, ltd.nome AS doc_compra_tipo, l.observacao AS obs_compra,
      i.quantidade AS item_comprado, i.valor AS item_valor
    FROM sscrop_recebimentos_insumos r
      LEFT JOIN sscrop_itens_compra i ON i.id = r.item_id AND i.excluido_em IS NULL
      LEFT JOIN sscrop_lancamentos l ON l.id = i.lancamento_id
      LEFT JOIN sscrop_pessoas p ON p.id = l.pessoa_id
      LEFT JOIN sscrop_tipos_despesa t ON t.id = i.tipo_id
      LEFT JOIN sscrop_pontos_estoque pe ON pe.id = r.ponto_estoque_id
      LEFT JOIN sscrop_tipos_documento td ON td.id = r.doc_tipo_id
      LEFT JOIN sscrop_tipos_documento ltd ON ltd.id = l.doc_tipo_id
      LEFT JOIN sscrop_fazendas f ON f.id = l.fazenda_id
      LEFT JOIN sscrop_safras sa ON sa.id = l.safra_id
    WHERE r.excluido_em IS NULL ORDER BY r.data, r.id`);
  /** Pessoas da SSCrop com documento. */
  const auditoriaPessoas = () => q("SELECT id, nome, documento FROM sscrop_pessoas WHERE excluido_em IS NULL AND documento IS NOT NULL AND documento <> ''");
  /** CNPJ/CPF (como gravado) dos fornecedores com compra de insumo lançada na SSCrop. */
  const auditoriaDocsInsumo = () => q(`SELECT DISTINCT p.documento FROM sscrop_itens_compra i
    JOIN sscrop_tipos_despesa t ON t.id = i.tipo_id AND t.tipo_sistema = 'I'
    JOIN sscrop_lancamentos l ON l.id = i.lancamento_id AND l.tipo_dc = 'D' AND l.excluido_em IS NULL
    JOIN sscrop_pessoas p ON p.id = l.pessoa_id WHERE i.excluido_em IS NULL AND p.documento IS NOT NULL AND p.documento <> ''`);
  /** Compras de insumo (itens de lançamento de despesa com insumo) das pessoas: quantidade comprada e o recebido. */
  function auditoriaCompras(pessoaIds) {
    if (!pessoaIds.length) return Promise.resolve([]);
    return q(`SELECT i.id, i.lancamento_id, i.quantidade, i.valor, i.recebido, t.nome AS insumo, l.data, l.doc_numero, l.moeda_id, l.cotacao, l.pessoa_id, sa.nome AS safra, f.nome AS fazenda
      FROM sscrop_itens_compra i JOIN sscrop_lancamentos l ON l.id = i.lancamento_id AND l.excluido_em IS NULL
        JOIN sscrop_tipos_despesa t ON t.id = i.tipo_id AND t.tipo_sistema = 'I'
        LEFT JOIN sscrop_safras sa ON sa.id = l.safra_id LEFT JOIN sscrop_fazendas f ON f.id = l.fazenda_id
      WHERE i.excluido_em IS NULL AND l.tipo_dc = 'D' AND l.pessoa_id IN (${pessoaIds.map(() => '?').join(',')}) ORDER BY l.data`, pessoaIds);
  }
  /** Classificações manuais das notas na auditoria (todas, da mais antiga para a mais nova: a última de cada nota vale). */
  async function auditoriaClassificacoes() {
    return q('SELECT id, nota_chave, classificacao, motivo, criado_em, criado_por FROM auditoria_classificacoes ORDER BY criado_em, id');
  }
  /** Acrescenta uma classificação (nao_insumo | desfeita) à nota, com o motivo e quem. */
  async function classificarNotaAuditoria(chave, classificacao, motivo, usuario) {
    const quem = usuario ? String(usuario.nome || usuario.id || '').slice(0, 255) : null;
    await q('INSERT INTO auditoria_classificacoes (id, nota_chave, classificacao, motivo, criado_em, criado_por) VALUES (?, ?, ?, ?, ?, ?)',
      [crypto.randomUUID(), String(chave).slice(0, 255), classificacao, motivo ? String(motivo).slice(0, 500) : null, agoraISO(), quem]);
  }
  /**
   * O lançamento da compra como está na SSCrop: cabeçalho (data, pessoa, documento, safra, fazenda, total, nota
   * vinculada), todos os itens (insumo, quantidade, valor, o recebido e os recebimentos) e as parcelas (pago ou não).
   */
  /** Nota para buscar o PDF (DANFE) na SSCrop: id e tipo. */
  async function notaParaPdf(chave) {
    return (await q('SELECT id_sscrop, tipo, numero, serie FROM sscrop_notas_compra WHERE chave = ? AND excluido_em IS NULL', [chave]))[0] || null;
  }

  async function auditoriaLancamento(id) {
    const [cab] = await q(`SELECT l.id, l.data, l.doc_numero, td.nome AS doc_tipo, p.nome AS pessoa, p.documento AS pessoa_doc, sa.nome AS safra,
        f.nome AS fazenda, l.valor_itens, l.cotacao, l.nfe_id, l.observacao
      FROM sscrop_lancamentos l LEFT JOIN sscrop_tipos_documento td ON td.id = l.doc_tipo_id LEFT JOIN sscrop_pessoas p ON p.id = l.pessoa_id
        LEFT JOIN sscrop_safras sa ON sa.id = l.safra_id LEFT JOIN sscrop_fazendas f ON f.id = l.fazenda_id
      WHERE l.id = ?`, [id]);
    if (!cab) return null;
    const itens = await q(`SELECT i.id, t.nome AS insumo, t.tipo_sistema, i.quantidade, i.valor FROM sscrop_itens_compra i
      LEFT JOIN sscrop_tipos_despesa t ON t.id = i.tipo_id WHERE i.lancamento_id = ? AND i.excluido_em IS NULL ORDER BY i.id`, [id]);
    const recs = !itens.length ? [] : await q(`SELECT r.id, r.item_id, r.data, r.quantidade, r.doc_numero AS documento, td.nome AS documento_tipo, pe.nome AS ponto_estoque
      FROM sscrop_recebimentos_insumos r LEFT JOIN sscrop_tipos_documento td ON td.id = r.doc_tipo_id LEFT JOIN sscrop_pontos_estoque pe ON pe.id = r.ponto_estoque_id
      WHERE r.excluido_em IS NULL AND r.item_id IN (${itens.map(() => '?').join(',')}) ORDER BY r.data, r.id`, itens.map((i) => i.id));
    const parcelas = await q(`SELECT numero, vencimento, valor, pago, data_baixa, valor_pago FROM sscrop_lancamentos_parcelas
      WHERE lancamento_id = ? AND excluido_em IS NULL ORDER BY vencimento, numero`, [id]);
    const nota = cab.nfe_id == null ? null : (await q('SELECT chave, numero, emissao, fornecedor, valor_total FROM sscrop_notas_compra WHERE id_sscrop = ? AND excluido_em IS NULL', [cab.nfe_id]))[0] || null;
    const n = (v) => (v == null ? null : Number(v));
    return {
      ...cab, valor_itens: n(cab.valor_itens), cotacao: n(cab.cotacao), nota,
      itens: itens.map((i) => {
        const rs = recs.filter((r) => String(r.item_id) === String(i.id)).map((r) => ({ ...r, quantidade: n(r.quantidade) }));
        const recebido = rs.reduce((a, r) => a + (r.quantidade || 0), 0);
        return { id: i.id, insumo: i.insumo, insumo_sistema: i.tipo_sistema === 'I', quantidade: n(i.quantidade), valor: n(i.valor), recebido, recebimentos: rs };
      }),
      parcelas: parcelas.map((x) => ({ ...x, valor: n(x.valor), valor_pago: n(x.valor_pago), pago: Number(x.pago) === 1 })),
    };
  }
  /** Emissão da nota NF-e mais antiga do receptor: antes disso não dá para cruzar recebimento com nota. */
  async function auditoriaInicioReceptor() {
    return (await q("SELECT MIN(emissao) AS inicio FROM sscrop_notas_compra WHERE excluido_em IS NULL AND tipo = 'nfe'"))[0]?.inicio || null;
  }
  /** Notas (de qualquer emitente) com estes números (sem zeros à esquerda): a NF citada num recebimento sem nota. */
  async function auditoriaNotasPorNumero(numeros) {
    const nums = [...new Set(numeros.map(String).filter(Boolean))].slice(0, 500);
    if (!nums.length) return [];
    const limpo = dialeto === 'postgres' ? "LTRIM(numero, '0')" : "TRIM(LEADING '0' FROM numero)";
    return q(`SELECT chave, numero, serie, emissao, fornecedor, fornecedor_doc, destinatario, valor_total FROM sscrop_notas_compra
      WHERE excluido_em IS NULL AND ${limpo} IN (${nums.map(() => '?').join(', ')})`, nums);
  }
  /** Nomes dos insumos cadastrados na SSCrop (tipo de despesa de sistema I): o catálogo para "parece insumo?". */
  async function auditoriaCatalogoInsumos() {
    return (await q("SELECT nome FROM sscrop_tipos_despesa WHERE tipo_sistema = 'I' AND excluido_em IS NULL")).map((r) => r.nome);
  }
  /**
   * Notas NF-e do fornecedor no período, e os itens delas. doc: CNPJ/CPF só com dígitos, ou a raiz do CNPJ (8 dígitos:
   * matriz e todas as filiais).
   */
  async function auditoriaNotas(doc, { de, ate } = {}) {
    const docs = Array.isArray(doc) ? doc : [doc];
    if (!docs.length) return { notas: [], itens: [] };
    const raizes = docs.filter((d) => String(d).length === 8);
    const inteiros = docs.filter((d) => String(d).length !== 8);
    const ou = [];
    if (inteiros.length) ou.push(`${DOC_LIMPO} IN (${inteiros.map(() => '?').join(',')})`);
    if (raizes.length) ou.push(`(LENGTH(${DOC_LIMPO}) = 14 AND SUBSTR(${DOC_LIMPO}, 1, 8) IN (${raizes.map(() => '?').join(',')}))`);
    const cond = ['excluido_em IS NULL', "tipo = 'nfe'", `(${ou.join(' OR ')})`]; const params = [...inteiros, ...raizes];
    if (de) { cond.push('emissao >= ?'); params.push(de); }
    if (ate) { cond.push('emissao <= ?'); params.push(ate); }
    const notas = await q(`SELECT chave, id_sscrop, numero, serie, chave_acesso, emissao, fornecedor, fornecedor_doc, destinatario, destinatario_doc, valor_total
      FROM sscrop_notas_compra WHERE ${cond.join(' AND ')} ORDER BY emissao, numero`, params);
    if (!notas.length) return { notas, itens: [], lancamentos: [] };
    const itens = await q(`SELECT nota_chave, descricao, cfop, unidade, quantidade, valor_total FROM sscrop_notas_itens
      WHERE excluido_em IS NULL AND nota_chave IN (${notas.map(() => '?').join(',')}) ORDER BY nota_chave, n_item`, notas.map((n) => n.chave));
    // despesa lançada na SSCrop a partir da nota: os itens (insumo ou não) e o id do item, que o recebimento aponta
    const ids = notas.map((n) => n.id_sscrop).filter((x) => x != null);
    const lancamentos = !ids.length ? [] : await q(`SELECT l.nfe_id, i.id AS item_id, t.tipo_sistema, t.nome AS tipo_nome
      FROM sscrop_lancamentos l JOIN sscrop_itens_compra i ON i.lancamento_id = l.id AND i.excluido_em IS NULL
        LEFT JOIN sscrop_tipos_despesa t ON t.id = i.tipo_id
      WHERE l.excluido_em IS NULL AND l.tipo_dc = 'D' AND l.nfe_id IN (${ids.map(() => '?').join(',')})`, ids);
    return { notas, itens, lancamentos };
  }

  // --- Auditoria › Estoque por produto: compras e recebimentos do insumo (do banco); o resto vem da SSCrop na hora
  /**
   * Insumos e combustíveis (tipo de despesa de sistema I ou F, não categoria) para escolher o produto: cada palavra digitada
   * tem que aparecer no nome ou na categoria, sem acento, maiúscula, traço ou pontuação ("diese s10" acha "DIESEL S-10";
   * "combustivel" lista a categoria Combustíveis). O código exato também acha.
   */
  async function auditoriaEstoqueProdutos(texto) {
    const limpo = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const bruto = String(texto || '').trim();
    // singular e plural: "combustivel" acha "Combustíveis", "fertilizante" acha "Fertilizantes"
    const raiz = (w) => (w.length > 4 ? w.replace(/(is|es|s)$/, '').replace(/([aeiou])l$/, '$1') : w);
    const palavras = bruto.split(/\s+/).map(limpo).filter(Boolean).map(raiz);
    if (!palavras.length) return [];
    const todos = await q(`SELECT t.id, t.nome, t.tipo_sistema, t.ativo, c.nome AS categoria, u.sigla AS unidade FROM sscrop_tipos_despesa t
        LEFT JOIN sscrop_tipos_despesa c ON c.id = t.categoria_id LEFT JOIN sscrop_unidades u ON u.id = t.unidade_id
      WHERE t.excluido_em IS NULL AND t.e_categoria = 0 AND t.tipo_sistema IN ('I', 'F')`);
    return todos
      .filter((t) => String(t.id) === bruto || palavras.every((w) => limpo(`${t.nome} ${t.categoria || ''}`).includes(w)))
      .sort((a, b) => (Number(b.ativo) || 0) - (Number(a.ativo) || 0) || String(a.nome).localeCompare(String(b.nome), 'pt-BR'))
      .slice(0, 40)
      .map(({ ativo, ...t }) => t);
  }
  async function auditoriaEstoqueProduto(id) {
    return (await q(`SELECT t.id, t.nome, t.tipo_sistema, c.nome AS categoria, u.sigla AS unidade FROM sscrop_tipos_despesa t
        LEFT JOIN sscrop_tipos_despesa c ON c.id = t.categoria_id LEFT JOIN sscrop_unidades u ON u.id = t.unidade_id
      WHERE t.id = ? AND t.tipo_sistema IN ('I', 'F')`, [id]))[0] || null;
  }
  /** Compras do insumo (itens de despesa), com a data, a safra, o fornecedor e o documento. */
  const auditoriaEstoqueCompras = (id) => q(`SELECT i.id, i.lancamento_id, i.quantidade, i.valor, i.recebido, l.data, l.doc_numero, l.safra_id, sa.nome AS safra, l.fazenda_id,
      p.nome AS fornecedor, f.nome AS fazenda, td.nome AS doc_tipo
    FROM sscrop_itens_compra i JOIN sscrop_lancamentos l ON l.id = i.lancamento_id AND l.excluido_em IS NULL AND l.tipo_dc = 'D'
      LEFT JOIN sscrop_safras sa ON sa.id = l.safra_id LEFT JOIN sscrop_pessoas p ON p.id = l.pessoa_id
      LEFT JOIN sscrop_fazendas f ON f.id = l.fazenda_id LEFT JOIN sscrop_tipos_documento td ON td.id = l.doc_tipo_id
    WHERE i.excluido_em IS NULL AND i.tipo_id = ? ORDER BY l.data, i.id`, [id]);
  /** Recebimentos (entrada no estoque) do insumo, com o ponto de estoque, o documento e a compra de origem. */
  const auditoriaEstoqueRecebimentos = (id) => q(`SELECT r.id, r.data, r.quantidade, r.doc_numero, td.nome AS doc_tipo, pe.nome AS ponto_estoque,
      r.ponto_estoque_id, i.lancamento_id, l.safra_id, sa.nome AS safra, p.nome AS fornecedor
    FROM sscrop_recebimentos_insumos r JOIN sscrop_itens_compra i ON i.id = r.item_id AND i.excluido_em IS NULL
      LEFT JOIN sscrop_lancamentos l ON l.id = i.lancamento_id LEFT JOIN sscrop_safras sa ON sa.id = l.safra_id
      LEFT JOIN sscrop_pessoas p ON p.id = l.pessoa_id LEFT JOIN sscrop_pontos_estoque pe ON pe.id = r.ponto_estoque_id
      LEFT JOIN sscrop_tipos_documento td ON td.id = r.doc_tipo_id
    WHERE r.excluido_em IS NULL AND i.tipo_id = ? ORDER BY r.data, r.id`, [id]);
  const auditoriaPontosEstoque = () => q('SELECT id, nome, usado_em, proprio, ativo FROM sscrop_pontos_estoque WHERE excluido_em IS NULL ORDER BY nome');
  const auditoriaPessoaNome = async (id) => (await q('SELECT nome FROM sscrop_pessoas WHERE id = ?', [id]))[0]?.nome || null;
  const auditoriaFazendas = () => q('SELECT id, nome FROM sscrop_fazendas ORDER BY nome');
  // vínculo ponto de estoque → fazenda (Auditoria › Estoque por produto): o estoque da SSCrop não separa por fazenda.
  // Fica em sup_config (chave/valor que já existe no banco), como JSON { ponto_id: fazenda_id }.
  const CHAVE_PONTOS_FAZENDA = 'auditoria_pontos_fazenda';
  // armazém próprio ou de terceiro, apontado no portal (vale no lugar do da SSCrop): JSON { ponto_id: 'proprio' | 'terceiro' }
  const CHAVE_ARMAZENS_TIPO = 'armazens_tipo';
  async function armazensTipo() {
    const [x] = await q('SELECT valor FROM sup_config WHERE chave = ?', [CHAVE_ARMAZENS_TIPO]);
    try { const v = JSON.parse(x?.valor || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
  }
  async function salvarArmazensTipo(mapa) {
    await q('DELETE FROM sup_config WHERE chave = ?', [CHAVE_ARMAZENS_TIPO]);
    await q('INSERT INTO sup_config (chave, valor) VALUES (?, ?)', [CHAVE_ARMAZENS_TIPO, JSON.stringify(mapa)]);
  }
  async function auditoriaPontoFazenda() {
    const [x] = await q('SELECT valor FROM sup_config WHERE chave = ?', [CHAVE_PONTOS_FAZENDA]);
    try { const v = JSON.parse(x?.valor || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
  }
  async function salvarAuditoriaPontoFazenda(mapa) {
    await q('DELETE FROM sup_config WHERE chave = ?', [CHAVE_PONTOS_FAZENDA]);
    await q('INSERT INTO sup_config (chave, valor) VALUES (?, ?)', [CHAVE_PONTOS_FAZENDA, JSON.stringify(mapa)]);
  }

  // saldo dos tanques de combustível antes do início da busca (Auditoria › Estoque por produto): demora na SSCrop, então
  // fica guardado em sup_config, por produto e data, com quando foi calculado
  const chaveTanques = (produtoId, desde) => `auditoria_tanques|${produtoId}|${desde}`;
  async function auditoriaTanquesAntes(produtoId, desde) {
    const [x] = await q('SELECT valor FROM sup_config WHERE chave = ?', [chaveTanques(produtoId, desde)]);
    try { const v = JSON.parse(x?.valor || 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; }
  }
  async function salvarAuditoriaTanquesAntes(produtoId, desde, valor) {
    await q('DELETE FROM sup_config WHERE chave = ?', [chaveTanques(produtoId, desde)]);
    await q('INSERT INTO sup_config (chave, valor) VALUES (?, ?)', [chaveTanques(produtoId, desde), JSON.stringify(valor)]);
  }

  async function auditoriaConsultaSscrop(chave) {
    const [x] = await q('SELECT consultado_em, dados FROM aud_estoque_consulta WHERE chave = ?', [chave]);
    if (!x) return null;
    try { return { em: Date.parse(x.consultado_em), dados: JSON.parse(x.dados) }; } catch { return null; }
  }
  async function salvarAuditoriaConsultaSscrop(chave, em, dados) {
    await q('DELETE FROM aud_estoque_consulta WHERE chave = ?', [chave]);
    await q('INSERT INTO aud_estoque_consulta (chave, consultado_em, dados) VALUES (?, ?, ?)', [chave, new Date(em).toISOString(), JSON.stringify(dados)]);
  }

  return {
    auditoriaConsultaSscrop, salvarAuditoriaConsultaSscrop,
    auditoriaTanquesAntes, salvarAuditoriaTanquesAntes,
    auditoriaEstoqueProdutos, auditoriaEstoqueProduto, auditoriaEstoqueCompras, auditoriaEstoqueRecebimentos, auditoriaPontosEstoque,
    auditoriaFazendas, auditoriaPontoFazenda, salvarAuditoriaPontoFazenda, armazensTipo, salvarArmazensTipo, auditoriaPessoaNome,
    auditoriaFornecedores, auditoriaPessoas, auditoriaRecebimentos, auditoriaNotas, auditoriaCompras, auditoriaDocsInsumo,
    auditoriaClassificacoes, classificarNotaAuditoria, auditoriaCatalogoInsumos, auditoriaNotasPorNumero, auditoriaInicioReceptor, auditoriaLancamento, notaParaPdf,
    gravar, marcarExcluidos, iniciarExecucao, finalizarExecucao, ultimasExecucoes, ultimaExecucaoOk, datasColheitas, filtros, dadosLavouras,
    colheitaTalhoes, gravarColheitaTalhao, talhaoExiste, colheitaDoTalhao, apontamentosTalhao, incluirApontamento, excluirApontamento, contratosVenda, cotacoesDolar,
    notasComXml, notasSemXml, marcarXml, gravarTotaisXml, notasSemFrete, andamentoXml, itensNotasCompra, filtrosNotasCompra,
    deParaCompras, salvarDePara, fornecedoresNotasCompra, despesasDasNotas, tiposDespesa,
    financeiroVendasVazio, parcelasFinanceiro, safras, contasBancarias, reclassificarSafra, desfazerReclassificacao, marcarReclassAjustada,
    reclassificacoes, parcelasDosLancamentos, confirmarSafra, desfazerConfirmacao, desfazerPorAutor,
    algodaoCenarioFora, salvarAlgodaoCenario, algodaoTalhoesFora, salvarAlgodaoTalhoesIncluidos, algodaoTalhoesMes, salvarAlgodaoTalhoesMes, algodaoParametros, salvarAlgodaoParametros, algodaoSimulador, salvarAlgodaoSimulador, graosSimulador, salvarGraosSimulador, algodaoDestinos, algodaoPlantios, algodaoProdutividades, salvarAlgodaoProdutividade, contratosMes, salvarContratoMes, contratosValor, salvarContratoValor, contratosCessao, salvarContratoCessao, contratosPrazo, salvarContratoPrazo, contratosLiberados, salvarContratoLiberado, contratosFixacaoBrl, salvarContratoFixacaoBrl, algodaoIce, salvarAlgodaoIce, contratosPreco, salvarContratoPreco,
    desfazerContratosMes, contratosDistribuicao, salvarContratoDistribuicao, comprasFixadas, salvarCompraFixada, excluirCompraFixada,
  };
}

module.exports = { criarRepo, idsDe };
