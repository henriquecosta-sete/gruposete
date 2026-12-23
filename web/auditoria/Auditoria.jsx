import React, { useEffect, useMemo, useRef, useState } from 'react';
import { API, pedir, fmtData, fmtHora, fmtMoeda, s, COR, estiloAba } from '../comum';
import { TopoTela, useSincronizacao, naUrl } from '../ui';
import EstoqueProduto from './EstoqueProduto';

/**
 * Auditoria de insumos: cada nota fiscal de compra dos fornecedores de insumo × o recebimento lançado na SSCrop.
 * Resumo por situação (clicável), uma lista única (filtra por fornecedor, situação e texto) e o dossiê da nota num
 * painel lateral: a conclusão em palavras, a nota, os itens, os recebimentos ligados (e como foram ligados), a despesa
 * e a compra. Filtros, fornecedor e nota aberta ficam no endereço: o link leva para a mesma visão.
 */

// ---------- formatação
const fmtDoc = (d) => {
  const x = String(d || '').replace(/\D/g, '');
  if (x.length === 14) return `${x.slice(0, 2)}.${x.slice(2, 5)}.${x.slice(5, 8)}/${x.slice(8, 12)}-${x.slice(12)}`;
  if (x.length === 8) return `${x.slice(0, 2)}.${x.slice(2, 5)}.${x.slice(5, 8)}`;
  if (x.length === 11) return `${x.slice(0, 3)}.${x.slice(3, 6)}.${x.slice(6, 9)}-${x.slice(9)}`;
  return x;
};
const fmtQ = (v, un) => (v == null ? '–' : `${(Math.abs(v) < 0.0005 ? 0 : Number(v)).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}${un ? ` ${un}` : ''}`);
const pct = (a, b) => (b ? `${((a / b) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%` : '');
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const AZUL = '#2853a8';
const AMBAR = '#9a5800';
const CINZA = '#5b6470';

// ---------- situações (ordem = ordem dos cartões)
const SIT = {
  sem_recebimento: { nome: 'Sem recebimento', curto: 'Sem recebimento', cor: COR.vermelho, fundo: '#fdecea', ajuda: 'Nota emitida e nenhuma entrada no estoque da SSCrop.' },
  diferenca: { nome: 'Quantidade diferente', curto: 'Qtd. diferente', cor: AMBAR, fundo: '#fff3d6', ajuda: 'Recebido mais ou menos do que a nota.' },
  pelo_pedido: { nome: 'Recebida pelo pedido', curto: 'Pelo pedido', cor: AZUL, fundo: '#e6efff', ajuda: 'Recebimento lançado com o nº do pedido, sem o da NF: conferir.' },
  sem_nota: { nome: 'Recebido sem nota', curto: 'Sem nota', cor: '#7a2fc0', fundo: '#f3e8ff', ajuda: 'Entrada no estoque que não cita nenhuma nota do fornecedor.' },
  ok: { nome: 'Recebida', curto: 'Recebida', cor: COR.verdeForte, fundo: COR.verdeClaro, ajuda: 'Recebimento com o nº da NF e a mesma quantidade.' },
  conjunto: { nome: 'Recebimento conjunto', curto: 'Conjunto', cor: AZUL, fundo: '#e6efff', ajuda: 'Um recebimento para várias NFs.' },
  unidade: { nome: 'Unidade a conferir', curto: 'Unidade', cor: CINZA, fundo: '#eef0f3', ajuda: 'Unidades que não se comparam (saco × kg, caixa × litro).' },
  nao_insumo: { nome: 'Não é insumo', curto: 'Não é insumo', cor: CINZA, fundo: '#eef0f3', ajuda: 'Lançada como despesa de outro tipo, ou marcada à mão com o motivo: não entra em estoque.' },
  outras: { nome: 'Não é compra', curto: 'Não é compra', cor: CINZA, fundo: '#eef0f3', ajuda: 'CFOP de devolução, remessa ou bonificação: não se espera entrada no estoque.' },
};
const CARTOES_PRINCIPAIS = ['sem_recebimento', 'diferenca', 'pelo_pedido', 'sem_nota', 'ok'];
const CARTOES_OUTROS = ['conjunto', 'unidade', 'nao_insumo', 'outras'];
const sitDa = (l) => (l.compra ? l.situacao : 'outras');

const Selo = ({ sit, peq }) => {
  const x = SIT[sit] || { curto: sit, nome: sit, cor: CINZA, fundo: '#eee' };
  return <span title={x.ajuda} style={{ padding: peq ? '2px 8px' : '3px 10px', borderRadius: 999, fontSize: peq ? 11 : 12, fontWeight: 700, color: x.cor, background: x.fundo, whiteSpace: 'nowrap' }}>{peq ? x.curto : x.nome}</span>;
};
const Link = ({ children, aoClicar, titulo, cor = AZUL, forte }) => (
  <button type="button" title={titulo} onClick={(e) => { e.stopPropagation(); aoClicar(); }}
    style={{ all: 'unset', cursor: 'pointer', color: cor, fontWeight: forte ? 700 : 600, textDecoration: 'underline', textDecorationColor: 'rgba(40,83,168,0.35)', textUnderlineOffset: 3 }}>{children}</button>
);
/** DANFE da nota (PDF gerado pela SSCrop), em outra aba. grande: botão do dossiê; senão, etiqueta ao lado do nº. */
const urlDanfe = (chave) => `${API}/auditoria/insumos/nota/${encodeURIComponent(chave)}/danfe`;
const Danfe = ({ chave, grande }) => (chave ? (
  <a href={urlDanfe(chave)} target="_blank" rel="noreferrer" title="Abrir a DANFE (PDF da nota) em outra aba" onClick={(e) => e.stopPropagation()}
    style={grande
      ? { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 8, border: `1px solid ${COR.borda}`, background: '#fff', color: AZUL, fontSize: 13, fontWeight: 700, textDecoration: 'none', verticalAlign: 'middle' }
      : { display: 'inline-block', marginLeft: 6, padding: '1px 6px', borderRadius: 5, border: '1px solid rgba(40,83,168,0.35)', color: AZUL, fontSize: 10.5, fontWeight: 700, textDecoration: 'none', verticalAlign: 'middle', letterSpacing: 0.3 }}>
    {grande ? 'Ver DANFE (PDF)' : 'PDF'}
  </a>
) : null);
const Dias = ({ d }) => (d == null ? null : <span style={{ fontSize: 12, fontWeight: 700, color: d > 30 ? COR.vermelho : d > 10 ? AMBAR : COR.suave }}>há {d} dia{d === 1 ? '' : 's'}</span>);

// ---------- estado no endereço
const lerUrl = () => { const u = naUrl(); const d = (u.get('doc') || '').replace(/\D/g, ''); return { safra: u.get('safra'), doc: d.length === 14 ? d.slice(0, 8) : d, sit: u.get('sit') || 'sem_recebimento', q: u.get('q') || '', nf: u.get('nf') || '', rec: u.get('rec') || '' }; };
function gravarUrl(est) {
  const u = new URL(window.location.href);
  for (const [k, v] of Object.entries(est)) { if (v) u.searchParams.set(k, v); else u.searchParams.delete(k); }
  window.history.replaceState(null, '', u);
}

// ---------- conclusão da nota em palavras
function conclusao(l) {
  const un = l.unidade;
  const recs = l.recebimentos || [];
  const datas = [...new Set(recs.map((r) => fmtData(r.data)))].join(', ');
  switch (l.compra ? l.situacao : 'outras') {
    case 'sem_recebimento':
      return { cor: COR.vermelho, texto: `Nenhum recebimento de insumo na SSCrop cita esta NF${l.despesa?.insumo ? ', embora a despesa da nota tenha sido lançada como insumo' : ''}. Também não há recebimento no item da despesa nem pelo pedido do mesmo produto. Nota emitida${l.dias != null ? ` há ${l.dias} dias` : ''}: ${fmtQ(l.quantidade, un)}, ${fmtMoeda(l.valor, 'R$')}, sem entrada no estoque.` };
    case 'diferenca':
      return { cor: AMBAR, texto: `Recebida em ${datas}, mas com ${fmtQ(Math.abs(l.diferenca), un)} a ${l.diferenca > 0 ? 'mais' : 'menos'} do que a nota (${pct(l.diferenca, l.quantidade)}): nota ${fmtQ(l.quantidade, un)}, recebido ${fmtQ(l.recebido, un)}.` };
    case 'pelo_pedido': {
      const peds = [...new Set(recs.map((r) => r.pedido).filter(Boolean))].join(', ');
      const como = l.rastreio === 'quantidade' ? 'pela quantidade igual à da nota' : 'pelo saldo recebido no pedido do mesmo produto';
      const falta = l.quantidade - l.recebido;
      return { cor: AZUL, texto: `O recebimento não cita esta NF: foi lançado pelo pedido ${peds || '–'} e ligado a ela ${como}. ${falta > 0.5 ? `Ainda faltam ${fmtQ(falta, un)} desta nota.` : 'A quantidade fecha.'} Conferir com o almoxarifado.` };
    }
    case 'ok': return { cor: COR.verdeForte, texto: `Recebida em ${datas} com o nº da NF e a mesma quantidade da nota (${fmtQ(l.quantidade, un)}).` };
    case 'conjunto': return { cor: AZUL, texto: `Recebida em ${datas} num recebimento que cita mais de uma NF (${recs.map((r) => r.documento).join(', ')}): conferir a soma.` };
    case 'unidade': return { cor: CINZA, texto: `Recebida em ${datas}, mas em unidade que não se compara com a da nota (nota ${fmtQ(l.quantidade, un)}, recebido ${fmtQ(l.recebido)}). Conferir à mão.` };
    case 'nao_insumo': if (l.marcada) return { cor: CINZA, texto: `Marcada como não é insumo por ${l.marcada.por || '–'} em ${fmtHora(l.marcada.em)}: “${l.marcada.motivo}”. Sem a marcação, a conferência daria: ${SIT[l.situacao_calculada]?.nome || l.situacao_calculada}.` };
      return { cor: CINZA, texto: `A nota foi lançada na SSCrop como despesa de ${(l.despesa?.tipos || []).join(', ') || 'outro tipo'}, que não é insumo: não se espera entrada no estoque.` };
    default: return { cor: CINZA, texto: `CFOP ${l.cfop || '–'}: ${l.natureza}${l.natureza === 'Devolução' ? ' (o fornecedor devolvendo mercadoria que recebeu da fazenda)' : ''}. Não é nota de compra: não se espera entrada no estoque e fica fora dos totais.` };
  }
}

