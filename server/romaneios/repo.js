'use strict';
/**
 * Lavoura › Romaneios de carregamento: acesso ao banco (tabelas lav_romaneio*; os cadastros de fazenda, safra,
 * talhão e plantio são os sincronizados da SSCrop, só leitura).
 */

const crypto = require('node:crypto');
const R = require('./regras');

const agora = () => new Date().toISOString();
const novoId = () => crypto.randomUUID();

function criarRepoRomaneios({ query, dialeto = 'postgres' }) {
  function q(sql, params = []) {
    let texto = sql;
    if (dialeto === 'postgres') { let n = 0; texto = sql.replace(/\?/g, () => `$${++n}`); }
    return Promise.resolve(query(texto, params)).then((r) => (Array.isArray(r) ? r : []));
  }
  const um = async (sql, params) => (await q(sql, params))[0] || null;
  const inserir = (tabela, obj) => {
    const cols = Object.keys(obj);
    return q(`INSERT INTO ${tabela} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => obj[c]));
  };

  // --- cadastros (SSCrop)
  /** Fazendas com cultivo e safras, para escolher. */
  const fazendas = () => q(`SELECT id, nome, padrao FROM sscrop_fazendas WHERE excluido_em IS NULL
      AND id IN (SELECT fazenda_id FROM sscrop_cultivos WHERE excluido_em IS NULL) ORDER BY nome`);
  const safras = () => q('SELECT id, nome, data_inicial, data_final, padrao, encerrada FROM sscrop_safras WHERE excluido_em IS NULL ORDER BY data_inicial DESC, nome');

  /**
   * Talhões dos cultivos ativos da fazenda na safra, com a cultura e a variedade: a do nome do talhão ("Pivô 01 IPRO
   * OLIMPO" → IPRO OLIMPO) ou, sem esse padrão, a do plantio da mesma cultura (mais de uma: a de maior área primeiro).
   */
  async function talhoes(fazendaId, safraId) {
    const ts = await q(`SELECT t.id, t.nome, t.area, c.id AS cultivo_id, c.apelido AS cultivo, c.cultura_id, cu.nome AS cultura
      FROM sscrop_talhoes t JOIN sscrop_cultivos c ON c.id = t.cultivo_id LEFT JOIN sscrop_culturas cu ON cu.id = c.cultura_id
      WHERE t.excluido_em IS NULL AND c.excluido_em IS NULL AND c.ativo = 1 AND c.fazenda_id = ? AND c.safra_id = ?
      ORDER BY cu.nome, t.nome`, [fazendaId, safraId]);
    if (!ts.length) return [];
    const pls = await q(`SELECT p.talhao_id, p.cultura_id, p.variedade, SUM(COALESCE(p.area_aplicada, 0)) AS area FROM sscrop_plantios p
      WHERE p.excluido_em IS NULL AND p.safra_id = ? AND p.fazenda_id = ? AND p.variedade IS NOT NULL AND p.variedade <> ''
      GROUP BY p.talhao_id, p.cultura_id, p.variedade`, [safraId, fazendaId]);
    return ts.map((t) => {
      const vs = pls.filter((p) => String(p.talhao_id) === String(t.id) && String(p.cultura_id) === String(t.cultura_id))
        .sort((a, b) => Number(b.area) - Number(a.area)).map((p) => String(p.variedade).trim());
      // a variedade é a do nome do talhão (depois de "Pivô 01"); sem o padrão, a do plantio da mesma cultura
      const doNome = R.variedadeDoTalhao(t.nome);
      const variedades = doNome ? [doNome] : [...new Set(vs)];
      const plantado = pls.filter((p) => String(p.talhao_id) === String(t.id) && String(p.cultura_id) === String(t.cultura_id)).reduce((x, p) => x + Number(p.area || 0), 0);
      return { id: Number(t.id), nome: t.nome, nome_curto: R.talhaoCurto(t.nome), area: t.area == null ? null : Number(t.area), cultivo_id: Number(t.cultivo_id), cultivo: t.cultivo,
        cultura_id: t.cultura_id == null ? null : Number(t.cultura_id), cultura: t.cultura, area_plantada: Math.round(plantado * 100) / 100, variedade: variedades[0] || null, variedades };
    });
  }

  // --- numeração por fazenda (o índice único fazenda + número garante que não repete)
  async function proximoNumero(fazendaId) {
    if (dialeto === 'postgres') {
      const r = await um(`INSERT INTO lav_romaneio_numeracao (fazenda_id, ultimo) VALUES (?, 1)
        ON CONFLICT (fazenda_id) DO UPDATE SET ultimo = lav_romaneio_numeracao.ultimo + 1 RETURNING ultimo`, [fazendaId]);
      return Number(r.ultimo);
    }
    const atual = await um('SELECT ultimo FROM lav_romaneio_numeracao WHERE fazenda_id = ?', [fazendaId]);
    if (!atual) { await inserir('lav_romaneio_numeracao', { fazenda_id: fazendaId, ultimo: 1 }); return 1; }
    await q('UPDATE lav_romaneio_numeracao SET ultimo = ultimo + 1 WHERE fazenda_id = ?', [fazendaId]);
    return Number((await um('SELECT ultimo FROM lav_romaneio_numeracao WHERE fazenda_id = ?', [fazendaId])).ultimo);
  }

  const historico = (romaneioId, usuario, acao, detalhe = null, motivo = null) => inserir('lav_romaneio_historico', {
    id: novoId(), romaneio_id: romaneioId, quando: agora(), usuario_id: usuario?.id ? String(usuario.id) : null, usuario_nome: usuario?.nome || null,
    acao, detalhe: detalhe == null ? null : JSON.stringify(detalhe), motivo,
  });

  // --- documentos (fotos da CNH e do CRLV)
  /** Guarda a foto (ainda sem romaneio) e o que foi lido; devolve o id. Fotos soltas há mais de 2 dias são apagadas. */
  async function gravarDocumento({ tipo, mime, conteudo, leitura, usuario }) {
    const id = novoId();
    await inserir('lav_romaneio_documentos', { id, romaneio_id: null, tipo, mime, tamanho: Math.round((conteudo.length * 3) / 4), conteudo,
      leitura: leitura == null ? null : JSON.stringify(leitura), enviado_por: usuario?.id ? String(usuario.id) : null, enviado_em: agora() });
    const limite = new Date(Date.now() - 2 * 86400000).toISOString();
    // as fotos de uma chegada do celular que ainda aguarda o romaneio ficam
    await q(`DELETE FROM lav_romaneio_documentos WHERE romaneio_id IS NULL AND enviado_em < ?
      AND id NOT IN (SELECT doc_cnh_id FROM lav_romaneio_chegadas WHERE situacao = 'aguardando' AND doc_cnh_id IS NOT NULL)
      AND id NOT IN (SELECT doc_crlv_id FROM lav_romaneio_chegadas WHERE situacao = 'aguardando' AND doc_crlv_id IS NOT NULL)`, [limite]);
    return id;
  }
  const documentosDe = (romaneioId) => q(`SELECT id, tipo, mime, tamanho, leitura, enviado_em FROM lav_romaneio_documentos WHERE romaneio_id = ? ORDER BY enviado_em`, [romaneioId]);
  const documento = (id) => um('SELECT * FROM lav_romaneio_documentos WHERE id = ?', [id]);
  const documentoSolto = (id) => um('SELECT id, tipo FROM lav_romaneio_documentos WHERE id = ? AND romaneio_id IS NULL', [id]);

  // --- chegadas pelo celular (as 2 fotos; o romaneio é emitido depois, no computador)
  async function criarChegada({ cnh, crlv, placa, motorista = {}, origem }, usuario) {
    const id = novoId();
    await inserir('lav_romaneio_chegadas', { id, situacao: 'aguardando', doc_cnh_id: cnh || null, doc_crlv_id: crlv || null, romaneio_id: null,
      placa: placa || null, motorista_nome: motorista.nome || null, motorista_cpf: motorista.cpf || null, motorista_cnh: motorista.cnh || null,
      motorista_cnh_categoria: motorista.categoria || null, motorista_origem: origem || null,
      enviado_por: usuario?.id ? String(usuario.id) : null, enviado_por_nome: usuario?.nome || null, enviado_em: agora(), atualizado_em: agora() });
    return chegada(id);
  }
  /** O motorista do último romaneio (não cancelado) desse caminhão: na chegada, o celular sugere ele. */
  const ultimoMotoristaDaPlaca = (placa) => um(`SELECT motorista_nome, motorista_cpf, motorista_cnh, motorista_cnh_categoria, emitido_em FROM lav_romaneios
    WHERE placa = ? AND situacao <> 'cancelado' ORDER BY emitido_em DESC LIMIT 1`, [placa]);
  // --- destino da carga (na pesagem de saída)
  /** Armazéns: pontos de estoque de produção (P) da SSCrop; os vinculados à fazenda (Auditoria › Pontos × fazenda), ou todos se nenhum estiver. */
  async function armazens(fazendaId) {
    const pontos = await q("SELECT id, nome, proprio FROM sscrop_pontos_estoque WHERE excluido_em IS NULL AND ativo = 1 AND UPPER(usado_em) = 'P' ORDER BY nome");
    const cfg = async (chave) => { const [x] = await q('SELECT valor FROM sup_config WHERE chave = ?', [chave]); try { return JSON.parse(x?.valor || '{}') || {}; } catch { return {}; } };
    const [mapa, tipos] = await Promise.all([cfg('auditoria_pontos_fazenda'), cfg('armazens_tipo')]);
    // próprio ou de terceiro: o apontado no portal (Auditoria › Pontos × fazenda); sem ele, o da SSCrop
    const lista = pontos.map((p) => ({ id: String(p.id), nome: p.nome, proprio: tipos[String(p.id)] ? tipos[String(p.id)] === 'proprio' : Number(p.proprio) !== 0,
      fazenda_id: mapa[String(p.id)] ? String(mapa[String(p.id)]) : null }));
    // da fazenda: os próprios vinculados a ela e os de terceiro (sem fazenda ou vinculados a ela); nenhum vinculado: todos
    const f = fazendaId == null ? null : String(fazendaId);
    const daFazenda = lista.filter((p) => p.fazenda_id === f);
    if (!daFazenda.length) return { armazens: lista, da_fazenda: false };
    const terceiros = lista.filter((p) => !p.proprio && !p.fazenda_id);
    return { armazens: [...daFazenda, ...terceiros].sort((a, b) => Number(b.proprio) - Number(a.proprio) || a.nome.localeCompare(b.nome, 'pt-BR')), da_fazenda: true };
  }
  /** Contratos de venda liberados para entrega (Contratos › flag) e não finalizados. */
  const contratosLiberados = () => q(`SELECT c.id, c.documento, c.cliente, c.produto, c.safra, c.fazenda FROM sscrop_contratos_venda c
    JOIN sscrop_contratos_entrega e ON e.contrato_id = c.id WHERE e.liberado = 1 AND c.excluido_em IS NULL AND c.finalizado = 0 ORDER BY c.cliente, c.documento`);

  const chegada = (id) => um('SELECT * FROM lav_romaneio_chegadas WHERE id = ?', [id]);
  /** As que aguardam o romaneio, com o que foi lido de cada foto (a mais antiga primeiro: é a fila da balança). */
  async function chegadasAguardando() {
    const cs = await q("SELECT * FROM lav_romaneio_chegadas WHERE situacao = 'aguardando' ORDER BY enviado_em");
    const ids = cs.flatMap((c) => [c.doc_cnh_id, c.doc_crlv_id]).filter(Boolean);
    const docs = ids.length ? await q(`SELECT id, tipo, leitura, romaneio_id FROM lav_romaneio_documentos WHERE id IN (${ids.map(() => '?').join(', ')})`, ids) : [];
    const porId = Object.fromEntries(docs.map((d) => [d.id, d]));
    return cs.map((c) => ({ ...c, cnh: porId[c.doc_cnh_id] || null, crlv: porId[c.doc_crlv_id] || null }));
  }
  /** Fecha a chegada: emitido (com o romaneio) ou descartado (as fotos soltas são apagadas). */
  async function fecharChegada(id, situacao, romaneioId = null) {
    const c = await chegada(id);
    if (!c || c.situacao !== 'aguardando') return null;
    await q('UPDATE lav_romaneio_chegadas SET situacao = ?, romaneio_id = ?, atualizado_em = ? WHERE id = ?', [situacao, romaneioId, agora(), id]);
    if (situacao === 'descartado') {
      for (const docId of [c.doc_cnh_id, c.doc_crlv_id].filter(Boolean)) await q('DELETE FROM lav_romaneio_documentos WHERE id = ? AND romaneio_id IS NULL', [docId]); // eslint-disable-line no-await-in-loop
    }
    return chegada(id);
  }

  // --- romaneios
  const SELECT = `SELECT r.*, f.nome AS fazenda, s.nome AS safra FROM lav_romaneios r
    LEFT JOIN sscrop_fazendas f ON f.id = r.fazenda_id LEFT JOIN sscrop_safras s ON s.id = r.safra_id`;
  const obter = (id) => um(`${SELECT} WHERE r.id = ?`, [id]);

  /** Emite: número da fazenda, grava, liga as fotos e registra no histórico. Devolve o romaneio gravado. */
  async function criar(dados, usuario, documentos = []) {
    const id = novoId();
    let numero = await proximoNumero(dados.fazenda_id);
    for (let tentativa = 0; ; tentativa += 1) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await inserir('lav_romaneios', { id, numero, ...dados, situacao: 'emitido', emitido_por: usuario?.id ? String(usuario.id) : null,
          emitido_por_nome: usuario?.nome || null, emitido_em: agora(), atualizado_em: agora() });
        break;
      } catch (e) {
        if (tentativa >= 2 || !/unique|duplicate/i.test(e.message)) throw e;
        numero = await proximoNumero(dados.fazenda_id); // eslint-disable-line no-await-in-loop
      }
    }
    for (const docId of documentos) {
      // eslint-disable-next-line no-await-in-loop
      await q('UPDATE lav_romaneio_documentos SET romaneio_id = ? WHERE id = ? AND romaneio_id IS NULL', [id, docId]);
    }
    await historico(id, usuario, 'emitido', { numero, talhao: dados.talhao, variedade: dados.variedade, placa: dados.placa });
    return obter(id);
  }

  /**
   * Lista com busca por número (RC-00012 ou 12), placa, motorista (nome ou CPF), fazenda e talhão.
   * filtros: { busca, fazenda_id, safra_id, situacao, limite }
   */
  async function listar({ busca = '', fazenda_id: fazendaId, safra_id: safraId, situacao, limite = 200 } = {}) {
    const cond = [];
    const params = [];
    if (fazendaId) { cond.push('r.fazenda_id = ?'); params.push(Number(fazendaId)); }
    if (safraId) { cond.push('r.safra_id = ?'); params.push(Number(safraId)); }
    if (situacao) { cond.push('r.situacao = ?'); params.push(String(situacao)); }
    const b = String(busca || '').trim();
    if (b) {
      const ors = ['LOWER(r.motorista_nome) LIKE ?', 'LOWER(r.talhao) LIKE ?', 'LOWER(r.talhao_efetivo) LIKE ?', 'LOWER(f.nome) LIKE ?'];
      const like = `%${b.toLowerCase()}%`;
      params.push(like, like, like, like);
      const placa = b.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (placa.length >= 3) { ors.push('r.placa LIKE ?'); params.push(`%${placa}%`); }
      const dig = b.replace(/\D+/g, '');
      if (dig && /^(rc)?[\s-]*\d+$/i.test(b)) { ors.push('r.numero = ?'); params.push(Number(dig)); }
      if (dig.length >= 6) { ors.push('r.motorista_cpf LIKE ?'); params.push(`%${dig}%`); }
      cond.push(`(${ors.join(' OR ')})`);
    }
    return q(`${SELECT}${cond.length ? ` WHERE ${cond.join(' AND ')}` : ''} ORDER BY r.emitido_em DESC LIMIT ${Math.min(500, Number(limite) || 200)}`, params);
  }

  /**
   * Altera campos do romaneio guardando antes e depois no histórico (nunca apaga o original: o talhão previsto não
   * muda; o efetivo é outro campo). campos: { coluna: valor }.
   */
  async function alterar(id, campos, usuario, motivo) {
    const antes = await obter(id);
    const mudou = Object.entries(campos).filter(([c, v]) => String(antes[c] ?? '') !== String(v ?? ''));
    if (!mudou.length) return { romaneio: antes, alterados: 0 };
    await q(`UPDATE lav_romaneios SET ${mudou.map(([c]) => `${c} = ?`).join(', ')}, atualizado_em = ? WHERE id = ?`, [...mudou.map(([, v]) => v), agora(), id]);
    await historico(id, usuario, 'alterado', mudou.map(([c, v]) => ({ campo: c, antes: antes[c] ?? null, depois: v ?? null })), motivo || null);
    return { romaneio: await obter(id), alterados: mudou.length };
  }

  async function cancelar(id, usuario, motivo) {
    await q(`UPDATE lav_romaneios SET situacao = 'cancelado', cancelado_por = ?, cancelado_por_nome = ?, cancelado_em = ?, cancelado_motivo = ?, atualizado_em = ? WHERE id = ?`,
      [usuario?.id ? String(usuario.id) : null, usuario?.nome || null, agora(), motivo, agora(), id]);
    await historico(id, usuario, 'cancelado', null, motivo);
    return obter(id);
  }

  // --- pesagens (as ativas, na ordem em que foram feitas)
  const pesagensDe = (romaneioId) => q(`SELECT id, peso, ticket, pesado_em, origem, equipamento, registrado_por_nome, registrado_em FROM lav_romaneio_pesagens
    WHERE romaneio_id = ? AND excluido_em IS NULL ORDER BY pesado_em, registrado_em`, [romaneioId]);
  /** Pesagens ativas de vários romaneios (lista): { romaneio_id: [pesagens] }. */
  async function pesagensDeVarios(ids) {
    if (!ids.length) return {};
    const linhas = await q(`SELECT romaneio_id, peso, pesado_em, registrado_em FROM lav_romaneio_pesagens WHERE excluido_em IS NULL AND romaneio_id IN (${ids.map(() => '?').join(', ')})
      ORDER BY pesado_em, registrado_em`, ids);
    const por = {};
    for (const l of linhas) (por[l.romaneio_id] ||= []).push(l);
    return por;
  }
  async function registrarPesagem(romaneioId, { peso, ticket, pesado_em: pesadoEm, origem = 'manual', equipamento = null }, usuario) {
    const id = novoId();
    await inserir('lav_romaneio_pesagens', { id, romaneio_id: romaneioId, peso, ticket: ticket || null, pesado_em: pesadoEm, origem, equipamento,
      registrado_por: usuario?.id ? String(usuario.id) : null, registrado_por_nome: usuario?.nome || null, registrado_em: agora() });
    await historico(romaneioId, usuario, 'pesagem', { peso, ticket: ticket || null, pesado_em: pesadoEm, origem });
    await q('UPDATE lav_romaneios SET atualizado_em = ? WHERE id = ?', [agora(), romaneioId]);
    return id;
  }
  const pesagem = (id) => um('SELECT * FROM lav_romaneio_pesagens WHERE id = ? AND excluido_em IS NULL', [id]);
  async function removerPesagem(p, usuario, motivo) {
    await q('UPDATE lav_romaneio_pesagens SET excluido_em = ?, excluido_por_nome = ?, excluido_motivo = ? WHERE id = ?', [agora(), usuario?.nome || null, motivo, p.id]);
    await historico(p.romaneio_id, usuario, 'pesagem_removida', { peso: Number(p.peso), ticket: p.ticket || null, pesado_em: p.pesado_em }, motivo);
    await q('UPDATE lav_romaneios SET atualizado_em = ? WHERE id = ?', [agora(), p.romaneio_id]);
  }

  // --- remover / anexar foto (a foto removida é apagada do banco; fica no histórico só que foi removida)
  async function removerDocumento(d, usuario, motivo) {
    await q('DELETE FROM lav_romaneio_documentos WHERE id = ?', [d.id]);
    if (d.romaneio_id) await historico(d.romaneio_id, usuario, 'documento_removido', { tipo: d.tipo }, motivo || null);
  }
  async function anexarDocumento(romaneioId, docId, usuario) {
    const d = await documentoSolto(docId);
    if (!d) return false;
    await q('UPDATE lav_romaneio_documentos SET romaneio_id = ? WHERE id = ? AND romaneio_id IS NULL', [romaneioId, docId]);
    await historico(romaneioId, usuario, 'documento_anexado', { tipo: d.tipo });
    return true;
  }

  const historicoDe = (id) => q('SELECT quando, usuario_nome, acao, detalhe, motivo FROM lav_romaneio_historico WHERE romaneio_id = ? ORDER BY quando', [id]);

  // --- cadastro de transportadoras e caminhões
  const transportadoras = () => q('SELECT * FROM lav_transportadoras ORDER BY ativo DESC, nome');
  const transportadora = (id) => um('SELECT * FROM lav_transportadoras WHERE id = ?', [id]);
  async function salvarTransportadora(d) {
    if (d.id && await transportadora(d.id)) {
      await q('UPDATE lav_transportadoras SET nome = ?, documento = ?, telefone = ?, contato = ?, ativo = ?, atualizado_em = ? WHERE id = ?',
        [d.nome, d.documento, d.telefone, d.contato, d.ativo, agora(), d.id]);
      return transportadora(d.id);
    }
    const id = novoId();
    await inserir('lav_transportadoras', { id, nome: d.nome, documento: d.documento, telefone: d.telefone, contato: d.contato, ativo: d.ativo, criado_em: agora(), atualizado_em: agora() });
    return transportadora(id);
  }
  const SEL_CAMINHAO = 'SELECT c.*, t.nome AS transportadora FROM lav_caminhoes c LEFT JOIN lav_transportadoras t ON t.id = c.transportadora_id';
  const caminhoes = () => q(`${SEL_CAMINHAO} ORDER BY c.ativo DESC, c.placa`);
  const caminhao = (id) => um(`${SEL_CAMINHAO} WHERE c.id = ?`, [id]);
  const caminhaoDaPlaca = (placa) => um(`${SEL_CAMINHAO} WHERE c.placa = ?`, [placa]);
  const CAMPOS_CAMINHAO = ['placa', 'placas_reboque', 'transportadora_id', 'marca_modelo', 'ano', 'cor', 'tipo', 'ativo'];
  async function salvarCaminhao(d) {
    const existe = d.id ? await caminhao(d.id) : null;
    if (existe) {
      await q(`UPDATE lav_caminhoes SET ${CAMPOS_CAMINHAO.map((c) => `${c} = ?`).join(', ')}, atualizado_em = ? WHERE id = ?`, [...CAMPOS_CAMINHAO.map((c) => d[c] ?? null), agora(), d.id]);
      return caminhao(d.id);
    }
    const id = novoId();
    await inserir('lav_caminhoes', { id, ...Object.fromEntries(CAMPOS_CAMINHAO.map((c) => [c, d[c] ?? null])), criado_em: agora(), atualizado_em: agora() });
    return caminhao(id);
  }

  /** Caminhões dos romaneios já emitidos que ainda não estão no cadastro (o do romaneio mais recente da placa). */
  async function cadastrarCaminhoesDosRomaneios() {
    const faltam = await q(`SELECT r.placa, r.veiculo_marca_modelo, r.veiculo_dados, r.transportadora_id, r.emitido_em FROM lav_romaneios r
      WHERE NOT EXISTS (SELECT 1 FROM lav_caminhoes c WHERE c.placa = r.placa) ORDER BY r.emitido_em DESC`);
    const vistos = new Set();
    for (const r of faltam) {
      if (vistos.has(r.placa)) continue;
      vistos.add(r.placa);
      let v = {};
      try { v = r.veiculo_dados ? JSON.parse(r.veiculo_dados) : {}; } catch { v = {}; }
      const { dados, erros } = R.validarCaminhao({ placa: r.placa, marca_modelo: r.veiculo_marca_modelo, ano: v.ano_fabricacao, cor: v.cor, transportadora_id: r.transportadora_id });
      if (!erros.length) await salvarCaminhao(dados).catch(() => {}); // eslint-disable-line no-await-in-loop
    }
    return vistos.size;
  }
  /** Caminhão vinculado a uma transportadora: os romaneios dele sem transportadora (e não cancelados) passam a ter, com histórico. */
  async function vincularRomaneiosDoCaminhao(placa, transp, usuario) {
    if (!transp) return 0;
    const rs = await q("SELECT id FROM lav_romaneios WHERE placa = ? AND transportadora_id IS NULL AND situacao <> 'cancelado'", [placa]);
    for (const r of rs) await alterar(r.id, { transportadora_id: transp.id, transportadora: transp.nome }, usuario, 'Transportadora vinculada ao caminhão no cadastro'); // eslint-disable-line no-await-in-loop
    return rs.length;
  }

  return { transportadoras, transportadora, salvarTransportadora, caminhoes, caminhao, caminhaoDaPlaca, salvarCaminhao, cadastrarCaminhoesDosRomaneios, vincularRomaneiosDoCaminhao,
    criarChegada, chegada, chegadasAguardando, ultimoMotoristaDaPlaca, armazens, contratosLiberados, fecharChegada,
    fazendas, safras, talhoes, gravarDocumento, documentosDe, documento, documentoSolto, obter, criar, listar, alterar, cancelar, historico, historicoDe,
    pesagensDe, pesagensDeVarios, registrarPesagem, pesagem, removerPesagem, removerDocumento, anexarDocumento };
}

module.exports = { criarRepoRomaneios };
