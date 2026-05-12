const express = require('express');
const cors = require('cors');
const path = require('path');
const authController = require('./authController');
const appController = require('./appController');
const motoristaController = require('./motoristaController');
const industriaController = require('./industriaController');
const movimentacaoController = require('./movimentacaoController');
const entregaController = require('./entregaController');
const usuarioController = require('./usuarioController');
const fiscalController = require('./fiscalController');
const inventarioController = require('./inventarioController');
const valePaleteController = require('./valePaleteController');
const acessosController = require('./acessosController');
const configuracaoController = require('./configuracaoController');
const relatorioController = require('./relatorioController');
const notificacaoController = require('./notificacaoController');
const jwt = require('jsonwebtoken');
const SECRET = 'chave_super_secreta_podium_truck_2024';
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const geoip = require('geoip-lite');

const app = express();

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "https:"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: [],
    },
  },
  crossOriginEmbedderPolicy: false
})); // 🛡️ Content Security Policy Estrita
app.use(cors());
app.use(express.json({ limit: '1mb' })); // 🛡️ Trava payloads gigantes (Anti-DoS)

// 🛡️ Bloqueio Geográfico (Permite apenas IPs do Brasil)
app.use((req, res, next) => {
  let ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '';
  if (ip.includes(',')) ip = ip.split(',')[0].trim(); // Pega o primeiro IP caso passe por Proxies
  
  // Permite conexões de desenvolvimento local (localhost e rede interna)
  if (!ip || ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || ip.startsWith('192.168.') || ip.startsWith('10.')) {
    return next();
  }

  const geo = geoip.lookup(ip);
  if (geo && geo.country !== 'BR') {
    return res.status(403).json({ error: 'Acesso bloqueado: Sistema restrito ao território nacional.' });
  }
  next();
});

// 🛡️ Proteção contra Força Bruta no Login
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // Janela de 15 minutos
  max: 5, // Bloqueia o IP após 5 tentativas erradas
  message: { error: '🚫 Muitas tentativas falhas. Tente novamente em 15 minutos.' }
});

// Serve os arquivos visuais (index.html, styles.css, frontend.js) diretamente da pasta raiz
app.use(express.static(__dirname));

// Rotas de API
app.post('/api/auth/login', loginLimiter, authController.login);

// ==============================================================
// MIDDLEWARES DE SEGURANÇA (Prevenção de Vulnerabilidades API)
// ==============================================================
function verificarToken(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ error: 'Acesso negado. Token de segurança não fornecido.' });
  
  const token = authHeader.split(' ')[1];
  try {
    req.user = jwt.verify(token, SECRET);
    next();
  } catch (err) {
    res.status(401).json({ error: 'Sessão expirada ou token inválido. Faça login novamente.' });
  }
}

function checkPermissao(moduloRequerido) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Usuário não autenticado.' });
    if (req.user.cargo === 'ADMIN' || req.user.cargo === 'ADMINISTRADOR') return next();
    if (req.user.permissoes && req.user.permissoes.includes(moduloRequerido)) return next();
    res.status(403).json({ error: `Operação bloqueada pelo servidor. Permissão necessária no banco de dados: ${moduloRequerido}` });
  };
}

// Ativando blindagem para todas as rotas de API abaixo
app.use('/api', verificarToken);
// ==============================================================

