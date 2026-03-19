let CONFIG = null;
let spreadsheetsService = null;
let map = null;
let infoWindow = null;
let markers = [];

const { extractFirstUrl, escapeHtml, formatMoney, normalizeText } = window.AppUtils;

const els = {
  mapCanvas: document.getElementById("mapCanvas"),
  mapaMessage: document.getElementById("mapaMessage"),
  statusFiltroMapa: document.getElementById("statusFiltroMapa")
};

const state = {
  listings: [],
  specialPlaces: []
};

function setMapMessage(text, type = "muted") {
  const classes = {
    muted: "text-sm text-slate-400",
    error: "text-sm text-red-300",
    success: "text-sm text-emerald-300"
  };
  els.mapaMessage.textContent = text;
  els.mapaMessage.className = classes[type] || classes.muted;
}

function parseCoordinatesFromGoogleMapsUrl(rawUrl) {
  const url = String(rawUrl || "").trim();
  if (!url || url === "-") return null;

  const patterns = [
    /\/maps\/search\/(-?\d+(?:\.\d+)?),\+?(-?\d+(?:\.\d+)?)/i,
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/i,
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/i,
    /[?&]q=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/i,
    /[?&]query=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/i
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (!match) continue;
    const lat = Number(match[1]);
    const lng = Number(match[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return { lat, lng };
    }
  }

  return null;
}

function isShortGoogleMapsLink(url) {
  const text = String(url || "").trim();
  return /https?:\/\/maps\.app\.goo\.gl\//i.test(text);
}

async function resolveShortGoogleMapsLink(url) {
  if (!isShortGoogleMapsLink(url)) return String(url || "").trim();
  try {
    // Opaque response (no-cors) ainda pode expor response.url com redirect final.
    const response = await fetch(url, {
      method: "GET",
      mode: "no-cors",
      redirect: "follow",
      cache: "no-store"
    });
    return String(response.url || url).trim();
  } catch {
    return String(url || "").trim();
  }
}

async function buildListingFromRow(row) {
  const values = row.__values || [];
  const title = String(values[0] ?? "").trim() || `Anúncio #${row.__rowNumber}`;
  const listingLink = extractFirstUrl(values[1]) || "";
  const refEndereco = String(values[2] ?? "").trim();
  const mapsUrlRaw = extractFirstUrl(values[3]) || "";
  const mapsUrl = await resolveShortGoogleMapsLink(mapsUrlRaw);
  const value = String(values[8] ?? "").trim();
  const statusRaw = String(values[14] ?? "").trim();
  const status = statusRaw || "Interessado";
  const position = parseCoordinatesFromGoogleMapsUrl(mapsUrl);

  return {
    rowNumber: row.__rowNumber,
    title,
    listingLink,
    refEndereco,
    mapsUrl,
    value,
    status,
    position,
    rawValues: values
  };
}

function getMarkerIconColor(status) {
  const normalized = normalizeText(status);
  if (normalized === normalizeText("Visitado")) return "https://maps.google.com/mapfiles/ms/icons/yellow-dot.png";
  if (normalized === normalizeText("Cancelado")) return "https://maps.google.com/mapfiles/ms/icons/red-dot.png";
  return "https://maps.google.com/mapfiles/ms/icons/green-dot.png";
}

function applyStatusFilter(listings) {
  const filter = String(els.statusFiltroMapa.value || "").trim();
  if (filter === "all") return listings;
  if (!filter) {
    return listings.filter(item => normalizeText(item.status) !== normalizeText("Cancelado"));
  }
  return listings.filter(item => normalizeText(item.status) === normalizeText(filter));
}

function buildBadgeIconDataUrl({ label, bgColor, fgColor = "#ffffff", fontSize = 16 }) {
  const safeLabel = escapeHtml(label);
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
      <circle cx="20" cy="20" r="18" fill="${bgColor}" />
      <text x="20" y="24" text-anchor="middle" font-size="${fontSize}" font-family="Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji, Arial, sans-serif" font-weight="700" fill="${fgColor}">
        ${safeLabel}
      </text>
    </svg>
  `;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function buildSpecialPlaces() {
  const places = [
    {
      type: "work",
      title: "Trabalho",
      mapsUrl: CONFIG.mapsWorkUrl,
      icon: {
        url: buildBadgeIconDataUrl({ label: "🏢", bgColor: "#2563eb", fontSize: 17 }),
        scaledSize: new google.maps.Size(36, 36),
        anchor: new google.maps.Point(18, 18)
      },
      description: "Referência pessoal: trabalho"
    },
    {
      type: "parents",
      title: "Pais",
      mapsUrl: CONFIG.mapsParentsUrl,
      icon: {
        url: buildBadgeIconDataUrl({ label: "👨‍👩‍👧", bgColor: "#7c3aed", fontSize: 12 }),
        scaledSize: new google.maps.Size(36, 36),
        anchor: new google.maps.Point(18, 18)
      },
      description: "Referência pessoal: pais"
    },
    {
      type: "boyfriend",
      title: "Namorado",
      mapsUrl: CONFIG.mapsBoyfriendUrl,
      icon: {
        url: buildBadgeIconDataUrl({ label: "❤️", bgColor: "#db2777", fontSize: 16 }),
        scaledSize: new google.maps.Size(36, 36),
        anchor: new google.maps.Point(18, 18)
      },
      description: "Referência pessoal: namorado"
    }
  ];

  return places
    .map(place => {
      const position = parseCoordinatesFromGoogleMapsUrl(place.mapsUrl);
      return {
        ...place,
        position
      };
    })
    .filter(place => Boolean(place.position));
}

function clearMarkers() {
  markers.forEach(marker => marker.setMap(null));
  markers = [];
}

function renderMarkers() {
  clearMarkers();
  const filtered = applyStatusFilter(state.listings).filter(item => item.position);
  const specialPlaces = state.specialPlaces || [];

  const bounds = new google.maps.LatLngBounds();

  filtered.forEach(item => {
    const marker = new google.maps.Marker({
      map,
      position: item.position,
      title: item.title,
      icon: getMarkerIconColor(item.status)
    });

    marker.addListener("click", () => {
      const links = [];
      if (item.listingLink) {
        links.push(`<a class="text-emerald-300 hover:underline" href="${escapeHtml(item.listingLink)}" target="_blank" rel="noopener noreferrer">Abrir anúncio ↗</a>`);
      }
      if (item.mapsUrl) {
        links.push(`<a class="text-emerald-300 hover:underline" href="${escapeHtml(item.mapsUrl)}" target="_blank" rel="noopener noreferrer">Abrir no Maps ↗</a>`);
      }

      infoWindow.setContent(`
        <div style="max-width:280px;color:#0f172a">
          <div style="font-weight:700;margin-bottom:6px">${escapeHtml(item.title)}</div>
          <div style="font-size:12px;margin-bottom:6px">Status: ${escapeHtml(item.status)}</div>
          <div style="font-size:12px;margin-bottom:6px">Valor: ${escapeHtml(formatMoney(item.value || "-"))}</div>
          <div style="font-size:12px;margin-bottom:8px">${escapeHtml(item.refEndereco || "-")}</div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;font-size:12px">${links.join("")}</div>
        </div>
      `);
      infoWindow.open({ map, anchor: marker });
    });

    markers.push(marker);
    bounds.extend(item.position);
  });

  specialPlaces.forEach(place => {
    const marker = new google.maps.Marker({
      map,
      position: place.position,
      title: place.title,
      icon: place.icon
    });

    marker.addListener("click", () => {
      infoWindow.setContent(`
        <div style="max-width:260px;color:#0f172a">
          <div style="font-weight:700;margin-bottom:6px">${escapeHtml(place.title)}</div>
          <div style="font-size:12px;margin-bottom:8px">${escapeHtml(place.description)}</div>
          <a style="font-size:12px" class="text-emerald-300 hover:underline" href="${escapeHtml(place.mapsUrl)}" target="_blank" rel="noopener noreferrer">Abrir no Maps ↗</a>
        </div>
      `);
      infoWindow.open({ map, anchor: marker });
    });

    markers.push(marker);
    bounds.extend(place.position);
  });

  if (!filtered.length && !specialPlaces.length) {
    setMapMessage("Nenhum pin disponível. Verifique favoritos e links de mapa.", "muted");
    return;
  }

  map.fitBounds(bounds);
  const total = filtered.length + specialPlaces.length;
  setMapMessage(`${total} pin(s) exibido(s): ${filtered.length} favorito(s) e ${specialPlaces.length} referência(s) pessoal(is).`, "success");
}

async function loadGoogleMapsApi(apiKey) {
  if (window.google?.maps) return;
  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}`;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Falha ao carregar Google Maps API."));
    document.head.appendChild(script);
  });
}

