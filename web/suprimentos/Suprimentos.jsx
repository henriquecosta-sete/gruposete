import React, { useEffect, useMemo, useState } from 'react';
import { COR, s, fmtData, fmtMoeda, estiloAba } from '../comum';
import { Kpi, Painel, TopoTela, useSincronizacao, naUrl } from '../ui';
import { sup, postar, entrada, rotulo, botaoPeq, EtiquetaPrioridade, Etiqueta, PRIORIDADE_COR, TIPO_NOME, diasDesde, tdM } from './base';
import Formulario from './Formulario';
import Detalhe from './Detalhe';
import PedidosAprovados from './PedidosAprovados';
import Logistica from './Logistica';

/**
 * Suprimentos: o fluxo de compras. Solicitação (itens da SSCrop) → aprovação → cotação (planilha/PDF para os
 * fornecedores e upload das respostas) → mapa de cotações → pedido → aprovação por alçada → nota fiscal.
 * Login próprio do fluxo: usuários, papéis e alçadas cadastrados aqui.
 */

const ORDEM_PRIORIDADE = { urgente: 0, alta: 1, normal: 2, baixa: 3 };
// quem age em cada etapa (para "Minhas pendências")
const QUEM_AGE = { rascunho: 'solicitante', aprovacao: 'aprovador', cotar: 'comprador', cotacao: 'comprador', mapa: 'comprador', aprovacao_pedido: 'aprovador_pedido' };

/** Login (também usado pelo portal publicado, em web/Portal.jsx: os usuários são os mesmos). */
export function Entrar({ configurar, aoEntrar, titulo = 'Entrar em Suprimentos' }) {
  const [f, setF] = useState({ nome: '', email: '', senha: '' });
  const [erro, setErro] = useState('');
  const enviar = async (e) => {
    e.preventDefault(); setErro('');
    try { await postar(configurar ? '/configurar' : '/entrar', f); aoEntrar(); } catch (x) { setErro(x.message); }
  };
  return (
    <div style={{ display: 'flex', justifyContent: 'center', padding: '40px 0' }}>
      <form onSubmit={enviar} style={{ ...s.painel, width: 400, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <h2 style={s.secao}>{configurar ? 'Configurar o fluxo de compras' : titulo}</h2>
        <div style={s.aviso}>{configurar ? 'Primeiro acesso: crie o usuário administrador. Depois cadastre solicitantes, aprovadores e compradores.' : 'Use o e-mail e a senha cadastrados no fluxo de compras.'}</div>
        {erro && <div style={{ ...s.erro, margin: 0 }}>{erro}</div>}
        {configurar && <label style={rotulo}>Nome<input style={entrada} value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} /></label>}
        <label style={rotulo}>E-mail<input style={entrada} type="email" autoComplete="username" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label style={rotulo}>Senha<input style={entrada} type="password" autoComplete={configurar ? 'new-password' : 'current-password'} value={f.senha} onChange={(e) => setF({ ...f, senha: e.target.value })} /></label>
        <button type="submit" style={s.botao}>{configurar ? 'Criar administrador' : 'Entrar'}</button>
      </form>
    </div>
  );
}

function Usuarios({ eu }) {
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
  const papeis = Object.entries(dados.papeis);
  return (
    <Painel titulo="Usuários do fluxo de compras" subtitulo="Papéis: quem solicita, aprova solicitações, compra e aprova pedidos. Alçada: valor máximo (R$) de pedido que a pessoa aprova; vazio = sem limite."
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
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', margin: '14px 0' }}>
            {papeis.map(([k, v]) => (
              <label key={k} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}>
                <input type="checkbox" checked={edit.papeis.includes(k)} onChange={(e) => setEdit({ ...edit, papeis: e.target.checked ? [...edit.papeis, k] : edit.papeis.filter((x) => x !== k) })} />{v}
              </label>
            ))}
            {edit.id && <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, marginLeft: 'auto' }}><input type="checkbox" checked={edit.ativo} onChange={(e) => setEdit({ ...edit, ativo: e.target.checked })} />Ativo</label>}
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

