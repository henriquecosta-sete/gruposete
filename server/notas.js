'use strict';
/**
 * Notas fiscais de compra (receptor de notas da SSCrop): NF-e de produtos (/nfe_receiveds) e NFS-e de serviços
 * (/nfse_receiveds) recebidas, para o extrato por produto (quantidade, valor unitário e valor total).
 *
 * - Itens das NF-e: do XML de cada nota (/nfe_receiveds/{id}/download.xml), baixado uma vez por nota. Enquanto o XML
 *   não chega, valem os itens que a própria lista traz (`items`: descrição, unidade, quantidade, valor bruto,
 *   desconto e, nas notas mais novas, código, NCM, nº do item e CFOP).
 * - Valor do item = valor dos produtos − desconto (vProd − vDesc), como na lista. Valor unitário = vUnCom do XML
 *   (na lista: valor bruto ÷ quantidade).
 * - NFS-e: só as tomadas (o prestador não é a empresa); um item por nota, quantidade 1, valor líquido.
 * - Fora do extrato: NF-e cancelada ou denegada, NF-e recusada (manifestação "desconhecimento" ou
 *   "nao_realizada"), NFS-e cancelada ou substituída. Arquivadas entram marcadas (a tela decide se mostra).
 */

const num = (v) => (v == null || v === '' ? 0 : Number(v) || 0);
const txt = (v, max = 255) => (v == null ? null : String(v).trim().slice(0, max) || null);
const data = (v) => (v ? String(v).slice(0, 10) : null);
const arred = (v, casas = 2) => {
  const f = 10 ** casas;
  return Math.round(v * f) / f;
};
const normalizar = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const lista = (v) => {
  if (Array.isArray(v)) return v;
  if (v == null || v === '') return [];
  try {
    const r = JSON.parse(v);
    return Array.isArray(r) ? r : [];
  } catch {
    return [];
  }
};

/** Itens da lista da SSCrop: [descrição, unidade, quantidade, valor bruto, desconto, código, NCM, nº do item, CFOP]. */
function itensDaLista(items) {
  return lista(items).filter(Array.isArray).map((it, i) => {
    const [descricao, unidade, quantidade, bruto, desconto, codigo, ncm, nItem, cfop] = it;
    const q = num(quantidade);
    const vb = num(bruto);
    return {
      n_item: Number(nItem) > 0 ? Number(nItem) : i + 1,
      codigo: txt(codigo, 60), descricao: txt(descricao), ncm: txt(ncm, 12), cfop: txt(cfop, 8), unidade: txt(unidade, 12),
      quantidade: q, valor_unitario: q > 0 ? vb / q : vb, valor_bruto: vb, desconto: num(desconto), valor_total: vb - num(desconto),
    };
  });
}

const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodificar = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  return ENTIDADES[e.toLowerCase()] ?? m;
});
const tag = (bloco, nome) => {
  const m = bloco.match(new RegExp(`<${nome}>([\\s\\S]*?)</${nome}>`));
  return m ? decodificar(m[1]).trim() : null;
};

/** Itens do XML da NF-e (<det nItem><prod>...): sem dependência de parser, só as tags do produto. */
function itensDoXml(xml) {
  const itens = [];
  const re = /<det\b[^>]*nItem="(\d+)"[^>]*>([\s\S]*?)<\/det>/g;
  let m;
  while ((m = re.exec(String(xml || '')))) {
    const prod = (m[2].match(/<prod>([\s\S]*?)<\/prod>/) || [])[1] || '';
    const q = num(tag(prod, 'qCom'));
    const vProd = num(tag(prod, 'vProd'));
    const vDesc = num(tag(prod, 'vDesc'));
    const vUn = tag(prod, 'vUnCom');
    itens.push({
      n_item: Number(m[1]),
      codigo: txt(tag(prod, 'cProd'), 60), descricao: txt(tag(prod, 'xProd')), ncm: txt(tag(prod, 'NCM'), 12),
      cfop: txt(tag(prod, 'CFOP'), 8), unidade: txt(tag(prod, 'uCom'), 12),
      quantidade: q, valor_unitario: vUn != null ? num(vUn) : (q > 0 ? vProd / q : vProd),
      valor_bruto: vProd, desconto: vDesc, valor_total: vProd - vDesc,
    });
  }
  return itens;
}

