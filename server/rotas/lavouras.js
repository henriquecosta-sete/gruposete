'use strict';
/** Rotas da tela Lavouras: filtros, plantio, produtividade, gestão à vista e apontamento da colheita. */

const { montarLavouras } = require('../lavouras');
const { filtrosPadrao } = require('../padrao');
const { montarProdutividade } = require('../produtividade');
const { montarColheita } = require('../colheita');

function rotasLavouras(router, { repo, cfg, classificar, rota, podeFecharTalhao, podeVerLavouras = () => true, podeAdministrar = () => false }) {
  const veLavouras = async (req, res) => {
    if (await podeVerLavouras(req.sscropUsuario)) return true;
    res.status(403).json({ error: 'Sem permissão para ver as lavouras.' });
    return false;
  };
  const unidades = { pesoSaca: cfg.pesoSaca, pesoArroba: cfg.pesoArroba };
  const filtrosDe = (req, extra = {}) => {
    const { safra_id: safraId, fazenda_id: fazendaId, cultura_id: culturaId, inativos } = req.query;
    return { safraId, fazendaId, culturaId, incluirInativos: inativos === '1', culturasIgnorar: cfg.culturasIgnorar, ...extra };
  };

  router.get('/filtros', rota(async (req, res) => {
    if (!(await veLavouras(req, res))) return;
    const f = await repo.filtros({ culturasIgnorar: cfg.culturasIgnorar });
    res.json({ ...f, padrao: await padraoIds(f) });
  }));

  async function padraoIds(f) {
    const { safra, fazenda, cultura } = await filtrosPadrao({ repo, cfg, classificar }, f);
    return { safra_id: safra?.id ?? null, fazenda_id: fazenda?.id ?? null, cultura_id: cultura?.id ?? null };
  }

  router.get('/lavouras', rota(async (req, res) => {
    if (!(await veLavouras(req, res))) return;
    const dados = await repo.dadosLavouras(filtrosDe(req));
    res.json(montarLavouras(dados.talhoes, dados.plantios, { classificar }));
  }));

  router.get('/produtividade', rota(async (req, res) => {
    if (!(await veLavouras(req, res))) return;
    const dados = await repo.dadosLavouras(filtrosDe(req, { incluirColheitas: true }));
    const { lavouras } = montarLavouras(dados.talhoes, dados.plantios, { classificar });
    res.json(montarProdutividade(lavouras, dados.colheitas, unidades));
  }));

  // Também ?variedade=<nome>, ?talhao=<id> ou ?pivo=<nome curto>&pivo_fazenda=<fazenda>: filtros da gestão à vista
  // (clique na variedade ou no pivô).
  router.get('/colheita', rota(async (req, res) => {
    if (!(await veLavouras(req, res))) return;
    const dados = await repo.dadosLavouras(filtrosDe(req, { incluirColheitas: true }));
    const { lavouras } = montarLavouras(dados.talhoes, dados.plantios, { classificar });
    const { talhoes } = montarProdutividade(lavouras, dados.colheitas, unidades);
    res.json({
      ...montarColheita(talhoes, await repo.colheitaTalhoes(), {
        ...unidades,
        variedade: String(req.query.variedade || '').slice(0, 255) || null,
        talhao: /^\d+$/.test(String(req.query.talhao || '')) ? Number(req.query.talhao) : null,
        pivo: String(req.query.pivo || '').slice(0, 255) || null,
        pivoFazenda: String(req.query.pivo_fazenda || '').slice(0, 255) || null,
      }),
      pode_fechar: Boolean(await podeFecharTalhao(req.sscropUsuario)),
      pode_reabrir: Boolean(await podeAdministrar(req.sscropUsuario)),
    });
  }));

  // Concluir ou reabrir a colheita do talhão. Body: { "concluido": true | false }. A área colhida não vem daqui: é a soma
  // dos apontamentos diários (sem apontamentos, fica a área já gravada). Reabrir um talhão colhido: só o administrador.
  router.post('/talhoes/:id/colheita', rota(async (req, res) => {
    if (!(await podeFecharTalhao(req.sscropUsuario))) return res.status(403).json({ error: 'Sem permissão para informar a colheita.' });
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0 || !(await repo.talhaoExiste(id))) return res.status(404).json({ error: 'Talhão não encontrado.' });
    const { concluido } = req.body || {};
    if (typeof concluido !== 'boolean') return res.status(400).json({ error: 'Informe "concluido": true ou false.' });
    const atual = await repo.colheitaDoTalhao(id);
    if (atual.concluido && !concluido && !(await podeAdministrar(req.sscropUsuario))) {
      return res.status(403).json({ error: 'Talhão colhido: só o administrador reabre.' });
    }
    const apont = await repo.apontamentosTalhao(id);
    const area = apont.length ? Math.round(apont.reduce((s, x) => s + x.area, 0) * 10000) / 10000 : atual.area_colhida;
    await repo.gravarColheitaTalhao(id, { areaColhida: area, concluido }, req.sscropUsuario);
    return res.json({ ok: true, talhao_id: id, area_colhida: area ?? null, concluido });
  }));

  // Apontamento diário da área colhida: GET lista; POST { data: 'AAAA-MM-DD', area: 12.5, area_talhao? } inclui;
  // DELETE /:apontamento exclui. A área colhida do talhão passa a ser a soma.
  const talhaoParaApontar = async (req, res) => {
    if (!(await podeFecharTalhao(req.sscropUsuario))) { res.status(403).json({ error: 'Sem permissão para apontar a colheita.' }); return null; }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0 || !(await repo.talhaoExiste(id))) { res.status(404).json({ error: 'Talhão não encontrado.' }); return null; }
    return id;
  };
  // Talhão colhido não recebe nem perde apontamento: o administrador reabre antes.
  const fechadoParaApontar = async (id, res) => {
    if (!(await repo.colheitaDoTalhao(id)).concluido) return false;
    res.status(409).json({ error: 'Talhão colhido: para lançar ou excluir apontamento, o administrador precisa reabrir.' });
    return true;
  };
  const areaTalhaoDe = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  router.get('/talhoes/:id/apontamentos', rota(async (req, res) => {
    const id = await talhaoParaApontar(req, res);
    if (id == null) return undefined;
    const lista = await repo.apontamentosTalhao(id);
    return res.json({ apontamentos: lista, total: Math.round(lista.reduce((s, x) => s + x.area, 0) * 10000) / 10000 });
  }));
  router.post('/talhoes/:id/apontamentos', rota(async (req, res) => {
    const id = await talhaoParaApontar(req, res);
    if (id == null) return undefined;
    if (await fechadoParaApontar(id, res)) return undefined;
    const { data, area, area_talhao: areaTalhao } = req.body || {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || '')) || Number.isNaN(Date.parse(`${data}T12:00:00Z`))) return res.status(400).json({ error: 'Informe a data da colheita.' });
    if (data > new Date(Date.now() + 86400000).toISOString().slice(0, 10)) return res.status(400).json({ error: 'A data da colheita não pode ser no futuro.' });
    if (!(typeof area === 'number' && Number.isFinite(area) && area > 0 && area <= 100000)) return res.status(400).json({ error: 'Informe os hectares colhidos (maior que zero).' });
    return res.json(await repo.incluirApontamento(id, { data, area, areaTalhao: areaTalhaoDe(areaTalhao) }, req.sscropUsuario));
  }));
  router.delete('/talhoes/:id/apontamentos/:apontamento', rota(async (req, res) => {
    const id = await talhaoParaApontar(req, res);
    if (id == null) return undefined;
    if (await fechadoParaApontar(id, res)) return undefined;
    return res.json(await repo.excluirApontamento(id, String(req.params.apontamento).slice(0, 40), { areaTalhao: areaTalhaoDe(Number(req.query.area_talhao)) }, req.sscropUsuario));
  }));
}

module.exports = { rotasLavouras };
