import React, { useEffect, useMemo, useState } from 'react';
import { pedir, fmtData, fmtNum, fmtMoeda, s, estiloAba, COR } from '../comum';
import { Kpi, Painel, TopoTela, SeletorMultiplo, BarraAndamento, useSincronizacao, naUrl, Filtravel, FaixaFiltro } from '../ui';
import GestaoAlgodao from './GestaoAlgodao';
import SimuladorColheita from './SimuladorColheita';
import CotacaoDolar from './CotacaoDolar';
import SimuladorGraos from './SimuladorGraos';

/**
 * Contratos de venda (SSCrop): quanto foi vendido, entregue e falta entregar, por produto e por contrato, e como
 * está o recebimento das parcelas. Filtros na URL: ?tela=contratos&situacao=todos&safra=Safra 26/27&produto=...
 */

const SITUACOES = [['ativos', 'Ativos'], ['finalizados', 'Finalizados'], ['todos', 'Todos']];
/** Algodão em pluma (vendido em @) também em kg, com as toneladas menores embaixo; outros produtos: '–'. */
const toneladas = (unidade, kg) => (unidade === '@' && kg ? (
  <span style={{ whiteSpace: 'nowrap' }}>
    {fmtNum(kg, 0)} kg
    <span style={{ display: 'block', fontSize: 11, color: COR.suave, marginTop: 1 }}>{fmtNum(kg / 1000, 1)} t</span>
  </span>
) : '–');

/** Quantidade em texto, na unidade do produto. */
const qtdTexto = (v, unidade) => (v == null ? '–' : `${fmtNum(v, unidade === 't' ? 1 : 0)} ${unidade}`);
/** Quantidade nas tabelas: produtos em t (caroço) em kg, com as toneladas menores embaixo; os demais na unidade. */
const qtd = (v, unidade) => (v != null && unidade === 't' ? (
  <span style={{ whiteSpace: 'nowrap' }}>
    {fmtNum(v * 1000, 0)} kg
    <span style={{ display: 'block', fontSize: 11, color: COR.suave, fontWeight: 400, marginTop: 1 }}>{fmtNum(v, 1)} t</span>
  </span>
) : qtdTexto(v, unidade));

/** Abas da tela: os contratos de venda, a gestão do algodão (?aba=algodao), a simulação da colheita (?aba=simulacao)
 * a simulação dos grãos (?aba=graos) e a cotação do dólar (?aba=dolar). */
export default function Contratos() {
  const [aba, setAba] = useState(() => (['algodao', 'simulacao', 'graos', 'dolar'].includes(naUrl().get('aba')) ? naUrl().get('aba') : 'contratos'));
  const trocar = (nova) => {
    setAba(nova);
    const u = new URL(window.location.href);
    if (nova !== 'contratos') u.searchParams.set('aba', nova); else u.searchParams.delete('aba');
    window.history.replaceState(null, '', u);
  };
  const abas = (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 18px' }}>
      <button type="button" style={estiloAba(aba === 'contratos')} onClick={() => trocar('contratos')}>Contratos de venda</button>
      <button type="button" style={estiloAba(aba === 'algodao')} onClick={() => trocar('algodao')}>Gestão do algodão</button>
      <button type="button" style={estiloAba(aba === 'simulacao')} onClick={() => trocar('simulacao')}>Simulação da colheita</button>
      <button type="button" style={estiloAba(aba === 'graos')} onClick={() => trocar('graos')}>Simulação dos grãos</button>
      <button type="button" style={estiloAba(aba === 'dolar')} onClick={() => trocar('dolar')}>Cotação do dólar</button>
    </div>
  );
  if (aba === 'simulacao') return <PaginaAlgodao abas={abas} simulacao />;
  if (aba === 'dolar') return <PaginaDolar abas={abas} />;
  if (aba === 'graos') return <PaginaGraos abas={abas} />;
  return aba === 'algodao' ? <PaginaAlgodao abas={abas} /> : <ContratosVenda abas={abas} />;
}

function PaginaAlgodao({ abas, simulacao = false }) {
  const sync = useSincronizacao();
  return (
    <div style={s.pagina}>
      <TopoTela titulo="Contratos de venda" descricao="Contratos × área × produtividade e o casamento das entregas com as compras" sync={sync} />
      {abas}
      {simulacao ? <SimuladorColheita /> : <GestaoAlgodao />}
    </div>
  );
}

function PaginaGraos({ abas }) {
  const sync = useSincronizacao();
  return (
    <div style={s.pagina}>
      <TopoTela titulo="Contratos de venda" descricao="Simulação da colheita dos grãos: talhões, máquinas, transporte, armazéns e contratos" sync={sync} />
      {abas}
      <SimuladorGraos />
    </div>
  );
}

function PaginaDolar({ abas }) {
  const sync = useSincronizacao();
  return (
    <div style={s.pagina}>
      <TopoTela titulo="Contratos de venda" descricao="Cotação do dólar: comercial, PTAX e futuro (B3)" sync={sync} />
      {abas}
      <CotacaoDolar />
    </div>
  );
}

