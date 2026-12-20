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

  // 宁波常用地标离线快捷索引（GCJ-02，0ms 响应）
  const LOCAL_LANDMARKS = [
    { name: '宁波诺丁汉大学 (UNNC)', sub: '鄞州区泰康东路199号', lat: 29.8021, lng: 121.5635, category: '校园' },
    { name: '宁波天一广场', sub: '海曙区中山东路 · 市中心商圈', lat: 29.8732, lng: 121.5553, category: '游玩' },
    { name: '宁波老外滩', sub: '江北区三江口 · 夜景酒吧街', lat: 29.8825, lng: 121.5628, category: '景点' },
    { name: '南塘老街', sub: '海曙区南郊路 · 宁波小吃', lat: 29.8592, lng: 121.5469, category: '美食' },
    { name: '宁波鼓楼', sub: '海曙区公园路 · 历史街区', lat: 29.8774, lng: 121.5498, category: '景点' },
    { name: '东钱湖小普陀', sub: '鄞州区东钱湖风景区', lat: 29.7824, lng: 121.6626, category: '景点' },
    { name: '韩岭老街', sub: '东钱湖南岸 · 水乡老街', lat: 29.7478, lng: 121.6512, category: '游玩' },
    { name: '鄞州万达广场', sub: '鄞州区四明中路 · 美食购物', lat: 29.8194, lng: 121.5495, category: '购物' },
    { name: '宁波万象城', sub: '江北区清河路 · 商业综合体', lat: 29.8935, lng: 121.5515, category: '购物' },
    { name: '罗蒙环球乐园', sub: '鄞州区鄞州大道中段', lat: 29.7966, lng: 121.5466, category: '游玩' },
    { name: '月湖公园', sub: '海曙区偃月街 · 城市公园', lat: 29.8717, lng: 121.5446, category: '景点' },
    { name: '宁波站', sub: '海曙区南站东路 · 铁路枢纽', lat: 29.8622, lng: 121.5372, category: '旅行' },
    { name: '宁波栎社国际机场', sub: '海曙区空港大道', lat: 29.8267, lng: 121.4619, category: '旅行' }
  ];

  // ── State ──
  const state = {
    unlocked: false,
    remotePlaces: [],
    localPlaces: [],
    dataUpdatedAt: '',
    filterStatus: 'all',
    filterCategory: 'all',
    searchQuery: '',
    drawerExpanded: false,
    showLabels: false,
    activeLayerKey: 'radar', // 'radar' | 'satellite' | 'atlas'
    measureMode: false,
    measureStart: null,      // { lat, lng, label, isPlace }
    measureEnd: null,        // { lat, lng, label, isPlace }
    replayMode: false,
    replayStops: [],
    replayIndex: 0,
    replayPlaying: false,
    pickMode: false,
    editingPlaceId: null,    // non-null when editing existing place
    draftCoord: null,        // { lat, lng }
    draftPhoto: '',          // compressed data URL or external URL
    addStatus: 'visited',
    addCategory: '校园',
    selectedPlaceId: null
  };

  let map = null;
  let baseLayers = {};
  let markersLayer = null;
  let measureLayer = null;
  let replayLayer = null;
  let draftMarker = null;
  const markerById = new Map();
  let toastTimer = null;
  let replayTimer = null;
  let searchAbort = null;

  // ── DOM Refs ──
  const $ = (id) => document.getElementById(id);

  const els = {
    mapEl: $('map'),
    crosshair: $('radar-crosshair'),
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
    btnReplay: $('btn-replay'),
    btnAdd: $('btn-add'),
    btnLock: $('btn-lock'),
    btnFit: $('btn-fit'),
    btnLabels: $('btn-labels'),
    btnZoomIn: $('btn-zoom-in'),
    btnZoomOut: $('btn-zoom-out'),
    telCoords: $('tel-coords'),
    telZoom: $('tel-zoom'),
    telLayer: $('tel-layer'),
    pickBanner: $('pick-banner'),
    btnCancelPick: $('btn-cancel-pick'),
    pickSearchInput: $('pick-search-input'),
    btnPickSearch: $('btn-pick-search'),
    btnPickLocate: $('btn-pick-locate'),
    btnPickCenter: $('btn-pick-center'),
    pickResults: $('pick-results'),
    measureCard: $('measure-card'),
    measureBody: $('measure-body'),
    btnMeasureSwap: $('btn-measure-swap'),
    btnMeasureClear: $('btn-measure-clear'),
    btnMeasureExit: $('btn-measure-exit'),
    replayCard: $('replay-card'),
    replayStepBadge: $('replay-step-badge'),
    replayBody: $('replay-body'),
    btnReplayPrev: $('btn-replay-prev'),
    btnReplayPlay: $('btn-replay-play'),
    btnReplayNext: $('btn-replay-next'),
    btnReplayExit: $('btn-replay-exit'),
    drawer: $('drawer'),
    drawerHandle: $('drawer-handle'),
    drawerHeading: $('drawer-heading'),
    drawerChevron: $('drawer-chevron'),
    drawerSearch: $('drawer-search'),
    btnDrawerSearchClear: $('btn-drawer-search-clear'),
    localSyncBar: $('local-sync-bar'),
    localSyncText: $('local-sync-text'),
    btnCopyAllLocal: $('btn-copy-all-local'),
    statusFilter: $('status-filter'),
    categoryFilter: $('category-filter'),
    placesList: $('places-list'),
    dataUpdatedLabel: $('data-updated-label'),
    addModal: $('add-modal'),
    addModalTitle: $('add-modal-title'),
    addPlaceForm: $('add-place-form'),
    addCoordText: $('add-coord-text'),
    addName: $('add-name'),
    addDate: $('add-date'),
    addNote: $('add-note'),
    addPhotoInput: $('add-photo-input'),
    addPhotoStatus: $('add-photo-status'),
    btnPhotoClear: $('btn-photo-clear'),
    addPhotoPreviewWrap: $('add-photo-preview-wrap'),
    addPhotoPreview: $('add-photo-preview'),
    addStatusSeg: $('add-status-seg'),
    addCatPicker: $('add-cat-picker'),
    btnRepick: $('btn-repick'),
    btnCloseAdd: $('btn-close-add'),
    btnAddCancel: $('btn-add-cancel'),
    btnAddSubmit: $('btn-add-submit'),
    lightbox: $('photo-lightbox'),
    lightboxTitle: $('lightbox-title'),
    lightboxImg: $('lightbox-img'),
    lightboxMeta: $('lightbox-meta'),
    btnLightboxClose: $('btn-lightbox-close'),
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
   * WGS-84 -> GCJ-02 坐标纠偏（仅对中国大陆区域生效，保证定位与地名搜索与高德瓦片零偏移）
   */
  function outOfChina(lat, lng) {
    return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
  }

  function wgs84ToGcj02(wgsLat, wgsLng) {
    if (outOfChina(wgsLat, wgsLng)) return { lat: wgsLat, lng: wgsLng };
    const a = 6378245.0;
    const ee = 0.00669342162296594323;
    const x = wgsLng - 105.0;
    const y = wgsLat - 35.0;

    let dLat = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    dLat += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0;
    dLat += ((20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin((y / 3.0) * Math.PI)) * 2.0) / 3.0;
    dLat += ((160.0 * Math.sin((y / 12.0) * Math.PI) + 320 * Math.sin((y * Math.PI) / 30.0)) * 2.0) / 3.0;

    let dLng = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    dLng += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0;
    dLng += ((20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin((x / 3.0) * Math.PI)) * 2.0) / 3.0;
    dLng += ((150.0 * Math.sin((x / 12.0) * Math.PI) + 300.0 * Math.sin((x / 30.0) * Math.PI)) * 2.0) / 3.0;

    const radLat = (wgsLat / 180.0) * Math.PI;
    let magic = Math.sin(radLat);
    magic = 1 - ee * magic * magic;
    const sqrtMagic = Math.sqrt(magic);
    dLat = (dLat * 180.0) / (((a * (1 - ee)) / (magic * sqrtMagic)) * Math.PI);
    dLng = (dLng * 180.0) / ((a / sqrtMagic) * Math.cos(radLat) * Math.PI);
    return {
      lat: Number((wgsLat + dLat).toFixed(6)),
      lng: Number((wgsLng + dLng).toFixed(6))
    };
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

  function compressImageFile(file, maxDim, quality) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('read_error'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('decode_error'));
        img.onload = () => {
          const limit = maxDim || 920;
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > limit || h > limit) {
            const scale = limit / Math.max(w, h);
            w = Math.max(1, Math.round(w * scale));
            h = Math.max(1, Math.round(h * scale));
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          try {
            const dataUrl = canvas.toDataURL('image/jpeg', quality || 0.78);
            resolve(dataUrl);
          } catch (err) {
            reject(err);
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // Expose helper for automated testing / inspection
  window.WINSTON_MAP_UTILS = {
    haversineMeters,
    formatDistance,
    estimateTravelTimes,
    sha256Hex,
    wgs84ToGcj02
  };

  // ── GTA V Category Blip SVG Icons ──
  function getCategoryGlyphSvg(category) {
    const cat = String(category || '').trim();
    if (cat === '校园' || cat === '地标' || cat === '学校') {
      return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3 1 9l11 6 9-4.91V17h2V9L12 3zm-6.5 9.28V16c0 2 3 3.5 6.5 3.5s6.5-1.5 6.5-3.5v-3.72L12 15.8 5.5 12.28z"/></svg>';
    }
    if (cat === '美食' || cat === '餐饮') {
      return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 2v8.5c0 1.4 1 2.6 2.2 2.9V22h2v-8.6c1.2-.3 2.2-1.5 2.2-2.9V2h-1.6v6.5h-1.1V2H9.3v6.5H8.6V2H7zm9.5 0c-1.9 0-3 1.9-3 4.8V13h2v9h2V2h-1z"/></svg>';
    }
    if (cat === '购物' || cat === '商圈') {
      return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18 6h-2a4 4 0 0 0-8 0H6L4 21h16L18 6zm-6-2a2 2 0 0 1 2 2h-4a2 2 0 0 1 2-2zm-3 7a1 1 0 1 1 0-2 1 1 0 0 1 0 2zm6 0a1 1 0 1 1 0-2 1 1 0 0 1 0 2z"/></svg>';
    }
    if (cat === '住宿' || cat === '酒店') {
      return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 7v11h2v-3h14v3h2v-6a4 4 0 0 0-4-4h-6v5H5V7H3zm5 5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"/></svg>';
    }
    if (cat === '景点' || cat === '游玩') {
      return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9 4 7.2 6H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3.2L15 4H9zm3 13a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9zm0-2.2a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z"/></svg>';
    }
    if (cat === '旅行') {
      return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.3l-5.9 3.2 1.2-6.5-4.8-4.6 6.6-.9L12 2.5z"/></svg>';
  }

  // ── Local Places Persistence (supports new local pins & local overrides of remote pins) ──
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
    const normalized = items.map((p) => ({ ...p, _local: true }));
    try {
      localStorage.setItem(
        CONFIG.localPlacesKey,
        JSON.stringify(normalized.map(({ _local, _isOverride, ...rest }) => rest))
      );
      state.localPlaces = normalized;
      return true;
    } catch (_) {
      showToast('本地存储空间不足，请移除大图或减少照片后重试', 3200);
      return false;
    }
  }

  function getAllPlaces() {
    const remoteById = new Map(state.remotePlaces.map((p) => [p.id, p]));
    const localById = new Map();
    const pureLocal = [];

    for (const lp of state.localPlaces) {
      if (remoteById.has(lp.id)) {
        localById.set(lp.id, { ...lp, _local: true, _isOverride: true });
      } else {
        pureLocal.push({ ...lp, _local: true, _isOverride: false });
      }
    }

    const mergedRemote = state.remotePlaces.map((rp) => localById.get(rp.id) || rp);
    return [...pureLocal, ...mergedRemote];
  }

  function getFilteredPlaces() {
    const q = state.searchQuery.trim().toLowerCase();
    return getAllPlaces().filter((p) => {
      if (state.filterStatus !== 'all' && p.status !== state.filterStatus) return false;
      if (state.filterCategory !== 'all' && p.category !== state.filterCategory) return false;
      if (q) {
        const hay = `${p.name || ''} ${p.category || ''} ${p.note || ''} ${p.date || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function getPlacePhoto(place) {
    if (!place) return '';
    if (typeof place.photo === 'string' && place.photo.trim()) return place.photo.trim();
    if (Array.isArray(place.photos) && typeof place.photos[0] === 'string') return place.photos[0].trim();
    return '';
  }

  // ── Top Pause Menu Tab & Mobile HUD Sync ──
  function syncNavTabs() {
    const mapActive = !state.drawerExpanded && !state.measureMode && !state.replayMode && !state.pickMode;
    els.tabMap.classList.toggle('active', mapActive);
    els.tabPlaces.classList.toggle('active', state.drawerExpanded);
    els.btnMeasure.classList.toggle('gps-active', state.measureMode);
    els.btnReplay.classList.toggle('replay-active', state.replayMode);
    els.btnAdd.classList.toggle('pin-active', state.pickMode);
    document.body.classList.toggle('has-bottom-hud', state.measureMode || state.replayMode || state.drawerExpanded);
    document.body.classList.toggle('is-pick-mode', state.pickMode);
  }

  function updateTelemetry(latlng) {
    if (!map) return;
    const pt = latlng || map.getCenter();
    const latStr = `${Math.abs(pt.lat).toFixed(4)}°${pt.lat >= 0 ? 'N' : 'S'}`;
    const lngStr = `${Math.abs(pt.lng).toFixed(4)}°${pt.lng >= 0 ? 'E' : 'W'}`;
    els.telCoords.textContent = `${latStr} ${lngStr}`;
    els.telZoom.textContent = `Z${map.getZoom()}`;
    els.telLayer.textContent = state.activeLayerKey.toUpperCase();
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
    replayLayer = L.layerGroup().addTo(map);

    map.on('click', onMapClick);
    map.on('mousemove', (ev) => updateTelemetry(ev.latlng));
    map.on('moveend zoomend', () => updateTelemetry());
    updateTelemetry();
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
    updateTelemetry();
  }

  // ── GTA V Blip DivIcon ──
  function createBlipIcon(place, isSelected) {
    const statusCls = place.status === 'visited' ? 'visited' : 'wishlist';
    const glyph = getCategoryGlyphSvg(place.category);
    const selectedCls = isSelected ? ' is-selected' : '';
    const html = `
      <div class="gta-blip-wrap ${statusCls}${selectedCls}" data-blip-id="${esc(place.id)}">
        <span class="gta-blip-pulse" aria-hidden="true"></span>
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
      iconSize: [44, 44],
      iconAnchor: [22, 22],
      popupAnchor: [0, -22]
    });
  }

  function setMarkerSelected(placeId, selected) {
    const marker = markerById.get(placeId);
    if (!marker) return;
    marker.setZIndexOffset(selected ? 500 : 0);
    const root = marker.getElement();
    if (!root) return;
    const wrap = root.querySelector('.gta-blip-wrap');
    if (wrap) wrap.classList.toggle('is-selected', selected);
  }

  function buildPopupHtml(place) {
    const isVisited = place.status === 'visited';
    const statusCls = isVisited ? 'visited' : 'wishlist';
    const statusLabel = isVisited ? 'VISITED · 去过' : 'WISHLIST · 想去';
    const photo = getPlacePhoto(place);
    const localTag = place._isOverride
      ? '<span class="tag local">LOCAL EDIT</span>'
      : place._local
      ? '<span class="tag local">LOCAL STAGED</span>'
      : '';

    return `
      <div class="pop-card">
        ${photo ? `
          <div class="pop-photo-wrap" data-pop-act="photo" data-id="${esc(place.id)}" title="点击查看大图">
            <img src="${esc(photo)}" alt="${esc(place.name)}" />
            <span class="pop-photo-badge">PHOTO ↗</span>
          </div>
        ` : ''}
        <div class="pop-header">
          <div class="pop-status-bar">
            <span class="tag ${statusCls}">${statusLabel}</span>
            ${localTag}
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
          <button type="button" class="mini-btn" data-pop-act="edit" data-id="${esc(place.id)}">编辑 / 照片</button>
          ${place._local
            ? `<button type="button" class="mini-btn" data-pop-act="copy" data-id="${esc(place.id)}">复制同步</button>
               <button type="button" class="mini-btn danger pop-act-full" data-pop-act="delete" data-id="${esc(place.id)}">${place._isOverride ? '还原为云端版本' : '删除本地地点'}</button>`
            : `<button type="button" class="mini-btn visited" data-pop-act="toggle-status" data-id="${esc(place.id)}">${isVisited ? '改回想去' : '打卡已去过'}</button>`
          }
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
      const statusCls = p.status === 'visited' ? 'visited' : 'wishlist';
      const marker = L.marker([p.lat, p.lng], {
        icon: createBlipIcon(p, state.selectedPlaceId === p.id),
        zIndexOffset: state.selectedPlaceId === p.id ? 500 : 0
      });

      marker.bindTooltip(
        `${esc(p.name)}<span class="gta-tt-cat">${esc(p.category || '')}</span>`,
        {
          direction: 'top',
          offset: [0, -22],
          permanent: state.showLabels,
          opacity: 0.96,
          className: `gta-tooltip ${statusCls}`
        }
      );

      marker.bindPopup(buildPopupHtml(p), {
        maxWidth: 288,
        autoPanPaddingTopLeft: [16, 136],
        autoPanPaddingBottomRight: [16, 68]
      });

      marker.on('popupopen', () => {
        if (state.selectedPlaceId && state.selectedPlaceId !== p.id) {
          setMarkerSelected(state.selectedPlaceId, false);
        }
        state.selectedPlaceId = p.id;
        setMarkerSelected(p.id, true);
        marker.closeTooltip();
      });

      marker.on('popupclose', () => {
        if (state.selectedPlaceId === p.id) {
          state.selectedPlaceId = null;
        }
        setMarkerSelected(p.id, false);
        if (state.showLabels) marker.openTooltip();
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
      els.placesList.innerHTML = '<div class="empty-state">NO BLIPS MATCH FILTER // 调整筛选或点顶部 + PIN 标记</div>';
      return;
    }

    els.placesList.innerHTML = places
      .map((p) => {
        const statusCls = p.status === 'visited' ? 'visited' : 'wishlist';
        const statusText = p.status === 'visited' ? 'VISITED' : 'WISHLIST';
        const glyph = getCategoryGlyphSvg(p.category);
        const photo = getPlacePhoto(p);
        return `
          <div class="place-card ${statusCls}" data-place-id="${esc(p.id)}" role="button" tabindex="0">
            ${photo ? `<img class="place-card-thumb" src="${esc(photo)}" alt="" loading="lazy" />` : ''}
            <div class="place-card-main">
              <div class="place-card-top">
                <span class="place-mini-blip ${statusCls}" aria-hidden="true">${glyph}</span>
                <span class="place-name">${esc(p.name)}</span>
              </div>
              <div class="place-meta">
                <span class="tag ${statusCls}">${statusText}</span>
                <span class="tag">${esc(p.category || '其他')}</span>
                ${p._local ? `<span class="tag local">${p._isOverride ? 'EDITED' : 'LOCAL'}</span>` : ''}
                ${p.date ? `<span>${esc(p.date)}</span>` : ''}
              </div>
              ${p.note ? `<div class="place-note">${esc(p.note)}</div>` : ''}
            </div>
            <div class="place-card-acts">
              <button type="button" class="mini-btn purple" data-list-act="measure" data-id="${esc(p.id)}">GPS</button>
              <button type="button" class="mini-btn" data-list-act="edit" data-id="${esc(p.id)}">编辑</button>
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
      paddingTopLeft: [48, 138],
      paddingBottomRight: [48, 114],
      maxZoom: 15,
      animate: Boolean(animate)
    });
  }

  function focusPlace(id) {
    const place = getAllPlaces().find((p) => p.id === id);
    if (!place || !map) return;
    setDrawerExpanded(false);
    map.flyTo([place.lat, place.lng], Math.max(map.getZoom(), 14), { duration: 0.65 });
    const marker = markerById.get(id);
    if (marker) {
      setTimeout(() => marker.openPopup(), 460);
    }
  }

  function toggleLabels() {
    state.showLabels = !state.showLabels;
    els.btnLabels.classList.toggle('active', state.showLabels);
    els.btnLabels.setAttribute('aria-pressed', String(state.showLabels));
    renderMarkers(getFilteredPlaces());
    showToast(state.showLabels ? 'LABELS ON // 已常显地点名称' : 'LABELS HOVER // 悬浮显示名称', 1800);
  }

  // ── Photo Lightbox ──
  function openLightbox(place) {
    const photo = getPlacePhoto(place);
    if (!photo) return;
    els.lightboxTitle.textContent = place.name || 'MEMORY PHOTO';
    els.lightboxImg.src = photo;
    const metaParts = [place.category, place.date, place.note].filter(Boolean);
    els.lightboxMeta.textContent = metaParts.join(' · ');
    els.lightbox.classList.remove('hidden');
  }

  function closeLightbox() {
    els.lightbox.classList.add('hidden');
    els.lightboxImg.removeAttribute('src');
  }

  // ── GPS Waypoint Measure Mode ──
  function setMeasureMode(enabled) {
    if (enabled) {
      if (state.pickMode) exitPickMode();
      if (state.replayMode) setReplayMode(false);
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

  function swapMeasurePoints() {
    if (!state.measureStart || !state.measureEnd) return;
    const tmp = state.measureStart;
    state.measureStart = state.measureEnd;
    state.measureEnd = tmp;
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
    return L.marker([pt.lat, pt.lng], { icon, interactive: false, zIndexOffset: 650 });
  }

  function renderMeasureState() {
    if (!measureLayer) return;
    measureLayer.clearLayers();

    const a = state.measureStart;
    const b = state.measureEnd;
    els.btnMeasureSwap.classList.toggle('hidden', !(a && b));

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

    const latlngs = [
      [a.lat, a.lng],
      [b.lat, b.lng]
    ];

    L.polyline(latlngs, { color: '#A855F7', weight: 14, opacity: 0.28, lineCap: 'round', interactive: false }).addTo(measureLayer);
    L.polyline(latlngs, { color: '#9333EA', weight: 8, opacity: 0.55, lineCap: 'square', interactive: false }).addTo(measureLayer);
    L.polyline(latlngs, { color: '#B666FF', weight: 4.5, opacity: 1, lineCap: 'square', interactive: false }).addTo(measureLayer);
    L.polyline(latlngs, { color: '#F3E8FF', weight: 1.4, opacity: 0.78, lineCap: 'square', interactive: false }).addTo(measureLayer);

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

    if (map) {
      const routeBounds = L.latLngBounds(latlngs);
      const bottomPad = window.innerWidth < 768 ? 245 : 80;
      map.fitBounds(routeBounds, {
        paddingTopLeft: [52, 138],
        paddingBottomRight: [52, bottomPad],
        maxZoom: 15,
        animate: true
      });
    }
  }

  // ── Chronological Footprint Replay Mode ──
  function stopReplayTimer() {
    state.replayPlaying = false;
    if (replayTimer) {
      clearInterval(replayTimer);
      replayTimer = null;
    }
    if (els.btnReplayPlay) els.btnReplayPlay.textContent = '▶ PLAY';
  }

  function buildReplayStops() {
    const all = getAllPlaces();
    const visited = all.filter((p) => p.status === 'visited');
    const source = visited.length >= 2 ? visited : all;
    return [...source].sort((a, b) => String(a.date || '9999-99-99').localeCompare(String(b.date || '9999-99-99')));
  }

  function setReplayMode(enabled) {
    if (enabled) {
      if (state.pickMode) exitPickMode();
      if (state.measureMode) setMeasureMode(false);
      setDrawerExpanded(false);
      if (map) map.closePopup();

      const stops = buildReplayStops();
      if (!stops.length) {
        showToast('暂无足迹可回放，先去标记几个地点吧');
        return;
      }
      state.replayStops = stops;
      state.replayIndex = 0;
      state.replayMode = true;
      els.replayCard.classList.remove('hidden');
      renderReplayState(true);
    } else {
      stopReplayTimer();
      state.replayMode = false;
      state.replayStops = [];
      els.replayCard.classList.add('hidden');
      if (replayLayer) replayLayer.clearLayers();
      if (state.selectedPlaceId) {
        setMarkerSelected(state.selectedPlaceId, false);
        state.selectedPlaceId = null;
      }
    }
    syncNavTabs();
  }

  function stepReplay(delta) {
    if (!state.replayMode || !state.replayStops.length) return;
    const len = state.replayStops.length;
    state.replayIndex = (state.replayIndex + delta + len) % len;
    renderReplayState(true);
  }

  function toggleReplayPlay() {
    if (!state.replayMode || state.replayStops.length <= 1) return;
    if (state.replayPlaying) {
      stopReplayTimer();
    } else {
      state.replayPlaying = true;
      els.btnReplayPlay.textContent = '❚❚ PAUSE';
      replayTimer = setInterval(() => {
        stepReplay(1);
      }, 3400);
    }
  }

  function renderReplayState(shouldFly) {
    if (!replayLayer || !state.replayStops.length) return;
    replayLayer.clearLayers();

    const stops = state.replayStops;
    const idx = state.replayIndex;
    const current = stops[idx];
    const allCoords = stops.map((s) => [s.lat, s.lng]);

    // Full trail backdrop (dashed subtle purple)
    if (allCoords.length >= 2) {
      L.polyline(allCoords, {
        color: '#A855F7',
        weight: 3.5,
        opacity: 0.42,
        dashArray: '7, 7',
        interactive: false
      }).addTo(replayLayer);
    }

    // Completed chronological segment up to current index (glowing purple)
    const visitedSoFar = allCoords.slice(0, idx + 1);
    if (visitedSoFar.length >= 2) {
      L.polyline(visitedSoFar, { color: '#A855F7', weight: 11, opacity: 0.25, interactive: false }).addTo(replayLayer);
      L.polyline(visitedSoFar, { color: '#B666FF', weight: 4, opacity: 0.96, interactive: false }).addTo(replayLayer);
    }

    // Numbered stop badges (offset slightly to bottom-right so Blip remains clear)
    stops.forEach((stop, i) => {
      const num = String(i + 1).padStart(2, '0');
      const activeCls = i === idx ? ' active' : '';
      const badgeIcon = L.divIcon({
        className: 'custom-pin-wrap',
        html: `<div class="gta-trail-step${activeCls}">${num}</div>`,
        iconSize: [24, 24],
        iconAnchor: [-6, -6]
      });
      const stepMarker = L.marker([stop.lat, stop.lng], {
        icon: badgeIcon,
        zIndexOffset: i === idx ? 700 : 560
      });
      stepMarker.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        stopReplayTimer();
        state.replayIndex = i;
        renderReplayState(true);
      });
      stepMarker.addTo(replayLayer);
    });

    // Highlight active Blip reticle + pulse
    if (state.selectedPlaceId && state.selectedPlaceId !== current.id) {
      setMarkerSelected(state.selectedPlaceId, false);
    }
    state.selectedPlaceId = current.id;
    setMarkerSelected(current.id, true);

    // Compute cumulative trail distance & leg distance
    let totalMeters = 0;
    let legMeters = 0;
    for (let i = 1; i <= idx; i++) {
      const seg = haversineMeters(stops[i - 1].lat, stops[i - 1].lng, stops[i].lat, stops[i].lng);
      totalMeters += seg;
      if (i === idx) legMeters = seg;
    }

    const numStr = String(idx + 1).padStart(2, '0');
    const totStr = String(stops.length).padStart(2, '0');
    els.replayStepBadge.textContent = `${numStr} / ${totStr}`;

    const pct = stops.length > 1 ? Math.round((idx / (stops.length - 1)) * 100) : 100;
    const statusCls = current.status === 'visited' ? 'visited' : 'wishlist';
    const statusText = current.status === 'visited' ? 'VISITED' : 'WISHLIST';
    const photo = getPlacePhoto(current);

    els.replayBody.innerHTML = `
      <div class="replay-progress-track"><div class="replay-progress-fill" style="width:${pct}%"></div></div>
      <div class="replay-stop-row">
        ${photo ? `<img class="replay-thumb" src="${esc(photo)}" alt="" data-replay-photo="${esc(current.id)}" />` : ''}
        <div class="replay-stop-info">
          <div class="replay-stop-name">${esc(current.name)}</div>
          <div class="replay-stop-meta">
            <span class="tag ${statusCls}">${statusText}</span>
            <span class="tag">${esc(current.category || '其他')}</span>
            ${current.date ? `<span>${esc(current.date)}</span>` : ''}
          </div>
          ${current.note ? `<div class="replay-stop-note">${esc(current.note)}</div>` : ''}
        </div>
      </div>
      <div class="replay-trail-stats">
        <span>${idx === 0 ? 'ORIGIN // 起点站' : `LEG +${formatDistance(legMeters)}`}</span>
        <span>TRAIL ${formatDistance(totalMeters)}</span>
      </div>
    `;

    if (shouldFly && map) {
      map.flyTo([current.lat, current.lng], Math.max(map.getZoom(), 13), { duration: 0.75 });
    }
  }

  // ── Add / Edit Place Flow + Keyword Search & Geolocation ──
  function updatePhotoPreviewUi(dataUrl, statusText) {
    state.draftPhoto = dataUrl || '';
    if (state.draftPhoto) {
      els.addPhotoPreview.src = state.draftPhoto;
      els.addPhotoPreviewWrap.classList.remove('hidden');
      els.btnPhotoClear.classList.remove('hidden');
      els.addPhotoStatus.textContent = statusText || '已附加回忆照片';
    } else {
      els.addPhotoPreview.removeAttribute('src');
      els.addPhotoPreviewWrap.classList.add('hidden');
      els.btnPhotoClear.classList.add('hidden');
      els.addPhotoStatus.textContent = '未添加照片';
      els.addPhotoInput.value = '';
    }
  }

  function setModalStatusAndCategory(statusVal, categoryVal) {
    state.addStatus = statusVal || 'visited';
    state.addCategory = categoryVal || '校园';
    els.addStatusSeg.querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.val === state.addStatus);
    });
    let matchedCat = false;
    els.addCatPicker.querySelectorAll('.cat-pill').forEach((b) => {
      const hit = b.dataset.val === state.addCategory;
      if (hit) matchedCat = true;
      b.classList.toggle('active', hit);
    });
    if (!matchedCat) {
      state.addCategory = '其他';
      els.addCatPicker.querySelectorAll('.cat-pill').forEach((b) => {
        b.classList.toggle('active', b.dataset.val === '其他');
      });
    }
  }

  function enterPickMode(keepEditing) {
    if (state.measureMode) setMeasureMode(false);
    if (state.replayMode) setReplayMode(false);
    setDrawerExpanded(false);
    if (!keepEditing) {
      state.editingPlaceId = null;
      els.addName.value = '';
      els.addNote.value = '';
      els.addDate.value = todayIso();
      setModalStatusAndCategory('visited', '校园');
      updatePhotoPreviewUi('', '');
    }
    state.pickMode = true;
    els.pickBanner.classList.remove('hidden');
    els.crosshair.classList.remove('hidden');
    els.addModal.classList.add('hidden');
    els.pickResults.classList.add('hidden');
    els.pickSearchInput.value = '';
    syncNavTabs();
  }

  function exitPickMode() {
    state.pickMode = false;
    state.editingPlaceId = null;
    state.draftCoord = null;
    els.pickBanner.classList.add('hidden');
    els.crosshair.classList.add('hidden');
    els.pickResults.classList.add('hidden');
    els.addModal.classList.add('hidden');
    if (draftMarker && map) {
      map.removeLayer(draftMarker);
      draftMarker = null;
    }
    syncNavTabs();
  }

  function placeDraftMarker(lat, lng) {
    if (!map) return;
    if (draftMarker) map.removeLayer(draftMarker);
    draftMarker = L.marker([lat, lng], {
      draggable: true,
      icon: L.divIcon({
        className: 'custom-pin-wrap',
        html: `<div class="gta-wp-marker"><span class="gta-wp-diamond" style="border-color:#F5C451;box-shadow:0 0 12px rgba(245,196,81,0.9)"></span><span class="gta-wp-core" style="background:#F5C451"></span></div>`,
        iconSize: [44, 44],
        iconAnchor: [22, 22]
      })
    }).addTo(map);

    draftMarker.on('dragend', () => {
      const pos = draftMarker.getLatLng();
      state.draftCoord = {
        lat: Number(pos.lat.toFixed(6)),
        lng: Number(pos.lng.toFixed(6))
      };
      els.addCoordText.textContent = `${state.draftCoord.lat.toFixed(4)}, ${state.draftCoord.lng.toFixed(4)}`;
    });
  }

  function openAddModalWithCoord(lat, lng, preset) {
    state.draftCoord = {
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6))
    };
    placeDraftMarker(state.draftCoord.lat, state.draftCoord.lng);

    els.addCoordText.textContent = `${state.draftCoord.lat.toFixed(4)}, ${state.draftCoord.lng.toFixed(4)}`;
    if (preset) {
      if (preset.name && !els.addName.value.trim()) els.addName.value = preset.name;
      if (preset.category) setModalStatusAndCategory(state.addStatus, preset.category);
    }
    if (!els.addDate.value) els.addDate.value = todayIso();

    els.addModalTitle.textContent = state.editingPlaceId ? 'EDIT BLIP // 编辑足迹' : 'NEW BLIP // 标记新地点';
    els.btnAddSubmit.textContent = state.editingPlaceId ? 'UPDATE BLIP // 保存修改' : 'SAVE BLIP // 暂存';

    els.pickBanner.classList.add('hidden');
    els.crosshair.classList.add('hidden');
    els.pickResults.classList.add('hidden');
    els.addModal.classList.remove('hidden');
    setTimeout(() => els.addName.focus(), 80);
  }

  function openEditModalForPlace(place) {
    if (!place) return;
    if (state.measureMode) setMeasureMode(false);
    if (state.replayMode) setReplayMode(false);
    if (map) map.closePopup();
    setDrawerExpanded(false);

    state.editingPlaceId = place.id;
    state.pickMode = true;
    els.addName.value = place.name || '';
    els.addDate.value = place.date || todayIso();
    els.addNote.value = place.note || '';
    setModalStatusAndCategory(place.status || 'visited', place.category || '其他');
    const photo = getPlacePhoto(place);
    updatePhotoPreviewUi(photo, photo ? '已附加照片（可更换或移除）' : '');

    openAddModalWithCoord(place.lat, place.lng);
    syncNavTabs();
  }

  function togglePlaceStatusQuick(place) {
    if (!place) return;
    const nextStatus = place.status === 'visited' ? 'wishlist' : 'visited';
    const updated = {
      id: place.id,
      name: place.name,
      status: nextStatus,
      category: place.category || '其他',
      lat: place.lat,
      lng: place.lng,
      date: nextStatus === 'visited' ? todayIso() : (place.date || todayIso()),
      note: place.note || ''
    };
    const photo = getPlacePhoto(place);
    if (photo) updated.photo = photo;

    const rest = state.localPlaces.filter((p) => p.id !== place.id);
    if (!saveLocalPlaces([updated, ...rest])) return;
    if (map) map.closePopup();
    renderAll();
    showToast(nextStatus === 'visited' ? 'VISITED // 已打卡为去过' : 'WISHLIST // 已移回想去清单');
  }

  // ── Keyword Place Search (Offline Ningbo Landmarks + Live Nominatim WGS84->GCJ02) ──
  function parseDirectCoord(q) {
    const m = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (!m) return null;
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    if (Math.abs(a) <= 90 && Math.abs(b) <= 180) return { lat: a, lng: b };
    return null;
  }

  function renderPickResults(items, statusNote) {
    if (!items.length) {
      els.pickResults.innerHTML = `<div class="pick-result-item"><span class="pick-res-sub">${esc(statusNote || '未找到匹配地点，可直接点击地图或移动准星落点')}</span></div>`;
      els.pickResults.classList.remove('hidden');
      return;
    }
    els.pickResults.innerHTML = items
      .map((item, idx) => `
        <button type="button" class="pick-result-item" data-pick-idx="${idx}">
          <div class="pick-res-main">
            <div class="pick-res-name">${esc(item.name)}</div>
            <div class="pick-res-sub">${esc(item.sub || `${item.lat.toFixed(4)}, ${item.lng.toFixed(4)}`)}</div>
          </div>
          <span class="pick-res-tag">${esc(item.sourceTag || 'GCJ-02')}</span>
        </button>
      `)
      .join('');
    els.pickResults._items = items;
    els.pickResults.classList.remove('hidden');
  }

  async function runPickSearch() {
    const raw = els.pickSearchInput.value.trim();
    if (!raw) {
      // Show curated local presets for instant one-tap picking
      renderPickResults(
        LOCAL_LANDMARKS.slice(0, 6).map((l) => ({ ...l, sourceTag: '常用' }))
      );
      return;
    }

    // 1. Direct coordinate input
    const direct = parseDirectCoord(raw);
    if (direct) {
      renderPickResults([{ name: `自定义坐标 (${direct.lat.toFixed(4)}, ${direct.lng.toFixed(4)})`, sub: 'GCJ-02 直达定位', lat: direct.lat, lng: direct.lng, sourceTag: 'COORD' }]);
      return;
    }

    // 2. Instant offline landmark matches
    const lower = raw.toLowerCase();
    const localHits = LOCAL_LANDMARKS.filter(
      (l) => l.name.toLowerCase().includes(lower) || l.sub.toLowerCase().includes(lower)
    ).map((l) => ({ ...l, sourceTag: '宁波常用' }));

    if (localHits.length) {
      renderPickResults(localHits);
    } else {
      renderPickResults([], '正在检索地名…');
    }

    // 3. Live online search via Nominatim (with automatic WGS-84 -> GCJ-02 conversion)
    if (searchAbort) searchAbort.abort();
    searchAbort = new AbortController();
    const timer = setTimeout(() => searchAbort && searchAbort.abort(), 5500);

    try {
      const qEncoded = encodeURIComponent(raw);
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&accept-language=zh-CN&q=${qEncoded}`;
      const resp = await fetch(url, { signal: searchAbort.signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const onlineHits = (Array.isArray(data) ? data : []).map((d) => {
        const gcj = wgs84ToGcj02(Number(d.lat), Number(d.lon));
        const shortName = d.name || String(d.display_name || '').split(',')[0].trim() || raw;
        return {
          name: shortName,
          sub: String(d.display_name || '').slice(0, 64),
          lat: gcj.lat,
          lng: gcj.lng,
          sourceTag: 'SEARCH'
        };
      });

      const merged = [...localHits, ...onlineHits].slice(0, 7);
      renderPickResults(merged, '未找到匹配地点，请点击地图或拖动准星落点');
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!localHits.length) {
        renderPickResults([], '离线或搜索超时，可直接点击地图或使用「准星落点」');
      }
    } finally {
      clearTimeout(timer);
    }
  }

  function locateUserPosition() {
    if (!navigator.geolocation) {
      showToast('当前浏览器不支持定位');
      return;
    }
    showToast('GPS LOCATING // 正在获取当前位置…', 2000);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const gcj = wgs84ToGcj02(pos.coords.latitude, pos.coords.longitude);
        if (map) map.flyTo([gcj.lat, gcj.lng], 15, { duration: 0.7 });
        openAddModalWithCoord(gcj.lat, gcj.lng);
      },
      () => {
        showToast('定位未授权或失败，请直接点击地图落点', 2600);
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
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
    const clean = places.map(({ _local, _isOverride, photo, ...rest }) => {
      // Keep external photo URLs; skip bulky inline data:image base64 strings when pasting to chat
      if (typeof photo === 'string' && photo && !photo.startsWith('data:')) {
        return { ...rest, photo };
      }
      return rest;
    });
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
    const isOverride = state.remotePlaces.some((p) => p.id === id);
    const next = state.localPlaces.filter((p) => p.id !== id);
    saveLocalPlaces(next);
    if (map) map.closePopup();
    renderAll();
    showToast(isOverride ? 'RESTORED // 已还原为云端版本' : 'REMOVED // 已删除本地暂存地点');
  }

  // ── Drawer & Filters ──
  function setDrawerExpanded(expanded) {
    if (expanded) {
      if (state.pickMode) exitPickMode();
      if (state.replayMode) setReplayMode(false);
    }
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
    setReplayMode(false);
    exitPickMode();
    setDrawerExpanded(false);
    closeLightbox();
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
      if (state.replayMode) setReplayMode(false);
      setDrawerExpanded(false);
      fitAllPlaces(true);
      syncNavTabs();
    });

    els.tabPlaces.addEventListener('click', () => {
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
    els.btnMeasureSwap.addEventListener('click', swapMeasurePoints);
    els.btnMeasureClear.addEventListener('click', clearMeasurePoints);
    els.btnMeasureExit.addEventListener('click', () => setMeasureMode(false));

    els.btnReplay.addEventListener('click', () => setReplayMode(!state.replayMode));
    els.btnReplayPrev.addEventListener('click', () => { stopReplayTimer(); stepReplay(-1); });
    els.btnReplayPlay.addEventListener('click', toggleReplayPlay);
    els.btnReplayNext.addEventListener('click', () => { stopReplayTimer(); stepReplay(1); });
    els.btnReplayExit.addEventListener('click', () => setReplayMode(false));

    els.replayBody.addEventListener('click', (ev) => {
      const thumb = ev.target.closest('[data-replay-photo]');
      if (!thumb) return;
      const place = getAllPlaces().find((p) => p.id === thumb.dataset.replayPhoto);
      if (place) openLightbox(place);
    });

    els.btnAdd.addEventListener('click', () => {
      if (state.pickMode) {
        exitPickMode();
      } else {
        enterPickMode(false);
      }
    });
    els.btnCancelPick.addEventListener('click', exitPickMode);
    els.btnPickSearch.addEventListener('click', () => void runPickSearch());
    els.pickSearchInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        void runPickSearch();
      }
    });
    els.pickSearchInput.addEventListener('focus', () => {
      if (!els.pickSearchInput.value.trim() && els.pickResults.classList.contains('hidden')) {
        renderPickResults(LOCAL_LANDMARKS.slice(0, 6).map((l) => ({ ...l, sourceTag: '常用' })));
      }
    });
    els.pickResults.addEventListener('click', (ev) => {
      const itemBtn = ev.target.closest('[data-pick-idx]');
      if (!itemBtn) return;
      const items = els.pickResults._items || [];
      const hit = items[Number(itemBtn.dataset.pickIdx)];
      if (!hit) return;
      if (map) map.flyTo([hit.lat, hit.lng], 15, { duration: 0.65 });
      openAddModalWithCoord(hit.lat, hit.lng, { name: hit.name, category: hit.category });
    });
    els.btnPickLocate.addEventListener('click', locateUserPosition);
    els.btnPickCenter.addEventListener('click', () => {
      if (!map) return;
      const c = map.getCenter();
      openAddModalWithCoord(c.lat, c.lng);
    });

    els.btnRepick.addEventListener('click', () => {
      els.addModal.classList.add('hidden');
      els.pickBanner.classList.remove('hidden');
      els.crosshair.classList.remove('hidden');
      state.pickMode = true;
      syncNavTabs();
    });
    els.btnCloseAdd.addEventListener('click', exitPickMode);
    els.btnAddCancel.addEventListener('click', exitPickMode);

    els.btnFit.addEventListener('click', () => fitAllPlaces(true));
    els.btnLabels.addEventListener('click', toggleLabels);
    els.btnZoomIn.addEventListener('click', () => map && map.zoomIn());
    els.btnZoomOut.addEventListener('click', () => map && map.zoomOut());

    document.querySelectorAll('.layer-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchLayer(btn.dataset.layer));
    });

    els.drawerHandle.addEventListener('click', () => setDrawerExpanded(!state.drawerExpanded));

    // Drawer search input
    els.drawerSearch.addEventListener('input', () => {
      state.searchQuery = els.drawerSearch.value;
      els.btnDrawerSearchClear.classList.toggle('hidden', !state.searchQuery);
      renderAll();
    });
    els.btnDrawerSearchClear.addEventListener('click', () => {
      state.searchQuery = '';
      els.drawerSearch.value = '';
      els.btnDrawerSearchClear.classList.add('hidden');
      renderAll();
      els.drawerSearch.focus();
    });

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
        } else if (act === 'edit') {
          openEditModalForPlace(place);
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
      } else if (act === 'edit') {
        openEditModalForPlace(place);
      } else if (act === 'toggle-status') {
        togglePlaceStatusQuick(place);
      } else if (act === 'photo') {
        openLightbox(place);
      } else if (act === 'copy') {
        void copyPlacesForWinston([place]);
      } else if (act === 'delete') {
        deleteLocalPlace(id);
      }
    });

    // Add / Edit Form controls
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

    els.addPhotoInput.addEventListener('change', async () => {
      const file = els.addPhotoInput.files && els.addPhotoInput.files[0];
      if (!file) return;
      els.addPhotoStatus.textContent = '正在压缩照片…';
      try {
        const dataUrl = await compressImageFile(file, 920, 0.78);
        const kb = Math.round((dataUrl.length * 3) / 4 / 1024);
        updatePhotoPreviewUi(dataUrl, `已压缩 (${kb} KB)`);
      } catch (_) {
        updatePhotoPreviewUi('', '');
        showToast('照片读取失败，请换一张图片');
      }
    });

    els.btnPhotoClear.addEventListener('click', () => {
      updatePhotoPreviewUi('', '');
    });

    els.addPlaceForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const name = els.addName.value.trim();
      if (!name || !state.draftCoord) return;

      const isEdit = Boolean(state.editingPlaceId);
      const targetId = state.editingPlaceId || `place-${Date.now()}`;
      const record = {
        id: targetId,
        name,
        status: state.addStatus,
        category: state.addCategory,
        lat: state.draftCoord.lat,
        lng: state.draftCoord.lng,
        date: els.addDate.value || todayIso(),
        note: els.addNote.value.trim()
      };
      if (state.draftPhoto) record.photo = state.draftPhoto;

      const rest = state.localPlaces.filter((p) => p.id !== targetId);
      if (!saveLocalPlaces([record, ...rest])) return;

      els.addName.value = '';
      els.addNote.value = '';
      updatePhotoPreviewUi('', '');
      exitPickMode();
      renderAll();
      focusPlace(record.id);
      if (!isEdit) {
        await copyPlacesForWinston([record]);
      } else {
        showToast('UPDATED // 足迹信息已更新');
      }
    });

    els.btnCopyAllLocal.addEventListener('click', () => {
      void copyPlacesForWinston(state.localPlaces);
    });

    // Lightbox close
    els.btnLightboxClose.addEventListener('click', closeLightbox);
    els.lightbox.addEventListener('click', (ev) => {
      if (ev.target === els.lightbox) closeLightbox();
    });

    // Desktop Escape shortcut
    document.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || !state.unlocked) return;
      if (!els.lightbox.classList.contains('hidden')) {
        closeLightbox();
      } else if (!els.addModal.classList.contains('hidden') || state.pickMode) {
        exitPickMode();
      } else if (state.measureMode) {
        setMeasureMode(false);
      } else if (state.replayMode) {
        setReplayMode(false);
      } else if (state.drawerExpanded) {
        setDrawerExpanded(false);
      }
    });
  }

  // ── Bootstrap ──
  async function init() {
    bindEvents();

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
