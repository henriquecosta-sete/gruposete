'use strict';
/**
 * Rotas da tela Suprimentos (fluxo de compras), em /sup: login próprio do fluxo (usuários e papéis cadastrados no
 * portal), solicitação → aprovação → cotação (planilha/PDF para o fornecedor e upload da resposta) → mapa de cotações →
 * pedido → aprovação por alçada → nota fiscal (receptor de notas da SSCrop). Nada é gravado na SSCrop.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { criarRepoSuprimentos } = require('../suprimentos/repo');
const { enviarEmail } = require('../email');
const outlook = require('../outlook');
const { gerarXlsx, lerXlsx } = require('../suprimentos/xlsx');
const { lerCotacaoPdf } = require('../suprimentos/pdf');
const { sugerirFrete, raizDoc } = require('../suprimentos/frete');
const IA = require('../suprimentos/ia');
const F = require('../suprimentos/fluxo');
const Indicadores = require('../suprimentos/indicadores');

const COOKIE = 'gs_sup';
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ARQUIVO = 10 * 1024 * 1024;

// --- senha e sessão
const hashSenha = (senha) => {
  const sal = crypto.randomBytes(16).toString('hex');
  return `scrypt$${sal}$${crypto.scryptSync(String(senha), sal, 64).toString('hex')}`;
};
const confereSenha = (senha, guardado) => {
  const [alg, sal, hash] = String(guardado || '').split('$');
  if (alg !== 'scrypt' || !sal || !hash) return false;
  const calc = crypto.scryptSync(String(senha), sal, 64);
  const ref = Buffer.from(hash, 'hex');
  return ref.length === calc.length && crypto.timingSafeEqual(ref, calc);
};
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const lerCookie = (req, nome) => {
  for (const p of String(req.headers.cookie || '').split(';')) {
    const [k, ...v] = p.trim().split('=');
    if (k === nome) return decodeURIComponent(v.join('='));
  }
  return null;
};

// --- números e textos
const txt = (v, max = 255) => (v == null ? null : String(v).trim().slice(0, max) || null);
const numBr = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let t = String(v).replace(/[^\d,.-]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const fmtBr = (v, casas = 2) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nomeArquivo = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '_').slice(0, 80);

/** Máquina para o fornecedor: descrição, marca, chassi e ano (peças certas). */
const TIPO_MAQUINA = { M: 'Máquina', I: 'Implemento', C: 'Veículo', O: 'Outros', T: 'Terceiro' };
/** Todos os dados do imobilizado (máquina) para o fornecedor achar as peças certas: [[rótulo, valor]]. */
const camposMaquina = (m) => (m ? [['Código (imobilizado)', m.codigo], ['Descrição', m.descricao], ['Tipo', TIPO_MAQUINA[m.tipo_maquina] || m.tipo_maquina],
  ['Marca / observação', m.marca], ['Chassi / placa', m.chassi], ['Ano de fabricação', m.ano_fabricacao]].filter(([, v]) => v != null && v !== '') : []);
/** Quadro do equipamento (aplicação direta) nas páginas para imprimir. */
/** Quadro da máquina nos impressos; sol de serviço: título "serviço" e as horas da máquina (horímetro). */
const quadroMaquina = (m, sol = null) => {
  if (!m) return '';
  const serv = sol && sol.tipo === 'servico';
  const campos = [...camposMaquina(m), ...(serv && sol.horimetro != null ? [['Horas da máquina', `${fmtBr(sol.horimetro, 1)} h`]] : [])];
  return `<div class="maq"><div class="maq-t">${serv ? 'Equipamento · serviço' : 'Equipamento · aplicação direta'}</div><div class="maq-g">${campos
    .map(([k, v]) => `<div><b>${k}</b>${esc(v)}</div>`).join('')}</div></div>`;
};
/** Observação do item (solicitação) e a geral, nos impressos de todas as etapas. */
const obsItem = (t) => (t ? `<div style="font-size:11px;color:#7a4600;font-style:italic;margin-top:2px">obs.: ${esc(t)}</div>` : '');
const obsGeral = (t, servico = false) => (!t ? '' : servico
  // serviço: o que precisa ser feito, em destaque (é o que o prestador e o comprador precisam ler)
  ? `<div style="margin:0 0 12px;padding:8px 12px;background:#f7f2fd;border:1px solid #d9c8ef;border-left:5px solid #6b3fa0;border-radius:6px"><div style="font-size:10.5px;font-weight:800;color:#6b3fa0;text-transform:uppercase;letter-spacing:.06em">O que precisa ser feito</div><div style="font-size:14px;white-space:pre-wrap">${esc(t)}</div></div>`
  : `<div style="font-size:12.5px;margin:0 0 10px;padding:6px 10px;background:#fff8e1;border-left:3px solid #e0a800;border-radius:4px"><b>Observação da solicitação:</b> ${esc(t)}</div>`);
const textoMaquina = (m) => (m ? [m.codigo, m.descricao, m.marca && `marca ${m.marca}`, m.chassi && `chassi/placa ${m.chassi}`, m.ano_fabricacao && `ano ${m.ano_fabricacao}`].filter(Boolean).join(' · ') : '');

/** Lê a planilha de cotação devolvida pelo fornecedor (o modelo gerado em /planilha). */
/** Situação escrita pelo fornecedor: "não tem" / "similar" (o resto: cotado normal). */
const situacaoDe = (v) => { const t = String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); return /nao\s*tem|sem estoque|indispon/.test(t) ? 'nao_tem' : /similar|equivalente|alternativ/.test(t) ? 'similar' : null; };

function lerRespostaCotacao(buf) {
  const g = lerXlsx(buf);
  const marca = g.flat().find((v) => typeof v === 'string' && v.startsWith('COT:')) || null;
  const hi = g.findIndex((l) => (l || []).some((v) => typeof v === 'string' && /^pre[çc]o unit/i.test(v)));
  if (hi < 0) throw new Error('Não achei a coluna "Preço unitário": use a planilha gerada pelo portal.');
  const cab = g[hi];
  const col = (re) => cab.findIndex((v) => typeof v === 'string' && re.test(v));
  const cOrdem = Math.max(0, col(/^item$/i)); const cPreco = col(/^pre[çc]o unit/i); const cMarca = col(/marca|obs/i); const cQtd = col(/^quantidade/i);
  const cSit = col(/^situa/i);
  const precos = [];
  for (let r = hi + 1; r < g.length; r += 1) {
    const l = g[r] || [];
    const ordem = Number(l[cOrdem]);
    if (!Number.isInteger(ordem) || ordem <= 0) break;
    const preco = numBr(l[cPreco]);
    const sit = situacaoDe(cSit >= 0 ? l[cSit] : null);
    const marcaL = cMarca >= 0 ? txt(l[cMarca], 160) : null;
    if (preco != null && preco > 0) precos.push({ ordem, preco_unitario: preco, quantidade: cQtd >= 0 ? numBr(l[cQtd]) : null, marca: marcaL, situacao: sit === 'similar' ? 'similar' : null });
    else if (sit === 'nao_tem') precos.push({ ordem, preco_unitario: null, quantidade: null, marca: marcaL, situacao: 'nao_tem' });
  }
  // condições: rótulo na coluna B, valor na C
  const cond = {};
  for (const l of g) {
    if (!l || typeof l[1] !== 'string') continue;
    const rot = l[1].toLowerCase(); const v = l[2];
    if (rot.startsWith('moeda')) cond.moeda = /us|d[oó]lar/i.test(String(v || '')) ? 'US$' : 'R$';
    else if (rot.startsWith('prazo de entrega')) cond.prazo_entrega_dias = numBr(v) == null ? null : Math.round(numBr(v));
    else if (rot.startsWith('condi')) cond.condicao_pagamento = txt(v);
    else if (rot.startsWith('frete (')) cond.frete = v ? (/fob/i.test(String(v)) ? 'FOB' : 'CIF') : null;
    else if (rot.startsWith('valor do frete')) cond.valor_frete = numBr(v);
    else if (rot.startsWith('desconto')) cond.valor_desconto = numBr(v);
    else if (rot.startsWith('validade')) cond.validade = txt(v, 10);
    else if (rot.startsWith('observa')) cond.observacao = txt(v, 1000);
  }
  return { marca, precos, condicoes: cond };
}

