export const points = {
  outside: [0.13, 0.78],
  delivery: [0.32, 0.63],
  kirana: [0.72, 0.46],
  samples: [0.64, 0.22],
};

const route = [
  points.outside, [0.23, 0.74], [0.26, 0.59], points.delivery,
  [0.45, 0.67], [0.54, 0.54], [0.61, 0.55], points.kirana,
  [0.79, 0.38], [0.74, 0.27], points.samples,
];

const streets = [
  [[0, .19], [.20, .23], [.36, .19], [.51, .25], [.64, .22], [.81, .19], [1, .24]],
  [[0, .40], [.17, .37], [.30, .43], [.47, .39], [.62, .40], [.79, .38], [1, .42]],
  [[0, .55], [.16, .53], [.26, .59], [.45, .67], [.54, .54], [.61, .55], [.72, .46], [1, .58]],
  [[0, .79], [.13, .78], [.23, .74], [.37, .81], [.55, .76], [.72, .80], [1, .78]],
  [[.18, 0], [.20, .23], [.17, .37], [.16, .53], [.13, .78], [.16, 1]],
  [[.38, 0], [.36, .19], [.30, .43], [.26, .59], [.23, .74], [.25, 1]],
  [[.49, 0], [.51, .25], [.47, .39], [.54, .54], [.45, .67], [.37, .81], [.36, 1]],
  [[.66, 0], [.64, .22], [.62, .40], [.61, .55], [.55, .76], [.58, 1]],
  [[.77, 0], [.81, .19], [.74, .27], [.79, .38], [.72, .46], [.74, .67], [.72, .80], [.75, 1]],
  [[.91, 0], [.91, .22], [.93, .40], [.90, .56], [.88, .79], [.89, 1]],
];

function path(context, coordinates, width, height) {
  context.beginPath();
  coordinates.forEach(([x, y], index) => {
    if (index) context.lineTo(x * width, y * height);
    else context.moveTo(x * width, y * height);
  });
}

export function drawMap(canvas, state) {
  const {width, height} = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d");
  context.scale(scale, scale);
  context.fillStyle = "#e9ecef";
  context.fillRect(0, 0, width, height);

  const parks = [
    [[.23,.07],[.34,.06],[.33,.16],[.23,.19]],
    [[.81,.46],[.90,.45],[.88,.54],[.79,.51]],
    [[.41,.86],[.54,.81],[.55,.98],[.40,.98]],
    [[.02,.59],[.10,.58],[.08,.72],[.02,.75]],
  ];
  for (const shape of parks) {
    path(context, shape, width, height);
    context.fillStyle = "#d0e5d6";
    context.fill();
  }
  for (let row = 0; row < 9; row += 1) {
    for (let column = 0; column < 13; column += 1) {
      const drift = Math.sin(column * 7 + row * 2) * .009;
      const x = (column * .078 + drift) * width;
      const y = (row * .117 + .031 + drift) * height;
      context.fillStyle = (column + row) % 3 ? "#dfe3e9" : "#e4e0ea";
      context.fillRect(x, y, width * .034, height * .039);
    }
  }
  context.lineCap = "round";
  context.lineJoin = "round";
  streets.forEach((street, index) => {
    path(context, street, width, height);
    context.strokeStyle = "#d9dee6";
    context.lineWidth = index < 4 ? 10 : 7;
    context.stroke();
    context.strokeStyle = "#fcfcfe";
    context.lineWidth = index < 4 ? 7 : 5;
    context.stroke();
  });
  path(context, route, width, height);
  context.strokeStyle = "#fff";
  context.lineWidth = 8;
  context.stroke();
  context.strokeStyle = "#765df3";
  context.lineWidth = 4.5;
  context.stroke();

  context.font = "650 11px system-ui";
  context.fillStyle = "#515c72";
  context.fillText("6th Block", width * .07, height * .31);
  context.fillText("Palm Grove", width * .69, height * .12);

  const active = points[state?.active_stop];
  if (active) {
    context.beginPath();
    context.arc(active[0] * width, active[1] * height, 33, 0, Math.PI * 2);
    context.fillStyle = "#7c63f02b";
    context.fill();
    context.strokeStyle = "#765df3";
    context.lineWidth = 1.5;
    context.setLineDash([4, 3]);
    context.stroke();
  } else if (state?.position.source === "simulated") {
    const [x, y] = points.outside;
    context.beginPath();
    context.arc(x * width, y * height, 5, 0, Math.PI * 2);
    context.fillStyle = "#232549";
    context.fill();
    context.strokeStyle = "#fff";
    context.lineWidth = 2;
    context.stroke();
  }
}
