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

  return { gravar, marcarExcluidos, iniciarExecucao, finalizarExecucao, ultimasExecucoes, filtros, dadosLavouras };
}

module.exports = { criarRepo, idsDe };
