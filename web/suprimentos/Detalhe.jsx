import React, { useEffect, useMemo, useRef, useState } from 'react';
import { COR, s, fmtData, fmtHora, fmtNum, fmtMoeda } from '../comum';
import { Painel } from '../ui';
import { DadosMaquina } from './Formulario';
import { TabelaSaldos, Recebimentos, AcoesEnvio, ItensEnvio, EtiquetaSituacao, STATUS_ENVIO, JanelaRecebimento, podeReceberPedido } from './Logistica';
import {
  sup, postar, urlSup, lerArquivo, perguntar, Janela, Etiqueta, EtiquetaPrioridade, EtiquetaStatus, STATUS_PEDIDO, TIPO_NOME,
  temPerm, entrada, rotulo, botaoPeq, botaoPeqVerde, botaoPerigo, diasDesde, tdM, CampoBusca, ObsItem, ObsSolicitacao, ObsServico, ObsAprovador, CopiarLinkAprovacao } from './base';

const R = (v) => fmtMoeda(v, 'R$');
const tamanho = (b) => (b > 1048576 ? `${fmtNum(b / 1048576, 1)} MB` : `${fmtNum(b / 1024, 0)} kB`);

/** Trilha do fluxo: as etapas na ordem, a atual destacada, as passadas marcadas. */
function Trilha({ etapas, atual, status }) {
  const i = etapas.findIndex((e) => e.id === atual);
  const fora = status === 'cancelada' || status === 'reprovada';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 0, overflowX: 'auto', padding: '4px 0 2px' }}>
      {etapas.map((e, j) => {
        const feita = !fora && (j < i || atual === 'concluida');
        const agora = !fora && j === i && atual !== 'concluida';
        return (
          <React.Fragment key={e.id}>
            {j > 0 && <div style={{ flex: 1, minWidth: 18, height: 2, background: feita || agora ? COR.verde : COR.borda }} />}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, minWidth: 92 }}>
              <span style={{ width: 28, height: 28, borderRadius: 999, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 800,
                background: feita ? COR.verde : agora ? '#fff' : COR.trilha, color: feita ? '#fff' : agora ? COR.verdeForte : COR.suave,
                border: agora ? `2.5px solid ${COR.verde}` : '2.5px solid transparent', boxShadow: agora ? '0 0 0 4px #e4f4da' : 'none' }}>{feita ? '✓' : j + 1}</span>
              <span style={{ fontSize: 11.5, fontWeight: agora ? 800 : 600, color: agora ? COR.texto : COR.suave, textAlign: 'center', lineHeight: 1.2 }}>{e.titulo}</span>
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
}

/**
 * Etapa do detalhe: aparece quando começa. A etapa atual fica aberta e destacada; a concluída vira uma linha de resumo
 * (clique para abrir de novo).
 */
/** Quadro com os dados da solicitação, para quem aprova: prioridade, tipo, local de uso, estoque ou equipamento. */
function DadosSolicitacao({ sol, imobilizado, nome, trocaComprador }) {
  const campos = [
    ['Prioridade', <EtiquetaPrioridade p={sol.prioridade} />],
    ['Situação', <EtiquetaStatus st={sol.status} />],
    ['Tipo', TIPO_NOME[sol.tipo] || sol.tipo],
    ['Local de uso', nome('fazendas', sol.fazenda_id) || '–'],
    sol.safra_id && ['Safra', nome('safras', sol.safra_id)],
    sol.tipo === 'estoque' && ['Ponto de estoque', nome('pontos_estoque', sol.ponto_estoque_id) || '–'],
    (sol.tipo === 'aplicacao' || sol.tipo === 'servico' || imobilizado) && [sol.tipo === 'estoque' ? 'Máquina de uso' : 'Equipamento', imobilizado ? [imobilizado.codigo, imobilizado.descricao].filter(Boolean).join(' · ') : '–'],
    sol.tipo === 'servico' && ['Horas da máquina', sol.horimetro != null ? `${fmtNum(sol.horimetro, 1)} h` : '–'],
    ['Necessário até', sol.necessidade_em ? fmtData(sol.necessidade_em) : '–'],
    ['Solicitante', sol.solicitante || '–'],
    sol.aprovador_vinculado && ['Aprovador', sol.aprovador_vinculado.nome],
    // a decisão já tomada (não a anterior, se voltou a aprovação): quando e, se não foi o aprovador vinculado, por quem
    sol.aprovado_em && !['em_aprovacao', 'rascunho'].includes(sol.status) && [sol.status === 'reprovada' ? 'Reprovada em' : 'Aprovada em',
      `${new Date(sol.aprovado_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}${sol.aprovador && sol.aprovador !== sol.aprovador_vinculado?.nome ? ` · ${sol.aprovador}` : ''}`],
    trocaComprador ? ['Comprador', trocaComprador] : sol.comprador && ['Comprador', sol.comprador],
    sol.origem_numero && ['Origem', `Recotação de itens da ${sol.origem_numero}`],
  ].filter(Boolean);
  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '12px 24px', background: COR.fundo,
        border: `1px solid ${COR.borda}`, borderRadius: 12, padding: '14px 18px' }}>
        {campos.map(([rot, val]) => (
          <div key={rot} style={rot === 'Equipamento' ? { gridColumn: 'span 2' } : undefined}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: COR.suave, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 3 }}>{rot}</div>
            <div style={{ fontSize: 15, fontWeight: 600 }}>{val}</div>
          </div>
        ))}
      </div>
      {sol.observacao && sol.tipo !== 'servico' && <div style={{ ...s.aviso, marginTop: 8 }}><b>Observação:</b> {sol.observacao}</div>}
      {sol.aprovacao_obs && !['em_aprovacao', 'rascunho', 'reprovada'].includes(sol.status) && <ObsAprovador t={sol.aprovacao_obs} nome={sol.aprovador} estilo={{ margin: '8px 0 0' }} />}
    </div>
  );
}

function Secao({ n, titulo, estado = 'atual', resumo, acoes, children, aberta: abertaInicial }) {
  const [aberta, setAberta] = useState(abertaInicial ?? estado === 'atual');
  useEffect(() => { setAberta(abertaInicial ?? estado === 'atual'); }, [estado, abertaInicial]);
  const feita = estado === 'feita';
  const atual = estado === 'atual';
  return (
    <section style={{ ...s.painel, padding: 0, overflow: 'hidden', border: `1px solid ${atual ? COR.verde : COR.borda}`, boxShadow: atual ? '0 0 0 3px #e4f4da' : s.painel.boxShadow }}>
      <div role="button" tabIndex={0} onClick={() => setAberta((a) => !a)} onKeyDown={(e) => { if (e.key === 'Enter') setAberta((a) => !a); }}
        style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '16px 24px', cursor: 'pointer', background: atual ? '#f6fbf3' : '#fff' }}>
        <span style={{ width: 30, height: 30, borderRadius: 999, flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 13,
          background: feita ? COR.verde : atual ? '#fff' : COR.trilha, color: feita ? '#fff' : atual ? COR.verdeForte : COR.suave, border: atual ? `2.5px solid ${COR.verde}` : 'none' }}>{feita ? '✓' : n}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h2 style={{ ...s.secao, fontSize: 17 }}>{titulo}</h2>
            {atual && <Etiqueta texto="Etapa atual" cor={COR.verdeForte} fundo={COR.verdeClaro} />}
          </div>
          {resumo && <div style={{ ...s.aviso, marginTop: 3 }}>{resumo}</div>}
        </div>
        {aberta && acoes && <div onClick={(e) => e.stopPropagation()} role="presentation">{acoes}</div>}
        <span style={{ color: COR.suave, fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap' }}>{aberta ? 'Recolher ▴' : 'Ver ▾'}</span>
      </div>
      {aberta && <div style={{ padding: '4px 24px 22px', overflowX: 'auto' }}>{children}</div>}
    </section>
  );
}

/** O que falta para andar e quem faz. */
function ProximoPasso({ d }) {
  const sol = d.solicitacao;
  const c = d.cotacao;
  const resp = c ? c.fornecedores.filter((f) => Number(f.respondeu)).length : 0;
  const emAprov = d.pedidos.filter((p) => p.status === 'em_aprovacao');
  const semNf = d.pedidos.filter((p) => p.status === 'aprovado');
  const textos = {
    rascunho: ['Rascunho', 'Revise os itens e envie para aprovação.'],
    aprovacao: ['Aguardando aprovação', 'Quem aprova solicitações precisa aprovar ou reprovar.'],
    cotar: ['Aprovada', 'Comprador: abra a cotação para chamar os fornecedores.'],
    servico: ['Serviço aprovado', 'Depois do serviço feito, o comprador lança o pedido (prestador e valor) abaixo; ele vai para a aprovação. A nota é ligada em “Pedidos aprovados”.'],
    cotacao: ['Em cotação', c && c.fornecedores.length ? `Envie a planilha ou o PDF aos fornecedores e registre as respostas (${resp} de ${c.fornecedores.length} responderam). O mapa abre quando todos responderem.` : 'Inclua os fornecedores que vão receber a cotação.'],
    mapa: ['Mapa de cotações', `${resp} proposta(s) recebida(s). Compare no mapa, escolha o fornecedor de cada item e gere os pedidos.`],
    aprovacao_pedido: ['Aprovação do pedido', `${emAprov.map((p) => `${p.codigo} (${p.fornecedor}, ${R(p.valor_brl)})`).join('; ')} aguardando quem tem alçada.`],
    concluida: ['Concluída', `Pedido(s) aprovado(s).${semNf.length ? ` A nota fiscal é anexada à parte, em “Pedidos aprovados” (${semNf.length} sem NF).` : ' Nota fiscal anexada.'}`],
  };
  if (sol.status === 'cancelada') return <div style={{ ...s.erro, background: COR.trilha, color: COR.suave, margin: '14px 0 0' }}>Solicitação cancelada{sol.motivo ? `: ${sol.motivo}` : ''}.</div>;
  if (sol.status === 'reprovada') return <div style={{ ...s.erro, margin: '14px 0 0' }}>Reprovada por {sol.aprovador}: {sol.motivo}. Edite e envie de novo.</div>;
  if (sol.status === 'rascunho' && sol.motivo) {
    // aprovada e devolvida ao rascunho (Rejeitar): quem devolveu vem do histórico
    const h = [...d.historico].reverse().find((x) => String(x.acao || '').startsWith('Devolvida ao rascunho'));
    return <div style={{ ...s.erro, margin: '14px 0 0' }}>Devolvida ao rascunho depois de aprovada{h?.usuario_nome ? ` por ${h.usuario_nome}` : ''}: {sol.motivo}. Edite o que for preciso e envie para aprovação de novo.</div>;
  }
  const [t, txt] = textos[d.etapa] || [];
  if (!t) return null;
  const fim = d.etapa === 'concluida';
  return (
    <div style={{ marginTop: 16, display: 'flex', gap: 12, alignItems: 'center', background: fim ? COR.verdeClaro : '#fff8e6', border: `1px solid ${fim ? '#bfe3ab' : '#f3dfa8'}`, borderRadius: 12, padding: '12px 16px' }}>
      <span style={{ fontSize: 20 }}>{fim ? '✅' : '👉'}</span>
      <div>
        <div style={{ fontWeight: 800, fontSize: 14 }}>{fim ? t : `Próximo passo · ${t}`}</div>
        <div style={{ fontSize: 13.5, color: COR.texto, marginTop: 2 }}>{txt}{!fim ? ` Nesta etapa há ${diasDesde(d.historico[d.historico.length - 1]?.em)} dia(s).` : ''}</div>
      </div>
    </div>
  );
}

const ORDEM_ETAPA = ['rascunho', 'aprovacao', 'cotar', 'servico', 'cotacao', 'mapa', 'aprovacao_pedido', 'concluida'];
/** Etapas da trilha: o serviço não passa por cotação; a compra não tem a etapa do serviço. */
const ETAPAS_SERVICO = ['rascunho', 'aprovacao', 'servico', 'aprovacao_pedido', 'concluida'];
const etapasDoTipo = (etapas, tipo) => etapas.filter((e) => (tipo === 'servico' ? ETAPAS_SERVICO.includes(e.id) : e.id !== 'servico'));

/**
 * Serviço feito: o comprador lança o pedido da solicitação de serviço (sem cotação). Prestador, valor de cada serviço,
 * condição de pagamento e, se tiver, o arquivo (nota, OS ou orçamento). O pedido vai para a aprovação por alçada.
 */
function PedidoServico({ d, aoMudar, setErro }) {
  const itens = d.itens.filter((i) => !i.situacao);
  const [f, setF] = useState({ fornecedor: '', documento: '', condicao_pagamento: '', observacao: '' });
  const [valores, setValores] = useState(() => Object.fromEntries(itens.map((i) => [i.ordem, ''])));
  const [arquivo, setArquivo] = useState(null);
  const [sugest, setSugest] = useState([]);
  const [salvando, setSalvando] = useState(false);
  const num = (v) => Number(String(v || '').replace(/\./g, '').replace(',', '.')) || 0;
  const total = itens.reduce((t, i) => t + num(valores[i.ordem]) * Number(i.quantidade), 0);
  // prestador: os fornecedores já conhecidos (cotações e notas), para não digitar o nome e o CNPJ de novo
  useEffect(() => {
    const t = f.fornecedor.trim();
    if (t.length < 2) { setSugest([]); return undefined; }
    const h = setTimeout(() => sup(`/fornecedores?q=${encodeURIComponent(t)}`).then((r) => setSugest((r.fornecedores || []).slice(0, 8))).catch(() => setSugest([])), 250);
    return () => clearTimeout(h);
  }, [f.fornecedor]);
  const escolherArq = async (e) => { const a = e.target.files[0]; e.target.value = ''; if (a) setArquivo(await lerArquivo(a)); };
  const lancar = async () => {
    setErro(''); setSalvando(true);
    try {
      const r = await postar(`/solicitacoes/${d.solicitacao.id}/pedido-servico`, { ...f, arquivo, itens: itens.map((i) => ({ ordem: i.ordem, preco_unitario: valores[i.ordem] })) });
      window.alert(`Pedido ${r.codigo} lançado e enviado para aprovação.`);
      aoMudar();
    } catch (x) { setErro(x.message); } finally { setSalvando(false); }
  };
  const campo = { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 700, color: COR.suave, textTransform: 'uppercase', letterSpacing: '.04em' };
  return (
    <Secao n={2} titulo="Pedido do serviço" estado="atual" aberta resumo="Serviço feito: lance o pedido com o prestador e o valor">
      <ObsServico t={d.solicitacao.observacao} />
      <div style={{ ...s.aviso, marginBottom: 12 }}>Lance depois do serviço feito. O pedido vai para a aprovação por alçada; aprovado, a nota fiscal do serviço é ligada em “Pedidos aprovados”. Serviço não tem recebimento nem romaneio.</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14, marginBottom: 14 }}>
        <label style={{ ...campo, position: 'relative' }}>Prestador do serviço
          <input style={entrada} value={f.fornecedor} onChange={(e) => setF({ ...f, fornecedor: e.target.value })} placeholder="nome ou CNPJ" />
          {sugest.length > 0 && !sugest.some((x) => x.nome === f.fornecedor) && (
            <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20, background: '#fff', border: `1px solid ${COR.borda}`, borderRadius: 10, boxShadow: '0 10px 24px rgba(0,0,0,.12)', textTransform: 'none', letterSpacing: 0, fontWeight: 400 }}>
              {sugest.map((x) => <button key={`${x.nome}|${x.documento}`} type="button" onClick={() => { setF({ ...f, fornecedor: x.nome, documento: x.documento || f.documento }); setSugest([]); }}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 12px', border: 0, borderBottom: `1px solid ${COR.linha}`, background: '#fff', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13.5, color: COR.texto }}>
                {x.nome}<span style={{ color: COR.suave }}>{x.documento ? ` · ${x.documento}` : ''}</span></button>)}
            </div>
          )}
        </label>
        <label style={campo}>CNPJ / CPF<input style={entrada} value={f.documento} onChange={(e) => setF({ ...f, documento: e.target.value })} /></label>
        <label style={campo}>Condição de pagamento<input style={entrada} value={f.condicao_pagamento} onChange={(e) => setF({ ...f, condicao_pagamento: e.target.value })} placeholder="ex.: 28 dias" /></label>
      </div>
      <table style={s.tabela}>
        <thead><tr><th style={s.th}>#</th><th style={s.th}>Serviço</th><th style={{ ...s.th, textAlign: 'right' }}>Quantidade</th><th style={{ ...s.th, textAlign: 'right' }}>Valor unitário (R$)</th><th style={{ ...s.th, textAlign: 'right' }}>Total</th></tr></thead>
        <tbody>{itens.map((i) => (
          <tr key={i.ordem}>
            <td style={tdM}>{i.ordem}</td><td style={tdM}>{i.descricao}<ObsItem t={i.observacao} /></td>
            <td style={{ ...tdM, ...s.num }}>{fmtNum(i.quantidade, 2)} {i.unidade}</td>
            <td style={tdM}><input style={{ ...entrada, width: 130, textAlign: 'right', marginLeft: 'auto', display: 'block' }} inputMode="decimal" value={valores[i.ordem]} onChange={(e) => setValores({ ...valores, [i.ordem]: e.target.value })} /></td>
            <td style={{ ...tdM, ...s.num, fontWeight: 700 }}>{num(valores[i.ordem]) ? R(num(valores[i.ordem]) * Number(i.quantidade)) : '–'}</td>
          </tr>
        ))}</tbody>
      </table>
      <label style={{ ...campo, marginTop: 14 }}>Observação (o que foi feito)
        <textarea style={{ ...entrada, height: 60, padding: 10, resize: 'vertical' }} value={f.observacao} onChange={(e) => setF({ ...f, observacao: e.target.value })} />
      </label>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14, flexWrap: 'wrap' }}>
        <label style={{ ...botaoPeq, cursor: 'pointer' }}>📎 {arquivo ? arquivo.nome : 'Anexar nota, OS ou orçamento (opcional)'}<input type="file" style={{ display: 'none' }} onChange={escolherArq} /></label>
        {arquivo && <button type="button" style={botaoPeq} onClick={() => setArquivo(null)}>Tirar arquivo</button>}
        <span style={{ marginLeft: 'auto', fontSize: 15 }}>Total <b>{R(total)}</b></span>
        <button type="button" style={s.botao} disabled={salvando} onClick={lancar}>{salvando ? 'Lançando…' : 'Lançar pedido e enviar para aprovação'}</button>
      </div>
    </Secao>
  );
}

