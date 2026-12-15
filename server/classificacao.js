'use strict';
/**
 * Classificação dos itens das notas de compra (tela Compras) na estrutura da planilha (tipo > grupo > produto), na ordem:
 *
 * 1. De/para feito à mão na tela (descrição → tipo e grupo): decisão explícita, passa na frente.
 * 2. SSCrop: a despesa lançada a partir da própria nota (/debt_credits com nfe_received_id/nfse_received_id): categoria >
 *    subcategoria do tipo de cada item lançado, e a observação do lançamento, encaixada no grupo da planilha
 *    (server/categorias.js). Lançamento com um tipo só vale para todos os itens da nota; com vários, cada item da nota
 *    vai para o item lançado de mesmo valor (senão, o de maior valor). Tipos inativos na SSCrop não se usam.
 * 3. Histórico: a mesma descrição já agrupada antes (pela SSCrop em outra nota) — o agrupamento mais usado.
 * 4. Receituário (Agrofit) para os químicos: a classe do produto registrado (inseticida, fungicida...), validada com a
 *    planilha (NCM e descrição): confere ou diverge.
 * 5. NCM: o que ele é pela nomenclatura oficial (server/ncm.js), confirmado pela planilha (grupo mais comum entre os
 *    itens com o mesmo NCM, pesando o tamanho da amostra).
 * 6. Planilha pela descrição (item do cadastro mais parecido) e palavras-chave (serviços, sementes, máquinas...).
 * 7. SSCrop sem lugar na planilha (ex.: "Despesas não operacionais"): "Outros (SSCrop)" > categoria da SSCrop.
 *
 * `classificacao.tipo` = tipo (categoria) e `classificacao.grupo` = grupo (subcategoria), já na escrita da tela.
 */

const catalogo = require('./catalogo');
const categorias = require('./categorias');
const receituario = require('./receituario');
const tabelaNcm = require('./ncm');

const num = (v) => (v == null || v === '' ? 0 : Number(v) || 0);

/** Categoria e subcategoria de um tipo de despesa da SSCrop (categoria = o pai; tipo sem pai = ele mesmo). */
function nomesDoTipo(tipos, id) {
  const t = tipos.get(Number(id));
  if (!t || !t.nome) return null;
  const pai = t.categoria_id != null ? tipos.get(t.categoria_id) : null;
  // Inativo na SSCrop (desativado ou com "INATIVO" no nome, ele ou a categoria): não se usa.
  if (t.ativo === false || categorias.inativo(t.nome) || (pai && (pai.ativo === false || categorias.inativo(pai.nome)))) return null;
  const sub = String(t.nome).trim();
  return { categoria: pai && pai.nome ? String(pai.nome).trim() : sub, subcategoria: sub };
}

/**
 * SSCrop de cada linha de uma nota: Map(linha → { categoria, subcategoria, observacao, despesa_id }).
 * Um tipo só no lançamento → todas as linhas; vários → pelo valor do item (tolerância de R$ 0,05), senão o maior.
 */
function sscropDasLinhas(linhasDaNota, despesasDaNota, tipos) {
  const lancados = [];
  for (const d of despesasDaNota) {
    for (const it of d.itens || []) {
      const n = nomesDoTipo(tipos, it.tipo_id);
      if (n) lancados.push({ ...n, valor: num(it.valor), despesa_id: d.id, observacao: d.observacao || null });
    }
  }
  const res = new Map();
  if (!lancados.length) return res;
  const observacao = [...new Set(despesasDaNota.map((d) => String(d.observacao || '').trim()).filter(Boolean))].join(' · ') || null;
  const distintos = new Map(lancados.map((l) => [`${l.categoria}|${l.subcategoria}`, l]));
  const maior = [...lancados].sort((a, b) => b.valor - a.valor)[0];
  const usados = new Set();
  for (const linha of linhasDaNota) {
    let escolhido = maior;
    if (distintos.size > 1) {
      const i = lancados.findIndex((l, k) => !usados.has(k) && Math.abs(l.valor - num(linha.valor_total)) <= 0.05);
      if (i >= 0) {
        usados.add(i);
        escolhido = lancados[i];
      }
    }
    res.set(linha, { categoria: escolhido.categoria, subcategoria: escolhido.subcategoria, observacao, despesa_id: escolhido.despesa_id,
      varios: distintos.size > 1 });
  }
  return res;
}

