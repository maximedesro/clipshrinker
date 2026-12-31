import './engine/ffmpeg-0.12.15/worker.js';

// The upstream message handler reports command errors, but a pthread can also fail
// asynchronously. Reject the active command so ClipShrinker can release the failed engine.
let activeId;
self.addEventListener('message', event => { activeId = event.data.id; }, { capture: true });
function workerFailure(event) {
  if (activeId === undefined) return;
  event.preventDefault();
  self.postMessage({ id: activeId, type: 'ERROR', data: 'The encoder worker ran out of resources.' });
}
self.addEventListener('error', workerFailure);
self.addEventListener('unhandledrejection', workerFailure);
