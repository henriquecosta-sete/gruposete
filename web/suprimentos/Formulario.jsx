import React, { useEffect, useRef, useState } from 'react';
import { COR, s, fmtNum } from '../comum';
import { Painel } from '../ui';
import { sup, postar, entrada, rotulo, botaoPeq, PRIORIDADE_COR, PRIORIDADE_NOME, TIPO_NOME, tdM, CampoBusca, CATEGORIA } from './base';

const TIPO_SISTEMA = { I: 'Insumo', F: 'Combustível', O: 'Outros' };
// padrões da solicitação nova (pelo nome no cadastro da SSCrop)
const FAZENDA_PADRAO = /^fazenda prata$/i;
export const PONTO_PADRAO = /^almoxarifado$/i;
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

const GRADE_ITEM = { display: 'grid', gridTemplateColumns: '28px 80px minmax(0, 1fr) 170px minmax(150px, 260px) 30px', gap: 12, alignItems: 'center' };
const detalhesItem = (it) => [TIPO_SISTEMA[it.tipo_sistema], it.categoria, it.fabricante].filter(Boolean).join(' · ');

/** Item escolhido (linha da tabela, fundo alternado): número, código, descrição, quantidade com a unidade, observação. */
function ItemEscolhido({ n, it, aoMudar, aoTirar }) {
  const [foco, setFoco] = useState(false);
  const semBorda = { border: 'none', outline: 'none', fontFamily: 'inherit', background: 'transparent', color: COR.texto };
  const det = detalhesItem(it);
  return (
    <div style={{ ...GRADE_ITEM, padding: '8px 14px', background: n % 2 ? '#fff' : '#fafbfa', borderTop: n > 1 ? `1px solid ${COR.linha}` : 'none', fontSize: 14 }}>
      <span style={{ color: COR.suave }}>{n}</span>
      <span style={{ color: COR.suave, fontVariantNumeric: 'tabular-nums' }}>{it.item_id ? it.codigo : 'livre'}</span>
      <div style={{ minWidth: 0 }}>
        {it.item_id
          ? <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={it.descricao}>{it.descricao}</div>
          : <input style={{ ...entrada, width: '100%', height: 36 }} value={it.descricao} placeholder="Descrição do item" onChange={(e) => aoMudar('descricao', e.target.value)} />}
        {det && <div style={{ fontSize: 12, color: COR.suave, marginTop: 2 }}>{det}</div>}
      </div>
      <div style={{ display: 'flex', alignItems: 'stretch', height: 38, border: `1px solid ${foco ? COR.verde : COR.borda}`, borderRadius: 10, overflow: 'hidden', background: '#fff' }}>
        <input data-qtd inputMode="decimal" value={it.quantidade} onFocus={() => setFoco(true)} onBlur={() => setFoco(false)}
          onChange={(e) => aoMudar('quantidade', e.target.value)} style={{ ...semBorda, flex: 1, minWidth: 0, textAlign: 'right', padding: '0 10px', fontSize: 14 }} />
        <input value={it.unidade || ''} placeholder="un." title="Unidade" onChange={(e) => aoMudar('unidade', e.target.value)}
          style={{ ...semBorda, width: 52, textAlign: 'center', fontSize: 13, color: COR.suave, borderLeft: `1px solid ${COR.linha}` }} />
      </div>
      <input style={{ ...entrada, width: '100%', height: 38 }} value={it.observacao || ''} onChange={(e) => aoMudar('observacao', e.target.value)} />
      <button type="button" aria-label="Tirar item" title="Tirar item" onClick={aoTirar}
        style={{ border: 'none', background: 'transparent', color: COR.suave, fontSize: 18, lineHeight: 1, cursor: 'pointer', padding: 0 }}>×</button>
    </div>
  );
}

