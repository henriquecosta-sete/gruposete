import React, { useCallback, useEffect, useRef, useState } from 'react';
import { pedir, fmtArea, fmtData, fmtHora, fmtNum, s, COR } from '../comum';
import { Janela } from '../suprimentos/base';
import { Painel, Filtravel, FaixaFiltro } from '../ui';

/**
 * Gestão à vista da colheita: raio-x de quanto já foi colhido, por cultura e por variedade.
 * A área colhida é informada pelo gestor, talhão a talhão (a SSCrop não tem esse dado); produção e cargas vêm
 * da SSCrop.
 */

// Colhido em verde sólido; a colher em neutro pontilhado: lê-se por claridade e textura, não só pela cor.
const CORES = {
  colhido: '#3c8f25',
  aColher: '#eef1ee',
  pontos: '#b8c2b8',
  barra: '#d9a066',
  media: '#8a5a2b',
};
const PONTILHADO = {
  backgroundColor: CORES.aColher,
  backgroundImage: `radial-gradient(${CORES.pontos} 1px, transparent 1.3px)`,
  backgroundSize: '6px 6px',
};
const ROTULO_SITUACAO = {
  colhido: { texto: 'Colhido', fundo: COR.verdeClaro, cor: COR.verdeForte },
  'em colheita': { texto: 'Em colheita', fundo: '#fff1dc', cor: '#9a5800' },
  'nao iniciado': { texto: 'Não iniciado', fundo: COR.trilha, cor: COR.suave },
};

const rotulo = { ...s.cartaoRotulo, fontSize: 11 };
const valorGrande = { fontSize: 26, fontWeight: 800, fontVariantNumeric: 'tabular-nums', marginTop: 4 };
const tl = (n) => `${n} ${n === 1 ? 'talhão' : 'talhões'}`;

function Rosca({ pct, tamanho = 120 }) {
  const r = tamanho / 2 - 9;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, pct || 0));
  return (
    <svg width={tamanho} height={tamanho} viewBox={`0 0 ${tamanho} ${tamanho}`} role="img" aria-label={`${fmtNum(v, 0)}% colhido`}>
      <circle cx={tamanho / 2} cy={tamanho / 2} r={r} fill="none" stroke={COR.trilha} strokeWidth="14" />
      {v > 0 && (
        <circle cx={tamanho / 2} cy={tamanho / 2} r={r} fill="none" stroke={CORES.colhido} strokeWidth="14"
          strokeDasharray={`${(v / 100) * c} ${c}`} strokeLinecap={v >= 100 ? 'butt' : 'round'}
          transform={`rotate(-90 ${tamanho / 2} ${tamanho / 2})`} />
      )}
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" style={{ fontSize: 22, fontWeight: 800, fill: COR.texto }}>
        {fmtNum(v, 0)}%
      </text>
    </svg>
  );
}

/** Barra colhido | a colher, com 2px de respiro entre os trechos. */
function BarraColheita({ colhido, total, altura = 16 }) {
  if (!total) return <div style={{ ...PONTILHADO, height: altura, borderRadius: 4 }} />;
  const c = Math.min(colhido || 0, total);
  const resto = total - c;
  const dica = `Colhido: ${fmtArea(c)} ha (${fmtNum((c / total) * 100, 0)}%) · a colher: ${fmtArea(resto)} ha`;
  return (
    <div style={{ display: 'flex', gap: c > 0 && resto > 0.005 ? 2 : 0, height: altura }} title={dica}>
      {c > 0 && <div style={{ background: CORES.colhido, flexGrow: c, flexBasis: 0, minWidth: 3, borderRadius: resto > 0.005 ? '4px 0 0 4px' : 4 }} />}
      {resto > 0.005 && <div style={{ ...PONTILHADO, flexGrow: resto, flexBasis: 0, minWidth: 3, borderRadius: c > 0 ? '0 4px 4px 0' : 4 }} />}
    </div>
  );
}

function Legenda() {
  const item = (estilo, texto) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <span style={{ width: 14, height: 14, borderRadius: 3, ...estilo }} />{texto}
    </span>
  );
  return (
    <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', fontSize: 13, color: COR.suave }}>
      {item({ background: CORES.colhido }, 'colhido')}
      {item(PONTILHADO, 'a colher')}
    </div>
  );
}

function Pequeno({ titulo, valor, sufixo }) {
  return (
    <div>
      <div style={rotulo}>{titulo}</div>
      <div style={{ fontSize: 20, fontWeight: 800, fontVariantNumeric: 'tabular-nums', marginTop: 4 }}>
        {valor}{sufixo && <span style={{ fontSize: 13, fontWeight: 500, color: COR.suave }}> {sufixo}</span>}
      </div>
    </div>
  );
}

