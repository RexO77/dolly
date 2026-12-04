/**
 * The frame: the clip shown as a card on a background, flat. While the
 * camera is wide the card sits on the background; as it leans in, the card
 * grows to fill the clip. One switch puts it on; then a backdrop, and a
 * browser window around the product if it wants one. The render draws it.
 */
import { Switch, Field } from '../ui/controls.jsx';
import { BACKDROPS } from '../../../engine/camera/grammar.mjs';
import { sound } from '../ui/sound.js';

const NAMES = { dusk: 'Dusk', ink: 'Ink', paper: 'Paper', wash: 'Wash' };

export function FrameSection({ clip }) {
  const look = clip.look;
  const set = (patch) => clip.setFrame(patch);
  const background = !look ? null : typeof clip.spec.frame.background === 'string' || !clip.spec.frame.background ? clip.spec.frame.background ?? 'dusk' : 'custom';

  return (
    <section className="frame-section" aria-label="Frame">
      <header className="list-head section-head">
        <div>
          <h2>Frame</h2>
          <p className="list-sub">The clip as a card on a backdrop.</p>
        </div>
        <Switch on={Boolean(look)} onChange={(on) => (on ? set({ background: 'dusk' }) : clip.removeFrame())} label="Frame" />
      </header>
      {look && (
        <div className="shot-controls frame-controls">
          <Field label="Backdrop">
            <div className="frame-swatches" role="radiogroup" aria-label="Backdrop">
              {Object.entries(BACKDROPS).map(([key, b]) => (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={background === key}
                  className="frame-swatch"
                  style={{ background: `linear-gradient(135deg, rgb(${b.from.join(',')}), rgb(${b.to.join(',')}))`, color: b.from[0] > 128 ? 'oklch(0.2 0.006 301)' : 'oklch(0.95 0.004 106)' }}
                  onClick={() => {
                    if (background !== key) sound.select();
                    set({ background: key });
                  }}
                >
                  {NAMES[key]}
                </button>
              ))}
            </div>
          </Field>
          <Field label="Window">
            <Switch on={look.window} onChange={(on) => set({ window: on })} label="Browser window">A browser window around it</Switch>
          </Field>
        </div>
      )}
    </section>
  );
}
