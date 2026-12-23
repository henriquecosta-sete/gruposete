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
export const TIPO_NOME = { aplicacao: 'Aplicação direta', estoque: 'Estoque', servico: 'Serviço' };
/** Categoria padrão da compra (cartão do fluxo, listas e pedidos): peças e materiais (aplicação direta ou estoque) ou serviço. */
export const CATEGORIA = {
  pecas: { icone: '🔩', nome: 'Peças e materiais', cor: '#2f7a1c', fundo: '#e9f5e2' },
  servico: { icone: '🛠', nome: 'Serviço', cor: '#6b3fa0', fundo: '#f1eafa' },
};
export const categoriaDe = (tipo) => CATEGORIA[tipo === 'servico' ? 'servico' : 'pecas'];
export const EtiquetaCategoria = ({ tipo }) => { const c = categoriaDe(tipo); return <Etiqueta texto={`${c.icone} ${c.nome}`} cor={c.cor} fundo={c.fundo} />; };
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

const normBusca = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Itens (descrição · código) que têm todas as palavras digitadas, em qualquer ordem: "filtro ar" acha "FILTRO DE AR". */
export const itensQueBatem = (itens, texto) => {
  const palavras = normBusca(texto).split(/\s+/).filter(Boolean);
  return palavras.length ? (itens || []).filter((x) => { const n = normBusca(x); return palavras.every((w) => n.includes(w)); }) : [];
};
/** Campo do filtro pelo item. */
export function CampoItem({ valor, aoMudar }) {
  return <input style={{ ...entrada, width: 200 }} placeholder="Item: descrição ou código" aria-label="Item" value={valor} onChange={(e) => aoMudar(e.target.value)} />;
}
/** Os itens que bateram com o filtro, embaixo do nº (até 2 e "+ N"). */
export function ItensAchados({ itens, texto }) {
  const a = texto.trim() ? itensQueBatem(itens, texto) : [];
  if (!a.length) return null;
  return (
    <div style={{ fontSize: 12, color: COR.verdeForte, marginTop: 4, maxWidth: 260 }} title={a.join('\n')}>
      {a.slice(0, 2).map((x) => <div key={x} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>📦 {x}</div>)}
      {a.length > 2 && <div>+ {a.length - 2} item(ns)</div>}
    </div>
  );
}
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
/** Serviço: a observação diz o que precisa ser feito, e é o que o comprador mais precisa ler; vai em destaque. */
export const ObsServico = ({ t, estilo }) => (t ? (
  <div style={{ margin: '0 0 12px', padding: '12px 16px', background: '#f7f2fd', border: '1px solid #d9c8ef', borderLeft: '5px solid #6b3fa0', borderRadius: 10, ...estilo }}>
    <div style={{ fontSize: 11.5, fontWeight: 800, color: '#6b3fa0', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 4 }}>🛠 O que precisa ser feito · observação para o comprador</div>
    <div style={{ fontSize: 15.5, lineHeight: 1.45, color: COR.texto, whiteSpace: 'pre-wrap' }}>{t}</div>
  </div>
) : null);
/** Observação geral da solicitação e a do aprovador (ao aprovar), repetidas no alto de cada etapa (serviço: em destaque). */
export const ObsSolicitacao = ({ t, apr, aprNome, estilo, servico }) => (t || apr ? (
  <>
    {t && servico && <ObsServico t={t} estilo={estilo} />}
    {t && !servico && <div style={{ fontSize: 13.5, margin: '0 0 12px', padding: '8px 12px', background: '#fff8e1', borderLeft: '3px solid #e0a800', borderRadius: 6, ...estilo }}>
      <b>Observação da solicitação:</b> {t}
    </div>}
    {apr && <ObsAprovador t={apr} nome={aprNome} estilo={estilo} />}
  </>
) : null);
/** O que o aprovador escreveu ao aprovar a solicitação (para o comprador). */
export const ObsAprovador = ({ t, nome, estilo }) => (t ? (
  <div style={{ fontSize: 13.5, margin: '0 0 12px', padding: '8px 12px', background: '#eef3ff', borderLeft: '3px solid #2853a8', borderRadius: 6, ...estilo }}>
    <b>Observação do aprovador{nome ? ` (${nome})` : ''}:</b> {t}
  </div>
) : null);

/**
 * Botão "Copiar link de aprovação": pede ao servidor um link para cada aprovador da vez (a página com o quadro e os
 * botões Aprovar/Reprovar, que cabe no celular) e abre a janela para copiar ou mandar pelo WhatsApp. O link decide
 * como aquele aprovador: vale 7 dias, uma vez.
 */
export function CopiarLinkAprovacao({ caminho, estilo, aoErro }) {
  const [res, setRes] = React.useState(null);
  const [gerando, setGerando] = React.useState(false);
  const [copiado, setCopiado] = React.useState('');
  const gerar = async () => {
    setGerando(true);
    try {
      const r = await postar(caminho, {});
      setRes(r);
      if (r.links.length === 1) await copiar(r.links[0].link);
    } catch (x) { aoErro?.(x.message); }
    setGerando(false);
  };
  const copiar = async (link) => {
    try { await navigator.clipboard.writeText(link); setCopiado(link); } catch { setCopiado(''); }
  };
  const texto = (l) => `${res.titulo}${res.total ? ` · ${res.total}` : ''}\nAguarda a sua aprovação, ${l.nome}: ${l.link}`;
  return (
    <>
      <button type="button" style={{ ...estilo, opacity: gerando ? 0.6 : 1 }} disabled={gerando} onClick={gerar}
        title="Gera o link da página de aprovação para você mandar ao aprovador (WhatsApp, Teams...)">{gerando ? '🔗 Gerando…' : '🔗 Copiar link de aprovação'}</button>
      {res && (
        <Janela titulo={`Link de aprovação · ${res.codigo}`} largura={560} aoFechar={() => { setRes(null); setCopiado(''); }}
          subtitulo="Mande para o aprovador: o link abre só o quadro de aprovação, com os botões Aprovar e Reprovar (funciona no celular).">
          {res.links.map((l) => (
            <div key={l.link} style={{ border: `1px solid ${COR.borda}`, borderRadius: 12, padding: 12, marginBottom: 10 }}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>{l.nome}</div>
              <input readOnly value={l.link} onFocus={(e) => e.target.select()} style={{ ...entrada, width: '100%', fontSize: 12.5 }} />
              <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <button type="button" style={botaoPeqVerde} onClick={() => copiar(l.link)}>{copiado === l.link ? '✓ Copiado' : 'Copiar link'}</button>
                <a style={{ ...botaoPeq, textDecoration: 'none' }} target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(texto(l))}`}>Mandar pelo WhatsApp</a>
                {typeof navigator !== 'undefined' && navigator.share && (
                  <button type="button" style={botaoPeq} onClick={() => navigator.share({ title: res.titulo, text: texto(l) }).catch(() => {})}>Compartilhar…</button>
                )}
              </div>
            </div>
          ))}
          <div style={{ ...s.aviso, fontSize: 12.5 }}>
            {res.links.length > 1 ? 'Cada link é de um aprovador: quem abrir decide como ele. ' : 'Quem abrir o link decide como esse aprovador: mande só para ele. '}
            Vale 7 dias e pode ser usado uma vez; a decisão fica no histórico (“pelo link”).
          </div>
        </Janela>
      )}
    </>
  );
}
