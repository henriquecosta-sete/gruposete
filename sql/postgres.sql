-- Módulo SSCrop: tabelas no banco do portal (PostgreSQL 12+).
-- Rode uma vez. Todas as tabelas têm o prefixo sscrop_ e não tocam nas tabelas do portal.
-- Os ids são os mesmos da SSCrop. Datas são texto AAAA-MM-DD; marcas de tempo, ISO 8601 em UTC.
-- excluido_em: preenchido quando o registro deixa de vir da API (nada é apagado fisicamente).

CREATE TABLE IF NOT EXISTS sscrop_fazendas (
  id               BIGINT       PRIMARY KEY,
  nome             VARCHAR(255),
  cidade           VARCHAR(255),
  uf               VARCHAR(10),
  padrao           SMALLINT     NOT NULL DEFAULT 0,
  atualizado_api   VARCHAR(40),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);

CREATE TABLE IF NOT EXISTS sscrop_safras (
  id               BIGINT       PRIMARY KEY,
  nome             VARCHAR(255),
  data_inicial     VARCHAR(10),
  data_final       VARCHAR(10),
  padrao           SMALLINT     NOT NULL DEFAULT 0,
  encerrada        SMALLINT     NOT NULL DEFAULT 0,
  atualizado_api   VARCHAR(40),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);

-- "Atividade agrícola" na SSCrop (Soja, Milho...).
CREATE TABLE IF NOT EXISTS sscrop_culturas (
  id               BIGINT       PRIMARY KEY,
  nome             VARCHAR(255),
  unidade_base     VARCHAR(20),
  unidade_producao VARCHAR(20),
  forma_producao   VARCHAR(20),
  atualizado_api   VARCHAR(40),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);

-- "Cultivo por safra": fazenda × safra × cultura, com a área declarada.
CREATE TABLE IF NOT EXISTS sscrop_cultivos (
  id               BIGINT       PRIMARY KEY,
  fazenda_id       BIGINT,
  safra_id         BIGINT,
  cultura_id       BIGINT,
  apelido          VARCHAR(255),
  area             NUMERIC(18,4),
  ativo            SMALLINT     NOT NULL DEFAULT 1,
  participa_rateio SMALLINT     NOT NULL DEFAULT 0,
  atualizado_api   VARCHAR(40),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);
CREATE INDEX IF NOT EXISTS sscrop_cultivos_safra ON sscrop_cultivos (safra_id, fazenda_id, cultura_id);

-- Talhões. Na SSCrop o talhão pertence ao cultivo: o mesmo campo físico ganha um id novo a cada safra.
CREATE TABLE IF NOT EXISTS sscrop_talhoes (
  id               BIGINT       PRIMARY KEY,
  cultivo_id       BIGINT,
  nome             VARCHAR(255),
  area             NUMERIC(18,4),
  atualizado_api   VARCHAR(40),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);
CREATE INDEX IF NOT EXISTS sscrop_talhoes_cultivo ON sscrop_talhoes (cultivo_id);

-- Aplicações de semente por talhão (relatório agro_input_applications). A subcategoria é a variedade.
CREATE TABLE IF NOT EXISTS sscrop_plantios (
  chave            VARCHAR(64)  PRIMARY KEY,           -- <id da aplicação>-<id do talhão>
  aplicacao_id     BIGINT,
  servico_id       BIGINT,
  talhao_id        BIGINT,
  cultivo_id       BIGINT,
  safra_id         BIGINT,
  fazenda_id       BIGINT,
  cultura_id       BIGINT,
  insumo_id        BIGINT,
  categoria_id     BIGINT,
  categoria        VARCHAR(255),
  variedade_id     BIGINT,
  variedade        VARCHAR(255),
  tipo_servico     VARCHAR(255),
  numero_os        VARCHAR(60),
  data_inicial     VARCHAR(10),
  data_final       VARCHAR(10),
  concluido        SMALLINT     NOT NULL DEFAULT 0,
  area_aplicada    NUMERIC(18,4),
  quantidade       NUMERIC(18,4),
  unidade          VARCHAR(40),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);
CREATE INDEX IF NOT EXISTS sscrop_plantios_talhao ON sscrop_plantios (talhao_id);
CREATE INDEX IF NOT EXISTS sscrop_plantios_data ON sscrop_plantios (data_inicial);

-- Colheita: movimentos de produção que saem da lavoura (tipo 1: lavoura → cliente; 2: lavoura → estoque).
-- peso_liquido = peso_total - tara - descontos (umidade/impureza), em unidade (kg).
CREATE TABLE IF NOT EXISTS sscrop_colheitas (
  id                BIGINT       PRIMARY KEY,
  tipo              SMALLINT,
  data              VARCHAR(10),
  talhao_id         BIGINT,
  cultura_id        BIGINT,
  cultura           VARCHAR(255),
  peso_total        NUMERIC(18,4),
  tara              NUMERIC(18,4),
  descontos         NUMERIC(18,4),
  diferenca_pesagem NUMERIC(18,4),
  peso_liquido      NUMERIC(18,4),
  unidade           VARCHAR(20),
  forma_producao    VARCHAR(20),
  destino           VARCHAR(255),
  ticket            VARCHAR(60),
  documento         VARCHAR(60),
  placa             VARCHAR(20),
  sincronizado_em   VARCHAR(30),
  excluido_em       VARCHAR(30)
);
CREATE INDEX IF NOT EXISTS sscrop_colheitas_talhao ON sscrop_colheitas (talhao_id);

CREATE TABLE IF NOT EXISTS sscrop_execucoes (
  id               VARCHAR(36)  PRIMARY KEY,
  recurso          VARCHAR(40)  NOT NULL,
  iniciado_em      VARCHAR(30)  NOT NULL,
  finalizado_em    VARCHAR(30),
  status           VARCHAR(12)  NOT NULL,             -- rodando | ok | erro
  registros        INTEGER      NOT NULL DEFAULT 0,
  erro             TEXT
);
CREATE INDEX IF NOT EXISTS sscrop_execucoes_inicio ON sscrop_execucoes (iniciado_em);

-- Gestão à vista: talhões com a colheita encerrada, marcados pelo gestor no portal (não vem da SSCrop).
CREATE TABLE IF NOT EXISTS sscrop_talhoes_fechados (
  talhao_id        BIGINT       PRIMARY KEY,
  fechado_em       VARCHAR(30)  NOT NULL,
  fechado_por      VARCHAR(255)
);

-- Gestão à vista: área colhida informada pelo gestor em cada talhão (substitui o simples "fechado").
-- concluido = 1: colheita do talhão terminou (conta a área inteira). area_colhida: hectares já colhidos.
CREATE TABLE IF NOT EXISTS sscrop_talhoes_colheita (
  talhao_id        BIGINT        PRIMARY KEY,
  area_colhida     DECIMAL(18,4),
  concluido        SMALLINT      NOT NULL DEFAULT 0,
  atualizado_em    VARCHAR(30)   NOT NULL,
  atualizado_por   VARCHAR(255)
);
-- Talhões fechados na versão anterior passam a "concluído".
INSERT INTO sscrop_talhoes_colheita (talhao_id, area_colhida, concluido, atualizado_em, atualizado_por)
  SELECT talhao_id, NULL, 1, fechado_em, fechado_por FROM sscrop_talhoes_fechados
  ON CONFLICT (talhao_id) DO NOTHING;

-- Gestão à vista: apontamento diário da área colhida (data da colheita e hectares). Com apontamentos, a área colhida
-- do talhão (sscrop_talhoes_colheita.area_colhida) é a soma deles. observacao: 'informado antes' na área já digitada.
CREATE TABLE IF NOT EXISTS sscrop_talhoes_apontamentos (
  id               VARCHAR(40)   PRIMARY KEY,
  talhao_id        BIGINT        NOT NULL,
  data             VARCHAR(10)   NOT NULL,
  area             DECIMAL(18,4) NOT NULL,
  observacao       VARCHAR(255),
  criado_em        VARCHAR(30)   NOT NULL,
  criado_por       VARCHAR(255)
);
CREATE INDEX IF NOT EXISTS sscrop_talhoes_apontamentos_talhao ON sscrop_talhoes_apontamentos (talhao_id);