async function loadListings() {
  const { dataRows } = await spreadsheetsService.fetchSheetData(CONFIG.tabName);
  state.listings = await Promise.all(dataRows.map(row => buildListingFromRow(row)));
}

async function bootstrap() {
  try {
    CONFIG = await window.loadAppConfig();
    spreadsheetsService = new window.GoogleSpreadsheetsService(CONFIG);

    if (!CONFIG.mapsApiKey) {
      throw new Error("Defina mapsApiKey no config.json para habilitar o mapa.");
    }

    setMapMessage("Carregando mapa...", "muted");
    await loadGoogleMapsApi(CONFIG.mapsApiKey);

    map = new google.maps.Map(els.mapCanvas, {
      center: { lat: -10.9472, lng: -62.8278 },
      zoom: 12,
      mapTypeControl: true,
      streetViewControl: false,
      fullscreenControl: true,
      styles: [
        { featureType: "poi", stylers: [{ visibility: "off" }] },
        { featureType: "transit", stylers: [{ visibility: "off" }] },
        { featureType: "road", elementType: "labels.icon", stylers: [{ visibility: "off" }] },
        { featureType: "administrative.land_parcel", stylers: [{ visibility: "off" }] }
      ]
    });
    infoWindow = new google.maps.InfoWindow();
    state.specialPlaces = buildSpecialPlaces();

    setMapMessage("Carregando anúncios da planilha...", "muted");
    await loadListings();
    renderMarkers();
  } catch (error) {
    console.error(error);
    setMapMessage(error.message || "Falha ao carregar mapa.", "error");
  }
}

els.statusFiltroMapa.addEventListener("change", renderMarkers);

bootstrap();
