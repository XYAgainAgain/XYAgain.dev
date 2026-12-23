import { buildVolumes } from './rock-look-core.js';

const volumes = buildVolumes();
postMessage(volumes, [volumes.grain.buffer, volumes.facets.buffer]);
