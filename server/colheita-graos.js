'use strict';
/**
 * Simulação da colheita de grãos (soja, milho, feijão, sorgo) — Contratos › aba "Simulação dos grãos".
 *
 * Linha do tempo diária, de segunda a domingo:
 *   colheita (ha/dia × sc/ha de cada talhão) → caminhão → armazém (recepção sc/dia, capacidade sc) → contrato
 *                                                      └──────────────► direto da lavoura para o contrato
 * Diferente do algodão, o grão não espera na lavoura: sem caminhão ou sem destino, a colhedora para no dia.
 *
 * Regras de cada dia, nesta ordem:
 *  1. Contrato perto do prazo (até `antecedencia` dias da data final de entrega) recebe primeiro do armazém.
 *  2. Colheita: vai para o armazém enquanto o estoque estiver abaixo do limite (% da capacidade); acima dele, vai
 *     direto para o contrato de prazo mais próximo. Sem contrato para receber, completa o armazém até 100%.
 *  3. O caminhão que sobra leva do armazém para os contratos (prazo mais próximo primeiro).
 * A frota é uma só ("todos fazem tudo"): a viagem ao armazém e a viagem ao cliente gastam frações diferentes do dia
 * do caminhão (viagens por dia de cada uma).
 *
 * Recebimento de cada contrato: "total" (todo o valor quando termina a entrega, mais o prazo) ou "parcial" (o que foi
 * entregue em cada dia, mais o prazo). Valor = sacas × preço do contrato, na moeda do contrato.
 *
 * Funções puras: a tela recalcula na hora com estas mesmas funções.
 */

const MAX_DIAS = 400;
const EPS = 1e-6;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

const CONFIG_PADRAO = {
  // inicio: data geral para talhões sem data; ciclo: dias do plantio à colheita; produtividade: sc/ha padrão
  colheita: { inicio: null, ciclo: 120, colhedoras: 2, ha_dia: 60, eficiencia: 85, produtividade: 65 },
  // viagens por caminhão por dia: ao armazém (perto) e ao cliente (longe)
  transporte: { caminhoes: 6, sc_viagem: 600, viagens_armazem: 4, viagens_cliente: 1, eficiencia: 90 },
  armazens: [], // [{ id, nome, capacidade (sc), recepcao e expedicao (sc/dia; vazio = sem limite), estoque (sc no início) }]
  armazem_limite: 90, // % da capacidade: acima disso a colheita vai direto para o contrato
  antecedencia: 10, // dias antes do prazo em que o contrato passa na frente da colheita
  recebimento: { regra: 'total', prazo: 0 },
  contratos: {}, // id → { entrega_ate, regra, prazo, fora }
  pivos: {}, // talhao_id → { plantio, colheita, sc_ha, fora }
  ciclos: {}, // variedade → dias do plantio à colheita (vazio = o ciclo geral de colheita.ciclo)
};

const num = (v, padrao = 0) => (v == null || v === '' || !Number.isFinite(Number(v)) ? padrao : Number(v));
const pct = (v) => (v == null || v === '' ? 1 : Math.min(Math.max(num(v, 100), 0), 100) / 100);

function somarDias(data, n) {
  const [a, m, d] = data.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
}
const diasEntre = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);

function completarConfig(c) {
  const x = c || {};
  return {
    ...CONFIG_PADRAO, ...x,
    colheita: { ...CONFIG_PADRAO.colheita, ...(x.colheita || {}) },
    transporte: { ...CONFIG_PADRAO.transporte, ...(x.transporte || {}) },
    recebimento: { ...CONFIG_PADRAO.recebimento, ...(x.recebimento || {}) },
    armazens: Array.isArray(x.armazens) ? x.armazens : [],
    contratos: x.contratos || {},
    pivos: x.pivos || {},
    ciclos: x.ciclos || {},
  };
}

