# Portal Grupo Sete: lavouras e produtividade (SSCrop)

Este módulo copia dados da SSCrop para o banco do portal e mostra a tela **Lavouras**: safra, fazenda, cultura,
talhão, área e área plantada por variedade. Ele segue o mesmo formato do módulo do agente de atividades:
backend Express, tela React e tabelas com prefixo próprio (`sscrop_`) no banco do portal.

## De onde vem cada informação

| No portal | Na SSCrop | Endpoint |
|---|---|---|
| Fazenda | Fazenda | `GET /farms` |
| Safra | Safra / ciclo | `GET /crops` |
| Cultura | Atividade agrícola | `GET /agro_activities` |
| Cultivo (fazenda × safra × cultura, com área declarada) | Cultivo por safra | `GET /crop_activities` |
| Talhão (lavoura) e área | Talhão do cultivo | `GET /crop_activities` → `agro_plots` |
| Variedade, área e data de plantio | Aplicação de **semente** no talhão | `GET /reports/agro_input_applications` |
| Colheita (cargas e peso líquido por talhão) | Movimentos de produção tipo 1 (lavoura → cliente) e 2 (lavoura → estoque) | `GET /reports/production_moves` |

**Variedade:** a API da SSCrop não tem campo de variedade. Por isso o módulo usa a semente aplicada: uma aplicação
cuja categoria é de sementes indica plantio, e a **subcategoria** dessa semente (por exemplo, "Olimpo") é a variedade.
Se a fazenda lançar o plantio sem a semente, o talhão aparece como "sem plantio".

**Variedade × cobertura:** a categoria "Sementes" da SSCrop mistura a semente da cultura com plantas de cobertura
(milheto, crotalária, capim, mix...). O módulo separa as duas, nesta ordem:
1. exceções por id (`SSCROP_SEMENTES_CULTURA` / `SSCROP_SEMENTES_COBERTURA`);
2. o nome da semente contém o nome da cultura do talhão (ex.: "Algodão - TMG31" num talhão de Algodão) → variedade;
3. o nome contém um termo de cobertura (`SSCROP_TERMOS_COBERTURA`) → cobertura;
4. senão → variedade (ex.: "SS NEO690 I2X" num talhão de Soja).

A classificação é feita na consulta, não na sincronização: mudar a lista vale na hora, sem sincronizar de novo.

**Área plantada:** é a área das aplicações **concluídas** de semente da cultura; a cobertura fica em
"área com cobertura". Uma mesma ordem de serviço conta uma vez por talhão. OSs diferentes somam (replantio),
limitadas à área do talhão; quando passam, a tela marca "replantio". Aplicações agendadas aparecem como "área prevista".

**Culturas escondidas:** cultivos que são centros de custo (DLC SPE, Particular, Imobiliária etc.) ficam fora da
tela pela lista `SSCROP_CULTURAS_IGNORAR` (ids das culturas).

**Produtividade (aba "Produtividade"):** cruza o plantio com a colheita.
- Produção do talhão: soma do **peso líquido** das cargas (bruto − tara − descontos de umidade/impureza), em kg.
- Área: a área plantada com semente da cultura. Sem plantio lançado, usa a área do talhão (marcado com `*`).
- Unidade: **@/ha** (15 kg) para algodão e **sc/ha** (60 kg) para as demais; sempre também em kg/ha.
  Ajuste com `SSCROP_PESO_SACA` e `SSCROP_PESO_ARROBA`.
- Lançamento feito com outro tipo ou sem talhão (ex.: romaneio lançado como estoque → cliente, mas que saiu direto da
  lavoura): `SSCROP_COLHEITAS_ATRIBUIDAS=idLançamento=idTalhão` faz ele contar como colheita do talhão. Na Gran7:
  `346818=30799` (romaneio 1088 → Pivô 01 2111).
- Por variedade: num talhão com mais de uma variedade, a produção é dividida pela área plantada de cada uma ("rateado").
- Resumos por cultura, variedade e fazenda: produção somada ÷ área somada, só dos talhões com colheita.
- "⚠ plantio parcial": a semente lançada cobre menos de 90% do talhão, mas a colheita é do talhão inteiro, então a
  produtividade pode sair inflada.
- A colheita não tem "fim" na SSCrop: um talhão em colheita mostra a produtividade parcial até a última carga.

**Comportamentos da API descobertos na sondagem (dez/2026):**
- `/crop_activities` sem filtro devolve **só os cultivos da safra padrão**. O módulo busca safra por safra
  (`filters[n_crop_id]`).
- `filters[g_updated_at]` em `/crop_activities` derruba o servidor da SSCrop (erro 500). Nos demais cadastros funciona.
- O relatório de aplicações devolve **200 linhas por página** (a documentação diz 50) e aceita filtros:
  `filters[n_category_id]=<categoria Sementes>` traz só as sementes numa chamada.
