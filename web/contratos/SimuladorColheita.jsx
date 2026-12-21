import React, { useEffect, useMemo, useRef, useState } from 'react';
import { pedir, fmtNum, fmtData, fmtMoeda, s, estiloAba, COR } from '../comum';
import { naSimulacao, completarConfig, fecharContratos, metasDosContratos, FECHAMENTO_PADRAO, simularColheita, simularSoColheita, dimensionarMetas, sugerirInicioTransporte, rolinhosDoPivo, datasPivo, plumaAte, capacidades, CONFIG_PADRAO, PESO_ROLINHO_PADRAO } from '../../server/colheita-simulador';

/**
 * Simulação da colheita (aba de Contratos, ao lado da Gestão do algodão), em blocos: 1 pivôs (plantio e colheita
 * prevista), 2 metas, 3 máquinas de colheita, 4 transporte, 5 algodoeiras, 6 resultado, 7 fechamento com os contratos. Linha do tempo diária, de segunda a
 * domingo, com estoque em cada etapa (lavoura, pátio de cada algodoeira). Usa a produção estimada dos talhões marcados,
 * o rendimento de pluma e o peso do Rolinho da Gestão do algodão (nada se repete aqui). A configuração fica gravada
 * no portal, por safra.
 */

const GARGALO = {
  colheita: { nome: 'Colheita', cor: '#3c8f25', fundo: '#e4f4da', dica: 'nada parado: transporte e algodoeiras esperam a colheita' },
  transporte: { nome: 'Transporte', cor: '#b45309', fundo: '#fff1dc', dica: 'Rolinhos acumulando na lavoura com os caminhões no limite' },
  recebimento: { nome: 'Recebimento', cor: '#6b3fa0', fundo: '#f1eafa', dica: 'Rolinhos na lavoura sem algodoeira para receber (fechada ou pátio cheio)' },
  beneficiamento: { nome: 'Beneficiamento', cor: '#b3261e', fundo: '#fdecea', dica: 'fila no pátio da algodoeira com o beneficiamento no limite' },
};
const CORES_ALG = ['#1f6fb2', '#b3261e', '#6b3fa0', '#0f766e', '#a16207', '#be185d'];

