import React, { useEffect, useMemo, useState } from 'react';
import { COR, s, fmtData, fmtMoeda, estiloAba } from '../comum';
import { Painel } from '../ui';
import { sup, postar, urlSup, Etiqueta, EtiquetaPrioridade, entrada, botaoPeq, botaoPeqVerde, diasDesde, tdM } from './base';
import { JanelaNotas } from './Detalhe';
import JanelaPedidoDireto from './PedidoDireto';

const R = (v) => fmtMoeda(v, 'R$');

/**
 * Pedidos aprovados, à parte do fluxo: a nota fiscal de cada um é buscada no receptor de notas da SSCrop e anexada
 * aqui (o fluxo da solicitação já terminou na aprovação do pedido).
 */
export default function PedidosAprovados({ eu, cadastros, aoAbrir, aoMudar }) {
  const [lista, setLista] = useState(null);
  const [filtro, setFiltro] = useState('sem');
  const [busca, setBusca] = useState('');
  const [janela, setJanela] = useState(null); // { p, notas }
  const [direto, setDireto] = useState(false); // janela do pedido direto
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState('');
  const [recarga, setRecarga] = useState(0);
  const comprador = eu.papeis.includes('comprador') || eu.papeis.includes('admin');
  useEffect(() => { sup('/pedidos-aprovados').then((r) => setLista(r.pedidos)).catch((e) => setErro(e.message)); }, [recarga]);

  const mostrados = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return (lista || []).filter((p) => (filtro === 'todos' || (filtro === 'sem' ? !p.nota_chave : Boolean(p.nota_chave)))
      && (!t || [p.codigo, p.solicitacao, p.fornecedor, p.documento, p.nota_numero, p.imobilizado_codigo, p.responsavel, p.direto ? 'pedido direto' : ''].join(' ').toLowerCase().includes(t)));
  }, [lista, filtro, busca]);
  const sem = (lista || []).filter((p) => !p.nota_chave).length;

  const buscar = async (p) => {
    setErro('');
    try { setJanela({ p, notas: (await sup(`/pedidos/${p.id}/notas`)).notas }); } catch (x) { setErro(x.message); }
  };
  const ligar = async (p, chave) => {
    if (!chave && !window.confirm(`Retirar a NF do pedido ${p.codigo}?`)) return;
    setErro('');
    try { await postar(`/pedidos/${p.id}/nota`, { nota_chave: chave }); setJanela(null); setRecarga((r) => r + 1); aoMudar(); } catch (x) { setErro(x.message); }
  };

  const cancelarDireto = async (p) => {
    const motivo = window.prompt(`Cancelar o pedido direto ${p.codigo}${p.nota_chave ? ' (a nota fica livre para outro pedido)' : ''}? Motivo:`, '');
    if (motivo === null) return;
    setErro('');
    try { await postar(`/pedidos/${p.id}/acao`, { acao: 'cancelar', comentario: motivo }); setRecarga((r) => r + 1); aoMudar(); } catch (x) { setErro(x.message); }
  };

  return (
    <Painel titulo="Pedidos aprovados · nota fiscal" subtitulo="Depois da compra, busque a NF no receptor de notas da SSCrop e anexe ao pedido. A sugestão usa o CNPJ do fornecedor, o valor e os itens."
      acoes={(
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input style={{ ...entrada, width: 260 }} placeholder="Procurar pedido, fornecedor, NF, imobilizado" value={busca} onChange={(e) => setBusca(e.target.value)} />
          {[['sem', `Sem NF (${sem})`], ['com', 'Com NF'], ['todos', 'Todos']].map(([k, v]) => <button key={k} type="button" style={estiloAba(filtro === k)} onClick={() => setFiltro(k)}>{v}</button>)}
          {comprador && <button type="button" style={s.botao} onClick={() => { setAviso(''); setDireto(true); }} title="Compra feita fora da solicitação de compras: só a nota chegou para o lançamento">+ Pedido direto</button>}
        </div>
      )}>
      {erro && <div style={s.erro}>{erro}</div>}
      {aviso && <div style={{ ...s.erro, background: COR.verdeClaro, color: COR.verdeForte }}>{aviso}</div>}
      {!lista && <div style={s.aviso}>Carregando…</div>}
      {lista && !mostrados.length && <div style={{ ...s.aviso, padding: 20, textAlign: 'center' }}>{filtro === 'sem' ? 'Nenhum pedido aprovado esperando nota fiscal.' : 'Nada encontrado.'}</div>}
      {mostrados.length > 0 && (
        <table style={s.tabela}>
          <thead>
            <tr>
              <th style={s.th}>Pedido</th><th style={s.th}>Solicitação</th><th style={s.th}>Fornecedor</th><th style={{ ...s.th, textAlign: 'right' }}>Valor</th>
              <th style={s.th}>Aprovado</th><th style={s.th}>Nota fiscal</th><th style={s.th} />
            </tr>
          </thead>
          <tbody>
            {mostrados.map((p) => {
              const dias = diasDesde(p.aprovado_em);
              const dif = p.nota_chave ? Number(p.nota_valor) - Number(p.valor_brl || p.valor_total) : 0;
              return (
                <tr key={p.id}>
                  <td style={tdM}><b>{p.codigo}</b>{p.prioridade && <div style={{ marginTop: 4 }}><EtiquetaPrioridade p={p.prioridade} /></div>}</td>
                  <td style={tdM}>
                    {p.direto ? (
                      <>
                        <Etiqueta texto="Pedido direto" cor="#2853a8" fundo="#e6efff" />
                        <div style={{ fontSize: 12, color: COR.suave, marginTop: 4 }}>Responsável pela compra: <b style={{ color: COR.texto }}>{p.responsavel || '–'}</b></div>
                        {p.observacao && <div style={{ fontSize: 12, color: COR.suave }}>{p.observacao}</div>}
                      </>
                    ) : (<>
                    <button type="button" onClick={() => aoAbrir(p.solicitacao_id)} style={{ border: 'none', background: 'none', padding: 0, color: '#2853a8', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', fontSize: 14 }}>{p.solicitacao}</button>
                    {p.imobilizado_codigo && <div style={{ fontSize: 12, color: COR.suave }}>🚜 {p.imobilizado_codigo} · {p.imobilizado_descricao}</div>}
                    </>)}
                  </td>
                  <td style={tdM}>{p.fornecedor}<div style={{ fontSize: 12, color: COR.suave }}>{p.documento}</div></td>
                  <td style={{ ...tdM, ...s.num, fontWeight: 700 }}>{fmtMoeda(p.valor_total, p.moeda)}{p.moeda === 'US$' && p.valor_brl ? <div style={{ fontSize: 12, color: COR.suave, fontWeight: 500 }}>{R(p.valor_brl)}</div> : null}</td>
                  <td style={tdM}>{fmtData(p.aprovado_em)}<div style={{ fontSize: 12, color: !p.nota_chave && dias > 15 ? COR.vermelho : COR.suave }}>{p.direto ? `lançado por ${p.aprovador || '–'}` : p.aprovador}{!p.nota_chave ? ` · há ${dias} dia(s)` : ''}</div></td>
                  <td style={tdM}>
                    {p.nota_chave ? (
                      <>
                        <Etiqueta texto={`NF ${p.nota_numero}${p.nota_serie ? `-${p.nota_serie}` : ''}`} cor={COR.verdeForte} fundo={COR.verdeClaro} />
                        <div style={{ fontSize: 12, color: COR.suave, marginTop: 4 }}>{fmtData(p.nota_emissao)} · {R(p.nota_valor)}</div>
                        {Math.abs(dif) > 1 && <div style={{ fontSize: 12, color: '#9a5800', fontWeight: 700 }}>diferença {R(dif)}</div>}
                      </>
                    ) : <Etiqueta texto="Sem NF" cor="#9a5800" fundo="#fff1dc" />}
                  </td>
                  <td style={{ ...tdM, textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <a style={{ ...botaoPeq, textDecoration: 'none' }} target="_blank" rel="noreferrer" href={urlSup(`/pedidos/${p.id}/imprimir`)}>Imprimir</a>{' '}
                    {comprador && (p.nota_chave
                      ? <button type="button" style={botaoPeq} onClick={() => ligar(p, null)}>Retirar NF</button>
                      : <button type="button" style={botaoPeqVerde} onClick={() => buscar(p)}>Buscar nota fiscal</button>)}
                    {comprador && p.direto && <>{' '}<button type="button" style={{ ...botaoPeq, color: COR.vermelho }} onClick={() => cancelarDireto(p)}>Cancelar</button></>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {direto && <JanelaPedidoDireto cadastros={cadastros} aoFechar={() => setDireto(false)}
        aoCriar={(r) => { setDireto(false); setAviso(`Pedido direto ${r.codigo} lançado.`); setFiltro('todos'); setRecarga((x) => x + 1); aoMudar(); }} />}
      {janela && <JanelaNotas p={janela.p} notas={janela.notas} aoFechar={() => setJanela(null)} aoLigar={(chave) => ligar(janela.p, chave)} />}
    </Painel>
  );
}
