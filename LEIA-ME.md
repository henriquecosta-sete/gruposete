# Portal Grupo Sete: lavouras, produtividade e contratos (SSCrop)

Este módulo copia dados da SSCrop para o banco do portal e mostra as telas do menu:

- **Lavouras**: safra, fazenda, cultura, talhão, área plantada por variedade, produtividade, gestão à vista e
  apontamento da colheita;
- **Contratos**: contratos de venda com quantidade vendida, entregue e a entregar, valor, preço e recebimento.

## Organização

| Onde | O quê |
|---|---|
| `index.js` | Login, proteção CSRF, `/status`, `/sincronizar` e agendador; monta as rotas de cada tela |
| `server/rotas/<tela>.js` | Rotas de uma tela (`lavouras.js`, `contratos.js`) |
| `server/*.js` | Cliente da API, sincronização, banco e os cálculos de cada tela (funções puras, testadas) |
| `web/Portal.jsx` | Cabeçalho com o menu de telas (`?tela=...` na URL) |
| `web/telas.js` | Lista das telas do menu, com a permissão de cada uma |
| `web/<tela>/` | Componentes da tela (`lavouras/`, `contratos/`, `suprimentos/`) |
| `server/suprimentos/` | Fluxo de compras: regras, banco e planilha (.xlsx) |
| `api/index.js`, `vercel.json` | Site publicado na Vercel: login, perfis de acesso por tela e banco no Supabase |
| `web/comum.js`, `web/ui.jsx` | Cores, estilos e peças comuns: `TopoTela`, `Painel`, `Kpi`, `SeletorMultiplo`, `BarraAndamento` |

**Tela nova:** crie `web/<tela>/`, as rotas em `server/rotas/<tela>.js` (montadas no `index.js`), a tabela em
`sql/postgres.sql` e `sql/mysql.sql` se precisar de dados novos da SSCrop, e uma linha em `web/telas.js`.

Ele segue o mesmo formato do módulo do agente de atividades:
backend Express, tela React e tabelas com prefixo próprio (`sscrop_`) no banco do portal.

## Compras (notas fiscais de compra)

Extrato por produto das notas recebidas no receptor de notas da SSCrop (`server/notas.js`, `server/rotas/compras.js`,
`web/compras/Compras.jsx`; permissão `podeVerCompras`, padrão: quem pode sincronizar).

- **Quais notas:** NF-e de `GET /nfe_receiveds` e NFS-e tomadas de `GET /nfse_receiveds`, emitidas desde
  `SSCROP_NOTAS_DESDE` (padrão 2025-07-01; `filters[g_emission_date]`). Ficam fora: NF-e cancelada, denegada ou recusada
  (manifestação "desconhecimento"/"nao_realizada"), NFS-e cancelada/substituída e NFS-e prestada (é venda). Arquivadas
  entram e só aparecem com "Incluir notas arquivadas". Tabelas `sscrop_notas_compra` e `sscrop_notas_itens`.
- **Itens:** do **XML de cada NF-e** (`GET /nfe_receiveds/{id}/download.xml`, pelo id da nota), baixado uma vez, em
  segundo plano depois de cada sincronização (fila própria; ~2 s por nota; a primeira carga, ~4.400 notas, leva umas
  2,5 h). Enquanto o XML não chega, valem os itens da própria lista (`items`). XML 404: tenta de novo depois de 7 dias.
  NFS-e: um item por nota (descrição do serviço, quantidade 1, valor líquido).
- **Extrato:** itens agrupados por descrição e unidade. Quantidade e valor total somados; valor unitário = total ÷
  quantidade (média do período), com o menor e o maior e o da última compra. Valor do item = vProd − vDesc. Clicando no
  produto, cada compra (nota, fornecedor, destinatário, quantidade, unitário, total); clicando num fornecedor, filtra.
- **Só o que movimenta o financeiro** (padrão; `&operacoes=todas` traz tudo) — `server/cfop.js`: a natureza da
  operação pelo CFOP de cada item (3 últimos dígitos). Entram compras (x.101–x.128, com ST x.401–x.407), combustível
  (x.651–x.656), ativo (x.551), simples faturamento de entrega futura (x.922), industrialização cobrada (x.124/x.125),
  devoluções, serviços (NFS-e, x.933, transporte, energia, comunicação) e cupom ECF (x.929). Ficam de fora remessas e
  retornos (armazém, comodato, demonstração, conserto, industrialização, exportação, uso fora), transferências,
  bonificação/brinde/amostra, consignação, vasilhame, "outras" (x.949), a entrega física da venda já faturada
  (x.116/x.117) e a remessa por conta e ordem (x.923) — essas duas duplicariam o valor da nota de faturamento/venda.
  Item sem CFOP (XML ainda não lido) entra, marcado "a confirmar". O painel "Natureza das operações" mostra o que entrou
  e o que ficou de fora, com os CFOPs.
- **Classificação na estrutura da planilha (tipo > grupo > produto)**, ex.: Insumos > Inseticida > Engeo Pleno S —
  `server/classificacao.js`, nesta ordem:
  1. **De/para** feito na tela ("+ Classificar" / "alterar"): descrição → tipo e grupo, tabela `sscrop_compras_de_para`;
     vale para todas as notas com a mesma descrição. `POST /compras/classificacao` `{ descricao, categoria, grupo }`
     (tipo e grupo como em `/compras/filtros`; grupo vazio apaga).
  2. **SSCrop**: a despesa lançada a partir da própria nota (`/debt_credits` D com `nfe_received_id`/`nfse_received_id`,
     tabela `sscrop_despesas_notas`): categoria > tipo de cada item lançado (`/debt_credit_types`, tabela
     `sscrop_tipos_despesa`) e a observação, **encaixada no grupo da planilha** (`server/categorias.js`, tabela `SSCROP`:
     "Fertilizantes" → Fertilizantes e corretivos > Adubos e fertilizantes; "Despesas Fazenda > Peças e Oficina" →
     Oficina geral > Peças e acessórios). Um tipo só → todos os itens da nota; vários → pelo valor do item. Tipos
     **inativos** (desativados ou com "INATIVO" no nome, neles ou na categoria) não se usam. O que não tem lugar na
     planilha (ex.: "Máquinas > Trator", centro de custo) não decide aqui.
  3. **Histórico**: a mesma descrição já agrupada pela SSCrop em outra nota (o agrupamento mais usado).
  4. **Receituário agronômico** para os químicos (`server/receituario.js`): o produto registrado no **Agrofit** (Mapa)
     pelo nome comercial na descrição (ou, nos genéricos, pelo ingrediente ativo) dá a classe → grupo (inseticida,
     acaricida, nematicida → Inseticida; formulação para tratamento de sementes → Tratamento de sementes...). Só procura
     com NCM de químico (3808, 38, 29, 34) ou sem NCM; marca de uma palavra só com NCM 3808 ou cara de insumo. Depois
     **valida com a planilha** (NCM e descrição): "confere" ou "diverge" (o que a planilha diz fica à vista).
     Base: `dados/agrofit.json.gz` — `node scripts/importar-agrofit.js` baixa o CSV de dados abertos do Mapa
     (dados.agricultura.gov.br, "Agrofit — Produto Formulado", ~150 MB) e importa; ou passe o CSV já baixado.
  5. **NCM**: primeiro o que o NCM **é** pela tabela oficial (Siscomex/Receita, `dados/ncm.json.gz` —
     `node scripts/importar-ncm.js`), por capítulo/posição → grupo da planilha (`REGRAS` em `server/ncm.js`: 06 mudas e
     plantas → Plantas, animais e conservação da sede; 3808.91 → Inseticida; 4011 → Pneus...). A planilha confirma
     ("tabela NCM + planilha"); quando discorda, a tabela vence e a tela mostra o que a planilha diz (provável NCM errado
     no cadastro — há muitos: ex. itens com NCM de gasolina em Material elétrico). Nas posições ambíguas (sem regra:
     3808.99, 8536, 8544, parafusos...) decide a planilha: grupo mais comum entre os itens com o mesmo NCM, com a
     confiança pesando o tamanho da amostra (1 item em 1 = 25%, não decide). A tela mostra a descrição oficial do NCM
     e avisa quando o código não existe na tabela vigente.
  6. **Planilha pela descrição** (item do cadastro mais parecido) e palavras-chave (serviços, sementes, máquinas...).
  7. SSCrop sem lugar na planilha e nada nas outras fontes: "Outros (SSCrop)" > categoria da SSCrop.
  A planilha vem de `dados/catalogo-materiais.json.gz` (`node scripts/importar-catalogo.js <pasta das planilhas>`;
  reiniciar o portal). O produto aberto mostra as quatro fontes lado a lado (SSCrop, receituário, NCM, descrição).
- **Escrita**: *sentence case* (só a primeira letra maiúscula, com acentos; siglas e códigos preservados: EPI, 974GLT),
  como pedem os guias de estilo da Microsoft, do Google (Material e documentação), IBM Carbon, Atlassian e GOV.UK. Os
  nomes da planilha são escritos por extenso em `TIPOS`/`GRUPOS` de `server/categorias.js` (grupos repetidos, como
  CANTINA e CANTINA/REFEITORIO, viram um só).
- **Extrato** sintético (por produto) ou **analítico** (nota a nota com os itens: `GET /compras/analitico`, de 50 em 50
  notas). Resumo por tipo > grupo > produto (os 30 de maior valor por grupo); clique no tipo/grupo filtra a tela (`&categoria=&grupo=`), no produto busca por ele.
- A lista `/nfe_receiveds` não aceita o filtro por `updated_at` (dá erro 500): a cada sincronização ela é lida inteira
  desde a data (~22 páginas).

### Fornecedores agrupados e filtro de vários