export const campo = {
  boxSizing: 'border-box', height: 38, width: '100%', padding: '0 10px', borderRadius: 8, border: `1px solid ${COR.borda}`,
  fontSize: 14, fontFamily: 'inherit', fontVariantNumeric: 'tabular-nums', background: '#fff', color: COR.texto,
};
export const thT = { ...s.th, whiteSpace: 'normal', verticalAlign: 'bottom', padding: '8px 8px', lineHeight: 1.3 };
export const td = { ...s.td, padding: '7px 8px' };
export const tdM = { ...td, verticalAlign: 'middle' }; // linha com campos: texto e campos centralizados na altura
export const caixa = { background: '#f8faf8', border: `1px solid ${COR.borda}`, borderRadius: 12, padding: '14px 16px' };
export const rotCaixa = { fontSize: 12, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', marginBottom: 10 };
const t1 = (kg) => `${fmtNum((Number(kg) || 0) / 1000, 1)} t`;
const ro = (n) => fmtNum(Math.round(Number(n) || 0), 0);
const pctTxt = (v) => (v == null ? '–' : `${fmtNum(v * 100, 0)}%`);
const dataCurta = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '–');
const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const diaSemana = (d) => DIAS_SEMANA[new Date(`${d}T12:00:00Z`).getUTCDay()];
const novaId = () => `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/** Número digitado (vírgula ou ponto); grava ao sair do campo. */
export function Num({ valor, aoMudar, casas = 0, placeholder = '', sufixo = null, largura }) {
  const [v, setV] = useState(valor == null ? '' : String(valor).replace('.', ','));
  useEffect(() => { setV(valor == null ? '' : String(valor).replace('.', ',')); }, [valor]);
  const salvar = () => {
    const t = String(v).trim();
    if (t === '') { if (valor != null) aoMudar(null); return; }
    const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
    if (Number.isFinite(n) && n >= 0) { const r = Math.round(n * 10 ** casas) / 10 ** casas; if (r !== valor) aoMudar(r); else setV(String(valor).replace('.', ',')); } else setV(valor == null ? '' : String(valor).replace('.', ','));
  };
  return (
    <div style={{ position: 'relative', width: largura }}>
      <input style={{ ...campo, textAlign: 'right', paddingRight: sufixo ? 16 + String(sufixo).length * 8 : 10 }} value={v} placeholder={placeholder} inputMode="decimal"
        onChange={(e) => setV(e.target.value)} onBlur={salvar} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      {sufixo && <span style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', fontSize: 13, color: COR.suave, pointerEvents: 'none' }}>{sufixo}</span>}
    </div>
  );
}

export function Linha({ rotulo, children, nota }) {
  return (
    <label style={{ display: 'grid', gridTemplateColumns: '1fr 150px', alignItems: 'center', gap: 10, marginBottom: 8, fontSize: 13 }}>
      <span>{rotulo}{nota && <span style={{ display: 'block', fontSize: 11, color: COR.suave }}>{nota}</span>}</span>
      {children}
    </label>
  );
}

export function Resultado({ rotulo, valor, nota, cor }) {
  return (
    <div style={{ ...caixa, background: '#fff', padding: '12px 14px' }}>
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: COR.suave }}>{rotulo}</div>
      <div style={{ fontSize: 20, fontWeight: 800, marginTop: 4, color: cor || COR.texto, fontVariantNumeric: 'tabular-nums' }}>{valor}</div>
      {nota && <div style={{ fontSize: 12, color: COR.suave, marginTop: 3 }}>{nota}</div>}
    </div>
  );
}

function EtiquetaGargalo({ g }) {
  const x = GARGALO[g];
  if (!x) return null;
  return <span title={x.dica} style={{ display: 'inline-block', padding: '1px 8px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, color: x.cor, background: x.fundo, marginRight: 4, whiteSpace: 'nowrap' }}>{x.nome}</span>;
}

/**
 * Ritmo da colheita pelas máquinas: ha/dia × produtividade média dos pivôs selecionados (a da Gestão do algodão) =
 * algodão em caroço, Rolinhos e pluma por dia; área ÷ ha/dia = dias de colheita (máquinas trabalhando sem parar).
 */
function RitmoColheita({ haDia, talhoes, peso, rendimento, sim }) {
  const rolinhos = talhoes.reduce((t, l) => t + rolinhosDoPivo(l, peso), 0);
  const area = talhoes.reduce((t, l) => t + (Number(l.area) || 0), 0);
  const arrobas = talhoes.reduce((t, l) => t + (Number(l.producao_caroco) || 0), 0);
  const prod = area > 0 ? arrobas / area : 0; // @/ha de algodão em caroço, média ponderada pela área
  const kgDia = haDia * prod * 15;
  const totalKg = arrobas * 15;
  const dias = haDia > 0 && area > 0 ? Math.ceil(area / haDia - 1e-9) : null;
  const r = sim && sim.ok ? sim.resumo : null;
  const corrido = r && r.inicio && r.fim_colheita ? Math.round((Date.parse(r.fim_colheita) - Date.parse(r.inicio)) / 864e5) + 1 : null;
  const linha = { display: 'flex', justifyContent: 'space-between', gap: 10, padding: '5px 0', borderBottom: `1px solid ${COR.linha}`, fontSize: 13.5 };
  const val = { fontWeight: 800, fontVariantNumeric: 'tabular-nums', textAlign: 'right' };
  return (
    <div style={{ marginTop: 10, background: COR.verdeClaro, borderRadius: 10, padding: '10px 14px' }}>
      <div style={linha}><span>Área selecionada</span><span style={val}>{fmtNum(area, 1)} ha · {talhoes.length} {talhoes.length === 1 ? 'pivô' : 'pivôs'}</span></div>
      <div style={linha}><span>Capacidade de colheita</span><span style={val}>{fmtNum(haDia, 1)} ha/dia</span></div>
      <div style={linha}><span>Produtividade média <span style={{ color: COR.suave }}>(pivôs selecionados)</span></span><span style={val}>{fmtNum(prod, 0)} @/ha</span></div>
      <div style={linha}><span>Algodão em caroço por dia</span><span style={val}>{fmtNum(kgDia / 1000, 1)} t/dia</span></div>
      <div style={linha}><span>Rolinhos por dia <span style={{ color: COR.suave }}>({fmtNum(peso, 0)} kg)</span></span><span style={val}>{fmtNum(kgDia / peso, 1)} Rolinhos/dia</span></div>
      <div style={linha}><span>Pluma por dia <span style={{ color: COR.suave }}>({fmtNum(rendimento, 1)}%)</span></span><span style={val}>{fmtNum((kgDia * (Number(rendimento) || 0)) / 100 / 1000, 1)} t/dia</span></div>
      <div style={linha}><span>Volume a colher</span><span style={val}>{fmtNum(totalKg / 1000, 1)} t de algodão em caroço · {ro(rolinhos)} Rolinhos</span></div>
      <div style={{ ...linha, borderBottom: 'none', fontSize: 15 }}>
        <span><b>Dias de colheita</b> <span style={{ color: COR.suave, fontSize: 12.5 }}>({fmtNum(area, 0)} ha ÷ {fmtNum(haDia, 1)} ha/dia)</span></span>
        <span style={{ ...val, color: COR.verdeForte }}>{dias == null ? '–' : `${dias} dias`}</span>
      </div>
      {corrido != null && corrido > dias && (
        <div style={{ fontSize: 12, color: '#9a5800', marginTop: 4 }}>
          No calendário: {corrido} dias ({dataCurta(r.inicio)} → {dataCurta(r.fim_colheita)}), porque as colhedoras esperam a data de colheita prevista de alguns pivôs.
        </div>
      )}
    </div>
  );
}

/** Metas de pluma (data + t) com o atingido no planejamento atual e a sugestão para cumprir todas. */
function Metas({ metas, dim, setMeta, tirarMeta, aplicar }) {
  if (!metas.length) return <div style={s.aviso}>Nenhuma meta. Clique em “+ Meta” (ex.: 500 t de pluma beneficiada até 31/07).</div>;
  const atual = new Map(((dim && dim.atual) || []).map((x) => [`${x.data}|${x.meta_t}`, x]));
  const muda = dim && dim.possivel && !dim.cumpre_hoje;
  const linhaSug = (rotulo, de, para, un) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '4px 0', fontSize: 13.5 }}>
      <span>{rotulo}</span>
      <span style={{ fontWeight: 800 }}>{para === de ? <span style={{ color: COR.suave, fontWeight: 600 }}>{de} {un} (como está)</span> : <>{de} → <span style={{ color: COR.verdeForte }}>{para}</span> {un}</>}</span>
    </div>
  );
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 14, alignItems: 'start' }}>
      <table style={{ ...s.tabela, fontSize: 13.5 }}>
        <thead><tr><th style={thT}>Até</th><th style={{ ...thT, textAlign: 'right' }}>Pluma beneficiada (t)</th><th style={thT}>Planejamento atual</th><th style={thT} /></tr></thead>
        <tbody>
          {metas.map((m, i) => {
            const x = atual.get(`${m.data}|${Number(m.pluma_t)}`);
            return (
              <tr key={i}>
                <td style={{ ...tdM, width: 160 }}><input type="date" style={campo} value={m.data || ''} onChange={(e) => setMeta(i, 'data', e.target.value || null)} /></td>
                <td style={{ ...tdM, width: 140 }}><Num valor={m.pluma_t} casas={1} sufixo="t" aoMudar={(v) => setMeta(i, 'pluma_t', v)} /></td>
                <td style={tdM}>
                  {x ? <span style={{ fontWeight: 700, color: x.ok ? COR.verdeForte : COR.vermelho }}>{x.ok ? '✓' : '✗'} {fmtNum(x.pluma_t, 1)} t até {dataCurta(x.data)}{!x.ok && ` (faltam ${fmtNum(x.meta_t - x.pluma_t, 1)} t)`}</span> : <span style={{ color: COR.suave }}>–</span>}
                </td>
                <td style={{ ...tdM, width: 30 }}>
                  <button type="button" title="Tirar esta meta" style={{ all: 'unset', cursor: 'pointer', color: COR.vermelho, fontWeight: 700 }} onClick={() => tirarMeta(i)}>✕</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div style={{ ...caixa, background: '#fff' }}>
        {!dim && <div style={s.aviso}>Preencha a data e a pluma da meta.</div>}
        {dim && !dim.possivel && <div style={{ color: COR.vermelho, fontWeight: 600, fontSize: 13.5 }}>Não dá para cumprir: {dim.motivo}.</div>}
        {dim && dim.possivel && dim.cumpre_hoje && <div style={{ color: COR.verdeForte, fontWeight: 700, fontSize: 14 }}>✓ O planejamento atual cumpre todas as metas.</div>}
        {muda && (
          <>
            <div style={{ fontWeight: 800, marginBottom: 6 }}>Para cumprir todas as metas, o mínimo é:</div>
            {linhaSug('Colhedoras', dim.colhedoras.atual, dim.colhedoras.n, '')}
            {linhaSug('Caminhões', dim.caminhoes.atual, dim.caminhoes.n, '')}
            {(dim.capacidade_t || []).map((a) => <div key={a.id}>{linhaSug(`Capacidade · ${a.nome}`, fmtNum(a.atual, 0), fmtNum(a.necessaria, 0), `${a.unidade}/dia`)}</div>)}
            <div style={{ fontSize: 12, color: COR.suave, margin: '6px 0 10px' }}>
              {dim.com_sugestao.map((x) => `${fmtNum(x.pluma_t, 0)} t até ${dataCurta(x.data)}`).join(' · ')} com a sugestão. Os demais parâmetros ficam como estão; o início do transporte fica automático.
            </div>
            <button type="button" style={{ ...s.botao, padding: '8px 16px', fontSize: 13.5 }} onClick={aplicar}>Aplicar sugestão</button>
          </>
        )}
      </div>
    </div>
  );
}

/** Bloco numerado da simulação. */
export function Bloco({ n, titulo, cor, nota, acoes, children }) {
  return (
    <section style={{ ...s.painel, padding: '18px 22px', marginBottom: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
          <span style={{ flex: 'none', width: 30, height: 30, borderRadius: 999, background: cor, color: '#fff', fontWeight: 800, fontSize: 15, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{n}</span>
          <div>
            <div style={{ fontSize: 17, fontWeight: 800 }}>{titulo}</div>
            {nota && <div style={{ ...s.aviso, marginTop: 2 }}>{nota}</div>}
          </div>
        </div>
        {acoes}
      </div>
      {children}
    </section>
  );
}

/** Data de um pivô: a informada (preta) ou a calculada (cinza, com a origem); ✕ volta à calculada. */
export function CampoData({ informada, calculada, origem, aoMudar }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
      <input type="date" style={{ ...campo, width: 150, color: informada ? COR.texto : COR.suave, fontStyle: informada ? 'normal' : 'italic' }}
        value={informada || calculada || ''} onChange={(e) => aoMudar(e.target.value || null)} />
      {informada
        ? <button type="button" title="Voltar ao valor calculado" onClick={() => aoMudar(null)} style={{ all: 'unset', cursor: 'pointer', color: COR.suave, fontSize: 13, padding: '0 4px' }}>✕</button>
        : <span style={{ width: 17 }} />}
      {origem && <span style={{ fontSize: 11, color: COR.suave, whiteSpace: 'nowrap' }}>{origem}</span>}
    </div>
  );
}

/**
 * Aba "Simulação da colheita" (Contratos): carrega a Gestão do algodão da safra (produção dos talhões marcados,
 * rendimento de pluma e peso do Rolinho) e monta os blocos: 1 pivôs, 2 máquinas, 3 transporte, 4 algodoeiras,
 * 5 resultado.
 */
export default function SimuladorColheita() {
  const [dados, setDados] = useState(null); // GET /contratos/algodao
  const [params, setParams] = useState(null);
  const [config, setConfig] = useState(null);
  const [destinos, setDestinos] = useState([]);
  const [plantios, setPlantios] = useState({});
  const [salvo, setSalvo] = useState(null); // { em, por }
  const [erro, setErro] = useState('');
  const [visao, setVisao] = useState('semanal');
  const [dataPluma, setDataPluma] = useState('');
  // "mostrar só os selecionados" fica lembrado neste navegador (ao trocar de aba e voltar, ou recarregar)
  const [soSelecionados, setSoSelecionados] = useState(() => { try { return window.localStorage.getItem('simulador.soSelecionados') === '1'; } catch { return false; } });
  useEffect(() => { try { window.localStorage.setItem('simulador.soSelecionados', soSelecionados ? '1' : '0'); } catch { /* sem localStorage */ } }, [soSelecionados]);
  const timer = useRef(null);

  const carregar = (id) => {
    setConfig(null);
    pedir(`/contratos/algodao${id ? `?safra_id=${id}` : ''}`)
      .then((d) => {
        setDados(d); setParams(d.volume.parametros); setErro('');
        const ids = d.volume.talhoes.map((t) => t.talhao_id).join(',');
        return pedir(`/contratos/algodao/simulador?safra_id=${d.safra.id}&talhoes=${ids}`);
      })
      .then((r) => {
        setConfig(completarConfig(r.config));
        setDestinos(r.destinos || []); setPlantios(r.plantios || {});
        setSalvo(r.atualizado_em ? { em: r.atualizado_em, por: r.atualizado_por } : null);
      })
      .catch((e) => setErro(e.message));
  };
  useEffect(() => { carregar(null); }, []);

  const safraId = dados && dados.safra.id;
  // talhões marcados no cálculo da Gestão do algodão, com o plantio da SSCrop
  // todos os pivôs da safra; os desmarcados na Gestão do algodão começam fora da simulação, mas podem ser marcados aqui
  const todos = useMemo(() => (dados ? dados.volume.talhoes
    .map((t) => ({ ...t, plantio_sscrop: plantios[String(t.talhao_id)] ? plantios[String(t.talhao_id)].data : null })) : []), [dados, plantios]);
  // pivôs selecionados para a simulação (desmarcar aqui não muda a Gestão do algodão)
  const naSim = naSimulacao;
  const talhoes = useMemo(() => (config ? todos.filter((t) => naSim(t, config)) : []), [todos, config]);
  const peso = params && Number(params.peso_rolinho) > 0 ? Number(params.peso_rolinho) : PESO_ROLINHO_PADRAO;
  const sim = useMemo(() => (config && params ? simularColheita({ talhoes, rendimentoPluma: params.rendimento_pluma, pesoRolinho: peso, config }) : null),
    [config, talhoes, params, peso]);
  // metas de pluma beneficiada: o que falta (colhedoras, caminhões, algodoeira) para cumprir
  const dim = useMemo(() => (config && params && config.metas.some((m) => m.data && m.pluma_t > 0)
    ? dimensionarMetas({ talhoes, rendimentoPluma: params.rendimento_pluma, pesoRolinho: peso, config }) : null), [config, talhoes, params, peso]);
  // fechamento com os contratos de pluma da Gestão do algodão (HVI antes do embarque, faturamento, recebimento)
  const fech = useMemo(() => (config && dados ? fecharContratos({ sim, contratos: dados.contratos || [], config }) : null), [sim, dados, config]);
  // só a colheita (cronograma e datas dos pivôs mesmo sem transporte e algodoeiras preenchidos)
  const simCol = useMemo(() => (sim && sim.ok ? sim : config ? simularSoColheita({ talhoes, pesoRolinho: peso, config }) : null), [sim, config, talhoes, peso]);

  if (erro && !dados) return <div style={s.erro}>{erro}</div>;
  if (!dados || !config) return <div style={s.aviso}>Carregando a simulação…</div>;

  // grava em segundo plano (um pouco depois da última mudança)
  const mudar = (fn) => {
    setConfig((c) => {
      const n = fn(c);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        pedir('/contratos/algodao/simulador', { method: 'POST', body: JSON.stringify({ safra_id: safraId, config: n }) })
          .then(() => { setSalvo({ em: new Date().toISOString(), por: 'você' }); setErro(''); })
          .catch((e) => setErro(e.message));
      }, 700);
      return n;
    });
  };
  const setColheita = (k, v) => mudar((c) => ({ ...c, colheita: { ...c.colheita, [k]: v } }));
  const setTransporte = (k, v) => mudar((c) => ({ ...c, transporte: { ...c.transporte, [k]: v } }));
  const setMeta = (i, k, v) => mudar((c) => ({ ...c, metas: c.metas.map((m, j) => (j === i ? { ...m, [k]: v } : m)) }));
  const novaMeta = () => mudar((c) => ({ ...c, metas: [...c.metas, { data: null, pluma_t: null }] }));
  const setFech = (k, v) => mudar((c) => ({ ...c, fechamento: { ...(c.fechamento || {}), [k]: v } }));
  // regra de recebimento de um contrato ('lote' | 'total'); igual à da condição de pagamento: volta ao automático
  const setRegra = (id, v, auto) => mudar((c) => {
    const regras = { ...((c.fechamento && c.fechamento.regras) || {}) };
    if (v === auto) delete regras[String(id)]; else regras[String(id)] = v;
    return { ...c, fechamento: { ...(c.fechamento || {}), regras } };
  });
  const metasDeContratos = () => mudar((c) => ({ ...c, metas: metasDosContratos(fech) }));
  const tirarMeta = (i) => mudar((c) => ({ ...c, metas: c.metas.filter((_, j) => j !== i) }));
  const aplicarDim = () => mudar((c) => ({ ...c,
    colheita: { ...c.colheita, colhedoras: dim.colhedoras.n },
    transporte: { ...c.transporte, caminhoes: dim.caminhoes.n, inicio: null },
    algodoeiras: dim.fator_algodoeiras > 1 ? c.algodoeiras.map((a) => ({ ...a, capacidade_t: Math.ceil((Number(a.capacidade_t) || 0) * dim.fator_algodoeiras) })) : c.algodoeiras }));
  const setPivo = (id, k, v) => mudar((c) => {
    const p = { ...(c.pivos[String(id)] || {}), [k]: v };
    if (!p.fora) delete p.fora;
    if (!p.dentro) delete p.dentro;
    const pivos = { ...c.pivos };
    if (p.plantio || p.colheita || p.fora || p.dentro) pivos[String(id)] = p; else delete pivos[String(id)];
    return { ...c, pivos };
  });
  // marca/desmarca pivôs na simulação (um ou todos)
  const selecionar = (ids, marcado) => mudar((c) => {
    const pivos = { ...c.pivos };
    for (const id of ids) {
      const p = { ...(pivos[String(id)] || {}) };
      const t = todos.find((x) => x.talhao_id === id);
      delete p.fora; delete p.dentro;
      // na Gestão: marcado é o normal (guarda só "fora"); fora da Gestão: desmarcado é o normal (guarda só "dentro")
      if (t && t.incluido) { if (!marcado) p.fora = true; } else if (marcado) p.dentro = true;
      if (p.plantio || p.colheita || p.fora || p.dentro) pivos[String(id)] = p; else delete pivos[String(id)];
    }
    return { ...c, pivos };
  });
  const setAlg = (id, k, v) => mudar((c) => ({ ...c, algodoeiras: c.algodoeiras.map((a) => (a.id === id ? { ...a, [k]: v } : a)) }));
  const novaAlg = () => mudar((c) => {
    const usados = new Set(c.algodoeiras.map((a) => a.nome));
    const nome = destinos.find((d) => !usados.has(d)) || `Algodoeira ${c.algodoeiras.length + 1}`;
    const resto = Math.max(100 - c.algodoeiras.reduce((t, a) => t + (Number(a.participacao) || 0), 0), 0);
    const inicio = sim && sim.ok ? sim.resumo.inicio : null;
    return { ...c, algodoeiras: [...c.algodoeiras, { id: novaId(), nome, capacidade_t: 500, eficiencia: 85, inicio, participacao: resto, patio_max: null }] };
  });
  const tirarAlg = (id) => mudar((c) => ({ ...c, algodoeiras: c.algodoeiras.filter((a) => a.id !== id) }));
  const salvarPeso = (v) => {
    const novo = { ...params, peso_rolinho: v };
    setParams(novo);
    pedir('/contratos/algodao/parametros', { method: 'POST', body: JSON.stringify({ safra_id: safraId, ...novo }) }).catch((e) => setErro(e.message));
  };

  const cap = capacidades(config);
  const somaPart = config.algodoeiras.reduce((t, a) => t + (Number(a.participacao) || 0), 0);
  const volume = dados.volume;
  const caroco = talhoes.reduce((t, l) => t + l.producao_caroco, 0) * 15; // kg
  const porTalhao = new Map(simCol && simCol.ok ? simCol.talhoes.map((t) => [t.talhao_id, t]) : []);
  const visiveis = soSelecionados ? talhoes : todos;
  const sugTransp = sugerirInicioTransporte(simCol, cap.rolinhos_viagem);
  const ORIGEM = { informada: '', ciclo: `plantio + ${fmtNum(config.colheita.ciclo, 0)} d`, geral: 'data geral' };

  return (
    <>
      {erro && <div style={s.erro}>{erro}</div>}
      <section style={{ ...s.painel, padding: '16px 22px', marginBottom: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 18, fontWeight: 800 }}>Simulação da colheita · {dados.safra.nome}</div>
            <div style={{ ...s.aviso, marginTop: 2, maxWidth: 900 }}>
              Linha do tempo diária, de segunda a domingo: pivôs → colheita → lavoura → transporte → pátio da algodoeira → beneficiamento. Cada etapa tem o seu estoque; onde ele cresce está o gargalo. Só simulação: a produção estimada e a SSCrop não mudam.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {dados.safras.length > 1 && dados.safras.map((x) => <button key={x.id} type="button" style={estiloAba(x.id === safraId)} onClick={() => carregar(x.id)}>{x.nome}</button>)}
            {salvo && <span style={{ fontSize: 12, color: COR.suave }}>gravado {salvo.por === 'você' ? 'agora' : `em ${fmtData(salvo.em)}${salvo.por ? ` por ${salvo.por}` : ''}`}</span>}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap', marginTop: 12, fontSize: 13.5, alignItems: 'center' }}>
          <span><b>{fmtNum(caroco / 1000, 1)} t</b> de algodão em caroço <span style={{ color: COR.suave }}>({talhoes.length} {talhoes.length === 1 ? 'pivô' : 'pivôs'} · {fmtNum(talhoes.reduce((t, l) => t + l.area, 0), 0)} ha na simulação{talhoes.length < todos.length ? ` de ${todos.length} pivôs da safra` : ''})</span></span>
          <span><b>{ro(talhoes.reduce((t, l) => t + rolinhosDoPivo(l, peso), 0))}</b> Rolinhos</span>
          <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>Peso do Rolinho
            <Num valor={Number(params.peso_rolinho) > 0 ? Number(params.peso_rolinho) : null} placeholder="2200" sufixo="kg" largura={120} aoMudar={(v) => v > 0 && salvarPeso(v)} />
          </span>
          <span>Rendimento de pluma <b>{fmtNum(params.rendimento_pluma, 1)}%</b> <span style={{ color: COR.suave }}>(da Gestão do algodão)</span></span>
        </div>
      </section>

      <Bloco n={1} titulo="Pivôs" cor="#3c8f25"
        nota="Marque os pivôs que entram na simulação (só nesta tela; a Gestão do algodão não muda). Os desmarcados na Gestão do algodão aparecem aqui desmarcados, mas podem entrar. Plantio: o da SSCrop, ou o informado aqui. Colheita prevista: a informada, ou plantio + ciclo, ou a data geral. Cada pivô só é colhido a partir dela; os prontos vão pela data e, no empate, pela ordem da lista."
        acoes={(
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
            <button type="button" onClick={() => setSoSelecionados((v) => !v)} disabled={!soSelecionados && talhoes.length === todos.length}
              style={{ ...s.botaoSec, padding: '6px 14px', fontSize: 13, ...(soSelecionados ? { background: COR.texto, color: '#fff', borderColor: COR.texto } : {}) }}>
              {soSelecionados ? `Mostrar todos (${todos.length})` : `Mostrar só os selecionados (${talhoes.length})`}
            </button>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>Ciclo (plantio → colheita)
              <Num valor={config.colheita.ciclo} sufixo="d" largura={90} aoMudar={(v) => setColheita('ciclo', v)} />
            </label>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }} title="Para os pivôs sem plantio nem colheita informada">Data geral
              <input type="date" style={{ ...campo, width: 150 }} value={config.colheita.inicio || ''} onChange={(e) => setColheita('inicio', e.target.value || null)} />
            </label>
          </div>
        )}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ ...s.tabela, fontSize: 13 }}>
            <thead>
              <tr>
                <th style={{ ...thT, width: 30 }}>
                  <input type="checkbox" title="Marcar ou desmarcar todos na simulação" checked={talhoes.length === todos.length}
                    ref={(el) => { if (el) el.indeterminate = talhoes.length > 0 && talhoes.length < todos.length; }}
                    onChange={(e) => selecionar(todos.map((t) => t.talhao_id), e.target.checked)} />
                </th>
                <th style={thT}>Pivô</th>
                <th style={thT}>Variedade<br />(SSCrop)</th>
                <th style={{ ...thT, textAlign: 'right' }}>Área<br />(ha)</th>
                <th style={{ ...thT, textAlign: 'right' }}>Produtiv.<br />(@/ha)</th>
                <th style={{ ...thT, textAlign: 'right' }}>Rolinhos</th>
                <th style={{ ...thT, textAlign: 'right' }} title="Área × produtividade × 15 kg">Algodão em<br />caroço (t)</th>
                <th style={thT}>Plantio</th>
                <th style={thT}>Colheita prevista</th>
                <th style={thT} title="Resultado da simulação: quando as colhedoras entram e saem do pivô">Colheita simulada</th>
              </tr>
            </thead>
            <tbody>
              {visiveis.map((t) => {
                const p = config.pivos[String(t.talhao_id)] || {};
                const dentro = naSim(t, config);
                const dp = datasPivo(t, config);
                const r = porTalhao.get(t.talhao_id);
                const pl = plantios[String(t.talhao_id)];
                return (
                  <tr key={t.talhao_id} style={{ opacity: dentro ? 1 : 0.45 }}>
                    <td style={tdM}>
                      <input type="checkbox" checked={dentro} title={dentro ? 'Na simulação' : 'Fora da simulação'} onChange={(e) => selecionar([t.talhao_id], e.target.checked)} />
                    </td>
                    <td style={{ ...tdM, fontWeight: 700, whiteSpace: 'nowrap' }}>{t.talhao}{!dentro && <span style={{ display: 'block', fontWeight: 400, fontSize: 11, color: COR.suave }}>fora da simulação</span>}
                      {!t.incluido && <span style={{ display: 'block', fontWeight: 600, fontSize: 11, color: '#9a5800' }} title="Desmarcado na Produtividade estimada da Gestão do algodão (não entra na produção de lá); aqui pode entrar na simulação">desmarcado na Gestão</span>}</td>
                    <td style={{ ...tdM, color: COR.suave, maxWidth: 160 }}>{(pl && pl.variedade) || '–'}</td>
                    <td style={{ ...tdM, ...s.num }}>{fmtNum(t.area, 1)}</td>
                    <td style={{ ...tdM, ...s.num }}>{fmtNum(t.produtividade, 0)}</td>
                    <td style={{ ...tdM, ...s.num }} title={`${fmtNum(t.area, 1)} ha × ${fmtNum(t.produtividade, 0)} @/ha × 15 kg = ${fmtNum(t.producao_caroco * 15, 0)} kg ÷ ${fmtNum(peso, 0)} kg`}>{ro(rolinhosDoPivo(t, peso))}</td>
                    <td style={{ ...tdM, ...s.num }}>{fmtNum((t.producao_caroco * 15) / 1000, 1)}</td>
                    <td style={tdM}><CampoData informada={p.plantio} calculada={t.plantio_sscrop} origem={!p.plantio && t.plantio_sscrop ? 'SSCrop' : ''} aoMudar={(v) => setPivo(t.talhao_id, 'plantio', v)} /></td>
                    <td style={tdM}><CampoData informada={p.colheita} calculada={dp.colheita_origem === 'informada' ? null : dp.colheita} origem={ORIGEM[dp.colheita_origem] || (dp.colheita ? '' : 'sem data')} aoMudar={(v) => setPivo(t.talhao_id, 'colheita', v)} /></td>
                    <td style={{ ...tdM, whiteSpace: 'nowrap' }}>
                      {r && r.inicio ? <>{dataCurta(r.inicio)} → {dataCurta(r.fim)}{r.atraso > 0 && <span style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#b45309' }}>{r.atraso} d depois de pronto (colhedoras ocupadas)</span>}</> : '–'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              {(() => {
                const area = talhoes.reduce((a, t) => a + (Number(t.area) || 0), 0);
                const rol = talhoes.reduce((a, t) => a + rolinhosDoPivo(t, peso), 0);
                const tot = { ...tdM, ...s.num, fontWeight: 800, borderTop: `2px solid ${COR.borda}`, background: '#f4f8f2' };
                return (
                  <tr>
                    <td style={{ ...tot, textAlign: 'left' }} />
                    <td style={{ ...tot, textAlign: 'left' }} colSpan={2}>Total na simulação <span style={{ fontWeight: 400, color: COR.suave }}>({talhoes.length} {talhoes.length === 1 ? 'pivô' : 'pivôs'})</span></td>
                    <td style={tot}>{fmtNum(area, 1)}</td>
                    <td style={{ ...tot, fontWeight: 600 }} title="Média ponderada pela área">{area > 0 ? fmtNum(talhoes.reduce((a, t) => a + t.producao_caroco, 0) / area, 0) : '–'}</td>
                    <td style={tot}>{ro(rol)}</td>
                    <td style={tot}>{fmtNum(caroco / 1000, 1)}</td>
                    <td style={tot} colSpan={3} />
                  </tr>
                );
              })()}
            </tfoot>
          </table>
        </div>
      </Bloco>

      <Bloco n={2} titulo="Metas de pluma beneficiada" cor="#9a5800"
        nota="Quanto de pluma precisa estar beneficiado até cada data (acumulado). O simulador mostra se o planejamento cumpre e, se não, o mínimo de colhedoras, caminhões e capacidade das algodoeiras para cumprir todas."
        acoes={<button type="button" style={{ ...s.botaoSec, padding: '6px 14px', fontSize: 13 }} onClick={novaMeta}>+ Meta</button>}>
        <Metas metas={config.metas} dim={dim} setMeta={setMeta} tirarMeta={tirarMeta} aplicar={aplicarDim} />
      </Bloco>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 14 }}>
        <Bloco n={3} titulo="Máquinas de colheita" cor="#3c8f25">
          <Linha rotulo="Colhedoras"><Num valor={config.colheita.colhedoras} aoMudar={(v) => setColheita('colhedoras', v)} /></Linha>
          <Linha rotulo="Área por colhedora por dia"><Num valor={config.colheita.ha_dia} casas={1} sufixo="ha" aoMudar={(v) => setColheita('ha_dia', v)} /></Linha>
          <Linha rotulo="Eficiência operacional"><Num valor={config.colheita.eficiencia} casas={1} sufixo="%" aoMudar={(v) => setColheita('eficiencia', v)} /></Linha>
          <RitmoColheita haDia={cap.colheita_ha} talhoes={talhoes} peso={peso} rendimento={params.rendimento_pluma} sim={simCol} />
        </Bloco>
        <Bloco n={4} titulo="Transporte" cor="#b45309">
          <Linha rotulo="Caminhões"><Num valor={config.transporte.caminhoes} aoMudar={(v) => setTransporte('caminhoes', v)} /></Linha>
          <Linha rotulo="Viagens por caminhão por semana"><Num valor={config.transporte.viagens_semana ?? config.transporte.viagens_dia} casas={1} aoMudar={(v) => setTransporte('viagens_semana', v)} /></Linha>
          <Linha rotulo="Rolinhos por viagem"><Num valor={config.transporte.rolinhos_viagem} aoMudar={(v) => setTransporte('rolinhos_viagem', v)} /></Linha>
          <Linha rotulo="Eficiência operacional"><Num valor={config.transporte.eficiencia} casas={1} sufixo="%" aoMudar={(v) => setTransporte('eficiencia', v)} /></Linha>
          <Linha rotulo="Início do transporte" nota={config.transporte.inicio ? 'informado' : 'vazio: automático, na 1ª carga cheia'}>
            <input type="date" style={campo} value={config.transporte.inicio || ''} onChange={(e) => setTransporte('inicio', e.target.value || null)} />
          </Linha>
          {sugTransp && sugTransp !== config.transporte.inicio && (
            <div style={{ fontSize: 12.5, color: '#9a5800', marginBottom: 6 }}>
              Sugestão: <b>{fmtData(sugTransp)}</b>, primeiro dia com {fmtNum(cap.rolinhos_viagem, 0)} Rolinhos colhidos (1 caminhão cheio).{' '}
              <button type="button" onClick={() => setTransporte('inicio', sugTransp)} style={{ all: 'unset', cursor: 'pointer', fontWeight: 800, textDecoration: 'underline' }}>usar →</button>
            </div>
          )}
          <div style={{ fontSize: 13.5, fontWeight: 800, marginTop: 8 }}>
            = {fmtNum(cap.viagens_semana, 0)} viagens/semana · {ro(cap.transporte_semana)} Rolinhos/semana
            <span style={{ display: 'block', fontWeight: 600, fontSize: 12.5, color: COR.suave }}>
              ≈ {fmtNum(cap.transporte_rolinhos, 1)} Rolinhos/dia ({fmtNum((cap.transporte_rolinhos * peso) / 1000, 1)} t/dia) · o caminhão só sai com {fmtNum(cap.rolinhos_viagem, 0)} Rolinhos
            </span>
          </div>
        </Bloco>
      </div>

      <Bloco n={5} titulo="Algodoeiras" cor="#1f6fb2"
        nota="Capacidade de algodão em caroço por dia, em t ou em Rolinhos. A algodoeira recebe a partir do início do recebimento e só começa a beneficiar quando o pátio junta o mínimo de Rolinhos (a data é calculada). A carga leva o trânsito (dias) até lá e só sai se ela estiver recebendo na chegada; a participação reparte as cargas."
        acoes={(
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            {config.algodoeiras.length > 0 && (
              <span style={{ fontSize: 12.5, fontWeight: 700, color: Math.abs(somaPart - 100) < 0.01 ? COR.verdeForte : '#b45309' }}>participação: {fmtNum(somaPart, 0)}%</span>
            )}
            <button type="button" style={{ ...s.botaoSec, padding: '6px 14px', fontSize: 13 }} onClick={novaAlg}>+ Algodoeira</button>
          </div>
        )}>
        {config.algodoeiras.length === 0 ? (
          <div style={s.aviso}>Nenhuma algodoeira. Clique em “+ Algodoeira”{destinos.length ? ` (sugestões pelos destinos das cargas na SSCrop: ${destinos.join(', ')})` : ''}.</div>
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            <datalist id="sim-destinos">{destinos.map((d) => <option key={d} value={d} />)}</datalist>
            {config.algodoeiras.map((a, i) => {
              const cor = CORES_ALG[i % CORES_ALG.length];
              const ef = a.eficiencia == null || a.eficiencia === '' ? 1 : Number(a.eficiencia) / 100;
              const kgEf = (Number(a.capacidade_t) || 0) * (a.capacidade_unidade === 'rolinhos' ? peso : 1000) * ef;
              // sugestão do início do recebimento: a saída da 1ª carga + o trânsito até esta algodoeira
              const saida = config.transporte.inicio || sugTransp;
              const sug = saida ? somarDiasStr(saida, a.transito == null || a.transito === '' ? 1 : Number(a.transito)) : null;
              const res = sim && sim.ok ? sim.algodoeiras.find((y) => y.id === a.id) : null;
              // rótulo com altura de duas linhas: os campos ficam na mesma altura mesmo quando um rótulo quebra
              const rot = { fontSize: 11.5, fontWeight: 700, color: COR.suave, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 4, minHeight: 30, display: 'flex', alignItems: 'flex-end', lineHeight: 1.3 };
              const campoAlg = (rotulo, dica, conteudo, abaixo) => (
                <div title={dica}>
                  <div style={rot}>{rotulo}</div>
                  {conteudo}
                  {abaixo}
                </div>
              );
              return (
                <div key={a.id} style={{ border: `1px solid ${COR.borda}`, borderLeft: `4px solid ${cor}`, borderRadius: 10, padding: '12px 14px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                    <input style={{ ...campo, maxWidth: 320, fontWeight: 700 }} list="sim-destinos" value={a.nome} placeholder="Nome da algodoeira" onChange={(e) => setAlg(a.id, 'nome', e.target.value)} />
                    <span style={{ fontSize: 12.5, color: COR.suave }}>efetiva: <b style={{ color: COR.texto }}>{fmtNum(kgEf / 1000, 1)} t/dia</b> · {fmtNum(kgEf / peso, 1)} Rolinhos/dia</span>
                    <span style={{ flex: 1 }} />
                    <button type="button" title="Tirar esta algodoeira do planejamento" style={{ all: 'unset', cursor: 'pointer', color: COR.vermelho, fontWeight: 700, padding: '0 4px' }}
                      onClick={() => { if (window.confirm(`Tirar ${a.nome || 'esta algodoeira'} do planejamento?`)) tirarAlg(a.id); }}>✕</button>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(165px, 1fr))', gap: '12px 14px', alignItems: 'start' }}>
                    {campoAlg('Capacidade (algodão em caroço/dia)', 'Capacidade diária de beneficiamento de algodão em caroço, em toneladas ou em Rolinhos', (
                      <div style={{ display: 'flex', gap: 6 }}>
                        <Num valor={a.capacidade_t} casas={1} aoMudar={(v) => setAlg(a.id, 'capacidade_t', v)} />
                        <select style={{ ...campo, width: 'auto', padding: '0 6px' }} value={a.capacidade_unidade === 'rolinhos' ? 'rolinhos' : 't'}
                          onChange={(e) => setAlg(a.id, 'capacidade_unidade', e.target.value)}>
                          <option value="t">t</option>
                          <option value="rolinhos">Rolinhos</option>
                        </select>
                      </div>
                    ))}
                    {campoAlg('Eficiência', 'Capacidade × eficiência = efetiva', <Num valor={a.eficiencia} casas={1} sufixo="%" aoMudar={(v) => setAlg(a.id, 'eficiencia', v)} />)}
                    {campoAlg('Trânsito (dias)', 'Dias de viagem da lavoura até a algodoeira (vazio = 1)', <Num valor={a.transito ?? null} placeholder="1" sufixo="dias" aoMudar={(v) => setAlg(a.id, 'transito', v)} />)}
                    {campoAlg('Início do recebimento', 'A partir desta data a algodoeira recebe carga',
                      <input type="date" style={campo} value={a.inicio || ''} onChange={(e) => setAlg(a.id, 'inicio', e.target.value || null)} />,
                      sug && a.inicio !== sug ? (
                        <button type="button" onClick={() => setAlg(a.id, 'inicio', sug)} title={`1ª carga sai em ${fmtData(saida)} e chega depois do trânsito`}
                          style={{ all: 'unset', cursor: 'pointer', display: 'block', marginTop: 4, fontSize: 11, fontWeight: 700, color: '#9a5800' }}>
                          sugestão: {dataCurta(sug)} (chega a 1ª carga) →
                        </button>
                      ) : null)}
                    {campoAlg('Mínimo p/ beneficiar', 'Rolinhos no pátio para começar a beneficiar; vazio = começa com o que chegar',
                      <Num valor={a.min_inicio ?? null} placeholder="sem mínimo" sufixo="Rolinhos" aoMudar={(v) => setAlg(a.id, 'min_inicio', v)} />,
                      res && res.primeiro_beneficiamento ? (
                        <span style={{ display: 'block', marginTop: 4, fontSize: 11, fontWeight: 700, color: COR.verdeForte }}
                          title={res.inicio_benef_motivo === 'fim' ? 'O volume desta algodoeira não chega ao mínimo: começa quando chega a última carga' : ''}>
                          beneficia a partir de {dataCurta(res.primeiro_beneficiamento)}{res.inicio_benef_motivo === 'fim' ? ' (todo o volume)' : ''}
                        </span>
                      ) : null)}
                    {campoAlg('Participação', 'Parte dos Rolinhos que vai para esta algodoeira', <Num valor={a.participacao} casas={1} sufixo="%" aoMudar={(v) => setAlg(a.id, 'participacao', v)} />)}
                    {campoAlg('Pátio máx.', 'Quantos Rolinhos cabem no pátio; vazio = sem limite. Pátio cheio segura o Rolinho na lavoura',
                      <Num valor={a.patio_max} placeholder="sem limite" sufixo="Rolinhos" aoMudar={(v) => setAlg(a.id, 'patio_max', v)} />)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Bloco>

      <Bloco n={6} titulo="Resultado" cor={COR.texto}>
        {sim && sim.ok && <Fluxo sim={sim} />}
        {simCol && simCol.ok && <Cronograma sim={sim && sim.ok ? sim : simCol} completo={Boolean(sim && sim.ok)} />}
        {!sim || !sim.ok ? (
          <div style={{ ...s.aviso, padding: '12px 16px', borderRadius: 10, background: COR.amareloFundo, color: COR.amareloTexto, fontWeight: 600 }}>
            {sim ? sim.motivo : 'Preencha os parâmetros.'}
          </div>
        ) : (
          <Resultados sim={sim} dataPluma={dataPluma} setDataPluma={setDataPluma} visao={visao} setVisao={setVisao}
            config={config} peso={peso} kgHa={(() => { const a = talhoes.reduce((t, l) => t + (Number(l.area) || 0), 0); return a > 0 ? caroco / a : 0; })()} />
        )}
      </Bloco>

      <Bloco n={7} titulo="Fechamento com os contratos" cor="#0f766e"
        nota="Cada contrato de pluma (da Gestão do algodão) sai em lotes, um caminhão por lote. Cada lote precisa estar beneficiado e com os HVI entregues antes do embarque (take-up e aprovação). Os contratos são atendidos em ordem de embarque, pela pluma acumulada da simulação, até o limite de caminhões por dia; cada caminhão é faturado no carregamento e o recebimento vem depois (por caminhão ou após 100%, pela condição de pagamento)."
        acoes={fech && fech.linhas.some((l) => l.hvi_ate) && (
          <button type="button" style={{ ...s.botaoSec, padding: '6px 14px', fontSize: 13 }} onClick={metasDeContratos}
            title="Troca as metas do bloco 2 pela pluma acumulada de cada contrato até o prazo dos HVI (o bloco 2 mostra o mínimo de máquinas, caminhões e algodoeira para cumprir)">Usar como metas (bloco 2)</button>
        )}>
        <Fechamento fech={fech} config={config} setFech={setFech} setRegra={setRegra} />
      </Bloco>
    </>
  );
}

const mesTxt = (m) => (m ? `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}` : '–');
const moedas = (o) => Object.entries(o || {}).filter(([, v]) => v > 0.005).map(([m, v]) => fmtMoeda(v, m, { compacto: true })).join(' + ') || '–';

/**
 * Fechamento: prazos (HVI antes do embarque, faturamento, recebimento), resumo, uma linha por contrato (ou parte) com
 * a data em que a pluma fica pronta, o prazo dos HVI, a folga, o embarque, o faturamento e o recebimento, e os
 * recebimentos por mês (pela simulação × o casamento da Gestão do algodão).
 */
function Fechamento({ fech, config, setFech, setRegra }) {
  if (!fech) return null;
  const f = config.fechamento || {};
  const r = fech.resumo;
  if (!fech.linhas.length) return <div style={s.aviso}>Nenhum contrato de pluma ativo na safra.</div>;
  const corFolga = (l) => (l.ok ? COR.verdeForte : COR.vermelho);
  return (
    <>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 14 }}>
        {[['fardos_lote', 'Fardos por lote', 'fardos'], ['kg_fardo', 'Peso do fardo', 'kg'], ['lotes_caminhao', 'Lotes por caminhão', 'lotes'],
          ['caminhoes_dia', 'Caminhões de pluma por dia', 'cam.'], ['hvi_dias', 'HVI antes do embarque', 'dias'],
          ['fatura_dias', 'Faturamento após o carregamento', 'dias'], ['receb_dias', 'Recebimento após o faturamento', 'dias']].map(([k, rot, suf]) => (
          <label key={k} style={{ display: 'grid', gap: 4, fontSize: 12.5, fontWeight: 700, color: COR.suave }}>
            {rot}
            <div style={{ width: 130 }}><Num valor={f[k]} placeholder={String(FECHAMENTO_PADRAO[k])} sufixo={suf} aoMudar={(v) => setFech(k, v)} /></div>
          </label>
        ))}
        <label style={{ display: 'grid', gap: 4, fontSize: 12.5, fontWeight: 700, color: COR.suave }}>
          Embarque a partir de
          <select style={{ ...campo, width: 'auto' }} value={f.embarque === 'prazo' ? 'prazo' : 'casamento'} onChange={(e) => setFech('embarque', e.target.value === 'prazo' ? 'prazo' : null)}
            title="Mês do casamento: começa no 1º dia do mês planejado na Gestão do algodão (nunca antes do início do prazo do contrato). Prazo do contrato: começa no início do prazo de entrega.">
            <option value="casamento">mês do casamento</option>
            <option value="prazo">prazo do contrato</option>
          </select>
        </label>
        <div style={{ fontSize: 12.5, color: COR.suave, paddingBottom: 10 }}>
          lote = {fmtNum(fech.parametros.lote_kg / 1000, 1)} t · caminhão = {fmtNum((fech.parametros.lote_kg * Math.max(1, fech.parametros.lotes_caminhao)) / 1000, 1)} t
          {fech.parametros.caminhoes_dia > 0 ? ` · até ${fmtNum((fech.parametros.lote_kg * Math.max(1, fech.parametros.lotes_caminhao) * fech.parametros.caminhoes_dia) / 1000, 0)} t/dia` : ' · sem limite por dia'}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, marginBottom: 14 }}>
        <Resultado rotulo="Pluma vendida" valor={`${fmtNum(r.vendido_t, 1)} t`} nota={`${r.contratos} contrato(s)/parte(s) · ${fmtNum(r.lotes, 0)} lotes · ${fmtNum(r.caminhoes, 0)} caminhões`} />
        <Resultado rotulo="Pluma da simulação" valor={`${fmtNum(r.pluma_t, 1)} t`} cor={r.sobra_t < -0.05 ? COR.vermelho : COR.verdeForte}
          nota={r.sobra_t < -0.05 ? `faltam ${fmtNum(-r.sobra_t, 1)} t (pivôs selecionados)` : `sobram ${fmtNum(r.sobra_t, 1)} t para vender`} />
        <Resultado rotulo="HVI no prazo" valor={`${r.no_prazo} de ${r.contratos}`} cor={r.no_prazo === r.contratos ? COR.verdeForte : COR.vermelho}
          nota={[r.atrasados && `${r.atrasados} atrasado(s)`, r.sem_pluma && `${r.sem_pluma} sem pluma na simulação`].filter(Boolean).join(' · ') || 'todos em dia'} />
        <Resultado rotulo="Recebimento fora do mês do casamento" valor={String(r.mes_diferente)} cor={r.mes_diferente ? COR.amareloTexto : COR.verdeForte}
          nota={r.fora_do_prazo ? `${r.fora_do_prazo} embarque(s) depois do fim do prazo do contrato` : 'meses da Gestão do algodão'} />
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table style={{ ...s.tabela, fontSize: 13 }}>
          <thead>
            <tr>
              <th style={thT}>Contrato</th>
              <th style={{ ...thT, textAlign: 'right' }}>Pluma (t)</th>
              <th style={{ ...thT, textAlign: 'right' }}>Lotes · caminhões</th>
              <th style={thT}>Embarque (prazo)</th>
              <th style={thT}>HVI até</th>
              <th style={thT}>Pluma pronta (1º lote – último)</th>
              <th style={thT}>Folga (1º lote)</th>
              <th style={thT}>Carregamento (1º – último caminhão)</th>
              <th style={thT}>Recebimento</th>
              <th style={{ ...thT, textAlign: 'right' }}>Valor</th>
            </tr>
          </thead>
          <tbody>
            {fech.linhas.map((l) => (
              <tr key={`${l.contrato_id}-${l.parte}`}>
                <td style={td}>
                  <div style={{ fontWeight: 700 }}>{l.documento}{l.partes > 1 && <span style={{ color: COR.suave, fontWeight: 600 }}> · parte {l.parte + 1}/{l.partes}</span>}</div>
                  <div style={{ fontSize: 12, color: COR.suave }}>{l.cliente}</div>
                  {l.pagamento && <div style={{ fontSize: 11.5, color: COR.suave }} title="Condição de pagamento (Gestão do algodão)">{l.pagamento}</div>}
                </td>
                <td style={{ ...td, textAlign: 'right' }}>{fmtNum(l.kg / 1000, 1)}</td>
                <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>{l.lotes} · {l.caminhoes}</td>
                <td style={td}>
                  {dataCurta(l.embarque_inicio)} a {dataCurta(l.embarque_fim)}
                  {l.sem_prazo && <div style={{ fontSize: 11.5, color: COR.amareloTexto }}>sem prazo: mês do casamento</div>}
                </td>
                <td style={{ ...td, fontWeight: 700 }}>{dataCurta(l.hvi_ate)}</td>
                <td style={{ ...td, whiteSpace: 'nowrap' }}>
                  {l.pronto_primeiro ? dataCurta(l.pronto_primeiro) : <span style={{ color: COR.vermelho, fontWeight: 600 }}>não chega</span>}
                  {l.pronto_primeiro && <> – {l.pronto ? dataCurta(l.pronto) : <span style={{ color: COR.vermelho, fontWeight: 600 }}>não completa</span>}</>}
                </td>
                <td style={{ ...td, fontWeight: 800, color: corFolga(l), whiteSpace: 'nowrap' }}>
                  {l.folga == null ? '–' : l.ok ? `✓ ${l.folga} d` : `✗ ${-l.folga} d atraso`}
                </td>
                <td style={{ ...td, whiteSpace: 'nowrap' }}>
                  {l.embarque ? <>{dataCurta(l.embarque)} – {l.embarque_ultimo ? dataCurta(l.embarque_ultimo) : <span style={{ color: COR.vermelho }}>{l.lotes_embarcados} de {l.lotes} lotes</span>}</> : '–'}
                  {l.embarque && l.embarque !== l.embarque_inicio && !l.fora_do_prazo && <div style={{ fontSize: 11.5, color: COR.vermelho }}>começa depois, pelos HVI</div>}
                  {l.fora_do_prazo && <div style={{ fontSize: 11.5, color: COR.vermelho }}>passa do prazo do contrato</div>}
                </td>
                <td style={td}>
                  <select style={{ ...campo, height: 30, padding: '0 6px', fontSize: 12, width: 'auto' }} value={l.regra}
                    title={l.regra_informada ? 'Escolhido aqui' : 'Pela condição de pagamento do contrato'}
                    onChange={(e) => setRegra(l.contrato_id, e.target.value, /100\s*%|total|integral/i.test(String(l.pagamento || '')) ? 'total' : 'lote')}>
                    <option value="lote">por caminhão</option>
                    <option value="total">após 100%</option>
                  </select>
                  <div style={{ fontWeight: 700, marginTop: 4, whiteSpace: 'nowrap' }}>
                    {l.recebimentos.length === 0 ? '–' : l.recebimentos.length === 1 ? dataCurta(l.recebimento)
                      : <>{dataCurta(l.recebimento)} – {l.recebimento_ultimo ? dataCurta(l.recebimento_ultimo) : '…'}</>}
                  </div>
                  {l.mes_diferente && <div style={{ fontSize: 11.5, color: COR.amareloTexto }}>casamento: {mesTxt(l.mes_casamento)}</div>}
                </td>
                <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {moedas(l.valores)}
                  {l.fixado_brl && <div style={{ fontSize: 11.5, color: '#2853a8', fontWeight: 700 }}>R$ fixado {fmtNum(l.fixado_brl.fracao * 100, 0)}% a {fmtNum(l.fixado_brl.cambio, 2)}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {fech.sem_unidade.length > 0 && <div style={{ ...s.aviso, marginTop: 8 }}>Sem unidade conhecida (fora do fechamento): {fech.sem_unidade.join(', ')}.</div>}

      <div style={{ ...rotCaixa, marginTop: 18 }}>Recebimentos por mês</div>
      <table style={{ ...s.tabela, fontSize: 13, maxWidth: 720 }}>
        <thead><tr><th style={thT}>Mês</th><th style={{ ...thT, textAlign: 'right' }}>Pela simulação</th><th style={{ ...thT, textAlign: 'right' }}>No casamento (Gestão do algodão)</th></tr></thead>
        <tbody>
          {fech.meses.map((m) => {
            const dif = moedas(m.simulado) !== moedas(m.casamento);
            return (
              <tr key={m.mes}>
                <td style={{ ...td, fontWeight: 700 }}>{mesTxt(m.mes)}</td>
                <td style={{ ...td, textAlign: 'right', fontWeight: 700, color: dif ? COR.amareloTexto : COR.texto }}>{moedas(m.simulado)}</td>
                <td style={{ ...td, textAlign: 'right', color: COR.suave }}>{moedas(m.casamento)}</td>
              </tr>
            );
          })}
          {fech.linhas.some((l) => l.recebido_kg < l.kg - 1) && (
            <tr><td style={{ ...td, fontWeight: 700, color: COR.vermelho }}>sem data</td>
              <td style={{ ...td, textAlign: 'right', color: COR.vermelho, fontWeight: 700 }}>{moedas(fech.linhas.filter((l) => l.recebido_kg < l.kg - 1).reduce((o, l) => {
                const resta = 1 - l.recebido_kg / l.kg; const n = { ...o };
                for (const [m, v] of Object.entries(l.valores)) n[m] = (n[m] || 0) + v * resta;
                return n;
              }, {}))}</td>
              <td style={td} /></tr>
          )}
        </tbody>
      </table>
    </>
  );
}

/**
 * Fluxo da operação em etapas, com as datas: colheita → 1ª carga cheia → transporte → algodoeira(s) → pluma.
 * O intervalo entre as etapas sai da simulação (carga cheia, viagens da semana, início de cada algodoeira).
 */
function Fluxo({ sim }) {
  const r = sim.resumo;
  const d = (a, b) => (a && b ? diasEntre(a, b) + 1 : null);
  const espera = r.sugestao_inicio_transporte && r.inicio ? diasEntre(r.inicio, r.sugestao_inicio_transporte) : null;
  // a 1ª carga ficou pronta e esperou: início do transporte informado depois, ou nenhuma algodoeira recebendo ainda
  const atrasoT = r.primeiro_transporte && r.sugestao_inicio_transporte ? diasEntre(r.sugestao_inicio_transporte, r.primeiro_transporte) : 0;
  const motivoT = r.inicio_transporte_informado && r.inicio_transporte_informado >= r.primeiro_transporte
    ? `começa ${atrasoT} d depois da 1ª carga (início informado)` : `começa ${atrasoT} d depois da 1ª carga: nenhuma algodoeira recebendo antes`;
  const etapas = [
    { cor: '#3c8f25', titulo: 'Colheita', datas: `${dataCurta(r.inicio)} → ${dataCurta(r.fim_colheita)}`, linhas: [`${d(r.inicio, r.fim_colheita)} dias`, `${fmtNum(r.rolinhos, 0)} Rolinhos · ${fmtNum(r.caroco_t, 0)} t de algodão em caroço`] },
    { cor: '#9a5800', titulo: '1ª carga cheia', datas: dataCurta(r.sugestao_inicio_transporte),
      linhas: [`${fmtNum(r.rolinhos_viagem, 0)} Rolinhos colhidos = 1 caminhão`,
        espera ? `${diasEntre(r.inicio, r.sugestao_inicio_transporte)} d depois do início da colheita` : 'no 1º dia da colheita'] },
    { cor: '#b45309', titulo: 'Transporte', datas: `${dataCurta(r.primeiro_transporte)} → ${dataCurta(r.fim_transporte)}`, alerta: atrasoT > 0 ? motivoT : null,
      linhas: [`${d(r.primeiro_transporte, r.fim_transporte)} dias · ${fmtNum(r.viagens, 0)} viagens`, `última carga chega em ${dataCurta(r.fim_entrega)}`, `pico de ${fmtNum(r.pico_lavoura, 0)} Rolinhos na lavoura${r.pico_lavoura_data ? ` (${dataCurta(r.pico_lavoura_data)})` : ''}`] },
    ...sim.algodoeiras.map((a, i) => ({ cor: CORES_ALG[i % CORES_ALG.length], titulo: a.nome, datas: `${dataCurta(a.primeiro_recebimento)} → ${dataCurta(a.fim)}`,
      linhas: [`recebe de ${dataCurta(a.primeiro_recebimento)} · beneficia de ${dataCurta(a.primeiro_beneficiamento)}`,
        a.min_inicio > 0 ? `mínimo de ${fmtNum(a.min_inicio, 0)} Rolinhos para começar` : 'sem mínimo para começar',
        `${fmtNum(a.rolinhos, 0)} Rolinhos · ${fmtNum(a.capacidade_efetiva_t, 0)} t/dia · trânsito ${a.transito} d`, a.dias_fila ? `fila no pátio em ${a.dias_fila} d (pico ${fmtNum(a.pico_patio, 0)})` : 'sem fila no pátio'] })),
    { cor: COR.verdeForte, titulo: 'Pluma', datas: `até ${dataCurta(r.fim_beneficiamento)}`, linhas: [`${fmtNum(r.pluma_t, 1)} t · ${fmtNum((r.pluma_t * 1000) / 15, 0)} @`, `${r.dias} dias do início ao fim`] },
  ];
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'stretch', overflowX: 'auto', paddingBottom: 4, marginBottom: 14 }}>
      {etapas.map((e, i) => (
        <React.Fragment key={`${e.titulo}-${i}`}>
          {i > 0 && <div style={{ alignSelf: 'center', color: COR.suave, fontSize: 18, fontWeight: 800 }}>→</div>}
          <div style={{ flex: '1 0 150px', border: `1px solid ${COR.borda}`, borderTop: `4px solid ${e.cor}`, borderRadius: 10, padding: '10px 12px', background: '#fff' }}>
            <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: e.cor }}>{i + 1} · {e.titulo}</div>
            <div style={{ fontSize: 17, fontWeight: 800, margin: '4px 0 2px', fontVariantNumeric: 'tabular-nums' }}>{e.datas}</div>
            {e.linhas.map((l) => <div key={l} style={{ fontSize: 12, color: COR.suave }}>{l}</div>)}
            {e.alerta && <div style={{ fontSize: 12, fontWeight: 700, color: COR.vermelho, marginTop: 3 }}>{e.alerta}</div>}
          </div>
        </React.Fragment>
      ))}
    </div>
  );
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const diasEntre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

/**
 * Cronograma (Gantt) com as datas da simulação: cada pivô (espera desde a colheita prevista + colheita), a colheita,
 * o transporte e cada algodoeira (recebimento → fim do beneficiamento), sobre os meses. Sem transporte e algodoeiras
 * preenchidos (completo = false), só a colheita.
 */
function Cronograma({ sim, completo }) {
  const r = sim.resumo;
  const pivos = sim.talhoes.filter((t) => t.inicio).slice().sort((a, b) => a.inicio.localeCompare(b.inicio) || String(a.talhao).localeCompare(String(b.talhao)));
  const datas = [r.inicio, r.fim_colheita, ...pivos.map((t) => t.apto)];
  if (completo) datas.push(r.fim_transporte, r.fim_beneficiamento, ...sim.algodoeiras.flatMap((a) => [a.primeiro_recebimento, a.fim, a.inicio]));
  const validas = datas.filter(Boolean).sort();
  // do 1º dia do primeiro mês ao último dia do último mês
  const ini = `${validas[0].slice(0, 7)}-01`;
  const ult = validas[validas.length - 1];
  const [ua, um] = ult.slice(0, 7).split('-').map(Number);
  const fim = new Date(Date.UTC(ua, um, 1)).toISOString().slice(0, 10); // 1º dia do mês seguinte
  const total = diasEntre(ini, fim);
  const pos = (d) => `${(diasEntre(ini, d) / total) * 100}%`;
  const larg = (a, b) => `${(Math.max(diasEntre(a, b) + 1, 1) / total) * 100}%`; // b inclusive
  const meses = [];
  for (let m = ini; m < fim;) {
    const [a, mm] = m.split('-').map(Number);
    const prox = new Date(Date.UTC(a, mm, 1)).toISOString().slice(0, 10);
    meses.push({ m, nome: `${MESES[mm - 1]}/${String(a).slice(2)}`, prox });
    m = prox;
  }
  const ROT = 210;
  const linhaBase = { display: 'flex', alignItems: 'center', minHeight: 30, borderBottom: `1px solid ${COR.linha}` };
  const trilho = { position: 'relative', flex: 1, height: 30 };
  const barra = (de, ate, cor, texto, dica, extra = {}) => (
    <div title={dica} style={{ position: 'absolute', top: 6, height: 18, zIndex: 1, left: pos(de), width: larg(de, ate), background: cor, borderRadius: 5, color: '#fff',
      fontSize: 11, fontWeight: 700, lineHeight: '18px', paddingLeft: 5, whiteSpace: 'nowrap', overflow: 'visible', boxSizing: 'border-box',
      // com texto, a barra cresce até caber o texto inteiro (em tela estreita fica um pouco mais longa que o período)
      ...(texto ? { minWidth: 'max-content', paddingRight: 6 } : {}), ...extra }}>{texto}</div>
  );
  const grade = (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      {meses.slice(1).map((x) => <div key={x.m} style={{ position: 'absolute', top: 0, bottom: 0, left: pos(x.m), borderLeft: `1px dashed ${COR.borda}` }} />)}
    </div>
  );
  // forte: etapa (fundo e borda à esquerda na cor dela); sub: pivô dentro da colheita (recuado, menor)
  const Linha = ({ rotulo, nota, children, forte, sub, cor, fundo, separa }) => (
    <div style={{ ...linhaBase, minHeight: sub ? 26 : 34, background: fundo || (forte ? '#fafbfa' : undefined),
      borderTop: separa ? `2px solid ${COR.borda}` : undefined, borderLeft: forte ? `4px solid ${cor || COR.borda}` : '4px solid transparent' }}>
      <div style={{ width: ROT, flex: 'none', boxSizing: 'border-box', padding: sub ? '0 10px 0 22px' : '0 10px 0 8px', fontSize: sub ? 12 : 13.5, fontWeight: forte ? 800 : 600, lineHeight: 1.2,
        color: sub ? COR.suave : COR.texto }}>
        <span style={{ position: 'relative', display: 'block' }}>
          {sub && <span style={{ position: 'absolute', left: -12, top: 0, color: COR.borda }}>└</span>}
          {rotulo}{nota && <span style={{ display: 'block', fontWeight: 400, fontSize: 11, color: COR.suave }}>{nota}</span>}
        </span>
      </div>
      <div style={{ ...trilho, height: sub ? 26 : 34 }}>{grade}{children}</div>
    </div>
  );
  const per = (a, b) => `${dataCurta(a)} → ${dataCurta(b)} · ${diasEntre(a, b) + 1} d`;
  return (
    <div style={{ ...caixa, background: '#fff', marginBottom: 16, overflowX: 'auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
        <span style={{ fontWeight: 800 }}>Cronograma</span>
        <span style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 11.5, color: COR.suave, alignItems: 'center' }}>
          <span style={{ display: 'flex', gap: 5, alignItems: 'center' }}><span style={{ width: 14, height: 10, borderRadius: 3, background: '#3c8f25' }} />colheita</span>
          <span style={{ display: 'flex', gap: 5, alignItems: 'center' }}><span style={{ width: 14, height: 10, borderRadius: 3, background: 'repeating-linear-gradient(45deg,#f5c77e,#f5c77e 3px,#fff1dc 3px,#fff1dc 6px)' }} />pronto, esperando colhedora</span>
          <span style={{ display: 'flex', gap: 5, alignItems: 'center' }}><span style={{ color: '#b45309', fontSize: 13 }}>▼</span>colheita prevista</span>
          {completo && <span style={{ display: 'flex', gap: 5, alignItems: 'center' }}><span style={{ width: 14, height: 10, borderRadius: 3, background: '#b45309' }} />transporte</span>}
          {completo && <span style={{ display: 'flex', gap: 5, alignItems: 'center' }}><span style={{ width: 14, height: 10, borderRadius: 3, background: '#1f6fb2', opacity: 0.3 }} />algodoeira recebendo (juntando o mínimo) · <span style={{ width: 14, height: 10, borderRadius: 3, background: '#1f6fb2' }} />beneficiando</span>}
        </span>
      </div>
      <div style={{ minWidth: 820 }}>
        {/* meses */}
        <div style={{ display: 'flex', borderBottom: `2px solid ${COR.borda}`, borderLeft: '4px solid transparent' }}>
          <div style={{ width: ROT, flex: 'none' }} />
          <div style={{ ...trilho, height: 24 }}>
            {meses.map((x) => (
              <div key={x.m} style={{ position: 'absolute', left: pos(x.m), width: larg(x.m, somarDiasStr(x.prox, -1)), textAlign: 'center', fontSize: 11, fontWeight: 800,
                letterSpacing: '0.05em', textTransform: 'uppercase', color: COR.suave, lineHeight: '24px' }}>{x.nome}</div>
            ))}
          </div>
        </div>

        <Linha rotulo="Colheita (total)" nota={`${pivos.length} ${pivos.length === 1 ? 'pivô' : 'pivôs'} · ${fmtNum(r.rolinhos, 0)} Rolinhos`} forte cor="#2f6f1a" fundo="#eef7e8">
          {barra(r.inicio, r.fim_colheita, '#2f6f1a', per(r.inicio, r.fim_colheita), `Colheita: ${per(r.inicio, r.fim_colheita)}`, { top: 5, height: 24, lineHeight: '24px', fontSize: 12.5 })}
        </Linha>
        {pivos.map((t) => (
          <Linha key={t.talhao_id} sub rotulo={t.talhao} nota={`${fmtNum(t.area, 0)} ha · ${fmtNum(t.rolinhos, 0)} Rolinhos`}>
            {t.apto && t.apto < t.inicio && barra(t.apto, somarDiasStr(t.inicio, -1), 'repeating-linear-gradient(45deg,#f5c77e,#f5c77e 3px,#fff1dc 3px,#fff1dc 6px)', '',
              `Pronto em ${fmtData(t.apto)}, esperou ${t.atraso} d pela colhedora`, { color: COR.texto, top: 4, height: 18 })}
            {barra(t.inicio, t.fim, '#b7e19f', per(t.inicio, t.fim), `${t.talhao}: colheita ${per(t.inicio, t.fim)}${t.atraso > 0 ? ` (pronto ${t.atraso} d antes)` : ''}`,
              { top: 4, height: 18, lineHeight: '16px', border: '1px solid #6cc24a', color: '#24561a', fontSize: 10.5, paddingLeft: 5 })}
            {t.apto && <div title={`Colheita prevista: ${fmtData(t.apto)}`} style={{ position: 'absolute', left: pos(t.apto), top: -1, transform: 'translateX(-50%)', color: '#b45309', fontSize: 10, zIndex: 2 }}>▼</div>}
          </Linha>
        ))}
        {completo && r.primeiro_transporte && (
          <Linha rotulo="Transporte" separa cor="#b45309" nota={`pico de ${fmtNum(r.pico_lavoura, 0)} Rolinhos na lavoura${r.pico_lavoura_data ? ` em ${dataCurta(r.pico_lavoura_data)}` : ''}`} forte>
            {barra(r.primeiro_transporte, r.fim_transporte, '#b45309', `${per(r.primeiro_transporte, r.fim_transporte)} · ${fmtNum(r.viagens, 0)} viagens`, `Transporte: ${per(r.primeiro_transporte, r.fim_transporte)} · ${fmtNum(r.viagens, 0)} viagens de ${fmtNum(r.rolinhos_viagem, 0)} Rolinhos`)}
          </Linha>
        )}
        {completo && sim.algodoeiras.map((a, i) => {
          const cor = CORES_ALG[i % CORES_ALG.length];
          return (
            <Linha key={a.id} rotulo={a.nome} cor={cor} nota={`${fmtNum(a.rolinhos, 0)} Rolinhos · ${fmtNum(a.pluma_t, 0)} t pluma`} forte>
              {a.primeiro_recebimento && a.primeiro_beneficiamento && a.primeiro_beneficiamento > a.primeiro_recebimento
                && barra(a.primeiro_recebimento, somarDiasStr(a.primeiro_beneficiamento, -1), cor, '', `${a.nome}: recebendo e juntando o mínimo de ${fmtNum(a.min_inicio, 0)} Rolinhos (${per(a.primeiro_recebimento, somarDiasStr(a.primeiro_beneficiamento, -1))})`, { opacity: 0.3 })}
              {a.primeiro_beneficiamento && a.fim && barra(a.primeiro_beneficiamento, a.fim, cor, `beneficia ${per(a.primeiro_beneficiamento, a.fim)}`,
                `${a.nome}: recebe de ${fmtData(a.primeiro_recebimento)}, beneficia de ${fmtData(a.primeiro_beneficiamento)} a ${fmtData(a.fim)}${a.dias_fila ? ` · ${a.dias_fila} d com fila no pátio` : ''}`)}
            </Linha>
          );
        })}
        {completo && (
          <Linha rotulo="Pluma beneficiada" cor={COR.verdeForte} separa nota={`${fmtNum(r.pluma_t, 0)} t · fim em ${fmtData(r.fim_beneficiamento)}`} forte>
            {meses.map((x) => {
              const ate = somarDiasStr(x.prox, -1);
              const noMes = sim.dias.filter((d) => d.data >= x.m && d.data <= ate).reduce((t, d) => t + d.pluma_kg, 0);
              return noMes > 0 ? (
                <div key={x.m} style={{ position: 'absolute', left: pos(x.m), width: larg(x.m, ate), top: 6, textAlign: 'center', fontSize: 11.5, fontWeight: 800, color: COR.verdeForte }}
                  title={`Pluma beneficiada em ${x.nome}`}>{fmtNum(noMes / 1000, 0)} t</div>
              ) : null;
            })}
          </Linha>
        )}
      </div>
      {!completo && <div style={{ fontSize: 12, color: COR.suave, marginTop: 6 }}>Preencha transporte e algodoeiras para ver o transporte, as algodoeiras e a pluma no cronograma.</div>}
    </div>
  );
}

const somarDiasStr = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/**
 * Onde está o gargalo: quantos dias cada etapa segurou a operação (barra), a capacidade por dia de cada etapa em
 * Rolinhos (a menor segura as outras) e o que mudar para destravar (caminhões, viagens, capacidade da algodoeira).
 */
function Gargalo({ sim, config, peso, kgHa }) {
  const r = sim.resumo;
  const g = r.gargalo_principal && GARGALO[r.gargalo_principal];
  const cap = capacidades(config);
  const pesoR = peso > 0 ? peso : PESO_ROLINHO_PADRAO;
  const total = Object.values(r.dias_gargalo).reduce((a, n) => a + n, 0);
  // capacidade por dia, em Rolinhos
  const colheitaDia = (cap.colheita_ha * kgHa) / pesoR;
  const etapas = [
    { k: 'colheita', nome: 'Colheita', cor: GARGALO.colheita.cor, v: colheitaDia,
      nota: `${fmtNum(cap.colheita_ha, 1)} ha/dia × ${fmtNum((kgHa / 15) || 0, 0)} @/ha` },
    { k: 'transporte', nome: 'Transporte', cor: GARGALO.transporte.cor, v: cap.transporte_rolinhos,
      nota: `${fmtNum(cap.viagens_semana, 0)} viagens/semana × ${fmtNum(cap.rolinhos_viagem, 0)} Rolinhos ÷ 7` },
    ...sim.algodoeiras.map((a, i) => ({ k: `alg-${a.id}`, nome: a.nome, cor: CORES_ALG[i % CORES_ALG.length], v: (a.capacidade_efetiva_t * 1000) / pesoR,
      nota: `${fmtNum(a.capacidade_efetiva_t, 1)} t/dia de algodão em caroço${sim.algodoeiras.length > 1 ? ` · recebe ${fmtNum((a.cota || 0) * 100, 0)}%` : ''}` })),
  ];
  const maxV = Math.max(...etapas.map((e) => e.v), 1);
  // o que fazer: cada etapa abaixo da colheita precisa chegar ao ritmo da colheita
  const acoes = [];
  const t = config.transporte || {};
  const ef = t.eficiencia == null || t.eficiencia === '' ? 1 : Number(t.eficiencia) / 100;
  const vs = Number(t.viagens_semana ?? t.viagens_dia) || 0;
  const rv = Number(t.rolinhos_viagem) || 0;
  if (colheitaDia > 0 && cap.transporte_rolinhos < colheitaDia - 0.05 && vs > 0 && rv > 0 && ef > 0) {
    const precisaSemana = Math.ceil((colheitaDia * 7) / rv); // viagens por semana
    const cam = Math.ceil(precisaSemana / (vs * ef) - 1e-9);
    const cms = Math.max(Number(t.caminhoes) || 0, 1);
    const via = Math.ceil((precisaSemana / (cms * ef)) * 2 - 1e-9) / 2;
    acoes.push(<>Transporte acompanhar a colheita ({fmtNum(colheitaDia, 1)} Rolinhos/dia): <b>{cam} caminhões</b> com {fmtNum(vs, 1)} viagens/semana, ou <b>{fmtNum(via, 1)} viagens por caminhão por semana</b> com os {cms} caminhões.</>);
  }
  sim.algodoeiras.forEach((a) => {
    const chega = Math.min(colheitaDia, cap.transporte_rolinhos) * (a.cota || 1);
    const tem = (a.capacidade_efetiva_t * 1000) / pesoR;
    if (a.dias_fila > 0 && tem < chega - 0.05) acoes.push(<>{a.nome} beneficiar o que chega ({fmtNum(chega, 1)} Rolinhos/dia): capacidade efetiva de <b>{fmtNum((chega * pesoR) / 1000, 0)} t/dia</b> (hoje {fmtNum(a.capacidade_efetiva_t, 0)} t/dia).</>);
  });
  if (r.dias_gargalo.recebimento > 0) acoes.push(<>Recebimento: {r.dias_gargalo.recebimento} dias com Rolinhos na lavoura e algodoeira fechada ou com pátio cheio. Veja o início do recebimento e o pátio máximo no bloco 5.</>);
  return (
    <div style={{ ...caixa, background: '#fff', marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
        <span style={{ ...rotCaixa, marginBottom: 0, color: COR.suave }}>Onde está o gargalo</span>
        {g ? <span style={{ fontSize: 20, fontWeight: 800, color: g.cor }}>{g.nome}</span> : <span style={{ fontWeight: 700 }}>–</span>}
        {g && total > 0 && <span style={{ fontSize: 13, color: COR.suave }}>segurou a operação em <b style={{ color: COR.texto }}>{r.dias_gargalo[r.gargalo_principal]} de {total} dias</b> · {g.dica}</span>}
      </div>
      {total > 0 && (
        <div style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', height: 22, borderRadius: 6, overflow: 'hidden', border: `1px solid ${COR.borda}` }}>
            {Object.entries(r.dias_gargalo).filter(([, n]) => n > 0).map(([k, n]) => (
              <div key={k} title={`${GARGALO[k].nome}: ${n} dias`} style={{ width: `${(n / total) * 100}%`, background: GARGALO[k].cor, color: '#fff', fontSize: 11, fontWeight: 700,
                lineHeight: '22px', paddingLeft: 6, whiteSpace: 'nowrap', overflow: 'hidden', boxSizing: 'border-box' }}>{n / total >= 0.12 ? `${GARGALO[k].nome} ${n} d` : `${n} d`}</div>
            ))}
          </div>
          <div style={{ fontSize: 11.5, color: COR.suave, marginTop: 4 }}>
            Dias em que cada etapa segurou a operação: {Object.entries(r.dias_gargalo).filter(([, n]) => n > 0).map(([k, n]) => `${GARGALO[k].nome.toLowerCase()} ${n} d`).join(' · ')}
          </div>
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16, alignItems: 'start' }}>
        <div>
          <div style={{ ...rotCaixa, color: COR.suave }}>Capacidade por dia (Rolinhos)</div>
          {etapas.map((e) => {
            const menor = e.v <= Math.min(...etapas.map((x) => x.v)) + 1e-9;
            return (
              <div key={e.k} style={{ display: 'grid', gridTemplateColumns: '120px 1fr 70px', gap: 8, alignItems: 'center', marginBottom: 6, fontSize: 12.5 }} title={e.nota}>
                <span style={{ fontWeight: 700, color: e.cor, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.nome}</span>
                <div style={{ background: '#f1f4f1', borderRadius: 4, height: 14 }}>
                  <div style={{ width: `${Math.max((e.v / maxV) * 100, 1)}%`, height: '100%', borderRadius: 4, background: e.cor, opacity: menor ? 1 : 0.55 }} />
                </div>
                <span style={{ textAlign: 'right', fontWeight: menor ? 800 : 600, fontVariantNumeric: 'tabular-nums', color: menor ? e.cor : COR.texto }}>{fmtNum(e.v, 1)}</span>
              </div>
            );
          })}
          <div style={{ fontSize: 11.5, color: COR.suave, marginTop: 2 }}>A etapa com a menor capacidade segura as outras (passe o mouse para ver a conta).</div>
        </div>
        <div>
          <div style={{ ...rotCaixa, color: COR.suave }}>Para destravar</div>
          {acoes.length
            ? acoes.map((a, i) => <div key={i} style={{ fontSize: 13, marginBottom: 6, lineHeight: 1.45 }}>→ {a}</div>)
            : <div style={{ fontSize: 13, color: COR.verdeForte, fontWeight: 600 }}>Transporte e algodoeiras acompanham a colheita: o ritmo é o das colhedoras e das datas de colheita dos pivôs.</div>}
        </div>
      </div>
    </div>
  );
}

function Resultados({ sim, dataPluma, setDataPluma, visao, setVisao, config, peso, kgHa }) {
  const r = sim.resumo;
  const algs = sim.algodoeiras;
  const g = r.gargalo_principal && GARGALO[r.gargalo_principal];
  const dataP = dataPluma || r.fim_colheita;
  const plumaP = plumaAte(sim, dataP);
  const semanas = useMemo(() => agruparSemanas(sim), [sim]);
  const linhas = visao === 'semanal' ? semanas : sim.dias;
  const dias = (a, b) => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1 : null);

  return (
    <>
      {sim.avisos.map((a) => <div key={a} style={{ ...s.erro, background: COR.amareloFundo, color: COR.amareloTexto, marginBottom: 10 }}>{a}</div>)}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, marginBottom: 14 }}>
        <Resultado rotulo="Colheita" valor={`${dataCurta(r.inicio)} → ${dataCurta(r.fim_colheita)}`} nota={`${dias(r.inicio, r.fim_colheita)} dias · ${ro(r.rolinhos)} Rolinhos · ${fmtNum(r.caroco_t, 0)} t de algodão em caroço`} />
        <Resultado rotulo="Transporte" valor={`${dataCurta(r.primeiro_transporte)} → ${dataCurta(r.fim_transporte)}`}
          nota={`${dias(r.primeiro_transporte, r.fim_transporte)} dias · ocupação ${pctTxt(r.ocupacao_transporte)} da frota`} />
        <Resultado rotulo="Beneficiamento termina" valor={fmtData(r.fim_beneficiamento)} nota={`${r.dias} dias do início da colheita ao fim`} />
        <Resultado rotulo="Pluma beneficiada" valor={`${fmtNum(r.pluma_t, 1)} t`} nota={`${fmtNum((r.pluma_t * 1000) / 15, 0)} @ · ${fmtNum(sim.rendimento_pluma, 1)}% de ${fmtNum(r.beneficiado_t, 0)} t`} cor={COR.verdeForte} />
        <Resultado rotulo="Pico de Rolinhos na lavoura" valor={ro(r.pico_lavoura)} nota={r.pico_lavoura_data ? `em ${fmtData(r.pico_lavoura_data)}` : 'a lavoura não acumula'}
          cor={r.pico_lavoura >= 1 ? '#b45309' : COR.texto} />
      </div>
      {config && <Gargalo sim={sim} config={config} peso={peso} kgHa={kgHa} />}

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14, padding: '10px 14px', borderRadius: 10, background: COR.verdeClaro, fontSize: 14 }}>
        <span style={{ fontWeight: 700 }}>Pluma beneficiada até</span>
        <input type="date" style={{ ...campo, width: 160 }} value={dataP || ''} onChange={(e) => setDataPluma(e.target.value)} />
        <span style={{ fontWeight: 800, fontSize: 16, color: COR.verdeForte }}>{fmtNum(plumaP / 1000, 1)} t</span>
        <span style={{ color: COR.suave }}>· {fmtNum(plumaP / 15, 0)} @ · {r.pluma_t > 0 ? fmtNum((plumaP / 1000 / r.pluma_t) * 100, 0) : 0}% do total</span>
      </div>

      {/* algodoeiras: individual + consolidado */}
      <div style={{ overflowX: 'auto', marginBottom: 16 }}>
        <table style={{ ...s.tabela, fontSize: 13 }}>
          <thead>
            <tr>
              <th style={thT}>Algodoeira</th>
              <th style={{ ...thT, textAlign: 'right' }}>Rolinhos<br />recebidos</th>
              <th style={{ ...thT, textAlign: 'right' }}>Algodão em caroço<br />(t)</th>
              <th style={{ ...thT, textAlign: 'right' }}>Pluma<br />(t)</th>
              <th style={thT}>1º<br />recebimento</th>
              <th style={thT}>Início do<br />beneficiamento</th>
              <th style={thT}>Fim do<br />beneficiamento</th>
              <th style={{ ...thT, textAlign: 'right' }} title="Maior quantidade de Rolinhos esperando no pátio">Pico no<br />pátio</th>
              <th style={{ ...thT, textAlign: 'right' }} title="Dias com fila no pátio e beneficiamento no limite">Dias com<br />fila</th>
              <th style={{ ...thT, textAlign: 'right' }} title="Uso da capacidade efetiva do 1º recebimento ao fim; o resto é capacidade ociosa (esperando Rolinho)">Ocupação</th>
            </tr>
          </thead>
          <tbody>
            {algs.map((a, i) => (
              <tr key={a.id}>
                <td style={{ ...td, fontWeight: 700 }}>
                  <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: CORES_ALG[i % CORES_ALG.length], marginRight: 8 }} />
                  {a.nome}<span style={{ fontWeight: 400, color: COR.suave }}> · {fmtNum(a.cota * 100, 0)}% · {fmtNum(a.capacidade_efetiva_t, 0)} t/dia</span>
                </td>
                <td style={{ ...td, ...s.num }}>{ro(a.rolinhos)}</td>
                <td style={{ ...td, ...s.num }}>{fmtNum(a.recebido_t, 1)}</td>
                <td style={{ ...td, ...s.num, fontWeight: 700 }}>{fmtNum(a.pluma_t, 1)}</td>
                <td style={td}>{fmtData(a.primeiro_recebimento)}</td>
                <td style={td}>{fmtData(a.primeiro_beneficiamento)}</td>
                <td style={td}>{fmtData(a.fim)}</td>
                <td style={{ ...td, ...s.num }}>{ro(a.pico_patio)}{a.pico_patio_data && <span style={{ color: COR.suave }}> ({dataCurta(a.pico_patio_data)})</span>}</td>
                <td style={{ ...td, ...s.num, color: a.dias_fila ? COR.vermelho : COR.suave }}>{a.dias_fila}</td>
                <td style={{ ...td, ...s.num }}>{pctTxt(a.ocupacao)}</td>
              </tr>
            ))}
            {algs.length > 1 && (
              <tr style={{ fontWeight: 800 }}>
                <td style={td}>Consolidado</td>
                <td style={{ ...td, ...s.num }}>{ro(algs.reduce((t, a) => t + a.rolinhos, 0))}</td>
                <td style={{ ...td, ...s.num }}>{fmtNum(algs.reduce((t, a) => t + a.recebido_t, 0), 1)}</td>
                <td style={{ ...td, ...s.num }}>{fmtNum(algs.reduce((t, a) => t + a.pluma_t, 0), 1)}</td>
                <td style={td}>{fmtData(algs.map((a) => a.primeiro_recebimento).filter(Boolean).sort()[0])}</td>
                <td style={td}>{fmtData(algs.map((a) => a.primeiro_beneficiamento).filter(Boolean).sort()[0])}</td>
                <td style={td}>{fmtData(r.fim_beneficiamento)}</td>
                <td style={td} /><td style={td} /><td style={td} />
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Grafico sim={sim} />

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', margin: '18px 0 8px' }}>
        <div style={{ fontWeight: 800 }}>Linha do tempo</div>
        <div style={{ display: 'flex', gap: 6 }}>
          {[['semanal', 'Por semana'], ['diario', 'Por dia']].map(([k, n]) => (
            <button key={k} type="button" onClick={() => setVisao(k)}
              style={{ ...s.botaoSec, padding: '5px 12px', fontSize: 13, ...(visao === k ? { background: COR.texto, color: '#fff', borderColor: COR.texto } : {}) }}>{n}</button>
          ))}
        </div>
      </div>
      <Tabela linhas={linhas} algs={algs} semanal={visao === 'semanal'} />

    </>
  );
}

/** Semanas de 7 dias a partir do início da colheita: fluxos somados, estoques no fim da semana, gargalos contados. */
/** Rolinhos na estrada no fim do dia (saíram da lavoura e ainda não chegaram a nenhuma algodoeira). */
const emTransito = (d) => Object.values(d.algodoeiras || {}).reduce((t, x) => t + (Number(x.em_transito) || 0), 0);

function agruparSemanas(sim) {
  const r = [];
  for (let i = 0; i < sim.dias.length; i += 7) {
    const bloco = sim.dias.slice(i, i + 7);
    const fim = bloco[bloco.length - 1];
    const soma = (f) => bloco.reduce((t, d) => t + f(d), 0);
    const contagem = {};
    bloco.forEach((d) => d.gargalos.forEach((g) => { contagem[g] = (contagem[g] || 0) + 1; }));
    const algodoeiras = {};
    for (const id of Object.keys(fim.algodoeiras)) {
      algodoeiras[id] = { recebidos: soma((d) => d.algodoeiras[id].recebidos), beneficiado_kg: soma((d) => d.algodoeiras[id].beneficiado_kg),
        patio: fim.algodoeiras[id].patio, patio_kg: fim.algodoeiras[id].patio_kg, fila: bloco.some((d) => d.algodoeiras[id].fila) };
    }
    r.push({ data: bloco[0].data, ate: fim.data, talhoes: [...new Set(bloco.flatMap((d) => d.talhoes))], colhidos: soma((d) => d.colhidos), transportados: soma((d) => d.transportados),
      viagens: soma((d) => d.viagens), lavoura: fim.lavoura, em_transito: emTransito(fim), algodoeiras, pluma_kg: soma((d) => d.pluma_kg), pluma_ac_kg: fim.pluma_ac_kg,
      transporte_ocioso: soma((d) => d.transporte_ocioso), gargalos: Object.keys(contagem), contagem });
  }
  return r;
}

function Tabela({ linhas, algs, semanal }) {
  // cada etapa com a sua cor: título do grupo, cabeçalho e fundo claro das colunas; divisória no início de cada grupo
  const CORES = { colheita: '#3c8f25', transporte: '#b45309', pluma: '#0f766e' };
  const fundo = (cor, forte = false) => `${cor}${forte ? '24' : '0f'}`; // hex + transparência
  const fundoFixo = (cor) => `linear-gradient(${fundo(cor, true)}, ${fundo(cor, true)}), #fff`; // cabeçalho fixo: opaco ao rolar
  const divisa = (cor) => `2px solid ${cor}66`;
  const cab = (cor, primeira = false) => ({ ...thT, textAlign: 'right', background: fundoFixo(cor), color: cor, ...(primeira ? { borderLeft: divisa(cor) } : {}) });
  const cel = (cor, primeira = false, extra = {}) => ({ ...td, ...s.num, background: fundo(cor), ...(primeira ? { borderLeft: divisa(cor) } : {}), ...extra });
  const grupo = (cor) => ({ ...thT, textAlign: 'center', background: fundoFixo(cor), color: cor, borderLeft: divisa(cor), borderBottom: `2px solid ${cor}66` });
  const corAlg = (i) => CORES_ALG[i % CORES_ALG.length];
  return (
    <div style={{ overflow: 'auto', maxHeight: 520, border: `1px solid ${COR.borda}`, borderRadius: 10 }}>
      <table style={{ ...s.tabela, fontSize: 12.5 }}>
        <thead style={{ position: 'sticky', top: 0, background: '#fff', zIndex: 1 }}>
          <tr>
            <th style={{ ...thT, background: '#fff' }} rowSpan={2}>{semanal ? 'Semana' : 'Dia'}</th>
            <th style={grupo(CORES.colheita)} colSpan={2}>Colheita</th>
            <th style={grupo(CORES.transporte)} colSpan={3}>Transporte</th>
            {algs.map((a, i) => <th key={a.id} style={grupo(corAlg(i))} colSpan={4}>{a.nome}</th>)}
            <th style={grupo(CORES.pluma)} colSpan={2}>Pluma beneficiada (t)</th>
            <th style={{ ...thT, background: '#fff', borderLeft: divisa(COR.borda) }} rowSpan={2}>Gargalo</th>
          </tr>
          <tr>
            <th style={cab(CORES.colheita, true)} title="Rolinhos colhidos no período">Colhidos</th>
            <th style={cab(CORES.colheita)} title="Rolinhos esperando transporte no fim do período">Na lavoura</th>
            <th style={cab(CORES.transporte, true)} title="Rolinhos que saíram da lavoura no período">Rolinhos</th>
            <th style={cab(CORES.transporte)}>Viagens</th>
            <th style={cab(CORES.transporte)} title="Rolinhos na estrada no fim do período: já saíram da lavoura e chegam à algodoeira depois do trânsito">Em trânsito</th>
            {algs.map((a, i) => (
              <React.Fragment key={a.id}>
                <th style={cab(corAlg(i), true)} title={`Rolinhos que chegaram à algodoeira no período: saíram da lavoura ${a.transito || 0} ${a.transito === 1 ? 'dia' : 'dias'} antes (trânsito)`}>
                  Recebidos{a.transito > 0 && <span style={{ display: 'block', fontSize: 10, fontWeight: 600, textTransform: 'none', letterSpacing: 0 }}>saíram {a.transito} d antes</span>}
                </th>
                <th style={cab(corAlg(i))} title="Rolinhos esperando no pátio no fim do período">No pátio (Rolinhos)</th>
                <th style={cab(corAlg(i))} title="Algodão em caroço esperando no pátio no fim do período, em toneladas">No pátio (t)</th>
                <th style={cab(corAlg(i))} title="Algodão em caroço beneficiado no período, em toneladas">Benef. (t)</th>
              </React.Fragment>
            ))}
            <th style={cab(CORES.pluma, true)}>{semanal ? 'Semana' : 'Dia'}</th>
            <th style={cab(CORES.pluma)}>Acum.</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.data}>
              <td style={{ ...td, whiteSpace: 'nowrap' }}>
                {semanal ? `${dataCurta(l.data)} – ${dataCurta(l.ate)}` : <>{dataCurta(l.data)} <span style={{ color: COR.suave }}>{diaSemana(l.data)}</span></>}
                {l.talhoes.length > 0 && <div style={{ fontSize: 11, color: COR.suave, maxWidth: 160, whiteSpace: 'normal' }}>{l.talhoes.join(', ')}</div>}
              </td>
              <td style={cel(CORES.colheita, true)}>{l.colhidos > 0 ? ro(l.colhidos) : '–'}</td>
              <td style={cel(CORES.colheita, false, { fontWeight: 700, color: l.lavoura >= 1 ? '#b45309' : COR.suave })}>{ro(l.lavoura)}</td>
              <td style={cel(CORES.transporte, true)}>{l.transportados > 0 ? ro(l.transportados) : '–'}</td>
              <td style={cel(CORES.transporte, false, { color: COR.suave })}>{l.viagens > 0 ? ro(l.viagens) : '–'}</td>
              <td style={cel(CORES.transporte, false, { color: COR.suave })}>{(l.em_transito ?? emTransito(l)) > 0 ? ro(l.em_transito ?? emTransito(l)) : '–'}</td>
              {algs.map((a, i) => {
                const x = l.algodoeiras[a.id];
                const c = corAlg(i);
                return (
                  <React.Fragment key={a.id}>
                    <td style={cel(c, true)}>{x.recebidos > 0 ? ro(x.recebidos) : '–'}</td>
                    <td style={cel(c, false, { fontWeight: 700, color: x.fila ? COR.vermelho : COR.texto })}>{ro(x.patio)}</td>
                    <td style={cel(c, false, { color: x.fila ? COR.vermelho : COR.suave })}>{x.patio_kg > 0.5 ? fmtNum(x.patio_kg / 1000, 1) : '0'}</td>
                    <td style={cel(c)}>{x.beneficiado_kg > 0 ? fmtNum(x.beneficiado_kg / 1000, 0) : '–'}</td>
                  </React.Fragment>
                );
              })}
              <td style={cel(CORES.pluma, true)}>{l.pluma_kg > 0 ? fmtNum(l.pluma_kg / 1000, 1) : '–'}</td>
              <td style={cel(CORES.pluma, false, { fontWeight: 800, color: CORES.pluma })}>{fmtNum(l.pluma_ac_kg / 1000, 1)}</td>
              <td style={{ ...td, borderLeft: divisa(COR.borda) }}>
                {semanal
                  ? Object.entries(l.contagem).map(([g, n]) => <span key={g}><EtiquetaGargalo g={g} /><span style={{ fontSize: 11, color: COR.suave, marginRight: 6 }}>{n} d</span></span>)
                  : l.gargalos.map((g) => <EtiquetaGargalo key={g} g={g} />)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Estoques ao longo dos dias (Rolinhos na lavoura e no pátio de cada algodoeira) e a faixa do gargalo de cada dia. */
function Grafico({ sim }) {
  const W = 1000; const H = 220; const E = 46; const D = 12; const T = 14; const B = 28;
  const dias = sim.dias;
  const series = [
    { nome: 'Na lavoura (aguardando transporte)', cor: '#b45309', valores: dias.map((d) => d.lavoura) },
    ...sim.algodoeiras.map((a, i) => ({ nome: `Pátio ${a.nome}`, cor: CORES_ALG[i % CORES_ALG.length], valores: dias.map((d) => d.algodoeiras[a.id].patio) })),
  ];
  const max = Math.max(1, ...series.flatMap((x) => x.valores));
  const passo = Math.pow(10, Math.floor(Math.log10(max)));
  const topo = Math.ceil(max / passo) * passo;
  const x = (i) => E + (dias.length <= 1 ? 0 : (i / (dias.length - 1)) * (W - E - D));
  const y = (v) => T + (1 - v / topo) * (H - T - B);
  const marcas = [0, topo / 2, topo];
  const larg = (W - E - D) / Math.max(dias.length - 1, 1);
  const rotulos = dias.map((d, i) => ({ d, i })).filter(({ d, i }) => i === 0 || d.data.slice(8) === '01' || d.data.slice(8) === '15');
  return (
    <div style={{ ...caixa, background: '#fff' }}>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12.5, marginBottom: 6, alignItems: 'center' }}>
        <span style={{ fontWeight: 800 }}>Rolinhos parados (fim de cada dia)</span>
        {series.map((sr) => <span key={sr.nome} style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ width: 14, height: 3, background: sr.cor, borderRadius: 2 }} />{sr.nome}</span>)}
      </div>
      <svg viewBox={`0 0 ${W} ${H + 16}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="Estoques de Rolinhos por dia">
        {marcas.map((m) => (
          <g key={m}>
            <line x1={E} x2={W - D} y1={y(m)} y2={y(m)} stroke={COR.linha} />
            <text x={E - 6} y={y(m) + 4} fontSize="11" textAnchor="end" fill={COR.suave}>{fmtNum(m, 0)}</text>
          </g>
        ))}
        {series.map((sr) => (
          <polyline key={sr.nome} fill="none" stroke={sr.cor} strokeWidth="2" strokeLinejoin="round"
            points={sr.valores.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} />
        ))}
        {rotulos.map(({ d, i }) => <text key={d.data} x={x(i)} y={H - 8} fontSize="11" textAnchor="middle" fill={COR.suave}>{dataCurta(d.data)}</text>)}
        {/* faixa: gargalo do dia */}
        {dias.map((d, i) => {
          const gg = d.gargalos.includes('beneficiamento') ? 'beneficiamento' : d.gargalos[0];
          return gg ? <rect key={d.data} x={x(i) - larg / 2} y={H} width={Math.max(larg, 1)} height={10} fill={GARGALO[gg].cor} opacity="0.75"><title>{`${fmtData(d.data)}: ${d.gargalos.map((k) => GARGALO[k].nome).join(' + ')}`}</title></rect> : null;
        })}
      </svg>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 11.5, color: COR.suave, marginTop: 4 }}>
        <span>Faixa embaixo: gargalo do dia —</span>
        {Object.entries(GARGALO).map(([k, v]) => <span key={k} title={v.dica} style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ width: 10, height: 10, background: v.cor, borderRadius: 2, opacity: 0.75 }} />{v.nome}</span>)}
      </div>
    </div>
  );
}

export { Cronograma, RitmoColheita, Fluxo, Fechamento };
