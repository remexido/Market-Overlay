// ==UserScript==
// @name         Torn Item Market Overlay
// @namespace    codex.torn.market
// @version      0.2.0
// @description  Adds seller status and stats to Torn item market and bazaar listings.
// @match        https://www.torn.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      api.torn.com
// ==/UserScript==

(function () {
  'use strict';

  const STYLE_ID = 'codex-item-market-style';
  const SETTINGS_ID = 'codex-item-market-settings';
  const SETTINGS_BUTTON_CLASS = 'codex-market-settings-button';
  const SELLER_BADGE_CLASS = 'codex-market-seller-badge';
  const REFRESH_MS = 2200;
  const SELLER_CACHE_TTL_MS = 5 * 60 * 1000;
  const SELLER_FETCH_CONCURRENCY = 4;
  const MAX_VISIBLE_SELLERS = 12;
  const DOM_REFRESH_DEBOUNCE_MS = 700;
  const SELLER_CACHE_VERSION = 'v2';
  const USER_SELECTIONS = 'basic,profile,personalstats';
  const DEFAULTS = {
    apiKey: '',
  };

  let refreshScheduled = false;
  let sellerRefreshToken = 0;
  let refreshTimer = null;
  let sellerRefreshInFlight = false;

  if (!isSupportedMarketPage()) {
    return;
  }

  injectStyle();
  createSettingsButton();
  scheduleRefresh();

  const observer = new MutationObserver(() => {
    if (!document.hidden) {
      scheduleRefresh();
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      scheduleRefresh();
    }
  });

  setInterval(() => {
    if (!document.hidden && !sellerRefreshInFlight) {
      scheduleRefresh();
    }
  }, REFRESH_MS);

  function isSupportedMarketPage() {
    const href = window.location.href.toLowerCase();
    return href.includes('itemmarket') ||
      href.includes('sid=itemmarket') ||
      href.includes('bazaar') ||
      href.includes('sid=bazaar');
  }

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) {
      return;
    }

    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .${SELLER_BADGE_CLASS} {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        margin-top: 0;
        margin-left: 4px;
        padding: 1px 5px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        font: 9px/1.1 Consolas, Monaco, monospace;
        white-space: nowrap;
        vertical-align: middle;
      }

      .${SELLER_BADGE_CLASS} {
        background: rgba(12, 17, 22, 0.92);
        color: #eef6ff;
        border-color: rgba(255, 255, 255, 0.12);
      }

      .codex-market-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 11px;
        height: 11px;
        font-size: 9px;
        line-height: 1;
        opacity: 0.3;
      }

      .codex-market-icon[data-active="1"] {
        opacity: 1;
      }

      .codex-market-icon[data-kind="hospital"][data-active="1"] {
        color: #ff6b6b;
      }

      .codex-market-icon[data-kind="travel"][data-active="1"] {
        color: #7ec8ff;
      }

      .codex-market-icon[data-kind="clothing"][data-active="1"] {
        color: #f3b2ff;
      }

      .codex-market-presence {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #6b7280;
        box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.08);
      }

      .codex-market-presence[data-presence="online"] {
        background: #73d216;
      }

      .codex-market-presence[data-presence="idle"] {
        background: #e0a800;
      }

      .codex-market-presence[data-presence="offline"] {
        background: #8f98a3;
      }

      .codex-market-stat {
        color: #eef6ff;
        font-variant-numeric: tabular-nums;
        letter-spacing: -0.2px;
      }

      .${SETTINGS_BUTTON_CLASS} {
        position: fixed;
        right: 14px;
        bottom: 14px;
        z-index: 999999;
        padding: 8px 10px;
        border: 1px solid rgba(255, 255, 255, 0.15);
        border-radius: 8px;
        background: rgba(12, 17, 22, 0.96);
        color: #edf5fd;
        font: 12px/1 Consolas, Monaco, monospace;
        cursor: pointer;
      }

      #${SETTINGS_ID} {
        position: fixed;
        right: 14px;
        bottom: 60px;
        z-index: 999999;
        width: 320px;
        padding: 12px;
        border: 1px solid rgba(255, 255, 255, 0.15);
        border-radius: 10px;
        background: rgba(12, 17, 22, 0.98);
        color: #edf5fd;
        font: 12px/1.45 Consolas, Monaco, monospace;
        box-shadow: 0 10px 32px rgba(0, 0, 0, 0.35);
      }

      #${SETTINGS_ID}[hidden] {
        display: none;
      }

      #${SETTINGS_ID} h3 {
        margin: 0 0 10px;
        font-size: 14px;
      }

      #${SETTINGS_ID} label {
        display: block;
        margin: 0 0 6px;
      }

      #${SETTINGS_ID} input {
        width: 100%;
        margin: 0 0 10px;
        padding: 7px 8px;
        box-sizing: border-box;
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 6px;
        background: rgba(255, 255, 255, 0.05);
        color: #edf5fd;
      }

      #${SETTINGS_ID} .actions {
        display: flex;
        gap: 8px;
      }

      #${SETTINGS_ID} button {
        border: 1px solid rgba(255, 255, 255, 0.15);
        border-radius: 6px;
        background: #16212c;
        color: #edf5fd;
        padding: 7px 10px;
        cursor: pointer;
      }

      #${SETTINGS_ID} .hint {
        margin-top: 8px;
        color: rgba(237, 245, 253, 0.78);
      }
    `;

    document.head.appendChild(style);
  }

  function createSettingsButton() {
    if (document.querySelector(`.${SETTINGS_BUTTON_CLASS}`)) {
      return;
    }

    const button = document.createElement('button');
    button.className = SETTINGS_BUTTON_CLASS;
    button.type = 'button';
    button.textContent = 'Market Overlay';
    button.addEventListener('click', toggleSettingsPanel);
    document.body.appendChild(button);
  }

  async function toggleSettingsPanel() {
    let panel = document.getElementById(SETTINGS_ID);
    if (!panel) {
      panel = await createSettingsPanel();
      document.body.appendChild(panel);
      return;
    }

    panel.hidden = !panel.hidden;
  }

  async function createSettingsPanel() {
    const settings = await loadSettings();
    const panel = document.createElement('section');
    panel.id = SETTINGS_ID;
    panel.innerHTML = `
      <h3>Item Market Settings</h3>
      <label for="codex-api-key">Torn API key</label>
      <input id="codex-api-key" type="password" value="${escapeHtml(settings.apiKey)}" placeholder="Needed for seller status + stats" />
      <div class="actions">
        <button type="button" data-action="save">Save</button>
      </div>
      <div class="hint">Sem API key o script nao mostra info extra do vendedor.</div>
    `;

    panel.addEventListener('click', async (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || target.dataset.action !== 'save') {
        return;
      }

      const apiKeyInput = panel.querySelector('#codex-api-key');
      if (!(apiKeyInput instanceof HTMLInputElement)) {
        return;
      }

      await GM_setValue('itemMarketSettings', {
        apiKey: apiKeyInput.value.trim(),
      });

      scheduleRefresh();
    });

    return panel;
  }

  async function loadSettings() {
    const raw = await GM_getValue('itemMarketSettings', DEFAULTS);
    return {
      ...DEFAULTS,
      ...(raw || {})
    };
  }

  function scheduleRefresh() {
    if (refreshScheduled) {
      return;
    }

    refreshScheduled = true;
    if (refreshTimer) {
      window.clearTimeout(refreshTimer);
    }

    refreshTimer = window.setTimeout(() => {
      refreshTimer = null;
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          refreshView().catch((error) => {
            console.error('Torn market overlay refresh failed:', error);
          });
        });
      });
    }, DOM_REFRESH_DEBOUNCE_MS);
  }

  async function refreshView() {
    refreshScheduled = false;
    const settings = await loadSettings();
    const listings = collectListings();
    if (listings.length) {
      await applySellerBadges(listings, settings);
      return;
    }

    const bazaarOwnerListing = collectBazaarOwnerListing();
    if (bazaarOwnerListing) {
      await applySellerBadges([bazaarOwnerListing], settings);
      return;
    }

    clearInjectedUi();
  }

  function collectListings() {
    const listings = [];
    const seen = new Set();

    for (const root of collectSellerRows()) {
      const listing = parseListing(root);
      if (listing) {
        const key = buildListingKey(listing);
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        listings.push(listing);
      }
    }

    return listings;
  }

  function collectBazaarOwnerListing() {
    const ownerAnchor = findBazaarOwnerAnchor();
    if (!ownerAnchor) {
      return null;
    }

    const sellerId = extractXid(ownerAnchor.href);
    if (!sellerId) {
      return null;
    }

    const mountNode = ownerAnchor;
    return {
      root: ownerAnchor.closest('div, li, section, header') || ownerAnchor,
      itemName: 'Bazaar',
      sellerId,
      sellerName: normalize(ownerAnchor.textContent) || 'Bazaar owner',
      sellerMountNode: mountNode,
      quantity: 1,
      price: 1,
      unitPrice: 1
    };
  }

  function findBazaarOwnerAnchor() {
    const selectors = [
      'a[href*="profiles.php?XID="]',
      'a[href*="step=profile&XID="]'
    ];

    for (const selector of selectors) {
      for (const node of document.querySelectorAll(selector)) {
        if (!(node instanceof HTMLAnchorElement)) {
          continue;
        }

        const text = normalize(node.textContent);
        const context = normalize(node.closest('header, div, section, li')?.textContent || '');
        const href = node.href.toLowerCase();

        if (!extractXid(href)) {
          continue;
        }

        if (
          /bazaar|shop|items total|search|owner|seller/i.test(context) ||
          /bazaar/i.test(text)
        ) {
          return node;
        }
      }
    }

    return null;
  }

  function collectSellerRows() {
    const anchors = Array.from(document.querySelectorAll('a[href*="profiles.php?XID="], a[href*="step=profile&XID="]'))
      .filter((node) => node instanceof HTMLAnchorElement);
    const rows = [];
    const seen = new Set();

    for (const anchor of anchors) {
      const row = findListingRow(anchor);
      if (!row || !looksLikeListing(row)) {
        continue;
      }

      const key = `${anchor.href}|${normalize(row.textContent).slice(0, 120)}`;
      if (seen.has(key)) {
        continue;
      }

      seen.add(key);
      rows.push(row);
    }

    return rows;
  }

  function findListingRow(node) {
    const selectors = [
      'li',
      'tr',
      '[class*="row"]',
      '[class*="seller"]',
      '[class*="listing"]',
      '[class*="itemMarket"]'
    ];

    for (const selector of selectors) {
      const match = node.closest(selector);
      if (match instanceof HTMLElement) {
        return match;
      }
    }

    return node.parentElement instanceof HTMLElement ? node.parentElement : null;
  }

  function buildListingKey(listing) {
    return [
      listing.sellerId || listing.sellerName || 'unknown',
      listing.price || 0,
      listing.quantity || 0
    ].join('|');
  }

  function looksLikeListing(node) {
    const text = normalize(node.textContent).toLowerCase();
    return /\$[\d,]+/.test(text) &&
      (/qty|quantity|seller|buy|unit price|price|market/.test(text) || !!node.querySelector('a[href*="XID="]'));
  }

  function parseListing(root) {
    const text = normalize(root.textContent);
    const moneyValues = extractCurrencyValues(text);
    if (!moneyValues.length) {
      return null;
    }

    const sellerAnchor = root.querySelector('a[href*="profiles.php?XID="], a[href*="step=profile&XID="]');
    const sellerId = sellerAnchor ? extractXid(sellerAnchor.href) : null;
    const sellerName = sellerAnchor ? normalize(sellerAnchor.textContent) : inferSellerName(root);
    const sellerMountNode = sellerAnchor || findSellerMountNode(root);
    const itemName = inferItemName(root);
    const quantity = inferQuantity(text);
    const price = chooseListingPrice(moneyValues, quantity);
    if (!price) {
      return null;
    }

    return {
      root,
      itemName,
      sellerId,
      sellerName,
      sellerMountNode,
      quantity,
      price,
      unitPrice: quantity > 0 ? price / quantity : price
    };
  }

  function findSellerMountNode(root) {
    const candidates = Array.from(root.querySelectorAll('a, span, p, div, strong, b'))
      .filter((node) => node instanceof HTMLElement)
      .filter((node) => {
        const text = normalize(node.textContent);
        return !!text && text.length < 40 && !/\$[\d,]+/.test(text);
      });

    return candidates[0] || root;
  }

  function inferSellerName(root) {
    const candidates = Array.from(root.querySelectorAll('a, span, p, div, strong, b'))
      .map((node) => normalize(node.textContent))
      .filter(Boolean)
      .filter((value) => !/^\$[\d,]+$/.test(value))
      .filter((value) => value.length < 40);

    return candidates[0] || 'Unknown';
  }

  function inferItemName(root) {
    const candidates = Array.from(root.querySelectorAll('img[alt], [title], strong, b, h4, h5, h6, span, p, div'))
      .map((node) => {
        if (node instanceof HTMLImageElement) {
          return normalize(node.alt);
        }
        if (node instanceof HTMLElement) {
          return normalize(node.getAttribute('title') || node.textContent);
        }
        return '';
      })
      .filter(Boolean)
      .filter((value) => !/\$[\d,]+/.test(value))
      .filter((value) => value.length >= 3)
      .filter((value) => value.length <= 80);

    return candidates[0] || 'Visible item';
  }

  function inferQuantity(text) {
    const quantityPatterns = [
      /(?:qty|quantity|x)\s*[:#]?\s*(\d[\d,]*)/i,
      /(\d[\d,]*)\s*(?:units|items|pcs|copies)/i
    ];

    for (const pattern of quantityPatterns) {
      const match = text.match(pattern);
      if (match) {
        return Number(match[1].replace(/,/g, ''));
      }
    }

    return 1;
  }

  function chooseListingPrice(values, quantity) {
    if (!values.length) {
      return null;
    }

    if (values.length === 1) {
      return values[0];
    }

    if (quantity > 1) {
      return Math.max(...values);
    }

    return values[0];
  }

  async function applySellerBadges(listings, settings) {
    clearSellerBadges();

    if (!settings.apiKey) {
      return;
    }

    sellerRefreshInFlight = true;
    const targetListings = listings.slice(0, MAX_VISIBLE_SELLERS);
    const token = ++sellerRefreshToken;
    const uniqueIds = Array.from(new Set(targetListings.map((listing) => listing.sellerId).filter(Boolean)));
    const sellerData = new Map();

    try {
      await runWithConcurrency(uniqueIds, SELLER_FETCH_CONCURRENCY, async (sellerId) => {
        const data = await loadSellerData(sellerId, settings.apiKey);
        sellerData.set(sellerId, data);
      });

      if (token !== sellerRefreshToken) {
        return;
      }

      for (const listing of targetListings) {
        if (!listing.sellerId) {
          continue;
        }

        injectSellerBadge(listing, sellerData.get(listing.sellerId) || null);
      }
    } finally {
      sellerRefreshInFlight = false;
    }
  }

  function injectSellerBadge(listing, data) {
    const mountNode = listing.sellerMountNode instanceof HTMLElement ? listing.sellerMountNode : listing.root;
    const existingAnchor = listing.root.querySelector(`.${SELLER_BADGE_CLASS}[data-seller-badge="1"]`);
    if (existingAnchor) {
      existingAnchor.remove();
    }

    if (!data) {
      return;
    }

    const badge = document.createElement('span');
    badge.className = SELLER_BADGE_CLASS;
    badge.dataset.sellerBadge = '1';

    const parts = [];

    if (data.presence) {
      parts.push(`<span class="codex-market-presence" data-presence="${escapeHtml(data.presence)}" title="${escapeHtml(data.presenceLabel || data.presence)}" aria-label="${escapeHtml(data.presenceLabel || data.presence)}"></span>`);
    }

    parts.push(`<span class="codex-market-icon" data-kind="hospital" data-active="${data.isHospitalized ? '1' : '0'}" title="Hospital" aria-label="Hospital">&#10010;</span>`);
    parts.push(`<span class="codex-market-icon" data-kind="travel" data-active="${data.isTraveling ? '1' : '0'}" title="Travel" aria-label="Travel">&#127760;</span>`);
    parts.push(`<span class="codex-market-icon" data-kind="clothing" data-active="${data.isClothingStoreEmployee ? '1' : '0'}" title="Clothing Store" aria-label="Clothing Store">&#128085;</span>`);

    if (Number.isFinite(data.xanax)) {
      parts.push(`<span class="codex-market-stat">X ${escapeHtml(formatInteger(data.xanax))}</span>`);
    }
    if (Number.isFinite(data.drinks)) {
      parts.push(`<span class="codex-market-stat">E ${escapeHtml(formatInteger(data.drinks))}</span>`);
    }

    badge.innerHTML = parts.join(' ');
    mountNode.insertAdjacentElement('afterend', badge);
  }

  async function loadSellerData(sellerId, apiKey) {
    const cacheKey = `sellerData:${SELLER_CACHE_VERSION}:${sellerId}`;
    const cached = await GM_getValue(cacheKey, null);
    if (cached && (Date.now() - cached.fetchedAt) < SELLER_CACHE_TTL_MS) {
      return cached.payload;
    }

    try {
      const response = await apiGet(`https://api.torn.com/user/${sellerId}?selections=${encodeURIComponent(USER_SELECTIONS)}&key=${encodeURIComponent(apiKey)}`);
      const payload = normalizeSellerPayload(response);
      await GM_setValue(cacheKey, {
        fetchedAt: Date.now(),
        payload
      });
      return payload;
    } catch (error) {
      console.error(`Failed to load seller ${sellerId}:`, error);
      return null;
    }
  }

  function normalizeSellerPayload(response) {
    const status = response && response.status ? response.status : {};
    const lastAction = response && response.last_action ? response.last_action : {};
    const personalstats = response && response.personalstats ? response.personalstats : {};
    const job = response && response.job ? response.job : {};
    const profile = response && response.profile ? response.profile : {};
    const state = String(status.state || status.description || 'Unknown');
    const lowerState = state.toLowerCase();
    const isHospitalized = lowerState.includes('hospital');
    const isTraveling = lowerState.includes('travel') || lowerState.startsWith('in ');
    const presence = normalizePresence(lastAction.status, lastAction.color);
    const isClothingStoreEmployee = isClothingStoreJob(job, profile, response);

    let tone = 'neutral';
    if (isHospitalized) {
      tone = 'red';
    } else if (isTraveling) {
      tone = 'yellow';
    } else if (lowerState.includes('jail')) {
      tone = 'orange';
    }

    return {
      tone,
      xanax: toNumberOrNull(personalstats.xantaken),
      drinks: toNumberOrNull(personalstats.energydrinkused),
      isTraveling,
      isHospitalized,
      isClothingStoreEmployee,
      presence: presence.key,
      presenceLabel: presence.label
    };
  }

  function isClothingStoreJob(job, profile, response) {
    const companyName = normalize(String(
      job.company_name ||
      job.companyName ||
      profile.company_name ||
      profile.companyName ||
      response.company_name ||
      response.companyName ||
      ''
    ));
    const companyType = normalize(String(
      job.company_type ||
      job.companyType ||
      job.company_id ||
      profile.company_type ||
      profile.companyType ||
      profile.company_id ||
      response.company_type ||
      response.companyType ||
      response.company_id ||
      ''
    ));

    if (companyName.toLowerCase() === 'clothing store') {
      return true;
    }

    // In Torn's company list, Clothing Store is company type 5.
    if (companyType === '5') {
      return true;
    }

    return false;
  }

  function normalizePresence(status, color) {
    const rawStatus = normalize(String(status || ''));
    const rawColor = normalize(String(color || '')).toLowerCase();
    const lowerStatus = rawStatus.toLowerCase();

    if (lowerStatus.includes('online') || rawColor === 'green') {
      return { key: 'online', label: 'Online' };
    }
    if (lowerStatus.includes('idle') || rawColor === 'orange' || rawColor === 'yellow') {
      return { key: 'idle', label: 'Idle' };
    }
    if (lowerStatus.includes('offline') || rawColor === 'red' || rawColor === 'gray' || rawColor === 'grey') {
      return { key: 'offline', label: 'Offline' };
    }

    return { key: 'offline', label: rawStatus || 'Offline' };
  }

  function apiGet(url) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        timeout: 15000,
        onload: (response) => {
          try {
            const data = JSON.parse(response.responseText || '{}');
            if (data && data.error) {
              reject(new Error(data.error.error || 'Unknown Torn API error'));
              return;
            }
            resolve(data);
          } catch (error) {
            reject(error);
          }
        },
        onerror: () => reject(new Error('Network error while calling Torn API')),
        ontimeout: () => reject(new Error('Timed out while calling Torn API'))
      });
    });
  }

  async function runWithConcurrency(items, concurrency, worker) {
    let index = 0;

    const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (index < items.length) {
        const current = items[index];
        index += 1;
        await worker(current);
      }
    });

    await Promise.all(runners);
  }

  function clearInjectedUi() {
    clearSellerBadges();
  }

  function clearSellerBadges() {
    for (const badge of document.querySelectorAll(`.${SELLER_BADGE_CLASS}[data-seller-badge="1"]`)) {
      badge.remove();
    }
  }

  function extractCurrencyValues(text) {
    return Array.from(text.matchAll(/\$([\d,]+)/g))
      .map((match) => Number(match[1].replace(/,/g, '')))
      .filter((value) => Number.isFinite(value) && value > 0);
  }

  function extractXid(href) {
    const match = href.match(/XID=(\d+)/i);
    return match ? Number(match[1]) : null;
  }

  function toNumberOrNull(value) {
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }

  function formatInteger(value) {
    return Math.round(value).toLocaleString('en-US');
  }

  function normalize(value) {
    return (value || '').replace(/\s+/g, ' ').trim();
  }

  function normalizeKey(value) {
    return normalize(value).toLowerCase();
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
})();
