'use strict';
/**
 * Natureza da operação pelo CFOP (Convênio s/nº de 1970 / Ajuste SINIEF 07/01, tabela de CFOP), para a tela Compras
 * trazer só o que movimenta o financeiro (impacta o caixa): compras, devoluções, serviços, combustíveis, o simples
 * faturamento da venda para entrega futura... e deixar de fora remessas e retornos (armazém, comodato, demonstração,
 * conserto, industrialização), transferências, bonificações e a entrega física da venda já faturada (que duplicaria o
 * valor do faturamento).
 *
 * O CFOP tem 4 dígitos: o 1º é a direção e o lugar (1/2/3 entrada, 5/6/7 saída; dentro do estado, outro estado,
 * exterior), os 3 últimos a natureza — que é igual nas entradas e saídas (1.102 compra ↔ 5.102 venda).
 * Nas notas recebidas, o CFOP é o do emitente: 5.102 do fornecedor = compra nossa.
 */

// [códigos (3 últimos dígitos, faixas com "-"), grupo, movimenta o financeiro?]
const TABELA = [
  ['101-115,118-120,122,123,126,128', 'Compra', true],
  ['116,117', 'Entrega de venda para entrega futura (o financeiro é o simples faturamento, CFOP x.922)', false],
  ['922', 'Simples faturamento de venda para entrega futura', true],
  ['124,125', 'Industrialização por encomenda (serviço cobrado)', true],
  ['401-403,405-407', 'Compra com substituição tributária', true],
  ['551', 'Compra de bem do ativo imobilizado', true],
  ['651-656,667', 'Compra de combustível ou lubrificante', true],
  ['201-207,210,211,410-413,553,556,660-662', 'Devolução', true],
  ['251-258', 'Energia elétrica', true],
  ['301-307', 'Serviço de comunicação', true],
  ['351-360,932', 'Serviço de transporte', true],
  ['933', 'Serviço tributado pelo ISSQN', true],
  ['929', 'Venda registrada em cupom fiscal (ECF)', true],
  ['151-159,208,209,408,409,552,557,658,659', 'Transferência entre estabelecimentos', false],
  ['414,415,657,904', 'Remessa para venda fora do estabelecimento', false],
  ['501-505', 'Remessa ou devolução com fim de exportação', false],
  ['554,555', 'Remessa ou retorno de bem do ativo para uso fora', false],
  ['901-903,924,925', 'Industrialização: remessa ou retorno', false],
  ['905-907,934,663-666', 'Armazém: remessa ou retorno', false],
  ['908,909', 'Comodato: remessa ou retorno', false],
  ['910', 'Bonificação, doação ou brinde', false],
  ['911', 'Amostra grátis', false],
  ['912,913', 'Demonstração: remessa ou retorno', false],
  ['914', 'Remessa para exposição ou feira', false],
  ['915,916', 'Conserto ou reparo: remessa ou retorno', false],
  ['917-919', 'Consignação mercantil: remessa ou devolução', false],
  ['920,921', 'Vasilhame ou sacaria: remessa ou retorno', false],
  ['923', 'Remessa por conta e ordem de terceiros (venda à ordem: o financeiro é a nota de venda, x.120)', false],
  ['926-928,931', 'Lançamento ou reclassificação', false],
  ['949', 'Outra operação não especificada', false],
];

const POR_CODIGO = new Map();
for (const [codigos, grupo, financeiro] of TABELA) {
  for (const parte of codigos.split(',')) {
    const [a, b] = parte.split('-').map(Number);
    for (let c = a; c <= (b || a); c++) POR_CODIGO.set(c, { grupo, financeiro });
  }
}

const SEM_CFOP = { codigo: null, grupo: 'CFOP a confirmar (XML da nota ainda não lido)', financeiro: true, confirmar: true };
const SERVICO = { codigo: null, grupo: 'Serviço (NFS-e)', financeiro: true };

/**
 * Natureza do item: { codigo: '5.102', grupo, financeiro, entrada }. NFS-e: serviço; sem CFOP: entra, a confirmar.
 * CFOP fora da tabela: não movimenta (avisa como "outra natureza").
 */
function natureza(cfop, tipo = 'nfe') {
  if (tipo === 'nfse') return SERVICO;
  const d = String(cfop || '').replace(/\D/g, '');
  if (d.length !== 4) return SEM_CFOP;
  const n = POR_CODIGO.get(Number(d.slice(1)));
  return { codigo: `${d[0]}.${d.slice(1)}`, entrada: '123'.includes(d[0]), ...(n || { grupo: 'Outra natureza (CFOP fora da tabela)', financeiro: false }) };
}

module.exports = { natureza, TABELA };
