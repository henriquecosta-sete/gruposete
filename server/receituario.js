'use strict';
/**
 * Receituário agronômico (Agrofit, Ministério da Agricultura) para os químicos da tela Compras: acha o produto
 * registrado pelo nome comercial na descrição do item (ou pelo ingrediente ativo, nos genéricos como "Atrazina Nortox")
 * e diz a classe (inseticida, fungicida, herbicida...) → grupo da planilha. Depois a classificação valida com a planilha
 * (NCM e descrição): confere ou diverge.
 *
 * Base: dados/agrofit.json.gz (node scripts/importar-agrofit.js). Sem o arquivo, não classifica nada.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ARQUIVO = path.join(__dirname, '..', 'dados', 'agrofit.json.gz');

// Sem acento, maiúscula, e número grudado em letra separado ("500SC" → "500 SC", "SC450" → "SC 450").
const chave = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ')
  .replace(/(\d)([A-Z])/g, '$1 $2').replace(/([A-Z])(\d)/g, '$1 $2').replace(/\s+/g, ' ').trim();

// Palavras que sozinhas não identificam um produto (marcas de uma palavra só que são palavras comuns, siglas de formulação…).
const COMUNS = new Set(('OLEO SUPER MAX PLUS GOLD PRO ULTRA TOP FORTE MAIS EXTRA AGRO AGRICOLA NORTOX SOJA MILHO ALGODAO '
  + 'BRASIL TOTAL MASTER PREMIUM PREMIER PRIME FLEX POWER SUPREMO LIQUIDO GRANULADO FERTILIZANTE ADUBO SEMENTE SEMENTES '
  + 'FILTRO GRAXA AGUA AREIA BOMBA DIESEL GASOLINA ACIDO SULFATO CLORETO UREIA NITRATO FOSFATO POTASSIO ENXOFRE COBRE ZINCO '
  + 'BORO CALCIO MAGNESIO MANGANES FERRO MOLIBDENIO SILICIO NIQUEL COBALTO SODA CAL CALCARIO GESSO ADVANCE ELITE CLASSIC '
  + 'FORCE TURBO ACTIVE GREEN STAR SMART STOP CONTROL ATTACK FIRE TITAN ZEUS ATLAS LIDER ALFA ALPHA OMEGA DELTA SIGMA').split(' '));

/** Classe do Agrofit (+ formulação) → grupo da planilha. */
function grupoDaClasse(classe, formulacao) {
  if (/TRATAMENTO DE SEMENTES?/.test(chave(formulacao))) return 'TRATAMENTO SEMENTES';
  const primeira = chave(String(classe || '').split(/[/,;]/)[0]);
  const k = `${primeira} ${chave(classe)}`;
  if (/HERBICIDA|DESSECANTE/.test(primeira)) return 'HERBICIDA';
  if (/FUNGICIDA|BACTERICIDA/.test(primeira)) return 'FUNGICIDA';
  if (/INSETICIDA|ACARICIDA|NEMATICIDA|CUPINICIDA|FORMICIDA|MOLUSCICIDA|FEROMONIO|ATRATIVO|AGENTE BIOLOGICO|RATICIDA|RODENTICIDA/.test(primeira)) return 'INSETICIDA';
  if (/REGULADOR|DESFOLHANTE|MATURADOR|ESTIMULANTE|ANTIGERMINANTE/.test(primeira)) return 'REG. DE CRESCIMENTO';
  if (/ADJUVANTE|ESPALHANTE|ADESIVO|SURFACTANTE/.test(primeira)) return 'ADJUVANTE';
  if (/HERBICIDA/.test(k)) return 'HERBICIDA';
  if (/FUNGICIDA/.test(k)) return 'FUNGICIDA';
  if (/INSETICIDA|ACARICIDA|NEMATICIDA/.test(k)) return 'INSETICIDA';
  return null;
}

