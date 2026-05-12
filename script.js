/*************************************************
 * App.gs
 * Entrada principal do sistema
 * Foco: Zero cache, carregamento rápido e mobile PWA
 *************************************************/

var APP_TITLE_ = 'Controle de Paletes 2.0';
var APP_FAVICON_URL_ = 'https://cdn-icons-png.flaticon.com/128/7855/7855181.png';
var APP_INIT_CACHE_KEY_ = 'app_init_ready_v2';
var APP_INIT_CACHE_TTL_ = 300; // 5 min

function doGet(e) {
  ensureAppInitialized_();
  return renderIndex_();
}

function renderIndex_() {
  var template = HtmlService.createTemplateFromFile('index');
  
  // Envia um timestamp em tempo real para o frontend usar como bloqueador de cache implacável
  template.timestamp = new Date().getTime(); 

  return template
    .evaluate()
    .setTitle(APP_TITLE_)
    .setFaviconUrl(APP_FAVICON_URL_)
    // Injeção exclusiva via backend das ÚNICAS tags permitidas pelo GAS
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no')
    .addMetaTag('mobile-web-app-capable', 'yes')
    .addMetaTag('apple-mobile-web-app-capable', 'yes');
}


function include(filename) {
  try {
    return HtmlService.createHtmlOutputFromFile(filename).getContent();
  } catch (e) {
    console.error('Falha ao incluir arquivo: ' + filename, e);
    return '';
  }
}

function ensureAppInitialized_() {
  var cache = CacheService.getScriptCache();
  var ready = cache.get(APP_INIT_CACHE_KEY_);

  // Se já está inicializado, segue direto (alta velocidade)
  if (ready === '1') return;

  var lock = LockService.getScriptLock();
  
  try {
    // Aguarda no máximo 10s para não estourar o tempo limite de carregamento da página
    if (lock.tryLock(10000)) { 
      // Verifica novamente caso outro processo tenha inicializado enquanto aguardava
      ready = cache.get(APP_INIT_CACHE_KEY_);
      if (ready === '1') {
        lock.releaseLock();
        return;
      }
      
      // Chama a função global de estrutura (se existir)
      if (typeof inicializarSistema === 'function') {
        inicializarSistema();
      }
      
      cache.put(APP_INIT_CACHE_KEY_, '1', APP_INIT_CACHE_TTL_);
      lock.releaseLock();
    }
  } catch (e) {
    console.error("Erro na inicialização de segurança: " + e);
  }
}

/*************************************************
 * Auth.gs
 * Autenticação e gestão básica de usuários
 * Otimizada: Escrita atômica contra falhas de concorrência
 *************************************************/

var AUTH_CACHE_TTL = 60; // segundos

function getCargosPermitidos_() {
  return ['EXPEDICAO', 'RM', 'ESTOQUE', 'GERENCIA', 'ADMIN'];
}

function getAuthCache_() {
  return CacheService.getScriptCache();
}

function getUsuariosCacheKey_() {
  return 'auth_usuarios_v1';
}

function getTentativasCacheKey_(usuario) {
  return 'auth_tentativas_' + normalizarUsuarioPermissao_(usuario);
}

function limparCacheUsuarios_() {
  try {
    getAuthCache_().remove(getUsuariosCacheKey_());
  } catch (e) {}
}

/**
 * Lê usuários da planilha uma vez e reutiliza via cache
 */
function getDadosUsuarios_() {
  var cache = getAuthCache_();
  var key = getUsuariosCacheKey_();

  try {
    var cached = cache.get(key);
    if (cached) return JSON.parse(cached);
  } catch (e) {}

  var sh = getUsuariosSheet_();
  if (sh.getLastRow() < 2) return [];

  var dados = sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues();

  try {
    cache.put(key, JSON.stringify(dados), AUTH_CACHE_TTL);
  } catch (e) {}

  return dados;
}

/**
 * Monta índice em memória da execução atual (Busca em O(1))
 */
function getMapaUsuarios_() {
  var dados = getDadosUsuarios_();
  var mapa = {};

  for (var i = 0; i < dados.length; i++) {
    var usuario = normalizarUsuarioPermissao_(dados[i][0]);
    if (!usuario) continue;

    mapa[usuario] = {
      linhaPlanilha: i + 2,
      dados: dados[i]
    };
  }

  return mapa;
}

function encontrarLinhaUsuario_(usuario) {
  var usuarioBusca = normalizarUsuarioPermissao_(usuario);
  return usuarioBusca ? (getMapaUsuarios_()[usuarioBusca] || null) : null;
}

function validarCadastroUsuario_(usuario, senha, cargo) {
  // Chamadas para o Validacoes.gs
  if (typeof validarCampoObrigatorio_ === 'function') {
    validarCampoObrigatorio_(usuario, 'Usuário');
    validarCampoObrigatorio_(senha, 'Senha');
    validarCampoObrigatorio_(cargo, 'Cargo');
  }
  
  if (typeof validarSenhaMinima_ === 'function') {
    validarSenhaMinima_(senha, 4);
  }

  if (getCargosPermitidos_().indexOf(cargo) === -1) {
    throw new Error('Cargo inválido.');
  }
}

/**
 * Sincroniza permissões apenas a cada 2 minutos (salva muito processamento)
 */
function garantirPermissoesSincronizadas_() {
  var cache = getAuthCache_();
  var key = 'auth_permissoes_sync_v1';

  try {
    if (cache.get(key)) return;
  } catch (e) {}

  if (typeof sincronizarPermissoesUsuarios_ === 'function') {
    sincronizarPermissoesUsuarios_();
  }

  try {
    cache.put(key, '1', 120);
  } catch (e) {}
}

function loginUsuario(usuario, senha) {
  usuario = norm_(usuario);
  senha = norm_(senha);

  if (!usuario || !senha) throw new Error('Informe usuário e senha.');

  if (typeof inicializarSistema === 'function') inicializarSistema();
  garantirPermissoesSincronizadas_();

  var usuarioEncontrado = encontrarLinhaUsuario_(usuario);

  if (!usuarioEncontrado) {
    registrarTentativaLogin_(usuario, false);
    registrarBloqueioLogin_(usuario, 'Tentativa de login inválida');
    throw new Error('Usuário ou senha inválidos.');
  }

  var linha = usuarioEncontrado.dados;
  var usuarioLinha = norm_(linha[0]);
  var senhaLinha = norm_(linha[1]);
  var cargoLinha = upper_(linha[2]);
  var bloqueadoLinha = upper_(linha[3]);

  if (bloqueadoLinha === 'SIM') {
    registrarTentativaLogin_(usuarioLinha, false);
    registrarBloqueioLogin_(usuarioLinha, 'Usuário bloqueado');
    throw new Error('🚫 Usuário bloqueado. Procure um administrador.');
  }

  if (senhaLinha !== senha) {
    registrarTentativaLogin_(usuarioLinha, false);
    registrarBloqueioLogin_(usuarioLinha, 'Tentativa de login inválida');
    throw new Error('Usuário ou senha inválidos.');
  }

  registrarTentativaLogin_(usuarioLinha, true);

  return {
    usuario: usuarioLinha,
    cargo: cargoLinha,
    permissoes: typeof getPermissoesUsuario === 'function' ? getPermissoesUsuario(usuarioLinha) : []
  };
}

function registrarUsuario(usuario, senha, cargo) {
  usuario = norm_(usuario);
  senha = norm_(senha);
  cargo = upper_(cargo);

  if (typeof inicializarSistema === 'function') inicializarSistema();

  validarCadastroUsuario_(usuario, senha, cargo);

  if (encontrarLinhaUsuario_(usuario)) {
    throw new Error('Usuário já existe.');
  }

  var sh = getUsuariosSheet_();
  // Uso do appendRow: Previne race conditions se 2 admins cadastrarem usuários simultaneamente
  sh.appendRow([usuario, senha, cargo, 'NAO']);

  limparCacheUsuarios_();

  try {
    getAuthCache_().remove('auth_permissoes_sync_v1');
  } catch (e) {}

  if (typeof sincronizarPermissoesUsuarios_ === 'function') {
    sincronizarPermissoesUsuarios_();
  }

  return 'Usuário registrado com sucesso ✅';
}

function trocarSenhaUsuario(usuario, senhaAtual, novaSenha) {
  usuario = norm_(usuario);
  senhaAtual = norm_(senhaAtual);
  novaSenha = norm_(novaSenha);

  if (typeof validarCampoObrigatorio_ === 'function') {
    validarCampoObrigatorio_(usuario, 'Usuário');
    validarCampoObrigatorio_(senhaAtual, 'Senha atual');
    validarCampoObrigatorio_(novaSenha, 'Nova senha');
  }
  if (typeof validarSenhaMinima_ === 'function') validarSenhaMinima_(novaSenha, 4);

  var encontrado = encontrarLinhaUsuario_(usuario);
  if (!encontrado) throw new Error('Usuário não encontrado.');

  if (norm_(encontrado.dados[1]) !== senhaAtual) {
    throw new Error('Senha atual incorreta.');
  }

  var sh = getUsuariosSheet_();
  sh.getRange(encontrado.linhaPlanilha, 2).setValue(novaSenha);

  limparCacheUsuarios_();
  return 'Senha alterada com sucesso ✅';
}

function getUsuarioLogadoInfo(usuario) {
  usuario = norm_(usuario);
  if (!usuario) throw new Error('Usuário não informado.');

  if (typeof inicializarSistema === 'function') inicializarSistema();
  garantirPermissoesSincronizadas_();

  var encontrado = encontrarLinhaUsuario_(usuario);
  if (!encontrado) throw new Error('Usuário não encontrado.');

  return {
    usuario: norm_(encontrado.dados[0]),
    cargo: upper_(encontrado.dados[2]),
    permissoes: typeof getPermissoesUsuario === 'function' ? getPermissoesUsuario(encontrado.dados[0]) : []
  };
}

function desbloquearUsuario(usuario) {
  usuario = norm_(usuario);
  if (!usuario) throw new Error('Usuário não informado.');

  var encontrado = encontrarLinhaUsuario_(usuario);
  if (!encontrado) throw new Error('Usuário não encontrado.');

  var sh = getUsuariosSheet_();
  sh.getRange(encontrado.linhaPlanilha, 4).setValue('NAO');

  limparCacheUsuarios_();

  try {
    getAuthCache_().remove(getTentativasCacheKey_(usuario));
  } catch (e) {}

  return 'Usuário desbloqueado com sucesso ✅';
}

function bloquearUsuario_(usuario) {
  var encontrado = encontrarLinhaUsuario_(usuario);
  if (!encontrado) return false;

  var sh = getUsuariosSheet_();
  sh.getRange(encontrado.linhaPlanilha, 4).setValue('SIM');

  limparCacheUsuarios_();

  registrarBloqueioLogin_(
    norm_(encontrado.dados[0]),
    'Bloqueado automaticamente por excesso de tentativas inválidas'
  );

  return true;
}

function registrarTentativaLogin_(usuario, sucesso) {
  var sh = typeof getSheet_ === 'function' ? getSheet_('LOG_LOGIN', ['data_hora', 'usuario', 'email', 'tentativas', 'status']) : null;
  if (!sh) return;

  var agora = typeof nowBr_ === 'function' ? nowBr_() : new Date();
  var cache = getAuthCache_();
  var tentativaKey = getTentativasCacheKey_(usuario);

  var tentativas = 0;

  if (sucesso) {
    tentativas = 0;
  } else {
    try {
      tentativas = Number(cache.get(tentativaKey) || 0) + 1;
    } catch (e) {
      tentativas = 1;
    }
  }

  var emailUsuario = 'N/D';
  try { emailUsuario = Session.getActiveUser().getEmail() || 'N/D'; } catch (e) {}

  // appendRow atômico: evita perda de log se acessos simultâneos ocorrerem
  sh.appendRow([
    agora,
    usuario,
    emailUsuario,
    tentativas,
    sucesso ? 'SUCESSO' : 'FALHA'
  ]);

  try {
    if (sucesso) {
      cache.remove(tentativaKey);
    } else {
      cache.put(tentativaKey, String(tentativas), 21600); // 6 horas
    }
  } catch (e) {}

  if (!sucesso && tentativas >= 5) {
    bloquearUsuario_(usuario);
    throw new Error('🚫 Usuário bloqueado por excesso de tentativas inválidas.');
  }
}

function registrarBloqueioLogin_(usuario, motivo) {
  var sh = typeof getSheet_ === 'function' ? getSheet_('LOG_BLOQUEIOS', ['data_hora', 'usuario', 'tipo', 'referencia', 'detalhe_1', 'detalhe_2', 'motivo']) : null;
  if (!sh) return;

  var agora = typeof nowBr_ === 'function' ? nowBr_() : new Date();

  // appendRow atômico
  sh.appendRow([
    agora,
    usuario || '',
    'LOGIN',
    'LOGIN',
    '',
    '',
    motivo || ''
  ]);
}

/*************************************************
 * Lancamentos.gs
 * Movimentações de entrega, transferência e indústria
 * Otimizado: Gravação em Lote e Invalidação de Cache
 *************************************************/

var LANCAMENTO_CONFIG_ = {
  ENTREGA_SAIDA: { aba: 'ENTREGA_SAIDA', cabecalho: ['data_hora', 'motorista', 'ordem', 'pbr', 'chep', 'chapatex', 'observacao', 'usuario'], tipoHistorico: 'ENTREGA', movimentoHistorico: 'SAIDA' },
  ENTREGA_ENTRADA: { aba: 'ENTREGA_ENTRADA', cabecalho: ['data_hora', 'motorista', 'ordem', 'pbr', 'chep', 'chapatex', 'usuario'], tipoHistorico: 'ENTREGA', movimentoHistorico: 'ENTRADA' },
  TRANSFERENCIA_SAIDA: { aba: 'TRANSFERENCIA_SAIDA', cabecalho: ['data_hora', 'motorista', 'filial', 'nota', 'pbr', 'chep', 'chapatex', 'usuario'], tipoHistorico: 'TRANSFERENCIA', movimentoHistorico: 'SAIDA' },
  TRANSFERENCIA_ENTRADA: { aba: 'TRANSFERENCIA_ENTRADA', cabecalho: ['data_hora', 'motorista', 'filial', 'nota', 'pbr', 'chep', 'chapatex', 'usuario'], tipoHistorico: 'TRANSFERENCIA', movimentoHistorico: 'ENTRADA' },
  INDUSTRIA_SAIDA: { aba: 'INDUSTRIA_SAIDA', cabecalho: ['data_hora', 'industria', 'nota', 'pbr', 'chep', 'chapatex', 'usuario'], tipoHistorico: 'INDUSTRIA', movimentoHistorico: 'SAIDA' },
  INDUSTRIA_ENTRADA: { aba: 'INDUSTRIA_ENTRADA', cabecalho: ['data_hora', 'industria', 'nota', 'pbr', 'chep', 'chapatex', 'usuario'], tipoHistorico: 'INDUSTRIA', movimentoHistorico: 'ENTRADA' }
};

var CONTROLE_SYNC_CACHE_KEY_ = 'controle_sync_recent_ids_v3';
var CONTROLE_SYNC_CACHE_TTL_ = 600;
var CONTROLE_SYNC_CACHE_MAX_IDS_ = 500;

function garantirAbaComCabecalho_(nomeAba, cabecalho) {
  return getSheet_(nomeAba, cabecalho);
}

function garantirAbaHistorico_() {
  return garantirAbaComCabecalho_('HISTORICO', [
    'data_hora', 'tipo', 'movimento', 'referencia', 'responsavel', 'pbr', 'chep', 'chapatex', 'observacao'
  ]);
}

function garantirAbaControleSync_() {
  return garantirAbaComCabecalho_('CONTROLE_SYNC', ['tmp_id', 'tipo', 'data_hora']);
}

function getConfigLancamento_(tipoLancamento) {
  return LANCAMENTO_CONFIG_[upper_(tipoLancamento || '')] || null;
}

function normalizarTmpId_(tmpId) {
  return String(tmpId || '').trim();
}

function getRecentSyncIdsCache_() {
  try {
    var raw = CacheService.getScriptCache().get(CONTROLE_SYNC_CACHE_KEY_);
    var lista = raw ? JSON.parse(raw) : [];
    return Array.isArray(lista) ? lista : [];
  } catch (e) {
    return [];
  }
}

function putRecentSyncIdsCache_(ids) {
  try {
    var atuais = getRecentSyncIdsCache_();
    var mapa = {};
    var combinados = [];

    atuais.concat(ids || []).forEach(function(id) {
      id = normalizarTmpId_(id);
      if (!id || mapa[id]) return;
      mapa[id] = true;
      combinados.push(id);
    });

    if (combinados.length > CONTROLE_SYNC_CACHE_MAX_IDS_) {
      combinados = combinados.slice(combinados.length - CONTROLE_SYNC_CACHE_MAX_IDS_);
    }

    CacheService.getScriptCache().put(CONTROLE_SYNC_CACHE_KEY_, JSON.stringify(combinados), CONTROLE_SYNC_CACHE_TTL_);
  } catch (e) {}
}

function validarPayloadLancamento_(tipoLancamento, payload) {
  payload = payload || {};
  var pbr = toNumber_(payload.pbr);
  var chep = toNumber_(payload.chep);
  var chapatex = toNumber_(payload.chapatex);

  validarQuantidadesLancamento_(pbr, chep, chapatex);
  validarCampoObrigatorio_(payload.lancado_por, 'Usuário responsável');

  if (tipoLancamento === 'ENTREGA_SAIDA' || tipoLancamento === 'ENTREGA_ENTRADA') {
    validarCampoObrigatorio_(payload.motorista, 'Motorista');
    validarCampoObrigatorio_(payload.ordem, 'Ordem');
  } else if (tipoLancamento === 'TRANSFERENCIA_SAIDA' || tipoLancamento === 'TRANSFERENCIA_ENTRADA') {
    validarCampoObrigatorio_(payload.motorista, 'Motorista');
    validarCampoObrigatorio_(payload.filial, 'Filial');
    validarCampoObrigatorio_(payload.nota, 'Nota');
  } else if (tipoLancamento === 'INDUSTRIA_SAIDA' || tipoLancamento === 'INDUSTRIA_ENTRADA') {
    validarCampoObrigatorio_(payload.industria, 'Indústria');
    validarCampoObrigatorio_(payload.nota, 'Nota');
  }

  return { pbr: pbr, chep: chep, chapatex: chapatex };
}

function montarLinhaLancamento_(tipoLancamento, agora, payload, quantidades) {
  var pbr = quantidades.pbr, chep = quantidades.chep, chapatex = quantidades.chapatex;

  if (tipoLancamento === 'ENTREGA_SAIDA') return [agora, norm_(payload.motorista), norm_(payload.ordem), pbr, chep, chapatex, norm_(payload.observacao), norm_(payload.lancado_por)];
  if (tipoLancamento === 'ENTREGA_ENTRADA') return [agora, norm_(payload.motorista), norm_(payload.ordem), pbr, chep, chapatex, norm_(payload.lancado_por)];
  if (tipoLancamento === 'TRANSFERENCIA_SAIDA' || tipoLancamento === 'TRANSFERENCIA_ENTRADA') return [agora, norm_(payload.motorista), norm_(payload.filial), norm_(payload.nota), pbr, chep, chapatex, norm_(payload.lancado_por)];
  if (tipoLancamento === 'INDUSTRIA_SAIDA' || tipoLancamento === 'INDUSTRIA_ENTRADA') return [agora, norm_(payload.industria), norm_(payload.nota), pbr, chep, chapatex, norm_(payload.lancado_por)];

  throw new Error('Tipo de lançamento inválido.');
}

function montarReferenciaHistorico_(tipoLancamento, payload) {
  if (tipoLancamento === 'ENTREGA_SAIDA' || tipoLancamento === 'ENTREGA_ENTRADA') return norm_(payload.ordem);
  if (tipoLancamento === 'TRANSFERENCIA_SAIDA' || tipoLancamento === 'TRANSFERENCIA_ENTRADA') return 'NF ' + norm_(payload.nota) + ' / Filial ' + norm_(payload.filial);
  if (tipoLancamento === 'INDUSTRIA_SAIDA' || tipoLancamento === 'INDUSTRIA_ENTRADA') return norm_(payload.nota);
  return '';
}

function montarResponsavelHistorico_(tipoLancamento, payload) {
  if (tipoLancamento === 'ENTREGA_SAIDA' || tipoLancamento === 'ENTREGA_ENTRADA' || tipoLancamento === 'TRANSFERENCIA_SAIDA' || tipoLancamento === 'TRANSFERENCIA_ENTRADA') {
    return norm_(payload.motorista);
  }
  if (tipoLancamento === 'INDUSTRIA_SAIDA' || tipoLancamento === 'INDUSTRIA_ENTRADA') return norm_(payload.industria);
  return '';
}

function montarLinhaHistoricoLancamento_(tipoLancamento, config, agora, payload, quantidades) {
  return [
    agora, config.tipoHistorico, config.movimentoHistorico,
    montarReferenciaHistorico_(tipoLancamento, payload),
    montarResponsavelHistorico_(tipoLancamento, payload),
    quantidades.pbr, quantidades.chep, quantidades.chapatex,
    tipoLancamento === 'ENTREGA_SAIDA' ? norm_(payload.observacao) : ''
  ];
}

function appendLinhasEmLote_(sh, linhas) {
  if (!linhas || !linhas.length) return;
  var startRow = sh.getLastRow() + 1;
  sh.getRange(startRow, 1, linhas.length, linhas[0].length).setValues(linhas);
}

function gerarTermoSeNecessarioSafe_(tipoLancamento, agora, payload, quantidades) {
  if (tipoLancamento !== 'ENTREGA_SAIDA') return { pdfBase64: null, erro: null };
  if (typeof gerarTermoEntregaSaida_ !== 'function') return { pdfBase64: null, erro: 'Função de geração de termo não disponível.' };

  try {
    return {
      pdfBase64: gerarTermoEntregaSaida_({
        dataHora: agora, motorista: norm_(payload.motorista), ordem: norm_(payload.ordem),
        pbr: quantidades.pbr, chep: quantidades.chep, chapatex: quantidades.chapatex,
        observacao: norm_(payload.observacao), lancado_por: norm_(payload.lancado_por)
      }),
      erro: null
    };
  } catch (e) {
    return { pdfBase64: null, erro: e && e.message ? e.message : 'Falha ao gerar termo.' };
  }
}

function prepararLancamento_(tipoLancamento, payload, agora) {
  var dataHora = agora || nowBr_();
  var tipoNormalizado = upper_(tipoLancamento);
  var config = getConfigLancamento_(tipoNormalizado);

  if (!config) throw new Error('Tipo de lançamento inválido.');

  var quantidades = validarPayloadLancamento_(tipoNormalizado, payload);

  return {
    tipoLancamento: tipoNormalizado,
    config: config,
    payload: payload || {},
    agora: dataHora,
    quantidades: quantidades,
    linhaLancamento: montarLinhaLancamento_(tipoNormalizado, dataHora, payload, quantidades),
    linhaHistorico: montarLinhaHistoricoLancamento_(tipoNormalizado, config, dataHora, payload, quantidades)
  };
}

function getTmpIdsJaProcessados_(ids) {
  ids = (ids || []).map(normalizarTmpId_).filter(Boolean);
  if (!ids.length) return {};

  var mapa = {};
  var cacheRecentes = getRecentSyncIdsCache_();
  var cacheSet = {};

  cacheRecentes.forEach(function(id) { cacheSet[id] = true; });

  var faltantes = [];
  ids.forEach(function(id) {
    if (cacheSet[id]) mapa[id] = true;
    else faltantes.push(id);
  });

  if (!faltantes.length) return mapa;

  var sh = garantirAbaControleSync_();
  if (sh.getLastRow() < 2) return mapa;

  var dados = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  var alvo = {};
  faltantes.forEach(function(id) { alvo[id] = true; });

  for (var i = 0; i < dados.length; i++) {
    var id = normalizarTmpId_(dados[i][0]);
    if (id && alvo[id]) mapa[id] = true;
  }

  return mapa;
}

