import React, { useMemo, useState } from 'react';
import { COR, s, fmtData, fmtMoeda, fmtNum } from '../comum';
import { Painel, BarraAndamento } from '../ui';
import { sup, postar, urlSup, temPerm, Etiqueta, EtiquetaCategoria, categoriaDe, EtiquetaPrioridade, entrada, botaoPeq, botaoPeqVerde, diasDesde, tdM, itensQueBatem, CampoItem, ItensAchados } from './base';
import { JanelaNotas } from './Detalhe';
import { JanelaDetalheDireto } from './PedidoDireto';

/**
 * Gestão dos pedidos (dentro de Recebimento e envio): todos os pedidos aprovados, da solicitação e diretos, numa
 * lista só, com a etapa de cada um (a receber, recebido em parte, no CD, em trânsito, entregue; serviço; cancelado)
 * e a nota fiscal (buscar no receptor da SSCrop, retirar). Substitui as abas Pedidos aprovados · NF e Pedidos diretos.
 */
const R = (v) => fmtMoeda(v, 'R$');
export const SITUACAO_PEDIDO = {
  a_receber: ['A receber', '#9a5800', '#fff1dc'], parcial: ['Recebido em parte', '#9a5800', '#fff1dc'], no_almox: ['No CD', '#2853a8', '#e6efff'],
  em_transito: ['Em trânsito', '#6b3fa0', '#f1e8fb'], entregue: ['Entregue', COR.verdeForte, COR.verdeClaro],
  servico: ['Serviço', '#2853a8', '#e6efff'], cancelado: ['Cancelado', COR.suave, COR.trilha],
  em_aprovacao: ['Em aprovação', '#9a5800', '#fff1dc'], reprovado: ['Reprovado', COR.vermelho, '#fdecea'],
};
/** Filtro da guia (as guias ficam no alto de Pedidos · recebimento e envio). */
const FORA = ['cancelado', 'reprovado'];
const aprovadoP = (p) => ['aprovado', 'faturado'].includes(p.status);
export const entraPedido = (p, f) => (f === 'todos' ? !FORA.includes(p.situacao) : f === 'sem_nf' ? aprovadoP(p) && !p.nota_chave : p.situacao === f);
const FILTROS = [['todos', 'Todos'], ['em_aprovacao', 'Em aprovação'], ['servico', 'Serviços'], ['sem_nf', 'Sem NF'], ['reprovado', 'Reprovados'], ['cancelado', 'Cancelados']];
const link = { border: 'none', background: 'none', padding: 0, color: '#2853a8', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, textDecoration: 'underline', whiteSpace: 'nowrap' };

const TITULO = { todos: ['Lista geral', 'Todos os pedidos, da solicitação e diretos, com a etapa e a nota fiscal. Clique no nº para abrir.'],
  sem_nf: ['Pedidos sem nota fiscal', 'Busque a NF no receptor de notas da SSCrop; a sugestão usa o CNPJ do fornecedor, o valor e os itens.'],
  servico: ['Serviços', 'Pedidos de serviço: não passam pelo recebimento nem pelo romaneio.'],
  cancelado: ['Pedidos cancelados', 'Pedidos cancelados, com o motivo.'],
  em_aprovacao: ['Pedidos em aprovação', 'Pedidos gerados que aguardam a aprovação por alçada.'],
  reprovado: ['Pedidos reprovados', 'Pedidos reprovados na aprovação, com o motivo.'] };