/** Ciclo do talhão: o da variedade (a primeira do talhão que tiver ciclo próprio) ou o geral. */
function cicloTalhao(t, config) {
  const ciclos = config.ciclos || {};
  for (const v of t.variedades || []) if (num(ciclos[v]) > 0) return { dias: Math.round(num(ciclos[v])), variedade: v };
  return { dias: Math.round(num((config.colheita || {}).ciclo)), variedade: null };
}

/** Datas do talhão: colheita informada, plantio (portal ou SSCrop) + ciclo, ou a data geral. */
function datasTalhao(t, config) {
  const p = (config.pivos || {})[String(t.talhao_id)] || {};
  const c = config.colheita || {};
  const plantio = DATA.test(p.plantio || '') ? p.plantio : DATA.test(t.plantio_sscrop || '') ? t.plantio_sscrop : null;
  const plantio_origem = DATA.test(p.plantio || '') ? 'portal' : plantio ? 'sscrop' : null;
  if (DATA.test(p.colheita || '')) return { plantio, plantio_origem, colheita: p.colheita, colheita_origem: 'informada' };
  const ciclo = cicloTalhao(t, config);
  if (plantio && ciclo.dias > 0) {
    return { plantio, plantio_origem, colheita: somarDias(plantio, ciclo.dias), colheita_origem: ciclo.variedade ? 'ciclo_variedade' : 'ciclo', ciclo: ciclo.dias };
  }
  if (DATA.test(c.inicio || '')) return { plantio, plantio_origem, colheita: c.inicio, colheita_origem: 'geral' };
  return { plantio, plantio_origem, colheita: null, colheita_origem: null };
}

/** sc/ha do talhão: estimativa lançada no portal ou a produtividade padrão. */
function scHa(t, config) {
  const p = (config.pivos || {})[String(t.talhao_id)] || {};
  return p.sc_ha != null && p.sc_ha !== '' ? num(p.sc_ha) : num(config.colheita.produtividade);
}
/** Plantado: tem plantio na SSCrop ou plantio/colheita lançados no portal. Talhão sem plantio fica fora da simulação. */
function plantado(t, config) {
  const p = (config.pivos || {})[String(t.talhao_id)] || {};
  return DATA.test(p.plantio || '') || DATA.test(p.colheita || '') || DATA.test(t.plantio_sscrop || '');
}
const naSimulacao = (t, config) => !((config.pivos || {})[String(t.talhao_id)] || {}).fora && plantado(t, config);

/** Prazo final de entrega: informado no portal; vazio = vencimento da SSCrop (sugestão). */
function prazoContrato(c, config) {
  const p = (config.contratos || {})[String(c.id)] || {};
  if (DATA.test(p.entrega_ate || '')) return { data: p.entrega_ate, origem: 'portal' };
  if (DATA.test(c.vencimento || '')) return { data: c.vencimento, origem: 'sscrop' };
  return { data: null, origem: null };
}

/**
 * talhoes: [{ talhao_id, talhao, area, plantio_sscrop }]; contratos: [{ id, documento, cliente, a_entregar (sc), preco
 * (por sc), moeda, vencimento }]. → { dias, talhoes, contratos, resumo, recebimentos_mes }
 */
