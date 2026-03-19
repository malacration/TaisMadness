let CONFIG = null;
let spreadsheetsService = null;
const { escapeHtml } = window.AppUtils;

const ANSWER_OPTIONS = ["Sim", "Não", "Impossivel determinar"];

const els = {
  appRoot: document.getElementById("appRoot"),
  authGate: document.getElementById("authGate"),
  authGateMessage: document.getElementById("authGateMessage"),
  authGateLoginBtn: document.getElementById("authGateLoginBtn"),
  anuncioSelect: document.getElementById("anuncioSelect"),
  anuncioPreviewWrap: document.getElementById("anuncioPreviewWrap"),
  anuncioPreviewOpenModalBtn: document.getElementById("anuncioPreviewOpenModalBtn"),
  anuncioPreviewLink: document.getElementById("anuncioPreviewLink"),
  anuncioPreviewImage: document.getElementById("anuncioPreviewImage"),
  anuncioPreviewEmpty: document.getElementById("anuncioPreviewEmpty"),
  imageModal: document.getElementById("imageModal"),
  imageModalImage: document.getElementById("imageModalImage"),
  imageModalCloseBtn: document.getElementById("imageModalCloseBtn"),
  recarregarQuestionarioBtn: document.getElementById("recarregarQuestionarioBtn"),
  questionarioForm: document.getElementById("questionarioForm"),
  questionarioFields: document.getElementById("questionarioFields"),
  salvarQuestionarioBtn: document.getElementById("salvarQuestionarioBtn"),
  questionarioMessage: document.getElementById("questionarioMessage")
};

const state = {
  writeAccessEnabled: false,
  listings: [],
  checklistSections: [],
  flatQuestions: [],
  currentQuestionIndex: 0,
  currentAnswers: {}
};

function getDraftStorageKey(rowNumber) {
  return `taismadness_questionario_draft_${CONFIG.sheetId}_${CONFIG.tabName}_${rowNumber}`;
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
    muted: "mt-3 text-sm text-slate-400",
    error: "mt-3 text-sm text-red-300",
    success: "mt-3 text-sm text-emerald-300"
  };
  els.questionarioMessage.textContent = text;
  els.questionarioMessage.className = classes[type] || classes.muted;
}

function renderQuestionarioHtmlWithTransition(html) {
  const container = els.questionarioFields;
  if (!container) return;

  if (!container.dataset.transitionReady) {
    container.dataset.transitionReady = "1";
    container.style.opacity = "1";
    container.style.transform = "translateY(0)";
    container.style.transition = "opacity 350ms ease, transform 350ms ease";
  }

  container.style.opacity = "0";
  container.style.transform = "translateY(6px)";

  window.setTimeout(() => {
    container.innerHTML = html;
    requestAnimationFrame(() => {
      container.style.opacity = "1";
      container.style.transform = "translateY(0)";
    });
  }, 175);
}

function getFirstRowText(row) {
  const values = row.__values || [];
  for (const value of values) {
    const text = String(value ?? "").trim();
    if (text) return text;
  }
  return "";
}

function parseChecklistSections(rows) {
  const sections = [];
  let currentSection = null;
  let questionCounter = 0;

  for (const row of rows) {
    const text = getFirstRowText(row);
    if (!text) continue;

    if (!text.includes("?")) {
      currentSection = { title: text, questions: [] };
      sections.push(currentSection);
      continue;
    }

    if (!currentSection) {
      currentSection = { title: "Checklist", questions: [] };
      sections.push(currentSection);
    }

    questionCounter += 1;
    currentSection.questions.push({
      id: `q_${questionCounter}`,
      text
    });
  }

  return sections;
}

function flattenQuestions(sections) {
  return sections.flatMap(section => section.questions.map(question => ({
    ...question,
    sectionTitle: section.title
  })));
}

function parseQuestionarioJson(raw) {
  const text = String(raw ?? "").trim();
  if (!text || text === "-") return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && parsed.answers && typeof parsed.answers === "object") {
      return parsed.answers;
    }
    if (parsed && typeof parsed === "object") return parsed;
  } catch {
    return {};
  }
  return {};
}

