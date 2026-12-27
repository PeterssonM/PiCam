import { p, ctx, step, go, signIn, finish, assert, run, data, T, problems, watch } from './uikit.mjs';
const film = (act, read, long = 900) => p.evaluate(`(async () => {
  const wait = (n) => new Promise((r) => setTimeout(r, n)), $ = (q) => document.querySelector(q), at = (q) => $(q).getBoundingClientRect(), read = ${read}, out = []; let on = true;
  const look = () => { out.push(read()); if (on) requestAnimationFrame(look); };
  look(); await (${act})(); await wait(${long}); on = false; await wait(40); return out;
})()`);
const kinds = (list) => list.filter((x, i) => !i || Math.abs(x - list[i - 1]) > 0.01);
const travels = (list, what, { least = 3, back = false, most = 0.62 } = {}) => {
  const all = list.filter((x) => x != null), way = kinds(all), range = Math.max(...all) - Math.min(...all), steps = way.slice(1).map((x, i) => x - way[i]);
  assert.ok(way.length - 2 >= least, `${what}: only ${way.length - 2} places between: ${way.map((x) => x.toFixed(2))}`);
  assert.ok(Math.max(...steps.map(Math.abs)) <= range * most + 1, `${what}: a jump: ${way.map((x) => x.toFixed(1))}`);
  const turns = steps.filter((x, i) => i && Math.sign(x) !== Math.sign(steps[i - 1])).length; assert.equal(turns, back ? 1 : 0, `${what}: ${way.map((x) => x.toFixed(1))}`);
};
const calm = () => p.waitForFunction(() => document.getAnimations().every((a) => a.effect.getTiming().iterations === Infinity || a.effect.getTiming().duration > 400));
const motion = (on) => p.emulateMedia({ reducedMotion: on ? 'no-preference' : 'reduce' });
const props = () => p.evaluate(() => [...new Set(document.getAnimations().filter((a) => !a.effect.target.matches('.glow')).flatMap((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k))))].filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)));
const half = await ctx.newCDPSession(p); await half.send('Animation.enable'); await half.send('Animation.setPlaybackRate', { playbackRate: 0.5 });
await signIn(); await motion(true); await p.setViewportSize({ width: 393, height: 660 });
export { p, step, go, finish, assert, run, data, T, problems, watch, film, travels, calm, motion, props };
