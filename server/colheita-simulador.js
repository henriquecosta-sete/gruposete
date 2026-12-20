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
  prazos: { colheita: null, entrega: null }, // colher até / entregar na algodoeira até (dimensionamento)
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
 * Dimensionamento pelos prazos: o mínimo de colhedoras para colher até prazos.colheita e o mínimo de caminhões para
 * entregar (último Rolinho na algodoeira) até prazos.entrega, mantendo os demais parâmetros (ha por colhedora,
 * eficiências, viagens por semana, Rolinhos por viagem, algodoeiras). Os caminhões contam com as colhedoras sugeridas
 * (quando há prazo de colheita) ou as informadas. Sem algodoeira cadastrada, a entrega não espera recebimento.
 */
function dimensionar({ talhoes = [], rendimentoPluma = 0, pesoRolinho = null, config = CONFIG_PADRAO, maxColhedoras = 60, maxCaminhoes = 300 } = {}) {
  const prazos = config.prazos || {};
  const r = { colhedoras: null, caminhoes: null };
  const comCol = (n) => ({ ...config, colheita: { ...config.colheita, colhedoras: n } });
  const ultimoPronto = () => {
    const base = simularSoColheita({ talhoes, pesoRolinho, config: comCol(maxColhedoras) });
    if (!base.ok) return null;
    return base.talhoes.slice().sort((a, b) => String(b.apto).localeCompare(String(a.apto)))[0];
  };
  let colUsadas = num(config.colheita && config.colheita.colhedoras);
  // sem dados para simular a colheita (pivô sem data, ha por dia zerado...): o motivo é esse
  const teste = simularSoColheita({ talhoes, pesoRolinho, config: comCol(Math.max(colUsadas, 1)) });
  if (!teste.ok) {
    const motivo = teste.motivo.replace(/\.$/, '');
    if (DATA.test(prazos.colheita || '')) r.colhedoras = { possivel: false, prazo: prazos.colheita, atual: colUsadas, motivo };
    if (DATA.test(prazos.entrega || '')) r.caminhoes = { possivel: false, prazo: prazos.entrega, atual: num(config.transporte && config.transporte.caminhoes), colhedoras: colUsadas, motivo };
    return r;
  }
  if (DATA.test(prazos.colheita || '')) {
    const fim = (n) => { const x = simularSoColheita({ talhoes, pesoRolinho, config: comCol(n) }); return x.ok ? x.resumo.fim_colheita : null; };
    const n = menorQueServe((k) => { const f = fim(k); return Boolean(f && f <= prazos.colheita); }, maxColhedoras);
    if (n) { r.colhedoras = { possivel: true, n, fim: fim(n), atual: colUsadas, prazo: prazos.colheita }; colUsadas = n; } else {
      const u = ultimoPronto();
      r.colhedoras = { possivel: false, prazo: prazos.colheita, atual: colUsadas,
        motivo: u && u.apto > prazos.colheita ? `${u.talhao} só fica pronto em ${u.apto.split('-').reverse().join('/')}` : `nem com ${maxColhedoras} colhedoras` };
    }
  }
  if (DATA.test(prazos.entrega || '')) {
    const semAlg = !(config.algodoeiras || []).length;
    const cfg = (m) => ({ ...comCol(colUsadas), transporte: { ...config.transporte, caminhoes: m },
      algodoeiras: semAlg ? [{ id: 'x', nome: 'x', capacidade_t: 1e9, eficiencia: 100, inicio: null, participacao: 100, transito: 0 }] : config.algodoeiras });
    const fim = (m) => { const x = simularColheita({ talhoes, rendimentoPluma, pesoRolinho, config: cfg(m) }); return x.ok ? x.resumo.fim_entrega : null; };
    const m = menorQueServe((k) => { const f = fim(k); return Boolean(f && f <= prazos.entrega); }, maxCaminhoes);
    const atual = num(config.transporte && config.transporte.caminhoes);
    const teste2 = simularColheita({ talhoes, rendimentoPluma, pesoRolinho, config: cfg(maxCaminhoes) });
    if (!teste2.ok) r.caminhoes = { possivel: false, prazo: prazos.entrega, atual, colhedoras: colUsadas, motivo: teste2.motivo.replace(/\.$/, '') };
    else if (m) r.caminhoes = { possivel: true, n: m, fim: fim(m), atual, prazo: prazos.entrega, colhedoras: colUsadas, sem_algodoeira: semAlg };
    else {
      const col = simularSoColheita({ talhoes, pesoRolinho, config: comCol(colUsadas) });
      const motivo = col.ok && col.resumo.fim_colheita > prazos.entrega ? `a colheita só termina em ${col.resumo.fim_colheita.split('-').reverse().join('/')}`
        : `nem com ${maxCaminhoes} caminhões: o limite está na algodoeira (início, pátio ou capacidade)`;
      r.caminhoes = { possivel: false, prazo: prazos.entrega, atual, colhedoras: colUsadas, motivo };
    }
  }
  return r;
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
    if (p.plantio || p.colheita || p.fora) pivos[id] = p;
  }
  const pz = x.prazos && typeof x.prazos === 'object' ? x.prazos : {};
  const prazos = { colheita: DATA.test(pz.colheita || '') ? pz.colheita : null, entrega: DATA.test(pz.entrega || '') ? pz.entrega : null };
  return { config: { colheita, transporte, algodoeiras, pivos, prazos } };
}

module.exports = { simularColheita, simularSoColheita, dimensionar, sugerirInicioTransporte, rolinhosDoPivo, datasPivo, plumaAte, validarConfig, capacidades, somarDias, CONFIG_PADRAO, PESO_ROLINHO_PADRAO, MAX_DIAS };
