import React, { useEffect, useState } from 'react';
import { COR, s, fmtData, fmtMoeda, fmtNum } from '../comum';
import { sup, postar, Janela, entrada, rotulo, botaoPeq, tdM, TIPO_NOME, Etiqueta } from './base';
import { CampoImobilizado, PONTO_PADRAO } from './Formulario';
import { TabelaSaldos, Recebimentos, EtiquetaSituacao, JanelaRecebimento } from './Logistica';

/**
 * Pedido direto: compra feita fora do fluxo (ninguém abriu solicitação nem cotação), registrada quando a nota chega
 * para o lançamento. Escolhe a nota do receptor da SSCrop (fornecedor, valor e itens vêm dela) ou, se a nota ainda
 * não chegou, digita o fornecedor e os itens (a nota é ligada depois em "Buscar nota fiscal").
 * Rotas: /sup/pedidos-diretos, /sup/notas-busca e /sup/responsaveis-compra (server/rotas/suprimentos.js).
 */

/** Campo cadastrável "Responsável pela Compra": escolhe da lista ou cadastra um nome novo ali mesmo. */
export function CampoResponsavel({ valor, aoMudar, setErro }) {
  const [lista, setLista] = useState([]);
  const [novo, setNovo] = useState(null); // texto do nome sendo cadastrado
  const [gerir, setGerir] = useState(false);
  const carregar = () => sup('/responsaveis-compra').then((r) => setLista(r.responsaveis)).catch((e) => setErro(e.message));
  useEffect(() => { carregar(); }, []);
  const ativos = lista.filter((x) => Number(x.ativo));
  const cadastrar = async () => {
    if (!novo || !novo.trim()) return;
    try {
      const r = await postar('/responsaveis-compra', { nome: novo.trim() });
      setNovo(null); await carregar(); aoMudar(r.id);
    } catch (x) { setErro(x.message); }
  };
  const renomear = async (x) => {
    const nome = window.prompt('Nome do responsável pela compra:', x.nome);
    if (nome === null || !nome.trim()) return;
    try { await postar(`/responsaveis-compra/${x.id}`, { nome: nome.trim() }); carregar(); } catch (e) { setErro(e.message); }
  };
  const desativar = async (x) => {
    if (!window.confirm(`Tirar ${x.nome} da lista? Os pedidos já lançados continuam com o nome.`)) return;
    try { await postar(`/responsaveis-compra/${x.id}`, { ativo: false }); if (valor === x.id) aoMudar(''); carregar(); } catch (e) { setErro(e.message); }
  };
  return (
    <div style={rotulo}>
      Responsável pela Compra
      {novo === null ? (
        <div style={{ display: 'flex', gap: 6 }}>
          <select style={{ ...entrada, flex: 1 }} value={valor || ''} onChange={(e) => (e.target.value === '__novo' ? setNovo('') : aoMudar(e.target.value))}>
            <option value="">— escolha —</option>
            {ativos.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            <option value="__novo">+ Cadastrar novo responsável…</option>
          </select>
          {ativos.length > 0 && <button type="button" style={{ ...botaoPeq, height: 40 }} title="Corrigir ou tirar nomes da lista" onClick={() => setGerir((g) => !g)}>{gerir ? 'Fechar lista' : 'Editar lista'}</button>}
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 6 }}>
          <input style={{ ...entrada, flex: 1 }} autoFocus placeholder="Nome de quem fez a compra" value={novo}
            onChange={(e) => setNovo(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); cadastrar(); } if (e.key === 'Escape') setNovo(null); }} />
          <button type="button" style={{ ...s.botao, height: 40, padding: '0 14px' }} disabled={!novo.trim()} onClick={cadastrar}>Cadastrar</button>
          <button type="button" style={{ ...s.botaoSec, height: 40, padding: '0 14px' }} onClick={() => setNovo(null)}>Cancelar</button>
        </div>
      )}
      {gerir && novo === null && (
        <div style={{ border: `1px solid ${COR.borda}`, borderRadius: 10, padding: '6px 10px', marginTop: 2, textTransform: 'none', letterSpacing: 0, fontWeight: 400 }}>
          {ativos.map((x) => (
            <div key={x.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', fontSize: 13.5, color: COR.texto }}>
              <span style={{ flex: 1 }}>{x.nome}</span>
              <button type="button" style={botaoPeq} onClick={() => renomear(x)}>Corrigir nome</button>
              <button type="button" style={{ ...botaoPeq, color: COR.vermelho }} onClick={() => desativar(x)}>Tirar da lista</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Produto da SSCrop do item (obrigatório no pedido direto: a categoria do item vem dele). Procura por nome, código ou
 * fabricante; escolhido, mostra o nome e a categoria com "Trocar".
 */
export function CampoProduto({ valor, aoMudar, sugestao = '' }) {
  const [busca, setBusca] = useState(null); // null: fechado (mostra o escolhido)
  const [achados, setAchados] = useState([]);
  useEffect(() => {
    const t0 = (busca || '').trim();
    if (t0.length < 2) { setAchados([]); return undefined; }
    const h = setTimeout(() => sup(`/itens?q=${encodeURIComponent(t0)}`).then((r) => setAchados(r.itens)).catch(() => setAchados([])), 250);
    return () => clearTimeout(h);
  }, [busca]);
  if (valor && busca === null) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={valor.nome}>{valor.nome}</div>
          <div style={{ fontSize: 11.5, color: COR.suave }}>{[valor.id, valor.categoria].filter(Boolean).join(' · ')}</div>
        </div>
        <button type="button" style={botaoPeq} onClick={() => setBusca('')}>Trocar</button>
      </div>
    );
  }
  const aberto = (busca || '').trim().length >= 2;
  return (
    <div style={{ position: 'relative', minWidth: 0 }}>
      <input style={{ ...entrada, width: '100%', borderColor: valor ? COR.borda : '#e0a46a' }} autoFocus={busca !== null}
        placeholder={sugestao ? `Produto da SSCrop (ex.: ${sugestao.slice(0, 30)})` : 'Procurar o produto da SSCrop'} value={busca || ''}
        onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setBusca(null); if (e.key === 'Enter' && achados[0]) { e.preventDefault(); aoMudar(achados[0]); setBusca(null); } }} />
      {aberto && (
        <div style={{ position: 'absolute', zIndex: 30, left: 0, right: 0, top: 'calc(100% + 4px)', minWidth: 320, background: '#fff', border: `1px solid ${COR.borda}`, borderRadius: 10, boxShadow: '0 12px 30px rgba(0,0,0,0.12)', maxHeight: 260, overflowY: 'auto' }}>
          {!achados.length && <div style={{ padding: 10, ...s.aviso }}>Nada no cadastro da SSCrop. Cadastrou agora? Use “Atualizar produtos” no alto da tela.</div>}
          {achados.map((it) => (
            <button key={it.id} type="button" onClick={() => { aoMudar(it); setBusca(null); }}
              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 12px', border: 'none', borderBottom: `1px solid ${COR.linha}`, background: '#fff', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, color: COR.texto }}>
              {it.nome}{it.fabricante ? <span style={{ color: COR.suave }}> · {it.fabricante}</span> : null}
              <div style={{ fontSize: 11.5, color: COR.suave }}>{[it.id, it.categoria, it.unidade].filter(Boolean).join(' · ')}</div>
            </button>
          ))}
        </div>
      )}
      {valor && busca !== null && <button type="button" style={{ ...botaoPeq, marginTop: 4 }} onClick={() => setBusca(null)}>Manter {valor.nome.slice(0, 24)}</button>}
    </div>
  );
}

/** Destino da compra (como na solicitação): estoque com o ponto de estoque, ou aplicação direta na máquina. */
const pontoPadrao = (cad) => (cad?.pontos_estoque || []).find((x) => PONTO_PADRAO.test(String(x.nome).trim()))?.id || '';
export function CamposDestino({ cadastros, valor, aoMudar }) {
  const escolha = (ativo) => ({ flex: 1, height: 40, borderRadius: 10, border: `1.5px solid ${ativo ? COR.verde : COR.borda}`, background: ativo ? COR.verdeClaro : '#fff',
    color: ativo ? COR.verdeForte : COR.texto, fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12, alignItems: 'end' }}>
        <div style={rotulo}>Destino
          <div style={{ display: 'flex', gap: 8 }}>
            {Object.entries(TIPO_NOME).map(([k, v]) => <button key={k} type="button" style={escolha(valor.tipo === k)} onClick={() => aoMudar({ ...valor, tipo: k, ponto_estoque_id: valor.ponto_estoque_id || pontoPadrao(cadastros) })}>{v}</button>)}
          </div>
        </div>
        {valor.tipo === 'estoque' && (
          <label style={rotulo}>Ponto de estoque
            <select style={entrada} value={valor.ponto_estoque_id || ''} onChange={(e) => aoMudar({ ...valor, ponto_estoque_id: e.target.value })}>
              <option value="">—</option>
              {(cadastros?.pontos_estoque || []).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </select>
          </label>
        )}
      </div>
      {valor.tipo === 'aplicacao' && (
        <div style={{ ...rotulo, gap: 8 }}>Imobilizado · máquina onde será aplicado
          <CampoImobilizado valor={valor.imob} aoMudar={(m) => aoMudar({ ...valor, imob: m })} />
        </div>
      )}
    </div>
  );
}
/** Corpo do destino para o servidor. */
const corpoDestino = (d) => ({ tipo: d.tipo, ponto_estoque_id: d.tipo === 'estoque' ? d.ponto_estoque_id || null : null, imobilizado_id: d.tipo === 'aplicacao' && d.imob ? d.imob.id : null });
/** O que falta escolher no destino ('' = completo). */
const faltaDestino = (d) => (!d.tipo ? 'Escolha o destino: estoque ou aplicação direta.' : d.tipo === 'estoque' && !d.ponto_estoque_id ? 'Escolha o ponto de estoque.'
  : d.tipo === 'aplicacao' && !d.imob ? 'Escolha a máquina (imobilizado) onde será aplicado.' : '');

const itemVazio = () => ({ produto: null, quantidade: '1', unidade: '', preco_unitario: '' });
const num = (v) => Number(String(v || '').replace(/\./g, '').replace(',', '.')) || 0;

export default function JanelaPedidoDireto({ cadastros, aoFechar, aoCriar }) {
  const [modo, setModo] = useState('nota'); // nota | digitar
  const [busca, setBusca] = useState('');
  const [notas, setNotas] = useState(null);
  const [nota, setNota] = useState(null);
  const [form, setForm] = useState({ responsavel_id: '', fazenda_id: '', observacao: '', fornecedor: '', documento: '' });
  const [itens, setItens] = useState([itemVazio()]);
  const [produtosNota, setProdutosNota] = useState([]); // produto da SSCrop de cada linha da nota
  const [destino, setDestino] = useState(() => ({ tipo: 'estoque', ponto_estoque_id: pontoPadrao(cadastros), imob: null }));
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const mudar = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    if (modo !== 'nota' || busca.trim().length < 3) { setNotas(null); return undefined; }
    const h = setTimeout(() => sup(`/notas-busca?q=${encodeURIComponent(busca.trim())}`).then((r) => setNotas(r.notas)).catch((e) => setErro(e.message)), 300);
    return () => clearTimeout(h);
  }, [busca, modo]);

  const totalDigitado = itens.reduce((t, i) => t + num(i.quantidade) * num(i.preco_unitario), 0);
  const salvar = async () => {
    setErro('');
    if (!form.responsavel_id) { setErro('Escolha (ou cadastre) o responsável pela compra.'); return; }
    if (modo === 'nota' && !nota) { setErro('Escolha a nota fiscal, ou use "A nota ainda não chegou".'); return; }
    if (faltaDestino(destino)) { setErro(faltaDestino(destino)); return; }
    const linhas = modo === 'nota' ? (nota.itens?.length ? nota.itens.length : 1) : 0;
    const semNota = modo === 'nota' ? Array.from({ length: linhas }, (_, k) => produtosNota[k]).filter((x) => !x).length : 0;
    const usados = itens.filter((i) => i.produto || num(i.preco_unitario) > 0);
    const semDig = modo === 'digitar' ? usados.filter((i) => !i.produto).length : 0;
    if (semNota || semDig) { setErro(`Escolha o produto da SSCrop em cada item (${semNota || semDig} sem produto).`); return; }
    setSalvando(true);
    try {
      const corpo = { responsavel_id: form.responsavel_id, fazenda_id: form.fazenda_id || null, observacao: form.observacao, ...corpoDestino(destino) };
      const r = await postar('/pedidos-diretos', modo === 'nota' ? { ...corpo, nota_chave: nota.chave, produtos: Array.from({ length: linhas }, (_, k) => produtosNota[k]?.id || null) }
        : { ...corpo, fornecedor: form.fornecedor, documento: form.documento,
          itens: usados.map((i) => ({ item_id: i.produto.id, descricao: i.produto.nome, unidade: i.unidade, quantidade: i.quantidade, preco_unitario: i.preco_unitario })) });
      aoCriar(r);
    } catch (x) { setErro(x.message); } finally { setSalvando(false); }
  };

  const aba = (k, t) => (
    <button type="button" onClick={() => { setModo(k); setErro(''); }}
      style={{ padding: '7px 14px', borderRadius: 999, border: `1px solid ${modo === k ? COR.verde : COR.borda}`, background: modo === k ? COR.verdeClaro : '#fff',
        color: modo === k ? COR.verdeForte : COR.texto, fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'inherit' }}>{t}</button>
  );
  return (
    <Janela titulo="Pedido direto" subtitulo="Compra feita fora da solicitação de compras: registre a nota que chegou e quem fez a compra. Não passa por aprovação; fica registrado quem lançou." largura={900} aoFechar={aoFechar}>
      {erro && <div style={s.erro}>{erro}</div>}
      <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
        {aba('nota', 'Escolher a nota fiscal')}
        {aba('digitar', 'A nota ainda não chegou')}
      </div>

      {modo === 'nota' && !nota && (
        <>
          <input style={{ ...entrada, width: '100%' }} autoFocus placeholder="Procurar a nota no receptor da SSCrop: número, fornecedor ou CNPJ" value={busca} onChange={(e) => setBusca(e.target.value)} />
          {notas && !notas.length && <div style={{ ...s.aviso, marginTop: 10 }}>Nenhuma nota encontrada. Se ela ainda não chegou no receptor, use "A nota ainda não chegou".</div>}
          {notas && notas.length > 0 && (
            <table style={{ ...s.tabela, marginTop: 10 }}>
              <thead><tr><th style={s.th}>Nota</th><th style={s.th}>Fornecedor</th><th style={s.th}>Emissão</th><th style={{ ...s.th, textAlign: 'right' }}>Valor</th><th style={s.th} /></tr></thead>
              <tbody>
                {notas.map((n) => (
                  <tr key={n.chave}>
                    <td style={tdM}><b>{n.numero}{n.serie ? `-${n.serie}` : ''}</b><div style={{ fontSize: 12, color: COR.suave }}>{n.tipo === 'nfse' ? 'NFS-e' : 'NF-e'}</div></td>
                    <td style={tdM}>{n.fornecedor}<div style={{ fontSize: 12, color: COR.suave }}>{n.fornecedor_doc}</div></td>
                    <td style={tdM}>{fmtData(n.emissao)}</td>
                    <td style={{ ...tdM, ...s.num, fontWeight: 700 }}>{fmtMoeda(n.valor_total, 'R$')}</td>
                    <td style={{ ...tdM, textAlign: 'right' }}>
                      {n.pedido ? <span style={{ fontSize: 12.5, color: COR.suave }}>já no {n.pedido}</span>
                        : <button type="button" style={botaoPeq} onClick={async () => {
                          try { const nn = { ...n, ...(await sup(`/notas/${encodeURIComponent(n.chave)}`)) }; setNota(nn); setProdutosNota((nn.itens || []).map((i) => i.produto || null)); }
                          catch { setNota(n); setProdutosNota([]); } }}>Escolher</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}

      {modo === 'nota' && nota && (
        <div style={{ border: `1.5px solid ${COR.verde}`, borderRadius: 12, padding: '12px 16px', background: '#f6fbf3' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'baseline' }}>
            <div><b>NF {nota.numero}{nota.serie ? `-${nota.serie}` : ''}</b> · {nota.fornecedor} <span style={{ color: COR.suave }}>{nota.fornecedor_doc}</span></div>
            <div style={{ fontWeight: 800 }}>{fmtMoeda(nota.valor_total, 'R$')} <button type="button" style={{ ...botaoPeq, marginLeft: 8 }} onClick={() => setNota(null)}>Trocar nota</button></div>
          </div>
          <div style={{ fontSize: 12.5, color: COR.suave, marginTop: 2 }}>emitida em {fmtData(nota.emissao)}</div>
          <table style={{ ...s.tabela, marginTop: 8, fontSize: 13 }}>
            <thead><tr><th style={s.th}>Item da nota</th><th style={{ ...s.th, textAlign: 'right' }}>Quantidade</th><th style={{ ...s.th, textAlign: 'right' }}>Total</th><th style={{ ...s.th, width: '40%' }}>Produto da SSCrop (obrigatório)</th></tr></thead>
            <tbody>
              {(nota.itens?.length ? nota.itens : [{ descricao: `Nota ${nota.numero || ''} de ${nota.fornecedor || ''}`, quantidade: 1, valor_total: nota.valor_total }]).map((i, k) => (
                <tr key={k}>
                  <td style={tdM}>{i.descricao}{i.codigo && <div style={{ fontSize: 11.5, color: COR.suave }}>cód. {i.codigo}</div>}</td>
                  <td style={{ ...tdM, ...s.num, whiteSpace: 'nowrap' }}>{fmtNum(i.quantidade, Number.isInteger(Number(i.quantidade)) ? 0 : 2)} {i.unidade}</td>
                  <td style={{ ...tdM, ...s.num, whiteSpace: 'nowrap' }}>{fmtMoeda(i.valor_total, 'R$')}</td>
                  <td style={tdM}><CampoProduto valor={produtosNota[k]} sugestao={i.descricao} aoMudar={(pr) => setProdutosNota((l) => { const c = [...l]; c[k] = pr; return c; })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {nota.itens?.some((i) => i.produto) && <div style={{ fontSize: 12, color: COR.suave, marginTop: 4 }}>Produtos sugeridos pelas notas anteriores deste fornecedor: confira.</div>}
        </div>
      )}

      {modo === 'digitar' && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12 }}>
            <label style={rotulo}>Fornecedor<input style={entrada} value={form.fornecedor} onChange={(e) => mudar('fornecedor', e.target.value)} /></label>
            <label style={rotulo}>CNPJ<input style={entrada} value={form.documento} onChange={(e) => mudar('documento', e.target.value)} /></label>
          </div>
          <table style={{ ...s.tabela, marginTop: 12 }}>
            <thead><tr><th style={s.th}>Produto da SSCrop</th><th style={{ ...s.th, textAlign: 'right' }}>Quantidade</th><th style={s.th}>Un.</th><th style={{ ...s.th, textAlign: 'right' }}>Valor unitário (R$)</th><th style={{ ...s.th, textAlign: 'right' }}>Total</th><th style={s.th} /></tr></thead>
            <tbody>
              {itens.map((i, k) => {
                const m = (c, v) => setItens((l) => l.map((x, j) => (j === k ? { ...x, [c]: v } : x)));
                return (
                  <tr key={k}>
                    <td style={{ ...tdM, minWidth: 260 }}><CampoProduto valor={i.produto} aoMudar={(pr) => setItens((l) => l.map((x, j) => (j === k ? { ...x, produto: pr, unidade: x.unidade || pr.unidade || '' } : x)))} /></td>
                    <td style={tdM}><input style={{ ...entrada, width: 90, textAlign: 'right' }} inputMode="decimal" value={i.quantidade} onChange={(e) => m('quantidade', e.target.value)} /></td>
                    <td style={tdM}><input style={{ ...entrada, width: 70 }} value={i.unidade} onChange={(e) => m('unidade', e.target.value)} /></td>
                    <td style={tdM}><input style={{ ...entrada, width: 120, textAlign: 'right' }} inputMode="decimal" value={i.preco_unitario} onChange={(e) => m('preco_unitario', e.target.value)} /></td>
                    <td style={{ ...tdM, ...s.num }}>{fmtMoeda(num(i.quantidade) * num(i.preco_unitario), 'R$')}</td>
                    <td style={tdM}>{itens.length > 1 && <button type="button" style={{ ...botaoPeq, color: COR.vermelho }} onClick={() => setItens((l) => l.filter((_, j) => j !== k))}>×</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, alignItems: 'center' }}>
            <button type="button" style={botaoPeq} onClick={() => setItens((l) => [...l, itemVazio()])}>+ Item</button>
            <b>Total {fmtMoeda(totalDigitado, 'R$')}</b>
          </div>
        </>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12, marginTop: 16 }}>
        <CampoResponsavel valor={form.responsavel_id} aoMudar={(v) => mudar('responsavel_id', v)} setErro={setErro} />
        <label style={rotulo}>Fazenda
          <select style={entrada} value={form.fazenda_id} onChange={(e) => mudar('fazenda_id', e.target.value)}>
            <option value="">—</option>
            {(cadastros?.fazendas || []).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
          </select>
        </label>
      </div>
      <div style={{ marginTop: 12 }}><CamposDestino cadastros={cadastros} valor={destino} aoMudar={setDestino} /></div>
      <label style={{ ...rotulo, marginTop: 12 }}>Observação (por que foi compra direta, para que foi)<input style={entrada} value={form.observacao} onChange={(e) => mudar('observacao', e.target.value)} /></label>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
        <button type="button" style={s.botaoSec} onClick={aoFechar}>Cancelar</button>
        <button type="button" style={s.botao} disabled={salvando} onClick={salvar}>{salvando ? 'Lançando…' : 'Lançar pedido direto'}</button>
      </div>
    </Janela>
  );
}

/** Pedido direto aberto pela lista: quem comprou, destino (estoque ou máquina), nota e itens; acerta o destino. */
export function JanelaDetalheDireto({ id, cadastros, eu, aoFechar, aoMudar }) {
  const [d, setD] = useState(null);
  const [receber, setReceber] = useState(false);
  const [erro, setErro] = useState('');
  const [editar, setEditar] = useState(null); // { destino, fazenda_id }
  const carregar = () => sup(`/pedidos/${id}/detalhe`).then(setD).catch((e) => setErro(e.message));
  useEffect(() => { carregar(); }, [id]);
  const salvar = async () => {
    const falta = faltaDestino(editar.destino);
    if (falta) { setErro(falta); return; }
    setErro('');
    try { await postar(`/pedidos/${id}/destino`, { ...corpoDestino(editar.destino), fazenda_id: editar.fazenda_id || null }); setEditar(null); carregar(); aoMudar?.(); } catch (x) { setErro(x.message); }
  };
  const p = d?.pedido;
  const campo = (rot, valor) => (
    <div><div style={{ fontSize: 11.5, fontWeight: 700, color: COR.suave, textTransform: 'uppercase', letterSpacing: 0.5 }}>{rot}</div><div style={{ fontSize: 14, marginTop: 2 }}>{valor || '–'}</div></div>
  );
  return (
    <Janela titulo={p ? `Pedido direto · ${p.codigo}` : 'Pedido direto'} subtitulo={p ? `${p.fornecedor}${p.documento ? ` · ${p.documento}` : ''}` : ''} largura={900} aoFechar={aoFechar}>
      {erro && <div style={s.erro}>{erro}</div>}
      {!d ? (!erro && 'Carregando…') : (
        <>
          <div style={{ background: COR.fundo, borderRadius: 12, padding: '14px 16px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 14 }}>
            {campo('Destino', p.tipo ? <b>{TIPO_NOME[p.tipo]}</b> : <span style={{ color: '#9a5800', fontWeight: 700 }}>não informado</span>)}
            {p.tipo === 'estoque' && campo('Ponto de estoque', p.ponto_estoque)}
            {p.tipo === 'aplicacao' && campo('Máquina (imobilizado)', [p.imobilizado_codigo, p.imobilizado_descricao].filter(Boolean).join(' · '))}
            {campo('Fazenda', p.fazenda)}
            {campo('Responsável pela compra', p.responsavel)}
            {campo('Lançado', `${fmtData(p.aprovado_em)} por ${p.aprovador || '–'}`)}
            {campo('Nota fiscal', p.nota_numero ? <Etiqueta texto={`NF ${p.nota_numero}${p.nota_serie ? `-${p.nota_serie}` : ''}`} cor={COR.verdeForte} fundo={COR.verdeClaro} /> : 'ainda sem NF')}
            {campo('Valor', <b>{fmtMoeda(p.valor_total, 'R$')}</b>)}
          </div>
          {p.situacao === 'cancelado' && <div style={{ ...s.erro, marginTop: 10 }}><b>Pedido cancelado.</b>{p.motivo ? ` Motivo: ${p.motivo}` : ''}</div>}
          {p.observacao && <div style={{ ...s.aviso, marginTop: 10 }}><b>Observação:</b> {p.observacao}</div>}
          {d.pode_editar && !editar && (
            <div style={{ marginTop: 10 }}><button type="button" style={botaoPeq} onClick={() => setEditar({ fazenda_id: p.fazenda_id || '',
              destino: { tipo: p.tipo || 'estoque', ponto_estoque_id: p.ponto_estoque_id || '', imob: p.imobilizado_id ? { id: p.imobilizado_id, codigo: p.imobilizado_codigo, descricao: p.imobilizado_descricao } : null } })}>
              {p.tipo ? 'Alterar destino' : 'Informar destino'}</button></div>
          )}
          {editar && (
            <div style={{ border: `1px solid ${COR.borda}`, borderRadius: 12, padding: 14, marginTop: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <CamposDestino cadastros={cadastros} valor={editar.destino} aoMudar={(v) => setEditar({ ...editar, destino: v })} />
              <label style={{ ...rotulo, maxWidth: 320 }}>Fazenda
                <select style={entrada} value={editar.fazenda_id} onChange={(e) => setEditar({ ...editar, fazenda_id: e.target.value })}>
                  <option value="">—</option>
                  {(cadastros?.fazendas || []).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                </select>
              </label>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" style={s.botaoSec} onClick={() => setEditar(null)}>Cancelar</button>
                <button type="button" style={s.botao} onClick={salvar}>Salvar destino</button>
              </div>
            </div>
          )}
          {d.pode_editar && d.itens.some((i) => !i.produto) && (
            <div style={{ ...s.aviso, marginTop: 12, color: '#9a5800' }}>⚠ {d.itens.filter((i) => !i.produto).length} item(ns) sem o produto da SSCrop: escolha abaixo (a categoria do item no Painel de compras vem dele).</div>
          )}
          <table style={{ ...s.tabela, marginTop: 14 }}>
            <thead><tr><th style={s.th}>#</th><th style={s.th}>Item</th><th style={s.th}>Produto da SSCrop</th><th style={{ ...s.th, textAlign: 'right' }}>Quantidade</th><th style={{ ...s.th, textAlign: 'right' }}>Valor unitário</th><th style={{ ...s.th, textAlign: 'right' }}>Total</th></tr></thead>
            <tbody>
              {d.itens.map((i, k) => (
                <tr key={k}>
                  <td style={tdM}>{k + 1}</td>
                  <td style={tdM}>{i.codigo && <div style={{ fontSize: 12, color: COR.suave }}>{i.codigo}</div>}<b>{i.descricao}</b></td>
                  <td style={{ ...tdM, minWidth: 220 }}>
                    {d.pode_editar ? (
                      <CampoProduto valor={i.produto} sugestao={i.descricao} aoMudar={async (pr) => {
                        setErro('');
                        try { await postar(`/pedidos/${id}/produtos`, { itens: [{ ordem: i.ordem, item_id: pr.id }] }); carregar(); aoMudar?.(); } catch (x) { setErro(x.message); }
                      }} />
                    ) : i.produto ? <span style={{ fontSize: 13 }}>{i.produto.nome}<div style={{ fontSize: 11.5, color: COR.suave }}>{i.produto.categoria || ''}</div></span>
                      : <span style={{ color: COR.suave }}>–</span>}
                  </td>
                  <td style={{ ...tdM, ...s.num }}>{fmtNum(i.quantidade, Number.isInteger(Number(i.quantidade)) ? 0 : 2)} {i.unidade}</td>
                  <td style={{ ...tdM, ...s.num }}>{fmtMoeda(i.preco_unitario, 'R$')}</td>
                  <td style={{ ...tdM, ...s.num, fontWeight: 700 }}>{fmtMoeda(Number(i.quantidade) * Number(i.preco_unitario), 'R$')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {p.situacao !== 'cancelado' && (
            <div style={{ marginTop: 18 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
                <b style={{ fontSize: 15 }}>Recebimento</b><EtiquetaSituacao st={p.situacao} />
                {d.pode_receber && <button type="button" style={{ ...botaoPeq, marginLeft: 'auto', background: COR.verde, color: '#fff', borderColor: COR.verde }} onClick={() => setReceber(true)}>{p.fazenda_confirmador_id ? 'Confirmar recebimento na fazenda' : 'Receber pedido'}</button>}
              </div>
              <TabelaSaldos p={p} />
              {p.recebimentos.length ? <Recebimentos p={p} divergencias={d.divergencias} /> : <div style={{ fontSize: 13, color: COR.suave, marginTop: 6 }}>Ainda não recebido pelo almoxarifado.</div>}
            </div>
          )}
        </>
      )}
      {receber && <JanelaRecebimento p={p} divergencias={d.divergencias} usuarios={d.usuarios || []} eu={eu} aoFechar={() => setReceber(false)}
        aoSalvar={() => { setReceber(false); carregar(); aoMudar?.(); }} />}
    </Janela>
  );
}
