const NOMINATIM_URL = "https://nominatim.openstreetmap.org";
const OVERPASS_URL = "https://overpass-api.de/api/interpreter";

const cityInput = document.getElementById("city-input");
const searchBtn = document.getElementById("search-btn");
const locationBtn = document.getElementById("location-btn");
const statusEl = document.getElementById("status");
const resultsEl = document.getElementById("results");
const resultsHeader = document.getElementById("results-header");
const resultsCount = document.getElementById("results-count");
const resultsCity = document.getElementById("results-city");

searchBtn.addEventListener("click", () => {
  const city = cityInput.value.trim();
  if (!city) {
    showStatus("Please enter a city name.", "error");
    return;
  }
  searchByCity(city);
});

cityInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") searchBtn.click();
});

locationBtn.addEventListener("click", () => {
  if (!navigator.geolocation) {
    showStatus("Geolocation is not supported by your browser.", "error");
    return;
  }
  setLoading(true);
  showStatus("Getting your location...", "loading");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const { latitude: lat, longitude: lon } = pos.coords;
      reverseGeocode(lat, lon).then((cityName) => {
        cityInput.value = cityName || "";
        findHotdogs(lat, lon, cityName || "your location");
      });
    },
    (err) => {
      setLoading(false);
      showStatus("Could not get your location. Please enter a city manually.", "error");
    }
  );
});

async function searchByCity(city) {
  setLoading(true);
  showStatus(`Looking up "${city}"...`, "loading");
  resultsEl.innerHTML = "";
  hideResultsHeader();

  try {
    const coords = await geocodeCity(city);
    if (!coords) {
      setLoading(false);
      showStatus(`Could not find "${city}". Try a different city name.`, "error");
      return;
    }
    await findHotdogs(coords.lat, coords.lon, city);
  } catch (err) {
    setLoading(false);
    showStatus("Something went wrong. Please try again.", "error");
    console.error(err);
  }
}

async function geocodeCity(city) {
  const url = `${NOMINATIM_URL}/search?q=${encodeURIComponent(city)}&format=json&limit=1&featuretype=city,town,village,municipality`;
  const res = await fetch(url, {
    headers: { "Accept-Language": "en", "User-Agent": "HotdogFinder/1.0" },
  });
  const data = await res.json();
  if (!data.length) return null;
  return { lat: parseFloat(data[0].lat), lon: parseFloat(data[0].lon), displayName: data[0].display_name };
}

async function reverseGeocode(lat, lon) {
  const url = `${NOMINATIM_URL}/reverse?lat=${lat}&lon=${lon}&format=json`;
  const res = await fetch(url, {
    headers: { "Accept-Language": "en", "User-Agent": "HotdogFinder/1.0" },
  });
  const data = await res.json();
  return data.address?.city || data.address?.town || data.address?.village || null;
}

async function findHotdogs(lat, lon, cityLabel) {
  showStatus("Searching for hotdog spots...", "loading");

  // Search within ~25km radius
  const radius = 25000;

  // Overpass query: places tagged with hot_dog cuisine, or fast_food named with hotdog
  const query = `
[out:json][timeout:25];
(
  node["cuisine"="hot_dog"](around:${radius},${lat},${lon});
  way["cuisine"="hot_dog"](around:${radius},${lat},${lon});
  node["amenity"="fast_food"]["cuisine"="hot_dog"](around:${radius},${lat},${lon});
  node["amenity"="restaurant"]["cuisine"="hot_dog"](around:${radius},${lat},${lon});
  node["shop"="food"]["cuisine"="hot_dog"](around:${radius},${lat},${lon});
  node["amenity"="food_court"]["cuisine"="hot_dog"](around:${radius},${lat},${lon});
  node["name"~"[Hh]ot.?[Dd]og|[Ww]iener|[Ff]rankfurter|[Bb]rat[Ww]urst"](around:${radius},${lat},${lon});
  way["name"~"[Hh]ot.?[Dd]og|[Ww]iener|[Ff]rankfurter|[Bb]rat[Ww]urst"](around:${radius},${lat},${lon});
);
out center;
  `.trim();

  try {
    const res = await fetch(OVERPASS_URL, {
      method: "POST",
      body: query,
    });
    const data = await res.json();
    const elements = data.elements || [];

    setLoading(false);

    if (elements.length === 0) {
      showStatus(
        `No hotdog spots found near ${cityLabel}. Try a bigger city or check back later!`,
        "empty"
      );
      hideResultsHeader();
      return;
    }

    hideStatus();
    renderResults(elements, cityLabel, lat, lon);
  } catch (err) {
    setLoading(false);
    showStatus("Failed to fetch results. Please try again.", "error");
    console.error(err);
  }
}