-- Contratos de venda (SSCrop /sale_contracts, ativos e finalizados). Quantidades em kg; valor na moeda da venda.
-- vencimentos/recebidos: listas JSON das parcelas da venda, na mesma ordem (null: venda à vista).
CREATE TABLE IF NOT EXISTS sscrop_contratos_venda (
  id                  BIGINT        PRIMARY KEY,
  venda_id            BIGINT,
  produto             VARCHAR(255),
  data_contrato       VARCHAR(10),
  fazenda             VARCHAR(255),
  safra               VARCHAR(255),
  documento           VARCHAR(120),
  cliente             VARCHAR(255),
  valor               NUMERIC(18,4),
  moeda               VARCHAR(10),
  quantidade_vendida  NUMERIC(18,4),
  quantidade_entregue NUMERIC(18,4),
  finalizado          SMALLINT      NOT NULL DEFAULT 0,
  vencimento          VARCHAR(10),
  vencimentos         TEXT,
  recebidos           TEXT,
  sincronizado_em     VARCHAR(30),
  excluido_em         VARCHAR(30)
);

-- Corretora dos contratos de venda: vem das observações da venda (SSCrop /debt_credits, módulo despesas e
-- receitas), escrita como "CORRETORA: BTG PACTUAL". Uma linha por receita (type_dc C); id = venda_id do contrato.
CREATE TABLE IF NOT EXISTS sscrop_vendas_corretora (
  id               BIGINT        PRIMARY KEY,
  corretora        VARCHAR(255),
  observacoes      TEXT,
  atualizado_api   VARCHAR(40),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);

-- Financeiro das vendas (SSCrop /debt_credits, parcelas da receita): id = venda_id do contrato. Baixado = parcelas pagas
-- (na moeda da venda: face_value; em R$: price_paid, o que entrou de fato); a receber = parcelas em aberto (moeda da venda).
CREATE TABLE IF NOT EXISTS sscrop_vendas_financeiro (
  id                 BIGINT        PRIMARY KEY,
  valor_lancado      NUMERIC(18,4),
  baixado            NUMERIC(18,4),
  baixado_brl        NUMERIC(18,4),
  a_receber          NUMERIC(18,4),
  parcelas           INTEGER,
  parcelas_baixadas  INTEGER,
  ultima_baixa       VARCHAR(10),
  atualizado_api     VARCHAR(40),
  sincronizado_em    VARCHAR(30),
  excluido_em        VARCHAR(30)
);

-- Notas fiscais de compra (receptor de notas da SSCrop): NF-e (/nfe_receiveds) e NFS-e tomadas (/nfse_receiveds).
-- chave: "nfe-<id>" ou "nfse-<id>". xml_status (só NF-e): null = XML ainda não baixado, ok, indisponivel (404 na SSCrop,
-- tenta de novo depois de 7 dias) ou vazio (XML sem itens).
CREATE TABLE IF NOT EXISTS sscrop_notas_compra (
  chave            VARCHAR(40)   PRIMARY KEY,
  tipo             VARCHAR(10)   NOT NULL,
  id_sscrop        BIGINT,
  numero           VARCHAR(20),
  serie            VARCHAR(10),
  chave_acesso     VARCHAR(60),
  emissao          VARCHAR(10),
  fornecedor       VARCHAR(255),
  fornecedor_doc   VARCHAR(20),
  destinatario     VARCHAR(255),
  destinatario_doc VARCHAR(20),
  valor_total      NUMERIC(18,4),
  status           VARCHAR(30),
  arquivada        SMALLINT      NOT NULL DEFAULT 0,
  xml_status       VARCHAR(15),
  xml_tentado_em   VARCHAR(30),
  atualizado_api   VARCHAR(40),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);
CREATE INDEX IF NOT EXISTS sscrop_notas_compra_emissao ON sscrop_notas_compra (emissao);

-- Itens das notas de compra (do XML da NF-e, ou da lista enquanto o XML não chega; NFS-e: um item). chave: "<nota>-<nº do item>".
CREATE TABLE IF NOT EXISTS sscrop_notas_itens (
  chave            VARCHAR(60)   PRIMARY KEY,
  nota_chave       VARCHAR(40)   NOT NULL,
  n_item           INTEGER,
  codigo           VARCHAR(60),
  descricao        VARCHAR(255),
  ncm              VARCHAR(12),
  cfop             VARCHAR(8),
  unidade          VARCHAR(12),
  quantidade       NUMERIC(18,4),
  valor_unitario   NUMERIC(18,6),
  valor_bruto      NUMERIC(18,4),
  desconto         NUMERIC(18,4),
  valor_total      NUMERIC(18,4),
  fonte            VARCHAR(10),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);
CREATE INDEX IF NOT EXISTS sscrop_notas_itens_nota ON sscrop_notas_itens (nota_chave);

-- Dólar para converter contratos em US$: ajuste do dólar futuro na B3 (um por vencimento) e a PTAX mais recente.
-- valor em R$ por US$ 1. referencia: dia da consulta (futuro) ou da cotação (PTAX).
CREATE TABLE IF NOT EXISTS sscrop_dolar (
  codigo           VARCHAR(10)   PRIMARY KEY,         -- DOLH27, DOLJ27... ou PTAX
  tipo             VARCHAR(10)   NOT NULL,            -- futuro | ptax
  vencimento       VARCHAR(10),
  valor            NUMERIC(18,6),
  referencia       VARCHAR(10),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);

-- Despesas lançadas na SSCrop a partir das notas recebidas (/debt_credits type_dc D com nfe_received_id ou
-- nfse_received_id): primeira fonte da classificação da tela Compras. nota_chave = "nfe-<id>" ou "nfse-<id>";
-- itens = JSON [{"tipo_id", "quantidade", "valor"}] (tipo = subcategoria; a categoria é o pai em sscrop_tipos_despesa).
CREATE TABLE IF NOT EXISTS sscrop_despesas_notas (
  id               BIGINT        PRIMARY KEY,
  nota_chave       VARCHAR(40)   NOT NULL,
  observacao       TEXT,
  itens            TEXT,
  atualizado_api   VARCHAR(40),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);
CREATE INDEX IF NOT EXISTS sscrop_despesas_notas_nota ON sscrop_despesas_notas (nota_chave);

-- Tipos de despesa da SSCrop (/debt_credit_types): categoria (sem pai) > subcategoria (tipo do item lançado).
CREATE TABLE IF NOT EXISTS sscrop_tipos_despesa (
  id               BIGINT        PRIMARY KEY,
  nome             VARCHAR(255),
  categoria_id     BIGINT,
  e_categoria      SMALLINT      NOT NULL DEFAULT 0,
  tipo_dc          VARCHAR(2),
  ativo            SMALLINT      NOT NULL DEFAULT 1,
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);

-- De/para da tela Compras (agrupamentos feitos à mão): descrição do item → categoria e subcategoria. Vale para todos
-- os itens com a mesma descrição (chave = sem acento, maiúscula, só letras e números) e passa na frente das outras fontes.
CREATE TABLE IF NOT EXISTS sscrop_compras_de_para (
  chave            VARCHAR(255)  PRIMARY KEY,
  descricao        VARCHAR(255),
  categoria        VARCHAR(255)  NOT NULL,
  grupo            VARCHAR(255)  NOT NULL,
  atualizado_em    VARCHAR(30)   NOT NULL,
  atualizado_por   VARCHAR(255)
);

-- Financeiro (tela Financeiro): todos os lançamentos da SSCrop (/debt_credits, despesas D e receitas C) e as parcelas,
-- com a baixa (data e valor pago, em R$), a conta bancária e a conciliação. itens = JSON [{"tipo_id","quantidade","valor"}].
CREATE TABLE IF NOT EXISTS sscrop_lancamentos (
  id               BIGINT        PRIMARY KEY,
  tipo_dc          VARCHAR(2),
  data             VARCHAR(10),
  fazenda_id       BIGINT,
  safra_id         BIGINT,
  pessoa_id        BIGINT,
  doc_tipo_id      BIGINT,
  doc_numero       VARCHAR(120),
  moeda_id         BIGINT,
  cotacao          NUMERIC(18,6),
  valor_itens      NUMERIC(18,4),
  nfe_id           BIGINT,
  nfse_id          BIGINT,
  forma_pagamento_id BIGINT,
  observacao       TEXT,
  itens            TEXT,
  atualizado_api   VARCHAR(40),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);
CREATE TABLE IF NOT EXISTS sscrop_lancamentos_parcelas (
  id               BIGINT        PRIMARY KEY,
  lancamento_id    BIGINT        NOT NULL,
  numero           VARCHAR(20),
  vencimento       VARCHAR(10),
  valor            NUMERIC(18,4),
  pago             SMALLINT      NOT NULL DEFAULT 0,
  data_baixa       VARCHAR(10),
  valor_pago       NUMERIC(18,4),
  conta_id         BIGINT,
  conciliado       SMALLINT      NOT NULL DEFAULT 0,
  data_conciliacao VARCHAR(10),
  forma_pagamento_id BIGINT,
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);
CREATE INDEX IF NOT EXISTS sscrop_lancamentos_parcelas_lanc ON sscrop_lancamentos_parcelas (lancamento_id);
CREATE INDEX IF NOT EXISTS sscrop_lancamentos_parcelas_baixa ON sscrop_lancamentos_parcelas (data_baixa);

