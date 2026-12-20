import React, { useEffect, useMemo, useRef, useState } from 'react';
import { pedir, fmtNum, fmtMoeda, s, estiloAba, COR } from '../comum';
import { Kpi, Painel } from '../ui';
import { simularColheita, fecharContratos, naSimulacao, completarConfig, PESO_ROLINHO_PADRAO } from '../../server/colheita-simulador';
import { montarVolume, montarCasamento, somarMes, sugerirMeses, producaoPorMes, mesRecebimentoTalhao, sugerirEntregaTalhoes, partesDosContratos, valorDoContrato, dolarPorMes, formarPreco, valorNoCasamento, iceBase, mesDoIce, limitarCessao, fixacaoBrl } from '../../server/algodao';

/**
 * Gestão do algodão: contratos × área × produtividade e o casamento das datas de entrega/recebimento dos contratos com
 * as compras fixadas. Tudo recalcula na hora (mesmas funções do servidor, server/algodao.js) e é gravado no portal:
 * produtividade, mês planejado de cada contrato e compras. A SSCrop não é alterada.
 */

const NOMES_MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
/** "ago/27" */
const mesCurto = (m) => (m ? `${NOMES_MES[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}` : '–');
const rotuloMes = (m) => (m ? `${NOMES_MES[Number(m.slice(5, 7)) - 1]}/${m.slice(0, 4)}` : '–');
const usd = (v) => (Number(v) < 0 ? `− ${fmtMoeda(-v, 'US$', { casas: 0 })}` : fmtMoeda(v, 'US$', { casas: 0 }));
const curto = (nome) => String(nome || '').replace(/\b(LTDA|S\.?A\.?|EIRELI|INTERNATIONAL|COMPANY|BRASIL|EMPRESA)\b\.?/gi, '').replace(/\s+/g, ' ').trim();
/** Valores da grade, curtos: "US$ 480,0 mil", "− US$ 2,07 mi". */
const usdCurto = (v) => (Number(v) < 0 ? `− ${fmtMoeda(-v, 'US$', { compacto: true })}` : fmtMoeda(v, 'US$', { compacto: true }));
/**
 * Ordem dos contratos na tela, a mesma da planilha de programação de entrega (ids da SSCrop): LDC, COFCO/Oeste, ADM,
 * EISA adit. 1, adit. 2 e original, Reinhart C27.046 e C27.047, COFCO/KUHN. Os que não estão na lista vêm depois.
 */
const ORDEM_CONTRATOS = [64761, 65025, 59456, 64762, 64763, 64764, 65026, 65027, 64766];
const naOrdem = (lista, id = (c) => c.id) => lista.slice().sort((a, b) => {
  const ia = ORDEM_CONTRATOS.indexOf(Number(id(a))); const ib = ORDEM_CONTRATOS.indexOf(Number(id(b)));
  return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
});

/** Quantidades: toneladas em destaque, arrobas (15 kg) como informação secundária. */
const KG_AR = 15;
const tn = (a, casas = 1) => `${fmtNum(((Number(a) || 0) * KG_AR) / 1000, casas)} t`;
const ar = (a) => `${fmtNum(a, 0)} @`;
const menos = (v) => (v < 0 ? '− ' : '');
/** "1.234,5 t" e, embaixo, "82.300 @" pequeno. */
function Qt({ a, sinal = false, cor }) {
  const v = Number(a) || 0;
  return (
    <>
      <span style={{ fontWeight: 700, color: cor }}>{sinal ? menos(v) : ''}{tn(Math.abs(v))}</span>
      <span style={{ display: 'block', fontSize: 11, fontWeight: 400, color: COR.suave }}>{sinal ? menos(v) : ''}{ar(Math.abs(v))}</span>
    </>
  );
}
const corSaldo = (v) => (v < -0.005 ? COR.vermelho : v > 0.005 ? COR.verdeForte : COR.suave);

// tabela de talhões: cabeçalho em duas linhas e campo de mês compacto, para caber sem rolagem lateral
const thT = { ...s.th, whiteSpace: 'normal', verticalAlign: 'bottom', padding: '10px 8px', lineHeight: 1.3 };
const campoMes = { boxSizing: 'border-box', height: 34, width: '100%', maxWidth: 200, padding: '0 6px', borderRadius: 8, border: `1px solid ${COR.borda}`,
  fontSize: 13, fontFamily: 'inherit', textAlign: 'left' };
const campoNum = {
  boxSizing: 'border-box', height: 36, width: 96, padding: '0 10px', borderRadius: 8, border: `1px solid ${COR.borda}`,
  fontSize: 14, textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontFamily: 'inherit',
};