O filtro **Fornecedor** de Compras tem busca (digite parte do nome, o CNPJ ou o CPF) e aceita vários fornecedores (`&fornecedores=<id>,<id>`). Os nomes das notas que são a mesma empresa aparecem como um fornecedor só (`server/fornecedores.js`): mesma raiz de CNPJ (matriz e filiais), mesmo CPF, ou o mesmo nome sem acentos, pontuação, forma jurídica (Ltda, ME, EPP, EIRELI, S/A) e sem o CNPJ que os MEIs trazem no começo do nome. O cartão "Fornecedores" conta os grupos.

### Exceções para validação

Painel em Compras (e `GET /compras/excecoes`, com `&formato=csv` para baixar): produtos em que as fontes não batem. A classificação não muda sozinha; o produto fica na lista até ser validado pelo de/para (botão **Validar**), e aí sai. Tipos (`server/excecoes.js`): lançamento da SSCrop × receituário agronômico; classificação × tabela oficial do NCM; NCM da planilha incompatível com a tabela; NCM inexistente; categoria da SSCrop sem lugar na planilha; item sem CFOP.

## Suprimentos (fluxo de compras)

Tela `?tela=suprimentos`, com **login próprio do fluxo** (cookie `gs_sup`, senha com scrypt, sessão de 7 dias). No
primeiro acesso a tela pede o administrador; depois ele cadastra os usuários na tela **Usuários** do menu (só para o administrador), com os
**perfis de acesso** e a **alçada** (valor máximo em R$ de pedido que a pessoa aprova; vazio = sem limite). Tabelas `sup_*` no banco do
portal; nada é gravado na SSCrop.

**Perfis de acesso** (tela Usuários › Perfis de acesso; tabela `sup_perfis`, coluna `sup_usuarios.perfis`): cada perfil é uma tabela
tela × **Ver / Incluir / Editar / Excluir** (Solicitações, Cotação/mapa, Trocar comprador, Pedido direto, Pedidos aprovados · NF,
Recebimento e envio, Lavouras, Contratos, Compras, Financeiro; lista em `RECURSOS`, `server/suprimentos/fluxo.js`). O usuário tem um ou
mais perfis (vale a soma); **Administrador** vê e faz tudo. Quem aprova não entra no perfil: é o vínculo do cadastro + alçada. As rotas
checam `logado(fn, 'recurso.acao')`; as regras do fluxo continuam perguntando por papéis (comprador, almoxarife...), que vêm das
permissões (`PAPEL_DA_PERMISSAO`). Na primeira abertura da tela Usuários, um perfil é criado por papel antigo (ids `padrao-*`, com o
que o papel fazia) e marcado nos usuários; cadastro sem perfil (`perfis` nulo) continua valendo pelos papéis. Os perfis ficam 30 s em
memória (salvar limpa no mesmo servidor; nos outros, a mudança vale em até 30 s).

**Senha**: "Esqueci minha senha" na tela de login manda um link por e-mail (`?redefinir=token`, vale 1 hora, uso único; tabela
`sup_senha_reset`); a senha nova derruba as sessões abertas e já entra. "Trocar senha" fica no menu do nome (canto direito).

Fluxo (cada etapa é uma coluna do painel, com o tempo na etapa e a prioridade):

1. **Solicitação**: aplicação direta ou estoque (com o ponto de estoque), prioridade (normal ou urgente), fazenda, safra, data de
   necessidade e itens do cadastro da SSCrop (tipos de despesa de insumo, combustível e outros, com a unidade) ou
   item livre. Aplicação direta: o **imobilizado** (máquina) do cadastro da SSCrop, com código (IMOB…), descrição,
   marca, chassi/placa e ano de fabricação (vêm no bloco `machine` dos tipos de despesa do grupo Máquinas; também saem na
   planilha e no PDF da cotação para o fornecedor). Rascunho → enviar para aprovação.
2. **Aprovação** por quem tem o papel (não aprova a própria, salvo administrador). Reprovada volta ao solicitante.
   **Para qual comprador vai** (Usuários › Distribuição entre compradores, só o administrador escolhe o modo):
   **quem abrir a cotação primeiro** (padrão: fila livre, todos os compradores veem; quem abre assume) ou **pela
   categoria dos itens** (cada categoria da SSCrop tem um comprador; vale a categoria com mais itens, empate: a do
   primeiro item; sem regra: fila livre). A compra fica só com o comprador dela (cotação, mapa, pedidos); o papel
   **Gestor de compras** troca o comprador no detalhe da solicitação, com o motivo no histórico.
3. **Cotação** (comprador): inclui os fornecedores (sugere os das notas de compra, com CNPJ) e baixa para cada um a
   **planilha** (Excel com as células amarelas para preço, marca e condições, e um código oculto
   `COT:<cotação>:<fornecedor>`) ou o **PDF** (página para imprimir). A resposta: subir a planilha devolvida (lida
   sozinha; planilha de outro fornecedor é recusada) ou anexar o PDF e digitar os preços. Cada item tem a
   **situação**: cotado, **não tem** (sem preço) ou **similar** (outro item equivalente, descrito em marca/obs.).
   **Cotação no PDF do próprio fornecedor** (`server/suprimentos/pdf.js`): o portal acha a linha de títulos da tabela
   e tira cada valor da coluna do título: quantidade, unitário (o final/líquido vence o de tabela, cadastro ou bruto),
   total (total/líquido; "Valor" sozinho é o bruto); colunas de desconto, imposto (IPI, ST, ICMS), NCM e marca não
   viram preço. Se quantidade × unitário não bate com o total (desconto ou imposto no item), o preço é o total ÷ a
   quantidade. Linhas de total ("TOTAL PEÇAS") não viram item. As condições saem pelos rótulos: condição/forma/prazo
   de pagamento, validade (data, a última de "De … até …", ou "N dias" da emissão), prazo de entrega (dias ou data −
   emissão), valor do frete e o desconto do orçamento (só o que não está nos itens: soma dos itens + frete − total
   geral). Sem cabeçalho reconhecido, vale o jeito antigo (os dois últimos valores da linha).
   **Cotação em imagem ou PDF escaneado** (`server/suprimentos/ia.js`): foto/print (PNG, JPG, WEBP) e PDF sem texto
   (ou em que o leitor não achou linhas com preço) são lidos pela IA (Claude, modelo `claude-opus-5-5`, pela API da
   Anthropic): itens, preço final unitário, condições, frete e desconto, no mesmo formato do PDF, para o comprador
   conferir antes de salvar ("Lido pela IA"). O arquivo vai para a API da Anthropic. Só funciona com
   `ANTHROPIC_API_KEY` no `.env` e nas variáveis do Vercel; sem ela, a imagem só fica anexada. Cada item da solicitação é ligado a uma linha do fornecedor: pelo
   **de-para** já feito com esse fornecedor, pelo **código da peça** (no código, descrição ou observação do nosso
   item) ou pela **descrição** (palavra cortada vale: RESFRIAME = RESFRIAMENTO). Descrição só parecida vira
   **sugestão** (em amarelo, para conferir); o que não ligou, o comprador vincula na lista. Ao salvar, os vínculos
   ficam no de-para do fornecedor (`sup_depara_fornecedor`, chave: raiz do CNPJ) para a próxima cotação dele.
4. **Mapa de cotações**: itens × fornecedores, menor preço de cada item (US$ convertido pela PTAX; empate: menor
   prazo), total de cada proposta com frete, a sugestão (menor por item) e o melhor fornecedor único. O comprador
   escolhe por item e gera **um pedido por fornecedor**. Célula vazia: "não tem" (o fornecedor disse) ou "sem preço".
   Quem não cotou tudo ganha o **total equalizado** (os itens que faltaram pelo menor preço dos outros), para
   comparar igual com igual. Item sem fornecedor **nunca some**: ao gerar os pedidos, cada um é **recotado** (vai
   para uma solicitação nova, já aprovada, com a origem anotada) ou **retirado** com motivo; os dois ficam marcados
   nos itens e no histórico.
   Item que a direção **não autoriza** (caro demais, por exemplo): "Não autorizar" no mapa, com o motivo obrigatório.
   Ele sai das linhas, dos totais e da escolha, não entra em nenhum pedido e aparece em "Itens fora da compra" (na
   tela e no mapa em PDF); até gerar os pedidos, dá para autorizar de novo.
   **Máquina de uso no estoque** (opcional): na solicitação de Estoque dá para escolher a máquina do cadastro; ela segue
   como na aplicação direta (código, descrição, marca, chassi, ano) na aprovação, na planilha e na cotação impressa, no
   mapa, no pedido impresso e no romaneio, e no destino ("Estoque · ponto · fazenda · uso: máquina").
   **Observações em todas as etapas**: a observação de cada item e a geral da solicitação aparecem na cotação (tela,
   planilha do fornecedor, junto da descrição, e cotação impressa), no mapa (tela e PDF), no pedido (tela, impressão e
   e-mail/página de aprovação), no recebimento e no romaneio (janela e impresso). O item do pedido guarda a observação
   (`sup_pedido_itens.observacao`); pedidos gerados antes disso ficam sem ela.
   **Mapa em PDF**: A4 deitado, com os três totais no alto (menor preço por item, melhor fornecedor único, escolhido),
   o escolhido marcado com ✔ (sai em impressora preto e branco) e as assinaturas do comprador (com a data da
   impressão) e do aprovador.
   **Anexos do mapa** (abaixo do mapa): o comprador anexa arquivos à cotação (justificativa da escolha, proposta extra,
   catálogo); todos que abrem a solicitação veem e baixam. As propostas de cada fornecedor continuam na cotação.
