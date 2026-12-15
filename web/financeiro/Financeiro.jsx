import React, { useEffect, useMemo, useState } from 'react';
import { pedir, fmtData, fmtNum, fmtMoeda, s, estiloAba, COR } from '../comum';
import { Kpi, Painel, TopoTela, BarraAndamento, useSincronizacao, naUrl, Filtravel, FaixaFiltro, SeletorMultiplo } from '../ui';

/**
 * Financeiro: as parcelas baixadas (pagas e recebidas) dos lançamentos da SSCrop, conciliadas no banco, validadas
 * contra o período da safra: a data da baixa de cada parcela × a safra do lançamento. Por parcela: documento, datas
 * (lançamento, vencimento, baixa, conciliação), conta, valor, pessoa, o que foi (itens e observação) e a validação.
 *
 * Reclassificar: escolher a safra correta de parcelas (uma, várias ou o lançamento inteiro). O portal não altera a
 * SSCrop: guarda a reclassificação, passa a validar por ela e monta o relatório do que ajustar lá (por lançamento).
 */

const CONCILIACAO = [['conciliadas', 'Conciliadas'], ['nao', 'Baixadas, não conciliadas'], ['todas', 'Todas as baixadas']];
const TIPOS = [['', 'Pagamentos e recebimentos'], ['saida', 'Pagamentos (saídas)'], ['entrada', 'Recebimentos (entradas)']];
const COR_VALID = { ok: COR.verdeForte, antes: '#b7791f', depois: '#b7791f', outra: '#c05621', sem: '#c05621', reclassificada: '#2853a8',
  confirmada: '#2c7a7b' };
const ROTULO_VALID = { ok: 'no período', antes: 'antes da safra', depois: 'depois da safra', outra: 'outra safra', sem: 'sem safra',
  reclassificada: 'reclassificada para outra safra', confirmada: 'safra confirmada' };
// fora do período e ainda sem tratamento: dá para confirmar a safra
const PENDENTE = ['antes', 'depois', 'outra', 'sem'];
// situação de tratamento da lista: [valor do filtro, nome, chave da contagem]
const TRATAMENTOS = [['', 'Não confirmadas', 'pendentes'], ['confirmadas', 'Confirmadas', 'confirmadas'], ['reclassificadas', 'Reclassificadas', 'reclassificadas'],
  ['periodo', 'No período', 'periodo'], ['todas', 'Todas', 'todas']];
const AZUL = { fundo: '#e6efff', texto: '#2853a8' };
const SITUACAO_RECLASS = { pendente: ['Pendente na SSCrop', '#9a5800', '#fff1dc'], ajustada: ['Ajustada na SSCrop', COR.verdeForte, COR.verdeClaro],
  conferida: ['Conferida na SSCrop', COR.verdeForte, COR.verdeClaro], excluida: ['Excluída na SSCrop', COR.suave, COR.trilha] };
const MOTIVOS = ['Baixa fora do período da safra', 'Lançado na safra errada', 'Adiantamento da safra seguinte', 'Pagamento de safra anterior'];
const nomeMes = (m) => {
  const [a, n] = String(m || '').split('-');
  return n ? `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(n) - 1]}/${a.slice(2)}` : '–';
};
const PAGINA = 200;
const R = (v) => fmtMoeda(v, 'R$', { casas: 2 });
const R0 = (v) => fmtMoeda(v, 'R$', { casas: 0 });