export default function GestaoAlgodao() {
  const [safraId, setSafraId] = useState(null);
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  // estado local (recalcula na hora; grava em segundo plano)
  const [params, setParams] = useState(null);
  const [prods, setProds] = useState(new Map());
  const [fora, setFora] = useState(new Set()); // talhões desmarcados (fora do cálculo de produção)
  const [mesesTalhao, setMesesTalhao] = useState(new Map()); // talhão → mês de entrega da pluma
  const [recebTalhao, setRecebTalhao] = useState(new Map()); // talhão → mês de recebimento (conta no casamento)
  const [meses, setMeses] = useState(new Map()); // contrato → mês planejado
  const [partes, setPartes] = useState(new Map()); // contrato → [{ mes, fracao }] (entrega dividida em meses)
  const [valores, setValores] = useState(new Map()); // contrato → valor líquido a receber informado no portal
  const [precos, setPrecos] = useState(new Map()); // contrato → formação de preço { tipo, cents, base, ice_ref, moeda }
  const [cessoes, setCessoes] = useState(new Map()); // contrato → [{ cessionario, valor }] (cessão de crédito)
  const [prazos, setPrazos] = useState(new Map()); // contrato → { de, ate, pagamento } (prazo de entrega e pagamento)
  const [fixacoes, setFixacoes] = useState(new Map()); // contrato → { quantidade, cambio } (parte fixada em R$)
  const [ice, setIce] = useState(new Map()); // vencimento ICE ("Z27") → cents/lb
  const [abrir, setAbrir] = useState(null); // contrato aberto na janela de divisão da entrega
  const [compras, setCompras] = useState([]);
  const [converterReais, setConverterReais] = useState(false);
  // cruzamento: contratos e pagamentos desmarcados (fora do cálculo); ids em texto
  const [foraContratos, setForaContratos] = useState(new Set());
  const [foraCompras, setForaCompras] = useState(new Set());
  // casamento pelos meses planejados (arrastáveis) ou pelos recebimentos da Simulação da colheita (só para ver)
  const [visaoMeses, setVisaoMeses] = useState('planejado');
  const [simGravada, setSimGravada] = useState(null); // { safra_id, config, plantios }

  const carregar = (id) => pedir(`/contratos/algodao${id ? `?safra_id=${id}` : ''}`)
    .then((d) => {
      setDados(d); setErro('');
      setSafraId(d.safra.id);
      setParams(d.volume.parametros);
      setProds(new Map(d.volume.talhoes.filter((t) => t.propria).map((t) => [t.talhao_id, t.produtividade])));
      setFora(new Set(d.volume.talhoes.filter((t) => !t.incluido).map((t) => t.talhao_id)));
      setMesesTalhao(new Map(d.volume.talhoes.filter((t) => t.mes_entrega).map((t) => [t.talhao_id, t.mes_entrega])));
      setRecebTalhao(new Map(d.volume.talhoes.filter((t) => t.mes_recebimento).map((t) => [t.talhao_id, t.mes_recebimento])));
      setMeses(new Map(d.contratos.map((c) => [c.id, c.mes])));
      setPartes(new Map(d.contratos.filter((c) => c.partes && c.partes.length > 1).map((c) => [c.id, c.partes])));
      setPrecos(new Map(d.contratos.filter((c) => c.preco_portal).map((c) => [c.id, c.preco_portal])));
      setPrazos(new Map(d.contratos.filter((c) => c.prazo).map((c) => [c.id, c.prazo])));
      setFixacoes(new Map(d.contratos.filter((c) => c.fixacao_brl).map((c) => [c.id, { quantidade: c.fixacao_brl.quantidade, cambio: c.fixacao_brl.cambio }])));
      setCessoes(new Map(d.contratos_volume.filter((c) => c.cessao && c.cessao.length).map((c) => [Number(c.id), c.cessao])));
      setIce(new Map(Object.entries((d.ice && d.ice.curva) || {})));
      setValores(new Map(d.contratos.filter((c) => c.valor_liquido > 0).map((c) => [c.id, { valor: Number(c.valor_liquido), moeda: c.moeda_portal || null }])));
      setCompras(d.compras);
      setForaContratos(new Set((d.cenario_fora && d.cenario_fora.contratos) || []));
      setForaCompras(new Set((d.cenario_fora && d.cenario_fora.compras) || []));
    })
    .catch((e) => setErro(e.message));
  useEffect(() => { carregar(null); }, []);

  const gravar = (caminho, corpo) => pedir(caminho, { method: 'POST', body: JSON.stringify(corpo) }).catch((e) => setErro(e.message));
  const avisar = (t) => { setAviso(t); setTimeout(() => setAviso(''), 4000); };

  const volume = useMemo(() => (dados && params
    ? montarVolume(dados.volume.talhoes, dados.contratos_volume.filter((c) => !foraContratos.has(String(c.id))),
      { parametros: params, produtividades: prods, fora, mesesEntrega: mesesTalhao, mesesRecebimento: recebTalhao }) : null), [dados, params, prods, fora, mesesTalhao, recebTalhao, foraContratos]);
  // todos os contratos ativos, com mês, divisão e valor (formação de preço > valor informado > SSCrop)
  const todosContratos = useMemo(() => (dados ? dados.contratos.map((c) => {
    const mes = meses.get(c.id) || c.mes_original;
    const ps = partes.get(c.id) || null;
    const vp = valores.get(c.id) || null; // { valor, moeda } informado no portal
    const mesReceb = ps ? ps[0].mes : mes;
    const v = valorNoCasamento(c, { reg: precos.get(c.id) || null, vp, ice, senarPct: dados.senar_pct, mesReceb });
    return { ...c, mes: mesReceb, partes: ps, movido: Boolean(ps) || mes !== c.mes_original,
      valor_liquido: vp ? vp.valor : null, moeda_portal: vp ? vp.moeda : null, preco_portal: precos.get(c.id) || null, cessao: cessoes.get(c.id) || null, prazo: prazos.get(c.id) || null, ...v,
      fixacao_brl: fixacaoBrl({ ...c, ...v }, fixacoes.get(c.id)) };
  }) : []), [dados, meses, partes, valores, precos, ice, cessoes, prazos, fixacoes]);
  // só os contratos marcados no cruzamento
  const contratos = useMemo(() => todosContratos.filter((c) => !foraContratos.has(String(c.id))), [todosContratos, foraContratos]);
  // uma peça por mês de entrega (contrato inteiro ou parte da divisão): é o que vai para a grade e o casamento
  const pecasPlanejadas = useMemo(() => partesDosContratos(contratos), [contratos]);
  // Simulação da colheita (configuração gravada na aba ao lado) com a produção e os contratos desta tela: cada peça vai
  // para o mês do recebimento simulado (HVI antes do embarque, faturamento, recebimento); sem pluma, fica sem mês
  useEffect(() => {
    if (visaoMeses !== 'simulacao' || !dados || (simGravada && simGravada.safra_id === dados.safra.id)) return;
    const ids = dados.volume.talhoes.map((t) => t.talhao_id).join(',');
    pedir(`/contratos/algodao/simulador?safra_id=${dados.safra.id}&talhoes=${ids}`)
      .then((r) => setSimGravada({ safra_id: dados.safra.id, config: completarConfig(r.config), plantios: r.plantios || {} }))
      .catch((e) => setErro(e.message));
  }, [visaoMeses, dados, simGravada]);
  const fechSim = useMemo(() => {
    if (visaoMeses !== 'simulacao' || !simGravada || !volume || !params) return null;
    const { config, plantios } = simGravada;
    const talhoes = volume.talhoes.filter((t) => naSimulacao(t, config))
      .map((t) => ({ ...t, plantio_sscrop: plantios[String(t.talhao_id)] ? plantios[String(t.talhao_id)].data : null }));
    const peso = Number(params.peso_rolinho) > 0 ? Number(params.peso_rolinho) : PESO_ROLINHO_PADRAO;
    const sim = simularColheita({ talhoes, rendimentoPluma: params.rendimento_pluma, pesoRolinho: peso, config });
    return { sim, fech: fecharContratos({ sim, contratos, config }) };
  }, [visaoMeses, simGravada, volume, params, contratos]);
  const pecas = useMemo(() => {
    if (!fechSim) return pecasPlanejadas;
    const porPeca = new Map(fechSim.fech.linhas.map((l) => [`${l.contrato_id}-${l.parte}`, l]));
    // recebimento por caminhão pode cair em mais de um mês: a peça se divide pelos meses (fração da pluma e do valor);
    // o que a simulação não recebe fica sem mês
    const r = [];
    for (const p of pecasPlanejadas) {
      const l = porPeca.get(`${p.contrato_id}-${p.parte}`) || null;
      const base = { ...p, mes_planejado: p.mes, simulado: l };
      if (!l || !(l.kg > 0)) { r.push({ ...base, mes: null }); continue; }
      const porMes = new Map();
      for (const x of l.recebimentos) porMes.set(x.mes, (porMes.get(x.mes) || 0) + x.kg);
      const faltam = l.kg - l.recebido_kg;
      if (faltam > 1) porMes.set(null, faltam);
      const varios = porMes.size > 1;
      for (const [mes, kg] of porMes) {
        const fr = kg / l.kg;
        r.push({ ...base, mes, fracao_mes: varios ? fr : null, a_receber: (Number(p.a_receber) || 0) * fr, a_entregar: (Number(p.a_entregar) || 0) * fr,
          lotes_mes: varios ? Math.round((kg / l.lote_kg) * 10) / 10 : null });
      }
    }
    return r;
  }, [fechSim, pecasPlanejadas]);
  // o casamento do algodão só conta as compras de algodão (as de outras culturas, ex.: pagas com soja, ficam fora)
  const todasAlgodao = useMemo(() => compras.filter((c) => /algod/i.test(c.cultura || 'Algodão')), [compras]);
  const comprasAlgodao = useMemo(() => todasAlgodao.filter((c) => !foraCompras.has(String(c.id))), [todasAlgodao, foraCompras]);
  const producao = useMemo(() => (volume ? producaoPorMes(volume.talhoes) : {}), [volume]);
  const casamento = useMemo(() => montarCasamento(pecas, comprasAlgodao, { converterReais, producao, cotacoes: dados && dados.cotacoes_dolar, hoje: dados && dados.hoje }),
    [pecas, comprasAlgodao, converterReais, producao, dados]);
  // sugestão de mês de entrega pelos pagamentos programados; nunca antes de "entregas a partir de"
  const primeiroOriginal = useMemo(() => (dados ? dados.contratos.map((c) => c.mes_original).filter(Boolean).sort()[0] || null : null), [dados]);
  const [inicio, setInicio] = useState(null);
  const inicioEf = inicio || primeiroOriginal;
  // a sugestão só move contratos inteiros; os divididos à mão ficam como estão (e contam como recebido nos meses deles)
  const sugestao = useMemo(() => sugerirMeses(contratos.filter((c) => !c.partes), comprasAlgodao,
    { converterReais, inicio: inicioEf, fixos: pecas.filter((p) => p.dividido) }), [contratos, pecas, comprasAlgodao, converterReais, inicioEf]);
  // talhões: mês de entrega sugerido para que a produção cubra a pluma para pagar as compras de cada mês
  const sugestaoTalhoes = useMemo(() => (volume ? sugerirEntregaTalhoes(volume.talhoes,
    casamento.linhas.map((l) => ({ mes: l.mes, pluma: l.pluma_para_pagar })), { inicio: inicioEf }) : new Map()), [volume, casamento, inicioEf]);

  if (erro && !dados) return <div style={s.erro}>{erro}</div>;
  if (!dados || !volume) return <div style={s.aviso}>Carregando a gestão do algodão…</div>;

  const moverContrato = (id, mes) => {
    const c = dados.contratos.find((x) => x.id === id);
    if (!c || !mes) return;
    setMeses((m) => new Map(m).set(id, mes));
    setPartes((m) => { if (!m.has(id)) return m; const n = new Map(m); n.delete(id); return n; });
    gravar('/contratos/algodao/mes', { contrato_id: id, mes: mes === c.mes_original ? null : mes, mes_original: c.mes_original });
  };
  // divisão da entrega: partes [{ mes, fracao }] (uma só = mês único)
  const salvarDivisao = (id, novas) => {
    const c = dados.contratos.find((x) => x.id === id);
    if (!c) return;
    const lista = novas.filter((p) => p.fracao > 0).sort((a, b) => a.mes.localeCompare(b.mes));
    if (lista.length <= 1) { moverContrato(id, (lista[0] && lista[0].mes) || c.mes_original); return; }
    setPartes((m) => new Map(m).set(id, lista));
    gravar('/contratos/algodao/distribuicao', { contrato_id: id, partes: lista, mes_original: c.mes_original });
  };
  // arrastar / ‹ › uma peça: contrato inteiro muda de mês; parte de contrato dividido muda só ela (junta se o mês já tem)
  const moverPeca = (p, mes) => {
    if (!p.dividido) { moverContrato(p.contrato_id, mes); return; }
    const atuais = partes.get(p.contrato_id) || [];
    const novas = new Map();
    atuais.forEach((x, i) => { const m = i === p.parte ? mes : x.mes; novas.set(m, (novas.get(m) || 0) + x.fracao); });
    salvarDivisao(p.contrato_id, [...novas].map(([m, f]) => ({ mes: m, fracao: f })));
  };
  const movidos = contratos.filter((c) => c.movido);
  const mudancasSugeridas = contratos.filter((c) => sugestao.get(c.id) && sugestao.get(c.id) !== c.mes);
  const aplicarSugestao = () => {
    mudancasSugeridas.forEach((c) => moverContrato(c.id, sugestao.get(c.id)));
    avisar(`Sugestão aplicada: ${mudancasSugeridas.length} contratos mudaram de mês. "Voltar todos ao original" desfaz.`);
  };
  const voltarTodos = () => {
    setMeses(new Map(dados.contratos.map((c) => [c.id, c.mes_original])));
    setPartes(new Map());
    gravar('/contratos/algodao/mes/desfazer', { contratos: movidos.map((c) => c.id) }).then(() => avisar(`${movidos.length} contratos voltaram ao mês original.`));
  };

  const salvarParams = (novo) => {
    setParams(novo);
    gravar('/contratos/algodao/parametros', { safra_id: safraId, ...novo });
  };
  // marca/desmarca talhões no cálculo de produção (um ou todos)
  // mês de entrega (controle de entrega) ou de recebimento (o que conta no casamento) dos talhões
  const mudarMesTalhao = (pares, tipo = 'entrega') => { // [[talhao_id, mês | null]]
    (tipo === 'recebimento' ? setRecebTalhao : setMesesTalhao)((m) => { const n = new Map(m); pares.forEach(([id, mes]) => (mes ? n.set(id, mes) : n.delete(id))); return n; });
    gravar('/contratos/algodao/talhoes/mes', { safra_id: safraId, meses: Object.fromEntries(pares), tipo });
  };
  // a sugestão (pelos pagamentos) é do mês de recebimento
  const mudancasTalhoes = volume.talhoes.filter((l) => l.incluido && sugestaoTalhoes.has(l.talhao_id) && (sugestaoTalhoes.get(l.talhao_id) || null) !== mesRecebimentoTalhao(l));
  const aplicarSugTalhoes = () => {
    mudarMesTalhao(mudancasTalhoes.map((l) => [l.talhao_id, sugestaoTalhoes.get(l.talhao_id) || null]), 'recebimento');
    avisar(`Recebimentos sugeridos aplicados em ${mudancasTalhoes.length} talhões.`);
  };
  const incluir = (ids, incluido) => {
    setFora((f) => { const n = new Set(f); ids.forEach((id) => (incluido ? n.delete(id) : n.add(id))); return n; });
    gravar('/contratos/algodao/talhoes', { safra_id: safraId, talhoes: ids, incluido });
  };
  const salvarProd = (talhaoId, valor) => {
    const v = valor === '' || valor == null ? null : Number(String(valor).replace(',', '.'));
    setProds((m) => { const n = new Map(m); if (v == null || !Number.isFinite(v)) n.delete(talhaoId); else n.set(talhaoId, v); return n; });
    gravar('/contratos/algodao/produtividade', { safra_id: safraId, talhao_id: talhaoId, produtividade: Number.isFinite(v) ? v : null });
  };

  // cruzamento: marca/desmarca contratos e pagamentos (gravado no portal; filtra o casamento e o vendido)
  const marcarContratos = (ids, incluido) => {
    setForaContratos((f) => { const n = new Set(f); ids.forEach((id) => (incluido ? n.delete(String(id)) : n.add(String(id)))); return n; });
    gravar('/contratos/algodao/cenario', { safra_id: safraId, tipo: 'contrato', chaves: ids.map(String), incluido });
  };
  const marcarCompras = (ids, incluido) => {
    setForaCompras((f) => { const n = new Set(f); ids.forEach((id) => (incluido ? n.delete(String(id)) : n.add(String(id)))); return n; });
    gravar('/contratos/algodao/cenario', { safra_id: safraId, tipo: 'compra', chaves: ids.map(String), incluido });
  };
  const ctrFora = dados.contratos_volume.filter((c) => foraContratos.has(String(c.id)));
  const cmpFora = todasAlgodao.filter((c) => foraCompras.has(String(c.id)));

  const sobra = volume.saldo.pluma;
  const t = casamento.totais;

  return (
    <>
      {erro && <div style={s.erro}>{erro}</div>}
      {aviso && <div style={{ ...s.erro, background: COR.verdeClaro, color: COR.verdeForte }}>{aviso}</div>}

      <Painel titulo="Gestão do algodão" semRolagem
        subtitulo={`${dados.cultura.nome} · ${dados.fazendas.join(', ') || 'sem talhões'} · contratos de pluma e caroço da ${dados.safra.nome}. Produtividade, datas e compras ficam gravadas no portal; a SSCrop não é alterada.`}
        acoes={dados.safras.length > 1 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {dados.safras.map((x) => <button key={x.id} type="button" style={estiloAba(x.id === safraId)} onClick={() => carregar(x.id)}>{x.nome}</button>)}
          </div>
        )}>
        <div style={{ ...s.cartoes, marginBottom: 0 }}>
          <Kpi rotuloAlto={34} rotulo="Área no cálculo" valor={`${fmtNum(volume.area, 0)} ha`}
            nota={volume.talhoes_incluidos === volume.talhoes.length ? `${volume.talhoes.length} talhões`
              : `${volume.talhoes_incluidos} de ${volume.talhoes.length} talhões · ${fmtNum(volume.area_fora, 0)} ha fora`} />
          <Kpi rotuloAlto={34} rotulo="Produção estimada (pluma)" valor={tn(volume.producao.pluma)}
            nota={`${ar(volume.producao.pluma)} · ${fmtNum(volume.producao.caroco_ha, 0)} @/ha × rend. ${fmtNum(volume.parametros.rendimento_pluma, 0)}%`} />
          <Kpi rotuloAlto={34} rotulo="Vendido (pluma)" valor={tn(volume.vendido.pluma)}
            nota={`${ar(volume.vendido.pluma)} · ${volume.vendido.contratos_pluma} contratos${volume.vendido.entregue_pluma ? ` · ${tn(volume.vendido.entregue_pluma)} entregues` : ''}`} />
          <Kpi rotuloAlto={34} rotulo="Produtividade necessária" valor={`${fmtNum(volume.necessaria.caroco_ha, 1)} @/ha`}
            nota={`para cumprir o vendido (rend. ${fmtNum(volume.parametros.rendimento_pluma, 0)}% → ${fmtNum(volume.necessaria.pluma_ha, 1)} @/ha de pluma) · estimada ${fmtNum(volume.producao.caroco_ha, 0)} @/ha`} />
          <Kpi rotuloAlto={34} rotulo={sobra >= 0 ? 'Livre para vender' : 'Falta produzir'} valor={tn(Math.abs(sobra))}
            corNota={sobra >= 0 ? COR.verdeForte : COR.vermelho}
            nota={`${ar(Math.abs(sobra))}${volume.saldo.pct_vendido == null ? '' : ` · ${fmtNum(volume.saldo.pct_vendido, 1)}% da produção estimada já vendida`}`} />
        </div>
      </Painel>

      <Cruzamento volume={volume} senarPct={dados.senar_pct} contratos={dados.contratos_volume.map((c) => ({ ...c, cessao: cessoes.get(c.id) || null, ...(valores.has(c.id) ? { valor: valores.get(c.id).valor, moeda: valores.get(c.id).moeda || c.moeda } : {}) }))} compras={todasAlgodao} foraContratos={foraContratos} foraCompras={foraCompras}
        foraTalhoes={fora} casamento={casamento} converterReais={converterReais}
        aoTalhoes={incluir} aoContratos={marcarContratos} aoCompras={marcarCompras} />

      <Painel titulo="Produtividade estimada" semRolagem
        acoes={(
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {mudancasTalhoes.length > 0 && (
              <button type="button" style={s.botao} onClick={aplicarSugTalhoes} title="Distribui os talhões pelos meses para que a produção cubra a pluma para pagar as compras de cada mês">
                Sugerir recebimentos pelos pagamentos ({mudancasTalhoes.length})
              </button>
            )}
            {(mesesTalhao.size > 0 || recebTalhao.size > 0) && (
              <button type="button" style={s.botaoSec} onClick={() => {
                if (mesesTalhao.size) mudarMesTalhao([...mesesTalhao.keys()].map((id) => [id, null]));
                if (recebTalhao.size) mudarMesTalhao([...recebTalhao.keys()].map((id) => [id, null]), 'recebimento');
              }}>Limpar datas</button>
            )}
          </div>
        )}
        subtitulo="Em @/ha de algodão em caroço. A padrão vale para os talhões sem valor próprio; os rendimentos convertem o caroço em pluma e em semente (caroço de algodão, em t).">
        <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 16 }}>
          <CampoParam rotulo="Produtividade padrão (@/ha caroço)" valor={params.produtividade} aoSalvar={(v) => salvarParams({ ...params, produtividade: v })} />
          <CampoParam rotulo="Rendimento de pluma (%)" valor={params.rendimento_pluma} aoSalvar={(v) => salvarParams({ ...params, rendimento_pluma: v })} />
          <CampoParam rotulo="Rendimento de caroço (%)" valor={params.rendimento_caroco} aoSalvar={(v) => salvarParams({ ...params, rendimento_caroco: v })} />
          <CampoParam rotulo="Peso do rolinho (kg caroço)" valor={params.peso_rolinho} aoSalvar={(v) => salvarParams({ ...params, peso_rolinho: v })} />
        </div>
        <ResumoProducao volume={volume} />
        <div style={{ overflowX: 'auto' }}>
          <table style={{ ...s.tabela, tableLayout: 'fixed' }}>
            {/* colunas distribuídas pela largura toda */}
            <colgroup>
              {['3%', '10%', '7%', '10%', '7%', '9%', '7%', '11%', '18%', '18%'].map((w, i) => <col key={i} style={{ width: w }} />)}
            </colgroup>
            <thead>
              <tr>
                <th style={{ ...s.th, width: 34 }}>
                  <input type="checkbox" title="Marcar ou desmarcar todos" checked={fora.size === 0}
                    ref={(el) => { if (el) el.indeterminate = fora.size > 0 && fora.size < volume.talhoes.length; }}
                    onChange={(e) => incluir(volume.talhoes.map((l) => l.talhao_id), e.target.checked)} />
                </th>
                <th style={thT}>Talhão</th>
                <th style={{ ...thT, ...s.num }}>Área<br />(ha)</th>
                <th style={{ ...thT, ...s.num }} title="Produtividade em @/ha de algodão em caroço">Produtiv.<br />(@/ha)</th>
                <th style={{ ...thT, ...s.num }}>Pluma<br />(@/ha)</th>
                <th style={{ ...thT, ...s.num }}>Produção<br />pluma (t)</th>
                <th style={{ ...thT, ...s.num }} title="Caroço de algodão (semente), em t">Caroço<br />(t)</th>
                <th style={{ ...thT, ...s.num }} title="Pluma necessária para cumprir os contratos, em t">Necessário<br />contratos (t)</th>
                <th style={thT} title="Controle de entrega da pluma (não entra no casamento)">Entrega<br />da pluma</th>
                <th style={thT} title="Mês em que a pluma do talhão conta no casamento e no cruzamento; vazio: o mês de entrega">Recebimento</th>
              </tr>
            </thead>
            <tbody>
              {volume.talhoes.map((l) => {
                const nec = volume.necessaria.pluma_ha == null || !l.incluido ? null : volume.necessaria.pluma_ha * l.area;
                return (
                  <tr key={l.talhao_id} style={{ opacity: l.incluido ? 1 : 0.45 }}>
                    <td style={s.td}>
                      <input type="checkbox" checked={l.incluido} title={l.incluido ? 'No cálculo de produção' : 'Fora do cálculo'}
                        onChange={(e) => incluir([l.talhao_id], e.target.checked)} />
                    </td>
                    <td style={{ ...s.td, fontWeight: 600, whiteSpace: 'nowrap' }}>{l.talhao}{!l.incluido && <span style={{ display: 'block', fontWeight: 400, fontSize: 11, color: COR.suave }}>fora do cálculo</span>}</td>
                    <td style={{ ...s.td, ...s.num }}>{fmtNum(l.area, 2)}</td>
                    <td style={{ ...s.td, ...s.num }}>
                      <CampoTalhao valor={l.propria ? l.produtividade : ''} padrao={params.produtividade} aoSalvar={(v) => salvarProd(l.talhao_id, v)} />
                    </td>
                    <td style={{ ...s.td, ...s.num }}>{fmtNum(l.produtividade * (params.rendimento_pluma / 100), 1)}</td>
                    <td style={{ ...s.td, ...s.num }}><Qt a={l.producao_pluma} /></td>
                    <td style={{ ...s.td, ...s.num }}>{fmtNum(l.producao_semente_t, 1)}</td>
                    <td style={{ ...s.td, ...s.num, color: nec != null && l.producao_pluma < nec ? COR.vermelho : COR.suave }}>{nec == null ? '–' : <Qt a={nec} cor={nec != null && l.producao_pluma < nec ? COR.vermelho : COR.suave} />}</td>
                    <td style={s.td}>
                      <input type="month" disabled={!l.incluido} value={l.mes_entrega || ''}
                        style={{ ...campoMes, borderColor: l.mes_entrega && primeiroOriginal && l.mes_entrega < somarMes(primeiroOriginal, -6) ? COR.vermelho : COR.borda }}
                        onChange={(e) => mudarMesTalhao([[l.talhao_id, e.target.value || null]])} />
                      {l.mes_entrega && primeiroOriginal && l.mes_entrega < somarMes(primeiroOriginal, -6) && (
                        <span style={{ display: 'block', marginTop: 4, fontSize: 11, fontWeight: 700, color: COR.vermelho }}>muito antes dos contratos ({rotuloMes(primeiroOriginal)}): confira o ano</span>
                      )}
                    </td>
                    <td style={s.td}>
                      <input type="month" disabled={!l.incluido} value={l.mes_recebimento || ''}
                        style={campoMes}
                        onChange={(e) => mudarMesTalhao([[l.talhao_id, e.target.value || null]], 'recebimento')} />
                      {l.incluido && !l.mes_recebimento && l.mes_entrega && (
                        <span style={{ display: 'block', marginTop: 4, fontSize: 11, color: COR.suave }}>vazio: conta na entrega ({rotuloMes(l.mes_entrega)})</span>
                      )}
                      {l.incluido && sugestaoTalhoes.has(l.talhao_id) && (sugestaoTalhoes.get(l.talhao_id) || null) !== mesRecebimentoTalhao(l) && (
                        <button type="button" onClick={() => mudarMesTalhao([[l.talhao_id, sugestaoTalhoes.get(l.talhao_id) || null]], 'recebimento')}
                          style={{ all: 'unset', cursor: 'pointer', display: 'block', marginTop: 4, fontSize: 11, fontWeight: 700, color: '#9a5800' }}>
                          {sugestaoTalhoes.get(l.talhao_id) ? `sugestão: ${rotuloMes(sugestaoTalhoes.get(l.talhao_id))} →` : 'sugestão: sem data (produção livre) →'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              <tr style={{ fontWeight: 800 }}>
                <td style={s.td} />
                <td style={s.td}>Total{volume.talhoes_incluidos < volume.talhoes.length ? ` (${volume.talhoes_incluidos} talhões)` : ''}</td>
                <td style={{ ...s.td, ...s.num }}>{fmtNum(volume.area, 2)}</td>
                <td style={{ ...s.td, ...s.num }}>{fmtNum(volume.producao.caroco_ha, 1)}</td>
                <td style={{ ...s.td, ...s.num }}>{fmtNum(volume.producao.pluma_ha, 1)}</td>
                <td style={{ ...s.td, ...s.num }}><Qt a={volume.producao.pluma} /></td>
                <td style={{ ...s.td, ...s.num }}>{fmtNum(volume.producao.semente_t, 1)}</td>
                <td style={{ ...s.td, ...s.num }}><Qt a={volume.vendido.pluma} /></td>
                <td style={s.td} />
                <td style={{ ...s.td, fontSize: 12, color: COR.suave, fontWeight: 600 }}>
                  {Object.keys(producao).length ? Object.entries(producao).sort().map(([m, v]) => `${rotuloMes(m)}: ${tn(v)}`).join(' · ') : 'sem datas'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        {volume.vendido.contratos_semente > 0 && (
          <div style={{ ...s.aviso, marginTop: 10 }}>
            Caroço de algodão: vendido {fmtNum(volume.vendido.semente_t, 1)} t · estimado {fmtNum(volume.producao.semente_t, 1)} t · saldo {fmtNum(volume.saldo.semente_t, 1)} t.
          </div>
        )}
      </Painel>

      <Painel titulo="Casamento: entregas e recebimentos × compras" semRolagem
        subtitulo="Arraste o contrato para o mês de entrega/recebimento (ou use ‹ ›). A etiqueta laranja no cartão é a sugestão pelos pagamentos programados. Embaixo: compras em US$ e em pluma, saldo do mês e acumulado. Os meses só ficam gravados no portal."
        acoes={(
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 4, alignItems: 'center', fontSize: 13 }} title="Simulação: cada contrato no mês do recebimento pela Simulação da colheita (pluma pronta, HVI antes do embarque, faturamento e recebimento). Só para ver: não muda os meses planejados.">
              Meses:
              {[['planejado', 'Planejados'], ['simulacao', 'Simulação da colheita']].map(([v, r]) => (
                <button key={v} type="button" onClick={() => setVisaoMeses(v)}
                  style={{ ...(visaoMeses === v ? s.botao : s.botaoSec), padding: '5px 12px', fontSize: 13 }}>{r}</button>
              ))}
            </div>
            <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
              <input type="checkbox" checked={converterReais} onChange={(e) => setConverterReais(e.target.checked)} />
              Usar contratos em R$ na sugestão de meses e no preço médio
            </label>
            <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }} title="A sugestão nunca põe entrega antes deste mês">
              Entregas a partir de
              <input type="month" style={{ ...campoNum, width: 170, textAlign: 'left' }} value={inicioEf || ''} onChange={(e) => setInicio(e.target.value || null)} />
            </label>
            {visaoMeses === 'planejado' && mudancasSugeridas.length > 0 && (
              <button type="button" style={s.botao} onClick={aplicarSugestao} title="Move os contratos para que cada pagamento programado tenha recebimento até o mês dele">
                Aplicar sugestão ({mudancasSugeridas.length} {mudancasSugeridas.length === 1 ? 'contrato' : 'contratos'})
              </button>
            )}
            {visaoMeses === 'planejado' && movidos.length > 0 && <button type="button" style={s.botaoSec} onClick={voltarTodos}>↺ Voltar todos ao original ({movidos.length})</button>}
          </div>
        )}>
        {(ctrFora.length > 0 || cmpFora.length > 0) && (
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14, padding: '10px 14px', borderRadius: 10, background: '#fff1dc', color: '#9a5800', fontSize: 13, fontWeight: 600 }}>
            <span>
              Cenário do Cruzamento: {ctrFora.length > 0 && `${dados.contratos_volume.length - ctrFora.length} de ${dados.contratos_volume.length} contratos`}
              {ctrFora.length > 0 && cmpFora.length > 0 && ' e '}
              {cmpFora.length > 0 && `${todasAlgodao.length - cmpFora.length} de ${todasAlgodao.length} pagamentos`} marcados. O que está desmarcado fica fora daqui.
            </span>
            <button type="button" style={{ ...s.botaoSec, padding: '4px 12px', fontSize: 13 }}
              onClick={() => { if (ctrFora.length) marcarContratos(ctrFora.map((c) => c.id), true); if (cmpFora.length) marcarCompras(cmpFora.map((c) => c.id), true); }}>
              Marcar todos
            </button>
          </div>
        )}
        <div style={{ ...s.cartoes, marginBottom: 18 }}>
          <Kpi rotuloAlto={34} rotulo="Compras fixadas (algodão)" valor={usd(t?.compras_usd || 0)}
            nota={`${comprasAlgodao.length} lançamentos${t?.pagar_brl ? ` · US$ ${fmtNum(t.pagar_usd, 0)} em dólar + R$ ${fmtNum(t.pagar_brl, 0)} em reais (= US$ ${fmtNum(t.pagar_brl_em_usd, 0)} no dólar do mês)` : ''}${compras.length > comprasAlgodao.length ? ` · ${compras.length - comprasAlgodao.length} de outras culturas fora` : ''}`} />
          <Kpi rotuloAlto={34} rotulo="A receber (total em US$)" valor={usd(t?.entradas_usd || 0)}
            nota={t?.entradas_brl ? `US$ ${fmtNum(t.receber_usd || 0, 0)} em dólar + ${reais(t.entradas_brl)} em reais (÷ dólar do mês)` : ''} />
          <Kpi rotuloAlto={34} rotulo="Compras cobertas no prazo" valor={t?.pct_coberto_no_prazo == null ? '–' : `${fmtNum(t.pct_coberto_no_prazo, 0)}%`}
            corNota={t?.meses_descobertos?.length ? COR.vermelho : COR.verdeForte}
            nota={t?.meses_descobertos?.length ? `acumulado negativo em ${t.meses_descobertos.length} ${t.meses_descobertos.length === 1 ? 'mês' : 'meses'}, a partir de ${rotuloMes(t.meses_descobertos[0])}` : 'os recebimentos chegam antes dos pagamentos'} />
          <Kpi rotuloAlto={34} rotulo="Saldo no fim (total em US$)" valor={usd(t?.saldo_total_usd || 0)} corNota={corSaldo(t?.saldo_total_usd || 0)}
            nota={`US$ ${fmtNum(t?.saldo_usd || 0, 0)} em dólar · ${reais(t?.saldo_brl || 0)} em reais (÷ dólar do mês)`} />
          <Kpi rotuloAlto={34} rotulo="Pluma para pagar" valor={tn(t?.pluma_para_pagar || 0)}
            nota={t?.preco_medio_usd ? `${ar(t.pluma_para_pagar || 0)} · compras ÷ preço médio US$ ${fmtNum(t.preco_medio_usd, 2)}/@` : 'sem contrato em US$ para o preço'} />
          <Kpi rotuloAlto={34} rotulo="Dólar médio" valor={t?.dolar_medio ? `R$ ${fmtNum(t.dolar_medio, 4)}` : '–'}
            nota={!t?.dolar_medio ? 'sem cotação do dólar (atualize o dólar na tela de contratos)'
              : t.dolar_medio_base === 'ponderado' ? 'dólar futuro B3, ponderado pelos R$ convertidos'
                : 'dólar futuro B3, média dos meses com recebimento ou pagamento'} />
        </div>
        {visaoMeses === 'simulacao' && (
          <AvisoSimulacao fechSim={fechSim} carregando={!simGravada} />
        )}
        <Grade casamento={casamento} pecas={pecas} aoMover={moverPeca} aoAbrir={(p) => setAbrir(p.contrato_id)} converterReais={converterReais}
          sugestao={visaoMeses === 'simulacao' ? new Map() : sugestao} simulacao={visaoMeses === 'simulacao'} />
        {abrir != null && (
          <DividirEntrega c={contratos.find((x) => x.id === abrir)} inicio={inicioEf} aoFechar={() => setAbrir(null)} senarPct={dados.senar_pct}
            outros={todosContratos.filter((x) => x.id !== abrir).map((x) => {
              const bruto = valorParaCessao(x, dados.senar_pct);
              const livre = bruto - (x.cessao || []).reduce((t, l) => t + (Number(l.valor) || 0), 0);
              return { id: x.id, cliente: x.cliente, documento: x.documento, moeda: x.moeda, mes: x.mes, livre,
                livre_ar: bruto > 0 ? (livre / bruto) * (Number(x.a_entregar) || 0) : 0 };
            })}
            dolarDe={(m) => (m ? dolarPorMes(dados.cotacoes_dolar, [m], dados.hoje)[m] || null : null)}
            aoSalvar={(novas, { liquido, moeda, cessao, prazo, levar, fixacao }) => {
              const c = contratos.find((x) => x.id === abrir);
              const fxAntes = c.fixacao_brl ? { quantidade: c.fixacao_brl.quantidade, cambio: c.fixacao_brl.cambio } : null;
              if (JSON.stringify(fixacao || null) !== JSON.stringify(fxAntes)) {
                setFixacoes((m) => { const n = new Map(m); if (fixacao) n.set(abrir, fixacao); else n.delete(abrir); return n; });
                gravar('/contratos/algodao/fixacao', { contrato_id: abrir, ...(fixacao || { quantidade: null }) });
              }
              if (levar && levar.linhas.length) { // saldo da cessão que não coube: vira cessão no contrato escolhido
                const junto = [...(cessoes.get(levar.id) || []).map((l) => ({ ...l }))];
                for (const l of levar.linhas) {
                  const ja = junto.find((x) => x.cessionario.toLowerCase() === l.cessionario.toLowerCase());
                  if (ja) ja.valor = (Number(ja.valor) || 0) + l.valor; else junto.push({ ...l });
                }
                setCessoes((m) => new Map(m).set(levar.id, junto));
                gravar('/contratos/algodao/cessao', { contrato_id: levar.id, linhas: junto });
              }
              if (JSON.stringify(prazo || null) !== JSON.stringify(c.prazo || null)) {
                setPrazos((m) => { const n = new Map(m); if (prazo) n.set(abrir, prazo); else n.delete(abrir); return n; });
                gravar('/contratos/algodao/prazo', { contrato_id: abrir, ...(prazo || {}) });
              }
              if (JSON.stringify(cessao || null) !== JSON.stringify(c.cessao || null)) {
                setCessoes((m) => { const n = new Map(m); if (cessao) n.set(abrir, cessao); else n.delete(abrir); return n; });
                gravar('/contratos/algodao/cessao', { contrato_id: abrir, linhas: cessao || [] });
              }
              const moedaP = liquido && moeda && moeda !== c.moeda_sscrop ? moeda : null;
              if ((liquido ?? null) !== (c.valor_liquido ?? null) || moedaP !== (c.moeda_portal ?? null)) {
                setValores((m) => { const n = new Map(m); if (liquido) n.set(abrir, { valor: liquido, moeda: moedaP }); else n.delete(abrir); return n; });
                gravar('/contratos/algodao/valor', { contrato_id: abrir, valor: liquido || null, moeda: moedaP });
              }
              salvarDivisao(abrir, novas); setAbrir(null);
            }} />
        )}

      </Painel>

      <FormacaoPreco contratos={todosContratos} ice={ice} senarPct={dados.senar_pct} iceAtualizado={dados.ice && dados.ice.atualizado_em}
        dolarDe={(m) => (m ? dolarPorMes(dados.cotacoes_dolar, [m], dados.hoje)[m] || null : null)}
        aoIce={(pares) => { // [[código, cents | null]]
          setIce((m) => { const n = new Map(m); pares.forEach(([k, v]) => (v == null ? n.delete(k) : n.set(k, v))); return n; });
          pares.forEach(([codigo, cents]) => gravar('/contratos/algodao/ice', { codigo, cents }));
        }}
        aoPreco={(id, reg) => {
          setPrecos((m) => { const n = new Map(m); if (reg) n.set(id, reg); else n.delete(id); return n; });
          gravar('/contratos/algodao/preco', reg ? { contrato_id: id, ...reg } : { contrato_id: id, limpar: true });
        }} />

      <ComprasFixadas compras={compras} meses={casamento.meses} safraId={safraId} culturas={dados.culturas_compra || ['Algodão']}
        aoMudar={(lista) => setCompras(lista)} gravar={gravar} />

      <QuadroCessoes contratos={naOrdem(todosContratos)} senarPct={dados.senar_pct} aoAbrir={(id) => (contratos.some((x) => x.id === id) ? setAbrir(id) : avisar('Esse contrato está desmarcado no Cruzamento; marque-o para abrir.'))} />
      <EstudoFixacao contratos={contratos} compras={comprasAlgodao}
        dolarDe={(m) => (m ? dolarPorMes(dados.cotacoes_dolar, [m], dados.hoje)[m] || null : null)}
        aoAbrir={(id) => setAbrir(id)} />
    </>
  );
}