5. **Aprovação do pedido** pela alçada (valor do pedido em R$). Reprovado ou cancelado: a cotação volta ao mapa.
   **Pedido direto** (botão "+ Pedido direto" no topo de Suprimentos, ao lado de "+ Nova solicitação"; depois de lançado aparece em Pedidos aprovados · NF): compra feita fora da solicitação de compras,
   registrada quando a nota chega. Escolhe a nota do receptor da SSCrop (fornecedor, valor e itens vêm dela; fica
   faturado) ou, se ela ainda não chegou, digita fornecedor e itens (fica aprovado; a nota é ligada depois). Campo
   **Responsável pela Compra** cadastrável (nome novo é cadastrado ali mesmo; dá para corrigir ou tirar da lista).
   **Destino** obrigatório, como na solicitação: Estoque (ponto de estoque, Almoxarifado de início) ou Aplicação
   direta (máquina/imobilizado). Em Pedidos aprovados, clicar no código do pedido direto abre os detalhes (destino,
   fazenda, responsável, NF, itens) e "Informar/Alterar destino" (perfil Pedido direto · Editar ou Incluir). A busca da
   nota, quando não acha nada, puxa na hora da SSCrop as notas dos últimos 3 dias (a nota que chegou no receptor depois
   da sincronização das 06h), no máximo a cada 2 min. Na ciência do recebimento o nº da NF já vem preenchido.
   Não passa por aprovação (fica registrado quem lançou), e uma nota só fica em um pedido. Em **Recebimento e
   envio** ele segue o mesmo caminho do pedido da solicitação: o comprador (ou o almoxarifado) recebe no CD e manda por
   romaneio (um por pedido direto), ou informa que o fornecedor entregou direto na fazenda, onde o almoxarifado confirma. Os diretos recebidos na fazenda antes
   dessa regra continuam na aba Entregues, em "Pedidos diretos recebidos na fazenda".
   **Consulta**: aba *Pedidos diretos* (quem lança pedido direto, vê os pedidos aprovados ou o recebimento): todos os
   diretos, com filtro A receber / Entregues / Cancelados e busca; clicar abre o pedido lançado (destino, NF, itens e
   o **recebimento na fazenda**: saldos por item e quem deu ciência, quando; dá para dar ciência dali). O cancelado
   também abre, com o motivo.
   Com todos os pedidos ativos aprovados, a solicitação fica **concluída** (a impressão do pedido só sai aprovada,
   com o nome de quem aprovou).

**NF (à parte do fluxo)**: aba *Pedidos aprovados · NF*. O portal sugere as notas do receptor de notas (mesma raiz de
CNPJ; sem CNPJ, pelo nome sem palavras genéricas como LTDA/MAQUINAS), a partir de 15 dias antes do pedido, pontuando
valor e itens.

**Recebimento e envio** (aba *Recebimento e envio*). Pedido da solicitação e pedido direto seguem o mesmo caminho:
- **No CD**: quem recebe, monta o romaneio e informa a entrega direto na fazenda são os **compradores** (e o
  almoxarifado): permissão *Recebimento e envio · Incluir*.
- **No destino final (fazenda)**: **só o almoxarifado** confirma (a chegada do romaneio e o recebimento direto na
  fazenda): permissão *Recebimento e envio · Editar*, que é o que faz o papel **almoxarife**. Quem pediu não confirma.
O destinatário do romaneio e quem confirma na fazenda são escolhidos entre os usuários do almoxarifado (ou só o nome
de quem recebe, sem usuário). A mercadoria chega no **CD da cidade** e de lá vai ao destino (inclusive o ponto *Almoxarifado* da fazenda), ou vai direto à fazenda:
- **Onde o fornecedor entregou**: ao receber, o comprador escolhe **No CD** (conferência agora e depois o romaneio)
  ou **Direto na fazenda**. Na fazenda não há conferência no CD nem romaneio: ele escolhe quem confirma lá
  (alguém do almoxarifado da fazenda), que recebe um e-mail e o aviso no sino e confere item a item na
  ficha da solicitação ou na aba, e o que confirmar já conta como **entregue no destino** (recebimento com `no_destino`).
  "Desfazer entrega na fazenda" volta o pedido a aguardar. O que faltar continua a receber.
- **Conferência por item** (`RC-…`): quantidade recebida (parcial vale; o resto fica "a receber"), divergência
  (falta, avaria, item errado, sobra; exige descrição), nº da NF e foto/canhoto.
- **Romaneio** (`RM-…`): do CD ao destino da solicitação ou do pedido direto (máquina/fazenda ou ponto de estoque; o do pedido direto não tem solicitação: `sup_envios.solicitacao_id` vazio), com
  motorista, veículo e quantidades (envio parcial vale). Impresso com assinaturas de expedição, motorista e recebimento.
- **Destinatário** do romaneio (obrigatório): um usuário do portal (começa em quem pediu) ou só o nome de quem recebe (botão "Não usa o portal"). Sai na tela, na ficha da solicitação e no romaneio impresso (também no bloco "Recebimento no destino"). Sendo usuário, recebe um e-mail ("Romaneio RM-… a caminho", com os itens e o link da solicitação) e o aviso no sino do portal até confirmar a chegada. Falha no e-mail não trava o envio: o histórico registra se o alerta saiu.
- **Chegada**: o almoxarifado (o destinatário ou outro almoxarife) confere item a item (quantidade que chegou, divergência e observação; chegou menos exige divergência descrita). Vale como entregue o conferido; a diferença fica registrada (`dif_chegada`, no romaneio impresso e no histórico), não volta ao CD. Cancelar o romaneio (em trânsito) devolve os itens ao CD.
- Nas listas, o documento principal de cada romaneio é o pedido (PC, com o fornecedor); a solicitação aparece como referência.
- Saldos por item (`fluxo.saldosPedido`): pedido, recebido, a receber, no CD, em trânsito, entregue; no
  detalhe da solicitação, seção *Recebimento e entrega*.

**Excluir solicitação**: o administrador, enquanto não há pedido aprovado; quem pediu, enquanto em rascunho, em
aprovação ou reprovada. Confirma digitando o número (SC-…); apaga tudo que é dela.

**Notificação de etapa** (sino no topo do portal, `web/Sino.jsx`): quando uma solicitação chega numa etapa em que o
usuário age, ela aparece no sino com o número de pendências (também na aba do navegador, "(2) Portal…"). Quem age:
aprovador (aprovar a solicitação, menos a própria), comprador (abrir a cotação, lançar as propostas, escolher e gerar
os pedidos), aprovador de pedido dentro da alçada (aprovar o pedido) e quem pediu (corrigir a reprovada); o
administrador age em todas. Regra em `fluxo.acaoPara`, rota `GET /sup/pendencias`; o cartão do quadro mostra
"Com você: …" e "Minhas pendências" usa a mesma regra. O sino confere a cada minuto e ao voltar para a aba; com a
permissão do navegador (pedida no primeiro clique no sino), uma etapa nova mostra o aviso do sistema.

**Fluxo de aprovação por vínculo** (tela Usuários, bloco "Fluxo de aprovação"): cada solicitante tem **quem aprova as
solicitações dele** e **quem aprova os pedidos dele**; sem os dois vínculos, a solicitação não sai do rascunho. A
solicitação vai só para o aprovador vinculado. O pedido nasce com o aprovador de pedido do solicitante como "da vez"
(`sup_pedidos.aprovador_atual_id`): se o valor passa da alçada dele, ele aprova e a vez segue para o **superior**
(e assim por diante, pulando inativos; sem ciclos); quem não tem superior é o topo e aprova qualquer valor. Cada
passo fica no histórico ("passa da alçada (até R$ 1.000,00), segue para …") e o próximo recebe o e-mail na hora. O
administrador pode decidir em qualquer etapa, no lugar de quem é a vez (registrado como "no lugar de …"; com alçada
vazia encerra, com alçada vale a de quem era a vez), mas não recebe os e-mails nem as pendências dos outros. Itens
enviados antes dos vínculos seguem a regra antiga (papel e alçada). Regras em `fluxo.js` (`proximoAprovador`,
`cadeiaAprovacao`, `cicloSuperior`, `podeAprovarSolicitacao`, `podeAprovarPedidoAgora`); o detalhe do pedido mostra a
cadeia ("com Henrique (até R$ 1.000) → Diretor").

**Aprovação por e-mail**: ao enviar uma solicitação para aprovação, cada aprovador (papel "Aprova solicitações";
quem pediu não recebe, salvo o administrador) recebe um e-mail com o resumo e os botões **Aprovar** e **Reprovar**.
Ao gerar os pedidos, recebem os aprovadores de pedido cuja alçada cobre o valor. **Aprovar** registra na hora: o
link abre a página do portal (`GET /sup/email/:token`, sem login), que aprova sozinha pelo JavaScript (`POST`) quando
aberta num navegador de verdade e visível. Quem só lê a página (verificadores de link) não aprova, e acesso que parece
automático (`fluxo.pareceAutomatico`: robô, navegador sem tela) vê o botão de confirmar. **Reprovar** abre a página
para escrever o motivo. O link é de cada pessoa, de
uso único, vence em 7 dias e só o hash fica no banco (`sup_aprovacao_email`); ao usar, o portal confere de novo o
papel, a alçada e a etapa (se outro já decidiu, mostra quem e quando). O histórico diz de onde veio a decisão e o
dispositivo (`fluxo.descreverDispositivo`, pelo navegador): "Solicitação aprovada pelo e-mail no celular (iPhone ·
Safari)", "pelo portal no computador (Windows · Edge)", "pelo Outlook" (o mesmo nos pedidos). As regras são as mesmas do portal (`decidirSolicitacao` e `decidirPedido`). Envio por SMTP
(`server/email.js`, variáveis `SMTP_*` no `.env.example`); sem `SMTP_HOST` fica em modo teste e grava os e-mails
em `dev/.dados/emails/`. `EMAIL_TESTE_PARA` manda todos para um endereço só; `PORTAL_URL` é o endereço dos links. Embaixo dos botões, **Reprovar com o motivo**: um
link para cada motivo pronto (`fluxo.MOTIVOS_REPROVACAO`: valor acima do orçamento, compra não necessária agora, já
tem no estoque, item ou especificação errada) reprova na hora com aquele motivo, como o Aprovar; "Outro motivo" abre
a página para escrever (campos de texto e caixas de seleção não funcionam dentro do e-mail no Outlook). O e-mail e a página do link
usam o layout do quadro "Solicitação · itens" do portal. **Reenviar para aprovação** (botão na solicitação em
aprovação, para quem pediu ou o administrador; no pedido em aprovação, para o comprador) manda um link novo a cada
aprovador e registra no histórico (`POST /sup/solicitacoes/:id/reenviar-aprovacao`, `/sup/pedidos/:id/reenviar-aprovacao`). Reenviar o
mesmo item é travado por 1 minuto (clique duplo).

