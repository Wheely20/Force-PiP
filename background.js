'use strict';

const CONTEXT_MENU_ID = 'force-pip-toggle';
const SUPPORTED_HOSTS = ['netflix.com', 'disneyplus.com', 'hotstar.com'];
const SUPPORTED_URL_PATTERNS = SUPPORTED_HOSTS.map((host) => `https://*.${host}/*`);
const badgeTimers = new Map();

function flashBadge(tabId, text, color) {
  if (badgeTimers.has(tabId)) {
    clearTimeout(badgeTimers.get(tabId));
  }

  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});

  const timer = setTimeout(() => {
    chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
    badgeTimers.delete(tabId);
  }, 1500);

  badgeTimers.set(tabId, timer);
}

function togglePiPInTab(tab) {
  if (!tab || typeof tab.id !== 'number') {
    return;
  }

  // Call executeScript synchronously inside the click handler to preserve user activation.
  chrome.scripting
    .executeScript({
      target: { tabId: tab.id, allFrames: true },
      world: 'MAIN',
      files: ['toggle-pip.js']
    })
    .then((results) => {
      const statuses = (results || [])
        .map((entry) => entry && entry.result && entry.result.status)
        .filter(Boolean);

      if (statuses.includes('entered')) {
        flashBadge(tab.id, 'ON', '#16a34a');
      } else if (statuses.includes('exited')) {
        flashBadge(tab.id, 'OFF', '#64748b');
      } else if (statuses.includes('error')) {
        flashBadge(tab.id, '!', '#dc2626');
      } else {
        flashBadge(tab.id, '–', '#d97706');
      }
    })
    .catch(() => {
      // Happens on restricted browser pages like chrome:// or Chrome Web Store.
      flashBadge(tab.id, '!', '#dc2626');
    });
}

function configurePageRules() {
  chrome.action.disable();

  chrome.declarativeContent.onPageChanged.removeRules(undefined, () => {
    const conditions = SUPPORTED_HOSTS.flatMap((host) => [
      new chrome.declarativeContent.PageStateMatcher({
        pageUrl: { hostEquals: host, schemes: ['https'] }
      }),
      new chrome.declarativeContent.PageStateMatcher({
        pageUrl: { hostSuffix: `.${host}`, schemes: ['https'] }
      })
    ]);

    chrome.declarativeContent.onPageChanged.addRules([
      {
        conditions,
        actions: [new chrome.declarativeContent.ShowAction()]
      }
    ]);
  });
}

chrome.runtime.onInstalled.addListener(() => {
  configurePageRules();

  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: 'Picture-in-Picture (PiP) umschalten',
      contexts: ['all'],
      documentUrlPatterns: SUPPORTED_URL_PATTERNS
    });
  });
});

chrome.runtime.onStartup.addListener(() => {
  configurePageRules();
});

chrome.action.onClicked.addListener((tab) => {
  togglePiPInTab(tab);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === CONTEXT_MENU_ID) {
    togglePiPInTab(tab);
  }
});
