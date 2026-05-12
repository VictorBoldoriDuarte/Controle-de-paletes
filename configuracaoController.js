const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function getPrecos(req, res) {
  try {
    const pbr = await prisma.configuracao.findUnique({ where: { chave: 'PRECO_PBR' } });
    const chep = await prisma.configuracao.findUnique({ where: { chave: 'PRECO_CHEP' } });
    const chapatex = await prisma.configuracao.findUnique({ where: { chave: 'PRECO_CHAPATEX' } });

    res.json({
      pbr: pbr ? parseFloat(pbr.valor) : 50,      // Valor padrão R$ 50 se não existir
      chep: chep ? parseFloat(chep.valor) : 132,  // Valor padrão R$ 132 se não existir
      chapatex: chapatex ? parseFloat(chapatex.valor) : 15 // Valor padrão R$ 15
    });
  } catch (error) {
    console.error('Erro ao buscar preços:', error);
    res.status(500).json({ error: 'Erro interno ao buscar preços.' });
  }
}

async function salvarPrecos(req, res) {
  try {
    const { pbr, chep, chapatex } = req.body;

    // Usa transaction para salvar os 3 valores ao mesmo tempo de forma segura
    await prisma.$transaction([
      prisma.configuracao.upsert({ where: { chave: 'PRECO_PBR' }, update: { valor: String(pbr) }, create: { chave: 'PRECO_PBR', valor: String(pbr) } }),
      prisma.configuracao.upsert({ where: { chave: 'PRECO_CHEP' }, update: { valor: String(chep) }, create: { chave: 'PRECO_CHEP', valor: String(chep) } }),
      prisma.configuracao.upsert({ where: { chave: 'PRECO_CHAPATEX' }, update: { valor: String(chapatex) }, create: { chave: 'PRECO_CHAPATEX', valor: String(chapatex) } })
    ]);

    res.json({ success: true, message: 'Preços dos paletes atualizados com sucesso!' });
  } catch (error) {
    console.error('Erro ao salvar preços:', error);
    res.status(500).json({ error: 'Erro interno ao salvar preços.' });
  }
}

module.exports = { getPrecos, salvarPrecos };