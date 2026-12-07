import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/**
 * Lavouras (dados da SSCrop): safra, fazenda, cultura, talhão, área e variedade.
 * Chama só /api/sscrop/* com o cookie de sessão do portal. Sem dependências além do React.
 */

import { pedir, fmtArea, fmtData, fmtHora, s, estiloAba, COR } from './comum';
import { Icone, Kpi, Painel } from './ui';
import PainelProdutividade from './Produtividade';

export default function Lavouras() {
  const [filtros, setFiltros] = useState({ safras: [], fazendas: [], culturas: [] });
  const [sel, setSel] = useState({ safras: [], fazenda_id: '', cultura_id: '' });
  const [dados, setDados] = useState(null);
  const [status, setStatus] = useState(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [aba, setAba] = useState('plantio');

  const carregarStatus = useCallback(() => pedir('/status').then(setStatus).catch(() => {}), []);

  useEffect(() => {
    pedir('/filtros')
      .then((f) => {
        setFiltros(f);
        const padrao = f.safras.find((x) => Number(x.padrao) === 1) || f.safras[0];
        if (padrao) setSel((atual) => ({ ...atual, safras: [String(padrao.id)] }));
      })
      .catch((e) => setErro(e.message));
    carregarStatus();
  }, [carregarStatus]);

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (sel.safras.length) p.set('safra_id', sel.safras.join(','));
    if (sel.fazenda_id) p.set('fazenda_id', sel.fazenda_id);
    if (sel.cultura_id) p.set('cultura_id', sel.cultura_id);
    return p.toString();
  }, [sel]);

  useEffect(() => {
    if (aba !== 'plantio') return;
    setCarregando(true);
    setErro('');
    pedir(`/lavouras${qs ? `?${qs}` : ''}`)
      .then(setDados)
      .catch((e) => setErro(e.message))
      .finally(() => setCarregando(false));
  }, [qs, aba]);

  // Enquanto sincroniza, atualiza o status a cada 5 s.
  useEffect(() => {
    if (!status?.em_andamento) return undefined;
    const t = setInterval(carregarStatus, 5000);
    return () => clearInterval(t);
  }, [status?.em_andamento, carregarStatus]);

  const sincronizar = async () => {
    try {
      await pedir('/sincronizar', { method: 'POST', body: '{}' });
      carregarStatus();
    } catch (e) {
      setErro(e.message);
    }
  };

  const ultimaSync = useMemo(() => {
    const ok = (status?.execucoes || []).filter((e) => e.status === 'ok').map((e) => e.finalizado_em).sort();
    return ok.length ? ok[ok.length - 1] : null;
  }, [status]);
  const falhas = (status?.execucoes || []).filter((e) => e.status === 'erro');
  const unidade = dados?.lavouras?.[0]?.unidade_area || 'ha';
  const t = dados?.totais;

  return (
    <div style={s.pagina}>
      <div style={s.topo}>
        <div>
          <h1 style={s.titulo}>Lavouras</h1>
          <div style={{ ...s.aviso, fontSize: 14, marginTop: 4 }}>
            Plantio e produtividade com dados da SSCrop · última sincronização: {fmtHora(ultimaSync)}
            {status?.em_andamento ? ' · sincronizando…' : ''}
          </div>
        </div>
        {status?.pode_sincronizar && (
          <button type="button" style={{ ...s.botao, display: 'inline-flex', alignItems: 'center', gap: 8, opacity: status?.em_andamento ? 0.7 : 1 }}
            onClick={sincronizar} disabled={status?.em_andamento}>
            <Icone nome="sincronizar" tamanho={16} />
            {status?.em_andamento ? 'Sincronizando…' : 'Sincronizar agora'}
          </button>
        )}
      </div>

      {falhas.length > 0 && (
        <div style={s.erro}>
          Falha na última sincronização de: {falhas.map((f) => f.recurso).join(', ')}. {falhas[0].erro}
        </div>
      )}
      {erro && <div style={s.erro}>{erro}</div>}

      <Painel titulo="Filtros" subtitulo="Escolha uma ou mais safras, a fazenda e a cultura." semRolagem>
        <div style={s.filtros}>
          <SeletorSafras safras={filtros.safras} marcadas={sel.safras} aoMudar={(safras) => setSel({ ...sel, safras })} />
          {[
            ['fazenda_id', 'Fazenda', filtros.fazendas],
            ['cultura_id', 'Cultura', filtros.culturas],
          ].map(([campo, rotulo, opcoes]) => (
            <label key={campo} style={s.campo}>
              {rotulo}
              <select style={s.select} value={sel[campo]} onChange={(e) => setSel({ ...sel, [campo]: e.target.value })}>
                <option value="">Todas</option>
                {opcoes.map((o) => <option key={o.id} value={String(o.id)}>{o.nome}</option>)}
              </select>
            </label>
          ))}
          {carregando && <span style={{ ...s.aviso, paddingBottom: 10 }}>Carregando…</span>}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 20, paddingTop: 16, borderTop: `1px solid ${COR.linha}` }}>
          <span style={{ ...s.campo, marginRight: 6 }}>Visão</span>
          <button type="button" style={estiloAba(aba === 'plantio')} onClick={() => setAba('plantio')}>Plantio</button>
          <button type="button" style={estiloAba(aba === 'produtividade')} onClick={() => setAba('produtividade')}>Produtividade</button>
        </div>
      </Painel>

      {aba === 'produtividade' && <PainelProdutividade qs={qs} />}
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
              <td style={s.td}>{l.talhao}</td>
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

