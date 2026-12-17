'use strict';
/**
 * Cliente da API SSCrop (https://app.sscrop.com/api/v1).
 *
 * - Limites da API: 3/s e 60/min no geral; nas rotas /reports, também 1 a cada 5 s.
 * - Cada requisição reserva um horário: no mínimo `intervaloMs` (1,1 s) de qualquer outra e, nos relatórios,
 *   `intervaloRelatorioMs` (5,2 s) do relatório anterior. Assim um cadastro pode passar enquanto um relatório espera
 *   a vez (as cargas rodam em paralelo) sem passar de 55 requisições por minuto.
 * - 429: espera o Retry-After e tenta de novo. 5xx/rede: tenta de novo com espera crescente.
 * - Token JWT: login automático, renovado antes de vencer e refeito uma vez em caso de 401.
 * - O token e a senha nunca vão para os logs.
 */

class ErroSscrop extends Error {
  constructor(mensagem, { status, reason, corpo } = {}) {
    super(mensagem);
    this.name = 'ErroSscrop';
    this.status = status;
    this.reason = reason;
    this.corpo = corpo;
  }
}

const dormir = (ms) => new Promise((resolver) => setTimeout(resolver, Math.max(0, ms)));

/** Monta a query string. `filters` vira filters[chave]=valor; arrays viram chave[]=valor. */
function montarQuery(params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v == null || v === '') continue;
    if (k === 'filters' && typeof v === 'object') {
      for (const [fk, fv] of Object.entries(v)) {
        if (fv != null && fv !== '') qs.append(`filters[${fk}]`, String(fv));
      }
    } else if (Array.isArray(v)) {
      for (const item of v) qs.append(`${k}[]`, String(item));
    } else {
      qs.append(k, String(v));
    }
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

