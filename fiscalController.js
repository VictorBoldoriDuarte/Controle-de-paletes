const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function cadastrar(req, res) {
  try {
    const { nome } = req.body;

    if (!nome) {
      return res.status(400).json({ error: 'Preencha o nome do fiscal.' });
    }

    const nomeUpper = nome.trim().toUpperCase();

    const existente = await prisma.fiscal.findUnique({ where: { nome: nomeUpper } });
    if (existente) {
      return res.status(400).json({ error: 'Já existe um fiscal cadastrado com este nome.' });
    }

    await prisma.fiscal.create({
      data: { nome: nomeUpper }
    });

    res.json({ success: true, message: 'Fiscal cadastrado com sucesso!' });
  } catch (error) {
    console.error('Erro ao cadastrar fiscal:', error);
    res.status(500).json({ error: 'Erro interno ao salvar fiscal.' });
  }
}

module.exports = { cadastrar };