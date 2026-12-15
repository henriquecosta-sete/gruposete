import React, { useEffect, useState } from 'react';
import { COR, FONTE, pedir } from './comum';
import { naUrl } from './ui';
import { TELAS } from './telas';

/**
 * Moldura do Portal Grupo Sete: cabeçalho com a marca e o menu das telas (web/telas.js).
 * A tela aberta fica na URL (?tela=contratos), então dá para compartilhar o link e usar o voltar do navegador.
 * Trocar de tela limpa os outros parâmetros (filtros e abas são de cada tela).
 */
export default function Portal() {
  const [status, setStatus] = useState(null);
  const [tela, setTela] = useState(() => naUrl().get('tela') || TELAS[0].id);

  useEffect(() => { pedir('/status').then(setStatus).catch(() => setStatus({})); }, []);
  useEffect(() => {
    const voltar = () => setTela(naUrl().get('tela') || TELAS[0].id);
    window.addEventListener('popstate', voltar);
    return () => window.removeEventListener('popstate', voltar);
  }, []);

  const liberadas = TELAS.filter((t) => !t.permissao || (status && status[t.permissao]));
  const atual = liberadas.find((t) => t.id === tela) || (status ? liberadas[0] : TELAS.find((t) => t.id === tela && !t.permissao)) || null;
  const abrir = (id) => {
    if (id === atual?.id) return;
    window.history.pushState(null, '', `?tela=${id}`);
    setTela(id);
  };
  const Tela = atual?.componente;

  return (
    <div style={{ minHeight: '100vh', background: COR.fundo, fontFamily: FONTE, color: COR.texto }}>
      <header style={{ background: '#fff', borderBottom: `1px solid ${COR.borda}`, padding: '0 32px',
        display: 'flex', alignItems: 'center', gap: 40, minHeight: 64 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ width: 34, height: 34, borderRadius: 10, background: COR.texto, color: COR.verde, display: 'inline-flex',
            alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontSize: 18 }}>7</span>
          <span style={{ fontWeight: 800, fontSize: 18 }}>Portal Grupo Sete</span>
        </div>
        <nav style={{ display: 'flex', gap: 28, alignSelf: 'stretch' }} aria-label="Telas do portal">
          {liberadas.map((t) => {
            const ativa = t.id === atual?.id;
            return (
              <a key={t.id} href={`?tela=${t.id}`} aria-current={ativa ? 'page' : undefined}
                onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); abrir(t.id); }}
                style={{ display: 'flex', alignItems: 'center', textDecoration: 'none', fontSize: 15,
                  fontWeight: ativa ? 700 : 600, color: ativa ? COR.texto : COR.suave,
                  borderBottom: `3px solid ${ativa ? COR.verde : 'transparent'}`, paddingTop: 3 }}>
                {t.titulo}
              </a>
            );
          })}
        </nav>
      </header>
      <main>{Tela && <Tela key={atual.id} />}</main>
    </div>
  );
}
