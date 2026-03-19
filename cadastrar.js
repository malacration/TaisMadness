let CONFIG = null;
let spreadsheetsService = null;

const els = {
  appRoot: document.getElementById("appRoot"),
  authGate: document.getElementById("authGate"),
  authGateMessage: document.getElementById("authGateMessage"),
  authGateLoginBtn: document.getElementById("authGateLoginBtn"),
  cadastroTitle: document.getElementById("cadastroTitle"),
  cadastroHint: document.getElementById("cadastroHint"),
  cadastroForm: document.getElementById("cadastroForm"),
  cadTitulo: document.getElementById("cadTitulo"),
  cadValor: document.getElementById("cadValor"),
  cadLink: document.getElementById("cadLink"),
  cadRefEndereco: document.getElementById("cadRefEndereco"),
  cadMaps: document.getElementById("cadMaps"),
  cadNegativo: document.getElementById("cadNegativo"),
  cadPositivo: document.getElementById("cadPositivo"),
  cadGaragem: document.getElementById("cadGaragem"),
  cadQuartos: document.getElementById("cadQuartos"),
  cadNotaAndrew: document.getElementById("cadNotaAndrew"),
  cadVisitado: document.getElementById("cadVisitado"),
  cadObservacoes: document.getElementById("cadObservacoes"),
  cadStatus: document.getElementById("cadStatus"),
  cadSalvarBtn: document.getElementById("cadSalvarBtn"),
  pageMessage: document.getElementById("pageMessage")
};

let writeAccessEnabled = false;
const modeState = {
  editRowNumber: null
};

function formatCurrencyFromDigits(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return "";
  const amount = Number(digits) / 100;
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL"
  }).format(amount);
}

function parseCurrencyValue(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return NaN;
  const normalized = raw
    .replace(/[^\d,.-]/g, "")
    .replace(/\.(?=\d{3}(\D|$))/g, "")
    .replace(",", ".");
  return Number(normalized);
}

function formatCurrencyValue(value) {
  const parsed = parseCurrencyValue(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return "";
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL"
  }).format(parsed);
}

function getEditRowFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const rowNumber = Number(params.get("row"));
  if (!Number.isInteger(rowNumber) || rowNumber < 2) return null;
  return rowNumber;
}

function setCadastroModeUI() {
  const isEdit = Number.isInteger(modeState.editRowNumber);
  if (isEdit) {
    els.cadastroTitle.textContent = `Editar anúncio #${modeState.editRowNumber}`;
    els.cadastroHint.textContent = "Atualize os campos e salve para editar o anúncio existente.";
    els.cadSalvarBtn.textContent = "Salvar alterações";
  } else {
    els.cadastroTitle.textContent = "Cadastrar anúncio";
    els.cadastroHint.textContent = "Preencha os campos para criar um novo anúncio.";
    els.cadSalvarBtn.textContent = "Cadastrar";
  }
}

function setAppLocked(locked) {
  els.authGate.hidden = !locked;
  els.authGate.classList.toggle("hidden", !locked);
  els.appRoot.classList.toggle("pointer-events-none", locked);
  els.appRoot.classList.toggle("opacity-20", locked);
}

function setAuthGateMessage(text, type = "muted") {
  const classes = {
    muted: "mt-2 text-sm text-slate-300",
    error: "mt-2 text-sm text-red-300"
  };
  els.authGateMessage.textContent = text;
  els.authGateMessage.className = classes[type] || classes.muted;
}

function setPageMessage(text, type = "muted") {
  const classes = {
    muted: "mt-4 text-sm text-slate-400",
    error: "mt-4 text-sm text-red-300",
    success: "mt-4 text-sm text-emerald-300"
  };
  els.pageMessage.textContent = text;
  els.pageMessage.className = classes[type] || classes.muted;
}

function fillFormFromRow(row) {
  const values = row.__values || [];
  els.cadTitulo.value = String(values[0] ?? "").trim();
  els.cadLink.value = String(values[1] ?? "").trim();
  els.cadRefEndereco.value = String(values[2] ?? "").trim();
  els.cadMaps.value = String(values[3] ?? "").trim();
  els.cadNegativo.value = String(values[4] ?? "").trim();
  els.cadPositivo.value = String(values[5] ?? "").trim();
  els.cadGaragem.value = String(values[6] ?? "").trim();
  els.cadQuartos.value = String(values[7] ?? "").trim();
  els.cadValor.value = formatCurrencyValue(values[8]);
  els.cadNotaAndrew.value = String(values[9] ?? "").trim();
  els.cadVisitado.value = String(values[10] ?? "").trim() || "não";
  els.cadObservacoes.value = String(values[11] ?? "").trim();
  els.cadStatus.value = String(values[14] ?? "").trim() || "Interessado";
}

async function loadEditListingIfRequested() {
  const rowNumber = getEditRowFromUrl();
  if (!rowNumber) return;
  modeState.editRowNumber = rowNumber;
  setCadastroModeUI();
  setPageMessage("Carregando dados do anúncio para edição...", "muted");

  const { dataRows } = await spreadsheetsService.fetchSheetData(CONFIG.tabName);
  const listing = dataRows.find(row => row.__rowNumber === rowNumber);
  if (!listing) {
    throw new Error(`Anúncio da linha ${rowNumber} não encontrado na planilha.`);
  }
  fillFormFromRow(listing);
  setPageMessage("Modo edição ativo.", "success");
}

