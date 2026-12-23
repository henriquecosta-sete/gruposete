'use strict';
/**
 * Regras do fluxo de compras (sem banco): etapas, papéis, mapa de cotações com a sugestão, pedidos por fornecedor,
 * alçada de aprovação e a sugestão da nota fiscal de cada pedido.
 */

const arred = (v, casas = 2) => { const f = 10 ** casas; return Math.round((Number(v) || 0) * f) / f; };

const PAPEIS = {
  solicitante: 'Solicitante',
  aprovador: 'Aprova solicitações',
  comprador: 'Comprador',
  gestor_compras: 'Gestor de compras (troca o comprador)',
  aprovador_pedido: 'Aprova pedidos (alçada)',
  almoxarife: 'Almoxarife (recebe e envia)',
  // telas do portal com dados da SSCrop (site publicado: api/index.js)
  lavouras: 'Lavouras (ver e apontar a colheita)',
  comercial: 'Comercial (contratos)',
  financeiro: 'Financeiro (compras e financeiro)',
  suprimentos: 'Suprimentos (fluxo de compras)',
  admin: 'Administrador',
};
/** Papéis do fluxo de compras: quem tem algum deles vê a tela Suprimentos (e quem tem só o papel 'suprimentos', para consultar). */
const PAPEIS_SUPRIMENTOS = ['solicitante', 'aprovador', 'comprador', 'gestor_compras', 'aprovador_pedido', 'almoxarife', 'admin'];
/** Como a solicitação aprovada chega ao comprador: pela categoria dos itens ou para quem abrir a cotação primeiro. */
const MODOS_DISTRIBUICAO = { primeiro: 'Quem abrir a cotação primeiro', categoria: 'Pela categoria dos itens' };
const PRIORIDADES = { baixa: 'Baixa', normal: 'Normal', alta: 'Alta', urgente: 'Urgente' };
/** Prioridades que se escolhem numa solicitação nova (baixa e alta ficam só para mostrar as antigas). */
const PRIORIDADES_ESCOLHA = ['normal', 'urgente'];
// serviço: só itens da categoria Serviços da SSCrop, na máquina (com o horímetro); não tem cotação nem recebimento
const TIPOS = { aplicacao: 'Aplicação direta', estoque: 'Estoque', servico: 'Serviço' };

/**
 * Etapas do painel do fluxo, na ordem. Cada solicitação fica em uma etapa, pelo status dela e dos pedidos.
 */
const ETAPAS = [
  { id: 'rascunho', titulo: 'Rascunho' },
  { id: 'aprovacao', titulo: 'Aprovação da solicitação' },
  { id: 'cotar', titulo: 'Aguardando cotação' },
  { id: 'servico', titulo: 'Serviço · aguardando pedido' },
  { id: 'cotacao', titulo: 'Em cotação' },
  { id: 'mapa', titulo: 'Mapa de cotações' },
  { id: 'aprovacao_pedido', titulo: 'Aprovação do pedido' },
  { id: 'concluida', titulo: 'Concluída' },
];

// --- perfis de acesso: cada perfil é uma tabela tela × ação (ver, incluir, editar, excluir); o usuário tem um ou
// mais perfis (vale a soma). Administrador vê e faz tudo. Quem aprova não entra aqui: é o vínculo do cadastro + alçada.
const ACOES = { ver: 'Ver', incluir: 'Incluir', editar: 'Editar', excluir: 'Excluir' };
/** Telas/partes e as ações que fazem sentido em cada uma (as outras aparecem como "—" na tabela do perfil). */
const RECURSOS = {
  solicitacoes: { nome: 'Solicitações (quadro do fluxo)', acoes: ['ver', 'incluir', 'editar', 'excluir'],
    ajuda: 'Incluir: abrir solicitação. Editar e excluir: rascunho ou reprovada da própria pessoa (o administrador, qualquer uma).' },
  cotacao: { nome: 'Cotação, mapa e pedidos (comprador)', acoes: ['editar'], ajuda: 'Abre a cotação, lança as propostas, escolhe no mapa e gera os pedidos.' },
  troca_comprador: { nome: 'Trocar o comprador da solicitação', acoes: ['editar'] },
  rejeitar_aprovada: { nome: 'Rejeitar solicitação já aprovada', acoes: ['editar'],
    ajuda: 'Devolve a solicitação aprovada ao rascunho de quem pediu (com o motivo), até gerar pedido; a cotação aberta é descartada.' },
  // cancelar pedido aprovado (da solicitação ou direto): só o administrador
  pedido_direto: { nome: 'Pedido direto', acoes: ['incluir', 'editar'], ajuda: 'Incluir: lançar pedido direto. Editar: acertar o destino (estoque ou máquina). Cancelar pedido aprovado: só o administrador.' },
  pedidos_aprovados: { nome: 'Pedidos aprovados · NF', acoes: ['ver', 'editar'], ajuda: 'Editar: vincular e retirar a nota fiscal. Cancelar pedido aprovado: só o administrador.' },
  painel_compras: { nome: 'Painel de compras', acoes: ['ver'],
    ajuda: 'Gestão à vista das compras: valores, compras fora dos compradores, concorrência, economia, desempenho dos compradores e fornecedores.' },
  // recebimento: duas partes separadas (no CD e na fazenda), para pedido com solicitação e pedido direto
  recebimento_cd: { nome: 'Recebimento no CD e envio', acoes: ['ver', 'incluir', 'excluir'],
    ajuda: 'Ver: a aba Recebimento e envio. Incluir: receber no CD, montar e enviar o romaneio e informar entrega direto na fazenda. Excluir: cancelar envio. Pedido com solicitação e pedido direto.' },
  recebimento_fazenda: { nome: 'Recebimento na fazenda', acoes: ['ver', 'incluir'],
    ajuda: 'Ver: a aba Recebimento e envio. Incluir: confirmar o recebimento na fazenda (entrega direta ou chegada do romaneio); recebe o alerta do romaneio. Pedido com solicitação e pedido direto.' },
  lavouras: { nome: 'Lavouras', acoes: ['ver', 'editar'], ajuda: 'Editar: apontar a colheita e fechar talhão.' },
  romaneios: { nome: 'Romaneios de carregamento (Lavouras)', acoes: ['ver', 'incluir', 'editar', 'excluir'],
    ajuda: 'Ver: a lista, o documento, as fotos da CNH e do CRLV e o CPF. Incluir: emitir romaneio. Editar: apontar o talhão efetivo e corrigir dados (com motivo). Excluir: cancelar (com motivo).' },
  contratos: { nome: 'Contratos', acoes: ['ver'] },
  compras: { nome: 'Compras', acoes: ['ver'] },
  financeiro: { nome: 'Financeiro', acoes: ['ver', 'editar'], ajuda: 'Editar: reclassificar a safra.' },
  auditoria: { nome: 'Auditoria', acoes: ['ver', 'editar'], ajuda: 'Recebimentos de insumos × notas fiscais do fornecedor. Editar: marcar nota como "não é insumo" (fica registrado quem e por quê).' },
  sincronizacao: { nome: 'Sincronizar com a SSCrop', acoes: ['editar'], ajuda: 'Editar: mostra o botão "Sincronizar agora" no alto das telas (atualiza produtos, cadastros, notas, financeiro...).' },
};
/** Partes que fazem parte da tela Suprimentos (qualquer uma delas abre a tela). */
const RECURSOS_SUPRIMENTOS = ['solicitacoes', 'cotacao', 'troca_comprador', 'rejeitar_aprovada', 'pedido_direto', 'pedidos_aprovados', 'painel_compras', 'recebimento_cd', 'recebimento_fazenda'];
const TODAS_PERMISSOES = Object.entries(RECURSOS).flatMap(([r, x]) => x.acoes.map((a) => `${r}.${a}`));
/**
 * Recebimento: a linha antiga "Recebimento e envio" (recebimento.ver/incluir/editar/excluir) virou duas. Os perfis
 * gravados com as marcas antigas valem como as novas (sem mexer no banco), e as regras do servidor seguem perguntando
 * pelas chaves internas recebimento.* (incluir = no CD; editar = na fazenda; excluir = cancelar envio).
 */
