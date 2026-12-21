import React, { Fragment, useEffect, useMemo, useState } from 'react';
import { COR, s, fmtData, fmtMoeda, fmtNum, estiloAba } from '../comum';
import { Painel } from '../ui';
import { sup, entrada, TIPO_NOME, Etiqueta, EtiquetaPrioridade, EtiquetaStatus, STATUS_PEDIDO, STATUS_SOL } from './base';

/**
 * Lista geral: todas as solicitações e todos os pedidos, uma linha cada.
 * Solicitação: clicar abre a solicitação completa (a mesma tela do fluxo).
 * Pedido: clicar abre ali mesmo os itens, a nota, as condições e o caminho até a solicitação.
 */

const th = { ...s.th, padding: '9px 10px', whiteSpace: 'nowrap' };
const td = { ...s.td, padding: '9px 10px', verticalAlign: 'middle' };
const linha = { cursor: 'pointer' };
const pequeno = { fontSize: 12, color: COR.suave };
const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const maquina = (cod, desc) => [cod, desc].filter(Boolean).join(' · ');
/** Peças (estoque, aplicação direta) ou serviço. */
const Categoria = ({ tipo }) => (tipo === 'servico'
  ? <Etiqueta texto="Serviço" cor="#6b3fa0" fundo="#f1e8fb" />
  : <Etiqueta texto="Peças" cor="#2853a8" fundo="#e6efff" />);