/**
 * Totais da NF-e para o histórico de fretes: frete e valor dos produtos (ICMSTot), modalidade do frete
 * (0 = por conta do emitente/CIF, 1 = do destinatário/FOB, 9 = sem frete...) e o município de entrega
 * (<entrega>, senão o endereço do destinatário).
 */
function totaisDoXml(xml) {
  const s = String(xml || '');
  const tot = (s.match(/<ICMSTot>([\s\S]*?)<\/ICMSTot>/) || [])[1];
  if (!tot) return null;
  const transp = (s.match(/<transp>([\s\S]*?)<\/transp>/) || [])[1] || '';
  const entrega = (s.match(/<entrega>([\s\S]*?)<\/entrega>/) || [])[1] || (s.match(/<enderDest>([\s\S]*?)<\/enderDest>/) || [])[1] || '';
  return {
    valor_frete: num(tag(tot, 'vFrete')), valor_produtos: num(tag(tot, 'vProd')), mod_frete: txt(tag(transp, 'modFrete'), 2),
    entrega_cidade: txt(tag(entrega, 'xMun'), 120), entrega_uf: txt(tag(entrega, 'UF'), 2),
  };
}

const RECUSADA = ['desconhecimento', 'nao_realizada'];

/** NF-e recebida da lista → nota (ou null se não entra: cancelada, denegada ou recusada). */
function notaNfe(r) {
  const status = String(r.status_sefaz || '').toLowerCase();
  if (/cancel|deneg/.test(status)) return null;
  if (RECUSADA.includes(String(r.recipient_manifestation || '').toLowerCase())) return null;
  const p = r.person_br || {};
  const d = r.nfe_issuer || {};
  return {
    chave: `nfe-${r.id}`, tipo: 'nfe', id_sscrop: Number(r.id), numero: txt(r.nfe_number, 20), serie: txt(r.nfe_serie, 10),
    chave_acesso: txt(r.nfe_key, 60), emissao: data(r.emission_date),
    fornecedor: txt(p.name || p.nick_name), fornecedor_doc: txt(p.cpf_cnpj, 20),
    fornecedor_cidade: txt(p.city, 120), fornecedor_uf: txt(p.state, 2),
    destinatario: txt(d.issuer_name), destinatario_doc: txt(d.cpf_cnpj || r.destiny_doc, 20),
    valor_total: r.total_price == null ? null : String(r.total_price), status: txt(r.status_sefaz, 30),
    arquivada: r.archivied != null && r.archivied !== false ? 1 : 0, atualizado_api: txt(r.updated_at, 40),
  };
}

/** NFS-e recebida → nota (só tomada, não cancelada nem substituída) ou null. */
function notaNfse(r) {
  const status = String(r.status_sefaz || '').toLowerCase();
  if (/cancel|substitu/.test(status) || r.cancelled_at) return null;
  const empresa = String((r.nfe_issuer || {}).cpf_cnpj || '').replace(/\D/g, '');
  if (empresa && String(r.cnpj_prestador || '').replace(/\D/g, '') === empresa) return null; // prestada: é venda
  const d = r.nfe_issuer || {};
  const p = r.person_br || {};
  const valor = r.liquid_value != null && r.liquid_value !== '' ? r.liquid_value : r.service_value;
  return {
    chave: `nfse-${r.id}`, tipo: 'nfse', id_sscrop: Number(r.id), numero: txt(r.nfse_number, 20), serie: null,
    chave_acesso: txt(r.nfse_key, 60), emissao: data(r.emission_date),
    fornecedor: txt(r.razao_social || p.name || p.nick_name), fornecedor_doc: txt(r.cnpj_prestador, 20),
    fornecedor_cidade: txt(p.city, 120), fornecedor_uf: txt(p.state, 2),
    destinatario: txt(d.issuer_name), destinatario_doc: txt(d.cpf_cnpj || r.cnpj_tomador, 20),
    valor_total: valor == null ? null : String(valor), status: txt(r.status_sefaz || 'autorizada', 30),
    arquivada: r.archived != null && r.archived !== false ? 1 : 0, atualizado_api: txt(r.updated_at, 40),
  };
}

/** Descrição do serviço: texto ou lista JSON de itens (depende da prefeitura). */
function descricaoServico(v) {
  const l = lista(v);
  if (l.length) {
    return l.map((x) => (Array.isArray(x) ? x.filter((y) => typeof y === 'string').join(' ') : typeof x === 'object' && x ? Object.values(x).join(' ') : String(x)))
      .join('; ');
  }
  return String(v || '').replace(/\s+/g, ' ').trim() || 'Serviço';
}

