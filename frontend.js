// ==========================================================
// frontend.js - Lógica Principal (Node.js + Fetch API)
// ==========================================================

// --- ESTADO GLOBAL ---
window.STATE = {
  usuario: null,
  cargo: null,
  permissoes: [],
  estoque: { pbr: 0, chep: 0, chapatex: 0 },
  motoristas: [],
  industrias: [],
  fiscais: [],
  cargos: []
};

// --- INTERCEPTADOR DE API (INJEÇÃO DE TOKEN DE SEGURANÇA JWT) ---
const originalFetch = window.fetch;
window.fetch = async function() {
  let [resource, config] = arguments;
  if (!config) config = {};
  if (!config.headers) config.headers = {};
  
  const token = localStorage.getItem('app_token');
  if (token && typeof resource === 'string' && resource.startsWith('/api') && resource !== '/api/auth/login') {
    config.headers['Authorization'] = `Bearer ${token}`;
  }
  
  const response = await originalFetch(resource, config);
  if (response.status === 401 && resource !== '/api/auth/login') {
    window.logout();
    showToast('Acesso negado: Sessão expirada ou sem permissão. Faça login novamente.', 'error');
  }
  return response;
};

// --- 🛡️ PREVENÇÃO CONTRA XSS (CROSS-SITE SCRIPTING) ---
window.escapeHTML = function(str) {
  if (typeof str !== 'string' && typeof str !== 'number') return str;
  return String(str).replace(/[&<>'"]/g, tag => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[tag]));
};

// --- MÁSCARAS DE INPUT ---
window.formatarCPF = function(input) {
  let v = input.value.replace(/\D/g, ''); // Remove tudo o que não é dígito
  if (v.length > 11) v = v.substring(0, 11);
  if (v.length > 9) v = v.replace(/(\d{3})(\d{3})(\d{3})(\d{1,2})/, '$1.$2.$3-$4');
  else if (v.length > 6) v = v.replace(/(\d{3})(\d{3})(\d{1,3})/, '$1.$2.$3');
  else if (v.length > 3) v = v.replace(/(\d{3})(\d{1,3})/, '$1.$2');
  input.value = v;
};

window.formatarCNPJ = function(input) {
  let v = input.value.replace(/\D/g, ''); // Remove tudo o que não é dígito
  if (v.length > 14) v = v.substring(0, 14);
  if (v.length > 12) v = v.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{1,2})/, '$1.$2.$3/$4-$5');
  else if (v.length > 8) v = v.replace(/(\d{2})(\d{3})(\d{3})(\d{1,4})/, '$1.$2.$3/$4');
  else if (v.length > 5) v = v.replace(/(\d{2})(\d{3})(\d{1,3})/, '$1.$2.$3');
  else if (v.length > 2) v = v.replace(/(\d{2})(\d{1,3})/, '$1.$2');
  input.value = v;
};

window.formatarPlaca = function(input) {
  // Transforma em maiúsculo e remove tudo que não for letra ou número
  let v = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (v.length > 7) v = v.substring(0, 7);
  input.value = v;
};

// --- UTILITÁRIOS (Toast e Loader) ---
window.toggleLoader = function(show) {
  const loader = document.getElementById('globalLoader');
  if (!loader) return;
  if (show) loader.classList.remove('hidden');
  else loader.classList.add('hidden');
};

window.showToast = function(msg, type = 'info') {
  const root = document.getElementById('toastRoot');
  if (!root) return;
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = msg;
  root.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
};

window.showConfirm = function(title, message) {
  return new Promise((resolve) => {
    const root = document.getElementById('confirmRoot');
    root.innerHTML = `
      <div class="confirm-overlay" id="customConfirm">
        <div class="confirm-box">
          <h3 class="confirm-title">${title}</h3>
          <p class="confirm-text">${message}</p>
          <div class="confirm-actions">
            <button class="btn btn-light" id="btnConfirmCancel">Cancelar</button>
            <button class="btn btn-primary" id="btnConfirmOk">Sim, prosseguir</button>
          </div>
        </div>
      </div>
    `;
    
    const closeFn = (result) => {
      document.getElementById('customConfirm').remove();
      resolve(result);
    };
    
    document.getElementById('btnConfirmCancel').onclick = () => closeFn(false);
    document.getElementById('btnConfirmOk').onclick = () => closeFn(true);
  });
};

/**
 * Converte uma string base64 de PDF e abre em uma nova aba para visualização/impressão.
 * @param {string} base64Data A string do PDF em base64.
 */
function visualizarPdfBase64(base64Data, fallbackName) {
  try {
    // Limpa a string base64 de possíveis prefixos ou espaços
    const cleanBase64 = base64Data.replace(/^data:application\/pdf;base64,/, '').replace(/\s/g, '');
    const byteCharacters = atob(cleanBase64);
    const byteNumbers = new Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) {
      byteNumbers[i] = byteCharacters.charCodeAt(i);
    }
    const byteArray = new Uint8Array(byteNumbers);
    const file = new Blob([byteArray], { type: 'application/pdf' });
    const fileURL = URL.createObjectURL(file);
    
    // Tenta abrir o PDF em uma nova aba
    const pdfWindow = window.open(fileURL, '_blank');

    // Se o navegador bloquear o pop-up, o pdfWindow retorna nulo. Disparamos o download de segurança!
    if (!pdfWindow || pdfWindow.closed || typeof pdfWindow.closed === 'undefined') {
      showToast("Pop-up bloqueado. Baixando arquivo automaticamente...", "warning");
      const link = document.createElement('a');
      link.href = fileURL;
      link.download = fallbackName || 'Termo_de_Paletes.pdf';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
    
    setTimeout(() => URL.revokeObjectURL(fileURL), 10000);
  } catch (e) {
    console.error("Erro detalhado ao abrir PDF:", e);
    showToast("Falha ao abrir o visualizador de PDF.", "error");
  }
}

// --- AÇÕES DA BARRA SUPERIOR ---
window.toggleSenha = function(id, btn) {
  const input = document.getElementById(id);
  if (input.type === 'password') {
    input.type = 'text';
    btn.textContent = '🙈';
  } else {
    input.type = 'password';
    btn.textContent = '👁️';
  }
};

window.toggleTheme = function() {
  const isDark = document.body.classList.toggle('dark-mode');
  localStorage.setItem('theme', isDark ? 'dark' : 'light');
};

window.checarNotificacoesNaoLidas = async function() {
  if (!window.STATE.usuario) return;
  try {
    const res = await fetch(`/api/notificacoes/nao-lidas?usuario=${window.STATE.usuario}`);
    const data = await res.json();
    const badge = document.getElementById('notificationBadge');
    
    if (data.count > 0) {
      badge.textContent = data.count > 99 ? '99+' : data.count;
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  } catch (e) { console.error('Falha ao checar notificações', e); }
};

window.abrirCentralNovidades = async function() {
  const modal = document.getElementById('modalNovidades');
  modal.classList.remove('hidden');
  setTimeout(() => { modal.querySelector('.modal-shell').classList.add('modal-show'); }, 10);

  const btnNova = document.getElementById('btnNovaNotificacao');
  if (['ADMIN', 'GERENCIA'].includes(window.STATE.cargo)) {
    btnNova.classList.remove('hidden');
  } else {
    btnNova.classList.add('hidden');
  }

  toggleLoader(true);
  try {
    const res = await fetch('/api/notificacoes');
    const data = await res.json();
    const lista = document.getElementById('listaNovidades');
    
    if (data.length === 0) {
      lista.innerHTML = '<div class="helper-note" style="text-align: center;">Nenhum aviso ou novidade no momento.</div>';
    } else {
      lista.innerHTML = data.map(n => `
        <div class="novidade-card">
          <div class="novidade-card-header">
            <div class="novidade-card-title">${escapeHTML(n.titulo)}</div>
            <div class="novidade-card-version">${new Date(n.data_hora).toLocaleString('pt-BR')} • ${escapeHTML(n.autor)}</div>
          </div>
          <div style="font-size: 14px; color: var(--text); line-height: 1.5; white-space: pre-wrap;">${escapeHTML(n.mensagem)}</div>
        </div>
      `).join('');
    }

    // Marca todas como lidas e oculta a badge
    await fetch('/api/notificacoes/ler', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: window.STATE.usuario }) });
    document.getElementById('notificationBadge').classList.add('hidden');

  } catch (err) { showToast('Erro ao carregar novidades', 'error'); }
  finally { toggleLoader(false); }
};

