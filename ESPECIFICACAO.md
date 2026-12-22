# Motopeças Display — Especificação funcional e técnica

**Status:** especificação consolidada para orientar a próxima etapa de desenvolvimento.  
**Repositório:** `ivandoplay/motopecas-display`  
**Branch de trabalho:** `refinamento/primeira-lapidação`  
**Escopo:** controle de estoque de uma única motopeças/oficina. Não é um PDV.

## 1. Objetivo e limites do produto

O Motopeças Display é um sistema local para cadastrar produtos, acompanhar quantidades, registrar entradas, saídas e ajustes, consultar histórico e emitir relatórios de estoque.

Não fazem parte do produto: frente de caixa, carrinho de compras, cadastro de clientes, formas de pagamento, recebimentos, troco, contas, fluxo financeiro, custo de aquisição ou gestão comercial de vendas. Uma saída comum representa somente a baixa de quantidade porque uma peça foi vendida; o sistema não registra a venda em si.

O preço de venda pode ser armazenado opcionalmente apenas como informação de consulta. Não haverá cálculos financeiros.

## 2. Produtos

Campos:
- Nome (obrigatório).
- Código interno (opcional).
- Código de barras (opcional e independente do código interno).
- Quantidade inicial (inteiro não negativo).
- Estoque mínimo individual (inteiro não negativo).
- Preço de venda (opcional, apenas informativo).

Não exigir categorias. Não exigir localização física ou unidade de medida. Códigos internos e de barras podem ser usados separadamente e devem ser únicos quando preenchidos.

Ao cadastrar com quantidade inicial maior que zero, criar uma movimentação de entrada inicial no histórico.

### Situação e exclusão
- Arquivar um produto é a operação normal para retirá-lo das operações; o histórico permanece e o produto pode ser reativado.
- A exclusão definitiva remove o cadastro do produto, mas preserva todas as movimentações históricas.
- O histórico deve guardar um retrato dos dados relevantes do produto na época (ao menos nome e códigos identificadores disponíveis), sem depender de uma linha de produto ativa.
- A interface deve pedir confirmação explícita para exclusão definitiva.

## 3. Estoque e movimentações

Todas as quantidades são números inteiros. Não aceitar frações.

### Entradas
Registrar somente produto e quantidade, com data/hora e observação/origem quando aplicável. Não criar fluxo de compra, fornecedor ou custo.

### Saídas
Registrar somente produto e quantidade, com data/hora. A saída comum representa baixa por venda, sem criar registro financeiro ou comercial. Bloquear a operação se o saldo disponível for insuficiente; o estoque não pode ficar negativo por saída comum.

### Ajustes
Disponibilizar dois modos:
1. **Inventário físico:** informar a quantidade realmente encontrada; o sistema calcula a diferença entre o saldo registrado e o contado.
2. **Ajuste manual:** registrar diretamente uma entrada ou saída de ajuste, com motivo/observação.

Ajustes devem aparecer no histórico como ajustes, distintos de entradas e saídas comuns.

Movimentações confirmadas são imutáveis: não editar nem apagar registros antigos. Para corrigir erro, criar uma nova movimentação de ajuste que compense a diferença, preservando a trilha de auditoria.

## 4. Pesquisa, visualização e alertas

- Um campo de pesquisa deve procurar simultaneamente por nome, código interno e código de barras.
- Listagem de produtos com alternância entre tabela e cards.
- Filtros para produtos ativos e arquivados.
- Cada produto tem seu próprio limite de estoque mínimo.
- Produtos abaixo do mínimo aparecem no painel inicial e em uma aba exclusiva **Estoque baixo**.
- Produtos com saldo zero devem ser identificados e consultáveis em relatório próprio.

## 5. Painel inicial

Exibir seis indicadores/áreas:
1. Total de produtos cadastrados.
2. Total de unidades em estoque.
3. Produtos com estoque baixo.
4. Produtos sem estoque.
5. Total de entradas e saídas do dia.
6. Últimas movimentações.

Não é necessário gráfico de movimentações.

## 6. Histórico e relatórios

Manter histórico completo de entradas, saídas e ajustes, com filtros e resumo diário. Cada registro deve continuar legível mesmo após arquivamento ou exclusão definitiva do produto.

Relatórios:
- Lista completa de produtos.
- Histórico de movimentações.
- Produtos com estoque baixo.
- Produtos sem estoque.

Exportações de catálogo e histórico em CSV e Excel (.xlsx). Não foi solicitado PDF.

## 7. Importação e exportação

Importar produtos por CSV e Excel (.xlsx), sempre com pré-visualização antes da confirmação.

Quando houver duplicidade/conflito, apresentar cada caso para decisão individual: ignorar ou atualizar. Não sobrescrever dados silenciosamente.

Exportar:
- Catálogo completo de produtos em CSV e Excel.
- Histórico de movimentações em CSV e Excel.
- Relatórios de estoque baixo e zerado.

## 8. Backup e recuperação

- Backup manual disponível pela interface.
- Backup automático diário.
- Backup automático antes de operações importantes.
- Validar o arquivo antes de restaurar.
- A restauração deve exigir confirmação clara e proteger o estado atual em caso de falha.
- Planejar cópias de segurança consistentes do banco SQLite; não copiar o arquivo do banco de forma insegura enquanto houver escrita ativa.

## 9. Acesso, arquitetura e funcionamento offline