function Anexos({ lista, entidade, entidadeId, aoMudar, podeEnviar = true }) {
  const [erro, setErro] = useState('');
  const enviar = async (e) => {
    const arq = e.target.files[0]; e.target.value = '';
    if (!arq) return;
    try { await postar('/anexos', { entidade, entidade_id: entidadeId, arquivo: await lerArquivo(arq) }); aoMudar(); } catch (x) { setErro(x.message); }
  };
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      {lista.map((a) => <a key={a.id} href={urlSup(`/anexos/${a.id}`)} style={{ ...botaoPeq, textDecoration: 'none', display: 'inline-flex', gap: 6 }}>📎 {a.nome} <span style={{ color: COR.suave }}>{tamanho(a.tamanho)}</span></a>)}
      {podeEnviar && <label style={{ ...botaoPeq, cursor: 'pointer' }}>+ Anexar arquivo<input type="file" hidden onChange={enviar} /></label>}
      {erro && <span style={{ color: COR.vermelho, fontSize: 13 }}>{erro}</span>}
    </div>
  );
}

/** Troca do comprador (papel Gestor de compras): a solicitação e a cotação aberta passam para outro comprador. */
function TrocaComprador({ d, aoMudar, setErro }) {
  const sol = d.solicitacao;
  const [ocupado, setOcupado] = useState(false);
  const trocar = async (usuarioId) => {
    const nomeNovo = (d.compradores || []).find((x) => x.id === usuarioId)?.nome || 'ninguém (fila livre)';
    const motivo = window.prompt(`Passar a compra de ${sol.comprador || 'ninguém (fila livre)'} para ${nomeNovo}? Motivo (opcional):`, '');
    if (motivo === null) return;
    setErro(''); setOcupado(true);
    try { await postar(`/solicitacoes/${sol.id}/comprador`, { usuario_id: usuarioId, motivo }); aoMudar(); } catch (x) { setErro(x.message); } finally { setOcupado(false); }
  };
  return (
    <select style={{ ...entrada, fontWeight: 600, padding: '4px 8px', maxWidth: '100%' }} disabled={ocupado} value={sol.comprador_id || ''} title="Trocar o comprador" onChange={(e) => trocar(e.target.value)}>
      <option value="">Fila livre (sem comprador)</option>
      {(d.compradores || []).map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
    </select>
  );
}

/** Como o item foi ligado à linha do PDF do fornecedor. */
function EtiquetaVinculo({ v, ligado }) {
  const [txt, cor, fundo] = !ligado ? ['sem vínculo: escolha a linha do fornecedor, se houver', '#9a5800', '#fff1dc']
    : v?.como === 'depara' ? ['de-para salvo deste fornecedor', COR.verdeForte, COR.verdeClaro]
      : v?.como === 'codigo' ? ['pelo código da peça', COR.verdeForte, COR.verdeClaro]
        : v?.como === 'automatico' ? ['pela descrição', COR.verdeForte, COR.verdeClaro]
          : v?.como === 'sugestao' ? ['sugestão: confira se é o mesmo item', '#9a5800', '#fff1dc']
            : ['vinculado à mão', '#2853a8', '#e6efff'];
  return (
    <div style={{ marginTop: 4, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      <span style={{ display: 'inline-block', padding: '1px 8px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, color: cor, background: fundo }}>{txt}</span>
      {ligado && v?.nota && <span style={{ fontSize: 11.5, color: '#9a5800' }}>{v.nota}</span>}
    </div>
  );
}

/**
 * A conta do preço do item lido do arquivo, numa faixa abaixo dele: embalagem (balde de 20 L → preço por litro) e
 * desconto do item (já no preço unitário, que entra líquido). Ex.: 1.221,92 − 195,51 = 1.026,41 por balde;
 * por litro 51,3205; 5 baldes; desconto de 977,55 já abatido.
 */
function ContaItem({ e, i, moeda }) {
  const m = (v) => fmtMoeda(v, moeda);
  const un = i.unidade || 'un.';
  const qtd = Number(i.quantidade) || 0;
  const emb = e.fator !== 1;
  const n = emb ? qtd / e.fator : qtd; // embalagens (ou unidades) a comprar
  const liq = e.bruto - e.descUn;
  const nTxt = fmtNum(n, Number.isInteger(n) ? 0 : 2);
  const caixa = { display: 'flex', flexWrap: 'wrap', gap: '4px 18px', alignItems: 'baseline', fontSize: 12.5, color: '#1d2a22', background: '#eef3ff', border: '1px solid #c9d6f2', borderRadius: 8, padding: '7px 12px' };
  const rot = { fontSize: 10.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.05em', color: '#2853a8', marginRight: 6 };
  return (
    <div style={caixa} title="Conta feita a partir do arquivo do fornecedor. Digite outro preço para desfazer.">
      {emb && <span><span style={rot}>Embalagem</span>{e.txt} = {fmtNum(e.fator, Number.isInteger(e.fator) ? 0 : 3)} {un}</span>}
      <span><span style={rot}>{emb ? 'Por embalagem' : `Por ${un}`}</span>{m(e.bruto)}{e.descUn > 0 && <> − {m(e.descUn)} = <b>{m(liq)}</b> líquido</>}</span>
      {emb && <span><span style={rot}>Por {un}</span>{e.descUn > 0 && <>{m(e.bruto / e.fator)} → </>}<b>{m(liq / e.fator)}</b>{e.descUn > 0 && ' líquido'}</span>}
      {emb && <span><span style={rot}>Comprar</span>{fmtNum(qtd, 2)} {un} = <b>{nTxt}</b> embalagem(ns)</span>}
      {e.descUn > 0 && <span><span style={rot}>Desconto</span>{m(e.descUn)} × {nTxt} = <b style={{ color: '#1f5e12' }}>{m(e.descUn * n)}</b> (já no preço)</span>}
      <span><span style={rot}>Líquido do item</span><b>{m(liq * n)}</b></span>
    </div>
  );
}

/** Arquivo anexado: abre ao clicar; com o mouse em cima aparece o X para remover. */
function ChipAnexo({ x, podeRemover, aoRemover }) {
  const [sobre, setSobre] = useState(false);
  return (
    <span style={{ position: 'relative', display: 'inline-flex' }} onMouseEnter={() => setSobre(true)} onMouseLeave={() => setSobre(false)}>
      <a href={urlSup(`/anexos/${x.id}`)} target="_blank" rel="noreferrer" style={{ ...botaoPeq, textDecoration: 'none', paddingRight: podeRemover ? 30 : undefined }}>📎 {x.nome}</a>
      {podeRemover && (
        <button type="button" title="Remover este arquivo" aria-label={`Remover ${x.nome}`} onClick={aoRemover}
          style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', width: 20, height: 20, borderRadius: 999, border: 0, padding: 0,
            cursor: 'pointer', fontSize: 13, fontWeight: 800, lineHeight: '20px', color: '#fff', background: '#b3261e', opacity: sobre ? 1 : 0, transition: 'opacity .12s' }}
          onFocus={() => setSobre(true)} onBlur={() => setSobre(false)}>×</button>
      )}
    </span>
  );
}

/** Janela para registrar a resposta de um fornecedor: a planilha devolvida (lida sozinha) ou PDF + preços digitados. */
function Resposta({ d: dTodos, f, somenteLer = false, aoFechar, aoSalvar }) {
  // item recusado na aprovação não é cotado
  const d = useMemo(() => ({ ...dTodos, itens: dTodos.itens.filter((i) => i.situacao !== 'recusado') }), [dTodos]);
  const precosDe = Object.fromEntries(d.cotacao.precos.filter((p) => p.fornecedor_id === f.id).map((p) => [p.ordem, p]));
  const [precos, setPrecos] = useState(() => Object.fromEntries(d.itens.map((i) => [i.ordem, { preco: precosDe[i.ordem] && precosDe[i.ordem].preco_unitario != null ? String(Number(precosDe[i.ordem].preco_unitario)).replace('.', ',') : '',
    cheio: precosDe[i.ordem]?.preco_cheio != null ? String(Number(precosDe[i.ordem].preco_cheio)).replace('.', ',') : '', marca: precosDe[i.ordem]?.marca || '', situacao: precosDe[i.ordem]?.situacao || '' }])));
  const [cond, setCond] = useState({ moeda: f.moeda || 'R$', prazo_entrega_dias: f.prazo_entrega_dias ?? '', condicao_pagamento: f.condicao_pagamento || '', frete: f.frete || 'CIF',
    valor_frete: f.valor_frete != null ? String(Number(f.valor_frete)).replace('.', ',') : '', valor_desconto: f.valor_desconto != null ? String(Number(f.valor_desconto)).replace('.', ',') : '',
    validade: (f.validade || '').slice(0, 10), observacao: f.observacao || '' });
  const [arquivo, setArquivo] = useState(null);
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  const [salvando, setSalvando] = useState(false);
  const mudarCond = (k, v) => setCond((c) => ({ ...c, [k]: v }));
  // cotação no PDF do fornecedor: linhas lidas e o vínculo de cada item nosso (ordem → índice da linha)
  const [pdf, setPdf] = useState(null);
  const [vinc, setVinc] = useState({});
  const precoTxt = (v) => String(Number(v)).replace('.', ',');
  // embalagem (pedimos em litro/kg, o fornecedor cota o balde de 20 L): o preço vira por unidade nossa (÷ o conteúdo)
  // emb: a conta mostrada na faixa abaixo do item (embalagem e/ou desconto do item); null quando não há nada a explicar
  const comEmbalagem = (l, emb) => {
    const fator = emb?.fator || 1;
    const descUn = Number(l.desconto) > 0 && Number(l.quantidade) > 0 ? Number(l.desconto) / Number(l.quantidade) : 0;
    const info = fator !== 1 || descUn > 0 ? { fator, txt: emb?.txt || null, bruto: Number(l.preco_unitario), descUn } : null;
    // preço já com o desconto do item (líquido), na unidade da solicitação
    return { preco: precoTxt(Math.round(((l.preco_unitario - descUn) / fator) * 1e4) / 1e4),
      cheio: descUn > 0 ? precoTxt(Math.round((l.preco_unitario / fator) * 1e4) / 1e4) : '', emb: info };
  };
  // desconto dos itens do PDF (coluna de desconto): acompanha a quantidade pedida (o fornecedor cotou 1 balde, pedimos 5)
  // + o desconto geral do orçamento; só preenche sozinho enquanto ninguém digitou outro valor
  const [descAuto, setDescAuto] = useState(null); // { nota } quando o campo foi preenchido pelo PDF
  const descontoDoPdf = (p, v) => {
    const c = p.condicoes || {};
    const geral = Math.max(0, (Number(c.valor_desconto) || 0) - p.itens.reduce((t, l) => t + (Number(l.desconto) || 0), 0));
    // o desconto dos itens já está no preço (líquido): aqui só o desconto geral do orçamento
    const total = Math.round(geral * 100) / 100;
    const temItens = p.itens.some((l) => Number(l.desconto) > 0);
    return { total, nota: temItens ? 'o desconto dos itens já está no preço unitário' : null };
  };
  const aplicarDesconto = (p, v) => {
    if (cond.valor_desconto && !descAuto) return; // digitado: vale o digitado
    const r = descontoDoPdf(p, v);
    setDescAuto({ nota: r.nota });
    setCond((a) => ({ ...a, valor_desconto: r.total > 0 ? precoTxt(r.total) : '' }));
  };
  const marcaDe = (l, emb) => [l.codigo, emb && `emb. ${emb.txt}`].filter(Boolean).join(' · ');
  // sugestão de frete pelo histórico (notas de compra e pedidos com frete): % do valor dos itens
  const [sugFrete, setSugFrete] = useState(null);
  const numTxt = (v) => Number(String(v || '').replace(/\./g, '').replace(',', '.')) || 0;
  const totalItens = () => d.itens.reduce((t, i) => t + (precos[i.ordem].situacao === 'nao_tem' ? 0 : numTxt(precos[i.ordem].preco) * Number(i.quantidade)), 0);
  const sugerirFrete = async () => {
    setSugFrete({ carregando: true });
    try { setSugFrete(await sup(`/cotacoes/${d.cotacao.id}/fornecedores/${f.id}/sugestao-frete?valor=${totalItens().toFixed(2)}`)); } catch (e) { setSugFrete({ erro: e.message }); }
  };
  const aplicarPdf = (r) => {
    const p = r.pdf;
    setPdf(p);
    const v = Object.fromEntries(Object.entries(p.vinculos || {}).map(([ordem, x]) => [ordem, x.linha]));
    setVinc(v);
    setPrecos((atual) => Object.fromEntries(d.itens.map((i) => {
      const l = v[i.ordem] != null ? p.itens[v[i.ordem]] : null;
      const emb = l ? p.fatores?.[i.ordem]?.[v[i.ordem]] : null;
      return [i.ordem, l ? { ...atual[i.ordem], ...comEmbalagem(l, emb), marca: atual[i.ordem].marca || marcaDe(l, emb), situacao: atual[i.ordem].situacao === 'nao_tem' ? '' : atual[i.ordem].situacao } : atual[i.ordem]];
    })));
    const c = p.condicoes || {};
    setCond((a) => ({ ...a, moeda: c.moeda || a.moeda, condicao_pagamento: a.condicao_pagamento || c.condicao_pagamento || '', validade: a.validade || c.validade || '',
      frete: c.frete || a.frete, prazo_entrega_dias: a.prazo_entrega_dias !== '' ? a.prazo_entrega_dias : (c.prazo_entrega_dias ?? ''),
      // valor do frete e desconto do orçamento lidos pelos rótulos do PDF (o que já foi digitado vale mais)
      valor_frete: a.valor_frete || (c.valor_frete != null ? precoTxt(c.valor_frete) : ''), valor_desconto: a.valor_desconto }));
    aplicarDesconto(p, v);
    if (p.aviso) { setOk(''); setErro(p.aviso); return; }
    const n = Object.keys(v).length; const conferir = Object.values(p.vinculos || {}).filter((x) => x.como === 'sugestao').length;
    setOk(`${p.pela_ia ? 'Lido pela IA (confira preços e quantidades com o arquivo)' : 'PDF lido'}: ${p.itens.length} linha(s) com preço · ${n} de ${d.itens.length} itens ligados${conferir ? ` (${conferir} para conferir, em amarelo)` : ''}. Confira o vínculo de cada item e salve.`);
  };
  const vincular = (ordem, k) => {
    const nv = { ...vinc }; if (k === '') delete nv[ordem]; else nv[ordem] = Number(k);
    setVinc(nv);
    aplicarDesconto(pdf, nv);
    setPdf((p) => ({ ...p, vinculos: { ...p.vinculos, [ordem]: k === '' ? undefined : { linha: Number(k), como: 'manual' } } }));
    const l = k === '' ? null : pdf.itens[Number(k)];
    const emb = l ? pdf.fatores?.[ordem]?.[Number(k)] : null;
    setPrecos((a) => ({ ...a, [ordem]: l ? { ...a[ordem], ...comEmbalagem(l, emb), marca: marcaDe(l, emb) || a[ordem].marca, situacao: a[ordem].situacao === 'nao_tem' ? '' : a[ordem].situacao } : { ...a[ordem], preco: '', cheio: '', marca: '', emb: null } }));
  };

  const enviarPlanilha = async (e) => {
    const arq = e.target.files[0]; e.target.value = '';
    if (!arq) return;
    setErro(''); setOk('');
    try {
      const a = await lerArquivo(arq);
      if (/\.xlsx$/i.test(arq.name)) {
        setSalvando(true);
        preencher(await postar(`/cotacoes/${d.cotacao.id}/fornecedores/${f.id}/resposta`, { arquivo: a }));
      } else if (/\.(pdf|png|jpe?g|webp)$/i.test(arq.name)) {
        // o PDF (ou a imagem, lida pela IA) já fica anexado e é lido na hora; os preços só entram no mapa ao salvar
        setSalvando(true);
        const r = await postar(`/cotacoes/${d.cotacao.id}/fornecedores/${f.id}/resposta`, { arquivo: a });
        if (r.pdf) aplicarPdf(r); else setOk(`${arq.name} anexado. Digite os preços abaixo.`); // imagem sem a leitura pela IA configurada
        aoSalvar(false);
      } else {
        setArquivo(a);
        setOk(`${arq.name} será anexado ao salvar. Digite os preços abaixo.`);
      }
    } catch (x) { setErro(x.message); } finally { setSalvando(false); }
  };
  /** Mostra nos campos o que a planilha trouxe (já gravado no mapa). */
  const preencher = (r) => {
    const por = Object.fromEntries((r.precos || []).map((p) => [p.ordem, p]));
    setPrecos(Object.fromEntries(d.itens.map((i) => [i.ordem, por[i.ordem] ? { preco: por[i.ordem].preco_unitario != null ? String(por[i.ordem].preco_unitario).replace('.', ',') : '', cheio: '', marca: por[i.ordem].marca || '', situacao: por[i.ordem].situacao || '' } : { preco: '', cheio: '', marca: '', situacao: '' }])));
    const c = r.condicoes || {};
    setCond({ moeda: c.moeda || 'R$', prazo_entrega_dias: c.prazo_entrega_dias ?? '', condicao_pagamento: c.condicao_pagamento || '', frete: c.frete || 'CIF',
      valor_frete: c.valor_frete != null ? String(c.valor_frete).replace('.', ',') : '', valor_desconto: c.valor_desconto != null ? String(c.valor_desconto).replace('.', ',') : '',
      validade: c.validade || '', observacao: c.observacao || '' });
    const nt = (r.precos || []).filter((p) => p.situacao === 'nao_tem').length;
    setOk(`Planilha lida: ${r.lidos} de ${r.itens} itens com preço${nt ? ` · ${nt} que o fornecedor não tem` : ''}, já no mapa de cotações. Confira abaixo.`);
    aoSalvar(false);
  };
  const removerAnexo = async (x) => {
    if (!window.confirm(`Remover o arquivo "${x.nome}" desta resposta? Os preços já salvos não mudam.`)) return;
    setErro(''); setOk('');
    try { await sup(`/cotacoes/${d.cotacao.id}/fornecedores/${f.id}/anexos/${x.id}`, { method: 'DELETE', body: '{}' }); aoSalvar(false); setOk(`${x.nome} removido.`); } catch (e) { setErro(e.message); }
  };
  const lerDeNovo = async (anexoId) => {
    setErro(''); setOk(''); setSalvando(true);
    try {
      const r = await postar(`/cotacoes/${d.cotacao.id}/fornecedores/${f.id}/resposta`, { anexo_id: anexoId });
      if (r.pdf) aplicarPdf(r); else if (r.precos) preencher(r); else setOk('Este arquivo não é lido automaticamente. Digite os preços abaixo.');
    } catch (x) { setErro(x.message); } finally { setSalvando(false); }
  };
  const planilhas = d.cotacao.anexos.filter((x) => x.entidade_id === f.id && /\.xlsx$/i.test(x.nome));
  const pdfs = d.cotacao.anexos.filter((x) => x.entidade_id === f.id && !/\.xlsx$/i.test(x.nome));
  const salvar = async () => {
    setErro(''); setSalvando(true);
    try {
      const algum = d.itens.some((i) => precos[i.ordem].situacao === 'nao_tem' || String(precos[i.ordem].preco).trim());
      if (!algum && arquivo && !window.confirm('Nenhum preço digitado: o arquivo fica anexado, mas o fornecedor continua sem resposta no mapa até os preços serem digitados. Anexar assim mesmo?')) { setSalvando(false); return; }
      await postar(`/cotacoes/${d.cotacao.id}/fornecedores/${f.id}/resposta`, {
        arquivo: arquivo || undefined, condicoes: cond,
        precos: d.itens.map((i) => ({ ordem: i.ordem, preco_unitario: precos[i.ordem].situacao === 'nao_tem' ? '' : precos[i.ordem].preco, preco_cheio: precos[i.ordem].situacao === 'nao_tem' ? '' : precos[i.ordem].cheio || '', marca: precos[i.ordem].marca, situacao: precos[i.ordem].situacao || '' }))
          .filter((p) => p.situacao === 'nao_tem' || String(p.preco_unitario).trim()),
        vinculos: pdf ? Object.entries(vinc).map(([ordem, k]) => ({ ordem: Number(ordem), codigo_fornecedor: pdf.itens[k]?.codigo || '', descricao_fornecedor: pdf.itens[k]?.descricao || '' })) : undefined,
      });
      aoSalvar(true);
    } catch (x) { setErro(x.message); } finally { setSalvando(false); }
  };
  return (
    <Janela titulo={`${somenteLer ? 'Proposta lançada' : 'Resposta'} de ${f.nome}`} subtitulo={somenteLer ? `Somente leitura: ${d.cotacao.status === 'fechada' ? 'os pedidos já foram gerados' : 'só o comprador da solicitação edita'}.${f.respondido_em ? ` Lançada em ${fmtData(f.respondido_em)}.` : ''}` : 'Planilha do portal (.xlsx): os preços e as condições entram sozinhos. PDF do fornecedor: os preços são lidos e cada item é ligado ao nosso (confira os vínculos; ficam salvos para a próxima cotação dele). Outro arquivo: fica anexado e os preços são digitados aqui.'} largura={1200} aoFechar={aoFechar}>
      {erro && <div style={s.erro}>{erro}</div>}
      {ok && <div style={{ ...s.erro, background: COR.verdeClaro, color: COR.verdeForte }}>{ok}</div>}
      {!somenteLer && (
        <label style={{ ...s.botao, display: 'inline-block', cursor: 'pointer', marginBottom: 14 }}>{salvando ? 'Lendo…' : 'Enviar arquivo da cotação (planilha ou PDF)'}
          <input type="file" hidden accept=".xlsx,.pdf,.png,.jpg,.jpeg,.doc,.docx,.xls" onChange={enviarPlanilha} />
        </label>
      )}
      {pdfs.length > 0 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '-4px 0 14px' }}>
          <span style={s.aviso}>Arquivo do fornecedor:</span>
          {pdfs.map((x) => (
            <React.Fragment key={x.id}>
              <ChipAnexo x={x} podeRemover={!somenteLer && !salvando} aoRemover={() => removerAnexo(x)} />
              {(/\.pdf$/i.test(x.nome) || (d.ia_leitura && /\.(png|jpe?g|webp)$/i.test(x.nome))) && !somenteLer && <button type="button" style={botaoPeqVerde} disabled={salvando} onClick={() => lerDeNovo(x.id)}>{salvando ? 'Lendo…' : /\.pdf$/i.test(x.nome) ? 'Ler os preços do PDF' : 'Ler os preços da imagem (IA)'}</button>}
            </React.Fragment>
          ))}
        </div>
      )}
      {planilhas.length > 0 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '-4px 0 14px' }}>
          <span style={s.aviso}>Planilhas já anexadas:</span>
          {somenteLer ? planilhas.map((x) => <a key={x.id} href={urlSup(`/anexos/${x.id}`)} style={{ ...botaoPeq, textDecoration: 'none' }}>📎 {x.nome}</a>)
            : planilhas.map((x) => <button key={x.id} type="button" style={botaoPeq} disabled={salvando} onClick={() => lerDeNovo(x.id)}>Ler de novo: {x.nome}</button>)}
        </div>
      )}
      <fieldset disabled={somenteLer} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <div style={{ overflowX: 'auto' }}>
      <table style={s.tabela}>
        <thead><tr><th style={{ ...s.th, width: 28 }}>#</th><th style={s.th}>Item</th>{pdf?.itens?.length > 0 && <th style={s.th}>Item do fornecedor ({pdf.pela_ia ? 'arquivo' : 'PDF'})</th>}<th style={{ ...s.th, textAlign: 'right', whiteSpace: 'nowrap' }}>Qtd.</th><th style={{ ...s.th, textAlign: 'right', whiteSpace: 'nowrap' }}>Preço cheio</th><th style={{ ...s.th, textAlign: 'right' }}>Desc.</th><th style={{ ...s.th, textAlign: 'right', whiteSpace: 'nowrap' }}>Líquido ({cond.moeda})</th><th style={{ ...s.th, textAlign: 'right' }}>Total</th></tr></thead>
        <tbody>
          {d.itens.map((i) => {
            const naoTem = precos[i.ordem].situacao === 'nao_tem';
            const pu = naoTem ? 0 : Number(String(precos[i.ordem].preco).replace(/\./g, '').replace(',', '.')) || 0;
            const mudar = (k, v) => setPrecos((p) => ({ ...p, [i.ordem]: { ...p[i.ordem], [k]: v } }));
            const emb = !naoTem ? precos[i.ordem].emb : null;
            const colunas = 7 + (pdf?.itens?.length > 0 ? 1 : 0);
            const cheioN = naoTem ? 0 : numTxt(precos[i.ordem].cheio);
            const descU = cheioN > pu && pu > 0 ? cheioN - pu : 0;
            const tdL = { ...tdM, ...(emb ? { borderBottom: 0, paddingBottom: 6 } : {}) }; // com a faixa da conta embaixo, a linha não fecha
            const fundo = pdf?.itens?.length && (vinc[i.ordem] == null || pdf.vinculos?.[i.ordem]?.como === 'sugestao') ? '#fffaf0' : undefined;
            return (
              <React.Fragment key={i.ordem}>
              <tr style={{ background: fundo }}>
                <td style={tdL}>{i.ordem}</td>
                <td style={{ ...tdL, minWidth: 200 }}>{i.descricao}<ObsItem t={i.observacao} />
                  {/* situação e marca/obs. ficam sob o item: a tabela cabe na janela sem rolar para o lado */}
                  <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                    <select title="Situação" style={{ ...entrada, width: 96, flex: 'none', fontSize: 13, padding: '6px 8px' }} value={precos[i.ordem].situacao} onChange={(e) => mudar('situacao', e.target.value)}>
                      <option value="">Cotado</option><option value="nao_tem">Não tem</option><option value="similar">Similar</option>
                    </select>
                    <input title="Marca / observação do fornecedor" style={{ ...entrada, flex: 1, minWidth: 0, fontSize: 13, padding: '6px 8px' }} value={precos[i.ordem].marca}
                      placeholder={precos[i.ordem].situacao === 'similar' ? 'qual item similar' : 'marca / obs.'} onChange={(e) => mudar('marca', e.target.value)} />
                  </div>
                </td>
                {pdf?.itens?.length > 0 && (
                  <td style={{ ...tdL, minWidth: 180, maxWidth: 260 }}>
                    <select title={vinc[i.ordem] != null ? [pdf.itens[vinc[i.ordem]]?.codigo, pdf.itens[vinc[i.ordem]]?.descricao].filter(Boolean).join(' · ') : ''} style={{ ...entrada, width: '100%', maxWidth: 260, minWidth: 0, fontSize: 13 }} value={vinc[i.ordem] ?? ''} onChange={(e) => vincular(i.ordem, e.target.value)}>
                      <option value="">— sem vínculo (não cotado) —</option>
                      {pdf.itens.map((l, k) => {
                        const outro = Object.entries(vinc).find(([o, j]) => j === k && Number(o) !== i.ordem);
                        return <option key={k} value={k}>{[l.codigo, l.descricao].filter(Boolean).join(' · ')} — {fmtNum(l.quantidade, Number.isInteger(Number(l.quantidade)) ? 0 : 2)} {l.unidade || ''} × {fmtMoeda(l.preco_unitario, cond.moeda)}{outro ? ` (no item ${outro[0]})` : ''}</option>;
                      })}
                    </select>
                    {vinc[i.ordem] != null && pdf.itens[vinc[i.ordem]] && (() => { const l = pdf.itens[vinc[i.ordem]]; return (
                      <div style={{ fontSize: 12, color: COR.suave, marginTop: 4, lineHeight: 1.35 }}>{l.descricao} · {fmtNum(l.quantidade, Number.isInteger(Number(l.quantidade)) ? 0 : 2)} {l.unidade || ''} × {fmtMoeda(l.preco_unitario, cond.moeda)}</div>
                    ); })()}
                    <EtiquetaVinculo v={pdf.vinculos?.[i.ordem]} ligado={vinc[i.ordem] != null} />
                  </td>
                )}
                <td style={{ ...tdL, ...s.num, whiteSpace: 'nowrap' }}>{fmtNum(i.quantidade, 2)} {i.unidade}</td>
                <td style={tdL}><input style={{ ...entrada, width: 88, textAlign: 'right', marginLeft: 'auto', display: 'block', opacity: naoTem ? 0.4 : 1 }} disabled={naoTem} inputMode="decimal" placeholder="opcional"
                  title="Preço de tabela, antes do desconto do item (opcional). O que compara é o líquido." value={naoTem ? '' : precos[i.ordem].cheio} onChange={(e) => mudar('cheio', e.target.value)} /></td>
                <td style={{ ...tdL, ...s.num, whiteSpace: 'nowrap', fontSize: 12.5 }}>{descU > 0 ? <span style={{ color: COR.verdeForte, fontWeight: 700 }}>−{fmtNum((descU / cheioN) * 100, 1)}%<div style={{ fontWeight: 400, color: COR.suave }}>−{fmtMoeda(descU, cond.moeda)}</div></span> : <span style={{ color: COR.suave }}>–</span>}</td>
                <td style={tdL}><input style={{ ...entrada, width: 92, textAlign: 'right', marginLeft: 'auto', display: 'block', opacity: naoTem ? 0.4 : 1 }} disabled={naoTem} inputMode="decimal" value={naoTem ? '' : precos[i.ordem].preco} onChange={(e) => setPrecos((p) => ({ ...p, [i.ordem]: { ...p[i.ordem], preco: e.target.value, emb: null } }))} /></td>
                <td style={{ ...tdL, ...s.num, whiteSpace: 'nowrap' }}>{naoTem ? 'não tem' : pu ? fmtMoeda(pu * Number(i.quantidade), cond.moeda) : '–'}</td>
              </tr>
              {emb && <tr style={{ background: fundo }}><td style={{ ...tdM, paddingTop: 0 }} /><td colSpan={colunas - 1} style={{ ...tdM, paddingTop: 0 }}><ContaItem e={emb} i={i} moeda={cond.moeda} /></td></tr>}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
      </div>
      {pdf?.itens?.length > 0 && (() => {
        const usadas = new Set(Object.values(vinc));
        const sobra = pdf.itens.filter((_, k) => !usadas.has(k));
        return sobra.length > 0 && (
          <details style={{ marginTop: 10, fontSize: 13, color: COR.suave }}>
            <summary style={{ cursor: 'pointer' }}>{sobra.length} linha(s) do PDF sem vínculo (itens que não estão nesta solicitação)</summary>
            <div style={{ marginTop: 6 }}>{sobra.map((l, k) => <div key={k}>{[l.codigo, l.descricao].filter(Boolean).join(' · ')} — {fmtNum(l.quantidade, Number.isInteger(Number(l.quantidade)) ? 0 : 2)} {l.unidade || ''} × {fmtMoeda(l.preco_unitario, cond.moeda)}</div>)}</div>
          </details>
        );
      })()}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginTop: 16 }}>
        <label style={rotulo}>Moeda<select style={{ ...entrada }} value={cond.moeda} onChange={(e) => mudarCond('moeda', e.target.value)}><option>R$</option><option>US$</option></select></label>
        <label style={rotulo}>Prazo de entrega (dias)<input style={entrada} inputMode="numeric" value={cond.prazo_entrega_dias} onChange={(e) => mudarCond('prazo_entrega_dias', e.target.value)} /></label>
        <label style={rotulo}>Condição de pagamento<input style={entrada} value={cond.condicao_pagamento} onChange={(e) => mudarCond('condicao_pagamento', e.target.value)} /></label>
        <label style={rotulo}>Frete<select style={entrada} value={cond.frete} onChange={(e) => mudarCond('frete', e.target.value)}><option>CIF</option><option>FOB</option></select></label>
        <label style={rotulo}>Valor do frete<input style={entrada} inputMode="decimal" value={cond.valor_frete} onChange={(e) => mudarCond('valor_frete', e.target.value)} /></label>
        <label style={rotulo}>Desconto (valor)<input style={entrada} inputMode="decimal" placeholder="0,00" value={cond.valor_desconto} onChange={(e) => { setDescAuto(null); mudarCond('valor_desconto', e.target.value); }} />
          {descAuto?.nota && <span style={{ fontSize: 11.5, fontWeight: 400, textTransform: 'none', letterSpacing: 0, color: '#2853a8' }}>{descAuto.nota}</span>}</label>
        <label style={rotulo}>Validade<input type="date" style={entrada} value={cond.validade} onChange={(e) => mudarCond('validade', e.target.value)} /></label>
      </div>
      {!somenteLer && cond.moeda === 'R$' && <SugestaoFrete sug={sugFrete} aoPedir={sugerirFrete} aoUsar={(v) => mudarCond('valor_frete', precoTxt(v))} />}
      <label style={{ ...rotulo, marginTop: 12 }}>Observações<input style={entrada} value={cond.observacao} onChange={(e) => mudarCond('observacao', e.target.value)} /></label>
      </fieldset>
      {(() => {
        // resumo da proposta: itens + frete − desconto (o mesmo total do mapa e do pedido)
        const num = (v) => Number(String(v || '').replace(/\./g, '').replace(',', '.')) || 0;
        const itensT = d.itens.reduce((t, i) => t + (precos[i.ordem].situacao === 'nao_tem' ? 0 : num(precos[i.ordem].preco) * Number(i.quantidade)), 0);
        // desconto dos itens (preço cheio − líquido): aparece, mas já está no total dos itens
        const descItens = d.itens.reduce((t, i) => { if (precos[i.ordem].situacao === 'nao_tem') return t; const c = num(precos[i.ordem].cheio); const l = num(precos[i.ordem].preco); return t + (c > l && l > 0 ? (c - l) * Number(i.quantidade) : 0); }, 0);
        const fr = num(cond.valor_frete); const ds = num(cond.valor_desconto);
        if (!itensT && !fr && !ds) return null;
        const m = (v) => fmtMoeda(v, cond.moeda);
        return (
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 18, flexWrap: 'wrap', marginTop: 14, fontSize: 14, color: COR.suave }}>
            {descItens > 0 && <span>Itens cheio <b style={{ color: COR.texto }}>{m(itensT + descItens)}</b> − desconto nos itens <b style={{ color: COR.verdeForte }}>{m(descItens)}</b> =</span>}
            <span>Itens{descItens > 0 ? ' líquido' : ''} <b style={{ color: COR.texto }}>{m(itensT)}</b></span>
            {fr > 0 && <span>+ frete <b style={{ color: COR.texto }}>{m(fr)}</b></span>}
            {ds > 0 && <span>− desconto <b style={{ color: COR.verdeForte }}>{m(ds)}</b></span>}
            <span>Total da proposta <b style={{ color: COR.texto, fontSize: 16 }}>{m(itensT + fr - ds)}</b></span>
          </div>
        );
      })()}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
        <button type="button" style={s.botaoSec} onClick={aoFechar}>Fechar</button>
        {!somenteLer && <button type="button" style={s.botao} disabled={salvando} onClick={salvar}>Salvar preços</button>}
      </div>
    </Janela>
  );
}

