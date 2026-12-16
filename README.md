# Nutra X1 — Autenticação com Supabase

Tela de autenticação em React, Vite e Supabase Auth, inteiramente em português.

## Configuração

1. No painel do Supabase, abra **Project Settings > API**.
2. Preencha o arquivo `.env`:

```env
VITE_SUPABASE_URL=https://SEU-PROJETO.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=SUA_CHAVE_PUBLICA
```

3. Em **Authentication > URL Configuration**, adicione a URL local `http://localhost:5173` em **Redirect URLs**.

## Executar

```bash
npm install
npm run dev
```

## Recursos incluídos

- Login com e-mail e senha para usuários criados pelo administrador
- Recuperação e atualização de senha
- Persistência e observação da sessão
- Encerramento de sessão
- Mensagens de erro em português
- Layout responsivo e acessível
- Área autenticada com sidebar e rota inicial de Dashboard
- Temas claro e escuro com preferência persistida no navegador

## Banco de dados

As alterações do banco ficam versionadas em `supabase/migrations`. A migração inicial cria a tabela `public.orders` para receber pedidos de plataformas externas. O campo `id` é textual e deve receber o identificador enviado pelo webhook.

A tabela utiliza Row Level Security sem políticas públicas por padrão. Integrações de backend podem gravar com uma chave de servidor; políticas de leitura para usuários autenticados devem ser adicionadas conforme as regras de acesso do dashboard.

### Entrada de pedidos por webhook

A Edge Function pública `orders-webhook` recebe objetos JSON via `POST` e os armazena na fila durável `orders_ingest`, baseada em PGMQ. Cada mensagem preserva o payload original e adiciona `request_id`, `received_at` e `source`.

Faça o deploy sem verificação de JWT:

```bash
npx supabase functions deploy orders-webhook --project-ref biyzmqfpxeqkittmnxpu --no-verify-jwt --use-api
```

O endpoint não exige autenticação. Os cabeçalhos opcionais `x-webhook-id` e `x-webhook-source` permitem identificar a entrega e a plataforma de origem. Por segurança operacional, somente requisições `POST` com objetos JSON de até 1 MB são aceitas.

### Worker de pedidos

A Edge Function privada `orders-worker` lê até 100 mensagens da fila por execução. Eventos `order_created` inserem uma nova linha usando `skaletracking.id_venda` como chave; os demais eventos apenas atualizam um pedido existente. Reenvios de criação são tratados de forma idempotente.

O valor do pedido é normalizado de centavos para reais a partir de `product.price`. Quando o pedido tem mais de um kit (`transaction.quantity` maior que `product.quantity`), o Skale envia só o primeiro kit em `product`; nesse caso, `valor` usa `transaction.total_price` e `product_units` usa `transaction.quantity`. Mensagens inválidas ou eventos de atualização sem uma criação anterior são preservados na fila `orders_ingest_dlq`. Mensagens processadas com sucesso são arquivadas pelo PGMQ.

O Supabase Cron invoca o worker automaticamente uma vez por minuto. Um lease no Postgres impede execuções concorrentes, e o segredo de invocação fica criptografado no Supabase Vault.

| Coluna em `orders` | Campo do payload |
| --- | --- |
| `id` | `skaletracking.id_venda` |
| `atendente` | `skaletracking.usuario_responsavel` |
| `data` | `started_at` ou `started_at_data` + `started_at_hora`, somente no `order_created` |
| `nome_cliente` | `customer.name` |
| `contato_cliente` | `customer.phone` ou `customer.email` |
| `valor` | `product.price / 100`, ou `transaction.total_price / 100` com mais de um kit |
| `observacao` | `skaletracking.observacao` |
| `tratamento` | `product.name` |
| `documento` | `customer.doc` |
| `plataforma` | `skaletracking.plataforma` |
| `data_pagamento` | `transaction.paid_at_data` ou `transaction.paid_at` |
| `codigo_rastreio` | `shipping.tracking_code` |
| `status_rastreio` | `skaletracking.status_entrega` |
| `status_pagamento` | `skale.status_pagamento`, `skaletracking.status_pagamento` ou `transaction.payment_status` |

