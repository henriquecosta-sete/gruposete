import React, { useEffect, useMemo, useRef, useState } from 'react';
import { pedir, fmtNum, fmtData, fmtMoeda, s, COR } from '../comum';
import { simularGraos, completarConfig, datasTalhao, scHa, naSimulacao, plantado, prazoContrato, CONFIG_PADRAO } from '../../server/colheita-graos';
import { campo, thT, td, tdM, caixa, rotCaixa, Num, Linha, Resultado, Bloco, CampoData } from './SimuladorColheita';

/**
 * Contratos › aba "Simulação dos grãos" (soja, milho, feijão, sorgo): talhões da SSCrop com estimativa sc/ha lançada
 * aqui, colhedoras, caminhões (a mesma frota leva ao armazém e ao cliente), armazéns e os contratos a entregar, com a
 * data final de entrega e o recebimento (no total ou parcial). Sem beneficiamento. Configuração gravada no portal, por
 * safra e cultura. O cálculo está em server/colheita-graos.js (o mesmo no servidor e aqui).
 */

const GARGALO = {
  colheita: { nome: 'Colheita', cor: '#3c8f25', fundo: '#e4f4da', dica: 'as colhedoras são o limite: caminhões e armazém dão conta' },
  transporte: { nome: 'Transporte', cor: '#b45309', fundo: '#fff1dc', dica: 'colhedora parada esperando caminhão' },
  armazem: { nome: 'Armazém', cor: '#b3261e', fundo: '#fdecea', dica: 'armazém cheio e nenhum contrato para receber direto' },
  recepcao: { nome: 'Recepção', cor: '#6b3fa0', fundo: '#f1eafa', dica: 'moega/secador no limite do dia e nenhum contrato para receber direto' },
};
const STATUS = {
  'no prazo': { cor: COR.verdeForte, fundo: COR.verdeClaro },
  atrasado: { cor: COR.vermelho, fundo: '#fdecea' },
  incompleto: { cor: '#9a5800', fundo: '#fff1dc' },
  'sem prazo': { cor: COR.suave, fundo: COR.trilha },
};
/** Números do bloco em destaque: [valor, unidade, legenda]. */
function Destaques({ itens, cor }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(105px, 1fr))', gap: 8, marginBottom: 14 }}>
      {itens.map(([valor, unidade, legenda]) => (
        <div key={unidade + legenda} style={{ background: '#eef6ea', borderLeft: `4px solid ${cor}`, borderRadius: 10, padding: '10px 12px' }}>
          <div style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.15, color: '#1f3b17' }}>
            {valor} <span style={{ fontSize: 13, fontWeight: 700, color: cor }}>{unidade}</span>
          </div>
          <div style={{ fontSize: 12, color: COR.suave, marginTop: 2 }}>{legenda}</div>
        </div>
      ))}
    </div>
  );
}
const sc = (v) => (v == null ? '–' : `${fmtNum(Math.round(Number(v) || 0), 0)} sc`);
const dataCurta = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '–');
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const mesTxt = (m) => `${MESES[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`;
const novaId = () => `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const etiqueta = (x, texto, dica) => (
  <span title={dica} style={{ display: 'inline-block', padding: '1px 8px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, color: x.cor, background: x.fundo, whiteSpace: 'nowrap' }}>{texto}</span>
);
const ORIGEM_COLHEITA = { ciclo: 'plantio + ciclo', ciclo_variedade: 'plantio + ciclo da variedade', geral: 'data geral' };

/** Configuração inicial: dois armazéns de 45 mil sacas (recepção e expedição a preencher). */
const inicial = () => completarConfig({
  ...CONFIG_PADRAO,
  armazens: [{ id: 'a1', nome: 'Armazém 1', capacidade: 45000 }, { id: 'a2', nome: 'Armazém 2', capacidade: 45000 }],
});

export default function SimuladorGraos() {
  const [dados, setDados] = useState(null);
  const [config, setConfig] = useState(null);
  const [erro, setErro] = useState('');
  const [salvo, setSalvo] = useState(null);
  const [visao, setVisao] = useState('semanal');
  const [verNaoPlantados, setVerNaoPlantados] = useState(false);
  const timer = useRef(null);

  const carregar = (safraId, culturaId) => {
    const q = new URLSearchParams();
    if (safraId) q.set('safra_id', safraId);
    if (culturaId) q.set('cultura_id', culturaId);
    setDados(null);
    pedir(`/contratos/graos?${q}`)
      .then((d) => { setDados(d); setConfig(d.config ? completarConfig(d.config) : inicial()); setSalvo(d.atualizado_em ? { em: d.atualizado_em, por: d.atualizado_por } : null); setErro(''); })
      .catch((e) => setErro(e.message));
  };
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const sim = useMemo(() => (dados && config ? simularGraos({ talhoes: dados.talhoes, contratos: dados.contratos, config }) : null), [dados, config]);

  if (erro && !dados) return <div style={s.erro}>{erro}</div>;
  if (!dados || !config) return <div style={s.aviso}>Carregando a simulação dos grãos…</div>;

  const mudar = (fn) => {
    setConfig((c) => {
      const n = fn(c);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        pedir('/contratos/graos/simulador', { method: 'POST', body: JSON.stringify({ safra_id: dados.safra.id, cultura_id: dados.cultura.id, config: n }) })
          .then(() => { setSalvo({ em: new Date().toISOString(), por: 'você' }); setErro(''); })
          .catch((e) => setErro(e.message));
      }, 700);
      return n;
    });
  };
  const setGrupo = (g) => (k, v) => mudar((c) => ({ ...c, [g]: { ...c[g], [k]: v } }));
  const setColheita = setGrupo('colheita');
  const setTransporte = setGrupo('transporte');
  const setReceb = setGrupo('recebimento');
  const setRaiz = (k, v) => mudar((c) => ({ ...c, [k]: v }));
  const setCicloVar = (v, dias) => mudar((c) => {
    const ciclos = { ...(c.ciclos || {}) };
    if (dias == null || dias === '') delete ciclos[v]; else ciclos[v] = dias;
    return { ...c, ciclos };
  });
  const setPivo = (id, k, v) => mudar((c) => {
    const p = { ...(c.pivos[String(id)] || {}), [k]: v };
    Object.keys(p).forEach((x) => (p[x] == null || p[x] === false) && delete p[x]);
    const pivos = { ...c.pivos };
    if (Object.keys(p).length) pivos[String(id)] = p; else delete pivos[String(id)];
    return { ...c, pivos };
  });
  const setContrato = (id, k, v) => mudar((c) => {
    const p = { ...(c.contratos[String(id)] || {}), [k]: v };
    Object.keys(p).forEach((x) => (p[x] == null || p[x] === false) && delete p[x]);
    const contratos = { ...c.contratos };
    if (Object.keys(p).length) contratos[String(id)] = p; else delete contratos[String(id)];
    return { ...c, contratos };
  });
  const setArm = (i, k, v) => mudar((c) => ({ ...c, armazens: c.armazens.map((a, j) => (j === i ? { ...a, [k]: v } : a)) }));
  const novoArm = () => mudar((c) => ({ ...c, armazens: [...c.armazens, { id: novaId(), nome: `Armazém ${c.armazens.length + 1}`, capacidade: null }] }));
  const tirarArm = (i) => mudar((c) => ({ ...c, armazens: c.armazens.filter((_, j) => j !== i) }));

  const r = sim?.resumo;
  const col = config.colheita;
  const tr = config.transporte;
  const haDia = (Number(col.colhedoras) || 0) * (Number(col.ha_dia) || 0) * ((col.eficiencia ?? 100) / 100);
  const camDia = (Number(tr.caminhoes) || 0) * ((tr.eficiencia ?? 100) / 100);
  const talhoesSim = new Map((sim?.talhoes || []).map((t) => [t.talhao_id, t]));
  const contratosSim = new Map((sim?.contratos || []).map((k) => [Number(k.id), k]));
  const incluidos = dados.talhoes.filter((t) => naSimulacao(t, config));
  // só os pivôs plantados aparecem; os outros ficam num botão (para lançar o plantio de algum)
  const plantados = dados.talhoes.filter((t) => plantado(t, config));
  // variedades dos pivôs plantados (cada uma pode ter o seu ciclo; em branco usa o geral)
  const variedades = [...new Set(plantados.flatMap((t) => t.variedades || []))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const naoPlantados = dados.talhoes.length - plantados.length;
  const visiveis = verNaoPlantados ? dados.talhoes : plantados;
  const producao = incluidos.reduce((x, t) => x + t.area * scHa(t, config), 0);
  const area = incluidos.reduce((x, t) => x + t.area, 0);
  const vendido = dados.contratos.filter((k) => !(config.contratos[String(k.id)] || {}).fora).reduce((x, k) => x + (k.a_entregar || 0), 0);

  return (
    <>
      {/* safra e cultura */}
      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-end', flexWrap: 'wrap', margin: '0 0 14px' }}>
        <label style={s.campo}>Safra
          <select style={{ ...campo, width: 180 }} value={dados.safra.id} onChange={(e) => carregar(e.target.value)}>
            {dados.safras.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </select>
        </label>
        <label style={s.campo}>Cultura
          <select style={{ ...campo, width: 200 }} value={dados.cultura.id} onChange={(e) => carregar(dados.safra.id, e.target.value)}>
            {dados.culturas.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </select>
        </label>
        <div style={{ ...s.aviso, paddingBottom: 10 }}>
          {salvo ? `Gravado ${new Date(salvo.em).toLocaleString('pt-BR')}${salvo.por ? ` por ${salvo.por}` : ''}` : 'Ainda não gravado: o que você mudar aqui fica salvo para todos.'}
          {erro && <span style={{ color: COR.vermelho }}> · {erro}</span>}
        </div>
      </div>

      {/* 1 talhões */}
      <Bloco n={1} cor="#3c8f25" titulo="Talhões e estimativa"
        nota={`${plantados.length} pivôs plantados de ${dados.cultura.nome}${naoPlantados ? ` (${naoPlantados} sem plantio na SSCrop ficam fora)` : ''} · ${fmtNum(area, 1)} ha na simulação · ${sc(producao)} estimadas (${fmtNum(area ? producao / area : 0, 1)} sc/ha). Estimativa do pivô em branco = estimativa geral.`}
        acoes={(
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <label style={{ ...s.campo, flexDirection: 'row', alignItems: 'center', gap: 8, fontWeight: 700 }}>Estimativa geral
              <span style={{ width: 130 }}><Num valor={col.produtividade} casas={1} sufixo="sc/ha" aoMudar={(v) => setColheita('produtividade', v)} /></span>
            </label>
            {naoPlantados > 0 && (
              <button type="button" style={{ ...s.botaoSec, padding: '6px 12px', fontSize: 13 }} onClick={() => setVerNaoPlantados((v) => !v)}>
                {verNaoPlantados ? 'Esconder os não plantados' : `Mostrar os ${naoPlantados} não plantados`}
              </button>
            )}
          </div>
        )}>
        {sim?.sem_data?.length > 0 && (
          <div style={{ ...s.erro, background: '#fff1dc', color: '#9a5800' }}>
            {sim.sem_data.length} pivô(s) plantado(s) sem data de colheita ficam fora do cálculo: informe a colheita, o ciclo ou o início geral (bloco 2).
          </div>
        )}
        <div style={{ overflowX: 'auto' }}>
          <table style={s.tabela}>
            <thead><tr>
              <th style={thT}>Na simulação</th>
              <th style={thT}>Talhão</th>
              <th style={{ ...thT, ...s.num }}>Área</th>
              <th style={thT}>Plantio</th>
              <th style={thT}>Colheita prevista</th>
              <th style={{ ...thT, ...s.num }}>Estimativa</th>
              <th style={{ ...thT, ...s.num }}>Produção</th>
              <th style={thT}>Colhido na simulação</th>
            </tr></thead>
            <tbody>
              {visiveis.map((t) => {
                const p = config.pivos[String(t.talhao_id)] || {};
                const dentro = naSimulacao(t, config);
                const semPlantio = !plantado(t, config);
                const d = datasTalhao(t, config);
                const x = talhoesSim.get(t.talhao_id);
                const calcColheita = d.colheita_origem === 'informada' ? null : d.colheita;
                return (
                  <tr key={t.talhao_id} style={{ opacity: dentro ? 1 : 0.5 }}>
                    <td style={tdM}><input type="checkbox" checked={dentro} disabled={semPlantio} title={semPlantio ? 'Sem plantio: lance o plantio para entrar na simulação' : undefined} onChange={(e) => setPivo(t.talhao_id, 'fora', !e.target.checked || null)} style={{ accentColor: COR.verde }} /></td>
                    <td style={{ ...tdM, fontWeight: 600 }}>{t.talhao}{t.variedades?.length ? <span style={{ display: 'block', fontSize: 11, color: COR.suave, fontWeight: 400 }}>{t.variedades.join(', ')}</span> : null}</td>
                    <td style={{ ...tdM, ...s.num }}>{fmtNum(t.area, 1)} ha</td>
                    <td style={tdM}><CampoData informada={p.plantio} calculada={t.plantio_sscrop} origem={p.plantio ? null : t.plantio_sscrop ? 'SSCrop' : null} aoMudar={(v) => setPivo(t.talhao_id, 'plantio', v)} /></td>
                    <td style={tdM}><CampoData informada={p.colheita} calculada={calcColheita} origem={p.colheita ? null : ORIGEM_COLHEITA[d.colheita_origem]} aoMudar={(v) => setPivo(t.talhao_id, 'colheita', v)} /></td>
                    <td style={{ ...tdM, width: 120 }}><Num valor={p.sc_ha ?? null} casas={1} sufixo="sc/ha" placeholder={fmtNum(col.produtividade, 0)} aoMudar={(v) => setPivo(t.talhao_id, 'sc_ha', v)} /></td>
                    <td style={{ ...tdM, ...s.num }}>{dentro ? sc(t.area * scHa(t, config)) : '–'}</td>
                    <td style={{ ...tdM, fontSize: 13 }}>
                      {x?.inicio_real ? `${dataCurta(x.inicio_real)} → ${x.fim_real ? dataCurta(x.fim_real) : 'não termina'}` : <span style={{ color: COR.suave }}>–</span>}
                      {x?.nao_colhido > 0.5 && <span style={{ display: 'block', fontSize: 11, color: COR.vermelho }}>{sc(x.nao_colhido)} sem colher</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Bloco>

      {/* 2 colheita, 3 transporte, 4 armazéns */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(330px, 1fr))', gap: 14, marginBottom: 14 }}>
        <Bloco n={2} cor="#3c8f25" titulo="Colheita" nota="Ritmo das colhedoras com a eficiência; sacas pela estimativa média dos pivôs na simulação.">
          <Destaques cor="#3c8f25" itens={[
            [fmtNum(haDia, 0), 'ha/dia', 'área colhida'],
            [fmtNum(Math.round(haDia * (area ? producao / area : 0)), 0), 'sc/dia', 'na média'],
            [area && haDia ? fmtNum(Math.ceil(area / haDia), 0) : '–', 'dias', 'de máquina'],
          ]} />
          <Linha rotulo="Início geral" nota="se o ciclo ficar em branco"><input type="date" style={campo} value={col.inicio || ''} onChange={(e) => setColheita('inicio', e.target.value || null)} /></Linha>
          <Linha rotulo="Ciclo geral" nota="plantio → colheita, vale para todas"><Num valor={col.ciclo} sufixo="dias" aoMudar={(v) => setColheita('ciclo', v)} /></Linha>
          {variedades.length > 0 && (
            <div style={{ margin: '2px 0 8px 12px', paddingLeft: 10, borderLeft: '2px solid #cfe6c3' }}>
              <div style={{ fontSize: 11, color: COR.suave, margin: '2px 0 4px' }}>Ciclo por variedade · em branco usa o geral</div>
              {variedades.map((v) => (
                <Linha key={v} rotulo={v}><Num valor={config.ciclos?.[v] ?? null} placeholder={col.ciclo != null ? String(col.ciclo) : ''} sufixo="dias" aoMudar={(d) => setCicloVar(v, d)} /></Linha>
              ))}
            </div>
          )}
          <Linha rotulo="Colhedoras"><Num valor={col.colhedoras} aoMudar={(v) => setColheita('colhedoras', v)} /></Linha>
          <Linha rotulo="Por colhedora"><Num valor={col.ha_dia} sufixo="ha/dia" aoMudar={(v) => setColheita('ha_dia', v)} /></Linha>
          <Linha rotulo="Eficiência" nota="chuva, manutenção, umidade"><Num valor={col.eficiencia} sufixo="%" aoMudar={(v) => setColheita('eficiencia', v)} /></Linha>
        </Bloco>
        <Bloco n={3} cor="#b45309" titulo="Transporte" nota={`A mesma frota leva ao armazém e ao cliente · ${fmtNum(camDia, 1)} caminhões/dia · até ${sc(camDia * (tr.viagens_armazem || 0) * (tr.sc_viagem || 0))}/dia ao armazém ou ${sc(camDia * (tr.viagens_cliente || 0) * (tr.sc_viagem || 0))}/dia ao cliente`}>
          <Linha rotulo="Caminhões"><Num valor={tr.caminhoes} aoMudar={(v) => setTransporte('caminhoes', v)} /></Linha>
          <Linha rotulo="Carga por viagem"><Num valor={tr.sc_viagem} sufixo="sc" aoMudar={(v) => setTransporte('sc_viagem', v)} /></Linha>
          <Linha rotulo="Viagens ao armazém" nota="por caminhão por dia"><Num valor={tr.viagens_armazem} casas={1} aoMudar={(v) => setTransporte('viagens_armazem', v)} /></Linha>
          <Linha rotulo="Viagens ao cliente" nota="por caminhão por dia (ida e volta)"><Num valor={tr.viagens_cliente} casas={2} aoMudar={(v) => setTransporte('viagens_cliente', v)} /></Linha>
          <Linha rotulo="Eficiência"><Num valor={tr.eficiencia} sufixo="%" aoMudar={(v) => setTransporte('eficiencia', v)} /></Linha>
        </Bloco>
        <Bloco n={4} cor="#1f6fb2" titulo="Armazéns" nota="Recepção ou expedição em branco = sem limite no dia"
          acoes={<button type="button" style={s.botaoSec} onClick={novoArm}>+ Armazém</button>}>
          {config.armazens.map((a, i) => (
            <div key={a.id} style={{ ...caixa, marginBottom: 8 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                <input style={{ ...campo, fontWeight: 700 }} value={a.nome || ''} onChange={(e) => setArm(i, 'nome', e.target.value)} />
                <button type="button" title="Tirar o armazém" onClick={() => tirarArm(i)} style={{ all: 'unset', cursor: 'pointer', color: COR.suave, padding: '0 6px' }}>✕</button>
              </div>
              <Linha rotulo="Capacidade"><Num valor={a.capacidade} sufixo="sc" aoMudar={(v) => setArm(i, 'capacidade', v)} /></Linha>
              <Linha rotulo="Recepção" nota="moega/secador"><Num valor={a.recepcao} sufixo="sc/dia" placeholder="sem limite" aoMudar={(v) => setArm(i, 'recepcao', v)} /></Linha>
              <Linha rotulo="Expedição"><Num valor={a.expedicao} sufixo="sc/dia" placeholder="sem limite" aoMudar={(v) => setArm(i, 'expedicao', v)} /></Linha>
              <Linha rotulo="Estoque no início"><Num valor={a.estoque} sufixo="sc" placeholder="0" aoMudar={(v) => setArm(i, 'estoque', v)} /></Linha>
            </div>
          ))}
          <Linha rotulo="Limite para mandar direto" nota="acima disso a colheita vai direto ao contrato"><Num valor={config.armazem_limite} sufixo="%" aoMudar={(v) => setRaiz('armazem_limite', v)} /></Linha>
          <Linha rotulo="Prioridade do prazo" nota="dias antes da entrega em que o contrato passa na frente"><Num valor={config.antecedencia} sufixo="dias" aoMudar={(v) => setRaiz('antecedencia', v)} /></Linha>
        </Bloco>
      </div>

      {/* 5 contratos */}
      <Bloco n={5} cor="#6b3fa0" titulo="Contratos a entregar e recebimento"
        nota={`${dados.contratos.length} contratos ativos de ${dados.cultura.nome} na ${dados.safra.nome} · ${sc(vendido)} a entregar. A SSCrop não tem data de entrega no contrato: sem data aqui, vale o vencimento da SSCrop (em cinza).`}
        acoes={(
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
            Padrão: recebe
            <select style={{ ...campo, width: 150 }} value={config.recebimento.regra} onChange={(e) => setReceb('regra', e.target.value)}>
              <option value="total">só no total</option>
              <option value="parcial">parcial</option>
            </select>
            em <div style={{ width: 100 }}><Num valor={config.recebimento.prazo} sufixo="dias" aoMudar={(v) => setReceb('prazo', v)} /></div> após a entrega
          </div>
        )}>
        {!dados.contratos.length ? <div style={s.aviso}>Nenhum contrato ativo de {dados.cultura.nome} na {dados.safra.nome}.</div> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={s.tabela}>
              <thead><tr>
                <th style={thT}>Na simulação</th>
                <th style={thT}>Contrato</th>
                <th style={{ ...thT, ...s.num }}>A entregar</th>
                <th style={{ ...thT, ...s.num }}>Preço</th>
                <th style={thT}>Entrega até</th>
                <th style={thT}>Recebe</th>
                <th style={thT}>Prazo pgto.</th>
                <th style={thT}>Entrega na simulação</th>
                <th style={thT}>Recebimento</th>
              </tr></thead>
              <tbody>
                {dados.contratos.map((k) => {
                  const p = config.contratos[String(k.id)] || {};
                  const x = contratosSim.get(Number(k.id));
                  const pz = prazoContrato(k, config);
                  const st = x ? STATUS[x.status] : null;
                  return (
                    <tr key={k.id} style={{ opacity: p.fora ? 0.5 : 1 }}>
                      <td style={tdM}><input type="checkbox" checked={!p.fora} onChange={(e) => setContrato(k.id, 'fora', !e.target.checked || null)} style={{ accentColor: COR.verde }} /></td>
                      <td style={tdM}><b>{k.documento || `#${k.id}`}</b><span style={{ display: 'block', fontSize: 11, color: COR.suave }}>{k.cliente}</span></td>
                      <td style={{ ...tdM, ...s.num }}>{sc(k.a_entregar)}{k.entregue > 0 && <span style={{ display: 'block', fontSize: 11, color: COR.suave }}>{sc(k.entregue)} já entregues</span>}</td>
                      <td style={{ ...tdM, ...s.num }}>{k.preco == null ? '–' : fmtMoeda(k.preco, k.moeda)}<span style={{ display: 'block', fontSize: 11, color: COR.suave }}>{k.preco == null ? '' : 'por saca'}</span></td>
                      <td style={tdM}><CampoData informada={p.entrega_ate} calculada={k.vencimento} origem={p.entrega_ate ? null : pz.origem === 'sscrop' ? 'venc. SSCrop' : 'sem data'} aoMudar={(v) => setContrato(k.id, 'entrega_ate', v)} /></td>
                      <td style={tdM}>
                        <select style={{ ...campo, width: 130, color: p.regra ? COR.texto : COR.suave }} value={p.regra || ''} onChange={(e) => setContrato(k.id, 'regra', e.target.value || null)}>
                          <option value="">padrão ({config.recebimento.regra === 'parcial' ? 'parcial' : 'total'})</option>
                          <option value="total">só no total</option>
                          <option value="parcial">parcial</option>
                        </select>
                      </td>
                      <td style={{ ...tdM, width: 100 }}><Num valor={p.prazo ?? null} sufixo="dias" placeholder={String(config.recebimento.prazo ?? 0)} aoMudar={(v) => setContrato(k.id, 'prazo', v)} /></td>
                      <td style={{ ...tdM, fontSize: 13, minWidth: 170 }}>
                        {!x ? <span style={{ color: COR.suave }}>–</span> : (
                          <>
                            {etiqueta(st, x.status === 'atrasado' ? `atrasado ${x.atraso} d` : x.status, x.status === 'incompleto' ? `faltam ${sc(x.saldo)}` : undefined)}
                            <span style={{ display: 'block', marginTop: 3 }}>{x.inicio ? `${dataCurta(x.inicio)} → ${x.conclusao ? dataCurta(x.conclusao) : '…'}` : 'sem entrega'}</span>
                            <span style={{ display: 'block', fontSize: 11, color: COR.suave }}>direto {sc(x.direto)} · armazém {sc(x.do_armazem)}</span>
                            {x.status === 'incompleto' && <span style={{ display: 'block', fontSize: 11, color: '#9a5800' }}>faltam {sc(x.saldo)}</span>}
                          </>
                        )}
                      </td>
                      <td style={{ ...tdM, fontSize: 13, minWidth: 160 }}>
                        {!x ? '–' : !x.recebimentos.length ? <span style={{ color: COR.suave }}>{x.regra === 'total' ? 'só quando entregar tudo' : 'nada entregue'}</span> : (
                          x.recebimentos.length === 1
                            ? <>{fmtData(x.recebimentos[0].data)}<b style={{ display: 'block' }}>{x.recebimentos[0].valor == null ? 'sem preço' : fmtMoeda(x.recebimentos[0].valor, x.moeda)}</b></>
                            : <>{x.recebimentos.length} parcelas · {dataCurta(x.recebimentos[0].data)} → {dataCurta(x.recebimentos[x.recebimentos.length - 1].data)}<b style={{ display: 'block' }}>{fmtMoeda(x.a_receber, x.moeda)}</b></>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Bloco>

      {/* 6 resultado */}
      <Bloco n={6} cor="#1c211d" titulo="Resultado"
        nota={r ? `Simulação de ${fmtData(r.inicio)} a ${fmtData(r.fim)}, dia a dia, de segunda a domingo` : 'Preencha datas de colheita e a estimativa para simular'}>
        {r && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, marginBottom: 14 }}>
              <Resultado rotulo="Fim da colheita" valor={fmtData(r.fim_colheita)} nota={`${r.dias_colheita} dias colhendo · ${sc(r.colhido)}`} />
              <Resultado rotulo="Colhedora parada" valor={`${r.dias_parada} dias`} cor={r.dias_parada ? COR.vermelho : COR.verdeForte}
                nota={r.dias_parada ? `${sc(r.sc_parado)} que deixaram de ser colhidas no dia` : 'caminhão e armazém dão conta'} />
              <Resultado rotulo="Pico no armazém" valor={r.capacidade ? `${fmtNum((r.pico_estoque / r.capacidade) * 100, 0)}%` : '–'} nota={`${sc(r.pico_estoque)} de ${sc(r.capacidade)}`}
                cor={r.capacidade && r.pico_estoque / r.capacidade > 0.97 ? COR.vermelho : undefined} />
              <Resultado rotulo="Destino da colheita" valor={`${fmtNum(r.colhido ? (r.direto / r.colhido) * 100 : 0, 0)}% direto`} nota={`${sc(r.direto)} direto · ${sc(r.ao_armazem)} ao armazém`} />
              <Resultado rotulo="Contratos" valor={`${r.contratos_no_prazo} no prazo`} cor={r.contratos_atrasados + r.contratos_incompletos ? COR.vermelho : COR.verdeForte}
                nota={`${r.contratos_atrasados} atrasado(s) · ${r.contratos_incompletos} incompleto(s)`} />
              <Resultado rotulo="Sobra sem contrato" valor={sc(r.estoque_final + r.sem_destino + r.nao_colhido)}
                nota={r.sem_destino > 0 ? `${sc(r.sem_destino)} sem destino (armazém cheio)` : `${sc(r.estoque_final)} no armazém no fim`} cor={r.sem_destino > 0 ? COR.vermelho : undefined} />
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12, fontSize: 13 }}>
              <b>Gargalo nos dias de colheita:</b>
              {Object.entries(r.gargalos).sort((a, b) => b[1] - a[1]).map(([g, n]) => (
                <span key={g}>{etiqueta(GARGALO[g], `${GARGALO[g].nome} · ${n} d`, GARGALO[g].dica)}</span>
              ))}
            </div>

            <Recebimentos meses={sim.recebimentos_mes} />

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '18px 0 8px' }}>
              <div style={rotCaixa}>Linha do tempo</div>
              <select style={{ ...campo, width: 140 }} value={visao} onChange={(e) => setVisao(e.target.value)}>
                <option value="semanal">por semana</option>
                <option value="diaria">por dia</option>
              </select>
            </div>
            <Tabela linhas={visao === 'semanal' ? semanas(sim.dias) : sim.dias} capacidade={r.capacidade} semanal={visao === 'semanal'} />
          </>
        )}
      </Bloco>
    </>
  );
}