function ContratosVenda({ abas }) {
  const sync = useSincronizacao();
  const [filtros, setFiltros] = useState(null);
  const [sel, setSel] = useState(() => {
    const u = naUrl();
    return {
      situacao: u.get('situacao') || '',
      safras: (u.get('safra') || '').split(',').filter(Boolean),
      fazenda: u.get('fazenda') ?? null,
      produto: u.get('produto') || '',
      busca: u.get('busca') || '',
    };
  });
  const [busca, setBusca] = useState(sel.busca);
  const [dados, setDados] = useState(null);
  const [detalhe, setDetalhe] = useState(null); // contrato aberto no resumo financeiro
  // Filtro por clique (como na Gestão à Vista): { cliente } ou { corretora }, um de cada vez, vale para todos os
  // painéis. Clicar de novo no mesmo item tira o filtro. Produto usa o filtro "Produto" do topo.
  const [foco, setFoco] = useState({});
  const focar = (novo) => setFoco((f) => (Object.keys(novo).every((k) => f[k] === novo[k]) ? {} : { ...novo }));
  // Mudou um filtro do topo: o filtro por clique recomeça (um de cada vez).
  useEffect(() => { setFoco({}); }, [sel.situacao, sel.safras, sel.fazenda, sel.produto]);
  const alternarProduto = (produto) => setSel((a) => ({ ...a, produto: a.produto === produto ? '' : produto }));
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);
  // liberado para entrega: o romaneio, na pesagem de saída, lista só esses contratos como destino
  const liberar = async (c, liberado) => {
    setDados((d) => ({ ...d, contratos: d.contratos.map((x) => (x.id === c.id ? { ...x, liberado_entrega: liberado } : x)) }));
    try { await pedir('/contratos/liberado', { method: 'POST', body: JSON.stringify({ contrato_id: c.id, liberado }) }); } catch (e) {
      setErro(e.message);
      setDados((d) => ({ ...d, contratos: d.contratos.map((x) => (x.id === c.id ? { ...x, liberado_entrega: !liberado } : x)) }));
    }
  };

  // Padrão: contratos ativos da safra atual, da fazenda padrão e do produto da cultura plantada.
  useEffect(() => {
    pedir('/contratos/filtros')
      .then((f) => {
        setFiltros(f);
        // Sem filtro na URL: os padrões do servidor (mesmo critério da tela Lavouras).
        const u = naUrl();
        setSel((a) => ({
          ...a,
          situacao: a.situacao || f.padrao.situacao,
          safras: u.has('safra') ? a.safras : f.padrao.safras || [],
          fazenda: a.fazenda ?? f.padrao.fazenda,
          produto: u.has('produto') ? a.produto : f.padrao.produto || '',
        }));
      })
      .catch((e) => setErro(e.message));
  }, []);

  // A busca espera a pessoa parar de digitar.
  useEffect(() => {
    const t = setTimeout(() => setSel((a) => (a.busca === busca ? a : { ...a, busca })), 300);
    return () => clearTimeout(t);
  }, [busca]);

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    p.set('situacao', sel.situacao || 'ativos');
    if (sel.safras.length) p.set('safra', sel.safras.join(','));
    if (sel.fazenda) p.set('fazenda', sel.fazenda);
    if (sel.produto) p.set('produto', sel.produto);
    if (sel.busca.trim()) p.set('busca', sel.busca.trim());
    if (foco.cliente) p.set('cliente', foco.cliente);
    if (foco.corretora) p.set('corretora', foco.corretora);
    return p.toString();
  }, [sel, foco]);

  useEffect(() => {
    if (!filtros) return undefined;
    let valida = true; // resposta de um filtro antigo é descartada
    setCarregando(true);
    setErro('');
    pedir(`/contratos?${qs}`)
      .then((d) => { if (valida) setDados(d); })
      .catch((e) => { if (valida) setErro(e.message); })
      .finally(() => { if (valida) setCarregando(false); });
    return () => { valida = false; };
  }, [qs, filtros]);

  const t = dados?.totais;
  const variasFazendas = new Set((dados?.contratos || []).map((c) => c.fazenda)).size > 1;
  const temAlgodao = (dados?.contratos || []).some((c) => c.unidade === '@');
  // Sem contrato em dólar nos filtros: nada de dólar na tela (cartões, colunas, conversão).
  const temDolar = Boolean(dados?.totais?.tem_dolar);
  const qtdMoeda = (moeda) => (dados?.contratos || []).filter((c) => c.moeda === moeda).length;
  const proximo = useMemo(() => {
    const hoje = dados?.hoje || '';
    return (dados?.contratos || []).filter((c) => c.proximo_vencimento && c.proximo_vencimento >= hoje)
      .sort((a, b) => a.proximo_vencimento.localeCompare(b.proximo_vencimento))[0] || null;
  }, [dados]);
  const real = t?.valores.find((v) => v.moeda === 'R$');
  const dolar = t?.valores.find((v) => v.moeda === 'US$');

  return (
    <div style={s.pagina}>
      {detalhe && <ResumoFinanceiro c={detalhe} aoFechar={() => setDetalhe(null)} />}
      <TopoTela titulo="Contratos de venda" descricao="Entrega e recebimento dos contratos da SSCrop" sync={sync} />
      {abas}
      {erro && <div style={s.erro}>{erro}</div>}

      <Painel titulo="Filtros" subtitulo="Situação do contrato, safra, fazenda e produto. A busca procura no cliente e no nº do contrato." semRolagem>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 18 }}>
          <span style={{ ...s.campo, marginRight: 6 }}>Situação</span>
          {SITUACOES.map(([id, nome]) => (
            <button key={id} type="button" style={estiloAba((sel.situacao || 'ativos') === id)} onClick={() => setSel({ ...sel, situacao: id })}>{nome}</button>
          ))}
        </div>
        <div style={s.filtros}>
          <SeletorMultiplo rotulo="Safras" plural="safras" opcoes={(filtros?.safras || []).map((x) => ({ id: x, nome: x }))}
            marcadas={sel.safras} aoMudar={(safras) => setSel({ ...sel, safras })} />
          {[
            ['fazenda', 'Fazenda', filtros?.fazendas],
            ['produto', 'Produto', filtros?.produtos],
          ].map(([campo, rotulo, opcoes]) => (
            <label key={campo} style={s.campo}>
              {rotulo}
              <select style={s.lista} value={sel[campo] || ''} onChange={(e) => setSel({ ...sel, [campo]: e.target.value })}>
                <option value="">Todas</option>
                {(opcoes || []).map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </label>
          ))}
          <label style={s.campo}>
            Busca
            <input style={s.select} value={busca} onChange={(e) => setBusca(e.target.value)}
              placeholder="Cliente, contrato ou corretora" title="Cliente, nº do contrato ou corretora (algodão)" />
          </label>
          {carregando && <span style={{ ...s.aviso, lineHeight: '44px' }}>Carregando…</span>}
        </div>
      </Painel>

      <FaixaFiltro aoLimpar={() => setFoco({})} nota="cartões, resumos e contratos mostram só isso."
        texto={foco.cliente ? `cliente ${foco.cliente}` : foco.corretora ? `corretora ${foco.corretora}` : ''} />

      {t && (
        <div style={s.cartoes}>
          <Kpi rotulo="Contratos" valor={t.contratos} icone="contrato"
            nota={sel.situacao === 'todos' ? `${t.ativos} ativos · ${t.finalizados} finalizados`
              : t.a_entregar > 0 ? `${t.a_entregar} com saldo a entregar` : 'Nenhum saldo a entregar'} />
          {(qtdMoeda('R$') > 0 || !temDolar) && (
            <Kpi rotulo="Valor em R$" icone="dinheiro"
              valor={<ValorInteiro v={real?.valor ?? 0} moeda="R$" />}
              nota={qtdMoeda('R$') ? `${qtdMoeda('R$')} ${qtdMoeda('R$') === 1 ? 'contrato' : 'contratos'} em reais` : 'Nenhum contrato em reais'} />
          )}
          {temDolar && (
            <Kpi rotulo="Valor em US$" icone="dinheiro"
              valor={<ValorInteiro v={dolar?.valor ?? 0} moeda="US$" />}
              nota={`${qtdMoeda('US$')} ${qtdMoeda('US$') === 1 ? 'contrato' : 'contratos'} em dólar`} />
          )}
          {temDolar && (
            <Kpi rotulo="Total (R$ + US$)" icone="dinheiro"
              valor={<ValorInteiro v={t.valor_brl} moeda="R$" />}
              nota={<>
                <div style={{ whiteSpace: 'nowrap' }}>≈ {fmtMoeda(t.valor_usd, 'US$', { casas: 0 })}</div>
                <div>{qtdMoeda('R$') ? 'Dólar convertido pela cotação de cada contrato' : 'Uma moeda só: sem conversão'}</div>
              </>} />
          )}
          <Kpi rotulo="Baixado no financeiro" icone="dinheiro"
            valor={<ValorInteiro v={t.baixado_brl} moeda="R$" />}
            nota={<>
              <div>{t.valor_brl > 0 ? `${fmtNum((t.baixado_brl / t.valor_brl) * 100, 0)}% do valor dos contratos` : 'parcelas pagas na SSCrop'}</div>
              <div style={{ whiteSpace: 'nowrap' }}>a receber: {fmtMoeda(t.a_receber_brl, 'R$', { casas: 0 })}</div>
            </>} />
          <Kpi rotulo="Recebimento em atraso" icone="relogio" valor={t.em_atraso}
            corNota={t.em_atraso > 0 ? COR.vermelho : COR.verdeForte}
            nota={t.em_atraso > 0 ? `${t.em_atraso === 1 ? 'contrato' : 'contratos'} com parcela vencida` : 'Nenhuma parcela vencida'} />
          <Kpi rotulo="Próximo vencimento" icone="calendario" valor={proximo ? fmtData(proximo.proximo_vencimento) : '–'}
            nota={proximo ? `${proximo.cliente}${t.vencendo_30_dias > 0 ? ` · ${t.vencendo_30_dias} em 30 dias` : ''}` : 'Nada a vencer'} />
        </div>
      )}

      {dados && dados.por_produto.length > 0 && (
        <Painel titulo="Entrega por produto" subtitulo={<>
          Quantidades na unidade do produto: grãos em sc (60 kg), pluma em @ (15 kg), caroço em kg (t embaixo). Valor de contrato (sem descontar o SENAR); baixado = parcelas pagas no financeiro da SSCrop. Preço médio só dos contratos com quantidade.
          {temDolar && <><br />{textoDolar(dados)}</>}
        </>}>
          <table style={s.tabela}>
            <thead>
              <tr>
                <th style={s.th}>Produto</th>
                <th style={{ ...s.th, ...s.num }}>Contratos</th>
                <th style={{ ...s.th, ...s.num }}>Vendido</th>
                {temAlgodao && <th style={{ ...s.th, ...s.num }} title="Quantidade vendida de algodão em pluma, em kg (e em toneladas, embaixo)">Quilos</th>}
                <th style={{ ...s.th, ...s.num }}>Entregue</th>
                <th style={{ ...s.th, ...s.num }}>A entregar</th>
                <th style={{ ...s.th, width: 200 }}>Andamento</th>
                <th style={{ ...s.th, ...s.num }}>Valor</th>
                <th style={{ ...s.th, ...s.num }}>Preço médio</th>
                {temDolar && <th style={{ ...s.th, ...s.num }}>Total em R$</th>}
                <th style={{ ...s.th, ...s.num }} title="Parcelas pagas no financeiro da SSCrop (em R$, o que entrou)">Baixado</th>
              </tr>
            </thead>
            <tbody>
              {dados.por_produto.map((p) => (
                <tr key={p.produto}>
                  <td style={{ ...s.td, fontWeight: 600 }}>
                    <Filtravel ativo={sel.produto === p.produto} aoClicar={() => alternarProduto(p.produto)}
                      titulo={sel.produto === p.produto ? 'Tirar o filtro de produto' : `Filtrar a tela pelo produto ${p.produto}`}>{p.produto}</Filtravel>
                  </td>
                  <td style={{ ...s.td, ...s.num }}>{p.contratos}</td>
                  <td style={{ ...s.td, ...s.num }}>{qtd(p.vendido, p.unidade)}</td>
                  {temAlgodao && <td style={{ ...s.td, ...s.num }}>{toneladas(p.unidade, p.vendido_kg)}</td>}
                  <td style={{ ...s.td, ...s.num }}>{qtd(p.entregue, p.unidade)}</td>
                  <td style={{ ...s.td, ...s.num, fontWeight: 700 }}>{qtd(p.a_entregar, p.unidade)}</td>
                  <td style={s.td}>
                    <Filtravel bloco aoClicar={() => alternarProduto(p.produto)} titulo={`Filtrar a tela pelo produto ${p.produto}`}>
                      <Andamento pct={p.pct_entregue} />
                    </Filtravel>
                  </td>
                  <td style={{ ...s.td, ...s.num, whiteSpace: 'nowrap' }}>{p.valores.map((v) => <div key={v.moeda}>{fmtMoeda(v.valor, v.moeda, { casas: 0 })}</div>)}</td>
                  <td style={{ ...s.td, ...s.num }}>
                    {p.valores.map((v) => <div key={v.moeda}>{v.preco_medio == null ? '–' : `${fmtMoeda(v.preco_medio, v.moeda)}/${p.unidade}`}</div>)}
                  </td>
                  {temDolar && <td style={{ ...s.td, ...s.num, fontWeight: 700, whiteSpace: 'nowrap' }}>{fmtMoeda(p.valor_brl, 'R$', { casas: 0 })}</td>}
                  <td style={{ ...s.td, ...s.num, whiteSpace: 'nowrap' }}><Baixado v={p.baixado_brl} total={p.valor_brl} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Painel>
      )}

      {dados && dados.por_corretora.length > 0 && (
        <ResumoGrupo temDolar={temDolar} campo="corretora" titulo="Resumo por corretora" linhas={dados.por_corretora} temAlgodao
          ativo={foco.corretora} aoClicar={(nome) => focar({ corretora: nome })}
          subtitulo="Contratos de algodão em pluma dos filtros escolhidos, por corretora (das observações da venda na SSCrop: CORRETORA: ...), do maior valor total para o menor." />
      )}

      {dados && dados.por_cliente.length > 0 && (
        <ResumoGrupo temDolar={temDolar} campo="cliente" titulo="Resumo por cliente" linhas={dados.por_cliente} temAlgodao={temAlgodao}
          ativo={foco.cliente} aoClicar={(nome) => focar({ cliente: nome })}
          subtitulo={`Contratos dos filtros escolhidos, do maior valor total para o menor.${temDolar ? ' Totais convertidos pelo mesmo dólar da tabela acima.' : ''}`} />
      )}

      <Painel titulo="Contratos" subtitulo={dados ? `${dados.contratos.length} contratos · ativos primeiro, do mais recente para o mais antigo` : null}>
        <table style={s.tabela}>
          <thead>
            <tr>
              <th style={s.th}>Contrato</th>
              <th style={s.th}>Cliente</th>
              {temAlgodao && <th style={s.th} title="Contratos de algodão em pluma: das observações da venda na SSCrop (CORRETORA: ...)">Corretora</th>}
              <th style={s.th}>Produto</th>
              {variasFazendas && <th style={s.th}>Fazenda</th>}
              <th style={{ ...s.th, ...s.num }}>Vendido</th>
              {temAlgodao && <th style={{ ...s.th, ...s.num }} title="Quantidade vendida dos contratos de algodão em pluma, em kg (e em toneladas, embaixo)">Quilos</th>}
              <th style={{ ...s.th, ...s.num }}>Saldo</th>
              <th style={s.th} title="Entregue ÷ vendido">Entregue</th>
              <th style={{ ...s.th, ...s.num }}>Valor</th>
              <th style={{ ...s.th, ...s.num }}>Preço</th>
              <th style={s.th}>Recebimento</th>
              <th style={{ ...s.th, textAlign: 'center' }} title="Marcado: o contrato aparece como destino no romaneio, na pesagem de saída">Liberado para entrega</th>
            </tr>
          </thead>
          <tbody>
            {(dados?.contratos || []).map((c) => (
              <tr key={c.id}>
                <td style={s.td}>
                  <div style={{ fontWeight: 600, maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.documento}>{c.documento || '–'}</div>
                  <div style={{ ...s.aviso, whiteSpace: 'nowrap' }}>
                    {fmtData(c.data)}
                    {sel.situacao === 'todos' && c.finalizado && <span style={{ ...s.etiqueta('finalizado'), marginLeft: 6, fontSize: 11 }}>finalizado</span>}
                  </div>
                </td>
                <td style={s.td}>
                  <div style={{ maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.cliente}>
                    <Filtravel ativo={foco.cliente === String(c.cliente || '').trim()} aoClicar={() => focar({ cliente: String(c.cliente || '(sem cliente)').trim() })}
                      titulo={`Filtrar a tela pelo cliente ${c.cliente}`}>{c.cliente}</Filtravel>
                  </div>
                </td>
                {temAlgodao && (
                  <td style={s.td}>
                    {c.corretora
                      ? <Filtravel ativo={foco.corretora === c.corretora} aoClicar={() => focar({ corretora: c.corretora })}
                          titulo={`Filtrar a tela pela corretora ${c.corretora}`} estilo={{ whiteSpace: 'nowrap' }}>{c.corretora}</Filtravel>
                      : <span style={s.aviso}>–</span>}
                  </td>
                )}
                <td style={s.td}>
                  <div style={{ whiteSpace: 'nowrap' }}>
                    <Filtravel ativo={sel.produto === c.produto} aoClicar={() => alternarProduto(c.produto)}
                      titulo={`Filtrar a tela pelo produto ${c.produto}`}>{c.produto}</Filtravel>
                  </div>
                  <div style={s.aviso}>{c.safra}</div>
                </td>
                {variasFazendas && <td style={s.td}>{c.fazenda}</td>}
                <td style={{ ...s.td, ...s.num }}>{c.vendido == null ? <span style={s.aviso} title="Contrato lançado só pelo valor (quantidade 1)">só valor</span> : qtd(c.vendido, c.unidade)}</td>
                {temAlgodao && <td style={{ ...s.td, ...s.num }}>{c.vendido == null ? '–' : toneladas(c.unidade, c.vendido_kg)}</td>}
                <td style={{ ...s.td, ...s.num, fontWeight: 700 }}>
                  {qtd(c.a_entregar, c.unidade)}
                  {c.entregue_a_mais > 0 && <div style={{ ...s.aviso, fontWeight: 400 }}>+{qtdTexto(c.entregue_a_mais, c.unidade)} a mais</div>}
                </td>
                <td style={s.td}>
                  {c.pct_entregue == null ? <span style={s.aviso}>–</span> : <Andamento pct={c.pct_entregue} largura={56} />}
                  {c.entrega_compartilhada > 1 && (
                    <div style={{ ...s.aviso, fontSize: 11, marginTop: 2 }}
                      title="Na SSCrop este contrato tem mais de um lançamento (complemento). As cargas de todos foram somadas e distribuídas do mais antigo para o mais novo.">
                      entregas somadas ({c.entrega_compartilhada} lançamentos)
                    </div>
                  )}
                </td>
                <td style={{ ...s.td, ...s.num, whiteSpace: 'nowrap' }}>
                  {fmtMoeda(c.valor, c.moeda)}
                  {c.baixado != null && (
                    <div style={{ ...s.aviso, fontSize: 11, color: c.baixado > 0 ? COR.verdeForte : COR.suave }}
                      title={c.ultima_baixa ? `Última baixa em ${fmtData(c.ultima_baixa)}` : 'Nenhuma parcela baixada no financeiro'}>
                      baixado {fmtMoeda(c.baixado, c.moeda)}
                      {c.moeda === 'US$' && c.baixado > 0 && <> = {fmtMoeda(c.baixado_brl, 'R$', { casas: 0 })}</>}
                    </div>
                  )}
                  {c.senar_ja_descontado && (
                    <div style={{ ...s.aviso, fontSize: 11, color: '#b7791f' }}
                      title={`Na SSCrop está lançado ${fmtMoeda(c.valor_lancado, c.moeda)}, já sem o SENAR. Aqui aparece o valor de contrato (lançado ÷ ${fmtNum(1 - c.financeiro.senar_pct / 100, 3)}).`}>
                      SSCrop: lançado líquido
                    </div>
                  )}
                  {c.moeda === 'US$' && c.cotacao && c.valor_brl != null && (
                    <div style={s.aviso} title={c.cotacao.tipo === 'ptax'
                      ? `PTAX de ${fmtData(c.cotacao.referencia)}: R$ ${fmtNum(c.cotacao.valor, 4)}`
                      : `Dólar futuro ${c.cotacao.codigo} (vence ${fmtData(c.cotacao.vencimento)}): R$ ${fmtNum(c.cotacao.valor, 4)}`}>
                      <div>≈ {fmtMoeda(c.valor_brl, 'R$', { casas: 0 })}</div>
                      <div>{c.cotacao.tipo === 'ptax' ? 'PTAX' : c.cotacao.codigo.slice(3)} {fmtNum(c.cotacao.valor, 3)}</div>
                    </div>
                  )}
                </td>
                <td style={{ ...s.td, ...s.num }}>{c.preco == null ? '–' : `${fmtMoeda(c.preco, c.moeda)}/${c.unidade}`}</td>
                <td style={s.td}>
                  <button type="button" style={botaoRecebimento} onClick={() => setDetalhe(c)} title="Ver o resumo financeiro do contrato">
                    <span style={s.etiqueta(c.recebimento)}>{c.recebimento}</span>
                    {c.parcelas > 0 && (
                      <div style={{ ...s.aviso, marginTop: 4, whiteSpace: 'nowrap' }}>
                        {c.parcelas_recebidas} de {c.parcelas} {c.parcelas === 1 ? 'parcela' : 'parcelas'}
                        {c.proximo_vencimento && <div>próx. {fmtData(c.proximo_vencimento)}</div>}
                      </div>
                    )}
                    <div style={{ ...s.aviso, marginTop: 4, color: COR.verdeForte, fontWeight: 600, whiteSpace: 'nowrap' }}>resumo financeiro ›</div>
                  </button>
                </td>
                <td style={{ ...s.td, textAlign: 'center', verticalAlign: 'middle' }}>
                  {c.finalizado ? <span style={s.aviso}>–</span> : (
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 12.5, fontWeight: 600, color: c.liberado_entrega ? COR.verdeForte : COR.suave }}
                      title="O romaneio lista este contrato como destino na pesagem de saída">
                      <input type="checkbox" checked={Boolean(c.liberado_entrega)} onChange={(e) => liberar(c, e.target.checked)} style={{ width: 18, height: 18 }} />
                      {c.liberado_entrega ? 'liberado' : 'não'}
                    </label>
                  )}
                </td>
              </tr>
            ))}
            {dados && dados.contratos.length === 0 && (
              <tr><td style={s.td} colSpan={13}>Nenhum contrato para os filtros escolhidos. Se a base estiver vazia, rode a sincronização.</td></tr>
            )}
          </tbody>
        </table>
      </Painel>
    </div>
  );
}


/** Valor inteiro nos cartões (sem "mi" e sem centavos), numa linha só. */
function ValorInteiro({ v, moeda }) {
  return <span style={{ fontSize: 24, whiteSpace: 'nowrap' }}>{fmtMoeda(v, moeda, { casas: 0 })}</span>;
}

const botaoRecebimento = { all: 'unset', cursor: 'pointer', display: 'block', borderRadius: 8 };

/**
 * Resumo financeiro de um contrato (abre ao clicar no recebimento): valor do contrato, SENAR e líquido, na moeda da
 * venda e, se for outra moeda, também em R$ pela mesma cotação; embaixo, as parcelas. Fecha com Esc ou clicando fora.
 */
function ResumoFinanceiro({ c, aoFechar }) {
  useEffect(() => {
    const tecla = (e) => { if (e.key === 'Escape') aoFechar(); };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [aoFechar]);
  const f = c.financeiro;
  const pct = `${fmtNum(f.senar_pct, 2).replace(/,?0+$/, '')}%`;
  const emReal = c.moeda !== 'R$' && f.valor_brl != null;
  const linha = (rotulo, v, vBrl, estilo = {}) => (
    <tr>
      <td style={{ ...s.td, ...estilo }}>{rotulo}</td>
      <td style={{ ...s.td, ...s.num, ...estilo }}>{fmtMoeda(v, c.moeda)}</td>
      {emReal && <td style={{ ...s.td, ...s.num, ...estilo }}>{fmtMoeda(vBrl, 'R$')}</td>}
    </tr>
  );
  return (
    <div style={fundoModal} onClick={aoFechar}>
      <div style={caixaModal} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Resumo financeiro do contrato">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
          <div>
            <div style={{ ...s.aviso, textTransform: 'uppercase', letterSpacing: 1, fontWeight: 700 }}>Resumo financeiro</div>
            <div style={{ fontSize: 22, fontWeight: 800, marginTop: 4 }}>{c.documento || 'Contrato'}</div>
            <div style={{ ...s.aviso, marginTop: 2 }}>
              {c.cliente} · {c.produto} · {c.safra}{c.corretora ? ` · corretora ${c.corretora}` : ''}
            </div>
            {c.senar_ja_descontado && (
              <div style={{ ...s.aviso, marginTop: 6, color: '#b7791f' }}>
                Na SSCrop o contrato está lançado já sem o SENAR ({fmtMoeda(c.valor_lancado, c.moeda)}). Aqui o valor é o de contrato.
              </div>
            )}
          </div>
          <button type="button" onClick={aoFechar} style={botaoFechar} aria-label="Fechar">×</button>
        </div>

        <table style={{ ...s.tabela, marginTop: 18 }}>
          <thead>
            <tr>
              <th style={s.th} />
              <th style={{ ...s.th, ...s.num }}>{c.moeda}</th>
              {emReal && <th style={{ ...s.th, ...s.num }}>Em R$</th>}
            </tr>
          </thead>
          <tbody>
            {linha('Valor do contrato', f.valor, f.valor_brl)}
            {linha(`SENAR (${pct})`, f.senar == null ? null : -f.senar, f.senar_brl == null ? null : -f.senar_brl, { color: COR.vermelho })}
            {linha('Valor líquido', f.liquido, f.liquido_brl, { fontWeight: 800, fontSize: 16 })}
            {c.baixado != null && linha('Baixado no financeiro', c.baixado, c.moeda === 'R$' ? c.baixado_brl : c.baixado_brl, { color: COR.verdeForte, fontWeight: 700 })}
            {c.baixado != null && linha('A receber', c.a_receber, c.a_receber_brl)}
          </tbody>
        </table>
        {c.baixado != null && (
          <div style={{ ...s.aviso, marginTop: 8 }}>
            Baixado: parcelas pagas no financeiro da SSCrop{c.ultima_baixa ? ` (última em ${fmtData(c.ultima_baixa)})` : ''}
            {c.moeda === 'US$' ? '; em R$, o que entrou pelo câmbio de cada baixa' : ''}. A receber: parcelas em aberto.
          </div>
        )}
        {emReal && c.cotacao && (
          <div style={{ ...s.aviso, marginTop: 8 }}>
            Em R$ pelo {c.cotacao.tipo === 'ptax' ? `PTAX de ${fmtData(c.cotacao.referencia)}` : `dólar futuro ${c.cotacao.codigo} (vence ${fmtData(c.cotacao.vencimento)})`}: R$ {fmtNum(c.cotacao.valor, 4)}.
          </div>
        )}
        {c.vendido != null && c.preco != null && (
          <div style={{ ...s.aviso, marginTop: 4 }}>
            {qtdTexto(c.vendido, c.unidade)} a {fmtMoeda(c.preco, c.moeda)}/{c.unidade} · líquido {fmtMoeda(f.liquido / c.vendido, c.moeda)}/{c.unidade}
          </div>
        )}

        <div style={{ marginTop: 20, fontWeight: 700 }}>Recebimento <span style={{ ...s.etiqueta(c.recebimento), marginLeft: 6 }}>{c.recebimento}</span></div>
        {c.lista_parcelas.length === 0 ? (
          <div style={{ ...s.aviso, marginTop: 6 }}>Venda à vista: sem parcelas.</div>
        ) : (
          <table style={{ ...s.tabela, marginTop: 8 }}>
            <thead>
              <tr><th style={s.th}>Parcela</th><th style={s.th}>Vencimento</th><th style={s.th}>Situação</th></tr>
            </thead>
            <tbody>
              {c.lista_parcelas.map((p, i) => {
                const sit = p.recebida ? 'recebida' : p.data < hojeLocal() ? 'em atraso' : 'a receber';
                return (
                  <tr key={i}>
                    <td style={s.td}>{i + 1} de {c.lista_parcelas.length}</td>
                    <td style={s.td}>{fmtData(p.data)}</td>
                    <td style={s.td}><span style={s.etiqueta(sit === 'recebida' ? 'quitado' : sit)}>{sit}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div style={{ ...s.aviso, marginTop: 8 }}>A SSCrop informa só o vencimento e se a parcela foi recebida, não o valor de cada parcela.</div>
      </div>
    </div>
  );
}

const hojeLocal = () => new Date().toLocaleDateString('sv-SE');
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

/** Como o dólar foi convertido, com a data das cotações. */
function textoDolar(dados) {
  const d = dados?.dolar;
  if (!dados?.totais?.valores.some((v) => v.moeda === 'US$')) return null;
  if (!d?.futuro_consultado_em && !d?.ptax) return 'Contratos em US$ sem cotação do dólar: rode a sincronização.';
  return `US$ em reais pelo dólar futuro da B3 (ajuste consultado em ${fmtData(d.futuro_consultado_em)}) do mês da próxima parcela; `
    + `parcelas já vencidas ou quitadas pela PTAX${d.ptax ? ` de ${fmtData(d.ptax.data)} (R$ ${fmtNum(d.ptax.valor, 4)})` : ''}.`;
}

/** Quadro de resumo por cliente ou por corretora (`campo`). Na corretora, os clientes aparecem embaixo do nome. */
function ResumoGrupo({ campo, titulo, subtitulo, linhas, temAlgodao, ativo, aoClicar, temDolar }) {
  return (
    <Painel titulo={titulo} subtitulo={subtitulo}>
      <table style={s.tabela}>
        <thead>
          <tr>
            <th style={s.th}>{campo === 'corretora' ? 'Corretora' : 'Cliente'}</th>
            <th style={{ ...s.th, ...s.num }}>Contratos</th>
            <th style={{ ...s.th, ...s.num }}>Vendido</th>
            {temAlgodao && <th style={{ ...s.th, ...s.num }} title="Quantidade vendida de algodão em pluma, em kg (e em toneladas, embaixo)">Quilos</th>}
            <th style={{ ...s.th, ...s.num }}>Entregue</th>
            <th style={{ ...s.th, ...s.num }}>A entregar</th>
            <th style={s.th}>Andamento</th>
            <th style={{ ...s.th, ...s.num }}>Valor</th>
            {temDolar && <th style={{ ...s.th, ...s.num }} title="Reais + dólar convertido (e o total em US$ embaixo)">Total</th>}
            <th style={{ ...s.th, ...s.num }} title="Parcelas pagas no financeiro da SSCrop (em R$, o que entrou)">Baixado</th>
            <th style={s.th}>Recebimento</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((c) => {
            const varios = c.produtos.length > 1;
            const porProduto = (chave) => c.produtos.map((p) => (
              <div key={p.produto} title={varios ? p.produto : undefined}>{qtd(p[chave], p.unidade)}</div>
            ));
            return (
              <tr key={c[campo]}>
                <td style={s.td}>
                  <div style={{ fontWeight: 600, maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c[campo]}>
                    <Filtravel ativo={ativo === c[campo]} aoClicar={aoClicar && (() => aoClicar(c[campo]))}
                      titulo={ativo === c[campo] ? 'Tirar o filtro' : `Filtrar a tela por ${c[campo]}`}>{c[campo]}</Filtravel>
                  </div>
                  {c.clientes && <div style={{ ...s.aviso, maxWidth: 280 }} title={c.clientes.join(', ')}>{c.clientes.slice(0, 3).join(' · ')}{c.clientes.length > 3 ? ` +${c.clientes.length - 3}` : ''}</div>}
                  {varios && <div style={s.aviso}>{c.produtos.map((p) => p.produto).join(' · ')}</div>}
                </td>
                <td style={{ ...s.td, ...s.num }}>{c.contratos}</td>
                <td style={{ ...s.td, ...s.num }}>{porProduto('vendido')}</td>
                {temAlgodao && (
                  <td style={{ ...s.td, ...s.num }}>
                    {c.produtos.map((p) => <div key={p.produto} title={varios ? p.produto : undefined}>{toneladas(p.unidade, p.vendido_kg)}</div>)}
                  </td>
                )}
                <td style={{ ...s.td, ...s.num }}>{porProduto('entregue')}</td>
                <td style={{ ...s.td, ...s.num, fontWeight: 700 }}>{porProduto('a_entregar')}</td>
                <td style={s.td}>
                  <Filtravel bloco aoClicar={aoClicar && (() => aoClicar(c[campo]))} titulo={`Filtrar a tela por ${c[campo]}`}>
                    <Andamento pct={c.pct_entregue} largura={64} />
                  </Filtravel>
                </td>
                <td style={{ ...s.td, ...s.num, whiteSpace: 'nowrap' }}>{c.valores.map((v) => <div key={v.moeda}>{fmtMoeda(v.valor, v.moeda, { casas: 0 })}</div>)}</td>
                {temDolar && (
                  <td style={{ ...s.td, ...s.num, fontWeight: 700, whiteSpace: 'nowrap' }}>
                    {fmtMoeda(c.valor_brl, 'R$', { casas: 0 })}
                    <div style={{ ...s.aviso, fontSize: 11, fontWeight: 400 }}>{fmtMoeda(c.valor_usd, 'US$', { casas: 0 })}</div>
                  </td>
                )}
                <td style={{ ...s.td, ...s.num, whiteSpace: 'nowrap' }}><Baixado v={c.baixado_brl} total={c.valor_brl} /></td>
                <td style={s.td}>
                  {c.em_atraso > 0
                    ? <span style={s.etiqueta('em atraso')}>{c.em_atraso} em atraso</span>
                    : <span style={s.aviso}>em dia</span>}
                  {c.proximo_vencimento && <div style={{ ...s.aviso, marginTop: 4, whiteSpace: 'nowrap' }}>próx. {fmtData(c.proximo_vencimento)}</div>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Painel>
  );
}

function Andamento({ pct, largura = 110 }) {
  if (pct == null) return <span style={s.aviso}>–</span>;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <BarraAndamento pct={pct} largura={largura} />
      <span style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', color: COR.texto }}>{fmtNum(Math.min(pct, 999), 0)}%</span>
    </div>
  );
}

/** Baixado em R$ e o % do valor (em cinza). */
function Baixado({ v, total }) {
  if (v == null) return '–';
  return (
    <>
      {fmtMoeda(v, 'R$', { casas: 0 })}
      {total > 0 && <div style={{ ...s.aviso, fontSize: 11 }}>{fmtNum(Math.min(999, (v / total) * 100), 0)}%</div>}
    </>
  );
}
