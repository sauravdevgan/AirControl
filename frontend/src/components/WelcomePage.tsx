import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, BookOpen, Camera, Hand, Monitor, MousePointer2, Presentation, ShieldCheck, Sparkles, ZoomIn } from 'lucide-react';
import '../welcome.css';

const chapters = [
  { label: 'Point & click', title: 'Your cursor. An extension of you.', description: 'Point to move. Pinch and release to click. A lighter way to move through your everyday.', gesture: 'AIR MOUSE · POINT + PINCH', Icon: MousePointer2 },
  { label: 'Turn the page', title: 'Get lost in the book. Stay in control.', description: 'Swipe three fingers to turn a page. Keep the rhythm of reading, from the first chapter to the last.', gesture: 'PDF READER · THREE-FINGER SWIPE', Icon: BookOpen },
  { label: 'Look closer', title: 'Open your hand. Open up the details.', description: 'In Reading mode, gather your fingertips and bloom them outward to zoom in. Pinch to zoom back out.', gesture: 'PDF READER · FIVE-FINGER EXPANSION', Icon: ZoomIn },
  { label: 'Take the stage', title: 'More presence. Less reaching.', description: 'Swipe right for the next slide. Stay with your audience while your hands keep the story moving.', gesture: 'PRESENTATIONS · SWIPE RIGHT', Icon: Presentation },
];
const clamp = (value: number) => Math.max(0, Math.min(1, value));
type DataConnection = { saveData?: boolean; addEventListener?: (name: string, listener: () => void) => void; removeEventListener?: (name: string, listener: () => void) => void };

