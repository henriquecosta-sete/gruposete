'use strict';
/**
 * Planilhas Excel (.xlsx) sem dependências: gera uma planilha simples (células, estilos básicos, larguras, fórmulas) e lê
 * a primeira aba de um .xlsx (texto e números). O .xlsx é um zip de XMLs; o zip é montado e aberto aqui com o zlib.
 */

const zlib = require('node:zlib');

// --- zip
const TABELA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = TABELA_CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Zip (deflate) de [{ nome, dados: Buffer|string }]. */
function zipar(arquivos) {
  const locais = []; const centrais = []; let pos = 0;
  for (const a of arquivos) {
    const nome = Buffer.from(a.nome, 'utf8');
    const dados = Buffer.isBuffer(a.dados) ? a.dados : Buffer.from(a.dados, 'utf8');
    const comp = zlib.deflateRawSync(dados);
    const crc = crc32(dados);
    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(0x04034b50, 0); loc.writeUInt16LE(20, 4); loc.writeUInt16LE(0x0800, 6); loc.writeUInt16LE(8, 8);
    loc.writeUInt32LE(0, 10); loc.writeUInt32LE(crc, 14); loc.writeUInt32LE(comp.length, 18); loc.writeUInt32LE(dados.length, 22);
    loc.writeUInt16LE(nome.length, 26); loc.writeUInt16LE(0, 28);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(0, 12); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(dados.length, 24);
    cen.writeUInt16LE(nome.length, 28); cen.writeUInt32LE(pos, 42);
    locais.push(loc, nome, comp);
    centrais.push(cen, nome);
    pos += loc.length + nome.length + comp.length;
  }
  const cd = Buffer.concat(centrais);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(arquivos.length, 8); fim.writeUInt16LE(arquivos.length, 10);
  fim.writeUInt32LE(cd.length, 12); fim.writeUInt32LE(pos, 16);
  return Buffer.concat([...locais, cd, fim]);
}

/** Abre um zip: Map(nome → Buffer). */
function deszipar(buf) {
  let fim = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i -= 1) if (buf.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
  if (fim < 0) throw new Error('Arquivo não é um .xlsx válido.');
  const total = buf.readUInt16LE(fim + 10);
  let p = buf.readUInt32LE(fim + 16);
  const r = new Map();
  for (let k = 0; k < total; k += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const metodo = buf.readUInt16LE(p + 10);
    const tamComp = buf.readUInt32LE(p + 20);
    const nLen = buf.readUInt16LE(p + 28); const eLen = buf.readUInt16LE(p + 30); const cLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const nome = buf.slice(p + 46, p + 46 + nLen).toString('utf8');
    const ini = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const dados = buf.slice(ini, ini + tamComp);
    r.set(nome, metodo === 8 ? zlib.inflateRawSync(dados) : dados);
    p += 46 + nLen + eLen + cLen;
  }
  return r;
}

