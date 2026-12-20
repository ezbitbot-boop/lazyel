// Korean particles and endings, one list for every check that compares words.
const PLACE = '으로|에서|에게|까지|부터|보다|처럼|에|로';
const PLAIN = '이며|이고|이다|였다|이었다|입니다|은|는|이|가|을|를|의|와|과|도|만|며';

// Pattern source for one particle at a word's end, compound forms (`에서는`) included.
export const PARTICLE = `(?:(?:${PLACE})(?:는|도|의|만)?|${PLAIN})`;
const TAIL = new RegExp(`${PARTICLE}$`, 'u');

// The word without its particle; empty when the word is only a particle or ending (`입니다`).
// `통과`, `차이` and `회의` lose a syllable of their own here: callers that need the noun keep
// the word as written beside this stem.
export const stripParticle = word => word.replace(TAIL, '');
