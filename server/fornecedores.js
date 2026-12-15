'use strict';
/**
 * Agrupa os fornecedores das notas que são o mesmo: mesma raiz de CNPJ (matriz e filiais), mesmo CPF, ou o mesmo nome
 * depois de normalizado: maiúsculas, sem acentos e pontuação, sem a forma jurídica (Ltda, ME, EPP, EIRELI, S/A...) e
 * sem o CNPJ que os MEIs trazem no nome ("51.185.543 Fulano de Tal" = "Fulano de Tal").
 */

const FORMA_JURIDICA = new Set(['LTDA', 'LTD', 'ME', 'EPP', 'EIRELI', 'SA', 'MEI', 'SLU', 'SS', 'CIA', 'EI']);

/** Nome comparável: "51.185.543 Michelle K. Soares - ME" → "MICHELLE K SOARES". */
function chaveNome(nome) {
  let t = String(nome || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
  t = t.replace(/^\d{2}\.?\d{3}\.?\d{3}(\/?\d{4}-?\d{2})?\s+/, ''); // CNPJ (ou a raiz) no começo do nome do MEI
  t = t.replace(/\s+\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/, '').replace(/\s+\d{11,14}$/, ''); // CPF/CNPJ no fim
  t = t.replace(/\bS\s*[./]\s*A\b\.?/g, ' SA ').replace(/&/g, ' E ').replace(/[^A-Z0-9 ]+/g, ' ');
  const palavras = t.split(/\s+/).filter(Boolean);
  while (palavras.length > 1 && FORMA_JURIDICA.has(palavras[palavras.length - 1])) palavras.pop();
  return palavras.join(' ');
}

/** CNPJ → raiz (8 dígitos, matriz e filiais); CPF → ele todo; outro → null. */
function raizDoc(doc) {
  const d = String(doc || '').replace(/\D/g, '');
  if (d.length === 14 && !/^0+$/.test(d)) return `cnpj:${d.slice(0, 8)}`;
  if (d.length === 11 && !/^0+$/.test(d)) return `cpf:${d}`;
  return null;
}

const formatarDoc = (doc) => {
  const d = String(doc || '').replace(/\D/g, '');
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  return doc || null;
};

/**
 * linhas: [{ fornecedor, fornecedor_doc, notas }] (uma por nome + documento).
 * → { grupos: [{ id, nome, nomes, docs, notas }], deNome: Map(nome → id) }, os grupos em ordem alfabética.
 */
function agruparFornecedores(linhas) {
  const pai = new Map();
  const achar = (x) => {
    while (pai.get(x) !== x) { pai.set(x, pai.get(pai.get(x))); x = pai.get(x); }
    return x;
  };
  const unir = (a, b) => {
    for (const x of [a, b]) if (!pai.has(x)) pai.set(x, x);
    const ra = achar(a); const rb = achar(b);
    if (ra !== rb) pai.set(rb, ra);
  };
  const itens = linhas.map((l) => ({ nome: String(l.fornecedor || '').trim(), doc: l.fornecedor_doc || null, notas: Number(l.notas) || 0 }))
    .filter((l) => l.nome);
  for (const l of itens) {
    const n = `n:${chaveNome(l.nome) || l.nome.toUpperCase()}`;
    unir(n, n);
    const r = raizDoc(l.doc);
    if (r) unir(n, r);
  }
  const grupos = new Map();
  for (const l of itens) {
    const raiz = achar(`n:${chaveNome(l.nome) || l.nome.toUpperCase()}`);
    if (!grupos.has(raiz)) grupos.set(raiz, { nomes: new Map(), docs: new Set(), raizes: new Set(), notas: 0 });
    const g = grupos.get(raiz);
    g.nomes.set(l.nome, (g.nomes.get(l.nome) || 0) + l.notas);
    if (l.doc) g.docs.add(formatarDoc(l.doc));
    const r = raizDoc(l.doc);
    if (r) g.raizes.add(r);
    g.notas += l.notas;
  }
  const deNome = new Map();
  const lista = [...grupos.values()].map((g) => {
    // nome do grupo: o principal, não o de uma filial. Na ordem: sem marca de filial ("(F)", "F06", número no fim) e sem
    // o CNPJ do MEI na frente; o que é o começo dos outros nomes ("SOTREQ S/A" de "Sotreq S/A Sotreq Lem"); o mais usado;
    // escrito em maiúsculas e minúsculas.
    const chaves = [...g.nomes.keys()].map(chaveNome);
    const pontos = ([nome, notas]) => {
      const k = chaveNome(nome);
      return [
        /\(F\)|\bF\d+$|\s\d{1,3}$|FILIAL/i.test(nome) || /^\d/.test(nome) ? 1 : 0,
        -chaves.filter((c) => c !== k && c.startsWith(`${k} `)).length,
        -notas,
        nome === nome.toUpperCase() ? 1 : 0,
      ];
    };
    const comparar = (a, b) => { const pa = pontos(a); const pb = pontos(b); for (let i = 0; i < pa.length; i += 1) if (pa[i] !== pb[i]) return pa[i] - pb[i]; return a[0].localeCompare(b[0], 'pt-BR'); };
    const nomes = [...g.nomes].sort(comparar);
    // id estável: a raiz do documento (a menor), senão o nome normalizado
    const raizes = [...g.raizes].sort();
    const id = (raizes[0] || `n:${chaveNome(nomes[0][0])}`).replace(/[^a-z0-9:]+/gi, '-').toLowerCase();
    for (const [nome] of nomes) deNome.set(nome, id);
    // sem a marca de filial e os espaços repetidos ("Mata Campos & Cia Ltda F06" → "Mata Campos & Cia Ltda")
    const nome = nomes[0][0].replace(/\s*\(F\)\s*$|\s+F\d+$|\s+\d{1,3}$/i, '').replace(/\s{2,}/g, ' ').trim() || nomes[0][0];
    return { id, nome, nomes: nomes.map(([n]) => n), docs: [...g.docs].sort(), notas: g.notas };
  }).sort((a, b) => chaveNome(a.nome).localeCompare(chaveNome(b.nome), 'pt-BR'));
  return { grupos: lista, deNome };
}

module.exports = { agruparFornecedores, chaveNome, raizDoc };
