import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COR, s, pedir, fmtHora } from './comum';

/**
 * Peças visuais do Portal Grupo Sete: painel branco arredondado, cartão de indicador (rótulo em caixa alta,
 * número grande, selo verde com ícone) e ícones de traço fino.
 */

const TRACOS = {
  busca: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14M20 20l-4.2-4.2',
  talhao: 'M3 7l9-4 9 4-9 4-9-4zm0 5l9 4 9-4M3 17l9 4 9-4',
  area: 'M4 4h16v16H4zM4 12h16M12 4v16',
  semente: 'M12 21V11m0 0c0-4 3-7 8-7 0 5-3 7-8 7zm0 3C12 10 9 7 4 7c0 5 3 7 8 7',
  percentual: 'M19 5L5 19M7 9a2 2 0 100-4 2 2 0 000 4zm10 10a2 2 0 100-4 2 2 0 000 4z',
  calendario: 'M4 6h16v14H4zM4 10h16M8 3v4m8-4v4',
  folha: 'M5 19c0-9 6-14 15-14 0 9-5 15-14 15M5 19l7-7',
  balanca: 'M12 3v18M5 7h14M5 7l-3 7a3 3 0 006 0L5 7zm14 0l-3 7a3 3 0 006 0l-3-7z',
  tendencia: 'M3 17l6-6 4 4 8-8m0 0h-5m5 0v5',
  caminhao: 'M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 100-4 2 2 0 000 4zm10 0a2 2 0 100-4 2 2 0 000 4z',
  sincronizar: 'M20 11a8 8 0 00-14.9-3M4 4v4h4M4 13a8 8 0 0014.9 3M20 20v-4h-4',
  menu: 'M4 6h16M4 12h16M4 18h16',
  sino: 'M6 16V11a6 6 0 1112 0v5l2 2H4l2-2zm4 4h4',
  contrato: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6',
  dinheiro: 'M3 7h18v10H3zM12 15a3 3 0 100-6 3 3 0 000 6zM6 10v4m12-4v4',
  relogio: 'M12 21a9 9 0 100-18 9 9 0 000 18zm0-13v4l3 2',
  banco: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zm0 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
};

export function Icone({ nome, tamanho = 18, cor = 'currentColor' }) {
  return (
    <svg width={tamanho} height={tamanho} viewBox="0 0 24 24" fill="none" stroke={cor} strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={TRACOS[nome] || ''} />
    </svg>
  );
}

export function Selo({ icone }) {
  return (
    <span style={{ width: 40, height: 40, borderRadius: 10, background: COR.verdeClaro, color: COR.verdeForte,
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
      <Icone nome={icone} tamanho={20} />
    </span>
  );
}

/** Cartão de indicador, no formato dos cartões "Total de solicitações" do portal. */
export function Kpi({ rotulo, valor, nota, corNota, icone, rotuloAlto }) {
  return (
    <div style={s.cartao}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ ...s.cartaoRotulo, paddingTop: 4, ...(rotuloAlto ? { minHeight: rotuloAlto } : {}) }}>{rotulo}</div>
        {icone && <Selo icone={icone} />}
      </div>
      <div style={s.cartaoValor}>{valor}</div>
      {nota && <div style={{ fontSize: 13, fontWeight: 600, marginTop: 8, color: corNota || COR.suave }}>{nota}</div>}
    </div>
  );
}

/** Painel branco com título, subtítulo e ações à direita. */
export function Painel({ titulo, subtitulo, acoes, children, semRolagem = false }) {
  return (
    <section style={s.painel}>
      {(titulo || acoes) && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap', marginBottom: 16 }}>
          <div>
            {titulo && <h2 style={s.secao}>{titulo}</h2>}
            {subtitulo && <div style={{ ...s.aviso, marginTop: 4 }}>{subtitulo}</div>}
          </div>
          {acoes}
        </div>
      )}
      {semRolagem ? children : <div style={{ overflowX: 'auto' }}>{children}</div>}
    </section>
  );
}

/**
 * Status da sincronização com a SSCrop, compartilhado pelas telas: última sincronização, falhas e o botão
 * "Sincronizar agora". Enquanto sincroniza, consulta o status a cada 5 s.
 */
export function useSincronizacao() {
  const [status, setStatus] = useState(null);
  const [erro, setErro] = useState('');
  const carregar = useCallback(() => pedir('/status').then(setStatus).catch(() => {}), []);
  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => {
    if (!status?.em_andamento) return undefined;
    const t = setInterval(carregar, 5000);
    return () => clearInterval(t);
  }, [status?.em_andamento, carregar]);

  const sincronizar = async () => {
    try {
      await pedir('/sincronizar', { method: 'POST', body: '{}' });
      carregar();
    } catch (e) {
      setErro(e.message);
    }
  };
  const ultima = useMemo(() => {
    const ok = (status?.execucoes || []).filter((e) => e.status === 'ok').map((e) => e.finalizado_em).sort();
    return ok.length ? ok[ok.length - 1] : null;
  }, [status]);
  const falhas = (status?.execucoes || []).filter((e) => e.status === 'erro');
  return { status, ultima, falhas, sincronizar, erro };
}