**Copiar link de aprovação** (ao lado de Reenviar, para as mesmas pessoas): gera o link da página de aprovação para o
aprovador da vez, sem mandar e-mail, para quem copia mandar pelo WhatsApp, Teams etc. A janela tem "Copiar link",
"Mandar pelo WhatsApp" e, no celular, "Compartilhar…". O link abre só o quadro com Aprovar/Reprovar (cabe no celular),
decide como aquele aprovador, vale 7 dias e uma vez. O histórico registra "Link de aprovação copiado para …" e a
decisão "pelo link" (`POST /sup/solicitacoes/:id/link-aprovacao`, `/sup/pedidos/:id/link-aprovacao`; coluna
`sup_aprovacao_email.canal = 'link'`, que não conta na trava de reenvio do e-mail). O endereço diz o que é:
`…/sup/aprovacao/solicitacao-SC-00030/<token>` ou `…/sup/aprovacao/pedido-de-compra-PC-00021/<token>` (o nome não é
conferido; vale o token).

**Solicitação para imprimir** (botão "🖨 Imprimir" no alto da solicitação; `GET /sup/solicitacoes/:id/imprimir`): uso
interno, com os dados (situação, tipo, prioridade, local, safra, estoque, datas, solicitante, aprovador, comprador), a
máquina, as observações (da solicitação e do aprovador; o motivo, se reprovada), os itens com a situação de cada um e as
assinaturas do solicitante e da aprovação.

**Desconto da proposta** (janela da resposta do fornecedor, "Desconto (valor)", na moeda da proposta; também na planilha
da cotação, linha "Desconto (valor)"): sai do total como o frete entra (itens + frete − desconto) no mapa (tela e PDF), no
pedido gerado (`sup_pedidos.valor_desconto`), no quadro de aprovação do pedido e no pedido impresso. Vale para a proposta
inteira: se só parte dos itens for comprada do fornecedor, o desconto continua no pedido (acerte a resposta antes de
gerar). **Editar resposta / Ver proposta**: antes de gerar os pedidos o comprador edita a resposta; depois (ou para quem
não é o comprador) o botão "👁 Ver proposta" abre a mesma janela só para leitura.

**Atualizar produtos** (no topo da tela Suprimentos, ao lado de "Sincronizar agora", e no formulário da solicitação, junto da busca de itens): traz da
SSCrop só o cadastro de produtos (`/debt_credit_types`) e as unidades, sem a sincronização inteira (cerca de 1 minuto),
para o item cadastrado hoje aparecer na busca. No plano grátis do Vercel o agendamento automático roda uma vez por dia;
este botão cobre o resto. Quem abre ou edita solicitação (ou o comprador); no máximo uma vez a cada 2 minutos.

**Sugestão de frete** (janela da resposta, "🚚 Sugerir frete pelo histórico", em R$): o frete vira % do valor dos itens
e a sugestão é a mediana do % nos fretes já pagos: NF-e de compra com frete destacado na nota (`vFrete` do XML, em
`sscrop_notas_compra.valor_frete`, com `valor_produtos`, `mod_frete` e o município de entrega) e pedidos do portal com
frete. Procura, nesta ordem, o mesmo fornecedor (raiz do CNPJ), fornecedores da mesma cidade e da mesma UF (cidade/UF do
fornecedor vêm da lista de notas da SSCrop); dentro do grupo, se houver 3 ou mais compras de valor parecido (de 1/3 a 3×
o valor cotado), usa só elas. Mostra a faixa e os fretes usados; "Usar" põe o valor no campo. Frete pago à transportadora
(CT-e, FOB sem frete na nota) não está na API da SSCrop e não entra. Os totais do XML das notas antigas são lidos uma
vez, em segundo plano, depois do XML das notas novas.

**Observação do aprovador**: o comentário escrito ao aprovar a solicitação (portal, e-mail, link ou Outlook) fica em
`sup_solicitacoes.aprovacao_obs` e aparece, em azul, no quadro de dados da solicitação e no alto de cada etapa
(cotação, mapa, pedidos, recebimento, romaneio), no mapa em PDF e no quadro de aprovação do pedido. Não vai para os
documentos do fornecedor (planilha de cotação, pedido impresso). Reprovar apaga.