/** Todos os grupos possíveis de uma classe com várias ("Acaricida/Fungicida" → INSETICIDA e FUNGICIDA). */
function gruposDaClasse(classe, formulacao) {
  const ts = grupoDaClasse('', formulacao);
  if (ts) return [ts]; // formulação de tratamento de sementes: é TS, qualquer que seja a classe
  return [...new Set(String(classe || '').split(/[/,;]/).map((c) => grupoDaClasse(c, '')).filter(Boolean))];
}

let cache = null;

/** Carrega e indexa a base (uma vez). null sem o arquivo. */
function carregar(arquivo = ARQUIVO) {
  if (cache && cache.arquivo === arquivo) return cache.base;
  let base = null;
  try {
    base = indexar(JSON.parse(zlib.gunzipSync(fs.readFileSync(arquivo))));
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn(`Receituário (Agrofit): ${e.message}`);
  }
  cache = { arquivo, base };
  return base;
}

/** Índices: nome comercial → registros; ingrediente ativo → classes. */
function indexar(dados) {
  const produtos = (dados.produtos || []).map(([registro, marcas, classe, ingrediente, titular, formulacao, ativo]) => ({
    registro, marcas, classe, ingrediente, titular, formulacao, ativo, grupo: grupoDaClasse(classe, formulacao),
    grupos: gruposDaClasse(classe, formulacao),
  })).filter((p) => p.grupo);
  const porMarca = new Map();
  const porInicio = new Map(); // começo da marca (2+ palavras) → registros: "FOX XPRO" → Fox Xpro Clone A, Fox XPro Clone B
  let maxPalavras = 1;
  for (const p of produtos) {
    for (const m of p.marcas) {
      const k = chave(m);
      if (!k || k.length < 3) continue;
      if (!porMarca.has(k)) porMarca.set(k, []);
      porMarca.get(k).push(p);
      const w = k.split(' ');
      maxPalavras = Math.max(maxPalavras, w.length);
      for (let n = 2; n < w.length; n++) {
        const ini = w.slice(0, n).join(' ');
        if (!porInicio.has(ini)) porInicio.set(ini, []);
        porInicio.get(ini).push(p);
      }
    }
  }
  // Ingrediente ativo (o primeiro nome, sem a concentração) → grupos (contagem), só os produtos de um ingrediente só.
  const porIngrediente = new Map();
  for (const p of produtos) {
    if (/\+/.test(p.ingrediente)) continue;
    const k = chave(String(p.ingrediente).split('(')[0]);
    if (!k || k.length < 5) continue;
    if (!porIngrediente.has(k)) porIngrediente.set(k, new Map());
    const m = porIngrediente.get(k);
    m.set(p.grupo, (m.get(p.grupo) || 0) + 1);
  }
  return { gerado_em: dados.gerado_em || null, fonte: dados.fonte || 'Agrofit', produtos: produtos.length, porMarca, porInicio, porIngrediente,
    maxPalavras: Math.min(maxPalavras, 8), memo: new Map() };
}

/** O produto mais provável entre os registros de mesma marca: ativo primeiro, depois o grupo mais comum. */
function escolher(lista) {
  const ativos = lista.filter((p) => p.ativo);
  const l = ativos.length ? ativos : lista;
  const n = new Map();
  for (const p of l) n.set(p.grupo, (n.get(p.grupo) || 0) + 1);
  const grupo = [...n].sort((a, b) => b[1] - a[1])[0][0];
  return l.find((p) => p.grupo === grupo);
}

/** NCM de químico (defensivos 3808, outros químicos do capítulo 38, orgânicos 29, tensoativos 34)? */
const ncmQuimico = (ncm) => /^(3808|38|29|34)/.test(String(ncm || '').replace(/\D/g, ''));

/**
 * Procura o item no receituário. `ncm` restringe: com NCM de outra coisa (peças, filtros...) não procura; marca de uma
 * palavra só vale com NCM de defensivo (3808) ou quando `pareceInsumo` (a planilha sugere Insumos).
 * Devolve { grupo, classe, marca, ingrediente, titular, registro, formulacao, ativo, como: 'marca'|'ingrediente' } ou null.
 */
