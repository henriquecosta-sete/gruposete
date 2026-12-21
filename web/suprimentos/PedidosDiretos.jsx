import React, { useEffect, useMemo, useState } from 'react';
import { COR, s, fmtData, fmtMoeda, estiloAba } from '../comum';
import { Painel } from '../ui';
import { sup, Etiqueta, entrada, tdM, TIPO_NOME, urlSup, botaoPeq } from './base';
import { JanelaDetalheDireto } from './PedidoDireto';
import { EtiquetaSituacao } from './Logistica';

/**
 * Consulta dos pedidos diretos (compra feita fora da solicitação): todos, a receber, entregues na fazenda e cancelados.
 * Clicar abre o pedido lançado (destino, nota, itens e a ciência do recebimento). Rota: GET /sup/pedidos-diretos.
 */
const SITUACAO = { cancelado: ['Cancelado', COR.suave, COR.trilha] };
const FILTROS = [['todos', 'Todos'], ['receber', 'A receber'], ['entregues', 'Entregues'], ['cancelados', 'Cancelados']];
const entra = (p, f) => (f === 'todos' ? true : f === 'cancelados' ? p.situacao === 'cancelado'
  : f === 'entregues' ? p.situacao === 'entregue' : p.situacao !== 'cancelado' && p.situacao !== 'entregue');

export default function PedidosDiretos({ cadastros, eu }) {
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState('');
  const [filtro, setFiltro] = useState('todos');
  const [busca, setBusca] = useState('');
  const [aberto, setAberto] = useState(null);
  const [recarga, setRecarga] = useState(0);
  useEffect(() => { sup('/pedidos-diretos').then((r) => setLista(r.pedidos)).catch((e) => setErro(e.message)); }, [recarga]);

  const mostrados = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return (lista || []).filter((p) => entra(p, filtro) && (!t || [p.codigo, p.fornecedor, p.documento, p.nota_numero, p.responsavel, p.aprovador, p.destino, p.imobilizado_codigo, p.imobilizado_descricao]
      .join(' ').toLowerCase().includes(t)));
  }, [lista, filtro, busca]);
  const n = (f) => (lista || []).filter((p) => entra(p, f)).length;

  return (
    <Painel titulo="Pedidos diretos" subtitulo="Compras feitas fora da solicitação, lançadas pela nota: o que ainda falta receber na fazenda, o que já foi entregue (com quem deu ciência) e os cancelados. Clique no pedido para abrir."
      acoes={(
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input style={{ ...entrada, width: 260 }} placeholder="Procurar pedido, fornecedor, NF, responsável" value={busca} onChange={(e) => setBusca(e.target.value)} />
          {FILTROS.map(([k, v]) => <button key={k} type="button" style={estiloAba(filtro === k)} onClick={() => setFiltro(k)}>{v}{lista ? ` (${n(k)})` : ''}</button>)}
        </div>
      )}>
      {erro && <div style={s.erro}>{erro}</div>}
      {!lista && !erro && <div style={s.aviso}>Carregando…</div>}
      {lista && !mostrados.length && <div style={{ ...s.aviso, padding: 20, textAlign: 'center' }}>Nenhum pedido direto encontrado.</div>}
      {mostrados.length > 0 && (
        <table style={s.tabela}>
          <thead><tr>
            <th style={s.th}>Pedido</th><th style={s.th}>Fornecedor</th><th style={s.th}>Destino</th><th style={s.th}>Responsável · lançado</th>
            <th style={s.th}>Nota fiscal</th><th style={{ ...s.th, textAlign: 'right' }}>Valor</th><th style={s.th}>Recebimento</th><th style={s.th} />
          </tr></thead>
          <tbody>
            {mostrados.map((p) => {
              const ultimo = p.recebimentos[p.recebimentos.length - 1];
              return (
                <tr key={p.id} onClick={() => setAberto(p.id)} style={{ cursor: 'pointer', opacity: p.situacao === 'cancelado' ? 0.6 : 1 }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = '#f4f7f4'; }} onMouseLeave={(e) => { e.currentTarget.style.background = ''; }}>
                  <td style={tdM}><span style={{ color: '#2853a8', fontWeight: 700, textDecoration: 'underline', whiteSpace: 'nowrap' }}>{p.codigo}</span>
                    <div style={{ fontSize: 12, color: COR.suave }}>{p.n_itens} item(ns)</div></td>
                  <td style={tdM}>{p.fornecedor}<div style={{ fontSize: 12, color: COR.suave }}>{p.documento}</div></td>
                  <td style={tdM}><div style={{ fontSize: 13, color: p.tipo ? COR.texto : '#9a5800', fontWeight: p.tipo ? 400 : 700 }}>
                    {p.tipo === 'aplicacao' ? [p.imobilizado_codigo, p.imobilizado_descricao].filter(Boolean).join(' · ') : p.tipo === 'estoque' ? `${TIPO_NOME.estoque}${p.ponto_estoque ? ` · ${p.ponto_estoque}` : ''}` : 'Destino não informado'}</div>
                    {p.fazenda && <div style={{ fontSize: 12, color: COR.suave }}>{p.fazenda}</div>}</td>
                  <td style={tdM}>{p.responsavel || '–'}<div style={{ fontSize: 12, color: COR.suave }}>{fmtData(p.aprovado_em)} · {p.aprovador || '–'}</div></td>
                  <td style={tdM}>{p.nota_numero ? <Etiqueta texto={`NF ${p.nota_numero}${p.nota_serie ? `-${p.nota_serie}` : ''}`} cor={COR.verdeForte} fundo={COR.verdeClaro} /> : <Etiqueta texto="Sem NF" cor="#9a5800" fundo="#fff1dc" />}
                    {p.nota_emissao && <div style={{ fontSize: 12, color: COR.suave, marginTop: 4 }}>{fmtData(p.nota_emissao)}</div>}</td>
                  <td style={{ ...tdM, ...s.num, fontWeight: 700 }}>{fmtMoeda(p.valor_total, 'R$')}</td>
                  <td style={tdM}><EtiquetaSituacao st={p.situacao} mapa={p.situacao === 'cancelado' ? SITUACAO : undefined} />
                    {p.situacao === 'cancelado' && p.motivo && <div style={{ fontSize: 12, color: COR.suave, marginTop: 4 }}>{p.motivo}</div>}
                    {ultimo && <div style={{ fontSize: 12, color: COR.suave, marginTop: 4 }}>ciência: {ultimo.recebedor || '–'} · {fmtData(ultimo.recebido_em)}</div>}</td>
                  <td style={{ ...tdM, textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                    <a style={{ ...botaoPeq, textDecoration: 'none' }} target="_blank" rel="noreferrer" href={urlSup(`/pedidos/${p.id}/imprimir`)}>Imprimir</a>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {aberto && <JanelaDetalheDireto id={aberto} cadastros={cadastros} eu={eu} aoFechar={() => setAberto(null)} aoMudar={() => setRecarga((r) => r + 1)} />}
    </Painel>
  );
}
