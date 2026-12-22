(() => {
  'use strict';

  const API_KEY = '__FORCE_PIP_API__';
  if (window[API_KEY]) {
    return;
  }

  // Track both open and closed shadow roots created after document_start.
  const shadowRoots = new WeakMap();
  const observedRoots = new WeakSet();

  const origAttachShadow = Element.prototype.attachShadow;
  const origSetAttribute = Element.prototype.setAttribute;
  const origSetAttributeNS = Element.prototype.setAttributeNS;
  const origToggleAttribute = Element.prototype.toggleAttribute;
  const origRequestPiP = HTMLVideoElement.prototype.requestPictureInPicture;
  const origExitPiP = Document.prototype.exitPictureInPicture;
  const origDisablePiPDesc = Object.getOwnPropertyDescriptor(
    HTMLVideoElement.prototype,
    'disablePictureInPicture'
  );

  function isDisablePiPAttr(name) {
    return typeof name === 'string' && name.toLowerCase() === 'disablepictureinpicture';
  }

  function unlockVideo(video) {
    if (!(video instanceof HTMLVideoElement)) {
      return;
    }

    try {
      if (video.hasAttribute('disablepictureinpicture')) {
        video.removeAttribute('disablepictureinpicture');
      }
    } catch (_) {
      // Ignore DOM edge cases
    }

    try {
      if (origDisablePiPDesc && origDisablePiPDesc.get && origDisablePiPDesc.set) {
        if (origDisablePiPDesc.get.call(video)) {
          origDisablePiPDesc.set.call(video, false);
        }
      } else {
        video.disablePictureInPicture = false;
      }
    } catch (_) {
      // Ignore read-only edge cases
    }
  }

  function getShadowRoot(el) {
    return el.shadowRoot || shadowRoots.get(el) || null;
  }

  function collectBySelector(root, selector, result = []) {
    if (!root || typeof root.querySelectorAll !== 'function') {
      return result;
    }

    try {
      const matches = root.querySelectorAll(selector);
      for (let i = 0; i < matches.length; i++) {
        result.push(matches[i]);
      }
    } catch (_) {
      // Ignore invalid selector edge cases
    }

    const elements = root.querySelectorAll('*');
    for (let i = 0; i < elements.length; i++) {
      const sr = getShadowRoot(elements[i]);
      if (sr) {
        collectBySelector(sr, selector, result);
      }
    }

    return result;
  }

  function collectVideos(root, result = []) {
    return collectBySelector(root, 'video', result);
  }

  function scanNode(node) {
    if (!node) {
      return;
    }

    if (node instanceof HTMLVideoElement) {
      unlockVideo(node);
    }

    if (node.nodeType === Node.ELEMENT_NODE) {
      const sr = getShadowRoot(node);
      if (sr) {
        observeRoot(sr);
        scanRoot(sr);
      }
    }

    if (typeof node.querySelectorAll === 'function') {
      const videos = node.querySelectorAll('video');
      for (let i = 0; i < videos.length; i++) {
        unlockVideo(videos[i]);
      }

      const elements = node.querySelectorAll('*');
      for (let i = 0; i < elements.length; i++) {
        const sr = getShadowRoot(elements[i]);
        if (sr) {
          observeRoot(sr);
          scanRoot(sr);
        }
      }
    }
  }

  function scanRoot(root) {
    const videos = collectVideos(root);
    for (let i = 0; i < videos.length; i++) {
      unlockVideo(videos[i]);
    }
  }

  const observer = new MutationObserver((mutations) => {
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (m.type === 'attributes') {
        if (m.target instanceof HTMLVideoElement) {
          unlockVideo(m.target);
        }
      } else if (m.type === 'childList') {
        for (let j = 0; j < m.addedNodes.length; j++) {
          const added = m.addedNodes[j];
          if (added.nodeType === Node.ELEMENT_NODE || added.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
            scanNode(added);
          }
        }
      }
    }
  });

  function observeRoot(root) {
    if (!root || observedRoots.has(root)) {
      return;
    }
    try {
      observer.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['disablepictureinpicture']
      });
      observedRoots.add(root);
    } catch (_) {
      // Ignore if root cannot be observed
    }
  }

  // Patch attachShadow so even closed shadow DOMs (e.g. Disney+ web components) can be unlocked.
  if (typeof origAttachShadow === 'function') {
    Element.prototype.attachShadow = function (init) {
      const root = origAttachShadow.call(this, init);
      shadowRoots.set(this, root);
      observeRoot(root);
      return root;
    };
  }

  // Prevent sites from re-applying disablePictureInPicture via property setter.
  if (origDisablePiPDesc && origDisablePiPDesc.configurable) {
    Object.defineProperty(HTMLVideoElement.prototype, 'disablePictureInPicture', {
      configurable: true,
      enumerable: origDisablePiPDesc.enumerable,
      get() {
        return false;
      },
      set() {
        try {
          if (origDisablePiPDesc.set) {
            origDisablePiPDesc.set.call(this, false);
          }
          if (this.hasAttribute('disablepictureinpicture')) {
            this.removeAttribute('disablepictureinpicture');
          }
        } catch (_) {
          // Ignore
        }
      }
    });
  }

  // Prevent sites from setting the disablepictureinpicture attribute directly.
  Element.prototype.setAttribute = function (name, value) {
    if (this instanceof HTMLVideoElement && isDisablePiPAttr(name)) {
      unlockVideo(this);
      return;
    }
    return origSetAttribute.call(this, name, value);
  };

  Element.prototype.setAttributeNS = function (namespace, name, value) {
    if (this instanceof HTMLVideoElement && isDisablePiPAttr(name)) {
      unlockVideo(this);
      return;
    }
    return origSetAttributeNS.call(this, namespace, name, value);
  };

  if (typeof origToggleAttribute === 'function') {
    Element.prototype.toggleAttribute = function (name, force) {
      if (this instanceof HTMLVideoElement && isDisablePiPAttr(name)) {
        unlockVideo(this);
        return false;
      }
      return origToggleAttribute.call(this, name, force);
    };
  }

  // Observe the document from document_start onwards.
  observeRoot(document);
  scanRoot(document);

  document.addEventListener('DOMContentLoaded', () => scanRoot(document), { once: true });

  // Expose helper API for toggle-pip.js and disney-media-session.js (MAIN world).
  Object.defineProperty(window, API_KEY, {
    configurable: false,
    enumerable: false,
    writable: false,
    value: {
      findVideos() {
        return collectVideos(document);
      },
      querySelectorAllDeep(selector, root = document) {
        return collectBySelector(root, selector, []);
      },
      getShadowRoot,
      unlockVideo,
      requestPiP(video) {
        unlockVideo(video);
        return origRequestPiP.call(video);
      },
      exitPiP() {
        return origExitPiP.call(document);
      }
    }
  });
})();
