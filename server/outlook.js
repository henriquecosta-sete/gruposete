'use strict';
/**
 * Aprovação dentro do Outlook (mensagens acionáveis, "Actionable Messages"): o e-mail leva um cartão (Adaptive Card)
 * com Aprovar/Reprovar; ao clicar, o Outlook faz um POST no portal com um token (JWT) assinado pela Microsoft.
 *
 * Requisitos (fora do código):
 *  - Registrar o portal no portal de provedores (https://aka.ms/ActionableMessagesPortal): Token Type AAD-OBO, o ID
 *    do aplicativo do Microsoft Entra, e-mail remetente, domínio https://gruposete.vercel.app e escopo (teste: os
 *    e-mails listados; organização: aprovação do administrador). No aplicativo do Entra, em "Expor uma API": o App
 *    ID URI gerado, um escopo e o cliente 48af08dc-f6d2-435f-b2a7-069abd99c086 autorizado.
 *  - Ambiente: OUTLOOK_ORIGINATOR (Provider Id), OUTLOOK_TENANT_ID, OUTLOOK_APP_ID e OUTLOOK_APP_ID_URI.
 *  - O endereço tem de ser público com HTTPS (site publicado): a Microsoft não chama localhost.
 * Sem OUTLOOK_ORIGINATOR o e-mail sai sem o cartão (só os links para a página de confirmação).
 */

const crypto = require('node:crypto');

const CONFIG_OPENID = 'https://substrate.office.com/sts/common/.well-known/openid-configuration';
const EMISSOR = 'https://substrate.office.com/sts/';
// modelo atual (desde 06/2026): token do Microsoft Entra emitido para o nosso aplicativo (Token Type AAD-OBO)
const CHAVES_ENTRA = 'https://login.microsoftonline.com/common/discovery/v2.0/keys';
const APP_ACOES_MICROSOFT = '48af08dc-f6d2-435f-b2a7-069abd99c086'; // o serviço de ações do Outlook (quem pede o token)

/** Chaves públicas da Microsoft (JWKS), em cache por 12 h. url: JWKS direto; sem url, pela configuração OpenID antiga. */
function buscadorDeChaves(fetchFn = fetch, url = null) {
  let cache = null; let em = 0;
  return async () => {
    if (cache && Date.now() - em < 12 * 3600 * 1000) return cache;
    const jwksUri = url || (await (await fetchFn(CONFIG_OPENID)).json()).jwks_uri;
    const jwks = await (await fetchFn(jwksUri)).json();
    cache = jwks.keys || []; em = Date.now();
    return cache;
  };
}