-- Reclassificação de safra feita no portal (tela Financeiro), para ajustar depois na SSCrop: uma linha por parcela, com a
-- safra que está na SSCrop (original), a safra correta (nova), o motivo, quem e quando; a foto da parcela (documento,
-- pessoa, baixa, valor) mantém o relatório estável. ajustado_em: marcado quando o ajuste foi feito na SSCrop (ou a
-- sincronização encontrou o lançamento já na safra nova).
CREATE TABLE IF NOT EXISTS sscrop_financeiro_reclassificacoes (
  parcela_id         BIGINT        PRIMARY KEY,
  lancamento_id      BIGINT        NOT NULL,
  safra_original_id  BIGINT,
  safra_nova_id      BIGINT        NOT NULL,
  motivo             VARCHAR(500),
  documento          VARCHAR(255),
  pessoa             VARCHAR(255),
  data_baixa         VARCHAR(10),
  valor              NUMERIC(18,2),
  criado_em          VARCHAR(30)   NOT NULL,
  criado_por         VARCHAR(255),
  ajustado_em        VARCHAR(30),
  ajustado_por       VARCHAR(255)
);
CREATE INDEX IF NOT EXISTS sscrop_fin_reclass_lanc ON sscrop_financeiro_reclassificacoes (lancamento_id);
CREATE INDEX IF NOT EXISTS sscrop_fin_reclass_nova ON sscrop_financeiro_reclassificacoes (safra_nova_id);

-- Safra confirmada no portal (tela Financeiro): a safra do lançamento na SSCrop está certa, mesmo com a baixa fora do
-- período. Vale só enquanto o lançamento continuar nessa safra (safra_id); sai da lista de pendências e da contagem
-- de "fora do período". Quem e quando, para auditoria.
CREATE TABLE IF NOT EXISTS sscrop_financeiro_confirmacoes (
  parcela_id         BIGINT        PRIMARY KEY,
  lancamento_id      BIGINT        NOT NULL,
  safra_id           BIGINT,
  motivo             VARCHAR(500),
  data_baixa         VARCHAR(10),
  valor              NUMERIC(18,2),
  criado_em          VARCHAR(30)   NOT NULL,
  criado_por         VARCHAR(255)
);
CREATE INDEX IF NOT EXISTS sscrop_fin_conf_lanc ON sscrop_financeiro_confirmacoes (lancamento_id);

-- Cadastros do financeiro: contas bancárias (/bank_counts), pessoas (/people), tipos de documento (/doc_types) e formas
-- de pagamento (/payment_forms).
CREATE TABLE IF NOT EXISTS sscrop_contas_bancarias (
  id               BIGINT        PRIMARY KEY,
  nome             VARCHAR(255),
  banco            VARCHAR(20),
  agencia          VARCHAR(20),
  conta            VARCHAR(40),
  fazenda          VARCHAR(255),
  titular          VARCHAR(255),
  conciliada_ate   VARCHAR(10),
  ativa            SMALLINT      NOT NULL DEFAULT 1,
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);
CREATE TABLE IF NOT EXISTS sscrop_pessoas (
  id               BIGINT        PRIMARY KEY,
  nome             VARCHAR(255),
  documento        VARCHAR(40),
  tipo             VARCHAR(4),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);
CREATE TABLE IF NOT EXISTS sscrop_tipos_documento (
  id               BIGINT        PRIMARY KEY,
  nome             VARCHAR(255),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);
CREATE TABLE IF NOT EXISTS sscrop_formas_pagamento (
  id               BIGINT        PRIMARY KEY,
  nome             VARCHAR(255),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);

-- Gestão do algodão (tela Contratos): parâmetros da safra (produtividade padrão em @/ha de algodão em caroço e
-- rendimentos de pluma e de caroço, em %), produtividade estimada por talhão, mês planejado de entrega/recebimento de
-- cada contrato (simulação do casamento com as compras; não altera a SSCrop) e as compras fixadas (por mês).
CREATE TABLE IF NOT EXISTS sscrop_algodao_parametros (
  safra_id           BIGINT        PRIMARY KEY,
  produtividade      NUMERIC(10,2),
  rendimento_pluma   NUMERIC(6,2),
  rendimento_caroco  NUMERIC(6,2),
  peso_rolinho       NUMERIC(10,2),
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255)
);
CREATE TABLE IF NOT EXISTS sscrop_algodao_produtividade (
  talhao_id          BIGINT        PRIMARY KEY,
  safra_id           BIGINT,
  produtividade      NUMERIC(10,2) NOT NULL,
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255)
);
CREATE TABLE IF NOT EXISTS sscrop_contratos_mes (
  contrato_id        BIGINT        PRIMARY KEY,
  mes                VARCHAR(7)    NOT NULL,
  mes_original       VARCHAR(7),
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255)
);
CREATE TABLE IF NOT EXISTS sscrop_compras_fixadas (
  id                 VARCHAR(40)   PRIMARY KEY,
  safra_id           BIGINT        NOT NULL,
  fornecedor         VARCHAR(255)  NOT NULL,
  cultura            VARCHAR(60),
  mes                VARCHAR(7)    NOT NULL,
  moeda              VARCHAR(10)   NOT NULL,
  valor              NUMERIC(18,2) NOT NULL,
  cambio             NUMERIC(10,4),
  criado_em          VARCHAR(30),
  criado_por         VARCHAR(255)
);
-- cultura da compra (quem paga: algodão, soja...); vazia = Algodão
ALTER TABLE sscrop_compras_fixadas ADD COLUMN IF NOT EXISTS cultura VARCHAR(60);
-- peso do rolinho (fardão redondo) de algodão em caroço, em kg (só informativo na produtividade estimada)
ALTER TABLE sscrop_algodao_parametros ADD COLUMN IF NOT EXISTS peso_rolinho NUMERIC(10,2);
-- câmbio travado (R$ por US$) da compra em US$ que já foi fechada em reais (ex.: BASF a PTAX 5,10); null = sem trava
ALTER TABLE sscrop_compras_fixadas ADD COLUMN IF NOT EXISTS cambio NUMERIC(10,4);

-- Gestão do algodão: talhões fora do cálculo de produção (desmarcados na tela; os demais entram)
CREATE TABLE IF NOT EXISTS sscrop_algodao_talhoes_fora (
  talhao_id          BIGINT        PRIMARY KEY,
  safra_id           BIGINT,
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255)
);

-- Gestão do algodão: mês de recebimento da pluma de cada talhão (o que conta no casamento e no cruzamento; vazio: o
-- mês de entrega de sscrop_algodao_talhao_mes)
CREATE TABLE IF NOT EXISTS sscrop_algodao_talhao_recebimento (
  talhao_id          BIGINT        PRIMARY KEY,
  safra_id           BIGINT,
  mes                VARCHAR(7)    NOT NULL,
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255)
);

-- Gestão do algodão: mês de entrega da pluma de cada talhão (controle de entrega; sem recebimento, vale também como recebimento)
CREATE TABLE IF NOT EXISTS sscrop_algodao_talhao_mes (
  talhao_id          BIGINT        PRIMARY KEY,
  safra_id           BIGINT,
  mes                VARCHAR(7)    NOT NULL,
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255)
);

-- Gestão do algodão: entrega do contrato dividida em vários meses (fração de 0 a 1 por mês; soma 1). Com linhas aqui,
-- valem estas em vez do mês único de sscrop_contratos_mes. Só no portal (simulação); a SSCrop não muda.
CREATE TABLE IF NOT EXISTS sscrop_contratos_distribuicao (
  contrato_id        BIGINT        NOT NULL,
  mes                VARCHAR(7)    NOT NULL,
  fracao             NUMERIC(12,8) NOT NULL,
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255),
  PRIMARY KEY (contrato_id, mes)
);

-- Gestão do algodão: cruzamento pivôs × contratos × pagamentos. Contratos e compras desmarcados (fora do cálculo);
-- tipo 'contrato' (chave = id do contrato) ou 'compra' (chave = id da compra fixada).
CREATE TABLE IF NOT EXISTS sscrop_algodao_cenario_fora (
  tipo               VARCHAR(10)   NOT NULL,
  chave              VARCHAR(40)   NOT NULL,
  safra_id           BIGINT,
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255),
  PRIMARY KEY (tipo, chave)
);