/** Título da tela, descrição com a última sincronização, botão de sincronizar e avisos de falha. */
export function TopoTela({ titulo, descricao, sync, extra = null }) {
  const { status, ultima, falhas, sincronizar, erro } = sync;
  return (
    <>
      <div style={s.topo}>
        <div>
          <h1 style={s.titulo}>{titulo}</h1>
          <div style={{ ...s.aviso, fontSize: 14, marginTop: 4 }}>
            {descricao} · última sincronização: {fmtHora(ultima)}
            {status?.em_andamento ? ' · sincronizando…' : ''}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {extra}
          {status?.pode_sincronizar && (
            <button type="button" style={{ ...s.botao, display: 'inline-flex', alignItems: 'center', gap: 8, opacity: status?.em_andamento ? 0.7 : 1 }}
              onClick={sincronizar} disabled={status?.em_andamento}>
              <Icone nome="sincronizar" tamanho={16} />
              {status?.em_andamento ? 'Sincronizando…' : 'Sincronizar agora'}
            </button>
          )}
        </div>
      </div>
      {falhas.length > 0 && (
        <div style={s.erro}>Falha na última sincronização de: {falhas.map((f) => f.recurso).join(', ')}. {falhas[0].erro}</div>
      )}
      {erro && <div style={s.erro}>{erro}</div>}
    </>
  );
}

/**
 * Seleção de uma ou mais opções numa lista suspensa (ex.: safras). Nenhuma marcada = todas.
 * opcoes: [{ id, nome, detalhe?, termos? }]; marcadas: ids (texto).
 * pesquisavel: caixa para digitar e ir filtrando (procura no nome, no detalhe e nos termos; palavras em qualquer ordem),
 * com as marcadas no alto da lista. todos: o texto quando nenhuma está marcada.
 */
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const LIMITE_LISTA = 200;

