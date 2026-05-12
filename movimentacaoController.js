const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function lancar(req, res) {
  try {
    const { tipo, movimento, motorista, industria, filial, referencia, pbr, chep, chapatex, observacao, confirmadoNegativo } = req.body;
    const usuarioLogado = req.user.usuario; // 🛡️ Zero Trust: Identidade validada pelo Token

    const numPbr = parseInt(pbr) || 0;
    const numChep = parseInt(chep) || 0;
    const numChapatex = parseInt(chapatex) || 0;

    if (numPbr + numChep + numChapatex <= 0) {
      return res.status(400).json({ error: 'Informe ao menos uma quantidade maior que zero.' });
    }

    // O $transaction garante que ou salva tudo ou cancela tudo, impedindo furos de concorrência
    const resultado = await prisma.$transaction(async (tx) => {
      // O upsert busca o estoque. Se a tabela estiver vazia, ele cria o ID 1 zerado!
      const estoqueAtual = await tx.estoque.upsert({
        where: { id: 1 },
        update: {},
        create: { id: 1, pbr: 0, chep: 0, chapatex: 0 }
      });

      let novoPbr = estoqueAtual.pbr;
      let novoChep = estoqueAtual.chep;
      let novoChapatex = estoqueAtual.chapatex;

      if (movimento === 'ENTRADA') {
        novoPbr += numPbr; novoChep += numChep; novoChapatex += numChapatex;
      } else if (movimento === 'SAIDA') {
        novoPbr -= numPbr; novoChep -= numChep; novoChapatex -= numChapatex;
        
        // Se vai ficar negativo E o usuário não confirmou ainda, barra!
        if ((novoPbr < 0 || novoChep < 0 || novoChapatex < 0) && confirmadoNegativo !== true) {
          throw new Error('ESTOQUE_NEGATIVO');
        }
      }

      // 1. Atualiza o estoque
      const estoqueAtualizado = await tx.estoque.update({
        where: { id: 1 },
        data: { pbr: novoPbr, chep: novoChep, chapatex: novoChapatex }
      });

      // Monta o objeto de dados dinamicamente para evitar enviar "undefined" pro Prisma
      const dadosMovimentacao = {
        tipo, movimento, 
        pbr: numPbr, chep: numChep, chapatex: numChapatex, 
        usuario: usuarioLogado
      };
      if (motorista) dadosMovimentacao.motorista = motorista;
      if (industria) dadosMovimentacao.industria = industria;
      if (filial) dadosMovimentacao.filial = filial;
      if (referencia) dadosMovimentacao.referencia = referencia;
      if (observacao) dadosMovimentacao.observacao = observacao;

      // 2. Grava a movimentação no histórico
      const novaMov = await tx.movimentacao.create({
        data: dadosMovimentacao
      });

      return { estoque: estoqueAtualizado, movimentacao: novaMov };
    });

    res.json({ success: true, message: 'Lançamento salvo com sucesso!', estoque: resultado.estoque });
  } catch (error) {
    if (error.message === 'ESTOQUE_NEGATIVO') {
      return res.status(400).json({ error: 'ESTOQUE_NEGATIVO', message: 'O estoque ficará negativo. Deseja prosseguir?' });
    }

    console.error('❌ Erro no backend ao lançar movimentação:', error);
    res.status(400).json({ error: error.message || 'Erro interno ao salvar movimentação.' });
  }
}

module.exports = { lancar };