const ANTIGA_PARA_NOVA = { 'recebimento.ver': ['recebimento_cd.ver'], 'recebimento.incluir': ['recebimento_cd.incluir'],
  'recebimento.excluir': ['recebimento_cd.excluir'], 'recebimento.editar': ['recebimento_fazenda.ver', 'recebimento_fazenda.incluir'] };
const NOVA_PARA_INTERNA = { 'recebimento_cd.ver': ['recebimento.ver'], 'recebimento_fazenda.ver': ['recebimento.ver'],
  'recebimento_cd.incluir': ['recebimento.ver', 'recebimento.incluir'], 'recebimento_cd.excluir': ['recebimento.excluir'],
  'recebimento_fazenda.incluir': ['recebimento.ver', 'recebimento.editar'] };
const expandirPermissoes = (lst) => {
  const s = new Set(lst);
  for (const x of [...s]) (ANTIGA_PARA_NOVA[x] || []).forEach((y) => s.add(y));
  for (const x of [...s]) (NOVA_PARA_INTERNA[x] || []).forEach((y) => s.add(y));
  return s;
};
/**
 * Perfis criados na primeira vez (um por papel antigo, com o que cada papel já fazia) e o que vale para quem ainda não
 * tem perfil (cadastro antigo: papéis). Depois o administrador edita, cria outros e marca nos usuários.
 */
const SUP_VER = ['solicitacoes.ver', 'pedidos_aprovados.ver', 'recebimento_cd.ver'];
const SOL_TUDO = ['solicitacoes.ver', 'solicitacoes.incluir', 'solicitacoes.editar', 'solicitacoes.excluir'];
const PERFIS_PADRAO = {
  solicitante: { nome: 'Solicitante', permissoes: [...SOL_TUDO, 'pedidos_aprovados.ver', 'recebimento_cd.ver'] },
  aprovador: { nome: 'Aprovador de solicitações', permissoes: SUP_VER },
  aprovador_pedido: { nome: 'Aprovador de pedidos', permissoes: SUP_VER },
  comprador: { nome: 'Comprador', permissoes: [...SOL_TUDO, 'cotacao.editar', 'pedido_direto.incluir', 'pedido_direto.editar',
    'pedidos_aprovados.ver', 'pedidos_aprovados.editar', 'recebimento_cd.ver', 'recebimento_cd.incluir'] },
  gestor_compras: { nome: 'Gestor de compras', permissoes: [...SUP_VER, 'troca_comprador.editar'] },
  // almoxarife: confirma o recebimento na fazenda e acompanha o fluxo todo (não recebe no CD nem monta romaneio)
  almoxarife: { nome: 'Almoxarife', permissoes: [...SUP_VER, 'recebimento_fazenda.ver', 'recebimento_fazenda.incluir'] },
  suprimentos: { nome: 'Consulta de suprimentos', permissoes: SUP_VER },
  lavouras: { nome: 'Lavouras', permissoes: ['lavouras.ver', 'lavouras.editar'] },
  comercial: { nome: 'Comercial', permissoes: ['contratos.ver'] },
  financeiro: { nome: 'Financeiro', permissoes: ['compras.ver', 'financeiro.ver', 'financeiro.editar'] },
};
/** As regras do fluxo perguntam por papéis (comprador, almoxarife...): cada um vem de uma permissão do perfil. */
const PAPEL_DA_PERMISSAO = { solicitante: 'solicitacoes.incluir', comprador: 'cotacao.editar', gestor_compras: 'troca_comprador.editar',
  almoxarife: 'recebimento.editar', lavouras: 'lavouras.ver', comercial: 'contratos.ver', financeiro: 'financeiro.ver', suprimentos: 'solicitacoes.ver' };