app.get('/api/bootstrap', appController.getBootstrap); // Permitido a todos logados
app.post('/api/motoristas', checkPermissao('CAD_MOTORISTA'), motoristaController.cadastrar);
app.put('/api/motoristas/:cpf', checkPermissao('CAD_MOTORISTA'), motoristaController.editar);
app.post('/api/industrias', checkPermissao('CAD_INDUSTRIA'), industriaController.cadastrar);
app.put('/api/industrias/:cnpj', checkPermissao('CAD_INDUSTRIA'), industriaController.editar);
app.post('/api/movimentacoes', (req, res, next) => {
  const modulo = `${req.body.tipo}_${req.body.movimento}`.toUpperCase();
  checkPermissao(modulo)(req, res, next);
}, movimentacaoController.lancar);
app.post('/api/entregas/saida', checkPermissao('ENTREGA_SAIDA'), entregaController.lancarSaida);
app.post('/api/entregas/entrada', checkPermissao('ENTREGA_ENTRADA'), entregaController.lancarEntrada);
app.post('/api/entregas/reimprimir', checkPermissao('REIMPRESSAO_TERMO'), entregaController.reimprimir);
app.get('/api/entregas/busca', checkPermissao('REIMPRESSAO_TERMO'), entregaController.buscarLancamentos);
app.get('/api/entregas/ordem/:ordem', checkPermissao('REIMPRESSAO_TERMO'), entregaController.buscarPorOrdem);
app.put('/api/entregas/ordem/:ordem', checkPermissao('REIMPRESSAO_TERMO'), entregaController.editar);
app.post('/api/usuarios', checkPermissao('CAD_USUARIO'), usuarioController.cadastrar);
app.put('/api/usuarios/:usuario/senha', usuarioController.alterarSenha); // Senha pode ser alterada pelo próprio dono
app.post('/api/fiscais', checkPermissao('CAD_FISCAL'), fiscalController.cadastrar);
app.post('/api/inventario', checkPermissao('INVENTARIO'), inventarioController.ajustar);
app.post('/api/vales', checkPermissao('VALE_PALETE'), valePaleteController.gerarLote);
app.get('/api/acessos/usuarios', checkPermissao('PAINEL_ACESSOS'), acessosController.listarUsuariosParaSelect);
app.get('/api/acessos/:usuario', checkPermissao('PAINEL_ACESSOS'), acessosController.buscarAcessos);
app.post('/api/acessos/:usuario', checkPermissao('PAINEL_ACESSOS'), acessosController.salvarAcessos);
app.get('/api/acessos/cargos/lista', checkPermissao('PAINEL_ACESSOS'), acessosController.listarCargos);
app.get('/api/acessos/cargos/:cargo', checkPermissao('PAINEL_ACESSOS'), acessosController.buscarAcessosCargo);
app.post('/api/acessos/cargos/:cargo', checkPermissao('PAINEL_ACESSOS'), acessosController.salvarAcessosCargo);
app.post('/api/acessos/cargos', checkPermissao('PAINEL_ACESSOS'), acessosController.criarCargo);
app.get('/api/acessos/logs', checkPermissao('PAINEL_ACESSOS'), acessosController.listarLogsAcesso);
app.get('/api/configuracoes/precos', checkPermissao('ADMIN_ONLY'), configuracaoController.getPrecos);
app.post('/api/configuracoes/precos', checkPermissao('ADMIN_ONLY'), configuracaoController.salvarPrecos);
app.get('/api/relatorios/extrato', checkPermissao('RELATORIO'), relatorioController.getExtrato);
app.get('/api/relatorios/saldos-filiais', checkPermissao('RELATORIO'), relatorioController.getSaldosFiliais);
app.get('/api/relatorios/entregas-pendentes', checkPermissao('RELATORIO'), relatorioController.getEntregasPendentes);
app.get('/api/relatorios/saldos-industrias', checkPermissao('RELATORIO'), relatorioController.getSaldosIndustrias);
app.get('/api/notificacoes', notificacaoController.listar);
app.post('/api/notificacoes', (req, res, next) => { if(['ADMIN','ADMINISTRADOR','GERENCIA'].includes(req.user.cargo)) return next(); res.status(403).json({error: 'Acesso Negado.'}); }, notificacaoController.criar);
app.get('/api/notificacoes/nao-lidas', notificacaoController.checkNaoLidas);
app.post('/api/notificacoes/ler', notificacaoController.marcarLidas);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Servidor rodando na porta ${PORT} 🚀`));