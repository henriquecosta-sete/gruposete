'use strict';
/**
 * Leitura automática da CNH (motorista) e do CRLV (caminhão) pela IA (Claude, da Anthropic), como a leitura de cotação
 * por foto de Suprimentos (server/suprimentos/ia.js). A foto é enviada para a API da Anthropic (autorizado pelo
 * usuário em 2026-12-23); a tela mostra o que foi lido para conferir e corrigir antes de emitir. Só os campos do
 * romaneio são pedidos: do CRLV não se lê o proprietário. Só funciona com ANTHROPIC_API_KEY configurada.
 */

const Anthropic = require('@anthropic-ai/sdk');
const R = require('./regras');

const MODELO = 'claude-opus-5-5';
const TIPOS_IMAGEM = ['image/jpeg', 'image/png', 'image/webp'];
const iaConfigurada = () => Boolean(process.env.ANTHROPIC_API_KEY);

const nulo = (t, extra = {}) => ({ anyOf: [{ type: t, ...extra }, { type: 'null' }] });
const ESQUEMAS = {
  cnh: {
    type: 'object', additionalProperties: false,
    required: ['documento', 'nome', 'cpf', 'numero_registro', 'categoria', 'validade'],
    properties: {
      documento: { type: 'string', enum: ['cnh', 'outro'] },
      nome: nulo('string'), cpf: nulo('string'), numero_registro: nulo('string'), categoria: nulo('string'), validade: nulo('string'),
    },
  },
  crlv: {
    type: 'object', additionalProperties: false,
    required: ['documento', 'placa', 'marca_modelo', 'ano_fabricacao', 'ano_modelo', 'cor', 'renavam', 'chassi', 'especie_tipo', 'municipio', 'uf'],
    properties: {
      documento: { type: 'string', enum: ['crlv', 'outro'] },
      placa: nulo('string'), marca_modelo: nulo('string'), ano_fabricacao: nulo('integer'), ano_modelo: nulo('integer'), cor: nulo('string'),
      renavam: nulo('string'), chassi: nulo('string'), especie_tipo: nulo('string'), municipio: nulo('string'), uf: nulo('string'),
    },
  },
};
const INSTRUCOES = {
  cnh: `Esta foto deveria ser a CNH (Carteira Nacional de Habilitação) de um motorista de caminhão. Leia os campos exatamente como estão impressos.
- documento: "cnh" se for uma CNH (física ou digital); "outro" se não for.
- nome: o nome completo. cpf: o CPF (só os números). numero_registro: o Nº REGISTRO da CNH (11 números).
- categoria: a categoria de habilitação (ex.: "E", "AE"). validade: a data de validade em AAAA-MM-DD.
- Campo ilegível, cortado ou que não aparece: null. Não adivinhe nem complete números.`,
  crlv: `Esta foto deveria ser o documento do veículo (CRLV / CRLV-e) de um caminhão. Leia os campos exatamente como estão impressos.
- documento: "crlv" se for o documento do veículo; "outro" se não for.
- placa, marca_modelo (como no documento, ex.: "VOLVO/FH 540"), ano_fabricacao, ano_modelo, cor, renavam, chassi, especie_tipo, municipio e uf.
- Não leia os dados do proprietário. Campo ilegível, cortado ou que não aparece: null. Não adivinhe nem complete números.`,
};
const NOMES = { cnh: 'CNH', crlv: 'CRLV' };

let clientePadrao = null;
const cliente = () => (clientePadrao ||= new Anthropic({ timeout: 55000, maxRetries: 1 }));

/**
 * Resposta da IA → campos do romaneio, com o que não foi lido (ou veio inválido) em `faltando`.
 * cnh → { motorista_nome, motorista_cpf, motorista_cnh, motorista_cnh_categoria, validade, vencida }
 * crlv → { placa, veiculo_marca_modelo, veiculo_dados: { ano, cor, renavam, chassi, ... } }
 */
function normalizarLeitura(tipo, r, hoje = new Date().toISOString().slice(0, 10)) {
  const faltando = [];
  const t = (v) => (v == null ? '' : String(v).trim());
  if (tipo === 'cnh') {
    const cpf = R.soDigitos(r?.cpf);
    const cnh = R.soDigitos(r?.numero_registro);
    const cat = t(r?.categoria).toUpperCase().replace(/[^A-E]/g, '');
    const validade = /^\d{4}-\d{2}-\d{2}$/.test(t(r?.validade)) ? t(r.validade) : null;
    const campos = {
      motorista_nome: t(r?.nome).toUpperCase() || null,
      motorista_cpf: R.cpfValido(cpf) ? cpf : null,
      motorista_cnh: R.cnhValida(cnh) ? cnh : null,
      motorista_cnh_categoria: R.CATEGORIAS_CNH.includes(cat) ? cat : null,
      validade, vencida: Boolean(validade && validade < hoje),
    };
    if (!campos.motorista_nome) faltando.push('nome');
    if (!campos.motorista_cpf) faltando.push(cpf ? 'CPF (lido com erro)' : 'CPF');
    if (!campos.motorista_cnh) faltando.push(cnh ? 'nº da CNH (lido com erro)' : 'nº da CNH');
    if (!campos.motorista_cnh_categoria) faltando.push('categoria');
    return { campos, faltando, outro_documento: r?.documento === 'outro' };
  }
  const placa = R.placaLimpa(r?.placa);
  const dados = Object.fromEntries(Object.entries({
    ano_fabricacao: r?.ano_fabricacao, ano_modelo: r?.ano_modelo, cor: t(r?.cor).toUpperCase(), renavam: R.soDigitos(r?.renavam),
    chassi: t(r?.chassi).toUpperCase(), especie_tipo: t(r?.especie_tipo).toUpperCase(), municipio: t(r?.municipio).toUpperCase(), uf: t(r?.uf).toUpperCase().slice(0, 2),
  }).filter(([, v]) => v != null && v !== '' && v !== 0));
  const campos = { placa: R.placaValida(placa) ? placa : null, veiculo_marca_modelo: t(r?.marca_modelo).toUpperCase() || null, veiculo_dados: dados };
  if (!campos.placa) faltando.push(placa ? 'placa (lida com erro)' : 'placa');
  if (!campos.veiculo_marca_modelo) faltando.push('marca/modelo');
  return { campos, faltando, outro_documento: r?.documento === 'outro' };
}

/**
 * Lê a CNH ou o CRLV da foto. Devolve { campos, faltando, outro_documento } ou lança erro com a mensagem para a tela.
 * opcoes.cliente: cliente da API (testes).
 */
async function lerDocumento(tipo, base64, mime, opcoes = {}) {
  if (!ESQUEMAS[tipo]) throw new Error('Documento desconhecido.');
  if (!TIPOS_IMAGEM.includes(mime)) throw new Error('Mande uma foto (JPG, PNG ou WEBP).');
  const api = opcoes.cliente || cliente();
  const resp = await api.beta.messages.create({
    model: MODELO,
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMAS[tipo] } },
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mime, data: base64 } }, { type: 'text', text: INSTRUCOES[tipo] }] }],
  });
  const falha = `Não deu para ler a ${NOMES[tipo]} da foto. Preencha os campos à mão (a foto fica guardada).`;
  if (resp.stop_reason === 'refusal' || resp.stop_reason === 'max_tokens') throw new Error(falha);
  const texto = resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let r;
  try { r = JSON.parse(texto); } catch { throw new Error(falha); }
  return normalizarLeitura(tipo, r);
}

module.exports = { lerDocumento, normalizarLeitura, iaConfigurada, TIPOS_IMAGEM };
