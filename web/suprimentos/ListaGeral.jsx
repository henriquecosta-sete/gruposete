import React, { useEffect, useMemo, useState } from 'react';
import { COR, s, fmtData, fmtMoeda, estiloAba } from '../comum';
import { Painel } from '../ui';
import { sup, entrada, TIPO_NOME, EtiquetaCategoria, categoriaDe, EtiquetaPrioridade, EtiquetaStatus, STATUS_SOL, itensQueBatem, CampoItem, ItensAchados } from './base';
import GestaoPedidos from './GestaoPedidos';

/**
 * Lista geral: todas as solicitações e todos os pedidos, uma linha cada.
 * Solicitação: clicar abre a solicitação completa (a mesma tela do fluxo).
 * Pedidos: a lista dos pedidos (etapa, NF, buscar/retirar NF), de GestaoPedidos.jsx. Clicar no nº abre a solicitação ou o pedido direto.
 */

const th = { ...s.th, padding: '9px 10px', whiteSpace: 'nowrap' };
const td = { ...s.td, padding: '9px 10px', verticalAlign: 'middle' };
const linha = { cursor: 'pointer' };
const pequeno = { fontSize: 12, color: COR.suave };
const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const Categoria = EtiquetaCategoria;

export default function ListaGeral({ aoAbrir, eu, cadastros, visaoInicial = 'solicitacoes', avisoInicial = '' }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [visao, setVisao] = useState(visaoInicial);
  const [busca, setBusca] = useState('');
  const [item, setItem] = useState(''); // filtro pelo item (descrição ou código), nas solicitações e nos pedidos
  const [status, setStatus] = useState('');
  const carregar = () => sup('/lista').then(setDados).catch((e) => setErro(e.message));
  useEffect(() => { carregar(); }, []);

  const sols = useMemo(() => {
    const t = norm(busca.trim());
    return (dados?.solicitacoes || []).filter((c) => (!status || c.status === status)
      && (!t || norm([c.numero, c.solicitante, c.comprador, c.aprovador, c.cotacao, c.imobilizado, TIPO_NOME[c.tipo],
        categoriaDe(c.tipo).nome, ...c.pedidos.flatMap((p) => [p.numero, p.fornecedor])].join(' ')).includes(t))
      && (!item.trim() || itensQueBatem(c.itens_txt, item).length))
      .sort((a, b) => String(b.numero).localeCompare(String(a.numero), 'pt-BR', { numeric: true }));
  }, [dados, busca, status, item]);

  if (erro) return <div style={s.erro}>{erro}</div>;
  if (!dados) return <div style={s.aviso}>Carregando…</div>;

  const alternar = (
    <>
      <button type="button" style={estiloAba(visao === 'solicitacoes')} onClick={() => setVisao('solicitacoes')}>Solicitações ({dados.solicitacoes.length})</button>
      <button type="button" style={estiloAba(visao === 'pedidos')} onClick={() => setVisao('pedidos')}>Pedidos ({dados.pedidos.length})</button>
    </>
  );
  if (visao === 'pedidos') {
    return <GestaoPedidos lista={dados.pedidos} extraAcoes={alternar} cadastros={cadastros} eu={eu} aoAbrir={aoAbrir} aoRecarregar={carregar} avisoInicial={avisoInicial}
      filtroItem={item} aoFiltroItem={setItem} />;
  }
  const presentes = new Set(dados.solicitacoes.map((x) => x.status));
  return (
    <Painel titulo="Lista geral" subtitulo={`${sols.length} de ${dados.solicitacoes.length} solicitações. Clique numa linha para abrir a solicitação completa.`}
      acoes={(
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {alternar}
          <select style={{ ...entrada, width: 170 }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação">
            <option value="">Todas as situações</option>
            {Object.entries(STATUS_SOL).filter(([k]) => presentes.has(k)).map(([k, [nome]]) => <option key={k} value={k}>{nome}</option>)}
          </select>
          <input style={{ ...entrada, width: 230 }} placeholder="Procurar nº, pessoa, fornecedor, máquina" value={busca} onChange={(e) => setBusca(e.target.value)} />
          <CampoItem valor={item} aoMudar={setItem} />
        </div>
      )}>
      <TabelaSolicitacoes lista={sols} aoAbrir={aoAbrir} item={item} />
    </Painel>
  );
}

function TabelaSolicitacoes({ lista, aoAbrir, item = '' }) {
  if (!lista.length) return <div style={{ ...s.aviso, padding: 16 }}>Nenhuma solicitação com esse filtro.</div>;
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={s.tabela}>
        <thead>
          <tr>
            <th style={th}>Nº</th><th style={th}>Situação</th><th style={th}>Prioridade</th><th style={th}>Categoria</th><th style={th}>Solicitante</th>
            <th style={th}>Criada</th><th style={th}>Necessária até</th><th style={th}>Aprovada por</th><th style={th}>Comprador</th>
            <th style={th}>Cotação</th><th style={th}>Pedidos</th><th style={{ ...th, textAlign: 'right' }}>Itens</th><th style={{ ...th, textAlign: 'right' }}>Valor (R$)</th>
          </tr>
        </thead>
        <tbody>
          {lista.map((c) => (
            <tr key={c.id} style={linha} onClick={() => aoAbrir(c.id)} title="Abrir a solicitação">
              <td style={td}>
                <b>{c.numero}</b>
                <ItensAchados itens={c.itens_txt} texto={item} />
                {c.imobilizado && <div style={{ ...pequeno, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.imobilizado}>🚜 {c.imobilizado}</div>}
              </td>
              <td style={td}>
                <EtiquetaStatus st={c.status} />
                {c.devolvida && <div style={{ ...pequeno, color: COR.vermelho }}>devolvida</div>}
              </td>
              <td style={td}><EtiquetaPrioridade p={c.prioridade} /></td>
              <td style={td}><Categoria tipo={c.tipo} />{c.tipo !== 'servico' && <div style={pequeno}>{TIPO_NOME[c.tipo] || c.tipo}</div>}</td>
              <td style={td}>{c.solicitante || '–'}</td>
              <td style={td}>{fmtData(c.criado_em)}</td>
              <td style={td}>{fmtData(c.necessidade_em)}</td>
              <td style={td}>{c.aprovador ? <>{c.aprovador}<div style={pequeno}>{fmtData(c.aprovado_em)}</div></> : '–'}</td>
              <td style={td}>{c.comprador || '–'}</td>
              <td style={td}>{c.cotacao || '–'}</td>
              <td style={td}>
                {c.pedidos.length ? c.pedidos.map((p) => <div key={p.numero} style={{ whiteSpace: 'nowrap' }}>{p.numero} <span style={pequeno}>{p.fornecedor}</span></div>) : '–'}
              </td>
              <td style={{ ...td, textAlign: 'right' }}>{c.n_itens}</td>
              <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>{c.valor_brl ? fmtMoeda(c.valor_brl, '').trim() : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
