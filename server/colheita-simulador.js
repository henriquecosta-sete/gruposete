'use strict';
/**
 * Simulador de planejamento operacional da colheita do algodão (Contratos › Gestão do algodão).
 *
 * Linha do tempo diária, de segunda a domingo, com estoques separados em cada etapa:
 *   colheita (forma Rolinhos) → estoque na lavoura → transporte (Rolinhos por dia) → pátio de cada algodoeira
 *   → beneficiamento (t de algodão em caroço por dia) → pluma (rendimento de pluma da safra).
 * Colher não é transportar e transportar não é beneficiar: o que uma etapa não absorve no dia fica no estoque dela,
 * e é aí que aparecem as filas, a capacidade ociosa e o gargalo de cada dia. Não há prazo fixo entre as etapas: o
 * intervalo sai do casamento das capacidades.
 *
 * Fontes (as mesmas da Gestão do algodão, sem parâmetro duplicado): produção em caroço de cada talhão marcado
 * (montarVolume), rendimento de pluma e peso do Rolinho dos parâmetros da safra.
 *
 * Funções puras: a tela recalcula na hora com estas mesmas funções.
 */

const KG_ARROBA = 15;
const PESO_ROLINHO_PADRAO = 2200;
const MAX_DIAS = 400;
const EPS = 1e-6;

/** Configuração inicial (sem nada gravado na safra). */
const CONFIG_PADRAO = {
  colheita: { inicio: null, colhedoras: 1, ha_dia: 40, eficiencia: 85 },
  transporte: { caminhoes: 2, viagens_dia: 3, rolinhos_viagem: 8, eficiencia: 90 },
  algodoeiras: [],
};

const num = (v, padrao = 0) => (Number.isFinite(Number(v)) ? Number(v) : padrao);
// eficiência vazia = 100%
const pct = (v) => (v == null || v === '' ? 1 : Math.min(Math.max(num(v, 100), 0), 100) / 100);
const DATA = /^\d{4}-\d{2}-\d{2}$/;

/** "AAAA-MM-DD" + n dias. */
function somarDias(data, n) {
  const [a, m, d] = data.split('-').map(Number);
  const x = new Date(Date.UTC(a, m - 1, d + n));
  return x.toISOString().slice(0, 10);
}

/** Capacidades efetivas por dia (já com a eficiência). */
function capacidades(config) {
  const c = config.colheita || {};
  const t = config.transporte || {};
  const colheitaHa = Math.max(num(c.colhedoras), 0) * Math.max(num(c.ha_dia), 0) * pct(c.eficiencia);
  // Rolinhos inteiros por dia: não existe meia viagem nem meio Rolinho no caminhão
  const transporte = Math.floor(Math.max(num(t.caminhoes), 0) * Math.max(num(t.viagens_dia), 0) * Math.max(num(t.rolinhos_viagem), 0) * pct(t.eficiencia) + EPS);
  return { colheita_ha: colheitaHa, transporte_rolinhos: transporte };
}

/**
 * Simula dia a dia até tudo estar beneficiado (ou MAX_DIAS).
 * talhoes: [{ talhao_id, talhao, area, producao_caroco (@) }] na ordem de colheita (só os marcados no cálculo);
 * rendimentoPluma: % da safra; pesoRolinho: kg de caroço por Rolinho; config: { colheita, transporte, algodoeiras }.
 * algodoeiras: [{ id, nome, capacidade_t (t de caroço/dia), eficiencia (%), inicio (data), participacao (%),
 *   patio_max (Rolinhos no pátio; vazio = sem limite) }].
 */