export function SeletorMultiplo({ rotulo, opcoes, marcadas, aoMudar, plural = 'itens', pesquisavel = false, todos = 'Todas', placeholder = 'Digite para procurar' }) {
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState('');
  const ref = useRef(null);
  const caixa = useRef(null);
  useEffect(() => {
    if (!aberto) return undefined;
    const fora = (e) => { if (ref.current && !ref.current.contains(e.target)) setAberto(false); };
    document.addEventListener('mousedown', fora);
    if (pesquisavel && caixa.current) caixa.current.focus();
    return () => document.removeEventListener('mousedown', fora);
  }, [aberto, pesquisavel]);

  const marcadasOp = opcoes.filter((x) => marcadas.includes(String(x.id)));
  const nomes = marcadasOp.map((x) => x.nome);
  const resumo = nomes.length === 0 ? todos : nomes.length <= 2 ? nomes.join(' + ') : `${nomes.length} ${plural}`;
  const alternar = (id) => aoMudar(marcadas.includes(id) ? marcadas.filter((x) => x !== id) : [...marcadas, id]);

  const visiveis = useMemo(() => {
    if (!pesquisavel) return opcoes;
    const palavras = semAcento(texto).split(/\s+/).filter(Boolean);
    const achou = palavras.length
      ? opcoes.filter((x) => { const t = semAcento(`${x.nome} ${x.detalhe || ''} ${x.termos || ''}`); return palavras.every((p) => t.includes(p)); })
      : opcoes;
    const fora = achou.filter((x) => !marcadas.includes(String(x.id)));
    return [...(palavras.length ? achou.filter((x) => marcadas.includes(String(x.id))) : marcadasOp), ...fora];
  }, [opcoes, texto, marcadas, pesquisavel]); // eslint-disable-line react-hooks/exhaustive-deps

  const linha = (x) => (
    <label key={x.id} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '5px 6px', fontSize: 14, color: COR.texto, cursor: 'pointer', textTransform: 'none', letterSpacing: 0, fontWeight: 400, accentColor: COR.verde }}>
      <input type="checkbox" style={{ marginTop: 3 }} checked={marcadas.includes(String(x.id))} onChange={() => alternar(String(x.id))} />
      <span>
        {x.nome}
        {x.detalhe && <span style={{ display: 'block', fontSize: 11, color: COR.suave }}>{x.detalhe}</span>}
      </span>
    </label>
  );

  return (
    <div style={{ ...s.campo, position: 'relative' }} ref={ref}>
      {rotulo}
      <button type="button" style={s.lista} onClick={() => setAberto(!aberto)} aria-expanded={aberto} title={nomes.join(', ') || todos}>
        {resumo}
      </button>
      {aberto && (
        <div style={{ position: 'absolute', top: '100%', left: 0, zIndex: 10, background: '#fff', border: `1px solid ${COR.borda}`,
          borderRadius: 12, boxShadow: '0 8px 24px rgba(20,40,20,.12)', padding: 8, marginTop: 4, minWidth: pesquisavel ? 420 : '100%', maxWidth: 520, boxSizing: 'border-box' }}>
          {pesquisavel && (
            <input ref={caixa} style={{ ...s.select, width: '100%', height: 38, lineHeight: '36px', marginBottom: 6 }} value={texto} placeholder={placeholder}
              onChange={(e) => setTexto(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setAberto(false); }} />
          )}
          <div style={{ maxHeight: 320, overflowY: 'auto' }}>
            {visiveis.slice(0, LIMITE_LISTA).map(linha)}
            {visiveis.length === 0 && <div style={{ padding: 8, fontSize: 13, color: COR.suave, textTransform: 'none', letterSpacing: 0, fontWeight: 400 }}>Nada encontrado.</div>}
            {visiveis.length > LIMITE_LISTA && (
              <div style={{ padding: 8, fontSize: 12, color: COR.suave, textTransform: 'none', letterSpacing: 0, fontWeight: 400 }}>
                + {visiveis.length - LIMITE_LISTA} {plural}: digite para achar.
              </div>
            )}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, borderTop: `1px solid ${COR.linha}`, marginTop: 6, paddingTop: 6 }}>
            <button type="button" style={{ ...s.botaoSec, padding: '4px 10px', fontSize: 12 }} onClick={() => aoMudar([])}>{todos}</button>
            {marcadas.length > 0 && <span style={{ fontSize: 12, color: COR.suave, textTransform: 'none', letterSpacing: 0, fontWeight: 400 }}>{marcadas.length} {marcadas.length === 1 ? 'marcado' : 'marcados'}</span>}
            <button type="button" style={{ ...s.botao, padding: '4px 10px', fontSize: 12 }} onClick={() => setAberto(false)}>OK</button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Texto ou bloco clicável que filtra a tela (Gestão à Vista, Contratos). Sublinhado tracejado; verde quando é o filtro
 * ativo. `bloco`: para barras e áreas maiores (sem sublinhado, só o cursor de clique).
 */
export function Filtravel({ ativo, aoClicar, titulo, children, estilo, bloco = false }) {
  if (!aoClicar) return bloco ? <div style={estilo}>{children}</div> : <span style={estilo}>{children}</span>;
  if (bloco) {
    return (
      <div role="button" tabIndex={0} onClick={aoClicar} title={titulo} style={{ cursor: 'pointer', ...estilo }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); aoClicar(); } }}>
        {children}
      </div>
    );
  }
  return (
    <button type="button" onClick={aoClicar} title={titulo}
      style={{ all: 'unset', cursor: 'pointer', borderBottom: `1px dashed ${ativo ? COR.verdeForte : COR.borda}`,
        color: ativo ? COR.verdeForte : 'inherit', ...estilo }}>
      {children}
    </button>
  );
}

/** Faixa verde com o filtro ativo por clique (`texto`) e o botão para limpar. Sem texto, não aparece. */
export function FaixaFiltro({ texto, nota, aoLimpar }) {
  if (!texto) return null;
  return (
    <div style={{ ...s.painel, padding: '12px 20px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', background: COR.verdeClaro, borderColor: '#cfe8c0' }}>
      <span style={{ fontSize: 14 }}>Filtrando por <strong>{texto}</strong>{nota ? `: ${nota}` : ''}</span>
      <button type="button" onClick={aoLimpar} style={{ ...s.botaoSec, padding: '5px 12px', fontSize: 12, marginLeft: 'auto' }}>Limpar filtro ×</button>
    </div>
  );
}

/** Barra de andamento (0–100%): verde até o valor, trilha neutra no resto. */
export function BarraAndamento({ pct, altura = 8, largura = '100%' }) {
  const v = Math.max(0, Math.min(100, Number(pct) || 0));
  return (
    <div style={{ width: largura, height: altura, borderRadius: 999, background: COR.trilha, overflow: 'hidden' }}
      role="img" aria-label={`${v.toFixed(0)}%`}>
      <div style={{ width: `${v}%`, height: '100%', background: COR.verdeForte, borderRadius: 999 }} />
    </div>
  );
}

/** Parâmetros da URL (?tela=...&aba=...), para links prontos. */
export const naUrl = () => (typeof window === 'undefined' ? new URLSearchParams() : new URLSearchParams(window.location.search));
