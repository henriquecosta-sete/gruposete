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
  // inicio: data geral para os pivôs sem data; ciclo: dias do plantio à colheita (sugere a colheita do pivô)
  colheita: { inicio: null, ciclo: 180, colhedoras: 1, ha_dia: 40, eficiencia: 85 },
  // inicio: vazio = automático (primeira carga cheia); viagens por caminhão por SEMANA
  transporte: { inicio: null, caminhoes: 2, viagens_semana: 14, rolinhos_viagem: 20, eficiencia: 90 },
  algodoeiras: [],
  metas: [], // [{ data, pluma_t }]: pluma beneficiada acumulada até a data (dimensionamento)
  fechamento: {}, // { hvi_dias, fatura_dias, receb_dias, fardos_lote, kg_fardo, lotes_caminhao, caminhoes_dia, regras: { contrato_id: 'lote'|'total' } } (vazio = padrão)
  pivos: {}, // talhao_id → { plantio, colheita, fora } informados no portal (fora: fora da simulação)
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

/**
 * Datas do pivô (talhão): plantio informado no portal ou o da SSCrop; colheita informada, ou plantio + ciclo, ou a
 * data geral. → { plantio, plantio_origem: 'portal'|'sscrop'|null, colheita, colheita_origem: 'informada'|'ciclo'|'geral'|null }
 */
function datasPivo(t, config) {
  const p = ((config && config.pivos) || {})[String(t.talhao_id)] || {};
  const c = (config && config.colheita) || {};
  const plantio = DATA.test(p.plantio || '') ? p.plantio : DATA.test(t.plantio_sscrop || '') ? t.plantio_sscrop : null;
  const plantioOrigem = DATA.test(p.plantio || '') ? 'portal' : plantio ? 'sscrop' : null;
  const ciclo = num(c.ciclo);
  if (DATA.test(p.colheita || '')) return { plantio, plantio_origem: plantioOrigem, colheita: p.colheita, colheita_origem: 'informada' };
  if (plantio && ciclo > 0) return { plantio, plantio_origem: plantioOrigem, colheita: somarDias(plantio, Math.round(ciclo)), colheita_origem: 'ciclo' };
  if (DATA.test(c.inicio || '')) return { plantio, plantio_origem: plantioOrigem, colheita: c.inicio, colheita_origem: 'geral' };
  return { plantio, plantio_origem: plantioOrigem, colheita: null, colheita_origem: null };
}

/** Rolinhos de um pivô: o último sai menor, mas é um Rolinho (arredonda para cima). */
function rolinhosDoPivo(t, pesoRolinho) {
  const peso = num(pesoRolinho) > 0 ? num(pesoRolinho) : PESO_ROLINHO_PADRAO;
  return Math.ceil((Math.max(num(t.producao_caroco), 0) * KG_ARROBA) / peso - 1e-9);
}

/** Capacidades efetivas por dia (já com a eficiência). */
function capacidades(config) {
  const c = config.colheita || {};
  const t = config.transporte || {};
  const colheitaHa = Math.max(num(c.colhedoras), 0) * Math.max(num(c.ha_dia), 0) * pct(c.eficiencia);
  // viagens por caminhão por semana (o que ficou gravado antes como "por dia" vale como por semana)
  const porCaminhao = Math.max(num(t.viagens_semana ?? t.viagens_dia), 0);
  const caminhoes = Math.max(Math.floor(num(t.caminhoes)), 0);
  // viagens inteiras na semana (não existe meia viagem); por dia, a frota ganha 1/7 delas e o que sobra fica para os
  // outros dias da mesma semana, sem passar de ⌈viagens da semana ÷ 7⌉ por caminhão por dia
  const semana = Math.floor(caminhoes * porCaminhao * pct(t.eficiencia) + EPS);
  const maxDia = caminhoes * Math.ceil(porCaminhao / 7 - EPS);
  const porViagem = Math.max(Math.floor(num(t.rolinhos_viagem)), 0);
  return { colheita_ha: colheitaHa, viagens_semana: semana, viagens_dia: semana / 7, viagens_dia_max: maxDia, rolinhos_viagem: porViagem,
    transporte_rolinhos: (semana / 7) * porViagem, transporte_semana: semana * porViagem };
}

/**
 * Simula dia a dia até tudo estar beneficiado (ou MAX_DIAS).
 * talhoes: [{ talhao_id, talhao, area, producao_caroco (@), plantio_sscrop }] (só os marcados no cálculo); cada pivô só
 *   é colhido a partir da data de colheita dele (datasPivo); os prontos são colhidos pela data e, no empate, nesta ordem;
 * rendimentoPluma: % da safra; pesoRolinho: kg de caroço por Rolinho; config: { colheita, transporte, algodoeiras }.
 * algodoeiras: [{ id, nome, capacidade_t (algodão em caroço/dia, em t ou, com capacidade_unidade 'rolinhos', em Rolinhos), eficiencia (%), inicio (data), participacao (%),
 *   patio_max (Rolinhos no pátio; vazio = sem limite), transito (dias até lá; vazio = 1), min_inicio (Rolinhos no pátio para
 *   começar a beneficiar) }]. inicio = início do recebimento.
 */