function loadDraftAnswers(rowNumber) {
  if (!rowNumber) return {};
  try {
    const raw = localStorage.getItem(getDraftStorageKey(rowNumber));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveDraftAnswers(rowNumber, answers) {
  if (!rowNumber) return;
  try {
    localStorage.setItem(getDraftStorageKey(rowNumber), JSON.stringify(answers || {}));
  } catch {
    // ignora erro de storage
  }
}

function clearDraftAnswers(rowNumber) {
  if (!rowNumber) return;
  try {
    localStorage.removeItem(getDraftStorageKey(rowNumber));
  } catch {
    // ignora erro de storage
  }
}

function getListingTitle(row) {
  const title = String(row.__values?.[0] ?? "").trim();
  return title || "Imóvel sem título";
}

function buildListings(rows) {
  return rows.map(row => ({
    rowNumber: row.__rowNumber,
    title: getListingTitle(row),
    link: String(row.__values?.[1] ?? "").trim(),
    imageCache: String(row.__values?.[12] ?? "").trim(),
    checklistRaw: String(row.__values?.[13] ?? ""),
    status: String(row.__values?.[14] ?? "")
  }));
}

function renderListingPreview() {
  const listing = getSelectedListing();
  if (!listing) {
    els.anuncioPreviewImage.classList.add("hidden");
    els.anuncioPreviewOpenModalBtn.classList.add("hidden");
    els.anuncioPreviewEmpty.classList.remove("hidden");
    els.anuncioPreviewLink.classList.add("hidden");
    els.imageModal.classList.add("hidden");
    els.imageModal.classList.remove("flex");
    return;
  }

  const link = String(listing.link || "").trim();
  const imageUrl = String(listing.imageCache || "").trim();
  if (!imageUrl || imageUrl === "-") {
    els.anuncioPreviewImage.classList.add("hidden");
    els.anuncioPreviewOpenModalBtn.classList.add("hidden");
    els.anuncioPreviewEmpty.classList.remove("hidden");
    els.anuncioPreviewLink.classList.remove("hidden");
    els.anuncioPreviewLink.href = link && link !== "-" ? link : "#";
    els.imageModal.classList.add("hidden");
    els.imageModal.classList.remove("flex");
    return;
  }

  els.anuncioPreviewImage.src = imageUrl;
  els.imageModalImage.src = imageUrl;
  els.anuncioPreviewImage.alt = `Imagem do anúncio ${listing.title || ""}`.trim();
  els.anuncioPreviewLink.href = link && link !== "-" ? link : imageUrl;
  els.anuncioPreviewImage.classList.remove("hidden");
  els.anuncioPreviewOpenModalBtn.classList.remove("hidden");
  els.anuncioPreviewEmpty.classList.add("hidden");
  els.anuncioPreviewLink.classList.remove("hidden");
}

function openImageModalFromPreview() {
  const imageUrl = String(els.anuncioPreviewImage.src || "").trim();
  if (!imageUrl) return;
  els.imageModalImage.src = imageUrl;
  els.imageModal.classList.remove("hidden");
  els.imageModal.classList.add("flex");
}

function closeImageModal() {
  els.imageModal.classList.add("hidden");
  els.imageModal.classList.remove("flex");
}

function fillSelectOptions() {
  els.anuncioSelect.innerHTML = state.listings
    .map(item => `<option value="${item.rowNumber}">#${item.rowNumber} - ${escapeHtml(item.title)}</option>`)
    .join("");
}

function getSelectedListing() {
  const rowNumber = Number(els.anuncioSelect.value);
  return state.listings.find(item => item.rowNumber === rowNumber) || null;
}

function initAnswersFromListing() {
  const listing = getSelectedListing();
  const answersFromSheet = parseQuestionarioJson(listing?.checklistRaw || "");
  const answersFromDraft = loadDraftAnswers(listing?.rowNumber);
  state.currentAnswers = { ...answersFromSheet, ...answersFromDraft };
  let lastMissingIndex = -1;
  state.flatQuestions.forEach((question, index) => {
    if (!state.currentAnswers[question.text]) {
      lastMissingIndex = index;
    }
  });
  state.currentQuestionIndex = lastMissingIndex >= 0 ? lastMissingIndex : state.flatQuestions.length;
}

function answerButtonClasses(option, selectedValue) {
  const isSelected = selectedValue === option;
  if (option === "Sim") {
    return isSelected
      ? "border-emerald-300 bg-emerald-600 text-white shadow"
      : "border-emerald-500/40 bg-emerald-900/30 text-emerald-200 hover:bg-emerald-800/40";
  }
  if (option === "Não") {
    return isSelected
      ? "border-red-300 bg-red-600 text-white shadow"
      : "border-red-500/40 bg-red-900/30 text-red-200 hover:bg-red-800/40";
  }
  return isSelected
    ? "border-amber-300 bg-amber-500 text-slate-950 shadow"
    : "border-amber-500/40 bg-amber-900/30 text-amber-200 hover:bg-amber-800/40";
}

function renderQuestionario() {
  const listing = getSelectedListing();
  if (!listing) {
    els.salvarQuestionarioBtn.classList.remove("hidden");
    renderQuestionarioHtmlWithTransition('<p class="text-sm text-slate-400">Nenhum anúncio encontrado.</p>');
    return;
  }

  if (!state.flatQuestions.length) {
    els.salvarQuestionarioBtn.classList.remove("hidden");
    renderQuestionarioHtmlWithTransition('<p class="text-sm text-slate-400">Nenhuma pergunta encontrada na aba Checklist.</p>');
    return;
  }

  if (state.currentQuestionIndex < 0) {
    state.currentQuestionIndex = 0;
  }

  if (state.currentQuestionIndex >= state.flatQuestions.length) {
    els.salvarQuestionarioBtn.classList.add("hidden");
    renderQuestionarioHtmlWithTransition(`
      <section class="space-y-4 rounded-xl border border-emerald-400/30 bg-emerald-900/20 p-6 text-center">
        <h3 class="text-2xl font-bold text-emerald-300">Parabéns, questionário finalizado!</h3>
        <p class="text-sm text-slate-300">Revise se necessário e clique para salvar na planilha.</p>
        <div class="flex flex-col items-center gap-3 pt-2">
          <button type="submit" id="doneSubmitBtn" class="w-full max-w-md rounded-xl bg-emerald-500 px-5 py-4 text-lg font-bold text-emerald-950 transition hover:bg-emerald-600 hover:text-white">Salvar questionário</button>
          <button type="button" id="questionBackFromDoneBtn" class="rounded-lg bg-slate-700 px-3 py-2 text-sm font-semibold text-slate-100 transition hover:bg-slate-600">Voltar para última pergunta</button>
        </div>
      </section>
    `);
    setPageMessage("Questionário concluído. Falta apenas salvar.", "success");
    return;
  }
  els.salvarQuestionarioBtn.classList.remove("hidden");

  const question = state.flatQuestions[state.currentQuestionIndex];
  const selectedValue = String(state.currentAnswers[question.text] || "");
  const optionsHtml = ANSWER_OPTIONS.map(option => `
    <button
      type="button"
      data-answer="${escapeHtml(option)}"
      class="rounded-xl border px-4 py-2.5 text-sm font-semibold transition ${answerButtonClasses(option, selectedValue)}"
    >
      ${escapeHtml(option)}
    </button>
  `).join("");

  const isFirst = state.currentQuestionIndex === 0;
  const isLast = state.currentQuestionIndex === state.flatQuestions.length - 1;

  renderQuestionarioHtmlWithTransition(`
    <section class="space-y-4 rounded-xl border border-white/10 bg-slate-900/70 p-4">
      <div class="flex items-center justify-between gap-3">
        <h3 class="text-base font-semibold text-emerald-300">${escapeHtml(question.sectionTitle || "Checklist")}</h3>
        <span class="text-xs text-slate-400">Questão ${state.currentQuestionIndex + 1} de ${state.flatQuestions.length}</span>
      </div>
      <p class="text-lg font-semibold text-slate-100">${escapeHtml(question.text)}</p>
      <div class="flex flex-wrap gap-2">${optionsHtml}</div>
      <div class="flex items-center justify-between pt-2">
        <button type="button" id="questionPrevBtn" class="rounded-lg bg-slate-700 px-3 py-2 text-sm font-semibold text-slate-100 transition hover:bg-slate-600 ${isFirst ? "opacity-50 cursor-not-allowed" : ""}" ${isFirst ? "disabled" : ""}>Anterior</button>
        <button type="button" id="questionNextBtn" class="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500 ${isLast ? "opacity-50 cursor-not-allowed" : ""}" ${isLast ? "disabled" : ""}>Próxima</button>
      </div>
    </section>
  `);

  if (isLast) {
    setPageMessage("Última pergunta. Clique em Salvar questionário para concluir.", "muted");
  } else if (!selectedValue) {
    setPageMessage("Selecione uma opção para avançar.", "muted");
  } else {
    setPageMessage("", "muted");
  }
}

function collectAnswers() {
  const answers = {};
  for (const question of state.flatQuestions) {
    answers[question.text] = state.currentAnswers[question.text] || "Impossivel determinar";
  }
  return answers;
}

async function loadData() {
  const [listData, checklistData] = await Promise.all([
    spreadsheetsService.fetchSheetData(CONFIG.tabName),
    spreadsheetsService.fetchSheetData(CONFIG.checklistTabName)
  ]);

  state.listings = buildListings(listData.dataRows);
  state.checklistSections = parseChecklistSections(checklistData.dataRows);
  state.flatQuestions = flattenQuestions(state.checklistSections);
  fillSelectOptions();

  const params = new URLSearchParams(window.location.search);
  const rowParam = Number(params.get("row"));
  if (rowParam && state.listings.some(item => item.rowNumber === rowParam)) {
    els.anuncioSelect.value = String(rowParam);
  }

  initAnswersFromListing();
  renderListingPreview();
  renderQuestionario();
}

async function connectGoogle() {
  try {
    await spreadsheetsService.connectUser();
    state.writeAccessEnabled = true;
    setAppLocked(false);
    setPageMessage("Conexão com Google realizada.", "success");
    await loadData();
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
      state.writeAccessEnabled = true;
      setAppLocked(false);
      await loadData();
      return;
    }
    setAuthGateMessage("Faça login com Google para liberar o questionário.");
  } catch (error) {
    console.error(error);
    setAuthGateMessage(error.message, "error");
  }
}

async function saveQuestionario(event) {
  event.preventDefault();
  const listing = getSelectedListing();
  if (!listing) return;

  if (!state.writeAccessEnabled) {
    const connected = await connectGoogle();
    if (!connected) return;
  }

  const answers = collectAnswers();
  const payload = JSON.stringify({
    answers,
    updatedAt: new Date().toISOString()
  });

  const originalText = els.salvarQuestionarioBtn.textContent;
  els.salvarQuestionarioBtn.disabled = true;
  els.salvarQuestionarioBtn.textContent = "Salvando...";

  try {
    await spreadsheetsService.updateSheetCells({
      rowNumber: listing.rowNumber,
      interactive: false,
      cells: [
        { columnIndex: 13, value: payload },
        { columnIndex: 14, value: "Visitado" }
      ]
    });
    setPageMessage("Questionário salvo e status atualizado para Visitado.", "success");
    listing.checklistRaw = payload;
    listing.status = "Visitado";
    clearDraftAnswers(listing.rowNumber);
    window.location.href = `/questionario-visualizar.html?row=${encodeURIComponent(listing.rowNumber)}`;
  } catch (error) {
    console.error(error);
    setPageMessage(error.message, "error");
  } finally {
    els.salvarQuestionarioBtn.disabled = false;
    els.salvarQuestionarioBtn.textContent = originalText;
  }
}

els.authGateLoginBtn.addEventListener("click", connectGoogle);
els.anuncioPreviewOpenModalBtn.addEventListener("click", openImageModalFromPreview);
els.imageModalCloseBtn.addEventListener("click", closeImageModal);
els.imageModal.addEventListener("click", event => {
  if (event.target === els.imageModal) {
    closeImageModal();
  }
});
window.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    closeImageModal();
  }
});
els.recarregarQuestionarioBtn.addEventListener("click", async () => {
  try {
    await loadData();
    setPageMessage("Dados recarregados.", "muted");
  } catch (error) {
    console.error(error);
    setPageMessage(error.message, "error");
  }
});
els.anuncioSelect.addEventListener("change", () => {
  initAnswersFromListing();
  renderListingPreview();
  renderQuestionario();
});
els.questionarioFields.addEventListener("click", event => {
  const answerButton = event.target.closest("button[data-answer]");
  if (answerButton) {
    const question = state.flatQuestions[state.currentQuestionIndex];
    const listing = getSelectedListing();
    if (!question) return;
    state.currentAnswers[question.text] = answerButton.dataset.answer;
    saveDraftAnswers(listing?.rowNumber, state.currentAnswers);
    if (state.currentQuestionIndex < state.flatQuestions.length - 1) {
      state.currentQuestionIndex += 1;
    } else {
      state.currentQuestionIndex = state.flatQuestions.length;
    }
    renderQuestionario();
    return;
  }

  const prevButton = event.target.closest("#questionPrevBtn");
  if (prevButton) {
    if (state.currentQuestionIndex > 0) {
      state.currentQuestionIndex -= 1;
      renderQuestionario();
    }
    return;
  }

  const nextButton = event.target.closest("#questionNextBtn");
  if (nextButton) {
    const question = state.flatQuestions[state.currentQuestionIndex];
    if (!question) return;
    if (!state.currentAnswers[question.text]) {
      setPageMessage("Selecione uma opção para avançar.", "error");
      return;
    }
    if (state.currentQuestionIndex < state.flatQuestions.length - 1) {
      state.currentQuestionIndex += 1;
      renderQuestionario();
    }
    return;
  }

  const backFromDone = event.target.closest("#questionBackFromDoneBtn");
  if (backFromDone) {
    state.currentQuestionIndex = Math.max(0, state.flatQuestions.length - 1);
    renderQuestionario();
  }
});
els.questionarioForm.addEventListener("submit", saveQuestionario);

async function bootstrap() {
  try {
    CONFIG = await window.loadAppConfig();
    spreadsheetsService = new window.GoogleSpreadsheetsService(CONFIG);
    await initAuthFlow();
  } catch (error) {
    console.error(error);
    setAppLocked(true);
    setAuthGateMessage(error.message || "Falha ao carregar configuração do app.", "error");
    setPageMessage(error.message || "Falha ao carregar configuração do app.", "error");
  }
}

bootstrap();
