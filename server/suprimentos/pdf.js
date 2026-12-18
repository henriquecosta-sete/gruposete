'use strict';
/**
 * Cotação que o fornecedor manda no próprio PDF (sem a planilha do portal): lê as linhas de item com preço e as
 * condições. Só PDF com texto (gerado pelo sistema do fornecedor); PDF escaneado (imagem) não tem o que ler.
 *
 * Como lê: o texto vem em pedaços com a posição na página; os pedaços da mesma altura formam uma linha. Linha de item
 * é a que tem preço unitário e total (os dois últimos valores em R$) e uma quantidade com quantidade × unitário = total.
 * Antes dos preços: o código do fornecedor (número de peça), a unidade e a descrição. Palavras que se repetem na mesma
 * coluna em quase todas as linhas (prazo "IMEDIATO", depósito...) não entram na descrição.
 */

const UNIDADES = new Set(['UN', 'UND', 'UNID', 'UNIDADE', 'PC', 'PÇ', 'PCS', 'PEC', 'PECA', 'PEÇA', 'PCA', 'CX', 'KG', 'G', 'L', 'LT', 'LTS', 'M', 'MT', 'M2', 'M3', 'JG', 'JOGO',
  'KIT', 'PAR', 'GL', 'SC', 'TB', 'FD', 'RL', 'CJ', 'CT', 'BD', 'FR', 'TON', 'T', 'ML']);
const DINHEIRO = /^(R\$)?\d{1,3}(\.\d{3})*,\d{2,4}$|^(R\$)?\d+,\d{2,4}$/;
const NUMERO = /^\d{1,6}([.,]\d{1,4})?$/;

const numBr = (t) => Number(String(t).replace(/^R\$/, '').replace(/\./g, '').replace(',', '.'));
const quase = (a, b) => Math.abs(a - b) <= Math.max(0.02, Math.abs(b) * 0.01);

