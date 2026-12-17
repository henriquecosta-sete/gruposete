import React from 'react';
import { API, COR, pedir, s } from '../comum';
import { Icone } from '../ui';

/** Peças comuns da tela Suprimentos (fluxo de compras). */

export const sup = (caminho, opcoes) => pedir(`/sup${caminho}`, opcoes);
export const postar = (caminho, corpo = {}) => sup(caminho, { method: 'POST', body: JSON.stringify(corpo) });
export const urlSup = (caminho) => `${API}/sup${caminho}`;
/** Perfil de acesso: o usuário pode 'recurso.acao' (ex.: 'recebimento.ver')? Administrador pode tudo. */
export const temPerm = (eu, perm) => Boolean(eu && ((eu.papeis || []).includes('admin') || (eu.permissoes || []).includes(perm)));

export const PRIORIDADE_COR = {
  baixa: { fundo: COR.trilha, texto: COR.suave },
  normal: { fundo: '#e6efff', texto: '#2853a8' },
  alta: { fundo: '#fff1dc', texto: '#9a5800' },
  urgente: { fundo: '#fdecea', texto: COR.vermelho },
};
export const PRIORIDADE_NOME = { baixa: 'Baixa', normal: 'Normal', alta: 'Alta', urgente: 'Urgente' };
export const TIPO_NOME = { aplicacao: 'Aplicação direta', estoque: 'Estoque' };
export const STATUS_PEDIDO = {
  em_aprovacao: ['Em aprovação', '#9a5800', '#fff1dc'], aprovado: ['Aprovado · aguardando NF', '#2853a8', '#e6efff'],
  reprovado: ['Reprovado', COR.vermelho, '#fdecea'], faturado: ['NF anexada', COR.verdeForte, COR.verdeClaro], cancelado: ['Cancelado', COR.suave, COR.trilha],
};
export const STATUS_SOL = {
  rascunho: ['Rascunho', COR.suave, COR.trilha], em_aprovacao: ['Em aprovação', '#9a5800', '#fff1dc'], aprovada: ['Aprovada', '#2853a8', '#e6efff'],
  reprovada: ['Reprovada', COR.vermelho, '#fdecea'], em_cotacao: ['Em cotação', '#2853a8', '#e6efff'], em_pedido: ['Em pedido', '#6b3fa0', '#f1e8fb'],
  concluida: ['Concluída', COR.verdeForte, COR.verdeClaro], cancelada: ['Cancelada', COR.suave, COR.trilha],
};

export function Etiqueta({ texto, cor, fundo, titulo }) {
  return <span title={titulo} style={{ padding: '3px 10px', borderRadius: 999, fontSize: 12, fontWeight: 700, background: fundo, color: cor, whiteSpace: 'nowrap' }}>{texto}</span>;
}
export const EtiquetaPrioridade = ({ p }) => <Etiqueta texto={PRIORIDADE_NOME[p] || p} cor={PRIORIDADE_COR[p]?.texto} fundo={PRIORIDADE_COR[p]?.fundo} />;
export const EtiquetaStatus = ({ st, mapa = STATUS_SOL }) => { const [t, c, f] = mapa[st] || [st, COR.suave, COR.trilha]; return <Etiqueta texto={t} cor={c} fundo={f} />; };

/** Dias entre a data e hoje. */
export const diasDesde = (iso) => (iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000)) : 0);

/** Lê um arquivo do computador em base64 (para enviar no JSON). */
export const lerArquivo = (arq) => new Promise((ok, falha) => {
  if (arq.size > 10 * 1024 * 1024) { falha(new Error('Arquivo acima de 10 MB.')); return; }
  const r = new FileReader();
  r.onload = () => ok({ nome: arq.name, tipo: arq.type, base64: String(r.result).split(',')[1] || '' });
  r.onerror = () => falha(new Error('Não consegui ler o arquivo.'));
  r.readAsDataURL(arq);
});

