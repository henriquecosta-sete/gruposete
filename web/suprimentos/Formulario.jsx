import React, { useEffect, useRef, useState } from 'react';
import { COR, s, fmtNum } from '../comum';
import { Painel } from '../ui';
import { sup, postar, entrada, rotulo, botaoPeq, PRIORIDADE_COR, PRIORIDADE_NOME, TIPO_NOME, tdM, CampoBusca } from './base';

const TIPO_SISTEMA = { I: 'Insumo', F: 'Combustível', O: 'Outros' };
// padrões da solicitação nova (pelo nome no cadastro da SSCrop)
const FAZENDA_PADRAO = /^fazenda prata$/i;
const PONTO_PADRAO = /^almoxarifado$/i;
export const TIPO_MAQUINA = { M: 'Máquina', I: 'Implemento', C: 'Veículo', O: 'Outros', T: 'Terceiro' };

/** Dados da máquina: marca, chassi/placa e ano de fabricação (o que tiver no cadastro). */
export function DadosMaquina({ m }) {
  const campos = [['Código', m.codigo], ['Descrição', m.descricao], ['Tipo', TIPO_MAQUINA[m.tipo_maquina]], ['Marca / obs.', m.marca], ['Chassi / placa', m.chassi], ['Ano de fabricação', m.ano_fabricacao]]
    .filter(([, v]) => v != null && v !== '');
  return (
    <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap' }}>
      {campos.map(([k, v]) => (
        <div key={k}><div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: COR.suave }}>{k}</div><div style={{ fontWeight: 700, marginTop: 3, fontSize: 14.5, color: COR.texto, textTransform: 'none', letterSpacing: 0 }}>{v}</div></div>
      ))}
    </div>
  );
}

const TIPO_COR = { I: ['#2f6f1f', '#e4f4da'], F: ['#8a5a00', '#fff1d6'], O: ['#2853a8', '#e6efff'] };

/** Código do item (SSCrop) em destaque. */
function Codigo({ children }) {
  return (
    <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12.5, fontWeight: 600, color: COR.texto, background: COR.trilha,
      borderRadius: 6, padding: '3px 7px', whiteSpace: 'nowrap' }}>{children}</span>
  );
}

function Pilula({ texto, cor, fundo }) {
  return <span style={{ fontSize: 11.5, fontWeight: 700, color: cor, background: fundo, borderRadius: 999, padding: '3px 9px', whiteSpace: 'nowrap' }}>{texto}</span>;
}

/** Tipo (insumo, combustível, outros), categoria e unidade do item. */
function Etiquetas({ it, semUnidade }) {
  const [cor, fundo] = TIPO_COR[it.tipo_sistema] || [COR.suave, COR.trilha];
  return (
    <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      {TIPO_SISTEMA[it.tipo_sistema] && <Pilula texto={TIPO_SISTEMA[it.tipo_sistema]} cor={cor} fundo={fundo} />}
      {it.categoria && <Pilula texto={it.categoria} cor={COR.suave} fundo={COR.trilha} />}
      {!semUnidade && it.unidade && <Pilula texto={it.unidade} cor={COR.suave} fundo="#fff" />}
    </span>
  );
}

const GRADE_ITEM = { display: 'grid', gridTemplateColumns: '30px minmax(0, 1fr) 190px minmax(150px, 260px) 34px', gap: 14, alignItems: 'center' };