**Aprovar recusando itens** (solicitação com 2 ou mais itens): o aprovador marca os itens que não quer e aprova o
restante, com o motivo (obrigatório). No portal, a coluna "Recusar" na lista de itens (o botão vira "Aprovar sem N
itens"); no e-mail, o link "Aprovar recusando algum item…" abre a página do link com as caixas de marcar; no cartão do
Outlook, uma caixa "Recusar" por item, e o Aprovar manda os marcados. Os recusados ficam com a situação
`recusado` (e o motivo) em `sup_solicitacao_itens`, aparecem riscados "recusado na aprovação", não vão para a
planilha/impressão da cotação, para a digitação dos preços, para o mapa nem para o pedido, e não contam na
distribuição por categoria. Recusar todos não vale: aí é reprovar. O histórico diz "Solicitação aprovada pelo e-mail
…, sem o item 2. X (recusado)" com o motivo.

**Aprovar dentro do Outlook** (`server/outlook.js`): com `OUTLOOK_ORIGINATOR` no ambiente (e sem `OUTLOOK_CARTAO=nao`),
o e-mail leva também um
cartão (Adaptive Card, "mensagem acionável") com o quadro do e-mail redesenhado para o cartão (número grande, campos
em 2 colunas, itens e total; pensado para o celular) e, embaixo, Aprovar (na hora) e Reprovar (lista dos motivos
prontos e complemento opcional). No Outlook aparece só o cartão (`hideOriginalBody`); quem não vê cartões (outros
leitores, ou quem o provedor da Microsoft ainda não libera) vê o e-mail normal com os botões que abrem a página do
link. Os botões funcionam dentro do Outlook (computador, web e celular) sem abrir página. O clique chega em `POST /sup/email-outlook`
com um token assinado pela Microsoft. Desde 06/2026 é um token do Microsoft Entra (Token Type AAD-OBO) emitido para
o aplicativo do Entra ligado ao provedor: conferidos assinatura (chaves públicas da Microsoft), organização
(`OUTLOOK_TENANT_ID`), público (`OUTLOOK_APP_ID` ou `OUTLOOK_APP_ID_URI`), que quem pediu é o serviço de ações da
Microsoft e a validade; o formato antigo (emissor substrate.office.com) continua aceito. O token do link vai no
corpo; quem clicou tem de ser o dono do link, e valem as mesmas regras do portal. Token recusado fica no log com o
motivo e os dados do token (sem o token). O Outlook troca o cartão por "✓ SC-… aprovada por … em …". Outros
leitores de e-mail continuam com os links para a página de confirmação. Para ligar: (1) no Microsoft Entra, criar o
aplicativo (Registros de aplicativo › Novo registro, só esta organização); (2) no portal de provedores
(https://aka.ms/ActionableMessagesPortal), novo provedor com Token Type AAD-OBO, o ID do aplicativo, o e-mail
remetente, o domínio https://gruposete.vercel.app e o escopo ("Test users" vale logo para os e-mails listados;
"Organization" precisa da aprovação do administrador); (3) no aplicativo, "Expor uma API": o App ID URI gerado, um
escopo e o cliente `48af08dc-f6d2-435f-b2a7-069abd99c086` autorizado; (4) na Vercel, `OUTLOOK_ORIGINATOR` (Provider
Id), `OUTLOOK_TENANT_ID`, `OUTLOOK_APP_ID` e `OUTLOOK_APP_ID_URI`. Só funciona pelo site
publicado: a Microsoft não chama `localhost`.

Arquivos: `server/rotas/suprimentos.js` (rotas em `/sup`, JSON de até 15 MB só nelas, para os arquivos em base64),
`server/suprimentos/fluxo.js` (regras puras: etapas, mapa, alçada, sugestão de NF), `server/suprimentos/repo.js`
(banco), `server/suprimentos/xlsx.js` (gera e lê .xlsx sem dependências), `web/suprimentos/`. Anexos ficam no banco
(até 10 MB cada). Unidades (`/units`) e pontos de estoque (`/stock_points`) vêm na sincronização dos cadastros.


**Cabeçalho do pedido impresso:** os dados de faturamento da fazenda da solicitação (razão social, CPF/CNPJ, inscrição
estadual, endereço, contato) vêm da tabela `sup_faturamento` (uma linha por fazenda da SSCrop). Sem linha para a fazenda,
o pedido sai sem esse bloco. Os dados ficam só no banco, fora do código.

## Auditoria (recebimentos de insumos × notas fiscais)

Aba **Auditoria** (perfil de acesso: Auditoria · Ver). Cruza, nota a nota, as notas fiscais de compra dos fornecedores
de insumo (receptor da SSCrop) com os **recebimentos de insumos** lançados na SSCrop (`/agro_input_receipts`: entrada
física no estoque de um item de compra, com o nº da NF no documento). O objetivo é achar nota emitida sem entrada no
estoque.

- **Cartões no topo**, clicáveis, um por situação, com nº de notas e valor: **sem recebimento** (o alerta; aberto por
  padrão, da mais antiga para a mais nova, com há quantos dias), quantidade diferente, recebida pelo pedido, recebido
  sem nota e recebida. Em "Outras situações": recebimento conjunto, unidade a conferir, despesa que não é insumo e
  "não é compra"; e "Todas as notas de compra".
- Filtros: safra (período de emissão; abre na safra atual: a padrão da SSCrop, senão a que contém hoje), fornecedor
  (nome ou CNPJ) e busca (NF, produto, documento, pedido). Filtros, fornecedor e nota aberta ficam no endereço: o link
  copiado abre a mesma visão.
- Clicar numa nota abre o **dossiê**: a conclusão em palavras, os dados da nota (chave de acesso com copiar e consulta
  na SEFAZ), os itens, os recebimentos ligados e **como** foram ligados (nº da NF ou despesa da nota, mesma quantidade,
  saldo do pedido) e o pedido de compra (comprado × recebido × saldo). ‹ › ou as setas do teclado passam de nota; Esc fecha.
- **DANFE**: ao lado do nº de cada NF-e (lista, dossiê, nota citada no recebimento e NF-e vinculada ao lançamento), "PDF"
  abre em outra aba o PDF que a SSCrop gera (`/nfe_receiveds/{id}/download.pdf`, buscado na hora, sem guardar no banco).
  NFS-e não tem PDF na API da SSCrop.
- Fornecedor escolhido: CNPJ, o nome da pessoa na SSCrop (pode ser outro: notas da Mosaic Potássio, pessoa
  "STRATOS LTDA", mesmo CNPJ) e todas as notas dele, nota a nota, recebida ou não (as sem recebimento em vermelho).
  Abaixo, recolhido, "Pedidos de compra na SSCrop": os itens de pedido de insumo da safra escolhida (ex.: o contrato)
  com o comprado, o recebido e o saldo a receber.
- Regras: o recebimento que aponta o item da despesa lançada a partir da nota também conta, mesmo com outro nº no
  documento; tonelada vira kg e recebimento em t para nota em kg (ou o contrário) é convertido; diferença acima de 20%
  vira "unidade a conferir". Nota lançada como despesa de outro tipo (não insumo) não entra no estoque.
- **Pelo pedido**: recebimento lançado com o nº do pedido, sem o da NF. Primeiro pela mesma quantidade (recebida de 15
  dias antes a 120 depois da emissão); depois pelo saldo recebido em cada item de pedido, para as notas do mesmo
  produto emitidas até 15 dias depois do último recebimento. Fica separado das recebidas: conferir.
- CFOP que não é compra (devolução x.201/x.202, remessa por conta e ordem x.923, bonificação x.910...) fica em
  "não é compra", fora dos totais.
- Filtros ativos aparecem como etiquetas com × (remove um por um) e "limpar filtros". O quadro de pedidos também segue os
  filtros: safra, situação (os itens de pedido dos recebimentos da lista; em "sem recebimento", os com saldo a receber)
  e busca; "ver todos da safra" mostra o resto.
- **Não é insumo**: nota sem nenhum produto no cadastro de insumos da SSCrop ganha a etiqueta "não parece insumo" (só
  sugestão: não sai do alerta sozinha). No dossiê, "Marcar como não é insumo" pede o motivo e tira a nota do alerta;
  fica o histórico (quem, quando, por quê) e dá para desfazer. Perfil de acesso: Auditoria · Editar. Tabela
  `auditoria_classificacoes` (só acrescenta linhas; a última de cada nota vale).
- **Recebido sem nota**: clicar abre o lançamento na SSCrop (data, documento, quantidade, ponto de estoque, placa,
  frete, valor da NF informado), a **forma** (pelo nº do pedido, por nota fiscal, outro documento ou sem documento), o
  pedido de compra (comprado × recebido × saldo, observação) e, se cita NF, se ela está no receptor (do mesmo
  fornecedor ou de outro emitente). Só entram recebimentos a partir de 30 dias depois da nota mais antiga do receptor
  (antes disso a nota não está lá). O cruzamento usa também as notas emitidas até 120 dias antes do período: o
  recebimento do começo da safra pode ser de nota emitida na anterior.
- Fornecedor = **raiz do CNPJ** (8 primeiros dígitos: matriz e filiais juntas). A nota costuma vir da filial e a pessoa
  na SSCrop é a matriz (Mosaic, Sumitomo, Ballagro, L Sete...); o cabeçalho do fornecedor lista os CNPJs.
- A ficha do recebimento sem nota mostra o lançamento da SSCrop em destaque (a forma em letras grandes, data,
  documento, quantidade, insumo) e o pedido com a barra comprado × recebido. Compra lançada pela NF (tipo de documento
  Nota Fiscal) conta como "por nota fiscal", não como pedido.
- A ficha traz também o **lançamento da compra inteiro**, como na SSCrop (data, safra, fazenda, total, pagamento, NF-e
  vinculada, todos os itens com quantidade × unitário, o recebido e os recebimentos de cada um, parcelas, observação), e
  um quadro de **divergências**: data do recebimento inválida ou no futuro, recebimento muito longe do lançamento,
  despesa paga sem nota no receptor, documento NF sem NF-e vinculada, data do lançamento alterada, item recebido a mais,
  item do mesmo lançamento sem recebimento, quantidade na origem diferente.
- Planilha (CSV) da lista aberta, com a conclusão de cada nota.
- Dados: `sscrop_recebimentos_insumos` (carga inteira a cada sincronização, ~20 s) e `sscrop_itens_compra` (itens dos
  lançamentos, vêm com `/debt_credits`; no dia a dia só os lançamentos alterados). O relatório
  `/reports/agro_input_receipts` não é usado: a paginação dele repete linhas e perde ~20% dos recebimentos.

## Financeiro (lançamentos baixados e conciliados)

Tela `?tela=financeiro` (permissão `pode_ver_financeiro`, que por padrão segue a de Compras). Mostra **uma linha por parcela baixada** (paga ou recebida) dos lançamentos da SSCrop (`/debt_credits`), com o documento, as datas (lançamento, vencimento, baixa e conciliação), a conta bancária, a pessoa, o valor pago em R$, os itens (categoria › tipo de despesa/receita, com o valor rateado na parcela) e a observação.

**Validação da safra pelo período**: a data da **baixa** de cada parcela é comparada com o período da safra escolhida (padrão: Safra 25/26, de 01/07/2025 a 30/06/2026):

| Situação | Quando |
|---|---|
| Dentro do período | lançamento da safra e baixa dentro do período |
| Antes do início / depois do fim | lançamento da safra, baixa fora do período |
| Outra safra / sem safra | baixa dentro do período, mas o lançamento está em outra safra (ou sem safra) |

Filtros: conciliação (conciliadas, padrão; baixadas sem conciliar; todas), pagamentos/recebimentos, contas e pessoas (vários, com busca; as pessoas agrupadas por CNPJ/CPF/nome como os fornecedores de Compras), validações (várias), nº do documento (exato, sem zeros à esquerda), mês da baixa e busca (documento, pessoa, itens, observação). Resumos por mês, por conta e por categoria.

**Reclassificar a safra** (permissão `podeReclassificarSafra`, padrão: quem vê o financeiro): marcar parcelas na tabela (ou "Selecionar todas as filtradas") → *Reclassificar safra…* → a safra correta (a mesma para todas, ou a **sugerida pela data da baixa** de cada parcela: a safra principal "Safra AA/BB" cujo período contém a baixa; na entressafra, a que terminou, marcada como aproximada), o alcance (só as parcelas ou o lançamento inteiro) e o motivo. **O portal não altera a SSCrop**: grava em `sscrop_financeiro_reclassificacoes` (uma linha por parcela, com a safra original, a nova, o motivo, quem e quando, e a foto da parcela) e o painel passa a validar pela safra nova; a parcela que saiu da safra aparece como "reclassificada". **Confirmar a safra** (botão "✓ Confirmar" na linha, ou marcar várias → "✓ Confirmar safra"): a safra que está na SSCrop está certa, mesmo com a baixa fora do período. Grava em `sscrop_financeiro_confirmacoes` (quem e quando), vale só enquanto o lançamento continuar nessa safra, sai da contagem de "fora do período" e vira a validação "safra confirmada"; não entra no relatório de ajuste (não há o que mudar na SSCrop). Confirmar tira a reclassificação da parcela e reclassificar tira a confirmação. `POST /financeiro/confirmar` e `/financeiro/confirmar/desfazer`. A lista de lançamentos funciona como lista de pendências: as parcelas já tratadas (reclassificadas ou com a safra confirmada) saem dela, mas continuam nos totais e no painel de validação; o filtro **Situação** da lista (`&tratamento=`) escolhe: não confirmadas (padrão: fora do período e sem tratamento, o que falta tratar), confirmadas, reclassificadas, no período (nada a tratar) ou todas, com a contagem de cada; marcando várias, dá para confirmar, reclassificar ou desfazer em lote.

**Gestão do algodão** (tela Contratos › aba "Gestão do algodão", `?tela=contratos&aba=algodao`; `server/algodao.js`; `GET /contratos/algodao?safra_id=`): cruza os contratos de pluma e caroço da safra (pelo nome da safra) com os talhões dos cultivos de algodão da mesma safra. Produtividade estimada em @/ha de algodão em caroço (padrão da safra e, se quiser, por talhão) e rendimentos de pluma e de caroço (%), mais o peso do rolinho de algodão em caroço (kg; opcional, só nesse quadro: mostra quantos rolinhos a produção dá): produção estimada, produtividade necessária para cumprir o vendido (pluma e caroço) e o saldo livre para vender ou que falta produzir. Cada talhão tem uma caixa para entrar ou não no cálculo de produção (todos entram por padrão; os desmarcados ficam em `sscrop_algodao_talhoes_fora`, `POST /contratos/algodao/talhoes`). Casamento: cada contrato ativo é um cartão no mês do vencimento em aberto; arrastar (ou ‹ ›) muda o mês planejado de entrega/recebimento (só no portal, `sscrop_contratos_mes`), e a grade mostra por mês as entregas (@), o a receber em US$ (e em R$, ou convertido pela cotação do contrato), as compras fixadas, o saldo do mês e o acumulado; "compras cobertas no prazo" = quanto das compras já tem recebimento em US$ até o mês do pagamento. A grade também converte as compras em pluma: "pluma p/ pagar" = compras do mês ÷ preço médio em US$/@ dos contratos (preço de cada contrato, ponderado pela pluma a entregar), e "pluma acumulada" = entregas dos contratos que entram no casamento − pluma p/ pagar. "Datas de entrega": tabela com o mês de entrega de cada contrato (editável) e a sugestão (`sugerirMeses`): por ordem dos pagamentos, enquanto o recebido até o mês não cobre o pago, puxa o contrato livre de mês original mais próximo para o mês do pagamento, nunca antes de "entregas a partir de"; "Aplicar sugestão" grava os meses (desfaz com "Voltar todos ao original"). Painel "Cruzamento: pivôs × contratos × pagamentos": marca quais pivôs, contratos e pagamentos andam juntos (contratos e pagamentos desmarcados em `sscrop_algodao_cenario_fora`, `POST /contratos/algodao/cenario`); toda a tela passa a considerar só o marcado, e o resultado mostra produção dos pivôs − vendido = sobra/falta (em @ e t, e o @/ha a mais) e recebimentos − pagamentos = sobra/falta em US$ (e quanto de pluma a mais vender, se a sobra dos pivôs cobre). Clicar no cartão do contrato abre "Dividir a entrega": a entrega em vários meses, por quantidade (@) ou percentual (botões "Meses do contrato", das parcelas, e "Dividir igual"); cada mês vira uma parte (cartão roxo) com a sua fração da pluma e do valor (`sscrop_contratos_distribuicao`, `POST /contratos/algodao/distribuicao`; uma parte só volta ao mês único). A sugestão de meses só move contratos inteiros; os divididos contam como recebido nos meses deles. Na tabela de talhões, "Entrega da pluma" é o mês em que a pluma de cada talhão é entregue (controle de entrega; `sscrop_algodao_talhao_mes`, `POST /contratos/algodao/talhoes/mes`) e "Recebimento" o mês em que ela conta no casamento e no cruzamento (`sscrop_algodao_talhao_recebimento`, o mesmo POST com `tipo: 'recebimento'`; vazio: o mês de entrega; `mesRecebimentoTalhao`), com sugestão de recebimento para a produção cobrir a pluma para pagar as compras de cada mês; a grade mostra a produção por mês de recebimento e o acumulado produção − pluma p/ pagar. O quadro de produção mostra a conta: área × produtividade = algodão em caroço → pluma e caroço (em @, kg e t) × vendido. Compras fixadas (`sscrop_compras_fixadas`): fornecedor, cultura que paga (padrão Algodão), mês e valor em US$, editáveis na tela, com filtro por cultura; só as de algodão entram no casamento (ex.: compra paga com soja fica fora). Quantidades de pluma em toneladas (destaque), com as arrobas (15 kg) embaixo; a janela de dividir a entrega trabalha em kg (inteiros; a tonelada e o % saem da conta, e a soma tem que fechar com o contrato, com 1 kg de tolerância). Dólar: o R$ (contratos e compras em R$, com "Contar contratos em R$") é convertido pelo dólar do mês em que está na grade (`dolarPorMes`: mês atual ou passado → PTAX; mês futuro → o dólar futuro B3 que vence logo depois do dia 15, ex.: out/2027 → DOLX27); a grade tem a linha "Dólar do mês" e o resumo o "Dólar médio" (ponderado pelos R$ convertidos; sem R$, a média simples dos meses com movimento). Valor do contrato no casamento (`valorDoContrato`): o valor líquido (e a moeda, se outra que a da SSCrop) informado na janela "Dividir a entrega" (`sscrop_contratos_valor`, `POST /contratos/algodao/valor`) ou, vazio, o valor do contrato na SSCrop na proporção do que falta entregar; as parcelas já baixadas na SSCrop não são descontadas (aparecem só como informação). A janela mostra também o dólar de cada mês e o valor convertido. Formação de preço (painel antes do casamento; `formarPreco`): por contrato em @, fixado (cents/lb em US$ ou R$/@ em R$; sem registro, o valor da SSCrop ÷ quantidade) ou simulado (ICE Cotton No. 2 dezembro do ano de entrega, `iceBase`: safra 26/27 → CTZ27, + base em cents; a variação entre os meses vem do dólar; o basis aparece em US$/lb com 4 casas, como na planilha — −0,0200 = 2 cents abaixo do CTZ, "OFF Z7" —, e é gravado em cents; nos fixados é informativo); US$/@ = cents × 0,330693 (33,07 lb por @), R$/@ pelo dólar do mês do 1º recebimento, bruto = @ × US$/@, SENAR (`SSCROP_SENAR_PCT`) e líquido (informativo: o casamento, os cartões, a fixação e a cessão usam o valor sem descontar o SENAR, o bruto). A curva da ICE (cents/lb por vencimento) é informada ou colada na tela (`sscrop_algodao_ice`, `POST /contratos/algodao/ice`; não há busca automática: a ICE bloqueia acesso automático e TradingView/Agrinvest exigem login). A formação editada (`sscrop_contratos_preco`, `POST /contratos/algodao/preco`, `{ limpar: true }` apaga) vale no casamento antes do valor informado e do da SSCrop (`valorNoCasamento`); simulado sem a cotação da ICE cai para o seguinte. Contratos finalizados na SSCrop (encerrados/cancelados) não entram no vendido, na produtividade necessária nem no Cruzamento. Casamento em duas moedas: pagamentos em US$ (dívidas em dólar) e em R$ (compras em R$ + compras em US$ com câmbio travado, US$ × câmbio) em linhas separadas; recebimentos em US$ e em R$ (fixados); contas separadas: saldo do mês e acumulado em US$ (só o que é em dólar: recebimentos US$ − pagamentos US$), em R$ (só o que é em reais: contratos em R$ e fixados em R$ − pagamentos R$; os contratos em R$ entram sempre, na linha "(+) Recebimentos R$") e o total em US$ (as duas juntas, R$ ÷ dólar do mês; usado no "Saldo no fim" e nos meses descobertos); a pluma para pagar e a cobertura usam o total (US$ + R$ ÷ dólar do mês). Fixação em R$: na janela do contrato em US$, a quantidade fixada em reais e o câmbio (vazio: o dólar futuro do mês do 1º recebimento, como sugestão) (`sscrop_contratos_fixacao_brl`, `POST /contratos/algodao/fixacao`, quantidade vazia apaga; `fixacaoBrl`); a parte fixada (fração da quantidade × valor do contrato × câmbio) sai de "Recebimentos US$" e vai para "Recebimentos R$ (fixado)"; o resto fica em US$; o fixado entra no saldo em R$ pelo valor fixado (e no total ÷ dólar do mês); o cartão mostra "R$ fixado X% a câmbio". Câmbio travado: compra em US$ já fechada em reais (ex.: BASF a PTAX 5,10) tem o câmbio (coluna "Câmbio travado" na edição de compras; `cambio` em `sscrop_compras_fixadas`); o quadro mostra o R$ travado (US$ × câmbio) e a linha "Câmbio travado (em R$)", e no casamento ela conta pelo R$ travado ÷ dólar do mês (sem dólar do mês, o US$ do pedido); o resumo e a dica da linha de pagamentos mostram a conta. Compras em R$: cada compra tem a moeda (US$ ou R$); o quadro de compras soma cada moeda à parte e a grade mostra os pagamentos em R$ no memo, fora do saldo em US$ (entram convertidos pelo dólar do mês com "Contar contratos em R$"). Origem das compras de insumos: planilha "TOMAS LUZA - SAFRA 2026-2027" (OneDrive › Documentos › QUIMICOS), aba RESUMO.PEDIDOS, TOTAL $ por fornecedor × mês do vencimento × moeda. A grade só põe mês vazio de margem em volta dos contratos (para arrastar). Prazo de entrega e pagamento: na janela do contrato, as datas do prazo de entrega e a condição de pagamento (texto) (`sscrop_contratos_prazo`, `POST /contratos/algodao/prazo`); o botão "Meses do prazo" divide a entrega pelos meses do prazo, e o mês fora do prazo fica em vermelho na janela e no cartão ("fora do prazo"); o pagamento é só informativo (o mês do cartão continua sendo o de entrega e recebimento). Cessão de crédito: na janela do contrato, linhas com cessionário e valor (na moeda do contrato) (`sscrop_contratos_cessao_linhas`, `POST /contratos/algodao/cessao` com `linhas`, lista vazia apaga; a antiga `sscrop_contratos_cessao`, só texto, é lida como uma linha sem valor); a quantidade cedida = valor ÷ preço do contrato sem descontar o SENAR (bruto ÷ quantidade a entregar), com o total cedido, o % do contrato e o que sobra livre; o que passar do valor do contrato fica limitado (linha a linha, na ordem; `limitarCessao`) e o saldo, por cessionário, vira cessão (ao salvar) no contrato escolhido (quadro "Cessões de crédito", no fim da tela: por cessionário, contrato, mês de entrega, valor cedido, quantidade e % do contrato, com total por cessionário e geral; clicar abre o contrato), com sugestão: outro contrato na mesma moeda com valor livre, primeiro os do mesmo comprador e depois por mês, o primeiro em que o saldo cabe inteiro; o contrato ganha a etiqueta "cedido · cessionários" no Cruzamento, na Formação de preço e nos cartões do casamento, para não contar com ele em outros pagamentos (os valores não mudam). Estudo "o que dá para fixar em R$" (quadro no fim da tela; `EstudoFixacao`): nos contratos em US$ marcados no Cruzamento, a cessão a fornecedor de insumo (cessionário com o mesmo nome de um fornecedor de compra em US$ sem câmbio travado, ex.: Syngenta) fica em dólar; a cessão a banco (ex.: BOCOM) e o livre podem ser fixados; o livre paga antes as compras em US$ que não têm cessão de insumo cobrindo; dá para fixar = cedido a banco ainda em US$ + (livre − compras em US$ descobertas), em US$, t e R$ (dólar médio); o tipo de cada cessionário pode ser trocado na tela (não grava); mês a mês: o livre de cada contrato (ou parte) entra no mês de recebimento e as compras em US$ sem cessão saem no mês do pagamento, e só se fixa o que não deixa o acumulado em dólar negativo em nenhum mês (os contratos mais tarde primeiro); a tabela por mês mostra recebimento livre, compras, acumulado, quanto fixar e o acumulado depois, e avisa os meses em que já falta dólar. Gravações: `POST /contratos/algodao/parametros`, `/produtividade`, `/mes`, `/mes/desfazer`, `/compras`, `/compras/excluir` (permissão de ver contratos).

**CSV para importação** (botão "Baixar para importação (CSV)" no relatório; `GET /financeiro/reclassificacoes?formato=importacao&situacao=pendente`): só o essencial, legível por máquina: `acao;lancamento_id;parcela_id;parcela;safra_atual_id;safra_nova_id;safra_atual;safra_nova;valor;data_baixa;parcelas_que_mudam;parcelas_do_lancamento` (";", ponto decimal, datas AAAA-MM-DD, sem BOM). Primeiro as linhas `alterar` (uma por lançamento: trocar a safra do lançamento inteiro, automatizável), depois as `dividir` (uma por parcela que muda: ajuste manual, porque na SSCrop a safra é do lançamento). Ainda não segue um layout de importação da SSCrop: quando houver um (planilha ou endpoint), é este arquivo que se adapta.

**Regra de safra pelo período** (painel "Regra de safra pelo período"; `server/regraSafra.js`; `GET /financeiro/regra-periodo?safra=` prévia, `POST .../aplicar` e `.../desfazer`): o que não é compra de fazenda, commodity ou frete de produção vai para a safra do período da baixa. Ficam na safra do lançamento: compra de fazenda (Investimentos › Terras), commodities (Venda Produção, compra de soja/milho) e fretes de produção (basta um item do lançamento ser desses). Todo o resto vai pelo período, inclusive Despesas Fazenda, insumos, combustíveis, peças, máquinas, fretes de insumos, empréstimos, juros, funcionários, impostos etc. A baixa na entressafra (entre o fim de uma safra e o início da seguinte, como jul–set/2026) conta como da safra que terminou (ex.: 25/26). Não move: o que já foi confirmado ou reclassificado à mão, a baixa depois da última safra e a data suspeita (baixa mais de 60 dias antes do lançamento). Vale para as parcelas do painel da safra escolhida e grava reclassificações com autor "Regra por período" (entram no relatório; "Desfazer regra" apaga só as dela ainda não ajustadas na SSCrop). Para mudar o que fica, edite `FICA_CATEGORIAS`/`FICA_TIPOS`/`FICA_FRETES`.

**Relatório para ajustar na SSCrop** (painel no fim da tela; `GET /financeiro/reclassificacoes`, `&formato=csv`; `server/reclassificacao.js`): por lançamento, porque na SSCrop a safra é do lançamento: *alterar a safra do lançamento* (todas as parcelas para a mesma safra) ou *dividir o lançamento* (só parte das parcelas muda), com parcelas e valores. Situação: pendente → ajustada (marcada no portal, `POST /financeiro/reclassificacoes/ajustada`) → conferida (a sincronização encontrou o lançamento já na safra nova); excluída quando o lançamento sumiu da SSCrop. Desfazer: `POST /financeiro/reclassificar/desfazer`.

Dados: a sincronização grava `sscrop_lancamentos` e `sscrop_lancamentos_parcelas` (na etapa "corretoras") e os cadastros `sscrop_contas_bancarias`, `sscrop_pessoas`, `sscrop_tipos_documento` e `sscrop_formas_pagamento` (etapa "cadastros do financeiro"). Código: `server/financeiro.js` (regras), `server/rotas/financeiro.js` (`GET /financeiro/filtros`, `GET /financeiro?safra&conciliacao&tipo&conta&validacao&mes&busca&inicio`), `web/financeiro/Financeiro.jsx`.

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
| Contratos de venda | Contratos de venda | `GET /sale_contracts` |
| Corretora do contrato | Observações da venda (`CORRETORA: ...`) | `GET /debt_credits` |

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
- A tela abre com a safra e a fazenda marcadas como padrão na SSCrop (hoje 26/27 e Fazenda Prata) e a cultura com mais
  área plantada nelas (hoje soja). Para fixar outros: `SSCROP_SAFRA_PADRAO`, `SSCROP_FAZENDA_PADRAO`, `SSCROP_CULTURA_PADRAO` (ids).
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
  podeFecharTalhao: (usuario) => usuario.perfil === 'colheita',      // opcional: quem aponta a área colhida
  podeVerContratos: (usuario) => usuario.perfil === 'comercial',     // opcional: quem vê a tela Contratos
});

