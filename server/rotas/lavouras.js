'use strict';
/** Rotas da tela Lavouras: filtros, plantio, produtividade, gestão à vista e apontamento da colheita. */

const { montarLavouras } = require('../lavouras');
const { filtrosPadrao } = require('../padrao');
const { montarProdutividade } = require('../produtividade');
const { montarColheita } = require('../colheita');

function rotasLavouras(router, { repo, cfg, classificar, rota, podeFecharTalhao, podeVerLavouras = () => true }) {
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
    });
  }));

  // Andamento da colheita do talhão. Body: { "area_colhida": 12.5 | null, "concluido": true | false }
  router.post('/talhoes/:id/colheita', rota(async (req, res) => {
    if (!(await podeFecharTalhao(req.sscropUsuario))) return res.status(403).json({ error: 'Sem permissão para informar a colheita.' });
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0 || !(await repo.talhaoExiste(id))) return res.status(404).json({ error: 'Talhão não encontrado.' });
    const { area_colhida: area, concluido } = req.body || {};
    if (typeof concluido !== 'boolean') return res.status(400).json({ error: 'Informe "concluido": true ou false.' });
    if (area != null && !(typeof area === 'number' && Number.isFinite(area) && area >= 0 && area <= 100000)) {
      return res.status(400).json({ error: 'Área colhida inválida.' });
    }
    await repo.gravarColheitaTalhao(id, { areaColhida: area, concluido }, req.sscropUsuario);
    return res.json({ ok: true, talhao_id: id, area_colhida: area ?? null, concluido });
  }));
}

module.exports = { rotasLavouras };