// ---------- dossiê da nota (painel lateral)
function Dossie({ l, compras, aoFechar, aoAnterior, aoProxima, posicao, aoFornecedor, podeClassificar, aoClassificar }) {
  useEffect(() => {
    const tecla = (e) => { if (e.key === 'Escape') aoFechar(); if (e.key === 'ArrowLeft' && aoAnterior) aoAnterior(); if (e.key === 'ArrowRight' && aoProxima) aoProxima(); };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [aoFechar, aoAnterior, aoProxima]);
  const [copiou, setCopiou] = useState(false);
  const [motivo, setMotivo] = useState(null); // null = fechado; texto = escrevendo o motivo
  const [salvando, setSalvando] = useState(false);
  const [erroCl, setErroCl] = useState('');
  useEffect(() => { setMotivo(null); setErroCl(''); }, [l.chave]);
  const classificar = async (classificacao, mot) => {
    setSalvando(true); setErroCl('');
    try { await aoClassificar(l.chave, classificacao, mot); setMotivo(null); } catch (e) { setErroCl(e.message); } finally { setSalvando(false); }
  };
  const c = conclusao(l);
  const sit = sitDa(l);
  const secao = (titulo, conteudo) => (
    <div style={{ marginTop: 22 }}>
      <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.07em', textTransform: 'uppercase', color: COR.suave, marginBottom: 8 }}>{titulo}</div>
      {conteudo}
    </div>
  );
  const campo = (rot, val) => <div><div style={{ fontSize: 12, color: COR.suave }}>{rot}</div><div style={{ fontSize: 14, marginTop: 2 }}>{val || '–'}</div></div>;
  const th = { ...s.th, padding: '6px 8px' };
  const td = { ...s.td, padding: '8px', fontSize: 13 };
  const doPedido = compras.filter((x) => (l.recebimentos || []).some((r) => r.pedido && String(r.pedido) === String(x.documento)));
  const mesmoInsumo = doPedido.filter((x) => (l.recebimentos || []).some((r) => r.insumo === x.insumo));
  const compra = mesmoInsumo.length ? mesmoInsumo : doPedido;
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 50, display: 'flex', justifyContent: 'flex-end', background: 'rgba(20,30,20,0.25)' }} onMouseDown={(e) => { if (e.target === e.currentTarget) aoFechar(); }}>
      <aside role="dialog" aria-label={`NF ${l.numero}`} style={{ width: 'min(720px, 100%)', height: '100%', overflowY: 'auto', background: '#fff', boxShadow: '-10px 0 40px rgba(0,0,0,0.15)', padding: '22px 28px 40px', boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button type="button" style={{ ...s.botaoSec, padding: '6px 12px', opacity: aoAnterior ? 1 : 0.4 }} disabled={!aoAnterior} onClick={aoAnterior} title="Nota anterior (←)">‹</button>
            <button type="button" style={{ ...s.botaoSec, padding: '6px 12px', opacity: aoProxima ? 1 : 0.4 }} disabled={!aoProxima} onClick={aoProxima} title="Próxima nota (→)">›</button>
            <span style={{ fontSize: 12, color: COR.suave, marginLeft: 6 }}>{posicao}</span>
          </div>
          <button type="button" onClick={aoFechar} title="Fechar (Esc)" style={{ all: 'unset', cursor: 'pointer', fontSize: 24, color: COR.suave, padding: '0 6px' }}>×</button>
        </div>
        <div style={{ marginTop: 14 }}>
          <Selo sit={sit} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', margin: '10px 0 2px' }}>
            <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>NF {l.numero}{l.serie ? `-${l.serie}` : ''}</h2>
            <Danfe chave={l.chave} grande />
          </div>
          <div style={{ fontSize: 14 }}><Link aoClicar={() => aoFornecedor(l.doc)} titulo="Ver só este fornecedor">{l.fornecedor}</Link> <span style={{ color: COR.suave }}>· {fmtDoc(l.emitente_doc || l.doc)}</span></div>
          {l.nome_sscrop && l.nome_sscrop.toUpperCase() !== String(l.fornecedor).toUpperCase() && <div style={{ fontSize: 12, color: COR.suave, marginTop: 2 }}>Na SSCrop o mesmo CNPJ está como <b>{l.nome_sscrop}</b></div>}
        </div>

        <div style={{ marginTop: 16, padding: '14px 16px', borderRadius: 12, background: SIT[sit]?.fundo || '#f4f4f4', borderLeft: `4px solid ${c.cor}`, fontSize: 14, lineHeight: 1.5 }}>
          <b style={{ color: c.cor }}>Conclusão.</b> {c.texto}
        </div>
        {l.compra && l.parece_insumo === false && !l.marcada && l.situacao !== 'nao_insumo' && (
          <div style={{ marginTop: 8, fontSize: 13, color: CINZA }}>Nenhum produto da nota aparece no cadastro de insumos da SSCrop: pode não ser insumo (peça, utensílio, material). Confira e, se for o caso, marque abaixo.</div>
        )}
        {l.compra && podeClassificar && (
          <div style={{ marginTop: 10 }}>
            {l.marcada ? (
              <button type="button" style={{ ...s.botaoSec, padding: '6px 14px' }} disabled={salvando} onClick={() => classificar('desfeita', '')}>Desfazer “não é insumo”</button>
            ) : motivo == null ? (
              <button type="button" style={{ ...s.botaoSec, padding: '6px 14px' }} onClick={() => setMotivo('')}>Marcar como “não é insumo”…</button>
            ) : (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <input autoFocus style={{ ...s.select, flex: 1, minWidth: 260 }} placeholder="Por quê? (ex.: utensílio de laboratório, peça de pulverizador)" value={motivo}
                  onChange={(e) => setMotivo(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && motivo.trim().length >= 3) classificar('nao_insumo', motivo); if (e.key === 'Escape') setMotivo(null); }} />
                <button type="button" style={{ ...s.botao, padding: '8px 14px' }} disabled={salvando || motivo.trim().length < 3} onClick={() => classificar('nao_insumo', motivo)}>Salvar</button>
                <button type="button" style={{ ...s.botaoSec, padding: '8px 14px' }} onClick={() => setMotivo(null)}>Cancelar</button>
              </div>
            )}
            {erroCl && <div style={{ ...s.erro, marginTop: 8 }}>{erroCl}</div>}
          </div>
        )}
        {l.historico?.length > 0 && (
          <div style={{ marginTop: 10, fontSize: 12.5, color: COR.suave }}>
            {l.historico.map((h, k) => (
              <div key={k}>{fmtHora(h.em)} · {h.por || '–'} · {h.classificacao === 'nao_insumo' ? <>marcou “não é insumo”: {h.motivo}</> : 'desfez a marcação'}</div>
            ))}
          </div>
        )}

        {secao('Nota fiscal', (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 14 }}>
            {campo('Emissão', <>{fmtData(l.emissao)} {sit === 'sem_recebimento' && <Dias d={l.dias} />}</>)}
            {campo('Valor', <b>{fmtMoeda(l.valor, 'R$')}</b>)}
            {campo('Quantidade', fmtQ(l.quantidade, l.unidade))}
            {campo('Destinatário', l.destinatario)}
            {campo('CFOP', <span title={l.natureza}>{l.cfop || '–'} · {String(l.natureza || '').split(' (')[0]}</span>)}
            {campo('Despesa na SSCrop', l.despesa ? (l.despesa.insumo ? <span style={{ color: COR.verdeForte }}>lançada como insumo</span> : `lançada como ${l.despesa.tipos.join(', ')}`) : <span style={{ color: COR.suave }}>não lançada pela nota</span>)}
            {l.chave_acesso && (
              <div style={{ gridColumn: '1 / -1' }}>
                <div style={{ fontSize: 12, color: COR.suave }}>Chave de acesso</div>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 2 }}>
                  <code style={{ fontSize: 12.5, background: '#f4f7f4', padding: '4px 8px', borderRadius: 6, wordBreak: 'break-all' }}>{l.chave_acesso}</code>
                  <Link aoClicar={() => { navigator.clipboard?.writeText(l.chave_acesso); setCopiou(true); setTimeout(() => setCopiou(false), 1500); }}>{copiou ? 'copiada ✓' : 'copiar'}</Link>
                  <a href="https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx?tipoConsulta=resumo&tipoConteudo=7PhJ+gAVw2g=" target="_blank" rel="noreferrer" style={{ color: AZUL, fontWeight: 600, fontSize: 14 }}>consultar na SEFAZ ↗</a>
                </div>
              </div>
            )}
          </div>
        ))}

        {secao(`Itens da nota (${l.itens?.length || 0})`, (
          <table style={s.tabela}><thead><tr><th style={th}>Produto</th><th style={th}>CFOP</th><th style={{ ...th, textAlign: 'right' }}>Quantidade</th><th style={{ ...th, textAlign: 'right' }}>Valor</th></tr></thead>
            <tbody>{(l.itens || []).map((i, k) => (
              <tr key={k}><td style={td}>{i.descricao}</td><td style={td}>{i.cfop || '–'}</td><td style={{ ...td, ...s.num }}>{fmtQ(i.quantidade, String(i.unidade || '').toLowerCase())}</td><td style={{ ...td, ...s.num }}>{i.valor == null ? '–' : fmtMoeda(i.valor, 'R$')}</td></tr>
            ))}</tbody></table>
        ))}

        {secao(`Recebimentos ligados na SSCrop (${l.recebimentos?.length || 0})`, (l.recebimentos?.length ? (
          <table style={s.tabela}><thead><tr><th style={th}>Data</th><th style={th}>Documento</th><th style={th}>Insumo · ponto de estoque</th><th style={{ ...th, textAlign: 'right' }}>Quantidade</th><th style={th}>Ligado por</th></tr></thead>
            <tbody>{l.recebimentos.map((r) => (
              <tr key={r.id}>
                <td style={td}>{fmtData(r.data)}</td>
                <td style={td}>{r.documento || '–'}{r.pedido && <div style={{ fontSize: 11, color: COR.suave }}>pedido {r.pedido}</div>}</td>
                <td style={td}>{r.insumo || '–'}<div style={{ fontSize: 11, color: COR.suave }}>{[r.ponto_estoque, r.safra].filter(Boolean).join(' · ')}</div></td>
                <td style={{ ...td, ...s.num, fontWeight: 700 }}>{fmtQ(r.quantidade)}</td>
                <td style={{ ...td, fontSize: 12 }}>{r.como === 'nf' ? <span style={{ color: COR.verdeForte }}>nº da NF / despesa da nota</span>
                  : r.como === 'quantidade' ? <span style={{ color: AZUL }}>mesma quantidade</span> : <span style={{ color: AZUL }}>saldo do pedido</span>}</td>
              </tr>
            ))}</tbody></table>
        ) : <div style={{ fontSize: 14, color: COR.vermelho, fontWeight: 600 }}>Nenhum.</div>))}

        {compra.length > 0 && secao('Pedido de compra na SSCrop', compra.map((x) => (
          <div key={x.id} style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, padding: '10px 12px', border: `1px solid ${COR.linha}`, borderRadius: 10, marginBottom: 8 }}>
            {campo('Pedido', `${x.documento || '–'} · ${fmtData(x.data)}`)}{campo('Insumo', x.insumo)}
            {campo('Comprado × recebido', `${fmtQ(x.comprado)} × ${fmtQ(x.recebido)}`)}{campo('Saldo a receber', <b style={{ color: x.saldo > 0.5 ? AMBAR : COR.verdeForte }}>{fmtQ(x.saldo)}</b>)}
          </div>
        )))}
      </aside>
    </div>
  );
}