function itemServico(r, nota) {
  const valor = num(nota.valor_total);
  return {
    n_item: 1, codigo: null, descricao: txt(descricaoServico(r.service_description)), ncm: null, cfop: null, unidade: 'SV',
    quantidade: 1, valor_unitario: valor, valor_bruto: valor, desconto: 0, valor_total: valor,
  };
}

/** Item → linha de sscrop_notas_itens. */
const linhaItem = (notaChave, it, fonte) => ({
  chave: `${notaChave}-${it.n_item}`, nota_chave: notaChave, n_item: it.n_item, codigo: it.codigo, descricao: it.descricao,
  ncm: it.ncm, cfop: it.cfop, unidade: it.unidade, quantidade: String(it.quantidade), valor_unitario: String(it.valor_unitario),
  valor_bruto: String(it.valor_bruto), desconto: String(it.desconto), valor_total: String(it.valor_total), fonte,
});

/**
 * Extrato da tela: linhas (item + nota) → produtos (agrupados por descrição e unidade), notas e totais.
 * Valor unitário do produto = valor total ÷ quantidade (média ponderada), mais o menor e o maior.
 * Com `l.classificacao` (server/catalogo.js) em cada linha, o produto leva a classificação e sai o resumo por tipo > grupo > produto.
 */
function montarExtrato(linhas) {
  const produtos = new Map();
  const notas = new Map();
  const tipos = new Map();
  for (const l of linhas) {
    const qtd = num(l.quantidade);
    const total = num(l.valor_total);
    const unit = num(l.valor_unitario);
    const k = `${normalizar(l.descricao)}|${normalizar(l.unidade)}`;
    if (!produtos.has(k)) {
      produtos.set(k, { produto: String(l.descricao || '(sem descrição)').trim(), unidade: l.unidade || '', codigos: new Set(), ncm: l.ncm || null,
        tipo: l.tipo, notas: new Set(), fornecedores: new Set(), quantidade: 0, valor_total: 0, menor: null, maior: null, ultima: null, compras: [],
        classificacao: l.classificacao || null });
    }
    const p = produtos.get(k);
    if (!p.ncm && l.ncm) {
      p.ncm = l.ncm;
      if (l.classificacao) p.classificacao = l.classificacao; // a do item com NCM vale para o produto
    }
    const g = l.classificacao;
    if (g) {
      if (!tipos.has(g.tipo)) tipos.set(g.tipo, { tipo: g.tipo, valor_total: 0, itens: 0, grupos: new Map() });
      const t = tipos.get(g.tipo);
      t.valor_total += total;
      t.itens += 1;
      if (!t.grupos.has(g.grupo)) t.grupos.set(g.grupo, { grupo: g.grupo, valor_total: 0, itens: 0, produtos: new Map() });
      const gg = t.grupos.get(g.grupo);
      gg.valor_total += total;
      gg.itens += 1;
      if (!gg.produtos.has(k)) gg.produtos.set(k, { produto: String(l.descricao || '(sem descrição)').trim(), unidade: l.unidade || '', valor_total: 0, itens: 0 });
      const gp = gg.produtos.get(k);
      gp.valor_total += total;
      gp.itens += 1;
    }
    if (l.codigo) p.codigos.add(l.codigo);
    p.notas.add(l.nota_chave);
    if (l.fornecedor) p.fornecedores.add(l.fornecedor);
    p.quantidade += qtd;
    p.valor_total += total;
    if (qtd > 0) {
      p.menor = p.menor == null ? unit : Math.min(p.menor, unit);
      p.maior = p.maior == null ? unit : Math.max(p.maior, unit);
    }
    if (!p.ultima || String(l.emissao) > p.ultima.emissao) p.ultima = { emissao: l.emissao, valor_unitario: unit };
    p.compras.push({
      nota_chave: l.nota_chave, emissao: l.emissao, numero: l.numero, fornecedor: l.fornecedor, destinatario: l.destinatario,
      quantidade: arred(qtd, 4), valor_unitario: arred(unit, 4), valor_total: arred(total), fonte: l.fonte,
    });

    if (!notas.has(l.nota_chave)) {
      notas.set(l.nota_chave, { chave: l.nota_chave, tipo: l.tipo, numero: l.numero, emissao: l.emissao, fornecedor: l.fornecedor,
        fornecedor_grupo: l.fornecedor_grupo || null,
        destinatario: l.destinatario, valor_nota: num(l.valor_nota), itens: 0, valor_itens: 0, arquivada: Number(l.arquivada) === 1,
        xml: l.tipo === 'nfse' ? 'nfse' : l.xml_status === 'ok' ? 'ok' : 'pendente' });
    }
    const n = notas.get(l.nota_chave);
    n.itens += 1;
    n.valor_itens += total;
  }

  const listaProdutos = [...produtos.values()].map((p) => ({
    produto: p.produto, unidade: p.unidade, tipo: p.tipo, codigos: [...p.codigos].slice(0, 5), ncm: p.ncm, classificacao: p.classificacao,
    notas: p.notas.size, fornecedores: [...p.fornecedores].sort((a, b) => a.localeCompare(b, 'pt-BR')),
    quantidade: arred(p.quantidade, 4), valor_total: arred(p.valor_total),
    valor_unitario: p.quantidade > 0 ? arred(p.valor_total / p.quantidade, 4) : null,
    menor_unitario: p.menor == null ? null : arred(p.menor, 4), maior_unitario: p.maior == null ? null : arred(p.maior, 4),
    ultima_compra: p.ultima,
    compras: p.compras.sort((a, b) => String(b.emissao).localeCompare(String(a.emissao)) || String(b.numero).localeCompare(String(a.numero))),
  })).sort((a, b) => b.valor_total - a.valor_total || a.produto.localeCompare(b.produto, 'pt-BR'));

  const listaNotas = [...notas.values()]
    .map((n) => ({ ...n, valor_nota: arred(n.valor_nota), valor_itens: arred(n.valor_itens) }))
    .sort((a, b) => String(b.emissao).localeCompare(String(a.emissao)) || String(b.numero).localeCompare(String(a.numero)));

  return {
    totais: {
      notas: listaNotas.length,
      notas_nfe: listaNotas.filter((n) => n.tipo === 'nfe').length,
      notas_nfse: listaNotas.filter((n) => n.tipo === 'nfse').length,
      valor_total: arred(listaProdutos.reduce((s, p) => s + p.valor_total, 0)),
      produtos: listaProdutos.length,
      // fornecedores agrupados (mesmo CNPJ/CPF ou nome): filiais e grafias diferentes contam uma vez
      fornecedores: new Set(listaNotas.map((n) => n.fornecedor_grupo || n.fornecedor).filter(Boolean)).size,
      xml_pendentes: listaNotas.filter((n) => n.xml === 'pendente').length,
    },
    produtos: listaProdutos,
    notas: listaNotas,
    // Resumo por tipo e grupo da classificação (do maior valor para o menor).
    classificacao: [...tipos.values()].map((t) => ({
      tipo: t.tipo, valor_total: arred(t.valor_total), itens: t.itens,
      // 3º nível: os produtos do grupo (os 30 de maior valor)
      grupos: [...t.grupos.values()].map((g) => ({ grupo: g.grupo, valor_total: arred(g.valor_total), itens: g.itens, produtos: g.produtos.size,
        lista: [...g.produtos.values()].sort((a, b) => b.valor_total - a.valor_total).slice(0, 30).map((x) => ({ ...x, valor_total: arred(x.valor_total) })) }))
        .sort((a, b) => b.valor_total - a.valor_total),
    })).sort((a, b) => b.valor_total - a.valor_total),
  };
}

