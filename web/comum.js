/** Portal Grupo Sete: estilos e utilitários compartilhados por todas as telas (dados da SSCrop). */

export const API = '/api/sscrop';
export const fmtArea = (v) => (v == null ? '–' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
export const fmtData = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '–');
export const fmtHora = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR') : '–');

/** Paleta do Portal Grupo Sete: fundo cinza-esverdeado, cartões brancos arredondados, verde como cor de ação. */
export const COR = {
  fundo: '#f4f7f4',
  cartao: '#ffffff',
  borda: '#e4e9e4',
  linha: '#eef2ee',
  texto: '#1c211d',
  suave: '#5f6b63',
  verde: '#6cc24a',
  verdeForte: '#3c8f25',
  verdeClaro: '#e4f4da',
  trilha: '#eef1ee',
  laranja: '#d97706',
  amareloFundo: '#fdf4c8',
  amareloTexto: '#6b5200',
  vermelho: '#b3261e',
};

export const FONTE = 'Inter, "Segoe UI", -apple-system, BlinkMacSystemFont, system-ui, sans-serif';

export const CORES_SITUACAO = {
  plantado: { fundo: COR.verdeClaro, texto: COR.verdeForte },
  parcial: { fundo: '#fff1dc', texto: '#9a5800' },
  previsto: { fundo: '#e6efff', texto: '#2853a8' },
  'sem plantio': { fundo: COR.trilha, texto: COR.suave },
  // contratos de venda (sempre com o texto escrito na etiqueta, nunca só a cor)
  ativo: { fundo: COR.verdeClaro, texto: COR.verdeForte },
  finalizado: { fundo: COR.trilha, texto: COR.suave },
  quitado: { fundo: COR.verdeClaro, texto: COR.verdeForte },
  'a receber': { fundo: '#e6efff', texto: '#2853a8' },
  'em atraso': { fundo: '#fdecea', texto: COR.vermelho },
  'à vista': { fundo: COR.trilha, texto: COR.suave },
};

const LARGURA_FILTRO = 240;
// Seta das listas (a mesma em todos os navegadores), cinza do texto suave.
const SETA = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="12" height="8" viewBox="0 0 12 8"><path d="M1 1.5l5 5 5-5" fill="none" stroke="#5f6b63" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>')}")`;

const cartaoBase = {
  background: COR.cartao, border: `1px solid ${COR.borda}`, borderRadius: 16,
  boxShadow: '0 1px 2px rgba(20, 40, 20, 0.04)',
};

