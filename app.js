(function () {
  'use strict';

  /**
   * 全局配置（坐标系统一采用 GCJ-02，与高德瓦片 100% 对齐无偏移）
   * 日后如需升级高德 JS API 真实驾车/步行路线规划，填入 amapKey 即可无缝扩展。
   */
  const CONFIG = (window.WINSTON_MAP_CONFIG = {
    coordSystem: 'GCJ-02',
    amapKey: '', // 预留高德 JS API Key 扩展位
    dataUrl: 'data/places.json',
    // 访问密码的 SHA-256 哈希值（源码不含明文密码）
    passwordHash: 'ea66f06bd8d37bbf7f74fcf064cd23af4aa104eadb0aa13684484b88a7e1c202',
    authStorageKey: 'winston_map_auth_v1',
    localPlacesKey: 'winston_map_local_places_v1',
    defaultCenter: [29.835, 121.56], // 宁波（GCJ-02）
    defaultZoom: 12
  });

  // ── State ──
  const state = {
    unlocked: false,
    remotePlaces: [],
    localPlaces: [],
    dataUpdatedAt: '',
    filterStatus: 'all',
    filterCategory: 'all',
    drawerExpanded: false,
    activeLayerKey: 'radar', // 'radar' | 'satellite' | 'atlas'
    measureMode: false,
    measureStart: null, // { lat, lng, label }
    measureEnd: null,   // { lat, lng, label }
    pickMode: false,
    draftCoord: null,   // { lat, lng }
    addStatus: 'visited',
    addCategory: '校园',
    selectedPlaceId: null
  };

  let map = null;
  let baseLayers = {};
  let markersLayer = null;
  let measureLayer = null;
  let draftMarker = null;
  const markerById = new Map();
  let toastTimer = null;

  // ── DOM Refs ──
  const $ = (id) => document.getElementById(id);

  const els = {
    mapEl: $('map'),
    lockOverlay: $('lock-overlay'),
    lockCard: document.querySelector('.lock-card'),
    lockForm: $('lock-form'),
    lockInput: $('lock-input'),
    lockError: $('lock-error'),
    appUi: $('app-ui'),
    cntVisited: $('cnt-visited'),
    cntWishlist: $('cnt-wishlist'),
    statChips: $('stat-chips'),
    tabMap: $('tab-map'),
    tabPlaces: $('tab-places'),
    btnMeasure: $('btn-measure'),
    btnAdd: $('btn-add'),
    btnLock: $('btn-lock'),
    btnFit: $('btn-fit'),
    pickBanner: $('pick-banner'),
    btnCancelPick: $('btn-cancel-pick'),
    measureCard: $('measure-card'),
    measureBody: $('measure-body'),
    btnMeasureClear: $('btn-measure-clear'),
    btnMeasureExit: $('btn-measure-exit'),
    drawer: $('drawer'),
    drawerHandle: $('drawer-handle'),
    drawerHeading: $('drawer-heading'),
    drawerChevron: $('drawer-chevron'),
    localSyncBar: $('local-sync-bar'),
    localSyncText: $('local-sync-text'),
    btnCopyAllLocal: $('btn-copy-all-local'),
    statusFilter: $('status-filter'),
    categoryFilter: $('category-filter'),
    placesList: $('places-list'),
    dataUpdatedLabel: $('data-updated-label'),
    addModal: $('add-modal'),
    addPlaceForm: $('add-place-form'),
    addCoordText: $('add-coord-text'),
    addName: $('add-name'),
    addDate: $('add-date'),
    addNote: $('add-note'),
    addStatusSeg: $('add-status-seg'),
    addCatPicker: $('add-cat-picker'),
    btnRepick: $('btn-repick'),
    btnCloseAdd: $('btn-close-add'),
    btnAddCancel: $('btn-add-cancel'),
    toast: $('toast')
  };

  // ── Utilities ──
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function todayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function showToast(msg, durationMs) {
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.add('hidden');
    }, durationMs || 2400);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {
      // Fallback below
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (_) {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  /**
   * SHA-256 哈希（优先 Web Crypto，非安全上下文下自动回退纯 JS 实现）
   */
  async function sha256Hex(message) {
    if (window.crypto && window.crypto.subtle) {
      const data = new TextEncoder().encode(message);
      const hashBuffer = await window.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
    return sha256Fallback(message);
  }

  function sha256Fallback(ascii) {
    function rightRotate(value, amount) {
      return (value >>> amount) | (value << (32 - amount));
    }
    const bytes = new TextEncoder().encode(ascii);
    let str = '';
    for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
    const maxWord = Math.pow(2, 32);
    const words = [];
    const bitLen = str.length * 8;
    const hash = [
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ];
    const k = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    str += '\x80';
    while ((str.length % 64) - 56) str += '\x00';
    for (let i = 0; i < str.length; i++) {
      words[i >> 2] |= str.charCodeAt(i) << ((3 - (i % 4)) * 8);
    }
    words[words.length] = (bitLen / maxWord) | 0;
    words[words.length] = bitLen;

    for (let j = 0; j < words.length;) {
      const w = words.slice(j, (j += 16));
      const oldHash = hash.slice(0);
      for (let i = 0; i < 64; i++) {
        const w15 = w[i - 15], w2 = w[i - 2];
        const a = hash[0], e = hash[4];
        const temp1 =
          hash[7] +
          (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
          ((e & hash[5]) ^ (~e & hash[6])) +
          k[i] +
          (w[i] =
            i < 16
              ? w[i]
              : (w[i - 16] +
                  (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                  w[i - 7] +
                  (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
                0);
        const temp2 =
          (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
          ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash.unshift((temp1 + temp2) | 0);
        hash[4] = (hash[4] + temp1) | 0;
        hash.pop();
      }
      for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
    }
    let out = '';
    for (let i = 0; i < 8; i++) {
      for (let j = 3; j + 1; j--) {
        const b = (hash[i] >> (j * 8)) & 255;
        out += (b < 16 ? '0' : '') + b.toString(16);
      }
    }
    return out;
  }

  /**
   * Haversine 球面距离公式（返回米）
   */
  function haversineMeters(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  function formatDistance(meters) {
    if (meters < 1000) {
      return `${Math.round(meters)} M`;
    }
    return `${(meters / 1000).toFixed(2)} KM`;
  }

  function formatDuration(hours) {
    const mins = Math.max(1, Math.round(hours * 60));
    if (mins < 60) return `${mins} MIN`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}H ${m}M` : `${h}H`;
  }

  function estimateTravelTimes(meters) {
    const km = meters / 1000;
    return {
      walk: formatDuration(km / 5),   // 5 km/h
      bike: formatDuration(km / 15),  // 15 km/h
      drive: formatDuration(km / 40)  // 40 km/h
    };
  }

  // Expose helper for automated testing / inspection
  window.WINSTON_MAP_UTILS = {
    haversineMeters,
    formatDistance,
    estimateTravelTimes,
    sha256Hex
  };

  // ── GTA V Category Blip SVG Icons ──
  function getCategoryGlyphSvg(category) {
    const cat = String(category || '').trim();
    // 校园 / 地标: Graduation cap / Monument
    if (cat === '校园' || cat === '地标' || cat === '学校') {
      return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3 1 9l11 6 9-4.91V17h2V9L12 3zm-6.5 9.28V16c0 2 3 3.5 6.5 3.5s6.5-1.5 6.5-3.5v-3.72L12 15.8 5.5 12.28z"/></svg>';
    }
    // 美食: Fork & Knife
    if (cat === '美食' || cat === '餐饮') {
      return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 2v8.5c0 1.4 1 2.6 2.2 2.9V22h2v-8.6c1.2-.3 2.2-1.5 2.2-2.9V2h-1.6v6.5h-1.1V2H9.3v6.5H8.6V2H7zm9.5 0c-1.9 0-3 1.9-3 4.8V13h2v9h2V2h-1z"/></svg>';
    }
    // 购物 / 商圈: Shopping Bag
    if (cat === '购物' || cat === '商圈') {
      return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18 6h-2a4 4 0 0 0-8 0H6L4 21h16L18 6zm-6-2a2 2 0 0 1 2 2h-4a2 2 0 0 1 2-2zm-3 7a1 1 0 1 1 0-2 1 1 0 0 1 0 2zm6 0a1 1 0 1 1 0-2 1 1 0 0 1 0 2z"/></svg>';
    }
    // 住宿: Bed / Safehouse
    if (cat === '住宿' || cat === '酒店') {
      return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 7v11h2v-3h14v3h2v-6a4 4 0 0 0-4-4h-6v5H5V7H3zm5 5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"/></svg>';
    }
    // 景点 / 游玩: Camera / Sightseeing Landmark
    if (cat === '景点' || cat === '游玩') {
      return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9 4 7.2 6H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3.2L15 4H9zm3 13a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9zm0-2.2a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z"/></svg>';
    }
    // 旅行: Plane / Compass
    if (cat === '旅行') {
      return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z"/></svg>';
    }
    // 默认: GTA 5-Point Star
    return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.3l-5.9 3.2 1.2-6.5-4.8-4.6 6.6-.9L12 2.5z"/></svg>';
  }

  // ── Local Places Persistence ──
  function loadLocalPlaces() {
    try {
      const raw = localStorage.getItem(CONFIG.localPlacesKey);
      const parsed = JSON.parse(raw || '[]');
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((p) => p && typeof p.name === 'string' && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)))
        .map((p) => ({ ...p, lat: Number(p.lat), lng: Number(p.lng), _local: true }));
    } catch (_) {
      return [];
    }
  }

  function saveLocalPlaces(items) {
    state.localPlaces = items.map((p) => ({ ...p, _local: true }));
    try {
      localStorage.setItem(
        CONFIG.localPlacesKey,
        JSON.stringify(state.localPlaces.map(({ _local, ...rest }) => rest))
      );
    } catch (_) {
      // ignore quota errors
    }
  }

  function getAllPlaces() {
    const remoteIds = new Set(state.remotePlaces.map((p) => p.id));
    const uniqueLocal = state.localPlaces.filter((p) => !remoteIds.has(p.id));
    return [...uniqueLocal, ...state.remotePlaces];
  }

  function getFilteredPlaces() {
    return getAllPlaces().filter((p) => {
      if (state.filterStatus !== 'all' && p.status !== state.filterStatus) return false;
      if (state.filterCategory !== 'all' && p.category !== state.filterCategory) return false;
      return true;
    });
  }

  // ── Top Pause Menu Tab Sync ──
  function syncNavTabs() {
    const mapActive = !state.drawerExpanded && !state.measureMode && !state.pickMode;
    els.tabMap.classList.toggle('active', mapActive);
    els.tabPlaces.classList.toggle('active', state.drawerExpanded);
    els.btnMeasure.classList.toggle('gps-active', state.measureMode);
    els.btnAdd.classList.toggle('pin-active', state.pickMode);
  }

  // ── Map Setup ──
  function applyMapModeClass(modeKey) {
    els.mapEl.classList.remove('map-mode-radar', 'map-mode-satellite', 'map-mode-atlas');
    els.mapEl.classList.add(`map-mode-${modeKey}`);
  }

  function initMap() {
    if (map) return;

    map = L.map('map', {
      center: CONFIG.defaultCenter,
      zoom: CONFIG.defaultZoom,
      zoomControl: false,
      attributionControl: true
    });
    if (map.attributionControl && map.attributionControl.setPrefix) {
      map.attributionControl.setPrefix(false);
    }

    const amapRadar = L.tileLayer(
      'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
      {
        subdomains: ['1', '2', '3', '4'],
        maxZoom: 18,
        minZoom: 3,
        attribution: 'AMAP RADAR // GCJ-02'
      }
    );

    const amapAtlas = L.tileLayer(
      'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
      {
        subdomains: ['1', '2', '3', '4'],
        maxZoom: 18,
        minZoom: 3,
        attribution: 'AMAP ATLAS // GCJ-02'
      }
    );

    const amapSatImg = L.tileLayer(
      'https://wprd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scl=1&style=6&x={x}&y={y}&z={z}',
      {
        subdomains: ['1', '2', '3', '4'],
        maxZoom: 18,
        minZoom: 3,
        attribution: 'AMAP SATELLITE // GCJ-02'
      }
    );

    const amapSatRoad = L.tileLayer(
      'https://wprd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scl=1&style=8&x={x}&y={y}&z={z}',
      {
        subdomains: ['1', '2', '3', '4'],
        maxZoom: 18,
        minZoom: 3
      }
    );

    baseLayers = {
      radar: amapRadar,
      satellite: L.layerGroup([amapSatImg, amapSatRoad]),
      atlas: amapAtlas
    };

    state.activeLayerKey = 'radar';
    applyMapModeClass('radar');
    baseLayers.radar.addTo(map);
    markersLayer = L.layerGroup().addTo(map);
    measureLayer = L.layerGroup().addTo(map);

    map.on('click', onMapClick);
  }

  function switchLayer(key) {
    if (!map || !baseLayers[key] || state.activeLayerKey === key) return;
    map.removeLayer(baseLayers[state.activeLayerKey]);
    baseLayers[key].addTo(map);
    state.activeLayerKey = key;
    applyMapModeClass(key);

    document.querySelectorAll('.layer-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.layer === key);
    });
  }

  // ── GTA V Blip DivIcon ──
  function createBlipIcon(place, isSelected) {
    const statusCls = place.status === 'visited' ? 'visited' : 'wishlist';
    const glyph = getCategoryGlyphSvg(place.category);
    const selectedCls = isSelected ? ' is-selected' : '';
    const html = `
      <div class="gta-blip-wrap${selectedCls}" data-blip-id="${esc(place.id)}">
        <span class="gta-reticle" aria-hidden="true">
          <i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i>
        </span>
        <div class="gta-blip ${statusCls}">
          ${glyph}
          ${place._local ? '<span class="gta-blip-local-pip" title="本地暂存"></span>' : ''}
        </div>
      </div>
    `;

    return L.divIcon({
      className: 'custom-pin-wrap',
      html,
      iconSize: [42, 42],
      iconAnchor: [21, 21],
      popupAnchor: [0, -21]
    });
  }

  function setMarkerSelected(placeId, selected) {
    const marker = markerById.get(placeId);
    if (!marker) return;
    const root = marker.getElement();
    if (!root) return;
    const wrap = root.querySelector('.gta-blip-wrap');
    if (wrap) wrap.classList.toggle('is-selected', selected);
  }

  function buildPopupHtml(place) {
    const isVisited = place.status === 'visited';
    const statusCls = isVisited ? 'visited' : 'wishlist';
    const statusLabel = isVisited ? 'VISITED · 去过' : 'WISHLIST · 想去';
    return `
      <div class="pop-card">
        <div class="pop-header">
          <div class="pop-status-bar">
            <span class="tag ${statusCls}">${statusLabel}</span>
            ${place._local ? '<span class="tag local">LOCAL STAGED</span>' : ''}
          </div>
          <div class="pop-title">${esc(place.name)}</div>
        </div>
        <div class="pop-rows">
          <div class="pop-row">
            <span class="pop-k">CATEGORY</span>
            <span class="pop-v">${esc(place.category || '其他')}</span>
          </div>
          ${place.date ? `
          <div class="pop-row">
            <span class="pop-k">DATE</span>
            <span class="pop-v">${esc(place.date)}</span>
          </div>` : ''}
          <div class="pop-row">
            <span class="pop-k">GCJ-02</span>
            <span class="pop-v">${place.lat.toFixed(4)}, ${place.lng.toFixed(4)}</span>
          </div>
        </div>
        ${place.note ? `<div class="pop-note">${esc(place.note)}</div>` : ''}
        <div class="pop-actions">
          <button type="button" class="mini-btn purple" data-pop-act="measure-start" data-id="${esc(place.id)}">设为起点 A</button>
          <button type="button" class="mini-btn purple" data-pop-act="measure-end" data-id="${esc(place.id)}">设为终点 B</button>
          ${place._local ? `<button type="button" class="mini-btn" data-pop-act="copy" data-id="${esc(place.id)}">复制同步</button>` : ''}
          ${place._local ? `<button type="button" class="mini-btn danger" data-pop-act="delete" data-id="${esc(place.id)}">删除</button>` : ''}
        </div>
      </div>
    `;
  }

  function renderAll() {
    const all = getAllPlaces();
    const visitedCnt = all.filter((p) => p.status === 'visited').length;
    const wishlistCnt = all.filter((p) => p.status === 'wishlist').length;

    els.cntVisited.textContent = String(visitedCnt);
    els.cntWishlist.textContent = String(wishlistCnt);

    // Local sync banner
    const localCnt = state.localPlaces.length;
    if (localCnt > 0) {
      els.localSyncBar.classList.remove('hidden');
      els.localSyncText.textContent = `LOCAL STAGED // ${localCnt} 条待同步`;
    } else {
      els.localSyncBar.classList.add('hidden');
    }

    const filtered = getFilteredPlaces();
    els.drawerHeading.textContent = `BLIPS INDEX // ${filtered.length} 处足迹`;

    renderMarkers(filtered);
    renderPlacesList(filtered);
  }

  function renderMarkers(places) {
    if (!markersLayer) return;
    markersLayer.clearLayers();
    markerById.clear();

    for (const p of places) {
      const marker = L.marker([p.lat, p.lng], {
        icon: createBlipIcon(p, state.selectedPlaceId === p.id)
      });

      marker.bindPopup(buildPopupHtml(p), {
        maxWidth: 280,
        autoPanPaddingTopLeft: [16, 130],
        autoPanPaddingBottomRight: [16, 64]
      });

      marker.on('popupopen', () => {
        if (state.selectedPlaceId && state.selectedPlaceId !== p.id) {
          setMarkerSelected(state.selectedPlaceId, false);
        }
        state.selectedPlaceId = p.id;
        setMarkerSelected(p.id, true);
      });

      marker.on('popupclose', () => {
        if (state.selectedPlaceId === p.id) {
          state.selectedPlaceId = null;
        }
        setMarkerSelected(p.id, false);
      });

      marker.on('click', (ev) => {
        if (state.measureMode) {
          L.DomEvent.stopPropagation(ev);
          marker.closePopup();
          addMeasurePoint({ lat: p.lat, lng: p.lng, label: p.name, isPlace: true });
        }
      });

      marker.addTo(markersLayer);
      markerById.set(p.id, marker);
    }
  }

  function renderPlacesList(places) {
    if (!places.length) {
      els.placesList.innerHTML = '<div class="empty-state">NO BLIPS MATCH FILTER // 点击顶部 + PIN 标记新地点</div>';
      return;
    }

    els.placesList.innerHTML = places
      .map((p) => {
        const statusCls = p.status === 'visited' ? 'visited' : 'wishlist';
        const statusText = p.status === 'visited' ? 'VISITED' : 'WISHLIST';
        const glyph = getCategoryGlyphSvg(p.category);
        return `
          <div class="place-card ${statusCls}" data-place-id="${esc(p.id)}" role="button" tabindex="0">
            <div class="place-card-main">
              <div class="place-card-top">
                <span class="place-mini-blip ${statusCls}" aria-hidden="true">${glyph}</span>
                <span class="place-name">${esc(p.name)}</span>
              </div>
              <div class="place-meta">
                <span class="tag ${statusCls}">${statusText}</span>
                <span class="tag">${esc(p.category || '其他')}</span>
                ${p._local ? '<span class="tag local">LOCAL</span>' : ''}
                ${p.date ? `<span>${esc(p.date)}</span>` : ''}
              </div>
              ${p.note ? `<div class="place-note">${esc(p.note)}</div>` : ''}
            </div>
            <div class="place-card-acts">
              <button type="button" class="mini-btn purple" data-list-act="measure" data-id="${esc(p.id)}">GPS</button>
              ${p._local ? `<button type="button" class="mini-btn" data-list-act="copy" data-id="${esc(p.id)}">复制</button>` : ''}
            </div>
          </div>
        `;
      })
      .join('');
  }

  function fitAllPlaces(animate) {
    if (!map) return;
    const pts = getFilteredPlaces();
    if (!pts.length) {
      map.setView(CONFIG.defaultCenter, CONFIG.defaultZoom, { animate: Boolean(animate) });
      return;
    }
    if (pts.length === 1) {
      map.setView([pts[0].lat, pts[0].lng], 14, { animate: Boolean(animate) });
      return;
    }
    const bounds = L.latLngBounds(pts.map((p) => [p.lat, p.lng]));
    map.fitBounds(bounds, {
      paddingTopLeft: [46, 136],
      paddingBottomRight: [46, 110],
      maxZoom: 15,
      animate: Boolean(animate)
    });
  }

  function focusPlace(id) {
    const place = getAllPlaces().find((p) => p.id === id);
    if (!place || !map) return;
    setDrawerExpanded(false);
    map.flyTo([place.lat, place.lng], Math.max(map.getZoom(), 14), { duration: 0.6 });
    const marker = markerById.get(id);
    if (marker) {
      setTimeout(() => marker.openPopup(), 420);
    }
  }

  // ── GPS Waypoint Measure Mode ──
  function setMeasureMode(enabled) {
    if (enabled && state.pickMode) {
      exitPickMode();
    }
    state.measureMode = enabled;
    if (!enabled) {
      clearMeasurePoints();
      els.measureCard.classList.add('hidden');
    } else {
      setDrawerExpanded(false);
      els.measureCard.classList.remove('hidden');
      renderMeasureState();
    }
    syncNavTabs();
  }

  function clearMeasurePoints() {
    state.measureStart = null;
    state.measureEnd = null;
    if (measureLayer) measureLayer.clearLayers();
    renderMeasureState();
  }

  function addMeasurePoint(pt) {
    if (!state.measureMode) {
      setMeasureMode(true);
    }
    if (!state.measureStart) {
      state.measureStart = pt;
    } else if (!state.measureEnd) {
      state.measureEnd = pt;
    } else {
      state.measureStart = pt;
      state.measureEnd = null;
    }
    renderMeasureState();
  }

  function setMeasureEndpoint(slot, pt) {
    if (!state.measureMode) {
      setMeasureMode(true);
    }
    if (slot === 'start') {
      state.measureStart = pt;
    } else {
      state.measureEnd = pt;
    }
    renderMeasureState();
  }

  function createWaypointMarker(pt, letter) {
    const isPlace = Boolean(pt.isPlace);
    const icon = L.divIcon({
      className: 'custom-pin-wrap',
      html: `
        <div class="gta-wp-marker">
          <span class="gta-wp-diamond" aria-hidden="true"></span>
          ${isPlace ? '' : '<span class="gta-wp-core" aria-hidden="true"></span>'}
          <span class="gta-wp-badge">${letter}</span>
        </div>
      `,
      iconSize: [44, 44],
      iconAnchor: [22, 22]
    });
    return L.marker([pt.lat, pt.lng], { icon, interactive: false, zIndexOffset: 600 });
  }

  function renderMeasureState() {
    if (!measureLayer) return;
    measureLayer.clearLayers();

    const a = state.measureStart;
    const b = state.measureEnd;

    if (!a && !b) {
      els.measureBody.innerHTML = '<div class="measure-hint">点击地图任意位置或 Blip 标点设定 <strong>WAYPOINT A (起点)</strong></div>';
      return;
    }

    if (a && !b) {
      createWaypointMarker(a, 'A').addTo(measureLayer);
      els.measureBody.innerHTML = `
        <div class="measure-endpoints">
          <div class="measure-pt"><span class="measure-pt-tag a">A</span><span class="measure-pt-name">${esc(a.label)}</span></div>
        </div>
        <div class="measure-hint">已锁定起点 A，请点击地图或另一 Blip 设定 <strong>WAYPOINT B (终点)</strong></div>
      `;
      return;
    }

    if (!a && b) {
      createWaypointMarker(b, 'B').addTo(measureLayer);
      els.measureBody.innerHTML = `
        <div class="measure-endpoints">
          <div class="measure-pt"><span class="measure-pt-tag b">B</span><span class="measure-pt-name">${esc(b.label)}</span></div>
        </div>
        <div class="measure-hint">已锁定终点 B，请点击地图或另一 Blip 设定 <strong>WAYPOINT A (起点)</strong></div>
      `;
      return;
    }

    // Both A and B present -> draw GTA V classic glowing purple GPS route line
    const latlngs = [
      [a.lat, a.lng],
      [b.lat, b.lng]
    ];

    // Layer 1: Wide purple outer glow halo
    L.polyline(latlngs, {
      color: '#A855F7',
      weight: 14,
      opacity: 0.28,
      lineCap: 'round',
      interactive: false
    }).addTo(measureLayer);

    // Layer 2: Mid vivid glow
    L.polyline(latlngs, {
      color: '#9333EA',
      weight: 8,
      opacity: 0.55,
      lineCap: 'square',
      interactive: false
    }).addTo(measureLayer);

    // Layer 3: Crisp solid GTA GPS purple line
    L.polyline(latlngs, {
      color: '#B666FF',
      weight: 4.5,
      opacity: 1,
      lineCap: 'square',
      interactive: false
    }).addTo(measureLayer);

    // Layer 4: Subtle bright lavender core filament
    L.polyline(latlngs, {
      color: '#F3E8FF',
      weight: 1.4,
      opacity: 0.78,
      lineCap: 'square',
      interactive: false
    }).addTo(measureLayer);

    // Add Waypoint markers on top of the line
    createWaypointMarker(a, 'A').addTo(measureLayer);
    createWaypointMarker(b, 'B').addTo(measureLayer);

    const meters = haversineMeters(a.lat, a.lng, b.lat, b.lng);
    const distText = formatDistance(meters);
    const etas = estimateTravelTimes(meters);

    els.measureBody.innerHTML = `
      <div class="measure-endpoints">
        <div class="measure-pt"><span class="measure-pt-tag a">A</span><span class="measure-pt-name">${esc(a.label)}</span></div>
        <div class="measure-pt"><span class="measure-pt-tag b">B</span><span class="measure-pt-name">${esc(b.label)}</span></div>
      </div>
      <div class="measure-dist-row">
        <span class="measure-dist-label">WAYPOINT DISTANCE</span>
        <span class="measure-dist-val">${esc(distText)}</span>
      </div>
      <div class="measure-etas">
        <div class="eta-box"><div class="eta-mode">WALK 步行</div><div class="eta-time">${esc(etas.walk)}</div></div>
        <div class="eta-box"><div class="eta-mode">BIKE 骑行</div><div class="eta-time">${esc(etas.bike)}</div></div>
        <div class="eta-box"><div class="eta-mode">DRIVE 驾车</div><div class="eta-time">${esc(etas.drive)}</div></div>
      </div>
    `;

    // Ensure both waypoints + GPS route are comfortably framed above the bottom HUD card
    if (map) {
      const routeBounds = L.latLngBounds(latlngs);
      const bottomPad = window.innerWidth < 768 ? 245 : 80;
      map.fitBounds(routeBounds, {
        paddingTopLeft: [52, 136],
        paddingBottomRight: [52, bottomPad],
        maxZoom: 15,
        animate: true
      });
    }
  }

  // ── Add New Place Flow ──
  function enterPickMode() {
    if (state.measureMode) setMeasureMode(false);
    setDrawerExpanded(false);
    state.pickMode = true;
    els.pickBanner.classList.remove('hidden');
    els.addModal.classList.add('hidden');
    syncNavTabs();
    showToast('DROP PIN // 点击地图选择新地点位置');
  }

  function exitPickMode() {
    state.pickMode = false;
    state.draftCoord = null;
    els.pickBanner.classList.add('hidden');
    els.addModal.classList.add('hidden');
    if (draftMarker && map) {
      map.removeLayer(draftMarker);
      draftMarker = null;
    }
    syncNavTabs();
  }

  function openAddModalWithCoord(lat, lng) {
    state.draftCoord = {
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6))
    };
    if (draftMarker && map) map.removeLayer(draftMarker);
    draftMarker = L.circleMarker([state.draftCoord.lat, state.draftCoord.lng], {
      radius: 8,
      color: '#F4F5F7',
      weight: 2.5,
      fillColor: '#F5C451',
      fillOpacity: 1
    }).addTo(map);

    els.addCoordText.textContent = `${state.draftCoord.lat.toFixed(4)}, ${state.draftCoord.lng.toFixed(4)}`;
    if (!els.addDate.value) els.addDate.value = todayIso();
    els.pickBanner.classList.add('hidden');
    els.addModal.classList.remove('hidden');
    setTimeout(() => els.addName.focus(), 80);
  }

  function onMapClick(ev) {
    const lat = Number(ev.latlng.lat.toFixed(6));
    const lng = Number(ev.latlng.lng.toFixed(6));

    if (state.pickMode) {
      openAddModalWithCoord(lat, lng);
      return;
    }

    if (state.measureMode) {
      addMeasurePoint({
        lat,
        lng,
        label: `WAYPOINT (${lat.toFixed(4)}, ${lng.toFixed(4)})`
      });
    }
  }

  function buildWinstonSyncPayload(places) {
    const clean = places.map(({ _local, ...rest }) => rest);
    const lines = [
      '请 Winston 把以下足迹地点同步写入足迹地图（data/places.json 与侧栏 places.json）：',
      '```json',
      JSON.stringify(clean.length === 1 ? clean[0] : clean, null, 2),
      '```'
    ];
    return lines.join('\n');
  }

  async function copyPlacesForWinston(places) {
    if (!places.length) return;
    const text = buildWinstonSyncPayload(places);
    const ok = await copyText(text);
    showToast(ok ? 'COPIED // 已复制，直接发给 Winston 永久同步' : '复制失败，请手动允许剪贴板权限', 2800);
  }

  function deleteLocalPlace(id) {
    const next = state.localPlaces.filter((p) => p.id !== id);
    saveLocalPlaces(next);
    if (map) map.closePopup();
    renderAll();
    showToast('REMOVED // 已删除本地暂存地点');
  }

  // ── Drawer & Filters ──
  function setDrawerExpanded(expanded) {
    state.drawerExpanded = expanded;
    els.drawer.classList.toggle('collapsed', !expanded);
    els.drawerHandle.setAttribute('aria-expanded', String(expanded));
    els.drawerChevron.textContent = expanded ? 'CLOSE ▾' : 'OPEN ▴';
    syncNavTabs();
  }

  function applyStatusFilter(status) {
    state.filterStatus = status;
    els.statusFilter.querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.status === status);
    });
    renderAll();
  }

  // ── Data Loading ──
  async function loadRemotePlaces() {
    try {
      const resp = await fetch(`${CONFIG.dataUrl}?t=${Date.now()}`, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      state.remotePlaces = Array.isArray(json.places)
        ? json.places.map((p) => ({
            ...p,
            lat: Number(p.lat),
            lng: Number(p.lng)
          }))
        : [];
      state.dataUpdatedAt = json.updatedAt || '';
      if (state.dataUpdatedAt) {
        els.dataUpdatedLabel.textContent = `SYNC ${state.dataUpdatedAt.slice(0, 10)}`;
      }
    } catch (err) {
      console.error('Failed to load places.json:', err);
      showToast('足迹数据加载失败，已展示本地缓存');
    }
  }

  // ── Auth Lock ──
  async function unlockApp() {
    state.unlocked = true;
    els.lockOverlay.classList.add('hidden');
    els.appUi.classList.remove('hidden');

    initMap();
    setTimeout(() => map && map.invalidateSize(), 60);

    state.localPlaces = loadLocalPlaces();
    await loadRemotePlaces();
    renderAll();
    fitAllPlaces(false);
    syncNavTabs();
  }

  function lockApp() {
    try {
      localStorage.removeItem(CONFIG.authStorageKey);
    } catch (_) {}
    state.unlocked = false;
    setMeasureMode(false);
    exitPickMode();
    setDrawerExpanded(false);
    els.appUi.classList.add('hidden');
    els.lockOverlay.classList.remove('hidden');
    els.lockInput.value = '';
    els.lockError.textContent = '';
    setTimeout(() => els.lockInput.focus(), 60);
  }

  async function handleLockSubmit(ev) {
    ev.preventDefault();
    const raw = els.lockInput.value.trim();
    if (!raw) return;
    const digest = await sha256Hex(raw);
    if (digest === CONFIG.passwordHash) {
      try {
        localStorage.setItem(CONFIG.authStorageKey, CONFIG.passwordHash);
      } catch (_) {}
      els.lockError.textContent = '';
      await unlockApp();
    } else {
      els.lockError.textContent = 'ACCESS DENIED // 密码不正确，请重试';
      els.lockCard.classList.remove('shake');
      void els.lockCard.offsetWidth;
      els.lockCard.classList.add('shake');
      els.lockInput.select();
    }
  }

  // ── Event Binding ──
  function bindEvents() {
    els.lockForm.addEventListener('submit', handleLockSubmit);
    els.btnLock.addEventListener('click', lockApp);

    els.tabMap.addEventListener('click', () => {
      if (state.pickMode) exitPickMode();
      if (state.measureMode) setMeasureMode(false);
      setDrawerExpanded(false);
      fitAllPlaces(true);
      syncNavTabs();
    });

    els.tabPlaces.addEventListener('click', () => {
      if (state.pickMode) exitPickMode();
      setDrawerExpanded(!state.drawerExpanded);
    });

    els.statChips.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-quick-status]');
      if (!btn) return;
      const targetStatus = btn.dataset.quickStatus;
      const nextStatus = state.filterStatus === targetStatus && state.drawerExpanded ? 'all' : targetStatus;
      applyStatusFilter(nextStatus);
      setDrawerExpanded(true);
    });

    els.btnMeasure.addEventListener('click', () => setMeasureMode(!state.measureMode));
    els.btnMeasureClear.addEventListener('click', clearMeasurePoints);
    els.btnMeasureExit.addEventListener('click', () => setMeasureMode(false));

    els.btnAdd.addEventListener('click', () => {
      if (state.pickMode) {
        exitPickMode();
      } else {
        enterPickMode();
      }
    });
    els.btnCancelPick.addEventListener('click', exitPickMode);
    els.btnRepick.addEventListener('click', () => {
      els.addModal.classList.add('hidden');
      els.pickBanner.classList.remove('hidden');
      state.pickMode = true;
      syncNavTabs();
    });
    els.btnCloseAdd.addEventListener('click', exitPickMode);
    els.btnAddCancel.addEventListener('click', exitPickMode);

    els.btnFit.addEventListener('click', () => fitAllPlaces(true));

    document.querySelectorAll('.layer-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchLayer(btn.dataset.layer));
    });

    els.drawerHandle.addEventListener('click', () => setDrawerExpanded(!state.drawerExpanded));

    els.statusFilter.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-status]');
      if (!btn) return;
      applyStatusFilter(btn.dataset.status);
    });

    els.categoryFilter.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-category]');
      if (!btn) return;
      state.filterCategory = btn.dataset.category;
      els.categoryFilter.querySelectorAll('.cat-pill').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderAll();
    });

    els.placesList.addEventListener('click', (ev) => {
      const actBtn = ev.target.closest('[data-list-act]');
      if (actBtn) {
        ev.stopPropagation();
        const act = actBtn.dataset.listAct;
        const id = actBtn.dataset.id;
        const place = getAllPlaces().find((p) => p.id === id);
        if (!place) return;
        if (act === 'measure') {
          addMeasurePoint({ lat: place.lat, lng: place.lng, label: place.name, isPlace: true });
        } else if (act === 'copy') {
          void copyPlacesForWinston([place]);
        }
        return;
      }

      const card = ev.target.closest('[data-place-id]');
      if (card) {
        focusPlace(card.dataset.placeId);
      }
    });

    // Popup button delegation
    document.body.addEventListener('click', (ev) => {
      const popBtn = ev.target.closest('[data-pop-act]');
      if (!popBtn) return;
      const act = popBtn.dataset.popAct;
      const id = popBtn.dataset.id;
      const place = getAllPlaces().find((p) => p.id === id);
      if (!place) return;
      if (act === 'measure-start') {
        if (map) map.closePopup();
        setMeasureEndpoint('start', { lat: place.lat, lng: place.lng, label: place.name, isPlace: true });
      } else if (act === 'measure-end') {
        if (map) map.closePopup();
        setMeasureEndpoint('end', { lat: place.lat, lng: place.lng, label: place.name, isPlace: true });
      } else if (act === 'measure') {
        if (map) map.closePopup();
        addMeasurePoint({ lat: place.lat, lng: place.lng, label: place.name, isPlace: true });
      } else if (act === 'copy') {
        void copyPlacesForWinston([place]);
      } else if (act === 'delete') {
        deleteLocalPlace(id);
      }
    });

    // Add Place Form controls
    els.addStatusSeg.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-val]');
      if (!btn) return;
      state.addStatus = btn.dataset.val;
      els.addStatusSeg.querySelectorAll('.seg-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
    });

    els.addCatPicker.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-val]');
      if (!btn) return;
      state.addCategory = btn.dataset.val;
      els.addCatPicker.querySelectorAll('.cat-pill').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
    });

    els.addPlaceForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const name = els.addName.value.trim();
      if (!name || !state.draftCoord) return;

      const newPlace = {
        id: `place-${Date.now()}`,
        name,
        status: state.addStatus,
        category: state.addCategory,
        lat: state.draftCoord.lat,
        lng: state.draftCoord.lng,
        date: els.addDate.value || todayIso(),
        note: els.addNote.value.trim()
      };

      saveLocalPlaces([newPlace, ...state.localPlaces]);
      els.addName.value = '';
      els.addNote.value = '';
      exitPickMode();
      renderAll();
      focusPlace(newPlace.id);
      await copyPlacesForWinston([newPlace]);
    });

    els.btnCopyAllLocal.addEventListener('click', () => {
      void copyPlacesForWinston(state.localPlaces);
    });
  }

  // ── Bootstrap ──
  async function init() {
    bindEvents();

    // Register service worker and check for updates on launch
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('sw.js')
        .then((reg) => {
          reg.update().catch(() => {});
        })
        .catch(() => {});
    }

    let remembered = false;
    try {
      remembered = localStorage.getItem(CONFIG.authStorageKey) === CONFIG.passwordHash;
    } catch (_) {}

    if (remembered) {
      await unlockApp();
    } else {
      els.lockOverlay.classList.remove('hidden');
      els.appUi.classList.add('hidden');
      setTimeout(() => els.lockInput.focus(), 100);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    void init();
  }
})();