function simularGraos({ talhoes = [], contratos = [], config: cfg0 = CONFIG_PADRAO, maxDias = MAX_DIAS } = {}) {
  const config = completarConfig(cfg0);
  const c = config.colheita;
  const tr = config.transporte;
  const haDia = num(c.colhedoras) * num(c.ha_dia) * pct(c.eficiencia);
  const caminhoesDia = num(tr.caminhoes) * pct(tr.eficiencia); // dias de caminhão disponíveis por dia
  const scViagem = Math.max(num(tr.sc_viagem), 0);
  const capArm = Math.max(num(tr.viagens_armazem), 0) * scViagem; // sc que um caminhão leva ao armazém num dia
  const capCli = Math.max(num(tr.viagens_cliente), 0) * scViagem; // sc que um caminhão leva ao cliente num dia
  const limite = pct(config.armazem_limite);
  const antecedencia = Math.max(num(config.antecedencia), 0);

  const lista = talhoes.filter((t) => naSimulacao(t, config)).map((t) => {
    const d = datasTalhao(t, config);
    const sc = (Number(t.area) || 0) * scHa(t, config);
    return { talhao_id: t.talhao_id, talhao: t.talhao, area: Number(t.area) || 0, sc_ha: scHa(t, config), producao: sc, resto: sc, restoHa: Number(t.area) || 0, ...d, inicio_real: null, fim_real: null };
  }).filter((t) => t.colheita && t.producao > EPS)
    .sort((a, b) => a.colheita.localeCompare(b.colheita) || String(a.talhao).localeCompare(String(b.talhao), 'pt-BR', { numeric: true }));
  const semData = talhoes.filter((t) => naSimulacao(t, config) && !datasTalhao(t, config).colheita).map((t) => t.talhao);

  const arms = config.armazens.map((a, i) => ({ id: String(a.id || `a${i}`), nome: a.nome || `Armazém ${i + 1}`, cap: Math.max(num(a.capacidade), 0),
    rec: a.recepcao == null || a.recepcao === '' ? Infinity : Math.max(num(a.recepcao), 0), exp: a.expedicao == null || a.expedicao === '' ? Infinity : Math.max(num(a.expedicao), 0), est: Math.max(num(a.estoque), 0), pico: 0 }));
  const capTotal = arms.reduce((s, a) => s + a.cap, 0);

  const ctr = contratos.filter((k) => !((config.contratos || {})[String(k.id)] || {}).fora && num(k.a_entregar) > EPS).map((k) => {
    const p = (config.contratos || {})[String(k.id)] || {};
    const prazo = prazoContrato(k, config);
    return { id: k.id, documento: k.documento, cliente: k.cliente, preco: k.preco == null ? null : Number(k.preco), moeda: k.moeda || 'R$',
      a_entregar: num(k.a_entregar), saldo: num(k.a_entregar), entrega_ate: prazo.data, prazo_origem: prazo.origem,
      regra: p.regra === 'parcial' || p.regra === 'total' ? p.regra : (config.recebimento.regra === 'parcial' ? 'parcial' : 'total'),
      prazo_pag: p.prazo != null && p.prazo !== '' ? num(p.prazo) : num(config.recebimento.prazo),
      entregas: [], inicio: null, conclusao: null, direto: 0, do_armazem: 0 };
  });
  // prazo mais próximo primeiro; sem prazo, por último
  const ordemPrazo = (a, b) => (a.entrega_ate || '9999').localeCompare(b.entrega_ate || '9999') || String(a.documento).localeCompare(String(b.documento));

  const dias = [];
  if (!lista.length && !ctr.length) return { dias, talhoes: [], contratos: [], resumo: null, recebimentos_mes: {}, sem_data: semData };
  const inicioSim = lista.length ? lista[0].colheita
    : ctr.map((k) => k.entrega_ate).filter(Boolean).sort()[0] || null;
  if (!inicioSim) return { dias, talhoes: [], contratos: [], resumo: null, recebimentos_mes: {}, sem_data: semData };

  const entregar = (k, sc, data, origem) => {
    if (sc <= EPS) return;
    k.saldo -= sc;
    k.entregas.push({ data, sc, origem });
    if (origem === 'direto') k.direto += sc; else k.do_armazem += sc;
    if (!k.inicio) k.inicio = data;
    if (k.saldo <= EPS) { k.saldo = 0; k.conclusao = data; }
  };
  const estoqueTotal = () => arms.reduce((s, a) => s + a.est, 0);
  /** Tira `sc` dos armazéns (o mais cheio primeiro), respeitando a expedição do dia. → quanto saiu. */
  const tirar = (sc, expRest) => {
    let falta = sc;
    for (const a of [...arms].sort((x, y) => y.est - x.est)) {
      const q = Math.min(falta, a.est, expRest[a.id]);
      if (q > EPS) { a.est -= q; expRest[a.id] -= q; falta -= q; }
      if (falta <= EPS) break;
    }
    return sc - falta;
  };
  /** Põe `sc` nos armazéns (o mais vazio primeiro), até `teto` (fração da capacidade) e a recepção do dia. → quanto entrou. */
  const por = (sc, recRest, teto) => {
    let falta = sc;
    for (const a of [...arms].sort((x, y) => x.est / (x.cap || 1) - y.est / (y.cap || 1))) {
      const q = Math.min(falta, Math.max(0, a.cap * teto - a.est), recRest[a.id]);
      if (q > EPS) { a.est += q; recRest[a.id] -= q; falta -= q; }
      if (falta <= EPS) break;
    }
    return sc - falta;
  };
  const roomAte = (teto, recRest) => arms.reduce((s, a) => s + Math.min(Math.max(0, a.cap * teto - a.est), recRest[a.id]), 0);

  let semDestino = 0;
  for (let i = 0; i < maxDias; i += 1) {
    const data = somarDias(inicioSim, i);
    const restam = lista.filter((t) => t.resto > EPS);
    const abertos = ctr.filter((k) => k.saldo > EPS).sort(ordemPrazo);
    if (!restam.length && (!abertos.length || estoqueTotal() <= EPS)) break;

    let cam = caminhoesDia; // dias de caminhão livres hoje
    const recRest = Object.fromEntries(arms.map((a) => [a.id, a.rec]));
    const expRest = Object.fromEntries(arms.map((a) => [a.id, a.exp]));
    const dia = { data, potencial: 0, colhido: 0, ao_armazem: 0, direto: 0, expedido: 0, urgente: 0, talhoes: [], gargalo: null, entregas: {} };
    const marcar = (k, sc) => { dia.entregas[k.id] = (dia.entregas[k.id] || 0) + sc; };

    // 1. contratos perto do prazo: do armazém primeiro
    for (const k of abertos.filter((x) => x.entrega_ate && diasEntre(data, x.entrega_ate) <= antecedencia)) {
      if (cam <= EPS || capCli <= EPS) break;
      const q = tirar(Math.min(k.saldo, cam * capCli), expRest);
      if (q > EPS) { cam -= q / capCli; entregar(k, q, data, 'armazem'); marcar(k, q); dia.expedido += q; dia.urgente += q; }
    }

    // 2. colheita (pode colher talhões cuja data já chegou)
    const prontos = restam.filter((t) => t.colheita <= data);
    let haLivre = haDia;
    const potencialTalhoes = [];
    for (const t of prontos) {
      if (haLivre <= EPS) break;
      const ha = Math.min(haLivre, t.restoHa);
      potencialTalhoes.push({ t, ha, sc: Math.min(ha * t.sc_ha, t.resto) });
      haLivre -= ha;
    }
    const potencial = potencialTalhoes.reduce((s, x) => s + x.sc, 0);
    dia.potencial = potencial;
    let colhido = 0;
    let motivo = null;
    if (potencial > EPS) {
      // a) armazém até o limite
      const roomLim = roomAte(limite, recRest);
      const aArm = Math.min(potencial, roomLim, capArm > EPS ? cam * capArm : 0);
      const entrouA = por(aArm, recRest, limite);
      cam -= capArm > EPS ? entrouA / capArm : 0;
      dia.ao_armazem += entrouA;
      colhido += entrouA;
      // b) direto para os contratos (prazo mais próximo)
      for (const k of ctr.filter((x) => x.saldo > EPS).sort(ordemPrazo)) {
        const resto = potencial - colhido;
        if (resto <= EPS || cam <= EPS || capCli <= EPS) break;
        const q = Math.min(resto, k.saldo, cam * capCli);
        if (q > EPS) { cam -= q / capCli; entregar(k, q, data, 'direto'); marcar(k, q); dia.direto += q; colhido += q; }
      }
      // c) sem contrato para receber: completa o armazém até 100%
      if (potencial - colhido > EPS && cam > EPS && capArm > EPS) {
        const q = por(Math.min(potencial - colhido, cam * capArm), recRest, 1);
        cam -= q / capArm; dia.ao_armazem += q; colhido += q;
      }
      if (potencial - colhido > EPS) {
        const semContrato = !ctr.some((x) => x.saldo > EPS);
        const armCheio = roomAte(1, Object.fromEntries(arms.map((a) => [a.id, Infinity]))) <= EPS;
        const recCheia = Object.values(recRest).every((v) => v <= EPS) && !armCheio;
        motivo = cam <= EPS ? 'transporte' : armCheio && semContrato ? 'armazem' : recCheia && semContrato ? 'recepcao' : 'transporte';
      }
      // distribui o colhido pelos talhões, na ordem
      let falta = colhido;
      for (const x of potencialTalhoes) {
        if (falta <= EPS) break;
        const sc = Math.min(falta, x.sc);
        const ha = x.t.sc_ha > 0 ? sc / x.t.sc_ha : x.ha;
        x.t.resto -= sc; x.t.restoHa = Math.max(0, x.t.restoHa - ha); falta -= sc;
        if (!x.t.inicio_real) x.t.inicio_real = data;
        if (x.t.resto <= EPS || x.t.restoHa <= EPS) { x.t.resto = 0; x.t.restoHa = 0; x.t.fim_real = data; }
        dia.talhoes.push({ talhao: x.t.talhao, sc });
      }
    }
    dia.colhido = colhido;

    // 3. caminhão que sobra: armazém → contratos
    for (const k of ctr.filter((x) => x.saldo > EPS).sort(ordemPrazo)) {
      if (cam <= EPS || capCli <= EPS || estoqueTotal() <= EPS) break;
      const q = tirar(Math.min(k.saldo, cam * capCli), expRest);
      if (q > EPS) { cam -= q / capCli; entregar(k, q, data, 'armazem'); marcar(k, q); dia.expedido += q; }
    }

    dia.estoque = estoqueTotal();
    dia.estoque_armazens = Object.fromEntries(arms.map((a) => [a.id, a.est]));
    for (const a of arms) a.pico = Math.max(a.pico, a.est);
    dia.uso_caminhoes = caminhoesDia > 0 ? Math.min(1, (caminhoesDia - cam) / caminhoesDia) : 0;
    dia.parado = Math.max(0, potencial - colhido);
    dia.gargalo = potencial > EPS ? (motivo || 'colheita') : null;
    dias.push(dia);

    // sem saída: colheita parada sem caminho possível e nada a expedir → para, com a sobra "sem destino"
    if (potencial > EPS && colhido <= EPS && dia.expedido <= EPS && !ctr.some((x) => x.saldo > EPS) && motivo !== 'transporte') {
      semDestino = lista.reduce((s, t) => s + t.resto, 0);
      break;
    }
  }

  // recebimentos
  const recebimentos = [];
  const contratosOut = ctr.map((k) => {
    const rec = [];
    const valor = (sc) => (k.preco == null ? null : sc * k.preco);
    if (k.regra === 'total') {
      if (k.conclusao) rec.push({ data: somarDias(k.conclusao, Math.round(k.prazo_pag)), sc: k.a_entregar, valor: valor(k.a_entregar), moeda: k.moeda });
    } else {
      const porDia = new Map();
      for (const e of k.entregas) porDia.set(e.data, (porDia.get(e.data) || 0) + e.sc);
      for (const [d, sc] of porDia) rec.push({ data: somarDias(d, Math.round(k.prazo_pag)), sc, valor: valor(sc), moeda: k.moeda });
    }
    rec.forEach((r) => recebimentos.push({ ...r, contrato_id: k.id }));
    const atraso = k.entrega_ate && k.conclusao ? Math.max(0, diasEntre(k.entrega_ate, k.conclusao)) : null;
    const status = k.saldo > EPS ? 'incompleto' : !k.entrega_ate ? 'sem prazo' : atraso > 0 ? 'atrasado' : 'no prazo';
    // entregue até o prazo (para o "falta no prazo")
    const ate = k.entrega_ate ? k.entregas.filter((e) => e.data <= k.entrega_ate).reduce((s, e) => s + e.sc, 0) : null;
    return { id: k.id, documento: k.documento, cliente: k.cliente, a_entregar: k.a_entregar, entregue: k.a_entregar - k.saldo, saldo: k.saldo,
      direto: k.direto, do_armazem: k.do_armazem, inicio: k.inicio, conclusao: k.conclusao, entrega_ate: k.entrega_ate, prazo_origem: k.prazo_origem,
      atraso, falta_no_prazo: ate == null ? null : Math.max(0, k.a_entregar - ate), status, regra: k.regra, prazo_pag: k.prazo_pag, preco: k.preco, moeda: k.moeda,
      recebimentos: rec.sort((a, b) => a.data.localeCompare(b.data)),
      a_receber: rec.reduce((s, r) => s + (r.valor || 0), 0) };
  });
  const recebimentosMes = {};
  for (const r of recebimentos) {
    if (r.valor == null) continue;
    const m = r.data.slice(0, 7);
    recebimentosMes[m] = recebimentosMes[m] || {};
    recebimentosMes[m][r.moeda] = (recebimentosMes[m][r.moeda] || 0) + r.valor;
  }

  const comColheita = dias.filter((d) => d.colhido > EPS);
  const producao = lista.reduce((s, t) => s + t.producao, 0);
  const resumo = {
    inicio: dias[0]?.data || null,
    fim_colheita: comColheita.length ? comColheita[comColheita.length - 1].data : null,
    fim: dias.length ? dias[dias.length - 1].data : null,
    dias_colheita: comColheita.length,
    dias_parada: dias.filter((d) => d.potencial > EPS && d.parado > d.potencial * 0.01).length,
    sc_parado: dias.reduce((s, d) => s + d.parado, 0),
    producao,
    area: lista.reduce((s, t) => s + t.area, 0),
    colhido: dias.reduce((s, d) => s + d.colhido, 0),
    ao_armazem: dias.reduce((s, d) => s + d.ao_armazem, 0),
    direto: dias.reduce((s, d) => s + d.direto, 0),
    expedido: dias.reduce((s, d) => s + d.expedido, 0),
    nao_colhido: lista.reduce((s, t) => s + t.resto, 0),
    sem_destino: semDestino,
    estoque_final: estoqueTotal(),
    capacidade: capTotal,
    pico_estoque: dias.reduce((m, d) => Math.max(m, d.estoque || 0), 0),
    armazens: arms.map((a) => ({ id: a.id, nome: a.nome, capacidade: a.cap, pico: a.pico, final: a.est })),
    vendido: ctr.reduce((s, k) => s + k.a_entregar, 0),
    contratos_no_prazo: contratosOut.filter((k) => k.status === 'no prazo').length,
    contratos_atrasados: contratosOut.filter((k) => k.status === 'atrasado').length,
    contratos_incompletos: contratosOut.filter((k) => k.status === 'incompleto').length,
    gargalos: dias.reduce((o, d) => { if (d.gargalo) o[d.gargalo] = (o[d.gargalo] || 0) + 1; return o; }, {}),
    ha_dia: haDia, caminhoes_dia: caminhoesDia,
  };
  const talhoesOut = lista.map((t) => ({ talhao_id: t.talhao_id, talhao: t.talhao, area: t.area, sc_ha: t.sc_ha, producao: t.producao,
    colheita: t.colheita, colheita_origem: t.colheita_origem, plantio: t.plantio, inicio_real: t.inicio_real, fim_real: t.fim_real, nao_colhido: t.resto }));
  return { dias, talhoes: talhoesOut, contratos: contratosOut, resumo, recebimentos_mes: recebimentosMes, sem_data: semData };
}