function simularColheita({ talhoes = [], rendimentoPluma = 0, pesoRolinho = null, config = CONFIG_PADRAO, maxDias = MAX_DIAS } = {}) {
  const peso = num(pesoRolinho) > 0 ? num(pesoRolinho) : PESO_ROLINHO_PADRAO;
  const rp = Math.max(num(rendimentoPluma), 0) / 100;
  const cap = capacidades(config);
  const inicio = config.colheita && DATA.test(config.colheita.inicio || '') ? config.colheita.inicio : null;
  const avisos = [];

  // fila de colheita: kg de caroço por ha de cada talhão
  const fila = talhoes.filter((t) => num(t.area) > 0 && num(t.producao_caroco) > 0).map((t) => ({
    talhao_id: t.talhao_id, talhao: t.talhao, area: num(t.area), resta: num(t.area),
    kg_ha: (num(t.producao_caroco) * KG_ARROBA) / num(t.area), inicio: null, fim: null,
  }));
  const totalKg = fila.reduce((s, t) => s + t.area * t.kg_ha, 0);

  // algodoeiras válidas; a participação vira peso relativo (soma 100%)
  const algs = (config.algodoeiras || []).map((a, i) => ({
    id: String(a.id || `a${i + 1}`), nome: String(a.nome || `Algodoeira ${i + 1}`).trim() || `Algodoeira ${i + 1}`,
    cap_kg: Math.max(num(a.capacidade_t), 0) * 1000 * pct(a.eficiencia),
    inicio: DATA.test(a.inicio || '') ? a.inicio : null,
    participacao: Math.max(num(a.participacao), 0),
    patio_max: a.patio_max === '' || a.patio_max == null || !(num(a.patio_max) > 0) ? null : num(a.patio_max),
    patio_kg: 0, enviado: 0, recebido_kg: 0, beneficiado_kg: 0, pluma_kg: 0,
    primeiro_recebimento: null, primeiro_beneficiamento: null, fim: null,
    pico_patio: 0, pico_patio_data: null, dias_fila: 0, dias_ocioso: 0, ociosa_kg: 0, cap_total_kg: 0,
  }));
  const somaPart = algs.reduce((s, a) => s + a.participacao, 0);
  algs.forEach((a) => { a.cota = somaPart > 0 ? a.participacao / somaPart : 1 / algs.length; });

  const vazio = (motivo) => ({ ok: false, motivo, capacidades: cap, peso_rolinho: peso, dias: [], resumo: null, algodoeiras: [], talhoes: [], avisos });
  if (!fila.length) return vazio('Nenhum talhão com produção estimada no cálculo.');
  if (!inicio) return vazio('Informe a data de início da colheita.');
  if (!(cap.colheita_ha > 0)) return vazio('Capacidade de colheita zerada: informe colhedoras, ha por dia e eficiência.');
  if (!(cap.transporte_rolinhos > 0)) return vazio('Capacidade de transporte zerada: informe caminhões, viagens, Rolinhos por viagem e eficiência.');
  if (!algs.length) return vazio('Cadastre ao menos uma algodoeira.');
  if (!algs.some((a) => a.cap_kg > 0)) return vazio('Nenhuma algodoeira com capacidade de beneficiamento.');
  if (somaPart > 0 && Math.abs(somaPart - 100) > 0.01) avisos.push(`A participação das algodoeiras soma ${Math.round(somaPart * 10) / 10}%; o simulador usa a proporção entre elas.`);
  algs.filter((a) => !(a.cap_kg > 0)).forEach((a) => avisos.push(`${a.nome}: sem capacidade de beneficiamento; o que chegar fica no pátio.`));

  const dias = [];
  let lavoura = 0; // Rolinhos na lavoura (fracionário: o último Rolinho de um talhão pode sair menor)
  let colhidoKg = 0;
  let transportadoTotal = 0;
  let iTalhao = 0;
  let fimColheita = null;
  let fimTransporte = null;
  let primeiroTransporte = null;
  let picoLavoura = 0; let picoLavouraData = null;
  const cont = { colheita: 0, transporte: 0, recebimento: 0, beneficiamento: 0 };
  let transpOciosa = 0; let transpCapUsada = 0; let diasTransporte = 0;

  for (let d = 0; d < maxDias; d += 1) {
    const data = somarDias(inicio, d);
    const dia = { data, talhoes: [], colhido_ha: 0, colhido_kg: 0, colhidos: 0, transportados: 0, viagens: 0,
      transporte_ocioso: 0, lavoura: 0, algodoeiras: {}, pluma_kg: 0, beneficiado_kg: 0, gargalos: [] };

    // 1. colheita: a capacidade do dia vai consumindo os talhões na ordem
    let haLivre = cap.colheita_ha;
    while (haLivre > EPS && iTalhao < fila.length) {
      const t = fila[iTalhao];
      const ha = Math.min(haLivre, t.resta);
      t.resta -= ha; haLivre -= ha;
      dia.colhido_ha += ha; dia.colhido_kg += ha * t.kg_ha;
      if (!t.inicio) t.inicio = data;
      dia.talhoes.push(t.talhao);
      if (t.resta <= EPS) { t.fim = data; iTalhao += 1; }
    }
    colhidoKg += dia.colhido_kg;
    dia.colhidos = dia.colhido_kg / peso;
    lavoura += dia.colhidos;
    const colheitaAcabou = iTalhao >= fila.length;
    if (colheitaAcabou && !fimColheita) fimColheita = data;

    // 2. transporte: Rolinhos inteiros; quando a colheita acabou, o resto (último Rolinho menor) também vai
    let disponivel = Math.floor(lavoura + EPS);
    if (colheitaAcabou && lavoura - disponivel > EPS && lavoura < disponivel + 1) disponivel = lavoura;
    // pátio livre de cada algodoeira que já recebe (a partir da data de início da operação)
    const livre = new Map(algs.map((a) => {
      const aberta = !a.inicio || data >= a.inicio;
      const l = !aberta ? 0 : a.patio_max == null ? Infinity : Math.max(a.patio_max - a.patio_kg / peso, 0);
      return [a.id, l];
    }));
    const recebeHoje = algs.reduce((s, a) => s + livre.get(a.id), 0);
    let mover = Math.min(cap.transporte_rolinhos, disponivel, recebeHoje);
    const enviados = new Map(algs.map((a) => [a.id, 0]));
    // reparte Rolinho a Rolinho para quem está mais atrás da sua cota (um Rolinho vai para uma só algodoeira)
    while (mover > EPS) {
      const unidade = Math.min(1, mover);
      const meta = transportadoTotal + unidade;
      let alvo = null; let atraso = -Infinity;
      for (const a of algs) {
        if (livre.get(a.id) + EPS < unidade) continue;
        const x = a.cota * meta - (a.enviado + enviados.get(a.id));
        if (x > atraso + EPS) { atraso = x; alvo = a; }
      }
      if (!alvo) break;
      enviados.set(alvo.id, enviados.get(alvo.id) + unidade);
      livre.set(alvo.id, livre.get(alvo.id) - unidade);
      transportadoTotal += unidade; mover -= unidade; dia.transportados += unidade;
    }
    lavoura -= dia.transportados;
    if (lavoura < EPS) lavoura = 0;
    const temCarga = disponivel > EPS;
    if (temCarga || dia.transportados > 0) {
      diasTransporte += 1;
      dia.transporte_ocioso = Math.max(cap.transporte_rolinhos - Math.ceil(dia.transportados - EPS), 0);
      transpOciosa += dia.transporte_ocioso; transpCapUsada += cap.transporte_rolinhos;
    }
    if (dia.transportados > 0) {
      if (!primeiroTransporte) primeiroTransporte = data;
      const porViagem = Math.max(num(config.transporte.rolinhos_viagem), 1);
      dia.viagens = algs.reduce((s, a) => s + Math.ceil(enviados.get(a.id) / porViagem - EPS), 0);
    }
    dia.lavoura = lavoura;
    if (lavoura > picoLavoura + EPS) { picoLavoura = lavoura; picoLavouraData = data; }
    // gargalo entre lavoura e algodoeira: sobrou Rolinho na lavoura e o caminhão foi no limite, ou não havia onde receber
    if (lavoura >= 1 - EPS) {
      if (dia.transportados >= cap.transporte_rolinhos - EPS) { dia.gargalos.push('transporte'); cont.transporte += 1; } else { dia.gargalos.push('recebimento'); cont.recebimento += 1; }
    }

    // 3. recebimento e beneficiamento em cada algodoeira
    let filaAlg = false;
    for (const a of algs) {
      const chegou = enviados.get(a.id);
      const kg = chegou * peso;
      a.enviado += chegou; a.recebido_kg += kg; a.patio_kg += kg;
      if (chegou > 0 && !a.primeiro_recebimento) a.primeiro_recebimento = data;
      const aberta = !a.inicio || data >= a.inicio;
      const capDia = aberta ? a.cap_kg : 0;
      const proc = Math.min(a.patio_kg, capDia);
      a.patio_kg -= proc; if (a.patio_kg < EPS) a.patio_kg = 0;
      a.beneficiado_kg += proc; a.pluma_kg += proc * rp;
      if (proc > 0 && !a.primeiro_beneficiamento) a.primeiro_beneficiamento = data;
      if (proc > 0) a.fim = data;
      // a algodoeira está "na operação" do primeiro recebimento até acabar o volume dela
      const naOperacao = aberta && a.primeiro_recebimento && (a.patio_kg > EPS || a.beneficiado_kg < a.cota * totalKg - 1);
      if (naOperacao) { a.cap_total_kg += capDia; a.ociosa_kg += capDia - proc; if (capDia - proc > 1) a.dias_ocioso += 1; }
      const naFila = a.patio_kg > EPS && proc >= capDia - EPS;
      if (naFila) { a.dias_fila += 1; filaAlg = true; }
      if (a.patio_kg / peso > a.pico_patio + EPS) { a.pico_patio = a.patio_kg / peso; a.pico_patio_data = data; }
      dia.algodoeiras[a.id] = { recebidos: chegou, recebido_kg: kg, beneficiado_kg: proc, pluma_kg: proc * rp, patio: a.patio_kg / peso, patio_kg: a.patio_kg, ociosa_kg: naOperacao ? capDia - proc : 0, fila: naFila, aberta };
      dia.pluma_kg += proc * rp; dia.beneficiado_kg += proc;
    }
    if (filaAlg) { dia.gargalos.push('beneficiamento'); cont.beneficiamento += 1; }
    // sem fila em lugar nenhum e ainda colhendo: o ritmo é o da colheita (transporte e algodoeira esperam Rolinho)
    if (!dia.gargalos.length && dia.colhido_ha > 0) { dia.gargalos.push('colheita'); cont.colheita += 1; }
    dias.push(dia);

    if (colheitaAcabou && lavoura <= EPS && !fimTransporte) fimTransporte = data;
    if (colheitaAcabou && lavoura <= EPS && algs.every((a) => a.patio_kg <= EPS)) break;
  }

  // acumulados e fechamento
  let plumaAc = 0; let benefAc = 0; let colhAc = 0; let transpAc = 0;
  for (const d of dias) {
    colhAc += d.colhidos; transpAc += d.transportados; benefAc += d.beneficiado_kg; plumaAc += d.pluma_kg;
    Object.assign(d, { colhidos_ac: colhAc, transportados_ac: transpAc, beneficiado_ac_kg: benefAc, pluma_ac_kg: plumaAc });
  }
  const ultimo = dias[dias.length - 1];
  const terminou = Boolean(fimColheita && fimTransporte && algs.every((a) => a.patio_kg <= EPS));
  if (!terminou) avisos.push(`A simulação parou em ${maxDias} dias sem beneficiar todo o volume: confira capacidades e datas de início.`);
  const fimBenef = algs.map((a) => a.fim).filter(Boolean).sort().pop() || null;
  const principal = Object.entries(cont).sort((a, b) => b[1] - a[1])[0];
  const kgTotal = colhidoKg;

  return {
    ok: true,
    terminou,
    peso_rolinho: peso,
    rendimento_pluma: rp * 100,
    capacidades: { ...cap, transporte_t: (cap.transporte_rolinhos * peso) / 1000,
      colheita_rolinhos: totalKg > 0 && fila.length ? (cap.colheita_ha * (totalKg / fila.reduce((s, t) => s + t.area, 0))) / peso : 0,
      beneficiamento_t: algs.reduce((s, a) => s + a.cap_kg, 0) / 1000 },
    avisos,
    dias,
    talhoes: fila.map((t) => ({ talhao_id: t.talhao_id, talhao: t.talhao, area: t.area, inicio: t.inicio, fim: t.fim, rolinhos: (t.area * t.kg_ha) / peso })),
    algodoeiras: algs.map((a) => ({
      id: a.id, nome: a.nome, cota: a.cota, capacidade_efetiva_t: a.cap_kg / 1000, inicio: a.inicio,
      rolinhos: a.enviado, recebido_t: a.recebido_kg / 1000, beneficiado_t: a.beneficiado_kg / 1000, pluma_t: a.pluma_kg / 1000,
      primeiro_recebimento: a.primeiro_recebimento, primeiro_beneficiamento: a.primeiro_beneficiamento, fim: a.fim,
      pico_patio: a.pico_patio, pico_patio_data: a.pico_patio_data, dias_fila: a.dias_fila, dias_ocioso: a.dias_ocioso,
      ocupacao: a.cap_total_kg > 0 ? 1 - a.ociosa_kg / a.cap_total_kg : null, sobra_patio_t: a.patio_kg / 1000,
    })),
    resumo: {
      inicio, fim_colheita: fimColheita, primeiro_transporte: primeiroTransporte, fim_transporte: fimTransporte, fim_beneficiamento: fimBenef,
      dias: dias.length, rolinhos: kgTotal / peso, caroco_t: kgTotal / 1000,
      beneficiado_t: ultimo ? ultimo.beneficiado_ac_kg / 1000 : 0, pluma_t: ultimo ? ultimo.pluma_ac_kg / 1000 : 0,
      pico_lavoura: picoLavoura, pico_lavoura_data: picoLavouraData,
      dias_gargalo: cont, gargalo_principal: principal && principal[1] > 0 ? principal[0] : null,
      ocupacao_transporte: transpCapUsada > 0 ? 1 - transpOciosa / transpCapUsada : null, dias_transporte: diasTransporte,
    },
  };
}