- Volume da Gran7: 12 fazendas, 15 safras, 49 cultivos, cerca de 320 talhões e cerca de 200 aplicações de semente.
  São cerca de 1.800 cargas de colheita (tipos 1 e 2, de 4.100 movimentos). A sincronização completa leva cerca de 2 minutos.

**Talhão entre safras:** na SSCrop o talhão pertence ao cultivo, então o mesmo campo físico recebe um id novo a
cada safra. Para comparar safras, use o nome do talhão.

## Passo a passo

### 1. Usuário de integração
Na SSCrop, peça ao administrador um usuário com **perfil API** e permissão **Apenas Leitura**. O login de um
usuário pessoal é recusado pela API.

### 2. Sondagem (antes de ligar no portal)
```bash
cp .env.example .env        # preencha SSCROP_EMAIL e SSCROP_SENHA
npm run sondar > sondagem.json   # Node 20.6+; leva de 2 a 5 minutos e não grava nada
```
A sondagem responde ao que a documentação da SSCrop não deixa claro:
- se cada endpoint pagina e se aceita filtro por data;
- quantos cultivos e talhões existem e quais campos a API devolve;
- quais categorias do plano de contas são de sementes. Coloque esses ids em `SSCROP_CATEGORIAS_SEMENTE` e use o mesmo
  id em `SSCROP_FILTROS_PLANTIO=n_category_id=<id>` (na Gran7: 62893).

### 3. Banco
Rode `sql/postgres.sql` (ou `sql/mysql.sql`) uma vez no banco do portal.

### 4. `.env` do portal
Copie as variáveis de `.env.example`.

### 5. Backend (Express)
Copie esta pasta para o backend (por exemplo, `server/modulo-sscrop/`) e registre o módulo depois do login:

```js
const criarModuloSscrop = require('./modulo-sscrop');

const sscrop = criarModuloSscrop({
  getUsuario: (req) => req.user && { id: req.user.id, nome: req.user.nome },
  query: async (sql, params) => (await pool.query(sql, params)).rows,  // pg. Com mysql2: (await pool.query(sql, params))[0]
  dialeto: 'postgres',                                                // ou 'mysql'
  podeSincronizar: (usuario) => usuario.admin === true,              // opcional: quem vê o botão "Sincronizar agora"
});

app.use('/api/sscrop', sscrop.router);
sscrop.iniciarAgendador(); // em UMA instância só; a 1ª carga roda 1 minuto depois de subir
```

### 6. Front (React)
Copie `web/Lavouras.jsx`, `web/Produtividade.jsx` e `web/comum.js` para as páginas (a tela de lavouras tem as
abas Plantio e Produtividade) e crie a rota e o item de menu:

```jsx
import Lavouras from './pages/Lavouras';
<Route path="/lavouras" element={<Lavouras />} />
```

## Rotas (todas exigem login no portal)

| Método | Rota | Uso |
|---|---|---|
| GET | `/api/sscrop/filtros` | Safras, fazendas e culturas para os filtros |
| GET | `/api/sscrop/lavouras?safra_id=&fazenda_id=&cultura_id=` | Talhões com área, variedades e totais (`inativos=1` inclui cultivos inativos) |
| GET | `/api/sscrop/produtividade?safra_id=&fazenda_id=&cultura_id=` | Produtividade por talhão, variedade, fazenda e cultura |
| GET | `/api/sscrop/status` | Última sincronização de cada recurso e se há uma em andamento |
| POST | `/api/sscrop/sincronizar` | Dispara a sincronização (responde 202; acompanhe por `/status`) |

## Como a sincronização funciona

- Ordem: fazendas → safras → culturas → cultivos e talhões → plantios. Cada recurso grava uma linha em
  `sscrop_execucoes`. Se um falhar, os outros seguem.
- A carga é completa a cada execução (os cadastros são pequenos). O que deixa de vir da API recebe
  `excluido_em` e sai da tela; nada é apagado fisicamente.
- Limites da API: uma requisição a cada 1,1 s e, nos relatórios, uma a cada 5,2 s. Em caso de `429`, o módulo
  espera o `Retry-After`. O relatório de aplicações traz **todas** as aplicações de insumo (50 por página), então ele é
  a parte demorada: cerca de 600 linhas por minuto. Para encurtar, use `SSCROP_PLANTIO_DESDE` (por exemplo, o início
  da safra mais antiga que interessa).
- O token da SSCrop é renovado sozinho. Senha e token não vão para os logs.

## Rodar localmente (sem o portal)
```bash
npm install
npm run dev        # http://localhost:3333
```
Usa um Postgres embutido (PGlite) gravado em `dev/.dados` e sincroniza com a SSCrop na subida.

## Testes
```bash
npm test     # node --test (Node 18+)
```