/** Cartão de uma solicitação no quadro do fluxo. */
function Cartao({ c, aoAbrir }) {
  const dias = diasDesde(c.desde);
  const pc = PRIORIDADE_COR[c.prioridade] || {};
  return (
    <button type="button" onClick={aoAbrir} style={{ textAlign: 'left', width: '100%', background: '#fff', border: `1px solid ${COR.borda}`, borderLeft: `4px solid ${pc.texto || COR.borda}`,
      borderRadius: 12, padding: '10px 12px', cursor: 'pointer', fontFamily: 'inherit', color: COR.texto, display: 'flex', flexDirection: 'column', gap: 6, boxShadow: '0 1px 2px rgba(20,40,20,0.05)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'center' }}>
        <b style={{ fontSize: 14, whiteSpace: 'nowrap' }}>{c.numero}</b>
        <EtiquetaPrioridade p={c.prioridade} />
      </div>
      <div style={{ fontSize: 12.5, color: COR.suave }}>{TIPO_NOME[c.tipo]} · {c.n_itens} {c.n_itens === 1 ? 'item' : 'itens'} · {c.solicitante}</div>
      {c.imobilizado && <div style={{ fontSize: 12, color: COR.texto, background: COR.fundo, borderRadius: 6, padding: '3px 6px' }}>🚜 {c.imobilizado}</div>}
      {c.status === 'reprovada' && <Etiqueta texto="Reprovada: corrigir" cor={COR.vermelho} fundo="#fdecea" />}
      {c.pedidos.length > 0 && <div style={{ fontSize: 12.5 }}>{c.pedidos.map((p) => p.fornecedor).join(', ')} · <b>{fmtMoeda(c.valor_brl, 'R$', { compacto: true })}</b></div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: dias > 3 ? '#9a5800' : COR.suave }}>
        <span>{c.etapa === 'concluida' ? `concluída ${fmtData(c.desde)}` : `${dias} dia(s) na etapa`}</span>
        {c.necessidade_em && c.etapa !== 'concluida' && <span style={{ color: c.necessidade_em.slice(0, 10) < new Date().toISOString().slice(0, 10) ? COR.vermelho : COR.suave }}>até {fmtData(c.necessidade_em)}</span>}
      </div>
    </button>
  );
}

export default function Suprimentos() {
  const sync = useSincronizacao();
  const [sessao, setSessao] = useState(null);
  const [cad, setCad] = useState(null);
  const [painel, setPainel] = useState(null);
  const [aba, setAba] = useState(() => naUrl().get('aba') || 'fluxo');
  const [aberta, setAberta] = useState(() => naUrl().get('sol') || null);
  const [editando, setEditando] = useState(null);
  const [busca, setBusca] = useState('');
  const [minhas, setMinhas] = useState(false);
  const [verFim, setVerFim] = useState(false);
  const [erro, setErro] = useState('');
  const [recarga, setRecarga] = useState(0);
  const [semNf, setSemNf] = useState(0);
  const [nLog, setNLog] = useState(0);

  const carregarSessao = () => sup('/sessao').then(setSessao).catch((e) => setErro(e.message));
  useEffect(() => { carregarSessao(); }, []);
  const eu = sessao?.usuario;
  useEffect(() => { if (eu) sup('/cadastros').then(setCad).catch((e) => setErro(e.message)); }, [eu?.id]);
  useEffect(() => { if (eu && aba === 'fluxo' && !aberta) sup('/painel').then(setPainel).catch((e) => setErro(e.message)); }, [eu?.id, aba, aberta, recarga]);
  useEffect(() => { if (eu) sup('/pedidos-aprovados').then((r) => setSemNf(r.pedidos.filter((p) => !p.nota_chave).length)).catch(() => {}); }, [eu?.id, aba, aberta, recarga]);
  // pendências de logística: pedidos a receber + romaneios em trânsito
  useEffect(() => { if (eu) sup('/logistica').then((r) => setNLog(r.pedidos.filter((p) => p.saldos.some((x) => x.a_receber > 0)).length + r.envios.filter((e) => e.status === 'em_transito').length)).catch(() => {}); }, [eu?.id, aba, aberta, recarga]);
  // guarda a tela na URL (voltar/atualizar mantém onde estava)
  useEffect(() => {
    const u = new URLSearchParams(window.location.search);
    if (aba === 'fluxo') u.delete('aba'); else u.set('aba', aba);
    if (aberta) u.set('sol', aberta); else u.delete('sol');
    window.history.replaceState(null, '', `${window.location.pathname}?${u}`);
  }, [aba, aberta]);

  const sair = async () => { await postar('/sair'); setPainel(null); carregarSessao(); };
  const pode = (papel) => eu && (eu.papeis.includes(papel) || eu.papeis.includes('admin'));

  const cards = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return (painel?.cards || []).filter((c) => (!t || [c.numero, c.solicitante, ...c.pedidos.map((p) => p.fornecedor)].join(' ').toLowerCase().includes(t))
      && (!minhas || (pode(QUEM_AGE[c.etapa || 'rascunho']) && (c.etapa !== 'rascunho' || c.solicitante_id === eu.id))))
      .sort((a, b) => (ORDEM_PRIORIDADE[a.prioridade] - ORDEM_PRIORIDADE[b.prioridade]) || String(a.desde).localeCompare(String(b.desde)));
  }, [painel, busca, minhas, eu]);

  if (!sessao) return <div style={s.pagina}>{erro ? <div style={s.erro}>{erro}</div> : 'Carregando…'}</div>;
  if (!eu) return <div style={s.pagina}><TopoTela titulo="Suprimentos" descricao="Fluxo de compras" sync={sync} /><Entrar configurar={sessao.configurar} aoEntrar={carregarSessao} /></div>;

  const colunas = (cad?.etapas || painel?.etapas || []).filter((e) => verFim || e.id !== 'concluida');
  const porEtapa = (id) => cards.filter((c) => (c.etapa || (c.status === 'reprovada' ? 'rascunho' : null)) === id);
  const abertos = (painel?.cards || []).filter((c) => c.etapa && c.etapa !== 'concluida');
  const pendentes = abertos.filter((c) => pode(QUEM_AGE[c.etapa]) && (c.etapa !== 'rascunho' || c.solicitante_id === eu.id));

  const abrir = (id) => { setAberta(id); setAba('fluxo'); window.scrollTo(0, 0); };

  return (
    <div style={s.pagina}>
      <TopoTela titulo="Suprimentos" descricao="Fluxo de compras: solicitação, aprovação, cotação, pedido, recebimento e envio ao destino" sync={sync} />
      {erro && <div style={s.erro}>{erro}</div>}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 18, flexWrap: 'wrap' }}>
        <button type="button" style={estiloAba(aba === 'fluxo')} onClick={() => { setAba('fluxo'); setAberta(null); setEditando(null); }}>Fluxo</button>
        {(pode('solicitante') || pode('comprador')) && <button type="button" style={estiloAba(aba === 'nova')} onClick={() => { setAba('nova'); setAberta(null); setEditando(null); }}>+ Nova solicitação</button>}
        <button type="button" style={estiloAba(aba === 'aprovados')} onClick={() => { setAba('aprovados'); setAberta(null); setEditando(null); }}>Pedidos aprovados · NF{semNf ? ` (${semNf} sem NF)` : ''}</button>
        <button type="button" style={estiloAba(aba === 'logistica')} onClick={() => { setAba('logistica'); setAberta(null); setEditando(null); }}>Recebimento e envio{nLog ? ` (${nLog})` : ''}</button>
        {pode('admin') && <button type="button" style={estiloAba(aba === 'usuarios')} onClick={() => { setAba('usuarios'); setAberta(null); }}>Usuários</button>}
        <span style={{ marginLeft: 'auto', fontSize: 13, color: COR.suave }}>{eu.nome} · {eu.papeis.map((p) => cad?.papeis?.[p] || p).join(', ')}{eu.alcada != null ? ` · alçada ${fmtMoeda(eu.alcada)}` : ''}</span>
        <button type="button" style={botaoPeq} onClick={sair}>Sair</button>
      </div>

      {aba === 'usuarios' && <Usuarios eu={eu} />}
      {aba === 'logistica' && <Logistica eu={eu} aoAbrir={(id) => abrir(id)} aoMudar={() => setRecarga((r) => r + 1)} />}
      {aba === 'aprovados' && <PedidosAprovados eu={eu} aoAbrir={(id) => abrir(id)} aoMudar={() => setRecarga((r) => r + 1)} />}
      {(aba === 'nova' || editando) && (
        <Formulario cadastros={cad} inicial={editando} aoCancelar={() => { setEditando(null); setAba('fluxo'); }}
          aoSalvar={(id) => { setEditando(null); setAba('fluxo'); setAberta(id); setRecarga((r) => r + 1); }} />
      )}
      {aba === 'fluxo' && aberta && !editando && (
        <Detalhe id={aberta} eu={eu} cadastros={cad} aoVoltar={() => { setAberta(null); setRecarga((r) => r + 1); }} aoEditar={(d) => setEditando(d)} />
      )}
      {aba === 'fluxo' && !aberta && (
        <>
          <div style={s.cartoes}>
            <Kpi rotulo="Solicitações em andamento" valor={abertos.length} icone="contrato" nota={`${abertos.filter((c) => c.prioridade === 'urgente').length} urgente(s)`} corNota={COR.vermelho} />
            <Kpi rotulo="Aguardando você" valor={pendentes.length} icone="sino" nota={pendentes.length ? 'clique em “Minhas pendências”' : 'nada pendente'} />
            <Kpi rotulo="Pedidos em aprovação" valor={abertos.filter((c) => c.etapa === 'aprovacao_pedido').length} icone="relogio"
              nota={fmtMoeda(abertos.filter((c) => c.etapa === 'aprovacao_pedido').reduce((t, c) => t + c.valor_brl, 0), 'R$', { compacto: true })} />
            <div role="button" tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => setAba('aprovados')} onKeyDown={(e) => { if (e.key === 'Enter') setAba('aprovados'); }}>
              <Kpi rotulo="Pedidos aprovados sem NF" valor={semNf} icone="caminhao" nota="clique para buscar a nota" />
            </div>
          </div>
          <Painel titulo="Fluxo das solicitações" subtitulo="Cada coluna é uma etapa; os cartões vêm por prioridade e tempo na etapa. Clique para abrir."
            acoes={(
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <input style={{ ...entrada, width: 240 }} placeholder="Procurar nº, solicitante, fornecedor" value={busca} onChange={(e) => setBusca(e.target.value)} />
                <button type="button" style={estiloAba(minhas)} onClick={() => setMinhas((m) => !m)}>Minhas pendências{pendentes.length ? ` (${pendentes.length})` : ''}</button>
                <button type="button" style={estiloAba(verFim)} onClick={() => setVerFim((m) => !m)}>Mostrar concluídas</button>
              </div>
            )} semRolagem>
            {!painel && <div style={s.aviso}>Carregando…</div>}
            {painel && !painel.cards.length && <div style={{ ...s.aviso, padding: 20, textAlign: 'center' }}>Nenhuma solicitação ainda. Comece em “+ Nova solicitação”.</div>}
            {painel && painel.cards.length > 0 && (
              <div style={{ display: 'grid', gridTemplateColumns: `repeat(${colunas.length}, minmax(190px, 1fr))`, gap: 10, overflowX: 'auto', paddingBottom: 6 }}>
                {colunas.map((e) => {
                  const lista = porEtapa(e.id);
                  return (
                    <div key={e.id} style={{ background: COR.fundo, borderRadius: 12, padding: 8, minHeight: 160 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 4px 8px', fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', color: '#3f4943' }}>
                        <span>{e.titulo}</span>
                        <span style={{ background: lista.length ? COR.verde : COR.trilha, color: lista.length ? '#fff' : COR.suave, borderRadius: 999, padding: '1px 8px' }}>{lista.length}</span>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {lista.map((c) => <Cartao key={c.id} c={c} aoAbrir={() => abrir(c.id)} />)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Painel>
        </>
      )}
    </div>
  );
}