-- Gestão do algodão: valor líquido a receber do contrato informado no portal (o que entra no casamento no lugar de
-- quantidade a entregar × preço). Só no portal; a SSCrop não muda.
CREATE TABLE IF NOT EXISTS sscrop_contratos_valor (
  contrato_id        BIGINT        PRIMARY KEY,
  valor              NUMERIC(16,2) NOT NULL,
  moeda              VARCHAR(5),
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255)
);
-- moeda: a do contrato no casamento, quando a SSCrop está em outra (null: a da SSCrop)
ALTER TABLE sscrop_contratos_valor ADD COLUMN IF NOT EXISTS moeda VARCHAR(5);

-- Gestão do algodão › formação de preço: curva da ICE (Cotton No. 2) em cents/lb por vencimento (ex.: Z27), informada
-- no portal, e a formação de cada contrato: fixado (cents/lb; em R$, R$/@ em "cents") ou simulado (vencimento ICE +
-- base em cents). Só no portal; a SSCrop não muda.
CREATE TABLE IF NOT EXISTS sscrop_algodao_ice (
  codigo             VARCHAR(5)    PRIMARY KEY,
  cents              NUMERIC(10,4) NOT NULL,
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255)
);
CREATE TABLE IF NOT EXISTS sscrop_contratos_preco (
  contrato_id        BIGINT        PRIMARY KEY,
  tipo               VARCHAR(10)   NOT NULL,
  cents              NUMERIC(12,4),
  base               NUMERIC(10,4),
  ice_ref            VARCHAR(5),
  moeda              VARCHAR(5),
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255)
);

-- Gestão do algodão › simulador da colheita: configuração da safra em JSON (colheita, transporte em Rolinhos por
-- viagem e algodoeiras com capacidade, eficiência, início, participação e pátio). Só no portal; a SSCrop não muda.
-- Rendimento de pluma e peso do Rolinho vêm de sscrop_algodao_parametros (não se repetem aqui).
CREATE TABLE IF NOT EXISTS sscrop_algodao_simulador (
  safra_id           BIGINT        PRIMARY KEY,
  config             TEXT          NOT NULL,
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255)
);

-- Gestão do algodão: cessão de crédito do contrato (recebimento já comprometido com um credor, ex.: Syngenta, BOCOM).
-- Só marca o contrato na tela, para não contar com ele em pagamentos. Só no portal; a SSCrop não muda.
CREATE TABLE IF NOT EXISTS sscrop_contratos_cessao (
  contrato_id        BIGINT        PRIMARY KEY,
  cessionario        VARCHAR(255)  NOT NULL,
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255)
);

-- Gestão do algodão: prazo de entrega do contrato (datas, AAAA-MM-DD) e condição de pagamento (texto, ex.: "8 dias
-- úteis após o faturamento"). A tela avisa quando o mês planejado cai fora do prazo. Só no portal; a SSCrop não muda.
CREATE TABLE IF NOT EXISTS sscrop_contratos_prazo (
  contrato_id        BIGINT        PRIMARY KEY,
  entrega_de         VARCHAR(10),
  entrega_ate        VARCHAR(10),
  pagamento          VARCHAR(255),
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255)
);

-- Contratos: liberado para entrega (o romaneio, na pesagem de saída, lista só os contratos liberados como destino).
-- Só no portal; a SSCrop não muda.
CREATE TABLE IF NOT EXISTS sscrop_contratos_entrega (
  contrato_id        BIGINT        PRIMARY KEY,
  liberado           SMALLINT      NOT NULL DEFAULT 0,
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255)
);

-- Gestão do algodão: cessão de crédito em linhas (cessionário e valor na moeda do contrato); a quantidade cedida é
-- calculada na tela pelo preço líquido do contrato. Substitui sscrop_contratos_cessao (lida só se o contrato não tem linhas).
CREATE TABLE IF NOT EXISTS sscrop_contratos_cessao_linhas (
  contrato_id        BIGINT        NOT NULL,
  ordem              INT           NOT NULL,
  cessionario        VARCHAR(255)  NOT NULL,
  valor              NUMERIC(16,2),
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255),
  PRIMARY KEY (contrato_id, ordem)
);

-- Gestão do algodão: fixação em R$ de parte do contrato em US$ (quantidade em @, na unidade do contrato, e o câmbio
-- R$/US$ escolhido; sugestão: dólar futuro do mês). A parte fixada vira recebimento em R$; o resto fica em US$.
CREATE TABLE IF NOT EXISTS sscrop_contratos_fixacao_brl (
  contrato_id        BIGINT        PRIMARY KEY,
  quantidade         NUMERIC(16,2) NOT NULL,
  cambio             NUMERIC(10,4) NOT NULL,
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255)
);

-- Itens da SSCrop para compras: tipo do sistema (I insumo, F combustível, O outros estoques), unidade e fabricante.
ALTER TABLE sscrop_tipos_despesa ADD COLUMN IF NOT EXISTS tipo_sistema VARCHAR(4);
ALTER TABLE sscrop_tipos_despesa ADD COLUMN IF NOT EXISTS unidade_id BIGINT;
ALTER TABLE sscrop_tipos_despesa ADD COLUMN IF NOT EXISTS fabricante VARCHAR(255);

-- Cadastros da SSCrop usados no fluxo de compras: unidades de medida e pontos de estoque (destino das compras).
CREATE TABLE IF NOT EXISTS sscrop_unidades (
  id               BIGINT        PRIMARY KEY,
  nome             VARCHAR(120),
  sigla            VARCHAR(20),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);
CREATE TABLE IF NOT EXISTS sscrop_pontos_estoque (
  id               BIGINT        PRIMARY KEY,
  nome             VARCHAR(255),
  usado_em         VARCHAR(4),
  proprio          SMALLINT      NOT NULL DEFAULT 1,
  ativo            SMALLINT      NOT NULL DEFAULT 1,
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
);

