import React, { useState } from 'react';
import { COR, s } from './comum';
import { postar, entrada, rotulo, Janela } from './suprimentos/base';

/**
 * Senha do portal: "Esqueci minha senha" (pede o link por e-mail, na tela de login), a página do link
 * (?redefinir=token: cria a senha nova e já entra) e "Trocar senha" (menu do nome, com a senha atual).
 */

const ok = { fontSize: 13.5, color: '#2d6a1d', background: '#eef7e9', border: '1px solid #cfe6c4', borderRadius: 10, padding: '10px 12px' };

/** Confere a senha nova e a confirmação; devolve a mensagem de erro ou ''. */
const conferir = (nova, confirma) => {
  if (nova.length < 6) return 'A nova senha precisa de 6 caracteres ou mais.';
  if (nova !== confirma) return 'A confirmação não é igual à senha nova.';
  return '';
};

/** Na tela de login: pede o link para criar uma senha nova. */
export function EsqueciSenha({ emailInicial = '', aoVoltar }) {
  const [email, setEmail] = useState(emailInicial);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [enviando, setEnviando] = useState(false);
  const enviar = async (e) => {
    e.preventDefault(); setErro(''); setEnviando(true);
    try { const r = await postar('/senha/esqueci', { email }); setAviso(r.mensagem); } catch (x) { setErro(x.message); }
    setEnviando(false);
  };
  return (
    <form onSubmit={enviar} style={{ ...s.painel, width: 400, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <h2 style={s.secao}>Esqueci minha senha</h2>
      {aviso ? <div style={ok}>{aviso}</div>
        : <div style={s.aviso}>Informe o e-mail cadastrado. Enviamos um link para você criar uma senha nova.</div>}
      {erro && <div style={{ ...s.erro, margin: 0 }}>{erro}</div>}
      {!aviso && <label style={rotulo}>E-mail<input style={entrada} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></label>}
      {!aviso && <button type="submit" style={{ ...s.botao, opacity: enviando ? 0.6 : 1 }} disabled={enviando}>{enviando ? 'Enviando…' : 'Enviar link'}</button>}
      <button type="button" onClick={aoVoltar} style={{ ...s.botaoSec }}>Voltar para o login</button>
    </form>
  );
}

/** Página do link do e-mail: cria a senha nova e entra no portal. */
export function RedefinirSenha({ token, aoConcluir }) {
  const [f, setF] = useState({ nova: '', confirma: '' });
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const enviar = async (e) => {
    e.preventDefault();
    const falta = conferir(f.nova, f.confirma);
    if (falta) { setErro(falta); return; }
    setErro(''); setEnviando(true);
    try { await postar('/senha/redefinir', { token, nova: f.nova }); aoConcluir(); } catch (x) { setErro(x.message); setEnviando(false); }
  };
  return (
    <div style={{ display: 'flex', justifyContent: 'center', padding: '40px 0' }}>
      <form onSubmit={enviar} style={{ ...s.painel, width: 400, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <h2 style={s.secao}>Criar senha nova</h2>
        <div style={s.aviso}>Escolha a sua senha nova (6 caracteres ou mais). Depois de salvar, você já entra no portal.</div>
        {erro && <div style={{ ...s.erro, margin: 0 }}>{erro}</div>}
        <label style={rotulo}>Senha nova<input style={entrada} type="password" autoComplete="new-password" value={f.nova} onChange={(e) => setF({ ...f, nova: e.target.value })} autoFocus /></label>
        <label style={rotulo}>Repita a senha nova<input style={entrada} type="password" autoComplete="new-password" value={f.confirma} onChange={(e) => setF({ ...f, confirma: e.target.value })} /></label>
        <button type="submit" style={{ ...s.botao, opacity: enviando ? 0.6 : 1 }} disabled={enviando}>{enviando ? 'Salvando…' : 'Salvar e entrar'}</button>
        <a href="/" style={{ fontSize: 13, color: COR.suave, textAlign: 'center' }}>Voltar para o login</a>
      </form>
    </div>
  );
}

/** Menu do nome: troca a senha de quem está logado (pede a atual). */
export function TrocarSenha({ aoFechar }) {
  const [f, setF] = useState({ atual: '', nova: '', confirma: '' });
  const [erro, setErro] = useState('');
  const [feito, setFeito] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const enviar = async (e) => {
    e.preventDefault();
    const falta = conferir(f.nova, f.confirma);
    if (falta) { setErro(falta); return; }
    setErro(''); setEnviando(true);
    try { await postar('/senha', { atual: f.atual, nova: f.nova }); setFeito(true); } catch (x) { setErro(x.message); }
    setEnviando(false);
  };
  return (
    <Janela titulo="Trocar senha" largura={420} aoFechar={aoFechar}>
      {feito ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={ok}>Senha trocada. Use a senha nova no próximo acesso.</div>
          <button type="button" style={s.botao} onClick={aoFechar}>Fechar</button>
        </div>
      ) : (
        <form onSubmit={enviar} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {erro && <div style={{ ...s.erro, margin: 0 }}>{erro}</div>}
          <label style={rotulo}>Senha atual<input style={entrada} type="password" autoComplete="current-password" value={f.atual} onChange={(e) => setF({ ...f, atual: e.target.value })} autoFocus /></label>
          <label style={rotulo}>Senha nova<input style={entrada} type="password" autoComplete="new-password" value={f.nova} onChange={(e) => setF({ ...f, nova: e.target.value })} /></label>
          <label style={rotulo}>Repita a senha nova<input style={entrada} type="password" autoComplete="new-password" value={f.confirma} onChange={(e) => setF({ ...f, confirma: e.target.value })} /></label>
          <button type="submit" style={{ ...s.botao, opacity: enviando ? 0.6 : 1 }} disabled={enviando}>{enviando ? 'Salvando…' : 'Salvar senha nova'}</button>
        </form>
      )}
    </Janela>
  );
}