// ---------- ficha do recebimento sem nota (painel lateral)
const VERDE_SSCROP = '#0f3d2e';
const FORMA = {
  pedido: { nome: 'Pelo nº do pedido', cor: AZUL, fundo: '#e6efff' },
  nota: { nome: 'Por nota fiscal', cor: '#7a2fc0', fundo: '#f3e8ff' },
  outro: { nome: 'Outro documento', cor: AMBAR, fundo: '#fff3d6' },
  sem_documento: { nome: 'Sem documento', cor: COR.vermelho, fundo: '#fdecea' },
};
function conclusaoRecebimento(r) {
  const doc = `${r.documento_tipo ? `${r.documento_tipo} ` : ''}${r.documento || ''}`.trim();
  const base = `Entrada de ${fmtQ(r.quantidade)} de ${r.insumo || 'insumo'} em ${fmtData(r.data)} (${r.ponto_estoque || 'ponto de estoque não informado'})`;
  if (r.forma === 'pedido') return `${base}, lançada pelo nº do pedido ${r.pedido}, sem citar nota fiscal. Nenhuma nota do fornecedor foi ligada a ela (nem pela quantidade nem pelo saldo do pedido): pedir a NF ao fornecedor ou conferir com o almoxarifado.`;
  if (r.forma === 'sem_documento') return `${base}, sem documento nenhum. Não dá para saber de que nota é: conferir com o almoxarifado.`;
  if (r.forma === 'outro') return `${base}, lançada por ${doc}, não por nota fiscal. Conferir se houve nota (empréstimo, transferência, devolução?).`;
  const cit = r.notas_citadas || [];
  const mesmo = cit.filter((n) => n.mesmo_fornecedor);
  const outros = cit.filter((n) => !n.mesmo_fornecedor);
  if (mesmo.length) return `${base}, citando a NF ${r.documento}. A nota é deste fornecedor (emitida em ${mesmo.map((n) => fmtData(n.emissao)).join(', ')}), mas não foi ligada: fora do período consultado, ou o recebimento não bate com ela. Abra a nota abaixo.`;
  if (outros.length) return `${base}, citando a NF ${r.documento}. Essa NF está no receptor, mas emitida por ${outros.map((n) => n.emitente).join(', ')}, não por este fornecedor: o recebimento pode ter sido lançado no pedido errado ou com o nº errado.`;
  return `${base}, citando a NF ${r.documento}, que não está no receptor de notas da fazenda: a nota pode ter sido emitida contra outro CNPJ, estar com outro número ou não existir.`;
}
/** O que não bate entre o recebimento, o lançamento da compra na SSCrop e as notas do receptor. */
function divergencias(r, lanc) {
  const ds = [];
  const hoje = new Date().toLocaleDateString('sv-SE');
  const ano = Number(String(r.data || '').slice(0, 4));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.data || '')) || ano < 2000) ds.push({ forte: true, texto: `Data do recebimento inválida (${r.data || 'vazia'}): erro de digitação na SSCrop.` });
  else if (r.data > hoje) ds.push({ forte: true, texto: `Data do recebimento no futuro: ${fmtData(r.data)}.` });
  const semNotaNoReceptor = r.forma === 'pedido' || r.forma === 'sem_documento' || r.forma === 'outro' || (r.forma === 'nota' && !r.notas_citadas?.length);
  if (lanc) {
    const dl = lanc.data; const dias = dl && /^\d{4}/.test(String(r.data)) ? Math.round((Date.parse(r.data) - Date.parse(dl)) / 864e5) : null;
    if (dias != null && dias > 365) ds.push({ texto: `Recebimento ${dias} dias depois do lançamento da compra (${fmtData(dl)}).` });
    if (dias != null && dias < -60) ds.push({ texto: `Recebimento ${-dias} dias antes do lançamento da compra (${fmtData(dl)}).` });
    const moeda = lanc.cotacao > 1 ? 'US$' : 'R$';
    const pago = lanc.parcelas.filter((x) => x.pago).reduce((a, x) => a + (x.valor_pago ?? x.valor ?? 0), 0);
    if (pago > 0 && semNotaNoReceptor) ds.push({ forte: true, texto: `Despesa paga (${fmtMoeda(pago, moeda)}) sem a nota fiscal no receptor.` });
    if (!lanc.nota && /nota|nf/i.test(String(lanc.doc_tipo || ''))) ds.push({ texto: `Lançamento com documento ${lanc.doc_tipo} ${lanc.doc_numero || ''}, mas sem NF-e vinculada na SSCrop.` });
    if (/lan[cç]amento antes/i.test(String(lanc.observacao || ''))) ds.push({ texto: 'A data do lançamento foi alterada (ver a observação).' });
    for (const it of lanc.itens) {
      if (it.recebido - it.quantidade > 0.5) ds.push({ forte: true, texto: `${it.insumo}: recebido ${fmtQ(it.recebido)}, mais que o comprado (${fmtQ(it.quantidade)}).` });
      else if (!it.recebimentos.length && it.insumo_sistema) ds.push({ texto: `${it.insumo} (${fmtQ(it.quantidade)}) está no mesmo lançamento e não tem recebimento.` });
    }
    if (r.item_comprado != null && lanc.itens.every((it) => String(it.id) !== String(r.item_id))) ds.push({ texto: 'O item deste recebimento não está mais no lançamento (excluído ou alterado).' });
  }
  if (r.quantidade_origem != null && Math.abs(r.quantidade_origem - r.quantidade) > 0.5) ds.push({ texto: `Quantidade na origem (${fmtQ(r.quantidade_origem)}) diferente da recebida (${fmtQ(r.quantidade)}).` });
  return ds;
}
function FichaRecebimento({ r, compra, aoFechar, aoAnterior, aoProxima, posicao, aoFornecedor, aoAbrirNota, notaNoPainel }) {
  useEffect(() => {
    const tecla = (e) => { if (e.key === 'Escape') aoFechar(); if (e.key === 'ArrowLeft' && aoAnterior) aoAnterior(); if (e.key === 'ArrowRight' && aoProxima) aoProxima(); };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [aoFechar, aoAnterior, aoProxima]);
  const f = FORMA[r.forma] || FORMA.outro;
  const [lanc, setLanc] = useState(null);
  const [erroLanc, setErroLanc] = useState('');
  useEffect(() => {
    setLanc(null); setErroLanc('');
    if (!r.lancamento_id) return undefined;
    let vivo = true;
    pedir(`/auditoria/insumos/lancamento/${r.lancamento_id}`).then((x) => { if (vivo) setLanc(x); }).catch((e) => { if (vivo) setErroLanc(e.message); });
    return () => { vivo = false; };
  }, [r.lancamento_id]);
  const secao = (titulo, conteudo) => (
    <div style={{ marginTop: 22 }}>
      <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.07em', textTransform: 'uppercase', color: COR.suave, marginBottom: 8 }}>{titulo}</div>
      {conteudo}
    </div>
  );
  const campo = (rot, val) => <div><div style={{ fontSize: 12, color: COR.suave }}>{rot}</div><div style={{ fontSize: 14, marginTop: 2 }}>{val ?? '–'}</div></div>;
  const th = { ...s.th, padding: '6px 8px' };
  const td = { ...s.td, padding: '8px', fontSize: 13 };
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 50, display: 'flex', justifyContent: 'flex-end', background: 'rgba(20,30,20,0.25)' }} onMouseDown={(e) => { if (e.target === e.currentTarget) aoFechar(); }}>
      <aside role="dialog" aria-label="Recebimento sem nota" style={{ width: 'min(720px, 100%)', height: '100%', overflowY: 'auto', background: '#fff', boxShadow: '-10px 0 40px rgba(0,0,0,0.15)', padding: '22px 28px 40px', boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button type="button" style={{ ...s.botaoSec, padding: '6px 12px', opacity: aoAnterior ? 1 : 0.4 }} disabled={!aoAnterior} onClick={aoAnterior} title="Anterior (←)">‹</button>
            <button type="button" style={{ ...s.botaoSec, padding: '6px 12px', opacity: aoProxima ? 1 : 0.4 }} disabled={!aoProxima} onClick={aoProxima} title="Próximo (→)">›</button>
            <span style={{ fontSize: 12, color: COR.suave, marginLeft: 6 }}>{posicao}</span>
          </div>
          <button type="button" onClick={aoFechar} title="Fechar (Esc)" style={{ all: 'unset', cursor: 'pointer', fontSize: 24, color: COR.suave, padding: '0 6px' }}>×</button>
        </div>
        <div style={{ marginTop: 14 }}>
          <Selo sit="sem_nota" /> <span style={{ marginLeft: 6, padding: '3px 10px', borderRadius: 999, fontSize: 12, fontWeight: 700, color: f.cor, border: `1px solid ${f.cor}` }}>{f.nome}</span>
          <h2 style={{ margin: '10px 0 2px', fontSize: 22, fontWeight: 800 }}>Recebimento {r.documento || 'sem documento'}</h2>
          <div style={{ fontSize: 14 }}><Link aoClicar={() => aoFornecedor(r.doc)} titulo="Ver só este fornecedor">{r.fornecedor_nota}</Link> <span style={{ color: COR.suave }}>· {fmtDoc(r.pessoa_doc || r.doc)}</span></div>
        </div>
        {/* o lançamento na SSCrop, em destaque */}
        <div style={{ marginTop: 16, borderRadius: 14, overflow: 'hidden', border: `2px solid ${VERDE_SSCROP}`, boxShadow: '0 6px 18px rgba(15,61,46,0.12)' }}>
          <div style={{ background: VERDE_SSCROP, color: '#fff', padding: '10px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.08em' }}>SSCROP · RECEBIMENTO DE INSUMO</span>
            <span style={{ fontSize: 12, opacity: 0.85 }}>nº {r.id}</span>
          </div>
          <div style={{ background: f.fundo, color: f.cor, padding: '12px 16px', fontSize: 18, fontWeight: 800, borderBottom: `1px solid ${COR.linha}` }}>
            {r.forma === 'pedido' ? <>Lançado pelo nº do pedido <span style={{ textDecoration: 'underline' }}>{r.pedido}</span></>
              : r.forma === 'nota' ? <>Lançado pela NF <span style={{ textDecoration: 'underline' }}>{r.documento}</span>{r.notas_citadas?.length ? (r.notas_citadas.some((n) => n.mesmo_fornecedor) ? ' · nota do fornecedor, não ligada' : ' · NF de outro emitente') : ' · NF fora do receptor'}</>
              : r.forma === 'sem_documento' ? 'Lançado sem documento'
              : <>Lançado por {r.documento_tipo || 'documento'} <span style={{ textDecoration: 'underline' }}>{r.documento}</span></>}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'auto auto auto 1fr', background: '#fff' }}>
            {[
              ['Data', fmtData(r.data)],
              ['Documento', <>{r.documento || '–'}<div style={{ fontSize: 12, fontWeight: 600, color: COR.suave }}>{r.documento_tipo || ''}</div></>],
              ['Quantidade', fmtQ(r.quantidade)],
              ['Insumo', <span style={{ fontSize: 15 }}>{r.insumo || '–'}</span>],
            ].map(([rot, val], k) => (
              <div key={rot} style={{ padding: '12px 16px', borderLeft: k ? `1px solid ${COR.linha}` : 'none' }}>
                <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: COR.suave }}>{rot}</div>
                <div style={{ fontSize: 19, fontWeight: 800, marginTop: 4, lineHeight: 1.2, whiteSpace: rot === 'Insumo' ? 'normal' : 'nowrap' }}>{val}</div>
              </div>
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, padding: '12px 16px', background: '#f7faf8', borderTop: `1px solid ${COR.linha}` }}>
            {campo('Ponto de estoque', r.ponto_estoque)}
            {campo('Fazenda · safra', [r.fazenda, r.safra].filter(Boolean).join(' · ') || '–')}
            {campo('Quantidade na origem', r.quantidade_origem == null ? '–' : fmtQ(r.quantidade_origem))}
            {campo('Placa', r.placa || '–')}
            {campo('Frete', r.frete ? fmtMoeda(r.frete, 'R$') : '–')}
            {campo('Valor da NF informado', r.valor_nf ? fmtMoeda(r.valor_nf, 'R$') : '–')}
          </div>
        </div>

        <div style={{ marginTop: 14, padding: '14px 16px', borderRadius: 12, background: SIT.sem_nota.fundo, borderLeft: `4px solid ${SIT.sem_nota.cor}`, fontSize: 14, lineHeight: 1.5 }}>
          <b style={{ color: SIT.sem_nota.cor }}>Conclusão.</b> {conclusaoRecebimento(r)}
        </div>

        {/* divergências entre o recebimento, o lançamento da compra e as notas */}
        {(() => {
          const ds = divergencias(r, lanc);
          if (!ds.length) return null;
          return (
            <div style={{ marginTop: 14, padding: '12px 16px', borderRadius: 12, background: '#fff3d6', border: `1px solid #f0c36a` }}>
              <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.07em', color: AMBAR, marginBottom: 6 }}>DIVERGÊNCIAS ({ds.length})</div>
              {ds.map((d, k) => <div key={k} style={{ fontSize: 14, lineHeight: 1.45, padding: '3px 0', color: d.forte ? COR.vermelho : COR.texto, fontWeight: d.forte ? 700 : 400 }}>• {d.texto}</div>)}
            </div>
          );
        })()}

        {/* o lançamento da compra na SSCrop, como está lá */}
        {r.lancamento_id ? (
          <div style={{ marginTop: 16, borderRadius: 14, overflow: 'hidden', border: `1px solid ${COR.borda}` }}>
            <div style={{ background: '#e8f0ec', color: VERDE_SSCROP, padding: '8px 16px', display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.08em' }}>SSCROP · LANÇAMENTO DA COMPRA {lanc?.doc_numero || r.pedido || ''}</span>
              <span style={{ fontSize: 12 }}>{lanc?.doc_tipo || r.pedido_tipo || ''} · lançamento {r.lancamento_id}</span>
            </div>
            {!lanc ? <div style={{ padding: '12px 16px', fontSize: 13, color: COR.suave }}>{erroLanc || 'Carregando o lançamento…'}</div> : (() => {
              const moeda = lanc.cotacao > 1 ? 'US$' : 'R$';
              const pagas = lanc.parcelas.filter((x) => x.pago);
              const status = !lanc.parcelas.length ? '–' : pagas.length === lanc.parcelas.length ? 'Pago' : pagas.length ? `Pago em parte (${pagas.length} de ${lanc.parcelas.length})` : 'Em aberto';
              const th = { ...s.th, padding: '6px 8px' };
              const td = { ...s.td, padding: '8px', fontSize: 13 };
              return (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, padding: '12px 16px' }}>
                    {campo('Data do lançamento', <b>{fmtData(lanc.data)}</b>)}
                    {campo('Safra · fazenda', [lanc.safra, lanc.fazenda].filter(Boolean).join(' · ') || '–')}
                    {campo('Total', <b>{fmtMoeda(lanc.valor_itens, moeda)}</b>)}
                    {campo('Pagamento', <b style={{ color: status === 'Pago' ? COR.verdeForte : status === 'Em aberto' ? AMBAR : COR.texto }}>{status}</b>)}
                    {campo('Pessoa', lanc.pessoa)}
                    {campo('Documento', `${lanc.doc_tipo || ''} ${lanc.doc_numero || ''}`.trim() || '–')}
                    <div style={{ gridColumn: 'span 2' }}>{campo('NF-e vinculada', lanc.nota ? <>{`NF ${lanc.nota.numero} · ${fmtData(lanc.nota.emissao)} · ${fmtMoeda(Number(lanc.nota.valor_total), 'R$')}`}<Danfe chave={lanc.nota.chave} /></> : <span style={{ color: COR.vermelho, fontWeight: 700 }}>nenhuma</span>)}</div>
                  </div>
                  <div style={{ padding: '0 16px 12px', overflowX: 'auto' }}>
                    <table style={s.tabela}><thead><tr><th style={th}>Item</th><th style={{ ...th, textAlign: 'right' }}>Quantidade × unitário</th><th style={{ ...th, textAlign: 'right' }}>Valor</th><th style={{ ...th, textAlign: 'right' }}>Recebido</th><th style={th}>Recebimentos</th></tr></thead>
                      <tbody>{lanc.itens.map((it) => {
                        const este = String(it.id) === String(r.item_id);
                        return (
                          <tr key={it.id} style={{ background: este ? '#f3e8ff' : undefined }}>
                            <td style={{ ...td, fontWeight: este ? 800 : 600 }}>{it.insumo}{este && <div style={{ fontSize: 11, color: '#7a2fc0' }}>← este recebimento</div>}</td>
                            <td style={{ ...td, ...s.num }}>{fmtQ(it.quantidade)} × {it.quantidade ? fmtMoeda(it.valor / it.quantidade, moeda) : '–'}</td>
                            <td style={{ ...td, ...s.num }}>{fmtMoeda(it.valor, moeda)}</td>
                            <td style={{ ...td, ...s.num, fontWeight: 700, color: it.recebido - it.quantidade > 0.5 ? COR.vermelho : it.quantidade - it.recebido > 0.5 ? AMBAR : COR.verdeForte }}>{fmtQ(it.recebido)}</td>
                            <td style={{ ...td, fontSize: 12 }}>{it.recebimentos.length ? it.recebimentos.map((x) => <div key={x.id}>{fmtData(x.data)} · {x.documento || 's/ doc'} · {fmtQ(x.quantidade)}</div>) : <span style={{ color: AMBAR }}>nenhum</span>}</td>
                          </tr>
                        );
                      })}</tbody></table>
                  </div>
                  {lanc.parcelas.length > 0 && (
                    <div style={{ padding: '0 16px 12px', fontSize: 13 }}>
                      <span style={{ color: COR.suave }}>Parcelas: </span>
                      {lanc.parcelas.map((x, k) => <span key={k} style={{ marginRight: 12 }}>{fmtData(x.vencimento)} {fmtMoeda(x.valor, moeda)} <b style={{ color: x.pago ? COR.verdeForte : AMBAR }}>{x.pago ? `pago${x.data_baixa ? ` em ${fmtData(x.data_baixa)}` : ''}` : 'em aberto'}</b></span>)}
                    </div>
                  )}
                  {lanc.observacao && <div style={{ padding: '0 16px 14px' }}>{campo('Observação do lançamento', <span style={{ whiteSpace: 'pre-wrap' }}>{lanc.observacao}</span>)}</div>}
                </>
              );
            })()}
          </div>
        ) : <div style={{ marginTop: 16, fontSize: 14, color: COR.vermelho }}>Recebimento sem item de compra ligado.</div>}

        {r.forma === 'nota' && secao(`Nota citada no receptor (${r.notas_citadas?.length || 0})`, r.notas_citadas?.length ? (
          <table style={s.tabela}><thead><tr><th style={th}>NF</th><th style={th}>Emissão</th><th style={th}>Emitente</th><th style={th}>Destinatário</th><th style={{ ...th, textAlign: 'right' }}>Valor</th></tr></thead>
            <tbody>{r.notas_citadas.map((n) => (
              <tr key={n.chave}>
                <td style={{ ...td, whiteSpace: 'nowrap' }}>{notaNoPainel(n.chave) ? <Link forte aoClicar={() => aoAbrirNota(n.chave)}>{n.numero}</Link> : n.numero}{n.serie ? `-${n.serie}` : ''}<Danfe chave={n.chave} /></td>
                <td style={td}>{fmtData(n.emissao)}</td>
                <td style={td}>{n.emitente}<div style={{ fontSize: 11, color: n.mesmo_fornecedor ? COR.verdeForte : COR.vermelho, fontWeight: 700 }}>{fmtDoc(n.emitente_doc)} · {n.mesmo_fornecedor && r.pessoa_doc && n.emitente_doc !== r.pessoa_doc ? 'filial do mesmo fornecedor' : n.mesmo_fornecedor ? 'mesmo fornecedor' : 'outro emitente'}</div></td>
                <td style={td}>{n.destinatario}</td>
                <td style={{ ...td, ...s.num }}>{fmtMoeda(n.valor, 'R$')}</td>
              </tr>
            ))}</tbody></table>
        ) : <div style={{ fontSize: 14, color: COR.vermelho, fontWeight: 600 }}>Nenhuma nota com esse número no receptor.</div>)}
      </aside>
    </div>
  );
}