export default function WelcomePage() {
  const tour = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const desiredProgress = useRef(0);
  const restoreProgress = useRef<number | null>(null);
  const [chapter, setChapter] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [saveData, setSaveData] = useState(() => !!(navigator as Navigator & { connection?: DataConnection }).connection?.saveData);
  const [motionChoice, setMotionChoice] = useState<'auto' | 'still' | 'animate'>('auto');
  const [mediaState, setMediaState] = useState<'loading' | 'ready' | 'error'>('loading');
  const animate = motionChoice === 'animate' || (motionChoice === 'auto' && !reducedMotion && !saveData);
  const scrub = animate && mediaState !== 'error';
  const current = chapters[chapter];

  const rememberPosition = () => {
    if (!stage.current) return;
    const bounds = stage.current.getBoundingClientRect();
    if (bounds.top < innerHeight && bounds.bottom > 76) restoreProgress.current = desiredProgress.current;
  };

  useEffect(() => {
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    const updateMotion = () => { rememberPosition(); setReducedMotion(preference.matches); };
    const connection = (navigator as Navigator & { connection?: DataConnection }).connection;
    const updateData = () => { rememberPosition(); setSaveData(!!connection?.saveData); };
    preference.addEventListener('change', updateMotion);
    connection?.addEventListener?.('change', updateData);
    return () => { preference.removeEventListener('change', updateMotion); connection?.removeEventListener?.('change', updateData); };
  }, []);

  // Seek a paused local film. Coalesce scroll events and retain only the newest
  // target while the decoder is seeking; never start an autoplay or render loop.
  useEffect(() => {
    if (!scrub) return;
    const film = video.current;
    let frame = 0;
    let seekFrame = 0;
    let disposed = false;
    const seek = () => {
      if (!film || document.hidden || film.seeking || !Number.isFinite(film.duration)) return;
      const target = desiredProgress.current * Math.max(0, film.duration - 1 / 24);
      const remaining = target - film.currentTime;
      if (Math.abs(remaining) > 1 / 48) {
        // Ease wheel-sized jumps. The decoder requests the next step only when
        // the preceding seek completes; there is no idle animation loop.
        film.currentTime = Math.abs(remaining) < .06 ? target : film.currentTime + remaining * .35;
      }
    };
    const continueSeek = () => {
      if (!seekFrame && !disposed) seekFrame = requestAnimationFrame(() => { seekFrame = 0; seek(); });
    };
    const update = () => {
      frame = 0;
      if (!tour.current || !stage.current || disposed) return;
      const bounds = tour.current.getBoundingClientRect();
      const stageStyle = getComputedStyle(stage.current);
      const top = parseFloat(stageStyle.top) || 0;
      const distance = bounds.height - window.innerHeight + top;
      // Short landscape screens use the keyboard/touch scrubber instead.
      if (stageStyle.position === 'sticky' && distance > 100) {
        const progress = clamp((top - bounds.top) / distance);
        desiredProgress.current = progress;
        setChapter(Math.min(3, Math.floor(progress * 4)));
        stage.current.style.setProperty('--tour-progress', `${progress * 100}%`);
        if (slider.current) slider.current.value = String(Math.round(progress * 1000));
      }
      seek();
    };
    const schedule = () => { if (!frame && !disposed) frame = requestAnimationFrame(update); };
    const ready = () => { setMediaState('ready'); schedule(); };
    film?.addEventListener('loadedmetadata', schedule);
    film?.addEventListener('canplay', ready, { once: true });
    film?.addEventListener('seeked', continueSeek);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    document.addEventListener('visibilitychange', schedule);
    schedule();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(seekFrame);
      film?.removeEventListener('loadedmetadata', schedule);
      film?.removeEventListener('canplay', ready);
      film?.removeEventListener('seeked', continueSeek);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [scrub]);

  const chooseProgress = (progress: number) => {
    desiredProgress.current = progress;
    setChapter(Math.min(3, Math.floor(progress * 4)));
    stage.current?.style.setProperty('--tour-progress', `${progress * 100}%`);
    if (slider.current) slider.current.value = String(Math.round(progress * 1000));
    if (!scrub || !tour.current || !stage.current) return;
    const bounds = tour.current.getBoundingClientRect();
    const stageStyle = getComputedStyle(stage.current);
    const top = parseFloat(stageStyle.top) || 0;
    const distance = bounds.height - innerHeight + top;
    if (stageStyle.position === 'sticky' && distance > 100) window.scrollTo({ top: scrollY + bounds.top - top + progress * distance, behavior: 'instant' });
    else if (video.current && Number.isFinite(video.current.duration) && !video.current.seeking) video.current.currentTime = progress * Math.max(0, video.current.duration - 1 / 24);
  };
  const showTour = () => tour.current?.scrollIntoView({ behavior: reducedMotion ? 'instant' : 'smooth', block: 'start' });

  // Removing a long pinned section otherwise leaves the viewport far below the
  // tour. Restore the selected chapter before the browser paints the new layout.
  useLayoutEffect(() => {
    if (restoreProgress.current === null) return;
    const progress = restoreProgress.current;
    restoreProgress.current = null;
    if (scrub) chooseProgress(progress);
    else tour.current?.scrollIntoView({ behavior: 'instant', block: 'start' });
  }, [scrub]);

  const toggleMotion = () => {
    rememberPosition();
    setMotionChoice(mediaState === 'error' || !animate ? 'animate' : 'still');
    setMediaState('loading');
  };

  return <div className="welcome-page">
    <a className="welcome-skip" href="#workspace">Skip introduction and open workspace</a>
    <header className="welcome-nav">
      <a className="welcome-brand" href="#welcome" aria-label="AirControl welcome"><img src="/favicon.svg" width="30" height="30" alt="" />AirControl</a>
      <nav aria-label="Welcome navigation"><button onClick={showTour}>The experience</button><button onClick={() => document.getElementById('welcome-setup')?.scrollIntoView({ behavior: reducedMotion ? 'instant' : 'smooth' })}>How it works</button></nav>
      <a className="welcome-button welcome-button-small" href="#workspace">Open AirControl <ArrowRight size={15}/></a>
    </header>

    <main>
      <section className="welcome-hero" aria-labelledby="welcome-title">
        <p className="welcome-eyebrow"><span/> A LITTLE MOVEMENT. A WHOLE NEW WAY.</p>
        <h1 id="welcome-title">Your hands.<br/><span>A natural connection.</span></h1>
        <p className="welcome-intro">Your cursor. Your next chapter. Your whole presentation.<br className="welcome-desktop-break"/> Control the things you love with a simple gesture.</p>
        <div className="welcome-hero-actions"><a className="welcome-button" href="#workspace">Open your workspace <ArrowRight size={17}/></a><button className="welcome-text-button" onClick={showTour}>See it in motion <ArrowDown size={16}/></button></div>
        <div className="welcome-compatibility"><span><Monitor size={14}/> Built for Windows 10 & 11</span><i/><span><ShieldCheck size={14}/> Processed on your device</span></div>
      </section>

      <section id="welcome-tour" ref={tour} className={`welcome-tour ${scrub ? 'is-scrubbing' : 'is-still'}`} aria-label="Interactive AirControl product tour">
        <div className="welcome-tour-stage" ref={stage}>
          <div className="welcome-tour-topline"><span><span className="welcome-small-line"/> THE EXPERIENCE</span><span>{scrub ? <><span className="welcome-scroll-hint">Scroll to explore. Scroll back to replay.</span><span className="welcome-drag-hint">Drag the scrubber to explore.</span></> : 'Explore the four chapters below.'}<ArrowDown size={13}/></span></div>
          <div className="welcome-film-frame">
            {scrub && <video ref={video} className="welcome-film" src="/welcome/aircontrol-tour.mp4" poster="/welcome/chapter-0.png" preload="auto" muted playsInline disablePictureInPicture aria-hidden="true" onError={() => { rememberPosition(); setMediaState('error'); }} />}
            {(!scrub || mediaState !== 'ready') && <img className="welcome-film-poster" src={`/welcome/chapter-${chapter}.png`} alt="Illustration of a tracked hand controlling a laptop" width="1280" height="800" />}
            <span className="welcome-film-label">Illustrated product tour</span>
            <button className="welcome-motion-toggle" onClick={toggleMotion}>
              {mediaState === 'error' ? 'Retry film' : animate ? 'Reduce motion' : 'Enable scroll animation'}
            </button>
          </div>
          <div className="welcome-story-copy">
            <div><p className="welcome-story-gesture"><current.Icon size={14}/>{current.gesture}</p><h2>{current.title}</h2></div>
            <p>{current.description}</p>
          </div>
          <div className="welcome-tour-controls">
            <div className="welcome-chapters" role="group" aria-label="Tour chapters">{chapters.map(({ label, Icon }, index) => <button key={label} aria-pressed={chapter === index} onClick={() => chooseProgress((index + .12) / 4)}><span className="welcome-chapter-number">0{index + 1}</span><Icon size={16}/><span>{label}</span></button>)}</div>
            <label className="welcome-scrubber"><span className="welcome-sr-only">Tour position</span><input ref={slider} type="range" min="0" max="1000" step="1" defaultValue="0" onChange={event => chooseProgress(Number(event.target.value) / 1000)} aria-valuetext={current.label}/></label>
          </div>
          <p className="welcome-tour-note" role={mediaState === 'error' ? 'status' : undefined}>{mediaState === 'error' ? 'The film couldn’t load. You can still explore each chapter and open your workspace.' : 'A preview of what’s possible. Your camera stays off until you start it in the workspace.'}</p>
        </div>
      </section>

      <section className="welcome-details" aria-labelledby="welcome-details-title">
        <div className="welcome-details-heading"><p className="welcome-eyebrow">LESS REACHING. MORE DOING.</p><h2 id="welcome-details-title">Made for the way<br/>you move through your day.</h2></div>
        <div className="welcome-details-list"><div><MousePointer2 size={20}/><section><h3>Across your workspace</h3><p>Move, click and scroll with Air Mouse. The desktop companion connects your gestures to Windows.</p></section></div><div><BookOpen size={20}/><section><h3>A little closer to paper</h3><p>Your own PDFs, a proper book spread, and natural page turns. Pick up where you left off.</p></section></div><div><Hand size={20}/><section><h3>Find your flow</h3><p>Navigate a presentation, browse a page, or control your music. Choose a mode that fits the moment.</p></section></div></div>
      </section>

      <section id="welcome-setup" className="welcome-setup" aria-labelledby="welcome-setup-title">
        <div className="welcome-setup-header"><div><p className="welcome-eyebrow">A SIMPLE START</p><h2 id="welcome-setup-title">Your webcam. A little setup. You’re in.</h2></div><p>No account required. Pair with the local desktop companion when you’re ready for live control.</p></div>
        <ol><li><span className="welcome-step-number">01</span><Monitor size={21}/><h3>Start your companion</h3><p>From your configured project environment, run <code>python -m backend</code>. Keep it running while you use AirControl.</p></li><li><span className="welcome-step-number">02</span><ShieldCheck size={21}/><h3>Make the connection</h3><p>Open the workspace, choose Connect companion, and use the session token from your local terminal.</p></li><li><span className="welcome-step-number">03</span><Camera size={21}/><h3>Make your first move</h3><p>Start the camera, try Test gestures, then enable live control. The gesture guide shows you what to do.</p></li></ol>
      </section>

      <section className="welcome-final"><Sparkles size={23} strokeWidth={1.5}/><p className="welcome-eyebrow">THE NEXT MOVE IS YOURS</p><h2>A more natural way<br/>to be hands-on.</h2><a className="welcome-button" href="#workspace">Open AirControl <ArrowRight size={17}/></a><p>Local hand tracking. Your files. Your workspace.</p></section>
    </main>
    <footer className="welcome-footer"><span>AirControl</span><span>Designed around you. Controlled by you.</span><a href="#workspace">Enter workspace <ArrowRight size={14}/></a></footer>
  </div>;
}
