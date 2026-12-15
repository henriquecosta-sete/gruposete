'use strict';
/**
 * Estrutura de categorias da tela Compras: a da planilha (cadastro de materiais) — tipo > grupo > produto, por exemplo
 * Insumos > Inseticida > Engeo Pleno. As despesas da SSCrop são encaixadas nessa estrutura pelo nome (categoria
 * "Fertilizantes" → Fertilizantes e corretivos > Adubos e fertilizantes; "Despesas Fazenda > Peças e Oficina" → Oficina
 * geral > Peças e acessórios). O que da SSCrop não tem lugar na planilha (ex.: "Máquinas > Trator", que é centro de
 * custo, não o que se comprou) não decide: a classificação segue para o receituário, o NCM e a planilha.
 *
 * Escrita: "sentence case" — só a primeira letra maiúscula, com acentos, siglas e códigos preservados (EPI, 974GLT).
 * É o padrão dos guias de estilo de interface das grandes empresas (Microsoft Writing Style Guide, Google Material Design
 * e Google developer documentation style guide, IBM Carbon, Atlassian, GOV.UK). Os nomes da planilha (em maiúsculas e
 * abreviados) são escritos por extenso nas tabelas TIPOS e GRUPOS.
 */

const SEM_CLASSIFICACAO = 'SEM CLASSIFICACAO';
const SEM_SUB = 'Outros serviços';
const OUTROS = 'Outros (SSCrop)';

/** Chave para comparar nomes: sem acento, maiúscula, só letras e números. */
const chave = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

// Tipos da planilha, na ordem da tela, e o nome de cada um.
const TIPOS = [
  ['INSUMOS', 'Insumos'],
  ['FERTILIZANTES/CORRETIVOS', 'Fertilizantes e corretivos'],
  ['SEMENTES', 'Sementes'],
  ['COMBUSTIVEIS E LUBRIFICANTES', 'Combustíveis e lubrificantes'],
  ['OFICINA GERAL', 'Oficina geral'],
  ['MATERIAL DE USO E CONSUMO', 'Material de uso e consumo'],
  ['SERVICOS', 'Serviços'],
  ['ATIVO IMOBILIZADO', 'Ativo imobilizado'],
  ['PRODUCAO AGRICOLA', 'Produção agrícola'],
];

