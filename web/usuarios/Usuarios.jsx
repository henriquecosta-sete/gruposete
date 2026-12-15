import React, { useEffect, useState } from 'react';
import { COR, s, fmtMoeda } from '../comum';
import { Painel } from '../ui';
import { sup, postar, entrada, rotulo, botaoPeq, Etiqueta, tdM } from '../suprimentos/base';
import { Entrar } from '../suprimentos/Suprimentos';

/**
 * Usuários do portal (só administrador): nome, e-mail, senha, papéis e alçada. Os papéis liberam as telas do menu
 * (no site publicado: api/index.js) e as etapas do fluxo de compras. Rotas em /sup/usuarios (server/rotas/suprimentos.js).
 */

function Cadastro({ eu }) {
  const [dados, setDados] = useState(null);
  const [edit, setEdit] = useState(null);
  const [erro, setErro] = useState('');
  const carregar = () => sup('/usuarios').then(setDados).catch((e) => setErro(e.message));
  useEffect(() => { carregar(); }, []);
  const salvar = async () => {
    setErro('');
    try { await postar('/usuarios', edit); setEdit(null); carregar(); } catch (x) { setErro(x.message); }
  };
  if (!dados) return <Painel>{erro ? <div style={s.erro}>{erro}</div> : 'Carregando…'}</Painel>;
  const doFluxo = new Set(dados.papeis_suprimentos || []);
  const grupos = [
    ['Telas do portal', Object.entries(dados.papeis).filter(([k]) => !doFluxo.has(k) && k !== 'admin')],
    ['Fluxo de compras (Suprimentos)', Object.entries(dados.papeis).filter(([k]) => doFluxo.has(k) && k !== 'admin')],
    ['Acesso total', Object.entries(dados.papeis).filter(([k]) => k === 'admin')],
  ];
  return (
    <Painel titulo="Usuários do portal" subtitulo="Os papéis liberam as telas (Lavouras, Contratos, Compras e Financeiro) e as etapas do fluxo de compras. O administrador vê tudo e é o único que sincroniza. Alçada: valor máximo (R$) de pedido que a pessoa aprova; vazio = sem limite."
      acoes={<button type="button" style={s.botao} onClick={() => setEdit({ nome: '', email: '', senha: '', papeis: ['solicitante'], alcada: '', ativo: true })}>Novo usuário</button>}>
      {erro && <div style={s.erro}>{erro}</div>}
      {edit && (
        <div style={{ background: COR.fundo, borderRadius: 12, padding: 16, marginBottom: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <label style={rotulo}>Nome<input style={entrada} value={edit.nome} onChange={(e) => setEdit({ ...edit, nome: e.target.value })} /></label>
            <label style={rotulo}>E-mail<input style={entrada} value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></label>
            <label style={rotulo}>{edit.id ? 'Nova senha (deixe vazio para manter)' : 'Senha inicial'}<input style={entrada} type="password" autoComplete="new-password" value={edit.senha || ''} onChange={(e) => setEdit({ ...edit, senha: e.target.value })} /></label>
            <label style={rotulo}>Alçada de pedido (R$)<input style={entrada} inputMode="decimal" value={edit.alcada ?? ''} placeholder="sem limite" onChange={(e) => setEdit({ ...edit, alcada: e.target.value })} /></label>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, margin: '14px 0' }}>
            {grupos.map(([nome, lista]) => (
              <div key={nome} style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: COR.suave, textTransform: 'uppercase', letterSpacing: 0.5, width: 230 }}>{nome}</span>
                {lista.map(([k, v]) => (
                  <label key={k} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}>
                    <input type="checkbox" checked={edit.papeis.includes(k)} onChange={(e) => setEdit({ ...edit, papeis: e.target.checked ? [...edit.papeis, k] : edit.papeis.filter((x) => x !== k) })} />{v}
                  </label>
                ))}
              </div>
            ))}
            {edit.id && <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}><input type="checkbox" checked={edit.ativo} onChange={(e) => setEdit({ ...edit, ativo: e.target.checked })} />Ativo</label>}
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" style={s.botaoSec} onClick={() => setEdit(null)}>Cancelar</button>
            <button type="button" style={s.botao} onClick={salvar}>Salvar</button>
          </div>
        </div>
      )}
      <table style={s.tabela}>
        <thead><tr><th style={s.th}>Nome</th><th style={s.th}>E-mail</th><th style={s.th}>Papéis</th><th style={{ ...s.th, textAlign: 'right' }}>Alçada</th><th style={s.th}>Situação</th><th style={s.th} /></tr></thead>
        <tbody>
          {dados.usuarios.map((u) => (
            <tr key={u.id}>
              <td style={tdM}><b>{u.nome}</b>{u.id === eu.id ? <span style={{ color: COR.suave }}> (você)</span> : null}</td>
              <td style={tdM}>{u.email}</td>
              <td style={tdM}>{String(u.papeis || '').split(',').filter(Boolean).map((p) => dados.papeis[p]).join(', ')}</td>
              <td style={{ ...tdM, ...s.num }}>{u.alcada == null ? 'sem limite' : fmtMoeda(u.alcada)}</td>
              <td style={tdM}>{Number(u.ativo) ? <Etiqueta texto="Ativo" cor={COR.verdeForte} fundo={COR.verdeClaro} /> : <Etiqueta texto="Inativo" cor={COR.suave} fundo={COR.trilha} />}</td>
              <td style={{ ...tdM, textAlign: 'right' }}><button type="button" style={botaoPeq} onClick={() => setEdit({ ...u, senha: '', papeis: String(u.papeis || '').split(',').filter(Boolean), alcada: u.alcada == null ? '' : String(Number(u.alcada)).replace('.', ','), ativo: Boolean(Number(u.ativo)) })}>Editar</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Painel>
  );
}

export default function Usuarios() {
  const [sessao, setSessao] = useState(null);
  const [erro, setErro] = useState('');
  const carregarSessao = () => sup('/sessao').then(setSessao).catch((e) => setErro(e.message));
  useEffect(() => { carregarSessao(); }, []);
  const eu = sessao?.usuario;
  return (
    <div style={s.pagina}>
      <div style={s.topo}>
        <div>
          <h1 style={s.titulo}>Usuários</h1>
          <div style={{ ...s.aviso, fontSize: 14, marginTop: 4 }}>Quem entra no portal e o que cada pessoa vê e faz</div>
        </div>
      </div>
      {!sessao ? (erro ? <div style={s.erro}>{erro}</div> : 'Carregando…')
        : !eu ? <Entrar configurar={sessao.configurar} aoEntrar={carregarSessao} titulo="Entre como administrador" />
          : !eu.papeis.includes('admin') ? <div style={s.erro}>Só o administrador cadastra usuários.</div>
            : <Cadastro eu={eu} />}
    </div>
  );
}
