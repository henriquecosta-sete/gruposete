import React from 'react';
import { createRoot } from 'react-dom/client';
import Lavouras from '../../web/Lavouras.jsx';
import { COR, FONTE } from '../../web/comum';

/** Moldura do Portal Grupo Sete para rodar a tela localmente: cabeçalho com a marca e o conteúdo. */
function Portal({ children }) {
  return (
    <div style={{ minHeight: '100vh', background: COR.fundo, fontFamily: FONTE, color: COR.texto }}>
      <header style={{ background: '#fff', borderBottom: `1px solid ${COR.borda}`, padding: '14px 32px',
        display: 'flex', alignItems: 'center', gap: 16 }}>
        <span style={{ width: 34, height: 34, borderRadius: 10, background: COR.texto, color: COR.verde, display: 'inline-flex',
          alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontSize: 18 }}>7</span>
        <div style={{ lineHeight: 1.2 }}>
          <div style={{ fontWeight: 800, fontSize: 18 }}>Portal Grupo Sete</div>
          <div style={{ fontSize: 13, color: COR.suave }}>Lavouras e produtividade</div>
        </div>
      </header>
      <main>{children}</main>
    </div>
  );
}

createRoot(document.getElementById('raiz')).render(
  <Portal>
    <Lavouras />
  </Portal>,
);
