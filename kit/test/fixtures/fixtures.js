const byId = id => document.getElementById(id);
const remote = new URL(location.href).searchParams.get('remote');
const asset = (name, host = '') => `${host}/asset/${name}.svg`;
byId('cors').src = asset('cors', remote);
byId('proxied').src = asset('proxy', remote);
byId('background').style.backgroundImage = `url("${asset('background', remote)}")`;
byId('svg-image').setAttribute('href', asset('svg', remote));
byId('picture-source').srcset = `${asset('low')} 1x`;
byId('picture-dense').srcset = `${asset('high')} 4x`;
byId('picture-image').src = asset('fallback');
byId('responsive').srcset = `${asset('low')} 56w, ${asset('high')} 224w`;
byId('responsive').sizes = '56px';
byId('external-frame').src = `${remote}/kit/test/fixtures/frame.html`;

const scroller = document.querySelector('.scroller');
scroller.scrollTop = 39;
scroller.scrollLeft = 26;
byId('live-text').value = 'Typed into the live page';
document.querySelector('[type=checkbox]').checked = true;
document.querySelector('textarea').value = 'A live edit';
document.querySelector('select').value = 'Live';

customElements.define('capture-card', class extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML = `
      <style>
        :host { display: block; border: 2px solid #6485a8; background: #e7f1fd; padding: 8px; }
        label { display: flex; align-items: center; gap: 10px; }
        label::before { content: "Open shadow root"; font-weight: 700; }
        ::slotted(span) { color: #4d33a9; }
      </style>
      <label><slot></slot></label>`;
  }
});

const paint = byId('paint');
const context = paint.getContext('2d');
context.fillStyle = '#1a746c';
context.fillRect(0, 0, 100, 68);
context.fillStyle = '#e5f9ff';
context.font = 'bold 17px sans-serif';
context.fillText('Live frame', 6, 42);
const video = document.querySelector('video');
video.srcObject = paint.captureStream();
const playing = video.play();

const gl = byId('gl').getContext('webgl', { preserveDrawingBuffer: false });
if (!gl) throw new Error('The WebGL fixture requires a working WebGL context.');
function draw() {
  gl.disable(gl.SCISSOR_TEST);
  gl.clearColor(.24, .19, .62, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.SCISSOR_TEST);
  gl.scissor(15, 19, 70, 30);
  gl.clearColor(.92, .47, .26, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);

await playing;
await new Promise(resolve => requestAnimationFrame(resolve));
document.querySelector('#frames iframe').contentWindow.scrollTo(0, 17);
document.documentElement.dataset.ready = 'true';
