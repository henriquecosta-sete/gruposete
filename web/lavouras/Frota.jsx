import React, { useEffect, useState } from 'react';

/**
 * Lavoura › Romaneios › Caminhões e transportadoras (server/rotas/romaneios.js). O cadastro que a emissão usa: a placa
 * digitada preenche o caminhão e a transportadora. Caminhão novo emitido entra sozinho com o que veio do CRLV.
 */

import { pedir, s, COR } from '../comum';

// voltar à lista: escuro e cheio, para achar fácil (no celular também)
const BOTAO_VOLTAR = { ...s.botao, background: '#1d2a22', color: '#fff', fontSize: 15, padding: '12px 20px', border: 0 };
const postar = (caminho, corpo) => pedir(caminho, { method: 'POST', body: JSON.stringify(corpo) });
const placaLimpa = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7);
const secao = { ...s.painel, padding: '18px 20px', marginBottom: 14 };
const rotulo = { ...s.campo, display: 'flex', flexDirection: 'column', gap: 6 };
// células no meio da linha: o texto alinha com a lista e o botão
const td = { ...s.td, verticalAlign: 'middle' };
const TIPOS_CAMINHAO = ['Toco', 'Truck', 'Carreta', 'Bitrem', 'Rodotrem', 'Caminhonete'];
const entrada = { padding: '11px 12px', border: `1px solid ${COR.borda}`, borderRadius: 10, fontSize: 15, fontFamily: 'inherit', width: '100%', boxSizing: 'border-box' };

function Campo({ rotulo: r, valor, aoMudar, largura = '1 1 200px', ...resto }) {
  return <label style={{ ...rotulo, flex: largura }}>{r}<input style={entrada} value={valor ?? ''} onChange={(e) => aoMudar(e.target.value)} {...resto} /></label>;
}

const TRANSP_VAZIA = { id: '', nome: '', documento: '', telefone: '', contato: '', ativo: true };
const CAMINHAO_VAZIO = { id: '', placa: '', placas_reboque: '', transportadora_id: '', marca_modelo: '', ano: '', cor: '', tipo: '', ativo: true };

