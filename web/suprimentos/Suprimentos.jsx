import React, { useEffect, useMemo, useState } from 'react';
import { COR, s, fmtData, fmtMoeda, estiloAba } from '../comum';
import { Kpi, Painel, TopoTela, useSincronizacao, naUrl } from '../ui';
import { sup, postar, temPerm, entrada, rotulo, botaoPeq, EtiquetaPrioridade, Etiqueta, TIPO_NOME, diasDesde } from './base';
import Formulario from './Formulario';
import Detalhe from './Detalhe';
import PedidosAprovados from './PedidosAprovados';
import PedidosDiretos from './PedidosDiretos';
import Logistica from './Logistica';
import JanelaPedidoDireto from './PedidoDireto';
import { EsqueciSenha } from '../Senha';

/**
 * Suprimentos: o fluxo de compras. Solicitação (itens da SSCrop) → aprovação → cotação (planilha/PDF para os
 * fornecedores e upload das respostas) → mapa de cotações → pedido → aprovação por alçada → nota fiscal.
 * Login próprio do fluxo: usuários, papéis e alçadas cadastrados na tela Usuários (web/usuarios/).
 */

const ORDEM_PRIORIDADE = { urgente: 0, alta: 1, normal: 2, baixa: 3 };

/** Login (também usado pelo portal publicado, em web/Portal.jsx: os usuários são os mesmos). */
export function Entrar({ configurar, aoEntrar, titulo = 'Entrar em Suprimentos' }) {
  const [f, setF] = useState({ nome: '', email: '', senha: '' });
  const [erro, setErro] = useState('');
  const [esqueci, setEsqueci] = useState(false);
  const enviar = async (e) => {
    e.preventDefault(); setErro('');
    try { await postar(configurar ? '/configurar' : '/entrar', f); aoEntrar(); } catch (x) { setErro(x.message); }
  };
  if (esqueci) return <div style={{ display: 'flex', justifyContent: 'center', padding: '40px 0' }}><EsqueciSenha emailInicial={f.email} aoVoltar={() => setEsqueci(false)} /></div>;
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
        {!configurar && <button type="button" onClick={() => setEsqueci(true)} style={{ border: 'none', background: 'none', color: COR.suave, fontSize: 13, cursor: 'pointer', textDecoration: 'underline', fontFamily: 'inherit' }}>Esqueci minha senha</button>}
      </form>
    </div>
  );
}

// tipo da solicitação em destaque no alto do cartão (cor e ícone próprios)
const TIPO_VISUAL = {
  servico: { icone: '🛠', nome: 'Serviço', cor: '#6b3fa0', fundo: '#f1eafa' },
  aplicacao: { icone: '🚜', nome: 'Aplicação direta', cor: '#2f7a1c', fundo: '#e9f5e2' },
  estoque: { icone: '📦', nome: 'Estoque', cor: '#2853a8', fundo: '#e8eef9' },
};
/** "José Almeida Barbosa" → "José A." (o cartão fica numa linha só). */
const nomeCurto = (n) => { const p = String(n || '').trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || ''; };
const umaLinha = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 };

