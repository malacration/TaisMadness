(() => {
  const normalizeText = value => String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

  const resolveUrl = (baseUrl, value) => {
    if (!value || value === "-") return "";
    try {
      return new URL(value, baseUrl).toString();
    } catch {
      return "";
    }
  };

  const extractFirstUrl = value => {
    const text = String(value ?? "").trim();
    if (!text) return "";
    if (/^https?:\/\//i.test(text)) return text;
    const match = text.match(/https?:\/\/[^\s"'<>]+/i);
    if (!match) return "";
    return match[0].replace(/[),.;]+$/, "");
  };

  const pickFirstValidMediaUrl = (baseUrl, candidates) => {
    for (const candidate of candidates) {
      const url = resolveUrl(baseUrl, String(candidate || "").trim());
      if (!url) continue;
      if (/data:image\/|^about:|^javascript:/i.test(url)) continue;
      if (/(sprite|icon|logo|avatar|profile|placeholder|thumb)/i.test(url)) continue;
      return url;
    }
    return "";
  };

  const parseSrcset = srcset => {
    if (!srcset) return "";
    const entries = srcset
      .split(",")
      .map(item => item.trim())
      .map(item => {
        const [url, descriptor] = item.split(/\s+/, 2);
        const width = descriptor && descriptor.endsWith("w") ? Number(descriptor.slice(0, -1)) : 0;
        return { url, width: Number.isFinite(width) ? width : 0 };
      })
      .filter(item => item.url);

    entries.sort((a, b) => b.width - a.width);
    return entries[0]?.url || "";
  };

  const extractMediaFromHtml = (html, baseUrl) => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, "text/html");

    const metaCandidates = [
      doc.querySelector('meta[property="og:image"]')?.content,
      doc.querySelector('meta[name="og:image"]')?.content,
      doc.querySelector('meta[property="twitter:image"]')?.content,
      doc.querySelector('meta[name="twitter:image"]')?.content,
      doc.querySelector('meta[property="og:image:url"]')?.content,
      doc.querySelector('meta[name="og:image:url"]')?.content
    ];
    const metaUrl = pickFirstValidMediaUrl(baseUrl, metaCandidates);
    if (metaUrl) return metaUrl;

    const sourceCandidates = Array.from(doc.querySelectorAll("picture source[srcset], video source[src], source[srcset]"))
      .map(node => node.getAttribute("srcset") || node.getAttribute("src"))
      .filter(Boolean)
      .map(value => value.includes(",") ? parseSrcset(value) : value);
    const sourceUrl = pickFirstValidMediaUrl(baseUrl, sourceCandidates);
    if (sourceUrl) return sourceUrl;

    const videoPosterCandidates = Array.from(doc.querySelectorAll("video[poster]"))
      .map(node => node.getAttribute("poster"))
      .filter(Boolean);
    const posterUrl = pickFirstValidMediaUrl(baseUrl, videoPosterCandidates);
    if (posterUrl) return posterUrl;

    const imageCandidates = Array.from(doc.querySelectorAll("img"))
      .map(node => (
        node.getAttribute("data-src")
        || node.getAttribute("data-lazy-src")
        || parseSrcset(node.getAttribute("srcset"))
        || node.getAttribute("src")
      ))
      .filter(Boolean);
    return pickFirstValidMediaUrl(baseUrl, imageCandidates);
  };

  const formatMoney = value => {
    if (value == null || value === "") return "-";
    const cleaned = String(value).replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
    const number = Number(cleaned);
    if (Number.isNaN(number)) return String(value);
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(number);
  };

  const escapeHtml = value => String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

  window.AppUtils = {
    normalizeText,
    resolveUrl,
    extractFirstUrl,
    pickFirstValidMediaUrl,
    parseSrcset,
    extractMediaFromHtml,
    formatMoney,
    escapeHtml
  };
})();
