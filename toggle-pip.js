(async () => {
  'use strict';

  const api = window.__FORCE_PIP_API__;

  function fallbackFindVideos(root = document, result = []) {
    if (!root || typeof root.querySelectorAll !== 'function') {
      return result;
    }

    const videos = root.querySelectorAll('video');
    for (let i = 0; i < videos.length; i++) {
      result.push(videos[i]);
    }

    const elements = root.querySelectorAll('*');
    for (let i = 0; i < elements.length; i++) {
      if (elements[i].shadowRoot) {
        fallbackFindVideos(elements[i].shadowRoot, result);
      }
    }

    return result;
  }

  function unlockVideo(video) {
    if (api && typeof api.unlockVideo === 'function') {
      api.unlockVideo(video);
      return;
    }

    try {
      video.removeAttribute('disablepictureinpicture');
    } catch (_) {}

    try {
      video.disablePictureInPicture = false;
    } catch (_) {}
  }

  async function exitPiP() {
    if (api && typeof api.exitPiP === 'function') {
      return api.exitPiP();
    }
    return document.exitPictureInPicture();
  }

  async function requestPiP(video) {
    unlockVideo(video);
    if (api && typeof api.requestPiP === 'function') {
      return api.requestPiP(video);
    }
    return video.requestPictureInPicture();
  }

  function getActivePiPElement() {
    let el = document.pictureInPictureElement;
    while (el && el.shadowRoot && el.shadowRoot.pictureInPictureElement) {
      el = el.shadowRoot.pictureInPictureElement;
    }
    return el;
  }

  try {
    if (!document.pictureInPictureEnabled) {
      return { status: 'unsupported' };
    }

    // If PiP is already active in this frame, exit it.
    if (getActivePiPElement()) {
      await exitPiP();
      return { status: 'exited' };
    }

    const rawVideos = api && typeof api.findVideos === 'function'
      ? api.findVideos()
      : fallbackFindVideos(document);

    // Deduplicate and evaluate candidates.
    const uniqueVideos = Array.from(new Set(rawVideos));
    const candidates = uniqueVideos
      .filter((video) => video.readyState > 0)
      .map((video) => {
        const rect = video.getBoundingClientRect();
        const visibleArea = Math.max(0, rect.width) * Math.max(0, rect.height);
        const intrinsicArea = (video.videoWidth || 0) * (video.videoHeight || 0);
        return {
          video,
          visible: visibleArea > 0,
          playing: !video.paused && !video.ended,
          unmuted: !video.muted,
          area: visibleArea || intrinsicArea
        };
      })
      .filter((c) => c.area > 0);

    if (candidates.length === 0) {
      return { status: 'no-video' };
    }

    candidates.sort((a, b) => {
      if (a.visible !== b.visible) return a.visible ? -1 : 1;
      if (a.playing !== b.playing) return a.playing ? -1 : 1;
      if (Math.abs(a.area - b.area) > Math.max(a.area, b.area) * 0.25) {
        return b.area - a.area;
      }
      if (a.unmuted !== b.unmuted) return a.unmuted ? -1 : 1;
      return b.area - a.area;
    });

    let lastError = null;
    for (const candidate of candidates) {
      try {
        await requestPiP(candidate.video);
        return { status: 'entered' };
      } catch (err) {
        lastError = err;
      }
    }

    return {
      status: 'error',
      message: lastError ? String(lastError.message || lastError) : 'PiP konnte nicht gestartet werden.'
    };
  } catch (err) {
    return {
      status: 'error',
      message: String(err && err.message ? err.message : err)
    };
  }
})();