/** Um cartão por cultura: andamento (rosca + barra) | produtividade | produção, cargas e peso médio. */
function CartaoCultura({ g }) {
  const safras = g.safras.length ? g.safras.join(' + ') : '';
  const terminou = g.colhido > 0 && g.a_colher <= 0.005;
  const aIniciar = g.talhoes - g.talhoes_concluidos - g.talhoes_em_colheita;
  const partes = [
    `${g.talhoes_concluidos} de ${tl(g.talhoes)} ${g.talhoes_concluidos === 1 ? 'concluído' : 'concluídos'}`,
    g.talhoes_em_colheita > 0 && `${g.talhoes_em_colheita} em colheita`,
    aIniciar > 0 && `${aIniciar} a iniciar`,
  ].filter(Boolean);
  return (
    <section style={{ ...s.painel, padding: '24px 28px' }}>
      <h2 style={{ ...s.secao, fontSize: 20, marginBottom: 20 }}>
        {g.cultura}{safras && <span style={{ color: COR.suave, fontWeight: 600 }}> · {safras}</span>}
      </h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 1.3fr) minmax(220px, 1fr) minmax(220px, 1fr)', gap: 32, alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 22, alignItems: 'center' }}>
          <Rosca pct={g.pct_colhido} tamanho={112} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={rotulo}>{terminou ? 'Colheita concluída' : 'Colhido'}</div>
            <div style={{ ...valorGrande, fontSize: 24 }}>
              {fmtArea(g.colhido)}<span style={{ fontSize: 14, fontWeight: 500, color: COR.suave }}> de {fmtArea(g.plantado)} ha</span>
            </div>
            <div style={{ marginTop: 10 }}><BarraColheita colhido={g.colhido} total={g.plantado} altura={12} /></div>
            <div style={{ ...s.aviso, marginTop: 8 }}>
              {!terminou && g.a_colher > 0 && <><strong style={{ color: COR.texto }}>{fmtArea(g.a_colher)} ha</strong> a colher · </>}
              {partes.join(' · ')}
            </div>
          </div>
        </div>
        <div style={{ borderLeft: `4px solid ${CORES.barra}`, paddingLeft: 22 }}>
          <div style={rotulo}>Produtividade</div>
          <div style={{ ...valorGrande, fontSize: 34 }}>
            {g.produtividade == null ? '–' : fmtNum(g.produtividade, 2)}
            <span style={{ fontSize: 15, fontWeight: 500, color: COR.suave }}> {g.unidade}/ha</span>
          </div>
          <div style={{ ...s.aviso, marginTop: 2 }}>
            {g.produtividade == null ? 'informe a área colhida dos talhões' : 'produção ÷ área colhida (média ponderada)'}
            {g.produtividade_concluidos != null && g.talhoes_concluidos < g.talhoes && g.colhido > g.colhido_concluidos + 0.005 && (
              <><br />talhões concluídos: {fmtNum(g.produtividade_concluidos, 1)} {g.unidade}/ha</>
            )}
          </div>
          {g.talhoes_sem_area > 0 && (
            <div style={{ color: COR.laranja, fontSize: 12, fontWeight: 600, marginTop: 6 }}>
              ⚠ {tl(g.talhoes_sem_area)} com carga sem área colhida informada (fora da produtividade)
            </div>
          )}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px 20px' }}>
          <div style={{ gridColumn: '1 / -1' }}>
            <Pequeno titulo="Produção" valor={fmtNum(g.producao_unidades, 0)} sufixo={`${g.unidade} · ${fmtNum(g.producao_kg / 1000, 1)} t`} />
          </div>
          <Pequeno titulo="Cargas" valor={fmtNum(g.cargas, 0)} />
          <Pequeno titulo="Peso médio" valor={g.peso_medio_carga == null ? '–' : fmtNum(g.peso_medio_carga, 0)} sufixo="kg/carga" />
        </div>
      </div>
    </section>
  );
}