function simularColheita({ talhoes = [], rendimentoPluma = 0, pesoRolinho = null, config = CONFIG_PADRAO, maxDias = MAX_DIAS } = {}) {
  const peso = num(pesoRolinho) > 0 ? num(pesoRolinho) : PESO_ROLINHO_PADRAO;
  const rp = Math.max(num(rendimentoPluma), 0) / 100;
  const cap = capacidades(config);
  const avisos = [];

  // fila de colheita: kg de caroço por ha de cada talhão, liberado a partir da data de colheita do pivô
  const fila = talhoes.filter((t) => num(t.area) > 0 && num(t.producao_caroco) > 0).map((t, i) => {
    const dp = datasPivo(t, config);
    return { talhao_id: t.talhao_id, talhao: t.talhao, area: num(t.area), resta: num(t.area), ordem: i,
      kg_ha: (num(t.producao_caroco) * KG_ARROBA) / num(t.area), apto: dp.colheita, plantio: dp.plantio, inicio: null, fim: null };
  });
  const semData = fila.filter((t) => !t.apto);
  fila.sort((a, b) => String(a.apto || '9999').localeCompare(String(b.apto || '9999')) || a.ordem - b.ordem);
  const inicio = fila.length && fila[0].apto ? fila[0].apto : null;
  const totalKg = fila.reduce((s, t) => s + t.area * t.kg_ha, 0);

  // algodoeiras válidas; a participação vira peso relativo (soma 100%)
  const algs = (config.algodoeiras || []).map((a, i) => ({
    id: String(a.id || `a${i + 1}`), nome: String(a.nome || `Algodoeira ${i + 1}`).trim() || `Algodoeira ${i + 1}`,
    // capacidade em algodão em caroço por dia: em t ou em Rolinhos (× peso do Rolinho)
    cap_kg: Math.max(num(a.capacidade_t), 0) * (a.capacidade_unidade === 'rolinhos' ? peso : 1000) * pct(a.eficiencia),
    inicio: DATA.test(a.inicio || '') ? a.inicio : null,
    participacao: Math.max(num(a.participacao), 0),
    patio_max: a.patio_max === '' || a.patio_max == null || !(num(a.patio_max) > 0) ? null : num(a.patio_max),
    // dias de viagem da lavoura até a algodoeira (vazio = 1): a carga que sai hoje chega depois disso
    transito: a.transito === '' || a.transito == null || !Number.isFinite(Number(a.transito)) ? 1 : Math.max(Math.round(num(a.transito)), 0),
    em_transito: 0, ultima_chegada: null,
    // Rolinhos no pátio para começar a beneficiar (vazio = começa com o que tiver); depois de começar, não para
    min_inicio: !(num(a.min_inicio) > 0) ? 0 : num(a.min_inicio), benef_iniciado: false, inicio_benef_motivo: null,
    patio_kg: 0, enviado: 0, recebido_kg: 0, beneficiado_kg: 0, pluma_kg: 0,
    primeiro_recebimento: null, primeiro_beneficiamento: null, fim: null,
    pico_patio: 0, pico_patio_data: null, dias_fila: 0, dias_ocioso: 0, ociosa_kg: 0, cap_total_kg: 0,
  }));
  const somaPart = algs.reduce((s, a) => s + a.participacao, 0);
  algs.forEach((a) => { a.cota = somaPart > 0 ? a.participacao / somaPart : 1 / algs.length; });

  const vazio = (motivo) => ({ ok: false, motivo, capacidades: cap, peso_rolinho: peso, dias: [], resumo: null, algodoeiras: [], talhoes: [], avisos });
  if (!fila.length) return vazio('Nenhum pivô com produção estimada selecionado para a simulação.');
  if (semData.length) return vazio(`Sem data de colheita: ${semData.map((t) => t.talhao).join(', ')}. Informe a colheita do pivô, o plantio (com o ciclo) ou a data geral.`);
  if (!inicio) return vazio('Informe a data de colheita dos pivôs.');
  if (!(cap.colheita_ha > 0)) return vazio('Capacidade de colheita zerada: informe colhedoras, ha por dia e eficiência.');
  if (!(cap.viagens_semana > 0 && cap.rolinhos_viagem > 0)) return vazio('Capacidade de transporte zerada: informe caminhões, viagens por semana, Rolinhos por viagem e eficiência.');
  if (!algs.length) return vazio('Cadastre ao menos uma algodoeira.');
  if (!algs.some((a) => a.cap_kg > 0)) return vazio('Nenhuma algodoeira com capacidade de beneficiamento.');
  if (somaPart > 0 && Math.abs(somaPart - 100) > 0.01) avisos.push(`A participação das algodoeiras soma ${Math.round(somaPart * 10) / 10}%; o simulador usa a proporção entre elas.`);
  algs.filter((a) => !(a.cap_kg > 0)).forEach((a) => avisos.push(`${a.nome}: sem capacidade de beneficiamento; o que chegar fica no pátio.`));

  const dias = [];
  let lavoura = 0; // Rolinhos na lavoura (fracionário: o último Rolinho de um talhão pode sair menor)
  let colhidoKg = 0;
  let transportadoTotal = 0;
  let fimColheita = null;
  let fimTransporte = null;
  let primeiroTransporte = null;
  let picoLavoura = 0; let picoLavouraData = null;
  const porViagem = Math.max(cap.rolinhos_viagem, 1);
  const inicioTransporte = DATA.test((config.transporte || {}).inicio || '') ? config.transporte.inicio : null;
  // sugestão: o primeiro dia com uma carga cheia colhida (o caminhão só sai cheio)
  let sugestaoTransporte = null;
  let totalViagens = 0;
  const viagem = []; // cargas na estrada: { chega, id, rolinhos }
  let credito = 0; // viagens da semana ainda não usadas
  const cont = { colheita: 0, transporte: 0, recebimento: 0, beneficiamento: 0 };
  let transpOciosa = 0; let transpCapUsada = 0; let diasTransporte = 0;

  for (let d = 0; d < maxDias; d += 1) {
    const data = somarDias(inicio, d);
    const dia = { data, talhoes: [], colhido_ha: 0, colhido_kg: 0, colhidos: 0, transportados: 0, viagens: 0,
      transporte_ocioso: 0, lavoura: 0, algodoeiras: {}, pluma_kg: 0, beneficiado_kg: 0, gargalos: [] };

    // 1. colheita: a capacidade do dia vai consumindo os pivôs já liberados (pela data de colheita, depois a ordem)
    let haLivre = cap.colheita_ha;
    for (const t of fila) {
      if (haLivre <= EPS) break;
      if (t.resta <= EPS || t.apto > data) continue;
      const ha = Math.min(haLivre, t.resta);
      t.resta -= ha; haLivre -= ha;
      dia.colhido_ha += ha; dia.colhido_kg += ha * t.kg_ha;
      if (!t.inicio) t.inicio = data;
      dia.talhoes.push(t.talhao);
      if (t.resta <= EPS) { t.resta = 0; t.fim = data; }
    }
    dia.aguardando_pivo = haLivre > EPS && fila.some((t) => t.resta > EPS && t.apto > data);
    colhidoKg += dia.colhido_kg;
    dia.colhidos = dia.colhido_kg / peso;
    lavoura += dia.colhidos;
    const colheitaAcabou = fila.every((t) => t.resta <= EPS);
    if (colheitaAcabou && !fimColheita) fimColheita = data;

    // 2. transporte: o caminhão só sai com a carga cheia (Rolinhos por viagem); só depois do fim da colheita sai a
    //    última carga incompleta (com o último Rolinho, menor). Nada sai antes do início do transporte informado.
    let disponivel = Math.floor(lavoura + EPS);
    if (colheitaAcabou && lavoura - disponivel > EPS && lavoura < disponivel + 1) disponivel = lavoura;
    if (!sugestaoTransporte && (colhidoKg / peso >= porViagem - EPS || (colheitaAcabou && colhidoKg > 0))) sugestaoTransporte = data;
    const antesDoInicio = Boolean(inicioTransporte && data < inicioTransporte);
    // pátio livre de cada algodoeira que já recebe (a partir da data de início da operação)
    // a carga só sai se a algodoeira estiver recebendo no dia em que ela chega (hoje + trânsito), com pátio para ela
    // (contando o que já está na estrada para lá)
    const livre = new Map(algs.map((a) => {
      const chega = somarDias(data, a.transito);
      const aberta = !a.inicio || chega >= a.inicio;
      const l = !aberta ? 0 : a.patio_max == null ? Infinity : Math.max(a.patio_max - a.patio_kg / peso - a.em_transito, 0);
      return [a.id, l];
    }));
    const enviados = new Map(algs.map((a) => [a.id, 0]));
    if (d % 7 === 0 || antesDoInicio) credito = 0; // semana nova (do início da colheita) ou antes do início do transporte
    if (!antesDoInicio) credito += cap.viagens_semana / 7;
    const viagensHoje = antesDoInicio ? 0 : Math.min(cap.viagens_dia_max, Math.floor(credito + EPS));
    let viagensLivres = viagensHoje;
    let semDestino = false;
    // carga a carga, para a algodoeira mais atrasada na sua cota que tenha pátio para ela (uma carga vai para uma só)
    while (viagensLivres > 0) {
      const carga = Math.min(porViagem, disponivel - dia.transportados);
      if (carga <= EPS || (carga < porViagem - EPS && !colheitaAcabou)) break;
      const meta = transportadoTotal + carga;
      let alvo = null; let atraso = -Infinity;
      for (const a of algs) {
        if (livre.get(a.id) + EPS < carga) continue;
        const x = a.cota * meta - (a.enviado + enviados.get(a.id));
        if (x > atraso + EPS) { atraso = x; alvo = a; }
      }
      if (!alvo) { semDestino = true; break; }
      enviados.set(alvo.id, enviados.get(alvo.id) + carga);
      livre.set(alvo.id, livre.get(alvo.id) - carga);
      transportadoTotal += carga; dia.transportados += carga; dia.viagens += 1; viagensLivres -= 1;
    }
    totalViagens += dia.viagens;
    credito -= dia.viagens;
    dia.viagens_possiveis = viagensHoje;
    lavoura -= dia.transportados;
    if (lavoura < EPS) lavoura = 0;
    const temCarga = disponivel >= porViagem - EPS || (colheitaAcabou && disponivel > EPS);
    if (!antesDoInicio && (temCarga || dia.transportados > 0)) {
      diasTransporte += 1;
      dia.transporte_ocioso = Math.max(viagensHoje * porViagem - Math.ceil(dia.transportados - EPS), 0);
      transpOciosa += dia.transporte_ocioso; transpCapUsada += viagensHoje * porViagem;
    }
    if (dia.transportados > 0 && !primeiroTransporte) primeiroTransporte = data;
    // na lavoura sem carga cheia ainda (formando a carga) não é gargalo
    dia.formando_carga = lavoura > EPS && lavoura < porViagem - EPS && !colheitaAcabou;
    dia.lavoura = lavoura;
    if (lavoura > picoLavoura + EPS) { picoLavoura = lavoura; picoLavouraData = data; }
    // gargalo entre lavoura e algodoeira: sobrou Rolinho na lavoura e o caminhão foi no limite, ou não havia onde receber
    if (lavoura >= 1 - EPS && !dia.formando_carga) {
      if (antesDoInicio || (dia.viagens >= viagensHoje && !semDestino)) { dia.gargalos.push('transporte'); cont.transporte += 1; } else { dia.gargalos.push('recebimento'); cont.recebimento += 1; }
    }

    // as cargas de hoje vão para a estrada; chegam depois do trânsito de cada algodoeira
    for (const a of algs) {
      const q = enviados.get(a.id);
      if (q > 0) { viagem.push({ chega: somarDias(data, a.transito), id: a.id, rolinhos: q }); a.enviado += q; a.em_transito += q; }
    }

    // 3. recebimento (o que chega hoje) e beneficiamento em cada algodoeira
    let filaAlg = false;
    for (const a of algs) {
      let chegou = 0;
      for (let i = viagem.length - 1; i >= 0; i -= 1) {
        if (viagem[i].id === a.id && viagem[i].chega <= data) { chegou += viagem[i].rolinhos; viagem.splice(i, 1); }
      }
      a.em_transito = Math.max(a.em_transito - chegou, 0);
      if (chegou > 0) a.ultima_chegada = data;
      const kg = chegou * peso;
      a.recebido_kg += kg; a.patio_kg += kg;
      if (chegou > 0 && !a.primeiro_recebimento) a.primeiro_recebimento = data;
      const aberta = !a.inicio || data >= a.inicio;
      // começa a beneficiar quando o pátio junta o mínimo, ou quando não vem mais nada para ela
      if (aberta && !a.benef_iniciado && a.patio_kg > EPS) {
        const naoVemMais = colheitaAcabou && lavoura <= EPS && a.em_transito <= EPS;
        if (a.patio_kg / peso >= a.min_inicio - EPS) { a.benef_iniciado = true; a.inicio_benef_motivo = a.min_inicio > 0 ? 'minimo' : 'chegada'; }
        else if (naoVemMais) { a.benef_iniciado = true; a.inicio_benef_motivo = 'fim'; }
      }
      const capDia = aberta && a.benef_iniciado ? a.cap_kg : 0;
      const formandoMinimo = aberta && !a.benef_iniciado && a.patio_kg > EPS;
      const proc = Math.min(a.patio_kg, capDia);
      a.patio_kg -= proc; if (a.patio_kg < EPS) a.patio_kg = 0;
      a.beneficiado_kg += proc; a.pluma_kg += proc * rp;
      if (proc > 0 && !a.primeiro_beneficiamento) a.primeiro_beneficiamento = data;
      if (proc > 0) a.fim = data;
      // a algodoeira está "na operação" do primeiro recebimento até acabar o volume dela
      const naOperacao = aberta && a.benef_iniciado && (a.patio_kg > EPS || a.beneficiado_kg < a.cota * totalKg - 1);
      if (naOperacao) { a.cap_total_kg += capDia; a.ociosa_kg += capDia - proc; if (capDia - proc > 1) a.dias_ocioso += 1; }
      const naFila = a.benef_iniciado && a.patio_kg > EPS && proc >= capDia - EPS;
      if (naFila) { a.dias_fila += 1; filaAlg = true; }
      if (a.patio_kg / peso > a.pico_patio + EPS) { a.pico_patio = a.patio_kg / peso; a.pico_patio_data = data; }
      dia.algodoeiras[a.id] = { recebidos: chegou, enviados: enviados.get(a.id), em_transito: a.em_transito, recebido_kg: kg, beneficiado_kg: proc, pluma_kg: proc * rp, patio: a.patio_kg / peso, patio_kg: a.patio_kg, ociosa_kg: naOperacao ? capDia - proc : 0, fila: naFila, aberta, formando_minimo: formandoMinimo };
      dia.pluma_kg += proc * rp; dia.beneficiado_kg += proc;
    }
    if (filaAlg) { dia.gargalos.push('beneficiamento'); cont.beneficiamento += 1; }
    // sem fila em lugar nenhum e ainda colhendo: o ritmo é o da colheita (transporte e algodoeira esperam Rolinho)
    if (!dia.gargalos.length && dia.colhido_ha > 0) { dia.gargalos.push('colheita'); cont.colheita += 1; }
    dias.push(dia);

    if (colheitaAcabou && lavoura <= EPS && !fimTransporte) fimTransporte = data;
    if (colheitaAcabou && lavoura <= EPS && !viagem.length && algs.every((a) => a.patio_kg <= EPS)) break;
  }

  // acumulados e fechamento
  let plumaAc = 0; let benefAc = 0; let colhAc = 0; let transpAc = 0;
  for (const d of dias) {
    colhAc += d.colhidos; transpAc += d.transportados; benefAc += d.beneficiado_kg; plumaAc += d.pluma_kg;
    Object.assign(d, { colhidos_ac: colhAc, transportados_ac: transpAc, beneficiado_ac_kg: benefAc, pluma_ac_kg: plumaAc });
  }
  const ultimo = dias[dias.length - 1];
  const terminou = Boolean(fimColheita && fimTransporte && !viagem.length && algs.every((a) => a.patio_kg <= EPS));
  const fimEntrega = algs.map((a) => a.ultima_chegada).filter(Boolean).sort().pop() || null;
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
    talhoes: fila.map((t) => ({ talhao_id: t.talhao_id, talhao: t.talhao, area: t.area, apto: t.apto, plantio: t.plantio, inicio: t.inicio, fim: t.fim,
      atraso: t.inicio && t.apto ? Math.round((Date.parse(t.inicio) - Date.parse(t.apto)) / 864e5) : null,
      rolinhos: Math.ceil((t.area * t.kg_ha) / peso - 1e-9) })),
    algodoeiras: algs.map((a) => ({
      id: a.id, nome: a.nome, cota: a.cota, capacidade_efetiva_t: a.cap_kg / 1000, inicio: a.inicio, transito: a.transito, ultima_chegada: a.ultima_chegada,
      min_inicio: a.min_inicio, inicio_benef_motivo: a.inicio_benef_motivo,
      rolinhos: a.enviado, recebido_t: a.recebido_kg / 1000, beneficiado_t: a.beneficiado_kg / 1000, pluma_t: a.pluma_kg / 1000,
      primeiro_recebimento: a.primeiro_recebimento, primeiro_beneficiamento: a.primeiro_beneficiamento, fim: a.fim,
      pico_patio: a.pico_patio, pico_patio_data: a.pico_patio_data, dias_fila: a.dias_fila, dias_ocioso: a.dias_ocioso,
      ocupacao: a.cap_total_kg > 0 ? 1 - a.ociosa_kg / a.cap_total_kg : null, sobra_patio_t: a.patio_kg / 1000,
    })),
    resumo: {
      inicio, fim_colheita: fimColheita, primeiro_transporte: primeiroTransporte, sugestao_inicio_transporte: sugestaoTransporte,
      inicio_transporte_informado: inicioTransporte, fim_entrega: fimEntrega, viagens: totalViagens, rolinhos_viagem: porViagem, fim_transporte: fimTransporte, fim_beneficiamento: fimBenef,
      dias: dias.length, rolinhos: fila.reduce((s, t) => s + Math.ceil((t.area * t.kg_ha) / peso - 1e-9), 0), caroco_t: kgTotal / 1000,
      beneficiado_t: ultimo ? ultimo.beneficiado_ac_kg / 1000 : 0, pluma_t: ultimo ? ultimo.pluma_ac_kg / 1000 : 0,
      pico_lavoura: picoLavoura, pico_lavoura_data: picoLavouraData,
      dias_gargalo: cont, gargalo_principal: principal && principal[1] > 0 ? principal[0] : null,
      ocupacao_transporte: transpCapUsada > 0 ? 1 - transpOciosa / transpCapUsada : null, dias_transporte: diasTransporte,
    },
  };
}