/** Valida a configuração vinda da tela (números em faixa, datas, listas). → { config } ou { erro } */
function validarConfig(b) {
  if (!b || typeof b !== 'object') return { erro: 'Configuração inválida.' };
  const faixa = (v, min, max, nome) => {
    if (v == null || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${nome}: use de ${min} a ${max}.`);
    return n;
  };
  const dataOuNull = (v, nome) => { if (v == null || v === '') return null; if (!DATA.test(String(v))) throw new Error(`${nome}: data inválida.`); return String(v); };
  try {
    const c = b.colheita || {};
    const t = b.transporte || {};
    const r = b.recebimento || {};
    const config = {
      colheita: { inicio: dataOuNull(c.inicio, 'Início da colheita'), ciclo: faixa(c.ciclo, 0, 400, 'Ciclo'), colhedoras: faixa(c.colhedoras, 0, 200, 'Colhedoras'),
        ha_dia: faixa(c.ha_dia, 0, 2000, 'ha por dia'), eficiencia: faixa(c.eficiencia, 0, 100, 'Eficiência da colheita'), produtividade: faixa(c.produtividade, 0, 400, 'Produtividade') },
      transporte: { caminhoes: faixa(t.caminhoes, 0, 1000, 'Caminhões'), sc_viagem: faixa(t.sc_viagem, 0, 5000, 'Sacas por viagem'),
        viagens_armazem: faixa(t.viagens_armazem, 0, 50, 'Viagens ao armazém'), viagens_cliente: faixa(t.viagens_cliente, 0, 50, 'Viagens ao cliente'), eficiencia: faixa(t.eficiencia, 0, 100, 'Eficiência do transporte') },
      armazens: (Array.isArray(b.armazens) ? b.armazens : []).slice(0, 20).map((a, i) => ({
        id: String(a.id || `a${i}`).slice(0, 40), nome: String(a.nome || '').slice(0, 80),
        capacidade: faixa(a.capacidade, 0, 1e8, 'Capacidade do armazém'), recepcao: faixa(a.recepcao, 0, 1e7, 'Recepção do armazém'),
        expedicao: faixa(a.expedicao, 0, 1e7, 'Expedição do armazém'), estoque: faixa(a.estoque, 0, 1e8, 'Estoque inicial') })),
      armazem_limite: faixa(b.armazem_limite, 0, 100, 'Limite do armazém'),
      antecedencia: faixa(b.antecedencia, 0, 120, 'Antecedência'),
      recebimento: { regra: r.regra === 'parcial' ? 'parcial' : 'total', prazo: faixa(r.prazo, 0, 365, 'Prazo de pagamento') },
      contratos: {},
      pivos: {},
      ciclos: {},
    };
    for (const [v, d] of Object.entries(b.ciclos || {}).slice(0, 500)) {
      const dias = faixa(d, 0, 400, `Ciclo da variedade ${v}`);
      if (dias != null && String(v).trim()) config.ciclos[String(v).slice(0, 160)] = dias;
    }
    for (const [id, v] of Object.entries(b.contratos || {}).slice(0, 2000)) {
      if (!/^\d+$/.test(id) || !v) continue;
      config.contratos[id] = { entrega_ate: dataOuNull(v.entrega_ate, 'Entrega até'), regra: v.regra === 'parcial' || v.regra === 'total' ? v.regra : null,
        prazo: faixa(v.prazo, 0, 365, 'Prazo de pagamento do contrato'), fora: !!v.fora };
    }
    for (const [id, v] of Object.entries(b.pivos || {}).slice(0, 5000)) {
      if (!/^\d+$/.test(id) || !v) continue;
      config.pivos[id] = { plantio: dataOuNull(v.plantio, 'Plantio'), colheita: dataOuNull(v.colheita, 'Colheita'), sc_ha: faixa(v.sc_ha, 0, 400, 'Estimativa (sc/ha)'), fora: !!v.fora };
    }
    if (JSON.stringify(config).length > 500000) return { erro: 'Configuração grande demais.' };
    return { config };
  } catch (e) {
    return { erro: e.message };
  }
}

module.exports = { simularGraos, validarConfig, completarConfig, datasTalhao, cicloTalhao, scHa, naSimulacao, plantado, prazoContrato, somarDias, CONFIG_PADRAO };