const fundoJanela = { position: 'fixed', inset: 0, background: 'rgba(20,30,20,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: 20 };
export function Janela({ titulo, subtitulo, largura = 760, aoFechar, children }) {
  return (
    <div style={fundoJanela} onMouseDown={(e) => { if (e.target === e.currentTarget) aoFechar(); }}>
      <div role="dialog" aria-label={titulo} style={{ background: '#fff', borderRadius: 16, padding: '22px 26px', width: `min(${largura}px, 100%)`, maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.25)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
          <div>
            <h2 style={s.secao}>{titulo}</h2>
            {subtitulo && <div style={{ ...s.aviso, marginTop: 4 }}>{subtitulo}</div>}
          </div>
          <button type="button" onClick={aoFechar} aria-label="Fechar" style={{ border: 'none', background: 'none', fontSize: 22, cursor: 'pointer', color: COR.suave }}>×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Célula de tabela centralizada na vertical: texto alinhado com caixas de entrada e botões da mesma linha. */
export const tdM = { ...s.td, verticalAlign: 'middle' };
export const entrada = { boxSizing: 'border-box', height: 40, padding: '0 10px', borderRadius: 10, border: `1px solid ${COR.borda}`, fontSize: 14, fontFamily: 'inherit', background: '#fff', color: COR.texto };
export const rotulo = { ...s.campo, gap: 5 };
export const botaoPeq = { ...s.botaoSec, padding: '6px 12px', fontSize: 13 };
export const botaoPeqVerde = { ...s.botao, padding: '6px 12px', fontSize: 13 };
export const botaoPerigo = { ...s.botaoSec, color: COR.vermelho, borderColor: '#f3c4bf' };

/** Pede um texto (motivo, comentário) numa janela simples do navegador. */
export const perguntar = (texto, obrigatorio = false) => {
  const r = window.prompt(texto);
  if (r === null) return null;
  if (obrigatorio && !r.trim()) { window.alert('Informe o motivo.'); return null; }
  return r.trim();
};

/**
 * Campo de busca do formulário: lupa à esquerda, borda verde com foco e, opcional, um botão dentro do campo à direita
 * (ex.: "Item livre"). Repassa as props ao <input> (ref incluída).
 */
export const CampoBusca = React.forwardRef(function CampoBusca({ acao, style, onFocus, onBlur, ...props }, ref) {
  const [foco, setFoco] = React.useState(false);
  return (
    <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
      <span style={{ position: 'absolute', left: 13, display: 'inline-flex', color: COR.suave, pointerEvents: 'none' }}>
        <Icone nome="busca" tamanho={17} />
      </span>
      <input ref={ref} {...props}
        onFocus={(e) => { setFoco(true); onFocus?.(e); }} onBlur={(e) => { setFoco(false); onBlur?.(e); }}
        style={{ ...entrada, width: '100%', height: 44, paddingLeft: 40, paddingRight: acao ? 120 : 14, fontSize: 14, borderRadius: 10,
          background: '#fff', border: `1px solid ${foco ? COR.verde : COR.borda}`, boxShadow: 'none',
          outline: 'none', transition: 'border-color .15s, box-shadow .15s', textTransform: 'none', letterSpacing: 0, fontWeight: 400, ...style }} />
      {acao && <div style={{ position: 'absolute', right: 6 }}>{acao}</div>}
    </div>
  );
});

/** Observação do item da solicitação: acompanha o item em todas as etapas (cotação, mapa, pedido, recebimento, romaneio). */
export const ObsItem = ({ t }) => (t ? <div style={{ fontSize: 12, color: '#7a4600', fontStyle: 'italic', marginTop: 2, fontWeight: 400 }}>obs.: {t}</div> : null);
/** Observação geral da solicitação, repetida no alto de cada etapa. */
export const ObsSolicitacao = ({ t, estilo }) => (t ? (
  <div style={{ fontSize: 13.5, margin: '0 0 12px', padding: '8px 12px', background: '#fff8e1', borderLeft: '3px solid #e0a800', borderRadius: 6, ...estilo }}>
    <b>Observação da solicitação:</b> {t}
  </div>
) : null);