/** Sugestão de frete pelo histórico de fretes pagos (mesmo fornecedor, cidade ou UF; compras de valor parecido). */
function SugestaoFrete({ sug, aoPedir, aoUsar }) {
  const pct = (v) => `${fmtNum(v, 2)}%`;
  const caixa = { marginTop: 10, padding: '10px 12px', borderRadius: 10, background: COR.trilha, fontSize: 13, color: COR.suave };
  if (!sug) return <div style={{ marginTop: 10 }}><button type="button" style={botaoPeq} onClick={aoPedir}>🚚 Sugerir frete pelo histórico</button></div>;
  if (sug.carregando) return <div style={caixa}>Buscando os fretes pagos…</div>;
  if (sug.erro) return <div style={caixa}>{sug.erro} <button type="button" style={botaoPeq} onClick={aoPedir}>Tentar de novo</button></div>;
  const g = sug.sugestao;
  if (!g) {
    return <div style={caixa}>{sug.sem_documento ? 'Este fornecedor está sem CNPJ na cotação: não dá para cruzar com o histórico de fretes.'
      : `Sem histórico de frete pago para este fornecedor${sug.cidade ? `, para ${sug.cidade}/${sug.uf} ou ${sug.uf}` : ''}.`}</div>;
  }
  return (
    <div style={caixa}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span>
          Frete sugerido {g.valor_sugerido != null ? <b style={{ color: COR.texto }}>{R(g.valor_sugerido)}</b> : null} — <b style={{ color: COR.texto }}>{pct(g.pct)}</b> do valor dos itens
          {' '}(mediana de {g.descricao}{g.n > 1 ? `; de ${pct(g.faixa.min)} a ${pct(g.faixa.max)}` : ''})
        </span>
        {g.valor_sugerido != null && <button type="button" style={botaoPeq} onClick={() => aoUsar(g.valor_sugerido)}>Usar</button>}
        <button type="button" style={botaoPeq} onClick={aoPedir} title="Calcular de novo com os preços digitados">↻</button>
      </div>
      {g.valor_sugerido == null && <div style={{ marginTop: 4 }}>Digite os preços dos itens para calcular o valor.</div>}
      <details style={{ marginTop: 6 }}>
        <summary style={{ cursor: 'pointer' }}>Fretes usados</summary>
        <div style={{ marginTop: 4 }}>{g.exemplos.map((e, k) => (
          <div key={k}>{fmtData(e.data)} · {e.origem === 'nota' ? `NF ${e.numero}` : `PC-${String(e.numero).padStart(5, '0')}`} · {e.fornecedor}{e.cidade ? ` (${e.cidade}/${e.uf})` : ''} · itens {R(e.valor_produtos)} · frete {R(e.valor_frete)} ({pct(e.pct)})</div>
        ))}</div>
      </details>
    </div>
  );
}

