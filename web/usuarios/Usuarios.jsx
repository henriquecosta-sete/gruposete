import React, { useEffect, useState } from 'react';
import { COR, s, fmtMoeda } from '../comum';
import { Painel } from '../ui';
import { sup, postar, entrada, rotulo, botaoPeq, Etiqueta, tdM } from '../suprimentos/base';
import { Entrar } from '../suprimentos/Suprimentos';

/**
 * Usuários do portal (só administrador): nome, e-mail, senha, perfis de acesso e alçada. Os perfis (tela × ver,
 * incluir, editar, excluir) liberam as telas do menu (no site publicado: api/index.js) e as partes do fluxo de compras. Rotas em /sup/usuarios (server/rotas/suprimentos.js).
 */

const lista = (t) => String(t || '').split(',').map((x) => x.trim()).filter(Boolean);
const titulo = { fontSize: 12, fontWeight: 700, color: COR.suave, textTransform: 'uppercase', letterSpacing: 0.5 };

function Cadastro({ eu, dados, recarregar }) {
  const [edit, setEdit] = useState(null);
  const [erro, setErro] = useState('');
  const salvar = async () => {
    setErro('');
    try { await postar('/usuarios', edit); setEdit(null); recarregar(); } catch (x) { setErro(x.message); }
  };
  const perfilDe = new Map(dados.perfis.map((x) => [x.id, x]));
  // fluxo de aprovação: qualquer usuário ativo pode ser escolhido (o atual continua na lista)
  const nomeDe = (id) => dados.usuarios.find((x) => x.id === id)?.nome || '–';
  const escolhiveis = (atual) => dados.usuarios.filter((x) => x.id === atual || Number(x.ativo));
  const escolha = (campo, rot, dica, semSi = false) => (
    <label style={rotulo} title={dica}>{rot}
      <select style={entrada} value={edit[campo] || ''} onChange={(e) => setEdit({ ...edit, [campo]: e.target.value || null })}>
        <option value="">{campo === 'superior_id' ? '— nenhum (topo: aprova qualquer valor) —' : '— não vinculado —'}</option>
        {escolhiveis(edit[campo]).filter((x) => !semSi || x.id !== edit.id).map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
      </select>
    </label>
  );
  const ehAdmin = (u) => lista(u.papeis).includes('admin');
  // abre solicitação (pelos perfis): precisa dos aprovadores vinculados
  const abreSolicitacao = (u) => ehAdmin(u) || lista(u.perfis).some((id) => lista(perfilDe.get(id)?.permissoes).includes('solicitacoes.incluir'));
  return (
    <Painel titulo="Usuários do portal" subtitulo="Cada pessoa tem um ou mais perfis de acesso (vale a soma). O administrador vê e faz tudo e é o único que sincroniza. Alçada: valor máximo (R$) de pedido que a pessoa aprova; acima dele, segue para o superior."
      acoes={<button type="button" style={s.botao} onClick={() => setEdit({ nome: '', email: '', senha: '', perfis: [], admin: false, alcada: '', ativo: true })}>Novo usuário</button>}>
      {erro && <div style={s.erro}>{erro}</div>}
      {edit && (
        <div style={{ background: COR.fundo, borderRadius: 12, padding: 16, marginBottom: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <label style={rotulo}>Nome<input style={entrada} value={edit.nome} onChange={(e) => setEdit({ ...edit, nome: e.target.value })} /></label>
            <label style={rotulo}>E-mail<input style={entrada} value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></label>
            <label style={rotulo}>{edit.id ? 'Nova senha (deixe vazio para manter)' : 'Senha inicial'}<input style={entrada} type="password" autoComplete="new-password" value={edit.senha || ''} onChange={(e) => setEdit({ ...edit, senha: e.target.value })} /></label>
            <label style={rotulo}>Alçada de pedido (R$)<input style={entrada} inputMode="decimal" value={edit.alcada ?? ''} placeholder="sem limite" onChange={(e) => setEdit({ ...edit, alcada: e.target.value })} /></label>
          </div>
          <div style={{ ...titulo, margin: '16px 0 6px' }}>Perfis de acesso</div>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
            {dados.perfis.map((x) => (
              <label key={x.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, opacity: edit.admin ? 0.5 : 1 }}>
                <input type="checkbox" disabled={edit.admin} checked={edit.perfis.includes(x.id)}
                  onChange={(e) => setEdit({ ...edit, perfis: e.target.checked ? [...edit.perfis, x.id] : edit.perfis.filter((y) => y !== x.id) })} />{x.nome}
              </label>
            ))}
            {!dados.perfis.length && <span style={s.aviso}>Nenhum perfil cadastrado: crie em "Perfis de acesso", abaixo.</span>}
          </div>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, marginTop: 10 }}>
            <input type="checkbox" checked={edit.admin} onChange={(e) => setEdit({ ...edit, admin: e.target.checked })} /><b>Administrador</b>
            <span style={{ color: COR.suave }}>(vê e faz tudo, cadastra usuários e perfis)</span>
          </label>
          <div style={{ ...titulo, margin: '16px 0 6px' }}>Fluxo de aprovação</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            {escolha('aprovador_sol_id', 'Quem aprova as solicitações dele', 'Sem aprovador vinculado, a pessoa não consegue enviar solicitações.')}
            {escolha('aprovador_ped_id', 'Quem aprova os pedidos dele', 'Primeiro aprovador dos pedidos das solicitações desta pessoa.')}
            {escolha('superior_id', 'Superior (acima da alçada)', 'Quando o pedido passa da alçada desta pessoa, depois dela a aprovação segue para o superior.', true)}
          </div>
          <div style={{ ...s.aviso, marginTop: 8 }}>Pedido acima da alçada: esta pessoa aprova e depois segue para o superior (e assim por diante). Quem não tem superior é o topo e aprova qualquer valor.</div>
          {edit.id && <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, margin: '14px 0' }}><input type="checkbox" checked={edit.ativo} onChange={(e) => setEdit({ ...edit, ativo: e.target.checked })} />Ativo</label>}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 10 }}>
            <button type="button" style={s.botaoSec} onClick={() => setEdit(null)}>Cancelar</button>
            <button type="button" style={s.botao} onClick={salvar}>Salvar</button>
          </div>
        </div>
      )}
      <table style={s.tabela}>
        <thead><tr><th style={s.th}>Nome</th><th style={s.th}>E-mail</th><th style={s.th}>Perfis</th><th style={{ ...s.th, textAlign: 'right' }}>Alçada</th><th style={s.th}>Aprovação</th><th style={s.th}>Situação</th><th style={s.th} /></tr></thead>
        <tbody>
          {dados.usuarios.map((u) => (
            <tr key={u.id}>
              <td style={tdM}><b>{u.nome}</b>{u.id === eu.id ? <span style={{ color: COR.suave }}> (você)</span> : null}</td>
              <td style={tdM}>{u.email}</td>
              <td style={tdM}>{ehAdmin(u) ? <b>Administrador</b> : lista(u.perfis).map((id) => perfilDe.get(id)?.nome).filter(Boolean).join(', ') || <span style={{ color: COR.vermelho }}>sem perfil</span>}</td>
              <td style={{ ...tdM, ...s.num }}>{u.alcada == null ? 'sem limite' : fmtMoeda(u.alcada)}</td>
              <td style={{ ...tdM, fontSize: 12.5 }}>
                {u.aprovador_sol_id || u.aprovador_ped_id
                  ? <>{u.aprovador_sol_id && <div>solicitação: <b>{nomeDe(u.aprovador_sol_id)}</b></div>}{u.aprovador_ped_id && <div>pedido: <b>{nomeDe(u.aprovador_ped_id)}</b></div>}</>
                  : abreSolicitacao(u) && <span style={{ color: COR.vermelho }}>sem aprovador vinculado</span>}
                {u.superior_id && <div style={{ color: COR.suave }}>superior: {nomeDe(u.superior_id)}</div>}
              </td>
              <td style={tdM}>{Number(u.ativo) ? <Etiqueta texto="Ativo" cor={COR.verdeForte} fundo={COR.verdeClaro} /> : <Etiqueta texto="Inativo" cor={COR.suave} fundo={COR.trilha} />}</td>
              <td style={{ ...tdM, textAlign: 'right' }}><button type="button" style={botaoPeq} onClick={() => setEdit({ ...u, senha: '', perfis: lista(u.perfis), admin: ehAdmin(u), alcada: u.alcada == null ? '' : String(Number(u.alcada)).replace('.', ','), ativo: Boolean(Number(u.ativo)) })}>Editar</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Painel>
  );
}

/** Perfis de acesso: tabela tela × ação (Ver, Incluir, Editar, Excluir); o usuário recebe um ou mais perfis. */
function Perfis({ dados, recarregar }) {
  const [edit, setEdit] = useState(null); // { id?, nome, permissoes: Set }
  const [erro, setErro] = useState('');
  const usam = (id) => dados.usuarios.filter((u) => lista(u.perfis).includes(id) && !lista(u.papeis).includes('admin')).length;
  const marcar = (rec, acao, ligado) => {
    const p = new Set(edit.permissoes);
    const temVer = dados.recursos[rec].acoes.includes('ver');
    if (ligado) { p.add(`${rec}.${acao}`); if (temVer && acao !== 'ver') p.add(`${rec}.ver`); } // incluir/editar/excluir já trazem o Ver
    else if (acao === 'ver') dados.recursos[rec].acoes.forEach((a) => p.delete(`${rec}.${a}`)); // sem Ver, sem o resto
    else p.delete(`${rec}.${acao}`);
    setEdit({ ...edit, permissoes: p });
  };
  const salvar = async () => {
    setErro('');
    try { await postar('/perfis', { id: edit.id, nome: edit.nome, permissoes: [...edit.permissoes] }); setEdit(null); recarregar(); } catch (x) { setErro(x.message); }
  };
  const excluir = async () => {
    if (!window.confirm(`Excluir o perfil "${edit.nome}"?`)) return;
    setErro('');
    try { await postar(`/perfis/${edit.id}/excluir`); setEdit(null); recarregar(); } catch (x) { setErro(x.message); }
  };
  const acoes = Object.entries(dados.acoes);
  return (
    <Painel titulo="Perfis de acesso" subtitulo="O que cada perfil vê e faz em cada tela. Mudou o perfil, muda para todos que o usam. Quem aprova solicitações e pedidos não é definido aqui: é o vínculo no cadastro do usuário (e a alçada)."
      acoes={<button type="button" style={s.botao} onClick={() => setEdit({ nome: '', permissoes: new Set() })}>Novo perfil</button>}>
      {erro && <div style={s.erro}>{erro}</div>}
      {edit && (
        <div style={{ background: COR.fundo, borderRadius: 12, padding: 16, marginBottom: 16 }}>
          <label style={{ ...rotulo, maxWidth: 360 }}>Nome do perfil<input style={entrada} value={edit.nome} onChange={(e) => setEdit({ ...edit, nome: e.target.value })} autoFocus={!edit.id} /></label>
          <table style={{ ...s.tabela, marginTop: 12, background: '#fff', borderRadius: 10 }}>
            <thead><tr><th style={s.th}>Tela</th>{acoes.map(([k, v]) => <th key={k} style={{ ...s.th, textAlign: 'center', width: 90 }}>{v}</th>)}</tr></thead>
            <tbody>
              {Object.entries(dados.recursos).map(([rec, r]) => (
                <tr key={rec}>
                  <td style={tdM}><b>{r.nome}</b>{r.ajuda && <div style={{ fontSize: 12, color: COR.suave }}>{r.ajuda}</div>}</td>
                  {acoes.map(([a]) => (
                    <td key={a} style={{ ...tdM, textAlign: 'center' }}>
                      {r.acoes.includes(a)
                        ? <input type="checkbox" aria-label={`${r.nome}: ${dados.acoes[a]}`} checked={edit.permissoes.has(`${rec}.${a}`)} onChange={(e) => marcar(rec, a, e.target.checked)} />
                        : <span style={{ color: COR.borda }}>—</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
            {edit.id && <button type="button" style={{ ...s.botaoSec, color: COR.vermelho, marginRight: 'auto' }} onClick={excluir}>Excluir perfil</button>}
            <button type="button" style={s.botaoSec} onClick={() => setEdit(null)}>Cancelar</button>
            <button type="button" style={s.botao} onClick={salvar}>Salvar perfil</button>
          </div>
        </div>
      )}
      <table style={s.tabela}>
        <thead><tr><th style={s.th}>Perfil</th><th style={s.th}>Telas</th><th style={{ ...s.th, textAlign: 'right' }}>Usuários</th><th style={s.th} /></tr></thead>
        <tbody>
          {dados.perfis.map((x) => {
            const perm = lista(x.permissoes);
            const telas = Object.entries(dados.recursos).filter(([rec]) => perm.some((p) => p.startsWith(`${rec}.`)))
              .map(([rec, r]) => `${r.nome} (${r.acoes.filter((a) => perm.includes(`${rec}.${a}`)).map((a) => dados.acoes[a].toLowerCase()).join(', ')})`);
            return (
              <tr key={x.id}>
                <td style={tdM}><b>{x.nome}</b></td>
                <td style={{ ...tdM, fontSize: 12.5, color: COR.suave }}>{telas.join(' · ') || 'nenhuma tela'}</td>
                <td style={{ ...tdM, ...s.num }}>{usam(x.id)}</td>
                <td style={{ ...tdM, textAlign: 'right' }}><button type="button" style={botaoPeq} onClick={() => setEdit({ id: x.id, nome: x.nome, permissoes: new Set(perm) })}>Editar</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Painel>
  );
}

/** Usuários e perfis: os dois usam o mesmo carregamento (/sup/usuarios). */
function CadastroEPerfis({ eu }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const recarregar = () => sup('/usuarios').then(setDados).catch((e) => setErro(e.message));
  useEffect(() => { recarregar(); }, []);
  if (!dados) return <Painel>{erro ? <div style={s.erro}>{erro}</div> : 'Carregando…'}</Painel>;
  return <><Cadastro eu={eu} dados={dados} recarregar={recarregar} /><Perfis dados={dados} recarregar={recarregar} /></>;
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
    <Painel titulo="Distribuição entre compradores" subtitulo="Para quem vai a solicitação aprovada. Sem comprador definido, ela fica na fila livre: qualquer comprador abre a cotação e assume a compra. Quem tem “Trocar o comprador da solicitação” no perfil troca o comprador de uma solicitação.">
      {erro && <div style={s.erro}>{erro}</div>}
      {ok && <div style={{ ...s.erro, background: COR.verdeClaro, color: COR.verdeForte }}>{ok}</div>}
      <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', marginBottom: 14 }}>
        {Object.entries(d.modos).map(([k, v]) => (
          <label key={k} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, fontWeight: d.modo === k ? 700 : 400, cursor: 'pointer' }}>
            <input type="radio" name="modo-dist" checked={d.modo === k} onChange={() => setD({ ...d, modo: k })} />{v}
          </label>
        ))}
      </div>
      {!d.compradores.length && <div style={{ ...s.aviso, marginBottom: 10 }}>Nenhum usuário ativo com perfil de comprador (Cotação, mapa e pedidos).</div>}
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

/** Regra de concorrência: quantas propostas a cotação precisa ter e a partir de qual valor do pedido (abaixo: dispensado). */
function RegraConcorrencia() {
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { sup('/regra-concorrencia').then((x) => setD({ minimo: String(x.minimo), a_partir_de: String(x.a_partir_de) })).catch((e) => setErro(e.message)); }, []);
  if (!d) return <Painel>{erro ? <div style={s.erro}>{erro}</div> : 'Carregando…'}</Painel>;
  const bruto = String(d.a_partir_de).trim();
  const valor = Number(bruto.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(bruto) ? bruto.replace(/\./g, '').replace(',', '.') : bruto) || 0; // 5.000,00, 5.000 ou 5000
  const salvar = async () => {
    setErro(''); setOk(''); setSalvando(true);
    try {
      await postar('/regra-concorrencia', { minimo: Number(d.minimo), a_partir_de: valor });
      setOk('Regra salva. O Painel de compras já mede por ela.');
    } catch (x) { setErro(x.message); } finally { setSalvando(false); }
  };
  return (
    <Painel titulo="Regra de concorrência" subtitulo="Quantas propostas a cotação precisa ter. Para não cotar várias vezes compras pequenas, a regra vale só a partir de um valor do pedido; abaixo dele o pedido fica dispensado. O Painel de compras mede por esta regra.">
      {erro && <div style={s.erro}>{erro}</div>}
      {ok && <div style={{ ...s.erro, background: COR.verdeClaro, color: COR.verdeForte }}>{ok}</div>}
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label style={rotulo}>Mínimo de propostas
          <input style={{ ...entrada, width: 120 }} type="number" min="1" max="10" step="1" value={d.minimo} onChange={(e) => setD({ ...d, minimo: e.target.value })} />
        </label>
        <label style={rotulo}>Vale para pedidos a partir de (R$)
          <input style={{ ...entrada, width: 180 }} inputMode="decimal" value={d.a_partir_de} onChange={(e) => setD({ ...d, a_partir_de: e.target.value })} placeholder="0" />
        </label>
        <button type="button" style={s.botao} disabled={salvando} onClick={salvar}>{salvando ? 'Salvando…' : 'Salvar regra'}</button>
      </div>
      <div style={{ ...s.aviso, marginTop: 10 }}>
        {valor > 0 ? `Pedidos de ${fmtMoeda(valor)} para cima precisam de ${d.minimo || '–'} ou mais propostas; abaixo disso, dispensados.` : `Todos os pedidos precisam de ${d.minimo || '–'} ou mais propostas (R$ 0: a regra vale sempre).`}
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
            : <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}><CadastroEPerfis eu={eu} /><Distribuicao /><RegraConcorrencia /></div>}
    </div>
  );
}