export default function Financeiro() {
  const sync = useSincronizacao();
  const [filtros, setFiltros] = useState(null);
  const [sel, setSel] = useState(() => {
    const u = naUrl();
    const varios = (k) => (u.get(k) || '').split(',').filter(Boolean);
    return {
      safra: u.get('safra') || '', conciliacao: u.get('conciliacao') || 'conciliadas', tipo: u.get('tipo') || '',
      contas: varios('contas'), validacoes: varios('validacoes'), pessoas: varios('pessoas'),
      documento: u.get('documento') || '', mes: u.get('mes') || '', busca: u.get('busca') || '',
      // situação: '' = não confirmadas (o que falta tratar, padrão) | confirmadas | reclassificadas | todas
      tratamento: ['confirmadas', 'reclassificadas', 'periodo', 'todas'].includes(u.get('tratamento')) ? u.get('tratamento') : '',
    };
  });
  const [busca, setBusca] = useState(sel.busca);
  const [documento, setDocumento] = useState(sel.documento);
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [aberta, setAberta] = useState(null);
  const [qtd, setQtd] = useState(PAGINA); // linhas mostradas ("Ver mais" soma uma página); recarregar traz todas de uma vez
  const [aviso, setAviso] = useState(null); // resultado da última reclassificação
  const [marcadas, setMarcadas] = useState(() => new Map()); // parcelas escolhidas para reclassificar: id → { id, lancamento_id, valor, sugestao }
  const [janela, setJanela] = useState(null); // { parcelas: [...], lancamentos: [ids] | null } na janela de reclassificar
  const [recarga, setRecarga] = useState(0); // muda depois de reclassificar: recarrega o painel e o relatório
  const [relatorio, setRelatorio] = useState(null);
  const [selecionandoTodas, setSelecionandoTodas] = useState(false);

  useEffect(() => {
    pedir('/financeiro/filtros').then((f) => {
      setFiltros(f);
      setSel((a) => ({ ...a, safra: a.safra || String(f.padrao.safra || '') }));
    }).catch((e) => setErro(e.message));
  }, []);
  useEffect(() => {
    const t = setTimeout(() => setSel((a) => (a.busca === busca ? a : { ...a, busca })), 300);
    return () => clearTimeout(t);
  }, [busca]);
  useEffect(() => {
    const t = setTimeout(() => setSel((a) => (a.documento === documento.trim() ? a : { ...a, documento: documento.trim() })), 300);
    return () => clearTimeout(t);
  }, [documento]);

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    Object.entries(sel).forEach(([k, v]) => {
      if (Array.isArray(v)) { if (v.length) p.set(k, v.join(',')); } else if (v && !(k === 'conciliacao' && v === 'conciliadas')) p.set(k, String(v).trim());
    });
    return p.toString();
  }, [sel]);

  useEffect(() => { setQtd(PAGINA); setMarcadas(new Map()); }, [qs]);
  useEffect(() => {
    pedir('/financeiro/reclassificacoes').then(setRelatorio).catch(() => setRelatorio(null));
  }, [recarga, sync.ultima]);
  const podeReclassificar = Boolean(relatorio?.pode_reclassificar);
  useEffect(() => {
    if (!filtros || !sel.safra) return undefined;
    let valida = true;
    window.history.replaceState(null, '', `?tela=financeiro${qs ? `&${qs}` : ''}`);
    setDados((d) => (d ? { ...d, carregando: true } : d));
    // sempre a lista inteira do que está à vista (nunca junta páginas): depois de reclassificar, todas as linhas mudam
    pedir(`/financeiro?${qs}&inicio=0&limite=${qtd}`)
      .then((r) => { if (valida) { setDados(r); setErro(''); } })
      .catch((e) => valida && setErro(e.message));
    return () => { valida = false; };
  }, [qs, qtd, filtros, sync.ultima, recarga]);

  const t = dados?.totais;
  const safra = dados?.safra;
  const resumoMarca = (l) => ({ id: l.id, lancamento_id: l.lancamento_id, valor: l.valor, sugestao: l.sugestao, safra_sscrop_id: l.safra_sscrop_id,
    validacao: l.validacao, reclassificada: Boolean(l.reclassificacao) });
  const marcadasConfirmadas = [...marcadas.values()].filter((l) => l.validacao === 'confirmada');
  const marcadasReclass = [...marcadas.values()].filter((l) => l.reclassificada);
  const desfazerVarias = (caminho, lista, nome) => pedir(caminho, { method: 'POST', body: JSON.stringify({ parcelas: lista.map((l) => l.id) }) })
    .then(() => {
      setMarcadas(new Map());
      setAviso({ ok: true, texto: `${nome} desfeita em ${fmtNum(lista.length, 0)} ${lista.length === 1 ? 'parcela' : 'parcelas'}: ${lista.length === 1 ? 'voltou' : 'voltaram'} para “Não confirmadas”.` });
      setRecarga((x) => x + 1);
    })
    .catch((e) => setErro(e.message));
  // Confirmar a safra (a da SSCrop está certa, mesmo fora do período): só as parcelas pendentes; sai da lista na hora.
  const marcadasPendentes = [...marcadas.values()].filter((l) => PENDENTE.includes(l.validacao));
  const confirmar = (lista) => {
    const ids = lista.filter((l) => PENDENTE.includes(l.validacao)).map((l) => l.id);
    if (!ids.length) return;
    pedir('/financeiro/confirmar', { method: 'POST', body: JSON.stringify({ parcelas: ids }) })
      .then((r) => {
        const n = r.confirmadas;
        setMarcadas(new Map());
        setAviso({ ok: true, texto: `✓ Safra confirmada em ${fmtNum(n, 0)} ${n === 1 ? 'parcela' : 'parcelas'}: a safra da SSCrop fica como está e ${n === 1 ? 'ela saiu' : 'elas saíram'} da lista de pendências${['confirmadas', 'todas'].includes(sel.tratamento) ? '' : ' (situação “Confirmadas” para ver)'}.`,
          desfazer: () => pedir('/financeiro/confirmar/desfazer', { method: 'POST', body: JSON.stringify({ parcelas: ids }) })
            .then(() => { setAviso({ ok: true, texto: 'Confirmação desfeita: as parcelas voltaram para a lista.' }); setRecarga((x) => x + 1); }) });
        setRecarga((x) => x + 1);
      })
      .catch((e) => setErro(e.message));
  };
  const marcar = (l) => setMarcadas((m) => { const n = new Map(m); if (n.has(l.id)) n.delete(l.id); else n.set(l.id, resumoMarca(l)); return n; });
  const todasVisiveisMarcadas = dados?.linhas?.length > 0 && dados.linhas.every((l) => marcadas.has(l.id));
  const marcarVisiveis = () => setMarcadas((m) => {
    const n = new Map(m);
    if (todasVisiveisMarcadas) dados.linhas.forEach((l) => n.delete(l.id)); else dados.linhas.forEach((l) => n.set(l.id, resumoMarca(l)));
    return n;
  });
  const marcarTodasFiltradas = () => {
    setSelecionandoTodas(true);
    pedir(`/financeiro?${qs}&so_ids=1`).then((r) => setMarcadas(new Map(r.linhas.map((l) => [l.id, l]))))
      .catch((e) => setErro(e.message)).finally(() => setSelecionandoTodas(false));
  };
  const valorMarcado = [...marcadas.values()].reduce((x, l) => x + (l.valor || 0), 0);
  const aposSalvar = (resultado) => {
    const texto = resultado.ok && !['reclassificadas', 'todas'].includes(sel.tratamento)
      ? `${resultado.texto} Saíram desta lista; para vê-las, use a situação “Reclassificadas”.`
      : resultado.texto;
    setJanela(null); setMarcadas(new Map()); setAviso({ ...resultado, texto, relatorio: resultado.ok }); setRecarga((x) => x + 1);
  };
  const alternar = (campo, valor) => setSel((a) => ({ ...a, [campo]: a[campo] === valor ? '' : valor }));
  const alternarVarios = (campo, valor) => setSel((a) => ({ ...a, [campo]: a[campo].includes(valor) ? a[campo].filter((x) => x !== valor) : [...a[campo], valor] }));
  const contaNome = (id) => filtros?.contas?.find((c) => String(c.id) === String(id))?.nome || id;
  const opcoesConta = (filtros?.contas || []).map((c) => ({ id: String(c.id), nome: c.nome,
    detalhe: [c.fazenda, [c.agencia, c.conta].filter(Boolean).join(' / '), c.ativa ? '' : 'inativa'].filter(Boolean).join(' · ') }));
  const opcoesValid = (filtros?.validacoes || []).map((v) => ({ id: v.id, nome: v.nome }));
  // pessoas (fornecedores e clientes) da safra, agrupadas como em Compras (mesmo CNPJ/CPF ou nome); guardadas para a lista
  // não sumir quando o próprio filtro de pessoa reduz as linhas
  const [pessoas, setPessoas] = useState([]);
  useEffect(() => { if (dados?.pessoas?.length) setPessoas(dados.pessoas); }, [dados?.pessoas]);
  useEffect(() => { setPessoas([]); }, [sel.safra]);
  const opcoesPessoa = useMemo(() => pessoas.map((g) => ({
    id: g.id, nome: g.nome, termos: `${g.nomes.join(' ')} ${g.docs.join(' ')} ${g.docs.map((d) => d.replace(/\D/g, '')).join(' ')}`,
    detalhe: [g.docs.slice(0, 2).join(', ') + (g.docs.length > 2 ? ` +${g.docs.length - 2}` : ''),
      g.nomes.length > 1 ? `${g.nomes.length} nomes agrupados` : '', `${g.notas} ${g.notas === 1 ? 'parcela' : 'parcelas'}`].filter(Boolean).join(' · '),
  })), [pessoas]);
  const nomesDe = (ids, ops) => ops.filter((o) => ids.includes(o.id)).map((o) => o.nome);
  const resumir = (l) => (l.length <= 2 ? l.join(' + ') : `${l.length} selecionados`);
  const faixa = [sel.validacoes.length && resumir(sel.validacoes.map((v) => ROTULO_VALID[v])), sel.contas.length && resumir(sel.contas.map(contaNome)),
    sel.pessoas.length && resumir(nomesDe(sel.pessoas, opcoesPessoa)), sel.documento && `doc. nº ${sel.documento}`, sel.mes && nomeMes(sel.mes)].filter(Boolean).join(' · ');

  return (
    <div style={s.pagina}>
      <TopoTela titulo="Financeiro" descricao="Pagamentos e recebimentos baixados e conciliados na SSCrop, validados pelo período da safra" sync={sync} />
      {erro && <div style={s.erro}>{erro}</div>}

      <Painel titulo="Filtros" semRolagem
        subtitulo="A validação compara a data da baixa de cada parcela com o período da safra: lançamento da safra baixado fora do período, ou baixa no período lançada em outra safra. A busca procura no documento, na pessoa, na conta, nos itens e na observação.">
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 14, flexWrap: 'wrap' }}>
          {CONCILIACAO.map(([id, nome]) => (
            <button key={id} type="button" style={estiloAba(sel.conciliacao === id)} onClick={() => setSel({ ...sel, conciliacao: id })}>{nome}</button>
          ))}
          <span style={{ width: 16 }} />
          {TIPOS.map(([id, nome]) => (
            <button key={id} type="button" style={estiloAba(sel.tipo === id)} onClick={() => setSel({ ...sel, tipo: id })}>{nome}</button>
          ))}
        </div>
        <div style={s.filtros}>
          <label style={s.campo}>
            Safra
            <select style={s.lista} value={sel.safra} onChange={(e) => setSel({ ...sel, safra: e.target.value, mes: '' })}>
              {(filtros?.safras || []).map((x) => <option key={x.id} value={x.id}>{x.nome} ({fmtData(x.data_inicial)} a {fmtData(x.data_final)})</option>)}
            </select>
          </label>
          <SeletorMultiplo rotulo="Conta" plural="contas" pesquisavel placeholder="Nome, banco, agência ou conta"
            opcoes={opcoesConta} marcadas={sel.contas} aoMudar={(contas) => setSel((a) => ({ ...a, contas }))} />
          <SeletorMultiplo rotulo="Pessoa" plural="pessoas" todos="Todas" pesquisavel placeholder="Nome, CNPJ ou CPF"
            opcoes={opcoesPessoa} marcadas={sel.pessoas} aoMudar={(p) => setSel((a) => ({ ...a, pessoas: p }))} />
          <SeletorMultiplo rotulo="Validação" plural="situações" opcoes={opcoesValid} marcadas={sel.validacoes}
            aoMudar={(validacoes) => setSel((a) => ({ ...a, validacoes }))} />
          <label style={s.campo}>
            Nº do documento
            <input style={{ ...s.select, width: 150 }} value={documento} placeholder="Ex.: 12345" onChange={(e) => setDocumento(e.target.value)}
              title="Número do documento (nota, boleto, contrato...); zeros à esquerda e pontuação não importam" />
          </label>
          <label style={s.campo}>
            Busca
            <input style={s.select} value={busca} placeholder="Documento, pessoa, item, observação" onChange={(e) => setBusca(e.target.value)} />
          </label>
        </div>
      </Painel>

      {t && safra && (
        <div style={s.cartoes}>
          <Kpi rotulo="Pagamentos" icone="dinheiro" valor={R0(t.saidas)} nota={`${fmtNum(t.parcelas, 0)} parcelas · ${fmtNum(t.lancamentos, 0)} lançamentos`} />
          <Kpi rotulo="Recebimentos" icone="banco" valor={R0(t.entradas)} nota={`saldo ${R0(t.saldo)}`} corNota={t.saldo >= 0 ? COR.verdeForte : '#c53030'} />
          <Kpi rotulo="Fora do período" icone="calendario" valor={fmtNum(t.fora_do_periodo, 0)}
            nota={`parcelas a revisar · ${safra.nome}: ${fmtData(safra.data_inicial)} a ${fmtData(safra.data_final)}`} corNota={t.fora_do_periodo ? '#b7791f' : COR.verdeForte} />
          <Kpi rotulo="Tratadas no portal" icone="sincronizar" valor={fmtNum((t.reclassificadas || 0) + (t.confirmadas || 0), 0)}
            nota={`${fmtNum(t.reclassificadas || 0, 0)} reclassificadas · ${fmtNum(t.confirmadas || 0, 0)} confirmadas${relatorio
              ? ` · ${fmtNum(relatorio.resumo.find((x) => x.situacao === 'pendente')?.lancamentos || 0, 0)} lançamentos a ajustar na SSCrop` : ''}`}
            corNota={AZUL.texto} />
          <Kpi rotulo="Baixadas sem conciliar" icone="relogio" valor={fmtNum(t.nao_conciliadas.parcelas, 0)} nota={R0(t.nao_conciliadas.valor)}
            corNota={t.nao_conciliadas.parcelas ? '#b7791f' : COR.verdeForte} />
        </div>
      )}

      <FaixaFiltro texto={faixa} nota="filtro" aoLimpar={() => { setDocumento(''); setSel((a) => ({ ...a, validacoes: [], contas: [], pessoas: [], documento: '', mes: '' })); }} />

      {dados?.validacao && (
        <Painel titulo={`Validação da ${safra?.nome || 'safra'} pelo período`}
          subtitulo={`Período: ${fmtData(safra?.data_inicial)} a ${fmtData(safra?.data_final)}. Clique numa linha para filtrar.`}>
          <table style={s.tabela}>
            <thead><tr>
              <th style={s.th}>Situação</th><th style={{ ...s.th, ...s.num }}>Parcelas</th>
              <th style={{ ...s.th, ...s.num }}>Pagamentos</th><th style={{ ...s.th, ...s.num }}>Recebimentos</th>
            </tr></thead>
            <tbody>
              {dados.validacao.filter((v) => v.parcelas).map((v) => (
                <tr key={v.validacao} style={sel.validacoes.includes(v.validacao) ? { background: COR.verdeClaro } : undefined}>
                  <td style={s.td}>
                    <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 5, background: COR_VALID[v.validacao], marginRight: 8 }} />
                    <Filtravel ativo={sel.validacoes.includes(v.validacao)} aoClicar={() => alternarVarios('validacoes', v.validacao)} titulo="Filtrar">{v.nome}</Filtravel>
                  </td>
                  <td style={{ ...s.td, ...s.num }}>{fmtNum(v.parcelas, 0)}</td>
                  <td style={{ ...s.td, ...s.num }}>{R0(v.saidas)}</td>
                  <td style={{ ...s.td, ...s.num }}>{R0(v.entradas)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Painel>
      )}

      {dados && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: 20 }}>
          <Painel titulo="Por mês da baixa" subtitulo="Clique no mês para filtrar.">
            <ResumoTabela linhas={dados.meses} nome={(x) => nomeMes(x.chave)} ativo={(x) => sel.mes === x.chave} aoClicar={(x) => alternar('mes', x.chave)} />
          </Painel>
          <Painel titulo="Por conta" subtitulo="Clique na conta para filtrar.">
            <ResumoTabela linhas={dados.contas} nome={(x) => x.chave} ativo={(x) => sel.contas.some((id) => contaNome(id) === x.chave)}
              aoClicar={(x) => { const c = filtros?.contas?.find((k) => k.nome === x.chave); if (c) alternarVarios('contas', String(c.id)); }} />
          </Painel>
        </div>
      )}

      {dados?.categorias?.length > 0 && <Categorias lista={dados.categorias} aoBuscar={(c) => setBusca(c)} />}

      {aviso && (
        <div role="status" style={{ ...s.painel, padding: '14px 20px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
          background: aviso.ok ? AZUL.fundo : '#fff1dc', borderColor: aviso.ok ? '#c9d8f5' : '#f3d9a9', position: 'sticky', top: 8, zIndex: 3 }}>
          <span style={{ fontSize: 14, color: aviso.ok ? AZUL.texto : '#9a5800', flex: 1 }}>{aviso.texto}</span>
          {aviso.desfazer && (
            <button type="button" style={{ ...s.botaoSec, padding: '4px 12px', fontSize: 12 }} onClick={aviso.desfazer}>Desfazer</button>
          )}
          {aviso.relatorio && (
            <button type="button" style={{ ...s.botaoSec, padding: '4px 12px', fontSize: 12 }}
              onClick={() => document.getElementById('relatorio-reclassificacao')?.scrollIntoView({ behavior: 'smooth' })}>Ver no relatório</button>
          )}
          <button type="button" style={{ ...s.botaoSec, padding: '4px 12px', fontSize: 12 }} onClick={() => setAviso(null)}>Fechar</button>
        </div>
      )}

      {dados && (
        <Painel titulo="Lançamentos baixados"
          subtitulo={`${fmtNum(dados.total_linhas, 0)} parcelas, da baixa mais recente para a mais antiga. Situação: não confirmadas = fora do período e ainda sem tratamento (o que falta tratar); as do período, as confirmadas e as reclassificadas ficam nas outras situações e continuam nos totais. Clique na linha para ver os itens e a observação.`}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
            <span style={{ ...s.campo, flexDirection: 'row', marginRight: 4 }}>Situação</span>
            {TRATAMENTOS.map(([id, nome, chave]) => (
              <button key={id || 'pendentes'} type="button" style={estiloAba(sel.tratamento === id)} onClick={() => setSel((a) => ({ ...a, tratamento: id }))}>
                {nome} · {fmtNum(dados.tratamentos?.[chave] ?? 0, 0)}
              </button>
            ))}
          </div>
          {podeReclassificar && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '10px 14px', marginBottom: 12, borderRadius: 12,
              background: marcadas.size ? AZUL.fundo : COR.fundo, position: 'sticky', top: 0, zIndex: 2 }}>
              {marcadas.size ? (
                <>
                  <strong style={{ color: AZUL.texto }}>{fmtNum(marcadas.size, 0)} {marcadas.size === 1 ? 'parcela selecionada' : 'parcelas selecionadas'}</strong>
                  <span style={s.aviso}>{R(valorMarcado)}</span>
                  <button type="button" style={{ ...s.botao, padding: '6px 14px', fontSize: 13 }} onClick={() => setJanela({ parcelas: [...marcadas.values()], lancamentos: null })}>
                    Reclassificar safra…
                  </button>
                  <button type="button" style={{ ...s.botao, padding: '6px 14px', fontSize: 13, background: COR_VALID.confirmada, borderColor: COR_VALID.confirmada }}
                    disabled={!marcadasPendentes.length} onClick={() => confirmar(marcadasPendentes)}
                    title="A safra que está na SSCrop está certa, mesmo com a baixa fora do período: sai da lista de pendências">
                    ✓ Confirmar safra{marcadasPendentes.length !== marcadas.size ? ` (${fmtNum(marcadasPendentes.length, 0)} fora do período)` : ''}
                  </button>
                  {marcadasConfirmadas.length > 0 && (
                    <button type="button" style={{ ...s.botaoSec, padding: '6px 14px', fontSize: 13 }}
                      onClick={() => desfazerVarias('/financeiro/confirmar/desfazer', marcadasConfirmadas, 'Confirmação')}>
                      Desfazer confirmação ({fmtNum(marcadasConfirmadas.length, 0)})
                    </button>
                  )}
                  {marcadasReclass.length > 0 && (
                    <button type="button" style={{ ...s.botaoSec, padding: '6px 14px', fontSize: 13 }}
                      onClick={() => desfazerVarias('/financeiro/reclassificar/desfazer', marcadasReclass, 'Reclassificação')}>
                      Desfazer reclassificação ({fmtNum(marcadasReclass.length, 0)})
                    </button>
                  )}
                  <button type="button" style={{ ...s.botaoSec, padding: '6px 14px', fontSize: 13 }} onClick={() => setMarcadas(new Map())}>Limpar seleção</button>
                </>
              ) : (
                <span style={s.aviso}>Marque as parcelas (☐) para reclassificar a safra ou confirmar que ela está certa. O portal não altera a SSCrop: a reclassificação vai para o relatório de ajuste.</span>
              )}
              {dados.total_linhas > dados.linhas.length && marcadas.size < dados.total_linhas && (
                <button type="button" style={{ ...s.botaoSec, padding: '6px 14px', fontSize: 13 }} onClick={marcarTodasFiltradas} disabled={selecionandoTodas}>
                  {selecionandoTodas ? 'Selecionando…' : `Selecionar todas as ${fmtNum(dados.total_linhas, 0)} filtradas`}
                </button>
              )}
            </div>
          )}
          <table style={s.tabela}>
            <thead><tr>
              {podeReclassificar && (
                <th style={{ ...s.th, width: 28 }}>
                  <input type="checkbox" checked={todasVisiveisMarcadas} onChange={marcarVisiveis} title="Marcar as parcelas visíveis" style={{ accentColor: COR.verde }} />
                </th>
              )}
              <th style={s.th}>Baixa</th><th style={s.th}>Documento</th><th style={s.th}>Pessoa · o que foi</th><th style={s.th}>Conta</th>
              <th style={s.th}>Safra</th><th style={{ ...s.th, ...s.num }}>Valor</th>
            </tr></thead>
            <tbody>
              {dados.linhas.map((l) => (
                <React.Fragment key={l.id}>
                  <tr onClick={() => setAberta(aberta === l.id ? null : l.id)}
                    style={{ cursor: 'pointer', background: marcadas.has(l.id) ? AZUL.fundo : aberta === l.id ? COR.fundo : undefined }}>
                    {podeReclassificar && (
                      <td style={s.td} onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" checked={marcadas.has(l.id)} onChange={() => marcar(l)} style={{ accentColor: COR.verde }} />
                      </td>
                    )}
                    <td style={{ ...s.td, whiteSpace: 'nowrap' }}>
                      {fmtData(l.data_baixa)}
                      <div style={{ ...s.aviso, fontSize: 11 }}>{l.conciliado ? `conciliada ${fmtData(l.data_conciliacao)}` : 'não conciliada'}</div>
                    </td>
                    <td style={s.td}>
                      {l.documento || '–'}{l.parcela && <span style={s.aviso}> · parc. {l.parcela}</span>}
                      <div style={{ ...s.aviso, fontSize: 11 }}>lançado {fmtData(l.data_lancamento)} · venc. {fmtData(l.vencimento)}{l.nota ? ` · ${l.nota} vinculada` : ''}</div>
                    </td>
                    <td style={{ ...s.td, maxWidth: 380 }}>
                      <div style={{ fontWeight: 600 }} onClick={(e) => e.stopPropagation()}>
                        <Filtravel ativo={sel.pessoas.includes(l.pessoa_grupo)} aoClicar={l.pessoa_grupo ? () => alternarVarios('pessoas', l.pessoa_grupo) : undefined}
                          titulo={`Filtrar por ${l.pessoa}`}>{l.pessoa || '–'}</Filtravel>
                      </div>
                      <div style={{ ...s.aviso, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={l.observacao || ''}>
                        {[l.categoria, l.descricao].filter(Boolean).join(' › ') || l.observacao || '–'}
                      </div>
                    </td>
                    <td style={{ ...s.td, fontSize: 13 }}>{l.conta || '–'}{l.forma_pagamento && <div style={{ ...s.aviso, fontSize: 11 }}>{l.forma_pagamento}</div>}</td>
                    <td style={{ ...s.td, fontSize: 13, whiteSpace: 'nowrap' }}>
                      {l.safra || 'sem safra'}
                      <div style={{ fontSize: 11, fontWeight: 600, color: COR_VALID[l.validacao] }}
                        title={l.confirmacao ? `Confirmada${l.confirmacao.por ? ` por ${l.confirmacao.por}` : ''}${l.confirmacao.em ? ` em ${fmtData(l.confirmacao.em.slice(0, 10))}` : ''}` : undefined}>
                        {['ok', 'confirmada'].includes(l.validacao) ? '✓ ' : l.validacao === 'reclassificada' ? '↪ ' : '⚠ '}{ROTULO_VALID[l.validacao]}
                      </div>
                      {podeReclassificar && PENDENTE.includes(l.validacao) && (
                        <button type="button" onClick={(e) => { e.stopPropagation(); confirmar([resumoMarca(l)]); }}
                          title="A safra da SSCrop está certa, mesmo com a baixa fora do período"
                          style={{ marginTop: 4, fontSize: 11, fontWeight: 700, color: COR_VALID.confirmada, background: '#e6fffa', border: '1px solid #b2f5ea',
                            borderRadius: 999, padding: '2px 10px', cursor: 'pointer' }}>
                          ✓ Confirmar
                        </button>
                      )}
                      {l.reclassificacao && (
                        <div style={{ fontSize: 11, color: AZUL.texto }} title={l.reclassificacao.motivo || ''}>
                          na SSCrop: {l.safra_sscrop || 'sem safra'}
                          {l.reclassificacao.ajustada_na_sscrop ? ' · ajustada' : ' · a ajustar'}
                        </div>
                      )}
                      {!l.reclassificacao && l.sugestao && (
                        <div style={{ fontSize: 11, color: COR.suave }}>sugerida: {l.sugestao.nome}{l.sugestao.aproximada ? ' (aprox.)' : ''}</div>
                      )}
                    </td>
                    <td style={{ ...s.td, ...s.num, fontWeight: 700, whiteSpace: 'nowrap', color: l.tipo === 'entrada' ? COR.verdeForte : COR.texto }}>
                      {l.tipo === 'entrada' ? '+' : '−'} {R(l.valor)}
                    </td>
                  </tr>
                  {aberta === l.id && (
                    <tr><td colSpan={podeReclassificar ? 7 : 6} style={{ ...s.td, background: COR.fundo, paddingLeft: 24 }}>
                      {podeReclassificar && (
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
                          <button type="button" style={{ ...s.botao, padding: '6px 14px', fontSize: 13 }} onClick={() => setJanela({ parcelas: [resumoMarca(l)], lancamentos: null })}>
                            Reclassificar esta parcela…
                          </button>
                          <button type="button" style={{ ...s.botaoSec, padding: '6px 14px', fontSize: 13 }}
                            onClick={() => setJanela({ parcelas: [resumoMarca(l)], lancamentos: [l.lancamento_id] })}>
                            Reclassificar o lançamento inteiro…
                          </button>
                          {PENDENTE.includes(l.validacao) && (
                            <button type="button" style={{ ...s.botao, padding: '6px 14px', fontSize: 13, background: COR_VALID.confirmada, borderColor: COR_VALID.confirmada }}
                              onClick={() => confirmar([resumoMarca(l)])}>✓ Confirmar a safra {l.safra_sscrop || ''}</button>
                          )}
                          {l.confirmacao && (
                            <button type="button" style={{ ...s.botaoSec, padding: '6px 14px', fontSize: 13 }}
                              onClick={() => pedir('/financeiro/confirmar/desfazer', { method: 'POST', body: JSON.stringify({ parcelas: [l.id] }) })
                                .then(() => setRecarga((x) => x + 1)).catch((e) => setErro(e.message))}>
                              Desfazer confirmação
                            </button>
                          )}
                          {l.reclassificacao && (
                            <button type="button" style={{ ...s.botaoSec, padding: '6px 14px', fontSize: 13 }}
                              onClick={() => pedir('/financeiro/reclassificar/desfazer', { method: 'POST', body: JSON.stringify({ parcelas: [l.id] }) })
                                .then(() => setRecarga((x) => x + 1)).catch((e) => setErro(e.message))}>
                              Desfazer reclassificação
                            </button>
                          )}
                          {l.reclassificacao && (
                            <span style={{ ...s.aviso, fontSize: 12 }}>
                              Reclassificada para <strong>{l.reclassificacao.safra}</strong>{l.reclassificacao.por ? ` por ${l.reclassificacao.por}` : ''}
                              {l.reclassificacao.em ? ` em ${fmtData(l.reclassificacao.em.slice(0, 10))}` : ''}{l.reclassificacao.motivo ? ` · ${l.reclassificacao.motivo}` : ''}
                            </span>
                          )}
                        </div>
                      )}
                      {l.itens.length > 0 && (
                        <table style={{ ...s.tabela, marginBottom: 8 }}>
                          <thead><tr><th style={s.th}>Item (categoria › tipo)</th><th style={{ ...s.th, ...s.num }}>Qtd.</th><th style={{ ...s.th, ...s.num }}>Valor nesta parcela</th></tr></thead>
                          <tbody>{l.itens.map((i, k) => (
                            <tr key={k}><td style={{ ...s.td, fontSize: 13 }}>{[i.categoria, i.tipo].filter(Boolean).join(' › ') || '–'}</td>
                              <td style={{ ...s.td, ...s.num, fontSize: 13 }}>{fmtNum(i.quantidade, 2)}</td>
                              <td style={{ ...s.td, ...s.num, fontSize: 13 }}>{R(i.valor)}</td></tr>
                          ))}</tbody>
                        </table>
                      )}
                      {l.observacao && <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}><strong>Observação:</strong> {l.observacao}</div>}
                      <div style={{ ...s.aviso, fontSize: 12, marginTop: 6 }}>
                        {[l.fazenda, l.pessoa_doc && `doc. ${l.pessoa_doc}`, `lançamento ${l.lancamento_id}`, `safra na SSCrop: ${l.safra_sscrop || 'sem safra'}`].filter(Boolean).join(' · ')}
                      </div>
                    </td></tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
          {dados.linhas.length < dados.total_linhas && (
            <button type="button" style={{ ...estiloAba(false), marginTop: 12 }} onClick={() => setQtd(dados.linhas.length + PAGINA)}>
              Ver mais ({fmtNum(dados.total_linhas - dados.linhas.length, 0)} restantes)
            </button>
          )}
        </Painel>
      )}

      {safra && (
        <RegraPeriodo safra={safra} recarga={recarga} pode={podeReclassificar} aoErro={setErro}
          aoAplicar={(texto) => { setAviso({ ok: true, texto, relatorio: true }); setRecarga((x) => x + 1); }} />
      )}

      <div id="relatorio-reclassificacao" />
      {relatorio && relatorio.lancamentos.length > 0 && (
        <RelatorioReclassificacao relatorio={relatorio} pode={podeReclassificar} aoMudar={() => setRecarga((x) => x + 1)} aoErro={setErro} />
      )}

      {janela && (
        <JanelaReclassificar janela={janela} safras={filtros?.safras || []} aoFechar={() => setJanela(null)} aoSalvar={aposSalvar} />
      )}
    </div>
  );
}

/**
 * Janela de reclassificar: a safra correta (uma para todas, ou a sugerida pela data da baixa de cada parcela), o
 * alcance (as parcelas escolhidas ou os lançamentos inteiros) e o motivo, que vai para o relatório de ajuste na SSCrop.
 */
function JanelaReclassificar({ janela, safras, aoFechar, aoSalvar }) {
  const parcelas = janela.parcelas;
  const sugestoes = [...new Map(parcelas.filter((p) => p.sugestao).map((p) => [p.sugestao.id, p.sugestao])).values()];
  const [modo, setModo] = useState(sugestoes.length > 1 ? 'sugerida' : 'uma');
  const [safraId, setSafraId] = useState(String(sugestoes[0]?.id || ''));
  const [inteiro, setInteiro] = useState(Boolean(janela.lancamentos));
  const [motivo, setMotivo] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const lancamentos = [...new Set(parcelas.map((p) => p.lancamento_id))];
  const semSugestao = parcelas.filter((p) => !p.sugestao).length;
  const valor = parcelas.reduce((x, p) => x + (p.valor || 0), 0);
  const ordenadas = [...safras].sort((a, b) => String(b.data_inicial).localeCompare(String(a.data_inicial)));

  const salvar = async () => {
    setSalvando(true); setErro('');
    try {
      // uma chamada por safra: a mesma para todas, ou cada grupo de parcelas com a sua safra sugerida
      const grupos = modo === 'uma'
        ? [[safraId, parcelas]]
        : [...parcelas.filter((p) => p.sugestao).reduce((m, p) => m.set(String(p.sugestao.id), [...(m.get(String(p.sugestao.id)) || []), p]), new Map())];
      if (modo === 'uma' && !safraId) throw new Error('Escolha a safra correta.');
      let gravadas = 0; let desfeitas = 0; const nomes = [];
      for (const [id, ps] of grupos) {
        const corpo = inteiro
          ? { lancamentos: [...new Set(ps.map((p) => p.lancamento_id))], safra_id: id, motivo }
          : { parcelas: ps.map((p) => p.id), safra_id: id, motivo };
        // eslint-disable-next-line no-await-in-loop
        const r = await pedir('/financeiro/reclassificar', { method: 'POST', body: JSON.stringify(corpo) });
        gravadas += r.gravadas || 0; desfeitas += r.desfeitas || 0;
        if (r.gravadas) nomes.push(r.safra?.nome);
      }
      const pl = (n) => `${fmtNum(n, 0)} ${n === 1 ? 'parcela' : 'parcelas'}`;
      const partes = [];
      if (gravadas) partes.push(`✓ ${pl(gravadas)} ${gravadas === 1 ? 'reclassificada' : 'reclassificadas'} para ${nomes.join(', ')}. Entraram no relatório de ajuste no fim da tela.`);
      if (desfeitas) partes.push(`${pl(desfeitas)} já ${desfeitas === 1 ? 'estava' : 'estavam'} nessa safra na SSCrop: nada a reclassificar${desfeitas ? ' (a reclassificação anterior, se havia, foi desfeita)' : ''}.`);
      if (modo === 'sugerida' && semSugestao) partes.push(`${pl(semSugestao)} sem safra sugerida ${semSugestao === 1 ? 'ficou' : 'ficaram'} como ${semSugestao === 1 ? 'estava' : 'estavam'}.`);
      aoSalvar({ ok: gravadas > 0, texto: partes.join(' ') || 'Nada foi alterado.' });
    } catch (e) {
      setErro(e.message);
      setSalvando(false);
    }
  };

  const fundo = { position: 'fixed', inset: 0, background: 'rgba(20,30,20,.35)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 };
  const caixa = { ...s.painel, width: 560, maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', margin: 0 };
  const opcao = { display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 14, cursor: 'pointer', margin: '6px 0', accentColor: COR.verde };
  return (
    <div style={fundo} onMouseDown={(e) => { if (e.target === e.currentTarget) aoFechar(); }}>
      <div style={caixa} role="dialog" aria-label="Reclassificar safra">
        <h3 style={{ ...s.secao, marginBottom: 4 }}>Reclassificar safra</h3>
        <div style={{ ...s.aviso, marginBottom: 16 }}>
          {fmtNum(parcelas.length, 0)} {parcelas.length === 1 ? 'parcela' : 'parcelas'} de {fmtNum(lancamentos.length, 0)} {lancamentos.length === 1 ? 'lançamento' : 'lançamentos'} · {R(valor)}.
          {' '}O portal não altera a SSCrop: a safra correta passa a valer aqui e entra no relatório para ajustar lá.
        </div>

        <div style={{ ...s.campo, marginBottom: 6 }}>Safra correta</div>
        {sugestoes.length > 0 && (
          <label style={opcao}>
            <input type="radio" checked={modo === 'sugerida'} onChange={() => setModo('sugerida')} />
            <span>
              A sugerida pela data da baixa de cada parcela
              <span style={{ display: 'block', fontSize: 12, color: COR.suave }}>
                {sugestoes.map((x) => `${x.nome}${x.aproximada ? ' (aprox.: baixa na entressafra)' : ''}`).join(', ')}
                {semSugestao ? ` · ${semSugestao} sem sugestão ficam como estão` : ''}
              </span>
            </span>
          </label>
        )}
        <label style={opcao}>
          <input type="radio" checked={modo === 'uma'} onChange={() => setModo('uma')} />
          <span style={{ flex: 1 }}>
            A mesma safra para todas
            <select style={{ ...s.lista, width: '100%', marginTop: 6 }} value={safraId} onChange={(e) => { setSafraId(e.target.value); setModo('uma'); }}>
              <option value="">Escolha…</option>
              {ordenadas.map((x) => <option key={x.id} value={x.id}>{x.nome} ({fmtData(x.data_inicial)} a {fmtData(x.data_final)})</option>)}
            </select>
          </span>
        </label>

        <div style={{ ...s.campo, margin: '16px 0 6px' }}>Alcance</div>
        <label style={opcao}>
          <input type="radio" checked={!inteiro} onChange={() => setInteiro(false)} />
          <span>Só {parcelas.length === 1 ? 'esta parcela' : `as ${fmtNum(parcelas.length, 0)} parcelas escolhidas`}
            <span style={{ display: 'block', fontSize: 12, color: COR.suave }}>Se o lançamento tem outras parcelas, o relatório pede para dividir o lançamento na SSCrop.</span>
          </span>
        </label>
        <label style={opcao}>
          <input type="radio" checked={inteiro} onChange={() => setInteiro(true)} />
          <span>{lancamentos.length === 1 ? 'O lançamento inteiro' : `Os ${fmtNum(lancamentos.length, 0)} lançamentos inteiros`} (todas as parcelas, baixadas ou não)
            <span style={{ display: 'block', fontSize: 12, color: COR.suave }}>Na SSCrop basta alterar a safra do lançamento.</span>
          </span>
        </label>

        <div style={{ ...s.campo, margin: '16px 0 6px' }}>Motivo</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
          {MOTIVOS.map((m) => (
            <button key={m} type="button" style={{ ...estiloAba(motivo === m), padding: '4px 10px', fontSize: 12 }} onClick={() => setMotivo(m)}>{m}</button>
          ))}
        </div>
        <textarea style={{ ...s.select, width: '100%', height: 64, lineHeight: 1.4, padding: 10, resize: 'vertical' }} value={motivo} maxLength={500}
          placeholder="Por que a safra está errada (vai para o relatório)" onChange={(e) => setMotivo(e.target.value)} />

        {erro && <div style={{ ...s.erro, marginTop: 12 }}>{erro}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button type="button" style={s.botaoSec} onClick={aoFechar} disabled={salvando}>Cancelar</button>
          <button type="button" style={s.botao} onClick={salvar} disabled={salvando || (modo === 'uma' && !safraId)}>
            {salvando ? 'Salvando…' : 'Reclassificar'}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Regra de safra pelo período: o que não é compra de fazenda, commodity ou frete de produção vai para a safra do
 * período da baixa (server/regraSafra.js). Prévia (não grava) e os botões de aplicar e desfazer.
 */
function RegraPeriodo({ safra, recarga, pode, aoErro, aoAplicar }) {
  const [d, setD] = useState(null);
  const [aberto, setAberto] = useState(false);
  const [rodando, setRodando] = useState(false);
  useEffect(() => {
    let valida = true;
    pedir(`/financeiro/regra-periodo?safra=${safra.id}`).then((r) => valida && setD(r)).catch(() => valida && setD(null));
    return () => { valida = false; };
  }, [safra.id, recarga]);
  if (!d) return null;
  const executar = (caminho, texto) => {
    setRodando(true);
    pedir(caminho, { method: 'POST', body: JSON.stringify({ safra: safra.id }) })
      .then((r) => aoAplicar(texto(r))).catch((e) => aoErro(e.message)).finally(() => setRodando(false));
  };
  const tabela = (lista) => (
    <table style={s.tabela}><tbody>
      {lista.map((x) => (
        <tr key={x.chave}>
          <td style={{ ...s.td, fontSize: 13 }}>{x.chave}</td>
          <td style={{ ...s.td, ...s.num, fontSize: 13 }}>{fmtNum(x.parcelas, 0)}</td>
          <td style={{ ...s.td, ...s.num, fontSize: 13 }}>{R0(x.valor)}</td>
        </tr>
      ))}
    </tbody></table>
  );
  return (
    <Painel titulo="Regra de safra pelo período"
      subtitulo={`O que não é compra de fazenda (terra), commodity ou frete de produção vai para a safra do período da baixa. Vale para as parcelas da ${safra.nome}; as que você já confirmou ou reclassificou não mudam. Grava como reclassificação (“Regra por período”): entra no relatório de ajuste e pode ser desfeita.`}
      acoes={(
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={estiloAba(aberto)} onClick={() => setAberto(!aberto)}>{aberto ? 'Fechar detalhes' : 'Ver detalhes'}</button>
          {pode && d.parcelas > 0 && (
            <button type="button" style={s.botao} disabled={rodando}
              onClick={() => executar('/financeiro/regra-periodo/aplicar', (r) => `✓ Regra aplicada: ${fmtNum(r.gravadas, 0)} parcelas de ${fmtNum(r.lancamentos, 0)} lançamentos foram para a safra do período da baixa. Estão em “Reclassificadas” e no relatório de ajuste.${r.entre_safras ? ` ${fmtNum(r.entre_safras, 0)} com baixa fora de qualquer safra ficaram para você decidir.` : ''}`)}>
              {rodando ? 'Aplicando…' : `Aplicar regra (${fmtNum(d.parcelas, 0)} parcelas)`}
            </button>
          )}
          {pode && d.aplicadas > 0 && (
            <button type="button" style={s.botaoSec} disabled={rodando}
              onClick={() => executar('/financeiro/regra-periodo/desfazer', (r) => `Regra desfeita: ${fmtNum(r.desfeitas, 0)} parcelas voltaram para a safra da SSCrop.`)}>
              Desfazer regra ({fmtNum(d.aplicadas, 0)})
            </button>
          )}
        </div>
      )}>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13 }}>
        <span style={{ ...s.etiqueta('previsto'), padding: '4px 10px', borderRadius: 999 }}>
          {d.parcelas ? `A aplicar: ${fmtNum(d.parcelas, 0)} parcelas · ${fmtNum(d.lancamentos, 0)} lançamentos · ${R0(d.valor)}` : 'Nada a aplicar'}
        </span>
        {d.aplicadas > 0 && <span style={{ ...s.etiqueta('plantado'), padding: '4px 10px', borderRadius: 999 }}>Já aplicadas: {fmtNum(d.aplicadas, 0)}</span>}
        <span style={{ ...s.etiqueta('sem plantio'), padding: '4px 10px', borderRadius: 999 }}>Ficam na safra do lançamento: {fmtNum(d.ficam, 0)}</span>
        {d.entre_safras > 0 && <span style={{ ...s.etiqueta('parcial'), padding: '4px 10px', borderRadius: 999 }}>Baixa sem safra (decidir): {fmtNum(d.entre_safras, 0)} · {R0(d.entre_safras_valor)}</span>}
        {d.suspeitas > 0 && <span style={{ ...s.etiqueta('parcial'), padding: '4px 10px', borderRadius: 999 }}>Data suspeita (decidir): {fmtNum(d.suspeitas, 0)}</span>}
      </div>
      {aberto && (
        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 13, marginBottom: 4 }}><strong>Ficam na safra do lançamento:</strong> {d.descricao.ficam}.</div>
          <div style={{ fontSize: 13, marginBottom: 12 }}><strong>Vão pelo período da baixa:</strong> {d.descricao.movem}.</div>
          {d.parcelas > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 20 }}>
              <div><div style={{ ...s.campo, marginBottom: 6 }}>Por safra (lançamento → período)</div>{tabela(d.por_safra)}</div>
              <div><div style={{ ...s.campo, marginBottom: 6 }}>Por categoria</div>{tabela(d.por_categoria)}</div>
            </div>
          )}
        </div>
      )}
    </Painel>
  );
}

