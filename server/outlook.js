'use strict';
/**
 * Aprovação dentro do Outlook (mensagens acionáveis, "Actionable Messages"): o e-mail leva um cartão (Adaptive Card)
 * com Aprovar/Reprovar; ao clicar, o Outlook faz um POST no portal com um token (JWT) assinado pela Microsoft.
 *
 * Requisitos (fora do código):
 *  - Registrar o portal no Actionable Email Developer Dashboard (https://outlook.office.com/connectors/oam/publish):
 *    e-mail remetente, URL de destino (https://gruposete.vercel.app) e escopo (teste: só a sua caixa; organização:
 *    aprovação do administrador do Microsoft 365). O "Provider Id" vai no .env: OUTLOOK_ORIGINATOR.
 *  - O endereço tem de ser público com HTTPS (site publicado): a Microsoft não chama localhost.
 * Sem OUTLOOK_ORIGINATOR o e-mail sai sem o cartão (só os links para a página de confirmação).
 */

const crypto = require('node:crypto');

const CONFIG_OPENID = 'https://substrate.office.com/sts/common/.well-known/openid-configuration';
const EMISSOR = 'https://substrate.office.com/sts/';

/** Chaves públicas da Microsoft (JWKS), em cache por 12 h. */
function buscadorDeChaves(fetchFn = fetch) {
  let cache = null; let em = 0;
  return async () => {
    if (cache && Date.now() - em < 12 * 3600 * 1000) return cache;
    const cfg = await (await fetchFn(CONFIG_OPENID)).json();
    const jwks = await (await fetchFn(cfg.jwks_uri)).json();
    cache = jwks.keys || []; em = Date.now();
    return cache;
  };
}

const b64url = (t) => Buffer.from(String(t).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/**
 * Confere o token do Outlook: assinatura RS256 (chave da Microsoft), emissor, público (o endereço do portal) e
 * validade. → { email } de quem clicou, ou lança Error com o motivo.
 */
function criarValidadorOutlook({ buscarChaves = buscadorDeChaves(), emissor = EMISSOR } = {}) {
  return async (autorizacao, publico) => {
    const m = /^Bearer\s+(\S+)$/i.exec(String(autorizacao || ''));
    if (!m) throw new Error('sem token do Outlook');
    const [h, c, a] = m[1].split('.');
    if (!h || !c || !a) throw new Error('token malformado');
    const cab = JSON.parse(b64url(h).toString('utf8'));
    const corpo = JSON.parse(b64url(c).toString('utf8'));
    if (cab.alg !== 'RS256') throw new Error('algoritmo não aceito');
    const chaves = await buscarChaves();
    const jwk = chaves.find((k) => k.kid === cab.kid) || (chaves.length === 1 ? chaves[0] : null);
    if (!jwk) throw new Error('chave do token desconhecida');
    const chave = crypto.createPublicKey({ key: { kty: jwk.kty, n: jwk.n, e: jwk.e }, format: 'jwk' });
    if (!crypto.verify('RSA-SHA256', Buffer.from(`${h}.${c}`), chave, b64url(a))) throw new Error('assinatura inválida');
    if (corpo.iss !== emissor) throw new Error('emissor inválido');
    const aud = String(corpo.aud || '').replace(/\/+$/, '').toLowerCase();
    if (!publico || aud !== String(publico).replace(/\/+$/, '').toLowerCase()) throw new Error('token para outro endereço');
    const agora = Math.floor(Date.now() / 1000);
    if (!corpo.exp || corpo.exp < agora - 60) throw new Error('token vencido');
    if (!corpo.sub) throw new Error('token sem usuário');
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
