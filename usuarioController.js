const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const acessosController = require('./acessosController');
const bcrypt = require('bcryptjs');

async function cadastrar(req, res) {
  try {
    const { usuario, senha, cargo } = req.body;

    if (!usuario || !senha || !cargo) {
      return res.status(400).json({ error: 'Preencha todos os campos obrigatórios.' });
    }

    const userUpper = usuario.trim().toUpperCase();
    const cargoUpper = cargo.trim().toUpperCase();

    const existente = await prisma.usuario.findUnique({ where: { usuario: userUpper } });
    if (existente) {
      return res.status(400).json({ error: 'Já existe um usuário com este nome.' });
    }

    const permissoesPorCargo = await acessosController.getCargosPresetsObj();
    const permissoesIniciais = permissoesPorCargo[cargoUpper] || [];

    const hashedSenha = await bcrypt.hash(senha.trim(), 10);

    await prisma.usuario.create({
      data: {
        usuario: userUpper,
        senha: hashedSenha,
        cargo: cargoUpper,
        permissoes: JSON.stringify(permissoesIniciais)
      }
    });

    res.json({ success: true, message: 'Usuário cadastrado com sucesso!' });
  } catch (error) {
    console.error('Erro ao cadastrar usuário:', error);
    res.status(500).json({ error: 'Erro interno ao salvar usuário.' });
  }
}

async function alterarSenha(req, res) {
  try {
    const { usuario } = req.params;
    const { senhaAtual, novaSenha } = req.body;

    if (!senhaAtual || !novaSenha) {
      return res.status(400).json({ error: 'Preencha a senha atual e a nova senha.' });
    }

    const user = await prisma.usuario.findUnique({ where: { usuario: usuario.toUpperCase() } });
    
    if (!user) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    let senhaValida = false;
    if (user.senha.startsWith('$2a$') || user.senha.startsWith('$2b$')) {
      senhaValida = await bcrypt.compare(senhaAtual, user.senha);
    } else {
      senhaValida = (user.senha === senhaAtual);
    }

    if (!senhaValida) {
      return res.status(400).json({ error: 'A senha atual está incorreta.' });
    }

    const hashedNovaSenha = await bcrypt.hash(novaSenha.trim(), 10);

    await prisma.usuario.update({
      where: { usuario: usuario.toUpperCase() },
      data: { senha: hashedNovaSenha }
    });

    res.json({ success: true, message: 'Senha alterada com sucesso!' });
  } catch (error) {
    console.error('Erro ao alterar senha:', error);
    res.status(500).json({ error: 'Erro interno ao alterar senha.' });
  }
}

module.exports = { cadastrar, alterarSenha };