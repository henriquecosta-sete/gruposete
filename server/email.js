'use strict';
/**
 * Envio de e-mail do portal (aprovação por e-mail). SMTP pelo .env:
 *   SMTP_HOST, SMTP_PORTA (465 = SSL; 587 = STARTTLS), SMTP_USUARIO, SMTP_SENHA, SMTP_REMETENTE ("Nome <email>")
 *   EMAIL_TESTE_PARA: em teste, todo e-mail vai para este endereço (o destinatário real aparece no assunto).
 * Sem SMTP_HOST: no dev, modo teste (grava o HTML em dev/.dados/emails/ e registra no log); no site publicado
 * (Vercel/produção), falha com aviso, para a tela não dizer que enviou.
 */

const fs = require('node:fs');
const path = require('node:path');

let transporte = null;
const configurado = () => Boolean(process.env.SMTP_HOST);
/**
 * Conta de envio: aceita os nomes em português (SMTP_USUARIO, SMTP_SENHA, SMTP_PORTA, SMTP_REMETENTE) e os em inglês
 * (SMTP_USER, SMTP_PASS, SMTP_PORT, SMTP_FROM); com os dois, valem os em inglês. Com SMTP_USER, o remetente é a própria
 * conta (o Microsoft 365 recusa enviar "como" outro endereço), salvo SMTP_FROM.
 */
const conta = () => {
  const e = process.env;
  const usuario = e.SMTP_USER || e.SMTP_USUARIO || '';
  const remetente = e.SMTP_USER ? (e.SMTP_FROM || { name: 'Portal Grupo Sete', address: e.SMTP_USER }) : (e.SMTP_REMETENTE || e.SMTP_USUARIO);
  return { usuario, senha: e.SMTP_USER ? e.SMTP_PASS : e.SMTP_SENHA, porta: Number(e.SMTP_PORT || e.SMTP_PORTA) || 465, remetente };
};

function obterTransporte() {
  if (!transporte) {
    // eslint-disable-next-line global-require
    const nodemailer = require('nodemailer');
    const { usuario, senha, porta } = conta();
    transporte = nodemailer.createTransport({
      host: process.env.SMTP_HOST, port: porta, secure: porta === 465,
      // fora da Vercel, mantém a conexão aberta entre envios (o login no servidor leva ~1 s);
      // na Vercel a função dorme entre requisições e a conexão parada cairia
      pool: !process.env.VERCEL, maxConnections: 3,
      auth: usuario ? { user: usuario, pass: senha } : undefined,
    });
  }
  return transporte;
}

/** Envia { para, assunto, html, texto }. Não lança: devolve { ok, modo, erro }. */
async function enviarEmail({ para, assunto, html, texto }, logger = console) {
  const desvio = process.env.EMAIL_TESTE_PARA;
  const destino = desvio || para;
  const titulo = desvio && desvio.toLowerCase() !== String(para).toLowerCase() ? `[teste → ${para}] ${assunto}` : assunto;
  if (!configurado()) {
    // no site publicado não há modo teste: sem SMTP o envio falha (e a tela avisa), em vez de fingir que enviou
    if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
      logger.error(`[e-mail] não enviado para ${para}: SMTP não configurado no servidor (SMTP_HOST, SMTP_USUARIO, SMTP_SENHA...)`);
      return { ok: false, erro: 'E-mail não configurado no servidor (variáveis SMTP).' };
    }
    try {
      const pasta = path.join(__dirname, '..', 'dev', '.dados', 'emails');
      fs.mkdirSync(pasta, { recursive: true });
      const arq = path.join(pasta, `${new Date().toISOString().replace(/[:.]/g, '-')}-${String(para).replace(/[^\w.@-]/g, '_')}.html`);
      fs.writeFileSync(arq, `<!-- para: ${para} | assunto: ${titulo} -->\n${html}`);
      logger.log(`[e-mail teste] para ${para}: ${titulo} → ${arq}`);
    } catch {
      logger.log(`[e-mail teste] para ${para}: ${titulo} (SMTP não configurado)`);
    }
    return { ok: true, modo: 'teste' };
  }
  try {
    await obterTransporte().sendMail({ from: conta().remetente, to: destino, subject: titulo, html, text: texto });
    logger.log(`[e-mail] enviado para ${destino}: ${titulo}`);
    return { ok: true, modo: 'smtp' };
  } catch (e) {
    const erro = String(e.message || e).split('[BeginDiagnosticData]')[0].trim().slice(0, 300);
    logger.error(`[e-mail] falhou para ${para}: ${erro}`);
    return { ok: false, erro };
  }
}

module.exports = { enviarEmail, emailConfigurado: configurado };