-- Fluxo de compras (tela Suprimentos): usuários e sessões próprios (login do fluxo), solicitações, cotações, pedidos,
-- anexos e o histórico de cada passo. Só no portal: a SSCrop não é alterada.
-- papeis: lista separada por vírgula (solicitante, aprovador, comprador, aprovador_pedido, admin); alcada: valor máximo
-- (R$) de pedido que o usuário aprova (vazio: sem limite, se tiver o papel aprovador_pedido).
CREATE TABLE IF NOT EXISTS sup_usuarios (
  id                 VARCHAR(40)   PRIMARY KEY,
  nome               VARCHAR(120)  NOT NULL,
  email              VARCHAR(160)  NOT NULL,
  senha_hash         VARCHAR(255)  NOT NULL,
  papeis             VARCHAR(255)  NOT NULL DEFAULT '',
  alcada             NUMERIC(18,2),
  ativo              SMALLINT      NOT NULL DEFAULT 1,
  criado_em          VARCHAR(30)
);
CREATE TABLE IF NOT EXISTS sup_sessoes (
  token_hash         VARCHAR(80)   PRIMARY KEY,
  usuario_id         VARCHAR(40)   NOT NULL,
  criado_em          VARCHAR(30),
  expira_em          VARCHAR(30)
);
-- Aprovação por e-mail: um link por aprovador e solicitação/pedido (só o hash do token fica no banco).
-- Uso único, vence em 7 dias; a decisão é conferida de novo (papel, alçada, etapa) ao usar.
CREATE TABLE IF NOT EXISTS sup_aprovacao_email (
  token_hash         VARCHAR(80)   PRIMARY KEY,
  tipo               VARCHAR(20)   NOT NULL,
  alvo_id            VARCHAR(40)   NOT NULL,
  usuario_id         VARCHAR(40)   NOT NULL,
  criado_em          VARCHAR(30),
  expira_em          VARCHAR(30),
  usado_em           VARCHAR(30)
);
-- Numeração por tipo (SC: solicitação, CT: cotação, PC: pedido).
CREATE TABLE IF NOT EXISTS sup_numeracao (
  tipo               VARCHAR(4)    PRIMARY KEY,
  ultimo             INTEGER       NOT NULL DEFAULT 0
);
-- status: rascunho, em_aprovacao, aprovada, reprovada, em_cotacao, em_pedido, concluida, cancelada
CREATE TABLE IF NOT EXISTS sup_solicitacoes (
  id                 VARCHAR(40)   PRIMARY KEY,
  numero             INTEGER       NOT NULL,
  tipo               VARCHAR(20)   NOT NULL,
  prioridade         VARCHAR(10)   NOT NULL,
  fazenda_id         BIGINT,
  safra_id           BIGINT,
  ponto_estoque_id   BIGINT,
  necessidade_em     VARCHAR(10),
  observacao         VARCHAR(2000),
  status             VARCHAR(20)   NOT NULL,
  solicitante_id     VARCHAR(40),
  criado_em          VARCHAR(30),
  enviado_em         VARCHAR(30),
  aprovado_por       VARCHAR(40),
  aprovado_em        VARCHAR(30),
  motivo             VARCHAR(1000),
  atualizado_em      VARCHAR(30)
);
CREATE TABLE IF NOT EXISTS sup_solicitacao_itens (
  solicitacao_id     VARCHAR(40)   NOT NULL,
  ordem              INTEGER       NOT NULL,
  item_id            BIGINT,
  codigo             VARCHAR(40),
  descricao          VARCHAR(255)  NOT NULL,
  unidade            VARCHAR(20),
  quantidade         NUMERIC(18,4) NOT NULL,
  observacao         VARCHAR(500),
  PRIMARY KEY (solicitacao_id, ordem)
);
-- Uma cotação por solicitação aprovada. status: aberta, mapa (respostas recebidas), fechada (pedidos gerados)
CREATE TABLE IF NOT EXISTS sup_cotacoes (
  id                 VARCHAR(40)   PRIMARY KEY,
  numero             INTEGER       NOT NULL,
  solicitacao_id     VARCHAR(40)   NOT NULL,
  comprador_id       VARCHAR(40),
  prazo_resposta     VARCHAR(10),
  status             VARCHAR(20)   NOT NULL,
  criado_em          VARCHAR(30),
  fechado_em         VARCHAR(30)
);
-- Fornecedores convidados e a resposta de cada um (condições gerais da proposta).
CREATE TABLE IF NOT EXISTS sup_cotacao_fornecedores (
  id                 VARCHAR(40)   PRIMARY KEY,
  cotacao_id         VARCHAR(40)   NOT NULL,
  nome               VARCHAR(255)  NOT NULL,
  documento          VARCHAR(20),
  email              VARCHAR(160),
  respondeu          SMALLINT      NOT NULL DEFAULT 0,
  moeda              VARCHAR(4)    NOT NULL DEFAULT 'R$',
  prazo_entrega_dias INTEGER,
  condicao_pagamento VARCHAR(255),
  frete              VARCHAR(10),
  valor_frete        NUMERIC(18,2),
  validade           VARCHAR(10),
  observacao         VARCHAR(1000),
  respondido_em      VARCHAR(30)
);
-- Preço de cada fornecedor por item (ordem do item na solicitação); escolhido: o comprador escolheu este preço.
CREATE TABLE IF NOT EXISTS sup_cotacao_precos (
  cotacao_id         VARCHAR(40)   NOT NULL,
  fornecedor_id      VARCHAR(40)   NOT NULL,
  ordem              INTEGER       NOT NULL,
  preco_unitario     NUMERIC(18,6),
  quantidade         NUMERIC(18,4),
  marca              VARCHAR(160),
  observacao         VARCHAR(500),
  escolhido          SMALLINT      NOT NULL DEFAULT 0,
  PRIMARY KEY (cotacao_id, fornecedor_id, ordem)
);
-- Pedido de compra (um por fornecedor vencedor). status: em_aprovacao, aprovado, reprovado, faturado (NF anexada), cancelado
CREATE TABLE IF NOT EXISTS sup_pedidos (
  id                 VARCHAR(40)   PRIMARY KEY,
  numero             INTEGER       NOT NULL,
  solicitacao_id     VARCHAR(40)   NOT NULL,
  cotacao_id         VARCHAR(40),
  fornecedor_id      VARCHAR(40),
  fornecedor         VARCHAR(255),
  documento          VARCHAR(20),
  moeda              VARCHAR(4)    NOT NULL DEFAULT 'R$',
  valor_total        NUMERIC(18,2) NOT NULL,
  valor_brl          NUMERIC(18,2),
  prazo_entrega_dias INTEGER,
  condicao_pagamento VARCHAR(255),
  frete              VARCHAR(10),
  valor_frete        NUMERIC(18,2),
  status             VARCHAR(20)   NOT NULL,
  criado_por         VARCHAR(40),
  criado_em          VARCHAR(30),
  aprovado_por       VARCHAR(40),
  aprovado_em        VARCHAR(30),
  motivo             VARCHAR(1000),
  nota_chave         VARCHAR(40),
  nota_em            VARCHAR(30)
);
CREATE TABLE IF NOT EXISTS sup_pedido_itens (
  pedido_id          VARCHAR(40)   NOT NULL,
  ordem              INTEGER       NOT NULL,
  item_id            BIGINT,
  codigo             VARCHAR(40),
  descricao          VARCHAR(255)  NOT NULL,
  unidade            VARCHAR(20),
  quantidade         NUMERIC(18,4) NOT NULL,
  preco_unitario     NUMERIC(18,6) NOT NULL,
  marca              VARCHAR(160),
  PRIMARY KEY (pedido_id, ordem)
);
-- Arquivos anexados (cotação recebida, PDF, etc.), em base64. entidade: solicitacao, cotacao, fornecedor, pedido
CREATE TABLE IF NOT EXISTS sup_anexos (
  id                 VARCHAR(40)   PRIMARY KEY,
  entidade           VARCHAR(20)   NOT NULL,
  entidade_id        VARCHAR(40)   NOT NULL,
  nome               VARCHAR(255)  NOT NULL,
  tipo               VARCHAR(120),
  tamanho            INTEGER,
  conteudo           TEXT         NOT NULL,
  enviado_por        VARCHAR(40),
  enviado_em         VARCHAR(30)
);
-- Histórico de cada passo do fluxo (mapa do fluxo): sempre ligado à solicitação.
CREATE TABLE IF NOT EXISTS sup_historico (
  id                 VARCHAR(40)   PRIMARY KEY,
  solicitacao_id     VARCHAR(40)   NOT NULL,
  etapa              VARCHAR(30)   NOT NULL,
  acao               VARCHAR(255)  NOT NULL,
  usuario_id         VARCHAR(40),
  usuario_nome       VARCHAR(120),
  em                 VARCHAR(30)   NOT NULL,
  comentario         VARCHAR(1000)
);

-- Máquinas e imobilizado (tipo de despesa do grupo Máquinas, com o bloco "machine" da SSCrop)
ALTER TABLE sscrop_tipos_despesa ADD COLUMN IF NOT EXISTS imobilizado VARCHAR(40);
ALTER TABLE sscrop_tipos_despesa ADD COLUMN IF NOT EXISTS chassi VARCHAR(80);
ALTER TABLE sscrop_tipos_despesa ADD COLUMN IF NOT EXISTS ano_fabricacao INTEGER;
ALTER TABLE sscrop_tipos_despesa ADD COLUMN IF NOT EXISTS marca VARCHAR(255);
ALTER TABLE sscrop_tipos_despesa ADD COLUMN IF NOT EXISTS tipo_maquina VARCHAR(4);
-- a máquina controla horímetro na SSCrop (validate_horimetre) e o último horímetro lançado lá
ALTER TABLE sscrop_tipos_despesa ADD COLUMN IF NOT EXISTS controla_horimetro SMALLINT;
ALTER TABLE sscrop_tipos_despesa ADD COLUMN IF NOT EXISTS ultimo_horimetro NUMERIC(14,1);
-- solicitação de aplicação direta: o imobilizado (máquina) onde o material será aplicado
ALTER TABLE sup_solicitacoes ADD COLUMN IF NOT EXISTS imobilizado_id BIGINT;
ALTER TABLE sup_solicitacoes ADD COLUMN IF NOT EXISTS imobilizado_codigo VARCHAR(40);
ALTER TABLE sup_solicitacoes ADD COLUMN IF NOT EXISTS imobilizado_descricao VARCHAR(255);

