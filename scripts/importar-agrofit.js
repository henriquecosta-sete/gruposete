'use strict';
/**
 * Importa a base de defensivos registrados no Ministério da Agricultura (Agrofit — a base dos receituários agronômicos)
 * para dados/agrofit.json.gz, usada na classificação dos químicos na tela Compras (server/receituario.js).
 *
 *   node scripts/importar-agrofit.js            # baixa o CSV de dados abertos do Mapa (~150 MB) e importa
 *   node scripts/importar-agrofit.js arquivo.csv  # importa um CSV já baixado
 *
 * Fonte: dados.agricultura.gov.br, conjunto "Sistema de Agrotóxicos Fitossanitários (Agrofit)", recurso "Produto
 * Formulado" (uma linha por produto × cultura × praga). Fica uma linha por registro: marca(s) comercial(is), classe,
 * ingrediente ativo, formulação, titular e situação.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const os = require('os');

const URL_CSV = 'https://dados.agricultura.gov.br/dataset/6c913699-e82e-4da3-a0a1-fb6c431e367f/resource/d30b30d7-e256-484e-9ab8-cd40974e1238/download/agrofitprodutosformulados.csv';
const SAIDA = path.join(__dirname, '..', 'dados', 'agrofit.json.gz');

/** Linhas de um CSV com ";" e aspas (campos com quebra de linha inclusive). */
function* linhasCsv(texto) {
  let campo = '';
  let linha = [];
  let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"') {
        if (texto[i + 1] === '"') { campo += '"'; i++; } else aspas = false;
      } else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === ';') { linha.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      linha.push(campo);
      campo = '';
      if (linha.length > 1 || linha[0] !== '') yield linha;
      linha = [];
    } else campo += c;
  }
  if (campo || linha.length) { linha.push(campo); yield linha; }
}

function importar(texto) {
  const it = linhasCsv(texto.replace(/^﻿/, ''));
  const cab = it.next().value.map((c) => c.trim().toUpperCase());
  const col = (n) => {
    const i = cab.indexOf(n);
    if (i < 0) throw new Error(`Coluna ${n} não encontrada no CSV (colunas: ${cab.join(', ')})`);
    return i;
  };
  const [cReg, cMarca, cForm, cIng, cTit, cClasse, cSit] = ['NR_REGISTRO', 'MARCA_COMERCIAL', 'FORMULACAO', 'INGREDIENTE_ATIVO',
    'TITULAR_DE_REGISTRO', 'CLASSE', 'SITUACAO'].map(col);
  const porRegistro = new Map();
  let linhas = 0;
  for (const l of it) {
    linhas++;
    const reg = String(l[cReg] || '').trim();
    if (!reg || porRegistro.has(reg)) continue;
    const marcas = String(l[cMarca] || '').split(';').map((m) => m.replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (!marcas.length) continue;
    porRegistro.set(reg, [reg, marcas, String(l[cClasse] || '').trim(), String(l[cIng] || '').replace(/\s+/g, ' ').trim(),
      String(l[cTit] || '').trim(), String(l[cForm] || '').trim(), /^(TRUE|SIM|ATIVO|1)$/i.test(String(l[cSit] || '').trim())]);
  }
  return { linhas, produtos: [...porRegistro.values()] };
}

async function baixar() {
  const res = await fetch(URL_CSV, { headers: { 'User-Agent': 'portal-importador/1.0' } });
  if (!res.ok) throw new Error(`Download do Agrofit: HTTP ${res.status}`);
  const arq = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agrofit-')), 'agrofit.csv');
  fs.writeFileSync(arq, Buffer.from(await res.arrayBuffer()));
  return arq;
}

async function main() {
  const arq = process.argv[2] || await baixar();
  const { linhas, produtos } = importar(fs.readFileSync(arq, 'utf8'));
  const base = { gerado_em: new Date().toISOString(), fonte: 'Agrofit (Mapa) — dados.agricultura.gov.br, Produto Formulado', linhas,
    colunas: ['registro', 'marcas', 'classe', 'ingrediente', 'titular', 'formulacao', 'ativo'], produtos };
  fs.writeFileSync(SAIDA, zlib.gzipSync(JSON.stringify(base)));
  console.log(`${produtos.length} produtos (${produtos.filter((p) => p[6]).length} com registro ativo), de ${linhas} linhas → ${SAIDA}`);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });

module.exports = { importar, linhasCsv };