/** Texto do PDF em linhas: [[{ x, s }]] de cima para baixo, cada linha da esquerda para a direita. */
async function linhasDoPdf(buf) {
  const { getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const todas = [];
  for (let p = 1; p <= pdf.numPages; p += 1) {
    // eslint-disable-next-line no-await-in-loop
    const tc = await (await pdf.getPage(p)).getTextContent();
    const porY = [];
    for (const it of tc.items) {
      const s = String(it.str || '').trim();
      if (!s) continue;
      const y = it.transform[5]; const x = it.transform[4];
      let l = porY.find((z) => Math.abs(z.y - y) <= 2.5);
      if (!l) { l = { y, itens: [] }; porY.push(l); }
      // um pedaço com espaços ("SUPORTE DE ACO") vira várias palavras, na mesma posição aproximada; cada palavra
      // guarda o pedaço inteiro (c, x0..x1): o título de coluna "Preço Final" e o valor alinhado à direita
      const c = { s, x0: x, x1: x + (Number(it.width) || s.length * 4.5) };
      s.split(/\s+/).forEach((w, k) => l.itens.push({ x: x + k * 0.01, s: w, c }));
    }
    porY.sort((a, b) => b.y - a.y).forEach((l) => todas.push(l.itens.sort((a, b) => a.x - b.x)));
  }
  return todas;
}

/** Linha de item? → { seq, codigo, descricao, quantidade, unidade, preco_unitario, total, colunas } ou null. */
function itemDaLinha(l) {
  const ws = l.map((t) => t.s);
  const din = ws.map((w, k) => (DINHEIRO.test(w) ? k : -1)).filter((k) => k >= 0);
  if (din.length < 2) return null;
  const kTot = din[din.length - 1]; const kUni = din[din.length - 2];
  const total = numBr(ws[kTot]); const unit = numBr(ws[kUni]);
  if (!(unit > 0) || !(total > 0)) return null;
  // quantidade: o número antes do unitário com quantidade × unitário = total (ou 1, se unitário = total)
  let kQtd = -1; let qtd = null;
  for (let k = kUni - 1; k >= 0; k -= 1) {
    if (!NUMERO.test(ws[k]) && !DINHEIRO.test(ws[k])) continue;
    const q = numBr(ws[k]);
    if (q > 0 && quase(q * unit, total)) { kQtd = k; qtd = q; break; }
  }
  if (qtd == null) {
    if (quase(unit, total)) qtd = 1;
    else { const q = total / unit; if (Math.abs(q - Math.round(q)) < 0.02) qtd = Math.round(q); else return null; }
  }
  let k0 = 0; let seq = null;
  // número do item na cotação (1, 2... ou 000010, 000020) no começo da linha
  // (seguido de outro número de peça: "000010 84465874 ..."; ou curto: "1 PARAFUSO ...")
  const peca = (w) => /\d/.test(w || '') && /^[A-Z0-9][A-Z0-9.\-/]{3,}$/i.test(w || '');
  if (kQtd !== 0 && /^\d{1,6}$/.test(ws[0]) && (peca(ws[1]) && 1 !== kQtd || /^\d{1,3}$/.test(ws[0]))) { seq = ws[0]; k0 = 1; }
  let codigo = null; let unidade = null;
  const resto = [];
  for (let k = k0; k < kUni; k += 1) {
    if (k === kQtd) continue;
    const w = ws[k];
    const W = w.toUpperCase().replace(/\.$/, '');
    if (!unidade && UNIDADES.has(W)) { unidade = W; continue; }
    // código do fornecedor: o primeiro "número de peça" (com dígitos, 4+ caracteres) antes da descrição
    if (!codigo && !resto.length && /\d/.test(w) && /^[A-Z0-9][A-Z0-9.\-/]{3,}$/i.test(w)) { codigo = w; continue; }
    if (DINHEIRO.test(w)) continue;
    resto.push({ x: l[k].x, s: w });
  }
  return { seq, codigo, quantidade: qtd, unidade, preco_unitario: unit, total, resto, xDesc: resto.length ? resto[0].x : null };
}

// --- leitura pelos títulos das colunas (cabeçalho da tabela de itens)
const VALOR = /^(R\$)?-?\d{1,3}(\.\d{3})*(,\d{1,6})?$|^(R\$)?-?\d+(,\d{1,6})?$/; // número em formato brasileiro (até 6 casas)
const semAcento = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/**
 * O que é a coluna pelo título: qtd, unit (preço unitário; final/líquido vence o de tabela), total (total/líquido;
 * "valor" sozinho é o bruto), codigo, desc (descrição), un, seq, desconto, ou outra (imposto, NCM, marca...: ignorada).
 */
function tipoColuna(titulo) {
  const t = semAcento(titulo).replace(/\s+/g, ' ').trim();
  if (/\b(ncm|cfop|icms|ipi|st|aliq|aliqt|disp|marca|deposito|prazo|entrega|remessa|peso|tp\.?frete)\b/.test(t) && !/total|unit|qt|quant/.test(t)) return 'outra';
  if (/^(vl\.?|valor|preco)?\s*st\b|\bst$/.test(t) && !/total/.test(t)) return 'outra';
  if (/^(qt|qtd|qtde|quant|quantidade)\b|^qt\.|quant\.?$/.test(t)) return 'qtd';
  if (/desc(\.|onto|t)|\bdesc\b/.test(t) && !/descri/.test(t)) return 'desconto';
  // unitário líquido/final (com desconto) vale mais que o de tabela; "Vlr.Unit Liquido" é unitário, não total
  if (/unit/.test(t) && /liquido|final|c\/ ?desc/.test(t)) return 'unit_liq';
  if (/preco final/.test(t)) return 'unit_liq';
  if (/total|montante|liquido/.test(t)) return /bruto/.test(t) ? 'bruto' : 'total';
  if (/unit|preco final|final|^preco$|^vl\.? ?unit|^v\.unit/.test(t)) return /cad|tabela|lista|bruto/.test(t) ? 'tabela' : 'unit';
  if (/preco (cad|bruto|tabela|lista)/.test(t)) return 'tabela';
  if (/^valor$|^vl\.?$/.test(t)) return 'bruto';
  if (/descri|denomina|produto|mercadoria/.test(t)) return 'desc';
  if (/^(cod|codigo|cód|ref|referencia|material|part|peca)\b|^cod\.?|codfab/.test(t)) return 'codigo';
  if (/^(un|und|unid|unidade|um)\.?$/.test(t)) return 'un';
  if (/^(item|seq|seq\.|it)$/.test(t)) return 'seq';
  return 'outra';
}
/** Pedaços (títulos/valores) de uma linha: [{ s, x0, x1 }], sem repetir. */
const pedacos = (l) => { const vistos = new Set(); const out = []; for (const w of l) if (!vistos.has(w.c)) { vistos.add(w.c); out.push(w.c); } return out; };

/** Linha de títulos da tabela de itens? → [{ tipo, titulo, x0, x1 }] ou null. Precisa de quantidade e de preço ou total. */
/**
 * Títulos grudados num pedaço só ("Vl.Unitário Vl.Desconto", "Quantidade Unitario"): separa onde a parte da direita é
 * uma coluna de número de outro tipo e a da esquerda já é um título inteiro (não "Valor"/"Preço" sozinho, nem a direita
 * só um complemento como "Liquido" ou "Total"); x proporcional ao texto.
 */
const NUMERICAS = new Set(['qtd', 'unit', 'unit_liq', 'total', 'desconto', 'tabela', 'bruto']);
function separarTitulo(p) {
  const ws = p.s.split(/\s+/);
  for (let k = 1; k < ws.length; k += 1) {
    const esq = ws.slice(0, k).join(' '); const dir = ws.slice(k).join(' ');
    const te = tipoColuna(esq); const td = tipoColuna(dir);
    if (te === 'outra' || !NUMERICAS.has(td) || te === td) continue;
    if (/^(vl|vlr|valor|pre[cç]o|v)\.?$/i.test(esq) || /^(liquido|l[ií]quido|bruto|final|total|tabela|lista|cad\.?)$/i.test(dir)) continue;
    const larg = (p.x1 - p.x0) / Math.max(1, p.s.length);
    const i = p.s.indexOf(ws[k], esq.length);
    return [{ s: esq, x0: p.x0, x1: p.x0 + esq.length * larg }, ...separarTitulo({ s: p.s.slice(i), x0: p.x0 + i * larg, x1: p.x1 })];
  }
  return [p];
}
const separarTitulos = (ps) => ps.flatMap(separarTitulo);
function cabecalho(l) {
  const ps = separarTitulos(pedacos(l));
  if (ps.length < 3 || ps.some((p) => /\d,\d{2}/.test(p.s))) return null;
  const cols = ps.map((p) => ({ tipo: tipoColuna(p.s), titulo: p.s, x0: p.x0, x1: p.x1 }));
  const tem = (t) => cols.some((c) => c.tipo === t);
  if (!tem('qtd') || !(tem('unit') || tem('unit_liq') || tem('total'))) return null;
  if (cols.filter((c) => c.tipo !== 'outra').length < 3) return null;
  // "Item" é a descrição quando não há outra coluna de descrição (Código | Item | Quantidade...)
  if (!tem('desc')) { const it = cols.find((c) => c.tipo === 'seq' && /item/i.test(c.titulo)); if (it) it.tipo = 'desc'; }
  return cols;
}
/** A coluna de um pedaço: a que mais se sobrepõe na horizontal (valores alinhados à direita ou à esquerda do título). */
function colunaDe(cols, p) {
  let melhor = null; let mSob = 0;
  // texto (não número) que encosta na coluna da descrição é descrição (começa um pouco antes do título)
  if (/[A-Za-zÀ-ú]{2}/.test(p.s) && !VALOR.test(p.s.replace(/^R\$\s*/, '')) && !UNIDADES.has(p.s.toUpperCase().replace(/\.$/, ''))) {
    const d = cols.find((c) => c.tipo === 'desc' && Math.min(p.x1, c.x1 + 4) - Math.max(p.x0, c.x0 - 4) > 0);
    if (d) return d;
    // no vão entre a coluna anterior e o título da descrição (descrição alinhada mais à esquerda que o título)
    const desc = cols.find((c) => c.tipo === 'desc');
    if (desc) {
      const antes = cols.filter((c) => c.x1 <= desc.x0).reduce((a, c) => (!a || c.x1 > a.x1 ? c : a), null);
      if (p.x0 >= (antes ? antes.x1 - 2 : -Infinity) && p.x0 < desc.x1) return desc;
    }
  }
  for (const c of cols) {
    const sob = Math.min(p.x1, c.x1 + 4) - Math.max(p.x0, c.x0 - 4);
    if (sob > mSob) { mSob = sob; melhor = c; }
  }
  if (melhor) return melhor;
  // sem sobreposição: o título mais perto pelo centro
  const cp = (p.x0 + p.x1) / 2;
  return cols.reduce((a, c) => (Math.abs((c.x0 + c.x1) / 2 - cp) < Math.abs((a.x0 + a.x1) / 2 - cp) ? c : a), cols[0]);
}

/**
 * Itens pela tabela com cabeçalho: cada valor sai da coluna do título (quantidade, unitário, total), não da posição
 * na linha; colunas de imposto, desconto, preço de tabela e bruto não viram preço. Preço do item: o unitário final;
 * se quantidade × unitário não bate com o total (desconto ou imposto no item), o total ÷ a quantidade.
 * → { itens, achou } (achou = havia cabeçalho).
 */
function itensPorCabecalho(linhas) {
  const brutos = [];
  let cols = null; let achou = false;
  linhas.forEach((l, i) => {
    const cab = cabecalho(l);
    if (cab) { cols = cab; achou = true; return; }
    if (!cols) return;
    const ps = pedacos(l);
    const por = {};
    for (const p of ps) { const c = colunaDe(cols, p); (por[c.tipo] = por[c.tipo] || []).push({ ...p, col: c }); }
    // "R$ 4,00" (moeda grudada) e "R$" sozinho: só o número conta
    const num = (tipo) => {
      const v = (por[tipo] || []).map((p) => p.s.replace(/^R\$\s*/, '')).find((x) => VALOR.test(x) && /\d/.test(x));
      return v == null ? null : numBr(v);
    };
    const qtd = num('qtd'); const unit = num('unit_liq') || num('unit'); const total = num('total');
    if (!(qtd > 0) || !(unit > 0 || total > 0)) return;
    let preco = unit > 0 ? unit : total / qtd;
    let ajuste = null; let desconto = null;
    // coluna de desconto do item: o preço fica o unitário (sem o desconto) e o desconto vai para o campo Desconto
    const desc = num('desconto');
    const semLiq = !num('unit_liq');
    if (semLiq && desc > 0 && unit > 0 && total > 0 && quase(unit * qtd - desc, total)) desconto = desc; // desconto da linha
    else if (semLiq && desc > 0 && unit > 0 && total > 0 && quase((unit - desc) * qtd, total)) desconto = Math.round(desc * qtd * 100) / 100; // por unidade
    else if (unit > 0 && total > 0 && !quase(unit * qtd, total)) { preco = total / qtd; ajuste = 'total ÷ quantidade (desconto ou imposto no item)'; }
    const texto = (tipo) => (por[tipo] || []).map((p) => p.s).join(' ').trim();
    const codigo = (por.codigo || [])[0]?.s.split(/\s+/)[0] || null;
    // unidade: a coluna dela; sem coluna, uma palavra de unidade solta na linha (fora da descrição)
    const un = texto('un').toUpperCase().replace(/\.$/, '')
      || ps.filter((p) => !(por.desc || []).some((d) => d.s === p.s)).map((p) => p.s.toUpperCase().replace(/\.$/, '')).find((w) => UNIDADES.has(w)) || null;
    const descr = (por.desc || []).flatMap((p) => p.s.split(/\s+/).map((w) => ({ x: p.x0, s: w })));
    brutos.push({ i, codigo, quantidade: qtd, unidade: un && UNIDADES.has(un) ? un : un || null, preco_unitario: Math.round(preco * 1e6) / 1e6,
      total: desconto ? Math.round(preco * qtd * 100) / 100 : total > 0 ? total : Math.round(preco * qtd * 100) / 100, desconto,
      resto: descr, xDesc: (por.desc || [])[0]?.x0 ?? null, ajuste });
  });
  return { brutos, achou };
}

/** Rótulo que pode vir partido em pedaços ("Forma ¦ de ¦ Pagamento:"): os espaços do padrão também aceitam o " ¦ ". */
const rotuloPartido = (re) => new RegExp(re.source.replace(/\\s\*/g, '[\\s¦]*').replace(/\\s\+/g, '[\\s¦]+'), re.flags);
/** Texto de cada linha com a separação dos pedaços (" ¦ "): o rótulo e o valor de um campo, sem misturar com o vizinho. */
const textoComPedacos = (l) => pedacos(l).map((p) => p.s).join(' ¦ ');
/** Valor em R$ depois de um rótulo (na mesma linha): o primeiro número com centavos depois dele. */
function valorDoRotulo(linhas, re) {
  const r = rotuloPartido(re);
  for (const l of linhas) {
    const t = textoComPedacos(l);
    const m = r.exec(t);
    if (!m) continue;
    const depois = t.slice(m.index + m[0].length);
    const v = depois.match(/-?\d{1,3}(?:\.\d{3})*,\d{2}\b|-?\d+,\d{2}\b/);
    if (v) return numBr(v[0]);
  }
  return null;
}
/** Texto depois de um rótulo até o próximo rótulo da linha ("Forma Pagto.:") ou o fim. */
function textoDoRotulo(linhas, re) {
  const r = rotuloPartido(re);
  for (const l of linhas) {
    const t = textoComPedacos(l);
    const m = r.exec(t);
    if (!m) continue;
    const partes = t.slice(m.index + m[0].length).split(' ¦ ');
    const out = [];
    for (const [k, p] of partes.entries()) {
      if (k > 0 && /^[^\d]{2,}[.:]+\s*$|^[A-Za-zÀ-ú .()/]+\.*:/.test(p)) break; // outro rótulo
      out.push(p);
    }
    const v = out.join(' ').replace(/^[\s.:=¦-]+/, '').replace(/\s+/g, ' ').trim();
    if (v && /[A-Za-z]|\d{2}/.test(v) && !/^[0\s/]+$/.test(v)) return v.slice(0, 200);
  }
  return null;
}
const dataIso = (d, m, a) => `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** Data depois de um rótulo: dd/mm/aaaa (ou dd.mm.aaaa) ou "17 de dezembro de 2026". */
function dataDoRotulo(linhas, re, { ultima = false } = {}) {
  const r = rotuloPartido(re);
  for (const l of linhas) {
    const t = semAcento(textoComPedacos(l));
    const m = r.exec(t);
    if (!m) continue;
    const depois = t.slice(m.index + m[0].length);
    const ds = [...depois.matchAll(/(\d{2})[./](\d{2})[./](\d{4})/g)];
    const d = ultima ? ds[ds.length - 1] : ds[0];
    if (d) return dataIso(d[1], d[2], d[3]);
    const e = depois.match(/(\d{1,2}) de ([a-z]+) de (\d{4})/);
    if (e && MESES.includes(e[2])) return dataIso(e[1], MESES.indexOf(e[2]) + 1, e[3]);
  }
  return null;
}
const diasEntre = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
const somarDias = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/**
 * Condições pelos rótulos (o valor que vem depois do título do campo, não qualquer número solto): pagamento,
 * validade (data ou "N dias" da emissão), prazo de entrega (dias ou data − emissão), frete (tipo e valor), desconto
 * do orçamento e o total geral.
 */
function condicoesPorRotulo(linhas, itens) {
  // emissão: pelo rótulo; sem ele, a primeira data do cabeçalho do documento
  let emissao = dataDoRotulo(linhas, /(dt\.?\s*)?emissao|data\s*(do\s*)?(orcamento|documento)|^data\s*:|¦ data\s*:/);
  if (!emissao) {
    for (const l of linhas.slice(0, 15)) { const d = textoComPedacos(l).match(/\b(\d{2})[./](\d{2})[./](\d{4})\b/); if (d) { emissao = dataIso(d[1], d[2], d[3]); break; } }
  }
  const pag = textoDoRotulo(linhas, /cond[^\s¦]*\.?\s*(de\s*)?(pagto|pgto|pagamento)[.\s]*:?/i)
    || textoDoRotulo(linhas, /prazo\s*de\s*pagamento\s*:?/i) || textoDoRotulo(linhas, /forma\s*(de\s*)?(pagto|pagamento)[.\s]*:?/i);
  // validade: data, "N dias" ou o vencimento do orçamento
  let validade = dataDoRotulo(linhas, /validade|venc\.?\s*(do\s*)?or[cç]amento/, { ultima: true });
  if (!validade && emissao) {
    for (const l of linhas) {
      const m = /validade[^¦]*?(\d{1,3})\s*dias?/.exec(semAcento(textoComPedacos(l)).replace(/ ¦ /g, ' '));
      if (m) { validade = somarDias(emissao, Number(m[1])); break; }
    }
  }
  let prazo = null;
  for (const l of linhas) {
    const m = /(prazo|previs[aã]o)\s*(de\s*)?entrega[^0-9]*?(\d{1,3})\s*(dias|d\b)/.exec(semAcento(textoComPedacos(l)).replace(/ ¦ /g, ' '));
    if (m) { prazo = Number(m[3]); break; }
  }
  if (prazo == null && emissao) {
    const d = dataDoRotulo(linhas, /(prazo|previsao)\s*(de\s*)?entrega/);
    if (d && diasEntre(emissao, d) >= 0) prazo = diasEntre(emissao, d);
  }
  const valorFrete = valorDoRotulo(linhas, /(valor|vl\.?|vlr\.?)?\s*(do\s*)?frete(\s*\(tipo\/valor\))?(\s*da\s*nf)?\s*:?/i);
  // total geral: os rótulos mais certos primeiro ("Valor total dos produtos" não é o total do orçamento)
  const totalGeral = valorDoRotulo(linhas, /(total\s*do\s*or[cç]amento|total\s*geral)\s*(-\s*R\$)?\s*:?/i)
    || valorDoRotulo(linhas, /(valor\s*total(?!\s*dos?\s*(produtos|itens))|valor\s*l[ií]quido)\s*(-\s*R\$)?\s*:?/i);
  const descRotulo = valorDoRotulo(linhas, /(^|¦ |\s)(vl\.?\s*)?desc(onto|\.)\s*:?/i);
  // desconto: o da coluna de desconto dos itens (o preço do item fica sem ele) + o do orçamento que não está nos itens
  // (o total dos itens, já com o desconto deles, menos o total geral, + frete)
  const descItens = Math.round(itens.reduce((t, i) => t + (Number(i.desconto) || 0), 0) * 100) / 100;
  const somaItens = itens.reduce((t, i) => t + (Number(i.total) || 0), 0) - descItens;
  let valorDesconto = descItens > 0 ? descItens : null;
  if (descRotulo > 0 && totalGeral > 0) {
    const fora = somaItens + (valorFrete || 0) - totalGeral;
    if (fora > 0.01 && quase(fora, descRotulo)) valorDesconto = Math.round((descItens + fora) * 100) / 100;
  }
  return { condicao_pagamento: pag, validade, prazo_entrega_dias: prazo, valor_frete: valorFrete > 0 ? valorFrete : null, valor_desconto: valorDesconto,
    total_geral: totalGeral || null };
}

/**
 * Lê as linhas do PDF (já em palavras com posição). → { itens: [{ codigo, descricao, quantidade, unidade,
 * preco_unitario, total }], condicoes: { condicao_pagamento, validade, frete, prazo_entrega_dias, moeda } }.
 */
function interpretarLinhasPdf(linhas) {
  // primeiro pelos títulos das colunas; sem cabeçalho reconhecido (ou sem item nele), pelo jeito antigo: os dois
  // últimos valores da linha são o unitário e o total
  const porCab = itensPorCabecalho(linhas);
  let brutos = porCab.brutos;
  const peloCabecalho = brutos.length > 0;
  if (!peloCabecalho) {
    brutos = [];
    linhas.forEach((l, i) => { const it = itemDaLinha(l); if (it) brutos.push({ ...it, i }); });
  }
  // palavra na mesma coluna em metade ou mais das linhas de item (com 3+ itens): é coluna (prazo, depósito), não descrição
  const fixas = new Set();
  if (brutos.length >= 3) {
    const cont = new Map();
    for (const b of brutos) for (const t of b.resto) { const k = `${Math.round(t.x / 6)}|${t.s}`; cont.set(k, (cont.get(k) || 0) + 1); }
    for (const [k, n] of cont) if (n >= Math.max(3, brutos.length / 2)) fixas.add(k);
  }
  const itens = brutos.map((b, n) => {
    let palavras = b.resto.filter((t) => !fixas.has(`${Math.round(t.x / 6)}|${t.s}`)).map((t) => t.s);
    // continuação da descrição na linha de baixo (sem preço), antes do próximo item
    const prox = brutos[n + 1] ? brutos[n + 1].i : b.i + 2;
    for (let j = b.i + 1; j < Math.min(prox, b.i + 3); j += 1) {
      const l = linhas[j];
      if (!l || !l.length || b.xDesc == null) break;
      if (Math.abs(l[0].x - b.xDesc) > 8 || l.some((t) => DINHEIRO.test(t.s)) || /^_+$/.test(l[0].s)) break;
      palavras = palavras.concat(l.map((t) => t.s));
    }
    return { codigo: b.codigo, descricao: palavras.join(' ').trim(), quantidade: b.quantidade, unidade: b.unidade, preco_unitario: b.preco_unitario, total: b.total,
      ...(b.desconto ? { desconto: b.desconto } : {}), ...(b.ajuste ? { ajuste: b.ajuste } : {}) };
  }).filter((x) => (x.descricao || x.codigo) && !(!x.codigo && /^(valor\s+)?(sub)?total\b|^total\s+(dos|de|geral)/i.test(x.descricao)));
  const texto = linhas.map((l) => l.map((t) => t.s).join(' '));
  const achar = (re) => { for (const t of texto) { const m = re.exec(t); if (m) return m; } return null; };
  const pag = achar(/cond(?:i[çc][õo]es|\.)?\s*(?:de\s*)?(?:pagamento|pgto|pagto)\.?\s*:?\s*(.+)/i);
  const val = achar(/validade.*?(\d{2})[./](\d{2})[./](\d{4})(?!.*\d{2}[./]\d{2}[./]\d{4})/i) || achar(/v[áa]lid[ao].*?(\d{2})[./](\d{2})[./](\d{4})(?!.*\d{2}[./]\d{2}[./]\d{4})/i);
  const frete = achar(/frete\s*:?\s*\b(CIF|FOB)\b/i) || achar(/\b(CIF|FOB)\b/);
  const prazo = achar(/prazo\s*(?:de\s*)?entrega\s*:?\s*(\d{1,3})\s*(?:dias|d\b)/i);
  const usd = achar(/\b(USD|US\$|D[óo]lar)\b/i) && !achar(/\b(BRL|R\$)\b/);
  // os rótulos valem mais que a busca solta (o antigo fica para o que eles não acharem)
  const rot = condicoesPorRotulo(linhas, itens);
  return {
    itens,
    pelo_cabecalho: peloCabecalho,
    condicoes: {
      condicao_pagamento: rot.condicao_pagamento || (pag ? pag[1].replace(/^[\s.:]+/, '').trim().slice(0, 200) : null),
      validade: rot.validade || (val ? `${val[3]}-${val[2]}-${val[1]}` : null),
      frete: frete ? frete[1].toUpperCase() : null,
      prazo_entrega_dias: rot.prazo_entrega_dias ?? (prazo ? Number(prazo[1]) : null),
      moeda: usd ? 'US$' : 'R$',
      valor_frete: rot.valor_frete,
      valor_desconto: rot.valor_desconto,
    },
    total_geral: rot.total_geral,
  };
}

/** Lê a cotação em PDF do fornecedor. → { itens, condicoes, com_texto } */
async function lerCotacaoPdf(buf) {
  const linhas = await linhasDoPdf(buf);
  const r = interpretarLinhasPdf(linhas);
  return { ...r, com_texto: linhas.length > 0 };
}

module.exports = { lerCotacaoPdf, interpretarLinhasPdf, linhasDoPdf };