// ---------- busca de fornecedor
function EscolherFornecedor({ lista, doc, aoEscolher }) {
  const [texto, setTexto] = useState('');
  const [aberto, setAberto] = useState(false);
  const caixa = useRef(null);
  useEffect(() => {
    const fora = (e) => { if (caixa.current && !caixa.current.contains(e.target)) setAberto(false); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, []);
  const atual = lista.find((f) => f.doc === doc);
  const achados = useMemo(() => {
    const p = semAcento(texto).split(/\s+/).filter(Boolean);
    const dig = texto.replace(/\D/g, '');
    return lista.filter((f) => (!p.length || p.every((x) => semAcento(`${f.fornecedor} ${f.nome_sscrop || ''}`).includes(x))) || (dig.length >= 3 && (f.cnpjs || [f.doc]).some((c) => c.includes(dig)))).slice(0, 50);
  }, [lista, texto]);
  return (
    <div ref={caixa} style={{ position: 'relative' }}>
      <input style={{ ...s.select, width: 380 }} placeholder="Todos os fornecedores (digite nome ou CNPJ)"
        value={aberto ? texto : atual ? atual.fornecedor : ''} onFocus={() => { setAberto(true); setTexto(''); }} onChange={(e) => setTexto(e.target.value)} />
      {aberto && (
        <div style={{ position: 'absolute', zIndex: 30, top: 48, left: 0, width: 560, maxHeight: 420, overflowY: 'auto', background: '#fff', border: `1px solid ${COR.borda}`, borderRadius: 12, boxShadow: '0 12px 30px rgba(0,0,0,0.12)', textTransform: 'none', letterSpacing: 0, color: COR.texto, fontWeight: 400 }}>
          <button type="button" onClick={() => { aoEscolher(''); setAberto(false); }} style={{ all: 'unset', boxSizing: 'border-box', display: 'block', width: '100%', padding: '10px 14px', cursor: 'pointer', borderBottom: `1px solid ${COR.linha}`, fontWeight: 700 }}>Todos os fornecedores</button>
          {achados.map((f) => (
            <button key={f.doc} type="button" onClick={() => { aoEscolher(f.doc); setAberto(false); }}
              style={{ all: 'unset', boxSizing: 'border-box', display: 'block', width: '100%', padding: '9px 14px', cursor: 'pointer', borderBottom: `1px solid ${COR.linha}`, background: f.doc === doc ? COR.verdeClaro : '#fff' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                <b style={{ fontSize: 14 }}>{f.fornecedor}</b>
                {f.sem_recebimento > 0 && <span style={{ fontSize: 12, fontWeight: 700, color: COR.vermelho, whiteSpace: 'nowrap' }}>{f.sem_recebimento} sem recebimento</span>}
              </div>
              <div style={{ fontSize: 12, color: COR.suave, marginTop: 2 }}>{(f.cnpjs?.length ? f.cnpjs : [f.doc]).map(fmtDoc).join(', ')}{f.nome_sscrop ? ` · na SSCrop: ${f.nome_sscrop}` : ''} · {f.notas} nota(s)</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- planilha
function baixarCsv(linhas, semNota, nome) {
  const l = [['Situação', 'NF', 'Emissão', 'Fornecedor', 'CNPJ', 'Produto', 'CFOP', 'Qtd nota', 'Unid.', 'Recebido', 'Diferença', 'Recebimentos (data · documento · pedido)', 'Valor da nota', 'Despesa na SSCrop', 'Chave de acesso', 'Conclusão']];
  for (const x of linhas) {
    l.push([SIT[sitDa(x)]?.nome, x.numero, x.emissao, x.fornecedor, fmtDoc(x.emitente_doc || x.doc), x.produtos.join(' / '), x.cfop, x.quantidade, x.unidade, x.recebido ?? '', x.diferenca ?? '',
      (x.recebimentos || []).map((r) => `${r.data} · ${r.documento || ''}${r.pedido ? ` · pedido ${r.pedido}` : ''}`).join(' | '), x.valor,
      x.despesa ? (x.despesa.insumo ? 'insumo' : x.despesa.tipos.join(', ')) : 'não lançada', x.chave_acesso || '', conclusao(x).texto]);
  }
  for (const r of semNota) l.push(['Recebido sem nota', '', r.data, r.fornecedor_nota, fmtDoc(r.pessoa_doc || r.doc), r.insumo, '', '', '', r.quantidade, '', `${r.data} · ${r.documento || ''}`, '', '', '', '']);
  const num = (v) => (typeof v === 'number' ? String(v).replace('.', ',') : v);
  const csv = l.map((r) => r.map((v) => `"${String(num(v) ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
  a.download = `auditoria-insumos-${nome}.csv`;
  a.click();
}

// ---------- tela
function AuditoriaNotas({ sync, abas }) {
  const inicial = useMemo(lerUrl, []);
  const [safras, setSafras] = useState(null);
  const [safra, setSafra] = useState(inicial.safra); // null = ainda não carregou (abre na atual)
  const [doc, setDoc] = useState(inicial.doc);
  const [sit, setSit] = useState(inicial.sit);
  const [busca, setBusca] = useState(inicial.q);
  const [nf, setNf] = useState(inicial.nf);
  const [rec, setRec] = useState(inicial.rec);
  const [painel, setPainel] = useState(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [mostrarOutros, setMostrarOutros] = useState(false);
  const [mostrarPedidos, setMostrarPedidos] = useState(false);
  const [recarga, setRecarga] = useState(0);
  // escolher um fornecedor mostra todas as notas dele (recebida ou não); voltar para todos volta ao alerta
  const escolherForn = (d) => { setDoc(d); setNf(''); setSit(d ? 'todas' : 'sem_recebimento'); };

  // safras (e a atual)
  useEffect(() => {
    pedir('/auditoria/insumos/fornecedores').then((r) => {
      setSafras(r.safras);
      setSafra((a) => (a == null ? r.safra_atual || 'todas' : a));
    }).catch((e) => { setErro(e.message); setSafras([]); setSafra((a) => a ?? 'todas'); });
  }, []);
  const periodo = useMemo(() => {
    const x = (safras || []).find((y) => String(y.id) === String(safra));
    return x ? { de: x.de, ate: x.ate, nome: x.nome } : { de: '', ate: '', nome: 'Todas as safras' };
  }, [safras, safra]);

  // painel
  useEffect(() => {
    if (safra == null || !safras) return;
    setCarregando(true); setErro('');
    const q = new URLSearchParams({ ...(periodo.de ? { de: periodo.de } : {}), ...(periodo.ate ? { ate: periodo.ate } : {}) });
    pedir(`/auditoria/insumos/painel?${q}`).then(setPainel).catch((e) => setErro(e.message)).finally(() => setCarregando(false));
  }, [periodo.de, periodo.ate, safras, safra == null, sync.ultima, recarga]);

  useEffect(() => { if (safra != null) gravarUrl({ safra, doc, sit: sit === 'sem_recebimento' ? '' : sit, q: busca, nf, rec }); }, [safra, doc, sit, busca, nf, rec]);

  const forn = painel?.fornecedores.find((f) => f.doc === doc) || null;
  const daVez = useMemo(() => {
    if (!painel) return { linhas: [], semNota: [], contagem: {}, total: [] };
    const t = semAcento(busca);
    const casa = (l) => !t || semAcento(`${l.numero} ${l.fornecedor} ${l.nome_sscrop || ''} ${l.produtos.join(' ')} ${(l.recebimentos || []).map((r) => `${r.documento} ${r.pedido}`).join(' ')}`).includes(t);
    const base = painel.linhas.filter((l) => (!doc || l.doc === doc) && casa(l));
    const semNota = painel.sem_nota.filter((r) => (!doc || r.doc === doc) && (!t || semAcento(`${r.fornecedor_nota} ${r.insumo} ${r.documento}`).includes(t)));
    const contagem = {};
    for (const l of base) { const k = sitDa(l); contagem[k] = contagem[k] || { notas: 0, valor: 0 }; contagem[k].notas += 1; contagem[k].valor += l.valor; }
    contagem.sem_nota = { notas: semNota.length, valor: 0 };
    const linhas = sit === 'todas' ? base.filter((l) => l.compra) : base.filter((l) => sitDa(l) === sit);
    if (sit === 'sem_recebimento') linhas.sort((a, b) => String(a.emissao).localeCompare(String(b.emissao)));
    return { linhas, semNota, contagem, total: base.filter((l) => l.compra) };
  }, [painel, doc, sit, busca]);

  // pedidos do fornecedor seguindo os filtros: safra; situação (os itens de pedido dos recebimentos da lista; sem
  // recebimento: os com saldo a receber, onde a mercadoria da nota deveria entrar); busca (insumo ou nº do pedido)
  const [todosPedidos, setTodosPedidos] = useState(false);
  const pedidos = useMemo(() => {
    if (!forn) return { lista: [], filtro: '' };
    const daSafra = forn.compras.filter((c) => !periodo.de || c.safra === periodo.nome);
    if (todosPedidos) return { lista: daSafra, filtro: '' };
    let lista = daSafra; let filtro = '';
    if (sit === 'sem_recebimento') { lista = lista.filter((c) => c.saldo > 0.5); filtro = 'com saldo a receber'; }
    else if (sit !== 'todas') {
      const itens = new Set((sit === 'sem_nota' ? daVez.semNota.map((r) => r.item_id) : daVez.linhas.flatMap((l) => (l.recebimentos || []).map((r) => r.item_id))).filter((x) => x != null).map(String));
      lista = lista.filter((c) => itens.has(String(c.id))); filtro = `dos recebimentos da lista (${SIT[sit]?.nome.toLowerCase()})`;
    }
    const q = semAcento(busca);
    if (q) { lista = lista.filter((c) => semAcento(`${c.insumo} ${c.documento}`).includes(q) || daVez.linhas.some((l) => (l.recebimentos || []).some((r) => String(r.item_id) === String(c.id)))); filtro = filtro ? `${filtro}, busca “${busca}”` : `busca “${busca}”`; }
    return { lista, filtro, total: daSafra.length };
  }, [forn, periodo, sit, busca, daVez, todosPedidos]);
  const comprasForn = pedidos.lista;
  const comSaldo = comprasForn.filter((c) => c.saldo > 0.5);

  const fundoLinha = (l) => (l.chave === nf ? '#f1f6ff' : sit === 'todas' && sitDa(l) === 'sem_recebimento' ? '#fff5f4' : undefined);
  const aberta = nf ? painel?.linhas.find((l) => l.chave === nf) : null;
  const idx = aberta ? daVez.linhas.findIndex((l) => l.chave === nf) : -1;
  const recAberto = rec && !aberta ? painel?.sem_nota.find((r) => String(r.id) === String(rec)) : null;
  const idxRec = recAberto ? daVez.semNota.findIndex((r) => String(r.id) === String(rec)) : -1;

  const cartao = (k) => {
    const x = SIT[k]; const c = daVez.contagem?.[k] || { notas: 0, valor: 0 }; const ativo = sit === k;
    return (
      <button key={k} type="button" onClick={() => setSit(k)} title={x.ajuda}
        style={{ all: 'unset', boxSizing: 'border-box', cursor: 'pointer', padding: '14px 16px', borderRadius: 14, background: ativo ? x.fundo : '#fff',
          border: `2px solid ${ativo ? x.cor : COR.borda}`, minWidth: 0 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: ativo ? x.cor : COR.suave, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{x.nome}</div>
        <div style={{ fontSize: 28, fontWeight: 800, color: c.notas ? x.cor : COR.suave, marginTop: 6, lineHeight: 1 }}>{c.notas}</div>
        <div style={{ fontSize: 12.5, color: COR.suave, marginTop: 6, minHeight: 16 }}>{k === 'sem_nota' ? 'recebimentos' : c.valor ? fmtMoeda(c.valor, 'R$') : 'notas'}</div>
      </button>
    );
  };
  const pilula = (ativo, cor, fundo) => ({ padding: '4px 12px', borderRadius: 999, cursor: 'pointer', fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit',
    border: `1px solid ${ativo ? cor : COR.borda}`, background: ativo ? fundo : '#fff', color: COR.texto });

  const th = s.th;
  const td = { ...s.td, padding: '10px 12px' };
  return (
    <>
      <TopoTela titulo="Auditoria de insumos" descricao="Nota fiscal emitida × recebimento lançado na SSCrop" sync={sync} />
      {abas}
      {erro && <div style={s.erro}>{erro}</div>}

      {/* filtros */}
      <section style={{ ...s.painel, padding: '16px 20px', display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label style={s.campo}>Safra (emissão)
          <select style={{ ...s.lista, width: 190 }} value={safra || ''} onChange={(e) => { setSafra(e.target.value); setNf(''); }}>
            <option value="todas">Todas as safras</option>
            {(safras || []).map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </select>
        </label>
        <label style={s.campo}>Fornecedor{painel ? <EscolherFornecedor lista={painel.fornecedores} doc={doc} aoEscolher={escolherForn} /> : <input style={{ ...s.select, width: 380 }} disabled placeholder="Carregando…" />}</label>
        <label style={s.campo}>Procurar
          <input style={{ ...s.select, width: 260 }} placeholder="NF, produto, documento, pedido" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </label>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          {painel && <button type="button" style={{ ...s.botaoSec, height: 44 }} onClick={() => baixarCsv(sit === 'sem_nota' ? [] : daVez.linhas, sit === 'sem_nota' || sit === 'todas' ? daVez.semNota : [], `${doc || 'todos'}-${sit}`)}>Baixar planilha</button>}
        </div>
      </section>

      {safra != null && (() => {
        const chips = [
          safra !== 'todas' && { k: 'safra', rot: periodo.nome, tira: () => setSafra('todas') },
          doc && { k: 'doc', rot: `Fornecedor: ${forn?.fornecedor || fmtDoc(doc)}`, tira: () => escolherForn('') },
          sit !== 'todas' && { k: 'sit', rot: `Situação: ${SIT[sit]?.nome}`, tira: () => setSit('todas') },
          busca && { k: 'q', rot: `Busca: “${busca}”`, tira: () => setBusca('') },
        ].filter(Boolean);
        if (!chips.length) return null;
        return (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '-6px 2px 14px', fontSize: 13 }}>
            <span style={{ color: COR.suave }}>Filtros:</span>
            {chips.map((c) => (
              <button key={c.k} type="button" onClick={() => { c.tira(); setNf(''); setRec(''); }} title="Remover este filtro"
                style={{ all: 'unset', cursor: 'pointer', display: 'inline-flex', gap: 6, alignItems: 'center', padding: '4px 6px 4px 12px', borderRadius: 999, background: '#fff', border: `1px solid ${COR.borda}`, fontWeight: 600 }}>
                {c.rot}<span style={{ display: 'inline-grid', placeItems: 'center', width: 18, height: 18, borderRadius: 999, background: '#eef0f3', color: CINZA, fontSize: 13, lineHeight: 1 }}>×</span>
              </button>
            ))}
            {chips.length > 1 && <Link aoClicar={() => { setSafra('todas'); setDoc(''); setSit('todas'); setBusca(''); setNf(''); }}>limpar filtros</Link>}
          </div>
        );
      })()}

      {!painel ? <section style={s.painel}><div style={s.aviso}>{carregando ? 'Conferindo as notas…' : 'Carregando…'}</div></section> : (
        <>
          {/* fornecedor escolhido */}
          {forn && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', margin: '0 2px 10px' }}>
              <div>
                <span style={{ fontSize: 18, fontWeight: 800 }}>{forn.fornecedor}</span>
                <span style={{ fontSize: 13, color: COR.suave }}> · {(forn.cnpjs?.length ? forn.cnpjs : [forn.doc]).map(fmtDoc).join(', ')}{forn.cnpjs?.length > 1 ? ' (matriz e filiais)' : ''}{forn.nome_sscrop ? <> · na SSCrop está como <b>{forn.nome_sscrop}</b></> : ''}</span>
              </div>
              <Link aoClicar={() => escolherForn('')}>× ver todos os fornecedores</Link>
            </div>
          )}
          {/* resumo */}
          <div style={{ fontSize: 13, color: COR.suave, margin: '0 2px 10px', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <b style={{ color: COR.texto }}>{periodo.nome}</b>{periodo.de && <span>· emissão de {fmtData(periodo.de)} a {fmtData(periodo.ate)}</span>}
            <span>· {daVez.total.length} notas de compra{doc ? '' : ` de ${painel.fornecedores.length} fornecedores de insumo`} · {fmtMoeda(daVez.total.reduce((a, l) => a + l.valor, 0), 'R$')}</span>
            {carregando && <span>· atualizando…</span>}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 12, marginBottom: 8 }}>
            {CARTOES_PRINCIPAIS.map(cartao)}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '6px 2px 18px', fontSize: 13 }}>
            <button type="button" onClick={() => setMostrarOutros((v) => !v)} style={{ all: 'unset', cursor: 'pointer', color: COR.suave }}>{mostrarOutros || CARTOES_OUTROS.includes(sit) ? '▾' : '▸'} Outras situações</button>
            {(mostrarOutros || CARTOES_OUTROS.includes(sit)) && CARTOES_OUTROS.map((k) => (
              <button key={k} type="button" onClick={() => setSit(k)} title={SIT[k].ajuda} style={pilula(sit === k, SIT[k].cor, SIT[k].fundo)}>
                {SIT[k].nome} ({daVez.contagem?.[k]?.notas || 0})
              </button>
            ))}
            <button type="button" onClick={() => setSit('todas')} style={pilula(sit === 'todas', COR.texto, '#f4f7f4')}>Todas as notas de compra ({daVez.total.length})</button>
          </div>

          {/* lista */}
          <section style={{ ...s.painel, padding: '18px 20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
              <h2 style={s.secao}>{sit === 'todas' ? 'Todas as notas de compra' : SIT[sit]?.nome} <span style={{ color: COR.suave, fontWeight: 600, fontSize: 15 }}>({sit === 'sem_nota' ? daVez.semNota.length : daVez.linhas.length})</span></h2>
              <div style={{ fontSize: 13, color: COR.suave }}>{sit === 'sem_nota' ? `${SIT.sem_nota.ajuda}${painel.receptor_desde ? ` O receptor tem notas desde ${fmtData(painel.receptor_desde)}: só entram recebimentos a partir de ${fmtData(painel.sem_nota_desde)}.` : ''} Clique para ver o lançamento.` : `${sit === 'todas' ? '' : `${SIT[sit]?.ajuda} `}Clique numa nota para ver o dossiê.`}</div>
            </div>
            {sit === 'sem_nota' ? (
              daVez.semNota.length === 0 ? <div style={s.aviso}>Nenhum.</div> : (
                <div style={{ overflowX: 'auto' }}><table style={s.tabela}>
                  <thead><tr><th style={th}>Data</th><th style={th}>Fornecedor</th><th style={th}>Insumo</th><th style={th}>Documento</th><th style={th}>Forma</th><th style={th}>Pedido</th><th style={{ ...th, textAlign: 'right' }}>Quantidade</th><th style={th}>Ponto de estoque</th></tr></thead>
                  <tbody>{daVez.semNota.map((r) => (
                    <tr key={r.id} onClick={() => setRec(String(r.id))} style={{ cursor: 'pointer', background: String(r.id) === String(rec) ? '#f1f6ff' : undefined }}>
                      <td style={td}><Link forte aoClicar={() => setRec(String(r.id))} titulo="Ver o lançamento na SSCrop">{fmtData(r.data)}</Link></td>
                      <td style={td}><Link aoClicar={() => escolherForn(r.doc)} cor={COR.texto}>{r.fornecedor_nota}</Link></td>
                      <td style={td}>{r.insumo}</td>
                      <td style={td}>{r.documento || '–'} <span style={{ fontSize: 12, color: COR.suave }}>{r.documento_tipo}</span></td>
                      <td style={{ ...td, fontSize: 12.5, fontWeight: 700, color: (FORMA[r.forma] || FORMA.outro).cor }}>{(FORMA[r.forma] || FORMA.outro).nome}{r.forma === 'nota' && <div style={{ fontWeight: 400, color: COR.suave }}>{r.notas_citadas?.length ? (r.notas_citadas.some((n) => n.mesmo_fornecedor) ? 'NF do fornecedor, não ligada' : 'NF de outro emitente') : 'NF fora do receptor'}</div>}</td>
                      <td style={td}>{r.pedido || '–'}</td>
                      <td style={{ ...td, ...s.num, fontWeight: 700 }}>{fmtQ(r.quantidade)}</td>
                      <td style={td}>{r.ponto_estoque}<div style={{ fontSize: 12, color: COR.suave }}>{r.safra}</div></td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )
            ) : daVez.linhas.length === 0 ? <div style={{ ...s.aviso, padding: '10px 0' }}>Nenhuma nota nesta situação{doc ? ' para este fornecedor' : ''}.</div> : (
              <div style={{ overflowX: 'auto' }}><table style={s.tabela}>
                <thead><tr>
                  <th style={th}>NF</th><th style={th}>Emissão</th>{!doc && <th style={th}>Fornecedor</th>}<th style={th}>Produto</th>
                  <th style={{ ...th, textAlign: 'right' }}>Nota</th><th style={{ ...th, textAlign: 'right' }}>Recebido</th><th style={{ ...th, textAlign: 'right' }}>Valor</th>{sit === 'todas' && <th style={th}>Situação</th>}
                </tr></thead>
                <tbody>{daVez.linhas.map((l) => (
                  <tr key={l.chave} onClick={() => setNf(l.chave)} style={{ cursor: 'pointer', background: fundoLinha(l) }}
                    onMouseEnter={(e) => { if (l.chave !== nf) e.currentTarget.style.background = '#f4f7f4'; }} onMouseLeave={(e) => { e.currentTarget.style.background = fundoLinha(l) || ''; }}>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}><Link forte aoClicar={() => setNf(l.chave)} titulo="Abrir o dossiê da nota">{l.numero}</Link><Danfe chave={l.chave} /></td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>{fmtData(l.emissao)}{l.situacao === 'sem_recebimento' && <div><Dias d={l.dias} /></div>}</td>
                    {!doc && <td style={td}><Link aoClicar={() => escolherForn(l.doc)} titulo="Ver só este fornecedor" cor={COR.texto}>{l.fornecedor}</Link></td>}
                    <td style={{ ...td, fontSize: 13, maxWidth: 320 }}>{l.produtos.join(' / ') || '–'}{l.compra && l.parece_insumo === false && l.situacao !== 'nao_insumo' && <div title="Nenhum produto da nota aparece no cadastro de insumos da SSCrop. Abra a nota para marcar como não insumo." style={{ marginTop: 3 }}><span style={{ fontSize: 11, fontWeight: 700, color: CINZA, background: '#eef0f3', padding: '1px 7px', borderRadius: 999 }}>não parece insumo</span></div>}{l.marcada && <div style={{ fontSize: 11.5, color: CINZA, marginTop: 3 }}>marcada por {l.marcada.por}: {l.marcada.motivo}</div>}</td>
                    <td style={{ ...td, ...s.num }}>{fmtQ(l.quantidade, l.unidade)}</td>
                    <td style={{ ...td, ...s.num }}>
                      {l.recebido == null ? <span style={{ color: COR.vermelho, fontWeight: 700 }}>nada</span> : <b>{fmtQ(l.recebido, l.unidade)}</b>}
                      {l.diferenca != null && Math.abs(l.diferenca) > 0.5 && <div style={{ fontSize: 11.5, fontWeight: 700, color: l.situacao === 'pelo_pedido' ? AZUL : AMBAR }}>{l.diferenca > 0 ? '+' : ''}{fmtQ(l.diferenca)} ({pct(l.diferenca, l.quantidade)})</div>}
                      {l.situacao === 'pelo_pedido' && <div style={{ fontSize: 11.5, color: AZUL }}>pedido {[...new Set(l.recebimentos.map((r) => r.pedido))].join(', ')}</div>}
                    </td>
                    <td style={{ ...td, ...s.num, fontWeight: 700 }}>{fmtMoeda(l.valor, 'R$')}</td>
                    {sit === 'todas' && <td style={td}><Selo sit={sitDa(l)} peq /></td>}
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </section>

          {/* pedidos do fornecedor: chamada extra */}
          {forn && pedidos.total > 0 && (
            <section style={{ ...s.painel, padding: '14px 20px' }}>
              <button type="button" onClick={() => setMostrarPedidos((v) => !v)} style={{ all: 'unset', cursor: 'pointer', display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
                <b style={{ fontSize: 15 }}>{mostrarPedidos ? '▾' : '▸'} Pedidos de compra na SSCrop: comprado × recebido</b>
                <span style={{ fontSize: 13, color: COR.suave }}>{comprasForn.length} item(ns) de pedido{periodo.de ? ` da ${periodo.nome}` : ''}{pedidos.filtro ? ` · ${pedidos.filtro}` : ''} · {comSaldo.length ? <b style={{ color: AMBAR }}>{comSaldo.length} com saldo a receber</b> : comprasForn.length ? 'todos recebidos' : 'nenhum'}</span>
              </button>
              {(pedidos.filtro || todosPedidos) && (
                <span style={{ marginLeft: 12, fontSize: 13 }}><Link aoClicar={() => { setTodosPedidos((v) => !v); setMostrarPedidos(true); }}>{todosPedidos ? 'seguir os filtros' : `ver todos os ${pedidos.total} da safra`}</Link></span>
              )}
              {mostrarPedidos && (
                <div style={{ overflowX: 'auto', marginTop: 12 }}><table style={s.tabela}>
                  <thead><tr><th style={th}>Pedido</th><th style={th}>Insumo</th><th style={th}>Safra</th><th style={{ ...th, textAlign: 'right' }}>Comprado</th><th style={{ ...th, textAlign: 'right' }}>Recebido</th><th style={{ ...th, textAlign: 'right' }}>Saldo a receber</th><th style={{ ...th, textAlign: 'right' }}>Valor</th></tr></thead>
                  <tbody>{comprasForn.map((c) => (
                    <tr key={c.id}>
                      <td style={td}>{c.documento || '–'} <span style={{ color: COR.suave }}>· {fmtData(c.data)}</span></td><td style={td}><b>{c.insumo}</b></td><td style={td}>{c.safra || '–'}</td>
                      <td style={{ ...td, ...s.num }}>{fmtQ(c.comprado)}</td>
                      <td style={{ ...td, ...s.num }}>{fmtQ(c.recebido)} <span style={{ fontSize: 11, color: COR.suave }}>{pct(c.recebido, c.comprado)}</span></td>
                      <td style={{ ...td, ...s.num, fontWeight: 700, color: c.saldo > 0.5 ? AMBAR : c.saldo < -0.5 ? COR.vermelho : COR.verdeForte }}>{fmtQ(c.saldo)}</td>
                      <td style={{ ...td, ...s.num }}>{fmtMoeda(c.valor, c.moeda)}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </section>
          )}
        </>
      )}

      {recAberto && (
        <FichaRecebimento r={recAberto} compra={painel.fornecedores.find((f) => f.doc === recAberto.doc)?.compras.find((c) => String(c.id) === String(recAberto.item_id))}
          aoFechar={() => setRec('')} aoFornecedor={(d) => { setRec(''); escolherForn(d); }}
          aoAnterior={idxRec > 0 ? () => setRec(String(daVez.semNota[idxRec - 1].id)) : null}
          aoProxima={idxRec >= 0 && idxRec < daVez.semNota.length - 1 ? () => setRec(String(daVez.semNota[idxRec + 1].id)) : null}
          posicao={idxRec >= 0 ? `${idxRec + 1} de ${daVez.semNota.length}` : ''}
          notaNoPainel={(chave) => painel.linhas.some((l) => l.chave === chave)} aoAbrirNota={(chave) => { setRec(''); setNf(chave); }} />
      )}
      {aberta && (
        <Dossie l={aberta} compras={painel.fornecedores.find((f) => f.doc === aberta.doc)?.compras || []} aoFechar={() => setNf('')}
          aoAnterior={idx > 0 ? () => setNf(daVez.linhas[idx - 1].chave) : null}
          aoProxima={idx >= 0 && idx < daVez.linhas.length - 1 ? () => setNf(daVez.linhas[idx + 1].chave) : null}
          posicao={idx >= 0 ? `${idx + 1} de ${daVez.linhas.length}` : ''}
          aoFornecedor={escolherForn} podeClassificar={painel.pode_classificar}
          aoClassificar={async (chave, classificacao, motivo) => { await pedir('/auditoria/insumos/classificar', { method: 'POST', body: JSON.stringify({ chave, classificacao, motivo }) }); setRecarga((x) => x + 1); }} />
      )}
    </>
  );
}

/** Tela Auditoria: duas visões. Notas × recebimentos (a de sempre) e Estoque por produto (compras × baixas × estoque). */
export default function Auditoria() {
  const sync = useSincronizacao();
  const [aba, setAba] = useState(() => (naUrl().get('aba') === 'estoque' ? 'estoque' : 'notas'));
  const [safras, setSafras] = useState(null);
  const [atual, setAtual] = useState('');
  useEffect(() => {
    if (aba !== 'estoque' || safras) return;
    pedir('/auditoria/insumos/fornecedores').then((r) => { setSafras(r.safras); setAtual(r.safra_atual || ''); }).catch(() => setSafras([]));
  }, [aba]);
  const trocar = (a) => {
    setAba(a);
    const u = new URL(window.location.href);
    u.search = a === 'estoque' ? '?aba=estoque' : '';
    window.history.replaceState(null, '', u);
  };
  const abas = (
    <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
      <button type="button" style={estiloAba(aba === 'notas')} onClick={() => trocar('notas')}>Notas × recebimentos</button>
      <button type="button" style={estiloAba(aba === 'estoque')} onClick={() => trocar('estoque')} title="Safra e produto: compras, baixas e estoque têm que bater">Estoque por produto</button>
    </div>
  );
  if (aba === 'notas') return <AuditoriaNotas sync={sync} abas={abas} />;
  return (
    <>
      <TopoTela titulo="Auditoria de insumos" descricao="Compras × baixas × estoque, por produto" sync={sync} />
      {abas}
      <EstoqueProduto safras={safras} safraInicial={atual} />
    </>
  );
}
