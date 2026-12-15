'use strict';
/**
 * Relatório das reclassificações de safra feitas no portal (tela Financeiro), para ajustar na SSCrop.
 *
 * Na SSCrop a safra é do lançamento (crop_id), não da parcela. Por isso o relatório agrupa por lançamento e diz o que
 * fazer lá:
 * - todas as parcelas do lançamento vão para a mesma safra → "alterar a safra do lançamento";
 * - só parte delas (ou para safras diferentes) → "dividir o lançamento", com as parcelas e os valores de cada safra.
 *
 * Situação de cada parcela: pendente; ajustada (marcada no portal como feita na SSCrop); conferida (a sincronização já
 * encontrou o lançamento na safra nova); excluída (a parcela ou o lançamento não existe mais na SSCrop).
 */

const arred = (v) => Math.round((Number(v) || 0) * 100) / 100;

const SITUACAO = { pendente: 'Pendente de ajuste na SSCrop', ajustada: 'Ajustada na SSCrop (marcada no portal)',
  conferida: 'Conferida: a SSCrop já está na safra nova', excluida: 'Excluída na SSCrop' };

function situacaoDe(r) {
  if (r.parcela_excluida || r.lancamento_excluido) return 'excluida';
  if (r.safra_atual_id != null && Number(r.safra_atual_id) === Number(r.safra_nova_id)) return 'conferida';
  if (r.ajustado_em) return 'ajustada';
  return 'pendente';
}

/** rows: repo.reclassificacoes(). → { resumo, lancamentos: [{ ..., acao, parcelas: [...] }] } (situacao: filtro opcional). */
function montarRelatorio(rows, { situacao = '' } = {}) {
  const m = new Map();
  for (const r of rows) {
    const sit = situacaoDe(r);
    if (!m.has(r.lancamento_id)) {
      m.set(r.lancamento_id, { lancamento_id: r.lancamento_id, documento: r.documento || null, pessoa: r.pessoa || null, fazenda: r.fazenda || null,
        tipo: r.tipo_dc === 'C' ? 'Receita' : 'Despesa', data_lancamento: r.data_lancamento || null,
        safra_sscrop: r.safra_atual || r.safra_original || null, safra_sscrop_id: r.safra_atual_id ?? r.safra_original_id ?? null,
        parcelas_lancamento: Number(r.parcelas_lancamento) || 0, parcelas: [] });
    }
    m.get(r.lancamento_id).parcelas.push({
      parcela_id: r.parcela_id, parcela: r.parcela || null, data_baixa: r.data_baixa || null, valor: arred(r.valor),
      safra_original: r.safra_original || null, safra_nova: r.safra_nova || `safra ${r.safra_nova_id}`, safra_nova_id: r.safra_nova_id,
      motivo: r.motivo || null, reclassificada_em: r.criado_em, reclassificada_por: r.criado_por || null,
      ajustada_em: r.ajustado_em || null, ajustada_por: r.ajustado_por || null, situacao: sit,
    });
  }
  const lancamentos = [...m.values()].map((l) => {
    const abertas = l.parcelas.filter((p) => p.situacao === 'pendente' || p.situacao === 'ajustada');
    const novas = [...new Set(l.parcelas.map((p) => p.safra_nova))];
    const todas = l.parcelas.length >= l.parcelas_lancamento && novas.length === 1;
    const porSafra = novas.map((n) => {
      const ps = l.parcelas.filter((p) => p.safra_nova === n);
      return `${ps.map((p) => p.parcela || p.parcela_id).join(', ')} → ${n} (R$ ${arred(ps.reduce((t, p) => t + p.valor, 0)).toLocaleString('pt-BR', { minimumFractionDigits: 2 })})`;
    });
    const acao = todas
      ? `Alterar a safra do lançamento de ${l.safra_sscrop || 'sem safra'} para ${novas[0]}`
      : `Dividir o lançamento (${l.parcelas.length} de ${l.parcelas_lancamento} parcelas mudam): parcelas ${porSafra.join('; ')}; as demais ficam em ${l.safra_sscrop || 'sem safra'}`;
    const sits = new Set(l.parcelas.map((p) => p.situacao));
    const sit = sits.size === 1 ? [...sits][0] : abertas.some((p) => p.situacao === 'pendente') ? 'pendente' : [...sits][0];
    return { ...l, acao, tipo_acao: todas ? 'alterar' : 'dividir', situacao: sit, valor: arred(l.parcelas.reduce((t, p) => t + p.valor, 0)) };
  }).sort((a, b) => (a.situacao === 'pendente' ? 0 : 1) - (b.situacao === 'pendente' ? 0 : 1) || b.valor - a.valor);
  const resumo = Object.keys(SITUACAO).map((k) => {
    const ls = lancamentos.filter((l) => l.situacao === k);
    return { situacao: k, nome: SITUACAO[k], lancamentos: ls.length, parcelas: ls.reduce((t, l) => t + l.parcelas.length, 0), valor: arred(ls.reduce((t, l) => t + l.valor, 0)) };
  });
  return { resumo, lancamentos: situacao ? lancamentos.filter((l) => l.situacao === situacao) : lancamentos };
}

