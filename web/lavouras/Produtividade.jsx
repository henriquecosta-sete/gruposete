import React, { useEffect, useState } from 'react';
import { pedir, fmtArea, fmtData, fmtNum, s, COR } from '../comum';
import { Kpi, Painel } from '../ui';

/**
 * Aba Produtividade: colheita (peso líquido) ÷ área plantada, por cultura, variedade, fazenda e talhão.
 * Recebe os filtros da tela (safra, fazenda, cultura) já como query string.
 */

const AVISO_AREA = 'Sem plantio lançado: usa a área do talhão.';
const AVISO_PARCIAL = 'A semente lançada cobre menos de 90% do talhão, mas a colheita é do talhão inteiro: a produtividade pode estar inflada. Confira o plantio na SSCrop.';
const alerta = { color: COR.laranja, fontSize: 12, fontWeight: 600 };

function Barra({ valor, maximo }) {
  if (valor == null || !maximo) return null;
  return (
    <div style={{ background: COR.trilha, borderRadius: 999, height: 8, width: 140, marginTop: 6 }}>
      <div style={{ background: COR.verde, borderRadius: 999, height: 8, width: `${Math.max(2, (valor / maximo) * 100)}%` }} />
    </div>
  );
}

function TabelaResumo({ titulo, linhas, colunaNome, rotuloNome, producaoKg = false }) {
  if (!linhas || linhas.length === 0) return null;
  const maximoPorCultura = {};
  for (const l of linhas) maximoPorCultura[l.cultura] = Math.max(maximoPorCultura[l.cultura] || 0, l.produtividade || 0);
  return (
    <Painel titulo={titulo} subtitulo="Média ponderada pela área: produção total ÷ área total.">
      <table style={s.tabela}>
        <thead>
          <tr>
            <th style={s.th}>Cultura</th>
            <th style={s.th}>{rotuloNome}</th>
            <th style={{ ...s.th, ...s.num }}>Talhões</th>
            <th style={{ ...s.th, ...s.num }}>Área colhida (ha)</th>
            {producaoKg && <th style={{ ...s.th, ...s.num }}>Produção (kg)</th>}
            <th style={{ ...s.th, ...s.num }}>Produção</th>
            <th style={s.th} title="Média ponderada pela área: produção total ÷ área total">Produtividade média ponderada</th>
            {!producaoKg && <th style={{ ...s.th, ...s.num }}>kg/ha</th>}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={`${l.cultura}|${l[colunaNome]}`}>
              <td style={s.td}>{l.cultura}</td>
              <td style={s.td}>
                {l[colunaNome]}
                {l.plantio_parcial && <span style={alerta} title={AVISO_PARCIAL}> · ⚠ plantio parcial</span>}
                {l.rateado && <span style={s.aviso} title="Parte dos talhões tem mais de uma variedade; a produção foi dividida pela área plantada de cada uma."> · rateado</span>}
              </td>
              <td style={{ ...s.td, ...s.num }}>{l.talhoes}</td>
              <td style={{ ...s.td, ...s.num }}>{fmtArea(l.area)}</td>
              {producaoKg && <td style={{ ...s.td, ...s.num }}>{fmtNum(l.producao_kg, 0)}</td>}
              <td style={{ ...s.td, ...s.num }}>{fmtNum(l.producao_unidades, 0)} {l.unidade}</td>
              <td style={s.td}>
                <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtNum(l.produtividade)} {l.unidade}/ha</strong>
                <Barra valor={l.produtividade} maximo={maximoPorCultura[l.cultura]} />
              </td>
              {!producaoKg && <td style={{ ...s.td, ...s.num }}>{fmtNum(l.kg_ha, 0)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </Painel>
  );
}

export default function PainelProdutividade({ qs }) {
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [verNaoColhidos, setVerNaoColhidos] = useState(false);

  useEffect(() => {
    let valida = true; // resposta de um filtro antigo é descartada
    setCarregando(true);
    setErro('');
    pedir(`/produtividade${qs ? `?${qs}` : ''}`)
      .then((d) => { if (valida) setDados(d); })
      .catch((e) => { if (valida) setErro(e.message); })
      .finally(() => { if (valida) setCarregando(false); });
    return () => { valida = false; };
  }, [qs]);

  if (erro) return <div style={s.erro}>{erro}</div>;
  if (!dados) return <div style={s.aviso}>{carregando ? 'Carregando…' : ''}</div>;

  const r = dados.resumo;
  const talhoes = verNaoColhidos ? dados.talhoes : dados.talhoes.filter((t) => t.colhido);

  return (
    <div>
      {r.talhoes_colhidos === 0 ? (
        <div style={{ ...s.aviso, fontSize: 14, margin: '8px 0 16px' }}>
          Nenhum talhão com colheita lançada para os filtros escolhidos.
        </div>
      ) : (
        <>
          <div style={s.cartoes}>
            {dados.por_cultura.map((c) => (
              <Kpi key={c.cultura} rotulo={`${c.cultura} · média ponderada`} icone="tendencia"
                valor={`${fmtNum(c.produtividade)} ${c.unidade}/ha`} corNota={COR.verdeForte}
                nota={`${fmtNum(c.producao_unidades, 0)} ${c.unidade} em ${fmtArea(c.area)} ha · ${c.talhoes} talhões`} />
            ))}
            <Kpi rotulo="Cargas colhidas" icone="caminhao" valor={fmtNum(r.cargas, 0)}
              nota={`${r.talhoes_colhidos} de ${r.talhoes} talhões com colheita`} />
          </div>
          <div style={{ ...s.aviso, margin: '-4px 0 20px' }}>
            {r.talhoes_colhidos} de {r.talhoes} talhões com colheita · {r.cargas} cargas · peso líquido (bruto − tara − descontos) ·
            médias ponderadas pela área (produção total ÷ área total)
            {r.talhoes_sem_plantio > 0 && ` · ${r.talhoes_sem_plantio} talhões colhidos sem plantio lançado (usam a área do talhão)`}
            {r.talhoes_plantio_parcial > 0 && <span style={alerta} title={AVISO_PARCIAL}> · ⚠ {r.talhoes_plantio_parcial} talhões com plantio lançado em parte da área</span>}
          </div>
        </>
      )}

      {new Set(dados.por_safra.map((x) => x.safra)).size > 1 && (
        <TabelaResumo titulo="Produtividade por safra" linhas={dados.por_safra} colunaNome="safra" rotuloNome="Safra" />
      )}
      <TabelaResumo titulo="Produtividade por variedade" linhas={dados.por_variedade} colunaNome="variedade" rotuloNome="Variedade" />
      <TabelaResumo titulo="Produtividade por fazenda" linhas={dados.por_fazenda} colunaNome="fazenda" rotuloNome="Fazenda" producaoKg />

      <Painel titulo="Talhões" subtitulo="Produção = peso líquido das cargas (bruto − tara − descontos)."
        acoes={(
          <label style={{ ...s.aviso, display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
            <input type="checkbox" checked={verNaoColhidos} onChange={(e) => setVerNaoColhidos(e.target.checked)} style={{ accentColor: COR.verde }} />
            mostrar talhões sem colheita
          </label>
        )}>
      <table style={s.tabela}>
        <thead>
          <tr>
            <th style={s.th}>Fazenda</th><th style={s.th}>Safra</th><th style={s.th}>Cultura</th><th style={s.th}>Talhão</th>
            <th style={s.th}>Variedade</th>
            <th style={{ ...s.th, ...s.num }}>Área (ha)</th>
            <th style={{ ...s.th, ...s.num }}>Cargas</th>
            <th style={{ ...s.th, ...s.num }}>Produção (kg)</th>
            <th style={{ ...s.th, ...s.num }}>Produção</th>
            <th style={{ ...s.th, ...s.num }}>Produtividade</th>
            <th style={s.th}>Plantio</th><th style={s.th}>Colheita</th>
          </tr>
        </thead>
        <tbody>
          {talhoes.map((t) => (
            <tr key={t.talhao_id} style={t.colhido ? undefined : { color: '#8a948d' }}>
              <td style={s.td}>{t.fazenda}</td>
              <td style={s.td}>{t.safra}</td>
              <td style={s.td}>{t.cultura}</td>
              <td style={s.td} title={t.talhao_completo}>
                {t.talhao}
                {t.plantio_parcial && <div style={alerta} title={AVISO_PARCIAL}>⚠ plantio parcial ({fmtArea(t.area_plantada)} de {fmtArea(t.area_talhao)} ha)</div>}
              </td>
              <td style={s.td}>{t.variedades.length ? t.variedades.map((v) => <div key={v.nome}>{v.nome}</div>) : '–'}</td>
              <td style={{ ...s.td, ...s.num }} title={t.base === 'talhao' ? AVISO_AREA : undefined}>
                {fmtArea(t.area_base)}{t.base === 'talhao' && t.colhido ? ' *' : ''}
              </td>
              <td style={{ ...s.td, ...s.num }}>{t.cargas || '–'}</td>
              <td style={{ ...s.td, ...s.num }}>{t.colhido ? fmtNum(t.producao_kg, 0) : '–'}</td>
              <td style={{ ...s.td, ...s.num }}>{t.colhido ? `${fmtNum(t.producao_unidades, 0)} ${t.unidade}` : '–'}</td>
              <td style={{ ...s.td, ...s.num }}><strong>{t.colhido ? `${fmtNum(t.produtividade)} ${t.unidade}/ha` : '–'}</strong></td>
              <td style={s.td}>{fmtData(t.data_plantio)}</td>
              <td style={s.td}>
                {t.colhido ? (t.primeira_carga === t.ultima_carga ? fmtData(t.ultima_carga) : `${fmtData(t.primeira_carga)} a ${fmtData(t.ultima_carga)}`) : 'não colhido'}
              </td>
            </tr>
          ))}
          {talhoes.length === 0 && (
            <tr><td style={s.td} colSpan={12}>Nenhum talhão para mostrar.</td></tr>
          )}
        </tbody>
      </table>
      {talhoes.some((t) => t.base === 'talhao' && t.colhido) && <div style={{ ...s.aviso, marginTop: 8 }}>* {AVISO_AREA}</div>}
      </Painel>
    </div>
  );
}