window.abrirModalNovaNotificacao = function() {
  document.getElementById('formNovaNotificacao').reset();
  const modal = document.getElementById('modalNovaNotificacao');
  modal.classList.remove('hidden');
  setTimeout(() => { modal.querySelector('.modal-shell').classList.add('modal-show'); }, 10);
};

window.salvarNotificacao = async function() {
  const titulo = document.getElementById('not_titulo').value;
  const mensagem = document.getElementById('not_mensagem').value;

  toggleLoader(true);
  try {
    const res = await fetch('/api/notificacoes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ titulo, mensagem, autor: window.STATE.usuario }) });
    if (!res.ok) throw new Error('Erro ao criar notificação.');
    
    showToast('Aviso publicado com sucesso!', 'success');
    fecharModal('modalNovaNotificacao');
    abrirCentralNovidades(); // Atualiza a lista na hora
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.handleActionClick = function(acao) {
  showToast("⚙️ Opção em breve", "info");
};

window.abrirModalSettings = function() {
  document.getElementById('settingsUserName').textContent = window.STATE.usuario || '-';
  document.getElementById('settingsUserRole').textContent = window.STATE.cargo || '-';
  
  const modal = document.getElementById('modalSettings');
  modal.classList.remove('hidden');
  setTimeout(() => { modal.querySelector('.modal-shell').classList.add('modal-show'); }, 10);
};

window.abrirModalTrocarSenha = function() {
  fecharModal('modalSettings');
  setTimeout(() => {
    document.getElementById('formPerfil').reset();
    const modal = document.getElementById('modalPerfil');
    modal.classList.remove('hidden');
    setTimeout(() => { modal.querySelector('.modal-shell').classList.add('modal-show'); }, 10);
  }, 250); // Aguarda a janela anterior fechar para abrir a nova suavemente
};

// --- NAVEGAÇÃO E ANIMAÇÃO DAS ABAS (HOME) ---
window.irParaHome = function() {
  if (window.STATE.usuario) {
    document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'));
    document.getElementById('homeView').classList.remove('hidden');
    window.abrirGrupoHome('home');
    window.setMagicNav('home');
  }
};

window.abrirGrupoHome = function(grupo) {
  const track = document.getElementById('homePanelsTrack');
  const index = ['home', 'movimentacoes', 'cadastros', 'controle', 'gerencial'].indexOf(grupo);
  if (track && index !== -1) {
    track.style.transform = `translateX(-${index * 20}%)`;
  }
};

window.setMagicNav = function(grupo) {
  document.querySelectorAll('.magic-nav-item').forEach(i => i.classList.remove('active'));
  const active = document.querySelector(`.magic-nav-item[data-nav="${grupo}"]`);
  if (active) active.classList.add('active');
  
  const indicator = document.querySelector('.magic-indicator');
  const index = ['home', 'movimentacoes', 'cadastros', 'controle', 'gerencial'].indexOf(grupo);
  if (indicator && index !== -1) {
    indicator.style.transform = `translateX(${index * 100}%)`;
  }
};

// --- CONTROLE DE ACESSO (PERMISSÕES) ---
window.aplicarPermissoes = function() {
  const isAdmin = window.STATE.cargo === 'ADMIN';
  const permissoes = window.STATE.permissoes || [];

  // Oculta/Exibe os cartões com base na permissão do usuário
  document.querySelectorAll('.pro-action-card[data-modulo]').forEach(el => {
    const modulo = el.getAttribute('data-modulo');
    if (isAdmin) {
      el.classList.remove('hidden');
    } else {
      // Se for configuração de preços, apenas admin acessa. Caso contrário verifica a permissão específica
      if (modulo === 'ADMIN_ONLY' || !permissoes.includes(modulo)) {
        el.classList.add('hidden');
      } else {
        el.classList.remove('hidden');
      }
    }
  });

  // Esconde os itens da barra de navegação inferior caso o grupo não tenha nenhuma opção visível
  const verificarMenu = (painelId, navData) => {
    const temCardVisivel = document.querySelectorAll(`#${painelId} .pro-action-card:not(.hidden)`).length > 0;
    const navItem = document.querySelector(`.magic-nav-item[data-nav="${navData}"]`);
    if (navItem) {
      if (!temCardVisivel && !isAdmin) navItem.classList.add('hidden');
      else navItem.classList.remove('hidden');
    }
  };

  verificarMenu('painel_movimentacoes', 'movimentacoes');
  verificarMenu('painel_cadastros', 'cadastros');
  verificarMenu('painel_controle', 'controle');
  verificarMenu('painel_gerencial', 'gerencial');
};

// --- AUTENTICAÇÃO (Comunicando com o Backend Express) ---
window.login = async function() {
  const usuarioInput = document.getElementById('login_usuario').value.trim();
  const senhaInput = document.getElementById('login_senha').value.trim();
  const msgBox = document.getElementById('msg_login');

  if (!usuarioInput || !senhaInput) {
    msgBox.innerHTML = '<span class="msg-error">Informe usuário e senha.</span>';
    return;
  }

  toggleLoader(true);
  msgBox.innerHTML = '';

  try {
    // Chama a nossa rota REAL do Node.js
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: usuarioInput, senha: senhaInput })
    });

    const data = await res.json();

    if (!res.ok) throw new Error(data.error || 'Falha no login');

    // Salvar sessão
    window.STATE.usuario = data.usuario;
    window.STATE.cargo = data.cargo;
    window.STATE.permissoes = data.permissoes || [];
    localStorage.setItem('app_sessao', JSON.stringify(data));
    if (data.token) localStorage.setItem('app_token', data.token);

    // UI Update
    document.getElementById('headerUserName').textContent = data.usuario;
    document.getElementById('headerUserRole').textContent = data.cargo;
    document.getElementById('topbarWelcomeText').textContent = data.usuario;
    
    await carregarBootstrap();
    checarNotificacoesNaoLidas();
    aplicarPermissoes();

    document.getElementById('topbar').classList.remove('hidden');
    document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'));
    document.getElementById('homeView').classList.remove('hidden');
    
    showToast('Login realizado com sucesso', 'success');

  } catch (err) {
    msgBox.innerHTML = `<span class="msg-error">${err.message}</span>`;
  } finally {
    toggleLoader(false);
  }
};

window.logout = function() {
  window.STATE.usuario = null;
  localStorage.removeItem('app_sessao');
  localStorage.removeItem('app_token');
  document.getElementById('topbar').classList.add('hidden');
  document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'));
  document.getElementById('loginView').classList.remove('hidden');
  document.getElementById('login_senha').value = '';
};