function criarClienteSscrop(opcoes = {}) {
  const {
    url = 'https://app.sscrop.com',
    email,
    senha,
    fetch: fetchFn = globalThis.fetch,
    esperar = dormir,
    agora = () => Date.now(),
    intervaloMs = 1100,
    intervaloRelatorioMs = 5200,
    timeoutMs = 60000,
    logger = console,
  } = opcoes;
  if (!email || !senha) throw new Error('[sscrop] informe SSCROP_EMAIL e SSCROP_SENHA (usuário com perfil API).');
  if (typeof fetchFn !== 'function') throw new Error('[sscrop] fetch indisponível: use Node 18 ou mais novo.');
  const base = String(url).replace(/\/+$/, '');

  const reservas = []; // horários já reservados (ms), em ordem
  let ultimaRelatorio = -Infinity;
  let token = null;
  let tokenExpira = 0;
  let logando = null;
  const stats = { requisicoes: 0, esperas429: 0 };

  /** Primeiro horário a partir de `base` que fica a `intervaloMs` de todas as reservas. */
  function reservar(base) {
    const t0 = agora();
    while (reservas.length && reservas[0] < t0 - intervaloMs) reservas.shift();
    let alvo = Math.max(base, t0);
    for (const r of reservas) {
      if (r <= alvo - intervaloMs) continue;
      if (r >= alvo + intervaloMs) break;
      alvo = r + intervaloMs;
    }
    reservas.push(alvo);
    reservas.sort((x, y) => x - y);
    return alvo;
  }

  async function respeitarLimite(relatorio) {
    let alvo;
    if (relatorio) {
      alvo = reservar(ultimaRelatorio + intervaloRelatorioMs);
      ultimaRelatorio = alvo;
    } else {
      alvo = reservar(-Infinity);
    }
    const t = agora();
    if (alvo > t) await esperar(alvo - t);
    // Se a espera atrasou, a vez do próximo relatório conta a partir do envio real.
    if (relatorio) ultimaRelatorio = Math.max(ultimaRelatorio, agora());
  }

  // Um login por vez, mesmo com requisições em paralelo.
  function garantirToken() {
    if (token && agora() < tokenExpira) return Promise.resolve();
    if (!logando) logando = login().finally(() => { logando = null; });
    return logando;
  }

  async function login() {
    const dados = await http('POST', '/api/v1/auth/login', {
      corpo: { user: { email, password: senha } },
      autenticado: false,
    });
    if (!dados || !dados.access_token) throw new ErroSscrop('[sscrop] o login não devolveu access_token.');
    token = dados.access_token;
    const expiraEmS = Number(dados.expires_in) || 3600;
    tokenExpira = agora() + Math.max(60, expiraEmS - 600) * 1000; // renova 10 min antes
  }

  // Chamada HTTP crua, com limite de frequência, novas tentativas e token.
  async function http(metodo, caminho, { corpo, relatorio = false, autenticado = true, binario = false } = {}) {
    let tentativa = 0;
    let relogou = false;
    for (;;) {
      tentativa += 1;
      if (autenticado) await garantirToken();
      await respeitarLimite(relatorio);
      stats.requisicoes += 1;

      const headers = { Accept: binario ? '*/*' : 'application/json' };
      if (corpo !== undefined) headers['Content-Type'] = 'application/json';
      if (autenticado) headers.Authorization = `Bearer ${token}`;

      let resp;
      try {
        resp = await fetchFn(base + caminho, {
          method: metodo,
          headers,
          body: corpo === undefined ? undefined : JSON.stringify(corpo),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        if (tentativa >= 4) throw new ErroSscrop(`[sscrop] falha de rede em ${metodo} ${caminho}: ${e.message}`);
        await esperar(2000 * 2 ** (tentativa - 1));
        continue;
      }

      if (resp.status === 401 && autenticado && !relogou) {
        relogou = true;
        token = null;
        continue;
      }
      if (resp.status === 429) {
        stats.esperas429 += 1;
        if (tentativa >= 8) throw new ErroSscrop(`[sscrop] ${metodo} ${caminho}: limite de requisições excedido repetidamente.`, { status: 429 });
        const retryAfter = Number(resp.headers.get('retry-after'));
        const segundos = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 10;
        logger.warn?.(`[sscrop] 429 em ${caminho}; aguardando ${segundos}s.`);
        await esperar(segundos * 1000 + 250);
        continue;
      }
      if (resp.status >= 500) {
        if (tentativa >= 4) throw new ErroSscrop(`[sscrop] ${metodo} ${caminho} → ${resp.status} (servidor).`, { status: resp.status });
        await esperar(2000 * 2 ** (tentativa - 1));
        continue;
      }

      // arquivo (PDF da nota): devolve os bytes como vieram
      if (binario && resp.ok) return { conteudo: Buffer.from(await resp.arrayBuffer()), tipo: resp.headers.get('content-type') || 'application/octet-stream' };
      const texto = await resp.text();
      let dados = null;
      try {
        dados = texto ? JSON.parse(texto) : null;
      } catch {
        dados = texto;
      }
      if (!resp.ok) {
        const objeto = dados && typeof dados === 'object' && !Array.isArray(dados) ? dados : null;
        const detalhe = Array.isArray(dados)
          ? dados.join('; ')
          : (objeto && (objeto.message || objeto.error || objeto.detail)) || String(texto).slice(0, 300);
        throw new ErroSscrop(`[sscrop] ${metodo} ${caminho} → ${resp.status}: ${detalhe}`, {
          status: resp.status,
          reason: objeto ? objeto.reason : undefined,
          corpo: dados,
        });
      }
      return dados;
    }
  }

  /** GET em /api/v1<caminho>. Rotas /reports seguem automaticamente o limite de 1 a cada 5 s. */
  function get(caminho, params = {}, { relatorio } = {}) {
    const ehRelatorio = relatorio ?? caminho.startsWith('/reports/');
    return http('GET', `/api/v1${caminho}${montarQuery(params)}`, { relatorio: ehRelatorio });
  }

  /**
   * Percorre as páginas (parâmetro `page`) até vir uma página vazia.
   * Se uma página repetir a anterior, o endpoint ignora `page`: para ali, sem duplicar.
   * Lança erro se passar de `maxPaginas` (a carga fica incompleta e nada é marcado como excluído).
   */
  /** Baixa um arquivo de /api/v1<caminho> (ex.: o PDF da NF-e): → { conteudo: Buffer, tipo }. */
  function baixar(caminho) {
    return http('GET', `/api/v1${caminho}`, { binario: true });
  }

  async function* paginar(caminho, { params = {}, chave = (r) => r.id, maxPaginas = 5000 } = {}) {
    let assinaturaAnterior = null;
    for (let pagina = 1; pagina <= maxPaginas; pagina += 1) {
      const dados = await get(caminho, { ...params, page: pagina });
      if (!Array.isArray(dados)) throw new ErroSscrop(`[sscrop] ${caminho} não devolveu uma lista.`);
      if (dados.length === 0) return;
      const assinatura = dados.map((r) => String(chave(r))).join(',');
      if (assinatura === assinaturaAnterior) {
        logger.warn?.(`[sscrop] ${caminho}: a página ${pagina} repetiu a anterior; o endpoint parece ignorar "page".`);
        return;
      }
      assinaturaAnterior = assinatura;
      yield dados;
    }
    throw new ErroSscrop(`[sscrop] ${caminho}: passou de ${maxPaginas} páginas.`);
  }

  async function listarTudo(caminho, opcoesPaginacao) {
    const tudo = [];
    for await (const pagina of paginar(caminho, opcoesPaginacao)) tudo.push(...pagina);
    return tudo;
  }

  return { get, baixar, paginar, listarTudo, stats };
}

module.exports = { criarClienteSscrop, montarQuery, ErroSscrop };