/** Produtividade por variedade, com a média ponderada da cultura no meio do ranking. */
function ProdutividadeVariedades({ cultura, variedades, filtro = {}, aoFiltrar }) {
  const linhas = variedades.filter((v) => v.produtividade != null);
  const sem = variedades.filter((v) => v.produtividade == null);
  const itens = linhas.map((v) => ({ ...v, tipo: 'var' }));
  if (cultura.produtividade != null) itens.push({ variedade: 'Média', produtividade: cultura.produtividade, tipo: 'media', colhido: cultura.colhido });
  itens.sort((a, b) => b.produtividade - a.produtividade);
  const maximo = Math.max(...itens.map((i) => i.produtividade), 1);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 260px) 1fr 220px', gap: '10px 16px', alignItems: 'center' }}>
      {itens.map((i) => (
        <React.Fragment key={i.variedade}>
          <div style={{ textAlign: 'right', fontWeight: i.tipo === 'media' ? 800 : 600, fontSize: 14 }}>
            {i.tipo === 'var'
              ? <Filtravel ativo={filtro.variedade === i.variedade} titulo={`Filtrar a gestão à vista pela variedade ${i.variedade}`}
                  aoClicar={aoFiltrar && (() => aoFiltrar({ variedade: i.variedade }))}>{i.variedade}</Filtravel>
              : i.variedade}
          </div>
          <div title={`${i.variedade}: ${fmtNum(i.produtividade, 2)} ${cultura.unidade}/ha em ${fmtArea(i.colhido)} ha colhidos${i.tipo === 'var' && aoFiltrar ? ' · clique para filtrar' : ''}`}
            onClick={i.tipo === 'var' && aoFiltrar ? () => aoFiltrar({ variedade: i.variedade }) : undefined}
            style={{ height: 22, display: 'flex', alignItems: 'center', cursor: i.tipo === 'var' && aoFiltrar ? 'pointer' : 'default',
              opacity: filtro.variedade && i.tipo === 'var' && filtro.variedade !== i.variedade ? 0.5 : 1 }}>
            <div style={{ width: `${(i.produtividade / maximo) * 100}%`, height: 22, background: i.tipo === 'media' ? CORES.media : CORES.barra,
              borderRadius: '0 4px 4px 0' }} />
          </div>
          <div style={{ fontSize: 14, fontVariantNumeric: 'tabular-nums' }}>
            <strong>{fmtNum(i.produtividade, 2)} {cultura.unidade}/ha</strong>
            <span style={{ color: COR.suave }}> · {fmtArea(i.colhido)} ha colhidos</span>
          </div>
        </React.Fragment>
      ))}
      {sem.map((v) => (
        <React.Fragment key={v.variedade}>
          <div style={{ textAlign: 'right', fontWeight: 600, fontSize: 14, color: COR.suave }}>
            <Filtravel ativo={filtro.variedade === v.variedade} titulo={`Filtrar a gestão à vista pela variedade ${v.variedade}`}
              aoClicar={aoFiltrar && (() => aoFiltrar({ variedade: v.variedade }))}>{v.variedade}</Filtravel>
          </div>
          <div />
          <div style={{ fontSize: 13, color: COR.suave }}>– sem área colhida</div>
        </React.Fragment>
      ))}
    </div>
  );
}

function ComparativoVariedades({ variedades, filtro = {}, aoFiltrar }) {
  const linhas = [...variedades].sort((a, b) => b.pct_colhido - a.pct_colhido || b.plantado - a.plantado);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 260px) 1fr 220px', gap: '12px 16px', alignItems: 'center' }}>
      {linhas.map((v) => (
        <React.Fragment key={v.variedade}>
          <div style={{ textAlign: 'right', fontWeight: 600, fontSize: 14 }}>
            <Filtravel ativo={filtro.variedade === v.variedade} titulo={`Filtrar a gestão à vista pela variedade ${v.variedade}`}
              aoClicar={aoFiltrar && (() => aoFiltrar({ variedade: v.variedade }))}>{v.variedade}</Filtravel>
          </div>
          <div onClick={aoFiltrar ? () => aoFiltrar({ variedade: v.variedade }) : undefined}
            style={{ cursor: aoFiltrar ? 'pointer' : 'default' }}>
            <BarraColheita colhido={v.colhido} total={v.plantado} altura={20} />
          </div>
          <div style={{ fontSize: 14, fontVariantNumeric: 'tabular-nums' }}>
            <strong>{fmtNum(v.pct_colhido, 0)}%</strong>
            <span style={{ color: COR.suave }}> · {fmtArea(v.colhido)} / {fmtArea(v.plantado)} ha</span>
          </div>
        </React.Fragment>
      ))}
    </div>
  );
}

/** Texto "64,06" / "1.234,5" / "64.06" → número (null se vazio; NaN se inválido). */
const lerHa = (bruto) => {
  const s0 = String(bruto).trim();
  if (s0 === '') return null;
  return Number(s0.includes(',') ? s0.replace(/\./g, '').replace(',', '.') : s0);
};
const hojeISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