/**
 * Cruzamento: pivôs × contratos × pagamentos. O que estiver marcado entra em toda a tela (produção, vendido, casamento);
 * o resultado mostra a produção dos pivôs contra o vendido nos contratos e os pagamentos contra os recebimentos.
 */
function Cruzamento({ volume, contratos, compras, foraContratos, foraCompras, foraTalhoes, casamento, converterReais, aoTalhoes, aoContratos, aoCompras, senarPct = 0.2 }) {
  const t = casamento.totais || {};
  const prod = volume.producao.pluma;
  const vend = volume.vendido.pluma;
  const sobra = prod - vend;
  const pagar = t.compras_usd || 0;
  const receber = t.entradas_usd || 0;
  const preco = t.preco_medio_usd;
  // SENAR: os contratos estão sem descontar o SENAR; a sobra é mostrada líquida
  const fatorSenar = 1 - (Number(senarPct) || 0) / 100;
  const senarUsd = receber * (1 - fatorSenar);
  const saldoUsd = receber * fatorSenar - pagar; // sobra líquida de SENAR
  const plumaExtra = saldoUsd < 0 && preco ? -saldoUsd / preco : 0; // pluma a vender (além dos contratos) para fechar os pagamentos
  const coluna = { flex: '1 1 300px', minWidth: 260, border: `1px solid ${COR.borda}`, borderRadius: 12, overflow: 'hidden' };
  const cab = { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', background: '#f8faf8', borderBottom: `1px solid ${COR.borda}`, fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' };
  const lista = { maxHeight: 300, overflowY: 'auto' };
  const item = (ativo) => ({ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 12px', borderBottom: `1px solid ${COR.linha}`, fontSize: 13, opacity: ativo ? 1 : 0.5, cursor: 'pointer' });
  const dir = { marginLeft: 'auto', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
  const todos = (marcados, total, ao) => (
    <input type="checkbox" checked={marcados === total} ref={(el) => { if (el) el.indeterminate = marcados > 0 && marcados < total; }} onChange={(e) => ao(e.target.checked)} />
  );
  const tal = volume.talhoes;
  const ctrMarc = contratos.filter((c) => !foraContratos.has(String(c.id)));
  const cmpMarc = compras.filter((c) => !foraCompras.has(String(c.id)));
  // valores em R$ (menor destaque) pelo dólar de cada mês do casamento: o que é em dólar × dólar do mês; o que já é
  // em R$ (fixado, contratos em R$, compras em R$ e travadas) entra pelo valor em R$. Mês sem dólar: o dólar médio
  const dolMed = Number(casamento && casamento.totais && casamento.totais.dolar_medio) || 0;
  const lsCas = (casamento && casamento.linhas) || [];
  const dolDe = (l) => Number(l.dolar) || dolMed;
  const receberBrl = lsCas.reduce((t, l) => t + (Number(l.receber_usd) || 0) * dolDe(l) + (Number(l.receber_fixado_brl) || 0) + (Number(l.receber_brl) || 0), 0);
  const pagarBrl = lsCas.reduce((t, l) => t + (Number(l.pagar_usd) || 0) * dolDe(l) + (Number(l.pagar_brl) || 0), 0);
  const okBrl = dolMed > 0 || lsCas.some((l) => l.dolar);
  const senarBrl = receberBrl * (1 - fatorSenar);
  // projeção da venda da sobra de produção: pluma que sobra × preço médio dos contratos (US$/@), em R$ pelo dólar médio
  const vendaSobra = sobra > 0 && preco ? sobra * preco : 0;
  const emReais = (v) => (okBrl ? `≈ ${v < 0 ? '– ' : ''}${fmtMoeda(Math.abs(v), 'R$', { casas: 0 })} (dólar de cada mês)` : null);
  const caixa = (rotulo, valor, nota, cor, reais = null) => (
    <div style={{ flex: '1 1 170px', background: cor ? cor.fundo : '#f8faf8', border: `1px solid ${cor ? cor.borda : COR.borda}`, borderRadius: 12, padding: '12px 14px' }}>
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: COR.suave }}>{rotulo}</div>
      <div style={{ fontSize: 20, fontWeight: 800, marginTop: 4, fontVariantNumeric: 'tabular-nums', color: cor ? cor.texto : COR.texto }}>{valor}</div>
      {reais && <div style={{ fontSize: 13, fontWeight: 600, marginTop: 1, fontVariantNumeric: 'tabular-nums', color: COR.suave }}>{reais}</div>}
      {nota && <div style={{ fontSize: 12, color: COR.suave, marginTop: 2 }}>{nota}</div>}
    </div>
  );
  const op = (x) => <div style={{ alignSelf: 'center', fontSize: 20, fontWeight: 800, color: COR.suave }}>{x}</div>;
  const verde = { fundo: COR.verdeClaro, borda: COR.verde, texto: COR.verdeForte };
  const vermelho = { fundo: '#fdecea', borda: '#f0a39d', texto: COR.vermelho };
  return (
    <Painel titulo="Cruzamento: pivôs × contratos × pagamentos" semRolagem
      subtitulo="Marque os pivôs, os contratos e os pagamentos que andam juntos. Tudo na tela passa a considerar só o que está marcado: produção, vendido, falta produzir, casamento e pluma para pagar.">
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <div style={coluna}>
          <div style={cab}>{todos(tal.filter((l) => l.incluido).length, tal.length, (v) => aoTalhoes(tal.map((l) => l.talhao_id), v))}
            Pivôs <span style={dir}>{fmtNum(volume.area, 0)} ha · {tn(prod)}</span></div>
          <div style={lista}>
            {tal.map((l) => (
              <label key={l.talhao_id} style={item(l.incluido)}>
                <input type="checkbox" checked={l.incluido} onChange={(e) => aoTalhoes([l.talhao_id], e.target.checked)} />
                <span style={{ fontWeight: 600 }}>{l.talhao}</span>
                <span style={dir}>{fmtNum(l.area, 0)} ha · {tn(l.producao_pluma)}<span style={{ display: 'block', fontSize: 11, color: COR.suave }}>{ar(l.producao_pluma)}</span></span>
              </label>
            ))}
          </div>
        </div>
        <div style={coluna}>
          <div style={cab}>{todos(ctrMarc.length, contratos.length, (v) => aoContratos(contratos.map((c) => c.id), v))}
            Contratos <span style={dir}>{tn(vend)}</span></div>
          <div style={lista}>
            {naOrdem(contratos).map((c) => {
              const ativo = !foraContratos.has(String(c.id));
              return (
                <label key={c.id} style={item(ativo)}>
                  <input type="checkbox" checked={ativo} onChange={(e) => aoContratos([c.id], e.target.checked)} />
                  <span style={{ minWidth: 0 }}>
                    <span style={{ fontWeight: 600 }}>{curto(c.cliente)}</span>
                    <span style={{ display: 'block', fontSize: 11, color: COR.suave }}>{c.documento}{c.finalizado ? ' · finalizado' : ''}</span>
                    {c.cessao && <Cedido itens={c.cessao} moeda={c.moeda} />}
                  </span>
                  <span style={dir}>{c.unidade === '@' ? <>{tn(c.vendido)} <span style={{ fontSize: 11, color: COR.suave }}>· {ar(c.vendido)}</span></> : `${fmtNum(c.vendido, 0)} ${c.unidade}`}<span style={{ display: 'block', fontSize: 11, color: COR.suave }}>{fmtMoeda(c.valor, c.moeda, { compacto: true })}</span></span>
                </label>
              );
            })}
          </div>
        </div>
        <div style={coluna}>
          <div style={cab}>{todos(cmpMarc.length, compras.length, (v) => aoCompras(compras.map((c) => c.id), v))}
            Pagamentos <span style={dir}>{usd(pagar)}</span></div>
          <div style={lista}>
            {compras.slice().sort((a, b) => a.mes.localeCompare(b.mes) || a.fornecedor.localeCompare(b.fornecedor, 'pt-BR')).map((c) => {
              const ativo = !foraCompras.has(String(c.id));
              return (
                <label key={c.id} style={item(ativo)}>
                  <input type="checkbox" checked={ativo} onChange={(e) => aoCompras([c.id], e.target.checked)} />
                  <span><span style={{ fontWeight: 600 }}>{c.fornecedor}</span><span style={{ display: 'block', fontSize: 11, color: COR.suave }}>{rotuloMes(c.mes)}</span></span>
                  <span style={dir}>{usd(c.valor)}</span>
                </label>
              );
            })}
            {!compras.length && <div style={{ ...s.aviso, padding: 12 }}>Sem pagamentos de algodão.</div>}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'stretch' }}>
        {caixa('Produção dos pivôs', tn(prod), `${ar(prod)} de pluma · ${fmtNum(volume.area, 0)} ha`)}
        {op('−')}
        {caixa('Vendido nos contratos', tn(vend), `${ar(vend)} · ${ctrMarc.length} contratos`)}
        {op('=')}
        {caixa(sobra >= 0 ? 'Sobra para vender' : 'Falta produzir', tn(Math.abs(sobra)), <>
          {ar(Math.abs(sobra))}{volume.area > 0 && sobra < 0 ? ` · +${fmtNum(-sobra / volume.area, 1)} @/ha de pluma` : ''}
        </>, sobra >= 0 ? verde : vermelho)}
        {vendaSobra > 0 && op('→')}
        {vendaSobra > 0 && caixa('Venda projetada da sobra (líquido)', usd(vendaSobra * fatorSenar), <>
          bruto {usd(vendaSobra)} − SENAR {fmtNum(senarPct, 1)}% {usd(vendaSobra * (1 - fatorSenar))}
          <span style={{ display: 'block' }}>{ar(sobra)} × US$ {fmtNum(preco, 2)}/@ (preço médio dos contratos)</span>
        </>, verde, dolMed ? `≈ ${fmtMoeda(vendaSobra * fatorSenar * dolMed, 'R$', { casas: 0 })} (dólar médio ${fmtNum(dolMed, 4)})` : null)}
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'stretch', marginTop: 10 }}>
        {caixa('Recebimentos dos contratos', usd(receber), 'US$ + R$ convertidos pelo dólar de cada mês, sem descontar o SENAR', null, emReais(receberBrl))}
        {op('−')}
        {caixa(`SENAR (${fmtNum(senarPct, 1)}%)`, usd(senarUsd), `sobre os recebimentos · líquido ${usd(receber - senarUsd)}`, null, okBrl ? `≈ ${fmtMoeda(senarBrl, 'R$', { casas: 0 })} (dólar de cada mês)` : null)}
        {op('−')}
        {caixa('Pagamentos', usd(pagar), preco ? `= ${tn(pagar / preco)} de pluma · ${ar(pagar / preco)} (US$ ${fmtNum(preco, 2)}/@)` : `${cmpMarc.length} pagamentos`, null, emReais(pagarBrl))}
        {op('=')}
        {caixa(saldoUsd >= 0 ? 'Sobra líquida em US$' : 'Falta em US$ (líquido)', usd(Math.abs(saldoUsd)),
          saldoUsd >= 0 ? 'recebimentos − SENAR − pagamentos' : `vender mais ${tn(plumaExtra)} (${ar(plumaExtra)})${sobra > 0 ? (sobra >= plumaExtra ? ' · a sobra dos pivôs cobre' : ' · a sobra dos pivôs não cobre') : ''}`,
          saldoUsd >= 0 ? verde : vermelho, emReais(saldoUsd >= 0 ? receberBrl - senarBrl - pagarBrl : pagarBrl - receberBrl + senarBrl))}
      </div>
    </Painel>
  );
}

/** Campo numérico que grava ao sair (ou Enter). */
function CampoParam({ rotulo, valor, aoSalvar }) {
  const [v, setV] = useState(String(valor ?? ''));
  useEffect(() => { setV(String(valor ?? '')); }, [valor]);
  const salvar = () => {
    const n = Number(String(v).replace(',', '.'));
    if (Number.isFinite(n) && n > 0 && n !== Number(valor)) aoSalvar(n); else setV(String(valor ?? ''));
  };
  return (
    <label style={s.campo}>
      {rotulo}
      <input style={{ ...campoNum, width: 150, height: 44 }} value={v} inputMode="decimal" onChange={(e) => setV(e.target.value)}
        onBlur={salvar} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
    </label>
  );
}

function CampoTalhao({ valor, padrao, aoSalvar }) {
  const [v, setV] = useState(String(valor ?? ''));
  useEffect(() => { setV(String(valor ?? '')); }, [valor]);
  const salvar = () => {
    const t = String(v).trim();
    if (t === String(valor ?? '')) return;
    if (t === '') { aoSalvar(null); return; }
    const n = Number(t.replace(',', '.'));
    if (Number.isFinite(n) && n >= 0 && n <= 1000) aoSalvar(n); else setV(String(valor ?? ''));
  };
  return (
    <input style={{ ...campoNum, borderColor: valor !== '' ? COR.verde : COR.borda }} value={v} placeholder={fmtNum(padrao, 0)}
      title="Vazio: usa a produtividade padrão" inputMode="decimal" onChange={(e) => setV(e.target.value)} onBlur={salvar}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
  );
}

/** A conta da produção: área × produtividade = caroço; × rendimentos = pluma e semente (o vendido está no cruzamento). */
function ResumoProducao({ volume }) {
  const KG = 15;
  const { area, producao: p, parametros: par, necessaria } = volume;
  const kgPluma = p.pluma * KG;
  const kgCaroco = p.caroco * KG;
  const caixa = { background: '#f8faf8', border: `1px solid ${COR.borda}`, borderRadius: 12, padding: '12px 14px', minWidth: 150, flex: '1 1 150px' };
  const rot = { fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: COR.suave };
  const grande = { fontSize: 20, fontWeight: 800, marginTop: 4, fontVariantNumeric: 'tabular-nums' };
  const peq = { fontSize: 12, color: COR.suave, marginTop: 2, fontVariantNumeric: 'tabular-nums' };
  const op = { alignSelf: 'center', fontSize: 20, fontWeight: 800, color: COR.suave };
  const t = (arrobas, kg) => `${fmtNum(arrobas, 0)} @ · ${fmtNum(kg, 0)} kg`;
  return (
    <div style={{ marginBottom: 18 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'stretch' }}>
        <div style={caixa}><div style={rot}>Área no cálculo</div><div style={grande}>{fmtNum(area, 0)} ha</div><div style={peq}>{volume.talhoes_incluidos} talhões</div></div>
        <div style={op}>×</div>
        <div style={caixa}><div style={rot}>Produtividade</div><div style={grande}>{fmtNum(p.caroco_ha, 0)} @/ha</div><div style={peq}>algodão em caroço</div></div>
        <div style={op}>=</div>
        <div style={caixa}>
          <div style={rot}>Algodão em caroço</div><div style={grande}>{fmtNum(kgCaroco / 1000, 1)} t</div><div style={peq}>{t(p.caroco, kgCaroco)}</div>
          {p.rolinhos != null && <div style={{ ...peq, color: COR.texto, fontWeight: 700 }}>≈ {fmtNum(p.rolinhos, 0)} rolinhos de {fmtNum(par.peso_rolinho, 0)} kg</div>}
        </div>
        <div style={op}>→</div>
        <div style={{ ...caixa, background: COR.verdeClaro, borderColor: COR.verde }}>
          <div style={rot}>Pluma ({fmtNum(par.rendimento_pluma, 1)}%)</div><div style={grande}>{fmtNum(kgPluma / 1000, 1)} t</div><div style={peq}>{t(p.pluma, kgPluma)}</div>
        </div>
        <div style={caixa}>
          <div style={rot}>Caroço / semente ({fmtNum(par.rendimento_caroco, 1)}%)</div><div style={grande}>{fmtNum(p.semente_t, 1)} t</div><div style={peq}>{fmtNum(p.semente_t * 1000, 0)} kg</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
        <div style={{ ...caixa, flex: '2 1 320px' }}>
          <Comparativo necessaria={necessaria.pluma_ha} estimada={p.pluma_ha} />
        </div>
      </div>
    </div>
  );
}

/** Barra: produtividade necessária × estimada (pluma, @/ha). */
function Comparativo({ necessaria, estimada }) {
  if (necessaria == null || estimada == null) return null;
  const max = Math.max(necessaria, estimada) * 1.1 || 1;
  const ok = estimada >= necessaria;
  return (
    <div>
      <div style={{ ...s.campo, marginBottom: 8 }}>Pluma por hectare: estimada × necessária</div>
      <div style={{ position: 'relative', height: 22, background: COR.trilha, borderRadius: 999 }}>
        <div style={{ position: 'absolute', inset: 0, width: `${(estimada / max) * 100}%`, background: ok ? COR.verde : '#f0a39d', borderRadius: 999 }} />
        <div title="necessária" style={{ position: 'absolute', top: -4, bottom: -4, left: `${(necessaria / max) * 100}%`, width: 3, background: COR.texto, borderRadius: 2 }} />
      </div>
      <div style={{ fontSize: 13, marginTop: 6, color: ok ? COR.verdeForte : COR.vermelho, fontWeight: 600 }}>
        {fmtNum(estimada, 1)} @/ha estimada · {fmtNum(necessaria, 1)} @/ha necessária ({ok ? 'sobra' : 'falta'} {fmtNum(Math.abs(estimada - necessaria), 1)} @/ha)
      </div>
    </div>
  );
}

