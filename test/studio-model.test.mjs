/* The Studio's model: clip stages, shot verbs, fixes and framing, without a browser. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Clip, SPRING, SETTLE, LEAN_Z, ESTABLISH, CLOSENESS, shotTitle, closenessOf, paceOf } from '../studio/src/model/clip.js';
import { cameraAt } from '../engine/camera/math.mjs';
import { stageOf, summaryOf, clipLength, command } from '../studio/src/model/project.js';

const W = 2880;
function clip(camera, { beats = {}, boxes = {}, activity = [] } = {}) {
  const info = {
    spec: { camera, spots: [], source: {} },
    take: { beats, boxes },
    master: { width: W, height: 1800, fps: 30, duration: 10 },
    output: { width: 1920, height: 1200 },
    css: 2,
  };
  return new Clip('t', info, { fps: 30, values: activity.length ? activity : new Array(300).fill(0) });
}

const walk = () => clip([
  { t: 0, wide: true }, { t: 1, wide: true },
  { t: 2.2, cx: 0.36, cy: 0.36, z: 1.385 }, { t: 6, cx: 0.36, cy: 0.36, z: 1.385 },
  { t: 7.2, wide: true }, { t: 9, wide: true },
], { beats: { algorithms: 5.3, parked: 6.4 }, boxes: { trail: { x: 0.29, y: 0.08, w: 0.38, h: 0.05 } } });

test('shots read as holds and moves, with stable ids across edits', () => {
  const c = walk();
  assert.deepEqual(c.shots.map((s) => s.kind), ['hold', 'lean', 'hold', 'pull', 'hold']);
  const lean = c.shots[1];
  c.setKeyTime(lean.id, 2.4);
  assert.equal(c.shotById(lean.id).t1, 2.4, 'the same shot, found by its id after it moved');
});

test('undo and redo walk the edits, and a live drag is one step', () => {
  const c = walk();
  const lean = c.shots[1];
  for (const t of [2.3, 2.4, 2.5]) c.setKeyTime(lean.id, t, { live: true });
  c.settle();
  assert.equal(c.undoStack.length, 1);
  c.undo();
  assert.equal(c.shotById(lean.id).t1, 2.2);
  c.redo();
  assert.equal(c.shotById(lean.id).t1, 2.5);
});

test('framing a hold keeps it a hold, and the lean before it lands on the new frame', () => {
  const c = walk();
  const hold = c.shots[2];
  c.frameShot(hold, [0.5, 0.4, 1.3]);
  const [lean, held] = [c.shots[1], c.shots[2]];
  assert.equal(held.kind, 'hold');
  assert.deepEqual(c.view(held.t0 + 0.5).map((v) => +v.toFixed(3)), [0.5, 0.4, 1.3]);
  assert.equal(lean.kind, 'lean');
});

test('a lean on a measured box frames it at the grammar zoom', () => {
  const c = walk();
  c.frameOnBox(c.shots[1], 'trail');
  assert.equal(c.shots[1].target.name, 'trail');
  assert.ok(c.shots[1].z <= LEAN_Z + 1e-9);
});

test('lean in here adds a spring-long move that lands, and remove turns it back into a hold', () => {
  const c = clip([{ t: 0, wide: true }, { t: 9, wide: true }]);
  assert.equal(c.hasMoves, false);
  const lean = c.leanInHere(3);
  assert.equal(lean.kind, 'lean', 'the verb hands back the move it added');
  assert.equal(c.hasMoves, true);
  assert.equal(+(lean.t1 - lean.t0).toFixed(3), SPRING);
  c.removeMove(lean);
  assert.deepEqual(c.shots.map((s) => s.kind), ['hold'], 'no stray keyframes left in the hold');
});

test('a move running through a beat gets a fix that settles it first; a pull back waits instead', () => {
  const c = walk();
  const lean = c.shots[1];
  c.setKeyTime(lean.id, 2.2);
  c.edit((s) => {
    s.camera[1].t = 4.5;
    s.camera[2].t = 5.7;
  });
  const note = c.notes().find((n) => n.shot === c.shots[1].id && n.fix);
  assert.match(note.fix.label, /Settle before algorithms/);
  note.fix.apply();
  assert.ok(Math.abs(c.shots[1].t1 - (5.3 - SETTLE)) < 1e-6, 'the lean now settles before the beat');

  const pullNote = c.notes().find((n) => n.fix && /Pull back after parked/.test(n.fix.label));
  assert.ok(pullNote, 'the pull back through "parked" is offered a wait, not an earlier start');
  pullNote.fix.apply();
  assert.ok(c.shots.find((s) => s.kind === 'pull').t0 > 6.4);
});

test('a move through on-screen change is caught from the activity alone', () => {
  const activity = new Array(300).fill(0);
  for (let i = 120; i < 140; i += 1) activity[i] = 0.9;
  const c = clip([{ t: 0, wide: true }, { t: 3.8, wide: true }, { t: 5, cx: 0.5, cy: 0.5, z: 1.35 }, { t: 9, cx: 0.5, cy: 0.5, z: 1.35 }], { activity });
  const note = c.notes().find((n) => /changes during/.test(n.text));
  assert.ok(note);
  note.fix.apply();
  assert.equal(c.notes().filter((n) => /changes during/.test(n.text)).length, 0);
});

test('a clip with no camera yet is one wide shot, and the last hold runs to the end', () => {
  const bare = clip([{ t: 0, wide: true }]);
  assert.deepEqual(bare.shots.map((s) => [s.kind, s.t0, s.t1]), [['hold', 0, 10]]);
  assert.equal(bare.dirty, false, 'saying where the camera already is is not an edit');
  const c = walk();
  assert.equal(c.shots.length, 5, 'the last hold is stretched, not doubled');
  assert.equal(c.shots[4].t1, 10);
});

test('shots are titled in plain words', () => {
  const c = walk();
  assert.deepEqual(c.shots.map(shotTitle), ['Open wide', 'Lean in', 'Hold close', 'Pull back to wide', 'Hold wide']);
  c.frameOnBox(c.shots[1], 'trail');
  assert.equal(shotTitle(c.shots[1]), 'Lean in on trail');
  assert.equal(shotTitle(c.shots[2]), 'Hold on trail');
});

test('a lean past the grammar zoom is caught once, on the move, and eased back', () => {
  const c = walk();
  c.frameShot(c.shots[2], [0.4, 0.4, 1.7]);
  const past = c.notes().filter((n) => /past/.test(n.text));
  assert.equal(past.length, 1, 'one note for the lean, not one per keyframe of the hold');
  assert.equal(past[0].shot, c.shots[1].id);
  past[0].fix.apply();
  assert.equal(c.shots[2].z, LEAN_Z);
  assert.equal(c.notes().filter((n) => /past/.test(n.text)).length, 0);
});

test('a last hold that is too short is offered a longer one', () => {
  const c = walk();
  c.setKeyTime(c.shots[4].id, 7.5);
  const note = c.notes().find((n) => /last hold/.test(n.text));
  assert.ok(note);
  note.fix.apply();
  assert.ok(Math.abs(c.shots[4].t1 - c.shots[4].t0 - ESTABLISH) < 1e-6);
});

test('a cut and an end shorten the clip', () => {
  assert.equal(clipLength(10), 10);
  assert.equal(clipLength(10, { cut: { from: 2, to: 4, fade: 0 } }), 8);
  assert.equal(clipLength(10, { cut: { from: 2, to: 4 } }), 7.75);
  assert.equal(clipLength(10, { end: 6 }), 6);
});

const project = { name: 'wrenly', alias: 'wr' };
const summary = (status, extra) => ({ name: 'rec-walk', status: { scenario: true, master: false, take: false, camera: false, rendered: false, stale: false, ...status }, ...extra });

test('each clip has one plain state and one next step', () => {
  const unrecorded = stageOf(project, summary({}));
  assert.equal(unrecorded.label, 'Not recorded yet');
  assert.deepEqual(unrecorded.next, { kind: 'command', label: 'Record it', command: 'dolly record wr rec-walk' });

  assert.equal(stageOf(project, summary({ scenario: false })).next, null, 'nothing to record without a scenario');

  const recorded = stageOf(project, summary({ master: true }));
  assert.equal(recorded.label, 'Recorded, not directed');
  assert.equal(recorded.next.kind, 'open');

  const directed = stageOf(project, summary({ master: true, camera: true }, { directedBy: 'studio' }));
  assert.equal(directed.label, 'Directed');
  assert.match(directed.detail, /^Directed here/);
  assert.equal(directed.next.kind, 'render');

  const stale = stageOf(project, summary({ master: true, camera: true, rendered: true, stale: true }));
  assert.equal(stale.next.label, 'Render again');

  const rendered = stageOf(project, summary({ master: true, camera: true, rendered: true }));
  assert.equal(rendered.label, 'Rendered');
  assert.equal(rendered.step, 3);
  assert.equal(rendered.next.command, command(project, 'deliver', 'rec-walk'));
});

test('what only the Studio knows comes first: a render running, unsaved edits, notes', () => {
  const done = summary({ master: true, camera: true, rendered: true });
  assert.equal(stageOf(project, done, { rendering: 0.4 }).label, 'Rendering 40%');
  assert.equal(stageOf(project, done, { dirty: true }).label, 'Unsaved changes');
  assert.equal(stageOf(project, done, { notes: 2 }).attention, 'Needs attention: 2 notes');
  assert.equal(stageOf(project, done).attention, null);
});

test('the project reads as one line', () => {
  const stages = [{ key: 'rendered' }, { key: 'directed' }, { key: 'unrecorded' }];
  assert.equal(summaryOf(stages), '3 clips, 1 ready to ship, 1 still to record');
  assert.equal(summaryOf([{ key: 'directed' }]), '1 clip');
});

test('across a cut the preview crossfades over the fade, the way the render does', () => {
  const c = walk();
  c.spec.source = { cut: { from: 4, to: 6, fade: 0.5 } };
  assert.deepEqual(c.sourceAt(3), { from: 3, to: null, mix: 0 }, 'before the fade, the master as it is');
  const mid = c.sourceAt(3.75);
  assert.equal(mid.from, 3.75);
  assert.equal(mid.to, 6.25);
  assert.equal(mid.mix, 0.5, 'halfway through the fade, half of each');
  assert.deepEqual(c.sourceAt(4), { from: 6.5, to: null, mix: 0 }, 'after it, only the far side');
  assert.equal(c.sourceAt(c.length).from, 10, 'the clip ends where the master does');
  assert.equal(c.masterTime(3.6), 3.6);
  assert.equal(c.masterTime(3.9), 6.4);
});


test('a frame goes on, changes, undoes, and comes off', () => {
  const c = walk();
  assert.equal(c.look, null);
  c.setFrame({ background: 'dusk' });
  assert.equal(c.look.inset > 0.5, true);
  c.setFrame({ window: true });
  assert.equal(c.look.window, true);
  c.undo();
  assert.equal(c.look.window, false);
  c.removeFrame();
  assert.equal(c.spec.frame, undefined);
});

test('a take recorded only for a launch film leads with its film', () => {
  const launch = summary({ master: true, take: true, directs: false }, { film: { rendered: null } });
  assert.deepEqual([stageOf(project, launch).label, stageOf(project, launch).next.kind], ['Launch take', 'film']);
  const made = summary({ master: true, take: true, directs: false }, { film: { rendered: 1 } });
  assert.equal(stageOf(project, made).next.label, 'Open the film');
});

test('closeness and pace read as names, and anything else as custom', () => {
  assert.equal(CLOSENESS.close, LEAN_Z, 'Close is the grammar’s lean');
  assert.ok(CLOSENESS.subtle > 1 && CLOSENESS.subtle < LEAN_Z && CLOSENESS.tight > LEAN_Z && CLOSENESS.tight < LEAN_Z * 1.1, 'Tight stays short of the past-the-lean warning');
  assert.equal(closenessOf({ t: 0, wide: true }), null);
  assert.equal(closenessOf({ t: 0, focus: { x: 0.4, y: 0.4, w: 0.1, h: 0.1 } }), 'close', 'a box with no z leans at the grammar zoom');
  assert.equal(closenessOf({ t: 0, cx: 0.5, cy: 0.5, z: CLOSENESS.tight }), 'tight');
  assert.equal(closenessOf({ t: 0, cx: 0.5, cy: 0.5, z: 1.385 }), 'custom');
  assert.equal(paceOf({ t: 0, wide: true }), 'snappy', 'no ease is the spring');
  assert.equal(paceOf({ t: 0, wide: true, ease: 'smooth' }), 'gentle');
  assert.equal(paceOf({ t: 0, wide: true, transition: { type: 'easing', ease: [0.3, 0, 0.2, 1] } }), 'custom');
});

test('an old camera with a zoom and a curve of its own loads as custom and moves exactly as saved', () => {
  const keys = [
    { t: 0, wide: true }, { t: 1, wide: true },
    { t: 2.2, cx: 0.36, cy: 0.36, z: 1.385, transition: { type: 'easing', ease: [0.3, 0.05, 0.2, 1] } }, { t: 6, cx: 0.36, cy: 0.36, z: 1.385 },
    { t: 7.2, wide: true }, { t: 10, wide: true },
  ];
  const c = clip(keys.map((k) => ({ ...k })));
  const lean = c.shots[1];
  assert.equal(c.closeness(lean), 'custom');
  assert.equal(c.pace(lean), 'custom');
  assert.equal(c.dirty, false, 'opening it changes nothing');
  for (let t = 0; t <= 10; t += 0.1) assert.deepEqual(c.view(t), cameraAt(keys, t), `the same view at ${t.toFixed(1)}s`);
});

test('picking a closeness or a pace sets the shot and the hold it lands in', () => {
  const c = walk();
  const lean = c.shots[1];
  c.setCloseness(lean, 'tight');
  assert.equal(c.closeness(c.shots[1]), 'tight');
  assert.equal(c.shots[2].z, CLOSENESS.tight, 'the hold after it is as close');
  assert.deepEqual(c.view(4).slice(0, 2), [0.36, 0.36], 'it leans on the same spot');
  c.setPace(lean, 'gentle');
  assert.equal(c.pace(c.shots[1]), 'gentle');
  assert.equal(c.key(lean.id).ease, 'smooth');
  c.setPace(lean, 'snappy');
  assert.equal(c.key(lean.id).ease, undefined, 'snappy is the default spring, written as nothing');
  c.setCloseness(c.shots[0], 'tight');
  assert.equal(c.shots[0].target.kind, 'wide', 'a wide shot has nothing to lean on');
});

test('a box keeps its closeness, and Close on a box is the grammar default', () => {
  const c = walk();
  c.frameOnBox(c.shots[1], 'trail');
  c.setCloseness(c.shots[1], 'subtle');
  assert.equal(c.key(c.shots[1].id).z, CLOSENESS.subtle);
  c.setCloseness(c.shots[1], 'close');
  assert.equal(c.key(c.shots[1].id).z, undefined);
  assert.equal(c.closeness(c.shots[1]), 'close');
});

test('a wash switches on and off for a close shot, and keeps to it when the shot moves', () => {
  const c = walk();
  const lean = c.shots[1];
  assert.equal(c.washOf(lean), -1);
  c.washShot(lean, true);
  const spot = c.spec.spots[0];
  assert.equal(spot.in, +(2.2 - 0.15).toFixed(3), 'it fades in as the lean settles');
  assert.equal(spot.out, 6, 'and out as the camera pulls back');
  assert.equal(c.washOf(c.shots[2]), 0, 'the hold close shares its lean’s wash');
  c.shiftShot(c.shots[1], -0.5);
  assert.equal(c.spec.spots[0].in, +(1.7 - 0.15).toFixed(3), 'retimed with its shot');
  c.frameOnBox(c.shots[1], 'trail');
  assert.equal(c.spec.spots[0].x, 0.29, 'and onto its new subject');
  c.washShot(c.shots[2], false);
  assert.equal(c.spec.spots.length, 0);
  assert.equal(c.washOf(c.shots[0]), -1, 'a wide shot has none');
});

test('a wash no shot owns is kept, and said to be stray', () => {
  const c = walk();
  c.spec.spots.push({ x: 0.1, y: 0.1, w: 0.2, h: 0.2, in: 0.2, out: 0.8 });
  assert.deepEqual(c.strayWashes, [0]);
  c.setKeyTime(c.shots[1].id, 2.4);
  assert.equal(c.spec.spots[0].in, 0.2, 'a camera edit leaves it be');
  c.washShot(c.shots[1], true);
  c.removeStrayWashes();
  assert.deepEqual(c.spec.spots.map((s) => s.in), [2.25], 'only the stray goes');
});