/**
 * Só a colheita (datas de cada pivô), sem depender de transporte e algodoeiras: o ritmo da colheita não muda com o
 * que vem depois (o Rolinho espera na lavoura). Serve para o cronograma antes de o resto estar preenchido.
 */
function simularSoColheita({ talhoes = [], pesoRolinho = null, config = CONFIG_PADRAO } = {}) {
  const livre = { ...config, transporte: { caminhoes: 1e6, viagens_semana: 7, rolinhos_viagem: 1, eficiencia: 100 },
    algodoeiras: [{ id: 'x', nome: 'x', capacidade_t: 1e9, eficiencia: 100, inicio: null, participacao: 100, transito: 0 }] };
  return simularColheita({ talhoes, rendimentoPluma: 0, pesoRolinho, config: livre });
}

/** Sugestão de início do transporte: o primeiro dia com uma carga cheia colhida (ou o fim da colheita, se não chega a uma). */
function sugerirInicioTransporte(sim, rolinhosViagem) {
  if (!sim || !sim.ok) return null;
  const carga = Math.max(num(rolinhosViagem), 1);
  let ac = 0;
  for (const d of sim.dias) { ac += d.colhidos; if (ac >= carga - EPS) return d.data; }
  return sim.resumo.fim_colheita;
}

/** Menor inteiro em [1, max] para o qual ok(n) é verdadeiro (ok cresce com n); null se nem max serve. */
function menorQueServe(ok, max) {
  if (!ok(max)) return null;
  let lo = 1; let hi = max;
  while (lo < hi) { const m = Math.floor((lo + hi) / 2); if (ok(m)) hi = m; else lo = m + 1; }
  return lo;
}

