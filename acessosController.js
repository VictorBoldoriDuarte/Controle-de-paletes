const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const fs = require('fs');
const path = require('path');

const MODULOS = [
  'TRANSFERENCIA_SAIDA', 'TRANSFERENCIA_ENTRADA', 'ENTREGA_SAIDA', 'ENTREGA_ENTRADA',
  'INDUSTRIA_SAIDA', 'INDUSTRIA_ENTRADA', 'CAD_MOTORISTA', 'CAD_INDUSTRIA',
  'CAD_USUARIO', 'INVENTARIO', 'PAINEL_ERROS', 'MOV_DIARIAS', 'RELATORIO',
  'REIMPRESSAO_TERMO', 'PAINEL_ACESSOS', 'CAD_FISCAL', 'VALE_PALETE'
];

async function getCargosPresetsObj() {
  let presets = {
    ADMIN: MODULOS, // Força a possuir tudo de fábrica
    EXPEDICAO: ['TRANSFERENCIA_SAIDA', 'TRANSFERENCIA_ENTRADA', 'ENTREGA_SAIDA', 'ENTREGA_ENTRADA', 'INDUSTRIA_SAIDA', 'INDUSTRIA_ENTRADA', 'CAD_MOTORISTA', 'REIMPRESSAO_TERMO'],
    ESTOQUE: ['INVENTARIO', 'RELATORIO'],
    GERENCIA: ['RELATORIO', 'REIMPRESSAO_TERMO', 'VALE_PALETE', 'CAD_INDUSTRIA', 'CAD_FISCAL', 'PAINEL_ACESSOS']
  };

  const conf = await prisma.configuracao.findUnique({ where: { chave: 'PRESETS_CARGOS' } });
  if (conf && conf.valor) {
    try { 
      const savedPresets = JSON.parse(conf.valor); 
      presets = { ...presets, ...savedPresets };
    } catch (e) {}
  }
  
  // 🛡️ Blindagem: Impede que qualquer configuração de banco apague o acesso do ADMIN
  presets.ADMIN = MODULOS;
  return presets;
}

async function listarUsuariosParaSelect(req, res) {
  try {
    const users = await prisma.usuario.findMany({ select: { usuario: true }, orderBy: { usuario: 'asc' } });
    res.json(users.map(u => u.usuario));
  } catch (error) {
    res.status(500).json({ error: 'Erro ao listar usuários.' });
  }
}

async function buscarAcessos(req, res) {
  try {
    const { usuario } = req.params;
    const user = await prisma.usuario.findUnique({ where: { usuario: usuario.toUpperCase() } });
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });

    let permissoesAtivas = [];
    try { permissoesAtivas = JSON.parse(user.permissoes); } catch (e) {}
    try { 
      if (user.permissoes) {
        permissoesAtivas = JSON.parse(user.permissoes); 
      } else {
        const permissoesPorCargo = await getCargosPresetsObj();
        permissoesAtivas = permissoesPorCargo[user.cargo] || [];
      }
    } catch (e) {}

    // 🛡️ Força que o usuário individual retorne visualmente com tudo marcado se for Admin
    if (user.cargo === 'ADMIN') {
      permissoesAtivas = MODULOS;
    }

    // 🛡️ Garante que visualmente o ADMIN nunca pareça bloqueado na interface
    res.json({ success: true, modulos: MODULOS, permissoesAtivas, bloqueado: user.cargo === 'ADMIN' ? false : user.bloqueado });
  } catch (error) {
    res.status(500).json({ error: 'Erro ao buscar acessos.' });
  }
}

async function salvarAcessos(req, res) {
  try {
    const { usuario } = req.params;
    const { permissoesAtivas, bloqueado } = req.body;

    const user = await prisma.usuario.findUnique({ where: { usuario: usuario.toUpperCase() } });
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });

    const finalPermissoes = (user.cargo === 'ADMIN') ? MODULOS : (permissoesAtivas || []);
    // 🛡️ Impede salvar status de bloqueado no banco se for ADMIN
    const finalBloqueado = (user.cargo === 'ADMIN') ? false : Boolean(bloqueado);

    await prisma.usuario.update({
      where: { usuario: usuario.toUpperCase() },
      data: { permissoes: JSON.stringify(finalPermissoes), bloqueado: finalBloqueado }
    });

    res.json({ success: true, message: 'Acessos atualizados com sucesso!' });
  } catch (error) {
    res.status(500).json({ error: 'Erro ao salvar acessos.' });
  }
}

async function listarCargos(req, res) {
  try {
    const presets = await getCargosPresetsObj();
    res.json(Object.keys(presets).sort());
  } catch (error) {
    res.status(500).json({ error: 'Erro ao listar cargos.' });
  }
}

async function buscarAcessosCargo(req, res) {
  try {
    const { cargo } = req.params;
    const presets = await getCargosPresetsObj();
    const permissoesAtivas = presets[cargo.toUpperCase()] || [];
    res.json({ success: true, modulos: MODULOS, permissoesAtivas });
  } catch (error) {
    res.status(500).json({ error: 'Erro ao buscar acessos do cargo.' });
  }
}

async function salvarAcessosCargo(req, res) {
  try {
    const { cargo } = req.params;
    const { permissoesAtivas } = req.body;
    const presets = await getCargosPresetsObj();
    
    presets[cargo.toUpperCase()] = permissoesAtivas || [];
    // 🛡️ Evita sobrescrita via edição de Cargos
    presets.ADMIN = MODULOS; 
    
    await prisma.configuracao.upsert({
      where: { chave: 'PRESETS_CARGOS' },
      update: { valor: JSON.stringify(presets) },
      create: { chave: 'PRESETS_CARGOS', valor: JSON.stringify(presets) }
    });
    res.json({ success: true, message: 'Permissões do cargo salvas com sucesso!' });
  } catch (error) {
    res.status(500).json({ error: 'Erro ao salvar acessos do cargo.' });
  }
}

async function criarCargo(req, res) {
  try {
    const { novoCargo } = req.body;
    if (!novoCargo) return res.status(400).json({ error: 'Nome do cargo é obrigatório.' });
    const nomeUpper = novoCargo.trim().toUpperCase();
    const presets = await getCargosPresetsObj();
    if (presets[nomeUpper]) return res.status(400).json({ error: 'Este cargo já existe.' });
    presets[nomeUpper] = [];
    await prisma.configuracao.upsert({ where: { chave: 'PRESETS_CARGOS' }, update: { valor: JSON.stringify(presets) }, create: { chave: 'PRESETS_CARGOS', valor: JSON.stringify(presets) } });
    res.json({ success: true, message: 'Novo cargo adicionado com sucesso!' });
  } catch (error) {
    res.status(500).json({ error: 'Erro ao criar cargo.' });
  }
}

async function listarLogsAcesso(req, res) {
  try {
    const logPath = path.join(__dirname, 'logs_acesso.json');
    let logs = [];
    if (fs.existsSync(logPath)) {
      logs = JSON.parse(fs.readFileSync(logPath, 'utf8'));
    }
    res.json(logs);
  } catch (error) {
    res.status(500).json({ error: 'Erro ao ler logs de acesso.' });
  }
}

module.exports = { buscarAcessos, salvarAcessos, listarUsuariosParaSelect, getCargosPresetsObj, listarCargos, buscarAcessosCargo, salvarAcessosCargo, criarCargo, listarLogsAcesso, MODULOS };