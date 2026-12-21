import React, { useCallback, useEffect, useState } from 'react';
import { pedir, fmtData, fmtNum, s, COR } from '../comum';
import { Kpi, Painel, SeletorMultiplo } from '../ui';

/**
 * Contratos › aba "Cotação do dólar": dólar comercial do momento (AwesomeAPI), PTAX dos últimos dias (Banco Central)
 * e a curva do dólar futuro (DOL, B3, com atraso de cerca de 15 minutos). Atualiza sozinha a cada minuto.
 */

const R = (v) => (v == null ? '–' : `R$ ${fmtNum(v, 4)}`);
const corVar = (v) => (v == null || v === 0 ? COR.suave : v > 0 ? COR.verdeForte : COR.vermelho);
const Var = ({ v }) => (v == null ? <span style={{ color: COR.suave }}>–</span>
  : <span style={{ color: corVar(v), fontWeight: 600 }}>{v > 0 ? '▲ +' : v < 0 ? '▼ ' : ''}{fmtNum(v, 2)}%</span>);
const textoVar = (v, base) => (v == null ? null : `${v > 0 ? '▲ +' : v < 0 ? '▼ ' : ''}${fmtNum(v, 2)}% ${base}`);
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const mesAno = (iso) => `${MESES[Number(iso.slice(5, 7)) - 1]}/${iso.slice(2, 4)}`;
const hora = (txt) => (txt ? `${fmtData(txt.slice(0, 10))} ${txt.slice(11, 16)}` : '–');
/** Número como a B3 manda (ponto decimal, sem separador de milhar): 5666.417. */
const cru = (v) => (v == null ? '–' : String(v));

/**
 * Meses visíveis de um quadro, guardados neste navegador (por quadro). Guardado o mês (DOLF27), e não a posição:
 * quando um vencimento passa, ele some e os demais continuam marcados. Sem nada guardado: os 12 primeiros.
 * Nenhum marcado = todos.
 */
function useMeses(chave, venc) {
  const [marcados, setMarcados] = useState(() => {
    try { const v = JSON.parse(localStorage.getItem(chave)); return Array.isArray(v) ? v : null; } catch { return null; }
  });
  const padrao = venc.slice(0, 12).map((v) => v.simbolo);
  const existe = new Set(venc.map((v) => v.simbolo));
  const guardados = (marcados ?? padrao).filter((x) => existe.has(x));
  // tudo o que estava guardado já venceu: volta aos 12 primeiros (escolha vazia de propósito continua = todos)
  const lista = marcados?.length && !guardados.length ? padrao : guardados;
  const mudar = (novos) => { setMarcados(novos); try { localStorage.setItem(chave, JSON.stringify(novos)); } catch { /* sem localStorage */ } };
  const visiveis = lista.length ? venc.filter((v) => lista.includes(v.simbolo)) : venc;
  const seletor = venc.length > 0 && (
    <div style={{ minWidth: 220 }}>
      <SeletorMultiplo rotulo="Meses visíveis" plural="meses" todos="Todos os meses" marcadas={lista} aoMudar={mudar}
        opcoes={venc.map((v) => ({ id: v.simbolo, nome: `${mesAno(v.vencimento)} · ${v.simbolo}`, detalhe: `vence ${fmtData(v.vencimento)}` }))} />
    </div>
  );
  return { visiveis, seletor };
}

