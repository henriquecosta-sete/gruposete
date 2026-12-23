import React, { useEffect, useMemo, useRef, useState } from 'react';
import { API, pedir, fmtData, fmtNum, fmtMoeda, s, estiloAba, COR } from '../comum';
import { Kpi, Painel, TopoTela, BarraAndamento, useSincronizacao, naUrl, Filtravel, FaixaFiltro, SeletorMultiplo } from '../ui';

/**
 * Compras: extrato por produto das notas fiscais de compra recebidas na SSCrop (NF-e de produtos, com os itens do XML
 * de cada nota, e NFS-e de serviços). Por produto: quantidade, valor unitário (médio, menor e maior) e valor total;
 * clicando no produto, cada compra dele. Clicar num fornecedor filtra a tela por ele.
 * Cada item é classificado na estrutura da planilha (tipo > grupo > produto), nesta ordem: de/para feito na tela, a despesa
 * lançada na SSCrop a partir da nota (encaixada no grupo da planilha), o histórico de agrupamentos da mesma descrição, o
 * receituário agronômico (Agrofit) para os químicos, conferido com a planilha, o NCM e a planilha pela descrição. O resumo
 * por tipo/grupo/produto filtra a tela no clique. O extrato tem a visão sintética (por produto) e a analítica (nota a nota).
 */

const TIPOS = [['', 'Todas'], ['nfe', 'Produtos (NF-e)'], ['nfse', 'Serviços (NFS-e)']];
const PASSO = 100;
const PASSO_NOTAS = 50;
const SEM_CLASS = 'SEM CLASSIFICACAO';

const FONTE = { manual: 'de/para (à mão)', sscrop: 'SSCrop (despesa lançada)', historico: 'histórico (agrupado antes)',
  'receituario+planilha': 'receituário, confere com a planilha', receituario: 'receituário agronômico',
  'ncm+descricao': 'NCM e descrição', ncm: 'pelo NCM', descricao: 'sugestão pela descrição', 'palavra-chave': 'palavra-chave' };
const SEM_SUB = 'Outros serviços';
const OUTROS = 'Outros (SSCrop)';
const semClasse = (c) => !c || c.grupo === SEM_CLASS || c.grupo === SEM_SUB || c.tipo === OUTROS;
const fmtNcm = (n) => { const d = String(n || '').replace(/\D/g, ''); return d.length === 8 ? `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}` : d; };
/** Receituário em uma linha: marca (classe) — ingrediente ativo. */
const textoRec = (r) => (r.como === 'marca' ? `${r.marca} (${r.classe})` : `ingrediente ${r.ingrediente}`);
const pct = (v) => `${Math.round((Number(v) || 0) * 100)}%`;

/** Texto da classificação para o tooltip: o que o NCM diz e o que a descrição sugere. */
function detalheClass(c) {
  if (!c) return '';
  const l = [`${c.tipo} > ${c.grupo}${c.fonte ? ` · ${FONTE[c.fonte]}` : ''}${c.manual?.por ? ` por ${c.manual.por}` : ''}`];
  if (c.sscrop) l.push(`SSCrop: ${c.sscrop.categoria} > ${c.sscrop.subcategoria}${c.sscrop.planilha ? ` → ${c.sscrop.planilha.categoria} > ${c.sscrop.planilha.subcategoria}` : ' (sem lugar na planilha)'}${c.sscrop.observacao ? ` — "${c.sscrop.observacao}"` : ''}`);
  if (c.historico) l.push(`Histórico: ${c.historico.categoria} > ${c.historico.subcategoria} (em ${c.historico.notas} ${c.historico.notas === 1 ? 'nota' : 'notas'})`);
  if (c.receituario) l.push(`Receituário: ${textoRec(c.receituario)} → ${c.receituario.categoria} > ${c.receituario.subcategoria}; planilha ${c.receituario.validacao === 'confere' ? 'confere' : c.receituario.validacao === 'diverge' ? `diverge (${c.receituario.planilha?.subcategoria})` : 'sem indicação'}`);
  if (c.ncm_oficial) l.push(`NCM ${c.ncm_oficial.codigo}: ${c.ncm_oficial.item || c.ncm_oficial.posicao}`);
  if (c.ncm) l.push(`Pelo NCM: ${c.ncm.tipo} > ${c.ncm.grupo} (${c.ncm.base === 'planilha' ? `planilha, ${c.ncm.itens} itens` : c.ncm.base === 'tabela' ? 'tabela NCM' : 'tabela NCM + planilha'})`);
  else l.push('NCM: sem NCM no item ou NCM fora do cadastro');
  if (c.descricao) l.push(`Descrição: ${c.descricao.tipo} > ${c.descricao.grupo} — parecida com "${c.descricao.parecido.nome}" (${c.descricao.parecido.codigo}), semelhança ${pct(c.descricao.semelhanca)}`);
  return l.join('\n');
}

/** Grupo + tipo e por onde foi classificado (cor: verde NCM e descrição; âmbar só sugestão; cinza sem). */
function Classe({ c, aoClicar, ativo, aoClassificar }) {
  if (!c) return <span style={s.aviso}>–</span>;
  const sem = c.grupo === SEM_CLASS;
  const cor = sem ? COR.suave : ['manual', 'sscrop', 'historico', 'ncm+descricao', 'receituario+planilha'].includes(c.fonte) ? COR.verdeForte : c.fonte === 'ncm' ? COR.texto : '#b7791f';
  return (
    <div title={detalheClass(c)}>
      <Filtravel ativo={ativo} aoClicar={aoClicar} titulo={`${detalheClass(c)}\n\nClique para filtrar por este grupo`}
        estilo={{ fontWeight: 600, fontSize: 13, color: sem ? COR.suave : COR.texto }}>{sem ? 'Sem classificação' : c.grupo}</Filtravel>
      <div style={{ fontSize: 11, color: cor, marginTop: 2, whiteSpace: 'nowrap' }}>
        {sem ? (c.ncm || c.descricao ? 'NCM e descrição sem indicação segura' : 'sem NCM nem descrição parecida') : `${c.tipo} · ${FONTE[c.fonte] || 'sem grupo'}`}
        {aoClassificar && !semClasse(c) && (
          <button type="button" style={linkPeq} onClick={aoClassificar} title="Escolher outro grupo para este item">alterar</button>
        )}
      </div>
      {aoClassificar && semClasse(c) && (
        <button type="button" style={botaoClassificar} onClick={aoClassificar} title="Escolher o tipo e o grupo deste item">+ Classificar</button>
      )}
    </div>
  );
}

const linkPeq = { all: 'unset', cursor: 'pointer', marginLeft: 6, color: COR.verdeForte, textDecoration: 'underline', fontSize: 11 };
const botaoClassificar = {
  marginTop: 6, padding: '3px 10px', fontSize: 12, fontWeight: 600, borderRadius: 999, cursor: 'pointer',
  border: `1px solid ${COR.verdeForte}`, background: COR.verdeClaro, color: COR.verdeForte,
};

/** Quantidade: inteira sem casas; fracionada com até 3. */
const fmtQtd = (v) => (v == null ? '–' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: Number.isInteger(Number(v)) ? 0 : 3 }));
/** Valor unitário: 2 casas; abaixo de R$ 1, 4 casas. */
const fmtUnit = (v) => (v == null ? '–' : fmtMoeda(v, 'R$', { casas: Math.abs(v) < 1 && v !== 0 ? 4 : 2 }));

/** Soma a quantidade dos produtos por unidade, da maior para a menor: [{ unidade, quantidade }]. */
function quantidadePorUnidade(produtos) {
  const m = new Map();
  for (const p of produtos || []) {
    const un = String(p.unidade || '').trim().toUpperCase();
    m.set(un, (m.get(un) || 0) + (Number(p.quantidade) || 0));
  }
  return [...m.entries()].map(([unidade, quantidade]) => ({ unidade, quantidade })).sort((a, b) => b.quantidade - a.quantidade);
}