// Grupos da planilha → nome na tela (grupos repetidos na planilha, como CANTINA e CANTINA/REFEITORIO, viram um só).
const GRUPOS = {
  'TRATAMENTO SEMENTES': 'Tratamento de sementes', INSETICIDA: 'Inseticida', FUNGICIDA: 'Fungicida', HERBICIDA: 'Herbicida',
  ADJUVANTE: 'Adjuvante', 'REG. DE CRESCIMENTO': 'Regulador de crescimento', 'MICRO NUTRIENTES': 'Micronutrientes',
  'ADUBOS FERTILIZANTES': 'Adubos e fertilizantes', CORRETIVOS: 'Corretivos',
  SEMENTES: 'Sementes',
  COMBUSTIVEIS: 'Combustíveis', LUBRIFICANTES: 'Lubrificantes',
  FERRAGENS: 'Ferragens', FILTROS: 'Filtros', 'MATERIAL ELETRICO': 'Material elétrico', 'PECAS E ACESSORIOS': 'Peças e acessórios',
  'PNEUS/CAMARAS DE AR': 'Pneus e câmaras de ar',
  CANTINA: 'Cantina e refeitório', 'CANTINA/REFEITORIO': 'Cantina e refeitório', 'REFEITORIO/ALIMENTACAO': 'Cantina e refeitório',
  'DESPESA PESSOAL': 'Despesas com pessoal', 'DESPESA PESSOAL/GESTAO': 'Despesas com pessoal',
  'EPI/UNIFORMES/SEGUR': 'EPI, uniformes e segurança', FERRAMENTARIA: 'Ferramentaria', 'INSUMOS PECUARIA': 'Insumos para pecuária',
  'LIMPEZA/CONSERVACAO': 'Limpeza e conservação', 'LONAS/SACARIAS/EMBAL': 'Lonas, sacarias e embalagens',
  'MAT USO CONSUMO': 'Uso e consumo geral', 'MAT. CONST/ REFORMAS': 'Material de construção e reformas',
  'MATERIAL ESCRITORIO': 'Material de escritório', 'MATERIAL DE ESCRITORIO': 'Material de escritório',
  'MOVEIS/UTENSL/ELETRO': 'Móveis, utensílios e eletrodomésticos', PECUARIA: 'Pecuária',
  'PLANTAS/ANIMAIS': 'Plantas, animais e conservação da sede', 'PLANTAS/ANIMAIS/CONSERV/SEDE': 'Plantas, animais e conservação da sede',
  'TECN/INFORMATICA': 'Tecnologia e informática',
  'ANALISES/CLASSIFICAC': 'Análises e classificação', 'ASSESSORIA/CONSULTOR': 'Assessoria e consultoria',
  'COMISSOES E PRODUCAO': 'Comissões e produção', 'CONSTRUCAO CIVIL': 'Construção civil', 'DESPESAS ADM': 'Despesas administrativas',
  'DESPESAS FINANCEIRAS': 'Despesas financeiras', 'ENERGIA ELETRICA': 'Energia elétrica', 'FRETES COMERCIAL': 'Fretes comerciais',
  'FRETES DIRETOS': 'Fretes diretos', 'FRETES INDIRETOS': 'Fretes indiretos', 'SERV. CARTORIOS': 'Cartórios',
  'SERV. DETRAN/SEGUROS': 'Detran e seguros', 'SERV. ELETRICOS': 'Serviços elétricos', 'SERV. IMPO/TAXAS/MULT': 'Impostos, taxas e multas',
  'SERV. IMPORT/EXPORT': 'Importação e exportação', 'SERV. LOCACAO': 'Locação', 'SERV. MECANICOS': 'Serviços mecânicos',
  'SERV. SEGURANCA': 'Segurança', 'SERV. TEC/INF/COMUNI': 'Tecnologia, informática e comunicação',
  'TRANSP. FUNCIONARIOS': 'Transporte de funcionários', 'SERVICOS (SEM GRUPO)': SEM_SUB,
  'ITENS ATIVO FIXO': 'Itens do ativo fixo',
};
// Grupos fora da aba "Grupo Itens" da planilha (tipo deles).
const TIPO_EXTRA = { 'SERVICOS (SEM GRUPO)': 'SERVICOS', 'MATERIAL DE ESCRITORIO': 'MATERIAL DE USO E CONSUMO' };

/**
 * Despesas da SSCrop → grupo da planilha, pelo nome (sem acento, maiúsculo). Vale a categoria; nas genéricas
 * ("Despesas Fazenda", "Despesas Administrativas"...) e nas que se dividem (Fertilizantes, Fretes), a subcategoria.
 * Ordem importa: o primeiro que bate vence.
 */