/**
 * Janela do apontamento diário: data da colheita e hectares; a lista dos já lançados (com excluir) e o total, que é a
 * área colhida do talhão. Na primeira vez, a área já digitada no campo entra como "informado antes".
 */
function JanelaApontamentos({ t, aoFechar, aoMudar }) {
  const [lista, setLista] = useState(null);
  const [data, setData] = useState(hojeISO());
  const [ha, setHa] = useState('');
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const total = lista ? lista.reduce((s0, a) => s0 + a.area, 0) : null;
  useEffect(() => {
    pedir(`/talhoes/${t.talhao_id}/apontamentos`).then((d) => setLista(d.apontamentos)).catch((e) => setErro(e.message));
  }, [t.talhao_id]);
  const incluir = async (e) => {
    e.preventDefault();
    const area = lerHa(ha);
    if (!data) { setErro('Informe a data da colheita.'); return; }
    if (!(area > 0)) { setErro('Informe os hectares colhidos.'); return; }
    setOcupado(true); setErro('');
    try {
      const r = await pedir(`/talhoes/${t.talhao_id}/apontamentos`, { method: 'POST', body: JSON.stringify({ data, area, area_talhao: t.area }) });
      setLista(r.apontamentos); setHa(''); aoMudar();
    } catch (x) { setErro(x.message); } finally { setOcupado(false); }
  };
  const excluir = async (a) => {
    if (!window.confirm(`Excluir o apontamento de ${fmtData(a.data)} (${fmtArea(a.area)} ha)?`)) return;
    setOcupado(true); setErro('');
    try {
      const r = await pedir(`/talhoes/${t.talhao_id}/apontamentos/${encodeURIComponent(a.id)}?area_talhao=${t.area}`, { method: 'DELETE', body: '{}' });
      setLista(r.apontamentos); aoMudar();
    } catch (x) { setErro(x.message); } finally { setOcupado(false); }
  };
  const restante = total != null ? Math.max(t.area - total, 0) : null;
  return (
    <Janela titulo={`Apontamento da colheita · ${t.talhao}`} largura={560} aoFechar={aoFechar}
      subtitulo={`${t.variedades.join(' / ') || 'sem variedade'} · ${fmtArea(t.area)} ha plantados`}>
      <form onSubmit={incluir} style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 14 }}>
        <label style={{ fontSize: 12, color: COR.suave }}>Data da colheita
          <input type="date" value={data} max={hojeISO()} onChange={(e) => setData(e.target.value)} style={{ ...s.select, display: 'block', height: 36, marginTop: 4 }} />
        </label>
        <label style={{ fontSize: 12, color: COR.suave }}>Hectares colhidos
          <input type="text" inputMode="decimal" value={ha} placeholder="0,00" autoFocus onChange={(e) => setHa(e.target.value)}
            style={{ ...s.select, display: 'block', width: 120, height: 36, marginTop: 4, textAlign: 'right' }} />
        </label>
        <button type="submit" disabled={ocupado} style={{ ...s.botao, height: 36 }}>{ocupado ? '…' : 'Adicionar'}</button>
      </form>
      {erro && <div style={{ ...s.erro, marginBottom: 10 }}>{erro}</div>}
      {!lista ? <div style={s.aviso}>Carregando…</div> : (
        <table style={s.tabela}>
          <thead>
            <tr><th style={s.th}>Data</th><th style={{ ...s.th, ...s.num }}>Hectares</th><th style={s.th}>Lançado por</th><th style={s.th} /></tr>
          </thead>
          <tbody>
            {lista.map((a) => (
              <tr key={a.id}>
                <td style={s.td}>{fmtData(a.data)}{a.observacao && <div style={{ fontSize: 11, color: COR.suave }}>{a.observacao}</div>}</td>
                <td style={{ ...s.td, ...s.num }}>{fmtArea(a.area)}</td>
                <td style={{ ...s.td, fontSize: 12, color: COR.suave }}>{a.criado_por || '–'}</td>
                <td style={{ ...s.td, textAlign: 'right' }}>
                  <button type="button" disabled={ocupado} onClick={() => excluir(a)} title="Excluir este apontamento"
                    style={{ border: 'none', background: 'none', color: COR.vermelho, cursor: 'pointer', fontSize: 12 }}>Excluir</button>
                </td>
              </tr>
            ))}
            {lista.length === 0 && <tr><td style={s.td} colSpan={4}>Nenhum apontamento ainda.</td></tr>}
          </tbody>
          <tfoot>
            <tr>
              <td style={{ ...s.td, fontWeight: 700 }}>Total colhido</td>
              <td style={{ ...s.td, ...s.num, fontWeight: 700 }}>{fmtArea(total)}</td>
              <td style={{ ...s.td, fontSize: 12, color: COR.suave }} colSpan={2}>{restante > 0.005 ? `faltam ${fmtArea(restante)} ha` : 'área do talhão completa'}</td>
            </tr>
          </tfoot>
        </table>
      )}
    </Janela>
  );
}