/**
 * Classifica as linhas (item + nota). `despesas`: nota_chave → despesas; `tipos`: id → tipo; `dePara`: chave da
 * descrição → { categoria, grupo, por, em }; `rec`: base do receituário (null = sem). Devolve as linhas com `classificacao`.
 */
function classificarLinhas(linhas, { despesas = new Map(), tipos = new Map(), dePara = new Map(), cat = catalogo.carregar(),
  rec = receituario.carregar() } = {}) {
  const tipoDoGrupo = (g) => cat.tipoDe.get(g) || null;
  // 2. SSCrop, nota a nota
  const porNota = new Map();
  for (const l of linhas) {
    if (!porNota.has(l.nota_chave)) porNota.set(l.nota_chave, []);
    porNota.get(l.nota_chave).push(l);
  }
  const sscrop = new Map();
  for (const [chave, ls] of porNota) {
    const d = despesas.get(chave);
    if (d && d.length) for (const [l, v] of sscropDasLinhas(ls, d, tipos)) sscrop.set(l, v);
  }

  // 3. Histórico: descrição → agrupamento mais usado pela SSCrop (em quantas notas)
  const contagem = new Map();
  for (const [l, v] of sscrop) {
    const k = catalogo.chaveDescricao(l.descricao);
    if (!k) continue;
    if (!contagem.has(k)) contagem.set(k, new Map());
    const m = contagem.get(k);
    const g = `${v.categoria}|${v.subcategoria}`;
    if (!m.has(g)) m.set(g, { categoria: v.categoria, subcategoria: v.subcategoria, notas: new Set() });
    m.get(g).notas.add(l.nota_chave);
  }
  const historico = new Map([...contagem].map(([k, m]) => {
    const melhor = [...m.values()].sort((a, b) => b.notas.size - a.notas.size)[0];
    return [k, { categoria: melhor.categoria, subcategoria: melhor.subcategoria, notas: melhor.notas.size }];
  }));

  const naPlanilha = (v) => (v ? { ...v, planilha: categorias.daSscrop(v.categoria, v.subcategoria, tipoDoGrupo) } : null);
  const sugestao = (v) => {
    if (!v) return null;
    const p = categorias.daPlanilha(v.tipo, v.grupo);
    const planilha = v.planilha ? { ...v.planilha, grupo: categorias.nomeGrupo(v.planilha.grupo) } : v.planilha;
    return { ...v, planilha, original: { tipo: v.tipo, grupo: v.grupo }, tipo: p.categoria, grupo: p.subcategoria };
  };

  let pares = null;
  const validos = () => {
    if (!pares) pares = new Set(arvoreCompleta(tipos, cat).flatMap((t) => t.grupos.map((g) => `${t.tipo}|${g}`)));
    return pares;
  };

  return linhas.map((l) => {
    const auto = catalogo.classificar({ descricao: l.descricao, ncm: l.ncm, tipo: l.tipo }, cat); // 5 e 6
    const chave = catalogo.chaveDescricao(l.descricao);
    const s = naPlanilha(sscrop.get(l) || null);
    const h = naPlanilha(historico.get(chave) || null);
    const m = dePara.get(chave) || null;

    // 4. Receituário: químicos (NCM de defensivo, ou cara de insumo pela planilha/SSCrop), validado com a planilha
    const insumo = [auto.tipo, auto.ncm && auto.ncm.tipo, auto.descricao && auto.descricao.tipo].includes('INSUMOS')
      || [s, h].some((x) => x && ((x.planilha && x.planilha.categoria === 'Insumos') || /BIOLOGIC|RATICID|DEFENSIV/.test(categorias.chave(x.categoria))));
    let r = l.tipo === 'nfse' ? null : receituario.procurar({ descricao: l.descricao, ncm: l.ncm, pareceInsumo: insumo }, rec);
    if (r) {
      const pl = [auto.ncm && { de: 'ncm', grupo: auto.ncm.grupo }, auto.descricao && { de: 'descricao', grupo: auto.descricao.grupo }].filter(Boolean);
      // Classe com várias (ex.: "Fungicida/Inseticida"): se a planilha aponta uma delas, fica a da planilha.
      const daPl = (r.grupos || []).length > 1 && pl.find((x) => r.grupos.includes(x.grupo));
      if (daPl) r = { ...r, grupo: daPl.grupo };
      const igual = pl.find((x) => x.grupo === r.grupo);
      const validacao = igual ? 'confere' : pl.length ? 'diverge' : 'sem planilha';
      r = { ...r, ...categorias.daPlanilha(tipoDoGrupo(r.grupo) || 'INSUMOS', r.grupo), validacao,
        planilha: (igual || pl[0]) ? { de: (igual || pl[0]).de, ...categorias.daPlanilha(tipoDoGrupo((igual || pl[0]).grupo), (igual || pl[0]).grupo) } : null };
    }

    const extra = { sscrop: s, historico: h, receituario: r, ncm: sugestao(auto.ncm), descricao: sugestao(auto.descricao), ncm_item: l.ncm || null,
      ncm_oficial: tabelaNcm.descrever(l.ncm) };
    const final = (tipo, grupo, fonte, confianca, mais = {}) => ({ ...auto, ...extra, tipo, grupo, fonte, confianca, ...mais });
    const p = m && (tipoDoGrupo(m.grupo) ? categorias.daPlanilha(tipoDoGrupo(m.grupo), m.grupo) : { categoria: m.categoria, subcategoria: m.grupo });
    // de/para de uma estrutura antiga (ex.: "Material de uso e consumo > Geral"): não vale mais
    if (m && validos().has(`${p.categoria}|${p.subcategoria}`)) {
      return { ...l, classificacao: final(p.categoria, p.subcategoria, 'manual', 1, { manual: { por: m.por || null, em: m.em || null } }) };
    }
    if (s && s.planilha) return { ...l, classificacao: final(s.planilha.categoria, s.planilha.subcategoria, 'sscrop', 1) };
    if (h && h.planilha) return { ...l, classificacao: final(h.planilha.categoria, h.planilha.subcategoria, 'historico', 0.9) };
    if (r) {
      const conf = r.validacao === 'confere' ? 1 : r.validacao === 'diverge' ? 0.75 : r.como === 'marca' ? 0.9 : 0.8;
      return { ...l, classificacao: final(r.categoria, r.subcategoria, r.validacao === 'confere' ? 'receituario+planilha' : 'receituario', conf) };
    }
    if (auto.grupo !== catalogo.SEM_GRUPO) {
      const p = categorias.daPlanilha(auto.tipo, auto.grupo);
      return { ...l, classificacao: final(p.categoria, p.subcategoria, auto.fonte, auto.confianca) };
    }
    const sem = s || h;
    if (sem) return { ...l, classificacao: final(categorias.OUTROS, categorias.formatar(sem.categoria), s ? 'sscrop' : 'historico', 0.5) };
    return { ...l, classificacao: final(catalogo.SEM_TIPO, catalogo.SEM_GRUPO, null, 0) };
  });
}

