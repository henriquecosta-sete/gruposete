'use strict';
/**
 * Monta a visão de lavouras: uma linha por talhão (cultivo × safra × fazenda × cultura), com área,
 * variedade da cultura, plantas de cobertura e totais.
 *
 * Semente da cultura × cobertura (a categoria "Sementes" da SSCrop mistura as duas):
 *   1. id da semente em `sementesCultura` → cultura; em `sementesCobertura` → cobertura;
 *   2. o nome da semente contém uma palavra do nome da cultura do talhão (ex.: "Algodão - TMG31" em Algodão) → cultura;
 *   3. o nome contém um termo de cobertura (milheto, capim, crotalária...) → cobertura;
 *   4. senão → cultura (ex.: "SS NEO690 I2X" em Soja).
 *
 * Regras de área:
 * - area_plantada: aplicações concluídas de semente da cultura. A mesma OS conta uma vez por talhão (vale a maior
 *   área). OSs diferentes somam (replantio), limitado à área do talhão; `replantio` indica quando passou.
 * - area_prevista: o mesmo para aplicações agendadas. area_cobertura: o mesmo para a cobertura concluída.
 */

const num = (v) => (v == null || v === '' ? 0 : Number(v));
const arred = (v) => Math.round(v * 10000) / 10000;
/** "Pivô 12 TAURA" → "Pivô 12"; "Pivô 05 - FM 979" → "Pivô 5". Outros nomes ficam como estão. */
function nomeCurto(nome) {
  const m = String(nome || '').match(/^\s*piv[oô]\s*0*(\d+)/i);
  return m ? `Pivô ${Number(m[1])}` : String(nome || '').trim();
}

const normalizar = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const TERMOS_COBERTURA_PADRAO = [
  'milheto', 'crotal', 'capim', 'braquiar', 'brachiar', 'ruzi', 'marandu', 'piata', 'coracana', 'aveia', 'centeio',
  'nabo', 'mix', 'mistura', 'ocroleuca', 'guandu', 'estilosantes', 'mucuna', 'trigo mourisco',
];
// Palavras do nome da cultura que não identificam a cultura.
const PALAVRAS_GENERICAS = new Set(['de', 'da', 'do', 'em', 'e', 'graos', 'grao', 'semente', 'sementes', 'pluma', 'capulho']);

function criarClassificador({ termosCobertura, sementesCobertura = [], sementesCultura = [] } = {}) {
  const termos = (termosCobertura && termosCobertura.length ? termosCobertura : TERMOS_COBERTURA_PADRAO).map(normalizar);
  const forcarCobertura = new Set(sementesCobertura.map(String));
  const forcarCultura = new Set(sementesCultura.map(String));
  return function classificar(semente, cultura) {
    const id = String(semente.variedade_id ?? '');
    if (forcarCultura.has(id)) return 'cultura';
    if (forcarCobertura.has(id)) return 'cobertura';
    const nome = normalizar(semente.variedade);
    const palavrasCultura = normalizar(cultura).split(/[^a-z0-9]+/).filter((p) => p.length >= 3 && !PALAVRAS_GENERICAS.has(p));
    if (palavrasCultura.some((p) => nome.includes(p))) return 'cultura';
    if (termos.some((t) => nome.includes(t))) return 'cobertura';
    return 'cultura';
  };
}

/** Soma, por OS, a maior área aplicada dentre as linhas. */
function areaPorServico(linhas) {
  const porServico = new Map();
  for (const p of linhas) {
    const k = String(p.servico_id);
    porServico.set(k, Math.max(porServico.get(k) || 0, num(p.area_aplicada)));
  }
  let total = 0;
  for (const v of porServico.values()) total += v;
  return total;
}

const limitar = (area, teto) => (teto > 0 ? Math.min(area, teto) : area);

function menorData(datas) {
  const validas = datas.filter(Boolean).sort();
  return validas.length ? validas[0] : null;
}

function situacao(areaTalhao, areaPlantada, areaPrevista) {
  if (areaPlantada > 0 && (areaTalhao <= 0 || areaPlantada >= areaTalhao * 0.98)) return 'plantado';
  if (areaPlantada > 0) return 'parcial';
  if (areaPrevista > 0) return 'previsto';
  return 'sem plantio';
}

/** Agrupa as sementes de um talhão por variedade. */
function porSemente(linhas, areaTalhao) {
  const grupos = new Map();
  for (const p of linhas) {
    const k = String(p.variedade_id ?? p.variedade ?? '');
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(p);
  }
  return [...grupos.values()].map((g) => {
    const feitas = g.filter((p) => num(p.concluido) === 1);
    return {
      id: g[0].variedade_id == null ? null : Number(g[0].variedade_id),
      nome: String(g[0].variedade || '(sem nome)').trim(),
      area_plantada: arred(limitar(areaPorServico(feitas), areaTalhao)),
      area_prevista: arred(limitar(areaPorServico(g.filter((p) => num(p.concluido) !== 1)), areaTalhao)),
      quantidade: arred(feitas.reduce((s, p) => s + num(p.quantidade), 0)),
      unidade: g[0].unidade || null,
      data_plantio: menorData((feitas.length ? feitas : g).map((p) => p.data_inicial)),
    };
  }).sort((a, b) => b.area_plantada - a.area_plantada || a.nome.localeCompare(b.nome));
}