export default function CotacaoDolar() {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try { setDados(await pedir('/contratos/dolar')); setErro(''); } catch (e) { setErro(e.message); } finally { setCarregando(false); }
  }, []);
  useEffect(() => {
    carregar();
    const t = setInterval(() => { if (!document.hidden) carregar(); }, 60e3);
    return () => clearInterval(t);
  }, [carregar]);

  // antes dos retornos abaixo: hooks sempre na mesma ordem
  const vencHook = dados && !dados.futuro?.erro ? dados.futuro.vencimentos : [];
  const futMeses = useMeses('dolar.meses.futuro', vencHook);
  const bmfMeses = useMeses('dolar.meses.bmf', vencHook);

  if (erro && !dados) return <div style={s.erro}>Não foi possível buscar a cotação do dólar: {erro}</div>;
  if (!dados) return <div style={s.aviso}>Buscando a cotação do dólar…</div>;

  const { comercial: c, futuro: f, ptax } = dados;
  const venc = f.erro ? [] : f.vencimentos;
  const primeiro = venc[0];
  const p0 = Array.isArray(ptax) ? ptax[0] : null;
  const base = c.erro ? null : c.venda;
  const mostrados = futMeses.visiveis;

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', margin: '0 0 14px' }}>
        <div style={s.aviso}>
          Atualiza sozinha a cada minuto · consultado em {new Date(dados.consultado_em).toLocaleTimeString('pt-BR')}
          {erro ? ` · última tentativa falhou: ${erro}` : ''}
        </div>
        <button type="button" style={s.botaoSec} onClick={carregar} disabled={carregando}>
          {carregando ? 'Atualizando…' : 'Atualizar agora'}
        </button>
      </div>

      <div style={s.cartoes}>
        <Kpi rotulo="Dólar comercial (venda)" icone="dinheiro" valor={c.erro ? '–' : R(c.venda)}
          nota={c.erro ? `Indisponível: ${c.erro}` : `${textoVar(c.variacao_pct, 'no dia')} · compra ${R(c.compra)}`}
          corNota={c.erro ? COR.vermelho : corVar(c.variacao_pct)} />
        <Kpi rotulo="Dólar PTAX (venda)" icone="dinheiro" valor={p0 ? R(p0.venda) : '–'}
          nota={p0 ? `Fechamento de ${fmtData(p0.dia)}${p0.variacao_pct != null ? ` · ${textoVar(p0.variacao_pct, 'sobre o anterior')}` : ''}` : `Indisponível: ${ptax.erro}`}
          corNota={p0 ? corVar(p0.variacao_pct) : COR.vermelho} />
        <Kpi rotulo={primeiro ? `Dólar futuro ${primeiro.simbolo} (${mesAno(primeiro.vencimento)})` : 'Dólar futuro'} icone="dinheiro"
          valor={primeiro ? R(primeiro.ultimo ?? primeiro.ajuste_anterior) : '–'}
          nota={!primeiro ? `Indisponível: ${f.erro}` : primeiro.ultimo == null ? 'Sem negócio hoje · ajuste do pregão anterior'
            : textoVar(primeiro.variacao_pct, 'sobre o ajuste anterior')}
          corNota={!primeiro ? COR.vermelho : corVar(primeiro.variacao_pct)} />
      </div>

      {!c.erro && (
        <Painel titulo="Dólar do dia" subtitulo={`Dólar comercial (AwesomeAPI) · cotação de ${hora(c.hora)}`}>
          <table style={s.tabela}>
            <thead><tr>
              {['Compra', 'Venda', 'Mínima do dia', 'Máxima do dia', 'Variação (R$)', 'Variação (%)'].map((h) => <th key={h} style={{ ...s.th, ...s.num }}>{h}</th>)}
            </tr></thead>
            <tbody><tr>
              <td style={{ ...s.td, ...s.num }}>{R(c.compra)}</td>
              <td style={{ ...s.td, ...s.num, fontWeight: 700 }}>{R(c.venda)}</td>
              <td style={{ ...s.td, ...s.num }}>{R(c.minima)}</td>
              <td style={{ ...s.td, ...s.num }}>{R(c.maxima)}</td>
              <td style={{ ...s.td, ...s.num, color: corVar(c.variacao) }}>{c.variacao == null ? '–' : `${c.variacao > 0 ? '+' : ''}${fmtNum(c.variacao, 4)}`}</td>
              <td style={{ ...s.td, ...s.num }}><Var v={c.variacao_pct} /></td>
            </tr></tbody>
          </table>
        </Painel>
      )}

      <Painel titulo="Dólar futuro (B3)"
        subtitulo={f.erro ? null : `Contratos DOL por vencimento, em R$ por US$ 1 · B3 com atraso de cerca de 15 minutos · ${hora(f.hora)}`}
        acoes={futMeses.seletor}>
        {f.erro ? <div style={s.erro}>Dólar futuro indisponível: {f.erro}</div> : (
          <table style={s.tabela}>
            <thead><tr>
              <th style={s.th}>Contrato</th>
              <th style={s.th}>Vencimento</th>
              <th style={{ ...s.th, ...s.num }} title="Último negócio do dia">Último</th>
              <th style={{ ...s.th, ...s.num }} title="Variação do último negócio sobre o ajuste do pregão anterior">Variação</th>
              <th style={{ ...s.th, ...s.num }} title="Preço de ajuste do pregão anterior: é o que converte os contratos em US$ (sincronização)">Ajuste anterior</th>
              <th style={{ ...s.th, ...s.num }}>Mínima</th>
              <th style={{ ...s.th, ...s.num }}>Máxima</th>
              <th style={{ ...s.th, ...s.num }} title="Último (ou ajuste, sem negócio) sobre o dólar comercial de agora">Sobre o comercial</th>
              <th style={{ ...s.th, ...s.num }} title="Contratos negociados hoje">Negociados</th>
              <th style={{ ...s.th, ...s.num }} title="Contratos em aberto">Em aberto</th>
            </tr></thead>
            <tbody>
              {mostrados.map((v) => {
                const preco = v.ultimo ?? v.ajuste_anterior;
                const premio = base && preco ? ((preco / base - 1) * 100) : null;
                return (
                  <tr key={v.simbolo}>
                    <td style={{ ...s.td, fontWeight: 700 }}>{v.simbolo}</td>
                    <td style={{ ...s.td, whiteSpace: 'nowrap' }}>{fmtData(v.vencimento)} <span style={{ color: COR.suave }}>· {mesAno(v.vencimento)}</span></td>
                    <td style={{ ...s.td, ...s.num, fontWeight: 700 }}>{v.ultimo == null ? <span style={{ color: COR.suave, fontWeight: 400 }}>sem negócio</span> : R(v.ultimo)}</td>
                    <td style={{ ...s.td, ...s.num }}><Var v={v.variacao_pct} /></td>
                    <td style={{ ...s.td, ...s.num }}>{R(v.ajuste_anterior)}</td>
                    <td style={{ ...s.td, ...s.num }}>{R(v.minima)}</td>
                    <td style={{ ...s.td, ...s.num }}>{R(v.maxima)}</td>
                    <td style={{ ...s.td, ...s.num, color: COR.suave }}>{premio == null ? '–' : `${premio > 0 ? '+' : ''}${fmtNum(premio, 2)}%`}</td>
                    <td style={{ ...s.td, ...s.num }}>{v.contratos == null ? '–' : fmtNum(v.contratos, 0)}</td>
                    <td style={{ ...s.td, ...s.num }}>{v.em_aberto == null ? '–' : fmtNum(v.em_aberto, 0)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Painel>

      <Painel titulo="Dólar BMF (como vem da B3)"
        subtitulo={f.erro ? null : 'A B3 cota o DOL em pontos: reais por US$ 1.000 (um contrato é de US$ 50.000). O valor em R$ por US$ 1 é o número da B3 ÷ 1.000.'}
        acoes={bmfMeses.seletor}>
        {f.erro ? <div style={s.erro}>Dólar BMF indisponível: {f.erro}</div> : (
          <>
            <table style={s.tabela}>
              <thead><tr>
                <th style={s.th}>Contrato</th>
                <th style={s.th}>Vencimento</th>
                <th style={{ ...s.th, ...s.num }} title="curPrc: último negócio, como vem da B3">Último (B3)</th>
                <th style={{ ...s.th, ...s.num }}>÷ 1.000</th>
                <th style={{ ...s.th, ...s.num }} title="prvsDayAdjstmntPric: ajuste do pregão anterior, como vem da B3">Ajuste anterior (B3)</th>
                <th style={{ ...s.th, ...s.num }}>÷ 1.000</th>
                <th style={{ ...s.th, ...s.num }} title="minPric / maxPric, como vêm da B3">Mínima / máxima (B3)</th>
                <th style={{ ...s.th, ...s.num }} title="buyOffer / sellOffer: melhor oferta de compra e de venda, como vêm da B3">Compra / venda (B3)</th>
                <th style={{ ...s.th, ...s.num }} title="bottomLmtPric / topLmtPric: limites de oscilação do dia, como vêm da B3">Limites do dia (B3)</th>
              </tr></thead>
              <tbody>
                {bmfMeses.visiveis.map((v) => {
                  const b = v.bruto || {};
                  const mono = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13 };
                  return (
                    <tr key={v.simbolo}>
                      <td style={{ ...s.td, fontWeight: 700 }}>{v.simbolo}</td>
                      <td style={{ ...s.td, whiteSpace: 'nowrap' }}>{fmtData(v.vencimento)} <span style={{ color: COR.suave }}>· {mesAno(v.vencimento)}</span></td>
                      <td style={{ ...s.td, ...s.num, ...mono }}>{b.ultimo == null ? <span style={{ color: COR.suave }}>sem negócio</span> : cru(b.ultimo)}</td>
                      <td style={{ ...s.td, ...s.num, fontWeight: 700 }}>{R(v.ultimo)}</td>
                      <td style={{ ...s.td, ...s.num, ...mono }}>{cru(b.ajuste_anterior)}</td>
                      <td style={{ ...s.td, ...s.num, fontWeight: 700 }}>{R(v.ajuste_anterior)}</td>
                      <td style={{ ...s.td, ...s.num, ...mono }}>{cru(b.minima)} / {cru(b.maxima)}</td>
                      <td style={{ ...s.td, ...s.num, ...mono }}>{cru(b.compra)} / {cru(b.venda)}</td>
                      <td style={{ ...s.td, ...s.num, ...mono, color: COR.suave }}>{cru(b.limite_inferior)} / {cru(b.limite_superior)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {bmfMeses.visiveis[0]?.original && (
              <details style={{ marginTop: 14 }}>
                <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600, color: COR.verdeForte }}>
                  Ver o registro original da B3 ({bmfMeses.visiveis[0].simbolo})
                </summary>
                <pre style={{ background: COR.fundo, border: `1px solid ${COR.borda}`, borderRadius: 10, padding: 14, fontSize: 12, overflowX: 'auto', margin: '10px 0 0' }}>
                  {JSON.stringify(bmfMeses.visiveis[0].original, null, 2)}
                </pre>
              </details>
            )}
          </>
        )}
      </Painel>

      <Painel titulo="PTAX (Banco Central)" subtitulo="Fechamento dos últimos dias úteis, em R$ por US$ 1">
        {!Array.isArray(ptax) ? <div style={s.erro}>PTAX indisponível: {ptax.erro}</div> : (
          <table style={s.tabela}>
            <thead><tr>
              <th style={s.th}>Dia</th>
              <th style={{ ...s.th, ...s.num }}>Compra</th>
              <th style={{ ...s.th, ...s.num }}>Venda</th>
              <th style={{ ...s.th, ...s.num }} title="Venda sobre a venda do dia útil anterior">Variação</th>
              <th style={{ ...s.th, ...s.num }}>Divulgada às</th>
            </tr></thead>
            <tbody>
              {ptax.map((d) => (
                <tr key={d.dia}>
                  <td style={s.td}>{fmtData(d.dia)}</td>
                  <td style={{ ...s.td, ...s.num }}>{R(d.compra)}</td>
                  <td style={{ ...s.td, ...s.num, fontWeight: 700 }}>{R(d.venda)}</td>
                  <td style={{ ...s.td, ...s.num }}><Var v={d.variacao_pct} /></td>
                  <td style={{ ...s.td, ...s.num, color: COR.suave }}>{d.hora}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Painel>
    </>
  );
}
