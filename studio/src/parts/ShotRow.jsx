/**
 * One shot. Closed, it is a line: its number, the frame it shows, what it
 * does and when. Open, it reads as four things: when (dragged on the
 * timeline, with the exact numbers in a quiet readout), what it frames, how
 * close it goes and the pace of the move, then its wash and any note.
 */
import { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { shotTitle } from '../model/clip.js';
import { cx, fmt } from '../hooks.js';
import { Button, Segmented, Switch, Value, Field } from '../ui/controls.jsx';
import { Icon } from '../ui/Icon.jsx';
import { Notes } from './Notes.jsx';
import { sound } from '../ui/sound.js';

export const reveal = { initial: { height: 0, opacity: 0 }, animate: { height: 'auto', opacity: 1 }, exit: { height: 0, opacity: 0 }, transition: { duration: 0.22, ease: [0.23, 1, 0.32, 1] } };

const CLOSE = [{ value: 'subtle', label: 'Subtle' }, { value: 'close', label: 'Close' }, { value: 'tight', label: 'Tight' }];
const PACE = [{ value: 'gentle', label: 'Gentle', title: 'Eases out and in, and drifts onto it' }, { value: 'snappy', label: 'Snappy', title: 'Springs there and settles, with no bounce' }];
/** A saved shot whose zoom or curve is none of the choices reads as Custom until one is picked. */
const withCustom = (options, value) => (value === 'custom' ? [...options, { value: 'custom', label: 'Custom', title: 'Set by hand. Pick one to replace it.' }] : options);

export function ShotRow({ clip, shot, thumb, current, open, notes, onToggle, onFrame, onSay }) {
  const row = useRef(null);
  const isMove = shot.kind !== 'hold';
  const isClose = shot.target.kind !== 'wide';
  const closeness = clip.closeness(shot);
  const pace = isMove ? clip.pace(shot) : null;
  const boxNames = Object.keys(clip.boxes);
  const washed = isClose && clip.washOf(shot) >= 0;

  useEffect(() => {
    if (open) row.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [open]);

  /* Handlers find the shot again by id: a drag can move it between renders. */
  const fresh = () => clip.shotById(shot.id) ?? shot;
  const settle = () => clip.settle();

  return (
    <li ref={row} className={cx('shot', current && 'current', open && 'open', notes.length && 'noted')}>
      <button type="button" className="shot-summary" onClick={() => { sound.select(); onToggle(); }} aria-expanded={open}>
        <span className="shot-n">{String(shot.n + 1).padStart(2, '0')}</span>
        <span className="shot-thumb">{thumb ? <img src={thumb} alt="" /> : null}</span>
        <span className="shot-text">
          <span className="shot-title">{shotTitle(shot)}</span>
          <span className="shot-meta">
            {fmt(shot.t0)}–{fmt(shot.t1)} · {fmt(shot.t1 - shot.t0)}s{pace ? ` · ${pace}` : ''}
          </span>
        </span>
        {notes.length > 0 ? <span className="shot-flag" role="img" aria-label={`${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`} /> : <span />}
        <Icon name="chevron" className="shot-chevron" />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="shot-body" {...reveal}>
            <div className="shot-controls">
              <Field label="When">
                <span className="when">
                  <Value className="value-quiet" label="Starts at" value={shot.t0} step={0.01} min={0} max={clip.length} format={(v) => `${v.toFixed(2)}s`} onChange={(v, live) => clip.setKeyTime(fresh().fromId, v, { live })} onSettle={settle} />
                  <span>for</span>
                  <Value className="value-quiet" label="Lasts" value={shot.t1 - shot.t0} step={0.01} min={0.1} format={(v) => `${v.toFixed(2)}s`} onChange={(v, live) => clip.setKeyTime(fresh().id, fresh().t0 + v, { live })} onSettle={settle} />
                  <span className="when-hint">Drag it on the timeline</span>
                </span>
              </Field>
              {shot.kind !== 'pull' && (
                <Field label="What">
                  <div className="what">
                    {isClose && boxNames.length > 0 && (
                      <Segmented
                        size="s"
                        label="What"
                        value={shot.target.kind === 'box' ? shot.target.name : 'frame'}
                        onChange={(v) => v !== 'frame' && clip.frameOnBox(fresh(), v)}
                        options={[...boxNames.map((b) => ({ value: b, label: b })), ...(shot.target.kind === 'box' ? [] : [{ value: 'frame', label: 'Framed' }])]}
                      />
                    )}
                    {!isClose && <span className="what-now">Wide</span>}
                    {isClose && boxNames.length === 0 && <span className="what-now">{shot.target.kind === 'box' ? shot.target.name : 'Its own frame'}</span>}
                    <Button size="s" variant="quiet" icon="frame" onClick={() => onFrame(shot.id)} title="Drag the frame on the picture to frame this shot (F)">Frame on the picture</Button>
                  </div>
                </Field>
              )}
              {closeness && (
                <Field label="How close">
                  <Segmented size="s" label="How close" value={closeness} onChange={(v) => v !== 'custom' && clip.setCloseness(fresh(), v)} options={withCustom(CLOSE, closeness)} />
                </Field>
              )}
              {pace && (
                <Field label="Pace">
                  <Segmented size="s" label="Pace" value={pace} onChange={(v) => v !== 'custom' && clip.setPace(fresh(), v)} options={withCustom(PACE, pace)} />
                </Field>
              )}
              {isClose && (
                <Field label="Wash">
                  <Switch on={washed} onChange={(on) => clip.washShot(fresh(), on)} tone="wash" label="Wash">Dims the rest while it holds</Switch>
                </Field>
              )}
              {notes.length > 0 && <Notes clip={clip} notes={notes} shotId={shot.id} onSay={onSay} />}
              {isMove && (
                <div className="shot-actions">
                  <Button size="s" variant="danger" onClick={() => clip.removeMove(shot)}>Remove this move</Button>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}