function registrarTmpIdsProcessados_(itens, agora) {
  var validos = (itens || []).filter(function(item) { return item && normalizarTmpId_(item._tmpId); });
  if (!validos.length) return;

  var dataHora = agora || nowBr_();
  var sh = garantirAbaControleSync_();
  var linhas = validos.map(function(item) {
    return [normalizarTmpId_(item._tmpId), upper_(item.tipo || ''), dataHora];
  });

  appendLinhasEmLote_(sh, linhas);
  putRecentSyncIdsCache_(linhas.map(function(l) { return l[0]; }));
}

function agruparLancamentosPorAba_(preparados) {
  var grupos = {};
  preparados.forEach(function(preparado) {
    var nomeAba = preparado.config.aba;
    if (!grupos[nomeAba]) grupos[nomeAba] = { cabecalho: preparado.config.cabecalho, linhas: [] };
    grupos[nomeAba].linhas.push(preparado.linhaLancamento);
  });
  return grupos;
}

function calcularEstoqueFinalSimulado_(preparados) {
  var estoqueAtual = typeof getEstoqueAtual_ === 'function' ? getEstoqueAtual_({ usarCache: true }) : {pbr: 0, chep: 0, chapatex: 0};

  preparados.forEach(function(item) {
    if (typeof calcularNovoEstoquePorMovimento_ === 'function') {
      estoqueAtual = calcularNovoEstoquePorMovimento_(estoqueAtual, item.tipoLancamento, item.quantidades.pbr, item.quantidades.chep, item.quantidades.chapatex);
    }
  });

  return estoqueAtual;
}

function persistirLancamentosPreparados_(preparados, registrarControleSync, agoraControleSync) {
  if (!preparados || !preparados.length) return { estoque: typeof getEstoqueAtual === 'function' ? getEstoqueAtual() : [] };

  var grupos = agruparLancamentosPorAba_(preparados);
  var linhasHistorico = preparados.map(function(item) { return item.linhaHistorico; });
  var estoqueFinal = calcularEstoqueFinalSimulado_(preparados);

  var abas = Object.keys(grupos);
  for (var i = 0; i < abas.length; i++) {
    var grupo = grupos[abas[i]];
    var sh = garantirAbaComCabecalho_(abas[i], grupo.cabecalho);
    appendLinhasEmLote_(sh, grupo.linhas);
  }

  if (linhasHistorico.length) {
    appendLinhasEmLote_(garantirAbaHistorico_(), linhasHistorico);
  }

  if (typeof salvarEstoqueAtual_ === 'function') {
    salvarEstoqueAtual_(estoqueFinal.pbr, estoqueFinal.chep, estoqueFinal.chapatex);
  }

  if (registrarControleSync) {
    registrarTmpIdsProcessados_(preparados.map(function(item) { return item.payload; }), agoraControleSync);
  }

 // INVALIDE O CACHE DA API PARA GARANTIR TEMPO REAL NO FRONTEND!
  if (typeof limparCacheApi_ === 'function') limparCacheApi_(['bootstrapInicial']);
  
  // INVALIDE O CACHE DO HISTÓRICO PARA A HOME ATUALIZAR NA HORA!
  if (typeof invalidarCacheHistoricoHome_ === 'function') invalidarCacheHistoricoHome_();

  return { estoque: estoqueFinal };
}

function gerarTermosLote_(preparados) {
  var termosGerados = [], falhas = [];
  (preparados || []).forEach(function(preparado) {
    if (preparado.tipoLancamento !== 'ENTREGA_SAIDA') return;
    var termo = gerarTermoSeNecessarioSafe_(preparado.tipoLancamento, preparado.agora, preparado.payload, preparado.quantidades);
    
    if (termo.pdfBase64) termosGerados.push({ _tmpId: normalizarTmpId_(preparado.payload._tmpId), pdfBase64: termo.pdfBase64 });
    else if (termo.erro) falhas.push({ _tmpId: normalizarTmpId_(preparado.payload._tmpId), erro: termo.erro });
  });
  return { termos: termosGerados, falhas: falhas };
}

function executarComLockLancamentos_(callback) {
  var lock = LockService.getScriptLock();
  
  // Tenta pegar o lock por até 15 segundos. Se não conseguir, falha rápido em vez de travar o navegador.
  if (!lock.tryLock(15000)) {
    throw new Error('O sistema está ocupado processando outra requisição. Tente novamente em alguns segundos.');
  }

  try {
    // Pré-aquece a RAM com todas as abas para acelerar as inserções
    if (typeof preloadSheetsCache_ === 'function') preloadSheetsCache_();
    return callback();
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

function enviarDados(tipoLancamento, payload, opcoes) {
  if (typeof inicializarSistema === 'function') inicializarSistema();

  tipoLancamento = upper_(tipoLancamento);
  payload = payload || {};
  opcoes = opcoes || {};

  if (!tipoLancamento) throw new Error('Tipo de lançamento inválido.');

  return executarComLockLancamentos_(function() {
    var agora = nowBr_();
    var preparado = prepararLancamento_(tipoLancamento, payload, agora);
    var persistencia = persistirLancamentosPreparados_([preparado], false, agora);
    var termoInfo = opcoes.gerarTermo === false ? { pdfBase64: null, erro: null } : gerarTermoSeNecessarioSafe_(tipoLancamento, preparado.agora, payload, preparado.quantidades);

    var retorno = {
      message: termoInfo.pdfBase64 ? 'Registro salvo com sucesso. Termo gerado.' : (termoInfo.erro ? 'Registro salvo com sucesso. Termo não pôde ser gerado.' : 'Registro salvo com sucesso.'),
      pdfBase64: termoInfo.pdfBase64 || null
    };

    if (termoInfo.erro) retorno.avisoTermo = termoInfo.erro;
    if (opcoes.retornarEstoque !== false) retorno.estoque = persistencia.estoque;

    return retorno;
  });
}

function salvarLancamento(payload) {
  payload = payload || {};
  var tipo = upper_(payload.tipo);
  if (!tipo) throw new Error('Tipo de lançamento inválido.');
  return enviarDados(tipo, payload, { retornarEstoque: true, gerarTermo: true });
}

function sincronizarLancamentos(lancamentos) {
  if (typeof inicializarSistema === 'function') inicializarSistema();

  if (!lancamentos || !lancamentos.length) {
    return { ok: true, ids: [], termos: [], message: 'Nenhum lançamento pendente para sincronizar.' };
  }

  return executarComLockLancamentos_(function() {
    var idsRecebidos = lancamentos.map(function(item) { return item && item._tmpId ? normalizarTmpId_(item._tmpId) : ''; }).filter(Boolean);
    var idsJaProcessados = getTmpIdsJaProcessados_(idsRecebidos);
    var lancamentosNovos = lancamentos.filter(function(item) {
      var id = item && item._tmpId ? normalizarTmpId_(item._tmpId) : '';
      return !id || !idsJaProcessados[id];
    });

    if (!lancamentosNovos.length) {
      return { ok: true, ids: idsRecebidos, termos: [], estoque: typeof getEstoqueAtual === 'function' ? getEstoqueAtual() : [], message: 'Todos os lançamentos já haviam sido sincronizados.' };
    }

    var agoraLote = nowBr_();
    var preparados = lancamentosNovos.map(function(item) {
      var tipoLancamento = upper_(item.tipo);
      if (!tipoLancamento) throw new Error('Tipo de lançamento inválido.');
      return prepararLancamento_(tipoLancamento, item, agoraLote);
    });

    var persistencia = persistirLancamentosPreparados_(preparados, true, agoraLote);
    var termosInfo = gerarTermosLote_(preparados);
    var idsSincronizados = preparados.map(function(item) { return normalizarTmpId_(item.payload._tmpId); }).filter(Boolean);

    var message = idsSincronizados.length ? idsSincronizados.length + ' lançamento(s) sincronizado(s) com sucesso.' : 'Lançamentos sincronizados com sucesso.';
    if (termosInfo.falhas.length) message += ' Alguns termos não puderam ser gerados.';

    return { ok: true, ids: idsSincronizados, termos: termosInfo.termos, falhasTermos: termosInfo.falhas, estoque: persistencia.estoque, message: message };
  });
}

function salvarLancamentosEmLote(lancamentos) {
  return sincronizarLancamentos(lancamentos);
}

/*************************************************
 * Validacoes.gs
 * Regras de validação centralizadas do sistema
 * Otimizado: Fast-fail e Regex de alta performance
 *************************************************/

function validarCampoObrigatorio_(valor, nomeCampo) {
  if (typeof isEmpty_ === 'function' ? isEmpty_(valor) : !String(valor).trim()) {
    throw new Error('Campo obrigatório: ' + nomeCampo + '.');
  }
}

function validarNaoNegativo_(valor, nomeCampo) {
  var numero = typeof toNumber_ === 'function' ? toNumber_(valor) : Number(valor);
  if (numero < 0) {
    throw new Error('O campo "' + nomeCampo + '" não pode ser negativo.');
  }
}

function validarQuantidadeMaiorQueZero_(valor, nomeCampo) {
  var numero = typeof toNumber_ === 'function' ? toNumber_(valor) : Number(valor);
  if (numero <= 0) {
    throw new Error('O campo "' + nomeCampo + '" deve ser maior que zero.');
  }
}

function validarQuantidadesLancamento_(pbr, chep, chapatex) {
  var numPbr = typeof toNumber_ === 'function' ? toNumber_(pbr) : Number(pbr);
  var numChep = typeof toNumber_ === 'function' ? toNumber_(chep) : Number(chep);
  var numChapatex = typeof toNumber_ === 'function' ? toNumber_(chapatex) : Number(chapatex);

  validarNaoNegativo_(numPbr, 'PBR');
  validarNaoNegativo_(numChep, 'CHEP');
  validarNaoNegativo_(numChapatex, 'CHAPATEX');

  if ((numPbr + numChep + numChapatex) <= 0) {
    throw new Error('Informe ao menos uma quantidade maior que zero.');
  }
}

function validarQuantidadesEstoque_(pbr, chep, chapatex) {
  validarNaoNegativo_(pbr, 'PBR');
  validarNaoNegativo_(chep, 'CHEP');
  validarNaoNegativo_(chapatex, 'CHAPATEX');
}

function validarCPFSimples_(cpf) {
  var strCpf = typeof onlyDigits_ === 'function' ? onlyDigits_(cpf) : String(cpf || '').replace(/\D/g, '');

  if (strCpf.length !== 11 || /^(\d)\1+$/.test(strCpf)) {
    throw new Error('CPF inválido.');
  }

  var soma = 0;
  for (var i = 0; i < 9; i++) {
    soma += Number(strCpf[i]) * (10 - i);
  }

  var dig1 = (soma * 10) % 11;
  if (dig1 === 10) dig1 = 0;

  if (dig1 !== Number(strCpf[9])) {
    throw new Error('CPF inválido.');
  }

  soma = 0;
  for (var j = 0; j < 10; j++) {
    soma += Number(strCpf[j]) * (11 - j);
  }

  var dig2 = (soma * 10) % 11;
  if (dig2 === 10) dig2 = 0;

  if (dig2 !== Number(strCpf[10])) {
    throw new Error('CPF inválido.');
  }

  return true;
}

/**
 * Normaliza CNPJ.
 * - remove máscara
 * - se vier com 13 dígitos (caso comum de zero à esquerda perdido), completa com zero
 */
function normalizarCNPJ_(valor) {
  var cnpj = typeof onlyDigits_ === 'function' ? onlyDigits_(valor) : String(valor || '').replace(/\D/g, '');
  if (!cnpj) return '';
  if (cnpj.length === 13) cnpj = '0' + cnpj;
  return cnpj;
}

function validarCNPJSimples_(cnpj) {
  var strCnpj = normalizarCNPJ_(cnpj);

  if (!strCnpj) return true; // Campo não obrigatório (validarCampoObrigatorio faz esse papel se precisar)

  if (strCnpj.length !== 14 || /^(\d)\1+$/.test(strCnpj)) {
    throw new Error('CNPJ inválido.');
  }

  var pesos1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  var pesos2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

  var soma = 0;
  for (var i = 0; i < 12; i++) {
    soma += Number(strCnpj[i]) * pesos1[i];
  }

  var dig1 = soma % 11;
  dig1 = dig1 < 2 ? 0 : 11 - dig1;

  if (dig1 !== Number(strCnpj[12])) {
    throw new Error('CNPJ inválido.');
  }

  soma = 0;
  for (var j = 0; j < 13; j++) {
    soma += Number(strCnpj[j]) * pesos2[j];
  }

  var dig2 = soma % 11;
  dig2 = dig2 < 2 ? 0 : 11 - dig2;

  if (dig2 !== Number(strCnpj[13])) {
    throw new Error('CNPJ inválido.');
  }

  return true;
}

function validarUF_(uf) {
  var strUf = typeof upper_ === 'function' ? upper_(uf) : String(uf || '').trim().toUpperCase();
  if (!strUf) return true;

  if (!/^[A-Z]{2}$/.test(strUf)) {
    throw new Error('UF inválida. Informe 2 letras.');
  }
  return true;
}

function validarSenhaMinima_(senha, tamanhoMinimo) {
  var strSenha = typeof norm_ === 'function' ? norm_(senha) : String(senha || '').trim();
  var min = typeof toInt_ === 'function' ? toInt_(tamanhoMinimo || 4) : Math.trunc(Number(tamanhoMinimo || 4));

  if (strSenha.length < min) {
    throw new Error('A senha deve ter pelo menos ' + min + ' caracteres.');
  }
  return true;
}

/**
 * Valida placa no padrão Brasil antigo (ABC1234) ou Mercosul (ABC1D23)
 */
function validarPlacaSimples_(placa, nomeCampo) {
  var strPlaca = typeof upper_ === 'function' ? upper_(placa) : String(placa || '').toUpperCase();
  strPlaca = strPlaca.replace(/[^A-Z0-9]/g, '');

  if (!strPlaca) {
    throw new Error('Campo obrigatório: ' + (nomeCampo || 'Placa') + '.');
  }

  // Verifica exatamente 7 caracteres no formato placa padrão BR ou Mercosul
  var regexPlaca = /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/;
  
  if (strPlaca.length !== 7 || !regexPlaca.test(strPlaca)) {
    throw new Error((nomeCampo || 'Placa') + ' inválida (Padrões: ABC-1234 ou ABC1D23).');
  }

  return true;
}

/*************************************************
 * Motoristas.gs
 * Cadastro, edição e utilitários de motoristas
 * Otimizado: Locks atômicos, invalidação seletiva e redução de stack
 *************************************************/

function garantirAbaMotoristas_() {
  var sh = typeof getSheet_ === 'function' ? getSheet_('dados', ['nome', 'cpf', 'placa', 'placa_reboque', 'tipo_veiculo', 'transportador']) : null;
  if (sh && sh.getFrozenRows() !== 1) sh.setFrozenRows(1);
  return sh;
}

function getDadosMotoristas_(sh) {
  sh = sh || garantirAbaMotoristas_();
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues();
}

function validarPayloadMotorista_(payload, exigirCpfOriginal) {
  payload = payload || {};

  // Normalização direta economizando processamento de stack
  var nome = typeof norm_ === 'function' ? norm_(payload.nome) : String(payload.nome || '').trim();
  var cpf = typeof onlyDigits_ === 'function' ? onlyDigits_(payload.cpf) : String(payload.cpf || '').replace(/\D/g, '');
  var placa = typeof upper_ === 'function' ? upper_(payload.placa) : String(payload.placa || '').trim().toUpperCase();
  var placaReboque = typeof upper_ === 'function' ? upper_(payload.placaReboque) : String(payload.placaReboque || '').trim().toUpperCase();
  var tipoVeiculo = typeof norm_ === 'function' ? norm_(payload.tipoVeiculo) : String(payload.tipoVeiculo || '').trim();
  var transportador = typeof norm_ === 'function' ? norm_(payload.transportador) : String(payload.transportador || '').trim();
  var cpfOriginal = typeof onlyDigits_ === 'function' ? onlyDigits_(payload.cpfOriginal) : String(payload.cpfOriginal || '').replace(/\D/g, '');

  if (typeof validarCampoObrigatorio_ === 'function') {
    validarCampoObrigatorio_(nome, 'Nome');
    validarCampoObrigatorio_(cpf, 'CPF');
    validarCampoObrigatorio_(placa, 'Placa');
    validarCampoObrigatorio_(tipoVeiculo, 'Tipo de veículo');
    validarCampoObrigatorio_(transportador, 'Transportador');
  }

  if (typeof validarCPFSimples_ === 'function') validarCPFSimples_(cpf);
  if (typeof validarPlacaSimples_ === 'function') validarPlacaSimples_(placa, 'Placa do veículo');

  if (tipoVeiculo.toUpperCase() === 'CARRETA' && !placaReboque) {
    throw new Error('Informe a placa do reboque para carreta.');
  }

  if (placaReboque && typeof validarPlacaSimples_ === 'function') {
    validarPlacaSimples_(placaReboque, 'Placa do reboque');
  }

  if (exigirCpfOriginal && typeof validarCampoObrigatorio_ === 'function') {
    validarCampoObrigatorio_(cpfOriginal, 'CPF original do motorista');
  }

  return {
    nome: nome,
    cpf: cpf,
    placa: placa,
    placaReboque: placaReboque,
    tipoVeiculo: tipoVeiculo,
    transportador: transportador,
    cpfOriginal: cpfOriginal
  };
}

function encontrarLinhaMotoristaPorCpf_(dados, cpf) {
  cpf = typeof onlyDigits_ === 'function' ? onlyDigits_(cpf) : String(cpf || '').replace(/\D/g, '');
  if (!cpf) return -1;

  for (var i = 0; i < dados.length; i++) {
    var cpfLinha = typeof onlyDigits_ === 'function' ? onlyDigits_(dados[i][1]) : String(dados[i][1] || '').replace(/\D/g, '');
    if (cpfLinha === cpf) return i + 2;
  }
  return -1;
}

function existeOutroMotoristaComCpf_(dados, cpf, linhaIgnorar) {
  cpf = typeof onlyDigits_ === 'function' ? onlyDigits_(cpf) : String(cpf || '').replace(/\D/g, '');
  if (!cpf) return false;

  for (var i = 0; i < dados.length; i++) {
    var linhaAtual = i + 2;
    if (linhaAtual === linhaIgnorar) continue;

    var cpfLinha = typeof onlyDigits_ === 'function' ? onlyDigits_(dados[i][1]) : String(dados[i][1] || '').replace(/\D/g, '');
    if (cpfLinha === cpf) return true;
  }
  return false;
}

function invalidarCacheMotoristas_() {
  // Invalida APENAS os caches de motorista e o bootstrap, poupando as indústrias e fiscais
  if (typeof limparCacheApi_ === 'function') {
    limparCacheApi_(['dropdownMotoristas', 'motoristasCompletos', 'bootstrapInicial']);
  }
}

function cadastrarMotoristaCompleto(payload) {
  if (typeof inicializarSistema === 'function') inicializarSistema();

  var dadosValidados = validarPayloadMotorista_(payload, false);
  
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Sistema ocupado. Tente novamente em instantes.');
  }

  try {
    var sh = garantirAbaMotoristas_();
    var dados = getDadosMotoristas_(sh);

    if (encontrarLinhaMotoristaPorCpf_(dados, dadosValidados.cpf) !== -1) {
      throw new Error('Já existe motorista cadastrado com este CPF.');
    }

    // appendRow atômico é mais seguro e mais rápido para novas inserções
    sh.appendRow([
      dadosValidados.nome,
      dadosValidados.cpf,
      dadosValidados.placa,
      dadosValidados.placaReboque,
      dadosValidados.tipoVeiculo,
      dadosValidados.transportador
    ]);

    invalidarCacheMotoristas_();
    return 'Motorista cadastrado com sucesso.';
  } finally {
    try { lock.releaseLock(); } catch(e){}
  }
}

function editarMotoristaCompleto(payload) {
  if (typeof inicializarSistema === 'function') inicializarSistema();

  var dadosValidados = validarPayloadMotorista_(payload, true);
  
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Sistema ocupado. Tente novamente em instantes.');
  }

  try {
    var sh = garantirAbaMotoristas_();
    var dados = getDadosMotoristas_(sh);

    if (!dados.length) {
      throw new Error('Nenhum motorista cadastrado.');
    }

    var linhaEdicao = encontrarLinhaMotoristaPorCpf_(dados, dadosValidados.cpfOriginal);

    if (linhaEdicao === -1) {
      throw new Error('Motorista não encontrado para edição.');
    }

    if (existeOutroMotoristaComCpf_(dados, dadosValidados.cpf, linhaEdicao)) {
      throw new Error('Já existe outro motorista com este CPF.');
    }

    // Usa a atualização turbo em linha específica do utils.gs se disponível
    if (typeof updateRowAt_ === 'function') {
       updateRowAt_(sh, linhaEdicao, [
          dadosValidados.nome,
          dadosValidados.cpf,
          dadosValidados.placa,
          dadosValidados.placaReboque,
          dadosValidados.tipoVeiculo,
          dadosValidados.transportador
       ]);
    } else {
       sh.getRange(linhaEdicao, 1, 1, 6).setValues([[
          dadosValidados.nome,
          dadosValidados.cpf,
          dadosValidados.placa,
          dadosValidados.placaReboque,
          dadosValidados.tipoVeiculo,
          dadosValidados.transportador
       ]]);
    }

    invalidarCacheMotoristas_();
    return 'Motorista atualizado com sucesso.';
  } finally {
    try { lock.releaseLock(); } catch(e){}
  }
}

/*************************************************
 * Industrias.gs
 * Cadastro, edição e utilitários de indústrias
 * Otimizado: Locks atômicos, invalidação seletiva e redução de stack
 *************************************************/

function getAbaIndustrias_() {
  var sh = typeof getSheet_ === 'function' ? getSheet_('CADASTRO_INDUSTRIAS', ['nome', 'cidade', 'estado', 'cnpj']) : null;
  if (sh && sh.getFrozenRows() !== 1) sh.setFrozenRows(1);
  return sh;
}

function getDadosIndustrias_(sh) {
  sh = sh || getAbaIndustrias_();
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues();
}

function validarPayloadIndustria_(payload, exigirOriginal) {
  payload = payload || {};

  var nomeOriginal = typeof norm_ === 'function' ? norm_(payload.nomeOriginal) : String(payload.nomeOriginal || '').trim();
  var nome = typeof norm_ === 'function' ? norm_(payload.nome) : String(payload.nome || '').trim();
  var cidade = typeof norm_ === 'function' ? norm_(payload.cidade) : String(payload.cidade || '').trim();
  var estado = typeof upper_ === 'function' ? upper_(payload.estado) : String(payload.estado || '').trim().toUpperCase();
  var cnpj = typeof onlyDigits_ === 'function' ? onlyDigits_(payload.cnpj) : String(payload.cnpj || '').replace(/\D/g, '');

  if (typeof validarCampoObrigatorio_ === 'function') {
    validarCampoObrigatorio_(nome, 'Nome da indústria');
    if (exigirOriginal) validarCampoObrigatorio_(nomeOriginal, 'Nome original da indústria');
  }

  if (cnpj && typeof validarCNPJSimples_ === 'function') validarCNPJSimples_(cnpj);
  if (estado && typeof validarUF_ === 'function') validarUF_(estado);

  return {
    nomeOriginal: nomeOriginal,
    nome: nome,
    cidade: cidade,
    estado: estado,
    cnpj: cnpj
  };
}

function encontrarLinhaIndustriaPorNome_(dados, nome) {
  var nomeRef = typeof upper_ === 'function' ? upper_(nome) : String(nome || '').trim().toUpperCase();
  if (!nomeRef) return -1;

  for (var i = 0; i < dados.length; i++) {
    var nomeLinha = typeof upper_ === 'function' ? upper_(dados[i][0]) : String(dados[i][0] || '').trim().toUpperCase();
    if (nomeLinha === nomeRef) return i + 2;
  }
  return -1;
}