const b64url = (t) => Buffer.from(String(t).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const semBarra = (t) => String(t || '').replace(/\/+$/, '').toLowerCase();

/** Configuração do aplicativo do Entra (variáveis de ambiente, lidas a cada clique). */
const entraDoAmbiente = () => ({
  tenant: process.env.OUTLOOK_TENANT_ID || '',
  publicos: [process.env.OUTLOOK_APP_ID, process.env.OUTLOOK_APP_ID_URI].filter(Boolean),
});

/**
 * Confere o token do Outlook e devolve { email } de quem clicou (ou lança Error com o motivo e os dados do token,
 * sem o token, para o log). Dois formatos:
 *  - Entra (AAD-OBO, o atual): emissor login.microsoftonline.com/<tenant>/v2.0 ou sts.windows.net/<tenant>/, tenant
 *    e público (ID ou App ID URI do nosso aplicativo) conferidos, pedido pelo serviço de ações da Microsoft;
 *  - antigo: emissor substrate.office.com/sts/, público = endereço do portal.
 * Em ambos: assinatura RS256 pelas chaves públicas da Microsoft e validade.
 */
function criarValidadorOutlook({ buscarChaves = buscadorDeChaves(), buscarChavesEntra = buscadorDeChaves(fetch, CHAVES_ENTRA),
  emissor = EMISSOR, entra = entraDoAmbiente } = {}) {
  return async (autorizacao, publico) => {
    const m = /^Bearer\s+(\S+)$/i.exec(String(autorizacao || ''));
    if (!m) throw new Error('sem token do Outlook');
    const [h, c, a] = m[1].split('.');
    if (!h || !c || !a) throw new Error('token malformado');
    let cab; let corpo;
    try { cab = JSON.parse(b64url(h).toString('utf8')); corpo = JSON.parse(b64url(c).toString('utf8')); } catch { throw new Error('token malformado'); }
    const resumo = `iss=${corpo.iss} aud=${corpo.aud} tid=${corpo.tid || '-'} app=${corpo.azp || corpo.appid || '-'} ver=${corpo.ver || '-'}`;
    const falha = (motivo) => new Error(`${motivo} (${resumo})`);
    if (cab.alg !== 'RS256') throw falha('algoritmo não aceito');
    const cfg = entra();
    const ehEntra = /^https:\/\/(login\.microsoftonline\.com\/[0-9a-f-]+\/v2\.0|sts\.windows\.net\/[0-9a-f-]+\/)$/i.test(String(corpo.iss || ''));
    if (!ehEntra && corpo.iss !== emissor) throw falha('emissor inválido');
    const chaves = await (ehEntra ? buscarChavesEntra : buscarChaves)();
    const jwk = chaves.find((k) => k.kid === cab.kid) || (chaves.length === 1 ? chaves[0] : null);
    if (!jwk) throw falha('chave do token desconhecida');
    const chave = crypto.createPublicKey({ key: { kty: jwk.kty, n: jwk.n, e: jwk.e }, format: 'jwk' });
    if (!crypto.verify('RSA-SHA256', Buffer.from(`${h}.${c}`), chave, b64url(a))) throw falha('assinatura inválida');
    const agora = Math.floor(Date.now() / 1000);
    if (!corpo.exp || corpo.exp < agora - 60) throw falha('token vencido');
    if (corpo.nbf && corpo.nbf > agora + 60) throw falha('token ainda não vale');
    if (ehEntra) {
      if (!cfg.tenant || !cfg.publicos.length) throw falha('aplicativo do Entra não configurado (OUTLOOK_TENANT_ID, OUTLOOK_APP_ID)');
      if (String(corpo.tid || '').toLowerCase() !== cfg.tenant.toLowerCase() || !String(corpo.iss).toLowerCase().includes(cfg.tenant.toLowerCase())) throw falha('token de outra organização');
      if (!cfg.publicos.some((p) => semBarra(p) === semBarra(corpo.aud))) throw falha('token para outro aplicativo');
      const app = corpo.azp || corpo.appid;
      if (app && app !== APP_ACOES_MICROSOFT) throw falha('token pedido por outro aplicativo');
      const email = corpo.preferred_username || corpo.upn || corpo.email || corpo.unique_name;
      if (!email) throw falha('token sem usuário');
      return { email: String(email).toLowerCase() };
    }
    if (!publico || semBarra(corpo.aud) !== semBarra(publico)) throw falha('token para outro endereço');
    if (!corpo.sub) throw falha('token sem usuário');
    return { email: String(corpo.sub).toLowerCase() };
  };
}

// cor da prioridade no cartão (as cores do Outlook: attention = vermelho, warning = laranja, accent = azul)
const COR_PRIORIDADE = { urgente: 'attention', alta: 'warning', normal: 'accent', baixa: 'default' };
const txt = (t, extra = {}) => ({ type: 'TextBlock', text: String(t == null ? '' : t), wrap: true, ...extra });
const rotulo = (t) => txt(String(t).toUpperCase(), { size: 'Small', weight: 'Bolder', isSubtle: true, spacing: 'None' });

/**
 * Cartão do e-mail no Outlook, com o mesmo quadro do e-mail ("Solicitação · itens"): título, campos em grade (2 por
 * linha; os largos ocupam a linha), observação, itens (#, item com código e observação, quantidade/total) e total.
 * Ações: Aprovar (na hora) e Reprovar, que abre o campo do motivo (obrigatório) e o botão de confirmar.
 * r: resumoAprovacao; acaoUrl: POST do portal; nome: quem recebe.
 */
function cartaoAprovacao(r, { originator, acaoUrl, token, portalUrl, nome = '', max = 25 }) {
  const campo = (d) => ({ type: 'Column', width: 'stretch', items: [
    rotulo(d.rotulo),
    txt(d.valor, { weight: 'Bolder', spacing: 'None', ...(d.pill ? { color: COR_PRIORIDADE[d.pill] || 'default' } : {}) }),
    ...(d.extra ? [txt(d.extra, { size: 'Small', isSubtle: true, spacing: 'None' })] : []),
  ] });
  // grade de campos: 2 por linha; campo largo (fornecedor, equipamento) sozinho na linha
  const linhasCampos = [];
  let par = [];
  for (const d of r.dados) {
    if (d.largo) { if (par.length) linhasCampos.push(par); linhasCampos.push([d]); par = []; continue; }
    par.push(d);
    if (par.length === 2) { linhasCampos.push(par); par = []; }
  }
  if (par.length) linhasCampos.push(par);
  const grade = linhasCampos.map((ds, i) => ({ type: 'ColumnSet', spacing: i ? 'Medium' : 'Small',
    columns: [...ds.map(campo), ...(ds.length === 1 && !ds[0].largo ? [{ type: 'Column', width: 'stretch', items: [] }] : [])] }));
  const col = (w, items, dir) => ({ type: 'Column', width: w, items, ...(dir ? { horizontalAlignment: 'Right' } : {}) });
  const cab = r.colunas || [{ t: '#' }, { t: 'Item' }, { t: 'Quantidade', dir: true }];
  const cabecalho = { type: 'ColumnSet', spacing: 'Medium', columns: [
    col('30px', [rotulo(cab[0].t)]), col('stretch', [rotulo(cab[1].t)]), col('auto', [{ ...rotulo(cab[2].t), horizontalAlignment: 'Right' }], true)] };
  const itens = r.linhas.slice(0, max).map((l) => {
    const it = l[1] || {};
    return { type: 'ColumnSet', separator: true, spacing: 'Small', columns: [
      col('30px', [txt(l[0], { isSubtle: true })]),
      col('stretch', [
        ...(it.codigo ? [txt(it.codigo, { size: 'Small', isSubtle: true, spacing: 'None' })] : []),
        txt(it.texto, { weight: 'Bolder', spacing: 'None' }),
        ...(it.obs ? [txt(it.obs, { size: 'Small', isSubtle: true, spacing: 'None' })] : []),
      ]),
      col('auto', [txt(l[l.length - 1], { horizontalAlignment: 'Right', wrap: false })], true),
    ] };
  });
  const http = (acao, titulo, comentario, estilo) => ({
    type: 'Action.Http', title: titulo, method: 'POST', url: acaoUrl, ...(estilo ? { style: estilo } : {}),
    headers: [{ name: 'Content-Type', value: 'application/json' }],
    body: JSON.stringify({ token, acao, comentario }),
  });
  return {
    type: 'AdaptiveCard', version: '1.0', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    originator, hideOriginalBody: true,
    body: [
      txt('Portal Grupo Sete · fluxo de compras', { isSubtle: true, size: 'Small' }),
      txt(r.titulo, { weight: 'Bolder', size: 'Large', spacing: 'None' }),
      ...(nome ? [txt(`Olá, ${nome}. Este item aguarda a sua aprovação.`, { spacing: 'Small' })] : []),
      { type: 'Container', style: 'emphasis', spacing: 'Medium', items: [
        txt(r.secao, { weight: 'Bolder', size: 'Medium' }),
        txt(r.sub, { isSubtle: true, spacing: 'None' }),
      ] },
      { type: 'Container', style: 'emphasis', spacing: 'Small', items: grade },
      ...(r.observacao ? [txt(`**Observação:** ${r.observacao}`, { isSubtle: true, spacing: 'Medium' })] : []),
      cabecalho,
      ...itens,
      ...(r.total ? [{ type: 'ColumnSet', separator: true, spacing: 'Small', columns: [
        col('stretch', [txt('Total', { weight: 'Bolder', horizontalAlignment: 'Right' })]),
        col('auto', [txt(r.total, { weight: 'Bolder', horizontalAlignment: 'Right', wrap: false })], true)] }] : []),
      ...(r.linhas.length > max ? [txt(`… e mais ${r.linhas.length - max} item(ns): veja no portal.`, { isSubtle: true, size: 'Small' })] : []),
    ],
    actions: [
      http('aprovar', 'Aprovar', '', 'positive'),
      { type: 'Action.ShowCard', title: 'Reprovar', style: 'destructive', card: {
        type: 'AdaptiveCard',
        body: [
          txt('Motivo da reprovação (obrigatório)', { weight: 'Bolder' }),
          { type: 'Input.Text', id: 'motivo', placeholder: 'Escreva por que está reprovando', isMultiline: true, isRequired: true, errorMessage: 'Escreva o motivo da reprovação.' },
        ],
        actions: [http('reprovar', 'Confirmar reprovação', '{{motivo.value}}', 'destructive')],
      } },
      ...(portalUrl ? [{ type: 'Action.OpenUrl', title: 'Abrir no portal', url: portalUrl }] : []),
    ],
  };
}

/** Cartão depois da decisão (o Outlook troca o cartão do e-mail por este). */
const cartaoDecidido = (originator, texto) => ({
  type: 'AdaptiveCard', version: '1.0', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', originator, hideOriginalBody: true,
  body: [{ type: 'TextBlock', text: 'Portal Grupo Sete · fluxo de compras', isSubtle: true, size: 'Small' },
    { type: 'TextBlock', text: texto, weight: 'Bolder', wrap: true }],
});

/** Bloco para o <head> do e-mail (o Outlook lê o cartão daqui). JSON escapado para não fechar o <script>. */
const scriptDoCartao = (cartao) => `<script type="application/adaptivecard+json">${JSON.stringify(cartao).replace(/</g, '\\u003c')}</script>`;

module.exports = { criarValidadorOutlook, buscadorDeChaves, cartaoAprovacao, cartaoDecidido, scriptDoCartao };
