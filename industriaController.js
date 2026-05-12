const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function cadastrar(req, res) {
  try {
    const { nome, cnpj, cidade, estado } = req.body;

    if (!nome || !cnpj || !cidade || !estado) {
      return res.status(400).json({ error: 'Preencha todos os campos obrigatórios.' });
    }

    const cnpjLimpo = String(cnpj).replace(/\D/g, '');

    // Verifica se já existe CNPJ
    const existenteCnpj = await prisma.industria.findUnique({ where: { cnpj: cnpjLimpo } });
    if (existenteCnpj) {
      return res.status(400).json({ error: 'Já existe uma indústria com este CNPJ.' });
    }

    // Verifica se já existe Nome
    const existenteNome = await prisma.industria.findUnique({ where: { nome: nome.trim().toUpperCase() } });
    if (existenteNome) {
      return res.status(400).json({ error: 'Já existe uma indústria cadastrada com este nome.' });
    }

    await prisma.industria.create({
      data: {
        nome: nome.trim().toUpperCase(),
        cnpj: cnpjLimpo,
        cidade: cidade.trim(),
        estado: estado.trim().toUpperCase()
      }
    });

    res.json({ success: true, message: 'Indústria cadastrada com sucesso!' });
  } catch (error) {
    console.error('Erro ao cadastrar indústria:', error);
    res.status(500).json({ error: 'Erro interno ao salvar indústria.' });
  }
}

async function editar(req, res) {
  try {
    const { cnpj } = req.params; // CNPJ original da URL
    const { nome, cnpjNovo, cidade, estado } = req.body;

    if (!nome || !cnpjNovo || !cidade || !estado) {
      return res.status(400).json({ error: 'Preencha todos os campos obrigatórios.' });
    }

    const cnpjOriginalLimpo = String(cnpj).replace(/\D/g, '');
    const cnpjNovoLimpo = String(cnpjNovo).replace(/\D/g, '');

    await prisma.industria.update({
      where: { cnpj: cnpjOriginalLimpo },
      data: {
        nome: nome.trim().toUpperCase(),
        cnpj: cnpjNovoLimpo,
        cidade: cidade.trim(),
        estado: estado.trim().toUpperCase()
      }
    });

    res.json({ success: true, message: 'Indústria atualizada com sucesso!' });
  } catch (error) {
    console.error('Erro ao editar indústria:', error);
    if (error.code === 'P2002') {
      return res.status(400).json({ error: 'Já existe outra indústria usando este Nome ou CNPJ.' });
    }
    res.status(500).json({ error: 'Erro interno ao atualizar indústria.' });
  }
}

module.exports = { cadastrar, editar };