'use strict';

const tabelaNcm = require('./ncm');
/**
 * Classificação dos itens das notas de compra por grupo e tipo (a "nova classificação" do cadastro de materiais),
 * com a base dados/catalogo-materiais.json.gz (gerada por scripts/importar-catalogo.js a partir das planilhas).
 *
 * Duas fontes, as duas mostradas na tela:
 * - NCM: o grupo mais comum entre os itens do cadastro com o mesmo NCM (8 dígitos; sem nenhum, 6 e depois 4 dígitos).
 *   A confiança é a fatia desse grupo entre os itens do NCM (e menor quando só bate o começo do NCM).
 * - Descrição (sugestão): os itens do cadastro com a descrição mais parecida (palavras em comum, as raras pesando mais;
 *   abreviações pelo começo da palavra). Os 5 mais parecidos votam no grupo.
 * - Palavras-chave: serviços (NFS-e) e grupos que não têm itens no cadastro (sementes, fretes, energia...).
 *
 * Grupo final: NCM e descrição concordando → os dois; senão o NCM (se confiável); senão a descrição ou a palavra-chave
 * (a mais confiável); abaixo do mínimo, "sem classificação". Antes destas vêm a SSCrop e o histórico (server/classificacao.js).
 * A ordem completa (de/para, SSCrop, histórico, NCM, planilha) fica em server/classificacao.js.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ARQUIVO = path.join(__dirname, '..', 'dados', 'catalogo-materiais.json.gz');
const SEM_GRUPO = 'SEM CLASSIFICACAO';
const SEM_TIPO = 'SEM CLASSIFICACAO';
const MIN_DESCRICAO = 0.35;
const MIN_NCM = 0.4;
const VIZINHOS = 5;
const DF_MAX = 0.06; // palavras em mais de 6% do cadastro não puxam candidatos (só pontuam)

const PARADAS = new Set(('DE DA DO DAS DOS E EM P C COM PARA POR A O AS OS NA NO UN UND UNID PC PCT PCS PECA KG LT LTS L ML G GR MM CM M MT MTS '
  + 'CX REF COD TIPO MOD MODELO MARCA LOTE FAB VAL NFE NF X N NR NO').split(' '));

const normalizar = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
/** Chave da classificação manual: a descrição sem acento, maiúscula, só letras e números separados por espaço. */
const chaveDescricao = (t) => normalizar(t).replace(/[^A-Z0-9]+/g, ' ').trim().slice(0, 255);

/** Palavras da descrição: sem acento, sem palavras de ligação/unidade, sem números curtos (medidas). */
function palavras(descricao) {
  const out = new Set();
  for (const p of normalizar(descricao).split(/[^A-Z0-9]+/)) {
    if (!p || PARADAS.has(p)) continue;
    if (/^\d+$/.test(p) ? p.length < 4 : p.length < 2) continue;
    out.add(p);
    if (p.length >= 5 && /^[A-Z]/.test(p)) out.add(`~${p.slice(0, 4)}`);
    else if (p.length === 4 && /^[A-Z]+$/.test(p)) out.add(`~${p}`); // "PARAF" e "PARA..." se encontram no começo
  }
  return [...out];
}