function buildPayloadFromForm() {
  const title = String(els.cadTitulo.value || "").trim();
  const valueText = String(els.cadValor.value || "").trim();
  const link = String(els.cadLink.value || "").trim();
  const refEndereco = String(els.cadRefEndereco.value || "").trim();
  const mapsLink = String(els.cadMaps.value || "").trim();
  const negativo = String(els.cadNegativo.value || "").trim();
  const positivo = String(els.cadPositivo.value || "").trim();
  const garagem = String(els.cadGaragem.value || "").trim();
  const quartos = String(els.cadQuartos.value || "").trim();
  const notaAndrew = String(els.cadNotaAndrew.value || "").trim();
  const visitado = String(els.cadVisitado.value || "").trim() || "não";
  const observacoes = String(els.cadObservacoes.value || "").trim();
  const status = String(els.cadStatus.value || "").trim() || "Interessado";
  const value = parseCurrencyValue(valueText);

  if (!valueText || !link) {
    throw new Error("Informe valor e link do anúncio.");
  }
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error("Informe um valor monetário válido (ex: R$ 1.500,00).");
  }
  try {
    new URL(link);
  } catch {
    throw new Error("Informe um link de anúncio válido.");
  }
  if (mapsLink) {
    try {
      new URL(mapsLink);
    } catch {
      throw new Error("Link do Maps inválido.");
    }
  }

  return {
    title,
    value,
    link,
    refEndereco,
    mapsLink,
    negativo,
    positivo,
    garagem,
    quartos,
    notaAndrew,
    visitado,
    observacoes,
    status
  };
}

function buildUpdateCells(payload) {
  return [
    { columnIndex: 0, value: payload.title },
    { columnIndex: 1, value: payload.link },
    { columnIndex: 2, value: payload.refEndereco },
    { columnIndex: 3, value: payload.mapsLink },
    { columnIndex: 4, value: payload.negativo },
    { columnIndex: 5, value: payload.positivo },
    { columnIndex: 6, value: payload.garagem },
    { columnIndex: 7, value: payload.quartos === "" ? "" : Number(payload.quartos) },
    { columnIndex: 8, value: payload.value },
    { columnIndex: 9, value: payload.notaAndrew === "" ? "" : Number(payload.notaAndrew) },
    { columnIndex: 10, value: payload.visitado },
    { columnIndex: 11, value: payload.observacoes },
    { columnIndex: 14, value: payload.status }
  ];
}

async function connectGoogle() {
  if (!spreadsheetsService.isWriteConfigured()) {
    setAuthGateMessage("Defina CONFIG.googleClientId para habilitar login Google.", "error");
    return false;
  }

  try {
    await spreadsheetsService.connectUser();
    writeAccessEnabled = true;
    setAppLocked(false);
    setPageMessage("Conexão com Google realizada.", "success");
    return true;
  } catch (error) {
    console.error(error);
    setAuthGateMessage(error.message, "error");
    return false;
  }
}

async function initAuthFlow() {
  setAppLocked(true);
  if (!spreadsheetsService.isWriteConfigured()) {
    setAuthGateMessage("Configure o Google Client ID no CONFIG para entrar.", "error");
    return;
  }

  try {
    await spreadsheetsService.prepareAuth();
    if (await spreadsheetsService.restoreOrRefreshSession()) {
      writeAccessEnabled = true;
      setAppLocked(false);
      return;
    }
    setAuthGateMessage("Faça login com Google para liberar o cadastro.");
  } catch (error) {
    console.error(error);
    setAuthGateMessage(error.message, "error");
  }
}

async function submitCadastro(event) {
  event.preventDefault();
  let payload;
  try {
    payload = buildPayloadFromForm();
  } catch (error) {
    setPageMessage(error.message, "error");
    return;
  }

  if (!writeAccessEnabled) {
    const connected = await connectGoogle();
    if (!connected) return;
  }

  const originalText = els.cadSalvarBtn.textContent;
  els.cadSalvarBtn.disabled = true;
  els.cadSalvarBtn.textContent = "Salvando...";

  try {
    if (Number.isInteger(modeState.editRowNumber)) {
      await spreadsheetsService.updateSheetCells({
        rowNumber: modeState.editRowNumber,
        cells: buildUpdateCells(payload),
        interactive: true
      });
      setPageMessage("Anúncio atualizado com sucesso.", "success");
      return;
    }

    await spreadsheetsService.appendListingRow(payload);
    els.cadastroForm.reset();
    setPageMessage("Anúncio cadastrado com sucesso.", "success");
  } catch (error) {
    console.error(error);
    setPageMessage(error.message, "error");
  } finally {
    els.cadSalvarBtn.disabled = false;
    els.cadSalvarBtn.textContent = originalText;
  }
}

els.authGateLoginBtn.addEventListener("click", connectGoogle);
els.cadValor.addEventListener("input", () => {
  const formatted = formatCurrencyFromDigits(els.cadValor.value);
  els.cadValor.value = formatted;
});
els.cadastroForm.addEventListener("submit", submitCadastro);
setCadastroModeUI();

async function bootstrap() {
  try {
    CONFIG = await window.loadAppConfig();
    spreadsheetsService = new window.GoogleSpreadsheetsService(CONFIG);
    await initAuthFlow();
    await loadEditListingIfRequested();
  } catch (error) {
    console.error(error);
    setAppLocked(true);
    setAuthGateMessage(error.message || "Falha ao carregar configuração do app.", "error");
    setPageMessage(error.message || "Falha ao carregar configuração do app.", "error");
  }
}

bootstrap();
