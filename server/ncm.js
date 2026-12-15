'use strict';
/**
 * O que o NCM é, pela tabela oficial (Siscomex / Receita Federal, dados/ncm.json.gz — node scripts/importar-ncm.js),
 * e o grupo da planilha que corresponde a ele pela nomenclatura (capítulo, posição, subposição).
 *
 * A estatística da planilha (grupo mais comum entre os itens com o mesmo NCM) depende de o cadastro estar certo: um item
 * cadastrado com NCM errado (ex.: TURFA com 0601.20.00, que é de mudas e plantas) arrastava todas as mudas para Adubos.
 * Por isso, quando a nomenclatura diz o que o NCM é, ela vence sempre — a planilha tem muitos itens com NCM errado,
 * mesmo em grupos grandes (ex.: 10 itens com NCM de gasolina em Material elétrico, 19 com NCM de cimento em Cantina).
 * A planilha só decide nas posições que a nomenclatura não separa bem (sem regra aqui) e confirma as outras.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ARQUIVO = path.join(__dirname, '..', 'dados', 'ncm.json.gz');

/**
 * Prefixo do NCM → grupo da planilha. O prefixo mais longo vence; `null` = a nomenclatura não decide (fica a planilha).
 * Só posições sem ambiguidade para o que a fazenda compra.
 */
const REGRAS = {
  // Animais e plantas vivas
  '01': 'PECUARIA', '06': 'PLANTAS/ANIMAIS',
  // Alimentos e bebidas
  '02': 'CANTINA', '03': 'CANTINA', '04': 'CANTINA', '07': 'CANTINA', '08': 'CANTINA', '09': 'CANTINA', '11': 'CANTINA',
  '15': 'CANTINA', '16': 'CANTINA', '17': 'CANTINA', '18': 'CANTINA', '19': 'CANTINA', '20': 'CANTINA', '21': 'CANTINA',
  '22': 'CANTINA', '1006': 'CANTINA', '0713': null,
  '2207': 'COMBUSTIVEIS', // álcool etílico
  // Sementes para semeadura
  '100510': 'SEMENTES', '120110': 'SEMENTES', '120230': 'SEMENTES', '120721': 'SEMENTES', '1209': 'SEMENTES',
  // Rações
  '2309': 'INSUMOS PECUARIA',
  // Minerais: corretivos e construção
  '2520': 'CORRETIVOS', '2521': 'CORRETIVOS', '2505': 'MAT. CONST/ REFORMAS', '2517': 'MAT. CONST/ REFORMAS', '2523': 'MAT. CONST/ REFORMAS',
  // Combustíveis e lubrificantes
  '271012': 'COMBUSTIVEIS', '27101911': 'COMBUSTIVEIS', '27101921': 'COMBUSTIVEIS', '27101922': 'COMBUSTIVEIS', '271020': 'COMBUSTIVEIS',
  '2711': 'COMBUSTIVEIS', '2710193': 'LUBRIFICANTES', '3403': 'LUBRIFICANTES', '3811': 'LUBRIFICANTES', '3819': 'LUBRIFICANTES',
  '3820': 'LUBRIFICANTES',
  // Adubos (ureia 3102.10.10 também é o ARLA 32: a planilha decide)
  '31': 'ADUBOS FERTILIZANTES', '31021010': null,
  // Defensivos
  '380891': 'INSETICIDA', '380892': 'FUNGICIDA', '380893': 'HERBICIDA', '380894': 'LIMPEZA/CONSERVACAO', '380899': null, // 3808.99 "outros": adjuvantes, acaricidas... a planilha decide
  // Limpeza
  '3401': 'LIMPEZA/CONSERVACAO', '3405': 'LIMPEZA/CONSERVACAO', '4818': 'LIMPEZA/CONSERVACAO',
  // Embalagens, lonas, sacarias
  '3920': 'LONAS/SACARIAS/EMBAL', '3923': 'LONAS/SACARIAS/EMBAL', '6305': 'LONAS/SACARIAS/EMBAL', '6306': 'LONAS/SACARIAS/EMBAL',
  // Pneus
  '4011': 'PNEUS/CAMARAS DE AR', '4012': 'PNEUS/CAMARAS DE AR', '4013': 'PNEUS/CAMARAS DE AR',
  // EPI e uniformes
  '4015': 'EPI/UNIFORMES/SEGUR', '61': 'EPI/UNIFORMES/SEGUR', '62': 'EPI/UNIFORMES/SEGUR', '64': 'EPI/UNIFORMES/SEGUR',
  '6506': 'EPI/UNIFORMES/SEGUR', '9004': 'EPI/UNIFORMES/SEGUR',
  // Escritório
  '4802': 'MATERIAL ESCRITORIO', '4817': 'MATERIAL ESCRITORIO', '4820': 'MATERIAL ESCRITORIO', '9608': 'MATERIAL ESCRITORIO',
  '9609': 'MATERIAL ESCRITORIO', '9610': 'MATERIAL ESCRITORIO',
  // Construção
  '3922': 'MAT. CONST/ REFORMAS', '3925': 'MAT. CONST/ REFORMAS', '4407': 'MAT. CONST/ REFORMAS', '4418': 'MAT. CONST/ REFORMAS',
  '6810': 'MAT. CONST/ REFORMAS', '69': 'MAT. CONST/ REFORMAS', '7214': 'MAT. CONST/ REFORMAS', '7216': 'MAT. CONST/ REFORMAS',
  // Ferragens e ferramentas
  '7313': 'FERRAGENS', '7314': 'FERRAGENS', '7317': 'FERRAGENS',
  '8201': 'FERRAMENTARIA', '8202': 'FERRAMENTARIA', '8203': 'FERRAMENTARIA', '8204': 'FERRAMENTARIA', '8205': 'FERRAMENTARIA',
  '8206': 'FERRAMENTARIA', '8207': 'FERRAMENTARIA', '8467': 'FERRAMENTARIA',
  // Filtros de motor e hidráulicos
  '842123': 'FILTROS', '842129': 'FILTROS', '842131': 'FILTROS', '842139': 'FILTROS',
  // Informática
  '8443': 'TECN/INFORMATICA', '8471': 'TECN/INFORMATICA', '8473': 'TECN/INFORMATICA', '8517': 'TECN/INFORMATICA',
  '8523': 'TECN/INFORMATICA', '8528': 'TECN/INFORMATICA',
  // Móveis, utensílios, eletrodomésticos
  '9401': 'MOVEIS/UTENSL/ELETRO', '9403': 'MOVEIS/UTENSL/ELETRO', '8418': 'MOVEIS/UTENSL/ELETRO', '8415': 'MOVEIS/UTENSL/ELETRO',
  '8509': 'MOVEIS/UTENSL/ELETRO', '8516': 'MOVEIS/UTENSL/ELETRO', '7323': 'MOVEIS/UTENSL/ELETRO',
  // Máquinas e veículos inteiros; partes
  '8701': 'ITENS ATIVO FIXO', '8702': 'ITENS ATIVO FIXO', '8703': 'ITENS ATIVO FIXO', '8704': 'ITENS ATIVO FIXO',
  '8711': 'ITENS ATIVO FIXO', '8716': 'ITENS ATIVO FIXO', '871690': 'PECAS E ACESSORIOS',
  '84321': 'ITENS ATIVO FIXO', '84322': 'ITENS ATIVO FIXO', '84323': 'ITENS ATIVO FIXO', '84324': 'ITENS ATIVO FIXO',
  '84328': 'ITENS ATIVO FIXO', '84335': 'ITENS ATIVO FIXO', '84336': 'ITENS ATIVO FIXO', '8502': 'ITENS ATIVO FIXO',
  '843290': 'PECAS E ACESSORIOS', '843390': 'PECAS E ACESSORIOS', '842490': 'PECAS E ACESSORIOS',
  '8708': 'PECAS E ACESSORIOS', '8714': 'PECAS E ACESSORIOS', '8409': 'PECAS E ACESSORIOS', '8431': 'PECAS E ACESSORIOS',
  '8482': 'PECAS E ACESSORIOS', '8483': 'PECAS E ACESSORIOS', '8484': 'PECAS E ACESSORIOS', '4010': 'PECAS E ACESSORIOS',
  '401693': 'PECAS E ACESSORIOS', '8511': 'PECAS E ACESSORIOS', '8512': 'PECAS E ACESSORIOS',
  // Material elétrico (8536 e 8544 ficam com a planilha: relés, chicotes e fusíveis de veículo são peça)
  '8539': 'MATERIAL ELETRICO',
};

