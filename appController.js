const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const acessosController = require('./acessosController');

async function getBootstrap(req, res) {
  try {
    // 🛡️ Minimização de Dados (Data Minimization): Avalia privilégios
    const isAdmin = req.user.cargo === 'ADMIN' || req.user.cargo === 'ADMINISTRADOR';
    const p = req.user.permissoes || [];
    const has = (mod) => isAdmin || p.includes(mod);

    // Define o início e fim do dia atual para a busca
    const hojeInicio = new Date();
    hojeInicio.setHours(0, 0, 0, 0);
    const hojeFim = new Date();
    hojeFim.setHours(23, 59, 59, 999);

    // Busca os dados simultaneamente no banco para máxima velocidade
    const [motoristas, industrias, fiscais, estoque, movimentosHoje, todasEntregas] = await Promise.all([
      (has('CAD_MOTORISTA') || has('ENTREGA_SAIDA') || has('ENTREGA_ENTRADA') || has('TRANSFERENCIA_SAIDA') || has('TRANSFERENCIA_ENTRADA') || has('REIMPRESSAO_TERMO')) ? prisma.motorista.findMany({ select: { nome: true }, orderBy: { nome: 'asc' } }) : [],
      (has('CAD_INDUSTRIA') || has('INDUSTRIA_SAIDA') || has('INDUSTRIA_ENTRADA')) ? prisma.industria.findMany({ select: { nome: true }, orderBy: { nome: 'asc' } }) : [],
      (has('CAD_FISCAL') || has('VALE_PALETE')) ? prisma.fiscal.findMany({ where: { ativo: true }, select: { nome: true }, orderBy: { nome: 'asc' } }) : [],
      (has('INVENTARIO') || has('RELATORIO') || has('TRANSFERENCIA_SAIDA') || has('ENTREGA_SAIDA') || has('INDUSTRIA_SAIDA') || has('TRANSFERENCIA_ENTRADA') || has('ENTREGA_ENTRADA') || has('INDUSTRIA_ENTRADA')) ? prisma.estoque.findUnique({ where: { id: 1 } }) : null,
      prisma.movimentacao.findMany({
        where: { data_hora: { gte: hojeInicio, lte: hojeFim } },
        orderBy: { data_hora: 'desc' }
      }),
      prisma.movimentacao.findMany({ where: { tipo: 'ENTREGA' } })
    ]);

    // Calcula o total de paletes pendentes (que saíram e não voltaram)
    let totalPaletesPendentes = 0;
    const mapPendentes = {};
    todasEntregas.forEach(m => {
      const chave = m.referencia || 'SEM_ORDEM';
      if (!mapPendentes[chave]) mapPendentes[chave] = { pbr: 0, chep: 0, chapatex: 0 };
      if (m.movimento === 'SAIDA') {
        mapPendentes[chave].pbr += m.pbr; mapPendentes[chave].chep += m.chep; mapPendentes[chave].chapatex += m.chapatex;
      } else if (m.movimento === 'ENTRADA') {
        mapPendentes[chave].pbr -= m.pbr; mapPendentes[chave].chep -= m.chep; mapPendentes[chave].chapatex -= m.chapatex;
      }
    });

    for (const key in mapPendentes) {
      const p = mapPendentes[key];
      const saldo = p.pbr + p.chep + p.chapatex;
      if (saldo > 0) totalPaletesPendentes += saldo;
    }

    const cargosObj = await acessosController.getCargosPresetsObj();
    const cargos = Object.keys(cargosObj).sort();

    // Processa os dados do dia
    let resumo = { entradas: 0, saidas: 0, transferencias: 0, pendentes: totalPaletesPendentes };
    let ultimasEntregas = [];
    let ultimasTransferencias = [];

    movimentosHoje.forEach(mov => {
      if (mov.movimento === 'ENTRADA') resumo.entradas++;
      if (mov.movimento === 'SAIDA') resumo.saidas++;
      if (mov.tipo === 'TRANSFERENCIA') resumo.transferencias++;

      const horaStr = mov.data_hora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const item = {
        hora: horaStr,
        movimento: mov.movimento === 'ENTRADA' ? 'Entrada' : 'Saída',
        responsavel: mov.motorista || mov.industria || '-',
        referencia: mov.referencia || '-',
        pbr: mov.pbr, chep: mov.chep, chapatex: mov.chapatex
      };

      if (mov.tipo === 'ENTREGA' && ultimasEntregas.length < 10 && (has('ENTREGA_SAIDA') || has('ENTREGA_ENTRADA') || has('RELATORIO'))) {
        ultimasEntregas.push(item);
      }
      if (mov.tipo === 'TRANSFERENCIA' && ultimasTransferencias.length < 10 && (has('TRANSFERENCIA_SAIDA') || has('TRANSFERENCIA_ENTRADA') || has('RELATORIO'))) {
        ultimasTransferencias.push(item);
      }
    });

    res.json({
      motoristas: motoristas ? motoristas.map(m => m.nome) : [],
      industrias: industrias ? industrias.map(i => i.nome) : [],
      fiscais: fiscais ? fiscais.map(f => f.nome) : [],
      cargos: cargos,
      estoque: estoque || { pbr: 0, chep: 0, chapatex: 0 },
      resumoDia: resumo,
      histEntrega: ultimasEntregas,
      histTransferencia: ultimasTransferencias
    });

  } catch (error) {
    console.error("Erro no Bootstrap:", error);
    res.status(500).json({ error: 'Falha ao carregar dados iniciais do sistema.' });
  }
}

module.exports = {
  getBootstrap
};