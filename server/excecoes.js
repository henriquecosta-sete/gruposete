'use strict';
/**
 * Exceções da classificação das compras, para validação posterior: cada produto em que as fontes não batem.
 * A tela não decide sozinha. A classificação continua a mesma (SSCrop → histórico → receituário → NCM → descrição), e
 * a exceção fica na lista até alguém validar o produto pelo de/para (classificação manual), o que o tira da lista.
 *
 * - receituario: o lançamento na SSCrop (ou o histórico) põe o químico num grupo, o receituário agronômico em outro;
 * - ncm: a classificação final contraria o que o NCM é pela tabela oficial (nomenclatura Siscomex);
 * - ncm_planilha: a planilha de materiais usa o NCM do item em outro grupo (provável NCM errado no cadastro);
 * - ncm_inexistente: o NCM da nota não existe na tabela oficial vigente;
 * - sem_lugar: categoria da SSCrop sem lugar na estrutura da planilha ("Outros (SSCrop)");
 * - sem_natureza: item sem CFOP, contado como se movimentasse o financeiro.
 */

const normalizar = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const num = (v) => (v == null || v === '' ? 0 : Number(v) || 0);
const arred = (v) => Math.round(v * 100) / 100;

const TIPOS = {
  receituario: 'Lançamento × receituário agronômico',
  ncm: 'Classificação × tabela oficial do NCM',
  ncm_planilha: 'NCM da planilha incompatível com a tabela',
  ncm_inexistente: 'NCM inexistente na tabela oficial',
  sem_lugar: 'Categoria da SSCrop sem lugar na planilha',
  sem_natureza: 'Sem CFOP (natureza a confirmar)',
};

const FONTE = { sscrop: 'SSCrop', historico: 'histórico', receituario: 'receituário', 'receituario+planilha': 'receituário', ncm: 'NCM',
  'ncm+descricao': 'NCM e descrição', descricao: 'descrição', 'palavra-chave': 'palavra-chave' };

/** As exceções de um item: [{ tipo, sugestao: { tipo, grupo, de } | null, detalhe }]. */
function excecoesDoItem(l) {
  const c = l.classificacao;
  if (!c || c.fonte === 'manual') return [];
  const r = [];
  const rec = c.receituario;
  const recConfere = rec && rec.subcategoria === c.grupo;
  if (rec && !recConfere && ['sscrop', 'historico'].includes(c.fonte)) {
    r.push({ tipo: 'receituario', sugestao: { tipo: rec.categoria, grupo: rec.subcategoria, de: 'receituário' },
      detalhe: [rec.marca, rec.classe, rec.ingrediente].filter(Boolean).join(' · ') || null });
  }
  const n = c.ncm;
  if (n && /tabela/.test(n.base || '') && n.grupo !== c.grupo && !recConfere) {
    r.push({ tipo: 'ncm', sugestao: { tipo: n.tipo, grupo: n.grupo, de: 'NCM' },
      detalhe: c.ncm_oficial && c.ncm_oficial.item ? `${c.ncm_oficial.codigo}: ${c.ncm_oficial.item}` : null });
  }
  if (n && n.diverge && n.planilha) {
    r.push({ tipo: 'ncm_planilha', sugestao: null, // o que corrigir é o NCM do item na planilha de materiais
      detalhe: `a planilha usa o NCM ${l.ncm} em ${n.planilha.grupo} (${n.planilha.itens} ${n.planilha.itens === 1 ? 'item' : 'itens'})` });
  }
  if (c.ncm_oficial && c.ncm_oficial.existe === false) r.push({ tipo: 'ncm_inexistente', sugestao: null, detalhe: `NCM ${l.ncm}` });
  if (c.sscrop && !c.sscrop.planilha && ['sscrop', 'historico'].includes(c.fonte)) {
    r.push({ tipo: 'sem_lugar', sugestao: null, detalhe: `${c.sscrop.categoria} > ${c.sscrop.subcategoria}` });
  }
  if (l.natureza && l.natureza.confirmar) r.push({ tipo: 'sem_natureza', sugestao: null, detalhe: l.natureza.grupo || null });
  return r;
}

/**
 * Lista por produto (descrição + unidade) e tipo de exceção, do maior valor para o menor:
 * { resumo: [{ tipo, nome, produtos, valor_total }], lista: [{ tipo, nome, produto, unidade, ncm, notas, itens, valor_total,
 *   fornecedores, atual: { tipo, grupo, fonte }, sscrop, sugestao, detalhe, classificacao }] }.
 */
function listarExcecoes(linhas) {
  const m = new Map();
  for (const l of linhas) {
    for (const e of excecoesDoItem(l)) {
      const k = `${e.tipo}|${normalizar(l.descricao)}|${normalizar(l.unidade)}`;
      if (!m.has(k)) {
        const c = l.classificacao;
        m.set(k, { tipo: e.tipo, nome: TIPOS[e.tipo], produto: String(l.descricao || '').trim(), unidade: l.unidade || '', ncm: l.ncm || null,
          notas: new Set(), itens: 0, valor_total: 0, fornecedores: new Set(),
          atual: { tipo: c.tipo, grupo: c.grupo, fonte: FONTE[c.fonte] || c.fonte || null },
          sscrop: c.sscrop ? `${c.sscrop.categoria} > ${c.sscrop.subcategoria}` : null,
          sugestao: e.sugestao, detalhe: e.detalhe, classificacao: c });
      }
      const x = m.get(k);
      x.notas.add(l.nota_chave);
      x.itens += 1;
      x.valor_total += num(l.valor_total);
      if (l.fornecedor) x.fornecedores.add(String(l.fornecedor).trim());
    }
  }
  const lista = [...m.values()].map((x) => ({ ...x, notas: x.notas.size, valor_total: arred(x.valor_total), fornecedores: [...x.fornecedores].slice(0, 3) }))
    .sort((a, b) => b.valor_total - a.valor_total);
  const resumo = Object.keys(TIPOS).map((tipo) => {
    const l = lista.filter((x) => x.tipo === tipo);
    return { tipo, nome: TIPOS[tipo], produtos: l.length, valor_total: arred(l.reduce((s, x) => s + x.valor_total, 0)) };
  });
  return { resumo, lista };
}

const csvCampo = (v) => {
  const t = v == null ? '' : String(v);
  return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

/** CSV (separador ";", para abrir no Excel em português). */
function excecoesCsv(lista) {
  const cab = ['Exceção', 'Produto', 'Unidade', 'NCM', 'Notas', 'Valor total', 'Classificação atual', 'Fonte', 'Na SSCrop', 'Sugestão', 'Sugestão de', 'Detalhe', 'Fornecedores', 'Validado'];
  const linhas = lista.map((x) => [x.nome, x.produto, x.unidade, x.ncm, x.notas, String(x.valor_total).replace('.', ','),
    `${x.atual.tipo} > ${x.atual.grupo}`, x.atual.fonte, x.sscrop, x.sugestao ? `${x.sugestao.tipo} > ${x.sugestao.grupo}` : '',
    x.sugestao ? x.sugestao.de : '', x.detalhe, x.fornecedores.join(', '), '']);
  return `﻿${[cab, ...linhas].map((l) => l.map(csvCampo).join(';')).join('\r\n')}\r\n`;
}

module.exports = { listarExcecoes, excecoesDoItem, excecoesCsv, TIPOS };
