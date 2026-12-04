import { useState } from 'react';
import { comparison, closeupShots, shotUrl } from './closeup-shots.js';
import { media } from './hooks.js';
import { Commands } from './parts.jsx';

const file = (name) => media(`closeups/${name}.webp`);
const srcSet = (name, widths) => widths.map((width) => `${file(`${name}-${width}`)} ${width}w`).join(', ');

function SharpnessComparison() {
  const [split, setSplit] = useState(50);
  const { width, height } = comparison;

  return (
    <figure className="closeup-compare">
      <div className="closeup-compare-labels" aria-hidden="true">
        <span>Screenshot · 1×</span>
        <span>Redrawn · 8×</span>
      </div>
      <div className="closeup-split" style={{ '--split': `${split}%` }}>
        <div className="closeup-crop" style={{ aspectRatio: `${width} / ${height}` }}>
          <img
            src={file('dial-redrawn-704')}
            srcSet={srcSet('dial-redrawn', [352, 704, 792, 1408])}
            sizes="(max-width: 640px) calc(100vw - 32px), (max-width: 860px) min(690px, calc(100vw - 48px)), (max-width: 1208px) calc((100vw - 96px) * 0.62), 690px"
            width={width * 4} height={height * 4}
            alt="The same letter dial at the same zoom, enlarged from a screenshot on the left and drawn again by Dolly on the right."
            loading="lazy" decoding="async"
          />
          <img className="closeup-screenshot" src={file('dial-screenshot')} width={width} height={height} alt="" loading="lazy" decoding="async" />
          <span className="closeup-seam" aria-hidden="true" />
        </div>
        <span className="closeup-grip" aria-hidden="true">‹ ›</span>
        <input
          className="closeup-range" type="range" min="0" max="100" value={split}
          onChange={(event) => setSplit(event.currentTarget.valueAsNumber)}
          aria-label="Compare an enlarged screenshot with the redrawn close-up"
          aria-valuetext={`${split}% screenshot, ${100 - split}% redrawn`}
          aria-describedby="closeup-compare-help"
        />
      </div>
      <figcaption id="closeup-compare-help">Drag the divider or use the arrow keys.</figcaption>
    </figure>
  );
}

function CloseupShot({ shot }) {
  const { id, title, look, path, selector, flags, alt, original } = shot;
  const command = `dolly closeup "${shotUrl(path)}" '${selector}' ${flags.join(' ')}`;

  return (
    <figure className="closeup-shot">
      <img
        src={file(`${id}-576`)} srcSet={srcSet(id, [336, 576, 768, 1216])}
        sizes="(max-width: 640px) calc(100vw - 32px), (max-width: 1208px) calc((100vw - 68px) / 2), 570px"
        width="576" height="324" alt={alt} loading="lazy" decoding="async"
      />
      <figcaption className="closeup-shot-info">
        <div className="closeup-shot-caption">
          <h3>{title} <span>{look}</span></h3>
          {original && <a href={file(`${id}-4k`)} target="_blank" rel="noreferrer">Open 4K still <span aria-hidden="true">↗</span></a>}
        </div>
        <details className="closeup-command">
          <summary aria-label={`Shot command for ${title}`}>Shot command</summary>
          <Commands label={`${title} close-up command`} lines={[[command]]} />
        </details>
      </figcaption>
    </figure>
  );
}

export function Closeups() {
  return (
    <section className="closeups block wrap" id="closeups" aria-labelledby="closeups-h">
      <div className="closeup-intro">
        <div className="closeup-lead">
          <h2 className="section-title" id="closeups-h">Close-ups that stay sharp.</h2>
          <p>Dolly draws the page again at the resolution the shot needs. Take a close-up of a single control and save it as a 4K still.</p>
          <a href={`${import.meta.env.BASE_URL}docs/closeup/`}>Close-up guide <span aria-hidden="true">→</span></a>
        </div>
        <SharpnessComparison />
      </div>
      <div className="closeup-gallery">
        {closeupShots.map((shot) => <CloseupShot key={shot.id} shot={shot} />)}
      </div>
      <div className="closeup-paths">
        <div>
          <h3>From the command line</h3>
          <p>Give <code>dolly closeup</code> a URL and a selector. Run it yourself or from a script or agent.</p>
        </div>
        <div>
          <h3>In your app <span>In development</span></h3>
          <p>Add the toolbar with <code>&lt;Dolly /&gt;</code>, the Vite plugin, or <code>mount()</code>. Click a part or drag an area, choose a look, background and size, then save or copy.</p>
        </div>
        <div>
          <h3>On a site you visit <span>In development</span></h3>
          <p><code>dolly open &lt;url&gt;</code> opens a Chrome window. Sign in yourself and take a close-up from there.</p>
        </div>
      </div>
    </section>
  );
}