function existeOutraIndustriaComNome_(dados, nome, linhaIgnorar) {
  var nomeRef = typeof upper_ === 'function' ? upper_(nome) : String(nome || '').trim().toUpperCase();
  if (!nomeRef) return false;

  for (var i = 0; i < dados.length; i++) {
    var linhaAtual = i + 2;
    if (linhaAtual === linhaIgnorar) continue;

    var nomeLinha = typeof upper_ === 'function' ? upper_(dados[i][0]) : String(dados[i][0] || '').trim().toUpperCase();
    if (nomeLinha === nomeRef) return true;
  }
  return false;
}

function existeOutraIndustriaComCnpj_(dados, cnpj, linhaIgnorar) {
  if (!cnpj) return false;
  var cnpjRef = typeof onlyDigits_ === 'function' ? onlyDigits_(cnpj) : String(cnpj || '').replace(/\D/g, '');
  if (!cnpjRef) return false;

  for (var i = 0; i < dados.length; i++) {
    var linhaAtual = i + 2;
    if (linhaAtual === linhaIgnorar) continue;

    var cnpjLinha = typeof onlyDigits_ === 'function' ? onlyDigits_(dados[i][3]) : String(dados[i][3] || '').replace(/\D/g, '');
    if (cnpjLinha === cnpjRef) return true;
  }
  return false;
}

function invalidarCacheIndustrias_() {
  // Invalida APENAS os caches de indústrias e o bootstrap
  if (typeof limparCacheApi_ === 'function') {
    limparCacheApi_(['dropdownIndustrias', 'industriasCompletas', 'bootstrapInicial']);
  }
}

function cadastrarIndustria(payloadOuNome, cnpj, cidade, estado) {
  if (typeof inicializarSistema === 'function') inicializarSistema();

  var payload = (typeof payloadOuNome === 'object' && payloadOuNome !== null)
    ? payloadOuNome
    : { nome: payloadOuNome, cnpj: cnpj, cidade: cidade, estado: estado };

  var dadosValidados = validarPayloadIndustria_(payload, false);
  
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Sistema ocupado. Tente novamente em instantes.');
  }

  try {
    var sh = getAbaIndustrias_();
    var dados = getDadosIndustrias_(sh);

    if (existeOutraIndustriaComNome_(dados, dadosValidados.nome, -1)) {
      throw new Error('Já existe indústria cadastrada com este nome.');
    }

    if (existeOutraIndustriaComCnpj_(dados, dadosValidados.cnpj, -1)) {
      throw new Error('Já existe indústria cadastrada com este CNPJ.');
    }

    // appendRow é atômico e previne erros de concorrência
    sh.appendRow([
      dadosValidados.nome,
      dadosValidados.cidade,
      dadosValidados.estado,
      dadosValidados.cnpj
    ]);

    invalidarCacheIndustrias_();
    return 'Indústria cadastrada com sucesso.';
  } finally {
    try { lock.releaseLock(); } catch(e){}
  }
}

function editarIndustria(payloadOuNomeOriginal, nomeNovo, cnpjNovo, cidadeNova, estadoNovo) {
  if (typeof inicializarSistema === 'function') inicializarSistema();

  var payload = (typeof payloadOuNomeOriginal === 'object' && payloadOuNomeOriginal !== null)
    ? payloadOuNomeOriginal
    : { nomeOriginal: payloadOuNomeOriginal, nome: nomeNovo, cnpj: cnpjNovo, cidade: cidadeNova, estado: estadoNovo };

  var dadosValidados = validarPayloadIndustria_(payload, true);
  
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Sistema ocupado. Tente novamente em instantes.');
  }

  try {
    var sh = getAbaIndustrias_();
    var dados = getDadosIndustrias_(sh);

    if (!dados.length) {
      throw new Error('Nenhuma indústria cadastrada.');
    }

    var linhaEdicao = encontrarLinhaIndustriaPorNome_(dados, dadosValidados.nomeOriginal);

    if (linhaEdicao === -1) {
      throw new Error('Indústria não encontrada para edição.');
    }

    if (existeOutraIndustriaComNome_(dados, dadosValidados.nome, linhaEdicao)) {
      throw new Error('Já existe outra indústria com este nome.');
    }

    if (existeOutraIndustriaComCnpj_(dados, dadosValidados.cnpj, linhaEdicao)) {
      throw new Error('Já existe outra indústria com este CNPJ.');
    }

    // Usa a atualização turbo do utils.gs se disponível
    if (typeof updateRowAt_ === 'function') {
      updateRowAt_(sh, linhaEdicao, [
        dadosValidados.nome,
        dadosValidados.cidade,
        dadosValidados.estado,
        dadosValidados.cnpj
      ]);
    } else {
      sh.getRange(linhaEdicao, 1, 1, 4).setValues([[
        dadosValidados.nome,
        dadosValidados.cidade,
        dadosValidados.estado,
        dadosValidados.cnpj
      ]]);
    }

    invalidarCacheIndustrias_();
    return 'Indústria atualizada com sucesso.';
  } finally {
    try { lock.releaseLock(); } catch(e){}
  }
}

/*************************************************
 * Estoque.gs
 * Controle do estoque atual e inventário
 * Otimizado: Sincronia perfeita com cache da API e lock seguro
 *************************************************/

var ESTOQUE_CACHE_KEY_ = 'estoque_atual_v2';
var ESTOQUE_CACHE_TTL_ = 15; // segundos

function getEstoqueCache_() {
  return CacheService.getScriptCache();
}