/** Cartão de uma solicitação no quadro do fluxo: tipo no topo, nº, máquina, quem, ação e prazo (o resto ao abrir). */
function Cartao({ c, aoAbrir }) {
  const dias = diasDesde(c.desde);
  const tv = TIPO_VISUAL[c.tipo] || { icone: '•', nome: TIPO_NOME[c.tipo] || c.tipo, cor: COR.suave, fundo: COR.fundo };
  const destaque = ['urgente', 'alta'].includes(c.prioridade); // normal/baixa não ocupam espaço
  const atrasada = c.necessidade_em && c.etapa !== 'concluida' && c.necessidade_em.slice(0, 10) < new Date().toISOString().slice(0, 10);
  const comprador = c.comprador && ['cotar', 'cotacao', 'mapa', 'servico'].includes(c.etapa) ? nomeCurto(c.comprador) : null;
  return (
    <button type="button" onClick={aoAbrir} title={`${tv.nome} · ${c.numero}`} style={{ textAlign: 'left', width: '100%', background: '#fff', border: `1px solid ${COR.borda}`,
      borderRadius: 12, padding: 0, overflow: 'hidden', cursor: 'pointer', fontFamily: 'inherit', color: COR.texto, display: 'flex', flexDirection: 'column', boxShadow: '0 1px 2px rgba(20,40,20,0.05)' }}>
      <div style={{ background: tv.fundo, color: tv.cor, borderLeft: `4px solid ${tv.cor}`, padding: '4px 10px', fontSize: 11, fontWeight: 800, letterSpacing: 0.6, textTransform: 'uppercase' }}>
        {tv.icone} {tv.nome}
      </div>
      <div style={{ padding: '8px 12px 10px', display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'center' }}>
          <b style={{ fontSize: 14, whiteSpace: 'nowrap' }}>{c.numero}</b>
          {destaque && <EtiquetaPrioridade p={c.prioridade} />}
        </div>
        {c.imobilizado && <div style={{ ...umaLinha, fontSize: 12.5 }} title={c.imobilizado}>{c.imobilizado}</div>}
        <div style={{ ...umaLinha, fontSize: 12, color: COR.suave }} title={[c.solicitante, c.comprador && `comprador: ${c.comprador}`].filter(Boolean).join(' · ')}>
          {nomeCurto(c.solicitante)}{comprador ? ` → ${comprador}` : ''} · {c.n_itens} {c.n_itens === 1 ? 'item' : 'itens'}
        </div>
        {c.status === 'reprovada' && <Etiqueta texto="Reprovada: corrigir" cor={COR.vermelho} fundo="#fdecea" />}
        {c.pedidos.length > 0 && <div style={{ ...umaLinha, fontSize: 12 }} title={c.pedidos.map((p) => p.fornecedor).join(', ')}>{c.pedidos.map((p) => p.fornecedor).join(', ')} · <b>{fmtMoeda(c.valor_brl, 'R$', { compacto: true })}</b></div>}
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline', fontSize: 12, marginTop: 2 }}>
          {c.acao ? <span style={{ ...umaLinha, fontWeight: 700, color: '#3c8f25' }} title={`Com você: ${c.acao}`}>▶ {c.acao}</span> : <span />}
          <span style={{ whiteSpace: 'nowrap', color: atrasada ? COR.vermelho : dias > 3 ? '#9a5800' : COR.suave }}>
            {c.etapa === 'concluida' ? `concluída ${fmtData(c.desde)}` : `${dias}d`}
            {c.necessidade_em && c.etapa !== 'concluida' && ` · até ${fmtData(c.necessidade_em).slice(0, 5)}`}{atrasada ? ' ⚠' : ''}
          </span>
        </div>
      </div>
    </button>
  );
}

