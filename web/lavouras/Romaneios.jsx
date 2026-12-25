import React, { useEffect, useMemo, useState } from 'react';

/**
 * Lavoura › Romaneios de carregamento (server/rotas/romaneios.js). Feita primeiro para o celular: na chegada do
 * caminhão, fotografa a CNH e o CRLV (a leitura automática preenche os campos; a pessoa confere e corrige), escolhe
 * o talhão previsto (a variedade vem do plantio) e emite; o romaneio sai em A4 para imprimir. No computador: a lista
 * com a busca, o detalhe, o talhão efetivo, as correções (com motivo) e o cancelamento.
 */

import { API, pedir, fmtData, fmtArea, s, COR } from '../comum';
import Frota from './Frota';

const AMBAR = '#9a5800';
const AZUL = '#2853a8';
// lista: as células no meio da linha (uma linha ou duas ficam alinhadas)
const td = { ...s.td, verticalAlign: 'middle' };
const sub = { fontSize: 12, color: COR.suave, marginTop: 2 };
// voltar à lista: escuro e cheio, para achar fácil (no celular também)
const BOTAO_VOLTAR = { ...s.botao, background: '#1d2a22', color: '#fff', fontSize: 15, padding: '12px 20px', border: 0 };
const postar = (caminho, corpo) => pedir(caminho, { method: 'POST', body: JSON.stringify(corpo) });
const quando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');
const soDigitos = (v) => String(v ?? '').replace(/\D+/g, '');
const cpfFmt = (v) => { const c = soDigitos(v).slice(0, 11); return c.length > 9 ? `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}` : c.length > 6 ? `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6)}` : c.length > 3 ? `${c.slice(0, 3)}.${c.slice(3)}` : c; };
function cpfValido(v) {
  const c = soDigitos(v);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (n) => { let t = 0; for (let i = 0; i < n; i += 1) t += Number(c[i]) * (n + 1 - i); const r = (t * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}
const placaLimpa = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7);
const placaValida = (v) => /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(placaLimpa(v));
const urlApi = (c) => `${API}${c}`;
const kgFmt = (v) => (v == null || v === '' ? '–' : `${Number(v).toLocaleString('pt-BR')} kg`);
const pesoDigitado = (v) => { const n = Number(soDigitos(v)); return n ? n.toLocaleString('pt-BR') : ''; };
const pesoOk = (v) => { const n = Number(soDigitos(v)); return n >= 500 && n <= 99999; };
/** "agora" para o campo datetime-local (hora local). */
const agoraLocal = () => { const d = new Date(); d.setSeconds(0, 0); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const localParaIso = (v) => { const t = new Date(v); return Number.isFinite(t.getTime()) ? t.toISOString() : ''; };

/** Largura estreita (celular): uma coluna, botões grandes. */
function useEstreito(limite = 720) {
  const [estreito, setEstreito] = useState(() => typeof window !== 'undefined' && window.innerWidth < limite);
  useEffect(() => {
    const f = () => setEstreito(window.innerWidth < limite);
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, [limite]);
  return estreito;
}

/** Reduz a foto do celular (até 1600 px, JPEG) antes de mandar: a CNH continua legível e o envio fica leve. */
async function reduzirFoto(arquivo, max = 1600, qualidade = 0.82) {
  const url = URL.createObjectURL(arquivo);
  try {
    const img = await new Promise((ok, falha) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => falha(new Error('Não deu para abrir a foto.')); i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', qualidade).split(',')[1];
  } finally { URL.revokeObjectURL(url); }
}

const rotuloCampo = { ...s.campo, gap: 5 };
const entrada = (largo, erro) => ({ ...s.select, width: largo ? '100%' : 260, maxWidth: '100%', borderColor: erro ? COR.vermelho : COR.borda });
const secao = { ...s.painel, padding: '18px 18px', marginBottom: 14 };
const tituloSecao = { margin: '0 0 12px', fontSize: 16, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 };
const Bola = ({ n, ok }) => <span style={{ width: 24, height: 24, borderRadius: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 800, color: '#fff', background: ok ? COR.verdeForte : COR.suave }}>{ok ? '✓' : n}</span>;
const Situacao = ({ r }) => {
  const c = r.situacao === 'cancelado' ? { t: 'Cancelado', cor: COR.vermelho, fundo: '#fdecea' }
    : r.pesos?.completo && !r.destino_id ? { t: 'Aguarda destino', cor: AMBAR, fundo: '#fdf3e1' }
      : r.pesos?.completo ? { t: 'Pesado', cor: AZUL, fundo: '#e8eefb' }
      : { t: r.pesos?.pesagens === 1 ? 'Aguarda pesagem final' : 'Emitido', cor: COR.verdeForte, fundo: COR.verdeClaro };
  return <span style={{ padding: '2px 9px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, color: c.cor, background: c.fundo, whiteSpace: 'nowrap' }}>{c.t}</span>;
};

/** Foto de um documento: abre a câmera (no celular), manda, mostra a miniatura e devolve o que foi lido. */
function FotoDocumento({ tipo, rotulo, doc, aoLer, aoRemover, lido = 'Lido. Confira os campos abaixo.', grande }) {
  const [enviando, setEnviando] = useState(false);
  const [removendo, setRemovendo] = useState(false);
  const remover = async () => {
    if (!window.confirm(`Remover a foto da ${rotulo}? Ela é apagada (os campos preenchidos continuam; confira).`)) return;
    setRemovendo(true); setErro('');
    try { await postar(`/romaneios/documentos/${doc.id}/remover`, {}); aoRemover(); } catch (er) { setErro(er.message); } finally { setRemovendo(false); }
  };
  const [erro, setErro] = useState('');
  const escolher = async (e) => {
    const arq = e.target.files?.[0];
    e.target.value = '';
    if (!arq) return;
    setEnviando(true); setErro('');
    try {
      const conteudo = await reduzirFoto(arq);
      const r = await postar('/romaneios/documentos', { tipo, mime: 'image/jpeg', conteudo });
      aoLer({ ...r, previa: `data:image/jpeg;base64,${conteudo}` });
    } catch (er) { setErro(er.message); } finally { setEnviando(false); }
  };
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
      {doc?.previa && <img src={doc.previa} alt={rotulo} style={{ width: 96, height: 64, objectFit: 'cover', borderRadius: 8, border: `1px solid ${COR.borda}` }} />}
      <label style={{ ...(grande && !doc ? s.botao : s.botaoSec), display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, cursor: enviando ? 'wait' : 'pointer',
        padding: grande ? '16px 18px' : '12px 16px', fontSize: grande ? 16 : undefined, flex: grande ? '1 1 200px' : undefined }}>
        <span aria-hidden>📷</span>{enviando ? 'Lendo a foto…' : doc ? `Fotografar a ${rotulo} de novo` : `Fotografar a ${rotulo}`}
        <input type="file" accept="image/*" capture="environment" onChange={escolher} disabled={enviando} style={{ display: 'none' }} />
      </label>
      {doc && aoRemover && <button type="button" style={{ ...s.botaoSec, color: COR.vermelho, padding: '12px 14px' }} disabled={removendo} onClick={remover}>{removendo ? 'Removendo…' : 'Remover foto'}</button>}
      {doc && !doc.erro_leitura && doc.leitura && <span style={{ fontSize: 12.5, color: COR.verdeForte, fontWeight: 600 }}>{lido}</span>}
      {doc?.erro_leitura && <span style={{ fontSize: 12.5, color: AMBAR }}>{doc.erro_leitura}</span>}
      {doc?.leitura?.outro_documento && <span style={{ fontSize: 12.5, color: COR.vermelho, fontWeight: 600 }}>A foto não parece ser a {rotulo}.</span>}
      {erro && <span style={{ fontSize: 12.5, color: COR.vermelho }}>{erro}</span>}
    </div>
  );
}

function Campo({ rotulo, valor, aoMudar, erro, aviso, largo, ...resto }) {
  return (
    <label style={{ ...rotuloCampo, flex: largo ? '1 1 100%' : '1 1 220px' }}>
      {rotulo}
      <input style={entrada(true, erro)} value={valor} onChange={(e) => aoMudar(e.target.value)} {...resto} />
      {(erro || aviso) && <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500, fontSize: 12, color: erro ? COR.vermelho : AMBAR }}>{erro || aviso}</span>}
    </label>
  );
}

/** Novo romaneio: fazenda/safra/cultura → motorista (CNH) → caminhão (CRLV) → pesagem inicial → talhão → emitir. */
function NovoRomaneio({ opcoes, chegada, aoEmitir, aoCancelar }) {
  const estreito = useEstreito();
  const [d, setD] = useState({ fazenda_id: opcoes.padrao.fazenda_id || '', safra_id: opcoes.padrao.safra_id || '', motorista_nome: '', motorista_cpf: '', motorista_cnh: '',
    motorista_cnh_categoria: '', placa: '', veiculo_marca_modelo: '', transportadora_id: '', talhao_id: '', variedade: '', observacao: '', peso_inicial: '', ticket_inicial: '', pesado_em: agoraLocal() });
  const [veiculoDados, setVeiculoDados] = useState({});
  const [docs, setDocs] = useState({});
  const [faltando, setFaltando] = useState({ cnh: [], crlv: [] });
  const [validade, setValidade] = useState(null);
  const [talhoes, setTalhoes] = useState(null);
  const [culturas, setCulturas] = useState([]);
  const [culturaId, setCulturaId] = useState('');
  const [buscaTalhao, setBuscaTalhao] = useState('');
  const [tentou, setTentou] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const mudar = (c) => (v) => setD((x) => ({ ...x, [c]: v }));
  // cadastro: a placa preenche o caminhão e a transportadora
  const [transps, setTransps] = useState([]);
  const [cadastrado, setCadastrado] = useState(null);
  useEffect(() => { pedir('/romaneios/transportadoras').then((r) => setTransps(r.transportadoras.filter((t) => t.ativo))).catch(() => {}); }, []);
  useEffect(() => {
    if (!placaValida(d.placa)) { setCadastrado(null); return; }
    pedir(`/romaneios/caminhoes/placa/${placaLimpa(d.placa)}`).then((r) => {
      const c = r.caminhao;
      setCadastrado(c || false);
      if (c) {
        setD((x) => ({ ...x, veiculo_marca_modelo: x.veiculo_marca_modelo || c.marca_modelo || '', transportadora_id: x.transportadora_id || c.transportadora_id || '' }));
        setVeiculoDados((v) => ({ ...v, ano_fabricacao: v.ano_fabricacao || c.ano || undefined, cor: v.cor || c.cor || undefined }));
      }
    }).catch(() => setCadastrado(null));
  }, [placaLimpa(d.placa)]);

  useEffect(() => {
    if (!d.fazenda_id || !d.safra_id) { setTalhoes(null); setCulturas([]); return; }
    setTalhoes(null);
    // a cultura abre na que já está plantada (a de maior área plantada na fazenda e safra)
    pedir(`/romaneios/talhoes?fazenda_id=${d.fazenda_id}&safra_id=${d.safra_id}`).then((r) => {
      setTalhoes(r.talhoes); setCulturas(r.culturas || []); setCulturaId(r.cultura_padrao == null ? '' : String(r.cultura_padrao));
    }).catch((e) => setErro(e.message));
    setD((x) => ({ ...x, talhao_id: '', variedade: '' }));
  }, [d.fazenda_id, d.safra_id]);

  const leuCnh = (r) => {
    setDocs((x) => ({ ...x, cnh: r }));
    const c = r.leitura?.campos || {};
    setD((x) => ({ ...x, motorista_nome: c.motorista_nome || x.motorista_nome, motorista_cpf: c.motorista_cpf ? cpfFmt(c.motorista_cpf) : x.motorista_cpf,
      motorista_cnh: c.motorista_cnh || x.motorista_cnh, motorista_cnh_categoria: c.motorista_cnh_categoria || x.motorista_cnh_categoria }));
    setFaltando((x) => ({ ...x, cnh: r.leitura?.faltando || [] }));
    setValidade(c.validade ? { data: c.validade, vencida: c.vencida } : null);
  };
  const leuCrlv = (r) => {
    setDocs((x) => ({ ...x, crlv: r }));
    const c = r.leitura?.campos || {};
    setD((x) => ({ ...x, placa: c.placa || x.placa, veiculo_marca_modelo: c.veiculo_marca_modelo || x.veiculo_marca_modelo }));
    setVeiculoDados(c.veiculo_dados || {});
    setFaltando((x) => ({ ...x, crlv: r.leitura?.faltando || [] }));
  };

  // chegada do celular: as 2 fotos já foram tiradas e lidas; preenche como se tivessem sido tiradas aqui
  useEffect(() => {
    if (!chegada) return;
    const comPrevia = (x) => ({ ...x, previa: urlApi(`/romaneios/documentos/${x.id}`) });
    if (chegada.cnh) leuCnh(comPrevia(chegada.cnh));
    if (chegada.crlv) leuCrlv(comPrevia(chegada.crlv));
    setD((x) => ({ ...x, placa: chegada.placa || x.placa, motorista_nome: chegada.motorista_nome || x.motorista_nome,
      motorista_cpf: chegada.motorista_cpf ? cpfFmt(chegada.motorista_cpf) : x.motorista_cpf, motorista_cnh: chegada.motorista_cnh || x.motorista_cnh,
      motorista_cnh_categoria: chegada.motorista_cnh_categoria || x.motorista_cnh_categoria }));
  }, [chegada?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const talhao = talhoes?.find((t) => String(t.id) === String(d.talhao_id));
  const filtrados = useMemo(() => {
    const b = buscaTalhao.trim().toLowerCase();
    return (talhoes || []).filter((t) => !culturaId || String(t.cultura_id) === culturaId).filter((t) => !b || `${t.nome} ${t.cultura || ''} ${t.variedade || ''}`.toLowerCase().includes(b));
  }, [talhoes, buscaTalhao, culturaId]);

  const er = {
    motorista_nome: d.motorista_nome.trim().length < 3 && 'Informe o nome.',
    motorista_cpf: !cpfValido(d.motorista_cpf) && (soDigitos(d.motorista_cpf) ? 'CPF inválido: confira os números.' : 'Informe o CPF.'),
    motorista_cnh: soDigitos(d.motorista_cnh).length !== 11 && (soDigitos(d.motorista_cnh) ? 'São 11 números.' : 'Informe o nº da CNH.'),
    placa: !placaValida(d.placa) && (d.placa ? 'Placa inválida (ABC1234 ou ABC1D23).' : 'Informe a placa.'),
    talhao_id: !d.talhao_id && 'Escolha o talhão.',
    peso_inicial: !pesoOk(d.peso_inicial) && (soDigitos(d.peso_inicial) ? 'Peso em kg, entre 500 e 99.999.' : 'Informe o peso da pesagem inicial.'),
    pesado_em: !localParaIso(d.pesado_em) && 'Informe a data e a hora.',
  };
  const okPesagem = !er.peso_inicial && !er.pesado_em;
  const okMotorista = !er.motorista_nome && !er.motorista_cpf && !er.motorista_cnh;
  const okCaminhao = !er.placa;
  const pronto = okMotorista && okCaminhao && okPesagem && !er.talhao_id && d.fazenda_id && d.safra_id;
  const mostrar = (c) => (tentou ? er[c] : null);

  const emitir = async () => {
    setTentou(true);
    if (!pronto) { setErro('Faltam dados obrigatórios: veja os campos em vermelho.'); return; }
    setSalvando(true); setErro('');
    try {
      const r = await postar('/romaneios', { ...d, motorista_cpf: soDigitos(d.motorista_cpf), placa: placaLimpa(d.placa), veiculo_dados: veiculoDados,
        peso_inicial: soDigitos(d.peso_inicial), pesado_em: localParaIso(d.pesado_em),
        documentos: [docs.cnh?.id, docs.crlv?.id].filter(Boolean), chegada_id: chegada?.id || undefined });
      aoEmitir(r.romaneio);
    } catch (e) { setErro(e.message); } finally { setSalvando(false); }
  };

  return (
    <div style={{ maxWidth: 820 }}>
      {chegada && (
        <div style={{ background: '#e8eefb', color: AZUL, padding: '10px 14px', borderRadius: 10, marginBottom: 12, fontSize: 13.5, fontWeight: 600 }}>
          Chegada do celular de {quando(chegada.enviado_em)}{chegada.enviado_por_nome ? ` (${chegada.enviado_por_nome})` : ''}: as fotos e o que foi lido já estão abaixo. Confira e complete.
        </div>
      )}
      <section style={secao}>
        <h2 style={tituloSecao}><Bola n={1} ok={d.fazenda_id && d.safra_id} />Fazenda, safra e cultura</h2>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <label style={{ ...rotuloCampo, flex: '1 1 220px' }}>Fazenda
            <select style={{ ...s.lista, width: '100%' }} value={d.fazenda_id} onChange={(e) => mudar('fazenda_id')(e.target.value)}>
              <option value="">Escolha…</option>
              {opcoes.fazendas.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </select>
          </label>
          <label style={{ ...rotuloCampo, flex: '1 1 160px' }}>Safra
            <select style={{ ...s.lista, width: '100%' }} value={d.safra_id} onChange={(e) => mudar('safra_id')(e.target.value)}>
              <option value="">Escolha…</option>
              {opcoes.safras.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </select>
          </label>
          <label style={{ ...rotuloCampo, flex: '1 1 200px' }}>Cultura
            <select style={{ ...s.lista, width: '100%' }} value={culturaId} disabled={!culturas.length}
              onChange={(e) => { setCulturaId(e.target.value); setD((x) => ({ ...x, talhao_id: '', variedade: '' })); }}>
              <option value="">Todas</option>
              {culturas.map((c) => <option key={c.id} value={c.id}>{c.nome}{c.area_plantada > 0 ? ` · ${fmtArea(c.area_plantada)} ha plantados` : ' · sem plantio'}</option>)}
            </select>
          </label>
        </div>
      </section>

      <section style={secao}>
        <h2 style={tituloSecao}><Bola n={2} ok={okMotorista} />Motorista</h2>
        <FotoDocumento tipo="cnh" rotulo="CNH" doc={docs.cnh} aoLer={leuCnh} aoRemover={() => { setDocs((x) => ({ ...x, cnh: null })); setFaltando((x) => ({ ...x, cnh: [] })); setValidade(null); }} />
        {faltando.cnh.length > 0 && <div style={{ fontSize: 12.5, color: AMBAR, marginBottom: 10 }}>Não deu para ler: {faltando.cnh.join(', ')}. Preencha à mão.</div>}
        {validade?.vencida && <div style={{ fontSize: 12.5, color: COR.vermelho, fontWeight: 600, marginBottom: 10 }}>⚠ CNH vencida em {fmtData(validade.data)}.</div>}
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo largo rotulo="Nome completo" valor={d.motorista_nome} aoMudar={(v) => mudar('motorista_nome')(v.toUpperCase())} erro={mostrar('motorista_nome')} autoComplete="off" />
          <Campo rotulo="CPF" valor={d.motorista_cpf} aoMudar={(v) => mudar('motorista_cpf')(cpfFmt(v))} erro={mostrar('motorista_cpf') || (soDigitos(d.motorista_cpf).length === 11 && er.motorista_cpf)} inputMode="numeric" autoComplete="off" />
          <Campo rotulo="Nº da CNH" valor={d.motorista_cnh} aoMudar={(v) => mudar('motorista_cnh')(soDigitos(v).slice(0, 11))} erro={mostrar('motorista_cnh')} inputMode="numeric" autoComplete="off" />
          <label style={{ ...rotuloCampo, flex: '0 1 120px' }}>Categoria
            <select style={{ ...s.lista, width: '100%' }} value={d.motorista_cnh_categoria} onChange={(e) => mudar('motorista_cnh_categoria')(e.target.value)}>
              <option value="">–</option>
              {['A', 'B', 'C', 'D', 'E', 'AB', 'AC', 'AD', 'AE'].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </div>
      </section>

      <section style={secao}>
        <h2 style={tituloSecao}><Bola n={3} ok={okCaminhao} />Caminhão</h2>
        <FotoDocumento tipo="crlv" rotulo="CRLV" doc={docs.crlv} aoLer={leuCrlv} aoRemover={() => { setDocs((x) => ({ ...x, crlv: null })); setFaltando((x) => ({ ...x, crlv: [] })); setVeiculoDados({}); }} />
        {faltando.crlv.length > 0 && <div style={{ fontSize: 12.5, color: AMBAR, marginBottom: 10 }}>Não deu para ler: {faltando.crlv.join(', ')}. Preencha à mão.</div>}
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Placa" valor={d.placa} aoMudar={(v) => mudar('placa')(placaLimpa(v))} erro={mostrar('placa')} autoComplete="off" autoCapitalize="characters" />
          <Campo rotulo="Marca / modelo" valor={d.veiculo_marca_modelo} aoMudar={(v) => mudar('veiculo_marca_modelo')(v.toUpperCase())} autoComplete="off" />
          <label style={{ ...rotuloCampo, flex: '1 1 220px' }}>Transportadora ou transportador
            <select style={{ ...s.lista, width: '100%' }} value={d.transportadora_id} onChange={(e) => mudar('transportadora_id')(e.target.value)}>
              <option value="">— sem transportadora —</option>
              {transps.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
            </select>
          </label>
        </div>
        {cadastrado && <div style={{ fontSize: 12.5, color: COR.verdeForte, marginTop: 8 }}>✓ Caminhão do cadastro{cadastrado.placas_reboque ? ` · reboque ${cadastrado.placas_reboque}` : ''}{cadastrado.tipo ? ` · ${cadastrado.tipo}` : ''}{cadastrado.transportadora ? ` · ${cadastrado.transportadora}` : ''}</div>}
        {cadastrado === false && <div style={{ fontSize: 12.5, color: COR.suave, marginTop: 8 }}>Placa nova: o caminhão entra no cadastro ao emitir.</div>}
        {Object.keys(veiculoDados).length > 0 && (
          <div style={{ fontSize: 12.5, color: COR.suave, marginTop: 8 }}>
            Do CRLV: {[veiculoDados.ano_fabricacao && `ano ${veiculoDados.ano_fabricacao}${veiculoDados.ano_modelo ? `/${veiculoDados.ano_modelo}` : ''}`, veiculoDados.cor, veiculoDados.especie_tipo,
              veiculoDados.municipio && `${veiculoDados.municipio}${veiculoDados.uf ? `/${veiculoDados.uf}` : ''}`].filter(Boolean).join(' · ')}
          </div>
        )}
      </section>

      <section style={secao}>
        <h2 style={tituloSecao}><Bola n={4} ok={okPesagem} />Pesagem inicial</h2>
        <div style={{ fontSize: 12.5, color: COR.suave, marginBottom: 10 }}>
          O peso do ticket do Satellite (vazio ou cheio). A 2ª pesagem é registrada depois, no romaneio; o líquido é o maior menos o menor.
          A captura direto da balança entra quando a integração estiver pronta.
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Peso (kg)" valor={d.peso_inicial} aoMudar={(v) => mudar('peso_inicial')(pesoDigitado(v))} erro={mostrar('peso_inicial')} inputMode="numeric" autoComplete="off" />
          <Campo rotulo="Nº do ticket da balança" valor={d.ticket_inicial} aoMudar={mudar('ticket_inicial')} autoComplete="off" />
          <Campo rotulo="Data e hora da pesagem" type="datetime-local" valor={d.pesado_em} aoMudar={mudar('pesado_em')} erro={mostrar('pesado_em')} />
        </div>
      </section>

      <section style={secao}>
        <h2 style={tituloSecao}><Bola n={5} ok={Boolean(talhao)} />Talhão previsto</h2>
        {!d.fazenda_id || !d.safra_id ? <div style={s.aviso}>Escolha a fazenda e a safra.</div> : !talhoes ? <div style={s.aviso}>Carregando os talhões…</div> : !talhoes.length ? (
          <div style={s.aviso}>Nenhum talhão com cultivo ativo nessa fazenda e safra.</div>
        ) : (
          <>
            {talhoes.length > 8 && <input style={{ ...entrada(true), marginBottom: 10 }} placeholder="Procurar talhão, cultura ou variedade" value={buscaTalhao} onChange={(e) => setBuscaTalhao(e.target.value)} />}
            <div style={{ display: 'grid', gridTemplateColumns: estreito ? '1fr' : 'repeat(auto-fill, minmax(220px, 1fr))', gap: 8, maxHeight: 360, overflowY: 'auto' }}>
              {filtrados.map((t) => {
                const sel = String(t.id) === String(d.talhao_id);
                return (
                  <button key={t.id} type="button" onClick={() => setD((x) => ({ ...x, talhao_id: t.id, variedade: t.variedade || '' }))}
                    style={{ textAlign: 'left', padding: '10px 12px', borderRadius: 10, cursor: 'pointer', fontFamily: 'inherit', fontSize: 14,
                      border: `2px solid ${sel ? COR.verdeForte : COR.borda}`, background: sel ? COR.verdeClaro : '#fff', color: COR.texto }}>
                    <div style={{ fontWeight: 700 }}>{t.nome_curto || t.nome}</div>
                    <div style={{ fontSize: 12, color: COR.suave }}>{[t.cultura, t.variedade || 'sem variedade no plantio'].filter(Boolean).join(' · ')}</div>
                  </button>
                );
              })}
            </div>
            {!filtrados.length && <div style={s.aviso}>Nenhum talhão {culturaId ? 'dessa cultura' : ''}{buscaTalhao ? ' com essa busca' : ''}.</div>}
            {talhao && talhao.variedades.length > 1 && (
              <label style={{ ...rotuloCampo, marginTop: 12 }}>Variedade (o talhão tem mais de uma)
                <select style={{ ...s.lista, width: '100%', maxWidth: 360 }} value={d.variedade} onChange={(e) => mudar('variedade')(e.target.value)}>
                  {talhao.variedades.map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              </label>
            )}
            {mostrar('talhao_id') && <div style={{ fontSize: 12.5, color: COR.vermelho, marginTop: 8 }}>{er.talhao_id}</div>}
          </>
        )}
      </section>

      <section style={secao}>
        <h2 style={tituloSecao}><Bola n={6} ok={pronto} />Conferir e emitir</h2>
        <label style={{ ...rotuloCampo, marginBottom: 12 }}>Observação (opcional)
          <textarea style={{ ...entrada(true), height: 70, lineHeight: 1.4, padding: 10, resize: 'vertical' }} value={d.observacao} onChange={(e) => mudar('observacao')(e.target.value)} />
        </label>
        {talhao && okMotorista && okCaminhao && (
          <div style={{ fontSize: 13.5, lineHeight: 1.6, background: '#f7f8fa', borderRadius: 10, padding: '10px 14px', marginBottom: 12 }}>
            <b>{d.motorista_nome}</b> · CPF {cpfFmt(d.motorista_cpf)} · CNH {d.motorista_cnh}{d.motorista_cnh_categoria ? ` (${d.motorista_cnh_categoria})` : ''}<br />
            Placa <b>{placaLimpa(d.placa)}</b>{d.veiculo_marca_modelo ? ` · ${d.veiculo_marca_modelo}` : ''}<br />
            {opcoes.fazendas.find((f) => String(f.id) === String(d.fazenda_id))?.nome} · {opcoes.safras.find((x) => String(x.id) === String(d.safra_id))?.nome} · talhão <b>{talhao.nome_curto || talhao.nome}</b>{d.variedade ? ` · ${d.variedade}` : ''}
            {okPesagem && <><br />Pesagem inicial <b>{d.peso_inicial} kg</b>{d.ticket_inicial ? ` · ticket ${d.ticket_inicial}` : ''}</>}
          </div>
        )}
        {erro && <div style={s.erro}>{erro}</div>}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" style={{ ...s.botao, padding: '14px 22px', fontSize: 15, flex: estreito ? '1 1 100%' : '0 0 auto', opacity: salvando ? 0.7 : 1 }} disabled={salvando} onClick={emitir}>
            {salvando ? 'Emitindo…' : 'Emitir romaneio'}
          </button>
          <button type="button" style={{ ...s.botaoSec, flex: estreito ? '1 1 100%' : '0 0 auto' }} onClick={aoCancelar}>Voltar</button>
        </div>
      </section>
    </div>
  );
}

/**
 * No celular, na chegada do caminhão: primeiro o caminhão (a foto do CRLV ou a placa digitada). A placa traz o
 * cadastro e o último motorista que veio com ele; se for outro, "Outro motorista" e a foto da CNH. Enviar ao portal:
 * o romaneio é emitido no computador, a partir da chegada (a fila "Chegadas do celular" na lista).
 */
function CapturaCelular({ aoVoltar, aoPreencherTudo }) {
  const [docs, setDocs] = useState({});
  const [placa, setPlaca] = useState('');
  const [achado, setAchado] = useState(null); // { caminhao, ultimo_motorista } da placa; null = ainda não buscou
  const [outro, setOutro] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const [enviados, setEnviados] = useState([]);
  const placaOk = placaValida(placa);
  useEffect(() => {
    setAchado(null); setOutro(false);
    if (!placaOk) return undefined;
    let vivo = true;
    pedir(`/romaneios/caminhoes/placa/${placaLimpa(placa)}`).then((r) => { if (vivo) setAchado(r); }).catch(() => { if (vivo) setAchado({ caminhao: null, ultimo_motorista: null }); });
    return () => { vivo = false; };
  }, [placaLimpa(placa)]); // eslint-disable-line react-hooks/exhaustive-deps
  const cam = achado?.caminhao;
  const ultimo = achado?.ultimo_motorista;
  const usaUltimo = Boolean(ultimo) && !outro;
  const nomeCnh = docs.cnh?.leitura?.campos?.motorista_nome;
  const faltaCrlv = achado && !cam && !docs.crlv;
  const okCaminhao = placaOk && achado && !faltaCrlv;
  const okMotorista = usaUltimo || Boolean(docs.cnh);
  const pronto = okCaminhao && okMotorista;
  const leuCrlv = (x) => { setDocs((d) => ({ ...d, crlv: x })); const p = x.leitura?.campos?.placa; if (p) setPlaca(placaLimpa(p)); };
  const limpar = () => { setDocs({}); setPlaca(''); setAchado(null); setOutro(false); };
  const enviar = async () => {
    setEnviando(true); setErro('');
    try {
      await postar('/romaneios/chegadas', { placa: placaLimpa(placa), crlv: docs.crlv?.id, cnh: usaUltimo ? undefined : docs.cnh?.id });
      setEnviados((x) => [{ nome: usaUltimo ? ultimo.nome : nomeCnh, placa: placaLimpa(placa), em: new Date().toISOString() }, ...x]);
      limpar();
      window.scrollTo(0, 0);
    } catch (e) { setErro(e.message); } finally { setEnviando(false); }
  };
  const faltas = [!placaOk && 'a placa (foto do CRLV ou digitada)', faltaCrlv && 'a foto do CRLV (caminhão fora do cadastro)', placaOk && achado && !okMotorista && 'a foto da CNH'].filter(Boolean);
  return (
    <div style={{ maxWidth: 560 }}>
      <section style={{ ...secao, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" style={BOTAO_VOLTAR} onClick={aoVoltar}>← Voltar aos romaneios</button>
        <h2 style={{ ...tituloSecao, margin: 0 }}>Chegada do caminhão</h2>
      </section>
      {enviados[0] && (
        <div style={{ background: COR.verdeClaro, color: COR.verdeForte, padding: '12px 16px', borderRadius: 12, marginBottom: 12, fontWeight: 700 }}>
          ✓ Enviado ao portal: {[enviados[0].placa, enviados[0].nome].filter(Boolean).join(' · ')}.
          <div style={{ fontWeight: 500, fontSize: 13, marginTop: 4 }}>O romaneio é emitido no computador. Próximo caminhão: comece pelo CRLV.</div>
        </div>
      )}
      <section style={secao}>
        <h2 style={tituloSecao}><Bola n={1} ok={Boolean(okCaminhao)} />Caminhão</h2>
        <FotoDocumento grande tipo="crlv" rotulo="CRLV" doc={docs.crlv} aoLer={leuCrlv} aoRemover={() => setDocs((d) => ({ ...d, crlv: null }))}
          lido={docs.crlv?.leitura?.campos?.placa ? 'Placa lida: confira abaixo.' : 'Foto recebida: digite a placa abaixo.'} />
        <Campo largo rotulo={docs.crlv ? 'Placa' : 'Ou digite a placa'} valor={placa} aoMudar={(v) => setPlaca(placaLimpa(v))} autoComplete="off" autoCapitalize="characters"
          erro={placa && !placaOk && placa.length >= 7 ? 'Placa inválida (ABC1234 ou ABC1D23).' : null} />
        {placaOk && !achado && <div style={{ fontSize: 13, color: COR.suave, marginTop: 8 }}>Procurando o caminhão…</div>}
        {cam && <div style={{ fontSize: 13.5, color: COR.verdeForte, marginTop: 8, fontWeight: 600 }}>✓ Caminhão do cadastro{cam.marca_modelo ? ` · ${cam.marca_modelo}` : ''}{cam.transportadora ? ` · ${cam.transportadora}` : ''}</div>}
        {achado && !cam && <div style={{ fontSize: 13.5, color: AMBAR, marginTop: 8, fontWeight: 600 }}>Caminhão novo: {docs.crlv ? 'entra no cadastro com o romaneio.' : 'tire a foto do CRLV.'}</div>}
      </section>
      {placaOk && achado && (
        <section style={secao}>
          <h2 style={tituloSecao}><Bola n={2} ok={okMotorista} />Motorista</h2>
          {ultimo && (
            <div style={{ border: `2px solid ${usaUltimo ? COR.verdeForte : COR.borda}`, background: usaUltimo ? COR.verdeClaro : '#fff', borderRadius: 12, padding: '12px 14px', marginBottom: 12 }}>
              <div style={{ fontSize: 12, color: COR.suave, fontWeight: 600 }}>Último motorista com esse caminhão ({fmtData(ultimo.em)})</div>
              <div style={{ fontSize: 16, fontWeight: 800, marginTop: 2 }}>{ultimo.nome}</div>
              <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                <button type="button" style={{ ...(usaUltimo ? s.botao : s.botaoSec), flex: '1 1 140px', padding: '12px 14px' }} onClick={() => setOutro(false)}>{usaUltimo ? '✓ É ele' : 'É ele'}</button>
                <button type="button" style={{ ...(outro ? s.botao : s.botaoSec), flex: '1 1 140px', padding: '12px 14px' }} onClick={() => setOutro(true)}>Outro motorista</button>
              </div>
            </div>
          )}
          {!usaUltimo && (
            <FotoDocumento grande tipo="cnh" rotulo="CNH" doc={docs.cnh} aoLer={(x) => setDocs((d) => ({ ...d, cnh: x }))} aoRemover={() => setDocs((d) => ({ ...d, cnh: null }))}
              lido={nomeCnh ? `Lido: ${nomeCnh}` : 'Foto recebida.'} />
          )}
        </section>
      )}
      <section style={secao}>
        {erro && <div style={s.erro}>{erro}</div>}
        <button type="button" style={{ ...s.botao, width: '100%', padding: '16px 22px', fontSize: 16, opacity: pronto && !enviando ? 1 : 0.55 }} disabled={!pronto || enviando} onClick={enviar}>
          {enviando ? 'Enviando…' : 'Enviar ao portal'}
        </button>
        {!pronto && faltas.length > 0 && <div style={{ fontSize: 12.5, color: COR.suave, marginTop: 8, textAlign: 'center' }}>Falta {faltas.join(' e ')}.</div>}
        <button type="button" style={{ ...s.botaoSec, width: '100%', marginTop: 12, fontSize: 13.5 }} onClick={aoPreencherTudo}>Emitir o romaneio completo aqui no celular</button>
      </section>
      {enviados.length > 1 && (
        <section style={{ ...secao, fontSize: 13, color: COR.suave }}>
          Enviados agora: {enviados.map((x) => [x.placa, quando(x.em).slice(-5)].filter(Boolean).join(' às ')).join(' · ')}
        </section>
      )}
    </div>
  );
}

/** Fila das chegadas enviadas pelo celular: no computador, emite o romaneio de cada uma ou descarta. */
function Chegadas({ chegadas, pode, aoEmitir, aoMudar }) {
  const [erro, setErro] = useState('');
  if (!chegadas?.length) return null;
  const descartar = async (c) => {
    if (!window.confirm('Descartar essa chegada? As 2 fotos são apagadas e nenhum romaneio é emitido.')) return;
    try { await postar(`/romaneios/chegadas/${c.id}/descartar`, {}); aoMudar(); } catch (e) { setErro(e.message); }
  };
  return (
    <section style={{ ...secao, border: `2px solid ${AZUL}` }}>
      <h2 style={{ ...tituloSecao, color: AZUL }}>📱 Chegadas do celular aguardando o romaneio ({chegadas.length})</h2>
      {erro && <div style={s.erro}>{erro}</div>}
      {chegadas.map((c) => {
        const m = c.cnh?.leitura?.campos || {};
        const v = c.crlv?.leitura?.campos || {};
        return (
          <div key={c.id} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '10px 0', borderTop: `1px solid ${COR.linha}` }}>
            {[c.cnh, c.crlv].filter(Boolean).map((d) => <img key={d.id} src={urlApi(`/romaneios/documentos/${d.id}`)} alt={d.tipo} style={{ width: 72, height: 48, objectFit: 'cover', borderRadius: 6, border: `1px solid ${COR.borda}` }} />)}
            <div style={{ flex: '1 1 220px', minWidth: 0 }}>
              <div style={{ fontWeight: 700 }}>{[c.placa_fmt || v.placa, c.motorista_nome || m.motorista_nome].filter(Boolean).join(' · ') || 'Sem leitura: confira nas fotos'}</div>
              {c.motorista_origem === 'ultimo' && <div style={sub}>Motorista: o último desse caminhão (confirmado no celular, sem foto da CNH)</div>}
              <div style={sub}>Chegou {quando(c.enviado_em)}{c.enviado_por_nome ? ` · enviado por ${c.enviado_por_nome}` : ''}</div>
            </div>
            {pode.incluir && <button type="button" style={s.botao} onClick={() => aoEmitir(c)}>Emitir romaneio</button>}
            {pode.incluir && <button type="button" style={{ ...s.botaoSec, color: COR.vermelho }} onClick={() => descartar(c)}>Descartar</button>}
          </div>
        );
      })}
    </section>
  );
}

/** Destino da carga (na pesagem de saída): armazém da fazenda ou contrato liberado para entrega. */
function EscolhaDestino({ destinos, valor, aoMudar, salvo }) {
  if (!destinos) return <div style={s.aviso}>Carregando os destinos…</div>;
  const lista = valor.tipo === 'contrato' ? destinos.contratos : destinos.armazens;
  // o salvo continua na lista mesmo se saiu (contrato deixou de estar liberado)
  const comSalvo = salvo?.destino_id && salvo.destino_tipo === valor.tipo && !lista.some((x) => x.id === String(salvo.destino_id))
    ? [{ id: String(salvo.destino_id), nome: `${salvo.destino} (salvo)` }, ...lista] : lista;
  return (
    <div style={{ flex: '1 1 100%' }}>
      <div style={{ ...rotuloCampo, marginBottom: 6 }}>Destino da carga{!salvo?.destino_id && <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500, color: COR.suave }}> · se ainda não tem (contrato não liberado), salve sem: fica "aguarda destino"</span>}</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
        {[['armazem', 'Armazém'], ['contrato', 'Contrato']].map(([k, rot]) => (
          <button key={k} type="button" onClick={() => aoMudar(valor.tipo === k && !salvo?.destino_id ? { tipo: '', id: '' } : { tipo: k, id: valor.tipo === k ? valor.id : '' })} style={{ ...(valor.tipo === k ? s.botao : s.botaoSec), minWidth: 140 }}>{valor.tipo === k ? '● ' : '○ '}{rot}</button>
        ))}
      </div>
      {valor.tipo && (
        <>
          <select style={{ ...s.lista, width: '100%', maxWidth: 520 }} value={valor.id} onChange={(e) => aoMudar({ ...valor, id: e.target.value })}>
            <option value="">{valor.tipo === 'contrato' ? 'Escolha o contrato…' : 'Escolha o armazém…'}</option>
            {comSalvo.map((x) => <option key={x.id} value={x.id}>{x.nome}{x.produto ? ` · ${x.produto}` : ''}{x.safra ? ` · ${x.safra}` : ''}{x.proprio === false ? ' (de terceiro)' : ''}</option>)}
          </select>
          {valor.tipo === 'contrato' && !destinos.contratos.length && <div style={{ fontSize: 12.5, color: AMBAR, marginTop: 6 }}>Nenhum contrato liberado para entrega. Marque "Liberado para entrega" no contrato, na tela Contratos.</div>}
          {valor.tipo === 'armazem' && !destinos.armazens_da_fazenda && destinos.armazens.length > 0 && <div style={{ fontSize: 12.5, color: COR.suave, marginTop: 6 }}>Nenhum armazém vinculado a esta fazenda: a lista mostra todos. Para mostrar só os da fazenda, vincule em Auditoria › Pontos de estoque × fazenda.</div>}
        </>
      )}
    </div>
  );
}

const NOMES_CAMPO = { destino_tipo: 'tipo do destino', destino_id: 'destino (id)', destino: 'destino', transportadora_id: 'transportadora (id)', transportadora: 'transportadora', motorista_nome: 'nome do motorista', motorista_cpf: 'CPF', motorista_cnh: 'CNH', motorista_cnh_categoria: 'categoria da CNH', placa: 'placa',
  veiculo_marca_modelo: 'marca/modelo', talhao_efetivo_id: 'talhão efetivo (id)', talhao_efetivo: 'talhão efetivo', variedade_efetiva: 'variedade efetiva', observacao: 'observação' };
const ACOES = { emitido: 'Emitiu', alterado: 'Alterou', cancelado: 'Cancelou', impresso: 'Abriu a folha para imprimir', pdf: 'Baixou o PDF', pesagem: 'Registrou pesagem', pesagem_removida: 'Removeu pesagem',
  documento_removido: 'Removeu foto', documento_anexado: 'Anexou foto' };
const detalheHist = (h) => {
  const d = h.detalhe || {};
  if (h.acao === 'pesagem' || h.acao === 'pesagem_removida') return `${kgFmt(d.peso)}${d.ticket ? ` · ticket ${d.ticket}` : ''} · pesado em ${quando(d.pesado_em)}`;
  if (h.acao === 'documento_removido' || h.acao === 'documento_anexado') return String(d.tipo || '').toUpperCase();
  return '';
};

/** Detalhe: dados, fotos, talhão efetivo, correções, cancelamento e histórico. */
function Detalhe({ id, opcoes, aoVoltar, aoMudar }) {
  const [x, setX] = useState(null);
  const [erro, setErro] = useState('');
  const [talhoes, setTalhoes] = useState(null);
  // apontamento do campo: "teve mudança de talhão ou variedade?" — não: o efetivo é o previsto; sim: o novo talhão e/ou variedade
  const [efetivo, setEfetivo] = useState({ mudou: '', talhao_efetivo_id: '', variedade_efetiva: '', observacao: '' });
  const [corrigir, setCorrigir] = useState(null);
  const [verHist, setVerHist] = useState(false);
  const [transps, setTransps] = useState([]);
  useEffect(() => { if (corrigir && !transps.length) pedir('/romaneios/transportadoras').then((t) => setTransps(t.transportadoras)).catch(() => {}); }, [Boolean(corrigir)]);
  const [ok, setOk] = useState('');
  const [nova, setNova] = useState({ peso: '', ticket: '', pesado_em: agoraLocal() });
  const [destino, setDestino] = useState({ tipo: '', id: '' });
  const [destinos, setDestinos] = useState(null);
  const carregar = () => pedir(`/romaneios/${id}`).then((r) => {
    setX(r);
    setDestino({ tipo: r.romaneio.destino_tipo || '', id: r.romaneio.destino_id ? String(r.romaneio.destino_id) : '' });
    // a 2ª pesagem é do mesmo ticket da 1ª: já vem preenchido
    if (r.pesagens.length === 1) setNova((n) => ({ ...n, ticket: n.ticket || r.pesagens[0].ticket || '' }));
    const m = r.romaneio;
    const mudou = m.variedade_efetiva || (m.talhao_efetivo_id && m.talhao_efetivo_id !== m.talhao_id) ? 'sim' : m.talhao_efetivo_id ? 'nao' : '';
    setEfetivo({ mudou, talhao_efetivo_id: String(m.talhao_efetivo_id || m.talhao_id), variedade_efetiva: m.variedade_efetiva || m.variedade || '', observacao: m.observacao || '' });
  }).catch((e) => setErro(e.message));
  useEffect(() => { carregar(); }, [id]);
  const r = x?.romaneio;
  useEffect(() => {
    if (!r || !opcoes.pode.editar || r.situacao === 'cancelado') return;
    pedir(`/romaneios/talhoes?fazenda_id=${r.fazenda_id}&safra_id=${r.safra_id}`).then((t) => setTalhoes(t.talhoes)).catch(() => {});
  }, [r?.id]);
  // os destinos (armazéns da fazenda e contratos liberados): para a pesagem de saída e para trocar o destino depois
  useEffect(() => {
    if (!r || r.situacao === 'cancelado' || destinos) return;
    if (x.pesagens.length >= 1) pedir(`/romaneios/destinos?fazenda_id=${r.fazenda_id}`).then(setDestinos).catch(() => setDestinos({ armazens: [], contratos: [], armazens_da_fazenda: false }));
  }, [r?.id, x?.pesagens.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const enviar = async (caminho, corpo, msg) => {
    setErro(''); setOk('');
    try { await postar(caminho, corpo); setOk(msg); setCorrigir(null); await carregar(); aoMudar(); return true; } catch (e) { setErro(e.message); return false; }
  };
  if (!x) return <section style={secao}>{erro ? <div style={s.erro}>{erro}</div> : <div style={s.aviso}>Carregando…</div>}</section>;
  const cancelado = r.situacao === 'cancelado';
  // um botão só salva tudo o que foi preenchido: a pesagem, o apontamento do campo e a observação
  const salvoMudou = r.variedade_efetiva || (r.talhao_efetivo_id && r.talhao_efetivo_id !== r.talhao_id) ? 'sim' : r.talhao_efetivo_id ? 'nao' : '';
  const variedadeSim = efetivo.variedade_efetiva.trim() !== (r.variedade || '') ? efetivo.variedade_efetiva.trim() : '';
  const pend = {
    pesagem: opcoes.pode.incluir && !cancelado && x.pesagens.length < 2 && soDigitos(nova.peso) !== '',
    apontamento: opcoes.pode.editar && !cancelado && efetivo.mudou !== '' && (efetivo.mudou !== salvoMudou
      || (efetivo.mudou === 'sim' && (String(efetivo.talhao_efetivo_id) !== String(r.talhao_efetivo_id) || variedadeSim !== (r.variedade_efetiva || '')))),
    observacao: opcoes.pode.editar && !cancelado && efetivo.observacao.trim() !== (r.observacao || ''),
    // trocar o destino depois das 2 pesagens
    destino: (r.destino_id ? opcoes.pode.editar : opcoes.pode.incluir) && !cancelado && r.pesos?.completo && Boolean(destino.id) && (destino.tipo !== (r.destino_tipo || '') || destino.id !== String(r.destino_id || '')),
  };
  const saida = x.pesagens.length === 1; // a próxima pesagem é a de saída: leva o destino
  const errosSalvar = [
    pend.pesagem && !pesoOk(nova.peso) && 'peso em kg, entre 500 e 99.999',
    pend.pesagem && !localParaIso(nova.pesado_em) && 'data e hora da pesagem',
    pend.pesagem && saida && destino.tipo && !destino.id && (destino.tipo === 'contrato' ? 'escolha o contrato (ou desmarque Contrato para salvar sem destino)' : 'escolha o armazém (ou desmarque Armazém)'),
    pend.apontamento && efetivo.mudou === 'sim' && String(efetivo.talhao_efetivo_id) === String(r.talhao_id) && !variedadeSim && 'no "Sim", escolha o talhão ou a variedade carregada',
  ].filter(Boolean);
  const algo = pend.pesagem || pend.apontamento || pend.observacao || pend.destino;
  const salvarTudo = async () => {
    setErro(''); setOk('');
    const feitos = [];
    try {
      if (pend.pesagem) {
        await postar(`/romaneios/${r.id}/pesagens`, { peso: soDigitos(nova.peso), ticket: nova.ticket, pesado_em: localParaIso(nova.pesado_em),
          ...(saida && destino.id ? { destino_tipo: destino.tipo, destino_id: destino.id } : {}) });
        feitos.push(saida ? (destino.id ? 'pesagem de saída e destino' : 'pesagem de saída (destino a definir)') : 'pesagem'); setNova({ peso: '', ticket: nova.ticket, pesado_em: agoraLocal() });
      }
      if (pend.destino) {
        await postar(`/romaneios/${r.id}/destino`, { destino_tipo: destino.tipo, destino_id: destino.id, motivo: 'Destino trocado' });
        feitos.push(r.destino_id ? 'destino trocado' : 'destino');
      }
      if (pend.apontamento || pend.observacao) {
        const corpo = pend.observacao ? { observacao: efetivo.observacao } : {};
        if (pend.apontamento) Object.assign(corpo, efetivo.mudou === 'sim' ? { talhao_efetivo_id: efetivo.talhao_efetivo_id, variedade_efetiva: variedadeSim } : { talhao_efetivo_id: r.talhao_id, variedade_efetiva: '' });
        await postar(`/romaneios/${r.id}/alterar`, corpo);
        if (pend.apontamento) feitos.push(efetivo.mudou === 'sim' ? 'apontamento (mudou)' : 'apontamento (carregou o previsto)');
        if (pend.observacao) feitos.push('observação');
      }
      setOk(`Salvo: ${feitos.join(', ')}.`);
    } catch (e) { setErro(`${feitos.length ? `Salvo: ${feitos.join(', ')}. ` : ''}${e.message}`); }
    await carregar(); aoMudar();
  };
  const linha = (rot, val) => <div style={{ minWidth: 0 }}><div style={{ ...s.campo, fontSize: 10.5 }}>{rot}</div><div style={{ fontSize: 14.5, fontWeight: 600, overflowWrap: 'anywhere' }}>{val || '–'}</div></div>;
  return (
    <div style={{ maxWidth: 980 }}>
      <section style={secao}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
          <button type="button" style={BOTAO_VOLTAR} onClick={aoVoltar}>← Voltar aos romaneios</button>
          <h2 style={{ ...s.secao, margin: 0 }}>{r.numero_fmt}</h2><Situacao r={r} />
          <span style={{ fontSize: 13, color: COR.suave }}>{r.fazenda} · emitido em {quando(r.emitido_em)}{r.emitido_por_nome ? ` por ${r.emitido_por_nome}` : ''}</span>
          <a href={urlApi(`/romaneios/${r.id}/pdf`)} download style={{ ...s.botaoSec, marginLeft: 'auto', textDecoration: 'none' }}>Baixar PDF</a>
          <a href={urlApi(`/romaneios/${r.id}/imprimir`)} target="_blank" rel="noreferrer" style={{ ...s.botao, textDecoration: 'none' }}>Imprimir</a>
        </div>
        {cancelado && <div style={{ ...s.erro, marginBottom: 12 }}>Cancelado em {quando(r.cancelado_em)}{r.cancelado_por_nome ? ` por ${r.cancelado_por_nome}` : ''}: {r.cancelado_motivo}</div>}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '12px 18px' }}>
          {linha('Motorista', r.motorista_nome)}{linha('CPF', r.motorista_cpf_fmt)}{linha('CNH', `${r.motorista_cnh}${r.motorista_cnh_categoria ? ` · ${r.motorista_cnh_categoria}` : ''}`)}
          {linha('Placa', r.placa_fmt)}{linha('Marca / modelo', r.veiculo_marca_modelo)}{linha('Transportadora', r.transportadora)}{linha('Safra', r.safra)}
          {linha('Talhão previsto', r.talhao)}{linha('Variedade', r.variedade)}{linha('Cultura', r.cultura)}
          {linha('Talhão efetivo', r.talhao_efetivo)}{linha('Variedade efetiva', r.variedade_efetiva)}{linha('Observação', r.observacao)}
          {linha('Destino', r.destino ? `${r.destino_tipo === 'contrato' ? 'Contrato' : 'Armazém'}: ${r.destino}` : null)}
        </div>
        {x.documentos.length > 0 && (
          <div style={{ display: 'flex', gap: 12, marginTop: 16, flexWrap: 'wrap' }}>
            {x.documentos.map((d) => (
              <div key={d.id} style={{ fontSize: 12, fontWeight: 700 }}>
                <a href={urlApi(`/romaneios/documentos/${d.id}`)} target="_blank" rel="noreferrer" style={{ textDecoration: 'none', color: COR.texto }}>
                  <img src={urlApi(`/romaneios/documentos/${d.id}`)} alt={d.tipo} style={{ display: 'block', width: 150, height: 100, objectFit: 'cover', borderRadius: 8, border: `1px solid ${COR.borda}` }} />
                </a>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                  {d.tipo.toUpperCase()}
                  {opcoes.pode.editar && !cancelado && (
                    <button type="button" style={{ background: 'none', border: 0, color: COR.vermelho, fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: 0, fontFamily: 'inherit' }} onClick={() => {
                      const motivo = window.prompt(`Remover a foto da ${d.tipo.toUpperCase()}? Ela é apagada do portal (fica no histórico que foi removida).\nMotivo (opcional):`);
                      if (motivo != null) enviar(`/romaneios/documentos/${d.id}/remover`, { motivo }, 'Foto removida.');
                    }}>Remover</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        {opcoes.pode.editar && !cancelado && ['cnh', 'crlv'].filter((t) => !x.documentos.some((d) => d.tipo === t)).length > 0 && (
          <div style={{ display: 'flex', gap: 12, marginTop: 14, flexWrap: 'wrap' }}>
            {['cnh', 'crlv'].filter((t) => !x.documentos.some((d) => d.tipo === t)).map((t) => (
              <FotoDocumento key={t} tipo={t} rotulo={t.toUpperCase()} doc={null}
                aoLer={(doc) => enviar(`/romaneios/${r.id}/documentos`, { documento_id: doc.id }, `Foto da ${t.toUpperCase()} anexada.`)} />
            ))}
          </div>
        )}
      </section>

      {ok && <div style={{ background: COR.verdeClaro, color: COR.verdeForte, padding: '10px 14px', borderRadius: 10, marginBottom: 12, fontWeight: 600 }}>{ok}</div>}
      {erro && <div style={s.erro}>{erro}</div>}

      <section style={secao}>
        <h2 style={tituloSecao}>Pesagens</h2>
        {x.pesagens.length === 0 && <div style={{ ...s.aviso, marginBottom: 10 }}>Sem pesagem.</div>}
        {x.pesagens.map((p, i) => (
          <div key={p.id} style={{ display: 'flex', gap: 12, alignItems: 'baseline', flexWrap: 'wrap', padding: '8px 0', borderTop: i ? `1px solid ${COR.linha}` : 'none' }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: COR.suave, minWidth: 130 }}>{i ? '2ª PESAGEM (FINAL)' : '1ª PESAGEM (INICIAL)'}</span>
            <b style={{ fontSize: 17 }}>{kgFmt(p.peso)}</b>
            <span style={{ fontSize: 13, color: COR.suave }}>{quando(p.pesado_em)}{p.ticket ? ` · ticket ${p.ticket}` : ''} · {p.origem === 'balanca' ? 'da balança' : 'digitada'}{p.registrado_por_nome ? ` por ${p.registrado_por_nome}` : ''}</span>
            {opcoes.pode.editar && !cancelado && (
              <button type="button" style={{ background: 'none', border: 0, color: COR.vermelho, fontSize: 12.5, fontWeight: 600, cursor: 'pointer', padding: 0, fontFamily: 'inherit', marginLeft: 'auto' }} onClick={() => {
                const motivo = window.prompt(`Remover a pesagem de ${kgFmt(p.peso)}? Ela fica no histórico.\nMotivo (obrigatório):`);
                if (motivo != null) enviar(`/romaneios/${r.id}/pesagens/${p.id}/remover`, { motivo }, 'Pesagem removida.');
              }}>Remover</button>
            )}
          </div>
        ))}
        {r.pesos?.completo && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginTop: 12, background: '#f7f8fa', borderRadius: 10, padding: '12px 14px' }}>
            {linha('Bruto (maior)', kgFmt(r.pesos.bruto))}{linha('Tara (menor)', kgFmt(r.pesos.tara))}
            <div><div style={{ ...s.campo, fontSize: 10.5 }}>Líquido</div><div style={{ fontSize: 20, fontWeight: 800, color: AZUL }}>{kgFmt(r.pesos.liquido)}</div></div>
            <div style={{ fontSize: 12.5, color: COR.suave, alignSelf: 'center' }}>{r.pesos.sequencia === 'vazio_cheio' ? 'Pesou vazio e depois cheio.' : 'Pesou cheio e depois vazio.'}</div>
          </div>
        )}
        {opcoes.pode.incluir && !cancelado && x.pesagens.length < 2 && (
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 12, paddingTop: 12, borderTop: `1px solid ${COR.linha}` }}>
            <Campo rotulo={x.pesagens.length ? 'Peso da 2ª pesagem (kg)' : 'Peso da pesagem inicial (kg)'} valor={nova.peso} aoMudar={(v) => setNova((n) => ({ ...n, peso: pesoDigitado(v) }))} inputMode="numeric" autoComplete="off" />
            <Campo rotulo="Nº do ticket da balança" valor={nova.ticket} aoMudar={(v) => setNova((n) => ({ ...n, ticket: v }))} autoComplete="off" />
            <Campo rotulo="Data e hora" type="datetime-local" valor={nova.pesado_em} aoMudar={(v) => setNova((n) => ({ ...n, pesado_em: v }))} />
            {saida && <EscolhaDestino destinos={destinos} valor={destino} aoMudar={setDestino} salvo={r} />}
          </div>
        )}
        {r.pesos?.completo && !cancelado && (r.destino_id ? opcoes.pode.editar : opcoes.pode.incluir) && (
          <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${COR.linha}` }}>
            {!r.destino_id && <div style={{ background: '#fdf3e1', color: AMBAR, borderRadius: 10, padding: '10px 14px', marginBottom: 10, fontWeight: 700, fontSize: 13.5 }}>Aguarda destino: escolha o armazém ou o contrato (quando for liberado) e salve.</div>}
            <EscolhaDestino destinos={destinos} valor={destino} aoMudar={setDestino} salvo={r} />
          </div>
        )}
      </section>

      {opcoes.pode.editar && !cancelado && (
        <section style={secao}>
          <h2 style={tituloSecao}>Apontamento do campo</h2>
          <div style={{ fontSize: 12.5, color: COR.suave, marginBottom: 10 }}>O que vier da folha do campo. O talhão previsto ({r.talhao}{r.variedade ? ` · ${r.variedade}` : ''}) não muda; o apontamento fica no histórico.</div>
          <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 8 }}>Teve mudança de talhão ou de variedade?</div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            {[['nao', 'Não, foi o previsto'], ['sim', 'Sim, mudou']].map(([v, t]) => (
              <button key={v} type="button" onClick={() => setEfetivo((y) => ({ ...y, mudou: v }))}
                style={{ ...(efetivo.mudou === v ? s.botao : s.botaoSec), minWidth: 170 }}>{efetivo.mudou === v ? '● ' : '○ '}{t}</button>
            ))}
          </div>
          {efetivo.mudou === 'sim' && (
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
              <label style={{ ...rotuloCampo, flex: '1 1 220px' }}>Talhão carregado
                <select style={{ ...s.lista, width: '100%' }} value={efetivo.talhao_efetivo_id} onChange={(e) => {
                  const t = talhoes?.find((y) => String(y.id) === e.target.value);
                  setEfetivo((v) => ({ ...v, talhao_efetivo_id: e.target.value, variedade_efetiva: t?.variedade || v.variedade_efetiva }));
                }}>
                  {(talhoes || []).map((t) => <option key={t.id} value={t.id}>{t.nome_curto || t.nome}{t.variedade ? ` · ${t.variedade}` : ''}{t.id === r.talhao_id ? ' (previsto)' : ''}</option>)}
                </select>
              </label>
              <Campo rotulo="Variedade carregada" valor={efetivo.variedade_efetiva} aoMudar={(v) => setEfetivo((y) => ({ ...y, variedade_efetiva: v.toUpperCase() }))} />
            </div>
          )}
          {efetivo.mudou && (
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <Campo largo rotulo="Observação" valor={efetivo.observacao} aoMudar={(v) => setEfetivo((y) => ({ ...y, observacao: v }))} />
            </div>
          )}
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: `1px solid ${COR.linha}` }}>
            {!corrigir ? (
              <button type="button" style={{ ...s.botaoSec, fontSize: 13 }} onClick={() => setCorrigir({ motorista_nome: r.motorista_nome, motorista_cpf: r.motorista_cpf_fmt, motorista_cnh: r.motorista_cnh, motorista_cnh_categoria: r.motorista_cnh_categoria || '', placa: r.placa, veiculo_marca_modelo: r.veiculo_marca_modelo || '', transportadora_id: r.transportadora_id || '', motivo: '' })}>
                Corrigir dados do motorista ou do caminhão
              </button>
            ) : (
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <Campo largo rotulo="Nome" valor={corrigir.motorista_nome} aoMudar={(v) => setCorrigir((c) => ({ ...c, motorista_nome: v.toUpperCase() }))} />
                <Campo rotulo="CPF" valor={corrigir.motorista_cpf} aoMudar={(v) => setCorrigir((c) => ({ ...c, motorista_cpf: cpfFmt(v) }))} inputMode="numeric" />
                <Campo rotulo="Nº da CNH" valor={corrigir.motorista_cnh} aoMudar={(v) => setCorrigir((c) => ({ ...c, motorista_cnh: soDigitos(v).slice(0, 11) }))} inputMode="numeric" />
                <Campo rotulo="Categoria" valor={corrigir.motorista_cnh_categoria} aoMudar={(v) => setCorrigir((c) => ({ ...c, motorista_cnh_categoria: v.toUpperCase().slice(0, 2) }))} />
                <Campo rotulo="Placa" valor={corrigir.placa} aoMudar={(v) => setCorrigir((c) => ({ ...c, placa: placaLimpa(v) }))} />
                <Campo rotulo="Marca / modelo" valor={corrigir.veiculo_marca_modelo} aoMudar={(v) => setCorrigir((c) => ({ ...c, veiculo_marca_modelo: v.toUpperCase() }))} />
                <label style={{ ...rotuloCampo, flex: '1 1 220px' }}>Transportadora ou transportador
                  <select style={{ ...s.lista, width: '100%' }} value={corrigir.transportadora_id} onChange={(e) => setCorrigir((c) => ({ ...c, transportadora_id: e.target.value }))}>
                    <option value="">— sem transportadora —</option>
                    {transps.filter((t) => t.ativo || t.id === corrigir.transportadora_id).map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
                  </select>
                </label>
                <Campo largo rotulo="Motivo da correção (obrigatório)" valor={corrigir.motivo} aoMudar={(v) => setCorrigir((c) => ({ ...c, motivo: v }))} />
                <button type="button" style={s.botao} onClick={() => enviar(`/romaneios/${r.id}/alterar`, { ...corrigir, motorista_cpf: soDigitos(corrigir.motorista_cpf) }, 'Correção salva; o original ficou no histórico.')}>Salvar correção</button>
                <button type="button" style={s.botaoSec} onClick={() => setCorrigir(null)}>Desistir</button>
              </div>
            )}
          </div>
        </section>
      )}

      {(opcoes.pode.incluir || opcoes.pode.editar) && !cancelado && (
        <section style={{ ...secao, position: 'sticky', bottom: 8, zIndex: 2, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', boxShadow: algo ? '0 4px 18px rgba(0,0,0,.12)' : undefined }}>
          <button type="button" style={{ ...s.botao, padding: '13px 26px', fontSize: 15 }} disabled={!algo || errosSalvar.length > 0} onClick={salvarTudo}>Salvar</button>
          <span style={{ fontSize: 13, color: errosSalvar.length ? COR.vermelho : !algo && ok ? COR.verdeForte : COR.suave, fontWeight: !algo && ok ? 700 : 400 }}>
            {errosSalvar.length ? `Falta: ${errosSalvar.join('; ')}.` : algo ? `Vai salvar: ${[pend.pesagem && (saida ? (destino.id ? 'pesagem de saída e destino' : 'pesagem de saída, sem destino (fica "aguarda destino")') : x.pesagens.length ? '2ª pesagem' : 'pesagem'), pend.destino && 'destino', pend.apontamento && 'apontamento do campo', pend.observacao && 'observação'].filter(Boolean).join(', ')}.` : ok || 'Nada para salvar.'}
          </span>
        </section>
      )}

      <section style={secao}>
        {/* fechado; clicar abre */}
        <button type="button" onClick={() => setVerHist((v) => !v)} style={{ ...tituloSecao, margin: 0, background: 'none', border: 0, padding: 0, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left' }}>
          <span style={{ fontSize: 13, color: COR.suave }}>{verHist ? '▾' : '▸'}</span>Histórico<span style={{ fontSize: 13, fontWeight: 500, color: COR.suave }}>({x.historico.length})</span>
        </button>
        {verHist && x.historico.map((h, i) => (
          <div key={i} style={{ padding: '7px 0', borderTop: i ? `1px solid ${COR.linha}` : 'none', fontSize: 13.5 }}>
            <b>{quando(h.quando)}</b> · {h.usuario_nome || '–'} · {ACOES[h.acao] || h.acao}{detalheHist(h) ? ` · ${detalheHist(h)}` : ''}
            {h.acao === 'alterado' && Array.isArray(h.detalhe) && h.detalhe.map((m, k) => (
              <div key={k} style={{ fontSize: 12.5, color: COR.suave, marginLeft: 12 }}>{NOMES_CAMPO[m.campo] || m.campo}: <s>{m.antes ?? '–'}</s> → <b style={{ color: COR.texto }}>{m.depois ?? '–'}</b></div>
            ))}
            {h.motivo && <div style={{ fontSize: 12.5, color: COR.suave, marginLeft: 12 }}>Motivo: {h.motivo}</div>}
          </div>
        ))}
      </section>

      {opcoes.pode.excluir && !cancelado && (
        <section style={{ ...secao, borderLeft: `4px solid ${COR.vermelho}` }}>
          <button type="button" style={{ ...s.botaoSec, color: COR.vermelho }} onClick={() => {
            const motivo = window.prompt(`Cancelar o romaneio ${r.numero_fmt}?\nMotivo (obrigatório):`);
            if (motivo != null) enviar(`/romaneios/${r.id}/cancelar`, { motivo }, 'Romaneio cancelado.');
          }}>Cancelar romaneio</button>
        </section>
      )}
    </div>
  );
}

/** Lista, novo e detalhe. */
export default function Romaneios() {
  const estreito = useEstreito();
  const [opcoes, setOpcoes] = useState(null);
  const [erro, setErro] = useState('');
  const [modo, setModo] = useState({ tela: 'lista' });
  const [lista, setLista] = useState(null);
  const [busca, setBusca] = useState('');
  const [fazenda, setFazenda] = useState('');
  const [emitido, setEmitido] = useState(null);
  const [recarga, setRecarga] = useState(0);
  const [chegadas, setChegadas] = useState(null);

  // celular: a tela não corre de um lado para o outro (só rola para baixo; o zoom continua)
  useEffect(() => {
    if (!estreito) return undefined;
    const els = [document.documentElement, document.body];
    const antes = els.map((e) => [e.style.overflowX, e.style.touchAction, e.style.overscrollBehaviorX]);
    els.forEach((e) => { e.style.overflowX = 'hidden'; e.style.touchAction = 'pan-y pinch-zoom'; e.style.overscrollBehaviorX = 'none'; });
    return () => els.forEach((e, i) => { [e.style.overflowX, e.style.touchAction, e.style.overscrollBehaviorX] = antes[i]; });
  }, [estreito]);
  // as chegadas do celular: na lista, atualiza a cada 30 s (o computador da balança vê quem chegou)
  useEffect(() => {
    if (!opcoes || modo.tela !== 'lista') return undefined;
    const buscar = () => pedir('/romaneios/chegadas').then((r) => setChegadas(r.chegadas)).catch(() => {});
    buscar();
    const h = setInterval(buscar, 30000);
    return () => clearInterval(h);
  }, [opcoes, modo.tela, recarga]);

  useEffect(() => { pedir('/romaneios/opcoes').then(setOpcoes).catch((e) => setErro(e.message)); }, []);
  useEffect(() => {
    if (!opcoes) return undefined;
    const h = setTimeout(() => {
      pedir(`/romaneios?${new URLSearchParams({ ...(busca.trim() ? { busca: busca.trim() } : {}), ...(fazenda ? { fazenda_id: fazenda } : {}) })}`)
        .then((r) => setLista(r.romaneios)).catch((e) => setErro(e.message));
    }, 250);
    return () => clearTimeout(h);
  }, [opcoes, busca, fazenda, recarga]);

  if (erro && !opcoes) return <div style={s.erro}>{erro}</div>;
  if (!opcoes) return <div style={s.aviso}>Carregando…</div>;

  if (modo.tela === 'frota') return <Frota pode={opcoes.pode} aoVoltar={() => setModo({ tela: 'lista' })} />;
  if (modo.tela === 'novo' && estreito && !modo.completo && !modo.chegada) {
    return <CapturaCelular aoVoltar={() => { setRecarga((n) => n + 1); setModo({ tela: 'lista' }); }} aoPreencherTudo={() => setModo({ tela: 'novo', completo: true })} />;
  }
  if (modo.tela === 'novo') {
    return <NovoRomaneio key={modo.chegada?.id || 'novo'} opcoes={opcoes} chegada={modo.chegada} aoCancelar={() => setModo({ tela: 'lista' })}
      aoEmitir={(r) => { setEmitido(r); setRecarga((n) => n + 1); setModo({ tela: 'detalhe', id: r.id }); window.open(urlApi(`/romaneios/${r.id}/imprimir`), '_blank'); }} />;
  }
  if (modo.tela === 'detalhe') {
    return (
      <>
        {emitido && emitido.id === modo.id && (
          <div style={{ background: COR.verdeClaro, color: COR.verdeForte, padding: '12px 16px', borderRadius: 12, marginBottom: 12, fontWeight: 700, maxWidth: 980 }}>
            ✓ Romaneio {emitido.numero_fmt} emitido. A folha abriu em outra aba, com os botões Imprimir e Baixar PDF (se não abriu, use os botões aqui).
          </div>
        )}
        <Detalhe id={modo.id} opcoes={opcoes} aoVoltar={() => { setEmitido(null); setModo({ tela: 'lista' }); }} aoMudar={() => setRecarga((n) => n + 1)} />
      </>
    );
  }

  return (
    <>
      <section style={{ ...secao, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        {opcoes.pode.incluir && (
          <button type="button" style={{ ...s.botao, padding: '14px 22px', fontSize: 15, flex: estreito ? '1 1 100%' : '0 0 auto' }} onClick={() => setModo({ tela: 'novo' })}>{estreito ? '📷 Chegada do caminhão (fotos)' : '+ Novo romaneio'}</button>
        )}
        <label style={{ ...rotuloCampo, flex: '1 1 260px' }}>Procurar
          <input style={entrada(true)} placeholder="Nº, placa, motorista, CPF, fazenda ou talhão" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </label>
        <label style={{ ...rotuloCampo, flex: '0 1 220px' }}>Fazenda
          <select style={{ ...s.lista, width: '100%' }} value={fazenda} onChange={(e) => setFazenda(e.target.value)}>
            <option value="">Todas</option>
            {opcoes.fazendas.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
          </select>
        </label>
        <button type="button" style={{ ...s.botaoSec, height: 46 }} onClick={() => setModo({ tela: 'frota' })}>Caminhões e transportadoras</button>
      </section>
      {erro && <div style={s.erro}>{erro}</div>}
      <Chegadas chegadas={chegadas} pode={opcoes.pode} aoEmitir={(c) => setModo({ tela: 'novo', chegada: c })} aoMudar={() => setRecarga((n) => n + 1)} />
      <section style={secao}>
        {!lista ? <div style={s.aviso}>Carregando…</div> : !lista.length ? (
          <div style={s.aviso}>{busca || fazenda ? 'Nenhum romaneio com esse filtro.' : 'Nenhum romaneio emitido ainda.'}</div>
        ) : estreito ? (
          lista.map((r) => (
            <button key={r.id} type="button" onClick={() => setModo({ tela: 'detalhe', id: r.id })}
              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '12px 4px', border: 'none', borderBottom: `1px solid ${COR.linha}`, background: 'none', cursor: 'pointer', fontFamily: 'inherit', color: COR.texto }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><b>{r.numero_fmt}</b><Situacao r={r} /><span style={{ marginLeft: 'auto', fontSize: 12, color: COR.suave }}>{quando(r.emitido_em)}</span></div>
              <div style={{ fontSize: 13.5, marginTop: 3 }}>{r.placa_fmt}{r.transportadora ? ` · ${r.transportadora}` : ''} · {r.motorista_nome}</div>
              <div style={{ fontSize: 12.5, color: COR.suave }}>{r.fazenda} · {r.talhao}{r.variedade ? ` · ${r.variedade}` : ''}</div>
              {r.pesos?.completo && <div style={{ fontSize: 13, fontWeight: 700, color: AZUL, marginTop: 2 }}>Líquido {kgFmt(r.pesos.liquido)}</div>}
            </button>
          ))
        ) : (
          <table style={s.tabela}>
            <thead><tr>{['Nº', 'Emitido', 'Fazenda', 'Talhão · variedade', 'Placa', 'Transportadora', 'Motorista'].map((t) => <th key={t} style={{ ...s.th, verticalAlign: 'bottom' }}>{t}</th>)}
              <th style={{ ...s.th, textAlign: 'right', verticalAlign: 'bottom' }}>Líquido</th><th style={{ ...s.th, verticalAlign: 'bottom' }}>Situação</th><th style={s.th} /></tr></thead>
            <tbody>
              {lista.map((r) => (
                <tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setModo({ tela: 'detalhe', id: r.id })}>
                  <td style={{ ...td, fontWeight: 700, whiteSpace: 'nowrap' }}>{r.numero_fmt}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>{quando(r.emitido_em)}</td>
                  <td style={td}>{r.fazenda}<div style={sub}>{r.safra}</div></td>
                  <td style={td}>{r.talhao_efetivo && r.talhao_efetivo !== r.talhao ? <><s style={{ color: COR.suave }}>{r.talhao}</s> <span style={{ color: AMBAR }}>→ {r.talhao_efetivo}</span></> : r.talhao}
                    <div style={sub}>{r.variedade_efetiva || r.variedade || '–'}</div></td>
                  <td style={{ ...td, whiteSpace: 'nowrap', fontWeight: 600 }}>{r.placa_fmt}</td>
                  <td style={td}>{r.transportadora || <span style={{ color: COR.suave }}>–</span>}</td>
                  <td style={td}>{r.motorista_nome}<div style={sub}>{r.motorista_cpf_fmt}</div></td>
                  <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 700 }}>{r.pesos?.completo ? kgFmt(r.pesos.liquido) : '–'}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}><Situacao r={r} /></td>
                  <td style={{ ...td, textAlign: 'right' }}><a href={urlApi(`/romaneios/${r.id}/imprimir`)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} style={{ color: AZUL, fontWeight: 600, fontSize: 13 }}>Imprimir</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