/** lista e aoRecarregar vêm de Recebimento e envio (que conta os pedidos de cada guia). */
/** Lista dos pedidos (Lista geral › Pedidos). extraAcoes: os botões Solicitações | Pedidos da Lista geral. */
export default function GestaoPedidos({ lista, erroLista = '', extraAcoes = null, cadastros, eu, aoAbrir, aoRecarregar, avisoInicial = '', filtroItem, aoFiltroItem }) {
  const [filtro, setFiltro] = useState('todos');
  const [origem, setOrigem] = useState('');
  const [busca, setBusca] = useState('');
  // filtro pelo item: vem da Lista geral (o mesmo das solicitações) ou fica aqui
  const [itemLocal, setItemLocal] = useState('');
  const item = filtroItem ?? itemLocal;
  const setItem = aoFiltroItem || setItemLocal;
  const [janela, setJanela] = useState(null); // { p, notas }
  const [direto, setDireto] = useState(null);
  const [aviso, setAviso] = useState(avisoInicial);
  const [erro, setErro] = useState('');
  const mudou = () => aoRecarregar();

  const base = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return (lista || []).filter((p) => (!origem || (origem === 'direto') === Boolean(p.direto))
      && (!t || [p.codigo, p.solicitacao, p.fornecedor, p.documento, p.nota_numero, p.imobilizado_codigo, p.imobilizado_descricao, p.responsavel, p.solicitante,
        p.destino, categoriaDe(p.tipo).nome, p.direto ? 'pedido direto' : ''].join(' ').toLowerCase().includes(t))
      && (!item.trim() || itensQueBatem(p.itens_txt, item).length));
  }, [lista, origem, busca, item]);
  const mostrados = base.filter((p) => entraPedido(p, filtro));
  const umaEtapa = ['servico', 'cancelado', 'reprovado', 'em_aprovacao'].includes(filtro); // a coluna Etapa repetiria a guia

  const buscar = async (p) => {
    setErro('');
    try { setJanela({ p, notas: (await sup(`/pedidos/${p.id}/notas`)).notas }); } catch (x) { setErro(x.message); }
  };
  const ligar = async (p, chave) => {
    if (!chave && !window.confirm(`Retirar a NF do pedido ${p.codigo}?`)) return;
    setErro('');
    try { await postar(`/pedidos/${p.id}/nota`, { nota_chave: chave }); setJanela(null); mudou(); } catch (x) { setErro(x.message); }
  };
  // pedido aprovado: só o administrador cancela (o da solicitação, sem NF: a solicitação volta ao mapa se não sobrar pedido)
  const admin = (eu?.papeis || []).includes('admin');
  const cancelarPedido = async (p) => {
    const motivo = window.prompt(p.direto ? `Cancelar o pedido direto ${p.codigo}${p.nota_chave ? ' (a nota fica livre para outro pedido)' : ''}? Motivo:`
      : `Cancelar o pedido ${p.codigo}? Se for o único pedido da ${p.solicitacao}, ela volta ao mapa de cotações. Motivo:`, '');
    if (motivo === null) return;
    setErro('');
    try { await postar(`/pedidos/${p.id}/acao`, { acao: 'cancelar', comentario: motivo }); mudou(); } catch (x) { setErro(x.message); }
  };

  return (
    <Painel titulo={(TITULO[filtro] || TITULO.todos)[0]} subtitulo={(TITULO[filtro] || TITULO.todos)[1]}
      acoes={(
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {extraAcoes}
          <select style={{ ...entrada, width: 170 }} value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Mostrar">
            {FILTROS.map(([k, v]) => (
              <option key={k} value={k}>{v}{lista ? ` (${(lista || []).filter((p) => entraPedido(p, k)).length})` : ''}</option>
            ))}
          </select>
          <select style={{ ...entrada, width: 160 }} value={origem} onChange={(e) => setOrigem(e.target.value)} aria-label="Origem">
            <option value="">Normais e diretos</option><option value="normal">Só normais</option><option value="direto">Só diretos</option>
          </select>
          <input style={{ ...entrada, width: 240 }} placeholder="Procurar pedido, fornecedor, NF, máquina" value={busca} onChange={(e) => setBusca(e.target.value)} />
          {(lista || []).some((p) => p.itens_txt) && <CampoItem valor={item} aoMudar={setItem} />}
        </div>
      )}>
      {(erro || erroLista) && <div style={s.erro}>{erro || erroLista}</div>}
      {aviso && <div style={{ ...s.erro, background: COR.verdeClaro, color: COR.verdeForte, display: 'flex' }}>{aviso}<button type="button" style={{ ...botaoPeq, marginLeft: 'auto' }} onClick={() => setAviso('')}>×</button></div>}
      {!lista && !erro && !erroLista && <div style={s.aviso}>Carregando…</div>}
      {lista && !mostrados.length && <div style={{ ...s.aviso, padding: 20, textAlign: 'center' }}>Nenhum pedido nessa situação.</div>}
      {mostrados.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table style={s.tabela}>
            <thead>
              <tr>
                <th style={s.th}>Pedido</th><th style={s.th}>Origem</th><th style={s.th}>Fornecedor</th><th style={{ ...s.th, textAlign: 'right' }}>Valor</th>
                <th style={s.th}>Aprovado</th>{filtro !== 'sem_nf' && <th style={s.th}>Nota fiscal</th>}{!umaEtapa && <th style={s.th}>Etapa</th>}<th style={s.th} />
              </tr>
            </thead>
            <tbody>
              {mostrados.map((p) => {
                const dias = diasDesde(p.aprovado_em);
                const dif = p.nota_chave ? Number(p.nota_valor) - Number(p.valor_brl || p.valor_total) : 0;
                const cancelado = FORA.includes(p.situacao);
                const aprovado = aprovadoP(p);
                const [st, cor, fundo] = SITUACAO_PEDIDO[p.situacao] || [p.situacao, COR.suave, COR.trilha];
                const maq = [p.imobilizado_codigo, p.imobilizado_descricao].filter(Boolean).join(' · ');
                return (
                  <tr key={p.id} style={{ opacity: cancelado ? 0.6 : 1 }}>
                    <td style={tdM}>
                      {p.direto ? <button type="button" title="Abrir o pedido direto" style={link} onClick={() => setDireto(p.id)}>{p.codigo}</button>
                        : <button type="button" title="Abrir a solicitação" style={link} onClick={() => aoAbrir(p.solicitacao_id)}>{p.codigo}</button>}
                      <div style={{ marginTop: 4 }}><EtiquetaCategoria tipo={p.tipo} /></div>
                      <ItensAchados itens={p.itens_txt} texto={item} />
                      {/* prioridade só quando foge do normal (o "Normal" repetia o da origem) */}
                      {p.prioridade && p.prioridade !== 'normal' && <div style={{ marginTop: 4 }}><EtiquetaPrioridade p={p.prioridade} /></div>}
                    </td>
                    <td style={tdM}>
                      {p.direto ? (
                        <>
                          <Etiqueta texto="Pedido direto" cor="#6b3fa0" fundo="#f1e8fb" />
                          <div style={{ fontSize: 12, color: COR.suave, marginTop: 4 }}>comprou: <b style={{ color: COR.texto }}>{p.responsavel || '–'}</b></div>
                        </>
                      ) : (
                        <div><button type="button" style={link} onClick={() => aoAbrir(p.solicitacao_id)}>{p.solicitacao}</button>
                          {p.solicitante && <div style={{ fontSize: 12, color: COR.suave }}>pediu: {p.solicitante}</div>}</div>
                      )}
                      {cancelado && p.motivo && <div style={{ fontSize: 12, color: COR.suave, marginTop: 4 }}>{p.situacao === 'reprovado' ? 'reprovado' : 'cancelado'}: {p.motivo}</div>}
                      {/* a máquina já aparece no destino (uso: …); no serviço, que não tem destino, fica aqui */}
                      {maq && !(p.destino && !cancelado && p.situacao !== 'servico') && <div style={{ fontSize: 12, color: COR.suave, maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={maq}>🚜 {maq}</div>}
                    </td>
                    <td style={tdM}>{p.fornecedor}<div style={{ fontSize: 12, color: COR.suave }}>{p.documento}</div></td>
                    <td style={{ ...tdM, ...s.num, fontWeight: 700 }}>{fmtMoeda(p.valor_total, p.moeda)}{p.moeda === 'US$' && p.valor_brl ? <div style={{ fontSize: 12, color: COR.suave, fontWeight: 500 }}>{R(p.valor_brl)}</div> : null}</td>
                    <td style={tdM}>{!aprovado ? '–' : <>{fmtData(p.aprovado_em)}<div style={{ fontSize: 12, color: !p.nota_chave && !cancelado && dias > 15 ? COR.vermelho : COR.suave }}>
                      {p.direto ? `lançado por ${p.aprovador || '–'}` : p.aprovador}{!p.nota_chave && !cancelado && dias > 0 ? ` · há ${dias} dia(s)` : ''}</div></>}</td>
                    {filtro !== 'sem_nf' && <td style={tdM}>
                      {p.nota_chave ? (
                        <>
                          <Etiqueta texto={`NF ${p.nota_numero}${p.nota_serie ? `-${p.nota_serie}` : ''}`} cor={COR.verdeForte} fundo={COR.verdeClaro} />
                          <div style={{ fontSize: 12, color: COR.suave, marginTop: 4 }}>{fmtData(p.nota_emissao)} · {R(p.nota_valor)}</div>
                          {Math.abs(dif) > 1 && <div style={{ fontSize: 12, color: '#9a5800', fontWeight: 700 }}>diferença {R(dif)}</div>}
                        </>
                      ) : !aprovado ? '–' : <Etiqueta texto="Sem NF" cor="#9a5800" fundo="#fff1dc" />}
                    </td>}
                    {!umaEtapa && <td style={{ ...tdM, minWidth: 150 }}>
                      {p.situacao === 'servico' ? <span style={{ fontSize: 12, color: COR.suave }}>sem recebimento (serviço)</span> : <Etiqueta texto={st} cor={cor} fundo={fundo} />}
                      {p.situacao === 'em_aprovacao' && p.aprovador_atual && <div style={{ fontSize: 12, color: COR.suave, marginTop: 4 }}>com {p.aprovador_atual}</div>}
                      {['a_receber', 'parcial'].includes(p.situacao) && p.pct_recebido > 0 && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}><BarraAndamento pct={p.pct_recebido} largura={80} /><span style={{ fontSize: 12 }}>{fmtNum(p.pct_recebido, 0)}%</span></div>
                      )}
                      {p.destino && !cancelado && p.situacao !== 'servico' && <div style={{ fontSize: 12, color: COR.suave, marginTop: 4 }}>→ {p.destino}</div>}
                    </td>}
                    <td style={{ ...tdM, textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {aprovado && <a style={{ ...botaoPeq, textDecoration: 'none' }} target="_blank" rel="noreferrer" href={urlSup(`/pedidos/${p.id}/imprimir`)}>Imprimir</a>}
                      {aprovado && temPerm(eu, 'pedidos_aprovados.editar') && <>{' '}{p.nota_chave
                        ? <button type="button" style={botaoPeq} onClick={() => ligar(p, null)}>Retirar NF</button>
                        : <button type="button" style={botaoPeqVerde} onClick={() => buscar(p)}>Buscar NF</button>}</>}
                      {aprovado && (p.direto || p.status === 'aprovado') && admin && <>{' '}<button type="button" style={{ ...botaoPeq, color: COR.vermelho }} onClick={() => cancelarPedido(p)}>Cancelar</button></>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {direto && <JanelaDetalheDireto id={direto} cadastros={cadastros} eu={eu} aoFechar={() => setDireto(null)} aoMudar={mudou} />}
      {janela && <JanelaNotas p={janela.p} notas={janela.notas} aoFechar={() => setJanela(null)} aoLigar={(chave) => ligar(janela.p, chave)} />}
    </Painel>
  );
}
