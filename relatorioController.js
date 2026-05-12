const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function getExtrato(req, res) {
  try {
    const { dataInicial, dataFinal, tipo, movimento, responsavel, referencia } = req.query;

    if (!dataInicial || !dataFinal) {
      return res.status(400).json({ error: 'Informe a data inicial e final.' });
    }

    // Ajusta as datas para englobar o começo do dia inicial e o fim do dia final
    const inicio = new Date(`${dataInicial}T00:00:00.000Z`);
    const fim = new Date(`${dataFinal}T23:59:59.999Z`);

    let whereClause = {
      data_hora: { gte: inicio, lte: fim }
    };

    if (tipo && tipo !== 'TODOS') whereClause.tipo = tipo;
    if (movimento && movimento !== 'TODOS') whereClause.movimento = movimento;
    if (referencia) whereClause.referencia = { contains: referencia };
    
    // O "responsável" pode estar nas colunas motorista, industria ou filial, dependendo do tipo da operação
    if (responsavel) {
      whereClause.OR = [
        { motorista: { contains: responsavel } },
        { industria: { contains: responsavel } },
        { filial: { contains: responsavel } }
      ];
    }

    const movimentacoes = await prisma.movimentacao.findMany({
      where: whereClause,
      orderBy: { data_hora: 'desc' }
    });

    let resumo = { totalRegistros: 0, pbr: 0, chep: 0, chapatex: 0, entradas: 0, saidas: 0 };
    
    const linhas = movimentacoes.map(m => {
      resumo.totalRegistros++;
      resumo.pbr += m.pbr;
      resumo.chep += m.chep;
      resumo.chapatex += m.chapatex;
      if (m.movimento === 'ENTRADA') resumo.entradas++;
      if (m.movimento === 'SAIDA') resumo.saidas++;

      let resp = m.motorista || m.industria || m.filial || '-';
      
      return { id: m.id, dataHora: m.data_hora, tipo: m.tipo, movimento: m.movimento, referencia: m.referencia, responsavel: resp, pbr: m.pbr, chep: m.chep, chapatex: m.chapatex };
    });

    res.json({ success: true, resumo, linhas });
  } catch (error) {
    console.error('Erro ao gerar extrato:', error);
    res.status(500).json({ error: 'Erro interno ao gerar extrato de movimentações.' });
  }
}

async function getSaldosFiliais(req, res) {
  try {
    const { dataInicial, dataFinal } = req.query;
    let whereClause = { tipo: 'TRANSFERENCIA' };

    if (dataInicial && dataFinal) {
      const inicio = new Date(`${dataInicial}T00:00:00.000Z`);
      const fim = new Date(`${dataFinal}T23:59:59.999Z`);
      whereClause.data_hora = { gte: inicio, lte: fim };
    }

    const movimentacoes = await prisma.movimentacao.findMany({
      where: whereClause,
      orderBy: { data_hora: 'asc' } // Ascendente para mapear cronologicamente a última data
    });

    const mapa = {};

    movimentacoes.forEach(m => {
      const filial = m.filial;
      if (!filial) return;

      if (!mapa[filial]) {
        mapa[filial] = {
          filial, totalSaidas: 0, totalEntradas: 0, pbrSaida: 0, chepSaida: 0, chapatexSaida: 0,
          pbrEntrada: 0, chepEntrada: 0, chapatexEntrada: 0, ultimaSaida: null, ultimaEntrada: null
        };
      }

      if (m.movimento === 'SAIDA') {
        mapa[filial].totalSaidas++; mapa[filial].pbrSaida += m.pbr; mapa[filial].chepSaida += m.chep; mapa[filial].chapatexSaida += m.chapatex; mapa[filial].ultimaSaida = m.data_hora;
      } else if (m.movimento === 'ENTRADA') {
        mapa[filial].totalEntradas++; mapa[filial].pbrEntrada += m.pbr; mapa[filial].chepEntrada += m.chep; mapa[filial].chapatexEntrada += m.chapatex; mapa[filial].ultimaEntrada = m.data_hora;
      }
    });

    const resultado = Object.values(mapa).map(item => ({
      filial: item.filial, ultimaSaida: item.ultimaSaida ? item.ultimaSaida.toISOString() : null, ultimaEntrada: item.ultimaEntrada ? item.ultimaEntrada.toISOString() : null,
      totalSaidas: item.totalSaidas, totalEntradas: item.totalEntradas,
      pbrSaldo: item.pbrSaida - item.pbrEntrada, chepSaldo: item.chepSaida - item.chepEntrada, chapatexSaldo: item.chapatexSaida - item.chapatexEntrada
    })).sort((a, b) => a.filial.localeCompare(b.filial));

    res.json({ success: true, dados: resultado });
  } catch (error) {
    console.error('Erro ao gerar saldos por filial:', error);
    res.status(500).json({ error: 'Erro interno ao gerar saldos.' });
  }
}