O campo `orders.data` é um `timestamptz`. Datas sem offset explícito enviadas pelo Skale são interpretadas em `America/Sao_Paulo`. O campo `orders.cancelado` é atualizado quando algum status de pagamento ou o status de rastreio (`skaletracking.status_entrega`) contém `cancelado` ou `suspenso` (o Skale usa `Suspenso` quando a equipe cancela o pedido); pedidos cancelados ficam fora do denominador do CPA.

### Meta Ads e CPA

A Edge Function privada `meta-ads-sync` usa a Graph API v26 para consultar as sete contas configuradas nos dois tokens, buscar Insights no nível de campanha e percorrer toda a paginação. A coleta usa `hourly_stats_aggregated_by_advertiser_time_zone`; cada retrato diário preenchido é substituído atomicamente, sem calcular diferenças entre totais acumulados. Respostas com `data: []` não alteram os dados existentes.

O banco preserva moeda, fuso da conta, hora local da Meta e o instante equivalente em UTC. Campanhas são relacionadas aos vendedores por aliases normalizados (um alias contido em outro alias encontrado, como "Pedro" em "Pedro Toledo", cede ao mais longo) e o dashboard calcula o CPA como investimento dividido por pedidos não cancelados no mesmo período.

Custos originais ficam registrados em `spend`, enquanto `spend_usd` e `spend_brl` registram os valores convertidos. Desde 01/11/2026, o tráfego em USD usa a cotação diária USD/BRL do Banco Central pela [API Frankfurter v2](https://frankfurter.dev/), filtrada por `providers=BCB`, acrescida de 7% (`cotação × 1,07`). Para cada dia de gasto, vale a última cotação publicada até aquela data, incluindo fins de semana e feriados; referências com mais de 14 dias são rejeitadas. A cotação e sua data efetiva ficam registradas em cada linha; `meta_exchange_rates` guarda a referência original, sem o acréscimo.

Cada sincronização consulta a API uma vez e reconcilia os últimos sete dias, incorporando fechamentos publicados após a coleta inicial. A conversão de cada retrato em USD é refeita integralmente a partir de `spend`, sem acumular acréscimos. Se a API falhar ou devolver dados inválidos, a execução registra o erro e preserva os dados existentes até a próxima tentativa agendada. Gastos em BRL e conversões anteriores a novembro ficam preservados; para novos registros anteriores a novembro permanece a regra histórica de R$ 5,796 por USD. O frontend sempre usa `spend_brl`.

### Métricas comerciais

O dashboard cruza mídia e pedidos pela data de criação do pedido e pelo vendedor normalizado. As definições atuais são:

- **Lead:** conversa por mensagem iniciada informada em
  `actions[action_type=onsite_conversion.messaging_conversation_started_7d]`.
- **Agendamento:** qualquer pedido com `cancelado = false`.
- **CPL:** investimento convertido em BRL dividido pelas conversas iniciadas.
- **Faturamento:** soma de `orders.valor` dos agendamentos criados no período.
- **Conversão:** agendamentos divididos pelos leads.
- **ROAS:** faturamento dividido pelo investimento convertido em BRL.
- **Ticket médio:** faturamento dividido pela quantidade de agendamentos.

Pedidos não cancelados continuam sendo tratados como agendamentos para o cálculo de CPA. As métricas são retornadas pelo RPC `get_cpa_dashboard`, tanto no consolidado geral quanto por vendedor.

As conversas são armazenadas separadamente em `meta_campaign_daily_actions`, sem
alterar os insights horários de investimento. A Edge Function também aceita um
backfill idempotente e privado com o corpo abaixo (máximo de 31 dias):

```json
{
  "mode": "backfill",
  "start_date": "2026-08-26",
  "end_date": "2026-08-27"
}
```

O backfill exige o header `x-worker-secret`, atualiza somente as ações diárias e
trata uma resposta `data: []` como operação sem alteração.

Para carregar insights horários e ações de um período passado sem afetar outras
contas, use o modo `historical_backfill` com a lista explícita de IDs:

```json
{
  "mode": "historical_backfill",
  "start_date": "2026-08-23",
  "end_date": "2026-08-29",
  "account_ids": ["1161460945974128"]
}
```

Nesse modo, registros em USD a partir de 01/11/2026 são convertidos pela cotação
histórica de cada dia mais 7%, inclusive quando o gasto original não mudou.
Conversões anteriores a novembro são preservadas. O limite continua sendo 31 dias.

Para ativar a integração, cadastre `META_ACCESS_TOKEN_1` e `META_ACCESS_TOKEN_2` nos secrets do Supabase e execute:

```powershell
.\scripts\configure-meta-ads.ps1
```

O script publica a função, executa a primeira sincronização e agenda novas coletas a cada 10 minutos. Tokens nunca devem ser adicionados ao Git ou expostos em variáveis `VITE_*`.

### Resultados financeiros com dados pendentes

A consulta `get_financial_workspace` calcula custo, receita recebida, lucro, margem e breakeven com os valores conhecidos, mesmo quando faltam salários, comissões, quantidades, taxas ou valores recebidos. As pendências permanecem na resposta; nenhum dado ausente é gravado como zero na origem. A margem fica indefinida quando não há receita recebida conhecida.

Dashboard e ranking identificam esses resultados como parciais e mantêm os alertas. O ranking mostra o resultado global e, por vendedor, lucro ou prejuízo em destaque, uma barra única na escala do faturamento agendado (recebido preenchido e marcador do custo) e a contagem de pedidos entregues, pagos e entregues já pagos (`delivered_count`, `paid_count`, `delivered_paid_count`). Todos os vendedores participam do ranking por lucro calculado. Completar os dados atualiza automaticamente os valores e a classificação.

Na plataforma `Pagamento Interno`, taxa de pagamento ausente é considerada R$ 0 no cálculo financeiro e não gera alerta de taxa pendente. A regra usa a plataforma vigente do retrato financeiro, vale para pedidos históricos e futuros e preserva os dados de origem. Taxas explícitas continuam contabilizadas, inclusive em pedidos mistos com pagamentos por outros gateways. A cobrança de R$ 0,50 da Skale e alertas de outros dados ausentes permanecem independentes.

### Comissões, setores e custos recorrentes

Cada vendedor tem um tipo de comissão vigente a partir do mês informado em `seller_financial_settings.commission_type`: percentual do faturamento agendado não cancelado (`scheduled_pct`, padrão histórico), percentual do valor recebido (`paid_pct`), valor fixo por venda paga (`fixed_per_paid`) ou valor fixo por pedido enviado (`fixed_per_shipped`, pedido com código de rastreio e não cancelado). O valor fica em `commission_pct`: percentual nos tipos `*_pct` e R$ por pedido nos tipos `fixed_*`.

Despesas gerais e custos recorrentes possuem um setor (`category`). `financial_recurring_costs` guarda custos mensais com `start_month` e `end_month` opcional; cada custo ativo soma às despesas gerais do consolidado em todos os meses do intervalo. O dashboard financeiro agrupa custos automáticos e lançados por setor.

### Reconciliação de pagamentos da Skale

Os webhooks não cobrem necessariamente pagamentos manuais e cobranças divididas antigas. Quando a Skale confirma um recebimento que não consta do webhook, consulte `get_pedido_por_id` e `get_pagamentos_do_pedido` no escopo interno. O parser `scripts/skale-payment-evidence.js` valida o pedido, a quantidade de cobranças e a igualdade entre a soma das parcelas pagas, o total confirmado e o valor pago do pedido; descarta dados pessoais da resposta.

A RPC `reconcile_confirmed_order_payments` é exclusiva de `service_role`. Ela registra a evidência em `order_payment_reconciliations`, substitui o retrato financeiro pelo total confirmado e atualiza o status exibido do pedido. Repetir a mesma observação não soma dinheiro; um mesmo identificador de pagamento não pode pertencer a dois pedidos. A data de criação e os custos existentes permanecem preservados. Taxa ausente continua pendente.

O merge financeiro impede que replays antigos ou um `total_price` posterior substituam um recebimento confirmado pela Skale. Fatos posteriores com `paid_amount` explícito continuam atualizáveis. Uma reconciliação periódica independente dos webhooks exige uma credencial própria de API em produção; o login interativo do MCP não é instalado como credencial do servidor.

### Fluxo de caixa

O **Fluxo de caixa** é uma aba do Financeiro. A RPC `get_cash_flow(p_start, p_end)`
(até 366 dias) lista os pagamentos recebidos pelo dia de pagamento (`orders.data_pagamento`;
sem essa data, usa o horário de registro do valor recebido em Brasília e marca a data como
estimada) e devolve linhas diárias (`lines`) com todas as saídas automáticas, pelas regras do DRE:

- frete, potes, Skale e comissões sobre agendado ou por envio entram no dia de criação do pedido;
- adquirência, comissão externa, comissões sobre pagamento e imposto entram no dia do pagamento;
- o imposto do mês é dividido igualmente entre os pedidos pagos criados no mês; meses sem imposto
  lançado aparecem em `tax_pending_months`;
- tráfego entra no dia do gasto em Brasília, com as mesmas exclusões de contas e campanhas do DRE;
- salários do mês e custos recorrentes ativos são divididos pelos dias do mês;
- despesas gerais entram na data lançada.

A tela mostra o saldo dia a dia (entradas, saídas, saldo do dia e acumulado, com o detalhe por
tipo), as saídas do período e os pagamentos detalhados. O filtro por vendedor considera apenas
pagamentos e custos atribuídos ao vendedor; custos recorrentes, despesas gerais e lançamentos
manuais ficam de fora nesse caso.

A aba também permite que usuários autenticados cadastrem
manualmente entradas e saídas em BRL. Cada lançamento registra responsável, valor,
descrição, tipo, data automática e o usuário do Supabase responsável pela criação.

Os dados ficam em `cash_flow_entries`, protegidos por RLS. O frontend mostra o
total de entradas, total de saídas, saldo atual e o histórico dos lançamentos.

### Pré-agendamentos

A página **Pré-agendamentos** permite criar, editar e excluir lançamentos de
quantidade inteira positiva por vendedor cadastrado, data e hora. Vários lançamentos
do mesmo vendedor/dia são somados. Não há integração nem criação de pedidos.

`pre_appointments` possui RLS para usuários autenticados, autoria automática e
validade de 15 dias **após a criação**, independentemente da data informada.
Editar não renova a validade. Registros expirados ficam imediatamente fora das
consultas e um job horário do pg_cron os exclui permanentemente.

Na dashboard, a chave **Contabilizar Pré Agendamentos** começa desligada. Quando
ativada, soma os lançamentos válidos aos pedidos não cancelados, respeitando os
filtros de data e vendedor. Contagens, CPA, conversão e ticket médio utilizam a
quantidade combinada; investimento, conversas, CPL, faturamento e ROAS continuam
baseados nos dados reais. O RPC `get_pre_appointment_totals` agrega por vendedor
e dia, sem o limite de paginação de linhas da API, e a dashboard atualiza a cada
minuto enquanto a chave está ativa.

`appointment_at` é um `timestamptz`, preenchido com data e hora de Brasília.
Os gráficos horários, diários, semanais e mensais incluem os pré-agendamentos
quando a chave está ligada. Os RPCs de séries possuem uma sobrecarga com
`p_include_pre`; desligada, preserva exatamente a série original de pedidos.
Ligada, soma eventos reais e lançamentos manuais em ordem cronológica: toda a
quantidade de um lançamento ocorre no instante informado e pode atravessar
vários marcos de 10 no mesmo minuto. Cada estrela informa o horário real em que
o total combinado atingiu o marco, inclusive quando um pré-agendamento antecipa
um marco que será concluído por um pedido real. A expiração continua sendo
15 dias após a criação, não após a data agendada.

Execute `npm test` para verificar a combinação das métricas, séries e marcos.