app.use('/api/sscrop', sscrop.router);
sscrop.iniciarAgendador(); // em UMA instância só; a 1ª carga roda 1 minuto depois de subir
```

### 6. Front (React)
Copie a pasta `web/`. Para usar o menu do Portal Grupo Sete inteiro, renderize `web/Portal.jsx`. Para encaixar as
telas no menu do portal, use cada uma separada:

```jsx
import Lavouras from './sscrop/lavouras/Lavouras';
import Contratos from './sscrop/contratos/Contratos';
<Route path="/lavouras" element={<Lavouras />} />
<Route path="/contratos" element={<Contratos />} />
```

## Rotas (todas exigem login no portal)

| Método | Rota | Uso |
|---|---|---|
| GET | `/api/sscrop/filtros` | Safras, fazendas e culturas para os filtros |
| GET | `/api/sscrop/lavouras?safra_id=&fazenda_id=&cultura_id=` | Talhões com área, variedades e totais (`inativos=1` inclui cultivos inativos) |
| GET | `/api/sscrop/produtividade?safra_id=&fazenda_id=&cultura_id=` | Produtividade por talhão, variedade, fazenda e cultura |
| GET | `/api/sscrop/colheita?safra_id=&fazenda_id=&cultura_id=` | Gestão à vista da colheita |
| POST | `/api/sscrop/talhoes/:id/colheita` | Aponta a área colhida do talhão (exige `podeFecharTalhao`) |
| GET | `/api/sscrop/contratos/filtros` | Safras, fazendas e produtos dos contratos e o filtro padrão (exige `podeVerContratos`) |
| GET | `/api/sscrop/contratos?situacao=ativos\|finalizados\|todos&safra=&fazenda=&produto=&busca=` | Contratos de venda, totais e resumo por produto (exige `podeVerContratos`) |
| GET | `/api/sscrop/status` | Última sincronização de cada recurso, se há uma em andamento e o que o usuário pode fazer |
| POST | `/api/sscrop/sincronizar` | Dispara a sincronização (responde 202; acompanhe por `/status`) |

## Como a sincronização funciona

- Duas filas em paralelo: **cadastros** (fazendas → safras → culturas → cultivos e talhões → contratos → dólar) e
  **relatórios** (plantios → colheitas). O cliente da API reserva um horário para cada requisição (1,1 s entre
  quaisquer duas e 5,2 s entre relatórios), então as filas se intercalam sem passar dos limites da SSCrop.
- **Dia a dia × completa.** A carga do dia a dia busca só o que muda: movimentos de produção dos últimos
  `SSCROP_JANELA_DIAS` (120) dias e cultivos das safras em andamento (não encerradas, a até 1 ano de hoje). A carga
  **completa** (todo o histórico e todas as safras) roda quando a última tem mais de `SSCROP_COMPLETA_HORAS` (24)
  horas. Na do dia a dia, só o que está dentro da janela pode ser dado como excluído.
  Tempos medidos (dez/2026): completa ~80 s, dia a dia ~40 s (antes: ~180 s em todas).
- O servidor local (`npm run dev`) só sincroniza na subida se a última sincronização tiver mais de 1 hora. Cada recurso grava uma linha em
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
Com `DB_HOST` e `DB_PASSWORD` preenchidos no `.env`, usa o Postgres do Supabase (conexão direta ou, se ela falhar,
o pooler no modo transação, porta 6543; ver `server/conexao-pg.js`) e aplica o esquema na subida, como o `npm run criar-tabelas`. Sem eles,
ou com `BANCO=local npm run dev`, usa um Postgres embutido (PGlite) gravado em `dev/.dados`. Sincroniza com a SSCrop
na subida se a última sincronização tiver mais de 1 hora.

## Banco no Supabase

`npm run criar-tabelas` (`scripts/criar-tabelas.js`) roda `sql/postgres.sql` no Postgres do Supabase configurado no `.env`
(`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`; se a conexão direta, IPv6, falhar, usa o session pooler de
`DATABASE_URL_POOLER` com a mesma senha). É idempotente: rode de novo depois de cada mudança de esquema. Liga o RLS em
todas as tabelas do schema public (sem políticas): a API REST do Supabase com a chave pública não lê nem grava nada; o
portal conecta como `postgres` e tem acesso total.

## Site publicado (Vercel)

`vercel.json` publica o portal: `npm run build` (`scripts/build-web.js`) gera as telas em `public/`, e as rotas `/api/*`
rodam na função `api/index.js`, com o banco do Supabase. O `index.js` é só o módulo; quem monta o servidor na Vercel é
o `api/index.js`.

- **Login obrigatório** com os usuários do portal (tela Usuários; são os mesmos do fluxo de compras e o cookie de sessão é o mesmo). Sem
  sessão, a tela pede e-mail e senha; as rotas respondem 401.
- **Telas pelo perfil de acesso** (tela **Usuários** do menu, só para o administrador): Lavouras (ver; editar = apontar a colheita),
  Contratos, Compras e Financeiro (editar = reclassificar a safra); a tela Suprimentos aparece para quem tem alguma parte dela no
  perfil. O **administrador** vê tudo. O botão **Sincronizar agora** aparece para quem tem
  "Sincronizar com a SSCrop" (editar) no perfil, e sempre para o administrador.
- **Sincronização**: o botão e o cron diário da Vercel (`/api/cron/sincronizar`, 9h UTC = 6h em Brasília) fazem só a
  carga do dia a dia (cerca de 2 min; a função tem até 300 s). A carga completa (7 a 30 min) e o download dos XML das
  notas não cabem numa função: rodam pelo `npm run dev`, que grava no mesmo Supabase.

Variáveis de ambiente na Vercel (Settings › Environment Variables), com os valores do `.env`:
`SSCROP_EMAIL`, `SSCROP_SENHA` e os outros `SSCROP_*` usados; `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`,
`DB_PASSWORD`, `DATABASE_URL_POOLER`; e `CRON_SECRET` (um texto aleatório longo, que a Vercel envia ao chamar o cron).

## Testes
```bash
npm test     # node --test (Node 18+)
```

## Gestão à vista e apontamento da colheita

- **Gestão à vista** (aba para os gestores, só leitura): andamento da colheita por cultura (% colhido, área colhida e a
  colher), produtividade (produção ÷ área colhida, média ponderada), produção, cargas e peso médio por carga; por
  variedade, produtividade e plantado × colhido; e a tabela de talhões.
- **Filtro por clique:** clicar numa variedade (nome ou barra, na tabela de talhões ou nos painéis por variedade) ou num talhão filtra
  todos os painéis da gestão à vista (`GET /colheita?variedade=&talhao=`). Um filtro de cada vez: clicar num pivô
  troca o da variedade e mostra todas as variedades dele. O pivô junta os talhões da fazenda com o mesmo nome curto
  (na SSCrop, "Pivô 06 CZ 47B91" e "Pivô 06 IPRO OLIMPO" são talhões separados, um por variedade). Com variedade, a cultura soma só a parte
  dela nos talhões com mais de uma. Clicar de novo, ou em "Limpar filtro", tira o filtro. Clicar na situação filtra
  só a tabela.
- **Apontar colheita** (aba separada): a equipe da colheita informa os hectares já colhidos de cada talhão, ou conclui o
  talhão inteiro. Só aparece para quem passa em `podeFecharTalhao(usuario)` (padrão: o mesmo de `podeSincronizar`).
  A rota `POST /api/sscrop/talhoes/:id/colheita` também confere a permissão.
- A área colhida fica no banco do portal (`sscrop_talhoes_colheita`): a SSCrop não tem esse dado.

## Contratos de venda

Vem de `GET /sale_contracts?sale_contract_finalized=all` (sem esse parâmetro a SSCrop devolve só os ativos) e fica em
`sscrop_contratos_venda`. A SSCrop já entrega o contrato consolidado: a quantidade entregue é a soma das cargas
ligadas ao contrato (conferido: bate com as cargas em todos os 152 contratos).

- **Unidades:** grãos em sc (60 kg), algodão em pluma em @ (15 kg), caroço em t.
- **Mesmo contrato em mais de um lançamento:** na SSCrop, um complemento é outro lançamento com o mesmo nº (ex.:
  250626 da Farmotec: 4.000 t + 91,02 t), mas as cargas ficam ligadas a um só. Lançamentos com o mesmo nº, cliente e
  produto somam as entregas e as distribuem do mais antigo para o mais novo (`compensarEntregas`); a tabela avisa
  "entregas somadas".
- **Preço por unidade:** valor ÷ quantidade vendida. Fica vazio quando o contrato foi lançado com quantidade 1 (só
  pelo valor) e quando a venda é paga em sacas (moeda SCS).
- **Recebimento:** sai das parcelas da venda. *Em atraso* = alguma parcela vencida e não recebida; *a receber* =
  parcelas em aberto, nenhuma vencida; *quitado*; *à vista* (sem parcelas). A SSCrop não informa o valor de cada
  parcela, só a data e se foi recebida.
- **Valores:** cada contrato aparece na sua moeda. O **total em R$** soma os reais com os dólares convertidos:
  cada contrato em US$ usa o **dólar futuro da B3** (preço de ajuste) do primeiro vencimento na data da próxima
  parcela em aberto ou depois dela (parcela de 26/02/2027 → DOLH27, que vence em 01/03/2027). Parcela já vencida,
  venda quitada ou à vista: **PTAX** do Banco Central. As cotações ficam em `sscrop_dolar` e são atualizadas a cada
  sincronização (recurso `dolar`): B3 em `cotacao.b3.com.br/mds/api/v1/DerivativeQuotation/DOL` e PTAX em
  `olinda.bcb.gov.br`, as duas públicas e sem senha. Se a busca falhar, ficam as cotações da última vez. Venda paga
  em sacas (SCS) fica fora do total em R$.
- **Corretora:** sai das observações da venda (módulo despesas e receitas, `GET /debt_credits`, campo `notes`), no
  padrão `CORRETORA: BTG PACTUAL` (o nome vai até o fim da linha e fica em caixa alta). Fica em
  `sscrop_vendas_corretora` (só receitas), ligada ao contrato por `venda_id`. A lista de lançamentos ignora filtros de
  tipo e traz despesas junto (~20 mil, ~106 páginas): a carga completa lê tudo (uns 4 minutos, numa fila própria);
  a do dia a dia só o que mudou (`filters[g_updated_at]`, desde a última carga com 2 dias de folga). Venda sem o
  rótulo mostra "–". Só vale para **algodão em pluma**: aparece na tabela de contratos (a coluna some quando
  o filtro não tem algodão), no quadro **Resumo por corretora** (acima do resumo por cliente; contratos sem corretora
  ficam juntos no fim) e entra na busca; nos outros produtos é ignorada.
- **Resumo financeiro:** clicando no recebimento de um contrato abre uma janela com valor do contrato, SENAR e valor
  líquido (na moeda da venda e, se for dólar, também em R$ pela mesma cotação) e a lista de parcelas. O SENAR é
  `SSCROP_SENAR_PCT` % do valor (padrão 0,2).
- **Valor de contrato e baixado no financeiro:** a tela mostra o valor de contrato (sem descontar o SENAR) e o
  **baixado**: as parcelas pagas da receita na SSCrop (`/debt_credits`, `debt_credit_installments`; tabela
  `sscrop_vendas_financeiro`, lida junto com a corretora). Em R$, o baixado é o que entrou (`price_paid`; nos contratos em
  dólar, pelo câmbio de cada baixa); na moeda da venda, a soma das parcelas pagas. A receber = parcelas em aberto (em R$
  pela cotação do contrato). Cartão "Baixado no financeiro", coluna "Baixado" (com o %) nos quadros e embaixo do valor de
  cada contrato; no resumo financeiro, valor, SENAR, líquido, baixado e a receber. A carga completa das receitas é diária:
  uma baixa aparece no máximo no dia seguinte (antes, se o lançamento mudar). Tabela vazia → a leitura é completa.
- **Contratos lançados já sem o SENAR:** quando as observações falam em SENAR e o preço por unidade com o SENAR de
  volta (valor ÷ 0,998) é mais redondo que o lançado (ex.: ICOL 480,8 t por R$ 419.858,60 → R$ 420.700,00 = R$ 875,00/t),
  o contrato volta ao valor de contrato e aparece "SSCrop: lançado líquido" (`lancadoLiquido` em server/contratos.js).
- **Dólar só quando há venda em dólar:** sem contrato em US$ nos filtros, somem o cartão "Valor em US$", o "Total
  (R$ + US$)", as colunas de total convertido e o texto da cotação. Só em dólar: some o cartão "Valor em R$".
- **Quilos:** algodão em pluma (vendido em @) também mostra a quantidade vendida em kg nos três quadros, com as toneladas em letra menor embaixo.
- **Resumo por cliente:** contratos, quantidades por produto (cada uma na sua unidade), andamento da entrega,
  valor na moeda original, totais em R$ e em US$ (mesma regra de dólar) e recebimento; do maior total em R$ para o menor.
- **Filtro por clique** (como na Gestão à Vista): clicar no nome ou na barra de andamento de um **cliente** ou de uma
  **corretora** filtra a tela inteira (cartões, resumos e contratos; `?cliente=` / `?corretora=`), com a faixa verde
  e "Limpar filtro". Clicar num **produto** preenche o filtro Produto do topo. Um de cada vez; clicar de novo tira.
- **Filtro padrão:** o mesmo da tela Lavouras (`server/padrao.js`): contratos ativos da safra atual, da fazenda
  padrão e do produto da cultura com mais área plantada (Soja em Grãos → "Soja em Grãos"; Algodão → "Algodão Pluma").
- **Permissão:** `podeVerContratos` (padrão: quem pode sincronizar). Sem ela, a tela some do menu e as rotas
  respondem 403.