-- Suprimentos, fase 2: recebimento no almoxarifado (conferência por item, parcial) e envio ao destino (romaneio)
CREATE TABLE IF NOT EXISTS sup_recebimentos (
  id                 VARCHAR(40)   PRIMARY KEY,
  numero             INTEGER       NOT NULL,
  pedido_id          VARCHAR(40)   NOT NULL,
  solicitacao_id     VARCHAR(40)   NOT NULL,
  recebido_por       VARCHAR(40),
  recebido_em        VARCHAR(30)   NOT NULL,
  nota_numero        VARCHAR(40),
  observacao         VARCHAR(2000),
  no_destino         SMALLINT      NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sup_recebimento_itens (
  recebimento_id     VARCHAR(40)   NOT NULL,
  ordem              INTEGER       NOT NULL,
  quantidade         NUMERIC(18,4) NOT NULL,
  divergencia        VARCHAR(20),
  observacao         VARCHAR(500),
  PRIMARY KEY (recebimento_id, ordem)
);
CREATE TABLE IF NOT EXISTS sup_envios (
  id                 VARCHAR(40)   PRIMARY KEY,
  numero             INTEGER       NOT NULL,
  solicitacao_id     VARCHAR(40)   NOT NULL,
  destino            VARCHAR(255),
  ponto_estoque_id   BIGINT,
  imobilizado_id     BIGINT,
  motorista          VARCHAR(120),
  veiculo            VARCHAR(120),
  observacao         VARCHAR(2000),
  status             VARCHAR(20)   NOT NULL,
  enviado_por        VARCHAR(40),
  enviado_em         VARCHAR(30)   NOT NULL,
  entregue_por       VARCHAR(40),
  entregue_em        VARCHAR(30),
  obs_chegada        VARCHAR(1000)
);
CREATE TABLE IF NOT EXISTS sup_envio_itens (
  envio_id           VARCHAR(40)   NOT NULL,
  linha              INTEGER       NOT NULL,
  pedido_id          VARCHAR(40)   NOT NULL,
  ordem              INTEGER       NOT NULL,
  descricao          VARCHAR(255),
  unidade            VARCHAR(20),
  quantidade         NUMERIC(18,4) NOT NULL,
  quantidade_recebida NUMERIC(18,4),
  divergencia        VARCHAR(20),
  obs_chegada        VARCHAR(500),
  PRIMARY KEY (envio_id, linha)
);

-- conferência na chegada do romaneio (por item): o que chegou, a divergência e a observação
ALTER TABLE sup_envio_itens ADD COLUMN IF NOT EXISTS quantidade_recebida NUMERIC(18,4);
ALTER TABLE sup_envio_itens ADD COLUMN IF NOT EXISTS divergencia VARCHAR(20);
ALTER TABLE sup_envio_itens ADD COLUMN IF NOT EXISTS obs_chegada VARCHAR(500);

-- Dados de faturamento de cada fazenda (quem compra): o cabeçalho do pedido de compra impresso.
CREATE TABLE IF NOT EXISTS sup_faturamento (
  fazenda_id         BIGINT        PRIMARY KEY,
  razao_social       VARCHAR(255)  NOT NULL,
  nome_fantasia      VARCHAR(255),
  documento          VARCHAR(20),
  inscricao_estadual VARCHAR(40),
  logradouro         VARCHAR(255),
  numero             VARCHAR(20),
  bairro             VARCHAR(120),
  complemento        VARCHAR(120),
  referencia         VARCHAR(255),
  municipio          VARCHAR(120),
  uf                 VARCHAR(2),
  cep                VARCHAR(10),
  telefone           VARCHAR(40),
  email              VARCHAR(160),
  localizacao        VARCHAR(120),
  atualizado_em      VARCHAR(30)
);

-- Situação do preço (não tem / similar), do item (retirado / recotado, com o motivo), a solicitação de origem
-- (recotação) e o comprador responsável (distribuição entre compradores).
ALTER TABLE sup_cotacao_precos ADD COLUMN IF NOT EXISTS situacao VARCHAR(12);
ALTER TABLE sup_solicitacao_itens ADD COLUMN IF NOT EXISTS situacao VARCHAR(12);
ALTER TABLE sup_solicitacao_itens ADD COLUMN IF NOT EXISTS situacao_motivo VARCHAR(500);
-- situação do item: retirado, recotado ou nao_autorizado (direção não autorizou no mapa)
ALTER TABLE sup_solicitacao_itens ALTER COLUMN situacao TYPE VARCHAR(20);
ALTER TABLE sup_solicitacoes ADD COLUMN IF NOT EXISTS origem_id VARCHAR(40);
ALTER TABLE sup_solicitacoes ADD COLUMN IF NOT EXISTS comprador_id VARCHAR(40);
-- Distribuição das solicitações entre compradores: modo (categoria | primeiro) e comprador de cada categoria.
CREATE TABLE IF NOT EXISTS sup_config (
  chave              VARCHAR(60)   PRIMARY KEY,
  valor              VARCHAR(2000)
);
CREATE TABLE IF NOT EXISTS sup_comprador_categorias (
  categoria_id       BIGINT        PRIMARY KEY,
  usuario_id         VARCHAR(40)   NOT NULL
);
-- De-para do fornecedor: o item da cotação dele (código / descrição do PDF) ligado ao nosso item (da SSCrop ou
-- livre, pela descrição). Lembrado na próxima cotação do mesmo fornecedor (chave: raiz do CNPJ ou nome).
CREATE TABLE IF NOT EXISTS sup_depara_fornecedor (
  id                 VARCHAR(40)   PRIMARY KEY,
  fornecedor_chave   VARCHAR(200)  NOT NULL,
  codigo_fornecedor  VARCHAR(80),
  descricao_fornecedor VARCHAR(500),
  item_id            BIGINT,
  descricao_item     VARCHAR(500),
  atualizado_em      VARCHAR(30)
);
CREATE INDEX IF NOT EXISTS sup_depara_fornecedor_chave ON sup_depara_fornecedor (fornecedor_chave);
-- Pedido direto: compra feita fora do fluxo (sem solicitação nem cotação), registrada para o lançamento da nota.
-- O responsável pela compra vem de um cadastro próprio (nomes cadastrados no próprio campo).
ALTER TABLE sup_pedidos ALTER COLUMN solicitacao_id DROP NOT NULL;
ALTER TABLE sup_pedidos ADD COLUMN IF NOT EXISTS direto SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE sup_pedidos ADD COLUMN IF NOT EXISTS responsavel_id VARCHAR(40);
ALTER TABLE sup_pedidos ADD COLUMN IF NOT EXISTS fazenda_id BIGINT;
ALTER TABLE sup_pedidos ADD COLUMN IF NOT EXISTS observacao VARCHAR(1000);
CREATE TABLE IF NOT EXISTS sup_responsaveis_compra (
  id                 VARCHAR(40)   PRIMARY KEY,
  nome               VARCHAR(160)  NOT NULL,
  ativo              SMALLINT      NOT NULL DEFAULT 1,
  criado_em          VARCHAR(30)
);
-- Pedido direto entregue na fazenda: a ciência de quem recebeu é um recebimento no destino, sem solicitação
ALTER TABLE sup_recebimentos ALTER COLUMN solicitacao_id DROP NOT NULL;
-- Fluxo de aprovação por vínculo: cada solicitante tem o aprovador da solicitação e o do pedido; cada aprovador tem o
-- superior (próximo na alçada). O pedido guarda de quem é a vez (acima da alçada, segue ao superior; o topo aprova tudo).
ALTER TABLE sup_usuarios ADD COLUMN IF NOT EXISTS aprovador_sol_id VARCHAR(40);
ALTER TABLE sup_usuarios ADD COLUMN IF NOT EXISTS aprovador_ped_id VARCHAR(40);
ALTER TABLE sup_usuarios ADD COLUMN IF NOT EXISTS superior_id VARCHAR(40);
ALTER TABLE sup_pedidos ADD COLUMN IF NOT EXISTS aprovador_atual_id VARCHAR(40);
-- Redefinir senha ("Esqueci minha senha"): link de uso único por e-mail, vale 1 hora (só o hash do token fica no banco)
CREATE TABLE IF NOT EXISTS sup_senha_reset (
  token_hash         VARCHAR(80)   PRIMARY KEY,
  usuario_id         VARCHAR(40)   NOT NULL,
  criado_em          VARCHAR(30),
  expira_em          VARCHAR(30),
  usado_em           VARCHAR(30)
);
-- Perfis de acesso: tabela tela × ação (ver, incluir, editar, excluir) em permissoes ("recurso.acao" separados por vírgula).
-- sup_usuarios.perfis: ids dos perfis do usuário (vírgula); nulo = cadastro antigo (valem os papéis).
CREATE TABLE IF NOT EXISTS sup_perfis (
  id                 VARCHAR(40)   PRIMARY KEY,
  nome               VARCHAR(120)  NOT NULL,
  permissoes         VARCHAR(2000),
  criado_em          VARCHAR(30)
);
ALTER TABLE sup_usuarios ADD COLUMN IF NOT EXISTS perfis VARCHAR(500);
-- Pedido direto: destino como na solicitação (estoque: ponto de estoque; aplicação direta: imobilizado/máquina da SSCrop)
ALTER TABLE sup_pedidos ADD COLUMN IF NOT EXISTS tipo VARCHAR(20);
ALTER TABLE sup_pedidos ADD COLUMN IF NOT EXISTS ponto_estoque_id BIGINT;
ALTER TABLE sup_pedidos ADD COLUMN IF NOT EXISTS imobilizado_id BIGINT;
ALTER TABLE sup_pedidos ADD COLUMN IF NOT EXISTS imobilizado_codigo VARCHAR(40);
ALTER TABLE sup_pedidos ADD COLUMN IF NOT EXISTS imobilizado_descricao VARCHAR(255);

-- Recebimentos de insumos da SSCrop (/agro_input_receipts): entrada física no estoque de um item de compra, com o nº
-- da nota em doc_numero. Tela Auditoria: cruza com as notas de compra do fornecedor (o da compra, pelo CNPJ).
-- (O relatório /reports/agro_input_receipts traz os nomes, mas a paginação dele repete linhas e perde ~20%.)
CREATE TABLE IF NOT EXISTS sscrop_recebimentos_insumos (
  id                   BIGINT        PRIMARY KEY,
  item_id              BIGINT,
  data                 VARCHAR(10),
  ponto_estoque_id     BIGINT,
  quantidade           NUMERIC(18,4),
  quantidade_origem    NUMERIC(18,4),
  doc_tipo_id          BIGINT,
  doc_numero           VARCHAR(120),
  placa                VARCHAR(20),
  frete                NUMERIC(18,4),
  valor_nf             NUMERIC(18,4),
  sincronizado_em      VARCHAR(30),
  excluido_em          VARCHAR(30)
);
-- Itens dos lançamentos (despesas/receitas) da SSCrop: o item da compra que o recebimento de insumo aponta.
CREATE TABLE IF NOT EXISTS sscrop_itens_compra (
  id                   BIGINT        PRIMARY KEY,
  lancamento_id        BIGINT,
  tipo_id              BIGINT,
  quantidade           NUMERIC(18,4),
  valor                NUMERIC(18,4),
  recebido             NUMERIC(18,4),
  sincronizado_em      VARCHAR(30),
  excluido_em          VARCHAR(30)
);

-- Auditoria: classificação manual de uma nota (ex.: "não é insumo"), com motivo, quem e quando. Só acrescenta linhas:
-- a última de cada nota vale ("desfeita" volta a nota para a situação calculada); as anteriores são o histórico.
CREATE TABLE IF NOT EXISTS auditoria_classificacoes (
  id                   VARCHAR(40)   PRIMARY KEY,
  nota_chave           VARCHAR(255)  NOT NULL,
  classificacao        VARCHAR(30)   NOT NULL,
  motivo               VARCHAR(500),
  criado_em            VARCHAR(30)   NOT NULL,
  criado_por           VARCHAR(255)
);
-- romaneio: quem recebe no destino (usuário do portal ou só o nome)
ALTER TABLE sup_envios ADD COLUMN IF NOT EXISTS destinatario_id VARCHAR(40);
ALTER TABLE sup_envios ADD COLUMN IF NOT EXISTS destinatario VARCHAR(160);
-- pedido entregue pelo fornecedor direto na fazenda: aguarda a confirmação de quem está lá
ALTER TABLE sup_pedidos ADD COLUMN IF NOT EXISTS fazenda_confirmador_id VARCHAR(40);
ALTER TABLE sup_pedidos ADD COLUMN IF NOT EXISTS fazenda_informado_por VARCHAR(40);
ALTER TABLE sup_pedidos ADD COLUMN IF NOT EXISTS fazenda_informado_em VARCHAR(30);
ALTER TABLE sup_pedidos ADD COLUMN IF NOT EXISTS fazenda_obs VARCHAR(1000);
-- observação do item da solicitação segue no pedido (e no recebimento e no romaneio)
ALTER TABLE sup_pedido_itens ADD COLUMN IF NOT EXISTS observacao VARCHAR(500);
-- Aprovação: canal do link (NULL = e-mail; 'link' = copiado no portal e mandado ao aprovador).
ALTER TABLE sup_aprovacao_email ADD COLUMN IF NOT EXISTS canal VARCHAR(10);
-- Observação do aprovador ao aprovar a solicitação (segue para o comprador em todas as etapas).
ALTER TABLE sup_solicitacoes ADD COLUMN IF NOT EXISTS aprovacao_obs VARCHAR(1000);
-- Desconto da proposta do fornecedor (valor na moeda da proposta): sai do total no mapa e no pedido.
ALTER TABLE sup_cotacao_fornecedores ADD COLUMN IF NOT EXISTS valor_desconto NUMERIC(18,2);
ALTER TABLE sup_pedidos ADD COLUMN IF NOT EXISTS valor_desconto NUMERIC(18,2);

-- Histórico de fretes (sugestão de frete na cotação): cidade/UF do fornecedor (lista da SSCrop) e, do XML da NF-e,
-- frete e valor dos produtos (ICMSTot), modalidade do frete e município de entrega. frete_lido: totais já lidos do XML.
ALTER TABLE sscrop_notas_compra ADD COLUMN IF NOT EXISTS fornecedor_cidade VARCHAR(120);
ALTER TABLE sscrop_notas_compra ADD COLUMN IF NOT EXISTS fornecedor_uf VARCHAR(2);
ALTER TABLE sscrop_notas_compra ADD COLUMN IF NOT EXISTS valor_frete NUMERIC(18,2);
ALTER TABLE sscrop_notas_compra ADD COLUMN IF NOT EXISTS valor_produtos NUMERIC(18,2);
ALTER TABLE sscrop_notas_compra ADD COLUMN IF NOT EXISTS mod_frete VARCHAR(2);
ALTER TABLE sscrop_notas_compra ADD COLUMN IF NOT EXISTS entrega_cidade VARCHAR(120);
ALTER TABLE sscrop_notas_compra ADD COLUMN IF NOT EXISTS entrega_uf VARCHAR(2);
ALTER TABLE sscrop_notas_compra ADD COLUMN IF NOT EXISTS frete_lido SMALLINT;

-- Pedido direto também vai do CD ao destino por romaneio: o romaneio dele não tem solicitação (os itens têm o pedido).
ALTER TABLE sup_envios ALTER COLUMN solicitacao_id DROP NOT NULL;
-- preço cheio (antes do desconto do item); preco_unitario é o líquido, o que compara e vai para o pedido
ALTER TABLE sup_cotacao_precos ADD COLUMN IF NOT EXISTS preco_cheio NUMERIC(18,6);
ALTER TABLE sup_pedido_itens ADD COLUMN IF NOT EXISTS preco_cheio NUMERIC(18,6);
-- solicitação de serviço: horas da máquina (horímetro) no pedido do serviço
ALTER TABLE sup_solicitacoes ADD COLUMN IF NOT EXISTS horimetro NUMERIC(14,1);

-- Contratos › Simulação dos grãos: configuração por safra e cultura em JSON (colheita, transporte, armazéns,
-- estimativa sc/ha e datas dos talhões, prazo de entrega e recebimento dos contratos). Só no portal; a SSCrop não muda.
CREATE TABLE IF NOT EXISTS sscrop_graos_simulador (
  safra_id           BIGINT        NOT NULL,
  cultura_id         BIGINT        NOT NULL,
  config             TEXT          NOT NULL,
  atualizado_em      VARCHAR(30),
  atualizado_por     VARCHAR(255),
  PRIMARY KEY (safra_id, cultura_id)
);

-- Lavoura › Romaneios de carregamento: entrada do caminhão na lavoura (motorista, veículo, talhão previsto e variedade),
-- com as fotos da CNH e do CRLV e o histórico. Só no portal; a SSCrop não muda. Número sequencial por fazenda.
CREATE TABLE IF NOT EXISTS lav_romaneio_numeracao (
  fazenda_id         BIGINT        PRIMARY KEY,
  ultimo             INTEGER       NOT NULL
);
CREATE TABLE IF NOT EXISTS lav_romaneios (
  id                 VARCHAR(40)   PRIMARY KEY,
  fazenda_id         BIGINT        NOT NULL,
  numero             INTEGER       NOT NULL,
  safra_id           BIGINT        NOT NULL,
  cultivo_id         BIGINT,
  cultura            VARCHAR(255),
  -- talhão previsto: o escolhido na emissão (nunca muda); o efetivo é apontado depois, com histórico
  talhao_id          BIGINT        NOT NULL,
  talhao             VARCHAR(255),
  variedade          VARCHAR(255),
  talhao_efetivo_id  BIGINT,
  talhao_efetivo     VARCHAR(255),
  variedade_efetiva  VARCHAR(255),
  motorista_nome     VARCHAR(255)  NOT NULL,
  motorista_cpf      VARCHAR(11)   NOT NULL,
  motorista_cnh      VARCHAR(20)   NOT NULL,
  motorista_cnh_categoria VARCHAR(5),
  placa              VARCHAR(8)    NOT NULL,
  veiculo_marca_modelo VARCHAR(255),
  veiculo_dados      TEXT,
  observacao         TEXT,
  situacao           VARCHAR(20)   NOT NULL,
  emitido_por        VARCHAR(40),
  emitido_por_nome   VARCHAR(255),
  emitido_em         VARCHAR(30)   NOT NULL,
  cancelado_por      VARCHAR(40),
  cancelado_por_nome VARCHAR(255),
  cancelado_em       VARCHAR(30),
  cancelado_motivo   TEXT,
  atualizado_em      VARCHAR(30)
);
CREATE UNIQUE INDEX IF NOT EXISTS lav_romaneios_numero ON lav_romaneios (fazenda_id, numero);
CREATE INDEX IF NOT EXISTS lav_romaneios_placa ON lav_romaneios (placa);
-- fotos da CNH e do CRLV (base64) e o que a leitura automática achou; sem romaneio enquanto não é emitido
CREATE TABLE IF NOT EXISTS lav_romaneio_documentos (
  id                 VARCHAR(40)   PRIMARY KEY,
  romaneio_id        VARCHAR(40),
  tipo               VARCHAR(10)   NOT NULL,
  mime               VARCHAR(60)   NOT NULL,
  tamanho            INTEGER,
  conteudo           TEXT          NOT NULL,
  leitura            TEXT,
  enviado_por        VARCHAR(40),
  enviado_em         VARCHAR(30)   NOT NULL
);
CREATE INDEX IF NOT EXISTS lav_romaneio_documentos_romaneio ON lav_romaneio_documentos (romaneio_id);
-- chegada pelo celular: as fotos da CNH e do CRLV enviadas na chegada do caminhão; o romaneio é emitido depois,
-- no computador (situacao: aguardando, emitido ou descartado)
CREATE TABLE IF NOT EXISTS lav_romaneio_chegadas (
  id                 VARCHAR(40)   PRIMARY KEY,
  situacao           VARCHAR(12)   NOT NULL,
  doc_cnh_id         VARCHAR(40),
  doc_crlv_id        VARCHAR(40),
  placa              VARCHAR(8),
  motorista_nome     VARCHAR(255),
  motorista_cpf      VARCHAR(11),
  motorista_cnh      VARCHAR(11),
  motorista_cnh_categoria VARCHAR(3),
  motorista_origem   VARCHAR(12),
  romaneio_id        VARCHAR(40),
  enviado_por        VARCHAR(40),
  enviado_por_nome   VARCHAR(255),
  enviado_em         VARCHAR(30)   NOT NULL,
  atualizado_em      VARCHAR(30)   NOT NULL
);
CREATE INDEX IF NOT EXISTS lav_romaneio_chegadas_situacao ON lav_romaneio_chegadas (situacao);
-- histórico do romaneio: emissão, cada alteração (campo, antes, depois, motivo), cancelamento e reimpressão
CREATE TABLE IF NOT EXISTS lav_romaneio_historico (
  id                 VARCHAR(40)   PRIMARY KEY,
  romaneio_id        VARCHAR(40)   NOT NULL,
  quando             VARCHAR(30)   NOT NULL,
  usuario_id         VARCHAR(40),
  usuario_nome       VARCHAR(255),
  acao               VARCHAR(30)   NOT NULL,
  detalhe            TEXT,
  motivo             TEXT
);
CREATE INDEX IF NOT EXISTS lav_romaneio_historico_romaneio ON lav_romaneio_historico (romaneio_id);

-- Pesagens do romaneio (kg): a 1ª (inicial) é feita na emissão; a 2ª (final) depois. Bruto = maior, tara = menor,
-- líquido = diferença (cheio→vazio ou vazio→cheio). origem: manual (digitada do ticket do Satellite) ou balanca (agente).
-- Remover não apaga: marca excluido_em com o motivo (fica no histórico).
CREATE TABLE IF NOT EXISTS lav_romaneio_pesagens (
  id                 VARCHAR(40)   PRIMARY KEY,
  romaneio_id        VARCHAR(40)   NOT NULL,
  peso               DECIMAL(18,2) NOT NULL,
  ticket             VARCHAR(60),
  pesado_em          VARCHAR(30)   NOT NULL,
  origem             VARCHAR(20)   NOT NULL DEFAULT 'manual',
  equipamento        VARCHAR(100),
  registrado_por     VARCHAR(40),
  registrado_por_nome VARCHAR(255),
  registrado_em      VARCHAR(30)   NOT NULL,
  excluido_em        VARCHAR(30),
  excluido_por_nome  VARCHAR(255),
  excluido_motivo    TEXT
);
CREATE INDEX IF NOT EXISTS lav_romaneio_pesagens_romaneio ON lav_romaneio_pesagens (romaneio_id);

-- Auditoria › Estoque por produto: a última consulta à SSCrop de cada produto (e safra, no combustível), em JSON, para a tela
-- abrir na hora; "Consultar de novo" (ou consulta com mais de 10 min) busca de novo e regrava.
CREATE TABLE IF NOT EXISTS aud_estoque_consulta (
  chave              VARCHAR(80)   PRIMARY KEY,
  consultado_em      VARCHAR(30)   NOT NULL,
  dados              TEXT              NOT NULL
);

-- Cadastro de transportadoras e caminhões (Lavouras › Romaneios › Caminhões e transportadoras): a placa digitada na
-- emissão preenche o caminhão e a transportadora; caminhão novo emitido entra no cadastro.
CREATE TABLE IF NOT EXISTS lav_transportadoras (
  id                 VARCHAR(40)   PRIMARY KEY,
  nome               VARCHAR(255)  NOT NULL,
  documento          VARCHAR(14),
  telefone           VARCHAR(30),
  contato            VARCHAR(255),
  ativo              SMALLINT      NOT NULL DEFAULT 1,
  criado_em          VARCHAR(30)   NOT NULL,
  atualizado_em      VARCHAR(30)
);
CREATE TABLE IF NOT EXISTS lav_caminhoes (
  id                 VARCHAR(40)   PRIMARY KEY,
  placa              VARCHAR(8)    NOT NULL,
  placas_reboque     VARCHAR(60),
  transportadora_id  VARCHAR(40),
  marca_modelo       VARCHAR(255),
  ano                VARCHAR(10),
  cor                VARCHAR(40),
  tipo               VARCHAR(60),
  ativo              SMALLINT      NOT NULL DEFAULT 1,
  criado_em          VARCHAR(30)   NOT NULL,
  atualizado_em      VARCHAR(30)
);
CREATE UNIQUE INDEX IF NOT EXISTS lav_caminhoes_placa ON lav_caminhoes (placa);
ALTER TABLE lav_romaneios ADD COLUMN IF NOT EXISTS transportadora_id VARCHAR(40);
ALTER TABLE lav_romaneios ADD COLUMN IF NOT EXISTS transportadora VARCHAR(255);
-- destino da carga, escolhido na pesagem de saída: armazem (ponto de estoque de produção da SSCrop) ou contrato (liberado para entrega)
ALTER TABLE lav_romaneios ADD COLUMN IF NOT EXISTS destino_tipo VARCHAR(10);
ALTER TABLE lav_romaneios ADD COLUMN IF NOT EXISTS destino_id VARCHAR(40);
ALTER TABLE lav_romaneios ADD COLUMN IF NOT EXISTS destino VARCHAR(255);
-- chegada pelo celular: a placa (do CRLV ou digitada) e o motorista (o último do caminhão ou o da CNH)
ALTER TABLE lav_romaneio_chegadas ADD COLUMN IF NOT EXISTS placa VARCHAR(8);
ALTER TABLE lav_romaneio_chegadas ADD COLUMN IF NOT EXISTS motorista_nome VARCHAR(255);
ALTER TABLE lav_romaneio_chegadas ADD COLUMN IF NOT EXISTS motorista_cpf VARCHAR(11);
ALTER TABLE lav_romaneio_chegadas ADD COLUMN IF NOT EXISTS motorista_cnh VARCHAR(11);
ALTER TABLE lav_romaneio_chegadas ADD COLUMN IF NOT EXISTS motorista_cnh_categoria VARCHAR(3);
ALTER TABLE lav_romaneio_chegadas ADD COLUMN IF NOT EXISTS motorista_origem VARCHAR(12);
