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
// tabela do dólar futuro: muitas colunas, menos espaço dos lados para caber sem rolar
const thF = { ...s.th, padding: '10px 7px' };
const tdF = { ...s.td, padding: '11px 7px' };
const hora = (txt) => (txt ? `${fmtData(txt.slice(0, 10))} ${txt.slice(11, 16)}` : '–');
/** Pontos da B3 (R$ por US$ 1.000) escritos como nas plataformas: 5.728,385. */
const pts = (v) => (v == null ? null : `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} pts`);
/** Preço do dólar futuro: R$ por US$ 1 em cima e, embaixo, o número da B3 em pontos. */
const Preco = ({ r, pts: p, forte = false }) => (r == null ? <span style={{ color: COR.suave }}>–</span> : (
  <span style={{ whiteSpace: 'nowrap' }}>
    <span style={{ fontWeight: forte ? 700 : 400 }}>{R(r)}</span>
    {p != null && <span style={{ display: 'block', fontSize: 11, color: COR.suave, marginTop: 1 }}>{pts(p)}</span>}
  </span>
));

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
          nota={c.erro ? `Indisponível: ${c.erro}` : c.guardada_em ? `Última leitura, às ${new Date(c.guardada_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} (fonte fora do ar agora)`
            : [textoVar(c.variacao_pct, 'no dia'), c.compra != null ? `compra ${R(c.compra)}` : null].filter(Boolean).join(' · ')}
          corNota={c.erro || c.guardada_em ? COR.vermelho : corVar(c.variacao_pct)} />
        <Kpi rotulo="Dólar PTAX (venda)" icone="dinheiro" valor={p0 ? R(p0.venda) : '–'}
          nota={p0 ? `Fechamento de ${fmtData(p0.dia)}${p0.variacao_pct != null ? ` · ${textoVar(p0.variacao_pct, 'sobre o anterior')}` : ''}` : `Indisponível: ${ptax.erro}`}
          corNota={p0 ? corVar(p0.variacao_pct) : COR.vermelho} />
        <Kpi rotulo={primeiro ? `Dólar futuro ${primeiro.simbolo} (${mesAno(primeiro.vencimento)})` : 'Dólar futuro'} icone="dinheiro"
          valor={primeiro ? R(primeiro.ultimo ?? primeiro.ajuste_anterior) : '–'}
          nota={!primeiro ? `Indisponível: ${f.erro}` : primeiro.ultimo == null ? 'Sem negócio hoje · último ajuste'
            : textoVar(primeiro.variacao_pct, 'sobre o ajuste anterior')}
          corNota={!primeiro ? COR.vermelho : corVar(primeiro.variacao_pct)} />
      </div>

      {!c.erro && (
        <Painel titulo="Dólar do dia" subtitulo={`Dólar comercial (${c.fonte || 'AwesomeAPI'}${c.compra == null ? ', preço único: sem compra e venda separadas' : ''}) · cotação de ${hora(c.hora)}${c.guardada_em ? ' · última leitura guardada: a fonte não respondeu agora' : ''}`}>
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

      <Painel titulo="Dólar futuro (B3 · BM&F)"
        subtitulo={f.erro ? null : `DOL por vencimento · ${hora(f.hora)} (atraso de ~15 min) · em R$ por US$ 1; embaixo, como vem da B3: pontos (R$ por US$ 1.000) ÷ 1.000`}
        acoes={futMeses.seletor}>
        {f.erro ? <div style={s.erro}>Dólar futuro indisponível: {f.erro}</div> : (
          <>
            <table style={s.tabela}>
              <thead><tr>
                <th style={thF}>Contrato</th>
                <th style={thF}>Vencimento</th>
                <th style={{ ...thF, ...s.num }} title="Último negócio do dia; sem negócio, o último ajuste">Cotação</th>
                <th style={{ ...thF, ...s.num }} title="Último negócio sobre o ajuste do pregão anterior">Variação</th>
                <th style={{ ...thF, ...s.num }} title="Preço de ajuste do pregão anterior (fechamento): é o que converte os contratos em US$ (sincronização)">Ajuste anterior</th>
                <th style={{ ...thF, ...s.num }}>Mínima</th>
                <th style={{ ...thF, ...s.num }}>Máxima</th>
                <th style={{ ...thF, ...s.num }} title="Melhor oferta de compra">Compra</th>
                <th style={{ ...thF, ...s.num }} title="Melhor oferta de venda">Venda</th>
                <th style={{ ...thF, ...s.num }} title="Cotação sobre o dólar comercial de agora">× comercial</th>
                <th style={{ ...thF, ...s.num }} title="Contratos negociados hoje">Negociados</th>
                <th style={{ ...thF, ...s.num }} title="Contratos em aberto">Em aberto</th>
              </tr></thead>
              <tbody>
                {mostrados.map((v) => {
                  const b = v.bruto || {};
                  const semNegocio = v.ultimo == null;
                  const preco = v.ultimo ?? v.ajuste_anterior;
                  const premio = base && preco ? ((preco / base - 1) * 100) : null;
                  return (
                    <tr key={v.simbolo}>
                      <td style={{ ...tdF, fontWeight: 700 }}>{v.simbolo}</td>
                      <td style={{ ...tdF, whiteSpace: 'nowrap' }}>{fmtData(v.vencimento)} <span style={{ color: COR.suave }}>· {mesAno(v.vencimento)}</span></td>
                      <td style={{ ...tdF, ...s.num }}>
                        <Preco r={preco} pts={semNegocio ? b.ajuste_anterior : b.ultimo} forte />
                        {semNegocio && <span style={{ display: 'block', fontSize: 11, color: COR.laranja, marginTop: 1 }}>sem negócio · último ajuste</span>}
                      </td>
                      <td style={{ ...tdF, ...s.num }}><Var v={v.variacao_pct} /></td>
                      <td style={{ ...tdF, ...s.num }}><Preco r={v.ajuste_anterior} pts={b.ajuste_anterior} /></td>
                      <td style={{ ...tdF, ...s.num }}>{R(v.minima)}</td>
                      <td style={{ ...tdF, ...s.num }}>{R(v.maxima)}</td>
                      <td style={{ ...tdF, ...s.num }}>{R(v.compra)}</td>
                      <td style={{ ...tdF, ...s.num }}>{R(v.venda)}</td>
                      <td style={{ ...tdF, ...s.num, color: COR.suave }}>{premio == null ? '–' : `${premio > 0 ? '+' : ''}${fmtNum(premio, 2)}%`}</td>
                      <td style={{ ...tdF, ...s.num }}>{v.contratos == null ? '–' : fmtNum(v.contratos, 0)}</td>
                      <td style={{ ...tdF, ...s.num }}>{v.em_aberto == null ? '–' : fmtNum(v.em_aberto, 0)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {mostrados[0]?.original && (
              <details style={{ marginTop: 14 }}>
                <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600, color: COR.verdeForte }}>
                  Ver o registro original da B3 ({mostrados[0].simbolo})
                </summary>
                <pre style={{ background: COR.fundo, border: `1px solid ${COR.borda}`, borderRadius: 10, padding: 14, fontSize: 12, overflowX: 'auto', margin: '10px 0 0' }}>
                  {JSON.stringify(mostrados[0].original, null, 2)}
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