export default function Suprimentos() {
  const sync = useSincronizacao();
  const [sessao, setSessao] = useState(null);
  const [cad, setCad] = useState(null);
  const [painel, setPainel] = useState(null);
  // (a aba Usuários virou a tela Usuários do menu principal: web/usuarios/)
  const [aba, setAba] = useState(() => { const a = naUrl().get('aba'); return a && a !== 'usuarios' ? a : 'fluxo'; });
  const [aberta, setAberta] = useState(() => naUrl().get('sol') || null);
  const [editando, setEditando] = useState(null);
  const [busca, setBusca] = useState('');
  const [minhas, setMinhas] = useState(false);
  const [verFim, setVerFim] = useState(false);
  const [erro, setErro] = useState('');
  const [recarga, setRecarga] = useState(0);
  const [semNf, setSemNf] = useState(0);
  const [nLog, setNLog] = useState(0);
  const [direto, setDireto] = useState(false); // janela do pedido direto
  const [novoDireto, setNovoDireto] = useState(null); // { codigo, n }: reabre Pedidos aprovados com o aviso

  const carregarSessao = () => sup('/sessao').then(setSessao).catch((e) => setErro(e.message));
  useEffect(() => { carregarSessao(); }, []);
  const eu = sessao?.usuario;
  useEffect(() => { if (eu) sup('/cadastros').then(setCad).catch((e) => setErro(e.message)); }, [eu?.id]);
  useEffect(() => { if (eu && aba === 'fluxo' && !aberta) sup('/painel').then(setPainel).catch((e) => setErro(e.message)); }, [eu?.id, aba, aberta, recarga]);
  // algo pode ter mudado no fluxo: o sino do portal confere de novo
  useEffect(() => { window.dispatchEvent(new Event('gs-pendencias')); }, [aberta, recarga]);
  useEffect(() => { if (eu && temPerm(eu, 'pedidos_aprovados.ver')) sup('/pedidos-aprovados').then((r) => setSemNf(r.pedidos.filter((p) => !p.nota_chave).length)).catch(() => {}); }, [eu?.id, aba, aberta, recarga]);
  // pendências de logística: pedidos a receber + romaneios em trânsito
  useEffect(() => { if (eu && temPerm(eu, 'recebimento.ver')) sup('/logistica').then((r) => setNLog(r.pedidos.filter((p) => p.saldos.some((x) => x.a_receber > 0)).length + r.envios.filter((e) => e.status === 'em_transito').length)).catch(() => {}); }, [eu?.id, aba, aberta, recarga]);
  // guarda a tela na URL (voltar/atualizar mantém onde estava)
  useEffect(() => {
    const u = new URLSearchParams(window.location.search);
    if (aba === 'fluxo') u.delete('aba'); else u.set('aba', aba);
    if (aberta) u.set('sol', aberta); else u.delete('sol');
    window.history.replaceState(null, '', `${window.location.pathname}?${u}`);
  }, [aba, aberta]);

  // abas e botões pelo perfil de acesso (tela × ação)
  const pode = (perm) => temPerm(eu, perm);
  // consulta dos pedidos diretos: quem lança, quem vê os pedidos aprovados ou o recebimento
  const verDiretos = ['pedido_direto.incluir', 'pedido_direto.editar', 'pedido_direto.excluir', 'pedidos_aprovados.ver', 'recebimento.ver'].some(pode);

  const cards = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return (painel?.cards || []).filter((c) => (!t || [c.numero, c.solicitante, ...c.pedidos.map((p) => p.fornecedor)].join(' ').toLowerCase().includes(t))
      && (!minhas || c.acao))
      .sort((a, b) => (ORDEM_PRIORIDADE[a.prioridade] - ORDEM_PRIORIDADE[b.prioridade]) || String(a.desde).localeCompare(String(b.desde)));
  }, [painel, busca, minhas, eu]);

  if (!sessao) return <div style={s.pagina}>{erro ? <div style={s.erro}>{erro}</div> : 'Carregando…'}</div>;
  if (!eu) return <div style={s.pagina}><TopoTela titulo="Suprimentos" descricao="Fluxo de compras" sync={sync} /><Entrar configurar={sessao.configurar} aoEntrar={carregarSessao} /></div>;

  const porEtapa = (id) => cards.filter((c) => (c.etapa || (c.status === 'reprovada' ? 'rascunho' : null)) === id);
  // a coluna do serviço (aguardando o pedido) só aparece quando tem solicitação nela
  const colunas = (cad?.etapas || painel?.etapas || []).filter((e) => (verFim || e.id !== 'concluida') && (e.id !== 'servico' || porEtapa('servico').length));
  const abertos = (painel?.cards || []).filter((c) => c.etapa && c.etapa !== 'concluida');
  // o que chegou para o usuário (a mesma regra do sino do portal: acao vem do servidor)
  const pendentes = (painel?.cards || []).filter((c) => c.acao);

  const abrir = (id) => { setAberta(id); setAba('fluxo'); window.scrollTo(0, 0); };

  return (
    <div style={s.pagina}>
      <TopoTela titulo="Suprimentos" descricao="Fluxo de compras: solicitação, aprovação, cotação, pedido, recebimento e envio ao destino" sync={sync}
        extra={(temPerm(eu, 'solicitacoes.incluir') || temPerm(eu, 'solicitacoes.editar') || temPerm(eu, 'sincronizacao.editar') || (eu.papeis || []).includes('comprador'))
          && <AtualizarProdutos />} />
      {erro && <div style={s.erro}>{erro}</div>}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 18, flexWrap: 'wrap' }}>
        <button type="button" style={estiloAba(aba === 'fluxo')} onClick={() => { setAba('fluxo'); setAberta(null); setEditando(null); }}>Fluxo</button>
        {pode('solicitacoes.incluir') && <button type="button" style={estiloAba(aba === 'nova')} onClick={() => { setAba('nova'); setAberta(null); setEditando(null); }}>+ Nova solicitação</button>}
        {pode('pedido_direto.incluir') && <button type="button" style={estiloAba(false)} title="Compra feita fora da solicitação de compras: só a nota chegou para o lançamento" onClick={() => setDireto(true)}>+ Pedido direto</button>}
        {pode('pedidos_aprovados.ver') && <button type="button" style={estiloAba(aba === 'aprovados')} onClick={() => { setAba('aprovados'); setAberta(null); setEditando(null); }}>Pedidos aprovados · NF{semNf ? ` (${semNf} sem NF)` : ''}</button>}
        {verDiretos && <button type="button" style={estiloAba(aba === 'diretos')} onClick={() => { setAba('diretos'); setAberta(null); setEditando(null); }}>Pedidos diretos</button>}
        {pode('recebimento.ver') && <button type="button" style={estiloAba(aba === 'logistica')} onClick={() => { setAba('logistica'); setAberta(null); setEditando(null); }}>Recebimento e envio{nLog ? ` (${nLog})` : ''}</button>}
      </div>

      {aba === 'diretos' && verDiretos && <PedidosDiretos cadastros={cad} eu={eu} />}
      {aba === 'logistica' && pode('recebimento.ver') && <Logistica eu={eu} cadastros={cad} aoAbrir={(id) => abrir(id)} aoMudar={() => setRecarga((r) => r + 1)} />}
      {aba === 'aprovados' && pode('pedidos_aprovados.ver') && <PedidosAprovados key={novoDireto?.n || 0} cadastros={cad} eu={eu} avisoInicial={novoDireto ? `Pedido direto ${novoDireto.codigo} lançado.` : ''}
        aoAbrir={(id) => abrir(id)} aoMudar={() => setRecarga((r) => r + 1)} />}
      {direto && <JanelaPedidoDireto cadastros={cad} aoFechar={() => setDireto(false)}
        aoCriar={(r) => { setDireto(false); setNovoDireto({ codigo: r.codigo, n: Date.now() }); setAba('aprovados'); setAberta(null); setEditando(null); setRecarga((x) => x + 1); }} />}
      {((aba === 'nova' && pode('solicitacoes.incluir')) || editando) && (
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
            {pode('pedidos_aprovados.ver') && <div role="button" tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => setAba('aprovados')} onKeyDown={(e) => { if (e.key === 'Enter') setAba('aprovados'); }}>
              <Kpi rotulo="Pedidos aprovados sem NF" valor={semNf} icone="caminhao" nota="clique para buscar a nota" />
            </div>}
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

/** "Atualizar produtos": traz da SSCrop só o cadastro de produtos e unidades (o item cadastrado agora aparece na busca). */
function AtualizarProdutos() {
  const [st, setSt] = useState(null);
  const atualizar = async () => {
    setSt({ ocupado: true });
    try {
      const r = await postar('/itens/atualizar');
      setSt({ msg: r.recente ? 'Já atualizado há pouco' : `${r.produtos} produtos atualizados` });
    } catch (e) { setSt({ msg: e.message, erro: true }); }
  };
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      {st?.msg && <span style={{ fontSize: 13, color: st.erro ? '#b3261e' : COR.suave }}>{st.msg}</span>}
      <button type="button" style={{ ...s.botaoSec, display: 'inline-flex', alignItems: 'center', gap: 8, opacity: st?.ocupado ? 0.7 : 1 }} disabled={st?.ocupado}
        onClick={atualizar} title="Traz da SSCrop os produtos cadastrados depois da última sincronização (cerca de 1 minuto)">
        {st?.ocupado ? 'Atualizando produtos…' : '↻ Atualizar produtos'}
      </button>
    </span>
  );
}

