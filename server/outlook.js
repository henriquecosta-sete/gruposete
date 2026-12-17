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
// O App ID URI do provedor é sempre api://auth-am-<Provider Id>/<App ID>: montado do OUTLOOK_ORIGINATOR, ele acompanha
// a troca de provedor mesmo que OUTLOOK_APP_ID_URI tenha ficado com o valor antigo (que também segue aceito)
const entraDoAmbiente = () => {
  const { OUTLOOK_TENANT_ID: tenant = '', OUTLOOK_APP_ID: app, OUTLOOK_APP_ID_URI: uri, OUTLOOK_ORIGINATOR: orig } = process.env;
  return { tenant, publicos: [app, uri, app && orig ? `api://auth-am-${orig}/${app}` : ''].filter(Boolean) };
};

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

const txt = (t, extra = {}) => ({ type: 'TextBlock', text: String(t == null ? '' : t), wrap: true, ...extra });
const rotulo = (t) => txt(String(t).toUpperCase(), { size: 'Small', weight: 'Bolder', isSubtle: true, spacing: 'None' });
// prioridade em cor (o cartão não tem etiqueta arredondada): urgente vermelho, alta laranja, normal azul
const COR_PRIORIDADE = { urgente: 'Attention', alta: 'Warning', normal: 'Accent', baixa: 'Default' };
const col = (width, items, extra = {}) => ({ type: 'Column', width, items, ...extra });

/**
 * O quadro "Solicitação · itens" do e-mail em forma de cartão, pensado para o celular: cabeçalho, campos em 2 colunas
 * (Fornecedor e Equipamento ocupam a linha), observação, itens (#, item com código e observação, quantidade/total) e
 * total. nome: quem recebe ("Olá, …"); aviso: faixa no alto (depois da decisão).
 */
function quadroCartao(r, { nome = '', aviso = null, max = 25 } = {}) {
  const campo = (d) => col('stretch', [
    rotulo(d.rotulo),
    txt(d.valor, { weight: 'Bolder', spacing: 'None', ...(d.pill ? { color: COR_PRIORIDADE[d.pill] || 'Default' } : {}) }),
    ...(d.extra ? [txt(d.extra, { size: 'Small', isSubtle: true, spacing: 'None' })] : []),
  ]);
  const linhas = [];
  let par = [];
  for (const d of r.dados) {
    if (d.largo) { if (par.length) linhas.push(par); linhas.push([d]); par = []; continue; }
    par.push(d);
    if (par.length === 2) { linhas.push(par); par = []; }
  }
  if (par.length) linhas.push(par);
  const grade = linhas.map((ds, i) => ({ type: 'ColumnSet', spacing: i ? 'Medium' : 'None',
    columns: [...ds.map(campo), ...(ds.length === 1 && !ds[0].largo ? [col('stretch', [])] : [])] }));
  const cab = r.colunas || [{ t: '#' }, { t: 'Item' }, { t: 'Quantidade' }];
  const itens = r.linhas.slice(0, max).map((l) => {
    const it = l[1] || {};
    return { type: 'ColumnSet', separator: true, spacing: 'Small', columns: [
      col('20px', [txt(l[0], { isSubtle: true })]),
      col('stretch', [
        ...(it.codigo ? [txt(it.codigo, { size: 'Small', isSubtle: true, spacing: 'None' })] : []),
        txt(it.texto, { weight: 'Bolder', spacing: 'None' }),
        ...(it.obs ? [txt(it.obs, { size: 'Small', isSubtle: true, spacing: 'None' })] : []),
      ]),
      col('auto', [txt(l[l.length - 1], { horizontalAlignment: 'Right', wrap: false })]),
    ] };
  });
  return [
    ...(aviso ? [{ type: 'Container', style: aviso.estilo, bleed: true, items: [txt(aviso.texto, { weight: 'Bolder' })] }] : []),
    // no celular o número não quebra no meio: o que é vai na linha de cima, o número grande embaixo
    txt(`Portal Grupo Sete · ${r.tipo === 'pedido' ? 'aprovação do pedido' : 'aprovação da solicitação'}`, { isSubtle: true, size: 'Small', spacing: aviso ? 'Medium' : 'None' }),
    txt(r.codigo || r.titulo, { weight: 'Bolder', size: 'ExtraLarge', spacing: 'None', wrap: false }),
    ...(nome && !aviso ? [txt(`Olá, ${nome}. Este item aguarda a sua aprovação.`, { spacing: 'Small' })] : []),
    // o quadro: cabeçalho verde claro, campos no cinza, itens embaixo
    { type: 'Container', style: 'good', spacing: 'Medium', items: [
      txt(r.secao, { weight: 'Bolder', size: 'Medium' }),
      txt(r.sub, { isSubtle: true, spacing: 'None' }),
    ] },
    { type: 'Container', style: 'emphasis', spacing: 'Small', items: grade },
    ...(r.observacao ? [txt(`**Observação:** ${r.observacao}`, { isSubtle: true, spacing: 'Medium' })] : []),
    ...(r.aprovacaoObs ? [txt(`**Observação do aprovador da solicitação${r.aprovacaoObs.quem ? ` (${r.aprovacaoObs.quem})` : ''}:** ${r.aprovacaoObs.texto}`, { isSubtle: true })] : []),
    { type: 'ColumnSet', spacing: 'Medium', columns: [col('20px', [rotulo(cab[0].t)]), col('stretch', [rotulo(cab[1].t)]),
      col('auto', [{ ...rotulo(cab[2].t), horizontalAlignment: 'Right' }])] },
    ...itens,
    ...(r.total ? [{ type: 'ColumnSet', separator: true, spacing: 'Small', columns: [
      col('stretch', [txt('Total', { weight: 'Bolder', horizontalAlignment: 'Right' })]),
      col('auto', [txt(r.total, { weight: 'Bolder', horizontalAlignment: 'Right', wrap: false })])] }] : []),
    ...(r.linhas.length > max ? [txt(`… e mais ${r.linhas.length - max} item(ns): veja no portal.`, { isSubtle: true, size: 'Small' })] : []),
  ];
}

