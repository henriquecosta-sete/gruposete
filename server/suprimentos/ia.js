'use strict';

/**
 * Leitura de cotação por IA (Claude, da Anthropic): para orçamento que chega como imagem (foto, print do WhatsApp)
 * ou PDF escaneado, sem texto. Devolve o mesmo formato do leitor de PDF ({ itens, condicoes }); a tela mostra
 * para o comprador conferir antes de salvar. O arquivo é enviado para a API da Anthropic.
 * Só funciona com ANTHROPIC_API_KEY configurada (no .env e nas variáveis do Vercel).
 */

const Anthropic = require('@anthropic-ai/sdk');

const MODELO = 'claude-opus-5-5';
const TIPOS = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf' };

const tipoDoArquivo = (nome) => TIPOS[String(nome || '').toLowerCase().split('.').pop()] || null;
const iaConfigurada = () => Boolean(process.env.ANTHROPIC_API_KEY);

const nulo = (t, extra = {}) => ({ anyOf: [{ type: t, ...extra }, { type: 'null' }] });
const ESQUEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['itens', 'condicoes'],
  properties: {
    itens: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['codigo', 'descricao', 'unidade', 'quantidade', 'preco_unitario', 'desconto', 'valor_total'],
        properties: {
          codigo: nulo('string'), descricao: { type: 'string' }, unidade: nulo('string'),
          quantidade: nulo('number'), preco_unitario: nulo('number'), desconto: nulo('number'), valor_total: nulo('number'),
        },
      },
    },
    condicoes: {
      type: 'object',
      additionalProperties: false,
      required: ['moeda', 'condicao_pagamento', 'validade', 'prazo_entrega_dias', 'frete', 'valor_frete', 'valor_desconto'],
      properties: {
        moeda: nulo('string', { enum: ['R$', 'US$'] }), condicao_pagamento: nulo('string'), validade: nulo('string'),
        prazo_entrega_dias: nulo('integer'), frete: nulo('string', { enum: ['CIF', 'FOB'] }),
        valor_frete: nulo('number'), valor_desconto: nulo('number'),
      },
    },
  },
};

const INSTRUCAO = `Este arquivo é o orçamento (cotação) de um fornecedor para uma fazenda. Extraia as linhas de produto com preço e as condições comerciais.

Itens: uma entrada por produto cotado, na ordem do documento. Ignore linhas de subtotal, total, impostos e frete.
- preco_unitario: o preço de uma unidade antes do desconto do item quando houver coluna de desconto em valor; quando só houver preço líquido/final (sem o valor do desconto), use o preço final.
- desconto: o desconto em valor (R$) da linha inteira, como está na coluna de desconto do item; sem coluna de desconto em valor: null. Não use preço de tabela/lista nem colunas de imposto (ICMS, IPI, ST).
- valor_total: o total da linha como está no documento (já com o desconto do item).
- quantidade e unidade como estão no documento (UN, PC, CX, L, KG...). codigo: o código do produto no fornecedor, se houver.
- Números como números (1.234,56 vira 1234.56). Campo que não aparece: null. Não invente valores.

Condições: condicao_pagamento como escrita (ex.: "28/56 dias", "à vista"); validade da proposta em AAAA-MM-DD (se vier em dias, conte a partir da data do orçamento); prazo_entrega_dias em dias; frete CIF (por conta do fornecedor) ou FOB (por conta do comprador); valor_frete; valor_desconto: só o desconto geral sobre o total do orçamento, fora os descontos dos itens (null se não houver); moeda R$ ou US$.`;

let clientePadrao = null;
const cliente = () => (clientePadrao ||= new Anthropic({ timeout: 55000, maxRetries: 1 }));

const arred = (v, c) => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 10 ** c) / 10 ** c);

/** Resposta da IA → mesmo formato do leitor de PDF (só linhas com quantidade e preço). */
function normalizarLeitura(r) {
  const itens = (r?.itens || []).map((i) => {
    const q = Number(i.quantidade) || null;
    let pu = Number(i.preco_unitario) || null;
    if (!pu && q && Number(i.valor_total)) pu = Number(i.valor_total) / q;
    const item = { codigo: i.codigo || null, descricao: String(i.descricao || '').trim(), quantidade: q, unidade: i.unidade || null,
      preco_unitario: arred(pu, 6), total: arred(i.valor_total, 2) };
    // desconto do item: o preço fica sem ele; confere com o total da linha (senão o preço vira o líquido)
    const dsc = Number(i.desconto) || 0;
    if (dsc > 0 && pu && q) {
      const vt = Number(i.valor_total) || 0;
      if (!vt || Math.abs(pu * q - dsc - vt) <= Math.max(0.05, vt * 0.01)) { item.desconto = arred(dsc, 2); item.total = arred(pu * q, 2); }
      else if (vt) item.preco_unitario = arred(vt / q, 6);
    }
    return item;
  }).filter((i) => i.descricao && i.quantidade > 0 && i.preco_unitario > 0);
  const c = r?.condicoes || {};
  // valor_desconto como no leitor de PDF: os descontos dos itens + o geral (se a IA repetiu a soma dos itens no geral, conta uma vez)
  const dItens = itens.reduce((t, i) => t + (i.desconto || 0), 0);
  const dGeral = Number(c.valor_desconto) > 0 ? Number(c.valor_desconto) : 0;
  const desconto = dItens && Math.abs(dGeral - dItens) <= 0.05 ? dItens : dItens + dGeral;
  const validade = /^\d{4}-\d{2}-\d{2}$/.test(String(c.validade || '')) ? c.validade : null;
  return {
    itens,
    condicoes: { moeda: c.moeda || null, condicao_pagamento: c.condicao_pagamento || null, validade, prazo_entrega_dias: Number.isInteger(c.prazo_entrega_dias) ? c.prazo_entrega_dias : null,
      frete: c.frete || null, valor_frete: Number(c.valor_frete) > 0 ? arred(c.valor_frete, 2) : null, valor_desconto: desconto > 0 ? arred(desconto, 2) : null },
    pela_ia: true,
  };
}

/**
 * Lê a cotação (imagem ou PDF) pela IA. Devolve { itens, condicoes, pela_ia } ou lança erro com mensagem para a tela.
 * opcoes.cliente: cliente da API (testes).
 */
async function lerCotacaoIA(buf, nome, opcoes = {}) {
  const tipo = tipoDoArquivo(nome);
  if (!tipo) throw new Error('Tipo de arquivo que a IA não lê (use PDF, PNG, JPG ou WEBP).');
  const data = Buffer.from(buf).toString('base64');
  const arquivo = tipo === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: tipo, data } }
    : { type: 'image', source: { type: 'base64', media_type: tipo, data } };
  const api = opcoes.cliente || cliente();
  const resp = await api.beta.messages.create({
    model: MODELO,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMA } },
    messages: [{ role: 'user', content: [arquivo, { type: 'text', text: INSTRUCAO }] }],
  });
  if (resp.stop_reason === 'refusal') throw new Error('A IA não leu este arquivo. Digite os preços abaixo.');
  if (resp.stop_reason === 'max_tokens') throw new Error('Cotação longa demais para a leitura pela IA. Digite os preços abaixo.');
  const texto = resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let r;
  try { r = JSON.parse(texto); } catch { throw new Error('A IA devolveu uma leitura inválida. Digite os preços abaixo.'); }
  return normalizarLeitura(r);
}

module.exports = { lerCotacaoIA, iaConfigurada, tipoDoArquivo, normalizarLeitura };