/** Pluma beneficiada acumulada até a data (inclusive), em kg; antes do início, 0. */
function plumaAte(sim, data) {
  if (!sim || !sim.ok || !data) return 0;
  let r = 0;
  for (const d of sim.dias) { if (d.data > data) break; r = d.pluma_ac_kg; }
  return r;
}

/** Valida e normaliza a configuração recebida da tela (servidor). Devolve { config } ou { erro }. */
function validarConfig(b) {
  const x = b && typeof b === 'object' ? b : {};
  const n = (v, min, max) => (v == null || v === '' ? null : Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max ? Number(v) : NaN);
  const c = x.colheita || {}; const t = x.transporte || {};
  const colheita = { inicio: c.inicio && DATA.test(c.inicio) ? c.inicio : null, colhedoras: n(c.colhedoras, 0, 100), ha_dia: n(c.ha_dia, 0, 2000), eficiencia: n(c.eficiencia, 0, 100) };
  const transporte = { caminhoes: n(t.caminhoes, 0, 500), viagens_dia: n(t.viagens_dia, 0, 100), rolinhos_viagem: n(t.rolinhos_viagem, 0, 100), eficiencia: n(t.eficiencia, 0, 100) };
  if (!Array.isArray(x.algodoeiras || []) || (x.algodoeiras || []).length > 20) return { erro: 'Algodoeiras inválidas (no máximo 20).' };
  const algodoeiras = (x.algodoeiras || []).map((a, i) => ({
    id: String((a && a.id) || `a${i + 1}`).slice(0, 40), nome: String((a && a.nome) || '').trim().slice(0, 120),
    capacidade_t: n(a && a.capacidade_t, 0, 100000), eficiencia: n(a && a.eficiencia, 0, 100),
    inicio: a && a.inicio && DATA.test(a.inicio) ? a.inicio : null, participacao: n(a && a.participacao, 0, 100),
    patio_max: n(a && a.patio_max, 0, 1000000),
  }));
  const ruins = [...Object.values(colheita), ...Object.values(transporte), ...algodoeiras.flatMap((a) => Object.values(a))].some((v) => Number.isNaN(v));
  if (ruins) return { erro: 'Valores fora do intervalo (eficiência e participação: 0 a 100%).' };
  if (algodoeiras.some((a) => !a.nome)) return { erro: 'Informe o nome de cada algodoeira.' };
  return { config: { colheita, transporte, algodoeiras } };
}

module.exports = { simularColheita, plumaAte, validarConfig, capacidades, somarDias, CONFIG_PADRAO, PESO_ROLINHO_PADRAO, MAX_DIAS };