function rotasSuprimentos(router, { query, dialeto, rota, logger: log = console, enviarEmail: enviar = enviarEmail, intervaloReenvioMs = 60000,
  validarOutlook = outlook.criarValidadorOutlook(), atualizarNotas = null, atualizarProdutos = null }) {
  const logger = { log: (...a) => log.log?.(...a), info: (...a) => log.info?.(...a), error: (...a) => log.error?.(...a) };
  const repo = criarRepoSuprimentos({ query, dialeto });

  // --- sessão do fluxo
  const usuarioDaSessao = async (req) => {
    const t = lerCookie(req, COOKIE);
    return t ? repo.sessoes.usuario(hashToken(t)) : null;
  };
  const abrirSessao = async (req, res, usuarioId) => {
    const token = crypto.randomBytes(32).toString('hex');
    await repo.sessoes.criar(hashToken(token), usuarioId);
    res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${7 * 86400}${req.secure ? '; Secure' : ''}`);
  };
  /** Tem o papel ('comprador') ou a permissão do perfil ('recebimento.ver'); lista = qualquer uma delas. */
  const autorizado = (u, exige) => [].concat(exige).some((x) => (x.includes('.') ? F.pode(u, ...x.split('.')) : F.tem(u, x)));
  /** Rota que exige login no fluxo (e, opcional, um papel ou permissão do perfil). */
  const logado = (fn, papel = null) => rota(async (req, res) => {
    const u = await usuarioDaSessao(req);
    if (!u) return res.status(401).json({ error: 'Entre com seu usuário de Suprimentos.', login: true });
    if (papel && !autorizado(u, papel)) return res.status(403).json({ error: 'Seu perfil de acesso não permite isso. Fale com o administrador.' });
    req.sup = u;
    return fn(req, res);
  });

  router.get('/sup/sessao', rota(async (req, res) => {
    const u = await usuarioDaSessao(req);
    res.json({ usuario: u ? { ...u, papeis: [...F.papeisDe(u)], permissoes: [...F.permissoesDe(u)], ve_indicadores: F.pode(u, 'painel_compras', 'ver') } : null, configurar: (await repo.usuarios.contar()) === 0 });
  }));
  // primeiro acesso: cria o administrador
  router.post('/sup/configurar', rota(async (req, res) => {
    if ((await repo.usuarios.contar()) > 0) return res.status(409).json({ error: 'O fluxo já tem usuários.' });
    const b = req.body || {};
    if (!txt(b.nome) || !/^\S+@\S+$/.test(String(b.email || '')) || String(b.senha || '').length < 6) return res.status(400).json({ error: 'Informe nome, e-mail e senha (mínimo 6).' });
    const id = await repo.usuarios.criar({ nome: txt(b.nome, 120), email: String(b.email).trim().toLowerCase(), senha_hash: hashSenha(b.senha),
      papeis: 'admin,solicitante,aprovador,comprador,aprovador_pedido', alcada: null, ativo: 1 });
    await abrirSessao(req, res, id);
    return res.json({ ok: true });
  }));
  router.post('/sup/entrar', rota(async (req, res) => {
    const b = req.body || {};
    const u = await repo.usuarios.porEmail(String(b.email || '').trim());
    if (!u || !Number(u.ativo) || !confereSenha(b.senha, u.senha_hash)) {
      await new Promise((r) => setTimeout(r, 600));
      return res.status(401).json({ error: 'E-mail ou senha inválidos.' });
    }
    await abrirSessao(req, res, u.id);
    return res.json({ ok: true });
  }));
  router.post('/sup/sair', rota(async (req, res) => {
    const t = lerCookie(req, COOKIE);
    if (t) await repo.sessoes.apagar(hashToken(t));
    res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
    res.json({ ok: true });
  }));
  router.post('/sup/senha', logado(async (req, res) => {
    const b = req.body || {};
    const u = await repo.usuarios.porEmail(req.sup.email);
    if (!confereSenha(b.atual, u.senha_hash)) return res.status(400).json({ error: 'Senha atual incorreta.' });
    if (String(b.nova || '').length < 6) return res.status(400).json({ error: 'A nova senha precisa de 6 caracteres ou mais.' });
    await repo.usuarios.atualizar(u.id, { senha_hash: hashSenha(b.nova) });
    res.json({ ok: true });
  }));

  // --- esqueci minha senha: link por e-mail (uso único, 1 hora); a resposta é a mesma exista ou não o e-mail
  const RESPOSTA_ESQUECI = 'Se o e-mail estiver cadastrado, você vai receber em instantes um link para criar uma senha nova (vale por 1 hora).';
  router.post('/sup/senha/esqueci', rota(async (req, res) => {
    const email = String(req.body?.email || '').trim();
    if (!/^\S+@\S+$/.test(email)) return res.status(400).json({ error: 'Informe o seu e-mail.' });
    const u = await repo.usuarios.porEmail(email);
    const ultimo = u && await repo.senhaReset.ultimo(u.id);
    // só para usuário ativo, e no máximo um e-mail por minuto (clique repetido)
    if (u && Number(u.ativo) && !(ultimo && Date.now() - new Date(ultimo).getTime() < intervaloReenvioMs)) {
      const token = crypto.randomBytes(32).toString('base64url');
      await repo.senhaReset.criar(hashToken(token), u.id);
      const link = `${origemPortal(req)}/?redefinir=${token}`;
      const env = await enviar({ para: u.email, assunto: 'Portal Grupo Sete · criar uma senha nova',
        html: `<div style="font-family:Arial,Helvetica,sans-serif;color:#1d2b1d;max-width:520px;margin:0 auto;padding:24px">
<div style="font-size:13px;color:#6b776b">Portal Grupo Sete</div>
<h2 style="margin:6px 0 14px">Criar uma senha nova</h2>
<p>Olá, ${esc(u.nome)}. Recebemos um pedido para trocar a sua senha do portal.</p>
<p style="margin:22px 0"><a href="${esc(link)}" style="background:#3c8f25;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold;display:inline-block">Criar senha nova</a></p>
<p style="font-size:13px;color:#6b776b">O link vale por 1 hora e só pode ser usado uma vez. Se não foi você que pediu, ignore este e-mail: a sua senha continua a mesma.</p>
</div>`,
        texto: `Olá, ${u.nome}. Para criar uma senha nova no Portal Grupo Sete, abra: ${link}\nO link vale por 1 hora. Se não foi você, ignore este e-mail.` }, logger);
      if (!env.ok) logger.error(`[senha] e-mail de redefinição não saiu para ${u.email}: ${env.erro || ''}`);
    }
    return res.json({ ok: true, mensagem: RESPOSTA_ESQUECI });
  }));
  router.post('/sup/senha/redefinir', rota(async (req, res) => {
    const { token, nova } = req.body || {};
    const invalido = () => res.status(400).json({ error: 'Este link não vale mais (já foi usado ou passou de 1 hora). Peça outro em "Esqueci minha senha".' });
    if (!token) return invalido();
    const hash = hashToken(token);
    const t = await repo.senhaReset.obter(hash);
    if (!t || t.usado_em || !(t.expira_em > new Date().toISOString())) return invalido();
    if (String(nova || '').length < 6) return res.status(400).json({ error: 'A nova senha precisa de 6 caracteres ou mais.' });
    const u = await repo.usuarios.porId(t.usuario_id);
    if (!u || !Number(u.ativo)) return invalido();
    await repo.senhaReset.usar(hash);
    await repo.usuarios.atualizar(u.id, { senha_hash: hashSenha(nova) });
    // senha nova: derruba as sessões abertas e os outros links; entra já com a senha nova
    await repo.sessoes.apagarDoUsuario(u.id);
    await repo.senhaReset.apagarDoUsuario(u.id);
    await abrirSessao(req, res, u.id);
    return res.json({ ok: true });
  }));

  // --- usuários (admin)
  const papeisValidos = (lista) => [].concat(lista || []).map(String).filter((p) => p in F.PAPEIS).join(',');
  /** Usuários por id (para os vínculos de aprovação). */
  const mapaUsuarios = async () => new Map((await repo.usuarios.listar()).map((x) => [x.id, x]));
  /** Vínculos de aprovação do cadastro: aprovador da solicitação, do pedido e superior (sem ciclo). → { dados } ou { erro }. */
  function vinculosDoCadastro(b, id, porId) {
    const v = {};
    for (const [campo, nome] of [['aprovador_sol_id', 'aprovador da solicitação'], ['aprovador_ped_id', 'aprovador do pedido'], ['superior_id', 'superior']]) {
      const x = b[campo] ? String(b[campo]) : null;
      if (x && !porId.has(x)) return { erro: `O ${nome} escolhido não existe.` };
      v[campo] = x;
    }
    if (id && v.superior_id === id) return { erro: 'A pessoa não pode ser superior dela mesma.' };
    if (id && v.superior_id && F.cicloSuperior(id, v.superior_id, porId)) return { erro: 'Esse superior fecha um ciclo na cadeia de aprovação (um é superior do outro).' };
    return { dados: v };
  }
  /** O solicitante tem os aprovadores vinculados (solicitação e pedido)? → mensagem do que falta ou null. */
  function faltaAprovador(solicitanteId, porId) {
    const u = porId.get(solicitanteId);
    const falta = [!u?.aprovador_sol_id && 'da solicitação', !u?.aprovador_ped_id && 'do pedido'].filter(Boolean);
    return falta.length ? `${u ? u.nome : 'O solicitante'} ainda não tem aprovador ${falta.join(' nem ')} vinculado: peça ao administrador para vincular (tela Usuários).` : null;
  }
  router.get('/sup/usuarios', logado(async (req, res) => {
    await repo.perfis.migrar(); // primeira vez: perfis a partir dos papéis antigos
    const [usuarios, perfis] = await Promise.all([repo.usuarios.listar(), repo.perfis.listar()]);
    // perfis gravados com a linha antiga de recebimento aparecem já nas linhas novas (no CD / na fazenda)
    res.json({ usuarios, perfis: perfis.map((x) => ({ ...x, permissoes: F.permissoesValidas(x.permissoes) })), recursos: F.RECURSOS, acoes: F.ACOES, papeis: F.PAPEIS, papeis_suprimentos: F.PAPEIS_SUPRIMENTOS });
  }, 'admin'));
  // perfis de acesso: tabela tela × ação; quem usa o perfil passa a valer a tabela nova no próximo clique
  router.post('/sup/perfis', logado(async (req, res) => {
    const b = req.body || {};
    const nome = txt(b.nome, 120);
    if (!nome) return res.status(400).json({ error: 'Dê um nome ao perfil.' });
    const todos = await repo.perfis.listar();
    if (b.id && !todos.some((x) => x.id === b.id)) return res.status(404).json({ error: 'Perfil não encontrado.' });
    if (todos.some((x) => x.id !== b.id && F.normTxt(x.nome) === F.normTxt(nome))) return res.status(409).json({ error: 'Já existe um perfil com esse nome.' });
    const id = await repo.perfis.salvar({ id: b.id || null, nome, permissoes: F.permissoesValidas(b.permissoes) });
    return res.json({ ok: true, id });
  }, 'admin'));
  router.post('/sup/perfis/:id/excluir', logado(async (req, res) => {
    const n = await repo.perfis.emUso(req.params.id);
    if (n) return res.status(409).json({ error: `${n} usuário(s) usam este perfil: tire o perfil deles antes de excluir.` });
    await repo.perfis.apagar(req.params.id);
    return res.json({ ok: true });
  }, 'admin'));
  router.post('/sup/usuarios', logado(async (req, res) => {
    const b = req.body || {};
    const email = String(b.email || '').trim().toLowerCase();
    if (!txt(b.nome) || !/^\S+@\S+$/.test(email)) return res.status(400).json({ error: 'Informe nome e e-mail.' });
    const alcada = b.alcada === '' || b.alcada == null ? null : numBr(b.alcada);
    const vin = vinculosDoCadastro(b, b.id || null, await mapaUsuarios());
    if (vin.erro) return res.status(400).json({ error: vin.erro });
    // com perfis (tela Usuários): os perfis marcados e o administrador; sem perfis (cadastro antigo): os papéis
    const ids = new Set((await repo.perfis.listar()).map((x) => x.id));
    const acesso = b.perfis !== undefined
      ? { perfis: [].concat(b.perfis || []).flatMap((x) => String(x).split(',')).map((x) => x.trim()).filter((x) => ids.has(x)).join(','),
        papeis: (b.admin !== undefined ? Boolean(b.admin) : String([].concat(b.papeis || [])).split(',').includes('admin')) ? 'admin' : '' }
      : { papeis: papeisValidos(b.papeis) };
    if (b.id) {
      const dados = { nome: txt(b.nome, 120), email, ...acesso, alcada, ativo: b.ativo === false ? 0 : 1, ...vin.dados };
      if (b.senha) { if (String(b.senha).length < 6) return res.status(400).json({ error: 'Senha com 6 caracteres ou mais.' }); dados.senha_hash = hashSenha(b.senha); }
      if (b.id === req.sup.id && !dados.papeis.split(',').includes('admin')) return res.status(400).json({ error: 'Você não pode tirar o seu próprio acesso de administrador.' });
      await repo.usuarios.atualizar(b.id, dados);
      if (!dados.ativo || dados.senha_hash) await repo.sessoes.apagarDoUsuario(b.id);
      return res.json({ ok: true });
    }
    if (await repo.usuarios.porEmail(email)) return res.status(409).json({ error: 'Já existe usuário com esse e-mail.' });
    if (String(b.senha || '').length < 6) return res.status(400).json({ error: 'Senha inicial com 6 caracteres ou mais.' });
    await repo.usuarios.criar({ nome: txt(b.nome, 120), email, senha_hash: hashSenha(b.senha), papeis: '', ...acesso, alcada, ativo: 1, ...vin.dados });
    return res.json({ ok: true });
  }, 'admin'));

  // --- cadastros e buscas
  router.get('/sup/cadastros', logado(async (req, res) => {
    res.json({ ...(await repo.cadastros()), papeis: F.PAPEIS, prioridades: F.PRIORIDADES, prioridades_escolha: F.PRIORIDADES_ESCOLHA, tipos: F.TIPOS, etapas: F.ETAPAS, dolar: await repo.dolarPtax() });
  }));
  router.get('/sup/itens', logado(async (req, res) => {
    const t = String(req.query.q || '').slice(0, 60);
    // serviço: só a categoria Serviços da SSCrop (sem texto, a lista toda)
    res.json({ itens: req.query.servico ? await repo.servicosSscrop(t) : await repo.itensSscrop(t) });
  }));
  /**
   * "Atualizar produtos": busca na SSCrop só o cadastro de produtos e as unidades (o produto cadastrado hoje aparece
   * na busca sem esperar a sincronização do dia). Quem abre ou edita solicitação; no máximo uma vez a cada 2 minutos.
   */
  let ultimaAtualizacaoProdutos = 0;
  router.post('/sup/itens/atualizar', logado(async (req, res) => {
    if (!atualizarProdutos) return res.status(501).json({ error: 'Atualização de produtos indisponível aqui.' });
    if (!F.pode(req.sup, 'solicitacoes', 'incluir') && !F.pode(req.sup, 'solicitacoes', 'editar') && !F.tem(req.sup, 'comprador') && !F.pode(req.sup, 'sincronizacao', 'editar')) {
      return res.status(403).json({ error: 'Seu perfil de acesso não abre solicitações.' });
    }
    const espera = 120000 - (Date.now() - ultimaAtualizacaoProdutos);
    if (espera > 0) return res.json({ ok: true, recente: true, espera_s: Math.ceil(espera / 1000) });
    ultimaAtualizacaoProdutos = Date.now();
    let r;
    try { r = await atualizarProdutos(); } catch (e) { r = { status: 'erro', erro: e.message }; }
    if (r.status !== 'ok') { ultimaAtualizacaoProdutos = 0; return res.status(502).json({ error: `A SSCrop não respondeu: ${r.erro || 'tente de novo'}.` }); }
    return res.json({ ok: true, produtos: r.registros });
  }));
  router.get('/sup/maquinas', logado(async (req, res) => res.json({ maquinas: await repo.maquinas(String(req.query.q || '').slice(0, 60)) })));
  router.get('/sup/fornecedores', logado(async (req, res) => res.json({ fornecedores: await repo.fornecedoresConhecidos(String(req.query.q || '').slice(0, 60)) })));

  // --- painel do fluxo
  /** Cartões do painel (uma solicitação cada), com a ação que cabe ao usuário (acao: null se não é com ele). */
  // máquina sem código (IMOB) na SSCrop: o cartão mostra só a descrição
  async function montarCards(u) {
    const [sols, cots, peds, hist, porId] = await Promise.all([repo.solicitacoes.listar(), repo.cotacoes.todas(), repo.pedidos.todos(), repo.historico.todos(), mapaUsuarios()]);
    const desde = new Map(); // solicitação → quando entrou na etapa atual (último registro do histórico)
    for (const h of hist) desde.set(h.solicitacao_id, h.em);
    const cards = sols.map((s) => {
      const cot = cots.find((c) => c.solicitacao_id === s.id) || null;
      const ps = peds.filter((p) => p.solicitacao_id === s.id);
      const ativos = ps.filter((p) => !['reprovado', 'cancelado'].includes(p.status));
      return { id: s.id, numero: F.numeroFmt('SC', s.numero), status: s.status, etapa: F.etapaDe(s, cot, ps), tipo: s.tipo, prioridade: s.prioridade,
        devolvida: s.status === 'rascunho' && Boolean(s.motivo), solicitante: s.solicitante, solicitante_id: s.solicitante_id, aprovador_sol_id: porId.get(s.solicitante_id)?.aprovador_sol_id || null, comprador_id: s.comprador_id || null, comprador: s.comprador || null, aprovador: s.aprovador || null, aprovado_em: s.aprovado_em || null, enviado_em: s.enviado_em || null, n_itens: Number(s.n_itens) || 0, necessidade_em: s.necessidade_em, criado_em: s.criado_em,
        desde: desde.get(s.id) || s.criado_em, imobilizado: [s.imobilizado_codigo, s.imobilizado_descricao].filter(Boolean).join(' · ') || null, cotacao: cot ? F.numeroFmt('CT', cot.numero) : null,
        pedidos: ativos.map((p) => ({ numero: F.numeroFmt('PC', p.numero), fornecedor: p.fornecedor, status: p.status, valor_brl: Number(p.valor_brl) || 0, aprovador_atual_id: p.aprovador_atual_id || null })),
        valor_brl: ativos.reduce((t, p) => t + (Number(p.valor_brl) || 0), 0) };
    });
    for (const c of cards) c.acao = F.acaoPara(u, c);
    return cards;
  }

  router.get('/sup/painel', logado(async (req, res) => {
    // sem "Ver" das solicitações: só as que são dela ou estão com ela (aprovar, corrigir)
    const cards = (await montarCards(req.sup)).filter((c) => F.pode(req.sup, 'solicitacoes', 'ver') || c.acao || c.solicitante_id === req.sup.id);
    res.json({ cards, etapas: F.ETAPAS, usuario: { ...req.sup, papeis: [...F.papeisDe(req.sup)], permissoes: [...F.permissoesDe(req.sup)] } });
  }));

  /**
   * Lista geral: todas as solicitações e todos os pedidos, em linhas. Solicitações com a mesma regra do painel.
   * Pedidos: quem vê as solicitações, compra, aprova pedido ou mexe com pedido direto/NF/recebimento vê todos;
   * os outros, só os pedidos das solicitações que já enxergam.
   */
  const veTodosPedidos = (u) => F.pode(u, 'solicitacoes', 'ver') || F.tem(u, 'comprador') || F.tem(u, 'aprovador_pedido') || autorizado(u, VER_DIRETOS);
  async function listaGeral(u) {
    const cards = (await montarCards(u)).filter((c) => F.pode(u, 'solicitacoes', 'ver') || c.acao || c.solicitante_id === u.id);
    const minhas = new Set(cards.map((c) => c.id));
    const todos = veTodosPedidos(u);
    const [todosPed, log, solItens, pedItens] = await Promise.all([repo.pedidos.lista(), montarLogistica(),
      repo.q('SELECT solicitacao_id, codigo, descricao FROM sup_solicitacao_itens ORDER BY solicitacao_id, ordem'),
      repo.q('SELECT pedido_id, codigo, descricao FROM sup_pedido_itens ORDER BY pedido_id, ordem')]);
    const porId = new Map(log.pedidos.map((p) => [p.id, p]));
    // itens de cada solicitação e pedido (filtro "Item" da lista): descrição e código
    const juntar = (linhas, campo) => { const m = new Map(); for (const i of linhas) { const k = String(i[campo]); if (!m.has(k)) m.set(k, []); m.get(k).push([i.codigo, i.descricao].filter(Boolean).join(' · ')); } return m; };
    const itensSol = juntar(solItens, 'solicitacao_id');
    const itensPed = juntar(pedItens, 'pedido_id');
    const pedidos = todosPed.filter((p) => todos || (p.solicitacao_id && minhas.has(p.solicitacao_id))).map((p) => {
      // etapa: em aprovação, reprovado, cancelado; aprovado → onde está (a receber, em parte, no CD, em trânsito, entregue); serviço à parte
      const l = porId.get(p.id);
      const aprovado = ['aprovado', 'faturado'].includes(p.status);
      const situacao = !aprovado ? p.status : p.tipo === 'servico' ? 'servico' : l ? l.situacao : 'a_receber';
      const pedida = l ? l.saldos.reduce((x, s) => x + (Number(s.pedida) || 0), 0) : 0;
      const recebida = l ? l.saldos.reduce((x, s) => x + (Number(s.recebida) || 0), 0) : 0;
      return { ...p, codigo: F.numeroFmt('PC', p.numero), solicitacao: p.sol_numero ? F.numeroFmt('SC', p.sol_numero) : null, direto: Boolean(Number(p.direto)),
        situacao, destino: l?.destino || null, pct_recebido: pedida > 0 ? Math.min(100, (recebida / pedida) * 100) : 0, itens_txt: itensPed.get(String(p.id)) || [] };
    });
    return { solicitacoes: cards.map((c) => ({ ...c, status_nome: STATUS_SOL_NOME[c.status] || c.status, itens_txt: itensSol.get(String(c.id)) || [] })), pedidos };
  }
  router.get('/sup/lista', logado(async (req, res) => res.json(await listaGeral(req.sup))));

  // Painel de compras (gestão à vista): quem vê todos os pedidos. ?atalho=mes|30|90|ano|tudo ou ?de=&ate= (AAAA-MM-DD); ?fazenda=<id>
  router.get('/sup/indicadores', logado(async (req, res) => {
    // permissão própria (Usuários › perfil › Painel de compras · Ver); o administrador sempre vê
    if (!F.pode(req.sup, 'painel_compras', 'ver')) return res.status(403).json({ error: 'Seu perfil de acesso não permite ver o painel de compras.' });
    const data = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
    const per = Indicadores.periodo({ atalho: String(req.query.atalho || '90'), de: data(req.query.de), ate: data(req.query.ate) });
    const fazendaId = /^\d+$/.test(String(req.query.fazenda || '')) ? String(req.query.fazenda) : null;
    const [dados, regra] = await Promise.all([Indicadores.carregarDados(repo.q), regraConcorrencia()]);
    res.json(Indicadores.montarIndicadores(dados, { periodo: per, fazendaId, regra }));
  }));
  /** Regra de concorrência: mínimo de propostas na cotação e o valor do pedido a partir do qual ela vale (0: sempre). */
  const regraConcorrencia = async () => Indicadores.regraConcorrencia({
    minimo: (await repo.config.obter('concorrencia_minimo')) ?? undefined, a_partir_de: (await repo.config.obter('concorrencia_a_partir_de')) ?? undefined });
  router.get('/sup/regra-concorrencia', logado(async (req, res) => res.json({ ...(await regraConcorrencia()), padrao: Indicadores.REGRA_CONCORRENCIA }), 'admin'));
  router.post('/sup/regra-concorrencia', logado(async (req, res) => {
    const minimo = Number(req.body?.minimo);
    const aPartir = Number(req.body?.a_partir_de);
    if (!Number.isInteger(minimo) || minimo < 1 || minimo > 10) return res.status(400).json({ error: 'Mínimo de propostas: de 1 a 10.' });
    if (!Number.isFinite(aPartir) || aPartir < 0) return res.status(400).json({ error: 'Valor a partir do qual a regra vale: R$ 0 ou mais.' });
    await repo.config.gravar('concorrencia_minimo', minimo);
    await repo.config.gravar('concorrencia_a_partir_de', Math.round(aPartir * 100) / 100);
    return res.json({ ok: true, ...(await regraConcorrencia()) });
  }, 'admin'));
  router.get('/sup/lista/pedidos/:id/itens', logado(async (req, res) => {
    const p = (await listaGeral(req.sup)).pedidos.find((x) => String(x.id) === String(req.params.id));
    if (!p) return res.status(404).json({ error: 'Pedido não encontrado.' });
    return res.json({ itens: await repo.pedidos.itens(p.id) });
  }));

  /** Etapas que chegaram para o usuário (sino do portal): as mais urgentes e antigas primeiro. */
  const ORDEM_PRIORIDADE = { urgente: 0, alta: 1, normal: 2, baixa: 3 };
  router.get('/sup/pendencias', logado(async (req, res) => {
    const etapas = (await montarCards(req.sup)).filter((c) => c.acao)
      .sort((a, b) => ((ORDEM_PRIORIDADE[a.prioridade] ?? 2) - (ORDEM_PRIORIDADE[b.prioridade] ?? 2)) || String(a.desde).localeCompare(String(b.desde)))
      .map((c) => ({ id: c.id, numero: c.numero, acao: c.acao, etapa: c.etapa, prioridade: c.prioridade, solicitante: c.solicitante, desde: c.desde,
        imobilizado: c.imobilizado, valor_brl: c.valor_brl }));
    // romaneios a caminho do usuário (destinatário): conferir e confirmar a chegada
    const romaneios = (await repo.envios.paraDestinatario(req.sup.id)).map((e) => ({ id: `rm-${e.id}`, sol: e.solicitacao_id, link: e.solicitacao_id ? null : '?tela=suprimentos&aba=logistica',
      numero: F.numeroFmt('RM', e.numero), acao: 'Romaneio a caminho: confirmar a chegada', etapa: 'envio', prioridade: 'normal',
      solicitante: `enviado por ${e.expedidor || 'CD'} para ${e.destino || ''}`, desde: e.enviado_em }));
    // pedidos entregues direto na fazenda esperando a confirmação do usuário
    const naFazenda = (await repo.pedidos.aConfirmarNaFazenda(req.sup.id)).map((p) => ({ id: `faz-${p.id}`, sol: p.solicitacao_id, link: p.solicitacao_id ? null : '?tela=suprimentos&aba=logistica',
      numero: F.numeroFmt('PC', p.numero), acao: 'Entregue na fazenda: confirmar o recebimento', etapa: 'recebimento', prioridade: 'normal',
      solicitante: `${p.fornecedor}${p.informado_por ? ` · informado por ${p.informado_por}` : ''}`, desde: p.fazenda_informado_em }));
    const itens = [...naFazenda, ...romaneios, ...etapas];
    res.json({ total: itens.length, itens });
  }));

  // --- distribuição entre compradores
  /** Usuários ativos com o papel de comprador (explícito): [{ id, nome }]. */
  const compradoresAtivos = async () => (await repo.usuarios.listar())
    .filter((x) => Number(x.ativo) !== 0 && F.papeisDe(x).has('comprador')).map((x) => ({ id: x.id, nome: x.nome }));
  const modoDistribuicao = async () => ((await repo.config.obter('distribuicao_modo')) === 'categoria' ? 'categoria' : 'primeiro');
  /** Modo "categoria": ao aprovar, a solicitação vai para o comprador da categoria dos itens (sem regra: fila livre). */
  async function distribuirPorCategoria(id) {
    if ((await modoDistribuicao()) !== 'categoria') return null;
    const [todos, regras, compradores] = await Promise.all([repo.solicitacoes.itens(id), repo.distribuicao.regras(), compradoresAtivos()]);
    const itens = todos.filter((i) => i.situacao !== 'recusado'); // recusado na aprovação não vai à compra
    const cat = await repo.distribuicao.categoriaDosItens(itens.map((i) => i.item_id));
    const cid = F.compradorPorCategoria(itens, cat, regras, compradores.map((x) => x.id));
    if (!cid) return null;
    await repo.solicitacoes.atualizar(id, { comprador_id: cid });
    return compradores.find((x) => x.id === cid);
  }

  router.get('/sup/distribuicao', logado(async (req, res) => {
    const [modo, categorias, regras, compradores] = await Promise.all([modoDistribuicao(), repo.distribuicao.categorias(), repo.distribuicao.regras(), compradoresAtivos()]);
    res.json({ modo, modos: F.MODOS_DISTRIBUICAO, categorias: categorias.map((c) => ({ id: Number(c.id), nome: c.nome, n_itens: Number(c.n_itens) || 0 })),
      regras: regras.map((x) => ({ categoria_id: Number(x.categoria_id), usuario_id: x.usuario_id })), compradores });
  }, 'admin'));
  router.post('/sup/distribuicao', logado(async (req, res) => {
    const modo = req.body?.modo;
    if (!F.MODOS_DISTRIBUICAO[modo]) return res.status(400).json({ error: 'Modo de distribuição inválido.' });
    const ids = new Set((await compradoresAtivos()).map((x) => x.id));
    const regras = (Array.isArray(req.body.regras) ? req.body.regras : [])
      .map((x) => ({ categoria_id: Number(x.categoria_id), usuario_id: txt(x.usuario_id, 40) }))
      .filter((x) => Number.isFinite(x.categoria_id) && x.usuario_id);
    if (regras.some((x) => !ids.has(x.usuario_id))) return res.status(400).json({ error: 'Só um comprador ativo pode cuidar de uma categoria.' });
    await repo.config.gravar('distribuicao_modo', modo);
    await repo.distribuicao.gravarRegras([...new Map(regras.map((x) => [x.categoria_id, x])).values()]);
    return res.json({ ok: true });
  }, 'admin'));

  /** Troca o comprador da solicitação (e da cotação, se aberta): papel de gestor de compras. usuario_id vazio: fila livre. */
  router.post('/sup/solicitacoes/:id/comprador', logado(async (req, res) => {
    const d = await detalhe(req.params.id, req.sup);
    if (!d) return res.status(404).json({ error: 'Solicitação não encontrada.' });
    if (!d.acoes.trocar_comprador) return res.status(409).json({ error: 'O comprador só muda com a solicitação aprovada, em cotação ou em pedido.' });
    const novo = txt(req.body?.usuario_id, 40) || null;
    const alvo = novo ? (d.compradores || []).find((x) => x.id === novo) : null;
    if (novo && !alvo) return res.status(400).json({ error: 'Escolha um comprador ativo.' });
    if ((d.solicitacao.comprador_id || null) === novo) return res.json({ ok: true });
    await repo.solicitacoes.atualizar(req.params.id, { comprador_id: novo });
    if (d.cotacao && novo) await repo.cotacoes.atualizar(d.cotacao.id, { comprador_id: novo });
    await repo.historico.add(req.params.id, d.etapa, `Comprador alterado de ${d.solicitacao.comprador || 'ninguém (fila livre)'} para ${alvo ? alvo.nome : 'ninguém (fila livre)'}`, req.sup, txt(req.body?.motivo, 500) || null);
    return res.json({ ok: true });
  }, 'gestor_compras'));

  // --- detalhe da solicitação (tudo do fluxo dela)
  async function detalhe(id, u) {
    const s = await repo.solicitacoes.obter(id);
    if (!s) return null;
    const [itens, hist, cot, peds, porId] = await Promise.all([repo.solicitacoes.itens(id), repo.historico.listar(id), repo.cotacoes.daSolicitacao(id), repo.pedidos.daSolicitacao(id), mapaUsuarios()]);
    const pessoa = (uid) => { const x = uid ? porId.get(uid) : null; return x ? { id: x.id, nome: x.nome, alcada: x.alcada == null ? null : Number(x.alcada) } : null; };
    const aprovadorSol = porId.get(s.solicitante_id)?.aprovador_sol_id || null;
    let cotacao = null;
    if (cot) {
      const [fs, precos] = await Promise.all([repo.cotacoes.fornecedores(cot.id), repo.cotacoes.precos(cot.id)]);
      const dolar = await repo.dolarPtax();
      const mapa = F.montarMapa(itens, fs, precos, { dolar });
      cotacao = { ...cot, codigo: F.numeroFmt('CT', cot.numero), fornecedores: fs, precos, dolar,
        mapa: { ...mapa, sugestao: { ...mapa.sugestao, por_item: Object.fromEntries(mapa.sugestao.por_item) } },
        anexos: await repo.anexos.listar('fornecedor', fs.map((f) => f.id)),
        // anexos do mapa (justificativa da escolha, propostas extras, catálogo…): ficam com a cotação
        anexos_mapa: await repo.anexos.listar('cotacao', [cot.id]) };
    }
    const pedidos = [];
    for (const p of peds) {
      // eslint-disable-next-line no-await-in-loop
      pedidos.push({ ...p, codigo: F.numeroFmt('PC', p.numero), itens: await repo.pedidos.itens(p.id), nota: p.nota_chave ? await repo.nota(p.nota_chave) : null,
        pode_aprovar: p.status === 'em_aprovacao' && F.podeAprovarPedidoAgora(u, p),
        // cadeia de aprovação daqui para frente: o da vez e os superiores que ainda faltam pela alçada
        cadeia: p.status === 'em_aprovacao' && p.aprovador_atual_id && p.valor_brl != null ? F.cadeiaAprovacao(p.aprovador_atual_id, p.valor_brl, porId).map(pessoa) : null,
        pode_reenviar: p.status === 'em_aprovacao' && F.tem(u, 'comprador') });
    }
    const etapa = F.etapaDe(s, cot, peds);
    const dono = s.solicitante_id === u.id;
    const acoes = {
      // até ser aprovada: rascunho, reprovada ou ainda em aprovação (os links já enviados deixam de valer ao salvar)
      editar: ['rascunho', 'reprovada', 'em_aprovacao'].includes(s.status) && (dono || F.tem(u, 'admin')) && F.pode(u, 'solicitacoes', 'editar'),
      enviar: s.status === 'rascunho' && (dono || F.tem(u, 'admin')),
      aprovar: s.status === 'em_aprovacao' && F.podeAprovarSolicitacao(u, s.solicitante_id, aprovadorSol),
      cancelar: ['rascunho', 'em_aprovacao', 'aprovada', 'reprovada'].includes(s.status) && (dono || F.tem(u, 'admin')) && F.pode(u, 'solicitacoes', 'excluir'),
      // excluir: o administrador enquanto não há pedido aprovado; quem pediu, enquanto não foi aprovada
      excluir: !peds.some((p) => ['aprovado', 'faturado'].includes(p.status))
        && (F.tem(u, 'admin') || (dono && ['rascunho', 'em_aprovacao', 'reprovada'].includes(s.status))) && F.pode(u, 'solicitacoes', 'excluir'),
      reenviar: s.status === 'em_aprovacao' && (dono || F.tem(u, 'admin')),
      cotar: s.status === 'aprovada' && !cot && s.tipo !== 'servico' && F.compradorPode(u, s.comprador_id),
      // serviço feito: o comprador lança o pedido (sem cotação), que vai para a aprovação por alçada
      pedido_servico: s.tipo === 'servico' && ['aprovada', 'em_pedido'].includes(s.status) && etapa === 'servico' && F.compradorPode(u, s.comprador_id),
      comprar: Boolean(cot) && F.compradorPode(u, s.comprador_id),
      trocar_comprador: ['aprovada', 'em_cotacao', 'em_pedido'].includes(s.status) && F.tem(u, 'gestor_compras'),
      // aprovada e ainda sem pedido (ativo): quem tem a permissão devolve ao rascunho de quem pediu (a cotação é descartada)
      rejeitar: ['aprovada', 'em_cotacao', 'em_pedido'].includes(s.status) && !peds.some((p) => !['reprovado', 'cancelado'].includes(p.status))
        && F.pode(u, 'rejeitar_aprovada', 'editar'),
    };
    const imobilizado = s.imobilizado_id ? (await repo.maquina(s.imobilizado_id)) || { codigo: s.imobilizado_codigo, descricao: s.imobilizado_descricao } : null;
    const logPeds = peds.some((p) => ['aprovado', 'faturado'].includes(p.status)) ? (await montarLogistica(id)).pedidos : [];
    const logEnvs = logPeds.length ? await Promise.all((await repo.envios.lista([id])).map(async ({ destinatario_email: _, ...e }) => ({ ...e, codigo: F.numeroFmt('RM', e.numero), itens: await repo.envios.itensDo(e.id) }))) : [];
    const logistica = logPeds.length ? { pedidos: logPeds, envios: logEnvs, divergencias: F.DIVERGENCIAS } : null;
    const [anexos, compradores] = await Promise.all([repo.anexos.listar('solicitacao', [id]), acoes.trocar_comprador ? compradoresAtivos() : null]);
    return { solicitacao: { ...s, codigo: F.numeroFmt('SC', s.numero), origem_numero: s.origem_numero ? F.numeroFmt('SC', s.origem_numero) : null,
      // aprovador (texto) segue sendo quem decidiu; os vinculados ao solicitante vêm à parte
      aprovador_vinculado: pessoa(aprovadorSol), aprovador_pedido_vinculado: pessoa(porId.get(s.solicitante_id)?.aprovador_ped_id) }, imobilizado, logistica, itens, historico: hist, cotacao, pedidos, etapa, acoes,
      anexos, compradores };
  }
  router.get('/sup/solicitacoes/:id', logado(async (req, res) => {
    const d = await detalhe(req.params.id, req.sup);
    if (!d) return res.status(404).json({ error: 'Solicitação não encontrada.' });
    return res.json({ ...d, ia_leitura: IA.iaConfigurada() });
  }));

  // criar ou editar (rascunho ou reprovada → volta a rascunho); enviar: true manda para aprovação
  router.post('/sup/solicitacoes', logado(async (req, res) => {
    const b = req.body || {};
    if (!F.pode(req.sup, 'solicitacoes', b.id ? 'editar' : 'incluir')) return res.status(403).json({ error: b.id ? 'Seu perfil de acesso não edita solicitações.' : 'Seu perfil de acesso não abre solicitações.' });
    // Normal ou urgente; na edição, a antiga (baixa/alta) pode ficar como estava.
    const prioridadeOk = F.PRIORIDADES_ESCOLHA.includes(b.prioridade) || (b.id && b.prioridade in F.PRIORIDADES);
    if (!(b.tipo in F.TIPOS) || !prioridadeOk) return res.status(400).json({ error: 'Informe o tipo (aplicação direta, estoque ou serviço) e a prioridade (normal ou urgente).' });
    const servico = b.tipo === 'servico';
    const horimetro = servico ? numBr(b.horimetro) : null;
    if (servico && !b.imobilizado_id) return res.status(400).json({ error: 'Serviço: escolha a máquina onde o serviço será feito.' });
    const temHoras = String(b.horimetro ?? '').trim() !== '';
    if (servico && temHoras && !(horimetro >= 0)) return res.status(400).json({ error: 'Horas da máquina inválidas.' });
    // horas obrigatórias só para a máquina que controla horímetro na SSCrop (implemento, plataforma, arado… não têm)
    if (servico && !temHoras && Number((await repo.maquina(Number(b.imobilizado_id)))?.controla_horimetro) === 1) {
      return res.status(400).json({ error: 'Serviço: esta máquina controla horímetro, informe as horas da máquina.' });
    }
    if (b.necessidade_em && !DATA.test(b.necessidade_em)) return res.status(400).json({ error: 'Data de necessidade inválida.' });
    const itens = (Array.isArray(b.itens) ? b.itens : []).map((i) => ({ item_id: Number(i.item_id) || null, codigo: txt(i.codigo, 40), descricao: txt(i.descricao),
      unidade: txt(i.unidade, 20), quantidade: numBr(i.quantidade), observacao: txt(i.observacao, 500) })).filter((i) => i.descricao);
    if (!itens.length) return res.status(400).json({ error: 'Inclua pelo menos um item.' });
    if (itens.some((i) => !(i.quantidade > 0))) return res.status(400).json({ error: 'Informe a quantidade de todos os itens.' });
    if (itens.length > 200) return res.status(400).json({ error: 'No máximo 200 itens por solicitação.' });
    if (servico) {
      // serviço: só itens da categoria Serviços da SSCrop (sem item livre)
      const ok = new Set((await repo.servicosSscrop('', 1000)).map((x) => Number(x.id)));
      if (itens.some((i) => !ok.has(Number(i.item_id)))) return res.status(400).json({ error: 'Serviço: use só os itens da categoria Serviços da SSCrop.' });
    }
    if (b.enviar) {
      // quem envia é sempre o solicitante: na edição, o dono da solicitação
      const dono = b.id ? (await repo.solicitacoes.obter(String(b.id)))?.solicitante_id : req.sup.id;
      const falta = faltaAprovador(dono || req.sup.id, await mapaUsuarios());
      if (falta) return res.status(400).json({ error: falta });
    }
    const cab = { tipo: b.tipo, prioridade: b.prioridade, fazenda_id: Number(b.fazenda_id) || null, safra_id: Number(b.safra_id) || null,
      ponto_estoque_id: b.tipo === 'estoque' ? Number(b.ponto_estoque_id) || null : null, necessidade_em: b.necessidade_em || null, observacao: txt(b.observacao, 2000),
      imobilizado_id: null, imobilizado_codigo: null, imobilizado_descricao: null, horimetro };
    // o imobilizado (máquina) do cadastro da SSCrop; guarda código e descrição do momento. Aplicação direta: onde será
    // aplicado; estoque: opcional, a máquina de uso (vai para a cotação, o mapa, o pedido e o romaneio do mesmo jeito)
    if (b.imobilizado_id) {
      const m = await repo.maquina(Number(b.imobilizado_id));
      if (!m) return res.status(400).json({ error: 'Imobilizado não encontrado no cadastro de máquinas.' });
      Object.assign(cab, { imobilizado_id: m.id, imobilizado_codigo: m.codigo, imobilizado_descricao: m.descricao });
    }
    let id = b.id;
    if (id) {
      const s = await repo.solicitacoes.obter(id);
      if (!s) return res.status(404).json({ error: 'Solicitação não encontrada.' });
      if (!['rascunho', 'reprovada', 'em_aprovacao'].includes(s.status) || (s.solicitante_id !== req.sup.id && !F.tem(req.sup, 'admin'))) return res.status(409).json({ error: 'Essa solicitação não pode mais ser editada.' });
      const emAprovacao = s.status === 'em_aprovacao';
      // editada durante a aprovação: o aprovador não pode decidir pela versão antiga (links do e-mail/Outlook apagados)
      if (emAprovacao) await repo.aprovacaoEmail.apagarDe('solicitacao', id);
      await repo.solicitacoes.atualizar(id, { ...cab, status: 'rascunho', motivo: null });
      await repo.solicitacoes.gravarItens(id, itens);
      await repo.historico.add(id, 'rascunho', emAprovacao ? 'Solicitação editada durante a aprovação (o link enviado antes deixou de valer)' : 'Solicitação editada', req.sup);
    } else {
      id = await repo.solicitacoes.criar({ ...cab, status: 'rascunho', solicitante_id: req.sup.id }, itens);
      await repo.historico.add(id, 'rascunho', 'Solicitação criada', req.sup);
    }
    if (b.enviar) {
      await repo.solicitacoes.atualizar(id, { status: 'em_aprovacao', enviado_em: new Date().toISOString() });
      await repo.historico.add(id, 'aprovacao', 'Enviada para aprovação', req.sup);
      await notificarAprovacao(req, 'solicitacao', id);
    }
    return res.json({ ok: true, id });
  }));

  router.post('/sup/solicitacoes/:id/acao', logado(async (req, res) => {
    const d = await detalhe(req.params.id, req.sup);
    if (!d) return res.status(404).json({ error: 'Solicitação não encontrada.' });
    const { acao, comentario } = req.body || {};
    const id = req.params.id; const a = d.acoes;
    if (acao === 'enviar' && a.enviar) {
      const falta = faltaAprovador(d.solicitacao.solicitante_id, await mapaUsuarios());
      if (falta) return res.status(400).json({ error: falta });
      await repo.solicitacoes.atualizar(id, { status: 'em_aprovacao', enviado_em: new Date().toISOString() });
      await repo.historico.add(id, 'aprovacao', 'Enviada para aprovação', req.sup, comentario);
      await notificarAprovacao(req, 'solicitacao', id);
    } else if ((acao === 'aprovar' || acao === 'reprovar') && a.aprovar) {
      const r = await decidirSolicitacao(id, req.sup, acao, comentario, 'portal', F.descreverDispositivo(req.get('user-agent')), (req.body || {}).recusar);
      if (r.error) return res.status(r.status).json({ error: r.error });
    } else if (acao === 'rejeitar') {
      if (!a.rejeitar) {
        return res.status(d.pedidos.some((p) => !['reprovado', 'cancelado'].includes(p.status)) ? 409 : 403).json({ error: d.pedidos.some((p) => !['reprovado', 'cancelado'].includes(p.status))
          ? 'A solicitação já tem pedido: reprove ou cancele o pedido antes de rejeitar.' : 'Seu usuário não pode rejeitar solicitação aprovada.' });
      }
      if (!txt(comentario)) return res.status(400).json({ error: 'Informe o motivo da rejeição.' });
      const cot = d.cotacao;
      if (cot) await repo.cotacoes.descartar(cot.id);
      await repo.solicitacoes.atualizar(id, { status: 'rascunho', aprovado_por: null, aprovado_em: null, enviado_em: null, motivo: txt(comentario, 1000), aprovacao_obs: null });
      await repo.historico.add(id, 'rascunho', `Devolvida ao rascunho de ${d.solicitacao.solicitante || 'quem pediu'} depois de aprovada${cot ? ` (cotação ${cot.codigo} descartada)` : ''}`, req.sup, comentario);
      logger.info?.(`[sscrop] suprimentos: ${d.solicitacao.codigo} rejeitada após aprovação por ${req.sup.email}`);
    } else if (acao === 'cancelar' && a.cancelar) {
      await repo.solicitacoes.atualizar(id, { status: 'cancelada', motivo: txt(comentario, 1000) });
      await repo.historico.add(id, 'cancelada', 'Solicitação cancelada', req.sup, comentario);
    } else return res.status(403).json({ error: 'Ação não permitida nesta etapa ou para o seu usuário.' });
    return res.json({ ok: true });
  }));

  router.post('/sup/solicitacoes/:id/excluir', logado(async (req, res) => {
    const d = await detalhe(req.params.id, req.sup);
    if (!d) return res.status(404).json({ error: 'Solicitação não encontrada.' });
    if (!d.acoes.excluir) {
      return res.status(403).json({ error: d.pedidos.some((p) => ['aprovado', 'faturado'].includes(p.status))
        ? 'A solicitação tem pedido aprovado: cancele o pedido em vez de excluir.' : 'Seu usuário não pode excluir esta solicitação.' });
    }
    if (String((req.body || {}).confirmacao || '').trim().toUpperCase() !== d.solicitacao.codigo) return res.status(400).json({ error: `Digite ${d.solicitacao.codigo} para confirmar.` });
    await repo.solicitacoes.excluir(req.params.id);
    logger.info?.(`[sscrop] suprimentos: ${d.solicitacao.codigo} excluída por ${req.sup.email}`);
    return res.json({ ok: true });
  }));

  // --- cotação
  const cotacaoDoComprador = async (req, res) => {
    if (!F.tem(req.sup, 'comprador')) { res.status(403).json({ error: 'Só o comprador mexe na cotação.' }); return null; }
    const c = await repo.cotacoes.obter(req.params.id);
    if (!c) { res.status(404).json({ error: 'Cotação não encontrada.' }); return null; }
    const sol = await repo.solicitacoes.obter(c.solicitacao_id);
    if (sol && !F.compradorPode(req.sup, sol.comprador_id)) { res.status(403).json({ error: `Esta compra está com ${sol.comprador}. Peça ao gestor de compras para trocar o comprador.` }); return null; }
    return c;
  };
  /**
   * Serviço feito: o comprador lança o pedido da solicitação de serviço (sem cotação): prestador, valor de cada serviço
   * e, se quiser, o arquivo (nota, OS, orçamento). Vai para a aprovação por alçada, como os pedidos da cotação; não tem
   * recebimento (a comprovação é o pedido e a nota, ligada em Pedidos aprovados).
   */
  router.post('/sup/solicitacoes/:id/pedido-servico', logado(async (req, res) => {
    const d = await detalhe(req.params.id, req.sup);
    if (!d) return res.status(404).json({ error: 'Solicitação não encontrada.' });
    if (!d.acoes.pedido_servico) return res.status(409).json({ error: 'Só o comprador da solicitação de serviço aprovada, sem pedido em andamento, lança o pedido.' });
    const b = req.body || {};
    const fornecedor = txt(b.fornecedor);
    if (!fornecedor) return res.status(400).json({ error: 'Informe o prestador do serviço.' });
    const sol = d.solicitacao;
    const itens = d.itens.filter((it) => !it.situacao);
    const valores = new Map((Array.isArray(b.itens) ? b.itens : []).map((x) => [Number(x.ordem), numBr(x.preco_unitario)]));
    if (itens.some((it) => !(valores.get(it.ordem) > 0))) return res.status(400).json({ error: 'Informe o valor de cada serviço.' });
    let buf = null;
    if (b.arquivo && b.arquivo.base64) {
      buf = Buffer.from(String(b.arquivo.base64), 'base64');
      if (buf.length > MAX_ARQUIVO) return res.status(413).json({ error: 'Arquivo acima de 10 MB.' });
    }
    const total = itens.reduce((t, it) => t + valores.get(it.ordem) * Number(it.quantidade), 0);
    const primeiroAprovador = (await repo.usuarios.porId(sol.solicitante_id))?.aprovador_ped_id || null;
    const pid = await repo.pedidos.criar({ solicitacao_id: sol.id, fornecedor, documento: txt(b.documento, 20), moeda: 'R$', valor_total: F.arred(total), valor_brl: F.arred(total),
      condicao_pagamento: txt(b.condicao_pagamento, 255), observacao: txt(b.observacao, 1000), tipo: 'servico', imobilizado_id: sol.imobilizado_id,
      imobilizado_codigo: sol.imobilizado_codigo, imobilizado_descricao: sol.imobilizado_descricao, fazenda_id: sol.fazenda_id,
      status: 'em_aprovacao', criado_por: req.sup.id, aprovador_atual_id: primeiroAprovador },
    itens.map((it) => ({ item_id: it.item_id, codigo: it.codigo, descricao: it.descricao, unidade: it.unidade, quantidade: it.quantidade,
      preco_unitario: valores.get(it.ordem), observacao: it.observacao || null })));
    if (buf) {
      await repo.anexos.criar({ entidade: 'pedido', entidade_id: pid, nome: txt(b.arquivo.nome) || 'comprovante', tipo: txt(b.arquivo.tipo, 120), tamanho: buf.length,
        conteudo: buf.toString('base64'), enviado_por: req.sup.id });
    }
    await repo.solicitacoes.atualizar(sol.id, { status: 'em_pedido', comprador_id: sol.comprador_id || req.sup.id });
    const p = await repo.pedidos.obter(pid);
    await repo.historico.add(sol.id, 'aprovacao_pedido', `Serviço feito: pedido ${F.numeroFmt('PC', p.numero)} lançado (${fornecedor}, R$ ${fmtBr(total)})${buf ? ' com arquivo' : ''}`, req.sup, txt(b.observacao, 1000));
    await notificarAprovacao(req, 'pedido', pid);
    return res.json({ ok: true, id: pid, codigo: F.numeroFmt('PC', p.numero) });
  }));

  router.post('/sup/solicitacoes/:id/cotacao', logado(async (req, res) => {
    const d = await detalhe(req.params.id, req.sup);
    if (!d || !d.acoes.cotar) return res.status(409).json({ error: 'A solicitação precisa estar aprovada e sem cotação.' });
    const prazo = req.body && req.body.prazo_resposta;
    if (prazo && !DATA.test(prazo)) return res.status(400).json({ error: 'Prazo de resposta inválido.' });
    // quem abre primeiro assume a compra (fila livre); com comprador definido, a cotação é dele
    const comprador = d.solicitacao.comprador_id || req.sup.id;
    const id = await repo.cotacoes.criar({ solicitacao_id: req.params.id, comprador_id: comprador, prazo_resposta: prazo || null, status: 'aberta' });
    await repo.solicitacoes.atualizar(req.params.id, { status: 'em_cotacao', comprador_id: comprador });
    await repo.historico.add(req.params.id, 'cotacao', d.solicitacao.comprador_id ? 'Cotação aberta' : `Cotação aberta · ${req.sup.nome} assumiu a compra`, req.sup);
    return res.json({ ok: true, id });
  }, 'comprador'));
  router.post('/sup/cotacoes/:id', logado(async (req, res) => {
    const c = await cotacaoDoComprador(req, res); if (!c) return null;
    const prazo = req.body && req.body.prazo_resposta;
    if (prazo && !DATA.test(prazo)) return res.status(400).json({ error: 'Prazo de resposta inválido.' });
    await repo.cotacoes.atualizar(c.id, { prazo_resposta: prazo || null });
    return res.json({ ok: true });
  }));
  router.post('/sup/cotacoes/:id/fornecedores', logado(async (req, res) => {
    const c = await cotacaoDoComprador(req, res); if (!c) return null;
    if (c.status === 'fechada') return res.status(409).json({ error: 'Cotação já fechada (pedidos gerados).' });
    const b = req.body || {};
    if (!txt(b.nome)) return res.status(400).json({ error: 'Informe o fornecedor.' });
    const fid = await repo.cotacoes.addFornecedor({ cotacao_id: c.id, nome: txt(b.nome), documento: txt(b.documento, 20), email: txt(b.email, 160) });
    // fornecedor novo: volta a esperar respostas
    if (c.status === 'mapa') await repo.cotacoes.atualizar(c.id, { status: 'aberta' });
    await repo.historico.add(c.solicitacao_id, 'cotacao', `Fornecedor convidado: ${txt(b.nome)}`, req.sup);
    return res.json({ ok: true, id: fid });
  }));
  router.post('/sup/cotacoes/:id/fornecedores/:fid/remover', logado(async (req, res) => {
    const c = await cotacaoDoComprador(req, res); if (!c) return null;
    if (c.status === 'fechada') return res.status(409).json({ error: 'Cotação já fechada.' });
    const f = await repo.cotacoes.fornecedor(req.params.fid);
    if (!f || f.cotacao_id !== c.id) return res.status(404).json({ error: 'Fornecedor não encontrado.' });
    await repo.cotacoes.removerFornecedor(f.id);
    await repo.historico.add(c.solicitacao_id, 'cotacao', `Fornecedor retirado: ${f.nome}`, req.sup);
    return res.json({ ok: true });
  }));

  /** Planilha (xlsx) da cotação para o fornecedor preencher. */
  router.get('/sup/cotacoes/:id/planilha', logado(async (req, res) => {
    const c = await repo.cotacoes.obter(req.params.id);
    const f = c && (await repo.cotacoes.fornecedor(String(req.query.fornecedor || '')));
    if (!c || !f || f.cotacao_id !== c.id) return res.status(404).json({ error: 'Cotação ou fornecedor não encontrado.' });
    const s = await repo.solicitacoes.obter(c.solicitacao_id);
    const itens = (await repo.solicitacoes.itens(c.solicitacao_id)).filter((i) => i.situacao !== 'recusado'); // recusado na aprovação não é cotado
    const L = [];
    L.push([{ v: `Grupo Sete — Cotação ${F.numeroFmt('CT', c.numero)}`, s: 4 }, null, null, null, null, null, null, null, null, { v: `COT:${c.id}:${f.id}`, s: 8 }]);
    L.push([{ v: 'Fornecedor:', s: 5 }, f.nome]);
    L.push([{ v: 'Responder até:', s: 5 }, c.prazo_resposta ? dataBr(c.prazo_resposta) : 'o quanto antes']);
    L.push([{ v: 'Referência:', s: 5 }, `${F.numeroFmt('SC', s.numero)} · ${F.TIPOS[s.tipo] || ''} · prioridade ${F.PRIORIDADES[s.prioridade] || ''}${s.necessidade_em ? ` · necessidade ${dataBr(s.necessidade_em)}` : ''}`]);
    const maq = s.imobilizado_id ? await repo.maquina(s.imobilizado_id) : null;
    if (maq) {
      // um campo por linha (rótulo na coluna B, valor na C), como as condições da proposta
      L.push([]);
      L.push([null, { v: 'Equipamento (aplicação direta)', s: 5 }]);
      for (const [rot, v] of camposMaquina(maq)) L.push([null, { v: rot, s: 6 }, { v: String(v), s: 6 }]);
      L.push([]);
    }
    if (s.observacao) L.push([{ v: 'Observação:', s: 5 }, s.observacao]);
    L.push([{ v: 'Preencha as células amarelas (preço unitário sem impostos destacados, marca e condições) e devolva este arquivo.', s: 9 }]);
    L.push([{ v: 'Não tem o item? Deixe o preço vazio e escreva NÃO TEM em "Situação". Oferece outro equivalente? Escreva SIMILAR e descreva em "Marca / observação".', s: 9 }]);
    L.push([]);
    const hi = L.length;
    L.push(['Item', 'Código', 'Descrição', 'Unidade', 'Quantidade', 'Preço unitário', 'Total', 'Marca / observação', 'Situação'].map((v) => ({ v, s: 1 })));
    itens.forEach((it, i) => {
      const r = hi + 2 + i; // linha do Excel (1-based)
      // observação do item vai junto da descrição (a leitura da resposta é pelo nome das colunas: não muda nada)
      L.push([{ v: it.ordem, s: 6 }, { v: it.codigo || (it.item_id ? String(it.item_id) : ''), s: 6 }, { v: it.observacao ? `${it.descricao} (obs.: ${it.observacao})` : it.descricao, s: 6 }, { v: it.unidade || '', s: 6 },
        { v: Number(it.quantidade), s: 3 }, { v: '', s: 7 }, { f: `IF(F${r}="","",E${r}*F${r})`, s: 3 }, { v: '', s: 2 }, { v: '', s: 2 }]);
    });
    const ult = hi + 1 + itens.length;
    L.push([null, null, null, null, null, { v: 'Total', s: 5 }, { f: `SUM(G${hi + 2}:G${ult})`, s: 3 }]);
    L.push([]);
    L.push([null, { v: 'Condições da proposta', s: 5 }]);
    for (const [rot, ex] of [['Moeda (R$ ou US$)', 'R$'], ['Prazo de entrega (dias)', ''], ['Condição de pagamento', ''], ['Frete (CIF ou FOB)', 'CIF'],
      ['Valor do frete', ''], ['Desconto (valor)', ''], ['Validade da proposta (data)', ''], ['Observações', '']]) {
      L.push([null, { v: rot, s: 6 }, { v: ex, s: 2 }]);
    }
    const buf = gerarXlsx(L, { aba: 'Cotação', larguras: [7, 12, 46, 10, 13, 16, 16, 30, 14, 4], proteger: true });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nomeArquivo(`Cotacao_${F.numeroFmt('CT', c.numero)}_${f.nome}`)}.xlsx"`);
    return res.send(buf);
  }));

  /** Cabeçalho do pedido impresso com os dados de faturamento da fazenda (quem compra); vazio sem cadastro. */
  const cabecalhoFaturamento = (f) => {
    if (!f) return '';
    const doc = String(f.documento || '').replace(/\D/g, '');
    const rotDoc = doc.length === 14 ? 'CNPJ' : 'CPF';
    const endereco = [[f.logradouro, f.numero].filter(Boolean).join(', '), f.complemento, f.bairro && f.bairro !== f.logradouro ? f.bairro : null].filter(Boolean).join(' · ');
    const campo = (rot, v) => (v ? `<div><b>${rot}</b>${esc(v)}</div>` : '');
    return `<div class="fat"><div class="fat-c"><div class="fat-n">${esc(f.razao_social)}${f.nome_fantasia ? ` <span>· ${esc(f.nome_fantasia)}</span>` : ''}</div>
<div class="fat-g">${campo(rotDoc, f.documento)}${campo('Inscrição estadual', f.inscricao_estadual)}${campo('Endereço', endereco)}
${campo('Município / UF', [f.municipio, f.uf].filter(Boolean).join(' / '))}${campo('CEP', f.cep)}${campo('Referência', f.referencia)}
${campo('Telefone', f.telefone)}${campo('E-mail', f.email)}${campo('Localização', f.localizacao)}</div></div><!--logo--></div>`;
  };

  /** Logo da Faz Sete no topo das páginas para imprimir (embutida, sem depender de outra requisição). */
  let logoSrc;
  try {
    logoSrc = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(__dirname, '..', '..', 'dados', 'logo-faz-sete.jpg')).toString('base64');
  } catch { logoSrc = ''; }
  const logo = logoSrc ? `<img class="logo" src="${logoSrc}" alt="Faz Sete">` : '';
  // com o quadro de faturamento (pedido), a logo vai dentro dele; senão, no topo à direita
  const comLogo = (corpo) => (corpo.includes('<!--logo-->') ? corpo.replace('<!--logo-->', logo.replace('class="logo"', 'class="logo-fat"')) : logo + corpo);

  /** Página para imprimir/salvar em PDF (cotação para o fornecedor ou pedido de compra). */
  const pagina = (titulo, corpo) => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title>
