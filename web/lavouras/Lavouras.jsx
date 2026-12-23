import React, { useEffect, useMemo, useState } from 'react';

/**
 * Lavouras (dados da SSCrop): safra, fazenda, cultura, talhão, área e variedade.
 * Chama só /api/sscrop/* com o cookie de sessão do portal. Sem dependências além do React.
 */

import { pedir, fmtArea, fmtData, s, estiloAba, COR } from '../comum';
import { Kpi, Painel, TopoTela, SeletorMultiplo, useSincronizacao, naUrl } from '../ui';
import PainelProdutividade from './Produtividade';
import GestaoVista from './GestaoVista';
import Romaneios from './Romaneios';

const ABAS = ['plantio', 'produtividade', 'colheita', 'apontamento', 'romaneios'];
// Filtros e aba podem vir na URL (?tela=lavouras&aba=colheita&safra_id=1,2&cultura_id=3), para compartilhar um link pronto.

export default function Lavouras() {
  const [filtros, setFiltros] = useState({ safras: [], fazendas: [], culturas: [] });
  const [sel, setSel] = useState(() => {
    const u = naUrl();
    return { safras: [], fazenda_id: u.get('fazenda_id') || '', cultura_id: u.get('cultura_id') || '' };
  });
  const [dados, setDados] = useState(null);
  const sync = useSincronizacao();
  const { status } = sync;
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [aba, setAba] = useState(() => (ABAS.includes(naUrl().get('aba')) ? naUrl().get('aba') : 'plantio'));
  // Só consulta depois de aplicar os filtros padrão: senão a primeira consulta (sem filtro) pode chegar por último.
  const [pronto, setPronto] = useState(false);

  useEffect(() => {
    pedir('/filtros')
      .then((f) => {
        setFiltros(f);
        // Sem filtros na URL: safra atual, fazenda padrão e a cultura plantada nela (definidos no servidor).
        const u = naUrl();
        const p = f.padrao || {};
        const daUrl = (u.get('safra_id') || '').split(',').filter((id) => f.safras.some((x) => String(x.id) === id));
        const texto = (v) => (v == null ? '' : String(v));
        setSel((atual) => ({
          safras: daUrl.length ? daUrl : (p.safra_id ? [texto(p.safra_id)] : []),
          fazenda_id: u.has('fazenda_id') ? atual.fazenda_id : texto(p.fazenda_id),
          cultura_id: u.has('cultura_id') ? atual.cultura_id : texto(p.cultura_id),
        }));
        setPronto(true);
      })
      .catch((e) => setErro(e.message));
  }, []);

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (sel.safras.length) p.set('safra_id', sel.safras.join(','));
    if (sel.fazenda_id) p.set('fazenda_id', sel.fazenda_id);
    if (sel.cultura_id) p.set('cultura_id', sel.cultura_id);
    return p.toString();
  }, [sel]);

  useEffect(() => {
    if (aba !== 'plantio' || !pronto) return undefined;
    let valida = true; // resposta de um filtro antigo é descartada
    setCarregando(true);
    setErro('');
    pedir(`/lavouras${qs ? `?${qs}` : ''}`)
      .then((d) => { if (valida) setDados(d); })
      .catch((e) => { if (valida) setErro(e.message); })
      .finally(() => { if (valida) setCarregando(false); });
    return () => { valida = false; };
  }, [qs, aba, pronto]);

  const unidade = dados?.lavouras?.[0]?.unidade_area || 'ha';
  const t = dados?.totais;

  // Romaneios de carregamento: aba própria (sem os filtros de plantio); quem só tem os romaneios vê só ela
  const soRomaneios = Boolean(status && !status.pode_ver_lavouras && status.pode_ver_romaneios);
  const trocarAba = (a) => { setAba(a); const u = naUrl(); u.set('aba', a); window.history.replaceState(null, '', `?${u.toString()}`); };
  if (soRomaneios || aba === 'romaneios') {
    return (
      <div style={{ ...s.pagina, padding: 'clamp(14px, 3vw, 28px) clamp(12px, 3vw, 32px) 48px' }}>
        <TopoTela titulo={soRomaneios ? 'Romaneios de carregamento' : 'Lavouras'} descricao="Romaneios de carregamento" sync={sync} />
        {!soRomaneios && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
            {[['plantio', 'Plantio'], ['produtividade', 'Produtividade'], ['colheita', 'Gestão à vista'], ...(status?.pode_apontar_colheita ? [['apontamento', 'Apontar colheita']] : []), ['romaneios', 'Romaneios']]
              .map(([k, nome]) => <button key={k} type="button" style={estiloAba(aba === k)} onClick={() => trocarAba(k)}>{nome}</button>)}
          </div>
        )}
        <Romaneios />
      </div>
    );
  }

  return (
    <div style={s.pagina}>
      <TopoTela titulo="Lavouras" descricao="Plantio e produtividade com dados da SSCrop" sync={sync} />
      {erro && <div style={s.erro}>{erro}</div>}

      <Painel titulo="Filtros" subtitulo="Escolha uma ou mais safras, a fazenda e a cultura." semRolagem>
        <div style={s.filtros}>
          <SeletorMultiplo rotulo="Safras" plural="safras" opcoes={filtros.safras} marcadas={sel.safras} aoMudar={(safras) => setSel({ ...sel, safras })} />
          {[
            ['fazenda_id', 'Fazenda', filtros.fazendas],
            ['cultura_id', 'Cultura', filtros.culturas],
          ].map(([campo, rotulo, opcoes]) => (
            <label key={campo} style={s.campo}>
              {rotulo}
              <select style={s.lista} value={sel[campo]} onChange={(e) => setSel({ ...sel, [campo]: e.target.value })}>
                <option value="">Todas</option>
                {opcoes.map((o) => <option key={o.id} value={String(o.id)}>{o.nome}</option>)}
              </select>
            </label>
          ))}
          {carregando && <span style={{ ...s.aviso, lineHeight: '44px' }}>Carregando…</span>}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 20, paddingTop: 16, borderTop: `1px solid ${COR.linha}` }}>
          <span style={{ ...s.campo, marginRight: 6 }}>Visão</span>
          <button type="button" style={estiloAba(aba === 'plantio')} onClick={() => setAba('plantio')}>Plantio</button>
          <button type="button" style={estiloAba(aba === 'produtividade')} onClick={() => setAba('produtividade')}>Produtividade</button>
          <button type="button" style={estiloAba(aba === 'colheita')} onClick={() => setAba('colheita')}>Gestão à vista</button>
          {status?.pode_apontar_colheita && (
            <button type="button" style={estiloAba(aba === 'apontamento')} onClick={() => setAba('apontamento')}>Apontar colheita</button>
          )}
          {status?.pode_ver_romaneios && (
            <button type="button" style={estiloAba(aba === 'romaneios')} onClick={() => trocarAba('romaneios')}>Romaneios</button>
          )}
        </div>
      </Painel>

      {pronto && aba === 'produtividade' && <PainelProdutividade qs={qs} />}
      {pronto && aba === 'colheita' && <GestaoVista qs={qs} />}
      {pronto && aba === 'apontamento' && <GestaoVista qs={qs} editar />}
      {aba === 'plantio' && (<>

      {t && (
        <div style={s.cartoes}>
          <Kpi rotulo="Talhões" valor={t.talhoes} icone="talhao" nota={`${fmtArea(t.area_talhoes)} ${unidade} de área total`} />
          <Kpi rotulo={`Área plantada (${unidade})`} valor={fmtArea(t.area_plantada)} icone="semente"
            corNota={COR.verdeForte}
            nota={t.area_talhoes > 0 ? `${Math.round((t.area_plantada / t.area_talhoes) * 100)}% da área dos talhões` : null} />
          <Kpi rotulo={`Previsto, não plantado (${unidade})`} valor={fmtArea(t.area_prevista)} icone="calendario"
            corNota={t.area_prevista > 0 ? COR.laranja : COR.suave} nota={t.area_prevista > 0 ? 'Aguardando plantio' : 'Nada pendente'} />
          <Kpi rotulo={`Com cobertura (${unidade})`} valor={fmtArea(t.area_cobertura)} icone="folha" nota="Plantas de cobertura" />
        </div>
      )}

      <TabelaSementes titulo="Área por variedade" linhas={t?.por_variedade} unidade={unidade} />
      <TabelaSementes titulo="Plantas de cobertura" linhas={t?.por_cobertura} unidade={unidade} rotulo="Cobertura" />
      <Painel titulo="Talhões" subtitulo={dados ? `${dados.lavouras.length} talhões nos filtros escolhidos` : null}>
      <table style={s.tabela}>
        <thead>
          <tr>
            <th style={s.th}>Fazenda</th><th style={s.th}>Safra</th><th style={s.th}>Cultura</th><th style={s.th}>Talhão</th>
            <th style={{ ...s.th, ...s.num }}>Área ({unidade})</th>
            <th style={{ ...s.th, ...s.num }}>Plantada ({unidade})</th>
            <th style={s.th}>Variedade</th><th style={s.th}>Plantio</th><th style={s.th}>Cobertura</th><th style={s.th}>Situação</th>
          </tr>
        </thead>
        <tbody>
          {(dados?.lavouras || []).map((l) => (
            <tr key={l.talhao_id}>
              <td style={s.td}>{l.fazenda}</td>
              <td style={s.td}>{l.safra}</td>
              <td style={s.td}>{l.cultura}</td>
              <td style={s.td} title={l.talhao_completo}>{l.talhao}</td>
              <td style={{ ...s.td, ...s.num }}>{fmtArea(l.area_talhao)}</td>
              <td style={{ ...s.td, ...s.num }}>
                {fmtArea(l.area_plantada)}
                {l.replantio && <div style={s.aviso} title="A soma das ordens de plantio passou da área do talhão">replantio</div>}
              </td>
              <td style={s.td}>
                {l.variedades.length === 0 ? '–' : l.variedades.map((v) => (
                  <div key={v.id ?? v.nome}>
                    {v.nome}
                    {l.variedades.length > 1 && <span style={s.aviso}> · {fmtArea(v.area_plantada || v.area_prevista)} {unidade}</span>}
                  </div>
                ))}
              </td>
              <td style={s.td}>{fmtData(l.data_plantio)}</td>
              <td style={s.td}>{l.coberturas.length === 0 ? '–' : l.coberturas.map((v) => <div key={v.id ?? v.nome}>{v.nome}</div>)}</td>
              <td style={s.td}><span style={s.etiqueta(l.situacao)}>{l.situacao}</span></td>
            </tr>
          ))}
          {dados && dados.lavouras.length === 0 && (
            <tr><td style={s.td} colSpan={10}>Nenhum talhão para os filtros escolhidos. Se a base estiver vazia, rode a sincronização.</td></tr>
          )}
        </tbody>
      </table>
      </Painel>
      </>)}
    </div>
  );
}

function TabelaSementes({ titulo, linhas, unidade, rotulo = 'Variedade' }) {
  if (!linhas || linhas.length === 0) return null;
  return (
    <Painel titulo={titulo}>
      <table style={s.tabela}>
        <thead>
          <tr>
            <th style={s.th}>Cultura</th><th style={s.th}>{rotulo}</th>
            <th style={{ ...s.th, ...s.num }}>Talhões</th>
            <th style={{ ...s.th, ...s.num }}>Plantada ({unidade})</th>
            <th style={{ ...s.th, ...s.num }}>Prevista ({unidade})</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((v) => (
            <tr key={`${v.cultura}|${v.variedade}`}>
              <td style={s.td}>{v.cultura}</td><td style={s.td}>{v.variedade}</td>
              <td style={{ ...s.td, ...s.num }}>{v.talhoes}</td>
              <td style={{ ...s.td, ...s.num }}>{fmtArea(v.area_plantada)}</td>
              <td style={{ ...s.td, ...s.num }}>{fmtArea(v.area_prevista)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Painel>
  );
}