let cache;
function carregar(arquivo = ARQUIVO) {
  if (cache !== undefined && cache.arquivo === arquivo) return cache.base;
  let base = null;
  try {
    base = JSON.parse(zlib.gunzipSync(fs.readFileSync(arquivo)));
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn(`Tabela NCM: ${e.message}`);
  }
  cache = { arquivo, base };
  return base;
}

const digitos = (ncm) => String(ncm || '').replace(/\D/g, '');
const limpar = (t) => String(t || '').replace(/^[-\s]+/, '').replace(/[.:;]+$/, '').trim();

/** Regra da nomenclatura para o NCM: { grupo, prefixo } (grupo null = não decide) ou null. */
function regra(ncm) {
  const d = digitos(ncm);
  for (let n = Math.min(8, d.length); n >= 2; n--) {
    const p = d.slice(0, n);
    if (Object.prototype.hasOwnProperty.call(REGRAS, p)) return { grupo: REGRAS[p], prefixo: p };
  }
  return null;
}

/**
 * Descrição oficial do NCM: { codigo: '0601.20.00', capitulo, posicao, item, existe } — `item` é o nível mais
 * específico que diz algo ("Outros" sobe para o nível de cima). null sem a tabela ou sem NCM.
 */
function descrever(ncm, base = carregar()) {
  const d = digitos(ncm);
  if (!base || d.length < 4 || /^0+$/.test(d)) return null;
  const c = base.codigos;
  let item = null;
  for (const n of [8, 7, 6, 5]) {
    const t = c[d.slice(0, n)];
    if (t && !/^-*\s*Outr[oa]s?$/i.test(t)) { item = limpar(t); break; }
  }
  return {
    codigo: d.length === 8 ? `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}` : d,
    capitulo: limpar(c[d.slice(0, 2)]) || null,
    posicao: limpar(c[d.slice(0, 4)]) || null,
    item,
    existe: d.length === 8 ? Boolean(c[d]) : null,
    vigencia: base.vigencia || null,
  };
}

module.exports = { carregar, regra, descrever, REGRAS, ARQUIVO };
