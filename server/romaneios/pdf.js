'use strict';
/**
 * Romaneio de carregamento em PDF (para baixar): a mesma folha da impressão, A4 com o romaneio duas vezes (1ª e 2ª via)
 * e a linha de corte. Feito com o pdfkit (sem navegador no servidor). Os dados vêm de modeloRomaneio (regras da folha).
 */

const fs = require('node:fs');
const path = require('node:path');
const PDFDocument = require('pdfkit');

let logo = null;
try { logo = fs.readFileSync(path.join(__dirname, '..', '..', 'dados', 'logo-faz-sete.jpg')); } catch { logo = null; }

const TEXTO = '#1d2a22';
const SUAVE = '#5f6b63';
const VERDE = '#3c8f25';
const BORDA = '#9aa59d';
const FUNDO = '#eef3ec';

/**
 * m: o modelo da folha (modeloRomaneio em server/rotas/romaneios.js). Devolve o PDF (Buffer).
 */
function romaneioPdf(m) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: `Romaneio ${m.numero} · ${m.fazenda}`, Author: 'Grupo Sete' } });
    const partes = [];
    doc.on('data', (b) => partes.push(b));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);

    const X = 30;
    const W = doc.page.width - 2 * X;
    const ALTURA = (doc.page.height - 52) / 2;
    const col = W / 4;

    const via = (n, y0) => {
      let y = y0;
      // cabeçalho
      if (logo) doc.image(logo, X, y, { height: 30 });
      const tx = logo ? X + 48 : X;
      doc.fillColor(TEXTO).font('Helvetica-Bold').fontSize(13).text('ROMANEIO DE CARREGAMENTO', tx, y + 3, { lineBreak: false });
      doc.fillColor(SUAVE).font('Helvetica').fontSize(8.5).text(`Grupo Sete · ${m.fazenda}`, tx, y + 19, { lineBreak: false });
      doc.fillColor(TEXTO).font('Helvetica-Bold').fontSize(16).text(`Nº ${m.numero}`, X, y + 1, { width: W, align: 'right', lineBreak: false });
      doc.fillColor(SUAVE).font('Helvetica').fontSize(7).text(`${n}ª via · ${m.emitido}`, X, y + 21, { width: W, align: 'right', lineBreak: false });
      y += 35;
      doc.moveTo(X, y).lineTo(X + W, y).lineWidth(1.2).strokeColor(TEXTO).stroke();
      y += 5;
      if (m.cancelado) {
        doc.roundedRect(X, y, W, 16, 3).lineWidth(1).strokeColor('#c0392b').stroke();
        doc.fillColor('#c0392b').font('Helvetica-Bold').fontSize(8.5).text(m.cancelado, X + 6, y + 4, { width: W - 12, height: 10, ellipsis: true, lineBreak: false });
        y += 20;
      }
      const secao = (t) => {
        y += 4;
        doc.fillColor(VERDE).font('Helvetica-Bold').fontSize(7.5).text(t.toUpperCase(), X, y, { characterSpacing: 0.4, lineBreak: false });
        y += 10;
        doc.moveTo(X, y).lineTo(X + W, y).lineWidth(0.6).strokeColor('#c9d2cb').stroke();
        y += 3;
      };
      // campos em 4 colunas: [{ rotulo, valor, larg }]; quebra a linha quando passa de 4
      const campos = (lista) => {
        let c = 0;
        let alto = 0;
        for (const f of lista) {
          const larg = f.larg || 1;
          if (c + larg > 4) { y += alto + 3; c = 0; alto = 0; }
          const x = X + c * col;
          const w = col * larg - 10;
          doc.fillColor(SUAVE).font('Helvetica-Bold').fontSize(6.3).text(f.rotulo.toUpperCase(), x, y, { width: w, lineBreak: false, characterSpacing: 0.3 });
          doc.fillColor(TEXTO).font('Helvetica-Bold').fontSize(9.8);
          const h = Math.min(doc.heightOfString(f.valor || ' ', { width: w }), 24);
          doc.text(f.valor || ' ', x, y + 8, { width: w, height: 24, ellipsis: true });
          alto = Math.max(alto, 8 + h);
          c += larg;
        }
        y += alto + 3;
      };
      // campo em branco (para escrever à mão), com o valor se já veio do portal
      const linhas = (lista) => {
        let c = 0;
        for (const f of lista) {
          const larg = f.larg || 1;
          if (c + larg > 4) { y += 30; c = 0; }
          const x = X + c * col;
          const w = col * larg - 12;
          if (f.rotulo) doc.fillColor(SUAVE).font('Helvetica-Bold').fontSize(6.3).text(f.rotulo.toUpperCase(), x, y, { width: w, lineBreak: false, characterSpacing: 0.3 });
          if (f.valor) doc.fillColor(TEXTO).font('Helvetica-Bold').fontSize(9.8).text(f.valor, x, y + 12, { width: w, height: 12, ellipsis: true, lineBreak: false });
          doc.moveTo(x, y + 25).lineTo(x + w, y + 25).lineWidth(0.7).strokeColor(TEXTO).stroke();
          c += larg;
        }
        y += 30;
      };

      secao('Motorista e caminhão');
      campos(m.motorista);
      secao('Origem do carregamento');
      campos(m.origem);
      if (m.campo) {
        secao('Preenchimento no campo');
        doc.fillColor(TEXTO).font('Helvetica-Bold').fontSize(9.5).text('Teve mudança de talhão ou de variedade?', X, y + 1, { lineBreak: false });
        let bx = X + doc.widthOfString('Teve mudança de talhão ou de variedade?') + 12;
        for (const [rot, marcado] of [['Não', m.campo.nao], ['Sim', m.campo.sim]]) {
          doc.rect(bx, y + 1, 8, 8).lineWidth(0.8).strokeColor(TEXTO).stroke();
          if (marcado) doc.moveTo(bx + 1.5, y + 2.5).lineTo(bx + 6.5, y + 7.5).moveTo(bx + 6.5, y + 2.5).lineTo(bx + 1.5, y + 7.5).stroke();
          doc.text(rot, bx + 11, y + 1, { lineBreak: false });
          bx += 11 + doc.widthOfString(rot) + 14;
        }
        y += 15;
        linhas([{ rotulo: 'Se sim: talhão carregado', valor: m.campo.talhao }, { rotulo: 'Se sim: variedade carregada', valor: m.campo.variedade }, { rotulo: 'Hora do carregamento' }]);
        linhas([{ rotulo: 'Observação', valor: m.campo.observacao, larg: 4 }]);
      }

      // pesagem: uma linha (ticket, 1ª, 2ª, líquido)
      secao('Pesagem');
      const cabe = ['Ticket da balança', '1ª pesagem', '2ª pesagem', 'Peso líquido'];
      doc.rect(X, y, W, 13).fillColor(FUNDO).fill();
      doc.rect(X, y, W, 45).lineWidth(0.7).strokeColor(BORDA).stroke();
      for (let i = 1; i < 4; i += 1) doc.moveTo(X + i * col, y).lineTo(X + i * col, y + 45).stroke();
      doc.moveTo(X, y + 13).lineTo(X + W, y + 13).stroke();
      cabe.forEach((t, i) => doc.fillColor(TEXTO).font('Helvetica-Bold').fontSize(6.5).text(t.toUpperCase(), X + i * col + 5, y + 4, { lineBreak: false, characterSpacing: 0.3 }));
      const cel = (i, forte, fraco, grande = false) => {
        const x = X + i * col + 5;
        if (forte) doc.fillColor(TEXTO).font('Helvetica-Bold').fontSize(grande ? 12.5 : 10.5).text(forte, x, y + 18, { width: col - 10, lineBreak: false });
        if (fraco) doc.fillColor(SUAVE).font('Helvetica').fontSize(7.2).text(fraco, x, y + (grande ? 33 : 31), { width: col - 10, lineBreak: false });
      };
      cel(0, m.pesagem.ticket, m.pesagem.ticket ? 'ticket do Satellite' : '');
      cel(1, m.pesagem.p1?.peso, m.pesagem.p1?.quando);
      cel(2, m.pesagem.p2?.peso, m.pesagem.p2?.quando);
      cel(3, m.pesagem.liquido, m.pesagem.sequencia, true);
      y += 45;

      // assinaturas no pé da via
      const ya = y0 + ALTURA - 42;
      const aw = (W - 36) / 3;
      m.assinaturas.forEach((t, i) => {
        const x = X + i * (aw + 18);
        doc.moveTo(x, ya).lineTo(x + aw, ya).lineWidth(0.7).strokeColor(TEXTO).stroke();
        doc.fillColor(SUAVE).font('Helvetica').fontSize(7.5).text(t, x, ya + 4, { width: aw, align: 'center', lineBreak: false });
      });
      doc.fillColor('#7a857d').font('Helvetica').fontSize(6.5).text(m.rodape, X, ya + 18, { width: W, lineBreak: false });
    };

    via(1, 20);
    // linha de corte
    const yc = 20 + ALTURA;
    doc.moveTo(X, yc).lineTo(X + W, yc).lineWidth(0.6).dash(3, { space: 3 }).strokeColor('#7a857d').stroke().undash();
    doc.rect(X + W / 2 - 34, yc - 5, 68, 10).fillColor('#ffffff').fill();
    doc.fillColor('#7a857d').font('Helvetica').fontSize(7).text('recorte aqui', X, yc - 3, { width: W, align: 'center', lineBreak: false });
    via(2, yc + 14);
    doc.end();
  });
}

module.exports = { romaneioPdf };