/** Campo da área colhida: grava ao sair do campo ou com Enter. Atingir a área do talhão conclui. Com apontamentos, mostra a soma. */
function CampoArea({ t, aoSalvar, salvando, aoRecarregar }) {
  const inicial = t.concluido ? t.area : (t.area_informada ?? '');
  const [valor, setValor] = useState(inicial === '' ? '' : String(inicial).replace('.', ','));
  useEffect(() => { setValor(inicial === '' ? '' : String(inicial).replace('.', ',')); }, [inicial]);
  const gravar = () => {
    const bruto = String(valor).trim();
    // "1.234,5" ou "64,06" (vírgula decimal) e também "64.06" (ponto decimal).
    const texto = bruto.includes(',') ? bruto.replace(/\./g, '').replace(',', '.') : bruto;
    const area = texto === '' ? null : Number(texto);
    if (area != null && (!Number.isFinite(area) || area < 0)) { setValor(inicial === '' ? '' : String(inicial)); return; }
    const atual = t.concluido ? t.area : t.area_informada;
    if ((area ?? null) === (atual ?? null)) return;
    aoSalvar(t, { area_colhida: area, concluido: area != null && area >= t.area - 0.005 });
  };
  const [janela, setJanela] = useState(false);
  const somados = t.apontamentos > 0;
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      <input type="text" inputMode="decimal" value={somados ? fmtArea(t.area_informada) : valor} disabled={salvando} readOnly={somados}
        aria-label={`Área colhida de ${t.talhao}`} title={somados ? `Soma de ${t.apontamentos} apontamento(s): clique para ver ou lançar` : undefined}
        placeholder="0,00" onChange={(e) => setValor(e.target.value)} onBlur={somados ? undefined : gravar}
        onClick={somados ? () => setJanela(true) : undefined}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        style={{ ...s.select, width: 86, height: 34, lineHeight: '32px', padding: '0 8px', textAlign: 'right', fontVariantNumeric: 'tabular-nums',
          ...(somados ? { background: '#f3f7f1', cursor: 'pointer' } : {}) }} />
      <button type="button" disabled={salvando} onClick={() => setJanela(true)} aria-label={`Apontamento diário de ${t.talhao}`}
        title="Apontamento diário: data da colheita e hectares; o total vai para o campo"
        style={{ ...s.botaoSec, height: 34, minWidth: 34, padding: '0 8px', fontSize: 15, fontWeight: 700, lineHeight: 1 }}>
        +{somados ? <span style={{ fontSize: 11, fontWeight: 600, marginLeft: 3 }}>{t.apontamentos}</span> : null}
      </button>
      {janela && <JanelaApontamentos t={t} aoFechar={() => setJanela(false)} aoMudar={aoRecarregar} />}
    </span>
  );
}

/**
 * Colunas: talhão, variedade, plantado, área colhida, cargas, produção, produtividade, andamento e situação.
 * `filtro`/`aoFiltrar`: clicar na variedade ou no talhão filtra a gestão à vista inteira; clicar na situação filtra a tabela.
 */
