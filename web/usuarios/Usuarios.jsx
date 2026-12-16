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
  // fluxo de aprovação: quem pode ser escolhido em cada vínculo (ativos com o papel; o atual continua na lista)
  const nomeDe = (id) => dados.usuarios.find((x) => x.id === id)?.nome || '–';
  const comPapel = (papel, atual) => dados.usuarios.filter((x) => x.id === atual || (Number(x.ativo)
    && String(x.papeis || '').split(',').some((p) => p === papel || p === 'admin')));
  const escolha = (campo, rot, papel, dica, semSi = false) => (
    <label style={rotulo} title={dica}>{rot}
      <select style={entrada} value={edit[campo] || ''} onChange={(e) => setEdit({ ...edit, [campo]: e.target.value || null })}>
        <option value="">{campo === 'superior_id' ? '— nenhum (topo: aprova qualquer valor) —' : '— não vinculado —'}</option>
        {comPapel(papel, edit[campo]).filter((x) => !semSi || x.id !== edit.id).map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
      </select>
    </label>
  );
  const doFluxo = new Set(dados.papeis_suprimentos || []);
  const grupos = [
    ['Telas do portal', Object.entries(dados.papeis).filter(([k]) => !doFluxo.has(k) && k !== 'admin')],
    ['Fluxo de compras (Suprimentos)', Object.entries(dados.papeis).filter(([k]) => doFluxo.has(k) && k !== 'admin')],
    ['Acesso total', Object.entries(dados.papeis).filter(([k]) => k === 'admin')],
  ];
  return (
    <Painel titulo="Usuários do portal" subtitulo="Os papéis liberam as telas (Lavouras, Contratos, Compras, Financeiro e Suprimentos) e as etapas do fluxo de compras. O administrador vê tudo e é o único que sincroniza. Alçada: valor máximo (R$) de pedido que a pessoa aprova; acima dele, segue para o superior."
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
          <div style={{ fontSize: 12, fontWeight: 700, color: COR.suave, textTransform: 'uppercase', letterSpacing: 0.5, margin: '16px 0 6px' }}>Fluxo de aprovação</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            {escolha('aprovador_sol_id', 'Quem aprova as solicitações dele', 'aprovador', 'Sem aprovador vinculado, a pessoa não consegue enviar solicitações.')}
            {escolha('aprovador_ped_id', 'Quem aprova os pedidos dele', 'aprovador_pedido', 'Primeiro aprovador dos pedidos das solicitações desta pessoa.')}
            {escolha('superior_id', 'Superior (acima da alçada)', 'aprovador_pedido', 'Quando o pedido passa da alçada desta pessoa, depois dela a aprovação segue para o superior.', true)}
          </div>
          <div style={{ ...s.aviso, marginTop: 8 }}>Pedido acima da alçada: esta pessoa aprova e depois segue para o superior (e assim por diante). Quem não tem superior é o topo e aprova qualquer valor.</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, margin: '14px 0' }}>
            {grupos.map(([nome, lista]) => (
              <div key={nome} style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: COR.suave, textTransform: 'uppercase', letterSpacing: 0.5, width: 230 }}>{nome}</span>
                {lista.map(([k, v]) => {
                  // a tela Suprimentos já vem com qualquer papel do fluxo de compras
                  const peloFluxo = k === 'suprimentos' && edit.papeis.some((p) => doFluxo.has(p));
                  return (
                    <label key={k} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, color: peloFluxo ? COR.suave : undefined }} title={peloFluxo ? 'Incluído pelos papéis do fluxo de compras marcados abaixo' : undefined}>
                      <input type="checkbox" checked={peloFluxo || edit.papeis.includes(k)} disabled={peloFluxo}
                        onChange={(e) => setEdit({ ...edit, papeis: e.target.checked ? [...edit.papeis, k] : edit.papeis.filter((x) => x !== k) })} />
                      {v}{peloFluxo && <span style={{ fontSize: 12 }}>(incluído pelos papéis do fluxo)</span>}
                    </label>
                  );
                })}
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
        <thead><tr><th style={s.th}>Nome</th><th style={s.th}>E-mail</th><th style={s.th}>Papéis</th><th style={{ ...s.th, textAlign: 'right' }}>Alçada</th><th style={s.th}>Aprovação</th><th style={s.th}>Situação</th><th style={s.th} /></tr></thead>
        <tbody>
          {dados.usuarios.map((u) => (
            <tr key={u.id}>
              <td style={tdM}><b>{u.nome}</b>{u.id === eu.id ? <span style={{ color: COR.suave }}> (você)</span> : null}</td>
              <td style={tdM}>{u.email}</td>
              <td style={tdM}>{String(u.papeis || '').split(',').filter(Boolean).map((p) => dados.papeis[p]).join(', ')}</td>
              <td style={{ ...tdM, ...s.num }}>{u.alcada == null ? 'sem limite' : fmtMoeda(u.alcada)}</td>
              <td style={{ ...tdM, fontSize: 12.5 }}>
                {u.aprovador_sol_id || u.aprovador_ped_id
                  ? <>{u.aprovador_sol_id && <div>solicitação: <b>{nomeDe(u.aprovador_sol_id)}</b></div>}{u.aprovador_ped_id && <div>pedido: <b>{nomeDe(u.aprovador_ped_id)}</b></div>}</>
                  : String(u.papeis || '').split(',').some((p) => p === 'solicitante' || p === 'comprador') && <span style={{ color: COR.vermelho }}>sem aprovador vinculado</span>}
                {u.superior_id && <div style={{ color: COR.suave }}>superior: {nomeDe(u.superior_id)}</div>}
              </td>
              <td style={tdM}>{Number(u.ativo) ? <Etiqueta texto="Ativo" cor={COR.verdeForte} fundo={COR.verdeClaro} /> : <Etiqueta texto="Inativo" cor={COR.suave} fundo={COR.trilha} />}</td>
              <td style={{ ...tdM, textAlign: 'right' }}><button type="button" style={botaoPeq} onClick={() => setEdit({ ...u, senha: '', papeis: String(u.papeis || '').split(',').filter(Boolean), alcada: u.alcada == null ? '' : String(Number(u.alcada)).replace('.', ','), ativo: Boolean(Number(u.ativo)) })}>Editar</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Painel>
  );
}

/** Para qual comprador vai a solicitação aprovada: pela categoria dos itens ou para quem abrir a cotação primeiro. */
function Distribuicao() {
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  const [salvando, setSalvando] = useState(false);
  const carregar = () => sup('/distribuicao').then((x) => setD({ ...x, mapa: Object.fromEntries(x.regras.map((r) => [r.categoria_id, r.usuario_id])) })).catch((e) => setErro(e.message));
  useEffect(() => { carregar(); }, []);
  if (!d) return <Painel>{erro ? <div style={s.erro}>{erro}</div> : 'Carregando…'}</Painel>;
  const salvar = async () => {
    setErro(''); setOk(''); setSalvando(true);
    try {
      await postar('/distribuicao', { modo: d.modo, regras: Object.entries(d.mapa).filter(([, u]) => u).map(([categoria_id, usuario_id]) => ({ categoria_id: Number(categoria_id), usuario_id })) });
      setOk('Distribuição salva. Vale para as próximas solicitações aprovadas.');
    } catch (x) { setErro(x.message); } finally { setSalvando(false); }
  };
  const semRegra = d.categorias.filter((c) => !d.mapa[c.id]).length;
  return (
    <Painel titulo="Distribuição entre compradores" subtitulo="Para quem vai a solicitação aprovada. Sem comprador definido, ela fica na fila livre: qualquer comprador abre a cotação e assume a compra. O papel Gestor de compras troca o comprador de uma solicitação.">
      {erro && <div style={s.erro}>{erro}</div>}
      {ok && <div style={{ ...s.erro, background: COR.verdeClaro, color: COR.verdeForte }}>{ok}</div>}
      <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', marginBottom: 14 }}>
        {Object.entries(d.modos).map(([k, v]) => (
          <label key={k} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, fontWeight: d.modo === k ? 700 : 400, cursor: 'pointer' }}>
            <input type="radio" name="modo-dist" checked={d.modo === k} onChange={() => setD({ ...d, modo: k })} />{v}
          </label>
        ))}
      </div>
      {!d.compradores.length && <div style={{ ...s.aviso, marginBottom: 10 }}>Nenhum usuário ativo com o papel Comprador.</div>}
      {d.modo === 'categoria' && (
        <>
          <div style={{ ...s.aviso, marginBottom: 8 }}>A solicitação vai para o comprador da categoria com mais itens (empate: a do primeiro item). Itens livres, fora do cadastro, ou categoria sem comprador: fila livre.{semRegra ? ` ${semRegra} categoria(s) sem comprador.` : ''}</div>
          <table style={s.tabela}>
            <thead><tr><th style={s.th}>Categoria (SSCrop)</th><th style={{ ...s.th, textAlign: 'right' }}>Itens</th><th style={s.th}>Comprador</th></tr></thead>
            <tbody>
              {d.categorias.map((c) => (
                <tr key={c.id}>
                  <td style={tdM}>{c.nome}</td>
                  <td style={{ ...tdM, ...s.num }}>{c.n_itens}</td>
                  <td style={tdM}>
                    <select style={{ ...entrada, minWidth: 220 }} value={d.mapa[c.id] || ''} onChange={(e) => setD({ ...d, mapa: { ...d.mapa, [c.id]: e.target.value } })}>
                      <option value="">Fila livre</option>
                      {d.compradores.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
        <button type="button" style={s.botao} disabled={salvando} onClick={salvar}>{salvando ? 'Salvando…' : 'Salvar distribuição'}</button>
      </div>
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
            : <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}><Cadastro eu={eu} /><Distribuicao /></div>}
    </div>
  );
}
