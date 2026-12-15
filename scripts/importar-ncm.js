'use strict';
/**
 * Importa a tabela oficial da NCM (Siscomex / Receita Federal) para dados/ncm.json.gz: código → descrição, usada na
 * tela Compras para dizer o que o NCM do item é e para conferir a classificação (server/ncm.js).
 *
 *   node scripts/importar-ncm.js              # baixa do Portal Único Siscomex e importa
 *   node scripts/importar-ncm.js ncm.json     # importa um arquivo já baixado
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const URL_NCM = 'https://portalunico.siscomex.gov.br/classif/api/publico/nomenclatura/download/json';
const SAIDA = path.join(__dirname, '..', 'dados', 'ncm.json.gz');

/** JSON do Siscomex → { vigencia, ato, codigos: { '0601': 'Bulbos...', '06012000': '- Bulbos... em vegetação...' } }. */
function importar(json) {
  const d = typeof json === 'string' ? JSON.parse(json.replace(/^﻿/, '')) : json;
  const codigos = {};
  for (const n of d.Nomenclaturas || []) {
    const k = String(n.Codigo || '').replace(/\D/g, '');
    if (!k) continue;
    codigos[k] = String(n.Descricao || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  }
  return { vigencia: d.Data_Ultima_Atualizacao_NCM || null, ato: d.Ato || null, codigos };
}

async function main() {
  const texto = process.argv[2] ? fs.readFileSync(process.argv[2], 'utf8')
    : await (await fetch(URL_NCM, { headers: { 'User-Agent': 'portal-importador/1.0' } })).text();
  const base = { gerado_em: new Date().toISOString(), fonte: 'Tabela NCM — Portal Único Siscomex', ...importar(texto) };
  fs.writeFileSync(SAIDA, zlib.gzipSync(JSON.stringify(base)));
  console.log(`${Object.keys(base.codigos).length} códigos (${base.vigencia}, ${base.ato}) → ${SAIDA}`);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });

module.exports = { importar };
