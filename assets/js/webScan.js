import { createQrDecoder } from './qrScanner.js';
import { resolveWebQr } from './webQr.js?v=20261221-profilecode1';

const video = document.getElementById('scanVideo');
const start = document.getElementById('scanStartBtn');
const stop = document.getElementById('scanStopBtn');
const status = document.getElementById('scanStatus');
const placeholder = document.getElementById('scanPlaceholder');
const result = document.getElementById('scanResult');
let stream;
let timer;
let generation = 0;
function stopCamera() {
  generation++;
  clearTimeout(timer);
  stream?.getTracks().forEach(track => track.stop());
  stream = null;
  video.srcObject = null;
  video.hidden = true;
  stop.hidden = true;
  start.disabled = false;
  start.hidden = false;
  document.getElementById('scanCameraShell').hidden = false;
  start.textContent = 'Start camera';
  placeholder.toggleAttribute('hidden',false);
}
function showResult(value) {
  const target = resolveWebQr(value);
  if (!target) {
    status.textContent = 'Use a Nearify event code or someone’s Your people code. This code can’t be opened here.';
    return false;
  }
  stopCamera();
  document.getElementById('scanContinueLink').href = target;
  if (target.startsWith('/handshake/')) {
    const name = new URLSearchParams(target.split('#')[1]).get('n');
    document.getElementById('scanResultHeading').textContent = name + '’s card';
    document.getElementById('scanResultDescription').textContent = 'Continue to connect. You’re only connected if ' + name + ' says yes too.';
  } else {
  const query = new URL(target, window.location.origin).searchParams;
  const profilePath = new URL(target, window.location.origin).pathname.match(/^\/(profile|p)\/([^/]+)\/?$/);
  const kind = profilePath ? 'Profile' : query.has('guest') ? 'Guest' : query.has('profile') ? 'Personal' : 'Event';
  document.getElementById('scanResultHeading').textContent = kind + ' QR found';
  document.getElementById('scanResultDescription').textContent = kind === 'Event'
    ? 'This QR identifies an event. Continue to join or view it in your browser.'
    : kind === 'Profile'
      ? 'Continue to view this person’s Nearify profile. You decide whether to save or connect.'
      : 'Continue to save this person as a connection. You may need to join the event first.';
  }
  result.hidden = false;
  document.getElementById('scanShowQr').hidden = true;
  start.hidden = true;
  document.getElementById('scanCameraShell').hidden = true;
  status.textContent = '';
  document.getElementById('scanResultHeading').focus();
  return true;
}
start.addEventListener('click', async () => {
  if (start.disabled || stream) return;
  const attempt = ++generation;
  start.disabled = true;
  result.hidden = true;
  status.textContent = 'Preparing your camera…';
  let phase = 'decoder';
  try {
    const decoder = await createQrDecoder();
    if (attempt !== generation) return;
    phase = 'camera';
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera unavailable');
    const camera = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
    if (attempt !== generation) { camera.getTracks().forEach(track => track.stop()); return; }
    stream = camera;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.srcObject = camera;
    video.hidden = false;
    stop.hidden = false;
    placeholder.toggleAttribute('hidden',true);
    await video.play();
    if (attempt !== generation) return;
    start.textContent = 'Scanning…';
    status.textContent = 'Point your camera at an event, guest, or personal Nearify QR.';
    const scan = async () => {
      if (attempt !== generation) return;
      try {
        const codes = await decoder.detect(video);
        if (attempt !== generation) return;
        if (codes[0]?.rawValue) {
          stopCamera();
          showResult(codes[0].rawValue);
          return;
        }
      } catch (_) {
        if (attempt !== generation) return;
        stopCamera();
        status.textContent = 'Could not read the camera image. Try again or paste their Nearify link below.';
        return;
      }
      timer = setTimeout(scan,250);
    };
    scan();
  } catch (error) {
    if (attempt !== generation) return;
    stopCamera();
    status.textContent = error?.name === 'NotAllowedError'
      ? 'Camera access was denied. Allow camera access in browser settings and try again, or paste their Nearify link below.'
      : phase === 'decoder' ? 'The scanner could not load. Try again or paste their Nearify link below.'
      : 'Camera unavailable. Try again or paste their Nearify link below.';
    document.getElementById('scanPasteDetails').open = true;
  }
});
document.getElementById('scanAgainBtn').addEventListener('click',()=>{
  stopCamera();
  result.hidden = true;
  document.getElementById('scanShowQr').hidden = false;
  status.textContent = '';
  start.focus();
});
stop.addEventListener('click', () => { stopCamera(); status.textContent = 'Camera stopped.'; });
document.getElementById('scanLinkBtn').addEventListener('click', () => {
  stopCamera();
  result.hidden = true;
  showResult(document.getElementById('scanLinkInput').value);
});
window.addEventListener('pagehide',()=>{ if(stream || start.disabled) stopCamera(); });
document.addEventListener('visibilitychange',()=>{
  if (document.hidden && (stream || start.disabled)) { stopCamera(); status.textContent = 'Camera paused. Tap Start camera to resume.'; }
});
