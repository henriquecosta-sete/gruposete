import React from 'react';
import { COR, s } from './comum';

/**
 * Peças visuais do Portal Grupo Sete: painel branco arredondado, cartão de indicador (rótulo em caixa alta,
 * número grande, selo verde com ícone) e ícones de traço fino.
 */

const TRACOS = {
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
export function Kpi({ rotulo, valor, nota, corNota, icone }) {
  return (
    <div style={s.cartao}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ ...s.cartaoRotulo, paddingTop: 4 }}>{rotulo}</div>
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
