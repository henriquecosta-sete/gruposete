'use strict';
/**
 * Regra de safra pelo período: o que não é compra de fazenda, commodity ou frete de produção vai para a safra do
 * período da baixa; o resto fica na safra do lançamento.
 *
 * - Ficam na safra do lançamento: compra de fazenda (Investimentos > Terras), commodities (Venda Produção, compra de
 *   soja...) e fretes da produção. Basta um item do lançamento ser desses para a parcela ficar.
 * - Vão pelo período: todo o resto, inclusive despesas da fazenda e insumos.
 * - Não move: o que já foi tratado à mão (confirmado ou reclassificado); a baixa sem safra principal (fica pendente);
 *   a baixa na entressafra conta como da safra que terminou; a parcela que já está na safra do período.
 *
 * A regra grava reclassificações como as feitas à mão (sscrop_financeiro_reclassificacoes, "Regra por período"): entram
 * no relatório de ajuste na SSCrop e podem ser desfeitas em bloco.
 */

const { safraDaData, nomeTipo } = require('./financeiro');

const chave = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

/** Categorias (da SSCrop) que ficam na safra do lançamento: commodities. */
const FICA_CATEGORIAS = new Set(['VENDA PRODUCAO'].map(chave));

/** Tipos (categoria > tipo) que ficam: compra de fazenda (terra) e compra de commodity. */
const FICA_TIPOS = [/^INVESTIMENTOS > TERRAS?$/, /COMPRA DE FAZENDA|AQUISICAO DE FAZENDA|ENTRADA - FAZENDA/, /COMPRA DE (SOJA|MILHO|ALGODAO|FEIJAO)/];

/** Fretes: só os da produção ficam; os demais (insumos, outros) vão pelo período. */
const FICA_FRETES = [/PRODUCAO/];

const PREFIXO_REGRA = 'Regra por período';

/** O item é compra de fazenda, commodity ou frete de produção? */
function itemFica({ categoria, tipo }) {
  const c = chave(categoria);
  if (FICA_CATEGORIAS.has(c)) return true;
  if (FICA_TIPOS.some((r) => r.test(`${c} > ${chave(tipo)}`))) return true;
  if (c === 'FRETES') return FICA_FRETES.some((r) => r.test(chave(tipo)));
  return false;
}

function lerItens(json) {
  try { const l = JSON.parse(json || '[]'); return Array.isArray(l) ? l : []; } catch { return []; }
}

const DIAS_SUSPEITA = 60;
const diasEntre = (a, b) => (Date.parse(`${String(b).slice(0, 10)}T00:00:00Z`) - Date.parse(`${String(a).slice(0, 10)}T00:00:00Z`)) / 86400000;

/**
 * O que a regra faria com as parcelas pagas (as do painel da safra: repo.parcelasFinanceiro da safra):
 * { mover: [{ parcela_id, lancamento_id, safra_atual_id, safra_nova_id, safra_nova, categoria, valor }],
 *   entre_safras: n, suspeitas: n, ficam: n, ja_tratadas: n }.
 * Data suspeita: a baixa mais de 60 dias antes do lançamento (provável erro de digitação): não move.
 */
function planejar(parcelas, safras, tipos = new Map()) {
  const r = { mover: [], entre_safras: 0, entre_safras_valor: 0, suspeitas: 0, suspeitas_valor: 0, ficam: 0, ja_tratadas: 0, entressafra: 0, entressafra_valor: 0 };
  for (const p of parcelas) {
    if (!p.data_baixa) continue;
    if (p.reclass_safra_id != null || p.conf_em) { r.ja_tratadas += 1; continue; }
    const itens = lerItens(p.itens).map((i) => ({ ...nomeTipo(tipos, i.tipo_id), valor: Number(i.valor) || 0 }));
    if (itens.some(itemFica)) { r.ficam += 1; continue; }
    const s = safraDaData(p.data_baixa, safras);
    const valor = p.valor_pago != null && p.valor_pago !== '' ? Number(p.valor_pago) : Number(p.valor || 0) * (Number(p.cotacao) || 1);
    if (p.data && diasEntre(p.data_baixa, p.data) > DIAS_SUSPEITA) { r.suspeitas += 1; r.suspeitas_valor += valor; continue; }
    if (!s) { r.entre_safras += 1; r.entre_safras_valor += valor; continue; }
    // baixa na entressafra (entre o fim de uma safra e o início da seguinte): vai para a safra que terminou
    if (s.aproximada && Number(s.id) !== Number(p.safra_id)) { r.entressafra += 1; r.entressafra_valor += valor; }
    if (Number(s.id) === Number(p.safra_id)) continue; // já está na safra do período
    const principal = itens.slice().sort((a, b) => b.valor - a.valor)[0];
    r.mover.push({ parcela_id: Number(p.id), lancamento_id: Number(p.lancamento_id), safra_atual_id: p.safra_id ?? null, safra_atual: p.safra || null,
      safra_nova_id: Number(s.id), safra_nova: s.nome, categoria: (principal && principal.categoria) || '(sem categoria)', valor: Math.round(valor * 100) / 100,
      tipo: p.tipo_dc === 'C' ? 'entrada' : 'saida', entressafra: Boolean(s.aproximada) });
  }
  r.entre_safras_valor = Math.round(r.entre_safras_valor * 100) / 100;
  r.suspeitas_valor = Math.round(r.suspeitas_valor * 100) / 100;
  return r;
}

/** Resumo do plano por categoria e por safra (para a tela mostrar antes de aplicar). */
function resumirPlano(plano) {
  const agrupar = (f) => {
    const m = new Map();
    for (const x of plano.mover) {
      const k = f(x);
      if (!m.has(k)) m.set(k, { chave: k, parcelas: 0, valor: 0 });
      const g = m.get(k); g.parcelas += 1; g.valor += x.valor;
    }
    return [...m.values()].map((g) => ({ ...g, valor: Math.round(g.valor * 100) / 100 })).sort((a, b) => b.valor - a.valor);
  };
  return {
    parcelas: plano.mover.length, lancamentos: new Set(plano.mover.map((x) => x.lancamento_id)).size,
    valor: Math.round(plano.mover.reduce((t, x) => t + x.valor, 0) * 100) / 100,
    por_categoria: agrupar((x) => x.categoria), por_safra: agrupar((x) => `${x.safra_atual || 'sem safra'} → ${x.safra_nova}`),
    entre_safras: plano.entre_safras, entre_safras_valor: plano.entre_safras_valor, suspeitas: plano.suspeitas, suspeitas_valor: plano.suspeitas_valor,
    ficam: plano.ficam, ja_tratadas: plano.ja_tratadas, entressafra: plano.entressafra, entressafra_valor: Math.round(plano.entressafra_valor * 100) / 100,
  };
}

/** As categorias de cada lado, para a tela explicar a regra. */
const DESCRICAO = {
  ficam: 'Compra de fazenda (Investimentos › Terras), commodities (Venda Produção, compra de soja/milho) e fretes de produção',
  movem: 'Todas as demais, inclusive Despesas Fazenda, insumos (fertilizantes, sementes, defensivos), combustíveis, peças, máquinas, fretes de insumos, empréstimos, juros, investimentos, funcionários, impostos etc.',
};

module.exports = { planejar, resumirPlano, itemFica, PREFIXO_REGRA, DESCRICAO };