function Recebimentos({ meses }) {
  const lista = Object.keys(meses || {}).sort();
  if (!lista.length) return null;
  const moedas = [...new Set(lista.flatMap((m) => Object.keys(meses[m])))];
  return (
    <div style={{ ...caixa, marginBottom: 6 }}>
      <div style={rotCaixa}>Recebimento dos contratos por mês</div>
      <table style={s.tabela}>
        <thead><tr><th style={thT}>Mês</th>{moedas.map((m) => <th key={m} style={{ ...thT, ...s.num }}>{m}</th>)}</tr></thead>
        <tbody>
          {lista.map((m) => (
            <tr key={m}><td style={td}>{mesTxt(m)}</td>{moedas.map((x) => <td key={x} style={{ ...td, ...s.num }}>{meses[m][x] ? fmtMoeda(meses[m][x], x) : '–'}</td>)}</tr>
          ))}
          <tr><td style={{ ...td, fontWeight: 800 }}>Total</td>{moedas.map((x) => <td key={x} style={{ ...td, ...s.num, fontWeight: 800 }}>{fmtMoeda(lista.reduce((t, m) => t + (meses[m][x] || 0), 0), x)}</td>)}</tr>
        </tbody>
      </table>
    </div>
  );
}

/** Soma os dias por semana (segunda a domingo); estoque e gargalo do fim da semana / o mais frequente. */
function semanas(dias) {
  const out = [];
  for (const d of dias) {
    const dow = (new Date(`${d.data}T12:00:00Z`).getUTCDay() + 6) % 7;
    const seg = new Date(Date.parse(`${d.data}T12:00:00Z`) - dow * 864e5).toISOString().slice(0, 10);
    let w = out[out.length - 1];
    if (!w || w.data !== seg) { w = { data: seg, fim: d.data, potencial: 0, colhido: 0, ao_armazem: 0, direto: 0, expedido: 0, parado: 0, uso: 0, n: 0, g: {} }; out.push(w); }
    w.fim = d.data;
    for (const k of ['potencial', 'colhido', 'ao_armazem', 'direto', 'expedido', 'parado']) w[k] += d[k] || 0;
    w.uso += d.uso_caminhoes || 0; w.n += 1; w.estoque = d.estoque;
    if (d.gargalo) w.g[d.gargalo] = (w.g[d.gargalo] || 0) + 1;
  }
  return out.map((w) => ({ ...w, uso_caminhoes: w.n ? w.uso / w.n : 0, gargalo: Object.entries(w.g).sort((a, b) => b[1] - a[1])[0]?.[0] || null }));
}