const lista = (t) => String(t || '').split(',').map((x) => x.trim()).filter(Boolean);
/** Papéis gravados no cadastro. Com perfil (perfis não nulo), deles só vale o administrador. */
const papeisCadastro = (u) => {
  const p = lista(u && u.papeis);
  return u && u.perfis != null ? p.filter((x) => x === 'admin') : p;
};
/** Permissões (recurso.ação) do usuário: as dos perfis (repo: u.permissoes) ou, sem perfil, as dos papéis antigos. */
const permissoesDe = (u) => {
  if (!u) return new Set();
  if (lista(u.papeis).includes('admin')) return expandirPermissoes(TODAS_PERMISSOES);
  if (u.perfis != null) return expandirPermissoes(lista(u.permissoes));
  return expandirPermissoes(lista(u.papeis).flatMap((p) => PERFIS_PADRAO[p]?.permissoes || []));
};
/** O usuário pode fazer `acao` em `recurso`? (administrador: sempre) */
const pode = (u, recurso, acao) => permissoesDe(u).has(`${recurso}.${acao}`);
/** Papéis do usuário para as regras do fluxo: os do cadastro + os que vêm das permissões dos perfis. */
const papeisDe = (u) => {
  const p = new Set(papeisCadastro(u));
  const perm = permissoesDe(u);
  for (const [papel, permissao] of Object.entries(PAPEL_DA_PERMISSAO)) if (perm.has(permissao)) p.add(papel);
  return p;
};
const tem = (u, papel) => { const p = papeisDe(u); return p.has(papel) || p.has('admin'); };
/** Vê a tela Suprimentos: qualquer parte dela no perfil (ou papel do fluxo, no cadastro antigo). */
const veSuprimentos = (u) => {
  const perm = permissoesDe(u);
  if (RECURSOS_SUPRIMENTOS.some((r) => RECURSOS[r].acoes.some((a) => perm.has(`${r}.${a}`)))) return true;
  const p = papeisDe(u);
  return p.has('suprimentos') || PAPEIS_SUPRIMENTOS.some((x) => p.has(x));
};
/** Lista de permissões válidas (descarta o que não existe na tabela). */
const permissoesValidas = (lst) => [...expandirPermissoes([].concat(lst || []).flatMap((x) => String(x).split(',')).map((x) => x.trim()))]
  .filter((x) => TODAS_PERMISSOES.includes(x)).join(',');

/** Etapa da solicitação no painel, pelo status dela, da cotação e dos pedidos. */
function etapaDe(sol, cotacao, pedidos = []) {
  if (sol.status === 'rascunho') return 'rascunho';
  if (sol.status === 'em_aprovacao') return 'aprovacao';
  if (sol.status === 'reprovada' || sol.status === 'cancelada') return null;
  // serviço: aprovado, espera o serviço ser feito e o pedido ser lançado (sem cotação); depois, como os outros
  if (sol.tipo === 'servico') {
    const ativosS = pedidos.filter((p) => !['reprovado', 'cancelado'].includes(p.status));
    if (!ativosS.length) return 'servico';
    return ativosS.some((p) => p.status === 'em_aprovacao') ? 'aprovacao_pedido' : 'concluida';
  }
  if (!cotacao) return 'cotar';
  const ativos = pedidos.filter((p) => !['reprovado', 'cancelado'].includes(p.status));
  if (!ativos.length) return cotacao.status === 'aberta' ? 'cotacao' : 'mapa';
  if (ativos.some((p) => p.status === 'em_aprovacao')) return 'aprovacao_pedido';
  // pedidos aprovados: o fluxo termina aqui; a nota fiscal é anexada à parte (lista de pedidos aprovados)
  return 'concluida';
}

/**
 * Mapa de cotações. itens: [{ ordem, descricao, quantidade, ... }]; fornecedores: [{ id, nome, moeda, valor_frete,
 * prazo_entrega_dias, respondeu }]; precos: [{ fornecedor_id, ordem, preco_unitario, quantidade, escolhido }];
 * dolar: R$ por US$ (para comparar propostas em moedas diferentes).
 * → { linhas: [{ item, ofertas: [{ fornecedor_id, preco, preco_brl, total_brl, menor }], menor_id }],
 *     fornecedores: [{ ...f, total, total_brl, itens_cotados, cobre_todos }], sugestao: { por_item: Map(ordem → fornecedor_id),
 *     total_brl, unico: { fornecedor_id, total_brl } | null, economia_brl } }
 */
/** O que a proposta soma além dos itens, na moeda dela: frete menos o desconto. */
const extrasProposta = (f) => (Number(f?.valor_frete) || 0) - (Number(f?.valor_desconto) || 0);