/** Item escolhido (linha da tabela, alternando o fundo): número, descrição, código e etiquetas, quantidade com a unidade, observação e remover. */
function ItemEscolhido({ n, it, aoMudar, aoTirar }) {
  const [foco, setFoco] = useState(false);
  const vazio = !String(it.quantidade || '').trim();
  const borda = foco ? COR.verde : vazio ? '#e0a63a' : COR.borda;
  const semBorda = { border: 'none', outline: 'none', fontFamily: 'inherit', background: 'transparent', color: COR.texto };
  return (
    <div style={{ ...GRADE_ITEM, padding: '10px 14px', background: n % 2 ? '#fff' : '#f7faf6', borderTop: n > 1 ? `1px solid ${COR.linha}` : 'none' }}>
      <span style={{ width: 28, height: 28, borderRadius: 999, background: COR.verdeClaro, color: COR.verdeForte, fontWeight: 800, fontSize: 13,
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{n}</span>
      <div style={{ minWidth: 0 }}>
        {it.item_id
          ? <div style={{ fontWeight: 700, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={it.descricao}>{it.descricao}</div>
          : <input style={{ ...entrada, width: '100%', height: 36, fontWeight: 600 }} value={it.descricao} placeholder="Descrição do item livre" onChange={(e) => aoMudar('descricao', e.target.value)} />}
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 5 }}>
          {it.item_id ? <Codigo>{it.codigo}</Codigo> : <Pilula texto="Item livre" cor="#8a5a00" fundo="#fff1d6" />}
          <Etiquetas it={it} semUnidade />
          {it.fabricante && <span style={{ fontSize: 12.5, color: COR.suave }}>{it.fabricante}</span>}
        </div>
      </div>
      <div>
        <div style={{ display: 'flex', alignItems: 'stretch', height: 42, border: `1.5px solid ${borda}`, borderRadius: 10, overflow: 'hidden',
          boxShadow: foco ? '0 0 0 3px #e4f4da' : 'none', background: vazio && !foco ? '#fffaf0' : '#fff' }}>
          <input data-qtd inputMode="decimal" placeholder="Qtd." value={it.quantidade} onFocus={() => setFoco(true)} onBlur={() => setFoco(false)}
            onChange={(e) => aoMudar('quantidade', e.target.value)} style={{ ...semBorda, flex: 1, minWidth: 0, textAlign: 'right', padding: '0 10px', fontSize: 15, fontWeight: 700 }} />
          <input value={it.unidade || ''} placeholder="un." title="Unidade" onChange={(e) => aoMudar('unidade', e.target.value)}
            style={{ ...semBorda, width: 58, textAlign: 'center', fontSize: 13, color: COR.suave, background: COR.fundo, borderLeft: `1px solid ${COR.borda}` }} />
        </div>
        {vazio && <div style={{ fontSize: 11.5, color: '#9a6a00', marginTop: 3, textAlign: 'right' }}>informe a quantidade</div>}
      </div>
      <input style={{ ...entrada, width: '100%', height: 42 }} placeholder="Observação (opcional)" value={it.observacao || ''} onChange={(e) => aoMudar('observacao', e.target.value)} />
      <button type="button" aria-label="Tirar item" title="Tirar item" onClick={aoTirar}
        style={{ width: 34, height: 34, borderRadius: 8, border: `1px solid ${COR.borda}`, background: '#fff', color: COR.vermelho, fontSize: 18, lineHeight: 1, cursor: 'pointer' }}>×</button>
    </div>
  );
}

/** Campo do imobilizado (máquina) da SSCrop: busca por código, descrição, marca ou chassi. */
function CampoImobilizado({ valor, aoMudar }) {
  const [busca, setBusca] = useState('');
  const [lista, setLista] = useState([]);
  const [aberto, setAberto] = useState(false);
  // a lista abre ao clicar no campo ou ao digitar
  const mostrar = aberto || busca.trim().length > 0;
  useEffect(() => {
    if (!mostrar) return undefined;
    const h = setTimeout(() => sup(`/maquinas?q=${encodeURIComponent(busca.trim())}`).then((r) => setLista(r.maquinas)).catch(() => setLista([])), 200);
    return () => clearTimeout(h);
  }, [busca, mostrar]);
  if (valor) {
    return (
      <div style={{ border: `1.5px solid ${COR.verde}`, background: COR.verdeClaro, borderRadius: 12, padding: '12px 14px', display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <div style={{ flex: 1 }}><DadosMaquina m={valor} /></div>
        <button type="button" style={botaoPeq} onClick={() => aoMudar(null)}>Trocar</button>
      </div>
    );
  }
  return (
    <div style={{ position: 'relative' }}>
      <CampoBusca placeholder="Código (IMOB…), descrição, marca ou chassi" value={busca}
        onFocus={() => setAberto(true)} onBlur={() => setTimeout(() => setAberto(false), 200)} onChange={(e) => setBusca(e.target.value)} />
      {mostrar && (
        <div style={{ position: 'absolute', zIndex: 21, left: 0, right: 0, top: 54, background: '#fff', border: `1px solid ${COR.borda}`, borderRadius: 12, boxShadow: '0 12px 30px rgba(0,0,0,0.12)', maxHeight: 300, overflowY: 'auto', textTransform: 'none', letterSpacing: 0, fontWeight: 400 }}>
          {!lista.length && <div style={{ padding: 12, ...s.aviso }}>Nenhuma máquina encontrada. Sincronize os cadastros se acabou de cadastrar na SSCrop.</div>}
          {lista.map((m) => (
            <button key={m.id} type="button" onMouseDown={() => { aoMudar(m); setBusca(''); setAberto(false); }}
              style={{ display: 'flex', width: '100%', textAlign: 'left', gap: 12, padding: '9px 12px', border: 'none', borderBottom: `1px solid ${COR.linha}`, background: '#fff', cursor: 'pointer', fontFamily: 'inherit', fontSize: 14 }}>
              <span style={{ color: COR.suave, minWidth: 82 }}>{m.codigo || '–'}</span>
              <span style={{ flex: 1 }}><b>{m.descricao}</b>{m.marca ? <span style={{ color: COR.suave }}> · {m.marca}</span> : null}</span>
              <span style={{ color: COR.suave, fontSize: 12 }}>{[m.chassi, m.ano_fabricacao].filter(Boolean).join(' · ')}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Solicitação de compra: cabeçalho (aplicação direta ou estoque, prioridade, fazenda, safra, ponto de estoque, data de
 * necessidade) e itens puxados da SSCrop (código, descrição, unidade) com a quantidade.
 */
export default function Formulario({ cadastros, inicial, aoSalvar, aoCancelar }) {
  const [cab, setCab] = useState(() => ({
    tipo: inicial?.solicitacao?.tipo || 'aplicacao', prioridade: inicial?.solicitacao?.prioridade || 'normal',
    fazenda_id: inicial?.solicitacao?.fazenda_id || '', safra_id: inicial?.solicitacao?.safra_id || (cadastros?.safras || []).find((x) => Number(x.padrao))?.id || '',
    ponto_estoque_id: inicial?.solicitacao?.ponto_estoque_id || '', necessidade_em: (inicial?.solicitacao?.necessidade_em || '').slice(0, 10),
    observacao: inicial?.solicitacao?.observacao || '',
  }));
  // solicitação nova: Fazenda Prata e ponto de estoque Almoxarifado (os cadastros podem chegar depois da tela abrir)
  useEffect(() => {
    if (inicial || !cadastros) return;
    const faz = (cadastros.fazendas || []).find((f) => FAZENDA_PADRAO.test(String(f.nome).trim()));
    const pto = (cadastros.pontos_estoque || []).find((p) => PONTO_PADRAO.test(String(p.nome).trim()));
    setCab((c) => ({ ...c, fazenda_id: c.fazenda_id || (faz ? faz.id : ''), ponto_estoque_id: c.ponto_estoque_id || (pto ? pto.id : ''),
      safra_id: c.safra_id || ((cadastros.safras || []).find((x) => Number(x.padrao))?.id ?? '') }));
  }, [cadastros, inicial]);
  const [imob, setImob] = useState(() => inicial?.imobilizado?.id ? inicial.imobilizado : null);
  const [itens, setItens] = useState(() => (inicial?.itens || []).map((i) => ({ ...i, quantidade: String(i.quantidade).replace('.', ',') })));
  const [busca, setBusca] = useState('');
  const [achados, setAchados] = useState([]);
  const [buscando, setBuscando] = useState(false);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const refBusca = useRef(null);

  useEffect(() => {
    const t = busca.trim();
    if (t.length < 2) { setAchados([]); return undefined; }
    setBuscando(true);
    const h = setTimeout(() => sup(`/itens?q=${encodeURIComponent(t)}`).then((r) => setAchados(r.itens)).catch(() => setAchados([])).finally(() => setBuscando(false)), 250);
    return () => clearTimeout(h);
  }, [busca]);

  const mudar = (k, v) => setCab((c) => ({ ...c, [k]: v }));
  const adicionar = (it) => {
    setItens((l) => [...l, { item_id: it.id, codigo: String(it.id), descricao: it.nome, unidade: it.unidade || '', quantidade: '', observacao: '',
      // só para exibir (o servidor não grava)
      tipo_sistema: it.tipo_sistema, categoria: it.categoria, fabricante: it.fabricante }]);
    setBusca(''); setAchados([]);
    setTimeout(() => { const q = document.querySelectorAll('[data-qtd]'); if (q.length) q[q.length - 1].focus(); }, 30);
  };
  const livre = () => { setItens((l) => [...l, { item_id: null, codigo: '', descricao: busca.trim(), unidade: '', quantidade: '', observacao: '' }]); setBusca(''); setAchados([]);
    setTimeout(() => { const q = document.querySelectorAll('[data-qtd]'); if (q.length) q[q.length - 1].focus(); }, 30); };
  const mudarItem = (i, k, v) => setItens((l) => l.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  const salvar = async (enviar) => {
    setErro('');
    if (!itens.length) { setErro('Inclua pelo menos um item.'); return; }
    setSalvando(true);
    try {
      const r = await postar('/solicitacoes', { ...cab, imobilizado_id: cab.tipo === 'aplicacao' && imob ? imob.id : null, id: inicial?.solicitacao?.id, enviar, itens });
      aoSalvar(r.id);
    } catch (e) { setErro(e.message); } finally { setSalvando(false); }
  };

  const escolha = (ativo, cores) => ({ boxSizing: 'border-box', height: 40, padding: '0 14px', whiteSpace: 'nowrap', borderRadius: 10, cursor: 'pointer', fontSize: 14, fontWeight: 700, fontFamily: 'inherit',
    border: `1.5px solid ${ativo ? (cores?.texto || COR.verdeForte) : COR.borda}`, background: ativo ? (cores?.fundo || COR.verdeClaro) : '#fff', color: ativo ? (cores?.texto || COR.verdeForte) : COR.suave });

  return (
    <Painel titulo={inicial ? `Editar ${inicial.solicitacao.codigo}` : 'Nova solicitação de compra'} subtitulo="Os itens vêm do cadastro da SSCrop (insumos, combustíveis e outros). Item fora do cadastro: digite a descrição e use “Item livre”." semRolagem>
      {erro && <div style={s.erro}>{erro}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 16, marginBottom: 18, alignItems: 'end' }}>
        <div style={rotulo}>Destino
          <div style={{ display: 'flex', gap: 8 }}>
            {Object.entries(TIPO_NOME).map(([k, v]) => <button key={k} type="button" style={escolha(cab.tipo === k)} onClick={() => mudar('tipo', k)}>{v}</button>)}
          </div>
        </div>
        <div style={rotulo}>Prioridade
          <div style={{ display: 'flex', gap: 6 }}>
            {Object.entries(PRIORIDADE_NOME).map(([k, v]) => <button key={k} type="button" style={{ ...escolha(cab.prioridade === k, PRIORIDADE_COR[k]), padding: '0 4px', fontSize: 13, flex: '1 1 0', minWidth: 0 }} onClick={() => mudar('prioridade', k)}>{v}</button>)}
          </div>
        </div>
        <label style={rotulo}>Necessário até
          <input type="date" style={entrada} value={cab.necessidade_em} onChange={(e) => mudar('necessidade_em', e.target.value)} />
        </label>
        <label style={rotulo}>Fazenda
          <select style={{ ...s.lista, width: '100%', height: 40 }} value={cab.fazenda_id} onChange={(e) => mudar('fazenda_id', e.target.value)}>
            <option value="">–</option>
            {(cadastros?.fazendas || []).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
          </select>
        </label>
        <label style={rotulo}>Safra
          <select style={{ ...s.lista, width: '100%', height: 40 }} value={cab.safra_id} onChange={(e) => mudar('safra_id', e.target.value)}>
            <option value="">–</option>
            {(cadastros?.safras || []).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
          </select>
        </label>
        {cab.tipo === 'estoque' && (
          <label style={rotulo}>Ponto de estoque
            <select style={{ ...s.lista, width: '100%', height: 40 }} value={cab.ponto_estoque_id} onChange={(e) => mudar('ponto_estoque_id', e.target.value)}>
              <option value="">–</option>
              {(cadastros?.pontos_estoque || []).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </select>
          </label>
        )}
      </div>

      {cab.tipo === 'aplicacao' && (
        <div style={{ ...rotulo, gap: 8, marginBottom: 20 }}>Imobilizado · máquina onde será aplicado
          <CampoImobilizado valor={imob} aoMudar={setImob} />
        </div>
      )}

      <div style={{ ...rotulo, gap: 8, position: 'relative', marginBottom: 14 }}>Itens da solicitação
        <CampoBusca ref={refBusca} placeholder="Procurar no cadastro da SSCrop: nome, código ou fabricante" value={busca}
          onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && achados[0]) { e.preventDefault(); adicionar(achados[0]); } }}
          acao={<button type="button" style={{ ...botaoPeq, height: 36, opacity: busca.trim() ? 1 : 0.55, textTransform: 'none', letterSpacing: 0 }} onClick={livre} disabled={!busca.trim()}
            title="Item que não está no cadastro da SSCrop: usa o texto digitado como descrição">+ Item livre</button>} />
        {busca.trim().length >= 2 && (
          <div style={{ position: 'absolute', zIndex: 20, left: 0, right: 0, top: 'calc(100% + 6px)', textTransform: 'none', letterSpacing: 0, fontWeight: 400, background: '#fff', border: `1px solid ${COR.borda}`, borderRadius: 12, boxShadow: '0 12px 30px rgba(0,0,0,0.12)', maxHeight: 320, overflowY: 'auto' }}>
            {buscando && !achados.length && <div style={{ padding: 12, ...s.aviso }}>Procurando…</div>}
            {!buscando && !achados.length && <div style={{ padding: 12, ...s.aviso }}>Nada no cadastro da SSCrop. Use “Item livre” ou sincronize os cadastros.</div>}
            {achados.map((it, k) => {
              const ja = itens.some((x) => String(x.item_id) === String(it.id));
              return (
                <button key={it.id} type="button" onClick={() => adicionar(it)}
                  style={{ display: 'flex', alignItems: 'center', width: '100%', textAlign: 'left', gap: 12, padding: '10px 14px', border: 'none', borderBottom: `1px solid ${COR.linha}`,
                    background: k === 0 ? '#f6fbf3' : '#fff', cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, color: COR.texto }}>
                  <Codigo>{it.id}</Codigo>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <b style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.nome}</b>
                    {it.fabricante && <span style={{ color: COR.suave, fontSize: 12.5 }}>{it.fabricante}</span>}
                  </span>
                  {ja && <Pilula texto="já incluído" cor={COR.verdeForte} fundo={COR.verdeClaro} />}
                  <Etiquetas it={it} />
                  {k === 0 && <span style={{ fontSize: 11, color: COR.suave, border: `1px solid ${COR.borda}`, borderRadius: 6, padding: '2px 6px', whiteSpace: 'nowrap' }}>Enter ↵</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div style={{ border: itens.length ? `1px solid ${COR.borda}` : 'none', borderRadius: 12, overflow: 'hidden' }}>
        {itens.length > 0 && (
          <div style={{ ...GRADE_ITEM, padding: '9px 14px', background: COR.fundo, borderBottom: `1px solid ${COR.borda}`, ...s.th, borderTop: 'none' }}>
            <span>#</span><span>Item</span><span style={{ textAlign: 'right' }}>Quantidade</span><span>Observação</span><span />
          </div>
        )}
        {itens.map((it, i) => <ItemEscolhido key={i} n={i + 1} it={it} aoMudar={(k, v) => mudarItem(i, k, v)} aoTirar={() => setItens((l) => l.filter((_, j) => j !== i))} />)}
        {!itens.length && (
          <div style={{ border: `1.5px dashed ${COR.borda}`, borderRadius: 12, padding: '26px 16px', textAlign: 'center', color: COR.suave, fontSize: 14 }}>
            Nenhum item ainda. Procure acima pelo nome, código ou fabricante e clique para incluir (ou Enter para o primeiro).
          </div>
        )}
      </div>
      <label style={{ ...rotulo, marginTop: 16 }}>Observação para o comprador
        <textarea style={{ ...entrada, height: 70, padding: 10, resize: 'vertical' }} value={cab.observacao} onChange={(e) => mudar('observacao', e.target.value)} />
      </label>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16, alignItems: 'center' }}>
        <span style={{ ...s.aviso, marginRight: 'auto' }}>{itens.length} {itens.length === 1 ? 'item' : 'itens'}{itens.length ? ` · ${fmtNum(itens.reduce((t, x) => t + (Number(String(x.quantidade).replace(/\./g, '').replace(',', '.')) || 0), 0), 2)} no total` : ''}</span>
        <button type="button" style={s.botaoSec} onClick={aoCancelar}>Cancelar</button>
        <button type="button" style={s.botaoSec} disabled={salvando} onClick={() => salvar(false)}>Salvar rascunho</button>
        <button type="button" style={s.botao} disabled={salvando} onClick={() => salvar(true)}>{salvando ? 'Enviando…' : 'Enviar para aprovação'}</button>
      </div>
    </Painel>
  );
}
