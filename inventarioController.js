const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function ajustar(req, res) {
  try {
    const { pbr, chep, chapatex, motivo } = req.body;
    const usuarioLogado = req.user.usuario; // 🛡️ Zero Trust

    if (!motivo) {
      return res.status(400).json({ error: 'Preencha o motivo do inventário.' });
    }

    const numPbr = parseInt(pbr) || 0;
    const numChep = parseInt(chep) || 0;
    const numChapatex = parseInt(chapatex) || 0;

    const resultado = await prisma.$transaction(async (tx) => {
      // 1. Atualiza o estoque atual com os valores exatos informados (sobrescreve)
      const estoqueAtualizado = await tx.estoque.upsert({
        where: { id: 1 },
        update: { pbr: numPbr, chep: numChep, chapatex: numChapatex },
        create: { id: 1, pbr: numPbr, chep: numChep, chapatex: numChapatex }
      });

      // 2. Grava no histórico a movimentação de ajuste
      await tx.movimentacao.create({
        data: {
          tipo: 'INVENTARIO',
          movimento: 'AJUSTE',
          pbr: numPbr,
          chep: numChep,
          chapatex: numChapatex,
          observacao: motivo.trim(),
          usuario: usuarioLogado
        }
      });

      return estoqueAtualizado;
    });

    res.json({ success: true, message: 'Inventário ajustado com sucesso!', estoque: resultado });
  } catch (error) {
    console.error('Erro ao ajustar inventário:', error);
    res.status(500).json({ error: 'Erro interno ao salvar inventário.' });
  }
}

module.exports = { ajustar };