/**
 * Dimensionamento pelas metas de pluma beneficiada ([{ data, pluma_t }], acumulado até a data). Mantém os demais
 * parâmetros e procura, nesta ordem: o mínimo de colhedoras (com transporte sem limite), o aumento de capacidade das
 * algodoeiras se nem assim der (todas na mesma proporção), e o mínimo de caminhões com essas colhedoras.
 * → { atual: [{ data, meta_t, pluma_t, ok }], possivel, motivo, colhedoras, caminhoes, fator_algodoeiras, capacidade_t }
 */
function dimensionarMetas({ talhoes = [], rendimentoPluma = 0, pesoRolinho = null, config = CONFIG_PADRAO, maxColhedoras = 60, maxCaminhoes = 300 } = {}) {
  const metas = (config.metas || []).filter((m) => DATA.test(m.data || '') && num(m.pluma_t) > 0).sort((a, b) => a.data.localeCompare(b.data));
  if (!metas.length) return null;
  const rodar = (cfg) => simularColheita({ talhoes, rendimentoPluma, pesoRolinho, config: cfg });
  const atingido = (sim) => metas.map((m) => ({ data: m.data, meta_t: num(m.pluma_t), pluma_t: plumaAte(sim, m.data) / 1000 }));
  const cumpre = (sim) => sim.ok && atingido(sim).every((x) => x.pluma_t >= x.meta_t - 1e-6);
  const simAtual = rodar(config);
  const r = { atual: simAtual.ok ? atingido(simAtual).map((x) => ({ ...x, ok: x.pluma_t >= x.meta_t - 1e-6 })) : [],
    cumpre_hoje: cumpre(simAtual), colhedoras: null, caminhoes: null, fator_algodoeiras: 1, capacidade_t: null, possivel: true, motivo: null };
  if (!simAtual.ok) return { ...r, possivel: false, motivo: simAtual.motivo.replace(/\.$/, '') };
  const total = simAtual.resumo.pluma_t;
  const alem = metas.find((m) => num(m.pluma_t) > total + 1e-6);
  if (alem) return { ...r, possivel: false, motivo: `a produção estimada dos pivôs selecionados dá ${Math.round(total)} t de pluma, menos que a meta de ${num(alem.pluma_t)} t` };
  const cfgCom = ({ col, cam, fator = 1 }) => ({ ...config,
    colheita: { ...config.colheita, colhedoras: col },
    transporte: { ...config.transporte, caminhoes: cam, inicio: null },
    algodoeiras: (config.algodoeiras || []).map((a) => ({ ...a, capacidade_t: num(a.capacidade_t) * fator })) });
  // colhedoras, com caminhões à vontade e algodoeiras como estão
  let fator = 1;
  let col = menorQueServe((n) => cumpre(rodar(cfgCom({ col: n, cam: maxCaminhoes }))), maxColhedoras);
  if (!col) {
    // nem com colheita e transporte à vontade: falta algodoeira (capacidade, início do recebimento ou mínimo)
    const k = menorQueServe((x) => cumpre(rodar(cfgCom({ col: maxColhedoras, cam: maxCaminhoes, fator: 1 + x * 0.05 }))), 400);
    if (!k) return { ...r, possivel: false, motivo: 'nem aumentando as algodoeiras: confira o início do recebimento, o mínimo para beneficiar e as datas de colheita dos pivôs' };
    fator = 1 + k * 0.05;
    col = menorQueServe((n) => cumpre(rodar(cfgCom({ col: n, cam: maxCaminhoes, fator }))), maxColhedoras);
  }
  const cam = menorQueServe((m) => cumpre(rodar(cfgCom({ col, cam: m, fator }))), maxCaminhoes);
  const sim = rodar(cfgCom({ col, cam, fator }));
  return { ...r, colhedoras: { n: col, atual: num(config.colheita.colhedoras) }, caminhoes: { n: cam, atual: num(config.transporte.caminhoes) },
    fator_algodoeiras: fator, capacidade_t: fator > 1 ? (config.algodoeiras || []).map((a) => ({ id: a.id, nome: a.nome, atual: num(a.capacidade_t), necessaria: Math.ceil(num(a.capacidade_t) * fator), unidade: a.capacidade_unidade === 'rolinhos' ? 'Rolinhos' : 't' })) : null,
    com_sugestao: atingido(sim) };
}

