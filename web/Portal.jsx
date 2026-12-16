import React, { useEffect, useState } from 'react';
import { API, COR, FONTE } from './comum';
import { naUrl } from './ui';
import { TELAS } from './telas';
import { Entrar } from './suprimentos/Suprimentos';
import { sup, postar } from './suprimentos/base';
import Sino from './Sino';
import { RedefinirSenha, TrocarSenha } from './Senha';

/** /status; null se o portal pede login (401: site publicado, sem sessão). */
async function carregarStatus() {
  const resp = await fetch(`${API}/status`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  if (resp.status === 401) return null;
  if (!resp.ok) throw new Error(`Erro ${resp.status}`);
  return resp.json();
}

/**
 * Moldura do Portal Grupo Sete: cabeçalho com a marca e o menu das telas (web/telas.js).
 * A tela aberta fica na URL (?tela=contratos), então dá para compartilhar o link e usar o voltar do navegador.
 * Trocar de tela limpa os outros parâmetros (filtros e abas são de cada tela).
 */
export default function Portal() {
  const [status, setStatus] = useState(null);
  const [login, setLogin] = useState(null); // { configurar } quando o portal pede login
  const [sessao, setSessao] = useState(null); // usuário logado (login do portal / Suprimentos)
  const [tela, setTela] = useState(() => naUrl().get('tela') || TELAS[0].id);
  const [redefinir, setRedefinir] = useState(() => naUrl().get('redefinir') || ''); // link do e-mail "Esqueci minha senha"
  const [menu, setMenu] = useState(false);
  const [trocar, setTrocar] = useState(false);

  const carregar = () => {
    carregarStatus().then(async (st) => {
      const se = await sup('/sessao').catch(() => null);
      setSessao(se?.usuario || null);
      if (st) { setLogin(null); setStatus(st); } else { setStatus(null); setLogin({ configurar: Boolean(se?.configurar) }); }
    }).catch(() => setStatus({}));
  };
  useEffect(carregar, []);
  const sair = async () => {
    await postar('/sair').catch(() => {});
    window.location.reload();
  };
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
        {sessao && (
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 14, fontSize: 14, color: COR.suave }}>
            {status?.pode_ver_suprimentos && <Sino />}
            <div style={{ position: 'relative' }}>
              <button type="button" onClick={() => setMenu((m) => !m)} aria-expanded={menu} title="Minha conta"
                style={{ border: 'none', background: 'none', fontSize: 14, color: COR.suave, cursor: 'pointer', fontFamily: FONTE, padding: '6px 4px' }}>
                {sessao.nome} ▾
              </button>
              {menu && (
                <>
                  <div style={{ position: 'fixed', inset: 0, zIndex: 40 }} onClick={() => setMenu(false)} />
                  <div style={{ position: 'absolute', right: 0, top: '100%', marginTop: 6, zIndex: 41, background: '#fff', border: `1px solid ${COR.borda}`,
                    borderRadius: 10, boxShadow: '0 10px 30px rgba(0,0,0,0.12)', minWidth: 180, padding: 6 }}>
                    <button type="button" onClick={() => { setMenu(false); setTrocar(true); }}
                      style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: 'none', padding: '8px 10px', borderRadius: 6,
                        fontSize: 14, color: COR.texto, cursor: 'pointer', fontFamily: FONTE }}>Trocar senha</button>
                  </div>
                </>
              )}
            </div>
            <button type="button" onClick={sair} style={{ border: `1px solid ${COR.borda}`, background: '#fff', borderRadius: 8,
              padding: '6px 12px', fontSize: 13, fontWeight: 600, color: COR.texto, cursor: 'pointer', fontFamily: FONTE }}>Sair</button>
          </div>
        )}
      </header>
      {trocar && <TrocarSenha aoFechar={() => setTrocar(false)} />}
      {redefinir ? <main><RedefinirSenha token={redefinir} aoConcluir={() => { window.history.replaceState(null, '', '/'); setRedefinir(''); carregar(); }} /></main>
        : login ? <main><Entrar configurar={login.configurar} aoEntrar={carregar} titulo="Entrar no Portal Grupo Sete" /></main>
        : <main>{Tela ? <Tela key={atual.id} /> : status && !liberadas.length && (
          <div style={{ maxWidth: 520, margin: '60px auto', textAlign: 'center', color: COR.suave, fontSize: 15 }}>
            Seu usuário ainda não tem acesso a nenhuma tela. Peça ao administrador para marcar os seus papéis na
            tela Usuários.
          </div>
        )}</main>}
    </div>
  );
}
