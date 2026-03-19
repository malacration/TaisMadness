class GoogleSpreadsheetsService {
  constructor(config) {
    this.config = config;
    this.scope = "https://www.googleapis.com/auth/spreadsheets";
    this.tokenClient = null;
    this.accessToken = "";
    this.tokenExpiresAt = 0;
    this.sessionStorageKey = `imovel_google_oauth_${this.config.googleClientId || "default"}`;
    this.restoreSessionFromStorage();
  }

  isWriteConfigured() {
    return Boolean(
      this.config.googleClientId
      && this.config.googleClientId !== "COLOQUE_AQUI_O_GOOGLE_CLIENT_ID"
    );
  }

  async waitForGoogleIdentity(maxWaitMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
      if (window.google?.accounts?.oauth2) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error("Google Identity Services não carregou. Verifique a internet e o script gsi/client.");
  }

  async ensureTokenClient() {
    if (this.tokenClient) return;
    if (!this.isWriteConfigured()) {
      throw new Error("Defina CONFIG.googleClientId para habilitar edição da planilha.");
    }

    await this.waitForGoogleIdentity();
    this.tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: this.config.googleClientId,
      scope: this.scope,
      callback: () => {}
    });
  }

  async prepareAuth() {
    if (!this.isWriteConfigured()) return false;
    await this.ensureTokenClient();
    return true;
  }

  restoreSessionFromStorage() {
    try {
      const raw = localStorage.getItem(this.sessionStorageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      this.accessToken = String(parsed.accessToken || "");
      this.tokenExpiresAt = Number(parsed.tokenExpiresAt || 0);
    } catch {
      this.accessToken = "";
      this.tokenExpiresAt = 0;
    }
  }

  persistSessionToStorage() {
    try {
      localStorage.setItem(this.sessionStorageKey, JSON.stringify({
        accessToken: this.accessToken,
        tokenExpiresAt: this.tokenExpiresAt
      }));
    } catch {
      // Ignora erro de armazenamento.
    }
  }

  clearSession() {
    this.accessToken = "";
    this.tokenExpiresAt = 0;
    try {
      localStorage.removeItem(this.sessionStorageKey);
    } catch {
      // Ignora erro de armazenamento.
    }
  }

  isAccessTokenValid() {
    return Boolean(this.accessToken) && this.tokenExpiresAt > Date.now() + 30_000;
  }

  async getAccessToken({ interactive = false } = {}) {
    if (this.isAccessTokenValid()) return this.accessToken;

    await this.ensureTokenClient();
    return this.requestAccessToken({ interactive });
  }

  requestAccessToken({ interactive = false } = {}) {
    if (!this.tokenClient) {
      return Promise.reject(new Error("Cliente OAuth do Google ainda não foi inicializado."));
    }
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error("Tempo de autenticação excedido. Tente clicar em Entrar novamente."));
      }, 30000);

      this.tokenClient.callback = tokenResponse => {
        clearTimeout(timeout);
        if (!tokenResponse || tokenResponse.error) {
          const message = tokenResponse?.error_description || tokenResponse?.error || "Falha ao autenticar com Google.";
          reject(new Error(message));
          return;
        }

        this.accessToken = tokenResponse.access_token || "";
        const expiresIn = Number(tokenResponse.expires_in || 3600);
        this.tokenExpiresAt = Date.now() + expiresIn * 1000;
        this.persistSessionToStorage();
        resolve(this.accessToken);
      };

      this.tokenClient.requestAccessToken({
        prompt: interactive ? "consent select_account" : "",
        scope: this.scope
      });
    });
  }

  async connectUser() {
    if (!this.tokenClient) {
      throw new Error("Autenticação ainda não está pronta. Aguarde e tente novamente.");
    }
    await this.requestAccessToken({ interactive: true });
  }

  hasPersistedSession() {
    return Boolean(this.accessToken);
  }

  async restoreOrRefreshSession() {
    if (this.isAccessTokenValid()) return true;
    if (!this.accessToken) return false;

    try {
      await this.getAccessToken({ interactive: false });
      return this.isAccessTokenValid();
    } catch {
      this.clearSession();
      return false;
    }
  }

  getSheetUrl(tabName = this.config.tabName) {
    if (!this.config.sheetId || this.config.sheetId === "COLOQUE_AQUI_O_ID_DA_PLANILHA") {
      throw new Error("Defina o sheetId no objeto CONFIG.");
    }

    const params = new URLSearchParams({
      sheet: tabName,
      tqx: "out:json"
    });

    return `https://docs.google.com/spreadsheets/d/${this.config.sheetId}/gviz/tq?${params.toString()}`;
  }

  parseGvizResponse(text) {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start === -1 || end === -1) {
      throw new Error("Resposta da planilha em formato inesperado.");
    }
    return JSON.parse(text.slice(start, end + 1));
  }

  rowsFromTable(table) {
    const headers = table.cols.map((col, index) => (col.label || col.id || `coluna_${index + 1}`).trim());
    const dataRows = table.rows
      .map((row, rowIndex) => {
        const obj = {};
        const values = [];
        const rawValues = [];
        headers.forEach((header, index) => {
          const cell = row.c[index];
          const rawValue = cell ? (cell.v ?? "") : "";
          const formattedValue = cell ? (cell.f ?? cell.v ?? "") : "";
          obj[header] = formattedValue;
          values.push(formattedValue);
          rawValues.push(rawValue);
        });
        obj.__values = values;
        obj.__rawValues = rawValues;
        obj.__rowNumber = rowIndex + 2;
        return obj;
      })
      .filter(row => row.__values.some(v => String(v ?? "").trim() !== ""));

    return { headers, dataRows };
  }

  async fetchSheetData(tabName = this.config.tabName) {
    const url = this.getSheetUrl(tabName);
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Erro ao acessar a planilha (${response.status}).`);
    }

    const text = await response.text();
    const gviz = this.parseGvizResponse(text);
    const table = gviz.table;

    if (!table || !Array.isArray(table.cols) || !Array.isArray(table.rows)) {
      throw new Error("A resposta da planilha não trouxe dados válidos.");
    }

    return this.rowsFromTable(table);
  }

  columnIndexToLetter(index) {
    let current = index + 1;
    let result = "";

    while (current > 0) {
      const remainder = (current - 1) % 26;
      result = String.fromCharCode(65 + remainder) + result;
      current = Math.floor((current - 1) / 26);
    }

    return result;
  }

  async updateSheetCell({ rowNumber, columnIndex, value, interactive = false }) {
    if (!Number.isInteger(rowNumber) || rowNumber < 2) {
      throw new Error("rowNumber inválido para atualizar planilha.");
    }
    if (!Number.isInteger(columnIndex) || columnIndex < 0) {
      throw new Error("columnIndex inválido para atualizar planilha.");
    }

    const token = await this.getAccessToken({ interactive });
    const columnLetter = this.columnIndexToLetter(columnIndex);
    const range = `'${String(this.config.tabName).replace(/'/g, "''")}'!${columnLetter}${rowNumber}`;
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(this.config.sheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;

    const response = await fetch(url, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=utf-8"
      },
      body: JSON.stringify({
        range,
        majorDimension: "ROWS",
        values: [[value]]
      })
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error(`Falha ao atualizar planilha (${response.status}): ${errorText || "erro desconhecido"}`);
    }
  }

  async updateSheetCells({ rowNumber, cells, interactive = false }) {
    if (!Number.isInteger(rowNumber) || rowNumber < 2) {
      throw new Error("rowNumber inválido para atualizar planilha.");
    }
    if (!Array.isArray(cells) || !cells.length) {
      throw new Error("cells inválido para atualizar planilha.");
    }

    const token = await this.getAccessToken({ interactive });
    const escapedTabName = String(this.config.tabName).replace(/'/g, "''");
    const data = cells.map(cell => {
      const columnIndex = Number(cell.columnIndex);
      if (!Number.isInteger(columnIndex) || columnIndex < 0) {
        throw new Error("columnIndex inválido para atualizar planilha.");
      }
      const columnLetter = this.columnIndexToLetter(columnIndex);
      const range = `'${escapedTabName}'!${columnLetter}${rowNumber}`;
      return {
        range,
        majorDimension: "ROWS",
        values: [[cell.value ?? ""]]
      };
    });

    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(this.config.sheetId)}/values:batchUpdate`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=utf-8"
      },
      body: JSON.stringify({
        valueInputOption: "USER_ENTERED",
        data
      })
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error(`Falha ao atualizar planilha (${response.status}): ${errorText || "erro desconhecido"}`);
    }
  }

  async updateTitleOnServer({ rowNumber, titleColumnIndex, title }) {
    return this.updateSheetCell({
      rowNumber,
      columnIndex: titleColumnIndex,
      value: title,
      interactive: true
    });
  }

  async updateImageCacheOnServer({ rowNumber, imageUrl }) {
    return this.updateSheetCell({
      rowNumber,
      columnIndex: 12,
      value: imageUrl,
      interactive: false
    });
  }

  async appendListingRow({
    title = "Imóvel sem título",
    link,
    refEndereco = "",
    mapsLink = "",
    negativo = "",
    positivo = "",
    garagem = "",
    quartos = "",
    value,
    notaAndrew = "",
    visitado = "não",
    observacoes = "",
    status = "Interessado",
    interactive = true
  }) {
    const token = await this.getAccessToken({ interactive });
    const row = new Array(15).fill("");
    row[0] = title;
    row[1] = link;
    row[2] = refEndereco;
    row[3] = mapsLink;
    row[4] = negativo;
    row[5] = positivo;
    row[6] = garagem;
    row[7] = quartos === "" ? "" : Number(quartos);
    row[8] = value === "" ? "" : Number(value);
    row[9] = notaAndrew === "" ? "" : Number(notaAndrew);
    row[10] = visitado;
    row[11] = observacoes;
    row[14] = status;

    const escapedTabName = String(this.config.tabName).replace(/'/g, "''");
    const range = `'${escapedTabName}'!A:O`;
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(this.config.sheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;

    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=utf-8"
      },
      body: JSON.stringify({
        range,
        majorDimension: "ROWS",
        values: [row]
      })
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error(`Falha ao cadastrar anúncio (${response.status}): ${errorText || "erro desconhecido"}`);
    }
  }
}

window.GoogleSpreadsheetsService = GoogleSpreadsheetsService;