function Tabela({ linhas, capacidade, semanal }) {
  return (
    <div style={{ overflowX: 'auto', maxHeight: 560, overflowY: 'auto' }}>
      <table style={s.tabela}>
        <thead style={{ position: 'sticky', top: 0, background: '#fff' }}><tr>
          <th style={thT}>{semanal ? 'Semana' : 'Dia'}</th>
          <th style={{ ...thT, ...s.num }}>Colhido</th>
          <th style={{ ...thT, ...s.num }} title="O que as colhedoras colheriam e não colheram por falta de caminhão ou destino">Parado</th>
          <th style={{ ...thT, ...s.num }}>Ao armazém</th>
          <th style={{ ...thT, ...s.num }}>Direto ao cliente</th>
          <th style={{ ...thT, ...s.num }}>Do armazém ao cliente</th>
          <th style={{ ...thT, ...s.num }}>Estoque no armazém</th>
          <th style={{ ...thT, ...s.num }}>Caminhões em uso</th>
          <th style={thT}>Gargalo</th>
        </tr></thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.data}>
              <td style={{ ...td, whiteSpace: 'nowrap' }}>{semanal ? `${dataCurta(l.data)} – ${dataCurta(l.fim)}` : fmtData(l.data)}</td>
              <td style={{ ...td, ...s.num }}>{sc(l.colhido)}</td>
              <td style={{ ...td, ...s.num, color: l.parado > 0.5 ? COR.vermelho : COR.suave }}>{l.parado > 0.5 ? sc(l.parado) : '–'}</td>
              <td style={{ ...td, ...s.num }}>{sc(l.ao_armazem)}</td>
              <td style={{ ...td, ...s.num }}>{sc(l.direto)}</td>
              <td style={{ ...td, ...s.num }}>{sc(l.expedido)}</td>
              <td style={{ ...td, ...s.num }}>{sc(l.estoque)}{capacidade ? <span style={{ display: 'block', fontSize: 11, color: COR.suave }}>{fmtNum(((l.estoque || 0) / capacidade) * 100, 0)}%</span> : null}</td>
              <td style={{ ...td, ...s.num }}>{fmtNum((l.uso_caminhoes || 0) * 100, 0)}%</td>
              <td style={td}>{l.gargalo ? etiqueta(GARGALO[l.gargalo], GARGALO[l.gargalo].nome, GARGALO[l.gargalo].dica) : <span style={{ color: COR.suave }}>–</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