function montarMapa(todosItens, fornecedores, precos, { dolar = null } = {}) {
  // item fora da compra (não autorizado pela direção, retirado ou recotado): sai das linhas, dos totais e da sugestão
  const itens = todosItens.filter((it) => !it.situacao);
  const fora = todosItens.filter((it) => it.situacao).map((it) => ({ ordem: it.ordem, descricao: it.descricao, quantidade: it.quantidade, unidade: it.unidade,
    situacao: it.situacao, motivo: it.situacao_motivo || null }));
  const fator = (f) => (f.moeda === 'US$' ? Number(dolar) || 0 : 1);
  const resp = fornecedores.filter((f) => f.respondeu);
  const preco = new Map(precos.filter((p) => Number(p.preco_unitario) > 0).map((p) => [`${p.fornecedor_id}|${p.ordem}`, p]));
  // o fornecedor avisou que não tem o item (diferente de não ter respondido o preço)
  const naoTem = new Set(precos.filter((p) => p.situacao === 'nao_tem').map((p) => `${p.fornecedor_id}|${p.ordem}`));
  const linhas = itens.map((it) => {
    const ofertas = resp.map((f) => {
      const p = preco.get(`${f.id}|${it.ordem}`);
      if (!p || !fator(f)) return null;
      const pu = Number(p.preco_unitario);
      // preço cheio (antes do desconto do item): só informa; a comparação é pelo líquido
      const cheio = Number(p.preco_cheio) > pu ? Number(p.preco_cheio) : null;
      return { fornecedor_id: f.id, preco: pu, preco_cheio: cheio, desconto_pct: cheio ? arred((1 - pu / cheio) * 100, 2) : null,
        desconto_brl: cheio ? arred((cheio - pu) * fator(f) * Number(it.quantidade)) : 0, preco_brl: pu * fator(f), total_brl: pu * fator(f) * Number(it.quantidade),
        marca: p.marca || null, escolhido: Boolean(Number(p.escolhido)), similar: p.situacao === 'similar' };
    }).filter(Boolean);
    // menor preço; empate: menor prazo de entrega
    const prazo = (id) => { const f = resp.find((x) => x.id === id); return f && f.prazo_entrega_dias != null ? Number(f.prazo_entrega_dias) : 9999; };
    const melhor = [...ofertas].sort((a, b) => a.preco_brl - b.preco_brl || prazo(a.fornecedor_id) - prazo(b.fornecedor_id))[0] || null;
    for (const o of ofertas) o.menor = Boolean(melhor && o.fornecedor_id === melhor.fornecedor_id);
    return { item: it, ofertas, menor_id: melhor ? melhor.fornecedor_id : null, nao_tem: resp.filter((f) => naoTem.has(`${f.id}|${it.ordem}`)).map((f) => f.id) };
  });
  const fsMapa = resp.map((f) => {
    const minhas = linhas.map((l) => l.ofertas.find((o) => o.fornecedor_id === f.id)).filter(Boolean);
    const total = minhas.reduce((t, o) => t + o.preco * Number((linhas.find((l) => l.ofertas.includes(o)) || {}).item.quantidade || 0), 0);
    const frete = extrasProposta(f); // frete − desconto
    const totalBrl = (total + frete) * fator(f);
    // total equalizado: os itens que este fornecedor não cotou entram pelo menor preço dos outros, para comparar
    // propostas com o mesmo conjunto de itens (sem isso, quem cota menos itens parece mais barato)
    const faltando = linhas.filter((l) => !l.ofertas.some((o) => o.fornecedor_id === f.id));
    const semNinguem = faltando.filter((l) => !l.ofertas.length).length;
    const complemento = faltando.reduce((t, l) => t + (l.ofertas.length ? Math.min(...l.ofertas.map((o) => o.total_brl)) : 0), 0);
    const descItens = minhas.reduce((t, o) => t + (o.preco_cheio ? (o.preco_cheio - o.preco) * Number((linhas.find((l) => l.ofertas.includes(o)) || {}).item.quantidade || 0) : 0), 0);
    return { ...f, total: arred(total + frete), total_brl: arred(totalBrl), itens_cotados: minhas.length, desconto_itens: arred(descItens),
      cobre_todos: minhas.length === itens.length && itens.length > 0, menores: linhas.filter((l) => l.menor_id === f.id).length,
      faltando: faltando.length, total_equalizado_brl: faltando.length ? arred(totalBrl + complemento) : null, equalizado_incompleto: semNinguem };
  });
  // sugestão por item (o menor de cada item) e a melhor proposta de um fornecedor só (cobre todos os itens)
  const porItem = new Map(linhas.filter((l) => l.menor_id).map((l) => [l.item.ordem, l.menor_id]));
  const vencedores = [...new Set(porItem.values())];
  const fretes = vencedores.reduce((t, id) => { const f = fsMapa.find((x) => x.id === id); return t + extrasProposta(f) * fator(f); }, 0);
  const totalPorItem = linhas.reduce((t, l) => t + (l.ofertas.find((o) => o.menor) || { total_brl: 0 }).total_brl, 0) + fretes;
  const unicos = fsMapa.filter((f) => f.cobre_todos).sort((a, b) => a.total_brl - b.total_brl);
  const unico = unicos[0] ? { fornecedor_id: unicos[0].id, total_brl: unicos[0].total_brl } : null;
  return {
    linhas,
    fora,
    fornecedores: fsMapa,
    sugestao: { por_item: porItem, total_brl: arred(totalPorItem), fornecedores: vencedores.length, unico,
      economia_brl: unico ? arred(unico.total_brl - totalPorItem) : null },
    sem_cotacao: linhas.filter((l) => !l.ofertas.length).map((l) => l.item.ordem),
  };
}

/**
 * Comprador da solicitação pela categoria dos itens (modo "categoria"): a categoria com mais itens (empate: a do
 * primeiro item) e o comprador dela, se ativo. itens: [{ ordem, item_id }]; categoriaDe: Map(item_id → categoria_id);
 * regras: [{ categoria_id, usuario_id }]; compradores: ids ativos com papel de comprador. → usuario_id ou null (fila livre).
 */
function compradorPorCategoria(itens, categoriaDe, regras, compradores) {
  const cont = new Map(); const primeiro = new Map();
  for (const it of [...itens].sort((a, b) => a.ordem - b.ordem)) {
    const c = categoriaDe.get(Number(it.item_id));
    if (c == null) continue;
    cont.set(c, (cont.get(c) || 0) + 1);
    if (!primeiro.has(c)) primeiro.set(c, it.ordem);
  }
  const ordem = [...cont.keys()].sort((a, b) => cont.get(b) - cont.get(a) || primeiro.get(a) - primeiro.get(b));
  const ativos = new Set(compradores);
  for (const c of ordem) {
    const r = regras.find((x) => Number(x.categoria_id) === c);
    if (r && ativos.has(r.usuario_id)) return r.usuario_id;
  }
  return null;
}

/**
 * O usuário mexe na compra (cotação, mapa) desta solicitação? Precisa do papel de comprador e a solicitação ser
 * dele, estar sem comprador (fila livre: quem abrir primeiro assume) ou ele ser gestor de compras/administrador.
 */
function compradorPode(u, compradorId) {
  if (!tem(u, 'comprador')) return false;
  return !compradorId || compradorId === u.id || tem(u, 'gestor_compras');
}

// --- vínculo dos itens da cotação do fornecedor (PDF) com os itens da solicitação
const PARADAS = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E', 'COM', 'PARA', 'P', 'C', 'EM', 'A', 'O']);
const normTxt = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const normCod = (t) => String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const palavrasDesc = (t) => normTxt(t).split(' ').filter((w) => w && !PARADAS.has(w));
/** Chave do fornecedor no de-para: a raiz do CNPJ (8 dígitos) ou o nome. */
function chaveFornecedor(f) {
  const d = String((f && f.documento) || '').replace(/\D/g, '');
  return d.length >= 8 ? `cnpj:${d.slice(0, 8)}` : `nome:${normTxt(f && f.nome)}`;
}
/** Parecença de duas descrições (0 a 1): palavras iguais, ou uma começando a outra (descrição cortada: RESFRIAME). */
function parecenca(a, b) {
  const A = palavrasDesc(a); const B = palavrasDesc(b);
  if (!A.length || !B.length) return 0;
  const usadas = new Set();
  let soma = 0;
  for (const w of A) {
    let melhor = 0; let kM = -1;
    B.forEach((v, k) => {
      if (usadas.has(k)) return;
      const n = w === v ? 1 : (Math.min(w.length, v.length) >= 4 && (w.startsWith(v) || v.startsWith(w))) ? 0.9 : 0;
      if (n > melhor) { melhor = n; kM = k; }
    });
    if (kM >= 0) { usadas.add(kM); soma += melhor; }
  }
  return (2 * soma) / (A.length + B.length);
}
/**
 * Pedido direto: o produto da SSCrop de cada linha da nota, pelo de-para já feito com este fornecedor (código dele ou,
 * sem código, a descrição igual). → [item_id | null] na ordem das linhas.
 */