function TabelaTalhoes({ talhoes, podeEditar, aoSalvar, salvando, filtro = {}, aoFiltrar, aoSituacao, aoRecarregar }) {
  const variasFazendas = new Set(talhoes.map((t) => t.fazenda)).size > 1;
  return (
    <table style={s.tabela}>
      <thead>
        <tr>
          {variasFazendas && <th style={s.th}>Fazenda</th>}<th style={s.th}>Talhão</th><th style={s.th}>Variedade</th>
          <th style={{ ...s.th, ...s.num }}>Plantado (ha)</th>
          <th style={podeEditar ? s.th : { ...s.th, ...s.num }}>Área colhida (ha)</th>
          {!podeEditar && <th style={{ ...s.th, ...s.num }}>Cargas</th>}
          {!podeEditar && <th style={{ ...s.th, ...s.num }}>Produção (kg)</th>}
          {!podeEditar && <th style={{ ...s.th, ...s.num }}>Produtividade</th>}
          <th style={{ ...s.th, ...s.num }} title="Área colhida ÷ área plantada">Andamento</th>
          <th style={s.th}>Situação</th>
          {podeEditar && <th style={s.th} />}
        </tr>
        {talhoes.length > 0 && <LinhaTotal talhoes={talhoes} podeEditar={podeEditar} variasFazendas={variasFazendas} />}
      </thead>
      <tbody>
        {talhoes.map((t) => {
          const r = ROTULO_SITUACAO[t.situacao];
          const ocupado = salvando === t.talhao_id;
          return (
            <tr key={t.talhao_id}>
              {variasFazendas && <td style={s.td}>{t.fazenda}</td>}
              <td style={{ ...s.td, fontWeight: 700, whiteSpace: 'nowrap' }} title={t.talhao_completo}>
                <Filtravel ativo={filtro.pivo === t.talhao && filtro.pivoFazenda === t.fazenda}
                  titulo={`Filtrar a gestão à vista pelo ${t.talhao} (todas as variedades dele)`}
                  aoClicar={aoFiltrar && (() => aoFiltrar({ pivo: t.talhao, pivoFazenda: t.fazenda }))}>{t.talhao}</Filtravel>
              </td>
              <td style={{ ...s.td, maxWidth: 260 }}>
                {t.variedades.length ? t.variedades.map((v, i) => (
                  <React.Fragment key={v}>
                    {i > 0 && <span style={{ color: COR.suave }}> / </span>}
                    <Filtravel ativo={filtro.variedade === v} titulo={`Filtrar a gestão à vista pela variedade ${v}`}
                      aoClicar={aoFiltrar && (() => aoFiltrar({ variedade: v }))}>{v}</Filtravel>
                  </React.Fragment>
                )) : '–'}
              </td>
              <td style={{ ...s.td, ...s.num }}>{fmtArea(t.area)}</td>
              <td style={podeEditar ? s.td : { ...s.td, ...s.num }} title={t.atualizado_em ? `Atualizado em ${fmtHora(t.atualizado_em)}${t.atualizado_por ? ` por ${t.atualizado_por}` : ''}` : undefined}>
                {podeEditar ? <CampoArea t={t} aoSalvar={aoSalvar} salvando={ocupado} aoRecarregar={aoRecarregar} /> : fmtArea(t.area_colhida)}
                {t.situacao === 'em colheita' && t.producao_kg > 0 && !(t.area_colhida > 0) && (
                  <div style={{ color: COR.laranja, fontSize: 11, fontWeight: 600, marginTop: 4 }}>⚠ tem carga: informe a área</div>
                )}
              </td>
              {!podeEditar && <td style={{ ...s.td, ...s.num }}>{t.cargas || '–'}</td>}
              {!podeEditar && <td style={{ ...s.td, ...s.num }}>{t.producao_kg ? fmtNum(t.producao_kg, 0) : '–'}</td>}
              {!podeEditar && (
                <td style={{ ...s.td, ...s.num }}>
                  {t.produtividade == null ? '–' : `${fmtNum(t.produtividade, 1)} ${t.unidade}/ha`}
                  {t.produtividade != null && !t.concluido && <div style={s.aviso}>parcial</div>}
                </td>
              )}
              <td style={{ ...s.td, ...s.num, fontWeight: 700, color: t.pct_colhido > 0 ? COR.texto : COR.suave }}
                title={`Colhido: ${fmtArea(t.area_colhida)} de ${fmtArea(t.area)} ha`}>
                {fmtNum(t.pct_colhido, 0)}%
              </td>
              <td style={s.td}>
                <Filtravel titulo={`Mostrar só os talhões "${r.texto.toLowerCase()}"`} aoClicar={aoSituacao && (() => aoSituacao(t.situacao))}>
                  <span style={{ padding: '3px 10px', borderRadius: 999, fontSize: 12, fontWeight: 700, background: r.fundo, color: r.cor, whiteSpace: 'nowrap' }}>{r.texto}</span>
                </Filtravel>
              </td>
              {podeEditar && (
                <td style={s.td}>
                  <button type="button" disabled={ocupado}
                    title={t.concluido ? 'Reabrir: volta a contar só a área colhida informada' : 'A colheita do talhão terminou: conta a área inteira'}
                    style={{ ...(t.concluido ? s.botaoSec : s.botao), padding: '5px 12px', fontSize: 12, whiteSpace: 'nowrap' }}
                    onClick={() => aoSalvar(t, t.concluido
                      ? { area_colhida: t.area_informada, concluido: false }
                      : { area_colhida: t.area, concluido: true })}>
                    {ocupado ? '…' : t.concluido ? 'Reabrir' : 'Concluir'}
                  </button>
                </td>
              )}
            </tr>
          );
        })}
        {talhoes.length === 0 && <tr><td style={s.td} colSpan={12}>Nenhum talhão para os filtros escolhidos.</td></tr>}
      </tbody>
    </table>
  );
}