Arquitetura definida:
- Node.js como servidor local.
- SQLite como banco de dados persistente.
- Um computador principal hospeda o servidor e também usa o sistema pelo navegador.
- Celulares acessam o mesmo sistema pela rede local Wi-Fi, usando o mesmo banco e estoque.
- Um único estoque e um único banco; não é multiempresa, multi-tenant ou serviço em nuvem.
- Sem hospedagem externa, domínio ou dependência de internet.
- Um único usuário, sem login/senha nesta versão.

O servidor deve aceitar conexões na rede local para permitir acesso pelo celular, mas limitar a exposição à LAN e documentar a configuração de firewall. Não configurar acesso remoto pela internet.

O computador deve continuar operando sem Wi-Fi ou internet. O celular depende de estar conectado à mesma rede local do computador servidor.

### Migração dos dados existentes
A versão atual usa armazenamento do navegador (localStorage) e o servidor atual atende somente em `127.0.0.1`. A migração para SQLite/API deve:
- identificar e importar os dados existentes do navegador;
- preservar produtos e movimentações;
- oferecer backup antes da migração;
- validar contagens e integridade após a importação;
- evitar que o sistema passe a iniciar vazio sem explicar o que aconteceu;
- manter um caminho de recuperação caso a migração falhe.

## 10. Inicialização e encerramento

- Iniciar pelo arquivo `Iniciar.bat`.
- O arquivo inicia o servidor e abre o navegador automaticamente.
- O terminal permanece aberto enquanto o servidor funciona e mostra mensagens de inicialização e erros.
- O encerramento deve ser controlado, com aviso antes de encerrar e tratamento de operações em andamento.
- Dados confirmados no SQLite permanecem gravados após fechar o programa ou desligar o computador.
- A interface deve lidar com perda de conexão com o servidor sem afirmar que uma operação foi salva quando não recebeu confirmação.

## 11. Celular e PWA

O celular terá **todas as funcionalidades** disponíveis no computador, com interface responsiva e adaptada para telas menores: produtos, entradas, saídas, inventário, ajustes, relatórios, importação, exportação, backups e configurações.

O acesso ocorre pelo navegador na rede local. Também é desejável oferecer instalação como PWA. A implementação deve respeitar as limitações reais de instalação de PWA em origem HTTP por IP local; não prometer instalação universal sem HTTPS ou contexto seguro compatível.

## 12. Direção visual e experiência

- Estilo **Premium Minimalista Tecnológico**.
- Tema exclusivamente escuro.
- Grafite como base, sem preto absoluto exagerado.
- Verde como cor de destaque.
- Interface limpa, moderna, organizada e legível.
- Ícones consistentes, animações discretas e bom contraste.
- Layout responsivo para desktop e celular.
- Evitar efeitos luminosos exagerados.

## 13. Integridade e critérios técnicos

- Operações de estoque devem ser transacionais no SQLite.
- Quantidades inteiras e validação tanto no cliente quanto no servidor.
- Saídas comuns não podem gerar saldo negativo.
- Movimentações históricas imutáveis; correções por novos ajustes.
- Exclusão do cadastro não pode apagar nem invalidar o histórico.
- Backup e restauração devem preservar a integridade referencial e a trilha histórica.
- Erros de gravação devem ser comunicados claramente; a interface não deve mostrar sucesso sem confirmação do servidor.
- Ações importantes devem ter confirmação e feedback.
- Tratar desconexão do celular/cliente e encerramento do servidor de forma previsível.

## 14. Estado atual e pontos de atenção identificados na leitura do repositório

A branch de refinamento ainda contém uma implementação anterior que não corresponde integralmente a esta especificação:
- a interface ainda possui uma área chamada Saída com estrutura de carrinho/checkout;
- o cadastro ainda inclui categoria, localização e unidade, que não são requisitos;
- há campos de preço associados ao fluxo de saída;
- a exclusão definitiva atualmente é bloqueada quando existem movimentações vinculadas, contrariando a decisão de preservar o histórico e remover apenas o cadastro;
- movimentações antigas ainda têm fluxo de edição em parte da interface, contrariando a regra de imutabilidade;
- a persistência principal ainda usa localStorage (com caminho opcional legado para integração desktop), não SQLite;
- o servidor atual escuta apenas em `127.0.0.1`, portanto não atende celulares na LAN;
- ainda não há API de dados, importação CSV/XLSX completa, PWA ou backup automático diário/pré-operação implementados conforme esta especificação;
- o tema atual é claro e usa destaque alaranjado, divergindo da identidade escura com verde definida.

Esses pontos são diferenças entre o estado atual do código e as decisões do produto, não funcionalidades já concluídas.

## 15. Sequência recomendada de implementação

1. Auditoria técnica do código atual e desenho do esquema SQLite/API.
2. Backup e migração segura do localStorage existente para SQLite.
3. Implementar camada de dados no servidor e operações transacionais.
4. Adaptar o frontend para consumir a API, removendo a persistência direta no navegador.
5. Adequar produtos, entradas, saídas, ajustes, histórico e exclusão às regras deste documento.
6. Implementar importação CSV/XLSX, exportações e relatórios.
7. Implementar backup automático diário e antes de operações importantes, além do backup manual.
8. Adaptar servidor para LAN com proteções apropriadas e tratamento de encerramento.
9. Implementar responsividade completa e PWA, observando restrições de origem segura.
10. Aplicar a identidade visual escura/grafite/verde.
11. Testes automatizados, teste de navegador em desktop e celular, migração, desconexão, backup/restauração e operação offline.

**Regra de trabalho:** desenvolver primeiro na branch `refinamento/primeira-lapidação`. Não alterar `main`, fazer merge ou abrir PR sem autorização explícita.