/**
 * Extrato analítico: nota a nota (da mais recente para a mais antiga), com os itens de cada uma na ordem da nota.
 * Só os itens que passaram nos filtros; o total da nota na tela é a soma desses itens.
 */
function montarAnalitico(linhas) {
  const notas = new Map();
  for (const l of linhas) {
    if (!notas.has(l.nota_chave)) {
      notas.set(l.nota_chave, { chave: l.nota_chave, tipo: l.tipo, numero: l.numero, emissao: l.emissao, fornecedor: l.fornecedor,
        fornecedor_grupo: l.fornecedor_grupo || null,
        destinatario: l.destinatario, valor_nota: arred(num(l.valor_nota)), arquivada: Number(l.arquivada) === 1,
        xml: l.tipo === 'nfse' ? 'nfse' : l.xml_status === 'ok' ? 'ok' : 'pendente', valor_itens: 0, itens: [],
        observacao: (l.classificacao && l.classificacao.sscrop && l.classificacao.sscrop.observacao) || null });
    }
    const n = notas.get(l.nota_chave);
    const total = num(l.valor_total);
    n.valor_itens += total;
    const c = l.classificacao;
    n.itens.push({
      n_item: Number(l.n_item) || n.itens.length + 1, codigo: l.codigo || null, descricao: String(l.descricao || '(sem descrição)').trim(),
      ncm: l.ncm || null, cfop: l.cfop || null, natureza: l.natureza || null, unidade: l.unidade || '', quantidade: arred(num(l.quantidade), 4),
      valor_unitario: arred(num(l.valor_unitario), 4), valor_total: arred(total), fonte: l.fonte,
      grupo: c ? c.grupo : null, categoria: c ? c.tipo : null, classificado_por: c ? c.fonte : null, classificacao: c || null,
    });
  }
  return [...notas.values()]
    .map((n) => ({ ...n, valor_itens: arred(n.valor_itens), itens: n.itens.sort((a, b) => a.n_item - b.n_item) }))
    .sort((a, b) => String(b.emissao).localeCompare(String(a.emissao)) || String(b.numero).localeCompare(String(a.numero), 'pt-BR', { numeric: true }));
}

