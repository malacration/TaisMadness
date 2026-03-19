let CONFIG = null;
let spreadsheetsService = null;

    const {
      normalizeText,
      resolveUrl,
      extractFirstUrl,
      extractMediaFromHtml,
      formatMoney,
      escapeHtml
    } = window.AppUtils;

    const state = {
      allRows: [],
      filteredRows: [],
      headers: [],
      headerMap: {},
      imageCache: loadImageCache(),
      imageRetryAfter: {},
      imageRequestsInFlight: new Set(),
      imageSheetSyncInFlight: new Set(),
      imageSheetSyncedRows: new Set(),
      writeAccessEnabled: false
    };

    const els = {
      appRoot: document.getElementById('appRoot'),
      authGate: document.getElementById('authGate'),
      authGateMessage: document.getElementById('authGateMessage'),
      authGateLoginBtn: document.getElementById('authGateLoginBtn'),
      cadastroForm: document.getElementById('cadastroForm'),
      cadValor: document.getElementById('cadValor'),
      cadLink: document.getElementById('cadLink'),
      cadRefEndereco: document.getElementById('cadRefEndereco'),
      cadSalvarBtn: document.getElementById('cadSalvarBtn'),
      busca: document.getElementById('busca'),
      statusFiltro: document.getElementById('statusFiltro'),
      recarregarBtn: document.getElementById('recarregarBtn'),
      limparBtn: document.getElementById('limparBtn'),
      fonteInfo: document.getElementById('fonteInfo'),
      mensagem: document.getElementById('mensagem'),
      lista: document.getElementById('lista'),
      statusBar: document.querySelector('.status-bar')
    };

    function setAppLocked(locked) {
      if (els.authGate) {
        els.authGate.hidden = !locked;
        els.authGate.classList.toggle('hidden', !locked);
      }
      if (els.appRoot) {
        els.appRoot.classList.toggle('pointer-events-none', locked);
        els.appRoot.classList.toggle('opacity-20', locked);
      }
    }

    function setAuthGateMessage(text, type = 'muted') {
      if (!els.authGateMessage) return;
      const classes = {
        muted: 'mt-2 text-sm text-slate-300',
        error: 'mt-2 text-sm text-red-300'
      };
      els.authGateMessage.textContent = text;
      els.authGateMessage.className = classes[type] || classes.muted;
    }

    function setStatusBarVisible(visible) {
      if (!els.statusBar) return;
      els.statusBar.hidden = !visible;
    }

    function setFonteInfoVisible(visible) {
      if (!els.fonteInfo) return;
      els.fonteInfo.hidden = !visible;
    }

    function setMessage(text = '', type = 'muted') {
      const messageClasses = {
        muted: 'text-sm text-slate-400',
        error: 'text-sm text-red-300'
      };
      if (text) {
        setStatusBarVisible(true);
      }
      els.mensagem.textContent = text;
      els.mensagem.className = messageClasses[type] || messageClasses.muted;
      els.mensagem.hidden = !text;
    }

    function loadImageCache() {
      try {
        const saved = localStorage.getItem('imovelImageCache');
        return saved ? JSON.parse(saved) : {};
      } catch {
        return {};
      }
    }

    function saveImageCache() {
      localStorage.setItem('imovelImageCache', JSON.stringify(state.imageCache));
    }

    function isMissingTitle(value) {
      const normalized = normalizeText(value);
      return !normalized || normalized === normalizeText('Imóvel sem título');
    }

    function getRowKey(row) {
      const values = [
        getValue(row, ['Endereço', 'Endereco', 'Rua', 'Localização', 'Localizacao'], ''),
        getValue(row, ['Cidade', 'Município', 'Municipio'], ''),
        getValue(row, ['Bairro', 'Região', 'Regiao', 'Local'], ''),
        getValue(row, ['Link', 'URL', 'Anúncio', 'Anuncio'], ''),
        getValue(row, ['Observações', 'Observacoes', 'Notas', 'Comentário', 'Comentario'], '')
      ];

      return normalizeText(values.join('|')) || normalizeText(JSON.stringify(row));
    }

    function getColumnUrl(row, index) {
      const rawUrl = extractFirstUrl(row.__rawValues?.[index]);
      if (rawUrl) return rawUrl;
      return extractFirstUrl(row.__values?.[index]);
    }

    async function fetchListingImage(link) {
      if (!link || link === '-') return '';

      const directImage = resolveUrl(link, link);
      if (/\.(avif|gif|jpe?g|png|webp)(\?|#|$)/i.test(directImage)) {
        return directImage;
      }

      try {
        const directResponse = await fetch(link, { redirect: 'follow' });
        if (directResponse.ok) {
          const contentType = directResponse.headers.get('content-type') || '';
          if (contentType.startsWith('image/')) {
            return directResponse.url || directImage;
          }

          if (contentType.includes('text/html')) {
            const html = await directResponse.text();
            const mediaUrl = extractMediaFromHtml(html, directResponse.url || link);
            if (mediaUrl) return mediaUrl;
          }
        }
      } catch {
        // Em muitos domínios o navegador bloqueia por CORS.
      }

      try {
        const previewResponse = await fetch(`/api/preview-image?url=${encodeURIComponent(link)}`);
        if (previewResponse.ok) {
          const payload = await previewResponse.json();
          if (payload?.ok && payload.imageUrl) return payload.imageUrl;
        }
      } catch {
        // Sem backend (CloudFront puro), esse fallback pode não existir.
      }

      return '';
    }

    function queueImageEnrichment() {
      state.filteredRows.forEach(item => {
        const retryAfter = Number(state.imageRetryAfter[item.rowKey] || 0);
        if (!item.link || item.link === '-' || item.imagem || state.imageRequestsInFlight.has(item.rowKey) || retryAfter > Date.now()) {
          return;
        }

        state.imageRequestsInFlight.add(item.rowKey);
        fetchListingImage(item.link)
          .then(imageUrl => {
            if (!imageUrl) return;
            state.imageCache[item.rowKey] = imageUrl;
            delete state.imageRetryAfter[item.rowKey];
            saveImageCache();
            state.allRows = state.allRows.map(row => (
              row.rowKey === item.rowKey ? { ...row, imagem: imageUrl } : row
            ));
            state.filteredRows = state.filteredRows.map(row => (
              row.rowKey === item.rowKey ? { ...row, imagem: imageUrl } : row
            ));
            renderCards();

            if (
              state.writeAccessEnabled
              && spreadsheetsService.isWriteConfigured()
              && item.rowNumber >= 2
              && !state.imageSheetSyncedRows.has(item.rowNumber)
              && !state.imageSheetSyncInFlight.has(item.rowNumber)
            ) {
              state.imageSheetSyncInFlight.add(item.rowNumber);
              spreadsheetsService.updateImageCacheOnServer({
                rowNumber: item.rowNumber,
                imageUrl
              })
                .then(() => {
                  state.imageSheetSyncedRows.add(item.rowNumber);
                })
                .catch(error => {
                  console.warn(`Não foi possível salvar cache de imagem na planilha (linha ${item.rowNumber}).`, error);
                })
                .finally(() => {
                  state.imageSheetSyncInFlight.delete(item.rowNumber);
                });
            }
          })
          .catch(error => {
            delete state.imageCache[item.rowKey];
            state.imageRetryAfter[item.rowKey] = Date.now() + 2 * 60 * 1000;
            saveImageCache();
            console.warn(`Não foi possível obter imagem para ${item.link}`, error);
          })
          .finally(() => {
            state.imageRequestsInFlight.delete(item.rowKey);
          });
      });
    }

    function buildHeaderMap(headers) {
      const map = {};
      headers.forEach(header => {
        map[normalizeText(header)] = header;
      });
      return map;
    }

    function findHeader(possibleNames) {
      for (const name of possibleNames) {
        const found = state.headerMap[normalizeText(name)];
        if (found) return found;
      }
      return null;
    }

    function getValue(row, possibleNames, fallback = '-') {
      const header = findHeader(possibleNames);
      if (!header) return fallback;
      const value = row[header];
      return value == null || String(value).trim() === '' ? fallback : value;
    }

    function getColumnValue(row, index, fallback = '-') {
      const value = row.__values?.[index];
      return value == null || String(value).trim() === '' ? fallback : value;
    }

    function findHeaderIndex(possibleNames) {
      const header = findHeader(possibleNames);
      if (!header) return -1;
      return state.headers.indexOf(header);
    }

    function getTitleColumnIndex() {
      const detectedIndex = findHeaderIndex(['Título', 'Titulo', 'Imóvel', 'Imovel', 'Nome', 'Apartamento', 'Condomínio', 'Condominio']);
      return detectedIndex >= 0 ? detectedIndex : 0;
    }

    function matchesAcceptedValues(value, acceptedValues = []) {
      const normalized = normalizeText(value);
      return acceptedValues.some(item => normalizeText(item) === normalized);
    }

    function getStatusTag(status) {
      const s = normalizeText(status);
      if (s === normalizeText('Interessado')) {
        return { className: 'border border-emerald-400/30 bg-emerald-500/20 text-emerald-200', label: 'Interessado' };
      }
      if (s === normalizeText('Visitado')) {
        return { className: 'border border-amber-400/30 bg-amber-500/20 text-amber-200', label: 'Visitado' };
      }
      if (s === normalizeText('Cancelado')) {
        return { className: 'border border-red-400/30 bg-red-500/20 text-red-200', label: 'Cancelado' };
      }
      return { className: 'border border-emerald-400/30 bg-emerald-500/20 text-emerald-200', label: 'Interessado' };
    }

    function prepareRows(rows) {
      let prepared = [...rows];

      const interestHeader = findHeader([CONFIG.interestColumnName, 'interesse', 'favorito', 'gostei']);
      if (CONFIG.showOnlyInterestWhenColumnExists && interestHeader) {
        prepared = prepared.filter(row => matchesAcceptedValues(row[interestHeader], CONFIG.interestAcceptedValues));
      }

      return prepared.map(row => {
        const fallbackTitle = 'Imóvel sem título';
        const detectedTitle = getValue(row, ['Título', 'Titulo', 'Imóvel', 'Imovel', 'Nome', 'Apartamento', 'Condomínio', 'Condominio'], '');
        const titleFromDetectedColumn = String(detectedTitle ?? '').trim();
        const titleFromColumnA = String(getColumnValue(row, 0, fallbackTitle) ?? '').trim();
        const originalTitle = titleFromDetectedColumn || titleFromColumnA || fallbackTitle;
        const rowKey = getRowKey(row);
        const titulo = originalTitle;
        const bairro = getValue(row, ['Bairro', 'Região', 'Regiao', 'Local']);
        const cidade = getValue(row, ['Cidade', 'Município', 'Municipio']);
        const endereco = getValue(row, ['Endereço', 'Endereco', 'Rua', 'Localização', 'Localizacao']);
        const refEndereco = getValue(row, ['Ref Endereço', 'Ref Endereco', 'Referência', 'Referencia'], getColumnValue(row, 2, '-'));
        const mapsLink = getValue(row, ['Google Maps', 'Maps', 'Mapa', 'Localização Maps', 'Localizacao Maps'], getColumnValue(row, 3, ''));
        const imagemPlanilha = getValue(row, ['Imagem', 'Foto', 'Capa', 'Thumbnail'], '');
        const imagemCachePlanilha = getValue(
          row,
          ['Imagem Cache', 'ImagemCache', 'Thumbnail Cache', 'Thumb Cache'],
          getColumnValue(row, 12, '')
        );
        const imagem = (
          (imagemCachePlanilha && imagemCachePlanilha !== '-' ? imagemCachePlanilha : '')
          || (imagemPlanilha && imagemPlanilha !== '-' ? imagemPlanilha : '')
          || state.imageCache[rowKey]
          || ''
        );
        const aluguel = getValue(row, ['Aluguel', 'Valor aluguel', 'Valor', 'Preço', 'Preco']);
        const condominio = getValue(row, ['Condomínio', 'Condominio', 'Valor condomínio', 'Valor condominio']);
        const quartos = getValue(row, ['Quartos', 'Dormitórios', 'Dormitorios']);
        const banheiros = getValue(row, ['Banheiros', 'Bwc']);
        const vagas = getValue(row, ['Vagas', 'Garagem']);
        const area = getValue(row, ['Área', 'Area', 'Metragem', 'Área útil', 'Area util']);
        const statusFromColumnO = String(getColumnValue(row, 14, '') ?? '').trim();
        const statusFromHeader = String(getValue(row, ['Status', 'Situação', 'Situacao'], '') ?? '').trim();
        const statusRaw = statusFromColumnO || statusFromHeader;
        const status = statusRaw && statusRaw !== '-' ? statusRaw : 'Interessado';
        const checklistRaw = String(getColumnValue(row, 13, '') ?? '').trim();
        const hasChecklist = checklistRaw && checklistRaw !== '-';
        const interesse = interestHeader ? getValue(row, [interestHeader], '') : '';
        const headerLinkValue = getValue(row, ['Link', 'URL', 'Anúncio', 'Anuncio'], '');
        const link = extractFirstUrl(headerLinkValue) || getColumnUrl(row, 1) || '-';
        const observacoes = getValue(row, ['Observações', 'Observacoes', 'Notas', 'Comentário', 'Comentario'], '');
        const titleColumnIndex = getTitleColumnIndex();

        return {
          raw: row,
          rowKey,
          rowNumber: row.__rowNumber,
          titleColumnIndex,
          titulo,
          needsTitle: isMissingTitle(originalTitle),
          bairro,
          cidade,
          endereco,
          refEndereco,
          mapsLink,
          imagem,
          aluguel,
          condominio,
          quartos,
          banheiros,
          vagas,
          area,
          status,
          hasChecklist,
          interesse,
          link,
          observacoes,
          searchable: normalizeText([titulo, bairro, cidade, endereco, refEndereco, aluguel, condominio, quartos, banheiros, vagas, area, status, interesse, observacoes].join(' '))
        };
      });
    }

    function fillSelectOptions() {
      const allowedStatusValues = ['Interessado', 'Visitado', 'Cancelado'];
      const statusValues = allowedStatusValues.filter(value => (
        state.allRows.some(row => normalizeText(row.status) === normalizeText(value))
      ));
      if (!statusValues.length) {
        statusValues.push(...allowedStatusValues);
      }
      els.statusFiltro.innerHTML = '<option value="">Todos</option>' + statusValues.map(v => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join('');
    }

    function applyFilters() {
      const busca = normalizeText(els.busca.value);
      const statusFiltro = normalizeText(els.statusFiltro.value);

      state.filteredRows = state.allRows.filter(row => {
        const matchesBusca = !busca || row.searchable.includes(busca);
        const rowStatus = normalizeText(row.status);
        const matchesStatus = statusFiltro
          ? rowStatus === statusFiltro
          : rowStatus !== normalizeText('Cancelado');
        return matchesBusca && matchesStatus;
      });

      renderCards();
      queueImageEnrichment();
    }

    function buildMapsUrl(item) {
      if (item.mapsLink && item.mapsLink !== '-') {
        return item.mapsLink;
      }

      const queryParts = [item.endereco, item.bairro, item.cidade]
        .map(value => String(value ?? '').trim())
        .filter(value => value && value !== '-');

      if (!queryParts.length) return '';
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(queryParts.join(', '))}`;
    }

    function renderCards() {
      if (!state.filteredRows.length) {
        els.lista.innerHTML = `
          <div class="col-span-full rounded-2xl border border-dashed border-white/20 bg-slate-900/70 px-6 py-10 text-center text-slate-400">
            Nenhum imóvel encontrado com os filtros atuais.
          </div>
        `;
        return;
      }

      els.lista.innerHTML = state.filteredRows.map(item => {
        const tag = getStatusTag(item.status);
        const questionnaireEditUrl = `/questionario.html?row=${encodeURIComponent(item.rowNumber)}`;
        const questionnaireViewUrl = `/questionario-visualizar.html?row=${encodeURIComponent(item.rowNumber)}`;
        const cadastroEditUrl = `/cadastrar.html?row=${encodeURIComponent(item.rowNumber)}`;
        const interestTag = item.interesse && matchesAcceptedValues(item.interesse, CONFIG.interestAcceptedValues)
          ? '<span class="rounded-full border border-emerald-400/30 bg-emerald-500/20 px-2.5 py-1 text-xs font-bold tracking-wide text-emerald-200">Interesse</span>'
          : '';
        const mapsUrl = buildMapsUrl(item);
        const enderecoLabel = item.endereco && item.endereco !== '-' ? escapeHtml(item.endereco) : 'Abrir no mapa ↗';
        const location = [item.bairro !== '-' ? item.bairro : '', item.cidade !== '-' ? item.cidade : ''].filter(Boolean).join(' • ');
        const linkHtml = item.link && item.link !== '-'
          ? `<div class="grid grid-cols-1 gap-1 text-sm md:grid-cols-[110px_1fr] md:gap-2"><strong class="font-semibold text-slate-300">Link</strong><span><a class="text-emerald-300 underline-offset-2 hover:text-emerald-200 hover:underline" href="${escapeHtml(item.link)}" target="_blank" rel="noopener noreferrer">Abrir anúncio ↗</a></span></div>`
          : '';
        const observacoesHtml = item.observacoes && item.observacoes !== '-'
          ? `<div class="grid grid-cols-1 gap-1 text-sm md:grid-cols-[110px_1fr] md:gap-2"><strong class="font-semibold text-slate-300">Obs.</strong><span>${escapeHtml(item.observacoes)}</span></div>`
          : '';
        const refEnderecoHtml = item.refEndereco && item.refEndereco !== '-'
          ? `<div class="grid grid-cols-1 gap-1 text-sm md:grid-cols-[110px_1fr] md:gap-2"><strong class="font-semibold text-slate-300">Ref.</strong><span>${escapeHtml(item.refEndereco)}</span></div>`
          : '';
        const isVisited = normalizeText(item.status) === normalizeText('Visitado');
        const visitActionLabel = isVisited ? 'Ver questionário' : 'Registrar visita';
        const visitActionTarget = isVisited ? questionnaireViewUrl : questionnaireEditUrl;
        const visitActionButtonClass = isVisited
          ? 'rounded-lg border border-emerald-400/30 bg-emerald-500/20 px-3 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/30 hover:text-white'
          : 'rounded-lg border border-amber-400/30 bg-amber-500/20 px-3 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/30 hover:text-white';
        const visitActionButton = `<a class="${visitActionButtonClass}" href="${visitActionTarget}">${visitActionLabel}</a>`;
        const editListingButton = `<a class="rounded-lg border border-sky-400/30 bg-sky-500/20 px-3 py-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/30 hover:text-white" href="${cadastroEditUrl}">Editar anúncio</a>`;
        const isCanceled = normalizeText(item.status) === normalizeText('Cancelado');
        const removeListingButtonClass = isCanceled
          ? 'remove-listing-btn rounded-lg border border-emerald-400/30 bg-emerald-500/20 px-3 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/30 hover:text-white'
          : 'remove-listing-btn rounded-lg border border-red-400/30 bg-red-500/20 px-3 py-2 text-xs font-semibold text-red-200 transition hover:bg-red-500/30 hover:text-white';
        const removeListingButtonLabel = isCanceled ? 'Restaurar' : 'Remover';
        const removeListingButton = `<button class="${removeListingButtonClass}" type="button" data-row-number="${item.rowNumber}">${removeListingButtonLabel}</button>`;
        const editTitleButton = item.needsTitle
          ? `<button class="edit-title-btn rounded-lg border border-emerald-400/30 bg-emerald-500/20 px-3 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/30 hover:text-white" type="button" data-row-key="${escapeHtml(item.rowKey)}">Editar título</button>`
          : '';
        const mediaHtml = item.imagem
          ? `
            <a class="relative block w-full aspect-[16/10] max-h-64 overflow-hidden border-b border-white/10" href="${escapeHtml(item.link || '#')}" ${item.link && item.link !== '-' ? 'target="_blank" rel="noopener noreferrer"' : ''}>
              <img class="block h-full w-full max-h-64 object-cover object-center" src="${escapeHtml(item.imagem)}" alt="${escapeHtml(item.titulo)}" loading="lazy" referrerpolicy="no-referrer" />
            </a>
          `
          : `
            <div class="relative block w-full aspect-[16/10] max-h-64 overflow-hidden border-b border-white/10 bg-[linear-gradient(135deg,rgba(34,197,94,0.10),rgba(15,23,42,0.85)),repeating-linear-gradient(45deg,rgba(255,255,255,0.03)_0_12px,transparent_12px_24px)]">
              <div class="absolute inset-0 flex items-end bg-gradient-to-b from-slate-900/10 to-slate-900/80 p-4 text-sm text-slate-300">
                ${item.link && item.link !== '-' ? 'Tentando carregar imagem do anúncio' : 'Sem imagem disponível'}
              </div>
            </div>
          `;

        return `
          <article class="overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-b from-slate-800/95 to-slate-900/95 shadow-2xl">
            ${mediaHtml}
            <div class="border-b border-white/10 px-4 py-4 md:px-5">
              <div class="flex items-center justify-between gap-3">
                <h2 class="text-lg font-semibold leading-snug">${
                  `<a class="text-slate-100 transition hover:text-emerald-200" href="${questionnaireViewUrl}">${escapeHtml(item.titulo)}</a>`
                }</h2>
                <div class="flex items-center gap-2">
                  ${visitActionButton}
                  ${editListingButton}
                  ${removeListingButton}
                  ${editTitleButton}
                </div>
              </div>
              <div class="mt-1 text-sm text-slate-400">${escapeHtml(location || item.endereco || 'Local não informado')}</div>
            </div>
            <div class="grid gap-1.5 px-4 py-3 text-slate-200 md:px-5">
              <div class="mb-1 flex flex-wrap gap-2">
                <span class="rounded-full px-2.5 py-1 text-xs font-bold tracking-wide ${tag.className}">${escapeHtml(tag.label)}</span>
                ${interestTag}
              </div>
              <div class="grid grid-cols-1 gap-1 text-sm md:grid-cols-[110px_1fr] md:gap-2"><strong class="font-semibold text-slate-300">Aluguel</strong><span>${escapeHtml(formatMoney(item.aluguel))}</span></div>
              <div class="grid grid-cols-1 gap-1 text-sm md:grid-cols-[110px_1fr] md:gap-2"><strong class="font-semibold text-slate-300">Quartos</strong><span>${escapeHtml(item.quartos)}</span></div>
              <div class="grid grid-cols-1 gap-1 text-sm md:grid-cols-[110px_1fr] md:gap-2"><strong class="font-semibold text-slate-300">Vagas</strong><span>${escapeHtml(item.vagas)}</span></div>
              <div class="grid grid-cols-1 gap-1 text-sm md:grid-cols-[110px_1fr] md:gap-2"><strong class="font-semibold text-slate-300">Área</strong><span>${escapeHtml(item.area)}</span></div>
              ${refEnderecoHtml}
              <div class="grid grid-cols-1 gap-1 text-sm md:grid-cols-[110px_1fr] md:gap-2"><strong class="font-semibold text-slate-300">Endereço</strong><span>${
                mapsUrl
                  ? `<a class="inline-flex items-center gap-1 text-emerald-300 underline-offset-2 hover:text-emerald-200 hover:underline" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer"><span aria-hidden="true">📍</span><span>${enderecoLabel}</span></a>`
                  : escapeHtml(item.endereco)
              }</span></div>
              ${linkHtml}
              ${observacoesHtml}
            </div>
          </article>
        `;
      }).join('');
    }

    async function loadSheet() {
      try {
        setStatusBarVisible(true);
        setFonteInfoVisible(true);
        setMessage('Carregando planilha...', 'muted');
        els.lista.innerHTML = '<div class="col-span-full rounded-2xl border border-dashed border-white/20 bg-slate-900/70 px-6 py-10 text-center text-slate-400">Carregando dados...</div>';

        els.fonteInfo.textContent = `Fonte: aba "${CONFIG.tabName}"`;
        const { headers, dataRows } = await spreadsheetsService.fetchSheetData();
        state.headers = headers;
        state.headerMap = buildHeaderMap(headers);
        state.allRows = prepareRows(dataRows);

        fillSelectOptions();
        applyFilters();

        setMessage();
        setFonteInfoVisible(false);
        setStatusBarVisible(false);
      } catch (error) {
        console.error(error);
        setStatusBarVisible(true);
        setFonteInfoVisible(true);
        setMessage(error.message, 'error');
        els.lista.innerHTML = `
          <div class="col-span-full rounded-2xl border border-red-400/30 bg-red-950/30 px-6 py-8 text-center text-red-200">
            <strong>Não foi possível ler a planilha.</strong><br><br>
            Verifique se:<br>
            1. o <code>sheetId</code> está correto;<br>
            2. a aba se chama exatamente <code>${escapeHtml(CONFIG.tabName)}</code>;<br>
            3. a planilha está publicada/compartilhada para leitura;<br>
            4. o navegador consegue acessar o endpoint do Google Sheets.
          </div>
        `;
      }
    }

    function clearFilters() {
      els.busca.value = '';
      els.statusFiltro.value = '';
      applyFilters();
    }

    async function connectGoogleForWrite(showSuccessMessage = true) {
      if (!spreadsheetsService.isWriteConfigured()) {
        setMessage('Defina CONFIG.googleClientId para habilitar edição da planilha.', 'error');
        setAuthGateMessage('Defina CONFIG.googleClientId para habilitar login Google.', 'error');
        return false;
      }

      try {
        await spreadsheetsService.connectUser();
        state.writeAccessEnabled = true;
        setAppLocked(false);
        setAuthGateMessage('Login concluído.', 'muted');
        if (showSuccessMessage) {
          setMessage('Conexão com Google realizada. Edição habilitada.', 'muted');
        }
        return true;
      } catch (error) {
        console.error(error);
        setMessage(error.message, 'error');
        setAuthGateMessage(error.message, 'error');
        return false;
      }
    }

    async function initAuthFlow() {
      setAppLocked(true);

      if (!spreadsheetsService.isWriteConfigured()) {
        setAuthGateMessage('Configure o Google Client ID no CONFIG para entrar.', 'error');
        return;
      }

      try {
        await spreadsheetsService.prepareAuth();
        if (await spreadsheetsService.restoreOrRefreshSession()) {
          state.writeAccessEnabled = true;
          setAppLocked(false);
          await loadSheet();
          return;
        }
        setAuthGateMessage('Faça login com Google para liberar o app.');
      } catch (error) {
        console.error(error);
        setAuthGateMessage(error.message || 'Falha ao iniciar autenticação Google.', 'error');
      }
    }

    async function editMissingTitle(rowKey) {
      const item = state.allRows.find(row => row.rowKey === rowKey);
      if (!item) return;

      if (item.titleColumnIndex < 0) {
        window.alert('Não foi possível identificar a coluna de título na planilha.');
        return;
      }

      const nextTitle = window.prompt('Digite o título do imóvel:', '');
      if (nextTitle == null) return;

      const cleanedTitle = nextTitle.trim();
      if (!cleanedTitle) return;

      try {
        setMessage('Salvando título na planilha...', 'muted');

        if (!state.writeAccessEnabled) {
          const connected = await connectGoogleForWrite(false);
          if (!connected) {
            throw new Error('Conexão com Google não autorizada.');
          }
        }

        await spreadsheetsService.updateTitleOnServer({
          rowNumber: item.rowNumber,
          titleColumnIndex: item.titleColumnIndex,
          title: cleanedTitle
        });

        state.allRows = state.allRows.map(row => (
          row.rowKey === rowKey
            ? {
                ...row,
                titulo: cleanedTitle,
                needsTitle: false,
                searchable: normalizeText([
                  cleanedTitle,
                  row.bairro,
                  row.cidade,
                  row.endereco,
                  row.aluguel,
                  row.condominio,
                  row.quartos,
                  row.banheiros,
                  row.vagas,
                  row.area,
                  row.status,
                  row.interesse,
                  row.observacoes
                ].join(' '))
              }
            : row
        ));
        applyFilters();
        setMessage('Título salvo na planilha.', 'muted');
      } catch (error) {
        console.error(error);
        setMessage(error.message, 'error');
        window.alert(error.message);
      }
    }

    async function softDeleteListing(rowNumber) {
      const rowNumberInt = Number(rowNumber);
      if (!Number.isInteger(rowNumberInt) || rowNumberInt < 2) return;
      const item = state.allRows.find(row => row.rowNumber === rowNumberInt);
      if (!item) return;

      const isCanceled = normalizeText(item.status) === normalizeText('Cancelado');
      const targetStatus = isCanceled
        ? (item.hasChecklist ? 'Visitado' : 'Interessado')
        : 'Cancelado';
      const actionLabel = isCanceled ? 'restaurar' : 'remover';
      const confirmed = window.confirm(`Tem certeza que deseja ${actionLabel} o anúncio "${item.titulo}"?`);
      if (!confirmed) return;

      try {
        setMessage(isCanceled ? 'Restaurando anúncio...' : 'Removendo anúncio...', 'muted');

        if (!state.writeAccessEnabled) {
          const connected = await connectGoogleForWrite(false);
          if (!connected) {
            throw new Error('Conexão com Google não autorizada.');
          }
        }

        await spreadsheetsService.updateSheetCells({
          rowNumber: rowNumberInt,
          interactive: true,
          cells: [{ columnIndex: 14, value: targetStatus }]
        });

        state.allRows = state.allRows.map(row => (
          row.rowNumber === rowNumberInt ? { ...row, status: targetStatus } : row
        ));
        applyFilters();
        if (isCanceled) {
          setMessage(`Anúncio restaurado com status "${targetStatus}".`, 'muted');
        } else {
          setMessage('Anúncio removido com sucesso.', 'muted');
        }
      } catch (error) {
        console.error(error);
        setMessage(error.message, 'error');
      }
    }

    async function submitCadastro(event) {
      event.preventDefault();

      const value = String(els.cadValor?.value || '').trim();
      const link = String(els.cadLink?.value || '').trim();
      const refEndereco = String(els.cadRefEndereco?.value || '').trim();

      if (!value || !link) {
        setMessage('Informe valor e link do anúncio.', 'error');
        return;
      }

      if (!state.writeAccessEnabled) {
        const connected = await connectGoogleForWrite(false);
        if (!connected) {
          setMessage('Conexão com Google não autorizada.', 'error');
          return;
        }
      }

      const originalText = els.cadSalvarBtn?.textContent || 'Cadastrar';
      if (els.cadSalvarBtn) {
        els.cadSalvarBtn.disabled = true;
        els.cadSalvarBtn.textContent = 'Salvando...';
      }

      try {
        setMessage('Cadastrando anúncio...', 'muted');
        await spreadsheetsService.appendListingRow({
          value,
          link,
          refEndereco,
          status: 'Interessado'
        });
        els.cadastroForm?.reset();
        setMessage('Anúncio cadastrado com sucesso.', 'muted');
        await loadSheet();
      } catch (error) {
        console.error(error);
        setMessage(error.message, 'error');
      } finally {
        if (els.cadSalvarBtn) {
          els.cadSalvarBtn.disabled = false;
          els.cadSalvarBtn.textContent = originalText;
        }
      }
    }

    els.busca.addEventListener('input', applyFilters);
    els.statusFiltro.addEventListener('change', applyFilters);
    els.recarregarBtn.addEventListener('click', loadSheet);
    els.limparBtn.addEventListener('click', clearFilters);
    els.cadastroForm?.addEventListener('submit', submitCadastro);
    els.authGateLoginBtn?.addEventListener('click', async () => {
      const connected = await connectGoogleForWrite(true);
      if (connected) {
        setAppLocked(false);
        await loadSheet();
      }
    });
    els.lista.addEventListener('click', event => {
      const removeButton = event.target.closest('.remove-listing-btn');
      if (removeButton) {
        softDeleteListing(removeButton.dataset.rowNumber);
        return;
      }

      const button = event.target.closest('.edit-title-btn');
      if (!button) return;
      editMissingTitle(button.dataset.rowKey);
    });

    async function bootstrap() {
      try {
        CONFIG = await window.loadAppConfig();
        spreadsheetsService = new window.GoogleSpreadsheetsService(CONFIG);
        await initAuthFlow();
      } catch (error) {
        console.error(error);
        setAppLocked(true);
        setStatusBarVisible(true);
        setFonteInfoVisible(true);
        setMessage(error.message || 'Falha ao carregar configuração do app.', 'error');
        setAuthGateMessage(error.message || 'Falha ao carregar configuração do app.', 'error');
      }
    }

    bootstrap();
