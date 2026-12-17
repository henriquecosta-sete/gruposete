import React, { useEffect, useMemo, useRef, useState } from 'react';
import { pedir, fmtData, fmtMoeda, s, COR, estiloAba } from '../comum';
import { Kpi, Painel, TopoTela, useSincronizacao, naUrl } from '../ui';

/**
 * Auditoria de insumos: escolhe o fornecedor (pelo CNPJ) e cruza, nota a nota, as notas fiscais de compra com os
 * recebimentos de insumos lançados na SSCrop (o nº da NF vai no documento do recebimento). Mostra a nota sem
 * recebimento, o recebimento com quantidade diferente da nota e o recebimento sem nota. Remessas e bonificações (CFOP
 * que não é compra) aparecem separadas.
 */

const fmtDoc = (d) => {
  const x = String(d || '').replace(/\D/g, '');
  if (x.length === 14) return `${x.slice(0, 2)}.${x.slice(2, 5)}.${x.slice(5, 8)}/${x.slice(8, 12)}-${x.slice(12)}`;
  if (x.length === 11) return `${x.slice(0, 3)}.${x.slice(3, 6)}.${x.slice(6, 9)}-${x.slice(9)}`;
  return x;
};
const fmtQ = (v, un) => (v == null ? '–' : `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}${un ? ` ${un}` : ''}`);
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const SITUACAO = {
  ok: ['Recebido', COR.verdeForte, COR.verdeClaro],
  diferenca: ['Quantidade diferente', '#9a5800', '#fff3d6'],
  conjunto: ['Recebimento conjunto', '#2853a8', '#e6efff'],
  sem_recebimento: ['Sem recebimento', COR.vermelho, '#fdecea'],
  unidade: ['Unidade a conferir', '#5b6470', '#eef0f3'],
  nao_insumo: ['Despesa, não insumo', '#5b6470', '#eef0f3'],
};
const Etq = ({ sit }) => { const [t, c, f] = SITUACAO[sit] || [sit, COR.suave, '#eee']; return <span style={{ padding: '3px 10px', borderRadius: 999, fontSize: 12, fontWeight: 700, color: c, background: f, whiteSpace: 'nowrap' }}>{t}</span>; };

const FILTROS = [['todas', 'Todas'], ['sem_recebimento', 'Sem recebimento'], ['diferenca', 'Quantidade diferente'], ['ok', 'Recebidas'], ['unidade', 'Unidade a conferir'],
  ['nao_insumo', 'Despesa, não insumo'], ['sem_nota', 'Recebido sem nota']];

/**
 * Alerta no topo (todos os fornecedores de insumo, sem escolher nada): nota fiscal de compra emitida sem o
 * recebimento lançado na SSCrop, e as com quantidade diferente. Clicar abre o cruzamento do fornecedor.
 */