/** Regras por palavra-chave (serviços e grupos sem itens no cadastro): [regex na descrição, grupo, só NFS-e?]. */
const REGRAS = [
  [/\bFRETE|TRANSPORTE DE (CARGA|GRAOS|ALGODAO|PLUMA|SOJA|MILHO|CAROCO)|\bCTE?\b/, 'FRETES DIRETOS'],
  [/TRANSPORTE DE (FUNCIONARIOS|COLABORADORES|PESSOAL|PASSAGEIROS)|FRETAMENTO/, 'TRANSP. FUNCIONARIOS'],
  [/ENERGIA ELETRICA|FORNECIMENTO DE ENERGIA/, 'ENERGIA ELETRICA'],
  [/ANALISE|CLASSIFICACAO|LAUDO|LABORAT/, 'ANALISES/CLASSIFICAC'],
  [/CONSULTORIA|ASSESSORIA|AUDITORIA|CONTABI|ADVOCAT|HONORARIO|AGRONOMIC/, 'ASSESSORIA/CONSULTOR'],
  [/LOCACAO|ALUGUEL|LOCAC|HORAS? MAQUINA|HORA TRATOR/, 'SERV. LOCACAO'],
  [/VIGILANCIA|SEGURANCA PATRIMONIAL|MONITORAMENTO/, 'SERV. SEGURANCA'],
  [/SOFTWARE|SISTEMA|LICENCA|INTERNET|TELEFON|INFORMATICA|PROVEDOR|LINK DE DADOS|HOSPEDAGEM DE SITE/, 'SERV. TEC/INF/COMUNI'],
  [/CONSTRUCAO|OBRA|ALVENARIA|PEDREIRO|TERRAPLANAGEM|PAVIMENTA/, 'CONSTRUCAO CIVIL'],
  [/ELETRIC|SUBESTACAO|REDE DE DISTRIBUICAO|ENROLAMENTO DE MOTOR|REBOBINA/, 'SERV. ELETRICOS'],
  [/MECANIC|MANUTENCAO|CONSERTO|REPARO|RETIFICA|SOLDA|TORNEARIA|RECUPERA|SUBSTITUICAO|REVISAO|USINAGEM|BORRACHARIA/, 'SERV. MECANICOS'],
  [/DESPACHANTE|DETRAN|LICENCIAMENTO|SEGURO/, 'SERV. DETRAN/SEGUROS'],
  [/CARTORIO|REGISTRO DE IMOVEIS|TABELIONATO|AUTENTICACAO|RECONHECIMENTO DE FIRMA/, 'SERV. CARTORIOS'],
  [/IMPORTACAO|EXPORTACAO|DESEMBARACO|ADUANEIR/, 'SERV. IMPORT/EXPORT'],
  [/HOTEL|HOSPEDAGEM|DIARIA|ESTADIA|REFEICAO|ALIMENTACAO/, 'DESPESAS ADM'],
  [/COMISSAO|CORRETAGEM|BENEFICIAMENTO|DESCAROCAMENTO|ARMAZENAGEM|SECAGEM|COLHEITA|PLANTIO|PULVERIZACAO|APLICACAO AEREA/, 'COMISSOES E PRODUCAO'],
  [/\bSEMENTES?\b|^SEM\.? (ALGODAO|SOJA|MILHO|FEIJAO|SORGO|MILHETO|BRACHIARIA|CROTALARIA)\b/, 'SEMENTES', false],
  [/\bINOCULANTE|\bINOC\b/, 'TRATAMENTO SEMENTES', false],
  [/INDUSTRIALIZACAO|BENEFICIAMENTO|DESCAROCAMENTO/, 'COMISSOES E PRODUCAO', false],
  [/^ALGODAO EM PLUMA|\bPLUMA DE ALGODAO|^CAROCO DE ALGODAO/, 'ALGODAO', false],
  [/\bOLEO DIESEL\b|\bDIESEL S(10|500)\b|\bETANOL HIDRATADO|\bGASOLINA\b|\bARLA ?32\b/, 'COMBUSTIVEIS', false],
  // Máquinas e veículos inteiros (não peças): ativo imobilizado.
  [/^(CJM |CONJUNTO )?(TRATOR|SEMEADORA|PLANTADEIRA|COLHEDORA|COLHEITADEIRA|PULVERIZADOR AUTOPROPELIDO|GERADOR|CAMINHAO|CAMINHONETE|CARRETA|PIVO CENTRAL|SIST(EMA)? DE IRRIG|CONTAINER|RETROESCAVADEIRA|PA CARREGADEIRA|MOTONIVELADORA|VEICULO)\b|\bCHASSI\b|\bN[O\u00ba\u00b0]? ?SERIE\b|\bSERIE:/, 'ITENS ATIVO FIXO', false],
];

let cache = null;