/**
 * Cartão do e-mail no Outlook: o quadro do e-mail e, embaixo, o motivo (lista pronta e complemento) e os botões
 * Aprovar e Reprovar (na hora). hideOriginalBody: no Outlook aparece só o cartão; quem não vê cartões (outros leitores, ou quem o
 * provedor ainda não libera) vê o e-mail normal, com os botões que abrem a página do link.
 * r: resumoAprovacao; acaoUrl: POST do portal; nome: quem recebe.
 */
function cartaoAprovacao(r, { originator, acaoUrl, token, portalUrl, motivos = {}, nome = '' }) {
  const http = (acao, titulo, extra, estilo) => ({
    type: 'Action.Http', title: titulo, method: 'POST', url: acaoUrl, ...(estilo ? { style: estilo } : {}),
    headers: [{ name: 'Content-Type', value: 'application/json' }],
    body: JSON.stringify({ token, acao, ...extra }),
  });
  // solicitação com 2+ itens: marcar itens para recusar e aprovar o restante (o Aprovar manda as ordens marcadas)
  const itensRecusaveis = r.tipo === 'solicitacao' && r.linhas.length > 1 ? r.linhas.slice(0, 25) : [];
  const recusar = itensRecusaveis.map((l) => `{{rec_${l[0]}.value}}`).join(',');
  return {
    type: 'AdaptiveCard', version: '1.0', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    originator, hideOriginalBody: true,
    // motivo à vista (o Outlook não abriu o painel escondido do Action.ShowCard): Reprovar envia direto
    body: [...quadroCartao(r, { nome }),
      ...(itensRecusaveis.length ? [{ type: 'Container', spacing: 'Medium', separator: true, items: [
        txt('Recusar algum item? Marque e clique em Aprovar: o restante segue para a cotação.', { weight: 'Bolder', size: 'Small' }),
        ...itensRecusaveis.map((l) => ({ type: 'Input.Toggle', id: `rec_${l[0]}`, title: `Recusar ${l[0]}. ${String(l[1]?.texto || '').slice(0, 80)}`, valueOn: String(l[0]), valueOff: '' })),
      ] }] : []),
      { type: 'Container', spacing: 'Medium', separator: true, items: [
        txt(itensRecusaveis.length ? 'Motivo (para reprovar ou recusar itens):' : 'Se for reprovar, informe o motivo:', { weight: 'Bolder', size: 'Small' }),
        { type: 'Input.ChoiceSet', id: 'motivo', style: 'compact', placeholder: 'Escolha o motivo',
          choices: Object.values(motivos).map((t) => ({ title: t, value: t })) },
        { type: 'Input.Text', id: 'obs', placeholder: 'Ou escreva o motivo / complemento (opcional)', isMultiline: true },
      ] }],
    actions: [
      http('aprovar', 'Aprovar', itensRecusaveis.length ? { comentario: '{{motivo.value}}', obs: '{{obs.value}}', recusar } : { comentario: '' }, 'positive'),
      http('reprovar', 'Reprovar', { comentario: '{{motivo.value}}', obs: '{{obs.value}}' }, 'destructive'),
      ...(portalUrl ? [{ type: 'Action.OpenUrl', title: 'Abrir no portal', url: portalUrl }] : []),
    ],
  };
}

/** Cartão depois da decisão (o Outlook troca o do e-mail por este): a faixa com a decisão e o quadro, sem botões. */
const cartaoDecidido = (originator, texto, r = null, estilo = 'good') => ({
  type: 'AdaptiveCard', version: '1.0', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', originator, hideOriginalBody: true,
  body: r ? quadroCartao(r, { aviso: { texto, estilo } })
    : [txt('Portal Grupo Sete · fluxo de compras', { isSubtle: true, size: 'Small' }), txt(texto, { weight: 'Bolder' })],
});

/** Bloco para o <head> do e-mail (o Outlook lê o cartão daqui). JSON escapado para não fechar o <script>. */
const scriptDoCartao = (cartao) => `<script type="application/adaptivecard+json">${JSON.stringify(cartao).replace(/</g, '\\u003c')}</script>`;

module.exports = { criarValidadorOutlook, buscadorDeChaves, cartaoAprovacao, cartaoDecidido, scriptDoCartao };