function produtosPeloDepara(linhas, depara = []) {
  return linhas.map((l) => {
    const d = depara.find((x) => x.item_id && (x.codigo_fornecedor && l.codigo ? normCod(x.codigo_fornecedor) === normCod(l.codigo)
      : !x.codigo_fornecedor && normTxt(x.descricao_fornecedor) === normTxt(l.descricao)));
    return d ? Number(d.item_id) : null;
  });
}
/**
 * Liga cada item da solicitação a uma linha da cotação do fornecedor. Ordem de confiança: o de-para salvo do
 * fornecedor, o código (o número de peça na descrição, no código ou na observação do nosso item) e a descrição.
 * nossos: [{ ordem, item_id, codigo, descricao, observacao, quantidade, unidade }]; linhas: [{ codigo, descricao,
 * quantidade, unidade }]; depara: [{ codigo_fornecedor, descricao_fornecedor, item_id, descricao_item }].
 * → { [ordem]: { linha: índice, como: 'depara'|'codigo'|'automatico'|'sugestao', nota } } (sem vínculo: fora).
 * 'sugestao' é para conferir: a descrição parece, mas não o bastante para ligar sozinho.
 */
function vincularItens(nossos, linhas, depara = []) {
  const r = {};
  const livres = new Set(linhas.map((_, k) => k));
  const ligar = (ordem, k, como, nota) => { r[ordem] = { linha: k, como, nota: nota || null }; livres.delete(k); };
  const doItem = (it, d) => (d.item_id ? Number(d.item_id) === Number(it.item_id) : normTxt(d.descricao_item) === normTxt(it.descricao));
  const daLinha = (l, d) => (d.codigo_fornecedor && l.codigo ? normCod(d.codigo_fornecedor) === normCod(l.codigo) : normTxt(d.descricao_fornecedor) === normTxt(l.descricao));
  // 1) de-para já feito com este fornecedor
  for (const it of nossos) {
    const d = depara.find((x) => doItem(it, x));
    if (!d) continue;
    const k = [...livres].find((j) => daLinha(linhas[j], d));
    if (k != null) ligar(it.ordem, k, 'depara');
  }
  // 2) código do fornecedor no nosso item (código, descrição ou observação)
  for (const it of nossos.filter((x) => !r[x.ordem])) {
    const nossosCod = new Set([normCod(it.codigo), ...normTxt(`${it.descricao} ${it.observacao || ''}`).split(' ').filter((w) => /\d/.test(w) && w.length >= 4).map(normCod)].filter(Boolean));
    const k = [...livres].find((j) => linhas[j].codigo && nossosCod.has(normCod(linhas[j].codigo)));
    if (k != null) ligar(it.ordem, k, 'codigo');
  }
  // 3) descrição parecida (com quantidade e unidade iguais como desempate), o par mais parecido primeiro
  const pares = [];
  for (const it of nossos.filter((x) => !r[x.ordem])) {
    for (const k of livres) {
      const l = linhas[k];
      const base = parecenca(it.descricao, l.descricao);
      if (base <= 0) continue;
      let n = base;
      if (l.quantidade != null && Math.abs(Number(l.quantidade) - Number(it.quantidade)) < 0.0001) n += 0.1;
      if (l.unidade && it.unidade && normTxt(l.unidade) === normTxt(it.unidade)) n += 0.05;
      pares.push({ ordem: it.ordem, k, n, base });
    }
  }
  pares.sort((a, b) => b.n - a.n);
  for (const p of pares) {
    if (r[p.ordem] || !livres.has(p.k) || p.n < 0.4) continue;
    // liga sozinho só com a descrição bem parecida; quantidade e unidade só desempatam
    ligar(p.ordem, p.k, p.base >= 0.75 ? 'automatico' : 'sugestao');
  }
  // quantidade diferente: avisa (o preço é unitário, mas vale conferir)
  for (const it of nossos) {
    const v = r[it.ordem]; const l = v && linhas[v.linha];
    if (!l) continue;
    const f = fatorEmbalagem(it, l);
    if (f !== 1) v.nota = `embalagem ${conteudoEmbalagem(l.descricao).txt}: preço dividido por ${String(f).replace('.', ',')} (por ${it.unidade}); ${String(arred(Number(it.quantidade) / f, 2)).replace('.', ',')} embalagem(ns)`;
    else if (l.quantidade != null && Math.abs(Number(l.quantidade) - Number(it.quantidade)) >= 0.0001) v.nota = `o fornecedor cotou ${l.quantidade} ${l.unidade || ''}`.trim();
  }
  return r;
}

// --- embalagem: pedimos em litro/kg e o fornecedor cota o balde, galão, caixa ("AMBRA 10W40 (1X20L)")
const MEDIDAS = { L: ['L', 1], LT: ['L', 1], LTS: ['L', 1], LITRO: ['L', 1], LITROS: ['L', 1], ML: ['L', 0.001],
  KG: ['KG', 1], KGS: ['KG', 1], QUILO: ['KG', 1], G: ['KG', 0.001], GR: ['KG', 0.001], GRAMA: ['KG', 0.001], GRAMAS: ['KG', 0.001] };
/** Unidade de medida → [base, quanto vale na base] (L, ML → L; KG, G → KG) ou null. */
const medida = (u) => MEDIDAS[normTxt(u).replace(/[^A-Z]/g, '')] || null;
/** Conteúdo da embalagem pela descrição: "(1X20L)", "4 X 5 LT", "BALDE 20L", "500ML" → { qtd (na base), base, txt } ou null. */
function conteudoEmbalagem(descricao) {
  const t = String(descricao || '').toUpperCase().replace(/(\d),(\d)/g, '$1.$2');
  const U = '(LITROS?|LTS?|L|ML|KGS?|GRAMAS?|GR|G)(?![A-Z])';
  let n = 1; let v; let u; let txt;
  let m = t.match(new RegExp(`(\\d+)\\s*X\\s*(\\d+(?:\\.\\d+)?)\\s*${U}`));
  if (m) { n = Number(m[1]); v = Number(m[2]); u = m[3]; txt = m[0]; } else {
    m = t.match(new RegExp(`(?:^|[^\\dA-Z.])(\\d+(?:\\.\\d+)?)\\s*${U}`));
    if (!m) return null;
    v = Number(m[1]); u = m[2]; txt = m[0].replace(/^[^\d]/, '');
  }
  const md = medida(u);
  if (!md || !(v > 0) || !(n > 0)) return null;
  return { qtd: n * v * md[1], base: md[0], txt: txt.replace(/\s+/g, '').replace('.', ',') };
}
/**
 * Quantas unidades nossas vêm em uma unidade cotada pelo fornecedor (pedimos 100 L, ele cota o balde de 20 L → 20);
 * 1 quando não há conversão: nossa unidade não é medida, a descrição não diz o conteúdo, ele já cotou na mesma medida
 * ou cotou a mesma quantidade que pedimos (aí o preço é por litro/kg).
 */