// --- DADOS DO SERVIDOR (Carregamento Inicial) ---
async function carregarBootstrap() {
  try {
    // Busca dados simultaneamente do banco SQLite Prisma
    const res = await fetch('/api/bootstrap');
    if (!res.ok) throw new Error('Falha ao carregar dados do servidor');
    
    const data = await res.json();
    window.STATE.estoque = data.estoque || { pbr: 0, chep: 0, chapatex: 0 };
    window.STATE.motoristas = data.motoristas || [];
    window.STATE.industrias = data.industrias || [];
    window.STATE.fiscais = data.fiscais || [];
    window.STATE.cargos = data.cargos || ['ADMIN', 'EXPEDICAO', 'ESTOQUE', 'GERENCIA'];

    // Atualiza a UI do Estoque
    document.getElementById('estoquePBR').textContent = window.STATE.estoque.pbr;
    document.getElementById('estoqueCHEP').textContent = window.STATE.estoque.chep;
    document.getElementById('estoqueCHAPATEX').textContent = window.STATE.estoque.chapatex;

    // Atualiza a UI do Resumo do Dia
    if (data.resumoDia) {
      document.getElementById('resumoEntradasHoje').textContent = data.resumoDia.entradas;
      document.getElementById('resumoSaidasHoje').textContent = data.resumoDia.saidas;
      document.getElementById('resumoTransferenciasHoje').textContent = data.resumoDia.transferencias;
      if (document.getElementById('resumoPendentesHoje')) {
        document.getElementById('resumoPendentesHoje').textContent = data.resumoDia.pendentes;
      }
    }

    // Renderiza a Tabela de Entregas
    if (data.histEntrega) {
      document.getElementById('histEntrega').innerHTML = data.histEntrega.map(h => `
        <tr>
          <td style="white-space: nowrap;">${h.hora}</td>
          <td><span class="badge ${h.movimento === 'Entrada' ? 'badge-in' : 'badge-out'}">${h.movimento}</span></td>
          <td class="font-strong">${escapeHTML(h.responsavel)}</td>
          <td class="text-muted">${escapeHTML(h.referencia)}</td>
          <td>
            ${h.pbr ? `<span class="tag-pbr">${h.pbr} PBR</span>` : ''}
            ${h.chep ? `<span class="tag-chep">${h.chep} CHP</span>` : ''}
            ${h.chapatex ? `<span class="tag-chap">${h.chapatex} CPT</span>` : ''}
          </td>
        </tr>
      `).join('');
    }

    // Renderiza a Tabela de Transferências
    if (data.histTransferencia) {
      document.getElementById('histTransferencia').innerHTML = data.histTransferencia.map(h => `
        <tr>
          <td style="white-space: nowrap;">${h.hora}</td>
          <td><span class="badge ${h.movimento === 'Entrada' ? 'badge-in' : 'badge-out'}">${h.movimento}</span></td>
          <td class="font-strong">${escapeHTML(h.responsavel)}</td>
          <td class="text-muted">${escapeHTML(h.referencia)}</td>
          <td>
            ${h.pbr ? `<span class="tag-pbr">${h.pbr} PBR</span>` : ''}
            ${h.chep ? `<span class="tag-chep">${h.chep} CHP</span>` : ''}
            ${h.chapatex ? `<span class="tag-chap">${h.chapatex} CPT</span>` : ''}
          </td>
        </tr>
      `).join('');
    }

  } catch (err) {
    console.warn('Sessão expirada ou conexão recusada:', err.message);
  }
}

// --- GESTÃO DE MODAIS E CADASTROS ---
window.fecharModal = function(id) {
  const modal = document.getElementById(id);
  if (modal) {
    const shell = modal.querySelector('.modal-shell');
    if (shell) shell.classList.remove('modal-show'); // Tira a opacidade primeiro
    setTimeout(() => modal.classList.add('hidden'), 200); // Esconde o fundo depois da animação
  }
};

window.abrirModalMotorista = function() {
  document.getElementById('formMotorista').reset();
  const modal = document.getElementById('modalMotorista');
  modal.classList.remove('hidden'); // Mostra o fundo desfocado
  setTimeout(() => {
    modal.querySelector('.modal-shell').classList.add('modal-show'); // Dispara a animação do cartão
  }, 10);
};

window.salvarMotorista = async function() {
  const payload = {
    nome: document.getElementById('mot_nome').value,
    cpf: document.getElementById('mot_cpf').value,
    transportador: document.getElementById('mot_transp').value,
    tipo_veiculo: document.getElementById('mot_tipo').value,
    placa: document.getElementById('mot_placa').value,
    placa_reboque: document.getElementById('mot_reboque').value
  };

  toggleLoader(true);
  try {
    // FETCH API (Regra de Ouro: Frontend chamando Backend)
    const res = await fetch('/api/motoristas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao cadastrar motorista.');

    showToast(data.message, 'success');
    fecharModal('modalMotorista');
    carregarBootstrap(); // Atualiza a lista de motoristas na memória

  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    toggleLoader(false);
  }
};

window.abrirModalIndustria = function() {
  document.getElementById('formIndustria').reset();
  const modal = document.getElementById('modalIndustria');
  modal.classList.remove('hidden');
  setTimeout(() => {
    modal.querySelector('.modal-shell').classList.add('modal-show');
  }, 10);
};