export default function Compras() {
  const sync = useSincronizacao();
  const [filtros, setFiltros] = useState(null);
  const [sel, setSel] = useState(() => {
    const u = naUrl();
    return {
      tipo: u.get('tipo') || '', de: u.get('de') || '', ate: u.get('ate') || '', destinatario: u.get('destinatario') || '',
      fornecedores: (u.get('fornecedores') || '').split(',').filter(Boolean), busca: u.get('busca') || '', numero: u.get('numero') || '', arquivadas: u.get('arquivadas') === '1',
      categoria: u.get('categoria') || '', grupo: u.get('grupo') || '',
      operacoes: u.get('operacoes') === 'todas' ? 'todas' : 'financeiro',
    };
  });
  const [busca, setBusca] = useState(sel.busca);
  const [numero, setNumero] = useState(sel.numero);
  const qsAnterior = useRef('');
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [aberto, setAberto] = useState(null); // produto com as compras abertas
  const [compras, setCompras] = useState({}); // chave do produto → compras (ou 'carregando')
  const [verProdutos, setVerProdutos] = useState(PASSO);
  const [verNotas, setVerNotas] = useState(50);
  const [modo, setModo] = useState(() => (naUrl().get('extrato') === 'analitico' ? 'analitico' : 'sintetico'));
  const [analitico, setAnalitico] = useState(null); // { total, notas, carregando, erro }
  const [classificando, setClassificando] = useState(null); // { descricao, classificacao } na janela de classificar
  const buscaDoProduto = useRef(''); // a busca que veio do clique num produto do resumo: limpar o filtro também a limpa
  const [recarga, setRecarga] = useState(0); // muda depois de classificar: recarrega os dados
  const classificar = (descricao, classificacao) => setClassificando({ descricao, classificacao });

  useEffect(() => {
    pedir('/compras/filtros')
      .then((f) => {
        setFiltros(f);
        setSel((a) => ({ ...a, de: a.de || f.padrao.de, ate: a.ate || f.padrao.ate }));
      })
      .catch((e) => setErro(e.message));
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setSel((a) => (a.busca === busca ? a : { ...a, busca })), 300);
    return () => clearTimeout(t);
  }, [busca]);
  useEffect(() => {
    const t = setTimeout(() => setSel((a) => (a.numero === numero.trim() ? a : { ...a, numero: numero.trim() })), 300);
    return () => clearTimeout(t);
  }, [numero]);

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (sel.de) p.set('de', sel.de);
    if (sel.ate) p.set('ate', sel.ate);
    if (sel.tipo) p.set('tipo', sel.tipo);
    if (sel.destinatario) p.set('destinatario', sel.destinatario);
    if (sel.fornecedores.length) p.set('fornecedores', sel.fornecedores.join(','));
    if (sel.busca.trim()) p.set('busca', sel.busca.trim());
    if (sel.numero) p.set('numero', sel.numero);
    if (sel.arquivadas) p.set('arquivadas', '1');
    if (sel.categoria) p.set('categoria', sel.categoria);
    if (sel.grupo) p.set('grupo', sel.grupo);
    if (sel.operacoes === 'todas') p.set('operacoes', 'todas');
    return p.toString();
  }, [sel]);

  useEffect(() => {
    if (!filtros) return undefined;
    let valida = true;
    const recarregando = recarga > 0 && dados && dados.filtros && qsAnterior.current === qs;
    qsAnterior.current = qs;
    setCarregando(true);
    setErro('');
    pedir(`/compras?${qs}`)
      .then((d) => {
        if (!valida) return;
        setDados(d);
        if (!recarregando) {
          setAberto(null);
          setCompras({});
          setVerProdutos(PASSO);
          setVerNotas(50);
        }
      })
      .catch((e) => { if (valida) setErro(e.message); })
      .finally(() => { if (valida) setCarregando(false); });
    return () => { valida = false; };
  }, [qs, filtros, recarga]); // eslint-disable-line react-hooks/exhaustive-deps

  // Extrato analítico: nota a nota, de 50 em 50 (recarrega quando os filtros mudam).
  const carregarAnalitico = (inicio) => {
    setAnalitico((a) => ({ ...(inicio ? a : { total: 0, notas: [] }), carregando: true, erro: '' }));
    return pedir(`/compras/analitico?${qs}&inicio=${inicio}&limite=${PASSO_NOTAS}`)
      .then((r) => setAnalitico((a) => ({ total: r.total, notas: inicio ? [...(a?.notas || []), ...r.notas] : r.notas, carregando: false })))
      .catch((e) => setAnalitico((a) => ({ ...(a || { notas: [] }), carregando: false, erro: e.message })));
  };
  useEffect(() => {
    setAnalitico(null);
    if (modo === 'analitico' && filtros) carregarAnalitico(0);
  }, [qs, filtros, modo, recarga]); // eslint-disable-line react-hooks/exhaustive-deps

  const chaveProduto = (p) => `${p.produto}|${p.unidade}`;
  const abrir = (p) => {
    const k = chaveProduto(p);
    if (aberto === k) { setAberto(null); return; }
    setAberto(k);
    if (compras[k]) return;
    setCompras((c) => ({ ...c, [k]: 'carregando' }));
    const q = new URLSearchParams(qs);
    q.set('produto', p.produto);
    if (p.unidade) q.set('unidade', p.unidade);
    pedir(`/compras/produto?${q.toString()}`)
      .then((r) => setCompras((c) => ({ ...c, [k]: r.compras })))
      .catch((e) => setCompras((c) => ({ ...c, [k]: { erro: e.message } })));
  };
  // Fornecedores agrupados (mesmo CNPJ/CPF ou mesmo nome): clicar num nome marca ou desmarca o grupo dele.
  const grupoDoFornecedor = useMemo(() => {
    const m = new Map();
    for (const g of filtros?.fornecedores || []) for (const n of g.nomes) m.set(n, g.id);
    return m;
  }, [filtros]);
  const opcoesFornecedor = useMemo(() => (filtros?.fornecedores || []).map((g) => ({
    id: g.id, nome: g.nome, termos: `${g.nomes.join(' ')} ${g.docs.join(' ')} ${g.docs.map((d) => d.replace(/\D/g, '')).join(' ')}`,
    detalhe: [g.docs.slice(0, 2).join(', ') + (g.docs.length > 2 ? ` +${g.docs.length - 2}` : ''),
      g.nomes.length > 1 ? `${g.nomes.length} nomes agrupados` : '', `${g.notas} ${g.notas === 1 ? 'nota' : 'notas'}`].filter(Boolean).join(' · '),
  })), [filtros]);
  const fornAtivo = (nome) => sel.fornecedores.includes(grupoDoFornecedor.get(String(nome || '').trim()));
  const alternarFornecedor = (nome) => {
    const id = grupoDoFornecedor.get(String(nome || '').trim());
    if (id) setSel((a) => ({ ...a, fornecedores: a.fornecedores.includes(id) ? a.fornecedores.filter((x) => x !== id) : [...a.fornecedores, id] }));
  };
  const nomesFornSel = opcoesFornecedor.filter((o) => sel.fornecedores.includes(o.id)).map((o) => o.nome);
  const alternarTipo = (tipo) => setSel((a) => (a.categoria === tipo && !a.grupo ? { ...a, categoria: '' } : { ...a, categoria: tipo, grupo: '' }));
  const alternarGrupo = (tipo, grupo) => setSel((a) => (a.grupo === grupo ? { ...a, grupo: '' } : { ...a, categoria: tipo, grupo }));
  const gruposDoTipo = [...new Set((filtros?.classificacao || []).filter((t) => !sel.categoria || t.tipo === sel.categoria).flatMap((t) => t.grupos))];
  const nomeGrupo = (g) => (g === SEM_CLASS ? 'Sem classificação' : g);

  const t = dados?.totais;
  const xml = dados?.xml;
  const totalXml = xml ? xml.ok + xml.pendentes + xml.indisponiveis + xml.vazios : 0;

  return (
    <div style={s.pagina}>
      <TopoTela titulo="Notas de compra" descricao={`Extrato por produto das notas fiscais recebidas na SSCrop${sel.operacoes === 'financeiro' ? ' · só o que movimenta o financeiro' : ''}`} sync={sync} />
      {erro && <div style={s.erro}>{erro}</div>}

      <Painel titulo="Filtros" semRolagem
        subtitulo="Período da emissão, tipo de nota, destinatário, fornecedor e a classificação (tipo e grupo da planilha). A busca procura no produto, no código, no fornecedor, no nº da nota e na observação da despesa lançada.">
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 18, flexWrap: 'wrap' }}>
          <span style={{ ...s.campo, marginRight: 6 }}>Notas</span>
          {TIPOS.map(([id, nome]) => (
            <button key={id} type="button" style={estiloAba(sel.tipo === id)} onClick={() => setSel({ ...sel, tipo: id })}>{nome}</button>
          ))}
          <span style={{ ...s.campo, margin: '0 6px 0 16px' }}>Operações</span>
          <button type="button" style={estiloAba(sel.operacoes === 'financeiro')} onClick={() => setSel({ ...sel, operacoes: 'financeiro' })}
            title="Compras, devoluções, serviços, combustíveis, simples faturamento: o que impacta o caixa (pelo CFOP)">Movimentam o financeiro</button>
          <button type="button" style={estiloAba(sel.operacoes === 'todas')} onClick={() => setSel({ ...sel, operacoes: 'todas' })}
            title="Inclui remessas e retornos (armazém, comodato, demonstração, conserto, industrialização), transferências e bonificações">Todas</button>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginLeft: 16, fontSize: 14, cursor: 'pointer', accentColor: COR.verde }}>
            <input type="checkbox" checked={sel.arquivadas} onChange={(e) => setSel({ ...sel, arquivadas: e.target.checked })} />
            Incluir notas arquivadas
          </label>
        </div>
        <div style={s.filtros}>
          <label style={s.campo}>
            De
            <input type="date" style={s.select} value={sel.de} min={filtros?.desde} max={sel.ate || undefined}
              onChange={(e) => setSel({ ...sel, de: e.target.value })} />
          </label>
          <label style={s.campo}>
            Até
            <input type="date" style={s.select} value={sel.ate} min={sel.de || filtros?.desde}
              onChange={(e) => setSel({ ...sel, ate: e.target.value })} />
          </label>
          <label style={s.campo}>
            Destinatário
            <select style={s.lista} value={sel.destinatario} onChange={(e) => setSel({ ...sel, destinatario: e.target.value })}>
              <option value="">Todos</option>
              {(filtros?.destinatarios || []).map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </label>
          <SeletorMultiplo rotulo="Fornecedor" plural="fornecedores" todos="Todos" pesquisavel placeholder="Nome, CNPJ ou CPF"
            opcoes={opcoesFornecedor} marcadas={sel.fornecedores} aoMudar={(fornecedores) => setSel((a) => ({ ...a, fornecedores }))} />
          <label style={s.campo}>
            Tipo
            <select style={s.lista} value={sel.categoria} onChange={(e) => setSel({ ...sel, categoria: e.target.value, grupo: '' })}>
              <option value="">Todos</option>
              <OpcoesCategorias arvore={filtros?.classificacao || []} />
            </select>
          </label>
          <label style={s.campo}>
            Grupo
            <select style={s.lista} value={sel.grupo} onChange={(e) => setSel({ ...sel, grupo: e.target.value })}>
              <option value="">Todos</option>
              {gruposDoTipo.map((g) => <option key={g} value={g}>{nomeGrupo(g)}</option>)}
            </select>
          </label>
          <label style={s.campo}>
            Nº da nota
            <input style={{ ...s.select, width: 140 }} value={numero} inputMode="numeric" placeholder="Ex.: 12345"
              onChange={(e) => setNumero(e.target.value)} title="Número da nota fiscal (NF-e ou NFS-e); zeros à esquerda não importam" />
          </label>
          <label style={s.campo}>
            Busca
            <input style={s.select} value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Produto, código, fornecedor"
              title="Produto, código do produto, fornecedor ou nº da nota" />
          </label>
          {carregando && <span style={{ ...s.aviso, lineHeight: '44px' }}>Carregando…</span>}
        </div>
        {xml && xml.pendentes > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 18, paddingTop: 14, borderTop: `1px solid ${COR.linha}`, flexWrap: 'wrap' }}>
            <span style={{ ...s.campo, margin: 0 }}>XML das notas</span>
            <div style={{ width: 180 }}><BarraAndamento pct={totalXml ? (xml.ok / totalXml) * 100 : 0} /></div>
            <span style={{ fontSize: 13 }}>
              <strong>{fmtNum(xml.ok, 0)}</strong> de {fmtNum(totalXml, 0)} NF-e desde {fmtData(xml.desde)} com o XML lido
              {xml.baixando ? ' · baixando em segundo plano' : ' · continua na próxima sincronização'}.
              <span style={s.aviso}> Enquanto o XML de uma nota não chega, os itens vêm da lista da SSCrop.</span>
            </span>
          </div>
        )}
      </Painel>

      {t && (
        <div style={s.cartoes}>
          <Kpi rotulo="Notas" icone="contrato" valor={fmtNum(t.notas, 0)} nota={`${fmtNum(t.notas_nfe, 0)} NF-e · ${fmtNum(t.notas_nfse, 0)} NFS-e`} />
          <Kpi rotulo="Valor das compras" icone="dinheiro"
            valor={<span style={{ fontSize: 24, whiteSpace: 'nowrap' }}>{fmtMoeda(t.valor_total, 'R$', { casas: 0 })}</span>}
            nota={`${fmtData(dados.filtros.de)} a ${fmtData(dados.filtros.ate)}`} />
          <Kpi rotulo="Produtos e serviços" icone="balanca" valor={fmtNum(t.produtos, 0)} nota="itens diferentes comprados" />
          <Kpi rotulo="Fornecedores" icone="caminhao" valor={fmtNum(t.fornecedores, 0)}
            nota={nomesFornSel.length ? `filtrando: ${nomesFornSel.length <= 2 ? nomesFornSel.join(' + ') : `${nomesFornSel.length} fornecedores`}` : 'clique num fornecedor para filtrar'} />
        </div>
      )}

      <FaixaFiltro texto={sel.grupo ? nomeGrupo(sel.grupo) : sel.categoria ? nomeGrupo(sel.categoria) : ''}
        nota={sel.grupo ? `grupo de ${nomeGrupo(sel.categoria)}` : sel.categoria ? 'tipo' : ''}
        aoLimpar={() => {
          setSel((a) => ({ ...a, categoria: '', grupo: '', busca: a.busca === buscaDoProduto.current ? '' : a.busca }));
          if (buscaDoProduto.current && busca === buscaDoProduto.current) setBusca('');
          buscaDoProduto.current = '';
        }} />

      {dados && dados.classificacao?.length > 0 && (
        <ResumoClasses lista={dados.classificacao} total={dados.classificacao.reduce((x, c) => x + c.valor_total, 0)} sel={sel} aoTipo={alternarTipo} aoGrupo={alternarGrupo}
          aoProduto={(tipo, grupo, produto) => { buscaDoProduto.current = produto; setSel((x) => ({ ...x, categoria: tipo, grupo })); setBusca(produto); }}
          catalogo={filtros?.catalogo} receituario={filtros?.receituario} />
      )}
      {dados && <Excecoes qs={qs} recarga={recarga} aoValidar={classificar} />}

      {dados?.naturezas?.length > 0 && <Naturezas lista={dados.naturezas} operacoes={sel.operacoes} aoTodas={() => setSel({ ...sel, operacoes: sel.operacoes === 'todas' ? 'financeiro' : 'todas' })} />}

      {dados && (
        <Painel titulo={modo === 'analitico' ? 'Extrato analítico (nota a nota)' : 'Extrato por produto'}
          subtitulo={modo === 'analitico'
            ? 'Cada nota, da mais recente para a mais antiga, com os itens na ordem da nota: produto, classificação, quantidade, valor unitário e total.'
            : 'Itens das notas agrupados por descrição e unidade, do maior valor para o menor. Valor unitário = valor total ÷ quantidade (média do período). Clique no produto para ver cada compra.'}
          acoes={(
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" style={estiloAba(modo === 'sintetico')} onClick={() => setModo('sintetico')}>Sintético (por produto)</button>
              <button type="button" style={estiloAba(modo === 'analitico')} onClick={() => setModo('analitico')}>Analítico (nota a nota)</button>
            </div>
          )}>
          {modo === 'analitico' ? (
            <Analitico dados={analitico} totais={t} sel={sel} fornAtivo={fornAtivo} aoFornecedor={alternarFornecedor} aoGrupo={alternarGrupo} aoClassificar={classificar}
              aoMais={() => carregarAnalitico(analitico?.notas?.length || 0)} />
          ) : (
          <>
          <table style={s.tabela}>
            <thead>
              <tr>
                <th style={s.th}>Produto</th>
                <th style={s.th}>Classificação</th>
                <th style={s.th}>Unid.</th>
                <th style={{ ...s.th, ...s.num }}>Notas</th>
                <th style={{ ...s.th, ...s.num }}>Quantidade</th>
                <th style={{ ...s.th, ...s.num }}>Valor unitário</th>
                <th style={{ ...s.th, ...s.num }}>Última compra</th>
                <th style={{ ...s.th, ...s.num }}>Valor total</th>
              </tr>
              {dados.produtos.length > 0 && (
                <tr>
                  <td style={totalTd} colSpan={3}>Total <span style={{ ...s.aviso, fontWeight: 500 }}>· {fmtNum(dados.produtos.length, 0)} produtos</span></td>
                  <td style={{ ...totalTd, ...s.num }}>{fmtNum(t.notas, 0)}</td>
                  <td style={{ ...totalTd, ...s.num, whiteSpace: 'nowrap' }}>
                    {/* quantidade total somada por unidade (não se soma kg com litro) */}
                    {quantidadePorUnidade(dados.produtos).map((x) => <div key={x.unidade}>{fmtQtd(x.quantidade)}{x.unidade ? <span style={{ ...s.aviso, fontWeight: 500 }}> {x.unidade}</span> : null}</div>)}
                  </td>
                  <td style={totalTd} />
                  <td style={totalTd} />
                  <td style={{ ...totalTd, ...s.num, whiteSpace: 'nowrap' }}>{fmtMoeda(t.valor_total, 'R$')}</td>
                </tr>
              )}
            </thead>
            <tbody>
              {dados.produtos.slice(0, verProdutos).map((p) => {
                const k = chaveProduto(p);
                const lista = compras[k];
                return (
                  <React.Fragment key={k}>
                    <tr style={aberto === k ? { background: COR.fundo } : undefined}>
                      <td style={s.td}>
                        <Filtravel ativo={aberto === k} aoClicar={() => abrir(p)} titulo="Ver cada compra deste produto"
                          estilo={{ fontWeight: 600 }}>
                          {aberto === k ? '▾ ' : '▸ '}{p.produto}
                        </Filtravel>
                        <div style={{ ...s.aviso, fontSize: 12, marginTop: 2 }}>
                          {[p.codigos.length && `cód. ${p.codigos.join(', ')}`, p.ncm && `NCM ${p.ncm}`, p.tipo === 'nfse' && 'serviço',
                            p.fornecedores.length === 1 ? p.fornecedores[0] : `${p.fornecedores.length} fornecedores`].filter(Boolean).join(' · ')}
                        </div>
                      </td>
                      <td style={s.td}>
                        <Classe c={p.classificacao} ativo={sel.grupo === p.classificacao?.grupo}
                          aoClicar={p.classificacao ? () => alternarGrupo(p.classificacao.tipo, p.classificacao.grupo) : undefined}
                          aoClassificar={() => classificar(p.produto, p.classificacao)} />
                      </td>
                      <td style={s.td}>{p.unidade || '–'}</td>
                      <td style={{ ...s.td, ...s.num }}>{fmtNum(p.notas, 0)}</td>
                      <td style={{ ...s.td, ...s.num }}>{fmtQtd(p.quantidade)}</td>
                      <td style={{ ...s.td, ...s.num, whiteSpace: 'nowrap' }}>
                        {fmtUnit(p.valor_unitario)}
                        {p.menor_unitario != null && p.maior_unitario != null && fmtUnit(p.menor_unitario) !== fmtUnit(p.maior_unitario) && (
                          <div style={{ ...s.aviso, fontSize: 12 }}>{fmtUnit(p.menor_unitario)} a {fmtUnit(p.maior_unitario)}</div>
                        )}
                      </td>
                      <td style={{ ...s.td, ...s.num, whiteSpace: 'nowrap' }}>
                        {p.ultima_compra ? <>{fmtUnit(p.ultima_compra.valor_unitario)}<div style={{ ...s.aviso, fontSize: 12 }}>{fmtData(p.ultima_compra.emissao)}</div></> : '–'}
                      </td>
                      <td style={{ ...s.td, ...s.num, fontWeight: 700, whiteSpace: 'nowrap' }}>{fmtMoeda(p.valor_total, 'R$')}</td>
                    </tr>
                    {aberto === k && (
                      <tr>
                        <td colSpan={8} style={{ ...s.td, background: COR.fundo, padding: '6px 12px 16px 28px' }}>
                          <ComoClassificou c={p.classificacao} aoClassificar={() => classificar(p.produto, p.classificacao)} />
                          {lista === 'carregando' && <div style={s.aviso}>Carregando…</div>}
                          {lista?.erro && <div style={s.erro}>{lista.erro}</div>}
                          {Array.isArray(lista) && (
                            <table style={{ ...s.tabela, fontSize: 13, background: '#fff', borderRadius: 10 }}>
                              <thead>
                                <tr>
                                  <th style={s.th}>Emissão</th><th style={s.th}>Nota</th><th style={s.th}>Fornecedor</th><th style={s.th}>Destinatário</th>
                                  <th style={{ ...s.th, ...s.num }}>Quantidade</th><th style={{ ...s.th, ...s.num }}>Valor unitário</th>
                                  <th style={{ ...s.th, ...s.num }}>Valor total</th>
                                </tr>
                              </thead>
                              <tbody>
                                {lista.map((c, i) => (
                                  <tr key={`${c.nota_chave}-${i}`}>
                                    <td style={s.td}>{fmtData(c.emissao)}</td>
                                    <td style={s.td} title={c.fonte === 'lista' ? 'Itens da lista da SSCrop (o XML desta nota ainda não foi lido)' : undefined}>
                                      {c.numero || '–'}{c.fonte === 'lista' && <span style={s.aviso}> *</span>}
                                    </td>
                                    <td style={s.td}>
                                      <Filtravel ativo={fornAtivo(c.fornecedor)} aoClicar={c.fornecedor ? () => alternarFornecedor(c.fornecedor) : undefined}
                                        titulo={`Filtrar pelo fornecedor ${c.fornecedor}`}>{c.fornecedor || '–'}</Filtravel>
                                    </td>
                                    <td style={s.td}>{c.destinatario || '–'}</td>
                                    <td style={{ ...s.td, ...s.num }}>{fmtQtd(c.quantidade)}</td>
                                    <td style={{ ...s.td, ...s.num, whiteSpace: 'nowrap' }}>{fmtUnit(c.valor_unitario)}</td>
                                    <td style={{ ...s.td, ...s.num, whiteSpace: 'nowrap' }}>{fmtMoeda(c.valor_total, 'R$')}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                          {Array.isArray(lista) && lista.some((c) => c.fonte === 'lista') && (
                            <div style={{ ...s.aviso, fontSize: 12, marginTop: 6 }}>* XML ainda não lido: itens da lista da SSCrop.</div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
              {dados.produtos.length === 0 && (
                <tr><td style={s.td} colSpan={8}>Nenhuma nota para os filtros escolhidos. Se a base estiver vazia, rode a sincronização.</td></tr>
              )}
            </tbody>
          </table>
          {dados.produtos.length > verProdutos && (
            <div style={{ marginTop: 12 }}>
              <button type="button" style={s.botaoSec} onClick={() => setVerProdutos((n) => n + PASSO)}>
                Mostrar mais {fmtNum(Math.min(PASSO, dados.produtos.length - verProdutos), 0)} de {fmtNum(dados.produtos.length - verProdutos, 0)} produtos
              </button>
            </div>
          )}
          </>
          )}
        </Painel>
      )}

      {dados && dados.notas.length > 0 && (
        <Painel titulo="Notas" subtitulo={`${fmtNum(dados.notas.length, 0)} notas no período, da mais recente para a mais antiga.`}>
          <table style={s.tabela}>
            <thead>
              <tr>
                <th style={s.th}>Emissão</th><th style={s.th}>Nota</th><th style={s.th}>Fornecedor</th><th style={s.th}>Destinatário</th>
                <th style={{ ...s.th, ...s.num }}>Itens</th><th style={{ ...s.th, ...s.num }}>Valor</th><th style={s.th}>Itens de</th>
              </tr>
            </thead>
            <tbody>
              {dados.notas.slice(0, verNotas).map((n) => (
                <tr key={n.chave}>
                  <td style={s.td}>{fmtData(n.emissao)}</td>
                  <td style={s.td}>
                    {n.numero || '–'} <span style={s.aviso}>{n.tipo === 'nfse' ? 'NFS-e' : 'NF-e'}</span>
                    {n.arquivada && <div style={{ ...s.aviso, fontSize: 11 }}>arquivada</div>}
                  </td>
                  <td style={s.td}>
                    <Filtravel ativo={fornAtivo(n.fornecedor)} aoClicar={n.fornecedor ? () => alternarFornecedor(n.fornecedor) : undefined}
                      titulo={`Filtrar pelo fornecedor ${n.fornecedor}`}>{n.fornecedor || '–'}</Filtravel>
                  </td>
                  <td style={s.td}>{n.destinatario || '–'}</td>
                  <td style={{ ...s.td, ...s.num }}>{n.itens}</td>
                  <td style={{ ...s.td, ...s.num, whiteSpace: 'nowrap' }}>{fmtMoeda(n.valor_itens, 'R$')}</td>
                  <td style={s.td}>
                    <span style={{ ...s.aviso, fontSize: 12 }}>{n.xml === 'ok' ? 'XML' : n.xml === 'nfse' ? 'NFS-e' : 'lista (XML pendente)'}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {dados.notas.length > verNotas && (
            <div style={{ marginTop: 12 }}>
              <button type="button" style={s.botaoSec} onClick={() => setVerNotas((n) => n + 100)}>Mostrar mais notas</button>
            </div>
          )}
        </Painel>
      )}

      {classificando && (
        <JanelaClassificar item={classificando} arvore={filtros?.classificacao || []} aoFechar={() => setClassificando(null)}
          aoSalvar={() => { setClassificando(null); setRecarga((n) => n + 1); }} />
      )}
    </div>
  );
}

const totalTd = { ...s.td, fontWeight: 800, background: COR.fundo, borderBottom: `2px solid ${COR.texto}` };

/** Natureza das operações do período (pelo CFOP dos itens): o que entra (movimenta o financeiro) e o que fica de fora. */
/**
 * Exceções da classificação para validação posterior (server/excecoes.js): produtos em que a SSCrop, o receituário,
 * a tabela do NCM e a planilha não batem. "Validar" abre a janela de classificar; o produto validado sai da lista.
 */
function Excecoes({ qs, recarga, aoValidar }) {
  const [aberto, setAberto] = useState(false);
  const [tipo, setTipo] = useState('');
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    let valida = true;
    pedir(`/compras/excecoes?${qs}${tipo ? `&excecao=${tipo}` : ''}`)
      .then((r) => { if (valida) { setD(r); setErro(''); } })
      .catch((e) => valida && setErro(e.message));
    return () => { valida = false; };
  }, [qs, tipo, recarga]);
  if (!d && !erro) return null;
  const total = d ? d.resumo.reduce((t, x) => t + x.produtos, 0) : 0;
  const csv = `${API}/compras/excecoes?${qs}${tipo ? `&excecao=${tipo}` : ''}&formato=csv`;
  const peq = { ...s.aviso, fontSize: 11 };
  return (
    <Painel titulo={`Exceções para validação${d ? ` (${fmtNum(total, 0)})` : ''}`}
      subtitulo="Produtos em que as fontes não batem: a classificação continua a mesma, e o produto fica aqui até ser validado (Validar → escolher o tipo e o grupo). Os validados saem da lista."
      acoes={(
        <div style={{ display: 'flex', gap: 8 }}>
          <a href={csv} style={{ ...estiloAba(false), textDecoration: 'none' }}>Baixar planilha (CSV)</a>
          <button type="button" style={estiloAba(aberto)} onClick={() => setAberto(!aberto)}>{aberto ? 'Fechar lista' : 'Ver lista'}</button>
        </div>
      )}>
      {erro && <div style={s.erro}>{erro}</div>}
      {d && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={estiloAba(!tipo)} onClick={() => { setTipo(''); setAberto(true); }}>Todas · {fmtNum(total, 0)}</button>
          {d.resumo.filter((x) => x.produtos).map((x) => (
            <button key={x.tipo} type="button" style={estiloAba(tipo === x.tipo)} onClick={() => { setTipo(tipo === x.tipo ? '' : x.tipo); setAberto(true); }}
              title={`${fmtMoeda(x.valor_total, 'R$', { casas: 0 })} em compras`}>
              {x.nome} · {fmtNum(x.produtos, 0)}
            </button>
          ))}
        </div>
      )}
      {aberto && d && (
        <>
          <table style={{ ...s.tabela, marginTop: 14 }}>
            <thead><tr>
              <th style={s.th}>Produto</th><th style={s.th}>Exceção</th><th style={s.th}>Classificação atual</th><th style={s.th}>Sugestão</th>
              <th style={{ ...s.th, ...s.num }}>Valor</th><th style={s.th} />
            </tr></thead>
            <tbody>
              {d.lista.map((x) => (
                <tr key={`${x.tipo}|${x.produto}|${x.unidade}`}>
                  <td style={{ ...s.td, fontSize: 13, maxWidth: 320 }}>
                    <strong>{x.produto}</strong>
                    <div style={peq}>{[x.unidade, x.ncm && `NCM ${x.ncm}`, `${x.notas} ${x.notas === 1 ? 'nota' : 'notas'}`, x.fornecedores.join(', ')].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td style={{ ...s.td, fontSize: 13, maxWidth: 280 }}>
                    {x.nome}{x.detalhe && <div style={peq}>{x.detalhe}</div>}
                  </td>
                  <td style={{ ...s.td, fontSize: 13 }}>
                    {x.atual.tipo} &gt; {x.atual.grupo}
                    <div style={peq}>pela {x.atual.fonte || '–'}{x.sscrop ? ` · SSCrop: ${x.sscrop}` : ''}</div>
                  </td>
                  <td style={{ ...s.td, fontSize: 13 }}>
                    {x.sugestao ? <>{x.sugestao.tipo} &gt; {x.sugestao.grupo}<div style={peq}>pelo {x.sugestao.de}</div></> : <span style={peq}>–</span>}
                  </td>
                  <td style={{ ...s.td, ...s.num, fontSize: 13 }}>{fmtMoeda(x.valor_total, 'R$', { casas: 0 })}</td>
                  <td style={s.td}>
                    <button type="button" style={botaoClassificar} onClick={() => aoValidar(x.produto, x.classificacao)}>Validar</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {d.total > d.lista.length && <div style={{ ...s.aviso, marginTop: 10 }}>Mostrando {fmtNum(d.lista.length, 0)} de {fmtNum(d.total, 0)}; a planilha (CSV) traz todas.</div>}
        </>
      )}
    </Painel>
  );
}

function Naturezas({ lista, operacoes, aoTodas }) {
  const [aberto, setAberto] = useState(false);
  const dentro = lista.filter((n) => n.financeiro);
  const fora = lista.filter((n) => !n.financeiro);
  const soma = (l) => l.reduce((t, n) => t + n.valor_total, 0);
  const notasFora = fora.reduce((t, n) => t + n.notas, 0);
  const linha = (n) => (
    <tr key={n.grupo}>
      <td style={{ ...s.td, fontSize: 13 }}>
        {n.grupo}{n.confirmar && <span style={{ ...s.aviso, fontSize: 11 }}> · entram até o XML confirmar o CFOP</span>}
        {n.cfops.length > 0 && <div style={{ ...s.aviso, fontSize: 11 }}>CFOP {n.cfops.join(', ')}</div>}
      </td>
      <td style={{ ...s.td, ...s.num, fontSize: 13 }}>{fmtNum(n.notas, 0)}</td>
      <td style={{ ...s.td, ...s.num, fontSize: 13 }}>{fmtNum(n.itens, 0)}</td>
      <td style={{ ...s.td, ...s.num, fontSize: 13, whiteSpace: 'nowrap' }}>{fmtMoeda(n.valor_total, 'R$', { casas: 0 })}</td>
    </tr>
  );
  return (
    <Painel titulo="Natureza das operações"
      subtitulo={`Pelo CFOP de cada item. ${operacoes === 'financeiro'
        ? `A tela mostra só o que movimenta o financeiro: ${fmtMoeda(soma(dentro), 'R$', { casas: 0 })}. Ficaram de fora ${fmtNum(notasFora, 0)} notas de remessa, retorno, transferência e bonificação (${fmtMoeda(soma(fora), 'R$', { casas: 0 })}).`
        : 'A tela mostra todas as operações, inclusive as que não movimentam o financeiro.'}`}>
      <div style={{ display: 'flex', gap: 8, marginBottom: aberto ? 12 : 0 }}>
        <button type="button" style={estiloAba(aberto)} onClick={() => setAberto(!aberto)}>{aberto ? 'Fechar o detalhe' : 'Ver por natureza'}</button>
        <button type="button" style={estiloAba(false)} onClick={aoTodas}>{operacoes === 'financeiro' ? 'Mostrar também as que não movimentam' : 'Só as que movimentam o financeiro'}</button>
      </div>
      {aberto && (
        <table style={s.tabela}>
          <thead>
            <tr>
              <th style={s.th}>Natureza</th>
              <th style={{ ...s.th, ...s.num }}>Notas</th>
              <th style={{ ...s.th, ...s.num }}>Itens</th>
              <th style={{ ...s.th, ...s.num }}>Valor</th>
            </tr>
          </thead>
          <tbody>
            <tr><td colSpan={4} style={{ ...s.td, fontWeight: 700, color: COR.verdeForte, background: COR.fundo }}>Movimentam o financeiro · {fmtMoeda(soma(dentro), 'R$', { casas: 0 })}</td></tr>
            {dentro.map(linha)}
            {fora.length > 0 && <tr><td colSpan={4} style={{ ...s.td, fontWeight: 700, color: '#b7791f', background: COR.fundo }}>Não movimentam (fora da tela) · {fmtMoeda(soma(fora), 'R$', { casas: 0 })}</td></tr>}
            {fora.map(linha)}
          </tbody>
        </table>
      )}
    </Painel>
  );
}

/** Resumo por tipo > grupo > produto: valor, % e itens; clique no tipo, no grupo ou no produto filtra a tela. */
function ResumoClasses({ lista, total, sel, aoTipo, aoGrupo, aoProduto, catalogo, receituario }) {
  const [abertos, setAbertos] = useState(() => new Set([sel.categoria].filter(Boolean)));
  // filtrar um tipo (ou um grupo dele) abre o tipo; depois o ▸/▾ abre e fecha normalmente
  useEffect(() => {
    if (sel.categoria) setAbertos((a) => (a.has(sel.categoria) ? a : new Set([...a, sel.categoria])));
  }, [sel.categoria]);
  const alternar = (tipo) => setAbertos((a) => {
    const n = new Set(a);
    if (n.has(tipo)) n.delete(tipo); else n.add(tipo);
    return n;
  });
  const sem = lista.find((t) => t.tipo === SEM_CLASS);
  return (
    <Painel titulo="Resumo por tipo, grupo e produto"
      subtitulo={`Estrutura da planilha de materiais${catalogo ? ` (${fmtNum(catalogo.itens, 0)} itens)` : ''}. Ordem: de/para feito na tela → despesa lançada na SSCrop → histórico da mesma descrição → receituário agronômico para os químicos${receituario ? ` (Agrofit, ${fmtNum(receituario.produtos, 0)} produtos registrados)` : ''}, conferido com a planilha → NCM → planilha pela descrição. ▸ abre os grupos e os produtos; clique no nome para filtrar a tela.`}>
      <table style={s.tabela}>
        <thead>
          <tr>
            <th style={s.th}>Tipo / grupo / produto</th>
            <th style={{ ...s.th, ...s.num }}>Itens</th>
            <th style={{ ...s.th, width: 200 }}>% do valor</th>
            <th style={{ ...s.th, ...s.num }}>Valor</th>
          </tr>
        </thead>
        <tbody>
          {lista.map((t) => {
            const aberto = abertos.has(t.tipo);
            const p = total ? (t.valor_total / total) * 100 : 0;
            return (
              <React.Fragment key={t.tipo}>
                <tr>
                  <td style={{ ...s.td, fontWeight: 700 }}>
                    <button type="button" onClick={() => alternar(t.tipo)} style={{ all: 'unset', cursor: 'pointer', width: 18, display: 'inline-block', color: COR.suave }}
                      title={aberto ? 'Fechar os grupos' : 'Ver os grupos'}>{aberto ? '▾' : '▸'}</button>
                    <Filtravel ativo={sel.categoria === t.tipo && !sel.grupo} aoClicar={() => aoTipo(t.tipo)} titulo={`Filtrar pelo tipo ${t.tipo}`}>
                      {t.tipo === SEM_CLASS ? 'Sem classificação' : t.tipo}
                    </Filtravel>
                  </td>
                  <td style={{ ...s.td, ...s.num }}>{fmtNum(t.itens, 0)}</td>
                  <td style={s.td}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div style={{ flex: 1 }}><BarraAndamento pct={p} /></div>
                      <span style={{ fontSize: 12, minWidth: 44, textAlign: 'right' }}>{fmtNum(p, 1)}%</span>
                    </div>
                  </td>
                  <td style={{ ...s.td, ...s.num, fontWeight: 700, whiteSpace: 'nowrap' }}>{fmtMoeda(t.valor_total, 'R$', { casas: 0 })}</td>
                </tr>
                {aberto && t.grupos.map((g) => {
                  const pg = total ? (g.valor_total / total) * 100 : 0;
                  const kg = `${t.tipo}|${g.grupo}`;
                  const gAberto = abertos.has(kg);
                  return (
                    <React.Fragment key={g.grupo}>
                    <tr style={sel.grupo === g.grupo ? { background: COR.verdeClaro } : undefined}>
                      <td style={{ ...s.td, paddingLeft: 22, fontSize: 13 }}>
                        <button type="button" onClick={() => alternar(kg)} style={{ all: 'unset', cursor: 'pointer', width: 18, display: 'inline-block', color: COR.suave }}
                          title={gAberto ? 'Fechar os produtos' : 'Ver os produtos'}>{gAberto ? '▾' : '▸'}</button>
                        <Filtravel ativo={sel.grupo === g.grupo} aoClicar={() => aoGrupo(t.tipo, g.grupo)} titulo={`Filtrar pelo grupo ${g.grupo}`}>
                          {g.grupo === SEM_CLASS ? 'Sem classificação' : g.grupo}
                        </Filtravel>
                        <span style={{ ...s.aviso, fontSize: 11 }}> · {fmtNum(g.produtos, 0)} produtos</span>
                      </td>
                      <td style={{ ...s.td, ...s.num, fontSize: 13 }}>{fmtNum(g.itens, 0)}</td>
                      <td style={s.td}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <div style={{ flex: 1 }}><BarraAndamento pct={pg} altura={6} /></div>
                          <span style={{ fontSize: 12, minWidth: 44, textAlign: 'right' }}>{fmtNum(pg, 1)}%</span>
                        </div>
                      </td>
                      <td style={{ ...s.td, ...s.num, fontSize: 13, whiteSpace: 'nowrap' }}>{fmtMoeda(g.valor_total, 'R$', { casas: 0 })}</td>
                    </tr>
                    {gAberto && (g.lista || []).map((x) => (
                      <tr key={`${x.produto}|${x.unidade}`}>
                        <td style={{ ...s.td, paddingLeft: 62, fontSize: 12 }}>
                          <Filtravel aoClicar={() => aoProduto(t.tipo, g.grupo, x.produto)} titulo="Ver este produto no extrato">{x.produto}</Filtravel>
                          {x.unidade && <span style={{ ...s.aviso, fontSize: 11 }}> · {x.unidade}</span>}
                        </td>
                        <td style={{ ...s.td, ...s.num, fontSize: 12 }}>{fmtNum(x.itens, 0)}</td>
                        <td style={{ ...s.td, fontSize: 11, color: COR.suave, textAlign: 'right' }}>{fmtNum(total ? (x.valor_total / total) * 100 : 0, 2)}%</td>
                        <td style={{ ...s.td, ...s.num, fontSize: 12, whiteSpace: 'nowrap' }}>{fmtMoeda(x.valor_total, 'R$', { casas: 0 })}</td>
                      </tr>
                    ))}
                    {gAberto && g.produtos > (g.lista || []).length && (
                      <tr><td colSpan={4} style={{ ...s.td, paddingLeft: 62, fontSize: 11, color: COR.suave }}>
                        e mais {fmtNum(g.produtos - g.lista.length, 0)} produtos — clique no grupo para ver todos no extrato
                      </td></tr>
                    )}
                    </React.Fragment>
                  );
                })}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
      {sem && (
        <div style={{ ...s.aviso, fontSize: 12, marginTop: 10 }}>
          Sem classificação: itens em que nenhuma fonte (SSCrop, receituário, NCM, descrição) dá uma indicação segura; use “+ Classificar” no item (filtre por “Sem classificação” para ver todos). Muitos ainda estão sem o XML (a lista da SSCrop não traz o NCM das notas antigas): com o XML, o NCM entra e a classificação melhora sozinha.
        </div>
      )}
    </Painel>
  );
}

/** Como o produto foi classificado: SSCrop, receituário, NCM e planilha pela descrição (dentro do produto aberto). */
function ComoClassificou({ c, aoClassificar }) {
  if (!c) return null;
  const caixa = { flex: '1 1 220px', background: '#fff', border: `1px solid ${COR.linha}`, borderRadius: 10, padding: '8px 12px', fontSize: 13 };
  const peq = { ...s.aviso, fontSize: 12 };
  const r = c.receituario;
  const corValid = r && (r.validacao === 'confere' ? COR.verdeForte : r.validacao === 'diverge' ? '#b7791f' : COR.suave);
  return (
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', margin: '6px 0 12px' }}>
      <div style={caixa}>
        <div style={{ ...s.campo, margin: 0 }}>1 · SSCrop (despesa lançada)</div>
        {c.sscrop || c.historico ? (() => {
          const x = c.sscrop || c.historico;
          return (
            <>
              {!c.sscrop && <span style={s.aviso}>Nota não lançada. Histórico: </span>}
              <strong>{x.planilha ? `${x.planilha.categoria} > ${x.planilha.subcategoria}` : 'Sem lugar na planilha'}</strong>
              <div style={{ ...peq, fontSize: 11 }}>na SSCrop: {x.categoria} &gt; {x.subcategoria}</div>
              {c.sscrop?.observacao && <div style={peq}>“{c.sscrop.observacao}”</div>}
              {c.sscrop?.varios && <div style={{ ...peq, fontSize: 11 }}>lançamento com vários tipos: pelo valor do item</div>}
              {!c.sscrop && <div style={peq}>agrupado assim em {x.notas} {x.notas === 1 ? 'nota lançada' : 'notas lançadas'} antes</div>}
            </>
          );
        })() : <div style={s.aviso}>Nota sem despesa lançada na SSCrop e descrição sem histórico.</div>}
      </div>
      <div style={caixa}>
        <div style={{ ...s.campo, margin: 0 }}>2 · Receituário agronômico</div>
        {r ? (
          <><strong>{r.categoria} &gt; {r.subcategoria}</strong>
            <div style={peq}>
              {r.como === 'marca'
                ? <><em>{r.marca}</em> · {r.classe}{r.ingrediente ? ` · ${r.ingrediente}` : ''}{r.registro ? ` · registro ${r.registro}` : ''}{r.ativo ? '' : ' · registro cancelado'}</>
                : <>pelo ingrediente ativo <em>{r.ingrediente}</em> ({pct(r.parcela)} dos {fmtNum(r.registros, 0)} registros)</>}
            </div>
            <div style={{ fontSize: 12, fontWeight: 600, color: corValid }}>
              {r.validacao === 'confere' ? `✓ confere com a planilha (${r.planilha?.de === 'ncm' ? 'NCM' : 'descrição'})`
                : r.validacao === 'diverge' ? `≠ planilha diz ${r.planilha?.categoria} > ${r.planilha?.subcategoria} (${r.planilha?.de === 'ncm' ? 'NCM' : 'descrição'})`
                  : 'planilha sem indicação para conferir'}
            </div></>
        ) : <div style={s.aviso}>{c.ncm_item && !/^(3808|38|29|34)/.test(String(c.ncm_item).replace(/\D/g, '')) ? 'NCM não é de defensivo: não se aplica.' : 'Produto não encontrado entre os registrados no Agrofit.'}</div>}
      </div>
      <div style={caixa}>
        <div style={{ ...s.campo, margin: 0 }}>3 · Pelo NCM {c.ncm_item ? fmtNcm(c.ncm_item) : ''}</div>
        {c.ncm_oficial && (
          <div style={{ ...peq, fontSize: 11, marginBottom: 4 }} title={`Capítulo: ${c.ncm_oficial.capitulo || '–'}\nPosição: ${c.ncm_oficial.posicao || '–'}\nTabela NCM ${c.ncm_oficial.vigencia || ''}`}>
            {c.ncm_oficial.existe === false ? <strong style={{ color: '#b7791f' }}>NCM não existe na tabela vigente. </strong> : null}
            {c.ncm_oficial.item || c.ncm_oficial.posicao}
            {c.ncm_oficial.capitulo && <> · <em>{c.ncm_oficial.capitulo}</em></>}
          </div>
        )}
        {c.ncm ? (
          <><strong>{c.ncm.tipo} &gt; {c.ncm.grupo}</strong>
            <div style={peq}>
              {c.ncm.base === 'tabela+planilha' ? `tabela NCM, confirmada pela planilha (${fmtNum(c.ncm.itens, 0)} itens)`
                : c.ncm.base === 'tabela' ? (c.ncm.planilha
                  ? `pela tabela NCM; a planilha diz ${c.ncm.planilha.grupo} em ${fmtNum(c.ncm.planilha.itens, 0)} ${c.ncm.planilha.itens === 1 ? 'item' : 'itens'} (provável NCM errado no cadastro)`
                  : 'pela tabela NCM (nenhum item da planilha com este NCM)')
                  : `${pct(c.ncm.planilha?.parcela)} dos ${fmtNum(c.ncm.itens, 0)} itens da planilha com NCM ${c.ncm.nivel < 8 ? `de mesmo início (${c.ncm.nivel} dígitos)` : 'igual'}${c.ncm.diverge ? ' (contra a regra da tabela NCM)' : ''} · confiança ${pct(c.ncm.confianca)}`}
            </div></>
        ) : <div style={s.aviso}>{c.ncm_item ? 'A tabela NCM não decide e a planilha não tem este NCM.' : 'Item sem NCM (XML ainda não lido).'}</div>}
      </div>
      <div style={caixa}>
        <div style={{ ...s.campo, margin: 0 }}>4 · Planilha pela descrição</div>
        {c.descricao ? (
          <><strong>{c.descricao.tipo} &gt; {c.descricao.grupo}</strong>
            <div style={peq}>
              parecida com <em>{c.descricao.parecido.nome}</em> ({c.descricao.parecido.codigo}) · semelhança {pct(c.descricao.semelhanca)}
            </div></>
        ) : <div style={s.aviso}>Nenhum item da planilha com descrição parecida.</div>}
      </div>
      <div style={{ ...caixa, flex: '0 1 220px' }}>
        <div style={{ ...s.campo, margin: 0 }}>Ficou</div>
        <strong>{c.grupo === SEM_CLASS ? 'Sem classificação' : `${c.tipo} > ${c.grupo}`}</strong>
        <div style={peq}>
          {c.fonte ? FONTE[c.fonte] : '—'}
          {c.fonte === 'manual' ? `${c.manual?.por ? ` por ${c.manual.por}` : ''}${c.manual?.em ? ` em ${fmtData(c.manual.em)}` : ''}` : c.confianca ? ` · confiança ${pct(c.confianca)}` : ''}
        </div>
        {aoClassificar && (
          <button type="button" style={botaoClassificar} onClick={aoClassificar}>{semClasse(c) ? '+ Classificar' : 'Alterar classificação'}</button>
        )}
      </div>
    </div>
  );
}

/** Extrato analítico: cabeçalho de cada nota (data, nº, fornecedor, destinatário, total) e os itens dela. */
function Analitico({ dados, totais, sel, fornAtivo, aoFornecedor, aoGrupo, aoClassificar, aoMais }) {
  if (!dados || (dados.carregando && !dados.notas?.length)) return <div style={s.aviso}>Carregando…</div>;
  if (dados.erro && !dados.notas?.length) return <div style={s.erro}>{dados.erro}</div>;
  const cab = { ...s.td, background: COR.fundo, borderTop: `2px solid ${COR.linha}`, paddingTop: 10, paddingBottom: 10 };
  return (
    <>
      <table style={s.tabela}>
        <thead>
          <tr>
            <th style={{ ...s.th, width: 40 }}>Item</th>
            <th style={s.th}>Produto</th>
            <th style={s.th}>Classificação</th>
            <th style={s.th}>NCM</th>
            <th style={s.th}>Unid.</th>
            <th style={{ ...s.th, ...s.num }}>Quantidade</th>
            <th style={{ ...s.th, ...s.num }}>Valor unitário</th>
            <th style={{ ...s.th, ...s.num }}>Valor total</th>
          </tr>
          <tr>
            <td style={totalTd} colSpan={7}>Total <span style={{ ...s.aviso, fontWeight: 500 }}>· {fmtNum(dados.total, 0)} notas</span></td>
            <td style={{ ...totalTd, ...s.num, whiteSpace: 'nowrap' }}>{fmtMoeda(totais?.valor_total, 'R$')}</td>
          </tr>
        </thead>
        <tbody>
          {dados.notas.map((n) => (
            <React.Fragment key={n.chave}>
              <tr>
                <td style={cab} colSpan={7}>
                  <strong>{fmtData(n.emissao)}</strong>
                  <span style={{ margin: '0 8px', color: COR.suave }}>·</span>
                  {n.tipo === 'nfse' ? 'NFS-e' : 'NF-e'} <strong>{n.numero || '–'}</strong>
                  <span style={{ margin: '0 8px', color: COR.suave }}>·</span>
                  <Filtravel ativo={fornAtivo(n.fornecedor)} aoClicar={n.fornecedor ? () => aoFornecedor(n.fornecedor) : undefined}
                    titulo={`Filtrar pelo fornecedor ${n.fornecedor}`} estilo={{ fontWeight: 600 }}>{n.fornecedor || '–'}</Filtravel>
                  <span style={{ ...s.aviso, fontSize: 12 }}>
                    {n.destinatario ? ` → ${n.destinatario}` : ''} · {n.itens.length} {n.itens.length === 1 ? 'item' : 'itens'}
                    {n.xml === 'pendente' ? ' · itens da lista (XML pendente)' : ''}{n.arquivada ? ' · arquivada' : ''}
                  </span>
                  {n.observacao && <div style={{ ...s.aviso, fontSize: 12, marginTop: 2 }} title="Observação da despesa lançada na SSCrop">SSCrop: “{n.observacao}”</div>}
                </td>
                <td style={{ ...cab, ...s.num, fontWeight: 700, whiteSpace: 'nowrap' }}>
                  {fmtMoeda(n.valor_itens, 'R$')}
                  {Math.abs(n.valor_itens - n.valor_nota) > 0.05 && n.valor_nota > 0 && (
                    <div style={{ ...s.aviso, fontSize: 11, fontWeight: 400 }} title="Valor total da nota (com frete, impostos e outras despesas ou só parte dos itens no filtro)">
                      nota: {fmtMoeda(n.valor_nota, 'R$')}
                    </div>
                  )}
                </td>
              </tr>
              {n.itens.map((it) => (
                <tr key={`${n.chave}-${it.n_item}`}>
                  <td style={{ ...s.td, color: COR.suave, fontSize: 12 }}>{it.n_item}</td>
                  <td style={{ ...s.td, fontSize: 13 }}>
                    {it.descricao}
                    {(it.codigo || it.natureza?.codigo) && (
                      <div style={{ ...s.aviso, fontSize: 11 }}>{[it.codigo && `cód. ${it.codigo}`, it.natureza?.codigo && `CFOP ${it.natureza.codigo} — ${it.natureza.grupo}`].filter(Boolean).join(' · ')}
                        {it.natureza && !it.natureza.financeiro && <strong style={{ color: '#b7791f' }}> · não movimenta o financeiro</strong>}</div>
                    )}
                  </td>
                  <td style={{ ...s.td, fontSize: 12 }}>
                    <Classe c={it.classificacao} ativo={sel.grupo === it.grupo}
                      aoClicar={it.grupo ? () => aoGrupo(it.categoria, it.grupo) : undefined}
                      aoClassificar={() => aoClassificar(it.descricao, it.classificacao)} />
                  </td>
                  <td style={{ ...s.td, fontSize: 12 }}>{it.ncm || '–'}</td>
                  <td style={{ ...s.td, fontSize: 13 }}>{it.unidade || '–'}</td>
                  <td style={{ ...s.td, ...s.num, fontSize: 13 }}>{fmtQtd(it.quantidade)}</td>
                  <td style={{ ...s.td, ...s.num, fontSize: 13, whiteSpace: 'nowrap' }}>{fmtUnit(it.valor_unitario)}</td>
                  <td style={{ ...s.td, ...s.num, fontSize: 13, whiteSpace: 'nowrap' }}>{fmtMoeda(it.valor_total, 'R$')}</td>
                </tr>
              ))}
            </React.Fragment>
          ))}
          {dados.notas.length === 0 && <tr><td style={s.td} colSpan={8}>Nenhuma nota para os filtros escolhidos.</td></tr>}
        </tbody>
      </table>
      {dados.notas.length < dados.total && (
        <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 12 }}>
          <button type="button" style={s.botaoSec} onClick={aoMais} disabled={dados.carregando}>
            {dados.carregando ? 'Carregando…' : `Mostrar mais ${fmtNum(Math.min(PASSO_NOTAS, dados.total - dados.notas.length), 0)} de ${fmtNum(dados.total - dados.notas.length, 0)} notas`}
          </button>
          {dados.erro && <span style={s.erro}>{dados.erro}</span>}
        </div>
      )}
    </>
  );
}

/**
 * Janela de classificar um item à mão: tipo → grupo (com as sugestões do NCM e da descrição a um clique).
 * Vale para todos os itens com a mesma descrição, em todas as notas; "Voltar para a automática" apaga a manual.
 */
function JanelaClassificar({ item, arvore, aoFechar, aoSalvar }) {
  const c = item.classificacao;
  const tipos = arvore.filter((t) => t.tipo !== SEM_CLASS);
  const inicial = !semClasse(c) ? c : null;
  const [tipo, setTipo] = useState(inicial?.tipo || '');
  const [grupo, setGrupo] = useState(inicial?.grupo || '');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  useEffect(() => {
    const tecla = (e) => { if (e.key === 'Escape') aoFechar(); };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [aoFechar]);

  const grupos = tipos.find((t) => t.tipo === tipo)?.grupos || [];
  const sugestoes = [
    c?.sscrop?.planilha && { tipo: c.sscrop.planilha.categoria, grupo: c.sscrop.planilha.subcategoria, de: 'SSCrop' },
    c?.historico?.planilha && { tipo: c.historico.planilha.categoria, grupo: c.historico.planilha.subcategoria, de: 'histórico' },
    c?.receituario && { tipo: c.receituario.categoria, grupo: c.receituario.subcategoria, de: 'receituário' },
    c?.ncm && { ...c.ncm, de: 'pelo NCM' },
    c?.descricao && { ...c.descricao, de: 'pela descrição' },
  ].filter((x) => x && x.grupo && x.grupo !== SEM_CLASS && tipos.some((t) => t.tipo === x.tipo && t.grupos.includes(x.grupo)))
    .filter((x, i, l) => l.findIndex((y) => y.grupo === x.grupo && y.tipo === x.tipo) === i);
  const escolher = (x) => {
    setTipo(x.tipo);
    setGrupo(x.grupo);
  };
  const salvar = (g) => {
    setSalvando(true);
    setErro('');
    pedir('/compras/classificacao', { method: 'POST', body: JSON.stringify({ descricao: item.descricao, categoria: g ? tipo : null, grupo: g }) })
      .then(aoSalvar)
      .catch((e) => { setErro(e.message); setSalvando(false); });
  };

  return (
    <div style={fundoModal} onClick={aoFechar}>
      <div style={caixaModal} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Classificar item">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
          <div>
            <div style={{ ...s.aviso, textTransform: 'uppercase', letterSpacing: 1, fontWeight: 700 }}>
              {semClasse(c) ? 'Classificar item' : 'Alterar classificação'}
            </div>
            <div style={{ fontSize: 18, fontWeight: 800, marginTop: 4 }}>{item.descricao}</div>
            <div style={{ ...s.aviso, marginTop: 2 }}>
              Agora: {semClasse(c) ? 'sem classificação' : `${c.tipo} > ${c.grupo} · ${FONTE[c.fonte] || ''}`}
            </div>
          </div>
          <button type="button" onClick={aoFechar} style={botaoFechar} aria-label="Fechar">×</button>
        </div>

        {sugestoes.length > 0 && (
          <div style={{ marginTop: 18 }}>
            <div style={{ ...s.campo, marginBottom: 6 }}>Sugestões</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {sugestoes.map((x) => (
                <button key={`${x.tipo}|${x.grupo}`} type="button" style={estiloAba(grupo === x.grupo && tipo === x.tipo)} onClick={() => escolher(x)}
                  title={x.parecido ? `Parecido com "${x.parecido.nome}" (${x.parecido.codigo})` : undefined}>
                  {x.tipo} &gt; {x.grupo} <span style={{ fontSize: 11, opacity: 0.8 }}>· {x.de}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div style={{ ...s.filtros, marginTop: 18 }}>
          <label style={s.campo}>
            Tipo
            <select style={s.lista} value={tipo} onChange={(e) => { setTipo(e.target.value); setGrupo(''); }}>
              <option value="">Escolha…</option>
              <OpcoesCategorias arvore={tipos} />
            </select>
          </label>
          <label style={s.campo}>
            Grupo
            <select style={s.lista} value={grupo} onChange={(e) => setGrupo(e.target.value)} disabled={!tipo}>
              <option value="">{tipo ? 'Escolha…' : 'Escolha o tipo'}</option>
              {grupos.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </label>
        </div>

        <div style={{ ...s.aviso, fontSize: 12, marginTop: 14 }}>
          Vale para todos os itens com esta descrição, em todas as notas (as de agora e as que vierem).
        </div>
        {erro && <div style={{ ...s.erro, marginTop: 10 }}>{erro}</div>}
        <div style={{ display: 'flex', gap: 10, marginTop: 18, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" style={{ ...estiloAba(true), opacity: !grupo || salvando ? 0.5 : 1 }} disabled={!grupo || salvando}
            onClick={() => salvar(grupo)}>{salvando ? 'Salvando…' : 'Salvar classificação'}</button>
          <button type="button" style={s.botaoSec} onClick={aoFechar}>Cancelar</button>
          {c?.fonte === 'manual' && (
            <button type="button" style={{ ...s.botaoSec, marginLeft: 'auto' }} disabled={salvando} onClick={() => salvar(null)}
              title="Apaga o de/para: volta a valer a SSCrop, o histórico, o NCM e a planilha">Voltar para a automática</button>
          )}
        </div>
      </div>
    </div>
  );
}

const fundoModal = {
  position: 'fixed', inset: 0, background: 'rgba(20, 28, 22, 0.45)', zIndex: 50,
  display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '8vh 16px', overflowY: 'auto',
};
const caixaModal = {
  background: COR.cartao, borderRadius: 16, border: `1px solid ${COR.borda}`, boxShadow: '0 20px 50px rgba(0,0,0,0.18)',
  padding: '24px 28px', width: '100%', maxWidth: 620, color: COR.texto,
};
const botaoFechar = {
  border: `1px solid ${COR.borda}`, background: COR.cartao, borderRadius: 10, width: 34, height: 34,
  fontSize: 20, lineHeight: '30px', cursor: 'pointer', color: COR.suave,
};

/** Tipos da planilha (e os da SSCrop sem lugar nela) para os <select>. */
function OpcoesCategorias({ arvore }) {
  const nomes = { planilha: 'Planilha (cadastro de materiais)', sscrop: 'SSCrop sem lugar na planilha', sem: 'Outros' };
  const origens = [...new Set(arvore.map((t) => t.origem || 'planilha'))];
  return origens.map((o) => (
    <optgroup key={o} label={nomes[o] || o}>
      {arvore.filter((t) => (t.origem || 'planilha') === o).map((t) => (
        <option key={`${o}|${t.tipo}`} value={t.tipo}>{t.tipo === SEM_CLASS ? 'Sem classificação' : t.tipo}</option>
      ))}
    </optgroup>
  ));
}