/** Campo do imobilizado (máquina) da SSCrop: busca por código, descrição, marca ou chassi. */
export function CampoImobilizado({ valor, aoMudar }) {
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
        <div style={{ position: 'absolute', zIndex: 21, left: 0, right: 0, top: 50, background: '#fff', border: `1px solid ${COR.borda}`, borderRadius: 12, boxShadow: '0 12px 30px rgba(0,0,0,0.12)', maxHeight: 300, overflowY: 'auto', textTransform: 'none', letterSpacing: 0, fontWeight: 400 }}>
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
    horimetro: inicial?.solicitacao?.horimetro != null ? String(Number(inicial.solicitacao.horimetro)).replace('.', ',') : '',
  }));
  const servico = cab.tipo === 'servico';
  // peças e materiais × serviço: os itens são de cadastros diferentes, então trocar limpa os itens já incluídos
  const trocarNatureza = (serv) => {
    if (serv === servico) return;
    if (itens.length && !window.confirm('Trocar entre peças e serviço limpa os itens já incluídos. Continuar?')) return;
    setItens([]); setBusca(''); setAchados([]);
    setCab((c) => ({ ...c, tipo: serv ? 'servico' : 'aplicacao' }));
  };
  // serviços: poucos itens (categoria Serviços da SSCrop): a lista toda aparece para escolher
  const [servicos, setServicos] = useState([]);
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

  // "Atualizar produtos": traz da SSCrop o cadastro de produtos (o item cadastrado agora aparece na busca)
  const [atualizando, setAtualizando] = useState(null);
  const [versaoItens, setVersaoItens] = useState(0);
  const atualizarProdutos = async () => {
    setAtualizando({ msg: 'Atualizando o cadastro de produtos da SSCrop (cerca de 1 minuto)…', ocupado: true });
    try {
      const r = await postar('/itens/atualizar');
      setAtualizando({ msg: r.recente ? 'O cadastro foi atualizado há pouco: já está em dia.' : `Cadastro de produtos atualizado (${r.produtos} itens). Procure de novo.` });
      setVersaoItens((v) => v + 1);
    } catch (e) { setAtualizando({ msg: e.message, erro: true }); }
  };

  useEffect(() => {
    if (!servico) return;
    sup('/itens?servico=1').then((r) => setServicos(r.itens)).catch(() => setServicos([]));
  }, [servico, versaoItens]);
  useEffect(() => {
    const t = busca.trim();
    if (servico || t.length < 2) { setAchados([]); return undefined; }
    setBuscando(true);
    const h = setTimeout(() => sup(`/itens?q=${encodeURIComponent(t)}`).then((r) => setAchados(r.itens)).catch(() => setAchados([])).finally(() => setBuscando(false)), 250);
    return () => clearTimeout(h);
  }, [busca, versaoItens, servico]);

  const mudar = (k, v) => setCab((c) => ({ ...c, [k]: v }));
  const adicionar = (it) => {
    setItens((l) => [...l, { item_id: it.id, codigo: String(it.id), descricao: it.nome, unidade: it.unidade || '', quantidade: servico ? '1' : '', observacao: '',
      // só para exibir (o servidor não grava)
      tipo_sistema: it.tipo_sistema, categoria: it.categoria, fabricante: it.fabricante }]);
    setBusca(''); setAchados([]);
    setTimeout(() => { const q = document.querySelectorAll('[data-qtd]'); if (q.length) q[q.length - 1].focus(); }, 30);
  };
  const livre = () => { setItens((l) => [...l, { item_id: null, codigo: '', descricao: busca.trim(), unidade: '', quantidade: '', observacao: '' }]); setBusca(''); setAchados([]);
    setTimeout(() => { const q = document.querySelectorAll('[data-qtd]'); if (q.length) q[q.length - 1].focus(); }, 30); };
  const mudarItem = (i, k, v) => setItens((l) => l.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  // horas obrigatórias só para a máquina que controla horímetro na SSCrop (implemento, plataforma, arado… não têm)
  const horasObrig = !!imob && Number(imob.controla_horimetro) === 1;
  const ultimoHor = imob && Number(imob.ultimo_horimetro) > 0 ? Number(imob.ultimo_horimetro) : null;

  const emAprovacao = inicial?.solicitacao?.status === 'em_aprovacao';

  const salvar = async (enviar) => {
    setErro('');
    if (!itens.length) { setErro('Inclua pelo menos um item.'); return; }
    setSalvando(true);
    try {
      if (servico && !imob) { setErro('Serviço: escolha a máquina onde o serviço será feito.'); setSalvando(false); return; }
      if (servico && horasObrig && !String(cab.horimetro).trim()) { setErro('Serviço: esta máquina controla horímetro, informe as horas da máquina.'); setSalvando(false); return; }
      const r = await postar('/solicitacoes', { ...cab, imobilizado_id: imob ? imob.id : null, id: inicial?.solicitacao?.id, enviar, itens });
      aoSalvar(r.id);
    } catch (e) { setErro(e.message); } finally { setSalvando(false); }
  };

  const escolha = (ativo, cores) => ({ boxSizing: 'border-box', height: 40, padding: '0 14px', whiteSpace: 'nowrap', borderRadius: 10, cursor: 'pointer', fontSize: 14, fontWeight: 700, fontFamily: 'inherit',
    border: `1.5px solid ${ativo ? (cores?.texto || COR.verdeForte) : COR.borda}`, background: ativo ? (cores?.fundo || COR.verdeClaro) : '#fff', color: ativo ? (cores?.texto || COR.verdeForte) : COR.suave });

  return (
    <Painel titulo={inicial ? `Editar ${inicial.solicitacao.codigo}` : servico ? 'Nova solicitação de serviço' : 'Nova solicitação de compra'}
      subtitulo={servico ? 'Serviço na máquina: os itens são os da categoria Serviços da SSCrop. Não tem cotação: aprovada, o serviço é feito e o comprador lança o pedido, que vai para a aprovação.'
        : 'Os itens vêm do cadastro da SSCrop (insumos, combustíveis e outros). Item fora do cadastro: digite a descrição e use “Item livre”.'} semRolagem>
      {erro && <div style={s.erro}>{erro}</div>}
      <div style={{ ...rotulo, marginBottom: 16 }}>O que vai solicitar
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={{ ...escolha(!servico), height: 44, fontSize: 15 }} onClick={() => trocarNatureza(false)}>{CATEGORIA.pecas.icone} {CATEGORIA.pecas.nome}</button>
          <button type="button" style={{ ...escolha(servico, { texto: '#2853a8', fundo: '#e6efff' }), height: 44, fontSize: 15 }} onClick={() => trocarNatureza(true)}>{CATEGORIA.servico.icone} {CATEGORIA.servico.nome}</button>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 16, marginBottom: 18, alignItems: 'end' }}>
        {!servico && (
          <div style={rotulo}>Destino
            <div style={{ display: 'flex', gap: 8 }}>
              {Object.entries(TIPO_NOME).filter(([k]) => k !== 'servico').map(([k, v]) => <button key={k} type="button" style={escolha(cab.tipo === k)} onClick={() => mudar('tipo', k)}>{v}</button>)}
            </div>
          </div>
        )}
        <div style={rotulo}>Prioridade
          <div style={{ display: 'flex', gap: 6 }}>
            {['normal', 'urgente', ...(['baixa', 'alta'].includes(cab.prioridade) ? [cab.prioridade] : [])].map((k) => [k, PRIORIDADE_NOME[k]]).map(([k, v]) => <button key={k} type="button" style={{ ...escolha(cab.prioridade === k, PRIORIDADE_COR[k]), padding: '0 4px', fontSize: 13, flex: '1 1 0', minWidth: 0 }} onClick={() => mudar('prioridade', k)}>{v}</button>)}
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

      <div style={{ display: 'grid', gridTemplateColumns: servico ? 'minmax(0, 1fr) 220px' : '1fr', gap: 16, marginBottom: 20, alignItems: 'start' }}>
        <div style={{ ...rotulo, gap: 8 }}>{servico ? 'Máquina onde será feito o serviço (obrigatório)' : cab.tipo === 'aplicacao' ? 'Imobilizado · máquina onde será aplicado'
          : <span>Máquina de uso <span style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, color: COR.suave }}>(opcional: os dados da máquina seguem na cotação, no mapa e no pedido)</span></span>}
          <CampoImobilizado valor={imob} aoMudar={setImob} />
        </div>
        {servico && (
          <label style={{ ...rotulo, gap: 8 }}>{!imob ? 'Horas da máquina' : horasObrig ? 'Horas da máquina (obrigatório)' : 'Horas da máquina (opcional)'}
            <input style={entrada} inputMode="decimal" placeholder={imob && !horasObrig ? 'não controla horímetro' : 'horímetro, ex.: 4.520'} value={cab.horimetro} onChange={(e) => mudar('horimetro', e.target.value)} />
            {ultimoHor != null && <span style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, color: COR.suave }}>último na SSCrop: {ultimoHor.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} h</span>}
          </label>
        )}
      </div>

      {servico && (
        <div style={{ ...rotulo, gap: 8, marginBottom: 14 }}>Serviços (categoria Serviços da SSCrop)
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', textTransform: 'none', letterSpacing: 0 }}>
            {servicos.map((it) => {
              const ja = itens.some((x) => String(x.item_id) === String(it.id));
              return <button key={it.id} type="button" disabled={ja} onClick={() => adicionar(it)} style={{ ...botaoPeq, opacity: ja ? 0.5 : 1 }}>{ja ? '✓ ' : '+ '}{it.nome}</button>;
            })}
            {!servicos.length && <span style={s.aviso}>Nenhum serviço na categoria Serviços da SSCrop. Cadastrou agora? Use “Atualizar produtos”.</span>}
          </div>
        </div>
      )}
      {!servico && <div style={{ ...rotulo, gap: 8, position: 'relative', marginBottom: 14 }}>Itens da solicitação
        <CampoBusca ref={refBusca} placeholder="Procurar no cadastro da SSCrop: nome, código ou fabricante" value={busca}
          onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && achados[0]) { e.preventDefault(); adicionar(achados[0]); } }}
          acao={<button type="button" style={{ ...botaoPeq, height: 34, opacity: busca.trim() ? 1 : 0.5, textTransform: 'none', letterSpacing: 0 }} onClick={livre} disabled={!busca.trim()}
            title="Item que não está no cadastro da SSCrop: usa o texto digitado como descrição">+ Item livre</button>} />
        {busca.trim().length >= 2 && (
          <div style={{ position: 'absolute', zIndex: 20, left: 0, right: 0, top: 'calc(100% + 6px)', textTransform: 'none', letterSpacing: 0, fontWeight: 400, background: '#fff', border: `1px solid ${COR.borda}`, borderRadius: 12, boxShadow: '0 12px 30px rgba(0,0,0,0.12)', maxHeight: 320, overflowY: 'auto' }}>
            {buscando && !achados.length && <div style={{ padding: 12, ...s.aviso }}>Procurando…</div>}
            {!buscando && !achados.length && (
              <div style={{ padding: 12, ...s.aviso, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span>Nada no cadastro da SSCrop. Cadastrou agora? Atualize os produtos; senão, use “Item livre”.</span>
                <button type="button" style={{ ...botaoPeq, textTransform: 'none', letterSpacing: 0 }} disabled={atualizando?.ocupado} onClick={atualizarProdutos}>↻ Atualizar produtos</button>
              </div>
            )}
            {achados.map((it, k) => {
              const ja = itens.some((x) => String(x.item_id) === String(it.id));
              return (
                <button key={it.id} type="button" onClick={() => adicionar(it)}
                  style={{ display: 'flex', alignItems: 'center', width: '100%', textAlign: 'left', gap: 12, padding: '9px 14px', border: 'none', borderBottom: `1px solid ${COR.linha}`,
                    background: k === 0 ? '#fafbfa' : '#fff', cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, color: COR.texto }}>
                  <span style={{ color: COR.suave, minWidth: 64, fontVariantNumeric: 'tabular-nums' }}>{it.id}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>{it.nome}{it.fabricante ? <span style={{ color: COR.suave }}> · {it.fabricante}</span> : null}</span>
                  <span style={{ color: COR.suave, fontSize: 12, whiteSpace: 'nowrap' }}>{ja ? 'já incluído · ' : ''}{[TIPO_SISTEMA[it.tipo_sistema], it.categoria, it.unidade].filter(Boolean).join(' · ')}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>}

      {/* o botão "Atualizar produtos" fica no alto da tela Suprimentos; aqui só aparece na busca sem resultado */}
      {atualizando && <div style={{ textAlign: 'right', margin: '-6px 0 12px', fontSize: 13, color: atualizando.erro ? '#b3261e' : COR.suave }}>{atualizando.msg}</div>}

      <div style={{ border: itens.length ? `1px solid ${COR.linha}` : 'none', borderRadius: 10, overflow: 'hidden' }}>
        {itens.length > 0 && (
          <div style={{ ...GRADE_ITEM, ...s.th, padding: '8px 14px', background: '#fff', borderBottom: `1px solid ${COR.borda}`, borderTop: 'none' }}>
            <span>#</span><span>Código</span><span>Descrição</span><span style={{ textAlign: 'right' }}>Quantidade</span><span>Observação</span><span />
          </div>
        )}
        {itens.map((it, i) => <ItemEscolhido key={i} n={i + 1} it={it} aoMudar={(k, v) => mudarItem(i, k, v)} aoTirar={() => setItens((l) => l.filter((_, j) => j !== i))} />)}
        {!itens.length && (
          <div style={{ ...s.aviso, textAlign: 'center', padding: '20px 0', borderTop: `1px solid ${COR.linha}`, borderBottom: `1px solid ${COR.linha}` }}>{servico ? 'Escolha os serviços acima.' : 'Procure os itens acima para incluir.'}</div>
        )}
      </div>
      {servico ? (
        // serviço: o que precisa ser feito é o que o comprador mais precisa saber; campo em destaque logo abaixo dos itens
        <label style={{ ...rotulo, marginTop: 16, gap: 8, padding: '12px 14px', background: '#f7f2fd', border: '1px solid #d9c8ef', borderLeft: '5px solid #6b3fa0', borderRadius: 10, color: '#6b3fa0' }}>
          🛠 O que precisa ser feito · observação para o comprador
          <textarea style={{ ...entrada, height: 110, padding: 10, resize: 'vertical', fontSize: 15, background: '#fff' }} value={cab.observacao} onChange={(e) => mudar('observacao', e.target.value)}
            placeholder="Descreva o defeito e o serviço: ex.: máquina com falha no sistema elétrico, não dá partida; verificar alternador e chicote." />
        </label>
      ) : (
        <label style={{ ...rotulo, marginTop: 16 }}>Observação para o comprador
          <textarea style={{ ...entrada, height: 70, padding: 10, resize: 'vertical' }} value={cab.observacao} onChange={(e) => mudar('observacao', e.target.value)} />
        </label>
      )}
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16, alignItems: 'center' }}>
        <span style={{ ...s.aviso, marginRight: 'auto' }}>{itens.length} {itens.length === 1 ? 'item' : 'itens'}{itens.length ? ` · ${fmtNum(itens.reduce((t, x) => t + (Number(String(x.quantidade).replace(/\./g, '').replace(',', '.')) || 0), 0), 2)} no total` : ''}</span>
        <button type="button" style={s.botaoSec} onClick={aoCancelar}>Cancelar</button>
        {/* editando durante a aprovação: "Salvar rascunho" tira da aprovação; reenviar manda a versão nova ao aprovador */}
        <button type="button" style={s.botaoSec} disabled={salvando} onClick={() => salvar(false)}
          title={emAprovacao ? 'Tira da aprovação e guarda como rascunho' : undefined}>{emAprovacao ? 'Salvar como rascunho' : 'Salvar rascunho'}</button>
        <button type="button" style={s.botao} disabled={salvando} onClick={() => salvar(true)}>{salvando ? 'Enviando…' : emAprovacao ? 'Salvar e reenviar para aprovação' : 'Enviar para aprovação'}</button>
      </div>
    </Painel>
  );
}
