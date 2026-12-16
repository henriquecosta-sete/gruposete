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

/** Cartão do e-mail: o resumo (campos e itens) e as ações. r: resumoAprovacao; acaoUrl: POST do portal. */
function cartaoAprovacao(r, { originator, acaoUrl, token, portalUrl, max = 25 }) {
  const fatos = r.dados.map((d) => ({ title: d.rotulo, value: [d.valor, d.extra].filter(Boolean).join(' · ') }));
  const itens = r.linhas.slice(0, max).map((l) => {
    const it = l[1] || {};
    return {
      type: 'ColumnSet', separator: true, spacing: 'Small',
      columns: [
        { type: 'Column', width: 'auto', items: [{ type: 'TextBlock', text: String(l[0]), isSubtle: true }] },
        { type: 'Column', width: 'stretch', items: [
          ...(it.codigo ? [{ type: 'TextBlock', text: String(it.codigo), isSubtle: true, size: 'Small', spacing: 'None' }] : []),
          { type: 'TextBlock', text: String(it.texto || ''), weight: 'Bolder', wrap: true, spacing: 'None' },
          ...(it.obs ? [{ type: 'TextBlock', text: String(it.obs), isSubtle: true, size: 'Small', wrap: true, spacing: 'None' }] : []),
        ] },
        { type: 'Column', width: 'auto', items: [{ type: 'TextBlock', text: String(l[l.length - 1]), horizontalAlignment: 'Right' }] },
      ],
    };
  });
  const http = (acao, titulo, comentario) => ({
    type: 'Action.Http', title: titulo, method: 'POST', url: acaoUrl,
    headers: [{ name: 'Content-Type', value: 'application/json' }],
    body: JSON.stringify({ token, acao, comentario }),
  });
  return {
    type: 'AdaptiveCard', version: '1.0', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    originator, hideOriginalBody: true,
    body: [
      { type: 'TextBlock', text: 'Portal Grupo Sete · fluxo de compras', isSubtle: true, size: 'Small' },
      { type: 'TextBlock', text: r.titulo, weight: 'Bolder', size: 'Large', wrap: true, spacing: 'None' },
      { type: 'TextBlock', text: `${r.secao} · ${r.sub}`, isSubtle: true, spacing: 'None', wrap: true },
      { type: 'FactSet', facts: fatos },
      ...(r.observacao ? [{ type: 'TextBlock', text: `Observação: ${r.observacao}`, wrap: true, isSubtle: true }] : []),
      ...itens,
      ...(r.total ? [{ type: 'TextBlock', text: `Total: ${r.total}`, weight: 'Bolder', horizontalAlignment: 'Right' }] : []),
      ...(r.linhas.length > max ? [{ type: 'TextBlock', text: `… e mais ${r.linhas.length - max} item(ns): veja no portal.`, isSubtle: true, size: 'Small' }] : []),
      { type: 'Input.Text', id: 'comentario', placeholder: 'Comentário (obrigatório para reprovar)', isMultiline: true },
    ],
    actions: [
      http('aprovar', 'Aprovar', '{{comentario.value}}'),
      http('reprovar', 'Reprovar', '{{comentario.value}}'),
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