export const s = {
  pagina: { fontFamily: FONTE, color: COR.texto, maxWidth: 1440, margin: '0 auto', padding: '28px 32px 48px' },
  topo: { display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', marginBottom: 20 },
  titulo: { margin: 0, fontSize: 24, fontWeight: 800, letterSpacing: '-0.01em' },
  filtros: { display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' },
  campo: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: COR.suave },
  // Caixas dos filtros: mesma altura, largura, borda e seta em todas (select, seletor de safras e busca).
  select: {
    boxSizing: 'border-box', height: 44, width: LARGURA_FILTRO, padding: '0 12px', borderRadius: 10,
    border: `1px solid ${COR.borda}`, background: '#fff', fontSize: 14, fontFamily: FONTE, color: COR.texto,
    textTransform: 'none', letterSpacing: 0, fontWeight: 400, lineHeight: '42px', margin: 0,
  },
  // Lista (select nativo ou botão do seletor múltiplo): sem a seta do sistema, com a mesma seta desenhada.
  lista: {
    boxSizing: 'border-box', height: 44, width: LARGURA_FILTRO, padding: '0 36px 0 12px', borderRadius: 10,
    border: `1px solid ${COR.borda}`, fontSize: 14, fontFamily: FONTE, color: COR.texto,
    textTransform: 'none', letterSpacing: 0, fontWeight: 400, lineHeight: '42px', margin: 0, textAlign: 'left',
    appearance: 'none', WebkitAppearance: 'none', MozAppearance: 'none', cursor: 'pointer',
    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
    backgroundColor: '#fff', backgroundImage: SETA, backgroundRepeat: 'no-repeat', backgroundPosition: 'right 12px center', backgroundSize: '12px 8px',
  },
  botao: {
    padding: '10px 18px', borderRadius: 10, border: 'none', background: COR.verde, color: '#fff',
    cursor: 'pointer', fontSize: 14, fontWeight: 700, fontFamily: FONTE,
  },
  botaoSec: {
    padding: '10px 18px', borderRadius: 10, border: `1px solid ${COR.borda}`, background: '#fff', color: COR.texto,
    cursor: 'pointer', fontSize: 14, fontWeight: 600, fontFamily: FONTE,
  },
  painel: { ...cartaoBase, padding: '22px 26px', marginBottom: 20 },
  cartoes: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 18, margin: '0 0 20px' },
  cartao: { ...cartaoBase, padding: '20px 24px' },
  cartaoRotulo: { fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#3f4943' },
  cartaoValor: { fontSize: 30, fontWeight: 800, marginTop: 14, fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.01em' },
  tabela: { width: '100%', borderCollapse: 'collapse', fontSize: 14 },
  th: {
    textAlign: 'left', padding: '10px 12px', borderBottom: `1px solid ${COR.borda}`, fontSize: 11, fontWeight: 700,
    letterSpacing: '0.05em', textTransform: 'uppercase', color: COR.suave, whiteSpace: 'nowrap',
  },
  td: { padding: '11px 12px', borderBottom: `1px solid ${COR.linha}`, verticalAlign: 'top' },
  num: { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
  etiqueta: (sit) => ({
    padding: '3px 10px', borderRadius: 999, fontSize: 12, fontWeight: 600, background: CORES_SITUACAO[sit]?.fundo,
    color: CORES_SITUACAO[sit]?.texto, whiteSpace: 'nowrap',
  }),
  erro: { background: '#fdecea', color: COR.vermelho, padding: '12px 16px', borderRadius: 12, margin: '0 0 16px', fontSize: 14 },
  aviso: { fontSize: 13, color: COR.suave },
  secao: { margin: 0, fontSize: 18, fontWeight: 800 },
};

export async function pedir(caminho, opcoes = {}) {
  const resp = await fetch(`${API}${caminho}`, {
    credentials: 'same-origin',
    ...opcoes,
    headers: { Accept: 'application/json', ...(opcoes.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  const dados = await resp.json().catch(() => ({}));
  if (!resp.ok) { const e = new Error(dados.error || `Erro ${resp.status}`); e.status = resp.status; e.dados = dados; throw e; }
  return dados;
}

export const fmtNum = (v, casas = 1) => (v == null ? '–' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas }));

/** Abas no formato de "chip" (pílula): a ativa fica verde, como o filtro "Todas" do portal. */
export const estiloAba = (ativa) => ({
  padding: '8px 18px', borderRadius: 999, cursor: 'pointer', fontSize: 14, fontFamily: FONTE,
  border: `1px solid ${ativa ? COR.verde : COR.borda}`, background: ativa ? COR.verde : '#fff',
  color: ativa ? '#fff' : COR.texto, fontWeight: ativa ? 700 : 600,
});

/** Valor na moeda: "R$ 1.234,56", "US$ 1.234,56". `compacto`: "R$ 12,35 mi". */
export const fmtMoeda = (v, moeda = 'R$', { compacto = false, casas = 2 } = {}) => {
  if (v == null) return '–';
  const n = Number(v);
  // Venda paga em sacas (troca): o "valor" é a quantidade de sacas.
  if (moeda === 'SCS') return `${n.toLocaleString('pt-BR', { maximumFractionDigits: 0 })} sc`;
  if (compacto && Math.abs(n) >= 1e6) return `${moeda} ${(n / 1e6).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} mi`;
  if (compacto && Math.abs(n) >= 1e3) return `${moeda} ${(n / 1e3).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} mil`;
  return `${moeda} ${n.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })}`;
};
