const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function listar(req, res) {
  try {
    const notificacoes = await prisma.notificacao.findMany({ orderBy: { data_hora: 'desc' }, take: 50 });
    res.json(notificacoes);
  } catch (error) { res.status(500).json({ error: 'Erro ao buscar notificações' }); }
}

async function criar(req, res) {
  try {
    const { titulo, mensagem } = req.body;
    const usuarioLogado = req.user.usuario; // 🛡️ Zero Trust
    if (!titulo || !mensagem) return res.status(400).json({ error: 'Título e mensagem são obrigatórios' });
    
    await prisma.notificacao.create({ data: { titulo, mensagem, autor: usuarioLogado } });
    res.json({ success: true, message: 'Notificação enviada com sucesso!' });
  } catch (error) { res.status(500).json({ error: 'Erro ao criar notificação' }); }
}

async function checkNaoLidas(req, res) {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.json({ count: 0 });
    
    const user = await prisma.usuario.findUnique({ where: { usuario: usuario.toUpperCase() } });
    if (!user) return res.json({ count: 0 });

    let count = 0;
    if (!user.ultima_leitura) {
      count = await prisma.notificacao.count();
    } else {
      count = await prisma.notificacao.count({ where: { data_hora: { gt: user.ultima_leitura } } });
    }
    res.json({ count });
  } catch (error) { res.status(500).json({ error: 'Erro ao checar notificações lidas' }); }
}

async function marcarLidas(req, res) {
  try {
    const { usuario } = req.body;
    if (!usuario) return res.status(400).json({ error: 'Usuário não informado' });
    
    await prisma.usuario.update({
      where: { usuario: usuario.toUpperCase() },
      data: { ultima_leitura: new Date() }
    });
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: 'Erro ao marcar leitura' }); }
}

module.exports = { listar, criar, checkNaoLidas, marcarLidas };