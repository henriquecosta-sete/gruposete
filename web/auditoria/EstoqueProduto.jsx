import React, { useEffect, useMemo, useState } from 'react';
import { pedir, fmtData, fmtHora, s, COR } from '../comum';

/**
 * Auditoria › Estoque por produto: escolhe a safra e o insumo; o servidor (server/auditoria-estoque.js) traz as compras,
 * as baixas (aplicações e outras saídas) e o estoque. O volume comprado/recebido, as saídas e o estoque têm que bater:
 * o balanço da safra, a conferência com os totais da SSCrop e o histórico das movimentações com o saldo.
 */

const AZUL = '#2853a8';
const AMBAR = '#9a5800';
const CINZA = '#5b6470';
const fmtQ = (v, un) => (v == null ? '–' : `${(Math.abs(v) < 0.0005 ? 0 : Number(v)).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}${un ? ` ${un}` : ''}`);
const difOk = (v, base = 0) => Math.abs(Number(v) || 0) <= Math.max(0.01, Math.abs(base) * 1e-6);
const rotulo = { fontSize: 11, fontWeight: 700, letterSpacing: 0.4, textTransform: 'uppercase', color: COR.suave };

const TIPOS = {
  recebimento: { nome: 'Recebimento', cor: COR.verdeForte, fundo: COR.verdeClaro },
  outra_entrada: { nome: 'Outra entrada', cor: AZUL, fundo: '#e6efff' },
  aplicacao: { nome: 'Aplicação', cor: COR.vermelho, fundo: '#fdecea' },
  outra_saida: { nome: 'Outra saída', cor: AMBAR, fundo: '#fff3d6' },
  transferencia: { nome: 'Transferência', cor: CINZA, fundo: '#eef0f3' },
};
// combustível: a entrada é a compra (não há recebimento) e a baixa é o abastecimento
const NOMES_COMBUSTIVEL = { recebimento: 'Compra', aplicacao: 'Abastecimento' };
const nomeTipo = (tipo, comb) => (comb && NOMES_COMBUSTIVEL[tipo]) || TIPOS[tipo]?.nome || tipo;
const Selo = ({ tipo, comb }) => {
  const x = TIPOS[tipo] || { nome: tipo, cor: CINZA, fundo: '#eee' };
  return <span style={{ padding: '2px 9px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, color: x.cor, background: x.fundo, whiteSpace: 'nowrap' }}>{nomeTipo(tipo, comb)}</span>;
};
const SEM_CAIXA_ALTA = { textTransform: 'none', letterSpacing: 'normal', fontWeight: 400 };

/** Campo do produto: procura o insumo ou o combustível pelo nome, pela categoria ou pelo código. */
function EscolherProduto({ valor, aoEscolher }) {
  const [busca, setBusca] = useState(null);
  const [achados, setAchados] = useState([]);
  useEffect(() => {
    const t = (busca || '').trim();
    if (t.length < 2) { setAchados([]); return undefined; }
    const h = setTimeout(() => pedir(`/auditoria/estoque/produtos?q=${encodeURIComponent(t)}`).then((r) => setAchados(r.produtos)).catch(() => setAchados([])), 250);
    return () => clearTimeout(h);
  }, [busca]);
  if (valor && busca === null) {
    return (
      <div style={{ ...s.select, ...SEM_CAIXA_ALTA, width: 420, display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }} onClick={() => setBusca('')} title="Trocar o produto">
        <div style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}>{valor.nome}
          <span style={{ fontWeight: 400, color: COR.suave }}> · {[valor.id, valor.categoria].filter(Boolean).join(' · ')}</span></div>
        <span style={{ color: AZUL, fontSize: 13, fontWeight: 600 }}>trocar</span>
      </div>
    );
  }
  return (
    <div style={{ position: 'relative' }}>
      <input style={{ ...s.select, ...SEM_CAIXA_ALTA, width: 420 }} autoFocus={busca !== null} placeholder="Insumo ou combustível: nome, categoria ou código" value={busca || ''}
        onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setBusca(valor ? null : ''); if (e.key === 'Enter' && achados[0]) { aoEscolher(achados[0]); setBusca(null); } }} />
      {(busca || '').trim().length >= 2 && (
        <div style={{ ...SEM_CAIXA_ALTA, position: 'absolute', zIndex: 30, left: 0, right: 0, top: 'calc(100% + 4px)', background: '#fff', border: `1px solid ${COR.borda}`, borderRadius: 10, boxShadow: '0 12px 30px rgba(0,0,0,0.12)', maxHeight: 320, overflowY: 'auto' }}>
          {!achados.length && <div style={{ padding: 12, ...s.aviso }}>Nenhum insumo ou combustível com esse nome.</div>}
          {achados.map((p) => (
            <button key={p.id} type="button" onClick={() => { aoEscolher(p); setBusca(null); }}
              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 12px', border: 'none', borderBottom: `1px solid ${COR.linha}`, background: '#fff', cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, color: COR.texto }}>
              {p.nome}<div style={{ fontSize: 12, color: COR.suave }}>{[p.id, p.categoria, p.unidade].filter(Boolean).join(' · ')}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Pontos de estoque × fazenda: o vínculo que separa o estoque por fazenda (a SSCrop não separa). */
function PontosFazenda({ aoSalvar, aoFechar }) {
  const [d, setD] = useState(null);
  const [mapa, setMapa] = useState({});
  const [tipos, setTipos] = useState({}); // armazém: true = próprio, false = de terceiro
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [ok, setOk] = useState('');
  useEffect(() => {
    pedir('/auditoria/estoque/pontos').then((x) => {
      setD(x); setMapa(Object.fromEntries(x.pontos.map((p) => [p.id, p.fazenda_id || ''])));
      setTipos(Object.fromEntries(x.pontos.filter((p) => p.usado_em === 'P').map((p) => [p.id, p.proprio])));
    }).catch((e) => setErro(e.message));
  }, []);
  const salvar = () => {
    setSalvando(true); setErro(''); setOk('');
    pedir('/auditoria/estoque/pontos', { method: 'POST', body: JSON.stringify({ pontos: d.pontos.map((p) => ({ id: p.id, fazenda_id: mapa[p.id] || null, ...(p.usado_em === 'P' ? { proprio: Boolean(tipos[p.id]) } : {}) })) }) })
      .then((x) => { setOk(`Salvo: ${x.vinculados} ponto(s) vinculado(s).`); aoSalvar(); }).catch((e) => setErro(e.message)).finally(() => setSalvando(false));
  };
  // P: armazéns (produção); o romaneio lista, no destino da carga, os armazéns da fazenda
  const grupos = [['I', 'Insumos'], ['F', 'Combustíveis'], ['P', 'Armazéns (produção) · destino do romaneio']];
  return (
    <section style={s.painel}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <h2 style={{ ...s.secao, margin: 0 }}>Pontos de estoque × fazenda</h2>
        <button type="button" style={s.botaoSec} onClick={aoFechar}>Fechar</button>
      </div>
      <div style={{ ...s.aviso, margin: '6px 0 12px' }}>O estoque da SSCrop é um só para o produto. Vincule cada ponto de estoque à fazenda dele: no filtro de fazenda, entram os recebimentos, as baixas e as outras movimentações dos pontos da fazenda; transferência para outra fazenda vira saída (e entrada na outra). A compra de combustível, que não tem ponto, vai pela fazenda do lançamento.</div>
      {erro && <div style={s.erro}>{erro}</div>}
      {!d ? <div style={s.aviso}>Carregando…</div> : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: 18 }}>
            {grupos.map(([k, nome]) => (
              <div key={k}>
                <div style={{ ...rotulo, marginBottom: 6 }}>{nome}</div>
                <table style={s.tabela}>
                  <tbody>
                    {d.pontos.filter((p) => p.usado_em === k).map((p) => (
                      <tr key={p.id}>
                        <td style={{ ...s.td, color: p.ativo ? COR.texto : COR.suave }}>{p.nome}{!p.ativo && ' (inativo)'}</td>
                        {k === 'P' && (
                          <td style={{ ...s.td, width: 190 }}>
                            <div style={{ display: 'inline-flex', border: `1px solid ${COR.borda}`, borderRadius: 8, overflow: 'hidden' }}>
                              {[[true, 'Próprio'], [false, 'Terceiro']].map(([v, rot]) => (
                                <button key={rot} type="button" disabled={!d.pode_editar} onClick={() => setTipos((m) => ({ ...m, [p.id]: v }))}
                                  style={{ border: 0, padding: '7px 12px', fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: d.pode_editar ? 'pointer' : 'default',
                                    background: Boolean(tipos[p.id]) === v ? COR.verdeForte : '#fff', color: Boolean(tipos[p.id]) === v ? '#fff' : COR.texto }}>{rot}</button>
                              ))}
                            </div>
                          </td>
                        )}
                        <td style={{ ...s.td, width: 250 }}>
                          <select style={{ ...s.lista, width: 240, borderColor: mapa[p.id] || (k === 'P' && !tipos[p.id]) ? undefined : AMBAR }} value={mapa[p.id] || ''} disabled={!d.pode_editar}
                            onChange={(e) => setMapa((m) => ({ ...m, [p.id]: e.target.value }))}>
                            <option value="">{k === 'P' && !tipos[p.id] ? '— todas as fazendas —' : '— sem fazenda —'}</option>
                            {d.fazendas.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 12 }}>
            {d.pode_editar ? <button type="button" style={s.botao} disabled={salvando} onClick={salvar}>{salvando ? 'Salvando…' : 'Salvar vínculos'}</button>
              : <span style={s.aviso}>Só quem edita a auditoria muda o vínculo.</span>}
            {ok && <span style={{ color: COR.verdeForte, fontWeight: 600 }}>{ok}</span>}
          </div>
        </>
      )}
    </section>
  );
}

/**
 * Quem e quando lançou o movimento na SSCrop, a pedido (a API não diz o usuário: traz quando foi criado e alterado e a
 * pessoa responsável informada no lançamento).
 */
const fmtQuando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');
function QuemLancou({ m }) {
  const [x, setX] = useState(null);
  const [estado, setEstado] = useState('');
  if (!m.lanc) return null;
  const buscar = (e) => {
    e.stopPropagation();
    setEstado('buscando');
    pedir(`/auditoria/estoque/lancamento?${new URLSearchParams({ tipo: m.lanc.tipo, id: m.lanc.id, data: m.lanc.data })}`)
      .then((r) => { setX(r); setEstado(''); }).catch((er) => setEstado(er.message));
  };
  const responsavel = (x && x.pessoa) || m.responsavel;
  if (!x) {
    return (
      <div style={{ fontSize: 11.5, marginTop: 2 }}>
        {estado === 'buscando' ? <span style={{ color: COR.suave }}>buscando na SSCrop…</span>
          : <button type="button" onClick={buscar} style={{ border: 'none', background: 'none', padding: 0, color: AZUL, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', fontSize: 11.5 }}>quem e quando lançou?</button>}
        {estado && estado !== 'buscando' && <span style={{ color: COR.vermelho, marginLeft: 6 }}>{estado}</span>}
      </div>
    );
  }
  const alterado = x.alterado_em && x.criado_em && Math.abs(new Date(x.alterado_em) - new Date(x.criado_em)) > 60000;
  return (
    <div style={{ fontSize: 11.5, marginTop: 2, color: COR.texto }}>
      Lançado na SSCrop em <b>{fmtQuando(x.criado_em)}</b>{alterado && <> · alterado em <b>{fmtQuando(x.alterado_em)}</b></>}
      {' · '}responsável: {responsavel ? <b>{responsavel}</b> : <span style={{ color: AMBAR, fontWeight: 600 }}>não informado</span>}
      <span style={{ color: COR.suave }}> (a SSCrop não informa o usuário que lançou)</span>
    </div>
  );
}

/** Uma linha do balanço: sinal, nome, quantidade. */
function LinhaBalanco({ sinal, nome, valor, un, forte, ajuda, cor, movs, aoVerNoHistorico }) {
  const [aberto, setAberto] = useState(false);
  const clicavel = Boolean(movs && movs.length);
  const maiores = clicavel && aberto ? [...movs].sort((a, b) => b.quantidade - a.quantidade).slice(0, 30) : [];
  return (
    <>
      <div title={clicavel ? `${ajuda ? `${ajuda}. ` : ''}Clique para ver os movimentos` : ajuda} onClick={clicavel ? () => setAberto((x) => !x) : undefined}
        style={{ display: 'grid', gridTemplateColumns: '22px 1fr auto', gap: 8, alignItems: 'baseline', padding: '7px 0', borderTop: forte ? `2px solid ${COR.texto}` : `1px solid ${COR.linha}`, fontWeight: forte ? 800 : 400, cursor: clicavel ? 'pointer' : 'default' }}>
        <span style={{ color: COR.suave, fontWeight: 700, textAlign: 'center' }}>{sinal}</span>
        <span>{nome}{clicavel && <span style={{ color: AZUL, fontSize: 12.5, fontWeight: 600, marginLeft: 8 }}>{aberto ? '▾' : '▸'} {movs.length} movimento{movs.length > 1 ? 's' : ''}</span>}</span>
        <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: forte ? 800 : 600, color: cor || COR.texto }}>{fmtQ(valor, un)}</span>
      </div>
      {aberto && clicavel && (
        <div style={{ margin: '2px 0 10px 30px', padding: '6px 10px', background: '#f7f8fa', borderRadius: 8, fontSize: 12.5 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              {maiores.map((m) => (
                <tr key={m.id} style={{ borderBottom: `1px solid ${COR.linha}` }}>
                  <td style={{ padding: '5px 6px', whiteSpace: 'nowrap', verticalAlign: 'top' }}>{m.data ? fmtData(m.data) : '–'}</td>
                  <td style={{ padding: '5px 6px', whiteSpace: 'nowrap', verticalAlign: 'top' }}>{m.documento || '–'}</td>
                  <td style={{ padding: '5px 6px', verticalAlign: 'top' }}>{m.quem || m.ponto || '–'}{m.detalhe && <div style={{ color: COR.suave }}>{m.detalhe}</div>}{m.quem && m.ponto && <div style={{ color: COR.suave }}>{m.ponto}</div>}<QuemLancou m={m} /></td>
                  <td style={{ padding: '5px 6px', textAlign: 'right', whiteSpace: 'nowrap', verticalAlign: 'top', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmtQ(m.quantidade, un)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, color: COR.suave }}>
            <span>{movs.length > 30 ? `Os 30 maiores de ${movs.length}.` : 'Do maior para o menor.'}</span>
            {aoVerNoHistorico && <button type="button" onClick={aoVerNoHistorico} style={{ border: 'none', background: 'none', color: AZUL, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12.5 }}>Ver no histórico (em ordem de data) ↓</button>}
          </div>
        </div>
      )}
    </>
  );
}

function baixarCsv(r) {
  const cab = ['Data', 'Movimento', 'Documento', 'Quem / onde', 'Ponto de estoque', 'Detalhe', 'Entrada', 'Saída', 'Saldo'];
  const n = (v) => (v == null ? '' : String(v).replace('.', ','));
  const linhas = r.historico.map((m) => [m.data || '', nomeTipo(m.tipo, r.combustivel), m.documento, m.quem, m.ponto, m.detalhe,
    m.sinal > 0 ? n(m.quantidade) : m.sinal === 0 ? `(${n(m.quantidade)})` : '', m.sinal < 0 ? n(m.quantidade) : '', n(m.saldo)]);
  const csv = [cab, ...linhas].map((l) => l.map((x) => `"${String(x ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' }));
  a.download = `estoque-${r.produto.id}-${r.safra ? r.safra.nome.replace(/\W+/g, '-') : 'tudo'}.csv`;
  a.click();
}

export default function EstoqueProduto({ safras, safraInicial }) {
  const [safra, setSafra] = useState(safraInicial || 'todas');
  const [produto, setProduto] = useState(null);
  const [fazenda, setFazenda] = useState('');
  const [fazendas, setFazendas] = useState([]);
  const [vinculo, setVinculo] = useState(false);
  const [r, setR] = useState(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [tipos, setTipos] = useState(() => new Set(Object.keys(TIPOS)));
  const [todos, setTodos] = useState(false);
  useEffect(() => { if (safraInicial && safra === 'todas') setSafra(safraInicial); }, [safraInicial]);

  const combustivel = produto?.tipo_sistema === 'F';
  // combustível: o saldo dos tanques antes da safra é calculado à parte (demora ~1 min na SSCrop) e fica guardado
  const [tanques, setTanques] = useState({ calculando: false, erro: '', feito: '' });
  const feitoRef = React.useRef('');
  // o que mudou antes da safra na SSCrop desde que o histórico dos tanques foi guardado (por isso é refeito)
  const motivoTanques = (x) => {
    const m = x?.passado_mudou;
    if (!m) return '';
    const nomes = { abastecido: 'abastecido', outras_entradas: 'outras entradas', outras_saidas: 'outras saídas' };
    return `Mudou lançamento de antes da safra na SSCrop (${Object.entries(m).map(([k, v]) => `${nomes[k]} ${v > 0 ? '+' : ''}${fmtQ(v, x.unidade || '')}`).join(', ')}). `;
  };
  const calcularTanques = (x) => {
    const k = `${x.produto?.id || produto?.id}|${safra}`;
    feitoRef.current = k;
    setTanques({ calculando: true, erro: '', feito: k });
    pedir('/auditoria/estoque/tanques', { method: 'POST', body: JSON.stringify({ produto: produto.id, safra }) })
      .then(() => { setTanques({ calculando: false, erro: '', feito: k }); consultar(); })
      .catch((e) => setTanques({ calculando: false, erro: e.message, feito: k }));
  };
  // abre com a última consulta gravada; se tiver mais de 10 min, busca de novo em segundo plano (a tela continua à mostra)
  const [atualizando, setAtualizando] = useState(false);
  const pedido = React.useRef(0);
  const consultar = (atualizar = false, fundo = false) => {
    if (!produto) return;
    if (combustivel && (!safra || safra === 'todas')) { setR(null); setErro('Para combustível, escolha uma safra: o histórico inteiro tem milhares de abastecimentos e a consulta à SSCrop passaria do tempo.'); return; }
    const n = ++pedido.current;
    if (fundo) setAtualizando(true); else { setCarregando(true); setErro(''); }
    pedir(`/auditoria/estoque?${new URLSearchParams({ produto: produto.id, safra: safra || 'todas', ...(fazenda ? { fazenda } : {}), ...(atualizar ? { atualizar: '1' } : {}) })}`)
      .then((x) => {
        if (n !== pedido.current) return;
        setR(x); setFazendas(x.fazendas || []); setErro('');
        if (x.combustivel && x.tanques_desatualizado && feitoRef.current !== `${produto.id}|${safra}`) calcularTanques(x);
        else if (!atualizar && Date.now() - Date.parse(x.consultado_em) > 10 * 60 * 1000) setTimeout(() => consultar(true, true), 0);
      }).catch((e) => { if (n !== pedido.current) return; setErro(e.message); if (!fundo) setR(null); })
      .finally(() => { if (n === pedido.current) { setCarregando(false); setAtualizando(false); } });
  };
  useEffect(() => { consultar(); }, [produto?.id, safra, fazenda]);

  const hist = useMemo(() => (r ? r.historico.filter((m) => tipos.has(m.tipo)) : []), [r, tipos]);
  const vistos = todos ? hist : hist.slice(-300);
  const un = r?.unidade || '';
  const p = r?.periodo;
  const bate = r && r.conferencia_ok && difOk(p.diferenca_hoje, r.estoque_sscrop);
  const comb = Boolean(r?.combustivel);
  // os movimentos de cada linha do balanço (o histórico é o período) e o atalho para filtrar o histórico por eles
  const doTipo = (tipo, sinal) => (r ? r.historico.filter((m) => m.tipo === tipo && (sinal == null || m.sinal === sinal)) : []);
  const verNoHistorico = (tipo) => () => { setTipos(new Set([tipo])); setTodos(true); setTimeout(() => document.getElementById('historico-estoque')?.scrollIntoView({ behavior: 'smooth' }), 50); };

  return (
    <>
      <section style={{ ...s.painel, padding: '16px 20px', display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label style={s.campo}>Safra
          <select style={{ ...s.lista, width: 190 }} value={safra} onChange={(e) => setSafra(e.target.value)}>
            <option value="todas">Todo o histórico</option>
            {(safras || []).map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </select>
        </label>
        <div style={s.campo}>Produto<EscolherProduto valor={produto} aoEscolher={(x) => { setProduto(x); setFazenda(''); setFazendas([]); }} /></div>
        <label style={s.campo}>Fazenda
          <select style={{ ...s.lista, width: 230 }} value={fazenda} disabled={!produto} onChange={(e) => setFazenda(e.target.value)}>
            <option value="">Todas as fazendas</option>
            {fazendas.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </select>
        </label>
        <button type="button" style={{ ...s.botaoSec, height: 44 }} onClick={() => setVinculo((v) => !v)} title="Vincular cada ponto de estoque a uma fazenda">Pontos × fazendas</button>
        {r && !carregando && (
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: COR.suave }}>{atualizando ? 'Atualizando com a SSCrop…' : `SSCrop consultada às ${fmtHora(r.consultado_em)}`}</span>
            <button type="button" style={{ ...s.botaoSec, height: 44 }} disabled={atualizando} onClick={() => consultar(true, true)}>Consultar de novo</button>
            <button type="button" style={{ ...s.botaoSec, height: 44 }} onClick={() => baixarCsv(r)}>Baixar planilha</button>
          </div>
        )}
      </section>

      {vinculo && <PontosFazenda aoFechar={() => setVinculo(false)} aoSalvar={() => consultar()} />}
      {erro && <div style={s.erro}>{erro}</div>}
      {!produto && <section style={s.painel}><div style={s.aviso}>Escolha a safra e o produto. O portal busca as compras, as baixas (aplicações, abastecimentos no caso de combustível, e outras saídas) e o estoque, confere se batem e monta o histórico das movimentações.</div></section>}
      {produto && carregando && (
        <section style={s.painel}><div style={s.aviso}>Consultando a SSCrop: {combustivel ? 'abastecimentos' : 'aplicações'}, outras movimentações, transferências e estoque de {produto.nome}. Na primeira consulta do produto pode levar alguns minutos; depois fica guardada por 10 minutos.</div></section>
      )}

      {r && !carregando && !r.tem_estoque && <section style={s.painel}><div style={s.aviso}>Este produto não aparece no estoque de insumos da SSCrop.</div></section>}
      {r && !carregando && r.tem_estoque && (
        <>
          {/* conclusão */}
          <section style={{ ...s.painel, borderLeft: `5px solid ${bate ? COR.verdeForte : COR.vermelho}`, padding: '16px 20px' }}>
            <div style={{ fontSize: 18, fontWeight: 800, color: bate ? COR.verdeForte : COR.vermelho }}>
              {!bate ? '⚠ Não bate: há diferença entre os movimentos e o estoque' : r.desde ? '✓ As compras batem com a SSCrop' : '✓ Compras, baixas e estoque batem'}
            </div>
            <div style={{ fontSize: 13.5, color: COR.suave, marginTop: 4 }}>
              {r.produto.nome} · {r.safra ? `${r.safra.nome} (${fmtData(r.safra.de)} a ${fmtData(r.safra.ate)})` : 'todo o histórico'}{r.fazenda ? ` · ${r.fazenda.nome}` : ''} · estoque na SSCrop hoje: <b style={{ color: COR.texto }}>{fmtQ(r.estoque_sscrop, un)}</b>
              {r.programadas.n > 0 && ` · ${r.programadas.n} aplicação(ões) programada(s), ainda não feita(s) (${fmtQ(r.programadas.quantidade, un)}), fora da conta`}
            </div>
          </section>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 14, marginBottom: 18 }}>
            {/* balanço do período */}
            <section style={{ ...s.painel, marginBottom: 0 }}>
              <h2 style={s.secao}>Balanço {r.safra ? `da ${r.safra.nome}` : 'de todo o histórico'}{r.fazenda ? ` · ${r.fazenda.nome}` : ''}</h2>
              <div style={{ ...s.aviso, marginBottom: 8 }}>{r.fazenda
                ? 'Pelos movimentos nos pontos de estoque vinculados à fazenda. Transferência para outra fazenda é saída; de outra fazenda, entrada.'
                : 'Pelas datas dos movimentos. Transferência só troca o ponto de estoque e não entra na conta.'}</div>
              {r.fazenda?.inicio_desconhecido && <div style={{ ...s.aviso, marginBottom: 8, color: AMBAR }}>{tanques.calculando
                ? `${motivoTanques(r)}Calculando o saldo de cada tanque antes da safra na SSCrop (leva cerca de 2 a 4 minutos)… Por enquanto o balanço abaixo é só o movimento da fazenda no período (começa em 0).`
                : `Combustível: o saldo dos tanques antes da safra ainda não foi calculado, então o balanço abaixo é só o movimento da fazenda no período (começa em 0).${tanques.erro ? ` ${tanques.erro}` : ''}`}</div>}
              {!r.fazenda && comb && !r.tanques?.length && (tanques.calculando || tanques.erro) && <div style={{ ...s.aviso, marginBottom: 8, color: AMBAR }}>{tanques.calculando
                ? `${motivoTanques(r)}Calculando o saldo de cada tanque antes da safra na SSCrop (leva cerca de 2 a 4 minutos)… A tabela "Saldo por tanque" aparece aqui embaixo quando terminar.`
                : `O saldo de cada tanque não foi calculado: ${tanques.erro}`}{!tanques.calculando && <> <button type="button" onClick={() => calcularTanques(r)} style={{ background: 'none', border: 0, padding: 0, color: '#2853a8', cursor: 'pointer', fontSize: 'inherit', fontFamily: 'inherit' }}>Tentar de novo</button></>}</div>}
              {r.compra_no_ponto && r.fazenda &&<div style={{ ...s.aviso, marginBottom: 8 }}>A compra de combustível não tem tanque: entra no ponto padrão ({r.compra_no_ponto}), como na SSCrop; para outra fazenda, sai por transferência.</div>}
              {r.fazenda?.inicial_fora && <div style={{ ...s.aviso, marginBottom: 8, color: AMBAR }}>O estoque inicial do cadastro ({fmtQ(r.estoque_inicial_cadastro, un)}) não tem ponto de estoque e fica fora da fazenda.</div>}
              <LinhaBalanco sinal="" nome={r.fazenda?.inicio_desconhecido ? 'Início (não conhecido)' : r.safra ? `Estoque no início (${fmtData(r.safra.de)})` : r.fazenda ? 'Início' : 'Estoque inicial do cadastro'} valor={p.inicio} un={un}
                ajuda={r.desde && !r.fazenda ? 'Calculado de trás para frente: o estoque de hoje na SSCrop menos o que entrou e mais o que saiu desde o início da safra' : undefined} />
              <LinhaBalanco sinal="+" nome={comb ? 'Comprado (entra direto no estoque)' : 'Recebido (entrada das compras)'} valor={p.recebido} un={un} movs={doTipo('recebimento')} aoVerNoHistorico={verNoHistorico('recebimento')} />
              <LinhaBalanco sinal="+" nome="Outras entradas" valor={p.outras_entradas} un={un} ajuda="Bonificação, remessa, ajuste de entrada" movs={doTipo('outra_entrada')} aoVerNoHistorico={verNoHistorico('outra_entrada')} />
              <LinhaBalanco sinal="−" nome={comb ? 'Abastecido (máquinas e veículos)' : 'Aplicado (baixas nas lavouras)'} valor={p.aplicado} un={un} movs={doTipo('aplicacao')} aoVerNoHistorico={verNoHistorico('aplicacao')} />
              {p.aplicado_por_safra.length > 1 && p.aplicado_por_safra.map((x) => (
                <div key={x.safra} style={{ display: 'grid', gridTemplateColumns: '22px 1fr auto', gap: 8, padding: '2px 0', fontSize: 12.5, color: COR.suave }}>
                  <span /><span>nos cultivos da {x.safra}</span><span style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtQ(x.quantidade, un)}</span>
                </div>
              ))}
              <LinhaBalanco sinal="−" nome="Outras saídas" valor={p.outras_saidas} un={un} ajuda="Sinistro, perda, venda, ajuste de saída" movs={doTipo('outra_saida')} aoVerNoHistorico={verNoHistorico('outra_saida')} />
              {r.fazenda && <LinhaBalanco sinal="+" nome="Transferido de outras fazendas" valor={p.transf_entrada} un={un} movs={doTipo('transferencia', 1)} aoVerNoHistorico={verNoHistorico('transferencia')} />}
              {r.fazenda && <LinhaBalanco sinal="−" nome="Transferido para outras fazendas" valor={p.transf_saida} un={un} movs={doTipo('transferencia', -1)} aoVerNoHistorico={verNoHistorico('transferencia')} />}
              <LinhaBalanco sinal="=" forte nome={r.safra && !r.safra.em_andamento ? `Estoque no fim (${fmtData(r.safra.ate)})` : 'Estoque calculado hoje'} valor={r.safra && !r.safra.em_andamento ? p.fim : p.hoje_calculado} un={un} />
              {r.safra && !r.safra.em_andamento && <LinhaBalanco sinal="" nome="Estoque calculado hoje (com os movimentos depois da safra)" valor={p.hoje_calculado} un={un} />}
              {!r.fazenda && <LinhaBalanco sinal="" nome="Estoque na SSCrop hoje" valor={r.estoque_sscrop} un={un} />}
              {!r.fazenda && <LinhaBalanco sinal="" nome="Diferença" valor={p.diferenca_hoje} un={un} cor={difOk(p.diferenca_hoje, r.estoque_sscrop) ? COR.verdeForte : COR.vermelho} />}
              {r.fazenda && <div style={{ fontSize: 12, color: COR.suave, marginTop: 6 }}>A SSCrop não dá o estoque por fazenda: a conferência com ela é do produto inteiro (abaixo).</div>}
              {r.fazenda && r.pontos_sem_fazenda.length > 0 && <div style={{ fontSize: 12, color: AMBAR, marginTop: 6 }}>⚠ Pontos com movimento no período e sem fazenda (ficam fora): {r.pontos_sem_fazenda.map((x) => `${x.nome} (${x.movimentos})`).join(', ')}. Vincule em Pontos × fazendas.</div>}
              {p.sem_data > 0 && <div style={{ fontSize: 12, color: AMBAR, marginTop: 6 }}>⚠ {p.sem_data} movimento(s) sem data: entram só no estoque de hoje.</div>}
              {r.tanques?.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>Saldo por tanque (calculado) · compare com o ponto de estoque na SSCrop</div>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead><tr style={{ color: COR.suave, fontSize: 11, textTransform: 'uppercase', letterSpacing: '.04em' }}>
                      <th style={{ textAlign: 'left', padding: '4px 6px' }}>Tanque</th>{!r.fazenda && <th style={{ textAlign: 'left', padding: '4px 6px' }}>Fazenda</th>}
                      <th style={{ textAlign: 'right', padding: '4px 6px' }}>{r.safra ? `Em ${fmtData(r.safra.de)}` : 'Início'}</th><th style={{ textAlign: 'right', padding: '4px 6px' }}>Hoje</th>
                    </tr></thead>
                    <tbody>
                      {r.tanques.map((t) => (
                        <tr key={t.id} style={{ borderTop: `1px solid ${COR.linha}` }}>
                          <td style={{ padding: '5px 6px' }}>{t.nome}{t.padrao && <span style={{ fontSize: 11.5, color: COR.suave }}> · padrão (recebe as compras)</span>}</td>
                          {!r.fazenda && <td style={{ padding: '5px 6px', color: t.fazenda ? COR.texto : AMBAR }}>{t.fazenda || 'sem fazenda'}</td>}
                          <td style={{ padding: '5px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtQ(t.inicio, un)}</td>
                          <td style={{ padding: '5px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: t.hoje < 0 ? COR.vermelho : COR.texto }}>{fmtQ(t.hoje, un)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div style={{ fontSize: 11.5, color: COR.suave, marginTop: 4 }}>
                    Histórico dos tanques antes da safra calculado em {fmtHora(r.tanques_calculado_em)}; fica guardado e é refeito sozinho se mudar algum lançamento de antes da safra na SSCrop.{' '}
                    {!tanques.calculando && <button type="button" onClick={() => calcularTanques(r)} style={{ background: 'none', border: 0, padding: 0, color: '#2853a8', cursor: 'pointer', fontSize: 11.5, fontFamily: 'inherit' }}>Recalcular</button>}
                    {tanques.calculando && `${motivoTanques(r)}Recalculando…`}
                  </div>
                </div>
              )}
            </section>

            {/* compras da safra × aplicado */}
            <section style={{ ...s.painel, marginBottom: 0 }}>
              <h2 style={s.secao}>Comprado × {comb ? 'abastecido' : 'aplicado'} {r.safra ? `na ${r.safra.nome}` : ''}{r.fazenda ? ` · ${r.fazenda.nome}` : ''}</h2>
              <div style={{ ...s.aviso, marginBottom: 8 }}>{comb ? (r.compras_safra.criterio === 'periodo' ? `Compras e abastecimentos no período da safra (${fmtData(r.safra.de)} a ${r.safra.ate ? fmtData(r.safra.ate) : 'hoje'}), pela data do lançamento` : 'Compras lançadas na safra e abastecimentos no período da safra') : 'Compras lançadas na safra e aplicações nos cultivos da safra'}{r.fazenda ? `; na ${r.fazenda.nome}: as compras lançadas para a fazenda e as baixas dos pontos de estoque dela` : ''}.</div>
              <LinhaBalanco sinal="" nome="Comprado" valor={r.compras_safra.comprado} un={un} />
              {!comb && <LinhaBalanco sinal="" nome="Recebido dessas compras" valor={r.compras_safra.recebido} un={un} />}
              {!comb && <LinhaBalanco sinal="" nome="A receber" valor={r.compras_safra.a_receber} un={un} cor={r.compras_safra.a_receber > 0 ? AMBAR : undefined} />}
              <LinhaBalanco sinal="−" nome={comb ? 'Abastecido no período' : 'Aplicado na safra'} valor={r.compras_safra.aplicado} un={un} />
              <LinhaBalanco sinal="=" forte nome={r.compras_safra.sobra >= 0 ? `Sobra (comprado e não ${comb ? 'abastecido' : 'aplicado'})` : `${comb ? 'Abastecido' : 'Aplicado'} além do comprado (veio do estoque)`} valor={Math.abs(r.compras_safra.sobra)} un={un} />
              {r.compras_safra.fora_do_periodo?.n > 0 && (
                <div style={{ fontSize: 12.5, color: AMBAR, marginTop: 8 }}>
                  Fora da conta: {r.compras_safra.fora_do_periodo.n} {r.compras_safra.fora_do_periodo.n === 1 ? 'compra lançada' : 'compras lançadas'} na {r.safra.nome} com data fora do período
                  ({fmtQ(r.compras_safra.fora_do_periodo.quantidade, un)}; compra antecipada ou data errada no lançamento).
                </div>
              )}
              {r.compras_safra.outra_safra?.n > 0 && (
                <div style={{ fontSize: 12.5, color: AMBAR, marginTop: 4 }}>
                  Na conta, mas lançadas em outra safra: {r.compras_safra.outra_safra.n} {r.compras_safra.outra_safra.n === 1 ? 'compra' : 'compras'} do período
                  ({fmtQ(r.compras_safra.outra_safra.quantidade, un)}, na {r.compras_safra.outra_safra.safras.join(', ')}): confira a safra do lançamento na SSCrop.
                </div>
              )}
              {r.compras_safra.lista.length > 0 && (
                <div style={{ marginTop: 12, maxHeight: 220, overflowY: 'auto' }}>
                  <table style={{ ...s.tabela, fontSize: 12.5 }}>
                    <thead><tr><th style={s.th}>Compra</th><th style={s.th}>Fornecedor</th><th style={{ ...s.th, ...s.num }}>Comprado</th><th style={{ ...s.th, ...s.num }}>Recebido</th></tr></thead>
                    <tbody>
                      {r.compras_safra.lista.map((c) => (
                        <tr key={c.id}>
                          <td style={s.td}>{fmtData(c.data)}<div style={{ fontSize: 11, color: COR.suave }}>{c.documento || '–'}</div></td>
                          <td style={s.td}>{c.fornecedor || '–'}{!r.safra && c.safra && <div style={{ fontSize: 11, color: COR.suave }}>{c.safra}</div>}</td>
                          <td style={{ ...s.td, ...s.num, whiteSpace: 'nowrap' }}>{fmtQ(c.quantidade, un)}</td>
                          <td style={{ ...s.td, ...s.num, whiteSpace: 'nowrap', color: c.recebido + 0.001 < c.quantidade ? AMBAR : undefined }}>{fmtQ(c.recebido, un)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          {/* conferência com os totais da SSCrop */}
          <section style={s.painel}>
            <h2 style={s.secao}>Conferência com a SSCrop (todo o histórico do produto)</h2>
            {r.desde && <div style={{ ...s.aviso, marginBottom: 10, color: AMBAR }}>Combustível: os abastecimentos e as outras movimentações foram buscados a partir de {fmtData(r.desde)} (o histórico inteiro tem milhares de abastecimentos). Aqui fica a conferência das compras; o estoque do início da safra é o de hoje na SSCrop menos o que entrou e mais o que saiu desde então.</div>}
            <div style={{ ...s.aviso, marginBottom: 10 }}>O total de cada coluna do estoque da SSCrop × a soma dos movimentos que o portal encontrou. Diferença aqui indica movimento que não está nos relatórios (ou lançado com outro produto).</div>
            <table style={s.tabela}>
              <thead><tr><th style={s.th}>Item</th><th style={{ ...s.th, ...s.num }}>Estoque da SSCrop</th><th style={{ ...s.th, ...s.num }}>Soma dos movimentos</th><th style={{ ...s.th, ...s.num }}>Diferença</th><th style={s.th} /></tr></thead>
              <tbody>
                {r.conferencia.map((x) => {
                  const ok = difOk(x.diferenca, r.estoque_sscrop);
                  return (
                    <tr key={x.chave}>
                      <td style={{ ...s.td, fontWeight: x.chave === 'estoque' ? 800 : 400 }}>{x.nome}</td>
                      <td style={{ ...s.td, ...s.num }}>{fmtQ(x.sscrop, un)}</td>
                      <td style={{ ...s.td, ...s.num }}>{fmtQ(x.portal, un)}</td>
                      <td style={{ ...s.td, ...s.num, fontWeight: 700, color: ok ? COR.verdeForte : COR.vermelho }}>{ok ? '0' : fmtQ(x.diferenca, un)}</td>
                      <td style={{ ...s.td, color: ok ? COR.verdeForte : COR.vermelho, fontWeight: 700 }}>{ok ? '✓' : '⚠'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {r.estoque_inicial_cadastro !== 0 && <div style={{ fontSize: 12, color: COR.suave, marginTop: 6 }}>Estoque inicial do cadastro na SSCrop: {fmtQ(r.estoque_inicial_cadastro, un)}.</div>}
          </section>

          {/* histórico */}
          <section style={s.painel}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
              <div>
                <h2 id="historico-estoque" style={s.secao}>Histórico das movimentações</h2>
                <div style={s.aviso}>{r.safra ? `Na ${r.safra.nome}` : 'Todo o histórico'}, em ordem de data. {r.fazenda
                  ? `Só os movimentos dos pontos de estoque da ${r.fazenda.nome}; o saldo começa em ${fmtQ(p.inicio, un)}.`
                  : `O saldo começa no estoque do início (${fmtQ(p.inicio, un)}).`}</div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {Object.entries(TIPOS).map(([k, x]) => {
                  const n = r.historico.filter((m) => m.tipo === k).length;
                  const ativo = tipos.has(k);
                  return (
                    <button key={k} type="button" onClick={() => setTipos((t) => { const c = new Set(t); if (c.has(k)) c.delete(k); else c.add(k); return c; })}
                      style={{ padding: '4px 12px', borderRadius: 999, cursor: 'pointer', fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit', border: `1px solid ${ativo ? x.cor : COR.borda}`, background: ativo ? x.fundo : '#fff', color: ativo ? x.cor : COR.suave }}>
                      {nomeTipo(k, comb)} ({n})
                    </button>
                  );
                })}
              </div>
            </div>
            {!hist.length ? <div style={s.aviso}>Nenhuma movimentação {r.safra ? 'na safra' : ''} com esse filtro.</div> : (
              <div style={{ overflowX: 'auto' }}>
                {!todos && hist.length > 300 && <button type="button" style={{ ...s.botaoSec, marginBottom: 8, padding: '5px 12px', fontSize: 12 }} onClick={() => setTodos(true)}>Mostrar as {hist.length - 300} mais antigas</button>}
                <table style={{ ...s.tabela, fontSize: 13 }}>
                  <thead>
                    <tr><th style={s.th}>Data</th><th style={s.th}>Movimento</th><th style={s.th}>Documento</th><th style={s.th}>Quem / onde</th><th style={s.th}>Ponto de estoque</th>
                      <th style={{ ...s.th, ...s.num }}>Entrada</th><th style={{ ...s.th, ...s.num }}>Saída</th><th style={{ ...s.th, ...s.num }}>Saldo</th></tr>
                  </thead>
                  <tbody>
                    {vistos.map((m) => (
                      <tr key={m.id}>
                        <td style={{ ...s.td, whiteSpace: 'nowrap' }}>{m.data ? fmtData(m.data) : '–'}</td>
                        <td style={s.td}><Selo tipo={m.tipo} comb={comb} /></td>
                        <td style={{ ...s.td, whiteSpace: 'nowrap' }}>{m.documento || '–'}</td>
                        <td style={s.td}>{m.quem || '–'}{m.detalhe && <div style={{ fontSize: 11.5, color: COR.suave, maxWidth: 380 }}>{m.detalhe}</div>}<QuemLancou m={m} /></td>
                        <td style={{ ...s.td, fontSize: 12 }}>{m.ponto || '–'}</td>
                        <td style={{ ...s.td, ...s.num, whiteSpace: 'nowrap', color: COR.verdeForte }}>{m.sinal > 0 ? fmtQ(m.quantidade, un) : m.sinal === 0 ? <span style={{ color: CINZA }} title="Transferência: não muda o total">({fmtQ(m.quantidade, un)})</span> : ''}</td>
                        <td style={{ ...s.td, ...s.num, whiteSpace: 'nowrap', color: COR.vermelho }}>{m.sinal < 0 ? fmtQ(m.quantidade, un) : ''}</td>
                        <td style={{ ...s.td, ...s.num, whiteSpace: 'nowrap', fontWeight: 700, color: m.saldo < -0.001 ? COR.vermelho : COR.texto }}>{fmtQ(m.saldo, un)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}

