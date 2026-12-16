import React, { useEffect, useState } from 'react';
import { COR, s, fmtData, fmtMoeda, fmtNum } from '../comum';
import { sup, postar, Janela, entrada, rotulo, botaoPeq, tdM } from './base';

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

const itemVazio = () => ({ descricao: '', quantidade: '1', unidade: 'UN', preco_unitario: '' });
const num = (v) => Number(String(v || '').replace(/\./g, '').replace(',', '.')) || 0;

export default function JanelaPedidoDireto({ cadastros, aoFechar, aoCriar }) {
  const [modo, setModo] = useState('nota'); // nota | digitar
  const [busca, setBusca] = useState('');
  const [notas, setNotas] = useState(null);
  const [nota, setNota] = useState(null);
  const [form, setForm] = useState({ responsavel_id: '', fazenda_id: '', observacao: '', fornecedor: '', documento: '' });
  const [itens, setItens] = useState([itemVazio()]);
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
    setSalvando(true);
    try {
      const corpo = { responsavel_id: form.responsavel_id, fazenda_id: form.fazenda_id || null, observacao: form.observacao };
      const r = await postar('/pedidos-diretos', modo === 'nota' ? { ...corpo, nota_chave: nota.chave }
        : { ...corpo, fornecedor: form.fornecedor, documento: form.documento, itens: itens.filter((i) => i.descricao.trim()) });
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
                        : <button type="button" style={botaoPeq} onClick={async () => { try { setNota({ ...n, ...(await sup(`/notas/${encodeURIComponent(n.chave)}`)) }); } catch { setNota(n); } }}>Escolher</button>}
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
          {nota.itens?.length > 0 && (
            <table style={{ ...s.tabela, marginTop: 8, fontSize: 13 }}>
              <tbody>
                {nota.itens.map((i, k) => (
                  <tr key={k}><td style={tdM}>{i.descricao}</td><td style={{ ...tdM, ...s.num }}>{fmtNum(i.quantidade, Number.isInteger(Number(i.quantidade)) ? 0 : 2)} {i.unidade}</td><td style={{ ...tdM, ...s.num }}>{fmtMoeda(i.valor_total, 'R$')}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {modo === 'digitar' && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12 }}>
            <label style={rotulo}>Fornecedor<input style={entrada} value={form.fornecedor} onChange={(e) => mudar('fornecedor', e.target.value)} /></label>
            <label style={rotulo}>CNPJ<input style={entrada} value={form.documento} onChange={(e) => mudar('documento', e.target.value)} /></label>
          </div>
          <table style={{ ...s.tabela, marginTop: 12 }}>
            <thead><tr><th style={s.th}>Item</th><th style={{ ...s.th, textAlign: 'right' }}>Quantidade</th><th style={s.th}>Un.</th><th style={{ ...s.th, textAlign: 'right' }}>Valor unitário (R$)</th><th style={{ ...s.th, textAlign: 'right' }}>Total</th><th style={s.th} /></tr></thead>
            <tbody>
              {itens.map((i, k) => {
                const m = (c, v) => setItens((l) => l.map((x, j) => (j === k ? { ...x, [c]: v } : x)));
                return (
                  <tr key={k}>
                    <td style={tdM}><input style={{ ...entrada, width: '100%' }} value={i.descricao} onChange={(e) => m('descricao', e.target.value)} /></td>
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
      <label style={{ ...rotulo, marginTop: 12 }}>Observação (por que foi compra direta, para que foi)<input style={entrada} value={form.observacao} onChange={(e) => mudar('observacao', e.target.value)} /></label>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
        <button type="button" style={s.botaoSec} onClick={aoFechar}>Cancelar</button>
        <button type="button" style={s.botao} disabled={salvando} onClick={salvar}>{salvando ? 'Lançando…' : 'Lançar pedido direto'}</button>
      </div>
    </Janela>
  );
}