// --- escrita
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const letra = (c) => { let s = ''; let n = c + 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

/**
 * Estilos (índice em `s` da célula): 0 normal, 1 cabeçalho (negrito, fundo verde claro, borda), 2 campo a preencher
 * (fundo amarelo, borda, desbloqueado), 3 número 0,00 com borda, 4 título, 5 negrito, 6 texto com borda,
 * 7 número a preencher (amarelo, 0,00), 8 texto oculto (branco).
 */
const ESTILOS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="5"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="15"/><name val="Calibri"/></font><font><sz val="8"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FF5F6B63"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE6F2E0"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF6CC"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFC9D2CB"/></left><right style="thin"><color rgb="FFC9D2CB"/></right><top style="thin"><color rgb="FFC9D2CB"/></top><bottom style="thin"><color rgb="FFC9D2CB"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="10">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment wrapText="1" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyProtection="1"><protection locked="0"/></xf>
<xf numFmtId="4" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"><alignment wrapText="1" vertical="center"/></xf>
<xf numFmtId="4" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyProtection="1"><protection locked="0"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
</styleSheet>`;

/**
 * Gera um .xlsx de uma aba. linhas: [[célula, ...], ...]; célula: null, texto, número ou { v, s, f } (f: fórmula sem "=").
 * opcoes: { aba, larguras: [n, ...] (em caracteres), proteger: bool (só os campos a preencher ficam editáveis) }.
 */
function gerarXlsx(linhas, { aba = 'Planilha', larguras = [], proteger = false } = {}) {
  const xmlLinhas = linhas.map((cels, r) => {
    const cs = (cels || []).map((c, ci) => {
      if (c == null || c === '') return '';
      const cel = typeof c === 'object' ? c : { v: c };
      const ref = `${letra(ci)}${r + 1}`;
      const st = cel.s ? ` s="${cel.s}"` : '';
      if (cel.f) return `<c r="${ref}"${st}><f>${esc(cel.f)}</f></c>`;
      if (cel.v == null || cel.v === '') return `<c r="${ref}"${st}/>`;
      if (typeof cel.v === 'number' && Number.isFinite(cel.v)) return `<c r="${ref}"${st}><v>${cel.v}</v></c>`;
      return `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${esc(cel.v)}</t></is></c>`;
    }).join('');
    return `<row r="${r + 1}">${cs}</row>`;
  }).join('');
  const cols = larguras.length ? `<cols>${larguras.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  const prot = proteger ? '<sheetProtection sheet="1" objects="1" scenarios="1" formatColumns="0" formatRows="0"/>' : '';
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${cols}<sheetData>${xmlLinhas}</sheetData>${prot}</worksheet>`;
  const arquivos = [
    { nome: '[Content_Types].xml', dados: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
    { nome: '_rels/.rels', dados: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { nome: 'xl/workbook.xml', dados: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${esc(aba).slice(0, 31)}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    { nome: 'xl/_rels/workbook.xml.rels', dados: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { nome: 'xl/styles.xml', dados: ESTILOS },
    { nome: 'xl/worksheets/sheet1.xml', dados: sheet },
  ];
  return zipar(arquivos);
}

// --- leitura
const desesc = (t) => String(t).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');
const textoDe = (xml) => [...String(xml).matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => desesc(m[1])).join('');
const colunaDe = (ref) => { const m = /^([A-Z]+)/.exec(ref); let n = 0; for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

/** Lê a primeira aba de um .xlsx: matriz [linha][coluna] de valores (número ou texto; vazio: null). */
function lerXlsx(buf) {
  const zip = deszipar(buf);
  const ler = (n) => (zip.has(n) ? zip.get(n).toString('utf8') : null);
  const compartilhados = [];
  const ss = ler('xl/sharedStrings.xml');
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) compartilhados.push(textoDe(m[1]));
  // primeira aba pela ordem do workbook
  let alvo = 'xl/worksheets/sheet1.xml';
  const wb = ler('xl/workbook.xml'); const rels = ler('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const rid = (/<sheet\b[^>]*r:id="([^"]+)"/.exec(wb) || [])[1];
    const rel = rid && new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*>`).exec(rels);
    const alvoRel = rel && (/Target="([^"]+)"/.exec(rel[0]) || [])[1];
    if (alvoRel) alvo = alvoRel.startsWith('/') ? alvoRel.slice(1) : `xl/${alvoRel.replace(/^\.\//, '')}`;
  }
  const sheet = ler(alvo);
  if (!sheet) throw new Error('Planilha sem abas.');
  const grade = [];
  for (const m of sheet.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const attrs = m[1]; const corpo = m[2] || '';
    const ref = (/\br="([A-Z]+\d+)"/.exec(attrs) || [])[1];
    if (!ref) continue;
    const t = (/\bt="([^"]+)"/.exec(attrs) || [])[1];
    const v = (/<v>([\s\S]*?)<\/v>/.exec(corpo) || [])[1];
    let val = null;
    if (t === 's') val = v != null ? compartilhados[Number(v)] ?? null : null;
    else if (t === 'inlineStr') val = textoDe(corpo);
    else if (t === 'str' || t === 'e') val = v != null ? desesc(v) : null;
    else if (t === 'b') val = v === '1';
    else if (v != null) val = Number(v);
    const r = Number(/\d+/.exec(ref)[0]) - 1; const c = colunaDe(ref);
    (grade[r] = grade[r] || [])[c] = val === '' ? null : val;
  }
  return grade;
}

module.exports = { gerarXlsx, lerXlsx, zipar, deszipar };