/** O pivô está na simulação? Marcado na Gestão do algodão: sim, salvo "fora"; desmarcado lá: só com "dentro". */
function naSimulacao(t, config) {
  const p = ((config && config.pivos) || {})[String(t.talhao_id)] || {};
  return t.incluido === false ? p.dentro === true : !p.fora;
}

/** Configuração gravada completada com o padrão (o que falta fica como no CONFIG_PADRAO). */
function completarConfig(c) {
  const x = c || {};
  return { colheita: { ...CONFIG_PADRAO.colheita, ...(x.colheita || {}) }, transporte: { ...CONFIG_PADRAO.transporte, ...(x.transporte || {}) },
    algodoeiras: x.algodoeiras || [], pivos: x.pivos || {}, metas: x.metas || [], fechamento: x.fechamento || {} };
}

/** Prazos do fechamento com os contratos: HVI antes do embarque, faturamento após o início do embarque, recebimento após o faturamento. */
// lote de pluma: 130 fardos de 200 kg (26 t), 1 lote por caminhão; caminhões de pluma carregados por dia (todos os contratos)
// embarque: 'casamento' (a partir do mês planejado no casamento) ou 'prazo' (a partir do início do prazo do contrato)
const FECHAMENTO_PADRAO = { hvi_dias: 15, fatura_dias: 0, receb_dias: 8, fardos_lote: 130, kg_fardo: 200, lotes_caminhao: 1, caminhoes_dia: 2, embarque: 'casamento' };