/** Filtros da tela, aplicados às linhas (item + nota). Datas AAAA-MM-DD. */
function filtrarLinhas(linhas, { de = '', ate = '', tipo = '', destinatario = '', fornecedor = '', produto = '', busca = '', arquivadas = false,
  categoria = '', grupo = '', operacoes = 'todas', numero = '', fornecedores = [] } = {}) {
  const termo = normalizar(busca);
  const semZeros = (v) => String(v || '').replace(/\D/g, '').replace(/^0+/, '');
  const nNota = semZeros(numero);
  const prod = normalizar(produto);
  return linhas.filter((l) => {
    if (de && String(l.emissao) < de) return false;
    if (ate && String(l.emissao) > ate) return false;
    if (tipo && l.tipo !== tipo) return false;
    if (!arquivadas && Number(l.arquivada) === 1) return false;
    // só o que movimenta o financeiro (pela natureza da operação, o CFOP do item: server/cfop.js)
    if (operacoes === 'financeiro' && l.natureza && !l.natureza.financeiro) return false;
    if (destinatario && String(l.destinatario || '').trim() !== destinatario) return false;
    if (fornecedor && String(l.fornecedor || '').trim() !== fornecedor) return false;
    if (fornecedores.length && !fornecedores.includes(l.fornecedor_grupo)) return false; // grupos de fornecedores (vários)
    if (prod && normalizar(l.descricao) !== prod) return false;
    if (nNota && semZeros(l.numero) !== nNota) return false; // nº da nota: exato, sem os zeros à esquerda
    if (categoria && (!l.classificacao || l.classificacao.tipo !== categoria)) return false;
    if (grupo && (!l.classificacao || l.classificacao.grupo !== grupo)) return false;
    const obs = (l.classificacao && l.classificacao.sscrop && l.classificacao.sscrop.observacao) || '';
    if (termo && !normalizar(`${l.descricao} ${l.codigo || ''} ${l.fornecedor || ''} ${l.numero || ''} ${obs}`).includes(termo)) return false;
    return true;
  });
}

/**
 * Natureza das operações das linhas (pelo CFOP): [{ grupo, financeiro, confirmar, cfops, notas, itens, valor_total }],
 * as que movimentam o financeiro primeiro, do maior valor para o menor.
 */
function resumoNaturezas(linhas) {
  const m = new Map();
  for (const l of linhas) {
    const n = l.natureza || { grupo: 'Sem natureza', financeiro: true };
    if (!m.has(n.grupo)) m.set(n.grupo, { grupo: n.grupo, financeiro: n.financeiro, confirmar: Boolean(n.confirmar), cfops: new Set(), notas: new Set(), itens: 0, valor_total: 0 });
    const x = m.get(n.grupo);
    if (n.codigo) x.cfops.add(n.codigo);
    x.notas.add(l.nota_chave);
    x.itens += 1;
    x.valor_total += num(l.valor_total);
  }
  return [...m.values()].map((x) => ({ ...x, cfops: [...x.cfops].sort(), notas: x.notas.size, valor_total: arred(x.valor_total) }))
    .sort((a, b) => Number(b.financeiro) - Number(a.financeiro) || b.valor_total - a.valor_total);
}

module.exports = {
  resumoNaturezas, itensDaLista, itensDoXml, totaisDoXml, notaNfe, notaNfse, itemServico, linhaItem, montarExtrato, montarAnalitico, filtrarLinhas, descricaoServico,
};
