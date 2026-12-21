import React, { useEffect, useMemo, useState } from 'react';
import { COR, s, fmtData, fmtMoeda, fmtNum, estiloAba } from '../comum';
import { Painel, BarraAndamento } from '../ui';
import { sup, postar, urlSup, temPerm, TIPO_NOME, Etiqueta, EtiquetaCategoria, categoriaDe, EtiquetaPrioridade, entrada, botaoPeq, botaoPeqVerde, diasDesde, tdM } from './base';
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
};
const FILTROS = [['todos', 'Todos'], ['sem_nf', 'Sem NF'], ['a_receber', 'A receber'], ['parcial', 'Em parte'], ['no_almox', 'No CD'],
  ['em_transito', 'Em trânsito'], ['entregue', 'Entregues'], ['servico', 'Serviços'], ['cancelado', 'Cancelados']];
const entra = (p, f) => (f === 'todos' ? p.situacao !== 'cancelado' : f === 'sem_nf' ? !p.nota_chave && p.situacao !== 'cancelado' : p.situacao === f);
const link = { border: 'none', background: 'none', padding: 0, color: '#2853a8', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, textDecoration: 'underline', whiteSpace: 'nowrap' };

export default function GestaoPedidos({ cadastros, eu, aoAbrir, aoMudar, avisoInicial = '' }) {
  const [lista, setLista] = useState(null);
  const [filtro, setFiltro] = useState('todos');
  const [origem, setOrigem] = useState('');
  const [busca, setBusca] = useState('');
  const [janela, setJanela] = useState(null); // { p, notas }
  const [direto, setDireto] = useState(null);
  const [aviso, setAviso] = useState(avisoInicial);
  const [erro, setErro] = useState('');
  const [recarga, setRecarga] = useState(0);
  useEffect(() => { sup('/gestao-pedidos').then((r) => setLista(r.pedidos)).catch((e) => setErro(e.message)); }, [recarga]);
  const mudou = () => { setRecarga((r) => r + 1); if (aoMudar) aoMudar(); };

  const base = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return (lista || []).filter((p) => (!origem || (origem === 'direto') === Boolean(p.direto))
      && (!t || [p.codigo, p.solicitacao, p.fornecedor, p.documento, p.nota_numero, p.imobilizado_codigo, p.imobilizado_descricao, p.responsavel, p.solicitante,
        p.destino, categoriaDe(p.tipo).nome, p.direto ? 'pedido direto' : ''].join(' ').toLowerCase().includes(t)));
  }, [lista, origem, busca]);
  const mostrados = base.filter((p) => entra(p, filtro));
  const n = (f) => base.filter((p) => entra(p, f)).length;

  const buscar = async (p) => {
    setErro('');
    try { setJanela({ p, notas: (await sup(`/pedidos/${p.id}/notas`)).notas }); } catch (x) { setErro(x.message); }
  };
  const ligar = async (p, chave) => {
    if (!chave && !window.confirm(`Retirar a NF do pedido ${p.codigo}?`)) return;
    setErro('');
    try { await postar(`/pedidos/${p.id}/nota`, { nota_chave: chave }); setJanela(null); mudou(); } catch (x) { setErro(x.message); }
  };
  const cancelarDireto = async (p) => {
    const motivo = window.prompt(`Cancelar o pedido direto ${p.codigo}${p.nota_chave ? ' (a nota fica livre para outro pedido)' : ''}? Motivo:`, '');
    if (motivo === null) return;
    setErro('');
    try { await postar(`/pedidos/${p.id}/acao`, { acao: 'cancelar', comentario: motivo }); mudou(); } catch (x) { setErro(x.message); }
  };

  return (
    <Painel titulo="Pedidos" subtitulo="Todos os pedidos aprovados, da solicitação e diretos, com a etapa de cada um e a nota fiscal. Clique no nº para abrir."
      acoes={(
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <select style={{ ...entrada, width: 160 }} value={origem} onChange={(e) => setOrigem(e.target.value)} aria-label="Origem">
            <option value="">Normais e diretos</option><option value="normal">Só normais</option><option value="direto">Só diretos</option>
          </select>
          <input style={{ ...entrada, width: 240 }} placeholder="Procurar pedido, fornecedor, NF, máquina" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
      )}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {FILTROS.map(([k, v]) => <button key={k} type="button" style={{ ...estiloAba(filtro === k), padding: '6px 12px', fontSize: 13 }} onClick={() => setFiltro(k)}>{v}{lista ? ` (${n(k)})` : ''}</button>)}
      </div>
      {erro && <div style={s.erro}>{erro}</div>}
      {aviso && <div style={{ ...s.erro, background: COR.verdeClaro, color: COR.verdeForte, display: 'flex' }}>{aviso}<button type="button" style={{ ...botaoPeq, marginLeft: 'auto' }} onClick={() => setAviso('')}>×</button></div>}
      {!lista && !erro && <div style={s.aviso}>Carregando…</div>}
      {lista && !mostrados.length && <div style={{ ...s.aviso, padding: 20, textAlign: 'center' }}>Nenhum pedido nessa situação.</div>}
      {mostrados.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table style={s.tabela}>
            <thead>
              <tr>
                <th style={s.th}>Pedido</th><th style={s.th}>Origem</th><th style={s.th}>Fornecedor</th><th style={{ ...s.th, textAlign: 'right' }}>Valor</th>
                <th style={s.th}>Aprovado</th><th style={s.th}>Nota fiscal</th><th style={s.th}>Etapa</th><th style={s.th} />
              </tr>
            </thead>
            <tbody>
              {mostrados.map((p) => {
                const dias = diasDesde(p.aprovado_em);
                const dif = p.nota_chave ? Number(p.nota_valor) - Number(p.valor_brl || p.valor_total) : 0;
                const cancelado = p.situacao === 'cancelado';
                const [st, cor, fundo] = SITUACAO_PEDIDO[p.situacao] || [p.situacao, COR.suave, COR.trilha];
                const maq = [p.imobilizado_codigo, p.imobilizado_descricao].filter(Boolean).join(' · ');
                return (
                  <tr key={p.id} style={{ opacity: cancelado ? 0.6 : 1 }}>
                    <td style={tdM}>
                      {p.direto ? <button type="button" title="Abrir o pedido direto" style={link} onClick={() => setDireto(p.id)}>{p.codigo}</button>
                        : <button type="button" title="Abrir a solicitação" style={link} onClick={() => aoAbrir(p.solicitacao_id)}>{p.codigo}</button>}
                      <div style={{ marginTop: 4 }}><EtiquetaCategoria tipo={p.tipo} /></div>{p.tipo && p.tipo !== 'servico' && <div style={{ fontSize: 12, color: COR.suave }}>{TIPO_NOME[p.tipo]}</div>}
                      {p.prioridade && <div style={{ marginTop: 4 }}><EtiquetaPrioridade p={p.prioridade} /></div>}
                    </td>
                    <td style={tdM}>
                      {p.direto ? (
                        <>
                          <Etiqueta texto="Pedido direto" cor="#6b3fa0" fundo="#f1e8fb" />
                          <div style={{ fontSize: 12, color: COR.suave, marginTop: 4 }}>comprou: <b style={{ color: COR.texto }}>{p.responsavel || '–'}</b></div>
                        </>
                      ) : (
                        <>
                          <Etiqueta texto="Normal" cor="#2853a8" fundo="#e6efff" />
                          <div style={{ fontSize: 12, marginTop: 4 }}><button type="button" style={{ ...link, fontSize: 12 }} onClick={() => aoAbrir(p.solicitacao_id)}>{p.solicitacao}</button>
                            {p.solicitante && <span style={{ color: COR.suave }}> · {p.solicitante}</span>}</div>
                        </>
                      )}
                      {maq && <div style={{ fontSize: 12, color: COR.suave, maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={maq}>🚜 {maq}</div>}
                    </td>
                    <td style={tdM}>{p.fornecedor}<div style={{ fontSize: 12, color: COR.suave }}>{p.documento}</div></td>
                    <td style={{ ...tdM, ...s.num, fontWeight: 700 }}>{fmtMoeda(p.valor_total, p.moeda)}{p.moeda === 'US$' && p.valor_brl ? <div style={{ fontSize: 12, color: COR.suave, fontWeight: 500 }}>{R(p.valor_brl)}</div> : null}</td>
                    <td style={tdM}>{fmtData(p.aprovado_em)}<div style={{ fontSize: 12, color: !p.nota_chave && !cancelado && dias > 15 ? COR.vermelho : COR.suave }}>
                      {p.direto ? `lançado por ${p.aprovador || '–'}` : p.aprovador}{!p.nota_chave && !cancelado ? ` · há ${dias} dia(s)` : ''}</div></td>
                    <td style={tdM}>
                      {p.nota_chave ? (
                        <>
                          <Etiqueta texto={`NF ${p.nota_numero}${p.nota_serie ? `-${p.nota_serie}` : ''}`} cor={COR.verdeForte} fundo={COR.verdeClaro} />
                          <div style={{ fontSize: 12, color: COR.suave, marginTop: 4 }}>{fmtData(p.nota_emissao)} · {R(p.nota_valor)}</div>
                          {Math.abs(dif) > 1 && <div style={{ fontSize: 12, color: '#9a5800', fontWeight: 700 }}>diferença {R(dif)}</div>}
                        </>
                      ) : cancelado ? '–' : <Etiqueta texto="Sem NF" cor="#9a5800" fundo="#fff1dc" />}
                    </td>
                    <td style={{ ...tdM, minWidth: 150 }}>
                      <Etiqueta texto={st} cor={cor} fundo={fundo} />
                      {cancelado && p.motivo && <div style={{ fontSize: 12, color: COR.suave, marginTop: 4 }}>{p.motivo}</div>}
                      {['a_receber', 'parcial'].includes(p.situacao) && p.pct_recebido > 0 && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}><BarraAndamento pct={p.pct_recebido} largura={80} /><span style={{ fontSize: 12 }}>{fmtNum(p.pct_recebido, 0)}%</span></div>
                      )}
                      {p.destino && !cancelado && p.situacao !== 'servico' && <div style={{ fontSize: 12, color: COR.suave, marginTop: 4 }}>→ {p.destino}</div>}
                    </td>
                    <td style={{ ...tdM, textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <a style={{ ...botaoPeq, textDecoration: 'none' }} target="_blank" rel="noreferrer" href={urlSup(`/pedidos/${p.id}/imprimir`)}>Imprimir</a>
                      {!cancelado && temPerm(eu, 'pedidos_aprovados.editar') && <>{' '}{p.nota_chave
                        ? <button type="button" style={botaoPeq} onClick={() => ligar(p, null)}>Retirar NF</button>
                        : <button type="button" style={botaoPeqVerde} onClick={() => buscar(p)}>Buscar NF</button>}</>}
                      {!cancelado && p.direto && temPerm(eu, 'pedido_direto.excluir') && <>{' '}<button type="button" style={{ ...botaoPeq, color: COR.vermelho }} onClick={() => cancelarDireto(p)}>Cancelar</button></>}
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
