const { PrismaClient } = require('@prisma/client');
const puppeteer = require('puppeteer');
const prisma = new PrismaClient();

function gerarCodigoRastreio(numeroVale, loteId) {
  const numero = String(numeroVale).padStart(6, '0');
  const loteLimpo = String(loteId || '').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(-10);
  return `VP-${numero}-${loteLimpo}`;
}

function gerarValePaletesHtml(fiscalNome, valesCriados) {
  const POR_PAGINA = 4;
  const total = valesCriados.length;

  function valeHtml(vale) {
    const numStr = String(vale.id).padStart(6, '0');
    return `
      <div class="vale">
        <div class="header">
          <div class="titulo">VALE PALETES</div>
          <div class="meta">
            <div class="metaRow"><b>Data/Hora:</b><span class="linhaMeta"></span></div>
            <div class="metaRow"><b>Fiscal:</b> ${fiscalNome}</div>
            <div class="metaRow"><b>Nº Vale:</b> ${numStr}</div>
            <div class="metaRow"><b>Rastreio:</b> ${vale.codigo_rastreio}</div>
          </div>
        </div>
        <div class="linha"><span class="lbl">Motorista:</span><span class="campo"></span></div>
        <div class="grid">
          <div class="box"><div class="lbl2">PBR</div><div class="campo2"></div></div>
          <div class="box"><div class="lbl2">CHEP</div><div class="campo2"></div></div>
          <div class="box"><div class="lbl2">CHAPATEX</div><div class="campo2"></div></div>
        </div>
        <div class="assin">
          <div><div class="lbl3">Assinatura do Motorista</div><div class="linhaAss"></div></div>
          <div><div class="lbl3">Assinatura do Fiscal</div><div class="linhaAss"></div></div>
        </div>
      </div>
    `;
  }

  let pages = [];
  const pageCount = Math.ceil(total / POR_PAGINA);

  for (let p = 0; p < pageCount; p++) {
    let blocos = [];
    for (let i = 0; i < POR_PAGINA; i++) {
      const idx = p * POR_PAGINA + i;
      if (idx < total) blocos.push(valeHtml(valesCriados[idx]));
      else blocos.push(`<div class="vale vale-vazio"></div>`);
    }
    pages.push(`<div class="folha" style="${p < pageCount - 1 ? 'page-break-after:always;' : ''}">${blocos.join('')}</div>`);
  }

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Vale Paletes</title><style>
    @page { size: A4; margin: 8mm; } * { box-sizing: border-box; } html, body { margin: 0; padding: 0; font-family: Arial, sans-serif; font-size: 11px; color: #000; } 
    .folha { height: 279mm; display: grid; grid-template-rows: repeat(4, 1fr); gap: 4mm; } 
    .vale { border: 2px solid #000; border-radius: 8px; padding: 7px; display: flex; flex-direction: column; justify-content: space-between; page-break-inside: avoid; min-height: 0; } 
    .vale-vazio { visibility: hidden; border: none; padding: 0; } .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; } 
    .titulo { font-size: 14px; font-weight: 900; line-height: 1.1; } .meta { font-size: 10px; text-align: right; line-height: 1.2; min-width: 220px; } 
    .metaRow { display: flex; justify-content: flex-end; gap: 5px; align-items: center; margin-bottom: 2px; } .linhaMeta { display: inline-block; width: 110px; border-bottom: 1px solid #000; height: 10px; } 
    .linha { margin-top: 6px; display: flex; gap: 6px; align-items: center; } .lbl { font-weight: 800; min-width: 62px; } .campo { flex: 1; border-bottom: 1px solid #000; height: 14px; } 
    .grid { margin-top: 7px; display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 7px; } .box { border: 1px solid #000; border-radius: 6px; padding: 5px; min-height: 34px; display: flex; flex-direction: column; justify-content: space-between; } 
    .lbl2 { font-weight: 900; font-size: 10px; } .campo2 { border-bottom: 1px solid #000; height: 12px; } .assin { margin-top: 7px; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; } 
    .lbl3 { font-size: 9px; font-weight: 800; margin-bottom: 3px; } .linhaAss { border-bottom: 1px solid #000; height: 12px; }
  </style></head><body>${pages.join('')}</body></html>`;
}

async function gerarLote(req, res) {
  try {
    const { fiscal, quantidade } = req.body;
    const usuarioLogado = req.user.usuario; // 🛡️ Zero Trust
    const total = parseInt(quantidade) || 0;

    if (!fiscal) return res.status(400).json({ error: 'Informe o nome do fiscal.' });
    if (total <= 0 || total % 4 !== 0) return res.status(400).json({ error: 'A quantidade de vales deve ser múltiplo de 4 (Ex: 4, 8, 12, 16...).' });

    const loteId = `LOTE-${new Date().toISOString().replace(/\D/g, '').substring(0,14)}`;
    const valesCriados = [];

    // Grava os vales no banco e gera os códigos de rastreio
    await prisma.$transaction(async (tx) => {
      for (let i = 0; i < total; i++) {
        const vale = await tx.valePalete.create({
          data: { codigo_rastreio: `temp-${Date.now()}-${i}`, lote_id: loteId, fiscal, usuario: usuarioLogado, arquivo_nome: '' }
        });
        const codigo = gerarCodigoRastreio(vale.id, loteId);
        const arquivoNome = `Vale_Paletes_${fiscal.replace(/\s+/g, '_')}_${String(vale.id).padStart(6, '0')}.pdf`;
        
        await tx.valePalete.update({ where: { id: vale.id }, data: { codigo_rastreio: codigo, arquivo_nome: arquivoNome } });
        valesCriados.push({ id: vale.id, codigo_rastreio: codigo });
      }
    });

    // Gera o PDF
    const htmlContent = gerarValePaletesHtml(fiscal, valesCriados);
    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    await page.setContent(htmlContent, { waitUntil: 'networkidle0' });
    const pdfBuffer = await page.pdf({ format: 'A4', printBackground: true });
    await browser.close();

    res.json({
      success: true,
      message: `${total} Vales Palete gerados com sucesso!`,
      fileName: `Vale_Paletes_${fiscal.replace(/\s+/g, '_')}_Lote_${loteId}.pdf`,
      pdfBase64: Buffer.from(pdfBuffer).toString('base64'),
    });
  } catch (error) {
    console.error('Erro ao gerar Vales Palete:', error);
    res.status(500).json({ error: 'Erro interno ao gerar vales.' });
  }
}

module.exports = { gerarLote };