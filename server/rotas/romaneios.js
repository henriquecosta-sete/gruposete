'use strict';
/**
 * Lavoura › Romaneios de carregamento (/api/sscrop/romaneios…). O caminhão chega, a pessoa fotografa a CNH e o CRLV
 * (a IA lê os dados; quem emite confere e corrige), escolhe o talhão previsto (a variedade vem do plantio da SSCrop) e
 * emite; o romaneio sai em A4 para imprimir, com os campos do campo em branco. Número sequencial por fazenda.
 *
 * Permissões (perfil › Romaneios de carregamento): ver (lista, documento, fotos e CPF), incluir (emitir), editar
 * (apontar o talhão efetivo e corrigir dados, com motivo) e excluir (cancelar, com motivo). Tudo fica no histórico.
 * A pesagem (balança) entra depois, ligada ao romaneio.
 */

const fs = require('node:fs');
const path = require('node:path');
const R = require('../romaneios/regras');
const OCR = require('../romaneios/ocr');
const { romaneioPdf } = require('../romaneios/pdf');
const { criarRepoRomaneios } = require('../romaneios/repo');

const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const quando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '');
const MAX_FOTO = 3 * 1024 * 1024; // base64 (a tela reduz a foto antes de mandar)

let logoSrc;
try { logoSrc = `data:image/jpeg;base64,${fs.readFileSync(path.join(__dirname, '..', '..', 'dados', 'logo-faz-sete.jpg')).toString('base64')}`; } catch { logoSrc = ''; }

const kg = (v) => (v == null ? '' : `${Number(v).toLocaleString('pt-BR')} kg`);

/** Romaneio para a tela (CPF formatado, número RC-00012, dados do veículo em objeto, pesos calculados das pesagens). */
function paraTela(r, pesagens = null) {
  if (!r) return null;
  let veiculo = {};
  try { veiculo = r.veiculo_dados ? JSON.parse(r.veiculo_dados) : {}; } catch { veiculo = {}; }
  return { ...r, talhao: R.talhaoCurto(r.talhao), talhao_efetivo: r.talhao_efetivo ? R.talhaoCurto(r.talhao_efetivo) : r.talhao_efetivo, numero: Number(r.numero), numero_fmt: R.numeroFmt(r.numero), fazenda_id: Number(r.fazenda_id), safra_id: Number(r.safra_id),
    talhao_id: Number(r.talhao_id), talhao_efetivo_id: r.talhao_efetivo_id == null ? null : Number(r.talhao_efetivo_id),
    cultivo_id: r.cultivo_id == null ? null : Number(r.cultivo_id), motorista_cpf_fmt: R.cpfFmt(r.motorista_cpf), placa_fmt: R.placaFmt(r.placa), veiculo_dados: veiculo,
    ...(pesagens ? { pesos: R.calcularPesos(pesagens.map((p) => ({ peso: Number(p.peso) }))) } : {}) };
}

/** O que vai na folha (texto pronto), para o PDF: as mesmas regras da página de impressão. */
function modeloRomaneio(r, docs = [], pesagens = []) {
  const v = r.veiculo_dados || {};
  const ps = R.calcularPesos(pesagens.map((p) => ({ peso: Number(p.peso) })));
  const apontado = r.talhao_efetivo_id != null;
  const mudou = apontado && (Number(r.talhao_efetivo_id) !== Number(r.talhao_id) || Boolean(r.variedade_efetiva));
  const pes = (p) => (p ? { peso: kg(p.peso), quando: quando(p.pesado_em) } : null);
  return {
    numero: r.numero_fmt, fazenda: r.fazenda || '',
    emitido: `emitido em ${quando(r.emitido_em)}${r.emitido_por_nome ? ` por ${r.emitido_por_nome}` : ''}`,
    cancelado: r.situacao === 'cancelado' ? `CANCELADO em ${quando(r.cancelado_em)}${r.cancelado_por_nome ? ` por ${r.cancelado_por_nome}` : ''}: ${r.cancelado_motivo || ''}` : null,
    motorista: [{ rotulo: 'Motorista', valor: r.motorista_nome, larg: 2 }, { rotulo: 'CPF', valor: r.motorista_cpf_fmt },
      { rotulo: `CNH${r.motorista_cnh_categoria ? ` · cat. ${r.motorista_cnh_categoria}` : ''}`, valor: r.motorista_cnh },
      { rotulo: 'Placa', valor: r.placa_fmt }, { rotulo: 'Marca / modelo', valor: r.veiculo_marca_modelo },
      { rotulo: 'Ano · cor', valor: [v.ano_fabricacao && `${v.ano_fabricacao}${v.ano_modelo && v.ano_modelo !== v.ano_fabricacao ? `/${v.ano_modelo}` : ''}`, v.cor].filter(Boolean).join(' · ') },
      { rotulo: 'Transportadora', valor: r.transportadora }],
    origem: [{ rotulo: 'Safra', valor: r.safra }, { rotulo: 'Cultura', valor: r.cultura },
      ...(ps.completo
        ? [{ rotulo: 'Talhão', valor: R.talhaoCurto(apontado ? r.talhao_efetivo : r.talhao) }, { rotulo: 'Variedade', valor: apontado ? r.variedade_efetiva || r.variedade : r.variedade },
          { rotulo: r.destino ? (r.destino_tipo === 'contrato' ? 'Destino · contrato' : 'Destino · armazém') : 'Destino', valor: r.destino || 'a definir', larg: 4 },
          ...(r.observacao ? [{ rotulo: 'Observação', valor: r.observacao, larg: 4 }] : [])]
        : [{ rotulo: 'Talhão previsto', valor: r.talhao }, { rotulo: 'Variedade', valor: r.variedade }])],
    campo: ps.completo ? null : { nao: apontado && !mudou, sim: mudou, talhao: mudou ? r.talhao_efetivo : '', variedade: mudou ? r.variedade_efetiva || r.variedade : '', observacao: r.observacao || '' },
    pesagem: { ticket: [...new Set(pesagens.map((p) => String(p.ticket || '').trim()).filter(Boolean))].join(' / '), p1: pes(pesagens[0]), p2: pes(pesagens[1]),
      liquido: ps.completo ? kg(ps.liquido) : '', sequencia: ps.completo ? (ps.sequencia === 'vazio_cheio' ? 'pesou vazio e depois cheio' : 'pesou cheio e depois vazio') : '' },
    assinaturas: [`Motorista · ${r.motorista_nome}`, 'Balança', 'Responsável do campo'],
    rodape: `Documentos anexados no portal: ${docs.length ? docs.map((d) => d.tipo.toUpperCase()).join(', ') : 'nenhum'} · Gerado em ${quando(new Date().toISOString())}`,
  };
}

