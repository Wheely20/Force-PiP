(() => {
  'use strict';

  const FLAG_KEY = '__FORCE_PIP_DISNEY_MEDIA_SESSION__';
  if (window[FLAG_KEY] || !('mediaSession' in navigator) || !navigator.mediaSession) {
    return;
  }
  Object.defineProperty(window, FLAG_KEY, {
    configurable: false,
    enumerable: false,
    writable: false,
    value: true
  });

  const mediaSession = navigator.mediaSession;
  const proto = Object.getPrototypeOf(mediaSession);
  const origSetPositionState =
    proto && typeof proto.setPositionState === 'function'
      ? proto.setPositionState
      : mediaSession.setPositionState;
  const origSetActionHandler =
    proto && typeof proto.setActionHandler === 'function'
      ? proto.setActionHandler
      : mediaSession.setActionHandler;

  const SEEK_ACTIONS = new Set(['seekbackward', 'seekforward', 'seekto']);
  const siteHandlers = {
    seekbackward: null,
    seekforward: null,
    seekto: null
  };

  let lastSyncAt = 0;
  let suppressStaleUntil = 0;
  let handlersBound = false;
  const watchedVideos = new WeakSet();

  function getApi() {
    return window.__FORCE_PIP_API__ || null;
  }

  function querySelectorAllDeep(selector, root = document) {
    const api = getApi();
    if (api && typeof api.querySelectorAllDeep === 'function') {
      return api.querySelectorAllDeep(selector, root);
    }

    const result = [];
    const visit = (node) => {
      if (!node || typeof node.querySelectorAll !== 'function') {
        return;
      }
      try {
        const matches = node.querySelectorAll(selector);
        for (let i = 0; i < matches.length; i++) {
          result.push(matches[i]);
        }
      } catch (_) {}

      const all = node.querySelectorAll('*');
      for (let i = 0; i < all.length; i++) {
        if (all[i].shadowRoot) {
          visit(all[i].shadowRoot);
        }
      }
    };

    visit(root);
    return result;
  }

  function clamp(value, min, max) {
    if (!Number.isFinite(value)) return min;
    return Math.max(min, Math.min(max, value));
  }

  function isPlaybackRoute() {
    return /(?:^|\/)(?:play|video)\b/i.test(location.pathname);
  }

  function getDisneyMediaPlayer() {
    const players = querySelectorAllDeep('disney-web-player');
    for (let i = 0; i < players.length; i++) {
      const mp = players[i] && players[i].mediaPlayer;
      if (mp && mp.timeline && mp.timeline.info) {
        return mp;
      }
    }
    return null;
  }

  function getActiveVideo() {
    const api = getApi();
    const videos =
      api && typeof api.findVideos === 'function'
        ? api.findVideos()
        : querySelectorAllDeep('video');

    const candidates = [];
    for (let i = 0; i < videos.length; i++) {
      const v = videos[i];
      if (!v || v.readyState === 0) continue;

      const isPiP = document.pictureInPictureElement === v;
      const rect = v.getBoundingClientRect();
      const area = Math.max(0, rect.width) * Math.max(0, rect.height);
      const isLarge =
        rect.width >= window.innerWidth * 0.45 && rect.height >= window.innerHeight * 0.45;

      // Ignore muted browse-page hover previews outside playback routes.
      if (!isPiP && !isPlaybackRoute() && (v.muted || !isLarge)) {
        continue;
      }

      candidates.push({
        video: v,
        isPiP,
        playing: !v.paused && !v.ended,
        area
      });
    }

    if (candidates.length === 0) {
      return null;
    }

    candidates.sort((a, b) => {
      if (a.isPiP !== b.isPiP) return a.isPiP ? -1 : 1;
      if (a.playing !== b.playing) return a.playing ? -1 : 1;
      return b.area - a.area;
    });

    return candidates[0].video;
  }

  function readDisneyTimeline(mp) {
    if (!mp || !mp.timeline || !mp.timeline.info) {
      return null;
    }

    const info = mp.timeline.info;

    // Keep genuine live streams (e.g. live sports/TV channels) untouched.
    if (mp.isLive === true || info.playheadIsLive === true || info.type === 'LIVE') {
      return { isLive: true };
    }

    const startMs = Number.isFinite(info.seekableStartMs) ? info.seekableStartMs : 0;
    const durationMs =
      Number.isFinite(info.programDurationMs) && info.programDurationMs > 0
        ? info.programDurationMs
        : Number.isFinite(info.seekableDurationMs) && info.seekableDurationMs > 0
          ? info.seekableDurationMs
          : Number.isFinite(info.seekableEndMs) && info.seekableEndMs > startMs
            ? info.seekableEndMs - startMs
            : NaN;

    if (!Number.isFinite(durationMs) || durationMs <= 0) {
      return null;
    }

    const playheadMs = Number.isFinite(info.playheadPositionMs) ? info.playheadPositionMs : startMs;
    const duration = durationMs / 1000;
    const position = clamp((playheadMs - startMs) / 1000, 0, duration);

    return {
      isLive: false,
      duration,
      position,
      startMs,
      durationMs,
      playheadMs
    };
  }

  function getTimelineInfo(video) {
    const mp = getDisneyMediaPlayer();
    if (mp) {
      const disneyTl = readDisneyTimeline(mp);
      if (disneyTl) {
        return disneyTl;
      }
    }

    if (video && Number.isFinite(video.duration) && video.duration > 0) {
      return {
        isLive: false,
        duration: video.duration,
        position: clamp(video.currentTime, 0, video.duration),
        startMs: 0,
        durationMs: video.duration * 1000,
        playheadMs: video.currentTime * 1000
      };
    }

    return null;
  }

  function getPlaybackRate(video, mp) {
    if (video && Number.isFinite(video.playbackRate) && video.playbackRate > 0) {
      return video.playbackRate;
    }
    if (mp && Number.isFinite(mp.playbackRate) && mp.playbackRate > 0) {
      return mp.playbackRate;
    }
    return 1;
  }

  function pushPositionState(video, mp, info) {
    if (!origSetPositionState || !info || info.isLive) return;
    const duration = info.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;

    const position = clamp(info.position, 0, duration);
    const playbackRate = getPlaybackRate(video, mp);

    try {
      origSetPositionState.call(mediaSession, {
        duration,
        playbackRate,
        position
      });
      lastSyncAt = Date.now();
    } catch (_) {}
  }

  function schedulePostSeekSync() {
    suppressStaleUntil = Date.now() + 250;
    setTimeout(() => syncPositionState(null, true), 300);
    setTimeout(() => syncPositionState(null, true), 850);
  }

  function handleSeekBackward(details) {
    const offsetSec =
      details && Number.isFinite(details.seekOffset) && details.seekOffset > 0
        ? details.seekOffset
        : 10;

    const mp = getDisneyMediaPlayer();
    if (mp) {
      const deltaMs = Math.round(offsetSec * 1000);
      const tl = readDisneyTimeline(mp);

      try {
        if (typeof mp.quickRewind === 'function') {
          mp.quickRewind(deltaMs);
        } else if (typeof mp.seek === 'function' && tl && !tl.isLive) {
          mp.seek(Math.max(tl.startMs, Math.round(tl.playheadMs - deltaMs)));
        }
      } catch (_) {}

      if (tl && !tl.isLive) {
        pushPositionState(getActiveVideo(), mp, {
          ...tl,
          position: clamp(tl.position - offsetSec, 0, tl.duration)
        });
      }
      schedulePostSeekSync();
      return;
    }

    if (typeof siteHandlers.seekbackward === 'function') {
      try {
        siteHandlers.seekbackward(details);
        return;
      } catch (_) {}
    }

    const video = getActiveVideo();
    if (video && Number.isFinite(video.duration) && video.duration > 0) {
      video.currentTime = clamp(video.currentTime - offsetSec, 0, video.duration);
      syncPositionState(video, true);
    }
  }

  function handleSeekForward(details) {
    const offsetSec =
      details && Number.isFinite(details.seekOffset) && details.seekOffset > 0
        ? details.seekOffset
        : 10;

    const mp = getDisneyMediaPlayer();
    if (mp) {
      const deltaMs = Math.round(offsetSec * 1000);
      const tl = readDisneyTimeline(mp);

      try {
        if (typeof mp.quickFastForward === 'function') {
          mp.quickFastForward(deltaMs);
        } else if (typeof mp.seek === 'function' && tl && !tl.isLive) {
          mp.seek(Math.min(tl.startMs + tl.durationMs, Math.round(tl.playheadMs + deltaMs)));
        }
      } catch (_) {}

      if (tl && !tl.isLive) {
        pushPositionState(getActiveVideo(), mp, {
          ...tl,
          position: clamp(tl.position + offsetSec, 0, tl.duration)
        });
      }
      schedulePostSeekSync();
      return;
    }

    if (typeof siteHandlers.seekforward === 'function') {
      try {
        siteHandlers.seekforward(details);
        return;
      } catch (_) {}
    }

    const video = getActiveVideo();
    if (video && Number.isFinite(video.duration) && video.duration > 0) {
      video.currentTime = clamp(video.currentTime + offsetSec, 0, video.duration);
      syncPositionState(video, true);
    }
  }

  function handleSeekTo(details) {
    if (!details || !Number.isFinite(details.seekTime)) {
      return;
    }

    const mp = getDisneyMediaPlayer();
    if (mp && typeof mp.seek === 'function') {
      const tl = readDisneyTimeline(mp);
      const startMs = tl && Number.isFinite(tl.startMs) ? tl.startMs : 0;
      const maxMs =
        tl && Number.isFinite(tl.durationMs) ? startMs + tl.durationMs : Infinity;
      const targetMs = Math.round(clamp(startMs + details.seekTime * 1000, startMs, maxMs));

      try {
        mp.seek(targetMs);
      } catch (_) {}

      if (tl && !tl.isLive) {
        pushPositionState(getActiveVideo(), mp, {
          ...tl,
          position: clamp(details.seekTime, 0, tl.duration)
        });
      }
      schedulePostSeekSync();
      return;
    }

    if (typeof siteHandlers.seekto === 'function') {
      try {
        siteHandlers.seekto(details);
        return;
      } catch (_) {}
    }

    const video = getActiveVideo();
    if (video && Number.isFinite(video.duration) && video.duration > 0) {
      video.currentTime = clamp(details.seekTime, 0, video.duration);
      syncPositionState(video, true);
    }
  }

  function ensureActionHandlers() {
    if (!origSetActionHandler) return;
    try {
      origSetActionHandler.call(mediaSession, 'seekbackward', handleSeekBackward);
      origSetActionHandler.call(mediaSession, 'seekforward', handleSeekForward);
      origSetActionHandler.call(mediaSession, 'seekto', handleSeekTo);
      handlersBound = true;
    } catch (_) {}
  }

  function syncPositionState(video, force = false) {
    const now = Date.now();
    if (!force && (now < suppressStaleUntil || now - lastSyncAt < 900)) {
      return;
    }

    const targetVideo = video || getActiveVideo();
    const mp = getDisneyMediaPlayer();
    if (!targetVideo && !mp) {
      return;
    }

    const info = getTimelineInfo(targetVideo);
    if (!info || info.isLive) {
      return;
    }

    ensureActionHandlers();
    pushPositionState(targetVideo, mp, info);

    if (targetVideo) {
      try {
        const desiredState = targetVideo.paused ? 'paused' : 'playing';
        if (mediaSession.playbackState !== desiredState) {
          mediaSession.playbackState = desiredState;
        }
      } catch (_) {}
    }
  }

  function attachVideoListeners(video) {
    if (!(video instanceof HTMLVideoElement) || watchedVideos.has(video)) {
      return;
    }
    watchedVideos.add(video);

    const immediateSync = () => syncPositionState(video, true);
    const throttledSync = () => syncPositionState(video, false);

    video.addEventListener('loadedmetadata', immediateSync);
    video.addEventListener('durationchange', immediateSync);
    video.addEventListener('play', immediateSync);
    video.addEventListener('pause', immediateSync);
    video.addEventListener('seeked', immediateSync);
    video.addEventListener('ratechange', immediateSync);
    video.addEventListener('enterpictureinpicture', immediateSync);
    video.addEventListener('timeupdate', throttledSync);

    if (video.readyState > 0) {
      immediateSync();
    }
  }

  function scanAndAttachVideos() {
    const api = getApi();
    const videos =
      api && typeof api.findVideos === 'function'
        ? api.findVideos()
        : querySelectorAllDeep('video');

    for (let i = 0; i < videos.length; i++) {
      attachVideoListeners(videos[i]);
    }
  }

  // Intercept MediaSession.setPositionState so Disney+ cannot reset Chrome back to "LIVE" (Infinity).
  if (proto && typeof origSetPositionState === 'function') {
    proto.setPositionState = function (state) {
      if (state && Number.isFinite(state.duration) && state.duration > 0) {
        return origSetPositionState.call(this, state);
      }

      const activeVideo = getActiveVideo();
      const mp = getDisneyMediaPlayer();
      const info = getTimelineInfo(activeVideo);
      if (info && !info.isLive) {
        ensureActionHandlers();
        pushPositionState(activeVideo, mp, info);
        return;
      }

      return origSetPositionState.call(this, state);
    };
  }

  // Intercept MediaSession.setActionHandler so Disney+ cannot disable seek controls in Media Hub / PiP.
  if (proto && typeof origSetActionHandler === 'function') {
    proto.setActionHandler = function (action, handler) {
      if (SEEK_ACTIONS.has(action)) {
        siteHandlers[action] = typeof handler === 'function' ? handler : null;

        if (getActiveVideo() || getDisneyMediaPlayer() || handlersBound) {
          if (action === 'seekbackward') {
            return origSetActionHandler.call(this, action, handleSeekBackward);
          }
          if (action === 'seekforward') {
            return origSetActionHandler.call(this, action, handleSeekForward);
          }
          if (action === 'seekto') {
            return origSetActionHandler.call(this, action, handleSeekTo);
          }
        }
      }

      return origSetActionHandler.call(this, action, handler);
    };
  }

  setInterval(() => {
    scanAndAttachVideos();
    const activeVideo = getActiveVideo();
    if (activeVideo || getDisneyMediaPlayer()) {
      syncPositionState(activeVideo, false);
    }
  }, 1000);

  document.addEventListener('DOMContentLoaded', scanAndAttachVideos, { once: true });
})();
