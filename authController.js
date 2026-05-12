const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const acessosController = require('./acessosController');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const SECRET = 'chave_super_secreta_podium_truck_2024';
const fs = require('fs');
const path = require('path');

function registrarLogAcesso(usuario, ip, sucesso, motivo) {
  try {
    const logPath = path.join(__dirname, 'logs_acesso.json');
    let logs = [];
    if (fs.existsSync(logPath)) {
      logs = JSON.parse(fs.readFileSync(logPath, 'utf8'));
    }
    logs.unshift({ data_hora: new Date().toISOString(), usuario: usuario || 'DESCONHECIDO', ip: ip || '0.0.0.0', sucesso, motivo: motivo || '' });
    if (logs.length > 500) logs = logs.slice(0, 500); // Mantém apenas os últimos 500 acessos
    fs.writeFileSync(logPath, JSON.stringify(logs, null, 2));
  } catch (e) { console.error('Erro ao salvar log de acesso:', e); }
}

async function login(req, res) {
  const { usuario, senha } = req.body;
  const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;

  if (!usuario || !senha) {
    return res.status(400).json({ error: 'Informe usuário e senha.' });
  }

  try {
    // Busca todos os usuários e filtra ignorando maiúsculas/minúsculas
    const users = await prisma.usuario.findMany();
    const user = users.find(u => u.usuario.toUpperCase() === usuario.toUpperCase());

    if (!user) {
      registrarLogAcesso(usuario, ip, false, 'Usuário não encontrado');
      return res.status(401).json({ error: 'Usuário ou senha inválidos.' });
    }
      
    // Migração transparente para senhas criptografadas (bcrypt)
    let senhaValida = false;
    let precisaAtualizarHash = false;

    if (user.senha.startsWith('$2a$') || user.senha.startsWith('$2b$')) {
      senhaValida = await bcrypt.compare(senha, user.senha);
    } else {
      senhaValida = (user.senha === senha);
      if (senhaValida) precisaAtualizarHash = true;
    }

    if (!senhaValida) {
      registrarLogAcesso(usuario, ip, false, 'Senha incorreta');
      return res.status(401).json({ error: 'Usuário ou senha inválidos.' });
    }

    // 🛡️ Blinda o ADMIN contra bloqueios acidentais
    if (user.bloqueado && user.cargo !== 'ADMIN' && user.cargo !== 'ADMINISTRADOR') {
      registrarLogAcesso(usuario, ip, false, 'Conta bloqueada');
      return res.status(403).json({ error: '🚫 Usuário bloqueado. Procure um administrador.' });
    }

    let permissoesAtivas = [];
    try { 
      if (user.permissoes) {
        permissoesAtivas = JSON.parse(user.permissoes); 
      } else {
        const permissoesPorCargo = await acessosController.getCargosPresetsObj();
        permissoesAtivas = permissoesPorCargo[user.cargo] || [];
      }
    } catch (e) {}

    // 🛡️ Blinda o login para que a sessão do Admin sempre inicie de forma irrestrita
    if (user.cargo === 'ADMIN' || user.cargo === 'ADMINISTRADOR') {
      permissoesAtivas = acessosController.MODULOS;
    }

    // Gera o JWT de Segurança
    const token = jwt.sign({ usuario: user.usuario, cargo: user.cargo, permissoes: permissoesAtivas }, SECRET, { expiresIn: '12h' });

    if (precisaAtualizarHash) {
      const hashed = await bcrypt.hash(senha, 10);
      await prisma.usuario.update({ where: { usuario: user.usuario }, data: { senha: hashed } });
    }

    registrarLogAcesso(user.usuario, ip, true, 'Login bem-sucedido');

    // Retorna a sessão para o frontend
    res.json({
      usuario: user.usuario,
      cargo: user.cargo,
      permissoes: permissoesAtivas,
      token: token
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
}

module.exports = { login };