<style>body{font-family:Inter,"Segoe UI",Arial,sans-serif;color:#1d2a22;margin:32px;font-size:13px}h1{font-size:20px;margin:0 0 4px}
.sub{color:#5f6b63;margin-bottom:18px}table{width:100%;border-collapse:collapse;margin-top:10px}th,td{border:1px solid #c9d2cb;padding:6px 8px;text-align:left;vertical-align:top}
th{background:#e6f2e0;font-size:11px;text-transform:uppercase;letter-spacing:.04em}.n{text-align:right;white-space:nowrap}.campo{background:#fff6cc;min-width:90px}
.grade{display:grid;grid-template-columns:repeat(3,1fr);gap:8px 24px;margin:12px 0}.grade b{display:block;font-size:11px;color:#5f6b63;text-transform:uppercase}
.assins{display:grid;grid-template-columns:1fr 1fr;gap:48px;margin-top:56px;page-break-inside:avoid}.assin-t{font-size:11px;font-weight:700;color:#5f6b63;text-transform:uppercase;letter-spacing:.05em}
.assin-n{font-size:15px;font-weight:700;margin-top:6px;min-height:20px}.assin-d{font-size:12px;color:#5f6b63;margin-top:2px}.assin-d .ok{color:#3c8f25;font-weight:700}
.assin-l{border-bottom:1px solid #1d2a22;height:56px}.assin-r{font-size:11px;color:#5f6b63;margin-top:4px;text-align:center}
.fat{display:flex;align-items:center;gap:16px;border:1.5px solid #1d2a22;border-radius:8px;padding:10px 14px;margin-bottom:16px}
.fat-c{flex:1;min-width:0}.fat-n{font-size:16px;font-weight:800;margin:0 0 6px}.fat-n span{font-weight:600;color:#5f6b63}.fat-g{display:grid;grid-template-columns:repeat(3,1fr);gap:4px 20px;font-size:12px}
.fat-g b{display:block;font-size:10px;color:#5f6b63;text-transform:uppercase;letter-spacing:.04em}
.maq{border:1px solid #c9d2cb;border-radius:8px;padding:8px 12px;margin:0 0 12px;background:#f7faf6}.maq-t{font-size:11px;font-weight:700;color:#3c8f25;text-transform:uppercase;letter-spacing:.05em;margin-bottom:4px}
.maq-g{display:grid;grid-template-columns:repeat(3,1fr);gap:4px 20px;font-size:12.5px}.maq-g b{display:block;font-size:10px;color:#5f6b63;text-transform:uppercase;letter-spacing:.04em}
.obs{border:1px solid #c9d2cb;border-radius:8px;padding:8px 12px;margin:12px 0 0;font-size:13px;page-break-inside:avoid}.obs-t{font-size:11px;color:#5f6b63;text-transform:uppercase;letter-spacing:.04em;margin-bottom:2px}.obs-n{font-size:14px;white-space:nowrap}
.logo{float:right;height:56px;margin:-6px 0 8px 16px}.logo-fat{height:64px;flex:none}
.botao{position:fixed;bottom:16px;right:16px;padding:8px 16px;background:#6cc24a;color:#fff;border:0;border-radius:8px;font-weight:700;cursor:pointer}
@media print{.botao{display:none}body{margin:12mm}}</style></head><body><button class="botao" onclick="window.print()">Imprimir / salvar PDF</button>${comLogo(corpo)}
<script>setTimeout(function(){window.print()},400)</script></body></html>`;

  router.get('/sup/cotacoes/:id/imprimir', logado(async (req, res) => {
    const c = await repo.cotacoes.obter(req.params.id);
    const f = c && (await repo.cotacoes.fornecedor(String(req.query.fornecedor || '')));
    if (!c || !f || f.cotacao_id !== c.id) return res.status(404).send('Cotação não encontrada.');
    const s = await repo.solicitacoes.obter(c.solicitacao_id);
    const itens = (await repo.solicitacoes.itens(c.solicitacao_id)).filter((i) => i.situacao !== 'recusado'); // recusado na aprovação não é cotado
    const maq = s.imobilizado_id ? await repo.maquina(s.imobilizado_id) : null;
    const linhas = itens.map((it) => `<tr><td>${it.ordem}</td><td>${esc(it.codigo || it.item_id || '')}</td><td>${esc(it.descricao)}${obsItem(it.observacao)}</td><td>${esc(it.unidade || '')}</td>
      <td class="n">${fmtBr(it.quantidade, 2)}</td><td class="campo"></td><td class="campo"></td><td class="campo"></td></tr>`).join('');
    res.type('html').send(pagina(`Cotação ${F.numeroFmt('CT', c.numero)}`, `<h1>Solicitação de cotação ${F.numeroFmt('CT', c.numero)}</h1>
<div class="sub">Grupo Sete · para <b>${esc(f.nome)}</b>${c.prazo_resposta ? ` · responder até <b>${dataBr(c.prazo_resposta)}</b>` : ''} · referência ${F.numeroFmt('SC', s.numero)}${s.necessidade_em ? ` · necessidade ${dataBr(s.necessidade_em)}` : ''}</div>
${quadroMaquina(maq, s)}${obsGeral(s.observacao, s.tipo === 'servico')}
<table><thead><tr><th>Item</th><th>Código</th><th>Descrição</th><th>Un.</th><th class="n">Quantidade</th><th>Preço unitário</th><th>Total</th><th>Marca / obs.</th></tr></thead><tbody>${linhas}</tbody></table>
<div class="grade"><div><b>Moeda</b>________</div><div><b>Prazo de entrega (dias)</b>________</div><div><b>Condição de pagamento</b>________________</div>
<div><b>Frete (CIF/FOB)</b>________</div><div><b>Valor do frete</b>________</div><div><b>Desconto (valor)</b>________</div><div><b>Validade da proposta</b>________</div></div>`));
  }));

  /**
   * Solicitação de compra para imprimir/PDF (uso interno): dados (tipo, prioridade, situação, local, safra, estoque,
   * máquina, datas, pessoas), as observações (da solicitação e do aprovador), os itens com a situação de cada um e as
   * assinaturas do solicitante e do aprovador (com a aprovação no sistema, quando houver).
   */
  const STATUS_SOL_NOME = { rascunho: 'Rascunho', em_aprovacao: 'Em aprovação', aprovada: 'Aprovada', reprovada: 'Reprovada', em_cotacao: 'Em cotação',
    em_pedido: 'Em pedido', concluida: 'Concluída', cancelada: 'Cancelada' };
  const SITUACAO_ITEM = { nao_autorizado: 'não autorizado', retirado: 'retirado', recotado: 'recotado', recusado: 'recusado na aprovação' };
  router.get('/sup/solicitacoes/:id/imprimir', logado(async (req, res) => {
    const s = await repo.solicitacoes.obter(req.params.id);
    if (!s) return res.status(404).send('Solicitação não encontrada.');
    const [itens, cad, usuarios] = await Promise.all([repo.solicitacoes.itens(s.id), repo.cadastros(), repo.usuarios.listar()]);
    const maq = s.imobilizado_id ? (await repo.maquina(s.imobilizado_id)) || { codigo: s.imobilizado_codigo, descricao: s.imobilizado_descricao }
      : s.imobilizado_codigo || s.imobilizado_descricao ? { codigo: s.imobilizado_codigo, descricao: s.imobilizado_descricao } : null;
    const nomeDe = (lista, id) => (cad[lista] || []).find((x) => String(x.id) === String(id))?.nome || '';
    const porId = new Map(usuarios.map((u) => [u.id, u]));
    const vinculado = porId.get(porId.get(s.solicitante_id)?.aprovador_sol_id)?.nome || '';
    const quando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '');
    const decidida = s.aprovado_em && !['em_aprovacao', 'rascunho'].includes(s.status);
    const codigo = F.numeroFmt('SC', s.numero);
    const campos = [['Situação', STATUS_SOL_NOME[s.status] || s.status], ['Tipo', F.TIPOS[s.tipo] || s.tipo], ['Prioridade', F.PRIORIDADES[s.prioridade] || s.prioridade],
      ['Local de uso', nomeDe('fazendas', s.fazenda_id) || '–'], s.safra_id && ['Safra', nomeDe('safras', s.safra_id) || '–'],
      s.tipo === 'estoque' && ['Ponto de estoque', nomeDe('pontos_estoque', s.ponto_estoque_id) || '–'],
      ['Necessário até', s.necessidade_em ? dataBr(s.necessidade_em) : '–'], ['Aberta em', dataBr(s.criado_em)], ['Solicitante', s.solicitante || '–'],
      ['Aprovador', (decidida && s.aprovador) || vinculado || '–'],
      decidida && [s.status === 'reprovada' ? 'Reprovada em' : 'Aprovada em', quando(s.aprovado_em)],
      s.comprador && ['Comprador', s.comprador]].filter(Boolean);
    const linhas = itens.map((it) => `<tr${it.situacao ? ' style="color:#8a948d"' : ''}><td>${it.ordem}</td><td>${esc(it.codigo || it.item_id || '')}</td><td>${esc(it.descricao)}${obsItem(it.observacao)}</td>
      <td>${esc(it.unidade || '')}</td><td class="n">${fmtBr(it.quantidade, 2)}</td><td>${it.situacao ? `${esc(SITUACAO_ITEM[it.situacao] || it.situacao)}${it.situacao_motivo ? ` · ${esc(it.situacao_motivo)}` : ''}` : 'na compra'}</td></tr>`).join('');
    const maqHtml = maq ? quadroMaquina(maq, s).replace('Equipamento · aplicação direta', s.tipo === 'aplicacao' ? 'Equipamento · aplicação direta' : 'Máquina de uso') : '';
    const obsApr = s.aprovacao_obs && decidida && s.status !== 'reprovada'
      ? `<div style="font-size:12.5px;margin:0 0 10px;padding:6px 10px;background:#eef3ff;border-left:3px solid #2853a8;border-radius:4px"><b>Observação do aprovador${s.aprovador ? ` (${esc(s.aprovador)})` : ''}:</b> ${esc(s.aprovacao_obs)}</div>` : '';
    const motivo = s.status === 'reprovada' && s.motivo ? `<div style="font-size:12.5px;margin:0 0 10px;padding:6px 10px;background:#fdecea;border-left:3px solid #b3261e;border-radius:4px"><b>Motivo da reprovação:</b> ${esc(s.motivo)}</div>` : '';
    const bloco = (titulo, nome, detalhe) => `<div class="assin"><div class="assin-t">${titulo}</div>
<div class="assin-n">${esc(nome || '')}</div><div class="assin-d">${detalhe}</div><div class="assin-l"></div><div class="assin-r">Assinatura</div></div>`;
    res.type('html').send(pagina(`Solicitação ${codigo}`, `<h1>Solicitação de compra ${codigo}</h1>
<div class="sub">Grupo Sete · ${itens.length} ${itens.length === 1 ? 'item' : 'itens'} · impresso em ${quando(new Date().toISOString())}</div>
<div class="grade" style="grid-template-columns:repeat(4,1fr);border:1px solid #c9d2cb;border-radius:8px;padding:10px 14px;background:#f7faf6">${campos.map(([k, v]) => `<div><b>${k}</b>${esc(v)}</div>`).join('')}</div>
${maqHtml}${obsGeral(s.observacao, s.tipo === 'servico')}${obsApr}${motivo}
<table><thead><tr><th>Item</th><th>Código</th><th>Descrição</th><th>Un.</th><th class="n">Quantidade</th><th>Situação</th></tr></thead><tbody>${linhas}</tbody></table>
<div class="assins">
${bloco('Solicitante', s.solicitante || '', `Aberta em ${quando(s.criado_em)}`)}
${bloco('Aprovação', (decidida && s.aprovador) || vinculado, decidida ? (s.status === 'reprovada' ? `✗ Reprovada no sistema em ${quando(s.aprovado_em)}` : `<span class="ok">✓ Aprovada no sistema em ${quando(s.aprovado_em)}</span>`) : 'Data: ____/____/______')}
</div>`));
  }));

  /**
   * Mapa de cotações para imprimir/PDF (paisagem): dados da solicitação, itens × fornecedores (★ menor preço, escolhido
   * destacado), total e condições de cada proposta, os resumos (sugestão, fornecedor único, escolhido) e o bloco de
   * aprovação (justificativa, aprovado/reprovado, assinaturas). A escolha é a salva; sem escolha salva, a sugestão.
   */
  router.get('/sup/cotacoes/:id/mapa', logado(async (req, res) => {
    const c = await repo.cotacoes.obter(req.params.id);
    if (!c) return res.status(404).send('Cotação não encontrada.');
    const [s, itens, fs, precos, dolar, cad] = await Promise.all([repo.solicitacoes.obter(c.solicitacao_id), repo.solicitacoes.itens(c.solicitacao_id),
      repo.cotacoes.fornecedores(c.id), repo.cotacoes.precos(c.id), repo.dolarPtax(), repo.cadastros()]);
    const mapa = F.montarMapa(itens, fs, precos, { dolar });
    const forn = mapa.fornecedores;
    if (!forn.length) return res.status(409).type('html').send(pagina('Mapa de cotações', '<h1>Mapa de cotações</h1><div class="sub">Nenhuma proposta recebida ainda.</div>'));
    const comprador = c.comprador_id ? await repo.usuarios.porId(c.comprador_id) : null;
    const maq = s.imobilizado_id ? (await repo.maquina(s.imobilizado_id)) || { codigo: s.imobilizado_codigo, descricao: s.imobilizado_descricao } : null;
    const nomeDe = (lista, id) => (cad[lista] || []).find((x) => String(x.id) === String(id))?.nome || '';
    const R = (v) => `R$ ${fmtBr(v)}`;
    const fator = (f) => (f.moeda === 'US$' ? Number(dolar) || 0 : 1);

    // escolha: a salva; sem nenhuma, a sugestão (como a tela)
    const escolha = {};
    for (const l of mapa.linhas) { const o = l.ofertas.find((x) => x.escolhido); if (o) escolha[l.item.ordem] = o.fornecedor_id; }
    const salva = Object.keys(escolha).length > 0;
    if (!salva) for (const [ordem, id] of mapa.sugestao.por_item) escolha[ordem] = id;
    const totalEsc = mapa.linhas.reduce((t, l) => t + (l.ofertas.find((o) => o.fornecedor_id === escolha[l.item.ordem])?.total_brl || 0), 0);
    const idsEsc = [...new Set(Object.values(escolha))];
    const fretesEsc = idsEsc.reduce((t, id) => { const f = forn.find((x) => x.id === id); return t + (f ? F.extrasProposta(f) * fator(f) : 0); }, 0); // frete − desconto
    const freteEsc = idsEsc.reduce((t, id) => { const f = forn.find((x) => x.id === id); return t + (f ? (Number(f.valor_frete) || 0) * fator(f) : 0); }, 0);
    const descEsc = idsEsc.reduce((t, id) => { const f = forn.find((x) => x.id === id); return t + (f ? (Number(f.valor_desconto) || 0) * fator(f) : 0); }, 0)
      + mapa.linhas.reduce((t, l) => t + (l.ofertas.find((o) => o.fornecedor_id === escolha[l.item.ordem])?.desconto_brl || 0), 0); // geral + o dos itens escolhidos
    const nomeF = (id) => forn.find((f) => f.id === id)?.nome || '';

    // layout de impressão (A4 deitado): o que decidir primeiro (três totais), depois o mapa e a aprovação.
    // O escolhido leva ✔ além do verde, para sair também em impressora preto e branco.
    const unico = mapa.sugestao.unico;
    const esco = new Set(idsEsc);
    const cab = forn.map((f) => {
      const selos = [esco.has(f.id) && '<span class="selo s-esc">✔ escolhido</span>', unico?.fornecedor_id === f.id && '<span class="selo">menor total</span>'].filter(Boolean).join(' ');
      return `<th colspan="2" class="f${esco.has(f.id) ? ' f-esc' : ''}">${esc(f.nome)}<div class="fm">${esc(f.moeda || 'R$')}${f.prazo_entrega_dias != null ? ` · entrega ${f.prazo_entrega_dias} dia(s)` : ''}</div>${selos ? `<div class="selos">${selos}</div>` : ''}</th>`;
    }).join('');
    const sub = forn.map((f) => `<th class="n${esco.has(f.id) ? ' f-esc' : ''}">Unitário</th><th class="n${esco.has(f.id) ? ' f-esc' : ''}">Total</th>`).join('');
    const linhas = mapa.linhas.map((l) => `<tr><td class="it"><b>${l.item.ordem}.</b> ${esc(l.item.descricao)}${l.item.codigo ? `<div class="cod">${esc(l.item.codigo)}</div>` : ''}${l.item.observacao ? `<div class="obsit">obs.: ${esc(l.item.observacao)}</div>` : ''}</td>
<td class="n">${fmtBr(l.item.quantidade, 2)}<div class="cod">${esc(l.item.unidade || '')}</div></td>${forn.map((f) => {
      const o = l.ofertas.find((x) => x.fornecedor_id === f.id);
      if (!o) return `<td class="n vazio" colspan="2">${(l.nao_tem || []).includes(f.id) ? 'não tem' : 'sem preço'}</td>`;
      const e = escolha[l.item.ordem] === f.id;
      return `<td class="n${e ? ' esc' : ''}">${f.moeda || 'R$'} ${fmtBr(o.preco)}${o.preco_cheio ? `<div class="cod"><s>${fmtBr(o.preco_cheio)}</s> <b class="dpct">−${fmtBr(o.desconto_pct, 1)}%</b></div>` : ''}${o.marca || o.similar ? `<div class="cod">${esc([o.marca, o.similar && 'similar'].filter(Boolean).join(' · '))}</div>` : ''}</td>`
        + `<td class="n tot${e ? ' esc' : ''}">${e ? '<span class="ck">✔</span> ' : ''}${o.menor ? '★ ' : ''}${R(o.total_brl)}</td>`;
    }).join('')}</tr>`).join('');
    const totais = forn.map((f) => `<td class="n${esco.has(f.id) ? ' esc' : ''}" colspan="2"><span class="vt">${R(f.total_brl)}</span><div class="cod">${f.itens_cotados}/${mapa.linhas.length} itens · ${f.menores} menor(es)</div>${f.total_equalizado_brl != null ? `<div class="cod">equalizado ${R(f.total_equalizado_brl)}${f.equalizado_incompleto ? ` (${f.equalizado_incompleto} sem preço de ninguém)` : ''}</div>` : ''}</td>`).join('');
    // frete em linha própria e destacado (só aparece se alguma proposta tem frete)
    const temFrete = forn.some((f) => Number(f.valor_frete) > 0 || f.frete);
    const fretes = forn.map((f) => {
      const v = Number(f.valor_frete) || 0;
      if (!v) return `<td colspan="2" class="n frs${esco.has(f.id) ? ' esc' : ''}">${f.frete ? `${esc(f.frete)}${/cif/i.test(f.frete) ? ' · incluso' : ''}` : 'sem frete'}</td>`;
      return `<td colspan="2" class="n fr${esco.has(f.id) ? ' fr-esc' : ''}">Frete${f.frete ? ` ${esc(f.frete)}` : ''} <span class="frv">${f.moeda || 'R$'} ${fmtBr(v)}</span>${f.moeda === 'US$' ? `<div class="cod">${R(v * fator(f))}</div>` : ''}</td>`;
    }).join('');
    // desconto também em linha própria (verde), logo abaixo do frete
    const temDesc = forn.some((f) => Number(f.valor_desconto) > 0 || Number(f.desconto_itens) > 0);
    const descontos = forn.map((f) => {
      const vi = Number(f.desconto_itens) || 0; const vg = Number(f.valor_desconto) || 0; const v = vi + vg;
      if (!v) return `<td colspan="2" class="n frs">sem desconto</td>`;
      const parte = vi && vg ? `<div class="cod">itens ${fmtBr(vi)} · geral ${fmtBr(vg)}</div>` : vi ? '<div class="cod">nos itens</div>' : '';
      return `<td colspan="2" class="n ds${esco.has(f.id) ? ' ds-esc' : ''}">Desconto <span class="frv">− ${f.moeda || 'R$'} ${fmtBr(v)}</span>${parte}${f.moeda === 'US$' ? `<div class="cod">− ${R(v * fator(f))}</div>` : ''}</td>`;
    }).join('');
    const cond = forn.map((f) => `<td colspan="2" class="cond">${esc([f.condicao_pagamento && `pgto ${f.condicao_pagamento}`,
      f.validade && `válida até ${dataBr(f.validade)}`].filter(Boolean).join(' · ') || '–')}</td>`).join('');
    const escolhidos = idsEsc.map((id) => {
      const its = mapa.linhas.filter((l) => escolha[l.item.ordem] === id);
      const f = forn.find((x) => x.id === id);
      const v = its.reduce((t, l) => t + (l.ofertas.find((o) => o.fornecedor_id === id)?.total_brl || 0), 0) + (f ? F.extrasProposta(f) * fator(f) : 0);
      return `<div class="escf"><span>${esc(nomeF(id))} · ${its.length === 1 ? 'item' : 'itens'} ${its.map((l) => l.item.ordem).join(', ')}</span><b>${R(v)}</b></div>`;
    }).join('');
    const totalFinal = totalEsc + fretesEsc;
    const vsSug = totalFinal - mapa.sugestao.total_brl;
    const dados = [
      ['Solicitação', F.numeroFmt('SC', s.numero)], ['Solicitante', s.solicitante || '–'], ['Local de uso', nomeDe('fazendas', s.fazenda_id) || '–'],
      ['Safra', s.safra_id ? nomeDe('safras', s.safra_id) || '–' : '–'], ['Tipo', F.TIPOS[s.tipo] || s.tipo], ['Prioridade', F.PRIORIDADES[s.prioridade] || s.prioridade],
      ['Necessário até', s.necessidade_em ? dataBr(s.necessidade_em) : '–'], ['Comprador', comprador?.nome || '–'],
      (s.tipo === 'aplicacao' || maq) && [s.tipo === 'aplicacao' ? 'Equipamento' : 'Máquina de uso', maq ? [maq.codigo, maq.descricao].filter(Boolean).join(' · ') : '–'],
    ].filter(Boolean).map(([k, v]) => `<div><b>${k}</b>${esc(v)}</div>`).join('');
    const hoje = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
    const assin = (titulo, nome, data) => `<div class="assin"><div class="assin-t">${titulo}</div><div class="assin-n">${esc(nome || '')}</div><div class="assin-l"></div>
<div class="assin-r">Assinatura · Data: ${data || '____/____/______'}</div></div>`;
    // o comprador assina na impressão: a data vem preenchida com o dia em que o mapa foi impresso
    const dataImpressao = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });

    res.type('html').send(pagina(`Mapa de cotações ${F.numeroFmt('CT', c.numero)}`, `<style>@page{size:A4 landscape;margin:9mm}
@media print{body{margin:0}}body{font-size:12px}h1{font-size:19px;margin:0}.sub{margin:2px 0 8px}
.info{display:grid;grid-template-columns:repeat(${s.tipo === 'aplicacao' || maq ? 9 : 8},auto);gap:4px 18px;justify-content:start;border-top:1px solid #c9d2cb;border-bottom:1px solid #c9d2cb;padding:6px 0;margin:6px 0 8px;font-size:12px}
.info b{display:block;font-size:9.5px;color:#5f6b63;text-transform:uppercase;letter-spacing:.05em}
.obsm{font-size:12px;margin:0 0 8px;padding:5px 10px;background:#fff8e1;border-left:3px solid #e0a800;border-radius:4px}
.cards{display:grid;grid-template-columns:1fr 1fr 1.25fr;gap:10px;margin:8px 0 10px;page-break-inside:avoid}
.card{border:1px solid #c9d2cb;border-radius:8px;padding:7px 12px}.card .r{font-size:9.5px;font-weight:700;color:#5f6b63;text-transform:uppercase;letter-spacing:.06em}
.card .v{font-size:19px;font-weight:800;margin-top:1px}.card .d{font-size:11px;color:#5f6b63}.card.c-esc{border:2px solid #3c8f25;background:#f3f9ef}.card.c-esc .r{color:#3c8f25}
.escf b{white-space:nowrap}.escf{display:flex;justify-content:space-between;gap:10px;font-size:11px;border-top:1px solid #d9e3d6;margin-top:4px;padding-top:3px}
table.mapa{margin-top:0;font-size:11.5px}table.mapa thead{display:table-header-group}table.mapa tr{page-break-inside:avoid}
.mapa th,.mapa td{padding:4px 6px}.mapa th{font-size:9.5px}.mapa th.f{text-align:center;font-size:10.5px;letter-spacing:.02em;vertical-align:middle}
.mapa .fm{font-weight:600;text-transform:none;letter-spacing:0;color:#5f6b63;margin-top:1px;font-size:10px}.selos{margin-top:3px}
.selo{display:inline-block;font-size:9px;font-weight:800;letter-spacing:.03em;padding:1px 6px;border-radius:999px;border:1px solid #9aa59d;color:#3d4a42;background:#fff}
.selo.s-esc{border-color:#3c8f25;color:#fff;background:#3c8f25}.mapa th.f-esc{background:#cfe8c2}
.mapa td.it{width:22%}.obsit{font-size:10px;color:#7a4600;font-style:italic;margin-top:1px}.mapa .cod{font-size:10px;color:#6b776f;font-weight:400}.mapa td.esc{background:#e6f2e0;font-weight:700}.mapa td.tot{white-space:nowrap}
.ck{color:#3c8f25;font-weight:900}.mapa td.vazio{color:#9aa59d;text-align:center}.mapa tr.totais td,.mapa tr.totais th{border-top:2px solid #1d2a22}.vt{font-size:13.5px;font-weight:800}
.mapa tr.fretes td,.mapa tr.fretes th{border-top:1.5px solid #c98a00}.mapa td.fr{background:#fff1c9;font-weight:800;text-align:center;border:1.5px solid #c98a00}
.mapa td.fr-esc{background:#ffe08a}.mapa td.ds{background:#e3f4dc;font-weight:800;text-align:center;border:1.5px solid #3c8f25;color:#1f5e12}.mapa td.ds-esc{background:#c5e8b6}.mapa td.frs{color:#6b776f;text-align:center}.frv{font-size:13px}.dpct{color:#1f5e12}.dsd{font-weight:800;background:#e3f4dc;border:1px solid #3c8f25;border-radius:4px;padding:0 4px;color:#1f5e12}.frd{font-weight:800;background:#fff1c9;border:1px solid #c98a00;border-radius:4px;padding:0 4px;color:#1d2a22}
.cond{font-size:10px;color:#5f6b63;text-align:center}.legenda{font-size:10px;color:#5f6b63;margin:5px 0 0}
.fora{font-size:11px;margin:6px 0 0;padding:5px 10px;border:1px dashed #c9d2cb;border-radius:6px}
.aprov{display:grid;grid-template-columns:1fr 1fr;gap:48px;border:1.5px solid #1d2a22;border-radius:8px;padding:9px 16px 8px;margin-top:10px;page-break-inside:avoid}
.aprov h2{font-size:12px;margin:0 0 6px;text-transform:uppercase;letter-spacing:.06em}.caixas{display:flex;flex-wrap:wrap;gap:6px 20px;font-size:12.5px;font-weight:700;margin:0 0 8px}.caixas>div{white-space:nowrap}
.caixas span{display:inline-block;width:13px;height:13px;border:1.5px solid #1d2a22;margin-right:6px;vertical-align:-2px}.lin{border-bottom:1px solid #9aa59d;height:17px}
.aprov .assin-l{height:34px}.aprov .assin-n{font-size:13px;min-height:17px;margin-top:2px}.aprov .assin-r{font-size:10px}.logo{height:46px;margin:-4px 0 4px 16px}</style>
<h1>Mapa de cotações ${F.numeroFmt('CT', c.numero)}</h1>
<div class="sub">Grupo Sete · ${forn.length} proposta(s) · ${mapa.linhas.length} item(ns) · emitido em ${hoje}</div>
<div class="info">${dados}</div>
${s.observacao ? (s.tipo === 'servico' ? obsGeral(s.observacao, true) : `<div class="obsm"><b>Observação da solicitação:</b> ${esc(s.observacao)}</div>`) : ''}${s.aprovacao_obs ? `<div class="obsm" style="border-left-color:#2853a8;background:#eef3ff"><b>Observação do aprovador${s.aprovador ? ` (${esc(s.aprovador)})` : ''}:</b> ${esc(s.aprovacao_obs)}</div>` : ''}
<div class="cards">
<div class="card"><div class="r">Menor preço por item</div><div class="v">${R(mapa.sugestao.total_brl)}</div><div class="d">${mapa.sugestao.fornecedores} fornecedor(es)</div></div>
<div class="card"><div class="r">Melhor fornecedor único</div>${unico ? `<div class="v">${R(unico.total_brl)}</div><div class="d">${esc(nomeF(unico.fornecedor_id))}${mapa.sugestao.economia_brl > 0 ? ` · ${R(mapa.sugestao.economia_brl)} a mais que o menor preço por item` : ''}</div>` : '<div class="v">–</div><div class="d">nenhum fornecedor cotou todos os itens</div>'}</div>
<div class="card c-esc"><div class="r">${salva ? '✔ Escolhido pelo comprador' : 'Sugestão (nenhuma escolha salva)'}</div><div class="v">${R(totalFinal)}</div>
<div class="d">${Object.keys(escolha).length} de ${mapa.linhas.length} itens · ${idsEsc.length} pedido(s)${freteEsc ? ` · <span class="frd">frete ${R(freteEsc)}</span>` : ''}${descEsc ? ` · <span class="dsd">desconto ${R(descEsc)}</span>` : ''}${Math.abs(vsSug) > 0.005 ? ` · ${R(Math.abs(vsSug))} ${vsSug > 0 ? 'acima' : 'abaixo'} do menor preço por item` : ' · igual ao menor preço por item'}</div>${escolhidos}</div>
</div>
<table class="mapa"><thead><tr><th rowspan="2">Item</th><th rowspan="2" class="n">Qtd.</th>${cab}</tr><tr>${sub}</tr></thead><tbody>${linhas}
${temFrete ? `<tr class="fretes"><th colspan="2">Frete<div class="cod" style="text-transform:none;letter-spacing:0">somado no total da proposta</div></th>${fretes}</tr>` : ''}${temDesc ? `<tr class="descontos"><th colspan="2">Desconto<div class="cod" style="text-transform:none;letter-spacing:0">nos itens e no total; já abatido do total</div></th>${descontos}</tr>` : ''}<tr class="totais"><th colspan="2">Total da proposta<div class="cod" style="text-transform:none;letter-spacing:0">com frete, em R$</div></th>${totais}</tr><tr><td colspan="2" class="cod">Condições</td>${cond}</tr></tbody></table>
<div class="legenda"><b>✔</b> escolhido para a compra (em verde) · <b>★</b> menor preço do item (empate: menor prazo) · US$ convertido pela PTAX ${dolar ? fmtBr(dolar, 4) : '–'} · equalizado: o total somando, nos itens que faltaram, o menor preço dos outros fornecedores.</div>
${mapa.fora.length ? `<div class="fora"><b>Itens fora da compra:</b> ${mapa.fora.map((x) => `${x.ordem}. ${esc(x.descricao)} (${fmtBr(x.quantidade, 2)} ${esc(x.unidade || '')}) · ${esc(({ nao_autorizado: 'não autorizado', retirado: 'retirado', recotado: 'recotado', recusado: 'recusado na aprovação' })[x.situacao] || x.situacao)}${x.motivo ? `: ${esc(x.motivo)}` : ''}`).join('; ')}</div>` : ''}
<div class="aprov">${assin('Comprador', comprador?.nome, dataImpressao)}${assin('Aprovador', '')}</div>`));
  }));

  /**
   * Sugestão de frete para a proposta deste fornecedor (valor = itens da proposta, em R$): mediana do % de frete
   * nas notas de compra (frete destacado na NF-e) e nos pedidos do portal, do mesmo fornecedor, da mesma cidade ou UF.
   */
  router.get('/sup/cotacoes/:id/fornecedores/:fid/sugestao-frete', logado(async (req, res) => {
    const c = await cotacaoDoComprador(req, res); if (!c) return null;
    const f = await repo.cotacoes.fornecedor(req.params.fid);
    if (!f || f.cotacao_id !== c.id) return res.status(404).json({ error: 'Fornecedor não encontrado.' });
    const raiz = raizDoc(f.documento);
    const local = await repo.cidadeFornecedor(raiz);
    const sugestao = sugerirFrete(await repo.historicoFretes(), { documento: f.documento, cidade: local?.cidade, uf: local?.uf, valor: numBr(req.query.valor) });
    res.json({ sugestao, cidade: local?.cidade || null, uf: local?.uf || null, sem_documento: !raiz });
  }));

  /** Resposta do fornecedor: planilha (lida sozinha) e/ou preços digitados, e as condições. */
  // remover um arquivo anexado à resposta do fornecedor (PDF/imagem errados, repetidos); os preços já salvos ficam
  router.delete('/sup/cotacoes/:id/fornecedores/:fid/anexos/:aid', logado(async (req, res) => {
    const c = await cotacaoDoComprador(req, res); if (!c) return null;
    if (c.status === 'fechada') return res.status(409).json({ error: 'Cotação já fechada (pedidos gerados).' });
    const f = await repo.cotacoes.fornecedor(req.params.fid);
    if (!f || f.cotacao_id !== c.id) return res.status(404).json({ error: 'Fornecedor não encontrado.' });
    const a = await repo.anexos.obter(req.params.aid);
    if (!a || a.entidade !== 'fornecedor' || a.entidade_id !== f.id) return res.status(404).json({ error: 'Arquivo não encontrado.' });
    await repo.anexos.remover(a.id);
    await repo.historico.add(c.solicitacao_id, 'cotacao', `Arquivo removido da resposta de ${f.nome}: ${a.nome}`, req.sup);
    return res.json({ ok: true });
  }));
  router.post('/sup/cotacoes/:id/fornecedores/:fid/resposta', logado(async (req, res) => {
    const c = await cotacaoDoComprador(req, res); if (!c) return null;
    if (c.status === 'fechada') return res.status(409).json({ error: 'Cotação já fechada (pedidos gerados).' });
    const f = await repo.cotacoes.fornecedor(req.params.fid);
    if (!f || f.cotacao_id !== c.id) return res.status(404).json({ error: 'Fornecedor não encontrado.' });
    const b = req.body || {};
    const itens = await repo.solicitacoes.itens(c.solicitacao_id);
    let precos = Array.isArray(b.precos) ? b.precos.map((p) => {
      const sit = ['nao_tem', 'similar'].includes(p.situacao) ? p.situacao : null;
      const pu = sit === 'nao_tem' ? null : numBr(p.preco_unitario);
      const cheio = pu ? numBr(p.preco_cheio) : null; // preço antes do desconto do item (só vale se for maior que o líquido)
      return { ordem: Number(p.ordem), preco_unitario: pu, preco_cheio: cheio > pu ? cheio : null, marca: txt(p.marca, 160), situacao: sit };
    }).filter((p) => itens.some((i) => i.ordem === p.ordem) && (p.preco_unitario > 0 || p.situacao === 'nao_tem')) : null;
    let cond = b.condicoes || {};
    let lido = null;
    let buf = null; let nome = null;
    if (b.arquivo && b.arquivo.base64) {
      buf = Buffer.from(String(b.arquivo.base64), 'base64');
      if (buf.length > MAX_ARQUIVO) return res.status(413).json({ error: 'Arquivo acima de 10 MB.' });
      nome = txt(b.arquivo.nome) || 'cotacao';
    } else if (b.anexo_id) {
      // ler de novo uma planilha já anexada a este fornecedor
      const a = await repo.anexos.obter(String(b.anexo_id));
      if (!a || a.entidade !== 'fornecedor' || a.entidade_id !== f.id) return res.status(404).json({ error: 'Arquivo não encontrado neste fornecedor.' });
      buf = Buffer.from(a.conteudo, 'base64'); nome = a.nome;
    }
    if (buf && /\.xlsx$/i.test(nome)) {
      try {
        lido = lerRespostaCotacao(buf);
      } catch (e) {
        return res.status(400).json({ error: `Não consegui ler a planilha: ${e.message}` });
      }
      if (lido.marca && lido.marca !== `COT:${c.id}:${f.id}`) {
        return res.status(400).json({ error: 'Essa planilha é de outra cotação ou de outro fornecedor. Confira o arquivo.' });
      }
      if (!lido.precos.length) return res.status(400).json({ error: 'A planilha não tem nenhum preço preenchido (coluna "Preço unitário") nem item marcado NÃO TEM.' });
      if (!precos || !precos.length) precos = lido.precos.filter((p) => itens.some((i) => i.ordem === p.ordem));
      cond = { ...lido.condicoes, ...Object.fromEntries(Object.entries(cond).filter(([, v]) => v != null && v !== '')) };
    }
    // cotação no PDF do próprio fornecedor: lê as linhas com preço e propõe o vínculo com os nossos itens
    // (de-para salvo, código, descrição); a tela mostra para conferir e só grava os preços ao salvar
    // imagem (foto, print) ou PDF escaneado / que o leitor não entendeu: leitura pela IA (Claude), se configurada
    let pdf = null;
    const ehImagem = buf && /\.(png|jpe?g|webp|gif)$/i.test(nome);
    if (buf && (/\.pdf$/i.test(nome) || ehImagem)) {
      let leitura = null; let aviso = null;
      if (!ehImagem) {
        try {
          leitura = await lerCotacaoPdf(buf);
          if (!leitura.itens.length) aviso = leitura.com_texto ? 'Não achei linhas de item com preço neste PDF. Digite os preços abaixo.'
            : 'Este PDF não tem texto (parece imagem escaneada). Digite os preços abaixo.';
        } catch (e) {
          logger.error(`[sscrop] suprimentos: leitura do PDF ${nome}: ${e.message}`);
          aviso = 'Não consegui ler este PDF. Digite os preços abaixo.';
        }
      }
      if (ehImagem || aviso) {
        if (IA.iaConfigurada()) {
          try {
            leitura = await IA.lerCotacaoIA(buf, nome);
            aviso = leitura.itens.length ? null : 'A IA não achou linhas de item com preço neste arquivo. Digite os preços abaixo.';
          } catch (e) {
            logger.error(`[sscrop] suprimentos: leitura pela IA de ${nome}: ${e.message}`);
            aviso = /Digite/.test(e.message) ? e.message : 'Não consegui ler este arquivo pela IA. Digite os preços abaixo.';
          }
        } else if (ehImagem) {
          aviso = null; // sem IA configurada: imagem só fica anexada (como antes)
          leitura = null;
        }
      }
      if (leitura || aviso) {
        const its = leitura?.itens || [];
        const dp = its.length ? await repo.depara.doFornecedor(F.chaveFornecedor(f)) : [];
        pdf = { itens: its, condicoes: leitura?.condicoes || {}, vinculos: its.length ? F.vincularItens(itens, its, dp) : {}, fatores: F.fatoresEmbalagem(itens, its), pela_ia: Boolean(leitura?.pela_ia), aviso };
      }
    }
    if (buf && !b.anexo_id) {
      await repo.anexos.criar({ entidade: 'fornecedor', entidade_id: f.id, nome, tipo: txt(b.arquivo.tipo, 120), tamanho: buf.length,
        conteudo: buf.toString('base64'), enviado_por: req.sup.id });
      await repo.historico.add(c.solicitacao_id, 'cotacao', `Arquivo da cotação recebido: ${f.nome} (${nome})`, req.sup);
    }
    // sem preço nenhum não grava (não apaga os preços que já estão no mapa)
    if (!precos || !precos.length) {
      if (buf) return res.json({ ok: true, lidos: null, itens: itens.length, pdf });
      return res.status(400).json({ error: 'Informe pelo menos um preço (ou envie a planilha preenchida).' });
    }
    await repo.cotacoes.gravarPrecos(c.id, f.id, precos);
    // vínculos confirmados (item do fornecedor → nosso item): lembrados na próxima cotação deste fornecedor
    const vinc = (Array.isArray(b.vinculos) ? b.vinculos : []).map((v) => ({ it: itens.find((i) => i.ordem === Number(v.ordem)), v }))
      .filter((x) => x.it && (txt(x.v.codigo_fornecedor) || txt(x.v.descricao_fornecedor)))
      .map(({ it, v }) => ({ codigo_fornecedor: txt(v.codigo_fornecedor, 80), descricao_fornecedor: txt(v.descricao_fornecedor, 500), item_id: it.item_id || null, descricao_item: it.descricao }));
    if (vinc.length) await repo.depara.gravar(F.chaveFornecedor(f), vinc);
    const vf = numBr(cond.valor_frete);
    const vd = numBr(cond.valor_desconto);
    if (vd != null && vd < 0) return res.status(400).json({ error: 'O desconto não pode ser negativo.' });
    const condFinal = { moeda: cond.moeda === 'US$' ? 'US$' : 'R$', prazo_entrega_dias: cond.prazo_entrega_dias == null || cond.prazo_entrega_dias === '' ? null : Math.round(numBr(cond.prazo_entrega_dias)),
      condicao_pagamento: txt(cond.condicao_pagamento), frete: cond.frete === 'FOB' ? 'FOB' : cond.frete === 'CIF' ? 'CIF' : null, valor_frete: vf, valor_desconto: vd || null,
      validade: cond.validade && DATA.test(cond.validade) ? cond.validade : null, observacao: txt(cond.observacao, 1000) };
    await repo.cotacoes.atualizarFornecedor(f.id, { respondeu: 1, respondido_em: new Date().toISOString(), ...condFinal });
    // a cotação só vai para o mapa quando todos os fornecedores convidados responderem (ou o comprador encerrar)
    const todos = await repo.cotacoes.fornecedores(c.id);
    const faltam = todos.filter((x) => !Number(x.respondeu)).length;
    if (c.status === 'aberta' && !faltam) {
      await repo.cotacoes.atualizar(c.id, { status: 'mapa' });
      await repo.historico.add(c.solicitacao_id, 'mapa', 'Todos os fornecedores responderam: mapa de cotações', req.sup);
    }
    const nNaoTem = precos.filter((p) => p.situacao === 'nao_tem').length;
    await repo.historico.add(c.solicitacao_id, 'mapa', `Preços de ${f.nome}${lido ? ' (lidos da planilha)' : vinc.length ? ' (lidos do PDF do fornecedor)' : ''}: ${precos.length - nNaoTem} de ${itens.length} itens${nNaoTem ? ` · não tem ${nNaoTem}` : ''}`, req.sup);
    // devolve o que ficou gravado, para a tela mostrar os campos preenchidos
    return res.json({ ok: true, lidos: lido ? precos.length : null, itens: itens.length, precos, condicoes: condFinal });
  }));

  /** Comprador encerra a espera: vai para o mapa com as propostas que já chegaram. */
  router.post('/sup/cotacoes/:id/encerrar-respostas', logado(async (req, res) => {
    const c = await cotacaoDoComprador(req, res); if (!c) return null;
    if (c.status !== 'aberta') return res.status(409).json({ error: 'A cotação não está esperando respostas.' });
    const todos = await repo.cotacoes.fornecedores(c.id);
    const resp = todos.filter((x) => Number(x.respondeu));
    if (!resp.length) return res.status(400).json({ error: 'Nenhum fornecedor respondeu ainda.' });
    await repo.cotacoes.atualizar(c.id, { status: 'mapa' });
    await repo.historico.add(c.solicitacao_id, 'mapa', `Ida para o mapa sem esperar ${todos.length - resp.length} fornecedor(es): ${todos.filter((x) => !Number(x.respondeu)).map((x) => x.nome).join(', ')}`, req.sup);
    return res.json({ ok: true });
  }));

  router.post('/sup/cotacoes/:id/escolhas', logado(async (req, res) => {
    const c = await cotacaoDoComprador(req, res); if (!c) return null;
    if (c.status === 'fechada') return res.status(409).json({ error: 'Cotação já fechada.' });
    const escolhas = (Array.isArray(req.body && req.body.escolhas) ? req.body.escolhas : []).map((e) => ({ ordem: Number(e.ordem), fornecedor_id: txt(e.fornecedor_id, 40) }));
    await repo.cotacoes.escolher(c.id, escolhas);
    return res.json({ ok: true });
  }));

  /**
   * Item não autorizado pela direção (caro demais, por exemplo): sai do mapa e dos pedidos, com o motivo no item e no
   * histórico. autorizado: true desfaz (enquanto os pedidos não foram gerados).
   */
  router.post('/sup/cotacoes/:id/itens/:ordem/autorizacao', logado(async (req, res) => {
    const c = await cotacaoDoComprador(req, res); if (!c) return null;
    if (c.status === 'fechada') return res.status(409).json({ error: 'Os pedidos desta cotação já foram gerados.' });
    const ordem = Number(req.params.ordem);
    const it = (await repo.solicitacoes.itens(c.solicitacao_id)).find((x) => x.ordem === ordem);
    if (!it) return res.status(404).json({ error: 'Item não encontrado.' });
    if (req.body?.autorizado === true) {
      if (it.situacao !== 'nao_autorizado') return res.status(409).json({ error: 'Este item não está marcado como não autorizado.' });
      await repo.solicitacoes.marcarItem(c.solicitacao_id, ordem, null, null);
      await repo.historico.add(c.solicitacao_id, 'mapa', `Item ${ordem} autorizado de novo: ${it.descricao}`, req.sup);
      return res.json({ ok: true });
    }
    const motivo = txt(req.body?.motivo, 500);
    if (!motivo) return res.status(400).json({ error: 'Informe o motivo da não autorização.' });
    if (it.situacao) return res.status(409).json({ error: 'Este item já está fora da compra.' });
    await repo.solicitacoes.marcarItem(c.solicitacao_id, ordem, 'nao_autorizado', motivo);
    // tira a escolha do item (as dos outros itens ficam)
    const precos = await repo.cotacoes.precos(c.id);
    await repo.cotacoes.escolher(c.id, precos.filter((p) => Number(p.escolhido) && p.ordem !== ordem).map((p) => ({ ordem: p.ordem, fornecedor_id: p.fornecedor_id })));
    await repo.historico.add(c.solicitacao_id, 'mapa', `Item ${ordem} não autorizado (fora do pedido): ${it.descricao}`, req.sup, motivo);
    return res.json({ ok: true });
  }));

  /** Gera um pedido por fornecedor escolhido (vai para aprovação por alçada). */
  router.post('/sup/cotacoes/:id/gerar-pedidos', logado(async (req, res) => {
    const c = await cotacaoDoComprador(req, res); if (!c) return null;
    if (c.status === 'fechada') return res.status(409).json({ error: 'Os pedidos desta cotação já foram gerados.' });
    const itens = await repo.solicitacoes.itens(c.solicitacao_id);
    const [fs, precos] = await Promise.all([repo.cotacoes.fornecedores(c.id), repo.cotacoes.precos(c.id)]);
    const grupos = F.agruparEscolhas(itens.filter((it) => !it.situacao), precos); // não autorizado não entra no pedido
    if (!grupos.size) return res.status(400).json({ error: 'Escolha o fornecedor de pelo menos um item no mapa.' });
    // item sem fornecedor não some: cada um precisa de uma decisão (recotar numa solicitação nova ou retirar com motivo)
    const escolhidos = new Set([...grupos.values()].flat().map((l) => l.item.ordem));
    const semForn = itens.filter((it) => !it.situacao && !escolhidos.has(it.ordem));
    const decisao = new Map((Array.isArray(req.body?.pendentes) ? req.body.pendentes : []).map((x) => [Number(x.ordem), x]));
    const valida = (it) => { const x = decisao.get(it.ordem); return x && (x.destino === 'recotar' || (x.destino === 'retirar' && txt(x.motivo))); };
    if (semForn.some((it) => !valida(it))) {
      return res.status(409).json({ error: `${semForn.length} item(ns) ficaram sem fornecedor: escolha recotar ou retirar (com o motivo) para cada um.`,
        pendentes: semForn.map((it) => ({ ordem: it.ordem, descricao: it.descricao, quantidade: it.quantidade, unidade: it.unidade })) });
    }
    const dolar = await repo.dolarPtax();
    // aprovação do pedido: começa no aprovador de pedido vinculado ao solicitante (null: regra antiga da alçada)
    const solic = await repo.solicitacoes.obter(c.solicitacao_id);
    const primeiroAprovador = (solic && (await repo.usuarios.porId(solic.solicitante_id))?.aprovador_ped_id) || null;
    const criados = [];
    for (const [fid, linhas] of grupos) {
      const f = fs.find((x) => x.id === fid);
      const total = linhas.reduce((t, l) => t + l.preco_unitario * Number(l.item.quantidade), 0) + F.extrasProposta(f); // + frete − desconto
      const valorBrl = f.moeda === 'US$' ? (dolar ? total * dolar : null) : total;
      // eslint-disable-next-line no-await-in-loop
      const pid = await repo.pedidos.criar({ solicitacao_id: c.solicitacao_id, cotacao_id: c.id, fornecedor_id: f.id, fornecedor: f.nome, documento: f.documento,
        moeda: f.moeda, valor_total: F.arred(total), valor_brl: valorBrl == null ? null : F.arred(valorBrl), prazo_entrega_dias: f.prazo_entrega_dias,
        condicao_pagamento: f.condicao_pagamento, frete: f.frete, valor_frete: f.valor_frete, valor_desconto: Number(f.valor_desconto) ? f.valor_desconto : null, status: 'em_aprovacao', criado_por: req.sup.id, aprovador_atual_id: primeiroAprovador },
      linhas.map((l) => ({ item_id: l.item.item_id, codigo: l.item.codigo, descricao: l.item.descricao, unidade: l.item.unidade, quantidade: l.item.quantidade,
        preco_unitario: l.preco_unitario, preco_cheio: l.preco_cheio || null, marca: l.marca, observacao: l.item.observacao || null })));
      criados.push({ pid, fornecedor: f.nome, total, moeda: f.moeda });
    }
    await repo.cotacoes.atualizar(c.id, { status: 'fechada', fechado_em: new Date().toISOString() });
    await repo.solicitacoes.atualizar(c.solicitacao_id, { status: 'em_pedido' });
    await repo.historico.add(c.solicitacao_id, 'aprovacao_pedido', `${criados.length} pedido(s) gerado(s): ${criados.map((x) => `${x.fornecedor} ${x.moeda} ${fmtBr(x.total)}`).join('; ')}`, req.sup);
    // itens sem fornecedor: retirados (com motivo) ou para recotar numa solicitação nova, já aprovada (vai para "Aguardando cotação")
    const retirar = semForn.filter((it) => decisao.get(it.ordem).destino === 'retirar');
    const recotar = semForn.filter((it) => decisao.get(it.ordem).destino === 'recotar');
    for (const it of retirar) {
      const motivo = txt(decisao.get(it.ordem).motivo, 500);
      await repo.solicitacoes.marcarItem(c.solicitacao_id, it.ordem, 'retirado', motivo); // eslint-disable-line no-await-in-loop
      await repo.historico.add(c.solicitacao_id, 'aprovacao_pedido', `Item ${it.ordem} retirado (sem fornecedor): ${it.descricao}`, req.sup, motivo); // eslint-disable-line no-await-in-loop
    }
    let recotacao = null;
    if (recotar.length) {
      const s0 = await repo.solicitacoes.obter(c.solicitacao_id);
      const nid = await repo.solicitacoes.criar({ tipo: s0.tipo, prioridade: s0.prioridade, fazenda_id: s0.fazenda_id, safra_id: s0.safra_id, ponto_estoque_id: s0.ponto_estoque_id,
        necessidade_em: s0.necessidade_em, observacao: s0.observacao, imobilizado_id: s0.imobilizado_id, imobilizado_codigo: s0.imobilizado_codigo,
        imobilizado_descricao: s0.imobilizado_descricao, status: 'aprovada', solicitante_id: s0.solicitante_id, aprovado_por: s0.aprovado_por,
        aprovado_em: new Date().toISOString(), enviado_em: s0.enviado_em, origem_id: s0.id, comprador_id: c.comprador_id || s0.comprador_id || null },
      recotar.map((it) => ({ item_id: it.item_id, codigo: it.codigo, descricao: it.descricao, unidade: it.unidade, quantidade: it.quantidade, observacao: it.observacao })));
      const nova = await repo.solicitacoes.obter(nid);
      recotacao = { id: nid, numero: F.numeroFmt('SC', nova.numero) };
      const de = F.numeroFmt('SC', s0.numero);
      await repo.historico.add(nid, 'cotar', `Criada para recotar ${recotar.length} item(ns) da ${de} (sem fornecedor na cotação ${F.numeroFmt('CT', c.numero)}); já aprovada na ${de}`, req.sup);
      for (const it of recotar) await repo.solicitacoes.marcarItem(c.solicitacao_id, it.ordem, 'recotado', `na ${recotacao.numero}`); // eslint-disable-line no-await-in-loop
      await repo.historico.add(c.solicitacao_id, 'aprovacao_pedido', `${recotar.length} item(ns) sem fornecedor seguem para recotação na ${recotacao.numero}`, req.sup);
    }
    for (const x of criados) await notificarAprovacao(req, 'pedido', x.pid); // eslint-disable-line no-await-in-loop
    return res.json({ ok: true, pedidos: criados.length, retirados: retirar.length, recotacao });
  }));

  // --- decisões (as mesmas regras pelo portal e pelo link do e-mail)
  /**
   * Aprova/reprova a solicitação como `u`. recusar: ordens dos itens que o aprovador recusa (aprova o restante; os
   * recusados ficam marcados com o motivo e não entram na cotação). → { ok, recusados } ou { status, error }.
   */
  async function decidirSolicitacao(id, u, acao, comentario, origem = 'portal', dispositivo = '', recusar = []) {
    const onde = `pelo ${origem}${dispositivo ? ` ${dispositivo}` : ''}`;
    if (!['aprovar', 'reprovar'].includes(acao)) return { status: 400, error: 'Ação inválida.' };
    const d = await detalhe(id, u);
    if (!d) return { status: 404, error: 'Solicitação não encontrada.' };
    if (!d.acoes.aprovar) {
      return { status: d.solicitacao.status === 'em_aprovacao' ? 403 : 409,
        error: d.solicitacao.status === 'em_aprovacao' ? 'Seu usuário não pode aprovar esta solicitação.' : 'Esta solicitação não está mais em aprovação.' };
    }
    if (acao === 'reprovar' && !txt(comentario)) return { status: 400, error: 'Informe o motivo da reprovação.' };
    const apr = d.solicitacao.aprovador_vinculado;
    const lugar = apr && apr.id !== u.id ? ` (no lugar de ${apr.nome})` : '';
    // itens recusados na aprovação (o resto segue): só itens ainda na compra; recusar todos é reprovar
    const ordens = acao === 'aprovar' ? F.ordensRecusadas(recusar) : [];
    const abertos = d.itens.filter((it) => !it.situacao);
    const recusados = abertos.filter((it) => ordens.includes(Number(it.ordem)));
    if (ordens.length && recusados.length !== ordens.length) return { status: 400, error: 'Item inválido para recusar.' };
    if (recusados.length && recusados.length === abertos.length) return { status: 400, error: 'Para recusar todos os itens, reprove a solicitação.' };
    if (recusados.length && !txt(comentario)) return { status: 400, error: 'Informe o motivo da recusa dos itens.' };
    if (acao === 'aprovar') {
      for (const it of recusados) await repo.solicitacoes.marcarItem(id, it.ordem, 'recusado', txt(comentario, 500)); // eslint-disable-line no-await-in-loop
      // o comentário do aprovador fica na solicitação: o comprador vê em todas as etapas
      await repo.solicitacoes.atualizar(id, { status: 'aprovada', aprovado_por: u.id, aprovado_em: new Date().toISOString(), motivo: null, aprovacao_obs: txt(comentario, 1000) || null });
      const parte = recusados.length ? `, sem ${recusados.length === 1 ? 'o item' : `${recusados.length} itens`} ${recusados.map((it) => `${it.ordem}. ${it.descricao}`).join('; ')} (recusado${recusados.length === 1 ? '' : 's'})` : '';
      await repo.historico.add(id, 'cotar', `Solicitação aprovada ${onde}${lugar}${parte}`, u, comentario);
      if (!d.solicitacao.comprador_id) {
        const cp = await distribuirPorCategoria(id);
        if (cp) await repo.historico.add(id, 'cotar', `Encaminhada ao comprador ${cp.nome} (categoria dos itens)`, null);
      }
    } else {
      await repo.solicitacoes.atualizar(id, { status: 'reprovada', aprovado_por: u.id, aprovado_em: new Date().toISOString(), motivo: txt(comentario, 1000), aprovacao_obs: null });
      await repo.historico.add(id, 'aprovacao', `Solicitação reprovada ${onde}${lugar} (volta ao solicitante)`, u, comentario);
    }
    return { ok: true, recusados: recusados.length };
  }

  /**
   * Aprova/reprova o pedido como `u`. Com a vez definida (aprovador_atual_id): decide o aprovador da vez (ou o
   * administrador, no lugar dele); acima da alçada, a aprovação segue ao superior (→ { ok, proximo: { id, nome } }).
   * Sem a vez (pedido antigo): a regra da alçada. → { ok } ou { status, error }.
   */
  async function decidirPedido(p, u, acao, comentario, origem = 'portal', dispositivo = '') {
    const onde = `pelo ${origem}${dispositivo ? ` ${dispositivo}` : ''}`;
    if (!['aprovar', 'reprovar'].includes(acao)) return { status: 400, error: 'Ação inválida.' };
    if (p.status !== 'em_aprovacao') return { status: 409, error: 'Este pedido não está mais em aprovação.' };
    if (p.valor_brl == null) return { status: 409, error: 'Pedido em US$ sem dólar (PTAX) para a alçada: sincronize o dólar.' };
    const porId = await mapaUsuarios();
    const atual = p.aprovador_atual_id ? porId.get(p.aprovador_atual_id) : null;
    if (p.aprovador_atual_id) {
      if (!F.podeAprovarPedidoAgora(u, p)) return { status: 403, error: `A aprovação deste pedido está com ${atual ? atual.nome : 'outro aprovador'}.` };
    } else if (!F.podeAprovarPedido(u, p.valor_brl)) {
      return { status: 403, error: `Valor acima da sua alçada (${u.alcada == null ? 'sem papel de aprovador' : `até R$ ${fmtBr(u.alcada)}`}).` };
    }
    if (acao === 'reprovar' && !txt(comentario)) return { status: 400, error: 'Informe o motivo da reprovação.' };
    const cod = F.numeroFmt('PC', p.numero);
    const lugar = atual && atual.id !== u.id ? ` (no lugar de ${atual.nome})` : '';
    if (acao === 'aprovar' && atual) {
      // administrador no lugar de alguém: sem limite próprio, encerra; com limite, vale a alçada de quem era a vez
      const quemConta = atual.id === u.id ? atual : (F.semLimite(porId.get(u.id) || u) ? null : atual);
      const proximo = quemConta ? F.proximoAprovador(quemConta, p.valor_brl, porId) : null;
      if (proximo) {
        const prox = porId.get(proximo);
        await repo.pedidos.atualizar(p.id, { aprovador_atual_id: proximo });
        await repo.historico.add(p.solicitacao_id, 'aprovacao_pedido', `Pedido ${cod} (${p.fornecedor}) aprovado ${onde}${lugar}: R$ ${fmtBr(p.valor_brl)} passa da alçada`
          + ` (até R$ ${fmtBr(quemConta.alcada)}), segue para ${prox.nome}`, u, comentario);
        return { ok: true, proximo: { id: prox.id, nome: prox.nome } };
      }
    }
    await repo.pedidos.atualizar(p.id, { status: acao === 'aprovar' ? 'aprovado' : 'reprovado', aprovado_por: u.id, aprovado_em: new Date().toISOString(), motivo: txt(comentario, 1000) });
    if (acao === 'reprovar') {
      // pedido reprovado: a cotação volta ao mapa para o comprador escolher de novo
      const outros = (await repo.pedidos.daSolicitacao(p.solicitacao_id)).filter((x) => x.id !== p.id && !['reprovado', 'cancelado'].includes(x.status));
      if (!outros.length && p.cotacao_id) { await repo.cotacoes.atualizar(p.cotacao_id, { status: 'mapa', fechado_em: null }); await repo.solicitacoes.atualizar(p.solicitacao_id, { status: 'em_cotacao' }); }
    }
    await repo.historico.add(p.solicitacao_id, acao === 'aprovar' ? 'concluida' : 'mapa', `Pedido ${cod} (${p.fornecedor}) ${acao === 'aprovar' ? 'aprovado' : 'reprovado'} ${onde}${lugar}`, u, comentario);
    if (acao === 'aprovar') {
      // todos os pedidos ativos aprovados: a solicitação termina (a NF é anexada à parte)
      const ativos = (await repo.pedidos.daSolicitacao(p.solicitacao_id)).filter((x) => !['reprovado', 'cancelado'].includes(x.status));
      if (ativos.length && ativos.every((x) => ['aprovado', 'faturado'].includes(x.status))) {
        await repo.solicitacoes.atualizar(p.solicitacao_id, { status: 'concluida' });
        await repo.historico.add(p.solicitacao_id, 'concluida', 'Solicitação concluída: pedidos aprovados', u);
      }
    }
    return { ok: true };
  }

  // --- aprovação por e-mail: link de uso único para cada aprovador (server/email.js envia)
  /** Endereço do portal para os links: PORTAL_URL ou o da requisição que disparou o e-mail. */
  const origemPortal = (req) => (process.env.PORTAL_URL || `${String(req.headers['x-forwarded-proto'] || req.protocol).split(',')[0]}://${req.get('host')}`).replace(/\/+$/, '');

  /**
   * O que vai para aprovação, no layout do quadro "Solicitação · itens" do portal: campos (rótulo, valor; `pill` =
   * prioridade em etiqueta; `largo` = ocupa duas colunas) e a tabela de itens. Serve ao e-mail e à página do link.
   */
  const PRIO_COR = { baixa: ['#eef1ee', '#5f6b63'], normal: ['#e6efff', '#2853a8'], alta: ['#fff1dc', '#9a5800'], urgente: ['#fdecea', '#b3261e'] };
  async function resumoAprovacao(tipo, alvoId) {
    const cadP = repo.cadastros(); // em paralelo com o resto (cada consulta ao banco leva ~0,2 s)
    let cad = {};
    const nomeDe = (lista, id) => (cad[lista] || []).find((x) => String(x.id) === String(id))?.nome || '';
    // equipamento: o cadastro da máquina (descrição, código, tipo, marca, chassi, ano), como no PDF
    const equipamento = async (s) => {
      if (!s.imobilizado_id && !s.imobilizado_codigo && !s.imobilizado_descricao) return null;
      const m = (s.imobilizado_id && (await repo.maquina(s.imobilizado_id))) || { codigo: s.imobilizado_codigo, descricao: s.imobilizado_descricao };
      return { rotulo: 'Equipamento', valor: m.descricao || m.codigo || '–', largo: true,
        extra: [m.descricao && m.codigo, TIPO_MAQUINA[m.tipo_maquina] || m.tipo_maquina, m.marca, m.chassi && `chassi/placa ${m.chassi}`, m.ano_fabricacao && `ano ${m.ano_fabricacao}`,
          s.tipo === 'servico' && s.horimetro != null && `horas da máquina ${fmtBr(s.horimetro, 1)} h`].filter(Boolean).join(' · ') };
    };
    if (tipo === 'solicitacao') {
      const [s, itens, c] = await Promise.all([repo.solicitacoes.obter(alvoId), repo.solicitacoes.itens(alvoId), cadP]);
      if (!s) return null;
      cad = c;
      const eq = await equipamento(s);
      // aplicação direta: sempre mostra o equipamento; estoque: a máquina de uso, se foi escolhida (opcional)
      const equip = s.tipo === 'aplicacao' ? eq || { rotulo: 'Equipamento', valor: '–', largo: true } : eq && { ...eq, rotulo: 'Máquina de uso' };
      return { tipo, s, emAprovacao: s.status === 'em_aprovacao', codigo: F.numeroFmt('SC', s.numero), titulo: `Aprovação da solicitação ${F.numeroFmt('SC', s.numero)}`,
        secao: 'Solicitação · itens', sub: `${itens.length} ${itens.length === 1 ? 'item' : 'itens'}`,
        decisao: s.aprovado_por ? { status: s.status, quem: s.aprovador, em: s.aprovado_em } : null,
        dados: [{ rotulo: 'Prioridade', valor: F.PRIORIDADES[s.prioridade] || s.prioridade, pill: s.prioridade }, { rotulo: 'Tipo', valor: F.TIPOS[s.tipo] || s.tipo },
          { rotulo: 'Local de uso', valor: nomeDe('fazendas', s.fazenda_id) || '–' }, s.safra_id && { rotulo: 'Safra', valor: nomeDe('safras', s.safra_id) || '–' },
          s.tipo === 'estoque' && { rotulo: 'Ponto de estoque', valor: nomeDe('pontos_estoque', s.ponto_estoque_id) || '–' },
          equip,
          { rotulo: 'Necessário até', valor: s.necessidade_em ? dataBr(s.necessidade_em) : '–' }, { rotulo: 'Solicitante', valor: s.solicitante || '–' }].filter(Boolean),
        observacao: s.observacao,
        colunas: [{ t: '#' }, { t: 'Item' }, { t: 'Quantidade', dir: true }],
        linhas: itens.map((it) => [it.ordem, { codigo: it.codigo || it.item_id || '', texto: it.descricao, obs: it.observacao }, `${fmtBr(it.quantidade, 2)} ${it.unidade || ''}`.trim()]),
        total: null };
    }
    const p = await repo.pedidos.obter(alvoId);
    if (!p) return null;
    const [itens, s, quem, c] = await Promise.all([repo.pedidos.itens(p.id), repo.solicitacoes.obter(p.solicitacao_id),
      p.aprovado_por ? repo.usuarios.porId(p.aprovado_por) : null, cadP]);
    cad = c;
    const equip = await equipamento(s);
    const m = p.moeda || 'R$';
    return { tipo, p, s, emAprovacao: p.status === 'em_aprovacao', codigo: F.numeroFmt('PC', p.numero), titulo: `Aprovação do pedido ${F.numeroFmt('PC', p.numero)}`,
      secao: `Pedido ${F.numeroFmt('PC', p.numero)} · itens`, sub: `${itens.length} ${itens.length === 1 ? 'item' : 'itens'} · solicitação ${F.numeroFmt('SC', s.numero)}`,
      decisao: p.aprovado_por ? { status: p.status, quem: quem?.nome, em: p.aprovado_em } : null,
      dados: [{ rotulo: 'Fornecedor', valor: `${p.fornecedor}${p.documento ? ` · ${p.documento}` : ''}`, largo: true },
        { rotulo: 'Valor do pedido', valor: `${m} ${fmtBr(p.valor_total)}${m !== 'R$' && p.valor_brl != null ? ` (R$ ${fmtBr(p.valor_brl)})` : ''}` },
        { rotulo: 'Prioridade', valor: F.PRIORIDADES[s.prioridade] || s.prioridade, pill: s.prioridade },
        { rotulo: 'Condição de pagamento', valor: p.condicao_pagamento || '–' }, { rotulo: 'Prazo de entrega', valor: p.prazo_entrega_dias != null ? `${p.prazo_entrega_dias} dia(s)` : '–' },
        { rotulo: 'Frete', valor: [p.frete, Number(p.valor_frete) ? `${m} ${fmtBr(p.valor_frete)}` : null].filter(Boolean).join(' · ') || '–' },
        Number(p.valor_desconto) && { rotulo: 'Desconto', valor: `${m} ${fmtBr(p.valor_desconto)}` },
        { rotulo: 'Local de uso', valor: nomeDe('fazendas', s.fazenda_id) || '–' }, equip, { rotulo: 'Solicitante', valor: s.solicitante || '–' }].filter(Boolean),
      observacao: s.observacao || null,
      aprovacaoObs: s.aprovacao_obs ? { texto: s.aprovacao_obs, quem: s.aprovador || '' } : null,
      colunas: [{ t: '#' }, { t: 'Item' }, { t: 'Total', dir: true }],
      linhas: itens.map((it) => [it.ordem, { codigo: it.codigo || it.item_id || '', texto: it.descricao, obs: [it.marca, `${fmtBr(it.quantidade, 2)} ${it.unidade || ''} × ${m} ${fmtBr(it.preco_unitario)}`, it.observacao && `obs.: ${it.observacao}`].filter(Boolean).join(' · ') },
        `${m} ${fmtBr(Number(it.quantidade) * Number(it.preco_unitario))}`]),
      total: `${m} ${fmtBr(p.valor_total)}` };
  }

  const valorCampo = (d) => (d.pill ? `<span style="display:inline-block;padding:2px 10px;border-radius:999px;background:${(PRIO_COR[d.pill] || PRIO_COR.normal)[0]};color:${(PRIO_COR[d.pill] || PRIO_COR.normal)[1]};font-weight:700;font-size:13px">${esc(d.valor)}</span>` : esc(d.valor));

  /**
   * Quadro (campos + itens) com estilos na linha: serve ao e-mail (muitos leitores ignoram <style>) e à página do link.
   * Campos em blocos que quebram sozinhos (4 por linha no computador, 2 no celular, sem depender de media query);
   * itens em 3 colunas (código e observação junto da descrição) para caber no celular.
   */
  function quadroHtml(r, { max = Infinity } = {}) {
    const rot = 'font-size:11px;font-weight:700;color:#5f6b63;text-transform:uppercase;letter-spacing:.06em;padding-bottom:3px';
    const campos = r.dados.map((d) => `<div class="gs-campo${d.largo ? ' gs-largo' : ''}" style="display:inline-block;vertical-align:top;box-sizing:border-box;width:100%;max-width:${d.largo ? 340 : 170}px;padding:8px 10px">
<div style="${rot}">${esc(d.rotulo)}</div><div style="font-size:15px;font-weight:600;color:#1c211d">${valorCampo(d)}</div>${d.extra ? `<div style="font-size:12.5px;color:#5f6b63;margin-top:2px">${esc(d.extra)}</div>` : ''}</div>`).join('');
    const th = (c) => `<th style="padding:10px 8px;border-bottom:1px solid #e4e9e4;font-size:11px;font-weight:700;color:#5f6b63;text-transform:uppercase;letter-spacing:.06em;text-align:${c.dir ? 'right' : 'left'}">${c.t}</th>`;
    const td = (c, v) => {
      const base = `padding:11px 8px;border-bottom:1px solid #e4e9e4;font-size:14px;vertical-align:top;color:#1c211d;text-align:${c.dir ? 'right' : 'left'}${c.dir ? ';white-space:nowrap' : ''}`;
      if (v && typeof v === 'object') {
        return `<td style="${base}">${v.codigo ? `<div style="font-size:12px;color:#5f6b63">${esc(v.codigo)}</div>` : ''}<div style="font-weight:600">${esc(v.texto)}</div>${v.obs ? `<div style="font-size:12.5px;color:#5f6b63;margin-top:2px">${esc(v.obs)}</div>` : ''}</td>`;
      }
      return `<td style="${base}${c.t === '#' ? ';width:22px;color:#5f6b63' : ''}">${esc(v)}</td>`;
    };
    const linhas = r.linhas.slice(0, max).map((l) => `<tr>${l.map((v, i) => td(r.colunas[i], v)).join('')}</tr>`).join('');
    return `<div style="border:1.5px solid #8fd16f;border-radius:14px;overflow:hidden;background:#ffffff">
<div style="background:#f7faf5;padding:14px 18px"><div style="font-size:19px;font-weight:800;color:#1c211d">${esc(r.secao)}</div><div style="font-size:14px;color:#5f6b63;margin-top:2px">${esc(r.sub)}</div></div>
<div style="padding:4px 12px 14px">
<div style="background:#f4f7f4;border:1px solid #e4e9e4;border-radius:12px;padding:6px 4px;margin:10px 0 6px;font-size:0">${campos}</div>
${r.observacao ? `<div style="font-size:13px;color:#5f6b63;margin:6px 4px 0"><b>Observação:</b> ${esc(r.observacao)}</div>` : ''}
${r.aprovacaoObs ? `<div style="font-size:13px;color:#5f6b63;margin:6px 4px 0"><b>Observação do aprovador da solicitação${r.aprovacaoObs.quem ? ` (${esc(r.aprovacaoObs.quem)})` : ''}:</b> ${esc(r.aprovacaoObs.texto)}</div>` : ''}
<table role="presentation" style="width:100%;border-collapse:collapse;margin-top:10px"><tr>${r.colunas.map(th).join('')}</tr>${linhas}
${r.total ? `<tr><td colspan="${r.colunas.length - 1}" style="padding:11px 8px;text-align:right;font-size:14px;color:#1c211d"><b>Total</b></td><td style="padding:11px 8px;text-align:right;font-size:15px;white-space:nowrap;color:#1c211d"><b>${esc(r.total)}</b></td></tr>` : ''}</table>
${r.linhas.length > max ? `<div style="font-size:12px;color:#5f6b63;margin-top:6px">… e mais ${r.linhas.length - max} item(ns): veja todos na página de aprovação.</div>` : ''}
</div></div>`;
  }

  /** Corpo do e-mail: saudação, o quadro e os botões (documento completo: tela do celular e tema claro). */
  function htmlEmail(r, u, url, cabecalhoExtra = '') {
    const motivo = (texto, href) => `<a class="gs-mt" href="${href}" style="display:inline-block;padding:8px 14px;border-radius:999px;border:1.5px solid #e3a49f;background:#ffffff;color:#b3261e;font-weight:700;font-size:13.5px;text-decoration:none;margin:0 8px 8px 0">${esc(texto)}</a>`;
    const botao = (texto, href, cor) => `<a class="gs-bt" href="${href}" style="display:inline-block;min-width:130px;text-align:center;padding:14px 26px;border-radius:10px;background:${cor};color:#ffffff;font-weight:700;font-size:16px;text-decoration:none;margin:0 10px 10px 0">${texto}</a>`;
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">${cabecalhoExtra}
<style>:root{color-scheme:light only}
@media (max-width:480px){.gs-corpo{padding:12px 8px !important}.gs-campo{max-width:50% !important}.gs-largo{max-width:100% !important}.gs-bt{display:block !important;margin:0 0 10px 0 !important}}</style></head>
<body style="margin:0;padding:0;background:#f4f7f4">
<div class="gs-corpo" style="font-family:Arial,Helvetica,sans-serif;color:#1c211d;max-width:760px;margin:0 auto;background:#f4f7f4;padding:20px 14px">
<div style="font-size:13px;color:#5f6b63;margin-bottom:4px">Portal Grupo Sete · fluxo de compras</div>
<h2 style="margin:0 0 6px;font-size:21px;color:#1c211d">${esc(r.titulo)}</h2>
<p style="margin:0 0 16px;font-size:14px;color:#1c211d">Olá, ${esc(u.nome)}. Este item aguarda a sua aprovação.</p>
${quadroHtml(r, { max: 25 })}
<div style="margin:22px 0 4px">${botao('Aprovar', `${url}?acao=aprovar`, '#3c8f25')}${botao('Reprovar', `${url}?acao=reprovar`, '#b3261e')}</div>
${r.tipo === 'solicitacao' && r.linhas.length > 1 ? `<div style="margin:4px 0 8px"><a href="${url}?acao=itens" style="color:#2853a8;font-weight:700;font-size:14px">Aprovar recusando algum item…</a> <span style="font-size:12.5px;color:#5f6b63">(abre a página para marcar os itens)</span></div>` : ''}
<div style="margin:12px 0 0;font-size:13px;color:#5f6b63;font-weight:700">Reprovar com o motivo:</div>
<div style="margin:6px 0 0">${Object.entries(F.MOTIVOS_REPROVACAO).map(([k, t]) => motivo(t, `${url}?acao=reprovar&motivo=${k}`)).join('')}${motivo('Outro motivo (escrever)', `${url}?acao=reprovar`)}</div>
<p style="font-size:12px;color:#5f6b63;margin:10px 0 0">Aprovar registra a aprovação na hora; cada motivo acima reprova na hora com aquele motivo; Reprovar ou "Outro motivo" abre a página para você escrever. O link é só seu, vale por 7 dias e pode ser usado uma vez.
Você também pode decidir pelo portal, na tela Suprimentos. Não encaminhe este e-mail.</p></div></body></html>`;
  }

  /** Quem decide agora: com vínculo, só o aprovador da vez; sem vínculo (itens antigos), a regra antiga (papel e alçada). */
  async function quemAprova(tipo, r) {
    const todos = (await repo.usuarios.listar()).filter((u) => Number(u.ativo));
    const daVez = tipo === 'solicitacao' ? todos.find((u) => u.id === r.s.solicitante_id)?.aprovador_sol_id : r.p.aprovador_atual_id;
    return daVez ? todos.filter((u) => u.id === daVez) : todos.filter((u) => (tipo === 'solicitacao'
      ? F.tem(u, 'aprovador') && (u.id !== r.s.solicitante_id || F.tem(u, 'admin'))
      : r.p.valor_brl != null && F.podeAprovarPedido(u, r.p.valor_brl)));
  }

  /**
   * Envia o e-mail de aprovação para quem pode decidir: solicitação → aprovadores (menos quem pediu, salvo admin);
   * pedido → aprovadores de pedido com alçada para o valor. Um link por pessoa. Falha no envio não trava o fluxo.
   */
  async function notificarAprovacao(req, tipo, alvoId) {
    try {
      const r = await resumoAprovacao(tipo, alvoId);
      if (!r || !r.emAprovacao) return { enviados: [], falhas: [] };
      const quem = (await quemAprova(tipo, r)).filter((u) => /^\S+@\S+\.\S+$/.test(String(u.email || '')));
      const base = `${origemPortal(req)}${req.baseUrl}/sup/email/`;
      // Outlook: cartão com Aprovar/Reprovar em cima do e-mail (portal registrado na Microsoft): decide sem sair do
      // Outlook (os botões do e-mail abrem o navegador). OUTLOOK_CARTAO=nao desliga
      const originator = process.env.OUTLOOK_CARTAO === 'nao' ? null : process.env.OUTLOOK_ORIGINATOR;
      const solId = tipo === 'solicitacao' ? alvoId : r.p.solicitacao_id;
      const envios = await Promise.all(quem.map(async (u) => {
        const token = crypto.randomBytes(32).toString('base64url');
        const hash = hashToken(token);
        await repo.aprovacaoEmail.criar(hash, tipo, alvoId, u.id);
        const cartao = originator ? outlook.scriptDoCartao(outlook.cartaoAprovacao(r, { originator, token, nome: u.nome, motivos: F.MOTIVOS_REPROVACAO,
          acaoUrl: `${origemPortal(req)}${req.baseUrl}/sup/email-outlook`, portalUrl: `${origemPortal(req)}/?tela=suprimentos&sol=${solId}` })) : '';
        const env = await enviar({ para: u.email, assunto: `${r.titulo}${r.total ? ` · ${r.total}` : ''}`, html: htmlEmail(r, u, base + token, cartao),
          texto: `${r.titulo}\nAbra para aprovar ou reprovar: ${base}${token}` }, logger);
        if (!env.ok) await repo.aprovacaoEmail.apagar(hash); // o e-mail não saiu: o link não vale nem conta para a trava de reenvio
        return { nome: u.nome, ok: env.ok, erro: env.erro };
      }));
      return { enviados: envios.filter((x) => x.ok).map((x) => x.nome), falhas: envios.filter((x) => !x.ok).map((x) => x.nome),
        motivo: envios.find((x) => !x.ok)?.erro };
    } catch (e) {
      logger.error(`[aprovação por e-mail] ${e.message}`);
      return { enviados: [], falhas: [], erro: e.message };
    }
  }

  /** Confere o link do e-mail: → { t, u, r } ou { erro } (mensagem para a página). */
  async function lerLinkAprovacao(token) {
    const t = await repo.aprovacaoEmail.obter(hashToken(String(token || '')));
    if (!t) return { erro: 'Link inválido.' };
    const u = await repo.usuarios.porId(t.usuario_id);
    if (!u || !Number(u.ativo)) return { erro: 'Link inválido.' };
    const r = await resumoAprovacao(t.tipo, t.alvo_id);
    if (!r) return { erro: 'Esta solicitação ou pedido não existe mais.' };
    if (!r.emAprovacao) {
      const d = r.decisao;
      const st = { aprovada: 'aprovada', aprovado: 'aprovado', reprovada: 'reprovada', reprovado: 'reprovado', em_pedido: 'aprovada', em_cotacao: 'aprovada', concluida: 'aprovada', faturado: 'aprovado', cancelado: 'cancelado', cancelada: 'cancelada' }[d?.status || r.s.status];
      return { erro: `${r.codigo} não está mais em aprovação${st ? ` (${st}${d?.quem ? ` por ${d.quem}` : ''}${d?.em ? ` em ${new Date(d.em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })}` : ''})` : ''}.`, r };
    }
    if (t.usado_em) return { erro: 'Você já respondeu por este link.', r };
    if (t.expira_em < new Date().toISOString()) return { erro: 'Este link venceu. Decida pelo portal, na tela Suprimentos.', r };
    return { t, u, r };
  }

  /** Página do link (sem login): resumo e os botões para confirmar. */
  const paginaLink = (titulo, corpo) => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><meta name="color-scheme" content="light only"><title>${esc(titulo)}</title>
<style>:root{color-scheme:light only}@media (max-width:480px){body{padding:14px 8px !important}.gs-campo{max-width:50% !important}.gs-largo{max-width:100% !important}.bt{display:block;width:100%;margin:0 0 10px}h1{font-size:18px}}
body{font-family:Inter,"Segoe UI",Arial,sans-serif;color:#1c211d;background:#f4f7f4;margin:0;padding:24px 14px;font-size:14px}
.cx{max-width:820px;margin:0 auto}.topo{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:6px}
.topo img{height:46px}.marca{font-size:12px;color:#5f6b63}h1{font-size:20px;margin:4px 0 14px}
textarea{width:100%;box-sizing:border-box;min-height:70px;border:1px solid #c9d2cb;border-radius:10px;padding:8px 10px;font:inherit;margin:16px 0 10px}
.bt{border:0;border-radius:10px;padding:12px 24px;font-weight:700;font-size:15px;color:#fff;cursor:pointer;margin-right:8px}.ap{background:#3c8f25}.rp{background:#b3261e}
.msg{padding:12px 14px;border-radius:10px;background:#f7faf6;border:1px solid #dfe5e0;margin-top:14px}.erro{background:#fdecea;border-color:#f3c4bf;color:#8c1d18}.ok{background:#eaf6e4;border-color:#bfe0b0;color:#2b6a1a}
.pe{font-size:12px;color:#5f6b63;margin-top:14px}</style></head><body><div class="cx"><div class="topo"><div class="marca">Portal Grupo Sete · fluxo de compras</div>${logoSrc ? `<img src="${logoSrc}" alt="Faz Sete">` : ''}</div>${corpo}</div></body></html>`;

  const quadroResumo = (r) => `<h1>${esc(r.titulo)}</h1>${quadroHtml(r)}`;

  /** Reenvia o e-mail de aprovação (link novo para cada aprovador; os anteriores continuam valendo até a decisão). */
  /** Trava o reenvio repetido (clique duplo, botão apertado de novo): 1 minuto entre envios do mesmo item. */
  const reenvioRecente = async (tipo, alvoId) => {
    const em = await repo.aprovacaoEmail.ultimoEnvio(tipo, alvoId);
    return Boolean(em) && Date.now() - new Date(em).getTime() < intervaloReenvioMs;
  };
  const RECENTE = 'O e-mail de aprovação acabou de ser enviado. Aguarde um minuto antes de reenviar.';
  const respostaReenvio = (res, r) => {
    if (r.erro) return res.status(500).json({ error: `Não foi possível reenviar: ${r.erro}` });
    if (!r.enviados.length) {
      return res.status(409).json({ error: r.falhas.length ? `O e-mail não saiu para: ${r.falhas.join(', ')}. ${r.motivo || 'Confira a configuração do e-mail (SMTP).'}`
        : 'Nenhum aprovador ativo com e-mail cadastrado para este item. Confira a tela Usuários.' });
    }
    return res.json({ ok: true, enviados: r.enviados, falhas: r.falhas });
  };
  router.post('/sup/solicitacoes/:id/reenviar-aprovacao', logado(async (req, res) => {
    // mesma regra de acoes.reenviar, sem carregar o detalhe inteiro (cada consulta ao banco custa ~0,2 s)
    const s = await repo.solicitacoes.obter(req.params.id);
    if (!s) return res.status(404).json({ error: 'Solicitação não encontrada.' });
    if (s.status !== 'em_aprovacao' || (s.solicitante_id !== req.sup.id && !F.tem(req.sup, 'admin'))) return res.status(403).json({ error: 'Só dá para reenviar enquanto a solicitação está em aprovação (quem pediu ou o administrador).' });
    if (await reenvioRecente('solicitacao', s.id)) return res.status(429).json({ error: RECENTE });
    const r = await notificarAprovacao(req, 'solicitacao', req.params.id);
    if (r.enviados.length) await repo.historico.add(req.params.id, 'aprovacao', `Aprovação reenviada por e-mail para ${r.enviados.join(', ')}`, req.sup);
    return respostaReenvio(res, r);
  }));
  router.post('/sup/pedidos/:id/reenviar-aprovacao', logado(async (req, res) => {
    const p = await repo.pedidos.obter(req.params.id);
    if (!p) return res.status(404).json({ error: 'Pedido não encontrado.' });
    if (p.status !== 'em_aprovacao') return res.status(409).json({ error: 'Este pedido não está em aprovação.' });
    if (await reenvioRecente('pedido', p.id)) return res.status(429).json({ error: RECENTE });
    const r = await notificarAprovacao(req, 'pedido', p.id);
    if (r.enviados.length) await repo.historico.add(p.solicitacao_id, 'aprovacao_pedido', `Aprovação do pedido ${F.numeroFmt('PC', p.numero)} reenviada por e-mail para ${r.enviados.join(', ')}`, req.sup);
    return respostaReenvio(res, r);
  }, 'comprador'));

  /**
   * Link de aprovação para copiar e mandar ao aprovador (WhatsApp, Teams...): a mesma página do link do e-mail (o quadro
   * e os botões, que cabem no celular), sem enviar e-mail. Um link por aprovador da vez (decide como ele); vale 7 dias,
   * uma vez. A decisão fica no histórico "pelo link". Quem pode: quem pode reenviar o e-mail.
   */
  async function linkAprovacao(req, tipo, alvoId, solId) {
    const r = await resumoAprovacao(tipo, alvoId);
    if (!r || !r.emAprovacao) return { status: 409, error: 'Não está em aprovação.' };
    const quem = await quemAprova(tipo, r);
    if (!quem.length) return { status: 409, error: 'Nenhum aprovador ativo para este item. Confira a tela Usuários.' };
    // endereço que diz o que é: …/sup/aprovacao/solicitacao-SC-00030/<token> ou …/pedido-de-compra-PC-00021/<token>
    const base = `${origemPortal(req)}${req.baseUrl}/sup/aprovacao/${tipo === 'pedido' ? 'pedido-de-compra' : 'solicitacao'}-${r.codigo}/`;
    const links = await Promise.all(quem.map(async (u) => {
      const token = crypto.randomBytes(32).toString('base64url');
      await repo.aprovacaoEmail.criar(hashToken(token), tipo, alvoId, u.id, 7, 'link');
      return { nome: u.nome, link: base + token };
    }));
    await repo.historico.add(solId, tipo === 'pedido' ? 'aprovacao_pedido' : 'aprovacao',
      `Link de aprovação${tipo === 'pedido' ? ` do pedido ${r.codigo}` : ''} copiado para ${links.map((x) => x.nome).join(', ')}`, req.sup);
    return { codigo: r.codigo, titulo: r.titulo, total: r.total || null, links };
  }
  const responderLink = (res, r) => (r.error ? res.status(r.status).json({ error: r.error }) : res.json({ ok: true, ...r }));
  router.post('/sup/solicitacoes/:id/link-aprovacao', logado(async (req, res) => {
    const s = await repo.solicitacoes.obter(req.params.id);
    if (!s) return res.status(404).json({ error: 'Solicitação não encontrada.' });
    if (s.status !== 'em_aprovacao' || (s.solicitante_id !== req.sup.id && !F.tem(req.sup, 'admin'))) return res.status(403).json({ error: 'Só dá para copiar o link enquanto a solicitação está em aprovação (quem pediu ou o administrador).' });
    return responderLink(res, await linkAprovacao(req, 'solicitacao', s.id, s.id));
  }));
  router.post('/sup/pedidos/:id/link-aprovacao', logado(async (req, res) => {
    const p = await repo.pedidos.obter(req.params.id);
    if (!p) return res.status(404).json({ error: 'Pedido não encontrado.' });
    if (p.status !== 'em_aprovacao') return res.status(409).json({ error: 'Este pedido não está em aprovação.' });
    return responderLink(res, await linkAprovacao(req, 'pedido', p.id, p.solicitacao_id));
  }, 'comprador'));

  /**
   * Clique no cartão do Outlook (Aprovar/Reprovar): o Outlook manda o token da Microsoft no Authorization (conferido em
   * server/outlook.js) e o nosso token do link no corpo. Quem clicou (e-mail do token) tem de ser o dono do link.
   * Resposta: CARD-ACTION-STATUS (aviso no Outlook) e, com sucesso, o cartão novo (CARD-UPDATE-IN-BODY).
   */
  const semAcento = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '');
  const respostaOutlook = (res, status, msg, cartao) => {
    res.setHeader('CARD-ACTION-STATUS', semAcento(msg).slice(0, 200));
    if (!cartao) return res.status(status).end();
    res.setHeader('CARD-UPDATE-IN-BODY', 'true');
    return res.status(status).json(cartao);
  };
  router.post('/sup/email-outlook', rota(async (req, res) => {
    let quem;
    try { quem = await validarOutlook(req.get('authorization'), origemPortal(req)); } catch (e) {
      logger.error(`[outlook] token recusado: ${e.message}`);
      // o motivo curto (sem os dados do token) aparece no Outlook, para saber o que acertar
      return respostaOutlook(res, 401, `Nao foi possivel confirmar o seu usuario no Outlook (${String(e.message).split(' (')[0]}). Use o link do e-mail.`);
    }
    const { token, acao, comentario, obs, recusar } = req.body || {};
    const l = await lerLinkAprovacao(token);
    if (l.erro) return respostaOutlook(res, 409, l.erro);
    if (String(l.u.email || '').toLowerCase() !== quem.email) return respostaOutlook(res, 403, 'Este e-mail de aprovacao e de outra pessoa.');
    // reprovar: o motivo escolhido na lista e o complemento escrito (opcional)
    const nRecusar = l.t.tipo === 'solicitacao' && acao === 'aprovar' ? F.ordensRecusadas(recusar).length : 0;
    // aprovar sem recusar item: o motivo da lista não vale (era para reprovar); fica só o texto escrito
    const com = acao === 'aprovar' && !nRecusar ? txt(obs, 500) : [txt(comentario, 500), txt(obs, 500)].filter(Boolean).join(' · ');
    if (acao === 'reprovar' && !com) return respostaOutlook(res, 200, 'Escolha ou escreva o motivo da reprovacao e clique em Reprovar de novo.'); // 200: o Outlook só mostra o aviso assim
    if (nRecusar && !com) return respostaOutlook(res, 200, 'Escolha ou escreva o motivo da recusa dos itens marcados e clique em Aprovar de novo.');
    const r = l.t.tipo === 'solicitacao' ? await decidirSolicitacao(l.t.alvo_id, l.u, acao, com, 'Outlook', '', recusar) : await decidirPedido(l.r.p, l.u, acao, com, 'Outlook');
    if (r.error && r.status === 400) return respostaOutlook(res, 200, r.error);
    if (r.error) return respostaOutlook(res, r.status, r.error);
    await repo.aprovacaoEmail.usar(l.t.token_hash);
    if (r.proximo) {
      await notificarAprovacao(req, 'pedido', l.t.alvo_id);
      return respostaOutlook(res, 200, `${l.r.codigo} aprovado por voce; segue para ${r.proximo.nome}.`,
        outlook.cartaoDecidido(process.env.OUTLOOK_ORIGINATOR, `✓ ${l.r.codigo} aprovado por ${l.u.nome}. Passa da sua alçada: segue para aprovação de ${r.proximo.nome}.`, l.r));
    }
    const feito = acao === 'aprovar' ? (l.t.tipo === 'pedido' ? 'aprovado' : 'aprovada') : (l.t.tipo === 'pedido' ? 'reprovado' : 'reprovada');
    const quando = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
    const semItens = r.recusados ? ` sem ${r.recusados} item(ns) recusado(s)` : '';
    return respostaOutlook(res, 200, `${l.r.codigo} ${feito}${semItens}.`,
      outlook.cartaoDecidido(process.env.OUTLOOK_ORIGINATOR, `${acao === 'aprovar' ? '✓' : '✗'} ${l.r.codigo} ${feito}${semItens} por ${l.u.nome} em ${quando}.${com ? ` ${acao === 'reprovar' ? 'Motivo' : r.recusados ? 'Motivo da recusa' : 'Comentário'}: ${com}` : ''}`,
        l.r, acao === 'aprovar' ? 'good' : 'attention'));
  }));

  // o mesmo link com nome (o link copiado): /sup/aprovacao/<o que é e o número>/<token>; o nome não é conferido
  router.get(['/sup/email/:token', '/sup/aprovacao/:nome/:token'], rota(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const l = await lerLinkAprovacao(req.params.token);
    if (l.erro) return res.type('html').send(paginaLink('Aprovação', `${l.r ? quadroResumo(l.r) : ''}<div class="msg">${esc(l.erro)}</div>`));
    const reprovar = req.query.acao === 'reprovar';
    const motivoPronto = reprovar ? F.MOTIVOS_REPROVACAO[req.query.motivo] || '' : '';
    // Aprovar (ou reprovar com um motivo pronto) no e-mail = decisão na hora: a página registra sozinha ao abrir num
    // navegador de verdade (o POST sai pelo JavaScript; quem só lê a página, como verificadores de link, não decide).
    // Acesso que parece automático (robô, navegador sem tela) não decide sozinho: vê os botões. Reprovar sem motivo
    // pronto abre a página para escrever.
    const autoAcao = (req.query.acao === 'aprovar' || motivoPronto) && !F.pareceAutomatico(req.get('user-agent')) ? req.query.acao : '';
    // solicitação com 2+ itens: dá para recusar itens e aprovar o restante
    const recusaveis = l.t.tipo === 'solicitacao' && l.r.linhas.length > 1 ? l.r.linhas.map((x) => ({ ordem: x[0], texto: x[1]?.texto || '', qtd: x[2] })) : [];
    const auto = Boolean(autoAcao);
    return res.type('html').send(paginaLink(l.r.titulo, `${auto ? `<div id="res"><div class="msg">${autoAcao === 'aprovar' ? 'Registrando a sua aprovação…' : 'Registrando a reprovação…'}</div></div>` : ''}${quadroResumo(l.r)}
<div id="acoes"${auto ? ' style="display:none"' : ''}>${recusaveis.length ? `<div id="recusa" style="margin-top:16px;padding:12px 14px;border:1px solid #dfe5e0;border-radius:12px;background:#fff">
<div style="font-weight:700;margin-bottom:6px">Recusar algum item? Marque e clique em Aprovar: o restante segue para a cotação.</div>
${recusaveis.map((x) => `<label style="display:flex;gap:8px;align-items:flex-start;padding:6px 0;cursor:pointer"><input type="checkbox" class="rec" value="${x.ordem}" style="margin-top:3px;width:18px;height:18px"><span>${x.ordem}. ${esc(x.texto)} <span style="color:#5f6b63">· ${esc(x.qtd)}</span></span></label>`).join('')}
</div>` : ''}<textarea id="com" placeholder="${recusaveis.length ? 'Comentário (obrigatório para reprovar ou recusar itens)' : 'Comentário (obrigatório para reprovar)'}"${reprovar ? ' autofocus' : ''}>${esc(motivoPronto)}</textarea>
<button class="bt ap" data-acao="aprovar">Aprovar</button><button class="bt rp" data-acao="reprovar">Reprovar</button>
<div class="pe">Decidindo como <b>${esc(l.u.nome)}</b>. A decisão fica registrada no histórico da solicitação.</div></div>${auto ? '' : '<div id="res"></div>'}
<script>
var AUTO = ${JSON.stringify(autoAcao)}, MOTIVO = ${JSON.stringify(motivoPronto).replace(/</g, '\u003c')};
function botoes(on) { document.querySelectorAll('[data-acao]').forEach(function (x) { x.disabled = !on; }); }
function marcados() { return Array.prototype.map.call(document.querySelectorAll('.rec:checked'), function (x) { return Number(x.value); }); }
document.querySelectorAll('.rec').forEach(function (x) { x.onchange = function () {
  var n = marcados().length, b = document.querySelector('[data-acao="aprovar"]');
  b.textContent = n ? 'Aprovar sem ' + n + (n === 1 ? ' item' : ' itens') : 'Aprovar';
}; });
if (location.search.indexOf('acao=itens') >= 0 && document.getElementById('recusa')) document.getElementById('recusa').scrollIntoView();
function decidir(acao, com) {
  var res = document.getElementById('res');
  botoes(false);
  fetch(location.pathname, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acao: acao, comentario: com, recusar: acao === 'aprovar' ? marcados() : [] }) })
    .then(function (r) { return r.json(); })
    .then(function (j) {
      if (j.ok) { document.getElementById('acoes').remove(); res.innerHTML = '<div class="msg ok">✓ ' + j.mensagem + '</div>'; }
      else { res.innerHTML = '<div class="msg erro">' + (j.error || 'Não foi possível registrar.') + '</div>'; document.getElementById('acoes').style.display = ''; botoes(true); }
    })
    .catch(function () { res.innerHTML = '<div class="msg erro">Sem conexão. Tente de novo.</div>'; document.getElementById('acoes').style.display = ''; botoes(true); });
}
document.querySelectorAll('[data-acao]').forEach(function (b) { b.onclick = function () {
  var acao = b.getAttribute('data-acao'), com = document.getElementById('com').value.trim();
  if (acao === 'reprovar' && !com) { document.getElementById('res').innerHTML = '<div class="msg erro">Escreva o motivo da reprovação.</div>'; document.getElementById('com').focus(); return; }
  if (acao === 'aprovar' && marcados().length && !com) { document.getElementById('res').innerHTML = '<div class="msg erro">Escreva o motivo da recusa dos itens marcados.</div>'; document.getElementById('com').focus(); return; }
  decidir(acao, com);
}; });
// decisão na hora: só com a página visível (aberta pela pessoa), depois de um instante
function decidirAoAbrir() { if (document.visibilityState === 'visible') setTimeout(function () { decidir(AUTO, AUTO === 'reprovar' ? MOTIVO : ''); }, 400); else document.addEventListener('visibilitychange', decidirAoAbrir, { once: true }); }
if (AUTO) decidirAoAbrir();
</script>`));
  }));

  router.post(['/sup/email/:token', '/sup/aprovacao/:nome/:token'], rota(async (req, res) => {
    const l = await lerLinkAprovacao(req.params.token);
    if (l.erro) return res.status(409).json({ error: l.erro });
    const { acao, comentario, recusar } = req.body || {};
    const com = txt(comentario, 1000);
    const disp = F.descreverDispositivo(req.get('user-agent'));
    const canal = l.t.canal === 'link' ? 'link' : 'e-mail';
    const r = l.t.tipo === 'solicitacao' ? await decidirSolicitacao(l.t.alvo_id, l.u, acao, com, canal, disp, recusar)
      : await decidirPedido(l.r.p, l.u, acao, com, canal, disp);
    if (r.error) return res.status(r.status).json({ error: r.error });
    await repo.aprovacaoEmail.usar(l.t.token_hash);
    if (r.proximo) {
      await notificarAprovacao(req, 'pedido', l.t.alvo_id);
      return res.json({ ok: true, mensagem: `${esc(l.r.codigo)} aprovado por você. Passa da sua alçada: segue para aprovação de ${esc(r.proximo.nome)}.` });
    }
    return res.json({ ok: true, mensagem: `${esc(l.r.codigo)} ${acao === 'aprovar' ? (l.t.tipo === 'pedido' ? 'aprovado' : 'aprovada') : (l.t.tipo === 'pedido' ? 'reprovado' : 'reprovada')}${r.recusados ? `, sem ${r.recusados} item(ns) recusado(s)` : ''}. Obrigado, ${esc(l.u.nome)}.` });
  }));

  // --- pedidos
  router.post('/sup/pedidos/:id/acao', logado(async (req, res) => {
    const p = await repo.pedidos.obter(req.params.id);
    if (!p) return res.status(404).json({ error: 'Pedido não encontrado.' });
    const { acao, comentario } = req.body || {};
    const cod = F.numeroFmt('PC', p.numero);
    if ((acao === 'aprovar' || acao === 'reprovar') && p.status === 'em_aprovacao') {
      const r = await decidirPedido(p, req.sup, acao, comentario, 'portal', F.descreverDispositivo(req.get('user-agent')));
      if (r.error) return res.status(r.status).json({ error: r.error });
      if (r.proximo) await notificarAprovacao(req, 'pedido', p.id);
      return res.json({ ok: true, proximo: r.proximo || null });
    }
    // pedido aprovado (da solicitação ou direto) só o administrador cancela
    const admin = F.tem(req.sup, 'admin');
    if (acao === 'cancelar' && ['aprovado', 'faturado'].includes(p.status) && !admin) {
      return res.status(403).json({ error: 'Pedido aprovado só pode ser cancelado pelo administrador.' });
    }
    // pedido direto lançado por engano: cancela (a nota fica livre para outro pedido); não há solicitação a mexer
    if (acao === 'cancelar' && Number(p.direto) && ['aprovado', 'faturado'].includes(p.status) && admin) {
      if (!txt(comentario)) return res.status(400).json({ error: 'Informe o motivo do cancelamento.' });
      await repo.pedidos.atualizar(p.id, { status: 'cancelado', motivo: txt(comentario, 1000) });
      logger.info?.(`[sscrop] suprimentos: pedido direto ${cod} cancelado por ${req.sup.email}`);
      return res.json({ ok: true });
    }
    // em aprovação: o comprador desfaz (volta ao mapa); aprovado (sem NF): só o administrador
    if (acao === 'cancelar' && ((p.status === 'em_aprovacao' && F.tem(req.sup, 'comprador')) || (p.status === 'aprovado' && admin))) {
      if (p.status === 'aprovado' && !txt(comentario)) return res.status(400).json({ error: 'Informe o motivo do cancelamento.' });
      await repo.pedidos.atualizar(p.id, { status: 'cancelado', motivo: txt(comentario, 1000) });
      const outros = (await repo.pedidos.daSolicitacao(p.solicitacao_id)).filter((x) => x.id !== p.id && !['reprovado', 'cancelado'].includes(x.status));
      if (!outros.length && p.cotacao_id) { await repo.cotacoes.atualizar(p.cotacao_id, { status: 'mapa', fechado_em: null }); await repo.solicitacoes.atualizar(p.solicitacao_id, { status: 'em_cotacao' }); }
      await repo.historico.add(p.solicitacao_id, 'mapa', `Pedido ${cod} cancelado${p.status === 'aprovado' ? ' depois de aprovado' : ''}`, req.sup, comentario);
      return res.json({ ok: true });
    }
    return res.status(403).json({ error: 'Ação não permitida para este pedido.' });
  }));

  /** Pedido para imprimir/PDF: só depois de aprovado, com o bloco de assinaturas (nome de quem aprovou no sistema). */
  router.get('/sup/pedidos/:id/imprimir', logado(async (req, res) => {
    const p = await repo.pedidos.obter(req.params.id);
    if (!p) return res.status(404).send('Pedido não encontrado.');
    if (!['aprovado', 'faturado'].includes(p.status)) {
      return res.status(403).type('html').send(pagina('Pedido não aprovado', `<h1>Pedido ${F.numeroFmt('PC', p.numero)} ainda não aprovado</h1>
<div class="sub">A versão para impressão só sai depois da aprovação do pedido no sistema.</div>`));
    }
    const [itens, s0, resp] = await Promise.all([repo.pedidos.itens(p.id), p.solicitacao_id ? repo.solicitacoes.obter(p.solicitacao_id) : null,
      p.responsavel_id ? repo.responsaveis.obter(p.responsavel_id) : null]);
    // pedido direto: sem solicitação (a fazenda e o responsável pela compra ficam no próprio pedido)
    const s = s0 || { fazenda_id: p.fazenda_id };
    const fat = await repo.faturamento(s.fazenda_id);
    const maqPed = s.imobilizado_id ? (await repo.maquina(s.imobilizado_id)) || { codigo: s.imobilizado_codigo, descricao: s.imobilizado_descricao } : null;
    const [ap, comp] = await Promise.all([repo.usuarios.porId(p.aprovado_por), p.criado_por ? repo.usuarios.porId(p.criado_por) : null]);
    const quando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '');
    const linhas = itens.map((it) => `<tr><td>${it.ordem}</td><td>${esc(it.codigo || it.item_id || '')}</td><td>${esc(it.descricao)}${it.marca ? `<br><small>${esc(it.marca)}</small>` : ''}${obsItem(it.observacao)}</td>
      <td>${esc(it.unidade || '')}</td><td class="n">${fmtBr(it.quantidade, 2)}</td><td class="n">${p.moeda} ${fmtBr(it.preco_unitario, 2)}${Number(it.preco_cheio) > Number(it.preco_unitario) ? `<div style="font-size:10px;color:#5f6b63">cheio <s>${fmtBr(it.preco_cheio, 2)}</s> · desc. ${fmtBr((1 - it.preco_unitario / it.preco_cheio) * 100, 1)}%</div>` : ''}</td><td class="n">${p.moeda} ${fmtBr(Number(it.quantidade) * Number(it.preco_unitario))}</td></tr>`).join('');
    const bloco = (titulo, nome, detalhe) => `<div class="assin"><div class="assin-t">${titulo}</div>
<div class="assin-n">${esc(nome || '')}</div><div class="assin-d">${detalhe}</div><div class="assin-l"></div><div class="assin-r">Assinatura</div></div>`;
    res.type('html').send(pagina(`Pedido ${F.numeroFmt('PC', p.numero)}`, `${cabecalhoFaturamento(fat)}<h1>Pedido de compra ${F.numeroFmt('PC', p.numero)}</h1>
<div class="sub">${fat ? '' : 'Grupo Sete · '}fornecedor <b>${esc(p.fornecedor)}</b>${p.documento ? ` (${esc(p.documento)})` : ''} · emitido em ${dataBr(p.criado_em)} · ${s0 ? `referência ${F.numeroFmt('SC', s.numero)}` : `pedido direto${resp ? ` · responsável pela compra: <b>${esc(resp.nome)}</b>` : ''}`}</div>
${!s0 && p.observacao ? `<div class="sub">${esc(p.observacao)}</div>` : ''}
${quadroMaquina(maqPed, s0)}${s0 ? obsGeral(s0.observacao, s0.tipo === 'servico') : ''}
<table><thead><tr><th>Item</th><th>Código</th><th>Descrição</th><th>Un.</th><th class="n">Quantidade</th><th class="n">Preço unitário</th><th class="n">Total</th></tr></thead><tbody>${linhas}
${Number(p.valor_frete) ? `<tr><td colspan="6">Frete (${esc(p.frete || '')})</td><td class="n">${p.moeda} ${fmtBr(p.valor_frete)}</td></tr>` : ''}
${Number(p.valor_desconto) ? `<tr><td colspan="6">Desconto</td><td class="n">− ${p.moeda} ${fmtBr(p.valor_desconto)}</td></tr>` : ''}
<tr><th colspan="6">Total</th><th class="n">${p.moeda} ${fmtBr(p.valor_total)}</th></tr></tbody></table>
<div class="grade"><div><b>Prazo de entrega</b>${p.prazo_entrega_dias != null ? `${p.prazo_entrega_dias} dias` : '–'}</div><div><b>Condição de pagamento</b>${esc(p.condicao_pagamento || '–')}</div><div><b>Frete</b>${esc(p.frete || '–')}</div></div>
<div class="obs"><div class="obs-t">Observação</div>É obrigatório informar o número do pedido <b class="obs-n">${F.numeroFmt('PC', p.numero)}</b> na nota fiscal.</div>
<div class="assins">
${bloco('Comprador', comp ? comp.nome : '', `Pedido gerado em ${quando(p.criado_em)}`)}
${bloco('Aprovação', ap ? ap.nome : '', `<span class="ok">✓ Aprovado no sistema em ${quando(p.aprovado_em)}</span>`)}
</div>`));
  }));

  /** Pedidos aprovados com a situação da NF (lista à parte do fluxo). */
  router.get('/sup/pedidos-aprovados', logado(async (req, res) => {
    const [doFluxo, diretos] = await Promise.all([repo.pedidos.aprovados(), repo.pedidos.diretos()]);
    const lista = [...doFluxo.map((p) => ({ ...p, codigo: F.numeroFmt('PC', p.numero), solicitacao: F.numeroFmt('SC', p.sol_numero) })),
      ...diretos.map((p) => ({ ...p, codigo: F.numeroFmt('PC', p.numero), solicitacao: null, direto: true }))]
      .sort((a, b) => String(b.aprovado_em || '').localeCompare(String(a.aprovado_em || '')));
    res.json({ pedidos: lista });
  }, 'pedidos_aprovados.ver'));

  // --- pedido direto: compra feita fora do fluxo (sem solicitação/cotação); só a nota chega para o lançamento
  /** Responsáveis pela compra: o campo é cadastrável (quem não está na lista é cadastrado ali mesmo). */
  router.get('/sup/responsaveis-compra', logado(async (req, res) => res.json({ responsaveis: await repo.responsaveis.listar() }), ['pedidos_aprovados.editar', 'pedido_direto.incluir']));
  router.post('/sup/responsaveis-compra', logado(async (req, res) => {
    const nome = txt(req.body?.nome, 160);
    if (!nome) return res.status(400).json({ error: 'Informe o nome do responsável pela compra.' });
    const igual = (await repo.responsaveis.listar()).find((x) => F.normTxt(x.nome) === F.normTxt(nome));
    if (igual) {
      if (!Number(igual.ativo)) await repo.responsaveis.atualizar(igual.id, { ativo: 1 });
      return res.json({ ok: true, id: igual.id, nome: igual.nome });
    }
    const id = await repo.responsaveis.criar(nome);
    return res.json({ ok: true, id, nome });
  }, ['pedidos_aprovados.editar', 'pedido_direto.incluir']));
  /** Corrige o nome ou desativa (some da lista; os pedidos antigos continuam com o nome). */
  router.post('/sup/responsaveis-compra/:id', logado(async (req, res) => {
    const r0 = await repo.responsaveis.obter(req.params.id);
    if (!r0) return res.status(404).json({ error: 'Responsável não encontrado.' });
    const mud = {};
    if (req.body?.nome !== undefined) { const nome = txt(req.body.nome, 160); if (!nome) return res.status(400).json({ error: 'Informe o nome.' }); mud.nome = nome; }
    if (req.body?.ativo !== undefined) mud.ativo = req.body.ativo ? 1 : 0;
    if (Object.keys(mud).length) await repo.responsaveis.atualizar(r0.id, mud);
    return res.json({ ok: true });
  }, ['pedidos_aprovados.editar', 'pedido_direto.incluir']));
  /** Notas do receptor da SSCrop para escolher no pedido direto, com o pedido que já estiver com cada uma. */
  let ultimaAtualizacaoNotas = 0;
  router.get('/sup/notas-busca', logado(async (req, res) => {
    const t = txt(req.query.q, 80);
    if (!t || t.length < 3) return res.json({ notas: [] });
    let notas = await repo.buscarNotas(t);
    // Nada achado: a nota pode ter chegado no receptor depois da sincronização do dia. Puxa as recentes da SSCrop
    // (no máximo a cada 2 min) e procura de novo.
    if (!notas.length && atualizarNotas && Date.now() - ultimaAtualizacaoNotas > 120000) {
      ultimaAtualizacaoNotas = Date.now();
      try { await atualizarNotas(); notas = await repo.buscarNotas(t); } catch (e) { logger.error(`[suprimentos] notas recentes: ${e.message}`); }
    }
    const comPedido = await Promise.all(notas.map((n) => repo.pedidos.daNota(n.chave)));
    return res.json({ notas: notas.map((n, k) => ({ ...n, pedido: comPedido[k] ? F.numeroFmt('PC', comPedido[k].numero) : null })) });
  }, ['pedidos_aprovados.editar', 'pedido_direto.incluir']));
  /** A nota com os itens (para conferir antes de lançar o pedido direto). */
  router.get('/sup/notas/:chave', logado(async (req, res) => {
    const n = await repo.nota(String(req.params.chave));
    if (!n) return res.status(404).json({ error: 'Nota não encontrada.' });
    // produto da SSCrop de cada linha, pelo de-para já feito com este fornecedor (para conferir e trocar se preciso)
    const ids = F.produtosPeloDepara(n.itens || [], await repo.depara.doFornecedor(F.chaveFornecedor({ documento: n.fornecedor_doc, nome: n.fornecedor })));
    const prods = await repo.produtos(ids);
    return res.json({ ...n, itens: (n.itens || []).map((i, k) => ({ ...i, produto: prods.get(ids[k]) || null })) });
  }, ['pedidos_aprovados.editar', 'pedido_direto.incluir']));
  /**
   * Cria o pedido direto: da nota escolhida (fornecedor, valor e itens vêm dela; fica faturado) ou digitado antes da
   * nota chegar (fica aprovado e a nota é ligada depois em "Buscar nota fiscal"). Não passa por aprovação: a compra já
   * foi feita; quem lançou fica registrado.
   */
  /** Destino do pedido direto (como na solicitação): estoque com o ponto, ou aplicação direta com a máquina. → { dados } ou { erro }. */
  async function destinoDireto(b) {
    if (b.tipo === 'estoque') {
      const pto = Number(b.ponto_estoque_id) || null;
      if (!pto) return { erro: 'Escolha o ponto de estoque para onde vai a compra.' };
      return { dados: { tipo: 'estoque', ponto_estoque_id: pto, imobilizado_id: null, imobilizado_codigo: null, imobilizado_descricao: null } };
    }
    if (b.tipo === 'aplicacao') {
      const m = b.imobilizado_id ? await repo.maquina(Number(b.imobilizado_id)) : null;
      if (!m) return { erro: 'Escolha a máquina (imobilizado) onde a compra será aplicada.' };
      return { dados: { tipo: 'aplicacao', ponto_estoque_id: null, imobilizado_id: m.id, imobilizado_codigo: m.codigo, imobilizado_descricao: m.descricao } };
    }
    return { erro: 'Informe o destino: estoque ou aplicação direta (máquina).' };
  }
  router.post('/sup/pedidos-diretos', logado(async (req, res) => {
    const b = req.body || {};
    const dest = await destinoDireto(b);
    if (dest.erro) return res.status(400).json({ error: dest.erro });
    const resp = b.responsavel_id ? await repo.responsaveis.obter(String(b.responsavel_id)) : null;
    if (!resp || !Number(resp.ativo)) return res.status(400).json({ error: 'Escolha (ou cadastre) o responsável pela compra.' });
    const fazendaId = b.fazenda_id ? Number(b.fazenda_id) || null : null;
    const agoraIso = new Date().toISOString();
    const base = { direto: 1, responsavel_id: resp.id, fazenda_id: fazendaId, observacao: txt(b.observacao, 1000), moeda: 'R$', ...dest.dados,
      criado_por: req.sup.id, aprovado_por: req.sup.id, aprovado_em: agoraIso };
    let pedido; let itens;
    if (b.nota_chave) {
      const n = await repo.nota(String(b.nota_chave));
      if (!n) return res.status(404).json({ error: 'Nota não encontrada no receptor de notas.' });
      const ja = await repo.pedidos.daNota(n.chave);
      if (ja) return res.status(409).json({ error: `Esta nota já está no pedido ${F.numeroFmt('PC', ja.numero)}.` });
      const valor = Number(n.valor_total) || 0;
      itens = (n.itens || []).map((i) => ({ codigo: txt(i.codigo, 40), descricao: txt(i.descricao) || 'Item da nota', unidade: txt(i.unidade, 20),
        quantidade: Number(i.quantidade) || 1, preco_unitario: Number(i.valor_unitario) || (Number(i.valor_total) || 0) / (Number(i.quantidade) || 1) }));
      if (!itens.length) itens = [{ descricao: `Nota ${n.numero || ''} de ${n.fornecedor || ''}`.trim(), quantidade: 1, preco_unitario: valor }];
      // produto da SSCrop de cada linha da nota (obrigatório): a categoria do item vem dele
      const escolhidos = Array.isArray(b.produtos) ? b.produtos : [];
      const prods = await repo.produtos(escolhidos);
      const faltam = itens.filter((_, k) => !prods.get(Number(escolhidos[k]))).length;
      if (faltam) return res.status(400).json({ error: `Escolha o produto da SSCrop em cada item da nota (${faltam} sem produto).` });
      itens = itens.map((i, k) => ({ ...i, item_id: Number(escolhidos[k]) }));
      // lembra o de-para deste fornecedor (código/descrição dele → nosso produto) para a próxima nota
      if (n.itens?.length) {
        await repo.depara.gravar(F.chaveFornecedor({ documento: n.fornecedor_doc, nome: n.fornecedor }), itens.map((i) => ({ codigo_fornecedor: i.codigo || null,
          descricao_fornecedor: i.descricao, item_id: i.item_id, descricao_item: prods.get(i.item_id).nome })));
      }
      pedido = { ...base, fornecedor: n.fornecedor, documento: n.fornecedor_doc, valor_total: F.arred(valor), valor_brl: F.arred(valor), status: 'faturado',
        nota_chave: n.chave, nota_em: agoraIso };
    } else {
      const fornecedor = txt(b.fornecedor);
      if (!fornecedor) return res.status(400).json({ error: 'Escolha a nota fiscal ou informe o fornecedor.' });
      const brutos = Array.isArray(b.itens) ? b.itens : [];
      const prods = await repo.produtos(brutos.map((i) => i && i.item_id));
      itens = brutos.map((i) => { const pr = prods.get(Number(i.item_id)); return { item_id: pr ? pr.id : null, descricao: pr ? pr.nome : txt(i.descricao), unidade: txt(i.unidade, 20) || (pr && pr.unidade) || null, quantidade: numBr(i.quantidade), preco_unitario: numBr(i.preco_unitario) }; })
        .filter((i) => (i.item_id || i.descricao) && i.quantidade > 0 && i.preco_unitario >= 0);
      if (!itens.length) return res.status(400).json({ error: 'Informe pelo menos um item (produto, quantidade e valor).' });
      const semProduto = itens.filter((i) => !i.item_id).length;
      if (semProduto) return res.status(400).json({ error: `Escolha o produto da SSCrop em cada item (${semProduto} sem produto).` });
      const valor = itens.reduce((t, i) => t + i.quantidade * i.preco_unitario, 0);
      pedido = { ...base, fornecedor, documento: txt(b.documento, 20), valor_total: F.arred(valor), valor_brl: F.arred(valor), status: 'aprovado' };
    }
    const id = await repo.pedidos.criar(pedido, itens);
    const p = await repo.pedidos.obter(id);
    logger.info?.(`[sscrop] suprimentos: pedido direto ${F.numeroFmt('PC', p.numero)} lançado por ${req.sup.email}`);
    return res.json({ ok: true, id, codigo: F.numeroFmt('PC', p.numero) });
  }, 'pedido_direto.incluir'));

  /** Pedido direto aberto pela lista de Pedidos aprovados: cabeçalho, destino, nota e itens. */
  /** Pedidos diretos com o recebimento na fazenda (itens, saldos, quem deu ciência): para a consulta e para a janela do pedido. */
  async function diretosComRecebimento(todos) {
    const peds = await repo.pedidos.diretos({ todos });
    const ids = peds.map((p) => p.id);
    const [cad, itens, recs, envItens] = await Promise.all([repo.cadastros(), repo.pedidos.itensDe(ids), repo.recebimentos.lista(ids), repo.envios.itens(ids)]);
    const recItens = await repo.recebimentos.itens(recs.map((x) => x.id));
    const nomeEm = (lista, id) => (lista || []).find((x) => String(x.id) === String(id))?.nome || null;
    return peds.map((p) => {
      const its = itens.filter((i) => i.pedido_id === p.id);
      // no CD ou direto na fazenda (recebimento no_destino); do CD vai por romaneio
      const saldos = F.saldosPedido(its, recItens.filter((x) => x.pedido_id === p.id),
        envItens.filter((x) => x.pedido_id === p.id).map((x) => ({ ...x, entregue: x.status === 'entregue' })));
      const rs = recs.filter((x) => x.pedido_id === p.id).map((x) => ({ ...x, codigo: F.numeroFmt('RC', x.numero), itens: recItens.filter((i) => i.recebimento_id === x.id) }));
      const cancelado = !['aprovado', 'faturado'].includes(p.status);
      return { ...p, codigo: F.numeroFmt('PC', p.numero), direto: true, fazenda: nomeEm(cad.fazendas, p.fazenda_id), ponto_estoque: nomeEm(cad.pontos_estoque, p.ponto_estoque_id),
        destino: destinoDe(p, cad).texto, itens: its, saldos, recebimentos: rs, situacao: cancelado ? 'cancelado' : F.situacaoLogistica(saldos) };
    });
  }
  const VER_DIRETOS = ['pedido_direto.incluir', 'pedido_direto.editar', 'pedido_direto.excluir', 'pedidos_aprovados.ver', 'recebimento.ver'];
  router.get('/sup/pedidos-diretos', logado(async (req, res) => {
    const lista = await diretosComRecebimento(true);
    res.json({ pedidos: lista.map(({ itens, ...p }) => ({ ...p, n_itens: itens.length })) });
  }, VER_DIRETOS));
  router.get('/sup/pedidos/:id/detalhe', logado(async (req, res) => {
    const p = (await diretosComRecebimento(true)).find((x) => x.id === req.params.id);
    if (!p) return res.status(404).json({ error: 'Pedido direto não encontrado.' });
    const { itens: its, ...pedido } = p;
    const prods = await repo.produtos(its.map((i) => i.item_id));
    const itens = its.map((i) => ({ ...i, produto: prods.get(Number(i.item_id)) || null }));
    const ativo = pedido.situacao !== 'cancelado';
    return res.json({ pedido, itens, divergencias: F.DIVERGENCIAS,
      pode_editar: ativo && (F.pode(req.sup, 'pedido_direto', 'editar') || F.pode(req.sup, 'pedido_direto', 'incluir')),
      // recebimento: no CD (Incluir) ou na fazenda, pelo almoxarifado (Editar)
      pode_receber: ativo && pedido.saldos.some((x) => x.a_receber > 0.00001) && (F.pode(req.sup, 'recebimento', 'incluir') || F.pode(req.sup, 'recebimento', 'editar')),
      usuarios: (await repo.usuarios.listar()).filter((u) => Number(u.ativo) && F.pode(u, 'recebimento', 'editar')).map((u) => ({ id: u.id, nome: u.nome })) });
  }, VER_DIRETOS));
  /** Acerta o destino (e a fazenda) do pedido direto: os lançados antes do destino, ou o que foi escolhido errado. */
  router.post('/sup/pedidos/:id/destino', logado(async (req, res) => {
    const p = await repo.pedidos.obter(req.params.id);
    if (!p || !Number(p.direto)) return res.status(404).json({ error: 'Pedido direto não encontrado.' });
    const b = req.body || {};
    const dest = await destinoDireto(b);
    if (dest.erro) return res.status(400).json({ error: dest.erro });
    await repo.pedidos.atualizar(p.id, { ...dest.dados, fazenda_id: b.fazenda_id ? Number(b.fazenda_id) || null : null });
    return res.json({ ok: true });
  }, ['pedido_direto.editar', 'pedido_direto.incluir']));
  /** Liga os itens do pedido direto aos produtos da SSCrop (os lançados antes de o produto ser obrigatório). itens: [{ ordem, item_id }]. */
  router.post('/sup/pedidos/:id/produtos', logado(async (req, res) => {
    const p = await repo.pedidos.obter(req.params.id);
    if (!p || !Number(p.direto)) return res.status(404).json({ error: 'Pedido direto não encontrado.' });
    const lista = (Array.isArray(req.body?.itens) ? req.body.itens : []).map((x) => ({ ordem: Number(x.ordem), item_id: Number(x.item_id) })).filter((x) => x.ordem > 0 && x.item_id);
    const itens = await repo.pedidos.itens(p.id);
    const prods = await repo.produtos(lista.map((x) => x.item_id));
    if (!lista.length || lista.some((x) => !prods.get(x.item_id) || !itens.some((i) => Number(i.ordem) === x.ordem))) return res.status(400).json({ error: 'Escolha um produto da SSCrop para o item.' });
    for (const x of lista) await repo.pedidos.ligarProduto(p.id, x.ordem, x.item_id); // eslint-disable-line no-await-in-loop
    await repo.depara.gravar(F.chaveFornecedor({ documento: p.documento, nome: p.fornecedor }), lista.map((x) => {
      const i = itens.find((y) => Number(y.ordem) === x.ordem);
      return { codigo_fornecedor: i.codigo || null, descricao_fornecedor: i.descricao, item_id: x.item_id, descricao_item: prods.get(x.item_id).nome };
    }));
    return res.json({ ok: true });
  }, ['pedido_direto.editar', 'pedido_direto.incluir']));
  router.get('/sup/pedidos/:id/notas', logado(async (req, res) => {
    const p = await repo.pedidos.obter(req.params.id);
    if (!p) return res.status(404).json({ error: 'Pedido não encontrado.' });
    const itens = await repo.pedidos.itens(p.id);
    const desde = new Date(new Date(p.criado_em).getTime() - 15 * 86400000).toISOString().slice(0, 10);
    const raiz = String(p.documento || '').replace(/\D/g, '').slice(0, 8);
    const notas = F.sugerirNotas(p, itens, await repo.notasCandidatas({ raiz, nome: p.fornecedor, desde }));
    return res.json({ notas: notas.slice(0, 15) });
  }, 'pedidos_aprovados.editar'));
  router.post('/sup/pedidos/:id/nota', logado(async (req, res) => {
    const p = await repo.pedidos.obter(req.params.id);
    if (!p) return res.status(404).json({ error: 'Pedido não encontrado.' });
    if (!['aprovado', 'faturado'].includes(p.status)) return res.status(409).json({ error: 'Só pedido aprovado recebe a nota fiscal.' });
    const chave = req.body && req.body.nota_chave ? String(req.body.nota_chave) : null;
    const cod = F.numeroFmt('PC', p.numero);
    if (chave) {
      const n = await repo.nota(chave);
      if (!n) return res.status(404).json({ error: 'Nota não encontrada no receptor de notas.' });
      const ja = await repo.pedidos.daNota(chave);
      if (ja && ja.id !== p.id) return res.status(409).json({ error: `Esta nota já está no pedido ${F.numeroFmt('PC', ja.numero)}.` });
      await repo.pedidos.atualizar(p.id, { nota_chave: chave, nota_em: new Date().toISOString(), status: 'faturado' });
      if (p.solicitacao_id) await repo.historico.add(p.solicitacao_id, 'concluida', `NF ${n.numero || ''} de ${n.fornecedor} anexada ao pedido ${cod}`, req.sup);
    } else {
      await repo.pedidos.atualizar(p.id, { nota_chave: null, nota_em: null, status: 'aprovado' });
      if (p.solicitacao_id) await repo.historico.add(p.solicitacao_id, 'concluida', `NF retirada do pedido ${cod}`, req.sup);
    }
    // a NF não mexe no fluxo (a solicitação já terminou na aprovação do pedido)
    return res.json({ ok: true });
  }, 'pedidos_aprovados.editar'));

  // --- fase 2: recebimento no CD da cidade e envio ao destino
  /** Destino da mercadoria: ponto de estoque da fazenda (estoque) ou a máquina/fazenda (aplicação direta). Tudo chega
   *  antes no CD da cidade (também o pedido direto) e vai ao destino por romaneio; o almoxarifado confirma a chegada.
   *  noDestino fica sempre falso (o recebimento antigo marcado no_destino continua valendo como entregue). */
  function destinoDe(sol, cad) {
    if (sol.direto) {
      const faz = (cad.fazendas || []).find((x) => String(x.id) === String(sol.fazenda_id));
      const pto = (cad.pontos_estoque || []).find((x) => String(x.id) === String(sol.ponto_estoque_id));
      const dest = sol.tipo === 'estoque' ? ['Estoque', pto && pto.nome]
        : sol.tipo === 'aplicacao' ? ['Aplicação direta', sol.imobilizado_codigo && `${sol.imobilizado_codigo} · ${sol.imobilizado_descricao || ''}`] : [];
      return { texto: ['Pedido direto', ...dest.filter(Boolean), faz && faz.nome].filter(Boolean).join(' · '), noDestino: false };
    }
    const ponto = (cad.pontos_estoque || []).find((x) => String(x.id) === String(sol.ponto_estoque_id));
    const fazenda = (cad.fazendas || []).find((x) => String(x.id) === String(sol.fazenda_id));
    if (sol.tipo === 'estoque') {
      const uso = sol.imobilizado_codigo ? `uso: ${sol.imobilizado_codigo} · ${sol.imobilizado_descricao || ''}` : null;
      return { texto: ['Estoque', ponto ? ponto.nome : '(ponto não informado)', fazenda && fazenda.nome, uso].filter(Boolean).join(' · '), noDestino: false };
    }
    const maq = sol.imobilizado_codigo ? `${sol.imobilizado_codigo} · ${sol.imobilizado_descricao || ''}` : null;
    return { texto: ['Aplicação direta', maq, fazenda && fazenda.nome].filter(Boolean).join(' · '), noDestino: false };
  }
  /** Pedidos aprovados com itens, saldos (recebido, no CD, enviado, entregue), recebimentos e destino. */
  async function montarLogistica(filtroSolicitacao = null, filtroPedido = null) {
    // serviço não tem recebimento nem romaneio: fica fora da logística
    let peds = [...(filtroPedido ? [] : await repo.pedidos.aprovados()), ...(filtroSolicitacao ? [] : await repo.pedidos.diretos())].filter((p) => p.tipo !== 'servico');
    if (filtroSolicitacao) peds = peds.filter((p) => p.solicitacao_id === filtroSolicitacao);
    if (filtroPedido) peds = peds.filter((p) => p.id === filtroPedido);
    const ids = peds.map((p) => p.id);
    const [cad, itens, recs, envItens] = await Promise.all([repo.cadastros(), repo.pedidos.itensDe(ids), repo.recebimentos.lista(ids), repo.envios.itens(ids)]);
    const recItens = await repo.recebimentos.itens(recs.map((x) => x.id));
    const pedidos = peds.map((p) => {
      const dest = destinoDe(p, cad);
      const its = itens.filter((i) => i.pedido_id === p.id);
      const saldos = F.saldosPedido(its, recItens.filter((x) => x.pedido_id === p.id),
        envItens.filter((x) => x.pedido_id === p.id).map((x) => ({ ...x, entregue: x.status === 'entregue' })), { noDestino: dest.noDestino });
      const rs = recs.filter((x) => x.pedido_id === p.id).map((x) => ({ ...x, codigo: F.numeroFmt('RC', x.numero), itens: recItens.filter((i) => i.recebimento_id === x.id) }));
      return { ...p, codigo: F.numeroFmt('PC', p.numero), solicitacao: p.sol_numero ? F.numeroFmt('SC', p.sol_numero) : null, direto: Boolean(p.direto), destino: dest.texto, no_destino: dest.noDestino,
        saldos, situacao: F.situacaoLogistica(saldos), recebimentos: rs };
    });
    return { pedidos, cad };
  }

  router.get('/sup/logistica', logado(async (req, res) => {
    const { pedidos } = await montarLogistica();
    const envs = await repo.envios.lista();
    const envItens = await repo.envios.itens();
    res.json({
      pedidos,
      envios: envs.map(({ destinatario_email: _, ...e }) => ({ ...e, codigo: F.numeroFmt('RM', e.numero), itens: envItens.filter((i) => i.envio_id === e.id) })),
      // destinatário do romaneio / quem confirma na fazenda: usuários ativos do almoxarifado (recebem o alerta e confirmam)
      usuarios: (await repo.usuarios.listar()).filter((u) => Number(u.ativo) && F.pode(u, 'recebimento', 'editar')).map((u) => ({ id: u.id, nome: u.nome }))
        .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR')),
      divergencias: F.DIVERGENCIAS,
    });
  }, 'recebimento.ver'));

  /** Recebimento (conferência por item; parcial vale). */
  router.post('/sup/pedidos/:id/recebimentos', logado(async (req, res) => {
    const { pedidos } = await montarLogistica();
    const p = pedidos.find((x) => x.id === req.params.id);
    if (!p) return res.status(404).json({ error: 'Pedido aprovado não encontrado.' });
    const b = req.body || {};
    // onde chegou: no CD (segue para o romaneio) ou direto na fazenda (já está no destino)
    // onde chegou (pedido da solicitação ou direto): no CD (segue por romaneio) ou direto na fazenda
    const naFazenda = Boolean(p.no_destino) || b.local === 'fazenda';
    // no CD: quem recebe e monta o romaneio (Recebimento no CD e envio · Incluir);
    // na fazenda (destino final): só o almoxarifado (Recebimento na fazenda · Incluir)
    if (naFazenda ? !F.pode(req.sup, 'recebimento', 'editar') : !F.pode(req.sup, 'recebimento', 'incluir')) {
      return res.status(403).json({ error: naFazenda ? 'Na fazenda, quem confirma o recebimento é o almoxarifado (perfil Almoxarife).'
        : p.fazenda_confirmador_id ? 'Este pedido foi entregue na fazenda: confirme como recebido na fazenda.' : 'Seu perfil de acesso não dá entrada no recebimento do CD.' });
    }
    const linhas = (Array.isArray(b.itens) ? b.itens : []).map((i) => ({ ordem: Number(i.ordem), quantidade: numBr(i.quantidade) || 0,
      divergencia: i.divergencia in F.DIVERGENCIAS ? i.divergencia : 'ok', observacao: txt(i.observacao, 500) }))
      .filter((i) => p.saldos.some((x) => x.ordem === i.ordem) && (i.quantidade > 0 || i.divergencia !== 'ok'));
    if (!linhas.length) return res.status(400).json({ error: 'Informe a quantidade recebida de pelo menos um item.' });
    for (const l of linhas) {
      const sd = p.saldos.find((x) => x.ordem === l.ordem);
      if (l.quantidade < 0) return res.status(400).json({ error: 'Quantidade inválida.' });
      if (l.quantidade > sd.a_receber + 0.0001 && l.divergencia !== 'sobra') {
        return res.status(400).json({ error: `${sd.descricao}: recebido (${fmtBr(l.quantidade, 2)}) maior que o saldo a receber (${fmtBr(sd.a_receber, 2)}). Se veio a mais, marque "Sobra".` });
      }
      if (l.divergencia !== 'ok' && !l.observacao) return res.status(400).json({ error: `${sd.descricao}: descreva a divergência (${F.DIVERGENCIAS[l.divergencia]}).` });
    }
    const id = await repo.recebimentos.criar({ pedido_id: p.id, solicitacao_id: p.solicitacao_id, recebido_por: req.sup.id, nota_numero: txt(b.nota_numero, 40),
      observacao: txt(b.observacao, 2000), no_destino: naFazenda ? 1 : 0 }, linhas);
    // confirmado na fazenda: sai da espera (o que faltar continua a receber, no CD ou de novo na fazenda)
    if (naFazenda && p.fazenda_confirmador_id) await repo.pedidos.atualizar(p.id, { fazenda_confirmador_id: null });
    if (b.arquivo && b.arquivo.base64) {
      const buf = Buffer.from(String(b.arquivo.base64), 'base64');
      if (buf.length <= MAX_ARQUIVO) {
        await repo.anexos.criar({ entidade: 'recebimento', entidade_id: id, nome: txt(b.arquivo.nome) || 'foto', tipo: txt(b.arquivo.tipo, 120), tamanho: buf.length,
          conteudo: buf.toString('base64'), enviado_por: req.sup.id });
      }
    }
    const div = linhas.filter((l) => l.divergencia !== 'ok');
    if (p.solicitacao_id) await repo.historico.add(p.solicitacao_id, 'recebimento', `${naFazenda ? 'Recebido direto na fazenda' : 'Recebido no CD'}: pedido ${p.codigo} (${p.fornecedor}), ${linhas.filter((l) => l.quantidade > 0).length} item(ns)`
      + `${div.length ? ` · ${div.length} divergência(s): ${div.map((l) => F.DIVERGENCIAS[l.divergencia]).join(', ')}` : ''}`, req.sup, b.observacao);
    return res.json({ ok: true, id });
  }));

  /**
   * Fornecedor entregou direto na fazenda (não no CD): o almoxarife informa e escolhe quem confirma lá (começa em quem
   * pediu). Essa pessoa recebe o alerta (e-mail e sino) e faz a conferência por item; não passa por romaneio.
   */
  router.post('/sup/pedidos/:id/entrega-fazenda', logado(async (req, res) => {
    const { pedidos } = await montarLogistica();
    const p = pedidos.find((x) => x.id === req.params.id);
    if (!p) return res.status(404).json({ error: 'Pedido não encontrado.' });
    if (!p.saldos.some((x) => x.a_receber > 0.00001)) return res.status(409).json({ error: 'Este pedido não tem mais nada a receber.' });
    const b = req.body || {};
    const u = b.confirmador_id ? await repo.usuarios.porId(String(b.confirmador_id)) : null;
    if (!u || !Number(u.ativo)) return res.status(400).json({ error: 'Escolha quem vai confirmar o recebimento na fazenda (usuário ativo do portal).' });
    if (!F.pode(u, 'recebimento', 'editar')) return res.status(400).json({ error: `${u.nome} não confirma recebimento na fazenda: precisa de "Recebimento na fazenda · Incluir" no perfil.` });
    const obs = txt(b.observacao, 1000);
    await repo.pedidos.atualizar(p.id, { fazenda_confirmador_id: u.id, fazenda_informado_por: req.sup.id, fazenda_informado_em: new Date().toISOString(), fazenda_obs: obs });
    const alerta = await alertarFazenda(req, p, u, obs);
    await repo.historico.add(p.solicitacao_id, 'recebimento', `Pedido ${p.codigo} (${p.fornecedor}) entregue direto na fazenda: aguardando a confirmação de ${u.nome}`
      + `${alerta.ok ? ` · alerta por e-mail para ${u.nome}` : ' · o e-mail de alerta não saiu'}`, req.sup, obs);
    return res.json({ ok: true, confirmador: u.nome, alerta });
  }, 'recebimento.incluir'));
  router.post('/sup/pedidos/:id/entrega-fazenda/desfazer', logado(async (req, res) => {
    const p = await repo.pedidos.obter(req.params.id);
    if (!p || !p.fazenda_confirmador_id) return res.status(409).json({ error: 'Este pedido não está aguardando confirmação na fazenda.' });
    await repo.pedidos.atualizar(p.id, { fazenda_confirmador_id: null });
    await repo.historico.add(p.solicitacao_id, 'recebimento', `Pedido ${F.numeroFmt('PC', p.numero)}: entrega na fazenda desfeita, volta a aguardar o recebimento`, req.sup, txt((req.body || {}).motivo, 1000));
    return res.json({ ok: true });
  }, 'recebimento.incluir'));

  /** Alerta a quem confirma na fazenda. Falha no e-mail não trava: o aviso fica no sino. */
  async function alertarFazenda(req, p, u, obs) {
    if (!/^\S+@\S+\.\S+$/.test(String(u.email || ''))) return { ok: false, para: u.nome, erro: 'sem e-mail' };
    try {
      const link = p.solicitacao_id ? `${origemPortal(req)}/?tela=suprimentos&sol=${p.solicitacao_id}` : `${origemPortal(req)}/?tela=suprimentos&aba=logistica`;
      const itens = p.saldos.filter((x) => x.a_receber > 0.00001).map((x) => `<tr><td style="padding:6px 8px;border-top:1px solid #e3e8e3">${esc(x.descricao)}</td><td style="padding:6px 8px;border-top:1px solid #e3e8e3;text-align:right;white-space:nowrap">${fmtBr(x.a_receber, 2)} ${esc(x.unidade || '')}</td></tr>`).join('');
      const env = await enviar({ para: u.email, assunto: `Confirmar recebimento na fazenda · pedido ${p.codigo} (${p.fornecedor})`,
        html: `<div style="font-family:Arial,Helvetica,sans-serif;color:#1d2b1d;max-width:560px;margin:0 auto;padding:24px">
<div style="font-size:13px;color:#6b776b">Portal Grupo Sete · Suprimentos</div>
<h2 style="margin:6px 0 14px">Confirmar recebimento na fazenda</h2>
<p>Olá, ${esc(u.nome)}. O fornecedor <b>${esc(p.fornecedor)}</b> entregou o pedido ${p.codigo}${p.solicitacao ? ` (solicitação ${esc(p.solicitacao)})` : ''} direto na fazenda, sem passar pelo CD.</p>
<p style="margin:0 0 4px"><b>Destino:</b> ${esc(p.destino)}</p>
${obs ? `<p style="margin:0 0 4px"><b>Observação:</b> ${esc(obs)}</p>` : ''}
<table style="width:100%;border-collapse:collapse;margin:14px 0;font-size:14px"><thead><tr><th style="text-align:left;padding:6px 8px;color:#6b776b">Item</th><th style="text-align:right;padding:6px 8px;color:#6b776b">A receber</th></tr></thead><tbody>${itens}</tbody></table>
<p>Confira o que chegou e confirme no portal (quantidade de cada item; se faltou ou veio avariado, marque a divergência).</p>
<p style="margin:22px 0"><a href="${esc(link)}" style="background:#3c8f25;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold;display:inline-block">Confirmar no portal</a></p>
</div>`,
        texto: `O pedido ${p.codigo} (${p.fornecedor}) foi entregue direto na fazenda. Confira e confirme o recebimento no portal: ${link}` }, logger);
      if (!env.ok) logger.error(`[entrega na fazenda] alerta não saiu para ${u.email}: ${env.erro || ''}`);
      return { ok: Boolean(env.ok), para: u.nome, erro: env.ok ? undefined : env.erro };
    } catch (x) {
      logger.error(`[entrega na fazenda] alerta: ${x.message}`);
      return { ok: false, para: u.nome, erro: x.message };
    }
  }

  /** Alerta ao destinatário (usuário do portal): o romaneio saiu do CD para ele. Falha no e-mail não trava o envio. */
  async function alertarDestinatario(req, e, u, linhas, p0) {
    if (!/^\S+@\S+\.\S+$/.test(String(u.email || ''))) return { ok: false, erro: 'sem e-mail' };
    try {
      const codigo = F.numeroFmt('RM', e.numero);
      const link = e.solicitacao_id ? `${origemPortal(req)}/?tela=suprimentos&sol=${e.solicitacao_id}` : `${origemPortal(req)}/?tela=suprimentos&aba=logistica`;
      const romaneio = `${origemPortal(req)}${req.baseUrl}/sup/envios/${e.id}/romaneio`;
      const itens = linhas.map((l) => `<tr><td style="padding:6px 8px;border-top:1px solid #e3e8e3">${esc(l.descricao)}</td><td style="padding:6px 8px;border-top:1px solid #e3e8e3;text-align:right;white-space:nowrap">${fmtBr(l.quantidade, 2)} ${esc(l.unidade || '')}</td></tr>`).join('');
      const env = await enviar({ para: u.email, assunto: `Romaneio ${codigo} a caminho · ${p0.destino}`,
        html: `<div style="font-family:Arial,Helvetica,sans-serif;color:#1d2b1d;max-width:560px;margin:0 auto;padding:24px">
<div style="font-size:13px;color:#6b776b">Portal Grupo Sete · Suprimentos</div>
<h2 style="margin:6px 0 14px">Romaneio ${codigo} a caminho</h2>
<p>Olá, ${esc(u.nome)}. Você é o destinatário deste envio do CD${p0.solicitacao ? ` (solicitação ${esc(p0.solicitacao)})` : ''}.</p>
<p style="margin:0 0 4px"><b>Destino:</b> ${esc(p0.destino)}</p>
${e.motorista ? `<p style="margin:0 0 4px"><b>Motorista:</b> ${esc(e.motorista)}${e.veiculo ? ` · ${esc(e.veiculo)}` : ''}</p>` : ''}
${e.observacao ? `<p style="margin:0 0 4px"><b>Observação:</b> ${esc(e.observacao)}</p>` : ''}
<table style="width:100%;border-collapse:collapse;margin:14px 0;font-size:14px"><thead><tr><th style="text-align:left;padding:6px 8px;color:#6b776b">Item</th><th style="text-align:right;padding:6px 8px;color:#6b776b">Quantidade</th></tr></thead><tbody>${itens}</tbody></table>
<p>Quando chegar, confira os itens e confirme a chegada no portal.</p>
<p style="margin:22px 0"><a href="${esc(link)}" style="background:#3c8f25;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold;display:inline-block">Abrir no portal</a>
&nbsp; <a href="${esc(romaneio)}" style="color:#2853a8">ver o romaneio</a></p>
</div>`,
        texto: `Romaneio ${codigo} a caminho de ${p0.destino}. Itens: ${linhas.map((l) => `${l.descricao} (${fmtBr(l.quantidade, 2)} ${l.unidade || ''})`).join('; ')}.\nQuando chegar, confirme no portal: ${link}` }, logger);
      if (!env.ok) logger.error(`[romaneio] alerta não saiu para ${u.email}: ${env.erro || ''}`);
      return { ok: Boolean(env.ok), para: u.nome, erro: env.ok ? undefined : env.erro };
    } catch (x) {
      logger.error(`[romaneio] alerta: ${x.message}`);
      return { ok: false, para: u.nome, erro: x.message };
    }
  }

  /** Romaneio: envio do CD ao destino (itens recebidos de uma solicitação). */
  router.post('/sup/envios', logado(async (req, res) => {
    const b = req.body || {};
    if (!b.solicitacao_id && !b.pedido_id) return res.status(400).json({ error: 'Informe a solicitação (ou o pedido direto) do romaneio.' });
    const { pedidos } = b.solicitacao_id ? await montarLogistica(String(b.solicitacao_id)) : await montarLogistica(null, String(b.pedido_id));
    if (!pedidos.length) return res.status(404).json({ error: b.solicitacao_id ? 'Solicitação sem pedidos aprovados.' : 'Pedido direto não encontrado.' });
    const linhas = [];
    for (const i of Array.isArray(b.itens) ? b.itens : []) {
      const q = numBr(i.quantidade) || 0;
      if (q <= 0) continue;
      const p = pedidos.find((x) => x.id === i.pedido_id);
      const sd = p && p.saldos.find((x) => x.ordem === Number(i.ordem));
      if (!sd) return res.status(400).json({ error: 'Item não encontrado.' });
      if (q > sd.no_almox + 0.0001) return res.status(400).json({ error: `${sd.descricao}: enviar ${fmtBr(q, 2)} é mais que o saldo no CD (${fmtBr(sd.no_almox, 2)}).` });
      linhas.push({ pedido_id: p.id, ordem: sd.ordem, descricao: sd.descricao, unidade: sd.unidade, quantidade: q });
    }
    if (!linhas.length) return res.status(400).json({ error: 'Escolha os itens e as quantidades do romaneio.' });
    // destinatário: um usuário do portal (recebe o alerta e pode confirmar a chegada) ou só o nome de quem recebe
    let dest = null;
    if (b.destinatario_id) {
      dest = await repo.usuarios.porId(String(b.destinatario_id));
      if (!dest || !Number(dest.ativo)) return res.status(400).json({ error: 'Destinatário não encontrado entre os usuários ativos do portal.' });
      if (!F.pode(dest, 'recebimento', 'editar')) return res.status(400).json({ error: `${dest.nome} não confirma recebimento na fazenda: precisa de "Recebimento na fazenda · Incluir" no perfil.` });
    }
    const destNome = dest ? dest.nome : txt(b.destinatario, 160);
    if (!destNome) return res.status(400).json({ error: 'Informe o destinatário: quem vai receber no destino.' });
    const p0 = pedidos[0];
    const id = await repo.envios.criar({ solicitacao_id: p0.solicitacao_id || null, destino: p0.destino, ponto_estoque_id: p0.tipo === 'estoque' ? p0.ponto_estoque_id : null,
      imobilizado_id: p0.imobilizado_id || null, motorista: txt(b.motorista, 120), veiculo: txt(b.veiculo, 120), destinatario_id: dest ? dest.id : null, destinatario: destNome,
      observacao: txt(b.observacao, 2000), enviado_por: req.sup.id }, linhas);
    const e = await repo.envios.obter(id);
    const codigo = F.numeroFmt('RM', e.numero);
    const alerta = dest ? await alertarDestinatario(req, e, dest, linhas, p0) : null;
    await repo.historico.add(p0.solicitacao_id, 'envio', `Romaneio ${codigo} (pedido ${p0.codigo}${pedidos.length > 1 ? '…' : ''}) enviado para ${p0.destino}: ${linhas.length} item(ns) · destinatário ${destNome}`
      + `${b.motorista ? ` · motorista ${txt(b.motorista, 120)}` : ''}${alerta ? (alerta.ok ? ` · alerta por e-mail para ${dest.nome}` : ` · alerta por e-mail para ${dest.nome} não saiu`) : ''}`, req.sup, b.observacao);
    return res.json({ ok: true, id, codigo, destinatario: destNome, alerta });
  }, 'recebimento.incluir'));

  /** Chegada no destino: quem pediu, o almoxarife ou o administrador confirma. */
  router.post('/sup/envios/:id/chegada', logado(async (req, res) => {
    const e = await repo.envios.obter(req.params.id);
    if (!e) return res.status(404).json({ error: 'Romaneio não encontrado.' });
    if (e.status !== 'em_transito') return res.status(409).json({ error: 'Este romaneio não está em trânsito.' });
    // no destino final só o almoxarifado (Recebimento na fazenda · Incluir); quem recebe no CD (Incluir) não confirma aqui
    if (!F.pode(req.sup, 'recebimento', 'editar')) {
      return res.status(403).json({ error: 'Quem confirma a chegada é o almoxarifado (perfil Almoxarife).' });
    }
    const b = req.body || {};
    const obs = txt(b.observacao, 1000);
    // conferência por item: sem itens, tudo chegou conforme
    const its = await repo.envios.itensDo(e.id);
    const conf = its.map((i) => {
      const l = (Array.isArray(b.itens) ? b.itens : []).find((x) => Number(x.linha) === Number(i.linha));
      const q = l && l.quantidade != null && l.quantidade !== '' ? numBr(l.quantidade) : Number(i.quantidade);
      return { i, quantidade_recebida: q, divergencia: l && l.divergencia in F.DIVERGENCIAS ? l.divergencia : 'ok', obs_chegada: l ? txt(l.observacao, 500) : '' };
    });
    for (const c of conf) {
      const env = Number(c.i.quantidade);
      if (!Number.isFinite(c.quantidade_recebida) || c.quantidade_recebida < 0) return res.status(400).json({ error: `${c.i.descricao}: quantidade inválida.` });
      if (c.quantidade_recebida > env + 0.0001 && c.divergencia !== 'sobra') return res.status(400).json({ error: `${c.i.descricao}: chegou mais (${fmtBr(c.quantidade_recebida, 2)}) do que foi enviado (${fmtBr(env, 2)}). Se veio a mais, marque "Sobra".` });
      if (c.quantidade_recebida < env - 0.0001 && c.divergencia === 'ok') return res.status(400).json({ error: `${c.i.descricao}: chegou menos (${fmtBr(c.quantidade_recebida, 2)}) do que foi enviado (${fmtBr(env, 2)}). Marque a divergência (falta, avaria…) e descreva.` });
      if (c.divergencia !== 'ok' && !c.obs_chegada) return res.status(400).json({ error: `${c.i.descricao}: descreva a divergência (${F.DIVERGENCIAS[c.divergencia]}).` });
    }
    for (const c of conf) {
      // eslint-disable-next-line no-await-in-loop
      await repo.envios.conferirItem(e.id, c.i.linha, { quantidade_recebida: c.quantidade_recebida, divergencia: c.divergencia, obs_chegada: c.obs_chegada });
    }
    await repo.envios.atualizar(e.id, { status: 'entregue', entregue_por: req.sup.id, entregue_em: new Date().toISOString(), obs_chegada: obs });
    const div = conf.filter((c) => c.divergencia !== 'ok');
    await repo.historico.add(e.solicitacao_id, 'entregue', `Chegada confirmada: romaneio ${F.numeroFmt('RM', e.numero)} em ${e.destino}`
      + `${div.length ? ` · ${div.length} divergência(s): ${div.map((c) => `${F.DIVERGENCIAS[c.divergencia]} em ${c.i.descricao} (${fmtBr(c.quantidade_recebida, 2)} de ${fmtBr(c.i.quantidade, 2)})`).join('; ')}` : ' · tudo conforme'}`, req.sup, obs);
    return res.json({ ok: true });
  }));
  router.post('/sup/envios/:id/cancelar', logado(async (req, res) => {
    const e = await repo.envios.obter(req.params.id);
    if (!e || e.status !== 'em_transito') return res.status(409).json({ error: 'Só romaneio em trânsito pode ser cancelado.' });
    const motivo = txt((req.body || {}).motivo, 1000);
    if (!motivo) return res.status(400).json({ error: 'Informe o motivo.' });
    await repo.envios.atualizar(e.id, { status: 'cancelado', obs_chegada: motivo });
    await repo.historico.add(e.solicitacao_id, 'envio', `Romaneio ${F.numeroFmt('RM', e.numero)} cancelado: itens voltam ao CD`, req.sup, motivo);
    return res.json({ ok: true });
  }, 'recebimento.excluir'));

  /** Romaneio para imprimir: itens, destino, motorista/veículo e assinaturas (expedição, motorista, recebimento). */
  router.get('/sup/envios/:id/romaneio', logado(async (req, res) => {
    const e = await repo.envios.obter(req.params.id);
    if (!e) return res.status(404).send('Romaneio não encontrado.');
    const its = await repo.envios.itensDo(e.id);
    // pedido direto: sem solicitação (os dados vêm do pedido)
    const sol = e.solicitacao_id ? await repo.solicitacoes.obter(e.solicitacao_id) : null;
    const peds = sol ? await repo.pedidos.daSolicitacao(e.solicitacao_id) : (await Promise.all([...new Set(its.map((i) => i.pedido_id))].map((pid) => repo.pedidos.obter(pid)))).filter(Boolean);
    const imobId = sol ? sol.imobilizado_id : e.imobilizado_id;
    const maq = imobId ? await repo.maquina(imobId) : null;
    const quando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '');
    const codPed = (pid) => { const p = peds.find((x) => x.id === pid); return p ? F.numeroFmt('PC', p.numero) : ''; };
    const linhas = its.map((i) => `<tr><td>${i.linha}</td><td>${esc(i.descricao)}${obsItem(i.item_obs)}</td><td>${codPed(i.pedido_id)}</td><td>${esc(i.unidade || '')}</td><td class="n">${fmtBr(i.quantidade, 2)}</td>${i.quantidade_recebida == null ? '<td class="campo"></td>'
      : `<td>${fmtBr(i.quantidade_recebida, 2)}${i.divergencia && i.divergencia !== 'ok' ? ` · <b>${esc(F.DIVERGENCIAS[i.divergencia] || i.divergencia)}</b>: ${esc(i.obs_chegada || '')}` : ' · conforme'}</td>`}</tr>`).join('');
    const bloco = (titulo, nome, detalhe) => `<div class="assin"><div class="assin-t">${titulo}</div><div class="assin-n">${esc(nome || '')}</div><div class="assin-d">${detalhe}</div><div class="assin-l"></div><div class="assin-r">Assinatura</div></div>`;
    res.type('html').send(pagina(`Romaneio ${F.numeroFmt('RM', e.numero)}`, `<h1>Romaneio de envio ${F.numeroFmt('RM', e.numero)}</h1>
<div class="sub">Grupo Sete · do <b>CD (cidade)</b> para <b>${esc(e.destino || '')}</b> · saída ${quando(e.enviado_em)}</div>
<div class="sub" style="margin-top:-10px"><b>Pedido(s):</b> ${[...new Set(its.map((i) => i.pedido_id))].map((pid) => { const p = peds.find((x) => x.id === pid); return p ? `${F.numeroFmt('PC', p.numero)} (${esc(p.fornecedor)})` : ''; }).filter(Boolean).join(', ')} · ${sol ? `solicitação ${F.numeroFmt('SC', sol.numero)}` : 'pedido direto'}</div>
${maq ? `<div class="sub" style="margin-top:-10px"><b>Aplicação:</b> ${esc(textoMaquina(maq))}</div>` : ''}${sol ? obsGeral(sol.observacao, sol.tipo === 'servico') : ''}
<div class="grade" style="grid-template-columns:repeat(4,1fr)"><div><b>Destinatário</b>${esc(e.destinatario || '________________')}</div><div><b>Motorista</b>${esc(e.motorista || '________________')}</div><div><b>Veículo / placa</b>${esc(e.veiculo || '________________')}</div><div><b>Situação</b>${e.status === 'entregue' ? `entregue em ${quando(e.entregue_em)}` : e.status === 'cancelado' ? 'CANCELADO' : 'em trânsito'}</div></div>
<table><thead><tr><th>#</th><th>Item</th><th>Pedido</th><th>Un.</th><th class="n">Quantidade</th><th>Conferido no destino</th></tr></thead><tbody>${linhas}</tbody></table>
${e.observacao ? `<div class="sub" style="margin-top:12px">Observação: ${esc(e.observacao)}</div>` : ''}
${e.status === 'entregue' && e.obs_chegada ? `<div class="sub">Observação na chegada: ${esc(e.obs_chegada)}</div>` : ''}
<div class="assins" style="grid-template-columns:1fr 1fr 1fr">
${bloco('Expedição (CD)', e.expedidor, `Saída em ${quando(e.enviado_em)}`)}
${bloco('Motorista', e.motorista, 'Retirada')}
${bloco('Recebimento no destino', e.recebedor || e.destinatario || '', e.entregue_em ? `<span class="ok">✓ Chegada confirmada em ${quando(e.entregue_em)}</span>` : 'Data: ____/____/______')}
</div>`));
  }));

  // --- anexos
  router.get('/sup/anexos/:id', logado(async (req, res) => {
    const a = await repo.anexos.obter(req.params.id);
    if (!a) return res.status(404).send('Anexo não encontrado.');
    res.setHeader('Content-Type', a.tipo || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${nomeArquivo(a.nome)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(Buffer.from(a.conteudo, 'base64'));
  }));
  router.post('/sup/anexos', logado(async (req, res) => {
    const b = req.body || {};
    if (!['solicitacao', 'fornecedor', 'cotacao', 'pedido', 'recebimento'].includes(b.entidade) || !txt(b.entidade_id, 40) || !b.arquivo || !b.arquivo.base64) return res.status(400).json({ error: 'Arquivo inválido.' });
    const buf = Buffer.from(String(b.arquivo.base64), 'base64');
    if (buf.length > MAX_ARQUIVO) return res.status(413).json({ error: 'Arquivo acima de 10 MB.' });
    await repo.anexos.criar({ entidade: b.entidade, entidade_id: b.entidade_id, nome: txt(b.arquivo.nome) || 'arquivo', tipo: txt(b.arquivo.tipo, 120),
      tamanho: buf.length, conteudo: buf.toString('base64'), enviado_por: req.sup.id });
    return res.json({ ok: true });
  }));

  logger.info?.('[sscrop] fluxo de compras (Suprimentos) em /sup');
}

/**
 * Usuário logado pelo cookie do fluxo (o mesmo login vale para o portal publicado: api/index.js).
 * Devolve { id, nome, email, papeis, alcada, ativo } ou null.
 */
function criarLeitorSessao({ query, dialeto }) {
  const repo = criarRepoSuprimentos({ query, dialeto });
  return async (req) => {
    const t = lerCookie(req, COOKIE);
    return t ? repo.sessoes.usuario(hashToken(t)) : null;
  };
}

module.exports = { rotasSuprimentos, lerRespostaCotacao, hashSenha, confereSenha, criarLeitorSessao };