const csvCampo = (v) => {
  const t = v == null ? '' : String(v);
  return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
const dataBr = (d) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d || '');

/** CSV para o ajuste na SSCrop: uma linha por parcela, com o lançamento e a ação (";" e vírgula decimal, para o Excel). */
function relatorioCsv(lancamentos) {
  const cab = ['Lançamento SSCrop', 'Tipo', 'Documento', 'Pessoa', 'Fazenda', 'Data do lançamento', 'Safra na SSCrop', 'Parcelas do lançamento',
    'Ação na SSCrop', 'Parcela', 'ID da parcela', 'Data da baixa', 'Valor (R$)', 'Safra correta', 'Motivo', 'Reclassificada em', 'Por', 'Situação',
    'Ajustada em', 'Ajustada por'];
  const linhas = lancamentos.flatMap((l) => l.parcelas.map((p) => [l.lancamento_id, l.tipo, l.documento, l.pessoa, l.fazenda, dataBr(l.data_lancamento),
    l.safra_sscrop, l.parcelas_lancamento, l.acao, p.parcela, p.parcela_id, dataBr(p.data_baixa), String(p.valor.toFixed(2)).replace('.', ','),
    p.safra_nova, p.motivo, dataBr(String(p.reclassificada_em || '').slice(0, 10)), p.reclassificada_por, SITUACAO[p.situacao],
    dataBr(String(p.ajustada_em || '').slice(0, 10)), p.ajustada_por]));
  return `﻿${[cab, ...linhas].map((l) => l.map(csvCampo).join(';')).join('\r\n')}\r\n`;
}

/**
 * CSV "para importação": só o essencial, legível por máquina (IDs da SSCrop, ponto decimal, datas AAAA-MM-DD, ";",
 * sem BOM). Um bloco "alterar" (uma linha por lançamento: trocar a safra do lançamento inteiro, automatizável) e um
 * bloco "dividir" (uma linha por parcela que muda: ajuste manual, a SSCrop guarda a safra no lançamento).
 */
function importacaoCsv(lancamentos) {
  const cab = ['acao', 'lancamento_id', 'parcela_id', 'parcela', 'safra_atual_id', 'safra_nova_id', 'safra_atual', 'safra_nova',
    'valor', 'data_baixa', 'parcelas_que_mudam', 'parcelas_do_lancamento'];
  const iso = (d) => (d ? String(d).slice(0, 10) : '');
  const ord = (a, b) => (a.tipo_acao === b.tipo_acao ? Number(a.lancamento_id) - Number(b.lancamento_id) : a.tipo_acao === 'alterar' ? -1 : 1);
  const linhas = lancamentos.slice().sort(ord).flatMap((l) => {
    if (l.tipo_acao === 'alterar') {
      const p = l.parcelas[0];
      return [['alterar', l.lancamento_id, '', '', l.safra_sscrop_id ?? '', p.safra_nova_id, l.safra_sscrop || '', p.safra_nova,
        l.valor.toFixed(2), '', l.parcelas.length, l.parcelas_lancamento]];
    }
    return l.parcelas.map((p) => ['dividir', l.lancamento_id, p.parcela_id, p.parcela || '', l.safra_sscrop_id ?? '', p.safra_nova_id,
      l.safra_sscrop || '', p.safra_nova, p.valor.toFixed(2), iso(p.data_baixa), l.parcelas.length, l.parcelas_lancamento]);
  });
  return `${[cab, ...linhas].map((l) => l.map(csvCampo).join(';')).join('\r\n')}\r\n`;
}

module.exports = { montarRelatorio, relatorioCsv, importacaoCsv, situacaoDe, SITUACAO };