/** Página A4 do romaneio (imprimir / salvar PDF): o romaneio duas vezes na mesma folha (1ª e 2ª via), com a linha de corte. */
function paginaRomaneio(r, docs = [], pesagens = []) {
  const v = r.veiculo_dados || {};
  const campo = (rotulo, valor, larg = 1) => `<div style="grid-column:span ${larg}"><b>${rotulo}</b><span>${valor ? esc(valor) : '&nbsp;'}</span></div>`;
  const vazio = (rotulo, valor, larg = 1) => `<div class="vz" style="grid-column:span ${larg}"><b>${rotulo}</b><div class="linha">${valor ? esc(valor) : '&nbsp;'}</div></div>`;
  const assin = (t) => `<div class="assin"><div class="assin-l"></div><div class="assin-t">${t}</div></div>`;
  const veiculoExtra = [v.ano_fabricacao && `${v.ano_fabricacao}${v.ano_modelo && v.ano_modelo !== v.ano_fabricacao ? `/${v.ano_modelo}` : ''}`, v.cor].filter(Boolean).join(' · ');
  const ps = R.calcularPesos(pesagens.map((p) => ({ peso: Number(p.peso) })));
  const tickets = [...new Set(pesagens.map((p) => String(p.ticket || '').trim()).filter(Boolean))].join(' / ');
  const pes = (p) => (p ? `<b>${esc(kg(p.peso))}</b><small>${esc(quando(p.pesado_em))}</small>` : '&nbsp;');
  // apontamento do campo: já apontado no portal sai preenchido; senão, em branco para preencher à mão
  const apontado = r.talhao_efetivo_id != null;
  const mudou = apontado && (Number(r.talhao_efetivo_id) !== Number(r.talhao_id) || Boolean(r.variedade_efetiva));
  const marca = (x) => (apontado && x ? '☒' : '☐');
  const via = (n) => `<section class="via">
<div class="topo">${logoSrc ? `<img src="${logoSrc}" alt="">` : ''}<div><h1>ROMANEIO DE CARREGAMENTO</h1><div class="emp">Grupo Sete · ${esc(r.fazenda || '')}</div></div>
<div class="num"><div class="n">Nº ${esc(r.numero_fmt)}</div><div class="d">${n}ª via · emitido em ${esc(quando(r.emitido_em))}${r.emitido_por_nome ? ` por ${esc(r.emitido_por_nome)}` : ''}</div></div></div>
${r.situacao === 'cancelado' ? `<div class="canc">CANCELADO em ${esc(quando(r.cancelado_em))}${r.cancelado_por_nome ? ` por ${esc(r.cancelado_por_nome)}` : ''}: ${esc(r.cancelado_motivo || '')}</div>` : ''}
<h2>Motorista e caminhão</h2><div class="g">${campo('Motorista', r.motorista_nome, 2)}${campo('CPF', r.motorista_cpf_fmt)}${campo(`CNH${r.motorista_cnh_categoria ? ` · cat. ${r.motorista_cnh_categoria}` : ''}`, r.motorista_cnh)}
${campo('Placa', r.placa_fmt)}${campo('Marca / modelo', r.veiculo_marca_modelo)}${campo('Ano · cor', veiculoExtra)}${campo('Transportadora', r.transportadora)}</div>
<h2>Origem do carregamento</h2><div class="g">${campo('Safra', r.safra)}${campo('Cultura', r.cultura)}${ps.completo
  // com as 2 pesagens o carregamento está confirmado: o talhão e a variedade já são os carregados (se mudou, o atualizado)
  ? `${campo('Talhão', R.talhaoCurto(apontado ? r.talhao_efetivo : r.talhao))}${campo('Variedade', apontado ? r.variedade_efetiva || r.variedade : r.variedade)}${campo(r.destino ? (r.destino_tipo === 'contrato' ? 'Destino · contrato' : 'Destino · armazém') : 'Destino', r.destino || 'a definir', 4)}${r.observacao ? campo('Observação', r.observacao, 4) : ''}`
  : `${campo('Talhão previsto', r.talhao)}${campo('Variedade', r.variedade)}`}</div>
${ps.completo ? ''
  : `<h2>Preenchimento no campo</h2><div class="pergunta">Teve mudança de talhão ou de variedade? &nbsp; ${marca(!mudou)} Não &nbsp; ${marca(mudou)} Sim</div>
<div class="g">${vazio('Se sim: talhão carregado', mudou ? r.talhao_efetivo : '')}${vazio('Se sim: variedade carregada', mudou ? r.variedade_efetiva || r.variedade : '')}${vazio('Hora do carregamento', '')}<div></div>${vazio('Observação', r.observacao, 4)}<div class="vz" style="grid-column:span 4"><div class="linha"></div></div></div>
`}
<h2>Pesagem</h2><table><thead><tr><th>Ticket da balança</th><th>1ª pesagem</th><th>2ª pesagem</th><th>Peso líquido</th></tr></thead><tbody>
<tr><td>${tickets ? `<b>${esc(tickets)}</b><small>ticket do Satellite</small>` : '&nbsp;'}</td><td>${pes(pesagens[0])}</td><td>${pes(pesagens[1])}</td><td>${ps.completo ? `<b class="liq">${esc(kg(ps.liquido))}</b><small>${ps.sequencia === 'vazio_cheio' ? 'pesou vazio e depois cheio' : 'pesou cheio e depois vazio'}</small>` : '&nbsp;'}</td></tr></tbody></table>
<div class="assins">${assin(`Motorista · ${esc(r.motorista_nome)}`)}${assin('Balança')}${assin('Responsável do campo')}</div>
<div class="rod">Documentos anexados no portal: ${docs.length ? docs.map((d) => d.tipo.toUpperCase()).join(', ') : 'nenhum'} · Impresso em ${esc(quando(new Date().toISOString()))}</div>
</section>`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Romaneio ${esc(r.numero_fmt)} · ${esc(r.fazenda || '')}</title>
<style>@page{size:A4 portrait;margin:8mm 10mm}*{box-sizing:border-box}body{font-family:Inter,"Segoe UI",Arial,sans-serif;color:#1d2a22;margin:0 auto;max-width:190mm;font-size:10.5pt}
.via{height:136mm;overflow:hidden;padding:2mm 0}.corte{border-top:1px dashed #7a857d;margin:2mm 0;position:relative;height:0}
.corte span{position:absolute;left:50%;top:-2.2mm;transform:translateX(-50%);background:#fff;padding:0 6px;font-size:7.5pt;color:#7a857d}
.topo{display:flex;align-items:center;gap:10px;border-bottom:1.5px solid #1d2a22;padding-bottom:5px;margin-bottom:5px}.topo img{height:40px}
.topo h1{font-size:14pt;margin:0;letter-spacing:.04em}.topo .emp{color:#5f6b63;font-size:8.5pt}.num{margin-left:auto;text-align:right}
.num .n{font-size:17pt;font-weight:800}.num .d{font-size:7.5pt;color:#5f6b63}
h2{font-size:8pt;text-transform:uppercase;letter-spacing:.06em;color:#3c8f25;margin:8px 0 4px;border-bottom:1px solid #c9d2cb;padding-bottom:1px}
.g{display:grid;grid-template-columns:repeat(4,1fr);gap:4px 12px}.g b,.vz b{display:block;font-size:6.8pt;color:#5f6b63;text-transform:uppercase;letter-spacing:.04em;font-weight:700}
.g span{font-size:10.5pt;font-weight:600}.vz .linha{border-bottom:1px solid #1d2a22;min-height:21px;font-size:10.5pt;font-weight:600;padding-top:2px}
.pergunta{font-size:10pt;font-weight:700;margin:2px 0 4px}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #9aa59d;padding:3px 6px;text-align:left;vertical-align:top}
th{background:#eef3ec;font-size:6.8pt;text-transform:uppercase;letter-spacing:.04em}td{height:36px;font-size:10.5pt}td small{display:block;font-size:7.5pt;color:#5f6b63}.liq{font-size:12.5pt}
.assins{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;margin-top:10px}.assin-l{border-bottom:1px solid #1d2a22;height:34px}.assin-t{font-size:8pt;color:#5f6b63;margin-top:2px;text-align:center}
.rod{margin-top:4px;font-size:6.8pt;color:#7a857d}
.canc{border:1.5px solid #c0392b;color:#c0392b;font-weight:800;padding:3px 8px;border-radius:4px;margin-bottom:4px;font-size:9pt}
.botoes{position:fixed;bottom:16px;right:16px;display:flex;gap:8px}.botao{padding:10px 18px;background:#6cc24a;color:#fff;border:0;border-radius:8px;font-weight:700;cursor:pointer;font-size:13px;text-decoration:none;font-family:inherit}.botao.sec{background:#fff;color:#1d2a22;border:1px solid #c9d2cb}
@media screen{body{padding:10mm 0}}@media print{.botoes{display:none}}</style></head><body><div class="botoes"><a class="botao sec" href="pdf" download>Baixar PDF</a><button class="botao" onclick="window.print()">Imprimir</button></div>
${via(1)}<div class="corte"><span>✂ recorte aqui</span></div>${via(2)}
</body></html>`;
}

function rotasRomaneios(router, { query, dialeto = 'postgres', rota, cfg = {}, podeRomaneio = () => true, lerDocumento = OCR.lerDocumento, iaConfigurada = OCR.iaConfigurada }) {
  const repo = criarRepoRomaneios({ query, dialeto });
  const exigir = (acao, fn) => rota(async (req, res) => {
    if (!(await podeRomaneio(req.sscropUsuario, acao))) return res.status(403).json({ error: 'Sem permissão para os romaneios de carregamento.' });
    return fn(req, res);
  });
  const usuario = (req) => ({ id: req.sscropUsuario?.id ?? null, nome: req.sscropUsuario?.nome || null });

  router.get('/romaneios/opcoes', exigir('ver', async (req, res) => {
    const [fazendas, safras] = await Promise.all([repo.fazendas(), repo.safras()]);
    const u = req.sscropUsuario;
    const pode = {};
    for (const a of ['ver', 'incluir', 'editar', 'excluir']) pode[a] = Boolean(await podeRomaneio(u, a)); // eslint-disable-line no-await-in-loop
    const hoje = new Date().toISOString().slice(0, 10);
    const safraPadrao = safras.find((s) => Number(s.padrao) === 1) || safras.find((s) => s.data_inicial <= hoje && (!s.data_final || s.data_final >= hoje)) || safras[0];
    const fazPadrao = fazendas.find((f) => Number(f.padrao) === 1) || fazendas[0];
    res.json({
      fazendas: fazendas.map((f) => ({ id: Number(f.id), nome: f.nome })),
      safras: safras.map((s) => ({ id: Number(s.id), nome: s.nome, encerrada: Number(s.encerrada) === 1 })),
      padrao: { fazenda_id: fazPadrao ? Number(fazPadrao.id) : null, safra_id: safraPadrao ? Number(safraPadrao.id) : null },
      ia: Boolean(iaConfigurada()), pode,
    });
  }));

  // --- cadastro de transportadoras e caminhões
  const transpTela = (t) => (t ? { ...t, ativo: Number(t.ativo) === 1, documento_fmt: t.documento ? R.documentoFmt(t.documento) : '' } : null);
  const caminhaoTela = (c) => (c ? { ...c, ativo: Number(c.ativo) === 1, placa_fmt: R.placaFmt(c.placa) } : null);
  // incluir para cadastrar; editar para mudar um que já existe
  const exigirSalvar = (fn) => rota(async (req, res) => {
    if (!(await podeRomaneio(req.sscropUsuario, req.body?.id ? 'editar' : 'incluir'))) return res.status(403).json({ error: 'Sem permissão para o cadastro de caminhões e transportadoras.' });
    return fn(req, res);
  });
  router.get('/romaneios/transportadoras', exigir('ver', async (req, res) => res.json({ transportadoras: (await repo.transportadoras()).map(transpTela) })));
  router.post('/romaneios/transportadoras', exigirSalvar(async (req, res) => {
    const { dados, erros } = R.validarTransportadora(req.body || {});
    if (erros.length) return res.status(400).json({ error: erros.join(' ') });
    res.json({ transportadora: transpTela(await repo.salvarTransportadora(dados)) });
  }));
  router.get('/romaneios/caminhoes', exigir('ver', async (req, res) => {
    await repo.cadastrarCaminhoesDosRomaneios(); // os dos romaneios emitidos antes do cadastro (ou se a gravação falhou)
    res.json({ caminhoes: (await repo.caminhoes()).map(caminhaoTela) });
  }));
  // a placa traz o caminhão do cadastro e o último motorista que veio com ele (a chegada pelo celular sugere esse)
  router.get('/romaneios/caminhoes/placa/:placa', exigir('ver', async (req, res) => {
    const placa = R.placaLimpa(req.params.placa);
    const [cam, m] = await Promise.all([repo.caminhaoDaPlaca(placa), repo.ultimoMotoristaDaPlaca(placa)]);
    res.json({ caminhao: caminhaoTela(cam), ultimo_motorista: m ? { nome: m.motorista_nome, cpf: m.motorista_cpf, cpf_fmt: R.cpfFmt(m.motorista_cpf), cnh: m.motorista_cnh,
      categoria: m.motorista_cnh_categoria || '', em: m.emitido_em } : null });
  }));
  router.post('/romaneios/caminhoes', exigirSalvar(async (req, res) => {
    const { dados, erros } = R.validarCaminhao(req.body || {});
    if (erros.length) return res.status(400).json({ error: erros.join(' ') });
    if (dados.transportadora_id && !(await repo.transportadora(dados.transportadora_id))) return res.status(400).json({ error: 'Transportadora não encontrada.' });
    const outro = await repo.caminhaoDaPlaca(dados.placa);
    if (outro && outro.id !== dados.id) return res.status(400).json({ error: `A placa ${R.placaFmt(dados.placa)} já está cadastrada.` });
    const cam = await repo.salvarCaminhao(dados);
    // vinculou a transportadora: os romaneios desse caminhão que estavam sem ela passam a ter
    const romaneios = await repo.vincularRomaneiosDoCaminhao(cam.placa, dados.transportadora_id ? await repo.transportadora(dados.transportadora_id) : null, usuario(req));
    res.json({ caminhao: caminhaoTela(cam), romaneios_vinculados: romaneios });
  }));

  router.get('/romaneios/talhoes', exigir('ver', async (req, res) => {
    const f = Number(req.query.fazenda_id);
    const s = Number(req.query.safra_id);
    if (!f || !s) return res.status(400).json({ error: 'Escolha a fazenda e a safra.' });
    const talhoes = await repo.talhoes(f, s);
    // culturas dos talhões, a de maior área plantada primeiro; abre na SSCROP_CULTURA_PADRAO ou na mais plantada
    const porCultura = new Map();
    for (const t of talhoes) {
      if (t.cultura_id == null) continue;
      const c = porCultura.get(t.cultura_id) || { id: t.cultura_id, nome: t.cultura || 'Sem cultura', talhoes: 0, area_plantada: 0 };
      c.talhoes += 1;
      c.area_plantada = Math.round((c.area_plantada + t.area_plantada) * 100) / 100;
      porCultura.set(t.cultura_id, c);
    }
    const culturas = [...porCultura.values()].sort((a, b) => b.area_plantada - a.area_plantada || a.nome.localeCompare(b.nome));
    const ignorar = (cfg.culturasIgnorar || []).map(String);
    const configurada = cfg.culturaPadrao && culturas.find((c) => String(c.id) === String(cfg.culturaPadrao));
    const padrao = configurada || culturas.find((c) => c.area_plantada > 0 && !ignorar.includes(String(c.id))) || null;
    res.json({ talhoes, culturas, cultura_padrao: padrao ? padrao.id : null });
  }));

  // foto da CNH ou do CRLV: guarda e lê os dados (a tela mostra para conferir); a foto só entra no romaneio ao emitir
  router.post('/romaneios/documentos', exigir('incluir', async (req, res) => {
    const tipo = String(req.body?.tipo || '');
    const mime = String(req.body?.mime || '');
    const conteudo = String(req.body?.conteudo || '').replace(/^data:[^;]+;base64,/, '');
    if (!['cnh', 'crlv'].includes(tipo)) return res.status(400).json({ error: 'Documento desconhecido.' });
    if (!OCR.TIPOS_IMAGEM.includes(mime)) return res.status(400).json({ error: 'Mande uma foto (JPG, PNG ou WEBP).' });
    if (!conteudo || conteudo.length > MAX_FOTO || !/^[A-Za-z0-9+/=]+$/.test(conteudo)) return res.status(400).json({ error: 'Foto grande demais ou inválida.' });
    let leitura = null;
    let erroLeitura = null;
    if (iaConfigurada()) {
      try { leitura = await lerDocumento(tipo, conteudo, mime); } catch (e) { erroLeitura = e.message || 'Não deu para ler a foto.'; }
    } else erroLeitura = 'A leitura automática não está configurada aqui: preencha os campos à mão (a foto fica guardada).';
    const id = await repo.gravarDocumento({ tipo, mime, conteudo, leitura, usuario: usuario(req) });
    res.json({ id, tipo, leitura, erro_leitura: erroLeitura });
  }));

  router.get('/romaneios/documentos/:id', exigir('ver', async (req, res) => {
    const d = await repo.documento(String(req.params.id));
    if (!d) return res.status(404).json({ error: 'Foto não encontrada.' });
    res.set('Cache-Control', 'private, max-age=300');
    res.type(d.mime).send(Buffer.from(d.conteudo, 'base64'));
  }));

  // destino da carga, escolhido na pesagem de saída: armazém da fazenda ou contrato liberado para entrega
  const nomeContrato = (c) => [c.documento, c.cliente].filter(Boolean).join(' · ') || `Contrato ${c.id}`;
  async function resolverDestino(tipo, id, fazendaId) {
    if (tipo === 'armazem') {
      const a = (await repo.armazens(fazendaId)).armazens.find((x) => x.id === String(id));
      return a ? { destino_tipo: 'armazem', destino_id: a.id, destino: a.nome } : { erro: 'Escolha um armazém da lista.' };
    }
    if (tipo === 'contrato') {
      const c = (await repo.contratosLiberados()).find((x) => String(x.id) === String(id));
      return c ? { destino_tipo: 'contrato', destino_id: String(c.id), destino: nomeContrato(c) } : { erro: 'Esse contrato não está liberado para entrega.' };
    }
    return { erro: 'Escolha o destino da carga: armazém ou contrato.' };
  }
  router.get('/romaneios/destinos', exigir('ver', async (req, res) => {
    const [a, cs] = await Promise.all([repo.armazens(req.query.fazenda_id ? String(req.query.fazenda_id) : null), repo.contratosLiberados()]);
    // só o que a balança precisa para escolher: nada de valor ou preço do contrato
    res.json({ armazens: a.armazens.map(({ id, nome, proprio }) => ({ id, nome, proprio })), armazens_da_fazenda: a.da_fazenda,
      contratos: cs.map((c) => ({ id: String(c.id), nome: nomeContrato(c), produto: c.produto, safra: c.safra, fazenda: c.fazenda })) });
  }));

  // chegada pelo celular: quem está na balança só tira as 2 fotos e envia; o romaneio é emitido no computador
  const lido = (v) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };
  const chegadaParaTela = (c) => ({ id: c.id, enviado_em: c.enviado_em, enviado_por_nome: c.enviado_por_nome, placa: c.placa, placa_fmt: c.placa ? R.placaFmt(c.placa) : null,
    motorista_nome: c.motorista_nome, motorista_cpf: c.motorista_cpf, motorista_cnh: c.motorista_cnh, motorista_cnh_categoria: c.motorista_cnh_categoria, motorista_origem: c.motorista_origem,
    cnh: c.cnh ? { id: c.cnh.id, tipo: 'cnh', leitura: lido(c.cnh.leitura) } : null, crlv: c.crlv ? { id: c.crlv.id, tipo: 'crlv', leitura: lido(c.crlv.leitura) } : null });
  router.get('/romaneios/chegadas', exigir('ver', async (req, res) => {
    res.json({ chegadas: (await repo.chegadasAguardando()).map(chegadaParaTela) });
  }));
  router.post('/romaneios/chegadas', exigir('incluir', async (req, res) => {
    // o caminhão: a placa (lida do CRLV ou digitada); a foto do CRLV é obrigatória só para caminhão fora do cadastro
    const placa = R.placaLimpa(req.body?.placa);
    if (!R.placaValida(placa)) return res.status(400).json({ error: 'Informe a placa do caminhão (ABC1234 ou ABC1D23).' });
    const crlv = req.body?.crlv ? await repo.documentoSolto(String(req.body.crlv)) : null;
    if (req.body?.crlv && (!crlv || crlv.tipo !== 'crlv')) return res.status(400).json({ error: 'A foto do CRLV não foi encontrada: tire de novo.' });
    if (!crlv && !(await repo.caminhaoDaPlaca(placa))) return res.status(400).json({ error: 'Caminhão fora do cadastro: tire a foto do CRLV.' });
    // o motorista: o último desse caminhão (confirmado no celular) ou a foto da CNH de outro
    const cnh = req.body?.cnh ? await repo.documentoSolto(String(req.body.cnh)) : null;
    if (req.body?.cnh && (!cnh || cnh.tipo !== 'cnh')) return res.status(400).json({ error: 'A foto da CNH não foi encontrada: tire de novo.' });
    let motorista = {};
    let origem = 'cnh';
    if (!cnh) {
      const m = await repo.ultimoMotoristaDaPlaca(placa);
      if (!m) return res.status(400).json({ error: 'Tire a foto da CNH do motorista.' });
      motorista = { nome: m.motorista_nome, cpf: m.motorista_cpf, cnh: m.motorista_cnh, categoria: m.motorista_cnh_categoria };
      origem = 'ultimo';
    }
    const c = await repo.criarChegada({ cnh: cnh?.id, crlv: crlv?.id, placa, motorista, origem }, usuario(req));
    res.json({ chegada: { id: c.id, enviado_em: c.enviado_em } });
  }));
  router.post('/romaneios/chegadas/:id/descartar', exigir('incluir', async (req, res) => {
    const c = await repo.fecharChegada(String(req.params.id), 'descartado');
    if (!c) return res.status(404).json({ error: 'Essa chegada não está mais aguardando.' });
    res.json({ ok: true });
  }));

  router.get('/romaneios', exigir('ver', async (req, res) => {
    const lista = await repo.listar({ busca: req.query.busca, fazenda_id: req.query.fazenda_id, safra_id: req.query.safra_id, situacao: req.query.situacao });
    const pes = await repo.pesagensDeVarios(lista.map((r) => r.id));
    res.json({ romaneios: lista.map((r) => paraTela(r, pes[r.id] || [])) });
  }));

  router.post('/romaneios', exigir('incluir', async (req, res) => {
    const { dados, erros } = R.validarRomaneio(req.body || {});
    // a 1ª pesagem (inicial) é feita na emissão
    const peso = R.pesoValido(req.body?.peso_inicial);
    const pesadoEm = R.pesadoEmValido(req.body?.pesado_em || new Date().toISOString());
    if (!peso) erros.push(req.body?.peso_inicial ? 'Peso inicial inválido (em kg, entre 500 e 99.999).' : 'Informe o peso inicial (a pesagem na emissão).');
    if (!pesadoEm) erros.push('Data/hora da pesagem inválida.');
    if (erros.length) return res.status(400).json({ error: erros.join(' '), erros });
    const talhoes = await repo.talhoes(dados.fazenda_id, dados.safra_id);
    const t = talhoes.find((x) => x.id === dados.talhao_id);
    if (!t) return res.status(400).json({ error: 'O talhão não é dessa fazenda nessa safra.' });
    const variedadePedida = String(req.body?.variedade || '').trim();
    const variedade = variedadePedida && t.variedades.includes(variedadePedida) ? variedadePedida : t.variedade;
    const docs = [];
    for (const id of Array.isArray(req.body?.documentos) ? req.body.documentos.slice(0, 4) : []) {
      const d = await repo.documentoSolto(String(id)); // eslint-disable-line no-await-in-loop
      if (d) docs.push(d.id);
    }
    const veicObj = req.body?.veiculo_dados && typeof req.body.veiculo_dados === 'object' ? req.body.veiculo_dados : null;
    const veic = veicObj ? JSON.stringify(veicObj).slice(0, 2000) : null;
    // caminhão e transportadora do cadastro (a transportadora escolhida na emissão, ou a do caminhão)
    const cam = await repo.caminhaoDaPlaca(dados.placa);
    const transpId = req.body?.transportadora_id ? String(req.body.transportadora_id) : cam?.transportadora_id || null;
    const transp = transpId ? await repo.transportadora(transpId) : null;
    if (transpId && !transp) return res.status(400).json({ error: 'Transportadora não encontrada.' });
    const r = await repo.criar({ ...dados, cultivo_id: t.cultivo_id, cultura: t.cultura, talhao: R.talhaoCurto(t.nome), variedade, veiculo_dados: veic,
      transportadora_id: transp?.id || null, transportadora: transp?.nome || null }, usuario(req), docs);
    // caminhão que ainda não está no cadastro entra com o que veio na emissão (do CRLV); o cadastrado não muda aqui
    if (!cam) {
      const { dados: c, erros: ec } = R.validarCaminhao({ placa: dados.placa, marca_modelo: dados.veiculo_marca_modelo, ano: veicObj?.ano_fabricacao, cor: veicObj?.cor, transportadora_id: transp?.id || null });
      if (!ec.length) await repo.salvarCaminhao(c).catch(() => {});
    }
    await repo.registrarPesagem(r.id, { peso, ticket: String(req.body?.ticket_inicial || '').trim().slice(0, 60), pesado_em: pesadoEm }, usuario(req));
    if (req.body?.chegada_id) await repo.fecharChegada(String(req.body.chegada_id), 'emitido', r.id);
    res.json({ romaneio: paraTela(r, await repo.pesagensDe(r.id)) });
  }));

  router.get('/romaneios/:id', exigir('ver', async (req, res) => {
    const r = await repo.obter(String(req.params.id));
    if (!r) return res.status(404).json({ error: 'Romaneio não encontrado.' });
    const [documentos, historico, pesagens] = await Promise.all([repo.documentosDe(r.id), repo.historicoDe(r.id), repo.pesagensDe(r.id)]);
    const json = (v) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };
    res.json({ romaneio: paraTela(r, pesagens), pesagens: pesagens.map((p) => ({ ...p, peso: Number(p.peso) })), documentos: documentos.map((d) => ({ ...d, leitura: json(d.leitura) })), historico: historico.map((h) => ({ ...h, detalhe: json(h.detalhe) })) });
  }));

  // apontar o talhão efetivo e corrigir dados (motorista, caminhão): o original fica no histórico
  const CORRECOES = ['motorista_nome', 'motorista_cpf', 'motorista_cnh', 'motorista_cnh_categoria', 'placa', 'veiculo_marca_modelo'];
  router.post('/romaneios/:id/alterar', exigir('editar', async (req, res) => {
    const r = await repo.obter(String(req.params.id));
    if (!r) return res.status(404).json({ error: 'Romaneio não encontrado.' });
    if (r.situacao === 'cancelado') return res.status(400).json({ error: 'Romaneio cancelado não muda.' });
    const b = req.body || {};
    const motivo = String(b.motivo || '').trim().slice(0, 500);
    const campos = {};
    if ('talhao_efetivo_id' in b) {
      if (b.talhao_efetivo_id == null || b.talhao_efetivo_id === '') Object.assign(campos, { talhao_efetivo_id: null, talhao_efetivo: null });
      else {
        const t = (await repo.talhoes(Number(r.fazenda_id), Number(r.safra_id))).find((x) => x.id === Number(b.talhao_efetivo_id));
        if (!t) return res.status(400).json({ error: 'O talhão efetivo tem que ser da mesma fazenda e safra.' });
        Object.assign(campos, { talhao_efetivo_id: t.id, talhao_efetivo: R.talhaoCurto(t.nome) });
        if (!('variedade_efetiva' in b) && t.variedade && t.variedade !== r.variedade) campos.variedade_efetiva = t.variedade;
      }
    }
    if ('variedade_efetiva' in b) campos.variedade_efetiva = String(b.variedade_efetiva || '').trim().slice(0, 255) || null;
    if ('observacao' in b) campos.observacao = String(b.observacao || '').trim().slice(0, 2000) || null;
    if ('destino_tipo' in b) {
      const d = await resolverDestino(String(b.destino_tipo || ''), b.destino_id, r.fazenda_id);
      if (d.erro) return res.status(400).json({ error: d.erro });
      Object.assign(campos, d);
    }
    if ('transportadora_id' in b) {
      const tr = b.transportadora_id ? await repo.transportadora(String(b.transportadora_id)) : null;
      if (b.transportadora_id && !tr) return res.status(400).json({ error: 'Transportadora não encontrada.' });
      Object.assign(campos, { transportadora_id: tr?.id || null, transportadora: tr?.nome || null });
    }
    const corrigir = CORRECOES.filter((c) => c in b);
    if (corrigir.length) {
      // corrige os dados do motorista ou do caminhão: valida tudo de novo e exige o motivo
      const { dados, erros } = R.validarRomaneio({ ...r, ...Object.fromEntries(corrigir.map((c) => [c, b[c]])) });
      const errosDados = erros.filter((e) => !/fazenda|safra|talhão/i.test(e));
      if (errosDados.length) return res.status(400).json({ error: errosDados.join(' ') });
      if (motivo.length < 5) return res.status(400).json({ error: 'Diga o motivo da correção (o original fica no histórico).' });
      for (const c of corrigir) campos[c] = dados[c];
    }
    if (!Object.keys(campos).length) return res.status(400).json({ error: 'Nada para alterar.' });
    const { romaneio, alterados } = await repo.alterar(r.id, campos, usuario(req), motivo || null);
    res.json({ romaneio: paraTela(romaneio), alterados });
  }));

  router.post('/romaneios/:id/cancelar', exigir('excluir', async (req, res) => {
    const r = await repo.obter(String(req.params.id));
    if (!r) return res.status(404).json({ error: 'Romaneio não encontrado.' });
    if (r.situacao === 'cancelado') return res.status(400).json({ error: 'O romaneio já está cancelado.' });
    const motivo = String(req.body?.motivo || '').trim().slice(0, 500);
    if (motivo.length < 5) return res.status(400).json({ error: 'Diga o motivo do cancelamento.' });
    res.json({ romaneio: paraTela(await repo.cancelar(r.id, usuario(req), motivo)) });
  }));

  // 2ª pesagem (final), ou a inicial de um romaneio que ficou sem: quem emite registra; no máximo duas ativas
  router.post('/romaneios/:id/pesagens', exigir('incluir', async (req, res) => {
    const r = await repo.obter(String(req.params.id));
    if (!r) return res.status(404).json({ error: 'Romaneio não encontrado.' });
    if (r.situacao === 'cancelado') return res.status(400).json({ error: 'Romaneio cancelado não recebe pesagem.' });
    const ativas = await repo.pesagensDe(r.id);
    if (ativas.length >= 2) return res.status(400).json({ error: 'O romaneio já tem as duas pesagens. Para refazer, remova a errada (com motivo).' });
    const peso = R.pesoValido(req.body?.peso);
    const pesadoEm = R.pesadoEmValido(req.body?.pesado_em || new Date().toISOString());
    if (!peso) return res.status(400).json({ error: 'Peso inválido (em kg, entre 500 e 99.999).' });
    if (!pesadoEm) return res.status(400).json({ error: 'Data/hora da pesagem inválida.' });
    if (ativas.some((p) => Number(p.peso) === peso)) return res.status(400).json({ error: 'Esse peso é igual ao da outra pesagem: confira o ticket.' });
    // a pesagem de saída (a 2ª) leva o destino da carga
    // sem destino (ex.: o contrato ainda não foi liberado) a pesagem é salva e o romaneio fica "aguarda destino"
    let destino = null;
    if (ativas.length === 1 && req.body?.destino_tipo && !r.destino_id) {
      destino = await resolverDestino(String(req.body.destino_tipo), req.body?.destino_id, r.fazenda_id);
      if (destino.erro) return res.status(400).json({ error: destino.erro });
    }
    await repo.registrarPesagem(r.id, { peso, ticket: String(req.body?.ticket || '').trim().slice(0, 60), pesado_em: pesadoEm }, usuario(req));
    if (destino) await repo.alterar(r.id, destino, usuario(req), 'Destino escolhido na pesagem de saída');
    const pesagens = await repo.pesagensDe(r.id);
    res.json({ romaneio: paraTela(r, pesagens) });
  }));

  // o destino depois da pesagem de saída: definir o pendente (quem pesa) ou trocar o que já tem (quem edita; fica no histórico)
  router.post('/romaneios/:id/destino', exigir('incluir', async (req, res) => {
    const r = await repo.obter(String(req.params.id));
    if (!r) return res.status(404).json({ error: 'Romaneio não encontrado.' });
    if (r.situacao === 'cancelado') return res.status(400).json({ error: 'Romaneio cancelado não muda.' });
    if (r.destino_id && !(await podeRomaneio(req.sscropUsuario, 'editar'))) return res.status(403).json({ error: 'Trocar o destino já salvo é com quem pode editar o romaneio.' });
    const d = await resolverDestino(String(req.body?.destino_tipo || ''), req.body?.destino_id, r.fazenda_id);
    if (d.erro) return res.status(400).json({ error: d.erro });
    await repo.alterar(r.id, d, usuario(req), r.destino_id ? String(req.body?.motivo || 'Destino trocado').slice(0, 500) : 'Destino definido depois da pesagem de saída');
    res.json({ romaneio: paraTela(await repo.obter(r.id), await repo.pesagensDe(r.id)) });
  }));

  router.post('/romaneios/:id/pesagens/:pesagem/remover', exigir('editar', async (req, res) => {
    const r = await repo.obter(String(req.params.id));
    const p = r && (await repo.pesagem(String(req.params.pesagem)));
    if (!r || !p || p.romaneio_id !== r.id) return res.status(404).json({ error: 'Pesagem não encontrada.' });
    if (r.situacao === 'cancelado') return res.status(400).json({ error: 'Romaneio cancelado não muda.' });
    const motivo = String(req.body?.motivo || '').trim().slice(0, 500);
    if (motivo.length < 5) return res.status(400).json({ error: 'Diga o motivo de remover a pesagem (ela fica no histórico).' });
    await repo.removerPesagem(p, usuario(req), motivo);
    res.json({ ok: true });
  }));

  // remover a foto: antes de emitir (solta, quem enviou) ou do romaneio (editar); a foto é apagada do banco
  router.post('/romaneios/documentos/:id/remover', rota(async (req, res) => {
    const d = await repo.documento(String(req.params.id));
    if (!d) return res.status(404).json({ error: 'Foto não encontrada.' });
    const acao = d.romaneio_id ? 'editar' : 'incluir';
    if (!(await podeRomaneio(req.sscropUsuario, acao))) return res.status(403).json({ error: 'Sem permissão para remover a foto.' });
    if (d.romaneio_id) {
      const r = await repo.obter(d.romaneio_id);
      if (r?.situacao === 'cancelado') return res.status(400).json({ error: 'Romaneio cancelado não muda.' });
    }
    await repo.removerDocumento(d, usuario(req), String(req.body?.motivo || '').trim().slice(0, 500) || null);
    res.json({ ok: true });
  }));

  // anexar ao romaneio emitido uma foto enviada agora (ex.: depois de remover a errada)
  router.post('/romaneios/:id/documentos', exigir('editar', async (req, res) => {
    const r = await repo.obter(String(req.params.id));
    if (!r) return res.status(404).json({ error: 'Romaneio não encontrado.' });
    if (r.situacao === 'cancelado') return res.status(400).json({ error: 'Romaneio cancelado não muda.' });
    if (!(await repo.anexarDocumento(r.id, String(req.body?.documento_id || ''), usuario(req)))) return res.status(400).json({ error: 'Foto não encontrada (mande de novo).' });
    res.json({ ok: true });
  }));

  router.get('/romaneios/:id/imprimir', exigir('ver', async (req, res) => {
    const r = await repo.obter(String(req.params.id));
    if (!r) return res.status(404).send('Romaneio não encontrado.');
    const [docs, pesagens] = await Promise.all([repo.documentosDe(r.id), repo.pesagensDe(r.id)]);
    await repo.historico(r.id, usuario(req), 'impresso');
    res.type('html').send(paginaRomaneio(paraTela(r, pesagens), docs, pesagens));
  }));
  router.get('/romaneios/:id/pdf', exigir('ver', async (req, res) => {
    const r = await repo.obter(String(req.params.id));
    if (!r) return res.status(404).send('Romaneio não encontrado.');
    const [docs, pesagens] = await Promise.all([repo.documentosDe(r.id), repo.pesagensDe(r.id)]);
    const t = paraTela(r, pesagens);
    const pdf = await romaneioPdf(modeloRomaneio(t, docs, pesagens));
    await repo.historico(r.id, usuario(req), 'pdf');
    res.set('Content-Type', 'application/pdf').set('Content-Disposition', `attachment; filename="${t.numero_fmt}.pdf"`).send(pdf);
  }));
}

module.exports = { rotasRomaneios, paginaRomaneio, modeloRomaneio, paraTela };