/**
 * Linha de totais dos talhões mostrados (no cabeçalho, logo abaixo dos títulos): plantado, área colhida, cargas e produção somados; produtividade = produção
 * ÷ área colhida (só quando todos usam a mesma unidade); andamento = colhido ÷ plantado.
 */
function LinhaTotal({ talhoes, podeEditar, variasFazendas }) {
  const soma = (f) => talhoes.reduce((acc, t) => acc + (Number(f(t)) || 0), 0);
  const plantado = soma((t) => t.area);
  const colhido = soma((t) => t.area_colhida);
  const comProd = talhoes.filter((t) => t.produtividade != null);
  const unidades = new Set(comProd.map((t) => t.unidade));
  // Mesma regra do cartão da cultura: produção ÷ toda a área colhida (talhão colhido sem carga ainda entra com 0).
  const produtividade = unidades.size === 1 && colhido > 0
    ? comProd.reduce((acc, t) => acc + t.produtividade * t.area_colhida, 0) / colhido : null;
  const pct = plantado > 0 ? (colhido / plantado) * 100 : 0;
  const td = { ...s.td, fontWeight: 800, background: COR.fundo, borderBottom: `2px solid ${COR.texto}`, textTransform: 'none', letterSpacing: 0 };
  const num = { ...td, ...s.num };
  return (
    <>
      <tr>
        <td style={td} colSpan={variasFazendas ? 3 : 2}>Total <span style={{ ...s.aviso, fontWeight: 500 }}>· {tl(talhoes.length)}</span></td>
        <td style={num}>{fmtArea(plantado)}</td>
        <td style={podeEditar ? td : num}>{fmtArea(colhido)}</td>
        {!podeEditar && <td style={num}>{fmtNum(soma((t) => t.cargas), 0)}</td>}
        {!podeEditar && <td style={num}>{fmtNum(soma((t) => t.producao_kg), 0)}</td>}
        {!podeEditar && (
          <td style={num} title={unidades.size > 1 ? 'Culturas com unidades diferentes: sem produtividade total' : 'Produção ÷ área colhida (média ponderada)'}>
            {produtividade == null ? '–' : `${fmtNum(produtividade, 1)} ${[...unidades][0]}/ha`}
          </td>
        )}
        <td style={num}>{fmtNum(pct, 0)}%</td>
        <td style={td} />
        {podeEditar && <td style={td} />}
      </tr>
    </>
  );
}

/**
 * editar = false: gestão à vista (só leitura) para os gestores.
 * editar = true: aba "Apontar colheita", em que quem tem permissão informa a área colhida de cada talhão.
 */