function renderResults(elements, cityLabel, userLat, userLon) {
  const unique = deduplicateByName(elements);
  const sorted = unique.sort((a, b) => {
    const da = distanceKm(userLat, userLon, getLat(a), getLon(a));
    const db = distanceKm(userLat, userLon, getLat(b), getLon(b));
    return da - db;
  });

  resultsCount.textContent = `${sorted.length} hotdog spot${sorted.length !== 1 ? "s" : ""} found`;
  resultsCity.textContent = `near ${cityLabel}`;
  showResultsHeader();

  resultsEl.innerHTML = sorted.map((el) => cardHTML(el, userLat, userLon)).join("");
}

function cardHTML(el, userLat, userLon) {
  const tags = el.tags || {};
  const name = tags.name || "Unnamed Hotdog Spot";
  const lat = getLat(el);
  const lon = getLon(el);

  const address = buildAddress(tags);
  const type = getType(tags);
  const icon = getIcon(tags);
  const dist = distanceKm(userLat, userLon, lat, lon);
  const distLabel = dist < 1 ? `${Math.round(dist * 1000)}m away` : `${dist.toFixed(1)}km away`;

  const phone = tags.phone ? `<span class="meta-tag">📞 ${escapeHtml(tags.phone)}</span>` : "";
  const hours = tags.opening_hours ? `<span class="meta-tag">🕐 ${escapeHtml(tags.opening_hours)}</span>` : "";
  const website = tags.website
    ? `<a class="btn-map" href="${escapeHtml(tags.website)}" target="_blank" rel="noopener">Website</a>`
    : "";

  const mapsUrl = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}&zoom=17`;

  return `
<div class="card">
  <div class="card-icon">${icon}</div>
  <div class="card-body">
    <div class="card-name" title="${escapeHtml(name)}">${escapeHtml(name)}</div>
    <span class="card-type">${escapeHtml(type)}</span>
    ${address ? `<div class="card-address">📍 ${escapeHtml(address)}</div>` : ""}
    <div class="card-meta">
      <span class="meta-tag">📏 ${distLabel}</span>
      ${phone}
      ${hours}
    </div>
    <div class="card-actions">
      <a class="btn-map" href="${mapsUrl}" target="_blank" rel="noopener">View on Map</a>
      ${website}
    </div>
  </div>
</div>
  `.trim();
}

function buildAddress(tags) {
  const parts = [];
  if (tags["addr:housenumber"] && tags["addr:street"]) {
    parts.push(`${tags["addr:housenumber"]} ${tags["addr:street"]}`);
  } else if (tags["addr:street"]) {
    parts.push(tags["addr:street"]);
  }
  if (tags["addr:city"]) parts.push(tags["addr:city"]);
  return parts.join(", ");
}

function getType(tags) {
  if (tags.amenity === "fast_food") return "Fast Food";
  if (tags.amenity === "restaurant") return "Restaurant";
  if (tags.amenity === "food_court") return "Food Court";
  if (tags.amenity === "street_vendor" || tags.shop === "food") return "Vendor";
  if (tags.amenity === "cafe") return "Cafe";
  return "Hotdog";
}

function getIcon(tags) {
  if (tags.amenity === "restaurant") return "🍽️";
  if (tags.amenity === "cafe") return "☕";
  return "🌭";
}

function getLat(el) {
  return el.lat ?? el.center?.lat ?? 0;
}

function getLon(el) {
  return el.lon ?? el.center?.lon ?? 0;
}

function distanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

function deduplicateByName(elements) {
  const seen = new Set();
  return elements.filter((el) => {
    const key = (el.tags?.name || el.id).toString().toLowerCase().trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showStatus(msg, type) {
  statusEl.textContent = msg;
  statusEl.className = `status ${type}`;
}

function hideStatus() {
  statusEl.className = "status hidden";
}

function showResultsHeader() {
  resultsHeader.classList.remove("hidden");
}

function hideResultsHeader() {
  resultsHeader.classList.add("hidden");
}

function setLoading(on) {
  searchBtn.disabled = on;
  locationBtn.disabled = on;
  searchBtn.textContent = on ? "Searching..." : "Find Hotdogs";
  if (!on) resultsEl.innerHTML = "";
}