/** Regra de recebimento pela condição de pagamento do contrato: "100%" → depois do último caminhão; senão, por caminhão. */
const regraPadrao = (pagamento) => (/100\s*%|total|integral/i.test(String(pagamento || '')) ? 'total' : 'lote');

/** Pluma do contrato em kg (unidade da SSCrop: @, kg ou t); outra unidade: null. */
function kgDoContrato(c) {
  const q = num(c.a_entregar);
  const u = String(c.unidade || '').trim().toLowerCase();
  if (u === '@' || /arroba/.test(u)) return q * KG_ARROBA;
  if (u === 'kg' || /quilo/.test(u)) return q;
  if (u === 't' || /^ton/.test(u)) return q * 1000;
  return null;
}

const ultimoDiaMes = (mes) => { const [a, m] = mes.split('-').map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };
const diasEntre = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);

/**
 * Fechamento da simulação com os contratos de pluma, por carregamento. Cada contrato (ou parte, quando dividido por mês
 * na Gestão do algodão) vira lotes (fardos_lote × kg_fardo; o último pode ser menor), um caminhão leva lotes_caminhao
 * lotes. Os contratos são atendidos em ordem de embarque pela pluma acumulada da simulação: cada lote fica pronto no
 * dia em que a pluma acumulada cobre ele e os anteriores. Um lote embarca a partir do início do embarque do contrato,
 * com os HVI entregues hvi_dias antes (pronto + hvi_dias), até caminhoes_dia caminhões por dia (todos os contratos;
 * vazio ou 0 = sem limite). Faturamento = embarque + fatura_dias, por caminhão. Recebimento: 'lote' (receb_dias depois
 * de cada faturamento) ou 'total' (depois do último caminhão do contrato; padrão quando o pagamento fala em 100%).
 * contratos: os da Gestão do algodão ({ id, documento, cliente, produto, unidade, a_entregar, a_receber, moeda, mes,
 * partes, prazo: { de, ate, pagamento } }). Produto de caroço fica fora.
 */
