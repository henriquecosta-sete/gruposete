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
      // um pedaço com espaços ("SUPORTE DE ACO") vira várias palavras, na mesma posição aproximada
      s.split(/\s+/).forEach((w, k) => l.itens.push({ x: x + k * 0.01, s: w }));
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

/**
 * Lê as linhas do PDF (já em palavras com posição). → { itens: [{ codigo, descricao, quantidade, unidade,
 * preco_unitario, total }], condicoes: { condicao_pagamento, validade, frete, prazo_entrega_dias, moeda } }.
 */
function interpretarLinhasPdf(linhas) {
  const brutos = [];
  linhas.forEach((l, i) => { const it = itemDaLinha(l); if (it) brutos.push({ ...it, i }); });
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
    return { codigo: b.codigo, descricao: palavras.join(' ').trim(), quantidade: b.quantidade, unidade: b.unidade, preco_unitario: b.preco_unitario, total: b.total };
  }).filter((x) => x.descricao || x.codigo);
  const texto = linhas.map((l) => l.map((t) => t.s).join(' '));
  const achar = (re) => { for (const t of texto) { const m = re.exec(t); if (m) return m; } return null; };
  const pag = achar(/cond(?:i[çc][õo]es|\.)?\s*(?:de\s*)?(?:pagamento|pgto|pagto)\.?\s*:?\s*(.+)/i);
  const val = achar(/validade.*?(\d{2})[./](\d{2})[./](\d{4})(?!.*\d{2}[./]\d{2}[./]\d{4})/i) || achar(/v[áa]lid[ao].*?(\d{2})[./](\d{2})[./](\d{4})(?!.*\d{2}[./]\d{2}[./]\d{4})/i);
  const frete = achar(/frete\s*:?\s*\b(CIF|FOB)\b/i) || achar(/\b(CIF|FOB)\b/);
  const prazo = achar(/prazo\s*(?:de\s*)?entrega\s*:?\s*(\d{1,3})\s*(?:dias|d\b)/i);
  const usd = achar(/\b(USD|US\$|D[óo]lar)\b/i) && !achar(/\b(BRL|R\$)\b/);
  return {
    itens,
    condicoes: {
      condicao_pagamento: pag ? pag[1].trim().slice(0, 200) : null,
      validade: val ? `${val[3]}-${val[2]}-${val[1]}` : null,
      frete: frete ? frete[1].toUpperCase() : null,
      prazo_entrega_dias: prazo ? Number(prazo[1]) : null,
      moeda: usd ? 'US$' : 'R$',
    },
  };
}

/** Lê a cotação em PDF do fornecedor. → { itens, condicoes, com_texto } */
async function lerCotacaoPdf(buf) {
  const linhas = await linhasDoPdf(buf);
  const r = interpretarLinhasPdf(linhas);
  return { ...r, com_texto: linhas.length > 0 };
}

module.exports = { lerCotacaoPdf, interpretarLinhasPdf, linhasDoPdf };
