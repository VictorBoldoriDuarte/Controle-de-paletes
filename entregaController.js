const { PrismaClient } = require('@prisma/client');
const puppeteer = require('puppeteer');
const prisma = new PrismaClient();

/**
 * Busca os dados completos de um motorista pelo nome.
 */
async function getDadosMotorista(nomeMotorista) {
  if (!nomeMotorista) return null;
  // Busca o motorista pelo nome, convertendo para maiúsculas para garantir a correspondência
  return await prisma.motorista.findUnique({
    where: { nome: nomeMotorista.toUpperCase() }
  });
}

/**
 * Busca os preços atuais configurados no banco de dados.
 */
async function getPrecosPaletes() {
  const pbr = await prisma.configuracao.findUnique({ where: { chave: 'PRECO_PBR' } });
  const chep = await prisma.configuracao.findUnique({ where: { chave: 'PRECO_CHEP' } });
  const chapatex = await prisma.configuracao.findUnique({ where: { chave: 'PRECO_CHAPATEX' } });
  return {
    vPBR: pbr ? parseFloat(pbr.valor) : 50,
    vCHEP: chep ? parseFloat(chep.valor) : 132,
    vCHAP: chapatex ? parseFloat(chapatex.valor) : 15
  };
}

/**
 * Gera o HTML do Termo de Responsabilidade.
 */