/** Seleção de uma ou mais safras (ex.: algodão dividido em 25/26 e 26/26). Nenhuma marcada = todas. */
function SeletorSafras({ safras, marcadas, aoMudar }) {
  const [aberto, setAberto] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!aberto) return undefined;
    const fora = (e) => { if (ref.current && !ref.current.contains(e.target)) setAberto(false); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [aberto]);

  const nomes = safras.filter((x) => marcadas.includes(String(x.id))).map((x) => x.nome);
  const rotulo = nomes.length === 0 ? 'Todas' : nomes.length <= 2 ? nomes.join(' + ') : `${nomes.length} safras`;
  const alternar = (id) => aoMudar(marcadas.includes(id) ? marcadas.filter((x) => x !== id) : [...marcadas, id]);

  return (
    <div style={{ ...s.campo, position: 'relative' }} ref={ref}>
      Safras
      <button type="button" style={{ ...s.select, textAlign: 'left', background: '#fff', cursor: 'pointer', minWidth: 220 }}
        onClick={() => setAberto(!aberto)} aria-expanded={aberto}>
        {rotulo} <span style={{ float: 'right', color: COR.suave }}>▾</span>
      </button>
      {aberto && (
        <div style={{ position: 'absolute', top: '100%', left: 0, zIndex: 10, background: '#fff', border: `1px solid ${COR.borda}`,
          borderRadius: 12, boxShadow: '0 8px 24px rgba(20,40,20,.12)', padding: 8, marginTop: 4, minWidth: 220, maxHeight: 320, overflowY: 'auto' }}>
          {safras.map((x) => (
            <label key={x.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 6px', fontSize: 14, color: COR.texto, cursor: 'pointer', textTransform: 'none', letterSpacing: 0, fontWeight: 400, accentColor: COR.verde }}>
              <input type="checkbox" checked={marcadas.includes(String(x.id))} onChange={() => alternar(String(x.id))} />
              {x.nome}
            </label>
          ))}
          <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: `1px solid ${COR.linha}`, marginTop: 6, paddingTop: 6 }}>
            <button type="button" style={{ ...s.botaoSec, padding: '4px 10px', fontSize: 12 }} onClick={() => aoMudar([])}>Todas</button>
            <button type="button" style={{ ...s.botao, padding: '4px 10px', fontSize: 12 }} onClick={() => setAberto(false)}>OK</button>
          </div>
        </div>
      )}
    </div>
  );
}