export default function Frota({ pode, aoVoltar }) {
  const [transps, setTransps] = useState(null);
  const [caminhoes, setCaminhoes] = useState(null);
  const [t, setT] = useState(null);
  const [c, setC] = useState(null);
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  const [busca, setBusca] = useState('');
  const carregar = () => Promise.all([pedir('/romaneios/transportadoras'), pedir('/romaneios/caminhoes')])
    .then(([a, b]) => { setTransps(a.transportadoras); setCaminhoes(b.caminhoes); }).catch((e) => setErro(e.message));
  useEffect(() => { carregar(); }, []);
  const salvar = async (caminho, corpo, msg, fechar) => {
    setErro(''); setOk('');
    try {
      const r = await postar(caminho, corpo);
      const n = r.romaneios_vinculados || 0;
      setOk(`${msg}${n ? ` ${n} romaneio(s) desse caminhão que estavam sem transportadora passaram a ter (fica no histórico de cada um).` : ''}`);
      fechar(); await carregar();
    } catch (e) { setErro(e.message); }
  };
  // vincula o caminhão (que entrou pelo romaneio) à transportadora ou ao transportador, direto na lista
  const vincular = (x, transportadoraId) => salvar('/romaneios/caminhoes', { ...x, transportadora_id: transportadoraId || null }, `Caminhão ${x.placa_fmt} ${transportadoraId ? 'vinculado' : 'sem vínculo'}.`, () => {});
  // o tipo sai do documento: CNPJ = empresa, CPF = autônomo (dono do caminhão)
  const tipoDe = (x) => (!x.documento ? '' : x.documento.length === 11 ? 'Autônomo' : 'Empresa');
  const semVinculo = (caminhoes || []).filter((x) => x.ativo && !x.transportadora_id).length;
  const podeSalvar = (x) => (x.id ? pode.editar : pode.incluir);
  const b = busca.trim().toLowerCase();
  const camFiltrados = (caminhoes || []).filter((x) => !b || `${x.placa} ${x.placa_fmt} ${x.placas_reboque || ''} ${x.marca_modelo || ''} ${x.transportadora || ''}`.toLowerCase().includes(b));

  return (
    <div style={{ maxWidth: 1080 }}>
      <section style={{ ...secao, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" style={BOTAO_VOLTAR} onClick={aoVoltar}>← Voltar aos romaneios</button>
        <h2 style={{ ...s.secao, margin: 0 }}>Caminhões e transportadoras</h2>
        <span style={{ fontSize: 12.5, color: COR.suave }}>O caminhão entra aqui sozinho quando o romaneio é emitido; depois é só vincular à transportadora ou ao transportador (autônomo) na lista. Da próxima vez, a placa na emissão já traz o vínculo.</span>
      </section>
      {ok && <div style={{ background: COR.verdeClaro, color: COR.verdeForte, padding: '10px 14px', borderRadius: 10, marginBottom: 12, fontWeight: 600 }}>{ok}</div>}
      {erro && <div style={s.erro}>{erro}</div>}

      <section style={secao}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0, fontSize: 16 }}>Transportadoras e transportadores</h3>
          <span style={{ fontSize: 12.5, color: COR.suave }}>empresa (CNPJ) ou autônomo, dono do caminhão (CPF)</span>
          {pode.incluir && !t && <button type="button" style={{ ...s.botao, marginLeft: 'auto' }} onClick={() => setT({ ...TRANSP_VAZIA })}>+ Nova transportadora ou transportador</button>}
        </div>
        {t && (
          <div style={{ background: '#f7f8fa', borderRadius: 12, padding: 14, marginBottom: 12 }}>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <Campo rotulo="Nome (empresa ou pessoa)" valor={t.nome} aoMudar={(v) => setT((x) => ({ ...x, nome: v.toUpperCase() }))} largura="2 1 260px" />
              <Campo rotulo="CNPJ (empresa) ou CPF (autônomo)" valor={t.documento} aoMudar={(v) => setT((x) => ({ ...x, documento: v }))} inputMode="numeric" />
              <Campo rotulo="Telefone" valor={t.telefone} aoMudar={(v) => setT((x) => ({ ...x, telefone: v }))} inputMode="tel" />
              <Campo rotulo="Contato" valor={t.contato} aoMudar={(v) => setT((x) => ({ ...x, contato: v }))} />
            </div>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 12, flexWrap: 'wrap' }}>
              {t.id && <label style={{ fontSize: 13.5, display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={t.ativo} onChange={(e) => setT((x) => ({ ...x, ativo: e.target.checked }))} /> Ativa</label>}
              <button type="button" style={s.botao} disabled={!podeSalvar(t)} onClick={() => salvar('/romaneios/transportadoras', { ...t, id: t.id || undefined }, t.documento && String(t.documento).replace(/\D/g, '').length === 11 ? 'Transportador salvo.' : 'Transportadora salva.', () => setT(null))}>Salvar</button>
              <button type="button" style={s.botaoSec} onClick={() => setT(null)}>Cancelar</button>
            </div>
          </div>
        )}
        {!transps ? <div style={s.aviso}>Carregando…</div> : !transps.length ? <div style={s.aviso}>Nenhuma transportadora cadastrada.</div> : (
          <table style={s.tabela}>
            <thead><tr><th style={s.th}>Nome</th><th style={s.th} title="Sai do documento: CNPJ = empresa, CPF = autônomo">Empresa ou autônomo</th><th style={s.th}>CNPJ / CPF</th><th style={s.th}>Telefone</th><th style={s.th}>Contato</th><th style={s.th}>Caminhões</th><th style={s.th} /></tr></thead>
            <tbody>
              {transps.map((x) => (
                <tr key={x.id} style={{ opacity: x.ativo ? 1 : 0.55 }}>
                  <td style={{ ...td, fontWeight: 600 }}>{x.nome}{!x.ativo && ' (inativo)'}</td><td style={td}>{tipoDe(x) || <span style={{ color: COR.suave, fontSize: 13 }}>falta CNPJ/CPF</span>}</td><td style={td}>{x.documento_fmt || '–'}</td>
                  <td style={td}>{x.telefone || '–'}</td><td style={td}>{x.contato || '–'}</td>
                  <td style={td}>{(caminhoes || []).filter((y) => y.transportadora_id === x.id).length}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{pode.editar && <button type="button" style={{ ...s.botaoSec, fontSize: 13, padding: '6px 12px' }} onClick={() => setT({ ...TRANSP_VAZIA, ...x, documento: x.documento_fmt || '', telefone: x.telefone || '', contato: x.contato || '' })}>Editar</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section style={secao}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0, fontSize: 16 }}>Caminhões</h3>
          {semVinculo > 0 && <span style={{ fontSize: 12.5, color: '#9a5800', fontWeight: 600 }}>{semVinculo} sem transportadora: escolha na coluna Transportadora</span>}
          <input style={{ ...entrada, width: 260, padding: '8px 10px', fontSize: 14 }} placeholder="Procurar placa, modelo ou transportadora" value={busca} onChange={(e) => setBusca(e.target.value)} />
          {pode.incluir && !c && <button type="button" style={{ ...s.botao, marginLeft: 'auto' }} onClick={() => setC({ ...CAMINHAO_VAZIO })}>+ Novo caminhão</button>}
        </div>
        {c && (
          <div style={{ background: '#f7f8fa', borderRadius: 12, padding: 14, marginBottom: 12 }}>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <Campo rotulo="Placa (cavalo)" valor={c.placa} aoMudar={(v) => setC((x) => ({ ...x, placa: placaLimpa(v) }))} autoCapitalize="characters" largura="0 1 160px" />
              <Campo rotulo="Placas do reboque (carreta, bitrem)" valor={c.placas_reboque} aoMudar={(v) => setC((x) => ({ ...x, placas_reboque: v.toUpperCase() }))} placeholder="ABC1234, DEF5G67" />
              <label style={{ ...rotulo, flex: '1 1 220px' }}>Transportadora
                <select style={{ ...s.lista, width: '100%' }} value={c.transportadora_id || ''} onChange={(e) => setC((x) => ({ ...x, transportadora_id: e.target.value }))}>
                  <option value="">— sem transportadora —</option>
                  {(transps || []).filter((x) => x.ativo || x.id === c.transportadora_id).map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
                </select>
              </label>
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 10, alignItems: 'flex-end' }}>
              <Campo rotulo="Marca / modelo" valor={c.marca_modelo} aoMudar={(v) => setC((x) => ({ ...x, marca_modelo: v.toUpperCase() }))} largura="2 1 220px" />
              <Campo rotulo="Ano" valor={c.ano} aoMudar={(v) => setC((x) => ({ ...x, ano: v.replace(/\D/g, '').slice(0, 4) }))} inputMode="numeric" largura="0 1 100px" />
              <Campo rotulo="Cor" valor={c.cor} aoMudar={(v) => setC((x) => ({ ...x, cor: v.toUpperCase() }))} largura="0 1 140px" />
              <Campo rotulo="Tipo do caminhão" valor={c.tipo} aoMudar={(v) => setC((x) => ({ ...x, tipo: v }))} list="tipos-caminhao" placeholder="Truck, carreta, bitrem…" />
              <datalist id="tipos-caminhao">{TIPOS_CAMINHAO.map((x) => <option key={x} value={x} />)}</datalist>
            </div>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 12, flexWrap: 'wrap' }}>
              {c.id && <label style={{ fontSize: 13.5, display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={c.ativo} onChange={(e) => setC((x) => ({ ...x, ativo: e.target.checked }))} /> Ativo</label>}
              <button type="button" style={s.botao} disabled={!podeSalvar(c)} onClick={() => salvar('/romaneios/caminhoes', { ...c, id: c.id || undefined }, 'Caminhão salvo.', () => setC(null))}>Salvar</button>
              <button type="button" style={s.botaoSec} onClick={() => setC(null)}>Cancelar</button>
            </div>
          </div>
        )}
        {!caminhoes ? <div style={s.aviso}>Carregando…</div> : !camFiltrados.length ? <div style={s.aviso}>{b ? 'Nenhum caminhão com essa busca.' : 'Nenhum caminhão cadastrado.'}</div> : (
          <table style={s.tabela}>
            <thead><tr><th style={s.th}>Placa</th><th style={s.th}>Reboque</th><th style={s.th}>Marca / modelo</th><th style={s.th}>Ano</th><th style={s.th}>Cor</th><th style={s.th}>Tipo</th><th style={s.th}>Transportadora</th><th style={s.th} /></tr></thead>
            <tbody>
              {camFiltrados.map((x) => (
                <tr key={x.id} style={{ opacity: x.ativo ? 1 : 0.55 }}>
                  <td style={{ ...td, fontWeight: 700, whiteSpace: 'nowrap' }}>{x.placa_fmt}{!x.ativo && ' (inativo)'}</td><td style={td}>{x.placas_reboque || '–'}</td>
                  <td style={td}>{x.marca_modelo || '–'}</td><td style={td}>{x.ano || '–'}</td><td style={td}>{x.cor || '–'}</td><td style={td}>{x.tipo || '–'}</td>
                  <td style={td}>{pode.editar ? (
                    <select style={{ ...s.lista, minWidth: 200, color: x.transportadora_id ? COR.texto : '#9a5800' }} value={x.transportadora_id || ''} onChange={(e) => vincular(x, e.target.value)}>
                      <option value="">— vincular —</option>
                      {(transps || []).filter((y) => y.ativo || y.id === x.transportadora_id).map((y) => <option key={y.id} value={y.id}>{y.nome}{tipoDe(y) === 'Autônomo' ? ' (autônomo)' : ''}</option>)}
                    </select>
                  ) : x.transportadora || <span style={{ color: COR.suave }}>–</span>}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{pode.editar && <button type="button" style={{ ...s.botaoSec, fontSize: 13, padding: '6px 12px' }} onClick={() => setC({ ...CAMINHAO_VAZIO, ...Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v ?? ''])), ativo: x.ativo })}>Editar</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