function fatorEmbalagem(nosso, linha) {
  const mn = medida(nosso?.unidade);
  if (!mn || !linha) return 1;
  const ml = medida(linha.unidade);
  if (ml && ml[0] === mn[0]) return 1;
  const c = conteudoEmbalagem(linha.descricao);
  if (!c || c.base !== mn[0]) return 1;
  if (linha.quantidade != null && Number(nosso.quantidade) > 1 && Math.abs(Number(linha.quantidade) - Number(nosso.quantidade)) < 1e-4) return 1;
  const f = arred(c.qtd / mn[1], 6);
  return f > 0 ? f : 1;
}
/** Para a tela: { ordem: { índice da linha: { fator, txt } } } só onde há conversão. */
function fatoresEmbalagem(nossos, linhas) {
  const r = {};
  for (const it of nossos) {
    linhas.forEach((l, k) => {
      const f = fatorEmbalagem(it, l);
      if (f !== 1) (r[it.ordem] = r[it.ordem] || {})[k] = { fator: f, txt: conteudoEmbalagem(l.descricao).txt };
    });
  }
  return r;
}

/** Pedidos a gerar pelas escolhas: Map(fornecedor_id → [{ item, preco_unitario, marca }]). */
function agruparEscolhas(itens, precos) {
  const r = new Map();
  for (const p of precos.filter((x) => Number(x.escolhido) && Number(x.preco_unitario) > 0)) {
    const it = itens.find((i) => i.ordem === p.ordem);
    if (!it) continue;
    if (!r.has(p.fornecedor_id)) r.set(p.fornecedor_id, []);
    r.get(p.fornecedor_id).push({ item: it, preco_unitario: Number(p.preco_unitario), preco_cheio: Number(p.preco_cheio) > Number(p.preco_unitario) ? Number(p.preco_cheio) : null, marca: p.marca || null });
  }
  return r;
}

/** O usuário aprova pedido deste valor (R$)? Precisa do papel e de alçada ≥ valor (alçada vazia: sem limite). */
function podeAprovarPedido(u, valorBrl) {
  if (!u) return false;
  const p = papeisDe(u);
  if (p.has('admin') && (u.alcada == null || u.alcada === '')) return true;
  if (!p.has('aprovador_pedido') && !p.has('admin')) return false;
  return u.alcada == null || u.alcada === '' || Number(u.alcada) >= Number(valorBrl) - 0.005;
}

// --- fluxo de aprovação por vínculo (usuário: aprovador_sol_id, aprovador_ped_id, superior_id, alcada)
const semLimite = (u) => u.alcada == null || u.alcada === '';
/** Superior ativo de `u` (pula inativos; null no topo). porId: Map id → usuário. */
function superiorAtivo(u, porId) {
  const vistos = new Set([u.id]);
  let s = u.superior_id ? porId.get(u.superior_id) : null;
  while (s && !vistos.has(s.id) && Number(s.ativo) === 0) { vistos.add(s.id); s = s.superior_id ? porId.get(s.superior_id) : null; }
  return s && !vistos.has(s.id) ? s : null;
}
/**
 * Depois de `quem` aprovar o pedido de `valorBrl`, de quem é a vez: o superior se o valor passa da alçada dele;
 * null = aprovação final (alçada cobre, alçada vazia = sem limite, ou é o topo da cadeia: o topo aprova qualquer valor).
 */
function proximoAprovador(quem, valorBrl, porId) {
  if (!quem || semLimite(quem) || Number(quem.alcada) >= Number(valorBrl) - 0.005) return null;
  const s = superiorAtivo(quem, porId);
  return s ? s.id : null;
}
/** A cadeia inteira do pedido a partir de `primeiroId`: [ids] na ordem (para mostrar "com X · depois Y"). */
function cadeiaAprovacao(primeiroId, valorBrl, porId) {
  const ids = [];
  let u = primeiroId ? porId.get(primeiroId) : null;
  while (u && !ids.includes(u.id) && ids.length < 20) {
    ids.push(u.id);
    const prox = proximoAprovador(u, valorBrl, porId);
    u = prox ? porId.get(prox) : null;
  }
  return ids;
}
/** Pôr `superiorId` como superior de `id` fecha um ciclo (A → B → A)? */
function cicloSuperior(id, superiorId, porId) {
  const vistos = new Set();
  let s = superiorId;
  while (s && !vistos.has(s)) { if (s === id) return true; vistos.add(s); s = porId.get(s)?.superior_id || null; }
  return false;
}
/**
 * Quem aprova a solicitação: o aprovador vinculado ao solicitante (ou o administrador, no lugar dele). Sem vínculo
 * (solicitação enviada antes dos vínculos): qualquer aprovador, menos quem pediu (salvo administrador).
 */
function podeAprovarSolicitacao(u, solicitanteId, aprovadorId) {
  if (!u) return false;
  if (aprovadorId) return u.id === aprovadorId || tem(u, 'admin');
  return tem(u, 'aprovador') && (u.id !== solicitanteId || tem(u, 'admin'));
}
/** Quem aprova o pedido agora: o aprovador da vez (ou o administrador); sem a vez definida, a regra antiga da alçada. */
function podeAprovarPedidoAgora(u, p) {
  if (!u) return false;
  if (p.aprovador_atual_id) return u.id === p.aprovador_atual_id || tem(u, 'admin');
  return podeAprovarPedido(u, p.valor_brl);
}

