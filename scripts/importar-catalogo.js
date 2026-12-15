'use strict';
/**
 * Importa o cadastro de materiais (planilhas do ERP) para dados/catalogo-materiais.json.gz, a base que classifica os
 * itens das notas de compra por grupo e tipo (server/catalogo.js).
 *
 *   node scripts/importar-catalogo.js <pasta com as planilhas>
 *
 * Na pasta:
 * - "*Cadastro de Materiais*.xlsx": Código do Item | Nome do Item | Código do Grupo | Descrição do Grupo | ... |
 *   Código do NCM | Unidade de Medida | ...
 * - "*Grupo de Itens*.xlsx": aba "Grupo Itens" (Nome - Grupo de Itens | Tipo/Grupo/Itens/Serviços) e aba "Itens"
 *   (Código do Material | Descrição do Material | Grupo de Item).
 * Sem dependências: o .xlsx é um zip de XML, lido com zlib.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

/** Arquivos de um zip (só os nomes pedidos), pelo diretório central. */
function lerZip(arquivo) {
  const b = fs.readFileSync(arquivo);
  let fim = b.length - 22;
  while (fim >= 0 && b.readUInt32LE(fim) !== 0x06054b50) fim -= 1;
  if (fim < 0) throw new Error(`${arquivo}: não é um .xlsx (zip) válido`);
  const total = b.readUInt16LE(fim + 10);
  let p = b.readUInt32LE(fim + 16);
  const entradas = {};
  for (let i = 0; i < total; i += 1) {
    const metodo = b.readUInt16LE(p + 10);
    const tamanho = b.readUInt32LE(p + 20);
    const nLen = b.readUInt16LE(p + 28);
    const extra = b.readUInt16LE(p + 30);
    const coment = b.readUInt16LE(p + 32);
    const local = b.readUInt32LE(p + 42);
    const nome = b.toString('utf8', p + 46, p + 46 + nLen);
    entradas[nome] = () => {
      const ini = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
      const dados = b.subarray(ini, ini + tamanho);
      return (metodo === 8 ? zlib.inflateRawSync(dados) : dados).toString('utf8');
    };
    p += 46 + nLen + extra + coment;
  }
  return entradas;
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const texto = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#'
  ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m));
const textoDe = (xml) => {
  let t = '';
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) t += m[1];
  return texto(t);
};
const coluna = (ref) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** Abas de um .xlsx → { nome: [[célula, ...], ...] } (valores como texto). */
function lerPlanilha(arquivo) {
  const z = lerZip(arquivo);
  const ss = z['xl/sharedStrings.xml'] ? [...z['xl/sharedStrings.xml']().matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textoDe(m[1])) : [];
  const wb = z['xl/workbook.xml']();
  const rels = z['xl/_rels/workbook.xml.rels']();
  const alvo = {};
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = (m[0].match(/Id="([^"]+)"/) || [])[1];
    const t = (m[0].match(/Target="([^"]+)"/) || [])[1];
    if (id && t) alvo[id] = t.replace(/^\//, '').replace(/^(?!xl\/)/, 'xl/');
  }
  const abas = {};
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const nome = texto((m[0].match(/name="([^"]*)"/) || [])[1] || '');
    const rid = (m[0].match(/r:id="([^"]+)"/) || [])[1];
    const xml = z[alvo[rid]] ? z[alvo[rid]]() : '';
    const linhas = [];
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const linha = [];
      for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = (c[1].match(/r="([A-Z]+\d+)"/) || [])[1];
        const t = (c[1].match(/t="(\w+)"/) || [])[1];
        const corpo = c[2] || '';
        const v = (corpo.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        let val = '';
        if (t === 'inlineStr') val = textoDe(corpo);
        else if (v != null) val = t === 's' ? ss[Number(v)] : texto(v);
        if (ref) linha[coluna(ref)] = String(val).trim();
      }
      linhas.push(linha);
    }
    abas[nome] = linhas;
  }
  return abas;
}

const chave = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