/** Carrega o catálogo e monta os índices (uma vez). Sem o arquivo, a classificação fica só "sem classificação". */
function carregar(arquivo = ARQUIVO) {
  if (cache && cache.arquivo === arquivo) return cache;
  let base = { grupos: [], itens: [] };
  try {
    base = JSON.parse(zlib.gunzipSync(fs.readFileSync(arquivo)).toString('utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  cache = indexar(base, arquivo);
  return cache;
}

/** Índices do catálogo: tipo de cada grupo, grupos por NCM (8, 6 e 4 dígitos) e palavras → itens. */
function indexar(base, arquivo = null) {
  const grupos = base.grupos.map(([nome]) => nome);
  const tipoDe = new Map(base.grupos.map(([nome, tipo]) => [nome, tipo]));
  const itens = base.itens.map(([codigo, nome, g, ncm]) => ({ codigo, nome, grupo: grupos[g], ncm }));

  const porNcm = [new Map(), new Map(), new Map()]; // 8, 6, 4 dígitos → Map(grupo → n)
  for (const it of itens) {
    if (!it.ncm || it.ncm.length < 8) continue;
    [8, 6, 4].forEach((d, i) => {
      const k = it.ncm.slice(0, d);
      if (!porNcm[i].has(k)) porNcm[i].set(k, new Map());
      const m = porNcm[i].get(k);
      m.set(it.grupo, (m.get(it.grupo) || 0) + 1);
    });
  }

  const postings = new Map();
  itens.forEach((it, i) => {
    it.palavras = palavras(it.nome);
    for (const p of it.palavras) {
      if (!postings.has(p)) postings.set(p, []);
      postings.get(p).push(i);
    }
  });
  const n = Math.max(itens.length, 1);
  const idf = new Map([...postings].map(([p, l]) => [p, Math.log(1 + n / l.length) * (p[0] === '~' ? 0.5 : 1)]));
  for (const it of itens) it.norma = Math.sqrt(it.palavras.reduce((s, p) => s + idf.get(p) ** 2, 0)) || 1;

  return { arquivo, grupos, tipoDe, itens, porNcm, postings, idf, n, memo: new Map(), gerado_em: base.gerado_em || null };
}

const tipoDoGrupo = (cat, grupo) => (grupo === SEM_GRUPO ? SEM_TIPO : cat.tipoDe.get(grupo) || SEM_TIPO);

/**
 * Estatística da planilha para o NCM: o grupo mais comum entre os itens do cadastro com o mesmo NCM (8, 6 ou 4
 * dígitos). A confiança pesa o tamanho da amostra: 1 item em 1 não é 100% (o item pode estar com o NCM errado).
 */
function estatisticaNcm(cat, d) {
  const niveis = [[8, 1], [6, 0.85], [4, 0.65]];
  for (let i = 0; i < niveis.length; i += 1) {
    const [dig, peso] = niveis[i];
    if (d.length < dig) continue;
    const m = cat.porNcm[i].get(d.slice(0, dig));
    if (!m) continue;
    let total = 0;
    let melhor = null;
    for (const [g, q] of m) {
      total += q;
      if (!melhor || q > melhor[1]) melhor = [g, q];
    }
    const parcela = melhor[1] / total;
    const amostra = total / (total + 3);
    return { grupo: melhor[0], parcela: Math.round(parcela * 100) / 100, itens: total, nivel: dig,
      confianca: Math.round(parcela * peso * amostra * 100) / 100 };
  }
  return null;
}

/**
 * Grupo pelo NCM: o que o NCM é pela nomenclatura oficial (server/ncm.js), confirmado pela planilha; a planilha só
 * quando a nomenclatura não decide. Contra a nomenclatura, a planilha fica à vista (provável NCM errado no cadastro).
 * { grupo, confianca, base: 'tabela+planilha' | 'tabela' | 'planilha', regra, planilha, nivel, itens }.
 */
function porNcm(cat, ncm) {
  const d = String(ncm || '').replace(/\D/g, '');
  if (d.length < 4 || /^0+$/.test(d)) return null; // 00000000: nota sem NCM
  const est = estatisticaNcm(cat, d);
  const r = tabelaNcm.regra(d);
  const g = r && r.grupo && cat.tipoDe.has(r.grupo) ? r.grupo : null;
  const planilha = est && { grupo: est.grupo, itens: est.itens, parcela: est.parcela, nivel: est.nivel };
  const comum = { planilha, nivel: est ? est.nivel : null, itens: est ? est.itens : 0 };
  if (g) {
    const regra = { grupo: g, prefixo: r.prefixo };
    if (est && est.grupo === g) return { ...comum, grupo: g, confianca: Math.round(Math.min(1, 0.9 + est.confianca / 10) * 100) / 100, base: 'tabela+planilha', regra };
    return { ...comum, grupo: g, confianca: 0.85, base: 'tabela', regra, diverge: Boolean(est) };
  }
  if (est) return { ...comum, grupo: est.grupo, confianca: est.confianca, base: 'planilha', regra: null };
  return null;
}

/** Grupo pela descrição: itens do cadastro mais parecidos (cosseno com pesos idf), votando nos 5 melhores. */
function porDescricao(cat, descricao) {
  const q = palavras(descricao).filter((p) => cat.idf.has(p));
  if (!q.length || !cat.itens.length) return null;
  const normaQ = Math.sqrt(q.reduce((s, p) => s + cat.idf.get(p) ** 2, 0));
  const pontos = new Map();
  // Candidatos: itens com alguma das 4 palavras mais raras da descrição (as comuns só pontuam).
  const raras = q.filter((p) => cat.postings.get(p).length <= cat.n * DF_MAX).sort((a, b) => cat.postings.get(a).length - cat.postings.get(b).length).slice(0, 4);
  for (const p of raras.length ? raras : q) {
    for (const i of cat.postings.get(p)) pontos.set(i, 0);
  }
  if (pontos.size > 60000) return null;
  for (const p of q) {
    const w = cat.idf.get(p) ** 2;
    for (const i of cat.postings.get(p)) if (pontos.has(i)) pontos.set(i, pontos.get(i) + w);
  }
  const top = [...pontos].map(([i, dot]) => [i, dot / (normaQ * cat.itens[i].norma)])
    .sort((a, b) => b[1] - a[1]).slice(0, VIZINHOS);
  if (!top.length) return null;
  const votos = new Map();
  for (const [i, sc] of top) {
    const g = cat.itens[i].grupo;
    votos.set(g, (votos.get(g) || 0) + sc);
  }
  const [grupo] = [...votos].sort((a, b) => b[1] - a[1])[0];
  const [iMelhor, score] = top.find(([i]) => cat.itens[i].grupo === grupo);
  const it = cat.itens[iMelhor];
  const soma = [...votos.values()].reduce((s, v) => s + v, 0);
  return {
    grupo,
    confianca: Math.round(score * (votos.get(grupo) / soma) * 100) / 100,
    semelhanca: Math.round(score * 100) / 100,
    parecido: { codigo: it.codigo, nome: it.nome },
  };
}

function porRegra(cat, descricao, servico) {
  const d = normalizar(descricao);
  for (const [re, grupo, soServico = true] of REGRAS) {
    if (soServico && !servico) continue;
    if (cat.tipoDe.has(grupo) && re.test(d)) return { grupo, confianca: soServico ? 0.6 : 0.8 };
  }
  return null;
}

/**
 * Classifica um item: { grupo, tipo, fonte ('manual' | 'ncm+descricao' | 'ncm' | 'descricao' | 'palavra-chave' | null),
 * confianca, ncm: {...} | null, descricao: {...} | null }. Memorizado por descrição + NCM + tipo de nota.
 */
function classificar(item = {}, cat = carregar(), manuais = null) {
  const base = classificarAuto(item, cat);
  const m = manuais && manuais.get(chaveDescricao(item.descricao));
  if (!m || !cat.tipoDe.has(m.grupo)) return base;
  return { ...base, grupo: m.grupo, tipo: tipoDoGrupo(cat, m.grupo), fonte: 'manual', confianca: 1, manual: { por: m.por || null, em: m.em || null } };
}

function classificarAuto({ descricao, ncm, tipo } = {}, cat = carregar()) {
  const servico = tipo === 'nfse';
  const k = `${servico ? 's' : 'p'}|${String(ncm || '')}|${normalizar(descricao)}`;
  if (cat.memo.has(k)) return cat.memo.get(k);

  const n = servico ? null : porNcm(cat, ncm);
  const d = servico ? null : porDescricao(cat, descricao);
  const r = porRegra(cat, descricao, servico);
  let escolha = null;
  if (n && d && n.grupo === d.grupo) escolha = { grupo: n.grupo, fonte: 'ncm+descricao', confianca: Math.min(1, Math.max(n.confianca, d.confianca) + 0.2) };
  else if (n && n.confianca >= MIN_NCM) escolha = { grupo: n.grupo, fonte: 'ncm', confianca: n.confianca }; // NCM antes da descrição
  else {
    const opcoes = [
      d && d.semelhanca >= MIN_DESCRICAO && { grupo: d.grupo, fonte: 'descricao', confianca: d.confianca },
      r && { grupo: r.grupo, fonte: 'palavra-chave', confianca: r.confianca },
    ].filter(Boolean).sort((a, b) => b.confianca - a.confianca);
    escolha = opcoes[0] || null;
  }
  if (!escolha && servico) escolha = { grupo: 'SERVICOS (SEM GRUPO)', fonte: null, confianca: 0 };
  const grupo = escolha ? escolha.grupo : SEM_GRUPO;
  const res = {
    grupo,
    tipo: grupo === 'SERVICOS (SEM GRUPO)' ? 'SERVICOS' : tipoDoGrupo(cat, grupo),
    fonte: escolha ? escolha.fonte : null,
    confianca: escolha ? escolha.confianca : 0,
    ncm: n ? { ...n, tipo: tipoDoGrupo(cat, n.grupo) } : null,
    descricao: d ? { ...d, tipo: tipoDoGrupo(cat, d.grupo) } : null,
  };
  if (cat.memo.size > 50000) cat.memo.clear();
  cat.memo.set(k, res);
  return res;
}

/** Grupos e tipos (para os filtros): [{ tipo, grupos: [...] }], na ordem alfabética. */
function arvore(cat = carregar()) {
  const t = new Map();
  for (const g of cat.grupos) {
    const tipo = cat.tipoDe.get(g) || SEM_TIPO;
    if (!t.has(tipo)) t.set(tipo, []);
    t.get(tipo).push(g);
  }
  return [...t].sort((a, b) => a[0].localeCompare(b[0])).map(([tipo, grupos]) => ({ tipo, grupos: grupos.sort() }));
}

const grupoValido = (grupo, cat = carregar()) => cat.tipoDe.has(grupo);

module.exports = { carregar, indexar, classificar, arvore, palavras, chaveDescricao, grupoValido, SEM_GRUPO, SEM_TIPO };