function montarLavouras(talhoes, plantios, { classificar = criarClassificador() } = {}) {
  const porTalhao = new Map();
  for (const p of plantios) {
    const k = String(p.talhao_id);
    if (!porTalhao.has(k)) porTalhao.set(k, []);
    porTalhao.get(k).push(p);
  }

  const lavouras = talhoes.map((t) => {
    const todas = porTalhao.get(String(t.talhao_id)) || [];
    const daCultura = todas.filter((p) => classificar(p, t.cultura) === 'cultura');
    const cobertura = todas.filter((p) => classificar(p, t.cultura) === 'cobertura');
    const areaTalhao = num(t.area_talhao);
    const concluidas = daCultura.filter((p) => num(p.concluido) === 1);
    const somaPlantada = areaPorServico(concluidas);
    const areaPlantada = limitar(somaPlantada, areaTalhao);
    const areaPrevista = limitar(areaPorServico(daCultura.filter((p) => num(p.concluido) !== 1)), areaTalhao);
    return {
      talhao_id: Number(t.talhao_id),
      talhao: nomeCurto(t.talhao),
      talhao_completo: t.talhao,
      area_talhao: arred(areaTalhao),
      cultivo_id: Number(t.cultivo_id),
      cultivo: t.cultivo,
      area_cultivo: arred(num(t.area_cultivo)),
      fazenda_id: t.fazenda_id == null ? null : Number(t.fazenda_id),
      fazenda: t.fazenda,
      safra_id: t.safra_id == null ? null : Number(t.safra_id),
      safra: t.safra,
      cultura_id: t.cultura_id == null ? null : Number(t.cultura_id),
      cultura: t.cultura ? String(t.cultura).trim() : t.cultura,
      unidade_area: t.unidade_base || null,
      area_plantada: arred(areaPlantada),
      area_prevista: arred(areaPrevista),
      replantio: areaTalhao > 0 && somaPlantada > areaTalhao * 1.02,
      data_plantio: menorData(concluidas.map((p) => p.data_inicial)),
      situacao: situacao(areaTalhao, areaPlantada, areaPrevista),
      variedades: porSemente(daCultura, areaTalhao),
      area_cobertura: arred(limitar(areaPorServico(cobertura.filter((p) => num(p.concluido) === 1)), areaTalhao)),
      coberturas: porSemente(cobertura, areaTalhao),
    };
  });

  // ---- totais
  const porCultura = new Map();
  const porVariedade = new Map();
  const porCobertura = new Map();
  const cultivosContados = new Set();
  const totais = { talhoes: lavouras.length, area_talhoes: 0, area_cultivos: 0, area_plantada: 0, area_prevista: 0, area_cobertura: 0 };
  const acumular = (mapa, cultura, s) => {
    const k = `${cultura}|${s.id ?? s.nome}`;
    const item = mapa.get(k) || { cultura, variedade: s.nome, talhoes: 0, area_plantada: 0, area_prevista: 0 };
    item.talhoes += 1;
    item.area_plantada += s.area_plantada;
    item.area_prevista += s.area_prevista;
    mapa.set(k, item);
  };
  for (const l of lavouras) {
    totais.area_talhoes += l.area_talhao;
    totais.area_plantada += l.area_plantada;
    totais.area_prevista += l.area_prevista;
    totais.area_cobertura += l.area_cobertura;
    if (!cultivosContados.has(l.cultivo_id)) {
      cultivosContados.add(l.cultivo_id);
      totais.area_cultivos += l.area_cultivo;
    }
    const kc = l.cultura || '(sem cultura)';
    const c = porCultura.get(kc) || { cultura: kc, talhoes: 0, area_talhoes: 0, area_plantada: 0 };
    c.talhoes += 1;
    c.area_talhoes += l.area_talhao;
    c.area_plantada += l.area_plantada;
    porCultura.set(kc, c);
    for (const v of l.variedades) acumular(porVariedade, kc, v);
    for (const v of l.coberturas) acumular(porCobertura, kc, v);
  }
  for (const k of ['area_talhoes', 'area_cultivos', 'area_plantada', 'area_prevista', 'area_cobertura']) totais[k] = arred(totais[k]);
  const fechar = (lista, campos) => lista.map((o) => { for (const c of campos) o[c] = arred(o[c]); return o; });
  totais.por_cultura = fechar([...porCultura.values()], ['area_talhoes', 'area_plantada'])
    .sort((a, b) => b.area_talhoes - a.area_talhoes);
  totais.por_variedade = fechar([...porVariedade.values()], ['area_plantada', 'area_prevista'])
    .sort((a, b) => b.area_plantada - a.area_plantada);
  totais.por_cobertura = fechar([...porCobertura.values()], ['area_plantada', 'area_prevista'])
    .sort((a, b) => b.area_plantada - a.area_plantada);

  return { lavouras, totais };
}

module.exports = { montarLavouras, nomeCurto, areaPorServico, criarClassificador, TERMOS_COBERTURA_PADRAO };