/**
 * O que o usuário precisa fazer na solicitação (cartão do painel), ou null se não é com ele. Base das notificações
 * ("chegou uma etapa para você"): o sino do portal e "Minhas pendências". card: { etapa, status, solicitante_id,
 * pedidos: [{ status, valor_brl }] }. O rascunho não entra (é da própria pessoa, ainda não foi enviado).
 */
const comigo = (u, card) => tem(u, 'comprador') && (!card.comprador_id || card.comprador_id === u.id || papeisDe(u).has('admin'));
function acaoPara(u, card) {
  if (!u || !card) return null;
  const dono = card.solicitante_id === u.id;
  if (card.status === 'reprovada') return dono ? 'Corrigir e reenviar' : null;
  // aprovada e depois devolvida ao rascunho (rejeitar_aprovada): volta a ser pendência de quem pediu
  if (card.status === 'rascunho') return card.devolvida && dono ? 'Corrigir e reenviar' : null;
  switch (card.etapa) {
    case 'aprovacao':
      if (card.aprovador_sol_id) return card.aprovador_sol_id === u.id ? 'Aprovar a solicitação' : null;
      return tem(u, 'aprovador') && (!dono || tem(u, 'admin')) ? 'Aprovar a solicitação' : null;
    // a etapa de compra chega ao comprador da solicitação; sem comprador, a todos os compradores (fila livre)
    case 'cotar': return comigo(u, card) ? 'Abrir a cotação' : null;
    case 'servico': return comigo(u, card) ? 'Serviço feito? Lançar o pedido' : null;
    case 'cotacao': return comigo(u, card) ? 'Lançar as propostas' : null;
    case 'mapa': return comigo(u, card) ? 'Escolher e gerar os pedidos' : null;
    case 'aprovacao_pedido':
      return (card.pedidos || []).some((p) => p.status === 'em_aprovacao' && (p.aprovador_atual_id ? p.aprovador_atual_id === u.id : podeAprovarPedido(u, p.valor_brl)))
        ? 'Aprovar o pedido' : null;
    default: return null;
  }
}

/**
 * Dispositivo pelo User-Agent do navegador, para o histórico: "no celular (iPhone · Safari)", "no computador
 * (Windows · Edge)". Só o tipo de aparelho, sistema e navegador (nada que identifique a pessoa). '' se não der.
 */
function descreverDispositivo(ua) {
  const t = String(ua || '');
  if (!t) return '';
  let tipo = 'computador'; let sistema = '';
  if (/iPhone/.test(t)) { tipo = 'celular'; sistema = 'iPhone'; } else if (/iPad/.test(t)) { tipo = 'tablet'; sistema = 'iPad'; } else if (/Android/.test(t)) {
    tipo = /Mobile/.test(t) ? 'celular' : 'tablet'; sistema = 'Android';
  } else if (/Windows/.test(t)) sistema = 'Windows'; else if (/Macintosh|Mac OS X/.test(t)) sistema = 'Mac'; else if (/CrOS/.test(t)) sistema = 'Chromebook'; else if (/Linux/.test(t)) sistema = 'Linux';
  const nav = /Edg(A|iOS)?\//.test(t) ? 'Edge' : /OPR\//.test(t) ? 'Opera' : /SamsungBrowser/.test(t) ? 'Samsung Internet' : /CriOS|Chrome\//.test(t) ? 'Chrome'
    : /FxiOS|Firefox\//.test(t) ? 'Firefox' : /Safari\//.test(t) ? 'Safari' : '';
  if (!sistema && !nav) return ''; // não reconheceu: melhor não registrar do que chutar
  const det = [sistema, nav].filter(Boolean).join(' · ');
  return `no ${tipo}${det ? ` (${det})` : ''}`;
}
/** Acesso automático (robô, verificador de links, navegador sem tela): não aprova sozinho pelo link do e-mail. */
const pareceAutomatico = (ua) => !ua || /HeadlessChrome|PhantomJS|bot\b|bot\/|crawl|spider|preview|scan|Microsoft Office|ms-office|python|curl|wget|node-fetch|axios|Go-http|Java\/|okhttp|libwww/i.test(String(ua));

const raizDoc = (d) => String(d || '').replace(/\D/g, '').slice(0, 8);
// palavras de razão social que não identificam o fornecedor (LTDA, COMERCIO, MAQUINAS...)
const GENERICAS = new Set(['LTDA', 'LTD', 'SA', 'S/A', 'ME', 'EPP', 'EIRELI', 'CIA', 'COMERCIO', 'COMERCIAL', 'INDUSTRIA', 'SERVICOS', 'AGRICOLA', 'AGRICOLAS', 'MAQUINAS', 'EQUIPAMENTOS', 'DISTRIBUIDORA', 'PECAS', 'AGRO', 'AGROPECUARIA', 'BRASIL', 'IMPORTACAO', 'EXPORTACAO', 'TRANSPORTES', 'FILIAL', 'MATRIZ', 'DOS', 'DAS', 'POSTO']);
const palavras = (t) => new Set(String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length >= 3));
const palavrasNome = (t) => new Set([...palavras(t)].filter((w) => !GENERICAS.has(w)));

/**
 * Notas candidatas para o pedido: do mesmo fornecedor (CNPJ, raiz) ou nome parecido, emitidas a partir de 15 dias antes
 * do pedido. Pontua valor próximo e itens com descrição parecida. notas: [{ chave, fornecedor, fornecedor_doc, emissao,
 * valor_total, itens: [{ descricao, quantidade }] }] → ordenadas por pontuação (0 a 100).
 */
function sugerirNotas(pedido, itensPedido, notas) {
  const desde = pedido.criado_em ? new Date(new Date(pedido.criado_em).getTime() - 15 * 86400000).toISOString().slice(0, 10) : '0000';
  const raiz = raizDoc(pedido.documento);
  const nomeP = palavrasNome(pedido.fornecedor);
  const r = [];
  for (const n of notas) {
    if (n.emissao && n.emissao < desde) continue;
    // com CNPJ no pedido: só notas da mesma raiz de CNPJ; sem CNPJ: pelo nome (sem as palavras genéricas)
    const mesmoDoc = raiz && raizDoc(n.fornecedor_doc) === raiz;
    const nomeN = palavrasNome(n.fornecedor);
    const comuns = [...nomeP].filter((w) => nomeN.has(w)).length;
    if (raiz ? !mesmoDoc : comuns === 0) continue;
    let pts = mesmoDoc ? 50 : Math.min(30, comuns * 15);
    const vp = Number(pedido.valor_brl || pedido.valor_total) || 0; const vn = Number(n.valor_total) || 0;
    if (vp > 0 && vn > 0) pts += Math.max(0, 30 - (Math.abs(vn - vp) / vp) * 100);
    const its = n.itens || [];
    const bate = itensPedido.filter((ip) => { const a = palavras(ip.descricao); return its.some((ni) => [...palavras(ni.descricao)].filter((w) => a.has(w)).length >= 1); }).length;
    if (itensPedido.length) pts += (bate / itensPedido.length) * 20;
    r.push({ ...n, pontos: Math.round(Math.min(100, pts)), mesmo_doc: Boolean(mesmoDoc), itens_batem: bate });
  }
  return r.sort((a, b) => b.pontos - a.pontos || String(b.emissao).localeCompare(String(a.emissao)));
}

