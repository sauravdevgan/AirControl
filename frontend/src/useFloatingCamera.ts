import { useCallback, useEffect, useRef, useState } from 'react';

/** Windows preview uses companion frames; browser PiP remains a fallback. */
export function useFloatingCamera(stream: MediaStream | null, active: boolean, onError: (message: string) => void,
  desktop: boolean, send: (payload: object) => boolean, cameraVisible: boolean) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [floating, setFloating] = useState(false);
  const [automatic, setAutomatic] = useState(false);
  const manual = useRef(false);
  const requested = useRef(false);

  const showDesktop = useCallback((visible: boolean) => {
    if (requested.current === visible) return;
    if (send({ type: 'preview', visible }) || !visible) {
      requested.current = visible;
      setFloating(visible);
    }
  }, [send]);

  useEffect(() => {
    if (!desktop || !stream) return;
    if (!active) manual.current = false;
    const sync = () => showDesktop(manual.current || (active && (document.hidden || !document.hasFocus() || !cameraVisible)));
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('blur', sync);
    window.addEventListener('focus', sync);
    sync();
    return () => {
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('blur', sync);
      window.removeEventListener('focus', sync);
      showDesktop(false);
    };
  }, [desktop, stream, active, cameraVisible, showDesktop]);

  // Live frame renders also reconcile visibility. Some window transitions
  // update document.hidden before delivering blur/visibilitychange events.
  // This adds no background timer, and showDesktop deduplicates commands.
  useEffect(() => {
    if (desktop && stream) showDesktop(manual.current || (active && (document.hidden || !document.hasFocus() || !cameraVisible)));
  });

  useEffect(() => {
    if (!stream || desktop) return;
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.srcObject = stream;
    video.setAttribute('aria-hidden', 'true');
    video.style.cssText = 'position:fixed;left:-10000px;width:320px;height:240px;pointer-events:none';
    document.body.append(video);
    videoRef.current = video;
    const entered = () => setFloating(true);
    const left = () => setFloating(false);
    video.addEventListener('enterpictureinpicture', entered);
    video.addEventListener('leavepictureinpicture', left);
    void video.play().catch(() => {});
    return () => {
      videoRef.current = null;
      video.removeEventListener('enterpictureinpicture', entered);
      video.removeEventListener('leavepictureinpicture', left);
      if (document.pictureInPictureElement === video) void document.exitPictureInPicture().catch(() => {});
      video.pause(); video.srcObject = null; video.remove(); setFloating(false);
    };
  }, [stream, desktop]);

  const open = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) {
      onError('The mini camera needs Chrome or Edge with the camera running.'); return;
    }
    if (document.pictureInPictureElement === video) return;
    try { await video.requestPictureInPicture(); }
    catch { onError('Allow automatic picture-in-picture in the browser’s site settings, or click Float camera over apps before switching away.'); }
  }, [onError]);

  const floatCamera = useCallback(async () => {
    if (desktop) {
      manual.current = !requested.current;
      showDesktop(manual.current);
      return;
    }
    if (document.pictureInPictureElement === videoRef.current && videoRef.current) {
      await document.exitPictureInPicture().catch(() => {});
    } else await open();
  }, [open, desktop, showDesktop]);

  useEffect(() => {
    const media = navigator.mediaSession;
    if (desktop) {
      setAutomatic(Boolean(active && stream));
      return;
    }
    if (!media) return;
    // Chrome grants the activation for this callback when a camera-capturing
    // tab becomes hidden and the user permits automatic picture-in-picture.
    const action = 'enterpictureinpicture' as MediaSessionAction;
    try {
      media.setActionHandler(action, active && stream ? () => { void open(); } : null);
      setAutomatic(Boolean(active && stream));
    } catch { setAutomatic(false); }
    return () => { try { media.setActionHandler(action, null); } catch { /* Unsupported browser. */ } };
  }, [active, stream, open, desktop]);

  useEffect(() => {
    if (!active && document.pictureInPictureElement === videoRef.current && videoRef.current) {
      void document.exitPictureInPicture().catch(() => {});
    }
  }, [active]);

  return { floating, automatic, floatCamera };
}