function fecharContratos({ sim, contratos = [], config = CONFIG_PADRAO } = {}) {
  const fx = (config && config.fechamento) || {};
  const f = { ...FECHAMENTO_PADRAO };
  for (const k of Object.keys(FECHAMENTO_PADRAO)) if (k !== 'embarque' && fx[k] != null && fx[k] !== '' && Number.isFinite(Number(fx[k]))) f[k] = Number(fx[k]);
  if (fx.embarque === 'prazo') f.embarque = 'prazo';
  const regras = fx.regras && typeof fx.regras === 'object' ? fx.regras : {};
  const loteKg = Math.max(1, f.fardos_lote * f.kg_fardo) || 26000;
  const porCaminhao = Math.max(1, Math.round(f.lotes_caminhao) || 1);
  const limiteDia = f.caminhoes_dia > 0 ? Math.floor(f.caminhoes_dia) * porCaminhao : Infinity; // lotes por dia
  const linhas = []; const semUnidade = [];
  for (const c of contratos) {
    if (/caro/i.test(String(c.produto || '')) && !/pluma/i.test(String(c.produto || ''))) continue;
    const kg = kgDoContrato(c);
    if (kg == null) { semUnidade.push(c.documento || String(c.id)); continue; }
    if (!(kg > 0)) continue;
    const prazo = c.prazo || {};
    const partes = Array.isArray(c.partes) && c.partes.length ? c.partes : [{ mes: c.mes, fracao: 1 }];
    const regraInformada = regras[String(c.id)] === 'lote' || regras[String(c.id)] === 'total' ? regras[String(c.id)] : null;
    partes.forEach((p, i) => {
      const fr = num(p.fracao, 1);
      const mes = p.mes || c.mes || null;
      const dividido = partes.length > 1;
      // início do embarque: pelo mês do casamento (padrão: o planejado na Gestão do algodão; nunca antes do prazo do
      // contrato) ou só pelo prazo do contrato; parte dividida começa no 1º dia do mês dela
      let inicio = prazo.de || (mes ? `${mes}-01` : null);
      if ((dividido || f.embarque !== 'prazo') && mes && (!inicio || `${mes}-01` > inicio)) inicio = `${mes}-01`;
      // fim: o do prazo do contrato; parte num mês depois dele (dividida na Gestão do algodão) vai até o fim do mês dela
      let fim = prazo.ate || (mes ? ultimoDiaMes(mes) : null);
      if (fim && inicio && fim < inicio) fim = ultimoDiaMes(inicio.slice(0, 7));
      // parte do contrato em US$ fixada em R$ (fixacao_brl da Gestão do algodão): entra em R$ (US$ × câmbio fixado)
      const valor = num(c.a_receber) * fr;
      const fxb = c.moeda === 'US$' && c.fixacao_brl && num(c.fixacao_brl.fracao) > 0 && num(c.fixacao_brl.cambio) > 0 ? c.fixacao_brl : null;
      const valores = fxb ? { 'US$': valor * (1 - Math.min(1, num(fxb.fracao))), 'R$': valor * Math.min(1, num(fxb.fracao)) * num(fxb.cambio) } : { [c.moeda || '']: valor };
      linhas.push({ contrato_id: Number(c.id), parte: i, partes: partes.length, documento: c.documento || '', cliente: c.cliente || '',
        kg: kg * fr, valor, valores, fixado_brl: fxb ? { fracao: Math.min(1, num(fxb.fracao)), cambio: num(fxb.cambio) } : null, moeda: c.moeda || '', mes_casamento: mes, embarque_inicio: inicio, embarque_fim: fim,
        sem_prazo: !prazo.de, pagamento: prazo.pagamento || null,
        regra: regraInformada || regraPadrao(prazo.pagamento), regra_informada: Boolean(regraInformada) });
    });
  }
  linhas.sort((a, b) => String(a.embarque_inicio || '9999').localeCompare(String(b.embarque_inicio || '9999')) || a.contrato_id - b.contrato_id || a.parte - b.parte);
  const dias = sim && sim.ok ? sim.dias : [];
  let k = 0; // dias são em ordem e os acumulados crescem: busca andando para a frente
  const pronto = (kgAc) => { while (k < dias.length && dias[k].pluma_ac_kg < kgAc - 1e-3) k += 1; return k < dias.length ? dias[k].data : null; };
  // lotes de todos os contratos, na ordem de atendimento
  const lotes = [];
  let ac = 0;
  for (const [li, l] of linhas.entries()) {
    const n = Math.max(1, Math.ceil(l.kg / loteKg - 1e-9));
    l.lotes = n; l.lote_kg = loteKg;
    for (let j = 0; j < n; j += 1) {
      const kgLote = j < n - 1 ? loteKg : l.kg - loteKg * (n - 1);
      ac += kgLote;
      const pr = pronto(ac);
      lotes.push({ li, kg: kgLote, pronto: pr, liberado: pr && l.embarque_inicio ? [l.embarque_inicio, somarDias(pr, f.hvi_dias)].sort()[1] : null, embarque: null });
    }
    l.acumulado_kg = ac;
  }
  // carregamento: a cada dia, os lotes liberados em ordem de atendimento, até o limite de caminhões do dia
  const pendentes = lotes.filter((x) => x.liberado);
  if (pendentes.length) {
    let dia = pendentes.reduce((m, x) => (x.liberado < m ? x.liberado : m), pendentes[0].liberado);
    let resta = pendentes.slice();
    for (let guarda = 0; resta.length && guarda < 3 * 366; guarda += 1) {
      let cabe = limiteDia;
      const fica = [];
      for (const x of resta) { if (cabe > 0 && x.liberado <= dia) { x.embarque = dia; cabe -= 1; } else fica.push(x); }
      resta = fica;
      if (resta.length) {
        // sem nada liberado até o próximo dia útil da fila: pula direto para o próximo liberado
        const prox = resta.reduce((m, x) => (x.liberado < m ? x.liberado : m), resta[0].liberado);
        dia = prox > dia ? prox : somarDias(dia, 1);
      }
    }
  }
  for (const [li, l] of linhas.entries()) {
    const ls = lotes.filter((x) => x.li === li);
    const emb = ls.filter((x) => x.embarque);
    l.pronto_primeiro = ls[0].pronto; l.pronto = ls[ls.length - 1].pronto; // 1º lote e o contrato todo
    l.hvi_ate = l.embarque_inicio ? somarDias(l.embarque_inicio, -f.hvi_dias) : null;
    l.folga = l.pronto_primeiro && l.hvi_ate ? diasEntre(l.pronto_primeiro, l.hvi_ate) : null; // 1º lote: dias de sobra (negativo: atraso)
    l.ok = l.folga != null && l.folga >= 0;
    l.lotes_embarcados = emb.length;
    l.caminhoes = Math.ceil(ls.length / porCaminhao);
    l.completo = emb.length === ls.length;
    l.embarque = emb.length ? emb[0].embarque : null;
    l.embarque_ultimo = l.completo ? emb[emb.length - 1].embarque : null;
    l.fora_do_prazo = Boolean(l.embarque_fim && ((l.embarque_ultimo && l.embarque_ultimo > l.embarque_fim) || (l.embarque && l.embarque > l.embarque_fim)));
    l.faturamento = l.embarque ? somarDias(l.embarque, f.fatura_dias) : null;
    l.faturamento_ultimo = l.embarque_ultimo ? somarDias(l.embarque_ultimo, f.fatura_dias) : null;
    // recebimentos: por caminhão (cada faturamento) ou tudo depois do último caminhão
    const rec = new Map();
    const somarRec = (data, kg) => {
      const r = rec.get(data) || { data, kg: 0, valor: 0, valores: {} };
      const fr = l.kg > 0 ? kg / l.kg : 0;
      r.kg += kg; r.valor += l.valor * fr;
      for (const [m, v] of Object.entries(l.valores)) r.valores[m] = (r.valores[m] || 0) + v * fr;
      rec.set(data, r);
    };
    if (l.regra === 'total') { if (l.faturamento_ultimo) somarRec(somarDias(l.faturamento_ultimo, f.receb_dias), l.kg); }
    else for (const x of emb) somarRec(somarDias(somarDias(x.embarque, f.fatura_dias), f.receb_dias), x.kg);
    l.recebimentos = [...rec.values()].sort((a, b) => a.data.localeCompare(b.data)).map((r) => ({ ...r, mes: r.data.slice(0, 7) }));
    l.recebimento = l.recebimentos.length ? l.recebimentos[0].data : null;
    l.recebimento_ultimo = l.completo && l.recebimentos.length ? l.recebimentos[l.recebimentos.length - 1].data : null;
    l.recebido_kg = l.recebimentos.reduce((t, r) => t + r.kg, 0);
    l.mes_recebimento = l.recebimento ? l.recebimento.slice(0, 7) : null;
    l.mes_diferente = Boolean(l.mes_casamento && l.recebimentos.some((r) => r.mes !== l.mes_casamento));
  }
  // recebimentos por mês (pela simulação e pelo casamento), por moeda
  const meses = {};
  const somar = (mes, moeda, v, campo) => { if (!mes) return; meses[mes] = meses[mes] || { mes, simulado: {}, casamento: {} }; meses[mes][campo][moeda] = (meses[mes][campo][moeda] || 0) + v; };
  for (const l of linhas) {
    for (const r of l.recebimentos) for (const [m, v] of Object.entries(r.valores)) somar(r.mes, m, v, 'simulado');
    for (const [m, v] of Object.entries(l.valores)) somar(l.mes_casamento, m, v, 'casamento');
  }
  const vendidoKg = ac; const plumaKg = sim && sim.ok ? sim.resumo.pluma_t * 1000 : 0;
  return { parametros: { ...f, lote_kg: loteKg }, linhas, sem_unidade: semUnidade, meses: Object.values(meses).sort((a, b) => a.mes.localeCompare(b.mes)),
    resumo: { vendido_t: vendidoKg / 1000, pluma_t: plumaKg / 1000, sobra_t: (plumaKg - vendidoKg) / 1000, contratos: linhas.length,
      lotes: lotes.length, caminhoes: linhas.reduce((t, l) => t + l.caminhoes, 0),
      no_prazo: linhas.filter((l) => l.ok).length, atrasados: linhas.filter((l) => l.pronto_primeiro && !l.ok).length, sem_pluma: linhas.filter((l) => !l.pronto).length,
      fora_do_prazo: linhas.filter((l) => l.fora_do_prazo).length, mes_diferente: linhas.filter((l) => l.mes_diferente).length } };
}