function Alertas({ dados, aoAbrir, periodo }) {
  const [aba, setAba] = useState('sem');
  const [ordem, setOrdem] = useState('antigas');
  if (!dados) return <section style={{ ...s.painel, borderColor: '#f3c4c0' }}><div style={s.aviso}>Procurando notas sem recebimento…</div></section>;
  const sem = [...dados.sem_recebimento].sort((a, b) => (ordem === 'valor' ? b.valor - a.valor : String(a.emissao).localeCompare(String(b.emissao))));
  const lista = aba === 'sem' ? sem : dados.diferencas;
  const nada = dados.sem_recebimento.length === 0;
  return (
    <section style={{ ...s.painel, border: `2px solid ${nada ? COR.verde : COR.vermelho}`, background: nada ? '#fff' : '#fffafa' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div>
          <h2 style={{ ...s.secao, color: nada ? COR.verdeForte : COR.vermelho, fontSize: 20 }}>{nada ? '✓ Nenhuma nota sem recebimento' : '⚠ Notas fiscais emitidas sem recebimento na SSCrop'}</h2>
          <div style={{ ...s.aviso, marginTop: 4, maxWidth: 820 }}>
            {periodo && <b>{periodo}. </b>}Notas de compra dos {dados.fornecedores} fornecedores de insumo ({dados.notas_conferidas.toLocaleString('pt-BR')} notas conferidas) sem nenhum recebimento de insumo
            lançado com o nº da NF nem no item da despesa da nota. Nota recente pode estar em trânsito; a antiga é a que precisa de explicação.
          </div>
        </div>
        {!nada && (
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 34, fontWeight: 800, color: COR.vermelho, lineHeight: 1 }}>{dados.sem_recebimento.length}</div>
            <div style={{ fontSize: 15, fontWeight: 700, color: COR.vermelho, marginTop: 4 }}>{fmtMoeda(dados.valor_sem_recebimento, 'R$')}</div>
          </div>
        )}
      </div>
      {(dados.sem_recebimento.length > 0 || dados.diferencas.length > 0) && (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '14px 0 10px', alignItems: 'center' }}>
            <button type="button" style={estiloAba(aba === 'sem')} onClick={() => setAba('sem')}>Sem recebimento ({dados.sem_recebimento.length})</button>
            <button type="button" style={estiloAba(aba === 'dif')} onClick={() => setAba('dif')}>Quantidade diferente ({dados.diferencas.length})</button>
            {aba === 'sem' && (
              <span style={{ marginLeft: 'auto', fontSize: 13, color: COR.suave }}>Ordenar:{' '}
                <select style={{ ...s.lista, width: 160, height: 34, lineHeight: '32px' }} value={ordem} onChange={(e) => setOrdem(e.target.value)}>
                  <option value="antigas">mais antigas</option><option value="valor">maior valor</option>
                </select>
              </span>
            )}
          </div>
          <div style={{ maxHeight: 440, overflowY: 'auto', border: `1px solid ${COR.linha}`, borderRadius: 10, background: '#fff' }}>
            <table style={s.tabela}>
              <thead style={{ position: 'sticky', top: 0, background: '#fff', zIndex: 1 }}><tr>
                <th style={s.th}>Fornecedor</th><th style={s.th}>NF</th><th style={s.th}>Emissão</th><th style={s.th}>Produto</th>
                <th style={{ ...s.th, textAlign: 'right' }}>Qtd da nota</th>
                {aba === 'dif' && <><th style={{ ...s.th, textAlign: 'right' }}>Recebido</th><th style={{ ...s.th, textAlign: 'right' }}>Diferença</th></>}
                <th style={{ ...s.th, textAlign: 'right' }}>Valor</th>{aba === 'sem' && <th style={s.th}>Na SSCrop</th>}
              </tr></thead>
              <tbody>
                {lista.map((x) => (
                  <tr key={`${x.doc}-${x.numero}`} onClick={() => aoAbrir(x.doc)} style={{ cursor: 'pointer' }} title="Abrir o cruzamento deste fornecedor">
                    <td style={s.td}><b>{x.fornecedor}</b><div style={{ fontSize: 12, color: COR.suave }}>{fmtDoc(x.doc)}</div></td>
                    <td style={{ ...s.td, fontWeight: 700 }}>{x.numero}</td>
                    <td style={{ ...s.td, whiteSpace: 'nowrap' }}>{fmtData(x.emissao)}
                      {x.dias != null && <div style={{ fontSize: 12, fontWeight: 700, color: x.dias > 15 ? COR.vermelho : '#9a5800' }}>há {x.dias} dia(s)</div>}</td>
                    <td style={{ ...s.td, fontSize: 13 }}>{x.produtos.join(' / ') || '–'}</td>
                    <td style={{ ...s.td, ...s.num }}>{fmtQ(x.quantidade, x.unidade)}</td>
                    {aba === 'dif' && <>
                      <td style={{ ...s.td, ...s.num }}>{fmtQ(x.recebido, x.unidade)}</td>
                      <td style={{ ...s.td, ...s.num, fontWeight: 700, color: '#9a5800' }}>{x.diferenca > 0 ? '+' : ''}{fmtQ(x.diferenca, x.unidade)}
                        <div style={{ fontSize: 11 }}>{x.quantidade ? ((x.diferenca / x.quantidade) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : 0}%</div></td>
                    </>}
                    <td style={{ ...s.td, ...s.num, fontWeight: 700 }}>{fmtMoeda(x.valor, 'R$')}</td>
                    {aba === 'sem' && <td style={{ ...s.td, fontSize: 12 }}>{x.despesa?.insumo
                      ? <b style={{ color: COR.vermelho }}>despesa de insumo lançada, sem entrada</b>
                      : <span style={{ color: COR.suave }}>nota sem despesa lançada</span>}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

/** Caixa de busca do fornecedor: digita nome, nome na SSCrop ou CNPJ; os que têm recebimento de insumo vêm primeiro. */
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
    return lista.filter((f) => {
      const alvo = semAcento(`${f.fornecedor} ${f.nome_sscrop || ''}`);
      return (!p.length || p.every((x) => alvo.includes(x))) || (dig.length >= 3 && f.doc.includes(dig));
    }).slice(0, 40);
  }, [lista, texto]);
  return (
    <div ref={caixa} style={{ position: 'relative' }}>
      <input style={{ ...s.select, width: 460 }} placeholder="Fornecedor: nome ou CNPJ"
        value={aberto ? texto : atual ? `${atual.fornecedor} · ${fmtDoc(atual.doc)}` : texto}
        onFocus={() => { setAberto(true); setTexto(''); }} onChange={(e) => { setTexto(e.target.value); setAberto(true); }} />
      {aberto && (
        <div style={{ position: 'absolute', zIndex: 20, top: 48, left: 0, width: 620, maxHeight: 420, overflowY: 'auto', background: '#fff', border: `1px solid ${COR.borda}`, borderRadius: 12, boxShadow: '0 12px 30px rgba(0,0,0,0.12)', textTransform: 'none', letterSpacing: 0, color: COR.texto, fontWeight: 400 }}>
          {achados.length === 0 && <div style={{ padding: 14, ...s.aviso }}>Nenhum fornecedor.</div>}
          {achados.map((f) => (
            <button key={f.doc} type="button" onClick={() => { aoEscolher(f.doc); setAberto(false); }}
              style={{ all: 'unset', boxSizing: 'border-box', display: 'block', width: '100%', padding: '10px 14px', cursor: 'pointer', borderBottom: `1px solid ${COR.linha}`, background: f.doc === doc ? COR.verdeClaro : '#fff' }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{f.fornecedor}</div>
              <div style={{ fontSize: 12, color: COR.suave, marginTop: 2 }}>
                {fmtDoc(f.doc)}{f.nome_sscrop ? ` · na SSCrop: ${f.nome_sscrop}` : ''} · {f.notas} nota(s) · {f.recebimentos ? <b style={{ color: COR.verdeForte }}>{f.recebimentos} recebimento(s) de insumo</b> : 'sem recebimento de insumo'}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function baixarCsv(dados) {
  const l = [['NF', 'Emissão', 'Emitente', 'Destinatário', 'CFOP', 'Natureza', 'Produto', 'Qtd nota', 'Unid.', 'Recebido', 'Diferença', 'Data(s) do recebimento', 'Ponto de estoque', 'Valor da nota', 'Situação']];
  for (const x of dados.linhas) {
    l.push([x.numero, x.emissao, x.emitente, x.destinatario, x.cfop, x.natureza, x.produtos.join(' / '), x.quantidade, x.unidade, x.recebido ?? '', x.diferenca ?? '',
      x.recebimentos.map((r) => r.data).join(' '), [...new Set(x.recebimentos.map((r) => r.ponto_estoque))].join(' / '), x.valor, SITUACAO[x.situacao]?.[0] || x.situacao]);
  }
  for (const r of dados.sem_nota) l.push([r.documento || '', '', r.fornecedor, '', '', '', r.insumo, '', '', r.quantidade, '', r.data, r.ponto_estoque, '', 'Recebido sem nota']);
  const num = (v) => (typeof v === 'number' ? String(v).replace('.', ',') : v);
  const csv = l.map((r) => r.map((v) => `"${String(num(v) ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
  a.download = `auditoria-insumos-${dados.fornecedor.doc}.csv`;
  a.click();
}

export default function Auditoria() {
  const sync = useSincronizacao();
  const [lista, setLista] = useState(null);
  const [info, setInfo] = useState(null);
  const [doc, setDoc] = useState(() => naUrl().get('doc') || '');
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const [destinatario, setDestinatario] = useState('');
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(false);
  const [filtro, setFiltro] = useState('todas');
  const [outras, setOutras] = useState(true);
  const [erro, setErro] = useState('');
  const [alertas, setAlertas] = useState(null);
  const [safra, setSafra] = useState(null); // null: ainda não escolheu (abre na safra atual); '' todas; 'livre' datas à mão
  const cruzamento = useRef(null);

  const pronto = safra !== null;
  useEffect(() => {
    if (!pronto) return;
    setAlertas(null);
    const q = new URLSearchParams({ ...(de ? { de } : {}), ...(ate ? { ate } : {}) });
    pedir(`/auditoria/insumos/alertas?${q}`).then(setAlertas).catch((e) => setErro(e.message));
  }, [pronto, de, ate, sync.ultima]);
  const escolherSafra = (id, lista = info?.safras || []) => {
    setSafra(id);
    if (id === 'livre') return;
    const x = lista.find((y) => String(y.id) === String(id));
    setDe(x ? x.de : ''); setAte(x ? x.ate : '');
  };
  const abrirFornecedor = (d) => { setDoc(d); setFiltro('todas'); setTimeout(() => cruzamento.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300); };

  useEffect(() => {
    pedir('/auditoria/insumos/fornecedores').then((r) => {
      setLista(r.fornecedores); setInfo(r);
      setSafra((atual) => { if (atual === null) { const x = r.safras.find((y) => String(y.id) === r.safra_atual); if (x) { setDe(x.de); setAte(x.ate); } return x ? String(x.id) : ''; } return atual; });
    }).catch((e) => { setErro(e.message); setSafra((a) => (a === null ? '' : a)); });
  }, [sync.ultima]);
  useEffect(() => {
    const u = new URL(window.location.href);
    if (doc) u.searchParams.set('doc', doc); else u.searchParams.delete('doc');
    window.history.replaceState(null, '', u);
    if (!doc) { setDados(null); return; }
    if (!pronto) return;
    setCarregando(true); setErro('');
    const q = new URLSearchParams({ doc, ...(de ? { de } : {}), ...(ate ? { ate } : {}), ...(destinatario ? { destinatario } : {}) });
    pedir(`/auditoria/insumos?${q}`).then(setDados).catch((e) => setErro(e.message)).finally(() => setCarregando(false));
  }, [pronto, doc, de, ate, destinatario, sync.ultima]);

  const t = dados?.totais;
  const un = t?.unidade || '';
  const linhas = useMemo(() => (dados ? dados.linhas.filter((l) => (outras || l.compra) && (filtro === 'todas' || l.situacao === filtro)) : []), [dados, filtro, outras]);
  const compras = linhas.filter((l) => l.compra);
  const naoCompras = linhas.filter((l) => !l.compra);
  const contar = (k) => (!dados ? 0 : k === 'sem_nota' ? dados.sem_nota.length : k === 'todas' ? dados.linhas.length : dados.linhas.filter((l) => l.situacao === k).length);

  const tabela = (itens) => (
    <div style={{ overflowX: 'auto' }}>
      <table style={s.tabela}>
        <thead><tr>
          <th style={s.th}>NF</th><th style={s.th}>Emissão</th><th style={s.th}>Produto · CFOP</th>
          <th style={{ ...s.th, textAlign: 'right' }}>Qtd da nota</th><th style={{ ...s.th, textAlign: 'right' }}>Recebido</th><th style={{ ...s.th, textAlign: 'right' }}>Diferença</th>
          <th style={s.th}>Recebimento</th><th style={{ ...s.th, textAlign: 'right' }}>Valor da nota</th><th style={s.th}>Situação</th>
        </tr></thead>
        <tbody>
          {itens.map((x) => (
            <tr key={x.chave} style={{ background: x.situacao === 'sem_recebimento' && x.compra ? '#fffafa' : undefined }}>
              <td style={s.td}><b>{x.numero}</b>{x.serie ? <span style={s.aviso}>-{x.serie}</span> : null}{dados.destinatarios.length > 1 && <div style={{ fontSize: 12, color: COR.suave }}>{x.destinatario}</div>}</td>
              <td style={{ ...s.td, whiteSpace: 'nowrap' }}>{fmtData(x.emissao)}</td>
              <td style={s.td}>{x.produtos.join(' / ') || '–'}<div style={{ fontSize: 12, color: COR.suave }} title={x.natureza}>CFOP {x.cfop || '–'}{!x.compra ? ` · ${x.natureza.split(' (')[0]}` : ''}</div></td>
              <td style={{ ...s.td, ...s.num }}>{fmtQ(x.quantidade, x.unidade)}</td>
              <td style={{ ...s.td, ...s.num, fontWeight: 700 }}>{fmtQ(x.recebido, x.recebido != null ? x.unidade : '')}</td>
              <td style={{ ...s.td, ...s.num, color: x.diferenca && Math.abs(x.diferenca) > 0.5 ? '#9a5800' : COR.suave, fontWeight: x.diferenca && Math.abs(x.diferenca) > 0.5 ? 700 : 400 }}>
                {x.diferenca == null ? '–' : `${x.diferenca > 0 ? '+' : ''}${fmtQ(x.diferenca, x.unidade)}`}
                {x.diferenca && x.quantidade ? <div style={{ fontSize: 11 }}>{((x.diferenca / x.quantidade) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%</div> : null}
              </td>
              <td style={{ ...s.td, fontSize: 13 }}>
                {x.recebimentos.length === 0 ? <span style={s.aviso}>–</span> : x.recebimentos.map((r) => (
                  <div key={r.id} title={`Documento: ${r.documento || '–'} · ${r.insumo || ''}`}>{fmtData(r.data)} · {r.ponto_estoque || '–'}{r.safra ? <span style={s.aviso}> · {r.safra}</span> : null}</div>
                ))}
              </td>
              <td style={{ ...s.td, ...s.num }}>{fmtMoeda(x.valor, 'R$')}</td>
              <td style={s.td}><Etq sit={x.situacao} />
                {x.situacao === 'sem_recebimento' && x.despesa?.insumo && <div style={{ fontSize: 11, color: COR.vermelho, marginTop: 4, fontWeight: 700 }}>despesa lançada como insumo</div>}
                {x.situacao === 'nao_insumo' && <div style={{ fontSize: 11, color: COR.suave, marginTop: 4 }}>{x.despesa.tipos.join(', ')}</div>}
                {x.escala && <div style={{ fontSize: 11, color: COR.suave, marginTop: 4 }}>{x.escala}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <>
      <TopoTela titulo="Auditoria" descricao="Recebimentos de insumos na SSCrop × notas fiscais emitidas para a fazenda" sync={sync} />
      {erro && <div style={s.erro}>{erro}</div>}
      <Alertas dados={alertas} aoAbrir={abrirFornecedor}
        periodo={safra && safra !== 'livre' ? `${info?.safras.find((x) => String(x.id) === safra)?.nome || 'Safra'} (emissão de ${fmtData(de)} a ${fmtData(ate)})`
          : de || ate ? `Emissão ${de ? `de ${fmtData(de)} ` : ''}${ate ? `até ${fmtData(ate)}` : ''}` : 'Todas as safras'} />
      <div ref={cruzamento} />
      <Painel semRolagem titulo="Recebimento de insumos × notas fiscais"
        subtitulo={`Escolha o fornecedor (pelo CNPJ): cada nota dele é procurada nos recebimentos de insumos da compra dele pelo nº da NF (documento do recebimento).${info ? ` ${info.recebimentos_total.toLocaleString('pt-BR')} recebimentos sincronizados.` : ''}`}>
        <div style={s.filtros}>
          <label style={s.campo}>Fornecedor{lista ? <EscolherFornecedor lista={lista} doc={doc} aoEscolher={setDoc} /> : <span style={s.aviso}>Carregando…</span>}</label>
          <label style={s.campo}>Safra (emissão da nota)
            <select style={{ ...s.lista, width: 200 }} value={safra ?? ''} onChange={(e) => escolherSafra(e.target.value)}>
              <option value="">Todas as safras</option>
              {(info?.safras || []).map((x) => <option key={x.id} value={x.id}>{x.nome}{String(x.id) === info.safra_atual ? ' (atual)' : ''}</option>)}
              <option value="livre">Período livre</option>
            </select>
          </label>
          <label style={s.campo}>Emissão de<input type="date" style={{ ...s.select, width: 170 }} value={de} onChange={(e) => { setDe(e.target.value); setSafra('livre'); }} /></label>
          <label style={s.campo}>até<input type="date" style={{ ...s.select, width: 170 }} value={ate} onChange={(e) => { setAte(e.target.value); setSafra('livre'); }} /></label>
          {dados?.destinatarios?.length > 1 && (
            <label style={s.campo}>Destinatário
              <select style={{ ...s.lista, width: 220 }} value={destinatario} onChange={(e) => setDestinatario(e.target.value)}>
                <option value="">Todos</option>
                {dados.destinatarios.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </label>
          )}
          {dados && <button type="button" style={{ ...s.botaoSec, height: 44 }} onClick={() => baixarCsv(dados)}>Baixar planilha (CSV)</button>}
        </div>
        {info?.recebimentos_sem_compra > 0 && (
          <div style={{ ...s.aviso, marginTop: 12, color: '#9a5800' }}>{info.recebimentos_sem_compra} recebimento(s) ainda sem a compra sincronizada (fornecedor desconhecido): entram depois da próxima sincronização completa.</div>
        )}
        {dados?.fornecedor?.nome_sscrop && dados.fornecedor.emitente && semAcento(dados.fornecedor.nome_sscrop) !== semAcento(dados.fornecedor.emitente) && (
          <div style={{ ...s.aviso, marginTop: 12 }}>
            Nas notas o emitente é <b>{dados.fornecedor.emitente}</b>; na SSCrop o mesmo CNPJ está cadastrado como <b>{dados.fornecedor.nome_sscrop}</b>. O cruzamento é pelo CNPJ.
          </div>
        )}
      </Painel>

      {!doc && <Painel><div style={s.aviso}>Escolha um fornecedor para ver o cruzamento.</div></Painel>}
      {doc && carregando && !dados && <Painel><div style={s.aviso}>Carregando…</div></Painel>}
      {dados && (
        <>
          <div style={s.cartoes}>
            <Kpi rotulo="Notas de compra" valor={t.notas} nota={`${fmtQ(t.quantidade, un)} · ${fmtMoeda(t.valor, 'R$')}`} icone="contrato" />
            <Kpi rotulo="Recebido no estoque" valor={fmtQ(t.recebido, un)} nota={t.quantidade ? `${((t.recebido / t.quantidade) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% do que veio nas notas` : '–'} icone="caminhao" />
            <Kpi rotulo="Notas sem recebimento" valor={t.pendentes} nota={t.pendentes ? `${fmtQ(t.quantidade_pendente, un)} · ${fmtMoeda(t.valor_pendente, 'R$')}` : 'todas recebidas'} corNota={t.pendentes ? COR.vermelho : COR.verdeForte} icone="relogio" />
            <Kpi rotulo="Quantidade diferente" valor={t.diferencas} nota={t.diferencas ? `${t.quantidade_diferenca > 0 ? '+' : ''}${fmtQ(t.quantidade_diferenca, un)} no total` : 'nenhuma'} corNota={t.diferencas ? '#9a5800' : COR.verdeForte} icone="balanca" />
            <Kpi rotulo="Recebido sem nota" valor={t.sem_nota} nota={t.sem_nota ? fmtQ(t.quantidade_sem_nota, un) : 'nenhum'} corNota={t.sem_nota ? COR.vermelho : COR.verdeForte} icone="sino" />
          </div>
          {dados.compras.length > 0 && (
            <Painel titulo="Compras de insumo lançadas na SSCrop" subtitulo="Quantidade comprada (lançamento de despesa do fornecedor) × o que já entrou no estoque pelos recebimentos.">
              <div style={{ overflowX: 'auto' }}>
                <table style={s.tabela}>
                  <thead><tr><th style={s.th}>Data</th><th style={s.th}>Documento</th><th style={s.th}>Insumo</th><th style={s.th}>Safra · fazenda</th>
                    <th style={{ ...s.th, textAlign: 'right' }}>Comprado</th><th style={{ ...s.th, textAlign: 'right' }}>Recebido</th><th style={{ ...s.th, textAlign: 'right' }}>Saldo a receber</th><th style={{ ...s.th, textAlign: 'right' }}>Valor</th></tr></thead>
                  <tbody>{dados.compras.map((c) => (
                    <tr key={c.id}>
                      <td style={{ ...s.td, whiteSpace: 'nowrap' }}>{fmtData(c.data)}</td><td style={s.td}>{c.documento || '–'}</td><td style={s.td}><b>{c.insumo}</b></td>
                      <td style={s.td}>{[c.safra, c.fazenda].filter(Boolean).join(' · ') || '–'}</td>
                      <td style={{ ...s.td, ...s.num }}>{fmtQ(c.comprado, un || 'kg')}</td>
                      <td style={{ ...s.td, ...s.num, fontWeight: 700 }}>{fmtQ(c.recebido, un || 'kg')}<div style={{ fontSize: 11, color: COR.suave, fontWeight: 400 }}>{c.recebimentos} recebimento(s) · {c.comprado ? ((c.recebido / c.comprado) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : 0}%</div></td>
                      <td style={{ ...s.td, ...s.num, color: c.saldo > 0.5 ? '#9a5800' : c.saldo < -0.5 ? COR.vermelho : COR.verdeForte, fontWeight: 700 }}>{fmtQ(c.saldo, un || 'kg')}</td>
                      <td style={{ ...s.td, ...s.num }}>{fmtMoeda(c.valor, c.moeda)}{c.moeda !== 'R$' && <div style={{ fontSize: 11, color: COR.suave }}>{fmtMoeda(c.valor_brl, 'R$')}</div>}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </Painel>
          )}
          <Painel titulo={dados.fornecedor.emitente || fmtDoc(doc)} subtitulo={`${fmtDoc(doc)} · ${dados.linhas.length} nota(s)${t.outras ? `, ${t.outras} de remessa/bonificação/outras (CFOP que não é compra)` : ''}`}
            acoes={t.outras ? <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}><input type="checkbox" checked={outras} onChange={(e) => setOutras(e.target.checked)} />Mostrar remessas e bonificações</label> : null}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
              {FILTROS.map(([k, n]) => <button key={k} type="button" style={estiloAba(filtro === k)} onClick={() => setFiltro(k)}>{n} ({contar(k)})</button>)}
            </div>
            {filtro !== 'sem_nota' && (
              <>
                {compras.length > 0 ? tabela(compras) : naoCompras.length === 0 && <div style={s.aviso}>Nenhuma nota neste filtro.</div>}
                {naoCompras.length > 0 && (
                  <>
                    <h3 style={{ fontSize: 15, margin: '22px 0 4px' }}>Remessas, bonificações e outras (CFOP que não é compra)</h3>
                    <div style={{ ...s.aviso, marginBottom: 8 }}>Não entram nos totais. A remessa por conta e ordem (x.923) leva a mercadoria; a compra é outra nota (x.120).</div>
                    {tabela(naoCompras)}
                  </>
                )}
              </>
            )}
            {(filtro === 'sem_nota' || (filtro === 'todas' && dados.sem_nota.length > 0)) && (
              <>
                <h3 style={{ fontSize: 15, margin: '22px 0 8px' }}>Recebido sem nota deste fornecedor</h3>
                {dados.sem_nota.length === 0 ? <div style={s.aviso}>Nenhum.</div> : (
                  <table style={s.tabela}>
                    <thead><tr><th style={s.th}>Data</th><th style={s.th}>Insumo</th><th style={s.th}>Documento</th><th style={{ ...s.th, textAlign: 'right' }}>Quantidade</th><th style={s.th}>Ponto de estoque</th><th style={s.th}>Safra</th></tr></thead>
                    <tbody>{dados.sem_nota.map((r) => (
                      <tr key={r.id}><td style={s.td}>{fmtData(r.data)}</td><td style={s.td}>{r.insumo}</td><td style={s.td}>{r.documento || '–'}<div style={{ fontSize: 12, color: COR.suave }}>{r.documento_tipo}</div></td>
                        <td style={{ ...s.td, ...s.num, fontWeight: 700 }}>{fmtQ(r.quantidade, un)}</td><td style={s.td}>{r.ponto_estoque}</td><td style={s.td}>{r.safra}</td></tr>
                    ))}</tbody>
                  </table>
                )}
              </>
            )}
          </Painel>
        </>
      )}
    </>
  );
}