const SSCROP = [
  [/TRATAMENTO DE SEMENTE/, 'TRATAMENTO SEMENTES'],
  [/^INSETICIDA/, 'INSETICIDA'], [/^FUNGICIDA/, 'FUNGICIDA'], [/^HERBICIDA/, 'HERBICIDA'], [/^ADJUVANTE/, 'ADJUVANTE'],
  [/^REGULADOR/, 'REG. DE CRESCIMENTO'], [/^FOLIAR/, 'MICRO NUTRIENTES'],
  [/^CORRETIVO|CALCARIO|GESSO AGRIC|^PO DE BRITA/, 'CORRETIVOS'], [/^FERTILIZANTE|^ADUBO/, 'ADUBOS FERTILIZANTES'],
  [/^SEMENTES?$/, 'SEMENTES'],
  [/^COMBUSTIVE|^ABASTECIMENTO|^DIESEL|^GASOLINA|^ETANOL|^ARLA/, 'COMBUSTIVEIS'], [/^LUBRIFICANTE/, 'LUBRIFICANTES'],
  [/^FILTROS?$/, 'FILTROS'], [/^PECAS?( E)? (ACESSORIOS|OFICINA)/, 'PECAS E ACESSORIOS'], [/^PNEU/, 'PNEUS/CAMARAS DE AR'],
  [/CANTINA|REFEITORIO|^ALIMENTACAO/, 'CANTINA'], [/\bEPI\b|^UNIFORME/, 'EPI/UNIFORMES/SEGUR'],
  [/LIMPEZA/, 'LIMPEZA/CONSERVACAO'], [/^MAT(ERIAL)? (DE )?USO|^USO E CONSUMO/, 'MAT USO CONSUMO'], [/^SILO BOLSA|^LONA/, 'LONAS/SACARIAS/EMBAL'],
  [/EXPEDIENTE|ESCRITORIO$/, 'MATERIAL ESCRITORIO'], [/^MANUTENCAO SEDE|^SEDE FAZ/, 'PLANTAS/ANIMAIS'],
  [/^INFORMATICA/, 'TECN/INFORMATICA'], [/^TELEFONIA|CERTIFICADO DIGITAL|^SOFTWARE/, 'SERV. TEC/INF/COMUNI'],
  [/^FUNCIONARIOS|^EXAMES MEDICOS|^SALARIO|^FERIAS|^RESCIS|^13 SALARIO|^GRATIFICACAO/, 'DESPESA PESSOAL'],
  [/^ENERGIA ELETRICA/, 'ENERGIA ELETRICA'], [/^TRANSPORTE DE FUNCIONARIOS/, 'TRANSP. FUNCIONARIOS'],
  [/^CONSULTORIA|^ASSESSORIA/, 'ASSESSORIA/CONSULTOR'], [/^ANALISES? DE/, 'ANALISES/CLASSIFICAC'], [/^COMISS/, 'COMISSOES E PRODUCAO'],
  [/CARTORIO/, 'SERV. CARTORIOS'], [/^SEGUROS?$/, 'SERV. DETRAN/SEGUROS'],
  [/^IMPOSTOS?$|^CONTRIBUICOES$/, 'SERV. IMPO/TAXAS/MULT'],
  [/^JUROS|^EMPRESTIMOS|^TAXAS BANCARIAS/, 'DESPESAS FINANCEIRAS'],
  [/^SINDICATO/, 'DESPESAS ADM'],
  [/^(AUTOMOVEL|MAQUINAS|IMPLEMENTOS|BENFEITORIAS|TERRAS|MOTOR ELETRICO)/, 'ITENS ATIVO FIXO'],
];
/** Categorias da SSCrop em que vale a subcategoria (genéricas, ou que se dividem em vários grupos da planilha). */
const PELA_SUB = /^(DESPESAS? (FAZENDA|ADMINISTRATIVAS|NAO OPERACIONAIS|DLC)|DESPESA ARMAZEM|ALMOXARIFADO|INVESTIMENTOS|OUTRAS|FERTILIZANTES|CORRETIVO)/;

const grupoSscrop = (nome) => {
  const k = chave(nome);
  const r = k && SSCROP.find(([re]) => re.test(k));
  return r ? r[1] : null;
};

/** Fretes: produção/venda → comerciais; insumos/compra → diretos; o resto → indiretos. */
const grupoFrete = (sub) => {
  const k = chave(sub);
  if (/PRODUCAO|VENDA/.test(k)) return 'FRETES COMERCIAL';
  if (/INSUMO|COMPRA/.test(k)) return 'FRETES DIRETOS';
  return 'FRETES INDIRETOS';
};

/** Nome inativo na SSCrop ("Lubrificante - INATIVO"): não se usa. */
const inativo = (nome) => /\bINATIV/.test(chave(nome));

// Acentos das palavras que vêm sem acento (em maiúsculas), para os nomes fora das tabelas (produtos, SSCrop sem lugar).
const ACENTOS = Object.fromEntries(('PECA:peça PECAS:peças ACESSORIOS:acessórios ELETRICO:elétrico ELETRICA:elétrica MANUTENCAO:manutenção '
  + 'SERVICO:serviço SERVICOS:serviços COMBUSTIVEL:combustível COMBUSTIVEIS:combustíveis CONSTRUCAO:construção ANALISE:análise '
  + 'ANALISES:análises INFORMATICA:informática ESCRITORIO:escritório MOVEIS:móveis CONSERVACAO:conservação SEGURANCA:segurança '
  + 'LOCACAO:locação PRODUCAO:produção AGRICOLA:agrícola PECUARIA:pecuária ALGODAO:algodão FEIJAO:feijão AGUA:água OLEO:óleo '
  + 'VEICULO:veículo VEICULOS:veículos MAQUINA:máquina MAQUINAS:máquinas BIOLOGICO:biológico GRAOS:grãos CAROCO:caroço '
  + 'IRRIGACAO:irrigação HIDRAULICO:hidráulico COMUNICACAO:comunicação ARMAZEM:armazém NAO:não EMPRESTIMOS:empréstimos '
  + 'CONTRIBUICOES:contribuições DEVOLUCOES:devoluções DEVOLUCAO:devolução NEGOCIACOES:negociações IMPLANTACAO:implantação '
  + 'SOCIOS:sócios FUNCIONARIOS:funcionários ALIMENTACAO:alimentação CROTALARIA:crotalária BRACHIARIA:braquiária MEDICOS:médicos')
  .split(' ').map((p) => p.split(':')));