/** Metas de pluma a partir do fechamento: a pluma acumulada de cada contrato até o prazo dos HVI (no máximo 20). */
function metasDosContratos(fech) {
  const porData = new Map();
  for (const l of (fech && fech.linhas) || []) if (l.hvi_ate) porData.set(l.hvi_ate, Math.max(porData.get(l.hvi_ate) || 0, l.acumulado_kg));
  return [...porData.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(0, 20).map(([data, kg]) => ({ data, pluma_t: Math.round(kg / 100) / 10 }));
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
  const colheita = { inicio: c.inicio && DATA.test(c.inicio) ? c.inicio : null, ciclo: n(c.ciclo, 0, 400), colhedoras: n(c.colhedoras, 0, 100), ha_dia: n(c.ha_dia, 0, 2000), eficiencia: n(c.eficiencia, 0, 100) };
  const transporte = { inicio: t.inicio && DATA.test(t.inicio) ? t.inicio : null, caminhoes: n(t.caminhoes, 0, 500), viagens_semana: n(t.viagens_semana ?? t.viagens_dia, 0, 700),
    rolinhos_viagem: n(t.rolinhos_viagem, 0, 100), eficiencia: n(t.eficiencia, 0, 100) };
  if (!Array.isArray(x.algodoeiras || []) || (x.algodoeiras || []).length > 20) return { erro: 'Algodoeiras inválidas (no máximo 20).' };
  const algodoeiras = (x.algodoeiras || []).map((a, i) => ({
    id: String((a && a.id) || `a${i + 1}`).slice(0, 40), nome: String((a && a.nome) || '').trim().slice(0, 120),
    capacidade_t: n(a && a.capacidade_t, 0, 100000), capacidade_unidade: a && a.capacidade_unidade === 'rolinhos' ? 'rolinhos' : 't', eficiencia: n(a && a.eficiencia, 0, 100),
    inicio: a && a.inicio && DATA.test(a.inicio) ? a.inicio : null, participacao: n(a && a.participacao, 0, 100),
    patio_max: n(a && a.patio_max, 0, 1000000), transito: n(a && a.transito, 0, 30), min_inicio: n(a && a.min_inicio, 0, 1000000),
  }));
  const ruins = [...Object.values(colheita), ...Object.values(transporte), ...algodoeiras.flatMap((a) => Object.values(a))].some((v) => Number.isNaN(v));
  if (ruins) return { erro: 'Valores fora do intervalo (eficiência e participação: 0 a 100%).' };
  if (algodoeiras.some((a) => !a.nome)) return { erro: 'Informe o nome de cada algodoeira.' };
  const pivos = {};
  const entradas = Object.entries(x.pivos && typeof x.pivos === 'object' ? x.pivos : {});
  if (entradas.length > 3000) return { erro: 'Pivôs demais.' };
  for (const [id, v] of entradas) {
    if (!/^\d+$/.test(id) || !v || typeof v !== 'object') continue;
    // fora: pivô desmarcado só na simulação (a Gestão do algodão não muda)
    const p = { plantio: DATA.test(v.plantio || '') ? v.plantio : null, colheita: DATA.test(v.colheita || '') ? v.colheita : null };
    if (v.fora === true) p.fora = true;
    if (v.dentro === true) p.dentro = true; // desmarcado na Gestão do algodão, mas na simulação
    if (p.plantio || p.colheita || p.fora || p.dentro) pivos[id] = p;
  }
  if (Array.isArray(x.metas) && x.metas.length > 20) return { erro: 'No máximo 20 metas.' };
  const metas = (Array.isArray(x.metas) ? x.metas : []).map((m) => ({ data: m && DATA.test(m.data || '') ? m.data : null, pluma_t: n(m && m.pluma_t, 0, 1000000) }));
  if (metas.some((m) => Number.isNaN(m.pluma_t))) return { erro: 'Meta de pluma inválida.' };
  const fx = x.fechamento && typeof x.fechamento === 'object' ? x.fechamento : {};
  const fechamento = { hvi_dias: n(fx.hvi_dias, 0, 180), fatura_dias: n(fx.fatura_dias, 0, 365), receb_dias: n(fx.receb_dias, 0, 365),
    fardos_lote: n(fx.fardos_lote, 1, 10000), kg_fardo: n(fx.kg_fardo, 1, 2000), lotes_caminhao: n(fx.lotes_caminhao, 1, 20), caminhoes_dia: n(fx.caminhoes_dia, 0, 1000) };
  if (Object.values(fechamento).some((v) => Number.isNaN(v))) return { erro: 'Parâmetros do fechamento inválidos (HVI: 0 a 180 dias; faturamento e recebimento: 0 a 365; lote, fardo e caminhões acima de zero).' };
  const regras = {};
  for (const [id, v] of Object.entries(fx.regras && typeof fx.regras === 'object' ? fx.regras : {}).slice(0, 500)) if (/^\d+$/.test(id) && (v === 'lote' || v === 'total')) regras[id] = v;
  if (Object.keys(regras).length) fechamento.regras = regras;
  if (fx.embarque === 'prazo') fechamento.embarque = 'prazo';
  return { config: { colheita, transporte, algodoeiras, pivos, metas, fechamento } };
}

module.exports = { naSimulacao, completarConfig, fecharContratos, metasDosContratos, FECHAMENTO_PADRAO, simularColheita, simularSoColheita, dimensionarMetas, sugerirInicioTransporte, rolinhosDoPivo, datasPivo, plumaAte, validarConfig, capacidades, somarDias, CONFIG_PADRAO, PESO_ROLINHO_PADRAO, MAX_DIAS };
