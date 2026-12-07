-- Módulo SSCrop: tabelas no banco do portal (MySQL 8 / MariaDB 10.5+).
-- Rode uma vez. Todas as tabelas têm o prefixo sscrop_ e não tocam nas tabelas do portal.
-- Os ids são os mesmos da SSCrop. Datas são texto AAAA-MM-DD; marcas de tempo, ISO 8601 em UTC.
-- MySQL não tem CREATE INDEX IF NOT EXISTS: se rodar de novo, ignore os erros de índice duplicado.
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
) DEFAULT CHARSET = utf8mb4;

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
) DEFAULT CHARSET = utf8mb4;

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
) DEFAULT CHARSET = utf8mb4;

-- "Cultivo por safra": fazenda × safra × cultura, com a área declarada.
CREATE TABLE IF NOT EXISTS sscrop_cultivos (
  id               BIGINT       PRIMARY KEY,
  fazenda_id       BIGINT,
  safra_id         BIGINT,
  cultura_id       BIGINT,
  apelido          VARCHAR(255),
  area             DECIMAL(18,4),
  ativo            SMALLINT     NOT NULL DEFAULT 1,
  participa_rateio SMALLINT     NOT NULL DEFAULT 0,
  atualizado_api   VARCHAR(40),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
) DEFAULT CHARSET = utf8mb4;
CREATE INDEX sscrop_cultivos_safra ON sscrop_cultivos (safra_id, fazenda_id, cultura_id);

-- Talhões. Na SSCrop o talhão pertence ao cultivo: o mesmo campo físico ganha um id novo a cada safra.
CREATE TABLE IF NOT EXISTS sscrop_talhoes (
  id               BIGINT       PRIMARY KEY,
  cultivo_id       BIGINT,
  nome             VARCHAR(255),
  area             DECIMAL(18,4),
  atualizado_api   VARCHAR(40),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
) DEFAULT CHARSET = utf8mb4;
CREATE INDEX sscrop_talhoes_cultivo ON sscrop_talhoes (cultivo_id);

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
  area_aplicada    DECIMAL(18,4),
  quantidade       DECIMAL(18,4),
  unidade          VARCHAR(40),
  sincronizado_em  VARCHAR(30),
  excluido_em      VARCHAR(30)
) DEFAULT CHARSET = utf8mb4;
CREATE INDEX sscrop_plantios_talhao ON sscrop_plantios (talhao_id);
CREATE INDEX sscrop_plantios_data ON sscrop_plantios (data_inicial);

-- Colheita: movimentos de produção que saem da lavoura (tipo 1: lavoura → cliente; 2: lavoura → estoque).
-- peso_liquido = peso_total - tara - descontos (umidade/impureza), em unidade (kg).
CREATE TABLE IF NOT EXISTS sscrop_colheitas (
  id                BIGINT       PRIMARY KEY,
  tipo              SMALLINT,
  data              VARCHAR(10),
  talhao_id         BIGINT,
  cultura_id        BIGINT,
  cultura           VARCHAR(255),
  peso_total        DECIMAL(18,4),
  tara              DECIMAL(18,4),
  descontos         DECIMAL(18,4),
  diferenca_pesagem DECIMAL(18,4),
  peso_liquido      DECIMAL(18,4),
  unidade           VARCHAR(20),
  forma_producao    VARCHAR(20),
  destino           VARCHAR(255),
  ticket            VARCHAR(60),
  documento         VARCHAR(60),
  placa             VARCHAR(20),
  sincronizado_em   VARCHAR(30),
  excluido_em       VARCHAR(30)
) DEFAULT CHARSET = utf8mb4;
CREATE INDEX sscrop_colheitas_talhao ON sscrop_colheitas (talhao_id);

CREATE TABLE IF NOT EXISTS sscrop_execucoes (
  id               VARCHAR(36)  PRIMARY KEY,
  recurso          VARCHAR(40)  NOT NULL,
  iniciado_em      VARCHAR(30)  NOT NULL,
  finalizado_em    VARCHAR(30),
  status           VARCHAR(12)  NOT NULL,             -- rodando | ok | erro
  registros        INTEGER      NOT NULL DEFAULT 0,
  erro             TEXT
) DEFAULT CHARSET = utf8mb4;
CREATE INDEX sscrop_execucoes_inicio ON sscrop_execucoes (iniciado_em);