/**
 * Relatório para ajustar na SSCrop: por lançamento, a safra que está lá, a correta e a ação (alterar a safra do
 * lançamento, ou dividir o lançamento quando só parte das parcelas muda). Marcar como ajustado quando feito na SSCrop;
 * a sincronização confere sozinha quando o lançamento já aparece na safra nova.
 */
function RelatorioReclassificacao({ relatorio, pode, aoMudar, aoErro }) {
  const [situacao, setSituacao] = useState('pendente');
  const [ver, setVer] = useState(30);
  const lista = relatorio.lancamentos.filter((l) => !situacao || l.situacao === situacao);
  const csv = `/api/sscrop/financeiro/reclassificacoes?formato=csv${situacao ? `&situacao=${situacao}` : ''}`;
  const enviar = (caminho, corpo) => pedir(caminho, { method: 'POST', body: JSON.stringify(corpo) }).then(aoMudar).catch((e) => aoErro(e.message));
  const etiqueta = (sit) => {
    const [nome, cor, fundo] = SITUACAO_RECLASS[sit] || [sit, COR.suave, COR.trilha];
    return <span style={{ fontSize: 11, fontWeight: 700, color: cor, background: fundo, borderRadius: 999, padding: '2px 8px', whiteSpace: 'nowrap' }}>{nome}</span>;
  };
  return (
    <Painel titulo="Reclassificações para ajustar na SSCrop"
      subtitulo="Por lançamento (na SSCrop a safra é do lançamento): a safra que está lá, a correta e o que fazer. Baixe a planilha para ajustar e marque como ajustado; quando a sincronização encontra o lançamento já na safra nova, ele passa sozinho para “conferida”."
      acoes={<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <a href={csv} style={{ ...estiloAba(false), textDecoration: 'none' }}>Baixar relatório (CSV)</a>
        <a href={csv.replace('formato=csv', 'formato=importacao')} style={{ ...estiloAba(false), textDecoration: 'none' }}
          title="Só IDs: acao (alterar = trocar a safra do lançamento inteiro; dividir = ajuste manual, por parcela), lancamento_id, parcela_id, safra_atual_id, safra_nova_id, valor">Baixar para importação (CSV)</a>
      </div>}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {relatorio.resumo.map((r) => (
          <button key={r.situacao} type="button" style={estiloAba(situacao === r.situacao)} onClick={() => { setSituacao(r.situacao); setVer(30); }}>
            {SITUACAO_RECLASS[r.situacao][0]} · {fmtNum(r.lancamentos, 0)}
          </button>
        ))}
        <button type="button" style={estiloAba(!situacao)} onClick={() => { setSituacao(''); setVer(30); }}>Todas · {fmtNum(relatorio.lancamentos.length, 0)}</button>
      </div>
      {lista.length === 0 ? <div style={s.aviso}>Nenhum lançamento nesta situação.</div> : (
        <table style={s.tabela}>
          <thead><tr>
            <th style={s.th}>Lançamento</th><th style={s.th}>Safra na SSCrop → correta</th><th style={s.th}>O que fazer na SSCrop</th>
            <th style={{ ...s.th, ...s.num }}>Valor</th><th style={s.th}>Situação</th>{pode && <th style={s.th} />}
          </tr></thead>
          <tbody>
            {lista.slice(0, ver).map((l) => {
              const ids = l.parcelas.map((p) => p.parcela_id);
              const novas = [...new Set(l.parcelas.map((p) => p.safra_nova))].join(', ');
              const motivos = [...new Set(l.parcelas.map((p) => p.motivo).filter(Boolean))].join('; ');
              return (
                <tr key={l.lancamento_id}>
                  <td style={{ ...s.td, fontSize: 13, maxWidth: 280 }}>
                    <strong>{l.documento || `lançamento ${l.lancamento_id}`}</strong>
                    <div style={{ ...s.aviso, fontSize: 11 }}>{[l.pessoa, l.tipo, `nº ${l.lancamento_id} na SSCrop`].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td style={{ ...s.td, fontSize: 13, whiteSpace: 'nowrap' }}>
                    {l.safra_sscrop || 'sem safra'} → <strong>{novas}</strong>
                    <div style={{ ...s.aviso, fontSize: 11 }}>{l.parcelas.length} de {l.parcelas_lancamento} parcelas</div>
                  </td>
                  <td style={{ ...s.td, fontSize: 12, maxWidth: 380 }}>
                    {l.acao}
                    {motivos && <div style={{ ...s.aviso, fontSize: 11 }}>Motivo: {motivos}</div>}
                  </td>
                  <td style={{ ...s.td, ...s.num, fontSize: 13 }}>{R(l.valor)}</td>
                  <td style={s.td}>{etiqueta(l.situacao)}</td>
                  {pode && (
                    <td style={{ ...s.td, whiteSpace: 'nowrap' }}>
                      {l.situacao === 'pendente' && (
                        <button type="button" style={{ ...s.botao, padding: '4px 10px', fontSize: 12 }}
                          onClick={() => enviar('/financeiro/reclassificacoes/ajustada', { parcelas: ids, ajustada: true })}>Marcar ajustado</button>
                      )}
                      {l.situacao === 'ajustada' && (
                        <button type="button" style={{ ...s.botaoSec, padding: '4px 10px', fontSize: 12 }}
                          onClick={() => enviar('/financeiro/reclassificacoes/ajustada', { parcelas: ids, ajustada: false })}>Voltar a pendente</button>
                      )}
                      {' '}
                      {['pendente', 'excluida'].includes(l.situacao) && (
                        <button type="button" style={{ ...s.botaoSec, padding: '4px 10px', fontSize: 12 }}
                          onClick={() => enviar('/financeiro/reclassificar/desfazer', { parcelas: ids })}>Desfazer</button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {lista.length > ver && (
        <button type="button" style={{ ...estiloAba(false), marginTop: 10 }} onClick={() => setVer(ver + 100)}>Ver mais ({fmtNum(lista.length - ver, 0)})</button>
      )}
    </Painel>
  );
}

/** Saídas, entradas e saldo por mês ou por conta. */
function ResumoTabela({ linhas, nome, ativo, aoClicar }) {
  const maior = Math.max(1, ...linhas.map((x) => x.saidas + x.entradas));
  return (
    <table style={s.tabela}>
      <thead><tr>
        <th style={s.th} /><th style={{ ...s.th, ...s.num }}>Pagamentos</th><th style={{ ...s.th, ...s.num }}>Recebimentos</th><th style={{ ...s.th, width: 90 }} />
      </tr></thead>
      <tbody>
        {linhas.map((x) => (
          <tr key={x.chave} style={ativo(x) ? { background: COR.verdeClaro } : undefined}>
            <td style={{ ...s.td, fontSize: 13 }}><Filtravel ativo={ativo(x)} aoClicar={() => aoClicar(x)} titulo="Filtrar">{nome(x)}</Filtravel></td>
            <td style={{ ...s.td, ...s.num, fontSize: 13 }}>{R0(x.saidas)}</td>
            <td style={{ ...s.td, ...s.num, fontSize: 13, color: COR.verdeForte }}>{R0(x.entradas)}</td>
            <td style={s.td}><BarraAndamento pct={((x.saidas + x.entradas) / maior) * 100} altura={6} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** O que foi pago e recebido, pela categoria dos itens dos lançamentos (rateio do valor pago entre os itens). */
function Categorias({ lista, aoBuscar }) {
  const [ver, setVer] = useState(12);
  const saidas = lista.filter((c) => c.tipo === 'saida');
  const entradas = lista.filter((c) => c.tipo === 'entrada');
  const bloco = (titulo, l) => {
    const total = l.reduce((s2, c) => s2 + c.valor, 0) || 1;
    return (
      <div style={{ flex: '1 1 420px' }}>
        <div style={{ ...s.campo, margin: '0 0 6px' }}>{titulo}</div>
        <table style={s.tabela}><tbody>
          {l.slice(0, ver).map((c) => (
            <tr key={c.categoria}>
              <td style={{ ...s.td, fontSize: 13 }}><Filtravel aoClicar={() => aoBuscar(c.categoria)} titulo="Buscar esta categoria">{c.categoria}</Filtravel></td>
              <td style={{ ...s.td, width: 120 }}><BarraAndamento pct={(c.valor / total) * 100} altura={6} /></td>
              <td style={{ ...s.td, ...s.num, fontSize: 13 }}>{R0(c.valor)}</td>
            </tr>
          ))}
        </tbody></table>
      </div>
    );
  };
  return (
    <Painel titulo="O que foi pago e recebido" subtitulo="Pela categoria dos itens dos lançamentos (categoria de despesa/receita da SSCrop). Clique para buscar.">
      <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
        {saidas.length > 0 && bloco('Pagamentos', saidas)}
        {entradas.length > 0 && bloco('Recebimentos', entradas)}
      </div>
      {Math.max(saidas.length, entradas.length) > ver && (
        <button type="button" style={{ ...estiloAba(false), marginTop: 10 }} onClick={() => setVer(999)}>Ver todas as categorias</button>
      )}
    </Painel>
  );
}
