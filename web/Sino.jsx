import React, { useEffect, useRef, useState } from 'react';
import { COR, FONTE, fmtData, fmtMoeda } from './comum';
import { Icone } from './ui';
import { sup, EtiquetaPrioridade } from './suprimentos/base';

const INTERVALO_MS = 60000;
const TITULO = document.title;

/** Aviso do navegador (só com a permissão dada, pedida ao clicar no sino). */
function avisar(novos) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || !novos.length) return;
  const p = novos[0];
  const n = new Notification(novos.length === 1 ? `${p.acao}: ${p.numero}` : `${novos.length} novas etapas para você`, {
    body: novos.length === 1 ? `${p.sol ? '' : 'Solicitação de '}${p.solicitante}${p.imobilizado ? ` · ${p.imobilizado}` : ''}` : novos.map((x) => `${x.numero} · ${x.acao}`).join('\n'),
    tag: 'gs-pendencias',
  });
  n.onclick = () => { window.focus(); window.location.href = p.link || `?tela=suprimentos&sol=${p.sol || p.id}`; };
}

/**
 * Sino do portal: as etapas do fluxo de compras que chegaram para o usuário (/sup/pendencias), com o número no topo
 * e na aba do navegador. Confere a cada minuto, ao voltar para a aba e quando Suprimentos avisa que algo mudou
 * (evento gs-pendencias); quando chega uma etapa nova, mostra o aviso do navegador.
 */
export default function Sino() {
  const [dados, setDados] = useState(null);
  const [aberto, setAberto] = useState(false);
  const vistos = useRef(null); // ids já conhecidos (null: primeira carga, sem aviso)
  const caixa = useRef(null);

  useEffect(() => {
    let vivo = true;
    const conferir = () => sup('/pendencias').then((r) => {
      if (!vivo) return;
      if (vistos.current) avisar(r.itens.filter((x) => !vistos.current.has(x.id)));
      vistos.current = new Set(r.itens.map((x) => x.id));
      setDados(r);
    }).catch(() => {});
    conferir();
    const t = setInterval(conferir, INTERVALO_MS);
    const aoVoltar = () => { if (document.visibilityState === 'visible') conferir(); };
    document.addEventListener('visibilitychange', aoVoltar);
    window.addEventListener('gs-pendencias', conferir);
    return () => { vivo = false; clearInterval(t); document.removeEventListener('visibilitychange', aoVoltar); window.removeEventListener('gs-pendencias', conferir); };
  }, []);

  const total = dados?.total || 0;
  useEffect(() => { document.title = total ? `(${total}) ${TITULO}` : TITULO; }, [total]);
  useEffect(() => {
    if (!aberto) return undefined;
    const fora = (e) => { if (caixa.current && !caixa.current.contains(e.target)) setAberto(false); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [aberto]);

  if (!dados) return null;
  const clicar = () => {
    setAberto((a) => !a);
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  };

  return (
    <div ref={caixa} style={{ position: 'relative' }}>
      <button type="button" onClick={clicar} aria-label={total ? `${total} etapa(s) aguardando você` : 'Nada aguardando você'} title="Etapas aguardando você"
        style={{ position: 'relative', width: 38, height: 38, borderRadius: 10, border: `1px solid ${COR.borda}`, background: '#fff', cursor: 'pointer',
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: total ? COR.texto : COR.suave }}>
        <Icone nome="sino" tamanho={19} />
        {total > 0 && (
          <span style={{ position: 'absolute', top: -6, right: -6, minWidth: 18, height: 18, padding: '0 5px', boxSizing: 'border-box', borderRadius: 999,
            background: COR.vermelho, color: '#fff', fontSize: 11, fontWeight: 800, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{total}</span>
        )}
      </button>
      {aberto && (
        <div style={{ position: 'absolute', right: 0, top: 46, width: 360, background: '#fff', border: `1px solid ${COR.borda}`, borderRadius: 12,
          boxShadow: '0 8px 24px rgba(20,40,20,0.12)', zIndex: 50, fontFamily: FONTE, overflow: 'hidden' }}>
          <div style={{ padding: '12px 14px', borderBottom: `1px solid ${COR.borda}`, fontWeight: 800, fontSize: 14, color: COR.texto }}>
            Aguardando você{total ? ` (${total})` : ''}
          </div>
          {!total && <div style={{ padding: '18px 14px', fontSize: 13.5, color: COR.suave }}>Nenhuma etapa do fluxo de compras está com você.</div>}
          <div style={{ maxHeight: 380, overflowY: 'auto' }}>
            {dados.itens.map((p, n) => (
              <a key={p.id} href={p.link || `?tela=suprimentos&sol=${p.sol || p.id}`}
                style={{ display: 'block', padding: '10px 14px', textDecoration: 'none', color: COR.texto, background: n % 2 ? '#fafbfa' : '#fff', borderTop: n ? `1px solid ${COR.borda}` : 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <b style={{ fontSize: 13.5 }}>{p.acao}</b>
                  <EtiquetaPrioridade p={p.prioridade} />
                </div>
                <div style={{ fontSize: 12.5, color: COR.suave, marginTop: 3 }}>
                  {p.numero} · {p.solicitante}{p.valor_brl ? ` · ${fmtMoeda(p.valor_brl, 'R$', { compacto: true })}` : ''} · desde {fmtData(p.desde)}
                </div>
                {p.imobilizado && <div style={{ fontSize: 12, color: COR.suave, marginTop: 2 }}>{p.imobilizado}</div>}
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