export default function ListaGeral({ aoAbrir }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [visao, setVisao] = useState('solicitacoes');
  const [busca, setBusca] = useState('');
  const [status, setStatus] = useState('');
  const [aberto, setAberto] = useState(null);

  useEffect(() => { sup('/lista').then(setDados).catch((e) => setErro(e.message)); }, []);
  useEffect(() => { setStatus(''); setAberto(null); }, [visao]);

  const sols = useMemo(() => {
    const t = norm(busca.trim());
    return (dados?.solicitacoes || []).filter((c) => (!status || c.status === status)
      && (!t || norm([c.numero, c.solicitante, c.comprador, c.aprovador, c.cotacao, c.imobilizado, TIPO_NOME[c.tipo],
        c.tipo === 'servico' ? 'servico' : 'pecas', ...c.pedidos.flatMap((p) => [p.numero, p.fornecedor])].join(' ')).includes(t)))
      .sort((a, b) => String(b.numero).localeCompare(String(a.numero), 'pt-BR', { numeric: true }));
  }, [dados, busca, status]);

  const peds = useMemo(() => {
    const t = norm(busca.trim());
    return (dados?.pedidos || []).filter((p) => (!status || p.status === status)
      && (!t || norm([p.codigo, p.solicitacao, p.fornecedor, p.documento, p.comprador, p.solicitante, p.responsavel, p.aprovador,
        p.nota_numero, p.imobilizado_codigo, p.imobilizado_descricao, p.direto ? 'direto' : 'normal', p.tipo === 'servico' ? 'servico' : 'pecas'].join(' ')).includes(t)));
  }, [dados, busca, status]);

  if (erro) return <div style={s.erro}>{erro}</div>;
  if (!dados) return <div style={s.aviso}>Carregando…</div>;

  const mapa = visao === 'solicitacoes' ? STATUS_SOL : STATUS_PEDIDO;
  const presentes = new Set((visao === 'solicitacoes' ? dados.solicitacoes : dados.pedidos).map((x) => x.status));
  const total = peds.reduce((t, p) => t + (['reprovado', 'cancelado'].includes(p.status) ? 0 : Number(p.valor_brl) || 0), 0);

  return (
    <Painel titulo="Lista geral"
      subtitulo={visao === 'solicitacoes'
        ? `${sols.length} de ${dados.solicitacoes.length} solicitações. Clique numa linha para abrir a solicitação completa.`
        : `${peds.length} de ${dados.pedidos.length} pedidos · ${fmtMoeda(total)} (sem reprovados e cancelados). Clique numa linha para ver os itens.`}
      acoes={(
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" style={estiloAba(visao === 'solicitacoes')} onClick={() => setVisao('solicitacoes')}>Solicitações ({dados.solicitacoes.length})</button>
          <button type="button" style={estiloAba(visao === 'pedidos')} onClick={() => setVisao('pedidos')}>Pedidos ({dados.pedidos.length})</button>
          <select style={{ ...entrada, width: 170 }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação">
            <option value="">Todas as situações</option>
            {Object.entries(mapa).filter(([k]) => presentes.has(k)).map(([k, [nome]]) => <option key={k} value={k}>{nome}</option>)}
          </select>
          <input style={{ ...entrada, width: 230 }} placeholder="Procurar nº, pessoa, fornecedor, máquina" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
      )}>
      {visao === 'solicitacoes' ? <TabelaSolicitacoes lista={sols} aoAbrir={aoAbrir} />
        : <TabelaPedidos lista={peds} aberto={aberto} setAberto={setAberto} aoAbrir={aoAbrir} />}
    </Painel>
  );
}

function TabelaSolicitacoes({ lista, aoAbrir }) {
  if (!lista.length) return <div style={{ ...s.aviso, padding: 16 }}>Nenhuma solicitação com esse filtro.</div>;
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={s.tabela}>
        <thead>
          <tr>
            <th style={th}>Nº</th><th style={th}>Situação</th><th style={th}>Prioridade</th><th style={th}>Peças / serviço</th><th style={th}>Solicitante</th>
            <th style={th}>Criada</th><th style={th}>Necessária até</th><th style={th}>Aprovada por</th><th style={th}>Comprador</th>
            <th style={th}>Cotação</th><th style={th}>Pedidos</th><th style={{ ...th, textAlign: 'right' }}>Itens</th><th style={{ ...th, textAlign: 'right' }}>Valor (R$)</th>
          </tr>
        </thead>
        <tbody>
          {lista.map((c) => (
            <tr key={c.id} style={linha} onClick={() => aoAbrir(c.id)} title="Abrir a solicitação">
              <td style={td}>
                <b>{c.numero}</b>
                {c.imobilizado && <div style={{ ...pequeno, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.imobilizado}>🚜 {c.imobilizado}</div>}
              </td>
              <td style={td}>
                <EtiquetaStatus st={c.status} />
                {c.devolvida && <div style={{ ...pequeno, color: COR.vermelho }}>devolvida</div>}
                {c.acao && <div style={{ ...pequeno, color: '#9a5800', fontWeight: 700 }}>com você: {c.acao}</div>}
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

function TabelaPedidos({ lista, aberto, setAberto, aoAbrir }) {
  if (!lista.length) return <div style={{ ...s.aviso, padding: 16 }}>Nenhum pedido com esse filtro.</div>;
  const colunas = 13;
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={s.tabela}>
        <thead>
          <tr>
            <th style={th}>Nº</th><th style={th}>Situação</th><th style={th}>Pedido</th><th style={th}>Peças / serviço</th><th style={th}>Solicitação</th><th style={th}>Fornecedor</th><th style={th}>Comprador</th>
            <th style={th}>Criado</th><th style={th}>Aprovado</th><th style={th}>Nota fiscal</th><th style={th}>Prazo</th>
            <th style={{ ...th, textAlign: 'right' }}>Valor</th><th style={{ ...th, textAlign: 'right' }}>Em R$</th>
          </tr>
        </thead>
        <tbody>
          {lista.map((p) => {
            const aberta = aberto === p.id;
            return (
              <Fragment key={p.id}>
                <tr style={{ ...linha, background: aberta ? COR.fundo : undefined }} onClick={() => setAberto(aberta ? null : p.id)} title={aberta ? 'Fechar' : 'Ver os itens'}>
                  <td style={td}><b>{aberta ? '▾' : '▸'} {p.codigo}</b></td>
                  <td style={td}>
                    <EtiquetaStatus st={p.status} mapa={STATUS_PEDIDO} />
                    {p.status === 'em_aprovacao' && p.aprovador_atual && <div style={pequeno}>com {p.aprovador_atual}</div>}
                  </td>
                  <td style={td}>{p.direto ? <Etiqueta texto="Direto" cor="#6b3fa0" fundo="#f1e8fb" /> : <Etiqueta texto="Normal" cor="#2853a8" fundo="#e6efff" />}</td>
                  <td style={td}><Categoria tipo={p.tipo} /></td>
                  <td style={td}>{p.direto ? '–' : (p.solicitacao || '–')}
                    {p.solicitante && <div style={pequeno}>{p.solicitante}</div>}
                  </td>
                  <td style={td}>{p.fornecedor || '–'}{p.documento && <div style={pequeno}>{p.documento}</div>}</td>
                  <td style={td}>{p.direto ? (p.responsavel || p.comprador || '–') : (p.comprador || '–')}</td>
                  <td style={td}>{fmtData(p.criado_em)}</td>
                  <td style={td}>{p.aprovado_em ? <>{fmtData(p.aprovado_em)}{p.aprovador && <div style={pequeno}>{p.aprovador}</div>}</> : '–'}</td>
                  <td style={td}>{p.nota_numero ? <>NF {p.nota_numero}{p.nota_serie ? `/${p.nota_serie}` : ''}<div style={pequeno}>{fmtData(p.nota_emissao)}</div></> : (p.nota_chave ? 'anexada' : '–')}</td>
                  <td style={td}>{p.prazo_entrega_dias != null && p.prazo_entrega_dias !== '' ? `${p.prazo_entrega_dias} dias` : '–'}</td>
                  <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>{fmtMoeda(p.valor_total, p.moeda || 'R$')}</td>
                  <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>{fmtMoeda(p.valor_brl, '').trim()}</td>
                </tr>
                {aberta && <tr><td colSpan={colunas} style={{ ...td, background: COR.fundo, padding: '12px 16px' }}><DetalhePedido p={p} aoAbrir={aoAbrir} /></td></tr>}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DetalhePedido({ p, aoAbrir }) {
  const [itens, setItens] = useState(null);
  const [erro, setErro] = useState('');
  useEffect(() => { sup(`/lista/pedidos/${p.id}/itens`).then((r) => setItens(r.itens)).catch((e) => setErro(e.message)); }, [p.id]);
  const moeda = p.moeda || 'R$';
  const info = [
    ['Tipo', TIPO_NOME[p.tipo] || p.tipo],
    ['Máquina', maquina(p.imobilizado_codigo, p.imobilizado_descricao)],
    ['Condição de pagamento', p.condicao_pagamento],
    ['Frete', [p.frete, Number(p.valor_frete) ? fmtMoeda(p.valor_frete, moeda) : null].filter(Boolean).join(' · ')],
    ['Desconto', Number(p.valor_desconto) ? fmtMoeda(p.valor_desconto, moeda) : null],
    ['Nota fiscal', p.nota_numero ? `NF ${p.nota_numero}${p.nota_serie ? `/${p.nota_serie}` : ''} · ${fmtData(p.nota_emissao)} · ${fmtMoeda(p.nota_valor)}` : null],
    ['Motivo', p.motivo],
    ['Observação', p.observacao],
  ].filter(([, v]) => v);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', fontSize: 13 }}>
        {info.map(([k, v]) => <div key={k}><span style={pequeno}>{k}: </span>{v}</div>)}
        {p.solicitacao_id && !p.direto && (
          <button type="button" style={{ ...s.botaoSec, padding: '4px 12px', fontSize: 13 }} onClick={(e) => { e.stopPropagation(); aoAbrir(p.solicitacao_id); }}>
            Abrir a solicitação {p.solicitacao}
          </button>
        )}
      </div>
      {erro && <div style={s.erro}>{erro}</div>}
      {!itens && !erro && <div style={s.aviso}>Carregando itens…</div>}
      {itens && (itens.length ? (
        <table style={{ ...s.tabela, fontSize: 13, background: '#fff' }}>
          <thead>
            <tr><th style={th}>#</th><th style={th}>Código</th><th style={th}>Descrição</th><th style={th}>Marca</th><th style={th}>Un.</th>
              <th style={{ ...th, textAlign: 'right' }}>Qtd.</th><th style={{ ...th, textAlign: 'right' }}>Preço unit.</th><th style={{ ...th, textAlign: 'right' }}>Total</th></tr>
          </thead>
          <tbody>
            {itens.map((i) => (
              <tr key={i.ordem}>
                <td style={td}>{i.ordem}</td><td style={td}>{i.codigo || '–'}</td><td style={td}>{i.descricao}{i.observacao && <div style={pequeno}>obs.: {i.observacao}</div>}</td><td style={td}>{i.marca || '–'}</td><td style={td}>{i.unidade || '–'}</td>
                <td style={{ ...td, textAlign: 'right' }}>{fmtNum(i.quantidade, 2)}</td>
                <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>{fmtMoeda(i.preco_unitario, moeda)}</td>
                <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>{fmtMoeda((Number(i.quantidade) || 0) * (Number(i.preco_unitario) || 0), moeda)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <div style={s.aviso}>Pedido sem itens.</div>)}
    </div>
  );
}