const SIGLAS = new Set('EPI TI NCM CFOP DLC PI SC EC WG WP SL SE CS FS OD ME CE ULV LT KG UND UN PC CX STP GLT RR IPRO BT NF MT BA GO SP PR MG MS TM'.split(' '));

/** Escrita padrão: primeira letra maiúscula, o resto minúsculo, com acentos; siglas e códigos preservados. */
function formatar(nome) {
  const t = String(nome || '').replace(/\s+/g, ' ').trim();
  if (!t) return t;
  const tudoMaiusculo = t === t.toUpperCase();
  const s = t.split(/(\s*\/\s*|\s+-\s+|\s+)/).map((w, i) => {
    if (i % 2) return w.includes('/') ? '/' : w.includes('-') ? ' - ' : ' ';
    const so = w.replace(/[^\p{L}\p{N}]/gu, '');
    if (!so || /\d/.test(so)) return w; // códigos (974GLT, M8, 10W30)
    if (SIGLAS.has(chave(so)) || (so.length >= 2 && so.length <= 3 && !/[AEIOUÁÉÍÓÚÂÊÔÃÕ]/i.test(so))) return w.toUpperCase();
    return w.replace(/\p{L}+/gu, (p) => (tudoMaiusculo && ACENTOS[chave(p)]) || p.toLowerCase());
  }).join('');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const NOME_TIPO = new Map(TIPOS.map(([k, n]) => [chave(k), n]));
const NOME_GRUPO = new Map(Object.entries(GRUPOS).map(([k, n]) => [chave(k), n]));
const ORDEM_TIPO = new Map(TIPOS.map(([, n], i) => [n, i]));

/** Nome na tela de um tipo / grupo da planilha. */
const nomeTipo = (tipo) => (tipo === SEM_CLASSIFICACAO ? tipo : NOME_TIPO.get(chave(tipo)) || formatar(tipo));
const nomeGrupo = (grupo) => (grupo === SEM_CLASSIFICACAO ? grupo : NOME_GRUPO.get(chave(grupo)) || formatar(grupo));

/** Tipo + grupo da planilha na escrita da tela: { categoria, subcategoria }. */
function daPlanilha(tipo, grupo) {
  if (!grupo || tipo === SEM_CLASSIFICACAO || grupo === SEM_CLASSIFICACAO) return { categoria: SEM_CLASSIFICACAO, subcategoria: SEM_CLASSIFICACAO };
  return { categoria: nomeTipo(TIPO_EXTRA[grupo] || tipo), subcategoria: nomeGrupo(grupo) };
}

/**
 * Despesa da SSCrop (categoria > tipo) na estrutura da planilha: { grupo (da planilha), categoria, subcategoria }, ou
 * null quando ela não tem lugar na planilha. `tipoDoGrupo`: grupo da planilha → tipo da planilha (ou null).
 */
function daSscrop(categoria, subcategoria, tipoDoGrupo) {
  const kc = chave(categoria);
  // Centros de custo (a máquina, o avião): dizem onde se gastou, não o que se comprou.
  if (/^(MAQUINAS|AERONAVES|VEICULOS)$/.test(kc)) return null;
  let g;
  if (/^FRETES?$/.test(kc)) g = grupoFrete(subcategoria);
  else if (PELA_SUB.test(kc)) g = grupoSscrop(subcategoria) || grupoSscrop(categoria);
  else g = grupoSscrop(categoria);
  const tipo = g && (TIPO_EXTRA[g] || tipoDoGrupo(g));
  return tipo ? { grupo: g, ...daPlanilha(tipo, g) } : null;
}

/** Ordem dos tipos na tela: a da planilha; "Outros (SSCrop)" e "sem classificação" no fim. */
const ordemTipo = (nome) => (ORDEM_TIPO.has(nome) ? ORDEM_TIPO.get(nome) : nome === SEM_CLASSIFICACAO ? 1000 : 900);

module.exports = { daPlanilha, daSscrop, nomeTipo, nomeGrupo, formatar, inativo, chave, ordemTipo, TIPOS, GRUPOS,
  SEM_CLASSIFICACAO, SEM_SUB, OUTROS };