/** Itens sem fornecedor ao gerar os pedidos: cada um vai para recotação (solicitação nova, já aprovada) ou é retirado com motivo. */
function ItensSemFornecedor({ itens, ocupado, aoFechar, aoConfirmar }) {
  const [dec, setDec] = useState(() => Object.fromEntries(itens.map((i) => [i.ordem, { destino: 'recotar', motivo: '' }])));
  const mudar = (ordem, k, v) => setDec((x) => ({ ...x, [ordem]: { ...x[ordem], [k]: v } }));
  const falta = itens.some((i) => dec[i.ordem].destino === 'retirar' && !dec[i.ordem].motivo.trim());
  const nRec = itens.filter((i) => dec[i.ordem].destino === 'recotar').length;
  return (
    <Janela titulo={`${itens.length} item(ns) sem fornecedor`} subtitulo="Nenhum item some da solicitação: escolha recotar (vai para uma solicitação nova, já aprovada, em Aguardando cotação) ou retirar, com o motivo." largura={760} aoFechar={aoFechar}>
      <table style={s.tabela}>
        <thead><tr><th style={s.th}>Item</th><th style={{ ...s.th, textAlign: 'right' }}>Qtd.</th><th style={s.th}>Destino</th><th style={s.th}>Motivo</th></tr></thead>
        <tbody>
          {itens.map((i) => (
            <tr key={i.ordem}>
              <td style={tdM}><b>{i.ordem}.</b> {i.descricao}</td>
              <td style={{ ...tdM, ...s.num, whiteSpace: 'nowrap' }}>{fmtNum(i.quantidade, 2)} {i.unidade}</td>
              <td style={{ ...tdM, whiteSpace: 'nowrap' }}>
                {[['recotar', 'Recotar'], ['retirar', 'Retirar']].map(([v, n]) => (
                  <label key={v} style={{ marginRight: 12, cursor: 'pointer' }}>
                    <input type="radio" name={`dest-${i.ordem}`} checked={dec[i.ordem].destino === v} onChange={() => mudar(i.ordem, 'destino', v)} /> {n}
                  </label>
                ))}
              </td>
              <td style={tdM}><input style={{ ...entrada, width: '100%' }} value={dec[i.ordem].motivo}
                placeholder={dec[i.ordem].destino === 'retirar' ? 'obrigatório' : 'opcional'} onChange={(e) => mudar(i.ordem, 'motivo', e.target.value)} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16, alignItems: 'center' }}>
        {falta && <span style={s.aviso}>Informe o motivo dos itens retirados.</span>}
        <button type="button" style={s.botaoSec} onClick={aoFechar}>Voltar ao mapa</button>
        <button type="button" style={s.botao} disabled={ocupado || falta}
          onClick={() => aoConfirmar(itens.map((i) => ({ ordem: i.ordem, destino: dec[i.ordem].destino, motivo: dec[i.ordem].motivo.trim() })))}>
          {ocupado ? 'Gerando…' : `Gerar pedidos${nRec ? ` e recotar ${nRec}` : ''}`}
        </button>
      </div>
    </Janela>
  );
}

const DESC_CHIP = { fontWeight: 800, background: '#e3f4dc', border: '1px solid #3c8f25', borderRadius: 4, padding: '0 5px', color: '#1f5e12' };
const FRETE_CHIP = { fontWeight: 800, background: '#fff1c9', border: '1px solid #c98a00', borderRadius: 4, padding: '0 5px', color: '#1d2a22' };

/** Mapa de cotações: itens × fornecedores, menor preço destacado, escolha por item e a sugestão. */
function Mapa({ d, podeMexer, aoMudar, setErro }) {
  const { mapa } = d.cotacao;
  const fs = mapa.fornecedores;
  const inicial = useMemo(() => {
    const e = {};
    for (const l of mapa.linhas) { const o = l.ofertas.find((x) => x.escolhido); if (o) e[l.item.ordem] = o.fornecedor_id; }
    // nada escolhido ainda: começa pela sugestão (menor preço por item)
    return Object.keys(e).length ? e : { ...mapa.sugestao.por_item };
  }, [mapa]);
  const [esc, setEsc] = useState(inicial);
  useEffect(() => setEsc(inicial), [inicial]);
  const [ocupado, setOcupado] = useState(false);
  const [pendentes, setPendentes] = useState(null);
  const fechada = d.cotacao.status === 'fechada';
  const nomeF = (id) => fs.find((f) => f.id === id)?.nome || '';
  const totalEsc = mapa.linhas.reduce((t, l) => t + (l.ofertas.find((o) => o.fornecedor_id === esc[l.item.ordem])?.total_brl || 0), 0);
  const fatorF = (f) => (f.moeda === 'US$' ? Number(d.cotacao.dolar) || 0 : 1);
  const freteEsc = [...new Set(Object.values(esc))].reduce((t, id) => { const f = fs.find((x) => x.id === id); return t + (f ? (Number(f.valor_frete) || 0) * fatorF(f) : 0); }, 0);
  const descEsc = [...new Set(Object.values(esc))].reduce((t, id) => { const f = fs.find((x) => x.id === id); return t + (f ? (Number(f.valor_desconto) || 0) * fatorF(f) : 0); }, 0)
    + mapa.linhas.reduce((t, l) => t + (l.ofertas.find((o) => o.fornecedor_id === esc[l.item.ordem])?.desconto_brl || 0), 0); // geral + o dos itens escolhidos
  const temFrete = fs.some((f) => Number(f.valor_frete) > 0 || f.frete);
  const fretesEsc = [...new Set(Object.values(esc))].reduce((t, id) => { const f = fs.find((x) => x.id === id); return t + (f ? ((Number(f.valor_frete) || 0) - (Number(f.valor_desconto) || 0)) * (f.moeda === 'US$' ? Number(d.cotacao.dolar) || 0 : 1) : 0); }, 0); // frete − desconto

  if (!fs.length) return <div style={s.aviso}>O mapa aparece quando o primeiro fornecedor responder.</div>;

  // Mapa em PDF: quem pode mexer salva as escolhas antes, para o PDF sair como está na tela.
  // A janela abre já no clique (senão o navegador bloqueia como pop-up) e recebe o endereço depois de salvar.
  const abrirPdf = async () => {
    const url = urlSup(`/cotacoes/${d.cotacao.id}/mapa`);
    if (!podeMexer || fechada) { window.open(url, '_blank', 'noopener'); return; }
    const janela = window.open('', '_blank');
    setErro(''); setOcupado(true);
    try {
      await postar(`/cotacoes/${d.cotacao.id}/escolhas`, { escolhas: Object.entries(esc).map(([ordem, fornecedor_id]) => ({ ordem: Number(ordem), fornecedor_id })) });
      if (janela) janela.location.href = url; else window.open(url, '_blank');
    } catch (x) { if (janela) janela.close(); setErro(x.message); } finally { setOcupado(false); }
  };
  const usarSugestao = () => setEsc({ ...mapa.sugestao.por_item });
  // item que a direção não autoriza (caro demais...): sai do mapa e dos pedidos, com o motivo
  const naoAutorizar = async (l) => {
    const motivo = window.prompt(`Item ${l.item.ordem} · ${l.item.descricao}\n\nNão autorizado: ele sai do mapa e não entra em nenhum pedido. Motivo (obrigatório):`, '');
    if (motivo === null) return;
    if (!motivo.trim()) { setErro('Informe o motivo da não autorização.'); return; }
    setErro(''); setOcupado(true);
    try {
      // guarda as escolhas dos outros itens antes de recarregar o mapa
      await postar(`/cotacoes/${d.cotacao.id}/escolhas`, { escolhas: Object.entries(esc).filter(([o]) => Number(o) !== l.item.ordem).map(([ordem, fornecedor_id]) => ({ ordem: Number(ordem), fornecedor_id })) });
      await postar(`/cotacoes/${d.cotacao.id}/itens/${l.item.ordem}/autorizacao`, { autorizado: false, motivo: motivo.trim() });
      aoMudar();
    } catch (x) { setErro(x.message); } finally { setOcupado(false); }
  };
  const autorizar = async (x) => {
    setErro(''); setOcupado(true);
    try {
      await postar(`/cotacoes/${d.cotacao.id}/escolhas`, { escolhas: Object.entries(esc).map(([ordem, fornecedor_id]) => ({ ordem: Number(ordem), fornecedor_id })) });
      await postar(`/cotacoes/${d.cotacao.id}/itens/${x.ordem}/autorizacao`, { autorizado: true });
      aoMudar();
    } catch (e) { setErro(e.message); } finally { setOcupado(false); }
  };
  const usarUnico = () => { const id = mapa.sugestao.unico?.fornecedor_id; if (id) setEsc(Object.fromEntries(mapa.linhas.map((l) => [l.item.ordem, id]))); };
  /** Gera os pedidos; `decisoes` diz o destino de cada item sem fornecedor (recotar ou retirar com motivo). */
  const gerar = async (decisoes) => {
    setErro(''); setOcupado(true);
    try {
      const r = await postar(`/cotacoes/${d.cotacao.id}/gerar-pedidos`, { pendentes: decisoes || [] });
      setPendentes(null);
      if (r.recotacao || r.retirados) {
        window.alert([`${r.pedidos} pedido(s) gerado(s) e enviado(s) para aprovação.`,
          r.recotacao && `Itens para recotar: nova solicitação ${r.recotacao.numero}, já aprovada, em "Aguardando cotação".`,
          r.retirados && `${r.retirados} item(ns) retirado(s) da solicitação.`].filter(Boolean).join('\n'));
      }
      aoMudar();
    } catch (x) {
      if (x.status === 409 && x.dados?.pendentes) setPendentes(x.dados.pendentes); else setErro(x.message);
    } finally { setOcupado(false); }
  };
  const salvar = async (gerarPedidos) => {
    setErro(''); setOcupado(true);
    try {
      await postar(`/cotacoes/${d.cotacao.id}/escolhas`, { escolhas: Object.entries(esc).map(([ordem, fornecedor_id]) => ({ ordem: Number(ordem), fornecedor_id })) });
      if (gerarPedidos) {
        const faltam = mapa.linhas.filter((l) => !esc[l.item.ordem]);
        // item sem fornecedor nunca some: abre a janela para decidir recotar ou retirar cada um
        if (faltam.length) { setPendentes(faltam.map((l) => ({ ordem: l.item.ordem, descricao: l.item.descricao, quantidade: l.item.quantidade, unidade: l.item.unidade }))); return; }
        if (!window.confirm(`Gerar ${new Set(Object.values(esc)).size} pedido(s) de compra? Eles vão para aprovação.`)) { aoMudar(); return; }
        setOcupado(false);
        await gerar([]);
        return;
      }
      aoMudar();
    } catch (x) { setErro(x.message); } finally { setOcupado(false); }
  };

  const celula = { ...s.td, ...s.num, padding: '9px 10px' };
  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 12, marginBottom: 14 }}>
        <div style={{ background: COR.verdeClaro, borderRadius: 12, padding: '12px 16px' }}>
          <div style={{ ...s.cartaoRotulo, color: COR.verdeForte }}>Sugestão: menor preço por item</div>
          <div style={{ fontSize: 22, fontWeight: 800, marginTop: 6 }}>{R(mapa.sugestao.total_brl)}</div>
          <div style={s.aviso}>{mapa.sugestao.fornecedores} fornecedor(es){mapa.sem_cotacao.length ? ` · ${mapa.sem_cotacao.length} item(ns) sem cotação` : ''}</div>
        </div>
        {mapa.sugestao.unico && (
          <div style={{ background: COR.trilha, borderRadius: 12, padding: '12px 16px' }}>
            <div style={s.cartaoRotulo}>Melhor fornecedor único</div>
            <div style={{ fontSize: 22, fontWeight: 800, marginTop: 6 }}>{R(mapa.sugestao.unico.total_brl)}</div>
            <div style={s.aviso}>{nomeF(mapa.sugestao.unico.fornecedor_id)}{mapa.sugestao.economia_brl > 0 ? ` · ${R(mapa.sugestao.economia_brl)} a mais que a sugestão` : ''}</div>
          </div>
        )}
        <div style={{ border: `1.5px solid ${COR.verde}`, borderRadius: 12, padding: '12px 16px' }}>
          <div style={s.cartaoRotulo}>Escolhido</div>
          <div style={{ fontSize: 22, fontWeight: 800, marginTop: 6 }}>{R(totalEsc + fretesEsc)}</div>
          <div style={s.aviso}>{Object.keys(esc).length} de {mapa.linhas.length} itens · {new Set(Object.values(esc)).size} pedido(s)
            {freteEsc > 0 && <> · <span style={FRETE_CHIP}>frete {R(freteEsc)}</span></>}{descEsc > 0 && <> · <span style={DESC_CHIP}>desconto {R(descEsc)}</span></>}</div>
        </div>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ ...s.tabela, fontSize: 13.5 }}>
          <thead>
            <tr>
              <th rowSpan={2} style={{ ...s.th, verticalAlign: 'bottom' }}>Item</th><th rowSpan={2} style={{ ...s.th, textAlign: 'right', verticalAlign: 'bottom', width: 110 }}>Qtd.</th>
              {fs.map((f) => {
                const melhor = f.cobre_todos && mapa.sugestao.unico?.fornecedor_id === f.id;
                const chip = { display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, background: '#fff', border: `1px solid ${COR.borda}`, color: COR.suave };
                return (
                  <th key={f.id} colSpan={2} style={{ ...s.th, textTransform: 'none', letterSpacing: 0, whiteSpace: 'normal', minWidth: 240, verticalAlign: 'bottom', padding: '0 6px 6px', borderBottom: 'none' }}>
                    <div style={{ background: melhor ? COR.verdeClaro : COR.fundo, border: `1px solid ${melhor ? '#bfe3ab' : COR.borda}`, borderRadius: 12, padding: '10px 12px', textAlign: 'left' }}>
                      <div title={f.nome} style={{ fontSize: 13.5, fontWeight: 800, color: COR.texto, lineHeight: 1.25, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{f.nome}</div>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 6 }}>
                        <span style={chip}>{f.moeda}</span>
                        {f.prazo_entrega_dias != null && <span style={chip}>{f.prazo_entrega_dias} dias</span>}
                        {f.documento && fs.filter((x) => x.nome === f.nome).length > 1 && <span style={chip}>{f.documento}</span>}
                        {melhor && <span style={{ ...chip, background: COR.verde, borderColor: COR.verde, color: '#fff' }}>Menor total</span>}
                      </div>
                    </div>
                  </th>
                );
              })}
            </tr>
            <tr>
              {fs.map((f) => (
                <React.Fragment key={f.id}>
                  <th style={{ ...s.th, textAlign: 'right', borderLeft: `1px solid ${COR.linha}` }}>Unitário</th>
                  <th style={{ ...s.th, textAlign: 'right' }}>Total</th>
                </React.Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {mapa.linhas.map((l) => (
              <tr key={l.item.ordem}>
                <td style={s.td}>
                  <b>{l.item.ordem}.</b> {l.item.descricao}<ObsItem t={l.item.observacao} />
                  {podeMexer && !fechada && <div><button type="button" disabled={ocupado} onClick={() => naoAutorizar(l)} title="A direção não autorizou a compra deste item: ele sai do mapa e dos pedidos"
                    style={{ border: 'none', background: 'none', padding: 0, marginTop: 3, color: COR.vermelho, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>Não autorizar</button></div>}
                </td>
                <td style={{ ...s.td, ...s.num }}>{fmtNum(l.item.quantidade, 2)} {l.item.unidade}</td>
                {fs.map((f) => {
                  const o = l.ofertas.find((x) => x.fornecedor_id === f.id);
                  const marcado = esc[l.item.ordem] === f.id;
                  const sep = { borderLeft: `1px solid ${COR.linha}` };
                  if (!o) {
                    const nt = (l.nao_tem || []).includes(f.id);
                    return <td key={f.id} colSpan={2} style={{ ...celula, ...sep, color: COR.suave, textAlign: 'center', background: nt ? COR.trilha : 'transparent' }}
                      title={nt ? 'O fornecedor informou que não tem este item' : 'O fornecedor não deu preço para este item'}>{nt ? 'não tem' : 'sem preço'}</td>;
                  }
                  const clicar = () => podeMexer && !fechada && setEsc((e) => { const n = { ...e }; if (marcado) delete n[l.item.ordem]; else n[l.item.ordem] = f.id; return n; });
                  // o destaque (escolhido e menor preço) fica só no valor total; o unitário é informativo
                  const v = COR.verde;
                  const cursor = podeMexer && !fechada ? 'pointer' : 'default';
                  return (
                    <React.Fragment key={f.id}>
                      <td onClick={clicar} style={{ ...celula, ...sep, cursor }}>
                        <div style={{ fontWeight: 600, color: COR.texto }}>{fmtMoeda(o.preco, f.moeda)}</div>
                        {o.preco_cheio && <div style={{ fontSize: 11.5, whiteSpace: 'nowrap' }} title="Preço cheio e desconto do item; a comparação é pelo líquido">
                          <span style={{ color: COR.suave, textDecoration: 'line-through' }}>{fmtMoeda(o.preco_cheio, f.moeda)}</span> <span style={{ color: COR.verdeForte, fontWeight: 700 }}>−{fmtNum(o.desconto_pct, 1)}%</span></div>}
                        {(o.marca || o.similar) && <div style={{ fontSize: 12, color: COR.suave }}>
                          {o.similar && <span title="O fornecedor ofereceu um item similar" style={{ display: 'inline-block', padding: '0 6px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: '#fff1dc', color: '#9a5800', marginRight: 4 }}>similar</span>}
                          {o.marca}
                        </div>}
                      </td>
                      <td onClick={clicar} style={{ ...celula, cursor, background: marcado ? COR.verdeClaro : 'transparent', boxShadow: marcado ? `inset 0 0 0 2px ${v}` : 'none' }}>
                        <div style={{ fontWeight: 800, color: o.menor ? COR.verdeForte : COR.texto }}>{o.menor ? '★ ' : ''}{fmtMoeda(o.preco * Number(l.item.quantidade), f.moeda)}</div>
                        {f.moeda !== 'R$' && <div style={{ fontSize: 12, color: COR.suave }}>{R(o.total_brl)}</div>}
                      </td>
                    </React.Fragment>
                  );
                })}
              </tr>
            ))}
            {temFrete && (
              <tr>
                <td style={{ ...s.td, fontWeight: 800, borderTop: '1.5px solid #c98a00' }} colSpan={2}>Frete <span style={{ fontWeight: 400, fontSize: 12, color: COR.suave }}>(somado no total da proposta)</span></td>
                {fs.map((f) => {
                  const v = Number(f.valor_frete) || 0;
                  const escF = Object.values(esc).includes(f.id);
                  if (!v) return <td key={f.id} colSpan={2} style={{ ...s.td, borderLeft: `1px solid ${COR.linha}`, borderTop: '1.5px solid #c98a00', textAlign: 'center', fontSize: 12.5, color: COR.suave }}>{f.frete ? `${f.frete}${/cif/i.test(f.frete) ? ' · incluso' : ''}` : 'sem frete'}</td>;
                  return (
                    <td key={f.id} colSpan={2} style={{ ...s.td, textAlign: 'center', fontWeight: 800, background: escF ? '#ffe08a' : '#fff1c9', border: '1.5px solid #c98a00' }}>
                      Frete{f.frete ? ` ${f.frete}` : ''} <span style={{ fontSize: 15 }}>{fmtMoeda(v, f.moeda)}</span>
                      {f.moeda === 'US$' && <div style={{ fontSize: 12, fontWeight: 600, color: COR.suave }}>{R(v * fatorF(f))}</div>}
                    </td>
                  );
                })}
              </tr>
            )}
            {fs.some((f) => Number(f.valor_desconto) > 0 || Number(f.desconto_itens) > 0) && (
              <tr>
                <td style={{ ...s.td, fontWeight: 800, borderTop: '1.5px solid #3c8f25' }} colSpan={2}>Desconto <span style={{ fontWeight: 400, fontSize: 12, color: COR.suave }}>(nos itens e no total; já abatido do total da proposta)</span></td>
                {fs.map((f) => {
                  const vi = Number(f.desconto_itens) || 0; const vg = Number(f.valor_desconto) || 0;
                  const v = vi + vg;
                  const escF = Object.values(esc).includes(f.id);
                  if (!v) return <td key={f.id} colSpan={2} style={{ ...s.td, borderLeft: `1px solid ${COR.linha}`, borderTop: '1.5px solid #3c8f25', textAlign: 'center', fontSize: 12.5, color: COR.suave }}>sem desconto</td>;
                  return (
                    <td key={f.id} colSpan={2} style={{ ...s.td, textAlign: 'center', fontWeight: 800, color: '#1f5e12', background: escF ? '#c5e8b6' : '#e3f4dc', border: '1.5px solid #3c8f25' }}>
                      Desconto <span style={{ fontSize: 15 }}>− {fmtMoeda(v, f.moeda)}</span>
                      {vi > 0 && vg > 0 && <div style={{ fontSize: 12, fontWeight: 600 }}>itens {fmtMoeda(vi, f.moeda)} · geral {fmtMoeda(vg, f.moeda)}</div>}
                      {vi > 0 && !vg && <div style={{ fontSize: 12, fontWeight: 600 }}>nos itens</div>}
                      {f.moeda === 'US$' && <div style={{ fontSize: 12, fontWeight: 600, color: COR.suave }}>− {R(v * fatorF(f))}</div>}
                    </td>
                  );
                })}
              </tr>
            )}
            <tr>
              <td style={{ ...s.td, fontWeight: 800 }} colSpan={2}>Total da proposta (com frete, em R$)</td>
              {fs.map((f) => (
                <React.Fragment key={f.id}>
                  <td style={{ ...celula, borderLeft: `1px solid ${COR.linha}`, fontSize: 12, fontWeight: 600, color: f.cobre_todos ? COR.verdeForte : '#9a5800' }}>{f.itens_cotados}/{mapa.linhas.length} itens · {f.menores} menor(es)</td>
                  <td style={{ ...celula, fontWeight: 800, fontSize: 14.5 }}>
                    {R(f.total_brl)}
                    {f.total_equalizado_brl != null && (
                      <div title={`Total somando, nos ${f.faltando} item(ns) que faltaram, o menor preço dos outros fornecedores${f.equalizado_incompleto ? ` (${f.equalizado_incompleto} sem preço de ninguém, fora da conta)` : ''}`}
                        style={{ fontSize: 12, fontWeight: 600, color: '#9a5800', marginTop: 2 }}>equalizado {R(f.total_equalizado_brl)}{f.equalizado_incompleto ? ' *' : ''}</div>
                    )}
                  </td>
                </React.Fragment>
              ))}
            </tr>
            <tr>
              <td style={{ ...s.td, color: COR.suave }} colSpan={2}>Condições</td>
              {fs.map((f) => <td key={f.id} colSpan={2} style={{ ...s.td, borderLeft: `1px solid ${COR.linha}`, fontSize: 12, color: COR.suave, textAlign: 'right' }}>{[f.condicao_pagamento, f.validade && `válida até ${fmtData(f.validade)}`].filter(Boolean).join(' · ') || '–'}</td>)}
            </tr>
          </tbody>
        </table>
      </div>
      {mapa.fora?.length > 0 && (
        <div style={{ marginTop: 12, border: `1px solid ${COR.borda}`, borderRadius: 12, padding: '10px 14px', background: COR.fundo }}>
          <div style={{ ...s.cartaoRotulo, marginBottom: 6 }}>Itens fora da compra</div>
          {mapa.fora.map((x) => (
            <div key={x.ordem} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '4px 0', fontSize: 13.5 }}>
              <span><b>{x.ordem}.</b> {x.descricao} <span style={{ color: COR.suave }}>· {fmtNum(x.quantidade, 2)} {x.unidade}</span></span>
              <span style={{ padding: '1px 8px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, background: x.situacao === 'recotado' ? '#e6efff' : '#fdecea', color: x.situacao === 'recotado' ? '#2853a8' : COR.vermelho }}>
                {{ nao_autorizado: 'não autorizado', retirado: 'retirado', recotado: 'recotado', recusado: 'recusado na aprovação' }[x.situacao] || x.situacao}</span>
              {x.motivo && <span style={{ color: COR.suave }}>{x.motivo}</span>}
              {x.situacao === 'nao_autorizado' && podeMexer && !fechada && <button type="button" style={botaoPeq} disabled={ocupado} onClick={() => autorizar(x)}>Autorizar de novo</button>}
            </div>
          ))}
        </div>
      )}
      <div style={{ ...s.aviso, marginTop: 8 }}>★ menor preço do item (US$ convertido pela PTAX {d.cotacao.dolar ? fmtNum(d.cotacao.dolar, 4) : 'sem dólar'}; empate: menor prazo). Equalizado: o total de quem não cotou tudo, somando nos itens que faltaram o menor preço dos outros, para comparar igual com igual. {podeMexer && !fechada ? 'Clique no valor para escolher o fornecedor do item.' : ''}</div>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 14, flexWrap: 'wrap' }}>
        <button type="button" style={s.botaoSec} disabled={ocupado} onClick={abrirPdf}
          title="Mapa para imprimir ou salvar em PDF, com o campo de aprovação e assinaturas">📄 Mapa em PDF (aprovação)</button>
      {podeMexer && !fechada && (
        <>
          <button type="button" style={s.botaoSec} onClick={usarSugestao}>Usar menor preço por item</button>
          {mapa.sugestao.unico && <button type="button" style={s.botaoSec} onClick={usarUnico}>Usar fornecedor único</button>}
          <button type="button" style={s.botaoSec} disabled={ocupado} onClick={() => salvar(false)}>Salvar escolhas</button>
          <button type="button" style={s.botao} disabled={ocupado || !Object.values(esc).some(Boolean)} onClick={() => salvar(true)}>Gerar pedido(s) de compra</button>
        </>
      )}
      </div>
      {pendentes && <ItensSemFornecedor itens={pendentes} ocupado={ocupado} aoFechar={() => { setPendentes(null); aoMudar(); }} aoConfirmar={gerar} />}
    </>
  );
}

function Cotacao({ d, eu, aoMudar, setErro, idx }) {
  const c = d.cotacao;
  const comprador = Boolean(d.acoes.comprar); // o comprador da solicitação (ou gestor/administrador)
  const fechada = c.status === 'fechada';
  const [novo, setNovo] = useState({ nome: '', documento: '', email: '' });
  const [sugestoes, setSugestoes] = useState([]);
  const [listaForn, setListaForn] = useState(false);
  // a lista de sugestões flutua por cima da página (posição fixa pelo campo): o quadro da seção não a corta
  const campoForn = useRef(null);
  const [posLista, setPosLista] = useState(null);
  const mostraLista = listaForn && novo.nome.trim().length >= 3 && sugestoes.length > 0;
  useEffect(() => {
    if (!mostraLista) return undefined;
    const medir = () => {
      const r = campoForn.current?.getBoundingClientRect();
      if (!r) return;
      const abaixo = window.innerHeight - r.bottom - 12;
      const alto = Math.min(320, Math.max(abaixo, r.top - 12));
      setPosLista({ left: r.left, width: r.width, ...(abaixo >= Math.min(220, r.top - 12) ? { top: r.bottom + 6 } : { bottom: window.innerHeight - r.top + 6 }), maxHeight: alto });
    };
    medir();
    window.addEventListener('scroll', medir, true);
    window.addEventListener('resize', medir);
    return () => { window.removeEventListener('scroll', medir, true); window.removeEventListener('resize', medir); };
  }, [mostraLista]);
  const [resp, setResp] = useState(null);
  useEffect(() => {
    if (novo.nome.trim().length < 3) { setSugestoes([]); return undefined; }
    const h = setTimeout(() => sup(`/fornecedores?q=${encodeURIComponent(novo.nome.trim())}`).then((r) => setSugestoes(r.fornecedores)).catch(() => {}), 250);
    return () => clearTimeout(h);
  }, [novo.nome]);
  const adicionar = async () => {
    try { await postar(`/cotacoes/${c.id}/fornecedores`, novo); setNovo({ nome: '', documento: '', email: '' }); aoMudar(); } catch (x) { setErro(x.message); }
  };
  const remover = async (f) => {
    if (!window.confirm(`Retirar ${f.nome} da cotação (e os preços dele)?`)) return;
    try { await postar(`/cotacoes/${c.id}/fornecedores/${f.id}/remover`); aoMudar(); } catch (x) { setErro(x.message); }
  };
  const prazo = async (v) => { try { await postar(`/cotacoes/${c.id}`, { prazo_resposta: v }); aoMudar(); } catch (x) { setErro(x.message); } };
  const anexosDe = (fid) => c.anexos.filter((a) => a.entidade_id === fid);
  const nResp = c.fornecedores.filter((f) => Number(f.respondeu)).length;
  const encerrar = async () => {
    if (!window.confirm(`Ir para o mapa com ${nResp} proposta(s), sem esperar ${c.fornecedores.length - nResp} fornecedor(es)?`)) return;
    try { await postar(`/cotacoes/${c.id}/encerrar-respostas`); aoMudar(); } catch (x) { setErro(x.message); }
  };

  return (
    <>
      <Secao n={2} titulo={`Cotação ${c.codigo} · fornecedores`} estado={c.status === 'aberta' ? 'atual' : 'feita'}
        resumo={`${c.fornecedores.length} fornecedor(es) · ${nResp} respondeu(ram)${c.prazo_resposta ? ` · responder até ${fmtData(c.prazo_resposta)}` : ''}${!fechada && c.status !== 'aberta' ? ' · clique para registrar mais respostas' : ''}`}
        acoes={comprador && !fechada && <label style={{ ...s.campo, flexDirection: 'row', alignItems: 'center', gap: 8 }}>Responder até<input type="date" style={entrada} defaultValue={(c.prazo_resposta || '').slice(0, 10)} onBlur={(e) => prazo(e.target.value)} /></label>}>
        <ObsSolicitacao t={d.solicitacao.observacao} apr={d.solicitacao.aprovacao_obs} aprNome={d.solicitacao.aprovador} servico={d.solicitacao.tipo === 'servico'} />
        <table style={s.tabela}>
          <thead><tr><th style={s.th}>Fornecedor</th><th style={s.th}>Enviar</th><th style={s.th}>Resposta</th><th style={s.th}>Arquivos</th><th style={s.th} /></tr></thead>
          <tbody>
            {c.fornecedores.map((f) => (
              <tr key={f.id}>
                <td style={tdM}><b>{f.nome}</b><div style={{ fontSize: 12, color: COR.suave }}>{[f.documento, f.email].filter(Boolean).join(' · ')}</div></td>
                <td style={tdM}>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <a style={{ ...botaoPeq, textDecoration: 'none' }} href={urlSup(`/cotacoes/${c.id}/planilha?fornecedor=${f.id}`)}>Planilha</a>
                    <a style={{ ...botaoPeq, textDecoration: 'none' }} target="_blank" rel="noreferrer" href={urlSup(`/cotacoes/${c.id}/imprimir?fornecedor=${f.id}`)}>PDF</a>
                    {f.email && <a style={{ ...botaoPeq, textDecoration: 'none' }} href={`mailto:${f.email}?subject=${encodeURIComponent(`Cotação ${c.codigo} - Grupo Sete`)}&body=${encodeURIComponent('Olá,\n\nSegue em anexo a planilha da cotação. Por favor, preencha os preços e as condições e devolva este arquivo.\n\nObrigado.')}`}>E-mail</a>}
                  </div>
                </td>
                <td style={tdM}>{Number(f.respondeu) ? <Etiqueta texto={`Respondeu ${fmtData(f.respondido_em)}`} cor={COR.verdeForte} fundo={COR.verdeClaro} />
                  // arquivo (PDF) recebido, mas os preços ainda não foram digitados: não entra no mapa até digitar
                  : anexosDe(f.id).length ? (
                    <button type="button" disabled={!comprador || fechada} onClick={() => setResp(f)} title="O PDF fica anexado; os preços entram no mapa quando forem digitados em Registrar resposta"
                      style={{ border: 'none', padding: 0, background: 'none', cursor: comprador && !fechada ? 'pointer' : 'default', fontFamily: 'inherit' }}>
                      <Etiqueta texto="Arquivo recebido · falta digitar os preços" cor="#2853a8" fundo="#e6efff" />
                    </button>)
                    : <Etiqueta texto="Aguardando" cor="#9a5800" fundo="#fff1dc" />}</td>
                <td style={tdM}><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{anexosDe(f.id).map((a) => <a key={a.id} href={urlSup(`/anexos/${a.id}`)} style={{ fontSize: 13, color: '#2853a8' }}>📎 {a.nome}</a>)}</div></td>
                <td style={{ ...tdM, textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {comprador && !fechada && <><button type="button" style={botaoPeqVerde} onClick={() => setResp(f)}>{Number(f.respondeu) ? 'Editar resposta' : 'Registrar resposta'}</button> <button type="button" style={{ ...botaoPeq, color: COR.vermelho }} onClick={() => remover(f)}>Retirar</button></>}
                  {(!comprador || fechada) && Number(f.respondeu) > 0 && <button type="button" style={botaoPeq} onClick={() => setResp({ ...f, somenteLer: true })} title="Mostra os preços e as condições lançados (sem editar: pedido já gerado)">👁 Ver proposta</button>}
                </td>
              </tr>
            ))}
            {!c.fornecedores.length && <tr><td colSpan={5} style={{ ...tdM, ...s.aviso }}>Inclua os fornecedores que vão receber a cotação.</td></tr>}
          </tbody>
        </table>
        {comprador && !fechada && (
          <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div ref={campoForn} style={{ ...rotulo, flex: 2, minWidth: 260, position: 'relative' }}>Fornecedor
              <CampoBusca value={novo.nome} placeholder="Buscar fornecedor: nome ou CNPJ (notas de compra e cadastro da SSCrop)"
                onFocus={() => setListaForn(true)} onBlur={() => setTimeout(() => setListaForn(false), 200)}
                onChange={(e) => { setNovo((n) => ({ ...n, nome: e.target.value })); setListaForn(true); }} />
              {mostraLista && posLista && (
                <div style={{ position: 'fixed', zIndex: 1000, ...posLista, background: '#fff', border: `1px solid ${COR.borda}`, borderRadius: 12,
                  boxShadow: '0 12px 30px rgba(0,0,0,0.16)', overflowY: 'auto', textTransform: 'none', letterSpacing: 0, fontWeight: 400 }}>
                  {sugestoes.map((f, k) => (
                    <button key={`${f.nome}|${f.documento}`} type="button" onMouseDown={() => { setNovo((n) => ({ ...n, nome: f.nome, documento: f.documento || n.documento })); setListaForn(false); }}
                      style={{ display: 'flex', alignItems: 'center', width: '100%', textAlign: 'left', gap: 12, padding: '9px 14px', border: 'none', borderBottom: `1px solid ${COR.linha}`,
                        background: k === 0 ? '#fafbfa' : '#fff', cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, color: COR.texto }}>
                      <span style={{ flex: 1, minWidth: 0 }}>{f.nome}</span>
                      <span style={{ color: COR.suave, fontSize: 12.5, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{f.documento || ''}</span>
                      {f.ultima && <span style={{ color: COR.suave, fontSize: 12, whiteSpace: 'nowrap' }}>última compra {fmtData(f.ultima)}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <label style={{ ...rotulo, flex: 1, minWidth: 160 }}>CNPJ<input style={{ ...entrada, height: 44 }} value={novo.documento} onChange={(e) => setNovo((n) => ({ ...n, documento: e.target.value }))} /></label>
            <label style={{ ...rotulo, flex: 1, minWidth: 180 }}>E-mail<input style={{ ...entrada, height: 44 }} value={novo.email} onChange={(e) => setNovo((n) => ({ ...n, email: e.target.value }))} /></label>
            <button type="button" style={{ ...s.botao, height: 44, padding: '0 16px' }} disabled={!novo.nome.trim()} onClick={adicionar}>Incluir fornecedor</button>
          </div>
        )}
        {comprador && c.status === 'aberta' && nResp > 0 && nResp < c.fornecedores.length && (
          <div style={{ marginTop: 16, display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', borderTop: `1px solid ${COR.linha}`, paddingTop: 14 }}>
            <span style={s.aviso}>Faltam {c.fornecedores.length - nResp} resposta(s). O mapa abre sozinho quando todos responderem.</span>
            <button type="button" style={s.botaoSec} onClick={encerrar}>Ir para o mapa sem esperar</button>
          </div>
        )}
      </Secao>
      {/* o mapa aparece com a primeira proposta */}
      {c.mapa.fornecedores.length > 0 && (
        <Secao n={3} titulo={c.status === 'aberta' ? 'Mapa de cotações (prévia)' : 'Mapa de cotações'} estado={fechada ? 'feita' : c.status === 'aberta' ? 'info' : 'atual'}
          resumo={fechada ? `Pedidos gerados · ${R(d.pedidos.filter((p) => !['reprovado', 'cancelado'].includes(p.status)).reduce((t, p) => t + (Number(p.valor_brl) || 0), 0))}`
            : c.status === 'aberta' ? `${nResp} de ${c.fornecedores.length} proposta(s) até agora · menor preço por item ${R(c.mapa.sugestao.total_brl)} · completa quando todos responderem`
              : `${c.mapa.fornecedores.length} proposta(s) · menor preço por item ${R(c.mapa.sugestao.total_brl)}`}>
          <ObsSolicitacao t={d.solicitacao.observacao} apr={d.solicitacao.aprovacao_obs} aprNome={d.solicitacao.aprovador} servico={d.solicitacao.tipo === 'servico'} />
          <Mapa d={d} podeMexer={comprador} aoMudar={aoMudar} setErro={setErro} />
          <div style={{ marginTop: 16, paddingTop: 12, borderTop: `1px solid ${COR.borda}` }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Anexos do mapa{(c.anexos_mapa || []).length ? ` (${c.anexos_mapa.length})` : ''}
              <span style={{ fontWeight: 400, color: COR.suave }}> · justificativa da escolha, proposta extra, catálogo… (as propostas de cada fornecedor ficam na cotação, acima)</span></div>
            <Anexos lista={c.anexos_mapa || []} entidade="cotacao" entidadeId={c.id} aoMudar={aoMudar} podeEnviar={comprador} />
            {!comprador && !(c.anexos_mapa || []).length && <div style={{ fontSize: 13, color: COR.suave }}>Nenhum anexo.</div>}
          </div>
        </Secao>
      )}
      {resp && <Resposta d={d} f={resp} somenteLer={Boolean(resp.somenteLer)} aoFechar={() => setResp(null)} aoSalvar={(fechar) => { if (fechar) setResp(null); aoMudar(); }} />}
    </>
  );
}

/** Notas do receptor de notas da SSCrop para ligar ao pedido (mesmo CNPJ, valor e itens parecidos). */
export function JanelaNotas({ p, notas, aoFechar, aoLigar }) {
  return (
    <Janela titulo={`Nota fiscal do pedido ${p.codigo}`} subtitulo={`Notas do receptor de notas da SSCrop de ${p.fornecedor}, desde 15 dias antes do pedido. Pontos: mesmo CNPJ, valor e itens parecidos.`} largura={900} aoFechar={aoFechar}>
      {!notas.length && <div style={s.aviso}>Nenhuma nota desse fornecedor ainda. A nota aparece aqui depois de sincronizar as notas de compra.</div>}
      <table style={s.tabela}>
        <tbody>
          {notas.map((n) => (
            <tr key={n.chave}>
              <td style={tdM}><Etiqueta texto={`${n.pontos} pts`} cor={n.pontos >= 70 ? COR.verdeForte : '#9a5800'} fundo={n.pontos >= 70 ? COR.verdeClaro : '#fff1dc'} /></td>
              <td style={tdM}><b>NF {n.numero}</b> · {fmtData(n.emissao)}<div style={{ fontSize: 12, color: COR.suave }}>{n.fornecedor} {n.fornecedor_doc}</div></td>
              <td style={{ ...tdM, fontSize: 12, color: COR.suave, maxWidth: 360 }}>{n.itens.slice(0, 4).map((i) => i.descricao).join('; ')}{n.itens.length > 4 ? '…' : ''}</td>
              <td style={{ ...tdM, ...s.num, fontWeight: 700 }}>{R(n.valor_total)}</td>
              <td style={tdM}><button type="button" style={botaoPeqVerde} onClick={() => aoLigar(n.chave)}>Anexar</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Janela>
  );
}

function Pedido({ p, eu, aoMudar, setErro }) {
  const comprador = eu.papeis.includes('comprador') || eu.papeis.includes('admin');
  // pedido aprovado: vincular a NF e cancelar seguem o perfil (Pedidos aprovados · NF)
  const podeNf = temPerm(eu, 'pedidos_aprovados.editar');
  const podeCancelarAprovado = (eu?.papeis || []).includes('admin'); // pedido aprovado: só o administrador cancela
  const [notas, setNotas] = useState(null);
  const [aberto, setAberto] = useState(false);
  const acao = async (a) => {
    const comentario = a === 'aprovar' ? '' : perguntar(a === 'reprovar' ? 'Motivo da reprovação do pedido:' : 'Motivo do cancelamento:', true);
    if (comentario === null) return;
    try {
      const r = await postar(`/pedidos/${p.id}/acao`, { acao: a, comentario });
      if (r.proximo) window.alert(`${p.codigo} aprovado por você. O valor passa da sua alçada: segue para aprovação de ${r.proximo.nome}.`);
      aoMudar();
    } catch (x) { setErro(x.message); }
  };
  const [enviando, setEnviando] = useState(false);
  const reenviar = async () => {
    setEnviando(true);
    try {
      const r = await postar(`/pedidos/${p.id}/reenviar-aprovacao`, {});
      setEnviando(false);
      window.alert(`E-mail de aprovação do ${p.codigo} reenviado para ${r.enviados.join(', ')}.${r.falhas.length ? `\nNão saiu para: ${r.falhas.join(', ')}.` : ''}`);
      aoMudar();
    } catch (x) { setEnviando(false); setErro(x.message); }
  };
  const buscarNotas = async () => { try { setNotas((await sup(`/pedidos/${p.id}/notas`)).notas); } catch (x) { setErro(x.message); } };
  const ligar = async (chave) => { try { await postar(`/pedidos/${p.id}/nota`, { nota_chave: chave }); setNotas(null); aoMudar(); } catch (x) { setErro(x.message); } };
  const [st, cor, fundo] = STATUS_PEDIDO[p.status] || [p.status, COR.suave, COR.trilha];
  return (
    <div style={{ border: `1px solid ${COR.borda}`, borderRadius: 14, padding: '14px 18px', marginBottom: 12, opacity: ['reprovado', 'cancelado'].includes(p.status) ? 0.6 : 1 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <b style={{ fontSize: 16 }}>{p.codigo}</b>
        <Etiqueta texto={st} cor={cor} fundo={fundo} />
        <span style={{ fontWeight: 700 }}>{p.fornecedor}</span>
        <span style={{ marginLeft: 'auto', fontSize: 18, fontWeight: 800 }}>{fmtMoeda(p.valor_total, p.moeda)}{p.moeda === 'US$' && p.valor_brl ? <span style={{ fontSize: 13, color: COR.suave, fontWeight: 600 }}> · {R(p.valor_brl)}</span> : null}</span>
      </div>
      <div style={{ ...s.aviso, marginTop: 6 }}>
        {[p.prazo_entrega_dias != null && `entrega em ${p.prazo_entrega_dias} dias`, p.condicao_pagamento, p.frete && `frete ${p.frete}`, Number(p.valor_desconto) && `desconto ${fmtMoeda(p.valor_desconto, p.moeda)}`, `gerado ${fmtData(p.criado_em)} por ${p.comprador || '–'}`,
          p.aprovado_em && `${p.status === 'reprovado' ? 'reprovado' : 'aprovado'} por ${p.aprovador} em ${fmtData(p.aprovado_em)}`, p.motivo && `motivo: ${p.motivo}`].filter(Boolean).join(' · ')}
      </div>
      {p.status === 'em_aprovacao' && p.cadeia?.length > 0 && (
        <div style={{ marginTop: 8, fontSize: 13.5, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ color: COR.suave, fontWeight: 700 }}>Aprovação:</span>
          {p.cadeia.map((x, i) => (
            <React.Fragment key={x.id}>
              {i > 0 && <span style={{ color: COR.suave }}>→</span>}
              <span style={{ padding: '2px 10px', borderRadius: 999, background: i === 0 ? '#fff1dc' : COR.trilha, color: i === 0 ? '#9a5800' : COR.suave, fontWeight: i === 0 ? 700 : 500 }}
                title={x.alcada == null ? 'sem limite' : `alçada até ${R(x.alcada)}`}>
                {i === 0 ? 'com ' : ''}{x.nome}{x.alcada != null && i < p.cadeia.length - 1 ? ` (até ${R(x.alcada)})` : ''}
              </span>
            </React.Fragment>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
        <button type="button" style={botaoPeq} onClick={() => setAberto((a) => !a)}>{aberto ? 'Esconder itens' : `Ver ${p.itens.length} item(ns)`}</button>
        {['aprovado', 'faturado'].includes(p.status)
          ? <a style={{ ...botaoPeq, textDecoration: 'none' }} target="_blank" rel="noreferrer" href={urlSup(`/pedidos/${p.id}/imprimir`)}>Imprimir / PDF</a>
          : <button type="button" style={{ ...botaoPeq, opacity: 0.45, cursor: 'not-allowed' }} disabled title="A impressão sai depois da aprovação do pedido">Imprimir / PDF</button>}
        {p.pode_aprovar && <><button type="button" style={botaoPeqVerde} onClick={() => acao('aprovar')}>Aprovar pedido</button><button type="button" style={{ ...botaoPeq, color: COR.vermelho }} onClick={() => acao('reprovar')}>Reprovar</button></>}
        {p.pode_reenviar && <button type="button" style={{ ...botaoPeq, opacity: enviando ? 0.6 : 1 }} disabled={enviando} onClick={reenviar} title="Manda de novo o e-mail de aprovação para quem tem alçada">{enviando ? '✉ Enviando…' : '✉ Reenviar para aprovação'}</button>}
        {p.pode_reenviar && <CopiarLinkAprovacao caminho={`/pedidos/${p.id}/link-aprovacao`} estilo={botaoPeq} aoErro={setErro} />}
        {p.status === 'em_aprovacao' && !p.pode_aprovar && !p.cadeia?.length && <span style={{ ...s.aviso, alignSelf: 'center' }}>Aguardando quem tem alçada para {R(p.valor_brl)}.</span>}
        {p.status === 'aprovado' && podeNf && <button type="button" style={botaoPeqVerde} onClick={buscarNotas}>Buscar nota fiscal</button>}
        {((p.status === 'em_aprovacao' && comprador) || (p.status === 'aprovado' && podeCancelarAprovado)) && <button type="button" style={{ ...botaoPeq, color: COR.vermelho }} onClick={() => acao('cancelar')}>Cancelar pedido</button>}
      </div>
      {aberto && (
        <table style={{ ...s.tabela, marginTop: 10, fontSize: 13.5 }}>
          <thead><tr><th style={s.th}>#</th><th style={s.th}>Item</th><th style={{ ...s.th, textAlign: 'right' }}>Qtd.</th><th style={{ ...s.th, textAlign: 'right' }}>Preço</th><th style={{ ...s.th, textAlign: 'right' }}>Total</th></tr></thead>
          <tbody>{p.itens.map((i) => <tr key={i.ordem}><td style={s.td}>{i.ordem}</td><td style={s.td}>{i.descricao}{i.marca ? <span style={{ color: COR.suave }}> · {i.marca}</span> : null}<ObsItem t={i.observacao} /></td><td style={{ ...s.td, ...s.num }}>{fmtNum(i.quantidade, 2)} {i.unidade}</td><td style={{ ...s.td, ...s.num }}>{fmtMoeda(i.preco_unitario, p.moeda)}{Number(i.preco_cheio) > Number(i.preco_unitario) && <div style={{ fontSize: 11.5, color: COR.suave }}><s>{fmtMoeda(i.preco_cheio, p.moeda)}</s> <span style={{ color: COR.verdeForte, fontWeight: 700 }}>−{fmtNum((1 - i.preco_unitario / i.preco_cheio) * 100, 1)}%</span></div>}</td><td style={{ ...s.td, ...s.num }}>{fmtMoeda(Number(i.quantidade) * Number(i.preco_unitario), p.moeda)}</td></tr>)}</tbody>
        </table>
      )}
      {p.nota && (
        <div style={{ marginTop: 12, background: COR.verdeClaro, borderRadius: 10, padding: '10px 14px', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <b style={{ color: COR.verdeForte }}>NF {p.nota.numero}{p.nota.serie ? `-${p.nota.serie}` : ''}</b>
          <span>{p.nota.fornecedor} · emitida {fmtData(p.nota.emissao)} · {R(p.nota.valor_total)}</span>
          {Math.abs(Number(p.nota.valor_total) - Number(p.valor_brl || p.valor_total)) > 1 && <Etiqueta texto={`diferença de ${R(Number(p.nota.valor_total) - Number(p.valor_brl || p.valor_total))}`} cor="#9a5800" fundo="#fff1dc" />}
          {p.nota.chave_acesso && <span style={{ fontSize: 12, color: COR.suave }}>chave {p.nota.chave_acesso}</span>}
          {podeNf && <button type="button" style={{ ...botaoPeq, marginLeft: 'auto' }} onClick={() => ligar(null)}>Retirar NF</button>}
        </div>
      )}
      {notas && <JanelaNotas p={p} aoFechar={() => setNotas(null)} aoLigar={ligar} notas={notas} />}
    </div>
  );
}

/** Tudo de uma solicitação: trilha do fluxo, ações, itens, cotação, mapa, pedidos, NF, anexos e histórico. */
export default function Detalhe({ id, eu, cadastros, aoVoltar, aoEditar }) {
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  const [recarga, setRecarga] = useState(0);
  const [enviando, setEnviando] = useState(false); // reenvio da aprovação por e-mail
  const [recusar, setRecusar] = useState(() => new Set()); // itens marcados para recusar na aprovação (o resto segue)
  const recarregar = () => { setRecusar(new Set()); setRecarga((r) => r + 1); };
  const [receber, setReceber] = useState(null); // pedido entregue na fazenda, aberto para confirmar
  useEffect(() => { sup(`/solicitacoes/${id}`).then(setD).catch((e) => setErro(e.message)); }, [id, recarga]);
  if (!d) return <Painel>{erro ? <div style={s.erro}>{erro}</div> : <div style={s.aviso}>Carregando…</div>}</Painel>;
  const sol = d.solicitacao;
  const nome = (lista, idx) => (cadastros?.[lista] || []).find((x) => String(x.id) === String(idx))?.nome;

  const acao = async (a, pedirMotivo) => {
    let comentario = '';
    const nRec = a === 'aprovar' ? recusar.size : 0;
    if (nRec) {
      const nomes = d.itens.filter((i) => recusar.has(i.ordem)).map((i) => `${i.ordem}. ${i.descricao}`).join('\n');
      comentario = perguntar(`Aprovar sem ${nRec === 1 ? 'o item' : `os ${nRec} itens`}:\n${nomes}\n\nMotivo da recusa:`, true);
      if (comentario === null) return;
    } else if (pedirMotivo) { comentario = perguntar(pedirMotivo, a !== 'aprovar'); if (comentario === null) return; }
    setErro('');
    try { await postar(`/solicitacoes/${id}/acao`, { acao: a, comentario, ...(nRec ? { recusar: [...recusar] } : {}) }); recarregar(); } catch (x) { setErro(x.message); }
  };
  const abertosSol = d.itens.filter((i) => !i.situacao);
  const marcarRecusa = d.acoes.aprovar && abertosSol.length > 1; // com 1 item só: reprovar
  const alternarRecusa = (ordem) => setRecusar((atual) => { const n = new Set(atual); if (n.has(ordem)) n.delete(ordem); else n.add(ordem); return n; });
  const excluir = async () => {
    const r = window.prompt(`Excluir ${sol.codigo} e tudo dela (itens, cotação, fornecedores, preços, pedidos não aprovados, anexos e histórico)? Não dá para desfazer.\n\nDigite ${sol.codigo} para confirmar:`);
    if (r === null) return;
    setErro('');
    try { await postar(`/solicitacoes/${id}/excluir`, { confirmacao: r }); aoVoltar(); } catch (x) { setErro(x.message); }
  };
  const reenviar = async () => {
    setErro(''); setEnviando(true);
    try {
      const r = await postar(`/solicitacoes/${id}/reenviar-aprovacao`, {});
      setEnviando(false);
      window.alert(`E-mail de aprovação reenviado para ${r.enviados.join(', ')}.${r.falhas.length ? `\nNão saiu para: ${r.falhas.join(', ')}.` : ''}`);
      recarregar();
    } catch (x) { setEnviando(false); setErro(x.message); }
  };
  const abrirCotacao = async () => { setErro(''); try { await postar(`/solicitacoes/${id}/cotacao`, {}); recarregar(); } catch (x) { setErro(x.message); } };
  const ativos = d.pedidos.filter((p) => !['reprovado', 'cancelado'].includes(p.status));
  const idx = Math.max(0, ORDEM_ETAPA.indexOf(d.etapa));

  return (
    <>
      <div style={{ marginBottom: 12 }}><button type="button" style={s.botaoSec} onClick={aoVoltar}>← Voltar ao fluxo</button></div>
      {erro && <div style={s.erro}>{erro}</div>}
      <Painel semRolagem>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
          <h2 style={{ ...s.secao, fontSize: 22 }}>{sol.codigo}</h2>
          <EtiquetaStatus st={sol.status} />
          <EtiquetaPrioridade p={sol.prioridade} />
          <Etiqueta texto={TIPO_NOME[sol.tipo]} cor="#2853a8" fundo="#e6efff" />
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <a style={{ ...s.botaoSec, textDecoration: 'none' }} target="_blank" rel="noreferrer" href={urlSup(`/solicitacoes/${id}/imprimir`)} title="Solicitação de compra para imprimir ou salvar em PDF">🖨 Imprimir</a>
            {d.acoes.editar && <button type="button" style={s.botaoSec} onClick={() => (sol.status !== 'em_aprovacao'
              || window.confirm('A solicitação está em aprovação. Ao salvar a edição, o link de aprovação enviado antes deixa de valer e a versão nova vai de novo para o aprovador. Editar?')) && aoEditar(d)}>Editar</button>}
            {d.acoes.enviar && <button type="button" style={s.botao} onClick={() => acao('enviar')}>Enviar para aprovação</button>}
            {d.acoes.reenviar && <button type="button" style={{ ...s.botaoSec, opacity: enviando ? 0.6 : 1 }} disabled={enviando} onClick={reenviar} title="Manda de novo o e-mail com os botões Aprovar e Reprovar para os aprovadores">{enviando ? '✉ Enviando…' : '✉ Reenviar para aprovação'}</button>}
            {d.acoes.reenviar && <CopiarLinkAprovacao caminho={`/solicitacoes/${id}/link-aprovacao`} estilo={s.botaoSec} aoErro={setErro} />}
            {d.acoes.aprovar && <button type="button" style={s.botao} onClick={() => acao('aprovar', 'Comentário (opcional):')}
              title={marcarRecusa ? 'Para recusar só alguns itens, marque "Recusar" na lista de itens abaixo' : undefined}>{recusar.size ? `Aprovar sem ${recusar.size} ${recusar.size === 1 ? 'item' : 'itens'}` : 'Aprovar'}</button>}
            {d.acoes.aprovar && <button type="button" style={botaoPerigo} onClick={() => acao('reprovar', 'Motivo da reprovação:')}>Reprovar</button>}
            {d.acoes.cotar && <button type="button" style={s.botao} onClick={abrirCotacao}>Abrir cotação</button>}
            {d.acoes.rejeitar && <button type="button" style={botaoPerigo}
              title="Devolve ao rascunho de quem pediu, para corrigir e enviar de novo para aprovação"
              onClick={() => window.confirm(`Rejeitar ${sol.codigo}, já aprovada? Ela volta ao rascunho de ${sol.solicitante || 'quem pediu'}${d.cotacao ? ` e a cotação ${d.cotacao.codigo} (fornecedores e preços lançados) é descartada` : ''}.`) && acao('rejeitar', 'Motivo da rejeição (vai para quem pediu):')}>Rejeitar</button>}
            {d.acoes.cancelar && <button type="button" style={botaoPerigo} onClick={() => window.confirm('Cancelar esta solicitação?') && acao('cancelar', 'Motivo do cancelamento:')}>Cancelar</button>}
            {d.acoes.excluir && <button type="button" style={{ ...botaoPerigo, background: '#fdecea' }} onClick={excluir} title="Apaga a solicitação e tudo dela (cotação, pedidos não aprovados, anexos, histórico)">🗑 Excluir</button>}
          </div>
        </div>
        <div style={{ ...s.aviso, marginBottom: 18 }}>
          {[`por ${sol.solicitante} em ${fmtData(sol.criado_em)}`, sol.necessidade_em && `necessário até ${fmtData(sol.necessidade_em)}`, nome('fazendas', sol.fazenda_id), nome('safras', sol.safra_id),
            sol.tipo === 'estoque' && nome('pontos_estoque', sol.ponto_estoque_id) && `estoque ${nome('pontos_estoque', sol.ponto_estoque_id)}`,
            sol.aprovado_em && !['reprovada', 'em_aprovacao', 'rascunho'].includes(sol.status) && `aprovada por ${sol.aprovador} em ${fmtData(sol.aprovado_em)}`].filter(Boolean).join(' · ')}
        </div>
        {d.imobilizado && (
          <div style={{ background: COR.fundo, border: `1px solid ${COR.borda}`, borderRadius: 12, padding: '12px 16px', marginBottom: 18 }}>
            <div style={{ fontSize: 12, fontWeight: 800, color: sol.tipo === 'servico' ? '#2853a8' : COR.verdeForte, marginBottom: 8 }}>
              {sol.tipo === 'servico' ? `IMOBILIZADO · SERVIÇO${sol.horimetro != null ? ` · ${fmtNum(sol.horimetro, 1)} HORAS` : ''}` : 'IMOBILIZADO · APLICAÇÃO DIRETA'}</div>
            <DadosMaquina m={d.imobilizado} />
          </div>
        )}
        <Trilha etapas={etapasDoTipo(cadastros?.etapas || [], sol.tipo)} atual={d.etapa} status={sol.status} />
        <ProximoPasso d={d} />
      </Painel>

      <Secao n={1} titulo="Solicitação · itens" estado={idx <= 1 || ['reprovada', 'cancelada'].includes(sol.status) ? 'atual' : 'feita'}
        resumo={`${d.itens.length} ${d.itens.length === 1 ? 'item' : 'itens'}${sol.aprovado_em && !['reprovada', 'em_aprovacao', 'rascunho'].includes(sol.status) ? ` · aprovada por ${sol.aprovador} em ${fmtData(sol.aprovado_em)}` : ''}${sol.observacao ? ` · obs.: ${sol.observacao}` : ''}`}>
        <DadosSolicitacao sol={sol} imobilizado={d.imobilizado} nome={nome} trocaComprador={d.acoes.trocar_comprador ? <TrocaComprador d={d} aoMudar={recarregar} setErro={setErro} /> : null} />
        <table style={s.tabela}>
          <thead><tr>{marcarRecusa && <th style={{ ...s.th, width: 70 }} title="Marque os itens a recusar e clique em Aprovar: o restante segue para a cotação">Recusar</th>}<th style={s.th}>#</th><th style={s.th}>Código</th><th style={s.th}>Descrição</th><th style={{ ...s.th, textAlign: 'right' }}>Quantidade</th><th style={s.th}>Observação</th></tr></thead>
          <tbody>{d.itens.map((i) => <tr key={i.ordem} style={recusar.has(i.ordem) ? { background: '#fdecea' } : undefined}>{marcarRecusa && <td style={s.td}>{!i.situacao && (
            <input type="checkbox" aria-label={`Recusar o item ${i.ordem}`} checked={recusar.has(i.ordem)} onChange={() => alternarRecusa(i.ordem)} style={{ width: 18, height: 18, cursor: 'pointer' }} />)}</td>}<td style={s.td}>{i.ordem}</td><td style={{ ...s.td, color: COR.suave }}>{i.codigo || 'livre'}</td><td style={s.td}>{i.descricao}{i.situacao && (
            <span title={i.situacao_motivo || ''} style={{ marginLeft: 8, display: 'inline-block', padding: '1px 8px', borderRadius: 999, fontSize: 11.5, fontWeight: 700,
              background: i.situacao === 'recotado' ? '#e6efff' : '#fdecea', color: i.situacao === 'recotado' ? '#2853a8' : COR.vermelho }}>
              {i.situacao === 'recotado' ? `recotado ${i.situacao_motivo || ''}`.trim() : `${({ nao_autorizado: 'não autorizado', recusado: 'recusado na aprovação' })[i.situacao] || 'retirado'}${i.situacao_motivo ? ` · ${i.situacao_motivo}` : ''}`}
            </span>)}</td><td style={{ ...s.td, ...s.num, ...(i.situacao ? { textDecoration: 'line-through', color: COR.suave } : {}) }}>{fmtNum(i.quantidade, 2)} {i.unidade}</td><td style={{ ...s.td, color: COR.suave }}>{i.observacao}</td></tr>)}</tbody>
        </table>
        {sol.tipo === 'servico' && <ObsServico t={sol.observacao} estilo={{ margin: '14px 0 0' }} />}
        <div style={{ marginTop: 12 }}><Anexos lista={d.anexos} entidade="solicitacao" entidadeId={sol.id} aoMudar={recarregar} /></div>
      </Secao>

      {d.cotacao && <Cotacao d={d} eu={eu} aoMudar={recarregar} setErro={setErro} idx={idx} />}
      {d.acoes.pedido_servico && <PedidoServico d={d} aoMudar={recarregar} setErro={setErro} />}

      {d.pedidos.length > 0 && (
        <Secao n={4} titulo="Pedidos de compra" estado={d.etapa === 'concluida' ? 'feita' : 'atual'}
          // com pedido aprovado, fica aberta para imprimir (Imprimir / PDF)
          aberta={ativos.some((p) => ['aprovado', 'faturado'].includes(p.status)) || undefined}
          resumo={`${ativos.length} pedido(s) ativo(s) · ${R(ativos.reduce((t, p) => t + (Number(p.valor_brl) || 0), 0))} · ${ativos.filter((p) => p.status === 'faturado').length} com NF`}>
          <ObsSolicitacao t={sol.observacao} apr={sol.aprovacao_obs} aprNome={sol.aprovador} servico={sol.tipo === 'servico'} />
          {d.pedidos.map((p) => <Pedido key={p.id} p={p} eu={eu} aoMudar={recarregar} setErro={setErro} />)}
        </Secao>
      )}

      {d.logistica && (() => {
        const L = d.logistica;
        const tudo = L.pedidos.every((p) => p.situacao === 'entregue');
        const rec = L.pedidos.reduce((t, p) => t + p.saldos.reduce((a, x) => a + x.recebida, 0), 0);
        return (
          <Secao n={5} titulo="Recebimento e entrega" estado={tudo ? 'feita' : rec > 0 || L.envios.length ? 'atual' : 'info'}
            resumo={tudo ? 'Tudo entregue no destino.' : `${L.pedidos.filter((p) => p.situacao === 'entregue').length} de ${L.pedidos.length} pedido(s) entregue(s) · ${L.envios.filter((e) => e.status === 'em_transito').length} romaneio(s) em trânsito · destino: ${L.pedidos[0].destino}`}>
            <ObsSolicitacao t={sol.observacao} apr={sol.aprovacao_obs} aprNome={sol.aprovador} servico={sol.tipo === 'servico'} />
            {L.pedidos.map((p) => (
              <div key={p.id} style={{ marginBottom: 16 }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
                  <b>{p.codigo}</b><span style={{ color: COR.suave }}>{p.fornecedor}</span><EtiquetaSituacao st={p.situacao} />
                  {p.fazenda_confirmador_id && <span style={{ fontSize: 13, color: '#9a5800', fontWeight: 700 }}>Entregue direto na fazenda · aguardando a confirmação de {p.fazenda_confirmador}</span>}
                  {p.fazenda_confirmador_id && podeReceberPedido(eu, p) && <button type="button" style={{ ...botaoPeqVerde, marginLeft: 'auto' }} onClick={() => setReceber(p)}>Confirmar recebimento na fazenda</button>}
                </div>
                <TabelaSaldos p={p} />
                <Recebimentos p={p} />
              </div>
            ))}
            {L.envios.length > 0 && (
              <>
                <h3 style={{ ...s.secao, fontSize: 15, margin: '6px 0 8px' }}>Romaneios</h3>
                {L.envios.map((e) => (
                  <div key={e.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '8px 0', borderTop: `1px solid ${COR.borda}` }}>
                    <b>{e.codigo}</b><EtiquetaStatus st={e.status} mapa={STATUS_ENVIO} />
                    <span style={{ fontSize: 13, color: COR.suave }}>saída {fmtHora(e.enviado_em)}{e.destinatario ? ` · para ${e.destinatario}` : ''}{e.motorista ? ` · motorista ${e.motorista}` : ''}{e.entregue_em ? ` · chegou ${fmtHora(e.entregue_em)} (${e.recebedor})` : ''}{e.status === 'cancelado' && e.obs_chegada ? ` · ${e.obs_chegada}` : ''}</span>
                    <div style={{ marginLeft: 'auto' }}><AcoesEnvio e={e} eu={eu} solicitanteId={sol.solicitante_id} aoMudar={recarregar} setErro={setErro} /></div>
                    <div style={{ flexBasis: '100%', paddingLeft: 4 }}><ItensEnvio e={e} /></div>
                  </div>
                ))}
              </>
            )}
            <div style={{ ...s.aviso, marginTop: 8 }}>Conferência no CD e romaneios ficam na aba “Recebimento e envio”.</div>
            {receber && <JanelaRecebimento p={receber} divergencias={L.divergencias || {}} eu={eu} aoFechar={() => setReceber(null)} aoSalvar={() => { setReceber(null); recarregar(); }} />}
          </Secao>
        );
      })()}

      <Secao n="≡" titulo="Histórico" estado="info" aberta={false}
        resumo={`${d.historico.length} registro(s) · último: ${d.historico[d.historico.length - 1]?.acao || '–'} (${fmtHora(d.historico[d.historico.length - 1]?.em)})`}>
        <div style={{ borderLeft: `2px solid ${COR.borda}`, marginLeft: 8, paddingLeft: 18 }}>
          {[...d.historico].reverse().map((h) => (
            <div key={h.id} style={{ position: 'relative', paddingBottom: 14 }}>
              <span style={{ position: 'absolute', left: -25, top: 4, width: 12, height: 12, borderRadius: 999, background: COR.verde, border: '2px solid #fff' }} />
              <div style={{ fontWeight: 700, fontSize: 14 }}>{h.acao}</div>
              <div style={{ fontSize: 12.5, color: COR.suave }}>{fmtHora(h.em)} · {h.usuario_nome}{h.comentario ? ` · “${h.comentario}”` : ''}</div>
            </div>
          ))}
        </div>
      </Secao>
    </>
  );
}
