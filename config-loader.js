(() => {
  const DEFAULT_CONFIG = {
    sheetId: "",
    tabName: "Lista de imoveis",
    checklistTabName: "Checklist",
    mapsApiKey: "",
    mapsWorkUrl: "",
    mapsParentsUrl: "",
    mapsBoyfriendUrl: "",
    googleClientId: "",
    interestColumnName: "Interesse",
    interestAcceptedValues: ["sim", "yes", "true", "1", "interesse", "quero", "favorito"],
    activeColumnName: "Status",
    activeAcceptedValues: ["ativo", "disponível", "disponivel", "em análise", "analise", "interesse"],
    showOnlyInterestWhenColumnExists: false
  };

  let configPromise = null;

  async function loadAppConfig() {
    if (configPromise) return configPromise;

    configPromise = (async () => {
      const response = await fetch("/config.json", { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`Falha ao carregar config.json (${response.status}).`);
      }
      const payload = await response.json();
      if (!payload || typeof payload !== "object") {
        throw new Error("config.json inválido.");
      }
      return { ...DEFAULT_CONFIG, ...payload };
    })();

    return configPromise;
  }

  window.loadAppConfig = loadAppConfig;
})();