/** Colunas por mês: os contratos (arrastáveis) e, embaixo, entregas, recebimentos, compras, saldo e acumulado. */
function Grade({ casamento, pecas: contratos, aoMover, aoAbrir, converterReais, sugestao = new Map(), simulacao = false }) {
  const [sobre, setSobre] = useState(null);
  const arrastando = useRef(null);
  const { meses, linhas } = casamento;
  if (!meses.length) return <div style={s.aviso}>Sem contratos ativos nem compras nesta safra.</div>;
  const porMes = new Map(meses.map((m) => [m, contratos.filter((c) => c.mes === m)]));
  const fora = contratos.filter((c) => !meses.includes(c.mes));
  // mês com contrato: coluna larga (cartões); mês vazio: estreita
  const larg = meses.map((m) => (porMes.get(m).length ? 150 : 104));
  const col = `150px ${larg.map((l) => (l > 100 ? `minmax(${l}px, 1fr)` : `${l}px`)).join(' ')} 140px`; // + coluna Total
  const celula = { padding: '8px 10px', borderTop: `1px solid ${COR.linha}`, ...s.num, fontSize: 13 };
  const rot = { padding: '8px 10px', borderTop: `1px solid ${COR.linha}`, fontSize: 12, fontWeight: 700, color: COR.suave, textTransform: 'uppercase', letterSpacing: '0.04em' };
  // insumo: linha dos pagamentos de insumos (fundo vermelho-claro, rótulo em vermelho), como na planilha
  // tot: 'soma' (fluxo do período), 'ultimo' (acumulados: o valor final) ou um número já calculado
  const linha = (titulo, campo, fmt, estilo = () => ({}), dica = () => '', insumo = false, tot = 'soma') => {
    const total = typeof tot === 'number' ? tot : tot === 'ultimo' ? (linhas.length ? linhas[linhas.length - 1][campo] : 0)
      : linhas.reduce((t, l) => t + (Number(l[campo]) || 0), 0);
    return (
      <>
        <div style={{ ...rot, ...(insumo ? { background: '#fdecea', color: COR.vermelho, borderRadius: '8px 0 0 8px' } : {}) }}>{titulo}</div>
        {linhas.map((l) => <div key={l.mes} title={dica(l) || undefined}
          style={{ ...celula, ...(insumo ? { background: '#fdecea', color: COR.vermelho, fontWeight: 700 } : {}), ...estilo(l[campo]) }}>{l[campo] ? fmt(l[campo]) : '–'}</div>)}
        <div title={tot === 'ultimo' ? 'Valor no fim do período' : typeof tot === 'number' ? '' : 'Soma do período'}
          style={{ ...celula, background: insumo ? '#f9d9d5' : '#eef2ee', fontWeight: 800, ...(insumo ? { color: COR.vermelho } : {}), ...estilo(total), borderRadius: '0 8px 8px 0' }}>
          {total ? fmt(total) : '–'}
        </div>
      </>
    );
  };
  const entre = (txt) => `(${txt})`;
  // título de bloco, de ponta a ponta da grade
  const secao = (titulo, cor, fundo) => (
    <div style={{ gridColumn: '1 / -1', marginTop: 14, padding: '6px 10px', borderRadius: 8, background: fundo, color: cor,
      fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{titulo}</div>
  );
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ display: 'grid', gridTemplateColumns: col, minWidth: 150 + 146 + larg.reduce((t, l) => t + l + 6, 0) }}>
        <div />
        {meses.map((m) => <div key={m} style={{ ...s.th, textAlign: 'center', borderBottom: 'none' }}>{rotuloMes(m)}</div>)}
        <div style={{ ...s.th, textAlign: 'right', borderBottom: 'none', paddingRight: 10 }}>Total</div>
        <div style={{ ...rot, borderTop: 'none' }}>Contratos<div style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, marginTop: 4 }}>{simulacao ? 'mês do recebimento simulado' : 'arraste para mudar o mês'}</div></div>
        {meses.map((m) => (
          <div key={m}
            onDragOver={(e) => { if (simulacao) return; e.preventDefault(); setSobre(m); }}
            onDragLeave={() => setSobre((x) => (x === m ? null : x))}
            onDrop={(e) => { e.preventDefault(); setSobre(null); if (arrastando.current) aoMover(arrastando.current, m); arrastando.current = null; }}
            style={{ minHeight: 120, padding: 6, margin: '0 3px', borderRadius: 12, background: sobre === m ? COR.verdeClaro : '#f8faf8',
              border: `1px dashed ${sobre === m ? COR.verde : 'transparent'}`, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {porMes.get(m).map((c) => <CartaoContrato key={`${c.contrato_id}-${c.parte}`} c={c} aoArrastar={() => { arrastando.current = c; }}
              aoMover={(n) => aoMover(c, somarMes(c.mes, n))} incluido={c.moeda === 'US$' || converterReais} aoAbrir={() => aoAbrir(c)}
              sugerido={!c.dividido && sugestao.get(c.contrato_id) && sugestao.get(c.contrato_id) !== c.mes ? sugestao.get(c.contrato_id) : null}
              aoUsar={(mes) => aoMover(c, mes)} simulacao={simulacao} />)}
          </div>
        ))}
        <div />
        {secao('Produção e vendas', COR.verdeForte, '#eef6ee')}
        {linhas.some((l) => l.producao_pluma) && linha('Produção dos talhões (t)', 'producao_pluma', (v) => <Qt a={v} cor={COR.verdeForte} />, () => ({}), () => 'Pluma dos talhões marcados, no mês de recebimento de cada talhão (vazio: o de entrega)')}
        {linha('(+) Entregas dos contratos (t)', 'entregas_pluma', (v) => <Qt a={v} />)}
        {linha('(+) Recebimentos US$', 'receber_usd', usd, () => ({ color: COR.verdeForte }), () => 'Contratos em US$ (sem a parte fixada em R$)')}
        {linhas.some((l) => l.entradas_brl) && linha('(+) Recebimentos R$', 'entradas_brl', reais, () => ({ color: COR.verdeForte }),
          (l) => [l.receber_fixado_brl ? `Fixado em R$: R$ ${fmtNum(l.receber_fixado_brl, 0)} (US$ ${fmtNum(l.receber_fixado_usd, 0)} × câmbio fixado)` : '',
            l.receber_brl ? `Contratos em R$: R$ ${fmtNum(l.receber_brl, 0)}` : ''].filter(Boolean).join('\n'))}

        {secao('Pagamentos de insumos', COR.vermelho, '#fdecea')}
        {linha('(−) Pagamentos US$', 'pagar_usd', (v) => entre(usd(v)), () => ({}), () => 'Compras de algodão em dólar (sem as de câmbio travado)', true)}
        {linhas.some((l) => l.pagar_brl) && linha('(−) Pagamentos R$', 'pagar_brl', (v) => entre(reais(v)), () => ({}),
          (l) => `Compras em R$ e compras em US$ com câmbio travado${l.travado_usd_pedido ? `\nTravadas: US$ ${fmtNum(l.travado_usd_pedido, 0)} do pedido = R$ ${fmtNum(l.travado_brl, 0)}` : ''}${l.pagar_brl_em_usd ? `\nNo saldo em US$: R$ ÷ dólar do mês = US$ ${fmtNum(l.pagar_brl_em_usd, 0)}` : ''}${l.pagar_brl_sem_dolar ? `\nSem dólar do mês: R$ ${fmtNum(l.pagar_brl_sem_dolar, 0)} fora do saldo em US$` : ''}`, true)}
        {linha('(−) Em pluma (t)', 'pluma_para_pagar', (v) => <><span style={{ fontWeight: 700 }}>({tn(v)})</span><span style={{ display: 'block', fontSize: 11, fontWeight: 400 }}>({ar(v)})</span></>,
          () => ({}), () => 'Pagamentos do mês (US$ + R$ ÷ dólar do mês) ÷ preço médio dos contratos', true)}

        {secao('Saldo', COR.texto, '#f4f7f4')}
        {linha('Saldo do mês US$', 'saldo_usd', usd, (v) => ({ color: corSaldo(v), fontWeight: 700 }), () => 'Só o que é em dólar: recebimentos US$ − pagamentos US$')}
        {linha('Acumulado US$', 'acumulado_usd', usd, (v) => ({ color: corSaldo(v), fontWeight: 800, ...(v < -0.005 ? { background: '#fdecea' } : {}) }), () => '', false, 'ultimo')}
        {linha('Saldo do mês R$', 'saldo_brl', reais, (v) => ({ color: corSaldo(v), fontWeight: 700 }), () => 'Só o que é em reais: recebimentos R$ (contratos em R$ e fixados) − pagamentos R$')}
        {linha('Acumulado R$', 'acumulado_brl', reais, (v) => ({ color: corSaldo(v), fontWeight: 800, ...(v < -0.005 ? { background: '#fdecea' } : {}) }), () => '', false, 'ultimo')}
        {linhas.some((l) => l.producao_pluma) && linha('Produção − insumos', 'producao_acumulada', (v) => <Qt a={v} sinal cor={corSaldo(v)} />, () => ({}), () => 'Produção dos talhões − insumos em pluma, acumulado', false, 'ultimo')}
        {linha('Contratos − insumos', 'pluma_acumulada', (v) => <Qt a={v} sinal cor={corSaldo(v)} />, () => ({}), () => 'Entregas dos contratos − insumos em pluma, acumulado', false, 'ultimo')}
        {linhas.some((l) => l.dolar) && linha('Dólar do mês', 'dolar', (v) => `R$ ${fmtNum(v, 4)}`, () => ({ color: COR.suave }), (l) => (l.dolar_codigo ? `${l.dolar_tipo === 'ptax' ? 'PTAX' : 'Dólar futuro B3'} ${l.dolar_codigo}` : ''),
          false, Number((casamento.totais && casamento.totais.dolar_medio) || 0))}
      </div>
      {fora.length > 0 && <div style={{ ...s.aviso, marginTop: 8, ...(simulacao ? { color: COR.vermelho, fontWeight: 600 } : {}) }}>
        {simulacao ? `Sem recebimento na simulação (a pluma simulada não chega a eles): ${fora.map((c) => `${curto(c.cliente)} ${c.documento}${c.dividido ? ` parte ${c.parte + 1}` : ''}`).join(' · ')}.` : `${fora.length} contratos sem mês.`}
      </div>}
    </div>
  );
}

/** Valor inteiro em reais (grade do casamento). */
const reais = (v) => (v < 0 ? `– ${fmtMoeda(-v, 'R$', { casas: 0 })}` : fmtMoeda(v, 'R$', { casas: 0 }));

/** Verde bem claro dos contratos com preço simulado (CTZ + basis), no casamento e na formação de preço. */
const VERDE_SIMULADO = '#f2faed';
const ehSimulado = (c) => c.fonte_valor === 'formacao' && Boolean(c.preco_portal && c.preco_portal.tipo === 'simulado');

/** Valor em formato de moeda no campo: milhar com ponto; centavos só se houver (429.897 / 429.897,50). */
const fmtValor = (n) => fmtNum(n, Math.round(Number(n) * 100) % 100 === 0 ? 0 : 2);

/** Meses 'AAAA-MM' de a até b (inclusive). */
function mesesEntre(a, b) {
  const r = [];
  for (let m = a; m && b && m <= b && r.length < 60; m = somarMes(m, 1)) r.push(m);
  return r;
}
/** O mês planejado cai fora do prazo de entrega do contrato? */
function foraDoPrazo(mes, prazo) {
  if (!mes || !prazo) return false;
  return Boolean((prazo.de && mes < prazo.de.slice(0, 7)) || (prazo.ate && mes > prazo.ate.slice(0, 7)));
}
const dataBr = (d) => (d ? d.split('-').reverse().join('/') : '…');
const rotuloPrazo = (p) => (p ? `${p.de ? rotuloMes(p.de.slice(0, 7)) : '…'} a ${p.ate ? rotuloMes(p.ate.slice(0, 7)) : '…'}` : '');
const textoPrazo = (p) => (p ? `${p.de || p.ate ? `Entrega: ${dataBr(p.de)} a ${dataBr(p.ate)}` : ''}${p.pagamento ? `${p.de || p.ate ? '\n' : ''}Pagamento: ${p.pagamento}` : ''}` : '');

/** Valor do contrato para a cessão: sem descontar o SENAR (o valor do casamento já é o bruto). */
// eslint-disable-next-line no-unused-vars
function valorParaCessao(c, senarPct = 0.2) {
  return Number(c.a_receber) || 0;
}


/**
 * Cessão de crédito em linhas: cessionário e valor (na moeda do contrato); a quantidade cedida sai do valor ÷ preço
 * do contrato sem descontar o SENAR (valor bruto ÷ quantidade a entregar). O que passar do valor do contrato fica
 * limitado, e o saldo vai (ao salvar) para o contrato escolhido, com sugestão do que tem valor livre.
 */
function Cessoes({ linhas, aoMudar, num, moeda, valorTotal, arrobas, emT, candidatos = [], destinoEf = () => null, aoDestino = () => {} }) {
  const precoAr = arrobas > 0 && valorTotal > 0 ? valorTotal / arrobas : null; // moeda por @
  const qtd = (v) => (precoAr && v > 0 ? v / precoAr : null); // @
  const qt = (a) => (a == null ? '–' : emT ? `${fmtNum((a * KG_AR) / 1000, 1)} t` : `${fmtNum(a, 0)}`);
  // limitado ao valor do contrato, linha a linha (na ordem)
  const lim = []; let resta = valorTotal > 0 ? valorTotal : Infinity;
  for (const l of linhas) { const v = num(l.v); const cabe = Math.min(v, resta); resta -= cabe; lim.push({ v, cabe, sobra: v - cabe }); }
  const saldo = limitarCessao(linhas.map((l) => ({ cessionario: l.cessionario.trim() || 'sem nome', valor: num(l.v) > 0 ? num(l.v) : null })), valorTotal).saldo;
  const saldoV = saldo.reduce((t, l) => t + l.valor, 0);
  const totalV = lim.reduce((t, l) => t + l.cabe, 0);
  const totalA = qtd(totalV);
  const passou = saldoV > 0.5;
  const para = destinoEf(saldo);
  const mudar = (i, campo, v) => aoMudar(linhas.map((x, j) => (j === i ? { ...x, [campo]: v } : x)));
  const peq = { fontSize: 11, color: COR.suave, fontWeight: 400, textTransform: 'none', letterSpacing: 0 };
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ ...s.campo, marginBottom: 4 }}>Cessão de crédito</div>
      {linhas.length > 0 && (
        <table style={{ ...s.tabela, marginBottom: 4 }}>
          <thead>
            <tr>
              <th style={s.th}>Cessionário</th>
              <th style={{ ...s.th, ...s.num }}>Valor ({moeda})</th>
              <th style={{ ...s.th, ...s.num }}>Quantidade</th>
              <th style={s.th} />
            </tr>
          </thead>
          <tbody>
            {linhas.map((l, i) => (
              <tr key={i}>
                <td style={s.td}><input value={l.cessionario} placeholder="ex.: Syngenta" maxLength={255} style={{ ...campoNum, width: 220, textAlign: 'left' }}
                  onChange={(e) => mudar(i, 'cessionario', e.target.value)} /></td>
                <td style={{ ...s.td, ...s.num }}><input value={l.v} inputMode="decimal" placeholder="0,00" style={{ ...campoNum, width: 150 }}
                  onChange={(e) => mudar(i, 'v', e.target.value)}
                  onBlur={() => num(l.v) > 0 && mudar(i, 'v', fmtValor(num(l.v)))} /></td>
                <td style={{ ...s.td, ...s.num }}>
                  <b>{qt(qtd(lim[i].cabe))}</b>
                  {emT && qtd(lim[i].cabe) != null && <span style={{ display: 'block', fontSize: 11, color: COR.suave }}>{fmtNum(qtd(lim[i].cabe), 0)} @</span>}
                  {lim[i].sobra > 0.005 && (
                    <span style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#9a5800' }}>
                      {lim[i].cabe > 0.005 ? `limitado a ${fmtMoeda(lim[i].cabe, moeda, { casas: 0 })}` : 'não cabe neste contrato'}
                    </span>
                  )}
                </td>
                <td style={s.td}><button type="button" style={{ all: 'unset', cursor: 'pointer', color: COR.vermelho, fontSize: 13 }}
                  onClick={() => aoMudar(linhas.filter((_, j) => j !== i))}>remover</button></td>
              </tr>
            ))}
            {linhas.length > 1 && (
              <tr style={{ fontWeight: 800 }}>
                <td style={s.td}>Total cedido neste contrato</td>
                <td style={{ ...s.td, ...s.num }}>{fmtMoeda(totalV, moeda, { casas: 0 })}</td>
                <td style={{ ...s.td, ...s.num }}>{qt(totalA)}</td>
                <td style={s.td} />
              </tr>
            )}
          </tbody>
        </table>
      )}
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" style={{ ...s.botaoSec, padding: '6px 12px', fontSize: 13 }}
          onClick={() => aoMudar([...linhas, { cessionario: '', v: '' }])}>+ cessionário</button>
        <span style={{ ...peq, fontSize: 12 }}>
          {!linhas.length ? 'sem cessão'
            : precoAr == null ? 'informe o valor do contrato para calcular a quantidade'
              : `preço sem descontar o SENAR ${fmtMoeda(precoAr, moeda, { casas: 2 })}/@${totalV > 0 ? ` · cedido ${fmtNum((totalV / valorTotal) * 100, 1)}% do contrato · livre ${fmtMoeda(Math.max(0, valorTotal - totalV), moeda, { casas: 0 })} (${qt(Math.max(0, arrobas - (totalA || 0)))})` : ''}`}
        </span>
      </div>
      {passou && (
        <div style={{ marginTop: 8, padding: '10px 12px', borderRadius: 10, background: '#fff1dc', color: '#7a4600', fontSize: 13 }}>
          <b>Saldo de {fmtMoeda(saldoV, moeda, { casas: 0 })}</b> ({saldo.map((l) => `${l.cessionario} ${fmtMoeda(l.valor, moeda, { casas: 0 })}`).join(', ')}) passa do valor deste contrato
          e foi limitado. Ceder o saldo em:
          <span style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
            <select value={para == null ? '' : String(para)} onChange={(e) => aoDestino(e.target.value)} style={{ ...SEL, width: 'auto', minWidth: 320, background: '#fff' }}>
              <option value="">não ceder o saldo</option>
              {candidatos.map((o) => (
                <option key={o.id} value={String(o.id)}>
                  {curto(o.cliente)} · {o.documento} · {rotuloMes(o.mes)} · livre {fmtMoeda(o.livre, o.moeda, { casas: 0 })}{emT ? ` (${fmtNum((o.livre_ar * KG_AR) / 1000, 1)} t)` : ''}
                  {o.livre < saldoV - 0.5 ? ' · não cabe tudo' : ''}
                </option>
              ))}
            </select>
            <span style={{ fontSize: 12 }}>
              {para == null ? 'o saldo fica fora (não é gravado)'
                : (candidatos.find((o) => o.id === para) || {}).livre < saldoV - 0.5 ? 'esse contrato não tem livre para o saldo todo: o que passar fica limitado lá também, ao abrir'
                  : 'ao salvar, o saldo vira cessão nesse contrato'}
            </span>
          </span>
          {!candidatos.length && <span style={{ display: 'block', marginTop: 4 }}>Nenhum outro contrato em {moeda} com valor livre.</span>}
        </div>
      )}
    </div>
  );
}

/** Nome comparável (fornecedor × cessionário): maiúsculas, sem acento nem espaços extras. */
const nomeChave = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const mesmoNome = (a, b) => { const x = nomeChave(a); const y = nomeChave(b); return Boolean(x && y) && (x.startsWith(y) || y.startsWith(x)); };

/**
 * Estudo do que dá para fixar em R$ nos contratos em US$: a parte cedida a fornecedor de insumo (cessionário que também
 * é fornecedor de compra em US$, ex.: Syngenta) fica em dólar, porque paga uma conta em dólar; a cedida a banco (ex.:
 * BOCOM) e a livre podem ser fixadas. O dólar livre paga antes as compras em US$ sem cessão de insumo que as cubra.
 */
