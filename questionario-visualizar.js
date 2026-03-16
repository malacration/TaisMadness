let CONFIG = null;
let spreadsheetsService = null;
const { escapeHtml } = window.AppUtils;

const els = {
  pageTitle: document.getElementById("pageTitle"),
  pageMessage: document.getElementById("pageMessage"),
  anuncioPreviewWrap: document.getElementById("anuncioPreviewWrap"),
  anuncioPreviewOpenModalBtn: document.getElementById("anuncioPreviewOpenModalBtn"),
  anuncioPreviewLink: document.getElementById("anuncioPreviewLink"),
  anuncioPreviewImage: document.getElementById("anuncioPreviewImage"),
  anuncioPreviewEmpty: document.getElementById("anuncioPreviewEmpty"),
  imageModal: document.getElementById("imageModal"),
  imageModalImage: document.getElementById("imageModalImage"),
  imageModalCloseBtn: document.getElementById("imageModalCloseBtn"),
  categoryTabs: document.getElementById("categoryTabs"),
  viewFields: document.getElementById("viewFields"),
  editarLink: document.getElementById("editarLink")
};

const state = {
  sections: [],
  answers: {},
  activeTabIndex: 0
};

function setPageMessage(text, type = "muted") {
  const classes = {
    muted: "mt-3 text-sm text-slate-400",
    error: "mt-3 text-sm text-red-300",
    success: "mt-3 text-sm text-emerald-300"
  };
  els.pageMessage.textContent = text;
  els.pageMessage.className = classes[type] || classes.muted;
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

function parseAnswersFromJson(raw) {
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

function answerBadge(answer) {
  const value = String(answer || "Impossivel determinar");
  if (value === "Sim") {
    return '<span class="rounded-full border border-emerald-400/30 bg-emerald-500/20 px-2.5 py-1 text-xs font-bold text-emerald-200">Sim</span>';
  }
  if (value === "Não") {
    return '<span class="rounded-full border border-red-400/30 bg-red-500/20 px-2.5 py-1 text-xs font-bold text-red-200">Não</span>';
  }
  return '<span class="rounded-full border border-amber-400/30 bg-amber-500/20 px-2.5 py-1 text-xs font-bold text-amber-200">Impossivel determinar</span>';
}

function tabButtonClasses(isActive) {
  if (isActive) {
    return "rounded-lg border border-emerald-300/50 bg-emerald-500/30 px-3 py-2 text-sm font-semibold text-emerald-100";
  }
  return "rounded-lg border border-white/10 bg-slate-800 px-3 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-700";
}

function renderTabs() {
  if (!state.sections.length) {
    els.categoryTabs.innerHTML = "";
    return;
  }

  els.categoryTabs.innerHTML = state.sections.map((section, index) => `
    <button
      type="button"
      data-tab-index="${index}"
      class="${tabButtonClasses(index === state.activeTabIndex)}"
    >${escapeHtml(section.title)}</button>
  `).join("");
}

function renderActiveSection() {
  if (!state.sections.length) {
    els.viewFields.innerHTML = '<p class="text-sm text-slate-400">Nenhuma pergunta encontrada na aba Checklist.</p>';
    return;
  }

  const section = state.sections[state.activeTabIndex] || state.sections[0];
  const questionsHtml = section.questions.map(question => {
    const answer = state.answers[question.text] || "Impossivel determinar";
    return `
      <div class="rounded-xl border border-white/10 bg-slate-900/60 p-3">
        <p class="text-sm font-semibold text-slate-200">${escapeHtml(question.text)}</p>
        <div class="mt-2">${answerBadge(answer)}</div>
      </div>
    `;
  }).join("");

  if (!questionsHtml) {
    els.viewFields.innerHTML = `<p class="text-sm text-slate-400">A categoria "${escapeHtml(section.title)}" não possui perguntas.</p>`;
    return;
  }

  els.viewFields.innerHTML = `
    <section class="space-y-3">
      <div class="text-xs text-slate-400">${section.questions.length} pergunta(s)</div>
      <div class="space-y-3">${questionsHtml}</div>
    </section>
  `;
}

function renderViewWithTabs() {
  renderTabs();
  renderActiveSection();
}

function renderListingPreview({ link, imageCache, title }) {
  const imageUrl = String(imageCache || "").trim();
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

  const normalizedLink = String(link || "").trim();
  els.anuncioPreviewImage.src = imageUrl;
  els.imageModalImage.src = imageUrl;
  els.anuncioPreviewImage.alt = `Imagem do anúncio ${title || ""}`.trim();
  els.anuncioPreviewLink.href = normalizedLink && normalizedLink !== "-" ? normalizedLink : imageUrl;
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

async function loadView() {
  const params = new URLSearchParams(window.location.search);
  const rowNumber = Number(params.get("row"));
  if (!rowNumber) {
    setPageMessage("Anúncio não informado.", "error");
    els.viewFields.innerHTML = '<p class="text-sm text-slate-400">Selecione um anúncio na lista.</p>';
    return;
  }

  els.editarLink.href = `/questionario.html?row=${encodeURIComponent(rowNumber)}`;

  const [listData, checklistData] = await Promise.all([
    spreadsheetsService.fetchSheetData(CONFIG.tabName),
    spreadsheetsService.fetchSheetData(CONFIG.checklistTabName)
  ]);

  const listing = listData.dataRows.find(row => row.__rowNumber === rowNumber);
  if (!listing) {
    setPageMessage("Anúncio não encontrado.", "error");
    els.viewFields.innerHTML = '<p class="text-sm text-slate-400">Verifique o link acessado.</p>';
    return;
  }

  const title = String(listing.__values?.[0] ?? "").trim() || `Anúncio #${rowNumber}`;
  const link = String(listing.__values?.[1] ?? "").trim();
  const imageCache = String(listing.__values?.[12] ?? "").trim();
  const rawChecklist = String(listing.__values?.[13] ?? "");
  const answers = parseAnswersFromJson(rawChecklist);
  const sections = parseChecklistSections(checklistData.dataRows);

  els.pageTitle.textContent = `Questionário - ${title}`;
  renderListingPreview({ link, imageCache, title });
  state.sections = sections;
  state.answers = answers;
  state.activeTabIndex = 0;
  renderViewWithTabs();
  setPageMessage("Visualização completa carregada.", "success");
}

els.categoryTabs.addEventListener("click", event => {
  const button = event.target.closest("[data-tab-index]");
  if (!button) return;
  const tabIndex = Number(button.dataset.tabIndex);
  if (!Number.isInteger(tabIndex) || tabIndex < 0 || tabIndex >= state.sections.length) return;
  state.activeTabIndex = tabIndex;
  renderViewWithTabs();
});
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

async function bootstrap() {
  try {
    CONFIG = await window.loadAppConfig();
    spreadsheetsService = new window.GoogleSpreadsheetsService(CONFIG);
    await loadView();
  } catch (error) {
    console.error(error);
    setPageMessage(error.message || "Falha ao carregar configuração do app.", "error");
  }
}

bootstrap();
