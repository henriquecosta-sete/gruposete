'use strict';
/**
 * Lavoura › Romaneios de carregamento: regras sem banco (validação do motorista e do veículo, numeração e as duas
 * pesagens). Usadas pelo servidor (server/rotas/romaneios.js) e nos testes.
 */

const soDigitos = (v) => String(v ?? '').replace(/\D+/g, '');
const txt = (v, max = 255) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

/** CPF válido (11 dígitos e os dois dígitos verificadores; recusa os repetidos, ex.: 111.111.111-11). */
function cpfValido(v) {
  const c = soDigitos(v);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (n) => {
    let s = 0;
    for (let i = 0; i < n; i += 1) s += Number(c[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}
const cpfFmt = (v) => { const c = soDigitos(v); return c.length === 11 ? `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}` : c; };

/** Placa sem traço e em maiúsculas: ABC1234 (antiga) ou ABC1D23 (Mercosul). */
const placaLimpa = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const placaValida = (v) => /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(placaLimpa(v));
const placaFmt = (v) => { const p = placaLimpa(v); return /^[A-Z]{3}[0-9]{4}$/.test(p) ? `${p.slice(0, 3)}-${p.slice(3)}` : p; };

/** CNH: número de registro com 11 dígitos. */
const cnhValida = (v) => soDigitos(v).length === 11;
const CATEGORIAS_CNH = ['A', 'B', 'C', 'D', 'E', 'AB', 'AC', 'AD', 'AE'];

/** Número do romaneio para mostrar e imprimir: RC-00012 (sequencial por fazenda). */
const numeroFmt = (n) => `RC-${String(Number(n) || 0).padStart(5, '0')}`;

/**
 * Dados do romaneio para emitir, já limpos, e o que falta ou está errado. d: o que veio da tela.
 * Obrigatórios: fazenda, safra, talhão previsto, nome, CPF válido, CNH (11 dígitos) e placa válida.
 */
function validarRomaneio(d = {}) {
  const r = {
    fazenda_id: Number(d.fazenda_id) || null,
    safra_id: Number(d.safra_id) || null,
    talhao_id: Number(d.talhao_id) || null,
    motorista_nome: txt(d.motorista_nome).toUpperCase(),
    motorista_cpf: soDigitos(d.motorista_cpf),
    motorista_cnh: soDigitos(d.motorista_cnh),
    motorista_cnh_categoria: CATEGORIAS_CNH.includes(txt(d.motorista_cnh_categoria, 5).toUpperCase()) ? txt(d.motorista_cnh_categoria, 5).toUpperCase() : null,
    placa: placaLimpa(d.placa),
    veiculo_marca_modelo: txt(d.veiculo_marca_modelo).toUpperCase() || null,
    observacao: txt(d.observacao, 2000) || null,
  };
  const erros = [];
  if (!r.fazenda_id) erros.push('Escolha a fazenda.');
  if (!r.safra_id) erros.push('Escolha a safra.');
  if (!r.talhao_id) erros.push('Escolha o talhão.');
  if (r.motorista_nome.length < 3) erros.push('Informe o nome do motorista.');
  if (!cpfValido(r.motorista_cpf)) erros.push(r.motorista_cpf ? 'CPF do motorista inválido (confira os números).' : 'Informe o CPF do motorista.');
  if (!cnhValida(r.motorista_cnh)) erros.push(r.motorista_cnh ? 'Número da CNH inválido (são 11 números).' : 'Informe o número da CNH.');
  if (!placaValida(r.placa)) erros.push(r.placa ? 'Placa inválida (ABC1234 ou ABC1D23).' : 'Informe a placa do caminhão.');
  return { dados: r, erros };
}

/**
 * As duas pesagens do romaneio (peso inicial e final, em kg), sem presumir a ordem: o caminhão pode pesar vazio e
 * depois cheio (entra vazio, carrega na lavoura) ou cheio e depois vazio (descarrega). O maior é o bruto, o menor a
 * tara, e o líquido é a diferença. Com uma pesagem só, o líquido fica em aberto.
 * pesagens: [{ peso, capturado_em }] na ordem em que foram feitas.
 */
function calcularPesos(pesagens = []) {
  const v = pesagens.filter((p) => Number(p?.peso) > 0).slice(0, 2);
  if (v.length < 2) return { bruto: null, tara: null, liquido: null, sequencia: null, completo: false, pesagens: v.length };
  const [p1, p2] = v.map((p) => Number(p.peso));
  const bruto = Math.max(p1, p2);
  const tara = Math.min(p1, p2);
  return { bruto, tara, liquido: bruto - tara, sequencia: p1 <= p2 ? 'vazio_cheio' : 'cheio_vazio', completo: true, pesagens: 2 };
}

/** Peso da balança em kg (inteiro; aceita "15.320" ou "15320 kg"). Fora de 500–99.999 kg: inválido (null). */
function pesoValido(v) {
  const n = Number(String(v ?? '').replace(/[^\d]/g, ''));
  return Number.isFinite(n) && n >= 500 && n <= 99999 ? n : null;
}

/** Data/hora da pesagem: ISO válido, não no futuro (tolera 15 min de relógio) nem com mais de 30 dias. */
function pesadoEmValido(v, agora = Date.now()) {
  const t = Date.parse(String(v || ''));
  if (!Number.isFinite(t) || t > agora + 15 * 60000 || t < agora - 30 * 86400000) return null;
  return new Date(t).toISOString();
}

/**
 * Variedade pelo nome do talhão: o que vem depois de "Pivô 01" ("Pivô 01 IPRO OLIMPO" → "IPRO OLIMPO"). Na Faz. Prata o
 * talhão leva o nome da variedade; o plantio da SSCrop pode trazer a cobertura (milheto, aveia) no lugar. Sem esse padrão: null.
 */
function variedadeDoTalhao(nome) {
  const m = String(nome ?? '').trim().match(/^(?:piv[oô]|talh[aã]o|t)\s*\.?\s*\d+[a-z]?\s*[-–·:]?\s+(.+)$/i);
  return m ? txt(m[1]) : null;
}

/** CNPJ com os dígitos verificadores certos. */
function cnpjValido(v) {
  const c = soDigitos(v);
  if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
  const dv = (base) => { let soma = 0; let peso = base.length - 7; for (const n of base) { soma += Number(n) * peso; peso = peso === 2 ? 9 : peso - 1; } const r = soma % 11; return r < 2 ? 0 : 11 - r; };
  return dv(c.slice(0, 12)) === Number(c[12]) && dv(c.slice(0, 13)) === Number(c[13]);
}
const documentoFmt = (v) => { const c = soDigitos(v); return c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : cpfFmt(c); };

/** Transportadora: nome obrigatório; CNPJ (ou CPF, se for autônomo) opcional, mas válido se vier. */
function validarTransportadora(d = {}) {
  const r = { id: d.id ? String(d.id) : null, nome: txt(d.nome).toUpperCase(), documento: soDigitos(d.documento) || null, telefone: txt(d.telefone, 30) || null,
    contato: txt(d.contato) || null, ativo: d.ativo === false || d.ativo === 0 || d.ativo === '0' ? 0 : 1 };
  const erros = [];
  if (r.nome.length < 2) erros.push('Informe o nome da transportadora.');
  if (r.documento && !(r.documento.length === 14 ? cnpjValido(r.documento) : r.documento.length === 11 && cpfValido(r.documento))) erros.push('CNPJ (ou CPF) inválido: confira os números.');
  return { dados: r, erros };
}

/** Caminhão: placa obrigatória e válida; placas do reboque (carreta, bitrem) separadas por vírgula. */
function validarCaminhao(d = {}) {
  const reboques = String(d.placas_reboque || '').split(/[,;\s]+/).map(placaLimpa).filter(Boolean);
  const ano = soDigitos(d.ano).slice(0, 4);
  const r = { id: d.id ? String(d.id) : null, placa: placaLimpa(d.placa), placas_reboque: reboques.join(', ') || null, transportadora_id: d.transportadora_id ? String(d.transportadora_id) : null,
    marca_modelo: txt(d.marca_modelo).toUpperCase() || null, ano: ano || null, cor: txt(d.cor, 40).toUpperCase() || null, tipo: txt(d.tipo, 60) || null,
    ativo: d.ativo === false || d.ativo === 0 || d.ativo === '0' ? 0 : 1 };
  const erros = [];
  if (!placaValida(r.placa)) erros.push(r.placa ? 'Placa inválida (ABC1234 ou ABC1D23).' : 'Informe a placa.');
  const ruim = reboques.find((x) => !placaValida(x));
  if (ruim) erros.push(`Placa do reboque inválida: ${ruim}.`);
  if (ano && (ano.length !== 4 || Number(ano) < 1960 || Number(ano) > new Date().getFullYear() + 1)) erros.push('Ano inválido.');
  return { dados: r, erros };
}

/** Nome do talhão sem a variedade: "Pivô 01 IPRO OLIMPO" → "Pivô 01" (a variedade vai no campo dela). Sem o padrão: o nome. */
function talhaoCurto(nome) {
  const t = txt(nome);
  const m = t.match(/^((?:piv[oô]|talh[aã]o|t)\s*\.?\s*\d+[a-z]?)\s*[-–·:]?\s+.+$/i);
  return m ? m[1] : t;
}

module.exports = { talhaoCurto, cnpjValido, documentoFmt, validarTransportadora, validarCaminhao, variedadeDoTalhao, pesoValido, pesadoEmValido, cpfValido, cpfFmt, placaLimpa, placaValida, placaFmt, cnhValida, numeroFmt, validarRomaneio, calcularPesos, soDigitos, CATEGORIAS_CNH };
