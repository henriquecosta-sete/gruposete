import React from 'react';
import { createRoot } from 'react-dom/client';
import Lavouras from '../../web/Lavouras.jsx';
import { COR, FONTE } from '../../web/comum';
import { Icone } from '../../web/ui.jsx';

/** Moldura do Portal Grupo Sete para rodar a tela localmente: faixa de aviso, cabeçalho e conteúdo. */
function Portal({ usuario, children }) {
  const iniciais = usuario.nome.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <div style={{ minHeight: '100vh', background: COR.fundo, fontFamily: FONTE, color: COR.texto }}>
      <div style={{ background: COR.amareloFundo, color: COR.amareloTexto, borderBottom: '1px solid #efe2a6',
        padding: '8px 32px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, fontWeight: 700, gap: 16 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <Icone nome="banco" tamanho={15} /> Base SSCrop conectada:
          <span style={{ background: '#fff', border: '1px solid #efe2a6', borderRadius: 6, padding: '2px 8px', letterSpacing: '0.04em' }}>LOCAL</span>
        </span>
        <span style={{ letterSpacing: '0.04em' }}>PORTAL GRUPO SETE</span>
      </div>
      <header style={{ background: '#fff', borderBottom: `1px solid ${COR.borda}`, padding: '14px 32px',
        display: 'flex', alignItems: 'center', gap: 20 }}>
        <span style={{ color: COR.texto, display: 'inline-flex' }}><Icone nome="menu" tamanho={22} /></span>
        <span style={{ width: 34, height: 34, borderRadius: 10, background: COR.texto, color: COR.verde, display: 'inline-flex',
          alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontSize: 18 }}>7</span>
        <div style={{ lineHeight: 1.2 }}>
          <div style={{ fontWeight: 800, fontSize: 18 }}>Portal Grupo Sete</div>
          <div style={{ fontSize: 13, color: COR.suave }}>Lavouras e produtividade</div>
        </div>
        <div style={{ flex: 1 }} />
        <span style={{ width: 40, height: 40, borderRadius: 10, border: `1px solid ${COR.borda}`, display: 'inline-flex',
          alignItems: 'center', justifyContent: 'center', color: COR.suave }}><Icone nome="sino" tamanho={18} /></span>
        <div style={{ borderLeft: `1px solid ${COR.borda}`, paddingLeft: 20, display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ textAlign: 'right', lineHeight: 1.25 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{usuario.nome}</div>
            <div style={{ fontWeight: 700, fontSize: 12, color: COR.verdeForte }}>{usuario.papel}</div>
          </div>
          <span style={{ width: 40, height: 40, borderRadius: '50%', background: COR.verdeClaro, color: COR.verdeForte,
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 14 }}>{iniciais}</span>
        </div>
      </header>
      <main>{children}</main>
    </div>
  );
}

createRoot(document.getElementById('raiz')).render(
  <Portal usuario={{ nome: 'Henrique Alcantara', papel: 'Gestor' }}>
    <Lavouras />
  </Portal>,
);