function procurar({ descricao, ncm, pareceInsumo = false }, base = carregar()) {
  if (!base) return null;
  const n = String(ncm || '').replace(/\D/g, '');
  const temNcm = n.length >= 4 && !/^0+$/.test(n);
  if (temNcm && !ncmQuimico(n)) return null;
  const defensivo = n.startsWith('3808');
  const k = chave(descricao);
  const mk = `${k}|${n}|${pareceInsumo ? 1 : 0}`;
  if (base.memo.has(mk)) return base.memo.get(mk);
  const w = k.split(' ').filter(Boolean);
  let achado = null;
  // nome comercial: o trecho mais longo da descrição que é uma marca registrada
  for (let tam = Math.min(base.maxPalavras, w.length); tam >= 1 && !achado; tam--) {
    for (let i = 0; i + tam <= w.length && !achado; i++) {
      const trecho = w.slice(i, i + tam).join(' ');
      const lista = base.porMarca.get(trecho);
      if (!lista) continue;
      if (tam === 1 && (COMUNS.has(trecho) || trecho.length < 4 || /^\d/.test(trecho) || !(defensivo || pareceInsumo))) continue;
      const p = escolher(lista);
      achado = { grupo: p.grupo, grupos: p.grupos, classe: p.classe, marca: p.marcas.find((m) => chave(m) === trecho) || p.marcas[0], ingrediente: p.ingrediente,
        titular: p.titular, registro: p.registro, formulacao: p.formulacao, ativo: p.ativo, como: 'marca', registros: lista.length };
    }
  }
  // começo de uma marca registrada ("FOX XPRO SC450" → Fox Xpro Clone A), se todas as marcas que começam assim são do mesmo grupo
  for (let tam = Math.min(base.maxPalavras, w.length); tam >= 2 && !achado; tam--) {
    for (let i = 0; i + tam <= w.length && !achado; i++) {
      const lista = base.porInicio.get(w.slice(i, i + tam).join(' '));
      if (!lista || new Set(lista.map((p) => p.grupo)).size > 1) continue;
      const p = escolher(lista);
      achado = { grupo: p.grupo, grupos: p.grupos, classe: p.classe, marca: p.marcas[0], ingrediente: p.ingrediente, titular: p.titular,
        registro: p.registro, formulacao: p.formulacao, ativo: p.ativo, como: 'marca', registros: lista.length };
    }
  }
  // genérico pelo ingrediente ativo ("IMIDACLOPRID NORTOX", "ATRAZINA 500"): só com NCM de defensivo ou cara de insumo
  if (!achado && (defensivo || pareceInsumo)) {
    for (let tam = Math.min(3, w.length); tam >= 1 && !achado; tam--) {
      for (let i = 0; i + tam <= w.length && !achado; i++) {
        const m = base.porIngrediente.get(w.slice(i, i + tam).join(' '));
        if (!m) continue;
        const [grupo, qtd] = [...m].sort((a, b) => b[1] - a[1])[0];
        const total = [...m.values()].reduce((s, x) => s + x, 0);
        if (qtd / total < 0.7) continue; // ingrediente de várias classes: não decide
        achado = { grupo, grupos: [grupo], classe: null, marca: null, ingrediente: formatarIngrediente(w.slice(i, i + tam).join(' ')), titular: null, registro: null,
          formulacao: null, ativo: true, como: 'ingrediente', registros: total, parcela: Math.round((qtd / total) * 100) / 100 };
      }
    }
  }
  if (base.memo.size > 50000) base.memo.clear();
  base.memo.set(mk, achado);
  return achado;
}

const formatarIngrediente = (t) => t.charAt(0) + t.slice(1).toLowerCase();

module.exports = { carregar, indexar, procurar, grupoDaClasse, gruposDaClasse, ncmQuimico, ARQUIVO };