function EstudoFixacao({ contratos, compras, dolarDe, aoAbrir }) {
  // compras em US$ que pagam em dólar (as de câmbio travado já estão em R$)
  const comprasUsd = compras.filter((c) => (c.moeda || 'US$') === 'US$' && !(Number(c.cambio) > 0));
  const fornecedores = [...new Set(comprasUsd.map((c) => c.fornecedor))];
  const usd = contratos.filter((c) => c.moeda === 'US$' && Number(c.a_receber) > 0);
  // um botão por cessionário (SYNGENTA e Syngenta são o mesmo)
  const cessionarios = [...new Map(usd.flatMap((c) => (c.cessao || []).map((l) => [nomeChave(l.cessionario), l.cessionario]))).values()];
  const [tipo, setTipo] = useState({}); // nomeChave(cessionário) → 'insumo' | 'banco' (escolha na tela; padrão pelo nome)
  const tipoDe = (q) => tipo[nomeChave(q)] || (fornecedores.some((f) => mesmoNome(f, q)) ? 'insumo' : 'banco');
  const linhas = usd.map((c) => {
    const valor = Number(c.a_receber) || 0;
    const ces = (c.cessao || []).filter((l) => Number(l.valor) > 0);
    const insumo = Math.min(valor, ces.filter((l) => tipoDe(l.cessionario) === 'insumo').reduce((t, l) => t + Number(l.valor), 0));
    const banco = Math.min(valor - insumo, ces.filter((l) => tipoDe(l.cessionario) === 'banco').reduce((t, l) => t + Number(l.valor), 0));
    const livre = Math.max(0, valor - insumo - banco);
    // a parte já fixada em R$ sai primeiro do cedido a banco, depois do livre
    const fixado = c.fixacao_brl ? valor * c.fixacao_brl.fracao : 0;
    const fixBanco = Math.min(banco, fixado);
    const fixLivre = Math.min(livre, fixado - fixBanco);
    const precoAr = Number(c.a_entregar) > 0 ? valor / Number(c.a_entregar) : 0; // US$/@ sem descontar o SENAR
    const d = dolarDe(c.mes);
    return { c, valor, insumo, banco, livre, fixado, bancoResta: banco - fixBanco, livreResta: livre - fixLivre, precoAr, dolar: d ? d.valor : null,
      quem: ces.map((l) => l.cessionario) };
  });
  // compras em US$ por fornecedor, cobertas pelas cessões de insumo a ele
  const porForn = fornecedores.map((f) => {
    const devido = comprasUsd.filter((c) => c.fornecedor === f).reduce((t, c) => t + (Number(c.valor) || 0), 0);
    const cedido = usd.flatMap((c) => c.cessao || []).filter((l) => tipoDe(l.cessionario) === 'insumo' && mesmoNome(f, l.cessionario))
      .reduce((t, l) => t + (Number(l.valor) || 0), 0);
    return { f, devido, coberto: Math.min(devido, cedido) };
  });
  const soma = (ls, k) => ls.reduce((t, l) => t + (Number(l[k]) || 0), 0);
  const comprasTot = soma(porForn, 'devido');
  const cobertas = soma(porForn, 'coberto');
  const descoberto = comprasTot - cobertas; // compras em US$ que o dólar livre tem que pagar
  const bancoResta = soma(linhas, 'bancoResta');
  const livreResta = soma(linhas, 'livreResta');
  // mês a mês: o dólar livre de cada contrato (ou parte) entra no mês de recebimento e as compras em US$ sem cessão de
  // insumo saem no mês do pagamento; fixar tira dólar do mês do contrato em diante, então o acumulado não pode ficar
  // negativo em nenhum mês. Fixa primeiro os contratos mais tarde (afetam menos meses): é o máximo possível.
  const pecasLivres = linhas.flatMap((l) => (l.c.partes && l.c.partes.length ? l.c.partes : [{ mes: l.c.mes, fracao: 1 }])
    .map((pt) => ({ l, mes: pt.mes, livre: l.livreResta * pt.fracao, x: 0 })));
  const pagoMes = {};
  for (const c of comprasUsd) {
    const pf = porForn.find((x) => x.f === c.fornecedor);
    const parte = pf && pf.devido > 0 ? 1 - pf.coberto / pf.devido : 1; // o que a cessão de insumo não cobre
    pagoMes[c.mes] = (pagoMes[c.mes] || 0) + (Number(c.valor) || 0) * parte;
  }
  const mesesE = [...new Set([...pecasLivres.map((p) => p.mes), ...Object.keys(pagoMes)].filter(Boolean))].sort();
  const entraMes = Object.fromEntries(mesesE.map((m) => [m, pecasLivres.filter((p) => p.mes === m).reduce((t, p) => t + p.livre, 0)]));
  let ac = 0;
  const acumAntes = mesesE.map((m) => { ac += entraMes[m] - (pagoMes[m] || 0); return ac; });
  const folga = [...acumAntes];
  for (const pc of [...pecasLivres].sort((a, b) => String(b.mes).localeCompare(String(a.mes)))) {
    const i = mesesE.indexOf(pc.mes);
    if (i < 0) continue;
    const cabe = Math.min(...folga.slice(i));
    pc.x = Math.max(0, Math.min(pc.livre, cabe));
    for (let k = i; k < folga.length; k += 1) folga[k] -= pc.x;
  }
  for (const l of linhas) l.livreFixavel = pecasLivres.filter((p) => p.l === l).reduce((t, p) => t + p.x, 0);
  const livreFixavel = soma(linhas, 'livreFixavel');
  const podeFixar = bancoResta + livreFixavel;
  const mesesFalta = mesesE.filter((m, i) => acumAntes[i] < -0.5);
  const sobraLivre = livreResta - descoberto;
  // preço e dólar médios, ponderados pelo valor, para passar o US$ a t e a R$
  const vTot = soma(linhas, 'valor');
  const arTot = linhas.reduce((t, l) => t + (Number(l.c.a_entregar) || 0), 0);
  const precoMedio = arTot > 0 ? vTot / arTot : 0;
  const comDol = linhas.filter((l) => l.dolar);
  const dolMedio = comDol.length ? comDol.reduce((t, l) => t + l.valor * l.dolar, 0) / soma(comDol, 'valor') : null;
  const u = (v) => fmtMoeda(v, 'US$', { casas: 0 });
  const r = (v) => fmtMoeda(v, 'R$', { casas: 0 });
  const ar = (v) => (precoMedio > 0 ? v / precoMedio : 0);
  const ou = (v) => (v > 0.5 ? u(v) : '–');
  const sub = { display: 'block', fontSize: 11, color: COR.suave, fontWeight: 400 };
  const caixa = (rotulo, valor, nota, cor) => (
    <div style={{ flex: '1 1 200px', padding: '12px 16px', border: `1px solid ${COR.borda}`, borderRadius: 12, background: '#fff' }}>
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: COR.suave }}>{rotulo}</div>
      <div style={{ fontSize: 20, fontWeight: 800, marginTop: 6, color: cor || COR.texto }}>{valor}</div>
      {nota && <div style={{ fontSize: 12, color: COR.suave, marginTop: 4 }}>{nota}</div>}
    </div>
  );
  return (
    <Painel titulo="Estudo: o que dá para fixar em R$"
      subtitulo="Contratos em US$ (valor sem descontar o SENAR). A parte cedida a fornecedor de insumo fica em dólar, porque paga uma conta em dólar com ele; a cedida a banco e a livre podem ser fixadas em R$. O dólar livre paga antes as compras em US$ que não têm cessão de insumo cobrindo. Mês a mês: o livre que se fixa não pode deixar o acumulado em dólar negativo em nenhum mês (fixa primeiro os contratos mais tarde).">
      {cessionarios.length > 0 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14, fontSize: 13 }}>
          <span style={{ color: COR.suave }}>Cessionários (clique para trocar):</span>
          {cessionarios.map((q) => (
            <button key={q} type="button" onClick={() => setTipo({ ...tipo, [nomeChave(q)]: tipoDe(q) === 'insumo' ? 'banco' : 'insumo' })}
              style={{ ...s.botaoSec, padding: '4px 12px', fontSize: 13, borderColor: tipoDe(q) === 'insumo' ? '#c98a00' : '#2853a8', color: tipoDe(q) === 'insumo' ? '#9a5800' : '#2853a8' }}
              title={tipoDe(q) === 'insumo' ? 'Fornecedor de insumo: a cessão fica em dólar' : 'Banco / financeiro: a cessão pode ser fixada em R$'}>
              {q} · {tipoDe(q) === 'insumo' ? 'insumo (fica em US$)' : 'banco (pode fixar)'}
            </button>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        {caixa('Dá para fixar em R$ (total)', u(podeFixar), <>
          = {u(bancoResta)} cedido a banco + {u(livreFixavel)} do livre
          <span style={{ display: 'block' }}>{precoMedio ? `≈ ${tn(ar(podeFixar))}` : ''}{dolMedio ? ` · ≈ ${r(podeFixar * dolMedio)} (dólar médio ${fmtNum(dolMedio, 4)})` : ''}</span>
        </>, COR.verdeForte)}
        {caixa('1. Cedido a banco', u(bancoResta), 'ainda em US$: pode fixar inteiro', '#2853a8')}
        {caixa('2. Livre que pode fixar', u(livreFixavel), `de ${u(livreResta)} livres em US$; o resto paga as compras em US$ sem cessão nos meses delas`, mesesFalta.length ? COR.vermelho : COR.texto)}
        {caixa('Não entra: fica em dólar (cessão de insumo)', u(soma(linhas, 'insumo')), `cobre ${u(cobertas)} de ${u(comprasTot)} das compras em US$`, '#9a5800')}
      </div>
      {(mesesFalta.length > 0 || sobraLivre < 0) && (
        <div style={{ ...s.aviso, color: COR.vermelho, marginBottom: 12, fontWeight: 600 }}>
          {mesesFalta.length ? `Falta dólar livre para as compras em US$ em ${mesesFalta.map(rotuloMes).join(', ')} (acumulado negativo antes de qualquer fixação): mude a entrega de algum contrato para antes ou não fixe os anteriores. ` : ''}
          {sobraLivre < 0 ? `No total, o dólar livre não cobre as compras em US$ sem cessão: faltam ${u(-sobraLivre)}.` : ''}
        </div>
      )}
      <table style={{ ...s.tabela, marginBottom: 18 }}>
        <thead>
          <tr>
            <th style={s.th}>Mês</th>
            <th style={{ ...s.th, ...s.num }}>(+) Recebimento livre US$</th>
            <th style={{ ...s.th, ...s.num }}>(−) Compras US$ sem cessão</th>
            <th style={{ ...s.th, ...s.num }}>Acumulado US$</th>
            <th style={{ ...s.th, ...s.num }}>Pode fixar (livre)</th>
            <th style={{ ...s.th, ...s.num }}>Acumulado depois de fixar</th>
          </tr>
        </thead>
        <tbody>
          {mesesE.map((m, i) => {
            const fx = pecasLivres.filter((p) => p.mes === m).reduce((t, p) => t + p.x, 0);
            const pagos = comprasUsd.filter((c) => c.mes === m).map((c) => c.fornecedor);
            return (
              <tr key={m}>
                <td style={{ ...s.td, fontWeight: 700 }}>{rotuloMes(m)}</td>
                <td style={{ ...s.td, ...s.num, color: COR.verdeForte }}>{ou(entraMes[m])}</td>
                <td style={{ ...s.td, ...s.num, color: COR.vermelho }} title={[...new Set(pagos)].join(', ')}>
                  {pagoMes[m] > 0.5 ? `(${u(pagoMes[m])})` : '–'}
                  {pagos.length > 0 && <span style={sub}>{[...new Set(pagos)].map(curto).join(', ')}</span>}
                </td>
                <td style={{ ...s.td, ...s.num, fontWeight: 700, color: corSaldo(acumAntes[i]) }}>{acumAntes[i] < 0 ? '– ' : ''}{u(Math.abs(acumAntes[i]))}</td>
                <td style={{ ...s.td, ...s.num, fontWeight: 700, color: fx > 0.5 ? COR.verdeForte : COR.suave }}>{ou(fx)}</td>
                <td style={{ ...s.td, ...s.num, color: corSaldo(folga[i]) }}>{folga[i] < 0 ? '– ' : ''}{u(Math.abs(folga[i]))}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <table style={s.tabela}>
        <thead>
          <tr>
            <th style={s.th}>Contrato</th>
            <th style={s.th}>Recebimento</th>
            <th style={{ ...s.th, ...s.num }}>Valor US$</th>
            <th style={{ ...s.th, ...s.num }}>Já fixado em R$</th>
            <th style={{ ...s.th, ...s.num }}>Cessão de insumo (fica US$)</th>
            <th style={{ ...s.th, ...s.num }}>Cessão a banco</th>
            <th style={{ ...s.th, ...s.num }}>Livre</th>
            <th style={{ ...s.th, ...s.num }}>Pode fixar</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => {
            const pode = l.bancoResta + l.livreFixavel;
            return (
              <tr key={l.c.id} onClick={() => aoAbrir(l.c.id)} style={{ cursor: 'pointer' }} title="Abrir o contrato">
                <td style={s.td}>
                  <b>{curto(l.c.cliente)}</b>
                  <span style={sub}>{l.c.documento} · US$ {fmtNum(l.precoAr, 2)}/@{l.quem.length ? ` · cedido: ${l.quem.join(', ')}` : ''}</span>
                </td>
                <td style={s.td}>{l.c.partes && l.c.partes.length > 1 ? l.c.partes.map((pt) => rotuloMes(pt.mes)).join(', ') : rotuloMes(l.c.mes)}</td>
                <td style={{ ...s.td, ...s.num }}>{u(l.valor)}</td>
                <td style={{ ...s.td, ...s.num, color: '#2853a8' }}>{l.fixado > 0.5 ? <>{u(l.fixado)}<span style={sub}>a {fmtNum(l.c.fixacao_brl.cambio, 4)}</span></> : '–'}</td>
                <td style={{ ...s.td, ...s.num, color: '#9a5800' }}>{ou(l.insumo)}</td>
                <td style={{ ...s.td, ...s.num }}>{ou(l.banco)}</td>
                <td style={{ ...s.td, ...s.num }}>{ou(l.livre)}{l.livreResta - l.livreFixavel > 0.5 && <span style={sub}>{u(l.livreResta - l.livreFixavel)} paga compras US$</span>}</td>
                <td style={{ ...s.td, ...s.num, fontWeight: 700, color: pode > 0.5 ? COR.verdeForte : COR.suave }}>
                  {pode > 0.5 ? <>{u(pode)}<span style={sub}>{l.precoAr ? tn(pode / l.precoAr) : ''}{l.dolar ? ` · ≈ ${r(pode * l.dolar)}` : ''}</span></> : '–'}
                </td>
              </tr>
            );
          })}
          <tr style={{ fontWeight: 800, background: '#f4f7f4' }}>
            <td style={s.td}>Total</td>
            <td style={s.td} />
            <td style={{ ...s.td, ...s.num }}>{u(vTot)}</td>
            <td style={{ ...s.td, ...s.num, color: '#2853a8' }}>{ou(soma(linhas, 'fixado'))}</td>
            <td style={{ ...s.td, ...s.num, color: '#9a5800' }}>{ou(soma(linhas, 'insumo'))}</td>
            <td style={{ ...s.td, ...s.num }}>{ou(soma(linhas, 'banco'))}</td>
            <td style={{ ...s.td, ...s.num }}>{ou(soma(linhas, 'livre'))}</td>
            <td style={{ ...s.td, ...s.num, color: COR.verdeForte }}>{ou(podeFixar)}</td>
          </tr>
        </tbody>
      </table>
      <div style={{ ...s.aviso, marginTop: 10 }}>
        Compras em US$ (sem câmbio travado): {porForn.map((p) => `${p.f} ${u(p.devido)}${p.coberto > 0.5 ? ` (cessão cobre ${u(p.coberto)})` : ''}`).join(' · ') || 'nenhuma'}.
      </div>
    </Painel>
  );
}

/**
 * Quadro das cessões de crédito: por cessionário, cada contrato cedido com o valor e a quantidade (valor ÷ preço do
 * contrato sem descontar o SENAR), o % do contrato, subtotal por cessionário e total.
 */
function QuadroCessoes({ contratos, senarPct, aoAbrir }) {
  const linhas = [];
  for (const c of contratos) {
    const bruto = valorParaCessao(c, senarPct);
    const ar = Number(c.a_entregar) || 0;
    for (const l of c.cessao || []) {
      const v = Number(l.valor) || 0;
      linhas.push({ c, cessionario: l.cessionario, valor: v || null, moeda: c.moeda,
        arrobas: v && bruto > 0 ? (v / bruto) * ar : null, pct: v && bruto > 0 ? (v / bruto) * 100 : null });
    }
  }
  const quem = [...new Set(linhas.map((l) => l.cessionario))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const moedas = [...new Set(linhas.map((l) => l.moeda))];
  const soma = (ls, k) => ls.reduce((t, l) => t + (Number(l[k]) || 0), 0);
  const qtd = (a) => (a ? <Qt a={a} /> : '–');
  const din = (v, m) => (v ? fmtMoeda(v, m, { casas: 0 }) : '–');
  const totalPorMoeda = (ls) => moedas.map((m) => din(soma(ls.filter((l) => l.moeda === m), 'valor'), m)).filter((x) => x !== '–').join(' + ') || '–';
  const semValor = linhas.filter((l) => !l.valor).length;
  return (
    <Painel titulo="Cessões de crédito" subtitulo="Por cessionário: o valor cedido de cada contrato e a quantidade correspondente (valor ÷ preço do contrato sem descontar o SENAR). Clique na linha para abrir o contrato.">
      {!linhas.length ? <div style={s.aviso}>Nenhuma cessão. Informe na janela do contrato (clique no cartão do casamento).</div> : (
        <table style={s.tabela}>
          <thead>
            <tr>
              <th style={s.th}>Cessionário</th>
              <th style={s.th}>Contrato</th>
              <th style={s.th}>Entrega</th>
              <th style={{ ...s.th, ...s.num }}>Valor cedido</th>
              <th style={{ ...s.th, ...s.num }}>Quantidade</th>
              <th style={{ ...s.th, ...s.num }}>% do contrato</th>
            </tr>
          </thead>
          <tbody>
            {quem.map((q) => {
              const ls = linhas.filter((l) => l.cessionario === q);
              return (
                <React.Fragment key={q}>
                  {ls.map((l, i) => (
                    <tr key={`${l.c.id}-${i}`} onClick={() => aoAbrir(l.c.id)} style={{ cursor: 'pointer' }} title="Abrir o contrato">
                      <td style={{ ...s.td, fontWeight: 700 }}>{i === 0 ? q : ''}</td>
                      <td style={s.td}>
                        {curto(l.c.cliente)}
                        <span style={{ display: 'block', fontSize: 12, color: COR.suave }}>{l.c.documento}{l.c.preco ? ` · ${fmtNum(l.c.preco, 2)}/${l.c.unidade}` : ''}</span>
                      </td>
                      <td style={s.td}>{rotuloMes(l.c.mes)}</td>
                      <td style={{ ...s.td, ...s.num }}>{l.valor ? din(l.valor, l.moeda) : <span style={{ color: '#9a5800', fontSize: 12 }}>sem valor</span>}</td>
                      <td style={{ ...s.td, ...s.num }}>{qtd(l.arrobas)}</td>
                      <td style={{ ...s.td, ...s.num, color: COR.suave }}>{l.pct ? `${fmtNum(l.pct, 1)}%` : '–'}</td>
                    </tr>
                  ))}
                  {ls.length > 1 && (
                    <tr style={{ background: '#f6f0e4', fontWeight: 700 }}>
                      <td style={s.td} />
                      <td style={s.td} colSpan={2}>Total {q}</td>
                      <td style={{ ...s.td, ...s.num }}>{totalPorMoeda(ls)}</td>
                      <td style={{ ...s.td, ...s.num }}>{qtd(soma(ls, 'arrobas'))}</td>
                      <td style={s.td} />
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
            <tr style={{ background: '#f4f7f4', fontWeight: 800 }}>
              <td style={s.td} colSpan={3}>Total cedido</td>
              <td style={{ ...s.td, ...s.num }}>{totalPorMoeda(linhas)}</td>
              <td style={{ ...s.td, ...s.num }}>{qtd(soma(linhas, 'arrobas'))}</td>
              <td style={s.td} />
            </tr>
          </tbody>
        </table>
      )}
      {semValor > 0 && <div style={{ ...s.aviso, marginTop: 10, color: '#9a5800' }}>{semValor} {semValor === 1 ? 'cessão sem valor' : 'cessões sem valor'}: abra o contrato e informe o valor de cada cessionário.</div>}
    </Painel>
  );
}

/** Etiqueta discreta: contrato com cessão de crédito (o recebimento já está comprometido com o credor). */
function Cedido({ itens, moeda = 'US$' }) {
  const quem = [...new Set(itens.map((l) => l.cessionario))].join(', ');
  const total = itens.reduce((t, l) => t + (Number(l.valor) || 0), 0);
  const dica = itens.map((l) => `${l.cessionario}${l.valor ? `: ${fmtMoeda(l.valor, moeda, { casas: 0 })}` : ''}`).join('\n');
  return (
    <span title={`Cessão de crédito\n${dica}${total ? `\nTotal cedido: ${fmtMoeda(total, moeda, { casas: 0 })}` : ''}\nEsse recebimento já está comprometido; não conte com ele para outros pagamentos.`}
      style={{ display: 'inline-block', marginTop: 2, fontSize: 10, fontWeight: 700, color: '#8a6d3b', background: '#f6f0e4', border: '1px solid #e6d9bf',
        borderRadius: 6, padding: '0 5px', whiteSpace: 'nowrap', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', verticalAlign: 'middle' }}>
      cedido · {quem}
    </span>
  );
}

/** Faixa da visão "Simulação da colheita" no casamento: de onde vêm os meses e o que muda em relação aos planejados. */
function AvisoSimulacao({ fechSim, carregando }) {
  const caixa = { marginBottom: 14, padding: '10px 14px', borderRadius: 10, background: '#e6f4f1', color: '#0f5f59', fontSize: 13, lineHeight: 1.45 };
  if (carregando || !fechSim) return <div style={caixa}>Carregando a Simulação da colheita…</div>;
  if (!fechSim.sim.ok) return <div style={{ ...caixa, background: '#fff1dc', color: '#9a5800', fontWeight: 600 }}>A Simulação da colheita não roda: {fechSim.sim.motivo} Preencha na aba “Simulação da colheita”.</div>;
  const r = fechSim.fech.resumo; const p = fechSim.fech.parametros;
  return (
    <div style={caixa}>
      <b>Recebimentos pela Simulação da colheita</b> (só para ver; os meses planejados não mudam):
      pluma pronta pela simulação ({fmtNum(r.pluma_t, 0)} t de {fmtNum(r.vendido_t, 0)} t vendidas), HVI {p.hvi_dias} dias antes do início do embarque,
      faturamento {p.fatura_dias ? `${p.fatura_dias} dias após o início do embarque` : 'no início do embarque'} e recebimento {p.receb_dias} dias depois.
      {' '}HVI no prazo: <b>{r.no_prazo} de {r.contratos}</b>{r.mes_diferente ? <> · <b>{r.mes_diferente}</b> com recebimento em outro mês que o planejado</> : ''}.
      {' '}Os parâmetros ficam na aba “Simulação da colheita” (blocos 1 a 7).
    </div>
  );
}

function CartaoContrato({ c, aoArrastar, aoMover, incluido, sugerido, aoUsar, aoAbrir, simulacao = false }) {
  const seta = { all: 'unset', cursor: 'pointer', padding: '0 6px', fontSize: 16, color: COR.suave, lineHeight: 1 };
  const sm = simulacao ? c.simulado : null;
  return (
    <div draggable={!simulacao} onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(c.contrato_id)); aoArrastar(); }}
      onClick={(e) => { if (!simulacao && !e.target.closest('button')) aoAbrir(); }}
      title={`${c.cliente} · ${c.documento}${c.corretora ? ` · ${c.corretora}` : ''}\nOriginal: ${rotuloMes(c.mes_original)}${c.valor_liquido ? '\nValor líquido informado no portal' : `\nQuantidade × preço: ${fmtMoeda(c.valor_bruto, c.moeda, { casas: 0 })}`}${c.baixado ? `\nSSCrop: ${fmtMoeda(c.baixado, c.moeda, { casas: 0 })} já baixado` : ''}${c.prazo ? `\n${textoPrazo(c.prazo)}` : ''}${ehSimulado(c) ? '\nPreço simulado (CTZ + basis)' : ''}\nClique para dividir a entrega em meses`}
      style={{ background: ehSimulado(c) ? VERDE_SIMULADO : '#fff', border: `1px solid ${c.dividido ? '#6b3fa0' : c.movido ? '#2853a8' : COR.borda}`, borderRadius: 10, padding: '7px 8px', cursor: 'pointer',
        boxShadow: '0 1px 2px rgba(20,40,20,0.06)', opacity: incluido ? 1 : 0.75 }}>
      <div style={{ fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{curto(c.cliente)}</div>
      <div style={{ fontSize: 11, color: COR.suave, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.documento}{c.corretora ? ` · ${c.corretora}` : ''}</div>
      {c.cessao && <Cedido itens={c.cessao} moeda={c.moeda} />}
      {c.fixacao_brl && (
        <span style={{ display: 'block', marginTop: 2, fontSize: 10, fontWeight: 700, color: '#2853a8' }}
          title={`Parte fixada em R$: ${fmtNum((c.fixacao_brl.quantidade * KG_AR) / 1000, 1)} t a R$ ${fmtNum(c.fixacao_brl.cambio, 4)}; o resto fica em US$`}>
          R$ fixado {fmtNum(c.fixacao_brl.fracao * 100, 0)}% a {fmtNum(c.fixacao_brl.cambio, 2)}
        </span>
      )}
      {foraDoPrazo(c.mes, c.prazo) && (
        <span style={{ display: 'block', marginTop: 2, fontSize: 10, fontWeight: 700, color: COR.vermelho }} title={textoPrazo(c.prazo)}>
          fora do prazo ({rotuloPrazo(c.prazo)})
        </span>
      )}
      <div style={{ fontSize: 12, marginTop: 3, fontVariantNumeric: 'tabular-nums' }}>
        {c.unidade === '@' ? <><b>{tn(c.a_entregar)}</b> <span style={{ color: COR.suave }}>· {ar(c.a_entregar)}</span></> : `${fmtNum(c.a_entregar, 1)} ${c.unidade}`}
        {(() => { // preço por @ que vale no casamento (formação / informado); sem eles, o da SSCrop
          const p = c.fonte_valor && c.fonte_valor !== 'sscrop' && Number(c.a_entregar) > 0 ? Number(c.a_receber) / Number(c.a_entregar) : c.preco;
          return p ? <span style={{ color: COR.suave }} title={`${c.moeda}/@${c.fonte_valor === 'formacao' ? ' líquido, pela formação de preço' : ''}`}> · {fmtNum(p, 2)}</span> : null;
        })()}
      </div>
      <div style={{ fontSize: 13, fontWeight: 700, color: c.moeda === 'US$' ? COR.verdeForte : COR.texto, fontVariantNumeric: 'tabular-nums' }}>
        {fmtMoeda(c.a_receber, c.moeda, { casas: 0 })}
      </div>
      {sm && (
        <div style={{ marginTop: 3, fontSize: 10.5, lineHeight: 1.35, fontVariantNumeric: 'tabular-nums' }}
          title={`Pluma pronta: ${dataBr(sm.pronto_primeiro)} (1º lote) a ${dataBr(sm.pronto)}\nHVI até: ${dataBr(sm.hvi_ate)}\nCarregamento: ${dataBr(sm.embarque)} a ${dataBr(sm.embarque_ultimo)} (${sm.caminhoes} caminhões)\nRecebimento: ${dataBr(sm.recebimento)} a ${dataBr(sm.recebimento_ultimo)}`}>
          <div style={{ fontWeight: 700, color: sm.ok ? COR.verdeForte : COR.vermelho }}>
            HVI {sm.ok ? `✓ ${sm.folga} d de folga` : `✗ ${-sm.folga} d atrasado`}
          </div>
          <div style={{ color: COR.suave }}>
            {sm.lotes} lotes · carreg. {dataBr(sm.embarque).slice(0, 5)}{sm.embarque_ultimo && sm.embarque_ultimo !== sm.embarque ? `–${dataBr(sm.embarque_ultimo).slice(0, 5)}` : ''}
          </div>
          <div style={{ color: COR.suave }}>
            receb. {sm.regra === 'total' ? 'após 100%' : 'por caminhão'}: <b style={{ color: COR.texto }}>{dataBr(sm.recebimento).slice(0, 5)}{sm.recebimento_ultimo && sm.recebimento_ultimo !== sm.recebimento ? `–${dataBr(sm.recebimento_ultimo).slice(0, 5)}` : ''}</b>
          </div>
          {c.fracao_mes != null && <div style={{ color: '#0f5f59', fontWeight: 700 }}>{c.mes ? `neste mês: ${fmtNum(c.fracao_mes * 100, 0)}%` : `sem recebimento: ${fmtNum(c.fracao_mes * 100, 0)}%`}</div>}
          {c.mes_planejado && c.mes_planejado !== c.mes && <div style={{ color: '#9a5800', fontWeight: 700 }}>planejado: {rotuloMes(c.mes_planejado)}</div>}
        </div>
      )}
      {!simulacao && <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 }}>
        <button type="button" style={seta} onClick={() => aoMover(-1)} aria-label="Mês anterior">‹</button>
        {c.dividido
          ? <span style={{ fontSize: 10, color: '#6b3fa0', fontWeight: 700 }}>parte {c.parte + 1} · {fmtNum(c.fracao * 100, 0)}%</span>
          : c.movido
            ? <span style={{ fontSize: 10, color: '#2853a8', fontWeight: 700 }} title={`Original: ${rotuloMes(c.mes_original)}`}>movido · era {rotuloMes(c.mes_original)}</span>
            : <span style={{ fontSize: 10, color: COR.suave }}>original</span>}
        <button type="button" style={seta} onClick={() => aoMover(1)} aria-label="Próximo mês">›</button>
      </div>}
      {sugerido && (
        <button type="button" onClick={() => aoUsar(sugerido)} title="Sugestão pelos pagamentos programados"
          style={{ all: 'unset', cursor: 'pointer', display: 'block', textAlign: 'center', marginTop: 4, fontSize: 11, fontWeight: 700, color: '#9a5800', background: '#fff1dc', borderRadius: 6, padding: '2px 4px' }}>
          sugestão: {rotuloMes(sugerido)} →
        </button>
      )}
    </div>
  );
}

const fundoJanela = { position: 'fixed', inset: 0, background: 'rgba(20,30,20,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: 20 };
const caixaJanela = { background: '#fff', borderRadius: 16, padding: '22px 26px', width: 'min(760px, 100%)', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.25)' };

/** Janela: dividir a entrega do contrato em meses, por quantidade (@) ou percentual. */
function DividirEntrega({ c, inicio, aoFechar, aoSalvar, dolarDe = () => null, senarPct = 0.2, outros = [] }) {
  // contratos em @: a divisão é digitada em kg (inteiros, sem peso quebrado) e a tonelada sai da conta; a fixação em R$
  // continua em t
  const emT = c.unidade === '@';
  const uq = emT ? 'kg' : c.unidade;
  const uFix = emT ? 't' : c.unidade;
  const total = (Number(c.a_entregar) || 0) * (emT ? KG_AR : 1); // kg (ou a unidade do contrato)
  const tol = emT ? 1 : 0.5;
  const tn3 = (kg) => `${fmtNum(kg / 1000, 3)} t`;
  const [modo, setModo] = useState(total > 0 ? 'qtd' : 'pct');
  // valores dos campos no formato brasileiro (vírgula decimal), para o leitor (que tira os pontos de milhar) entender
  const txt = (n) => String(Math.round(n * 100) / 100).replace('.', ',');
  // quantidade em kg: inteiro com ponto de milhar
  const txtQ = (n, m) => (m === 'qtd' && emT ? fmtNum(Math.round(n), 0) : txt(n));
  const daFracao = (f, m) => (m === 'pct' ? f * 100 : f * total);
  // partes gravadas em kg inteiros; a última fica com o resto, para fechar o contrato exato
  const inicialQ = (() => {
    const ps = c.partes && c.partes.length ? c.partes : [{ mes: c.mes, fracao: 1 }];
    if (!(modo === 'qtd' && emT)) return ps.map((p) => ({ mes: p.mes, v: txt(daFracao(p.fracao, modo)) }));
    let usado = 0;
    return ps.map((p, i) => {
      const kg = i === ps.length - 1 ? Math.round(total) - usado : Math.round(p.fracao * total);
      usado += kg;
      return { mes: p.mes, v: txtQ(kg, 'qtd') };
    });
  })();
  const inicial = inicialQ;
  const [linhas, setLinhas] = useState(inicial);
  // cessões: [{ cessionario, v (texto do valor) }]
  const [cesLinhas, setCesLinhas] = useState((c.cessao || []).map((l) => ({ cessionario: l.cessionario, v: l.valor ? fmtValor(l.valor) : '' })));
  const [prazoDe, setPrazoDe] = useState((c.prazo && c.prazo.de) || '');
  const [prazoAte, setPrazoAte] = useState((c.prazo && c.prazo.ate) || '');
  const [pagTxt, setPagTxt] = useState((c.prazo && c.prazo.pagamento) || '');
  const prazoEd = prazoDe || prazoAte || pagTxt.trim() ? { de: prazoDe || null, ate: prazoAte || null, pagamento: pagTxt.trim() || null } : null;
  const prazoInvalido = Boolean(prazoDe && prazoAte && prazoDe > prazoAte);
  // fixação em R$: quantidade (t ou unidade do contrato) e câmbio (vazio: o dólar futuro do mês sugerido)
  const [fixQtd, setFixQtd] = useState(c.fixacao_brl ? txt(emT ? (c.fixacao_brl.quantidade * KG_AR) / 1000 : c.fixacao_brl.quantidade) : '');
  const [fixCambio, setFixCambio] = useState(c.fixacao_brl ? txt(c.fixacao_brl.cambio) : '');
  const [destino, setDestino] = useState(null); // contrato que recebe o saldo da cessão (null: o sugerido; '' : nenhum)
  const cessaoLim = () => limitarCessao(cesLinhas.map((l) => ({ cessionario: l.cessionario.trim(), valor: num(l.v) > 0 ? num(l.v) : null }))
    .filter((l) => l.cessionario), valorCessao);
  const extras = () => {
    const { cabem, saldo } = cessaoLim();
    const para = destinoEf(saldo);
    return { liquido, moeda: moedaV, cessao: cabem.length ? cabem : null, prazo: prazoEd,
      levar: para && saldo.length ? { id: para, linhas: saldo } : null, fixacao: fixacaoEd() };
  };
  const mesesDoPrazo = prazoDe && prazoAte ? mesesEntre(prazoDe.slice(0, 7), prazoAte.slice(0, 7)) : [];
  const num = (t) => { const n = Number(String(t).replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
  const base = modo === 'pct' ? 100 : total;
  const soma = linhas.reduce((t, l) => t + num(l.v), 0);
  const falta = base - soma;
  const ok = !prazoInvalido && Math.abs(falta) <= (modo === 'pct' ? 0.05 : tol) && linhas.every((l) => l.mes) && new Set(linhas.map((l) => l.mes)).size === linhas.length;
  const trocarModo = (m) => {
    if (m === modo) return;
    // converte os valores digitados para o outro modo
    setLinhas(linhas.map((l) => ({ ...l, v: txtQ(m === 'pct' ? (num(l.v) / (total || 1)) * 100 : (num(l.v) / 100) * total, m) })));
    setModo(m);
  };
  const igual = (meses) => {
    const n = meses.length;
    const kg = modo === 'qtd' && emT;
    const parte = kg ? Math.floor(Math.round(base) / n) : Math.round((base / n) * 100) / 100;
    setLinhas(meses.map((mes, i) => ({ mes, v: txtQ(i === n - 1 ? (kg ? Math.round(base) : base) - parte * (n - 1) : parte, modo) })));
  };
  const ultimoMes = linhas.map((l) => l.mes).filter(Boolean).sort().pop() || inicio || c.mes;
  // ao digitar a quantidade de uma linha, o saldo do contrato vai para outra (a última; editando a última, a penúltima);
  // o digitado fica limitado ao que cabe no contrato
  const mudarQtd = (i, texto) => {
    const limite = modo === 'qtd' && emT ? Math.round(base) : base;
    const arr = (n) => (modo === 'qtd' && emT ? Math.round(n) : Math.round(n * 100) / 100);
    if (linhas.length < 2) {
      setLinhas([{ ...linhas[0], v: num(texto) > limite ? txtQ(limite, modo) : texto }]);
      return;
    }
    const j = i === linhas.length - 1 ? linhas.length - 2 : linhas.length - 1;
    const outros = linhas.reduce((t, l, k) => (k === i || k === j ? t : t + num(l.v)), 0);
    const cabe = Math.max(0, arr(limite - outros));
    const v = Math.min(num(texto), cabe);
    setLinhas(linhas.map((x, k) => (k === i ? { ...x, v: num(texto) > cabe ? txtQ(cabe, modo) : texto }
      : k === j ? { ...x, v: txtQ(Math.max(0, arr(limite - outros - v)), modo) } : x)));
  };
  const salvar = () => aoSalvar(linhas.map((l) => ({ mes: l.mes, fracao: num(l.v) / divisor() })), extras());
  // valor do contrato: o líquido digitado aqui ou, vazio, quantidade × preço
  const [liqTxt, setLiqTxt] = useState(c.valor_liquido ? fmtValor(c.valor_liquido) : '');
  const liquido = num(liqTxt) > 0 ? num(liqTxt) : null;
  // moeda do valor informado (o contrato pode estar em outra moeda na SSCrop); sem valor, vale a da SSCrop
  const [moedaV, setMoedaV] = useState(c.moeda);
  const daFormacao = c.fonte_valor === 'formacao';
  const moedaEf = daFormacao ? c.moeda : liquido ? moedaV : c.moeda_sscrop || c.moeda;
  const valorTotal = daFormacao ? Number(c.a_receber) || 0 : liquido || Number(c.valor_bruto) || Number(c.a_receber) || 0;
  // cessão: pelo valor sem descontar o SENAR (o da formação é líquido de SENAR: volta ao bruto)
  const valorCessao = valorTotal; // o valor do casamento já é sem descontar o SENAR
  // fixação em R$ (só contrato em US$): fração da quantidade, valor em US$ da parte e em R$ pelo câmbio escolhido
  const podeFixar = moedaEf === 'US$';
  const fixAr = Math.min(Number(c.a_entregar) || 0, emT ? (num(fixQtd) * 1000) / KG_AR : num(fixQtd)); // @
  const fixFrac = Number(c.a_entregar) > 0 ? fixAr / Number(c.a_entregar) : 0;
  const dolarSug = dolarDe((linhas[0] && linhas[0].mes) || c.mes);
  const fixCambioEf = num(fixCambio) > 0 ? num(fixCambio) : dolarSug ? dolarSug.valor : 0;
  // nesta janela o valor do contrato é sem descontar o SENAR (bruto); o casamento recebe o líquido de SENAR
  const valorTela = valorCessao;
  const fixUsd = valorTela * fixFrac;
  const fixacaoEd = () => (podeFixar && fixAr > 0 && fixCambioEf > 0 ? { quantidade: Math.round(fixAr * 100) / 100, cambio: Math.round(fixCambioEf * 10000) / 10000 } : null);
  // contratos na mesma moeda com valor livre para ceder: primeiro os do mesmo comprador, depois por mês; sugerido: o
  // primeiro em que o saldo cabe inteiro
  const mesmo = (o) => (o.cliente === c.cliente ? 0 : 1);
  const candidatos = outros.filter((o) => o.moeda === moedaEf && o.livre > 0.5)
    .sort((a, b) => mesmo(a) - mesmo(b) || String(a.mes).localeCompare(String(b.mes)) || b.livre - a.livre);
  const sugerido = (saldo) => {
    const tot = saldo.reduce((t, l) => t + l.valor, 0);
    const o = candidatos.find((x) => x.livre >= tot - 0.5) || candidatos.slice().sort((a, b) => b.livre - a.livre)[0];
    return o ? o.id : null;
  };
  const destinoEf = (saldo) => (destino === null ? sugerido(saldo) : destino === '' ? null : Number(destino));
  // quando a divisão fecha, as frações são normalizadas pela soma (3 × 166,67 t = 500,01 t não muda o valor)
  const divisor = () => { const sm = linhas.reduce((t, l) => t + num(l.v), 0); return Math.abs(base - sm) <= (modo === 'pct' ? 0.05 : tol) && sm > 0 ? sm : base || 1; };
  const valorMes = (l) => (num(l.v) / divisor()) * valorTela;
  const conv = (v, d) => (!d ? null : moedaEf === 'US$' ? fmtMoeda(v * d.valor, 'R$', { compacto: true }) : moedaEf === 'R$' ? fmtMoeda(v / d.valor, 'US$', { compacto: true }) : null);
  const pluma = (l) => (modo === 'pct' ? (num(l.v) / 100) * total : num(l.v));
  return (
    <div style={fundoJanela} onClick={aoFechar}>
      <div style={caixaJanela} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <div style={{ fontSize: 18, fontWeight: 800 }}>Dividir a entrega</div>
            <div style={{ ...s.aviso, marginTop: 4 }}>
              {c.cliente} · {c.documento}{c.corretora ? ` · ${c.corretora}` : ''}<br />
              {emT ? `${fmtNum(total, 0)} kg = ${tn3(total)} (${ar(c.a_entregar)})` : `${fmtNum(total, 0)} ${c.unidade}`} a entregar{c.preco ? ` × ${c.moeda_sscrop || c.moeda} ${fmtNum(c.preco, 2)}/${c.unidade} = ${fmtMoeda(c.valor_bruto, c.moeda_sscrop || c.moeda, { casas: 0 })}` : ''}
            </div>
            {daFormacao ? (
              <div style={{ ...s.aviso, marginTop: 10, color: COR.verdeForte }}>
                Valor do contrato pela formação de preço (sem descontar o SENAR): <b>{fmtMoeda(valorTela, c.moeda, { casas: 0 })}</b> (altere no painel "Formação de preço")
                <span style={{ display: 'block', fontSize: 12, color: COR.suave }}>líquido de SENAR ({fmtNum(senarPct, 1)}%): {fmtMoeda(valorTela * (1 - (Number(senarPct) || 0) / 100), c.moeda, { casas: 0 })} (informativo)</span>
              </div>
            ) : (
            <label style={{ ...s.campo, marginTop: 12 }}>
              Valor do contrato a receber (líquido)
              <span style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <select value={moedaV} onChange={(e) => setMoedaV(e.target.value)} style={{ ...campoNum, width: 80, textAlign: 'left' }}
                  title={`Na SSCrop o contrato está em ${c.moeda_sscrop || c.moeda}`}>
                  <option value="US$">US$</option>
                  <option value="R$">R$</option>
                </select>
                <input value={liqTxt} inputMode="decimal" placeholder={fmtNum(c.valor_bruto || 0, 2)} style={{ ...campoNum, width: 170, borderColor: liquido ? COR.verde : COR.borda }}
                  onChange={(e) => setLiqTxt(e.target.value)} onBlur={() => num(liqTxt) > 0 && setLiqTxt(fmtValor(num(liqTxt)))} />
                <span style={{ fontSize: 12, color: COR.suave, fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>
                  {liquido ? `informado no portal (preço líquido ${moedaEf} ${fmtNum(liquido / (Number(c.a_entregar) || 1), 2)}/${c.unidade})` : 'vazio: o valor do contrato na SSCrop'}
                  {liquido && moedaEf !== (c.moeda_sscrop || c.moeda) ? ` · na SSCrop está em ${c.moeda_sscrop}` : ''}
                  {c.baixado ? ` · SSCrop: ${fmtMoeda(c.baixado, c.moeda_sscrop || c.moeda, { casas: 0 })} já baixado (não descontado)` : ''}
                </span>
              </span>
            </label>
            )}
            {/* cessão: pelo valor sem descontar o SENAR (o da formação é líquido de SENAR: volta ao bruto) */}
            <Cessoes linhas={cesLinhas} aoMudar={setCesLinhas} num={num} moeda={moedaEf} arrobas={Number(c.a_entregar) || 0} emT={emT}
              valorTotal={valorCessao} candidatos={candidatos} destinoEf={destinoEf} aoDestino={setDestino} />
            {podeFixar && (
              <div style={{ marginTop: 12 }}>
                <div style={{ ...s.campo, marginBottom: 4 }}>Fixação em R$</div>
                <span style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <input value={fixQtd} inputMode="decimal" placeholder="0" style={{ ...campoNum, width: 110, borderColor: fixAr > 0 ? '#2853a8' : COR.borda }}
                    onChange={(e) => setFixQtd(e.target.value)} />
                  <span style={{ fontSize: 13 }}>{uFix} a</span>
                  <input value={fixCambio} inputMode="decimal" placeholder={dolarSug ? fmtNum(dolarSug.valor, 4) : 'câmbio'} style={{ ...campoNum, width: 110, borderColor: num(fixCambio) > 0 ? '#2853a8' : COR.borda }}
                    onChange={(e) => setFixCambio(e.target.value)} />
                  <span style={{ fontSize: 13 }}>R$/US$</span>
                  {dolarSug && num(fixCambio) > 0 && Math.abs(num(fixCambio) - dolarSug.valor) > 0.00005 && (
                    <button type="button" style={{ all: 'unset', cursor: 'pointer', fontSize: 12, color: '#2853a8', fontWeight: 700 }}
                      onClick={() => setFixCambio('')}>usar o dólar futuro ({dolarSug.codigo} {fmtNum(dolarSug.valor, 4)})</button>
                  )}
                </span>
                <span style={{ display: 'block', fontSize: 12, color: COR.suave, marginTop: 4 }}>
                  {fixAr > 0 && fixCambioEf > 0
                    ? <>Fixado: <b style={{ color: '#2853a8' }}>{fmtMoeda(fixUsd * fixCambioEf, 'R$', { casas: 0 })}</b> ({fmtNum(fixFrac * 100, 1)}% · {fmtMoeda(fixUsd, 'US$', { casas: 0 })} × {fmtNum(fixCambioEf, 4)}{num(fixCambio) > 0 ? '' : `, dólar futuro ${dolarSug ? dolarSug.codigo : ''}`}) · fica em dólar: <b>{fmtMoeda(valorTela - fixUsd, 'US$', { casas: 0 })}</b> ({emT ? `${fmtNum(((Number(c.a_entregar) - fixAr) * KG_AR) / 1000, 1)} t` : fmtNum(Number(c.a_entregar) - fixAr, 0)})</>
                    : `vazio: o contrato todo fica em dólar${dolarSug ? ` · sugestão de câmbio: dólar futuro ${dolarSug.codigo} R$ ${fmtNum(dolarSug.valor, 4)}` : ''}`}
                </span>
              </div>
            )}
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 12 }}>
              <label style={s.campo}>
                Prazo de entrega
                <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input type="date" value={prazoDe} onChange={(e) => setPrazoDe(e.target.value)} style={{ ...campoNum, width: 150, textAlign: 'left', borderColor: prazoInvalido ? COR.vermelho : COR.borda }} />
                  <span style={{ fontSize: 12, color: COR.suave, textTransform: 'none' }}>a</span>
                  <input type="date" value={prazoAte} onChange={(e) => setPrazoAte(e.target.value)} style={{ ...campoNum, width: 150, textAlign: 'left', borderColor: prazoInvalido ? COR.vermelho : COR.borda }} />
                </span>
              </label>
              <label style={{ ...s.campo, flex: 1, minWidth: 220 }}>
                Pagamento
                <input value={pagTxt} onChange={(e) => setPagTxt(e.target.value)} maxLength={255} placeholder="ex.: 8 dias úteis após o faturamento"
                  style={{ ...campoNum, width: '100%', textAlign: 'left' }} />
              </label>
            </div>
          </div>
          <button type="button" style={{ ...s.botaoSec, padding: '4px 12px', height: 34 }} onClick={aoFechar}>✕</button>
        </div>

        <div style={{ display: 'flex', gap: 8, margin: '16px 0 12px', flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" style={estiloAba(modo === 'qtd')} disabled={!total} onClick={() => trocarModo('qtd')}>Quantidade ({uq})</button>
          <button type="button" style={estiloAba(modo === 'pct')} onClick={() => trocarModo('pct')}>Percentual (%)</button>
          <span style={{ flex: 1 }} />
          {mesesDoPrazo.length > 0 && (
            <button type="button" style={{ ...s.botaoSec, padding: '6px 12px', fontSize: 13 }} onClick={() => igual(mesesDoPrazo)}
              title={mesesDoPrazo.map(rotuloMes).join(', ')}>Meses do prazo ({mesesDoPrazo.length})</button>
          )}
          {!mesesDoPrazo.length && c.meses_contrato && c.meses_contrato.length > 1 && (
            <button type="button" style={{ ...s.botaoSec, padding: '6px 12px', fontSize: 13 }} onClick={() => igual(c.meses_contrato)}
              title={c.meses_contrato.map(rotuloMes).join(', ')}>Meses do contrato ({c.meses_contrato.length})</button>
          )}
          <button type="button" style={{ ...s.botaoSec, padding: '6px 12px', fontSize: 13 }} onClick={() => igual(linhas.map((l) => l.mes))}>Dividir igual</button>
        </div>

        <table style={s.tabela}>
          <thead>
            <tr>
              <th style={s.th}>Mês de entrega</th>
              <th style={{ ...s.th, ...s.num }}>{modo === 'pct' ? '%' : uq}</th>
              <th style={{ ...s.th, ...s.num }}>{emT ? (modo === 'pct' ? 'kg · t' : 't · %') : modo === 'pct' ? uq : '%'}</th>
              <th style={{ ...s.th, ...s.num }}>Dólar do mês</th>
              <th style={{ ...s.th, ...s.num }}>A receber</th>
              <th style={s.th} />
            </tr>
          </thead>
          <tbody>
            {linhas.map((l, i) => (
              <tr key={i}>
                <td style={s.td}>
                  <input type="month" value={l.mes} style={{ ...campoNum, width: 180, textAlign: 'left', ...(foraDoPrazo(l.mes, prazoEd) ? { borderColor: COR.vermelho, color: COR.vermelho } : {}) }}
                    onChange={(e) => setLinhas(linhas.map((x, j) => (j === i ? { ...x, mes: e.target.value } : x)))} />
                  {foraDoPrazo(l.mes, prazoEd) && <span style={{ display: 'block', fontSize: 11, color: COR.vermelho, marginTop: 2 }}>fora do prazo de entrega</span>}
                </td>
                <td style={{ ...s.td, ...s.num }}>
                  <input value={l.v} inputMode="decimal" style={{ ...campoNum, width: 110 }}
                    onChange={(e) => mudarQtd(i, e.target.value)} />
                </td>
                <td style={{ ...s.td, ...s.num, color: COR.suave }}>
                  {emT
                    ? (modo === 'pct' ? `${fmtNum(Math.round(pluma(l)), 0)} kg · ${tn3(pluma(l))}` : `${tn3(pluma(l))} · ${fmtNum(total ? (num(l.v) / total) * 100 : 0, 1)}%`)
                    : modo === 'pct' ? fmtNum(pluma(l), 0) : `${fmtNum(total ? (num(l.v) / total) * 100 : 0, 1)}%`}
                </td>
                <td style={{ ...s.td, ...s.num }} title={dolarDe(l.mes) ? `${dolarDe(l.mes).tipo === 'ptax' ? 'PTAX' : 'Dólar futuro B3'} ${dolarDe(l.mes).codigo}` : ''}>
                  {dolarDe(l.mes) ? <>R$ {fmtNum(dolarDe(l.mes).valor, 4)}<span style={{ display: 'block', fontSize: 11, color: COR.suave }}>{dolarDe(l.mes).codigo}</span></> : '–'}
                </td>
                <td style={{ ...s.td, ...s.num }}>
                  <b>{fmtMoeda(valorMes(l), moedaEf, { casas: 0 })}</b>
                  {conv(valorMes(l), dolarDe(l.mes)) && <span style={{ display: 'block', fontSize: 11, color: COR.suave }}>≈ {conv(valorMes(l), dolarDe(l.mes))}</span>}
                </td>
                <td style={s.td}>
                  {linhas.length > 1 && <button type="button" style={{ all: 'unset', cursor: 'pointer', color: COR.vermelho, fontSize: 13 }}
                    onClick={() => setLinhas(linhas.filter((_, j) => j !== i))}>remover</button>}
                </td>
              </tr>
            ))}
            <tr style={{ fontWeight: 800 }}>
              <td style={s.td}>
                <button type="button" style={{ ...s.botaoSec, padding: '6px 12px', fontSize: 13 }}
                  onClick={() => setLinhas([...linhas, { mes: somarMes(ultimoMes, 1), v: txtQ(Math.max(0, falta), modo) }])}>+ mês</button>
              </td>
              <td style={{ ...s.td, ...s.num }}>{modo === 'pct' ? `${fmtNum(soma, 2)}%` : fmtNum(soma, 0)}</td>
              <td style={{ ...s.td, ...s.num, color: COR.suave }}>{emT ? tn3(modo === 'pct' ? (soma / 100) * total : soma) : ''}</td>
              <td style={{ ...s.td, ...s.num, color: COR.suave }} />
              <td style={{ ...s.td, ...s.num }}>{fmtMoeda(linhas.reduce((t, l) => t + valorMes(l), 0), moedaEf, { casas: 0 })}</td>
              <td style={s.td} />
            </tr>
          </tbody>
        </table>

        <div style={{ marginTop: 10, fontSize: 13, fontWeight: 600, color: ok ? COR.verdeForte : COR.vermelho }}>
          {prazoInvalido ? 'O prazo de entrega termina antes de começar.' : ok ? '✓ Distribuição fecha com o contrato.'
            : Math.abs(falta) > (modo === 'pct' ? 0.05 : tol)
              ? `${falta > 0 ? 'Faltam' : 'Sobram'} ${modo === 'pct' ? `${fmtNum(Math.abs(falta), 2)}%` : `${fmtNum(Math.abs(falta), 0)} ${uq}${emT ? ` (${tn3(Math.abs(falta))})` : ''}`} ${falta > 0 ? 'para fechar' : 'além do limite do'} contrato.`
              : 'Cada mês só pode aparecer uma vez.'}
        </div>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 18, flexWrap: 'wrap' }}>
          {c.partes && <button type="button" style={s.botaoSec} onClick={() => aoSalvar([{ mes: c.mes_original, fracao: 1 }], extras())}>Entrega única ({rotuloMes(c.mes_original)})</button>}
          <button type="button" style={s.botaoSec} onClick={aoFechar}>Cancelar</button>
          <button type="button" style={{ ...s.botao, opacity: ok ? 1 : 0.5 }} disabled={!ok} onClick={salvar}>Salvar divisão</button>
        </div>
      </div>
    </div>
  );
}

const SEL = { ...s.lista, width: 150, height: 36, lineHeight: '34px', borderRadius: 8 };

/** Compras fixadas: quadro fornecedor × mês e a lista para incluir, mudar e excluir. */
function ComprasFixadas({ compras: todas, meses, safraId, culturas, aoMudar, gravar }) {
  const [nova, setNova] = useState({ fornecedor: '', cultura: 'Algodão', mes: meses[1] || meses[0] || '', valor: '' });
  const [filtro, setFiltro] = useState('Algodão'); // cultura mostrada ('' = todas)
  const culturaDe = (c) => c.cultura || 'Algodão';
  const usadas = [...new Set([...todas.map(culturaDe)])].sort((a, b) => (a === 'Algodão' ? -1 : b === 'Algodão' ? 1 : a.localeCompare(b, 'pt-BR')));
  const compras = filtro ? todas.filter((c) => culturaDe(c) === filtro) : todas;
  const chaveForn = (c) => (filtro ? c.fornecedor : `${c.fornecedor}|${culturaDe(c)}`);
  const fornecedores = [...new Set(compras.map(chaveForn))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const mesesCompra = [...new Set(compras.map((c) => c.mes))].sort();
  const moedaDe = (c) => c.moeda || 'US$';
  const soma = (f, moeda = 'US$') => compras.filter((c) => moedaDe(c) === moeda && f(c)).reduce((t, c) => t + Number(c.valor), 0);
  const moedas = ['US$', 'R$'].filter((m) => compras.some((c) => moedaDe(c) === m));
  const moedaForn = (f) => moedaDe(compras.find((c) => chaveForn(c) === f) || {});
  const din = (v, m) => fmtMoeda(v, m, { casas: 0 });
  // câmbio travado (R$ por US$) das compras em US$ já fechadas em reais
  const travadas = (f) => compras.filter((c) => moedaDe(c) === 'US$' && Number(c.cambio) > 0 && f(c));
  const brlTravado = (f) => travadas(f).reduce((t, c) => t + Number(c.valor) * Number(c.cambio), 0);
  const notaTrava = (f) => {
    const ts = travadas(f);
    if (!ts.length) return null;
    const cambios = [...new Set(ts.map((c) => fmtNum(c.cambio, 2)))];
    return <span style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#9a5800' }} title="Câmbio travado: a dívida está fechada em reais">travado {cambios.join('/')} = {din(brlTravado(f), 'R$')}</span>;
  };
  const salvar = (c) => {
    const corpo = { safra_id: safraId, id: c.id, fornecedor: c.fornecedor, cultura: c.cultura || 'Algodão', mes: c.mes, moeda: c.moeda || 'US$', cambio: c.cambio ?? null, valor: Number(String(c.valor).replace(/\./g, '').replace(',', '.')) };
    return gravar('/contratos/algodao/compras', corpo).then((r) => r && r.id);
  };
  const incluir = () => {
    const c = { ...nova, cultura: nova.cultura || 'Algodão', moeda: nova.moeda || 'US$' };
    if (!c.fornecedor.trim() || !c.mes || !c.valor) return;
    salvar(c).then((id) => { if (id) { aoMudar([...todas, { ...c, id, valor: Number(String(c.valor).replace(/\./g, '').replace(',', '.')) }]); setNova({ ...nova, fornecedor: '', valor: '' }); } });
  };
  const mudar = (c, campo, valor) => {
    const n = { ...c, [campo]: campo === 'valor' ? Number(String(valor).replace(/\./g, '').replace(',', '.')) : valor };
    if (campo === 'valor' && !(n.valor > 0)) return;
    aoMudar(todas.map((x) => (x.id === c.id ? n : x)));
    salvar(n);
  };
  const excluir = (c) => { aoMudar(todas.filter((x) => x.id !== c.id)); gravar('/contratos/algodao/compras/excluir', { id: c.id }); };

  return (
    <Painel titulo="Compras fixadas" subtitulo="Despesas já fixadas, no mês do pagamento, com a moeda e a cultura que paga. Só as de algodão entram no casamento acima (ex.: compra paga com soja fica fora); as em R$ só entram convertidas com a opção de contar contratos em R$."
      acoes={(
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {[['', 'Todas'], ...usadas.map((u) => [u, u])].map(([v, r]) => (
            <button key={v || 'todas'} type="button" style={estiloAba(filtro === v)} onClick={() => setFiltro(v)}>
              {r} · {(v ? todas.filter((c) => culturaDe(c) === v) : todas).length}
            </button>
          ))}
        </div>
      )}>
      {compras.length === 0 && <div style={{ ...s.aviso, marginBottom: 12 }}>Nenhuma compra {filtro ? `de ${filtro}` : ''}.</div>}
      {compras.length > 0 && (
        <table style={{ ...s.tabela, marginBottom: 18 }}>
          <thead>
            <tr>
              <th style={s.th}>Fornecedor</th>
              {mesesCompra.map((m) => <th key={m} style={{ ...s.th, ...s.num }}>{rotuloMes(m)}</th>)}
              <th style={{ ...s.th, ...s.num }}>Total</th>
            </tr>
          </thead>
          <tbody>
            {fornecedores.map((f) => (
              <tr key={f}>
                <td style={{ ...s.td, fontWeight: 600 }}>
                  {f.split('|')[0]}
                  {!filtro && <span style={{ fontWeight: 400, fontSize: 12, color: COR.suave }}> · {f.split('|')[1]}</span>}
                </td>
                {mesesCompra.map((m) => { const v = soma((c) => chaveForn(c) === f && c.mes === m, moedaForn(f)); return <td key={m} style={{ ...s.td, ...s.num, color: v ? COR.texto : COR.suave }}>{v ? din(v, moedaForn(f)) : '–'}{v ? notaTrava((c) => chaveForn(c) === f && c.mes === m) : null}</td>; })}
                <td style={{ ...s.td, ...s.num, fontWeight: 700 }}>{din(soma((c) => chaveForn(c) === f, moedaForn(f)), moedaForn(f))}{notaTrava((c) => chaveForn(c) === f)}</td>
              </tr>
            ))}
            {moedas.map((md) => (
              <tr key={md} style={{ fontWeight: 800, background: '#f4f7f4' }}>
                <td style={s.td}>Total {md}</td>
                {mesesCompra.map((m) => { const v = soma((c) => c.mes === m, md); return <td key={m} style={{ ...s.td, ...s.num }}>{v ? din(v, md) : '–'}</td>; })}
                <td style={{ ...s.td, ...s.num }}>{din(soma(() => true, md), md)}</td>
              </tr>
            ))}
            {travadas(() => true).length > 0 && (
              <tr style={{ fontWeight: 700, background: '#fff6e8', color: '#7a4600' }}>
                <td style={s.td}>Câmbio travado (em R$)</td>
                {mesesCompra.map((m) => { const v = brlTravado((c) => c.mes === m); return <td key={m} style={{ ...s.td, ...s.num }}>{v ? din(v, 'R$') : '–'}</td>; })}
                <td style={{ ...s.td, ...s.num }}>{din(brlTravado(() => true), 'R$')}</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      <details>
        <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 14, marginBottom: 10 }}>Editar compras ({compras.length})</summary>
        <table style={s.tabela}>
          <thead><tr><th style={s.th}>Fornecedor</th><th style={s.th}>Cultura</th><th style={s.th}>Mês</th><th style={s.th}>Moeda</th><th style={{ ...s.th, ...s.num }}>Valor</th><th style={{ ...s.th, ...s.num }} title="R$ por US$ da compra em US$ já fechada em reais">Câmbio travado</th><th style={s.th} /></tr></thead>
          <tbody>
            {compras.slice().sort((a, b) => a.fornecedor.localeCompare(b.fornecedor, 'pt-BR') || a.mes.localeCompare(b.mes)).map((c) => (
              <tr key={c.id}>
                <td style={s.td}><input style={{ ...campoNum, width: 240, textAlign: 'left' }} defaultValue={c.fornecedor} onBlur={(e) => e.target.value.trim() && e.target.value !== c.fornecedor && mudar(c, 'fornecedor', e.target.value.trim())} /></td>
                <td style={s.td}>
                  <select style={SEL} value={culturaDe(c)} onChange={(e) => mudar(c, 'cultura', e.target.value)}>
                    {[...new Set([...culturas, culturaDe(c)])].map((u) => <option key={u} value={u}>{u}</option>)}
                  </select>
                </td>
                <td style={s.td}><input type="month" style={{ ...campoNum, width: 160, textAlign: 'left' }} defaultValue={c.mes} onChange={(e) => e.target.value && mudar(c, 'mes', e.target.value)} /></td>
                <td style={s.td}>
                  <select style={{ ...SEL, width: 80 }} value={moedaDe(c)} onChange={(e) => mudar(c, 'moeda', e.target.value)}>
                    <option value="US$">US$</option><option value="R$">R$</option>
                  </select>
                </td>
                <td style={{ ...s.td, ...s.num }}><input style={{ ...campoNum, width: 140 }} defaultValue={fmtNum(c.valor, 2)} onBlur={(e) => mudar(c, 'valor', e.target.value)} /></td>
                <td style={{ ...s.td, ...s.num }}>
                  {moedaDe(c) === 'US$' ? (
                    <>
                      <CampoNum valor={c.cambio} largura={80} casas={4} placeholder="–" destaque={Number(c.cambio) > 0}
                        aoSalvar={(v) => { const n = { ...c, cambio: v && v > 0 ? v : null }; aoMudar(todas.map((x) => (x.id === c.id ? n : x))); salvar(n); }} />
                      {Number(c.cambio) > 0 && <span style={{ display: 'block', fontSize: 11, color: '#9a5800' }}>= {din(Number(c.valor) * Number(c.cambio), 'R$')}</span>}
                    </>
                  ) : <span style={{ color: COR.suave }}>–</span>}
                </td>
                <td style={s.td}><button type="button" style={{ ...s.botaoSec, padding: '6px 12px' }} onClick={() => excluir(c)}>Excluir</button></td>
              </tr>
            ))}
            <tr>
              <td style={s.td}><input style={{ ...campoNum, width: 240, textAlign: 'left' }} placeholder="Fornecedor" value={nova.fornecedor} onChange={(e) => setNova({ ...nova, fornecedor: e.target.value })} /></td>
              <td style={s.td}>
                <select style={SEL} value={nova.cultura} onChange={(e) => setNova({ ...nova, cultura: e.target.value })}>
                  {culturas.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </td>
              <td style={s.td}><input type="month" style={{ ...campoNum, width: 160, textAlign: 'left' }} value={nova.mes} onChange={(e) => setNova({ ...nova, mes: e.target.value })} /></td>
              <td style={s.td}>
                <select style={{ ...SEL, width: 80 }} value={nova.moeda || 'US$'} onChange={(e) => setNova({ ...nova, moeda: e.target.value })}>
                  <option value="US$">US$</option><option value="R$">R$</option>
                </select>
              </td>
              <td style={{ ...s.td, ...s.num }}><input style={{ ...campoNum, width: 140 }} placeholder="0,00" value={nova.valor} onChange={(e) => setNova({ ...nova, valor: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && incluir()} /></td>
              <td style={s.td} />
              <td style={s.td}><button type="button" style={{ ...s.botao, padding: '6px 14px' }} onClick={incluir}>Incluir</button></td>
            </tr>
          </tbody>
        </table>
      </details>
    </Painel>
  );
}

/** Campo de número que grava ao sair (vírgula ou ponto decimal); vazio grava null. */
function CampoNum({ valor, aoSalvar, largura = 90, casas = 2, placeholder = '', destaque = false, cor, fixas = false }) {
  const fmt = (v) => (v == null || v === '' ? '' : fixas ? Number(v).toFixed(casas).replace('.', ',') : String(Math.round(Number(v) * 10 ** casas) / 10 ** casas).replace('.', ','));
  const [v, setV] = useState(fmt(valor));
  useEffect(() => { setV(fmt(valor)); }, [valor]);
  const salvar = () => {
    const t = String(v).trim();
    if (t === fmt(valor)) return;
    if (t === '') { aoSalvar(null); return; }
    const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
    if (Number.isFinite(n)) aoSalvar(n); else setV(fmt(valor));
  };
  return (
    <input value={v} placeholder={placeholder} inputMode="decimal" onChange={(e) => setV(e.target.value)} onBlur={salvar}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      style={{ ...campoNum, width: largura, height: 32, padding: '0 8px', fontSize: 13, borderColor: destaque ? COR.verde : COR.borda, color: cor || COR.texto, fontWeight: cor ? 700 : 400 }} />
  );
}

/** Lê cotações coladas: "CTZ27 78,22", "Z27 78.22", "Dez/27 78,22"… → [[código, cents]]. */
function lerCotacoesIce(texto) {
  const MES = { jan: null, fev: null, mar: 'H', mai: 'K', jul: 'N', out: 'V', dez: 'Z', may: 'K', oct: 'V', dec: 'Z' };
  const r = [];
  for (const linha of String(texto || '').split(/\n|;/)) {
    let m = /\b(?:CT)?([HKNVZ])(\d{2}|\d{4})\b[^\d]*?(\d{2,3}(?:[.,]\d+)?)/i.exec(linha);
    let cod = null; let val = null;
    if (m) { cod = `${m[1].toUpperCase()}${m[2].slice(-2)}`; val = m[3]; } else {
      m = /\b([a-z]{3})[\/\s-]*(\d{2}|\d{4})\b[^\d]*?(\d{2,3}(?:[.,]\d+)?)/i.exec(linha);
      if (m && MES[m[1].toLowerCase()]) { cod = `${MES[m[1].toLowerCase()]}${m[2].slice(-2)}`; val = m[3]; }
    }
    const n = val == null ? NaN : Number(String(val).replace(',', '.'));
    if (cod && Number.isFinite(n) && n > 0 && n < 1000) r.push([cod, n]);
  }
  return r;
}

/**
 * Formação de preço (como a planilha de programação): por contrato, fixado ou simulado (vencimento ICE + base),
 * cents/lb → US$/@ → R$/@ (dólar do mês do 1º recebimento) → bruto, SENAR e líquido. A curva da ICE é informada aqui
 * (ou colada). A formação registrada vale no casamento; sem ela, o valor informado ou o da SSCrop.
 */
function FormacaoPreco({ contratos: todos, ice, senarPct, iceAtualizado, dolarDe, aoIce, aoPreco }) {
  const [colar, setColar] = useState('');
  const [aberto, setAberto] = useState(false);
  const contratos = naOrdem(todos.filter((c) => c.unidade === '@'));
  const linhas = contratos.map((c) => {
    const meses = (c.partes && c.partes.length ? c.partes.map((p) => p.mes) : [c.mes]).filter(Boolean).sort();
    const mesReceb = meses[0] || null;
    const reg = c.preco_portal || null;
    const d = dolarDe(mesReceb);
    const f = formarPreco(c, reg, { ice, mesReceb, dolar: d && d.valor, senarPct });
    return { c, meses, mesReceb, reg, f, dolar: d };
  });
  // só a base dos contratos (CTZ do ano de entrega; ex.: CTZ27) e algum vencimento escolhido à mão
  const codigos = [...new Set([...linhas.map((l) => iceBase(l.mesReceb)), ...linhas.map((l) => l.f && l.f.ice_ref)].filter(Boolean))]
    .sort((a, b) => String(mesDoIce(a)).localeCompare(String(mesDoIce(b))));
  const soma = (k) => linhas.reduce((t, l) => t + (Number(l.f && l.f[k]) || 0), 0);
  // bruto de todos em R$: US$ × dólar do mês do 1º recebimento + os contratos em R$
  const brutoTotalBrl = linhas.reduce((t, l) => t + (!l.f ? 0 : (Number(l.f.bruto_brl) || 0) + (l.f.dolar ? (Number(l.f.bruto_usd) || 0) * l.f.dolar : 0)), 0);
  // "OFF Z7" (desconto), "EVEN Z7", "ON Z7" (prêmio); fixado com basis 0: "NY EVEN Z27 (on call)"
  const caract = (b, ref, fixado) => {
    if (b == null || !ref) return '';
    const curtoRef = `${ref[0]}${String(ref).slice(-1)}`;
    const v = Number(b);
    if (Math.abs(v) < 0.005) return fixado ? `EVEN ${curtoRef} · on call` : `EVEN ${curtoRef}`;
    return `${v < 0 ? 'OFF' : 'ON'} ${curtoRef}`;
  };
  // CTZ de referência (o primeiro informado), para o basis implícito dos fixados
  const ctzBase = (() => { const k = codigos.find((x) => ice.has(x)); return k ? Number(ice.get(k)) : null; })();
  const qtdTotal = linhas.reduce((t, l) => t + (Number(l.c.a_entregar) || 0), 0);

  const mudarTipo = (l, tipo) => {
    const { c, f } = l;
    if (tipo === 'simulado') {
      const ref = (l.reg && l.reg.ice_ref) || iceBase(l.mesReceb);
      const iceC = ice.get(ref);
      const base = l.reg && l.reg.base != null ? l.reg.base : iceC != null && f && f.cents != null ? Math.round((f.cents - iceC) * 100) / 100 : 0;
      aoPreco(c.id, { tipo, ice_ref: (l.reg && l.reg.ice_ref) || null, base, cents: null, moeda: 'US$' });
    } else {
      // mantém o preço e a moeda atuais (cents/lb em US$; R$/@ em R$)
      aoPreco(c.id, { tipo, cents: f ? (f.moeda === 'R$' ? f.brl_arroba : f.cents) : null, base: l.reg && l.reg.base != null ? l.reg.base : null, ice_ref: null, moeda: f ? f.moeda : null });
    }
  };
  const th = { ...s.th, whiteSpace: 'nowrap', fontSize: 11, padding: '8px 4px', verticalAlign: 'bottom' };
  const td = { ...s.td, whiteSpace: 'nowrap', fontSize: 13, padding: '8px 4px', verticalAlign: 'middle' };
  const etiqueta = (diferente) => ({ display: 'inline-block', marginLeft: 4, padding: '0 6px', borderRadius: 6, fontSize: 11, fontWeight: 700, lineHeight: '18px',
    background: diferente ? '#fff1dc' : '#eef2ee', color: diferente ? '#9a5800' : COR.suave });
  const num = { ...td, ...s.num };
  const suave = { display: 'block', fontSize: 11, color: COR.suave };
  const usd0 = (v) => (v == null ? '–' : fmtMoeda(v, 'US$', { casas: 0 }));
  const lidas = lerCotacoesIce(colar);
  const fonte = { formacao: ['formação', COR.verdeForte], informado: ['informado', '#2853a8'], sscrop: ['SSCrop', COR.suave] };

  return (
    <Painel titulo="Formação de preço" semRolagem
      subtitulo={`Fixado: o preço do contrato (cents/lb em US$, ou R$/@). Simulado: a ICE (Cotton No. 2) dezembro do ano de entrega (${codigos.map((k) => `CT${k}`).join(', ') || 'CTZ'}) + a base (prêmio) em cents; a variação entre os meses vem do dólar. US$/@ = cents × 0,3307 (33,07 lb por @). R$/@ pelo dólar futuro do mês do 1º recebimento. SENAR ${fmtNum(senarPct, 1)}% sobre o bruto. A formação que você editar passa a valer no casamento; "↺" volta ao preço da SSCrop.`}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 14 }}>
        <div style={{ fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: COR.suave, marginRight: 4, paddingBottom: 2 }}>
          ICE algodão · base dos contratos
          <span style={{ display: 'block', fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>{!codigos.some((k) => ice.has(k)) ? 'informe a cotação' : iceAtualizado ? `atualizada em ${String(iceAtualizado).slice(8, 10)}/${String(iceAtualizado).slice(5, 7)}/${String(iceAtualizado).slice(0, 4)}` : 'informada agora'}</span>
        </div>
        {codigos.map((k) => (
          <label key={k} style={{ ...s.campo, gap: 4, fontSize: 12 }} title={`Vencimento ${rotuloMes(mesDoIce(k))}`}>
            CT{k} <span style={{ fontWeight: 400, color: COR.suave }}>{rotuloMes(mesDoIce(k))}</span>
            <CampoNum valor={ice.get(k)} largura={84} destaque={ice.has(k)} aoSalvar={(v) => aoIce([[k, v != null && v > 0 ? v : null]])} />
          </label>
        ))}
        <button type="button" style={{ ...s.botaoSec, padding: '0 12px', height: 32, fontSize: 13 }} onClick={() => setAberto(!aberto)}>Colar cotações</button>
      </div>
      {codigos.some((k) => ice.has(k)) && !linhas.some((l) => l.f && l.f.tipo === 'simulado') && (
        <div style={{ ...s.aviso, marginBottom: 12, color: '#9a5800', background: '#fff1dc', borderRadius: 8, padding: '8px 12px' }}>
          Nenhum contrato está como <b>Simulado</b>: a cotação da ICE só entra nos simulados. Troque "Fixado" por "Simulado" nos contratos a fixar e informe a base de cada um.
        </div>
      )}
      {aberto && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flexWrap: 'wrap', marginBottom: 14 }}>
          <textarea value={colar} onChange={(e) => setColar(e.target.value)} rows={4} placeholder={'Cole do TradingView / Agrinvest:\nCTZ27 78,22'}
            style={{ width: 340, borderRadius: 8, border: `1px solid ${COR.borda}`, padding: 8, fontFamily: 'inherit', fontSize: 13 }} />
          <div style={{ fontSize: 13 }}>
            {lidas.length ? lidas.map(([k, v]) => <div key={k}>CT{k}: <b>{fmtNum(v, 2)}</b></div>) : <span style={{ color: COR.suave }}>nenhuma cotação reconhecida</span>}
            <button type="button" style={{ ...s.botao, marginTop: 8, opacity: lidas.length ? 1 : 0.5 }} disabled={!lidas.length}
              onClick={() => { aoIce(lidas); setColar(''); setAberto(false); }}>Usar {lidas.length} cotações</button>
          </div>
        </div>
      )}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ ...s.tabela, fontSize: 13 }}>
          <thead>
            <tr>
              <th style={th}>Contrato</th>
              <th style={{ ...th, ...s.num }}>Qtd</th>
              <th style={th}>Preço</th>
              <th style={th} title="Fixado: cents/lb (contrato em R$: R$/@). Simulado: a cotação do CTZ">Preço fixo / CTZ</th>
              <th style={{ ...th, ...s.num }} title="Em US$/lb, como na planilha (0,0200 = 2 cents). Simulado: prêmio sobre o CTZ. Fixado: informativo; sem valor, preço − CTZ (implícito)">Basis (US$/lb)</th>
              <th style={{ ...th, ...s.num }}>Cents/lb</th>
              <th style={{ ...th, ...s.num }}>R$/@</th>
              <th style={{ ...th, ...s.num }}>Bruto</th>
              <th style={{ ...th, ...s.num }}>SENAR</th>
              <th style={{ ...th, ...s.num }}>Líquido</th>
              <th style={th}>Entrega</th>
              <th style={{ ...th, ...s.num }}>No casamento</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => {
              const { c, f, reg } = l;
              const simulado = f && f.tipo === 'simulado';
              const [rot, cor] = fonte[c.fonte_valor] || fonte.sscrop;
              const moedaF = f ? f.moeda : c.moeda;
              const din = (v, m) => (v == null ? '–' : fmtMoeda(v, m, { casas: 0 }));
              return (
                <tr key={c.id} style={{ background: simulado ? VERDE_SIMULADO : 'transparent' }} title={simulado ? 'Preço simulado (CTZ + basis)' : undefined}>
                  <td style={td}>
                    <b>{c.documento}</b> <span style={etiqueta(moedaF !== (c.moeda_sscrop || c.moeda))} title={moedaF !== (c.moeda_sscrop || c.moeda) ? `Na SSCrop: ${c.moeda_sscrop}` : ''}>{moedaF}</span>
                    <span style={{ ...suave, maxWidth: 156, overflow: 'hidden', textOverflow: 'ellipsis' }} title={`${c.cliente}${c.corretora ? ` · ${c.corretora}` : ''}`}>{curto(c.cliente)}{c.corretora ? ` · ${c.corretora}` : ''}</span>
                    {c.cessao && <Cedido itens={c.cessao} moeda={c.moeda} />}
                  </td>
                  <td style={num}><Qt a={c.a_entregar} /></td>
                  <td style={td}>
                    <select value={f ? f.tipo : 'fixado'} onChange={(e) => mudarTipo(l, e.target.value)} style={{ ...campoNum, width: 92, height: 32, textAlign: 'left', fontSize: 13, paddingRight: 4 }}>
                      <option value="fixado">Fixado</option>
                      <option value="simulado">Simulado</option>
                    </select>
                    {reg && <button type="button" title="Voltar ao preço da SSCrop" onClick={() => aoPreco(c.id, null)}
                      style={{ all: 'unset', cursor: 'pointer', color: COR.suave, fontSize: 15, marginLeft: 4 }}>↺</button>}
                  </td>
                  <td style={td}>
                    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                      {simulado ? (
                        <>
                          <span style={{ minWidth: 44, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: f.ice_cents == null ? COR.vermelho : COR.texto }}
                            title={f.ice_cents == null ? `Informe CT${f.ice_ref} na curva` : `CT${f.ice_ref}`}>{f.ice_cents == null ? '?' : fmtNum(f.ice_cents, 2)}</span>
                        </>
                      ) : f && f.moeda === 'US$' ? (
                        <>
                          <CampoNum valor={f.cents} largura={70} destaque={Boolean(reg)} aoSalvar={(v) => aoPreco(c.id, { tipo: 'fixado', cents: v, base: reg ? reg.base : null, ice_ref: null, moeda: reg && reg.moeda ? reg.moeda : null })} />
                        </>
                      ) : f ? (
                        <>
                          <CampoNum valor={f.brl_arroba} largura={70} destaque={Boolean(reg)} aoSalvar={(v) => aoPreco(c.id, { tipo: 'fixado', cents: v, base: reg ? reg.base : null, ice_ref: null, moeda: 'R$' })} />
                          <span style={{ fontSize: 11, color: COR.suave }}>R$</span>
                        </>
                      ) : '–'}
                    </span>
                  </td>
                  <td style={num}>
                    {simulado || (reg && reg.base != null) ? (
                      <span title={simulado ? 'Basis sobre o CTZ (forma o preço)' : 'Basis do contrato (informativo: o preço já está fixado)'}>
                        {/* na tela em US$/lb, como na planilha (0,0200 = 2 cents); gravado em cents */}
                        <CampoNum valor={reg && reg.base != null ? reg.base / 100 : null} largura={74} casas={4} placeholder="0,0000" fixas destaque={simulado}
                          cor={Number(reg && reg.base) < 0 ? COR.vermelho : undefined}
                          aoSalvar={(u) => { const v = u == null ? null : Math.round(u * 100 * 10000) / 10000;
                            aoPreco(c.id, simulado ? { ...reg, base: v ?? 0 } : (v == null && !reg.cents && reg.tipo === 'fixado' && !reg.moeda ? null : { ...reg, base: v })); }} />
                        <span style={{ ...suave, fontWeight: 700, color: Number(reg && reg.base) < 0 ? COR.vermelho : COR.suave }}>{caract(reg && reg.base, f && (f.ice_ref || codigos[0]), !simulado)}</span>
                      </span>
                    ) : f && f.cents != null && ctzBase != null ? (
                      <span title={`Implícito: ${fmtNum(f.cents / 100, 4)} − CTZ ${fmtNum(ctzBase / 100, 4)} (US$/lb)`} style={{ color: f.cents - ctzBase < 0 ? COR.vermelho : COR.suave }}>
                        {f.cents - ctzBase > 0 ? '+' : ''}{fmtNum((f.cents - ctzBase) / 100, 4)}<span style={suave}>implícito</span>
                      </span>
                    ) : '–'}
                  </td>
                  <td style={num}>
                    <b>{f && f.cents != null ? fmtNum(f.cents, 2) : '–'}</b>
                    {f && f.usd_arroba != null && <span style={suave}>US$ {fmtNum(f.usd_arroba, 2)}/@</span>}
                  </td>
                  <td style={num} title={l.dolar ? `${l.dolar.tipo === 'ptax' ? 'PTAX' : 'Dólar futuro B3'} ${l.dolar.codigo}: R$ ${fmtNum(l.dolar.valor, 4)}` : ''}>
                    {f && f.brl_arroba != null ? fmtNum(f.brl_arroba, 2) : '–'}
                    {l.dolar && f && f.moeda === 'US$' && <span style={suave}>dólar {fmtNum(l.dolar.valor, 4)}</span>}
                  </td>
                  <td style={num}>
                    {f ? din(moedaF === 'US$' ? f.bruto_usd : f.bruto_brl, moedaF) : '–'}
                    {/* bruto na outra moeda, pelo dólar do mês do 1º recebimento */}
                    {f && f.dolar && moedaF === 'US$' && f.bruto_usd != null && <span style={suave}>{fmtMoeda(f.bruto_usd * f.dolar, 'R$', { casas: 0 })}</span>}
                    {f && f.dolar && moedaF === 'R$' && f.bruto_brl != null && <span style={suave}>{fmtMoeda(f.bruto_brl / f.dolar, 'US$', { casas: 0 })}</span>}
                  </td>
                  <td style={{ ...num, color: COR.suave }}>{f && (f.senar_usd ?? f.senar_brl) != null ? `− ${din(moedaF === 'US$' ? f.senar_usd : f.senar_brl, moedaF)}` : '–'}</td>
                  <td style={{ ...num, fontWeight: 700 }}>{f ? din(f.liquido, moedaF) : '–'}</td>
                  <td style={td}>
                    {l.meses.length ? `${mesCurto(l.meses[0])}${l.meses.length > 1 ? ` – ${mesCurto(l.meses[l.meses.length - 1])}` : ''}` : '–'}
                    <span style={suave}>{l.meses.length} {l.meses.length === 1 ? 'mês' : 'meses'}</span>
                  </td>
                  <td style={num}>
                    {fmtMoeda(c.a_receber, c.moeda, { casas: 0 })}
                    <span style={{ ...suave, color: cor, fontWeight: 700 }}>{rot}{reg && c.fonte_valor !== 'formacao' ? ' · falta a ICE' : ''}</span>
                  </td>
                </tr>
              );
            })}
            <tr style={{ fontWeight: 800, background: '#f4f7f4' }}>
              <td style={td}>Total</td>
              <td style={num}><Qt a={qtdTotal} /></td>
              <td style={td} colSpan={5} />
              <td style={num} title="Embaixo: o bruto de todos os contratos em R$ (US$ × dólar do mês do 1º recebimento + contratos em R$)">
                {usd0(soma('bruto_usd'))}{soma('bruto_brl') ? <span style={suave}>+ {fmtMoeda(soma('bruto_brl'), 'R$', { casas: 0 })}</span> : null}
                {brutoTotalBrl > 0 && <span style={{ ...suave, fontWeight: 700 }}>= {fmtMoeda(brutoTotalBrl, 'R$', { casas: 0 })}</span>}
              </td>
              <td style={{ ...num, color: COR.suave }}>− {usd0(soma('senar_usd'))}{soma('senar_brl') ? <span style={suave}>− {fmtMoeda(soma('senar_brl'), 'R$', { casas: 0 })}</span> : null}</td>
              <td style={num}>{usd0(soma('liquido_usd'))}{soma('liquido_brl') ? <span style={suave}>{fmtMoeda(soma('liquido_brl'), 'R$', { casas: 0 })}</span> : null}</td>
              <td style={td} />
              <td style={num}>{usd0(contratos.filter((c) => c.moeda === 'US$').reduce((t, c) => t + (Number(c.a_receber) || 0), 0))}
                {contratos.some((c) => c.moeda === 'R$') && <span style={suave}>{fmtMoeda(contratos.filter((c) => c.moeda === 'R$').reduce((t, c) => t + (Number(c.a_receber) || 0), 0), 'R$', { casas: 0 })}</span>}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </Painel>
  );
}