/**
 * Árvore para os filtros e o de/para, na estrutura da planilha (tipo > grupos), mais "Outros (SSCrop)" (categorias
 * ativas da SSCrop sem lugar na planilha) e "sem classificação". [{ tipo, origem, grupos: [...] }].
 */
function arvoreCompleta(tipos = new Map(), cat = catalogo.carregar()) {
  const arv = new Map();
  const por = (t, g) => {
    if (!arv.has(t)) arv.set(t, new Set());
    arv.get(t).add(g);
  };
  for (const t of catalogo.arvore(cat)) {
    for (const g of t.grupos) {
      if (g === catalogo.SEM_GRUPO) continue;
      const p = categorias.daPlanilha(t.tipo, g);
      por(p.categoria, p.subcategoria);
    }
  }
  por(categorias.nomeTipo('SERVICOS'), categorias.SEM_SUB); // NFS-e sem grupo
  const tipoDoGrupo = (g) => cat.tipoDe.get(g) || null;
  for (const [id, t] of tipos) {
    if (t.tipo_dc !== 'D' || t.e_categoria) continue;
    const n = nomesDoTipo(tipos, id);
    if (n && !categorias.daSscrop(n.categoria, n.subcategoria, tipoDoGrupo)) por(categorias.OUTROS, categorias.formatar(n.categoria));
  }
  const ordenar = (l) => [...l].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const nomes = [...arv.keys()].sort((a, b) => categorias.ordemTipo(a) - categorias.ordemTipo(b) || a.localeCompare(b, 'pt-BR'));
  return [
    ...nomes.map((tipo) => ({ tipo, origem: tipo === categorias.OUTROS ? 'sscrop' : 'planilha', grupos: ordenar(arv.get(tipo)) })),
    { tipo: catalogo.SEM_TIPO, origem: 'sem', grupos: [catalogo.SEM_GRUPO] },
  ];
}

module.exports = { classificarLinhas, sscropDasLinhas, nomesDoTipo, arvoreCompleta };