function gerarTermoHtml(dados, numeroTermo, precos) {
  const { motorista, pbr, chep, chapatex, dataHora, ordem, observacao } = dados;

  const formatMoeda = (v) => (v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  const { vPBR, vCHEP, vCHAP } = precos;
  const tPBR = pbr * vPBR;
  const tCHEP = chep * vCHEP;
  const tCHAP = chapatex * vCHAP;
  const total = tPBR + tCHEP + tCHAP;

  const via = (titulo) => `
    <div class="via">
      <div class="header-premium">
        <div class="empresa-central">
          <div class="empresa-nome">ATACADÃO S.A. – FILIAL 02 – CAMPO GRANDE/MS</div>
          <div class="empresa-info">CNPJ: 75.315.333/0002-70 | Av. Cônsul Assaf Trad, 3671</div>
          <div class="empresa-info">TERMO DE RESPONSABILIDADE DE PALETES</div>
        </div>
        <div class="meta-area">
          <div class="meta-box">Nº DO TERMO: <strong>${numeroTermo}</strong></div>
          <div class="meta-box">EMISSÃO: <strong>${dataHora}</strong></div>
          <div class="meta-box">VIA: <strong>${titulo}</strong></div>
        </div>
      </div>
      <div class="bloco">
        <div class="bloco-titulo">DADOS DO TRANSPORTADOR / MOTORISTA</div>
        <table class="tabela">
          <tr><td>Motorista</td><td colspan="3">${motorista.nome}</td></tr>
          <tr><td>CPF</td><td>${motorista.cpf}</td><td>Transportadora</td><td>${motorista.transportador}</td></tr>
          <tr><td>Placa Cavalo</td><td>${motorista.placa}</td><td>Placa Reboque</td><td>${motorista.placa_reboque || ''}</td></tr>
          <tr><td>Ordem de Carga</td><td colspan="3">${ordem}</td></tr>
        </table>
      </div>
      <div class="bloco">
        <div class="bloco-titulo">IDENTIFICAÇÃO E VALORIZAÇÃO DOS PALETES</div>
        <table class="tabela">
          <thead><tr><th>TIPO</th><th>QTD</th><th>VALOR UNIT.</th><th>VALOR TOTAL</th></tr></thead>
          <tbody>
            <tr><td>PBR</td><td>${pbr}</td><td>${formatMoeda(vPBR)}</td><td>${formatMoeda(tPBR)}</td></tr>
            <tr><td>CHEP</td><td>${chep}</td><td>${formatMoeda(vCHEP)}</td><td>${formatMoeda(tCHEP)}</td></tr>
            <tr><td>CHAPATEX</td><td>${chapatex}</td><td>${formatMoeda(vCHAP)}</td><td>${formatMoeda(tCHAP)}</td></tr>
            <tr class="linha-total"><td colspan="3">VALOR TOTAL GERAL</td><td>${formatMoeda(total)}</td></tr>
          </tbody>
        </table>
      </div>
      ${observacao ? `<div class="bloco"><div class="bloco-titulo">OBSERVAÇÕES</div><div class="observacao-box">${observacao}</div></div>` : ''}
      <div class="bloco-condicoes">
        <ol>
          <li>O transportador declara receber os paletes acima, responsabilizando-se por sua guarda, integridade e devolução.</li>
          <li>Em caso de perda, extravio, dano ou devolução parcial, o transportador responderá financeiramente pelos valores unitários constantes neste termo.</li>
          <li>A assinatura deste documento implica concordância plena com os valores, quantidades e responsabilidades aqui descritas.</li>
        </ol>
      </div>
      <div class="assinaturas">
        <div class="assinatura-card"><div class="assinatura-titulo">TRANSPORTADOR / MOTORISTA</div></div>
        <div class="assinatura-card"><div class="assinatura-titulo">EQUIPE DE EXPEDIÇÃO</div></div>
      </div>
    </div>
  `;

  return `
    <!DOCTYPE html><html><head><style>
      body { margin: 0; font-family: Arial, sans-serif; font-size: 9pt; color: #000; }
      .via { padding: 1cm; height: 27.7cm; display: flex; flex-direction: column; }
      .via:first-child { page-break-after: always; }
      .header-premium { display: grid; grid-template-columns: 1fr auto; gap: 10px; border: 2px solid #000; padding: 8px; margin-bottom: 8px; }
      .empresa-central { text-align: center; } .empresa-nome { font-size: 11pt; font-weight: bold; }
      .meta-area { border-left: 2px solid #000; padding-left: 8px; } .meta-box { margin-bottom: 2px; }
      .bloco { margin-bottom: 8px; } .bloco-titulo { font-weight: bold; text-align: center; border: 2px solid #000; border-bottom: 0; padding: 4px; background: #eee; }
      .tabela { width: 100%; border-collapse: collapse; } .tabela th, .tabela td { border: 1px solid #000; padding: 4px; }
      .tabela thead { background: #eee; font-weight: bold; } .linha-total { font-weight: bold; background: #eee; }
      .observacao-box { border: 2px solid #000; min-height: 2cm; padding: 5px; }
      .bloco-condicoes { flex: 1; } ol { margin: 0; border: 2px solid #000; padding: 8px 8px 8px 20px; line-height: 1.4; }
      .assinaturas { margin-top: 8px; display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
      .assinatura-card { border: 2px solid #000; height: 3cm; padding: 5px; text-align: center; }
    </style></head><body>
      ${via('VIA DA EMPRESA')}
      ${via('VIA DO MOTORISTA')}
    </body></html>
  `;
}

/**
 * Função principal para lançar a entrega de saída.
 */
async function lancarSaida(req, res) {
  const { motorista, ordem, pbr, chep, chapatex, observacao, confirmadoNegativo } = req.body;
  const usuarioLogado = req.user.usuario; // 🛡️ Zero Trust

  try {
    const dadosMotorista = await getDadosMotorista(motorista);
    if (!dadosMotorista) {
      return res.status(400).json({ error: 'Motorista não encontrado no cadastro.' });
    }

    const numPbr = parseInt(pbr) || 0;
    const numChep = parseInt(chep) || 0;
    const numChapatex = parseInt(chapatex) || 0;

    if (numPbr + numChep + numChapatex <= 0) {
      return res.status(400).json({ error: 'Informe ao menos uma quantidade maior que zero.' });
    }

    // Inicia a transação
    const resultado = await prisma.$transaction(async (tx) => {
      const estoqueAtual = await tx.estoque.upsert({
        where: { id: 1 },
        update: {},
        create: { id: 1, pbr: 0, chep: 0, chapatex: 0 },
      });

      const novoPbr = estoqueAtual.pbr - numPbr;
      const novoChep = estoqueAtual.chep - numChep;
      const novoChapatex = estoqueAtual.chapatex - numChapatex;

      if ((novoPbr < 0 || novoChep < 0 || novoChapatex < 0) && confirmadoNegativo !== true) {
        throw new Error('ESTOQUE_NEGATIVO');
      }

      const estoqueAtualizado = await tx.estoque.update({
        where: { id: 1 },
        data: { pbr: novoPbr, chep: novoChep, chapatex: novoChapatex },
      });

      // Constrói o objeto dinamicamente para evitar enviar dados 'undefined' para o Prisma
      const dadosMovimentacao = {
        tipo: 'ENTREGA',
        movimento: 'SAIDA',
        motorista: dadosMotorista.nome,
        referencia: ordem,
        pbr: numPbr,
        chep: numChep,
        chapatex: numChapatex,
        usuario: usuarioLogado,
      };
      if (observacao) dadosMovimentacao.observacao = observacao;

      const novaMov = await tx.movimentacao.create({
        data: dadosMovimentacao
      });

      return { estoque: estoqueAtualizado, movimentacao: novaMov };
    });

    // Geração do PDF fora da transação, após o sucesso do salvamento
    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    const precos = await getPrecosPaletes();
    const numeroTermo = `T${resultado.movimentacao.id.toString().padStart(6, '0')}`;
    const htmlContent = gerarTermoHtml({
      motorista: dadosMotorista,
      pbr: numPbr, chep: numChep, chapatex: numChapatex,
      dataHora: new Date().toLocaleString('pt-BR'),
      ordem: ordem, observacao: observacao
    }, numeroTermo, precos);

    await page.setContent(htmlContent, { waitUntil: 'networkidle0' });
    const pdfBuffer = await page.pdf({ format: 'A4', printBackground: true });
    await browser.close();

    res.json({
      success: true,
      message: 'Entrega salva e termo gerado com sucesso!',
      estoque: resultado.estoque,
      pdfBase64: Buffer.from(pdfBuffer).toString('base64'),
    });

  } catch (error) {
    if (error.message === 'ESTOQUE_NEGATIVO') {
      return res.status(400).json({ error: 'ESTOQUE_NEGATIVO', message: 'O estoque ficará negativo. Deseja prosseguir?' });
    }
    console.error('❌ Erro na entrega de saída:', error);
    res.status(500).json({ error: 'Erro interno ao processar entrega.' });
  }
}

/**
 * Função principal para lançar o retorno de paletes da entrega (Entrada).
 */
async function lancarEntrada(req, res) {
  const { motorista, ordem, pbr, chep, chapatex } = req.body;
  const usuarioLogado = req.user.usuario;

  try {
    const numPbr = parseInt(pbr) || 0;
    const numChep = parseInt(chep) || 0;
    const numChapatex = parseInt(chapatex) || 0;

    if (numPbr + numChep + numChapatex <= 0) {
      return res.status(400).json({ error: 'Informe ao menos uma quantidade maior que zero.' });
    }

    const resultado = await prisma.$transaction(async (tx) => {
      const estoqueAtual = await tx.estoque.upsert({
        where: { id: 1 },
        update: {},
        create: { id: 1, pbr: 0, chep: 0, chapatex: 0 },
      });

      const estoqueAtualizado = await tx.estoque.update({
        where: { id: 1 },
        data: {
          pbr: estoqueAtual.pbr + numPbr,
          chep: estoqueAtual.chep + numChep,
          chapatex: estoqueAtual.chapatex + numChapatex
        },
      });

      const novaMov = await tx.movimentacao.create({
        data: { tipo: 'ENTREGA', movimento: 'ENTRADA', motorista, referencia: ordem, pbr: numPbr, chep: numChep, chapatex: numChapatex, usuario: usuarioLogado },
      });

      return { estoque: estoqueAtualizado, movimentacao: novaMov };
    });

    res.json({ success: true, message: 'Retorno de entrega salvo com sucesso!', estoque: resultado.estoque });
  } catch (error) {
    console.error('❌ Erro na entrega de entrada:', error);
    res.status(500).json({ error: 'Erro interno ao processar devolução.' });
  }
}

/**
 * Busca uma entrega anterior e gera o PDF novamente.
 */
async function reimprimir(req, res) {
  const { ordem } = req.body;
  try {
    if (!ordem) return res.status(400).json({ error: 'Informe o número da Ordem de Carga.' });

    // Busca a saída mais recente para esta ordem de carga
    const mov = await prisma.movimentacao.findFirst({
      where: { tipo: 'ENTREGA', movimento: 'SAIDA', referencia: ordem },
      orderBy: { data_hora: 'desc' }
    });

    if (!mov) {
      return res.status(404).json({ error: 'Nenhuma entrega de saída encontrada para esta ordem.' });
    }

    const dadosMotorista = await getDadosMotorista(mov.motorista) || {
      nome: mov.motorista, cpf: 'N/D', placa: 'N/D', transportador: 'N/D'
    };

    // Recria o PDF com os dados originais gravados no banco
    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    const precos = await getPrecosPaletes();
    const numeroTermo = `T${mov.id.toString().padStart(6, '0')}`;
    const htmlContent = gerarTermoHtml({
      motorista: dadosMotorista, pbr: mov.pbr, chep: mov.chep, chapatex: mov.chapatex,
      dataHora: mov.data_hora.toLocaleString('pt-BR'), ordem: mov.referencia, observacao: mov.observacao
    }, numeroTermo, precos);

    await page.setContent(htmlContent, { waitUntil: 'networkidle0' });
    const pdfBuffer = await page.pdf({ format: 'A4', printBackground: true });
    await browser.close();

    res.json({ success: true, message: 'Termo regerado com sucesso!', pdfBase64: Buffer.from(pdfBuffer).toString('base64') });
  } catch (error) {
    console.error('❌ Erro na reimpressão:', error);
    res.status(500).json({ error: 'Erro interno ao reimprimir termo.' });
  }
}

/**
 * Busca os dados de uma Ordem de Carga específica.
 */
async function buscarPorOrdem(req, res) {
  try {
    const { ordem } = req.params;
    const mov = await prisma.movimentacao.findFirst({
      where: { tipo: 'ENTREGA', movimento: 'SAIDA', referencia: ordem },
      orderBy: { data_hora: 'desc' }
    });

    if (!mov) {
      return res.status(404).json({ error: 'Nenhum lançamento encontrado para esta ordem.' });
    }
    res.json(mov);
  } catch (error) {
    console.error('Erro ao buscar ordem:', error);
    res.status(500).json({ error: 'Erro interno ao buscar a ordem.' });
  }
}

/**
 * Busca avançada de lançamentos (por ordem opcional, data ou limite dos últimos registros).
 */
async function buscarLancamentos(req, res) {
  try {
    const { ordem, data, limite } = req.query;
    let whereClause = { tipo: 'ENTREGA', movimento: 'SAIDA' };

    if (ordem) {
      whereClause.referencia = { contains: ordem };
    }

    if (data) {
      const [ano, mes, dia] = data.split('-');
      const dataInicio = new Date(ano, mes - 1, dia, 0, 0, 0);
      const dataFim = new Date(ano, mes - 1, dia, 23, 59, 59, 999);
      whereClause.data_hora = { gte: dataInicio, lte: dataFim };
    }

    const takeLimit = parseInt(limite) || 10;

    const movs = await prisma.movimentacao.findMany({ where: whereClause, orderBy: { data_hora: 'desc' }, take: takeLimit });

    res.json(movs);
  } catch (error) {
    console.error('Erro na busca avançada:', error);
    res.status(500).json({ error: 'Erro interno ao buscar lançamentos.' });
  }
}

/**
 * Edita um termo já existente e recalcula a diferença de estoque.
 */
async function editar(req, res) {
  const { ordem } = req.params;
  const { motorista, pbr, chep, chapatex, motivo, confirmadoNegativo } = req.body;
  const usuarioLogado = req.user.usuario;

  if (!motivo) return res.status(400).json({ error: 'O motivo da edição é obrigatório.' });

  try {
    const movAtual = await prisma.movimentacao.findFirst({
      where: { tipo: 'ENTREGA', movimento: 'SAIDA', referencia: ordem },
      orderBy: { data_hora: 'desc' }
    });

    if (!movAtual) return res.status(404).json({ error: 'Lançamento não encontrado.' });

    const dadosMotorista = await getDadosMotorista(motorista);
    if (!dadosMotorista) return res.status(400).json({ error: 'Motorista não encontrado no cadastro.' });

    const numPbr = parseInt(pbr) || 0; const numChep = parseInt(chep) || 0; const numChapatex = parseInt(chapatex) || 0;
    const diffPbr = numPbr - movAtual.pbr; const diffChep = numChep - movAtual.chep; const diffChapatex = numChapatex - movAtual.chapatex;

    const resultado = await prisma.$transaction(async (tx) => {
      const estoqueAtual = await tx.estoque.findUnique({ where: { id: 1 } });
      
      const novoPbr = estoqueAtual.pbr - diffPbr;
      const novoChep = estoqueAtual.chep - diffChep;
      const novoChapatex = estoqueAtual.chapatex - diffChapatex;

      if ((novoPbr < 0 || novoChep < 0 || novoChapatex < 0) && confirmadoNegativo !== true) {
        throw new Error('ESTOQUE_NEGATIVO');
      }

      const estoqueAtualizado = await tx.estoque.update({ where: { id: 1 }, data: { pbr: novoPbr, chep: novoChep, chapatex: novoChapatex } });

      const obsAtual = movAtual.observacao || '';
      const novaObs = `${obsAtual}\n[EDITADO por ${usuarioLogado} - Motivo: ${motivo}]`.trim();

      const movEditada = await tx.movimentacao.update({
        where: { id: movAtual.id },
        data: { motorista: dadosMotorista.nome, pbr: numPbr, chep: numChep, chapatex: numChapatex, observacao: novaObs }
      });

      return { estoque: estoqueAtualizado, movimentacao: movEditada };
    });

    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    const precos = await getPrecosPaletes();
    const numeroTermo = `T${resultado.movimentacao.id.toString().padStart(6, '0')}`;
    const htmlContent = gerarTermoHtml({ motorista: dadosMotorista, pbr: numPbr, chep: numChep, chapatex: numChapatex, dataHora: resultado.movimentacao.data_hora.toLocaleString('pt-BR'), ordem: ordem, observacao: resultado.movimentacao.observacao }, numeroTermo, precos);
    await page.setContent(htmlContent, { waitUntil: 'networkidle0' });
    const pdfBuffer = await page.pdf({ format: 'A4', printBackground: true });
    await browser.close();

    res.json({ success: true, message: 'Lançamento editado com sucesso!', estoque: resultado.estoque, pdfBase64: Buffer.from(pdfBuffer).toString('base64') });
  } catch (error) {
    if (error.message === 'ESTOQUE_NEGATIVO') return res.status(400).json({ error: 'ESTOQUE_NEGATIVO', message: 'O estoque ficará negativo.' });
    console.error('Erro na edição:', error); res.status(500).json({ error: 'Erro interno ao editar lançamento.' });
  }
}

module.exports = { lancarSaida, lancarEntrada, reimprimir, buscarPorOrdem, editar, buscarLancamentos };