/** Grupos do cadastro que não estão (com esse nome) na nova classificação. */
const APELIDOS = {
  CANTINA: 'REFEITORIO/ALIMENTACAO',
  'CANTINA/REFEITORIO': 'REFEITORIO/ALIMENTACAO',
  'DESPESA PESSOAL': 'DESPESA PESSOAL/GESTAO',
  'MATERIAL ESCRITORIO': 'MATERIAL DE ESCRITORIO',
  'PLANTAS/ANIMAIS': 'PLANTAS/ANIMAIS/CONSERV/SEDE',
  'INSUMOS PECUARIA': 'PECUARIA',
};
const tipoLimpo = (t) => chave(t).replace(/\s*\/\s*MANUT.*$/, '');

function importar(pasta) {
  const arquivos = fs.readdirSync(pasta).filter((f) => /\.xlsx$/i.test(f) && !f.startsWith('~$'));
  const cadastro = arquivos.find((f) => /cadastro de materiais/i.test(f));
  const grupos = arquivos.find((f) => /grupo de itens/i.test(f));
  if (!cadastro || !grupos) throw new Error(`Na pasta ${pasta} faltam as planilhas "Cadastro de Materiais" e/ou "Grupo de Itens".`);

  const g = lerPlanilha(path.join(pasta, grupos));
  const abaGrupos = g['Grupo Itens'] || Object.values(g)[0];
  const tipos = {};
  for (const l of abaGrupos) {
    const nome = chave(l[0]);
    const tipo = tipoLimpo(l[1]);
    if (!nome || !tipo || /^NOME - GRUPO|^SUB GRUPO|^NOVA CLASSIF/.test(nome)) continue;
    tipos[nome] = tipo;
  }
  for (const [de, para] of Object.entries(APELIDOS)) if (!tipos[de] && tipos[para]) tipos[de] = tipos[para];

  const itens = new Map(); // código → [nome, grupo, ncm]
  const c = lerPlanilha(path.join(pasta, cadastro));
  for (const l of (Object.values(c)[0] || []).slice(1)) {
    const cod = String(l[0] || '').trim();
    if (!cod || !l[1]) continue;
    const ncm = String(l[7] || l[10] || '').replace(/\D/g, '');
    itens.set(cod, [String(l[1]).trim(), chave(l[3]), ncm.length >= 4 ? ncm : '']);
  }
  for (const l of (g.Itens || []).slice(1)) {
    const cod = String(l[0] || '').trim();
    if (!cod || !l[1]) continue;
    const atual = itens.get(cod);
    itens.set(cod, [String(l[1]).trim(), chave(l[2]) || (atual && atual[1]) || '', atual ? atual[2] : '']);
  }

  // Todos os grupos da classificação (serviços e produção agrícola não têm itens no cadastro) e os do cadastro.
  const nomesGrupos = [...new Set([...Object.keys(tipos), ...[...itens.values()].map((i) => i[1]).filter(Boolean)])].sort();
  const idx = new Map(nomesGrupos.map((n, i) => [n, i]));
  const semTipo = nomesGrupos.filter((n) => !tipos[n]);
  const saida = {
    gerado_em: new Date().toISOString(),
    fontes: [cadastro, grupos],
    grupos: nomesGrupos.map((n) => [n, tipos[n] || 'SEM TIPO']),
    itens: [...itens].filter(([, i]) => i[1]).map(([cod, [nome, grupo, ncm]]) => [cod, nome, idx.get(grupo), ncm]),
  };
  const destino = path.join(__dirname, '..', 'dados', 'catalogo-materiais.json.gz');
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, zlib.gzipSync(JSON.stringify(saida), { level: 9 }));
  console.log(`${saida.itens.length} itens, ${nomesGrupos.length} grupos → ${destino} (${(fs.statSync(destino).size / 1e6).toFixed(1)} MB)`);
  if (semTipo.length) console.log(`Grupos sem tipo na classificação: ${semTipo.join(', ')}`);
}

if (require.main === module) {
  const pasta = process.argv[2];
  if (!pasta) {
    console.error('Uso: node scripts/importar-catalogo.js <pasta com as planilhas>');
    process.exit(1);
  }
  importar(path.resolve(pasta));
}

module.exports = { lerPlanilha, importar };
