const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function cadastrar(req, res) {
  try {
    const { nome, cpf, placa, placa_reboque, tipo_veiculo, transportador } = req.body;

    // Validação básica
    if (!nome || !cpf || !placa || !tipo_veiculo || !transportador) {
      return res.status(400).json({ error: 'Preencha todos os campos obrigatórios.' });
    }

    const cpfLimpo = cpf.replace(/\D/g, '');

    // Verifica se já existe um motorista com este CPF
    const existente = await prisma.motorista.findUnique({ where: { cpf: cpfLimpo } });
    if (existente) {
      return res.status(400).json({ error: 'Já existe um motorista cadastrado com este CPF.' });
    }

    // Salva no banco de dados
    await prisma.motorista.create({
      data: {
        nome: nome.trim().toUpperCase(),
        cpf: cpfLimpo,
        placa: placa.trim().toUpperCase(),
        placa_reboque: placa_reboque ? placa_reboque.trim().toUpperCase() : null,
        tipo_veiculo: tipo_veiculo.trim().toUpperCase(),
        transportador: transportador.trim().toUpperCase()
      }
    });

    res.json({ success: true, message: 'Motorista cadastrado com sucesso!' });
  } catch (error) {
    console.error('Erro ao cadastrar motorista:', error);
    res.status(500).json({ error: 'Erro interno ao salvar motorista.' });
  }
}

async function editar(req, res) {
  try {
    const { cpf } = req.params; // CPF original que vem na URL
    const { nome, cpfNovo, placa, placa_reboque, tipo_veiculo, transportador } = req.body;

    if (!nome || !cpfNovo || !placa || !tipo_veiculo || !transportador) {
      return res.status(400).json({ error: 'Preencha todos os campos obrigatórios.' });
    }

    const cpfOriginalLimpo = cpf.replace(/\D/g, '');
    const cpfNovoLimpo = cpfNovo.replace(/\D/g, '');
    const nomeUpper = nome.trim().toUpperCase();

    // Busca o motorista atual
    const motoristaAtual = await prisma.motorista.findUnique({ where: { cpf: cpfOriginalLimpo } });
    if (!motoristaAtual) {
      return res.status(404).json({ error: 'Motorista não encontrado.' });
    }

    // Atualiza os dados usando a restrição única (CPF)
    await prisma.motorista.update({
      where: { cpf: cpfOriginalLimpo },
      data: {
        nome: nomeUpper,
        cpf: cpfNovoLimpo,
        placa: placa.trim().toUpperCase(),
        placa_reboque: placa_reboque ? placa_reboque.trim().toUpperCase() : null,
        tipo_veiculo: tipo_veiculo.trim().toUpperCase(),
        transportador: transportador.trim().toUpperCase()
      }
    });

    res.json({ success: true, message: 'Motorista atualizado com sucesso!' });
  } catch (error) {
    console.error('Erro ao editar motorista:', error);
    // O Prisma lança um erro P2002 se violar a restrição de nome ou cpf únicos durante o update
    if (error.code === 'P2002') {
      return res.status(400).json({ error: 'Já existe outro motorista usando este Nome ou CPF.' });
    }
    res.status(500).json({ error: 'Erro interno ao atualizar motorista.' });
  }
}

module.exports = { cadastrar, editar };