window.salvarIndustria = async function() {
  const payload = {
    nome: document.getElementById('ind_nome').value,
    cnpj: document.getElementById('ind_cnpj').value,
    cidade: document.getElementById('ind_cidade').value,
    estado: document.getElementById('ind_estado').value
  };

  toggleLoader(true);
  try {
    const res = await fetch('/api/industrias', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao cadastrar indústria.');

    showToast(data.message, 'success');
    fecharModal('modalIndustria');
    carregarBootstrap(); 
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    toggleLoader(false);
  }
};

window.abrirModalTransferenciaSaida = function() {
  document.getElementById('formTransfSaida').reset();
  
  // Carrega os motoristas cadastrados e abastece o dropdown
  const selectMot = document.getElementById('ts_motorista');
  selectMot.innerHTML = '<option value="">Selecione um motorista...</option>';
  window.STATE.motoristas.forEach(mot => {
    selectMot.innerHTML += `<option value="${mot}">${mot}</option>`;
  });

  const modal = document.getElementById('modalTransfSaida');
  modal.classList.remove('hidden');
  setTimeout(() => {
    modal.querySelector('.modal-shell').classList.add('modal-show');
  }, 10);
};

window.salvarTransferenciaSaida = async function(confirmado = false) {
  const payload = {
    tipo: 'TRANSFERENCIA', movimento: 'SAIDA',
    motorista: document.getElementById('ts_motorista').value,
    filial: document.getElementById('ts_filial').value,
    referencia: document.getElementById('ts_nota').value,
    pbr: document.getElementById('ts_pbr').value,
    chep: document.getElementById('ts_chep').value,
    chapatex: document.getElementById('ts_chapatex').value,
    usuario: window.STATE.usuario,
    confirmadoNegativo: confirmado
  };

  toggleLoader(true);
  try {
    const res = await fetch('/api/movimentacoes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    
    const data = await res.json();
    if (!res.ok) {
      if (data.error === 'ESTOQUE_NEGATIVO') {
        toggleLoader(false); // Esconde o carregamento para a pergunta aparecer
        const querContinuar = await window.showConfirm('⚠️ Estoque Negativo', 'O saldo do estoque ficará negativo após esta operação.<br><br>Deseja realmente prosseguir com este lançamento?');
        if (querContinuar) {
          return salvarTransferenciaSaida(true); // Chama a si mesmo passando 'true'
        }
        return; // Se clicou em cancelar, apenas aborta e o modal continua aberto
      }
      throw new Error(data.error || data.message || 'Erro ao lançar movimentação.');
    }

    // Atualiza o estoque Mágicamente na Home Screen em tempo real
    document.getElementById('estoquePBR').textContent = data.estoque.pbr;
    document.getElementById('estoqueCHEP').textContent = data.estoque.chep;
    document.getElementById('estoqueCHAPATEX').textContent = data.estoque.chapatex;

    showToast(data.message, 'success');
    fecharModal('modalTransfSaida');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.abrirModalTransferenciaEntrada = function() {
  document.getElementById('formTransfEntrada').reset();
  
  const selectMot = document.getElementById('te_motorista');
  selectMot.innerHTML = '<option value="">Selecione um motorista...</option>';
  window.STATE.motoristas.forEach(mot => {
    selectMot.innerHTML += `<option value="${mot}">${mot}</option>`;
  });

  const modal = document.getElementById('modalTransfEntrada');
  modal.classList.remove('hidden');
  setTimeout(() => {
    modal.querySelector('.modal-shell').classList.add('modal-show');
  }, 10);
};

window.salvarTransferenciaEntrada = async function() {
  const payload = {
    tipo: 'TRANSFERENCIA', movimento: 'ENTRADA',
    motorista: document.getElementById('te_motorista').value,
    filial: document.getElementById('te_filial').value,
    referencia: document.getElementById('te_nota').value,
    pbr: document.getElementById('te_pbr').value,
    chep: document.getElementById('te_chep').value,
    chapatex: document.getElementById('te_chapatex').value,
    usuario: window.STATE.usuario
  };

  toggleLoader(true);
  try {
    const res = await fetch('/api/movimentacoes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || data.message || 'Erro ao lançar movimentação.');

    document.getElementById('estoquePBR').textContent = data.estoque.pbr;
    document.getElementById('estoqueCHEP').textContent = data.estoque.chep;
    document.getElementById('estoqueCHAPATEX').textContent = data.estoque.chapatex;

    showToast(data.message, 'success');
    fecharModal('modalTransfEntrada');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.abrirModalEntregaSaida = function() {
  document.getElementById('formEntregaSaida').reset();
  
  const selectMot = document.getElementById('es_motorista');
  selectMot.innerHTML = '<option value="">Selecione um motorista...</option>';
  window.STATE.motoristas.forEach(mot => {
    selectMot.innerHTML += `<option value="${mot}">${mot}</option>`;
  });

  const modal = document.getElementById('modalEntregaSaida');
  modal.classList.remove('hidden');
  setTimeout(() => {
    modal.querySelector('.modal-shell').classList.add('modal-show');
  }, 10);
};

window.salvarEntregaSaida = async function(confirmado = false) {
  const payload = {
    motorista: document.getElementById('es_motorista').value,
    ordem: document.getElementById('es_ordem').value,
    pbr: document.getElementById('es_pbr').value,
    chep: document.getElementById('es_chep').value,
    chapatex: document.getElementById('es_chapatex').value,
    observacao: document.getElementById('es_obs').value,
    usuario: window.STATE.usuario,
    confirmadoNegativo: confirmado
  };

  toggleLoader(true);
  try {
    const res = await fetch('/api/entregas/saida', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    
    const data = await res.json();
    if (!res.ok) {
      if (data.error === 'ESTOQUE_NEGATIVO') {
        toggleLoader(false);
        const querContinuar = await window.showConfirm('⚠️ Estoque Negativo', 'O saldo do estoque ficará negativo.<br>Deseja prosseguir com este lançamento?');
        if (querContinuar) return salvarEntregaSaida(true);
        return;
      }
      throw new Error(data.error || data.message || 'Erro ao lançar entrega.');
    }

    document.getElementById('estoquePBR').textContent = data.estoque.pbr;
    document.getElementById('estoqueCHEP').textContent = data.estoque.chep;
    document.getElementById('estoqueCHAPATEX').textContent = data.estoque.chapatex;

    if (data.pdfBase64) {
      visualizarPdfBase64(data.pdfBase64, `Termo_Entrega_${payload.ordem}.pdf`);
    }

    showToast(data.message, 'success');
    fecharModal('modalEntregaSaida');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.abrirModalEntregaEntrada = function() {
  document.getElementById('formEntregaEntrada').reset();
  
  const selectMot = document.getElementById('ee_motorista');
  selectMot.innerHTML = '<option value="">Selecione um motorista...</option>';
  window.STATE.motoristas.forEach(mot => {
    selectMot.innerHTML += `<option value="${mot}">${mot}</option>`;
  });

  const modal = document.getElementById('modalEntregaEntrada');
  modal.classList.remove('hidden');
  setTimeout(() => {
    modal.querySelector('.modal-shell').classList.add('modal-show');
  }, 10);
};

window.salvarEntregaEntrada = async function() {
  const payload = {
    motorista: document.getElementById('ee_motorista').value,
    ordem: document.getElementById('ee_ordem').value,
    pbr: document.getElementById('ee_pbr').value,
    chep: document.getElementById('ee_chep').value,
    chapatex: document.getElementById('ee_chapatex').value,
    usuario: window.STATE.usuario
  };

  toggleLoader(true);
  try {
    const res = await fetch('/api/entregas/entrada', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || data.message || 'Erro ao lançar retorno de entrega.');

    // Atualiza estoque na tela!
    document.getElementById('estoquePBR').textContent = data.estoque.pbr;
    document.getElementById('estoqueCHEP').textContent = data.estoque.chep;
    document.getElementById('estoqueCHAPATEX').textContent = data.estoque.chapatex;

    showToast(data.message, 'success');
    fecharModal('modalEntregaEntrada');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.abrirModalIndustriaSaida = function() {
  document.getElementById('formIndustriaSaida').reset();
  
  const selectInd = document.getElementById('is_industria');
  selectInd.innerHTML = '<option value="">Selecione uma indústria...</option>';
  window.STATE.industrias.forEach(ind => {
    selectInd.innerHTML += `<option value="${ind}">${ind}</option>`;
  });

  const modal = document.getElementById('modalIndustriaSaida');
  modal.classList.remove('hidden');
  setTimeout(() => {
    modal.querySelector('.modal-shell').classList.add('modal-show');
  }, 10);
};

window.salvarIndustriaSaida = async function(confirmado = false) {
  const payload = {
    tipo: 'INDUSTRIA', movimento: 'SAIDA',
    industria: document.getElementById('is_industria').value,
    referencia: document.getElementById('is_nota').value,
    pbr: document.getElementById('is_pbr').value,
    chep: document.getElementById('is_chep').value,
    chapatex: document.getElementById('is_chapatex').value,
    observacao: document.getElementById('is_obs').value,
    usuario: window.STATE.usuario,
    confirmadoNegativo: confirmado
  };

  toggleLoader(true);
  try {
    const res = await fetch('/api/movimentacoes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    
    const data = await res.json();
    if (!res.ok) {
      if (data.error === 'ESTOQUE_NEGATIVO') {
        toggleLoader(false);
        const querContinuar = await window.showConfirm('⚠️ Estoque Negativo', 'O saldo do estoque ficará negativo após esta operação.<br><br>Deseja realmente prosseguir com este lançamento?');
        if (querContinuar) return salvarIndustriaSaida(true);
        return;
      }
      throw new Error(data.error || data.message || 'Erro ao lançar movimentação.');
    }

    document.getElementById('estoquePBR').textContent = data.estoque.pbr;
    document.getElementById('estoqueCHEP').textContent = data.estoque.chep;
    document.getElementById('estoqueCHAPATEX').textContent = data.estoque.chapatex;

    showToast(data.message, 'success');
    fecharModal('modalIndustriaSaida');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.abrirModalIndustriaEntrada = function() {
  document.getElementById('formIndustriaEntrada').reset();
  
  const selectInd = document.getElementById('ie_industria');
  selectInd.innerHTML = '<option value="">Selecione uma indústria...</option>';
  window.STATE.industrias.forEach(ind => {
    selectInd.innerHTML += `<option value="${ind}">${ind}</option>`;
  });

  const modal = document.getElementById('modalIndustriaEntrada');
  modal.classList.remove('hidden');
  setTimeout(() => {
    modal.querySelector('.modal-shell').classList.add('modal-show');
  }, 10);
};

window.salvarIndustriaEntrada = async function() {
  const payload = {
    tipo: 'INDUSTRIA', movimento: 'ENTRADA',
    industria: document.getElementById('ie_industria').value,
    referencia: document.getElementById('ie_nota').value,
    pbr: document.getElementById('ie_pbr').value,
    chep: document.getElementById('ie_chep').value,
    chapatex: document.getElementById('ie_chapatex').value,
    usuario: window.STATE.usuario
  };

  toggleLoader(true);
  try {
    const res = await fetch('/api/movimentacoes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || data.message || 'Erro ao lançar movimentação.');

    document.getElementById('estoquePBR').textContent = data.estoque.pbr;
    document.getElementById('estoqueCHEP').textContent = data.estoque.chep;
    document.getElementById('estoqueCHAPATEX').textContent = data.estoque.chapatex;

    showToast(data.message, 'success');
    fecharModal('modalIndustriaEntrada');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.abrirModalUsuario = function() {
  document.getElementById('formUsuario').reset();
  
  const selectCargo = document.getElementById('usr_cargo');
  selectCargo.innerHTML = '<option value="">Selecione...</option>';
  window.STATE.cargos.forEach(c => {
    selectCargo.innerHTML += `<option value="${c}">${c}</option>`;
  });

  const modal = document.getElementById('modalUsuario');
  modal.classList.remove('hidden');
  setTimeout(() => { modal.querySelector('.modal-shell').classList.add('modal-show'); }, 10);
};

window.salvarUsuario = async function() {
  const payload = {
    usuario: document.getElementById('usr_nome').value,
    senha: document.getElementById('usr_senha').value,
    cargo: document.getElementById('usr_cargo').value
  };

  toggleLoader(true);
  try {
    const res = await fetch('/api/usuarios', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao cadastrar usuário.');

    showToast(data.message, 'success');
    fecharModal('modalUsuario');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.abrirModalFiscal = function() {
  document.getElementById('formFiscal').reset();
  const modal = document.getElementById('modalFiscal');
  modal.classList.remove('hidden');
  setTimeout(() => { modal.querySelector('.modal-shell').classList.add('modal-show'); }, 10);
};

window.salvarFiscal = async function() {
  const payload = {
    nome: document.getElementById('fsc_nome').value
  };

  toggleLoader(true);
  try {
    const res = await fetch('/api/fiscais', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao cadastrar fiscal.');

    showToast(data.message, 'success');
    fecharModal('modalFiscal');
    carregarBootstrap(); // Atualiza a lista de fiscais na memória do frontend
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.abrirModalInventario = function() {
  document.getElementById('formInventario').reset();
  // Preenche os inputs com o saldo atual para facilitar
  document.getElementById('inv_pbr').value = window.STATE.estoque.pbr || 0;
  document.getElementById('inv_chep').value = window.STATE.estoque.chep || 0;
  document.getElementById('inv_chapatex').value = window.STATE.estoque.chapatex || 0;

  const modal = document.getElementById('modalInventario');
  modal.classList.remove('hidden');
  setTimeout(() => { modal.querySelector('.modal-shell').classList.add('modal-show'); }, 10);
};

window.salvarInventario = async function() {
  const payload = {
    pbr: document.getElementById('inv_pbr').value,
    chep: document.getElementById('inv_chep').value,
    chapatex: document.getElementById('inv_chapatex').value,
    motivo: document.getElementById('inv_motivo').value,
    usuario: window.STATE.usuario
  };

  toggleLoader(true);
  try {
    const res = await fetch('/api/inventario', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao ajustar inventário.');

    document.getElementById('estoquePBR').textContent = data.estoque.pbr;
    document.getElementById('estoqueCHEP').textContent = data.estoque.chep;
    document.getElementById('estoqueCHAPATEX').textContent = data.estoque.chapatex;
    window.STATE.estoque = data.estoque; // Atualiza variável global

    showToast(data.message, 'success');
    fecharModal('modalInventario');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.abrirModalValesPalete = function() {
  document.getElementById('formValesPalete').reset();
  
  const selectFiscal = document.getElementById('vp_fiscal');
  selectFiscal.innerHTML = '<option value="">Selecione um fiscal...</option>';
  window.STATE.fiscais.forEach(fsc => {
    selectFiscal.innerHTML += `<option value="${fsc}">${fsc}</option>`;
  });

  const modal = document.getElementById('modalValesPalete');
  modal.classList.remove('hidden');
  setTimeout(() => { modal.querySelector('.modal-shell').classList.add('modal-show'); }, 10);
};

window.gerarValesPalete = async function() {
  const payload = {
    fiscal: document.getElementById('vp_fiscal').value,
    quantidade: document.getElementById('vp_quantidade').value,
    usuario: window.STATE.usuario
  };

  toggleLoader(true);
  try {
    const res = await fetch('/api/vales', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao gerar vales.');

    if (data.pdfBase64) {
      visualizarPdfBase64(data.pdfBase64, data.fileName);
    }

    showToast(data.message, 'success');
    fecharModal('modalValesPalete');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

// --- BUSCA E EDIÇÃO DE TERMOS ---
window.abrirModalBuscarTermo = function() {
  document.getElementById('formBuscarTermo').reset();
  document.getElementById('formEditarTermo').reset();
  document.getElementById('bus_resultado').classList.add('hidden');
  document.getElementById('bus_lista_resultado').classList.add('hidden');

  const selectMot = document.getElementById('bus_motorista');
  selectMot.innerHTML = '<option value="">Selecione um motorista...</option>';
  window.STATE.motoristas.forEach(mot => {
    selectMot.innerHTML += `<option value="${mot}">${mot}</option>`;
  });

  const modal = document.getElementById('modalBuscarTermo');
  modal.classList.remove('hidden');
  setTimeout(() => { modal.querySelector('.modal-shell').classList.add('modal-show'); }, 10);
};

window.buscarTermo = async function() {
  const ordem = document.getElementById('bus_ordem').value.trim();
  const data = document.getElementById('bus_data').value;
  const limite = document.getElementById('bus_limite').value;

  toggleLoader(true);
  try {
    const params = new URLSearchParams();
    if (ordem) params.append('ordem', ordem);
    if (data) params.append('data', data);
    params.append('limite', limite);

    const res = await fetch(`/api/entregas/busca?${params.toString()}`);
    const lista = await res.json();
    if (!res.ok) throw new Error(lista.error || 'Erro ao buscar termos.');

    const tbody = document.getElementById('bus_lista_tbody');
    tbody.innerHTML = '';

    if (lista.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;">Nenhum lançamento encontrado.</td></tr>';
    } else {
      lista.forEach(mov => {
        const dataFormatada = new Date(mov.data_hora).toLocaleString('pt-BR');
        const movData = encodeURIComponent(JSON.stringify(mov));
        tbody.innerHTML += `<tr>
          <td>${dataFormatada}</td><td>${escapeHTML(mov.referencia)}</td><td>${escapeHTML(mov.motorista)}</td>
          <td><button type="button" class="btn btn-primary" style="padding: 4px 8px; font-size: 11px;" onclick="selecionarTermoParaEdicao('${movData}')">Selecionar</button></td>
        </tr>`;
      });
    }

    document.getElementById('bus_lista_resultado').classList.remove('hidden');
    document.getElementById('bus_resultado').classList.add('hidden');
  } catch (err) {
    showToast(err.message, 'error');
  } finally { toggleLoader(false); }
};

window.selecionarTermoParaEdicao = function(movDataEncoded) {
  const mov = JSON.parse(decodeURIComponent(movDataEncoded));
  document.getElementById('bus_edit_ordem_hidden').value = mov.referencia;
  document.getElementById('bus_edit_ordem_label').textContent = mov.referencia;
  
  const motoristaEl = document.getElementById('bus_motorista');
  const pbrEl = document.getElementById('bus_pbr');
  const chepEl = document.getElementById('bus_chep');
  const chapatexEl = document.getElementById('bus_chapatex');
  const motivoEl = document.getElementById('bus_motivo');

  motoristaEl.value = mov.motorista;
  pbrEl.value = mov.pbr;
  chepEl.value = mov.chep;
  chapatexEl.value = mov.chapatex;
  motivoEl.value = '';

  // Bloqueia os campos inicialmente
  motoristaEl.disabled = true;
  pbrEl.disabled = true;
  chepEl.disabled = true;
  chapatexEl.disabled = true;
  
  // Esconde o motivo e o botão de salvar, mostra o botão de habilitar
  const containerMotivo = document.getElementById('bus_motivo_container');
  if(containerMotivo) containerMotivo.classList.add('hidden');
  
  document.getElementById('btn_salvar_edicao').classList.add('hidden');
  document.getElementById('btn_habilitar_edicao').classList.remove('hidden');

  document.getElementById('bus_lista_resultado').classList.add('hidden');
  document.getElementById('bus_resultado').classList.remove('hidden');
};

window.habilitarEdicaoTermo = function() {
  document.getElementById('bus_motorista').disabled = false;
  document.getElementById('bus_pbr').disabled = false;
  document.getElementById('bus_chep').disabled = false;
  document.getElementById('bus_chapatex').disabled = false;
  
  const containerMotivo = document.getElementById('bus_motivo_container');
  if(containerMotivo) containerMotivo.classList.remove('hidden');
  
  document.getElementById('btn_habilitar_edicao').classList.add('hidden');
  document.getElementById('btn_salvar_edicao').classList.remove('hidden');
};

window.voltarParaListaBusca = function() { document.getElementById('bus_resultado').classList.add('hidden'); document.getElementById('bus_lista_resultado').classList.remove('hidden'); };

window.reimprimirTermoEncontrado = async function() {
  const ordem = document.getElementById('bus_edit_ordem_hidden').value;
  toggleLoader(true);
  try {
    const res = await fetch('/api/entregas/reimprimir', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ordem }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao reimprimir termo.');
    if (data.pdfBase64) visualizarPdfBase64(data.pdfBase64, `Reimpressao_Termo_${ordem}.pdf`);
    showToast(data.message, 'success');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.salvarEdicaoTermo = async function(confirmado = false) {
  const ordem = document.getElementById('bus_edit_ordem_hidden').value;
  const payload = {
    motorista: document.getElementById('bus_motorista').value,
    pbr: parseInt(document.getElementById('bus_pbr').value) || 0,
    chep: parseInt(document.getElementById('bus_chep').value) || 0,
    chapatex: parseInt(document.getElementById('bus_chapatex').value) || 0,
    motivo: document.getElementById('bus_motivo').value.trim(),
    usuario: window.STATE.usuario,
    confirmadoNegativo: confirmado
  };

  if (!payload.motivo) return showToast('O motivo da edição é obrigatório.', 'warning');

  toggleLoader(true);
  try {
    const res = await fetch(`/api/entregas/ordem/${ordem}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await res.json();
    
    if (!res.ok) {
      if (data.error === 'ESTOQUE_NEGATIVO') {
        toggleLoader(false);
        const querContinuar = await window.showConfirm('⚠️ Estoque Negativo', 'O saldo do estoque ficará negativo após esta edição.<br><br>Deseja prosseguir?');
        if (querContinuar) return salvarEdicaoTermo(true);
        return;
      }
      throw new Error(data.error || 'Erro ao editar termo.');
    }

    document.getElementById('estoquePBR').textContent = data.estoque.pbr;
    document.getElementById('estoqueCHEP').textContent = data.estoque.chep;
    document.getElementById('estoqueCHAPATEX').textContent = data.estoque.chapatex;

    if (data.pdfBase64) visualizarPdfBase64(data.pdfBase64, `Termo_Editado_${ordem}.pdf`);

    showToast(data.message, 'success');
    fecharModal('modalBuscarTermo');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.abrirModalAcessos = async function() {
  document.getElementById('acc_usuario').innerHTML = '<option value="">Carregando...</option>';
  document.getElementById('acc_cargo').innerHTML = '<option value="">Carregando...</option>';
  document.getElementById('acc_painel_permissoes').classList.add('hidden');
  
  document.getElementById('acc_tipo_config').value = 'USUARIO';
  window.mudarTipoConfigAcesso();

  const modal = document.getElementById('modalAcessos');
  modal.classList.remove('hidden');
  setTimeout(() => { modal.querySelector('.modal-shell').classList.add('modal-show'); }, 10);

  try {
    const res = await fetch('/api/acessos/usuarios');
    const users = await res.json();
    let html = '<option value="">Selecione um usuário...</option>';
    users.forEach(u => html += `<option value="${u}">${u}</option>`);
    document.getElementById('acc_usuario').innerHTML = html;
    
    let htmlC = '<option value="">Selecione um cargo...</option>';
    window.STATE.cargos.forEach(c => htmlC += `<option value="${c}">${c}</option>`);
    document.getElementById('acc_cargo').innerHTML = htmlC;
  } catch (err) { showToast('Erro ao carregar usuários.', 'error'); }
};

window.mudarTipoConfigAcesso = function() {
  const tipo = document.getElementById('acc_tipo_config').value;
  document.getElementById('acc_painel_permissoes').classList.add('hidden');
  document.getElementById('acc_usuario').value = '';
  document.getElementById('acc_cargo').value = '';

  if (tipo === 'USUARIO') {
    document.getElementById('acc_config_usuario').classList.remove('hidden');
    document.getElementById('acc_config_cargo').classList.add('hidden');
    document.getElementById('acc_status_conta_container').classList.remove('hidden');
  } else {
    document.getElementById('acc_config_usuario').classList.add('hidden');
    document.getElementById('acc_config_cargo').classList.remove('hidden');
    document.getElementById('acc_status_conta_container').classList.add('hidden');
  }
};

window.carregarPermissoesUsuario = async function() {
  const usuario = document.getElementById('acc_usuario').value;
  const painel = document.getElementById('acc_painel_permissoes');
  if (!usuario) { painel.classList.add('hidden'); return; }

  toggleLoader(true);
  try {
    const res = await fetch(`/api/acessos/${usuario}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    document.getElementById('acc_bloqueado').checked = data.bloqueado;
    window.renderizarGridPermissoes(data.modulos, data.permissoesAtivas);
    painel.classList.remove('hidden');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.carregarPermissoesCargo = async function() {
  const cargo = document.getElementById('acc_cargo').value;
  const painel = document.getElementById('acc_painel_permissoes');
  if (!cargo) { painel.classList.add('hidden'); return; }

  toggleLoader(true);
  try {
    const res = await fetch(`/api/acessos/cargos/${cargo}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    window.renderizarGridPermissoes(data.modulos, data.permissoesAtivas);
    painel.classList.remove('hidden');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.renderizarGridPermissoes = function(modulos, ativas) {
  let gridHtml = '';
  modulos.forEach(mod => {
    const ativo = ativas.includes(mod) ? 'checked' : '';
    gridHtml += `<div class="permission-card">
      <div class="permission-name">${mod.replace(/_/g, ' ')}</div>
      <label class="switch"><input type="checkbox" class="chk-modulo" value="${mod}" ${ativo}><span class="slider"></span></label>
    </div>`;
  });
  document.getElementById('acc_grid_modulos').innerHTML = gridHtml;
};

window.salvarAcessos = async function() {
  const tipo = document.getElementById('acc_tipo_config').value;
  const permissoesAtivas = Array.from(document.querySelectorAll('.chk-modulo:checked')).map(chk => chk.value);

  toggleLoader(true);
  try {
    if (tipo === 'USUARIO') {
      const usuario = document.getElementById('acc_usuario').value;
      if (!usuario) throw new Error('Selecione um usuário.');
      const bloqueado = document.getElementById('acc_bloqueado').checked;
      const res = await fetch(`/api/acessos/${usuario}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ permissoesAtivas, bloqueado }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      showToast(data.message, 'success');
    } else {
      const cargo = document.getElementById('acc_cargo').value;
      if (!cargo) throw new Error('Selecione um cargo.');
      const res = await fetch(`/api/acessos/cargos/${cargo}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ permissoesAtivas }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      showToast(data.message, 'success');
    }
    fecharModal('modalAcessos');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.adicionarNovoCargo = async function() {
  const novoCargo = prompt("Digite o nome do novo cargo:");
  if (!novoCargo) return;
  
  toggleLoader(true);
  try {
    const res = await fetch(`/api/acessos/cargos`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ novoCargo }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    
    showToast(data.message, 'success');
    window.STATE.cargos.push(novoCargo.toUpperCase());
    window.STATE.cargos.sort();
    
    let htmlC = '<option value="">Selecione um cargo...</option>';
    window.STATE.cargos.forEach(c => htmlC += `<option value="${c}">${c}</option>`);
    document.getElementById('acc_cargo').innerHTML = htmlC;
    document.getElementById('acc_cargo').value = novoCargo.toUpperCase();
    window.carregarPermissoesCargo();
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.abrirModalLogsAcesso = async function() {
  const modal = document.getElementById('modalLogsAcesso');
  modal.classList.remove('hidden');
  setTimeout(() => { modal.querySelector('.modal-shell').classList.add('modal-show'); }, 10);

  const tbody = document.getElementById('logs_acesso_tbody');
  tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">Carregando logs...</td></tr>';

  try {
    const res = await fetch('/api/acessos/logs');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao carregar logs.');

    if (data.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">Nenhum log registrado ainda.</td></tr>';
    } else {
      tbody.innerHTML = data.map(log => {
        const dataStr = new Date(log.data_hora).toLocaleString('pt-BR');
        const statusBadge = log.sucesso ? '<span class="badge badge-in">SUCESSO</span>' : '<span class="badge badge-out">FALHA</span>';
        return `<tr><td style="white-space:nowrap;">${dataStr}</td><td><strong>${escapeHTML(log.usuario)}</strong></td><td style="font-family: monospace;">${escapeHTML(log.ip)}</td><td>${statusBadge}</td><td class="text-muted">${escapeHTML(log.motivo)}</td></tr>`;
      }).join('');
    }
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color: red;">${err.message}</td></tr>`;
    showToast(err.message, 'error');
  }
};

window.salvarNovaSenha = async function() {
  const senhaAtual = document.getElementById('prf_senha_atual').value;
  const novaSenha = document.getElementById('prf_senha_nova').value;

  toggleLoader(true);
  try {
    const res = await fetch(`/api/usuarios/${window.STATE.usuario}/senha`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ senhaAtual, novaSenha })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao alterar senha.');

    showToast(data.message, 'success');
    fecharModal('modalPerfil');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

// --- GESTÃO DE PREÇOS (CONFIGURAÇÕES) ---
window.abrirModalGestaoPrecos = async function() {
  const modal = document.getElementById('modalGestaoPrecos');
  if (!modal) return showToast('Modal HTML não encontrado.', 'error');
  
  modal.classList.remove('hidden');
  setTimeout(() => { modal.querySelector('.modal-shell').classList.add('modal-show'); }, 10);

  toggleLoader(true);
  try {
    const res = await fetch('/api/configuracoes/precos');
    const data = await res.json();
    if (res.ok) {
      document.getElementById('cfg_pbr').value = data.pbr;
      document.getElementById('cfg_chep').value = data.chep;
      document.getElementById('cfg_chapatex').value = data.chapatex;
    }
  } catch (err) {
    showToast('Erro ao carregar preços atuais.', 'error');
  } finally {
    toggleLoader(false);
  }
};

window.salvarGestaoPrecos = async function() {
  const payload = {
    pbr: document.getElementById('cfg_pbr').value,
    chep: document.getElementById('cfg_chep').value,
    chapatex: document.getElementById('cfg_chapatex').value
  };

  toggleLoader(true);
  try {
    const res = await fetch('/api/configuracoes/precos', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao salvar preços.');

    showToast(data.message, 'success');
    fecharModal('modalGestaoPrecos');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

// --- INIT ---
window.addEventListener('DOMContentLoaded', () => {
  // 1. Tema inicial
  if (localStorage.getItem('theme') === 'dark') document.body.classList.add('dark-mode');

  // Atualiza a data no header do Dashboard
  const dataAtual = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  const dashDateEl = document.getElementById('dashCurrentDate');
  if (dashDateEl) dashDateEl.textContent = dataAtual.charAt(0).toUpperCase() + dataAtual.slice(1);

  // 2. Setup do Slider (Faz o carrossel do Home funcionar corretamente via CSS/JS)
  const track = document.getElementById('homePanelsTrack');
  if (track) {
      track.style.display = 'flex';
      track.style.width = '500%';
      track.style.transition = 'transform 0.4s cubic-bezier(0.22, 1, 0.36, 1)';
  }
  document.querySelectorAll('.home-slide').forEach(s => {
      s.style.width = '20%';
      s.style.flexShrink = '0';
  });

  // 3. Verifica sessão salva (Auto Login para não ter que digitar a senha toda hora)
  const sessaoSalva = localStorage.getItem('app_sessao');
  const tokenSalvo = localStorage.getItem('app_token');
  if (sessaoSalva && tokenSalvo) {
    try {
      const data = JSON.parse(sessaoSalva);
      window.STATE.usuario = data.usuario;
      window.STATE.cargo = data.cargo;
      window.STATE.permissoes = data.permissoes || [];
      
      document.getElementById('headerUserName').textContent = data.usuario;
      document.getElementById('headerUserRole').textContent = data.cargo;
      document.getElementById('topbarWelcomeText').textContent = data.usuario;
      
      document.getElementById('topbar').classList.remove('hidden');
      document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'));
      document.getElementById('homeView').classList.remove('hidden');
      
      carregarBootstrap(); 
      checarNotificacoesNaoLidas();
      aplicarPermissoes();
    } catch (e) {
      localStorage.removeItem('app_sessao');
      localStorage.removeItem('app_token');
    }
  }
});

// --- ATALHOS GERENCIAIS ---
window.abrirModalRelatorioGeral = function() {
  document.getElementById('formRelatorioGeral').reset();
  document.getElementById('rel_resultado').classList.add('hidden');
  
  // Define data inicial e final como o dia atual (hoje)
  const dataLocal = new Date();
  const dataFormatada = dataLocal.getFullYear() + '-' + String(dataLocal.getMonth() + 1).padStart(2, '0') + '-' + String(dataLocal.getDate()).padStart(2, '0');
  
  document.getElementById('rel_data_ini').value = dataFormatada;
  document.getElementById('rel_data_fim').value = dataFormatada;

  const modal = document.getElementById('modalRelatorioGeral');
  modal.classList.remove('hidden');
  setTimeout(() => { modal.querySelector('.modal-shell').classList.add('modal-show'); }, 10);
};

window.gerarRelatorioGeral = async function() {
  const dataIni = document.getElementById('rel_data_ini').value;
  const dataFim = document.getElementById('rel_data_fim').value;
  
  if (!dataIni || !dataFim) return showToast('Preencha o período inicial e final.', 'warning');

  toggleLoader(true);
  try {
    const params = new URLSearchParams({
      dataInicial: dataIni, dataFinal: dataFim,
      tipo: document.getElementById('rel_tipo').value,
      movimento: document.getElementById('rel_movimento').value
    });
    const responsavel = document.getElementById('rel_responsavel').value.trim();
    const referencia = document.getElementById('rel_referencia').value.trim();
    if (responsavel) params.append('responsavel', responsavel);
    if (referencia) params.append('referencia', referencia);

    const res = await fetch(`/api/relatorios/extrato?${params.toString()}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao gerar relatório.');

    document.getElementById('rel_res_registros').textContent = data.resumo.totalRegistros;
    document.getElementById('rel_res_pbr').textContent = data.resumo.pbr;
    document.getElementById('rel_res_chep').textContent = data.resumo.chep;
    document.getElementById('rel_res_chap').textContent = data.resumo.chapatex;

    // Atualiza os Gráficos Visuais (Barras CSS)
    const totalOps = data.resumo.entradas + data.resumo.saidas;
    const pctEnt = totalOps ? Math.round((data.resumo.entradas / totalOps) * 100) : 0;
    const pctSai = totalOps ? Math.round((data.resumo.saidas / totalOps) * 100) : 0;
    
    document.getElementById('bar_entradas').style.width = pctEnt + '%';
    document.getElementById('bar_saidas').style.width = pctSai + '%';
    document.getElementById('lbl_entradas').textContent = pctEnt;
    document.getElementById('lbl_saidas').textContent = pctSai;

    const totalPaletes = data.resumo.pbr + data.resumo.chep + data.resumo.chapatex;
    const pctPbr = totalPaletes ? Math.round((data.resumo.pbr / totalPaletes) * 100) : 0;
    const pctChep = totalPaletes ? Math.round((data.resumo.chep / totalPaletes) * 100) : 0;
    const pctChap = totalPaletes ? Math.round((data.resumo.chapatex / totalPaletes) * 100) : 0;

    document.getElementById('bar_pbr').style.width = pctPbr + '%';
    document.getElementById('bar_chep').style.width = pctChep + '%';
    document.getElementById('bar_chap').style.width = pctChap + '%';
    document.getElementById('lbl_pbr').textContent = pctPbr;
    document.getElementById('lbl_chep').textContent = pctChep;
    document.getElementById('lbl_chap').textContent = pctChap;

    const tbody = document.getElementById('rel_tbody');
    if (data.linhas.length === 0) { tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;">Nenhum registro encontrado no período.</td></tr>'; } 
    else { tbody.innerHTML = data.linhas.map(l => `<tr><td style="white-space:nowrap;">${new Date(l.dataHora).toLocaleString('pt-BR')}</td><td>${l.tipo}</td><td><span class="badge ${l.movimento === 'ENTRADA' ? 'badge-in' : 'badge-out'}">${l.movimento}</span></td><td><strong>${escapeHTML(l.responsavel)}</strong></td><td class="text-muted">${escapeHTML(l.referencia) || '-'}</td><td>${l.pbr}</td><td>${l.chep}</td><td>${l.chapatex}</td></tr>`).join(''); }

    document.getElementById('rel_resultado').classList.remove('hidden');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.abrirModalEntregasPendentes = function() {
  const modal = document.getElementById('modalEntregasPendentes');
  modal.classList.remove('hidden');
  setTimeout(() => { modal.querySelector('.modal-shell').classList.add('modal-show'); }, 10);
  carregarEntregasPendentes(); // Auto carrega ao abrir a janela
};

window.carregarEntregasPendentes = async function() {
  toggleLoader(true);
  try {
    const res = await fetch('/api/relatorios/entregas-pendentes');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao carregar entregas pendentes.');

    const tbody = document.getElementById('entregas_pendentes_tbody');
    if (data.dados.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding: 20px;">Nenhuma entrega pendente de retorno no momento! 🎉</td></tr>';
    } else {
      tbody.innerHTML = data.dados.map(item => `<tr><td class="text-muted">${item.dataSaida ? new Date(item.dataSaida).toLocaleDateString('pt-BR') : '-'}</td><td><strong>${escapeHTML(item.ordem)}</strong></td><td class="text-muted">${escapeHTML(item.motorista) || '-'}</td><td style="color: #d97706; font-weight: 900; font-size: 15px;">${item.pbr}</td><td style="color: #2563eb; font-weight: 900; font-size: 15px;">${item.chep}</td><td style="color: #059669; font-weight: 900; font-size: 15px;">${item.chapatex}</td></tr>`).join('');
    }
    document.getElementById('entregas_pendentes_resultado').classList.remove('hidden');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.abrirModalSaldosFiliais = function() {
  document.getElementById('formSaldosFiliais').reset();
  document.getElementById('saldos_filiais_resultado').classList.add('hidden');
  
  // Pré-preenche do dia 1º do mês atual até hoje
  const dataLocal = new Date();
  const primeiroDia = new Date(dataLocal.getFullYear(), dataLocal.getMonth(), 1);
  const formataData = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  
  document.getElementById('saldos_data_ini').value = formataData(primeiroDia);
  document.getElementById('saldos_data_fim').value = formataData(dataLocal);

  const modal = document.getElementById('modalSaldosFiliais');
  modal.classList.remove('hidden');
  setTimeout(() => { modal.querySelector('.modal-shell').classList.add('modal-show'); }, 10);
};

window.gerarRelatorioSaldosFiliais = async function() {
  const dataIni = document.getElementById('saldos_data_ini').value;
  const dataFim = document.getElementById('saldos_data_fim').value;

  toggleLoader(true);
  try {
    const params = new URLSearchParams();
    if (dataIni) params.append('dataInicial', dataIni);
    if (dataFim) params.append('dataFinal', dataFim);

    const res = await fetch(`/api/relatorios/saldos-filiais?${params.toString()}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao gerar saldos.');

    const tbody = document.getElementById('saldos_tbody');
    if (data.dados.length === 0) { 
      tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding: 20px;">Nenhuma movimentação de transferência encontrada no período.</td></tr>'; 
    } else { 
      tbody.innerHTML = data.dados.map(f => `<tr><td><strong>${escapeHTML(f.filial)}</strong></td><td class="text-muted">${f.ultimaSaida ? new Date(f.ultimaSaida).toLocaleDateString('pt-BR') : '-'}</td><td class="text-muted">${f.ultimaEntrada ? new Date(f.ultimaEntrada).toLocaleDateString('pt-BR') : '-'}</td><td><span class="badge badge-out">${f.totalSaidas}</span></td><td><span class="badge badge-in">${f.totalEntradas}</span></td><td style="color: #d97706; font-weight: 900; font-size: 15px;">${f.pbrSaldo}</td><td style="color: #2563eb; font-weight: 900; font-size: 15px;">${f.chepSaldo}</td><td style="color: #059669; font-weight: 900; font-size: 15px;">${f.chapatexSaldo}</td></tr>`).join(''); 
    }

    document.getElementById('saldos_filiais_resultado').classList.remove('hidden');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};

window.abrirModalSaldosIndustrias = function() {
  document.getElementById('formSaldosIndustrias').reset();
  document.getElementById('saldos_ind_resultado').classList.add('hidden');
  
  const dataLocal = new Date();
  const primeiroDia = new Date(dataLocal.getFullYear(), dataLocal.getMonth(), 1);
  const formataData = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  
  document.getElementById('saldos_ind_data_ini').value = formataData(primeiroDia);
  document.getElementById('saldos_ind_data_fim').value = formataData(dataLocal);

  const modal = document.getElementById('modalSaldosIndustrias');
  modal.classList.remove('hidden');
  setTimeout(() => { modal.querySelector('.modal-shell').classList.add('modal-show'); }, 10);
};

window.gerarRelatorioSaldosIndustrias = async function() {
  const dataIni = document.getElementById('saldos_ind_data_ini').value;
  const dataFim = document.getElementById('saldos_ind_data_fim').value;

  toggleLoader(true);
  try {
    const params = new URLSearchParams();
    if (dataIni) params.append('dataInicial', dataIni);
    if (dataFim) params.append('dataFinal', dataFim);

    const res = await fetch(`/api/relatorios/saldos-industrias?${params.toString()}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao gerar saldos.');

    const tbody = document.getElementById('saldos_ind_tbody');
    if (data.dados.length === 0) { 
      tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding: 20px;">Nenhuma movimentação de indústria encontrada no período.</td></tr>'; 
    } else { 
      tbody.innerHTML = data.dados.map(f => `<tr><td><strong>${escapeHTML(f.industria)}</strong></td><td class="text-muted">${f.ultimaSaida ? new Date(f.ultimaSaida).toLocaleDateString('pt-BR') : '-'}</td><td class="text-muted">${f.ultimaEntrada ? new Date(f.ultimaEntrada).toLocaleDateString('pt-BR') : '-'}</td><td><span class="badge badge-out">${f.totalSaidas}</span></td><td><span class="badge badge-in">${f.totalEntradas}</span></td><td style="color: #d97706; font-weight: 900; font-size: 15px;">${f.pbrSaldo}</td><td style="color: #2563eb; font-weight: 900; font-size: 15px;">${f.chepSaldo}</td><td style="color: #059669; font-weight: 900; font-size: 15px;">${f.chapatexSaldo}</td></tr>`).join(''); 
    }
    document.getElementById('saldos_ind_resultado').classList.remove('hidden');
  } catch (err) { showToast(err.message, 'error'); }
  finally { toggleLoader(false); }
};