export default function GestaoVista({ qs, editar = false }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(null);
  const [situacao, setSituacao] = useState('');
  // Filtro da gestão à vista por clique: { variedade } ou { pivo, pivoFazenda }, um de cada vez: clicar num pivô
  // troca o filtro de variedade (e mostra todas as variedades do talhão), e vice-versa. Vale para todos os painéis
  // (o servidor recalcula cultura e variedades). Clicar de novo no mesmo item tira o filtro.
  const [filtro, setFiltro] = useState({});
  const aoFiltrar = (novo) => setFiltro((f) => {
    const igual = Object.keys(novo).every((k) => f[k] === novo[k]);
    return igual ? {} : { ...novo };
  });
  useEffect(() => { setFiltro({}); }, [qs]); // filtros do topo mudaram: começa de novo

  // Só a consulta mais recente vale: a resposta de um filtro antigo é descartada.
  const ultima = useRef(0);
  const carregar = useCallback(() => {
    const n = ++ultima.current;
    const p = new URLSearchParams(qs || '');
    if (!editar && filtro.variedade) p.set('variedade', filtro.variedade);
    if (!editar && filtro.pivo) { p.set('pivo', filtro.pivo); if (filtro.pivoFazenda) p.set('pivo_fazenda', filtro.pivoFazenda); }
    const busca = p.toString();
    return pedir(`/colheita${busca ? `?${busca}` : ''}`)
      .then((d) => { if (n === ultima.current) setDados(d); })
      .catch((e) => { if (n === ultima.current) setErro(e.message); });
  }, [qs, editar, filtro.variedade, filtro.pivo, filtro.pivoFazenda]);
  useEffect(() => { setErro(''); carregar(); }, [carregar]);

  const salvar = async (t, corpo) => {
    setSalvando(t.talhao_id);
    setErro('');
    try {
      await pedir(`/talhoes/${t.talhao_id}/colheita`, { method: 'POST', body: JSON.stringify(corpo) });
      await carregar();
    } catch (e) {
      setErro(e.message);
    } finally {
      setSalvando(null);
    }
  };

  if (!dados) return erro ? <div style={s.erro}>{erro}</div> : <div style={s.aviso}>Carregando…</div>;

  const talhoes = situacao ? dados.talhoes.filter((t) => t.situacao === situacao) : dados.talhoes;
  const podeEditar = editar && dados.pode_fechar;
  const filtroSituacao = (
    <label style={s.campo}>
      Situação
      <select style={s.lista} value={situacao} onChange={(e) => setSituacao(e.target.value)}>
        <option value="">Todas</option>
        <option value="em colheita">Em colheita</option>
        <option value="colhido">Colhido</option>
        <option value="nao iniciado">Não iniciado</option>
      </select>
    </label>
  );

  if (editar) {
    if (!dados.pode_fechar) return <div style={s.erro}>Sem permissão para apontar a colheita.</div>;
    return (
      <div>
        {erro && <div style={s.erro}>{erro}</div>}
        {dados.culturas.map((c) => (
          <div key={c.cultura} style={{ ...s.painel, padding: '16px 24px', display: 'flex', alignItems: 'center', gap: 24, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 16 }}>{c.cultura}{c.safras.length ? <span style={{ color: COR.suave, fontWeight: 600 }}> · {c.safras.join(' + ')}</span> : null}</strong>
            <div style={{ flex: 1, minWidth: 200 }}><BarraColheita colhido={c.colhido} total={c.plantado} altura={12} /></div>
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>
              <strong>{fmtArea(c.colhido)}</strong> de {fmtArea(c.plantado)} ha colhidos ({fmtNum(c.pct_colhido, 0)}%)
            </span>
          </div>
        ))}
        <Painel titulo="Apontamento da área colhida"
          subtitulo={'Digite os hectares já colhidos de cada talhão (grava ao sair do campo ou com Enter) ou use o + para o apontamento diário (data e hectares; o total vai para o campo). "Concluir" marca o talhão inteiro como colhido. A gestão à vista mostra estes números.'}
          acoes={filtroSituacao}>
          <TabelaTalhoes talhoes={talhoes} podeEditar={podeEditar} aoSalvar={salvar} salvando={salvando} aoRecarregar={carregar}
            aoSituacao={(sit) => setSituacao((x) => (x === sit ? '' : sit))} />
        </Painel>
      </div>
    );
  }

  return (
    <div>
      {erro && <div style={s.erro}>{erro}</div>}
      <FaixaFiltro aoLimpar={() => setFiltro({})}
        texto={[filtro.variedade && `variedade ${filtro.variedade}`, filtro.pivo && `${filtro.pivo}${filtro.pivoFazenda ? ` (${filtro.pivoFazenda})` : ''}`].filter(Boolean).join(' · ')}
        nota="cultura, variedades e talhões mostram só isso." />
      {dados.culturas.map((c) => <CartaoCultura key={c.cultura} g={c} />)}

      {dados.culturas.map((c) => {
        const vars = dados.variedades.filter((v) => v.cultura === c.cultura);
        if (!vars.length) return null;
        const titulo = dados.culturas.length > 1 ? ` · ${c.cultura}` : '';
        return (
          <React.Fragment key={`v-${c.cultura}`}>
            <Painel titulo={`Produtividade por variedade${titulo}`}
              subtitulo={`Produção ÷ área colhida, média ponderada (${c.unidade}/ha). Talhões em colheita entram com a parte já colhida.`}>
              <ProdutividadeVariedades cultura={c} variedades={vars} filtro={filtro} aoFiltrar={aoFiltrar} />
            </Painel>
            <Painel titulo={`Plantado × colhido por variedade${titulo}`} subtitulo="Área em hectares." acoes={<Legenda />}>
              <ComparativoVariedades variedades={vars} filtro={filtro} aoFiltrar={aoFiltrar} />
            </Painel>
          </React.Fragment>
        );
      })}

      <Painel titulo="Talhões" acoes={filtroSituacao}
        subtitulo="Área colhida apontada pela equipe da colheita; produção e cargas da SSCrop. Clique numa variedade ou num talhão para filtrar todos os painéis.">
        <TabelaTalhoes talhoes={talhoes} podeEditar={false} aoSalvar={salvar} salvando={salvando}
          filtro={filtro} aoFiltrar={aoFiltrar} aoSituacao={(sit) => setSituacao((x) => (x === sit ? '' : sit))} />
      </Painel>
    </div>
  );
}
