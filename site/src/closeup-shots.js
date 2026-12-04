const labs = '/labs/#label-maker';
const dial = '[aria-label="Character dial"]';
export const portfolioPort = 5178;

export const closeupShots = [
  {
    id: 'label-maker',
    title: 'Label Maker',
    look: 'Flat',
    path: labs,
    selector: '#label-maker .labs-stage',
    flags: ['--look', 'flat', '--background', 'paper', '--wait', '1800'],
    alt: 'A label maker with a letter dial, black and red embossed labels, and three tape colours on a paper background.',
    original: true,
  },
  {
    id: 'letter-dial',
    title: 'Letter dial',
    look: 'Film',
    path: labs,
    selector: dial,
    flags: ['--look', 'film', '--size', '1920x1080', '--depth', '0.25', '--wait', '1800'],
    alt: 'Light falls across the tilted letter dial of the label maker. The handle fades into black.',
  },
];

export const comparison = { path: labs, selector: dial, width: 176, height: 100 };
export const shotUrl = (path, port = portfolioPort) => `http://localhost:${port}${path}`;
