export type TextBackgroundLine = {left: number, right: number, height: number};

export default function createTextBackgroundPath(lines: TextBackgroundLine[], rounding = lines[0].height * .3) {
  const first = lines[0];
  const path: (string | number)[] = ['M', first.left, rounding];
  const arc = (radius: number, x: number, y: number, sweep = 1) => {
    path.push('A', radius, radius, 0, 0, sweep, x, y);
  };
  // Going down the right edge, then back up the left. The two arcs at a
  // step share its width, even when the lines differ by less than a radius.
  const step = (from: number, to: number, y: number, direction: number) => {
    const radius = Math.min(Math.abs(to - from) / 2, rounding);
    const dx = Math.sign(to - from) * radius;
    const inset = (to > from) === (direction > 0);
    path.push('L', from, y - direction * radius);
    arc(radius, from + dx, y, inset ? 0 : 1);
    path.push('L', to - dx, y);
    arc(radius, to, y + direction * radius, inset ? 1 : 0);
  };

  arc(rounding, first.left + rounding, 0);
  path.push('L', first.right - rounding, 0);
  arc(rounding, first.right, rounding);

  let y = first.height;
  for(let i = 1; i < lines.length; i++) {
    step(lines[i - 1].right, lines[i].right, y, 1);
    y += lines[i].height;
  }

  const last = lines[lines.length - 1];
  path.push('L', last.right, y - rounding);
  arc(rounding, last.right - rounding, y);
  path.push('L', last.left + rounding, y);
  arc(rounding, last.left, y - rounding);

  for(let i = lines.length - 1; i > 0; i--) {
    y -= lines[i].height;
    step(lines[i].left, lines[i - 1].left, y, -1);
  }
  return path;
}