// --- fase 2: recebimento no almoxarifado e envio ao destino
const DIVERGENCIAS = { ok: 'Conforme', falta: 'Falta', avaria: 'Avaria', errado: 'Item errado', sobra: 'Sobra' };

/**
 * Saldos de cada item de um pedido: pedido, recebido (aceito no almoxarifado), enviado (em romaneio, em trânsito ou
 * entregue), entregue (o conferido na chegada), a receber, no CD (recebido e ainda não enviado) e dif_chegada
 * (enviado − conferido na chegada: falta/avaria no caminho; negativo = sobra).
 * itens: [{ ordem, quantidade }]; recebidos: [{ ordem, quantidade }]; enviados: [{ ordem, quantidade, entregue, quantidade_recebida }].
 * noDestino: o destino é o próprio almoxarifado (o recebimento já é a entrega).
 */
function saldosPedido(itens, recebidos = [], enviados = [], { noDestino = false } = {}) {
  const soma = (lista, ordem, f = () => true) => lista.filter((x) => Number(x.ordem) === Number(ordem) && f(x)).reduce((t, x) => t + Number(x.quantidade || 0), 0);
  return itens.map((it) => {
    const pedida = Number(it.quantidade) || 0;
    const recebida = soma(recebidos, it.ordem);
    // recebido direto na fazenda (pedido direto, ou fornecedor que entregou na fazenda): já está no destino, não passa pelo CD
    const naFazenda = soma(recebidos, it.ordem, (x) => noDestino || Boolean(Number(x.no_destino)));
    const chegou = (x) => Boolean(Number(x.entregue));
    const doItem = noDestino ? [] : enviados.filter((x) => Number(x.ordem) === Number(it.ordem));
    const saiuDoCd = doItem.reduce((t, x) => t + Number(x.quantidade || 0), 0);
    const enviada = naFazenda + saiuDoCd;
    // na chegada vale o conferido (quantidade_recebida); sem conferência, o que foi enviado
    const conferida = (x) => (x.quantidade_recebida == null ? Number(x.quantidade || 0) : Number(x.quantidade_recebida));
    const entregue = naFazenda + doItem.filter(chegou).reduce((t, x) => t + conferida(x), 0);
    const transito = doItem.filter((x) => !chegou(x)).reduce((t, x) => t + Number(x.quantidade || 0), 0);
    const difChegada = doItem.filter(chegou).reduce((t, x) => t + Number(x.quantidade || 0) - conferida(x), 0);
    return { ...it, pedida, recebida: arred(recebida, 4), recebida_fazenda: arred(naFazenda, 4), a_receber: arred(Math.max(0, pedida - recebida), 4), enviada: arred(enviada, 4),
      entregue: arred(entregue, 4), no_almox: arred(Math.max(0, recebida - naFazenda - saiuDoCd), 4), em_transito: arred(transito, 4), dif_chegada: arred(difChegada, 4) };
  });
}

/** Situação logística do pedido pelos saldos: a_receber | parcial | no_almox | em_transito | entregue. */
function situacaoLogistica(saldos) {
  const t = (k) => saldos.reduce((a, x) => a + x[k], 0);
  if (!saldos.length) return 'a_receber';
  if (t('recebida') <= 0) return 'a_receber';
  if (t('a_receber') > 0.00001 && t('no_almox') <= 0.00001 && t('em_transito') <= 0.00001) return 'parcial';
  if (t('no_almox') > 0.00001) return 'no_almox';
  if (t('em_transito') > 0.00001) return 'em_transito';
  return t('a_receber') > 0.00001 ? 'parcial' : 'entregue';
}

const numeroFmt = (tipo, n) => `${tipo}-${String(n).padStart(5, '0')}`;

/** Motivos prontos para reprovar pelo e-mail (um link para cada: reprova na hora, sem digitar). */
const MOTIVOS_REPROVACAO = {
  orcamento: 'Valor acima do orçamento',
  agora: 'Compra não necessária agora',
  estoque: 'Já tem no estoque',
  especificacao: 'Item ou especificação errada',
};

/** Ordens dos itens a recusar na aprovação: lista ou texto ("1,,3" do cartão do Outlook). Sem repetidos. */
function ordensRecusadas(v) {
  const lista = Array.isArray(v) ? v : String(v ?? '').split(/[,;\s]+/);
  return [...new Set(lista.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))];
}

module.exports = { produtosPeloDepara, ordensRecusadas, ACOES, RECURSOS, RECURSOS_SUPRIMENTOS, TODAS_PERMISSOES, PERFIS_PADRAO, permissoesDe, pode, permissoesValidas, semLimite, superiorAtivo, proximoAprovador, cadeiaAprovacao, cicloSuperior, podeAprovarSolicitacao, podeAprovarPedidoAgora, MOTIVOS_REPROVACAO, veSuprimentos, chaveFornecedor, parecenca, vincularItens, conteudoEmbalagem, fatorEmbalagem, fatoresEmbalagem, normTxt, normCod, MODOS_DISTRIBUICAO, compradorPode, compradorPorCategoria, acaoPara, descreverDispositivo, pareceAutomatico, DIVERGENCIAS, saldosPedido, situacaoLogistica, GENERICAS, palavrasNome, PAPEIS, PAPEIS_SUPRIMENTOS, PRIORIDADES, PRIORIDADES_ESCOLHA, TIPOS, ETAPAS, papeisDe, tem, etapaDe, montarMapa, extrasProposta, agruparEscolhas, podeAprovarPedido, sugerirNotas, numeroFmt, arred };