async function getEntregasPendentes(req, res) {
  try {
    const movimentacoes = await prisma.movimentacao.findMany({
      where: { tipo: 'ENTREGA' },
      orderBy: { data_hora: 'asc' }
    });

    const pendentes = {};

    movimentacoes.forEach(m => {
      const chave = m.referencia || 'SEM_ORDEM';
      
      if (!pendentes[chave]) {
        pendentes[chave] = { ordem: chave, motorista: m.motorista, saidaPbr: 0, saidaChep: 0, saidaChapatex: 0, entradaPbr: 0, entradaChep: 0, entradaChapatex: 0, dataSaida: null };
      }
      
      if (m.movimento === 'SAIDA') {
        pendentes[chave].saidaPbr += m.pbr; pendentes[chave].saidaChep += m.chep; pendentes[chave].saidaChapatex += m.chapatex;
        if (!pendentes[chave].dataSaida || m.data_hora < pendentes[chave].dataSaida) pendentes[chave].dataSaida = m.data_hora;
        if (!pendentes[chave].motorista && m.motorista) pendentes[chave].motorista = m.motorista;
      } else if (m.movimento === 'ENTRADA') {
        pendentes[chave].entradaPbr += m.pbr; pendentes[chave].entradaChep += m.chep; pendentes[chave].entradaChapatex += m.chapatex;
      }
    });

    const resultado = [];
    for (const key in pendentes) {
      const item = pendentes[key];
      const pbr = item.saidaPbr - item.entradaPbr; const chep = item.saidaChep - item.entradaChep; const chapatex = item.saidaChapatex - item.entradaChapatex;
      
      if (pbr > 0 || chep > 0 || chapatex > 0) {
        resultado.push({ ordem: item.ordem, motorista: item.motorista, dataSaida: item.dataSaida, pbr, chep, chapatex });
      }
    }

    res.json({ success: true, dados: resultado.sort((a, b) => new Date(b.dataSaida) - new Date(a.dataSaida)) });
  } catch (error) {
    console.error('Erro ao buscar entregas pendentes:', error);
    res.status(500).json({ error: 'Erro interno ao buscar entregas pendentes.' });
  }
}

async function getSaldosIndustrias(req, res) {
  try {
    const { dataInicial, dataFinal } = req.query;
    let whereClause = { tipo: 'INDUSTRIA' };

    if (dataInicial && dataFinal) {
      const inicio = new Date(`${dataInicial}T00:00:00.000Z`);
      const fim = new Date(`${dataFinal}T23:59:59.999Z`);
      whereClause.data_hora = { gte: inicio, lte: fim };
    }

    const movimentacoes = await prisma.movimentacao.findMany({
      where: whereClause,
      orderBy: { data_hora: 'asc' }
    });

    const mapa = {};

    movimentacoes.forEach(m => {
      const idt = m.industria;
      if (!idt) return;

      if (!mapa[idt]) {
        mapa[idt] = {
          industria: idt, totalSaidas: 0, totalEntradas: 0, pbrSaida: 0, chepSaida: 0, chapatexSaida: 0,
          pbrEntrada: 0, chepEntrada: 0, chapatexEntrada: 0, ultimaSaida: null, ultimaEntrada: null
        };
      }

      if (m.movimento === 'SAIDA') {
        mapa[idt].totalSaidas++; mapa[idt].pbrSaida += m.pbr; mapa[idt].chepSaida += m.chep; mapa[idt].chapatexSaida += m.chapatex; mapa[idt].ultimaSaida = m.data_hora;
      } else if (m.movimento === 'ENTRADA') {
        mapa[idt].totalEntradas++; mapa[idt].pbrEntrada += m.pbr; mapa[idt].chepEntrada += m.chep; mapa[idt].chapatexEntrada += m.chapatex; mapa[idt].ultimaEntrada = m.data_hora;
      }
    });

    const resultado = Object.values(mapa).map(item => ({
      industria: item.industria, ultimaSaida: item.ultimaSaida ? item.ultimaSaida.toISOString() : null, ultimaEntrada: item.ultimaEntrada ? item.ultimaEntrada.toISOString() : null,
      totalSaidas: item.totalSaidas, totalEntradas: item.totalEntradas,
      pbrSaldo: item.pbrSaida - item.pbrEntrada, chepSaldo: item.chepSaida - item.chepEntrada, chapatexSaldo: item.chapatexSaida - item.chapatexEntrada
    })).sort((a, b) => a.industria.localeCompare(b.industria));

    res.json({ success: true, dados: resultado });
  } catch (error) {
    console.error('Erro ao gerar saldos por indústria:', error);
    res.status(500).json({ error: 'Erro interno ao gerar saldos.' });
  }
}

module.exports = { getExtrato, getSaldosFiliais, getEntregasPendentes, getSaldosIndustrias };