function getEstoqueCacheJson_() {
  try {
    var raw = getEstoqueCache_().get(ESTOQUE_CACHE_KEY_);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function putEstoqueCacheJson_(value) {
  try {
    getEstoqueCache_().put(ESTOQUE_CACHE_KEY_, JSON.stringify(value), ESTOQUE_CACHE_TTL_);
  } catch (e) {}
  return value;
}

function limparCacheEstoque_() {
  try { getEstoqueCache_().remove(ESTOQUE_CACHE_KEY_); } catch (e) {}
}

function limparCachesRelacionadosAoEstoque_() {
  limparCacheEstoque_();
  // Usa o sistema robusto criado no api.gs para derrubar o bootstrapInicial
  if (typeof limparCacheApi_ === 'function') {
    limparCacheApi_(['bootstrapInicial']);
  }
}

function garantirAbaEstoqueAtual_() {
  var sh = typeof getSheet_ === 'function' ? getSheet_('ESTOQUE_ATUAL', ['pbr', 'chep', 'chapatex']) : null;
  if (!sh) return null;

  if (sh.getLastRow() < 2) {
    sh.getRange(2, 1, 1, 3).setValues([[0, 0, 0]]);
  }
  return sh;
}

function montarObjetoEstoque_(valores) {
  return {
    pbr: typeof toNumber_ === 'function' ? toNumber_(valores[0]) : Number(valores[0] || 0),
    chep: typeof toNumber_ === 'function' ? toNumber_(valores[1]) : Number(valores[1] || 0),
    chapatex: typeof toNumber_ === 'function' ? toNumber_(valores[2]) : Number(valores[2] || 0)
  };
}

function getEstoqueAtual_(opcoes) {
  opcoes = opcoes || {};

  // O parâmetro forceRefresh vem dos modais para ignorar o cache de 15 segundos se precisarem do dado AGORA.
  if (opcoes.usarCache !== false && !opcoes.forceRefresh) {
    var cached = getEstoqueCacheJson_();
    if (cached) return cached;
  }

  var sh = garantirAbaEstoqueAtual_();
  if (!sh) return { pbr: 0, chep: 0, chapatex: 0 };

  var valores = sh.getRange(2, 1, 1, 3).getValues()[0];
  var estoque = montarObjetoEstoque_(valores);

  putEstoqueCacheJson_(estoque);
  return estoque;
}

function getEstoqueAtual(forceRefresh) {
  if (typeof inicializarSistema === 'function') inicializarSistema();
  return getEstoqueAtual_({ usarCache: true, forceRefresh: forceRefresh });
}

function salvarEstoqueAtual_(pbr, chep, chapatex) {
  var sh = garantirAbaEstoqueAtual_();
  if (!sh) return null;

  var estoque = {
    pbr: typeof toNumber_ === 'function' ? toNumber_(pbr) : Number(pbr || 0),
    chep: typeof toNumber_ === 'function' ? toNumber_(chep) : Number(chep || 0),
    chapatex: typeof toNumber_ === 'function' ? toNumber_(chapatex) : Number(chapatex || 0)
  };

  // Usa a função otimizada do utils.gs se existir, ou o setValues padrão
  if (typeof updateRowAt_ === 'function') {
    updateRowAt_(sh, 2, [estoque.pbr, estoque.chep, estoque.chapatex]);
  } else {
    sh.getRange(2, 1, 1, 3).setValues([[estoque.pbr, estoque.chep, estoque.chapatex]]);
  }

  putEstoqueCacheJson_(estoque);
  limparCachesRelacionadosAoEstoque_();

  return estoque;
}

function getTipoMovimentoEstoque_(tipoLancamento) {
  var entradas = { ENTREGA_ENTRADA: true, TRANSFERENCIA_ENTRADA: true, INDUSTRIA_ENTRADA: true };
  var saidas = { ENTREGA_SAIDA: true, TRANSFERENCIA_SAIDA: true, INDUSTRIA_SAIDA: true };

  if (entradas[tipoLancamento]) return 'ENTRADA';
  if (saidas[tipoLancamento]) return 'SAIDA';
  return '';
}

function calcularNovoEstoquePorMovimento_(estoqueAtual, tipoLancamento, pbr, chep, chapatex) {
  var tipoMovimento = getTipoMovimentoEstoque_(typeof upper_ === 'function' ? upper_(tipoLancamento) : String(tipoLancamento).toUpperCase());

  if (!tipoMovimento) throw new Error('Tipo de lançamento não reconhecido para atualização de estoque.');

  var novoPbr = estoqueAtual.pbr, novoChep = estoqueAtual.chep, novoChapatex = estoqueAtual.chapatex;
  var addPbr = typeof toNumber_ === 'function' ? toNumber_(pbr) : Number(pbr);
  var addChep = typeof toNumber_ === 'function' ? toNumber_(chep) : Number(chep);
  var addChapatex = typeof toNumber_ === 'function' ? toNumber_(chapatex) : Number(chapatex);

  if (tipoMovimento === 'ENTRADA') {
    novoPbr += addPbr; novoChep += addChep; novoChapatex += addChapatex;
  } else {
    novoPbr -= addPbr; novoChep -= addChep; novoChapatex -= addChapatex;
  }

  if (novoPbr < 0 || novoChep < 0 || novoChapatex < 0) {
    throw new Error('Estoque insuficiente para concluir a operação.');
  }

  return { pbr: novoPbr, chep: novoChep, chapatex: novoChapatex };
}

function atualizarEstoqueAtualPorMovimento_(tipoLancamento, payload) {
  payload = payload || {};
  var estoqueAtual = getEstoqueAtual_({ usarCache: true });

  if (typeof validarQuantidadesLancamento_ === 'function') {
    validarQuantidadesLancamento_(payload.pbr, payload.chep, payload.chapatex);
  }

  var novoEstoque = calcularNovoEstoquePorMovimento_(
    estoqueAtual, tipoLancamento, payload.pbr, payload.chep, payload.chapatex
  );

  return salvarEstoqueAtual_(novoEstoque.pbr, novoEstoque.chep, novoEstoque.chapatex);
}

function atualizarEstoqueAtualPorMovimentosEmLote_(movimentos) {
  movimentos = movimentos || [];
  var estoqueAtual = getEstoqueAtual_({ usarCache: true });

  for (var i = 0; i < movimentos.length; i++) {
    var item = movimentos[i] || {};
    var tipoLancamento = typeof upper_ === 'function' ? upper_(item.tipo || item.tipoLancamento) : String(item.tipo || item.tipoLancamento).toUpperCase();

    if (!tipoLancamento) throw new Error('Tipo de lançamento inválido no estoque, item ' + (i + 1) + '.');
    
    if (typeof validarQuantidadesLancamento_ === 'function') {
      validarQuantidadesLancamento_(item.pbr, item.chep, item.chapatex);
    }

    estoqueAtual = calcularNovoEstoquePorMovimento_(estoqueAtual, tipoLancamento, item.pbr, item.chep, item.chapatex);
  }

  return salvarEstoqueAtual_(estoqueAtual.pbr, estoqueAtual.chep, estoqueAtual.chapatex);
}

function ajustarInventario(payload) {
  if (typeof inicializarSistema === 'function') inicializarSistema();

  payload = payload || {};
  var pbr = typeof toNumber_ === 'function' ? toNumber_(payload.pbr) : Number(payload.pbr);
  var chep = typeof toNumber_ === 'function' ? toNumber_(payload.chep) : Number(payload.chep);
  var chapatex = typeof toNumber_ === 'function' ? toNumber_(payload.chapatex) : Number(payload.chapatex);
  var motivo = typeof norm_ === 'function' ? norm_(payload.motivo) : String(payload.motivo || '').trim();
  var usuario = typeof norm_ === 'function' ? norm_(payload.usuario) : String(payload.usuario || '').trim();

  if (typeof validarQuantidadesEstoque_ === 'function') validarQuantidadesEstoque_(pbr, chep, chapatex);
  if (typeof validarCampoObrigatorio_ === 'function') {
    validarCampoObrigatorio_(motivo, 'Motivo do inventário');
    validarCampoObrigatorio_(usuario, 'Usuário responsável');
  }

  var lock = LockService.getScriptLock();
  
  // Impede que o sistema fique travado mais de 15 segundos
  if (!lock.tryLock(15000)) {
    throw new Error('Sistema processando outro inventário ou lançamento. Tente novamente em alguns segundos.');
  }

  try {
    var estoqueFinal = salvarEstoqueAtual_(pbr, chep, chapatex);
    var agora = typeof nowBr_ === 'function' ? nowBr_() : new Date();

    var linhaHistorico = [[
      agora, 'INVENTARIO', 'AJUSTE', 'INVENTARIO', usuario,
      estoqueFinal.pbr, estoqueFinal.chep, estoqueFinal.chapatex, motivo
    ]];

    if (typeof garantirAbaHistorico_ === 'function') {
      var historico = garantirAbaHistorico_();
      if (typeof appendLinhasEmLote_ === 'function') {
        appendLinhasEmLote_(historico, linhaHistorico);
      } else {
        historico.getRange(historico.getLastRow() + 1, 1, 1, 9).setValues(linhaHistorico);
      }
    }

    return {
      message: 'Inventário aplicado com sucesso.',
      estoque: estoqueFinal
    };
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

/*************************************************
 * termo.gs
 * Geração e reimpressão segura de termo
 * Otimizado: Cache de Logo (UrlFetchApp) e Busca em Memória
 *************************************************/

function getDadosMotoristaParaTermo_(nomeMotorista) {
  var retorno = {
    nome: typeof norm_ === 'function' ? norm_(nomeMotorista) : String(nomeMotorista || ''),
    cpf: '', placaCavalo: '', placaReboque: '', tipoCaminhao: '', transportadora: ''
  };

  if (!retorno.nome) return retorno;

  // Usa o cache ultrarrápido do api.gs se existir, evitando ler a planilha do zero
  if (typeof listarMotoristasCompletos === 'function') {
    var motoristasMemoria = listarMotoristasCompletos();
    for (var i = 0; i < motoristasMemoria.length; i++) {
      var nomeLinha = typeof upper_ === 'function' ? upper_(motoristasMemoria[i][0]) : String(motoristasMemoria[i][0]).toUpperCase();
      var nomeBusca = typeof upper_ === 'function' ? upper_(retorno.nome) : retorno.nome.toUpperCase();
      
      if (nomeLinha === nomeBusca) {
        retorno.nome = motoristasMemoria[i][0];
        retorno.cpf = motoristasMemoria[i][1] || '';
        retorno.placaCavalo = motoristasMemoria[i][2] || '';
        retorno.placaReboque = motoristasMemoria[i][3] || '';
        retorno.tipoCaminhao = motoristasMemoria[i][4] || '';
        retorno.transportadora = motoristasMemoria[i][5] || '';
        return retorno;
      }
    }
  }

  // Fallback caso a api não esteja disponível
  var sh = typeof getDadosSheet_ === 'function' ? getDadosSheet_() : null;
  if (!sh || sh.getLastRow() < 2) return retorno;

  var dados = sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues();
  for (var j = 0; j < dados.length; j++) {
    var linhaUser = typeof normalizarUsuarioPermissao_ === 'function' ? normalizarUsuarioPermissao_(dados[j][0]) : String(dados[j][0]).toUpperCase();
    var buscaUser = typeof normalizarUsuarioPermissao_ === 'function' ? normalizarUsuarioPermissao_(retorno.nome) : retorno.nome.toUpperCase();
    
    if (linhaUser === buscaUser) {
      retorno.nome = dados[j][0] || retorno.nome;
      retorno.cpf = dados[j][1] || '';
      retorno.placaCavalo = dados[j][2] || '';
      retorno.placaReboque = dados[j][3] || '';
      retorno.tipoCaminhao = dados[j][4] || '';
      retorno.transportadora = dados[j][5] || '';
      break;
    }
  }

  return retorno;
}

function getControleTermosSheet_() {
  var sh = typeof getSheet_ === 'function' ? getSheet_('CONTROLE_TERMOS', ['numero', 'data_hora', 'ordem']) : null;
  if (sh && sh.getFrozenRows() !== 1) sh.setFrozenRows(1);
  return sh;
}

function gerarNumeroTermo_() {
  var sh = getControleTermosSheet_();
  var proximoNumero = sh ? sh.getLastRow() : 1;
  var tz = typeof getTimeZone_ === 'function' ? getTimeZone_() : Session.getScriptTimeZone();
  var ano = Utilities.formatDate(new Date(), tz, 'yyyy');
  
  // Polyfill rápido e seguro para padStart
  var numStr = String(proximoNumero);
  while (numStr.length < 6) numStr = '0' + numStr;

  return 'TP-' + ano + '-' + numStr;
}

function registrarNumeroTermo_(numeroTermo, ordem) {
  var sh = getControleTermosSheet_();
  var tz = typeof getTimeZone_ === 'function' ? getTimeZone_() : Session.getScriptTimeZone();
  var agora = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');
  
  // appendRow previne sobrescrita em requisições simultâneas
  if (sh) sh.appendRow([numeroTermo, agora, ordem || '']);
}

function getNumeroTermoPorOrdem_(ordem) {
  var sh = getControleTermosSheet_();
  if (!sh || sh.getLastRow() < 2) return '';

  var dados = sh.getDataRange().getValues().slice(1);
  var ordemBusca = typeof norm_ === 'function' ? norm_(ordem) : String(ordem || '').trim();

  for (var i = dados.length - 1; i >= 0; i--) {
    var ordemLinha = typeof norm_ === 'function' ? norm_(dados[i][2]) : String(dados[i][2] || '').trim();
    if (ordemLinha === ordemBusca) {
      return typeof norm_ === 'function' ? norm_(dados[i][0]) : String(dados[i][0] || '').trim();
    }
  }

  return '';
}

function formatMoedaBR_(v) {
  return Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function escaparHtmlTermo_(texto) {
  return String(texto || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Cache da Logo para evitar gargalo de rede na geração do PDF
 */
function getLogoBase64Cached_(url) {
  var cache = CacheService.getScriptCache();
  var cacheKey = 'termo_logo_premium_v1';

  try {
    var cached = cache.get(cacheKey);
    if (cached) return cached;
  } catch (e) {}

  try {
    var resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: { 'User-Agent': 'Mozilla/5.0' } });
    var code = resp.getResponseCode();
    if (code >= 200 && code < 300) {
      var blob = resp.getBlob();
      var base64 = 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
      // Salva no cache por 6 horas
      try { cache.put(cacheKey, base64, 21600); } catch(e){}
      return base64;
    }
  } catch(e) {}

  return ''; // Se falhar, retorna vazio para não travar a emissão do termo
}

function gerarTermoHtmlParaImpressao(dados, opcoes) {
  dados = dados || {};
  opcoes = opcoes || {};

  var m = getDadosMotoristaParaTermo_(dados.motorista);

  var numeroTermo = opcoes.numeroTermo || gerarNumeroTermo_();
  var registrarNumero = opcoes.registrarNumero !== false;

  var pbr = Number(dados.pbr || 0);
  var chep = Number(dados.chep || 0);
  var chap = Number(dados.chapatex || 0);

  var vPBR = 50;
  var vCHEP = 132;
  var vCHAP = 15;

  var tPBR = pbr * vPBR;
  var tCHEP = chep * vCHEP;
  var tCHAP = chap * vCHAP;
  var total = tPBR + tCHEP + tCHAP;

  var logoUrl = getLogoBase64Cached_('https://i.imgur.com/66AUZVo.png');

  function blocoAssinaturaTransportador() {
    return `
      <div class="assinatura-card">
        <div class="assinatura-titulo">TRANSPORTADOR / MOTORISTA</div>
        <div class="linha-assinatura"></div>
        <div class="label-assinatura">Assinatura</div>
        <div class="datahora-grid">
          <div><div class="mini-linha"></div><div class="label-assinatura">Data</div></div>
          <div><div class="mini-linha"></div><div class="label-assinatura">Hora</div></div>
        </div>
      </div>
    `;
  }

  function blocoAssinaturaPrevencao() {
    return `
      <div class="assinatura-card">
        <div class="assinatura-titulo">EQUIPE DE PREVENÇÃO</div>
        <div class="linha-assinatura"></div>
        <div class="label-assinatura">Assinatura / Carimbo</div>
        <div class="datahora-grid">
          <div><div class="mini-linha"></div><div class="label-assinatura">Data</div></div>
          <div><div class="mini-linha"></div><div class="label-assinatura">Hora</div></div>
        </div>
      </div>
    `;
  }

  function blocoAssinaturaExpedicao() {
    return `
      <div class="assinatura-card">
        <div class="assinatura-titulo">EQUIPE DE EXPEDIÇÃO</div>
        <div class="linha-assinatura"></div>
        <div class="label-assinatura">Assinatura / Carimbo</div>
        <div class="datahora-grid">
          <div><div class="mini-linha"></div><div class="label-assinatura">Data</div></div>
          <div><div class="mini-linha"></div><div class="label-assinatura">Hora</div></div>
        </div>
      </div>
    `;
  }

  function via(titulo, incluirPrevencao) {
    return `
      <div class="via">
        <div class="marca-agua">ATACADÃO</div>
        <div class="conteudo">
          <div class="header-premium">
            <div class="logo-area">
              ${logoUrl ? `<img src="${logoUrl}" alt="Logo" class="logo-img">` : `<div style="font-size:24px; font-weight:bold;">ATACADÃO</div>`}
            </div>
            <div class="empresa-central">
              <div class="empresa-nome">ATACADÃO S.A. – FILIAL 02 – CAMPO GRANDE/MS</div>
              <div class="empresa-info">CNPJ: 75.315.333/0002-70</div>
              <div class="empresa-info">Av. Cônsul Assaf Trad, 3671</div>
              <div class="empresa-info">TERMO DE RESPONSABILIDADE DE PALETES</div>
            </div>
            <div class="meta-area">
              <div class="meta-box">
                <div class="meta-label">Nº DO TERMO</div>
                <div class="meta-value">${escaparHtmlTermo_(numeroTermo)}</div>
              </div>
              <div class="meta-box">
                <div class="meta-label">EMISSÃO</div>
                <div class="meta-value">${escaparHtmlTermo_(dados.dataHora || '')}</div>
              </div>
              <div class="meta-box">
                <div class="meta-label">VIA</div>
                <div class="meta-value">${escaparHtmlTermo_(titulo)}</div>
              </div>
            </div>
          </div>

          <div class="bloco">
            <div class="bloco-titulo">DADOS DO TRANSPORTADOR / MOTORISTA</div>
            <table class="tabela">
              <tr>
                <td class="th">Motorista</td><td>${escaparHtmlTermo_(m.nome || '')}</td>
                <td class="th">Ordem de Carga</td><td>${escaparHtmlTermo_(dados.ordem || '')}</td>
              </tr>
              <tr>
                <td class="th">CPF</td><td>${escaparHtmlTermo_(m.cpf || '')}</td>
                <td class="th">Transportadora</td><td>${escaparHtmlTermo_(m.transportadora || '')}</td>
              </tr>
              <tr>
                <td class="th">Placa Cavalo</td><td>${escaparHtmlTermo_(m.placaCavalo || '')}</td>
                <td class="th">Placa Reboque</td><td>${escaparHtmlTermo_(m.placaReboque || '')}</td>
              </tr>
              <tr>
                <td class="th">Tipo de Veículo</td><td colspan="3">${escaparHtmlTermo_(m.tipoCaminhao || '')}</td>
              </tr>
            </table>
          </div>

          <div class="bloco">
            <div class="bloco-titulo">IDENTIFICAÇÃO E VALORIZAÇÃO DOS PALETES</div>
            <table class="tabela">
              <thead>
                <tr><th>TIPO DE PALETE</th><th>QUANTIDADE</th><th>VALOR UNITÁRIO (R$)</th><th>VALOR TOTAL (R$)</th></tr>
              </thead>
              <tbody>
                <tr><td>PBR</td><td>${pbr}</td><td>${formatMoedaBR_(vPBR)}</td><td>${formatMoedaBR_(tPBR)}</td></tr>
                <tr><td>CHEP</td><td>${chep}</td><td>${formatMoedaBR_(vCHEP)}</td><td>${formatMoedaBR_(tCHEP)}</td></tr>
                <tr><td>CHAPATEX</td><td>${chap}</td><td>${formatMoedaBR_(vCHAP)}</td><td>${formatMoedaBR_(tCHAP)}</td></tr>
                <tr class="linha-total"><td colspan="3">VALOR TOTAL GERAL</td><td>${formatMoedaBR_(total)}</td></tr>
              </tbody>
            </table>
          </div>

          ${dados.observacao ? `
            <div class="bloco">
              <div class="bloco-titulo">OBSERVAÇÕES</div>
              <div class="observacao-box">
                ${escaparHtmlTermo_(dados.observacao).replace(/\n/g, '<br>')}
              </div>
            </div>
          ` : ''}

          <div class="bloco bloco-condicoes">
            <div class="bloco-titulo">CONDIÇÕES GERAIS</div>
            <ol class="condicoes">
              <li>O transportador declara receber os paletes acima discriminados, responsabilizando-se integralmente por sua guarda, integridade e devolução.</li>
              <li>Os paletes possuem valor patrimonial e logístico, sendo obrigatória sua restituição em perfeitas condições de uso, salvo desgaste natural comprovado.</li>
              <li>Em caso de perda, extravio, dano, retenção, quebra ou devolução parcial, o transportador responderá financeiramente pelos valores unitários constantes neste termo.</li>
              <li>A assinatura deste documento implica concordância plena com os valores, quantidades e responsabilidades aqui descritas.</li>
              <li>O retorno físico do veículo não encerra a responsabilidade, sendo necessária conferência formal da equipe do ATACADÃO.</li>
              <li>A empresa poderá utilizar este termo para controle interno, auditoria, cobrança administrativa e eventual medida judicial.</li>
              <li>Qualquer divergência deverá ser formalmente comunicada no prazo máximo de 5 (cinco) dias úteis.</li>
              <li>O transportador reconhece a validade deste documento como comprovante formal de entrega e responsabilidade patrimonial.</li>
            </ol>
          </div>

          <div class="assinaturas ${incluirPrevencao ? 'assinaturas-3' : 'assinaturas-2'}">
            ${blocoAssinaturaTransportador()}
            ${incluirPrevencao ? blocoAssinaturaPrevencao() : ''}
            ${blocoAssinaturaExpedicao()}
          </div>
        </div>
      </div>
    `;
  }

  if (registrarNumero) registrarNumeroTermo_(numeroTermo, dados.ordem || '');

  return `
<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<title>Termo de Paletes</title>
<style>
  @page { size: A4; margin: 8mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; font-size: 12px; color: #000; background: #fff; }
  .via { position: relative; width: 100%; min-height: 280mm; page-break-after: always; padding: 4mm; border: 2.5px solid #000; }
  .via:last-child { page-break-after: auto; }
  .marca-agua { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 100px; font-weight: 900; color: rgba(0, 0, 0, 0.05); transform: rotate(-28deg); z-index: 0; pointer-events: none; user-select: none; }
  .conteudo { position: relative; z-index: 1; min-height: 100%; display: flex; flex-direction: column; }
  .header-premium { display: grid; grid-template-columns: 100px 1fr 220px; gap: 10px; border: 2.5px solid #000; padding: 10px; margin-bottom: 8px; align-items: center; }
  .logo-area { display: flex; align-items: center; justify-content: center; }
  .logo-img { max-width: 90px; max-height: 65px; object-fit: contain; }
  .empresa-central { text-align: center; }
  .empresa-nome { font-size: 15px; font-weight: 900; line-height: 1.25; }
  .empresa-info { margin-top: 3px; font-size: 12px; font-weight: 700; }
  .meta-area { display: flex; flex-direction: column; gap: 6px; }
  .meta-box { border: 2px solid #000; padding: 5px 6px; text-align: center; }
  .meta-label { font-size: 10px; font-weight: 900; letter-spacing: 0.3px; }
  .meta-value { font-size: 12px; font-weight: 800; margin-top: 2px; }
  .bloco { margin-bottom: 8px; }
  .bloco-titulo { font-size: 13px; font-weight: 900; text-align: center; border: 2.5px solid #000; border-bottom: 0; padding: 6px; background: #e9e9e9; letter-spacing: 0.4px; }
  .tabela { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .tabela th, .tabela td { border: 2px solid #000; padding: 8px 6px; font-size: 12px; vertical-align: middle; }
  .tabela th { background: #e2e2e2; font-size: 12px; font-weight: 900; text-align: center; }
  .th { background: #efefef; font-weight: 900; width: 18%; }
  .linha-total td { font-weight: 900; background: #f3f3f3; }
  .observacao-box { border: 2px solid #000; min-height: 34mm; padding: 10px; line-height: 1.5; font-weight: 700; background: #fafafa; }
  .bloco-condicoes { flex: 1; }
  .condicoes { margin: 0; border: 2px solid #000; padding: 12px 16px 12px 28px; line-height: 1.55; min-height: 85mm; background: #fff; }
  .condicoes li { margin-bottom: 7px; text-align: justify; }
  .assinaturas { margin-top: 8px; display: grid; gap: 10px; }
  .assinaturas-3 { grid-template-columns: 1fr 1fr 1fr; }
  .assinaturas-2 { grid-template-columns: 1fr 1fr; }
  .assinatura-card { border: 2.5px solid #000; min-height: 48mm; padding: 8px; display: flex; flex-direction: column; justify-content: flex-end; }
  .assinatura-titulo { text-align: center; font-size: 12px; font-weight: 900; margin-bottom: 18px; }
  .linha-assinatura { border-bottom: 2px solid #000; height: 20px; margin-bottom: 4px; }
  .label-assinatura { text-align: center; font-size: 11px; font-weight: 700; margin-bottom: 10px; }
  .datahora-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 2px; }
  .mini-linha { border-bottom: 2px solid #000; height: 18px; margin-bottom: 4px; }
</style>
</head>
<body>
  ${via('VIA DA EMPRESA', false)}
  ${via('VIA DO MOTORISTA', true)}
</body>
</html>
  `;
}

function gerarPdfTermo(html) {
  var blobHtml = Utilities.newBlob(html, 'text/html', 'termo_paletes.html');
  var pdfBlob = blobHtml.getAs('application/pdf').setName('Termo_de_Paletes.pdf');
  return Utilities.base64Encode(pdfBlob.getBytes());
}

function gerarTermoEntregaSaida_(dados) {
  var numeroTermo = gerarNumeroTermo_();
  var html = gerarTermoHtmlParaImpressao(dados, {
    numeroTermo: numeroTermo,
    registrarNumero: true
  });
  return gerarPdfTermo(html);
}

/*************************************************
 * utils.gs
 * Funções utilitárias centrais do sistema
 * Otimizado para execução rápida e manipulação em memória
 *************************************************/

var __UTILS_EXEC_CACHE__ = __UTILS_EXEC_CACHE__ || {
  ss: null,
  tz: null,
  sheetByName: {}
};

function getSS_() {
  if (__UTILS_EXEC_CACHE__.ss) return __UTILS_EXEC_CACHE__.ss;
  __UTILS_EXEC_CACHE__.ss = SpreadsheetApp.getActiveSpreadsheet();
  return __UTILS_EXEC_CACHE__.ss;
}

function getTimeZone_() {
  if (__UTILS_EXEC_CACHE__.tz) return __UTILS_EXEC_CACHE__.tz;
  __UTILS_EXEC_CACHE__.tz = Session.getScriptTimeZone();
  return __UTILS_EXEC_CACHE__.tz;
}

function getSheetByNameCached_(name) {
  name = norm_(name);
  if (!name) return null;

  if (Object.prototype.hasOwnProperty.call(__UTILS_EXEC_CACHE__.sheetByName, name)) {
    return __UTILS_EXEC_CACHE__.sheetByName[name];
  }

  var sh = getSS_().getSheetByName(name) || null;
  __UTILS_EXEC_CACHE__.sheetByName[name] = sh;
  return sh;
}

function setSheetCache_(name, sh) {
  name = norm_(name);
  if (!name) return sh;
  __UTILS_EXEC_CACHE__.sheetByName[name] = sh || null;
  return sh;
}

function getSheet_(name, header) {
  name = norm_(name);
  if (!name) throw new Error('Nome da aba não informado.');

  var sh = getSheetByNameCached_(name);

  if (!sh) {
    if (!header || !Array.isArray(header) || !header.length) {
      throw new Error('Aba não encontrada: ' + name);
    }

    sh = getSS_().insertSheet(name);
    sh.getRange(1, 1, 1, header.length).setValues([header]);
    if (sh.getFrozenRows() !== 1) sh.setFrozenRows(1);

    return setSheetCache_(name, sh);
  }

  if (header && Array.isArray(header) && header.length) {
    garantirCabecalhoAba_(sh, header);
  }

  return sh;
}

function safeSheet_(names) {
  if (!Array.isArray(names) || !names.length) return null;

  for (var i = 0; i < names.length; i++) {
    var nome = norm_(names[i]);
    if (!nome) continue;

    var sh = getSheetByNameCached_(nome);
    if (sh) return sh;
  }
  return null;
}

function garantirCabecalhoAba_(sh, header) {
  if (!sh || !header || !Array.isArray(header) || !header.length) return;

  var lastRow = sh.getLastRow();

  if (lastRow === 0) {
    sh.getRange(1, 1, 1, header.length).setValues([header]);
    if (sh.getFrozenRows() !== 1) sh.setFrozenRows(1);
    return;
  }

  var headerAtual = sh.getRange(1, 1, 1, header.length).getValues()[0];
  var precisaAtualizar = false;

  for (var i = 0; i < header.length; i++) {
    if (norm_(headerAtual[i]) !== norm_(header[i])) {
      precisaAtualizar = true;
      break;
    }
  }

  if (precisaAtualizar) {
    sh.getRange(1, 1, 1, header.length).setValues([header]);
  }

  if (sh.getFrozenRows() !== 1) sh.setFrozenRows(1);
}

function getLastDataRow_(sh) {
  return sh ? sh.getLastRow() : 0;
}

function getLastDataColumn_(sh) {
  return sh ? sh.getLastColumn() : 0;
}

function getDataRows_(sh, startRow, startCol, numCols) {
  if (!sh) return [];

  startRow = Number(startRow || 2);
  startCol = Number(startCol || 1);
  numCols = Number(numCols || getLastDataColumn_(sh));

  var lastRow = getLastDataRow_(sh);
  if (lastRow < startRow || numCols <= 0) return [];

  return sh.getRange(startRow, startCol, lastRow - startRow + 1, numCols).getValues();
}

/**
 * Insere várias linhas de uma vez. Rápido, mas exige que quem chame use LockService 
 * caso haja risco de concorrência.
 */
function appendRows_(sh, rows) {
  if (!sh || !rows || !rows.length) return;

  var startRow = sh.getLastRow() + 1;
  var numCols = rows[0].length;
  sh.getRange(startRow, 1, rows.length, numCols).setValues(rows);
}

/**
 * NOVA FUNÇÃO: Atualiza uma linha específica rapidamente (excelente para edições)
 */
function updateRowAt_(sh, rowIndex, rowData) {
  if (!sh || rowIndex < 1 || !rowData || !rowData.length) return;
  sh.getRange(rowIndex, 1, 1, rowData.length).setValues([rowData]);
}

function appendLogRow_(sheetName, row, header) {
  var sh = getSheet_(sheetName, header);
  // Para logs isolados, appendRow nativo do Google é mais seguro contra concorrência do que setValues
  sh.appendRow(row); 
}

function ensureSheetWithHeader_(name, header) {
  return getSheet_(name, header);
}

function norm_(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

function upper_(value) {
  return norm_(value).toUpperCase();
}

function lower_(value) {
  return norm_(value).toLowerCase();
}

function now_() {
  return new Date();
}

function formatDateBr_(date, pattern) {
  var d = date instanceof Date ? date : new Date(date);
  if (isNaN(d.getTime())) return '';
  return Utilities.formatDate(d, getTimeZone_(), pattern || 'dd/MM/yyyy HH:mm:ss');
}

function nowBr_() {
  return formatDateBr_(new Date(), 'dd/MM/yyyy HH:mm:ss');
}

function toNumber_(value) {
  if (value === '' || value === null || value === undefined) return 0;
  if (typeof value === 'number') return isNaN(value) ? 0 : value;

  var txt = norm_(value).replace(/\s/g, '');
  if (!txt) return 0;

  if (/^\(.*\)$/.test(txt)) txt = '-' + txt.replace(/[()]/g, '');
  txt = txt.replace(/[^\d,.\-]/g, '');

  var hasComma = txt.indexOf(',') !== -1;
  var hasDot = txt.indexOf('.') !== -1;

  if (hasComma && hasDot) {
    if (txt.lastIndexOf(',') > txt.lastIndexOf('.')) {
      txt = txt.replace(/\./g, '').replace(',', '.');
    } else {
      txt = txt.replace(/,/g, '');
    }
  } else if (hasComma) {
    txt = txt.replace(',', '.');
  }

  var n = Number(txt);
  return isNaN(n) ? 0 : n;
}

function toInt_(value) {
  return Math.trunc(toNumber_(value));
}

function onlyDigits_(value) {
  return String(value || '').replace(/\D/g, '');
}

function isEmpty_(value) {
  return norm_(value) === '';
}

function validateOnlyNumbers_(value, fieldLabel) {
  var txt = norm_(value);
  if (!txt) return;
  if (!/^\d+$/.test(txt)) throw new Error('Campo "' + fieldLabel + '" aceita apenas números.');
}

function mapRowsByHeader_(sheetName) {
  var sh = getSheetByNameCached_(sheetName);
  if (!sh || sh.getLastRow() < 2) return [];

  var lastRow = sh.getLastRow();
  var lastCol = sh.getLastColumn();
  if (lastCol < 1) return [];

  var values = sh.getRange(1, 1, lastRow, lastCol).getValues();
  var header = values[0].map(norm_); // Otimizado
  var rows = values.slice(1);

  return rows.map(function(row) {
    var obj = {};
    for (var i = 0; i < header.length; i++) {
      obj[header[i]] = row[i];
    }
    return obj;
  });
}

function findRowIndexByValue_(sheetName, columnIndex, value) {
  var sh = getSheetByNameCached_(sheetName);
  if (!sh || sh.getLastRow() < 2) return -1;

  columnIndex = Number(columnIndex || 1);
  if (columnIndex < 1) return -1;

  // Transformar e normalizar o valor da busca UMA VEZ FORA DO LOOP aumenta a performance
  var valorBusca = norm_(value).toLowerCase(); 
  var data = sh.getRange(2, columnIndex, sh.getLastRow() - 1, 1).getValues();

  for (var i = 0; i < data.length; i++) {
    // Normalização simplificada em tempo de execução
    if (String(data[i][0]).trim().toLowerCase() === valorBusca) {
      return i + 2; // +2 porque o range começa na linha 2 e o array no índice 0
    }
  }
  return -1;
}

function parseBooleanCell_(value) {
  var txt = upper_(value);
  return value === true || txt === 'TRUE' || txt === 'SIM' || txt === 'S' || txt === '1' || txt === 'YES';
}

/*************************************************
 * api.gs
 * Funções públicas de consulta para o frontend
 * Otimizado: Invalidação seletiva e Force Refresh
 *************************************************/

var API_CACHE_TTL_CURTO = 60;    // 1 min
var API_CACHE_TTL_MEDIO = 180;   // 3 min
var API_CACHE_TTL_LONGO = 600;   // 10 min
var API_INIT_FLAG_TTL = 300;     // 5 min

var API_CACHE_KEYS_ = {
  dropdownMotoristas: 'api_dropdown_motoristas_v2',
  dropdownIndustrias: 'api_dropdown_industrias_v2',
  motoristasCompletos: 'api_motoristas_completos_v2',
  industriasCompletas: 'api_industrias_completas_v2',
  resumoBloqueios: 'api_resumo_bloqueios_v2',
  fiscaisCompletos: 'api_fiscais_completos_v2',
  dropdownFiscais: 'api_dropdown_fiscais_v2',
  bootstrapInicial: 'api_bootstrap_inicial_v2',
  systemReady: 'api_system_ready_v2'
};

function getApiCache_() {
  return CacheService.getScriptCache();
}

function getCacheJson_(key) {
  try {
    var raw = getApiCache_().get(key);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function putCacheJson_(key, value, ttl) {
  try {
    getApiCache_().put(key, JSON.stringify(value), ttl || API_CACHE_TTL_CURTO);
  } catch (e) {}
  return value;
}

/**
 * Lê do cache, mas permite ignorar (forceRefresh) para garantir dados em tempo real
 */
function withCacheJson_(key, ttl, producer, forceRefresh) {
  if (!forceRefresh) {
    var cached = getCacheJson_(key);
    if (cached !== null && cached !== undefined) return cached;
  }

  var lock = LockService.getScriptLock();
  var locked = false;

  try {
    lock.tryLock(3000);
    locked = true;

    // Dupla checagem apenas se não for refresh forçado
    if (!forceRefresh) {
      var cachedAfterLock = getCacheJson_(key);
      if (cachedAfterLock !== null && cachedAfterLock !== undefined) {
        return cachedAfterLock;
      }
    }

    var value = producer();
    return putCacheJson_(key, value, ttl);
  } finally {
    if (locked) {
      try { lock.releaseLock(); } catch (e) {}
    }
  }
}

function ensureApiSystemReady_() {
  var cache = getApiCache_();
  var ready = cache.get(API_CACHE_KEYS_.systemReady);
  if (ready === '1') return;

  if (typeof inicializarSistema === 'function') inicializarSistema();
  cache.put(API_CACHE_KEYS_.systemReady, '1', API_INIT_FLAG_TTL);
}

/**
 * Agora permite limpar caches específicos.
 * Ex: limparCacheApi_(['dropdownMotoristas', 'motoristasCompletos']) após salvar um motorista.
 */
function limparCacheApi_(specificKeys) {
  var cache = getApiCache_();
  var keysToRemove = [];

  if (specificKeys && Array.isArray(specificKeys)) {
    keysToRemove = specificKeys.map(function(k) { return API_CACHE_KEYS_[k]; }).filter(Boolean);
  } else {
    keysToRemove = Object.keys(API_CACHE_KEYS_).map(function(k) { return API_CACHE_KEYS_[k]; });
  }

  // Sempre limpa o bootstrap junto para garantir que a carga inicial do frontend atualize
  if (keysToRemove.indexOf(API_CACHE_KEYS_.bootstrapInicial) === -1) {
      keysToRemove.push(API_CACHE_KEYS_.bootstrapInicial);
  }

  try {
    cache.removeAll(keysToRemove);
  } catch (e) {
    keysToRemove.forEach(function(key) {
      try { cache.remove(key); } catch (err) {}
    });
  }
}

function sortPtBr_(lista) {
  return lista.sort(function(a, b) {
    return String(a).localeCompare(String(b), 'pt-BR');
  });
}

function getRowsFromSheet_(sheet, numCols) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  // getDisplayValues previne erros com datas e números formatados errados na planilha
  return sheet.getRange(2, 1, lastRow - 1, numCols).getDisplayValues();
}

function getSheetIndustria_() {
  var nomes = ['CADASTRO_INDUSTRIAS', 'Cadastro_Industrias', 'INDUSTRIAS'];
  var sh = typeof safeSheet_ === 'function' ? safeSheet_(nomes) : null;

  if (!sh && typeof getSheet_ === 'function') {
    sh = getSheet_('CADASTRO_INDUSTRIAS', ['nome', 'cidade', 'estado', 'cnpj']);
  } else if (sh && typeof garantirCabecalhoAba_ === 'function') {
    garantirCabecalhoAba_(sh, ['nome', 'cidade', 'estado', 'cnpj']);
  }

  return sh;
}

/* ================= MOTORISTAS ================= */

function listarMotoristasCompletos(forceRefresh) {
  return withCacheJson_(API_CACHE_KEYS_.motoristasCompletos, API_CACHE_TTL_MEDIO, function() {
    ensureApiSystemReady_();
    var sh = typeof getSheet_ === 'function' ? getSheet_('dados', ['nome', 'cpf', 'placa', 'placa_reboque', 'tipo_veiculo', 'transportador']) : null;
    if (!sh) return [];

    var dados = getRowsFromSheet_(sh, 6);
    if (!dados.length) return [];

    return dados.filter(function(linha) { return typeof norm_ === 'function' ? norm_(linha[0]) : linha[0]; })
                .map(function(linha) {
                  return linha.map(function(celula) { return typeof norm_ === 'function' ? norm_(celula) : celula; });
                });
  }, forceRefresh);
}

function getDropdownData(forceRefresh) {
  return withCacheJson_(API_CACHE_KEYS_.dropdownMotoristas, API_CACHE_TTL_MEDIO, function() {
    var lista = listarMotoristasCompletos(forceRefresh);
    var retorno = lista.map(function(item) { return item[0]; }).filter(Boolean);
    return sortPtBr_(retorno);
  }, forceRefresh);
}

/* ================= INDUSTRIAS ================= */

function listarIndustriasCompletas(forceRefresh) {
  return withCacheJson_(API_CACHE_KEYS_.industriasCompletas, API_CACHE_TTL_MEDIO, function() {
    ensureApiSystemReady_();
    var sh = getSheetIndustria_();
    if (!sh) return [];

    var dados = getRowsFromSheet_(sh, 4);
    if (!dados.length) return [];

    return dados.filter(function(linha) { return typeof norm_ === 'function' ? norm_(linha[0]) : linha[0]; })
                .map(function(linha) {
                  return linha.map(function(celula) { return typeof norm_ === 'function' ? norm_(celula) : celula; });
                });
  }, forceRefresh);
}

function getDropdownDataIndustria(forceRefresh) {
  return withCacheJson_(API_CACHE_KEYS_.dropdownIndustrias, API_CACHE_TTL_MEDIO, function() {
    var lista = listarIndustriasCompletas(forceRefresh);
    var retorno = lista.map(function(item) { return item[0]; }).filter(Boolean);
    return sortPtBr_(retorno);
  }, forceRefresh);
}

/* ================= BLOQUEIOS ================= */

function getResumoBloqueios(forceRefresh) {
  return withCacheJson_(API_CACHE_KEYS_.resumoBloqueios, API_CACHE_TTL_CURTO, function() {
    ensureApiSystemReady_();
    var sh = typeof getSheet_ === 'function' ? getSheet_('LOG_BLOQUEIOS', ['data_hora', 'usuario', 'tipo', 'referencia', 'detalhe_1', 'detalhe_2', 'motivo']) : null;
    if (!sh) return { total: 0, porUsuario: {}, porMotivo: {} };

    var dados = getRowsFromSheet_(sh, 7);
    var porUsuario = {};
    var porMotivo = {};

    dados.forEach(function(linha) {
      var usuario = typeof norm_ === 'function' ? norm_(linha[1]) : linha[1];
      var motivo = typeof norm_ === 'function' ? norm_(linha[6]) : linha[6];

      if (usuario) porUsuario[usuario] = (porUsuario[usuario] || 0) + 1;
      if (motivo) porMotivo[motivo] = (porMotivo[motivo] || 0) + 1;
    });

    return { total: dados.length, porUsuario: porUsuario, porMotivo: porMotivo };
  }, forceRefresh);
}

/* ================= FISCAIS ================= */

function listarFiscaisCompletos(forceRefresh) {
  return withCacheJson_(API_CACHE_KEYS_.fiscaisCompletos, API_CACHE_TTL_MEDIO, function() {
    ensureApiSystemReady_();
    var sh = typeof getSheet_ === 'function' ? getSheet_('CADASTRO_FISCAIS', ['nome', 'ativo', 'criado_em']) : null;
    if (!sh) return [];

    var dados = getRowsFromSheet_(sh, 3);
    return dados.filter(function(linha) { return typeof norm_ === 'function' ? norm_(linha[0]) : linha[0]; })
                .map(function(linha) {
                  return {
                    nome: typeof norm_ === 'function' ? norm_(linha[0]) : linha[0],
                    ativo: (typeof upper_ === 'function' ? upper_(linha[1] || 'SIM') : String(linha[1]).toUpperCase() || 'SIM') !== 'NAO',
                    criadoEm: linha[2] || ''
                  };
                });
  }, forceRefresh);
}

function getDropdownDataFiscais(forceRefresh) {
  return withCacheJson_(API_CACHE_KEYS_.dropdownFiscais, API_CACHE_TTL_MEDIO, function() {
    var lista = listarFiscaisCompletos(forceRefresh)
      .filter(function(item) { return item.ativo; })
      .map(function(item) { return item.nome; })
      .filter(Boolean);
    return sortPtBr_(lista);
  }, forceRefresh);
}

/* ================= BOOTSTRAP ÚNICO FRONTEND ================= */

/**
 * Traz todos os dados de inicialização. 
 * O frontend pode passar forceRefresh = true para ter 100% de certeza que não é cache antigo.
 */
function getBootstrapInicialFrontend(forceRefresh) {
  return withCacheJson_(API_CACHE_KEYS_.bootstrapInicial, API_CACHE_TTL_CURTO, function() {
    return {
      motoristas: getDropdownData(forceRefresh),
      industrias: getDropdownDataIndustria(forceRefresh),
      fiscais: getDropdownDataFiscais(forceRefresh),
      // Adicionado fallback de segurança caso getEstoqueAtual ainda não esteja implementado
      estoque: typeof getEstoqueAtual === 'function' ? getEstoqueAtual(forceRefresh) : [] 
    };
  }, forceRefresh);
}

/*************************************************
 * estrutura.gs
 * Estrutura automática do sistema
 * Otimizada: Zero redundância, usa o motor do utils.gs e pré-aquece a RAM
 *************************************************/

/**
 * Puxa todas as abas de uma vez e joga na RAM do utils.gs
 * Isso impede que o getSheet_ faça chamadas lentas à API do Google repetidamente.
 */
function preloadSheetsCache_() {
  if (typeof getSS_ !== 'function') return; 
  var ss = getSS_();
  var sheets = ss.getSheets();
  
  if (typeof __UTILS_EXEC_CACHE__ !== 'undefined') {
    sheets.forEach(function(sh) {
      __UTILS_EXEC_CACHE__.sheetByName[norm_(sh.getName())] = sh;
    });
  }
}

function getUsuariosSheet_() {
  var nomes = ['USUARIOS', 'usuario', 'Usuario', 'usuarios'];
  var headerEsperado = ['usuario', 'senha', 'cargo', 'bloqueado'];
  
  var sh = safeSheet_(nomes);
  if (!sh) {
    sh = getSheet_('USUARIOS', headerEsperado);
  } else {
    garantirCabecalhoAba_(sh, headerEsperado);
  }
  return sh;
}

function getDadosSheet_() {
  var nomes = ['dados', 'DADOS'];
  var headerEsperado = ['nome', 'cpf', 'placa', 'placa_reboque', 'tipo_veiculo', 'transportador'];
  
  var sh = safeSheet_(nomes);
  if (!sh) {
    sh = getSheet_('dados', headerEsperado);
  } else {
    garantirCabecalhoAba_(sh, headerEsperado);
  }
  return sh;
}

function getModulosSistema_() {
  return [
    'TRANSFERENCIA_SAIDA',
    'TRANSFERENCIA_ENTRADA',
    'ENTREGA_SAIDA',
    'ENTREGA_ENTRADA',
    'INDUSTRIA_SAIDA',
    'INDUSTRIA_ENTRADA',
    'CAD_MOTORISTA',
    'CAD_INDUSTRIA',
    'CAD_USUARIO',
    'INVENTARIO',
    'PAINEL_ERROS',
    'MOV_DIARIAS',
    'RELATORIO',
    'REIMPRESSAO_TERMO',
    'PAINEL_ACESSOS',
    'CAD_FISCAL',
    'VALE_PALETE'
  ];
}

function permissaoInicialPorCargo_(cargo, modulo) {
  var mapa = {
    ADMIN: [
      'TRANSFERENCIA_SAIDA', 'TRANSFERENCIA_ENTRADA', 'ENTREGA_SAIDA', 'ENTREGA_ENTRADA',
      'INDUSTRIA_SAIDA', 'INDUSTRIA_ENTRADA', 'CAD_MOTORISTA', 'CAD_INDUSTRIA',
      'CAD_USUARIO', 'INVENTARIO', 'PAINEL_ERROS', 'MOV_DIARIAS', 'RELATORIO',
      'REIMPRESSAO_TERMO', 'PAINEL_ACESSOS', 'VALE_PALETE', 'CAD_FISCAL'
    ],
    EXPEDICAO: [
      'TRANSFERENCIA_SAIDA', 'ENTREGA_SAIDA', 'ENTREGA_ENTRADA', 'CAD_MOTORISTA',
      'MOV_DIARIAS', 'RELATORIO', 'REIMPRESSAO_TERMO'
    ],
    RM: [
      'TRANSFERENCIA_ENTRADA', 'INDUSTRIA_SAIDA', 'INDUSTRIA_ENTRADA', 'CAD_INDUSTRIA',
      'MOV_DIARIAS', 'RELATORIO'
    ],
    ESTOQUE: [
      'INVENTARIO', 'RELATORIO'
    ],
    GERENCIA: [
      'PAINEL_ERROS', 'MOV_DIARIAS', 'RELATORIO', 'REIMPRESSAO_TERMO'
    ]
  };

  return (mapa[String(cargo || '').toUpperCase()] || []).indexOf(modulo) !== -1;
}

function normalizarUsuarioPermissao_(valor) {
  return String(valor || '').trim().toUpperCase();
}

function garantirAbaPermissoes_() {
  var cabecalho = ['usuario', 'cargo'].concat(getModulosSistema_());
  return getSheet_('PERMISSOES_USUARIOS', cabecalho);
}

function limparPermissoesDuplicadas_() {
  var sh = garantirAbaPermissoes_();
  var lastRow = sh.getLastRow();
  var lastCol = Math.max(sh.getLastColumn(), 2);

  if (lastRow < 2) return;

  var dados = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var mapa = {};

  dados.forEach(function(linha) {
    var chave = normalizarUsuarioPermissao_(linha[0]);
    if (chave) mapa[chave] = linha;
  });

  var linhasParaManter = Object.keys(mapa).sort().map(function(chave) {
    var linha = mapa[chave].slice();
    linha[0] = String(linha[0] || '').trim();
    linha[1] = String(linha[1] || '').trim().toUpperCase();

    for (var i = 2; i < lastCol; i++) {
      linha[i] = linha[i] === true || String(linha[i]).toUpperCase() === 'TRUE';
    }
    return linha;
  });

  if (lastRow > 1) {
    sh.getRange(2, 1, lastRow - 1, lastCol).clearContent();
  }

  if (linhasParaManter.length > 0) {
    sh.getRange(2, 1, linhasParaManter.length, lastCol).setValues(linhasParaManter);
  }
}

function sincronizarPermissoesUsuarios_() {
  var shUsuarios = getUsuariosSheet_();
  var shPerm = garantirAbaPermissoes_();

  if (shUsuarios.getLastRow() < 2) return;

  limparPermissoesDuplicadas_();

  var usuarios = shUsuarios.getDataRange().getValues().slice(1);
  var existentes = shPerm.getDataRange().getValues().slice(1);
  var modulos = getModulosSistema_();

  var mapaExistentes = {};
  existentes.forEach(function(linha, idx) {
    var usuario = normalizarUsuarioPermissao_(linha[0]);
    if (usuario) {
      mapaExistentes[usuario] = { linha: idx + 2, dados: linha };
    }
  });

  usuarios.forEach(function(row) {
    var usuarioOriginal = String(row[0] || '').trim();
    var usuarioChave = normalizarUsuarioPermissao_(usuarioOriginal);
    var cargo = String(row[2] || '').trim().toUpperCase();

    if (!usuarioOriginal) return;

    var existente = mapaExistentes[usuarioChave];

    if (!existente) {
      var novaLinha = [usuarioOriginal, cargo];
      modulos.forEach(function(modulo) {
        novaLinha.push(permissaoInicialPorCargo_(cargo, modulo));
      });
      // Adição otimizada para logs
      shPerm.appendRow(novaLinha);
      return;
    }

    var precisaAtualizarInfoBase = existente.dados[0] !== usuarioOriginal || existente.dados[1] !== cargo;
    if (precisaAtualizarInfoBase) {
      shPerm.getRange(existente.linha, 1, 1, 2).setValues([[usuarioOriginal, cargo]]);
    }

    // Só reescreve as permissões que estiverem vazias para economizar tempo
    var atualizacoes = [];
    for (var i = 0; i < modulos.length; i++) {
      var valorAtual = existente.dados[i + 2];
      if (valorAtual === '' || valorAtual === null || valorAtual === undefined) {
         shPerm.getRange(existente.linha, i + 3).setValue(permissaoInicialPorCargo_(cargo, modulos[i]));
      }
    }
  });
}

/**
 * Valida abas usando o cache de RAM do utils.gs. Muito mais rápido.
 */
function garantirEstruturaSistema() {
  preloadSheetsCache_(); // A mágica da velocidade entra aqui
  
  getDadosSheet_();
  getUsuariosSheet_();

  getSheet_('CADASTRO_INDUSTRIAS', ['nome', 'cidade', 'estado', 'cnpj']);
  getSheet_('LOG_LOGIN', ['data_hora', 'usuario', 'email', 'tentativas', 'status']);
  getSheet_('LOG_BLOQUEIOS', ['data_hora', 'usuario', 'tipo', 'referencia', 'detalhe_1', 'detalhe_2', 'motivo']);
  getSheet_('HISTORICO', ['data_hora', 'tipo', 'movimento', 'referencia', 'responsavel', 'pbr', 'chep', 'chapatex', 'observacao']);

  getSheet_('ENTREGA_SAIDA', ['data_hora', 'motorista', 'ordem', 'pbr', 'chep', 'chapatex', 'observacao', 'usuario']);
  getSheet_('ENTREGA_ENTRADA', ['data_hora', 'motorista', 'ordem', 'pbr', 'chep', 'chapatex', 'usuario']);
  getSheet_('TRANSFERENCIA_SAIDA', ['data_hora', 'motorista', 'filial', 'nota', 'pbr', 'chep', 'chapatex', 'usuario']);
  getSheet_('TRANSFERENCIA_ENTRADA', ['data_hora', 'motorista', 'filial', 'nota', 'pbr', 'chep', 'chapatex', 'usuario']);
  getSheet_('INDUSTRIA_SAIDA', ['data_hora', 'industria', 'nota', 'pbr', 'chep', 'chapatex', 'usuario']);
  getSheet_('INDUSTRIA_ENTRADA', ['data_hora', 'industria', 'nota', 'pbr', 'chep', 'chapatex', 'usuario']);

  getSheet_('CADASTRO_FISCAIS', ['nome']);
  getSheet_('CONTROLE_VALES_PALETE', ['numero_serie', 'data_hora_geracao', 'fiscal', 'motorista', 'data_hora_vale', 'pbr', 'chep', 'chapatex', 'usuario']);

  var shEstoque = getSheet_('ESTOQUE_ATUAL', ['pbr', 'chep', 'chapatex']);
  if (shEstoque.getLastRow() < 2) {
    shEstoque.getRange(2, 1, 1, 3).setValues([[0, 0, 0]]);
  }

  getSheet_('CONTROLE_TERMOS', ['numero', 'data_hora', 'ordem']);

  garantirAbaPermissoes_();
  sincronizarPermissoesUsuarios_();

  return 'Estrutura validada com sucesso.';
}

/**
 * Reset manual: limpa as abas operacionais mantendo dados base.
 */
function resetarSistemaCompleto() {
  var abasParaLimpar = [
    { nome: 'CADASTRO_INDUSTRIAS', header: ['nome', 'cidade', 'estado', 'cnpj'] },
    { nome: 'LOG_LOGIN', header: ['data_hora', 'usuario', 'email', 'tentativas', 'status'] },
    { nome: 'LOG_BLOQUEIOS', header: ['data_hora', 'usuario', 'tipo', 'referencia', 'detalhe_1', 'detalhe_2', 'motivo'] },
    { nome: 'HISTORICO', header: ['data_hora', 'tipo', 'movimento', 'referencia', 'responsavel', 'pbr', 'chep', 'chapatex', 'observacao'] },
    { nome: 'ENTREGA_SAIDA', header: ['data_hora', 'motorista', 'ordem', 'pbr', 'chep', 'chapatex', 'observacao', 'usuario'] },
    { nome: 'ENTREGA_ENTRADA', header: ['data_hora', 'motorista', 'ordem', 'pbr', 'chep', 'chapatex', 'usuario'] },
    { nome: 'TRANSFERENCIA_SAIDA', header: ['data_hora', 'motorista', 'filial', 'nota', 'pbr', 'chep', 'chapatex', 'usuario'] },
    { nome: 'TRANSFERENCIA_ENTRADA', header: ['data_hora', 'motorista', 'filial', 'nota', 'pbr', 'chep', 'chapatex', 'usuario'] },
    { nome: 'INDUSTRIA_SAIDA', header: ['data_hora', 'industria', 'nota', 'pbr', 'chep', 'chapatex', 'usuario'] },
    { nome: 'INDUSTRIA_ENTRADA', header: ['data_hora', 'industria', 'nota', 'pbr', 'chep', 'chapatex', 'usuario'] },
    { nome: 'ESTOQUE_ATUAL', header: ['pbr', 'chep', 'chapatex'] },
    { nome: 'CONTROLE_TERMOS', header: ['numero', 'data_hora', 'ordem'] },
    { nome: 'PERMISSOES_USUARIOS', header: ['usuario', 'cargo'].concat(getModulosSistema_()) },
    { nome: 'CADASTRO_FISCAIS', header: ['nome'] },
    { nome: 'CONTROLE_VALES_PALETE', header: ['numero_serie', 'data_hora_geracao', 'fiscal', 'motorista', 'data_hora_vale', 'pbr', 'chep', 'chapatex', 'usuario'] }
  ];

  abasParaLimpar.forEach(function(item) {
    var sh = getSheet_(item.nome, item.header); // Usa a função segura do utils
    sh.clear();
    sh.getRange(1, 1, 1, item.header.length).setValues([item.header]);
    if (sh.getFrozenRows() !== 1) sh.setFrozenRows(1);

    if (item.nome === 'ESTOQUE_ATUAL') {
      sh.getRange(2, 1, 1, 3).setValues([[0, 0, 0]]);
    }
  });

  sincronizarPermissoesUsuarios_();

  return 'Reset completo executado com sucesso. Abas dados e usuários preservadas.';
}

function inicializarSistema() {
  return garantirEstruturaSistema();
}

function listarAbasSistema() {
  return getSS_().getSheets().map(function(sh) { return sh.getName(); });
}

/*************************************************
 * relatorios.gs
 * Relatórios avançados, trânsito, ranking e resumo
 * Otimizado: Busca reversa com short-circuit e ES5
 *************************************************/

function normalizarTextoFiltroRelatorio_(valor) {
  return typeof upper_ === 'function' ? upper_(valor) : String(valor || '').trim().toUpperCase();
}

function formatarDataHoraRelatorio_(data) {
  return typeof formatDateBr_ === 'function' ? formatDateBr_(data, 'dd/MM/yyyy HH:mm:ss') : Utilities.formatDate(data, Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm:ss');
}

function criarResumoVazioRelatorio_() {
  return {
    totalRegistros: 0,
    totalPbr: 0,
    totalChep: 0,
    totalChapatex: 0,
    totalEntradas: 0,
    totalSaidas: 0
  };
}

function getRelatorioPorPeriodo(dataInicial, dataFinal, tipo, movimento) {
  return getRelatorioAvancado({
    dataInicial: dataInicial,
    dataFinal: dataFinal,
    tipo: tipo || 'TODOS',
    movimento: movimento || 'TODOS',
    pallet: 'TODOS',
    responsavel: '',
    referencia: '',
    somenteComQuantidade: false
  });
}

function getPaletesEmMovimentacao_(inicio, fim) {
  var ss = typeof getSS_ === 'function' ? getSS_() : SpreadsheetApp.getActiveSpreadsheet();
  var shSaida = typeof getSheetByNameCached_ === 'function' ? getSheetByNameCached_('ENTREGA_SAIDA') : ss.getSheetByName('ENTREGA_SAIDA');
  var shEntrada = typeof getSheetByNameCached_ === 'function' ? getSheetByNameCached_('ENTREGA_ENTRADA') : ss.getSheetByName('ENTREGA_ENTRADA');
  var mapa = {};

  function garantirOrdem_(ordem, motorista) {
    if (!mapa[ordem]) {
      mapa[ordem] = {
        ordem: ordem, motorista: motorista || '', saidaPbr: 0, saidaChep: 0, saidaChapatex: 0, entradaPbr: 0, entradaChep: 0, entradaChapatex: 0
      };
    }
  }

  function processarAba_(sh, isSaida) {
    if (!sh || sh.getLastRow() < 2) return;
    
    // getDisplayValues evita erro de timezone em datas
    var dados = sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getDisplayValues();
    var inicioTs = inicio.getTime();
    var fimTs = fim.getTime();

    // Loop reverso: as datas mais recentes estão embaixo. 
    for (var i = dados.length - 1; i >= 0; i--) {
      var r = dados[i];
      var dataLinha = typeof parseDataFlexible_ === 'function' ? parseDataFlexible_(r[0]) : new Date(r[0]);
      
      if (!dataLinha) continue;
      var dataTs = dataLinha.getTime();
      
      if (dataTs < inicioTs) break; // Short-circuit: se achou data mais velha que o início, para de ler a planilha!
      if (dataTs > fimTs) continue;

      var motorista = typeof norm_ === 'function' ? norm_(r[1]) : String(r[1] || '').trim();
      var ordem = typeof norm_ === 'function' ? norm_(r[2]) : String(r[2] || '').trim();
      if (!ordem) continue;

      garantirOrdem_(ordem, motorista);

      if (!isSaida && !mapa[ordem].motorista) mapa[ordem].motorista = motorista;

      var pbr = typeof toNumber_ === 'function' ? toNumber_(r[3]) : Number(r[3] || 0);
      var chep = typeof toNumber_ === 'function' ? toNumber_(r[4]) : Number(r[4] || 0);
      var chapatex = typeof toNumber_ === 'function' ? toNumber_(r[5]) : Number(r[5] || 0);

      if (isSaida) {
        mapa[ordem].saidaPbr += pbr; mapa[ordem].saidaChep += chep; mapa[ordem].saidaChapatex += chapatex;
      } else {
        mapa[ordem].entradaPbr += pbr; mapa[ordem].entradaChep += chep; mapa[ordem].entradaChapatex += chapatex;
      }
    }
  }

  processarAba_(shSaida, true);
  processarAba_(shEntrada, false);

  var retorno = [];
  var ordens = Object.keys(mapa);
  for (var k = 0; k < ordens.length; k++) {
    var item = mapa[ordens[k]];
    var saldoPbr = item.saidaPbr - item.entradaPbr;
    var saldoChep = item.saidaChep - item.entradaChep;
    var saldoChapatex = item.saidaChapatex - item.entradaChapatex;

    if (saldoPbr > 0 || saldoChep > 0 || saldoChapatex > 0) {
      retorno.push({
        ordem: item.ordem, motorista: item.motorista, pbr: saldoPbr, chep: saldoChep, chapatex: saldoChapatex
      });
    }
  }

  return retorno.sort(function(a, b) { return String(a.ordem).localeCompare(String(b.ordem), 'pt-BR'); });
}

function getResumoPorFilial_(inicio, fim) {
  var ss = typeof getSS_ === 'function' ? getSS_() : SpreadsheetApp.getActiveSpreadsheet();
  var shSaida = typeof getSheetByNameCached_ === 'function' ? getSheetByNameCached_('TRANSFERENCIA_SAIDA') : ss.getSheetByName('TRANSFERENCIA_SAIDA');
  var shEntrada = typeof getSheetByNameCached_ === 'function' ? getSheetByNameCached_('TRANSFERENCIA_ENTRADA') : ss.getSheetByName('TRANSFERENCIA_ENTRADA');
  var mapa = {};

  function garantirFilial_(filial) {
    if (!mapa[filial]) {
      mapa[filial] = {
        filial: filial, totalSaidas: 0, totalEntradas: 0, pbrSaida: 0, chepSaida: 0, chapatexSaida: 0,
        pbrEntrada: 0, chepEntrada: 0, chapatexEntrada: 0, ultimaSaidaData: null, ultimaEntradaData: null
      };
    }
  }

  function processarAba_(sh, isSaida) {
    if (!sh || sh.getLastRow() < 2) return;
    
    var dados = sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getDisplayValues();
    var inicioTs = inicio.getTime();
    var fimTs = fim.getTime();

    // Loop reverso com short-circuit
    for (var i = dados.length - 1; i >= 0; i--) {
      var r = dados[i];
      var dataLinha = typeof parseDataFlexible_ === 'function' ? parseDataFlexible_(r[0]) : new Date(r[0]);
      
      if (!dataLinha) continue;
      var dataTs = dataLinha.getTime();
      
      if (dataTs < inicioTs) break;
      if (dataTs > fimTs) continue;

      var filial = typeof norm_ === 'function' ? norm_(r[2]) : String(r[2] || '').trim();
      if (!filial) continue;

      garantirFilial_(filial);

      var pbr = typeof toNumber_ === 'function' ? toNumber_(r[4]) : Number(r[4] || 0);
      var chep = typeof toNumber_ === 'function' ? toNumber_(r[5]) : Number(r[5] || 0);
      var chapatex = typeof toNumber_ === 'function' ? toNumber_(r[6]) : Number(r[6] || 0);

      if (isSaida) {
        mapa[filial].totalSaidas += 1; mapa[filial].pbrSaida += pbr; mapa[filial].chepSaida += chep; mapa[filial].chapatexSaida += chapatex;
        if (!mapa[filial].ultimaSaidaData || mapa[filial].ultimaSaidaData < dataLinha) mapa[filial].ultimaSaidaData = dataLinha;
      } else {
        mapa[filial].totalEntradas += 1; mapa[filial].pbrEntrada += pbr; mapa[filial].chepEntrada += chep; mapa[filial].chapatexEntrada += chapatex;
        if (!mapa[filial].ultimaEntradaData || mapa[filial].ultimaEntradaData < dataLinha) mapa[filial].ultimaEntradaData = dataLinha;
      }
    }
  }

  processarAba_(shSaida, true);
  processarAba_(shEntrada, false);

  var retorno = [];
  var filiais = Object.keys(mapa);
  for (var k = 0; k < filiais.length; k++) {
    var item = mapa[filiais[k]];
    retorno.push({
      filial: item.filial,
      ultimaSaida: item.ultimaSaidaData ? formatarDataHoraRelatorio_(item.ultimaSaidaData) : '-',
      ultimaEntrada: item.ultimaEntradaData ? formatarDataHoraRelatorio_(item.ultimaEntradaData) : '-',
      totalSaidas: item.totalSaidas, totalEntradas: item.totalEntradas,
      pbrSaldo: item.pbrSaida - item.pbrEntrada, chepSaldo: item.chepSaida - item.chepEntrada, chapatexSaldo: item.chapatexSaida - item.chapatexEntrada
    });
  }

  return retorno.sort(function(a, b) { return String(a.filial).localeCompare(String(b.filial), 'pt-BR'); });
}

function getRelatorioAvancado(filtros) {
  if (typeof inicializarSistema === 'function') inicializarSistema();

  var sh = typeof getSheetByNameCached_ === 'function' ? getSheetByNameCached_('HISTORICO') : SpreadsheetApp.getActiveSpreadsheet().getSheetByName('HISTORICO');

  var retornoVazio = { linhas: [], resumo: criarResumoVazioRelatorio_(), emMovimentacao: [], resumoMotorista: [], resumoFilial: [], ranking: [] };
  
  if (!sh || sh.getLastRow() < 2) return retornoVazio;

  filtros = filtros || {};

  var dataInicial = typeof norm_ === 'function' ? norm_(filtros.dataInicial) : String(filtros.dataInicial || '').trim();
  var dataFinal = typeof norm_ === 'function' ? norm_(filtros.dataFinal) : String(filtros.dataFinal || '').trim();
  var tipoFiltro = normalizarTextoFiltroRelatorio_(filtros.tipo || 'TODOS');
  var movimentoFiltro = normalizarTextoFiltroRelatorio_(filtros.movimento || 'TODOS');
  var palletFiltro = normalizarTextoFiltroRelatorio_(filtros.pallet || 'TODOS');
  var responsavelFiltro = normalizarTextoFiltroRelatorio_(filtros.responsavel || '');
  var referenciaFiltro = normalizarTextoFiltroRelatorio_(filtros.referencia || '');
  var somenteComQuantidade = Boolean(filtros.somenteComQuantidade);

  if (!dataInicial || !dataFinal) throw new Error('Informe data inicial e data final.');

  var inicio = new Date(dataInicial + 'T00:00:00');
  var fim = new Date(dataFinal + 'T23:59:59');

  if (isNaN(inicio.getTime()) || isNaN(fim.getTime())) throw new Error('Período inválido.');
  if (inicio.getTime() > fim.getTime()) throw new Error('A data inicial não pode ser maior que a final.');

  var inicioTs = inicio.getTime();
  var fimTs = fim.getTime();

  var dados = sh.getRange(2, 1, sh.getLastRow() - 1, 9).getDisplayValues();
  var linhas = [];
  var resumo = criarResumoVazioRelatorio_();
  var resumoMotoristaMap = {};
  var rankingMap = {};

  // Loop reverso com short-circuit para relatórios muito rápidos
  for (var i = dados.length - 1; i >= 0; i--) {
    var r = dados[i];
    var dataLinha = typeof parseDataFlexible_ === 'function' ? parseDataFlexible_(r[0]) : new Date(r[0]);
    if (!dataLinha) continue;

    var dataTs = dataLinha.getTime();
    if (dataTs < inicioTs) break; // Chegou no limite da dataInicial! Para de ler.
    if (dataTs > fimTs) continue;

    var tipo = normalizarTextoFiltroRelatorio_(r[1]);
    var movimento = normalizarTextoFiltroRelatorio_(r[2]);
    var referencia = typeof norm_ === 'function' ? norm_(r[3]) : String(r[3] || '').trim();
    var responsavel = typeof norm_ === 'function' ? norm_(r[4]) : String(r[4] || '').trim();
    var pbr = typeof toNumber_ === 'function' ? toNumber_(r[5]) : Number(r[5] || 0);
    var chep = typeof toNumber_ === 'function' ? toNumber_(r[6]) : Number(r[6] || 0);
    var chapatex = typeof toNumber_ === 'function' ? toNumber_(r[7]) : Number(r[7] || 0);
    var observacao = typeof norm_ === 'function' ? norm_(r[8]) : String(r[8] || '').trim();

    if (tipoFiltro !== 'TODOS' && tipo !== tipoFiltro) continue;
    if (movimentoFiltro !== 'TODOS' && movimento !== movimentoFiltro) continue;
    if (responsavelFiltro && normalizarTextoFiltroRelatorio_(responsavel).indexOf(responsavelFiltro) === -1) continue;
    if (referenciaFiltro && normalizarTextoFiltroRelatorio_(referencia).indexOf(referenciaFiltro) === -1) continue;

    if (somenteComQuantidade && pbr === 0 && chep === 0 && chapatex === 0) continue;
    if (palletFiltro === 'PBR' && pbr <= 0) continue;
    if (palletFiltro === 'CHEP' && chep <= 0) continue;
    if (palletFiltro === 'CHAPATEX' && chapatex <= 0) continue;

    linhas.push({
      ts: dataTs, dataHora: formatarDataHoraRelatorio_(dataLinha), tipo: r[1], movimento: r[2],
      referencia: referencia, responsavel: responsavel, pbr: pbr, chep: chep, chapatex: chapatex, observacao: observacao
    });

    resumo.totalRegistros += 1;
    resumo.totalPbr += pbr; resumo.totalChep += chep; resumo.totalChapatex += chapatex;

    if (movimento === 'ENTRADA') resumo.totalEntradas += 1;
    if (movimento === 'SAIDA') resumo.totalSaidas += 1;

    var chaveResponsavel = responsavel || 'NÃO INFORMADO';

    if (!resumoMotoristaMap[chaveResponsavel]) {
      resumoMotoristaMap[chaveResponsavel] = { motorista: chaveResponsavel, registros: 0, entradas: 0, saidas: 0, pbr: 0, chep: 0, chapatex: 0 };
    }
    resumoMotoristaMap[chaveResponsavel].registros += 1;
    resumoMotoristaMap[chaveResponsavel].pbr += pbr;
    resumoMotoristaMap[chaveResponsavel].chep += chep;
    resumoMotoristaMap[chaveResponsavel].chapatex += chapatex;
    if (movimento === 'ENTRADA') resumoMotoristaMap[chaveResponsavel].entradas += 1;
    if (movimento === 'SAIDA') resumoMotoristaMap[chaveResponsavel].saidas += 1;

    if (!rankingMap[chaveResponsavel]) {
      rankingMap[chaveResponsavel] = { responsavel: chaveResponsavel, registros: 0, pbr: 0, chep: 0, chapatex: 0 };
    }
    rankingMap[chaveResponsavel].registros += 1;
    rankingMap[chaveResponsavel].pbr += pbr;
    rankingMap[chaveResponsavel].chep += chep;
    rankingMap[chaveResponsavel].chapatex += chapatex;
  }

  // Não precisa de sort nas linhas porque já lemos de trás pra frente cronologicamente
  
  var resumoMotoristaArr = Object.keys(resumoMotoristaMap).map(function(k) { return resumoMotoristaMap[k]; });
  resumoMotoristaArr.sort(function(a, b) {
    if (b.registros !== a.registros) return b.registros - a.registros;
    return String(a.motorista).localeCompare(String(b.motorista), 'pt-BR');
  });

  var rankingArr = Object.keys(rankingMap).map(function(k) { return rankingMap[k]; });
  rankingArr.sort(function(a, b) {
    if (b.registros !== a.registros) return b.registros - a.registros;
    return String(a.responsavel).localeCompare(String(b.responsavel), 'pt-BR');
  });

  return {
    linhas: linhas, // Mapeamento já feito na inclusão
    resumo: resumo,
    emMovimentacao: getPaletesEmMovimentacao_(inicio, fim),
    resumoMotorista: resumoMotoristaArr,
    resumoFilial: getResumoPorFilial_(inicio, fim),
    ranking: rankingArr
  };
}

/*************************************************
 * acessos.gs
 * Controle de permissões por usuário
 * Otimizado: Gravação em lote (Batch Write) e Bypass de Sync
 *************************************************/

function listarPermissoesUsuarios() {
  if (typeof inicializarSistema === 'function') inicializarSistema();
  
  // Usa a versão em cache de 2 minutos do Auth.gs para não travar a tela
  if (typeof garantirPermissoesSincronizadas_ === 'function') {
    garantirPermissoesSincronizadas_();
  } else if (typeof sincronizarPermissoesUsuarios_ === 'function') {
    sincronizarPermissoesUsuarios_();
  }

  var sh = typeof garantirAbaPermissoes_ === 'function' ? garantirAbaPermissoes_() : null;
  if (!sh) return [];

  var data = sh.getDataRange().getValues();
  if (data.length < 2) return [];

  var cabecalho = data[0];
  var mapa = {};

  for (var i = 1; i < data.length; i++) {
    var row = data[i];
    var usuario = typeof norm_ === 'function' ? norm_(row[0]) : String(row[0] || '').trim();
    var chave = typeof normalizarUsuarioPermissao_ === 'function' ? normalizarUsuarioPermissao_(usuario) : usuario.toUpperCase();
    
    if (!chave) continue;

    var item = {
      usuario: usuario,
      cargo: typeof upper_ === 'function' ? upper_(row[1]) : String(row[1] || '').trim().toUpperCase()
    };

    for (var j = 2; j < cabecalho.length; j++) {
      item[cabecalho[j]] = row[j] === true || String(row[j]).toUpperCase() === 'TRUE';
    }

    mapa[chave] = item;
  }

  return Object.keys(mapa)
    .sort(function(a, b) { return a.localeCompare(b, 'pt-BR'); })
    .map(function(chave) { return mapa[chave]; });
}

function getPermissoesUsuario(usuario) {
  usuario = typeof norm_ === 'function' ? norm_(usuario) : String(usuario || '').trim();
  if (!usuario) return [];

  if (typeof inicializarSistema === 'function') inicializarSistema();
  
  if (typeof garantirPermissoesSincronizadas_ === 'function') {
    garantirPermissoesSincronizadas_();
  } else if (typeof sincronizarPermissoesUsuarios_ === 'function') {
    sincronizarPermissoesUsuarios_();
  }

  var sh = typeof garantirAbaPermissoes_ === 'function' ? garantirAbaPermissoes_() : null;
  if (!sh) return [];

  var data = sh.getDataRange().getValues();
  if (data.length < 2) return [];

  var cabecalho = data[0];
  var usuarioChave = typeof normalizarUsuarioPermissao_ === 'function' ? normalizarUsuarioPermissao_(usuario) : usuario.toUpperCase();

  var linha = null;
  for (var i = 1; i < data.length; i++) {
    var rowKey = typeof normalizarUsuarioPermissao_ === 'function' ? normalizarUsuarioPermissao_(data[i][0]) : String(data[i][0] || '').trim().toUpperCase();
    if (rowKey === usuarioChave) {
      linha = data[i];
      break;
    }
  }

  if (!linha) return [];

  var permissoes = [];
  for (var k = 2; k < cabecalho.length; k++) {
    permissoes.push({
      modulo: cabecalho[k],
      ativo: linha[k] === true || String(linha[k]).toUpperCase() === 'TRUE'
    });
  }

  return permissoes;
}

function salvarPermissoesUsuario(usuario, permissoesObj) {
  usuario = typeof norm_ === 'function' ? norm_(usuario) : String(usuario || '').trim();

  if (!usuario) throw new Error('Usuário não informado.');
  if (!permissoesObj || typeof permissoesObj !== 'object') throw new Error('Objeto de permissões inválido.');

  if (typeof inicializarSistema === 'function') inicializarSistema();
  
  if (typeof garantirPermissoesSincronizadas_ === 'function') {
    garantirPermissoesSincronizadas_();
  } else if (typeof sincronizarPermissoesUsuarios_ === 'function') {
    sincronizarPermissoesUsuarios_();
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Sistema de permissões ocupado. Tente novamente em instantes.');
  }

  try {
    var sh = typeof garantirAbaPermissoes_ === 'function' ? garantirAbaPermissoes_() : null;
    if (!sh) throw new Error('Aba de permissões não encontrada.');

    var data = sh.getDataRange().getValues();
    if (data.length < 2) throw new Error('Nenhuma permissão encontrada.');

    var cabecalho = data[0];
    var usuarioChave = typeof normalizarUsuarioPermissao_ === 'function' ? normalizarUsuarioPermissao_(usuario) : usuario.toUpperCase();

    var linhaIndex = -1;
    for (var i = 1; i < data.length; i++) {
      var rowKey = typeof normalizarUsuarioPermissao_ === 'function' ? normalizarUsuarioPermissao_(data[i][0]) : String(data[i][0] || '').trim().toUpperCase();
      if (rowKey === usuarioChave) {
        linhaIndex = i;
        break;
      }
    }

    if (linhaIndex === -1) throw new Error('Usuário não encontrado na aba de permissões.');

    // Monta o array da linha para gravar tudo DE UMA VEZ SÓ, economizando segundos valiosos
    var valoresPermissoes = [];
    for (var col = 2; col < cabecalho.length; col++) {
      var modulo = cabecalho[col];
      // Se a chave veio no objeto, usamos o novo valor. Senão, mantemos o que estava na planilha.
      var valorBooleano = permissoesObj.hasOwnProperty(modulo) ? Boolean(permissoesObj[modulo]) : data[linhaIndex][col];
      valoresPermissoes.push(valorBooleano);
    }

    // Grava as permissões a partir da 3ª coluna (C)
    sh.getRange(linhaIndex + 1, 3, 1, valoresPermissoes.length).setValues([valoresPermissoes]);

    // Invalida o cache de segurança no Auth.gs para que a tela Home atualize imediatamente os atalhos
    try { CacheService.getScriptCache().remove('auth_permissoes_sync_v1'); } catch (e) {}

    return 'Permissões atualizadas com sucesso.';
  } finally {
    try { lock.releaseLock(); } catch(e){}
  }
}

function inicializarPermissoesUsuarios() {
  if (typeof inicializarSistema === 'function') inicializarSistema();
  if (typeof sincronizarPermissoesUsuarios_ === 'function') sincronizarPermissoesUsuarios_();
  return 'Permissões inicializadas com sucesso.';
}

/*************************************************
 * historico.gs
 * Histórico diário e leitura de datas
 * Otimizado: Busca Reversa e Leitura Rápida
 *************************************************/

function parseDataFlexible_(valor) {
  if (!valor) return null;

  if (Object.prototype.toString.call(valor) === '[object Date]' && !isNaN(valor.getTime())) {
    return valor;
  }

  var str = String(valor).trim();
  var m = str.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  
  if (m) {
    return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0));
  }

  var d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

function getHistoricoHomeCacheKey_() {
  return 'historico_home_por_tipo_v2';
}

function invalidarCacheHistoricoHome_() {
  try { CacheService.getScriptCache().remove(getHistoricoHomeCacheKey_()); } catch (e) {}
}

function getHistoricoHomePorTipo(forceRefresh) {
  if (typeof inicializarSistema === 'function') inicializarSistema();

  var cache = CacheService.getScriptCache();
  var cacheKey = getHistoricoHomeCacheKey_();

  if (!forceRefresh) {
    try {
      var cached = cache.get(cacheKey);
      if (cached) return JSON.parse(cached);
    } catch (e) {}
  }

  var tz = typeof getTimeZone_ === 'function' ? getTimeZone_() : Session.getScriptTimeZone();
  var hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  var hojeTs = hoje.getTime();

  var fontes = [
    {
      aba: 'ENTREGA_SAIDA', tipo: 'entrega', movimento: 'Saída', totalColunas: 8,
      mapear: function(r) { return { responsavel: r[1], referencia: r[2], pbr: r[3], chep: r[4], chapatex: r[5] }; }
    },
    {
      aba: 'ENTREGA_ENTRADA', tipo: 'entrega', movimento: 'Entrada', totalColunas: 7,
      mapear: function(r) { return { responsavel: r[1], referencia: r[2], pbr: r[3], chep: r[4], chapatex: r[5] }; }
    },
    {
      aba: 'TRANSFERENCIA_SAIDA', tipo: 'transferencia', movimento: 'Saída', totalColunas: 8,
      mapear: function(r) { return { responsavel: r[1], referencia: 'NF ' + r[3] + ' / Filial ' + r[2], pbr: r[4], chep: r[5], chapatex: r[6] }; }
    },
    {
      aba: 'TRANSFERENCIA_ENTRADA', tipo: 'transferencia', movimento: 'Entrada', totalColunas: 8,
      mapear: function(r) { return { responsavel: r[1], referencia: 'NF ' + r[3] + ' / Filial ' + r[2], pbr: r[4], chep: r[5], chapatex: r[6] }; }
    }
  ];

  var retorno = { entrega: [], transferencia: [] };

  for (var f = 0; f < fontes.length; f++) {
    var fonte = fontes[f];
    var sh = typeof getSheetByNameCached_ === 'function' ? getSheetByNameCached_(fonte.aba) : SpreadsheetApp.getActiveSpreadsheet().getSheetByName(fonte.aba);
    
    if (!sh) continue;

    var lastRow = sh.getLastRow();
    if (lastRow < 2) continue;

    // getDisplayValues ignora formatação complexa de data que possa quebrar o parser
    var linhas = sh.getRange(2, 1, lastRow - 1, fonte.totalColunas).getDisplayValues();

    // Loop reverso: para assim que achar uma data anterior a hoje
    for (var i = linhas.length - 1; i >= 0; i--) {
      var r = linhas[i];
      if (!r || !r[0]) continue;

      var dataLinha = parseDataFlexible_(r[0]);
      if (!dataLinha) continue;

      var dataComparacao = new Date(dataLinha.getTime());
      dataComparacao.setHours(0, 0, 0, 0);
      var linhaTs = dataComparacao.getTime();

      if (linhaTs < hojeTs) break; // Sai do loop, não precisa ler os dias anteriores
      if (linhaTs !== hojeTs) continue;

      var item = fonte.mapear(r);
      var responsavel = typeof norm_ === 'function' ? norm_(item.responsavel) : String(item.responsavel || '').trim();
      var referencia = typeof norm_ === 'function' ? norm_(item.referencia) : String(item.referencia || '').trim();

      retorno[fonte.tipo].push({
        hora: Utilities.formatDate(dataLinha, tz, 'HH:mm'),
        movimento: fonte.movimento,
        responsavel: responsavel,
        referencia: referencia,
        pbr: typeof toNumber_ === 'function' ? toNumber_(item.pbr) : Number(item.pbr || 0),
        chep: typeof toNumber_ === 'function' ? toNumber_(item.chep) : Number(item.chep || 0),
        chapatex: typeof toNumber_ === 'function' ? toNumber_(item.chapatex) : Number(item.chapatex || 0),
        _ts: dataLinha.getTime() // propriedade temporária para sort
      });
    }
  }

  retorno.entrega.sort(function(a, b) { return a._ts - b._ts; });
  retorno.transferencia.sort(function(a, b) { return a._ts - b._ts; });

  // Limpeza da propriedade temporária
  for(var j=0; j < retorno.entrega.length; j++) delete retorno.entrega[j]._ts;
  for(var k=0; k < retorno.transferencia.length; k++) delete retorno.transferencia[k]._ts;

  try { cache.put(cacheKey, JSON.stringify(retorno), 60); } catch (e) {}

  return retorno;
}

/*************************************************
 * Reset.gs
 * Reset seguro do sistema preservando abas-base
 * Otimizado: Destruição de Cache Fantasma e Lock Máximo
 *************************************************/

function resetarSistemaCompleto() {
  var lock = LockService.getScriptLock();
  
  // Exige o lock absoluto para evitar que o sistema seja resetado enquanto alguém lança
  if (!lock.tryLock(30000)) {
    throw new Error('O sistema está em uso no momento. Aguarde alguns segundos e tente o reset novamente.');
  }

  try {
    var ss = typeof getSS_ === 'function' ? getSS_() : SpreadsheetApp.getActiveSpreadsheet();
    var abas = ss.getSheets();

    // Protege também as variações de nome e a aba de configuração do agente
    var abasPreservadas = {
      'dados': true,
      'DADOS': true,
      'USUARIOS': true,
      'usuario': true,
      'usuarios': true,
      'Usuario': true,
      'AGENTE_CONFIG': true 
    };

    for (var i = 0; i < abas.length; i++) {
      var sh = abas[i];
      var nome = sh.getName();

      if (!abasPreservadas[nome] && abas.length > 1) { // Só apaga se não for protegida e se não for a última aba do arquivo
        ss.deleteSheet(sh);
      }
    }

    var shDados = typeof safeSheet_ === 'function' ? safeSheet_(['dados', 'DADOS']) : ss.getSheetByName('dados');
    if (shDados && typeof garantirCabecalhoAba_ === 'function') {
      garantirCabecalhoAba_(shDados, ['nome', 'cpf', 'placa', 'placa_reboque', 'tipo_veiculo', 'transportador']);
    }

    var shUsuarios = typeof safeSheet_ === 'function' ? safeSheet_(['USUARIOS', 'usuario', 'Usuario', 'usuarios']) : ss.getSheetByName('USUARIOS');
    if (shUsuarios && typeof garantirCabecalhoAba_ === 'function') {
      garantirCabecalhoAba_(shUsuarios, ['usuario', 'senha', 'cargo', 'bloqueado']);
    }

    // Reconstrói a estrutura vazia
    if (typeof inicializarSistema === 'function') {
      inicializarSistema();
    }

    // BOMBÁ DE CACHE: Apaga a memória RAM para ninguém salvar lançamento em cima de saldo fantasma
    var cache = CacheService.getScriptCache();
    var chavesParaDeletar = [
      'api_dropdown_motoristas_v2', 'api_dropdown_industrias_v2', 'api_motoristas_completos_v2',
      'api_industrias_completas_v2', 'api_resumo_bloqueios_v2', 'api_fiscais_completos_v2',
      'api_dropdown_fiscais_v2', 'api_bootstrap_inicial_v2', 'api_system_ready_v2',
      'estoque_atual_v2', 'historico_home_por_tipo_v2', 'controle_sync_recent_ids_v3',
      'auth_usuarios_v1', 'auth_permissoes_sync_v1', 'agente_config_cache_v1'
    ];
    
    try { cache.removeAll(chavesParaDeletar); } catch(e) {}
    
    if (typeof limparCacheApi_ === 'function') limparCacheApi_();

    return 'Sistema recriado com sucesso, preservando as abas base e limpando caches operacionais.';
  } finally {
    try { lock.releaseLock(); } catch(e) {}
  }
}

/*************************************************
 * Agente.gs 3.1
 * Tutorial guiado com foco visual e primeiro acesso
 * Otimizado: Cache de Configuração e Bypass de Sync Pesado
 *************************************************/

var AGENTE_CONFIG_CACHE_KEY_ = 'agente_config_cache_v1';
var AGENTE_CONFIG_CACHE_TTL_ = 600; // 10 minutos

function getAbaAgenteViews_() {
  var sh = typeof getSheet_ === 'function' ? getSheet_('AGENTE_VIEWS', ['usuario', 'modulo', 'versao', 'visto_em', 'origem']) : null;
  if (sh && sh.getFrozenRows() !== 1) sh.setFrozenRows(1);
  return sh;
}

function getAbaAgenteConfig_() {
  var sh = typeof getSheet_ === 'function' ? getSheet_('AGENTE_CONFIG', ['chave', 'valor']) : null;
  if (!sh) return null;
  
  if (sh.getFrozenRows() !== 1) sh.setFrozenRows(1);

  if (sh.getLastRow() < 2) {
    if (typeof appendRows_ === 'function') {
      appendRows_(sh, [
        ['AGENTE_VERSAO_ATUAL', '3.1.0'],
        ['AGENTE_ATIVO', 'TRUE'],
        ['AGENTE_MODO', 'TUTORIAL']
      ]);
    } else {
      sh.appendRow(['AGENTE_VERSAO_ATUAL', '3.1.0']);
      sh.appendRow(['AGENTE_ATIVO', 'TRUE']);
      sh.appendRow(['AGENTE_MODO', 'TUTORIAL']);
    }
  }
  return sh;
}

function limparCacheConfigAgente_() {
  try { CacheService.getScriptCache().remove(AGENTE_CONFIG_CACHE_KEY_); } catch(e) {}
}

/**
 * Lê configurações de uma vez e guarda no Cache para não pesar a planilha
 */
function getAgenteConfigCached_() {
  var cache = CacheService.getScriptCache();
  try {
    var cached = cache.get(AGENTE_CONFIG_CACHE_KEY_);
    if (cached) return JSON.parse(cached);
  } catch(e) {}

  var sh = getAbaAgenteConfig_();
  var dados = sh ? sh.getDataRange().getValues() : [];
  var config = { versao: '3.1.0', ativo: true, modo: 'TUTORIAL' };

  for (var i = 1; i < dados.length; i++) {
    var chave = typeof upper_ === 'function' ? upper_(dados[i][0]) : String(dados[i][0] || '').trim().toUpperCase();
    var valor = String(dados[i][1] || '').trim();
    
    if (chave === 'AGENTE_VERSAO_ATUAL') config.versao = valor || '3.1.0';
    if (chave === 'AGENTE_ATIVO') config.ativo = valor.toUpperCase() !== 'FALSE';
    if (chave === 'AGENTE_MODO') config.modo = valor.toUpperCase() || 'TUTORIAL';
  }

  try { cache.put(AGENTE_CONFIG_CACHE_KEY_, JSON.stringify(config), AGENTE_CONFIG_CACHE_TTL_); } catch(e) {}
  return config;
}

function garantirChaveAgenteConfig_(chave, valorPadrao) {
  var sh = getAbaAgenteConfig_();
  var dados = sh.getDataRange().getValues();
  var chaveRef = typeof upper_ === 'function' ? upper_(chave) : String(chave).trim().toUpperCase();

  for (var i = 1; i < dados.length; i++) {
    if (String(dados[i][0]).trim().toUpperCase() === chaveRef) return;
  }
  sh.appendRow([chave, valorPadrao]);
  limparCacheConfigAgente_();
}

function getAgenteVersaoAtual_() { return getAgenteConfigCached_().versao; }
function getAgenteAtivo_() { return getAgenteConfigCached_().ativo; }
function getAgenteModo_() { return getAgenteConfigCached_().modo; }

function setAgenteVersaoAtual_(versao) {
  versao = typeof norm_ === 'function' ? norm_(versao) : String(versao || '').trim() || '3.1.0';
  var sh = getAbaAgenteConfig_();
  var dados = sh.getDataRange().getValues();

  for (var i = 1; i < dados.length; i++) {
    if (String(dados[i][0]).trim().toUpperCase() === 'AGENTE_VERSAO_ATUAL') {
      sh.getRange(i + 1, 2).setValue(versao);
      limparCacheConfigAgente_();
      return 'Versão do agente atualizada com sucesso.';
    }
  }

  sh.appendRow(['AGENTE_VERSAO_ATUAL', versao]);
  limparCacheConfigAgente_();
  return 'Versão do agente criada com sucesso.';
}

function setAgenteAtivo_(ativo) {
  var valor = String(Boolean(ativo)).toUpperCase();
  var sh = getAbaAgenteConfig_();
  var dados = sh.getDataRange().getValues();

  for (var i = 1; i < dados.length; i++) {
    if (String(dados[i][0]).trim().toUpperCase() === 'AGENTE_ATIVO') {
      sh.getRange(i + 1, 2).setValue(valor);
      limparCacheConfigAgente_();
      return 'Agente atualizado com sucesso.';
    }
  }

  sh.appendRow(['AGENTE_ATIVO', valor]);
  limparCacheConfigAgente_();
  return 'Agente criado com sucesso.';
}

function setAgenteModo_(modo) {
  modo = typeof upper_ === 'function' ? upper_(modo) : String(modo || '').trim().toUpperCase() || 'TUTORIAL';
  if (modo !== 'TUTORIAL' && modo !== 'NOVIDADES' && modo !== 'DUVIDAS') {
    throw new Error('Modo do agente inválido. Use TUTORIAL, NOVIDADES ou DUVIDAS.');
  }

  var sh = getAbaAgenteConfig_();
  var dados = sh.getDataRange().getValues();

  for (var i = 1; i < dados.length; i++) {
    if (String(dados[i][0]).trim().toUpperCase() === 'AGENTE_MODO') {
      sh.getRange(i + 1, 2).setValue(modo);
      limparCacheConfigAgente_();
      return 'Modo do agente atualizado com sucesso.';
    }
  }

  sh.appendRow(['AGENTE_MODO', modo]);
  limparCacheConfigAgente_();
  return 'Modo do agente criado com sucesso.';
}

function getConfigAgentePublica() {
  return getAgenteConfigCached_();
}

function getCatalogoTutorialSistema_() {
  var versao = getAgenteVersaoAtual_();

  return [
    {
      modulo: 'HOME', titulo: 'Visão geral do sistema', versao: versao, ordem: 0,
      passos: [
        { id: 'HOME_1', focoId: 'secaoMenuRapido', texto: 'Aqui fica o menu rápido com os grupos principais do sistema.', autoExecutar: false },
        { id: 'HOME_2', focoId: 'btnGrupo_movimentacoes', texto: 'Este botão mostra as rotinas de movimentações operacionais.', autoExecutar: false },
        { id: 'HOME_3', focoId: 'painel_movimentacoes', texto: 'Aqui aparecem os atalhos das movimentações, como transferências, entregas e indústria.', autoExecutar: false },
        { id: 'HOME_4', acaoCliente: 'abrirGrupoHomeCadastros', esperarElementoId: 'painel_cadastros', focoId: 'painel_cadastros', texto: 'Agora mostrei a área de cadastros, usada para base operacional.', autoExecutar: true },
        { id: 'HOME_5', acaoCliente: 'abrirGrupoHomeControle', esperarElementoId: 'painel_controle', focoId: 'painel_controle', texto: 'Aqui ficam os recursos de controle, gestão, relatórios e acessos.', autoExecutar: true },
        { id: 'HOME_6', focoId: 'btnNovidades', texto: 'Neste sino você pode abrir novamente o assistente sempre que quiser.', autoExecutar: false }
      ]
    },
    {
      modulo: 'TRANSFERENCIA_SAIDA', titulo: 'Transferência - Saída', versao: versao, ordem: 1,
      passos: [
        { id: 'TRANSFERENCIA_SAIDA_1', focoId: 'btnTransferenciaSaida', texto: 'Este atalho abre a rotina de Transferência de Saída.', autoExecutar: false },
        { id: 'TRANSFERENCIA_SAIDA_2', acaoCliente: 'abrirPaginaTransferenciaSaida', esperarElementoId: 'formTransferenciaSaida', focoId: 'formTransferenciaSaida', texto: 'Agora a tela de Transferência de Saída foi aberta dentro do sistema.', autoExecutar: true },
        { id: 'TRANSFERENCIA_SAIDA_3', focoId: 'campoMotoristaTransferenciaSaida', texto: 'Aqui você informa o motorista responsável pela saída.', autoExecutar: false },
        { id: 'TRANSFERENCIA_SAIDA_4', focoId: 'campoFilialTransferenciaSaida', texto: 'Aqui você informa a filial de destino.', autoExecutar: false },
        { id: 'TRANSFERENCIA_SAIDA_5', focoId: 'campoNotaTransferenciaSaida', texto: 'Aqui você informa a nota fiscal da transferência.', autoExecutar: false },
        { id: 'TRANSFERENCIA_SAIDA_6', focoId: 'btnSalvarTransferenciaSaida', texto: 'Depois do preenchimento, clique aqui para concluir o lançamento.', autoExecutar: false }
      ]
    },
    {
      modulo: 'TRANSFERENCIA_ENTRADA', titulo: 'Transferência - Entrada', versao: versao, ordem: 2,
      passos: [
        { id: 'TRANSFERENCIA_ENTRADA_1', focoId: 'btnTransferenciaEntrada', texto: 'Este atalho abre a rotina de Transferência de Entrada.', autoExecutar: false },
        { id: 'TRANSFERENCIA_ENTRADA_2', acaoCliente: 'abrirPaginaTransferenciaEntrada', esperarElementoId: 'formTransferenciaEntrada', focoId: 'formTransferenciaEntrada', texto: 'Agora a tela de Transferência de Entrada foi aberta.', autoExecutar: true },
        { id: 'TRANSFERENCIA_ENTRADA_3', focoId: 'campoMotoristaTransferenciaEntrada', texto: 'Aqui você informa o motorista relacionado ao recebimento.', autoExecutar: false },
        { id: 'TRANSFERENCIA_ENTRADA_4', focoId: 'campoFilialTransferenciaEntrada', texto: 'Aqui você informa a filial de origem.', autoExecutar: false },
        { id: 'TRANSFERENCIA_ENTRADA_5', focoId: 'campoNotaTransferenciaEntrada', texto: 'Aqui você informa a nota fiscal da entrada.', autoExecutar: false },
        { id: 'TRANSFERENCIA_ENTRADA_6', focoId: 'btnSalvarTransferenciaEntrada', texto: 'Depois do preenchimento, clique aqui para registrar a entrada.', autoExecutar: false }
      ]
    },
    {
      modulo: 'ENTREGA_SAIDA', titulo: 'Entrega - Saída', versao: versao, ordem: 3,
      passos: [
        { id: 'ENTREGA_SAIDA_1', focoId: 'btnEntregaSaida', texto: 'Este atalho abre a rotina de Entrega de Saída.', autoExecutar: false },
        { id: 'ENTREGA_SAIDA_2', acaoCliente: 'abrirPaginaEntregaSaida', esperarElementoId: 'formEntregaSaida', focoId: 'formEntregaSaida', texto: 'Agora a tela de Entrega de Saída foi aberta para preenchimento.', autoExecutar: true },
        { id: 'ENTREGA_SAIDA_3', focoId: 'campoMotoristaEntregaSaida', texto: 'Aqui você informa o motorista responsável pela entrega.', autoExecutar: false },
        { id: 'ENTREGA_SAIDA_4', focoId: 'campoOrdemEntregaSaida', texto: 'Aqui você informa a ordem de entrega.', autoExecutar: false },
        { id: 'ENTREGA_SAIDA_5', focoId: 'btnSalvarEntregaSaida', texto: 'Depois, clique aqui para salvar e gerar o termo.', autoExecutar: false }
      ]
    },
    {
      modulo: 'ENTREGA_ENTRADA', titulo: 'Entrega - Entrada', versao: versao, ordem: 4,
      passos: [
        { id: 'ENTREGA_ENTRADA_1', focoId: 'btnEntregaEntrada', texto: 'Este atalho abre a rotina de devolução da entrega.', autoExecutar: false },
        { id: 'ENTREGA_ENTRADA_2', acaoCliente: 'abrirPaginaEntregaEntrada', esperarElementoId: 'formEntregaEntrada', focoId: 'formEntregaEntrada', texto: 'Agora a tela de Entrega de Entrada foi aberta.', autoExecutar: true },
        { id: 'ENTREGA_ENTRADA_3', focoId: 'campoOrdemEntregaEntrada', texto: 'Aqui você informa a ordem usada na devolução.', autoExecutar: false },
        { id: 'ENTREGA_ENTRADA_4', focoId: 'btnSalvarEntregaEntrada', texto: 'Depois, clique aqui para confirmar a entrada.', autoExecutar: false }
      ]
    },
    {
      modulo: 'INDUSTRIA_SAIDA', titulo: 'Indústria - Saída', versao: versao, ordem: 5,
      passos: [
        { id: 'INDUSTRIA_SAIDA_1', focoId: 'btnIndustriaSaida', texto: 'Este atalho abre a rotina de envio para indústria.', autoExecutar: false },
        { id: 'INDUSTRIA_SAIDA_2', acaoCliente: 'abrirPaginaIndustriaSaida', esperarElementoId: 'formIndustriaSaida', focoId: 'formIndustriaSaida', texto: 'Agora a tela de Indústria - Saída foi aberta.', autoExecutar: true },
        { id: 'INDUSTRIA_SAIDA_3', focoId: 'campoIndustriaSaida', texto: 'Aqui você informa a indústria de destino.', autoExecutar: false },
        { id: 'INDUSTRIA_SAIDA_4', focoId: 'campoNotaIndustriaSaida', texto: 'Aqui você informa a nota fiscal da saída.', autoExecutar: false },
        { id: 'INDUSTRIA_SAIDA_5', focoId: 'btnSalvarIndustriaSaida', texto: 'Depois, clique aqui para concluir a operação.', autoExecutar: false }
      ]
    },
    {
      modulo: 'INDUSTRIA_ENTRADA', titulo: 'Indústria - Entrada', versao: versao, ordem: 6,
      passos: [
        { id: 'INDUSTRIA_ENTRADA_1', focoId: 'btnIndustriaEntrada', texto: 'Este atalho abre a rotina de retorno da indústria.', autoExecutar: false },
        { id: 'INDUSTRIA_ENTRADA_2', acaoCliente: 'abrirPaginaIndustriaEntrada', esperarElementoId: 'formIndustriaEntrada', focoId: 'formIndustriaEntrada', texto: 'Agora a tela de Indústria - Entrada foi aberta.', autoExecutar: true },
        { id: 'INDUSTRIA_ENTRADA_3', focoId: 'campoIndustriaEntrada', texto: 'Aqui você informa a indústria de origem.', autoExecutar: false },
        { id: 'INDUSTRIA_ENTRADA_4', focoId: 'campoNotaIndustriaEntrada', texto: 'Aqui você informa a nota fiscal da entrada.', autoExecutar: false },
        { id: 'INDUSTRIA_ENTRADA_5', focoId: 'btnSalvarIndustriaEntrada', texto: 'Depois, clique aqui para concluir a entrada.', autoExecutar: false }
      ]
    },
    {
      modulo: 'CAD_MOTORISTA', titulo: 'Cadastro de Motoristas', versao: versao, ordem: 7,
      passos: [
        { id: 'CAD_MOTORISTA_1', focoId: 'btnCadastroMotorista', texto: 'Este atalho abre a rotina de cadastro de motoristas.', autoExecutar: false },
        { id: 'CAD_MOTORISTA_2', acaoCliente: 'abrirPaginaCadastroMotorista', esperarElementoId: 'formCadastroMotorista', focoId: 'formCadastroMotorista', texto: 'Agora a tela de cadastro de motoristas foi aberta.', autoExecutar: true },
        { id: 'CAD_MOTORISTA_3', focoId: 'campoNomeMotorista', texto: 'Aqui você informa o nome do motorista.', autoExecutar: false },
        { id: 'CAD_MOTORISTA_4', focoId: 'campoCpfMotorista', texto: 'Aqui você informa o CPF.', autoExecutar: false },
        { id: 'CAD_MOTORISTA_5', focoId: 'campoPlacaMotorista', texto: 'Aqui você informa a placa principal.', autoExecutar: false },
        { id: 'CAD_MOTORISTA_6', focoId: 'btnSalvarMotorista', texto: 'Depois do preenchimento, clique aqui para salvar.', autoExecutar: false }
      ]
    },
    {
      modulo: 'CAD_INDUSTRIA', titulo: 'Cadastro de Indústrias', versao: versao, ordem: 8,
      passos: [
        { id: 'CAD_INDUSTRIA_1', focoId: 'btnCadastroIndustria', texto: 'Este atalho abre o cadastro de indústrias.', autoExecutar: false },
        { id: 'CAD_INDUSTRIA_2', acaoCliente: 'abrirPaginaCadastroIndustria', esperarElementoId: 'formCadastroIndustria', focoId: 'formCadastroIndustria', texto: 'Agora a tela de cadastro de indústrias foi aberta.', autoExecutar: true },
        { id: 'CAD_INDUSTRIA_3', focoId: 'campoNomeIndustria', texto: 'Aqui você informa o nome da indústria.', autoExecutar: false },
        { id: 'CAD_INDUSTRIA_4', focoId: 'campoCnpjIndustria', texto: 'Aqui você informa o CNPJ.', autoExecutar: false },
        { id: 'CAD_INDUSTRIA_5', focoId: 'btnSalvarIndustria', texto: 'Depois do preenchimento, clique aqui para salvar.', autoExecutar: false }
      ]
    },
    {
      modulo: 'CAD_USUARIO', titulo: 'Cadastro de Usuários', versao: versao, ordem: 9,
      passos: [
        { id: 'CAD_USUARIO_1', focoId: 'btnCadastroUsuario', texto: 'Este atalho abre o cadastro de usuários.', autoExecutar: false },
        { id: 'CAD_USUARIO_2', acaoCliente: 'abrirPaginaCadastroUsuario', esperarElementoId: 'formCadastroUsuario', focoId: 'formCadastroUsuario', texto: 'Agora a tela de cadastro de usuários foi aberta.', autoExecutar: true },
        { id: 'CAD_USUARIO_3', focoId: 'campoNomeUsuario', texto: 'Aqui você informa o nome do usuário.', autoExecutar: false },
        { id: 'CAD_USUARIO_4', focoId: 'campoCargoUsuario', texto: 'Aqui você define o cargo do usuário.', autoExecutar: false },
        { id: 'CAD_USUARIO_5', focoId: 'btnSalvarUsuario', texto: 'Depois, clique aqui para criar o usuário.', autoExecutar: false }
      ]
    },
    {
      modulo: 'INVENTARIO', titulo: 'Inventário', versao: versao, ordem: 10,
      passos: [
        { id: 'INVENTARIO_1', focoId: 'btnInventario', texto: 'Este atalho abre a rotina de inventário.', autoExecutar: false },
        { id: 'INVENTARIO_2', acaoCliente: 'abrirPaginaInventario', esperarElementoId: 'formInventario', focoId: 'formInventario', texto: 'Agora a tela de inventário foi aberta.', autoExecutar: true },
        { id: 'INVENTARIO_3', focoId: 'campoQuantidadeInventario', texto: 'Aqui você informa a quantidade física real.', autoExecutar: false },
        { id: 'INVENTARIO_4', focoId: 'campoMotivoInventario', texto: 'Aqui você informa o motivo do ajuste.', autoExecutar: false },
        { id: 'INVENTARIO_5', focoId: 'btnSalvarInventario', texto: 'Depois, clique aqui para concluir o ajuste.', autoExecutar: false }
      ]
    },
    {
      modulo: 'PAINEL_ERROS', titulo: 'Painel de Erros', versao: versao, ordem: 11,
      passos: [
        { id: 'PAINEL_ERROS_1', focoId: 'btnPainelErros', texto: 'Este atalho abre o painel de erros do sistema.', autoExecutar: false },
        { id: 'PAINEL_ERROS_2', acaoCliente: 'abrirPaginaPainelErros', esperarElementoId: 'painelErrosRoot', focoId: 'painelErrosRoot', texto: 'Aqui você acompanha bloqueios e falhas operacionais.', autoExecutar: true }
      ]
    },
    {
      modulo: 'MOV_DIARIAS', titulo: 'Movimentações do Dia', versao: versao, ordem: 12,
      passos: [
        { id: 'MOV_DIARIAS_1', focoId: 'homeView', texto: 'Na tela inicial você acompanha rapidamente a operação do dia.', autoExecutar: false }
      ]
    },
    {
      modulo: 'RELATORIO', titulo: 'Relatórios', versao: versao, ordem: 13,
      passos: [
        { id: 'RELATORIO_1', focoId: 'btnRelatorio', texto: 'Este atalho abre a área de relatórios.', autoExecutar: false },
        { id: 'RELATORIO_2', acaoCliente: 'abrirPaginaRelatorio', esperarElementoId: 'formRelatorio', focoId: 'formRelatorio', texto: 'Agora a tela de relatórios foi aberta.', autoExecutar: true },
        { id: 'RELATORIO_3', focoId: 'campoPeriodoRelatorio', texto: 'Aqui você define o período da consulta.', autoExecutar: false },
        { id: 'RELATORIO_4', focoId: 'btnGerarRelatorio', texto: 'Depois de ajustar os filtros, clique aqui para gerar.', autoExecutar: false }
      ]
    },
    {
      modulo: 'REIMPRESSAO_TERMO', titulo: 'Reimpressão de Termo', versao: versao, ordem: 14,
      passos: [
        { id: 'REIMPRESSAO_TERMO_1', focoId: 'btnReimpressaoTermo', texto: 'Este atalho abre a reimpressão de termos.', autoExecutar: false },
        { id: 'REIMPRESSAO_TERMO_2', acaoCliente: 'abrirPaginaReimpressaoTermo', esperarElementoId: 'formReimpressaoTermo', focoId: 'formReimpressaoTermo', texto: 'Agora a tela de reimpressão foi aberta.', autoExecutar: true },
        { id: 'REIMPRESSAO_TERMO_3', focoId: 'campoBuscaReimpressaoTermo', texto: 'Aqui você pode buscar o termo desejado.', autoExecutar: false },
        { id: 'REIMPRESSAO_TERMO_4', focoId: 'btnGerarReimpressaoTermo', texto: 'Depois da busca, clique aqui para gerar o PDF novamente.', autoExecutar: false }
      ]
    },
    {
      modulo: 'PAINEL_ACESSOS', titulo: 'Painel de Acessos', versao: versao, ordem: 15,
      passos: [
        { id: 'PAINEL_ACESSOS_1', focoId: 'btnPainelAcessos', texto: 'Este atalho abre o painel de permissões e acessos.', autoExecutar: false },
        { id: 'PAINEL_ACESSOS_2', acaoCliente: 'abrirPaginaPainelAcessos', esperarElementoId: 'painelAcessosRoot', focoId: 'painelAcessosRoot', texto: 'Agora a tela de gestão de acessos foi aberta.', autoExecutar: true },
        { id: 'PAINEL_ACESSOS_3', focoId: 'campoUsuarioPainelAcessos', texto: 'Aqui você seleciona o usuário que deseja configurar.', autoExecutar: false },
        { id: 'PAINEL_ACESSOS_4', focoId: 'gridPermissoesPainelAcessos', texto: 'Nesta área você libera ou bloqueia o acesso aos módulos.', autoExecutar: false }
      ]
    }
  ];
}

function getCatalogoNovidadesSistema_() {
  return getCatalogoTutorialSistema_();
}

function getMapaViewsAgenteUsuario_(usuario) {
  usuario = typeof normalizarUsuarioPermissao_ === 'function' ? normalizarUsuarioPermissao_(usuario) : String(usuario || '').trim().toUpperCase();
  var sh = getAbaAgenteViews_();
  if (!sh || sh.getLastRow() < 2) return {};

  var dados = sh.getDataRange().getValues().slice(1);
  var mapa = {};

  for (var i = 0; i < dados.length; i++) {
    var usuarioLinha = typeof normalizarUsuarioPermissao_ === 'function' ? normalizarUsuarioPermissao_(dados[i][0]) : String(dados[i][0]).trim().toUpperCase();
    if (usuarioLinha !== usuario) continue;

    var modulo = typeof upper_ === 'function' ? upper_(dados[i][1]) : String(dados[i][1]).trim().toUpperCase();
    if (!modulo) continue;

    mapa[modulo] = {
      versao: typeof norm_ === 'function' ? norm_(dados[i][2]) : String(dados[i][2]).trim(),
      vistoEm: dados[i][3] || '',
      origem: typeof norm_ === 'function' ? norm_(dados[i][4]) : String(dados[i][4]).trim()
    };
  }
  return mapa;
}

function moduloDeveAparecerParaUsuario_(modulo, mapaPermissoes) {
  if (modulo === 'HOME') return true;
  return mapaPermissoes[modulo] === true;
}

function marcarNovidadeComoVista(usuario, modulo, origem) {
  usuario = typeof norm_ === 'function' ? norm_(usuario) : String(usuario || '').trim();
  modulo = typeof upper_ === 'function' ? upper_(modulo) : String(modulo || '').trim().toUpperCase();
  origem = typeof norm_ === 'function' ? norm_(origem) : String(origem || '').trim() || 'MANUAL';

  if (!usuario) throw new Error('Usuário não informado.');
  if (!modulo) throw new Error('Módulo não informado.');

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    // Se não travou a tempo, não gera erro fatal, afinal é só a leitura do tutorial.
    console.warn('Não foi possível adquirir lock para marcar tutorial como visto.');
    return 'Ignorado por lock';
  }

  try {
    var catalogo = getCatalogoTutorialSistema_();
    var item = null;
    for (var k = 0; k < catalogo.length; k++) {
      if (catalogo[k].modulo === modulo) { item = catalogo[k]; break; }
    }
    if (!item) throw new Error('Tutorial não encontrado.');

    var sh = getAbaAgenteViews_();
    var dados = sh.getDataRange().getValues();
    var usuarioBusca = typeof normalizarUsuarioPermissao_ === 'function' ? normalizarUsuarioPermissao_(usuario) : usuario.toUpperCase();
    var agora = typeof nowBr_ === 'function' ? nowBr_() : new Date();

    for (var i = 1; i < dados.length; i++) {
      var userLinha = typeof normalizarUsuarioPermissao_ === 'function' ? normalizarUsuarioPermissao_(dados[i][0]) : String(dados[i][0]).toUpperCase();
      if (userLinha === usuarioBusca && String(dados[i][1]).trim().toUpperCase() === modulo) {
        if (typeof updateRowAt_ === 'function') {
           updateRowAt_(sh, i + 1, [dados[i][0], modulo, item.versao, agora, origem]);
        } else {
           sh.getRange(i + 1, 3, 1, 3).setValues([[item.versao, agora, origem]]);
        }
        return 'Tutorial marcado como visto.';
      }
    }

    if (typeof appendRows_ === 'function') {
      appendRows_(sh, [[usuario, modulo, item.versao, agora, origem]]);
    } else {
      sh.appendRow([usuario, modulo, item.versao, agora, origem]);
    }

    return 'Tutorial marcado como visto.';
  } finally {
    try { lock.releaseLock(); } catch(e){}
  }
}

function marcarTodasNovidadesComoVistas(usuario, origem) {
  usuario = typeof norm_ === 'function' ? norm_(usuario) : String(usuario || '').trim();
  origem = typeof norm_ === 'function' ? norm_(origem) : String(origem || '').trim() || 'CENTRAL';
  if (!usuario) throw new Error('Usuário não informado.');

  var resumo = getResumoAgenteUsuario(usuario);
  var novidades = resumo.novidades || [];

  for (var i = 0; i < novidades.length; i++) {
    if (!novidades[i].visto) {
      marcarNovidadeComoVista(usuario, novidades[i].modulo, origem);
    }
  }
  return 'Todos os tutoriais visíveis foram marcados como vistos.';
}

function getResumoAgenteUsuario(usuario) {
  usuario = typeof norm_ === 'function' ? norm_(usuario) : String(usuario || '').trim();
  if (!usuario) throw new Error('Usuário não informado.');

  var info = typeof getUsuarioLogadoInfo === 'function' ? getUsuarioLogadoInfo(usuario) : { usuario: usuario, cargo: '', permissoes: [] };

  if (!getAgenteAtivo_()) {
    return {
      usuario: info.usuario, cargo: info.cargo, total: 0, naoVistas: 0, primeiroAcesso: false, novidades: [], config: getConfigAgentePublica()
    };
  }

  // ATUALIZAÇÃO CRÍTICA: Substitui a sincronização pesada pela versão cacheada do Auth.gs
  if (typeof garantirPermissoesSincronizadas_ === 'function') {
    garantirPermissoesSincronizadas_();
  } else if (typeof sincronizarPermissoesUsuarios_ === 'function') {
    sincronizarPermissoesUsuarios_();
  }

  var permissoes = Array.isArray(info.permissoes) ? info.permissoes : [];
  var mapaPermissoes = {};

  for (var i = 0; i < permissoes.length; i++) {
    mapaPermissoes[typeof upper_ === 'function' ? upper_(permissoes[i].modulo) : String(permissoes[i].modulo).toUpperCase()] = Boolean(permissoes[i].ativo);
  }

  var catalogo = getCatalogoTutorialSistema_();
  var views = getMapaViewsAgenteUsuario_(usuario);
  var novidades = [];

  for (var j = 0; j < catalogo.length; j++) {
    var item = catalogo[j];
    if (moduloDeveAparecerParaUsuario_(item.modulo, mapaPermissoes)) {
      var view = views[item.modulo];
      var visto = !!(view && (typeof norm_ === 'function' ? norm_(view.versao) : String(view.versao).trim()) === (typeof norm_ === 'function' ? norm_(item.versao) : String(item.versao).trim()));
      
      novidades.push({
        modulo: item.modulo, titulo: item.titulo, versao: item.versao, ordem: item.ordem,
        passos: Array.isArray(item.passos) ? item.passos : [],
        focoId: item.focoId || '', descricao: item.descricao || '',
        bullets: Array.isArray(item.bullets) ? item.bullets : [],
        visto: visto, vistoEm: view ? view.vistoEm : '', origemView: view ? view.origem : ''
      });
    }
  }

  novidades.sort(function(a, b) { return a.ordem - b.ordem; });

  var naoVistas = 0;
  for (var k = 0; k < novidades.length; k++) {
    if (!novidades[k].visto) naoVistas++;
  }

  var primeiroAcesso = novidades.length > 0 && naoVistas === novidades.length;

  return {
    usuario: info.usuario, cargo: info.cargo, total: novidades.length, naoVistas: naoVistas,
    primeiroAcesso: primeiroAcesso, novidades: novidades, config: getConfigAgentePublica()
  };
}

function getResumoNovidadesUsuario(usuario) {
  var resumo = getResumoAgenteUsuario(usuario);
  return {
    usuario: resumo.usuario, cargo: resumo.cargo, total: resumo.total, naoVistas: resumo.naoVistas,
    primeiroAcesso: resumo.primeiroAcesso, config: resumo.config || getConfigAgentePublica()
  };
}

function getPrimeiraNovidadePendenteUsuario(usuario) {
  var resumo = getResumoAgenteUsuario(usuario);
  var novidades = resumo.novidades || [];
  for (var i = 0; i < novidades.length; i++) {
    if (!novidades[i].visto) return novidades[i];
  }
  return null;
}

function debugAgenteUsuario(usuario) {
  usuario = typeof norm_ === 'function' ? norm_(usuario) : String(usuario || '').trim();
  if (!usuario) throw new Error('Usuário não informado.');

  var config = getConfigAgentePublica();
  var info = typeof getUsuarioLogadoInfo === 'function' ? getUsuarioLogadoInfo(usuario) : { usuario: usuario, cargo: '', permissoes: [] };
  var permissoes = Array.isArray(info.permissoes) ? info.permissoes : [];
  var catalogo = getCatalogoTutorialSistema_();
  var views = getMapaViewsAgenteUsuario_(usuario);

  var mapaPermissoes = {};
  for (var p = 0; p < permissoes.length; p++) {
    mapaPermissoes[typeof upper_ === 'function' ? upper_(permissoes[p].modulo) : String(permissoes[p].modulo).toUpperCase()] = Boolean(permissoes[p].ativo);
  }

  var modulosVisiveis = [];
  for (var c = 0; c < catalogo.length; c++) {
    var item = catalogo[c];
    if (moduloDeveAparecerParaUsuario_(item.modulo, mapaPermissoes)) {
      modulosVisiveis.push({
        modulo: item.modulo, titulo: item.titulo, permitido: true,
        passos: Array.isArray(item.passos) ? item.passos.length : 0,
        visto: !!views[item.modulo]
      });
    }
  }

  return {
    config: config, usuario: info.usuario || usuario, cargo: info.cargo || '', totalPermissoes: permissoes.length,
    permissoes: permissoes, totalCatalogo: catalogo.length, totalVisiveis: modulosVisiveis.length,
    modulosVisiveis: modulosVisiveis
  };
}

function ativarAgenteParaTeste() {
  setAgenteAtivo_(true);
  setAgenteModo_('TUTORIAL');
  return { ok: true, config: getConfigAgentePublica() };
}

/*************************************************
 * Fiscal.gs
 * Cadastro e edição de fiscais
 * Otimizado: Locks, invalidação seletiva e sem conflito global
 *************************************************/

function garantirAbaFiscais_() {
  var sh = typeof getSheet_ === 'function' ? getSheet_('CADASTRO_FISCAIS', ['nome', 'ativo', 'criado_em']) : null;
  if (sh && sh.getFrozenRows() !== 1) sh.setFrozenRows(1);
  return sh;
}

function getDadosFiscais_(sh) {
  sh = sh || garantirAbaFiscais_();
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues();
}

function invalidarCacheFiscais_() {
  // Limpa apenas o cache relacionado aos fiscais para não deixar o sistema lento
  if (typeof limparCacheApi_ === 'function') {
    limparCacheApi_(['dropdownFiscais', 'fiscaisCompletos', 'bootstrapInicial']);
  }
}

function cadastrarFiscal(payloadOuNome) {
  if (typeof inicializarSistema === 'function') inicializarSistema();

  var payload = (typeof payloadOuNome === 'object' && payloadOuNome !== null)
    ? payloadOuNome
    : { nome: payloadOuNome };

  var nome = typeof norm_ === 'function' ? norm_(payload.nome) : String(payload.nome || '').trim();
  
  if (typeof validarCampoObrigatorio_ === 'function') {
    validarCampoObrigatorio_(nome, 'Nome do fiscal');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Sistema ocupado. Tente novamente em instantes.');
  }

  try {
    var sh = garantirAbaFiscais_();
    var dados = getDadosFiscais_(sh);

    var nomeUpper = typeof upper_ === 'function' ? upper_(nome) : nome.toUpperCase();
    var jaExiste = false;

    for (var i = 0; i < dados.length; i++) {
      var nomeLinha = typeof upper_ === 'function' ? upper_(dados[i][0]) : String(dados[i][0] || '').trim().toUpperCase();
      if (nomeLinha === nomeUpper) {
        jaExiste = true;
        break;
      }
    }

    if (jaExiste) {
      throw new Error('Já existe fiscal cadastrado com este nome.');
    }

    // appendRow atômico
    sh.appendRow([
      nome,
      'SIM',
      typeof nowBr_ === 'function' ? nowBr_() : new Date()
    ]);

    invalidarCacheFiscais_();
    return 'Fiscal cadastrado com sucesso.';
  } finally {
    try { lock.releaseLock(); } catch(e){}
  }
}

function editarFiscal(payload) {
  if (typeof inicializarSistema === 'function') inicializarSistema();

  payload = payload || {};

  var nomeOriginal = typeof norm_ === 'function' ? norm_(payload.nomeOriginal) : String(payload.nomeOriginal || '').trim();
  var nome = typeof norm_ === 'function' ? norm_(payload.nome) : String(payload.nome || '').trim();
  var ativo = typeof upper_ === 'function' ? upper_(payload.ativo || 'SIM') : String(payload.ativo || 'SIM').trim().toUpperCase();

  if (typeof validarCampoObrigatorio_ === 'function') {
    validarCampoObrigatorio_(nomeOriginal, 'Nome original do fiscal');
    validarCampoObrigatorio_(nome, 'Nome do fiscal');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Sistema ocupado. Tente novamente em instantes.');
  }

  try {
    var sh = garantirAbaFiscais_();
    var dados = getDadosFiscais_(sh);

    if (!dados.length) {
      throw new Error('Nenhum fiscal cadastrado.');
    }

    var nomeOriginalUpper = typeof upper_ === 'function' ? upper_(nomeOriginal) : nomeOriginal.toUpperCase();
    var nomeUpper = typeof upper_ === 'function' ? upper_(nome) : nome.toUpperCase();

    var linhaEdicao = -1;
    for (var i = 0; i < dados.length; i++) {
      var nomeLinha = typeof upper_ === 'function' ? upper_(dados[i][0]) : String(dados[i][0] || '').trim().toUpperCase();
      if (nomeLinha === nomeOriginalUpper) {
        linhaEdicao = i + 2;
        break;
      }
    }

    if (linhaEdicao === -1) {
      throw new Error('Fiscal não encontrado para edição.');
    }

    var existeOutro = false;
    for (var j = 0; j < dados.length; j++) {
      var linhaAtual = j + 2;
      if (linhaAtual === linhaEdicao) continue;
      
      var nomeLinhaOutro = typeof upper_ === 'function' ? upper_(dados[j][0]) : String(dados[j][0] || '').trim().toUpperCase();
      if (nomeLinhaOutro === nomeUpper) {
        existeOutro = true;
        break;
      }
    }

    if (existeOutro) {
      throw new Error('Já existe outro fiscal com este nome.');
    }

    var criadoEmOriginal = dados[linhaEdicao - 2][2] || (typeof nowBr_ === 'function' ? nowBr_() : new Date());
    var statusFinal = ativo === 'NAO' ? 'NAO' : 'SIM';

    // Gravação turbo do utils.gs
    if (typeof updateRowAt_ === 'function') {
      updateRowAt_(sh, linhaEdicao, [nome, statusFinal, criadoEmOriginal]);
    } else {
      sh.getRange(linhaEdicao, 1, 1, 3).setValues([[nome, statusFinal, criadoEmOriginal]]);
    }

    invalidarCacheFiscais_();
    return 'Fiscal atualizado com sucesso.';
  } finally {
    try { lock.releaseLock(); } catch(e){}
  }
}

/*************************************************
 * ValePalete.gs
 * Geração de vale palete com rastreio e lote
 * Otimizado: Prevenção de duplicidade (Lock) e Batch Write
 *************************************************/

function garantirAbaValesPalete_() {
  var sh = typeof getSheet_ === 'function' ? getSheet_('VALES_PALETE', ['numero_vale', 'codigo_rastreio', 'lote_id', 'fiscal', 'data_hora', 'usuario', 'arquivo_nome']) : null;
  if (sh && sh.getFrozenRows() !== 1) sh.setFrozenRows(1);
  return sh;
}

function getProximoNumeroVale_(sh) {
  sh = sh || garantirAbaValesPalete_();

  if (sh.getLastRow() < 2) return 1;

  // Busca apenas a primeira coluna para economizar memória
  var valores = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  var maior = 0;

  for (var i = 0; i < valores.length; i++) {
    var n = Number(valores[i][0] || 0);
    if (n > maior) maior = n;
  }

  return maior + 1;
}

function reservarSequenciaVales_(sh, quantidade) {
  var qtd = Number(quantidade || 0);
  var inicio = getProximoNumeroVale_(sh);
  var fim = inicio + qtd - 1;

  return { inicio: inicio, fim: fim };
}

function gerarLoteValePalete_() {
  var tz = typeof getTimeZone_ === 'function' ? getTimeZone_() : Session.getScriptTimeZone();
  return 'LOTE-' + Utilities.formatDate(new Date(), tz, 'yyyyMMddHHmmss');
}

function gerarCodigoRastreioVale_(numeroVale, loteId) {
  var numero = String(numeroVale);
  while (numero.length < 6) numero = '0' + numero; // padStart polyfill

  var loteLimpo = String(loteId || '').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(-10);
  return 'VP-' + numero + '-' + loteLimpo;
}

// ====================== HTML DO VALE (4 POR PÁGINA) ======================
function gerarValePaletesHtml_(fiscalNome, totalVales, numeroInicial, loteId) {
  fiscalNome = String(fiscalNome || '').trim();
  var total = Number(totalVales || 0);
  var start = Number(numeroInicial || 1);
  var POR_PAGINA = 4;

  function vale(numero) {
    var codigoRastreio = gerarCodigoRastreioVale_(numero, loteId);
    var numStr = String(numero);
    while (numStr.length < 6) numStr = '0' + numStr;

    return `
      <div class="vale">
        <div class="header">
          <div class="titulo">VALE PALETES</div>
          <div class="meta">
            <div class="metaRow"><b>Data/Hora:</b><span class="linhaMeta"></span></div>
            <div class="metaRow"><b>Fiscal:</b> ${fiscalNome || '__________________________'}</div>
            <div class="metaRow"><b>Nº Vale:</b> ${numStr}</div>
            <div class="metaRow"><b>Rastreio:</b> ${codigoRastreio}</div>
          </div>
        </div>

        <div class="linha">
          <span class="lbl">Motorista:</span>
          <span class="campo"></span>
        </div>

        <div class="grid">
          <div class="box">
            <div class="lbl2">PBR</div>
            <div class="campo2"></div>
          </div>
          <div class="box">
            <div class="lbl2">CHEP</div>
            <div class="campo2"></div>
          </div>
          <div class="box">
            <div class="lbl2">CHAPATEX</div>
            <div class="campo2"></div>
          </div>
        </div>

        <div class="assin">
          <div>
            <div class="lbl3">Assinatura do Motorista</div>
            <div class="linhaAss"></div>
          </div>
          <div>
            <div class="lbl3">Assinatura do Fiscal</div>
            <div class="linhaAss"></div>
          </div>
        </div>
      </div>
    `;
  }

  var pages = [];
  var pageCount = Math.ceil(total / POR_PAGINA);

  for (var p = 0; p < pageCount; p++) {
    var inicioIdx = p * POR_PAGINA;
    var fimIdx = Math.min(inicioIdx + POR_PAGINA, total);
    var blocos = [];

    for (var i = inicioIdx; i < fimIdx; i++) {
      blocos.push(vale(start + i));
    }

    while (blocos.length < POR_PAGINA) {
      blocos.push(`<div class="vale vale-vazio"></div>`);
    }

    pages.push(`
      <div class="folha" style="${p < pageCount - 1 ? 'page-break-after:always;' : ''}">
        ${blocos.join('')}
      </div>
    `);
  }

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Vale Paletes</title>
<style>
  @page { size: A4; margin: 8mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; font-family: Arial, Helvetica, sans-serif; font-size: 11px; color: #000; }
  .folha { height: 279mm; display: grid; grid-template-rows: repeat(4, 1fr); gap: 4mm; }
  .vale { border: 2px solid #000; border-radius: 8px; padding: 7px; display: flex; flex-direction: column; justify-content: space-between; overflow: hidden; page-break-inside: avoid; break-inside: avoid; min-height: 0; }
  .vale-vazio { visibility: hidden; border: none; padding: 0; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
  .titulo { font-size: 14px; font-weight: 900; line-height: 1.1; }
  .meta { font-size: 10px; text-align: right; line-height: 1.2; min-width: 220px; }
  .metaRow { display: flex; justify-content: flex-end; gap: 5px; align-items: center; margin-bottom: 2px; }
  .linhaMeta { display: inline-block; width: 110px; border-bottom: 1px solid #000; height: 10px; }
  .linha { margin-top: 6px; display: flex; gap: 6px; align-items: center; }
  .lbl { font-weight: 800; min-width: 62px; }
  .campo { flex: 1; border-bottom: 1px solid #000; height: 14px; }
  .grid { margin-top: 7px; display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 7px; }
  .box { border: 1px solid #000; border-radius: 6px; padding: 5px; min-height: 34px; display: flex; flex-direction: column; justify-content: space-between; }
  .lbl2 { font-weight: 900; font-size: 10px; }
  .campo2 { border-bottom: 1px solid #000; height: 12px; }
  .assin { margin-top: 7px; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .lbl3 { font-size: 9px; font-weight: 800; margin-bottom: 3px; }
  .linhaAss { border-bottom: 1px solid #000; height: 12px; }
</style>
</head>
<body>
  ${pages.join('')}
</body>
</html>`;
}

function registrarLoteVales_(sh, fiscalNome, totalVales, numeroInicial, loteId, usuario, arquivoNome) {
  var agora = typeof nowBr_ === 'function' ? nowBr_() : new Date();
  var linhas = [];

  for (var i = 0; i < totalVales; i++) {
    var numeroVale = numeroInicial + i;
    var codigoRastreio = gerarCodigoRastreioVale_(numeroVale, loteId);

    linhas.push([
      numeroVale,
      codigoRastreio,
      loteId,
      fiscalNome,
      agora,
      usuario || '',
      arquivoNome || ''
    ]);
  }

  // Usa a gravação em lote turbo do utils.gs
  if (typeof appendRows_ === 'function') {
    appendRows_(sh, linhas);
  } else {
    sh.getRange(sh.getLastRow() + 1, 1, linhas.length, 7).setValues(linhas);
  }
}

// ====================== GERA PDF + REGISTRA (BLINDADO COM LOCK) ======================
function gerarPdfValePaletes(fiscalNome, totalVales, usuario) {
  if (typeof inicializarSistema === 'function') inicializarSistema();

  fiscalNome = typeof norm_ === 'function' ? norm_(fiscalNome) : String(fiscalNome || '').trim();
  usuario = typeof norm_ === 'function' ? norm_(usuario) : String(usuario || '').trim();
  var total = Number(totalVales || 0);

  if (!fiscalNome) throw new Error('Informe o nome do fiscal.');
  if (!Number.isFinite(total) || total <= 0) throw new Error('Quantidade de vales inválida.');
  if (total % 4 !== 0) throw new Error('Quantidade de vales deve ser múltiplo de 4 (4, 8, 12, 16...).');

  var lock = LockService.getScriptLock();
  
  // Tenta bloquear por até 15s para evitar que 2 usuários peguem a mesma numeração de vales
  if (!lock.tryLock(15000)) {
    throw new Error('O sistema está gerando vales para outro usuário no momento. Aguarde alguns segundos e tente novamente.');
  }

  try {
    var sh = garantirAbaValesPalete_();
    var seq = reservarSequenciaVales_(sh, total);
    var loteId = gerarLoteValePalete_();

    var html = gerarValePaletesHtml_(fiscalNome, total, seq.inicio, loteId);

    var blob = Utilities.newBlob(html, 'text/html', 'vale_paletes.html');
    
    // Polyfill para padStart
    var strInicio = String(seq.inicio); while (strInicio.length < 6) strInicio = '0' + strInicio;
    var strFim = String(seq.fim); while (strFim.length < 6) strFim = '0' + strFim;
    
    var nomeArquivo = 'Vale_Paletes_' + fiscalNome + '_' + strInicio + '-' + strFim + '.pdf';
    var pdf = blob.getAs('application/pdf').setName(nomeArquivo);

    registrarLoteVales_(sh, fiscalNome, total, seq.inicio, loteId, usuario, nomeArquivo);

    return {
      ok: true,
      fiscal: fiscalNome,
      totalVales: total,
      numeroInicial: seq.inicio,
      numeroFinal: seq.fim,
      loteId: loteId,
      fileName: nomeArquivo,
      pdfBase64: Utilities.base64Encode(pdf.getBytes())
    };
  } finally {
    try { lock.releaseLock(); } catch(e){}
  }
}

// ====================== PONTE PARA O FRONTEND ======================
function gerarValesPalete(payload) {
  payload = payload || {};
  return gerarPdfValePaletes(payload.fiscal, payload.quantidade, payload.usuario);
}