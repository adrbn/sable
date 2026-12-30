// Un cœur de calcul pour la recherche : reçoit la photo, puis les dessins un par un.
import { matcher } from './find.js';
let look = null;
onmessage = ({ data }) => { if (data.photo) look = matcher(data.photo); else postMessage({ n: data.n, ...look(data.tiles, data.p) }); };
